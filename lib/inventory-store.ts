import { firestore } from "./firebase-admin";
import type { ReceiptInventory } from "./inventory";
import { DOCUMENTS, EXPENSE_DOCUMENTS } from "./project";
import { documentKey, ragFolderState, resolveRagSource } from "./rag-sources";
import { loadOfficialWorkbook } from "./workbook-store";
import { readBudgetLines } from "./workbook";

export async function getInventoryBudgetCatalogue(projectId: string) {
  const { workbook } = await loadOfficialWorkbook(projectId, { skipGoogleSync: true });
  return readBudgetLines(workbook).map(({ id, item, chapter }) => ({ id, item, chapter }));
}

export const validInventoryId = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,160}$/.test(id);

export function isInventoryPurchasePhoto(data: FirebaseFirestore.DocumentData) {
  const imageTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"];
  return data.source === "expense_purchase" && data.mediaRole === "product_photo" && validInventoryId(data.purchaseId)
    && imageTypes.includes(data.contentType) && !data.deletedAt && !data.encrypted && !data.encryptionCleanupPending;
}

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

export async function listInventoryReceiptRecords(projectId: string, transaction?: FirebaseFirestore.Transaction) {
  function read(query: FirebaseFirestore.Query) {
    return transaction ? transaction.get(query) : query.get();
  }
  const [receipts, folders] = await Promise.all([
    read(firestore.collection(EXPENSE_DOCUMENTS).where("projectId", "==", projectId)),
    ragFolderState(projectId),
  ]);
  const legacy = folders.invoiceFolderId ? await read(firestore.collection(DOCUMENTS)
    .where("projectId", "==", projectId).where("folderId", "==", folders.invoiceFolderId)) : null;
  const records = [
    ...receipts.docs.map((doc) => ({ id: doc.id, ref: doc.ref, data: liveInventoryReceipt(doc.data(), projectId) })),
    ...(legacy?.docs.map((doc) => {
      const id = `legacy:${doc.id}`;
      return { id, ref: doc.ref, data: inventoryReceiptData({ id, legacy: true, ref: doc.ref }, doc.data(), projectId, folders) };
    }) || []),
  ];
  return records.flatMap(({ id, ref, data }) => {
    const inventory = data?.inventory as ReceiptInventory | undefined;
    return data && inventory && Array.isArray(inventory.products) && inventory.products.length ? [{ id, ref, data, inventory }] : [];
  });
}
