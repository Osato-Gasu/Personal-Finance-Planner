import {
  confirmedTakeHomeOptions,
  resolveConfirmedIncomeTarget,
  resolveConfirmedTakeHomeContext,
} from "./fixtures/take-home-eligibility";
import { describe, expect, it } from "vitest";
import { createInitialState, type AppState } from "../src/domain/state";
import { calculatePayroll, type PayrollPlan } from "../src/domain/payroll";
import { selectOverview } from "../src/domain/overview";
import { bonusInsuranceInput } from "../src/domain/take-home-bonus-insurance";
import {
  resolveTakeHomeDisplay,
  takeHomeExample,
  type DisplayConfirmations,
  type TakeHomeDisplayResolution,
} from "../src/domain/take-home-display-estimate";
import {
  createCalculatedTakeHomePlan,
  type BonusPayment,
  type CalculatedTakeHomePlan,
  type ManualSocialInsurance,
} from "../src/domain/take-home-plan";

/*
 * TASK-188: the synced screen shows a first estimate, or a labelled example,
 * without touching the formal result, the household or the saved data.
 * Every value here is synthetic.
 */

const DATE = "2026-06-15";

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("missing value");
  return value;
}
const me = (state: AppState) => must(state.members[0]);
const planOf = (state: AppState) =>
  must(state.takeHomePlans[0]) as CalculatedTakeHomePlan;
const payOf = (state: AppState) => must(state.payrollPlans[0]);

function payroll(change: Partial<PayrollPlan> = {}): PayrollPlan {
  return {
    id: "pay",
    memberId: "member-self",
    targetYear: 2026,
    active: true,
    baseMonthlyYen: 300_000,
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
    commutingAllowanceMode: "none",
    nonTaxableCommutingAllowanceYenPerWorkday: 800,
    bonuses: [],
    ...change,
  };
}

const bonus = (
  id: string,
  paymentDate: string,
  grossYen = 400_000,
): BonusPayment => ({
  id,
  paymentDate,
  grossYen,
  socialInsuranceEligible: true,
  employmentInsuranceEligible: true,
});

function person(residence: string | null = "JP-27"): AppState {
  const state = createInitialState();
  const member = me(state);
  member.birthDate = "1990-05-10";
  if (residence) member.residencePrefecture = residence;
  return state;
}

function saved(
  state: AppState,
  change: (plan: CalculatedTakeHomePlan) => void = () => {},
): CalculatedTakeHomePlan {
  const plan = createCalculatedTakeHomePlan({
    id: "plan",
    memberId: "member-self",
    targetYear: 2026,
    birthDate: me(state).birthDate ?? null,
  });
  plan.inputMode = "monthly";
  change(plan);
  state.takeHomePlans.push(plan);
  return plan;
}

/** A saved preview: payroll bound, premiums to be typed in. */
function linkedManual(
  manual: Partial<ManualSocialInsurance> = {},
  source = payroll(),
  change: (plan: CalculatedTakeHomePlan) => void = () => {},
): AppState {
  const state = person();
  state.payrollPlans.push(source);
  saved(state, (plan) => {
    plan.socialInsurance.mode = "manual";
    plan.socialInsurance.standardRemunerationMode = "manual-total";
    Object.assign(plan.socialInsurance.manual, manual);
    change(plan);
  });
  state.takeHomeCompensationBindings.push({
    takeHomePlanId: "plan",
    payrollPlanId: source.id,
    active: true,
  });
  return state;
}

function show(state: AppState, confirmations?: DisplayConfirmations) {
  return resolveTakeHomeDisplay(
    state,
    resolveConfirmedTakeHomeContext(state, DATE),
    DATE,
    confirmations,
  );
}

function estimateOf(display: TakeHomeDisplayResolution) {
  if (display.kind !== "estimate")
    throw new Error(`expected an estimate, got ${display.kind}`);
  return display;
}

/** What the existing formula gives for the same plan set to automatic. */
function automaticFormal(state: AppState) {
  const copy = structuredClone(state);
  const plan = planOf(copy);
  plan.socialInsurance.mode = "kyokai-auto";
  plan.socialInsurance.standardRemunerationMode = "estimate-from-remuneration";
  const result = must(resolveConfirmedTakeHomeContext(copy, DATE).result);
  expect(result.status).toBe("complete");
  return result;
}

const amounts = (
  result: ReturnType<typeof automaticFormal>,
): (number | null)[] => [
  result.annualTakeHomeYen,
  result.averageMonthlyTakeHomeYen,
  result.residentTaxYen,
  result.healthInsuranceYen,
  result.careInsuranceYen,
  result.additionalInsuranceYen,
  result.pensionYen,
  result.employmentInsuranceYen,
];

const allEntered = {
  annualHealthInsuranceYen: 100_000,
  annualCareInsuranceYen: 0,
  annualAdditionalInsuranceYen: 1_000,
  annualPensionYen: 200_000,
  annualEmploymentInsuranceYen: 10_000,
};

describe("TASK-188 受入1: 開いた時点の概算", () => {
  it.each<[string, Partial<ManualSocialInsurance>]>([
    ["一部", { annualHealthInsuranceYen: 999_999 }],
    ["一部に明示0", { annualHealthInsuranceYen: 0, annualCareInsuranceYen: 0 }],
    ["1項目だけ空", { ...allEntered, annualPensionYen: null }],
  ])("手入力が%sなら、空欄だけを正式な概算で補う", (_label, manual) => {
    const state = linkedManual(manual);
    const before = structuredClone(state);
    const expected = automaticFormal(state);
    const completeManual = linkedManual({
      annualHealthInsuranceYen:
        manual.annualHealthInsuranceYen ?? expected.healthInsuranceYen,
      annualCareInsuranceYen:
        manual.annualCareInsuranceYen ?? expected.careInsuranceYen,
      annualAdditionalInsuranceYen:
        manual.annualAdditionalInsuranceYen ?? expected.additionalInsuranceYen,
      annualPensionYen: manual.annualPensionYen ?? expected.pensionYen,
      annualEmploymentInsuranceYen:
        manual.annualEmploymentInsuranceYen ?? expected.employmentInsuranceYen,
    });
    expect(show(state)).toEqual({ kind: "formal" });
    expect(
      amounts(must(resolveConfirmedTakeHomeContext(state, DATE).result)),
    ).toEqual(
      amounts(
        must(resolveConfirmedTakeHomeContext(completeManual, DATE).result),
      ),
    );
    expect(state).toStrictEqual(before);
  });

  it("全空は計算結果を補い、保存状態に書き込まない", () => {
    const state = linkedManual();
    const before = structuredClone(state);
    expect(show(state)).toEqual({ kind: "formal" });
    const result = must(resolveConfirmedTakeHomeContext(state, DATE).result);
    expect(amounts(result)).toEqual(amounts(automaticFormal(state)));
    expect(state).toEqual(before);
  });

  it("全入力（明示0を含む）は正式な手入力の結果。戻すと再び概算", () => {
    const state = linkedManual(allEntered);
    expect(show(state)).toEqual({ kind: "formal" });
    expect(resolveConfirmedTakeHomeContext(state, DATE).result).toMatchObject({
      status: "complete",
      healthInsuranceYen: 100_000,
      careInsuranceYen: 0,
      pensionYen: 200_000,
    });
    const plan = planOf(state);
    plan.socialInsurance.manual.annualPensionYen = null;
    expect(
      resolveConfirmedTakeHomeContext(state, DATE).result?.pensionYen,
    ).not.toBe(200_000);
  });

  it("県は保存済みが居住地より優先。どちらもなければ全国平均", () => {
    const state = linkedManual();
    const residence = resolveConfirmedTakeHomeContext(state, DATE);
    expect(residence.result?.socialInsuranceBasis.employerPrefecture).toBe(
      "JP-27",
    );
    expect(residence.provenance.employerPrefecture).toBe(
      "member-residence-estimate",
    );
    const plan = planOf(state);
    expect(plan.socialInsurance.employerPrefecture).toBeNull();
    plan.socialInsurance.employerPrefecture = "JP-01";
    const chosen = resolveConfirmedTakeHomeContext(state, DATE);
    expect(chosen.provenance.employerPrefecture).toBe("persisted");
    expect(chosen.result?.healthInsuranceYen).not.toBe(
      residence.result?.healthInsuranceYen,
    );
    plan.socialInsurance.employerPrefecture = null;
    delete me(state).residencePrefecture;
    const national = resolveConfirmedTakeHomeContext(state, DATE);
    expect(national.provenance.employerPrefecture).toBe("national-average");
    expect(national.result?.socialInsuranceBasis.employerPrefecture).toBeNull();
    expect(national.result?.healthInsuranceYen).toBe(178_500);
  });

  it.each([
    ["2026-02-15", 0, 178_500],
    ["2026-02-15", 400_000, 198_500],
    ["2026-03-15", 400_000, 198_300],
  ] as const)(
    "全国平均の賞与料率を支給日で選ぶ (%s, %s円)",
    (paymentDate, yen, expected) => {
      const state = person(null);
      const plan = saved(state, (plan) => {
        plan.compensation.monthlyTaxableSalaryYen = 300_000;
        plan.socialInsurance.mode = "manual";
        plan.socialInsurance.standardRemunerationMode = "manual-total";
      });
      if (yen > 0) {
        plan.compensation.bonuses = [
          { ...bonus("direct", paymentDate, yen), paymentDetails: "entered" },
        ];
        plan.bonusInsuranceConfirmation = {
          treatment: "ordinary",
          scope: bonusInsuranceInput(plan, me(state)).scope,
        };
      }
      const before = structuredClone(state);
      const result = resolveConfirmedTakeHomeContext(state, DATE);
      expect(result.result).toMatchObject({
        status: "complete",
        healthInsuranceYen: expected,
      });
      expect(
        resolveConfirmedIncomeTarget(state, "budget-income-self", DATE),
      ).toMatchObject({
        status: "selected",
        valueYen: result.result?.averageMonthlyTakeHomeYen,
      });
      expect(state).toEqual(before);
    },
  );

  it("保存済みの報酬月額を優先し、なければ給与の定例月額（賞与を混ぜない）", () => {
    const state = linkedManual(
      {},
      payroll({
        bonuses: [bonus("a", "2026-06-30"), bonus("b", "2026-12-10")],
      }),
    );
    const bySalary = must(resolveConfirmedTakeHomeContext(state, DATE).result);
    expect(
      bySalary.socialInsuranceBasis.healthStandardMonthlyRemunerationYen,
    ).toBe(300_000);
    const plan = planOf(state);
    plan.socialInsurance.monthlyRemunerationYen = 410_000;
    const byRecord = must(resolveConfirmedTakeHomeContext(state, DATE).result);
    expect(
      byRecord.socialInsuranceBasis.healthStandardMonthlyRemunerationYen,
    ).toBe(410_000);
  });

  it("住民税は同じ年度の手入力・確認済み0円を使い、他年度の額は持ち込まない", () => {
    const state = linkedManual();
    const plan = planOf(state);
    const estimated = resolveConfirmedTakeHomeContext(state, DATE).result
      ?.residentTaxYen;
    plan.residentTax = {
      ...plan.residentTax,
      mode: "manual-annual",
      assessmentYear: 2026,
      annualResidentTaxYen: 123_000,
    };
    expect(
      resolveConfirmedTakeHomeContext(state, DATE).result?.residentTaxYen,
    ).toBe(123_000);
    plan.residentTax.annualResidentTaxYen = null;
    plan.residentTax.zeroYenConfirmed = true;
    expect(
      resolveConfirmedTakeHomeContext(state, DATE).result?.residentTaxYen,
    ).toBe(0);
    plan.residentTax.assessmentYear = 2025;
    plan.residentTax.annualResidentTaxYen = 999_000;
    plan.residentTax.zeroYenConfirmed = false;
    expect(
      resolveConfirmedTakeHomeContext(state, DATE).result?.residentTaxYen,
    ).toBe(estimated);
  });

  function annual(change: (plan: CalculatedTakeHomePlan) => void) {
    const state = person("JP-13");
    saved(state, (plan) => {
      plan.inputMode = "annual";
      plan.compensation.annualTaxableSalaryYen = 4_400_000;
      plan.compensation.annualNonTaxableCommutingYen = 120_000;
      change(plan);
    });
    return state;
  }
  const entered: BonusPayment[] = [
    { ...bonus("a", "2026-06-30"), paymentDetails: "entered" },
    { ...bonus("b", "2026-12-10"), paymentDetails: "entered" },
  ];
  const confirmTreatment = (state: AppState) => {
    const first = show(state);
    if (first.kind !== "example" || !first.question)
      throw new Error(`expected a bonus question, got ${first.kind}`);
    return show(state, {
      treatment: { key: first.question.treatmentKey, value: "ordinary" },
    });
  };

  it("年額は賞与の明細が確かなときだけ、定例分÷12を参考にする", () => {
    const state = annual((plan) => {
      plan.compensation.bonuses = structuredClone(entered);
    });
    const display = estimateOf(show(state));
    expect(display.remunerationSource).toBe("annual-split");
    expect(display.plan.socialInsurance.monthlyRemunerationYen).toBe(310_000);
    expect(display.figures.annualTaxableSalaryYen).toBe(4_400_000);
    expect(planOf(state).socialInsurance.monthlyRemunerationYen).toBeNull();
  });

  it.each<[string, BonusPayment[]]>([
    ["賞与の明細がない", []],
    [
      "賞与の実支給が未確認",
      [{ ...bonus("a", "2026-06-30"), paymentDetails: "unverified" }],
    ],
  ])("年額で%sときは推計せず入力例", (_label, bonuses) => {
    const state = annual((plan) => {
      plan.compensation.bonuses = bonuses;
    });
    expect(show(state).kind).toBe("example");
    if (bonuses.length) expect(confirmTreatment(state).kind).toBe("example");
  });
});

describe("TASK-188 受入2: 入力例と、対象外・不整合の区別", () => {
  const example = must(takeHomeExample(2026));

  it("入力例は登録ルールで計算し、本人の値を使わない", () => {
    expect(example).toMatchObject({
      status: "complete",
      annualGrossYen: 2_880_000,
      careInsuranceYen: 0,
    });
    expect(example.socialInsuranceBasis.employerPrefecture).toBe("JP-13");
    for (const state of [createInitialState(), person("JP-27")]) {
      const display = show(state);
      expect(display.kind).toBe("example");
      if (display.kind === "example")
        expect(display.figures).toStrictEqual(example);
    }
  });

  it("給与と適格条件がそろうと生年月日なしでも本人の概算に切り替わる", () => {
    const state = createInitialState();
    state.payrollPlans.push(payroll({ baseMonthlyYen: 0 }));
    expect(show(state).kind).toBe("unavailable");
    payOf(state).baseMonthlyYen = 300_000;
    expect(show(state).kind).toBe("formal");
    me(state).birthDate = "1990-05-10";
    expect(show(state).kind).toBe("formal");
    me(state).residencePrefecture = "JP-13";
    expect(show(state)).toEqual({ kind: "formal" });
  });

  it.each<[string, (state: AppState) => void]>([
    ["65歳以上", (s) => (me(s).birthDate = "1956-01-02")],
    ["給与が複数", (s) => s.payrollPlans.push(payroll({ id: "second" }))],
  ])("%sは入力例で置き換えない（保存前）", (_label, change) => {
    const state = person();
    state.payrollPlans.push(payroll());
    change(state);
    expect(show(state)).toEqual({ kind: "unavailable" });
  });

  it.each<[string, (plan: CalculatedTakeHomePlan) => void]>([
    [
      "保険者が未対応",
      (p) => (p.socialInsurance.mode = "unsupported-uncomputed"),
    ],
    [
      "雇用の前提外",
      (p) => (p.employment.oneEmployerFullYearConfirmed = false),
    ],
    ["計算プランが無効", (p) => (p.active = false)],
  ])("%sは本人の結果も入力例も出さない", (_label, change) => {
    const state = linkedManual({}, payroll(), change);
    if (planOf(state).socialInsurance.mode === "unsupported-uncomputed")
      planOf(state).socialInsurance.standardRemunerationMode =
        "unsupported-uncomputed";
    expect(show(state)).toEqual({ kind: "unavailable" });
  });

  it("非対応年と壊れた給与連携も置き換えない", () => {
    const state = linkedManual();
    expect(
      resolveTakeHomeDisplay(
        state,
        resolveConfirmedTakeHomeContext(state, "2027-01-05"),
        "2027-01-05",
      ),
    ).toEqual({ kind: "unavailable" });
    must(state.takeHomeCompensationBindings[0]).payrollPlanId = "gone";
    expect(show(state)).toEqual({ kind: "unavailable" });
  });

  it("給与連携の賞与1行は支給日を保存せず通常賞与1回として概算する", () => {
    const state = linkedManual(
      {},
      payroll({ bonuses: [bonus("a", "2026-05-20")] }),
    );
    const bytes = JSON.stringify(state);
    expect(show(state)).toEqual({ kind: "formal" });
    expect(
      resolveConfirmedTakeHomeContext(state, DATE).result
        ?.estimatedPayrollBonus,
    ).toEqual({
      grossYen: 400_000,
      month: 6,
    });
    expect(JSON.stringify(state)).toEqual(bytes);
  });
});

describe("TASK-188 受入2: 対象外では入力例の金額も出さない", () => {
  type Change = (plan: CalculatedTakeHomePlan) => void;
  const outside: [string, PayrollPlan, Change][] = [
    [
      "単一勤務先・通年でない",
      payroll(),
      (p) => (p.employment.oneEmployerFullYearConfirmed = false),
    ],
    [
      "給与所得のみでない",
      payroll(),
      (p) => (p.employment.salaryIncomeOnlyConfirmed = false),
    ],
    ["給与収入が上限超", payroll({ baseMonthlyYen: 2_000_000 }), () => {}],
  ];
  const missingIdeco: Change = (p) =>
    (p.deductions.idecoContributionMode = "linked");

  // Every premium entered used to reach the example before the scope check.
  it.each(outside)("年額5項目の全入力で%s", (_label, source, change) => {
    const state = linkedManual(allEntered, source, change);
    expect(resolveConfirmedTakeHomeContext(state, DATE).result?.status).toBe(
      "unsupported",
    );
    expect(show(state)).toEqual({ kind: "unavailable" });
  });

  it.each(outside)("年額が一部空欄で%s", (_label, source, change) => {
    const state = linkedManual({}, source, change);
    expect(show(state)).toEqual({ kind: "unavailable" });
  });

  // The formal result stops at the earlier shortage and says "incomplete".
  it.each(outside)(
    "全入力で先に別の不足があっても、%s",
    (_label, source, change) => {
      const state = linkedManual(allEntered, source, (p) => {
        change(p);
        missingIdeco(p);
      });
      expect(resolveConfirmedTakeHomeContext(state, DATE).result?.status).toBe(
        "incomplete",
      );
      expect(show(state)).toEqual({ kind: "unavailable" });
    },
  );

  it("全入力でも、対象内の不足は入力例のまま", () => {
    const state = linkedManual(allEntered, payroll(), missingIdeco);
    expect(resolveConfirmedTakeHomeContext(state, DATE).result?.status).toBe(
      "incomplete",
    );
    expect(show(state).kind).toBe("example");
  });

  it.each([
    ["給与がなく65歳以上", "1956-01-02", "unavailable"],
    ["給与がなく64歳以下", "1970-01-02", "example"],
  ] as const)("保存プランがなく%s", (_label, birthDate, kind) => {
    const state = person();
    me(state).birthDate = birthDate;
    expect(show(state).kind).toBe(kind);
  });
});

describe("TASK-188 受入3: 給与の任意欄と総支給・概算", () => {
  const fuel = {
    averageWorkdaysPerMonthTenths: 200,
    roundTripDistanceKmTenths: null,
    fuelEfficiencyKmPerLiterTenths: null,
    gasolinePriceYenPerLiter: null,
  };

  it.each<[string, Partial<PayrollPlan>, number]>([
    ["車OFF・燃料欄がすべて空", {}, 300_000],
    [
      "車ON・距離と単価と燃費が空",
      { commutingAllowanceMode: "car-daily", commutingFuelEstimate: fuel },
      316_000,
    ],
    [
      "車ON・日額0・単価0",
      {
        commutingAllowanceMode: "car-daily",
        nonTaxableCommutingAllowanceYenPerWorkday: 0,
        commutingFuelEstimate: { ...fuel, gasolinePriceYenPerLiter: 0 },
      },
      300_000,
    ],
    [
      "旧月額",
      {
        commutingAllowanceMode: "legacy-monthly",
        monthlyNonTaxableCommutingYen: 5_000,
      },
      305_000,
    ],
  ])("%sでも総支給と概算が出る", (_label, change, gross) => {
    const state = linkedManual({}, payroll(change));
    expect(calculatePayroll(payOf(state)).monthlyGrossYen).toBe(gross);
    expect(
      resolveConfirmedTakeHomeContext(state, DATE).result?.annualGrossYen,
    ).toBe(gross * 12);
  });

  it.each<[string, Partial<PayrollPlan>]>([
    ["車ONで出勤日数が未設定", { commutingAllowanceMode: "car-daily" }],
    [
      "燃費0",
      {
        commutingFuelEstimate: { ...fuel, fuelEfficiencyKmPerLiterTenths: 0 },
      },
    ],
  ])("%sは既存どおり無効で、通勤額を0円や確定額にしない", (_label, change) => {
    expect(() => calculatePayroll(payroll(change))).toThrow();
  });
});

describe("TASK-188 受入5: 前年の標準賞与累計は明示の確認だけを根拠にする", () => {
  const source = () =>
    payroll({
      bonuses: [bonus("a", "2026-02-25"), bonus("b", "2026-07-10")],
    });

  const priorKey = (state: AppState) => {
    const plan = planOf(state);
    return JSON.stringify([
      plan.id,
      bonusInsuranceInput(plan, me(state), payOf(state)).scope,
    ]);
  };

  it("保存値0円や正額は根拠にならない", () => {
    for (const saved of [0, 1_000_000]) {
      const state = linkedManual({}, source(), (plan) => {
        plan.socialInsurance.healthBonusPriorFiscalYearCumulativeYen = saved;
      });
      expect(show(state).kind).toBe("unavailable");
      const result = resolveConfirmedTakeHomeContext(state, DATE).result;
      expect(result?.status).toBe("incomplete");
      expect(result?.warnings[0]).toContain("前年4〜12月");
    }
  });

  it("0円の確認と正額の確認は、それぞれ本人の概算になる", () => {
    const state = linkedManual({}, source());
    const result = (yen: number) =>
      must(
        resolveConfirmedTakeHomeContext(state, DATE, {
          confirmedPriorHealthBonus: { key: priorKey(state), yen },
        }).result,
      );
    const zero = result(0);
    const capped = result(5_700_000);
    expect(zero.status).toBe("complete");
    expect(capped.status).toBe("complete");
    expect(capped.healthInsuranceYen).toBeLessThan(
      must(zero.healthInsuranceYen),
    );
    expect(
      planOf(state).socialInsurance.healthBonusPriorFiscalYearCumulativeYen,
    ).toBe(0);
  });

  it("賞与の条件が変わった確認は流用しない", () => {
    const state = linkedManual({}, source());
    const prior = { key: priorKey(state), yen: 0 };
    must(payOf(state).bonuses[0]).grossYen = 500_000;
    const result = resolveConfirmedTakeHomeContext(state, DATE, {
      confirmedPriorHealthBonus: prior,
    }).result;
    expect(result?.status).toBe("incomplete");
    expect(result?.warnings[0]).toContain("前年4〜12月");
  });
});

describe("TASK-188 / TASK-215: 正式な計算コンテキストと家計", () => {
  function linkedToHousehold(explicit: boolean): AppState {
    const state = linkedManual({ annualHealthInsuranceYen: 0 });
    if (explicit) {
      state.budgetIncomePolicies = [];
      state.links.push({
        id: "link",
        targetId: "budget-income-self",
        sourceType: "take-home-result",
        sourceId: "plan",
        field: "averageMonthlyTakeHomeYen",
        active: true,
      });
    }
    return state;
  }

  it.each([
    ["自動連携", false],
    ["明示リンク", true],
  ] as const)("%sは条件を確認した同じ概算を参照する", (_label, explicit) => {
    const state = linkedToHousehold(explicit);
    const read = () => ({
      income: resolveConfirmedIncomeTarget(state, "budget-income-self", DATE),
      overview: selectOverview(
        state,
        DATE,
        confirmedTakeHomeOptions(state, DATE),
      ),
      result: resolveConfirmedTakeHomeContext(state, DATE).result,
    });
    const before = read();
    const bytes = JSON.stringify(state);
    expect(show(state)).toEqual({ kind: "formal" });
    expect(read()).toStrictEqual(before);
    expect(before.result?.status).toBe("complete");
    expect(before.income).toMatchObject({
      status: "selected",
      valueYen: before.result?.averageMonthlyTakeHomeYen,
    });
    expect(before.overview.household.takeHomeMonthlyYen).toBe(
      before.result?.averageMonthlyTakeHomeYen,
    );
    expect(JSON.stringify(state)).toBe(bytes);
  });

  it("リンクがない場合も、概算は家計の参照を作らない", () => {
    const state = linkedManual({ annualHealthInsuranceYen: 0 });
    state.budgetIncomePolicies = [];
    const read = () => ({
      income: resolveConfirmedIncomeTarget(state, "budget-income-self", DATE),
      overview: selectOverview(
        state,
        DATE,
        confirmedTakeHomeOptions(state, DATE),
      ),
    });
    const before = read();
    const bytes = JSON.stringify(state);
    expect(show(state)).toEqual({ kind: "formal" });
    expect(read()).toStrictEqual(before);
    expect(before.income.status).toBe("manual");
    expect(JSON.stringify(state)).toBe(bytes);
  });

  it("全入力なら、従来の厳密手入力で家計に届く", () => {
    const state = linkedToHousehold(false);
    const plan = planOf(state);
    Object.assign(plan.socialInsurance.manual, allEntered);
    const income = resolveConfirmedIncomeTarget(
      state,
      "budget-income-self",
      DATE,
    );
    expect(income.status).not.toBe("broken-link");
  });
});
