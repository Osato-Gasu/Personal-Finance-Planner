import { describe, expect, it } from "vitest";
import {
  createEmptyDocument,
  createEmptySyncMeta,
} from "../src/app/web/local-first/types";
import {
  AtomicLocalStore,
  MemoryLocalFirstBackend,
  type WriteFailureEvent,
} from "../src/app/web/local-first/idb-store";
import {
  TabCoordinator,
  type ChannelAdapter,
  type LockAdapter,
  type TabMessage,
} from "../src/app/web/local-first/tab-coordinator";

function createMemoryChannelHub() {
  const listeners = new Set<(msg: TabMessage) => void>();
  return (): ChannelAdapter => ({
    postMessage: (msg) => {
      for (const listener of listeners) listener(msg);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => undefined,
  });
}

function createSharedLock(): LockAdapter {
  let held = false;
  return {
    async tryExclusive<T>(_name: string, task: () => Promise<T>) {
      if (held) return { acquired: false };
      held = true;
      try {
        return { acquired: true, value: await task() };
      } finally {
        held = false;
      }
    },
  };
}

describe("local-first atomic store & multi-tab coordination", () => {
  it("writes localState, committedBase, and syncMeta atomically and escalates failures", async () => {
    const backend = new MemoryLocalFirstBackend();
    const failures: WriteFailureEvent[] = [];
    const store = new AtomicLocalStore({
      backend,
      onWriteFailure: (event) => failures.push(event),
      now: () => "2026-12-21T12:00:00.000Z",
    });

    const base = createEmptyDocument();
    const local = structuredClone(base);
    local.actuals.payroll = { baseMonthlyYen: 340000 };
    const meta = createEmptySyncMeta(5);

    const ok = await store.commitAtomic({
      localState: local,
      committedBase: base,
      syncMeta: meta,
    });
    expect(ok).toBe(true);
    const loaded = await store.load();
    expect(loaded?.localState.actuals.payroll.baseMonthlyYen).toBe(340000);
    expect(loaded?.committedBase.actuals.payroll).toEqual({});
    expect(loaded?.syncMeta.serverRevision).toBe(5);

    // Simulate IndexedDB failure -> escalates immediately
    backend.failNextWrite(new Error("QuotaExceededError"));
    const failed = await store.commitAtomic({
      localState: local,
      committedBase: base,
      syncMeta: meta,
    });
    expect(failed).toBe(false);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.at).toBe("2026-12-21T12:00:00.000Z");
  });

  it("broadcasts updates to sibling tabs while ignoring self and elects a single sender", async () => {
    const createChannel = createMemoryChannelHub();
    const lock = createSharedLock();
    const tabA = new TabCoordinator({
      tabId: "tab-A",
      channel: createChannel(),
      locks: lock,
    });
    const tabB = new TabCoordinator({
      tabId: "tab-B",
      channel: createChannel(),
      locks: lock,
    });

    const receivedA: TabMessage[] = [];
    const receivedB: TabMessage[] = [];
    tabA.onRemoteTabUpdate((m) => receivedA.push(m));
    tabB.onRemoteTabUpdate((m) => receivedB.push(m));

    tabA.broadcastUpdate();
    expect(receivedA).toHaveLength(0);
    expect(receivedB).toHaveLength(1);
    expect(receivedB[0]?.senderTabId).toBe("tab-A");

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = tabA.runAsSender(async () => {
      await gate;
      return "sent-by-A";
    });
    // While tabA holds the sender lock, tabB must NOT send concurrently.
    const second = await tabB.runAsSender(() => Promise.resolve("sent-by-B"));
    expect(second.acquired).toBe(false);

    release();
    const firstResult = await first;
    expect(firstResult).toEqual({ acquired: true, value: "sent-by-A" });
  });
});
