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
};
export type AgentAction = { invoice?: InvoiceReview; tool: ActionTool; fields: AgentFields; labels: Record<string, string> };
export type AgentOutcome = { tool: ActionTool; id: string; href?: string; status?: "sent" | "uncertain" };
export type AgentPending =
  | { kind: "review"; action: AgentAction; question: string }
  | { kind: "input"; question: string; options: { id: string; label: string; suggested?: boolean }[] }
  | { kind: "retry"; question: string }
  | { kind: "continue"; question: string };
export type ImageProgress = { stage: "reading" | "analyzing" | "generating" | "saving"; current?: number; total?: number };
export type AgentRunView = { id: string; revision: number; pending: AgentPending | null; completed: AgentOutcome[]; active: boolean; invoiceAttachment?: boolean; imageWorkflow?: boolean; imageProgress?: ImageProgress };
export type AgentView = { href: string; label: string };
export const AGENT_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export const AGENT_FILE_LIMIT = 8 * 1024 * 1024;
export type AgentUpload = { id: string; name: string };

const confirmationFeedback = {
  invoice_receipt_saved_sheet_unverified: {
    en: "Receipt saved. Drive is unverified. Retry to check the same operation. If the sheet changed, reconcile it manually before adding anything.",
    es: "Comprobante guardado. Falta verificar Drive. Reintentá para comprobar la misma operación. Si la hoja cambió, revisala antes de sumar importes.",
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
  // Older conversations can contain a saved error code followed by a source note.
  const firstParagraph = text.split("\n\n", 1)[0];
  if (!Object.hasOwn(confirmationFeedback, firstParagraph)) return text;
  return confirmationFeedback[firstParagraph as keyof typeof confirmationFeedback][language] + text.slice(firstParagraph.length);
}
