import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCanonicalRetry } from "../src/app/web/canonical-retry";
import {
  createHttpDiffTransport,
  LocalFirstController,
  type LocalFirstEscalation,
} from "../src/app/web/local-first/controller";
import { MemoryLocalFirstBackend } from "../src/app/web/local-first/idb-store";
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
    locks: {
      tryExclusive: async (_name, task) => ({
        acquired: true,
        value: await task(),
      }),
    },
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
