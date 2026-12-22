import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { FieldValue } from "firebase-admin/firestore";
import { checkInvoicePayments, settleInvoice } from "./assistant-invoice-payment";
import { createExpenseDocument } from "./expense-documents-api";
import { firestore } from "./firebase-admin";
import { googleBudgetRef } from "./google-budget";
import { connectedGoogle, googleFileState, serviceGoogle } from "./google-sheets";
import { driveBudgetView } from "./drive-budget-store";
import { AGENT_CONVERSATIONS, CONFIG, EXPENSE_DOCUMENTS, projectConfigDoc, type MemberRecord } from "./project";
import { projectCurrency } from "./currency";
import { agentId, businessWrite, operationRef, readRun, RunConflict, SourceChanged, ToolFailure, type Run } from "./assistant-run-store";
import type { AgentFields, InvoiceReview } from "./assistant-run-types";
import { invoiceAllocations, invoiceMarker, readInvoiceSheet, writeInvoiceSheet, type PriorSpending } from "./assistant-invoice-sheet";

type Conversation = FirebaseFirestore.DocumentReference;
type Upload = { bytes: Buffer; name: string; contentType: string };
type ReadUpload = (conversation: Conversation, id: string) => Promise<Upload>;
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const folded = (value: unknown) => String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const identity = (fields: FirebaseFirestore.DocumentData) => hash(JSON.stringify([folded(fields.vendor), folded(fields.reference)]));
const configRef = (projectId: string) => firestore.collection(CONFIG).doc(projectConfigDoc(projectId));

export function invoiceAdmin(actor: MemberRecord) {
  return actor.status === "approved" && actor.role === "admin" && actor.projectMembershipVerified &&
    !actor.anonymousLink && !actor.accessLinkId;
}

export function invoiceLabel(fields: FirebaseFirestore.DocumentData, language: Run["language"]) {
  const money = typeof fields.amount === "number" && ["USD", "CRC"].includes(fields.currency)
    ? new Intl.NumberFormat(language === "es" ? "es-CR" : "en-US", { style: "currency", currency: fields.currency }).format(fields.amount)
    : "";
  return [fields.reference && "#" + fields.reference, fields.vendor, money, fields.documentDate]
    .filter(Boolean).join(" · ").replace(/\s+/g, " ");
}

export class InvoiceMatch extends RunConflict {
  constructor(readonly kind: "file" | "reference" | "deleted" | "applied" | "unconfirmed", readonly label: string, readonly receiptId?: string) {
    super("invoice_already_recorded_check_receipts_and_sheet");
  }

  feedback(language: Run["language"], receiptAvailable: boolean) {
    const spanish = language === "es";
    const label = this.label ? "\n\n" + this.label : "";
    if (this.kind === "applied") return (spanish
      ? "El comprobante anterior fue eliminado, pero encontré un registro del gasto en Drive. Revisá la hoja antes de volver a cargarlo. No guardé cambios."
      : "The receipt was deleted, but I found a record of the expense in Drive. Check the sheet before entering it again. Nothing was saved.") + label;
    if (this.kind === "deleted") return (spanish
      ? "El comprobante anterior fue eliminado. No pude descartar que el gasto ya esté incluido. Revisá la partida en Drive. No guardé cambios."
      : "The previous receipt was deleted. I couldn't rule out an existing expense. Check spending in Drive. Nothing was saved.") + label;
    if (!receiptAvailable || this.kind === "unconfirmed") {
      return (spanish
        ? "Hay una posible coincidencia. No pude confirmar que exista un comprobante activo. Esta revisión no guardó nada."
        : "Possible duplicate. I couldn't confirm an active receipt. This review saved nothing.") + label;
    }
    const sameFile = this.kind === "file";
    if (spanish) return (sameFile ? "Ya existe un comprobante con este archivo." : "Encontré un comprobante con el mismo proveedor y número.")
      + " Esta revisión no guardó nada. No se verificó el gasto en Drive." + label;
    return (sameFile ? "A receipt already exists for this file." : "I found a receipt with the same vendor and number.")
      + " This review saved nothing. Drive spending was not verified." + label;
  }
}

// These failures cannot be repaired by asking the model to choose a different parent.
// Only return known codes, never a provider message, URL or project identifier.
export function invoicePreviewProblem(error: unknown) {
  if (error instanceof RunConflict) {
    return error.message === "invoice_check_budget_row_and_numeric_spending" ? "invoice_check_budget_row" : null;
  }
  if (error instanceof SourceChanged) {
    if (error.message === "invoice_apply_linked_budget_first") return "invoice_link_mismatch";
    if (error.message === "invoice_budget_unavailable") return "invoice_analysis_unavailable";
    return "invoice_changed";
  }
  if (error instanceof ToolFailure && ["invoice_sheet_busy", "invoice_sheets_disabled", "invoice_read_limited", "invoice_check_drive", "invoice_edit_required"].includes(error.code))
    return error.code;
  return "invoice_preview_unavailable";
}

function sheetReadFailure(error: unknown): never {
  const response = (error as { response?: { status?: number; data?: { error?: { details?: unknown } } } } | null)?.response;
  const details = response?.data?.error?.details;
  if (response?.status === 403 && Array.isArray(details) &&
      details.some(d => d?.reason === "SERVICE_DISABLED" && d.metadata?.service === "sheets.googleapis.com"))
    throw new ToolFailure("invoice_sheets_disabled", false);
  if (response?.status === 429 || (response?.status ?? 0) >= 500)
    throw new ToolFailure("invoice_read_limited", true);
  if (response?.status === 401 || response?.status === 403 || response?.status === 404)
    throw new ToolFailure("invoice_check_drive", false);
  throw error;
}

function validateLink(config: FirebaseFirestore.DocumentData | undefined, link: FirebaseFirestore.DocumentData | undefined, review?: InvoiceReview) {
  const applied = config?.driveBudgetApplied;
  if (!config?.driveBudgetMode || !link?.fileId || !/^[\w-]+$/.test(link.fileId) || applied?.fileId !== link.fileId ||
      !applied.id || (review && (link.fileId !== review.fileId || applied.id !== review.analysisId)))
    throw new SourceChanged("invoice_apply_linked_budget_first");
  if (Math.max(Number(link.leaseExpires || 0), Number(link.analysisLeaseUntil || 0)) > Date.now())
    throw new ToolFailure("invoice_sheet_busy", true);
  return { fileId: String(link.fileId), analysisId: String(applied.id) };
}

async function sheetContext(actor: MemberRecord, fields: AgentFields, review?: InvoiceReview) {
  if (!invoiceAdmin(actor)) throw new RunConflict("budget_admin_access_required");
  if (fields.currency !== projectCurrency(actor.projectCurrency)) throw new RunConflict("invoice_project_currency_required");
  const [config, link] = await Promise.all([configRef(actor.projectId).get(), googleBudgetRef(actor.projectId).get()]);
  const data = link.data();
  const source = validateLink(config.data(), data, review);
  const [client, view] = await Promise.all([
    data!.authMode === "service_account" ? serviceGoogle() : connectedGoogle(actor.projectId, String(data!.ownerUid)),
    driveBudgetView(actor.projectId),
  ]);
  if (!view.analyzedAt || view.sourceUnavailable) throw new SourceChanged("invoice_budget_unavailable");
  return { ...source, client, items: view.items, ledger: config.data()?.paymentsModelVersion === 2 };
}

function claims(projectId: string, fields: AgentFields, fingerprint: string) {
  const refs = googleBudgetRef(projectId).collection("invoiceClaims");
  return [refs.doc("file-" + fingerprint), refs.doc("invoice-" + identity(fields))];
}

function spendingBefore(review: InvoiceReview): PriorSpending {
  return { fileId: review.fileId, changes: review.changes.map(({ budgetLineId, sheetId, before, label }) =>
    ({ budgetLineId, sheetId, before, label })) };
}

// Older claims have no sheet snapshot. Only an unfinished operation in this
// administrator's own project history can establish the original baseline.
async function legacySpending(actor: MemberRecord, prior: NonNullable<InvoiceReview["replaces"]>, fingerprint: string, createdAt?: FirebaseFirestore.Timestamp) {
  const history = await firestore.collection(AGENT_CONVERSATIONS).where("projectId", "==", actor.projectId)
    .where("createdByUid", "==", actor.uid).get();
  const created = createdAt?.toMillis?.() ?? Infinity;
  const recent = history.docs.filter(doc => !doc.data().deletedAt && (doc.data().createdAt?.toMillis?.() || 0) <= created)
    .sort((a, b) => (b.data().updatedAt?.toMillis?.() || 0) - (a.data().updatedAt?.toMillis?.() || 0)).slice(0, 30);
  const runs = await Promise.all(recent.map(doc => readRun(doc.ref)));
  const index = runs.findIndex(run => run?.operationId === prior.operationId);
  const run = runs[index];
  if (run?.status !== "retry" || run.action?.tool !== "saveDriveInvoice" || run.action.invoice?.fingerprint !== fingerprint) return;
  const thread = recent[index].ref;
  const [receipt, completed] = await Promise.all([
    operationRef(thread, prior.operationId + "-receipt").get(), operationRef(thread, prior.operationId).get(),
  ]);
  if (!completed.exists && receipt.data()?.id === prior.id) return spendingBefore(run.action.invoice);
}

function sameDeletedInvoice(doc: FirebaseFirestore.DocumentData | undefined, projectId: string, fields: AgentFields) {
  return doc?.projectId === projectId && doc.deletedAt && identity(doc) === identity(fields)
    && doc.amount === fields.amount && doc.currency === fields.currency && doc.documentDate === fields.documentDate;
}

export async function prepareInvoice(actor: MemberRecord, conversation: Conversation, fields: AgentFields, raw: unknown, readUpload: ReadUpload, language: Run["language"], includePayment = false) {
  if (!invoiceAdmin(actor)) throw new RunConflict("budget_admin_access_required");
  const parts = invoiceAllocations(raw, fields.amount, String(fields.reference), String(fields.currency), language);
  const upload = await readUpload(conversation, String(fields.uploadId));
  const fingerprint = hash(upload.bytes);
  const [existing, ...reserved] = await Promise.all([
    firestore.collection(EXPENSE_DOCUMENTS).where("projectId", "==", actor.projectId).get(),
    ...claims(actor.projectId, fields, fingerprint).map(ref => ref.get()),
  ] as const);
  // A reservation alone does not prove that a receipt still exists or that Drive was updated.
  const active = existing.docs.filter(doc => !doc.data().deletedAt && doc.data().status !== "void");
  const byNumber = active.filter(doc => identity(doc.data()) === identity(fields));
  const fileClaim = reserved[0];
  let replaces: InvoiceReview["replaces"];
  let previous: PriorSpending | undefined;
  if (fileClaim.exists && !byNumber.length) {
    const claim = fileClaim.data()!;
    const deleted = existing.docs.find(doc => doc.id === claim.id && doc.data().deletedAt);
    if (deleted) {
      const label = invoiceLabel(fields, language);
      if (claim.applied) throw new InvoiceMatch("applied", label);
      if (!agentId(claim.operationId) || !sameDeletedInvoice(deleted.data(), actor.projectId, fields) ||
          !reserved.every(s => s.data()?.id === deleted.id && s.data()?.operationId === claim.operationId))
        throw new InvoiceMatch("deleted", label);
      replaces = { id: deleted.id, operationId: claim.operationId };
      previous = claim.spendingBefore ?? await legacySpending(actor, replaces, fingerprint, claim.createdAt);
      if (!previous?.changes?.length) throw new InvoiceMatch("deleted", label);
    }
  }
  if (!replaces && (reserved.some(s => s.exists) || byNumber.length)) {
    const match = fileClaim.exists ? active.find(doc => doc.id === fileClaim.data()?.id)
      : byNumber.length === 1 ? byNumber[0] : undefined;
    if (!match || reserved.some(s => s.exists && s.data()?.id !== match.id))
      throw new InvoiceMatch("unconfirmed", invoiceLabel(fields, language));
    throw new InvoiceMatch(fileClaim.exists ? "file" : "reference", invoiceLabel(match.data(), language), match.id);
  }
  const { client, fileId, analysisId, items, ledger } = await sheetContext(actor, fields);
  if (previous && previous.fileId !== fileId) throw new InvoiceMatch("deleted", invoiceLabel(fields, language));
  const check = previous && replaces ? { ...previous, operationId: replaces.operationId, reference: String(fields.reference) } : undefined;
  const { version, changes, canEdit } = await readInvoiceSheet(client, fileId, items, parts, String(fields.currency), check).catch(error => {
    if (check && error instanceof SourceChanged && error.message.startsWith("invoice_prior_"))
      throw new InvoiceMatch(error.message === "invoice_prior_expense" ? "applied" : "deleted", invoiceLabel(fields, language));
    return sheetReadFailure(error);
  });
  if (!canEdit) throw new ToolFailure("invoice_edit_required", false);
  return { name: upload.name, invoice: { fileId, analysisId, version, changes, fingerprint, ...(ledger && includePayment ? { paymentDate: String(fields.documentDate) } : {}), ...(replaces ? { replaces } : {}) } };
}

function receiptForm(fields: AgentFields, review: InvoiceReview, upload: Upload) {
  const form = new FormData();
  form.set("title", [fields.vendor, fields.reference].join(" · "));
  form.set("documentType", "invoice");
  for (const key of ["vendor", "reference", "amount", "currency", "documentDate"]) form.set(key, String(fields[key]));
  for (const part of review.changes) form.append("budgetLineIds", part.budgetLineId);
  form.set("notes", review.changes.map(p => p.label + " · " + p.tab + "!" + p.address + " · " + fields.currency + " " + p.amount.toFixed(2)).join("\n"));
  form.set("file", new File([new Uint8Array(upload.bytes)], upload.name, { type: upload.contentType }));
  return new Request("http://house-planner.internal", { method: "POST", body: form });
}

export async function applyInvoice(actor: MemberRecord, conversation: Conversation, run: Run, readUpload: ReadUpload) {
  const review = run.action?.invoice;
  if (!invoiceAdmin(actor) || !review || !run.operationId || !run.action) throw new RunConflict("budget_admin_access_required");
  const fields = run.action.fields;
  if (!run.uploads.includes(String(fields.uploadId))) throw new RunConflict("upload_unavailable");
  const op = run.operationId;
  const claim = businessWrite(actor, conversation, run, op);
  const receiptOp = operationRef(conversation, op + "-receipt");
  const receiptClaim = businessWrite(actor, conversation, run, receiptOp.id);
  let sheetVerified = false;
  let receiptId = (await receiptOp.get()).data()?.id as string | undefined;
  try {
    const { client, items, fileId } = await sheetContext(actor, fields, review);
    const read = () => readInvoiceSheet(client, fileId, items, review.changes, String(fields.currency));
    const marker = invoiceMarker(review, op);
    const verified = (data: Awaited<ReturnType<typeof read>>) =>
      data.detailsVerified && data.markers.some(m => m.metadataId === marker.metadataId && m.metadataKey === marker.metadataKey && m.metadataValue === op) &&
      data.changes.every((c, i) => c.sheetId === review.changes[i].sheetId && c.column === review.changes[i].column && c.before === review.changes[i].after);
    const current = await read();
    if (!verified(current)) {
      if (review.paymentDate) await checkInvoicePayments(actor.projectId, fields, review, receiptId);
      if (!current.canEdit) throw new ToolFailure("invoice_edit_required", false);
      if (current.version !== review.version || current.changes.some((c, i) => {
        const old = review.changes[i];
        return c.nameColumn !== old.nameColumn || c.before !== old.before || c.sheetId !== old.sheetId || c.address !== old.address || c.label !== old.label;
      })) throw new SourceChanged("sheet_changed");
      if (!receiptId) {
        const upload = await readUpload(conversation, String(fields.uploadId));
        if (hash(upload.bytes) !== review.fingerprint) throw new SourceChanged("upload_changed");
        const refs = claims(actor.projectId, fields, review.fingerprint);
        const result = await createExpenseDocument(actor, receiptForm(fields, review, upload), {
          validate: async tx => {
            await receiptClaim.validate(tx);
            const [config, link, ...prior] = await Promise.all([
              tx.get(configRef(actor.projectId)), tx.get(googleBudgetRef(actor.projectId)), ...refs.map(ref => tx.get(ref)),
            ]);
            validateLink(config.data(), link.data(), review);
            const old = review.replaces;
            if (old) {
              const docs = await tx.get(firestore.collection(EXPENSE_DOCUMENTS).where("projectId", "==", actor.projectId));
              const deleted = docs.docs.find(d => d.id === old.id);
              if (!sameDeletedInvoice(deleted?.data(), actor.projectId, fields) ||
                  prior.some(s => s.data()?.id !== old.id || s.data()?.operationId !== old.operationId || s.data()?.applied) ||
                  docs.docs.some(d => !d.data().deletedAt && d.data().status !== "void" && identity(d.data()) === identity(fields)))
                throw new ToolFailure("invoice_duplicate", false);
            } else if (prior.some(s => s.exists)) throw new ToolFailure("invoice_duplicate", false);
          },
          record: (tx, id) => {
            receiptClaim.record(tx, id);
            for (const ref of refs) {
              const data = { id, operationId: op, createdAt: FieldValue.serverTimestamp(),
                ...(ref === refs[0] ? { spendingBefore: spendingBefore(review) } : {}) };
              if (review.replaces) tx.set(ref, { ...data, replaces: review.replaces });
              else tx.create(ref, data);
            }
          },
        });
        if (!result.ok) throw new ToolFailure("invoice_receipt_failed", true);
        receiptId = (await result.json()).id;
      }
      const receipt = firestore.collection(EXPENSE_DOCUMENTS).doc(receiptId!);
      await firestore.runTransaction(async tx => {
        await claim.validate(tx);
        const [doc, config, link] = await Promise.all([tx.get(receipt), tx.get(configRef(actor.projectId)), tx.get(googleBudgetRef(actor.projectId))]);
        validateLink(config.data(), link.data(), review);
        const data = doc.data();
        if (!data || data.deletedAt || data.projectId !== actor.projectId || identity(data) !== identity(fields) ||
            data.amount !== fields.amount || data.currency !== fields.currency) throw new SourceChanged("receipt_changed");
      });
      const state = await googleFileState(client, fileId);
      if (!state.canEdit) throw new ToolFailure("invoice_edit_required", false);
      if (state.version !== review.version) throw new SourceChanged("sheet_changed");
      // A lost batch response is inconclusive. Only the operation marker and the
      // exact amounts and detail rows on a stable revision can prove success.
      const acknowledged = await writeInvoiceSheet(client, review, op).then(() => true, () => false);
      let confirmed = false;
      let reason = "invoice_not_verified";
      for (const wait of [0, 300, 900]) {
        if (wait) await delay(wait);
        try {
          confirmed = verified(await read());
          if (confirmed) break;
          reason = "invoice_not_verified";
        } catch (error) {
          reason = error instanceof SourceChanged ? error.message : "read_failed";
          if (error instanceof RunConflict) break;
        }
      }
      if (!confirmed) {
        console.warn("invoice_verification_failed", { acknowledged, reason });
        throw new SourceChanged("invoice_not_verified");
      }
    }
    if (!receiptId) throw new SourceChanged("receipt_missing");
    const id = receiptId;
    sheetVerified = true;
    const file = claims(actor.projectId, fields, review.fingerprint)[0];
    const verify = async (tx: FirebaseFirestore.Transaction) => {
      await claim.validate(tx);
      const reserved = (await tx.get(file)).data();
      if (reserved?.operationId !== op || reserved.id !== id) throw new SourceChanged("receipt_changed");
      const doc = (await tx.get(firestore.collection(EXPENSE_DOCUMENTS).doc(id))).data();
      if (!doc || doc.deletedAt || doc.status === "void" || doc.projectId !== actor.projectId || identity(doc) !== identity(fields) ||
          doc.amount !== fields.amount || doc.currency !== fields.currency) throw new SourceChanged("receipt_changed");
      validateLink((await tx.get(configRef(actor.projectId))).data(), (await tx.get(googleBudgetRef(actor.projectId))).data(), review);
    };
    const complete = (tx: FirebaseFirestore.Transaction) => {
      tx.update(file, { applied: true });
      claim.record(tx, id);
    };
    if (review.paymentDate) await settleInvoice(actor, id, fields, review, verify, complete);
    else await firestore.runTransaction(async tx => { await verify(tx); complete(tx); });
    return id;
  } catch (error) {
    if (sheetVerified && review.paymentDate) throw new ToolFailure("invoice_payment_pending", true);
    if (receiptId || (await receiptOp.get()).exists) {
      if (error instanceof ToolFailure && error.code === "invoice_edit_required")
        throw new ToolFailure("invoice_receipt_saved_sheet_readonly", true);
      if (error instanceof SourceChanged && error.message === "sheet_changed")
        throw new ToolFailure("invoice_receipt_saved_sheet_changed", true);
      throw new ToolFailure("invoice_receipt_saved_sheet_unverified", true);
    }
    if (error instanceof SourceChanged || error instanceof RunConflict) throw new ToolFailure("invoice_changed", false);
    if (error instanceof ToolFailure) throw error;
    throw new ToolFailure("invoice_check_drive", true);
  }
}
