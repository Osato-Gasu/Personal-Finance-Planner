import type { LocalFirstDocument, LocalFirstSnapshot, SyncMeta } from "./types";

export const LOCAL_FIRST_DB_NAME = "pfp-local-first-v1";
export const LOCAL_FIRST_DB_VERSION = 1;
export const LOCAL_FIRST_STORE_NAME = "state";

export const SNAPSHOT_KEYS = {
  localState: "localState",
  committedBase: "committedBase",
  syncMeta: "syncMeta",
} as const;

export type ClearMode =
  | { mode: "all" }
  | { mode: "token"; token: string }
  | { mode: "legacy-without-token" };

export type ClearResult = "cleared" | "skipped-mismatch" | "failed";

export type WriteResult = "written" | "skipped-mismatch";

export interface LocalFirstIdbBackend {
  readAll(): Promise<LocalFirstSnapshot | null>;
  writeAtomic(
    snapshot: LocalFirstSnapshot,
    isWriteAllowed?: () => boolean,
  ): Promise<WriteResult>;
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
      this.#snapshot ? structuredClone(this.#snapshot) : null,
    );
  }

  writeAtomic(
    snapshot: LocalFirstSnapshot,
    isWriteAllowed?: () => boolean,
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
    this.#snapshot = structuredClone(snapshot);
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
      return Promise.resolve("cleared");
    }
    this.#snapshot = null;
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

  return {
    async readAll(): Promise<LocalFirstSnapshot | null> {
      const db = await openDb();
      return new Promise<LocalFirstSnapshot | null>((resolve, reject) => {
        const tx = db.transaction(LOCAL_FIRST_STORE_NAME, "readonly");
        const store = tx.objectStore(LOCAL_FIRST_STORE_NAME);
        const localReq = store.get(SNAPSHOT_KEYS.localState);
        const baseReq = store.get(SNAPSHOT_KEYS.committedBase);
        const metaReq = store.get(SNAPSHOT_KEYS.syncMeta);
        tx.oncomplete = () => {
          const localState = localReq.result as LocalFirstDocument | undefined;
          const committedBase = baseReq.result as
            LocalFirstDocument | undefined;
          const syncMeta = metaReq.result as SyncMeta | undefined;
          if (!localState || !committedBase || !syncMeta) {
            resolve(null);
            return;
          }
          resolve({ localState, committedBase, syncMeta });
        };
        tx.onerror = () =>
          reject(tx.error ?? new Error("IndexedDB read failed"));
        tx.onabort = () =>
          reject(tx.error ?? new Error("IndexedDB read aborted"));
      });
    },

    async writeAtomic(
      snapshot: LocalFirstSnapshot,
      isWriteAllowed?: () => boolean,
    ): Promise<WriteResult> {
      const db = await openDb();
      return new Promise<WriteResult>((resolve, reject) => {
        const tx = db.transaction(LOCAL_FIRST_STORE_NAME, "readwrite");
        const store = tx.objectStore(LOCAL_FIRST_STORE_NAME);
        let outcome: WriteResult = "written";
        const putAll = () => {
          if (isWriteAllowed && !isWriteAllowed()) {
            outcome = "skipped-mismatch";
            return;
          }
          store.put(snapshot.localState, SNAPSHOT_KEYS.localState);
          store.put(snapshot.committedBase, SNAPSHOT_KEYS.committedBase);
          store.put(snapshot.syncMeta, SNAPSHOT_KEYS.syncMeta);
        };
        if (snapshot.syncMeta.sessionToken) {
          const metaReq = store.get(SNAPSHOT_KEYS.syncMeta);
          metaReq.onsuccess = () => {
            if (isWriteAllowed && !isWriteAllowed()) {
              outcome = "skipped-mismatch";
              return;
            }
            const currentMeta = metaReq.result as SyncMeta | undefined;
            if (
              currentMeta?.sessionToken &&
              currentMeta.sessionToken !== snapshot.syncMeta.sessionToken
            ) {
              outcome = "skipped-mismatch";
              return;
            }
            putAll();
          };
        } else {
          putAll();
        }
        tx.oncomplete = () => resolve(outcome);
        tx.onerror = () =>
          reject(tx.error ?? new Error("IndexedDB write failed"));
        tx.onabort = () =>
          reject(tx.error ?? new Error("IndexedDB write aborted"));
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
  ): Promise<boolean> {
    try {
      const result = await this.#backend.writeAtomic(snapshot, isWriteAllowed);
      return result === "written";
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
