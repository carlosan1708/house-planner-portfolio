import { NextResponse } from "next/server";
import { requireTabAccess } from "@/lib/auth";
import { budgetPayload } from "@/lib/workbook-store";
import { GoogleBudgetSyncError } from "@/lib/google-budget";
import { driveBudgetView } from "@/lib/drive-budget-store";

export async function GET(request: Request) {
  const actor = await requireTabAccess("budget");
  if (!actor) return NextResponse.json({ error: "Budget access required" }, { status: 403 });
  const stored = request.headers.get("x-house-planner-budget-source") === "stored";
  const view = async (refresh: boolean) => {
    const data = await driveBudgetView(actor.projectId, refresh);
    return actor.role === "viewer" || actor.accessLinkId || actor.anonymousLink ? { ...data, fileUrl: "" } : data;
  };
  try {
    if (stored) {
      const saved = await budgetPayload(actor.projectId, { skipGoogleSync: true });
      if (saved.driveBudgetMode) return NextResponse.json({ ...saved, driveBudget: await view(false) });
      return NextResponse.json({ ...saved, editingAllowed: false, googleSyncPending: true });
    }
    const budget = await budgetPayload(actor.projectId);
    return NextResponse.json(budget.driveBudgetMode ? { ...budget, driveBudget: await view(true) } : budget);
  }
  catch (error) {
    if (!stored && error instanceof GoogleBudgetSyncError) {
      try {
        const saved = await budgetPayload(actor.projectId, { skipGoogleSync: true });
        return NextResponse.json({ ...saved, editingAllowed: false, googleSyncError: error.message });
      } catch (snapshotError) {
        return NextResponse.json({ error: snapshotError instanceof Error ? snapshotError.message : "Budget unavailable" }, { status: 503 });
      }
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : "Budget unavailable" }, { status: 503 });
  }
}
