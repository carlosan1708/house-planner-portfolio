import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { commitActivity } from "./activity";
import { ToolFailure } from "./assistant-run-store";
import type { AgentFields, InvoiceReview } from "./assistant-run-types";
import { projectCurrency } from "./currency";
import { paymentLedgerMutation, readPaymentLedgerState } from "./expense-ledger";
import { expensePaymentDocumentIds } from "./expense-records";
import { firestore } from "./firebase-admin";
import { EXPENSE_PAYMENTS, MEMBERSHIPS, membershipId, type MemberRecord } from "./project";

const folded = (value: unknown) => String(value ?? "").normalize("NFKC").trim().toLowerCase();

// Check before creating the receipt, then again inside the ledger transaction.
// A matching payment is never silently assigned to an invoice.
export async function checkInvoicePayments(projectId: string, fields: AgentFields, review: InvoiceReview,
  receiptId?: string, tx?: FirebaseFirestore.Transaction) {
  const payments = firestore.collection(EXPENSE_PAYMENTS).where("projectId", "==", projectId);
  const rows = tx ? await tx.get(payments) : await payments.get();
  for (const doc of rows.docs) {
    const row = doc.data();
    if (row.deletedAt || row.status === "void") continue;
    const sameLine = review.changes.find(part => part.budgetLineId === row.budgetLineId);
    const sameAmount = row.amount === fields.amount || (sameLine && row.amount === sameLine.amount);
    if ((receiptId && expensePaymentDocumentIds(row).includes(receiptId)) ||
        (fields.reference && folded(row.reference) === folded(fields.reference)) ||
        (sameAmount && (folded(row.payee) === folded(fields.vendor) ||
          (sameLine && (row.source === "sheets-import" || row.paymentDate === review.paymentDate)))))
      throw new ToolFailure("invoice_payment_duplicate", false);
  }
}

// One settlement per budget item. The linked records, ledger revision, audit
// event and invoice completion marker commit together or none of them do.
export async function settleInvoice(actor: MemberRecord, receiptId: string, fields: AgentFields, review: InvoiceReview,
  verify: (tx: FirebaseFirestore.Transaction) => Promise<void>, complete: (tx: FirebaseFirestore.Transaction) => void) {
  const { projectId } = actor;
  const state = await readPaymentLedgerState(projectId);
  const currency = projectCurrency(actor.projectCurrency);
  if (!review.paymentDate || state.paymentsModelVersion !== 2 || fields.currency !== currency ||
      review.changes.reduce((sum, part) => sum + Math.round(part.amount * 100), 0) !== Math.round(Number(fields.amount) * 100))
    throw new ToolFailure("invoice_payment_pending", true);
  const ledger = paymentLedgerMutation(projectId, state, currency);
  const document = { id: receiptId, title: [fields.vendor, fields.reference].join(" · "), documentType: "invoice" };
  const payments = review.changes.map(part => {
    const id = createHash("sha256").update(JSON.stringify([projectId, "drive-invoice", review.fingerprint, part.budgetLineId])).digest("hex");
    return { part, ref: firestore.collection(EXPENSE_PAYMENTS).doc(id) };
  });
  await commitActivity(actor, {
    category: "expense", source: "assistant", action: "expense.payment_created",
    target: { type: "expense_document", id: receiptId, label: document.title, section: "expenses" },
    summaryParams: { amount: Number(fields.amount) },
    changes: [{ field: "payment", before: null, after: Number(fields.amount), format: currency === "USD" ? "currency_usd" : "currency_crc" }],
  }, tx => {
    for (const { part, ref } of payments) tx.create(ref, {
      projectId, currency, amount: part.amount, budgetLineId: part.budgetLineId, budgetLineLabel: part.label,
      paymentKind: "settlement", paymentDate: review.paymentDate, payee: fields.vendor, reference: fields.reference,
      documentIds: [receiptId], documents: [document], documentId: receiptId, documentTitle: document.title,
      documentType: document.documentType, accountingMode: "ledger", source: "user", purchaseId: null, purchaseTitle: "", notes: "",
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), createdBy: actor.email, updatedBy: actor.email, deletedAt: null,
    });
    ledger.write(tx);
    complete(tx);
  }, async tx => {
    const member = (await tx.get(firestore.collection(MEMBERSHIPS).doc(membershipId(projectId, actor.uid)))).data();
    if (!member || member.uid !== actor.uid || member.projectId !== projectId || member.role !== "admin" ||
        member.status !== "approved" || member.accessLinkId) throw new ToolFailure("invoice_payment_pending", true);
    await verify(tx);
    await ledger.validate(tx);
    await checkInvoicePayments(projectId, fields, review, receiptId, tx);
  });
}
