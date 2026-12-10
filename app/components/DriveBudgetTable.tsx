"use client";

import { useState } from "react";
import type { useBudgetPayments } from "./BudgetLinePayments";
import { paymentRecordTitle } from "./payment-record-display";
import type { DriveBudgetView } from "@/lib/drive-budget-store";
import type { ExpensePaymentRecord } from "@/lib/expense-records";
import type { InventoryReceipt } from "@/lib/inventory";
import type { BudgetLine } from "@/lib/workbook";
import { budgetLineAnchor } from "@/lib/workspace-navigation";

type Language = "en" | "es";
type Detail = "payments" | "products" | "sources";
type Props = {
  lines: BudgetLine[];
  language: Language;
  formatMoney: (amount: number) => string;
  sources?: DriveBudgetView;
  payments: ReturnType<typeof useBudgetPayments> | null;
  paymentsModelVersion?: number;
  onSelectPayment: (payment: ExpensePaymentRecord) => void;
  onRegisterPayment?: (line: BudgetLine) => void;
  loadProducts?: () => void;
  products?: { receipts: InventoryReceipt[]; failed?: boolean } | null;
};

const t = (language: Language, english: string, spanish: string) => language === "es" ? spanish : english;

export default function DriveBudgetTable({ lines, ...props }: Props) {
  const { language } = props;
  return <table className="budget-sheet-table" aria-labelledby="budget-sheet-lines" role="table">
    <thead role="rowgroup">
      <tr role="row">
        <th scope="col" role="columnheader">{t(language, "Item", "Partida")}</th>
        <th scope="col" role="columnheader">{t(language, "Objective", "Objetivo")}</th>
        <th scope="col" role="columnheader">{t(language, "Quote", "Cotización")}</th>
        <th scope="col" role="columnheader">{t(language, "Paid", "Pagado")}</th>
        <th scope="col" role="columnheader">{t(language, "Details", "Detalles")}</th>
      </tr>
    </thead>
    {lines.map((line) => <DriveBudgetTableItem key={line.id} line={line} {...props} />)}
  </table>;
}

function DriveBudgetTableItem({ line, language, formatMoney, sources, payments, paymentsModelVersion, onSelectPayment, onRegisterPayment, loadProducts, products }: Omit<Props, "lines"> & { line: BudgetLine }) {
  const [opened, setOpened] = useState<Partial<Record<Detail, boolean>>>({});
  const id = budgetLineAnchor(line.id);
  const source = sources?.items[line.id];
  const metadata = [line.chapter, line.type, line.subcategory].filter(Boolean).join(" · ");
  const noData = t(language, "No data", "Sin dato");

  const details: Array<{ key: Detail; label: string; itemLabel: string; load?: () => void }> = [];
  if (payments) details.push({ key: "payments", label: t(language, "Payments", "Pagos"), itemLabel: t(language, "Payments for", "Pagos de"), load: payments.load });
  if (loadProducts) details.push({ key: "products", label: t(language, "Products", "Productos"), itemLabel: t(language, "Products for", "Productos de"), load: loadProducts });
  details.push({ key: "sources", label: t(language, "Spreadsheet rows", "Líneas de la hoja"), itemLabel: t(language, "Spreadsheet rows for", "Líneas de la hoja de") });

  const amounts = [
    { label: t(language, "Objective", "Objetivo"), value: sources?.sourceUnavailable || source?.objective === null ? noData : formatMoney(line.objective) },
    { label: t(language, "Quote", "Cotización"), value: sources?.sourceUnavailable || source?.quote === null ? noData : formatMoney(line.quote) },
    { label: t(language, "Paid", "Pagado"), value: formatMoney(line.paid) },
  ];

  return <tbody role="rowgroup" className="drive-budget-line" id={id} tabIndex={-1}>
    <tr className="budget-sheet-main-row" role="row">
      <th className="budget-sheet-item" scope="row" role="rowheader">
        <h4>{line.item}</h4>
        {metadata && <p>{metadata}</p>}
        {line.outsideObjective && <span className="budget-sheet-outside">{t(language, "Outside objective", "Fuera de objetivo")}</span>}
      </th>
      {amounts.map(({ label, value }) => <td className="budget-sheet-value" key={label} role="cell"><span>{label}</span><strong>{value}</strong></td>)}
      <td className="budget-sheet-controls" role="cell">
        <div className="budget-sheet-disclosures">
          {details.map(({ key, label, itemLabel, load }) => <button
            type="button" key={key} aria-label={`${itemLabel} ${line.item}`}
            aria-expanded={Boolean(opened[key])} aria-controls={opened[key] ? `${id}-${key}` : undefined}
            aria-describedby={key === "sources" && source?.sources.length ? `${id}-source-count` : undefined}
            onClick={() => {
              if (!opened[key]) load?.();
              setOpened((current) => ({ ...current, [key]: !current[key] }));
            }}
          >{label}{key === "sources" && Boolean(source?.sources.length) && <span className="budget-sheet-detail-count" id={`${id}-source-count`}>{source?.sources.length}</span>}</button>)}
        </div>
      </td>
    </tr>
    {details.map(({ key, label }) => opened[key] && <tr className="budget-sheet-subrow" role="row" key={key} id={`${id}-${key}`}>
      <td colSpan={5} role="cell">
        <div className="budget-sheet-detail">
          <h5>{label}</h5>
          {key === "payments" && payments && <PaymentRows line={line} language={language} formatMoney={formatMoney} data={payments} paymentsModelVersion={paymentsModelVersion} onSelectPayment={onSelectPayment} onRegisterPayment={onRegisterPayment} />}
          {key === "products" && <ProductRows lineId={line.id} language={language} data={products} />}
          {key === "sources" && <SourceRows lineId={line.id} language={language} data={sources} />}
        </div>
      </td>
    </tr>)}
  </tbody>;
}

function PaymentRows({ line, language, formatMoney, data, paymentsModelVersion, onSelectPayment, onRegisterPayment }: Pick<Props, "language" | "formatMoney" | "paymentsModelVersion" | "onSelectPayment" | "onRegisterPayment"> & { line: BudgetLine; data: NonNullable<Props["payments"]> }) {
  const payments = data.payments.filter((payment) => payment.budgetLineId === line.id);
  const documentedHistorical = payments.filter((payment) => payment.accountingMode !== "ledger").reduce((sum, payment) => sum + payment.amount, 0);
  const historical = paymentsModelVersion === 2 ? 0 : Math.max(0, (line.workbookPaid || 0) - documentedHistorical);
  return <>
    {data.error
      ? <p role="alert">{data.error} <button className="secondary-button" type="button" onClick={data.retry}>{t(language, "Retry", "Reintentar")}</button></p>
      : data.loading ? <p role="status">{t(language, "Loading payments…", "Cargando pagos…")}</p> : <>
        {!payments.length && !historical && <p>{t(language, "No payments recorded.", "Todavía no hay pagos registrados.")}</p>}
        {historical > 0 && <p>{t(language, "Historical Excel amount", "Importe histórico de Excel")} · {formatMoney(historical)}</p>}
        {payments.length > 0 && <ul>{payments.map((payment) => {
          const references = [payment.paymentDate, ...(payment.documents?.map((document) => document.title) || [payment.documentTitle])].filter(Boolean).join(" · ");
          return <li key={payment.id}><button type="button" className="secondary-button" onClick={() => onSelectPayment(payment)}>{paymentRecordTitle(payment, language)} · {formatMoney(payment.amount)}</button>{references && <small>{references}</small>}</li>;
        })}</ul>}
      </>}
    {onRegisterPayment && <button type="button" className="secondary-button" onClick={() => onRegisterPayment(line)}>{t(language, "Record payment", "Registrar pago")}</button>}
  </>;
}

function ProductRows({ lineId, language, data }: { lineId: string; language: Language; data: Props["products"] }) {
  if (!data) return <p role="status">{t(language, "Loading products…", "Cargando productos…")}</p>;
  if (data.failed) return <p role="alert">{t(language, "Products could not be loaded.", "No se pudieron cargar los productos.")}</p>;
  const products = data.receipts.flatMap((receipt) => receipt.products.filter((item) => item.budgetLineId === lineId));
  return products.length
    ? <ul>{products.map((product, index) => <li key={index}>{product.name}{product.quantity !== null && ` · ${product.quantity} ${product.unit}`}</li>)}</ul>
    : <p>{t(language, "No linked products.", "Todavía no hay productos vinculados.")}</p>;
}

function SourceRows({ lineId, language, data }: { lineId: string; language: Language; data: Props["sources"] }) {
  const source = data?.items[lineId];
  if (!source?.sources.length) return <p>{data?.sourceUnavailable
    ? t(language, "Spreadsheet rows could not be loaded.", "No se pudieron cargar las filas de origen.")
    : data?.analyzedAt
      ? t(language, "No spreadsheet rows in the last analysis.", "El último análisis no contiene filas de origen para esta partida.")
      : t(language, "Source rows appear after an analysis is applied.", "Las filas de origen aparecen al aplicar un análisis.")}</p>;
  return <>
    {source.summary && <p>{source.summary}</p>}
    <ul className="budget-sheet-sources">{source.sources.map((row, index) => <li key={index}><strong>{row.tab} · {row.range}</strong><p>{row.text}</p></li>)}</ul>
  </>;
}
