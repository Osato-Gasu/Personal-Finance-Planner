import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { reduceState, type AppState } from "../src/domain/state";
import {
  bonusInsuranceInputFromState,
  savedSinglePayment,
} from "../src/domain/take-home-bonus-insurance";
import {
  createCalculatedTakeHomePlan,
  readConfirmationScope,
} from "../src/domain/take-home-plan";
import type { Current } from "../src/sync/state";
import worker, { type Env } from "../src/sync/worker";
import { syntheticHistory } from "./fixtures/migration";

/* TASK-191: the server ends the confirmation in the version that changes what
 * it was given for, and brings none back. Synthetic data only. */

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
    async batch(statements: { first<R>(): Promise<R | null> }[]) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results: { results: unknown[] }[] = [];
        for (const statement of statements) {
          const row = await statement.first();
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
const token = await new SignJWT({ email: env.OWNER_EMAIL, type: "app" })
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
beforeEach(() => {
  for (const table of [
    "app_state",
    "app_state_history",
    "local_first_ops",
    "local_first_tombstones",
  ])
    db.exec(`DELETE FROM ${table}`);
});

const headers = {
  "Cf-Access-Jwt-Assertion": token,
  Origin: env.ORIGIN,
  "Content-Type": "application/json",
};
const post = (path: string, revision: number, body: string) =>
  worker.fetch(
    new Request(env.ORIGIN + path, {
      method: "POST",
      headers: { ...headers, "If-Match": `"${String(revision)}"` },
      body,
    }),
    env,
  );
const saved = async () => {
  const response = await worker.fetch(
    new Request(env.ORIGIN + "/api/state", { headers }),
    env,
  );
  const current = (await response.json()) as Current;
  return {
    revision: current.revision,
    payload: current.payload,
    state: JSON.parse(current.payload) as AppState,
  };
};

const pay: AppState["payrollPlans"][number] = {
  id: "pay",
  memberId: "member-self",
  targetYear: 2026,
  active: true,
  baseMonthlyYen: 320_000,
  taxableAllowanceMonthlyYen: 0,
  averageMonthlyOvertimeMinutes: 0,
  scheduledMonthlyMinutes: 9_600,
  overtimeRateBasisPoints: 12_500,
  monthlyNonTaxableCommutingYen: 0,
  commutingFuelEstimate: {
    averageWorkdaysPerMonthTenths: null,
    roundTripDistanceKmTenths: null,
    fuelEfficiencyKmPerLiterTenths: null,
    gasolinePriceYenPerLiter: null,
  },
  commutingAllowanceMode: "legacy-monthly",
  nonTaxableCommutingAllowanceYenPerWorkday: 800,
  bonuses: [
    {
      id: "summer",
      paymentDate: "2026-06-30",
      grossYen: 300_000,
      socialInsuranceEligible: true,
      employmentInsuranceEligible: true,
    },
  ],
};

function confirmedState(): AppState {
  let state = syntheticHistory();
  state.payrollPlans = [structuredClone(pay)];
  const plan = createCalculatedTakeHomePlan({
    id: "plan",
    memberId: "member-self",
    targetYear: 2026,
    birthDate: "1990-01-01",
    residencePrefecture: "JP-13",
  });
  plan.socialInsurance.employerPrefecture = "JP-13";
  state.takeHomePlans = [plan];
  state.takeHomeCompensationBindings = [
    { takeHomePlanId: "plan", payrollPlanId: "pay", active: true },
  ];
  const scope = () => {
    const current = state.takeHomePlans[0];
    if (current?.mode !== "calculated") throw new Error("plan missing");
    return bonusInsuranceInputFromState(state, current)?.scope ?? "";
  };
  state = reduceState(state, {
    type: "confirm-bonus-insurance",
    planId: "plan",
    confirmation: { treatment: "ordinary", scope: scope() },
  });
  return reduceState(state, {
    type: "confirm-single-payroll-bonus",
    planId: "plan",
    scope: scope(),
    paymentConfirmed: true,
    yearConfirmed: true,
  });
}
const single = (state: AppState) => {
  const plan = state.takeHomePlans[0];
  if (plan?.mode !== "calculated") throw new Error("plan missing");
  return savedSinglePayment(plan) ?? undefined;
};
const without = (state: AppState) => {
  const next = structuredClone(state);
  const plan = next.takeHomePlans[0];
  if (plan?.mode !== "calculated") throw new Error("plan missing");
  const confirmation = plan.bonusInsuranceConfirmation;
  if (confirmation)
    confirmation.scope = readConfirmationScope(confirmation.scope).scope;
  return next;
};
const both = { paymentConfirmed: true, yearConfirmed: true };
const sendPayroll = (revision: number, value: typeof pay) =>
  post(
    "/api/diff",
    revision,
    JSON.stringify({
      operationId: crypto.randomUUID(),
      baseRevision: revision,
      diffs: [
        {
          domain: "payroll",
          layer: "actuals",
          path: "actuals.payroll.pay",
          op: "set",
          value,
        },
      ],
    }),
  );
const changedPay = () => {
  const next = structuredClone(pay);
  for (const bonus of next.bonuses) bonus.grossYen += 1;
  return next;
};

/** Revision 1 holds nothing of this; the confirmation is saved as revision 2. */
async function start() {
  const state = confirmedState();
  expect(
    (await post("/api/import", 0, JSON.stringify(without(state)))).status,
  ).toBe(200);
  expect((await post("/api/save", 1, JSON.stringify(state))).status).toBe(200);
  expect(single((await saved()).state)).toEqual(both);
  return state;
}

it("給与の差分と同じ版で確認を失効させ、値を戻しても復活させない", async () => {
  await start();
  expect((await sendPayroll(2, changedPay())).status).toBe(200);
  const changed = await saved();
  expect(changed.revision).toBe(3);
  expect(changed.state.payrollPlans[0]?.bonuses[0]?.grossYen).toBe(300_001);
  expect(single(changed.state)).toBeUndefined();
  expect((await sendPayroll(3, pay)).status).toBe(200);
  const back = await saved();
  expect(back.state.payrollPlans).toEqual([pay]);
  expect(single(back.state)).toBeUndefined();
});

it("対象範囲が同じ給与の差分では確認を保つ", async () => {
  await start();
  expect((await sendPayroll(2, pay)).status).toBe(200);
  expect(single((await saved()).state)).toEqual(both);
});

it("競合した給与の差分は何も変えない", async () => {
  await start();
  const before = await saved();
  expect((await sendPayroll(1, changedPay())).status).toBe(409);
  expect(await saved()).toEqual(before);
});

it("古い版への復元では確認を引き継がず、確認のない版は同じ内容で戻す", async () => {
  const state = await start();
  expect((await sendPayroll(2, changedPay())).status).toBe(200);
  expect((await post("/api/restore", 3, "2")).status).toBe(200);
  const restored = await saved();
  expect(restored.revision).toBe(4);
  expect(restored.state).toEqual(without(state));
  expect((await post("/api/restore", 4, "1")).status).toBe(200);
  expect((await saved()).payload).toBe(JSON.stringify(without(state)));
  // A stale or unknown version stays refused, with or without a confirmation.
  const before = await saved();
  expect((await post("/api/restore", 4, "2")).status).toBe(409);
  expect((await post("/api/restore", 5, "99")).status).toBe(409);
  expect(await saved()).toEqual(before);
});

it("最初の取込では確認を引き継がない", async () => {
  const state = confirmedState();
  expect((await post("/api/import", 0, JSON.stringify(state))).status).toBe(
    200,
  );
  expect((await saved()).state).toEqual(without(state));
});

it("壊れた確認記録があっても全体の同期と復元が通り、確認だけが未確認になる", async () => {
  const state = await start();
  const broken = structuredClone(state);
  const plan = broken.takeHomePlans[0];
  if (plan?.mode !== "calculated" || !plan.bonusInsuranceConfirmation)
    throw new Error("plan missing");
  plan.bonusInsuranceConfirmation.scope += "}";
  expect((await post("/api/save", 2, JSON.stringify(broken))).status).toBe(200);
  const read = await saved();
  expect(read.state).toEqual(broken);
  expect(single(read.state)).toBeUndefined();
  expect((await sendPayroll(3, changedPay())).status).toBe(200);
  expect((await saved()).state).toEqual({
    ...without(state),
    payrollPlans: [changedPay()],
  });
  expect((await post("/api/restore", 4, "3")).status).toBe(200);
  expect((await saved()).state).toEqual(without(state));
});
