import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ actor: vi.fn(), payload: vi.fn(), link: vi.fn(), view: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireTabAccess: mocks.actor }));
vi.mock("@/lib/workbook-store", () => ({ budgetPayload: mocks.payload }));
vi.mock("@/lib/google-budget", () => ({ googleBudgetRef: mocks.link }));
vi.mock("@/lib/drive-budget-store", () => ({ driveBudgetView: mocks.view }));

import { GET } from "@/app/api/budget/route";

const saved = { currency: "CRC", objective: 2000, spent: 1600, lines: [{ id: "line-a", paid: 1600 }], editingAllowed: true, planVersion: 3, paymentLedgerRevision: 8 };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ uid: "admin-a", projectId: "authorized-project", role: "admin" });
  mocks.payload.mockResolvedValue(saved);
  mocks.link.mockReturnValue({ get: async () => ({ data: () => undefined }) });
});

describe("published budget reads", () => {
  it("checks access before loading a project", async () => {
    mocks.actor.mockResolvedValue(null);
    const response = await GET();
    expect(response.status).toBe(403);
    expect(mocks.actor).toHaveBeenCalledExactlyOnceWith("budget");
    expect(mocks.payload).not.toHaveBeenCalled();
    expect(mocks.link).not.toHaveBeenCalled();
    expect(mocks.view).not.toHaveBeenCalled();
  });

  it("returns the saved plan and current ledger in one read", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(saved);
    expect(mocks.payload).toHaveBeenCalledExactlyOnceWith("authorized-project");
    expect(mocks.link).toHaveBeenCalledExactlyOnceWith("authorized-project");
  });

  it("keeps the ledger visible after a previous explicit sync failed", async () => {
    const error = "El historial de pagos de Google cambió.";
    mocks.link.mockReturnValue({ get: async () => ({ data: () => ({ error }) }) });
    const response = await GET();
    expect(await response.json()).toEqual({ ...saved, editingAllowed: false, googleSyncError: error });
    expect(mocks.payload).toHaveBeenCalledOnce();
  });

  it.each([
    [{ role: "admin" }, true],
    [{ role: "viewer" }, false],
    [{ role: "editor", accessLinkId: "link" }, false],
    [{ role: "editor", anonymousLink: true }, false],
  ] as const)("returns the last applied Drive analysis and protects the link for %j", async (access, canSeeLink) => {
    const view = { fileUrl: "https://docs.google.com/spreadsheets/d/synthetic", items: { "line-a": { sources: [] } } };
    mocks.actor.mockResolvedValue({ projectId: "authorized-project", ...access });
    mocks.payload.mockResolvedValue({ ...saved, driveBudgetMode: true });
    mocks.view.mockResolvedValue(view);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ driveBudget: { ...view, fileUrl: canSeeLink ? view.fileUrl : "" } });
    expect(mocks.view).toHaveBeenCalledExactlyOnceWith("authorized-project");
  });

  it("reports when the saved plan cannot be loaded", async () => {
    mocks.payload.mockRejectedValueOnce(new Error("Saved workbook unavailable"));
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Saved workbook unavailable" });
    expect(mocks.payload).toHaveBeenCalledOnce();
    expect(mocks.link).not.toHaveBeenCalled();
  });
});
