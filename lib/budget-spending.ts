import { projectCurrency, type ProjectCurrency } from "./currency";
import type { BudgetPaymentInput } from "./expense-records";

export type BudgetSpending = {
  total: number;
  withinObjective: number;
  outsideObjective: number;
  unassigned: number;
};

type SpendingLine = { id: string; paid: number; outsideObjective?: boolean };
const cents = (value: number) => Math.round(value * 100);

export function summarizeBudgetSpending(lines: readonly SpendingLine[], unassigned = 0): BudgetSpending {
  let withinObjective = 0;
  let outsideObjective = 0;
  for (const line of lines) {
    if (line.outsideObjective) outsideObjective += cents(line.paid);
    else withinObjective += cents(line.paid);
  }
  return {
    withinObjective: withinObjective / 100,
    outsideObjective: outsideObjective / 100,
    unassigned,
    total: (withinObjective + outsideObjective + cents(unassigned)) / 100,
  };
}

/** Published lines already include their ledger amounts and any applicable workbook history. */
export function unassignedBudgetPayments(lines: readonly SpendingLine[], payments: readonly BudgetPaymentInput[], currency: ProjectCurrency, paymentsModelVersion: number) {
  const lineIds = new Set(lines.map((line) => line.id));
  const totals: Record<ProjectCurrency, number> = { CRC: 0, USD: 0 };
  for (const payment of payments) {
    if (payment.deletedAt || (paymentsModelVersion !== 2 && payment.accountingMode !== "ledger")
      || (typeof payment.budgetLineId === "string" && lineIds.has(payment.budgetLineId))
      || typeof payment.amount !== "number" || !Number.isFinite(payment.amount) || payment.amount <= 0) continue;
    totals[projectCurrency(payment.currency)] += cents(payment.amount);
  }
  return {
    amount: totals[currency] / 100,
    otherCurrency: { CRC: currency === "CRC" ? 0 : totals.CRC / 100, USD: currency === "USD" ? 0 : totals.USD / 100 },
  };
}
