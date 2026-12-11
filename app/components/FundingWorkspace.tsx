"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { FUNDING_KINDS, FUNDING_NOTE_LIMIT, fundingTotals, type FundingKind, type FundingSource, type FundingView } from "@/lib/funding";
import "./funding.css";

type Session = { token: string; expiresAt: number };
type SourceDraft = { id?: string; name: string; kind: FundingKind; committed: string; received: string; notes: string };
const newSource: SourceDraft = { name: "", kind: "own", committed: "", received: "", notes: "" };
const kindLabels = {
  own: ["Aporte propio", "Own funds"], loan: ["Crédito", "Loan"],
  family: ["Aporte familiar", "Family contribution"], other: ["Otro", "Other"],
};

async function fundingRequest<T>(url: string, token = "", body?: object, method = "POST", signal?: AbortSignal) {
  const response = await fetch(url, {
    method: body ? method : "GET", cache: "no-store", signal,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { "x-funding-unlock": token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "unavailable");
  return result as T;
}

export default function FundingWorkspace({ projectId, language }: { projectId: string; language: "es" | "en" }) {
  const es = language === "es";
  const t = (spanish: string, english: string) => es ? spanish : english;
  const url = `/api/funding?projectId=${encodeURIComponent(projectId)}`;
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [view, setView] = useState<FundingView | null>(null);
  const [draft, setDraft] = useState<SourceDraft | null>(null);
  const [changingPin, setChangingPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sourceName = useRef<HTMLInputElement>(null);
  const draftKey = draft ? draft.id ?? "new" : null;

  useEffect(() => {
    if (draftKey) sourceName.current?.focus();
  }, [draftKey]);

  useEffect(() => {
    const controller = new AbortController();
    fundingRequest<{ configured: boolean }>(url, "", undefined, "GET", controller.signal)
      .then((status) => setConfigured(status.configured))
      .catch(() => { if (!controller.signal.aborted) setError("unavailable"); });
    return () => controller.abort();
  }, [url]);

  useEffect(() => {
    if (!session) return;
    const timer = window.setTimeout(() => {
      setSession(null); setView(null); setDraft(null); setChangingPin(false); setError("expired");
    }, Math.max(0, session.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [session]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (failure) {
      const code = failure instanceof Error ? failure.message : "unavailable";
      if (code === "locked" || code === "forbidden") {
        setSession(null); setView(null); setDraft(null); setChangingPin(false);
      }
      if (code === "already_configured" || code === "pin_required") setConfigured(code === "already_configured");
      setError(code);
    } finally { setBusy(false); }
  }

  function submitPin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const pin = fields.get("pin");
    const action = changingPin ? "change_pin" : configured ? "unlock" : "setup";
    if (action !== "unlock" && pin !== fields.get("confirmPin")) { setError("pin_mismatch"); return; }
    form.reset();
    void run(async () => {
      const unlocked = await fundingRequest<Session>(url, session?.token, { action, pin });
      setConfigured(true);
      const nextView = await fundingRequest<FundingView>(url, unlocked.token);
      setSession(unlocked);
      setView(nextView);
      setChangingPin(false);
    });
  }

  function lock() {
    const token = session?.token;
    setSession(null); setView(null); setDraft(null); setChangingPin(false);
    if (token) void run(async () => { await fundingRequest(url, token, { action: "lock" }); });
  }

  function updateSource(action: "save" | "remove", values: object) {
    if (!session || !view) return;
    const { token } = session;
    const { currency, revision } = view;
    void run(async () => {
      const next = await fundingRequest<Pick<FundingView, "sources" | "revision">>(
        url, token, { action, currency, revision, ...values }, "PATCH",
      );
      setView((current) => current && { ...current, ...next });
      setDraft(null);
    });
  }

  const messages: Record<string, string> = {
    invalid_pin: t("Ingresá un PIN de 6 a 12 dígitos.", "Enter a PIN with 6 to 12 digits."),
    wrong_pin: t("El PIN es incorrecto.", "The PIN is incorrect."),
    pin_mismatch: t("Los PIN no coinciden.", "The PINs do not match."),
    too_many_attempts: t("Demasiados intentos. Volvé a intentar en 15 minutos.", "Too many attempts. Try again in 15 minutes."),
    expired: t("La sesión de Funding venció. Ingresá el PIN para continuar.", "This Funding session expired. Enter your PIN to continue."),
    stale: t("Funding cambió en otra sesión. Actualizá los datos antes de editar.", "Funding changed in another session. Refresh before editing."),
    locked: t("Funding está bloqueado. Ingresá el PIN para continuar.", "Funding is locked. Enter your PIN to continue."),
    already_configured: t("Ya hay un PIN para el proyecto. Ingresalo para continuar.", "The project already has a PIN. Enter it to continue."),
    invalid_source: t("Revisá que el monto recibido esté entre cero y el comprometido.", "Check that the received amount is between zero and the committed amount."),
    invalid_notes: t("La nota admite hasta 1 000 caracteres.", "The note can contain up to 1,000 characters."),
    source_limit: t("Se alcanzó el límite de 100 fuentes.", "The 100-source limit has been reached."),
    forbidden: t("Tu cuenta no tiene acceso a Funding.", "Your account cannot access Funding."),
  };
  const message = error && <p className="funding-warning" role="alert">{messages[error] || t("No pudimos completar la operación.", "We couldn't complete the request.")}</p>;

  function pinForm(confirm: boolean) {
    return <form className="funding-pin-form" onSubmit={submitPin}>
      <label>{confirm ? t("Nuevo PIN", "New PIN") : "PIN"}
        <input name="pin" type="password" autoComplete={confirm ? "new-password" : "current-password"} inputMode="numeric" pattern="[0-9]{6,12}" maxLength={12} required />
      </label>
      {confirm && <label>{t("Confirmar PIN", "Confirm PIN")}
        <input name="confirmPin" type="password" autoComplete="new-password" inputMode="numeric" pattern="[0-9]{6,12}" maxLength={12} required />
      </label>}
      <div className="funding-actions">
        <button className="primary-button" disabled={busy}>{confirm ? t("Guardar PIN", "Save PIN") : t("Desbloquear", "Unlock")}</button>
        {changingPin && <button type="button" className="secondary-button" onClick={() => setChangingPin(false)}>{t("Cancelar", "Cancel")}</button>}
      </div>
    </form>;
  }

  if (!session || !view) return <section className="funding funding-card funding-gate" aria-labelledby="funding-gate">
    <h2 id="funding-gate">{configured === false ? t("Configurá el PIN de Funding", "Set up the Funding PIN") : t("Funding privado", "Private Funding")}</h2>
    {message}
    {configured === null ? (
      error ? <button className="secondary-button" disabled={busy} onClick={() => void run(async () => setConfigured((await fundingRequest<{ configured: boolean }>(url)).configured))}>
        {t("Reintentar", "Try again")}
      </button> : <p role="status">{t("Cargando…", "Loading…")}</p>
    ) : <>
      <p>{configured ? t("Ingresá el PIN para ver las fuentes de fondos y la cobertura del proyecto.", "Enter your PIN to view funding sources and project coverage.")
        : t("Elegí de 6 a 12 dígitos. El PIN se comparte entre los administradores autorizados de este proyecto.", "Choose 6 to 12 digits. Authorized administrators of this project share the PIN.")}</p>
      {pinForm(!configured)}
    </>}
  </section>;

  const { sources, comparison, currency } = view;
  const totals = fundingTotals(sources, comparison);
  const outsideObjective = comparison?.outsideObjective;
  const outsideCategory = view.outsideObjectiveCategory === "gifts" ? t("Regalos", "Gifts") : t("Otros gastos", "Other expenses");
  const amount = new Intl.NumberFormat(es ? "es-CR" : "en-US", { style: "currency", currency, maximumFractionDigits: 2 });
  const money = (value: number | null) => value === null ? "—" : amount.format(value);
  const receivedRows = [
    { label: t("Fondos comprometidos", "Committed funding"), value: totals.committed, color: "committed" },
    { label: t("Fondos recibidos", "Received funding"), value: totals.received, color: "received" },
    { label: t("Gasto real total", "Total actual spending"), value: comparison?.spending.total ?? null, color: "spent" },
    { label: t("Gasto dentro del objetivo", "Spending within the objective"), value: comparison?.spending.withinObjective ?? null, color: "within-objective" },
    { label: t("Costo proyectado", "Projected cost"), value: comparison?.estimate ?? null, color: "projected" },
  ];
  const scale = Math.max(1, ...receivedRows.map(({ value }) => value ?? 0));
  return <div className="funding">
    <header className="funding-header">
      <div><h2>{t("Cobertura del proyecto", "Project funding coverage")}</h2><p>{t("Compará los fondos con el presupuesto publicado y los pagos registrados.", "Compare funding with the published budget and recorded payments.")}</p></div>
      <div className="funding-actions">
        <button className="secondary-button" disabled={busy} onClick={() => void run(async () => {
          const fresh = await fundingRequest<FundingView>(url, session.token);
          setView((current) => current && fresh);
          setDraft(null);
        })}>{t("Actualizar cifras", "Refresh figures")}</button>
        <button className="secondary-button" disabled={busy} onClick={() => setChangingPin(!changingPin)}>{t("Cambiar PIN", "Change PIN")}</button>
        <button className="secondary-button" disabled={busy} onClick={lock}>{t("Bloquear", "Lock")}</button>
      </div>
    </header>
    {message}
    {changingPin && <section className="funding-card">{pinForm(true)}</section>}
    <div className="funding-metrics">
      <div className="funding-metric"><span>{t("Saldo de caja estimado", "Estimated cash balance")}</span>
        <strong className={totals.cash !== null && totals.cash < 0 ? "funding-negative" : undefined}>{money(totals.cash)}</strong>
        <small>{t("Fondos recibidos menos el gasto dentro del objetivo y los pagos sin partida", "Received funding less spending within the objective and unassigned payments")}</small></div>
      <div className="funding-metric"><span>{totals.coverage !== null && totals.coverage < 0 ? t("Falta financiar", "Funding shortfall") : t("Margen de financiación", "Funding headroom")}</span>
        <strong className={totals.coverage !== null && totals.coverage < 0 ? "funding-negative" : undefined}>{money(totals.coverage === null ? null : Math.abs(totals.coverage))}</strong>
        <small>{t("Fondos comprometidos frente al costo proyectado de la obra", "Committed funding versus the projected build cost")}</small></div>
      <div className="funding-metric"><span>{t("Pendiente de recibir", "Still to receive")}</span><strong>{money(totals.pending)}</strong>
        <small>{t("Fondos comprometidos aún sin desembolsar", "Committed funding not yet received")}</small></div>
    </div>
    <section className="funding-card" aria-labelledby="funding-comparison">
      <h3 id="funding-comparison">{t("Fondos y presupuesto de obra", "Funding and construction budget")}</h3>
      {receivedRows.map(({ label, value, color }) => <div className="funding-bar-row" key={color}>
        <span>{label}</span><strong>{money(value)}</strong>
        <div className="funding-bar-track" aria-hidden="true"><div className={`funding-bar ${color}`} style={{ width: `${Math.max(0, value ?? 0) / scale * 100}%` }} /></div>
      </div>)}
      <dl className="funding-budget-reference">
        <div><dt>{t("Objetivo del presupuesto", "Budget target")}</dt><dd>{money(comparison?.objective ?? null)}</dd></div>
        <div><dt>{t("Total cotizado dentro del objetivo", "Quoted total within the target")}</dt><dd>{money(comparison?.quoted ?? null)}</dd></div>
      </dl>
      {comparison ? <>
        <p>{t("La proyección usa la cotización o el objetivo de cada partida de obra y respeta lo ya pagado si fue mayor.", "The projection uses the quote or target for each construction line, with actual spending as a minimum.")}</p>
        {comparison.withoutQuote > 0 && <p className="funding-warning">{t(`${comparison.withoutQuote} partidas sin cotización. ${comparison.unpriced} tampoco tienen objetivo asignado.`, `${comparison.withoutQuote} lines have no quote. ${comparison.unpriced} also lack a target.`)}</p>}
        {comparison.standalone > 0 && <p>{t("Pagos sin partida vigente incluidos", "Payments without an active line included")} · {money(comparison.standalone)}</p>}
        {(["CRC", "USD"] as const).filter((code) => code !== currency && comparison.otherCurrency[code] > 0).map((code) => <p className="funding-warning" key={code}>
          {t("Pagos en otra moneda, fuera de esta comparación", "Payments in another currency, outside this comparison")} · {new Intl.NumberFormat(es ? "es-CR" : "en-US", { style: "currency", currency: code }).format(comparison.otherCurrency[code])}
        </p>)}
      </> : <p className="funding-warning">{t("El presupuesto o los pagos no están disponibles en este momento.", "The budget or payments are currently unavailable.")}</p>}
    </section>
    <section className="funding-card" aria-labelledby="funding-outside-objective">
      <h3 id="funding-outside-objective">{t("Fuera de objetivo", "Outside objective")}</h3>
      <div className="funding-outside-category">
        <h4>{outsideCategory}</h4>
        {!outsideObjective ? <p>{t("El presupuesto publicado no está disponible.", "The published budget is unavailable.")}</p>
          : outsideObjective.lines.length === 0 ? <p>{t("Aún no hay partidas en esta categoría.", "There are no lines in this category yet.")}</p>
          : <>
            <dl className="funding-outside-metrics">
              <div><dt>{t("Cotización total", "Total quoted")}</dt><dd>{money(outsideObjective.quoted)}</dd></div>
              <div><dt>{t("Valor registrado", "Recorded value")}</dt><dd>{money(outsideObjective.spent)}</dd></div>
              <div><dt>{t("Valor proyectado", "Projected value")}</dt><dd>{money(outsideObjective.estimate)}</dd></div>
              <div><dt>{t("Pendiente estimado", "Estimated remaining")}</dt><dd>{money(outsideObjective.remaining)}</dd></div>
            </dl>
            <details className="funding-outside-lines">
              <summary>{t("Ver partidas", "View budget items")} ({outsideObjective.lines.length})</summary>
              <ul>{outsideObjective.lines.map((line) => <li key={line.id}><span>{line.item}</span><strong>{money(line.spent)}</strong></li>)}</ul>
            </details>
          </>}
      </div>
    </section>
    <section className="funding-card" aria-labelledby="funding-sources">
      <header className="funding-header"><h3 id="funding-sources">{t("Fuentes de fondos", "Funding sources")}</h3>
        <button className="primary-button" disabled={busy} onClick={() => { setError(""); setDraft(newSource); }}>{t("Agregar fuente", "Add source")}</button>
      </header>
      {draft && <form className="funding-source-form" onSubmit={(event) => {
        event.preventDefault();
        updateSource("save", { ...draft, committed: Number(draft.committed), received: Number(draft.received) });
      }}>
        <label>{t("Nombre de la fuente", "Source name")}<input ref={sourceName} value={draft.name} maxLength={120} required onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
        <label>{t("Tipo de aporte", "Funding type")}<select value={draft.kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value as FundingKind })}>
          {FUNDING_KINDS.map((kind) => <option key={kind} value={kind}>{kindLabels[kind][es ? 0 : 1]}</option>)}
        </select></label>
        <label>{t("Monto comprometido", "Committed amount")} ({currency})<input value={draft.committed} type="number" step=".01" min=".01" required onChange={(event) => setDraft({ ...draft, committed: event.target.value })} /></label>
        <label>{t("Monto recibido", "Received amount")} ({currency})<input value={draft.received} type="number" step=".01" min="0" onChange={(event) => setDraft({ ...draft, received: event.target.value })} /></label>
        <label className="funding-source-note-field">{t("Notas (opcional)", "Notes (optional)")}
          <textarea value={draft.notes} maxLength={FUNDING_NOTE_LIMIT} rows={3} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} />
        </label>
        <div className="funding-actions">
          <button className="primary-button" disabled={busy}>{t("Guardar fuente", "Save source")}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setDraft(null)}>{t("Cancelar", "Cancel")}</button>
        </div>
      </form>}
      {sources.length === 0 ? <p>{t("Agregá el primer aporte para empezar a medir la cobertura.", "Add the first contribution to start measuring coverage.")}</p> : <ul className="funding-source-list">
        {sources.map((source: FundingSource) => <li key={source.id}>
          <div><strong>{source.name}</strong><small>{kindLabels[source.kind][es ? 0 : 1]}</small></div>
          <dl>
            <div><dt>{t("Comprometido", "Committed")}</dt><dd>{money(source.committed)}</dd></div>
            <div><dt>{t("Recibido", "Received")}</dt><dd>{money(source.received)}</dd></div>
            <div><dt>{t("Por recibir", "Pending")}</dt><dd>{money(Math.round((source.committed - source.received) * 100) / 100)}</dd></div>
          </dl>
          <div className="funding-actions">
            <button className="secondary-button" type="button" disabled={busy} onClick={() => {
              setError(""); setDraft({ ...source, committed: String(source.committed), received: String(source.received), notes: source.notes ?? "" });
            }}>{t("Editar", "Edit")}</button>
            <button className="secondary-button" type="button" disabled={busy} onClick={() => {
              if (window.confirm(t(`¿Eliminar «${source.name}» de Funding?`, `Remove "${source.name}" from Funding?`))) updateSource("remove", { id: source.id });
            }}>{t("Eliminar", "Remove")}</button>
          </div>
          {source.notes && <p className="funding-source-note">{source.notes}</p>}
        </li>)}
      </ul>}
    </section>
  </div>;
}
