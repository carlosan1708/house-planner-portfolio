"use client";

import { useRef, useState } from "react";
import { MAX_INVENTORY_NOTE_LENGTH } from "@/lib/inventory";

export default function InventoryProductNote({ note, language, canEdit, onSave }: {
  note: string;
  language: "en" | "es";
  canEdit: boolean;
  onSave: (value: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<"saved" | "error" | null>(null);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const tr = (en: string, es: string) => language === "es" ? es : en;
  const value = draft ?? note;

  if (!canEdit && !note) return null;
  const close = () => {
    setDraft(null);
    setFeedback(null);
    if (disclosure.current) disclosure.current.open = false;
    summary.current?.focus();
  };

  return <details className="inventory-product-note" ref={disclosure}>
    <summary ref={summary}>{note ? tr("Note", "Nota") : tr("Add note", "Agregar nota")}</summary>
    {canEdit ? <form onSubmit={async (event) => {
      event.preventDefault();
      if (busy || value.trim() === note) return;
      setBusy(true);
      setFeedback(null);
      try {
        await onSave(value);
        setDraft(null);
        setFeedback("saved");
      } catch {
        setFeedback("error");
      } finally {
        setBusy(false);
      }
    }}>
      <label>
        {tr("Product note", "Nota del producto")}
        <textarea value={value} maxLength={MAX_INVENTORY_NOTE_LENGTH} rows={3} disabled={busy}
          onChange={(event) => { setDraft(event.target.value); setFeedback(null); }} />
      </label>
      <div className="inventory-note-actions">
        <button type="submit" className="expense-primary" disabled={busy || value.trim() === note}>
          {busy ? tr("Saving…", "Guardando…") : tr("Save note", "Guardar nota")}
        </button>
        <button type="button" className="secondary-button" disabled={busy} onClick={close}>{tr("Cancel", "Cancelar")}</button>
      </div>
      {feedback === "saved" && <p role="status">{value.trim() ? tr("Note saved.", "Nota guardada.") : tr("Note removed.", "Nota eliminada.")}</p>}
      {feedback === "error" && <p role="alert">{tr("The note could not be saved. Try again.", "No se pudo guardar la nota. Intentá de nuevo.")}</p>}
    </form> : <p className="inventory-note-text">{note}</p>}
  </details>;
}
