import { samplePayrollPlan } from "../../src/modules/payroll/payroll-compact";
import { emptyCashflow } from "../../src/domain/cashflow";
import { confirmSourceLink } from "../../src/domain/cashflow-projection";
import {
  deriveScheduledBudget,
  deriveScheduledReceipts,
  saveUpstreamSchedule,
  takeHomeDepositsBasis,
} from "../../src/domain/cashflow-sources";
import { createCalculatedTakeHomePlan } from "../../src/domain/take-home-plan";
import { changeMonthEnd, emptyMonthEnd } from "../../src/domain/month-end";
import {
  createInitialState,
  savingsFor,
  type AppState,
} from "../../src/domain/state";
export function syntheticHistory() {
  const state = createInitialState();
  const memberId = "member-self";
  for (const [id, expectedActiveId, yen] of [
    ["first", null, 120],
    ["second", "first", 135],
  ] as const) {
    const values = emptyMonthEnd();
    values.cash = { yen, source: "合成", confirmed: true };
    state.monthEnds = changeMonthEnd(state.monthEnds ?? [], memberId, {
      memberId,
      month: "2026-01",
      expectedActiveId,
      values,
      finalization: { id, reason: "合成訂正", at: "2026-02-01T00:00:00.000Z" },
    });
  }
  return state;
}

// History retains a real payroll source even when profile inputs are blank.
export function syntheticIncomeHistory() {
  const state = syntheticHistory();
  state.payrollPlans = [
    {
      ...samplePayrollPlan("member-self", 2026),
      id: "synthetic-saved-payroll",
      origin: { baseMonthlyYen: "actual" },
    },
  ];
  return state;
}

export function savingsHistory() {
  const state = syntheticHistory();
  const memberId = "member-self";
  const values = emptyMonthEnd();
  values.cash = { yen: 100000, source: "合成", confirmed: true };
  state.monthEnds = changeMonthEnd(state.monthEnds ?? [], memberId, {
    memberId,
    month: "2026-05",
    expectedActiveId: null,
    values,
    finalization: { id: "may", reason: "合成", at: "2026-06-01T00:00:00.000Z" },
  });
  return state;
}

export function upstreamHistory() {
  const state = createInitialState();
  const self = state.members[0];
  if (!self) throw Error();
  self.birthDate = "1990-07-01";
  self.residencePrefecture = "JP-13";
  return state;
}

export function task215History() {
  const state = upstreamHistory();
  const member = state.members.find((item) => item.role === "self");
  if (!member) throw new Error("synthetic member is missing");
  const payroll = samplePayrollPlan(member.id, 2026);
  const plan = createCalculatedTakeHomePlan({
    id: "synthetic-plan",
    memberId: member.id,
    targetYear: 2026,
  });
  plan.socialInsurance.mode = "manual";
  plan.socialInsurance.standardRemunerationMode = "manual-total";
  state.payrollPlans.push(payroll);
  state.takeHomePlans.push(plan);
  state.takeHomeCompensationBindings.push({
    active: true,
    takeHomePlanId: plan.id,
    payrollPlanId: payroll.id,
  });
  return state;
}

/**
 * TASK-188: an approved cashflow sheet built from the take-home result the
 * given state has at this moment, by the same steps as the screens.
 */
export function approveUpstreamCashflow(
  state: AppState,
  planId: string,
): AppState {
  const next = structuredClone(state);
  const [scenario] = savingsFor(next);
  const memberId = scenario.memberId;
  const opening = { date: "2026-11-30", yen: 50_000 };
  scenario.opening = { mode: "manual", ...opening };
  next.savingsScenarios = [scenario];
  next.budget.mode = "simple";
  next.budget.simpleMonthlyExpenseYen = 12_000;
  const salary = deriveScheduledReceipts(
    next,
    memberId,
    planId,
    [
      {
        id: "receipt",
        label: "給与",
        date: "2026-12-29",
        yen: takeHomeDepositsBasis(next, memberId, planId).annual,
      },
    ],
    "salary",
    "approved",
  );
  const living = deriveScheduledBudget(
    next,
    memberId,
    "2026-12",
    new Map([["simple", "2026-12-23"]]),
    "living",
    "approved",
  );
  const data = saveUpstreamSchedule(
    saveUpstreamSchedule(emptyCashflow, salary),
    living,
  );
  next.cashflow = confirmSourceLink(
    next,
    scenario,
    opening,
    data,
    [salary, living],
    "2026-12-21",
  );
  return next;
}
