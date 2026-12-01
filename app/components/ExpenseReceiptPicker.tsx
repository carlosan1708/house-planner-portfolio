"use client";

import Image from "next/image";
import { useId, useState } from "react";
import type { ExpenseDocumentRecord, ExpensePaymentRecord } from "@/lib/expense-records";
import { expenseCash, receiptAmounts } from "./expense-receipt-amounts";
import "./expense-receipt-picker.css";

const priceText = (value: string) => value.replace(/\s|\u20a1|\$|crc|usd/gi, "");

export default function ExpenseReceiptPicker({ documents, selectedIds, onToggle, language, busy = false, paymentsByReceipt }: {
  documents: ExpenseDocumentRecord[]; selectedIds: string[]; onToggle: (id: string) => void;
  language: "en" | "es"; busy?: boolean; paymentsByReceipt: Map<string, ExpensePaymentRecord[]>;
}) {
  const es = language === "es";
  const heading = useId();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const priceQuery = priceText(needle);
  const queriedCurrency = /\u20a1|crc/i.test(needle) ? "CRC" : /\$|usd/i.test(needle) ? "USD" : null;
  const matching = documents.flatMap((item) => {
    const payments = paymentsByReceipt.get(item.id) || [];
    const amounts = receiptAmounts(item, payments);
    const text = [item.title, item.reference, ...item.files.map((file) => file.name)].join(" ").toLocaleLowerCase();
    const matchesAmount = /^[\d.,]+$/.test(priceQuery) && amounts.some(({ amount, currency }) =>
      (!queriedCurrency || queriedCurrency === currency) && [
        String(amount), String(amount).replace(".", ","), expenseCash(amount, currency, "es"), expenseCash(amount, currency, "en"),
      ].some((value) => priceText(value).includes(priceQuery)));
    return text.includes(needle) || matchesAmount ? [{ item, amounts, count: payments.length }] : [];
  });
  return <section className="expense-receipt-picker" aria-labelledby={heading}>
    <div className="expense-receipt-picker-heading"><h3 id={heading}>{es ? "Comprobantes existentes" : "Existing receipts"}</h3><span role="status">{selectedIds.length} {es ? (selectedIds.length === 1 ? "seleccionado" : "seleccionados") : "selected"}</span></div>
    <p>{es ? "El mismo comprobante puede respaldar varios pagos. Elegirlo no crea otro gasto." : "The same receipt can support several payments. Selecting it does not create another expense."}</p>
    <input type="search" aria-label={es ? "Buscar comprobantes" : "Search receipts"} value={query} disabled={busy} placeholder={es ? "Buscar por nombre, referencia o monto…" : "Search by name, reference or amount…"} onChange={(event) => setQuery(event.target.value)} />
    {matching.length ? <ul className="expense-receipt-picker-grid">{matching.map(({ item, amounts, count }, index) => {
      const selected = selectedIds.includes(item.id), file = item.files[0];
      const amountId = `${heading}-amount-${index}`;
      return <li key={item.id}><button type="button" aria-label={item.title} aria-describedby={amounts.length ? amountId : undefined} aria-pressed={selected} disabled={busy} className={selected ? "selected" : ""} onClick={() => onToggle(item.id)}>
        <span className="expense-receipt-picker-thumbnail" aria-hidden="true">{file?.isImage ? <Image unoptimized src={file.thumbnailUrl || file.previewUrl} width={240} height={160} alt="" /> : <span>{file?.contentType === "application/pdf" ? "PDF" : es ? "ARCHIVO" : "FILE"}</span>}<i>{selected ? "✓" : "+"}</i></span>
        <b>{item.title}</b>
        {amounts.length > 0 && <small id={amountId}>{[...new Set(amounts.map(({ amount, currency }) => expenseCash(amount, currency, language)))].join(" · ")}</small>}
        <small>{count ? (es ? `En ${count} ${count === 1 ? "pago" : "pagos"} · reutilizable` : `In ${count} ${count === 1 ? "payment" : "payments"} · reusable`) : (es ? "Pendiente de vincular" : "Pending link")}</small>
      </button></li>;
    })}</ul> : <p>{needle ? (es ? "No hay comprobantes que coincidan." : "No receipts match your search.") : (es ? "Aún no hay comprobantes. Podés subirlos aquí o desde la biblioteca." : "No receipts yet. Upload them here or from the library.")}</p>}
  </section>;
}
