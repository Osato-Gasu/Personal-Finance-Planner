import { describe, expect, it } from "vitest";
import { Store } from "../src/app/store";
import { createInitialState } from "../src/domain/state";
import {
  fileStateKey,
  HANDOFF_KEY,
  type WriteGate,
} from "../src/data/file-storage";
import {
  completeArchive,
  oldBackup,
  prepareCutover,
  readCutoverRecord,
  validateLedger,
  type CutoverRecord,
} from "../src/data/portable-storage";

const key = fileStateKey("file:///C:/Finance/a.html");
const other = fileStateKey("file:///C:/Finance/b.html");
const state = JSON.stringify(createInitialState());
const old = "personal-finance-planner:state:v10";
const record = (
  mode: CutoverRecord["mode"],
  sha256: string,
  entry = key,
  region = "synthetic-region-1",
): CutoverRecord => ({
  format: "personal-finance-planner:cutover-record:v1",
  mode,
  entry,
  sha256,
  region,
  challenge: "the-current-challenge",
  issuedAt: "2026-12-06T01:00:00Z",
});
const hash = async (bytes: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bytes)),
    ),
  )
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

describe("TASK-057 cutover and complete archive", () => {
  it.each([
    "2026-04-30T00:00Z\u0000garbage",
    "2026-02-29T00:00:00Z",
    "2026-04-31T23:00:00-03:00",
    "12/06/2026",
    "2026",
    "2026-12-06",
  ])("rejects invalid cutover issuance %s", (issuedAt) => {
    const approval = { ...record("create", "a".repeat(64)), issuedAt };
    expect(() =>
      readCutoverRecord(JSON.stringify(approval), key, approval.challenge),
    ).toThrow();
  });

  it.each([
    "2024-02-29T00:00:00.000Z",
    "2024-03-01T00:30:00+09:00",
    "2024-02-29T23:30-0300",
  ])("preserves cutover issuance %s", (issuedAt) => {
    const approval = { ...record("restore", "a".repeat(64)), issuedAt };
    expect(
      readCutoverRecord(JSON.stringify(approval), key, approval.challenge),
    ).toEqual(approval);
  });
  it("has no implicit initial authorization and rejects a replayed record", async () => {
    const approval = record("create", await hash("{}"));
    expect(
      readCutoverRecord(JSON.stringify(approval), key, approval.challenge),
    ).toEqual(approval);
    expect(() =>
      readCutoverRecord(JSON.stringify(approval), key, "next-screen"),
    ).toThrow();
    expect(() =>
      readCutoverRecord(JSON.stringify(approval), other, approval.challenge),
    ).toThrow();
    await expect(
      prepareCutover(crypto, approval, { [old]: state }),
    ).rejects.toThrow();
  });

  it("keeps the pre-existing receipt, monthly generation, and lower priority bytes", async () => {
    const source = {
      [old]: state,
      [HANDOFF_KEY]: JSON.stringify({ destination: key, backupJson: state }),
      [key]: state,
      [other]: state,
      ["personal-finance-planner:monthly:v1:" + key]: JSON.stringify({
        generation: 8,
        state,
        legacy: [state, state, state, ...Array<null>(9).fill(null)],
      }),
    };
    const before = structuredClone(source);
    const backup = await oldBackup(crypto, source, key);
    const ledger = await prepareCutover(
      crypto,
      record("migrate", backup.sha256),
      source,
    );
    expect(source).toEqual(before);
    expect(ledger.source).toEqual(before);
    expect(ledger.paths[key]?.generation).toBe(8);
    expect(ledger.paths[other]?.generation).toBe(1);
    expect(ledger.receipt?.backupJson).toBe(state);
    expect(ledger.handoffClosed).toBe(true);
    expect(() =>
      validateLedger({ ...ledger, receipt: null, handoffClosed: false }),
    ).toThrow();
    expect(() =>
      validateLedger({
        ...ledger,
        paths: { ...ledger.paths, [key]: { state, generation: 7 } },
      }),
    ).toThrow();
  });

  it("keeps the normalized historical state until the generation advances", async () => {
    const initial = createInitialState();
    const historical = {
      ...initial,
      lifePlan: { ...initial.lifePlan, startingLiquidAssetsYen: 12345 },
    };
    const source = {
      ["personal-finance-planner:monthly:v1:" + key]: JSON.stringify({
        generation: 8,
        state: JSON.stringify(historical),
        legacy: Array<null>(12).fill(null),
      }),
    };
    const backup = await oldBackup(crypto, source, key);
    const ledger = await prepareCutover(
      crypto,
      record("migrate", backup.sha256),
      source,
    );
    const reordered = JSON.stringify(
      Object.fromEntries(Object.entries(historical).reverse()),
    );
    expect(() =>
      validateLedger({
        ...ledger,
        paths: { [key]: { state: reordered, generation: 8 } },
      }),
    ).not.toThrow();
    const updated = {
      ...ledger,
      revision: 2,
      paths: { [key]: { state, generation: 9 } },
    };
    expect(validateLedger(updated)).toEqual(updated);
    expect(() =>
      validateLedger({ ...ledger, paths: { [key]: { state, generation: 8 } } }),
    ).toThrow();
  });

  it("backs up consumed shared data only as raw records for an unsaved path", async () => {
    const shared = JSON.stringify(createInitialState(), null, 2);
    const unconsumed = await oldBackup(crypto, { [old]: shared }, other);
    expect(JSON.parse(unconsumed.state ?? "null")).toEqual(JSON.parse(state));

    const source = {
      [old]: shared,
      [HANDOFF_KEY]: JSON.stringify({ destination: key, backupJson: state }),
    };
    const backup = await oldBackup(crypto, source, other);
    expect(backup.state).toBeNull();
    expect(JSON.parse(backup.bytes)).toEqual(source);
    expect(backup.sha256).toBe(await hash(backup.bytes));
  });

  it("rejects changed legacy witness, unrecognized paths, and broken state", async () => {
    const source = {
      [key]: state,
      ["personal-finance-planner:monthly:v1:" + key]: JSON.stringify({
        generation: 8,
        state,
        legacy: Array(12).fill(null),
      }),
    };
    await expect(oldBackup(crypto, source, key)).rejects.toThrow(
      "旧版の照合記録に差",
    );
    await expect(oldBackup(crypto, { [key]: "broken" }, key)).rejects.toThrow();
    const backed = await oldBackup(crypto, { [other]: state }, key);
    await expect(
      prepareCutover(crypto, record("migrate", backed.sha256), {
        [other]: state,
      }),
    ).rejects.toThrow();
  });

  it("restores an exact verified payload and retains the former witness", async () => {
    const src = { [key]: state };
    const backed = await oldBackup(crypto, src, key);
    const oldLedger = await prepareCutover(
      crypto,
      record("migrate", backed.sha256),
      src,
    );
    const archive = await completeArchive(crypto, oldLedger);
    const approval = record(
      "restore",
      await hash(archive),
      key,
      "clean-region-2",
    );
    const restored = await prepareCutover(crypto, approval, {}, archive);
    expect(restored.paths).toEqual(oldLedger.paths);
    expect(restored.source).toEqual(oldLedger.source);
    expect(restored.revision).toBe(oldLedger.revision);
    expect(restored.retiredWitness).toEqual([
      { shared: oldLedger.witness, paths: oldLedger.pathWitness },
    ]);
    expect(restored.recovery?.archiveSha256).toBe(approval.sha256);
    expect(restored.handoffClosed).toBe(true);
    expect(restored.witness).toEqual({});
    await expect(
      prepareCutover(crypto, approval, src, archive),
    ).rejects.toThrow();
    await expect(prepareCutover(crypto, approval, {}, state)).rejects.toThrow();
    const modified = archive.replace(
      "portable-archive:v1",
      "portable-archive:v2",
    );
    await expect(
      prepareCutover(
        crypto,
        record("restore", await hash(modified), key, "clean-region-2"),
        {},
        modified,
      ),
    ).rejects.toThrow();
    expect(() =>
      validateLedger({
        ...restored,
        paths: { [key]: { generation: 0, state } },
      }),
    ).toThrow();
  });
});

describe("TASK-057 committed UI state", () => {
  it("publishes after the durable boundary and keeps old state on abort", async () => {
    let continueWrite: () => void = () => {};
    let abort = true;
    const gate: WriteGate = async (write) => {
      const value = write();
      await new Promise<void>((resolve) => {
        continueWrite = resolve;
      });
      if (abort) throw new Error("write refused");
      return value;
    };
    const store = new Store(
      createInitialState(),
      { save() {} },
      undefined,
      gate,
      true,
    );
    const seen: string[] = [];
    store.subscribe((value) => seen.push(value.activeRoute));
    const first = store.dispatchFromUi({ type: "navigate", route: "budget" });
    expect(seen).toEqual([]);
    expect(store.getState().activeRoute).not.toBe("budget");
    continueWrite();
    await expect(first).rejects.toThrow("write refused");
    expect(store.getSaveGeneration()).toBe(0);
    expect(seen).toEqual([]);
    abort = false;
    const second = store.dispatchFromUi({ type: "navigate", route: "budget" });
    expect(seen).toEqual([]);
    continueWrite();
    await second;
    expect(seen).toEqual(["budget"]);
    expect(store.getSaveGeneration()).toBe(1);
  });

  it("does not apply standard JSON byte limit to existing oversized durable state in completeArchive", async () => {
    const oversized = createInitialState();
    const self = oversized.members[0];
    if (!self) throw new Error("initial self is missing");
    self.displayName = "a".repeat(1_050_000);
    const serialized = JSON.stringify(oversized);
    const ledger = {
      version: 1 as const,
      region: "region-1234567890",
      entry: key,
      revision: 1,
      paths: {
        [key]: { state: serialized, generation: 1 },
      },
      receipt: null,
      handoffClosed: false,
      source: {},
      witness: {},
      pathWitness: {},
      retiredWitness: [],
      recovery: null,
    };
    const validated = validateLedger(ledger);
    const archive = await completeArchive(crypto, validated);
    expect(archive.length).toBeGreaterThan(1_000_000);
  });

  it("preserves legacy handoff receipt whose compact JSON is under 1MB but formatted JSON exceeds 1MB", async () => {
    const stateObj = createInitialState();
    const self = stateObj.members[0];
    if (!self) throw new Error("initial self is missing");
    self.displayName = "X";
    const formattedBase = new TextEncoder().encode(
      JSON.stringify(stateObj, null, 2),
    ).byteLength;
    self.displayName = "X" + "a".repeat(1_000_001 - formattedBase);
    const compact = JSON.stringify(stateObj);
    expect(new TextEncoder().encode(compact).byteLength).toBeLessThanOrEqual(
      1_000_000,
    );
    expect(
      new TextEncoder().encode(JSON.stringify(stateObj, null, 2)).byteLength,
    ).toBeGreaterThan(1_000_000);

    const source = {
      [HANDOFF_KEY]: JSON.stringify({ destination: key, backupJson: compact }),
    };
    const backup = await oldBackup(crypto, source, key);
    expect(backup.state).toBeTruthy();

    const ledger = await prepareCutover(
      crypto,
      record("migrate", backup.sha256, key),
      source,
    );
    const validated = validateLedger(ledger);
    const archive = await completeArchive(crypto, validated);
    const archiveSha = Array.from(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(archive),
        ),
      ),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
    const restored = await prepareCutover(
      crypto,
      {
        ...record("restore", archiveSha, key),
        region: "region-restored-123456",
      },
      {},
      archive,
    );
    expect(restored.receipt?.backupJson).toBe(compact);
  });
});
