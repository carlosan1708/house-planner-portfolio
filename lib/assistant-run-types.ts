export const ACTION_TOOLS = ["createPurchase", "recordPayment", "attachReceipt", "saveDriveInvoice", "createReminder", "sendReminderConfirmation"] as const;
export type ActionTool = typeof ACTION_TOOLS[number];
export type AgentFields = Record<string, string | number | null>;
export type InvoiceChange = {
  budgetLineId: string; label: string; tab: string; sheetId: number; row: number; column: number;
  nameColumn: number; details: string[];
  address: string; before: number; amount: number; after: number;
};
export type InvoiceReview = {
  fileId: string; version: string; analysisId: string; fingerprint: string; changes: InvoiceChange[];
  paymentDate?: string;
  replaces?: { id: string; operationId: string };
};
export type AgentAction = { invoice?: InvoiceReview; tool: ActionTool; fields: AgentFields; labels: Record<string, string> };
export type RunFields = { answer?: string; lineName?: string; paymentDate?: string; confirmedPaid?: boolean; receiptConfirmation?: string; fields?: AgentFields };
export const needsReceiptConfirmation = (action: AgentAction | null) =>
  action?.tool === "saveDriveInvoice" || (action?.tool === "attachReceipt" && !action.fields.receiptId);
export type AgentOutcome = {
  tool: ActionTool; id: string; href?: string; status?: "sent" | "uncertain";
  invoicePayment?: {
    reference: string; vendor: string; paymentDate: string; currency: string; amount: number;
    parts: { label: string; amount: number; line: string }[];
  };
};
export type AgentPending =
  | { kind: "review"; action: AgentAction; question: string }
  | { kind: "input"; question: string; options: { id: string; label: string; suggested?: boolean }[] }
  | { kind: "retry"; question: string; receiptAction?: AgentAction; savedInvoice?: { vendor: string; reference: string; documentDate: string; amount: number; currency: string; parents: string[] }; driveIssue?: "changed" | "readonly" | "payment" }
  | { kind: "unavailable"; question: string }
  | { kind: "continue"; question: string };
export type ImageProgress = { stage: "reading" | "analyzing" | "generating" | "saving"; current?: number; total?: number };
export type AgentRunView = { id: string; revision: number; pending: AgentPending | null; completed: AgentOutcome[]; active: boolean; receiptConfirmation?: string; invoiceAttachment?: boolean; invoicePlanning?: boolean; imageWorkflow?: boolean; imageProgress?: ImageProgress };
export type AgentView = { href: string; label: string; existingReceipt?: boolean };
export const AGENT_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export const AGENT_FILE_LIMIT = 8 * 1024 * 1024;
export type AgentUpload = { id: string; name: string };

const confirmationFeedback = {
  invoice_edit_required: {
    en: "The app needs edit access to the linked sheet. Nothing was saved. Resume the review once access is granted.",
    es: "La aplicación necesita permiso de edición en la hoja vinculada. No guardé cambios. Cuando tenga acceso, retomá la revisión.",
  },
  invoice_sheets_disabled: {
    en: "The Google Sheets API is disabled. Ask the app administrator to enable it, then resume the review. Nothing was saved.",
    es: "La API de Google Sheets está desactivada. Pedile al administrador de la aplicación que la habilite y luego retomá la revisión. No guardé cambios.",
  },
  invoice_read_limited: {
    en: "Google couldn't read the sheet right now. Wait a few seconds and resume the review. Nothing was saved.",
    es: "Google no pudo leer la hoja en este momento. Esperá unos segundos y retomá la revisión. No guardé cambios.",
  },
  invoice_link_mismatch: {
    en: "The linked sheet does not have a matching applied budget analysis. Check the link and analysis. Nothing was saved.",
    es: "La hoja vinculada no tiene un análisis aplicado que coincida. Revisá el vínculo y el análisis. No guardé cambios.",
  },
  invoice_analysis_unavailable: {
    en: "I couldn't read the saved budget analysis. Resume the review when it's available. Nothing was saved.",
    es: "No pude leer el análisis guardado del presupuesto. Retomá la revisión cuando esté disponible. No guardé cambios.",
  },
  invoice_check_budget_row: {
    en: "I couldn't verify a unique budget row with an editable spending amount. Check the row and its spending cell. Nothing was saved.",
    es: "No pude confirmar una partida única con un gasto editable. Revisá la fila y que Gasto sea un número o esté vacío. No guardé cambios.",
  },
  invoice_preview_unavailable: {
    en: "I couldn't prepare the invoice preview. Nothing was saved. You can resume the review.",
    es: "No pude preparar la vista previa de la factura. No guardé cambios. Podés retomar la revisión.",
  },
  invoice_payment_pending: {
    es: "Drive y el comprobante están guardados. Falta verificar el pago en la aplicación.",
    en: "Drive and the receipt are saved. The payment in the app still needs verification.",
  },
  invoice_payment_duplicate: {
    es: "Encontré un posible pago duplicado. Revisá Pagos antes de continuar.",
    en: "I found a possible duplicate payment. Check Payments before continuing.",
  },
  invoice_receipt_saved_sheet_unverified: {
    en: "Receipt saved. Drive is unverified. Retry to check the same operation. If the sheet changed, reconcile it manually before adding anything.",
    es: "Comprobante guardado. Falta verificar Drive. Reintentá para comprobar la misma operación. Si la hoja cambió, revisala antes de sumar importes.",
  },
  invoice_receipt_saved_sheet_changed: {
    en: "Receipt saved. The sheet changed after approval. Check spending before making further changes.",
    es: "Comprobante guardado. La hoja cambió después de la aprobación. Revisá el gasto antes de hacer otros cambios.",
  },
  invoice_receipt_saved_sheet_readonly: {
    en: "Receipt saved. The app needs edit access to the sheet.",
    es: "Comprobante guardado. La aplicación necesita permiso de edición en la hoja.",
  },
  invoice_duplicate: {
    en: "This invoice is already registered. Check Receipts and Drive.",
    es: "Esta factura ya está registrada. Revisá Comprobantes y Drive.",
  },
  invoice_changed: {
    en: "The sheet or a record changed. Review again before saving.",
    es: "La hoja o un dato cambió. Revisá de nuevo antes de guardar.",
  },
  invoice_check_drive: {
    en: "Could not verify the linked Drive sheet. Check access and retry.",
    es: "No se pudo verificar la hoja vinculada. Revisá el acceso a Drive y reintentá.",
  },
  invoice_receipt_failed: {
    en: "Could not save the receipt. The sheet was not updated.",
    es: "No se pudo guardar el comprobante. La hoja sigue sin cambios.",
  },
  invoice_sheet_busy: {
    en: "The sheet is busy. Retry shortly.",
    es: "La hoja está en uso. Reintentá en unos segundos.",
  },
  email_unavailable: {
    en: "Your reminder was saved. Email is currently unavailable. You can retry sending the confirmation.",
    es: "Guardamos el recordatorio. El correo no está disponible en este momento. Podés reintentar el envío de la confirmación.",
  },
  email_rejected: {
    en: "Your reminder was saved. The confirmation email could not be sent. You can retry sending it.",
    es: "Guardamos el recordatorio. No se pudo enviar el correo de confirmación. Podés reintentar el envío.",
  },
} as const;

export function formatAssistantActionFeedback(text: string, language: "en" | "es") {
  // Old duplicate checks could have matched a reservation alone.
  if (text === "La factura ya está registrada. Revisá Comprobantes y Drive antes de continuar." ||
      text === "This invoice is already registered. Check Receipts and Drive.") {
    return language === "es"
      ? "Se detectó una posible coincidencia anterior. Esta revisión no guardó nada ni verificó el gasto en Drive."
      : "A possible earlier match was found. This review saved nothing and did not verify spending in Drive.";
  }
  // Older conversations can contain a saved error code followed by a source note.
  const firstParagraph = text.split("\n\n", 1)[0];
  if (!Object.hasOwn(confirmationFeedback, firstParagraph)) return text;
  return confirmationFeedback[firstParagraph as keyof typeof confirmationFeedback][language] + text.slice(firstParagraph.length);
}
