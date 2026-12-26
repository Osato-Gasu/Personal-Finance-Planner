import { StorageRepository } from "../src/data/storage-repository";
import { createCalculatedTakeHomePlan } from "../src/domain/take-home-plan";
import { resolveEffectiveTakeHomePlan } from "../src/domain/take-home-linked-calculator";
import { appStateToLocalFirstDocument as project } from "../src/sync/local-first-projection";
import { applyDomainDiffsToAppState } from "../src/sync/diff-api";
import {
  computeDomainDiffs,
  mergeDocuments3Way,
} from "../src/app/web/local-first/merge-3way";
import { calculateBudgetSummary } from "../src/domain/budget";
import { fileStateKey } from "../src/data/file-storage";
import {
  completeArchive,
  restoreArchive,
  oldBackup,
  prepareCutover,
} from "../src/data/portable-storage";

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
baseSeed.budget.burdenRatioBps = 5000;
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
const diff202 = (base: AppState, next: AppState) =>
  computeDomainDiffs(project(base), project(next));
function roundTrip202(base: AppState, next: AppState) {
  const changes = diff202(base, next);
  const applied = applyDomainDiffsToAppState(base, changes, []);
  if (!applied.ok) throw Error(applied.error.error);
  const read = businessState(applied.nextPayload);
  expect(diff202(read, next)).toEqual([]);
  return read;
}
function expense202(changes: Partial<typeof targetBudgetItem>) {
  const next = structuredClone(seedState);
  next.budget.items = [{ ...targetBudgetItem, ...changes }];
  return next;
}
it("202 legacy defaults: 0 is actual, no read rewrite, explicit defaults produce no diff", () => {
  const old = expense202({ amountYen: 0 });
  const bytes = JSON.stringify(old);
  expect(businessState(bytes)).toEqual(old);
  expect(JSON.stringify(old)).toBe(bytes);
  const missing = structuredClone(old);
  Reflect.deleteProperty(missing.budget, "burdenRatioBps");
  Reflect.deleteProperty(missing.budget, "burdenRatioAdopted");
  expect(businessState(JSON.stringify(missing)).budget.burdenRatioBps).toBe(
    10000,
  );
  const defaults = expense202({
    amountYen: 0,
    origin: "actual",
    archived: false,
    selfSharePercent: 100,
  });
  expect(diff202(old, defaults)).toEqual([]);
  const empty = expense202({ amountYen: null, origin: "provisional" });
  expect(
    businessState(JSON.stringify(empty)).budget.items[0]?.amountYen,
  ).toBeNull();
  expect(diff202(empty, defaults)).toHaveLength(1);
  expect(roundTrip202(empty, defaults).budget.items[0]).toMatchObject({
    amountYen: 0,
    origin: "actual",
  });
  const provisional = expense202({ origin: "provisional" });
  expect(diff202(provisional, seedState)).toHaveLength(1);
  expect(diff202(seedState, seedState)).toEqual([]);
});
it("202 archive is not deletion, calculation excludes the row, portable backup restores the complete record", async () => {
  const saved = roundTrip202(seedState, expense202({ archived: true }));
  expect(saved.budget.items[0]).toEqual({
    ...targetBudgetItem,
    archived: true,
  });
  expect(calculateBudgetSummary(saved).householdExpenseYen).toBe(0);
  expect(saved.monthEnds).toEqual(seedState.monthEnds);
  const entry = fileStateKey("file:///C:/synthetic/202.html");
  const src = { [entry]: JSON.stringify(saved) };
  const backup = await oldBackup(crypto, src, entry);
  const ledger = await prepareCutover(
    crypto,
    {
      format: "personal-finance-planner:cutover-record:v1",
      mode: "migrate",
      region: "synthetic-region-1",
      entry,
      sha256: backup.sha256,
      challenge: "the-current-challenge",
      issuedAt: "2026-04-30T00:00:00Z",
    },
    src,
  );
  expect(
    await restoreArchive(crypto, await completeArchive(crypto, ledger)),
  ).toEqual(ledger);
});
it("202 payroll confirmation updates only one origin", () => {
  const old = structuredClone(seedState);
  if (!old.payrollPlans[0]) throw Error("missing synthetic salary");
  old.payrollPlans[0].origin = {
    baseMonthlyYen: "provisional",
    taxableAllowanceMonthlyYen: "provisional",
  };
  const next = structuredClone(old);
  if (!next.payrollPlans[0]?.origin) throw Error("missing synthetic origin");
  next.payrollPlans[0].origin.baseMonthlyYen = "actual";
  expect(roundTrip202(old, next).payrollPlans[0]?.origin).toEqual(
    next.payrollPlans[0].origin,
  );
});
function percent202(p: number) {
  const state = structuredClone(seedState);
  state.budget.burdenRatioAdopted = true;
  state.budget.burdenRatioBps = p * 100;
  return state;
}
it.each([100, 30, 0])(
  "202 50 percent to %i percent has one diff, reload and normalize twice",
  (p) => {
    const next = percent202(p);
    expect(diff202(seedState, next)).toHaveLength(1);
    const saved = roundTrip202(seedState, next);
    expect(saved.budget).toEqual(next.budget);
    expect(diff202(saved, businessState(JSON.stringify(saved)))).toEqual([]);
    expect(diff202(seedState, percent202(50))).toHaveLength(1);
  },
);
it("202 concurrent percentage edits conflict; 5055bp survives an unrelated item edit", () => {
  const conflict = mergeDocuments3Way(
    project(seedState),
    project(percent202(30)),
    project(percent202(100)),
  );
  expect(conflict.conflicts.map((c) => c.path)).toEqual([
    "assumptions.budget.burdenRatio",
  ]);
  const base = structuredClone(seedState);
  base.budget.burdenRatioBps = 5055;
  const edited = structuredClone(base);
  edited.budget.items = [{ ...targetBudgetItem, amountYen: 0 }];
  expect(roundTrip202(base, edited).budget.burdenRatioBps).toBe(5055);
  const bad = structuredClone(seedState);
  Reflect.deleteProperty(bad.budget, "burdenRatioBps");
  Reflect.deleteProperty(bad.budget, "burdenRatioAdopted");
  Object.assign(bad.budget, {
    selfSharePercent: 30,
    globalSelfShareBasisPoints: 5000,
  });
  expect(() => businessState(JSON.stringify(bad))).toThrow();
});
it.each([
  { origin: "unknown" },
  { amountYen: null },
  { archived: 1 },
  { selfSharePercent: 101 },
  { selfSharePercent: 0.5 },
  { unexpected: 1 },
])("202 strict full and diff reject %j", (fields) => {
  const bad = expense202(fields as Partial<typeof targetBudgetItem>);
  expect(() => businessState(JSON.stringify(bad))).toThrow();
  expect(
    applyDomainDiffsToAppState(seedState, diff202(seedState, bad), []).ok,
  ).toBe(false);
});
it("202 worker CAS: legacy first, stale switch, fresh switch, old full/diff/restore refused, committed op query retained", async () => {
  db.exec(
    "DELETE FROM app_state;DELETE FROM app_state_history;DELETE FROM local_first_tombstones",
  );
  const post = (path: string, revision: number, body: string) =>
    worker.fetch(
      new Request(env.ORIGIN + path, {
        method: "POST",
        headers: {
          "Cf-Access-Jwt-Assertion": validToken,
          Origin: env.ORIGIN,
          "Content-Type": "application/json",
          "If-Match": JSON.stringify(String(revision)),
          "X-Pfp-Contract": "2",
        },
        body,
      }),
      env,
    );
  const payload = JSON.stringify(seedState);
  expect((await callPost("/api/import", 0, payload)).status).toBe(200);
  expect((await callPost("/api/save", 1, payload)).status).toBe(200);
  expect((await post("/api/save", 1, payload)).status).toBe(409);
  const operationId = crypto.randomUUID();
  const diffs = diff202(seedState, percent202(100));
  const body = { operationId, baseRevision: 2, diffs };
  expect((await post("/api/diff", 2, JSON.stringify(body))).status).toBe(200);
  expect((await callPost("/api/save", 3, payload)).status).toBe(409);
  expect((await callPost("/api/restore", 3, "1")).status).toBe(409);
  expect((await post("/api/restore", 3, "1")).status).toBe(409);
  expect(
    (
      await callDiff(
        { ...body, operationId: crypto.randomUUID(), baseRevision: 3 },
        { ifMatch: '"3"' },
      )
    ).status,
  ).toBe(409);
  expect(await (await callGet("/api/ops/" + operationId)).json()).toMatchObject(
    { found: true, newRevision: 3 },
  );
  expect(await (await callDiff(body, { ifMatch: '"2"' })).json()).toMatchObject(
    { idempotent: true, newRevision: 3 },
  );
  const result = (await (await callGet("/api/state")).json()) as Current;
  expect(result).toMatchObject({ revision: 3, contractVersion: 2 });
  expect(businessState(result.payload).budget.burdenRatioBps).toBe(10000);
  const archived = percent202(100);
  archived.budget.items = [
    {
      ...targetBudgetItem,
      archived: true,
      amountYen: null,
      origin: "provisional",
    },
  ];
  expect((await post("/api/save", 3, JSON.stringify(archived))).status).toBe(
    200,
  );
  expect((await post("/api/restore", 4, "3")).status).toBe(409);
  const secondDevice = (await (await callGet("/api/state")).json()) as Current;
  expect(businessState(secondDevice.payload)).toEqual(archived);
  expect(secondDevice.revision).toBe(4);
});
it("202 preserves legacy precision and custom shares, rejects mismatched percentages and unknown payroll origins", () => {
  const custom = expense202({
    shareMode: "custom",
    selfShareBasisPoints: 5055,
  });
  expect(businessState(JSON.stringify(custom))).toEqual(custom);
  const next = expense202({
    shareMode: "custom",
    selfShareBasisPoints: 10000,
    selfSharePercent: 100,
  });
  expect(roundTrip202(custom, next).budget.items[0]).toEqual(
    next.budget.items[0],
  );
  const bad = expense202({
    shareMode: "custom",
    selfShareBasisPoints: 5055,
    selfSharePercent: 50,
  });
  expect(() => businessState(JSON.stringify(bad))).toThrow();
  const unrecognized = structuredClone(seedState);
  unrecognized.payrollPlans = [
    {
      ...targetPayroll,
      ...(JSON.parse('{"origin":{"unknown":"actual"}}') as object),
    },
  ];
  expect(() => businessState(JSON.stringify(unrecognized))).toThrow();
});

function persisted202(initial: AppState) {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
  const reload = () => {
    const state = new StorageRepository(storage).load();
    if (!state) throw Error("expected persisted synthetic state");
    return state;
  };
  const save = (state: AppState) => {
    new StorageRepository(storage).save(state);
    return reload();
  };
  save(initial);
  return { save, reload };
}
it.each([
  {
    name: "memo only",
    before: null,
    changes: { memo: "更新" },
    after: null,
    origin: "provisional",
  },
  {
    name: "same amount",
    before: 60000,
    changes: {},
    after: 60000,
    origin: "actual",
  },
  {
    name: "explicit zero",
    before: null,
    changes: {},
    after: 0,
    origin: "actual",
  },
])(
  "202 regression expense reload: $name",
  ({ before, changes, after, origin }) => {
    const { save, reload } = persisted202(
      expense202({ amountYen: before, origin: "provisional" }),
    );
    const state = save(
      reduceState(reload(), {
        type: "update-expense",
        itemId: targetBudgetItem.id,
        amountUpdate:
          after === null
            ? { kind: "unchanged" }
            : { kind: "confirm", value: after },
        changes,
      }),
    );
    expect(state.budget.items[0]).toEqual({
      ...targetBudgetItem,
      ...changes,
      amountYen: after,
      origin,
    });
  },
);
it("202 rejects omitted amount intent and whole expense objects", () => {
  const state = expense202({ amountYen: 60000, origin: "provisional" });
  const action = {
    type: "update-expense",
    itemId: targetBudgetItem.id,
    changes: { memo: "更新" },
  };
  for (const invalid of [
    action,
    {
      ...action,
      amountUpdate: { kind: "unchanged" },
      changes: targetBudgetItem,
    },
    { ...action, amountUpdate: { kind: "confirm" } },
    { ...action, amountUpdate: { kind: "unchanged", value: 0 } },
    {
      ...action,
      amountUpdate: { kind: "unchanged" },
      changes: { origin: "actual" },
    },
  ]) {
    expect(() =>
      reduceState(state, invalid as Parameters<typeof reduceState>[1]),
    ).toThrow("invalid expense amount update");
  }
});
function bindingFixture202(current: boolean) {
  const archived = { ...targetPayroll, id: "archived-payroll", archived: true };
  const initial = structuredClone(seedState);
  initial.payrollPlans = current ? [archived, targetPayroll] : [archived];
  const plan = createCalculatedTakeHomePlan({
    id: "new-plan",
    memberId: targetPayroll.memberId,
    targetYear: targetPayroll.targetYear,
  });
  return { ...persisted202(initial), plan, archived };
}
it.each([true, false])(
  "202 regression automatic binding reload with current=%s",
  (current) => {
    const { save, reload, plan, archived } = bindingFixture202(current);
    const state = save(
      reduceState(reload(), { type: "add-take-home-plan", plan }),
    );
    expect(state.takeHomeCompensationBindings).toEqual(
      current
        ? [
            {
              takeHomePlanId: plan.id,
              payrollPlanId: targetPayroll.id,
              active: true,
            },
          ]
        : [],
    );
    expect(state.payrollPlans).toContainEqual(archived);
  },
);
it.each(["first save", "rebind"])(
  "202 regression reject archived payroll on %s and reload unchanged",
  (mode) => {
    const { save, reload, plan, archived } = bindingFixture202(true);
    if (mode === "rebind")
      save(
        reduceState(reload(), {
          type: "add-take-home-plan-with-payroll-binding",
          plan,
          payrollPlanId: targetPayroll.id,
        }),
      );
    const before = reload();
    expect(() =>
      reduceState(
        before,
        mode === "first save"
          ? {
              type: "add-take-home-plan-with-payroll-binding",
              plan,
              payrollPlanId: archived.id,
            }
          : {
              type: "set-take-home-compensation-binding",
              takeHomePlanId: plan.id,
              payrollPlanId: archived.id,
            },
      ),
    ).toThrow(/archived/i);
    expect(reload()).toEqual(before);
  },
);
it("202 regression historical binding survives archive and reload without becoming a source", () => {
  const { save, reload, plan, archived } = bindingFixture202(false);
  const old = reload();
  old.takeHomePlans = [plan];
  old.takeHomeCompensationBindings = [
    { takeHomePlanId: plan.id, payrollPlanId: archived.id, active: true },
  ];
  const restored = save(old);
  expect(restored.takeHomeCompensationBindings).toEqual(
    old.takeHomeCompensationBindings,
  );
  expect(restored.monthEnds).toEqual(seedState.monthEnds);
  expect(resolveEffectiveTakeHomePlan(restored, plan).status).toBe(
    "unavailable",
  );
});

const fetchTask202Worker: typeof fetch = (url, init) => {
  if (typeof url !== "string") throw Error("expected relative URL");
  const headers = new Headers(init?.headers);
  headers.set("Origin", env.ORIGIN);
  headers.set("Cf-Access-Jwt-Assertion", validToken);
  return worker.fetch(new Request(env.ORIGIN + url, { ...init, headers }), env);
};

it.each([false, true])(
  "TASK-202 手取りの差分→全体→差分は同じ Worker の確定版を順に使う (全体の応答喪失 %s)",
  async (lost) => {
    const { LocalFirstController } =
      await import("../src/app/web/local-first/controller");
    const { MemoryLocalFirstBackend } =
      await import("../src/app/web/local-first/idb-store");
    const { emptyCashflow } = await import("../src/domain/cashflow");
    const requests: [string, string | null, number][] = [];
    const controller = new LocalFirstController({
      backend: new MemoryLocalFirstBackend(),
      fetchImpl: async (url, init) => {
        if (typeof url !== "string") throw Error("expected relative URL");
        const headers = new Headers(init?.headers);
        const response = await fetchTask202Worker(url, init);
        requests.push([url, headers.get("If-Match"), response.status]);
        if (lost && url === "/api/save" && response.ok)
          throw new TypeError("lost response");
        return response;
      },
    });

    try {
      db.exec(
        "DELETE FROM app_state; DELETE FROM app_state_history; DELETE FROM local_first_ops; DELETE FROM local_first_tombstones",
      );
      const plan = createCalculatedTakeHomePlan({
        id: "plan",
        memberId: "member-self",
        targetYear: 2026,
        birthDate: "1990-01-01",
        residencePrefecture: "JP-13",
      });
      const initial = syntheticHistory();
      initial.takeHomePlans = [plan];
      expect(
        (await callPost("/api/import", 0, JSON.stringify(initial))).status,
      ).toBe(200);
      await controller.reconcileServerState(1, initial);
      const edit = async (yen: number) => {
        const shown = controller.currentState();
        if (!shown) throw Error("missing state");
        const edited = structuredClone(shown);
        const takeHome = edited.takeHomePlans[0];
        if (takeHome?.mode !== "calculated") throw Error("plan missing");
        takeHome.deductions.annualOtherIncomeDeductionsYen = yen;
        expect(controller.applyEditorChange(shown, edited)).toBe(true);
        await controller.flushNow();
      };
      await edit(10000);
      const full = { ...controller.currentState(), cashflow: emptyCashflow };
      const submit = controller.submitFullWrite(
        JSON.stringify(full),
        controller.ownConfirmedRevision(),
      );
      if (lost) {
        await expect(submit).rejects.toThrow();
        await controller.flushNow();
      } else await expect(submit).resolves.toBe(3);
      const stamp = controller.currentState()?.cashflow?.operation;
      expect(stamp?.revision).toBe(3);
      expect(
        await (await callGet("/api/ops/" + String(stamp?.id))).json(),
      ).toMatchObject({ found: false, operationId: stamp?.id });
      const confirmed = (await (await callGet("/api/state")).json()) as Current;
      expect(businessState(confirmed.payload).cashflow?.operation).toEqual(
        stamp,
      );
      await edit(20000);
      expect(
        await (await callGet("/api/ops/" + String(stamp?.id))).json(),
      ).toMatchObject({ found: false, operationId: stamp?.id });
      console.log("TAKE_HOME_HTTP", JSON.stringify(requests));
      expect(requests).toEqual([
        ["/api/diff", '"1"', 200],
        ["/api/save", '"2"', 200],
        ...(lost ? [["/api/state", null, 200]] : []),
        ["/api/diff", '"3"', 200],
      ]);
      const saved = (await (await callGet("/api/state")).json()) as Current;
      expect(saved.revision).toBe(4);
      expect(businessState(saved.payload).takeHomePlans).toEqual(
        controller.currentState()?.takeHomePlans,
      );
      const stamped = {
        ...full,
        cashflow: {
          ...emptyCashflow,
          operation: { id: crypto.randomUUID(), revision: 5 },
        },
      };
      for (const header of [
        stamped.cashflow.operation.id,
        crypto.randomUUID(),
      ]) {
        const rejected = await worker.fetch(
          new Request(env.ORIGIN + "/api/save", {
            method: "POST",
            body: JSON.stringify(stamped),
            headers: {
              Origin: env.ORIGIN,
              "Cf-Access-Jwt-Assertion": validToken,
              "X-Pfp-Contract": "2",
              "Content-Type": "application/json",
              "If-Match": '"4"',
              "X-Pfp-Operation-Id": header,
            },
          }),
          env,
        );
        expect(rejected.status).toBe(400);
      }
    } finally {
      controller.dispose();
    }
  },
);

it.each([false, true])(
  "TASK-202 full の操作IDを現在版で照合し、後続の保存で消えたIDは未反映扱いしない (cashflow %s)",
  async (cashflow) => {
    const { createHttpDiffTransport } =
      await import("../src/app/web/local-first/controller");
    const { emptyCashflow } = await import("../src/domain/cashflow");
    db.exec(
      "DELETE FROM app_state; DELETE FROM app_state_history; DELETE FROM local_first_ops; DELETE FROM local_first_tombstones",
    );
    const initial = syntheticHistory();
    expect(
      (await callPost("/api/import", 0, JSON.stringify(initial))).status,
    ).toBe(200);
    const transport = createHttpDiffTransport(fetchTask202Worker);
    const operation = (baseRevision: number) => {
      const operationId = crypto.randomUUID();
      return {
        kind: "full" as const,
        status: "in-flight" as const,
        createdAt: new Date().toISOString(),
        baseRevision,
        operationId,
        payload: JSON.stringify(
          cashflow
            ? {
                ...initial,
                cashflow: {
                  ...emptyCashflow,
                  operation: { id: operationId, revision: baseRevision + 1 },
                },
              }
            : initial,
        ),
      };
    };
    const first = operation(1);
    const stale = operation(1);
    expect(await transport.send(first)).toEqual({
      kind: "confirmed",
      newRevision: 2,
    });
    expect(await transport.checkOperation(first.operationId, first)).toEqual({
      found: true,
      newRevision: 2,
    });
    expect(await transport.send(stale)).toMatchObject({
      kind: "failed",
      status: 409,
    });
    expect(await transport.checkOperation(stale.operationId, stale)).toEqual({
      found: false,
    });
    expect(await transport.send(operation(2))).toEqual({
      kind: "confirmed",
      newRevision: 3,
    });
    await expect(
      transport.checkOperation(first.operationId, first),
    ).rejects.toMatchObject({ halt: true });
  },
);

function legacyRatioPayload() {
  const state = syntheticHistory();
  Reflect.deleteProperty(state.budget, "burdenRatioBps");
  Reflect.deleteProperty(state.budget, "burdenRatioAdopted");
  return JSON.stringify({
    ...state,
    budget: { ...state.budget, selfSharePercent: 50 },
  });
}
function setRatio(state: AppState, value?: number) {
  return reduceState(state, {
    type: "update-household",
    selfName: "本人",
    partnerName: "相手",
    partnerActive: false,
    burdenRatioUpdate:
      value === undefined ? { kind: "unchanged" } : { kind: "confirm", value },
  });
}
it("burden ratio: default 10000, legacy 50 -> 5000 unadopted and unchanged has no diff", () => {
  expect(syntheticHistory().budget).toMatchObject({
    burdenRatioBps: 10000,
    burdenRatioAdopted: false,
  });
  const before = businessState(legacyRatioPayload());
  const after = setRatio(before);
  expect(after.budget).toMatchObject({
    burdenRatioBps: 5000,
    burdenRatioAdopted: false,
  });
  expect(diff202(before, after)).toEqual([]);
  const oldDoc = project(before);
  oldDoc.assumptions.budget = { globalSelfShareBasisPoints: 5000 };
  expect(computeDomainDiffs(oldDoc, project(after))).toEqual([]);
  const { reload } = persisted202(after);
  expect(reload().budget).toEqual(after.budget);
  expect(reload().budget).not.toHaveProperty("selfSharePercent");
});
it.each([5000, 5055, 0, 10000])(
  "burden ratio: confirm %i, one diff, worker readback, repeat zero",
  async (bps) => {
    db.exec(
      "DELETE FROM app_state; DELETE FROM app_state_history; DELETE FROM local_first_ops; DELETE FROM local_first_tombstones",
    );
    const payload = legacyRatioPayload();
    expect((await callPost("/api/import", 0, payload)).status).toBe(200);
    const before = businessState(payload);
    const next = setRatio(before, bps);
    const diffs = diff202(before, next);
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toMatchObject({
      burdenRatioIntent: "confirm",
      value: { burdenRatioBps: bps, burdenRatioAdopted: true },
    });
    const response = await fetchTask202Worker("/api/diff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Pfp-Contract": "2",
        "If-Match": '"1"',
      },
      body: JSON.stringify({
        operationId: crypto.randomUUID(),
        baseRevision: 1,
        diffs,
      }),
    });
    expect(response.status).toBe(200);
    const current = (await (await callGet("/api/state")).json()) as Current;
    expect(current.revision).toBe(2);
    const written = JSON.parse(current.payload) as AppState;
    expect(written.budget).not.toHaveProperty("selfSharePercent");
    expect(written.budget).not.toHaveProperty("globalSelfShareBasisPoints");
    const read = businessState(current.payload);
    expect(read.budget).toMatchObject({
      burdenRatioBps: bps,
      burdenRatioAdopted: true,
    });
    expect(diff202(read, setRatio(read, bps))).toEqual([]);
    expect(diff202(read, setRatio(read))).toEqual([]);
  },
);
it.each([
  [-1, "confirm"],
  [10001, "confirm"],
  [50.55, "confirm"],
  [5055, "unchanged"],
  [5000, "unchanged"],
  [5000, undefined],
] as const)(
  "burden ratio: reject %s intent %s with 422 and preserve revision",
  async (bps, intent) => {
    db.exec(
      "DELETE FROM app_state; DELETE FROM app_state_history; DELETE FROM local_first_ops",
    );
    expect(
      (await callPost("/api/import", 0, legacyRatioPayload())).status,
    ).toBe(200);
    const before = businessState(legacyRatioPayload());
    const next = setRatio(before, 5000);
    next.budget.burdenRatioBps = bps;
    const headers = {
      "Content-Type": "application/json",
      "X-Pfp-Contract": "2",
      "If-Match": '"1"',
      ...(intent ? { "X-Pfp-Burden-Ratio-Intent": intent } : {}),
    };
    const diff = { ...diff202(before, next)[0], burdenRatioIntent: intent };
    for (const [path, body] of [
      [
        "/api/diff",
        { operationId: crypto.randomUUID(), baseRevision: 1, diffs: [diff] },
      ],
      ["/api/save", next],
    ] as const) {
      expect(
        (
          await fetchTask202Worker(path, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
          })
        ).status,
      ).toBe(422);
    }
    expect(await (await callGet("/api/state")).json()).toMatchObject({
      revision: 1,
    });
  },
);
it("burden ratio: full save 5055 with other household changes stays confirmed after reload", async () => {
  const { LocalFirstController, createHttpDiffTransport } =
    await import("../src/app/web/local-first/controller");
  const { MemoryLocalFirstBackend } =
    await import("../src/app/web/local-first/idb-store");
  db.exec(
    "DELETE FROM app_state; DELETE FROM app_state_history; DELETE FROM local_first_ops",
  );
  const old = legacyRatioPayload();
  expect((await callPost("/api/import", 0, old)).status).toBe(200);
  const base = businessState(old);
  const next = setRatio(base, 5055);
  next.backup.reminderIntervalDays = 31;
  const controller = new LocalFirstController({
    backend: new MemoryLocalFirstBackend(),
    transport: createHttpDiffTransport(fetchTask202Worker),
  });
  try {
    await controller.reconcileServerState(1, base);
    expect(await controller.submitFullWrite(JSON.stringify(next), 1)).toBe(2);
    const current = (await (await callGet("/api/state")).json()) as Current;
    expect(businessState(current.payload).budget).toEqual(next.budget);
  } finally {
    controller.dispose();
  }
});

const legacyRatioDiff: DomainDiff = {
  domain: "budget",
  layer: "assumptions",
  path: "assumptions.budget.globalSelfShareBasisPoints",
  op: "set",
  value: 6000,
};

async function seedLegacyRatio() {
  db.exec(
    "DELETE FROM app_state; DELETE FROM app_state_history; DELETE FROM local_first_ops; DELETE FROM local_first_tombstones",
  );
  const payload = legacyRatioPayload();
  expect((await callPost("/api/import", 0, payload)).status).toBe(200);
  return businessState(payload);
}

function postRatioDiffs(diffs: DomainDiff[]) {
  return fetchTask202Worker("/api/diff", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Pfp-Contract": "2",
      "If-Match": '"1"',
    },
    body: JSON.stringify({
      operationId: crypto.randomUUID(),
      baseRevision: 1,
      diffs,
    }),
  });
}

async function expectSavedSixtyPercent() {
  const current = (await (await callGet("/api/state")).json()) as Current;
  expect(current.revision).toBe(2);
  const { budget } = JSON.parse(current.payload) as AppState;
  expect(budget).toMatchObject({
    burdenRatioBps: 6000,
    burdenRatioAdopted: true,
  });
  expect(budget).not.toHaveProperty("globalSelfShareBasisPoints");
  expect(budget).not.toHaveProperty("selfSharePercent");
}

it("burden ratio: accept a pending Main 50 to 60 percent diff only within the old contract", async () => {
  await seedLegacyRatio();
  for (const diff of [
    { ...legacyRatioDiff, value: 5055 },
    { ...legacyRatioDiff, value: 10100 },
    { ...legacyRatioDiff, value: -100 },
    { ...legacyRatioDiff, burdenRatioIntent: "unchanged" as const },
  ]) {
    expect((await postRatioDiffs([diff])).status).toBe(422);
  }
  expect((await postRatioDiffs([legacyRatioDiff])).status).toBe(200);
  await expectSavedSixtyPercent();
});

async function legacyRatioRestart(stage: "queued" | "in-flight" = "in-flight") {
  const { MemoryLocalFirstBackend } =
    await import("../src/app/web/local-first/idb-store");
  const { createEmptySyncMeta } =
    await import("../src/app/web/local-first/types");
  const base = await seedLegacyRatio();
  const committedBase = project(base);
  committedBase.assumptions.budget = { globalSelfShareBasisPoints: 5000 };
  const localState = structuredClone(committedBase);
  localState.assumptions.budget = { globalSelfShareBasisPoints: 6000 };
  const syncMeta = createEmptySyncMeta(1);
  syncMeta.unsyncedSince = new Date().toISOString();
  const operationId = crypto.randomUUID();
  if (stage === "queued") syncMeta.queuedDiffs = [legacyRatioDiff];
  else
    syncMeta.inFlight = {
      baseRevision: 1,
      operationId,
      status: "pending",
      createdAt: syncMeta.unsyncedSince,
      diffs: [legacyRatioDiff],
    };
  const backend = new MemoryLocalFirstBackend();
  await backend.writeAtomic({ committedBase, localState, syncMeta });
  return { base, backend, operationId };
}

it.each(["queued", "in-flight"] as const)(
  "burden ratio: restart with Main's %s 50 to 60 percent edit and sync once",
  async (stage) => {
    const { LocalFirstController, createHttpDiffTransport } =
      await import("../src/app/web/local-first/controller");
    const { base, backend, operationId } = await legacyRatioRestart(stage);
    const requests: unknown[] = [];
    const sent: unknown[] = [];
    const controller = new LocalFirstController({
      backend,
      transport: createHttpDiffTransport((url, init) => {
        requests.push(url);
        if (url === "/api/diff" && typeof init?.body === "string")
          sent.push(JSON.parse(init.body));
        return fetchTask202Worker(url, init);
      }),
    });
    try {
      await controller.hydrateFromLocal();
      if (stage === "in-flight")
        expect(controller.snapshot().localState.assumptions.budget).toEqual({
          globalSelfShareBasisPoints: 6000,
        });
      await controller.reconcileServerState(1, base);
      if (stage === "in-flight")
        expect(requests[0]).toBe(`/api/ops/${operationId}`);
      const expected = setRatio(base, 6000);
      expect(controller.currentState()?.budget).toEqual(expected.budget);
      await controller.flushNow();
      expect(sent).toMatchObject([
        {
          ...(stage === "in-flight" ? { operationId } : {}),
          baseRevision: 1,
          diffs: diff202(base, expected),
        },
      ]);
      expect(controller.hasPendingEdits()).toBe(false);
      await expectSavedSixtyPercent();
      expect((await backend.readAll())?.localState.assumptions.budget).toEqual(
        project(expected).assumptions.budget,
      );
    } finally {
      controller.dispose();
    }
  },
);

// Main committed the old fields and receipt atomically. Its response never
// reached the browser, so IndexedDB still has the pre-POST pending operation.
function commitLegacyRatio(operationId: string) {
  const state = JSON.parse(legacyRatioPayload()) as AppState;
  const payload = JSON.stringify({
    ...state,
    budget: {
      ...state.budget,
      globalSelfShareBasisPoints: 6000,
      selfSharePercent: 60,
    },
  });
  const now = new Date().toISOString();
  db.prepare(
    "UPDATE app_state SET revision=2, payload=?, savedAt=? WHERE id=1",
  ).run(payload, now + "|" + operationId);
  db.prepare("INSERT INTO local_first_ops VALUES (?, 2, ?)").run(
    operationId,
    now,
  );
}

it("burden ratio: restart after Main committed but lost the response keeps the canonical fallback", async () => {
  const { LocalFirstController } =
    await import("../src/app/web/local-first/controller");
  const { backend, operationId } = await legacyRatioRestart();
  commitLegacyRatio(operationId);
  const current = (await (await callGet("/api/state")).json()) as Current;
  const server = businessState(current.payload);
  expect(server.budget).toMatchObject({
    burdenRatioBps: 6000,
    burdenRatioAdopted: false,
  });
  const requests: unknown[] = [];
  const controller = new LocalFirstController({
    backend,
    fetchImpl(url, init) {
      requests.push(url);
      return fetchTask202Worker(url, init);
    },
  });
  try {
    await controller.hydrateFromLocal();
    await controller.reconcileServerState(current.revision, server);
    expect(controller.hasPendingEdits()).toBe(false);
    expect(controller.currentState()?.budget).toEqual(server.budget);
    expect(controller.pendingConflicts()).toBeNull();
    await controller.flushNow();
    expect(requests).toEqual([`/api/ops/${operationId}`]);
    const saved = await backend.readAll();
    expect(saved?.syncMeta).toMatchObject({
      serverRevision: 2,
      inFlight: null,
      queuedDiffs: [],
    });
    expect(saved?.localState).toEqual(project(server));
    expect(saved?.committedBase).toEqual(project(server));
    expect(await (await callGet("/api/state")).json()).toEqual(current);
  } finally {
    controller.dispose();
  }
});

it("burden ratio: peer reload discards a premature adoption and keeps a newer canonical ratio", async () => {
  const { LocalFirstController } =
    await import("../src/app/web/local-first/controller");
  const { backend, operationId, base } = await legacyRatioRestart();
  const saved = await backend.readAll();
  if (!saved) throw Error("missing restart snapshot");
  commitLegacyRatio(operationId);
  const controller = new LocalFirstController({
    backend,
    fetchImpl: fetchTask202Worker,
  });
  try {
    await controller.hydrateFromLocal();
    saved.localState = project(setRatio(base, 6000));
    await backend.writeAtomic(saved);
    await controller.reloadFromLocalStore();
    expect(
      controller.snapshot().localState.assumptions.budget?.burdenRatio,
    ).toMatchObject({ burdenRatioAdopted: false });
    const later = setRatio(base, 5055);
    await controller.reconcileServerState(3, later);
    expect(controller.hasPendingEdits()).toBe(false);
    expect(controller.currentState()?.budget).toEqual(later.budget);
    expect((await backend.readAll())?.localState).toEqual(project(later));
  } finally {
    controller.dispose();
  }
});

it("burden ratio: a receipt ahead of the loaded copy waits for canonical refresh", async () => {
  const { LocalFirstController } =
    await import("../src/app/web/local-first/controller");
  const { backend, operationId, base } = await legacyRatioRestart();
  commitLegacyRatio(operationId);
  const controller = new LocalFirstController({
    backend,
    fetchImpl: fetchTask202Worker,
  });
  try {
    await controller.reconcileServerState(1, base);
    expect(controller.needsCanonicalRefresh()).toBe(true);
    expect(controller.snapshot().syncMeta.inFlight?.operationId).toBe(
      operationId,
    );
    expect(controller.currentState()?.budget.burdenRatioAdopted).toBe(false);
    const current = (await (await callGet("/api/state")).json()) as Current;
    await controller.reconcileServerState(
      current.revision,
      businessState(current.payload),
    );
    expect(controller.hasPendingEdits()).toBe(false);
    expect(controller.currentState()?.budget).toMatchObject({
      burdenRatioBps: 6000,
      burdenRatioAdopted: false,
    });
  } finally {
    controller.dispose();
  }
});

it.each([true, false])(
  "burden ratio: flush before the first canonical read checks the ID (committed %s)",
  async (committed) => {
    const { LocalFirstController } =
      await import("../src/app/web/local-first/controller");
    const { backend, operationId } = await legacyRatioRestart();
    if (committed) commitLegacyRatio(operationId);
    const requests: unknown[] = [];
    const controller = new LocalFirstController({
      backend,
      fetchImpl(url, init) {
        requests.push(url);
        return fetchTask202Worker(url, init);
      },
    });
    try {
      await controller.flushNow();
      expect(requests).toEqual([
        `/api/ops/${operationId}`,
        ...(committed ? [] : ["/api/diff"]),
      ]);
      const current = (await (await callGet("/api/state")).json()) as Current;
      const server = businessState(current.payload);
      expect(server.budget).toMatchObject({
        burdenRatioBps: 6000,
        burdenRatioAdopted: !committed,
      });
      expect(controller.hasPendingEdits()).toBe(false);
      if (!committed)
        expect(
          (await backend.readAll())?.localState.assumptions.budget,
        ).toEqual(project(server).assumptions.budget);
      await controller.reconcileServerState(current.revision, server);
      expect(controller.currentState()?.budget).toEqual(server.budget);
    } finally {
      controller.dispose();
    }
  },
);

it.each(["network", "timeout"] as const)(
  "burden ratio: restart with %s lookup failure keeps the original operation without adopting or sending",
  async (failure) => {
    const { LocalFirstController } =
      await import("../src/app/web/local-first/controller");
    const { backend, operationId, base } = await legacyRatioRestart();
    const requests: unknown[] = [];
    const controller = new LocalFirstController({
      backend,
      fetchImpl(url) {
        requests.push(url);
        return Promise.reject(
          failure === "timeout"
            ? new DOMException("timeout", "TimeoutError")
            : new TypeError("offline"),
        );
      },
    });
    try {
      await controller.hydrateFromLocal();
      await controller.reconcileServerState(1, base);
      expect(controller.currentState()?.budget.burdenRatioAdopted).toBe(false);
      expect(controller.needsCanonicalRefresh()).toBe(true);
      await controller.flushNow();
      expect(requests.length).toBeGreaterThan(0);
      expect(new Set(requests)).toEqual(new Set([`/api/ops/${operationId}`]));
      expect(controller.hasPendingEdits()).toBe(true);
      for (const saved of [controller.snapshot(), await backend.readAll()]) {
        expect(saved?.localState.assumptions.budget).toEqual({
          globalSelfShareBasisPoints: 6000,
        });
        expect(saved?.syncMeta.inFlight).toMatchObject({
          operationId,
          diffs: [legacyRatioDiff],
        });
        expect(saved?.syncMeta.queuedDiffs).toEqual([]);
      }
    } finally {
      controller.dispose();
    }
  },
);

it("burden ratio: reject confirm then stale unchanged and mixed aliases atomically", async () => {
  const base = await seedLegacyRatio();
  const [confirm] = diff202(base, setRatio(base, 5000));
  if (!confirm) throw Error("missing confirmation");
  const unchanged: DomainDiff = {
    ...confirm,
    burdenRatioIntent: "unchanged",
    value: { burdenRatioBps: 5000, burdenRatioAdopted: false },
  };
  const original: unknown = await (await callGet("/api/state")).json();
  for (const diffs of [
    [confirm, unchanged],
    [legacyRatioDiff, confirm],
    [confirm, legacyRatioDiff],
  ]) {
    expect((await postRatioDiffs(diffs)).status).toBe(422);
    expect(await (await callGet("/api/state")).json()).toEqual(original);
  }
  expect((await postRatioDiffs([confirm])).status).toBe(200);
  const saved = (await (await callGet("/api/state")).json()) as Current;
  expect(saved.revision).toBe(2);
  expect(businessState(saved.payload).budget.burdenRatioAdopted).toBe(true);
});
