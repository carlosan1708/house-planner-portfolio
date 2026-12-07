import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireTabAccess } from "@/lib/auth";
import { EXPENSE_PHOTO_TYPES, MAX_EXPENSE_PHOTO_BYTES, expensePhotoThumbnail } from "@/lib/expense-photo";
import { projectBucket, firestore } from "@/lib/firebase-admin";
import { MAX_INVENTORY_PHOTOS, type InventoryPhoto, type ReceiptInventory } from "@/lib/inventory";
import { deleteInventoryPhotos, inventoryPhotoKey } from "@/lib/inventory-photo-storage";
import { inventoryReceiptData, inventoryReceiptTarget, validInventoryId } from "@/lib/inventory-store";
import { ragFolderState } from "@/lib/rag-sources";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const privateHeaders = { "Cache-Control": "private, no-store" };

class PhotoError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

function failure(error: unknown) {
  return error instanceof PhotoError
    ? NextResponse.json({ error: error.message }, { status: error.status })
    : NextResponse.json({ error: "No se pudo completar la operación con las fotos. Intentá de nuevo." }, { status: 503 });
}

async function photoContext(request: Request, projectId: string) {
  const params = new URL(request.url).searchParams;
  const target = inventoryReceiptTarget(params.get("receiptId"));
  const product = params.get("product");
  const revision = params.get("revision") || "";
  if (!target || !product || !/^\d{1,3}$/.test(product) || (revision && !validInventoryId(revision))) {
    throw new PhotoError("Producto no encontrado.", 404);
  }
  const index = Number(product);
  const folders = target.legacy ? await ragFolderState(projectId) : undefined;
  return {
    ref: target.ref,
    read(snapshot: FirebaseFirestore.DocumentSnapshot) {
      const inventory = inventoryReceiptData(target, snapshot.data(), projectId, folders)?.inventory as ReceiptInventory | undefined;
      if (!inventory || (inventory.revision || "") !== revision || !inventory.products[index]) {
        throw new PhotoError("Producto no encontrado. Actualizá el inventario.", 404);
      }
      return { inventory, photos: inventory.products[index].photos || [] };
    },
    withPhotos(inventory: ReceiptInventory, photos: InventoryPhoto[]) {
      const products = [...inventory.products];
      products[index] = { ...products[index], photos };
      return { ...inventory, products };
    },
    photoId: params.get("photoId"),
    thumbnail: params.get("preview") === "thumb",
  };
}

export async function GET(request: Request) {
  const actor = await requireTabAccess("inventory");
  if (!actor || actor.isPersonal) return NextResponse.json({ error: "Inventory access required" }, { status: 403 });
  if (!projectBucket) return failure(new PhotoError("El almacenamiento no está disponible.", 503));
  try {
    const context = await photoContext(request, actor.projectId);
    const photo = context.read(await context.ref.get()).photos.find(({ id }) => id === context.photoId && validInventoryId(id));
    if (!photo) throw new PhotoError("Foto no encontrada.", 404);
    const [bytes] = await projectBucket.file(inventoryPhotoKey(actor.projectId, photo.id, context.thumbnail)).download();
    return new Response(new Uint8Array(bytes), { headers: {
      ...privateHeaders, "Content-Type": context.thumbnail ? "image/webp" : photo.contentType,
      "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  const actor = await requireTabAccess("inventory", ["admin", "editor"]);
  if (!actor || actor.isPersonal || actor.accessLinkId) return NextResponse.json({ error: "Inventory editor access required" }, { status: 403 });
  const bucket = projectBucket;
  if (!bucket) return failure(new PhotoError("El almacenamiento no está disponible.", 503));
  const staged: InventoryPhoto[] = [];
  try {
    const context = await photoContext(request, actor.projectId);
    const current = context.read(await context.ref.get());
    const form = await request.formData().catch(() => { throw new PhotoError("No se recibieron las fotos.", 400); });
    const files = form.getAll("files").filter((item): item is File => item instanceof File);
    if (!files.length) throw new PhotoError("Seleccioná al menos una foto.", 400);
    if (files.length + current.photos.length > MAX_INVENTORY_PHOTOS) {
      throw new PhotoError(`Cada producto admite hasta ${MAX_INVENTORY_PHOTOS} fotos.`, 409);
    }
    if (files.some((file) => !EXPENSE_PHOTO_TYPES.has(file.type.toLowerCase()))) {
      throw new PhotoError("Las fotos deben ser JPEG, PNG, WebP o AVIF.", 415);
    }
    if (files.some((file) => file.size <= 0 || file.size > MAX_EXPENSE_PHOTO_BYTES)) {
      throw new PhotoError("Cada foto puede pesar hasta 15 MB.", 413);
    }
    if (files.reduce((sum, file) => sum + file.size, 0) > MAX_UPLOAD_BYTES) {
      throw new PhotoError("La selección puede pesar hasta 25 MB. Podés subir las fotos en varias tandas.", 413);
    }
    for (const file of files) {
      const bytes = Buffer.from(await file.arrayBuffer());
      const thumb = await expensePhotoThumbnail(bytes).catch(() => { throw new PhotoError("No se pudo leer una de las imágenes seleccionadas.", 415); });
      const photo = {
        id: randomUUID(), name: file.name.slice(0, 64) || "Foto",
        contentType: file.type.toLowerCase(), size: file.size, createdAt: new Date().toISOString(),
      };
      staged.push(photo);
      await bucket.file(inventoryPhotoKey(actor.projectId, photo.id, false)).save(bytes, { contentType: photo.contentType, resumable: false });
      await bucket.file(inventoryPhotoKey(actor.projectId, photo.id, true)).save(thumb, { contentType: "image/webp", resumable: false });
    }
    const photos = await firestore.runTransaction(async (transaction) => {
      const latest = context.read(await transaction.get(context.ref));
      const photos = [...latest.photos, ...staged];
      if (photos.length > MAX_INVENTORY_PHOTOS) {
        throw new PhotoError(`Cada producto admite hasta ${MAX_INVENTORY_PHOTOS} fotos.`, 409);
      }
      transaction.update(context.ref, { inventory: context.withPhotos(latest.inventory, photos) });
      return photos;
    });
    return NextResponse.json({ photos }, { status: 201, headers: privateHeaders });
  } catch (error) {
    await deleteInventoryPhotos(actor.projectId, staged);
    return failure(error);
  }
}

export async function DELETE(request: Request) {
  const actor = await requireTabAccess("inventory", ["admin", "editor"]);
  if (!actor || actor.isPersonal || actor.accessLinkId) return NextResponse.json({ error: "Inventory editor access required" }, { status: 403 });
  try {
    const context = await photoContext(request, actor.projectId);
    const result = await firestore.runTransaction(async (transaction) => {
      const latest = context.read(await transaction.get(context.ref));
      const removed = latest.photos.find(({ id }) => id === context.photoId);
      if (!removed) throw new PhotoError("Foto no encontrada.", 404);
      const photos = latest.photos.filter(({ id }) => id !== removed.id);
      transaction.update(context.ref, { inventory: context.withPhotos(latest.inventory, photos) });
      return { photos, removed };
    });
    await deleteInventoryPhotos(actor.projectId, [result.removed]);
    return NextResponse.json({ photos: result.photos }, { headers: privateHeaders });
  } catch (error) {
    return failure(error);
  }
}
