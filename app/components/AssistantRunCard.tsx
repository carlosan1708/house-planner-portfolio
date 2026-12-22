"use client";

import { useId, useRef, useState } from "react";
import { formatAssistantActionFeedback, needsReceiptConfirmation, type ActionTool, type AgentFields, type AgentOutcome, type AgentPending, type AgentRunView, type RunFields } from "@/lib/assistant-run-types";

import { workspacePathWithLanguage } from "@/lib/workspace-navigation";

type Props = {
  run: AgentRunView;
  lastAnswer?: string;
  language: "en" | "es";
  busy: boolean;
  canReviseInvoice?: boolean;
  hasDraft?: boolean;
  onRespond: (action: "reviseInvoice" | "answer" | "approve" | "retry" | "continue" | "cancel" | "save", input?: RunFields) => void;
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
  const [dateEdit, setDateEdit] = useState<{ runId: string; date: string } | null>(null);
  const partial = run.pending?.kind === "retry" && run.pending.savedInvoice;
  const invoice = partial || (run.pending?.kind === "review" && run.pending.action.tool === "saveDriveInvoice")
    || (run.pending?.kind === "retry" && run.pending.receiptAction?.tool === "saveDriveInvoice");
  if (!run.active && !run.completed.length) return null;
  return <section className={invoice ? "assistant-proposal assistant-run invoice-card" : "assistant-proposal assistant-run"} aria-label={t("Assistant actions", "Acciones del asistente")}>
    <AssistantActionResults actions={run.completed} language={language} />
    {run.pending && <PendingAction key={`${run.id}:${run.revision}`} pending={run.pending} {...props}
      editedDate={dateEdit?.runId === run.id ? dateEdit.date : undefined}
      editDate={date => setDateEdit({ runId: run.id, date })} />}
    {run.active && <button type="button" className="assistant-open-draft" disabled={busy} onClick={() => onRespond("cancel")}>{partial
      ? t("Cancel pending steps", "Cancelar pasos pendientes") : invoice ? t("Cancel review", "Cancelar revisión") : t("Cancel unfinished work", "Cancelar acciones pendientes")}</button>}
  </section>;
}

export function AssistantActionResults({ actions, language }: { actions: AgentOutcome[]; language: Props["language"] }) {
  const t = (en: string, es: string) => language === "es" ? es : en;
  if (!actions.length) return null;
  return <ul className="assistant-action-results">
    {actions.map(item => {
      const paid = item.invoicePayment;
      if (paid && item.tool === "saveDriveInvoice") {
        const format = new Intl.NumberFormat(language === "es" ? "es-CR" : "en-US", { style: "currency", currency: paid.currency, minimumFractionDigits: 2 });
        return <li key={item.id} className="invoice-success">
          <strong>✓ {t("Payment recorded", "Pago registrado")} · {format.format(paid.amount)}</strong>
          <span>{paid.vendor} · #{paid.reference}</span>
          <span>{t("Payment date", "Fecha de pago")} · {new Intl.DateTimeFormat(language === "es" ? "es-CR" : "en-US", {
            day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
          }).format(new Date(paid.paymentDate))}</span>
          {paid.parts.map((part, i) => <span key={i}>{part.label}{part.line && " · " + part.line}{paid.parts.length > 1 && " · " + format.format(part.amount)}</span>)}
          <span>{t("Drive updated · Receipt linked", "Drive actualizado · Comprobante vinculado")}</span>
          {item.href && <a href={workspacePathWithLanguage(item.href, language)}>{t("View receipt", "Ver comprobante")}</a>}
        </li>;
      }
      return <li key={`${item.tool}:${item.id}`}>
      {item.href ? <a href={workspacePathWithLanguage(item.href, language)}>{t(...titles[item.tool])}</a> : t(...titles[item.tool])}
      {" · "}{item.status === "uncertain" ? t("Delivery uncertain", "Entrega incierta") : item.status === "sent" ? t("Sent", "Enviado") : t("Saved", "Guardado")}
    </li>;
    })}
  </ul>;
}

function PendingAction({ pending, run, language, busy, onRespond, lastAnswer, canReviseInvoice, hasDraft, editedDate, editDate }: Props & { pending: AgentPending; editedDate?: string; editDate: (date: string) => void }) {
  const t = (en: string, es: string) => language === "es" ? es : en;
  const invoiceConsent = useId();
  const [checked, setChecked] = useState(false);
  const [lineName, setLineName] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const proposedDate = (pending.kind === "review" ? pending.action : pending.kind === "retry" ? pending.receiptAction : null)?.invoice?.paymentDate;
  const paymentDate = proposedDate && pending.kind === "review" ? editedDate ?? proposedDate : proposedDate || "";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Costa_Rica" }).format(new Date());
  const invalidDate = proposedDate && (!paymentDate || paymentDate > today);
  const confirmReceipt = (consent: string, button: string, drive = true) => <>
    <label className="receipt-consent">
      <input type="checkbox" autoComplete="off" disabled={busy} checked={checked} onChange={event => setChecked(event.target.checked)} />
      <span id={invoiceConsent}>{consent}</span>
    </label>
    <button type="button" className="assistant-confirm" aria-describedby={invoiceConsent}
      disabled={busy || !checked || !run.receiptConfirmation || Boolean(invalidDate) || (drive && hasDraft)} onClick={() => {
        if (!checked || !run.receiptConfirmation || invalidDate || (drive && hasDraft)) return;
        setChecked(false);
        onRespond(pending.kind === "retry" ? "retry" : "approve", {
          receiptConfirmation: run.receiptConfirmation, ...(drive ? { confirmedPaid: checked } : {}), ...(proposedDate ? { paymentDate } : {}),
        });
      }}>{button}</button>
  </>;
  const [answer, setAnswer] = useState("");
  const [edits, setEdits] = useState<AgentFields>({});
  const money = (currency: string) => new Intl.NumberFormat(language === "es" ? "es-CR" : "en-US", {
    style: "currency", currency, minimumFractionDigits: 2,
  });
  if (pending.kind === "unavailable") return <p role="status">{pending.question}</p>;
  if (pending.kind === "retry" && pending.savedInvoice) {
    const { vendor, reference, documentDate, amount, currency, parents } = pending.savedInvoice;
    return <div className="assistant-invoice">
      <header>
        <small>{t("Invoice", "Factura")} #{reference} · {documentDate}</small>
        <strong>{vendor}</strong><b>{money(currency).format(amount)}</b>
      </header>
      <div className="invoice-status" role="status">
        <strong>✓ {t("Receipt saved", "Comprobante guardado")}</strong>
        {pending.driveIssue === "payment" ? <>
          <strong>✓ {t("Drive updated", "Drive actualizado")}</strong>
          <p>{t("Payment unconfirmed. Check Payments before completing this step.", "Pago sin confirmar. Revisá Pagos antes de completar este paso.")}</p>
        </> : <>
        <strong>{t("Drive update unconfirmed", "Gasto en Drive sin confirmar")}</strong>
        <p>{pending.driveIssue === "changed"
          ? t("The sheet changed. Check the amount in Drive before adding it manually.", "La hoja cambió. Revisá el monto en Drive antes de sumarlo manualmente.")
          : pending.driveIssue === "readonly"
            ? t("The app needs edit access to this sheet.", "La aplicación necesita permiso de edición en esta hoja.")
            : t("We'll reuse this receipt. We can add the missing expense only if the sheet hasn't changed.", "Se usará el mismo comprobante. El gasto solo se sumará si falta y la hoja sigue igual.")}</p>
        </>}
      </div>
      <details><summary>{t("View budget items", "Ver partidas")}</summary>{parents.map((label, i) => <p key={i}>{label}</p>)}</details>
      {proposedDate ? confirmReceipt(
        t("Complete only missing steps for the payment dated ", "Autorizo completar solo los pasos pendientes del pago del ") + paymentDate + ".",
        t("Verify and complete", "Verificar y completar")) : confirmReceipt(
        t("This invoice is paid in full. I authorize adding any missing expense to Drive.", "La factura está pagada por completo. Autorizo sumar el gasto en Drive si falta."),
        t("Check and update Drive", "Verificar y completar en Drive"))}
    </div>;
  }
  const action = pending.kind === "review" ? pending.action : pending.kind === "retry" ? pending.receiptAction : null;
  if (action) {
    if (action.tool === "attachReceipt" && needsReceiptConfirmation(action)) return <>
      <strong>{action.labels.uploadId || action.fields.uploadId}</strong>
      <p>{t("Payment", "Pago")} · {action.labels.paymentId || action.fields.paymentId}</p>
      {confirmReceipt(t("I authorize saving this file and linking it to this payment.", "Autorizo guardar este archivo y vincularlo a este pago."),
        t("Confirm and attach receipt", "Confirmar y adjuntar comprobante"), false)}
    </>;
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
        {action.invoice.replaces && pending.kind === "review" && <p role="status">
          <strong>{t("New review", "Nueva revisión")}</strong>{" · "}
          {t("The previous receipt was deleted. No changes yet.", "El comprobante anterior se eliminó. Todavía no guardé cambios.")}
        </p>}
        {action.invoice.changes.map(part => <section key={part.budgetLineId}>
          <small>{t("Budget item", "Partida")}</small>
          <strong>{part.label}</strong>
          {canReviseInvoice && pending.kind === "review" && action.invoice!.changes.length === 1 && (lineName === null ?
            <button ref={editButton} className="invoice-edit" type="button" disabled={busy || hasDraft}
              onClick={() => {
                setChecked(false);
                setLineName(part.details.length === 1 ? part.details[0].replace(prefix, "").replace(/ · (CRC|USD) \d+\.\d{2}$/, "").replaceAll(" · ", " – ").slice(0, 100)
                  : t("Miscellaneous expenses", "Gastos Varios"));
              }}>{part.details.length === 1 ? t("Edit line name", "Editar nombre de línea") : t("Group into one line", "Agrupar en una línea")}</button>
            : <form className="invoice-edit-form" onSubmit={event => {
                event.preventDefault();
                if (!busy && !hasDraft && lineName.trim() && !lineName.includes("·")) onRespond("reviseInvoice", { lineName: lineName.trim() });
              }}>
                <label>{t("Line name", "Nombre de la línea")}
                  <input autoFocus value={lineName} onFocus={event => event.target.select()} maxLength={100} disabled={busy}
                    onChange={event => setLineName(event.target.value)} />
                </label>
                <p>{lineName.includes("·") ? t("Remove the separator ·", "Quitá el separador ·") :
                  t("Same budget item and total", "Misma partida y total") + " · " + format.format(part.amount)}</p>
                <button className="invoice-edit" disabled={busy || hasDraft || !lineName.trim() || lineName.includes("·")}>{t("Update preview", "Actualizar propuesta")}</button>
                <button type="button" className="assistant-open-draft" disabled={busy} onClick={() => {
                  setLineName(null);
                  requestAnimationFrame(() => editButton.current?.focus());
                }}>{t("Discard edit", "Descartar edición")}</button>
              </form>)}
          <small>{part.details.length === 1 ? t("New line", "Nueva línea") : t("New lines", "Nuevas líneas")}</small>
          {part.details.map((detail, i) => {
            const line = detail.startsWith(prefix) ? detail.slice(prefix.length) : detail;
            const cost = / · (CRC|USD) (\d+\.\d{2})$/.exec(line);
            return <div className="invoice-line" key={i}>
              {cost && cost[1] === currency ? <><span>{line.slice(0, cost.index)}</span><b>+{format.format(Number(cost[2]))}</b></> : <span>{line}</span>}
            </div>;
          })}
          <div className="invoice-balance"><span>{t("Drive spending", "Gasto en Drive")}</span><span>{format.format(part.before)} → <b>{format.format(part.after)}</b></span></div>
        </section>)}
        <details>
          <summary>{t("View details", "Ver detalles")}</summary>
          <p>{t("File", "Archivo")} · {action.labels.uploadId}</p>
          {action.invoice.changes.map(part => <p key={part.budgetLineId}>{part.tab}!{part.address} · +{format.format(part.amount)}</p>)}
        </details>
        {lineName === null && (proposedDate ? <>
          <label className="invoice-date">{t("Payment date", "Fecha de pago")}
            <input type="date" value={paymentDate} max={today} required disabled={busy || pending.kind === "retry"}
              onChange={event => { editDate(event.target.value); setChecked(false); }} />
          </label>
          {invalidDate && <p role="alert">{t("Select a payment date up to today.", "Elegí una fecha de pago hasta hoy.")}</p>}
          <p>{t("Adds to Paid in House Planner, links the receipt and updates Drive.", "Se sumará a Pagado en House Planner, se vinculará el comprobante y se actualizará Drive.")}</p>
          {confirmReceipt(t("Paid in full. This expense is missing from Payments and Drive.", "Ya pagué la factura completa. Este gasto aún no figura en Pagos ni en Drive."),
            t("Confirm payment · ", "Confirmar pago · ") + format.format(Number(amount)))}
        </> : <>
        <p>{t("No payment will be recorded and no budget will be imported.", "No se registrará un pago ni se importará el presupuesto.")}</p>
        {confirmReceipt(pending.kind === "retry"
          ? t("The invoice is paid in full. I authorize completing any missing steps.", "La factura está pagada por completo. Autorizo completar solo los pasos pendientes.")
          : t("I confirm this invoice is paid in full and hasn't been counted in Drive.", "Confirmo que la factura está pagada por completo y que el gasto aún no está incluido en Drive."),
          t("Create receipt and update Drive", "Crear comprobante y actualizar Drive"))}
        </>)}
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
