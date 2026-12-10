import { NextResponse } from "next/server";
import { requireTabAccess } from "@/lib/auth";
import { budgetPayload } from "@/lib/workbook-store";
import { googleBudgetRef } from "@/lib/google-budget";
import { driveBudgetView } from "@/lib/drive-budget-store";

export async function GET() {
  const actor = await requireTabAccess("budget");
  if (!actor) return NextResponse.json({ error: "Budget access required" }, { status: 403 });
  try {
    const budget = await budgetPayload(actor.projectId);
    if (budget.driveBudgetMode) {
      const view = await driveBudgetView(actor.projectId);
      const hideLink = actor.role === "viewer" || actor.accessLinkId || actor.anonymousLink;
      return NextResponse.json({ ...budget, driveBudget: hideLink ? { ...view, fileUrl: "" } : view });
    }
    const lastError = (await googleBudgetRef(actor.projectId).get()).data()?.error;
    return NextResponse.json(typeof lastError === "string" && lastError
      ? { ...budget, editingAllowed: false, googleSyncError: lastError }
      : budget);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Budget unavailable" }, { status: 503 });
  }
}
