"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import type { InventoryBudgetLine } from "@/lib/inventory";
import "./inventory.css";

type Language = "en" | "es";
type Group<T> = { line: InventoryBudgetLine | null; items: T[] };
const pageSize = 18;

export function InventoryFolderItems<T>({ items, language, renderItems }: {
  items: T[];
  language: Language;
  renderItems: (items: T[]) => ReactNode;
}) {
  const [limit, setLimit] = useState(pageSize);
  const position = useRef<HTMLSpanElement>(null);
  const shown = Math.min(items.length, limit);
  const remaining = Math.min(pageSize, items.length - shown);
  return <>
    {renderItems(items.slice(0, shown))}
    {items.length > pageSize && <div className="inventory-folder-more">
      <span ref={position} tabIndex={-1} role="status">{language === "es" ? `${shown} de ${items.length}` : `${shown} of ${items.length}`}</span>
      {remaining > 0 && <button type="button" className="secondary-button" onClick={() => {
        if (shown + remaining === items.length) position.current?.focus({ preventScroll: true });
        setLimit((current) => current + pageSize);
      }}>
        {language === "es" ? `Ver ${remaining} más` : `Show ${remaining} more`}
      </button>}
    </div>}
  </>;
}

function InventoryFolder({ title, count, language, open, onToggle, children }: {
  title: string; count: number; language: Language; open: boolean; onToggle: () => void; children: () => ReactNode;
}) {
  const id = useId();
  const countLabel = language === "es" ? `${count} ${count === 1 ? "registro" : "registros"}` : `${count} ${count === 1 ? "record" : "records"}`;
  return <div className="inventory-folder">
    <button className="inventory-folder-trigger" type="button" aria-label={`${title}, ${countLabel}`} aria-expanded={open} aria-controls={id} onClick={onToggle}>
      <span className="inventory-folder-chevron" aria-hidden="true" />
      <span className="inventory-folder-icon" aria-hidden="true" />
      <span className="inventory-folder-name">{title}</span>
      <span className="inventory-folder-count" aria-hidden="true">{count.toLocaleString(language === "es" ? "es-CR" : "en-US")}</span>
    </button>
    <div id={id} className="inventory-folder-content" hidden={!open}>{open && children()}</div>
  </div>;
}

export default function InventoryFolders<T>({ groups, language, reveal, renderItems }: {
  groups: Group<T>[];
  language: Language;
  reveal?: string;
  renderItems: (items: T[]) => ReactNode;
}) {
  const [openFolders, setOpenFolders] = useState(() => new Set<string>());
  const [searchOverrides, setSearchOverrides] = useState<{ query: string; folders: Map<string, boolean> } | null>(null);
  const chapters = new Map<string, Array<Group<T>>>();
  for (const group of groups) {
    if (!group.line) continue;
    const chapter = group.line.chapter;
    if (!chapters.has(chapter)) chapters.set(chapter, []);
    chapters.get(chapter)!.push(group);
  }
  const unassigned = groups.find((group) => !group.line);
  const openSearchResults = groups.reduce((total, group) => total + group.items.length, 0) <= pageSize * 2;
  const isOpen = (key: string, searchDefault: boolean) => reveal
    ? (searchOverrides?.query === reveal ? searchOverrides.folders.get(key) ?? searchDefault : searchDefault)
    : openFolders.has(key);
  const toggle = (key: string, open: boolean) => {
    if (reveal) {
      setSearchOverrides((current) => {
        const folders = new Map(current?.query === reveal ? current.folders : []);
        folders.set(key, !open);
        return { query: reveal, folders };
      });
    } else {
      setOpenFolders((current) => {
        const next = new Set(current);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    }
  };
  const lineFolder = ({ line, items }: Group<T>) => {
    const key = line ? `line:${line.id}` : "unassigned";
    const open = isOpen(key, openSearchResults);
    return <InventoryFolder key={key} title={line?.item || (language === "es" ? "Sin partida" : "No budget line")}
      count={items.length} language={language} open={open} onToggle={() => toggle(key, open)}>
      {() => <InventoryFolderItems key={reveal || ""} items={items} language={language} renderItems={renderItems} />}
    </InventoryFolder>;
  };

  return <div className="inventory-folders">
    {[...chapters].map(([chapter, parts]) => {
      const key = `chapter:${chapter}`;
      const count = parts.reduce((total, part) => total + part.items.length, 0);
      const open = isOpen(key, true);
      return <InventoryFolder key={key} title={chapter || (language === "es" ? "Otras partidas" : "Other budget lines")}
        count={count} language={language} open={open} onToggle={() => toggle(key, open)}>
        {() => <div className="inventory-folder-branches">{parts.map(lineFolder)}</div>}
      </InventoryFolder>;
    })}
    {unassigned && lineFolder(unassigned)}
  </div>;
}
