import { randomUUID } from "node:crypto";
import type { Part } from "@google/genai";
import { FieldValue } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { requireTabAccess } from "@/lib/auth";
import { cleanExpenseNotes } from "@/lib/expense-records";
import { firestore, projectBucket } from "@/lib/firebase-admin";
import { geminiConfigured } from "@/lib/gemini";
import { MAX_INVENTORY_NOTE_LENGTH, type InventoryBudgetLine, type InventoryReceipt, type ReceiptInventory } from "@/lib/inventory";
import { inferInventoryBudgetLine } from "@/lib/inventory-budget";
import { extractReceiptInventory, InventorySubtotalMismatch } from "@/lib/inventory-extraction";
import { deleteInventoryPhotos } from "@/lib/inventory-photo-storage";
import { getInventoryBudgetCatalogue, inventoryReceiptTarget, inventoryReceiptData, listInventoryReceiptRecords, validInventoryId } from "@/lib/inventory-store";
import { DOCUMENTS } from "@/lib/project";
import { documentKey, ragFolderState, resolveRagSource } from "@/lib/rag-sources";

const privateHeaders = { "Cache-Control": "private, no-store" };
const maxBytes = 50 * 1024 * 1024;
const directTypes = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
const convertedTypes = new Set(["image/avif", "image/gif"]);

class InventoryError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

function receiptBudgetLinks(data: FirebaseFirestore.DocumentData): string[] {
  return [data.budgetLineId, ...(Array.isArray(data.budgetLineIds) ? data.budgetLineIds : [])].filter((id): id is string => typeof id === "string" && Boolean(id));
}

async function inventoryBudgetLines(actor: NonNullable<Awaited<ReturnType<typeof requireTabAccess>>>): Promise<InventoryBudgetLine[]> {
  if (actor.role !== "admin" && !actor.permissions?.budget) return [];
  return getInventoryBudgetCatalogue(actor.projectId);
}

function listEntry({ id, data, inventory }: Awaited<ReturnType<typeof listInventoryReceiptRecords>>[number], budgetLines: InventoryBudgetLine[]): InventoryReceipt {
  const links = receiptBudgetLinks(data);
  const products = inventory.products.map((product) => ({
    ...product,
    budgetLineId: product.budgetLineId === undefined ? inferInventoryBudgetLine(product.name, budgetLines, links)
      : budgetLines.some((line) => line.id === product.budgetLineId) ? product.budgetLineId : null,
  }));
  return { ...inventory, id, title: String(data.title || data.fileName || "Comprobante"), products };
}

function failure(error: unknown) {
  if (error instanceof InventoryError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof InventorySubtotalMismatch) {
    return NextResponse.json({ error: "La suma de los productos no coincide con el subtotal del comprobante. Revisá si se ven todos los artículos y volvé a analizarlo." }, { status: 422 });
  }
  return NextResponse.json({ error: "No se pudo analizar el comprobante. Intentá de nuevo." }, { status: 503 });
}

export async function GET() {
  const actor = await requireTabAccess("inventory");
  if (!actor || actor.isPersonal) return NextResponse.json({ error: "Inventory access required" }, { status: 403 });
  const canViewBudget = actor.role === "admin" || actor.permissions?.budget;
  const canViewExpenses = actor.role === "admin" || actor.permissions?.expenses;
  const [receipts, budgetLines] = await Promise.all([
    listInventoryReceiptRecords(actor.projectId),
    getInventoryBudgetCatalogue(actor.projectId).catch(() => []),
  ]);
  const inventory = receipts.map((receipt) => listEntry(receipt, budgetLines))
    .map(({ id, date, vendor, reference, title, products, revision }) => ({
      id, date, vendor, products, revision,
      reference: canViewExpenses ? reference : "", title: canViewExpenses ? title : "",
    })).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
  const usedLines = new Set(inventory.flatMap(({ products }) => products.map(({ budgetLineId }) => budgetLineId)));
  return NextResponse.json({ receipts: inventory, budgetLines: canViewBudget ? budgetLines : budgetLines.filter(({ id }) => usedLines.has(id)) }, { headers: privateHeaders });
}

async function receiptParts(projectId: string, receiptId: string, fileIds: string[]): Promise<Part[]> {
  const bucket = projectBucket!;
  const [folders, files] = await Promise.all([
    ragFolderState(projectId),
    firestore.getAll(...fileIds.map((id) => firestore.collection(DOCUMENTS).doc(id))),
  ]);
  let totalBytes = 0;
  const sources = files.map((file) => {
    const data = file.data();
    const source = resolveRagSource(projectId, documentKey(file.id), data, folders);
    if (source?.section !== "expenses" || source.expenseReceiptId !== receiptId) {
      throw new InventoryError("Un archivo del comprobante ya no está disponible para analizar.", 409);
    }
    const mimeType = String(data?.contentType || "").toLowerCase();
    if (!directTypes.has(mimeType) && !convertedTypes.has(mimeType)) {
      throw new InventoryError("Usá imágenes o PDF para analizar el comprobante.", 415);
    }
    const size = Number(data?.size);
    if (!(size > 0 && size <= maxBytes)) throw new InventoryError("El archivo excede el límite de análisis o su tamaño es desconocido.", 413);
    totalBytes += size;
    return { objectKey: source.objectKey, mimeType };
  });
  if (totalBytes > maxBytes) throw new InventoryError("Los archivos de un comprobante pueden sumar hasta 50 MB para el análisis.", 413);
  const parts: Part[] = [];
  for (const { objectKey, mimeType } of sources) {
    if (directTypes.has(mimeType)) {
      parts.push({ fileData: { fileUri: `gs://${bucket.name}/${objectKey}`, mimeType } });
    } else {
      const [bytes] = await bucket.file(objectKey).download();
      const jpeg = await sharp(bytes, { limitInputPixels: 50_000_000 })
        .rotate().resize({ width: 2600, height: 4000, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
      parts.push({ inlineData: { mimeType: "image/jpeg", data: jpeg.toString("base64") } });
    }
  }
  return parts;
}

export async function POST(request: Request) {
  const actor = await requireTabAccess("inventory", ["admin", "editor"]);
  if (!actor || actor.isPersonal || actor.accessLinkId || (actor.role !== "admin" && !actor.permissions?.expenses)) {
    return NextResponse.json({ error: "Inventory and expenses editor access required" }, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  const target = inventoryReceiptTarget(body?.receiptId);
  if (!target) return NextResponse.json({ error: "Seleccioná un comprobante válido." }, { status: 400 });
  const { ref } = target;
  const attempt = randomUUID();
  let reserved = false;
  try {
    const folders = target.legacy ? await ragFolderState(actor.projectId) : undefined;
    const claim = await firestore.runTransaction(async (transaction) => {
      const receipt = inventoryReceiptData(target, (await transaction.get(ref)).data(), actor.projectId, folders);
      if (!receipt) throw new InventoryError("Comprobante no encontrado.", 404);
      const count = receipt.inventory?.products?.length as number | undefined;
      if (count) return { count };
      const fileIds: string[] = target.legacy ? [ref.id] : Array.isArray(receipt.fileIds) && receipt.fileIds.every(validInventoryId) ? receipt.fileIds : [];
      if (!fileIds.length) throw new InventoryError("Agregá un archivo para analizar el comprobante.", 400);
      if (Number(receipt.inventoryImport?.expiresAt) > Date.now()) {
        throw new InventoryError("Ya se está analizando este comprobante.", 409);
      }
      if (!projectBucket || !geminiConfigured()) throw new InventoryError("El análisis con IA no está disponible en este entorno.", 503);
      transaction.update(ref, { inventoryImport: { attempt, expiresAt: Date.now() + 180_000 } });
      return { fileIds, budgetLinks: receiptBudgetLinks(receipt) };
    });
    if (!claim.fileIds) return NextResponse.json({ count: claim.count });
    reserved = true;
    const [parts, budgetLines] = await Promise.all([
      receiptParts(actor.projectId, target.id, claim.fileIds),
      getInventoryBudgetCatalogue(actor.projectId).catch(() => []),
    ]);
    const inventory = await extractReceiptInventory(parts, AbortSignal.timeout(100_000), budgetLines, claim.budgetLinks);
    if (!inventory) throw new InventoryError("La IA no pudo leer los productos. Revisá la imagen o el PDF e intentá de nuevo.", 422);
    await firestore.runTransaction(async (transaction) => {
      const receipt = inventoryReceiptData(target, (await transaction.get(ref)).data(), actor.projectId, folders);
      if (receipt?.inventoryImport?.attempt !== attempt || (!target.legacy && JSON.stringify(receipt.fileIds) !== JSON.stringify(claim.fileIds))) {
        throw new InventoryError("El comprobante cambió durante el análisis. Revisalo antes de volver a intentarlo.", 409);
      }
      transaction.update(ref, { inventory: inventory.products.length ? { ...inventory, revision: attempt } : FieldValue.delete(), inventoryImport: FieldValue.delete() });
    });
    return NextResponse.json({ count: inventory.products.length });
  } catch (error) {
    if (reserved) await firestore.runTransaction(async (transaction) => {
      if ((await transaction.get(ref)).data()?.inventoryImport?.attempt === attempt) {
        transaction.update(ref, { inventoryImport: FieldValue.delete() });
      }
    }).catch(() => undefined);
    return failure(error);
  }
}

export async function PATCH(request: Request) {
  const actor = await requireTabAccess("inventory", ["admin", "editor"]);
  if (!actor || actor.isPersonal || actor.accessLinkId) {
    return NextResponse.json({ error: "Inventory editor access required" }, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  const target = inventoryReceiptTarget(body?.receiptId);
  const index = body?.product;
  const revision = body?.revision;
  const changesNote = body !== null && Object.hasOwn(body, "notes");
  const changesBudget = body !== null && Object.hasOwn(body, "budgetLineId");
  if (changesBudget && actor.role !== "admin" && !actor.permissions?.budget) {
    return NextResponse.json({ error: "Inventory editor and budget access required" }, { status: 403 });
  }
  if (!target || !Number.isInteger(index) || index < 0 || typeof revision !== "string" || (revision && !validInventoryId(revision)) || changesNote === changesBudget) {
    return failure(new InventoryError("Seleccioná un producto y un cambio válidos.", 400));
  }
  let change: { notes: string } | { budgetLineId: string | null };
  if (changesNote) {
    if (typeof body.notes !== "string" || body.notes.length > MAX_INVENTORY_NOTE_LENGTH) {
      return failure(new InventoryError(`La nota puede tener hasta ${MAX_INVENTORY_NOTE_LENGTH} caracteres.`, 400));
    }
    change = { notes: cleanExpenseNotes(body.notes, MAX_INVENTORY_NOTE_LENGTH) };
  } else {
    const budgetLineId = body.budgetLineId;
    if (budgetLineId !== null && (typeof budgetLineId !== "string" || !budgetLineId)) {
      return failure(new InventoryError("Seleccioná una partida válida.", 400));
    }
    change = { budgetLineId };
  }
  try {
    const folders = target.legacy ? await ragFolderState(actor.projectId) : undefined;
    if ("budgetLineId" in change && change.budgetLineId !== null && !(await inventoryBudgetLines(actor)).some((line) => line.id === change.budgetLineId)) {
      throw new InventoryError("La partida ya no está disponible en este proyecto.", 400);
    }
    await firestore.runTransaction(async (transaction) => {
      const receipt = inventoryReceiptData(target, (await transaction.get(target.ref)).data(), actor.projectId, folders);
      const current = receipt?.inventory as ReceiptInventory | undefined;
      if (!current || (current.revision || "") !== revision || !current.products[index]) {
        throw new InventoryError("El producto cambió. Actualizá el inventario.", 404);
      }
      const products = [...current.products];
      products[index] = { ...products[index], ...change };
      transaction.update(target.ref, { inventory: { ...current, products } });
    });
    return NextResponse.json(change, { headers: privateHeaders });
  } catch (error) {
    return error instanceof InventoryError ? failure(error) : NextResponse.json({
      error: changesNote ? "No se pudo guardar la nota del producto." : "No se pudo guardar la partida del producto.",
    }, { status: 503 });
  }
}

export async function DELETE(request: Request) {
  const actor = await requireTabAccess("inventory", ["admin", "editor"]);
  if (!actor || actor.isPersonal || actor.accessLinkId || (actor.role !== "admin" && !actor.permissions?.expenses)) {
    return NextResponse.json({ error: "Inventory and expenses editor access required" }, { status: 403 });
  }
  const target = inventoryReceiptTarget(new URL(request.url).searchParams.get("receiptId"));
  if (!target) return NextResponse.json({ error: "Seleccioná un comprobante válido." }, { status: 400 });
  const { ref } = target;
  try {
    const folders = target.legacy ? await ragFolderState(actor.projectId) : undefined;
    const photos = await firestore.runTransaction(async (transaction) => {
      const receipt = inventoryReceiptData(target, (await transaction.get(ref)).data(), actor.projectId, folders);
      if (!receipt) throw new InventoryError("Comprobante no encontrado.", 404);
      const inventory = receipt.inventory as ReceiptInventory | undefined;
      transaction.update(ref, { inventory: FieldValue.delete(), inventoryImport: FieldValue.delete() });
      return inventory?.products.flatMap((product) => product.photos || []) || [];
    });
    await deleteInventoryPhotos(actor.projectId, photos);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof InventoryError) return failure(error);
    return NextResponse.json({ error: "No se pudo quitar el comprobante del inventario." }, { status: 503 });
  }
}
