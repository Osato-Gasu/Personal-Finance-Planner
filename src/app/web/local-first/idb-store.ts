import type { LocalFirstDocument, LocalFirstSnapshot, SyncMeta } from "./types";

export const LOCAL_FIRST_DB_NAME = "pfp-local-first-v1";
export const LOCAL_FIRST_DB_VERSION = 1;
export const LOCAL_FIRST_STORE_NAME = "state";

export const SNAPSHOT_KEYS = {
  localState: "localState",
  committedBase: "committedBase",
  syncMeta: "syncMeta",
} as const;

export interface LocalFirstIdbBackend {
  readAll(): Promise<LocalFirstSnapshot | null>;
  writeAtomic(snapshot: LocalFirstSnapshot): Promise<void>;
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

  failNextWrite(error: Error): void {
    this.#failNextWrite = error;
  }

  readAll(): Promise<LocalFirstSnapshot | null> {
    return Promise.resolve(
      this.#snapshot ? structuredClone(this.#snapshot) : null,
    );
  }

  writeAtomic(snapshot: LocalFirstSnapshot): Promise<void> {
    if (this.#failNextWrite) {
      const error = this.#failNextWrite;
      this.#failNextWrite = null;
      return Promise.reject(error);
    }
    this.#snapshot = structuredClone(snapshot);
    return Promise.resolve();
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
    opened = new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(dbName, LOCAL_FIRST_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(LOCAL_FIRST_STORE_NAME)) {
          db.createObjectStore(LOCAL_FIRST_STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error ?? new Error("IndexedDB open failed"));
    });
    return opened;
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

    async writeAtomic(snapshot: LocalFirstSnapshot): Promise<void> {
      const db = await openDb();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(LOCAL_FIRST_STORE_NAME, "readwrite");
        const store = tx.objectStore(LOCAL_FIRST_STORE_NAME);
        store.put(snapshot.localState, SNAPSHOT_KEYS.localState);
        store.put(snapshot.committedBase, SNAPSHOT_KEYS.committedBase);
        store.put(snapshot.syncMeta, SNAPSHOT_KEYS.syncMeta);
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error("IndexedDB write failed"));
        tx.onabort = () =>
          reject(tx.error ?? new Error("IndexedDB write aborted"));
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

  async commitAtomic(snapshot: LocalFirstSnapshot): Promise<boolean> {
    try {
      await this.#backend.writeAtomic(snapshot);
      return true;
    } catch (error) {
      this.#onWriteFailure?.({ error, at: this.#now() });
      return false;
    }
  }
}
