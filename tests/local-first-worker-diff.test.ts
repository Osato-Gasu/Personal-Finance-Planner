import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import worker, { type Env } from "../src/sync/worker";
import type {
  DomainDiff,
  LocalFirstDocument,
} from "../src/app/web/local-first/types";

const db = new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"));

const env: Env = {
  ORIGIN: "https://synthetic.invalid",
  ISSUER: "https://synthetic.cloudflareaccess.com",
  AUDIENCE: "synthetic",
  OWNER_EMAIL: "owner@example.invalid",
  DB: {
    prepare(sql) {
      const query = db.prepare(sql);
      let values: (string | number)[] = [];
      return {
        bind(...args) {
          values = args;
          return this;
        },
        first<T>() {
          return Promise.resolve((query.get(...values) ?? null) as T | null);
        },
      };
    },
  },
  ASSETS: { fetch: () => Promise.resolve(new Response("asset")) },
};

const pair = await generateKeyPair("RS256");
const validToken = await new SignJWT({
  email: env.OWNER_EMAIL,
  type: "app",
})
  .setProtectedHeader({ alg: "RS256", kid: "synthetic" })
  .setSubject("synthetic")
  .setIssuedAt()
  .setExpirationTime("5m")
  .setAudience(env.AUDIENCE)
  .setIssuer(env.ISSUER)
  .sign(pair.privateKey);

beforeAll(async () => {
  const jwk = await exportJWK(pair.publicKey);
  vi.stubGlobal("fetch", () =>
    Promise.resolve(Response.json({ keys: [{ ...jwk, kid: "synthetic" }] })),
  );
});

afterAll(() => {
  db.close();
  vi.unstubAllGlobals();
});

function callGet(path: string, token = validToken) {
  return worker.fetch(
    new Request(env.ORIGIN + path, {
      headers: {
        "Cf-Access-Jwt-Assertion": token,
      },
    }),
    env,
  );
}

function callDiff(
  body: unknown,
  opts: {
    token?: string;
    origin?: string;
    ifMatch?: string;
    raw?: string;
  } = {},
) {
  const headers: Record<string, string> = {
    "Cf-Access-Jwt-Assertion": opts.token ?? validToken,
    Origin: opts.origin ?? env.ORIGIN,
    "Content-Type": "application/json",
  };
  if (opts.ifMatch !== undefined) headers["If-Match"] = opts.ifMatch;
  return worker.fetch(
    new Request(env.ORIGIN + "/api/diff", {
      method: "POST",
      headers,
      body: opts.raw ?? JSON.stringify(body),
    }),
    env,
  );
}

it("rejects unauthorized and cross-origin diff/ops requests", async () => {
  const opId = crypto.randomUUID();
  expect((await callGet("/api/diff-state", "")).status).toBe(403);
  expect((await callGet(`/api/ops/${opId}`, "")).status).toBe(403);
  expect(
    (
      await callDiff(
        { operationId: opId, baseRevision: 0, diffs: [] },
        { origin: "https://evil.invalid" },
      )
    ).status,
  ).toBe(403);
});

it("applies domain diffs across actuals/assumptions/ui and keeps legacy /api/state untouched", async () => {
  expect(await (await callGet("/api/diff-state")).json()).toBeNull();
  expect(await (await callGet("/api/state")).json()).toBeNull();

  const op1 = crypto.randomUUID();
  const diffs: DomainDiff[] = [
    {
      domain: "payroll",
      layer: "actuals",
      path: "actuals.payroll.baseSalaryYen",
      op: "set",
      value: 350000,
    },
    {
      domain: "nisa",
      layer: "assumptions",
      path: "assumptions.nisaSim.monthlyContributionYen",
      op: "set",
      value: 50000,
    },
    {
      domain: "ui",
      layer: "ui",
      path: "ui.sortOrder",
      op: "set",
      value: "amount-desc",
    },
    {
      domain: "accounts",
      layer: "actuals",
      path: "actuals.accounts[acc-1]",
      op: "set",
      rowId: "acc-1",
      value: { id: "acc-1", name: "合成銀行", balanceYen: 1200000 },
    },
  ];
  const res = await callDiff(
    { operationId: op1, baseRevision: 0, diffs },
    { ifMatch: '"0"' },
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    applied: boolean;
    idempotent: boolean;
    newRevision: number;
    serverState: LocalFirstDocument;
  };
  expect(body.applied).toBe(true);
  expect(body.idempotent).toBe(false);
  expect(body.newRevision).toBe(1);
  expect(body.serverState.actuals.payroll.baseSalaryYen).toBe(350000);
  expect(body.serverState.assumptions.nisaSim.monthlyContributionYen).toBe(
    50000,
  );
  expect(body.serverState.ui.sortOrder).toBe("amount-desc");
  expect(body.serverState.actuals.accounts).toEqual([
    { id: "acc-1", name: "合成銀行", balanceYen: 1200000 },
  ]);

  // Legacy /api/state stays completely unaffected.
  expect(await (await callGet("/api/state")).json()).toBeNull();

  // Record delete works.
  const op2 = crypto.randomUUID();
  const delRes = await callDiff({
    operationId: op2,
    baseRevision: 1,
    diffs: [
      {
        domain: "ui",
        layer: "ui",
        path: "ui.sortOrder",
        op: "delete",
      },
    ],
  });
  expect(delRes.status).toBe(200);
  const delBody = (await delRes.json()) as {
    newRevision: number;
    serverState: LocalFirstDocument;
  };
  expect(delBody.newRevision).toBe(2);
  expect(delBody.serverState.ui.sortOrder).toBeUndefined();
});

it("persists tombstones durably and prevents resurrection via stale set", async () => {
  const deletedAt = "2026-12-21T10:00:00.000Z";
  const opDel = crypto.randomUUID();
  const delRes = await callDiff({
    operationId: opDel,
    baseRevision: 2,
    diffs: [
      {
        domain: "accounts",
        layer: "actuals",
        path: "actuals.accounts[acc-1]",
        op: "tombstone",
        rowId: "acc-1",
        deletedAt,
      },
    ],
  });
  expect(delRes.status).toBe(200);
  const delBody = (await delRes.json()) as {
    newRevision: number;
    serverState: LocalFirstDocument;
  };
  expect(delBody.newRevision).toBe(3);
  expect(delBody.serverState.actuals.accounts[0]?.deletedAt).toBe(deletedAt);

  // Attempt to resurrect with a non-tombstone set.
  const opResurrect = crypto.randomUUID();
  const res = await callDiff({
    operationId: opResurrect,
    baseRevision: 3,
    diffs: [
      {
        domain: "accounts",
        layer: "actuals",
        path: "actuals.accounts[acc-1]",
        op: "set",
        rowId: "acc-1",
        value: { id: "acc-1", name: "復活試行", balanceYen: 999999 },
      },
    ],
  });
  expect(res.status).toBe(200);
  const after = (await res.json()) as {
    newRevision: number;
    serverState: LocalFirstDocument;
  };
  expect(after.newRevision).toBe(4);
  expect(after.serverState.actuals.accounts[0]?.deletedAt).toBe(deletedAt);
  expect(after.serverState.actuals.accounts[0]?.name).not.toBe("復活試行");

  const diffState = (await (await callGet("/api/diff-state")).json()) as {
    revision: number;
    tombstones: { collection: string; rowId: string; deletedAt: string }[];
  };
  expect(diffState.revision).toBe(4);
  expect(diffState.tombstones).toEqual([
    { collection: "accounts", rowId: "acc-1", deletedAt },
  ]);
});

it("supports idempotent operationId replay and GET /api/ops reconciliation", async () => {
  const opId = crypto.randomUUID();
  const payload = {
    operationId: opId,
    baseRevision: 4,
    diffs: [
      {
        domain: "payroll",
        layer: "actuals",
        path: "actuals.payroll.overtimeYen",
        op: "set",
        value: 45000,
      },
    ],
  };
  const first = await callDiff(payload);
  expect(first.status).toBe(200);
  expect((await first.json()) as { newRevision: number }).toMatchObject({
    applied: true,
    idempotent: false,
    newRevision: 5,
  });

  // Replay exact same operationId -> idempotent 200 without bumping revision.
  const replay = await callDiff(payload);
  expect(replay.status).toBe(200);
  expect(await replay.json()).toEqual({
    applied: true,
    idempotent: true,
    operationId: opId,
    newRevision: 5,
  });

  // GET /api/ops/:operationId finds committed operation.
  const found = await callGet(`/api/ops/${opId}`);
  expect(found.status).toBe(200);
  expect(await found.json()).toEqual({
    found: true,
    operationId: opId,
    newRevision: 5,
  });

  // Fallback: even if local_first_ops row is absent, updatedAt stamp confirms it.
  db.prepare("DELETE FROM local_first_ops WHERE operationId=?").run(opId);
  const fallback = await callGet(`/api/ops/${opId}`);
  expect(fallback.status).toBe(200);
  expect(await fallback.json()).toEqual({
    found: true,
    operationId: opId,
    newRevision: 5,
  });

  // Unknown UUID v4 -> found: false.
  const unknownId = crypto.randomUUID();
  const missing = await callGet(`/api/ops/${unknownId}`);
  expect(missing.status).toBe(200);
  expect(await missing.json()).toEqual({
    found: false,
    operationId: unknownId,
  });

  // Invalid operationId -> 400.
  expect((await callGet("/api/ops/not-a-uuid")).status).toBe(400);
});

it("returns 409 with server state on stale baseRevision and serializes concurrent writes", async () => {
  const staleRes = await callDiff({
    operationId: crypto.randomUUID(),
    baseRevision: 2,
    diffs: [],
  });
  expect(staleRes.status).toBe(409);
  const conflictBody = (await staleRes.json()) as {
    serverRevision: number;
    serverState: LocalFirstDocument;
    tombstones: unknown[];
  };
  expect(conflictBody.serverRevision).toBe(5);
  expect(conflictBody.serverState.actuals.payroll.overtimeYen).toBe(45000);
  expect(conflictBody.tombstones).toHaveLength(1);

  const [r1, r2] = await Promise.all([
    callDiff({
      operationId: crypto.randomUUID(),
      baseRevision: 5,
      diffs: [
        {
          domain: "payroll",
          layer: "actuals",
          path: "actuals.payroll.bonusYen",
          op: "set",
          value: 500000,
        },
      ],
    }),
    callDiff({
      operationId: crypto.randomUUID(),
      baseRevision: 5,
      diffs: [
        {
          domain: "payroll",
          layer: "actuals",
          path: "actuals.payroll.bonusYen",
          op: "set",
          value: 600000,
        },
      ],
    }),
  ]);
  expect([r1.status, r2.status].sort()).toEqual([200, 409]);
});

it("rejects malformed payloads, invalid paths, boundary violations and prototype keys", async () => {
  const opId = crypto.randomUUID();
  expect((await callDiff(null, { raw: "{broken" })).status).toBe(400);
  expect(
    (
      await callDiff({
        operationId: "invalid-id",
        baseRevision: 6,
        diffs: [],
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await callDiff(
        { operationId: opId, baseRevision: 6, diffs: [] },
        { ifMatch: '"5"' },
      )
    ).status,
  ).toBe(400);

  // Layer/domain boundary mismatch -> 422.
  expect(
    (
      await callDiff({
        operationId: opId,
        baseRevision: 6,
        diffs: [
          {
            domain: "nisa",
            layer: "assumptions",
            path: "actuals.payroll.baseSalaryYen",
            op: "set",
            value: 1,
          },
        ],
      })
    ).status,
  ).toBe(422);

  // Prototype pollution key -> 422.
  expect(
    (
      await callDiff({
        operationId: opId,
        baseRevision: 6,
        diffs: [
          {
            domain: "payroll",
            layer: "actuals",
            path: "actuals.payroll.__proto__",
            op: "set",
            value: {},
          },
        ],
      })
    ).status,
  ).toBe(422);

  // Missing deletedAt on tombstone -> 422.
  expect(
    (
      await callDiff({
        operationId: opId,
        baseRevision: 6,
        diffs: [
          {
            domain: "accounts",
            layer: "actuals",
            path: "actuals.accounts[acc-2]",
            op: "tombstone",
            rowId: "acc-2",
          },
        ],
      })
    ).status,
  ).toBe(422);

  // Mismatched rowId -> 422.
  expect(
    (
      await callDiff({
        operationId: opId,
        baseRevision: 6,
        diffs: [
          {
            domain: "accounts",
            layer: "actuals",
            path: "actuals.accounts[acc-2]",
            op: "set",
            rowId: "acc-other",
            value: { id: "acc-2" },
          },
        ],
      })
    ).status,
  ).toBe(422);

  // Unknown collection -> 422.
  expect(
    (
      await callDiff({
        operationId: opId,
        baseRevision: 6,
        diffs: [
          {
            domain: "accounts",
            layer: "actuals",
            path: "actuals.unknownList[x]",
            op: "set",
            rowId: "x",
            value: { id: "x" },
          },
        ],
      })
    ).status,
  ).toBe(422);
});
