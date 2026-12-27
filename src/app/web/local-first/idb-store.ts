import {
  createEmptyGate,
  type ArchivedFullWrite,
  type LocalFirstDocument,
  type LocalFirstSnapshot,
  type OperationGate,
  type SendRights,
  type SyncMeta,
} from "./types";
import {
  emptyPending,
  isOperationRecord,
  pendingMainKey,
  rejectedOperationKey,
  sameMain,
  type FrozenSeries,
  type PendingAppend,
  type PendingRecords,
  type PendingResend,
  type PendingSeries,
  type RejectedOperation,
} from "./pending-edits";

export const LOCAL_FIRST_DB_NAME = "pfp-local-first-v1";
/**
 * 3: conflicts with more than two values, and stamps of the stored edits. A page
 * of an earlier version would drop both, so it must not be able to write.
 */
export const LOCAL_FIRST_DB_VERSION = 3;
export const LOCAL_FIRST_STORE_NAME = "state";
/** Edits behind an unresolved operation, and rejected operations. */
export const LOCAL_FIRST_PENDING_STORE_NAME = "pendingEdits";

export const SNAPSHOT_KEYS = {
  localState: "localState",
  committedBase: "committedBase",
  syncMeta: "syncMeta",
  gate: "operationGate",
  sendRights: "sendRights",
  fullWriteArchive: "fullWriteArchive",
} as const;
/** Bound local history; the newest five unresolved writes remain inspectable. */
export const FULL_WRITE_ARCHIVE_LIMIT = 5;

/** `count` includes entries evicted by the write that just completed. */
export function fullWriteArchiveNotice(count: number): string {
  const retained = Math.min(count, FULL_WRITE_ARCHIVE_LIMIT);
  const evicted = Math.max(0, count - FULL_WRITE_ARCHIVE_LIMIT);
  const warning = evicted
    ? `退避枠の上限により、最古の未保存の変更${String(evicted)}件を退避から破棄しました。`
    : "";
  return `未確定の変更を端末に退避しました（${String(retained)}件）。${warning}確定版を表示しています。`;
}

export type ClearMode =
  | { mode: "all" }
  | { mode: "token"; token: string }
  | { mode: "legacy-without-token" };

export type ClearResult = "cleared" | "skipped-mismatch" | "failed";

export type WriteResult = "written" | "skipped-mismatch" | "stale";

/** Deletes a pending series in the transaction that stores its result. */
export interface PendingConsumption {
  series: PendingSeries;
  main: LocalFirstSnapshot;
  throughSeq: number;
  onAbortReady?: (abort: () => void) => void;
}

/** Makes a write conditional on the save generation the writer has seen. */
export interface WriteGuard {
  expected: number;
  /** The write was refused because the stored content moved on. */
  stale?: boolean;
  /** The write was refused because unconsumed pending edits are stored. */
  pending?: boolean;
  /** The gate record after a successful write. */
  gate?: OperationGate;
  consume?: PendingConsumption;
  /** Stored with the replacement snapshot in the same transaction. */
  archiveFull?: ArchivedFullWrite;
  /** Retained entries plus entries evicted by this write. */
  archiveCount?: number;
  settleFullOperationId?: string;
}

/** Records to store together; what is left out stays as it is. */
export interface GateChange {
  gate?: OperationGate;
  rights?: SendRights;
  series?: PendingSeries[];
}

/**
 * The device copy still has the form of an earlier app version, and a page of
 * that version may be open. Nothing is converted, read or stored until then.
 * - blocked: such a page is open for certain. It goes on by itself once closed.
 * - possible: such a page cannot be told from here, only the user can. Once
 *   converted, it cannot store anything any more.
 */
export interface OlderVersionHold {
  state: "blocked" | "possible";
  proceed: () => void;
}

/**
 * Judges the latest stored records inside the transaction that serializes all
 * writers. Return a change to store it, true to accept without a change, false
 * to refuse.
 */
export type GateDecision = (
  saved: LocalFirstSnapshot | null,
  gate: OperationGate,
  pending: PendingRecords,
  rights: SendRights,
) => GateChange | boolean;

/** Everything that makes one saved version differ from another. */
function savedContent(snapshot: LocalFirstSnapshot): string {
  const {
    inFlight,
    queuedDiffs,
    pendingConflicts,
    editStamps,
    serverRevision,
  } = snapshot.syncMeta;
  return JSON.stringify([
    snapshot.localState,
    snapshot.committedBase,
    serverRevision,
    inFlight &&
      (inFlight.kind === "full"
        ? [
            inFlight.operationId,
            inFlight.baseRevision,
            inFlight.diffs,
            "full",
            inFlight.payload,
            inFlight.burdenRatioIntent,
          ]
        : [inFlight.operationId, inFlight.baseRevision, inFlight.diffs]),
    queuedDiffs,
    pendingConflicts ?? [],
    editStamps ?? {},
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

/** Only the open operation of the stored version can still be sent. */
function openRights(rights: SendRights, next: LocalFirstSnapshot): SendRights {
  const id = next.syncMeta.inFlight?.operationId;
  const right = id === undefined ? undefined : rights[id];
  return id !== undefined && right ? { [id]: right } : {};
}

/**
 * Version 1 kept no send rights. The operation it left open may have been sent
 * once already, so that only the takeover of a first POST remains.
 */
function countOlderSend(upgrade: IDBTransaction | null): void {
  const store = upgrade?.objectStore(LOCAL_FIRST_STORE_NAME);
  const request = store?.get(SNAPSHOT_KEYS.syncMeta);
  if (!store || !request) return;
  request.onsuccess = () => {
    const id = (request.result as SyncMeta | undefined)?.inFlight?.operationId;
    if (id === undefined) return;
    const rights: SendRights = { [id]: { attemptId: id, state: "sent" } };
    store.put(rights, SNAPSHOT_KEYS.sendRights);
  };
}

/**
 * - edits-changed: another tab added to the series; read it again first.
 * - exhausted: an earlier resend was cut off, so it may have left.
 */
export type PendingResendResult =
  WriteResult | "multiple-series" | "rejected" | "edits-changed" | "exhausted";

export interface LocalFirstIdbBackend {
  readAll(): Promise<LocalFirstSnapshot | null>;
  readFullWriteArchive?(): Promise<ArchivedFullWrite[]>;
  writeAtomic(
    snapshot: LocalFirstSnapshot,
    isWriteAllowed?: () => boolean,
    guard?: WriteGuard,
  ): Promise<WriteResult>;
  /** Atomic check-and-update of the gate; resolves to whether it was accepted. */
  compareAndSet(decide: GateDecision): Promise<boolean>;
  clear(target?: ClearMode): Promise<"cleared" | "skipped-mismatch">;
  /** The copy is to be erased: that does not wait for pages of older versions. */
  endHold?(): void;
  /** The snapshot and the pending records of one consistent read. */
  readPending?(): Promise<{ main: LocalFirstSnapshot | null } & PendingRecords>;
  appendPending?(
    append: PendingAppend,
    isAllowed: () => boolean,
  ): Promise<WriteResult>;
  updatePendingResend?(
    series: FrozenSeries,
    attempt: PendingResend,
    isAllowed: () => boolean,
  ): Promise<PendingResendResult>;
  /** Forbids this device any further POST of the operation. */
  recordRejected?(
    operation: Omit<RejectedOperation, "id" | "kind">,
    isAllowed: () => boolean,
  ): Promise<WriteResult>;
}

/** `null`: the hold is over. */
export type OlderVersionListener = (hold: OlderVersionHold | null) => void;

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
  #rights: SendRights = {};
  #fullWriteArchive: ArchivedFullWrite[] = [];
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

  readFullWriteArchive(): Promise<ArchivedFullWrite[]> {
    return Promise.resolve(structuredClone(this.#fullWriteArchive));
  }

  compareAndSet(decide: GateDecision): Promise<boolean> {
    const decision = decide(
      structuredClone(this.#snapshot),
      structuredClone(this.#gate),
      emptyPending(),
      structuredClone(this.#rights),
    );
    if (typeof decision === "object") {
      if (decision.rights) this.#rights = structuredClone(decision.rights);
      if (decision.gate) this.#gate = structuredClone(decision.gate);
    }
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
    if (
      guard?.settleFullOperationId &&
      this.#snapshot?.syncMeta.inFlight?.operationId !==
        guard.settleFullOperationId
    ) {
      guard.stale = true;
      return Promise.resolve("stale");
    }
    const { localState, committedBase, syncMeta } = snapshot;
    const next = structuredClone({ localState, committedBase, syncMeta });
    this.#gate = nextGate(this.#gate, this.#snapshot, next);
    this.#rights = openRights(this.#rights, next);
    this.#snapshot = next;
    if (guard?.archiveFull) {
      const updated = [
        ...this.#fullWriteArchive.filter(
          (entry) =>
            entry.operation.operationId !==
            guard.archiveFull?.operation.operationId,
        ),
        structuredClone(guard.archiveFull),
      ];
      this.#fullWriteArchive = updated.slice(-FULL_WRITE_ARCHIVE_LIMIT);
      guard.archiveCount = updated.length;
    }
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
      this.#rights = {};
      this.#fullWriteArchive = [];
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
      this.#rights = {};
      this.#fullWriteArchive = [];
      return Promise.resolve("cleared");
    }
    this.#snapshot = null;
    this.#gate = createEmptyGate();
    this.#rights = {};
    this.#fullWriteArchive = [];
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
  onOlderVersion?: OlderVersionListener,
): LocalFirstIdbBackend {
  let opened: Promise<IDBDatabase> | null = null;
  /** Without a listener nobody could answer, so nothing waits. */
  let mayConvert = onOlderVersion === undefined;
  let mayWait = !mayConvert;
  let endHold: (() => void) | undefined;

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
    let isHeld = false;
    const pending = new Promise<IDBDatabase>((resolve, reject) => {
      request.onupgradeneeded = ({ oldVersion }) => {
        const db = request.result;
        // Pages of version 1 keep their connection, so none is open here. Those
        // of version 2 make way silently: only the user knows about them.
        if (oldVersion === 2 && !mayConvert) {
          isHeld = true;
          request.transaction?.abort();
          return;
        }
        if (oldVersion === 1) countOlderSend(request.transaction);
        if (!db.objectStoreNames.contains(LOCAL_FIRST_STORE_NAME)) {
          db.createObjectStore(LOCAL_FIRST_STORE_NAME);
        }
        if (!db.objectStoreNames.contains(LOCAL_FIRST_PENDING_STORE_NAME)) {
          db.createObjectStore(LOCAL_FIRST_PENDING_STORE_NAME, {
            keyPath: "id",
          });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (opened !== pending) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
          if (opened === pending) opened = null;
        };
        if (endHold) {
          endHold = undefined;
          onOlderVersion?.(null);
        }
        resolve(db);
      };
      request.onerror = (event?: Event) => {
        if (isHeld) {
          // The aborted conversion left everything as it was.
          event?.preventDefault();
          const proceed = () => {
            if (endHold !== proceed) return;
            mayConvert = true;
            if (opened === pending) opened = null;
            openDb().then(resolve, reject);
          };
          endHold = proceed;
          onOlderVersion?.({ state: "possible", proceed });
          return;
        }
        if (opened === pending) opened = null;
        reject(request.error ?? new Error("IndexedDB open failed"));
      };
      request.onblocked = () => {
        const giveUp = () => {
          if (opened === pending) opened = null;
          reject(new Error("IndexedDB open blocked"));
        };
        if (!mayWait) return giveUp();
        // Succeeds by itself as soon as the last older page is closed.
        endHold = giveUp;
        onOlderVersion?.({ state: "blocked", proceed: () => undefined });
      };
    });
    opened = pending;
    return pending;
  };

  /** Requests the whole record; the result is for after they succeeded. */
  const readMain = (store: IDBObjectStore) => {
    const localReq = store.get(SNAPSHOT_KEYS.localState);
    const baseReq = store.get(SNAPSHOT_KEYS.committedBase);
    const metaReq = store.get(SNAPSHOT_KEYS.syncMeta);
    const gateReq = store.get(SNAPSHOT_KEYS.gate);
    return (): { saved: LocalFirstSnapshot | null; gate: OperationGate } => {
      const localState = localReq.result as LocalFirstDocument | undefined;
      const committedBase = baseReq.result as LocalFirstDocument | undefined;
      const syncMeta = metaReq.result as SyncMeta | undefined;
      const gate =
        (gateReq.result as OperationGate | undefined) ?? createEmptyGate();
      if (!localState && !committedBase && !syncMeta)
        return { saved: null, gate };
      // Damaged is not the same as empty: nothing may be written over it.
      if (!localState || !committedBase || !syncMeta)
        throw new Error("IndexedDB snapshot is incomplete");
      return { saved: { localState, committedBase, syncMeta }, gate };
    };
  };

  /**
   * One transaction over both stores, so that every writer, every send and every
   * pending record is serialized. `run` gets the records in the task in which the
   * last read succeeded.
   */
  const transact = async <T>(
    mode: IDBTransactionMode,
    label: string,
    run: (
      records: {
        saved: LocalFirstSnapshot | null;
        gate: OperationGate;
        pending: PendingRecords;
        rights: SendRights;
        archive: ArchivedFullWrite[];
      },
      stores: { state: IDBObjectStore; pending: IDBObjectStore },
    ) => T,
    onAbortReady?: (abort: () => void) => void,
    readArchive = false,
  ): Promise<T> => {
    const db = await openDb();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(
        [LOCAL_FIRST_STORE_NAME, LOCAL_FIRST_PENDING_STORE_NAME],
        mode,
      );
      const state = tx.objectStore(LOCAL_FIRST_STORE_NAME);
      const pending = tx.objectStore(LOCAL_FIRST_PENDING_STORE_NAME);
      onAbortReady?.(() => {
        try {
          tx.abort();
        } catch (error) {
          // A completed transaction has no active writes left to abort.
          if (!(
            error instanceof DOMException && error.name === "InvalidStateError"
          ))
            throw error;
        }
      });
      let value: T;
      let failure: Error | undefined;
      const main = readMain(state);
      const rightsReq = state.get(SNAPSHOT_KEYS.sendRights);
      const archiveReq = readArchive
        ? state.get(SNAPSHOT_KEYS.fullWriteArchive)
        : undefined;
      const pendingReq = pending.getAll();
      // Requests of one transaction succeed in order: all are ready here.
      pendingReq.onsuccess = () => {
        try {
          const all = pendingReq.result as (
            PendingSeries | RejectedOperation
          )[];
          value = run(
            {
              ...main(),
              pending: {
                series: all.filter(
                  (item): item is PendingSeries => !isOperationRecord(item),
                ),
                rejected: all.filter(isOperationRecord),
              },
              rights: (rightsReq.result as SendRights | undefined) ?? {},
              archive:
                (archiveReq?.result as ArchivedFullWrite[] | undefined) ?? [],
            },
            { state, pending },
          );
        } catch (error) {
          failure =
            error instanceof Error
              ? error
              : new Error(`IndexedDB ${label} failed`);
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(value);
      tx.onabort = () =>
        reject(failure ?? tx.error ?? new Error(`IndexedDB ${label} aborted`));
    });
  };

  const readPending = () =>
    transact("readonly", "read", ({ saved, gate, pending }) => ({
      main: saved && { ...saved, gate },
      ...pending,
    }));

  return {
    async readFullWriteArchive(): Promise<ArchivedFullWrite[]> {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(LOCAL_FIRST_STORE_NAME, "readonly");
        const req = tx
          .objectStore(LOCAL_FIRST_STORE_NAME)
          .get(SNAPSHOT_KEYS.fullWriteArchive);
        tx.oncomplete = () =>
          resolve((req.result as ArchivedFullWrite[] | undefined) ?? []);
        tx.onerror = () =>
          reject(tx.error ?? new Error("IndexedDB archive read failed"));
        tx.onabort = () =>
          reject(tx.error ?? new Error("IndexedDB archive read aborted"));
      });
    },
    async readAll(): Promise<LocalFirstSnapshot | null> {
      const db = await openDb();
      return new Promise<LocalFirstSnapshot | null>((resolve, reject) => {
        const tx = db.transaction(LOCAL_FIRST_STORE_NAME, "readonly");
        const store = tx.objectStore(LOCAL_FIRST_STORE_NAME);
        const main = readMain(store);
        tx.oncomplete = () => {
          try {
            const { saved, gate } = main();
            resolve(saved && { ...saved, gate });
          } catch (error) {
            reject(
              error instanceof Error
                ? error
                : new Error("IndexedDB read failed"),
            );
          }
        };
        tx.onerror = () =>
          reject(tx.error ?? new Error("IndexedDB read failed"));
        tx.onabort = () =>
          reject(tx.error ?? new Error("IndexedDB read aborted"));
      });
    },
    readPending,

    endHold() {
      if (!endHold) return;
      mayWait = false;
      const end = endHold;
      end();
      endHold = undefined;
      onOlderVersion?.(null);
    },

    compareAndSet(decide: GateDecision): Promise<boolean> {
      return transact(
        "readwrite",
        "update",
        ({ saved, gate, pending, rights }, stores) => {
          const decision = decide(saved, gate, pending, rights);
          if (typeof decision === "object") {
            if (decision.rights)
              stores.state.put(decision.rights, SNAPSHOT_KEYS.sendRights);
            if (decision.gate)
              stores.state.put(decision.gate, SNAPSHOT_KEYS.gate);
            for (const series of decision.series ?? [])
              stores.pending.put(series);
          }
          return decision !== false;
        },
      );
    },

    async appendPending(append, isAllowed) {
      const { main, id, sessionToken, outdated } = append.series;
      const mainKey = await pendingMainKey(main);
      return transact<WriteResult>(
        "readwrite",
        "pending write",
        ({ saved, gate, pending }, stores) => {
          if (!isAllowed() || !sameMain(saved && { ...saved, gate }, main))
            return "skipped-mismatch";
          const existing = pending.series.find((series) => series.id === id);
          if (
            existing &&
            (existing.mainKey !== mainKey ||
              existing.sessionToken !== sessionToken ||
              existing.outdated !== outdated)
          )
            return "skipped-mismatch";
          const edits = existing?.edits ?? [];
          let seq = edits.at(-1)?.seq ?? 0;
          const ids = new Set(edits.map((edit) => edit.id));
          for (const edit of append.edits) {
            if (!ids.has(edit.id)) edits.push({ ...edit, seq: ++seq });
          }
          stores.pending.put({
            ...(!existing && append.inheritedSend
              ? { resendState: "attempting" as const }
              : {}),
            ...existing,
            id,
            sessionToken,
            mainKey,
            outdated,
            edits,
          } satisfies PendingSeries);
          return "written";
        },
      );
    },

    updatePendingResend(series, attempt, isAllowed) {
      return transact<PendingResendResult>(
        "readwrite",
        "resend update",
        ({ saved, gate, pending, rights }, stores) => {
          if (
            !isAllowed() ||
            !sameMain(saved && { ...saved, gate }, series.main)
          )
            return "skipped-mismatch";
          const siblings = pending.series.filter(
            ({ sessionToken }) => sessionToken === series.sessionToken,
          );
          const current = siblings.find(({ id }) => id === series.id);
          if (attempt.stage === "start") {
            if (siblings.length > 1 || (siblings.length === 1 && !current))
              return "multiple-series";
            if (!current || current.resendState === "permanent")
              return "skipped-mismatch";
            const operationId = series.main.syncMeta.inFlight?.operationId;
            const refused = pending.rejected.some(
              (item) =>
                item.sessionToken === series.sessionToken &&
                item.operationId === operationId,
            );
            // Its tab may have vanished. Whether the resend has left is decided
            // by the send right alone.
            const right = rights[operationId ?? ""];
            if (
              !refused &&
              current.resendState &&
              !right?.conflicted &&
              (right?.state === "resent" || right?.state === "unresolved")
            )
              return "exhausted";
            if (
              !refused &&
              (current.edits.length !== attempt.editIds.length ||
                current.edits.some(
                  ({ id }, index) => id !== attempt.editIds[index],
                ))
            )
              return "edits-changed";
            current.resendState = refused ? "permanent" : "attempting";
            stores.pending.put(current);
            return refused ? "rejected" : "written";
          }
          if (!current || current.resendState !== "attempting")
            return "skipped-mismatch";
          if (attempt.permanent) current.resendState = "permanent";
          else Reflect.deleteProperty(current, "resendState");
          stores.pending.put(current);
          return "written";
        },
      );
    },

    recordRejected(operation, isAllowed) {
      return transact<WriteResult>(
        "readwrite",
        "rejection write",
        (_records, stores) => {
          if (!isAllowed()) return "skipped-mismatch";
          stores.pending.put({
            ...operation,
            id: rejectedOperationKey(operation),
            kind: "operation",
          } satisfies RejectedOperation);
          return "written";
        },
      );
    },

    writeAtomic(
      snapshot: LocalFirstSnapshot,
      isWriteAllowed?: () => boolean,
      guard?: WriteGuard,
    ): Promise<WriteResult> {
      const consume = guard?.consume;
      return transact<WriteResult>(
        "readwrite",
        "write",
        ({ saved, gate, pending, rights, archive }, stores) => {
          const token = snapshot.syncMeta.sessionToken;
          const storedToken = saved?.syncMeta.sessionToken;
          // Never overwrite a newer session generation written by another tab.
          if (
            (isWriteAllowed && !isWriteAllowed()) ||
            (storedToken && storedToken !== token)
          )
            return "skipped-mismatch";
          if (guard && guard.expected !== gate.saveGeneration) {
            guard.stale = true;
            return "stale";
          }
          if (
            guard?.settleFullOperationId &&
            saved?.syncMeta.inFlight?.operationId !==
              guard.settleFullOperationId
          ) {
            guard.stale = true;
            return "stale";
          }
          // The pending edits refer to exactly this stored version: nothing
          // replaces it until they are consumed together with it.
          const series = pending.series.filter(
            ({ sessionToken }) => sessionToken === (token ?? null),
          );
          if (!consume) {
            if (series.length > 0) {
              if (guard) guard.pending = true;
              return "skipped-mismatch";
            }
          } else {
            const [stored] = series;
            if (
              series.length !== 1 ||
              !stored ||
              stored.id !== consume.series.id ||
              !sameMain(saved && { ...saved, gate }, consume.main) ||
              stored.mainKey !== consume.series.mainKey ||
              stored.outdated !== consume.series.outdated ||
              JSON.stringify(stored.edits) !==
                JSON.stringify(consume.series.edits) ||
              stored.edits.at(-1)?.seq !== consume.throughSeq
            )
              return "skipped-mismatch";
          }
          const next = nextGate(gate, saved, snapshot);
          stores.state.put(snapshot.localState, SNAPSHOT_KEYS.localState);
          stores.state.put(snapshot.committedBase, SNAPSHOT_KEYS.committedBase);
          stores.state.put(snapshot.syncMeta, SNAPSHOT_KEYS.syncMeta);
          if (guard?.archiveFull) {
            const updated = [
              ...archive.filter(
                (item) =>
                  item.operation.operationId !==
                  guard.archiveFull?.operation.operationId,
              ),
              guard.archiveFull,
            ];
            const retained = updated.slice(-FULL_WRITE_ARCHIVE_LIMIT);
            stores.state.put(retained, SNAPSHOT_KEYS.fullWriteArchive);
            guard.archiveCount = updated.length;
          }
          stores.state.put(next, SNAPSHOT_KEYS.gate);
          stores.state.put(
            openRights(rights, snapshot),
            SNAPSHOT_KEYS.sendRights,
          );
          if (consume) stores.pending.delete(consume.series.id);
          if (guard) guard.gate = next;
          return "written";
        },
        consume?.onAbortReady,
        Boolean(guard?.archiveFull),
      );
    },

    async clear(
      target: ClearMode = { mode: "all" },
    ): Promise<"cleared" | "skipped-mismatch"> {
      const db = await openDb();
      return new Promise<"cleared" | "skipped-mismatch">((resolve, reject) => {
        const tx = db.transaction(
          [LOCAL_FIRST_STORE_NAME, LOCAL_FIRST_PENDING_STORE_NAME],
          "readwrite",
        );
        const store = tx.objectStore(LOCAL_FIRST_STORE_NAME);
        const pending = tx.objectStore(LOCAL_FIRST_PENDING_STORE_NAME);
        let outcome: "cleared" | "skipped-mismatch" = "cleared";
        if (target.mode === "all") {
          store.clear();
          pending.clear();
        } else {
          const token = target.mode === "token" ? target.token : null;
          const metaReq = store.get(SNAPSHOT_KEYS.syncMeta);
          const pendingReq = pending.getAll();
          pendingReq.onsuccess = () => {
            const meta = metaReq.result as SyncMeta | undefined;
            if (!meta?.sessionToken || meta.sessionToken === token) {
              store.clear();
            } else {
              outcome = "skipped-mismatch";
            }
            // Only what belongs to the cleared session, whatever main holds.
            for (const item of pendingReq.result as (
              PendingSeries | RejectedOperation
            )[]) {
              if (item.sessionToken === token) pending.delete(item.id);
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

  endHold(): void {
    this.#backend.endHold?.();
  }

  load(): Promise<LocalFirstSnapshot | null> {
    return this.#backend.readAll();
  }

  readFullWriteArchive(): Promise<ArchivedFullWrite[]> {
    return this.#backend.readFullWriteArchive?.() ?? Promise.resolve([]);
  }

  readPending() {
    return this.#backend.readPending?.();
  }

  appendPending(append: PendingAppend, isAllowed: () => boolean) {
    return this.#backend.appendPending?.(append, isAllowed);
  }

  updatePendingResend(
    series: FrozenSeries,
    attempt: PendingResend,
    isAllowed: () => boolean,
  ) {
    return this.#backend.updatePendingResend?.(series, attempt, isAllowed);
  }

  /** Reports a failure: without the record other tabs could send again. */
  async recordRejected(
    operation: Omit<RejectedOperation, "id" | "kind">,
    isAllowed: () => boolean,
  ): Promise<boolean> {
    try {
      await this.#backend.recordRejected?.(operation, isAllowed);
      return true;
    } catch (error) {
      this.#onWriteFailure?.({ error, at: this.#now() });
      return false;
    }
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
