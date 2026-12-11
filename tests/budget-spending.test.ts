import { describe, expect, it } from "vitest";
import { summarizeBudgetSpending, unassignedBudgetPayments } from "@/lib/budget-spending";

const lines = [
  { id: "work", paid: 100.42 },
  { id: "gift", paid: 38.75, outsideObjective: true },
];

describe("budget spending", () => {
  it("counts active lines once and keeps unassigned and other currencies separate", () => {
    const payments = [
      { budgetLineId: "work", amount: 100.42 },
      { budgetLineId: "gift", amount: 38.75 },
      { budgetLineId: "retired", amount: 4.01 },
      { amount: 2.1, currency: "CRC" },
      { amount: 20, currency: "USD" },
      { amount: 9, deletedAt: true },
    ];
    const unassigned = unassignedBudgetPayments(lines, payments, "CRC", 2);
    expect(unassigned).toEqual({ amount: 6.11, otherCurrency: { CRC: 0, USD: 20 } });
    expect(summarizeBudgetSpending(lines, unassigned.amount)).toEqual({
      total: 145.28, withinObjective: 100.42, outsideObjective: 38.75, unassigned: 6.11,
    });
  });

  it("keeps legacy historical-detail payments out of the unassigned ledger total", () => {
    const payments = [
      { amount: 4.25, currency: "USD", accountingMode: "historical-detail" },
      { amount: 9.75, currency: "USD", accountingMode: "ledger" },
      { amount: 20, currency: "CRC", accountingMode: "ledger" },
    ];
    expect(unassignedBudgetPayments([], payments, "USD", 1)).toEqual({ amount: 9.75, otherCurrency: { CRC: 20, USD: 0 } });
  });
});
