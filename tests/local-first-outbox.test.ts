import { describe, expect, it } from "vitest";
import {
  SYNC_DEBOUNCE_MS,
  createEmptySyncMeta,
  type OutboxOperation,
} from "../src/app/web/local-first/types";
import {
  classifySyncFailure,
  computeBackoffMs,
  shouldEscalateSyncIssue,
} from "../src/app/web/local-first/error-classifier";
import {
  SingleFlightOutbox,
  type OutboxTransport,
} from "../src/app/web/local-first/outbox";

describe("local-first Single-Flight Outbox & error classification", () => {
  it("exposes policy debounce intervals", () => {
    expect(SYNC_DEBOUNCE_MS.localPersist).toBeLessThanOrEqual(100);
    expect(SYNC_DEBOUNCE_MS.textOrNumberServer).toBeGreaterThanOrEqual(800);
    expect(SYNC_DEBOUNCE_MS.textOrNumberServer).toBeLessThanOrEqual(1000);
    expect(SYNC_DEBOUNCE_MS.discreteListServer).toBeGreaterThanOrEqual(200);
    expect(SYNC_DEBOUNCE_MS.discreteListServer).toBeLessThanOrEqual(300);
    expect(SYNC_DEBOUNCE_MS.blurOrLeaveServer).toBe(0);
  });

  it("skips sending on zero-diff queue", async () => {
    let calls = 0;
    const transport: OutboxTransport = {
      send: () => {
        calls += 1;
        return Promise.resolve({ kind: "confirmed", newRevision: 2 });
      },
      checkOperation: () => Promise.resolve({ found: false }),
    };
    const outbox = new SingleFlightOutbox({
      initialMeta: createEmptySyncMeta(1),
    });
    const res = await outbox.step(transport);
    expect(res.state).toBe("idle");
    expect(calls).toBe(0);
  });

  it("freezes in-flight payload on ambiguous response and reconciles via GET check", async () => {
    const sentOps: OutboxOperation[] = [];
    let foundOnServer = false;
    const transport: OutboxTransport = {
      send: (op) => {
        sentOps.push(op);
        return Promise.resolve({ kind: "ambiguous" });
      },
      checkOperation: (operationId) => {
        expect(operationId).toBe("op-fixed-1");
        return Promise.resolve(
          foundOnServer ? { found: true, newRevision: 2 } : { found: false },
        );
      },
    };
    let nextId = 1;
    const outbox = new SingleFlightOutbox({
      initialMeta: createEmptySyncMeta(1),
      createId: () => `op-fixed-${String(nextId++)}`,
    });

    outbox.enqueue([
      {
        domain: "payroll",
        layer: "actuals",
        path: "actuals.payroll.baseMonthlyYen",
        op: "set",
        value: 350000,
      },
    ]);
    const r1 = await outbox.step(transport);
    expect(r1.state).toBe("retry");
    expect(outbox.meta().inFlight?.status).toBe("ambiguous");

    // Additional edit arriving while ambiguous must coalesce into queuedDiffs, NOT mutate inFlight!
    outbox.enqueue([
      {
        domain: "payroll",
        layer: "actuals",
        path: "actuals.payroll.baseMonthlyYen",
        op: "set",
        value: 390000,
      },
    ]);
    const pending = outbox.meta().inFlight;
    if (!pending || pending.kind === "full")
      throw new Error("expected diff operation");
    expect(pending.diffs[0]?.value).toBe(350000);
    expect(outbox.meta().queuedDiffs[0]?.value).toBe(390000);

    // Server DID commit op-fixed-1 -> checkOperation confirms without resending op-fixed-1
    foundOnServer = true;
    const r2 = await outbox.step(transport);
    expect(r2.state).toBe("confirmed");
    expect(r2.retryAfterMs).toBe(0);
    expect(outbox.meta().serverRevision).toBe(2);
    expect(outbox.meta().inFlight).toBeNull();
    expect(outbox.meta().queuedDiffs[0]?.value).toBe(390000);
    expect(sentOps).toHaveLength(1);
  });

  it("classifies transient vs permanent failures and applies escalation rules", () => {
    expect(classifySyncFailure({ offline: true }).retryable).toBe(true);
    expect(classifySyncFailure({ timeout: true }).retryable).toBe(true);
    expect(classifySyncFailure({ status: 429 }).retryable).toBe(true);
    expect(classifySyncFailure({ status: 503 }).retryable).toBe(true);
    expect(classifySyncFailure({ status: 400 }).retryable).toBe(false);
    expect(classifySyncFailure({ status: 422 }).retryable).toBe(false);
    expect(classifySyncFailure({ status: 401 }).retryable).toBe(false);
    expect(classifySyncFailure({ status: 403 }).retryable).toBe(false);
    expect(
      classifySyncFailure({ status: 401, recoverableAuth: true }).retryable,
    ).toBe(true);

    expect(computeBackoffMs(1)).toBe(2000);
    expect(computeBackoffMs(2)).toBe(4000);
    expect(computeBackoffMs(10)).toBe(30000);

    // Plain offline NEVER escalates
    expect(
      shouldEscalateSyncIssue({
        idbWriteFailed: false,
        lastErrorKind: "transient",
        online: false,
        unsyncedSinceMs: 0,
        nowMs: 10 * 60 * 1000,
        consecutiveFailures: 10,
      }).shouldEscalate,
    ).toBe(false);

    // Immediate escalation on IndexedDB write failure
    expect(
      shouldEscalateSyncIssue({
        idbWriteFailed: true,
        lastErrorKind: null,
        online: true,
        unsyncedSinceMs: null,
        nowMs: 0,
        consecutiveFailures: 0,
      }).reason,
    ).toBe("idb-write-failure");

    // Immediate escalation on permanent error
    expect(
      shouldEscalateSyncIssue({
        idbWriteFailed: false,
        lastErrorKind: "permanent",
        online: true,
        unsyncedSinceMs: null,
        nowMs: 0,
        consecutiveFailures: 1,
      }).reason,
    ).toBe("permanent-error");

    // Online + >= 3 min + >= 3 consecutive failures escalates
    expect(
      shouldEscalateSyncIssue({
        idbWriteFailed: false,
        lastErrorKind: "transient",
        online: true,
        unsyncedSinceMs: 0,
        nowMs: 3 * 60 * 1000,
        consecutiveFailures: 3,
      }).reason,
    ).toBe("prolonged-online-unsynced");
  });

  it("stops retrying permanently on 400/422 errors", async () => {
    const transport: OutboxTransport = {
      send: () =>
        Promise.resolve({
          kind: "failed",
          status: 422,
          message: "validation failed",
        }),
      checkOperation: () => Promise.resolve({ found: false }),
    };
    const outbox = new SingleFlightOutbox({
      initialMeta: createEmptySyncMeta(1),
    });
    outbox.enqueue([
      {
        domain: "payroll",
        layer: "actuals",
        path: "actuals.payroll.baseMonthlyYen",
        op: "set",
        value: -1,
      },
    ]);
    const r1 = await outbox.step(transport);
    expect(r1.state).toBe("stopped");
    expect(r1.retryAfterMs).toBeNull();
    expect(outbox.meta().lastErrorKind).toBe("permanent");

    const r2 = await outbox.step(transport);
    expect(r2.state).toBe("stopped");
  });
});
