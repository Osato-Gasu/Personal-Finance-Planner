import { expect, it } from "vitest";
import {
  canPreviewSimple,
  initialBudget,
  modelRows,
  initialTakeHome,
} from "../src/modules/initial-projection";
import { samplePayrollPlan } from "../src/modules/payroll/payroll-compact";
import { createInitialState } from "../src/domain/state";
import { calculateBudgetSummary } from "../src/domain/budget";

const date = "2026-12-26";
it("projects an empty model without writing and follows salary", () => {
  const state = createInitialState();
  const model = initialTakeHome(state, date);
  expect(model?.averageMonthlyTakeHomeYen).toBeGreaterThan(0);
  const projected = initialBudget(state, date);
  expect(calculateBudgetSummary(projected, date).self).toMatchObject({
    expenseYen: 130000,
    incomeYen: model?.averageMonthlyTakeHomeYen,
  });
  expect(state).toEqual(createInitialState());
  const plan = samplePayrollPlan("member-self", 2026);
  state.payrollPlans = [
    { ...plan, baseMonthlyYen: 400000, origin: { baseMonthlyYen: "actual" } },
  ];
  expect(initialTakeHome(state, date)?.annualTakeHomeYen).toBeGreaterThan(
    model?.annualTakeHomeYen ?? 0,
  );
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
  const state = initialBudget(createInitialState(), date);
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

it("keeps the simple preview independent of saved model rows", () => {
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
  expect(canPreviewSimple(state)).toBe(false);
});
