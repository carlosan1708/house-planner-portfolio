import { NextResponse } from "next/server";
import { requireTabAccess } from "@/lib/auth";
import { inventoryPurchasePayload } from "@/lib/expense-purchases-api";

export async function GET() {
  const actor = await requireTabAccess("inventory");
  if (!actor || actor.isPersonal) return NextResponse.json({ error: "Inventory access required" }, { status: 403 });
  return NextResponse.json(await inventoryPurchasePayload(actor.projectId), { headers: { "Cache-Control": "private, no-store" } });
}
