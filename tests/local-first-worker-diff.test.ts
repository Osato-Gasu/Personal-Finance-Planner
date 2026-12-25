import { changeActual, readLegacyActuals } from "../src/domain/savings-actuals";
import { readFileSync } from "node:fs";
import { constants, DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import worker, { type Env } from "../src/sync/worker";
import { businessState, type Current } from "../src/sync/state";
import { reduceState, type AppState } from "../src/domain/state";
import type {
  DomainDiff,
  LocalFirstDocument,
} from "../src/app/web/local-first/types";
import { syntheticHistory } from "./fixtures/migration";

const db = new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"));

let failNextBatchStep: number | null = null;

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
    async batch(statements: { first<R>(): Promise<R | null> }[]) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results: Array<{ results: unknown[] }> = [];
        for (let i = 0; i < statements.length; i++) {
          if (failNextBatchStep === i) {
            failNextBatchStep = null;
            throw new Error("Simulated mid-batch failure");
          }
          const stmt = statements[i];
          if (!stmt) continue;
          const row = await stmt.first();
          results.push({ results: row === null ? [] : [row] });
        }
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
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

function callPost(
  path: string,
  revision: number,
  body: string,
  opts: { token?: string; origin?: string; operationId?: string } = {},
) {
  const headers: Record<string, string> = {
    "Cf-Access-Jwt-Assertion": opts.token ?? validToken,
    Origin: opts.origin ?? env.ORIGIN,
    "Content-Type": "application/json",
    "If-Match": `"${String(revision)}"`,
  };
  if (opts.operationId) headers["X-Pfp-Operation-Id"] = opts.operationId;
  return worker.fetch(
    new Request(env.ORIGIN + path, {
      method: "POST",
      headers,
      body,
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

const baseSeed = syntheticHistory();
const targetPayroll: AppState["payrollPlans"][number] = {
  id: "payroll-self-2026",
  memberId: "member-self",
  targetYear: 2026,
  active: true,
  baseMonthlyYen: 300_000,
  taxableAllowanceMonthlyYen: 20_000,
  averageMonthlyOvertimeMinutes: 0,
  scheduledMonthlyMinutes: 9_600,
  overtimeRateBasisPoints: 12_500,
  monthlyNonTaxableCommutingYen: 5_000,
  commutingFuelEstimate: {
    averageWorkdaysPerMonthTenths: null,
    roundTripDistanceKmTenths: null,
    fuelEfficiencyKmPerLiterTenths: null,
    gasolinePriceYenPerLiter: null,
  },
  commutingAllowanceMode: "legacy-monthly",
  nonTaxableCommutingAllowanceYenPerWorkday: 800,
  bonuses: [],
};
const withPayroll = reduceState(baseSeed, {
  type: "add-payroll-plan",
  plan: targetPayroll,
});
const withCategory = reduceState(withPayroll, {
  type: "add-category",
  category: {
    id: "category-housing",
    name: "住居費",
    description: "",
    shareMode: "inherit",
    sortOrder: 1,
    active: true,
  },
});
const targetBudgetItem: AppState["budget"]["items"][number] = {
  id: "expense-synth-1",
  categoryId: "category-housing",
  purpose: "合成家賃",
  kind: "living-expense",
  scope: "shared",
  amountYen: 80_000,
  cycleValue: 1,
  cycleUnit: "month",
  occurrencesPerCycle: 1,
  shareMode: "inherit",
  source: { type: "manual" },
  memo: "",
  active: true,
};
const seedState = reduceState(withCategory, {
  type: "add-expense",
  item: targetBudgetItem,
});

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

it("unifies /api/state, /api/save, /api/diff-state, and /api/diff on a single canonical revision and persists round-trips", async () => {
  // Before initial import, both endpoints return null and /api/diff rejects with 409.
  expect(await (await callGet("/api/diff-state")).json()).toBeNull();
  expect(await (await callGet("/api/state")).json()).toBeNull();
  const uninitializedRes = await callDiff(
    { operationId: crypto.randomUUID(), baseRevision: 0, diffs: [] },
    { ifMatch: '"0"' },
  );
  expect(uninitializedRes.status).toBe(409);

  // Import initial canonical state (revision 1).
  const importRes = await callPost("/api/import", 0, JSON.stringify(seedState));
  expect(importRes.status).toBe(200);
  expect(await importRes.json()).toEqual({ revision: 1 });

  // Read via /api/state and /api/diff-state: both share revision 1.
  const initialStateRes = (await (
    await callGet("/api/state")
  ).json()) as Current;
  expect(initialStateRes.revision).toBe(1);
  const initialDiffState = (await (
    await callGet("/api/diff-state")
  ).json()) as {
    revision: number;
    state: LocalFirstDocument;
    tombstones: unknown[];
  };
  expect(initialDiffState.revision).toBe(1);
  expect(
    (
      initialDiffState.state.actuals.payroll[
        targetPayroll.id
      ] as typeof targetPayroll
    ).baseMonthlyYen,
  ).toBe(targetPayroll.baseMonthlyYen);

  // Apply payroll diff via POST /api/diff (revision 1 -> 2).
  const op1 = crypto.randomUUID();
  const updatedSalary1 = targetPayroll.baseMonthlyYen + 25000;
  const updatedPayroll1 = {
    ...structuredClone(targetPayroll),
    baseMonthlyYen: updatedSalary1,
  };
  const diff1 = await callDiff(
    {
      operationId: op1,
      baseRevision: 1,
      diffs: [
        {
          domain: "payroll",
          layer: "actuals",
          path: `actuals.payroll.${targetPayroll.id}`,
          op: "set",
          value: updatedPayroll1,
        },
      ],
    },
    { ifMatch: '"1"' },
  );
  expect(diff1.status).toBe(200);
  const diff1Body = (await diff1.json()) as {
    applied: boolean;
    idempotent: boolean;
    newRevision: number;
    serverState: LocalFirstDocument;
  };
  expect(diff1Body.applied).toBe(true);
  expect(diff1Body.idempotent).toBe(false);
  expect(diff1Body.newRevision).toBe(2);
  expect(
    (
      diff1Body.serverState.actuals.payroll[
        targetPayroll.id
      ] as typeof targetPayroll
    ).baseMonthlyYen,
  ).toBe(updatedSalary1);

  // Reload via GET /api/state: persisted value and revision 2 must match!
  const reloaded1 = (await (await callGet("/api/state")).json()) as Current;
  expect(reloaded1.revision).toBe(2);
  expect(reloaded1.history).toEqual([1]);
  expect(reloaded1.operation).toEqual({ id: op1, revision: 2 });
  const reloadedApp1 = JSON.parse(reloaded1.payload) as AppState;
  expect(
    reloadedApp1.payrollPlans.find((p) => p.id === targetPayroll.id)
      ?.baseMonthlyYen,
  ).toBe(updatedSalary1);

  // Consecutive POST /api/diff update (revision 2 -> 3).
  const op2 = crypto.randomUUID();
  const updatedSalary2 = updatedSalary1 + 15000;
  const updatedPayroll2 = {
    ...structuredClone(updatedPayroll1),
    baseMonthlyYen: updatedSalary2,
  };
  const diff2 = await callDiff(
    {
      operationId: op2,
      baseRevision: 2,
      diffs: [
        {
          domain: "payroll",
          layer: "actuals",
          path: `actuals.payroll.${targetPayroll.id}`,
          op: "set",
          value: updatedPayroll2,
        },
      ],
    },
    { ifMatch: '"2"' },
  );
  expect(diff2.status).toBe(200);
  expect(((await diff2.json()) as { newRevision: number }).newRevision).toBe(3);

  const reloaded2 = (await (await callGet("/api/state")).json()) as Current;
  expect(reloaded2.revision).toBe(3);
  expect(reloaded2.history).toEqual([2, 1]);
  const reloadedApp2 = JSON.parse(reloaded2.payload) as AppState;
  expect(
    reloadedApp2.payrollPlans.find((p) => p.id === targetPayroll.id)
      ?.baseMonthlyYen,
  ).toBe(updatedSalary2);

  // Interop with /api/save: stale revision 1 fails with 409; current revision 3 succeeds -> 4.
  const staleSave = await callPost("/api/save", 1, reloaded2.payload);
  expect(staleSave.status).toBe(409);
  const saveRes = await callPost("/api/save", 3, reloaded2.payload);
  expect(saveRes.status).toBe(200);
  expect(await saveRes.json()).toEqual({ revision: 4 });
});

it("persists tombstones durably on canonical budget items and prevents resurrection via stale set", async () => {
  const deletedAt = "2026-12-21T10:00:00.000Z";
  const opDel = crypto.randomUUID();
  const delRes = await callDiff({
    operationId: opDel,
    baseRevision: 4,
    diffs: [
      {
        domain: "budget",
        layer: "actuals",
        path: `actuals.budgetItems[${targetBudgetItem.id}]`,
        op: "tombstone",
        rowId: targetBudgetItem.id,
        deletedAt,
      },
    ],
  });
  expect(delRes.status).toBe(200);
  const delBody = (await delRes.json()) as {
    newRevision: number;
    serverState: LocalFirstDocument;
  };
  expect(delBody.newRevision).toBe(5);
  expect(
    delBody.serverState.actuals.budgetItems.some(
      (item) => item.id === targetBudgetItem.id,
    ),
  ).toBe(false);

  // Canonical /api/state also no longer contains the deleted item.
  const afterDelState = (await (await callGet("/api/state")).json()) as Current;
  const parsedDelState = JSON.parse(afterDelState.payload) as AppState;
  expect(
    parsedDelState.budget.items.some((item) => item.id === targetBudgetItem.id),
  ).toBe(false);

  // Attempt to resurrect with a non-tombstone set -> must remain deleted.
  const opResurrect = crypto.randomUUID();
  const res = await callDiff({
    operationId: opResurrect,
    baseRevision: 5,
    diffs: [
      {
        domain: "budget",
        layer: "actuals",
        path: `actuals.budgetItems[${targetBudgetItem.id}]`,
        op: "set",
        rowId: targetBudgetItem.id,
        value: { ...structuredClone(targetBudgetItem), label: "復活試行" },
      },
    ],
  });
  expect(res.status).toBe(200);
  const after = (await res.json()) as {
    newRevision: number;
    serverState: LocalFirstDocument;
  };
  expect(after.newRevision).toBe(6);
  expect(
    after.serverState.actuals.budgetItems.some(
      (item) => item.id === targetBudgetItem.id,
    ),
  ).toBe(false);

  const diffState = (await (await callGet("/api/diff-state")).json()) as {
    revision: number;
    tombstones: { collection: string; rowId: string; deletedAt: string }[];
  };
  expect(diffState.revision).toBe(6);
  expect(diffState.tombstones).toEqual([
    { collection: "budgetItems", rowId: targetBudgetItem.id, deletedAt },
  ]);
});

it("supports idempotent operationId replay and GET /api/ops reconciliation", async () => {
  const opId = crypto.randomUUID();
  const nextPayroll = {
    ...structuredClone(targetPayroll),
    baseMonthlyYen: targetPayroll.baseMonthlyYen + 45000,
  };
  const payload = {
    operationId: opId,
    baseRevision: 6,
    diffs: [
      {
        domain: "payroll",
        layer: "actuals",
        path: `actuals.payroll.${targetPayroll.id}`,
        op: "set",
        value: nextPayroll,
      },
    ],
  };
  const first = await callDiff(payload);
  expect(first.status).toBe(200);
  expect((await first.json()) as { newRevision: number }).toMatchObject({
    applied: true,
    idempotent: false,
    newRevision: 7,
  });

  // Replay exact same operationId -> idempotent 200 without bumping revision.
  const replay = await callDiff(payload);
  expect(replay.status).toBe(200);
  expect(await replay.json()).toEqual({
    applied: true,
    idempotent: true,
    operationId: opId,
    newRevision: 7,
  });

  // GET /api/ops/:operationId finds committed operation.
  const found = await callGet(`/api/ops/${opId}`);
  expect(found.status).toBe(200);
  expect(await found.json()).toEqual({
    found: true,
    operationId: opId,
    newRevision: 7,
  });

  // Fallback: even if local_first_ops row is absent, canonical app_state.savedAt stamp confirms it.
  db.prepare("DELETE FROM local_first_ops WHERE operationId=?").run(opId);
  const fallback = await callGet(`/api/ops/${opId}`);
  expect(fallback.status).toBe(200);
  expect(await fallback.json()).toEqual({
    found: true,
    operationId: opId,
    newRevision: 7,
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
  expect(conflictBody.serverRevision).toBe(7);
  expect(
    (
      conflictBody.serverState.actuals.payroll[
        targetPayroll.id
      ] as typeof targetPayroll
    ).baseMonthlyYen,
  ).toBe(targetPayroll.baseMonthlyYen + 45000);
  expect(conflictBody.tombstones).toHaveLength(1);

  const [r1, r2] = await Promise.all([
    callDiff({
      operationId: crypto.randomUUID(),
      baseRevision: 7,
      diffs: [
        {
          domain: "payroll",
          layer: "actuals",
          path: `actuals.payroll.${targetPayroll.id}`,
          op: "set",
          value: {
            ...structuredClone(targetPayroll),
            baseMonthlyYen: targetPayroll.baseMonthlyYen + 50000,
          },
        },
      ],
    }),
    callDiff({
      operationId: crypto.randomUUID(),
      baseRevision: 7,
      diffs: [
        {
          domain: "payroll",
          layer: "actuals",
          path: `actuals.payroll.${targetPayroll.id}`,
          op: "set",
          value: {
            ...structuredClone(targetPayroll),
            baseMonthlyYen: targetPayroll.baseMonthlyYen + 60000,
          },
        },
      ],
    }),
  ]);
  expect([r1.status, r2.status].sort()).toEqual([200, 409]);
});

it("rejects malformed payloads, invalid paths, boundary violations, prototype keys, and invalid canonical diffs", async () => {
  const opId = crypto.randomUUID();
  expect((await callDiff(null, { raw: "{broken" })).status).toBe(400);
  expect(
    (
      await callDiff({
        operationId: "invalid-id",
        baseRevision: 8,
        diffs: [],
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await callDiff(
        { operationId: opId, baseRevision: 8, diffs: [] },
        { ifMatch: '"7"' },
      )
    ).status,
  ).toBe(400);

  // Layer/domain boundary mismatch -> 422.
  expect(
    (
      await callDiff({
        operationId: opId,
        baseRevision: 8,
        diffs: [
          {
            domain: "nisa",
            layer: "assumptions",
            path: `actuals.payroll.${targetPayroll.id}`,
            op: "set",
            value: 1,
          },
        ],
      })
    ).status,
  ).toBe(422);

  // A refusal names its operation: the client tells it from any other 422 by it.
  const refused = await callDiff({
    operationId: opId,
    baseRevision: 8,
    diffs: "none",
  });
  expect(refused.status).toBe(422);
  expect(await refused.json()).toEqual({
    error: "diffs must be an array",
    operationId: opId,
  });

  // Prototype pollution key -> 422.
  expect(
    (
      await callDiff({
        operationId: opId,
        baseRevision: 8,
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

  // Unsupported non-canonical domain (ui / accounts) -> 422 (no silent drop).
  expect(
    (
      await callDiff({
        operationId: opId,
        baseRevision: 8,
        diffs: [
          {
            domain: "ui",
            layer: "ui",
            path: "ui.sortOrder",
            op: "set",
            value: "amount-desc",
          },
        ],
      })
    ).status,
  ).toBe(422);

  // Malformed payroll value (not a valid PayrollPlan) -> 422.
  expect(
    (
      await callDiff({
        operationId: opId,
        baseRevision: 8,
        diffs: [
          {
            domain: "payroll",
            layer: "actuals",
            path: "actuals.payroll.baseSalaryYen",
            op: "set",
            value: 350000,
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
        baseRevision: 8,
        diffs: [
          {
            domain: "budget",
            layer: "actuals",
            path: `actuals.budgetItems[${targetBudgetItem.id}]`,
            op: "tombstone",
            rowId: targetBudgetItem.id,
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
        baseRevision: 8,
        diffs: [
          {
            domain: "budget",
            layer: "actuals",
            path: `actuals.budgetItems[${targetBudgetItem.id}]`,
            op: "set",
            rowId: "budget-other",
            value: { id: targetBudgetItem.id },
          },
        ],
      })
    ).status,
  ).toBe(422);

  // Unknown collection -> 422.
  const unknownDiff: DomainDiff[] = [
    {
      domain: "accounts",
      layer: "actuals",
      path: "actuals.unknownList[x]",
      op: "set",
      rowId: "x",
      value: { id: "x" },
    },
  ];
  expect(
    (
      await callDiff({
        operationId: opId,
        baseRevision: 8,
        diffs: unknownDiff,
      })
    ).status,
  ).toBe(422);

  // Unsupported savingsSim key -> 422 and revision stays 8.
  expect(
    (
      await callDiff({
        operationId: crypto.randomUUID(),
        baseRevision: 8,
        diffs: [
          {
            domain: "savings",
            layer: "assumptions",
            path: "assumptions.savingsSim.unknownKey",
            op: "set",
            value: 123,
          },
        ],
      })
    ).status,
  ).toBe(422);

  // Record-path tombstone -> 422.
  expect(
    (
      await callDiff({
        operationId: crypto.randomUUID(),
        baseRevision: 8,
        diffs: [
          {
            domain: "payroll",
            layer: "actuals",
            path: `actuals.payroll.${targetPayroll.id}`,
            op: "tombstone",
            deletedAt: "2026-12-21T10:00:00.000Z",
          },
        ],
      })
    ).status,
  ).toBe(422);

  // NISA / repayment mutations via /api/diff -> 422 (must use /api/save).
  expect(
    (
      await callDiff({
        operationId: crypto.randomUUID(),
        baseRevision: 8,
        diffs: [
          {
            domain: "nisa",
            layer: "assumptions",
            path: "assumptions.nisaSim.nisaPlans",
            op: "set",
            value: [],
          },
        ],
      })
    ).status,
  ).toBe(422);

  // Deleting assumptions.savingsSim.scenarios via /api/diff -> 422 (payload, revision & ops unchanged).
  const beforeSavingsDel = (await (
    await callGet("/api/state")
  ).json()) as Current;
  const delSavingsOpId = crypto.randomUUID();
  expect(
    (
      await callDiff({
        operationId: delSavingsOpId,
        baseRevision: 8,
        diffs: [
          {
            domain: "savings",
            layer: "assumptions",
            path: "assumptions.savingsSim.scenarios",
            op: "delete",
          },
        ],
      })
    ).status,
  ).toBe(422);
  expect(await (await callGet(`/api/ops/${delSavingsOpId}`)).json()).toEqual({
    found: false,
    operationId: delSavingsOpId,
  });
  const afterSavingsDel = (await (
    await callGet("/api/state")
  ).json()) as Current;
  expect(afterSavingsDel.payload).toBe(beforeSavingsDel.payload);
  expect(afterSavingsDel.revision).toBe(8);
});

it("rolls back app_state, ops, and tombstones atomically on mid-batch failure", async () => {
  const opFail = crypto.randomUUID();
  failNextBatchStep = 1; // Fail after UPDATE app_state, during INSERT local_first_ops.
  const failedRes = await callDiff({
    operationId: opFail,
    baseRevision: 8,
    diffs: [
      {
        domain: "payroll",
        layer: "actuals",
        path: `actuals.payroll.${targetPayroll.id}`,
        op: "set",
        value: {
          ...structuredClone(targetPayroll),
          baseMonthlyYen: 999_000,
        },
      },
    ],
  });
  expect(failedRes.status).toBe(503);

  // Canonical app_state revision must remain 8 and opFail must NOT be found.
  const stateAfterFail = (await (
    await callGet("/api/state")
  ).json()) as Current;
  expect(stateAfterFail.revision).toBe(8);
  expect(
    (JSON.parse(stateAfterFail.payload) as AppState).payrollPlans[0]
      ?.baseMonthlyYen,
  ).not.toBe(999_000);
  expect(await (await callGet(`/api/ops/${opFail}`)).json()).toEqual({
    found: false,
    operationId: opFail,
  });

  // Subsequent diff at baseRevision 8 succeeds cleanly -> 9.
  const opAfter = crypto.randomUUID();
  const okRes = await callDiff({
    operationId: opAfter,
    baseRevision: 8,
    diffs: [
      {
        domain: "payroll",
        layer: "actuals",
        path: `actuals.payroll.${targetPayroll.id}`,
        op: "set",
        value: {
          ...structuredClone(targetPayroll),
          baseMonthlyYen: 410_000,
        },
      },
    ],
  });
  expect(okRes.status).toBe(200);
  expect(((await okRes.json()) as { newRevision: number }).newRevision).toBe(9);

  // Also test mid-batch failure on tombstone write (step 2): rolls back app_state, ops, AND tombstones.
  const opTombFail = crypto.randomUUID();
  failNextBatchStep = 2;
  const tombFailRes = await callDiff({
    operationId: opTombFail,
    baseRevision: 9,
    diffs: [
      {
        domain: "budget",
        layer: "actuals",
        path: `actuals.budgetItems[expense-synth-2]`,
        op: "tombstone",
        rowId: "expense-synth-2",
        deletedAt: "2026-12-21T11:00:00.000Z",
      },
    ],
  });
  expect(tombFailRes.status).toBe(503);
  expect(
    ((await (await callGet("/api/state")).json()) as Current).revision,
  ).toBe(9);
  expect(await (await callGet(`/api/ops/${opTombFail}`)).json()).toEqual({
    found: false,
    operationId: opTombFail,
  });
  const diffStateAfterTombFail = (await (
    await callGet("/api/diff-state")
  ).json()) as { tombstones: { rowId: string }[] };
  expect(
    diffStateAfterTombFail.tombstones.some(
      (t) => t.rowId === "expense-synth-2",
    ),
  ).toBe(false);
});

it("migration aborts on non-empty local_first_state, preserves multiple canonical ops, and is idempotent on re-run", () => {
  const migrationSql = readFileSync(
    new URL(
      "../worker/migrations/20261222-unify-canonical-app-state.sql",
      import.meta.url,
    ),
    "utf8",
  );

  // 1. Non-empty local_first_state MUST abort migration and preserve the table.
  const nonEmptyDb = new DatabaseSync(":memory:");
  try {
    nonEmptyDb.exec(
      readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
    );
    nonEmptyDb.exec(`
      CREATE TABLE local_first_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL CHECK (revision > 0),
        document TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
    `);
    nonEmptyDb
      .prepare(
        "INSERT INTO local_first_state (id, revision, document, updatedAt) VALUES (1, 1, '{}', '2026-12-21T00:00:00.000Z')",
      )
      .run();
    expect(() => nonEmptyDb.exec(migrationSql)).toThrow(
      /local_first_state is not empty/,
    );
    const stillExists = nonEmptyDb
      .prepare("SELECT COUNT(*) AS cnt FROM local_first_state")
      .get() as { cnt: number };
    expect(stillExists.cnt).toBe(1);
  } finally {
    nonEmptyDb.close();
  }

  // 2. Empty local_first_state removes only orphaned ops, preserves current + historical canonical ops, and is idempotent.
  const migDb = new DatabaseSync(":memory:");
  try {
    migDb.exec(
      readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
    );
    migDb.exec(`
      CREATE TABLE local_first_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL CHECK (revision > 0),
        document TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
    `);
    const orphanOpId = crypto.randomUUID();
    const historyOpId = crypto.randomUUID();
    const canonicalOpId = crypto.randomUUID();
    migDb
      .prepare(
        "INSERT INTO app_state_history (revision, schemaVersion, payload, savedAt) VALUES (2, 10, ?, ?)",
      )
      .run(
        JSON.stringify(seedState),
        `2026-12-21T00:00:00.000Z|${historyOpId}`,
      );
    migDb
      .prepare(
        "INSERT INTO app_state (id, revision, schemaVersion, payload, savedAt) VALUES (1, 3, 10, ?, ?)",
      )
      .run(
        JSON.stringify(seedState),
        `2026-12-21T01:00:00.000Z|${canonicalOpId}`,
      );
    for (const [opId, rev] of [
      [orphanOpId, 1],
      [historyOpId, 2],
      [canonicalOpId, 3],
    ] as const) {
      migDb
        .prepare(
          "INSERT INTO local_first_ops (operationId, revision, createdAt) VALUES (?, ?, ?)",
        )
        .run(opId, rev, "2026-12-21T00:00:00.000Z");
    }

    // D1 does not authorize TEMP objects.
    const temporary = new Set<number>([
      constants.SQLITE_CREATE_TEMP_INDEX,
      constants.SQLITE_CREATE_TEMP_TABLE,
      constants.SQLITE_CREATE_TEMP_TRIGGER,
      constants.SQLITE_CREATE_TEMP_VIEW,
    ]);
    migDb.setAuthorizer((action) =>
      temporary.has(action) ? constants.SQLITE_DENY : constants.SQLITE_OK,
    );
    expect(() => migDb.exec("CREATE TEMP TABLE t (id INTEGER)")).toThrow(
      /not authorized/,
    );

    // First run
    migDb.exec(migrationSql);
    // Second idempotent re-run
    migDb.exec(migrationSql);

    const legacyTable = migDb
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='local_first_state'",
      )
      .get();
    expect(legacyTable).toBeUndefined();

    const remainingOps = migDb
      .prepare("SELECT operationId FROM local_first_ops ORDER BY revision ASC")
      .all() as { operationId: string }[];
    expect(remainingOps.map((r) => r.operationId)).toEqual([
      historyOpId,
      canonicalOpId,
    ]);

    const appRow = migDb
      .prepare("SELECT revision FROM app_state WHERE id=1")
      .get() as { revision: number };
    expect(appRow.revision).toBe(3);

    // 3. After >30 canonical revisions (pushing older ops out of 30-row app_state_history),
    // re-running migration SQL MUST preserve ALL valid canonical local_first_ops!
    const allPostMigOps: string[] = [historyOpId, canonicalOpId];
    for (let rev = 4; rev <= 36; rev++) {
      const nextOp = crypto.randomUUID();
      allPostMigOps.push(nextOp);
      migDb
        .prepare("UPDATE app_state SET revision=?, savedAt=? WHERE id=1")
        .run(
          rev,
          `2026-12-22T00:00:${String(rev).padStart(2, "0")}.000Z|${nextOp}`,
        );
      migDb
        .prepare(
          "INSERT INTO local_first_ops (operationId, revision, createdAt) VALUES (?, ?, ?)",
        )
        .run(nextOp, rev, "2026-12-22T00:00:00.000Z");
    }
    // Re-run migration SQL after 36 revisions (history only keeps revisions 6..35).
    migDb.exec(migrationSql);
    const preservedAfter36 = migDb
      .prepare("SELECT operationId FROM local_first_ops ORDER BY revision ASC")
      .all() as { operationId: string }[];
    expect(preservedAfter36.map((r) => r.operationId)).toEqual(allPostMigOps);
  } finally {
    migDb.close();
  }
});

it("TASK-201 persists one month atomically, rejects legacy overwrites and ignores late replays", async () => {
  const read = async () =>
    (await (await callGet("/api/state")).json()) as Current;
  const before = await read();
  const send = (
    baseRevision: number,
    value: number | null,
    operationId = crypto.randomUUID(),
  ) =>
    callDiff({
      operationId,
      baseRevision,
      diffs: [
        {
          domain: "savings",
          layer: "assumptions",
          path: "assumptions.savingsSim.actual:member-self:2026-01",
          op: "set",
          value,
        },
      ],
    });
  const id = crypto.randomUUID();
  failNextBatchStep = 1;
  expect((await send(before.revision, 0, id)).status).toBe(503);
  expect((await read()).payload).toBe(before.payload);
  expect((await send(before.revision, 0, id)).status).toBe(200);
  const saved = await read();
  expect(
    (await callPost("/api/save", saved.revision, before.payload)).status,
  ).toBe(409);
  expect((await send(saved.revision, null)).status).toBe(200);
  const cleared = await read();
  expect((await send(before.revision, 0, id)).status).toBe(200);
  expect((await read()).payload).toBe(cleared.payload);
  expect(
    (await callPost("/api/restore", cleared.revision, String(saved.revision)))
      .status,
  ).toBe(200);
  expect((await read()).payload).toBe(saved.payload);
  const again = await read();
  expect((await send(again.revision, null)).status).toBe(200);
  const deleted = await read();
  expect(
    (await callPost("/api/restore", deleted.revision, String(before.revision)))
      .status,
  ).toBe(200);
  const restored = JSON.parse((await read()).payload) as AppState;
  expect(restored.monthEnds).toEqual(
    (JSON.parse(before.payload) as AppState).monthEnds,
  );
  const replay = readLegacyActuals(restored, "member-self", []);
  expect(replay.next.savingsActuals?.[0]?.months["2026-01"]).toBeUndefined();
  expect(replay.eligible).toBe(0);
  expect(restored.savingsActuals?.[0]?.cleared["2026-01"]).toBe(true);
  console.log("TASK-201 legacy restore: deletion retained, reimport skipped");
});

it("TASK-201 restores only shared members' clear markers and publishes the merged months", async () => {
  const owner = "member-self";
  const old = syntheticHistory();
  old.members = old.members.filter((m) => m.role === "self");
  old.incomeTargets = old.incomeTargets.filter((t) => t.memberId === owner);
  old.budgetIncomePolicies = old.budgetIncomePolicies.filter(
    (p) => p.targetId === "budget-income-self",
  );
  const current = changeActual(
    changeActual(syntheticHistory(), "member-partner", "2026-02", null),
    owner,
    "2026-01",
    null,
  );
  const payload = JSON.stringify(current);
  businessState(payload);
  db.exec("SAVEPOINT restore_members");
  try {
    db.exec("DELETE FROM app_state; DELETE FROM app_state_history");
    expect((await callPost("/api/import", 0, JSON.stringify(old))).status).toBe(
      200,
    );
    db.prepare("UPDATE app_state SET revision=2, payload=? WHERE id=1").run(
      payload,
    );
    expect((await callPost("/api/restore", 2, "1")).status).toBe(200);
    const saved = (await (await callGet("/api/state")).json()) as Current;
    const restored = businessState(saved.payload);
    expect(restored).toEqual(changeActual(old, owner, "2026-01", null));
    expect(readLegacyActuals(restored, owner, []).eligible).toBe(0);
    const diff = (await (await callGet("/api/diff-state")).json()) as {
      state: LocalFirstDocument;
    };
    expect(diff.state.assumptions.savingsSim).toEqual({
      scenarios: [],
      "actual:member-self:2026-01": null,
    });
    expect(
      (await callPost("/api/save", saved.revision, JSON.stringify(old))).status,
    ).toBe(409);
    expect(
      (await callPost("/api/save", saved.revision, saved.payload)).status,
    ).toBe(200);
  } finally {
    db.exec("ROLLBACK TO restore_members; RELEASE restore_members");
  }
});
