import { expect, test, type Page } from "@playwright/test";
import { build } from "esbuild";
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import type { ExpenseDocumentRecord } from "../lib/expense-records";
import type { InventoryPhoto } from "../lib/inventory";

// Browser coverage uses the real component with isolated in-memory API data.
let server: Server, address: string;
const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2S8AAAAASUVORK5CYII=", "base64");
const media = { id: "file", name: "Factura.jpg", contentType: "image/jpeg", size: 100, createdAt: "2026-10-15", isImage: true, thumbnailUrl: "/api/files?id=file", previewUrl: "/api/files?id=file" };
const receipt: ExpenseDocumentRecord = { id: "receipt-1", title: "Factura compartida", documentType: "invoice", documentDate: "", vendor: "Tienda", reference: "", notes: "", amount: null, currency: "CRC", purchaseId: null, purchaseTitle: "", budgetLineIds: [], budgetLines: [], budgetLineId: null, budgetLineLabel: "", files: [media], createdAt: "", updatedAt: "" };
const purchase = { id: "purchase", title: "Materiales para pisos", purchaseDate: "", vendor: "Tienda", reference: "", notes: "", amount: 1000, currency: "CRC", budgetLineId: null, budgetLineLabel: "", coverPhotoId: null, photos: [], documentCount: 0, createdAt: "", updatedAt: "" };
const payment = { id: "old-payment", budgetLineId: null, budgetLineLabel: "", purchaseId: "purchase", amount: 400, paymentDate: "2026-10-15", payee: "Primer abono", reference: "", notes: "", documentId: null, documentTitle: "", documentType: null, documentIds: [] as string[], accountingMode: "ledger", paymentKind: "partial", createdAt: "", updatedAt: "" };

test.beforeAll(async () => {
  const bundle = await build({ stdin: { contents: `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import ExpensesWorkspace from './app/components/ExpensesWorkspace';
    import InventoryWorkspace from './app/components/InventoryWorkspace';
    const params = new URLSearchParams(location.search);
    const editor = params.get("role") !== "viewer";
    createRoot(document.getElementById('root')).render(<main style={{padding:16}}>{
      location.pathname.endsWith('/inventory')
        ? <InventoryWorkspace mode="real" language="es" canUpload={editor} projectId="synthetic-project" canViewBudget={!params.has("inventoryOnly")} canViewExpenses={!params.has("inventoryOnly")}/>
        : <ExpensesWorkspace mode="real" language="es" isOwner={editor} projectId="synthetic-project" canManageInventory={!params.has("expensesOnly")}/>
    }</main>);
  `, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, outfile: "receipt-ui.js", platform: "browser", define: { "process.env.NODE_ENV": '"production"' }, plugins: [{ name: "receipt-image", setup(builder) { builder.onResolve({ filter: /^next\/image$/ }, () => ({ path: "next/image", namespace: "receipt-mock" })); builder.onLoad({ filter: /.*/, namespace: "receipt-mock" }, () => ({ contents: "import React from 'react'; export default function Image({unoptimized,fill,priority,...props}){return <img {...props}/>;}", loader: "tsx", resolveDir: process.cwd() })); } }] });
  const css = await readFile("app/globals.css", "utf8") + (bundle.outputFiles.find((file) => file.path.endsWith(".css"))?.text || "");
  const javascript = bundle.outputFiles.find((file) => file.path.endsWith(".js"))!.text;
  server = createServer((request, response) => { if (request.url === "/receipt-ui.js") { response.setHeader("content-type", "text/javascript"); response.end(javascript); } else { response.setHeader("content-type", "text/html"); response.end(`<html lang="es"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--font-geist-sans:Arial;--font-geist-mono:monospace}${css}</style><div id="root"></div><script src="/receipt-ui.js"></script></html>`); } });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done)); address = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
test.afterAll(async () => { if (server) await new Promise<void>((done) => server.close(() => done())); });

test("an Inventory-only reader can browse products and photos without requesting expense records", async ({ page }) => {
  const requests: string[] = [];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path === "/api/files") return route.fulfill({ contentType: "image/png", body: image });
    if (path === "/api/inventory") return route.fulfill({ json: { receipts: [{
      id: "receipt-fixture", title: "", reference: "", date: "", vendor: "", products: [
        { name: "Interruptor Decora", sku: "ABC-12", quantity: 2, unit: "und", unitPrice: 300, lineTotal: 600, currency: "CRC" },
      ],
    }], budgetLines: [] } });
    if (path === "/api/inventory/purchases") return route.fulfill({ json: { purchases: [{
      ...purchase, photos: [{ ...media, name: "Foto de pisos" }],
    }], budgetLines: [] } });
    return route.fulfill({ status: 403, json: { error: "Access denied" } });
  });
  await page.goto(`${address}/projects/synthetic-project/inventory?role=viewer&inventoryOnly=1`);
  const search = page.getByRole("searchbox", { name: "Buscar en Inventario" });
  await search.fill("Interruptor");
  await expect(page.getByRole("heading", { name: "Interruptor Decora" })).toBeVisible();
  await expect(page.getByText("SKU · ABC-12")).toBeVisible();
  await expect(page.getByRole("link", { name: /comprobante/i })).toHaveCount(0);
  await search.fill("Materiales para pisos");
  await page.getByRole("img", { name: "Materiales para pisos" }).click();
  const detail = page.getByRole("dialog", { name: "Materiales para pisos" });
  await expect(detail.getByRole("img", { name: "Foto de pisos" })).toBeVisible();
  await expect(detail.getByText("Comprobantes relacionados")).toHaveCount(0);
  await expect(detail.getByRole("button", { name: /registrar|editar|pagar/i })).toHaveCount(0);
  expect(requests.some((path) => path.startsWith("/api/expenses"))).toBe(false);
});

async function mockApi(page: Page, agreedTotal = 1000, options: {
  paymentsModelVersion?: 2; excelImport?: boolean; history?: boolean; linkedAmounts?: boolean; failFirstAnalysis?: boolean;
  beforeAnalysis?: (receiptId: string) => Promise<void>; loseFirstAnalysisResponse?: boolean; inventoryBudget?: boolean;
  failFirstNote?: boolean;
} = {}) {
  const calls: Array<{ path: string; method: string; body?: Record<string, unknown> }> = [];
  let payments: Array<Omit<typeof payment, "budgetLineId" | "purchaseId" | "documentId"> & {
    budgetLineId: string | null; purchaseId: string | null; documentId: string | null; currency?: "CRC" | "USD";
  }> = [structuredClone(payment)];
  let documents = Array.from({ length: 18 }, (_, index) => ({ ...receipt, id: `receipt-${index + 1}`, title: index ? `Comprobante de materiales con nombre largo ${index + 1}` : receipt.title }));
  let photos: InventoryPhoto[] = [];
  let failAnalysis = options.failFirstAnalysis;
  let loseAnalysisResponse = options.loseFirstAnalysisResponse;
  const inventoryLines = [
    { id: "bath", item: "Muebles de baño", chapter: "Baños" },
    { id: "tile", item: "Porcelanato / cerámica", chapter: "Pisos" },
  ];
  const assignments = new Map<string, string | null>();
  const notes = new Map<string, string>();
  let failNote = options.failFirstNote;
  if (options.excelImport) Object.assign(payments[0], { source: "excel-import", accountingMode: "historical-detail", budgetLineId: "import-line", purchaseId: null, payee: "", paymentDate: "", documentIds: [receipt.id] });
  if (options.history) payments = [
    { ...payment, id: "history-a", amount: 800, paymentDate: "2026-10-16", payee: "Anticipo municipal" },
    { ...payment, id: "history-b", amount: 400, paymentDate: "2026-09-28", payee: "Planos" },
    { ...payment, id: "history-c", amount: 200, paymentDate: "2026-09-20", payee: "Instalaciones" },
    { ...payment, id: "history-d", amount: 200, paymentDate: "2026-08-23", payee: "Visualización" },
  ].map((item) => ({ ...item, budgetLineId: "import-line", budgetLineLabel: "Servicios de diseño", purchaseId: null, accountingMode: "historical-detail", documentIds: [receipt.id] }));
  if (options.linkedAmounts) {
    payments = [
      { ...payment, id: "lower", amount: 125.5, documentId: receipt.id },
      { ...payment, id: "higher", amount: 900.75, documentIds: [receipt.id] },
      { ...payment, id: "usd", amount: 2000, documentIds: [receipt.id], currency: "USD" },
    ];
    documents[1] = { ...documents[1], amount: 1000 };
  }
  await page.route("**/api/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === "/api/files") return route.fulfill({ contentType: "image/png", body: image });
    const json = request.headers()["content-type"]?.includes("application/json") ? request.postDataJSON() : undefined;
    if (request.method() !== "GET") calls.push({ path, method: request.method(), body: json });
    if (path === "/api/inventory/photos") {
      if (request.method() === "POST") {
        const names = [...(request.postDataBuffer()?.toString().matchAll(/filename="([^"]+)"/g) || [])];
        photos = [...photos, ...names.map(([, name]) => ({
          id: name, name, size: image.length, contentType: "image/png", createdAt: "2026-10-15",
        }))];
        return route.fulfill({ status: 201, json: { photos } });
      }
      if (request.method() === "DELETE") {
        const id = new URL(request.url()).searchParams.get("photoId");
        photos = photos.filter((photo) => photo.id !== id);
        return route.fulfill({ json: { photos } });
      }
      return route.fulfill({ contentType: "image/png", body: image });
    }
    if (path === "/api/inventory") {
      if (request.method() === "PATCH") {
        const key = `${json.receiptId}:${json.product}`;
        if (typeof json.notes === "string") {
          if (failNote) { failNote = false; return route.fulfill({ status: 503, json: { error: "No se pudo guardar la nota" } }); }
          notes.set(key, json.notes.trim());
          return route.fulfill({ json: { notes: json.notes.trim() } });
        }
        assignments.set(key, json.budgetLineId);
        return route.fulfill({ json: { budgetLineId: json.budgetLineId } });
      }
      if (request.method() === "POST") {
        await options.beforeAnalysis?.(json.receiptId);
        if (failAnalysis) { failAnalysis = false; return route.fulfill({ status: 503, json: { error: "Análisis no disponible" } }); }
        documents = documents.map((item) => item.id === json.receiptId ? { ...item, inventoryProductCount: 1 } : item);
        if (loseAnalysisResponse) {
          loseAnalysisResponse = false;
          return route.fulfill({ status: 504, contentType: "text/html", body: "<h1>Gateway timeout</h1>" });
        }
        return route.fulfill({ json: { count: 1 } });
      }
      if (request.method() === "DELETE") {
        const id = new URL(request.url()).searchParams.get("receiptId");
        documents = documents.map((item) => item.id === id ? { ...item, inventoryProductCount: 0 } : item);
        return route.fulfill({ json: { ok: true } });
      }
      return route.fulfill({ json: { budgetLines: options.inventoryBudget ? inventoryLines : [], receipts: documents.filter((item) => item.inventoryProductCount).map((item) => ({
        id: item.id, title: item.title, reference: "FAC-19", vendor: "Ferretería", date: "2026-10-15",
        products: options.inventoryBudget
          ? [
            { name: "Gabinete con lavabo", sku: "G-1", quantity: 1, unit: "", unitPrice: 450, lineTotal: 450, currency: "CRC", notes: notes.get(`${item.id}:0`), budgetLineId: assignments.has(`${item.id}:0`) ? assignments.get(`${item.id}:0`) : "bath" },
            { name: "Porcelanato blanco", sku: "P-1", quantity: 3, unit: "", unitPrice: 100, lineTotal: 300, currency: "CRC", notes: notes.get(`${item.id}:1`), budgetLineId: "tile" },
          ]
          : [{ name: "Junta de PVC", sku: "PVC-19", quantity: 3, unit: "unidades", unitPrice: 450, lineTotal: 1350, currency: "CRC", photos }],
      })) } });
    }
    if (path === "/api/expenses/documents") {
      if (request.method() === "POST") {
        const document = { ...receipt, id: "uploaded", title: "Comprobante nuevo.png" };
        documents = [...documents, document];
        return route.fulfill({ json: { id: document.id, document } });
      }
      if (request.method() === "PATCH") return route.fulfill({ json: { ok: true } });
      return route.fulfill({ json: { documents, purchases: [purchase] } });
    }
    if (path === "/api/expenses/purchases") return route.fulfill({ json: { purchases: [{ ...purchase, amount: agreedTotal }] } });
    if (path === "/api/expenses/payments") {
      if (request.method() === "POST") { payments = [...payments, { ...payment, ...json, id: "new-payment" }]; return route.fulfill({ json: { id: "new-payment" } }); }
      if (request.method() === "PATCH") { payments = payments.map((item) => item.id === json.id ? { ...item, ...json } : item); return route.fulfill({ json: { ok: true } }); }
      if (request.method() === "DELETE") { payments = payments.filter((item) => item.id !== new URL(request.url()).searchParams.get("id")); return route.fulfill({ json: { ok: true } }); }
      return route.fulfill({ json: { payments, completedLineIds: options.excelImport || options.history ? ["import-line"] : [], ...(options.paymentsModelVersion === 2 ? { paymentsModelVersion: 2 } : {}) } });
    }
    const total = options.excelImport || options.history ? payments.reduce((sum, item) => sum + item.amount, 0) : 0;
    return route.fulfill({ json: { expenses: options.excelImport || options.history ? [{ id: "import-line", budgetLineId: "import-line", description: "Importación de pisos", chapter: "Acabados", subcategory: "Pisos", vendor: "", amount: total, attachments: [] }] : [], budgetLines: options.excelImport || options.history ? [{ id: "import-line", item: "Importación de pisos", chapter: "Acabados", paid: total, supplier: "" }] : [], summary: { total } } });
  });
  return calls;
}

function openUnassignedPurchases(page: Page) {
  return page.getByRole("region", { name: "Compras registradas" }).getByRole("button", { name: /^Sin partida,/ }).click();
}

test("saves, edits and clears a single product note without losing the draft on failure", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 730 });
  await mockApi(page, 1000, { inventoryBudget: true, failFirstNote: true });
  await page.goto(`${address}/projects/synthetic-project/expenses?expenseTab=documents&expenseRecord=receipt-1`);
  await page.locator(".document-card").getByRole("checkbox", { name: "Agregar al inventario con IA" }).click();
  await page.locator(".document-card").getByRole("link", { name: "Ver inventario" }).click();

  const cabinet = page.locator(".inventory-product").filter({ has: page.getByRole("heading", { name: "Gabinete con lavabo" }) });
  const tile = page.locator(".inventory-product").filter({ has: page.getByRole("heading", { name: "Porcelanato blanco" }) });
  const disclosure = cabinet.locator("summary").filter({ hasText: /^(Agregar nota|Nota)$/ });
  const textbox = cabinet.getByRole("textbox", { name: "Nota del producto" });
  const save = cabinet.getByRole("button", { name: "Guardar nota" });
  const note = "Guardar en bodega.\nRevisar el sello antes de instalar.";
  await disclosure.click();
  await textbox.fill(note);
  await save.click();
  await expect(cabinet.getByRole("alert")).toContainText("No se pudo guardar la nota");
  await expect(textbox).toHaveValue(note);
  await save.click();
  await expect(cabinet.getByRole("status")).toHaveText("Nota guardada.");
  await expect(tile.locator("summary")).toHaveText("Agregar nota");
  await assertNoOverflow(page);

  await page.reload();
  await disclosure.click();
  await expect(textbox).toHaveValue(note);
  await textbox.fill("Borrador");
  await cabinet.getByRole("button", { name: "Cancelar" }).click();
  await expect(disclosure).toBeFocused();
  await disclosure.click();
  await expect(textbox).toHaveValue(note);
  await textbox.fill("Listo para instalar.");
  await save.click();
  await expect(cabinet.getByRole("status")).toHaveText("Nota guardada.");
  const editorUrl = page.url();
  const viewerUrl = new URL(editorUrl);
  viewerUrl.searchParams.set("role", "viewer");
  await page.goto(viewerUrl.href);
  await disclosure.click();
  await expect(cabinet.getByText("Listo para instalar.")).toBeVisible();
  await expect(textbox).toHaveCount(0);
  await expect(tile.locator("summary")).toHaveCount(0);

  await page.goto(editorUrl);
  await disclosure.click();
  await textbox.clear();
  await save.click();
  await expect(cabinet.getByRole("status")).toHaveText("Nota eliminada.");
  await page.reload();
  await expect(disclosure).toHaveText("Agregar nota");
});

test("opens folders in layers and searches all 320 products on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  const budgetLines = [
    { id: "lighting", item: "Lámparas y accesorios de iluminación interior y exterior", chapter: "Iluminación" },
    { id: "ventilation", item: "Ventilación", chapter: "Iluminación" },
  ];
  const receipts = Array.from({ length: 4 }, (_, batch) => ({
    id: `bulk-${batch}`, title: `Factura de materiales ${batch + 1}`, reference: `FAC-${batch + 1}`, vendor: "Proveedor de prueba", date: "",
    products: Array.from({ length: 80 }, (_, index) => {
      const number = batch * 80 + index + 1;
      return {
        name: `Producto de revisión ${number}`, sku: `CAT-${String(number).padStart(4, "0")}`,
        quantity: 1, unit: "unidad", unitPrice: 150, lineTotal: 150, currency: "CRC",
        budgetLineId: number <= 250 ? "lighting" : number <= 300 ? "ventilation" : null,
      };
    }),
  }));
  await page.route("**/api/inventory", (route) => route.fulfill({ json: { receipts, budgetLines } }));
  await page.goto(`${address}/projects/synthetic-project/inventory`);

  const list = page.getByRole("region", { name: "Productos comprados" });
  const chapter = list.getByRole("button", { name: "Iluminación, 300 registros" });
  const line = list.getByRole("button", { name: /^Lámparas y accesorios.*250 registros$/ });
  const cards = list.locator(".inventory-product");
  await expect(chapter).toHaveAttribute("aria-expanded", "false");
  await expect(list.getByRole("button", { name: "Sin partida, 20 registros" })).toBeVisible();
  await expect(line).toHaveCount(0);
  await expect(cards).toHaveCount(0);

  await chapter.focus();
  await page.keyboard.press("Enter");
  await expect(chapter).toHaveAttribute("aria-expanded", "true");
  await expect(line).toHaveAttribute("aria-expanded", "false");
  await line.click();
  await expect(cards).toHaveCount(18);
  await list.getByRole("button", { name: "Ver 18 más" }).click();
  await expect(cards).toHaveCount(36);
  await assertNoOverflow(page);

  const search = page.getByRole("searchbox", { name: "Buscar en Inventario" });
  await search.fill("producto de revision");
  await expect(chapter).toHaveAttribute("aria-expanded", "true");
  await expect(line).toHaveAttribute("aria-expanded", "false");
  await expect(cards).toHaveCount(0);
  await search.fill("cat-0319");
  await expect(cards).toHaveCount(1);
  await expect(list.getByRole("heading", { name: "Producto de revisión 319" })).toBeVisible();
  await expect(list.getByRole("button", { name: "Sin partida, 1 registro" })).toHaveAttribute("aria-expanded", "true");
  await search.clear();
  await expect(chapter).toHaveAttribute("aria-expanded", "true");
  await expect(line).toHaveAttribute("aria-expanded", "true");
  await chapter.click();
  await expect(cards).toHaveCount(0);
  await page.setViewportSize({ width: 844, height: 390 });
  await assertNoOverflow(page);
});

test("keeps Expenses usable and tracks each receipt during slow Inventory analysis", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const analysis = Promise.withResolvers<void>();
  const calls = await mockApi(page, 1000, { beforeAnalysis: (id) => id === receipt.id ? analysis.promise : Promise.resolve() });
  await page.goto(address);
  const card = page.locator(".document-card").filter({ hasText: receipt.title });
  const otherCard = page.locator(".document-card").filter({ has: page.getByRole("heading", { name: "Comprobante de materiales con nombre largo 2", exact: true }) });
  const check = card.getByRole("checkbox", { name: "Agregar al inventario con IA" });
  try {
    await check.click();
    await expect(card.getByRole("status")).toContainText("La IA está analizando este comprobante");
    await expect(check).toBeChecked();
    await expect(check).toBeDisabled();
    await expect(card.getByRole("button", { name: "Editar", exact: true })).toBeDisabled();
    const actions = page.locator(".expense-main-actions");
    await expect(actions.getByRole("button", { name: "Subir comprobantes" })).toBeEnabled();
    await actions.getByRole("button", { name: "Registrar pago" }).click();
    await expect(page.getByRole("dialog", { name: "Pago", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator(".expense-tabs").getByRole("button", { name: "Pagos" }).click();
    await page.locator(".expense-tabs").getByRole("button", { name: "Comprobantes" }).click();
    await expect(card.getByRole("status")).toContainText("La IA está analizando este comprobante");
    await otherCard.getByRole("checkbox").click();
    await expect(otherCard.getByRole("status")).toContainText("Se agregó 1 producto al Inventario.");
    await expect(card.getByRole("status")).toContainText("La IA está analizando este comprobante");
    await assertNoOverflow(page);
  } finally {
    analysis.resolve();
  }
  await expect(card.getByRole("status")).toContainText("Se agregó 1 producto al Inventario.");
  await expect(check).toBeEnabled();
  await expect(check).toBeChecked();
  await expect(card.getByRole("link", { name: "Ver inventario" })).toBeVisible();
  expect(calls.filter((call) => call.path === "/api/inventory" && call.method === "POST").map((call) => call.body?.receiptId)).toEqual([receipt.id, "receipt-2"]);
});

test("opens the exact receipt and groups mixed products by their own budget line", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockApi(page, 1000, { inventoryBudget: true });
  await page.goto(`${address}/projects/synthetic-project/expenses?expenseTab=documents&expenseRecord=receipt-1`);
  const card = page.locator(".document-card");
  await card.getByRole("checkbox", { name: "Agregar al inventario con IA" }).click();
  await card.getByRole("link", { name: "Ver inventario" }).click();
  const group = (name: string) => page.locator(".inventory-group").filter({ has: page.getByRole("heading", { name }) });
  const cabinet = page.locator(".inventory-product").filter({ hasText: "Gabinete con lavabo" });
  await expect(group("Muebles de baño 1").locator(".inventory-product")).toContainText("Gabinete con lavabo");
  await expect(group("Porcelanato / cerámica 1").locator(".inventory-product")).toContainText("Porcelanato blanco");
  await cabinet.getByRole("combobox", { name: "Partida del producto" }).selectOption("");
  await expect(group("Sin partida 1").locator(".inventory-product")).toContainText("Gabinete con lavabo");
  expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({ receiptId: receipt.id, product: 0, budgetLineId: null });
  await page.reload();
  await expect(group("Sin partida 1").locator(".inventory-product")).toContainText("Gabinete con lavabo");
  await assertNoOverflow(page);
});

test("restores the checkbox after a failed analysis and recognizes a saved import after a lost response", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const calls = await mockApi(page, 1000, { failFirstAnalysis: true, loseFirstAnalysisResponse: true });
  await page.goto(`${address}/projects/synthetic-project/expenses?expenseTab=documents&expenseRecord=receipt-1`);
  const card = page.locator(".document-card");
  const check = card.getByRole("checkbox", { name: "Agregar al inventario con IA" });
  await check.click();
  await expect(card.getByRole("status")).toHaveText("Análisis no disponible");
  await expect(check).toBeEnabled();
  await expect(check).not.toBeChecked();
  await expect(card.getByRole("link", { name: "Ver inventario" })).toHaveCount(0);
  await check.click();
  await expect(card.getByRole("status")).toHaveText("Se agregó 1 producto al Inventario.");
  await expect(check).toBeChecked();
  await expect(check).toBeEnabled();
  expect(calls.filter((call) => call.path === "/api/inventory" && call.method === "POST")).toHaveLength(2);
  await assertNoOverflow(page);
});

test("activates inventory on a saved receipt and confirms removal of its products", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockApi(page);
  await page.goto(`${address}/projects/synthetic-project/expenses?expenseTab=documents&expenseRecord=receipt-1`);
  const card = page.locator(".document-card");
  const check = card.getByRole("checkbox", { name: "Agregar al inventario con IA" });
  await expect(page.locator(".expense-tabs").getByRole("button", { name: /Productos/ })).toHaveCount(0);
  await expect(check).not.toBeChecked();
  await check.click();
  await expect(page.getByRole("status").filter({ hasText: "Se agregó 1 producto al Inventario." })).toBeVisible();
  await expect(check).toBeChecked();

  await card.getByRole("link", { name: "Ver inventario" }).click();
  await expect(page).toHaveURL(/inventory\?inventoryReceipt=receipt-1/);
  await expect(page.getByRole("heading", { name: "Productos de este comprobante" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Junta de PVC" })).toBeVisible();
  await expect(page.locator(".purchase-card")).toHaveCount(0);
  await page.getByRole("link", { name: "Ver todo el Inventario" }).click();
  await openUnassignedPurchases(page);
  await expect(page.locator(".purchase-card")).toContainText(purchase.title);
  const search = page.getByRole("searchbox", { name: "Buscar en Inventario" });
  await search.fill("Junta");
  await expect(page.locator(".purchase-card")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Junta de PVC" })).toBeVisible();
  await expect(page.getByText("3 unidades")).toBeVisible();
  await expect(page.getByText("Precio unitario")).toBeVisible();
  await assertNoOverflow(page);
  await page.reload();
  await page.getByRole("region", { name: "Productos comprados" }).getByRole("button", { name: /^Sin partida,/ }).click();
  await page.getByRole("link", { name: "Comprobante · FAC-19" }).click();
  await expect(check).toBeChecked();

  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("borrar del Inventario el producto");
    await dialog.dismiss();
  });
  await check.click();
  await expect(check).toBeChecked();
  expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(0);
  page.once("dialog", (dialog) => dialog.accept());
  await check.click();
  await expect(check).not.toBeChecked();
  await expect(card.getByRole("heading", { name: receipt.title })).toBeVisible();
  await page.goto(`${address}/projects/synthetic-project/inventory`);
  await expect(page.getByText(/Marcá «Agregar al inventario con IA»/)).toBeVisible();
});

test("adds multiple product photos, previews them on mobile and can leave the product without photos", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockApi(page);
  await page.goto(`${address}/projects/synthetic-project/expenses?expenseTab=documents&expenseRecord=receipt-1`);
  const card = page.locator(".document-card");
  await card.getByRole("checkbox", { name: "Agregar al inventario con IA" }).click();
  await card.getByRole("link", { name: "Ver inventario" }).click();
  const gallery = page.getByRole("region", { name: "Fotos de Junta de PVC" });
  await expect(gallery.getByRole("button", { name: "Agregar fotos" })).toBeVisible();
  await expect(gallery.getByRole("img")).toHaveCount(0);
  await gallery.locator('input[type="file"]').setInputFiles(
    ["frente.png", "lateral.png"].map((name) => ({ name, mimeType: "image/png", buffer: image })),
  );
  await expect(gallery.getByRole("img")).toHaveCount(2);
  expect(calls.filter((call) => call.path === "/api/inventory/photos" && call.method === "POST")).toHaveLength(1);
  await page.reload();
  await gallery.getByRole("button", { name: "Ver lateral.png" }).click();
  const preview = page.getByRole("dialog", { name: "lateral.png" });
  await expect(preview.getByRole("img", { name: "lateral.png" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await assertNoOverflow(page);
  const readerUrl = new URL(page.url());
  readerUrl.searchParams.set("role", "viewer");
  const editorUrl = page.url();
  await page.goto(readerUrl.href);
  await expect(gallery.getByRole("img")).toHaveCount(2);
  await expect(gallery.getByRole("button", { name: /Agregar fotos|Quitar/ })).toHaveCount(0);
  await page.goto(editorUrl);
  for (const name of ["frente.png", "lateral.png"]) {
    page.once("dialog", (dialog) => dialog.accept());
    const remove = gallery.getByRole("button", { name: `Quitar ${name}` });
    await remove.click();
    await expect(remove).toHaveCount(0);
  }
  await page.reload();
  await expect(page.getByRole("heading", { name: "Junta de PVC" })).toBeVisible();
  await expect(gallery.getByRole("img")).toHaveCount(0);
});

test("retries analysis of an uploaded receipt without uploading it again", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const calls = await mockApi(page, 1000, { failFirstAnalysis: true });
  await page.goto(`${address}/projects/synthetic-project/inventory`);
  await page.getByRole("link", { name: "Subir comprobante" }).click();
  const dialog = page.getByRole("dialog", { name: "Comprobante" });
  const check = dialog.getByRole("checkbox", { name: "Agregar al inventario con IA" });
  await expect(check).not.toBeChecked();
  await check.check();
  await dialog.locator('input[type="file"]').setInputFiles({ name: "Factura.png", mimeType: "image/png", buffer: image });
  await dialog.getByRole("button", { name: "Guardar comprobante" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Comprobante guardado.");
  await expect(check).toBeChecked();
  await dialog.getByRole("button", { name: "Guardar comprobante" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Se agregó 1 producto al Inventario." })).toBeVisible();
  expect(calls.filter((call) => call.path === "/api/expenses/documents" && call.method === "POST")).toHaveLength(1);
  expect(calls.filter((call) => call.path === "/api/inventory" && call.method === "POST").map((call) => call.body)).toEqual([
    { receiptId: "uploaded" }, { receiptId: "uploaded" },
  ]);
  await assertNoOverflow(page);
});

test("adds only the newly uploaded receipt to inventory when recording a payment", async ({ page }) => {
  const calls = await mockApi(page);
  await page.goto(address);
  await page.getByRole("button", { name: "Registrar pago", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Pago", exact: true });
  await dialog.locator('input[name="expense-payment-crc-amount"]').fill("250");
  await dialog.getByRole("button", { name: "Elegir comprobantes existentes" }).click();
  await dialog.getByRole("button", { name: receipt.title, exact: true }).click();
  await dialog.getByRole("checkbox", { name: "Agregar al inventario con IA los productos de comprobantes nuevos" }).check();
  await dialog.locator('input[type="file"]').setInputFiles({ name: "Factura.png", mimeType: "image/png", buffer: image });
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Se agregó 1 producto al Inventario." })).toBeVisible();
  expect(calls.map((call) => call.path)).toEqual(["/api/expenses/documents", "/api/expenses/payments", "/api/inventory"]);
  expect(calls[1].body).toMatchObject({ amount: 250, documentIds: [receipt.id, "uploaded"] });
  expect(calls[2].body).toEqual({ receiptId: "uploaded" });
});

test("keeps imported v2 payments visible and edits or deletes the same record from the combined view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockApi(page, 1000, { paymentsModelVersion: 2, excelImport: true });
  await page.goto(address);
  await page.getByRole("button", { name: "Partidas pagadas", exact: true }).click();
  const card = page.locator(".paid-line");
  await card.locator(":scope > summary").click();
  await expect(card).toContainText("Pago de Excel sin detalle");
  await expect(card.getByRole("checkbox")).toHaveCount(0);
  await expect(card).not.toContainText("El importe histórico de Excel ya está incluido");
  await expect(card.locator(".payment-list .payment-item")).toHaveCount(1);
  await card.getByRole("button", { name: "Editar", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Pago", exact: true });
  await expect(form.getByRole("heading", { name: "Pago de Excel sin detalle", exact: true })).toBeVisible();
  await expect(form.getByLabel("Fecha", { exact: true })).toHaveValue("");
  await expect(form.getByRole("combobox", { name: "Aplicación al presupuesto", exact: true })).toHaveCount(0);
  await expect(form.getByLabel("Comprobantes de este pago", { exact: true })).toContainText(receipt.title);
  await form.locator('input[name="expense-payment-crc-amount"]').fill("350");
  await expect(form.getByRole("status", { name: "Pagado después de guardar", exact: true })).toHaveText("₡350");
  await form.getByRole("button", { name: "Guardar pago", exact: true }).click();
  await expect(form).toHaveCount(0);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ method: "PATCH", path: "/api/expenses/payments", body: { id: payment.id, amount: 350, paymentDate: "", documentIds: [receipt.id], paymentsModelVersion: 2 } });
  expect(calls[0].body).not.toHaveProperty("accountingMode");
  const saved = page.locator(".payment-item").filter({ hasText: "Pago de Excel sin detalle" });
  await expect(saved).toContainText("₡350");
  page.once("dialog", (dialog) => dialog.accept());
  await saved.getByRole("button", { name: "Eliminar", exact: true }).click();
  await expect(saved).toHaveCount(0);
  expect(calls).toHaveLength(2);
  expect(calls[1]).toMatchObject({ method: "DELETE", path: "/api/expenses/payments", body: { paymentsModelVersion: 2 } });
  await assertNoOverflow(page);
});

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
  test(`selects receipts and autosaves an unassigned payment on upload at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport); const calls = await mockApi(page); await page.goto(address);
    await page.getByRole("button", { name: "Registrar pago", exact: true }).first().click(); const dialog = page.getByRole("dialog", { name: "Pago", exact: true });
    await dialog.locator('input[name="expense-payment-crc-amount"]').fill("250"); await dialog.getByRole("button", { name: "Elegir comprobantes existentes", exact: true }).click();
    const photo = dialog.getByRole("button", { name: receipt.title, exact: true }); await photo.click(); await expect(photo).toHaveAttribute("aria-pressed", "true"); await expect(photo.locator("img")).toHaveAttribute("src", media.thumbnailUrl);
    expect(calls).toEqual([]);
    const fields = dialog.locator(".expense-form-fields"); await fields.evaluate((element) => { element.scrollTop = element.scrollHeight; }); await dialog.locator(".expense-receipt-picker-grid").evaluate((element) => { element.scrollTop = element.scrollHeight; });
    const save = dialog.getByRole("button", { name: "Guardar pago", exact: true }); await expect(save).toBeInViewport(); await expect(dialog.getByRole("button", { name: "Cancelar", exact: true })).toBeInViewport();
    expect(await dialog.locator(".expense-form").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true); await assertNoOverflow(page);
    await page.screenshot({ path: testInfo.outputPath(`payment-receipts-${viewport.width}.png`), fullPage: true });
    await dialog.locator('input[type="file"]').setInputFiles({ name: "Comprobante nuevo.png", mimeType: "image/png", buffer: image }); await expect(dialog).toHaveCount(0);
    const paymentCalls = calls.filter((call) => call.path === "/api/expenses/payments"); expect(paymentCalls).toHaveLength(1); expect(paymentCalls[0].body).toMatchObject({ amount: 250, budgetLineId: null, purchaseId: null, documentIds: [receipt.id, "uploaded"] }); expect(calls.filter((call) => call.path === "/api/expenses/documents")).toHaveLength(1);
    await expect(page.locator(".payment-ledger")).toContainText("Comprobante nuevo.png"); await assertNoOverflow(page);
    const saved = page.locator(".payment-item").filter({ hasText: "Comprobante nuevo.png" });
    await saved.getByRole("button", { name: "Editar", exact: true }).click();
    await dialog.locator('input[name="expense-payment-crc-amount"]').fill("275");
    await dialog.getByRole("button", { name: "Guardar pago", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(calls.at(-1)).toMatchObject({ method: "PATCH", body: { id: "new-payment", amount: 275, documentIds: [receipt.id, "uploaded"] } });
  });
}

test("searches linked amounts, suggests the highest same-currency amount, and saves the user's edit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockApi(page, 1000, { linkedAmounts: true });
  await page.goto(address);
  await page.locator(".expenses-page header").getByRole("button", { name: "Registrar pago", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Pago", exact: true });
  const amount = dialog.locator('input[name="expense-payment-crc-amount"]');
  await dialog.getByRole("button", { name: "Elegir comprobantes existentes", exact: true }).click();
  const search = dialog.getByLabel("Buscar comprobantes", { exact: true });
  const linked = dialog.getByRole("button", { name: receipt.title, exact: true });
  await search.fill("₡125,50");
  await expect(dialog.locator(".expense-receipt-picker-grid li")).toHaveCount(1);
  await expect(linked).toContainText("900,75");
  await linked.click();
  await expect(amount).toHaveValue("900.75");
  await search.fill("1,000");
  const other = dialog.getByRole("button", { name: "Comprobante de materiales con nombre largo 2", exact: true });
  await other.click();
  await expect(amount).toHaveValue("1000");
  await other.click();
  await expect(amount).toHaveValue("900.75");
  await amount.fill("875.25");
  await other.click();
  await expect(amount).toHaveValue("875.25");
  await dialog.getByRole("button", { name: "Guardar pago", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(calls).toHaveLength(1);
  expect(calls[0].body).toMatchObject({ amount: 875.25, documentIds: [receipt.id, "receipt-2"] });
});

test("uploads without a payment and links the pending receipt to an existing unassigned payment", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); const calls = await mockApi(page); await page.goto(address); await page.getByRole("button", { name: "Subir comprobantes", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Comprobante", exact: true }); await expect(dialog).toContainText("No hace falta indicar monto, abono ni partida"); await expect(dialog.getByLabel("Partida", { exact: false })).toHaveCount(0);
  await dialog.locator('input[type="file"]').setInputFiles({ name: "Comprobante nuevo.png", mimeType: "image/png", buffer: image }); await dialog.getByRole("button", { name: "Guardar comprobante", exact: true }).click(); await expect(dialog).toHaveCount(0);
  expect(calls.map((call) => call.path)).toEqual(["/api/expenses/documents"]); const card = page.locator(".document-card").filter({ has: page.getByRole("heading", { name: "Comprobante nuevo.png", exact: true }) }); await expect(card).toContainText("Pendiente de vincular");
  await card.getByRole("button", { name: "Vincular a pago", exact: true }).click(); const chooser = page.getByRole("dialog", { name: "Vincular comprobante a un pago" }); await chooser.locator(".receipt-payment-options button").click(); await expect(chooser).toHaveCount(0);
  expect(calls[1].body).toMatchObject({ id: payment.id, amount: 400, budgetLineId: null, documentIds: ["uploaded"] }); await expect(card).toContainText("En 1 pago");
});

test("shows total and within-objective spending in Expenses and preserves the selected item scope", async ({ page }) => {
  await mockApi(page, 1000, { paymentsModelVersion: 2 });
  await page.route("**/api/expenses", (route) => route.fulfill({ json: {
    expenses: [], budgetLines: [{ id: "gift", item: "Acabado regalado", chapter: "Acabados", paid: 30, outsideObjective: true }],
    currency: "CRC", summary: { total: 130 },
    spending: { total: 150, withinObjective: 100, outsideObjective: 30, unassigned: 20 },
  } }));
  await page.goto(`${address}/projects/synthetic-project/expenses?expenseTab=payments`);
  const project = page.getByRole("group", { name: "Gasto del proyecto" });
  await expect(project.locator("div").filter({ hasText: "Gasto real total" })).toContainText("₡150");
  await expect(project.locator("div").filter({ hasText: "Gasto dentro del objetivo" })).toContainText("₡100");

  await page.goto(`${address}/projects/synthetic-project/expenses?expenseTab=payments&budgetLine=gift`);
  const item = page.getByRole("group", { name: "Gasto de esta partida" });
  await expect(item.locator("div").filter({ hasText: "Gasto real total" })).toContainText("₡30");
  await expect(item.locator("div").filter({ hasText: "Gasto dentro del objetivo" })).toContainText("₡0");
});

test("adds a file and links an existing receipt from a saved payment detail", async ({ page }) => {
  const calls = await mockApi(page, 1000, { paymentsModelVersion: 2 });
  await page.goto(`${address}/projects/synthetic-project/expenses?expenseTab=payments`);
  const paymentButton = page.getByRole("button", { name: `Ver pago ${payment.payee}`, exact: true });
  await paymentButton.click();
  const detail = page.getByRole("dialog", { name: "Detalle del pago" });
  await expect(detail.getByRole("heading", { name: "Compra asociada", exact: true })).toHaveCount(0);
  await detail.getByRole("button", { name: "Agregar o asociar comprobante", exact: true }).click();

  const form = page.getByRole("dialog", { name: "Pago", exact: true });
  await expect(form.getByRole("button", { name: "Elegir comprobantes existentes", exact: true })).toBeFocused();
  await form.getByRole("button", { name: receipt.title, exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await form.getByRole("button", { name: "Subir comprobantes nuevos", exact: true }).click();
  await (await chooser).setFiles({ name: "Comprobante nuevo.png", mimeType: "image/png", buffer: image });
  await form.getByRole("button", { name: "Guardar pago", exact: true }).click();

  await expect(form).toHaveCount(0);
  expect(calls.filter((call) => call.path === "/api/expenses/payments")).toMatchObject([{
    method: "PATCH",
    body: { id: payment.id, amount: payment.amount, purchaseId: payment.purchaseId, documentIds: [receipt.id, "uploaded"] },
  }]);
  await paymentButton.click();
  await expect(detail).toContainText(receipt.title);
  await expect(detail).toContainText("Comprobante nuevo.png");
});

test("settles a purchase with its own remaining balance", async ({ page }) => {
  const calls = await mockApi(page); await page.goto(`${address}/projects/synthetic-project/inventory`); await openUnassignedPurchases(page); await page.locator(".purchase-card").getByRole("button", { name: "Pagar saldo", exact: true }).click(); const dialog = page.getByRole("dialog", { name: "Pago", exact: true });
  await expect(dialog.locator('input[name="expense-payment-crc-amount"]')).toHaveValue("600"); await expect(dialog.getByLabel("Partida (opcional)")).toHaveValue(""); await dialog.getByRole("button", { name: "Guardar pago", exact: true }).click();
  expect(calls[0].body).toMatchObject({ purchaseId: purchase.id, amount: 600, budgetLineId: null, paymentKind: "settlement" });
});

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
  test(`records a manual full payment without a purchase at ${viewport.width}x${viewport.height}`, async ({ browser }, testInfo) => {
    const context = await browser.newContext({ viewport, hasTouch: viewport.width < 1000, isMobile: viewport.width < 1000 });
    const page = await context.newPage();
    try {
      const calls = await mockApi(page); await page.goto(address);
      await page.getByRole("button", { name: "Registrar pago", exact: true }).first().click();
      const dialog = page.getByRole("dialog", { name: "Pago", exact: true });
      const kind = dialog.getByRole("combobox", { name: "Tipo de pago", exact: true });
      const amount = dialog.locator('input[name="expense-payment-crc-amount"]');
      await expect(kind.locator('option[value="settlement"]')).toBeEnabled();
      await expect(kind.locator('option[value="settlement"]')).toHaveText("Pago total");
      await kind.selectOption("settlement");
      await expect(amount).toHaveValue("");
      await expect(dialog).toContainText("Sin compra vinculada se usa el monto ingresado.");
      await amount.fill("250");
      await kind.selectOption("partial"); await expect(amount).toHaveValue("250");
      await kind.selectOption("settlement"); await expect(amount).toHaveValue("250");
      await dialog.getByLabel("Descripción (opcional)", { exact: true }).fill("Pago total manual");
      await dialog.getByRole("button", { name: "Elegir comprobantes existentes", exact: true }).click();
      await dialog.getByRole("button", { name: receipt.title, exact: true }).click();
      const save = dialog.getByRole("button", { name: "Guardar pago", exact: true });
      await expect(save).toBeInViewport(); await assertNoOverflow(page);
      await kind.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`manual-full-payment-${viewport.width}.png`) });
      await save.click(); await expect(dialog).toHaveCount(0);
      const paymentCalls = calls.filter((call) => call.path === "/api/expenses/payments");
      expect(paymentCalls).toHaveLength(1);
      expect(paymentCalls[0].body).toMatchObject({ amount: 250, paymentKind: "settlement", purchaseId: null, budgetLineId: null, documentIds: [receipt.id] });
      const row = page.locator(".payment-item").filter({ hasText: "Pago total manual" });
      await expect(row.getByText("Pago total", { exact: true })).toBeVisible();
      await expect(row).not.toContainText("Pago de saldo");
      await row.getByRole("button", { name: "Editar", exact: true }).click();
      await expect(kind).toHaveValue("settlement"); await expect(amount).toHaveValue("250");
      await expect(dialog.getByLabel("Comprobantes de este pago", { exact: true })).toContainText(receipt.title);
      await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
    } finally { await context.close(); }
  });
}

test("uses a purchase balance only while that purchase is linked to the full payment", async ({ page }) => {
  const calls = await mockApi(page); await page.goto(address);
  await page.getByRole("button", { name: "Registrar pago", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Pago", exact: true });
  const kind = dialog.getByRole("combobox", { name: "Tipo de pago", exact: true }), amount = dialog.locator('input[name="expense-payment-crc-amount"]');
  await amount.fill("250"); await kind.selectOption("settlement"); await expect(amount).toHaveValue("250");
  const linkedPurchase = dialog.getByLabel("Compra (opcional)");
  await linkedPurchase.selectOption(purchase.id);
  await expect(kind.locator('option[value="settlement"]')).toHaveText("Pago de saldo");
  await expect(amount).toHaveValue("600");
  await linkedPurchase.selectOption("");
  await expect(kind.locator('option[value="settlement"]')).toHaveText("Pago total");
  await expect(amount).toHaveValue("600");
  await expect(dialog).toContainText("Sin compra vinculada se usa el monto ingresado.");
  await dialog.getByRole("button", { name: "Guardar pago", exact: true }).click();
  expect(calls[0].body).toMatchObject({ amount: 600, purchaseId: null, paymentKind: "settlement" });
});

for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
  test(`native touch scrolls payment fields at ${viewport.width}x${viewport.height}`, async ({ page, context }) => {
    await page.setViewportSize(viewport); await mockApi(page); await page.goto(address);
    await page.getByRole("button", { name: "Registrar pago", exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: "Pago", exact: true }), fields = dialog.locator(".expense-form-fields");
    const bounds = await fields.boundingBox(); expect(bounds).not.toBeNull();
    const x = bounds!.x + bounds!.width - 10, startY = bounds!.y + bounds!.height - 22, endY = bounds!.y + 22;
    const session = await context.newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: startY }] });
    for (let step = 1; step <= 8; step++) await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: startY + (endY - startY) * step / 8 }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => fields.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(dialog.getByRole("button", { name: "Guardar pago", exact: true })).toBeInViewport();
    await assertNoOverflow(page); await session.detach();
  });
}

async function assertNoOverflow(page: Page) {
  const overflow = await page.locator("body *").evaluateAll((elements) => elements.filter((element) => element.getBoundingClientRect().right > innerWidth + 1).map((element) => ({ tag: element.tagName, cls: element.className, width: element.getBoundingClientRect().width, right: element.getBoundingClientRect().right, text: element.textContent?.slice(0, 90) })).slice(0, 14));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), JSON.stringify(overflow)).toBe(true);
}

test("preserves an exact decimal settlement and turns a smaller edited amount into an installment", async ({ page }) => {
  const calls = await mockApi(page, 1000.75); await page.goto(`${address}/projects/synthetic-project/inventory`);
  await openUnassignedPurchases(page);
  await page.locator(".purchase-card").getByRole("button", { name: "Pagar saldo", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Pago", exact: true });
  await expect(dialog.locator('input[name="expense-payment-crc-amount"]')).toHaveValue("600.75");
  await dialog.getByRole("button", { name: "Guardar pago", exact: true }).click();
  expect(calls[0].body).toMatchObject({ purchaseId: purchase.id, amount: 600.75, paymentKind: "settlement" });

  // A new isolated API fixture gives the second scenario its original balance.
  await page.unroute("**/api/**"); const partialCalls = await mockApi(page, 1000.75); await page.reload();
  await openUnassignedPurchases(page);
  await page.locator(".purchase-card").getByRole("button", { name: "Pagar saldo", exact: true }).click();
  await dialog.locator('input[name="expense-payment-crc-amount"]').fill("300.25");
  await expect(dialog.getByLabel("Tipo de pago")).toHaveValue("partial");
  await dialog.getByRole("button", { name: "Guardar pago", exact: true }).click();
  expect(partialCalls[0].body).toMatchObject({ amount: 300.25, paymentKind: "partial" });
});


for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
  test(`preserves all reviewed payment details in the new expenses UI at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const calls = await mockApi(page, 1000, { history: true });
    await page.goto(`${address}/projects/synthetic-project/expenses?budgetLine=import-line&role=viewer`);
    await expect(page.locator(".expense-tabs .active")).toContainText("Pagos");
    await expect(page.locator(".payment-item")).toHaveCount(4);
    await expect(page.locator(".expense-total")).toContainText(/1[.,\s]600/);
    const row = page.locator(".payment-item").filter({ hasText: "Planos" });
    await expect(row).toContainText("2026-09-28");
    await expect(row).toContainText("₡400");
    await expect(row.getByRole("button", { name: "Ver comprobantes de Planos", exact: true })).toHaveText(/1 comprobante/);
    await row.getByRole("button", { name: "Ver pago Planos", exact: true }).click();
    const details = page.getByRole("dialog", { name: "Detalle del pago", exact: true });
    await expect(details).toContainText("2026-09-28");
    await expect(details).toContainText(receipt.title);
    await expect(details.getByRole("button", { name: "Editar pago", exact: true })).toHaveCount(0);
    await details.getByRole("button", { name: "Cerrar", exact: true }).click();
    await expect(row.getByRole("button", { name: "Ver pago Planos", exact: true })).toBeFocused();
    await page.getByRole("button", { name: "Partidas pagadas", exact: true }).click();
    await expect(page.locator(".paid-line")).toHaveAttribute("open", "");
    await expect(page.locator(".paid-line")).toContainText("Detalle histórico revisado");
    await expect(page.locator(".paid-line .payment-item")).toHaveCount(4);
    await page.reload();
    await expect(page.locator(".paid-line .payment-item")).toHaveCount(4);
    await assertNoOverflow(page);
    if (viewport.width === 390) await page.screenshot({ path: testInfo.outputPath("reviewed-payment-history.png"), fullPage: true });
    expect(calls).toEqual([]);
  });
}
