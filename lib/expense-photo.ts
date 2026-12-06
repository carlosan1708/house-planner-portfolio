import sharp from "sharp";

export const EXPENSE_PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
export const MAX_EXPENSE_PHOTO_BYTES = 15 * 1024 * 1024;

export function expensePhotoThumbnail(bytes: Buffer) {
  return sharp(bytes, { limitInputPixels: 50_000_000 }).rotate()
    .resize(720, 540, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
}
