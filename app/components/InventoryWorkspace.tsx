"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { readJsonResponse } from "@/lib/api-client";
import { inventoryGroups, inventoryPhotosUrl, type InventoryBudgetLine, type InventoryProduct, type InventoryReceipt } from "@/lib/inventory";
import { buildWorkspacePath, workspacePathWithLanguage } from "@/lib/workspace-navigation";
import ExpensesWorkspace from "./ExpensesWorkspace";
import InventoryFolders, { InventoryFolderItems } from "./InventoryFolders";
import InventoryProductNote from "./InventoryProductNote";
import InventoryProductPhotos from "./InventoryProductPhotos";
import "./inventory.css";

type InventoryData = { receipts: InventoryReceipt[]; budgetLines?: InventoryBudgetLine[] };
type State = InventoryData | { error: true };
type ProductRow = { receipt: InventoryReceipt; product: InventoryReceipt["products"][number]; index: number };
const searchable = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

type InventoryProps = {
  projectId: string; mode: "demo" | "real"; language: "en" | "es"; canUpload: boolean;
  canViewBudget?: boolean; canViewExpenses?: boolean;
};

function subscribeToLocation(listener: () => void) {
  window.addEventListener("popstate", listener);
  return () => window.removeEventListener("popstate", listener);
}

export default function InventoryWorkspace(props: InventoryProps) {
  const { projectId, mode, language, canUpload, canViewBudget, canViewExpenses = true } = props;
  const receiptId = useSyncExternalStore(subscribeToLocation, () => new URLSearchParams(window.location.search).get("inventoryReceipt") || "", () => "");
  const path = buildWorkspacePath({ projectId, section: "expenses", budgetScope: null });
  const upload = workspacePathWithLanguage(`${path}?expenseTab=documents&newDocument=1`, language);
  if (receiptId && mode === "real") {
    const allInventory = workspacePathWithLanguage(buildWorkspacePath({ projectId, section: "inventory", budgetScope: null }), language);
    return <div className="inventory-workspace">
      <div className="inventory-toolbar"><a className="secondary-button link-button" href={allInventory}>{language === "es" ? "Ver todo el Inventario" : "View all Inventory"}</a></div>
      <ReceiptInventoryProducts {...props} query="" receiptId={receiptId} />
    </div>;
  }
  return <div className="inventory-workspace">
    {canUpload && canViewExpenses && mode === "real" && <div className="inventory-toolbar"><a className="secondary-button link-button" href={upload}>{language === "es" ? "Subir comprobante" : "Upload receipt"}</a></div>}
    <ExpensesWorkspace mode={mode} projectId={projectId} language={language} isOwner={canUpload && canViewExpenses} canViewBudget={canViewBudget} inventoryOnly={!canViewExpenses}
      renderInventoryProducts={(query, budgetLineId, linkedFilter) => <ReceiptInventoryProducts {...props} query={query} budgetLineId={budgetLineId} linkedFilter={linkedFilter} />} />
  </div>;
}

function ReceiptInventoryProducts({ projectId, mode, language, canUpload, canViewBudget, canViewExpenses = true, query, receiptId, budgetLineId, linkedFilter = "all" }: InventoryProps & {
  query: string; receiptId?: string; budgetLineId?: string; linkedFilter?: string;
}) {
  const [state, setState] = useState<State | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const tr = (en: string, es: string) => language === "es" ? es : en;
  const locale = tr("en-US", "es-CR");
  useEffect(() => {
    if (mode === "demo") return;
    const controller = new AbortController();
    void fetch("/api/inventory", { cache: "no-store", signal: controller.signal })
      .then((response) => readJsonResponse<InventoryData>(response))
      .then((data) => { if (!controller.signal.aborted) setState(data); })
      .catch(() => { if (!controller.signal.aborted) setState({ error: true }); });
    return () => controller.abort();
  }, [projectId, mode, attempt]);

  const path = buildWorkspacePath({ projectId, section: "expenses", budgetScope: null });
  const receiptLink = (params: Record<string, string>) => workspacePathWithLanguage(
    `${path}?${new URLSearchParams({ expenseTab: "documents", ...params })}`, language,
  );
  const money = (amount: number, currency: string) => new Intl.NumberFormat(locale, currency ? { style: "currency", currency, currencyDisplay: "code" } : { maximumFractionDigits: 2 }).format(amount);
  const updateProduct = (receipt: InventoryReceipt, index: number, change: Partial<Pick<InventoryProduct, "photos" | "notes" | "budgetLineId">>) => {
    setState((current) => current && "receipts" in current ? {
      ...current,
      receipts: current.receipts.map((item) => item.id === receipt.id && item.revision === receipt.revision
        ? { ...item, products: item.products.map((product, position) => position === index ? { ...product, ...change } : product) }
        : item),
    } : current);
  };
  const changeProduct = async <Patch extends { notes: string } | { budgetLineId: string | null }>(receipt: InventoryReceipt, index: number, patch: Patch) => {
    const response = await fetch("/api/inventory", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ receiptId: receipt.id, product: index, revision: receipt.revision || "", ...patch }),
    });
    updateProduct(receipt, index, await readJsonResponse<Patch>(response));
  };
  const changeBudgetLine = async (receipt: InventoryReceipt, index: number, lineId: string | null) => {
    const key = `${receipt.id}:${index}`;
    if (pending[key]) return;
    setPending((current) => ({ ...current, [key]: true }));
    setError("");
    try {
      await changeProduct(receipt, index, { budgetLineId: lineId });
    } catch {
      setError(tr("The category could not be saved. Try again.", "No se pudo guardar la partida. Intentá de nuevo."));
    } finally {
      setPending((current) => ({ ...current, [key]: false }));
    }
  };
  if (mode === "demo") return null;
  if (!state) return <p role="status">{tr("Loading inventory…", "Cargando inventario…")}</p>;
  if ("error" in state) return <section className="inventory-workspace"><p role="alert">{tr("Inventory could not be loaded.", "No se pudo cargar el inventario.")}</p><button className="secondary-button" onClick={() => { setState(null); setAttempt(attempt + 1); }}>{tr("Retry", "Reintentar")}</button></section>;
  const lines = state.budgetLines || [];
  const sortLines = [...lines].sort((a, b) => a.chapter.localeCompare(b.chapter, locale) || a.item.localeCompare(b.item, locale));
  const lineById = new Map(lines.map((line) => [line.id, line]));
  const search = searchable(query.trim());
  const receipts = receiptId ? state.receipts.filter((receipt) => receipt.id === receiptId) : state.receipts;
  const rows = receipts.flatMap((receipt) => receipt.products.flatMap((product, index) => {
    const line = product.budgetLineId ? lineById.get(product.budgetLineId) : undefined;
    return [product.name, product.sku, receipt.vendor, receipt.reference, receipt.title, line?.item || "", line?.chapter || ""].some((value) => searchable(value).includes(search))
      ? [{ receipt, product, index }] : [];
  }));
  const groups = inventoryGroups(rows, ({ product }) => product.budgetLineId || null, lines, locale);
  const visibleGroups = groups.filter(({ line }) => (!budgetLineId || line?.id === budgetLineId) &&
    (linkedFilter === "all" || (linkedFilter === "linked") === Boolean(line)));
  const noPartida = tr("No budget line", "Sin partida");
  const renderItems = (items: ProductRow[]) => <ul className="inventory-products">{items.map(({ receipt, product, index }) => (
      <li key={`${receipt.id}-${receipt.revision || ""}-${index}`} className="inventory-product">
        <div>
          <h4>{product.name}</h4>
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
          onChange={(photos) => updateProduct(receipt, index, { photos })}
        />
        <InventoryProductNote note={product.notes || ""} language={language} canEdit={canUpload}
          onSave={(notes) => changeProduct(receipt, index, { notes })} />
        {canUpload && canViewBudget && lines.length > 0 && <label className="inventory-line-picker">
          {tr("Product budget line", "Partida del producto")}
          <select value={product.budgetLineId || ""} disabled={pending[`${receipt.id}:${index}`]} onChange={(event) => void changeBudgetLine(receipt, index, event.target.value || null)}>
            <option value="">{noPartida}</option>
            {sortLines.map((option) => <option key={option.id} value={option.id}>{option.chapter ? `${option.chapter} · ` : ""}{option.item}</option>)}
          </select>
        </label>}
        {canViewExpenses && <a className="inventory-receipt" href={receiptLink({ expenseRecord: receipt.id })}>{tr("Receipt", "Comprobante")} · {receipt.reference || receipt.title}</a>}
      </li>
  ))}</ul>;

  return <section className="inventory-workspace" aria-label={tr("Purchased products", "Productos comprados")}>
    <h2 className="inventory-section-title">{receiptId ? tr("Products from this receipt", "Productos de este comprobante") : tr("Products from receipts", "Productos de comprobantes")}</h2>
    {canViewExpenses && receiptId && receipts[0] && <p className="inventory-receipt-title">{receipts[0].title}</p>}
    {error && <p role="alert" className="warning-banner">{error}</p>}
    {visibleGroups.length ? receiptId || budgetLineId
      ? visibleGroups.map(({ line, items }) => <section key={line?.id || "unassigned"} className="inventory-group">
        {lines.length > 0 && <h3>{line?.item || noPartida} <small>{items.length}</small></h3>}
        <InventoryFolderItems items={items} language={language} renderItems={renderItems} />
      </section>)
      : <InventoryFolders groups={visibleGroups} language={language} reveal={search} renderItems={renderItems} />
    : receiptId
      ? <p role="status">{tr("No saved products were found for this receipt.", "No se encontraron productos guardados para este comprobante.")}</p>
      : budgetLineId
      ? <p role="status">{tr("No products found for this budget line.", "No se encontraron productos para esta partida.")}</p>
      : state.receipts.length
      ? <p role="status">{tr("No products match your search.", "No se encontraron productos con esa búsqueda.")}</p>
      : <p>{canUpload && canViewExpenses ? tr("Check “Add to inventory with AI” when saving a purchase receipt.", "Marcá «Agregar al inventario con IA» al guardar un comprobante de compra.") : tr("This project has no products from receipts yet.", "Todavía no hay productos de comprobantes en este proyecto.")}</p>}
  </section>;
}
