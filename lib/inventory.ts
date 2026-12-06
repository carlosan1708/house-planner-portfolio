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
  photos?: InventoryPhoto[];
};

export type ReceiptInventory = {
  vendor: string;
  date: string;
  reference: string;
  products: InventoryProduct[];
  revision?: string;
};

export type InventoryReceipt = ReceiptInventory & { id: string; title: string };

export const MAX_INVENTORY_PHOTOS = 12;

export function inventoryPhotosUrl(receiptId: string, productIndex: number, revision = "") {
  return `/api/inventory/photos?${new URLSearchParams({ receiptId, product: String(productIndex), revision })}`;
}
