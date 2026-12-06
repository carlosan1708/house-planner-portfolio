import { firestore } from "./firebase-admin";
import { DOCUMENTS, EXPENSE_DOCUMENTS } from "./project";
import { documentKey, ragFolderState, resolveRagSource } from "./rag-sources";

export const validInventoryId = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,160}$/.test(id);

export function liveInventoryReceipt(data: FirebaseFirestore.DocumentData | undefined, projectId: string) {
  return data?.projectId === projectId && !data.deletedAt ? data : null;
}

export function inventoryReceiptTarget(id: unknown) {
  const legacy = typeof id === "string" && id.startsWith("legacy:");
  const key = legacy ? id.slice("legacy:".length) : id;
  if (!validInventoryId(key)) return null;
  return { id: String(id), legacy, ref: firestore.collection(legacy ? DOCUMENTS : EXPENSE_DOCUMENTS).doc(key) };
}

type ReceiptTarget = NonNullable<ReturnType<typeof inventoryReceiptTarget>>;
type FolderState = Awaited<ReturnType<typeof ragFolderState>>;

export function inventoryReceiptData(target: ReceiptTarget, data: FirebaseFirestore.DocumentData | undefined, projectId: string, folders?: FolderState) {
  const receipt = liveInventoryReceipt(data, projectId);
  if (!receipt || !target.legacy) return receipt;
  if (!folders?.invoiceFolderId || receipt.folderId !== folders.invoiceFolderId) return null;
  const source = resolveRagSource(projectId, documentKey(target.ref.id), receipt, folders);
  return source?.section === "expenses" && source.expenseReceiptId === target.id ? receipt : null;
}
