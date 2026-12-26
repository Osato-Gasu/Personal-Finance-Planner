import type { OutboxOperation as TestOperation } from "../src/app/web/local-first/types";
function testDiffs(op: TestOperation) {
  if (op.kind === "full") throw new Error("expected diff operation");
  return op.diffs;
}
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyDomainDiffsToAppState } from "../src/sync/diff-api";
import {
  appStateToLocalFirstDocument,
  createHttpDiffTransport,
  LocalFirstController,
  type ConflictReport,
  type LocalFirstEscalation,
} from "../src/app/web/local-first/controller";
import {
  createIndexedDbBackend,
  MemoryLocalFirstBackend,
} from "../src/app/web/local-first/idb-store";
import type {
  OutboxSendOutcome,
  OutboxTransport,
} from "../src/app/web/local-first/outbox";
import type { ConflictItem } from "../src/app/web/local-first/types";
import { syntheticHistory } from "./fixtures/migration";
import type { PayrollPlan } from "../src/domain/payroll";
import {
  exchange,
  forget,
  invalidation,
  SessionChanged,
} from "../src/sync/client";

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

  describe("server copies read while a send is open", () => {
    // Undisposed controllers share the runtime's tab channel and web lock.
    let opened: LocalFirstController | undefined;
    afterEach(() => {
      opened?.dispose();
    });
    async function openSend(committed: boolean | "unknown" = false) {
      const confirms: ((outcome: OutboxSendOutcome) => void)[] = [];
      let checking: Promise<void> | undefined;
      let checks = 0;
      const transport = makeFakeTransport({
        send: () => new Promise((resolve) => confirms.push(resolve)),
        checkOperation: async () => {
          checks += 1;
          await checking;
          return committed === "unknown"
            ? Promise.reject(new Error("offline"))
            : committed
              ? { found: true, newRevision: 2 }
              : { found: false };
        },
      });
      const backend = new MemoryLocalFirstBackend();
      const controller = new LocalFirstController({ backend, transport });
      opened = controller;
      const at = (yen: number) => ({
        ...syntheticHistory(),
        payrollPlans: [makeSamplePlan("p1", yen)],
      });
      const edit = (yen: number) => {
        controller.applyPayrollEdit(makeSamplePlan("p1", yen), "blur-or-leave");
      };
      const shown = () =>
        controller.currentState()?.payrollPlans[0]?.baseMonthlyYen;
      const sent = (count: number) =>
        vi.waitFor(() => {
          expect(transport.sentOps).toHaveLength(count);
        });
      await controller.reconcileServerState(1, at(300000));
      edit(320000);
      const flushing = controller.flushNow();
      await sent(1);
      return {
        backend,
        holdChecks: (until: Promise<void> | undefined) => {
          checking = until;
        },
        checks: () => checks,
        confirms,
        transport,
        controller,
        at,
        edit,
        shown,
        sent,
        flushing,
      };
    }

    it("keeps an edit that returns to the old value and sends it after the open one", async () => {
      const t = await openSend();
      t.edit(300000);
      await t.controller.reconcileServerState(1, t.at(300000));
      expect(t.shown()).toBe(300000);
      expect(t.controller.hasPendingEdits()).toBe(true);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      await t.sent(2);
      expect(JSON.stringify(t.transport.sentOps[1])).toContain("300000");
      expect(t.transport.sentOps[1]).toMatchObject({ baseRevision: 2 });
      t.confirms[1]?.({ kind: "confirmed", newRevision: 3 });
      await vi.waitFor(() => {
        expect(t.controller.hasPendingEdits()).toBe(false);
      });
      expect(t.shown()).toBe(300000);
    });

    it("keeps the returned value when the server copy already has the open one, then asks for a re-read", async () => {
      const t = await openSend(true);
      t.edit(300000);
      expect(
        await t.controller.reconcileServerState(2, t.at(320000)),
      ).toBeNull();
      expect(t.shown()).toBe(300000);
      expect(t.controller.hasPendingEdits()).toBe(true);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      expect(t.controller.needsCanonicalRefresh()).toBe(true);
      await t.controller.reconcileServerState(2, t.at(320000));
      expect(t.controller.needsCanonicalRefresh()).toBe(false);
      expect(t.shown()).toBe(300000);
      await t.sent(2);
      expect(t.transport.sentOps[1]).toMatchObject({ baseRevision: 2 });
      t.confirms[1]?.({ kind: "confirmed", newRevision: 3 });
      await vi.waitFor(() => {
        expect(t.controller.hasPendingEdits()).toBe(false);
      });
    });

    it("takes another device's return to the old value after the sent edit was committed", async () => {
      const t = await openSend(true);
      expect(
        await t.controller.reconcileServerState(3, t.at(300000)),
      ).toBeNull();
      expect(t.shown()).toBe(300000);
      expect(t.controller.hasPendingEdits()).toBe(false);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
    });

    it("stores the operation before sending, so a crash still learns its fate", async () => {
      const t = await openSend(true);
      const stored = await t.backend.readAll();
      expect(stored?.syncMeta.inFlight?.operationId).toBe(
        (t.transport.sentOps[0] as { operationId: string }).operationId,
      );
      const restarted = new LocalFirstController({
        backend: t.backend,
        transport: t.transport,
      });
      opened = restarted;
      expect(await restarted.reconcileServerState(3, t.at(300000))).toBeNull();
      expect(restarted.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
        300000,
      );
      expect(restarted.hasPendingEdits()).toBe(false);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      t.controller.dispose();
    });

    it("does not send an operation it could not store", async () => {
      const t = await openSend(true);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      vi.spyOn(t.backend, "writeAtomic").mockRejectedValue(new Error("quota"));
      t.edit(330000);
      await t.controller.flushNow();
      expect(t.transport.sentOps).toHaveLength(1);
      expect(t.controller.hasPendingEdits()).toBe(true);
    });

    it("discards an older copy that arrives after a newer one was applied", async () => {
      const t = await openSend(true);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      const readMark = t.controller.readMark();
      await t.controller.reconcileServerState(4, t.at(340000), readMark);
      await t.controller.reconcileServerState(3, t.at(330000), readMark);
      expect(t.shown()).toBe(340000);
      expect(t.controller.ownConfirmedRevision()).toBe(4);
    });

    it("sends nothing while a new conflict is still being stored", async () => {
      const t = await openSend(true);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      t.edit(330000);
      const write = t.backend.writeAtomic.bind(t.backend);
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const spy = vi
        .spyOn(t.backend, "writeAtomic")
        .mockImplementation(async (...args) => {
          await held;
          return write(...args);
        });
      const reconciling = t.controller.reconcileServerState(3, t.at(340000));
      await vi.waitFor(() => {
        expect(spy).toHaveBeenCalled();
      });
      const flushing = t.controller.flushNow();
      release();
      expect((await reconciling)?.conflicts).toHaveLength(1);
      await flushing;
      expect(t.transport.sentOps).toHaveLength(1);
    });

    it("never steps back behind a version another tab has stored", async () => {
      const t = await openSend(true);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      const readMark = t.controller.readMark();
      const peer = new LocalFirstController({
        backend: t.backend,
        transport: t.transport,
      });
      await peer.reconcileServerState(3, t.at(350000));
      peer.dispose();
      await t.controller.reloadFromLocalStore();
      await t.controller.reconcileServerState(2, t.at(320000), readMark);
      expect(t.shown()).toBe(350000);
      expect(t.controller.isAheadOf(2)).toBe(true);
      expect((await t.backend.readAll())?.syncMeta.serverRevision).toBe(3);
      // A later read is accepted even when it is older (restored server).
      const again = t.controller.readMark();
      await t.controller.reconcileServerState(2, t.at(320000), again);
      expect(t.shown()).toBe(320000);
    });

    it("keeps the returned value when another tab's notice arrives during the send", async () => {
      const t = await openSend(true);
      t.edit(300000);
      await t.controller.reloadFromLocalStore();
      expect(t.shown()).toBe(300000);
      const { inFlight, queuedDiffs } = t.controller.snapshot().syncMeta;
      expect(JSON.stringify(inFlight?.diffs)).toContain("320000");
      expect(JSON.stringify(queuedDiffs)).toContain("300000");
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      await t.controller.reconcileServerState(2, t.at(320000));
      await t.sent(2);
      expect(t.transport.sentOps[1]).toMatchObject({ baseRevision: 2 });
      expect(JSON.stringify(t.transport.sentOps[1])).toContain("300000");
      t.confirms[1]?.({ kind: "confirmed", newRevision: 3 });
      await vi.waitFor(() => {
        expect(t.controller.hasPendingEdits()).toBe(false);
      });
    });

    // Another tab stores its own edit of the same plan (on top of what is stored).
    async function storePeerEdit(
      t: Awaited<ReturnType<typeof openSend>>,
      change: Partial<PayrollPlan>,
    ) {
      const stored = await t.backend.readAll();
      if (!stored) throw new Error("nothing stored");
      const plan = stored.localState.actuals.payroll.p1 as PayrollPlan;
      stored.localState.actuals.payroll.p1 = { ...plan, ...change };
      await t.backend.writeAtomic(stored);
    }

    it("does not resend when a conflict appears while the operation is checked", async () => {
      const t = await openSend();
      t.confirms[0]?.({ kind: "ambiguous" });
      await t.flushing;
      let release: () => void = () => undefined;
      t.holdChecks(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      const resending = t.controller.flushNow();
      await vi.waitFor(() => {
        expect(t.checks()).toBe(1);
      });
      await storePeerEdit(t, { baseMonthlyYen: 350000 });
      t.edit(360000);
      await t.controller.reloadFromLocalStore();
      expect(t.controller.pendingConflicts()?.conflicts).toHaveLength(1);
      release();
      await resending;
      expect(t.transport.sentOps).toHaveLength(1);
    });

    it("takes only the edits from a stored copy that is older than an own confirmation", async () => {
      const t = await openSend(true);
      await storePeerEdit(t, { taxableAllowanceMonthlyYen: 25000 });
      const read = t.backend.readAll.bind(t.backend);
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const older = await read();
      const spy = vi
        .spyOn(t.backend, "readAll")
        .mockImplementationOnce(async () => {
          await held;
          return older;
        });
      const reloading = t.controller.reloadFromLocalStore();
      await vi.waitFor(() => {
        expect(spy).toHaveBeenCalled();
      });
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      release();
      await reloading;
      expect(t.shown()).toBe(320000);
      // TASK-187: another writer advanced the stored version during the send,
      // so the late confirmation changes nothing of it.
      const stored = await read();
      expect(stored?.syncMeta.serverRevision).toBe(1);
      expect(stored?.syncMeta.inFlight?.operationId).toBe(
        older?.syncMeta.inFlight?.operationId,
      );
      expect(stored?.localState.actuals.payroll.p1).toMatchObject({
        baseMonthlyYen: 320000,
        taxableAllowanceMonthlyYen: 25000,
      });
      expect(t.transport.sentOps).toHaveLength(1);
      expect(t.controller.needsCanonicalRefresh()).toBe(true);
      // The same id is looked up again against the latest version.
      await t.controller.reconcileServerState(2, t.at(320000));
      await t.sent(2);
      expect(t.transport.sentOps[1]).toMatchObject({ baseRevision: 2 });
      expect(JSON.stringify(t.transport.sentOps[1])).toContain("25000");
      t.confirms[1]?.({ kind: "confirmed", newRevision: 3 });
      await vi.waitFor(() => {
        expect(t.controller.hasPendingEdits()).toBe(false);
      });
    });

    // Another tab that still shows version 1 stores its own edit from there.
    async function storeOutdatedCopy(
      t: Awaited<ReturnType<typeof openSend>>,
      change: Partial<PayrollPlan>,
      conflicts: ConflictItem[] = [],
    ) {
      const stored = await t.backend.readAll();
      if (!stored) throw new Error("nothing stored");
      const at = (extra: Partial<PayrollPlan>) => {
        const doc = structuredClone(stored.localState);
        doc.actuals.payroll.p1 = { ...makeSamplePlan("p1", 300000), ...extra };
        return doc;
      };
      const older = {
        localState: at(change),
        committedBase: at({}),
        syncMeta: {
          ...stored.syncMeta,
          serverRevision: 1,
          inFlight: null,
          queuedDiffs: [],
          pendingConflicts: conflicts,
        },
      };
      await t.backend.writeAtomic(older);
      return older;
    }

    it.each(["before", "during"] as const)(
      "keeps the confirmed value when an outdated copy was stored %s the read",
      async (when) => {
        const t = await openSend(true);
        const confirm = async () => {
          t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
          await t.flushing;
        };
        if (when === "before") await confirm();
        const older = await storeOutdatedCopy(t, {
          taxableAllowanceMonthlyYen: 25000,
        });
        if (when === "during") {
          let release: () => void = () => undefined;
          const held = new Promise<void>((resolve) => {
            release = resolve;
          });
          const spy = vi
            .spyOn(t.backend, "readAll")
            .mockImplementationOnce(async () => {
              await held;
              return older;
            });
          const reloading = t.controller.reloadFromLocalStore();
          await vi.waitFor(() => {
            expect(spy).toHaveBeenCalled();
          });
          await confirm();
          release();
          await reloading;
        } else await t.controller.reloadFromLocalStore();
        expect(t.controller.needsCanonicalRefresh()).toBe(true);
        expect(t.controller.pendingConflicts()).toBeNull();
        const stored = await t.backend.readAll();
        expect(stored?.syncMeta.serverRevision).toBe(2);
        for (const plan of [
          stored?.localState.actuals.payroll.p1 as PayrollPlan,
          t.controller.currentState()?.payrollPlans[0],
        ])
          expect(plan).toMatchObject({
            baseMonthlyYen: 320000,
            taxableAllowanceMonthlyYen: 25000,
          });
        await t.sent(2);
        const second = JSON.stringify(t.transport.sentOps[1]);
        expect(second).toContain("320000");
        expect(second).toContain("25000");
        expect(second).not.toContain("300000");
        t.confirms[1]?.({ kind: "confirmed", newRevision: 3 });
        await vi.waitFor(() => {
          expect(t.controller.hasPendingEdits()).toBe(false);
        });
      },
    );

    describe("an outdated copy with an operation of unknown fate", () => {
      const path = "actuals.payroll.p1";
      async function storeOpenOperation(
        yen: number,
        { later = yen, committed = false } = {},
      ) {
        const fate: { found: boolean | null } = { found: null };
        const t = await openSend(true);
        t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
        await t.flushing;
        if (committed) {
          // This tab has already read the version that contains it.
          const server = t.at(320000);
          server.payrollPlans[0] = {
            ...makeSamplePlan("p1", 320000),
            taxableAllowanceMonthlyYen: yen,
          };
          await t.controller.reconcileServerState(3, server);
        }
        const checked: string[] = [];
        t.transport.checkOperation = (id) => {
          checked.push(id);
          return fate.found === null
            ? Promise.reject(new Error("offline"))
            : Promise.resolve(
                fate.found ? { found: true, newRevision: 2 } : { found: false },
              );
        };
        const older = await storeOutdatedCopy(t, {
          taxableAllowanceMonthlyYen: later,
        });
        const value = {
          ...makeSamplePlan("p1", 300000),
          taxableAllowanceMonthlyYen: yen,
        };
        await t.backend.writeAtomic({
          ...older,
          syncMeta: {
            ...older.syncMeta,
            inFlight: {
              operationId: "peer-op",
              baseRevision: 1,
              diffs: [
                { domain: "payroll", layer: "actuals", path, op: "set", value },
              ],
              createdAt: "2026-12-22T00:00:00.000Z",
              status: "ambiguous",
            },
          },
        });
        const allowance = () =>
          t.controller.currentState()?.payrollPlans[0]
            ?.taxableAllowanceMonthlyYen;
        const finish = async () => {
          t.confirms[1]?.({ kind: "confirmed", newRevision: 4 });
          await vi.waitFor(() => {
            expect(t.controller.hasPendingEdits()).toBe(false);
          });
        };
        return { ...t, fate, checked, allowance, finish };
      }

      it("sends the edit again once the server says it was never committed", async () => {
        const t = await storeOpenOperation(25000);
        t.fate.found = false;
        await t.controller.reloadFromLocalStore();
        expect(t.checked).toEqual(["peer-op"]);
        expect(t.shown()).toBe(320000);
        expect(t.allowance()).toBe(25000);
        await t.sent(2);
        expect(t.transport.sentOps[1]).toMatchObject({ baseRevision: 2 });
        expect(JSON.stringify(t.transport.sentOps[1])).toContain("25000");
        await t.finish();
      });

      it("does not send a committed edit again, only the later one", async () => {
        const same = await storeOpenOperation(25000, { committed: true });
        same.fate.found = true;
        await same.controller.reloadFromLocalStore();
        expect(same.controller.hasPendingEdits()).toBe(false);
        expect(same.controller.needsCanonicalRefresh()).toBe(true);
        same.controller.dispose();

        const t = await storeOpenOperation(25000, {
          later: 20000,
          committed: true,
        });
        t.fate.found = true;
        await t.controller.reloadFromLocalStore();
        // Returned to the old value after sending: still an edit of its own.
        expect(t.allowance()).toBe(20000);
        await t.sent(2);
        expect(JSON.stringify(t.transport.sentOps[1])).toContain(
          '"taxableAllowanceMonthlyYen":20000',
        );
        await t.finish();
      });

      it("keeps the stored operation and sends nothing until its fate is known", async () => {
        const t = await storeOpenOperation(25000);
        await t.controller.reloadFromLocalStore();
        t.edit(330000);
        await t.controller.flushNow();
        expect(t.transport.sentOps).toHaveLength(1);
        expect((await t.backend.readAll())?.syncMeta.inFlight).toMatchObject({
          operationId: "peer-op",
        });
        await t.controller.reconcileServerState(2, t.at(320000));
        expect(t.controller.needsCanonicalRefresh()).toBe(true);
        expect((await t.backend.readAll())?.syncMeta.inFlight).toMatchObject({
          operationId: "peer-op",
        });
        t.fate.found = false;
        await t.controller.reconcileServerState(2, t.at(320000));
        expect(t.controller.needsCanonicalRefresh()).toBe(false);
        expect(t.shown()).toBe(330000);
        expect(t.allowance()).toBe(25000);
        const flushing = t.controller.flushNow();
        await t.sent(2);
        // The own edit was queued first; the other tab's edit follows it.
        expect(JSON.stringify(t.transport.sentOps[1])).toContain("330000");
        t.confirms[1]?.({ kind: "confirmed", newRevision: 3 });
        await flushing;
        await t.sent(3);
        const third = JSON.stringify(t.transport.sentOps[2]);
        expect(third).toContain("330000");
        expect(third).toContain("25000");
        expect(t.transport.sentOps[2]).toMatchObject({ baseRevision: 3 });
        t.confirms[2]?.({ kind: "confirmed", newRevision: 4 });
        await vi.waitFor(() => {
          expect(t.controller.hasPendingEdits()).toBe(false);
        });
      });
    });

    it("keeps an open conflict found in an outdated copy and sends nothing", async () => {
      const t = await openSend(true);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      await storeOutdatedCopy(t, { taxableAllowanceMonthlyYen: 25000 }, [
        {
          layer: "actuals",
          path: "actuals.payroll.p1.taxableAllowanceMonthlyYen",
          base: 20000,
          local: 25000,
          remote: 26000,
          source: "peer-tab",
        },
      ]);
      await t.controller.reloadFromLocalStore();
      await t.controller.flushNow();
      expect(t.controller.pendingConflicts()?.conflicts).toEqual([
        expect.objectContaining({ local: 25000, remote: 26000 }),
      ]);
      expect(t.shown()).toBe(320000);
      expect(t.transport.sentOps).toHaveLength(1);
      const [conflict] = t.controller.pendingConflicts()?.conflicts ?? [];
      if (!conflict) throw new Error("expected conflict");
      await t.controller.resolveConflict(conflict, "remote");
      await t.sent(2);
      expect(JSON.stringify(t.transport.sentOps[1])).toContain("26000");
      t.confirms[1]?.({ kind: "confirmed", newRevision: 3 });
      await vi.waitFor(() => {
        expect(t.controller.hasPendingEdits()).toBe(false);
      });
    });

    it("keeps the returned value through a conflict on another item and a screen change", async () => {
      const t = await openSend();
      const plan = (yen: number, allowance: number) => ({
        ...makeSamplePlan("p1", yen),
        taxableAllowanceMonthlyYen: allowance,
      });
      await storePeerEdit(t, { taxableAllowanceMonthlyYen: 25000 });
      t.controller.applyPayrollEdit(plan(300000, 26000), "blur-or-leave");
      await t.controller.reloadFromLocalStore();
      expect(t.controller.pendingConflicts()?.conflicts).toHaveLength(1);
      const report = await t.controller.reconcileServerState(1, t.at(300000));
      expect(report?.conflicts).toHaveLength(1);
      expect(t.shown()).toBe(300000);
      expect(t.controller.snapshot().syncMeta.inFlight).not.toBeNull();
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      const conflict = t.controller.pendingConflicts()?.conflicts[0];
      if (!conflict) throw new Error("expected conflict");
      await t.controller.resolveConflict(conflict, "local");
      // The same operation is repeated under its id, then the later edits go.
      await t.sent(2);
      expect(
        (t.transport.sentOps[1] as { operationId: string }).operationId,
      ).toBe((t.transport.sentOps[0] as { operationId: string }).operationId);
      t.confirms[1]?.({ kind: "confirmed", newRevision: 2 });
      await t.sent(3);
      expect(JSON.stringify(t.transport.sentOps[2])).toContain("300000");
      expect(JSON.stringify(t.transport.sentOps[2])).toContain("26000");
      expect(t.transport.sentOps[2]).toMatchObject({ baseRevision: 2 });
      t.confirms[2]?.({ kind: "confirmed", newRevision: 3 });
      await vi.waitFor(() => {
        expect(t.controller.hasPendingEdits()).toBe(false);
      });
      expect(t.shown()).toBe(300000);
    });

    it("discards an older copy whose check finishes after a newer one", async () => {
      const t = await openSend(true);
      let release: () => void = () => undefined;
      t.holdChecks(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      const older = t.controller.reconcileServerState(2, t.at(320000));
      await vi.waitFor(() => {
        expect(t.checks()).toBe(1);
      });
      t.holdChecks(undefined);
      await t.controller.reconcileServerState(3, t.at(310000));
      release();
      await older;
      expect(t.shown()).toBe(310000);
      expect(t.controller.ownConfirmedRevision()).toBe(3);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
    });

    it("changes nothing while the fate of the sent edit cannot be read", async () => {
      const t = await openSend("unknown");
      await t.controller.reconcileServerState(3, t.at(300000));
      expect(t.shown()).toBe(320000);
      expect(t.controller.hasPendingEdits()).toBe(true);
      expect(t.controller.needsCanonicalRefresh()).toBe(true);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
    });

    it("asks which value to keep when another device moved on after the sent edit", async () => {
      const t = await openSend(true);
      t.edit(300000);
      const report = await t.controller.reconcileServerState(3, t.at(330000));
      expect(report?.conflicts).toEqual([
        expect.objectContaining({ local: 300000, remote: 330000 }),
      ]);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
    });

    it("leaves the queue alone for an older offline copy", async () => {
      const t = await openSend();
      t.edit(300000);
      expect([...t.controller.pendingPayrollPlanIds()]).toEqual(["p1"]);
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      await t.controller.reconcileServerState(1, t.at(300000), undefined, true);
      expect(t.shown()).toBe(300000);
      expect(t.controller.snapshot().syncMeta.serverRevision).toBe(2);
      await t.sent(2);
      expect(t.transport.sentOps[1]).toMatchObject({ baseRevision: 2 });
      t.confirms[1]?.({ kind: "confirmed", newRevision: 3 });
      await vi.waitFor(() => {
        expect(t.controller.hasPendingEdits()).toBe(false);
      });
    });

    it("does not step back to a copy read before an own confirmation", async () => {
      const t = await openSend();
      const readMark = t.controller.readMark();
      t.confirms[0]?.({ kind: "confirmed", newRevision: 2 });
      await t.flushing;
      await t.controller.reconcileServerState(1, t.at(300000), readMark);
      expect(t.shown()).toBe(320000);
      expect(t.controller.ownConfirmedRevision()).toBe(2);
    });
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

  it("merges non-overlapping fields within the same PayrollPlan and blocks sends while conflict is unresolved", async () => {
    const backend = new MemoryLocalFirstBackend();
    const sentOps: unknown[] = [];
    const transport = makeFakeTransport({
      send: (op) => {
        sentOps.push(op);
        return Promise.resolve({
          kind: "confirmed",
          newRevision: op.baseRevision + 1,
        });
      },
    });
    const controller = new LocalFirstController({ backend, transport });

    const initial = syntheticHistory();
    initial.payrollPlans = [makeSamplePlan("p1", 365000)];
    await controller.reconcileServerState(1, initial);

    // Local edits baseMonthlyYen (365000 -> 380000), remote edits taxableAllowanceMonthlyYen (10000 -> 25000).
    controller.applyPayrollEdit(makeSamplePlan("p1", 380000));
    const remotePeer = syntheticHistory();
    remotePeer.payrollPlans = [
      { ...makeSamplePlan("p1", 365000), taxableAllowanceMonthlyYen: 25000 },
    ];
    const report = await controller.reconcileServerState(2, remotePeer);
    expect(report).toBeNull();
    const mergedPlan = controller.currentState()?.payrollPlans[0];
    expect(mergedPlan?.baseMonthlyYen).toBe(380000);
    expect(mergedPlan?.taxableAllowanceMonthlyYen).toBe(25000);

    // Now simulate a true same-field conflict on baseMonthlyYen -> flushNow MUST NOT send until resolved.
    const conflictingRemote = syntheticHistory();
    conflictingRemote.payrollPlans = [
      { ...makeSamplePlan("p1", 400000), taxableAllowanceMonthlyYen: 25000 },
    ];
    const conflictReport = await controller.reconcileServerState(
      3,
      conflictingRemote,
    );
    expect(conflictReport?.conflicts).toHaveLength(1);
    sentOps.length = 0;
    await controller.flushNow();
    expect(sentOps).toHaveLength(0);
    controller.dispose();
  });

  it("waits for delayed IndexedDB hydration before reconcileServerState so unsynced local edits are preserved", async () => {
    const inner = new MemoryLocalFirstBackend();
    const firstController = new LocalFirstController({
      backend: inner,
      transport: makeFakeTransport(),
    });
    const initial = syntheticHistory();
    initial.payrollPlans = [makeSamplePlan("p1", 300000)];
    await firstController.reconcileServerState(1, initial);
    // Queue an unsynced local edit and persist it to IndexedDB without flushing to server.
    firstController.applyPayrollEdit(makeSamplePlan("p1", 355000));
    await firstController.flushNow().catch(() => {});
    // Re-seed with unsynced edit by creating a fresh controller whose transport fails transiently.
    firstController.dispose();

    const persisted = await inner.readAll();
    if (!persisted) throw new Error("Expected persisted snapshot");
    const unsyncedSnapshot = structuredClone(persisted);
    (
      unsyncedSnapshot.localState.actuals.payroll.p1 as PayrollPlan
    ).baseMonthlyYen = 377000;
    unsyncedSnapshot.syncMeta.queuedDiffs = [
      {
        domain: "payroll",
        layer: "actuals",
        path: "actuals.payroll.p1",
        op: "set",
        value: unsyncedSnapshot.localState.actuals.payroll.p1,
      },
    ];
    await inner.writeAtomic(unsyncedSnapshot);

    // Wrap backend with an intentionally delayed readAll().
    let releaseRead!: () => void;
    const readGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const delayedBackend = {
      async readAll() {
        await readGate;
        return inner.readAll();
      },
      writeAtomic: inner.writeAtomic.bind(inner),
      compareAndSet: inner.compareAndSet.bind(inner),
      clear: inner.clear.bind(inner),
    };

    const syncedOnServer = syntheticHistory();
    syncedOnServer.payrollPlans = [makeSamplePlan("p1", 355000)];

    const secondController = new LocalFirstController({
      backend: delayedBackend,
      transport: makeFakeTransport(),
    });
    void secondController.hydrateFromLocal();
    const reconcilePromise = secondController.reconcileServerState(
      2,
      syncedOnServer,
    );
    // Release IndexedDB read AFTER reconcileServerState was already invoked.
    releaseRead();
    await reconcilePromise;

    // Unsynced local edit (377000) must be preserved, NOT overwritten by server's 355000.
    expect(
      secondController.currentState()?.payrollPlans[0]?.baseMonthlyYen,
    ).toBe(377000);
    expect(
      secondController.snapshot().syncMeta.queuedDiffs.length,
    ).toBeGreaterThan(0);
    secondController.dispose();
  });

  it("preserves non-overlapping changes when resolving same-field conflict for both local and remote choices", async () => {
    for (const choice of ["local", "remote"] as const) {
      const backend = new MemoryLocalFirstBackend();
      const sentOps: unknown[] = [];
      const transport = makeFakeTransport({
        send: (op) => {
          sentOps.push(op);
          return Promise.resolve({
            kind: "confirmed",
            newRevision: op.baseRevision + 1,
          });
        },
      });
      const first = new LocalFirstController({ backend, transport });
      const initial = syntheticHistory();
      initial.payrollPlans = [makeSamplePlan("p1", 300000)];
      await first.reconcileServerState(1, initial);

      // Local changes baseMonthlyYen (300000 -> 350000); remote changes BOTH baseMonthlyYen (400000) AND taxableAllowanceMonthlyYen (25000).
      first.applyPayrollEdit(makeSamplePlan("p1", 350000));
      const remoteConflict = syntheticHistory();
      remoteConflict.payrollPlans = [
        { ...makeSamplePlan("p1", 400000), taxableAllowanceMonthlyYen: 25000 },
      ];
      const report1 = await first.reconcileServerState(2, remoteConflict);
      expect(report1?.conflicts).toHaveLength(1);
      expect(report1?.conflicts[0]?.path).toBe(
        "actuals.payroll.p1.baseMonthlyYen",
      );
      first.dispose();

      // Simulate reload: new controller hydrates from IndexedDB and reconciles server state.
      const reloaded = new LocalFirstController({ backend, transport });
      const report2 = await reloaded.reconcileServerState(2, remoteConflict);
      expect(report2?.conflicts).toHaveLength(1);
      expect(reloaded.pendingConflicts()?.conflicts).toHaveLength(1);
      sentOps.length = 0;
      await reloaded.flushNow();
      expect(sentOps).toHaveLength(0);

      // Explicit resolution applies ONLY the conflicting field while keeping remote's 25000 allowance.
      const conflict = reloaded.pendingConflicts()?.conflicts[0];
      if (!conflict) throw new Error("Expected restored conflict");
      await reloaded.resolveConflict(conflict, choice);
      expect(reloaded.pendingConflicts()).toBeNull();
      const resolvedPlan = reloaded.currentState()?.payrollPlans[0];
      expect(resolvedPlan?.taxableAllowanceMonthlyYen).toBe(25000);
      if (choice === "local") {
        expect(resolvedPlan?.baseMonthlyYen).toBe(350000);
        await reloaded.flushNow();
        expect(sentOps).toHaveLength(1);
      } else {
        expect(resolvedPlan?.baseMonthlyYen).toBe(400000);
        await reloaded.flushNow();
        expect(sentOps).toHaveLength(0);
      }
      reloaded.dispose();
    }
  });

  it("does not overwrite IndexedDB on flushNow during hydration even if controller is disposed and recreated", async () => {
    const inner = new MemoryLocalFirstBackend();
    const seed = new LocalFirstController({
      backend: inner,
      transport: makeFakeTransport(),
    });
    const initial = syntheticHistory();
    initial.payrollPlans = [makeSamplePlan("p1", 300000)];
    await seed.reconcileServerState(1, initial);
    // Persist an unsynced local edit into IndexedDB before reload.
    seed.applyPayrollEdit(makeSamplePlan("p1", 344000));
    await seed.flushNow();
    seed.dispose();

    const savedBefore = await inner.readAll();
    if (!savedBefore) throw new Error("Expected persisted snapshot");
    const withUnsynced = structuredClone(savedBefore);
    (withUnsynced.localState.actuals.payroll.p1 as PayrollPlan).baseMonthlyYen =
      388000;
    withUnsynced.syncMeta.queuedDiffs = [
      {
        domain: "payroll",
        layer: "actuals",
        path: "actuals.payroll.p1",
        op: "set",
        value: withUnsynced.localState.actuals.payroll.p1,
      },
    ];
    await inner.writeAtomic(withUnsynced);

    let releaseRead!: () => void;
    const readGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const delayedBackend = {
      async readAll() {
        await readGate;
        return inner.readAll();
      },
      writeAtomic: inner.writeAtomic.bind(inner),
      compareAndSet: inner.compareAndSet.bind(inner),
      clear: inner.clear.bind(inner),
    };

    // Simulate pagehide flush during delayed hydration while offline, then page teardown BEFORE server reconcile.
    const offlineTransport = makeFakeTransport({
      send: () =>
        Promise.resolve({ kind: "failed", offline: true, message: "offline" }),
    });
    const ctrl = new LocalFirstController({
      backend: delayedBackend,
      transport: offlineTransport,
    });
    void ctrl.hydrateFromLocal();
    const flushPromise = ctrl.flushNow();
    releaseRead();
    await flushPromise;
    ctrl.dispose();

    // Recreate a fresh controller from the same backend -> unsynced 388000 MUST still be intact!
    const nextCtrl = new LocalFirstController({
      backend: inner,
      transport: makeFakeTransport(),
    });
    const syncedOnServer = syntheticHistory();
    syncedOnServer.payrollPlans = [makeSamplePlan("p1", 344000)];
    await nextCtrl.reconcileServerState(2, syncedOnServer);
    expect(nextCtrl.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
      388000,
    );
    nextCtrl.dispose();
  });

  it("accumulates conflicts occurring at different times by path and blocks sends until all are resolved", async () => {
    const backend = new MemoryLocalFirstBackend();
    const sentOps: unknown[] = [];
    const transport = makeFakeTransport({
      send: (op) => {
        sentOps.push(op);
        return Promise.resolve({
          kind: "confirmed",
          newRevision: op.baseRevision + 1,
        });
      },
    });
    const ctrl = new LocalFirstController({ backend, transport });
    const initial = syntheticHistory();
    initial.payrollPlans = [makeSamplePlan("p1", 300000)];
    await ctrl.reconcileServerState(1, initial);

    // Local changes BOTH baseMonthlyYen (350000) and taxableAllowanceMonthlyYen (22000).
    ctrl.applyPayrollEdit({
      ...makeSamplePlan("p1", 350000),
      taxableAllowanceMonthlyYen: 22000,
    });

    // Server rev 2 conflicts on baseMonthlyYen (400000) only.
    const remote2 = syntheticHistory();
    remote2.payrollPlans = [makeSamplePlan("p1", 400000)];
    const r2 = await ctrl.reconcileServerState(2, remote2);
    expect(r2?.conflicts.map((c) => c.path)).toEqual([
      "actuals.payroll.p1.baseMonthlyYen",
    ]);

    // Without resolving baseMonthlyYen, server rev 3 conflicts on taxableAllowanceMonthlyYen (30000).
    const remote3 = syntheticHistory();
    remote3.payrollPlans = [
      { ...makeSamplePlan("p1", 400000), taxableAllowanceMonthlyYen: 30000 },
    ];
    const r3 = await ctrl.reconcileServerState(3, remote3);
    expect(r3?.conflicts.map((c) => c.path).sort()).toEqual([
      "actuals.payroll.p1.baseMonthlyYen",
      "actuals.payroll.p1.taxableAllowanceMonthlyYen",
    ]);

    // Resolving only 1 conflict MUST still block sends.
    const c1 = r3?.conflicts.find(
      (c) => c.path === "actuals.payroll.p1.taxableAllowanceMonthlyYen",
    );
    const c2 = r3?.conflicts.find(
      (c) => c.path === "actuals.payroll.p1.baseMonthlyYen",
    );
    if (!c1 || !c2) throw new Error("Expected both conflicts");
    sentOps.length = 0;
    await ctrl.resolveConflict(c1, "remote");
    await ctrl.flushNow();
    expect(sentOps).toHaveLength(0);
    expect(ctrl.pendingConflicts()?.conflicts).toHaveLength(1);

    // Resolving the 2nd conflict clears all conflicts and allows sending.
    await ctrl.resolveConflict(c2, "local");
    expect(ctrl.pendingConflicts()).toBeNull();
    await ctrl.flushNow();
    expect(sentOps).toHaveLength(1);
    expect(ctrl.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(350000);
    expect(
      ctrl.currentState()?.payrollPlans[0]?.taxableAllowanceMonthlyYen,
    ).toBe(30000);
    ctrl.dispose();
  });

  it("re-evaluates existing conflicts against latest remote state (auto-clears on convergence, tracks newer remote value)", async () => {
    const backend = new MemoryLocalFirstBackend();
    const ctrl = new LocalFirstController({
      backend,
      transport: makeFakeTransport(),
    });
    const initial = syntheticHistory();
    initial.payrollPlans = [makeSamplePlan("p1", 300000)];
    await ctrl.reconcileServerState(1, initial);

    // Local=350000 vs Remote=400000 -> conflict.
    ctrl.applyPayrollEdit(makeSamplePlan("p1", 350000));
    const remote2 = syntheticHistory();
    remote2.payrollPlans = [makeSamplePlan("p1", 400000)];
    const r2 = await ctrl.reconcileServerState(2, remote2);
    expect(r2?.conflicts[0]?.remote).toBe(400000);

    // Peer updates remote to 450000 -> existing conflict tracks fresh remote=450000 (not stale 400000).
    const staleConflictFromRev2 = r2?.conflicts[0];
    if (!staleConflictFromRev2) throw new Error("Expected conflict at rev 2");
    const remote3 = syntheticHistory();
    remote3.payrollPlans = [makeSamplePlan("p1", 450000)];
    const r3 = await ctrl.reconcileServerState(3, remote3);
    expect(r3?.conflicts[0]?.remote).toBe(450000);

    // Attempting to resolve with the stale rev-2 conflict object (remote=400000) MUST be ignored!
    await ctrl.resolveConflict(staleConflictFromRev2, "remote");
    expect(ctrl.pendingConflicts()?.conflicts[0]?.remote).toBe(450000);

    // Peer converges remote to 350000 (matching local) -> conflict auto-clears!
    const remote4 = syntheticHistory();
    remote4.payrollPlans = [makeSamplePlan("p1", 350000)];
    const r4 = await ctrl.reconcileServerState(4, remote4);
    expect(r4).toBeNull();
    expect(ctrl.pendingConflicts()).toBeNull();
    expect(ctrl.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(350000);
    ctrl.dispose();
  });

  it("protects edits made during an in-flight IndexedDB write without false conflict and commits merged canonical state", async () => {
    vi.useFakeTimers();
    try {
      const inner = new MemoryLocalFirstBackend();
      let holdNextWrite = false;
      let releaseWrite!: () => void;
      let writeStarted!: () => void;
      let broadcastFired!: () => void;
      let awaitingBroadcast = false;
      const writeStartedPromise = new Promise<void>((r) => {
        writeStarted = r;
      });
      const broadcastPromise = new Promise<void>((r) => {
        broadcastFired = r;
      });
      const gatedBackend = {
        readAll: inner.readAll.bind(inner),
        compareAndSet: inner.compareAndSet.bind(inner),
        async writeAtomic(...args: Parameters<typeof inner.writeAtomic>) {
          if (holdNextWrite) {
            holdNextWrite = false;
            writeStarted();
            await new Promise<void>((r) => {
              releaseWrite = r;
            });
          }
          return inner.writeAtomic(...args);
        },
        clear: inner.clear.bind(inner),
      };
      let mockServerState = syntheticHistory();
      mockServerState.payrollPlans = [makeSamplePlan("p1", 300000)];
      let mockServerRev = 1;
      const channel = {
        postMessage() {
          if (awaitingBroadcast) {
            awaitingBroadcast = false;
            broadcastFired();
          }
        },
        subscribe() {
          return () => {};
        },
        close() {},
      };
      const ctrl = new LocalFirstController({
        backend: gatedBackend,
        channel,
        transport: makeFakeTransport({
          send: (op) => {
            const applied = applyDomainDiffsToAppState(
              mockServerState,
              testDiffs(op),
              [],
            );
            if (!applied.ok) {
              return Promise.resolve({
                kind: "failed",
                status: applied.error.status,
                message: applied.error.error,
              });
            }
            mockServerState = applied.nextState;
            mockServerRev += 1;
            return Promise.resolve({
              kind: "confirmed",
              newRevision: mockServerRev,
            });
          },
        }),
      });
      await ctrl.reconcileServerState(mockServerRev, mockServerState);

      // Edit 1 (350000) schedules 100ms localPersist; advance timers explicitly to trigger Write 1.
      holdNextWrite = true;
      ctrl.applyPayrollEdit(makeSamplePlan("p1", 350000));
      await vi.advanceTimersByTimeAsync(100);
      await writeStartedPromise;

      // While Write 1 (350000) is in flight, user enters Edit 2 (360000).
      // Because timers are fake, Edit 2's 100ms timer CANNOT fire until we advance timers!
      ctrl.applyPayrollEdit(makeSamplePlan("p1", 360000));
      awaitingBroadcast = true;
      releaseWrite();
      // Wait for Write 1 AND #lastPersistedLocalDoc/#persistedEditGen update (signaled by broadcastUpdate).
      await broadcastPromise;

      // Peer tab persists a non-overlapping edit (taxableAllowanceMonthlyYen = 28000) BEFORE Edit 2 persists.
      const peerSnap = await inner.readAll();
      if (!peerSnap) throw new Error("Expected snapshot from Write 1");
      (
        peerSnap.localState.actuals.payroll.p1 as PayrollPlan
      ).taxableAllowanceMonthlyYen = 28000;
      await inner.writeAtomic(peerSnap);

      await ctrl.reloadFromLocalStore();
      // ZERO false conflict between own 350000 and own 360000; BOTH 360000 and peer's 28000 preserved!
      expect(ctrl.pendingConflicts()).toBeNull();
      expect(ctrl.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(360000);
      expect(
        ctrl.currentState()?.payrollPlans[0]?.taxableAllowanceMonthlyYen,
      ).toBe(28000);

      // Flush commits merged diffs onto mockServerState and clears queuedDiffs/inFlight/conflicts.
      await ctrl.flushNow();
      expect(ctrl.pendingConflicts()).toBeNull();
      expect(ctrl.snapshot().syncMeta.queuedDiffs).toHaveLength(0);
      expect(ctrl.snapshot().syncMeta.inFlight).toBeNull();
      expect(mockServerState.payrollPlans[0]?.baseMonthlyYen).toBe(360000);
      expect(mockServerState.payrollPlans[0]?.taxableAllowanceMonthlyYen).toBe(
        28000,
      );

      // Fresh controller hydrated & reconciled from canonical mockServerState preserves BOTH 360000 and 28000.
      const reloaded = new LocalFirstController({
        backend: inner,
        transport: makeFakeTransport(),
      });
      await reloaded.reconcileServerState(mockServerRev, mockServerState);
      expect(reloaded.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
        360000,
      );
      expect(
        reloaded.currentState()?.payrollPlans[0]?.taxableAllowanceMonthlyYen,
      ).toBe(28000);
      ctrl.dispose();
      reloaded.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves peer-tab unsent conflict values across reload, server reconcile, and full resolution", async () => {
    // Part A: Peer-tab unsent conflict (server 300k, tab1 unsaved 360k, tab2 persisted unsent 350k)
    // must keep BOTH 360k and 350k selectable across reload AND server reconcile, then resolve,
    // flush, and persist chosen value to canonical server state for BOTH choices.
    for (const choice of ["local", "remote"] as const) {
      const peerConflictBackend = new MemoryLocalFirstBackend();
      let serverOnline = false;
      let serverState = syntheticHistory();
      serverState.payrollPlans = [makeSamplePlan("p1", 300000)];
      let serverRev = 1;
      const transport = makeFakeTransport({
        send: (op) => {
          if (!serverOnline) {
            return Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            });
          }
          const applied = applyDomainDiffsToAppState(
            serverState,
            testDiffs(op),
            [],
          );
          if (applied.ok) {
            serverState = applied.nextState;
            serverRev += 1;
          }
          return Promise.resolve({
            kind: "confirmed",
            newRevision: serverRev,
          });
        },
      });
      const tab1 = new LocalFirstController({
        backend: peerConflictBackend,
        transport,
      });
      const tab2 = new LocalFirstController({
        backend: peerConflictBackend,
        transport,
      });
      await tab1.reconcileServerState(serverRev, serverState);
      await tab2.reconcileServerState(serverRev, serverState);

      // Tab 2 persists unsent 350000 into shared store via flushNow() while offline.
      tab2.applyPayrollEdit(makeSamplePlan("p1", 350000), "text-or-number");
      await tab2.flushNow();

      // Tab 1 has unsaved 360000 in memory, then reloads from shared store -> conflict (360k vs 350k).
      tab1.applyPayrollEdit(makeSamplePlan("p1", 360000), "text-or-number");
      await tab1.reloadFromLocalStore();
      expect(tab1.pendingConflicts()?.conflicts).toHaveLength(1);
      expect(tab1.pendingConflicts()?.conflicts[0]?.local).toBe(360000);
      expect(tab1.pendingConflicts()?.conflicts[0]?.remote).toBe(350000);

      // Tab 2 reloads from shared store -> BOTH 360k and 350k MUST remain preserved.
      await tab2.reloadFromLocalStore();
      expect(tab2.pendingConflicts()?.conflicts).toHaveLength(1);
      expect(tab2.pendingConflicts()?.conflicts[0]?.local).toBe(360000);
      expect(tab2.pendingConflicts()?.conflicts[0]?.remote).toBe(350000);

      // Server reconciliation (server still has 300k) MUST NOT overwrite peer's unsent 350k with 300k!
      await tab2.reconcileServerState(serverRev, serverState);
      expect(tab2.pendingConflicts()?.conflicts).toHaveLength(1);
      expect(tab2.pendingConflicts()?.conflicts[0]?.local).toBe(360000);
      expect(tab2.pendingConflicts()?.conflicts[0]?.remote).toBe(350000);

      // Resolve with choice, reconnect, flush to canonical server, and confirm Tab 1 sees no conflict.
      serverOnline = true;
      const conflict = tab2.pendingConflicts()?.conflicts[0];
      expect(conflict).toBeDefined();
      if (!conflict) throw new Error("expected conflict");
      await tab2.resolveConflict(conflict, choice);
      await tab2.flushNow();
      const expectedYen = choice === "local" ? 360000 : 350000;
      // The operation that may already have been sent goes first, then the choice.
      await vi.waitFor(() => {
        expect(tab2.hasPendingEdits()).toBe(false);
      });
      expect(tab2.pendingConflicts()).toBeNull();
      expect(serverState.payrollPlans[0]?.baseMonthlyYen).toBe(expectedYen);
      expect(tab2.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
        expectedYen,
      );
      await tab1.reloadFromLocalStore();
      expect(tab1.pendingConflicts()).toBeNull();
      tab1.dispose();
      tab2.dispose();
    }

    // Part A2: 3-way candidate preservation (server 300k -> tab2 unsent 350k + tab1 unsaved 360k ->
    // another device commits 400k to server -> reconcileServerState(rev 2, 400k) MUST preserve
    // peer-tab conflict (360k vs 350k), and resolving it MUST surface follow-up server conflict
    // against 400k so all 3 candidates (360k, 350k, 400k) remain selectable!).
    for (const [peerChoice, serverChoice, expectedYen] of [
      ["remote", "local", 350000],
      ["remote", "remote", 400000],
      ["local", "local", 360000],
    ] as const) {
      const triBackend = new MemoryLocalFirstBackend();
      let serverOnline = false;
      let serverState = syntheticHistory();
      serverState.payrollPlans = [makeSamplePlan("p1", 300000)];
      let serverRev = 1;
      const transport = makeFakeTransport({
        send: (op) => {
          if (!serverOnline) {
            return Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            });
          }
          const applied = applyDomainDiffsToAppState(
            serverState,
            testDiffs(op),
            [],
          );
          if (applied.ok) {
            serverState = applied.nextState;
            serverRev += 1;
          }
          return Promise.resolve({
            kind: "confirmed",
            newRevision: serverRev,
          });
        },
      });
      const tab1 = new LocalFirstController({
        backend: triBackend,
        transport,
      });
      const tab2 = new LocalFirstController({
        backend: triBackend,
        transport,
      });
      await tab1.reconcileServerState(serverRev, serverState);
      await tab2.reconcileServerState(serverRev, serverState);

      tab2.applyPayrollEdit(makeSamplePlan("p1", 350000), "text-or-number");
      await tab2.flushNow();
      tab1.applyPayrollEdit(makeSamplePlan("p1", 360000), "text-or-number");
      await tab1.reloadFromLocalStore();
      await tab2.reloadFromLocalStore();

      // Another device commits 400000 to server (rev 2) before conflict is resolved.
      serverState = syntheticHistory();
      serverState.payrollPlans = [makeSamplePlan("p1", 400000)];
      serverRev = 2;
      await tab2.reconcileServerState(serverRev, serverState);
      // Peer-tab conflict (360k vs 350k) MUST still be preserved (350k NOT lost!).
      expect(tab2.pendingConflicts()?.conflicts).toHaveLength(1);
      expect(tab2.pendingConflicts()?.conflicts[0]?.local).toBe(360000);
      expect(tab2.pendingConflicts()?.conflicts[0]?.remote).toBe(350000);

      // Step 1: Resolve peer-tab conflict -> follow-up server conflict surfaces against 400k.
      const peerConflict = tab2.pendingConflicts()?.conflicts[0];
      if (!peerConflict) throw new Error("expected peer conflict");
      await tab2.resolveConflict(peerConflict, peerChoice);
      const chosenPeerYen = peerChoice === "local" ? 360000 : 350000;
      expect(tab2.pendingConflicts()?.conflicts).toHaveLength(1);
      expect(tab2.pendingConflicts()?.conflicts[0]?.local).toBe(chosenPeerYen);
      expect(tab2.pendingConflicts()?.conflicts[0]?.remote).toBe(400000);

      // Step 2: Resolve follow-up server conflict -> flush -> verify canonical serverState & reload.
      serverOnline = true;
      const serverConflict = tab2.pendingConflicts()?.conflicts[0];
      if (!serverConflict) throw new Error("expected server conflict");
      await tab2.resolveConflict(serverConflict, serverChoice);
      await tab2.flushNow();
      expect(tab2.pendingConflicts()).toBeNull();
      expect(serverState.payrollPlans[0]?.baseMonthlyYen).toBe(expectedYen);
      await tab1.reloadFromLocalStore();
      expect(tab1.pendingConflicts()).toBeNull();
      expect(tab1.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
        expectedYen,
      );
      tab1.dispose();
      tab2.dispose();
    }

    // Part A3: Unsent nested commutingFuelEstimate edits in two tabs (roundTripDistanceKmTenths=300
    // vs gasolinePriceYenPerLiter=180) auto-merge at leaf level with ZERO conflicts!
    {
      const fuelBackend = new MemoryLocalFirstBackend();
      let serverOnline = false;
      let serverState = syntheticHistory();
      const basePlan: PayrollPlan = {
        ...makeSamplePlan("p1", 300000),
        commutingAllowanceMode: "car-daily",
        commutingFuelEstimate: {
          averageWorkdaysPerMonthTenths: 200,
          roundTripDistanceKmTenths: 200,
          fuelEfficiencyKmPerLiterTenths: 150,
          gasolinePriceYenPerLiter: 170,
        },
      };
      serverState.payrollPlans = [structuredClone(basePlan)];
      let serverRev = 1;
      const transport = makeFakeTransport({
        send: (op) => {
          if (!serverOnline) {
            return Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            });
          }
          const applied = applyDomainDiffsToAppState(
            serverState,
            testDiffs(op),
            [],
          );
          if (applied.ok) {
            serverState = applied.nextState;
            serverRev += 1;
          }
          return Promise.resolve({
            kind: "confirmed",
            newRevision: serverRev,
          });
        },
      });
      const tab1 = new LocalFirstController({
        backend: fuelBackend,
        transport,
      });
      const tab2 = new LocalFirstController({
        backend: fuelBackend,
        transport,
      });
      await tab1.reconcileServerState(serverRev, serverState);
      await tab2.reconcileServerState(serverRev, serverState);

      // Tab 2 edits gasolinePriceYenPerLiter = 180 while offline and persists unsent.
      tab2.applyPayrollEdit(
        {
          ...structuredClone(basePlan),
          commutingFuelEstimate: {
            ...basePlan.commutingFuelEstimate,
            gasolinePriceYenPerLiter: 180,
          },
        },
        "text-or-number",
      );
      await tab2.flushNow();

      // Tab 1 edits roundTripDistanceKmTenths = 300 in memory (before loading Tab 2's edit), then reloads.
      tab1.applyPayrollEdit(
        {
          ...structuredClone(basePlan),
          commutingFuelEstimate: {
            ...basePlan.commutingFuelEstimate,
            roundTripDistanceKmTenths: 300,
          },
        },
        "text-or-number",
      );
      await tab1.reloadFromLocalStore();
      expect(tab1.pendingConflicts()).toBeNull();
      serverOnline = true;
      await tab1.flushNow();
      await tab1.flushNow();
      expect(tab1.snapshot().syncMeta.inFlight).toBeNull();
      expect(tab1.snapshot().syncMeta.queuedDiffs).toHaveLength(0);
      expect(
        serverState.payrollPlans[0]?.commutingFuelEstimate
          .roundTripDistanceKmTenths,
      ).toBe(300);
      expect(
        serverState.payrollPlans[0]?.commutingFuelEstimate
          .gasolinePriceYenPerLiter,
      ).toBe(180);
      tab1.dispose();
      tab2.dispose();
    }

    // Part B: Resolving conflict in Tab B clears conflict in Tab A without resurrection, for both choices.
    for (const choice of ["local", "remote"] as const) {
      const sharedBackend = new MemoryLocalFirstBackend();
      let serverState = syntheticHistory();
      serverState.payrollPlans = [makeSamplePlan("p1", 400000)];
      let serverRev = 2;
      const sentPlans: PayrollPlan[] = [];
      const transport = makeFakeTransport({
        send: (op) => {
          const applied = applyDomainDiffsToAppState(
            serverState,
            testDiffs(op),
            [],
          );
          if (applied.ok) {
            serverState = applied.nextState;
            serverRev += 1;
          }
          for (const d of testDiffs(op)) {
            if (d.domain === "payroll" && d.op === "set") {
              sentPlans.push(d.value as PayrollPlan);
            }
          }
          return Promise.resolve({
            kind: "confirmed",
            newRevision: serverRev,
          });
        },
      });
      const tabA = new LocalFirstController({
        backend: sharedBackend,
        transport,
      });
      const tabB = new LocalFirstController({
        backend: sharedBackend,
        transport,
      });
      const initial = syntheticHistory();
      initial.payrollPlans = [makeSamplePlan("p1", 300000)];
      await tabA.reconcileServerState(1, initial);
      await tabB.reconcileServerState(1, initial);

      tabA.applyPayrollEdit(makeSamplePlan("p1", 350000));
      await tabA.reconcileServerState(2, serverState);
      await tabB.reloadFromLocalStore();
      expect(tabA.pendingConflicts()?.conflicts).toHaveLength(1);
      expect(tabB.pendingConflicts()?.conflicts).toHaveLength(1);

      const conflictB = tabB.pendingConflicts()?.conflicts[0];
      if (!conflictB) throw new Error("Expected conflict in tab B");
      await tabB.resolveConflict(conflictB, choice);
      await tabA.reloadFromLocalStore();

      expect(tabA.pendingConflicts()).toBeNull();
      const persistedAfterResolve = await sharedBackend.readAll();
      expect(persistedAfterResolve?.syncMeta.pendingConflicts).toEqual([]);
      await tabB.flushNow();
      if (choice === "local") {
        expect(sentPlans).toHaveLength(1);
        expect(serverState.payrollPlans[0]?.baseMonthlyYen).toBe(350000);
      } else {
        expect(sentPlans).toHaveLength(0);
        expect(serverState.payrollPlans[0]?.baseMonthlyYen).toBe(400000);
        expect(tabA.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
          400000,
        );
      }
      tabA.dispose();
      tabB.dispose();
    }
  });

  it("triggers onAuthRevoked, clears IndexedDB & pending diffs, and stops sends on 403 from /api/diff or /api/ops", async () => {
    const backend = new MemoryLocalFirstBackend();
    let revokedCount = 0;
    let diffCalls = 0;
    const fetch403 = (() => {
      diffCalls += 1;
      return Promise.resolve(
        new Response("null", {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }) as unknown as typeof fetch;
    const ctrl = new LocalFirstController({
      backend,
      transport: createHttpDiffTransport(fetch403, () => {
        revokedCount += 1;
        void ctrl.revokeAndClearLocal();
      }),
      onAuthRevoked: () => {
        revokedCount += 1;
      },
    });
    const seed = syntheticHistory();
    seed.payrollPlans = [makeSamplePlan("p1", 300000)];
    await ctrl.reconcileServerState(1, seed);
    expect(await backend.readAll()).not.toBeNull();
    ctrl.applyPayrollEdit(makeSamplePlan("p1", 310000), "blur-or-leave");
    await ctrl.flushNow();
    expect(revokedCount).toBeGreaterThanOrEqual(1);
    expect(diffCalls).toBe(1);
    // IndexedDB and in-memory pending diffs MUST be wiped after 403 revocation.
    expect(await backend.readAll()).toBeNull();
    expect(ctrl.hasPendingEdits()).toBe(false);
    expect(ctrl.currentState()).toBeNull();
    // Fresh controller hydrated after reload MUST NOT resurrect 310000 or resend any diff.
    const afterReload = new LocalFirstController({
      backend,
      transport: createHttpDiffTransport(fetch403),
    });
    expect(await afterReload.hydrateFromLocal()).toBeNull();
    expect(afterReload.hasPendingEdits()).toBe(false);
    await afterReload.flushNow();
    expect(diffCalls).toBe(1);
    const opsTransport = createHttpDiffTransport(fetch403, () => {
      revokedCount += 1;
    });
    await expect(opsTransport.checkOperation("op-1")).rejects.toThrow(
      "HTTP 403",
    );
    expect(revokedCount).toBeGreaterThanOrEqual(2);
    ctrl.dispose();
    afterReload.dispose();
  });

  it("drops stale in-flight IndexedDB load on revocation and blocks restore on clear failure until purge succeeds", async () => {
    // 1. In-flight reloadFromLocalStore() completes AFTER revokeAndClearLocal() ->
    //    must NOT resurrect revoked diffs or conflicts on subsequent reconcileServerState().
    const inner = new MemoryLocalFirstBackend();
    const seed = syntheticHistory();
    seed.payrollPlans = [makeSamplePlan("p1", 300000)];
    const seeder = new LocalFirstController({
      backend: inner,
      transport: makeFakeTransport({
        send: () =>
          Promise.resolve({
            kind: "failed",
            offline: true,
            message: "offline",
          }),
      }),
    });
    await seeder.reconcileServerState(1, seed);
    seeder.applyPayrollEdit(makeSamplePlan("p1", 340000), "text-or-number");
    await seeder.flushNow();
    seeder.dispose();

    let releaseRead!: () => void;
    let holdNextRead = true;
    const heldBackend = {
      async readAll() {
        const snap = await inner.readAll();
        if (holdNextRead) {
          holdNextRead = false;
          await new Promise<void>((resolve) => {
            releaseRead = resolve;
          });
        }
        return snap;
      },
      writeAtomic: inner.writeAtomic.bind(inner),
      compareAndSet: inner.compareAndSet.bind(inner),
      clear: inner.clear.bind(inner),
    };
    let sendCalls = 0;
    const victim = new LocalFirstController({
      backend: heldBackend,
      transport: makeFakeTransport({
        send: () => {
          sendCalls += 1;
          return Promise.resolve({ kind: "confirmed", newRevision: 2 });
        },
      }),
    });
    const pendingReload = victim.reloadFromLocalStore();
    await Promise.resolve();
    expect(await victim.revokeAndClearLocal()).toBe(true);
    releaseRead();
    await pendingReload;
    expect(victim.hasPendingEdits()).toBe(false);
    expect(victim.pendingConflicts()).toBeNull();
    await victim.reconcileServerState(1, seed);
    expect(victim.hasPendingEdits()).toBe(false);
    expect(victim.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(300000);
    await victim.flushNow();
    expect(sendCalls).toBe(0);
    victim.dispose();

    // 2. IndexedDB clear() failure sets purge-pending marker so restart NEVER restores
    //    or resends pre-revocation data, and cleans up once clear() recovers.
    const purgeMap = new Map<string, string>();
    const purgeStorage = {
      getItem: (k: string) => purgeMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        purgeMap.set(k, v);
      },
      removeItem: (k: string) => {
        purgeMap.delete(k);
      },
    };
    const failClearBackend = new MemoryLocalFirstBackend();
    const ctrl1 = new LocalFirstController({
      backend: failClearBackend,
      purgeStorage,
      transport: makeFakeTransport({
        send: () =>
          Promise.resolve({
            kind: "failed",
            offline: true,
            message: "offline",
          }),
      }),
    });
    await ctrl1.reconcileServerState(1, seed);
    ctrl1.applyPayrollEdit(makeSamplePlan("p1", 375000), "text-or-number");
    await ctrl1.flushNow();
    failClearBackend.failNextClear(new Error("idb-clear-abort"));
    expect(await ctrl1.revokeAndClearLocal()).toBe(false);
    // Snapshot still sits in backend because clear failed, but purge marker is set.
    expect(await failClearBackend.readAll()).not.toBeNull();
    ctrl1.dispose();

    // Restart: hydrateFromLocal() sees purge marker, clears backend, returns null, sends 0 diffs!
    let restartSends = 0;
    const ctrl2 = new LocalFirstController({
      backend: failClearBackend,
      purgeStorage,
      transport: makeFakeTransport({
        send: () => {
          restartSends += 1;
          return Promise.resolve({ kind: "confirmed", newRevision: 2 });
        },
      }),
    });
    expect(await ctrl2.hydrateFromLocal()).toBeNull();
    expect(await failClearBackend.readAll()).toBeNull();
    await ctrl2.reconcileServerState(1, seed);
    expect(ctrl2.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(300000);
    await ctrl2.flushNow();
    expect(restartSends).toBe(0);
    ctrl2.dispose();

    // 3. setItem() fails (QuotaExceeded) + IDB clear() fails, while getItem()/removeItem() still work:
    //    revoke removes sessionToken so restart rejects & purges old snapshot (and legacy token-less
    //    snapshots are also rejected when purgeStorage is configured).
    const quotaMap = new Map<string, string>();
    let failSetItem = false;
    const quotaStorage = {
      getItem: (k: string) => quotaMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failSetItem) throw new Error("QuotaExceededError");
        quotaMap.set(k, v);
      },
      removeItem: (k: string) => {
        quotaMap.delete(k);
      },
    };
    const quotaBackend = new MemoryLocalFirstBackend();
    const quotaCtrl = new LocalFirstController({
      backend: quotaBackend,
      purgeStorage: quotaStorage,
      transport: makeFakeTransport({
        send: () =>
          Promise.resolve({
            kind: "failed",
            offline: true,
            message: "offline",
          }),
      }),
    });
    await quotaCtrl.reconcileServerState(1, seed);
    quotaCtrl.applyPayrollEdit(makeSamplePlan("p1", 390000), "text-or-number");
    await quotaCtrl.flushNow();
    // Simulate QuotaExceeded on setItem() + IDB clear() failure during revocation.
    failSetItem = true;
    quotaBackend.failNextClear(new Error("idb-clear-abort"));
    expect(await quotaCtrl.revokeAndClearLocal()).toBe(false);
    quotaCtrl.dispose();
    // Restart after storage recovers: old snapshot MUST be rejected (token invalidated via removeItem)!
    failSetItem = false;
    const afterQuotaRestart = new LocalFirstController({
      backend: quotaBackend,
      purgeStorage: quotaStorage,
      transport: makeFakeTransport(),
    });
    expect(await afterQuotaRestart.hydrateFromLocal()).toBeNull();
    expect(await quotaBackend.readAll()).toBeNull();
    afterQuotaRestart.dispose();

    // Legacy token-less snapshot is also rejected when purgeStorage is present.
    const legacyBackend = new MemoryLocalFirstBackend();
    const legacySeedCtrl = new LocalFirstController({
      backend: legacyBackend,
      transport: makeFakeTransport(),
    });
    await legacySeedCtrl.reconcileServerState(1, seed);
    legacySeedCtrl.dispose();
    const legacyCheckCtrl = new LocalFirstController({
      backend: legacyBackend,
      purgeStorage: quotaStorage,
      transport: makeFakeTransport(),
    });
    expect(await legacyCheckCtrl.hydrateFromLocal()).toBeNull();
    legacyCheckCtrl.dispose();

    // 4. Two-tab cross-controller conditional clear: Tab A's delayed revoke clear for tok-1
    //    MUST NOT wipe Tab B's post-reauth new edit written under tok-2!
    const sharedStorageMap = new Map<string, string>();
    const sharedStorage = {
      getItem: (k: string) => sharedStorageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        sharedStorageMap.set(k, v);
      },
      removeItem: (k: string) => {
        sharedStorageMap.delete(k);
      },
    };
    const sharedInner = new MemoryLocalFirstBackend();
    let releaseTabAWrite!: () => void;
    let notifyTabAWrite!: () => void;
    const tabAWriteEntered = new Promise<void>((resolve) => {
      notifyTabAWrite = resolve;
    });
    let holdTabAWrite = false;
    const tabABackend = {
      readAll: sharedInner.readAll.bind(sharedInner),
      compareAndSet: sharedInner.compareAndSet.bind(sharedInner),
      async writeAtomic(...args: Parameters<typeof sharedInner.writeAtomic>) {
        const res = await sharedInner.writeAtomic(...args);
        if (holdTabAWrite) {
          holdTabAWrite = false;
          notifyTabAWrite();
          await new Promise<void>((resolve) => {
            releaseTabAWrite = resolve;
          });
        }
        return res;
      },
      clear: sharedInner.clear.bind(sharedInner),
    };
    const tabACtrl = new LocalFirstController({
      backend: tabABackend,
      purgeStorage: sharedStorage,
      transport: makeFakeTransport({
        send: () =>
          Promise.resolve({
            kind: "failed",
            offline: true,
            message: "offline",
          }),
      }),
    });
    const tabBCtrl = new LocalFirstController({
      backend: sharedInner,
      purgeStorage: sharedStorage,
      transport: makeFakeTransport({
        send: () =>
          Promise.resolve({
            kind: "failed",
            offline: true,
            message: "offline",
          }),
      }),
    });
    await tabACtrl.reconcileServerState(1, seed);
    await tabBCtrl.reconcileServerState(1, seed);
    holdTabAWrite = true;
    tabACtrl.applyPayrollEdit(makeSamplePlan("p1", 311000), "text-or-number");
    const tabAFlush = tabACtrl.flushNow();
    await tabAWriteEntered;
    // Tab A revokes (clear queued behind Tab A's held write under tok-1).
    const tabARevoke = tabACtrl.revokeAndClearLocal();
    expect(tabACtrl.revokeAndClearLocal()).toBe(tabARevoke);
    // Tab B revokes (completes immediately), re-auths under tok-2, and writes 322000!
    expect(await tabBCtrl.revokeAndClearLocal()).toBe(true);
    await tabBCtrl.reconcileServerState(1, seed);
    tabBCtrl.applyPayrollEdit(makeSamplePlan("p1", 322000), "text-or-number");
    await tabBCtrl.flushNow();
    // Now release Tab A's old write -> Tab A's queued clear(tok-1) runs -> MUST NOT wipe Tab B's tok-2 (322000)!
    releaseTabAWrite();
    await tabAFlush;
    expect(await tabARevoke).toBe(true);
    // Restart and confirm Tab B's NEW post-reauth edit (322000) survived intact!
    const afterTwoTabRestart = new LocalFirstController({
      backend: sharedInner,
      purgeStorage: sharedStorage,
      transport: makeFakeTransport(),
    });
    const hydrated = await afterTwoTabRestart.hydrateFromLocal();
    expect(
      (hydrated?.localState.actuals.payroll["p1"] as PayrollPlan | undefined)
        ?.baseMonthlyYen,
    ).toBe(322000);
    tabACtrl.dispose();
    tabBCtrl.dispose();
    afterTwoTabRestart.dispose();

    // 5. Initial session token generation failure (QuotaExceeded): must escalate as write failure,
    //    NOT persist a token-less snapshot, and succeed once storage recovers.
    {
      const escalations: LocalFirstEscalation[] = [];
      const tokenFailMap = new Map<string, string>();
      let blockTokenSet = true;
      const tokenFailStorage = {
        getItem: (k: string) => tokenFailMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          if (blockTokenSet) throw new Error("QuotaExceededError");
          tokenFailMap.set(k, v);
        },
        removeItem: (k: string) => {
          tokenFailMap.delete(k);
        },
      };
      const tokenFailBackend = new MemoryLocalFirstBackend();
      const ctrl = new LocalFirstController({
        backend: tokenFailBackend,
        purgeStorage: tokenFailStorage,
        onEscalation: (ev) => escalations.push(ev),
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      await ctrl.reconcileServerState(1, seed);
      expect(await tokenFailBackend.readAll()).toBeNull();
      expect(escalations.some((e) => e.reason === "idb-write-failure")).toBe(
        true,
      );
      blockTokenSet = false;
      ctrl.applyPayrollEdit(makeSamplePlan("p1", 333000), "text-or-number");
      await ctrl.flushNow();
      expect(
        (await tokenFailBackend.readAll())?.syncMeta.sessionToken,
      ).toBeTruthy();
      ctrl.dispose();
    }

    // 6. Delayed revocation start in Tab A AFTER Tab B already re-authenticated under tok-2:
    //    Tab A's late revokeAndClearLocal() MUST NOT remove Tab B's tok-2 or wipe 344000!
    {
      const lateMap = new Map<string, string>();
      const lateStorage = {
        getItem: (k: string) => lateMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          lateMap.set(k, v);
        },
        removeItem: (k: string) => {
          lateMap.delete(k);
        },
      };
      const lateBackend = new MemoryLocalFirstBackend();
      const tabA = new LocalFirstController({
        backend: lateBackend,
        purgeStorage: lateStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      const tabB = new LocalFirstController({
        backend: lateBackend,
        purgeStorage: lateStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      await tabA.reconcileServerState(1, seed);
      await tabB.reconcileServerState(1, seed);
      // Tab B revokes tok-1, re-auths under tok-2, and saves 344000 BEFORE Tab A starts revoking.
      expect(await tabB.revokeAndClearLocal()).toBe(true);
      await tabB.reconcileServerState(1, seed);
      tabB.applyPayrollEdit(makeSamplePlan("p1", 344000), "text-or-number");
      await tabB.flushNow();
      // Now Tab A processes its delayed revocation for tok-1 -> MUST NOT delete tok-2 or 344000!
      expect(await tabA.revokeAndClearLocal()).toBe(true);
      const restartLate = new LocalFirstController({
        backend: lateBackend,
        purgeStorage: lateStorage,
        transport: makeFakeTransport(),
      });
      const lateHydrated = await restartLate.hydrateFromLocal();
      expect(
        (
          lateHydrated?.localState.actuals.payroll["p1"] as
            PayrollPlan | undefined
        )?.baseMonthlyYen,
      ).toBe(344000);
      tabA.dispose();
      tabB.dispose();
      restartLate.dispose();
    }

    // 7. Concurrent read race: Tab A starts hydrateFromLocal() under tok-1, Tab B re-auths under
    //    tok-2 and writes 355000 before Tab A's readAll() resolves -> Tab A MUST NOT clear tok-2!
    {
      const raceMap = new Map<string, string>();
      const raceStorage = {
        getItem: (k: string) => raceMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          raceMap.set(k, v);
        },
        removeItem: (k: string) => {
          raceMap.delete(k);
        },
      };
      const raceInner = new MemoryLocalFirstBackend();
      const tabB = new LocalFirstController({
        backend: raceInner,
        purgeStorage: raceStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      await tabB.reconcileServerState(1, seed);
      let releaseRead!: () => void;
      let notifyReadEntered!: () => void;
      const readEntered = new Promise<void>((resolve) => {
        notifyReadEntered = resolve;
      });
      const heldReadBackend = {
        async readAll() {
          notifyReadEntered();
          await new Promise<void>((resolve) => {
            releaseRead = resolve;
          });
          return raceInner.readAll();
        },
        writeAtomic: raceInner.writeAtomic.bind(raceInner),
        compareAndSet: raceInner.compareAndSet.bind(raceInner),
        clear: raceInner.clear.bind(raceInner),
      };
      const tabA = new LocalFirstController({
        backend: heldReadBackend,
        purgeStorage: raceStorage,
        transport: makeFakeTransport(),
      });
      const pendingHydrate = tabA.hydrateFromLocal();
      await readEntered;
      // While Tab A's readAll() is paused, Tab B revokes tok-1, re-auths under tok-2, and writes 355000!
      expect(await tabB.revokeAndClearLocal()).toBe(true);
      await tabB.reconcileServerState(1, seed);
      tabB.applyPayrollEdit(makeSamplePlan("p1", 355000), "text-or-number");
      await tabB.flushNow();
      releaseRead();
      await pendingHydrate;
      // Tab B's tok-2 snapshot (355000) MUST still exist in raceInner!
      const survived = await raceInner.readAll();
      expect(
        (survived?.localState.actuals.payroll["p1"] as PayrollPlan | undefined)
          ?.baseMonthlyYen,
      ).toBe(355000);
      tabA.dispose();
      tabB.dispose();
    }

    // 8. Delayed revocation in Tab A that NEVER held a session token (e.g. initial token creation failed):
    //    Tab B re-auths under tok-2 and saves 366000; Tab A's late revoke MUST NOT adopt tok-2 or wipe 366000!
    {
      const noTokMap = new Map<string, string>();
      let blockTabAToken = true;
      const tabAStorage = {
        getItem: (k: string) => noTokMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          if (blockTabAToken) throw new Error("QuotaExceededError");
          noTokMap.set(k, v);
        },
        removeItem: (k: string) => {
          noTokMap.delete(k);
        },
      };
      const tabBStorage = {
        getItem: (k: string) => noTokMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          noTokMap.set(k, v);
        },
        removeItem: (k: string) => {
          noTokMap.delete(k);
        },
      };
      const sharedBackend = new MemoryLocalFirstBackend();
      const tabA = new LocalFirstController({
        backend: sharedBackend,
        purgeStorage: tabAStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      // Tab A fails to obtain a session token so #activeSessionToken stays null.
      await tabA.reconcileServerState(1, seed);
      expect(await sharedBackend.readAll()).toBeNull();
      // Tab B authenticates under tok-2 and persists unsynced 366000.
      const tabB = new LocalFirstController({
        backend: sharedBackend,
        purgeStorage: tabBStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      await tabB.reconcileServerState(1, seed);
      tabB.applyPayrollEdit(makeSamplePlan("p1", 366000), "text-or-number");
      await tabB.flushNow();
      const tok2 = noTokMap.get("pfp:local-first:session-token:v1");
      expect(tok2).toBeTruthy();
      // Even if a remote-tab update notification triggers reloadFromLocalStore() AND
      // Tab A subsequently calls reconcileServerState(1, seed), Tab A MUST NOT adopt
      // Tab B's tok-2, overwrite 366000 in IDB, or revoke tok-2 on delayed revocation!
      blockTabAToken = false;
      await tabA.reloadFromLocalStore();
      await tabA.reconcileServerState(1, seed);
      const afterTabAReconcile = await sharedBackend.readAll();
      expect(
        (
          afterTabAReconcile?.localState.actuals.payroll["p1"] as
            PayrollPlan | undefined
        )?.baseMonthlyYen,
      ).toBe(366000);
      expect(await tabA.revokeAndClearLocal()).toBe(true);
      expect(noTokMap.get("pfp:local-first:session-token:v1")).toBe(tok2);
      const afterNoTok = new LocalFirstController({
        backend: sharedBackend,
        purgeStorage: tabBStorage,
        transport: makeFakeTransport(),
      });
      const restored = await afterNoTok.hydrateFromLocal();
      expect(
        (restored?.localState.actuals.payroll["p1"] as PayrollPlan | undefined)
          ?.baseMonthlyYen,
      ).toBe(366000);
      tabA.dispose();
      tabB.dispose();
      afterNoTok.dispose();
    }

    // 9. Legacy token-less snapshot cleanup in BOTH hydrateFromLocal() and reloadFromLocalStore():
    //    If Tab B writes a tok-2 snapshot BEFORE Tab A's legacy clear tx executes, tok-2 MUST survive!
    for (const method of [
      "hydrateFromLocal",
      "reloadFromLocalStore",
    ] as const) {
      const legMap = new Map<string, string>();
      const legStorage = {
        getItem: (k: string) => legMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          legMap.set(k, v);
        },
        removeItem: (k: string) => {
          legMap.delete(k);
        },
      };
      const legInner = new MemoryLocalFirstBackend();
      // Seed a legacy token-less snapshot (no purgeStorage).
      const legacySeeder = new LocalFirstController({
        backend: legInner,
        transport: makeFakeTransport(),
      });
      await legacySeeder.reconcileServerState(1, seed);
      legacySeeder.dispose();

      // Intercept Tab A's clear() call so Tab B writes tok-2 (377000) right before Tab A's clear executes.
      let injectedTabB = false;
      const tabB = new LocalFirstController({
        backend: legInner,
        purgeStorage: legStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      const racingBackend = {
        readAll: legInner.readAll.bind(legInner),
        writeAtomic: legInner.writeAtomic.bind(legInner),
        compareAndSet: legInner.compareAndSet.bind(legInner),
        async clear(target?: Parameters<typeof legInner.clear>[0]) {
          if (!injectedTabB) {
            injectedTabB = true;
            await tabB.reconcileServerState(1, seed);
            tabB.applyPayrollEdit(
              makeSamplePlan("p1", 377000),
              "text-or-number",
            );
            await tabB.flushNow();
          }
          return legInner.clear(target);
        },
      };
      const tabA = new LocalFirstController({
        backend: racingBackend,
        purgeStorage: legStorage,
        transport: makeFakeTransport(),
      });
      if (method === "hydrateFromLocal") {
        await tabA.hydrateFromLocal();
      } else {
        await tabA.reloadFromLocalStore();
      }
      expect(injectedTabB).toBe(true);
      // Even after Tab A reconciles with server state AND processes a delayed revocation,
      // Tab B's tok-2 and unsynced 377000 MUST remain intact!
      await tabA.reconcileServerState(1, seed);
      expect(tabA.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(377000);
      const tok2BeforeRevoke = legMap.get("pfp:local-first:session-token:v1");
      expect(tok2BeforeRevoke).toBeTruthy();
      expect(await tabA.revokeAndClearLocal()).toBe(true);
      expect(legMap.get("pfp:local-first:session-token:v1")).toBe(
        tok2BeforeRevoke,
      );
      const survived = await legInner.readAll();
      expect(survived?.syncMeta.sessionToken).toBe(tok2BeforeRevoke);
      expect(
        (survived?.localState.actuals.payroll["p1"] as PayrollPlan | undefined)
          ?.baseMonthlyYen,
      ).toBe(377000);
      tabA.dispose();
      tabB.dispose();
    }

    // 10. Stale tok-1 purge-pending marker when IDB already holds tok-2 unsynced edits:
    //     hydrateFromLocal() MUST preserve & restore tok-2 (388000) so reconcileServerState() does NOT overwrite it!
    {
      const markerMap = new Map<string, string>();
      const markerStorage = {
        getItem: (k: string) => markerMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          markerMap.set(k, v);
        },
        removeItem: (k: string) => {
          markerMap.delete(k);
        },
      };
      const markerBackend = new MemoryLocalFirstBackend();
      // Tab B authenticates under tok-2 and saves unsynced 388000.
      const tabB = new LocalFirstController({
        backend: markerBackend,
        purgeStorage: markerStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      await tabB.reconcileServerState(1, seed);
      tabB.applyPayrollEdit(makeSamplePlan("p1", 388000), "text-or-number");
      await tabB.flushNow();
      // Simulate a stale tok-1 purge-pending marker remaining in storage.
      markerMap.set("pfp:local-first:purge-pending:v1", "stale-tok-1");

      // Part A: If the conditional clear transiently fails, reconcileServerState() MUST NOT
      // overwrite tok-2's unsynced 388000 in IndexedDB!
      const failingCtrl = new LocalFirstController({
        backend: markerBackend,
        purgeStorage: markerStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      markerBackend.failNextClear(new Error("transient-clear-fail-1"));
      expect(await failingCtrl.hydrateFromLocal()).toBeNull();
      markerBackend.failNextClear(new Error("transient-clear-fail-2"));
      await failingCtrl.reconcileServerState(1, seed);
      const preservedDuringFail = await markerBackend.readAll();
      expect(
        (
          preservedDuringFail?.localState.actuals.payroll["p1"] as
            PayrollPlan | undefined
        )?.baseMonthlyYen,
      ).toBe(388000);
      failingCtrl.dispose();

      // Part B: Once clear recovers on restart, hydrateFromLocal() runs conditional clear("stale-tok-1") ->
      // skipped-mismatch -> clears stale marker -> restores tok-2 (388000) -> reconcileServerState() keeps 388000!
      const restarted = new LocalFirstController({
        backend: markerBackend,
        purgeStorage: markerStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      const hydrated = await restarted.hydrateFromLocal();
      expect(hydrated).not.toBeNull();
      expect(markerMap.get("pfp:local-first:purge-pending:v1")).toBeUndefined();
      expect(
        (hydrated?.localState.actuals.payroll["p1"] as PayrollPlan | undefined)
          ?.baseMonthlyYen,
      ).toBe(388000);
      await restarted.reconcileServerState(1, seed);
      expect(restarted.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
        388000,
      );
      const persistedAfterReconcile = await markerBackend.readAll();
      expect(
        (
          persistedAfterReconcile?.localState.actuals.payroll["p1"] as
            PayrollPlan | undefined
        )?.baseMonthlyYen,
      ).toBe(388000);
      tabB.dispose();
      restarted.dispose();
    }

    // 11. reloadFromLocalStore() retry exhaustion (2 consecutive skipped-mismatch generations):
    //     MUST NOT merge or adopt an unverified stale snapshot!
    {
      const retryMap = new Map<string, string>();
      const retryStorage = {
        getItem: (k: string) => retryMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          retryMap.set(k, v);
        },
        removeItem: (k: string) => {
          retryMap.delete(k);
        },
      };
      const inner = new MemoryLocalFirstBackend();
      const staleSeeder = new LocalFirstController({
        backend: inner,
        transport: makeFakeTransport(),
      });
      const staleSeed = syntheticHistory();
      staleSeed.payrollPlans = [makeSamplePlan("p1", 999000)];
      await staleSeeder.reconcileServerState(1, staleSeed);
      staleSeeder.dispose();

      let clearCalls = 0;
      const alwaysMismatchBackend = {
        readAll: inner.readAll.bind(inner),
        writeAtomic: inner.writeAtomic.bind(inner),
        compareAndSet: inner.compareAndSet.bind(inner),
        clear() {
          clearCalls += 1;
          return Promise.resolve("skipped-mismatch" as const);
        },
      };
      const ctrl = new LocalFirstController({
        backend: alwaysMismatchBackend,
        purgeStorage: retryStorage,
        transport: makeFakeTransport(),
      });
      await ctrl.reloadFromLocalStore();
      expect(clearCalls).toBe(2);
      expect(
        (
          ctrl.snapshot().localState.actuals.payroll["p1"] as
            PayrollPlan | undefined
        )?.baseMonthlyYen,
      ).toBeUndefined();
      ctrl.dispose();
    }

    // 12. Initial synchronous storage getItem() throw in hydrateFromLocal():
    //     MUST NOT throw ReferenceError and MUST recover on subsequent hydrateFromLocal() on same controller!
    {
      const initFailMap = new Map<string, string>();
      let failGet = false;
      const initFailStorage = {
        getItem: (k: string) => {
          if (failGet) throw new Error("SecurityError");
          return initFailMap.get(k) ?? null;
        },
        setItem: (k: string, v: string) => {
          initFailMap.set(k, v);
        },
        removeItem: (k: string) => {
          initFailMap.delete(k);
        },
      };
      const backend = new MemoryLocalFirstBackend();
      const seeder = new LocalFirstController({
        backend,
        purgeStorage: initFailStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      await seeder.reconcileServerState(1, seed);
      seeder.applyPayrollEdit(makeSamplePlan("p1", 391000), "text-or-number");
      await seeder.flushNow();
      seeder.dispose();

      failGet = true;
      const ctrl = new LocalFirstController({
        backend,
        purgeStorage: initFailStorage,
        transport: makeFakeTransport(),
      });
      expect(await ctrl.hydrateFromLocal()).toBeNull();
      // Storage recovers: same controller MUST hydrate 391000 cleanly!
      failGet = false;
      const recovered = await ctrl.hydrateFromLocal();
      expect(
        (recovered?.localState.actuals.payroll["p1"] as PayrollPlan | undefined)
          ?.baseMonthlyYen,
      ).toBe(391000);
      ctrl.dispose();
    }

    // 13. Transient reloadFromLocalStore() failure followed by recovery on the same tab:
    //     #localStoreUnverified MUST clear on successful reload so subsequent offline edits persist across restart!
    {
      const recMap = new Map<string, string>();
      let failGet = false;
      const recStorage = {
        getItem: (k: string) => {
          if (failGet) throw new Error("TransientStorageError");
          return recMap.get(k) ?? null;
        },
        setItem: (k: string, v: string) => {
          recMap.set(k, v);
        },
        removeItem: (k: string) => {
          recMap.delete(k);
        },
      };
      const backend = new MemoryLocalFirstBackend();
      const ctrl = new LocalFirstController({
        backend,
        purgeStorage: recStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      await ctrl.reconcileServerState(1, seed);
      // Transient storage failure during reloadFromLocalStore() sets #localStoreUnverified.
      failGet = true;
      await ctrl.reloadFromLocalStore();
      // Storage recovers and reloadFromLocalStore() succeeds -> clears #localStoreUnverified.
      failGet = false;
      await ctrl.reloadFromLocalStore();
      // Subsequent offline edit MUST persist to IDB and survive restart!
      ctrl.applyPayrollEdit(makeSamplePlan("p1", 399000), "text-or-number");
      await ctrl.flushNow();
      ctrl.dispose();

      const restarted = new LocalFirstController({
        backend,
        purgeStorage: recStorage,
        transport: makeFakeTransport(),
      });
      const hydrated = await restarted.hydrateFromLocal();
      expect(
        (hydrated?.localState.actuals.payroll["p1"] as PayrollPlan | undefined)
          ?.baseMonthlyYen,
      ).toBe(399000);
      restarted.dispose();
    }

    // 14. Delayed queued writeAtomic() race: Tab A queues persist under tok-1, then Tab B
    //     re-authenticates under tok-2 and saves 411000 BEFORE Tab A's write tx executes ->
    //     Tab A's stale writeAtomic(tok-1) MUST be rejected and 411000 MUST survive!
    {
      const raceMap = new Map<string, string>();
      const raceStorage = {
        getItem: (k: string) => raceMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          raceMap.set(k, v);
        },
        removeItem: (k: string) => {
          raceMap.delete(k);
        },
      };
      const sharedInner = new MemoryLocalFirstBackend();
      let holdNextWrite = false;
      let releaseHeldWrite!: () => void;
      let notifyWriteEntered!: () => void;
      const writeEntered = new Promise<void>((resolve) => {
        notifyWriteEntered = resolve;
      });
      const delayedBackend = {
        readAll: sharedInner.readAll.bind(sharedInner),
        clear: sharedInner.clear.bind(sharedInner),
        compareAndSet: sharedInner.compareAndSet.bind(sharedInner),
        async writeAtomic(...args: Parameters<typeof sharedInner.writeAtomic>) {
          if (holdNextWrite) {
            holdNextWrite = false;
            notifyWriteEntered();
            await new Promise<void>((resolve) => {
              releaseHeldWrite = resolve;
            });
          }
          return sharedInner.writeAtomic(...args);
        },
      };
      const tabA = new LocalFirstController({
        backend: delayedBackend,
        purgeStorage: raceStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      const tabB = new LocalFirstController({
        backend: sharedInner,
        purgeStorage: raceStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      await tabA.reconcileServerState(1, seed);
      await tabB.reconcileServerState(1, seed);
      // Pause Tab A's next writeAtomic right before committing under tok-1.
      holdNextWrite = true;
      tabA.applyPayrollEdit(makeSamplePlan("p1", 312000), "text-or-number");
      const tabAFlush = tabA.flushNow();
      await writeEntered;
      // While Tab A's tok-1 write is delayed, Tab B revokes tok-1, re-auths under tok-2, and writes 411000.
      expect(await tabB.revokeAndClearLocal()).toBe(true);
      await tabB.reconcileServerState(1, seed);
      tabB.applyPayrollEdit(makeSamplePlan("p1", 411000), "text-or-number");
      await tabB.flushNow();
      // Release Tab A's delayed tok-1 write -> writeAtomic generation check MUST reject it!
      // Also verify that even when online, Tab A sends 0 /api/diff requests under Tab B's session!
      releaseHeldWrite();
      await tabAFlush;
      const survived = await sharedInner.readAll();
      expect(
        (survived?.localState.actuals.payroll["p1"] as PayrollPlan | undefined)
          ?.baseMonthlyYen,
      ).toBe(411000);
      tabA.dispose();
      tabB.dispose();
    }

    // 14b. Reverse-order delayed writeAtomic() + online send guard:
    //      Tab A delays writeAtomic(tok-1), Tab B revokes tok-1 (leaving IDB empty) & starts tok-2,
    //      Tab A's delayed write resumes BEFORE Tab B's first IDB save -> MUST NOT resurrect tok-1
    //      into empty IDB, Tab B's tok-2 save MUST succeed, and online Tab A MUST send 0 diffs!
    {
      const revMap = new Map<string, string>();
      const revStorage = {
        getItem: (k: string) => revMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          revMap.set(k, v);
        },
        removeItem: (k: string) => {
          revMap.delete(k);
        },
      };
      const revInner = new MemoryLocalFirstBackend();
      let holdNextWrite = false;
      let releaseHeldWrite!: () => void;
      let notifyWriteEntered!: () => void;
      const writeEntered = new Promise<void>((resolve) => {
        notifyWriteEntered = resolve;
      });
      const delayedBackend = {
        readAll: revInner.readAll.bind(revInner),
        compareAndSet: revInner.compareAndSet.bind(revInner),
        clear: revInner.clear.bind(revInner),
        async writeAtomic(...args: Parameters<typeof revInner.writeAtomic>) {
          if (holdNextWrite) {
            holdNextWrite = false;
            notifyWriteEntered();
            await new Promise<void>((resolve) => {
              releaseHeldWrite = resolve;
            });
          }
          return revInner.writeAtomic(...args);
        },
      };
      let tabASendCalls = 0;
      const tabA = new LocalFirstController({
        backend: delayedBackend,
        purgeStorage: revStorage,
        transport: makeFakeTransport({
          send: () => {
            tabASendCalls += 1;
            return Promise.resolve({ kind: "confirmed", newRevision: 2 });
          },
        }),
      });
      const tabB = new LocalFirstController({
        backend: revInner,
        purgeStorage: revStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      await tabA.reconcileServerState(1, seed);
      await tabB.reconcileServerState(1, seed);
      holdNextWrite = true;
      tabA.applyPayrollEdit(makeSamplePlan("p1", 315000), "text-or-number");
      const tabAFlush = tabA.flushNow();
      await writeEntered;
      // Tab B revokes tok-1 -> IDB is now EMPTY, and tok-1 is removed from storage.
      expect(await tabB.revokeAndClearLocal()).toBe(true);
      expect(await revInner.readAll()).toBeNull();
      // Tab A's delayed write resumes while IDB is EMPTY -> MUST be rejected by isWriteAllowed()!
      releaseHeldWrite();
      await tabAFlush;
      expect(await revInner.readAll()).toBeNull();
      // Even though Tab A's transport is online, Tab A MUST send 0 /api/diff requests!
      expect(tabASendCalls).toBe(0);
      // Now Tab B re-authenticates under tok-2 and saves 415000 -> MUST succeed cleanly!
      await tabB.reconcileServerState(1, seed);
      tabB.applyPayrollEdit(makeSamplePlan("p1", 415000), "text-or-number");
      await tabB.flushNow();
      const tabBSaved = await revInner.readAll();
      expect(
        (tabBSaved?.localState.actuals.payroll["p1"] as PayrollPlan | undefined)
          ?.baseMonthlyYen,
      ).toBe(415000);
      // Subsequent flushNow() on stale online Tab A still sends 0 diffs!
      await tabA.flushNow();
      expect(tabASendCalls).toBe(0);
      tabA.dispose();
      tabB.dispose();
    }

    // 14c. Combined hydrate retry + readAll() error: Tab A hits skipped-mismatch on legacy clear,
    //      retry readAll() rejects, then next hydrateFromLocal() succeeds -> Tab A still MUST NOT
    //      adopt tok-2 revocation ownership and delayed revoke MUST preserve tok-2 & 418000!
    {
      const comboMap = new Map<string, string>();
      const comboStorage = {
        getItem: (k: string) => comboMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          comboMap.set(k, v);
        },
        removeItem: (k: string) => {
          comboMap.delete(k);
        },
      };
      const comboInner = new MemoryLocalFirstBackend();
      const legacySeeder = new LocalFirstController({
        backend: comboInner,
        transport: makeFakeTransport(),
      });
      await legacySeeder.reconcileServerState(1, seed);
      legacySeeder.dispose();

      const tabB = new LocalFirstController({
        backend: comboInner,
        purgeStorage: comboStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      let injectedTabB = false;
      let failNextRead = false;
      const comboBackend = {
        async readAll() {
          if (failNextRead) {
            failNextRead = false;
            throw new Error("retry-read-abort");
          }
          return comboInner.readAll();
        },
        writeAtomic: comboInner.writeAtomic.bind(comboInner),
        compareAndSet: comboInner.compareAndSet.bind(comboInner),
        async clear(target?: Parameters<typeof comboInner.clear>[0]) {
          if (!injectedTabB) {
            injectedTabB = true;
            await tabB.reconcileServerState(1, seed);
            tabB.applyPayrollEdit(
              makeSamplePlan("p1", 418000),
              "text-or-number",
            );
            await tabB.flushNow();
            failNextRead = true;
          }
          return comboInner.clear(target);
        },
      };
      const tabA = new LocalFirstController({
        backend: comboBackend,
        purgeStorage: comboStorage,
        transport: makeFakeTransport(),
      });
      // First hydrate: legacy clear gets skipped-mismatch -> retry readAll() rejects -> null.
      expect(await tabA.hydrateFromLocal()).toBeNull();
      // Second hydrate after readAll() recovers: restores 418000 without adopting tok-2 ownership!
      const secondHydrate = await tabA.hydrateFromLocal();
      expect(
        (
          secondHydrate?.localState.actuals.payroll["p1"] as
            PayrollPlan | undefined
        )?.baseMonthlyYen,
      ).toBe(418000);
      const tok2 = comboMap.get("pfp:local-first:session-token:v1");
      expect(tok2).toBeTruthy();
      expect(await tabA.revokeAndClearLocal()).toBe(true);
      expect(comboMap.get("pfp:local-first:session-token:v1")).toBe(tok2);
      expect(
        (
          (await comboInner.readAll())?.localState.actuals.payroll["p1"] as
            PayrollPlan | undefined
        )?.baseMonthlyYen,
      ).toBe(418000);
      tabA.dispose();
      tabB.dispose();
    }

    // 15. IndexedDB readAll() rejection in hydrateFromLocal() and reloadFromLocalStore():
    //     MUST NOT cache a rejected #hydratePromise or overwrite IDB, and MUST recover on same controller!
    {
      const readErrMap = new Map<string, string>();
      const readErrStorage = {
        getItem: (k: string) => readErrMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          readErrMap.set(k, v);
        },
        removeItem: (k: string) => {
          readErrMap.delete(k);
        },
      };
      const inner = new MemoryLocalFirstBackend();
      const seeder = new LocalFirstController({
        backend: inner,
        purgeStorage: readErrStorage,
        transport: makeFakeTransport({
          send: () =>
            Promise.resolve({
              kind: "failed",
              offline: true,
              message: "offline",
            }),
        }),
      });
      await seeder.reconcileServerState(1, seed);
      seeder.applyPayrollEdit(makeSamplePlan("p1", 422000), "text-or-number");
      await seeder.flushNow();
      seeder.dispose();

      let failRead = true;
      const flakyReadBackend = {
        async readAll() {
          if (failRead) {
            throw new Error("idb-read-abort");
          }
          return inner.readAll();
        },
        writeAtomic: inner.writeAtomic.bind(inner),
        compareAndSet: inner.compareAndSet.bind(inner),
        clear: inner.clear.bind(inner),
      };
      let autoSentValues: number[] = [];
      const ctrl = new LocalFirstController({
        backend: flakyReadBackend,
        purgeStorage: readErrStorage,
        transport: makeFakeTransport({
          send: (op) => {
            for (const d of testDiffs(op)) {
              if (d.domain === "payroll" && d.op === "set") {
                autoSentValues.push((d.value as PayrollPlan).baseMonthlyYen);
              }
            }
            return Promise.resolve({ kind: "confirmed", newRevision: 2 });
          },
        }),
      });
      // Initial readAll() rejection -> resolves null cleanly, does not cache rejected promise.
      expect(await ctrl.hydrateFromLocal()).toBeNull();
      // reloadFromLocalStore() rejection also resolves cleanly without unhandled error.
      await ctrl.reloadFromLocalStore();
      // While readAll() still fails, reconcileServerState() MUST NOT overwrite 422000 in IDB.
      await ctrl.reconcileServerState(1, seed);
      expect(
        (
          (await inner.readAll())?.localState.actuals.payroll["p1"] as
            PayrollPlan | undefined
        )?.baseMonthlyYen,
      ).toBe(422000);
      // Once readAll() recovers, same controller hydrates 422000 cleanly!
      failRead = false;
      const recovered = await ctrl.hydrateFromLocal();
      expect(
        (recovered?.localState.actuals.payroll["p1"] as PayrollPlan | undefined)
          ?.baseMonthlyYen,
      ).toBe(422000);
      await ctrl.reconcileServerState(1, seed);
      // Now simulate post-init reloadFromLocalStore() read failure -> recovery -> normal timer-driven edit
      // (WITHOUT calling flushNow()) MUST automatically re-verify, persist 433000 to IDB, AND auto-send!
      autoSentValues = [];
      failRead = true;
      await ctrl.reloadFromLocalStore();
      failRead = false;
      ctrl.applyPayrollEdit(makeSamplePlan("p1", 433000), "text-or-number");
      await new Promise((resolve) => setTimeout(resolve, 1100));
      expect(
        (
          (await inner.readAll())?.localState.actuals.payroll["p1"] as
            PayrollPlan | undefined
        )?.baseMonthlyYen,
      ).toBe(433000);
      expect(autoSentValues).toContain(433000);
      ctrl.dispose();
    }

    // 16. createIndexedDbBackend openDb() failure (BOTH synchronous throw AND async onerror)
    //     MUST NOT cache a rejected promise so the SAME backend instance recovers on next call!
    {
      let openAttempts = 0;
      const fakeStore = {
        get: () => {
          const req = {} as IDBRequest;
          queueMicrotask(() => {
            (req as { result: unknown }).result = undefined;
            req.onsuccess?.(new Event("success"));
          });
          return req;
        },
      };
      const fakeDb = {
        objectStoreNames: { contains: () => true },
        transaction: () => {
          const tx = {
            objectStore: () => fakeStore,
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
          };
          queueMicrotask(() => {
            tx.oncomplete?.();
          });
          return tx;
        },
      } as unknown as IDBDatabase;
      const flakyFactory = {
        open: () => {
          openAttempts += 1;
          if (openAttempts === 1) {
            throw new Error("sync-open-failed");
          }
          const req = {
            result: fakeDb,
            error: new Error("async-open-failed"),
            onupgradeneeded: null as (() => void) | null,
            onsuccess: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onblocked: null as (() => void) | null,
          };
          queueMicrotask(() => {
            if (openAttempts === 2) {
              req.onerror?.();
            } else {
              req.onsuccess?.();
            }
          });
          return req as unknown as IDBOpenDBRequest;
        },
      } as unknown as IDBFactory;
      const idbBackend = createIndexedDbBackend(flakyFactory);
      await expect(idbBackend.readAll()).rejects.toThrow("sync-open-failed");
      await expect(idbBackend.readAll()).rejects.toThrow("async-open-failed");
      await expect(idbBackend.readAll()).resolves.toBeNull();
      expect(openAttempts).toBe(3);
    }

    // 17. Generation change while outbox checkOperation() is in-flight for a lost-response op:
    //     when checkOperation() resolves { found: false }, Tab A MUST NOT resend via transport.send()!
    {
      const opCheckMap = new Map<string, string>();
      const opCheckStorage = {
        getItem: (k: string) => opCheckMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          opCheckMap.set(k, v);
        },
        removeItem: (k: string) => {
          opCheckMap.delete(k);
        },
      };
      const sharedBackend = new MemoryLocalFirstBackend();
      let sendCalls = 0;
      let releaseCheck!: () => void;
      let notifyCheckEntered!: () => void;
      const checkEntered = new Promise<void>((resolve) => {
        notifyCheckEntered = resolve;
      });
      const tabA = new LocalFirstController({
        backend: sharedBackend,
        purgeStorage: opCheckStorage,
        transport: {
          send: () => {
            sendCalls += 1;
            if (sendCalls === 1) {
              return Promise.resolve({
                kind: "ambiguous",
                message: "response-lost",
              });
            }
            return Promise.resolve({ kind: "confirmed", newRevision: 2 });
          },
          checkOperation: async () => {
            notifyCheckEntered();
            await new Promise<void>((resolve) => {
              releaseCheck = resolve;
            });
            return { found: false };
          },
        },
      });
      const tabB = new LocalFirstController({
        backend: sharedBackend,
        purgeStorage: opCheckStorage,
        transport: makeFakeTransport(),
      });
      await tabA.reconcileServerState(1, seed);
      await tabB.reconcileServerState(1, seed);
      // First flush sends op once and simulates lost response (leaves inFlight set).
      tabA.applyPayrollEdit(makeSamplePlan("p1", 444000), "text-or-number");
      await tabA.flushNow();
      expect(sendCalls).toBe(1);
      // Second flush enters checkOperation() for the lost-response inFlight op.
      const secondFlush = tabA.flushNow();
      await checkEntered;
      // While checkOperation() is awaiting, Tab B revokes tok-1 and re-authenticates under tok-2!
      expect(await tabB.revokeAndClearLocal()).toBe(true);
      await tabB.reconcileServerState(1, seed);
      // Now checkOperation() resolves { found: false } -> wrapped transport MUST block resend!
      releaseCheck();
      await secondFlush;
      expect(sendCalls).toBe(1);
      tabA.dispose();
      tabB.dispose();
    }

    // 17b. Same-instance revoke + re-authenticate while old outbox checkOperation() is in-flight:
    //      when old checkOperation() resolves { found: false }, old outbox MUST NOT resend under new session!
    {
      const sameMap = new Map<string, string>();
      const sameStorage = {
        getItem: (k: string) => sameMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          sameMap.set(k, v);
        },
        removeItem: (k: string) => {
          sameMap.delete(k);
        },
      };
      const sameBackend = new MemoryLocalFirstBackend();
      let sendCalls = 0;
      let releaseCheck!: () => void;
      let notifyCheckEntered!: () => void;
      const checkEntered = new Promise<void>((resolve) => {
        notifyCheckEntered = resolve;
      });
      const ctrl = new LocalFirstController({
        backend: sameBackend,
        purgeStorage: sameStorage,
        transport: {
          send: () => {
            sendCalls += 1;
            if (sendCalls === 1) {
              return Promise.resolve({
                kind: "ambiguous",
                message: "response-lost",
              });
            }
            return Promise.resolve({ kind: "confirmed", newRevision: 2 });
          },
          checkOperation: async () => {
            notifyCheckEntered();
            await new Promise<void>((resolve) => {
              releaseCheck = resolve;
            });
            return { found: false };
          },
        },
      });
      await ctrl.reconcileServerState(1, seed);
      ctrl.applyPayrollEdit(makeSamplePlan("p1", 455000), "text-or-number");
      await ctrl.flushNow();
      expect(sendCalls).toBe(1);
      // Enter checkOperation() on the old outbox (revokeEpoch = 0).
      const oldFlush = ctrl.flushNow();
      await checkEntered;
      // Same instance revokes (revokeEpoch = 1) and re-authenticates with a brand-new session token!
      expect(await ctrl.revokeAndClearLocal()).toBe(true);
      await ctrl.reconcileServerState(1, seed);
      // Old checkOperation() resolves { found: false } -> boundEpoch check MUST block resend!
      releaseCheck();
      await oldFlush;
      expect(sendCalls).toBe(1);
      ctrl.dispose();
    }

    // 18. Delayed 401/403 HTTP response from an old generation's send() or checkOperation()
    //     arriving AFTER same-instance revoke + re-authentication + new edit (466000):
    //     MUST drop stale auth revocation and preserve new session's edit, IDB, and ownership!
    for (const status of [401, 403] as const) {
      const httpMap = new Map<string, string>();
      const httpStorage = {
        getItem: (k: string) => httpMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          httpMap.set(k, v);
        },
        removeItem: (k: string) => {
          httpMap.delete(k);
        },
      };
      const httpBackend = new MemoryLocalFirstBackend();
      let releaseStaleHttp!: () => void;
      let notifyStaleHttpEntered!: () => void;
      const staleHttpEntered = new Promise<void>((resolve) => {
        notifyStaleHttpEntered = resolve;
      });
      let fetchCalls = 0;
      let revokedCallbacks = 0;
      const fakeFetch = (async () => {
        fetchCalls += 1;
        if (fetchCalls === 1) {
          notifyStaleHttpEntered();
          await new Promise<void>((resolve) => {
            releaseStaleHttp = resolve;
          });
          return new Response("null", {
            status,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({ ok: true, applied: true, newRevision: 2 }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      }) as unknown as typeof fetch;
      const ctrl = new LocalFirstController({
        backend: httpBackend,
        purgeStorage: httpStorage,
        fetchImpl: fakeFetch,
        onAuthRevoked: () => {
          revokedCallbacks += 1;
        },
      });
      await ctrl.reconcileServerState(1, seed);
      ctrl.applyPayrollEdit(makeSamplePlan("p1", 311000), "text-or-number");
      const staleFlush = ctrl.flushNow();
      await staleHttpEntered;
      // Same instance revokes old session, re-authenticates under new token, and edits 466000!
      expect(await ctrl.revokeAndClearLocal()).toBe(true);
      await ctrl.reconcileServerState(1, seed);
      const newToken = httpMap.get("pfp:local-first:session-token:v1");
      expect(newToken).toBeTruthy();
      ctrl.applyPayrollEdit(makeSamplePlan("p1", 466000), "text-or-number");
      await ctrl.flushNow();
      // Now the stale 401/403 from the old generation arrives -> MUST be ignored!
      releaseStaleHttp();
      await staleFlush;
      expect(revokedCallbacks).toBe(0);
      expect(httpMap.get("pfp:local-first:session-token:v1")).toBe(newToken);
      expect(ctrl.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(466000);
      const survived = await httpBackend.readAll();
      expect(survived?.syncMeta.sessionToken).toBe(newToken);
      expect(
        (survived?.localState.actuals.payroll["p1"] as PayrollPlan | undefined)
          ?.baseMonthlyYen,
      ).toBe(466000);
      ctrl.dispose();
    }

    // 18b. Cross-tab delayed 401/403 on Tab A arriving AFTER Tab B already revoked tok-1,
    //      re-authenticated under tok-2, and saved 477000:
    //      Tab A MUST NOT fire onAuthRevoked (forget(localStorage)) and MUST preserve Tab B's
    //      tok-2, 477000, IDB, and active ownership!
    for (const status of [401, 403] as const) {
      const peerMap = new Map<string, string>();
      const peerStorage = {
        getItem: (k: string) => peerMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          peerMap.set(k, v);
        },
        removeItem: (k: string) => {
          peerMap.delete(k);
        },
      };
      const sharedBackend = new MemoryLocalFirstBackend();
      let releaseTabAHttp!: () => void;
      let notifyTabAHttpEntered!: () => void;
      const tabAHttpEntered = new Promise<void>((resolve) => {
        notifyTabAHttpEntered = resolve;
      });
      let tabARevokedCallbacks = 0;
      const tabAFetch = (async () => {
        notifyTabAHttpEntered();
        await new Promise<void>((resolve) => {
          releaseTabAHttp = resolve;
        });
        return new Response("null", {
          status,
          headers: { "Content-Type": "application/json" },
        });
      }) as unknown as typeof fetch;
      const tabBFetch = (() =>
        Promise.resolve(
          new Response(
            JSON.stringify({ ok: true, applied: true, newRevision: 2 }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          ),
        )) as unknown as typeof fetch;
      const tabA = new LocalFirstController({
        backend: sharedBackend,
        purgeStorage: peerStorage,
        fetchImpl: tabAFetch,
        onAuthRevoked: () => {
          tabARevokedCallbacks += 1;
        },
      });
      const tabB = new LocalFirstController({
        backend: sharedBackend,
        purgeStorage: peerStorage,
        fetchImpl: tabBFetch,
      });
      await tabA.reconcileServerState(1, seed);
      await tabB.reconcileServerState(1, seed);
      tabA.applyPayrollEdit(makeSamplePlan("p1", 311000), "text-or-number");
      const tabAFlush = tabA.flushNow();
      await tabAHttpEntered;
      // Tab B revokes tok-1, re-authenticates under tok-2, and edits 477000!
      expect(await tabB.revokeAndClearLocal()).toBe(true);
      await tabB.reconcileServerState(1, seed);
      const tok2 = peerMap.get("pfp:local-first:session-token:v1");
      expect(tok2).toBeTruthy();
      tabB.applyPayrollEdit(makeSamplePlan("p1", 477000), "text-or-number");
      await tabB.flushNow();
      // Tab A receives delayed 401/403 from old tok-1 BEFORE processing storage invalidation!
      releaseTabAHttp();
      await tabAFlush;
      // Tab A MUST NOT broadcast onAuthRevoked (forget(localStorage)) against Tab B!
      expect(tabARevokedCallbacks).toBe(0);
      expect(tabA.currentState()).toBeNull();
      // Tab B's tok-2, 477000, IDB, and ability to keep editing/saving MUST remain intact!
      expect(peerMap.get("pfp:local-first:session-token:v1")).toBe(tok2);
      expect(tabB.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(477000);
      const survived = await sharedBackend.readAll();
      expect(survived?.syncMeta.sessionToken).toBe(tok2);
      expect(
        (survived?.localState.actuals.payroll["p1"] as PayrollPlan | undefined)
          ?.baseMonthlyYen,
      ).toBe(477000);
      tabB.applyPayrollEdit(makeSamplePlan("p1", 488000), "text-or-number");
      await tabB.flushNow();
      expect(
        (
          (await sharedBackend.readAll())?.localState.actuals.payroll["p1"] as
            PayrollPlan | undefined
        )?.baseMonthlyYen,
      ).toBe(488000);
      tabA.dispose();
      tabB.dispose();
    }

    // 18c. The same race on Tab A's canonical GET /api/state (background refresh):
    //      a delayed 401/403 MUST NOT revoke the session Tab B established meanwhile.
    vi.stubGlobal("navigator", {
      locks: {
        // Both overloads: (name, run) and (name, options, run).
        request: async (...args: unknown[]) => {
          await Promise.resolve();
          const run = args.at(-1) as (lock: object) => unknown;
          return run({});
        },
      },
    });
    try {
      for (const status of [401, 403] as const) {
        const items = new Map<string, string>();
        const shared = {
          getItem: (k: string) => items.get(k) ?? null,
          setItem: (k: string, v: string) => {
            items.set(k, v);
          },
          removeItem: (k: string) => {
            items.delete(k);
          },
        } as unknown as Storage;
        const backend = new MemoryLocalFirstBackend();
        const tabB = new LocalFirstController({
          backend,
          purgeStorage: shared,
          transport: makeFakeTransport(),
        });
        await tabB.reconcileServerState(1, seed);
        let release!: (response: Response) => void;
        const held = new Promise<Response>((resolve) => {
          release = resolve;
        });
        vi.stubGlobal("fetch", () => held);
        const refresh = exchange(shared).catch((e: unknown) => e);
        await Promise.all([forget(shared), tabB.revokeAndClearLocal()]);
        await tabB.reconcileServerState(1, seed);
        const generation = items.get(invalidation);
        const token = items.get("pfp:local-first:session-token:v1");
        expect(generation).toBeTruthy();
        expect(token).toBeTruthy();
        tabB.applyPayrollEdit(makeSamplePlan("p1", 477000), "text-or-number");
        await tabB.flushNow();
        release(new Response("null", { status }));
        expect(await refresh).toBeInstanceOf(SessionChanged);
        // No new generation means no storage event that would revoke Tab B.
        expect(items.get(invalidation)).toBe(generation);
        expect(items.get("pfp:local-first:session-token:v1")).toBe(token);
        for (const yen of [477000, 488000]) {
          if (yen === 488000) {
            tabB.applyPayrollEdit(makeSamplePlan("p1", yen), "text-or-number");
            await tabB.flushNow();
          }
          expect(tabB.currentState()?.payrollPlans[0]?.baseMonthlyYen).toBe(
            yen,
          );
          const stored = await backend.readAll();
          expect(stored?.syncMeta.sessionToken).toBe(token);
          expect(
            (stored?.localState.actuals.payroll["p1"] as PayrollPlan)
              .baseMonthlyYen,
          ).toBe(yen);
        }
        tabB.dispose();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// TASK-182: reloading the stored copy re-evaluates the conflicts already in it.
describe("stored conflicts re-evaluated on reload (TASK-182)", () => {
  const PATH = "actuals.payroll.p1.baseMonthlyYen";
  const opened: LocalFirstController[] = [];
  afterEach(() => {
    for (const tab of opened.splice(0)) tab.dispose();
  });

  const at = (yen: number, allowance = 20000) => ({
    ...syntheticHistory(),
    payrollPlans: [
      { ...makeSamplePlan("p1", yen), taxableAllowanceMonthlyYen: allowance },
    ],
  });

  // Tabs A and B share one store; tab notices are off so each test orders reads.
  // Tab A leaves the server conflict 35万 vs 40万 stored. B's last stored value
  // is `bStored`, and B has not read A's conflict yet.
  async function twoTabs(bStored: 300000 | 350000 | 400000) {
    const backend = new MemoryLocalFirstBackend();
    let online = false;
    let revision = 2;
    const transport = makeFakeTransport({
      send: () =>
        Promise.resolve(
          online
            ? { kind: "confirmed", newRevision: (revision += 1) }
            : { kind: "failed", offline: true, message: "offline" },
        ),
    });
    const open = () => {
      const tab = new LocalFirstController({
        backend,
        transport,
        channel: {
          postMessage: () => undefined,
          subscribe: () => () => undefined,
          close: () => undefined,
        },
      });
      opened.push(tab);
      return tab;
    };
    const a = open();
    const b = open();
    await a.reconcileServerState(1, at(300000));
    await b.reconcileServerState(1, at(300000));
    a.applyPayrollEdit(makeSamplePlan("p1", 350000));
    await a.flushNow();
    if (bStored === 350000) await b.reloadFromLocalStore();
    await a.reconcileServerState(2, at(400000));
    if (bStored === 400000) {
      // B saw the server value itself, and A's unresolved copy came after it.
      const copyOfA = await backend.readAll();
      if (!copyOfA) throw new Error("nothing stored");
      await backend.clear({ mode: "all" });
      await b.reconcileServerState(2, at(400000));
      await backend.writeAtomic(copyOfA);
    }
    const sentBefore = transport.sentOps.length;
    return {
      backend,
      a,
      b,
      open,
      goOnline: () => {
        online = true;
      },
      sent: () => transport.sentOps.length - sentBefore,
      lastSent: () => JSON.stringify(transport.sentOps.at(-1)),
    };
  }

  const listed = (tab: LocalFirstController) =>
    tab.pendingConflicts()?.conflicts ?? [];
  const only = (tab: LocalFirstController): ConflictItem => {
    const [item, ...rest] = listed(tab);
    if (!item || rest.length > 0) throw new Error("expected one conflict");
    return item;
  };
  const amounts = (tab: LocalFirstController) => {
    const item = only(tab);
    return [item.path, item.source ?? "server", item.local, item.remote];
  };
  const stored = async (backend: MemoryLocalFirstBackend) =>
    (await backend.readAll())?.syncMeta.pendingConflicts;

  async function expectKept(t: Awaited<ReturnType<typeof twoTabs>>) {
    expect(await stored(t.backend)).toEqual(listed(t.b));
    const restarted = t.open();
    await restarted.hydrateFromLocal();
    expect(listed(restarted)).toEqual(listed(t.b));
    t.goOnline();
    await t.b.flushNow();
    await restarted.flushNow();
    expect(t.sent()).toBe(0);
  }

  it("A: B stored 35万 and edits 36万 -> the server conflict becomes 36万 vs 40万", async () => {
    const t = await twoTabs(350000);
    expect(await stored(t.backend)).toEqual([
      expect.objectContaining({ local: 350000, remote: 400000 }),
    ]);
    t.b.applyPayrollEdit(makeSamplePlan("p1", 360000));
    await t.b.reloadFromLocalStore();
    expect(amounts(t.b)).toEqual([PATH, "server", 360000, 400000]);
    expect(t.b.pendingConflicts()?.remoteDocument).toEqual(
      t.b.snapshot().committedBase,
    );
    await expectKept(t);
    await t.b.resolveConflict(only(t.b), "local");
    await t.b.flushNow();
    expect(t.sent()).toBe(1);
    expect(t.lastSent()).toContain("360000");
  });

  it.each([
    ["local", 360000, "local"],
    ["local", 360000, "remote"],
    ["remote", 350000, "local"],
    ["remote", 350000, "remote"],
  ] as const)(
    "B: B stored 30万 -> peer choice %s keeps %i against 40万 (then %s)",
    async (peerChoice, chosen, serverChoice) => {
      const t = await twoTabs(300000);
      t.b.applyPayrollEdit(makeSamplePlan("p1", 360000));
      await t.b.reloadFromLocalStore();
      expect(amounts(t.b)).toEqual([PATH, "peer-tab", 360000, 350000]);
      await expectKept(t);

      expect(await t.b.resolveConflict(only(t.b), peerChoice)).toBe(true);
      expect(amounts(t.b)).toEqual([PATH, "server", chosen, 400000]);
      await expectKept(t);

      expect(await t.b.resolveConflict(only(t.b), serverChoice)).toBe(true);
      await t.b.flushNow();
      expect(listed(t.b)).toEqual([]);
      expect(t.sent()).toBe(serverChoice === "local" ? 1 : 0);
      if (serverChoice === "local") {
        expect(t.lastSent()).toContain(String(chosen));
      }
    },
  );

  it.each(["local", "remote"] as const)(
    "still leads back to the server value when the peer base already equals it (%s)",
    async (choice) => {
      const t = await twoTabs(400000);
      t.b.applyPayrollEdit(makeSamplePlan("p1", 360000));
      await t.b.reloadFromLocalStore();
      expect(amounts(t.b)).toEqual([PATH, "peer-tab", 360000, 350000]);
      expect(only(t.b).base).toBe(400000);
      await expectKept(t);
      await t.b.resolveConflict(only(t.b), choice);
      const chosen = choice === "local" ? 360000 : 350000;
      expect(amounts(t.b)).toEqual([PATH, "server", chosen, 400000]);
      expect(t.sent()).toBe(0);
    },
  );

  // The server moves after the peer candidate was made. 30万 is both the older
  // base of the server candidate (40万 case) and B's own base (30万 case).
  it.each([
    [400000, "local", 360000],
    [400000, "remote", 350000],
    [300000, "local", 360000],
    [300000, "remote", 350000],
  ] as const)(
    "asks again when the server moved to 30万 (B stored %i, peer choice %s)",
    async (bStored, choice, chosen) => {
      const t = await twoTabs(bStored);
      t.b.applyPayrollEdit(makeSamplePlan("p1", 360000));
      await t.b.reloadFromLocalStore();
      await t.b.reconcileServerState(3, at(300000));
      expect(amounts(t.b)).toEqual([PATH, "peer-tab", 360000, 350000]);
      expect(only(t.b).base).toBe(bStored);
      t.goOnline();
      await t.b.resolveConflict(only(t.b), choice);
      await t.b.flushNow();
      expect(t.sent()).toBe(0);
      expect(amounts(t.b)).toEqual([PATH, "server", chosen, 300000]);
    },
  );

  it("clears the conflict only when both values became the same", async () => {
    const t = await twoTabs(350000);
    t.b.applyPayrollEdit(makeSamplePlan("p1", 400000));
    await t.b.reloadFromLocalStore();
    expect(t.b.pendingConflicts()).toBeNull();
    expect(await stored(t.backend)).toEqual([]);
    t.goOnline();
    await t.b.flushNow();
    expect(t.sent()).toBe(0);
  });

  it("adopts the stored peer candidate unchanged when nothing is unsaved", async () => {
    const t = await twoTabs(300000);
    t.b.applyPayrollEdit(makeSamplePlan("p1", 360000));
    await t.b.reloadFromLocalStore();
    const kept = structuredClone(listed(t.b));
    await t.a.reloadFromLocalStore();
    expect(listed(t.a)).toEqual(kept);
    expect(await stored(t.backend)).toEqual(kept);
    // With an unsaved edit of another item it stays as it is, too.
    const again = t.open();
    await again.hydrateFromLocal();
    again.applyStateEdit(at(360000, 25000));
    await again.reloadFromLocalStore();
    expect(listed(again)).toEqual(kept);
    expect(t.sent()).toBe(0);
  });

  it("does not let an older copy's server conflict replace this tab's peer candidate", async () => {
    const t = await twoTabs(300000);
    t.b.applyPayrollEdit(makeSamplePlan("p1", 360000));
    await t.b.reloadFromLocalStore();
    const kept = structuredClone(listed(t.b));
    const copy = await t.backend.readAll();
    if (!copy) throw new Error("nothing stored");
    copy.syncMeta.serverRevision = 1;
    copy.syncMeta.pendingConflicts = [
      {
        layer: "actuals",
        path: PATH,
        base: 300000,
        local: 350000,
        remote: 400000,
      },
    ];
    await t.backend.writeAtomic(copy);
    await t.b.reloadFromLocalStore();
    expect(listed(t.b)).toEqual(kept);
    expect(t.sent()).toBe(0);
  });

  it("keeps other candidates when one of them is re-evaluated or resolved", async () => {
    const t = await twoTabs(350000);
    t.b.applyStateEdit(at(360000, 25000));
    await t.a.reconcileServerState(3, at(400000, 26000));
    await t.b.reloadFromLocalStore();
    expect(listed(t.b).map((c) => c.path)).toContain(PATH);
    const before = listed(t.b).length;
    expect(before).toBe(2);
    const first = listed(t.b)[0];
    if (!first) throw new Error("expected a conflict");
    await t.b.resolveConflict(first, "local");
    expect(listed(t.b)).toHaveLength(before - 1);
  });

  describe("a selection made on an outdated screen", () => {
    async function expectRefused(
      t: Awaited<ReturnType<typeof twoTabs>>,
      old: ConflictItem,
    ) {
      const before = t.b.snapshot();
      t.goOnline();
      for (const choice of ["local", "remote"] as const) {
        expect(await t.b.resolveConflict(old, choice)).toBe(false);
      }
      await t.b.flushNow();
      expect(t.sent()).toBe(0);
      expect(t.b.snapshot().localState).toEqual(before.localState);
      expect(t.b.snapshot().syncMeta.queuedDiffs).toEqual(
        before.syncMeta.queuedDiffs,
      );
      expect(listed(t.b)).toEqual(before.syncMeta.pendingConflicts);
      expect(await t.b.resolveConflict(only(t.b), "local")).toBe(true);
    }

    // B first shows the stored 35万 vs 40万, then re-evaluates it.
    async function shownThen(change: Partial<ConflictItem>) {
      const t = await twoTabs(350000);
      await t.b.reloadFromLocalStore();
      const old = only(t.b);
      const copy = await t.backend.readAll();
      if (!copy) throw new Error("nothing stored");
      copy.syncMeta.pendingConflicts = [{ ...old, ...change }];
      await t.backend.writeAtomic(copy);
      await t.b.reloadFromLocalStore();
      return { t, old };
    }

    it("refuses the same amounts with another base", async () => {
      const { t, old } = await shownThen({ base: 310000 });
      await expectRefused(t, old);
    });

    it("refuses the same amounts with another origin", async () => {
      const { t, old } = await shownThen({ source: "peer-tab" });
      await expectRefused(t, old);
    });

    it("refuses the choice once a server conflict is held beside it", async () => {
      const { t } = await shownThen({ source: "peer-tab" });
      const old = only(t.b);
      const copy = await t.backend.readAll();
      if (!copy) throw new Error("nothing stored");
      copy.syncMeta.pendingConflicts = [
        { ...old, heldServer: { base: 300000 } },
      ];
      await t.backend.writeAtomic(copy);
      await t.b.reloadFromLocalStore();
      await expectRefused(t, old);
    });

    it("refuses the same candidate from an earlier server generation", async () => {
      const t = await twoTabs(350000);
      await t.b.reloadFromLocalStore();
      const old = only(t.b);
      await t.b.reconcileServerState(3, at(400000));
      expect(only(t.b)).toEqual(old);
      await expectRefused(t, old);
    });

    it("refuses the amounts shown before an unsaved edit was re-evaluated", async () => {
      const t = await twoTabs(350000);
      await t.b.reloadFromLocalStore();
      const old = only(t.b);
      // An edit made before the conflict appeared reaches the document late.
      t.b.applyStateEdit(at(360000));
      await t.b.reloadFromLocalStore();
      expect(amounts(t.b)).toEqual([PATH, "server", 360000, 400000]);
      await expectRefused(t, old);
    });

    it("still accepts a candidate that a reload left as it was", async () => {
      const t = await twoTabs(350000);
      await t.b.reloadFromLocalStore();
      const old = only(t.b);
      await t.b.reloadFromLocalStore();
      expect(await t.b.resolveConflict(old, "remote")).toBe(true);
    });
  });
});
it("202 publishes 50 to 100 before ACK, persists the diff, reloads and refuses stale or invalid edits", async () => {
  const backend = new MemoryLocalFirstBackend();
  const transport = makeFakeTransport();
  const controller = new LocalFirstController({ backend, transport });
  const base = syntheticHistory();
  const next = structuredClone(base);
  base.budget.burdenRatioBps = 5000;
  next.budget.burdenRatioBps = 10000;
  next.budget.burdenRatioAdopted = true;
  await controller.reconcileServerState(1, base);
  try {
    expect(controller.applyEditorChange(base, next)).toBe(true);
    expect(controller.currentState()?.budget.burdenRatioBps).toBe(10000);
    expect(transport.sentOps).toHaveLength(0);
    expect(controller.applyEditorChange(base, base)).toBe(false);
    const invalid = structuredClone(next);
    invalid.budget.burdenRatioBps = 10001;
    expect(controller.applyEditorChange(next, invalid)).toBe(false);
    await controller.flushNow();
    expect(transport.sentOps).toHaveLength(1);
    expect(transport.sentOps[0]).toMatchObject({
      baseRevision: 1,
      diffs: [
        {
          domain: "budget",
          path: "assumptions.budget.burdenRatio",
          value: { burdenRatioBps: 10000, burdenRatioAdopted: true },
        },
      ],
    });
    const reloaded = new LocalFirstController({ backend, transport });
    try {
      expect(
        (await reloaded.hydrateFromLocal())?.localState.assumptions.budget,
      ).toEqual({
        burdenRatio: { burdenRatioBps: 10000, burdenRatioAdopted: true },
      });
    } finally {
      reloaded.dispose();
    }
  } finally {
    controller.dispose();
  }
});
