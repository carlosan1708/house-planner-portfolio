"use client";

import { useId, useState } from "react";
import { formatAssistantActionFeedback, type ActionTool, type AgentFields, type AgentOutcome, type AgentPending, type AgentRunView } from "@/lib/assistant-run-types";

import { workspacePathWithLanguage } from "@/lib/workspace-navigation";

type Props = {
  run: AgentRunView;
  lastAnswer?: string;
  language: "en" | "es";
  busy: boolean;
  onRespond: (action: "answer" | "approve" | "retry" | "continue" | "cancel" | "save", input?: { answer?: string; confirmedPaid?: boolean; fields?: AgentFields }) => void;
};
const titles: Record<ActionTool, [string, string]> = {
  createPurchase: ["Purchase", "Compra"],
  recordPayment: ["Payment", "Pago"],
  saveDriveInvoice: ["Drive spending and receipt", "Gasto en Drive y comprobante"],
  attachReceipt: ["Receipt attachment", "Vínculo del comprobante"],
  createReminder: ["In-app reminder", "Recordatorio en la aplicación"],
  sendReminderConfirmation: ["Confirmation email", "Correo de confirmación"],
};
const labels: Record<string, [string, string]> = {
  title: ["Title", "Título"], amount: ["Amount", "Monto"], currency: ["Currency", "Moneda"], expectedCurrency: ["Currency", "Moneda"],
  documentDate: ["Invoice date", "Fecha de factura"],
  purchaseDate: ["Purchase date", "Fecha de compra"], paymentDate: ["Payment date", "Fecha de pago"], dueDate: ["Due date", "Fecha prevista"],
  vendor: ["Supplier", "Proveedor"], payee: ["Payee", "Beneficiario"], reference: ["Reference", "Referencia"], description: ["Description", "Descripción"],
  paymentKind: ["Payment type", "Tipo de pago"], budgetLineId: ["Budget line", "Partida"], purchaseId: ["Purchase", "Compra"],
  paymentId: ["Payment", "Pago"], receiptId: ["Receipt", "Comprobante"], uploadId: ["Attached file", "Archivo adjunto"],
};

export default function AssistantRunCard(props: Props) {
  const { run, language, busy, onRespond } = props;
  const t = (en: string, es: string) => language === "es" ? es : en;
  const partial = run.pending?.kind === "retry" && run.pending.savedInvoice;
  const invoice = partial || (run.pending?.kind === "review" && run.pending.action.tool === "saveDriveInvoice");
  if (!run.active && !run.completed.length) return null;
  return <section className={invoice ? "assistant-proposal assistant-run invoice-card" : "assistant-proposal assistant-run"} aria-label={t("Assistant actions", "Acciones del asistente")}>
    <AssistantActionResults actions={run.completed} language={language} />
    {run.pending && <PendingAction key={`${run.id}:${run.revision}`} pending={run.pending} {...props} />}
    {run.active && <button type="button" className="assistant-open-draft" disabled={busy} onClick={() => onRespond("cancel")}>{partial
      ? t("Cancel pending steps", "Cancelar pasos pendientes") : invoice ? t("Cancel review", "Cancelar revisión") : t("Cancel unfinished work", "Cancelar acciones pendientes")}</button>}
  </section>;
}

export function AssistantActionResults({ actions, language }: { actions: AgentOutcome[]; language: Props["language"] }) {
  const t = (en: string, es: string) => language === "es" ? es : en;
  if (!actions.length) return null;
  return <ul className="assistant-action-results">
    {actions.map((item) => <li key={`${item.tool}:${item.id}`}>
      {item.href ? <a href={workspacePathWithLanguage(item.href, language)}>{t(...titles[item.tool])}</a> : t(...titles[item.tool])}
      {" · "}{item.status === "uncertain" ? t("Delivery uncertain", "Entrega incierta") : item.status === "sent" ? t("Sent", "Enviado") : t("Saved", "Guardado")}
    </li>)}
  </ul>;
}

function PendingAction({ pending, language, busy, onRespond, lastAnswer }: Props & { pending: AgentPending }) {
  const t = (en: string, es: string) => language === "es" ? es : en;
  const invoiceConsent = useId();
  const [answer, setAnswer] = useState("");
  const [edits, setEdits] = useState<AgentFields>({});
  const money = (currency: string) => new Intl.NumberFormat(language === "es" ? "es-CR" : "en-US", {
    style: "currency", currency, minimumFractionDigits: 2,
  });
  if (pending.kind === "retry" && pending.savedInvoice) {
    const { vendor, reference, documentDate, amount, currency, parents } = pending.savedInvoice;
    return <div className="assistant-invoice">
      <header>
        <small>{t("Invoice", "Factura")} #{reference} · {documentDate}</small>
        <strong>{vendor}</strong><b>{money(currency).format(amount)}</b>
      </header>
      <div className="invoice-status" role="status">
        <strong>✓ {t("Receipt saved", "Comprobante guardado")}</strong>
        <strong>{t("Drive update unconfirmed", "Gasto en Drive sin confirmar")}</strong>
        <p>{pending.driveIssue === "changed"
          ? t("The sheet changed. Check the amount in Drive before adding it manually.", "La hoja cambió. Revisá el monto en Drive antes de sumarlo manualmente.")
          : pending.driveIssue === "readonly"
            ? t("The app needs edit access to this sheet.", "La aplicación necesita permiso de edición en esta hoja.")
            : t("We'll reuse this receipt. We can add the missing expense only if the sheet hasn't changed.", "Se usará el mismo comprobante. El gasto solo se sumará si falta y la hoja sigue igual.")}</p>
      </div>
      <details><summary>{t("View budget items", "Ver partidas")}</summary>{parents.map((label, i) => <p key={i}>{label}</p>)}</details>
      <button type="button" className="assistant-confirm" disabled={busy} onClick={() => onRespond("retry")}>
        {pending.driveIssue === "changed" ? t("Check Drive again", "Volver a verificar Drive") : t("Check and update Drive", "Verificar y completar en Drive")}
      </button>
    </div>;
  }
  if (pending.kind === "review") {
    const { action } = pending;
    if (action.tool === "saveDriveInvoice" && action.invoice) {
      const { currency, reference, vendor, amount, documentDate } = action.fields;
      const format = money(String(currency));
      const date = new Intl.DateTimeFormat(language === "es" ? "es-CR" : "en-US", {
        day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
      }).format(new Date(String(documentDate)));
      const prefix = "↳ Factura · " + reference + " · ";
      return <div className="assistant-invoice">
        <header>
          <small>{t("Invoice", "Factura")} #{reference} · {date}</small>
          <strong>{vendor}</strong><b>{format.format(Number(amount))}</b>
        </header>
        {action.invoice.changes.map(part => <section key={part.budgetLineId}>
          <small>{t("Budget item", "Partida")}</small>
          <strong>{part.label}</strong>
          <small>{part.details.length === 1 ? t("New line", "Nueva línea") : t("New lines", "Nuevas líneas")}</small>
          {part.details.map((detail, i) => {
            const line = detail.startsWith(prefix) ? detail.slice(prefix.length) : detail;
            const cost = / · (CRC|USD) (\d+\.\d{2})$/.exec(line);
            return <div className="invoice-line" key={i}>
              {cost && cost[1] === currency ? <><span>{line.slice(0, cost.index)}</span><b>+{format.format(Number(cost[2]))}</b></> : <span>{line}</span>}
            </div>;
          })}
          <div className="invoice-balance"><span>{t("Spending", "Gasto")}</span><span>{format.format(part.before)} → <b>{format.format(part.after)}</b></span></div>
        </section>)}
        <details>
          <summary>{t("View details", "Ver detalles")}</summary>
          <p>{t("File", "Archivo")} · {action.labels.uploadId}</p>
          {action.invoice.changes.map(part => <p key={part.budgetLineId}>{part.tab}!{part.address} · +{format.format(part.amount)}</p>)}
        </details>
        <p id={invoiceConsent}>{t("By approving, you confirm the invoice is paid in full and hasn't been counted yet. No payment or budget import will be made.", "Al aprobar, confirmás que la factura está pagada por completo y que el gasto aún no está incluido. No se registrará un pago ni se importará el presupuesto.")}</p>
        <button type="button" className="assistant-confirm" aria-describedby={invoiceConsent} disabled={busy} onClick={() => onRespond("approve", { confirmedPaid: true })}>
          {t("Approve Drive update and save receipt", "Aprobar gasto en Drive y crear comprobante")}
        </button>
      </div>;
    }
    return <>
      <strong>{t(...titles[action.tool])}</strong>
      {pending.question && <p>{pending.question}</p>}
      <form onSubmit={(event) => { event.preventDefault(); onRespond("approve", { fields: edits }); }}>
        {Object.entries(action.fields).map(([field, value]) => {
          const name = t(...(labels[field] || [field, field]));
          const current = edits[field] ?? value ?? "";
          const change = (value: string) => setEdits((previous) => ({ ...previous, [field]: field === "amount" && value !== "" ? Number(value) : value }));
          if (field.endsWith("Id") || field === "currency" || field === "expectedCurrency") {
            return <p className="assistant-run-value" key={field}><b>{name}</b> {action.labels[field] || value}</p>;
          }
          if (field === "paymentKind") {
            return <label key={field}>{name}<select value={current} onChange={(event) => change(event.target.value)}><option value="partial">{t("Installment", "Abono")}</option><option value="settlement">{t("Full payment", "Pago completo")}</option></select></label>;
          }
          return <label key={field}>{name}<input type={field.endsWith("Date") ? "date" : field === "amount" ? "number" : "text"} step={field === "amount" ? "0.01" : undefined} value={current} onChange={(event) => change(event.target.value)} /></label>;
        })}
        <button type="submit" className="assistant-confirm" disabled={busy}>{t("Approve and save", "Aprobar y guardar")}</button>
        {Object.keys(edits).length > 0 && <button type="button" className="assistant-open-draft" disabled={busy} onClick={() => onRespond("save", { fields: edits })}>{t("Save draft", "Guardar borrador")}</button>}
      </form>
    </>;
  }
  if (pending.kind === "input") return <>
    {pending.question !== lastAnswer && <p>{pending.question}</p>}
    {pending.options.length ? <div className="assistant-run-options">{pending.options.map((option) => <button type="button" className="assistant-open-draft" key={option.id} disabled={busy} onClick={() => onRespond("answer", { answer: option.id })}>{option.label}{option.suggested && ` · ${t("Last used", "Último usado")}`}</button>)}</div>
      : <form onSubmit={(event) => { event.preventDefault(); onRespond("answer", { answer }); }}>
        <input aria-label={t("Answer the pending question", "Responder la pregunta pendiente")} value={answer} onChange={(event) => setAnswer(event.target.value)} maxLength={1000} />
        <button type="submit" className="assistant-confirm" disabled={busy || !answer.trim()}>{t("Continue", "Continuar")}</button>
      </form>}
  </>;
  const feedback = formatAssistantActionFeedback(pending.question, language);
  return <>
    {feedback && feedback !== formatAssistantActionFeedback(lastAnswer || "", language) && <p>{feedback}</p>}
    <button type="button" className="assistant-confirm" disabled={busy} onClick={() => onRespond(pending.kind === "retry" ? "retry" : "continue")}>{pending.kind === "retry" ? t("Retry failed action", "Reintentar acción") : t("Resume work", "Retomar acciones")}</button>
  </>;
}
