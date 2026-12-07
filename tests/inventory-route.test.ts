import { beforeEach, expect, it, vi } from "vitest";
import sharp from "sharp";

type Data = Record<string, unknown>;
type Ref = { name: string; id: string };
type Transaction = { get: (ref: Ref) => Promise<ReturnType<typeof mocks.snapshot>>; update: (ref: Ref, changes: Data) => void };

const mocks = vi.hoisted(() => {
  const records = new Map<string, Data>();
  const objects = new Map<string, Buffer>();
  const deleted = Symbol("deleted");
  const key = (ref: Ref) => `${ref.name}/${ref.id}`;
  const snapshot = (ref: Ref) => ({ id: ref.id, ref, data: () => records.get(key(ref)) });
  function query(name: string, filters: Array<[string, string]> = []) {
    return {
      doc: (id: string) => ({ id, name, get: async () => snapshot({ id, name }) }),
      where: (field: string, _operator: string, value: string) => query(name, [...filters, [field, value]]),
      get: async () => ({ docs: [...records.entries()].flatMap(([id, data]) =>
        id.startsWith(`${name}/`) && filters.every(([field, value]) => data[field] === value)
          ? [snapshot({ name, id: id.slice(name.length + 1) })] : []) }),
    };
  }
  async function transact<T>(run: (transaction: Transaction) => Promise<T>) {
    const writes: Array<[Ref, Data]> = [];
    const result = await run({
      get: async (ref) => snapshot(ref),
      update: (ref, changes) => writes.push([ref, changes]),
    });
    for (const [ref, changes] of writes) {
      const value = { ...records.get(key(ref)) };
      for (const [field, change] of Object.entries(changes)) {
        if (change === deleted) delete value[field];
        else value[field] = change;
      }
      records.set(key(ref), value);
    }
    return result;
  }
  const storageFile = (key: string) => ({
    save: async (bytes: Buffer) => { objects.set(key, bytes); },
    download: async () => [objects.get(key)],
    delete: async () => { objects.delete(key); },
  });
  return { records, objects, storageFile, deleted, query, snapshot, transact, actor: vi.fn(), generate: vi.fn(), configured: vi.fn(), budget: vi.fn() };
});

vi.mock("firebase-admin/firestore", () => ({ FieldValue: { delete: () => mocks.deleted } }));
vi.mock("@/lib/auth", () => ({ requireTabAccess: mocks.actor }));
vi.mock("@/lib/firebase-admin", () => ({
  firestore: {
    collection: mocks.query, runTransaction: mocks.transact,
    getAll: async (...refs: Ref[]) => refs.map(mocks.snapshot),
  },
  projectBucket: { name: "synthetic-receipts", file: mocks.storageFile },
}));
vi.mock("@/lib/gemini", () => ({ geminiConfigured: mocks.configured }));
vi.mock("@/lib/model-router", () => ({ generateForTask: mocks.generate }));
vi.mock("@/lib/workbook-store", () => ({ budgetPayload: vi.fn(), loadOfficialWorkbook: async () => ({ workbook: {} }) }));
vi.mock("@/lib/workbook", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/workbook")>(),
  readBudgetLines: mocks.budget,
}));
vi.mock("@/lib/rag-sources", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/rag-sources")>(),
  ragFolderState: async () => ({
    invoiceFolderId: "invoices",
    topLevels: new Map([["invoices", "invoices"]]),
    encrypted: new Set<string>(),
  }),
}));

import { DELETE, GET, PATCH, POST } from "@/app/api/inventory/route";
import { DELETE as deletePhoto, GET as getPhoto, POST as addPhotos } from "@/app/api/inventory/photos/route";
import { GET as getInventoryPurchases } from "@/app/api/inventory/purchases/route";
import { inventoryPhotosUrl, MAX_INVENTORY_NOTE_LENGTH, type InventoryReceipt, type InventoryPhoto } from "@/lib/inventory";
import { DEFAULT_FOLDER_ACCESS, DEFAULT_MEMBER_PERMISSIONS, DOCUMENTS, EXPENSE_DOCUMENTS, PURCHASES, projectStoragePrefix, type MemberRecord } from "@/lib/project";
import { appToolDeclarations, appView, readAppTool } from "@/lib/assistant-app-tools";

const projectId = "synthetic-project";
const receiptKey = `${EXPENSE_DOCUMENTS}/receipt`;
const fileKey = `${DOCUMENTS}/file`;
const request = (id = "receipt") => new Request("http://localhost/api/inventory", {
  method: "POST", body: JSON.stringify({ receiptId: id }),
});
const removal = (id = "receipt") => new Request(`http://localhost/api/inventory?receiptId=${id}`, { method: "DELETE" });
const result = {
  status: "readable", vendor: "Ferretería", date: "2026-10-15", reference: "F-19",
  products: [{ name: "  Tubo PVC  ", quantity: 2.5, unit: "m", sku: "L-19", unitPrice: 100, lineTotal: 250, currency: "CRC" }],
};
const order = {
  ...result,
  merchandiseCurrency: "USD",
  comparableMerchandiseSubtotal: 183.85,
  products: [
    { name: "Placa blanca", sku: "A1", quantity: 2, unitPrice: 5.25 },
    { name: "Placa Decora", sku: "A2", quantity: 4, unitPrice: 8.4 },
    { name: "Interruptor", sku: "B1", quantity: 6, unitPrice: 5.35 },
    { name: "Placa negra", sku: "A3", quantity: 2, unitPrice: 4.75 },
    { name: "Regulador", sku: "C1", quantity: 2, unitPrice: 16.25 },
    { name: "Placa blanca", sku: "A4", quantity: null, unitPrice: 7.45, singleUnitByLayout: true },
    { name: "Regulador Wi-Fi", sku: "C2", quantity: 2, unitPrice: 29.1 },
  ].map((item) => ({ ...item, lineTotal: null, currency: null })),
};
const photoRequest = (path: string, method = "GET", body?: FormData) => new Request(`http://localhost${path}`, { method, body });
const tinyPng = () => sharp({ create: { width: 3, height: 3, channels: 3, background: "red" } }).png().toBuffer();
function files(...bytes: Buffer[]) {
  const form = new FormData();
  bytes.forEach((value, index) => form.append("files", new Blob([new Uint8Array(value)], { type: "image/png" }), `Foto ${index + 1}.png`));
  return form;
}

async function inventory() {
  const body = await (await GET()).json() as { receipts: InventoryReceipt[] };
  return body.receipts;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.records.clear();
  mocks.objects.clear();
  mocks.actor.mockResolvedValue({ projectId, role: "editor", permissions: { inventory: true, expenses: true } });
  mocks.configured.mockReturnValue(true);
  mocks.budget.mockReturnValue([]);
  mocks.generate.mockResolvedValue({ text: JSON.stringify(result) });
  mocks.records.set(receiptKey, { projectId, fileIds: ["file"], title: "Factura" });
  mocks.records.set(fileKey, {
    projectId, expenseDocumentId: "receipt", folderId: "invoices", mediaRole: "financial_document",
    fileName: "Factura.pdf", contentType: "application/pdf", size: 1200,
    objectKey: `${projectStoragePrefix(projectId)}/invoices/file-Factura.pdf`,
  });
});

it("groups saved products independently, keeps ambiguous products unassigned, and preserves manual overrides", async () => {
  mocks.actor.mockResolvedValue({ projectId, role: "editor", permissions: { inventory: true, expenses: true, budget: true } });
  mocks.budget.mockReturnValue([
    { id: "tile", item: "Porcelanato / cerámica", chapter: "Pisos" },
    { id: "cabinet", item: "2 lavamanos / muebles baño", chapter: "Baños" },
    { id: "light", item: "Lámparas LED", chapter: "Eléctrica" },
  ]);
  const source = mocks.records.get(receiptKey)!;
  const products = ["PORC 30X150 BLANCO", "MUEBLE DE BAÑO CON LAV Y ESPEJO LED", "Artículo sin detalle"].map((name) => ({ ...result.products[0], name }));
  source.inventory = { revision: "rev", vendor: "Proveedor", date: "", reference: "", products };
  source.budgetLineIds = ["cabinet"];
  const body = await (await GET()).json();
  expect(body.budgetLines.map(({ id }: { id: string }) => id)).toEqual(["tile", "cabinet", "light"]);
  expect(body.receipts[0].products.map(({ budgetLineId }: { budgetLineId: string | null }) => budgetLineId)).toEqual(["tile", "cabinet", null]);

  const patch = (budgetLineId: string | null, revision = "rev") => new Request("http://localhost/api/inventory", {
    method: "PATCH", body: JSON.stringify({ receiptId: "receipt", product: 0, revision, budgetLineId }),
  });
  expect((await PATCH(patch("elsewhere"))).status).toBe(400);
  expect((await PATCH(patch("tile", "older"))).status).toBe(404);
  mocks.actor.mockResolvedValueOnce({ projectId: "other-project", role: "admin" });
  expect((await PATCH(patch("tile"))).status).toBe(404);
  mocks.actor.mockResolvedValueOnce({ projectId, role: "editor", accessLinkId: "guest", permissions: { budget: true } });
  expect((await PATCH(patch("tile"))).status).toBe(403);
  expect(await (await PATCH(patch(null))).json()).toEqual({ budgetLineId: null });
  expect((await inventory())[0].products.map((item) => item.budgetLineId)).toEqual([null, "cabinet", null]);
  mocks.actor.mockResolvedValueOnce({ projectId, role: "viewer", permissions: { budget: false } });
  const restricted = await (await GET()).json();
  expect(restricted.budgetLines).toEqual([{ id: "cabinet", item: "2 lavamanos / muebles baño", chapter: "Baños" }]);
  expect(restricted.receipts[0]).toMatchObject({ title: "", reference: "" });
  expect(restricted.receipts[0].products.map((item: { budgetLineId: string | null }) => item.budgetLineId)).toEqual([null, "cabinet", null]);
});

it("lets AI classify new receipt rows using only valid project budget choices", async () => {
  mocks.actor.mockResolvedValue({ projectId, role: "admin" });
  mocks.budget.mockReturnValue([
    { id: "tile", item: "Porcelanato / cerámica", chapter: "Pisos" },
    { id: "cabinet", item: "Muebles de baño", chapter: "Baños" },
  ]);
  mocks.generate.mockResolvedValueOnce({ text: JSON.stringify({
    ...result, products: [
      { ...result.products[0], name: "Porcelanato", budgetLine: 1 },
      { ...result.products[0], name: "Artículo incierto", budgetLine: 999 },
      { ...result.products[0], name: "Mueble", budgetLine: 2 },
    ],
  }) });
  expect(await (await POST(request())).json()).toEqual({ count: 3 });
  const modelRequest = mocks.generate.mock.calls[0][1];
  expect(modelRequest.contents[0].parts[1].text).toContain("Muebles de baño");
  expect(modelRequest.contents[0].parts[1].text).not.toContain('"id":"cabinet"');
  expect((await inventory())[0].products.map((item) => item.budgetLineId)).toEqual(["tile", null, "cabinet"]);
});

it("updates just the selected product note with Inventory edit access", async () => {
  const first = { ...result.products[0], budgetLineId: "pipes", photos: [{ id: "front" }] };
  const other = { ...result.products[0], name: "Codo", notes: "Dejar en bodega" };
  const inventoryRecord = { vendor: "Proveedor", date: "", reference: "", revision: "current", products: [first, other] };
  mocks.records.get(receiptKey)!.inventory = inventoryRecord;
  const editor = { projectId, role: "editor", permissions: { budget: false } };
  mocks.actor.mockResolvedValue(editor);
  const patch = (changes: Record<string, unknown>, revision = "current") => new Request("http://localhost/api/inventory", {
    method: "PATCH", body: JSON.stringify({ receiptId: "receipt", product: 0, revision, ...changes }),
  });
  mocks.actor.mockResolvedValueOnce(null);
  expect((await PATCH(patch({ notes: "Nota" }))).status).toBe(403);
  expect(mocks.actor).toHaveBeenLastCalledWith("inventory", ["admin", "editor"]);
  mocks.actor.mockResolvedValueOnce({ ...editor, accessLinkId: "guest" });
  expect((await PATCH(patch({ notes: "Nota" }))).status).toBe(403);
  mocks.actor.mockResolvedValueOnce({ ...editor, projectId: "different" });
  expect((await PATCH(patch({ notes: "Nota" }))).status).toBe(404);
  expect((await PATCH(patch({ notes: "Nota" }, "stale"))).status).toBe(404);
  expect((await PATCH(patch({ notes: "Nota", budgetLineId: null }))).status).toBe(403);
  expect((await PATCH(patch({ notes: "a".repeat(MAX_INVENTORY_NOTE_LENGTH + 1) }))).status).toBe(400);
  expect(mocks.records.get(receiptKey)!.inventory).toEqual(inventoryRecord);

  const note = "Guardar en el cuarto de pilas.\nRevisar antes de instalar.";
  expect(await (await PATCH(patch({ notes: `  ${note}  ` }))).json()).toEqual({ notes: note });
  expect(mocks.records.get(receiptKey)!.inventory).toMatchObject({
    products: [{ ...first, notes: note }, other],
  });
  mocks.actor.mockResolvedValueOnce({ ...editor, role: "viewer" });
  expect((await inventory())[0].products[0].notes).toBe(note);
  expect(await (await PATCH(patch({ notes: "" }))).json()).toEqual({ notes: "" });
  expect((await inventory())[0].products[0].notes).toBe("");
});

it("searches named Inventory products and registered purchases within the current authorized project", async () => {
  const viewer: MemberRecord = {
    uid: "fixture-viewer", name: "Viewer", email: "viewer@example.test", projectId, projectName: "Fixture",
    role: "viewer", status: "approved", isPersonal: false, projectMembershipVerified: true,
    permissions: { ...DEFAULT_MEMBER_PERMISSIONS, expenses: false, inventory: true }, folderAccess: DEFAULT_FOLDER_ACCESS,
  };
  const thread = {} as FirebaseFirestore.DocumentReference;
  const product = { ...result.products[0], name: "Lámpara de techo", sku: "LED-20" };
  const inventory = { vendor: "Proveedor", reference: "F-19", date: "2026-10-15", products: [product] };
  mocks.records.get(receiptKey)!.inventory = inventory;
  mocks.records.set(`${EXPENSE_DOCUMENTS}/other-project`, { projectId: "different", inventory });
  mocks.records.set(`${EXPENSE_DOCUMENTS}/deleted`, { projectId, deletedAt: true, inventory });
  mocks.records.set(`${PURCHASES}/registered`, { projectId, title: "Lámpara de mesa", amount: 1200, currency: "CRC" });
  mocks.records.set(`${PURCHASES}/void`, { projectId, title: "Lámpara anulada", status: "void" });
  const file = mocks.records.get(fileKey)!;
  delete file.expenseDocumentId;
  delete file.mediaRole;
  file.inventory = { ...inventory, products: [{ ...product, name: "Lámpara del contenedor" }] };
  mocks.records.set(`${DOCUMENTS}/encrypted`, { ...file, encrypted: true });
  const lookup = (query: string, actor = viewer) => readAppTool(actor, thread, [], "findInventoryProducts", { query, projectId: "different" });
  expect(appToolDeclarations.some((tool) => tool.name === "findInventoryProducts")).toBe(true);
  expect(await lookup("lampara")).toMatchObject({ count: 3, matches: [
    { kind: "registeredPurchase", name: "Lámpara de mesa", agreedAmount: 1200 },
    { kind: "receiptProduct", name: "Lámpara de techo", quantity: 2.5, unitPrice: 100 },
    { kind: "receiptProduct", name: "Lámpara del contenedor" },
  ] });
  const match = await lookup("led20");
  expect(match).toMatchObject({ count: 2 });
  expect(await lookup("lamparas de techo")).toMatchObject({ count: 1 });
  expect(JSON.stringify(match)).not.toContain('"href"');
  expect(await lookup("sin coincidencia")).toEqual({ count: 0, matches: [] });
  expect(await lookup(" ")).toEqual({ error: "inventory_query_required" });
  const expensesOnly = { ...viewer, permissions: { ...viewer.permissions, expenses: true, inventory: false } };
  expect(await lookup("lámpara", expensesOnly)).toEqual({ error: "inventory_access_required" });
  expect(await lookup("lámpara", { ...viewer, projectMembershipVerified: false, accessLinkId: "shared-link" })).toEqual({ error: "project_access_required" });
  expect(await appView(viewer, { section: "inventory" })).toMatchObject({ href: `/projects/${projectId}/inventory` });
  expect(await appView(viewer, { section: "expenses" })).toBeNull();
  expect(await appView(expensesOnly, { section: "inventory" })).toBeNull();
});

it("serves an inventory viewer only product metadata, used categories and product photos", async () => {
  mocks.actor.mockImplementation(async (tab) => tab === "inventory" ? { projectId, role: "viewer", permissions: { inventory: true } } : null);
  mocks.budget.mockReturnValue([{ id: "light", item: "Lámparas", chapter: "Eléctrica" }, { id: "unrelated", item: "Presupuesto privado" }]);
  const purchase = { projectId, title: "Lámpara", reference: "Referencia privada", budgetLineId: "light", amount: 1200 };
  mocks.records.set(`${PURCHASES}/lamp`, purchase);
  mocks.records.set(`${PURCHASES}/deleted`, { ...purchase, deletedAt: true });
  mocks.records.set(`${PURCHASES}/foreign`, { ...purchase, projectId: "other-project" });
  const media = { projectId, purchaseId: "lamp", source: "expense_purchase", mediaRole: "product_photo", contentType: "image/jpeg", fileName: "Lámpara.jpg" };
  mocks.records.set(`${DOCUMENTS}/photo`, media);
  mocks.records.set(`${DOCUMENTS}/encrypted`, { ...media, encrypted: true });
  mocks.records.set(`${DOCUMENTS}/receipt-image`, { ...media, mediaRole: "financial_document" });
  mocks.records.set(`${DOCUMENTS}/foreign-image`, { ...media, projectId: "other-project" });
  const response = await getInventoryPurchases();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.purchases).toMatchObject([{ id: "lamp", title: "Lámpara", amount: 1200, photos: [{ id: "photo", previewUrl: "/api/files?id=photo&preview=image" }] }]);
  expect(body.purchases[0]).not.toHaveProperty("reference");
  expect(body.purchases[0]).not.toHaveProperty("documentCount");
  expect(body.budgetLines).toEqual([{ id: "light", item: "Lámparas", chapter: "Eléctrica" }]);
  expect(mocks.actor).toHaveBeenCalledWith("inventory");
});

it("requires Gastos and Inventario together to import or remove a receipt's products", async () => {
  mocks.actor.mockResolvedValue({ projectId, role: "editor", permissions: { inventory: true, expenses: false } });
  expect((await POST(request())).status).toBe(403);
  expect((await DELETE(removal())).status).toBe(403);
  expect(mocks.actor).toHaveBeenCalledWith("inventory", ["admin", "editor"]);
  expect(mocks.generate).not.toHaveBeenCalled();
});

it("imports the receipt once, lists its normalized products, and removes them without deleting the source", async () => {
  expect(await (await POST(request())).json()).toEqual({ count: 1 });
  expect(await (await POST(request())).json()).toEqual({ count: 1 });
  expect(mocks.generate).toHaveBeenCalledTimes(1);
  expect(mocks.generate.mock.calls[0][1].contents[0].parts[1]).toMatchObject({
    fileData: { mimeType: "application/pdf", fileUri: `gs://synthetic-receipts/${projectStoragePrefix(projectId)}/invoices/file-Factura.pdf` },
  });
  const response = await GET();
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await response.json()).toMatchObject({ receipts: [{ id: "receipt", products: [{ name: "Tubo PVC", quantity: 2.5, lineTotal: 250 }] }] });
  expect((await DELETE(removal())).status).toBe(200);
  expect(await (await GET()).json()).toMatchObject({ receipts: [] });
  expect(mocks.records.get(receiptKey)).toMatchObject({ fileIds: ["file"], title: "Factura" });
  expect(mocks.records.has(fileKey)).toBe(true);
  expect((await POST(request())).status).toBe(200);
  expect(mocks.generate).toHaveBeenCalledTimes(2);
});

it("imports seven order lines with their own quantities, prices, and calculated subtotals", async () => {
  mocks.generate.mockResolvedValueOnce({ text: JSON.stringify(order) });
  expect(await (await POST(request())).json()).toEqual({ count: 7 });
  const [receipt] = await inventory();
  expect(receipt.products.map(({ sku, quantity, unitPrice, lineTotal, currency }) =>
    [sku, quantity, unitPrice, lineTotal, currency],
  )).toEqual([
    ["A1", 2, 5.25, 10.5, "USD"],
    ["A2", 4, 8.4, 33.6, "USD"],
    ["B1", 6, 5.35, 32.1, "USD"],
    ["A3", 2, 4.75, 9.5, "USD"],
    ["C1", 2, 16.25, 32.5, "USD"],
    ["A4", 1, 7.45, 7.45, "USD"],
    ["C2", 2, 29.1, 58.2, "USD"],
  ]);
});

it("rejects a partial extraction when the comparable merchandise subtotal exposes a missing row", async () => {
  mocks.generate.mockResolvedValueOnce({ text: JSON.stringify({ ...order, products: order.products.slice(0, 6) }) });
  const rejected = await POST(request());
  expect(rejected.status).toBe(422);
  expect((await rejected.json()).error).toContain("subtotal del comprobante");
  expect(await inventory()).toEqual([]);
  expect(mocks.records.get(receiptKey)).not.toHaveProperty("inventoryImport");
  expect(mocks.records.has(fileKey)).toBe(true);
  mocks.generate.mockResolvedValueOnce({ text: JSON.stringify(order) });
  expect(await (await POST(request())).json()).toEqual({ count: 7 });
});

it("preserves a printed discounted total and leaves an ambiguous quantity unknown", async () => {
  mocks.generate.mockResolvedValueOnce({ text: JSON.stringify({
    ...order, comparableMerchandiseSubtotal: null, products: [
      { ...order.products[0], lineTotal: 8 },
      { ...order.products[5], singleUnitByLayout: false },
      { ...order.products[2], quantity: 0.3, unitPrice: 3.35 },
    ],
  }) });
  expect(await (await POST(request())).json()).toEqual({ count: 3 });
  const [receipt] = await inventory();
  expect(receipt.products).toMatchObject([
    { quantity: 2, unitPrice: 5.25, lineTotal: 8 },
    { quantity: null, unitPrice: 7.45, lineTotal: null },
    { quantity: 0.3, unitPrice: 3.35, lineTotal: 1.01 },
  ]);
});

it("supports an existing unwrapped invoice in the project's receipt folder", async () => {
  const data = mocks.records.get(fileKey)!;
  delete data.expenseDocumentId;
  delete data.mediaRole;
  expect(await (await POST(request("legacy:file"))).json()).toEqual({ count: 1 });
  expect(await (await GET()).json()).toMatchObject({ receipts: [{ id: "legacy:file", title: "Factura.pdf" }] });
  expect((await DELETE(removal("legacy:file"))).status).toBe(200);
  expect(mocks.records.get(fileKey)).not.toHaveProperty("inventory");
});

it("keeps service-only receipts out of inventory and releases the receipt after unreadable AI output", async () => {
  mocks.generate.mockResolvedValueOnce({ text: JSON.stringify({ status: "unreadable" }) });
  expect((await POST(request())).status).toBe(422);
  expect(mocks.records.get(receiptKey)).not.toHaveProperty("inventoryImport");
  mocks.generate.mockResolvedValueOnce({ text: JSON.stringify({ ...result, products: [] }) });
  expect(await (await POST(request())).json()).toEqual({ count: 0 });
  expect(await (await GET()).json()).toMatchObject({ receipts: [] });
  expect(mocks.records.get(receiptKey)).not.toHaveProperty("inventory");
});

it("rejects writes from read links, cross-project receipts and attachments, and encrypted sources", async () => {
  mocks.actor.mockResolvedValueOnce(null);
  expect((await GET()).status).toBe(403);
  mocks.actor.mockResolvedValueOnce(null);
  expect((await POST(request())).status).toBe(403);
  expect(mocks.actor).toHaveBeenLastCalledWith("inventory", ["admin", "editor"]);
  mocks.actor.mockResolvedValueOnce({ projectId, role: "viewer", accessLinkId: "read-only" });
  expect((await DELETE(removal())).status).toBe(403);
  mocks.actor.mockResolvedValueOnce({ projectId: "elsewhere", role: "editor", permissions: { expenses: true } });
  expect((await POST(request())).status).toBe(404);
  const data = mocks.records.get(fileKey)!;
  data.projectId = "elsewhere";
  expect((await POST(request())).status).toBe(409);
  data.projectId = projectId;
  data.encrypted = true;
  expect((await POST(request())).status).toBe(409);
  expect(mocks.generate).not.toHaveBeenCalled();
  expect(mocks.records.get(receiptKey)).not.toHaveProperty("inventory");
});

it("does not recreate products if an in-flight import is canceled", async () => {
  mocks.generate.mockImplementationOnce(async () => {
    expect((await POST(request())).status).toBe(409);
    expect((await DELETE(removal())).status).toBe(200);
    return { text: JSON.stringify(result) };
  });
  expect((await POST(request())).status).toBe(409);
  expect(mocks.generate).toHaveBeenCalledTimes(1);
  expect(await (await GET()).json()).toMatchObject({ receipts: [] });
});

it("supports products with zero or several photos and preserves the other product when removing photos", async () => {
  mocks.generate.mockResolvedValueOnce({ text: JSON.stringify({ ...result, products: [
    result.products[0], { ...result.products[0], name: "Unión" },
  ] }) });
  await POST(request());
  const [receipt] = await inventory();
  expect(receipt.products.every((product) => !product.photos?.length)).toBe(true);
  const path = inventoryPhotosUrl(receipt.id, 1, receipt.revision);
  const png = await tinyPng();
  const response = await addPhotos(photoRequest(path, "POST", files(png, png)));
  expect(response.status).toBe(201);
  const { photos } = await response.json() as { photos: InventoryPhoto[] };
  expect(photos.map((photo) => photo.name)).toEqual(["Foto 1.png", "Foto 2.png"]);
  expect(mocks.objects.size).toBe(4);
  expect((await inventory())[0].products.map((product) => product.photos?.length || 0)).toEqual([0, 2]);
  mocks.actor.mockResolvedValueOnce({ projectId, role: "viewer" });
  const thumb = await getPhoto(photoRequest(`${path}&photoId=${photos[0].id}&preview=thumb`));
  expect(thumb.headers.get("content-type")).toBe("image/webp");
  expect(thumb.headers.get("cache-control")).toBe("private, no-store");
  expect(await getPhoto(photoRequest(`${inventoryPhotosUrl(receipt.id, 0, receipt.revision)}&photoId=${photos[0].id}`)).then((result) => result.status)).toBe(404);
  for (const photo of photos) {
    expect((await deletePhoto(photoRequest(`${path}&photoId=${photo.id}`, "DELETE"))).status).toBe(200);
  }
  expect(mocks.objects.size).toBe(0);
  expect((await inventory())[0].products).toEqual([
    expect.objectContaining({ name: "Tubo PVC" }), expect.objectContaining({ name: "Unión", photos: [] }),
  ]);
});

it("rolls back staged photos if one file fails and clears linked images when removing inventory products", async () => {
  // A previously saved inventory has no revision or photo metadata.
  const [product] = result.products;
  mocks.records.get(receiptKey)!.inventory = { vendor: result.vendor, date: result.date, reference: result.reference, products: [product] };
  const path = inventoryPhotosUrl("receipt", 0);
  const png = await tinyPng();
  expect((await addPhotos(photoRequest(path, "POST", files(png, Buffer.from("not an image"))))).status).toBe(415);
  expect(mocks.objects.size).toBe(0);
  expect((await inventory())[0].products[0]).not.toHaveProperty("photos");
  expect((await addPhotos(photoRequest(path, "POST", files(png)))).status).toBe(201);
  expect((await DELETE(removal())).status).toBe(200);
  expect(mocks.objects.size).toBe(0);
  expect(await inventory()).toEqual([]);
  expect(mocks.records.has(fileKey)).toBe(true);
});

it("keeps photo writes isolated from other projects, read links, and stale receipt revisions", async () => {
  await POST(request());
  const [receipt] = await inventory();
  const path = inventoryPhotosUrl(receipt.id, 0, receipt.revision);
  mocks.actor.mockResolvedValueOnce({ projectId, role: "viewer", accessLinkId: "read-only" });
  expect((await addPhotos(photoRequest(path, "POST"))).status).toBe(403);
  mocks.actor.mockResolvedValueOnce({ projectId: "another-project", role: "editor" });
  expect((await getPhoto(photoRequest(`${path}&photoId=other`))).status).toBe(404);
  expect((await DELETE(removal())).status).toBe(200);
  await POST(request());
  expect((await addPhotos(photoRequest(path, "POST", files(await tinyPng())))).status).toBe(404);
  expect(mocks.objects.size).toBe(0);
});
