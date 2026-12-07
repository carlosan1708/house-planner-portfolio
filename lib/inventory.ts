export type InventoryPhoto = {
  id: string;
  name: string;
  contentType: string;
  size: number;
  createdAt: string;
};

export type InventoryProduct = {
  name: string;
  sku: string;
  quantity: number | null;
  unit: string;
  unitPrice: number | null;
  lineTotal: number | null;
  currency: string;
  budgetLineId?: string | null;
  photos?: InventoryPhoto[];
  notes?: string;
};

export type ReceiptInventory = {
  vendor: string;
  date: string;
  reference: string;
  products: InventoryProduct[];
  revision?: string;
};

export type InventoryReceipt = ReceiptInventory & { id: string; title: string };

export type InventoryBudgetLine = { id: string; item: string; chapter: string };

export function inventoryGroups<T>(items: T[], groupId: (item: T) => string | null, budgetLines: InventoryBudgetLine[], locale: string) {
  const labels = new Map(budgetLines.map((line) => [line.id, line]));
  const groups = new Map<string | null, { line: InventoryBudgetLine | null; items: T[] }>();
  for (const item of items) {
    const line = labels.get(groupId(item) || "") || null;
    const id = line?.id ?? null;
    if (!groups.has(id)) groups.set(id, { line, items: [] });
    groups.get(id)!.items.push(item);
  }
  return [...groups.values()].sort((left, right) =>
    left.line && right.line ? left.line.chapter.localeCompare(right.line.chapter, locale) || left.line.item.localeCompare(right.line.item, locale)
      : left.line ? -1 : right.line ? 1 : 0);
}

export const MAX_INVENTORY_PHOTOS = 12;
export const MAX_INVENTORY_NOTE_LENGTH = 1_000;

export function inventoryPhotosUrl(receiptId: string, productIndex: number, revision = "") {
  return `/api/inventory/photos?${new URLSearchParams({ receiptId, product: String(productIndex), revision })}`;
}
