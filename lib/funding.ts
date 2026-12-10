import type { ProjectCurrency } from "./currency";
import { projectCurrency } from "./currency";

export const FUNDING_KINDS = ["own", "loan", "family", "other"] as const;
export type FundingKind = typeof FUNDING_KINDS[number];
export const FUNDING_NOTE_LIMIT = 1_000;

export type FundingSource = {
  id: string;
  name: string;
  kind: FundingKind;
  committed: number;
  received: number;
  notes?: string;
};

type BudgetLine = { id: string; item: string; objective: number; quote: number; paid: number; outsideObjective?: boolean };
type Payment = { budgetLineId?: unknown; deletedAt?: unknown; accountingMode?: unknown; amount?: unknown; currency?: unknown };
const cents = (value: number) => Math.round(value * 100);

export function fundingComparison(lines: BudgetLine[], payments: Payment[], currency: ProjectCurrency, paymentsModelVersion: number) {
  const lineIds = new Set(lines.map((line) => line.id));
  const otherCurrency: Record<ProjectCurrency, number> = { CRC: 0, USD: 0 };
  let standalone = 0;
  for (const payment of payments) {
    if (payment.deletedAt || (paymentsModelVersion !== 2 && payment.accountingMode !== "ledger")
      || (typeof payment.budgetLineId === "string" && lineIds.has(payment.budgetLineId))
      || typeof payment.amount !== "number" || !Number.isFinite(payment.amount) || payment.amount <= 0) continue;
    const denomination = projectCurrency(payment.currency);
    if (denomination === currency) standalone += cents(payment.amount);
    else otherCurrency[denomination] += cents(payment.amount);
  }
  let objective = 0, quoted = 0, spent = standalone, estimate = standalone, withoutQuote = 0, unpriced = 0;
  const outsideObjective = { quoted: 0, spent: 0, estimate: 0 };
  const outsideLines: Array<{ id: string; item: string; spent: number }> = [];
  let withinObjectiveCount = 0;
  for (const line of lines) {
    const paid = cents(line.paid);
    const quote = cents(line.quote);
    const target = cents(line.objective);
    const projected = Math.max(paid, quote > 0 ? quote : target);
    if (line.outsideObjective) {
      outsideLines.push({ id: line.id, item: line.item, spent: line.paid });
      outsideObjective.quoted += quote;
      outsideObjective.spent += paid;
      outsideObjective.estimate += projected;
      continue;
    }
    withinObjectiveCount++;
    objective += target;
    quoted += quote;
    if (quote <= 0) withoutQuote++;
    if (quote <= 0 && target <= 0) unpriced++;
    spent += paid;
    estimate += projected;
  }
  return {
    objective: objective / 100, quoted: quoted / 100, spent: spent / 100,
    estimate: withinObjectiveCount ? estimate / 100 : null, standalone: standalone / 100,
    otherCurrency: { CRC: otherCurrency.CRC / 100, USD: otherCurrency.USD / 100 }, withoutQuote, unpriced,
    outsideObjective: {
      lines: outsideLines,
      quoted: outsideObjective.quoted / 100,
      spent: outsideObjective.spent / 100,
      estimate: outsideObjective.estimate / 100,
      remaining: (outsideObjective.estimate - outsideObjective.spent) / 100,
    },
  };
}

export function fundingTotals(sources: FundingSource[], comparison: ReturnType<typeof fundingComparison> | null) {
  const committed = sources.reduce((sum, source) => sum + cents(source.committed), 0);
  const received = sources.reduce((sum, source) => sum + cents(source.received), 0);
  return {
    committed: committed / 100, received: received / 100, pending: (committed - received) / 100,
    cash: comparison ? (received - cents(comparison.spent)) / 100 : null,
    coverage: comparison?.estimate != null ? (committed - cents(comparison.estimate)) / 100 : null,
  };
}

export type FundingView = {
  currency: ProjectCurrency;
  revision: number;
  sources: FundingSource[];
  outsideObjectiveCategory: "gifts" | "other";
  comparison: ReturnType<typeof fundingComparison> | null;
};
