import { describe, expect, it, vi } from "vitest";
import {
  appStateToLocalFirstDocument,
  LocalFirstController,
  type ConflictReport,
  type LocalFirstEscalation,
} from "../src/app/web/local-first/controller";
import { MemoryLocalFirstBackend } from "../src/app/web/local-first/idb-store";
import type {
  OutboxSendOutcome,
  OutboxTransport,
} from "../src/app/web/local-first/outbox";
import { syntheticHistory } from "./fixtures/migration";
import type { PayrollPlan } from "../src/domain/payroll";

function makeSamplePlan(id = "plan-1", baseMonthlyYen = 350000): PayrollPlan {
  return {
    id,
    memberId: "member-self",
    targetYear: 2026,
    active: true,
    baseMonthlyYen,
    taxableAllowanceMonthlyYen: 20000,
    averageMonthlyOvertimeMinutes: 600,
    scheduledMonthlyMinutes: 9600,
    overtimeRateBasisPoints: 12500,
    monthlyNonTaxableCommutingYen: 0,
    commutingFuelEstimate: {
      averageWorkdaysPerMonthTenths: 200,
      roundTripDistanceKmTenths: 100,
      fuelEfficiencyKmPerLiterTenths: 150,
      gasolinePriceYenPerLiter: 170,
    },
    commutingAllowanceMode: "none",
    nonTaxableCommutingAllowanceYenPerWorkday: 0,
    bonuses: [],
  };
}

function makeFakeTransport(
  impl?: Partial<OutboxTransport>,
): OutboxTransport & { sentOps: unknown[] } {
  const sentOps: unknown[] = [];
  let rev = 1;
  return {
    sentOps,
    async send(op) {
      sentOps.push(op);
      if (impl?.send) return impl.send(op);
      rev += 1;
      return Promise.resolve({ kind: "confirmed", newRevision: rev });
    },
    async checkOperation(operationId) {
      if (impl?.checkOperation) return impl.checkOperation(operationId);
      return Promise.resolve({ found: false });
    },
  };
}

describe("LocalFirstController (Phase 3)", () => {
  it("projects AppState respecting Actuals / Assumptions boundaries", () => {
    const state = syntheticHistory();
    state.payrollPlans = [makeSamplePlan("p1", 320000)];
    const doc = appStateToLocalFirstDocument(state);
    expect(doc.actuals.payroll.p1).toBeDefined();
    expect(doc.assumptions.nisaSim).toHaveProperty("nisaPlans");
    expect(doc.assumptions.repaymentSim).toHaveProperty("repaymentPlans");
    expect(doc.assumptions.savingsSim).toHaveProperty("scenarios");
  });

  it("propagates payroll edits immediately without save button and auto-syncs via outbox", async () => {
    const backend = new MemoryLocalFirstBackend();
    const transport = makeFakeTransport();
    const controller = new LocalFirstController({ backend, transport });
    const listener = vi.fn();
    controller.subscribe(listener);

    const initial = syntheticHistory();
    initial.payrollPlans = [makeSamplePlan("p1", 300000)];
    await controller.reconcileServerState(1, initial);

    const updated = makeSamplePlan("p1", 400000);
    controller.applyPayrollEdit(updated, "blur-or-leave");

    // Immediate synchronous update across subscribers.
    expect(controller.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
      400000,
    );
    expect(listener).toHaveBeenCalled();

    // Flush persists atomically and sends diff via outbox.
    await controller.flushNow();
    expect(transport.sentOps).toHaveLength(1);
    expect(controller.snapshot().syncMeta.serverRevision).toBe(2);

    // Reloading a new controller instance hydrates persisted local state.
    const reloaded = new LocalFirstController({ backend, transport });
    const hydrated = await reloaded.hydrateFromLocal();
    expect(hydrated).not.toBeNull();
    expect(
      (hydrated?.localState.actuals.payroll.p1 as PayrollPlan).baseMonthlyYen,
    ).toBe(400000);

    controller.dispose();
    reloaded.dispose();
  });

  it("retries after transient failure and catches up on reconnect", async () => {
    const backend = new MemoryLocalFirstBackend();
    let attempt = 0;
    const transport = makeFakeTransport({
      send: () => {
        attempt += 1;
        if (attempt === 1) {
          return Promise.resolve({
            kind: "failed",
            offline: true,
            message: "offline",
          } satisfies OutboxSendOutcome);
        }
        return Promise.resolve({ kind: "confirmed", newRevision: 2 });
      },
    });
    const escalations: LocalFirstEscalation[] = [];
    const controller = new LocalFirstController({
      backend,
      transport,
      onEscalation: (e) => escalations.push(e),
    });

    const initial = syntheticHistory();
    initial.payrollPlans = [makeSamplePlan("p1", 300000)];
    await controller.reconcileServerState(1, initial);

    controller.applyPayrollEdit(makeSamplePlan("p1", 350000), "blur-or-leave");
    await controller.flushNow();
    expect(attempt).toBe(1);
    // Offline transient failure must NOT escalate immediately.
    expect(escalations).toHaveLength(0);
    expect(controller.snapshot().syncMeta.inFlight).not.toBeNull();

    // Reconnect flush retries the same operation and succeeds.
    await controller.flushNow();
    expect(attempt).toBe(2);
    expect(controller.snapshot().syncMeta.serverRevision).toBe(2);
    expect(controller.snapshot().syncMeta.inFlight).toBeNull();
    controller.dispose();
  });

  it("auto-merges non-overlapping edits and surfaces true conflicts for explicit 2-choice", async () => {
    const backend = new MemoryLocalFirstBackend();
    const transport = makeFakeTransport();
    const conflicts: ConflictReport[] = [];
    const controller = new LocalFirstController({
      backend,
      transport,
      onConflicts: (r) => conflicts.push(r),
    });

    const base = syntheticHistory();
    base.payrollPlans = [makeSamplePlan("p1", 300000)];
    await controller.reconcileServerState(1, base);

    // Local edits p1.
    controller.applyPayrollEdit(makeSamplePlan("p1", 360000), "text-or-number");

    // Remote edits p2 (non-overlapping) -> auto-merges cleanly!
    const remoteNonOverlap = syntheticHistory();
    remoteNonOverlap.payrollPlans = [
      makeSamplePlan("p1", 300000),
      makeSamplePlan("p2", 250000),
    ];
    const r1 = await controller.reconcileServerState(2, remoteNonOverlap);
    expect(r1).toBeNull();
    expect(
      (controller.snapshot().localState.actuals.payroll.p1 as PayrollPlan)
        .baseMonthlyYen,
    ).toBe(360000);
    expect(
      (controller.snapshot().localState.actuals.payroll.p2 as PayrollPlan)
        .baseMonthlyYen,
    ).toBe(250000);

    // Remote ALSO edits p1 -> true conflict surfaced instead of silent overwrite.
    const remoteConflict = syntheticHistory();
    remoteConflict.payrollPlans = [
      makeSamplePlan("p1", 390000),
      makeSamplePlan("p2", 250000),
    ];
    const r2 = await controller.reconcileServerState(3, remoteConflict);
    expect(r2).not.toBeNull();
    expect(conflicts).toHaveLength(1);
    const firstConflict = r2?.conflicts[0];
    if (!firstConflict) throw new Error("Expected a conflict");

    await controller.resolveConflict(firstConflict, "remote");
    expect(controller.pendingConflicts()).toBeNull();
    expect(
      (controller.snapshot().localState.actuals.payroll.p1 as PayrollPlan)
        .baseMonthlyYen,
    ).toBe(390000);
    controller.dispose();
  });

  it("stops retry and escalates on permanent 422 error", async () => {
    const backend = new MemoryLocalFirstBackend();
    const transport = makeFakeTransport({
      send: () =>
        Promise.resolve({
          kind: "failed",
          status: 422,
          message: "validation-failed",
        }),
    });
    const escalations: LocalFirstEscalation[] = [];
    const controller = new LocalFirstController({
      backend,
      transport,
      onEscalation: (e) => escalations.push(e),
    });

    const initial = syntheticHistory();
    initial.payrollPlans = [makeSamplePlan("p1", 300000)];
    await controller.reconcileServerState(1, initial);

    controller.applyPayrollEdit(makeSamplePlan("p1", 310000), "blur-or-leave");
    await controller.flushNow();

    expect(escalations).toHaveLength(1);
    expect(escalations[0]?.reason).toBe("permanent-error");
    expect(controller.snapshot().syncMeta.lastErrorKind).toBe("permanent");
    controller.dispose();
  });
});
