import type { InventoryBudgetLine } from "./inventory";

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const stopWords = new Set(["para", "como", "otros", "material", "accesorio", "colore", "pieza", "metro", "incluido", "inicial", "interior", "exterior"]);

export function receiptBudgetLinks(data: { budgetLineId?: unknown; budgetLineIds?: unknown }): string[] {
  const links = Array.isArray(data.budgetLineIds) ? data.budgetLineIds : [];
  return [data.budgetLineId, ...links].filter((id): id is string => typeof id === "string" && Boolean(id));
}

// Give recognizable product types more weight than words shared by many lines.
const productTypes: Array<[RegExp, RegExp]> = [
  [/\b(gfci|decora|interruptor|apagador|receptaculo|outlet|switch|dimmer|enchufe)\b|(?:placa|plato|toma) de pared/, /\b(toma|tomas|apagador|apagadores|tomacorriente|tomacorrientes)\b/],
  [/\b(downlights?|lamparas?|luminarias?)\b|recessed light/, /\b(lamparas?|luminarias?|iluminacion)\b/],
  [/\b(inod|inodoros?|toilets?)\b/, /\b(servicios sanitarios|inodoros?)\b/],
  [/mueble de bano|\b(vanity|lavatorios?|lavamanos)\b/, /lavamanos.*mueble|mueble.*lavamanos|muebles? (de )?bano/],
  [/\b(porc|porcelanato|porcelain)\b|^piso(?: (?:de )?ban(?:o|ho))?$|^flooring$/, /^(?!.*\b(bonder|adhesivo|fragua)\b).*\b(porcelanato|ceramica)\b/],
  [/(cachera|grifo|faucet).*(fregadero|cocina|kitchen)/, /grifo.*cocina|cocina.*grifo/],
  [/cachera.*bano|\b(shower|mezclador)\b/, /\b(duchas?|mezcladores?)\b/],
];

function terms(value: string) {
  return new Set((normalize(value).match(/[a-z]{4,}/g) || [])
    .map((word) => word.replace(/(?:es|s)$/, ""))
    .filter((word) => !stopWords.has(word)));
}

export function inferInventoryBudgetLine(label: string, lines: InventoryBudgetLine[], linked: string[] = []) {
  const text = normalize(label);
  const tokens = terms(label);
  const itemType = productTypes.find(([product]) => product.test(text));
  const linkedChapters = new Set(lines.filter((line) => linked.includes(line.id)).map((line) => line.chapter));
  const ranked = lines.map((line) => {
    const item = normalize(line.item);
    const words = [...terms(line.item)].filter((word) => tokens.has(word));
    const direct = itemType?.[1].test(item) ? 8 : 0;
    // A receipt can span several lines. A linked line can break a tie, but a
    // sole link must not label an unrelated product in that same receipt.
    const hinted = linked.includes(line.id);
    const sameChapter = linkedChapters.has(line.chapter);
    const matchingFinish = hinted && /\b(porc|porcelanato|ceramica)\b/.test(text) && /enchapes?|revestimientos?/.test(item);
    const meaningfulOverlap = words.length > 1 || (words.length === 1 && (tokens.size === 1 || hinted));
    const score = direct + (meaningfulOverlap ? Math.min(words.length * 3, 9) : 0) + (matchingFinish ? 12 : 0)
      + (direct || words.length ? (hinted ? 4 : sameChapter ? 1 : 0) : 0);
    return { id: line.id, score };
  }).sort((left, right) => right.score - left.score);
  const [best, next] = ranked;
  return best && best.score >= 3 && best.score > (next?.score ?? 0) ? best.id : null;
}
