import { describe, expect, it } from "vitest";
import { household, readLiveBudget } from "../src/app/web/plan-display";
import { monthlyHomeAllocation } from "../src/app/web/home-view";
import { takeHomeDepositsBasis } from "../src/domain/cashflow-sources";
import { resolveIncomeTarget } from "../src/domain/linked-value";
import { selectOverview } from "../src/domain/overview";
import { adaptAnnualBonuses, calculatePayroll } from "../src/domain/payroll";
import { createInitialState, reduceState } from "../src/domain/state";
import { bonusInsuranceInputFromState } from "../src/domain/take-home-bonus-insurance";
import {
  calculatePlanWithResidentTaxEstimate,
  invalidateTakeHomeConfirmations,
  resolveCurrentTakeHomeContext,
  usablePlanBirthDate,
} from "../src/domain/take-home-current-context";
import {
  createCalculatedTakeHomePlan,
  scopeWithSinglePayment,
} from "../src/domain/take-home-plan";
import {
  budgetDisplayRemaining,
  initialTakeHome,
  modelRows,
  resolveProjectedBudgetIncome,
} from "../src/modules/initial-projection";
import { samplePayrollPlan } from "../src/modules/payroll/payroll-compact";
import { confirmedTakeHomeOptions } from "./fixtures/take-home-eligibility";

const date = "2026-06-21";
const target = "budget-income-self";

function required<T>(value: T | undefined | null): T {
  if (value === undefined || value === null)
    throw new Error("合成fixtureの値が見つかりません");
  return value;
}
const make = (
  options: { saved?: boolean; bonus?: number; birthDate?: string } = {},
) => {
  const state = createInitialState();
  const self = required(state.members[0]);
  if (options.birthDate) self.birthDate = options.birthDate;
  const payroll = samplePayrollPlan(self.id, 2026);
  payroll.origin = { baseMonthlyYen: "actual" };
  payroll.bonuses = adaptAnnualBonuses({
    bonuses: [],
    annualBonusYen: options.bonus ?? 499_999,
    referenceDate: "2026-01-15",
    createId: () => "annual-only",
    allowMultipleReplacement: false,
  });
  state.payrollPlans.push(payroll);
  const plan = createCalculatedTakeHomePlan({
    id: "take-home",
    memberId: self.id,
    targetYear: 2026,
  });
  if (options.saved !== false) {
    state.takeHomePlans.push(plan);
    state.takeHomeCompensationBindings.push({
      active: true,
      takeHomePlanId: plan.id,
      payrollPlanId: payroll.id,
    });
  }
  return { state, self, payroll, plan };
};

describe("TASK-215 給与と手取りの正式連携", () => {
  it.each([true, false])(
    "賞与年額は下流へ一度だけ届く（保存済みプラン %s）",
    (saved) => {
      const cases = [make({ saved }), make({ saved, bonus: 0 })];
      const results = cases.map(({ state, payroll, plan }, index) => {
        const options = confirmedTakeHomeOptions(state, date);
        const original = structuredClone(state);
        const resolved = resolveCurrentTakeHomeContext(state, date, options);
        const result = required(resolved.result);
        expect(result.status).toBe("complete");
        expect(result.annualGrossYen).toBe(
          calculatePayroll(payroll).annualGrossYen,
        );
        expect(result.averageMonthlyTakeHomeYen).toBe(
          Math.floor(required(result.annualTakeHomeYen) / 12),
        );
        expect(result.insurancePremiumOrigins?.care).toBe(
          "no-birth-date-care-excluded",
        );
        expect(result.careInsuranceYen).toBe(0);
        expect(result.estimatedPayrollBonus).toEqual(
          index === 0 ? { month: 6, grossYen: 499_999 } : undefined,
        );
        expect(result.socialInsuranceBasis.bonuses).toHaveLength(
          index === 0 ? 1 : 0,
        );
        if (index === 0)
          expect(result.socialInsuranceBasis.bonuses[0]).toMatchObject({
            healthStandardBonusYen: 499_000,
            pensionStandardBonusYen: 499_000,
          });
        const sourceId = saved ? plan.id : payroll.id;
        const budget = resolveProjectedBudgetIncome(state, options)(
          state,
          target,
          date,
        );
        expect(budget).toEqual({
          status: "selected",
          sourceId,
          valueYen: result.averageMonthlyTakeHomeYen,
        });
        const savings = household(state, date, options).incomeYen;
        const home = monthlyHomeAllocation(state, date, options).budget
          .incomeYen;
        expect(savings).toBe(result.averageMonthlyTakeHomeYen);
        expect(home).toBe(result.averageMonthlyTakeHomeYen);
        expect(
          selectOverview(state, date, options).household.takeHomeMonthlyYen,
        ).toBe(home);
        expect(state).toStrictEqual(original);
        expect(state.cashflow?.schedules ?? []).toEqual([]);
        if (saved && index === 0)
          expect(() =>
            takeHomeDepositsBasis(state, payroll.memberId, plan.id),
          ).toThrow();
        return {
          result,
          budget: budget.status === "selected" ? budget.valueYen : null,
          savings,
          home,
        };
      });
      const withBonus = required(results[0]);
      const without = required(results[1]);
      expect(
        required(withBonus.result.annualGrossYen) -
          required(without.result.annualGrossYen),
      ).toBe(499_999);
      expect(
        required(withBonus.result.employmentInsuranceYen) -
          required(without.result.employmentInsuranceYen),
      ).toBe(2_500);
      const difference =
        required(withBonus.result.averageMonthlyTakeHomeYen) -
        required(without.result.averageMonthlyTakeHomeYen);
      expect(difference).toBeGreaterThan(0);
      for (const key of ["budget", "savings", "home"] as const)
        expect(required(withBonus[key]) - required(without[key])).toBe(
          difference,
        );
    },
  );

  it("勤務先の変更で確認が失効しても同額を概算し、対象外の年に初期例示を渡さない", () => {
    const { state, payroll } = make({ saved: false });
    const options = confirmedTakeHomeOptions(state, date);
    expect(
      resolveIncomeTarget(state, target, date, initialTakeHome, options).status,
    ).toBe("selected");
    const gross = payroll.baseMonthlyYen;
    payroll.baseMonthlyYen += 1000;
    invalidateTakeHomeConfirmations(state, date, options);
    payroll.baseMonthlyYen = gross;
    expect(options.eligibility).toBeUndefined();
    const linked = resolveIncomeTarget(
      state,
      target,
      date,
      initialTakeHome,
      options,
    );
    expect(linked).toMatchObject({ status: "selected", sourceId: payroll.id });
    if (linked.status !== "selected") throw new Error(linked.status);
    expect(household(state, date, options).incomeYen).toBe(linked.valueYen);
    expect(monthlyHomeAllocation(state, date, options).budget.incomeYen).toBe(
      linked.valueYen,
    );
    expect(household(state, "2027-01-01", options).incomeYen).toBeNull();
    expect(initialTakeHome(state, date)).toBeNull();
    expect(initialTakeHome(createInitialState(), date)?.status).toBe(
      "complete",
    );
  });

  it("雇用条件と加入条件を独立に確認し、手動収入と本人以外を保持する", () => {
    const { state, self, plan } = make({ birthDate: "1990-02-08" });
    const options = confirmedTakeHomeOptions(state, date);
    const missingCoverage = {
      ...options,
      eligibility: { ...required(options.eligibility), coveredByModel: false },
    };
    const confirmed = household(state, date, options);
    expect(confirmed.incomeYen).not.toBeNull();
    expect(household(state, date, missingCoverage)).toEqual(confirmed);
    expect(household(state, date)).toEqual(confirmed);
    const snapshot = structuredClone(state);
    const context = resolveCurrentTakeHomeContext(state, date);
    expect(context.eligibility).toMatchObject({
      oneEmployerFullYear: false,
      salaryIncomeOnly: false,
      coveredByModel: false,
    });
    if (context.status !== "persisted") throw new Error(context.status);
    expect(context.provenance.employment).toBe("assumed");
    const confirmedContext = resolveCurrentTakeHomeContext(
      state,
      date,
      options,
    );
    if (confirmedContext.status !== "persisted")
      throw new Error(confirmedContext.status);
    expect(confirmedContext.provenance.employment).toBe("confirmed");
    expect(state).toEqual(snapshot);
    const multipleEmployers = structuredClone(state);
    const otherPlan = required(multipleEmployers.takeHomePlans[0]);
    if (otherPlan.mode !== "calculated") throw new Error("fixture");
    otherPlan.employment.oneEmployerFullYearConfirmed = false;
    expect(
      resolveCurrentTakeHomeContext(
        multipleEmployers,
        date,
        confirmedTakeHomeOptions(multipleEmployers, date),
      ).result?.warnings[0],
    ).toContain("単一勤務先");
    expect(household(state, "2027-01-01", options).incomeYen).toBeNull();
    const manualState = reduceState(state, {
      type: "set-budget-income-policy",
      targetId: target,
      mode: "legacy",
    });
    const entered = reduceState(manualState, {
      type: "update-manual-income",
      targetId: target,
      amountYen: 34567,
    });
    expect(monthlyHomeAllocation(entered, date, options).budget.incomeYen).toBe(
      34567,
    );
    expect(entered.nisaPlans).toStrictEqual(state.nisaPlans);
    expect(entered.cashflow).toStrictEqual(state.cashflow);
    expect(entered.members.find(({ id }) => id === self.id)?.birthDate).toBe(
      self.birthDate,
    );
    expect(entered.takeHomePlans[0]).toStrictEqual(plan);
  });

  it("手入力の空欄だけを補完し、明示0・その他控除・保存方式を保つ", () => {
    const { state, plan } = make({ bonus: 0 });
    const automatic = required(
      resolveCurrentTakeHomeContext(
        state,
        date,
        confirmedTakeHomeOptions(state, date),
      ).result,
    );
    plan.socialInsurance.mode = "manual";
    plan.socialInsurance.standardRemunerationMode = "manual-total";
    Object.assign(plan.socialInsurance.manual, {
      annualCareInsuranceYen: 12000,
      annualHealthInsuranceYen: 0,
      annualOtherStatutoryDeductionYen: 999,
    });
    const original = structuredClone(plan.socialInsurance);
    const check = (input: typeof state) => {
      const result = required(
        resolveCurrentTakeHomeContext(
          input,
          date,
          confirmedTakeHomeOptions(input, date),
        ).result,
      );
      expect(result).toMatchObject({
        status: "complete",
        healthInsuranceYen: 0,
        careInsuranceYen: 12000,
        additionalInsuranceYen: automatic.additionalInsuranceYen,
        pensionYen: automatic.pensionYen,
        employmentInsuranceYen: automatic.employmentInsuranceYen,
        otherStatutoryDeductionYen: 999,
        insurancePremiumOrigins: {
          health: "manual",
          care: "manual",
          additional: "estimated",
          pension: "estimated",
          employment: "estimated",
        },
      });
    };
    check(state);
    const saved = reduceState(state, {
      type: "update-manual-income",
      targetId: target,
      amountYen: 42,
    });
    const loaded = JSON.parse(JSON.stringify(saved)) as typeof state;
    check(loaded);
    expect(loaded.takeHomePlans[0]).toMatchObject({
      socialInsurance: original,
    });
    expect(plan.socialInsurance).toStrictEqual(original);
    plan.socialInsurance.manual.annualCareInsuranceYen = 0;
    expect(
      resolveCurrentTakeHomeContext(
        state,
        date,
        confirmedTakeHomeOptions(state, date),
      ).result,
    ).toMatchObject({
      careInsuranceYen: 0,
      insurancePremiumOrigins: { care: "manual" },
    });
    plan.socialInsurance.manual.annualCareInsuranceYen = null;
    expect(
      resolveCurrentTakeHomeContext(
        state,
        date,
        confirmedTakeHomeOptions(state, date),
      ).result,
    ).toMatchObject({
      careInsuranceYen: 0,
      insurancePremiumOrigins: { care: "no-birth-date-care-excluded" },
    });
    plan.socialInsurance.manual.annualPensionYen = 0;
    plan.socialInsurance.manual.annualAdditionalInsuranceYen = 0;
    plan.socialInsurance.manual.annualEmploymentInsuranceYen = 0;
    plan.socialInsurance.manual.annualCareInsuranceYen = 0;
    expect(resolveCurrentTakeHomeContext(state, date).result?.status).toBe(
      "complete",
    );
  });

  it("確認済み1〜3月賞与の前年累計を仮の0円に置き換えない", () => {
    const { state, plan } = make({ birthDate: "1990-02-08" });
    const input = required(bonusInsuranceInputFromState(state, plan));
    plan.bonusInsuranceConfirmation = {
      treatment: "ordinary",
      scope: scopeWithSinglePayment(input.scope, {
        paymentConfirmed: true,
        yearConfirmed: true,
      }),
    };
    let options = confirmedTakeHomeOptions(state, date);
    expect(
      resolveCurrentTakeHomeContext(state, date, options).result?.warnings[0],
    ).toContain("前年4〜12月");
    expect(
      resolveIncomeTarget(state, target, date, initialTakeHome, options).status,
    ).toBe("broken-link");
    plan.bonusInsuranceConfirmation.scope = scopeWithSinglePayment(
      input.scope,
      { paymentConfirmed: true, yearConfirmed: true, priorTotalYen: 0 },
    );
    options = confirmedTakeHomeOptions(state, date);
    const result = resolveCurrentTakeHomeContext(state, date, options).result;
    expect(result?.status).toBe("complete");
    expect(result?.estimatedPayrollBonus).toBeUndefined();
    expect(result?.socialInsuranceBasis.bonuses[0]?.paymentDate).toBe(
      "2026-01-15",
    );
  });

  it.each(["included-in-monthly", "unknown-or-mixed"] as const)(
    "申告済み区分 %s を概算で上書きしない",
    (treatment) => {
      const { state, plan } = make();
      plan.bonusInsuranceConfirmation = {
        treatment,
        scope: required(bonusInsuranceInputFromState(state, plan)).scope,
      };
      const options = confirmedTakeHomeOptions(state, date);
      expect(
        monthlyHomeAllocation(state, date, options).budget.incomeYen,
      ).toBeNull();
      expect(
        resolveCurrentTakeHomeContext(state, date, options).result
          ?.estimatedPayrollBonus,
      ).toBeUndefined();
    },
  );

  it.each([
    ["1951-06-01", /75歳/u],
    ["1961-06-01", /65～74歳/u],
  ])("既知の年齢境界 %s を維持する", (birthDate, message) => {
    const { state } = make({ birthDate, bonus: 0 });
    const result = resolveCurrentTakeHomeContext(
      state,
      date,
      confirmedTakeHomeOptions(state, date),
    ).result;
    expect(result?.status).toBe("unsupported");
    expect(result?.warnings[0]).toMatch(message);
  });

  it("無効な賞与条件・給与上限・複数連携を概算対象にしない", () => {
    const ambiguous = make();
    ambiguous.state.payrollPlans.push({
      ...ambiguous.payroll,
      id: "duplicate",
    });
    const broken = resolveCurrentTakeHomeContext(ambiguous.state, date);
    expect(broken.status).toBe("blocked");
    if (!("message" in broken)) throw new Error(broken.status);
    expect(broken.message).toContain("一致しません");
    const invalid = make();
    required(invalid.payroll.bonuses[0]).paymentDate = "2027-01-15";
    expect(
      household(
        invalid.state,
        date,
        confirmedTakeHomeOptions(invalid.state, date),
      ).incomeReason,
    ).toContain("支給年");
    const duplicateMonth = make();
    required(duplicateMonth.payroll.bonuses[0]).paymentDate = "2026-06-15";
    duplicateMonth.payroll.bonuses.push({
      ...required(duplicateMonth.payroll.bonuses[0]),
      id: "second",
      paymentDate: "2026-06-30",
    });
    expect(
      household(
        duplicateMonth.state,
        date,
        confirmedTakeHomeOptions(duplicateMonth.state, date),
      ).incomeReason,
    ).toContain("同じ月");
    const large = make();
    large.payroll.baseMonthlyYen = 2_000_000;
    expect(
      household(large.state, date, confirmedTakeHomeOptions(large.state, date))
        .incomeReason,
    ).toContain("2000万円超");
    const excluded = make();
    required(excluded.payroll.bonuses[0]).socialInsuranceEligible = false;
    expect(
      household(
        excluded.state,
        date,
        confirmedTakeHomeOptions(excluded.state, date),
      ).incomeYen,
    ).toBeNull();
  });
});

describe("TASK-218 表示用の生年月日と家計の余り", () => {
  it.each([
    [null, null],
    ["2025-02-29", null],
    ["2026-06-22", null],
    ["2025-06-22", null],
    ["2025-06-21", "2025-06-21"],
    ["2009-07-01", "2009-07-01"],
    ["1986-06-21", "1986-06-21"],
  ])("JST基準日で生年月日 %s を判定する", (birth, expected) => {
    expect(usablePlanBirthDate(birth, date)).toBe(expected);
  });

  it.each(["2025-02-29", "2025-06-22", "2026-06-22"])(
    "不正な保存プランの日付 %s は一時計算で欠損扱いにする",
    (birth) => {
      const { state, plan } = make({ bonus: 0 });
      plan.birthDate = birth;
      const original = structuredClone(state);
      const resolved = resolveCurrentTakeHomeContext(state, date);
      expect(resolved.result?.insurancePremiumOrigins?.care).toBe(
        "no-birth-date-care-excluded",
      );
      expect(resolved.result?.careInsuranceYen).toBe(0);
      expect(state).toStrictEqual(original);
    },
  );

  it("有効なプロフィールを保存プランより優先する", () => {
    const { state, plan } = make({ bonus: 0, birthDate: "1980-01-01" });
    plan.birthDate = "2026-06-22";
    const resolved = resolveCurrentTakeHomeContext(state, date);
    expect(resolved.result?.careInsuranceYen).toBeGreaterThan(0);
    expect(plan.birthDate).toBe("2026-06-22");
  });

  it.each([null, 0, 180_000])(
    "簡易費用 %s と同じ余りを表示用モデルから読む",
    (expense) => {
      const state = createInitialState();
      state.budget.mode = "simple";
      const target = required(
        state.incomeTargets.find((item) => item.id === "budget-income-self"),
      );
      target.manualYen = 300_000;
      state.budgetIncomePolicies = [];
      if (expense !== null) {
        state.budget.simpleMonthlyExpenseYen = expense;
        state.budget.simpleMonthlyExpenseEdited = true;
      }
      const original = structuredClone(state);
      const { summary } = readLiveBudget(state, date);
      expect(summary.self.expenseYen).toBe(expense ?? 130_000);
      expect(budgetDisplayRemaining(summary)).toBe(
        300_000 - (expense ?? 130_000),
      );
      expect(state).toStrictEqual(original);
    },
  );
  it("詳細費目・相手の有効状態と負担割合を余りの表示に反映する", () => {
    const state = createInitialState();
    state.budget.mode = "detailed";
    state.budgetIncomePolicies = [];
    const sample = required(modelRows(state)[0]);
    state.budget.categories = [{ ...sample.category, id: "test-category" }];
    state.budget.items = [
      {
        ...sample.item,
        categoryId: "test-category",
        origin: "actual",
        amountYen: 185_000,
      },
    ];
    state.budget.burdenRatioBps = 6_000;
    state.budget.burdenRatioAdopted = true;
    const self = required(
      state.members.find((person) => person.role === "self"),
    );
    const partner = required(
      state.members.find((person) => person.role === "partner"),
    );
    required(
      state.incomeTargets.find((target) => target.memberId === self.id),
    ).manualYen = 300_000;
    required(
      state.incomeTargets.find((target) => target.memberId === partner.id),
    ).manualYen = 200_000;
    const selfOnly = readLiveBudget(state, date).summary;
    expect(selfOnly.householdExpenseYen).toBe(185_000);
    expect(budgetDisplayRemaining(selfOnly)).toBe(selfOnly.self.remainingYen);
    partner.active = true;
    const before = structuredClone(state);
    const { summary } = readLiveBudget(state, date);
    expect(summary.self.expenseYen).toBe(111_000);
    expect(summary.partner.expenseYen).toBe(74_000);
    expect(budgetDisplayRemaining(summary)).toBe(315_000);
    expect(state).toStrictEqual(before);
  });
});

describe("TASK-218 生年月日と正式支給の境界", () => {
  function direct(year: number, birthDate: string) {
    const { state, self, plan } = make({ bonus: 0 });
    state.takeHomeCompensationBindings = [];
    plan.targetYear = year;
    plan.birthDate = birthDate;
    plan.inputMode = "monthly";
    plan.compensation.monthlyTaxableSalaryYen = 320_000;
    plan.socialInsurance.employerPrefecture = "JP-13";
    return { state, self, plan };
  }

  it("当年の満0歳の保存日付を正式な支給内訳で使用する", () => {
    const { state, self, plan } = direct(2026, "2026-04-01");
    expect(takeHomeDepositsBasis(state, self.id, plan.id).annual).toBe(
      3_060_136,
    );
    expect(plan.birthDate).toBe("2026-04-01");
  });

  it("参照日なしの有効なDOBと介護保険料を維持する", () => {
    const { state, self, plan } = direct(2026, "1980-02-01");
    const context = calculatePlanWithResidentTaxEstimate(
      state,
      plan,
      self,
      null,
      2026,
      { checkCurrentPlanBirthDate: true },
    );
    expect(usablePlanBirthDate(plan.birthDate, null)).toBe("1980-02-01");
    expect(context.plan.birthDate).toBe("1980-02-01");
    expect(context.result.careInsuranceYen).toBe(31_008);
    expect(context.result.annualTakeHomeYen).toBe(3_033_828);
  });

  it("過去年の保存日付と既存の未対応判定を維持する", () => {
    const { state, self, plan } = direct(2025, "2025-04-01");
    const context = calculatePlanWithResidentTaxEstimate(
      state,
      plan,
      self,
      "2025-12-31",
      2025,
      { datedReceipt: true },
    );
    expect(context.plan.birthDate).toBe("2025-04-01");
    expect(context.result.status).toBe("missing-rule");
    expect(() => takeHomeDepositsBasis(state, self.id, plan.id)).toThrow(
      "手取り額を確定できません",
    );
  });
});
