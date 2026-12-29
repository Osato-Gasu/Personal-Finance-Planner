import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { expect, it, vi } from "vitest";
import {
  canPreviewSimple,
  initialBudget,
  modelRows,
  initialTakeHome,
} from "../src/modules/initial-projection";
import { samplePayrollPlan } from "../src/modules/payroll/payroll-compact";
import {
  createInitialState,
  parseAppState,
  reduceState,
  type AppState,
} from "../src/domain/state";
import { calculateBudgetSummary } from "../src/domain/budget";
import { monthlyHomeAllocation } from "../src/app/web/home-view";
import { readLiveBudget } from "../src/app/web/plan-display";
import { Store } from "../src/app/store";
import { businessState } from "../src/sync/state";
import worker, { type Env } from "../src/sync/worker";
import { syntheticHistory } from "./fixtures/migration";
import { resolveConfirmedTakeHomeContext } from "./fixtures/take-home-eligibility";

const date = "2026-12-26";
it("keeps the fixed example on the take-home screen without writing", () => {
  const state = createInitialState();
  const model = initialTakeHome(state, date);
  expect(model?.averageMonthlyTakeHomeYen).toBeGreaterThan(0);
  const projected = initialBudget(state);
  expect(calculateBudgetSummary(projected, date).self).toMatchObject({
    expenseYen: 130000,
    incomeYen: null,
  });
  expect(state).toEqual(createInitialState());
  const plan = samplePayrollPlan("member-self", 2026);
  state.payrollPlans = [
    { ...plan, baseMonthlyYen: 400000, origin: { baseMonthlyYen: "actual" } },
  ];
  expect(initialTakeHome(state, date)).toBeNull();
  expect(
    resolveConfirmedTakeHomeContext(state, date).result?.annualTakeHomeYen,
  ).toBeGreaterThan(model?.annualTakeHomeYen ?? 0);
});
it.each(["detailed", "simple"] as const)(
  "uses the displayed initial take-home and %s living costs in the live budget and home",
  (mode) => {
    const state = createInitialState();
    state.budget.mode = mode;
    const before = structuredClone(state);
    const monthly = initialTakeHome(state, date)?.averageMonthlyTakeHomeYen;
    expect(monthly).toBe(237789);
    expect(readLiveBudget(state, date).summary.self).toMatchObject({
      incomeYen: monthly,
      expenseYen: 130000,
      remainingYen: 107789,
      unresolvedIncome: false,
    });
    expect(monthlyHomeAllocation(state, date).remaining).toBe(107789n);
    expect(state).toEqual(before);
  },
);
it("TASK-214: a birth date alone keeps the initial income chain available", () => {
  const state = createInitialState();
  const [self] = state.members;
  if (!self) throw Error("missing self");
  self.birthDate = "1990-07-01";
  const before = structuredClone(state);
  const estimated = initialTakeHome(state, date)?.averageMonthlyTakeHomeYen;
  expect(estimated).toBeGreaterThan(0);
  expect(readLiveBudget(state, date).summary.self).toMatchObject({
    unresolvedIncome: false,
    incomeYen: estimated,
  });
  const home = monthlyHomeAllocation(state, date);
  expect(home.budget.incomeYen).toBe(estimated);
  expect(home.remaining).toBe(BigInt((estimated ?? 0) - 130000));
  expect(state).toEqual(before);
});

it("TASK-214: missing payroll stays unresolved after saving living expenses", () => {
  const state = createInitialState();
  const [self] = state.members;
  if (!self) throw Error("missing self");
  self.birthDate = "1990-07-01";
  state.budget.mode = "simple";
  state.budget.simpleMonthlyExpenseYen = 185_000;
  state.budget.simpleMonthlyExpenseEdited = true;
  const before = structuredClone(state);
  expect(initialTakeHome(state, date)).toBeNull();
  expect(readLiveBudget(state, date).summary.self).toMatchObject({
    expenseYen: 185_000,
    incomeYen: null,
    remainingYen: null,
    unresolvedIncome: true,
  });
  expect(monthlyHomeAllocation(state, date).remaining).toBeNull();
  expect(state).toEqual(before);
});

it.each([
  "legacy history",
  "recorded zero balance",
  "archived payroll",
] as const)(
  "TASK-214: %s keeps a ledger with missing payroll out of the initial model",
  (saved) => {
    const state =
      saved === "legacy history" ? syntheticHistory() : createInitialState();
    if (saved === "recorded zero balance") {
      state.savingsActuals = [
        { memberId: "member-self", months: { "2026-11": 0 }, cleared: {} },
      ];
    } else if (saved === "archived payroll") {
      state.payrollPlans = [
        { ...samplePayrollPlan("member-self", 2026), archived: true },
      ];
    }
    expect(initialTakeHome(state, date)).toBeNull();
    expect(readLiveBudget(state, date).summary.self.unresolvedIncome).toBe(
      true,
    );
    expect(monthlyHomeAllocation(state, date).remaining).toBeNull();
  },
);

it("preserves a manual amount and leaves an unavailable link unresolved", () => {
  const state = createInitialState();
  const [self] = state.members;
  const [target] = state.incomeTargets;
  if (!self || !target) throw Error("missing self income");
  self.birthDate = "1990-07-01";
  const payroll = samplePayrollPlan(self.id, 2026);
  state.payrollPlans = [{ ...payroll, baseMonthlyYen: -1 }];
  expect(readLiveBudget(state, date).summary.self.unresolvedIncome).toBe(true);
  expect(monthlyHomeAllocation(state, date).remaining).toBeNull();

  delete self.birthDate;
  state.budgetIncomePolicies = [];
  target.manualYen = 0;
  expect(readLiveBudget(state, date).summary.self).toMatchObject({
    incomeYen: 0,
    unresolvedIncome: false,
  });
  expect(monthlyHomeAllocation(state, date).remaining).toBe(-130000n);
});
it("keeps the original simple amount across adoption including zero", () => {
  const state = createInitialState();
  state.budgetIncomePolicies = [];
  if (!state.incomeTargets[0]) throw Error("missing income");
  state.incomeTargets[0].manualYen = 300000;
  Object.assign(state.budget, {
    mode: "simple",
    simpleMonthlyExpenseYen: 100000,
    burdenRatioBps: 5000,
  });
  expect(calculateBudgetSummary(state).self.expenseYen).toBe(100000);
  for (const bp of [5000, 3000, 10000, 0, 5055]) {
    Object.assign(state.budget, {
      burdenRatioAdopted: true,
      burdenRatioBps: bp,
    });
    expect(calculateBudgetSummary(state).self).toMatchObject({
      expenseYen: bp * 10,
      remainingYen: 300000 - bp * 10,
    });
    expect(state.budget.simpleMonthlyExpenseYen).toBe(100000);
  }
});
it("honors scopes and overrides without enabling a partner", () => {
  const state = initialBudget(createInitialState());
  Object.assign(state.budget, {
    burdenRatioAdopted: true,
    burdenRatioBps: 3000,
  });
  if (
    !state.budget.items[0] ||
    !state.budget.items[1] ||
    !state.budget.items[2] ||
    !state.budget.categories[2]
  )
    throw Error("missing model");
  state.budget.items[0].scope = "self";
  state.budget.items[1].scope = "partner";
  Object.assign(state.budget.categories[2], {
    shareMode: "custom",
    selfShareBasisPoints: 5000,
  });
  Object.assign(state.budget.items[2], {
    shareMode: "custom",
    selfShareBasisPoints: 2500,
  });
  expect(calculateBudgetSummary(state, date).self.expenseYen).toBe(71000);
  expect(state.members[1]?.active).toBe(false);
});

it("keeps the simple preview independent of saved model rows and mode switches", () => {
  const state = createInitialState();
  const rows = modelRows(state);
  for (const { category, item } of rows) {
    state.budget.categories.push(category);
    state.budget.items.push({ ...item, origin: "actual", amountYen: 80000 });
    state.backup.lastSuccessfulSaveAt = "2026-12-26T03:00:00.000Z";
    expect(canPreviewSimple(state)).toBe(true);
  }
  state.budget.simpleMonthlyExpenseYen = 100000;
  expect(canPreviewSimple(state)).toBe(false);
  state.budget.simpleMonthlyExpenseYen = 0;
  state.budget.mode = "simple";
  expect(canPreviewSimple(state)).toBe(true);
  state.budget.simpleMonthlyExpenseEdited = true;
  expect(canPreviewSimple(state)).toBe(false);
});

it("persists explicit 0 yen and 130,000 yen confirmations across reload and mode round-trips", () => {
  const store = new Store(createInitialState());
  expect(store.getState().budget.simpleMonthlyExpenseEdited).toBe(false);
  expect(canPreviewSimple(store.getState())).toBe(true);

  // Confirm 0 yen explicitly
  store.dispatch({ type: "set-simple-expense", amountYen: 0 });
  store.dispatch({ type: "set-budget-mode", mode: "simple" });
  expect(store.getState().budget.simpleMonthlyExpenseYen).toBe(0);
  expect(store.getState().budget.simpleMonthlyExpenseEdited).toBe(true);
  expect(canPreviewSimple(store.getState())).toBe(false);

  // Reload -> detailed -> reload -> simple
  const reloaded1 = businessState(JSON.stringify(store.getState()));
  expect(reloaded1.budget.simpleMonthlyExpenseYen).toBe(0);
  expect(reloaded1.budget.simpleMonthlyExpenseEdited).toBe(true);
  expect(canPreviewSimple(reloaded1)).toBe(false);

  const detailed = reduceState(reloaded1, {
    type: "set-budget-mode",
    mode: "detailed",
  });
  const reloaded2 = businessState(JSON.stringify(detailed));
  const backToSimple = reduceState(reloaded2, {
    type: "set-budget-mode",
    mode: "simple",
  });
  expect(backToSimple.budget.simpleMonthlyExpenseYen).toBe(0);
  expect(backToSimple.budget.simpleMonthlyExpenseEdited).toBe(true);
  expect(canPreviewSimple(backToSimple)).toBe(false);
  expect(calculateBudgetSummary(backToSimple).self.expenseYen).toBe(0);

  // Confirming 130,000 yen (same as provisional) transitions false -> true
  const fresh = createInitialState();
  const confirmedProvisional = reduceState(fresh, {
    type: "set-simple-expense",
    amountYen: 130000,
  });
  expect(confirmedProvisional.budget.simpleMonthlyExpenseYen).toBe(130000);
  expect(confirmedProvisional.budget.simpleMonthlyExpenseEdited).toBe(true);
  expect(
    businessState(JSON.stringify(confirmedProvisional)).budget
      .simpleMonthlyExpenseEdited,
  ).toBe(true);
});

it("handles legacy missing simpleMonthlyExpenseEdited and rejects invalid types or unknown keys", () => {
  const legacyZero = createInitialState();
  const legacyZeroRaw = JSON.parse(JSON.stringify(legacyZero)) as {
    budget: Record<string, unknown>;
  };
  delete legacyZeroRaw.budget.simpleMonthlyExpenseEdited;
  const parsedZero = businessState(JSON.stringify(legacyZeroRaw));
  expect(parsedZero.budget.simpleMonthlyExpenseYen).toBe(0);
  expect(parsedZero.budget.simpleMonthlyExpenseEdited).toBe(false);
  expect(canPreviewSimple(parsedZero)).toBe(true);

  const legacyPositive = createInitialState();
  legacyPositive.budget.mode = "simple";
  legacyPositive.budget.simpleMonthlyExpenseYen = 95000;
  const legacyPositiveRaw = JSON.parse(JSON.stringify(legacyPositive)) as {
    budget: Record<string, unknown>;
  };
  delete legacyPositiveRaw.budget.simpleMonthlyExpenseEdited;
  const parsedPositive = businessState(JSON.stringify(legacyPositiveRaw));
  expect(parsedPositive.budget.simpleMonthlyExpenseYen).toBe(95000);
  expect(parsedPositive.budget.simpleMonthlyExpenseEdited).toBe(false);
  expect(canPreviewSimple(parsedPositive)).toBe(false);
  expect(calculateBudgetSummary(parsedPositive).self.expenseYen).toBe(95000);

  // Reject non-boolean values
  for (const bad of [null, "true", "false", 0, 1]) {
    const invalid = JSON.parse(JSON.stringify(createInitialState())) as {
      budget: Record<string, unknown>;
    };
    invalid.budget.simpleMonthlyExpenseEdited = bad;
    expect(() => parseAppState(invalid)).toThrow();
    expect(() => businessState(JSON.stringify(invalid))).toThrow();
  }

  // Reject unknown keys
  const unknownKey = JSON.parse(JSON.stringify(createInitialState())) as {
    budget: Record<string, unknown>;
  };
  unknownKey.budget.extraUnknownField = true;
  expect(() => businessState(JSON.stringify(unknownKey))).toThrow();
});

it("rejects legacy missing or false simpleMonthlyExpenseEdited overwrite once server is true", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
  );
  const env: Env = {
    ORIGIN: "https://synthetic.invalid",
    ISSUER: "https://synthetic.cloudflareaccess.com",
    AUDIENCE: "synthetic",
    OWNER_EMAIL: "owner@example.invalid",
    ASSETS: {
      fetch: () => Promise.resolve(new Response(null, { status: 404 })),
    },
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
          for (const s of statements) {
            const row = await s.first();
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
  };

  const keys = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: "k1" };
  const token = await new SignJWT({ email: env.OWNER_EMAIL, type: "app" })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setSubject("synthetic")
    .setIssuedAt()
    .setIssuer(env.ISSUER)
    .setAudience(env.AUDIENCE)
    .setExpirationTime("10m")
    .sign(keys.privateKey);
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }),
      ),
    );
  const post = (path: string, payload: string, etag: string) =>
    worker.fetch(
      new Request(`${env.ORIGIN}${path}`, {
        method: "POST",
        headers: {
          Origin: env.ORIGIN,
          "Cf-Access-Jwt-Assertion": token,
          "Content-Type": "application/json",
          "If-Match": etag,
          "X-Pfp-Contract-Version": "2",
        },
        body: payload,
      }),
      env,
    );
  const save = (payload: string, etag: string) =>
    post("/api/save", payload, etag);
  const readCurrent = () =>
    db.prepare("SELECT payload, revision FROM app_state WHERE id=1").get() as {
      payload: string;
      revision: number;
    };

  try {
    // Initial import (revision 0 -> 1) with unedited simpleMonthlyExpenseEdited: false
    const initial = createInitialState();
    expect(
      (await post("/api/import", JSON.stringify(initial), '"0"')).status,
    ).toBe(200);

    // Legacy client omitting simpleMonthlyExpenseEdited is accepted when server is false
    const legacyUnedited = JSON.parse(JSON.stringify(initial)) as {
      budget: Record<string, unknown>;
    };
    delete legacyUnedited.budget.simpleMonthlyExpenseEdited;
    expect((await save(JSON.stringify(legacyUnedited), '"1"')).status).toBe(
      200,
    );
    expect(
      (JSON.parse(readCurrent().payload) as AppState).budget
        .simpleMonthlyExpenseEdited,
    ).toBe(false);

    // Confirm 0 yen -> revision 3 with simpleMonthlyExpenseEdited: true
    const confirmed = reduceState(
      reduceState(initial, { type: "set-simple-expense", amountYen: 0 }),
      { type: "set-budget-mode", mode: "simple" },
    );
    expect((await save(JSON.stringify(confirmed), '"2"')).status).toBe(200);
    expect(
      businessState(readCurrent().payload).budget.simpleMonthlyExpenseEdited,
    ).toBe(true);

    // Legacy client omitting simpleMonthlyExpenseEdited at latest revision 3 is rejected (409)
    const legacyOverwrite = JSON.parse(JSON.stringify(confirmed)) as {
      budget: Record<string, unknown>;
    };
    delete legacyOverwrite.budget.simpleMonthlyExpenseEdited;
    expect((await save(JSON.stringify(legacyOverwrite), '"3"')).status).toBe(
      409,
    );

    // Explicit false at latest revision 3 is also rejected (409)
    const explicitFalse = structuredClone(confirmed);
    explicitFalse.budget.simpleMonthlyExpenseEdited = false;
    expect((await save(JSON.stringify(explicitFalse), '"3"')).status).toBe(409);

    // Server retains 0 yen and simpleMonthlyExpenseEdited: true at revision 3
    const after = readCurrent();
    expect(after.revision).toBe(3);
    const savedState = businessState(after.payload);
    expect(savedState.budget.simpleMonthlyExpenseYen).toBe(0);
    expect(savedState.budget.simpleMonthlyExpenseEdited).toBe(true);
  } finally {
    fetchSpy.mockRestore();
    db.close();
  }
});
