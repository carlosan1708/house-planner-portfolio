import ExcelJS from "exceljs";
import { beforeEach, expect, it, vi } from "vitest";

const dependencies = vi.hoisted(() => ({
  actor: vi.fn(),
  config: {},
  link: { get: vi.fn() },
  transaction: vi.fn(),
  save: vi.fn(),
  download: vi.fn(),
  readSheet: vi.fn(),
  model: vi.fn(),
  official: vi.fn(),
  payments: vi.fn(),
  products: vi.fn(),
  writeDocument: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requireTabAccess: dependencies.actor }));
vi.mock("@/lib/firebase-admin", () => ({
  projectBucket: { file: () => ({ save: dependencies.save, download: dependencies.download }) },
  firestore: {
    collection: (name: string) => ({
      doc: (id: string) => name === "housePlannerConfig" ? dependencies.config : `${name}/${id}`,
      where: () => ({ get: async () => ({ docs: [] }) }),
    }),
    runTransaction: dependencies.transaction,
  },
}));
vi.mock("@/lib/gemini", () => ({ geminiConfigured: () => true }));
vi.mock("@/lib/google-budget", () => ({ googleBudgetRef: () => dependencies.link }));
vi.mock("@/lib/google-sheets", () => ({
  readStableGoogleWorkbook: dependencies.readSheet,
  serviceGoogle: vi.fn(),
  XLSX_MIME: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}));
vi.mock("@/lib/model-router", () => ({ generateForTask: dependencies.model }));
vi.mock("@/lib/project-currency", () => ({ validateProjectCurrency: vi.fn() }));
vi.mock("@/lib/workbook-store", () => ({
  loadOfficialWorkbook: dependencies.official,
  getWorkbookPayments: dependencies.payments,
}));
vi.mock("@/lib/inventory-store", () => ({ listInventoryReceiptRecords: dependencies.products }));

import { GET, POST } from "@/app/api/budget/analysis/route";
import { projectDriveBudgetWorkbook, type DriveBudgetItem } from "@/lib/drive-budget";
import { fundingComparison } from "@/lib/funding";
import { loadWorkbook, readBudgetLines } from "@/lib/workbook";

const lineId = "known-pvc";
const payment = { id: "payment-fixture", budgetLineId: lineId, amount: 800, currency: "CRC" };
const item = {
  name: "Cielorraso PVC", chapter: "Cielos", objective: 1000, quote: 1000, paid: 0,
  outsideObjective: false, id: lineId, type: "", subcategory: "", supplier: "", status: "", summary: "", sources: [],
} satisfies DriveBudgetItem & { id: string; paid: number };

const post = (body: unknown) => POST(new Request("http://localhost/api/budget/analysis", { method: "POST", body: JSON.stringify(body) }));

async function structuredSheet(outside = "Sí", amount = 0, spent = 800) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Presupuesto");
  sheet.getCell("B2").value = "Presupuesto de prueba";
  sheet.getRow(5).values = [undefined, "Partida", "Fuera de objetivo", "Capítulo", "Objetivo (CRC)", "Cotización (CRC)", "Gasto (CRC)", "Tipo", "Subcategoría", "Estado", "Proveedor / nota"];
  sheet.getRow(6).values = [undefined, item.name, outside, "Cielos", amount, 0, spent, "Material", "PVC", "Pagado", "Proveedor ficticio"];
  sheet.getRow(7).values = [undefined, "Enchape", "No", "Baños", null, 150, 0];
  sheet.getRow(8).values = [undefined, "TOTAL DENTRO DEL OBJETIVO", null, null, 0, 150, 0];
  sheet.getRow(9).values = [undefined, "TOTAL FUERA DE OBJETIVO", null, null, 0, 0, 800];
  return { bytes: Buffer.from(await book.xlsx.writeBuffer()), state: { version: "same-drive-version" } };
}

beforeEach(() => {
  vi.resetAllMocks();
  dependencies.actor.mockResolvedValue({ projectId: "fixture", uid: "owner", email: "owner@example.test" });
  const config = { workbookPlanVersion: 118, workbookObjectKey: "fixture.xlsx", paymentsModelVersion: 2 };
  const link = { fileId: "fixture-file", authMode: "service_account" };
  const documents = new Map<unknown, object>([[dependencies.config, config], [dependencies.link, link]]);
  dependencies.link.get.mockResolvedValue({ data: () => link });
  dependencies.transaction.mockImplementation(async (action) => action({
    get: async (ref: unknown) => ({ data: () => documents.get(ref) }),
    create: dependencies.writeDocument,
    set: (ref: unknown, values: object) => {
      dependencies.writeDocument(ref, values);
      const current = documents.get(ref);
      if (current) Object.assign(current, values);
    },
  }));
  dependencies.official.mockResolvedValue({
    workbook: projectDriveBudgetWorkbook([item], "CRC"),
    config: { planVersion: 118, currency: "CRC", paymentsModelVersion: 2, actualsRevision: 0, paymentLedgerRevision: 0, objectKey: "fixture.xlsx" },
  });
  dependencies.payments.mockResolvedValue([payment]);
  dependencies.products.mockResolvedValue([{ data: {}, inventory: { products: [{ budgetLineId: lineId }] } }]);
  dependencies.save.mockImplementation(async (contents: string) => {
    dependencies.download.mockResolvedValue([Buffer.from(contents)]);
  });
  dependencies.model.mockRejectedValue(Object.assign(new Error("model deadline"), { code: "DEADLINE_EXCEEDED" }));
});

it("can review and publish a structured sheet when the model is unavailable, without accepting a stale proposal", async () => {
  const original = await structuredSheet();
  dependencies.readSheet.mockResolvedValue(original);
  const analyzed = await post({ action: "analyze" });
  const body = await analyzed.json();
  expect(analyzed.status, body.error).toBe(200);
  const { review } = body;
  expect(review.items).toMatchObject([
    { name: item.name, outsideObjective: true, objective: 0, quote: 0, previousId: lineId, primary: { tab: "Presupuesto", range: "B6:K6" } },
    { name: "Enchape", outsideObjective: false, objective: null, quote: 150, previousId: null },
  ]);
  expect(review.previous).toMatchObject([{ id: lineId, payments: 1, products: 1 }]);
  expect(review.items[0].snapshot.fields).toMatchObject({ outsideObjective: true, objective: 0, quote: 0 });
  expect(review.previous[0].snapshot.fields).toMatchObject({ outsideObjective: false, objective: 1000, quote: 1000 });
  expect(review.items[0].snapshot.hash).not.toEqual(review.previous[0].snapshot.hash);
  expect(dependencies.model).not.toHaveBeenCalled();
  await expect((await GET()).json()).resolves.toMatchObject({ review: { id: review.id, impactToken: review.impactToken } });

  dependencies.readSheet.mockResolvedValue(await structuredSheet("Sí", 100));
  const apply = () => post({ action: "apply", id: review.id, confirm: true, impactToken: review.impactToken, choices: [lineId, null] });
  const rejected = await apply();
  expect(rejected.status).toBe(409);
  await expect(rejected.json()).resolves.toMatchObject({ error: expect.stringContaining("La hoja cambió después del análisis") });
  expect(dependencies.save).toHaveBeenCalledTimes(1);

  dependencies.readSheet.mockResolvedValue(original);
  const applied = await apply();
  const appliedBody = await applied.json();
  expect(applied.status, appliedBody.error).toBe(200);
  expect(appliedBody).toEqual({ applied: true });
  expect(dependencies.writeDocument).toHaveBeenCalledWith(dependencies.config, expect.objectContaining({ workbookPlanVersion: 119 }));
  const workbookBytes = dependencies.save.mock.calls.map(([bytes]) => bytes).find(Buffer.isBuffer)!;
  const lines = readBudgetLines(await loadWorkbook(workbookBytes));
  expect(fundingComparison(lines, [payment], "CRC", 2).outsideObjective).toMatchObject({
    lines: [{ id: lineId, item: item.name, spent: 800 }], quoted: 0, spent: 800,
  });
});

it("keeps Gemini for a sheet with a flexible layout", async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Por zonas");
  sheet.getRow(8).values = ["Oferta", "Fuera", "Trabajo"];
  sheet.getRow(9).values = [120, "Sí", item.name];
  dependencies.readSheet.mockResolvedValue({ bytes: Buffer.from(await book.xlsx.writeBuffer()), state: { version: "1" } });
  dependencies.model.mockResolvedValue({ text: JSON.stringify([{ nameCell: "1:9:C9", outsideCell: "1:9:B9", quoteCell: "1:9:A9", currency: "CRC", relatedRows: [] }]) });
  const result = await post({ action: "analyze" });
  expect(result.status).toBe(200);
  expect(dependencies.model).toHaveBeenCalledOnce();
  await expect(result.json()).resolves.toMatchObject({ review: { items: [{ name: item.name, quote: 120, outsideObjective: true, previousId: lineId }] } });
});

it("creates only the selected Sheets difference as an editable payment and does not reimport a deleted payment", async () => {
  dependencies.readSheet.mockResolvedValue(await structuredSheet("No", 1000, 1050));
  const first = await (await post({ action: "analyze" })).json();
  const { review } = first;
  expect(review.items[0]).toMatchObject({ sourceSpent: 1050, previousId: lineId });
  expect(review.previous[0]).toMatchObject({ recordedPaid: 800, importedSheetTotal: 0 });
  const apply = () => post({ action: "apply", id: review.id, confirm: true, impactToken: review.impactToken,
    choices: [lineId, null], paymentItems: [{ index: 0, amount: 250 }] });

  expect((await apply()).status).toBe(200);
  const writes = dependencies.writeDocument.mock.calls;
  const imported = writes.filter(([, record]) => record.source === "sheets-import");
  expect(imported).toHaveLength(1);
  expect(imported[0][1]).toMatchObject({ projectId: "fixture", budgetLineId: lineId, amount: 250, sourceSheetTotal: 1050,
    accountingMode: "ledger", currency: "CRC", documentIds: [], paymentDate: "", payee: "" });
  expect(writes).toContainEqual([dependencies.config, expect.objectContaining({
    workbookPlanVersion: 119, paymentLedgerRevision: 1, paymentProjectedLedgerRevision: 1, workbookActualsRevision: 1,
  })]);
  expect((await apply()).status).toBe(409);

  const official = await dependencies.official();
  dependencies.official.mockResolvedValue({ ...official, config: { ...official.config, planVersion: 119, paymentLedgerRevision: 1, actualsRevision: 1 } });
  dependencies.payments.mockResolvedValue([payment, { ...imported[0][1], deletedAt: "deleted" }]);
  const second = await (await post({ action: "analyze" })).json();
  expect(second.review.previous[0]).toMatchObject({ recordedPaid: 800, importedSheetTotal: 1050 });
  const repeat = await post({ action: "apply", id: second.review.id, confirm: true, impactToken: second.review.impactToken,
    choices: [lineId, null], paymentItems: [{ index: 0, amount: 250 }] });
  expect(repeat.status).toBe(409);
  expect(dependencies.writeDocument.mock.calls.filter(([, record]) => record.source === "sheets-import")).toHaveLength(1);
});
