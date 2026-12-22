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
type Allocation = { budgetLineId: string; amount: number; details: string[] };
const cents = (n: number) => Math.round(n * 100);
const money = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 1e12 && cents(n) / 100 === n;
const normalize = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const invalid = (): never => { throw new RunConflict("invoice_check_budget_row_and_numeric_spending"); };

const invoiceDetail = (reference: string, description: string, currency: string, amount: number) =>
  "↳ Factura · " + reference + " · " + description + " · " + currency + " " + amount.toFixed(2);

// Only handle an unambiguous regrouping here. Corrections to the invoice, its
// amounts or its classification still need the normal review flow.
export function consolidatedLineName(answer: string, language: "es" | "en") {
  const text = answer.normalize("NFC").replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "")
    .replace(/^(?:por favor|porfa|please)[, ]+/i, "")
    .replace(/[,; ]+(?:(?:la |esa )?partida (?:est[aá] bien|es correcta|est[aá] correcta)|sin cambiar la partida|(?:a[uú]n |siempre )?(?:dentro de|en) (?:esa|la misma|esta) partida|keep the same budget item|por favor|please)$/i, "");
  const request = text.replace(/^(?:me gustar[ií]a que|quiero que|pod[eé]s|puedes|please|can you) /i, "");
  const passive = /^(?:todas )?las l[ií]neas (?:sean |queden )?(?:consolidadas|agrupadas|unidas) en /i;
  const imperative = /^(?:consolid[aá]r?|agrup[aá]r?|un[ií]r?|junt[aá]r?|resum[ií])(?:las|lo| (?:todas las l[ií]neas|las l[ií]neas|todos los detalles|todo|todas))? en /i;
  const direct = /^(?:quiero|necesito|dej[aá](?:lo|las)?|pon[eé](?:lo|las)?|I want) (?:todo en )?/i;
  const english = /^(?:consolidate|combine|merge|group) (?:all (?:the )?lines|everything|the lines|them) (?:in|into) /i;
  const verb = [passive, imperative, english, direct].find(pattern => pattern.test(request));
  if (!verb) return null;
  const target = request.replace(verb, "");
  const single = /^(?:una (?:[uú]nica|sola)(?: l[ií]nea)?|una l[ií]nea|(?:one|a single) line)(?=$|[, :])/i;
  if (!single.test(target)) return null;
  const tail = target.replace(single, "").trim();
  if (!tail) return language === "es" ? "Gastos Varios" : "Miscellaneous expenses";
  const match = /^(?:,? *(?:llamad[ao]|con (?:el )?nombre(?: de)?|que se llame|de|called|named|under) *:? +|: *)["“«']?([^,;.!?"”»']{1,100})["”»']?$/i.exec(tail);
  const name = match?.[1].trim();
  if (!name || /(?:\d|[=₡$]|\b(?:y|and|pero|partida|total|pago|pagad[ao]|monto|instead|payment)\b)/i.test(name)) return null;
  return /^gastos varios$/i.test(name) ? "Gastos Varios" : name;
}

export function consolidateReview(review: InvoiceReview, name: string, fields: Record<string, unknown>): InvoiceReview {
  if (review.changes.length !== 1) throw new RunConflict("invoice_choose_parent");
  const [part] = review.changes;
  if (!money(part.amount) || part.amount !== fields.amount || !part.details.length ||
      cents(part.before) + cents(part.amount) !== cents(part.after)) throw new RunConflict("invoice_review_required");
  const detail = invoiceDetail(String(fields.reference), name, String(fields.currency), part.amount);
  return { ...review, changes: [{ ...part, details: [detail] }] };
}

export function invoiceAllocations(raw: unknown, amount: unknown, reference: string, currency: string, language: "es" | "en"): Allocation[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 100 || !money(amount) || amount === 0)
    throw new RunConflict("invoice_invalid_total");
  const entries = new Map<string, Allocation>();
  let total = 0;
  for (const entry of raw) {
    if (!agentId(entry?.budgetLineId) || !money(entry.amount) || !entry.amount ||
        (entry.description != null && typeof entry.description !== "string") ||
        (entry.detailKind !== undefined && !["specific", "miscellaneous"].includes(entry.detailKind)))
      throw new RunConflict("invoice_invalid_allocation");
    const product = (entry.description ?? "").trim().replace(/\s+/g, " ");
    const fallback = language === "es" ? "Varios" : "Miscellaneous";
    const generic = /^(?:varios|otros?|misceláneos|miscellaneous|other|unknown|sin detalle|sin descripción|n\/a|desconocido)$/i;
    const description = !product || generic.test(product) ? fallback
      : entry.detailKind === "miscellaneous" ? fallback + " · " + product : product;
    if (product.length > 240)
      throw new RunConflict("invoice_invalid_allocation");
    const group = entries.get(entry.budgetLineId) || { budgetLineId: entry.budgetLineId, amount: 0, details: [] as string[] };
    group.details.push(invoiceDetail(reference, description, currency, entry.amount));
    total += cents(entry.amount);
    group.amount = (cents(group.amount) + cents(entry.amount)) / 100;
    entries.set(entry.budgetLineId, group);
  }
  if (entries.size > 25 || total !== cents(amount)) throw new RunConflict("invoice_allocations_must_equal_total");
  return [...entries.values()];
}

function sourceRow(item: DriveBudgetItem) {
  const source = item?.sources[0];
  const row = Number(/^[A-Z]+(\d+)/.exec(source?.range || "")?.[1]);
  if (!source?.tab || !row || row > 5000) return invalid();
  return { tab: source.tab, row };
}

export function invoiceChanges(grid: Grid, items: Record<string, DriveBudgetItem>, parts: Allocation[], currency: string): InvoiceChange[] {
  const used = new Set<string>();
  return parts.map(({ budgetLineId, amount, details }) => {
    const item = items[budgetLineId];
    const { tab } = sourceRow(item);
    const sheet = grid.sheets.find((s) => s.properties.title === tab);
    if (!sheet || sheet.properties.hidden) return invalid();
    const rows = sheet.data[0]?.rowData || [];
    const strings = (cells: Cell[]) => cells.map(c => normalize(c.userEnteredValue?.stringValue || ""));
    const spent = "gasto (" + currency.toLowerCase() + ")";
    const table = rows.map(r => strings(r.values || []));
    const headers = table
      .filter(labels => ["partida", "fuera de objetivo", spent].every(label => labels.includes(label)));
    if (headers.length !== 1) return invalid();
    const labels = headers[0];
    const index = (label: string) => {
      if (labels.indexOf(label) !== labels.lastIndexOf(label)) return invalid();
      return labels.indexOf(label);
    };
    const nameColumn = index("partida");
    const matches = table.flatMap((text, i) => {
      if (i <= table.indexOf(labels)) return [];
      const chapter = text[index("capítulo")] || "";
      return text[nameColumn] === normalize(item.name) && chapter === normalize(item.chapter) &&
        (item.outsideObjective ? ["sí", "si", "yes"] : ["no"]).includes(text[index("fuera de objetivo")]) ? [i + 1] : [];
    });
    if (matches.length !== 1) return invalid();
    const row = matches[0];
    if (row + parts.reduce((count, part) => count + part.details.length, 0) > 5000) return invalid();
    if (used.has(tab + "!" + row)) return invalid();
    used.add(tab + "!" + row);
    const cells = rows[row - 1]?.values || [];
    const column = index(spent);
    const cell = cells[column];
    const before = cell?.userEnteredValue || cell?.effectiveValue ? cell.userEnteredValue?.numberValue : 0;
    if (!money(before)) return invalid();
    const after = (cents(before) + cents(amount)) / 100;
    if (!money(after)) return invalid();
    const letter = column < 26 ? String.fromCharCode(65 + column) : "A" + String.fromCharCode(65 + column - 26);
    return { budgetLineId, label: [item.chapter, item.name].filter(Boolean).join(" · "), tab, sheetId: sheet.properties.sheetId,
      row, column, nameColumn, details, address: letter + row, before, amount, after };
  });
}

const url = (fileId: string) => "https://sheets.googleapis.com/v4/spreadsheets/" + fileId;
export type PriorSpending = {
  fileId: string;
  changes: Pick<InvoiceChange, "budgetLineId" | "sheetId" | "before" | "label">[];
};

export async function readInvoiceSheet(client: OAuth2Client, fileId: string, items: Record<string, DriveBudgetItem>, parts: Allocation[], currency: string, previous?: PriorSpending & { operationId: string; reference: string }) {
  const tabs = new Set(parts.map(part => sourceRow(items[part.budgetLineId]).tab));
  for (const change of previous?.changes || []) tabs.add(sourceRow(items[change.budgetLineId]).tab);
  const params = new URLSearchParams({
    fields: "developerMetadata(metadataId,metadataKey,metadataValue),sheets(properties(title,sheetId,hidden),data(rowData(values(userEnteredValue,effectiveValue))))",
  });
  for (const tab of tabs) params.append("ranges", "'" + tab.replaceAll("'", "''") + "'!A1:AZ5000");
  const start = await googleFileState(client, fileId);
  const { data } = await client.request<Grid>({ url: url(fileId) + "?" + params, timeout: 20000 });
  const { version, canEdit } = await googleFileState(client, fileId);
  if (!version || start.version !== version) throw new SourceChanged("sheet_changed");
  // A deleted receipt is not evidence that its expense was removed. Check the
  // original parents too, even if the new classification chose different ones.
  if (previous) {
    const prefix = normalize("↳ Factura · " + previous.reference + " ·");
    const found = data.developerMetadata?.some(m => m.metadataKey === "hpInvoice" && m.metadataValue === previous.operationId)
      || data.sheets.some(sheet => sheet.data.some(block => block.rowData?.some(row => row.values?.some(cell =>
        normalize(cell.userEnteredValue?.stringValue || "").startsWith(prefix)))));
    if (found) throw new SourceChanged("invoice_prior_expense");
    const oldRows = invoiceChanges(data, items, previous.changes.map(c => ({ budgetLineId: c.budgetLineId, amount: 0, details: [] })), currency);
    if (!oldRows.length || oldRows.some((row, index) => {
      const old = previous.changes[index];
      return old.sheetId !== row.sheetId || old.before !== row.before || old.label !== row.label;
    })) throw new SourceChanged("invoice_prior_spending_changed");
  }
  const changes = invoiceChanges(data, items, parts, currency);
  const detailsVerified = changes.every(part => {
    const rows = data.sheets.find(s => s.properties.sheetId === part.sheetId)!.data[0].rowData || [];
    return part.details.every((text, i) => rows[part.row + i]?.values?.[part.nameColumn]?.userEnteredValue?.stringValue === text);
  });
  return { version, canEdit: start.canEdit && canEdit, changes, detailsVerified, markers: data.developerMetadata || [] };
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
      // Write amounts first, then insert children bottom-up to preserve parent coordinates.
      ...[...review.changes].sort((a, b) => b.row - a.row).flatMap(({ sheetId, row, nameColumn, details }) => [
        { insertDimension: { range: { sheetId, dimension: "ROWS", startIndex: row, endIndex: row + details.length }, inheritFromBefore: true } },
        { updateCells: { start: { sheetId, rowIndex: row, columnIndex: nameColumn },
          rows: details.map(stringValue => ({ values: [{ userEnteredValue: { stringValue },
            userEnteredFormat: { wrapStrategy: "WRAP", textFormat: { italic: true, bold: false } } }] })),
          fields: "userEnteredValue,userEnteredFormat.wrapStrategy,userEnteredFormat.textFormat.italic,userEnteredFormat.textFormat.bold" } },
        { autoResizeDimensions: { dimensions: { sheetId, dimension: "ROWS", startIndex: row, endIndex: row + details.length } } },
      ]),
    ] },
  });
}
