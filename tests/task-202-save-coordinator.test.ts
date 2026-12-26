import { expect, it, vi } from "vitest";
import { LocalFirstController } from "../src/app/web/local-first/controller";
import { MemoryLocalFirstBackend } from "../src/app/web/local-first/idb-store";
import type { OutboxTransport } from "../src/app/web/local-first/outbox";
import type {
  LocalFirstSnapshot,
  OutboxOperation,
} from "../src/app/web/local-first/types";
import { syntheticHistory } from "./fixtures/migration";

function editedPayload() {
  const edited = syntheticHistory();
  edited.budget.globalSelfShareBasisPoints = 4321;
  edited.backup.reminderIntervalDays = 31;
  return JSON.stringify(edited);
}

function checkFullSnapshot(saved: LocalFirstSnapshot | null) {
  expect(saved?.syncMeta.serverRevision, "revision").toBe(2);
  expect(
    saved?.localState.assumptions.budget?.globalSelfShareBasisPoints,
    "localState",
  ).toBe(4321);
  expect(
    saved?.committedBase.assumptions.budget?.globalSelfShareBasisPoints,
    "committedBase",
  ).toBe(4321);
  expect(saved?.syncMeta.inFlight).toBeNull();
  expect(saved?.syncMeta.queuedDiffs).toEqual([]);
}

it("reloads the acknowledged full payload and its revision together", async () => {
  const backend = new MemoryLocalFirstBackend();
  const initial = syntheticHistory();
  const next = structuredClone(initial);
  next.budget.globalSelfShareBasisPoints = 4321;
  const payload = JSON.stringify(next);
  const send = vi.fn(() =>
    Promise.resolve({ kind: "confirmed" as const, newRevision: 2 }),
  );
  const transport = {
    send,
    checkOperation: vi.fn(() => Promise.resolve(null)),
  };
  const writer = new LocalFirstController({ backend, transport });
  try {
    await writer.reconcileServerState(1, initial);
    await expect(writer.submitFullWrite(payload, 1)).resolves.toBe(2);
  } finally {
    writer.dispose();
  }
  const reader = new LocalFirstController({ backend, transport });
  try {
    const saved = await reader.hydrateFromLocal();
    checkFullSnapshot(saved);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: "full", baseRevision: 1, payload }),
    );
    expect(transport.checkOperation).not.toHaveBeenCalled();

    // Exercise the same assertions on independently damaged readbacks.
    if (!saved) throw Error("missing snapshot");
    const stale = structuredClone(saved);
    stale.localState.assumptions.budget = { globalSelfShareBasisPoints: 5000 };
    expect(() => checkFullSnapshot(stale)).toThrow(/localState/);
    delete stale.localState.assumptions.budget;
    expect(() => checkFullSnapshot(stale)).toThrow(/localState/);
    const old = structuredClone(saved);
    old.syncMeta.serverRevision = 1;
    expect(() => checkFullSnapshot(old)).toThrow(/revision/);
    const inconsistent = structuredClone(saved);
    inconsistent.committedBase.assumptions.budget = {
      globalSelfShareBasisPoints: 5000,
    };
    expect(() => checkFullSnapshot(inconsistent)).toThrow(/committedBase/);
  } finally {
    reader.dispose();
  }
});

it.each(["exception", "timeout"])(
  "holds a full write through %s, failed lookup and restart",
  async (failure) => {
    const backend = new MemoryLocalFirstBackend();
    const sends: OutboxOperation[] = [];
    const events: string[] = [];
    const transport: OutboxTransport = {
      send(op) {
        events.push("send");
        sends.push(op);
        if (failure === "exception")
          return Promise.reject(Error("response lost"));
        return Promise.resolve({
          kind: "failed",
          timeout: true,
          message: "timeout",
        });
      },
      checkOperation(id) {
        events.push("lookup");
        expect(id).toBe(sends[0]?.operationId);
        return Promise.reject(Error("unavailable"));
      },
    };
    const controller = new LocalFirstController({ backend, transport });
    const payload = editedPayload();
    try {
      await controller.reconcileServerState(1, syntheticHistory());
      await expect(controller.submitFullWrite(payload, 1)).rejects.toThrow();
      expect((await backend.readAll())?.syncMeta.inFlight).toMatchObject({
        kind: "full",
        payload,
        status: "ambiguous",
      });
      await expect(controller.submitFullWrite(payload, 1)).rejects.toThrow();
      await controller.flushNow();
      expect(events).toEqual(["send", "lookup"]);
      expect((await backend.readAll())?.syncMeta.inFlight?.operationId).toBe(
        sends[0]?.operationId,
      );
    } finally {
      controller.dispose();
    }
    const restored = new LocalFirstController({
      backend,
      transport: {
        ...transport,
        checkOperation(id) {
          events.push("lookup");
          expect(id).toBe(sends[0]?.operationId);
          return Promise.resolve({ found: true, newRevision: 2 });
        },
      },
    });
    try {
      await restored.hydrateFromLocal();
      await restored.flushNow();
      expect(events).toEqual(["send", "lookup", "lookup"]);
      const stored = await backend.readAll();
      checkFullSnapshot(stored);
      expect(stored?.committedBase).toEqual(stored?.localState);
      expect(restored.currentState()?.backup.reminderIntervalDays).toBe(31);
      expect(restored.ownConfirmedRevision()).toBe(2);
    } finally {
      restored.dispose();
    }
  },
);

it("only a negative lookup releases the identical full request after restart", async () => {
  const backend = new MemoryLocalFirstBackend();
  const requests: OutboxOperation[] = [];
  const events: string[] = [];
  const transport: OutboxTransport = {
    send(op) {
      events.push("send");
      requests.push(op);
      return Promise.resolve(
        requests.length === 1
          ? { kind: "ambiguous" }
          : { kind: "confirmed", newRevision: 2 },
      );
    },
    checkOperation(id) {
      expect(id).toBe(requests[0]?.operationId);
      events.push("lookup");
      return Promise.resolve({ found: false });
    },
  };
  const before = new LocalFirstController({ backend, transport });
  try {
    await before.reconcileServerState(1, syntheticHistory());
    await expect(before.submitFullWrite(editedPayload(), 1)).rejects.toThrow();
  } finally {
    before.dispose();
  }
  const after = new LocalFirstController({ backend, transport });
  try {
    await after.hydrateFromLocal();
    await after.flushNow();
    expect(events).toEqual(["send", "lookup", "send"]);
    expect(requests[1]).toEqual(requests[0]);
    checkFullSnapshot(await backend.readAll());
  } finally {
    after.dispose();
  }
});

it("a queued edit cannot overtake a full save or use its previous base", async () => {
  const backend = new MemoryLocalFirstBackend();
  let enter!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  let finish!: () => void;
  const release = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const send = vi.fn(async (op: OutboxOperation) => {
    if (op.kind === "full") {
      enter();
      await release;
    }
    return { kind: "confirmed" as const, newRevision: op.baseRevision + 1 };
  });
  const c = new LocalFirstController({
    backend,
    transport: { send, checkOperation: () => Promise.resolve(null) },
  });
  try {
    await c.reconcileServerState(1, syntheticHistory());
    const first = c.submitFullWrite(editedPayload(), 1);
    await entered;
    expect((await backend.readAll())?.syncMeta.inFlight).toMatchObject({
      kind: "full",
      status: "in-flight",
    });
    const changed = syntheticHistory();
    changed.budget.globalSelfShareBasisPoints = 6000;
    changed.budget.selfSharePercent = 60;
    c.applyStateEdit(changed);
    await c.flushNow();
    expect(send).toHaveBeenCalledTimes(1);
    finish();
    await first;
    await c.flushNow();
    expect(
      send.mock.calls.map(([op]) => [op.kind ?? "diff", op.baseRevision]),
    ).toEqual([
      ["full", 1],
      ["diff", 2],
    ]);
    expect(c.currentState()?.budget.selfSharePercent).toBe(60);
    expect(c.ownConfirmedRevision()).toBe(3);
  } finally {
    finish();
    c.dispose();
  }
});

it("an unresolved diff blocks full saves and later diffs until its receipt is known", async () => {
  const backend = new MemoryLocalFirstBackend();
  const events: string[] = [];
  const c = new LocalFirstController({
    backend,
    transport: {
      send(op) {
        events.push(op.kind ?? "diff");
        return Promise.reject(Error("lost"));
      },
      checkOperation() {
        events.push("lookup");
        return Promise.reject(Error("offline"));
      },
    },
  });
  try {
    await c.reconcileServerState(1, syntheticHistory());
    const edited = syntheticHistory();
    edited.budget.globalSelfShareBasisPoints = 6000;
    edited.budget.selfSharePercent = 60;
    c.applyStateEdit(edited);
    await c.flushNow();
    const unknown = (await backend.readAll())?.syncMeta.inFlight;
    expect(unknown?.status).toBe("ambiguous");
    await expect(c.submitFullWrite(editedPayload(), 1)).rejects.toThrow();
    c.applyStateEdit(syntheticHistory());
    await c.flushNow();
    expect(events.filter((e) => e !== "lookup")).toEqual(["diff"]);
    expect((await backend.readAll())?.syncMeta.inFlight).toEqual(unknown);
  } finally {
    c.dispose();
  }
});

it("a real 409 and negative operation lookup do not rebase or repeat a full save", async () => {
  const backend = new MemoryLocalFirstBackend();
  const events: string[] = [];
  const c = new LocalFirstController({
    backend,
    transport: {
      send(op) {
        events.push("POST " + String(op.baseRevision));
        return Promise.resolve({
          kind: "failed",
          status: 409,
          message: "HTTP 409",
        });
      },
      checkOperation() {
        events.push("lookup");
        return Promise.resolve({ found: false });
      },
    },
  });
  try {
    await c.reconcileServerState(1, syntheticHistory());
    await expect(c.submitFullWrite(editedPayload(), 1)).rejects.toThrow(
      /別の端末/,
    );
    await c.reconcileServerState(2, syntheticHistory());
    await c.flushNow();
    expect(events).toEqual(["POST 1", "lookup"]);
    expect(c.currentState()).toEqual(syntheticHistory());
    expect((await backend.readAll())?.syncMeta.inFlight).toBeNull();
  } finally {
    c.dispose();
  }
});
