import { NextResponse } from "next/server";
import { requireApproved } from "@/lib/auth";
import { projectCurrency } from "@/lib/currency";
import { fundingComparison } from "@/lib/funding";
import { fundingAccess, FundingError, lockFunding, openFunding, saveFundingSource } from "@/lib/funding-store";
import { canAccessFunding, LEGACY_PROJECT_ID, type MemberRecord } from "@/lib/project";
import { publishedBudgetAndPayments } from "@/lib/workbook-store";

const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

async function withFunding(request: Request, handler: (actor: MemberRecord, token: string) => Promise<Response>) {
  try {
    const actor = await requireApproved(["admin"]);
    if (!actor || !canAccessFunding(actor) || new URL(request.url).searchParams.get("projectId") !== actor.projectId) {
      return json({ error: "forbidden" }, 403);
    }
    return await handler(actor, request.headers.get("x-funding-unlock") || "");
  } catch (error) {
    return error instanceof FundingError ? json({ error: error.code }, error.status) : json({ error: "unavailable" }, 503);
  }
}

export async function GET(request: Request) {
  return withFunding(request, async (actor, token) => {
    const access = await fundingAccess(actor, token);
    if (!access.unlocked) return token ? json({ error: "locked" }, 423) : json({ configured: access.configured });
    const published = await publishedBudgetAndPayments(actor.projectId).catch(() => null);
    const currency = published?.config.currency ?? projectCurrency(actor.projectCurrency);
    return json({
      currency, revision: access.revision, sources: access.sources,
      outsideObjectiveCategory: actor.projectId === LEGACY_PROJECT_ID ? "gifts" : "other",
      comparison: published ? fundingComparison(published.lines, published.payments, currency, published.config.paymentsModelVersion) : null,
    });
  });
}

export async function POST(request: Request) {
  return withFunding(request, async (actor, token) => {
    const body = await request.json().catch(() => null);
    if (body?.action === "setup" || body?.action === "unlock" || body?.action === "change_pin") {
      return json(await openFunding(actor, body.action, body.pin, token));
    }
    if (body?.action === "lock") {
      await lockFunding(actor, token);
      return json({ ok: true });
    }
    return json({ error: "invalid_request" }, 400);
  });
}

export async function PATCH(request: Request) {
  return withFunding(request, async (actor, token) => {
    const body = await request.json().catch(() => null);
    if (body?.action !== "save" && body?.action !== "remove") return json({ error: "invalid_request" }, 400);
    return json(await saveFundingSource(actor, token, body));
  });
}
