import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PATCH, POST } from "@/app/api/funding/route";
import { FUNDING_NOTE_LIMIT, fundingComparison, fundingTotals } from "@/lib/funding";
import { LEGACY_PROJECT_ID } from "@/lib/project";

const fixtures = vi.hoisted(() => {
  type RecordData = Record<string, unknown>;
  type Ref = { path: string; collection: (name: string) => { doc: (id: string) => Ref } };
  const records = new Map<string, RecordData>();
  const ref = (path: string): Ref => ({ path, collection: (name) => ({ doc: (id) => ref(`${path}/${name}/${id}`) }) });
  const getAll = async (...refs: Ref[]) => refs.map(({ path }) => ({
    exists: records.has(path), data: () => structuredClone(records.get(path)),
  }));
  const transaction = {
    getAll, get: async (ref: Ref) => (await getAll(ref))[0],
    set: ({ path }: Ref, data: RecordData, options?: { merge?: boolean }) =>
      records.set(path, structuredClone(options?.merge ? { ...records.get(path), ...data } : data)),
    update: ({ path }: Ref, data: RecordData) => records.set(path, { ...records.get(path), ...data }),
    delete: ({ path }: Ref) => records.delete(path),
  };
  const admin = { uid: "admin", projectId: "sample", role: "admin", status: "approved", isPersonal: false, projectMembershipVerified: true, projectCurrency: "CRC" };
  return {
    admin, records, identity: vi.fn(), published: vi.fn(),
    firestore: { getAll, collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`) }),
      runTransaction: <T,>(fn: (tx: typeof transaction) => Promise<T>) => fn(transaction) },
  };
});

vi.mock("@/lib/auth", () => ({ requireApproved: fixtures.identity }));
vi.mock("@/lib/workbook-store", () => ({ publishedBudgetAndPayments: fixtures.published }));
vi.mock("@/lib/firebase-admin", () => ({ firestore: fixtures.firestore }));

const pin = "378424";
const request = (body?: object, token?: string, projectId = "sample") => new Request(`http://local.test/api/funding?projectId=${projectId}`, {
  method: body ? "POST" : "GET", ...(body ? { body: JSON.stringify(body) } : {}),
  ...(token ? { headers: { "x-funding-unlock": token } } : {}),
});
const uncover = async (action: "setup" | "unlock" = "setup") => {
  const response = await POST(request({ action, pin }));
  expect(response.status).toBe(200);
  return (await response.json()).token as string;
};

beforeEach(() => {
  fixtures.records.clear();
  fixtures.records.set("housePlannerProjects/sample", { currency: "CRC" });
  fixtures.identity.mockResolvedValue(fixtures.admin);
  fixtures.published.mockResolvedValue({
    config: { currency: "CRC", paymentsModelVersion: 2 },
    lines: [
      { id: "a", item: "Materiales", objective: 100, quote: 140, paid: 50 },
      { id: "b", item: "Instalación", objective: 80, quote: 0, paid: 5 },
      { id: "c", item: "Acabado de regalo", objective: 0, quote: 20, paid: 30, outsideObjective: true },
      { id: "d", item: "Imprevistos", objective: 0, quote: 0, paid: 0 },
    ],
    payments: [
      { budgetLineId: "a", amount: 50 }, { budgetLineId: "missing", amount: 4.1 },
      { amount: 5, currency: "USD" }, { amount: 200, deletedAt: true },
    ],
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

describe("Funding endpoint", () => {
  it("requires a direct approved project administrator and rejects mismatched projects", async () => {
    for (const actor of [null, ...[
      { role: "editor" }, { role: "viewer" }, { status: "rejected" }, { projectMembershipVerified: false },
      { accessLinkId: "link" }, { isPersonal: true }, { anonymousLink: true },
    ].map((fields) => ({ ...fixtures.admin, ...fields }))]) {
      fixtures.identity.mockResolvedValueOnce(actor);
      expect((await GET(request())).status).toBe(403);
    }
    expect((await POST(request({ action: "setup", pin }, undefined, "other"))).status).toBe(403);
    expect(fixtures.records.size).toBe(1);
    expect(fixtures.published).not.toHaveBeenCalled();
  });

  it("locks reads and writes, saves a source, and keeps totals free of duplicate or mixed-currency payments", async () => {
    expect(await (await GET(request())).json()).toEqual({ configured: false });
    const token = await uncover();
    const locked = await GET(request());
    expect(locked.headers.get("cache-control")).toContain("no-store");
    expect(await locked.json()).toEqual({ configured: true });
    expect(fixtures.published).not.toHaveBeenCalled();
    const input = { action: "save", currency: "CRC", revision: 0, name: "Crédito de prueba", kind: "loan", committed: 250, received: 100 };
    expect((await PATCH(request(input))).status).toBe(423);
    expect((await PATCH(request({ ...input, received: 251 }, token))).status).toBe(400);
    expect((await PATCH(request(input, token))).status).toBe(200);
    expect(fixtures.records.get("housePlannerProjects/sample")?.currencyLocked).toBe(true);
    expect((await PATCH(request({ ...input, name: "Cambio viejo" }, token))).status).toBe(409);
    const response = await GET(request(undefined, token));
    const view = await response.json();
    expect(view.sources).toEqual([expect.objectContaining({ name: input.name })]);
    expect(view.outsideObjectiveCategory).toBe("other");
    expect(view.comparison).toEqual({
      objective: 180, quoted: 140, spent: 59.1, estimate: 224.1, standalone: 4.1,
      spending: { total: 89.1, withinObjective: 55, outsideObjective: 30, unassigned: 4.1 },
      otherCurrency: { CRC: 0, USD: 5 }, withoutQuote: 2, unpriced: 1,
      outsideObjective: {
        lines: [{ id: "c", item: "Acabado de regalo", spent: 30 }],
        quoted: 20, spent: 30, estimate: 30, remaining: 0,
      },
    });
    expect(fundingTotals(view.sources, view.comparison)).toEqual({ committed: 250, received: 100, pending: 150, cash: 40.9, coverage: 25.9 });
    expect((await PATCH(request({ ...input, id: view.sources[0].id, revision: 1, received: 110 }, token))).status).toBe(200);
    expect((await PATCH(request({ action: "remove", id: view.sources[0].id, revision: 2, currency: "CRC" }, token))).status).toBe(200);
    expect((await (await GET(request(undefined, token))).json()).sources).toEqual([]);
  });

  it("labels the configured original project's separate category as gifts", async () => {
    fixtures.identity.mockResolvedValue({ ...fixtures.admin, projectId: LEGACY_PROJECT_ID });
    const unlocked = await POST(request({ action: "setup", pin }, undefined, LEGACY_PROJECT_ID));
    expect(unlocked.status).toBe(200);
    const { token } = await unlocked.json();
    expect((await (await GET(request(undefined, token, LEGACY_PROJECT_ID))).json()).outsideObjectiveCategory).toBe("gifts");
  });

  it("keeps gifts with pending costs apart when they are the only published lines", () => {
    const comparison = fundingComparison(
      [{ id: "gift", item: "Regalo", objective: 80, quote: 0, paid: 20.5, outsideObjective: true }],
      [{ budgetLineId: "gift", amount: 20.5 }],
      "CRC",
      2,
    );
    expect(comparison).toMatchObject({
      spent: 0, estimate: null, withoutQuote: 0,
      outsideObjective: { quoted: 0, spent: 20.5, estimate: 80, remaining: 59.5 },
    });
    expect(fundingTotals([], comparison)).toMatchObject({ cash: 0, coverage: null });
  });

  it("saves, preserves and clears optional source notes", async () => {
    const token = await uncover();
    const source = { action: "save", currency: "CRC", revision: 0, name: "Aporte de prueba", kind: "own", committed: 150, received: 50 };
    const created = await (await PATCH(request(source, token))).json();
    expect(created.sources[0]).not.toHaveProperty("notes");
    const edit = { ...source, id: created.sources[0].id, revision: 1 };
    expect((await PATCH(request({ ...edit, notes: "x".repeat(FUNDING_NOTE_LIMIT + 1) }, token))).status).toBe(400);
    expect((await PATCH(request({ ...edit, notes: { text: "Inválida" } }, token))).status).toBe(400);
    const notes = "Primer desembolso\nPendiente de confirmar el siguiente.";
    expect((await PATCH(request({ ...edit, notes: " " + notes + " " }, token))).status).toBe(200);
    expect(await (await GET(request())).json()).toEqual({ configured: true });
    expect((await (await GET(request(undefined, token))).json()).sources[0].notes).toBe(notes);
    const saved = await (await PATCH(request({ ...edit, revision: 2, received: 75 }, token))).json();
    expect(saved.sources[0]).toMatchObject({ notes, received: 75 });
    expect((await PATCH(request({ ...edit, revision: 3, received: 75, notes: "" }, token))).status).toBe(200);
    expect((await (await GET(request(undefined, token))).json()).sources[0]).toMatchObject({ notes: "", received: 75 });
  });

  it("binds unlocks to each account and invalidates expired or replaced PIN sessions", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const token = await uncover();
    fixtures.identity.mockResolvedValue({ ...fixtures.admin, uid: "other-admin" });
    expect((await GET(request(undefined, token))).status).toBe(423);
    const otherToken = await uncover("unlock");
    fixtures.identity.mockResolvedValue(fixtures.admin);
    const changed = await POST(request({ action: "change_pin", pin: "845907" }, token));
    expect(changed.status).toBe(200);
    expect((await GET(request(undefined, token))).status).toBe(423);
    fixtures.identity.mockResolvedValue({ ...fixtures.admin, uid: "other-admin" });
    expect((await GET(request(undefined, otherToken))).status).toBe(423);
    fixtures.identity.mockResolvedValue(fixtures.admin);
    const replacement = (await changed.json()).token;
    clock.mockReturnValue(now + 15 * 60_000 + 1);
    expect((await GET(request(undefined, replacement))).status).toBe(423);
  });

  it("throttles repeated incorrect PINs across administrators and allows access after the cooldown", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    await uncover();
    for (const status of [401, 401, 401, 401, 429]) {
      expect((await POST(request({ action: "unlock", pin: "487264" }))).status).toBe(status);
    }
    fixtures.identity.mockResolvedValue({ ...fixtures.admin, uid: "other-admin" });
    expect((await POST(request({ action: "unlock", pin }))).status).toBe(429);
    clock.mockReturnValue(now + 15 * 60_000 + 1);
    const token = await uncover("unlock");
    expect((await POST(request({ action: "lock" }, token))).status).toBe(200);
    expect((await GET(request(undefined, token))).status).toBe(423);
  });
});
