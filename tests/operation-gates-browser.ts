/**
 * Page side of tools/test-operation-gates-web.mjs: one controller per tab on the
 * real IndexedDB, BroadcastChannel, Web Locks and localStorage. Synthetic data.
 */
import { LocalFirstController } from "../src/app/web/local-first/controller";
import {
  createIndexedDbBackend,
  LOCAL_FIRST_DB_NAME,
  LOCAL_FIRST_STORE_NAME,
  type GateDecision,
  type LocalFirstIdbBackend,
} from "../src/app/web/local-first/idb-store";
import {
  createBrowserChannelAdapter,
  createBrowserLockAdapter,
  SENDER_LOCK_NAME,
  type LockAdapter,
} from "../src/app/web/local-first/tab-coordinator";
import type { PayrollPlan } from "../src/domain/payroll";
import { syntheticHistory } from "./fixtures/migration";

function plan(baseMonthlyYen: number): PayrollPlan {
  return {
    id: "p1",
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

let controller: LocalFirstController;
let armed: (() => Promise<void>) | undefined;
let release: (() => void) | undefined;
let blocked = false;
let skipped = 0;
const running: Promise<unknown>[] = [];

/** Stops this tab for good once its operation is stored, sender lock in hand. */
let holdBeforeSend = false;
/** One clock for every tab and the test server. */
const lockLog: {
  kind: "asked" | "denied" | "acquired" | "released";
  at: number;
}[] = [];
const clock = () => performance.timeOrigin + performance.now();
/** The next step of this tab stops with the sender lock in hand. */
let holdGrant = false;
const barrier = () =>
  new Promise<void>((resolve) => {
    blocked = true;
    release = resolve;
  });

/** What the controller has booked, by the method that booked it. */
type Origin = "flush" | "sender" | "backoff";
const timerLog: {
  kind: "booked" | "cancelled" | "fired";
  origin: Origin;
  /** For a step whose outbox was replaced (TASK-197). */
  replaced: boolean;
  delayMs: number;
  at: number;
}[] = [];
const live = new Map<number, (typeof timerLog)[number]>();
const setTimer = window.setTimeout.bind(window);
const clearTimer = window.clearTimeout.bind(window);
window.setTimeout = ((run: () => void, delayMs = 0) => {
  const stack = new Error().stack ?? "";
  const by =
    /#(scheduleServerFlush|scheduleSenderRetry|bookReplacedStep|runOutboxStep)\b/.exec(
      // Only the frame that called: a step may run below another one.
      stack.split("\n").find((line) => line.includes("#")) ?? "",
    )?.[1];
  if (!by) return setTimer(run, delayMs);
  const origin: Origin =
    by === "scheduleServerFlush"
      ? "flush"
      : by === "runOutboxStep"
        ? "backoff"
        : "sender";
  const replaced = stack.includes("#bookReplacedStep");
  const entry = { origin, replaced, delayMs };
  const id = setTimer(() => {
    live.delete(id);
    timerLog.push({ ...entry, kind: "fired", at: clock() });
    run();
  }, delayMs);
  const booked = { ...entry, kind: "booked" as const, at: clock() };
  timerLog.push(booked);
  live.set(id, booked);
  return id;
}) as typeof window.setTimeout;
window.clearTimeout = (id) => {
  const entry = live.get(id as number);
  if (entry) timerLog.push({ ...entry, kind: "cancelled", at: clock() });
  live.delete(id as number);
  clearTimer(id);
};

/** `denialDelayMs`: a refusal reaches the controller only this much later. */
function loggedLocks(inner: LockAdapter, denialDelayMs = 0): LockAdapter {
  return {
    async tryExclusive(name, task) {
      lockLog.push({ kind: "asked", at: clock() });
      const result = await inner.tryExclusive(name, async () => {
        lockLog.push({ kind: "acquired", at: clock() });
        if (holdGrant) {
          holdGrant = false;
          await barrier();
        }
        return task();
      });
      if (result.acquired) lockLog.push({ kind: "released", at: clock() });
      else {
        if (denialDelayMs)
          await new Promise((resolve) => setTimeout(resolve, denialDelayMs));
        lockLog.push({ kind: "denied", at: clock() });
      }
      return result;
    },
  };
}

/** Every storage call passes here, so a test can stop the next one. */
/** How many transactions that record the end of a POST still fail. */
let failingRecords = 0;
const failRecord = () => {
  if (failingRecords === 0) return;
  failingRecords -= 1;
  throw new Error("record failed");
};

/** The browser dies at the next POST, before its transaction is complete. */
let crashAtPost = false;
let crashed = false;
let posted = 0;
const browserFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  if (init?.method === "POST") posted += 1;
  return browserFetch(input, init);
};

function gated(inner: LocalFirstIdbBackend): LocalFirstIdbBackend {
  return new Proxy(inner, {
    get(target, name) {
      const member = Reflect.get(target, name) as unknown;
      if (typeof member !== "function") return member;
      return async (...args: unknown[]) => {
        // Nothing of a dead browser reaches the storage any more.
        if (crashed) return new Promise(() => undefined);
        if (armed && skipped > 0) skipped -= 1;
        else {
          const hold = armed;
          armed = undefined;
          await hold?.();
        }
        if (name === "recordRejected") failRecord();
        if (
          holdBeforeSend &&
          name === "compareAndSet" &&
          (await inner.readAll())?.syncMeta.inFlight
        ) {
          holdBeforeSend = false;
          await new Promise<void>((resolve) => {
            blocked = true;
            release = resolve;
          });
        }
        if (name === "compareAndSet") {
          const decide = args[0] as GateDecision;
          return inner.compareAndSet((...records) => {
            const before = posted;
            const decision = decide(...records);
            if (crashAtPost && posted > before) {
              crashed = true;
              throw new Error("the browser died");
            }
            if (
              typeof decision === "object" &&
              Object.values(decision.rights ?? {}).some(
                ({ state }) => state === "unresolved",
              )
            )
              failRecord();
            return decision;
          });
        }
        return Reflect.apply(member, target, args) as unknown;
      };
    },
  });
}

/** Rewrites one stored record around every gate, like a test fault. */
async function patchRecord(
  key: string,
  change: (value: Record<string, unknown>) => unknown,
): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(LOCAL_FIRST_DB_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("open failed"));
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(LOCAL_FIRST_STORE_NAME, "readwrite");
    const store = tx.objectStore(LOCAL_FIRST_STORE_NAME);
    const request = store.get(key);
    request.onsuccess = () => {
      store.put(change(request.result as Record<string, unknown>), key);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(new Error("patch failed"));
  });
  db.close();
}

async function readRecord(key: string): Promise<unknown> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(LOCAL_FIRST_DB_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("open failed"));
  });
  try {
    return await new Promise((resolve, reject) => {
      const request = db
        .transaction(LOCAL_FIRST_STORE_NAME, "readonly")
        .objectStore(LOCAL_FIRST_STORE_NAME)
        .get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error("read failed"));
    });
  } finally {
    db.close();
  }
}

const reader = () => createIndexedDbBackend(indexedDB);

const api = {
  /** `deaf`: notices of other tabs have not arrived yet. */
  /** `idle`: loads the stored copy only, as before the first server read. */
  async open(
    options: {
      deaf?: boolean;
      unlocked?: boolean;
      idle?: boolean;
      denialDelayMs?: number;
    } = {},
  ) {
    const channel = createBrowserChannelAdapter();
    controller = new LocalFirstController({
      backend: gated(createIndexedDbBackend(indexedDB)),
      channel: options.deaf
        ? { ...channel, subscribe: () => () => {} }
        : channel,
      locks: options.unlocked
        ? {
            tryExclusive: async (_name, task) => ({
              acquired: true,
              value: await task(),
            }),
          }
        : loggedLocks(
            createBrowserLockAdapter(navigator.locks),
            options.denialDelayMs,
          ),
    });
    await controller.hydrateFromLocal();
    if (!options.idle) await api.reconcile(1, 250000);
  },
  async reconcile(revision: number, yen: number) {
    await controller.reconcileServerState(revision, {
      ...syntheticHistory(),
      payrollPlans: [plan(yen)],
    });
  },
  /** The confirmed version with a second plan, which no tab here edits. */
  async read(revision: number, yen: number, otherYen: number) {
    await controller.reconcileServerState(revision, {
      ...syntheticHistory(),
      payrollPlans: [
        plan(yen),
        { ...plan(otherYen), id: "p2", targetYear: 2025 },
      ],
    });
  },
  /** An edit and a request to send it at once, as when a field is left. */
  editAndSend(yen: number) {
    api.edit(yen);
    api.start("flushNow");
  },
  edit(yen: number) {
    controller.applyPayrollEdit(plan(yen), "blur-or-leave");
  },
  /** Starts a call without waiting: it may stop at a barrier. */
  start(name: "flushNow" | "resumeOperationCheck" | "reloadFromLocalStore") {
    running.push(controller[name]());
  },
  async settle() {
    await Promise.all(running.splice(0));
  },
  resumeOperationCheck: () => controller.resumeOperationCheck(),
  flushNow: () => controller.flushNow(),
  reloadFromLocalStore: () => controller.reloadFromLocalStore(),
  /** Stops the storage call that follows after `skip` others. */
  arm(skip = 0) {
    blocked = false;
    skipped = skip;
    armed = () =>
      new Promise<void>((resolve) => {
        blocked = true;
        release = resolve;
      });
  },
  blocked: () => blocked,
  /** Stops the next step between the grant of the lock and its start. */
  holdGrant() {
    blocked = false;
    holdGrant = true;
  },
  /**
   * Stops the next step after the read of the gate, with no transaction open
   * and the queue of storage calls free. Needs the bundle with that hook.
   */
  holdAfterGate() {
    blocked = false;
    const target = window as unknown as { afterGate?: () => Promise<void> };
    target.afterGate = () => {
      delete target.afterGate;
      return barrier();
    };
  },
  timerLog: () => timerLog,
  /** Bookings that are still open. */
  bookings: () => [...live.values()],
  conflicts: () => controller.pendingConflicts()?.conflicts.length ?? 0,
  holdBeforeSend() {
    holdBeforeSend = true;
  },
  lockLog: () => lockLog,
  dispose() {
    controller.dispose();
  },
  /** The page that holds the sender lock now. */
  async lockHolder() {
    const { held } = await navigator.locks.query();
    return held?.find(({ name }) => name === SENDER_LOCK_NAME)?.clientId;
  },
  /** When this page first saw that `clientId` no longer holds the lock. */
  async releasedBy(clientId: string) {
    while ((await api.lockHolder()) === clientId)
      await new Promise((resolve) => setTimeout(resolve, 5));
    return clock();
  },
  /** Whether any tab holds the sender lock now. */
  async lockHeld() {
    const { held } = await navigator.locks.query();
    return held?.some(({ name }) => name === SENDER_LOCK_NAME) ?? false;
  },
  /** Holds the sender lock without a controller until the page is closed. */
  takeLock: () =>
    new Promise<void>((resolve) => {
      void navigator.locks.request(SENDER_LOCK_NAME, () => {
        resolve();
        return new Promise(() => undefined);
      });
    }),
  release() {
    release?.();
  },
  halted: () => controller.isOperationCheckHalted(),
  shown: () => controller.currentState()?.payrollPlans[0]?.baseMonthlyYen,
  /** The server copy is still to be read again, so the screen keeps asking. */
  refreshing: () => controller.needsCanonicalRefresh(),
  async stored() {
    return JSON.parse(JSON.stringify(await reader().readAll())) as unknown;
  },
  /** Edits behind an unresolved operation, and operations refused for good. */
  async pending() {
    const stored = await reader().readPending?.();
    return JSON.parse(
      JSON.stringify({ series: stored?.series, rejected: stored?.rejected }),
    ) as unknown;
  },
  pendingStatus: () => controller.pendingEditStatus(),
  crashAtPost() {
    crashAtPost = true;
  },
  crashed: () => crashed,
  failRecords(count: number) {
    failingRecords = count;
  },
  /** The stored send rights, by operation id. */
  rights: () => readRecord("sendRights"),
  /** Turns the database into the one that the version before left behind. */
  async asOlderVersion() {
    const names = ["localState", "committedBase", "syncMeta", "gate"];
    const records = await Promise.all(names.map(readRecord));
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(LOCAL_FIRST_DB_NAME);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(new Error("delete failed"));
    });
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(LOCAL_FIRST_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(LOCAL_FIRST_STORE_NAME);
        for (const [index, name] of names.entries())
          store.put(records[index], name);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error("open failed"));
    });
    db.close();
  },
  async changeSession(token: string) {
    await patchRecord("syncMeta", (meta) => ({
      ...meta,
      sessionToken: token,
    }));
    localStorage.setItem("pfp:local-first:session-token:v1", token);
  },
  /** Leaves an open operation on an older version, as a slow tab stored it. */
  async storeOlderCopy(operationId: string) {
    await patchRecord("syncMeta", (meta) => ({
      ...meta,
      serverRevision: 1,
      queuedDiffs: [],
      inFlight: {
        operationId,
        baseRevision: 1,
        diffs: [
          {
            domain: "payroll",
            layer: "actuals",
            path: "actuals.payroll.p1",
            op: "set",
            value: plan(300000),
          },
        ],
        createdAt: "2026-12-22T00:00:00.000Z",
        status: "in-flight",
      },
    }));
  },
  async changeOperationId(operationId: string) {
    await patchRecord("syncMeta", (meta) => ({
      ...meta,
      inFlight: { ...(meta.inFlight as object), operationId },
    }));
  },
};

export type GatesApi = typeof api;
(window as unknown as { gates: GatesApi }).gates = api;
