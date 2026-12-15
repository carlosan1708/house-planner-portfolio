"use client";
import { interiorDimensions } from "@/lib/interior-dimensions";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { effectiveModel, housePlanPoints, parseCorrection, polygonMetrics, roomTotals, uniqueOpenings, FIXTURE_KINDS, type DistributionRecord, type SourceReference, type FixtureKind } from "@/lib/house-distribution";
import { createDemoDistributionRecord, DEMO_DISTRIBUTION_DOCUMENT_ID } from "@/lib/demo-distribution";
import { createFurnitureLayout, type FurnitureLayout } from "@/lib/furniture-layout";
import { LEGACY_PROJECT_ID } from "@/lib/project";
import type { DistributionSceneCapture, Selection } from "./DistributionViewer";
import DistributionPlanOverlay from "./DistributionPlanOverlay";
import DistributionExport from "./DistributionExport";
import "./furniture.css";
const Viewer = dynamic(() => import("./DistributionViewer"), { ssr: false, loading: () => <div className="distribution-scene" aria-busy="true" /> });
const layerColors: Record<FixtureKind, string> = { outlet: "#d97732", light: "#c59d19", switch: "#8b5fc4", ac: "#2486a8" };
const names: Record<FixtureKind, [string, string]> = { outlet: ["Outlets", "Tomacorrientes"], light: ["Lights", "Luces"], switch: ["Switches", "Apagadores"], ac: ["Air conditioning", "Aire acondicionado"] };
export function DistributionSource({ source }: { source: SourceReference }) {
  if (source.documentId === DEMO_DISTRIBUTION_DOCUMENT_ID) return <span className="distribution-muted" title="Fictional concept / Concepto ficticio">{source.sheet} · {source.page}</span>;
  return <a href={`/api/files?id=${encodeURIComponent(source.documentId)}&preview=pdf#page=${source.page}`} target="_blank" rel="noreferrer">{source.sheet} · PDF {source.page}</a>;
}

export default function DistributionWorkspace({ language, canEdit, mode = "real", furnitureView = false, projectId, projectName, onViewChange }: { language: "en" | "es"; canEdit: boolean; mode?: "demo" | "real"; furnitureView?: boolean; projectId?: string; projectName?: string; onViewChange?: (view: "distribution" | "furniture") => void }) {
  const es = language === "es", tr = (en: string, esText: string) => es ? esText : en;
  const viewId = useId();
  const [record, setRecord] = useState<DistributionRecord | null>(() => mode === "demo" ? createDemoDistributionRecord(language) : null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [loading, setLoading] = useState(mode !== "demo");
  const [storedSelection, setStoredSelection] = useState<{ value: Selection | null; furnitureView: boolean }>({ value: null, furnitureView });
  const setSelection = useCallback((value: Selection | null) => setStoredSelection({ value, furnitureView }), [furnitureView]);
  const [layers, setLayers] = useState({ outlet: false, light: false, switch: false, ac: false, dimensions: false });
  const [search, setSearch] = useState("");
  const sceneCapture = useRef<DistributionSceneCapture | null>(null);
  const onCaptureReady = useCallback((capture: DistributionSceneCapture | null) => { sceneCapture.current = capture; }, []);
  const prepareScene = async (fresh: DistributionRecord) => {
    // Commit the same snapshot used by the ZIP before capturing the current camera.
    flushSync(() => setRecord(fresh));
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return sceneCapture.current?.();
  };
  const load = async () => { setLoading(true); setError(""); try { if (mode === "demo") { setRecord(createDemoDistributionRecord(language)); return; } const response = await fetch("/api/house-distribution", { cache: "no-store" }); const data = await response.json(); if (!response.ok) throw new Error(data.error); setRecord(data.record); } catch (e) { setError(e instanceof Error ? e.message : "Unable to load model"); } finally { setLoading(false); } };
  useEffect(() => { if (mode === "demo") return; let cancelled = false; fetch("/api/house-distribution", { cache: "no-store" }).then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error); if (!cancelled) { setRecord(data.record); setLoading(false); } }).catch(e => { if (!cancelled) { setError(e.message); setLoading(false); } }); return () => { cancelled = true; }; }, [mode]);
  const model = useMemo(() => record ? effectiveModel(record) : null, [record]);
  const furnitureLayout = useMemo<FurnitureLayout>(() => model && furnitureView ? createFurnitureLayout(model) : { items: [], unfurnishedRoomIds: [], zones: [] }, [model, furnitureView]);
  const previousSelection = storedSelection.value;
  const previousViewDetail = storedSelection.furnitureView !== furnitureView && (previousSelection?.kind === "furniture" || (previousSelection?.kind === "room" && !model?.rooms.some(room => room.id === previousSelection.id)));
  const selection = previousViewDetail ? null : storedSelection.value;
  const selectedFurniture = furnitureLayout.items.find(item => selection?.kind === "furniture" && item.id === selection.id);
  const selectedZone = furnitureLayout.zones?.find(zone => selection?.kind === "room" && zone.id === selection.id);
  const furnitureRoomName = (id: string) => model?.rooms.find(room => room.id === id)?.name || furnitureLayout.zones?.find(zone => zone.id === id)?.name[language];
  const room = model?.rooms.find(r => r.id === selection?.id && selection.kind === "room");
  const fixture = model?.fixtures.find(f => f.id === selection?.id && selection.kind === "fixture");
  const opening = model?.openings.find(o => o.id === selection?.id && selection.kind === "opening");
  const reportedArea = model?.areaSchedule?.entries.find(e => room && e.roomIds.includes(room.id));
  const wall = model?.walls.find(w => w.id === selection?.id && selection.kind === "wall");
  const surface = model?.surfaces?.find(s => s.id === selection?.id && selection.kind === "surface");
  const save = async (event: FormEvent<HTMLFormElement>, reset = false) => {
    event.preventDefault(); if (!canEdit || !record || !selection || (selection.kind !== "room" && selection.kind !== "fixture")) return;
    const form = new FormData(event.currentTarget); let correction: Record<string, unknown> = {};
    if (!reset && room) correction = { name: String(form.get("name")), finishes: String(form.get("finishes")), notes: String(form.get("notes")), height: { ...room.height, value: form.get("height") === "" ? null : Number(form.get("height")), status: "approximate", note: tr("Editor correction", "Corrección del editor") }, coverage: Object.fromEntries(FIXTURE_KINDS.map(k => [k, form.get(k)])) };
    if (!reset && room && (form.get("height") === "" ? null : Number(form.get("height"))) === room.height.value) delete correction.height;
    if (!reset && fixture) correction = { type: String(form.get("type")), roomId: String(form.get("roomId")), circuit: String(form.get("circuit")), specifications: String(form.get("specifications")), position: [Number(form.get("x")), Number(form.get("y"))], height: Number(form.get("height")), status: form.get("status"), removed: form.get("removed") === "on" };
    if (!reset && fixture && Number(form.get("height")) === fixture.height) delete correction.height;
    setBusy(true); setError("");
    try {
      if (mode === "demo") {
        const key = selection.kind === "room" ? "roomCorrections" : "fixtureCorrections";
        const corrections = { ...record[key] };
        if (reset) delete corrections[selection.id];
        else corrections[selection.id] = parseCorrection(selection.kind, correction, record.model);
        setRecord({ ...record, [key]: corrections, revision: record.revision + 1, updatedAt: new Date().toISOString() });
        return;
      }
      const response = await fetch("/api/house-distribution", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: selection.kind, id: selection.id, revision: record.revision, correction, reset }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error); setRecord(data.record);
    }
    catch (e) { setError(e instanceof Error ? e.message : "Unable to save"); } finally { setBusy(false); }
  };
  if (loading) return <p aria-busy="true">{tr("Loading house distribution…", "Cargando distribución…")}</p>;
  if (!model || !record) return <div className="card"><p>{error || tr("No prepared model is available yet.", "Aún no hay un modelo preparado.")}</p><button onClick={load}>{tr("Reload", "Recargar")}</button></div>;
  const interior = room && interiorDimensions(room, model.walls);
  const metric = room ? polygonMetrics(room.polygon) : null, totals = room ? roomTotals(model, room) : null;
  const surfaceMetric = surface ? polygonMetrics(surface.polygon) : null;
  const roomAreas = model.rooms.map(item => ({ room: item, ...polygonMetrics(item.polygon) }));
  const houseDimensions = polygonMetrics(housePlanPoints(model));
  const formatMeters = new Intl.NumberFormat(es ? "es-CR" : "en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const measure = (value: number | null, unit = "m", estimated = false) =>
    value === null ? tr("Unavailable", "Sin datos") : `${estimated ? "≈ " : ""}${formatMeters.format(value)} ${unit}`;
  const extraScopes = (["roof", "property"] as const).map(kind => {
    const outline = model.surfaces?.find(item => item.kind === kind);
    return { kind, name: kind === "roof" ? tr("Roof projection", "Proyección del techo") : tr("Property", "Terreno"),
      dimensions: outline ? polygonMetrics(outline.polygon) : null };
  });
  const widthLabel = tr("Width", "Ancho"), lengthLabel = tr("Length", "Largo"), heightLabel = tr("Height", "Altura");
  const planarMeasures = (dimensions: { width: number; depth: number; area: number; perimeter: number }) => [
    [widthLabel, measure(dimensions.width, "m", true)], [lengthLabel, measure(dimensions.depth, "m", true)],
    [tr("Area", "Área"), measure(dimensions.area, "m²", true)], [tr("Perimeter", "Perímetro"), measure(dimensions.perimeter, "m", true)],
  ];
  const zoneMetric = selectedZone ? polygonMetrics(selectedZone.polygon) : null;
  let selectionMeasures: { name: string; values: string[][] } | null = null;
  if (room && metric) {
    selectionMeasures = { name: room.name, values: [...planarMeasures(metric), ...(interior ? [
      [tr("Between wall faces", "Entre caras de muro"), measure(interior.width, "m", true) + " × " + measure(interior.depth, "m", true)],
    ] : []), [
      tr("Clear ceiling height", "Altura libre de cielo"), measure(room.height.value, "m", room.height.status === "approximate"),
    ], ...(room.sectionHeight ? [
      [tr("Minimum under roof", "Mínima bajo cubierta"), measure(room.sectionHeight.min.value, "m", room.sectionHeight.min.status === "approximate")],
      [tr("Maximum under roof", "Máxima bajo cubierta"), measure(room.sectionHeight.max.value, "m", room.sectionHeight.max.status === "approximate")],
    ] : [])] };
  } else if (surface && surfaceMetric) {
    selectionMeasures = { name: surface.kind === "roof" ? tr("Roof projection", "Proyección del techo") : tr("Property", "Terreno"),
      values: [...planarMeasures(surfaceMetric), ...surface.measurements.map(item => [item.label[language], measure(item.value, item.unit, item.status === "approximate")])] };
  } else if (selectedFurniture) {
    selectionMeasures = { name: selectedFurniture.label[language], values: [
      [widthLabel, measure(selectedFurniture.width)], [tr("Depth", "Fondo"), measure(selectedFurniture.depth)], [heightLabel, measure(selectedFurniture.height)],
    ] };
  } else if (selectedZone && zoneMetric) {
    selectionMeasures = { name: selectedZone.name[language], values: [...planarMeasures(zoneMetric), [tr("Deck elevation", "Nivel de la terraza"), measure(selectedZone.elevation)]] };
  } else if (opening) {
    selectionMeasures = { name: opening.kind === "door" ? tr("Door", "Puerta") : tr("Window", "Ventana"), values: [
      [widthLabel, measure(opening.width, "m", opening.status === "approximate")],
      [heightLabel, measure(opening.height, "m", opening.status === "approximate")], [tr("Sill", "Antepecho"), measure(opening.sill, "m", opening.status === "approximate")],
    ] };
  } else if (wall) {
    selectionMeasures = { name: tr("Wall", "Pared"), values: [
      [lengthLabel, measure(Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]), "m", true)],
      [tr("Thickness", "Espesor"), measure(wall.thickness, "m", true)],
    ] };
  } else if (fixture) {
    const height = fixture.heightMeasurement;
    selectionMeasures = { name: fixture.type, values: [
      [tr("Mounting height", "Altura de montaje"), measure(height ? height.value : fixture.height, "m", !height || height.status === "approximate")],
      ["X", measure(fixture.position[0], "m", true)], ["Y", measure(fixture.position[1], "m", true)],
    ] };
  }
  const zoneArea = roomAreas.reduce((total, item) => total + item.area, 0);
  const fixtureCounts = Object.fromEntries(FIXTURE_KINDS.map(kind => [kind, model.fixtures.filter(item => item.kind === kind).length])) as Record<FixtureKind, number>;
  const hasVisibleFixtures = FIXTURE_KINDS.some(kind => layers[kind]);
  const filteredRooms = roomAreas.filter(({ room: item }) => item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const sectionNotes = room?.sectionHeight ? [...new Set([room.sectionHeight.min.note, room.sectionHeight.max.note].filter(Boolean))] : [];
  const statusText = (status: string) => ({ documented: tr("From plan", "Del plano"), calculated: tr("Calculated", "Calculado"), approximate: tr("Approximate", "Aproximado"), unconfirmed: tr("Not confirmed", "Sin confirmar") }[status] || status);
  const visibleLayerCount = Object.values(layers).filter(Boolean).length;
  const changeView = (view: "distribution" | "furniture") => {
    if (selection?.kind === "furniture" || (selection?.kind === "room" && furnitureLayout.zones?.some(zone => zone.id === selection.id))) setSelection(null);
    onViewChange?.(view);
  };
  return <div className={`distribution-workspace ${furnitureView ? "furniture-workspace" : ""}`} data-furniture-view={furnitureView}>
    {onViewChange && <div className="distribution-view-tabs" role="tablist" aria-label={tr("3D views", "Vistas 3D")}>
      {(["distribution", "furniture"] as const).map((view, index) => {
        const selected = furnitureView === (view === "furniture");
        return <button key={view} type="button" role="tab" id={`${viewId}-${view}`} aria-selected={selected} aria-controls={`${viewId}-panel`} tabIndex={selected ? 0 : -1} onClick={() => changeView(view)} onKeyDown={event => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - index;
          event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
          changeView(next === 0 ? "distribution" : "furniture");
        }}>{view === "furniture" ? tr("Furniture", "Mobiliario") : tr("Distribution", "Distribución")}</button>;
      })}
    </div>}
    <div role={onViewChange ? "tabpanel" : undefined} id={`${viewId}-panel`} aria-labelledby={onViewChange ? `${viewId}-${furnitureView ? "furniture" : "distribution"}` : undefined}>
    <header className="distribution-header"><div><span className="distribution-eyebrow">{mode === "demo" ? tr("FICTIONAL HOUSE MODEL", "MODELO FICTICIO") : tr("PREPARED HOUSE MODEL", "MODELO PREPARADO")}</span><h2>{furnitureView ? tr("Furniture", "Mobiliario") : model.name}<span className="distribution-title-tag">3D</span></h2>{furnitureView && <strong className="furniture-project-name">{projectId === LEGACY_PROJECT_ID ? projectName || "Sample House" : model.name}</strong>}<p>{furnitureView ? tr("Explore a furnished proposal fitted to your room layout, with warm oak, linen and sage accents.", "Explora una propuesta amueblada ajustada a tus espacios, con roble cálido, lino y detalles verde salvia.") : tr("Walk through the spaces. See how every detail connects.", "Recorre los espacios y descubre cómo se conecta cada detalle.")}</p>{mode === "demo" && <p className="distribution-demo-note">{tr("Fictional concept. Changes stay in this preview and reset when you leave.", "Concepto ficticio. Los cambios quedan en esta vista y se reinician al salir.")}</p>}</div><div className="distribution-header-meta"><span className="distribution-badge">{tr("Model revision", "Revisión del modelo")} {model.revision}</span><span>{canEdit ? tr("Explore & edit", "Explora y edita") : tr("Explore model", "Explora el modelo")}</span></div></header>
    <dl className="distribution-project-stats" aria-label={tr("Model summary", "Resumen del modelo")}><div><dt>{tr("Spaces", "Espacios")}</dt><dd>{model.rooms.length.toString().padStart(2, "0")}</dd></div><div><dt>{tr("Traced zone area", "Área de zonas trazadas")}</dt><dd>≈ {zoneArea.toFixed(1)}<small> m²</small></dd></div><div><dt>{furnitureView ? tr("Suggested pieces", "Muebles propuestos") : tr("Mapped fixtures", "Equipos modelados")}</dt><dd>{furnitureView ? furnitureLayout.items.length : model.fixtures.length}</dd></div><div><dt>{tr("Doors & windows", "Puertas y ventanas")}</dt><dd>{uniqueOpenings(model).length}</dd></div></dl>
    {furnitureView && <div className="furniture-proposal-note"><b>{tr("FURNITURE PROPOSAL", "PROPUESTA DE MOBILIARIO")}</b><span>{model.furniture ? tr("Positions and footprints follow the prepared plan. Verify clearances, finishes and actual product sizes on site.", "Las posiciones y huellas siguen el modelo revisado. Verifica en obra los pasos, acabados y medidas de los productos.") : tr("Furniture sizes and finishes are suggestions. The house geometry stays unchanged, with known door approaches kept clear. Confirm dimensions and circulation on site before ordering.", "Las medidas y los acabados del mobiliario son sugerencias. La geometría de la casa se conserva y se dejan libres los accesos de puertas conocidos. Confirma las medidas y la circulación en obra antes de comprar.")}</span></div>}
    {error && <div role="alert" className="distribution-error">{error} <button onClick={load}>{tr("Reload", "Recargar")}</button></div>}
    <section className="distribution-house-dimensions" aria-labelledby={`${viewId}-house-dimensions`}>
      <h3 id={`${viewId}-house-dimensions`}>{tr("Construction dimensions", "Dimensiones de la construcción")}</h3>
      <dl>
        <div><dt>{tr("Width (side to side)", "Ancho (de lado a lado)")}</dt><dd>{measure(houseDimensions.width, "m", true)}</dd></div>
        <div><dt>{tr("Length (front to back)", "Largo (de frente a fondo)")}</dt><dd>{measure(houseDimensions.depth, "m", true)}</dd></div>
      </dl>
      <p>{tr("Approximate measurements from the model in plan view.", "Medidas aproximadas del modelo en planta.")}</p>
      <table className="distribution-measure-comparison">
        <caption>{tr("Compare with the roof and property", "Comparación con el techo y el terreno")}</caption>
        <thead><tr><th scope="col">{tr("Outline", "Contorno")}</th><th scope="col">{widthLabel}</th><th scope="col">{lengthLabel}</th></tr></thead>
        <tbody>{extraScopes.map(({ kind, name, dimensions }) => <tr key={kind}>
          <th scope="row">{name}</th>
          <td>{measure(dimensions?.width ?? null, "m", true)}</td>
          <td>{measure(dimensions?.depth ?? null, "m", true)}</td>
        </tr>)}</tbody>
      </table>
      {selectionMeasures && <div className="distribution-selection-measurements" aria-live="polite">
        <h4>{selectionMeasures.name}</h4>
        <dl>{selectionMeasures.values.map(([label, value], index) => <div key={`${label}-${index}`}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </div>}
    </section>
    <details className="distribution-technical" open={mode === "demo" || furnitureView}><summary>{tr("Technical details", "Detalles técnicos")}{visibleLayerCount > 0 && <span>{visibleLayerCount} {visibleLayerCount === 1 ? tr("visible layer", "capa visible") : tr("visible layers", "capas visibles")}</span>}</summary>
    <p>{tr("Show measurements and installations, consult roof or property dimensions, or download the model.", "Muestra medidas e instalaciones, consulta las dimensiones del techo o terreno, o descarga el modelo.")}</p>
    <nav className="distribution-scopes" aria-label={tr("Measurement views", "Vistas de medidas")}><button aria-pressed={!surface} onClick={() => setSelection(null)}>{tr("House", "Casa")}</button>{model.surfaces?.map(s => <button key={s.id} aria-pressed={surface?.id === s.id} onClick={() => { setSelection({ kind: "surface", id: s.id }); setLayers(previous => ({ ...previous, dimensions: true })); }}>{s.kind === "roof" ? tr("Roof", "Techo") : tr("Entire property", "Terreno completo")}</button>)}</nav>
    <div className="distribution-layers"><span className="distribution-layer-heading">{tr("LAYERS", "CAPAS")}</span><div className="distribution-layer-options">{FIXTURE_KINDS.map(k => <label key={k} data-active={layers[k]}><input type="checkbox" checked={layers[k]} onChange={e => setLayers({ ...layers, [k]: e.target.checked })} /><span className="distribution-layer-dot" style={{ background: layerColors[k] }} aria-hidden="true" />{names[k][es ? 1 : 0]}<span className="distribution-layer-count" aria-hidden="true">{fixtureCounts[k]}</span></label>)}<label className="distribution-dimension-layer" data-active={layers.dimensions}><input type="checkbox" checked={layers.dimensions} onChange={e => setLayers({ ...layers, dimensions: e.target.checked })} />{tr("Dimensions", "Medidas")}</label></div><button className="distribution-layer-toggle" onClick={() => setLayers(previous => ({ ...previous, ...Object.fromEntries(FIXTURE_KINDS.map(kind => [kind, !hasVisibleFixtures])) }))}>{hasVisibleFixtures ? tr("Hide fixtures", "Ocultar equipos") : tr("Show fixtures", "Mostrar equipos")}</button></div>
    {mode !== "demo" && <DistributionExport language={language} disabled={busy} prepareScene={prepareScene} />}
    </details>
    <div className="distribution-layout"><div className="distribution-scene-column">
      {furnitureView && model.planOverlay && <DistributionPlanOverlay key={record.revision}
        plan={model.planOverlay} items={furnitureLayout.items} language={language} selectedId={selectedFurniture?.id}
        room={room ?? model.rooms.find(r => r.id === selectedFurniture?.roomId)}
        onSelect={id => setSelection({kind: "furniture", id})} />}
      <Viewer key={furnitureView ? "furniture" : "distribution"} furnitureItems={furnitureView ? furnitureLayout.items : undefined} furnitureZones={furnitureLayout.zones} model={model} recordRevision={record.revision} selection={selection} onSelect={setSelection} onResetView={() => { setSelection(null); setLayers({ outlet: false, light: false, switch: false, ac: false, dimensions: false }); }} onCaptureReady={onCaptureReady} layers={layers} language={language} />{model.areaSchedule && <details className="distribution-model-notes"><summary>{tr("Plan areas and calculated zones", "Áreas del plano y zonas calculadas")}</summary><DistributionSource source={model.areaSchedule.source} /><p>{tr("Total stated on cover", "Total indicado en portada")}: <strong>{model.areaSchedule.statedTotal.toFixed(2)} m²</strong></p><p>{tr("Sum of named room rows", "Suma de renglones por espacio")}: <strong>{model.areaSchedule.entries.reduce((total,e) => total+e.area,0).toFixed(2)} m²</strong></p><p>{model.areaSchedule.notes}</p></details>}{model.envelope && <details className="distribution-model-notes"><summary>{tr("Section levels and pending dimensions", "Niveles de cortes y cotas pendientes")}</summary><DistributionSource source={model.envelope.source} /><dl className="distribution-surface-measures">{model.envelope.levels.map((level, i) => <div key={i}><dt>{level.label[language]}</dt><dd><strong>{level.value === null ? "—" : `${level.value.toFixed(2)} m`}</strong><small>{statusText(level.status)} · <DistributionSource source={level.source} /></small>{level.note && <p>{level.note}</p>}</dd></div>)}</dl><p>{model.envelope.notes}</p></details>}<details className="distribution-model-notes"><summary>{tr("Model notes and sources", "Notas y fuentes del modelo")}</summary><p>{model.notes}</p>{model.sourceDocumentIds.map(id => { const source = model.rooms.find(r => r.source.documentId === id)?.source; return source ? <p key={id}><DistributionSource source={source} /></p> : null; })}</details></div>
      <aside className="distribution-details" aria-live="polite">
        {!selection && <div className="distribution-empty"><div className="distribution-overview-plan" aria-hidden="true"><svg viewBox={(() => { const points = model.rooms.flatMap(item => item.polygon), xs = points.map(point => point[0]), ys = points.map(point => point[1]); return `${Math.min(...xs) - .3} ${Math.min(...ys) - .3} ${Math.max(...xs) - Math.min(...xs) + .6} ${Math.max(...ys) - Math.min(...ys) + .6}`; })()}>{model.rooms.map(item => <polygon key={item.id} points={item.polygon.map(point => point.join(",")).join(" ")} fill={item.color} stroke="#ffffff" strokeWidth=".15" />)}</svg></div><h3>{tr("Select a room", "Selecciona un espacio")}</h3><p>{tr("Click the house or choose a room below to see measurements and fixtures.", "Haz clic en la casa o elige un espacio para ver medidas y equipos.")}</p><div className="distribution-overview-actions">{model.surfaces?.map(item => <button key={item.id} onClick={() => { setSelection({ kind: "surface", id: item.id }); setLayers(previous => ({ ...previous, dimensions: true })); }}>{item.kind === "roof" ? tr("Explore the roof", "Explorar el techo") : tr("Measure the property", "Medir el terreno")}<span aria-hidden="true">↗</span></button>)}</div><div className="distribution-overview-tip"><span aria-hidden="true">↔</span><p>{tr("Drag to orbit. Zoom in to inspect openings and individual fixtures.", "Arrastra para girar. Acerca la vista para explorar aberturas y equipos.")}</p></div></div>}
        {selectedZone && <section className="furniture-zone-details"><span className="furniture-proposal-chip">{tr("OUTDOOR SPACE", "ESPACIO EXTERIOR")}</span><h3>{selectedZone.name[language]}</h3><div className="distribution-metrics"><div><strong>{polygonMetrics(selectedZone.polygon).area.toFixed(2)} m²</strong><small>{tr("Modeled terrace area", "Área de terraza modelada")}</small></div><div><strong>{selectedZone.elevation.toFixed(2)} m</strong><small>{tr("Deck elevation", "Nivel de la terraza")}</small></div></div><p>{tr("Furniture is fitted to the modeled deck with the garden door approach and pergola posts kept clear.", "El mobiliario se ajusta a la terraza modelada y deja libres el acceso desde la casa y los postes de la pérgola.")}</p></section>}
        {selectedFurniture && <section className="furniture-selected"><span className="furniture-proposal-chip">{tr("SUGGESTED PIECE", "MUEBLE PROPUESTO")}</span><h3>{selectedFurniture.label[language]}</h3><p>{furnitureRoomName(selectedFurniture.roomId)}</p><div className="distribution-metrics"><div><strong>{selectedFurniture.width.toFixed(2)} × {selectedFurniture.depth.toFixed(2)} m</strong><small>{tr("Proposed footprint", "Huella propuesta")}</small></div><div><strong>{selectedFurniture.height.toFixed(2)} m</strong><small>{tr("Overall suggested height", "Altura total sugerida")}</small></div></div><p className="distribution-muted">{tr("Illustrative furniture, not a measured or purchased item. Height includes any decorative accessories.", "Mobiliario ilustrativo; no es un artículo medido ni comprado. La altura incluye los accesorios decorativos.")}</p><button onClick={() => setSelection({kind:"room",id:selectedFurniture.roomId})}>{tr(furnitureLayout.zones?.some(zone => zone.id === selectedFurniture.roomId) ? "Inspect this space" : "Inspect this room", "Ver este espacio")} →</button></section>}
        {surface?.kind==="roof" && model.rooms.some(r=>r.id==="carport") && <p className="distribution-reported-area">{tr("These quantities cover the earlier house roof outline. The added carport roof extension is pending quantification.","Estas cantidades corresponden al contorno anterior del techo de la casa. La extensión añadida de cochera está pendiente de cuantificar.")}</p>}
        {surface && surfaceMetric && <><h3>{surface.kind === "roof" ? tr("Roof measurements", "Medidas del techo") : tr("Entire property", "Terreno completo")}</h3><DistributionSource source={surface.source} /><div className="distribution-metrics"><div><strong>≈ {surfaceMetric.width.toFixed(2)} × {surfaceMetric.depth.toFixed(2)} m</strong><small>{tr("Approximate modeled extent", "Extensión modelada aproximada")}</small></div><div><strong>≈ {surfaceMetric.area.toFixed(2)} m²</strong><small>{surface.kind === "roof" ? tr("Horizontal projected area", "Área de proyección horizontal") : tr("Schematic polygon area", "Área del polígono esquemático")}</small></div><div><strong>≈ {surfaceMetric.perimeter.toFixed(2)} m</strong><small>{tr("Calculated outline perimeter", "Perímetro calculado del contorno")}</small></div></div><dl className="distribution-surface-measures">{surface.measurements.map((m, i) => <div key={i}><dt>{m.label[language]}</dt><dd><strong>{m.value === null ? tr("Not confirmed", "Sin confirmar") : `${m.status === "approximate" ? "≈ " : ""}${m.value.toFixed(2)} ${m.unit}`}</strong><small>{statusText(m.status)} · <DistributionSource source={m.source} /></small>{m.note && <p>{m.note}</p>}</dd></div>)}</dl><p>{surface.notes}</p></>}
        {room && metric && totals && <><h3>{room.name}</h3><DistributionSource source={room.source} /><div className="distribution-metrics"><div><strong>{metric.area.toFixed(2)} m²</strong><small>{tr("Calculated zone area", "Área calculada de zona")}</small></div><div><strong>{metric.width.toFixed(2)} × {metric.depth.toFixed(2)} m</strong><small>{tr("Approximate extent", "Extensión aproximada")}</small></div>{interior && <div><strong>≈ {interior.width.toFixed(2)} × {interior.depth.toFixed(2)} m</strong><small>{tr("Between modeled wall faces", "Entre caras de los muros modelados")}</small></div>}<div><strong>{metric.perimeter.toFixed(2)} m</strong><small>{tr("Calculated perimeter", "Perímetro calculado")}</small></div><div><strong>{room.height.value === null ? "—" : `${room.height.value.toFixed(2)} m`}</strong><small>{tr("Clear ceiling height", "Altura libre de cielo")} · {statusText(room.height.status)}</small></div></div>
        {room.sectionHeight && <section aria-label={tr("Height under roof · sections", "Altura bajo cubierta · cortes")}>
          <h4>{tr("Height under roof · sections", "Altura bajo cubierta · cortes")}</h4>
          <dl className="distribution-surface-measures">{(["min", "max"] as const).map(bound => { const height = room.sectionHeight![bound]; return <div key={bound}><dt>{bound === "min" ? tr("Minimum", "Mínima") : tr("Maximum", "Máxima")}</dt><dd><strong>{height.value === null ? "—" : `${height.status === "approximate" ? "≈ " : ""}${height.value.toFixed(2)} m`}</strong><small>{statusText(height.status)} · <DistributionSource source={height.source} /></small></dd></div>; })}</dl>
          <p className="distribution-muted">{tr("Approximate range above the reference floor from the roof drawn in sections. This range does not establish clear ceiling height.", "Rango aproximado respecto al piso de referencia, bajo la cubierta dibujada en cortes. Este rango no acredita la altura libre de cielo.")}</p>
          {!!sectionNotes.length && <details><summary>{tr("Section notes", "Notas del corte")}</summary>{sectionNotes.map(note => <p key={note}>{note}</p>)}</details>}
        </section>}
        {reportedArea && <p className="distribution-reported-area"><strong>{reportedArea.area.toFixed(2)} m²</strong> · {tr("Area stated on plan", "Área indicada en plano")}{reportedArea.roomIds.length>1 && <span> · {reportedArea.label} ({tr("combined", "conjunta")})</span>} · <DistributionSource source={model.areaSchedule!.source} /></p>}
        <p className="distribution-muted">{tr("Areas follow traced zones and may include wall thickness; they are not verified net interior areas.", "Las áreas siguen zonas trazadas y pueden incluir paredes; no son áreas interiores netas verificadas.")}</p>
        <p>{uniqueOpenings(model, room.id).filter(o => o.kind === "door").length} {tr("doors", "puertas")} · {uniqueOpenings(model, room.id).filter(o => o.kind === "window").length} {tr("windows", "ventanas")} ({tr("modeled openings", "aberturas modeladas")})</p><p>{room.finishes}</p><p>{room.height.note}</p><p>{room.notes}</p>
        <details className="distribution-room-installations"><summary>{tr("Room installations", "Instalaciones del espacio")}</summary><div className="distribution-counts">{FIXTURE_KINDS.map(k => <div key={k}><span>{k === "ac" ? tr("Indoor AC units", "Unidades interiores AC") : names[k][es ? 1 : 0]}</span><strong>{totals[k].complete ? totals[k].count : totals[k].count ? `${totals[k].count}+` : "—"}</strong><small>{!totals[k].complete ? tr("Not confirmed", "Sin confirmar") : tr("Plan locations", "Puntos del plano")}</small></div>)}</div><h4>{tr("Fixture inventory", "Inventario de equipos")}</h4><div className="distribution-fixtures">{model.fixtures.filter(f => f.roomId === room.id).map(f => <button key={f.id} onClick={() => setSelection({ kind: "fixture", id: f.id })}>{f.type}<small>{f.circuit || tr("Circuit not confirmed", "Circuito sin confirmar")}</small></button>)}</div></details>
        {canEdit && <details><summary>{tr("Correct room details", "Corregir datos del espacio")}</summary><form key={`${room.id}-${record.revision}`} onSubmit={save} className="distribution-form"><label>{tr("Name", "Nombre")}<input name="name" defaultValue={room.name} required maxLength={160} /></label><label>{tr("Clear ceiling height (m)", "Altura libre de cielo (m)")}<input name="height" type="number" min="0" max="30" step=".01" defaultValue={room.height.value ?? ""} /></label><label>{tr("Finishes", "Acabados")}<textarea name="finishes" defaultValue={room.finishes} maxLength={2000} /></label><label>{tr("Notes", "Notas")}<textarea name="notes" defaultValue={room.notes} maxLength={2000} /></label>{FIXTURE_KINDS.map(k => <label key={k}>{names[k][es ? 1 : 0]}<select name={k} defaultValue={room.coverage[k]}><option value="reviewed">{tr("Inventory reviewed", "Inventario revisado")}</option><option value="partial">{tr("Partial inventory", "Inventario parcial")}</option><option value="unconfirmed">{tr("Not confirmed", "Sin confirmar")}</option></select></label>)}<button disabled={busy}>{tr("Save correction", "Guardar corrección")}</button><button type="button" disabled={busy} onClick={e => { const form = e.currentTarget.form!; void save({ preventDefault() {}, currentTarget: form } as FormEvent<HTMLFormElement>, true); }}>{tr("Restore plan data", "Restaurar datos del plano")}</button></form></details>}
        {!!record.roomCorrections[room.id] && <details><summary>{tr("Original plan data", "Datos originales del plano")}</summary><p>{record.model.rooms.find(r => r.id === room.id)?.name}</p><p>{record.model.rooms.find(r => r.id === room.id)?.finishes}</p><p>{record.model.rooms.find(r => r.id === room.id)?.height.note}</p><p>{record.model.rooms.find(r => r.id === room.id)?.notes}</p></details>}</>}
        {fixture && <><h3>{fixture.type}</h3><button onClick={() => setSelection({ kind: "room", id: fixture.roomId })}>{model.rooms.find(r => r.id === fixture.roomId)?.name}</button><p><DistributionSource source={fixture.source} /></p><p>{statusText(fixture.status)}</p><p>{fixture.circuit || tr("Circuit not confirmed", "Circuito sin confirmar")}</p><p>{fixture.specifications}</p>{fixture.heightMeasurement && <p>{tr("Mounting height", "Altura de montaje")}: <strong>{fixture.heightMeasurement.value === null ? tr("Not confirmed", "Sin confirmar") : `${fixture.heightMeasurement.value.toFixed(2)} m`}</strong> · {statusText(fixture.heightMeasurement.status)}<br /><DistributionSource source={fixture.heightMeasurement.source} /><br />{fixture.heightMeasurement.note}</p>}<p>{tr("Approximate plan position", "Posición aproximada del plano")}: {fixture.position.map(n => n.toFixed(2)).join(", ")} m</p>
        {canEdit && <details><summary>{tr("Correct fixture", "Corregir equipo")}</summary><form className="distribution-form" key={`${fixture.id}-${record.revision}`} onSubmit={save}><label>{tr("Type", "Tipo")}<input name="type" defaultValue={fixture.type} maxLength={160} /></label><label>{tr("Room", "Espacio")}<select name="roomId" defaultValue={fixture.roomId}>{model.rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label><label>{tr("Circuit", "Circuito")}<input name="circuit" defaultValue={fixture.circuit} maxLength={100} /></label><label>{tr("Specifications", "Especificaciones")}<textarea name="specifications" defaultValue={fixture.specifications} maxLength={2000} /></label>{["x", "y", "height"].map((k, i) => <label key={k}>{k === "height" ? tr("Mounting height (m)", "Altura de montaje (m)") : `${k.toUpperCase()} (m)`}<input name={k} type="number" step=".01" min={k === "height" ? 0 : -500} max={k === "height" ? 30 : 500} defaultValue={i === 2 ? fixture.height : fixture.position[i]} required /></label>)}<label>{tr("Evidence", "Evidencia")}<select name="status" defaultValue={fixture.status}>{["documented", "approximate", "unconfirmed"].map(s => <option key={s} value={s}>{statusText(s)}</option>)}</select></label><label><input type="checkbox" name="removed" />{tr("Exclude from inventory", "Excluir del inventario")}</label><button disabled={busy}>{tr("Save correction", "Guardar corrección")}</button></form></details>}
        {record.fixtureCorrections[fixture.id] && <p>{tr("Original type", "Tipo original")}: {record.model.fixtures.find(f => f.id === fixture.id)?.type}</p>}</>}
        {opening && <><h3>{opening.kind === "door" ? tr("Door", "Puerta") : tr("Window", "Ventana")}</h3><p>{opening.width.toFixed(2)} × {opening.height.toFixed(2)} m · {statusText(opening.status)}</p><p>{tr("Sill", "Antepecho")}: {opening.sill.toFixed(2)} m</p><DistributionSource source={opening.source} />{opening.notes && <p>{opening.notes}</p>}{opening.references?.map((s,i) => <p key={i}><DistributionSource source={s} /></p>)}{opening.roomIds.map(id => <p key={id}><button onClick={() => setSelection({ kind: "room", id })}>{model.rooms.find(r => r.id === id)?.name}</button></p>)}</>}
        {wall && <><h3>{tr("Wall", "Pared")}</h3><p>{Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]).toFixed(2)} m · {tr("Approximate modeled length", "Longitud modelada aproximada")}</p><p>{tr("Modeled thickness", "Espesor modelado")}: {wall.thickness.toFixed(2)} m</p><p>{tr("Display height is cut down; actual room heights may differ.", "La vista recorta la pared; las alturas reales de los espacios pueden variar.")}</p><DistributionSource source={wall.source} /></>}
      </aside></div>
    <div className="distribution-room-heading"><div><span className="distribution-eyebrow">{tr("SPACE DIRECTORY", "DIRECTORIO DE ESPACIOS")}</span><h3>{tr("Rooms & spaces", "Espacios")}<span>{model.rooms.length}</span></h3></div><input type="search" aria-label={tr("Find a room", "Buscar espacio")} placeholder={tr("Find a room…", "Buscar espacio…")} value={search} onChange={e => setSearch(e.target.value)} /></div><div className="distribution-rooms">{filteredRooms.map(({ room: item, area, width, depth }) => <button key={item.id} aria-pressed={selection?.kind === "room" && selection.id === item.id} onClick={() => setSelection({ kind: "room", id: item.id })}><span className="distribution-room-swatch" style={{ background: item.color }} /><strong>{item.name}</strong><small>≈ {area.toFixed(1)} m² · {formatMeters.format(width)} × {formatMeters.format(depth)} m</small><span className="distribution-room-arrow" aria-hidden="true">↗</span><span className="distribution-room-finish" aria-hidden="true">{item.finishes.split(" · ")[0]}</span></button>)}</div>{!filteredRooms.length && <p className="distribution-search-empty">{tr("No spaces match this search.", "No hay espacios que coincidan con la búsqueda.")}</p>}
    {furnitureView && <section className="furniture-inventory"><div className="distribution-room-heading"><div><span className="distribution-eyebrow">{tr("PIECE BY PIECE", "MUEBLE POR MUEBLE")}</span><h3>{tr("Furniture inventory", "Inventario de mobiliario")} <span>{furnitureLayout.items.length}</span></h3></div><p>{tr("Select a piece to inspect its suggested size.", "Selecciona un mueble para ver las medidas propuestas.")}</p></div><div className="furniture-item-grid">{furnitureLayout.items.filter(item => !(room || selectedZone) || item.roomId === (room?.id || selectedZone?.id)).map(item => <button key={item.id} data-furniture-id={item.id} aria-pressed={selectedFurniture?.id === item.id} onClick={() => setSelection({kind:"furniture",id:item.id})}><span className="furniture-kind-icon" aria-hidden="true">{item.kind === "bed" ? "▰" : item.kind === "plant" ? "♧" : "▱"}</span><span><b>{item.label[language]}</b><small>{furnitureRoomName(item.roomId)} · {item.width.toFixed(2)} × {item.depth.toFixed(2)} m</small></span><i aria-hidden="true">↗</i></button>)}</div>{furnitureLayout.unfurnishedRoomIds.length > 0 && <p className="distribution-muted">{tr("Left clear where the model cannot accommodate the proposed pieces: ", "Se dejan libres los espacios donde no caben los muebles propuestos: ")}{furnitureLayout.unfurnishedRoomIds.map(id => model.rooms.find(room => room.id === id)?.name).join(", ")}.</p>}</section>}
    {canEdit && model.fixtures.length < record.model.fixtures.length && <details><summary>{tr("Excluded fixtures", "Equipos excluidos")}</summary>{record.model.fixtures.filter(f => record.fixtureCorrections[f.id]?.removed).map(f => <form key={f.id} onSubmit={async e => { e.preventDefault(); setBusy(true); try { if (mode === "demo") { setRecord({ ...record, fixtureCorrections: { ...record.fixtureCorrections, [f.id]: { ...record.fixtureCorrections[f.id], removed: false } }, revision: record.revision + 1, updatedAt: new Date().toISOString() }); return; } const response = await fetch("/api/house-distribution", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "fixture", id: f.id, revision: record.revision, correction: { removed: false } }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error); setRecord(data.record); } catch (e) { setError(e instanceof Error ? e.message : "Unable to restore"); } finally { setBusy(false); } }}><span>{f.type} · {model.rooms.find(r => r.id === f.roomId)?.name} </span><button disabled={busy}>{tr("Restore", "Restaurar")}</button></form>)}</details>}
    </div>
  </div>;
}
