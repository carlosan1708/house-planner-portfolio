import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { readStructuredDriveBudget, driveBudgetReviewSnapshot, projectDriveBudgetWorkbook, proposeDriveBudgetMatches, readDriveBudgetSource, reconcileDriveBudget, validateDriveBudgetInterpretation, type DriveBudgetReview } from "@/lib/drive-budget";
import { readBudgetLines, writeWorkbook, loadWorkbook } from "@/lib/workbook";

function sample() {
  const book = new ExcelJS.Workbook();
  const plan = book.addWorksheet("Por zonas");
  plan.getRow(8).values = ["Oferta", "Fuera", "Trabajo", "Tope"];
  plan.getRow(9).values = [120, "Sí", "Cableado", 100];
  plan.getRow(10).values = [130, "No", "Luminarias"];
  plan.getRow(11).values = [250, "No", "Subtotal eléctrico", 100];
  book.addWorksheet("Detalle").getCell("B2").value = "12 tubos PVC";
  book.addWorksheet("Pagos").getCell("A1").value = "Beneficiario privado";
  book.addWorksheet("Oculta", { state: "hidden" }).getCell("A1").value = "Otro dato privado";
  const source = readDriveBudgetSource(book);
  const first = { row: "1:9", nameCell: "1:9:C9", outsideCell: "1:9:B9", objectiveCell: "1:9:D9", quoteCell: "1:9:A9", currency: "CRC", relatedRows: ["2:2"], summary: "Canalización del tablero" };
  const second = { row: "1:10", nameCell: "1:10:C10", outsideCell: "1:10:B10", quoteCell: "1:10:A10", currency: "CRC", relatedRows: [] };
  return { source, first, second };
}

describe("Drive budget interpretation", () => {
  it("hashes the published plan fields by item and ignores provenance and recorded payments", () => {
    const { source, first } = sample();
    const [item] = validateDriveBudgetInterpretation([first], source.rows, "CRC");
    const proposed = { ...item, objective: null, status: "pagado" };
    const [published] = readBudgetLines(projectDriveBudgetWorkbook([{ ...proposed, id: "item-id", paid: 35 }], "CRC"));
    const snapshot = driveBudgetReviewSnapshot(proposed);
    expect(snapshot.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(snapshot).toEqual(driveBudgetReviewSnapshot({ ...published, name: published.item }));
    const moved = { ...proposed, summary: "Another summary", sources: [{ tab: "Other tab", range: "A20:D20", text: "Other evidence" }] };
    expect(driveBudgetReviewSnapshot(moved).hash).toBe(snapshot.hash);
    for (const change of [{ name: "Nuevo nombre" }, { outsideObjective: false }, { objective: 10 }, { quote: 150 }, { supplier: "Nuevo proveedor" }, { status: "Pendiente" }]) {
      expect(driveBudgetReviewSnapshot({ ...proposed, ...change }).hash).not.toBe(snapshot.hash);
    }
  });

  it("resolves a renamed item's primary row from the cited cell, even if Gemini returns a different row", () => {
    const { source, first } = sample();
    const [renamed] = validateDriveBudgetInterpretation([{ ...first, row: "2:2" }], source.rows, "CRC");
    expect(renamed).toMatchObject({ name: "Cableado", sources: [{ tab: "Por zonas", range: "A9:D9" }, { tab: "Detalle", range: "B2" }] });
  });

  it("provides copyable cell references and resolves an exact sheet-qualified reference", () => {
    const { source, first } = sample();
    expect(JSON.parse(source.input)).toContainEqual({
      key: "1:9", tab: "Por zonas", cells: { "1:9:A9": 120, "1:9:B9": "Sí", "1:9:C9": "Cableado", "1:9:D9": 100 },
    });
    const item = { ...first, nameCell: "'Por zonas'!$C$9", outsideCell: "Por zonas!B9", quoteCell: "Por zonas!A9" };
    expect(validateDriveBudgetInterpretation([item], source.rows, "CRC")[0]).toMatchObject({ name: "Cableado", outsideObjective: true, quote: 120 });
    expect(() => validateDriveBudgetInterpretation([{ ...item, objectiveCell: item.quoteCell, quoteCell: first.quoteCell }], source.rows, "CRC")).toThrow("varias veces");
    expect(() => validateDriveBudgetInterpretation([{ ...item, nameCell: "C9" }], source.rows, "CRC")).toThrow("celda del nombre");
  });

  it("takes only grounded amounts and flags, with source locations and optional values", () => {
    const { source, first, second } = sample();
    expect(source.input).not.toContain("privado");
    expect(validateDriveBudgetInterpretation([first, second], source.rows, "CRC")).toMatchObject([
      { name: "Cableado", outsideObjective: true, objective: 100, quote: 120, sources: [{ tab: "Por zonas", range: "A9:D9" }, { tab: "Detalle", range: "B2", text: "B2 12 tubos PVC" }] },
      { name: "Luminarias", outsideObjective: false, objective: null, quote: 130 },
    ]);
  });

  it("rejects missing classifications, fabricated references, duplicate amounts and subtotals", () => {
    const { source, first, second } = sample();
    expect(() => validateDriveBudgetInterpretation([{ ...first, outsideCell: "" }], source.rows, "CRC")).toThrow("Sí o No");
    expect(() => validateDriveBudgetInterpretation([{ ...first, quoteCell: "1:9:G9" }], source.rows, "CRC")).toThrow("número válido");
    expect(() => validateDriveBudgetInterpretation([first, { ...first, nameCell: "Por zonas!C9" }], source.rows, "CRC")).toThrow("más de una vez la fila");
    expect(() => validateDriveBudgetInterpretation([first, { ...second, quoteCell: first.quoteCell }], source.rows, "CRC")).toThrow("varias veces");
    expect(() => validateDriveBudgetInterpretation([{ ...first, row: "1:11", nameCell: "1:11:C11" }], source.rows, "CRC")).toThrow("subtotales");
    expect(() => validateDriveBudgetInterpretation([{ ...first, currency: "USD" }], source.rows, "CRC")).toThrow("moneda del proyecto");
  });

  it("preserves internal IDs through canonical workbook serialization and requires explicit one-to-one choices", async () => {
    const { source, first, second } = sample();
    const items = validateDriveBudgetInterpretation([first, second], source.rows, "CRC");
    const workbook = projectDriveBudgetWorkbook(items.map((item, index) => ({ ...item, id: `known-${index}`, paid: index ? 0 : 80 })), "CRC");
    const lines = readBudgetLines(await loadWorkbook(await writeWorkbook(workbook)));
    expect(lines).toMatchObject([{ id: "known-0", item: "Cableado", paid: 80, outsideObjective: true }, { id: "known-1", item: "Luminarias", paid: 0 }]);
    expect(proposeDriveBudgetMatches([{ ...items[1], name: "Luminarias renovadas" }, items[0]], lines)).toEqual([null, "known-0"]);
    const review = { items, previous: lines } as unknown as DriveBudgetReview;
    expect(reconcileDriveBudget(review, ["known-1", null])).toEqual(["known-1", null]);
    expect(() => reconcileDriveBudget(review, ["known-0", "known-0"])).toThrow("una sola fila");
    expect(() => reconcileDriveBudget(review, ["otro-proyecto", null])).toThrow("una sola fila");
  });
});

it("imports parents exactly once after invoice rows move later items and totals", async () => {
  const book = new ExcelJS.Workbook();
  const plan = book.addWorksheet("Presupuesto");
  plan.getRow(5).values = ["", "Partida", "Fuera de objetivo", "Capítulo", "Objetivo (CRC)", "Cotización (CRC)", "Gasto (CRC)"];
  plan.getRow(6).values = ["", "Item A", "No", "Obra", 50, 15, 12.12];
  plan.getCell("B7").value = "↳ Factura · F-01 · 2 tubos × 5 · CRC 10.00";
  plan.getCell("B8").value = "↳ Factura · F-01 · Tornillos · CRC 0.11";
  plan.getRow(9).values = ["", "Item B", "Sí", "Obra", 20, 14, 10.11];
  plan.getCell("B10").value = "↳ Factura · F-01 · Cables · CRC 10.11";
  plan.getCell("B11").value = "Total dentro del objetivo";
  plan.getCell("G11").value = { formula: 'SUMIFS(G6:G10,C6:C10,"No")', result: 12.12 };
  const reloaded = await loadWorkbook(await writeWorkbook(book));
  const { rows } = readDriveBudgetSource(reloaded);
  const parents = readStructuredDriveBudget(rows, "CRC");
  expect(parents?.map(({ name, sourceSpent }) => [name, sourceSpent])).toEqual([["Item A", 12.12], ["Item B", 10.11]]);
  expect(reloaded.getWorksheet("Presupuesto")?.getCell("G11").formula).toBe('SUMIFS(G6:G10,C6:C10,"No")');
});
