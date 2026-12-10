import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ actor: vi.fn(), analyze: vi.fn(), apply: vi.fn(), review: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireTabAccess: mock.actor }));
vi.mock("@/lib/drive-budget-store", () => ({ analyzeDriveBudget: mock.analyze, applyDriveBudget: mock.apply, pendingDriveBudgetReview: mock.review }));

import { GET, POST } from "@/app/api/budget/analysis/route";

const post = (body: unknown) => POST(new Request("http://localhost/api/budget/analysis", { method: "POST", body: JSON.stringify(body) }));

describe("manual budget analysis route", () => {
  beforeEach(() => vi.resetAllMocks());

  it("requires budget administrator access and excludes read links before any operation", async () => {
    await expect(post({ action: "analyze" })).resolves.toMatchObject({ status: 403 });
    expect(mock.actor).toHaveBeenCalledWith("budget", ["admin"]);
    mock.actor.mockResolvedValue({ projectId: "owned", uid: "viewer", accessLinkId: "link" });
    await expect(GET()).resolves.toMatchObject({ status: 403 });
    await expect(post({ action: "apply", confirm: true })).resolves.toMatchObject({ status: 403 });
    expect(mock.analyze).not.toHaveBeenCalled();
    expect(mock.apply).not.toHaveBeenCalled();
    expect(mock.review).not.toHaveBeenCalled();
  });

  it("only analyzes on explicit POST and uses the authenticated project", async () => {
    mock.actor.mockResolvedValue({ projectId: "owned", uid: "owner", email: "owner@example.test" });
    mock.review.mockResolvedValue(null);
    await expect(GET()).resolves.toMatchObject({ status: 200 });
    expect(mock.analyze).not.toHaveBeenCalled();
    await expect(post({ action: "analyze", projectId: "foreign" })).resolves.toMatchObject({ status: 200 });
    expect(mock.analyze).toHaveBeenCalledWith("owned", expect.any(AbortSignal));
    await expect(post({ action: "apply", id: "review", choices: [], impactToken: "token" })).resolves.toMatchObject({ status: 400 });
    expect(mock.apply).not.toHaveBeenCalled();
    await expect(post({ action: "apply", id: "review", choices: [], impactToken: "token", confirm: true, projectId: "foreign" })).resolves.toMatchObject({ status: 200 });
    expect(mock.apply).toHaveBeenCalledWith("owned", "owner", "owner@example.test", "review", [], "token");
  });
});
