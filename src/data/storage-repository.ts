import { withoutSinglePayments } from "../domain/take-home-bonus-insurance";
import { migrateToCurrentState } from "../domain/migration";
import {
  assertUnchangedUnrepairedPlans,
  cloneState,
  validateAppState,
  type AppState,
} from "../domain/state";
import {
  needsSocialInsuranceRepair,
  repairSocialInsurancePairs,
  SOCIAL_INSURANCE_PAIR_ERROR,
  type SocialInsurancePairRepair,
  type TakeHomePairPolicy,
} from "../domain/take-home-plan";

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
export const MAX_IMPORT_NESTING_DEPTH = 64;
export const STANDARD_JSON_SIZE_LIMIT_ERROR =
  "復元可能なバックアップの容量上限を超えています。標準形式では保存・書き出し・復元できません。";

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function serializeStandardJsonUnchecked(state: AppState): string {
  const normalized =
    state.monthEnds === undefined ? { ...state, monthEnds: [] } : state;
  return JSON.stringify(normalized, null, 2);
}

function assertStandardSize(serialized: string): string {
  if (utf8ByteLength(serialized) > MAX_IMPORT_BYTES) {
    throw new Error(STANDARD_JSON_SIZE_LIMIT_ERROR);
  }
  return serialized;
}

function serializeStandardJson(state: AppState): string {
  validateAppState(state);
  return assertStandardSize(serializeStandardJsonUnchecked(state));
}

export const LEGACY_TAKE_HOME_REPAIR_REQUIRED =
  "旧保存は変更していません。手取り画面で不整合のある全プランを明示修復するか、確認済みバックアップから復旧してください。";

/**
 * The input has already passed JSON.parse and saved-state validation. Walk
 * complete values to retain exact plan slices, including JSON numbers the
 * application does not understand and cannot re-serialize without rounding.
 */
function savedTakeHomePlanSources(bytes: string): Map<string, string> {
  const tokens = bytes.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s{}[\]:,"]+/gu);
  const next = (): RegExpExecArray => {
    const token = tokens.next().value;
    if (!token) throw new Error(SOCIAL_INSURANCE_PAIR_ERROR);
    return token;
  };
  const valueEnd = (start: RegExpExecArray): number => {
    let token = start;
    let depth = 0;
    do {
      if (token[0] === "[" || token[0] === "{") depth += 1;
      if (token[0] === "]" || token[0] === "}") depth -= 1;
      if (depth > 0) token = next();
    } while (depth > 0);
    return token.index + token[0].length;
  };
  const expectToken = (value: string): void => {
    if (next()[0] !== value) throw new Error(SOCIAL_INSURANCE_PAIR_ERROR);
  };
  let plans = new Map<string, string>();
  expectToken("{");
  let key = next();
  while (key[0] !== "}") {
    expectToken(":");
    const start = next();
    if (JSON.parse(key[0]) === "takeHomePlans") {
      if (start[0] !== "[") throw new Error(SOCIAL_INSURANCE_PAIR_ERROR);
      plans = new Map();
      let item = next();
      while (item[0] !== "]") {
        const raw = bytes.slice(item.index, valueEnd(item));
        const plan = JSON.parse(raw) as { id: string };
        plans.set(plan.id, raw);
        item = next();
        if (item[0] === ",") item = next();
      }
    } else {
      valueEnd(start);
    }
    key = next();
    if (key[0] === ",") key = next();
  }
  return plans;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  revision?(): string | null;
  isLegacyRead?(): boolean;
}

export interface PreparedImport {
  readonly preview: Readonly<AppState>;
  readonly serialized: string;
}

export type MigrationHook = (value: unknown) => unknown;

export type MigrationSaveFailureReason = "rejected" | "write-failed";
export type CurrentKeyStateAfterFailure = "unchanged" | "unknown";

export interface MigrationSaveFailure {
  readonly reason: MigrationSaveFailureReason;
  readonly error: unknown;
  readonly currentKeyState: CurrentKeyStateAfterFailure;
}

export type LoadResult =
  | {
      readonly status: "empty";
      readonly state: null;
      readonly sourceKey: null;
      readonly persisted: false;
    }
  | {
      readonly status: "current";
      readonly state: AppState;
      readonly sourceKey: typeof STORAGE_KEY;
      readonly persisted: true;
    }
  | {
      readonly status: "migrated";
      readonly state: AppState;
      readonly sourceKey: string;
      readonly persisted: true;
    }
  | {
      readonly status: "migrated-unsaved";
      readonly state: AppState;
      readonly sourceKey: string;
      readonly persisted: false;
      readonly saveFailure?: MigrationSaveFailure;
    };

export const LEGACY_STORAGE_KEYS = [
  SCHEMA_VERSION_9_STORAGE_KEY,
  SCHEMA_VERSION_8_STORAGE_KEY,
  SCHEMA_VERSION_7_STORAGE_KEY,
  SCHEMA_VERSION_6_STORAGE_KEY,
  SCHEMA_VERSION_5_STORAGE_KEY,
  SCHEMA_VERSION_4_STORAGE_KEY,
  SCHEMA_VERSION_3_STORAGE_KEY,
  PREVIOUS_STORAGE_KEY,
  LEGACY_STORAGE_KEY,
] as const;

function assertNoDangerousKeys(value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  const ancestors = new Set<object>();
  const verifiedSubtreeHeight = new WeakMap<object, number>();
  const stack: Array<{
    node: object;
    depth: number;
    keys: string[] | null;
    index: number;
    maxChildHeight: number;
  }> = [];

  const enterNode = (
    node: object,
    depth: number,
    parent: (typeof stack)[number] | undefined,
  ): void => {
    if (ancestors.has(node)) {
      throw new Error("invalid JSON structure: circular reference");
    }
    if (depth > MAX_IMPORT_NESTING_DEPTH) {
      throw new Error("invalid JSON structure: nesting depth exceeds limit");
    }
    const cachedHeight = verifiedSubtreeHeight.get(node);
    if (cachedHeight !== undefined) {
      if (depth + cachedHeight > MAX_IMPORT_NESTING_DEPTH) {
        throw new Error("invalid JSON structure: nesting depth exceeds limit");
      }
      if (parent && cachedHeight + 1 > parent.maxChildHeight) {
        parent.maxChildHeight = cachedHeight + 1;
      }
      return;
    }
    ancestors.add(node);
    stack.push({
      node,
      depth,
      keys: Array.isArray(node) ? null : Object.keys(node),
      index: 0,
      maxChildHeight: 0,
    });
  };

  enterNode(value, 0, undefined);

  while (stack.length > 0) {
    const top = stack[stack.length - 1];
    if (!top) break;

    if (top.keys === null) {
      const items = top.node as unknown[];
      if (top.index >= items.length) {
        stack.pop();
        ancestors.delete(top.node);
        verifiedSubtreeHeight.set(top.node, top.maxChildHeight);
        const parent = stack[stack.length - 1];
        if (parent && top.maxChildHeight + 1 > parent.maxChildHeight) {
          parent.maxChildHeight = top.maxChildHeight + 1;
        }
        continue;
      }
      const item = items[top.index++];
      if (typeof item === "object" && item !== null) {
        enterNode(item, top.depth + 1, top);
      }
      continue;
    }

    if (top.index >= top.keys.length) {
      stack.pop();
      ancestors.delete(top.node);
      verifiedSubtreeHeight.set(top.node, top.maxChildHeight);
      const parent = stack[stack.length - 1];
      if (parent && top.maxChildHeight + 1 > parent.maxChildHeight) {
        parent.maxChildHeight = top.maxChildHeight + 1;
      }
      continue;
    }

    const key = top.keys[top.index++];
    if (key === undefined) continue;
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      throw new Error(`unsafe import key: ${key}`);
    }
    const child = (top.node as Record<string, unknown>)[key];
    if (typeof child === "object" && child !== null) {
      enterNode(child, top.depth + 1, top);
    }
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

interface ObservedRepair {
  bytes: string;
  state: AppState;
  legacyKey: string | null;
}

export class StorageRepository {
  readonly #storage: StorageLike;
  readonly #migrationHook: MigrationHook;
  readonly #previews = new WeakMap<PreparedImport, string | null>();
  #observedRepair: ObservedRepair | undefined;
  #pendingRepairWrite:
    { bytes: string; after: ObservedRepair | undefined } | undefined;

  requiresLegacyTakeHomeRepair(): boolean {
    return (this.#observedRepair?.legacyKey ?? null) !== null;
  }

  constructor(
    storage: StorageLike,
    migrationHook: MigrationHook = (value) => value,
    private readonly allowMonthEndRestore = true,
  ) {
    this.#storage = storage;
    this.#migrationHook = migrationHook;
  }

  load(): AppState | null {
    return this.loadWithStatus().state;
  }

  loadWithStatus(): LoadResult {
    const current = this.#storage.getItem(STORAGE_KEY);
    this.#observedRepair = undefined;
    this.#pendingRepairWrite = undefined;
    if (current !== null) {
      const legacyRead = this.#storage.isLegacyRead?.();
      const state = this.#readSaved(current, legacyRead ? STORAGE_KEY : null);
      if (legacyRead) {
        return {
          status: "migrated-unsaved",
          state,
          sourceKey: STORAGE_KEY,
          persisted: false,
        };
      }
      return {
        status: "current",
        state,
        sourceKey: STORAGE_KEY,
        persisted: true,
      };
    }
    for (const key of LEGACY_STORAGE_KEYS) {
      const legacy = this.#storage.getItem(key);
      if (legacy === null) continue;
      const migrated = this.#readSaved(legacy, key);
      const saveFailure = this.#tryPersistMigrated(migrated);
      if (saveFailure === null) {
        return {
          status: "migrated",
          state: cloneState(migrated),
          sourceKey: key,
          persisted: true,
        };
      }
      return {
        status: "migrated-unsaved",
        state: cloneState(migrated),
        sourceKey: key,
        persisted: false,
        saveFailure,
      };
    }
    return {
      status: "empty",
      state: null,
      sourceKey: null,
      persisted: false,
    };
  }

  // Same precedence and validation as load(), without migration persistence
  // or any change to the repair observation held by this repository.
  #peekSaved(): AppState | null {
    for (const key of [STORAGE_KEY, ...LEGACY_STORAGE_KEYS]) {
      const bytes = this.#storage.getItem(key);
      if (bytes !== null)
        return this.#parseAndValidate(bytes, "preserve-saved-pair");
    }
    return null;
  }

  // Durable data has no per-file import limit. Never run migration writes or
  // change the repair observation when inspecting a selected snapshot.
  inspectSaved(
    bytes: string,
    pairPolicy: TakeHomePairPolicy = "strict",
  ): AppState {
    return this.#parseAndValidate(bytes, pairPolicy);
  }

  #readSaved(bytes: string, legacyKey: string | null): AppState {
    const state = this.#parseAndValidate(bytes, "preserve-saved-pair");
    if (state.takeHomePlans.some(needsSocialInsuranceRepair)) {
      this.#observedRepair = { bytes, state: cloneState(state), legacyKey };
    }
    return state;
  }

  #checkPendingRepairWrite(): void {
    const pending = this.#pendingRepairWrite;
    if (!pending) return;
    // An IndexedDB transaction can still abort after staging a write.
    if (this.#storage.getItem(STORAGE_KEY) === pending.bytes)
      this.#observedRepair = pending.after;
    this.#pendingRepairWrite = undefined;
  }

  save(state: AppState, explicitTakeHomeRepair = false): void {
    this.#checkPendingRepairWrite();
    const previous = this.#observedRepair;
    if (previous) {
      const source = previous.legacyKey ?? STORAGE_KEY;
      if (
        this.#storage.getItem(source) !== previous.bytes ||
        (source !== STORAGE_KEY && this.#storage.getItem(STORAGE_KEY) !== null)
      )
        throw new Error(
          "保存内容が変更されました。再読込して確認してください。",
        );
      assertUnchangedUnrepairedPlans(previous.state, state);
    }
    const hasUnrepaired = state.takeHomePlans.some(needsSocialInsuranceRepair);
    if (
      this.requiresLegacyTakeHomeRepair() &&
      (!explicitTakeHomeRepair || hasUnrepaired)
    )
      throw new Error(LEGACY_TAKE_HOME_REPAIR_REQUIRED);
    let serialized: string;
    if (hasUnrepaired) {
      if (!previous) throw new Error(SOCIAL_INSURANCE_PAIR_ERROR);
      validateAppState(state, "preserve-saved-pair");
      const savedPlans = savedTakeHomePlanSources(previous.bytes);
      const { takeHomePlans, ...rest } = state;
      const plans = takeHomePlans.map((plan) => {
        if (!needsSocialInsuranceRepair(plan)) return JSON.stringify(plan);
        const original = savedPlans.get(plan.id);
        if (original === undefined)
          throw new Error(SOCIAL_INSURANCE_PAIR_ERROR);
        return original;
      });
      const payload = { ...rest, monthEnds: state.monthEnds ?? [] };
      serialized =
        JSON.stringify(payload).slice(0, -1) +
        ',"takeHomePlans":[' +
        plans.join(",") +
        "]}";
      assertStandardSize(serialized);
      assertStandardSize(serializeStandardJsonUnchecked(state));

      // A historical raw plan can omit identity fields and read them from
      // its member. Refuse a save if replay with the new member would change
      // that plan. The person may repair the plan before editing the profile.
      const replay = this.#parseAndValidate(serialized, "preserve-saved-pair");
      assertUnchangedUnrepairedPlans(state, replay);
    } else {
      serialized = this.#assertSavable(state);
    }
    this.#setAtomically(STORAGE_KEY, serialized);
    if (previous?.legacyKey) {
      // Legacy-key recovery is committed through the web storage gate.
      this.#observedRepair = undefined;
    } else if (previous) {
      this.#pendingRepairWrite = {
        bytes: serialized,
        after: hasUnrepaired
          ? { bytes: serialized, state: cloneState(state), legacyKey: null }
          : undefined,
      };
    }
  }

  #assertSavable(state: AppState): string {
    serializeStandardJson(state);
    return JSON.stringify(state);
  }

  #tryPersistMigrated(state: AppState): MigrationSaveFailure | null {
    let serialized: string;
    try {
      serialized = this.#assertSavable(state);
    } catch (error) {
      return {
        reason: "rejected",
        error,
        currentKeyState: this.#checkCurrentKeyState(null),
      };
    }
    let before: string | null;
    try {
      before = this.#storage.getItem(STORAGE_KEY);
    } catch (error) {
      return {
        reason: "write-failed",
        error,
        currentKeyState: "unknown",
      };
    }
    if (before !== null) {
      return {
        reason: "rejected",
        error: new Error("current storage key appeared before migration save"),
        currentKeyState: "unknown",
      };
    }
    try {
      this.#storage.setItem(STORAGE_KEY, serialized);
      return null;
    } catch (error) {
      // Matching bytes cannot distinguish this write from a concurrent writer.
      return {
        reason: "write-failed",
        error,
        currentKeyState: this.#checkCurrentKeyState(null),
      };
    }
  }

  #checkCurrentKeyState(expected: string | null): CurrentKeyStateAfterFailure {
    try {
      return this.#storage.getItem(STORAGE_KEY) === expected
        ? "unchanged"
        : "unknown";
    } catch {
      return "unknown";
    }
  }

  export(state: AppState): string {
    return serializeStandardJson(state);
  }

  // Legacy handoff checks the actual input and compact backup, not pretty JSON.
  normalizeLegacyHandoffJson(
    bytes: string | Uint8Array,
    repairs?: readonly SocialInsurancePairRepair[],
  ): string {
    if (!repairs) return JSON.stringify(this.#parseImportBytes(bytes));
    const saved = this.inspectLegacyHandoffForRepair(bytes);
    const repaired = {
      ...saved,
      takeHomePlans: repairSocialInsurancePairs(saved.takeHomePlans, repairs),
    };
    validateAppState(repaired);
    return assertStandardSize(JSON.stringify(repaired));
  }

  inspectLegacyHandoffForRepair(bytes: string | Uint8Array): AppState {
    return this.#parseImportBytes(bytes, "preserve-saved-pair");
  }

  prepareImport(bytes: string | Uint8Array): PreparedImport {
    const state = withoutSinglePayments(this.#parseImportBytes(bytes));
    serializeStandardJson(state);
    const prepared = Object.freeze({
      preview: Object.freeze(cloneState(state)),
      serialized: JSON.stringify(state),
    });
    if (this.#storage.revision)
      this.#previews.set(prepared, this.#storage.revision());
    return prepared;
  }

  #parseImportBytes(
    bytes: string | Uint8Array,
    pairPolicy: TakeHomePairPolicy = "strict",
  ): AppState {
    const byteLength =
      typeof bytes === "string" ? utf8ByteLength(bytes) : bytes.byteLength;
    if (byteLength > MAX_IMPORT_BYTES)
      throw new Error("import exceeds size limit");
    const serialized =
      typeof bytes === "string"
        ? bytes
        : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return this.#parseAndValidate(serialized, pairPolicy);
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
        (this.#peekSaved()?.monthEnds?.length ?? 0) > 0)
    )
      throw new Error("この環境では月末実績を含む保存を復元できません。");
    const serialized = this.#assertSavable(state);
    this.#setAtomically(STORAGE_KEY, serialized);
    if (this.#observedRepair?.legacyKey) this.#observedRepair = undefined;
    else if (this.#observedRepair)
      this.#pendingRepairWrite = { bytes: serialized, after: undefined };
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

  #parseAndValidate(
    serialized: string,
    pairPolicy: TakeHomePairPolicy = "strict",
  ): AppState {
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
    return migrateToCurrentState(prepared, pairPolicy);
  }
}
