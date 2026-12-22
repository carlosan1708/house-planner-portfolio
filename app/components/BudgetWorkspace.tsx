"use client";

import "./budget-feedback.css";

import { trackDemoAction, trackUsageInteraction } from "@/lib/usage-client";

import BudgetTableEditor from "./BudgetTableEditor";
import BudgetPaidAmount from "./BudgetPaidAmount";
import ExpensesWorkspace from "./ExpensesWorkspace";
import BudgetLinePayments, { useBudgetPayments } from "./BudgetLinePayments";
import ExpensePaymentDetails from "./ExpensePaymentDetails";
import type { ExpensePaymentRecord } from "@/lib/expense-records";
import CopyWorkspaceLink from "./CopyWorkspaceLink";
import { readApiResponse } from "@/lib/read-api-response";
import GoogleSheetsEditing from "./GoogleSheetsEditing";
import DriveBudgetPanel from "./DriveBudgetPanel";
import DriveBudgetTable from "./DriveBudgetTable";
import type { DriveBudgetView } from "@/lib/drive-budget-store";
import type { InventoryReceipt } from "@/lib/inventory";
import { readJsonResponse } from "@/lib/api-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BudgetLine, UniverWorkbook } from "@/lib/workbook";
import type { UniverEditorHandle } from "./UniverEditor";
import { budgetLineAnchor, buildWorkspacePath, type BudgetRouteScope } from "@/lib/workspace-navigation";
import { summarizeBudgetSpending, type BudgetSpending } from "@/lib/budget-spending";

type Language = "en" | "es";
type Currency = "CRC" | "USD";
type GroupKey = "chapter" | "type" | "subcategory";
type SpendingScope = "total" | "withinObjective";
type Summary = { label: string; scopeLabel?: string; noBudgetLine?: boolean; objective: number; excess: number; spent: number; count: number };
type EditorScope = BudgetRouteScope | null;
type Payload = {
  outsideObjective?: { CRC: number; USD: number; count: number; unpricedCount: number; budgetLinesCRC?: number; budgetLinesUSD?: number; budgetLineCount?: number };
  currency: string; objective: number; excess: number; spent: number; spending?: BudgetSpending; remaining: number;
  percentUsed: number; status: string; lines: BudgetLine[];
  paymentsModelVersion?: number;
  summaries: Record<GroupKey, Summary[]>;
  unsupported: string[]; editingAllowed: boolean; planVersion: number; actualsRevision: number;
  googleSyncError?: string;
  driveBudgetMode?: boolean;
  driveBudget?: DriveBudgetView;
};
type WorkbookVersion = { id: string; kind: string; planVersion: number; actualsRevision: number; createdBy: string; createdAt: string | null };

const CHART_COLORS = ["#334155", "#2563eb", "#8b5cf6", "#f59e0b", "#ef4444", "#64748b", "#0ea5e9", "#a855f7", "#f97316", "#94a3b8", "#1e293b", "#6366f1"];
const t = (language: Language, en: string, es: string) => language === "es" ? es : en;
const money = (value: number, language: Language, currency: Currency = "CRC") => new Intl.NumberFormat(
  language === "es" ? "es-CR" : "en-US",
  { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: Number.isInteger(value) ? 0 : 2 },
).format(value);
const scopeIdentity = (scope: EditorScope) => scope ? JSON.stringify([scope.key, Boolean(scope.all), scope.all ? null : scope.label]) : "dashboard";
const percentage = (value: number, language: Language) => new Intl.NumberFormat(
  language === "es" ? "es-CR" : "en-US",
  { minimumFractionDigits: 1, maximumFractionDigits: 1 },
).format(value);

const demoLines: BudgetLine[] = [
  { id: "demo-structure", row: 4, chapter: "Structure", item: "Concrete and reinforcement", type: "Construction", subcategory: "Foundation", objective: 30000, excess: 0, quote: 29000, paid: 6200, supplier: "Demo Builder", status: "Completada" },
  { id: "demo-finishes", row: 5, chapter: "Finishes", item: "Floors and wall finishes", type: "Construction", subcategory: "Interior", objective: 15000, excess: 500, quote: 15500, paid: 0, supplier: "Demo Finishes", status: "En progreso" },
  { id: "demo-kitchen", row: 6, chapter: "Interiors", item: "Kitchen cabinetry", type: "Furniture", subcategory: "Kitchen", objective: 10000, excess: 0, quote: 0, paid: 0, supplier: "", status: "Pendiente" },
];

type DemoTextKey = GroupKey | "item" | "supplier";
const DEMO_COPY: Record<string, Record<DemoTextKey, readonly [string, string]>> = {
  "demo-structure": { chapter: ["Structure", "Estructura"], item: ["Concrete and reinforcement", "Concreto y refuerzo"], type: ["Construction", "Construcción"], subcategory: ["Foundation", "Cimentación"], supplier: ["Demo Builder", "Constructora Demo"] },
  "demo-finishes": { chapter: ["Finishes", "Acabados"], item: ["Floors and wall finishes", "Pisos y acabados de paredes"], type: ["Construction", "Construcción"], subcategory: ["Interior", "Interior"], supplier: ["Demo Finishes", "Acabados Demo"] },
  "demo-kitchen": { chapter: ["Interiors", "Interiores"], item: ["Kitchen cabinetry", "Muebles de cocina"], type: ["Furniture", "Mobiliario"], subcategory: ["Kitchen", "Cocina"], supplier: ["", ""] },
};
const DEMO_COLUMNS: Partial<Record<number, DemoTextKey>> = { 0: "chapter", 1: "item", 2: "type", 3: "subcategory", 10: "supplier" };
const DEMO_HEADERS: Record<number, readonly [string, string]> = {
  0: ["Chapter", "Capítulo"], 1: ["Item", "Partida"], 2: ["Type", "Tipo"], 3: ["Subcategory", "Subcategoría"], 4: ["Objective", "Objetivo"], 5: ["Excess over objective", "Exceso sobre objetivo"], 6: ["Current quote", "Cotización actual"], 8: ["Status", "Estado"], 9: ["Actual spent", "Gasto real"], 10: ["Supplier", "Proveedor"], 13: ["Source / evidence", "Fuente / evidencia"], 14: ["Pricing basis", "Base del precio"], 15: ["Review date", "Fecha de revisión"], 16: ["Regulation reference", "Referencia normativa"], 17: ["Required", "Requerido"],
};

function demoCategory(label: string, key: GroupKey, language: Language) {
  if (label === "Unassigned" || label === "Sin asignar") return t(language, "Unassigned", "Sin asignar");
  const pair = Object.values(DEMO_COPY).map((copy) => copy[key]).find((values) => values.includes(label));
  return pair ? pair[language === "es" ? 1 : 0] : label;
}

function demoValue(value: string, column: number, rowId: string, language: Language) {
  const key = DEMO_COLUMNS[column];
  if (!key) return value;
  if (key === "chapter" || key === "type" || key === "subcategory") return demoCategory(value, key, language);
  const pair = DEMO_COPY[rowId]?.[key];
  return pair?.includes(value) ? pair[language === "es" ? 1 : 0] : value;
}

function demoDisplayLine(line: BudgetLine, language: Language): BudgetLine {
  return { ...line, chapter: demoCategory(line.chapter, "chapter", language), type: demoCategory(line.type, "type", language), subcategory: demoCategory(line.subcategory, "subcategory", language), item: demoValue(line.item, 1, line.id, language), supplier: demoValue(line.supplier, 10, line.id, language) };
}

function canonicalDemoSnapshot(workbook: UniverWorkbook): UniverWorkbook {
  const next = structuredClone(workbook);
  for (const sheet of Object.values(next.sheets)) for (const [row, cells] of Object.entries(sheet.cellData)) {
    if (Number(row) < 3) continue;
    const rowId = String(cells[25]?.v || "");
    for (const column of [0, 1, 2, 3, 10]) if (cells[column]?.v !== undefined) {
      cells[column] = { ...cells[column], v: demoValue(String(cells[column].v), column, rowId, "en") };
    }
  }
  return next;
}

function demoEditorWorkbook(workbook: UniverWorkbook, scope: EditorScope, language: Language): UniverWorkbook {
  const next = structuredClone(workbook);
  next.name = t(language, "House Planner Demo", "Demostración de House Planner");
  for (const sheet of Object.values(next.sheets)) {
    sheet.name = scope ? demoCategory(sheet.name, scope.key, language).slice(0, 31) : t(language, "Budget", "Presupuesto");
    sheet.cellData[2] ||= {};
    for (const [column, copy] of Object.entries(DEMO_HEADERS)) {
      const index = Number(column);
      sheet.cellData[2][index] = { ...sheet.cellData[2][index], v: copy[language === "es" ? 1 : 0] };
    }
    sheet.cellData[1] ||= {};
    for (const [column, status, symbol, en, es] of [[8, "Completada", "✓", "completed", "completada"], [10, "En progreso", "◐", "in progress", "en progreso"], [12, "Pendiente", "○", "pending", "pendiente"]] as const) {
      const count = Object.entries(sheet.cellData).filter(([row, cells]) => Number(row) >= 3 && cells[0]?.v && cells[1]?.v && cells[8]?.v === status).length;
      const label = language === "es" && status !== "En progreso" && count !== 1 ? `${es}s` : t(language, en, es);
      sheet.cellData[1][column] = { ...sheet.cellData[1][column], v: `${symbol} ${count} ${label}` };
    }
  }
  return next;
}

function summarize(lines: BudgetLine[], key: GroupKey, includeOutsideObjective = false) {
  const groups = new Map<string, Summary>();
  for (const line of lines) {
    if (line.outsideObjective && !includeOutsideObjective) continue;
    const label = line[key] || "Unassigned";
    const item = groups.get(label) ?? { label, objective: 0, excess: 0, spent: 0, count: 0 };
    item.objective += line.objective;
    item.excess += line.excess;
    item.spent += line.paid;
    item.count += 1;
    groups.set(label, item);
  }
  return [...groups.values()].sort((a, b) => b.objective - a.objective);
}

function withLines(payload: Payload, lines: BudgetLine[]): Payload {
  const normalizedLines = lines.map((line) => {
    const previous = payload.lines.find((item) => item.id === line.id);
    const transactionPaid = previous?.transactionPaid || 0;
    const workbookPaid = line.workbookPaid ?? line.paid;
    const paid = payload.paymentsModelVersion === 2 ? previous?.paid ?? line.paid : workbookPaid + transactionPaid;
    return { ...line, ...(previous?.workbookPaid !== undefined ? { workbookPaid, transactionPaid } : {}), paid,
      excess: line.outsideObjective ? 0 : Math.max(0, Math.max(paid, line.quote) - line.objective) };
  });
  const includedLines = normalizedLines.filter((line) => !line.outsideObjective);
  const outsideLines = normalizedLines.filter((line) => line.outsideObjective);
  const spending = summarizeBudgetSpending(normalizedLines, payload.spending?.unassigned);
  const outsidePaid = spending.outsideObjective;
  const budgetLinesCRC = payload.currency === "USD" ? 0 : outsidePaid;
  const budgetLinesUSD = payload.currency === "USD" ? outsidePaid : 0;
  const objective = includedLines.reduce((sum, line) => sum + line.objective, 0);
  const excess = includedLines.reduce((sum, line) => sum + line.excess, 0);
  const spent = spending.withinObjective;
  return {
    ...payload,
    lines: normalizedLines,
    outsideObjective: { CRC: (payload.outsideObjective?.CRC || 0) - (payload.outsideObjective?.budgetLinesCRC || 0) + budgetLinesCRC, USD: (payload.outsideObjective?.USD || 0) - (payload.outsideObjective?.budgetLinesUSD || 0) + budgetLinesUSD, count: payload.outsideObjective?.count || 0, unpricedCount: payload.outsideObjective?.unpricedCount || 0, budgetLinesCRC, budgetLinesUSD, budgetLineCount: outsideLines.length },
    objective,
    excess,
    spent,
    spending,
    remaining: objective - spent,
    percentUsed: objective ? spent / objective * 100 : 0,
    status: excess > 0 ? "over_objective" : "within_objective",
    summaries: {
      chapter: summarize(normalizedLines, "chapter"),
      type: summarize(normalizedLines, "type"),
      subcategory: summarize(normalizedLines, "subcategory"),
    },
  };
}

function demoPayload(): Payload {
  return withLines({
    currency: "USD", objective: 0, excess: 0, spent: 0, remaining: 0, percentUsed: 0,
    status: "within_objective", lines: [], summaries: { chapter: [], type: [], subcategory: [] },
    unsupported: [], editingAllowed: true, planVersion: 1, actualsRevision: 1,
  }, demoLines);
}

function demoWorkbook(lines = demoLines): UniverWorkbook {
  const statusCount = (status: string) => lines.filter((line) => line.status === status).length;
  const cells: UniverWorkbook["sheets"][string]["cellData"] = {
    1: {
      8: { v: `✓ ${statusCount("Completada")} completada` },
      10: { v: `◐ ${statusCount("En progreso")} en progreso` },
      12: { v: `○ ${statusCount("Pendiente")} pendiente` },
    },
    2: { 0: { v: "Chapter" }, 1: { v: "Item" }, 2: { v: "Type" }, 3: { v: "Subcategory" }, 4: { v: "Objective" }, 5: { v: "Excess over objective" }, 6: { v: "Current quote" }, 8: { v: "Status" }, 9: { v: "Actual spent" }, 10: { v: "Supplier" }, 13: { v: "Source / evidence" }, 14: { v: "Pricing basis" }, 15: { v: "Review date" }, 16: { v: "Regulation reference" }, 17: { v: "Required" } },
  };
  lines.forEach((line) => {
    const rowBackground = line.status === "Completada" ? "#EAF4E2" : line.status === "En progreso" ? "#FFF4CC" : "#F7F7F7";
    const statusBackground = line.status === "Completada" ? "#C6E0B4" : line.status === "En progreso" ? "#FFE699" : "#F2F2F2";
    cells[line.row - 1] = {
      0: { v: line.chapter, s: { bg: { rgb: rowBackground } } }, 1: { v: line.item, s: { bg: { rgb: rowBackground } } }, 2: { v: line.type, s: { bg: { rgb: rowBackground } } }, 3: { v: line.subcategory, s: { bg: { rgb: rowBackground } } },
      4: { v: line.objective, s: { bg: { rgb: rowBackground } } }, 5: { v: line.excess, s: { bg: { rgb: rowBackground } } }, 6: { v: line.quote, s: { bg: { rgb: rowBackground } } },
      8: { v: line.status, s: { bg: { rgb: statusBackground }, bl: true } },
      25: { v: line.id }, 26: { v: line.outsideObjective ? 1 : 0 },
      9: { v: line.paid, s: { bg: { rgb: rowBackground } } }, 10: { v: line.supplier, s: { bg: { rgb: rowBackground } } },
    };
  });
  return {
    id: "demo-house-planner", name: "House Planner Demo", sheetOrder: ["budget"],
    sheets: { budget: { id: "budget", name: "Presupuesto", rowCount: 100, columnCount: 18, cellData: cells, mergeData: [], rowData: {}, columnData: { 1: { w: 210 }, 8: { w: 120 }, 9: { w: 120 } } } },
  };
}

function workbookForScope(workbook: UniverWorkbook, lines: BudgetLine[], scope: EditorScope) {
  if (!scope) return { workbook, rowMaps: {} as Record<string, Record<number, number>> };
  const sheetId = workbook.sheetOrder.find((id) => workbook.sheets[id]?.name === "Presupuesto")
    || workbook.sheetOrder.find((id) => workbook.sheets[id]?.name === "Budget")
    || workbook.sheetOrder[0];
  const source = workbook.sheets[sheetId];
  if (!source) return { workbook, rowMaps: {} as Record<string, Record<number, number>> };
  const labels = scope.all ? [...new Set(lines.map((line) => line[scope.key] || "Unassigned"))].sort() : [scope.label || "Unassigned"];
  if (!labels.length) labels.push("General");
  const sheets: UniverWorkbook["sheets"] = {}; const sheetOrder: string[] = []; const rowMaps: Record<string, Record<number, number>> = {};
  labels.forEach((label, sheetIndex) => {
    const id = `category-${sheetIndex + 1}`; const matching = lines.filter((line) => (line[scope.key] || "Unassigned") === label);
    const rows = [1, 2, 3, ...matching.map((line) => line.row)]; const cellData: typeof source.cellData = {}; const rowData: typeof source.rowData = {};
    rows.forEach((sourceRow, targetIndex) => {
      const targetRow = targetIndex + 1;
      (rowMaps[label] ||= {})[targetRow] = sourceRow;
      if (source.cellData[sourceRow - 1]) cellData[targetRow - 1] = structuredClone(source.cellData[sourceRow - 1]);
      if (source.rowData[sourceRow - 1]) rowData[targetRow - 1] = { ...source.rowData[sourceRow - 1], hd: false };
    });
    cellData[1] ||= {};
    const statusSummaries = [
      { column: 8, status: "Completada", symbol: "✓", singular: "completada", plural: "completadas" },
      { column: 10, status: "En progreso", symbol: "◐", singular: "en progreso", plural: "en progreso" },
      { column: 12, status: "Pendiente", symbol: "○", singular: "pendiente", plural: "pendientes" },
    ];
    for (const summary of statusSummaries) {
      const count = matching.filter((line) => line.status === summary.status).length;
      cellData[1][summary.column] = { ...cellData[1][summary.column], v: `${summary.symbol} ${count} ${count === 1 ? summary.singular : summary.plural}` };
    }
    sheets[id] = { ...source, id, name: label.slice(0, 31), rowCount: Math.max(30, rows.length + 8), cellData, rowData, mergeData: source.mergeData.filter((merge) => merge.endRow < 3), hidden: false };
    sheetOrder.push(id);
  });
  return { workbook: { ...workbook, id: `${workbook.id}-${scope.key}-${scope.label || "all"}`, name: scope.all ? `${workbook.name} · ${scope.key}` : `${scope.label} · ${workbook.name}`, sheetOrder, sheets }, rowMaps };
}

function payloadFromSnapshot(payload: Payload, workbook: UniverWorkbook, rowMaps: Record<string, Record<number, number>>) {
  const touched = new Set(Object.values(rowMaps).flatMap((map) => Object.values(map)));
  const touchedIds = new Set(Object.values(workbook.sheets).flatMap((sheet) => Object.values(sheet.cellData).map((cells) => String(cells[25]?.v || "").replace(/^new:/, ""))));
  const nextLines = payload.lines.filter((line) => !touched.has(line.row) && !touchedIds.has(line.id));
  let nextRow = Math.max(3, ...payload.lines.map((line) => line.row));
  for (const sheet of Object.values(workbook.sheets)) for (const [row, cells] of Object.entries(sheet.cellData)) {
    if (Number(row) < 3 || !cells[0]?.v || !cells[1]?.v || /^TOTAL/i.test(String(cells[0].v))) continue;
    const id = String(cells[25]?.v || `${sheet.id}-${row}`);
    const original = payload.lines.find((line) => line.id === id || `new:${line.id}` === id);
    const objective = Number(cells[4]?.v || 0), quote = Number(cells[6]?.v || 0), paid = Number(cells[9]?.v || 0);
    nextLines.push({ id: id.replace(/^new:/, ""), row: original?.row || ++nextRow, chapter: String(cells[0].v), item: String(cells[1].v), type: String(cells[2]?.v || ""), subcategory: String(cells[3]?.v || ""), outsideObjective: Number(cells[26]?.v) === 1, objective, quote, paid, excess: Math.max(0,(paid || quote)-objective), supplier: String(cells[10]?.v || ""), status: String(cells[8]?.v || "Pendiente") });
  }
  return withLines(payload, [...new Map(nextLines.map((line) => [line.id, line])).values()]);
}

export default function BudgetWorkspace({ mode, language, canEdit, canReplace, isOwner, onReplace, assistantDraftId = null, onAssistantDraftOpened, projectId, routeScope, onRouteScopeChange, onRegisterNavigationGuard, canViewPurchases = false, canManageInventory = canViewPurchases }: {
  mode: "demo" | "real"; language: Language; canEdit: boolean; canReplace: boolean;
  isOwner: boolean; onReplace: () => void; assistantDraftId?: string | null; onAssistantDraftOpened?: () => void;
  projectId?: string; routeScope?: BudgetRouteScope | null; onRouteScopeChange?: (scope: BudgetRouteScope | null) => void;
  canViewPurchases?: boolean;
  canManageInventory?: boolean;
  onRegisterNavigationGuard?: (guard: (() => Promise<boolean>) | null) => void;
}) {
  const [payload, setPayload] = useState<Payload | null>(mode === "demo" ? demoPayload() : null);
  const [error, setError] = useState("");
  const [paymentContext, setPaymentContext] = useState<{ budgetLineId: string; item: string; paymentId?: string; paymentsModelVersion?: number; focusReceipts?: boolean } | null>(null);
  const [paymentNotice, setPaymentNotice] = useState("");
  const [paymentRefreshFailed, setPaymentRefreshFailed] = useState(false);
  const canRegisterPayments = mode === "real" && canEdit && canViewPurchases;
  const [connectionUrl, setConnectionUrl] = useState("");
  const [productsRequested, setProductsRequested] = useState(false);
  const [budgetProducts, setBudgetProducts] = useState<{ projectId?: string; receipts: InventoryReceipt[]; failed?: boolean } | null>(null);
  const [selectedPayment, setSelectedPayment] = useState<ExpensePaymentRecord | null>(null);
  const [paymentHistoryRevision, setPaymentHistoryRevision] = useState(0);
  const paymentHistoryData = useBudgetPayments({ enabled: mode === "real" && canViewPurchases, projectId, revision: paymentHistoryRevision });
  const [query, setQuery] = useState("");
  const focusedLineAnchor = useRef("");
  const linesHeadingRef = useRef<HTMLHeadingElement>(null);
  const [group, setGroup] = useState<GroupKey>("chapter");
  const [spendingScope, setSpendingScope] = useState<SpendingScope>("total");
  const [editor, setEditor] = useState<UniverWorkbook | null>(null);
  const currency: Currency = mode === "demo" || (editor?.currency || payload?.currency) === "USD" ? "USD" : "CRC";
  const [googleOpen, setGoogleOpen] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleNotice, setGoogleNotice] = useState("");
  const [googleRefreshFailed, setGoogleRefreshFailed] = useState(false);
  const googleLocked = false;
  const savedBudgetOnly = Boolean(payload?.googleSyncError);
  const driveMode = payload?.driveBudgetMode === true;
  const sheetScope = driveMode && routeScope && !routeScope.all ? routeScope : null;
  useEffect(() => {
    if (!driveMode || !canManageInventory || !productsRequested || mode !== "real") return;
    const controller = new AbortController();
    void fetch("/api/inventory", { cache: "no-store", signal: controller.signal }).then((response) => readJsonResponse<{ receipts: InventoryReceipt[] }>(response)).then(({ receipts }) => {
      if (!controller.signal.aborted) setBudgetProducts({ projectId, receipts });
    }).catch(() => { if (!controller.signal.aborted) setBudgetProducts({ projectId, receipts: [], failed: true }); });
    return () => controller.abort();
  }, [driveMode, canManageInventory, productsRequested, mode, projectId, payload?.planVersion]);
  const editorGeneration = 0;
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [editorScope, setEditorScope] = useState<EditorScope>(null);
  const [editorRowMaps, setEditorRowMaps] = useState<Record<string, Record<number, number>>>({});
  const [draftId, setDraftId] = useState("");
  const [revision, setRevision] = useState(0);
  const [saveState, setSaveState] = useState("");
  const [savingNow, setSavingNow] = useState(false);
  const [publishNotice, setPublishNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [openingEditor, setOpeningEditor] = useState(false);
  const [openingScope, setOpeningScope] = useState<EditorScope>(null);
  const [budgetRefreshing, setBudgetRefreshing] = useState(false);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [savedDrafts, setSavedDrafts] = useState<Array<{ id: string; googleFileId?: string; scope?: EditorScope }> | null>(null);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const draftsLoadingRef = useRef(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<WorkbookVersion[]>([]);
  const [versionsState, setVersionsState] = useState("");
  const [versionsLoading, setVersionsLoading] = useState(false);
  const versionsLoadingRef = useRef(false);
  const [restoringVersion, setRestoringVersion] = useState("");
  const openingEditorRef = useRef(false);
  const openingCompletionRef = useRef<{ promise: Promise<boolean>; resolve: (ready: boolean) => void } | null>(null);
  const mountedRef = useRef(true);
  const budgetRequestRef = useRef(0);
  const budgetProjectRef = useRef(projectId);
  const saveInFlightRef = useRef(false);
  const pendingSnapshotRef = useRef<UniverWorkbook | null>(null);
  const revisionRef = useRef(0);
  const editorHandleRef = useRef<UniverEditorHandle | null>(null);
  const submittingRef = useRef(false);
  const submittedRef = useRef(false);
  const saveErrorRef = useRef("");
  const handledRouteRef = useRef(routeScope ? "" : "dashboard");
  const navigationGuardRef = useRef<() => Promise<boolean>>(async () => true);
  const navigationSavingRef = useRef(false);

  useEffect(() => { budgetProjectRef.current = projectId; }, [projectId]);
  useEffect(() => { revisionRef.current = revision; }, [revision]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      budgetRequestRef.current += 1;
      openingCompletionRef.current?.resolve(false);
      openingCompletionRef.current = null;
    };
  }, []);
  useEffect(() => () => { if (autosaveTimer.current) clearTimeout(autosaveTimer.current); }, []);
  const refreshBudget = useCallback(async (): Promise<boolean> => {
    const request = ++budgetRequestRef.current;
    const isCurrent = () => mountedRef.current && request === budgetRequestRef.current && budgetProjectRef.current === projectId;
    setBudgetRefreshing(true);
    try {
      const response = await fetch("/api/budget", { cache: "no-store" });
      const data = await readApiResponse(response);
      if (!isCurrent()) return false;
      if (!response.ok) throw new Error(data.error);
      setPayload(data);
      setError("");
      return true;
    } catch (reason) {
      if (!isCurrent()) return false;
      throw reason;
    } finally {
      if (isCurrent()) setBudgetRefreshing(false);
    }
  }, [projectId]);
  useEffect(() => () => { budgetRequestRef.current += 1; }, [mode, projectId]);
  useEffect(() => {
    if (mode === "demo") return;
    const timer = window.setTimeout(() => {
      void refreshBudget().catch((reason) => setError(reason instanceof Error ? reason.message : "Budget unavailable"));
    }, 0);
    return () => { window.clearTimeout(timer); };
  }, [mode, refreshRevision, refreshBudget]);

  useEffect(() => {
    if (mode !== "real" || editor) return;
    const refreshCommittedChange = () => {
      setPaymentHistoryRevision(value => value + 1);
      void refreshBudget().catch((reason) => setError(reason instanceof Error ? reason.message : "Budget unavailable"));
    };
    window.addEventListener("houseplanner-budget-updated", refreshCommittedChange);
    return () => { window.removeEventListener("houseplanner-budget-updated", refreshCommittedChange); };
  }, [mode, editor, refreshBudget]);

  const filtered = useMemo(() => payload?.lines.filter((line) => {
    if (sheetScope && (line[sheetScope.key] || "Unassigned") !== sheetScope.label) return false;
    const displayed = mode === "demo" ? demoDisplayLine(line, language) : line;
    return `${displayed.chapter} ${displayed.item} ${displayed.type} ${displayed.subcategory} ${displayed.supplier} ${line.chapter} ${line.item}`.toLowerCase().includes(query.toLowerCase());
  }) || [], [payload, query, mode, language, sheetScope]);
  useEffect(() => {
    if (!payload || editor) return;
    const focusLinkedLine = () => {
      const anchor = window.location.hash.slice(1);
      if (!anchor.startsWith("budget-line-")) {
        focusedLineAnchor.current = "";
        return;
      }
      if (focusedLineAnchor.current === anchor) return;
      const card = document.getElementById(anchor);
      if (!card) return;
      focusedLineAnchor.current = anchor;
      card.focus({ preventScroll: true });
      card.scrollIntoView({ block: "center" });
    };
    focusLinkedLine();
    window.addEventListener("hashchange", focusLinkedLine);
    return () => window.removeEventListener("hashchange", focusLinkedLine);
  }, [payload, editor]);
  const quoteTotal = useMemo(() => payload?.lines.reduce((sum, line) => sum + (line.outsideObjective ? 0 : line.quote), 0) || 0, [payload]);
  const displayedEditor = useMemo(() => editor && mode === "demo" ? demoEditorWorkbook(editor, editorScope, language) : editor, [editor, editorScope, mode, language]);
  const translateSummaries = (items: Summary[]) => mode === "demo"
    ? items.map((item) => ({ ...item, scopeLabel: item.label, label: demoCategory(item.label, group, language) }))
    : items;
  const displayedSummaries = translateSummaries(payload?.summaries[group] || []);
  const formatDemoValue = mode === "demo" ? (value: string, column: number, rowId = "") => column === -1
    ? value === "Budget" || value === "Presupuesto" ? t(language, "Budget", "Presupuesto") : demoCategory(value, editorScope?.key || group, language)
    : demoValue(value, column, rowId, language) : undefined;

  const beginEditorOpening = (scope: EditorScope = null) => {
    let resolve!: (ready: boolean) => void;
    const promise = new Promise<boolean>((completed) => { resolve = completed; });
    openingCompletionRef.current = { promise, resolve };
    openingEditorRef.current = true;
    setOpeningScope(scope);
    setOpeningEditor(true);
  };

  const openAssistantDraft = async (id: string, assistant = true) => {
    if (googleBusy || openingEditorRef.current || editor || !payload || savedBudgetOnly) return;
    beginEditorOpening();
    setGoogleOpen(false);
    setError("");
    setPublishNotice("");
    setSubmitted(false);
    submittedRef.current = false;
    submittingRef.current = false;
    saveErrorRef.current = "";
    setSaveState(assistant ? t(language, "Opening assistant draft…", "Abriendo borrador del asistente…") : t(language, "Opening saved draft…", "Abriendo borrador guardado…"));
    try {
      const response = await fetch(`/api/workbook/drafts?id=${encodeURIComponent(id)}`, { cache: "no-store" });
      const data = await readApiResponse(response);
      if (!response.ok) throw new Error(data.error || t(language, "The assistant draft could not be opened", "No se pudo abrir el borrador del asistente"));
      if (data.draft?.status !== "editing") throw new Error(t(language, "This draft is no longer editable", "Este borrador ya no se puede editar"));
      setGoogleOpen(false);
      setEditorScope(data.draft.scope || null);
      setEditorRowMaps(data.draft.rowMaps || {});
      setEditor(data.workbook);
      setDraftId(data.draft.id);
      setRevision(data.draft.revision || 0);
      revisionRef.current = data.draft.revision || 0;
      setSaveState(assistant ? t(language, "Assistant draft ready for review", "Borrador del asistente listo para revisión") : t(language, "Saved draft reopened", "Borrador guardado reabierto"));
      handledRouteRef.current = scopeIdentity(data.draft.scope || null);
      onRouteScopeChange?.(data.draft.scope || null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t(language, "The assistant draft could not be opened", "No se pudo abrir el borrador del asistente"));
      setSaveState("");
    } finally {
      openingEditorRef.current = false;
      setOpeningEditor(false);
      if (assistant) onAssistantDraftOpened?.();
    }
  };

  useEffect(() => {
    if (mode !== "real" || !assistantDraftId || !payload || editor || googleBusy) return;
    const timer = window.setTimeout(() => void openAssistantDraft(assistantDraftId), 0);
    // The parent consumes the id after this one-time open.
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assistantDraftId, payload, editor, mode, googleBusy]);

  const openEditor = async (scope: EditorScope = null, fromRoute = false) => {
    if (googleBusy || openingEditorRef.current || (!fromRoute && editor) || !payload || savedBudgetOnly || driveMode) return;
    if (scope && !scope.all && !payload.lines.some((line) => (line[scope.key] || "Unassigned") === scope.label)) {
      setError(t(language, `The category “${scope.label}” no longer exists in the official budget.`, `La categoría «${scope.label}» ya no existe en el presupuesto oficial.`));
      return;
    }
    beginEditorOpening(scope);
    setGoogleOpen(false);
    setError("");
    setPublishNotice("");
    setSubmitted(false);
    submittedRef.current = false;
    submittingRef.current = false;
    saveErrorRef.current = "";
    const label = scope && !scope.all ? (mode === "demo" ? demoCategory(scope.label || "", scope.key, language) : scope.label) : "";
    setSaveState(label ? t(language, `Opening ${label}…`, `Abriendo ${label}…`) : t(language, "Opening budget…", "Abriendo presupuesto…"));
    try {
      if (mode === "demo") {
        const generated = workbookForScope(demoWorkbook(payload.lines), payload.lines, scope);
        setEditorScope(scope);
        setEditorRowMaps(generated.rowMaps);
        setEditor(generated.workbook);
        setSaveState("");
        handledRouteRef.current = scopeIdentity(scope);
        if (!fromRoute) onRouteScopeChange?.(scope);
        return;
      }
      const viewerQuery = scope ? `?group=${encodeURIComponent(scope.key)}&${scope.all ? "all=true" : `label=${encodeURIComponent(scope.label || "Unassigned")}`}` : "";
      const response = await fetch(canEdit ? "/api/workbook/drafts" : `/api/workbook/editor${viewerQuery}`, {
        method: canEdit ? "POST" : "GET",
        headers: canEdit ? { "Content-Type": "application/json" } : undefined,
        body: canEdit ? JSON.stringify({ action: "create", scope, expectedCurrency: currency }) : undefined,
      });
      const data = await readApiResponse(response);
      if (!response.ok) throw new Error(data.error || t(language, "The spreadsheet could not be opened", "No se pudo abrir la hoja"));
      setEditorScope(scope);
      setEditorRowMaps(data.rowMaps || {});
      setEditor(data.workbook);
      setDraftId(data.id || "");
      setRevision(data.revision || 0);
      revisionRef.current = data.revision || 0;
      setSaveState(canEdit ? (isOwner ? t(language, "Ready to edit the official workbook", "Listo para editar el libro oficial") : t(language, "Private draft created", "Borrador privado creado")) : "");
      handledRouteRef.current = scopeIdentity(scope);
      if (!fromRoute) onRouteScopeChange?.(scope);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t(language, "The spreadsheet could not be opened", "No se pudo abrir la hoja"));
      setSaveState("");
    } finally {
      openingEditorRef.current = false;
      setOpeningEditor(false);
    }
  };

  const autosave = async (workbook: UniverWorkbook, force = false) => {
    if (mode === "demo") {
      const canonical = canonicalDemoSnapshot(workbook);
      setEditor(canonical);
      setPayload((current) => current ? payloadFromSnapshot(current, canonical, editorRowMaps) : current);
      trackDemoAction("budget.save");
      setSaveState("");
      return;
    }
    if (!draftId || submittedRef.current || (submittingRef.current && !force)) return;
    pendingSnapshotRef.current = workbook;
    if (saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    try {
      while (pendingSnapshotRef.current) {
        const snapshot = pendingSnapshotRef.current;
        pendingSnapshotRef.current = null;
        saveErrorRef.current = "";
        setSaveState(isOwner ? t(language, "Saving changes…", "Guardando cambios…") : t(language, "Saving draft…", "Guardando borrador…"));
        const response = await fetch("/api/workbook/drafts", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "save", id: draftId, revision: revisionRef.current, workbook: snapshot }),
        });
        const data = await readApiResponse(response);
        if (!response.ok) {
          pendingSnapshotRef.current = null;
          saveErrorRef.current = data.code === "revision_conflict" ? t(language, "Conflict: reload the draft", "Conflicto: recarga el borrador") : data.error;
          setSaveState(saveErrorRef.current);
          break;
        }
        revisionRef.current = data.revision;
        setRevision(data.revision);
        setSaveState(isOwner ? t(language, "Draft saved · apply with Save", "Borrador guardado · aplica con Guardar") : t(language, "Draft saved", "Borrador guardado"));
      }
    } catch (reason) {
      pendingSnapshotRef.current = null;
      saveErrorRef.current = reason instanceof Error ? reason.message : "Saving failed. Try again.";
      setSaveState(saveErrorRef.current);
    } finally {
      saveInFlightRef.current = false;
    }
  };

  const persistLatestSnapshot = async () => {
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    const activeSheet = editorHandleRef.current?.getActiveSheet() || null;
    const snapshot = await editorHandleRef.current?.commitPendingEdit();
    // Quote defaults may schedule autosave while committing; persist this snapshot once.
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    if (!snapshot) throw new Error(t(language, "The spreadsheet is still loading", "La hoja todavía se está cargando"));
    setSaveState(t(language, "Saving the latest cell changes…", "Guardando los últimos cambios de celdas…"));
    await autosave(snapshot, true);
    const deadline = Date.now() + 30_000;
    while (saveInFlightRef.current && Date.now() < deadline) await new Promise((resolve) => window.setTimeout(resolve, 50));
    if (saveInFlightRef.current) throw new Error(t(language, "Saving took too long. Try again.", "El guardado tardó demasiado. Inténtalo de nuevo."));
    if (saveErrorRef.current) throw new Error(saveErrorRef.current);
    return activeSheet;
  };

  const saveNow = async () => {
    if (!draftId || savingNow || submittingRef.current || submittedRef.current || savedBudgetOnly) return;
    submittingRef.current = true;
    setSavingNow(true);
    saveErrorRef.current = "";
    try {
      await persistLatestSnapshot();
      setSaveState(t(language, "Saved · continuing on this sheet", "Guardado · continúas en esta hoja"));
    } catch (reason) {
      setSaveState(reason instanceof Error ? reason.message : t(language, "The workbook could not be saved", "No se pudo guardar el libro"));
    } finally {
      submittingRef.current = false;
      setSavingNow(false);
    }
  };

  const submit = async () => {
    if (!draftId || savingNow || submittingRef.current || submittedRef.current || savedBudgetOnly) return;
    submittingRef.current = true;
    setSubmitting(true);
    saveErrorRef.current = "";
    try {
      await persistLatestSnapshot();
      setSaveState(isOwner ? t(language, "Publishing official workbook…", "Publicando el libro oficial…") : t(language, "Submitting for approval…", "Enviando para aprobación…"));
      const response = await fetch("/api/workbook/drafts", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: isOwner ? "publish" : "submit", id: draftId }),
      });
      const data = await readApiResponse(response);
      if (data.code === "no_changes") { setSaveState(t(language, "No pending changes", "No hay cambios pendientes")); return; }
      if (data.code === "stale_base") throw new Error(t(language, "The official budget changed. Your draft is saved; return to the dashboard and reopen the budget before publishing.", "El presupuesto oficial cambió. Tu borrador está guardado; vuelve al Panel y abre el presupuesto actual antes de publicar."));
      if (!response.ok) throw new Error(data.error || t(language, "The workbook could not be submitted", "No se pudo procesar el libro"));
      submittedRef.current = true;
      const notice = data.googleSyncError || (isOwner ? t(language, "Official workbook published", "Libro oficial publicado") : t(language, "Submitted for owner approval", "Enviado para aprobación del propietario"));
      setPublishNotice(notice);
      if (data.googleSyncError) { setSubmitted(true); setSaveState(data.googleSyncError); return; }
      if (isOwner) {
        const nextResponse = await fetch("/api/workbook/drafts", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "create", scope: editorScope, expectedCurrency: currency }),
        });
        const next = await readApiResponse(nextResponse);
        if (nextResponse.ok) {
          setEditorRowMaps(next.rowMaps || {});
          setEditor(next.workbook);
          setDraftId(next.id);
          setRevision(next.revision || 0);
          revisionRef.current = next.revision || 0;
          submittedRef.current = false;
          setSubmitted(false);
          setSaveState(t(language, "Published · ready to continue editing", "Publicado · listo para continuar editando"));
        } else {
          setSubmitted(true);
          setSaveState(t(language, "Published, but a new editable copy could not be opened", "Publicado, pero no se pudo abrir una nueva copia editable"));
        }
        setRefreshRevision((value) => value + 1);
      } else {
        setSubmitted(true);
        setSaveState(notice);
      }
    } catch (reason) {
      setSaveState(reason instanceof Error ? reason.message : t(language, "The workbook could not be submitted", "No se pudo procesar el libro"));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const openSavedDrafts = async () => {
    if (draftsLoadingRef.current) return;
    if (savedDrafts) { setSavedDrafts(null); return; }
    draftsLoadingRef.current = true;
    setDraftsLoading(true);
    setError("");
    try {
      const response = await fetch("/api/workbook/drafts", { cache: "no-store" });
      const result = await readApiResponse(response); if (!response.ok) throw new Error(result.error);
      setSavedDrafts(result.drafts.filter((draft: { status: string }) => draft.status === "editing"));
    } catch (reason) { setError(reason instanceof Error ? reason.message : t(language, "Drafts unavailable", "Borradores no disponibles")); }
    finally { draftsLoadingRef.current = false; setDraftsLoading(false); }
  };

  const openVersions = async () => {
    if (versionsLoadingRef.current || restoringVersion) return;
    versionsLoadingRef.current = true;
    setVersionsLoading(true);
    setVersionsOpen(true);
    setVersionsState(t(language, "Loading version history…", "Cargando historial de versiones…"));
    try {
      const response = await fetch("/api/workbook/versions", { cache: "no-store" });
      const data = await readApiResponse(response);
      if (!response.ok) throw new Error(data.error);
      setVersions(data.versions || []);
      setVersionsState("");
    } catch (reason) {
      setVersionsState(reason instanceof Error ? reason.message : t(language, "Version history is unavailable", "El historial de versiones no está disponible"));
    } finally {
      versionsLoadingRef.current = false;
      setVersionsLoading(false);
    }
  };

  const restoreVersion = async (version: WorkbookVersion) => {
    if (!window.confirm(t(language, `Restore plan version ${version.planVersion}? The current workbook will remain in version history.`, `¿Restaurar la versión ${version.planVersion} del plan? El libro actual permanecerá en el historial.`))) return;
    setRestoringVersion(version.id);
    setVersionsState(t(language, "Restoring version…", "Restaurando versión…"));
    try {
      const response = await fetch("/api/workbook/versions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId: version.id }) });
      const data = await readApiResponse(response);
      if (!response.ok) throw new Error(data.error);
      setVersionsState(t(language, `Restored as plan version ${data.planVersion}`, `Restaurado como versión ${data.planVersion} del plan`));
      setRefreshRevision((value) => value + 1);
      const refreshed = await fetch("/api/workbook/versions", { cache: "no-store" });
      if (refreshed.ok) setVersions((await readApiResponse(refreshed)).versions || []);
    } catch (reason) {
      setVersionsState(reason instanceof Error ? reason.message : t(language, "The version could not be restored", "No se pudo restaurar la versión"));
    } finally {
      setRestoringVersion("");
    }
  };

  const prepareNavigation = async () => {
    const opening = openingCompletionRef.current;
    if (opening) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ready = await Promise.race([
        opening.promise,
        new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 30_000); }),
      ]);
      if (timer) clearTimeout(timer);
      if (!ready || !mountedRef.current) {
        if (mountedRef.current) setError(t(language, "Opening the spreadsheet took too long. Try navigating again.", "La apertura de la hoja tardó demasiado. Intenta navegar de nuevo."));
        return false;
      }
      // Opening commits the editor, draft id and imperative handle in a new render.
      // Save through that render's guard before accepting the original navigation.
      return navigationGuardRef.current();
    }
    if (googleBusy || openingEditorRef.current || submittingRef.current || navigationSavingRef.current || savingNow) return false;
    if (!editor || submittedRef.current || googleLocked || !canEdit) return true;
    navigationSavingRef.current = true;
    setSavingNow(true);
    try {
      await persistLatestSnapshot();
      return true;
    } catch (reason) {
      setSaveState(reason instanceof Error ? reason.message : t(language, "Saving failed. Try again.", "No se pudo guardar. Inténtalo de nuevo."));
      return false;
    } finally {
      navigationSavingRef.current = false;
      setSavingNow(false);
    }
  };

  useEffect(() => {
    navigationGuardRef.current = prepareNavigation;
    if (!openingEditor && !openingEditorRef.current) {
      const opening = openingCompletionRef.current;
      openingCompletionRef.current = null;
      opening?.resolve(true);
    }
  });
  useEffect(() => {
    if (!onRegisterNavigationGuard) return;
    onRegisterNavigationGuard(() => navigationGuardRef.current());
    return () => onRegisterNavigationGuard(null);
  }, [onRegisterNavigationGuard]);

  const closeEditor = async (updateRoute = true) => {
    if (!await prepareNavigation()) return false;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    setEditor(null);
    setEditorScope(null);
    setEditorRowMaps({});
    setDraftId("");
    setSubmitted(false);
    submittedRef.current = false;
    submittingRef.current = false;
    pendingSnapshotRef.current = null;
    if (mode === "real") setRefreshRevision((value) => value + 1);
    if (updateRoute) {
      // Keep the old destination consumed while the parent updates the URL prop.
      handledRouteRef.current = scopeIdentity(routeScope || null);
      onRouteScopeChange?.(null);
    }
    return true;
  };

  const requestedRouteKey = scopeIdentity(routeScope || null);
  useEffect(() => {
    if (googleBusy || savedBudgetOnly || routeScope === undefined || !payload || handledRouteRef.current === requestedRouteKey) return;
    const requestedScope = routeScope ? { ...routeScope } : null;
    const timer = window.setTimeout(() => void (async () => {
      handledRouteRef.current = requestedRouteKey;
      if (editor && !await closeEditor(false)) {
        handledRouteRef.current = scopeIdentity(editorScope);
        onRouteScopeChange?.(editorScope);
        return;
      }
      if (requestedScope) {
        setGroup(requestedScope.key);
        if (driveMode) {
          linesHeadingRef.current?.focus();
        } else {
          await openEditor(requestedScope, true);
        }
      }
    })(), 0);
    return () => window.clearTimeout(timer);
    // A route is consumed once; editor and draft saves must not reopen it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedRouteKey, payload, googleBusy, driveMode]);

  async function refreshAfterPayment() {
    setPaymentNotice(t(language, "Payment saved. Updating paid totals…", "Pago guardado. Actualizando el total pagado…"));
    setPaymentRefreshFailed(false);
    try {
      if (!await refreshBudget()) {
        if (!mountedRef.current) return;
        throw new Error("Budget refresh superseded");
      }
      setPaymentNotice(t(language, "Payment saved. Paid totals updated.", "Pago guardado. El total pagado se actualizó."));
    } catch {
      setPaymentRefreshFailed(true);
      setPaymentNotice(t(language, "Payment saved. The paid total could not be refreshed.", "Pago guardado. No se pudo actualizar el total pagado."));
    }
  }

  async function refreshAfterGoogle() {
    setGoogleNotice(t(language, "Google updated. Updating paid totals…", "Google actualizado. Actualizando el total pagado…"));
    setGoogleRefreshFailed(false);
    setPaymentHistoryRevision((value) => value + 1);
    try {
      if (!await refreshBudget()) {
        if (!mountedRef.current) return;
        throw new Error("Budget refresh superseded");
      }
      setGoogleNotice(editor
        ? t(language, "Paid totals updated from Google. Your draft is retained.", "Pagado actualizado desde Google. Tu borrador se conserva.")
        : t(language, "Budget updated from Google.", "Presupuesto actualizado desde Google."));
    } catch {
      setGoogleRefreshFailed(true);
      setGoogleNotice(t(language, "Google updated, but the budget could not be refreshed. Retry without synchronizing Google again.", "Google se actualizó, pero no se pudo actualizar el presupuesto. Reintenta sin volver a sincronizar Google."));
    }
  }

  const missingRouteCategory = routeScope && !routeScope.all && payload
    && !payload.lines.some((line) => (line[routeScope.key] || "Unassigned") === routeScope.label)
    ? t(language, `The category “${routeScope.label}” no longer exists in the official budget.`, `La categoría «${routeScope.label}» ya no existe en el presupuesto oficial.`)
    : "";
  const dashboardError = missingRouteCategory || error;

  if (error && !payload && !budgetRefreshing) return <div className="empty-state"><h2>{t(language, "Budget unavailable", "Presupuesto no disponible")}</h2><p role="alert">{error}</p><button className="secondary-button" onClick={() => { setError(""); setRefreshRevision((value) => value + 1); }}>{t(language, "Retry", "Reintentar")}</button><GoogleSheetsEditing language={language} onSynced={() => setRefreshRevision((value) => value + 1)} /></div>;
  if (!payload) return <div className="editor-loading budget-initial-loading" role="status"><BudgetSpinner />{t(language, "Loading budget…", "Cargando presupuesto…")}</div>;
  const sourceItems = payload.driveBudget?.items || {};
  const sourceUnavailable = payload.driveBudget?.sourceUnavailable === true;
  const plannedLines = payload.lines.filter((line) => !line.outsideObjective);
  const hasAmount = (line: BudgetLine, field: "objective" | "quote") =>
    sourceUnavailable ? line[field] !== 0 : sourceItems[line.id]?.[field] !== null;
  const objectiveLines = plannedLines.filter((line) => hasAmount(line, "objective"));
  const quoteLines = plannedLines.filter((line) => hasAmount(line, "quote"));
  const comparableLines = objectiveLines.filter((line) => hasAmount(line, "quote"));
  const coverage = (count: number) => {
    const partial = sourceUnavailable || count < plannedLines.length;
    return {
      partial,
      available: !partial || count > 0,
      detail: partial && plannedLines.length > 0
        ? t(language, `${count} of ${plannedLines.length} items`, `${count} de ${plannedLines.length} partidas`)
        : undefined,
    };
  };
  const objectiveCoverage = coverage(objectiveLines.length);
  const quoteCoverage = coverage(quoteLines.length);
  const excessCoverage = coverage(comparableLines.length);
  const excess = excessCoverage.partial ? comparableLines.reduce((sum, line) => sum + line.excess, 0) : payload.excess;
  // Compare spending and the objective over the same set of lines when coverage is partial.
  const coveredSpending = objectiveLines.reduce((sum, line) => sum + line.paid, 0);
  const remaining = objectiveCoverage.partial ? payload.objective - coveredSpending : payload.remaining;
  const percentUsed = objectiveCoverage.partial
    ? payload.objective > 0 ? coveredSpending / payload.objective * 100 : null
    : payload.percentUsed;
  const noData = t(language, "No data", "Sin dato");
  const spending = payload.spending ?? summarizeBudgetSpending(payload.lines);
  const spendingSummaries = spendingScope === "withinObjective" ? displayedSummaries : [
    ...translateSummaries(summarize(payload.lines, group, true)),
    ...(spending.unassigned > 0 ? [{
      label: t(language, "Unassigned payments", "Pagos sin partida"), scopeLabel: "unassigned-payments", noBudgetLine: true,
      spent: spending.unassigned, objective: 0, excess: 0, count: 0,
    }] : []),
  ];
  const openingBlocked = !payload.editingAllowed || savedBudgetOnly || openingEditor || googleBusy || Boolean(restoringVersion);
  const categoryOpening = (label: string) => openingEditor && openingScope?.key === group && (openingScope.all || openingScope.label === label);
  const selectedCategory = sheetScope?.key === group ? sheetScope.label : undefined;
  const showCategory = (label: string) => {
    if (!driveMode) {
      void openEditor({ key: group, label });
      return;
    }
    if (selectedCategory === label) linesHeadingRef.current?.focus();
    else onRouteScopeChange?.({ key: group, label });
  };
  const clearSheetFilters = () => {
    setQuery("");
    if (sheetScope) onRouteScopeChange?.(null);
    linesHeadingRef.current?.focus({ preventScroll: true });
  };
  const paymentDialog = paymentContext && canRegisterPayments && <ExpensesWorkspace key={`${paymentContext.budgetLineId}:${paymentContext.paymentId || "new"}`} mode={mode} language={language} projectId={projectId} isOwner canManageInventory={canManageInventory} paymentContext={paymentContext} onPaymentClose={() => setPaymentContext(null)} onPaymentSaved={async () => { setPaymentHistoryRevision((value) => value + 1); await refreshAfterPayment(); }} />;
  const selectedPaymentLine = selectedPayment && payload.lines.find((line) => line.id === selectedPayment.budgetLineId);
  const editSelectedPayment = selectedPayment && selectedPaymentLine && canRegisterPayments && !googleBusy ? (focusReceipts: boolean) => {
    setSelectedPayment(null);
    setPaymentContext({ budgetLineId: selectedPaymentLine.id, item: selectedPaymentLine.item, paymentId: selectedPayment.id, paymentsModelVersion: payload.paymentsModelVersion, focusReceipts });
  } : undefined;
  const paymentDetails = selectedPayment && mode === "real" && canViewPurchases && <ExpensePaymentDetails key={selectedPayment.id} payment={selectedPayment} language={language} paymentsModelVersion={payload.paymentsModelVersion} onClose={() => setSelectedPayment(null)}
    onEdit={editSelectedPayment ? () => editSelectedPayment(false) : undefined}
    onManageReceipts={editSelectedPayment ? () => editSelectedPayment(true) : undefined} />;
  const renderPaymentHistory = mode === "real" && canViewPurchases ? (lineId: string, item: string, showLabel = false) => {
    const line = payload.lines.find((candidate) => candidate.id === lineId);
    return line ? <BudgetLinePayments line={{ ...line, item }} language={language} currency={currency} paymentsModelVersion={payload.paymentsModelVersion} data={paymentHistoryData} onSelectPayment={setSelectedPayment} showLabel={showLabel} onRegisterPayment={canRegisterPayments && !googleBusy ? () => setPaymentContext({ budgetLineId: lineId, item, paymentsModelVersion: payload.paymentsModelVersion }) : undefined} /> : null;
  } : undefined;
  const paymentFeedback = paymentNotice && <div className="budget-payment-notice" role="status">{paymentNotice}{paymentRefreshFailed && <button type="button" className="secondary-button" onClick={() => void refreshAfterPayment()}>{t(language, "Refresh total", "Actualizar total")}</button>}</div>;
  const googleFeedback = googleNotice && <div className="budget-payment-notice" role={googleRefreshFailed ? "alert" : "status"}>{googleNotice}{googleRefreshFailed && <button type="button" className="secondary-button" disabled={googleBusy} onClick={() => void refreshAfterGoogle()}>{t(language, "Refresh budget", "Actualizar presupuesto")}</button>}</div>;
  const googleSyncWarning = payload.googleSyncError && <div className="warning-banner" role="alert"><strong>{t(language, "Showing the saved budget in read-only mode.", "Mostrando el presupuesto guardado en modo de solo lectura.")}</strong> {t(language, "Google changes are pending synchronization. Recorded payments remain included. Retry Google synchronization before editing the budget.", "Los cambios de Google están pendientes de sincronización. Se incluyen los pagos registrados. Reintenta la sincronización con Google antes de editar el presupuesto.")} <span>{payload.googleSyncError}</span></div>;
  if (editor && !driveMode) return <div className="budget-editor-page">
    <div className="budget-editor-bar">
      <button className="secondary-button" disabled={savingNow || submitting || googleBusy} onClick={() => void closeEditor()}>← {t(language, "Dashboard", "Panel")}</button>
      <span role="status" aria-live="polite">{(savingNow || submitting) && <BudgetSpinner />}{saveState || (editorScope?.all
        ? t(language, `All ${editorScope.key} sheets`, `Todas las hojas por ${editorScope.key === "chapter" ? "capítulo" : editorScope.key === "type" ? "tipo" : "subcategoría"}`)
        : t(language, `${mode === "demo" && editorScope ? demoCategory(editorScope.label || "Category", editorScope.key, language) : editorScope?.label || "Category"} · single category sheet`, `${mode === "demo" && editorScope ? demoCategory(editorScope.label || "Categoría", editorScope.key, language) : editorScope?.label || "Categoría"} · hoja única`))}</span>
      {projectId && <CopyWorkspaceLink language={language} destination={{ projectId, section: "budget", budgetScope: editorScope }} />}
      <a className="secondary-button link-button" onClick={() => trackUsageInteraction("workbook.download")} href={mode === "demo" ? `/demo/House_Planner_Demo_${language}.xlsx` : "/api/workbook/file"}>↓ XLSX</a>
      {mode === "real" && draftId && !submitted && <button className="secondary-button" disabled={googleBusy || savingNow || submitting} onClick={() => setGoogleOpen((value) => !value)}>Google Sheets</button>}
      {draftId && (submitted
        ? <span className="status-chip approved">✓ {isOwner ? t(language, "Published", "Publicado") : t(language, "Submitted", "Enviado")}</span>
        : <><button className="secondary-button" aria-busy={savingNow || (isOwner && submitting)} disabled={savingNow || submitting || googleBusy || googleLocked || savedBudgetOnly} onClick={() => void (isOwner ? submit() : saveNow())}>{savingNow || (isOwner && submitting) ? <><BudgetSpinner />{t(language, "Saving…", "Guardando…")}</> : t(language, "Save", "Guardar")}</button>{!isOwner && <button className="primary-button" aria-busy={submitting} disabled={savingNow || submitting || googleBusy || googleLocked || savedBudgetOnly} onClick={() => void submit()}>{submitting ? <><BudgetSpinner />{t(language, "Submitting…", "Enviando…")}</> : t(language, "Submit draft", "Enviar borrador")}</button>}</>)}
    </div>
    {paymentFeedback}
    {googleFeedback}
    {googleSyncWarning}
    {googleOpen && <GoogleSheetsEditing language={language} busy={savingNow || submitting} onWorkingChange={setGoogleBusy} onSynced={refreshAfterGoogle} />}
    {googleLocked && <p role="status">{t(language, "Editing in Google Sheets. Import changes before continuing here.", "Edición en Google Sheets. Trae los cambios antes de continuar aquí.")}</p>}
    {<BudgetTableEditor key={`${draftId}-${editorGeneration}`} ref={editorHandleRef} data={displayedEditor || editor} language={language} currency={currency} canEdit={canEdit} projectId={projectId} purchaseLines={canManageInventory ? payload.lines : []} paymentTotals={mode === "real" ? Object.fromEntries(payload.lines.map((line) => [line.id, line.paid])) : undefined} canCreatePurchases={canEdit && canViewPurchases && canManageInventory} onRegisterPayment={canRegisterPayments && !googleBusy ? (budgetLineId, item) => setPaymentContext({ budgetLineId, item, paymentsModelVersion: payload.paymentsModelVersion }) : undefined} renderPaymentHistory={renderPaymentHistory} quoteDefaultsAllowed={canEdit && !submitted && !googleBusy && !googleLocked && !savedBudgetOnly} demo={mode === "demo"} formatDemoValue={formatDemoValue} readOnly={!canEdit || submitted || googleBusy || googleLocked || savedBudgetOnly || savingNow || submitting} onSnapshot={(snapshot) => { if (mode === "demo") { void autosave(snapshot); return; } if (autosaveTimer.current) clearTimeout(autosaveTimer.current); autosaveTimer.current = setTimeout(() => void autosave(snapshot), 650); setSaveState(t(language, "Unsaved changes…", "Cambios sin guardar…")); }} />}
    {paymentDialog}
    {paymentDetails}
  </div>;

  return <div className="budget-dashboard">
    <div className="page-intro">
      <div><span className="overline">{t(language, `CONSOLIDATED PLAN + ACTUALS · ${currency}`, `PRESUPUESTO CONSOLIDADO · ${currency}`)}</span><h2>{t(language, "Budget dashboard", "Panel de presupuesto")}</h2><p>{driveMode ? t(language, "Review the plan from Google Sheets and the payments recorded in House Planner.", "Consultá el plan de Google Sheets y los pagos registrados en House Planner.") : canRegisterPayments ? t(language, "Set objectives and quotes here. Select View payments beside the paid amount to review payments and receipts or add another payment.", "Define objetivos y cotizaciones aquí. Junto al importe pagado, pulsa Ver pagos para consultar pagos y comprobantes o agregar otro pago.") : t(language, "Review objectives, quotes and accumulated payments for each item.", "Consulta objetivos, cotizaciones y pagos acumulados de cada partida.")}</p></div>
      <div className="budget-actions">
        {!driveMode && <button className="primary-button" aria-busy={openingEditor} disabled={openingBlocked} onClick={() => void openEditor({ key: group, all: true })}>{openingEditor ? <><BudgetSpinner />{t(language, "Opening…", "Abriendo…")}</> : canEdit ? t(language, "Edit budget", "Editar presupuesto") : t(language, "View budget", "Ver presupuesto")}</button>}
        <a className="secondary-button link-button" onClick={() => trackUsageInteraction("workbook.download")} href={mode === "demo" ? `/demo/House_Planner_Demo_${language}.xlsx` : "/api/workbook/file"}>↓ XLSX</a>
        {!driveMode && canEdit && mode === "real" && <button className="secondary-button" aria-busy={draftsLoading} disabled={draftsLoading || openingEditor || googleBusy} aria-expanded={draftsLoading || savedDrafts !== null} onClick={() => void openSavedDrafts()}>{draftsLoading ? <><BudgetSpinner />{t(language, "Loading drafts…", "Cargando borradores…")}</> : t(language, "Saved drafts", "Borradores guardados")}</button>}
        {isOwner && mode === "real" && <button className="secondary-button" aria-busy={versionsLoading} disabled={versionsLoading || openingEditor || googleBusy || Boolean(restoringVersion)} onClick={() => void openVersions()}>{versionsLoading ? <><BudgetSpinner />{t(language, "Loading history…", "Cargando historial…")}</> : t(language, "Version history", "Historial de versiones")}</button>}
        {canViewPurchases && projectId && <a className="secondary-button link-button" href={`${buildWorkspacePath({ projectId, section: "expenses", budgetScope: null })}?expenseTab=payments${mode === "demo" ? "&mode=demo" : ""}`}>{t(language, "View project expenses", "Ver gastos del proyecto")}</a>}
        {!driveMode && canReplace && <button className="secondary-button" disabled={openingEditor || googleBusy || Boolean(restoringVersion)} onClick={onReplace}>{t(language, "Upload offline XLSX", "Subir XLSX trabajado sin conexión")}</button>}
      </div>
    </div>
    {openingEditor && <div className="budget-action-status" role="status"><BudgetSpinner /><span>{saveState}</span></div>}
    {mode === "real" && canEdit && !driveMode && <GoogleSheetsEditing language={language} busy={openingEditor} onWorkingChange={setGoogleBusy} onSynced={refreshAfterGoogle} onConnectionUrl={setConnectionUrl} />}
    {mode === "real" && <DriveBudgetPanel key={projectId} projectId={projectId} language={language} currency={currency} view={payload.driveBudget} fileUrl={connectionUrl} canAnalyze={isOwner && canEdit} onChanged={refreshBudget} />}
    {googleSyncWarning}
    {paymentFeedback}
    {googleFeedback}
    {publishNotice && <div className="version-state published-notice" role="status">✓ {publishNotice}</div>}
    {dashboardError && <div className="form-error" role="alert">{dashboardError}</div>}
    {(draftsLoading || savedDrafts) && <section className="budget-version-panel"><h3>{t(language, "Saved drafts", "Borradores guardados")}</h3>{draftsLoading ? <div className="budget-refresh-status" role="status"><BudgetSpinner />{t(language, "Loading saved drafts…", "Cargando borradores guardados…")}</div> : savedDrafts?.length ? <div className="budget-actions">{savedDrafts.map((draft) => <button className="secondary-button" disabled={openingBlocked} key={draft.id} onClick={() => void openAssistantDraft(draft.id, false)}>{draft.scope?.label || t(language, "Budget", "Presupuesto")} · {draft.id.slice(0, 8)}{draft.googleFileId ? " · Google Sheets" : ""}</button>)}</div> : <p>{t(language, "No editable drafts.", "No hay borradores editables.")}</p>}</section>}
    {versionsOpen && <section className="budget-version-panel">
      <div className="section-heading"><div><span>{t(language, "OWNER CONTROLS", "CONTROLES DEL PROPIETARIO")}</span><h3>{t(language, "Workbook version history", "Historial de versiones del libro")}</h3></div><button className="secondary-button" onClick={() => setVersionsOpen(false)}>× {t(language, "Close", "Cerrar")}</button></div>
      <p>{t(language, `Current plan version ${payload.planVersion} · actuals revision ${payload.actualsRevision}`, `Versión actual del plan ${payload.planVersion} · revisión de gastos ${payload.actualsRevision}`)}</p>
      {versionsState && <div className="version-state" role="status">{(versionsLoading || restoringVersion) && <BudgetSpinner />}{versionsState}</div>}
      {!versionsState && versions.length === 0 && <div className="empty-state"><p>{t(language, "No prior workbook versions have been published yet.", "Todavía no se han publicado versiones anteriores del libro.")}</p></div>}
      <div className="budget-version-list">{versions.map((version) => {
        const current = version.planVersion === payload.planVersion && version.actualsRevision === payload.actualsRevision;
        return <article key={version.id}><span><b>{t(language, "Plan", "Plan")} {version.planVersion} · {t(language, "actuals", "gastos")} {version.actualsRevision}</b><small>{version.kind.replaceAll("_", " ")} · {version.createdBy || t(language, "Project owner", "Propietario del proyecto")}{version.createdAt ? ` · ${new Intl.DateTimeFormat(language === "es" ? "es-CR" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(version.createdAt))}` : ""}</small></span>{current ? <em>{t(language, "Current", "Actual")}</em> : <button className="secondary-button" disabled={Boolean(restoringVersion) || versionsLoading || openingEditor || googleBusy} onClick={() => void restoreVersion(version)}>{restoringVersion === version.id ? t(language, "Restoring…", "Restaurando…") : t(language, "Restore", "Restaurar")}</button>}</article>;
      })}</div>
    </section>}
    {payload.unsupported.length > 0 && <div className="warning-banner">{t(language, "Browser editing is disabled to protect unsupported Excel content: ", "La edición web está desactivada para proteger contenido de Excel no compatible: ")}{payload.unsupported.join(", ")}.</div>}
    {sourceUnavailable && <div className="warning-banner" role="status">{t(language,
      "The spreadsheet details are unavailable. The dashboard shows amounts available in the published budget.",
      "No se pudo cargar el detalle de la hoja. El panel muestra los importes disponibles del presupuesto publicado.")}</div>}
    <div className="budget-metrics">
      <Metric label={t(language, "Objective", "Objetivo")} value={objectiveCoverage.available ? money(payload.objective, language, currency) : noData} detail={objectiveCoverage.detail} />
      <Metric label={t(language, "Quote", "Cotización")} value={quoteCoverage.available ? money(quoteTotal, language, currency) : noData} detail={quoteCoverage.detail} />
      <Metric className={excess > 0 ? "danger" : "accent"} label={t(language, "Excess over objective", "Exceso sobre objetivo")} value={excessCoverage.available ? money(excess, language, currency) : noData} detail={excessCoverage.detail} />
      <div className="budget-spending-metric" role="group" aria-label={t(language, "Project spending", "Gasto del proyecto")}>
        <Metric label={t(language, "Total actual spending", "Gasto real total")} value={money(spending.total, language, currency)} />
        <Metric label={t(language, "Spending within the objective", "Gasto dentro del objetivo")} value={money(spending.withinObjective, language, currency)} />
      </div>
      <Metric className={objectiveCoverage.available && remaining < 0 ? "danger" : "accent"} label={t(language, "Remaining", "Restante")} value={objectiveCoverage.available ? money(remaining, language, currency) : noData} detail={objectiveCoverage.detail} />
      <Metric label={t(language, "Used", "Usado")} value={percentUsed === null || !objectiveCoverage.available ? noData : `${percentage(percentUsed, language)}%`} detail={objectiveCoverage.detail} />
    </div>
    <div className="budget-outside-objective"><span>{t(language, "Outside objective", "Fuera de objetivo")} · <b>{money(payload.outsideObjective?.[currency] || 0, language, currency)}</b>{Boolean(payload.outsideObjective?.[currency === "USD" ? "CRC" : "USD"]) && <> · <b>{money(payload.outsideObjective?.[currency === "USD" ? "CRC" : "USD"] || 0, language, currency === "USD" ? "CRC" : "USD")}</b></>}</span><small>{t(language, "Marked budget lines and additional purchases; separate from the budget objective.", "Partidas marcadas y compras adicionales; separadas del objetivo del presupuesto.")}{Boolean(payload.outsideObjective?.unpricedCount) && ` ${payload.outsideObjective?.unpricedCount} ${t(language, "without amount", "sin monto")}`}</small></div>
    {!objectiveCoverage.partial && <div className="budget-progress"><i style={{ width: `${Math.min(Math.max(payload.percentUsed, 0), 100)}%` }} /></div>}
    <section className="budget-chart-section">
      <div className="budget-chart-heading">
        <h3>{t(language, "Plan and actuals by category", "Presupuesto y gasto por categoría")}</h3>
        <div className="budget-chart-actions">
          <div className="segmented" role="group" aria-label={t(language, "Group budget by", "Agrupar presupuesto por")}>
            {(["chapter", "type", "subcategory"] as const).map((key) => <button key={key} disabled={openingEditor} aria-pressed={group === key} className={group === key ? "selected" : ""} onClick={() => {
              setGroup(key);
              if (sheetScope && sheetScope.key !== key) onRouteScopeChange?.(null);
            }}>{t(language, key === "chapter" ? "Chapter" : key === "type" ? "Type" : "Subcategory", key === "chapter" ? "Capítulo" : key === "type" ? "Tipo" : "Subcategoría")}</button>)}
          </div>
          {driveMode && <a className="secondary-button link-button" href="#budget-sheet-lines">{t(language, "Go to items", "Ir a las partidas")} <span aria-hidden="true">↓</span></a>}
        </div>
      </div>
      <div className="budget-chart-grid" key={group}>
        {objectiveCoverage.available && <DonutChart title={objectiveCoverage.partial ? t(language, "Partial planned budget", "Presupuesto planificado parcial") : t(language, "Planned budget", "Presupuesto planificado")} total={payload.objective} valueKey="objective" items={displayedSummaries} language={language} currency={currency} disabled={!driveMode && openingBlocked} isOpening={categoryOpening} selected={selectedCategory} onSelect={showCategory} />}
        <DonutChart title={t(language, "Spending by category", "Gasto por categoría")} total={spending[spendingScope]} valueKey="spent" items={spendingSummaries} language={language} currency={currency} disabled={!driveMode && openingBlocked} isOpening={categoryOpening} selected={selectedCategory} onSelect={showCategory}
          spendingOptions={{ amounts: spending, selected: spendingScope, onSelect: setSpendingScope }} />
      </div>
    </section>
    <section className={`budget-lines${driveMode ? " budget-sheet-lines" : ""}`} aria-labelledby="budget-sheet-lines">
      <div className="section-heading">
        <div>
          <h3 ref={linesHeadingRef} id="budget-sheet-lines" tabIndex={-1}>{t(language, "Spreadsheet items", "Partidas de la hoja")}</h3>
          <p className="budget-sheet-count" aria-live="polite">{filtered.length} {t(language, filtered.length === 1 ? "item" : "items", filtered.length === 1 ? "partida" : "partidas")}{sheetScope && <> · {sheetScope.label === "Unassigned" ? t(language, "Unassigned", "Sin asignar") : sheetScope.label}</>}</p>
        </div>
        <label className="budget-sheet-search">
          {t(language, "Search budget items", "Buscar partidas")}
          <input type="search" aria-label={t(language, "Search budget items", "Buscar partidas")} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t(language, "Name, chapter or supplier", "Nombre, capítulo o proveedor")} />
        </label>
      </div>
      {sheetScope && <button type="button" className="secondary-button budget-clear-filter" onClick={clearSheetFilters}>{t(language, "Show all items", "Ver todas las partidas")}</button>}
      {!filtered.length && <p className="budget-sheet-empty">{query || sheetScope ? t(language, "No items match these filters.", "No hay partidas que coincidan con los filtros.") : t(language, "There are no budget items yet.", "Todavía no hay partidas en el presupuesto.")}</p>}
      {driveMode && filtered.length > 0 ? <DriveBudgetTable
        lines={filtered}
        language={language}
        formatMoney={(amount) => money(amount, language, currency)}
        sources={payload.driveBudget}
        payments={canViewPurchases ? paymentHistoryData : null}
        paymentsModelVersion={payload.paymentsModelVersion}
        onSelectPayment={setSelectedPayment}
        onRegisterPayment={canRegisterPayments ? (line) => setPaymentContext({ budgetLineId: line.id, item: line.item, paymentsModelVersion: payload.paymentsModelVersion }) : undefined}
        loadProducts={canManageInventory ? () => setProductsRequested(true) : undefined}
        products={budgetProducts?.projectId === projectId ? budgetProducts : null}
      /> : <div className="budget-line-list">{filtered.map((line) => {
        const status = line.excess > 0 ? "over-objective" : "within";
        const displayed = mode === "demo" ? demoDisplayLine(line, language) : line;
        return <div className="budget-line-card" id={budgetLineAnchor(line.id)} tabIndex={-1} key={line.id}>
          <div className="budget-line-card-heading">
            <button disabled={openingBlocked} aria-busy={categoryOpening(line[group] || "Unassigned")} onClick={() => void openEditor({ key: group, label: line[group] || "Unassigned" })}><b>{displayed.item}</b><small>{displayed.chapter} · {displayed.type} · {displayed.subcategory}</small>{categoryOpening(line[group] || "Unassigned") ? <small className="budget-opening-label"><BudgetSpinner />{t(language, "Opening…", "Abriendo…")}</small> : <small className={status}>{line.outsideObjective ? t(language, "Outside objective", "Fuera de objetivo") : status === "within" ? t(language, "Within objective", "Dentro del objetivo") : `${t(language, "Excess", "Exceso")} ${money(line.excess, language, currency)}`}</small>}</button>
            {renderPaymentHistory?.(line.id, displayed.item, true) || <BudgetPaidAmount amount={line.paid} item={displayed.item} language={language} currency={currency} showLabel />}
          </div>
        </div>;
      })}</div>}
    </section>
    {paymentDialog}
    {paymentDetails}
  </div>;
}

function BudgetSpinner() {
  return <span className="budget-spinner" aria-hidden="true" />;
}

function DonutChart({ title, total, items, valueKey, language, currency = "CRC", disabled, isOpening, selected, onSelect, spendingOptions }: {
  title: string; total: number; items: Summary[]; valueKey: "objective" | "spent"; language: Language; currency?: Currency;
  disabled: boolean; isOpening: (label: string) => boolean; selected?: string; onSelect: (label: string) => void;
  spendingOptions?: { amounts: BudgetSpending; selected: SpendingScope; onSelect: (scope: SpendingScope) => void };
}) {
  const [expanded, setExpanded] = useState(false);
  const ranked = items.map((item, index) => ({ item, color: CHART_COLORS[index % CHART_COLORS.length] }))
    .filter(({ item }) => item[valueKey] > 0)
    .sort((a, b) => b.item[valueKey] - a.item[valueKey]);
  const chartTotal = ranked.reduce((sum, { item }) => sum + item[valueKey], 0);
  const share = (item: Summary) => `${percentage(item[valueKey] / chartTotal * 100, language)}%`;
  const percentageContext = valueKey === "objective" ? t(language, "of planned total", "del total planificado")
    : spendingOptions?.selected === "withinObjective" ? t(language, "of spending within the objective", "del gasto dentro del objetivo")
    : t(language, "of total spending", "del gasto total");
  const previewSize = 4;
  const preview = expanded ? ranked : ranked.slice(0, previewSize);

  return <article className="budget-chart-card" aria-label={title}>
    <header>
      <div>{spendingOptions ? <div className="budget-spending-options" role="group" aria-label={title}>
        {([
          ["total", t(language, "Total actual spending", "Gasto real total")],
          ["withinObjective", t(language, "Spending within the objective", "Gasto dentro del objetivo")],
        ] as const).map(([scope, label]) => <button key={scope} type="button" aria-pressed={spendingOptions.selected === scope} onClick={() => spendingOptions.onSelect(scope)}>
          <span>{label}</span><strong>{money(spendingOptions.amounts[scope], language, currency)}</strong>
        </button>)}
      </div> : <><span>{title}</span><strong>{money(total, language, currency)}</strong></>}
        {ranked.length > 0 && <small>{ranked.length} {t(language, ranked.length === 1 ? "category" : "categories", ranked.length === 1 ? "categoría" : "categorías")}</small>}
      </div>
      {chartTotal > 0 && <svg className="donut-chart" viewBox="0 0 140 140" role="group" aria-label={t(language, "Category breakdown", "Distribución por categoría")}>
        <circle className="donut-track" cx="70" cy="70" r="54" />
        {ranked.map(({ item, color }, index) => {
          const fraction = item[valueKey] / chartTotal;
          const start = ranked.slice(0, index).reduce((sum, previous) => sum + previous.item[valueKey] / chartTotal, 0);
          const segment = fraction - Math.min(fraction / 4, .006);
          const label = item.scopeLabel || item.label;
          const interactive = !disabled && !item.noBudgetLine;
          return <circle key={label} className="donut-segment" cx="70" cy="70" r="54" pathLength="1" stroke={color} strokeDasharray={`${segment} ${1 - segment}`} strokeDashoffset={-start}
            tabIndex={interactive ? 0 : -1} role={item.noBudgetLine ? "img" : "button"} aria-disabled={item.noBudgetLine ? undefined : disabled} aria-busy={interactive && isOpening(label)} aria-label={`${item.label}: ${money(item[valueKey], language, currency)}`}
            onClick={interactive ? () => onSelect(label) : undefined} onKeyDown={interactive ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect(label);
              }
            } : undefined}><title>{item.label} · {money(item[valueKey], language, currency)} · {share(item)} {percentageContext}</title></circle>;
        })}
      </svg>}
    </header>
    {chartTotal > 0 ? <>
      <div className="chart-legend">
        {preview.map(({ item, color }) => {
          const label = item.scopeLabel || item.label;
          const opening = isOpening(label);
          return <button type="button" key={label} disabled={disabled || item.noBudgetLine} aria-current={selected === label || undefined} aria-busy={opening} onClick={() => onSelect(label)}>
            <i style={{ background: color }} aria-hidden="true" />
            <span className="chart-category-name">{item.label}{opening && <small className="budget-opening-label"><BudgetSpinner />{t(language, "Opening…", "Abriendo…")}</small>}</span>
            <span className="chart-category-value"><b>{money(item[valueKey], language, currency)}</b><small>{share(item)} {percentageContext}</small></span>
            {!disabled && !item.noBudgetLine && <em aria-hidden="true">›</em>}
          </button>;
        })}
      </div>
      {ranked.length > previewSize && <button type="button" className="budget-chart-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? t(language, "Show fewer categories", "Ver menos categorías") : t(language, `Show all ${ranked.length} categories`, `Ver las ${ranked.length} categorías`)}
      </button>}
    </> : <p className="chart-empty">{valueKey === "spent" ? t(language, "No actual spending recorded yet.", "Todavía no hay gastos registrados.") : t(language, "No planned amounts recorded yet.", "Todavía no hay montos planificados.")}</p>}
  </article>;
}

function Metric({ label, value, detail, className = "" }: { label: string; value: string; detail?: string; className?: string }) {
  return <div className={className}><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</div>;
}
