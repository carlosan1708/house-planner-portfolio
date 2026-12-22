import { createHash, randomUUID } from "node:crypto";
import type { AssistantCitation } from "./assistant";
import { assistantSourceToken, readableAssistantSources } from "./rag-search";
import { EXPENSE_DOCUMENTS, type MemberRecord } from "./project";
import { firestore } from "./firebase-admin";
import { formatAssistantActionFeedback, needsReceiptConfirmation, type AgentAction, type RunFields } from "./assistant-run-types";
import { cleanExpenseDate } from "./expense-records";
import { invoiceAdmin, invoiceLabel } from "./assistant-invoice";
import { consolidateReview, consolidatedLineName } from "./assistant-invoice-sheet";
import { FieldValue } from "firebase-admin/firestore";
import { actionFields, applyAgentAction, duplicateFinancialRecords, expenseEditor, liveAgent, prepareAction, ToolFailure } from "./assistant-app-tools";
import { agentId, canReviseInvoice, changeRun, checkpoint, checkRun, claimExecution, claimPlanning, operationRef, readRun, receiptConfirmation, RunConflict, SourceChanged, type Run } from "./assistant-run-store";

type Conversation = FirebaseFirestore.DocumentReference;
const todayInCostaRica = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Costa_Rica", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
export const agentToday = todayInCostaRica;
const normalized = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function negativeIntent(words: string) {
  return /\b(?:don.?t|do not|never|without|no me|no (?:envies|mandes|crees)|sin (?:correo|confirmacion))\b/.test(words);
}

export function requestedConfirmation(goal: string) {
  if (negativeIntent(normalized(goal))) return false;
  return /\b(?:email|e-mail|correo)\b/.test(normalized(goal)) && /\b(?:confirm(?:ation|ar|acion)?|confirmame|confirma)\b/.test(normalized(goal));
}

export function directlyRequestedDate(goal: string, dueDate: unknown, today = todayInCostaRica()) {
  if (typeof dueDate !== "string") return false;
  const words = normalized(goal);
  if (negativeIntent(words) || !/\b(?:remind|reminder|recuerdame|recordatorio)\b/.test(words) ||
      /\b(?:\d{1,2}:\d\d|\d{1,2}\s*(?:am|pm|a\.\s*m\.|p\.\s*m\.)|a las|at \d|next|proximo|proxima|scheduled email)\b/.test(words)) return false;
  const dates = words.match(/\b\d{4}-\d\d-\d\d\b/g);
  if (dates?.length) return dates.length === 1 && dates[0] === dueDate;
  const weekdays = ["sunday|domingo", "monday|lunes", "tuesday|martes", "wednesday|miercoles", "thursday|jueves", "friday|viernes", "saturday|sabado"];
  const matchingDays = weekdays.flatMap((day, index) => new RegExp(`\\b(?:${day})\\b`).test(words) ? [index] : []);
  const date = new Date(today + "T00:00:00Z");
  if (/\b(?:today|hoy)\b/.test(words) && !matchingDays.length) return today === dueDate;
  if (/\b(?:tomorrow|manana)\b/.test(words) && !matchingDays.length) date.setUTCDate(date.getUTCDate() + 1);
  else if (matchingDays.length === 1) date.setUTCDate(date.getUTCDate() + ((matchingDays[0] - date.getUTCDay() + 7) % 7));
  else return false;
  return date.toISOString().slice(0, 10) === dueDate;
}

export async function validSources(actor: MemberRecord, sources: AssistantCitation[]) {
  if (!sources.length) return true;
  const allowed = await readableAssistantSources(actor, sources);
  return sources.every((citation) => allowed.has(assistantSourceToken(citation)));
}

function actionKey(action: AgentAction) {
  const sorted = Object.entries(action.fields).sort(([left], [right]) => left.localeCompare(right));
  return createHash("sha256").update(JSON.stringify([action.tool, sorted])).digest("hex");
}

async function receiptUnavailable(actor: MemberRecord, conversation: Conversation, run: Run) {
  if (run.action?.tool !== "saveDriveInvoice" || !run.operationId ||
      !(run.status === "retry" || (run.status === "executing" && run.leaseUntil < Date.now()))) return false;
  const saved = await operationRef(conversation, run.operationId + "-receipt").get();
  if (!saved.exists) return false;
  const id = saved.data()?.id;
  if (!agentId(id)) return true;
  const doc = (await firestore.collection(EXPENSE_DOCUMENTS).doc(id).get()).data();
  return !doc || doc.projectId !== actor.projectId || Boolean(doc.deletedAt) || doc.status === "void";
}

export async function visibleRun(actor: MemberRecord, run: Run | null, conversation: Conversation) {
  if (!run || !expenseEditor(actor) || !actor.projectMembershipVerified || actor.anonymousLink) return null;
  if ((run.invoiceReview || run.action?.tool === "saveDriveInvoice") && !invoiceAdmin(actor)) return null;
  if (await receiptUnavailable(actor, conversation, run)) return { ...run, pending: {
    kind: "unavailable" as const, question: run.language === "es"
      ? "El comprobante ya no está activo. No se puede reintentar la actualización de Drive."
      : "The receipt is no longer active. The Drive update cannot be retried.",
  } };
  if (await validSources(actor, run.sources)) return run;
  return { ...run, pending: { kind: "continue" as const, question: run.language === "es" ? "Una fuente cambió. Retomá la consulta con las fuentes actuales." : "A source changed. Resume to check the current sources." }, completed: [] };
}

export async function proposeAgentAction(actor: MemberRecord, conversation: Conversation, run: Run, tool: AgentAction["tool"], args: Record<string, unknown>, sources: AssistantCitation[]) {
  const live = await liveAgent(actor);
  const merged = new Map([...run.sources, ...sources].map((citation) => [assistantSourceToken(citation), citation]));
  const dependencies = [...merged.values()].slice(0, 100);
  if (!await validSources(live, dependencies)) throw new SourceChanged("source_changed");
  const { action, targets } = await prepareAction(live, run, tool, args, conversation);
  const repeated = run.completed.find((item) => item.key === actionKey(action) ||
    (tool === "sendReminderConfirmation" && item.tool === tool && item.id === action.fields.reminderId));
  if (repeated) return { run, outcome: repeated };
  if (tool === "recordPayment" || tool === "createPurchase") {
    const candidates = await duplicateFinancialRecords(live, action);
    const override = `new-${actionKey(action)}`;
    if (candidates.length && !run.answer?.endsWith(`(selected record ID: ${override})`)) {
      const chosen = candidates.find((item) => run.answer?.endsWith(`(selected record ID: ${item.id})`));
      if (chosen) throw new RunConflict("use_selected_existing_record");
      const spanish = run.language === "es";
      const pending = {
        kind: "input" as const,
        question: spanish ? "Encontré registros parecidos. ¿Usamos uno existente o creamos otro?" : "I found similar records. Use one of these or create a separate record?",
        options: [...candidates, { id: override, label: spanish ? "Crear otro registro" : "Create a separate record" }],
      };
      return { run: await checkpoint(conversation, live, run, { status: "input", pending, sources: dependencies }), outcome: null };
    }
  }
  if (tool === "sendReminderConfirmation" && (!requestedConfirmation(run.goal) ||
      !run.completed.some((item) => item.tool === "createReminder" && item.id === action.fields.reminderId))) {
    throw new RunConflict("email_confirmation_not_requested");
  }
  const direct = tool === "sendReminderConfirmation" || (tool === "createReminder" && directlyRequestedDate(run.goal, action.fields.dueDate));
  if (!direct) return { run: await checkpoint(conversation, live, run, {
    status: "review", action, targets, operationId: randomUUID(), sources: dependencies,
    pending: { kind: "review", action, question: run.language === "es" ? "Revisá los datos antes de guardar." : "Review the details before saving." },
  }), outcome: null };
  const executing = await checkpoint(conversation, live, run, {
    ...claimExecution(run), action, targets, operationId: randomUUID(), sources: dependencies,
  });
  return executeRunAction(live, conversation, executing, true);
}

export async function requestRunInput(actor: MemberRecord, conversation: Conversation, run: Run, args: Record<string, unknown>, sources: AssistantCitation[]) {
  const question = typeof args.question === "string" ? args.question.trim().slice(0, 500) : "";
  if (!question) throw new RunConflict("missing_question");
  const options = Array.isArray(args.options) ? args.options.flatMap((option: unknown) => {
    if (!option || typeof option !== "object" || !("id" in option) || !("label" in option) || !agentId(option.id) || typeof option.label !== "string") return [];
    return [{ id: option.id, label: option.label.slice(0, 180) }];
  }).slice(0, 12) : [];
  const merged = new Map([...run.sources, ...sources].map((citation) => [assistantSourceToken(citation), citation]));
  return checkpoint(conversation, actor, run, { status: "input", pending: { kind: "input", question, options }, sources: [...merged.values()].slice(0, 100) });
}

async function executeRunAction(actor: MemberRecord, conversation: Conversation, run: Run, keepPlanning: boolean) {
  try {
    const live = await liveAgent(actor);
    if (!await validSources(live, run.sources)) throw new SourceChanged("source_changed");
    const outcome = await applyAgentAction(live, conversation, run);
    const next = await checkpoint(conversation, live, run, {
      ...(keepPlanning ? claimPlanning(run) : { status: "ready", pending: { kind: "continue", question: "" } }),
      action: null, targets: [], operationId: null, lastTool: outcome.tool, completed: [...run.completed, { ...outcome, key: actionKey(run.action!) }],
    });
    return { run: next, outcome };
  } catch (error) {
    if (error instanceof RunConflict) throw error;
    const stale = error instanceof SourceChanged || (error instanceof ToolFailure && !error.retryable);
    const question = error instanceof ToolFailure ? formatAssistantActionFeedback(error.code, run.language) : stale ? (run.language === "es" ? "Cambió un dato. Revisá la acción de nuevo." : "A record or source changed. Review the action again.") : "";
    const driveIssue = error instanceof ToolFailure && error.code === "invoice_payment_pending" ? "payment"
      : error instanceof ToolFailure && error.code === "invoice_receipt_saved_sheet_changed" ? "changed"
      : error instanceof ToolFailure && error.code === "invoice_receipt_saved_sheet_readonly" ? "readonly" : undefined;
    const next = await checkpoint(conversation, actor, run, stale
      ? { status: "ready", action: null, targets: [], operationId: null, sources: [], pending: { kind: "continue", question } }
      : { status: "retry", pending: { kind: "retry", question, ...(driveIssue ? { driveIssue } : {}) } });
    return { run: next, outcome: null };
  }
}

export type RunResponse = RunFields & { id: string; revision: number; action: "answer" | "reviseInvoice" | "approve" | "retry" | "continue" | "cancel" | "save" };

export async function respondToRun(actor: MemberRecord, conversation: Conversation, input: RunResponse) {
  const live = await liveAgent(actor);
  const before = await readRun(conversation);
  const unavailable = input.action === "retry" && before && invoiceAdmin(live) && await receiptUnavailable(live, conversation, before);
  const sourceChanged = Boolean(before?.sources.length && !await validSources(live, before.sources));
  const run = await changeRun(conversation, live, (current) => {
    const state = { ...checkRun(current, input) };
    const expired = state.leaseUntil < Date.now();
    if (input.action === "cancel") return { ...state, status: "complete", pending: null, action: null, operationId: null, sources: [], targets: [], answer: null, invoiceFollowup: false };
    if (!expenseEditor(live)) throw new RunConflict("expenses_editor_access_required");
    if ((input.action === "reviseInvoice" || state.invoiceReview || state.action?.tool === "saveDriveInvoice") && !invoiceAdmin(live)) throw new RunConflict("budget_admin_access_required");
    if (unavailable) throw new RunConflict("receipt_changed");
    if ((input.action === "approve" || input.action === "retry") && needsReceiptConfirmation(state.action)) {
      if (!state.operationId || input.receiptConfirmation !== receiptConfirmation(state) || Object.keys(input.fields || {}).length ||
          (state.action?.tool === "saveDriveInvoice" && (!state.action.invoice || input.confirmedPaid !== true))) {
        throw new RunConflict("invoice_review_required");
      }
    }
    if (input.paymentDate !== undefined && !state.action?.invoice?.paymentDate) throw new RunConflict("invoice_review_required");
    if ((input.action === "approve" || input.action === "retry") && state.action?.invoice?.paymentDate) {
      const date = cleanExpenseDate(input.paymentDate);
      if (!date || date > agentToday() || (input.action === "retry" && date !== state.action.invoice.paymentDate))
        throw new RunConflict("invoice_payment_date_required");
      state.action = { ...state.action, invoice: { ...state.action.invoice, paymentDate: date } };
    }
    if (sourceChanged) {
      if (input.action !== "continue") throw new RunConflict("source_changed");
      return { ...claimPlanning(state), sources: [], answer: null, action: null, operationId: null, targets: [] };
    }
    if (input.action === "reviseInvoice") {
      const line = input.lineName?.normalize("NFC").trim();
      if (input.lineName !== undefined && (!line || line.length > 100 || /[\r\n·]/.test(line) || input.answer !== undefined ||
          state.status !== "review" || state.pending?.kind !== "review" || !state.action?.invoice)) throw new RunConflict("invalid_answer");
      const answer = line ? (state.language === "es" ? "Una sola línea en esta partida: " : "One line under this budget item: ") + line : input.answer?.trim();
      if (!canReviseInvoice(state) || !answer || answer.length > 1000) throw new RunConflict("invalid_answer");
      // Regroup only the reviewed details. A new operation makes the old
      // confirmation unusable, while preserving the original sheet guards.
      if (state.status === "review" && state.pending?.kind === "review" && state.action?.invoice) {
        const name = line || consolidatedLineName(answer, state.language);
        if (name) {
          const action = { ...state.action, invoice: consolidateReview(state.action.invoice, name, state.action.fields) };
          return { ...state, action, operationId: randomUUID(), answer, pending: { ...state.pending, action } };
        }
      }
      // Other corrections need a fresh plan. A correction can never execute it.
      return { ...claimPlanning(state), invoiceReview: true, invoiceFollowup: false, answer, action: null, operationId: null, targets: [] };
    }
    if (input.action === "answer" && state.status === "input" && state.pending?.kind === "input") {
      const answer = input.answer?.trim().slice(0, 1000);
      if (!answer || (state.pending.options.length && !state.pending.options.some((option) => option.id === answer))) throw new RunConflict("invalid_answer");
      const choice = state.pending.options.find((option) => option.id === answer);
      return { ...claimPlanning(state), answer: choice ? `${choice.label} (selected record ID: ${choice.id})` : answer };
    }
    if ((input.action === "approve" || input.action === "save") && state.status === "review" && state.action) {
      const changed = input.fields || {};
      if (needsReceiptConfirmation(state.action)) {
        if (input.action !== "approve" || state.pending?.kind !== "review") throw new RunConflict("invoice_review_required");
        return claimExecution(state);
      }
      for (const field of Object.keys(changed)) {
        if (!Object.hasOwn(state.action.fields, field) || field.endsWith("Id") || field === "expectedCurrency" || field === "currency") {
          throw new RunConflict("invalid_review_fields");
        }
      }
      const fields = actionFields(state.action.tool, { ...state.action.fields, ...changed });
      const action = { ...state.action, fields };
      if (input.action === "save" && state.pending?.kind === "review") return { ...state, action, pending: { ...state.pending, action } };
      return { ...claimExecution(state), action };
    }
    if (input.action === "retry" && (state.status === "retry" || (state.status === "executing" && expired))) return claimExecution(state);
    if (input.action === "continue" && (state.status === "ready" || (state.status === "planning" && expired))) return claimPlanning(state);
    throw new RunConflict("run_changed");
  }, (tx, next) => {
    if (input.action === "reviseInvoice" && next.status === "review" && next.action?.tool === "saveDriveInvoice") {
      tx.create(conversation.collection("messages").doc("correction-" + next.operationId), {
        role: "user", language: next.language, text: next.answer, createdAt: FieldValue.serverTimestamp(),
        requiresExpenses: true, requiresBudget: true, requiresInventory: false, documentDependencies: next.sources,
      });
      tx.set(conversation, { updatedAt: FieldValue.serverTimestamp(), lastMessageRole: "user", lastMessage: "" }, { merge: true });
    }
    // Record the accepted request atomically with the transition, before either external effect.
    if (next.status !== "executing" || next.action?.tool !== "saveDriveInvoice") return;
    const label = invoiceLabel(next.action.fields, next.language);
    const retry = input.action === "retry";
    const text = next.action.invoice?.paymentDate
      ? (next.language === "es" ? "Aprobación para registrar el pago, vincular el comprobante y actualizar Drive." : "Approved payment, linked receipt and Drive update.")
        + " · " + next.action.invoice.paymentDate
      : retry
        ? (next.language === "es" ? "Reintento autorizado para esta factura." : "Retry authorized for this invoice.")
        : (next.language === "es" ? "Aprobación recibida para actualizar Drive y crear el comprobante." : "Approval received to update Drive and save the receipt.");
    tx.create(conversation.collection("messages").doc("approval-" + next.operationId + (retry ? "-" + input.revision : "")), {
      role: "assistant", language: next.language, createdAt: FieldValue.serverTimestamp(),
      text: text + "\n" + label,
      invoiceApproval: { operationId: next.operationId, revision: input.revision, uid: live.uid, confirmedPaid: true, action: input.action },
      requiresExpenses: true, requiresBudget: true, requiresInventory: false, documentDependencies: next.sources,
    });
  });
  if (run.status !== "executing") return run;
  return (await executeRunAction(live, conversation, run, false)).run;
}
