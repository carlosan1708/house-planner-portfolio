"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { readJsonResponse } from "@/lib/api-client";
import type { ExpenseMedia } from "@/lib/expense-records";
import { MAX_INVENTORY_PHOTOS, type InventoryPhoto } from "@/lib/inventory";
import { uploadFormData, type UploadProgressState } from "@/lib/upload-progress";
import { MediaPreview } from "./ExpensesWorkspace";
import UploadProgress from "./UploadProgress";

export default function InventoryProductPhotos({ photos, endpoint, productName, language, canEdit, onChange }: {
  photos: InventoryPhoto[];
  endpoint: string;
  productName: string;
  language: "en" | "es";
  canEdit: boolean;
  onChange: (photos: InventoryPhoto[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<ExpenseMedia | null>(null);
  const [progress, setProgress] = useState<UploadProgressState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const tr = (en: string, es: string) => language === "es" ? es : en;
  const mediaUrl = (photoId: string) => `${endpoint}&photoId=${encodeURIComponent(photoId)}`;

  const add = async (files: File[]) => {
    if (busy || !files.length) return;
    setError("");
    if (photos.length + files.length > MAX_INVENTORY_PHOTOS) {
      setError(tr(`Each product can have up to ${MAX_INVENTORY_PHOTOS} photos.`, `Cada producto admite hasta ${MAX_INVENTORY_PHOTOS} fotos.`));
      return;
    }
    const form = new FormData();
    files.forEach((file) => form.append("files", file));
    setBusy(true);
    try {
      const result = await readJsonResponse<{ photos: InventoryPhoto[] }>(await uploadFormData(endpoint, form, { onProgress: setProgress }));
      onChange(result.photos);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("Photos could not be added.", "No se pudieron agregar las fotos."));
    } finally {
      setProgress(null);
      setBusy(false);
    }
  };

  const remove = async (photo: InventoryPhoto) => {
    if (busy || !window.confirm(tr(`Remove “${photo.name}” from this product?`, `¿Quitar «${photo.name}» de este producto?`))) return;
    setBusy(true); setError("");
    try {
      const result = await readJsonResponse<{ photos: InventoryPhoto[] }>(await fetch(mediaUrl(photo.id), { method: "DELETE" }));
      onChange(result.photos);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("The photo could not be removed.", "No se pudo quitar la foto."));
    } finally {
      setBusy(false);
    }
  };

  if (!canEdit && !photos.length) return null;
  return <section className="inventory-photo-gallery" aria-label={tr(`Photos of ${productName}`, `Fotos de ${productName}`)}>
    {photos.length > 0 && <ul>{photos.map((photo) => {
      const previewUrl = mediaUrl(photo.id);
      const thumbnailUrl = `${previewUrl}&preview=thumb`;
      return <li key={photo.id}>
        <button type="button" className="inventory-photo-preview" aria-label={tr(`View ${photo.name}`, `Ver ${photo.name}`)} onClick={() => setPreview({ ...photo, isImage: true, previewUrl, thumbnailUrl })}>
          <Image unoptimized loading="lazy" src={thumbnailUrl} width={180} height={138} alt={photo.name} />
        </button>
        {canEdit && <button type="button" className="inventory-photo-remove" disabled={busy} aria-label={tr(`Remove ${photo.name}`, `Quitar ${photo.name}`)} onClick={() => void remove(photo)}>×</button>}
      </li>;
    })}</ul>}
    {canEdit && <>
      <input ref={input} hidden type="file" accept="image/jpeg,image/png,image/webp,image/avif" multiple onChange={(event) => {
        const files = Array.from(event.currentTarget.files || []);
        event.currentTarget.value = "";
        void add(files);
      }} />
      {photos.length < MAX_INVENTORY_PHOTOS && <button type="button" className="secondary-button" disabled={busy} onClick={() => input.current?.click()}>
        {tr("Add photos", "Agregar fotos")}
      </button>}
      <UploadProgress progress={progress} language={language} error={Boolean(error)} />
      {error && <p role="alert">{error}</p>}
    </>}
    {preview && <MediaPreview media={preview} language={language} close={() => setPreview(null)} />}
  </section>;
}
