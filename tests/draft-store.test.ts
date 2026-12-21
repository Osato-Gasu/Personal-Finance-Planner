import { describe, expect, it } from "vitest";
import { createInitialState } from "../src/domain/state";
import type { PayrollPlan } from "../src/domain/payroll";
import { calculatePayroll } from "../src/domain/payroll";
import {
  SharedDraftStore,
  mergeCommittedAndDraft,
} from "../src/app/web/draft-store";

function makePayroll(memberId: string, baseMonthlyYen: number): PayrollPlan {
  return {
    id: "p-1",
    memberId,
    targetYear: 2026,
    active: true,
    baseMonthlyYen,
    taxableAllowanceMonthlyYen: 10000,
    averageMonthlyOvertimeMinutes: 600,
    scheduledMonthlyMinutes: 9600,
    overtimeRateBasisPoints: 12500,
    monthlyNonTaxableCommutingYen: 0,
    commutingAllowanceMode: "none",
    nonTaxableCommutingAllowanceYenPerWorkday: 800,
    commutingFuelEstimate: {
      averageWorkdaysPerMonthTenths: null,
      roundTripDistanceKmTenths: null,
      fuelEfficiencyKmPerLiterTenths: null,
      gasolinePriceYenPerLiter: null,
    },
    bonuses: [],
  };
}

describe("SharedDraftStore (2-layer Committed + Draft)", () => {
  it("merges payroll draft without mutating committed state", () => {
    const base = createInitialState();
    const memberId = base.members[0]?.id ?? "";
    expect(memberId).not.toBe("");
    const committedPlan = makePayroll(memberId, 300000);
    const committed: typeof base = {
      ...base,
      payrollPlans: [committedPlan],
    };
    const draftPlan = makePayroll(memberId, 350000);
    const merged = mergeCommittedAndDraft(committed, { payroll: draftPlan });
    const mergedPlan = merged.payrollPlans[0];
    if (!mergedPlan) throw new Error("merged plan missing");

    expect(committed.payrollPlans[0]?.baseMonthlyYen).toBe(300000);
    expect(mergedPlan.baseMonthlyYen).toBe(350000);
    expect(calculatePayroll(committedPlan).monthlyGrossYen).toBe(333438);
    expect(calculatePayroll(mergedPlan).monthlyGrossYen).toBeGreaterThan(
      calculatePayroll(committedPlan).monthlyGrossYen,
    );
  });

  it("preserves draft across re-GET and flags conflict when revision advances", () => {
    const store = new SharedDraftStore();
    const base = createInitialState();
    const memberId = base.members[0]?.id ?? "";
    const v1 = { ...base, payrollPlans: [makePayroll(memberId, 300000)] };
    store.setCommitted(1, v1);

    // User edits payroll without saving
    store.setPayrollDraft(makePayroll(memberId, 360000));
    expect(store.hasDraft()).toBe(true);
    expect(store.hasConflict()).toBe(false);
    expect(store.effectiveState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
      360000,
    );

    // Re-GET with SAME revision keeps draft and no conflict
    store.setCommitted(1, v1);
    expect(store.hasDraft()).toBe(true);
    expect(store.hasConflict()).toBe(false);

    // Re-GET with NEWER revision (another device saved) keeps draft AND flags conflict
    const v2 = { ...base, payrollPlans: [makePayroll(memberId, 310000)] };
    store.setCommitted(2, v2);
    expect(store.hasDraft()).toBe(true);
    expect(store.hasConflict()).toBe(true);
    expect(store.committed()?.state.payrollPlans[0]?.baseMonthlyYen).toBe(
      310000,
    );
    expect(store.effectiveState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
      360000,
    );
  });

  it("clears draft only on confirmSave or explicit discard", () => {
    const store = new SharedDraftStore();
    const base = createInitialState();
    const memberId = base.members[0]?.id ?? "";
    const v1 = { ...base, payrollPlans: [makePayroll(memberId, 300000)] };
    store.setCommitted(1, v1);

    store.setPayrollDraft(makePayroll(memberId, 400000));
    expect(store.scopes()).toEqual(["payroll"]);

    // Explicit discard restores committed view
    store.discard();
    expect(store.hasDraft()).toBe(false);
    expect(store.effectiveState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
      300000,
    );

    // Confirm save updates committed and clears draft
    const nextPlan = makePayroll(memberId, 420000);
    store.setPayrollDraft(nextPlan);
    store.confirmSave(2, { ...v1, payrollPlans: [nextPlan] });
    expect(store.hasDraft()).toBe(false);
    expect(store.hasConflict()).toBe(false);
    expect(store.committed()?.revision).toBe(2);
    expect(store.effectiveState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
      420000,
    );
  });

  it("does not return a new reference when no draft is active", () => {
    const base = createInitialState();
    expect(mergeCommittedAndDraft(base, {})).toBe(base);
  });
});
