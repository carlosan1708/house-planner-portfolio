import type ExcelJS from "exceljs";
import type { ProjectCurrency } from "./currency";
import { BUDGET_COLUMNS, BUDGET_SHEET, createStarterWorkbook, type BudgetLine } from "./workbook";

export type DriveBudgetSource = { tab: string; range: string; text: string };
export type DriveBudgetItem = {
  name: string; chapter: string; type: string; subcategory: string; supplier: string; status: string;
  outsideObjective: boolean; objective: number | null; quote: number | null;
  summary: string; sources: DriveBudgetSource[];
};
export type DriveBudgetAnalysis = { fileId: string; version: string; analyzedAt: string; items: Record<string, DriveBudgetItem> };
export type DriveBudgetReview = {
  id: string; analyzedAt: string;
  items: Array<{ index: number; name: string; primary: DriveBudgetSource; previousId: string | null; outsideObjective: boolean; objective: number | null; quote: number | null }>;
  previous: Array<{ id: string; name: string; chapter: string; row: number; payments: number; products: number; purchases: number; historicalPaid: number }>;
};

type SourceCell = { address: string; value: string | number | boolean };
type SourceRow = { key: string; tab: string; cells: SourceCell[] };
const limit = 250;
const clean = (value: unknown, length = 250) => typeof value === "string" ? value.trim().slice(0, length) : "";

export function readDriveBudgetSource(workbook: ExcelJS.Workbook) {
  const rows: SourceRow[] = [];
  for (const sheet of workbook.worksheets) {
    if (sheet.state !== "visible" || sheet.name.startsWith("_HousePlanner") || /^(?:pagos|resumen de pagos|payment history|payments|payment summary)$/i.test(sheet.name)) continue;
    sheet.eachRow((row) => {
      const cells: SourceCell[] = [];
      row.eachCell((cell) => {
        if (cell.isMerged && cell.master.address !== cell.address) return;
        const value = cell.formula ? cell.result : cell.value;
        if (value && typeof value === "object" && "error" in value) return;
        const scalar = typeof value === "number" || typeof value === "boolean" ? value : clean(cell.text, 1000);
        if (scalar !== "") cells.push({ address: cell.address, value: scalar });
      });
      if (cells.length) rows.push({ key: `${sheet.id}:${row.number}`, tab: sheet.name, cells });
      if (rows.length > 3500) throw new Error("La hoja supera las 3500 filas con datos que se pueden analizar por solicitud.");
    });
  }
  const input = JSON.stringify(rows.map(({ key, tab, cells }) => ({
    key, tab, cells: Object.fromEntries(cells.map(({ address, value }) => [`${key}:${address}`, value])),
  })));
  if (input.length > 240_000) throw new Error("La hoja tiene demasiado contenido para analizarla completa en una solicitud.");
  return { rows, input };
}

export function validateDriveBudgetInterpretation(raw: unknown, rows: SourceRow[], currency: ProjectCurrency): DriveBudgetItem[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > limit) throw new Error(`El análisis debe identificar entre 1 y ${limit} partidas.`);
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const byRef = new Map<string, { row: SourceRow; ref: string; value: SourceCell["value"] }>();
  const byAddress = new Map<string, string>();
  for (const row of rows) {
    for (const { address, value } of row.cells) {
      const ref = `${row.key}:${address}`;
      byRef.set(ref, { row, ref, value });
      byAddress.set(`${row.tab}!${address}`, ref);
    }
  }
  const rowKeys = new Set<string>();
  const amountCells = new Set<string>();
  const flagCells = new Set<string>();
  const rowSource = (row: SourceRow): DriveBudgetSource => ({
    tab: row.tab, range: row.cells.length === 1 ? row.cells[0].address : `${row.cells[0].address}:${row.cells.at(-1)!.address}`,
    text: row.cells.map(({ address, value }) => `${address} ${String(value)}`).join(" · ").slice(0, 1800),
  });
  const cell = (reference: unknown) => {
    if (typeof reference !== "string") return;
    const ref = reference.trim();
    const exact = byRef.get(ref);
    if (exact) return exact;
    const coordinate = /^(?:'((?:[^']|'')+)'|([^!]+))!\$?([A-Z]+)\$?([1-9]\d*)$/i.exec(ref);
    if (!coordinate) return;
    const [, quotedTab, tab, column, row] = coordinate;
    const key = byAddress.get(`${quotedTab?.replaceAll("''", "'") ?? tab}!${column.toUpperCase()}${row}`);
    return key ? byRef.get(key) : undefined;
  };
  const amount = (reference: unknown) => {
    if (!reference) return null;
    const cited = cell(reference);
    if (!cited || typeof cited.value !== "number" || !Number.isFinite(cited.value) || cited.value < 0 || cited.value > 1_000_000_000_000) throw new Error("Una referencia de importe no contiene un número válido. Revisá las celdas del presupuesto.");
    if (amountCells.has(cited.ref)) throw new Error("Un mismo importe se asignó varias veces. Revisá los subtotales y las partidas en la hoja.");
    amountCells.add(cited.ref);
    return { row: cited.row, value: Math.round(cited.value * 100) / 100 };
  };
  return raw.map((entry: unknown) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("La IA devolvió una partida incompleta.");
    const item = entry as Record<string, unknown>;
    const nameCell = cell(item.nameCell);
    const name = clean(nameCell?.value);
    if (!nameCell || !name) throw new Error("El análisis no pudo ubicar la celda del nombre de una partida.");
    const source = nameCell.row;
    if (/^(?:sub\s*total|total(?:es)?)(?:\b|\s|$)/i.test(name)) throw new Error("El análisis incluyó subtotales o totales como partidas.");
    if (rowKeys.has(source.key)) throw new Error(`El análisis citó más de una vez la fila de ${name} en ${source.tab}.`);
    rowKeys.add(source.key);
    const flagCell = cell(item.outsideCell);
    const flag = flagCell?.value;
    const normalized = typeof flag === "string" ? flag.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase() : flag;
    const yes = ["si", "yes", "1", true, 1].includes(normalized ?? "");
    const no = ["no", "0", false, 0].includes(normalized ?? "");
    if (!flagCell || (!yes && !no) || flagCells.has(flagCell.ref)) throw new Error(`Indicá Sí o No en «Fuera de objetivo» para ${name}.`);
    flagCells.add(flagCell.ref);
    if ((item.objectiveCell || item.quoteCell) && item.currency !== currency) throw new Error(`Los importes de ${name} deben estar en la moneda del proyecto (${currency}).`);
    const objective = amount(item.objectiveCell);
    const quote = amount(item.quoteCell);
    const related = new Set([source.key, ...(Array.isArray(item.relatedRows) ? item.relatedRows.slice(0, 20) : [])]);
    related.add(flagCell.row.key);
    if (objective) related.add(objective.row.key);
    if (quote) related.add(quote.row.key);
    return {
      name, outsideObjective: yes, objective: objective?.value ?? null, quote: quote?.value ?? null,
      chapter: clean(item.chapter, 120), type: clean(item.type, 120), subcategory: clean(item.subcategory, 120), supplier: clean(item.supplier),
      status: clean(item.status, 30), summary: clean(item.summary, 600),
      sources: [...related].map((key) => {
        const row = typeof key === "string" ? byKey.get(key) : undefined;
        if (!row) throw new Error("Una fila de origen no existe en la revisión analizada.");
        return rowSource(row);
      }),
    };
  });
}

const identity = (name: string) => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("es");

export function proposeDriveBudgetMatches(items: DriveBudgetItem[], previous: BudgetLine[]) {
  return items.map((item) => {
    const name = identity(item.name);
    const candidates = previous.filter((line) => identity(line.item) === name);
    return candidates.length === 1 && items.filter((candidate) => identity(candidate.name) === name).length === 1 ? candidates[0].id : null;
  });
}

export function reconcileDriveBudget(review: DriveBudgetReview, choices: unknown) {
  if (!Array.isArray(choices) || choices.length !== review.items.length) throw new Error("Revisá los vínculos de las partidas antes de aplicar.");
  const available = new Set(review.previous.map(({ id }) => id));
  const claimed = new Set<string>();
  return choices.map((choice: unknown) => {
    if (choice === null) return null;
    if (typeof choice !== "string" || !available.has(choice) || claimed.has(choice)) throw new Error("Cada partida anterior puede conservarse en una sola fila nueva.");
    claimed.add(choice);
    return choice;
  });
}

export function projectDriveBudgetWorkbook(items: Array<DriveBudgetItem & { id: string; paid: number }>, currency: ProjectCurrency) {
  const workbook = createStarterWorkbook(currency);
  const sheet = workbook.getWorksheet(BUDGET_SHEET)!;
  sheet.spliceRows(4, 2);
  for (const [index, item] of items.entries()) {
    const row = sheet.getRow(index + 4);
    for (const [column, value] of [
      [BUDGET_COLUMNS.chapter, item.chapter && !/^total/i.test(item.chapter) ? item.chapter : "General"], [BUDGET_COLUMNS.item, item.name],
      [BUDGET_COLUMNS.type, item.type], [BUDGET_COLUMNS.subcategory, item.subcategory], [BUDGET_COLUMNS.status, item.status], [BUDGET_COLUMNS.supplier, item.supplier],
      [BUDGET_COLUMNS.objective, item.objective], [BUDGET_COLUMNS.quote, item.quote], [BUDGET_COLUMNS.paid, item.paid], [BUDGET_COLUMNS.outsideObjective, Number(item.outsideObjective)], [26, `new:${item.id}`],
    ] as const) row.getCell(column).value = value;
  }
  sheet.getCell(items.length + 4, 1).value = "TOTAL";
  return workbook;
}
