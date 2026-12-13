import { NextResponse } from "next/server";
import { requireTabAccess } from "@/lib/auth";
import { analyzeDriveBudget, applyDriveBudget, pendingDriveBudgetReview } from "@/lib/drive-budget-store";

export const maxDuration = 180;
const options = { headers: { "Cache-Control": "private, no-store" } };
const denied = () => NextResponse.json({ error: "Budget administrator access required" }, { ...options, status: 403 });

function failure(error: unknown) {
  const message = error instanceof Error && !["response", "config", "status", "code"].some((field) => field in error)
    ? error.message : "No se pudo consultar la hoja o completar el análisis. El presupuesto anterior sigue disponible.";
  return NextResponse.json({ error: message }, { ...options, status: 409 });
}

export async function GET() {
  const actor = await requireTabAccess("budget", ["admin"]);
  if (!actor || actor.accessLinkId || actor.anonymousLink) return denied();
  try { return NextResponse.json({ review: await pendingDriveBudgetReview(actor.projectId) }, options); }
  catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  const actor = await requireTabAccess("budget", ["admin"]);
  if (!actor || actor.accessLinkId || actor.anonymousLink) return denied();
  try {
    const body = await request.json();
    if (body?.action === "analyze") return NextResponse.json({ review: await analyzeDriveBudget(actor.projectId, request.signal) }, options);
    if (body?.action === "apply" && typeof body.id === "string" && body.confirm === true) {
      const paymentItems = body.paymentItems === undefined ? [] : body.paymentItems;
      if (!Array.isArray(paymentItems)) return NextResponse.json({ error: "Invalid payment selection" }, { ...options, status: 400 });
      if (paymentItems.length) {
        const expenseActor = await requireTabAccess("expenses", ["admin", "editor"]);
        if (!expenseActor || expenseActor.projectId !== actor.projectId || expenseActor.uid !== actor.uid || expenseActor.accessLinkId || expenseActor.anonymousLink) {
          return NextResponse.json({ error: "Expenses editor access required" }, { ...options, status: 403 });
        }
      }
      await applyDriveBudget(actor.projectId, actor.uid, actor.email, body.id, body.choices, body.impactToken, paymentItems);
      return NextResponse.json({ applied: true }, options);
    }
    return NextResponse.json({ error: "Invalid analysis action" }, { ...options, status: 400 });
  } catch (error) { return failure(error); }
}
