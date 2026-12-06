import { randomUUID } from "node:crypto";
import type { Part } from "@google/genai";
import { FieldValue } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { requireTabAccess } from "@/lib/auth";
import { firestore, projectBucket } from "@/lib/firebase-admin";
import { geminiConfigured } from "@/lib/gemini";
import type { InventoryReceipt, ReceiptInventory } from "@/lib/inventory";
import { extractReceiptInventory, InventorySubtotalMismatch } from "@/lib/inventory-extraction";
import { deleteInventoryPhotos } from "@/lib/inventory-photo-storage";
import { inventoryReceiptTarget, inventoryReceiptData, liveInventoryReceipt, validInventoryId } from "@/lib/inventory-store";
import { DOCUMENTS, EXPENSE_DOCUMENTS } from "@/lib/project";
import { documentKey, ragFolderState, resolveRagSource } from "@/lib/rag-sources";

const privateHeaders = { "Cache-Control": "private, no-store" };
const maxBytes = 50 * 1024 * 1024;
const directTypes = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
const convertedTypes = new Set(["image/avif", "image/gif"]);

class InventoryError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

function listEntry(id: string, data: FirebaseFirestore.DocumentData | null): InventoryReceipt[] {
  const result = data?.inventory as ReceiptInventory | undefined;
  return result?.products?.length ? [{ ...result, id, title: String(data?.title || data?.fileName || "Comprobante") }] : [];
}

function failure(error: unknown) {
  if (error instanceof InventoryError) return NextResponse.json({ error: error.message }, { status: error.status });
  if (error instanceof InventorySubtotalMismatch) {
    return NextResponse.json({ error: "La suma de los productos no coincide con el subtotal del comprobante. Revisá si se ven todos los artículos y volvé a analizarlo." }, { status: 422 });
  }
  return NextResponse.json({ error: "No se pudo analizar el comprobante. Intentá de nuevo." }, { status: 503 });
}

export async function GET() {
  const actor = await requireTabAccess("expenses");
  if (!actor || actor.isPersonal) return NextResponse.json({ error: "Expenses access required" }, { status: 403 });
  const [receipts, folders] = await Promise.all([
    firestore.collection(EXPENSE_DOCUMENTS).where("projectId", "==", actor.projectId).get(),
    ragFolderState(actor.projectId),
  ]);
  const legacy = folders.invoiceFolderId ? await firestore.collection(DOCUMENTS)
    .where("projectId", "==", actor.projectId).where("folderId", "==", folders.invoiceFolderId).get() : null;
  const inventory = [
    ...receipts.docs.flatMap((doc) => listEntry(doc.id, liveInventoryReceipt(doc.data(), actor.projectId))),
    ...(legacy?.docs.flatMap((doc) => {
      const id = `legacy:${doc.id}`;
      return listEntry(id, inventoryReceiptData({ id, legacy: true, ref: doc.ref }, doc.data(), actor.projectId, folders));
    }) || []),
  ].sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
  return NextResponse.json({ receipts: inventory }, { headers: privateHeaders });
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
  const actor = await requireTabAccess("expenses", ["admin", "editor"]);
  if (!actor || actor.isPersonal || actor.accessLinkId) return NextResponse.json({ error: "Expenses editor access required" }, { status: 403 });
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
      return { fileIds };
    });
    if (!claim.fileIds) return NextResponse.json({ count: claim.count });
    reserved = true;
    const parts = await receiptParts(actor.projectId, target.id, claim.fileIds);
    const inventory = await extractReceiptInventory(parts, AbortSignal.timeout(100_000));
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

export async function DELETE(request: Request) {
  const actor = await requireTabAccess("expenses", ["admin", "editor"]);
  if (!actor || actor.isPersonal || actor.accessLinkId) return NextResponse.json({ error: "Expenses editor access required" }, { status: 403 });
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
