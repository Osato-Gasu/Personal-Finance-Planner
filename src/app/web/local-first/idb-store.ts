import {
  createEmptyGate,
  type LocalFirstDocument,
  type LocalFirstSnapshot,
  type OperationGate,
  type SyncMeta,
} from "./types";

export const LOCAL_FIRST_DB_NAME = "pfp-local-first-v1";
export const LOCAL_FIRST_DB_VERSION = 1;
export const LOCAL_FIRST_STORE_NAME = "state";

export const SNAPSHOT_KEYS = {
  localState: "localState",
  committedBase: "committedBase",
  syncMeta: "syncMeta",
  gate: "operationGate",
} as const;

export type ClearMode =
  | { mode: "all" }
  | { mode: "token"; token: string }
  | { mode: "legacy-without-token" };

export type ClearResult = "cleared" | "skipped-mismatch" | "failed";

export type WriteResult = "written" | "skipped-mismatch" | "stale";

/** Makes a write conditional on the save generation the writer has seen. */
export interface WriteGuard {
  expected: number;
  /** The write was refused because the stored content moved on. */
  stale?: boolean;
  /** The gate record after a successful write. */
  gate?: OperationGate;
}

/**
 * Judges the latest stored record inside the transaction that serializes all
 * writers. Return a gate to store it, true to accept without a change, false to
 * refuse.
 */
export type GateDecision = (
  saved: LocalFirstSnapshot | null,
  gate: OperationGate,
) => OperationGate | boolean;

/** Everything that makes one saved version differ from another. */
function savedContent(snapshot: LocalFirstSnapshot): string {
  const { inFlight, queuedDiffs, pendingConflicts, serverRevision } =
    snapshot.syncMeta;
  return JSON.stringify([
    snapshot.localState,
    snapshot.committedBase,
    serverRevision,
    inFlight && [inFlight.operationId, inFlight.baseRevision, inFlight.diffs],
    queuedDiffs,
    pendingConflicts ?? [],
  ]);
}

function nextGate(
  gate: OperationGate,
  saved: LocalFirstSnapshot | null,
  next: LocalFirstSnapshot,
): OperationGate {
  return saved && savedContent(saved) === savedContent(next)
    ? gate
    : { ...gate, saveGeneration: gate.saveGeneration + 1 };
}

export interface LocalFirstIdbBackend {
  readAll(): Promise<LocalFirstSnapshot | null>;
  writeAtomic(
    snapshot: LocalFirstSnapshot,
    isWriteAllowed?: () => boolean,
    guard?: WriteGuard,
  ): Promise<WriteResult>;
  /** Atomic check-and-update of the gate; resolves to whether it was accepted. */
  compareAndSet(decide: GateDecision): Promise<boolean>;
  clear(target?: ClearMode): Promise<"cleared" | "skipped-mismatch">;
}

export interface WriteFailureEvent {
  error: unknown;
  at: string;
}

/**
 * In-memory atomic backend for deterministic unit tests and fallback checks.
 * Preserves snapshot isolation via structuredClone on every read and write.
 */
export class MemoryLocalFirstBackend implements LocalFirstIdbBackend {
  #snapshot: LocalFirstSnapshot | null = null;
  #gate: OperationGate = createEmptyGate();
  #failNextWrite: Error | null = null;
  #failNextClear: Error | null = null;

  failNextWrite(error: Error): void {
    this.#failNextWrite = error;
  }

  failNextClear(error: Error): void {
    this.#failNextClear = error;
  }

  readAll(): Promise<LocalFirstSnapshot | null> {
    return Promise.resolve(
      this.#snapshot
        ? structuredClone({ ...this.#snapshot, gate: this.#gate })
        : null,
    );
  }

  compareAndSet(decide: GateDecision): Promise<boolean> {
    const decision = decide(
      structuredClone(this.#snapshot),
      structuredClone(this.#gate),
    );
    if (typeof decision === "object") this.#gate = structuredClone(decision);
    return Promise.resolve(decision !== false);
  }

  writeAtomic(
    snapshot: LocalFirstSnapshot,
    isWriteAllowed?: () => boolean,
    guard?: WriteGuard,
  ): Promise<WriteResult> {
    if (this.#failNextWrite) {
      const error = this.#failNextWrite;
      this.#failNextWrite = null;
      return Promise.reject(error);
    }
    if (isWriteAllowed && !isWriteAllowed()) {
      return Promise.resolve("skipped-mismatch");
    }
    if (
      snapshot.syncMeta.sessionToken &&
      this.#snapshot?.syncMeta.sessionToken &&
      this.#snapshot.syncMeta.sessionToken !== snapshot.syncMeta.sessionToken
    ) {
      // Do not overwrite a newer session generation written by another tab.
      return Promise.resolve("skipped-mismatch");
    }
    if (guard && guard.expected !== this.#gate.saveGeneration) {
      guard.stale = true;
      return Promise.resolve("stale");
    }
    const { localState, committedBase, syncMeta } = snapshot;
    const next = structuredClone({ localState, committedBase, syncMeta });
    this.#gate = nextGate(this.#gate, this.#snapshot, next);
    this.#snapshot = next;
    if (guard) guard.gate = structuredClone(this.#gate);
    return Promise.resolve("written");
  }

  clear(
    target: ClearMode = { mode: "all" },
  ): Promise<"cleared" | "skipped-mismatch"> {
    if (this.#failNextClear) {
      const error = this.#failNextClear;
      this.#failNextClear = null;
      return Promise.reject(error);
    }
    if (target.mode === "legacy-without-token") {
      if (this.#snapshot?.syncMeta.sessionToken) {
        return Promise.resolve("skipped-mismatch");
      }
      this.#snapshot = null;
      this.#gate = createEmptyGate();
      return Promise.resolve("cleared");
    }
    if (target.mode === "token") {
      if (
        this.#snapshot?.syncMeta.sessionToken &&
        this.#snapshot.syncMeta.sessionToken !== target.token
      ) {
        // Do not clear a newer session generation written by another tab.
        return Promise.resolve("skipped-mismatch");
      }
      this.#snapshot = null;
      this.#gate = createEmptyGate();
      return Promise.resolve("cleared");
    }
    this.#snapshot = null;
    this.#gate = createEmptyGate();
    return Promise.resolve("cleared");
  }
}

/**
 * Real browser IndexedDB backend storing `localState`, `committedBase`, and
 * `syncMeta` in a SINGLE readwrite transaction so partial corruption is impossible.
 */
export function createIndexedDbBackend(
  factory: IDBFactory,
  dbName = LOCAL_FIRST_DB_NAME,
): LocalFirstIdbBackend {
  let opened: Promise<IDBDatabase> | null = null;

  const openDb = (): Promise<IDBDatabase> => {
    if (opened) return opened;
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(dbName, LOCAL_FIRST_DB_VERSION);
    } catch (err) {
      return Promise.reject(
        err instanceof Error ? err : new Error("IndexedDB open failed"),
      );
    }
    const pending = new Promise<IDBDatabase>((resolve, reject) => {
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(LOCAL_FIRST_STORE_NAME)) {
          db.createObjectStore(LOCAL_FIRST_STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        if (opened === pending) opened = null;
        reject(request.error ?? new Error("IndexedDB open failed"));
      };
      request.onblocked = () => {
        if (opened === pending) opened = null;
        reject(new Error("IndexedDB open blocked"));
      };
    });
    opened = pending;
    return pending;
  };

  /** Reads the whole record in `tx` and hands it over in the same task. */
  const readRecord = (
    store: IDBObjectStore,
    done: (
      saved: LocalFirstSnapshot | null,
      gate: OperationGate,
      meta: SyncMeta | undefined,
    ) => void,
  ): void => {
    const localReq = store.get(SNAPSHOT_KEYS.localState);
    const baseReq = store.get(SNAPSHOT_KEYS.committedBase);
    const metaReq = store.get(SNAPSHOT_KEYS.syncMeta);
    const gateReq = store.get(SNAPSHOT_KEYS.gate);
    // Requests of one transaction succeed in order: all are ready here.
    gateReq.onsuccess = () => {
      const localState = localReq.result as LocalFirstDocument | undefined;
      const committedBase = baseReq.result as LocalFirstDocument | undefined;
      const syncMeta = metaReq.result as SyncMeta | undefined;
      done(
        localState && committedBase && syncMeta
          ? { localState, committedBase, syncMeta }
          : null,
        (gateReq.result as OperationGate | undefined) ?? createEmptyGate(),
        syncMeta,
      );
    };
  };

  const transact = async <T>(
    mode: IDBTransactionMode,
    label: string,
    run: (store: IDBObjectStore, resolve: (value: T) => void) => void,
  ): Promise<T> => {
    const db = await openDb();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(LOCAL_FIRST_STORE_NAME, mode);
      let value: T;
      run(tx.objectStore(LOCAL_FIRST_STORE_NAME), (next) => {
        value = next;
      });
      tx.oncomplete = () => resolve(value);
      tx.onerror = () =>
        reject(tx.error ?? new Error(`IndexedDB ${label} failed`));
      tx.onabort = () =>
        reject(tx.error ?? new Error(`IndexedDB ${label} aborted`));
    });
  };

  return {
    async readAll(): Promise<LocalFirstSnapshot | null> {
      const db = await openDb();
      return new Promise<LocalFirstSnapshot | null>((resolve, reject) => {
        const tx = db.transaction(LOCAL_FIRST_STORE_NAME, "readonly");
        const store = tx.objectStore(LOCAL_FIRST_STORE_NAME);
        const localReq = store.get(SNAPSHOT_KEYS.localState);
        const baseReq = store.get(SNAPSHOT_KEYS.committedBase);
        const metaReq = store.get(SNAPSHOT_KEYS.syncMeta);
        const gateReq = store.get(SNAPSHOT_KEYS.gate);
        tx.oncomplete = () => {
          const localState = localReq.result as LocalFirstDocument | undefined;
          const committedBase = baseReq.result as
            LocalFirstDocument | undefined;
          const syncMeta = metaReq.result as SyncMeta | undefined;
          if (!localState || !committedBase || !syncMeta) {
            resolve(null);
            return;
          }
          const gate =
            (gateReq.result as OperationGate | undefined) ?? createEmptyGate();
          resolve({ localState, committedBase, syncMeta, gate });
        };
        tx.onerror = () =>
          reject(tx.error ?? new Error("IndexedDB read failed"));
        tx.onabort = () =>
          reject(tx.error ?? new Error("IndexedDB read aborted"));
      });
    },

    compareAndSet(decide: GateDecision): Promise<boolean> {
      return transact("readwrite", "update", (store, resolve) => {
        readRecord(store, (saved, gate) => {
          const decision = decide(saved, gate);
          if (typeof decision === "object")
            store.put(decision, SNAPSHOT_KEYS.gate);
          resolve(decision !== false);
        });
      });
    },

    writeAtomic(
      snapshot: LocalFirstSnapshot,
      isWriteAllowed?: () => boolean,
      guard?: WriteGuard,
    ): Promise<WriteResult> {
      return transact("readwrite", "write", (store, resolve) => {
        readRecord(store, (saved, gate, storedMeta) => {
          const token = snapshot.syncMeta.sessionToken;
          // Never overwrite a newer session generation written by another tab.
          if (
            (isWriteAllowed && !isWriteAllowed()) ||
            (token &&
              storedMeta?.sessionToken &&
              storedMeta.sessionToken !== token)
          ) {
            resolve("skipped-mismatch");
            return;
          }
          if (guard && guard.expected !== gate.saveGeneration) {
            guard.stale = true;
            resolve("stale");
            return;
          }
          const next = nextGate(gate, saved, snapshot);
          store.put(snapshot.localState, SNAPSHOT_KEYS.localState);
          store.put(snapshot.committedBase, SNAPSHOT_KEYS.committedBase);
          store.put(snapshot.syncMeta, SNAPSHOT_KEYS.syncMeta);
          store.put(next, SNAPSHOT_KEYS.gate);
          if (guard) guard.gate = next;
          resolve("written");
        });
      });
    },

    async clear(
      target: ClearMode = { mode: "all" },
    ): Promise<"cleared" | "skipped-mismatch"> {
      const db = await openDb();
      return new Promise<"cleared" | "skipped-mismatch">((resolve, reject) => {
        const tx = db.transaction(LOCAL_FIRST_STORE_NAME, "readwrite");
        const store = tx.objectStore(LOCAL_FIRST_STORE_NAME);
        let outcome: "cleared" | "skipped-mismatch" = "cleared";
        if (target.mode === "all") {
          store.clear();
        } else {
          const metaReq = store.get(SNAPSHOT_KEYS.syncMeta);
          metaReq.onsuccess = () => {
            const meta = metaReq.result as SyncMeta | undefined;
            const shouldClear =
              target.mode === "legacy-without-token"
                ? !meta || !meta.sessionToken
                : !meta ||
                  !meta.sessionToken ||
                  meta.sessionToken === target.token;
            if (shouldClear) {
              store.clear();
            } else {
              outcome = "skipped-mismatch";
            }
          };
        }
        tx.oncomplete = () => resolve(outcome);
        tx.onerror = () =>
          reject(tx.error ?? new Error("IndexedDB clear failed"));
        tx.onabort = () =>
          reject(tx.error ?? new Error("IndexedDB clear aborted"));
      });
    },
  };
}

/**
 * Coordinates atomic writes and immediately escalates IndexedDB write failures.
 */
export class AtomicLocalStore {
  readonly #backend: LocalFirstIdbBackend;
  readonly #onWriteFailure: ((event: WriteFailureEvent) => void) | undefined;
  readonly #now: () => string;

  constructor(options: {
    backend: LocalFirstIdbBackend;
    onWriteFailure?: (event: WriteFailureEvent) => void;
    now?: () => string;
  }) {
    this.#backend = options.backend;
    this.#onWriteFailure = options.onWriteFailure;
    this.#now = options.now ?? (() => new Date().toISOString());
  }

  load(): Promise<LocalFirstSnapshot | null> {
    return this.#backend.readAll();
  }

  async commitAtomic(
    snapshot: LocalFirstSnapshot,
    isWriteAllowed?: () => boolean,
    guard?: WriteGuard,
  ): Promise<boolean> {
    try {
      const result = await this.#backend.writeAtomic(
        snapshot,
        isWriteAllowed,
        guard,
      );
      return result === "written";
    } catch (error) {
      this.#onWriteFailure?.({ error, at: this.#now() });
      return false;
    }
  }

  /** Refuses, rather than proceeds, when the record cannot be read. */
  async compareAndSet(decide: GateDecision): Promise<boolean> {
    try {
      return await this.#backend.compareAndSet(decide);
    } catch (error) {
      this.#onWriteFailure?.({ error, at: this.#now() });
      return false;
    }
  }

  async clear(target?: ClearMode): Promise<ClearResult> {
    try {
      return await this.#backend.clear(target);
    } catch (error) {
      this.#onWriteFailure?.({ error, at: this.#now() });
      return "failed";
    }
  }
}
