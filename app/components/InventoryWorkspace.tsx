"use client";

import { useEffect, useState } from "react";
import { readJsonResponse } from "@/lib/api-client";
import { inventoryPhotosUrl, type InventoryPhoto, type InventoryReceipt } from "@/lib/inventory";
import { buildWorkspacePath, workspacePathWithLanguage } from "@/lib/workspace-navigation";
import ExpensesWorkspace from "./ExpensesWorkspace";
import InventoryProductPhotos from "./InventoryProductPhotos";
import "./inventory.css";

type State = { receipts: InventoryReceipt[] } | { error: true };

type InventoryProps = {
  projectId: string; mode: "demo" | "real"; language: "en" | "es"; canUpload: boolean;
};

export default function InventoryWorkspace(props: InventoryProps & { canViewBudget?: boolean }) {
  const { projectId, mode, language, canUpload, canViewBudget } = props;
  const path = buildWorkspacePath({ projectId, section: "expenses", budgetScope: null });
  const upload = workspacePathWithLanguage(`${path}?expenseTab=documents&newDocument=1`, language);
  return <div className="inventory-workspace">
    {canUpload && mode === "real" && <div className="inventory-toolbar"><a className="secondary-button link-button" href={upload}>{language === "es" ? "Subir comprobante" : "Upload receipt"}</a></div>}
    <ExpensesWorkspace mode={mode} projectId={projectId} language={language} isOwner={canUpload} canViewBudget={canViewBudget}
      renderInventoryProducts={(query) => <ReceiptInventoryProducts {...props} query={query} />} />
  </div>;
}

function ReceiptInventoryProducts({ projectId, mode, language, canUpload, query }: InventoryProps & { query: string }) {
  const [state, setState] = useState<State | null>(null);
  const [attempt, setAttempt] = useState(0);
  const tr = (en: string, es: string) => language === "es" ? es : en;
  const locale = tr("en-US", "es-CR");
  useEffect(() => {
    if (mode === "demo") return;
    const controller = new AbortController();
    void fetch("/api/inventory", { cache: "no-store", signal: controller.signal })
      .then((response) => readJsonResponse<{ receipts: InventoryReceipt[] }>(response))
      .then((data) => { if (!controller.signal.aborted) setState(data); })
      .catch(() => { if (!controller.signal.aborted) setState({ error: true }); });
    return () => controller.abort();
  }, [projectId, mode, attempt]);

  const path = buildWorkspacePath({ projectId, section: "expenses", budgetScope: null });
  const receiptLink = (params: Record<string, string>) => workspacePathWithLanguage(
    `${path}?${new URLSearchParams({ expenseTab: "documents", ...params })}`, language,
  );
  const money = (amount: number, currency: string) => new Intl.NumberFormat(locale, currency ? { style: "currency", currency, currencyDisplay: "code" } : { maximumFractionDigits: 2 }).format(amount);
  const updatePhotos = (receipt: InventoryReceipt, index: number, photos: InventoryPhoto[]) => {
    setState((current) => current && "receipts" in current ? {
      receipts: current.receipts.map((item) => item.id === receipt.id && item.revision === receipt.revision
        ? { ...item, products: item.products.map((product, position) => position === index ? { ...product, photos } : product) }
        : item),
    } : current);
  };
  if (mode === "demo") return null;
  if (!state) return <p role="status">{tr("Loading inventory…", "Cargando inventario…")}</p>;
  if ("error" in state) return <section className="inventory-workspace"><p role="alert">{tr("Inventory could not be loaded.", "No se pudo cargar el inventario.")}</p><button className="secondary-button" onClick={() => { setState(null); setAttempt(attempt + 1); }}>{tr("Retry", "Reintentar")}</button></section>;
  const search = query.trim().toLocaleLowerCase(locale);
  const rows = state.receipts.flatMap((receipt) => receipt.products.flatMap((product, index) =>
    [product.name, product.sku, receipt.vendor, receipt.reference, receipt.title].some((value) => value.toLocaleLowerCase(locale).includes(search))
      ? [{ receipt, product, index }] : [],
  ));

  return <section className="inventory-workspace" aria-label={tr("Purchased products", "Productos comprados")}>
    <h2 className="inventory-section-title">{tr("Products from receipts", "Productos de comprobantes")}</h2>
    {rows.length ? <ul className="inventory-products">{rows.map(({ receipt, product, index }) => (
      <li key={`${receipt.id}-${receipt.revision || ""}-${index}`} className="inventory-product">
        <div>
          <h3>{product.name}</h3>
          {product.sku && <p>SKU · {product.sku}</p>}
          {receipt.vendor && <p>{receipt.vendor}</p>}
          {receipt.date && <time dateTime={receipt.date}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${receipt.date}T00:00:00Z`))}</time>}
        </div>
        <dl>
          {product.quantity !== null && <div><dt>{tr("Quantity", "Cantidad")}</dt><dd>{product.quantity.toLocaleString(locale, { maximumFractionDigits: 8 })} {product.unit}</dd></div>}
          {product.unitPrice !== null && <div><dt>{tr("Unit price", "Precio unitario")}</dt><dd>{money(product.unitPrice, product.currency)}</dd></div>}
          {product.lineTotal !== null && <div><dt>{tr("Line total", "Total de la línea")}</dt><dd>{money(product.lineTotal, product.currency)}</dd></div>}
        </dl>
        <InventoryProductPhotos
          photos={product.photos || []} endpoint={inventoryPhotosUrl(receipt.id, index, receipt.revision)}
          productName={product.name} language={language} canEdit={canUpload}
          onChange={(photos) => updatePhotos(receipt, index, photos)}
        />
        <a className="inventory-receipt" href={receiptLink({ expenseRecord: receipt.id })}>{tr("Receipt", "Comprobante")} · {receipt.reference || receipt.title}</a>
      </li>
    ))}</ul> : state.receipts.length
      ? <p role="status">{tr("No products match your search.", "No se encontraron productos con esa búsqueda.")}</p>
      : <p>{canUpload ? tr("Check “Add to inventory with AI” when saving a purchase receipt.", "Marcá «Agregar al inventario con IA» al guardar un comprobante de compra.") : tr("This project has no products from receipts yet.", "Todavía no hay productos de comprobantes en este proyecto.")}</p>}
  </section>;
}
