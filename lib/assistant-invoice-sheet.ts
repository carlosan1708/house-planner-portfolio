import { createHash } from "node:crypto";
import type { OAuth2Client } from "google-auth-library";
import type { DriveBudgetItem } from "./drive-budget";
import type { InvoiceChange, InvoiceReview } from "./assistant-run-types";
import { agentId, RunConflict, SourceChanged } from "./assistant-run-store";
import { googleFileState } from "./google-sheets";

type Value = { stringValue?: string; numberValue?: number; boolValue?: boolean; formulaValue?: string };
type Cell = { userEnteredValue?: Value; effectiveValue?: Value };
type Sheet = {
  properties: { title: string; sheetId: number; hidden?: boolean };
  data: { rowData?: { values?: Cell[] }[] }[];
};
type Grid = {
  sheets: Sheet[];
  developerMetadata?: { metadataId: number; metadataKey: string; metadataValue: string }[];
};
type Allocation = { budgetLineId: string; amount: number };
const cents = (n: number) => Math.round(n * 100);
const money = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 1e12 && cents(n) / 100 === n;
const normalize = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const invalid = (): never => { throw new RunConflict("invoice_check_budget_row_and_numeric_spending"); };

export function invoiceAllocations(raw: unknown, amount: unknown): Allocation[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 25 || !money(amount) || amount === 0)
    throw new RunConflict("invoice_invalid_total");
  const ids = new Set<string>();
  const entries = raw.map((entry) => {
    if (!agentId(entry?.budgetLineId) || ids.has(entry.budgetLineId) || !money(entry.amount) || !entry.amount)
      throw new RunConflict("invoice_invalid_allocation");
    ids.add(entry.budgetLineId);
    return { budgetLineId: entry.budgetLineId as string, amount: entry.amount as number };
  });
  if (entries.reduce((n, part) => n + cents(part.amount), 0) !== cents(amount))
    throw new RunConflict("invoice_allocations_must_equal_total");
  return entries;
}

function sourceRow(item: DriveBudgetItem) {
  const source = item?.sources[0];
  const row = Number(/^[A-Z]+(\d+)/.exec(source?.range || "")?.[1]);
  if (!source?.tab || !row || row > 5000) return invalid();
  return { tab: source.tab, row };
}

export function invoiceChanges(grid: Grid, items: Record<string, DriveBudgetItem>, parts: Allocation[], currency: string): InvoiceChange[] {
  const used = new Set<string>();
  return parts.map(({ budgetLineId, amount }) => {
    const item = items[budgetLineId];
    const { tab, row } = sourceRow(item);
    const sheet = grid.sheets.find((s) => s.properties.title === tab);
    if (!sheet || sheet.properties.hidden || used.has(tab + "!" + row)) return invalid();
    used.add(tab + "!" + row);
    const rows = sheet.data[0]?.rowData || [];
    const strings = (cells: Cell[]) => cells.map(c => normalize(c.userEnteredValue?.stringValue || ""));
    const spent = "gasto (" + currency.toLowerCase() + ")";
    const headers = rows.slice(0, row - 1).map(r => strings(r.values || []))
      .filter(labels => ["partida", "fuera de objetivo", spent].every(label => labels.includes(label)));
    if (headers.length !== 1) return invalid();
    const labels = headers[0];
    const index = (label: string) => {
      if (labels.indexOf(label) !== labels.lastIndexOf(label)) return invalid();
      return labels.indexOf(label);
    };
    const cells = rows[row - 1]?.values || [];
    const text = strings(cells);
    const chapter = text[index("capítulo")];
    if (text[index("partida")] !== normalize(item.name) ||
        (chapter || item.chapter) && normalize(item.chapter) !== chapter ||
        !(item.outsideObjective ? ["sí", "si", "yes"] : ["no"]).includes(text[index("fuera de objetivo")])) return invalid();
    const column = index(spent);
    const cell = cells[column];
    const before = cell?.userEnteredValue || cell?.effectiveValue ? cell.userEnteredValue?.numberValue : 0;
    if (!money(before)) return invalid();
    const after = (cents(before) + cents(amount)) / 100;
    if (!money(after)) return invalid();
    const letter = column < 26 ? String.fromCharCode(65 + column) : "A" + String.fromCharCode(65 + column - 26);
    return { budgetLineId, label: [item.chapter, item.name].filter(Boolean).join(" · "), tab, sheetId: sheet.properties.sheetId,
      row, column, address: letter + row, before, amount, after };
  });
}

const url = (fileId: string) => "https://sheets.googleapis.com/v4/spreadsheets/" + fileId;
export async function readInvoiceSheet(client: OAuth2Client, fileId: string, items: Record<string, DriveBudgetItem>, parts: Allocation[], currency: string) {
  const tabs = new Map<string, number>();
  for (const part of parts) {
    const { tab, row } = sourceRow(items[part.budgetLineId]);
    tabs.set(tab, Math.max(tabs.get(tab) || 0, row));
  }
  const params = new URLSearchParams({
    fields: "developerMetadata(metadataId,metadataKey,metadataValue),sheets(properties(title,sheetId,hidden),data(rowData(values(userEnteredValue,effectiveValue))))",
  });
  for (const [tab, row] of tabs) params.append("ranges", "'" + tab.replaceAll("'", "''") + "'!A1:AZ" + row);
  const start = await googleFileState(client, fileId);
  const { data } = await client.request<Grid>({ url: url(fileId) + "?" + params, timeout: 20000 });
  const { version } = await googleFileState(client, fileId);
  if (!version || start.version !== version) throw new SourceChanged("sheet_changed");
  return { version, changes: invoiceChanges(data, items, parts, currency), markers: data.developerMetadata || [] };
}

// Reuse a single positive Sheets metadata ID for all attempts against this revision.
// Creating it in the same atomic batch prevents two app writes based on the same version.
export function invoiceMarker(review: InvoiceReview, operationId: string) {
  const id = createHash("sha256").update(review.fileId + ":" + review.version).digest().readUInt32BE(0);
  return { metadataId: (id % 2147483646) + 1, metadataKey: "hpInvoice", metadataValue: operationId };
}

export async function writeInvoiceSheet(client: OAuth2Client, review: InvoiceReview, operationId: string) {
  const marker = invoiceMarker(review, operationId);
  await client.request({ url: url(review.fileId) + ":batchUpdate", method: "POST", retry: false, timeout: 25000,
    data: { requests: [
      { createDeveloperMetadata: { developerMetadata: { ...marker, location: { spreadsheet: true }, visibility: "PROJECT" } } },
      ...review.changes.map(({ sheetId, row, column, after }) => ({
        updateCells: { start: { sheetId, rowIndex: row - 1, columnIndex: column },
          rows: [{ values: [{ userEnteredValue: { numberValue: after } }] }], fields: "userEnteredValue" },
      })),
    ] },
  });
}
