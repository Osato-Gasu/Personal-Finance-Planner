import type { OutboxOperation as TestOperation } from "../src/app/web/local-first/types";
function testDiffs(op: TestOperation) {
  if (op.kind === "full") throw new Error("expected diff operation");
  return op.diffs;
}
/**
 * Page side of tools/test-tab-edits-web.mjs: one controller per tab on the real
 * IndexedDB, BroadcastChannel, Web Locks and localStorage. Synthetic data only.
 */
import {
  appStateToLocalFirstDocument,
  LocalFirstController,
} from "../src/app/web/local-first/controller";
import {
  createIndexedDbBackend,
  LOCAL_FIRST_DB_NAME,
  LOCAL_FIRST_STORE_NAME,
  type LocalFirstIdbBackend,
} from "../src/app/web/local-first/idb-store";
import {
  createBrowserChannelAdapter,
  createBrowserLockAdapter,
} from "../src/app/web/local-first/tab-coordinator";
import type {
  ConflictItem,
  OutboxOperation,
} from "../src/app/web/local-first/types";
import type { PayrollPlan } from "../src/domain/payroll";
import type { AppState } from "../src/domain/state";
import { applyDomainDiffsToAppState } from "../src/sync/diff-api";
import { syntheticHistory } from "./fixtures/migration";

const plan: PayrollPlan = {
  id: "p1",
  memberId: "member-self",
  targetYear: 2026,
  active: true,
  baseMonthlyYen: 100000,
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

function initialState(): AppState {
  const state = { ...syntheticHistory(), payrollPlans: [plan] };
  const item = (id: string) => ({
    id,
    categoryId: "category-1",
    purpose: "合成",
    kind: "living-expense" as const,
    scope: "shared" as const,
    amountYen: 80000,
    cycleValue: 1,
    cycleUnit: "month" as const,
    occurrencesPerCycle: 1,
    shareMode: "inherit" as const,
    source: { type: "manual" as const },
    memo: "旧メモ",
    active: true,
  });
  state.budget = {
    ...state.budget,
    categories: [
      ...state.budget.categories,
      {
        id: "category-1",
        name: "合成の費目",
        description: "",
        shareMode: "inherit",
        sortOrder: 0,
        active: true,
      },
    ],
    items: [item("row-1"), item("row-2")],
  };
  return state;
}

let controller: LocalFirstController;
let armed: (() => Promise<void>) | undefined;
let release: (() => void) | undefined;
let blocked = false;
const running: Promise<unknown>[] = [];
/** Holds that were reported, with the button of the last one. */
const holds: (string | null)[] = [];
let proceed: (() => void) | undefined;
let opening: Promise<void> | undefined;

/** Every write of the whole version passes here, so a test can stop the next. */
function gated(inner: LocalFirstIdbBackend): LocalFirstIdbBackend {
  return new Proxy(inner, {
    get(target, name) {
      const member = Reflect.get(target, name) as unknown;
      if (typeof member !== "function") return member;
      return async (...args: unknown[]) => {
        if (name === "writeAtomic") {
          const hold = armed;
          armed = undefined;
          await hold?.();
        }
        return Reflect.apply(member, target, args) as unknown;
      };
    },
  });
}

const plain = (value: unknown): unknown =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));

function changed(change: (state: AppState) => void): AppState {
  const next = structuredClone(controller.currentState());
  if (!next) throw new Error("no state");
  change(next);
  return next;
}

function openRaw(version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LOCAL_FIRST_DB_NAME, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("open failed"));
  });
}

interface OpenOptions {
  /** Notices of other tabs have not arrived yet. */
  deaf?: boolean;
  unlocked?: boolean;
}

const api = {
  initialState,
  /** What the server does with an operation; used by a page of its own. */
  commit(state: AppState, op: OutboxOperation): AppState | null {
    const applied = applyDomainDiffsToAppState(state, testDiffs(op), []);
    return applied.ok ? applied.nextState : null;
  },
  document: (state: AppState) => plain(appStateToLocalFirstDocument(state)),

  async open(revision: number, state: AppState, options: OpenOptions = {}) {
    const channel = createBrowserChannelAdapter();
    controller = new LocalFirstController({
      backend: gated(
        createIndexedDbBackend(indexedDB, LOCAL_FIRST_DB_NAME, (hold) => {
          holds.push(hold?.state ?? null);
          proceed = hold?.proceed;
        }),
      ),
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
        : createBrowserLockAdapter(navigator.locks),
    });
    await controller.reconcileServerState(revision, state);
  },
  /** Opening that may have to wait for an earlier version. */
  startOpen(revision: number, state: AppState) {
    opening = api.open(revision, state);
  },
  opened: () => opening,
  hasState: () => controller.currentState() !== null,
  holds: () => holds,
  proceed: () => proceed?.(),

  async reconcile(revision: number, state: AppState) {
    await controller.reconcileServerState(revision, state);
  },
  /** Types into fields of the plan that this tab has at the moment. */
  type(change: Partial<PayrollPlan>) {
    const current = controller
      .currentState()
      ?.payrollPlans.find(({ id }) => id === "p1");
    if (!current) throw new Error("no plan");
    controller.applyPayrollEdit({ ...structuredClone(current), ...change });
  },
  typeRow(id: string, change: Record<string, unknown>) {
    controller.applyStateEdit(
      changed(({ budget }) => {
        const row = budget.items.find((item) => item.id === id);
        if (row) Object.assign(row, change);
      }),
    );
  },
  deletePlan() {
    controller.applyStateEdit(
      changed((state) => {
        state.payrollPlans = [];
      }),
    );
  },

  flushNow: () => controller.flushNow(),
  reload: () => controller.reloadFromLocalStore(),
  /** Starts a call without waiting: it may stop at a barrier. */
  start(name: "flushNow" | "reloadFromLocalStore") {
    running.push(controller[name]());
  },
  startChoice(choice: "local" | "remote") {
    const item = controller.pendingConflicts()?.conflicts[0];
    if (!item) throw new Error("no conflict");
    running.push(controller.resolveConflict(item, choice));
  },
  settle: () => Promise.all(running.splice(0)),
  /** Stops the next write of the whole version. */
  arm() {
    blocked = false;
    armed = () =>
      new Promise<void>((resolve) => {
        blocked = true;
        release = resolve;
      });
  },
  blocked: () => blocked,
  release: () => release?.(),
  /** The next write transaction dies after its first record. */
  abortNextWrite() {
    const original = Reflect.get(IDBObjectStore.prototype, "put") as (
      this: IDBObjectStore,
      ...args: unknown[]
    ) => IDBRequest<IDBValidKey>;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args) {
      IDBObjectStore.prototype.put = original;
      const request = original.apply(this, args);
      const { transaction } = this;
      request.onsuccess = () => transaction.abort();
      return request;
    };
  },

  /** The screen: the value shown and each open choice with all its values. */
  shown: () => plain(controller.currentState()),
  conflicts: () =>
    (controller.pendingConflicts()?.conflicts ?? []).map((item) => {
      const { others } = item as { others?: { value: unknown }[] };
      const values = [
        item.local,
        item.remote,
        ...(others ?? []).map(({ value }) => value),
      ];
      return {
        path: item.path,
        source: item.source,
        base: plain(item.base) ?? null,
        // A deletion is told apart from every stored value.
        values: values.map((value) =>
          value === undefined ? "(deleted)" : plain(value),
        ),
        item: plain(item),
      };
    }),
  /** Chooses the n-th value of the item, as listed on the screen. */
  async choose(path: string, index: number) {
    const item = controller
      .pendingConflicts()
      ?.conflicts.find((conflict) => conflict.path === path);
    if (!item) throw new Error("no conflict at " + path);
    return controller.resolveConflict(
      item,
      index === 0 ? "local" : index === 1 ? "remote" : { other: index - 2 },
    );
  },
  /** Keeps what the screen lists now, to be answered later. */
  remember() {
    remembered = controller.pendingConflicts()?.conflicts[0];
  },
  chooseRemembered(choice: "local" | "remote") {
    if (!remembered) throw new Error("nothing remembered");
    return controller.resolveConflict(remembered, choice);
  },
  hasPending: () => controller.hasPendingEdits(),
  revoke: () => controller.revokeAndClearLocal(),

  async stored() {
    return plain(await createIndexedDbBackend(indexedDB).readAll());
  },

  /** Edits that wait behind an operation of unknown fate, by value (TASK-174). */
  async pending() {
    const stored = await createIndexedDbBackend(indexedDB).readPending?.();
    return (stored?.series ?? []).map(({ edits }) =>
      edits.map(({ fieldPath, newValue }) => [fieldPath, plain(newValue)]),
    );
  },

  /** A page of the first version: it never lets go of the database. */
  async openAsFirstVersion() {
    const names = ["localState", "committedBase", "syncMeta", "gate"];
    const from = await openRaw();
    const store = from
      .transaction(LOCAL_FIRST_STORE_NAME, "readonly")
      .objectStore(LOCAL_FIRST_STORE_NAME);
    const records = await Promise.all(
      names.map(
        (name) =>
          new Promise<unknown>((resolve) => {
            const request = store.get(name);
            request.onsuccess = () => resolve(request.result);
          }),
      ),
    );
    from.close();
    await new Promise<void>((resolve) => {
      indexedDB.deleteDatabase(LOCAL_FIRST_DB_NAME).onsuccess = () => resolve();
    });
    await new Promise<void>((resolve) => {
      const request = indexedDB.open(LOCAL_FIRST_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const created = request.result.createObjectStore(
          LOCAL_FIRST_STORE_NAME,
        );
        for (const [index, name] of names.entries())
          created.put(records[index], name);
      };
      request.onsuccess = () => {
        oldPage = request.result;
        resolve();
      };
    });
  },
  /** The late write of that page. */
  async writeAsFirstVersion(yen: number) {
    const db = oldPage;
    if (!db) throw new Error("no old page");
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(LOCAL_FIRST_STORE_NAME, "readwrite");
      const store = tx.objectStore(LOCAL_FIRST_STORE_NAME);
      const request = store.get("localState");
      request.onsuccess = () => {
        const doc = request.result as {
          actuals: { payroll: Record<string, { baseMonthlyYen: number }> };
        };
        const target = doc.actuals.payroll.p1;
        if (target) target.baseMonthlyYen = yen;
        store.put(doc, "localState");
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(new Error("write failed"));
    });
  },
  /** An old page that opens the database again. */
  async openOld(version: number) {
    try {
      (await openRaw(version)).close();
      return "opened";
    } catch (error) {
      return error instanceof DOMException ? error.name : String(error);
    }
  },
  databaseVersion: async () => {
    const db = await openRaw();
    db.close();
    return db.version;
  },
};
let remembered: ConflictItem | undefined;
let oldPage: IDBDatabase | undefined;

export default api;
(window as unknown as { tabs: typeof api }).tabs = api;
