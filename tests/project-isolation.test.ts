import { describe, expect, it, vi } from "vitest";
import { LEGACY_PROJECT_ID, membershipId, personalProjectId, projectConfigDoc, projectScopedId, projectStoragePrefix } from "@/lib/project";
import { createStarterWorkbook, loadWorkbook, readBudgetLines, writeWorkbook } from "@/lib/workbook";

describe("project isolation", () => {
  it("uses disjoint identifiers and storage paths for personal workspaces", () => {
    const first = personalProjectId("qa-user-one");
    const second = personalProjectId("qa-user-two");
    expect(first).not.toBe(second);
    expect(membershipId(first, "qa-user-one")).not.toBe(membershipId(second, "qa-user-two"));
    expect(projectConfigDoc(first)).toBe(first);
    expect(projectStoragePrefix(first)).toBe(`house-planner/projects/${first}`);
    expect(projectScopedId(first, "budget-line")).toBe(`${first}__budget-line`);
  });

  it("preserves every legacy production location for the existing shared project", () => {
    expect(projectConfigDoc(LEGACY_PROJECT_ID)).toBe("production");
    expect(projectStoragePrefix(LEGACY_PROJECT_ID)).toBe("house-planner/production");
    expect(projectScopedId(LEGACY_PROJECT_ID, "budget-line")).toBe("budget-line");
  });

  it("uses the installation's existing project for unscoped legacy records", async () => {
    vi.stubEnv("NEXT_PUBLIC_HOUSE_PLANNER_LEGACY_PROJECT_ID", "existing-project");
    vi.stubEnv("HOUSE_PLANNER_LEGACY_PROJECT_NAME", "Existing project");
    vi.resetModules();
    try {
      const project = await import("@/lib/project");
      expect(project.LEGACY_PROJECT_ID).toBe("existing-project");
      expect(project.LEGACY_PROJECT_NAME).toBe("Existing project");
      expect(project.projectConfigDoc("existing-project")).toBe("production");
      expect(project.projectStoragePrefix("existing-project")).toBe("house-planner/production");
      expect(project.projectScopedId("existing-project", "budget-line")).toBe("budget-line");
      expect(project.projectConfigDoc("sample-house")).toBe("sample-house");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("creates a fictional blank starter budget without legacy project content", async () => {
    const workbook = await loadWorkbook(await writeWorkbook(createStarterWorkbook()));
    const serialized = workbook.worksheets.flatMap((sheet) => [sheet.name, ...sheet.getSheetValues().flatMap((row) => Array.isArray(row) ? row.map(String) : [])]).join(" ");
    expect(serialized).not.toMatch(/Sample/i);
    expect(readBudgetLines(workbook)).toMatchObject([{ chapter: "General", item: "Nueva partida", objective: 0, excess: 0, paid: 0 }]);
  });
});
