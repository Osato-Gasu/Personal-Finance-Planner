import { migrateToCurrentState } from "../domain/migration";
import { cloneState, validateAppState, type AppState } from "../domain/state";

export const STORAGE_KEY = "personal-finance-planner:state:v10";
export const SCHEMA_VERSION_9_STORAGE_KEY = "personal-finance-planner:state:v9";
export const SCHEMA_VERSION_8_STORAGE_KEY = "personal-finance-planner:state:v8";
export const SCHEMA_VERSION_7_STORAGE_KEY = "personal-finance-planner:state:v7";
export const SCHEMA_VERSION_6_STORAGE_KEY = "personal-finance-planner:state:v6";
export const SCHEMA_VERSION_5_STORAGE_KEY = "personal-finance-planner:state:v5";
export const SCHEMA_VERSION_4_STORAGE_KEY = "personal-finance-planner:state:v4";
export const SCHEMA_VERSION_3_STORAGE_KEY = "personal-finance-planner:state:v3";
export const PREVIOUS_STORAGE_KEY = "personal-finance-planner:state:v2";
export const LEGACY_STORAGE_KEY = "personal-finance-planner:state:v1";
export const MAX_IMPORT_BYTES = 1_000_000;
const STANDARD_JSON_SIZE_LIMIT_ERROR =
  "復元可能なバックアップの容量上限を超えています。標準形式では保存・書き出し・復元できません。";

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function serializeStandardJson(state: AppState): string {
  validateAppState(state);
  const normalized =
    state.monthEnds === undefined ? { ...state, monthEnds: [] } : state;
  const serialized = JSON.stringify(normalized, null, 2);
  if (utf8ByteLength(serialized) > MAX_IMPORT_BYTES) {
    throw new Error(STANDARD_JSON_SIZE_LIMIT_ERROR);
  }
  return serialized;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  revision?(): string | null;
}

export interface PreparedImport {
  readonly preview: Readonly<AppState>;
  readonly serialized: string;
}

export type MigrationHook = (value: unknown) => unknown;

function assertNoDangerousKeys(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) assertNoDangerousKeys(item);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  for (const key of Object.keys(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      throw new Error(`unsafe import key: ${key}`);
    }
    assertNoDangerousKeys((value as Record<string, unknown>)[key]);
  }
}

function assertImportEnvelope(value: unknown): void {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("state must be an object");
  }
  const schemaVersion = (value as Record<string, unknown>).schemaVersion;
  if (
    typeof schemaVersion !== "number" ||
    !Number.isSafeInteger(schemaVersion)
  ) {
    throw new Error("schemaVersion must be an integer");
  }
}

export class StorageRepository {
  readonly #storage: StorageLike;
  readonly #migrationHook: MigrationHook;
  readonly #previews = new WeakMap<PreparedImport, string | null>();

  constructor(
    storage: StorageLike,
    migrationHook: MigrationHook = (value) => value,
    private readonly allowMonthEndRestore = true,
  ) {
    this.#storage = storage;
    this.#migrationHook = migrationHook;
  }

  load(): AppState | null {
    const current = this.#storage.getItem(STORAGE_KEY);
    if (current !== null) return this.#parseAndValidate(current);
    const version9 = this.#storage.getItem(SCHEMA_VERSION_9_STORAGE_KEY);
    if (version9 !== null) {
      const migrated = this.#parseAndValidate(version9);
      this.save(migrated);
      return cloneState(migrated);
    }
    const version8 = this.#storage.getItem(SCHEMA_VERSION_8_STORAGE_KEY);
    if (version8 !== null) {
      const migrated = this.#parseAndValidate(version8);
      this.save(migrated);
      return cloneState(migrated);
    }
    const version7 = this.#storage.getItem(SCHEMA_VERSION_7_STORAGE_KEY);
    if (version7 !== null) {
      const migrated = this.#parseAndValidate(version7);
      this.save(migrated);
      return cloneState(migrated);
    }
    const version6 = this.#storage.getItem(SCHEMA_VERSION_6_STORAGE_KEY);
    if (version6 !== null) {
      const migrated = this.#parseAndValidate(version6);
      this.save(migrated);
      return cloneState(migrated);
    }
    const version5 = this.#storage.getItem(SCHEMA_VERSION_5_STORAGE_KEY);
    if (version5 !== null) {
      const migrated = this.#parseAndValidate(version5);
      this.save(migrated);
      return cloneState(migrated);
    }
    const version4 = this.#storage.getItem(SCHEMA_VERSION_4_STORAGE_KEY);
    if (version4 !== null) {
      const migrated = this.#parseAndValidate(version4);
      this.save(migrated);
      return cloneState(migrated);
    }
    const version3 = this.#storage.getItem(SCHEMA_VERSION_3_STORAGE_KEY);
    if (version3 !== null) {
      const migrated = this.#parseAndValidate(version3);
      this.save(migrated);
      return cloneState(migrated);
    }
    const previous = this.#storage.getItem(PREVIOUS_STORAGE_KEY);
    if (previous !== null) {
      const migrated = this.#parseAndValidate(previous);
      this.save(migrated);
      return cloneState(migrated);
    }
    const legacy = this.#storage.getItem(LEGACY_STORAGE_KEY);
    if (legacy === null) return null;
    const migrated = this.#parseAndValidate(legacy);
    this.save(migrated);
    return cloneState(migrated);
  }

  save(state: AppState): void {
    serializeStandardJson(state);
    this.#setAtomically(STORAGE_KEY, JSON.stringify(state));
  }

  export(state: AppState): string {
    return serializeStandardJson(state);
  }

  prepareImport(bytes: string | Uint8Array): PreparedImport {
    const byteLength =
      typeof bytes === "string" ? utf8ByteLength(bytes) : bytes.byteLength;
    if (byteLength > MAX_IMPORT_BYTES)
      throw new Error("import exceeds size limit");
    const serialized =
      typeof bytes === "string"
        ? bytes
        : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const state = this.#parseAndValidate(serialized);
    serializeStandardJson(state);
    const prepared = Object.freeze({
      preview: Object.freeze(cloneState(state)),
      serialized: JSON.stringify(state),
    });
    if (this.#storage.revision)
      this.#previews.set(prepared, this.#storage.revision());
    return prepared;
  }

  commitImport(prepared: PreparedImport): AppState {
    const state = this.#parseAndValidate(prepared.serialized);
    if (
      this.#storage.revision &&
      (!this.#previews.has(prepared) ||
        this.#previews.get(prepared) !== this.#storage.revision())
    )
      throw new Error(
        "プレビュー後に保存が変更されました。選び直してください。",
      );
    if (
      !this.allowMonthEndRestore &&
      ((state.monthEnds?.length ?? 0) > 0 ||
        (this.load()?.monthEnds?.length ?? 0) > 0)
    )
      throw new Error("この環境では月末実績を含む保存を復元できません。");
    this.save(state);
    return cloneState(state);
  }

  #setAtomically(key: string, serialized: string): void {
    const before = this.#storage.getItem(key);
    try {
      this.#storage.setItem(key, serialized);
    } catch (error) {
      try {
        if (this.#storage.getItem(key) !== before) {
          if (before === null) this.#storage.removeItem(key);
          else this.#storage.setItem(key, before);
        }
      } catch {
        // Preserve the original write error; browser storage normally fails
        // before mutation, while test storage verifies byte restoration.
      }
      throw error;
    }
  }

  #parseAndValidate(serialized: string): AppState {
    let parsed: unknown;
    try {
      parsed = JSON.parse(serialized) as unknown;
    } catch {
      throw new Error("invalid JSON");
    }
    assertNoDangerousKeys(parsed);
    assertImportEnvelope(parsed);
    const prepared = this.#migrationHook(parsed);
    assertNoDangerousKeys(prepared);
    return migrateToCurrentState(prepared);
  }
}
