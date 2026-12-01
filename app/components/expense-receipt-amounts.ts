import { projectCurrency, type ProjectCurrency } from "@/lib/currency";
import type { ExpenseDocumentRecord, ExpensePaymentRecord } from "@/lib/expense-records";

export function expenseCash(value: number, currency: ProjectCurrency, language: "en" | "es") {
  return new Intl.NumberFormat(language === "es" ? "es-CR" : "en-US", {
    style: "currency", currency, maximumFractionDigits: currency === "CRC" && Number.isInteger(value) ? 0 : 2,
  }).format(value);
}

export function receiptAmounts(receipt: ExpenseDocumentRecord, payments: ExpensePaymentRecord[]) {
  const amounts = payments.map(({ amount, currency }) => ({ amount, currency: projectCurrency(currency) }));
  if (receipt.amount !== null && !amounts.some(({ amount, currency }) => amount === receipt.amount && currency === receipt.currency)) {
    amounts.push({ amount: receipt.amount, currency: receipt.currency });
  }
  return amounts.filter(({ amount }) => Number.isFinite(amount) && amount > 0);
}

export function suggestedReceiptAmount(ids: string[], documents: ExpenseDocumentRecord[], paymentsByReceipt: Map<string, ExpensePaymentRecord[]>, currency: ProjectCurrency) {
  let highest = 0;
  for (const id of ids) {
    const linkedAmounts = (paymentsByReceipt.get(id) || [])
      .filter((payment) => projectCurrency(payment.currency) === currency && Number.isFinite(payment.amount) && payment.amount > 0);
    if (linkedAmounts.length) {
      for (const payment of linkedAmounts) highest = Math.max(highest, payment.amount);
    } else {
      const receipt = documents.find((item) => item.id === id);
      if (receipt?.currency === currency && receipt.amount && Number.isFinite(receipt.amount)) highest = Math.max(highest, receipt.amount);
    }
  }
  return highest > 0 ? String(highest) : "";
}
