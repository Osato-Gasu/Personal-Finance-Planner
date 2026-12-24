import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCanonicalRetry } from "../src/app/web/canonical-retry";
import {
  createHttpDiffTransport,
  LocalFirstController,
  type LocalFirstEscalation,
} from "../src/app/web/local-first/controller";
import { MemoryLocalFirstBackend } from "../src/app/web/local-first/idb-store";
import type { LockAdapter } from "../src/app/web/local-first/tab-coordinator";
import type { PayrollPlan } from "../src/domain/payroll";
import { syntheticHistory } from "./fixtures/migration";

const PEER_OP = "11111111-1111-4111-8111-111111111111";

function plan(baseMonthlyYen: number, allowance = 20000): PayrollPlan {
  return {
    id: "p1",
    memberId: "member-self",
    targetYear: 2026,
    active: true,
    baseMonthlyYen,
    taxableAllowanceMonthlyYen: allowance,
    averageMonthlyOvertimeMinutes: 600,
    scheduledMonthlyMinutes: 9600,
    overtimeRateBasisPoints: 12500,
    monthlyNonTaxableCommutingYen: 0,
    commutingFuelEstimate: {
      averageWorkdaysPerMonthTenths: 200,
      roundTripDistanceKmTenths: 100,
      fuelEfficiencyKmPerLiterTenths: 150,
      gasolinePriceYenPerLiter: 170,
    },
    commutingAllowanceMode: "none",
    nonTaxableCommutingAllowanceYenPerWorkday: 0,
    bonuses: [],
  };
}
const server = (yen: number, allowance?: number) => ({
  ...syntheticHistory(),
  payrollPlans: [plan(yen, allowance)],
});

type Reply = (operationId: string) => Response;
const json =
  (status: number, body: unknown = null): Reply =>
  () =>
    Response.json(body, { status });
const html =
  (status: number): Reply =>
  () =>
    new Response("<html>synthetic</html>", {
      status,
      headers: { "Content-Type": "text/html" },
    });
const notFound: Reply = (operationId) =>
  Response.json({ found: false, operationId });
const foundAt =
  (newRevision: number): Reply =>
  (operationId) =>
    Response.json({ found: true, operationId, newRevision });
const lost: Reply = () => {
  throw new TypeError("synthetic network loss");
};

interface Post {
  operationId: string;
  baseRevision: number;
  diffs: unknown[];
}

/** Scripted /api/diff and /api/ops; the last reply of a script repeats. */
function fakeServer() {
  const posts: Post[] = [];
  const checks: string[] = [];
  const script = { post: [lost] as Reply[], check: [notFound] as Reply[] };
  const next = (list: Reply[]) =>
    (list.length > 1 ? list.shift() : list[0]) as Reply;
  const fetchImpl = ((url: string, init?: RequestInit) => {
    try {
      if (url === "/api/diff") {
        const body = JSON.parse(init?.body as string) as Post;
        posts.push(body);
        return Promise.resolve(next(script.post)(body.operationId));
      }
      const operationId = url.slice("/api/ops/".length);
      checks.push(operationId);
      return Promise.resolve(next(script.check)(operationId));
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }) as unknown as typeof fetch;
  return { posts, checks, script, fetchImpl };
}

const opened: LocalFirstController[] = [];
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  for (const controller of opened.splice(0)) controller.dispose();
  vi.useRealTimers();
});

function open(
  api: ReturnType<typeof fakeServer>,
  backend = new MemoryLocalFirstBackend(),
  purgeStorage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  locks: LockAdapter = {
    tryExclusive: async (_name, task) => ({
      acquired: true,
      value: await task(),
    }),
  },
) {
  const escalations: LocalFirstEscalation[] = [];
  let revoked = 0;
  const controller = new LocalFirstController({
    backend,
    ...(purgeStorage ? { purgeStorage } : {}),
    fetchImpl: api.fetchImpl,
    channel: {
      postMessage() {},
      subscribe: () => () => {},
      close() {},
    },
    locks,
    onEscalation: (event) => escalations.push(event),
    onAuthRevoked: () => {
      revoked += 1;
    },
  });
  opened.push(controller);
  const edit = (yen: number, allowance?: number) => {
    controller.applyPayrollEdit(plan(yen, allowance), "blur-or-leave");
  };
  const shown = () => controller.currentState()?.payrollPlans[0];
  return {
    controller,
    backend,
    edit,
    shown,
    escalations,
    revoked: () => revoked,
  };
}

const pass = (ms = 120_000) => vi.advanceTimersByTimeAsync(ms);

/** The stop/resume state that the shared gate record holds for an operation. */
async function gateState(
  backend: MemoryLocalFirstBackend,
  operationId: string,
) {
  return (await backend.readAll())?.gate?.operations[operationId]?.state;
}

describe("result lookup over HTTP", () => {
  const check = (reply: Reply, onRevoked = () => {}) =>
    createHttpDiffTransport(
      ((url: string) =>
        Promise.resolve(
          reply(url.slice("/api/ops/".length)),
        )) as unknown as typeof fetch,
      onRevoked,
    ).checkOperation(PEER_OP);

  it("accepts only a formal answer about the requested operation", async () => {
    await expect(check(notFound)).resolves.toEqual({ found: false });
    await expect(check(foundAt(7))).resolves.toEqual({
      found: true,
      newRevision: 7,
    });
  });

  it.each([
    ["no found", { operationId: PEER_OP }],
    ["found as text", { operationId: PEER_OP, found: "false" }],
    ["no id", { found: false }],
    [
      "another id",
      { operationId: "22222222-2222-4222-8222-222222222222", found: false },
    ],
    ["no revision", { operationId: PEER_OP, found: true }],
    ["revision 0", { operationId: PEER_OP, found: true, newRevision: 0 }],
    ["fraction", { operationId: PEER_OP, found: true, newRevision: 1.5 }],
    ["text revision", { operationId: PEER_OP, found: true, newRevision: "2" }],
    ["null", null],
  ])("does not read %s as an answer", async (_name, body) => {
    await expect(check(json(200, body))).rejects.toThrow(
      "invalid-operation-check-response",
    );
  });

  it("does not read a non-JSON body as an answer", async () => {
    await expect(check(() => new Response("oops"))).rejects.toThrow();
  });

  it.each([400, 404, 422])("halts on %i", async (status) => {
    await expect(check(json(status))).rejects.toMatchObject({ halt: true });
  });

  it.each([429, 500, 502, 503])(
    "keeps %i transient with a JSON or HTML body and never revokes",
    async (status) => {
      const revoked = vi.fn();
      for (const reply of [json(status), html(status)]) {
        await expect(check(reply, revoked)).rejects.toMatchObject({
          halt: false,
        });
        const outcome = await createHttpDiffTransport(
          () => Promise.resolve(reply(PEER_OP)),
          revoked,
        ).send({
          operationId: PEER_OP,
          baseRevision: 1,
          diffs: [],
          createdAt: "2026-12-23T00:00:00.000Z",
          status: "in-flight",
        });
        expect(outcome).toMatchObject({ kind: "failed", status });
      }
      expect(revoked).not.toHaveBeenCalled();
    },
  );

  it.each([json(401), json(403), html(200), html(400)])(
    "keeps the existing authentication boundary",
    async (reply) => {
      const revoked = vi.fn();
      await expect(check(reply, revoked)).rejects.toThrow("HTTP 403");
      expect(revoked).toHaveBeenCalledOnce();
    },
  );
});

/** An edit was sent, its response was lost, and the lookup now runs. */
async function sentAndLost(check: Reply[]) {
  const api = fakeServer();
  api.script.check = check;
  const tab = open(api);
  await tab.controller.reconcileServerState(1, server(300000));
  tab.edit(320000);
  await tab.controller.flushNow();
  const original = structuredClone(api.posts[0]) as Post;
  const meta = () => tab.controller.snapshot().syncMeta;
  return { api, ...tab, original, meta };
}

/** The other tab stops the same operation without notifying the waiting tab. */
async function stopInPeer(backend: MemoryLocalFirstBackend, id: string) {
  const peerApi = fakeServer();
  peerApi.script.check = [json(422)];
  const peer = open(peerApi, backend);
  await peer.controller.reconcileServerState(2, server(310000));
  expect(peerApi.checks).toEqual([id]);
  expect(peerApi.posts).toEqual([]);
  const stopped = await backend.readAll();
  expect(stopped?.gate?.operations[id]?.state).toBe("halted");
  return stopped;
}

describe("a stop before lookup dispatch", () => {
  it("fires the booked retry after a peer stopped during backoff, with no GET or POST", async () => {
    const t = await sentAndLost([notFound]);
    await pass(1999);
    expect(vi.getTimerCount()).toBe(1);
    const stopped = await stopInPeer(t.backend, t.original.operationId);
    const reads = vi.spyOn(t.backend, "compareAndSet");
    await pass(1);
    expect(reads).toHaveBeenCalled();
    expect(t.controller.isOperationCheckHalted()).toBe(true);
    expect(t.api.checks).toEqual([]);
    expect(t.api.posts).toEqual([t.original]);
    expect(await t.backend.readAll()).toEqual(stopped);
  });

  it.each(["retry", "reconcile"] as const)(
    "%s: a peer stops after the preliminary read but before GET",
    async (path) => {
      const t = await sentAndLost([notFound]);
      const read = t.backend.compareAndSet.bind(t.backend);
      let stopped: Awaited<ReturnType<typeof stopInPeer>> | undefined;
      // Return the old read only after the peer's stop has committed.
      vi.spyOn(t.backend, "compareAndSet").mockImplementationOnce(
        async (decide) => {
          const result = await read(decide);
          stopped = await stopInPeer(t.backend, t.original.operationId);
          return result;
        },
      );
      if (path === "retry") await pass(2000);
      else await t.controller.reconcileServerState(2, server(310000));
      expect(stopped).toBeDefined();
      expect(t.api.checks).toEqual([]);
      expect(t.api.posts).toEqual([t.original]);
      expect(await t.backend.readAll()).toEqual(stopped);
    },
  );
});

describe("a lookup that cannot recover (outbox)", () => {
  it.each([400, 422])(
    "stops after one lookup on %i and keeps everything across a restart",
    async (status) => {
      const t = await sentAndLost([json(status)]);
      await pass();
      expect(t.api.checks).toHaveLength(1);
      expect(t.api.posts).toHaveLength(1);
      expect(t.controller.isOperationCheckHalted()).toBe(true);
      expect(t.meta().inFlight).toMatchObject({
        operationId: t.original.operationId,
        diffs: t.original.diffs,
      });
      await expect(gateState(t.backend, t.original.operationId)).resolves.toBe(
        "halted",
      );
      // Not a rejected POST.
      expect(t.meta().lastErrorKind).not.toBe("permanent");
      expect(t.escalations.at(-1)?.reason).toBe("permanent-error");

      t.edit(330000);
      await t.controller.flushNow();
      await t.controller.reconcileServerState(1, server(300000));
      await pass();

      const next = open(t.api, t.backend);
      await next.controller.reconcileServerState(1, server(300000));
      next.edit(340000);
      await next.controller.flushNow();
      await pass();
      expect(t.api.checks).toHaveLength(1);
      expect(t.api.posts).toHaveLength(1);
      expect(next.shown()?.baseMonthlyYen).toBe(340000);
      const meta = next.controller.snapshot().syncMeta;
      expect(meta.inFlight?.operationId).toBe(t.original.operationId);
      expect(JSON.stringify(meta.queuedDiffs)).toContain("340000");

      // Explicit resume: the same id is looked up first, then sent unchanged.
      t.api.script.check = [notFound];
      t.api.script.post = [json(200, { newRevision: 2 }), json(500)];
      await next.controller.resumeOperationCheck();
      await pass(1);
      expect(t.api.checks).toEqual([
        t.original.operationId,
        t.original.operationId,
      ]);
      expect(t.api.posts[1]).toEqual(t.original);
      expect(next.controller.isOperationCheckHalted()).toBe(false);
    },
  );

  it("does not send a committed operation again after the resume", async () => {
    const t = await sentAndLost([json(400)]);
    await pass();
    t.edit(330000);
    t.api.script.check = [foundAt(2)];
    t.api.script.post = [json(200, { newRevision: 3 })];
    await t.controller.resumeOperationCheck();
    await t.controller.flushNow();
    await pass();
    expect(t.api.posts).toHaveLength(2);
    expect(t.api.posts[1]).toMatchObject({ baseRevision: 2 });
    expect(t.api.posts[1]?.operationId).not.toBe(t.original.operationId);
    expect(t.controller.hasPendingEdits()).toBe(false);
  });

  it("halts again when the resumed lookup still cannot recover", async () => {
    const t = await sentAndLost([json(400)]);
    await pass();
    await t.controller.resumeOperationCheck();
    await t.controller.flushNow();
    await pass();
    expect(t.api.checks).toHaveLength(2);
    expect(t.api.posts).toHaveLength(1);
    expect(t.controller.isOperationCheckHalted()).toBe(true);
  });

  it("neither adopts nor steps back when the server has moved on", async () => {
    const t = await sentAndLost([json(400)]);
    await pass();
    await t.controller.reconcileServerState(2, server(310000));
    expect(t.controller.snapshot().syncMeta).toMatchObject({
      serverRevision: 1,
      inFlight: { operationId: t.original.operationId },
    });
    expect(t.shown()?.baseMonthlyYen).toBe(320000);
    expect(t.api.checks).toHaveLength(1);
  });

  it.each(["local", "remote"] as const)(
    "keeps the id through a conflict resolution (%s), a restart and a resume",
    async (choice) => {
      const t = await sentAndLost([json(400)]);
      await pass();
      const stored = await t.backend.readAll();
      if (!stored) throw new Error("nothing stored");
      await t.backend.writeAtomic({
        ...stored,
        syncMeta: {
          ...stored.syncMeta,
          pendingConflicts: [
            {
              layer: "actuals",
              path: "actuals.payroll.p1.taxableAllowanceMonthlyYen",
              base: 20000,
              local: 20000,
              remote: 25000,
              source: "peer-tab",
            },
          ],
        },
      });
      await t.controller.reloadFromLocalStore();
      const conflict = t.controller.pendingConflicts()?.conflicts[0];
      if (!conflict) throw new Error("expected a conflict");
      await t.controller.resolveConflict(conflict, choice);
      await pass();
      expect(t.controller.snapshot().syncMeta.inFlight).toMatchObject({
        operationId: t.original.operationId,
        diffs: t.original.diffs,
      });
      await expect(gateState(t.backend, t.original.operationId)).resolves.toBe(
        "halted",
      );

      const next = open(t.api, t.backend);
      await next.controller.hydrateFromLocal();
      await next.controller.flushNow();
      await pass();
      expect(t.api.checks).toHaveLength(1);
      expect(t.api.posts).toHaveLength(1);
      t.api.script.check = [notFound];
      t.api.script.post = [json(200, { newRevision: 2 }), json(500)];
      await next.controller.resumeOperationCheck();
      await next.controller.reconcileServerState(1, server(300000));
      await pass(1);
      expect(t.api.checks).toHaveLength(2);
      expect(t.api.posts[1]).toEqual(t.original);
    },
  );

  it.each([
    ["no body", json(422)],
    ["HTML", html(422)],
    ["JSON without the operation", json(422, { error: "synthetic" })],
    [
      "JSON about another operation",
      json(422, { error: "synthetic", operationId: PEER_OP }),
    ],
  ] as [string, Reply][])(
    "only looks the operation up after a 422 of unknown origin: %s",
    async (_name, reply) => {
      const api = fakeServer();
      api.script.post = [reply, json(200, { newRevision: 2 })];
      const tab = open(api);
      await tab.controller.reconcileServerState(1, server(300000));
      tab.edit(320000);
      await tab.controller.flushNow();
      for (let turn = 0; turn < 3; turn++) await tab.controller.flushNow();
      expect(api.posts).toHaveLength(1);
      expect(api.checks.length).toBeGreaterThan(1);
      const { syncMeta } = tab.controller.snapshot();
      expect(syncMeta.lastErrorKind).toBe("transient");
      expect(syncMeta.inFlight?.operationId).toBe(api.posts[0]?.operationId);
      api.script.check = [foundAt(2)];
      await tab.controller.flushNow();
      expect(tab.controller.hasPendingEdits()).toBe(false);
    },
  );

  it("keeps a rejected POST apart from a halted lookup", async () => {
    const api = fakeServer();
    api.script.post = [
      (id) => json(422, { error: "synthetic", operationId: id })(id),
    ];
    const tab = open(api);
    await tab.controller.reconcileServerState(1, server(300000));
    tab.edit(320000);
    await tab.controller.flushNow();
    expect(tab.controller.snapshot().syncMeta.lastErrorKind).toBe("permanent");
    expect(tab.controller.isOperationCheckHalted()).toBe(false);
  });

  it.each([
    ["429 JSON", json(429)],
    ["429 HTML", html(429)],
    ["500 JSON", json(500)],
    ["503 HTML", html(503)],
    ["a wrong id", json(200, { found: false, operationId: PEER_OP })],
    ["non-JSON", () => new Response("oops")],
  ] as [string, Reply][])(
    "keeps retrying the lookup on %s and recovers",
    async (_name, failure) => {
      const t = await sentAndLost([failure, failure, foundAt(2)]);
      await pass();
      expect(t.api.checks).toHaveLength(3);
      expect(t.api.posts).toHaveLength(1);
      expect(t.controller.hasPendingEdits()).toBe(false);
      expect(t.revoked()).toBe(0);
      expect(await t.backend.readAll()).not.toBeNull();
    },
  );

  it.each([json(429), html(429), json(503), html(503)])(
    "resends the same operation after a failed POST",
    async (failure) => {
      const api = fakeServer();
      api.script.post = [failure, json(200, { newRevision: 2 })];
      const tab = open(api);
      await tab.controller.reconcileServerState(1, server(300000));
      tab.edit(320000);
      await tab.controller.flushNow();
      await pass();
      expect(api.posts).toHaveLength(2);
      expect(api.posts[1]).toEqual(api.posts[0]);
      expect(tab.controller.hasPendingEdits()).toBe(false);
      expect(tab.revoked()).toBe(0);
    },
  );

  it("still revokes on 403 from the lookup", async () => {
    const t = await sentAndLost([json(403)]);
    await pass();
    expect(t.revoked()).toBe(1);
    expect(await t.backend.readAll()).toBeNull();
  });
});

/** The background refresh of sync.ts around reconcileServerState(). */
function backgroundRefresh(
  controller: LocalFirstController,
  revision: () => number,
) {
  let reads = 0;
  const outdated = () =>
    controller.needsCanonicalRefresh() ||
    (controller.needsFullStateReload() && !controller.hasPendingEdits());
  const retry = createCanonicalRetry({
    outdated,
    revoked: () => false,
    refresh: () => void refresh(),
  });
  async function refresh() {
    reads += 1;
    const readMark = controller.readMark();
    try {
      await controller.reconcileServerState(
        revision(),
        server(310000),
        readMark,
      );
    } finally {
      retry.schedule();
    }
  }
  return { refresh, retry, reads: () => reads };
}

describe("direct lookup when the server moved past an open operation", () => {
  async function moved(check: Reply[]) {
    const t = await sentAndLost(check);
    // Leave no automatic send behind: only the direct lookup is under test.
    vi.clearAllTimers();
    const background = backgroundRefresh(t.controller, () => 2);
    return { ...t, background };
  }

  it.each([400, 422])(
    "looks up once on %i and schedules no further read",
    async (status) => {
      const t = await moved([json(status)]);
      await t.background.refresh();
      await t.background.refresh();
      await t.controller.reconcileServerState(2, server(310000));
      await t.controller.flushNow();
      await pass();
      expect(t.api.checks).toHaveLength(1);
      expect(t.api.posts).toHaveLength(1);
      expect(t.background.reads()).toBe(2);
      expect(vi.getTimerCount()).toBe(0);
      expect(t.controller.needsCanonicalRefresh()).toBe(false);
      expect(t.controller.isHaltedBehind(2)).toBe(true);
      expect(t.meta()).toMatchObject({
        serverRevision: 1,
        inFlight: {
          operationId: t.original.operationId,
          diffs: t.original.diffs,
        },
      });
      expect(t.shown()?.baseMonthlyYen).toBe(320000);
      await expect(gateState(t.backend, t.original.operationId)).resolves.toBe(
        "halted",
      );

      // Restart: the server copy is shown, nothing is looked up or sent.
      const next = open(t.api, t.backend);
      await next.controller.reconcileServerState(2, server(310000));
      await next.controller.flushNow();
      await pass();
      expect(t.api.checks).toHaveLength(1);
      expect(t.api.posts).toHaveLength(1);
      expect(next.controller.snapshot().syncMeta.serverRevision).toBe(1);
    },
  );

  it("lets a read timer that was already waiting end without a lookup", async () => {
    const t = await moved([json(500), json(400)]);
    await t.background.refresh();
    expect(vi.getTimerCount()).toBe(1);
    await t.controller.reconcileServerState(2, server(310000));
    expect(t.api.checks).toHaveLength(2);
    await pass();
    expect(t.api.checks).toHaveLength(2);
    expect(t.api.posts).toHaveLength(1);
    expect(t.background.reads()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([json(429), html(429), json(503), html(503)])(
    "reads again after a transient failure and settles",
    async (failure) => {
      const t = await moved([failure, foundAt(2)]);
      await t.background.refresh();
      await pass();
      expect(t.api.checks).toHaveLength(2);
      expect(t.api.posts).toHaveLength(1);
      expect(t.meta().serverRevision).toBe(2);
      expect(t.meta().inFlight).toBeNull();
      expect(t.revoked()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
});

describe("a lookup that halts while the POST is still unanswered", () => {
  async function halted() {
    const api = fakeServer();
    let answer: (reply: Reply) => void = () => {};
    const pending = new Promise<Reply>((resolve) => {
      answer = resolve;
    });
    api.script.post = [
      ((id: string) => pending.then((reply) => reply(id))) as unknown as Reply,
    ];
    api.script.check = [json(400)];
    const tab = open(api);
    await tab.controller.reconcileServerState(1, server(300000));
    tab.edit(320000);
    const flushing = tab.controller.flushNow();
    await pass(1);
    await tab.controller.reconcileServerState(2, server(310000));
    expect(tab.controller.isOperationCheckHalted()).toBe(true);
    return { api, ...tab, answer, flushing };
  }

  it.each([
    ["lost", lost],
    ["503", json(503)],
  ] as [string, Reply][])(
    "keeps the halt when the POST is then %s",
    async (_name, reply) => {
      const t = await halted();
      t.answer(reply);
      await t.flushing;
      await pass();
      expect(t.api.checks).toHaveLength(1);
      expect(t.api.posts).toHaveLength(1);
      await expect(
        gateState(t.backend, t.api.posts[0]?.operationId ?? ""),
      ).resolves.toBe("halted");
    },
  );

  it.each([
    ["success", json(200, { newRevision: 2 })],
    ["rejection", json(422)],
  ] as [string, Reply][])(
    "applies nothing of a late %s sent before the halt",
    async (_name, reply) => {
      const t = await halted();
      const before = await t.backend.readAll();
      t.answer(reply);
      await t.flushing;
      await pass();
      expect(await t.backend.readAll()).toEqual(before);
      expect(t.controller.isOperationCheckHalted()).toBe(true);
      expect(t.controller.snapshot().syncMeta.lastErrorKind).not.toBe(
        "permanent",
      );
      t.edit(330000);
      await t.controller.flushNow();
      await pass();
      expect(t.api.posts).toHaveLength(1);
    },
  );
});

describe("review: nothing is sent without an explicit resume", () => {
  it("does not send when another lookup halts while the outbox lookup is open", async () => {
    let answer: (reply: Reply) => void = () => {};
    const pending = new Promise<Reply>((resolve) => {
      answer = resolve;
    });
    const t = await sentAndLost([
      ((id: string) => pending.then((reply) => reply(id))) as unknown as Reply,
      json(400),
    ]);
    const stepping = t.controller.flushNow();
    await pass(1);
    await t.controller.reconcileServerState(2, server(310000));
    expect(t.controller.isOperationCheckHalted()).toBe(true);
    answer(notFound);
    await stepping;
    await pass();
    expect(t.api.posts).toHaveLength(1);
  });

  it("does not send from another tab that has not seen the halt", async () => {
    const t = await sentAndLost([json(400)]);
    const other = open(t.api, t.backend);
    await other.controller.hydrateFromLocal();
    await pass();
    t.api.script.check = [notFound];
    t.api.script.post = [json(200, { newRevision: 2 })];
    await other.controller.flushNow();
    await pass();
    expect(t.api.posts).toHaveLength(1);
    expect(other.controller.isOperationCheckHalted()).toBe(true);
    expect((await t.backend.readAll())?.syncMeta.inFlight).toMatchObject({
      operationId: t.original.operationId,
    });
    await expect(gateState(t.backend, t.original.operationId)).resolves.toBe(
      "halted",
    );
  });
});

describe("review: the resume sends the same operation", () => {
  it.each(["before", "after"] as const)(
    "resends id, base and content when the server moved on %s the restart",
    async (when) => {
      const t = await sentAndLost([json(400)]);
      await pass();
      const tab = when === "after" ? open(t.api, t.backend) : t;
      await tab.controller.reconcileServerState(2, server(310000));
      t.api.script.check = [notFound];
      t.api.script.post = [json(409)];
      await tab.controller.resumeOperationCheck();
      await pass(1);
      expect(t.api.posts[1]).toEqual(t.original);
      // Only the formal rejection lets the content move to the new base.
      await tab.controller.reconcileServerState(2, server(310000));
      await pass();
      expect(tab.controller.snapshot().syncMeta).toMatchObject({
        serverRevision: 2,
        inFlight: null,
      });
      expect(tab.controller.hasPendingEdits()).toBe(true);
    },
  );

  it("keeps the same operation while the resend has no formal answer", async () => {
    const t = await sentAndLost([json(400)]);
    await pass();
    await t.controller.reconcileServerState(2, server(310000));
    t.api.script.check = [notFound];
    t.api.script.post = [json(503), json(503), json(409)];
    await t.controller.resumeOperationCheck();
    await t.controller.reconcileServerState(2, server(310000));
    expect(t.controller.snapshot().syncMeta).toMatchObject({
      serverRevision: 1,
      inFlight: { operationId: t.original.operationId },
    });
    await pass();
    expect(t.api.posts.length).toBeGreaterThanOrEqual(4);
    for (const post of t.api.posts) expect(post).toEqual(t.original);
  });
});

describe("direct lookup of an outdated stored copy", () => {
  /** This tab is at version 2; another stored an open edit made on version 1. */
  async function outdatedCopy(
    check: Reply[],
    before?: (tab: ReturnType<typeof open>) => Promise<void>,
  ) {
    const api = fakeServer();
    api.script.post = [json(200, { newRevision: 2 })];
    const tab = open(api);
    await tab.controller.reconcileServerState(1, server(300000));
    tab.edit(320000);
    await tab.controller.flushNow();
    await before?.(tab);
    const stored = await tab.backend.readAll();
    if (!stored) throw new Error("nothing stored");
    const doc = (value: PayrollPlan) => {
      const copy = structuredClone(stored.localState);
      copy.actuals.payroll.p1 = value;
      return copy;
    };
    const operation = {
      operationId: PEER_OP,
      baseRevision: 1,
      diffs: [
        {
          domain: "payroll" as const,
          layer: "actuals" as const,
          path: "actuals.payroll.p1",
          op: "set" as const,
          value: plan(300000, 25000),
        },
      ],
      createdAt: "2026-12-22T00:00:00.000Z",
      status: "in-flight" as const,
    };
    await tab.backend.writeAtomic({
      localState: doc(plan(300000, 25000)),
      committedBase: doc(plan(300000)),
      syncMeta: {
        ...stored.syncMeta,
        serverRevision: 1,
        inFlight: operation,
        queuedDiffs: [],
      },
    });
    vi.clearAllTimers();
    api.script.check = check;
    const background = backgroundRefresh(tab.controller, () => 2);
    return { api, ...tab, operation, background };
  }

  it.each([400, 422])(
    "looks up once on %i, keeps the copy and adds later edits to it",
    async (status) => {
      const t = await outdatedCopy([json(status)]);
      await t.controller.reloadFromLocalStore();
      await t.controller.reloadFromLocalStore();
      await t.background.refresh();
      t.edit(330000);
      await t.controller.flushNow();
      await pass();
      expect(t.api.checks).toEqual([PEER_OP]);
      expect(t.api.posts).toHaveLength(1);
      expect(t.background.reads()).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(t.controller.isHaltedBehind(2)).toBe(true);
      expect(t.controller.hasPendingEdits()).toBe(true);
      expect(t.controller.needsCanonicalRefresh()).toBe(false);
      expect(t.controller.snapshot().syncMeta.serverRevision).toBe(2);
      expect(t.shown()?.baseMonthlyYen).toBe(330000);
      const stored = await t.backend.readAll();
      expect(stored?.syncMeta).toMatchObject({
        serverRevision: 1,
        inFlight: { operationId: PEER_OP, diffs: t.operation.diffs },
      });
      expect(stored?.gate?.operations[PEER_OP]?.state).toBe("halted");
      expect(stored?.localState.actuals.payroll.p1).toMatchObject({
        baseMonthlyYen: 330000,
        taxableAllowanceMonthlyYen: 25000,
      });
      expect(JSON.stringify(stored?.syncMeta.queuedDiffs)).toContain("330000");

      // Restart: still no lookup and no send, and nothing is lost.
      const next = open(t.api, t.backend);
      await next.controller.reconcileServerState(2, server(320000));
      await next.controller.flushNow();
      await pass();
      expect(t.api.checks).toEqual([PEER_OP]);
      expect(t.api.posts).toHaveLength(1);
      expect(next.controller.snapshot().syncMeta.inFlight?.operationId).toBe(
        PEER_OP,
      );
      expect(next.shown()?.baseMonthlyYen).toBe(330000);

      // Explicit resume looks the same id up before anything else, and again
      // after the 409.
      t.api.script.check = [notFound];
      t.api.script.post = [json(409)];
      await next.controller.resumeOperationCheck();
      expect(t.api.checks).toEqual([PEER_OP, PEER_OP, PEER_OP]);
      expect(t.api.posts[1]).toEqual({
        operationId: PEER_OP,
        baseRevision: 1,
        diffs: t.operation.diffs,
      });
      expect(next.controller.isOperationCheckHalted()).toBe(false);
    },
  );

  it("does not start the held lookup if a peer stops after the snapshot read", async () => {
    const t = await outdatedCopy([notFound]);
    const read = t.backend.readAll.bind(t.backend);
    let stopped: Awaited<ReturnType<typeof stopInPeer>> | undefined;
    vi.spyOn(t.backend, "readAll").mockImplementationOnce(async () => {
      const saved = await read();
      stopped = await stopInPeer(t.backend, PEER_OP);
      return saved;
    });
    await t.controller.reloadFromLocalStore();
    expect(stopped).toBeDefined();
    expect(t.api.checks).toEqual([]);
    expect(t.api.posts).toHaveLength(1);
    expect(await read()).toEqual(stopped);
  });

  it("asks when a later edit meets the other tab's edit of the same item", async () => {
    const t = await outdatedCopy([json(400)]);
    await t.controller.reloadFromLocalStore();
    t.edit(320000, 30000);
    await pass();
    const stored = await t.backend.readAll();
    expect(stored?.syncMeta.pendingConflicts).toMatchObject([
      {
        path: "actuals.payroll.p1.taxableAllowanceMonthlyYen",
        local: 30000,
        remote: 25000,
        source: "peer-tab",
      },
    ]);
    expect(stored?.syncMeta.inFlight).toMatchObject({
      operationId: PEER_OP,
      diffs: t.operation.diffs,
    });
    expect(t.api.checks).toHaveLength(1);
    expect(t.api.posts).toHaveLength(1);
  });

  it("stores nothing again when a held copy is re-read without an edit", async () => {
    const t = await outdatedCopy([json(400)]);
    await t.controller.reloadFromLocalStore();
    const write = vi.spyOn(t.backend, "writeAtomic");
    await t.controller.reloadFromLocalStore();
    await t.controller.flushNow();
    await t.controller.reconcileServerState(2, server(320000));
    await pass();
    // A write would notify the other tabs, which would answer in kind.
    expect(write).not.toHaveBeenCalled();
  });

  it("does not mark a different operation stored meanwhile", async () => {
    const t = await outdatedCopy([json(400)]);
    await t.controller.reloadFromLocalStore();
    const stored = await t.backend.readAll();
    if (!stored) throw new Error("nothing stored");
    const other = {
      ...t.operation,
      operationId: "33333333-3333-4333-8333-333333333333",
    };
    await t.backend.writeAtomic({
      ...stored,
      syncMeta: { ...stored.syncMeta, inFlight: other },
    });
    t.edit(330000);
    await pass();
    expect((await t.backend.readAll())?.syncMeta.inFlight).toEqual(other);
  });

  it("review: resends the held operation unchanged", async () => {
    const t = await outdatedCopy([json(400)]);
    await t.controller.reloadFromLocalStore();
    t.api.script.check = [notFound];
    t.api.script.post = [json(409)];
    await t.controller.resumeOperationCheck();
    await t.controller.reconcileServerState(2, server(320000));
    expect(t.api.posts[1]).toEqual({
      operationId: PEER_OP,
      baseRevision: 1,
      diffs: t.operation.diffs,
    });
  });

  it("review: resuming one operation leaves another halted", async () => {
    const t = await outdatedCopy([json(400)]);
    await t.controller.reloadFromLocalStore();
    const stored = await t.backend.readAll();
    if (!stored) throw new Error("nothing stored");
    const other = {
      ...t.operation,
      operationId: "33333333-3333-4333-8333-333333333333",
      status: "ambiguous" as const,
    };
    // Another tab has replaced the stored copy by one with its own halt.
    await t.backend.writeAtomic({
      ...stored,
      syncMeta: { ...stored.syncMeta, inFlight: other },
    });
    await t.backend.compareAndSet((_saved, gate) => ({
      gate: {
        ...gate,
        ticket: gate.ticket + 1,
        operations: {
          ...gate.operations,
          [other.operationId]: { ticket: gate.ticket + 1, state: "halted" },
        },
      },
    }));
    t.api.script.check = [notFound];
    await t.controller.resumeOperationCheck();
    await pass();
    expect((await t.backend.readAll())?.syncMeta.inFlight).toEqual(other);
    expect(t.api.posts).toHaveLength(1);
  });

  it("review: with two halted operations one press releases only one", async () => {
    const api = fakeServer();
    api.script.post = [json(200, { newRevision: 2 }), lost];
    api.script.check = [json(400)];
    const tab = open(api);
    await tab.controller.reconcileServerState(1, server(300000));
    tab.edit(320000);
    await tab.controller.flushNow();
    tab.edit(330000);
    await tab.controller.flushNow();
    await pass();
    const own = structuredClone(api.posts[1]) as Post;
    const stored = await tab.backend.readAll();
    if (!stored) throw new Error("nothing stored");
    const doc = (value: PayrollPlan) => {
      const copy = structuredClone(stored.localState);
      copy.actuals.payroll.p1 = value;
      return copy;
    };
    // Another tab stores an older copy with its own unsettled operation.
    await tab.backend.writeAtomic({
      localState: doc(plan(300000, 25000)),
      committedBase: doc(plan(300000)),
      syncMeta: {
        ...stored.syncMeta,
        serverRevision: 1,
        queuedDiffs: [],
        inFlight: {
          operationId: PEER_OP,
          baseRevision: 1,
          diffs: [],
          createdAt: "2026-12-22T00:00:00.000Z",
          status: "in-flight",
        },
      },
    });
    await tab.controller.reloadFromLocalStore();
    expect(api.checks).toEqual([own.operationId, PEER_OP]);

    api.script.check = [notFound];
    api.script.post = [json(409)];
    await tab.controller.resumeOperationCheck();
    await tab.controller.reconcileServerState(2, server(320000));
    await pass();
    expect(api.checks.slice(2)).not.toContain(own.operationId);
    expect(
      api.posts.filter(({ operationId }) => operationId === own.operationId),
    ).toHaveLength(1);
    expect(tab.controller.isOperationCheckHalted()).toBe(true);
    expect(tab.controller.snapshot().syncMeta.inFlight).toMatchObject({
      operationId: own.operationId,
    });
    await expect(gateState(tab.backend, own.operationId)).resolves.toBe(
      "halted",
    );
  });

  it("review: does not resume a copy of another session generation", async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    const api = fakeServer();
    api.script.check = [json(400)];
    const tab = open(api, new MemoryLocalFirstBackend(), storage);
    await tab.controller.reconcileServerState(1, server(300000));
    tab.edit(320000);
    await tab.controller.flushNow();
    await pass();
    const stored = await tab.backend.readAll();
    if (!stored) throw new Error("nothing stored");
    // The stored copy now belongs to another sign-in.
    await tab.backend.clear();
    await tab.backend.writeAtomic({
      ...stored,
      syncMeta: { ...stored.syncMeta, sessionToken: "another-generation" },
    });
    api.script.check = [notFound];
    await tab.controller.resumeOperationCheck();
    await pass();
    expect(api.checks).toHaveLength(1);
    expect(api.posts).toHaveLength(1);
    expect(tab.controller.isOperationCheckHalted()).toBe(true);
  });

  it("review: an open conflict stays answerable while the resend waits", async () => {
    const t = await outdatedCopy([json(400)], async (tab) => {
      const stored = await tab.backend.readAll();
      if (!stored) throw new Error("nothing stored");
      await tab.backend.writeAtomic({
        ...stored,
        syncMeta: {
          ...stored.syncMeta,
          pendingConflicts: [
            {
              layer: "actuals",
              path: "actuals.payroll.p1.baseMonthlyYen",
              base: 300000,
              local: 320000,
              remote: 340000,
              source: "peer-tab",
            },
          ],
        },
      });
      await tab.controller.reloadFromLocalStore();
    });
    await t.controller.reloadFromLocalStore();
    await t.controller.resumeOperationCheck();
    t.api.script.check = [notFound];
    t.api.script.post = [json(409), json(200, { newRevision: 3 })];
    await t.controller.reconcileServerState(2, server(320000));
    await t.controller.reconcileServerState(2, server(320000));
    await pass();
    const conflict = t.controller.pendingConflicts()?.conflicts[0];
    if (!conflict) throw new Error("the conflict must stay answerable");
    // Otherwise the screen keeps waiting and never offers the choice.
    expect(t.controller.needsCanonicalRefresh()).toBe(false);
    expect(t.api.posts).toHaveLength(1);
    await t.controller.resolveConflict(conflict, "local");
    await t.controller.reconcileServerState(2, server(320000));
    expect(t.api.posts[1]).toEqual({
      operationId: PEER_OP,
      baseRevision: 1,
      diffs: t.operation.diffs,
    });
  });

  it("resumes from the tab that still holds the copy", async () => {
    const t = await outdatedCopy([json(400)]);
    await t.controller.reloadFromLocalStore();
    t.api.script.check = [notFound];
    t.api.script.post = [json(409), json(200, { newRevision: 3 })];
    await t.controller.resumeOperationCheck();
    await t.controller.reconcileServerState(2, server(320000));
    await pass();
    expect(t.api.checks).toEqual([PEER_OP, PEER_OP, PEER_OP]);
    expect(t.controller.isOperationCheckHalted()).toBe(false);
    // The held operation unchanged, and only after its rejection the content
    // on the new base.
    expect(t.api.posts[1]).toEqual({
      operationId: PEER_OP,
      baseRevision: 1,
      diffs: t.operation.diffs,
    });
    expect(t.api.posts[2]).toMatchObject({ baseRevision: 2 });
    expect(t.api.posts[2]?.operationId).not.toBe(PEER_OP);
    expect(JSON.stringify(t.api.posts[2])).toContain("25000");
  });

  it.each([json(429), html(429), json(503), html(503)])(
    "looks up again after a transient failure",
    async (failure) => {
      const t = await outdatedCopy([failure, notFound]);
      t.api.script.post = [json(200, { newRevision: 3 })];
      await t.controller.reloadFromLocalStore();
      await t.background.refresh();
      await pass();
      expect(t.api.checks).toEqual([PEER_OP, PEER_OP]);
      expect(t.controller.isOperationCheckHalted()).toBe(false);
      expect(t.revoked()).toBe(0);
      expect(JSON.stringify(t.api.posts[1])).toContain("25000");
    },
  );
});

describe("TASK-196: the sender lock is held by another tab", () => {
  /** Fixed before the run: see the acceptance of TASK-196. */
  const LIMIT_MS = 5000;
  const MIN_GAP_MS = 500;

  type LockEvent = { tab: string; kind: "denied" | "acquired"; at: number };

  /** One lock for all tabs; `free` is what closing the holder does. */
  function sharedLock() {
    let holder: symbol | null = null;
    const log: LockEvent[] = [];
    /** Runs between the grant of the lock and the step of that tab. */
    const onGrant = new Map<string, () => void>();
    return {
      onGrant,
      log,
      of: (tab: string) => log.filter((event) => event.tab === tab),
      free: () => {
        holder = null;
      },
      adapter: (tab: string): LockAdapter => ({
        async tryExclusive(_name, task) {
          const kind = holder ? "denied" : "acquired";
          log.push({ tab, kind, at: Date.now() });
          if (holder) return { acquired: false };
          const own = Symbol(tab);
          holder = own;
          try {
            onGrant.get(tab)?.();
            return { acquired: true, value: await task() };
          } finally {
            if (holder === own) holder = null;
          }
        },
      }),
    };
  }

  /** A stores 320,000 as an operation and stops before sending, lock in hand. */
  async function heldByA() {
    const api = fakeServer();
    const confirmed: { id: string; at: number }[] = [];
    const postedAt: number[] = [];
    api.script.post = [
      (id) => {
        postedAt.push(Date.now());
        confirmed.push({ id, at: Date.now() });
        return Response.json({ newRevision: 2 });
      },
    ];
    api.script.check = [
      (id) =>
        confirmed.some((entry) => entry.id === id)
          ? foundAt(2)(id)
          : notFound(id),
    ];
    const lock = sharedLock();
    const backend = new MemoryLocalFirstBackend();
    let letAGoOn!: () => void;
    const barrier = new Promise<void>((resolve) => {
      letAGoOn = resolve;
    });
    const stopping = new MemoryLocalFirstBackend();
    stopping.readAll = () => backend.readAll();
    stopping.writeAtomic = (...args) => backend.writeAtomic(...args);
    stopping.compareAndSet = async (decide) => {
      if ((await backend.readAll())?.syncMeta.inFlight) await barrier;
      return backend.compareAndSet(decide);
    };
    const a = open(api, stopping, undefined, lock.adapter("A"));
    await a.controller.reconcileServerState(1, server(300000));
    a.edit(320000);
    await pass(500);
    const before = await backend.readAll();
    const id = before?.syncMeta.inFlight?.operationId ?? "";
    expect(id).not.toBe("");
    expect(before?.syncMeta.inFlight?.diffs).toHaveLength(1);
    expect(lock.of("A").map(({ kind }) => kind)).toEqual(["acquired"]);
    expect(api.posts).toEqual([]);

    /** Starts a tab the way a page does; no notice of others reaches it. */
    const start = async (
      name: string,
      purgeStorage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
    ) => {
      const tab = open(api, backend, purgeStorage, lock.adapter(name));
      await tab.controller.reconcileServerState(1, server(300000));
      return { ...tab, meta: () => tab.controller.snapshot().syncMeta };
    };
    const rights = async () => {
      let seen: unknown;
      await backend.compareAndSet((_saved, _gate, _pending, stored) => {
        seen = stored;
        return false;
      });
      return seen;
    };
    return {
      a,
      api,
      backend,
      lock,
      id,
      before,
      confirmed,
      postedAt,
      start,
      rights,
      letAGoOn,
    };
  }
  type World = Awaited<ReturnType<typeof heldByA>>;

  const denials = (w: World, tab = "B") =>
    w.lock.of(tab).filter(({ kind }) => kind === "denied");
  async function untilDenied(w: World, count: number, tab = "B") {
    for (let ms = 0; ms < LIMIT_MS && denials(w, tab).length < count; ms += 50)
      await pass(50);
    expect(denials(w, tab).length).toBeGreaterThanOrEqual(count);
  }

  /** Two failed requests of B, then A lets go and nobody tells B. */
  async function contention() {
    const w = await heldByA();
    const b = await w.start("B");
    await untilDenied(w, 2);
    const [first, second] = denials(w);
    expect((second?.at ?? 0) - (first?.at ?? 0)).toBeLessThanOrEqual(LIMIT_MS);
    // The refusal comes at once here, so `at` is also when B asked.
    expect((second?.at ?? 0) - (first?.at ?? 0)).toBeGreaterThanOrEqual(
      MIN_GAP_MS,
    );
    // Held: nothing sent, asked or used up, and the edit is still the same.
    expect(w.api.posts).toEqual([]);
    expect(w.confirmed).toEqual([]);
    expect(await w.backend.readAll()).toEqual(w.before);
    expect(await w.rights()).toEqual({});
    expect(b.meta().inFlight).toMatchObject({
      operationId: w.id,
      diffs: w.before?.syncMeta.inFlight?.diffs,
    });
    expect(b.meta().consecutiveFailures).toBe(0);
    const releasedAt = Date.now();
    w.lock.free();
    await pass(LIMIT_MS);
    return { w, b, releasedAt };
  }

  it("goes on by itself after the first and the repeated request failed", async () => {
    const { w, b, releasedAt } = await contention();
    expect(w.api.posts.map(({ operationId }) => operationId)).toEqual([w.id]);
    expect(w.confirmed.map(({ id }) => id)).toEqual([w.id]);
    expect((w.postedAt[0] ?? Infinity) - releasedAt).toBeLessThanOrEqual(
      LIMIT_MS,
    );
    expect((w.confirmed[0]?.at ?? Infinity) - releasedAt).toBeLessThanOrEqual(
      LIMIT_MS,
    );
    const settled = await w.backend.readAll();
    expect(settled?.syncMeta).toMatchObject({
      inFlight: null,
      queuedDiffs: [],
      serverRevision: 2,
    });
    expect(settled?.localState).toEqual(w.before?.localState);
    expect(b.shown()?.baseMonthlyYen).toBe(320000);
    // The same window once more: nothing follows, and nothing keeps asking.
    const requests = w.lock.log.length;
    await pass(LIMIT_MS);
    expect(w.api.posts).toHaveLength(1);
    expect(w.confirmed).toHaveLength(1);
    expect(w.lock.log).toHaveLength(requests);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("negative control: a single automatic request is not enough", async () => {
    const real = globalThis.setTimeout;
    let booked = 0;
    // Only the lock request is booked with this delay before the first POST.
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      run: () => void,
      ms?: number,
    ) =>
      ms === 1000 && ++booked > 1 ? 0 : real(run, ms)) as typeof setTimeout);
    try {
      const { w } = await contention();
      expect(booked).toBe(2);
      expect(denials(w)).toHaveLength(2);
      expect(w.api.posts).toEqual([]);
      expect(w.confirmed).toEqual([]);
    } finally {
      vi.mocked(globalThis.setTimeout).mockRestore();
    }
  });

  it("books one request at a time, however many steps fail", async () => {
    const w = await heldByA();
    const b = await w.start("B");
    await untilDenied(w, 1);
    // Two steps at once, and both fail.
    await Promise.all([b.controller.flushNow(), b.controller.flushNow()]);
    expect(vi.getTimerCount()).toBe(1);
    const count = denials(w).length;
    await pass(10_000);
    const later = denials(w).slice(count - 1);
    expect(later.length).toBeGreaterThan(5);
    for (const [index, event] of later.slice(1).entries())
      expect(event.at - (later[index]?.at ?? 0)).toBeGreaterThanOrEqual(
        MIN_GAP_MS,
      );
    expect(await w.backend.readAll()).toMatchObject({
      localState: w.before?.localState,
      syncMeta: { inFlight: { operationId: w.id }, consecutiveFailures: 0 },
    });
  });

  it("sends nothing once the other tab has confirmed the edit", async () => {
    const w = await heldByA();
    const b = await w.start("B");
    await untilDenied(w, 2);
    w.letAGoOn();
    await pass(10_000);
    expect(w.api.posts.map(({ operationId }) => operationId)).toEqual([w.id]);
    expect(w.confirmed).toHaveLength(1);
    expect(b.meta()).toMatchObject({ inFlight: null, queuedDiffs: [] });
    expect((await w.backend.readAll())?.syncMeta.inFlight).toBeNull();
    expect(b.shown()?.baseMonthlyYen).toBe(320000);
  });

  it("applies the edit once when two waiting tabs go on together", async () => {
    const w = await heldByA();
    const b = await w.start("B");
    const c = await w.start("C");
    await untilDenied(w, 2, "B");
    await untilDenied(w, 2, "C");
    w.lock.free();
    await pass(10_000);
    expect(w.api.posts.map(({ operationId }) => operationId)).toEqual([w.id]);
    expect(w.confirmed).toHaveLength(1);
    for (const tab of [b, c])
      expect(tab.meta()).toMatchObject({ inFlight: null, queuedDiffs: [] });
  });

  describe("a booked request does not send", () => {
    /** Lets go of the lock and shows that B leaves everything alone. */
    async function staysSilent(w: World) {
      const checks = w.api.checks.length;
      w.lock.free();
      await pass(10_000);
      expect(w.api.posts).toEqual([]);
      expect(w.api.checks).toHaveLength(checks);
      expect(vi.getTimerCount()).toBe(0);
    }

    it("after the access was revoked", async () => {
      const w = await heldByA();
      const b = await w.start("B");
      await untilDenied(w, 1);
      expect(vi.getTimerCount()).toBe(1);
      await b.controller.revokeAndClearLocal();
      expect(vi.getTimerCount()).toBe(0);
      await staysSilent(w);
    });

    it("after another session took over", async () => {
      const w = await heldByA();
      const items = new Map<string, string>();
      const token = "pfp:local-first:session-token:v1";
      const saved = await w.backend.readAll();
      if (!saved) throw new Error("nothing stored");
      items.set(token, "first");
      vi.spyOn(w.backend, "readAll").mockImplementation(() =>
        Promise.resolve(
          structuredClone({
            ...saved,
            syncMeta: { ...saved.syncMeta, sessionToken: "first" },
          }),
        ),
      );
      await w.start("B", {
        getItem: (key) => items.get(key) ?? null,
        setItem: (key, value) => void items.set(key, value),
        removeItem: (key) => void items.delete(key),
      });
      await untilDenied(w, 1);
      items.set(token, "second");
      await staysSilent(w);
    });

    it("after the tab was disposed while it asked for the lock", async () => {
      const w = await heldByA();
      const b = await w.start("B");
      await untilDenied(w, 1);
      const asking = b.controller.flushNow();
      b.controller.dispose();
      await asking;
      expect(vi.getTimerCount()).toBe(0);
      await staysSilent(w);
    });

    it("after another tab stopped the operation", async () => {
      const w = await heldByA();
      await w.start("B");
      await untilDenied(w, 1);
      await w.backend.compareAndSet((_saved, gate) => ({
        gate: {
          ...gate,
          ticket: gate.ticket + 1,
          operations: {
            [w.id]: { ticket: gate.ticket + 1, state: "halted" },
          },
        },
      }));
      await staysSilent(w);
    });

    it("while a conflict is open", async () => {
      const w = await heldByA();
      const b = await w.start("B");
      await untilDenied(w, 1);
      // The server moved on with another value of the same item.
      await b.controller.reconcileServerState(2, server(310000));
      expect(b.controller.pendingConflicts()?.conflicts).toHaveLength(1);
      await staysSilent(w);
      expect(b.controller.pendingConflicts()?.conflicts).toHaveLength(1);
    });

    it("while offline, and goes on when the connection is back", async () => {
      const w = await heldByA();
      await w.start("B");
      await untilDenied(w, 1);
      const connection = { onLine: false };
      vi.stubGlobal("navigator", connection);
      try {
        const requests = w.lock.log.length;
        w.lock.free();
        await pass(10_000);
        expect(w.lock.log).toHaveLength(requests);
        expect(w.api.posts).toEqual([]);
        expect(await w.rights()).toEqual({});
        connection.onLine = true;
        await pass(LIMIT_MS);
        expect(w.api.posts.map(({ operationId }) => operationId)).toEqual([
          w.id,
        ]);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe("what changes after a booked request has started", () => {
    /** A's own POST is refused with a 503 while B waits for the lock. */
    async function refusedInA() {
      const w = await heldByA();
      const [commit] = w.api.script.post as [Reply];
      const refusedAt: number[] = [];
      w.api.script.post = [
        (id) => {
          refusedAt.push(Date.now());
          return json(503)(id);
        },
        commit,
      ];
      const b = await w.start("B");
      await untilDenied(w, 1);
      w.letAGoOn();
      for (let ms = 0; ms < 1000 && refusedAt.length === 0; ms += 10)
        await pass(10);
      expect(refusedAt).toHaveLength(1);
      return { ...w, b, refusedAt: refusedAt[0] ?? 0 };
    }

    it("does not overtake the backoff of the tab that sent", async () => {
      const w = await refusedInA();
      await pass(1900);
      expect(w.api.posts).toHaveLength(1);
      await pass(10_000);
      expect(w.api.posts.map(({ operationId }) => operationId)).toEqual([
        w.id,
        w.id,
      ]);
      expect((w.postedAt[0] ?? 0) - w.refusedAt).toBeGreaterThanOrEqual(2000);
      expect(w.confirmed).toHaveLength(1);
      expect(w.b.meta()).toMatchObject({ inFlight: null, queuedDiffs: [] });
      expect(vi.getTimerCount()).toBe(0);
    });

    it("goes on after that backoff if the tab that sent is gone", async () => {
      const w = await refusedInA();
      await pass(100);
      w.a.controller.dispose();
      await pass(1800);
      expect(w.api.posts).toHaveLength(1);
      await pass(LIMIT_MS);
      expect(w.api.posts).toHaveLength(2);
      expect((w.postedAt[0] ?? 0) - w.refusedAt).toBeGreaterThanOrEqual(2000);
      expect(w.confirmed).toHaveLength(1);
    });

    it("keeps to it when another step fails to get the lock meanwhile", async () => {
      const w = await refusedInA();
      await pass(1100);
      w.a.controller.dispose();
      // B waits until 2 seconds after it learned of the refusal.
      void w.lock
        .adapter("other")
        .tryExclusive("", () => new Promise(() => {}));
      await w.b.controller.flushNow();
      w.lock.free();
      await pass(1700);
      expect(w.api.posts).toHaveLength(1);
      await pass(LIMIT_MS);
      expect(w.api.posts).toHaveLength(2);
      expect(w.confirmed).toHaveLength(1);
    });

    /**
     * B gets the lock, and `change` happens at the storage call `index` of that
     * step (0: with the lock itself). Returns what left B after it.
     */
    async function changedAt(index: number, change: (b: Tab) => void) {
      const w = await heldByA();
      const b = await w.start("B");
      await untilDenied(w, 1);
      let changed = false;
      let calls = 0;
      const late: string[] = [];
      for (const kind of ["post", "check"] as const) {
        const [reply] = w.api.script[kind] as [Reply];
        w.api.script[kind] = [
          (id) => {
            if (changed) late.push(kind);
            return reply(id);
          },
        ];
      }
      const at = (call: number) => {
        if (call !== index || changed) return;
        changed = true;
        change(b);
      };
      const inner = w.backend.compareAndSet.bind(w.backend);
      w.lock.onGrant.set("B", () => {
        at(0);
        vi.spyOn(w.backend, "compareAndSet").mockImplementation((decide) => {
          at(++calls);
          return inner(decide);
        });
      });
      w.lock.free();
      await pass(3000);
      expect(changed).toBe(true);
      return { w, b, late };
    }
    type Tab = Awaited<ReturnType<World["start"]>>;

    // Read of the gate, lookup, its reflection, reserved right, POST.
    const calls = [0, 1, 2, 3, 4];

    it.each(calls)("disposed at call %i: nothing leaves", async (index) => {
      const { w, late } = await changedAt(index, (b) => {
        b.controller.dispose();
      });
      expect(late).toEqual([]);
      expect(w.api.posts).toEqual([]);
      expect(await w.rights()).toEqual({});
      expect((await w.backend.readAll())?.localState).toEqual(
        w.before?.localState,
      );
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each(calls)("offline at call %i: used up nothing", async (index) => {
      const connection = { onLine: true };
      vi.stubGlobal("navigator", connection);
      try {
        const { w, b, late } = await changedAt(index, () => {
          connection.onLine = false;
        });
        expect(late).toEqual([]);
        expect(w.api.posts).toEqual([]);
        expect(await w.rights()).toEqual({});
        expect(b.meta()).toMatchObject({
          inFlight: { operationId: w.id },
          consecutiveFailures: 0,
        });
        connection.onLine = true;
        await pass(LIMIT_MS);
        expect(w.api.posts.map(({ operationId }) => operationId)).toEqual([
          w.id,
        ]);
        expect(w.confirmed).toHaveLength(1);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  it("asks for nothing when there is nothing to send", async () => {
    const lock = sharedLock();
    const tab = open(fakeServer(), undefined, undefined, lock.adapter("B"));
    await tab.controller.reconcileServerState(1, server(300000));
    void lock.adapter("other").tryExclusive("", () => new Promise(() => {}));
    await tab.controller.flushNow();
    expect(lock.of("B").map(({ kind }) => kind)).toEqual(["denied"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  describe("the backoff after a refused POST stays as it is", () => {
    /** The POST got a 503; the next one is booked 2 seconds after it. */
    async function backingOff(api = fakeServer()) {
      api.script.post = [json(503)];
      const lock = sharedLock();
      const tab = open(api, undefined, undefined, lock.adapter("B"));
      await tab.controller.reconcileServerState(1, server(300000));
      tab.edit(320000);
      for (let ms = 0; ms < 1000 && api.posts.length === 0; ms += 10)
        await pass(10);
      expect(api.posts).toHaveLength(1);
      const failures = () =>
        tab.controller.snapshot().syncMeta.consecutiveFailures;
      const denied = () => lock.of("B").filter(({ kind }) => kind === "denied");
      return { ...tab, api, lock, failures, denied };
    }

    it("when a later step fails to get the lock", async () => {
      const t = await backingOff();
      expect(t.failures()).toBe(1);
      void t.lock
        .adapter("other")
        .tryExclusive("", () => new Promise(() => {}));
      t.edit(330000);
      await pass(500);
      expect(t.denied()).toHaveLength(1);
      t.lock.free();
      await pass(1300);
      expect(t.api.posts).toHaveLength(1);
      expect(t.failures()).toBe(1);
      await pass(400);
      expect(t.api.posts).toHaveLength(2);
      expect(t.failures()).toBe(2);
    });

    it("when its own step fails to get the lock as well", async () => {
      const t = await backingOff();
      void t.lock
        .adapter("other")
        .tryExclusive("", () => new Promise(() => {}));
      await pass(1200);
      // Fails shortly before the backoff ends: that is not booked on its own.
      t.edit(330000);
      await pass(5000);
      const denied = t.denied().slice(1);
      expect(denied.length).toBeGreaterThan(2);
      for (const [index, event] of denied.slice(1).entries())
        expect(event.at - (denied[index]?.at ?? 0)).toBeGreaterThanOrEqual(
          MIN_GAP_MS,
        );
      expect(t.api.posts).toHaveLength(1);
      expect(t.failures()).toBe(1);
    });

    /** A step fails to get the lock while this very tab's POST is open. */
    async function failsBehindOwnSend() {
      const api = fakeServer();
      const lock = sharedLock();
      let answer!: (response: Response) => void;
      const first = new Promise<Response>((resolve) => (answer = resolve));
      const inner = api.fetchImpl;
      api.fetchImpl = (async (url: string, init?: RequestInit) => {
        const response = await inner(url, init);
        return init?.method === "POST" && api.posts.length === 1
          ? first
          : response;
      }) as unknown as typeof fetch;
      api.script.post = [json(503)];
      const tab = open(api, undefined, undefined, lock.adapter("B"));
      await tab.controller.reconcileServerState(1, server(300000));
      tab.edit(320000);
      await pass(500);
      expect(api.posts).toHaveLength(1);
      void tab.controller.flushNow();
      await pass(100);
      expect(lock.of("B").at(-1)?.kind).toBe("denied");
      return { ...tab, api, lock, answer };
    }

    it("when the lock was held by a send of this very tab", async () => {
      const t = await failsBehindOwnSend();
      t.answer(Response.json(null, { status: 503 }));
      await pass(1900);
      expect(t.api.posts).toHaveLength(1);
      expect(t.controller.snapshot().syncMeta.consecutiveFailures).toBe(1);
      await pass(200);
      expect(t.api.posts).toHaveLength(2);
    });

    it("and nothing follows when that send is refused for good", async () => {
      const t = await failsBehindOwnSend();
      const { operationId } = t.api.posts[0] as Post;
      t.answer(
        Response.json({ error: "synthetic", operationId }, { status: 422 }),
      );
      await pass(100);
      const { syncMeta } = t.controller.snapshot();
      expect(syncMeta).toMatchObject({
        lastErrorKind: "permanent",
        inFlight: { operationId },
      });
      const requests = t.lock.log.length;
      const notices = t.escalations.length;
      await pass(10_000);
      expect(t.api.posts).toHaveLength(1);
      expect(t.api.checks).toEqual([]);
      expect(t.lock.log).toHaveLength(requests);
      expect(t.escalations).toHaveLength(notices);
      expect(t.controller.snapshot().syncMeta).toEqual(syncMeta);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

describe("TASK-197: the outbox is replaced before its step has sent", () => {
  /** Fixed before the run: see the acceptance of TASK-197. */
  const LIMIT_MS = 5000;
  /** Longer than the longest backoff. */
  const WATCH_MS = 35_000;
  const EDIT = 320000;

  /** The confirmed version: p1 is edited here, p2 only by others. */
  const version = (p1: number, p2: number) => ({
    ...syntheticHistory(),
    payrollPlans: [plan(p1), { ...plan(p2), id: "p2", targetYear: 2025 }],
  });

  /** Applies a POST on the current base only, and keeps every value. */
  function modelServer() {
    const values = new Map([
      ["p1", 300000],
      ["p2", 200000],
    ]);
    const model = { revision: 1, values };
    const records = new Map<string, number>();
    const posts: { id: string; base: number; yen: number; at: number }[] = [];
    const confirmed: { id: string; yen: number }[] = [];
    const checks: string[] = [];
    const script = {
      post: [] as ("commit" | "commit, then 409" | 503 | 422)[],
      check: "record" as "record" | 503,
    };
    let hold: { arrived: () => void; go: Promise<void> } | undefined;
    const commit = (id: string, base: number, yen: number) => {
      const known = records.get(id);
      if (known !== undefined) return Response.json({ newRevision: known });
      if (base !== model.revision) return Response.json(null, { status: 409 });
      model.revision += 1;
      values.set("p1", yen);
      records.set(id, model.revision);
      confirmed.push({ id, yen });
      return Response.json({ newRevision: model.revision });
    };
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (url !== "/api/diff") {
        const id = url.slice("/api/ops/".length);
        checks.push(id);
        if (script.check === 503) return Response.json(null, { status: 503 });
        const known = records.get(id);
        return known === undefined ? notFound(id) : foundAt(known)(id);
      }
      const body = JSON.parse(init?.body as string) as {
        operationId: string;
        baseRevision: number;
        diffs: { path: string; value: PayrollPlan }[];
      };
      const id = body.operationId;
      expect(body.diffs.map(({ path }) => path)).toEqual([
        "actuals.payroll.p1",
      ]);
      const yen = body.diffs[0]?.value.baseMonthlyYen ?? 0;
      posts.push({ id, base: body.baseRevision, yen, at: Date.now() });
      const kind = script.post.shift() ?? "commit";
      const held = hold;
      hold = undefined;
      held?.arrived();
      await held?.go;
      if (kind === 503) return Response.json(null, { status: 503 });
      if (kind === 422)
        return Response.json(
          { error: "synthetic", operationId: id },
          { status: 422 },
        );
      const answer = commit(id, body.baseRevision, yen);
      return kind === "commit" ? answer : Response.json(null, { status: 409 });
    }) as unknown as typeof fetch;
    return {
      model,
      posts,
      confirmed,
      checks,
      script,
      fetchImpl,
      /** Another device changes one item. */
      advance(item: "p1" | "p2", yen: number) {
        model.revision += 1;
        values.set(item, yen);
      },
      /** The next POST waits before the server looks at it. */
      holdPost() {
        let arrived!: () => void;
        let answer!: () => void;
        const arrival = new Promise<void>((resolve) => (arrived = resolve));
        hold = { arrived, go: new Promise((resolve) => (answer = resolve)) };
        return { arrival, answer: () => answer() };
      },
    };
  }

  type LockEvent = { tab: string; kind: "denied" | "acquired" | "released" };
  /** One lock for all tabs. A barrier holds a step between grant and start. */
  function barrierLock() {
    let holder: symbol | null = null;
    const log: LockEvent[] = [];
    const barriers = new Map<
      string,
      { reached: () => void; go: Promise<void> }
    >();
    const adapter = (tab: string): LockAdapter => ({
      async tryExclusive(_name, task) {
        log.push({ tab, kind: holder ? "denied" : "acquired" });
        if (holder) return { acquired: false };
        const own = Symbol(tab);
        holder = own;
        try {
          const barrier = barriers.get(tab);
          barriers.delete(tab);
          barrier?.reached();
          await barrier?.go;
          return { acquired: true, value: await task() };
        } finally {
          holder = null;
          log.push({ tab, kind: "released" });
        }
      },
    });
    return {
      log,
      adapter,
      count: (tab: string, kind: LockEvent["kind"]) =>
        log.filter((event) => event.tab === tab && event.kind === kind).length,
      /** The next step of `tab` stops with the lock in hand. */
      holdGrant(tab: string) {
        let reached!: () => void;
        let go!: () => void;
        const grant = new Promise<void>((resolve) => (reached = resolve));
        barriers.set(tab, {
          reached,
          go: new Promise((resolve) => (go = resolve)),
        });
        return { grant, release: () => go() };
      },
      /** Another tab holds the lock until the returned call. */
      async take() {
        let free!: () => void;
        const until = new Promise<void>((resolve) => (free = resolve));
        void adapter("other").tryExclusive("", () => until);
        await pass(0);
        return () => free();
      },
    };
  }

  /** `B` has the edit stored and nothing booked or sent. */
  async function edited() {
    const api = modelServer();
    const lock = barrierLock();
    const backend = new MemoryLocalFirstBackend();
    const tab = open(
      api as unknown as ReturnType<typeof fakeServer>,
      backend,
      undefined,
      lock.adapter("B"),
    );
    const read = () => {
      const { values, revision } = api.model;
      return tab.controller.reconcileServerState(
        revision,
        version(values.get("p1") ?? 0, values.get("p2") ?? 0),
      );
    };
    await read();
    const free = await lock.take();
    tab.controller.applyPayrollEdit(plan(EDIT), "blur-or-leave");
    await pass(200);
    expect((await backend.readAll())?.syncMeta.queuedDiffs).toHaveLength(1);
    const meta = () => tab.controller.snapshot().syncMeta;
    return { ...tab, api, lock, read, free, meta };
  }
  type World = Awaited<ReturnType<typeof edited>>;

  /** The step of a return to the screen has the lock and has not started. */
  async function granted(w: World) {
    const barrier = w.lock.holdGrant("B");
    w.free();
    await pass(0);
    void w.controller.flushNow();
    await barrier.grant;
    expect(vi.getTimerCount()).toBe(0);
    return barrier;
  }

  /** Another device moved p2: the rebuilt queue carries the same edit. */
  async function replace(w: World, item: "p1" | "p2" = "p2", yen = 210000) {
    w.api.advance(item, yen);
    await w.read();
    expect(w.api.posts).toEqual([]);
  }

  function expectConfirmedOnce(w: World, p2 = 210000) {
    expect(w.api.confirmed.filter(({ yen }) => yen === EDIT)).toHaveLength(1);
    expect(w.api.confirmed).toHaveLength(1);
    expect(Object.fromEntries(w.api.model.values)).toEqual({ p1: EDIT, p2 });
    expect(w.meta()).toMatchObject({
      inFlight: null,
      queuedDiffs: [],
      serverRevision: w.api.model.revision,
    });
    expect(
      w.controller
        .currentState()
        ?.payrollPlans.map(({ baseMonthlyYen }) => baseMonthlyYen),
    ).toEqual([EDIT, p2]);
  }

  /** Nothing is booked, asked or sent any more. */
  async function expectQuiet(w: World) {
    const seen = () => [w.lock.log.length, w.api.posts, w.api.checks];
    const before = structuredClone(seen());
    expect(vi.getTimerCount()).toBe(0);
    const booked = vi.spyOn(globalThis, "setTimeout");
    await pass(WATCH_MS);
    expect(booked).not.toHaveBeenCalled();
    booked.mockRestore();
    expect(seen()).toEqual(before);
  }

  describe("A1: the edit goes out by itself, once", () => {
    it("replaced between the grant of the lock and the step", async () => {
      const w = await edited();
      const barrier = await granted(w);
      await replace(w);
      const releasedAt = Date.now();
      const booked = vi.spyOn(globalThis, "setTimeout");
      barrier.release();
      await pass(LIMIT_MS);
      // One wake-up, and none that merely asks for nothing.
      expect(booked.mock.calls.map(([, delayMs]) => delayMs)).toEqual([0]);
      booked.mockRestore();
      expect(w.api.posts).toHaveLength(1);
      expect(w.api.posts[0]).toMatchObject({ base: 2, yen: EDIT });
      expect((w.api.posts[0]?.at ?? Infinity) - releasedAt).toBeLessThanOrEqual(
        LIMIT_MS,
      );
      expectConfirmedOnce(w);
      await expectQuiet(w);
    });

    it("replaced between the stored operation and the POST", async () => {
      const w = await edited();
      // The notice of another tab arrives while the operation is being stored:
      // its reload ends after that, but before the gate has been read.
      let stored: string | undefined;
      const inner = w.backend.compareAndSet.bind(w.backend);
      let replaced = false;
      vi.spyOn(w.backend, "compareAndSet").mockImplementation(
        async (decide) => {
          const id = (await w.backend.readAll())?.syncMeta.inFlight
            ?.operationId;
          if (id && !replaced) {
            replaced = true;
            stored = id;
            await w.controller.reloadFromLocalStore();
            expect(w.api.posts).toEqual([]);
          }
          return inner(decide);
        },
      );
      w.free();
      await pass(0);
      await w.controller.flushNow();
      expect(replaced).toBe(true);
      // That step sent nothing; one wake-up is left for the rebuilt queue.
      expect(w.api.posts).toEqual([]);
      expect(vi.getTimerCount()).toBe(1);
      await pass(LIMIT_MS);
      expect(w.api.posts.map(({ id }) => id)).toEqual([stored]);
      expectConfirmedOnce(w, 200000);
      await expectQuiet(w);
    });

    it("control: not replaced, the step itself sends", async () => {
      const w = await edited();
      const barrier = await granted(w);
      barrier.release();
      await pass(0);
      expect(w.api.posts).toHaveLength(1);
      expectConfirmedOnce(w, 200000);
      await expectQuiet(w);
    });
  });

  describe("A2a: together with the repeated request of TASK-196", () => {
    it("joins the request that a refused step has booked meanwhile", async () => {
      const w = await edited();
      await w.controller.flushNow();
      expect(w.lock.count("B", "denied")).toBeGreaterThan(0);
      expect(vi.getTimerCount()).toBe(1);
      const barrier = w.lock.holdGrant("B");
      w.free();
      await pass(1000);
      await barrier.grant;
      expect(vi.getTimerCount()).toBe(0);
      const denied = w.lock.count("B", "denied");
      await w.controller.flushNow();
      expect(w.lock.count("B", "denied")).toBe(denied + 1);
      expect(vi.getTimerCount()).toBe(1);
      await replace(w);
      barrier.release();
      await pass(0);
      // Still that one, at its own time.
      expect(vi.getTimerCount()).toBe(1);
      expect(w.api.posts).toEqual([]);
      await pass(LIMIT_MS);
      expect(w.api.posts).toHaveLength(1);
      expectConfirmedOnce(w);
      await expectQuiet(w);
    });

    it("goes on when a return to the screen took that request over", async () => {
      const w = await edited();
      await w.controller.flushNow();
      expect(vi.getTimerCount()).toBe(1);
      const barrier = await granted(w);
      await replace(w);
      barrier.release();
      await pass(LIMIT_MS);
      expect(w.api.posts).toHaveLength(1);
      expectConfirmedOnce(w);
      await expectQuiet(w);
    });

    it("sends nothing if another tab has confirmed the edit", async () => {
      const w = await edited();
      const barrier = await granted(w);
      const other = open(
        w.api as unknown as ReturnType<typeof fakeServer>,
        w.backend,
      );
      await other.controller.reconcileServerState(1, version(300000, 200000));
      await other.controller.flushNow();
      expect(w.api.confirmed).toHaveLength(1);
      await w.controller.reloadFromLocalStore();
      barrier.release();
      await pass(LIMIT_MS);
      expect(w.api.posts).toHaveLength(1);
      expectConfirmedOnce(w, 200000);
      await expectQuiet(w);
    });
  });

  describe("A2b: together with a 409 and a return to the screen", () => {
    /** The recovered POST is on its way; `meanwhile` happens on the server. */
    async function firstPost(meanwhile: (w: World) => void) {
      const w = await edited();
      const barrier = await granted(w);
      await replace(w);
      const post = w.api.holdPost();
      barrier.release();
      await pass(0);
      await post.arrival;
      expect(w.api.posts).toHaveLength(1);
      meanwhile(w);
      return { w, answer: post.answer, first: w.api.posts[0]?.id };
    }
    /** A return to the screen while the POST holds the lock. */
    async function returnBehind(w: World) {
      const denied = w.lock.count("B", "denied");
      expect(vi.getTimerCount()).toBe(0);
      await w.controller.flushNow();
      expect(w.lock.count("B", "denied")).toBe(denied + 1);
      expect(vi.getTimerCount()).toBe(1);
    }

    it.each(["before", "after"] as const)(
      "return %s the answer: one successor, never the old id again",
      async (when) => {
        const { w, answer, first } = await firstPost(({ api }) =>
          api.advance("p2", 220000),
        );
        if (when === "before") await returnBehind(w);
        answer();
        await pass(0);
        expect(w.controller.needsCanonicalRefresh()).toBe(true);
        expect(w.api.checks).toEqual([first]);
        await w.read();
        if (when === "after") await w.controller.flushNow();
        await pass(LIMIT_MS);
        expect(w.api.posts).toHaveLength(2);
        expect(w.api.posts[1]).toMatchObject({ base: 3, yen: EDIT });
        expect(w.api.posts[1]?.id).not.toBe(first);
        expect(w.api.confirmed.map(({ id }) => id)).toEqual([
          w.api.posts[1]?.id,
        ]);
        expectConfirmedOnce(w, 220000);
        await expectQuiet(w);
      },
    );

    it("replaced once more during that return: still one successor", async () => {
      const { w, answer, first } = await firstPost(({ api }) =>
        api.advance("p2", 220000),
      );
      answer();
      await pass(0);
      const barrier = w.lock.holdGrant("B");
      void w.controller.flushNow();
      await barrier.grant;
      await w.read();
      barrier.release();
      await pass(LIMIT_MS);
      expect(w.api.posts).toHaveLength(2);
      expect(w.api.posts[1]?.id).not.toBe(first);
      expectConfirmedOnce(w, 220000);
      await expectQuiet(w);
    });

    it("the same item was changed: waits for the choice", async () => {
      const { w, answer } = await firstPost(({ api }) =>
        api.advance("p1", 310000),
      );
      await returnBehind(w);
      answer();
      await pass(0);
      await w.read();
      expect(w.controller.pendingConflicts()?.conflicts).toHaveLength(1);
      await w.controller.flushNow();
      await expectQuiet(w);
      expect(w.api.posts).toHaveLength(1);
      expect(w.api.confirmed).toEqual([]);
      expect(w.shown()?.baseMonthlyYen).toBe(EDIT);
    });

    it("the first POST was applied after all: no successor", async () => {
      const w = await edited();
      const barrier = await granted(w);
      await replace(w);
      w.api.script.post = ["commit, then 409"];
      const post = w.api.holdPost();
      barrier.release();
      await pass(0);
      await post.arrival;
      await returnBehind(w);
      post.answer();
      await pass(LIMIT_MS);
      expect(w.api.posts).toHaveLength(1);
      expectConfirmedOnce(w);
      await expectQuiet(w);
    });

    it("its fate stays unknown: nothing overtakes it", async () => {
      const { w, answer, first } = await firstPost(({ api }) => {
        api.advance("p2", 220000);
        api.script.check = 503;
      });
      await returnBehind(w);
      answer();
      await pass(0);
      await w.read();
      await w.controller.flushNow();
      await pass(WATCH_MS);
      expect(w.api.posts).toHaveLength(1);
      expect(w.meta().inFlight?.operationId).toBe(first);
      expect(w.api.confirmed).toEqual([]);
      expect(w.shown()?.baseMonthlyYen).toBe(EDIT);
    });
  });

  it("does not send before the end of a backoff that is booked", async () => {
    const w = await edited();
    w.api.script.post = [503];
    w.free();
    await pass(0);
    await w.controller.flushNow();
    expect(w.api.posts).toHaveLength(1);
    const refusedAt = w.api.posts[0]?.at ?? 0;
    expect(vi.getTimerCount()).toBe(1);
    // The step of a later edit is granted the lock and then replaced.
    await pass(500);
    const barrier = w.lock.holdGrant("B");
    w.controller.applyPayrollEdit(plan(EDIT), "blur-or-leave");
    w.controller.applyPayrollEdit(plan(EDIT + 1), "blur-or-leave");
    await pass(200);
    await barrier.grant;
    await w.controller.reloadFromLocalStore();
    barrier.release();
    await pass(1200);
    expect(w.api.posts).toHaveLength(1);
    await pass(LIMIT_MS);
    expect((w.api.posts[1]?.at ?? 0) - refusedAt).toBeGreaterThanOrEqual(2000);
    expect(w.api.confirmed.map(({ yen }) => yen)).toEqual([EDIT, EDIT + 1]);
    await expectQuiet(w);
  });

  describe("books nothing for a rebuilt queue that may not send", () => {
    async function silent(change: (w: World) => unknown, posts = 0) {
      const w = await edited();
      const barrier = await granted(w);
      await change(w);
      const requests = w.lock.count("B", "acquired");
      const booked = vi.spyOn(globalThis, "setTimeout");
      barrier.release();
      await pass(WATCH_MS);
      expect(booked).not.toHaveBeenCalled();
      booked.mockRestore();
      expect(w.lock.count("B", "acquired")).toBe(requests);
      expect(w.api.posts).toHaveLength(posts);
      expect(w.api.checks).toEqual([]);
      return w;
    }

    it("while a conflict is open", async () => {
      const w = await silent((world) => replace(world, "p1", 310000));
      expect(w.controller.pendingConflicts()?.conflicts).toHaveLength(1);
      expect(w.shown()?.baseMonthlyYen).toBe(EDIT);
    });

    it("when it is empty", async () => {
      const w = await silent((world) => replace(world, "p1", EDIT));
      expect(w.meta().queuedDiffs).toEqual([]);
    });

    it("after the access was revoked", async () => {
      await silent(async (w) => {
        await replace(w);
        await w.controller.revokeAndClearLocal();
      });
    });

    it("after the tab was disposed", async () => {
      await silent(async (w) => {
        await replace(w);
        w.controller.dispose();
      });
    });

    it.each(["permanent", "halted", "confirm"] as const)(
      "when the stored operation is %s",
      async (state) => {
        const w = await silent(async (world) => {
          const saved = await world.backend.readAll();
          if (!saved) throw new Error("no stored copy");
          const { syncMeta } = saved;
          await world.backend.writeAtomic({
            ...saved,
            syncMeta: {
              ...syncMeta,
              lastErrorKind: state === "permanent" ? state : null,
              queuedDiffs: [],
              inFlight: {
                operationId: PEER_OP,
                baseRevision: 1,
                diffs: syncMeta.queuedDiffs,
                createdAt: "2026-12-24T00:00:00.000Z",
                status: "in-flight",
              },
            },
          });
          if (state !== "permanent")
            await world.backend.compareAndSet((_saved, gate) => ({
              gate: {
                ...gate,
                ticket: gate.ticket + 1,
                operations: { [PEER_OP]: { ticket: gate.ticket + 1, state } },
              },
            }));
          await world.controller.reloadFromLocalStore();
        });
        expect(w.meta().inFlight?.operationId).toBe(PEER_OP);
      },
    );

    it("while offline, until the connection is back", async () => {
      const connection = { onLine: true };
      vi.stubGlobal("navigator", connection);
      try {
        const w = await silent(async (world) => {
          await replace(world);
          connection.onLine = false;
        });
        connection.onLine = true;
        // What the page does on the `online` event.
        await w.controller.flushNow();
        expect(w.api.posts).toHaveLength(1);
        expectConfirmedOnce(w);
        await expectQuiet(w);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});
