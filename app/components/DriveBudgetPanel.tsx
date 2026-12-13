"use client";

import { useEffect, useRef, useState } from "react";
import { readJsonResponse } from "@/lib/api-client";
import { budgetSheetEditPrompt } from "@/lib/budget-sheet-edit-prompt";
import type { ProjectCurrency } from "@/lib/currency";
import type { DriveBudgetReview, DriveBudgetReviewFields } from "@/lib/drive-budget";
import { driveBudgetPaymentDifference } from "@/lib/drive-budget-spending";
import type { DriveBudgetView } from "@/lib/drive-budget-store";
import { buildWorkspacePath } from "@/lib/workspace-navigation";

type Review = DriveBudgetReview & { impactToken: string };
type CopyState = { url: string; result: "copied" } | { url: string; result: "manual"; prompt: string };
const reviewFieldLabels = {
  name: ["Partida", "Budget item"],
  objective: ["Objetivo", "Objective"],
  quote: ["Cotización", "Quote"],
  outsideObjective: ["Clasificación", "Classification"],
  chapter: ["Capítulo", "Chapter"],
  type: ["Tipo", "Type"],
  subcategory: ["Subcategoría", "Subcategory"],
  supplier: ["Proveedor", "Supplier"],
  status: ["Estado", "Status"],
} satisfies Record<keyof DriveBudgetReviewFields, [string, string]>;
const reviewFields = Object.keys(reviewFieldLabels) as Array<keyof DriveBudgetReviewFields>;

function BudgetReviewComparison({ before, after, es, money }: {
  before?: DriveBudgetReviewFields; after?: DriveBudgetReviewFields; es: boolean; money: (value: number) => string;
}) {
  const fields = reviewFields.filter((key) => (before?.[key] ?? "") !== (after?.[key] ?? ""));
  if (!fields.length) return null;
  const format = (key: keyof DriveBudgetReviewFields, value: DriveBudgetReviewFields[keyof DriveBudgetReviewFields] | undefined) => {
    if (typeof value === "number") return money(value);
    if (typeof value === "boolean") return value
      ? (es ? "Fuera de objetivo" : "Outside objective")
      : (es ? "Dentro del objetivo" : "Within objective");
    if (!es && key === "status" && value) {
      return value === "Completada" ? "Completed" : value === "En progreso" ? "In progress" : "Pending";
    }
    return value || "—";
  };
  return <table className="drive-budget-comparison">
    <thead><tr>
      <th scope="col">{es ? "Campo" : "Field"}</th>
      <th scope="col">{es ? "Antes" : "Before"}</th>
      <th scope="col">{es ? "Después" : "After"}</th>
    </tr></thead>
    <tbody>{fields.map((key) => <tr key={key}>
      <th scope="row">{reviewFieldLabels[key][es ? 0 : 1]}</th>
      <td>{format(key, before?.[key])}</td>
      <td>{format(key, after?.[key])}</td>
    </tr>)}</tbody>
  </table>;
}

export default function DriveBudgetPanel({ language, currency, projectId, view, fileUrl, canAnalyze, onChanged }: {
  language: "en" | "es"; currency: ProjectCurrency; projectId?: string; view?: DriveBudgetView; fileUrl?: string; canAnalyze: boolean; onChanged: () => Promise<boolean>;
}) {
  const [review, setReview] = useState<Review | null>(null);
  const [choices, setChoices] = useState<Array<string | null>>([]);
  const [selectedPayments, setSelectedPayments] = useState<Record<number, number>>({});
  const [savedPaymentCount, setSavedPaymentCount] = useState(0);
  const [working, setWorking] = useState("");
  const [message, setMessage] = useState("");
  const [analysisReady, setAnalysisReady] = useState(false);
  const [copyState, setCopyState] = useState<CopyState | null>(null);
  const copyButtonRef = useRef<HTMLButtonElement>(null);
  const es = language === "es";
  const active = Boolean(view);
  const url = view?.fileUrl || fileUrl;
  const spreadsheetUrl = view?.fileUrl;
  const copyResult = copyState?.url === spreadsheetUrl ? copyState : null;
  const money = new Intl.NumberFormat(es ? "es-CR" : "en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format;

  useEffect(() => {
    if (!active || !canAnalyze) return;
    const controller = new AbortController();
    void fetch("/api/budget/analysis", { cache: "no-store", signal: controller.signal }).then((response) => readJsonResponse<{ review: Review | null }>(response)).then(({ review: pending }) => {
      if (controller.signal.aborted || !pending) return;
      setReview((current) => current || pending);
      setChoices((current) => current.length ? current : pending.items.map((item) => item.previousId));
    }).catch(() => undefined);
    return () => controller.abort();
  }, [active, canAnalyze]);

  useEffect(() => {
    if (copyState?.result !== "copied") return;
    const timer = window.setTimeout(() => setCopyState(null), 2500);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  if (!active && (!canAnalyze || !url)) return null;
  const previousById = new Map(review?.previous.map((line) => [line.id, line]));
  const suggestedPayments = review?.items.flatMap((item) => {
    const matched = choices[item.index];
    const previous = matched ? previousById.get(matched) : undefined;
    const amount = driveBudgetPaymentDifference(item.sourceSpent, previous?.recordedPaid, previous?.importedSheetTotal);
    return amount > 0 ? [{ index: item.index, name: item.name, amount }] : [];
  }) ?? [];
  const paymentItems = suggestedPayments.filter(({ index, amount }) => selectedPayments[index] === amount)
    .map(({ index, amount }) => ({ index, amount }));
  const selectionCounts = new Map<string, number>();
  for (const choice of choices) if (choice) selectionCounts.set(choice, (selectionCounts.get(choice) ?? 0) + 1);
  const changes = review?.items.flatMap((item) => {
    const selected = choices[item.index] ?? null;
    const previous = selected ? previousById.get(selected) : undefined;
    const conflicts = selected !== null && (selectionCounts.get(selected) ?? 0) > 1;
    if (previous?.snapshot.hash === item.snapshot.hash && selected === item.previousId && !conflicts) return [];
    return [{ item, previous, conflicts }];
  }) ?? [];
  const dropped = review?.previous.filter((line) => !selectionCounts.has(line.id)) || [];
  const added = changes.filter(({ previous }) => !previous).length;
  const modified = changes.length - added;
  const affected = dropped.filter((line) => line.payments || line.products || line.purchases || line.historicalPaid);
  const legacyBlocked = affected.some((line) => line.historicalPaid > 0);
  const duplicate = [...selectionCounts.values()].some((count) => count > 1);

  async function copyEditPrompt() {
    if (!spreadsheetUrl || !projectId) return;
    const path = buildWorkspacePath({ projectId, section: "expenses", budgetScope: null });
    const paymentsUrl = new URL(path, window.location.origin);
    paymentsUrl.searchParams.set("expenseTab", "payments");
    const prompt = budgetSheetEditPrompt(spreadsheetUrl, paymentsUrl.href, currency, language);
    try {
      await navigator.clipboard.writeText(prompt);
      setCopyState({ url: spreadsheetUrl, result: "copied" });
    } catch {
      setCopyState({ url: spreadsheetUrl, result: "manual", prompt });
    }
  }

  async function submit(action: "analyze" | "apply" | "review") {
    if (action === "analyze" && !active && !window.confirm(es ? "¿Activar la edición en Google Sheets y analizar la hoja? El plan publicado seguirá visible hasta que apliqués una propuesta." : "Switch editing to Google Sheets and analyze the spreadsheet? The published plan remains visible until you apply an analysis.")) return;
    setWorking(action); setMessage(""); setAnalysisReady(false); setSavedPaymentCount(0);
    try {
      const response = await fetch("/api/budget/analysis", action === "review" ? { cache: "no-store" } : {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "analyze" ? { action } : { action, id: review?.id, impactToken: review?.impactToken, choices, confirm: true, ...(paymentItems.length ? { paymentItems } : {}) }),
      });
      const result = await readJsonResponse<{ review?: Review | null; applied?: boolean }>(response);
      if (result.applied) {
        setReview(null); setChoices([]); setSelectedPayments({});
        setSavedPaymentCount(paymentItems.length);
        await onChanged();
      } else {
        const next = result.review || null;
        setReview(next);
        setSelectedPayments({});
        setChoices(next ? next.items.map((item) => item.previousId) : []);
        setAnalysisReady(action === "analyze" && next !== null);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : es ? "No se pudo completar el análisis." : "The analysis could not be completed.");
    } finally {
      if (action === "analyze" && !active) await onChanged().catch(() => false);
      setWorking("");
    }
  }

  return <section className="google-editing-panel drive-budget-panel" aria-label={es ? "Análisis de Google Sheets" : "Google Sheets analysis"}>
    <div><b>{es ? "Presupuesto en Google Sheets" : "Budget in Google Sheets"}</b>
      {active && <p>{view?.analyzedAt ? `${es ? "Último análisis" : "Last analysis"} · ${new Intl.DateTimeFormat(es ? "es-CR" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(view.analyzedAt))} · ${es ? "Revisión" : "Revision"} ${view.revision}` : es ? "El proyecto conserva la versión anterior hasta que se aplique el primer análisis." : "The project keeps the previous budget until its first analysis is applied."}</p>}
    </div>
    {message && <p role="alert">{message}</p>}
    {savedPaymentCount > 0 && <p role="status">{es ? "Los pagos seleccionados se registraron. Podés editar sus detalles y agregar comprobantes en Gastos." : "The selected payments were recorded. Edit their details or add receipts in Expenses."}</p>}
    <div className="budget-actions">
      {url && active && <a className="secondary-button link-button" href={url} target="_blank" rel="noopener noreferrer">{es ? "Abrir en Google Sheets ↗" : "Open in Google Sheets ↗"}</a>}
      {spreadsheetUrl && projectId && <button ref={copyButtonRef} className="secondary-button" type="button" onClick={() => void copyEditPrompt()}>{es ? "Copiar prompt de gasto real" : "Copy actual spending prompt"}</button>}
      {canAnalyze && url && <button className="primary-button" type="button" disabled={Boolean(working)} onClick={() => void submit("analyze")}>{working === "analyze" ? es ? "Analizando…" : "Analyzing…" : es ? "Analizar con IA" : "Analyze with AI"}</button>}
    </div>
    {copyResult?.result === "copied" && <p className="drive-budget-copy-status" role="status">{es ? "Prompt copiado para Codex o Claude." : "Prompt copied for Codex or Claude."}</p>}
    {copyResult?.result === "manual" && <div className="drive-budget-copy-fallback">
      <label>
        {es ? "Copiá este prompt y pegalo en Codex o Claude." : "Copy this prompt into Codex or Claude."}
        <textarea rows={9} readOnly autoFocus onFocus={(event) => event.currentTarget.select()} value={copyResult.prompt} />
      </label>
      <button type="button" className="secondary-button" onClick={() => {
        setCopyState(null);
        copyButtonRef.current?.focus();
      }}>{es ? "Cerrar" : "Close"}</button>
    </div>}
    <div className="drive-budget-analysis-status" role="status" aria-atomic="true">
      {working === "analyze" ? <div className="drive-budget-analysis-progress">
        <p><strong>{es ? "Analizando la hoja con IA" : "Analyzing the sheet with AI"}</strong></p>
        <p>{es ? "Estamos leyendo Google Sheets y preparando la propuesta para que la revisés. Esto puede tardar unos minutos." : "We're reading Google Sheets and preparing a proposal for your review. This may take a few minutes."}</p>
        <progress aria-label={es ? "Progreso del análisis de presupuesto" : "Budget analysis progress"} />
      </div> : analysisReady && <p>{es ? "El análisis está listo para revisar." : "The analysis is ready to review."}</p>}
    </div>
    {review && <section className="drive-budget-review" aria-label={es ? "Revisión del análisis" : "Analysis review"}>
      <h3>{es ? "Revisar antes de aplicar" : "Review before applying"}</h3>
      <p role="status">{es
        ? `Sin cambios ${review.items.length - changes.length} · Modificadas ${modified} · Nuevas ${added} · Retiradas ${dropped.length}`
        : `Unchanged ${review.items.length - changes.length} · Modified ${modified} · New ${added} · Removed ${dropped.length}`}</p>
      {changes.length === 0 && dropped.length === 0
        ? <p>{es ? "Los campos de las partidas coinciden con el presupuesto publicado." : "The item fields match the published budget."}</p>
        : <ul className="drive-budget-changes">
          {changes.map(({ item, previous, conflicts }) => <li key={item.index}>
            <h4>{item.name}</h4>
            <p>{!previous ? (es ? "Nueva" : "New") : conflicts ? (es ? "Vínculo duplicado" : "Duplicate link") : (es ? "Modificada" : "Modified")} · {item.primary.tab} · {item.primary.range}</p>
            <BudgetReviewComparison before={previous?.snapshot.fields} after={item.snapshot.fields} es={es} money={money} />
            <label>
              {es ? "Vincular con una partida anterior" : "Link to a previous item"}
              <select aria-label={`${es ? "Partida anterior de" : "Previous item for"} ${item.name}`} value={choices[item.index] ?? ""} disabled={Boolean(working)} onChange={(event) => {
                const value = event.target.value;
                setChoices((current) => current.map((choice, index) => index === item.index ? value || null : choice));
                setSelectedPayments((current) => ({ ...current, [item.index]: 0 }));
              }}>
                <option value="">{es ? "Partida nueva" : "New item"}</option>
                {review.previous.map((line) => <option key={line.id} value={line.id}>{[line.name, line.chapter, line.row && `${es ? "fila" : "row"} ${line.row}`].filter(Boolean).join(" · ")}</option>)}
              </select>
            </label>
          </li>)}
          {dropped.map((line) => <li key={line.id}>
            <h4>{line.name}</h4>
            <p>{es ? "Retirada" : "Removed"}</p>
            <BudgetReviewComparison before={line.snapshot.fields} es={es} money={money} />
          </li>)}
        </ul>}
      {suggestedPayments.length > 0 && <fieldset>
        <legend>{es ? "Pagos de Google Sheets por confirmar" : "Confirm Google Sheets payments"}</legend>
        <p>{es ? "Seleccioná solo diferencias que correspondan a pagos reales. Se registran sin comprobante y podés completarlos en Gastos." : "Select only differences that are actual payments. They are recorded without a receipt and can be completed in Expenses."}</p>
        <ul>{suggestedPayments.map(({ index, name, amount }) => <li key={index}>
          <label>
            <input type="checkbox" checked={selectedPayments[index] === amount} disabled={Boolean(working)} onChange={(event) =>
              setSelectedPayments((current) => ({ ...current, [index]: event.target.checked ? amount : 0 }))} />
            {name} · {money(amount)}
          </label>
        </li>)}</ul>
      </fieldset>}
      {affected.length > 0 && <ul aria-label={es ? "Partidas con vínculos afectadas" : "Affected linked items"}>
        {affected.map((line) => <li key={line.id}>{line.name} · {line.payments} {es ? "pagos" : "payments"} · {line.products} {es ? "productos" : "products"} · {line.purchases} {es ? "compras" : "purchases"}{line.historicalPaid > 0 && ` · ${money(line.historicalPaid)} ${es ? "de pagado histórico" : "historical paid"}`}</li>)}
      </ul>}
      {affected.length > 0 && <p>{es ? "Los pagos y productos de las partidas retiradas quedan disponibles en Gastos e Inventario." : "Payments and products from removed items remain available in Expenses and Inventory."}</p>}
      {legacyBlocked && <p role="alert">{es ? "Para conservar los importes históricos de Excel, vinculá esas partidas a una fila de la propuesta." : "To preserve historical Excel amounts, link those previous items to a proposed row."}</p>}
      {duplicate && <p role="alert">{es ? "Seleccioná cada partida anterior una sola vez." : "Select each previous item only once."}</p>}
      {paymentItems.length > 100 && <p role="alert">{es ? "Seleccioná hasta 100 pagos por análisis." : "Select up to 100 payments per analysis."}</p>}
      <div className="budget-actions">
        <button className="primary-button" type="button" disabled={Boolean(working) || legacyBlocked || duplicate || paymentItems.length > 100} onClick={() => void submit("apply")}>{es ? "Confirmar y aplicar presupuesto" : "Confirm and apply budget"}</button>
        <button className="secondary-button" type="button" disabled={Boolean(working)} onClick={() => void submit("review")}>{es ? "Recargar propuesta" : "Reload review"}</button>
      </div>
    </section>}
  </section>;
}
