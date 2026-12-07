import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NumericStepStore,
  numericStepRoute,
  STEP_DB,
  STEP_DEADLINE,
  STEP_STORE,
  type Result,
} from "../src/app/numeric-step-store";

type Callback = (() => void) | null;
class Trigger {
  onsuccess: Callback = null;
  onblocked: Callback = null;
  onerror: Callback = null;
  onupgradeneeded: ((event: { oldVersion: number }) => void) | null = null;
  result: unknown;
  error = new Error("synthetic failure");
  transaction?: { abort: () => void };
}
class Transaction {
  onabort: Callback = null;
  oncomplete: Callback = null;
  get = new Trigger();
  request = new Trigger();
  writes: unknown[][] = [];
  abort = vi.fn<() => void>();
  objectStore(name: string) {
    expect(name).toBe(STEP_STORE);
    return {
      getKey: () => this.get,
      put: (...args: unknown[]) => {
        this.writes.push(args);
        return this.request;
      },
      delete: (...args: unknown[]) => {
        this.writes.push(args);
        return this.request;
      },
      openCursor: () => this.get,
    };
  }
}
function fixture() {
  let allowed = true;
  let listed: { name: string; version: number }[] = [];
  let clock = 0;
  const opens: Trigger[] = [];
  const reads: Transaction[] = [];
  const writes: Transaction[] = [];
  const upgrades = vi.fn<() => void>();
  const db = {
    version: 1,
    objectStoreNames: {
      length: 1,
      contains: (name: string) => name === STEP_STORE,
    },
    createObjectStore: upgrades,
    close: vi.fn<() => void>(),
    onversionchange: null as Callback,
    transaction(name: string, mode: string) {
      expect(name).toBe(STEP_STORE);
      const tx = new Transaction();
      (mode === "readonly" ? reads : writes).push(tx);
      return tx;
    },
  };
  const factory = {
    databases: () => Promise.resolve(listed),
    open(name: string, version: number) {
      expect([name, version]).toEqual([STEP_DB, 1]);
      const request = new Trigger();
      request.result = db;
      request.transaction = { abort: vi.fn<() => void>() };
      opens.push(request);
      return request;
    },
  };
  const controller = new NumericStepStore(
    factory as unknown as IDBFactory,
    { bound: () => ({}) } as unknown as typeof IDBKeyRange,
    () => allowed,
    (key, value): value is number =>
      (key === "item:test" || key === "item:other") &&
      typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value > 0,
    () => {},
    () => clock,
  );
  const idle = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };
  const start = async () => {
    await controller.load(Promise.resolve("route-id"));
  };
  const tick = (duration = STEP_DEADLINE) => {
    clock += duration;
    vi.advanceTimersByTime(duration);
  };
  const edit = (value: number | null, key = "item:test") => {
    const results: Result[] = [];
    controller.edit(key, value, (outcome) => results.push(outcome));
    return results;
  };
  const first = async (value = 10) => {
    const results = edit(value);
    await idle();
    const open = opens.at(-1);
    open?.onupgradeneeded?.({ oldVersion: 0 });
    open?.onsuccess?.();
    await idle();
    return { results, tx: writes.at(-1) };
  };
  return {
    controller,
    opens,
    reads,
    writes,
    upgrades,
    db,
    start,
    tick,
    edit,
    first,
    idle,
    stop: () => {
      allowed = false;
    },
    setVersion: (version: number) => {
      listed = [{ name: STEP_DB, version }];
    },
  };
}
afterEach(() => vi.useRealTimers());
describe("TASK-056 R8 IndexedDB operation boundaries", () => {
  it("does not open or create from load, ineligible route, or empty reset", async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.start();
    expect(f.opens).toHaveLength(0);
    const reset = f.edit(null);
    await f.idle();
    expect(reset).toEqual(["unchanged"]);
    f.stop();
    expect(f.edit(9)).toEqual(["failed"]);
    expect(f.opens).toHaveLength(0);
  });

  it("preserves previous value after request success followed by abort and assigns success only on complete", async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.start();
    const { results, tx } = await f.first();
    tx?.get.onsuccess?.();
    expect(tx?.writes).toEqual([
      [{ version: 1, value: 10 }, ["route-id", "item:test"]],
    ]);
    expect(results).toEqual([]);
    tx?.oncomplete?.();
    expect(results).toEqual(["saved"]);
    const update = f.edit(20);
    await f.idle();
    const second = f.writes.at(-1);
    second?.get.onsuccess?.();
    second?.request.onsuccess?.();
    second?.onabort?.();
    expect(update).toEqual(["failed"]);
    expect(f.controller.get("item:test")).toBe(10);
  });

  it("forgets only a stale override after a completed reset finds it already absent", async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.start();
    const { tx } = await f.first();
    tx?.get.onsuccess?.();
    tx?.oncomplete?.();
    f.edit(22, "item:other");
    await f.idle();
    f.writes.at(-1)?.get.onsuccess?.();
    f.writes.at(-1)?.oncomplete?.();

    // The database read reflects the other tab's completed deletion.
    const reset = f.edit(null);
    await f.idle();
    const missing = f.writes.at(-1);
    missing?.get.onsuccess?.();
    expect(missing?.writes).toEqual([]);
    expect(f.controller.get("item:test")).toBe(10);
    missing?.onabort?.();
    expect(reset).toEqual(["failed"]);
    expect(f.controller.get("item:test")).toBe(10);

    const retry = f.edit(null);
    await f.idle();
    const confirmed = f.writes.at(-1);
    confirmed?.get.onsuccess?.();
    expect(confirmed?.writes).toEqual([]);
    expect(retry).toEqual([]);
    confirmed?.oncomplete?.();
    expect(retry).toEqual(["unchanged"]);
    expect(f.controller.get("item:test")).toBeUndefined();
    expect(f.controller.get("item:other")).toBe(22);
    expect(f.opens).toHaveLength(1);
    expect(f.upgrades).toHaveBeenCalledTimes(1);
  });

  it("resets an existing key regardless of its stored payload", async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.start();
    const { tx } = await f.first();
    tx?.get.onsuccess?.();
    tx?.oncomplete?.();

    const reset = f.edit(null);
    await f.idle();
    const present = f.writes.at(-1);
    if (!present) throw new Error("expected the reset transaction");
    present.get.result = ["route-id", "item:test"];
    present.get.onsuccess?.();
    expect(present.writes).toEqual([[["route-id", "item:test"]]]);
    present.oncomplete?.();
    expect(reset).toEqual(["saved"]);
  });

  it("does not issue put/delete or start a transaction after an expired open", async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.start();
    const results = f.edit(20);
    await f.idle();
    f.tick();
    expect(results).toEqual(["expired"]);
    const open = f.opens[0];
    open?.onupgradeneeded?.({ oldVersion: 0 });
    open?.onsuccess?.();
    await f.idle();
    expect(open?.transaction?.abort).toHaveBeenCalled();
    expect(f.upgrades).not.toHaveBeenCalled();
    expect(f.writes).toHaveLength(0);
  });

  it("does not issue a write after readwrite was registered but its first read expired", async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.start();
    const { results, tx } = await f.first();
    f.tick();
    tx?.get.onsuccess?.();
    expect(results).toEqual(["expired"]);
    expect(tx?.writes).toEqual([]);
    expect(tx?.abort).toHaveBeenCalled();
  });

  it("does not issue a queued write when the existing start decision stops allowing edits", async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.start();
    const { results, tx } = await f.first();
    f.stop();
    tx?.get.onsuccess?.();
    tx?.onabort?.();
    expect(results).toEqual(["failed"]);
    expect(tx?.writes).toEqual([]);
  });

  it.each(["complete", "abort"] as const)(
    "reports unconfirmed and prevents new writes until late %s",
    async (terminal) => {
      vi.useFakeTimers();
      const f = fixture();
      await f.start();
      const { results, tx } = await f.first();
      tx?.get.onsuccess?.();
      f.tick();
      expect(results).toEqual(["pending"]);
      expect(f.controller.canEdit).toBe(false);
      expect(f.edit(30)).toEqual(["failed"]);
      expect(f.controller.get("item:test")).toBeUndefined();
      if (terminal === "complete") tx?.oncomplete?.();
      else tx?.onabort?.();
      expect(results).toEqual([
        "pending",
        terminal === "complete" ? "saved" : "failed",
      ]);
      expect(f.controller.canEdit).toBe(true);
      expect(f.controller.get("item:test")).toBe(
        terminal === "complete" ? 10 : undefined,
      );
    },
  );

  it.each(["blocked", "denied"] as const)(
    "does not apply the test value on %s open",
    async (failure) => {
      vi.useFakeTimers();
      const f = fixture();
      await f.start();
      const result = f.edit(100);
      await f.idle();
      if (failure === "blocked") f.opens[0]?.onblocked?.();
      else f.opens[0]?.onerror?.();
      await f.idle();
      expect(result).toEqual(["failed"]);
      expect(f.writes).toHaveLength(0);
      expect(f.controller.get("item:test")).toBeUndefined();
    },
  );

  it("does not open an unknown database version", async () => {
    const f = fixture();
    f.setVersion(4);
    await f.start();
    expect(f.controller.phase).toBe("unavailable");
    expect(f.edit(18)).toEqual(["failed"]);
    expect(f.opens).toHaveLength(0);
  });

  it("closes the connection on versionchange and refuses another write", async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.start();
    const { tx } = await f.first();
    tx?.get.onsuccess?.();
    tx?.oncomplete?.();
    f.db.onversionchange?.();
    expect(f.db.close).toHaveBeenCalled();
    expect(f.controller.phase).toBe("reload");
    expect(f.edit(10)).toEqual(["failed"]);
  });
});

describe("TASK-056 route and regression controls", () => {
  it("keeps file aliases and web paths distinct, excluding query and fragment", async () => {
    const route = (url: string) =>
      numericStepRoute(url, globalThis.crypto.subtle);
    const file = await route("file:///C:/sample/A%20space.html");
    expect(await route("file:///C:/sample/A%20space.html?v=1#/settings")).toBe(
      file,
    );
    expect(await route("file:///C:/sample/a%20space.html")).not.toBe(file);
    expect(await route("file:///D:/sample/A%20space.html")).not.toBe(file);
    const web = await route("http://localhost/sim/a");
    expect(await route("http://localhost/sim/a?test=yes#/settings")).toBe(web);
    expect(await route("http://localhost/sim/b")).not.toBe(web);
    expect(await route("https://localhost/sim/a")).not.toBe(web);
  });

  it("reproduces the old lost update when a later exclusive writer gets a stale file-origin view", () => {
    // This negative control models the externally observed delayed visibility:
    // A has returned from its lock, but the view in B still reads the old key.
    let durable: Record<string, number> = {};
    const bLocalSnapshot = { ...durable };
    durable = { ...durable, A: 111 };
    expect(durable).toEqual({ A: 111 });
    durable = { ...bLocalSnapshot, B: 222 };
    expect(durable).toEqual({ B: 222 });
  });

  it("does not report attempted settings after a synthetic quota abort", async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.start();
    const { results, tx } = await f.first();
    tx?.get.onsuccess?.();
    tx?.request.onerror?.();
    tx?.onabort?.();
    expect(results).toEqual(["failed"]);
    expect(f.controller.get("item:test")).toBeUndefined();
    expect(f.controller.canEdit).toBe(true);
  });
});
