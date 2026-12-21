import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/app/web/local-first/types";
import {
  computeDomainDiffs,
  mergeDocuments3Way,
  resolveConflictChoice,
} from "../src/app/web/local-first/merge-3way";

describe("local-first 3-way merge & UUID/Tombstone", () => {
  it("auto-merges non-overlapping Actuals and Assumptions without data loss", () => {
    const base = createEmptyDocument();
    base.actuals.payroll = { baseMonthlyYen: 300000, allowanceYen: 10000 };
    base.assumptions.nisaSim = { monthlyYen: 50000 };

    const local = structuredClone(base);
    local.actuals.payroll.baseMonthlyYen = 350000;

    const remote = structuredClone(base);
    remote.actuals.payroll.allowanceYen = 20000;
    remote.assumptions.nisaSim.monthlyYen = 60000;

    const result = mergeDocuments3Way(base, local, remote);
    expect(result.conflicts).toEqual([]);
    expect(result.merged.actuals.payroll).toEqual({
      baseMonthlyYen: 350000,
      allowanceYen: 20000,
    });
    expect(result.merged.assumptions.nisaSim).toEqual({ monthlyYen: 60000 });
  });

  it("auto-merges UUID lists with concurrent additions and Tombstone deletions", () => {
    const base = createEmptyDocument();
    base.actuals.budgetItems = [
      { id: "row-1", label: "家賃", yen: 100000 },
      { id: "row-2", label: "通信費", yen: 5000 },
    ];

    const local = structuredClone(base);
    local.actuals.budgetItems.push({ id: "row-local", label: "本", yen: 2000 });
    const row2 = local.actuals.budgetItems.find((r) => r.id === "row-2");
    if (row2) row2.deletedAt = "2026-12-21T10:00:00.000Z";

    const remote = structuredClone(base);
    remote.actuals.budgetItems.push({
      id: "row-remote",
      label: "光熱費",
      yen: 12000,
    });

    const result = mergeDocuments3Way(base, local, remote);
    expect(result.conflicts).toEqual([]);
    const byId = new Map(
      result.merged.actuals.budgetItems.map((row) => [row.id, row]),
    );
    expect(byId.get("row-1")?.yen).toBe(100000);
    expect(byId.get("row-2")?.deletedAt).toBe("2026-12-21T10:00:00.000Z");
    expect(byId.get("row-local")?.label).toBe("本");
    expect(byId.get("row-remote")?.label).toBe("光熱費");
  });

  it("detects true conflict on same monetary field and resolves via explicit 2-choice", () => {
    const base = createEmptyDocument();
    base.actuals.payroll = { baseMonthlyYen: 300000 };

    const local = structuredClone(base);
    local.actuals.payroll.baseMonthlyYen = 380000;

    const remote = structuredClone(base);
    remote.actuals.payroll.baseMonthlyYen = 360000;

    const result = mergeDocuments3Way(base, local, remote);
    expect(result.conflicts).toHaveLength(1);
    const conflict = result.conflicts[0];
    if (!conflict) throw new Error("expected conflict");
    expect(conflict.path).toBe("actuals.payroll.baseMonthlyYen");
    expect(conflict.local).toBe(380000);
    expect(conflict.remote).toBe(360000);

    const choseRemote = resolveConflictChoice(
      result.merged,
      conflict,
      "remote",
    );
    expect(choseRemote.actuals.payroll.baseMonthlyYen).toBe(360000);
    const choseLocal = resolveConflictChoice(result.merged, conflict, "local");
    expect(choseLocal.actuals.payroll.baseMonthlyYen).toBe(380000);
  });

  it("allows silent Last-Write-Wins strictly for UI preferences", () => {
    const base = createEmptyDocument();
    base.ui = { sortOrder: "asc" };
    const local = structuredClone(base);
    local.ui = { sortOrder: "desc" };
    const remote = structuredClone(base);
    remote.ui = { sortOrder: "name", filters: { month: "2026-12" } };

    const result = mergeDocuments3Way(base, local, remote);
    expect(result.conflicts).toEqual([]);
    expect(result.merged.ui).toEqual({
      sortOrder: "desc",
      filters: { month: "2026-12" },
    });
  });

  it("computes domain diffs and returns empty array on zero-diff", () => {
    const base = createEmptyDocument();
    base.actuals.payroll = { baseMonthlyYen: 300000 };
    base.actuals.budgetItems = [{ id: "u-1", label: "食費", yen: 40000 }];

    // Reverted back to base -> zero diff!
    const same = structuredClone(base);
    expect(computeDomainDiffs(base, same)).toEqual([]);

    // Tombstone + payroll change produce exact domain diffs
    const next = structuredClone(base);
    next.actuals.payroll.baseMonthlyYen = 320000;
    const item = next.actuals.budgetItems[0];
    if (item) item.deletedAt = "2026-12-21T11:00:00.000Z";
    const diffs = computeDomainDiffs(base, next);
    expect(diffs).toHaveLength(2);
    expect(diffs.find((d) => d.domain === "payroll")?.op).toBe("set");
    expect(diffs.find((d) => d.domain === "budget")?.op).toBe("tombstone");
  });
});
