import {
  needsSocialInsuranceRepair,
  type SocialInsurancePairRepair,
} from "../domain/take-home-plan";
import {
  comparableJson,
  fileLocation,
  fileStateKey,
  fileWriteGate,
  HANDOFF_KEY,
  type LegacySnapshot,
  type WriteGate,
} from "./file-storage";
import type { LegacyChange } from "./month-end-storage";
import {
  MAX_IMPORT_BYTES,
  STORAGE_KEY,
  StorageRepository,
  type StorageLike,
} from "./storage-repository";

export const portableDbName = "personal-finance-planner:portable:v1";
export const portableStore = "ledger";
const rootKey = "current";
const sharedKeys = Array.from(
  { length: 10 },
  (_, i) => "personal-finance-planner:state:v" + String(10 - i),
);
const filePrefix = "personal-finance-planner:file-state:v1:";
const monthlyPrefix = "personal-finance-planner:monthly:v1:";
const archiveType = "personal-finance-planner:portable-archive:v1";
export const maxPortableArchiveBytes = 128_000_000;
const recordType = "personal-finance-planner:cutover-record:v1";
export class PortableConflictError extends Error {}
const conflict =
  "別のタブで保存または引き継ぎ済みです。この操作ではコピー・保存していません。再読込すると未保存の入力は失われます。";
const unavailable =
  "新版の保存を確認できません。以前に新版を使用した場合や不明の場合は、検証済みの完全アーカイブから復旧してください。";

type Bytes = Record<string, string>;
type PathWitness = Record<string, Bytes>;
type Witness = { shared: Bytes; paths: PathWitness };
type PendingRecovery = {
  archiveSha256: string;
  checkSha256: string;
  startup: string;
};
export interface PortableRecord {
  state: string;
  generation: number;
}
type Receipt = { destination: string; backupJson: string };

export interface Ledger {
  version: 1;
  region: string;
  entry: string;
  revision: number;
  paths: Record<string, PortableRecord>;
  receipt: Receipt | null;
  handoffClosed: boolean;
  source: Bytes;
  witness: Bytes;
  pathWitness: PathWitness;
  retiredWitness: Witness[];
  recovery: PendingRecovery | null;
}
export type CutoverRecord = {
  format: typeof recordType;
  mode: "create" | "migrate" | "restore";
  region: string;
  entry: string;
  issuedAt: string;
  sha256: string;
  challenge: string;
};

const repository = new StorageRepository({
  getItem: () => null,
  setItem: () => {
    throw new Error("read only");
  },
  removeItem: () => {
    throw new Error("read only");
  },
});

function invalid(): never {
  throw new Error("保存記録、切替記録または完全アーカイブが不正です。");
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== "string") invalid();
  return value;
}
function integer(value: unknown, min: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min)
    invalid();
  return value;
}
function pathKey(value: string): string {
  if (!value.startsWith(filePrefix)) invalid();
  if (fileStateKey(value.slice(filePrefix.length)) !== value) invalid();
  return value;
}
function recognized(key: string): boolean {
  return (
    sharedKeys.includes(key) ||
    key === HANDOFF_KEY ||
    key.startsWith(filePrefix) ||
    key.startsWith(monthlyPrefix + filePrefix)
  );
}
function validatedBytes(value: unknown): Bytes {
  return Object.fromEntries(
    Object.entries(object(value))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, raw]) => {
        if (!recognized(key)) invalid();
        if (key.startsWith(filePrefix)) pathKey(key);
        if (key.startsWith(monthlyPrefix))
          pathKey(key.slice(monthlyPrefix.length));
        return [key, string(raw)];
      }),
  );
}
function pathWitness(value: unknown): PathWitness {
  return Object.fromEntries(
    Object.entries(object(value)).map(([key, bytes]) => {
      const path = pathKey(key);
      const result = validatedBytes(bytes);
      if (Object.keys(result).some((name) => !relevant(name, path))) invalid();
      return [path, result];
    }),
  );
}

function sha256Hex(value: unknown): string {
  const result = string(value);
  if (!/^[a-f0-9]{64}$/.test(result)) invalid();
  return result;
}

function normalizeState(raw: string, preserveUnrepaired = false): string {
  // Validate existing durable state without applying the per-file import byte limit.
  const state = new StorageRepository({
    getItem: (key) => (key === STORAGE_KEY ? raw : null),
    setItem: () => {
      throw new Error("read only");
    },
    removeItem: () => {
      throw new Error("read only");
    },
  }).load();
  if (!state) invalid();
  // A current-version cutover is a relocation, not a repair. Keep the
  // original bytes if re-encoding could change an unresolved plan.
  if (
    preserveUnrepaired &&
    state.takeHomePlans.some(needsSocialInsuranceRepair)
  ) {
    const source = object(JSON.parse(raw));
    if (source.schemaVersion === state.schemaVersion) return raw;
  }
  return JSON.stringify(state);
}
function validatedReceipt(value: unknown): Receipt {
  const record = object(value);
  const backupJson = string(record.backupJson);
  if (new TextEncoder().encode(backupJson).byteLength > MAX_IMPORT_BYTES) {
    invalid();
  }
  normalizeState(backupJson);
  return { destination: pathKey(string(record.destination)), backupJson };
}
function validatedPath(value: unknown): PortableRecord {
  const data = object(value);
  const state = string(data.state);
  normalizeState(state);
  return { state, generation: integer(data.generation, 1) };
}
export function validateLedger(value: unknown): Ledger {
  const data = object(value);
  if (data.version !== 1 || typeof data.handoffClosed !== "boolean") invalid();
  const paths = Object.fromEntries(
    Object.entries(object(data.paths)).map(([key, value]) => [
      pathKey(key),
      validatedPath(value),
    ]),
  );
  const receipt = data.receipt === null ? null : validatedReceipt(data.receipt);
  if (
    receipt &&
    (!data.handoffClosed || !Object.hasOwn(paths, receipt.destination))
  )
    invalid();
  const source = validatedBytes(data.source);
  const original = migration(source);
  for (const [key, record] of Object.entries(original.paths)) {
    const current = paths[key];
    if (!current || current.generation < record.generation) invalid();
    // Compare the canonical views for compatibility with ledgers created
    // before cutover preserved unresolved v10 source text. A new save
    // advances generation.
    if (
      current.generation === record.generation &&
      comparableJson(normalizeState(current.state)) !==
        comparableJson(record.state)
    )
      invalid();
  }
  if (
    original.receipt &&
    (!data.handoffClosed ||
      receipt?.destination !== original.receipt.destination ||
      receipt.backupJson !== original.receipt.backupJson)
  )
    invalid();
  if (
    data.handoffClosed &&
    !receipt &&
    (!Array.isArray(data.retiredWitness) || data.retiredWitness.length === 0)
  )
    invalid();
  const pending = data.recovery === null ? null : object(data.recovery);
  return {
    version: 1,
    region: regionId(data.region),
    entry: pathKey(string(data.entry)),
    revision: integer(data.revision, 1),
    paths,
    receipt,
    handoffClosed: data.handoffClosed,
    source,
    witness: validatedBytes(data.witness),
    pathWitness: pathWitness(data.pathWitness),
    retiredWitness: Array.isArray(data.retiredWitness)
      ? data.retiredWitness.map((raw) => {
          const value = object(raw);
          return {
            shared: validatedBytes(value.shared),
            paths: pathWitness(value.paths),
          };
        })
      : invalid(),
    recovery: pending
      ? {
          archiveSha256: sha256Hex(pending.archiveSha256),
          checkSha256: sha256Hex(pending.checkSha256),
          startup: regionId(pending.startup),
        }
      : null,
  };
}

function regionId(value: unknown): string {
  const id = string(value);
  if (!/^[a-zA-Z0-9_-]{12,80}$/.test(id)) invalid();
  return id;
}

export function oldPortableBytes(storage: Storage): Bytes {
  const entries: [string, string][] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || !recognized(key)) continue;
    const value = storage.getItem(key);
    if (value !== null) entries.push([key, value]);
  }
  return validatedBytes(Object.fromEntries(entries));
}

function migration(
  source: Bytes,
  preserveUnrepaired = false,
): Pick<Ledger, "paths" | "receipt" | "handoffClosed"> {
  const receipt =
    source[HANDOFF_KEY] === undefined
      ? null
      : validatedReceipt(JSON.parse(source[HANDOFF_KEY]));
  const paths: Ledger["paths"] = {};
  for (const [key, bytes] of Object.entries(source)) {
    if (key.startsWith(filePrefix))
      paths[pathKey(key)] = {
        generation: 1,
        state: normalizeState(bytes, preserveUnrepaired),
      };
  }
  if (receipt && !Object.hasOwn(paths, receipt.destination)) {
    paths[receipt.destination] = {
      generation: 1,
      state: normalizeState(receipt.backupJson, preserveUnrepaired),
    };
  }
  for (const [key, bytes] of Object.entries(source)) {
    if (!key.startsWith(monthlyPrefix)) continue;
    const value = object(JSON.parse(bytes));
    if (
      value.legacy !== null &&
      (!Array.isArray(value.legacy) ||
        value.legacy.length !== 12 ||
        value.legacy.some((item) => item !== null && typeof item !== "string"))
    )
      invalid();
    // A pre-cutover change must be resolved in the legacy release before cutover.
    const path = pathKey(key.slice(monthlyPrefix.length));
    const currentLegacy = [
      source[path] ?? null,
      receipt?.destination === path ? receipt.backupJson : null,
      ...sharedKeys.map((key) => source[key] ?? null),
    ];
    if (JSON.stringify(value.legacy) !== JSON.stringify(currentLegacy)) {
      throw new Error(
        "旧版の照合記録に差があります。旧版で確認と保全を済ませてから切り替えてください。",
      );
    }
    const record = validatedPath(value);
    paths[path] = {
      ...record,
      state: normalizeState(record.state, preserveUnrepaired),
    };
  }
  for (const key of sharedKeys)
    if (Object.hasOwn(source, key)) normalizeState(string(source[key]));
  return { paths, receipt, handoffClosed: receipt !== null };
}

async function digest(crypto: Crypto, bytes: string): Promise<string> {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bytes)),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}
export function readCutoverRecord(
  text: string,
  entry: string,
  challenge: string,
): CutoverRecord {
  const o = object(JSON.parse(text));
  if (
    o.format !== recordType ||
    (o.mode !== "create" && o.mode !== "migrate" && o.mode !== "restore") ||
    o.entry !== entry ||
    o.challenge !== challenge
  )
    invalid();
  const issuedAt = string(o.issuedAt);
  const sha256 = string(o.sha256);
  // Check the written day before any timezone conversion or date rollover.
  // Date.parse can ignore a NUL suffix. Match the entire timestamp first.
  const day =
    /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/i.exec(
      issuedAt,
    )?.[1];
  if (
    !day ||
    !Number.isFinite(Date.parse(issuedAt)) ||
    new Date(day).toISOString().slice(0, 10) !== day ||
    !/^[a-f0-9]{64}$/.test(sha256)
  )
    invalid();
  return {
    format: recordType,
    mode: o.mode,
    region: regionId(o.region),
    entry,
    issuedAt,
    sha256,
    challenge,
  };
}

export async function oldBackup(crypto: Crypto, source: Bytes, entry: string) {
  const bytes = JSON.stringify(validatedBytes(source));
  const { paths, handoffClosed } = migration(source, true);
  const shared = handoffClosed
    ? undefined
    : sharedKeys.find((key) => Object.hasOwn(source, key));
  return {
    bytes,
    state:
      paths[entry]?.state ??
      (shared ? normalizeState(string(source[shared]), true) : null),
    sha256: await digest(crypto, bytes),
  };
}

export async function completeArchive(
  crypto: Crypto,
  ledger: Ledger,
): Promise<string> {
  if (ledger.recovery) throw new Error("復旧照合が完了していません。");
  const payload = JSON.stringify(ledger);
  const archive = JSON.stringify({
    format: archiveType,
    payload,
    sha256: await digest(crypto, payload),
  });
  if (new TextEncoder().encode(archive).byteLength > maxPortableArchiveBytes)
    throw new Error(
      "完全復旧用アーカイブの容量上限を超えています。保存の成功にはできません。",
    );
  return archive;
}

async function restoreArchive(crypto: Crypto, text: string): Promise<Ledger> {
  if (new TextEncoder().encode(text).byteLength > maxPortableArchiveBytes)
    invalid();
  const archive = object(JSON.parse(text));
  const payload = string(archive.payload);
  if (
    archive.format !== archiveType ||
    (await digest(crypto, payload)) !== archive.sha256
  )
    invalid();
  return validateLedger(JSON.parse(payload));
}

export async function prepareCutover(
  crypto: Crypto,
  record: CutoverRecord,
  source: Bytes,
  archive?: string,
): Promise<Ledger> {
  const backup = await oldBackup(crypto, source, record.entry);
  if (record.mode === "restore") {
    if (
      Object.keys(source).length ||
      !archive ||
      (await digest(crypto, archive)) !== record.sha256
    )
      invalid();
    const before = await restoreArchive(crypto, archive);
    if (
      record.region === before.region ||
      (before.entry !== record.entry &&
        !Object.hasOwn(before.paths, record.entry))
    )
      invalid();
    // Intentionally close an unconsumed archived offer. We cannot prove that a
    // later lost revision did not already consume it.
    if (before.recovery) invalid();
    const restored: Ledger = {
      ...before,
      region: record.region,
      entry: record.entry,
      handoffClosed: true,
      retiredWitness: [
        ...before.retiredWitness,
        { shared: before.witness, paths: before.pathWitness },
      ],
      witness: {},
      pathWitness: {},
      recovery: null,
    };
    restored.recovery = {
      archiveSha256: record.sha256,
      checkSha256: await recoveryDigest(crypto, restored),
      startup: regionId(record.challenge),
    };
    return restored;
  }
  if (
    archive ||
    backup.sha256 !== record.sha256 ||
    (record.mode === "create") !== (Object.keys(source).length === 0)
  )
    invalid();
  const ready = migration(source, true);
  if (
    record.mode === "migrate" &&
    Object.keys(ready.paths).length &&
    !Object.hasOwn(ready.paths, record.entry)
  )
    invalid();
  return {
    version: 1,
    region: record.region,
    entry: record.entry,
    revision: 1,
    ...ready,
    source,
    witness: source,
    pathWitness: {},
    retiredWitness: [],
    recovery: null,
  };
}

// Ordinary startup must never interpret a newly-created or missing database as
// an approved first use. Only cutover can create it, atomically with the ledger.
function open(
  factory: IDBFactory,
  initialize?: () => Ledger,
): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = factory.open(portableDbName, 1);
    let absent = false;
    let failed = false;
    let error: unknown;
    request.onblocked = () => {
      failed = true;
      reject(new Error(unavailable));
    };
    request.onupgradeneeded = () => {
      const tx = request.transaction;
      if (!tx) {
        failed = true;
        reject(new Error(unavailable));
        return;
      }
      if (failed || !initialize) {
        absent = !failed;
        tx.abort();
        return;
      }
      try {
        const ledger = initialize();
        request.result.createObjectStore(portableStore).add(ledger, rootKey);
      } catch (cause) {
        error = cause;
        tx.abort();
      }
    };
    request.onerror = () => {
      if (absent) resolve(null);
      else reject(error instanceof Error ? error : new Error(unavailable));
    };
    request.onsuccess = () => {
      if (failed) {
        request.result.close();
        return;
      }
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

export function ledgerTransaction<T>(
  db: IDBDatabase,
  writable: boolean,
  run: (root: Ledger) => { result: T; dirty?: boolean },
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = writable
      ? db.transaction(portableStore, "readwrite", { durability: "strict" })
      : db.transaction(portableStore);
    const store = tx.objectStore(portableStore);
    const request = store.get(rootKey);
    let value: T;
    let error: unknown;
    tx.oncomplete = () => resolve(value);
    tx.onabort = () =>
      reject(
        error instanceof Error ? error : (tx.error ?? new Error(unavailable)),
      );
    request.onsuccess = () => {
      try {
        const root = validateLedger(request.result);
        const change = run(root);
        value = change.result;
        if (change.dirty) store.put(root, rootKey);
      } catch (cause) {
        error = cause;
        tx.abort();
      }
    };
  });
}

export async function readPortable(
  factory: IDBFactory,
): Promise<{ db: IDBDatabase; root: Ledger } | null> {
  const db = await open(factory);
  if (!db) return null;
  try {
    return {
      db,
      root: await ledgerTransaction(db, false, (root) => ({ result: root })),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

export async function initializePortable(
  factory: IDBFactory,
  prepared: Ledger,
  storage: Storage,
  source: Bytes,
): Promise<void> {
  const created = { value: false };
  const db = await open(factory, () => {
    if (JSON.stringify(oldPortableBytes(storage)) !== JSON.stringify(source))
      throw new Error(
        "確認中に旧版の保存が変更されました。切り替えていません。",
      );
    created.value = true;
    return prepared;
  });
  db?.close();
  if (!created.value) throw new PortableConflictError(conflict);
}

async function recoveryDigest(crypto: Crypto, root: Ledger): Promise<string> {
  return digest(
    crypto,
    comparableJson(JSON.stringify({ ...root, recovery: null })),
  );
}

export async function verifyRecovered(
  crypto: Crypto,
  root: Ledger,
  startup: string,
): Promise<void> {
  if (
    !root.recovery ||
    root.recovery.startup === startup ||
    (await recoveryDigest(crypto, root)) !== root.recovery.checkSha256
  )
    invalid();
}

export async function activateRecovery(
  db: IDBDatabase,
  crypto: Crypto,
  expected: Ledger,
  startup: string,
  archive: string,
): Promise<void> {
  await verifyRecovered(crypto, expected, startup);
  if ((await digest(crypto, archive)) !== expected.recovery?.archiveSha256)
    invalid();
  await restoreArchive(crypto, archive);
  await ledgerTransaction(db, true, (root) => {
    if (
      !root.recovery ||
      comparableJson(JSON.stringify(root)) !==
        comparableJson(JSON.stringify(expected))
    )
      invalid();
    root.recovery = null;
    return { result: undefined, dirty: true };
  });
}

function witnessFor(root: Ledger, path: string): Bytes {
  return root.pathWitness[path] ?? root.witness;
}

function advance(revision: number): number {
  return integer(revision + 1, 1);
}
function relevant(key: string, path: string) {
  return (
    key === path ||
    key === monthlyPrefix + path ||
    key === HANDOFF_KEY ||
    sharedKeys.includes(key)
  );
}

export class PortablePersistence implements StorageLike {
  readonly write: WriteGate;
  readonly key: string;
  readonly #gate: WriteGate;
  #draft: Ledger | undefined;
  onLegacyChange: (() => void) | undefined;

  constructor(
    private readonly db: IDBDatabase,
    private readonly legacy: Storage,
    href: string,
    locks: LockManager | undefined,
    private snapshot: Ledger,
  ) {
    this.key = fileStateKey(href);
    // One admission gate for every file write. It gives immediate numeric
    // buttons a try-only entrance. Only the IDB transaction decides and commits.
    this.#gate = fileWriteGate(locks);
    this.write = async (run, immediate) => {
      try {
        return await this.#gate(async () => {
          const { result, updated } = await ledgerTransaction(
            this.db,
            true,
            (root) => {
              this.#assertExpected(root);
              if (this.#difference(root))
                throw new Error(
                  "旧版で変更がありました。書き込まずに停止しました。",
                );
              const before = root.revision;
              this.#draft = root;
              try {
                const result = run();
                if (before !== root.revision && this.#difference(root))
                  throw new Error(
                    "確定前に旧版の保存が変更されました。書き込んでいません。",
                  );
                return {
                  result: { result, updated: root },
                  dirty: before !== root.revision,
                };
              } finally {
                this.#draft = undefined;
              }
            },
          );
          this.snapshot = updated;
          return result;
        }, immediate);
      } catch (error) {
        if (this.legacyChange()) this.onLegacyChange?.();
        throw error;
      }
    };
  }

  close() {
    this.db.close();
  }
  revision(): string | null {
    const record = (this.#draft ?? this.snapshot).paths[this.key];
    return record ? String(record.generation) : null;
  }
  getItem(key: string): string | null {
    return key === STORAGE_KEY
      ? ((this.#draft ?? this.snapshot).paths[this.key]?.state ?? null)
      : null;
  }
  setItem(key: string, state: string): void {
    if (key !== STORAGE_KEY || !this.#draft)
      throw new Error("排他外では保存できません。");
    this.#draft.paths[this.key] = {
      generation: advance(this.#draft.paths[this.key]?.generation ?? 0),
      state,
    };
    this.#draft.revision = advance(this.#draft.revision);
  }
  removeItem(): void {
    throw new Error("保存の直接削除には対応していません。");
  }

  #assertExpected(root: Ledger): void {
    if (
      root.recovery !== null ||
      root.region !== this.snapshot.region ||
      root.handoffClosed !== this.snapshot.handoffClosed ||
      root.paths[this.key]?.generation !==
        this.snapshot.paths[this.key]?.generation ||
      root.paths[this.key]?.state !== this.snapshot.paths[this.key]?.state ||
      [
        ...new Set([
          ...Object.keys(witnessFor(root, this.key)),
          ...Object.keys(witnessFor(this.snapshot, this.key)),
        ]),
      ].some(
        (key) =>
          relevant(key, this.key) &&
          witnessFor(root, this.key)[key] !==
            witnessFor(this.snapshot, this.key)[key],
      )
    )
      throw new PortableConflictError(conflict);
  }
  offers(): LegacySnapshot[] {
    if (this.snapshot.handoffClosed || this.snapshot.paths[this.key]) return [];
    return sharedKeys.flatMap((key) => {
      const bytes = this.snapshot.source[key];
      if (bytes === undefined || this.legacy.getItem(key) !== bytes) return [];
      return [{ key, bytes }];
    });
  }
  backup(): string | null {
    return this.snapshot.receipt?.destination === this.key
      ? this.snapshot.receipt.backupJson
      : null;
  }
  inspectLegacyHandoffForRepair(offer: LegacySnapshot) {
    return repository.inspectLegacyHandoffForRepair(offer.bytes);
  }

  async inherit(
    offer: LegacySnapshot,
    repairs?: readonly SocialInsurancePairRepair[],
  ): Promise<void> {
    await this.#gate(async () => {
      this.snapshot = await ledgerTransaction(this.db, true, (root) => {
        this.#assertExpected(root);
        if (root.handoffClosed || root.receipt || root.paths[this.key])
          throw new PortableConflictError(conflict);
        if (
          !sharedKeys.includes(offer.key) ||
          root.source[offer.key] !== offer.bytes ||
          this.legacy.getItem(offer.key) !== offer.bytes ||
          this.#difference(root)
        )
          throw new Error("旧データが変更されました。再読込してください。");
        const backup = repository.normalizeLegacyHandoffJson(
          offer.bytes,
          repairs,
        );
        const verified = repository.normalizeLegacyHandoffJson(
          new TextEncoder().encode(backup),
        );
        if (
          comparableJson(verified) !== comparableJson(backup) ||
          this.#difference(root)
        )
          throw new Error("退避または旧データの照合に失敗しました。");
        root.paths[this.key] = { state: backup, generation: 1 };
        root.receipt = { destination: this.key, backupJson: backup };
        root.handoffClosed = true;
        root.revision = advance(root.revision);
        return { result: root, dirty: true };
      });
    });
  }
  #difference(root: Ledger): LegacyChange | null {
    const current = oldPortableBytes(this.legacy);
    const witness = witnessFor(root, this.key);
    const keys = [
      ...new Set([...Object.keys(current), ...Object.keys(witness)]),
    ]
      .filter((key) => relevant(key, this.key))
      .sort();
    const records = keys.flatMap((key) => {
      const before = witness[key] ?? null;
      const after = current[key] ?? null;
      return before === after
        ? []
        : [
            {
              label:
                key === this.key || key === monthlyPrefix + this.key
                  ? "この場所の旧保存"
                  : key,
              before,
              after,
            },
          ];
    });
    return records.length
      ? {
          records,
          observed: keys.flatMap((key) => [key, current[key] ?? null]),
        }
      : null;
  }
  legacyChange(): LegacyChange | null {
    return this.#difference(this.snapshot);
  }
  async acknowledgeLegacy(change: LegacyChange): Promise<void> {
    await this.#gate(async () => {
      this.snapshot = await ledgerTransaction(this.db, true, (root) => {
        this.#assertExpected(root);
        const current = this.#difference(root);
        const existing = root.paths[this.key];
        if (
          !current ||
          JSON.stringify(change.observed) !== JSON.stringify(current.observed)
        )
          throw new Error(
            "確認中に保存内容が変更されました。再読込してください。",
          );
        const entries: [string, string][] = [];
        for (let i = 0; i < current.observed.length; i += 2) {
          const raw = current.observed[i + 1];
          if (raw !== null)
            entries.push([string(current.observed[i]), string(raw)]);
        }
        root.pathWitness[this.key] = Object.fromEntries(entries);
        if (existing) existing.generation = advance(existing.generation);
        root.revision = advance(root.revision);
        return { result: root, dirty: true };
      });
    });
  }
  readCurrentBackup(): Promise<string> {
    return ledgerTransaction(this.db, false, (root) => {
      this.#assertExpected(root);
      const state = root.paths[this.key]?.state;
      if (!state) throw new Error("退避する新版の保存がありません。");
      return { result: state };
    });
  }
  archive(crypto: Crypto): Promise<string> {
    return ledgerTransaction(this.db, false, (root) => {
      if (root.region !== this.snapshot.region)
        throw new PortableConflictError(conflict);
      return { result: root };
    }).then((root) => completeArchive(crypto, root));
  }
}

export const portableEntry = (href: string): string =>
  fileStateKey(fileLocation(href).href);
