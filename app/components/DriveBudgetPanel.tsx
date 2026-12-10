"use client";

import { useEffect, useRef, useState } from "react";
import { readJsonResponse } from "@/lib/api-client";
import { budgetSheetEditPrompt } from "@/lib/budget-sheet-edit-prompt";
import type { ProjectCurrency } from "@/lib/currency";
import type { DriveBudgetReview } from "@/lib/drive-budget";
import type { DriveBudgetView } from "@/lib/drive-budget-store";
import { buildWorkspacePath } from "@/lib/workspace-navigation";

type Review = DriveBudgetReview & { impactToken: string };
type CopyState = { url: string; result: "copied" } | { url: string; result: "manual"; prompt: string };

export default function DriveBudgetPanel({ language, currency, projectId, view, fileUrl, canAnalyze, onChanged }: {
  language: "en" | "es"; currency: ProjectCurrency; projectId?: string; view?: DriveBudgetView; fileUrl?: string; canAnalyze: boolean; onChanged: () => Promise<boolean>;
}) {
  const [review, setReview] = useState<Review | null>(null);
  const [choices, setChoices] = useState<Array<string | null>>([]);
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
  const money = (value: number | null) => value === null ? (es ? "Sin dato" : "No data") : new Intl.NumberFormat(es ? "es-CR" : "en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);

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
  const dropped = review?.previous.filter((line) => !choices.includes(line.id)) || [];
  const affected = dropped.filter((line) => line.payments || line.products || line.purchases || line.historicalPaid);
  const legacyBlocked = affected.some((line) => line.historicalPaid > 0);
  const duplicate = choices.filter(Boolean).length !== new Set(choices.filter(Boolean)).size;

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
    setWorking(action); setMessage(""); setAnalysisReady(false);
    try {
      const response = await fetch("/api/budget/analysis", action === "review" ? { cache: "no-store" } : {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "analyze" ? { action } : { action, id: review?.id, impactToken: review?.impactToken, choices, confirm: true }),
      });
      const result = await readJsonResponse<{ review?: Review | null; applied?: boolean }>(response);
      if (result.applied) {
        setReview(null); setChoices([]);
        await onChanged();
      } else {
        const next = result.review || null;
        setReview(next);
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
      <p>{es ? "Elegí qué partida anterior conserva sus vínculos en cada fila nueva." : "Choose which previous item keeps its links on each new row."}</p>
      <ul>{review.items.map((item) => <li key={item.index}>
        <strong>{item.name}</strong> <small>{item.primary.tab} · {item.primary.range}</small>
        <p>{es ? "Objetivo" : "Objective"} {money(item.objective)} · {es ? "Cotización" : "Quote"} {money(item.quote)} · {item.outsideObjective ? es ? "Fuera de objetivo" : "Outside objective" : es ? "Dentro del objetivo" : "Within objective"}</p>
        <select aria-label={`${es ? "Partida anterior de" : "Previous item for"} ${item.name}`} value={choices[item.index] ?? ""} disabled={Boolean(working)} onChange={(event) => { const value = event.target.value; setChoices((current) => current.map((choice, index) => index === item.index ? value || null : choice)); }}>
          <option value="">{es ? "Partida nueva" : "New item"}</option>
          {review.previous.map((previous) => <option key={previous.id} value={previous.id}>{[previous.name, previous.chapter, previous.row && `${es ? "fila" : "row"} ${previous.row}`].filter(Boolean).join(" · ")}</option>)}
        </select>
      </li>)}</ul>
      {dropped.length > 0 && <p>{es ? `${dropped.length} partidas salen del presupuesto.` : `${dropped.length} items leave the budget.`}</p>}
      {affected.length > 0 && <ul aria-label={es ? "Partidas con vínculos afectadas" : "Affected linked items"}>
        {affected.map((line) => <li key={line.id}>{line.name} · {line.payments} {es ? "pagos" : "payments"} · {line.products} {es ? "productos" : "products"} · {line.purchases} {es ? "compras" : "purchases"}{line.historicalPaid > 0 && ` · ${money(line.historicalPaid)} ${es ? "de pagado histórico" : "historical paid"}`}</li>)}
      </ul>}
      {affected.length > 0 && <p>{es ? "Los pagos y productos de las partidas retiradas quedan disponibles en Gastos e Inventario." : "Payments and products from removed items remain available in Expenses and Inventory."}</p>}
      {legacyBlocked && <p role="alert">{es ? "Para conservar los importes históricos de Excel, vinculá esas partidas a una fila de la propuesta." : "To preserve historical Excel amounts, link those previous items to a proposed row."}</p>}
      {duplicate && <p role="alert">{es ? "Seleccioná cada partida anterior una sola vez." : "Select each previous item only once."}</p>}
      <div className="budget-actions">
        <button className="primary-button" type="button" disabled={Boolean(working) || legacyBlocked || duplicate} onClick={() => void submit("apply")}>{es ? "Confirmar y aplicar presupuesto" : "Confirm and apply budget"}</button>
        <button className="secondary-button" type="button" disabled={Boolean(working)} onClick={() => void submit("review")}>{es ? "Recargar propuesta" : "Reload review"}</button>
      </div>
    </section>}
  </section>;
}
