import { projectBucket } from "./firebase-admin";
import type { InventoryPhoto } from "./inventory";
import { validInventoryId } from "./inventory-store";
import { projectStoragePrefix } from "./project";

export function inventoryPhotoKey(projectId: string, photoId: string, thumbnail: boolean) {
  return `${projectStoragePrefix(projectId)}/inventory-photos/${photoId}${thumbnail ? ".thumb.webp" : ""}`;
}

export async function deleteInventoryPhotos(projectId: string, photos: InventoryPhoto[]) {
  const bucket = projectBucket;
  if (!bucket) return;
  const ids = photos.map((photo) => photo.id).filter(validInventoryId);
  for (let index = 0; index < ids.length; index += 12) {
    const deleted = await Promise.allSettled(ids.slice(index, index + 12).flatMap((id) => [false, true].map((thumb) =>
      bucket.file(inventoryPhotoKey(projectId, id, thumb)).delete({ ignoreNotFound: true }),
    )));
    if (deleted.some((item) => item.status === "rejected")) console.warn("inventory_photo_cleanup_failed", { projectId });
  }
}
