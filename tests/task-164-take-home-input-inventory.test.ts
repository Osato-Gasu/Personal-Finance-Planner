import {
  resolveConfirmedIncomeTarget,
  resolveConfirmedTakeHomeContext,
} from "./fixtures/take-home-eligibility";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  getTakeHomeYearPreset,
  SUPPORTED_TAKE_HOME_YEARS,
  TAKE_HOME_YEAR_PRESETS,
  takeHomeYearPreset2026,
} from "../src/rules/jp/take-home/year-presets";
import {
  DEFAULT_TAKE_HOME_SUPPORTED_YEAR,
  isTakeHomeSupportedYear,
  TAKE_HOME_SUPPORTED_YEARS,
} from "../src/domain/take-home-support";
import { calculateTakeHome } from "../src/domain/take-home-calculator";
import {
  createTakeHomePreviewPersistenceAction,
  estimateCurrentYearResidentTaxYen,
} from "../src/domain/take-home-current-context";
import { createCalculatedTakeHomePlan } from "../src/domain/take-home-plan";
import { createInitialState, reduceState } from "../src/domain/state";
import type { PayrollPlan } from "../src/domain/payroll";

describe("TASK-164: 適用年度プリセット（料率・初期値の一括供給と未登録年ガード）", () => {
  it("2026年プリセットが年度内の料率切替ルールをすべて保持している", () => {
    const preset = getTakeHomeYearPreset(2026);
    expect(preset).toBe(takeHomeYearPreset2026);
    expect(TAKE_HOME_SUPPORTED_YEARS).toEqual(SUPPORTED_TAKE_HOME_YEARS);
    expect(DEFAULT_TAKE_HOME_SUPPORTED_YEAR).toBe(2026);
    expect(TAKE_HOME_YEAR_PRESETS[2026]).toBe(takeHomeYearPreset2026);

    // 協会けんぽ健康保険・介護保険: 1-2月と3-12月
    expect(
      preset?.socialInsurance.healthRules.map((r) => r.metadata.effectiveFrom),
    ).toEqual(["2026-01-01", "2026-03-01"]);
    expect(
      preset?.socialInsurance.careRules.map((r) => r.metadata.effectiveFrom),
    ).toEqual(["2026-01-01", "2026-03-01"]);
    // 子ども・子育て支援金・雇用保険: 1-3月と4-12月
    expect(
      preset?.socialInsurance.additionalRules.map(
        (r) => r.metadata.effectiveFrom,
      ),
    ).toEqual(["2026-01-01", "2026-04-01"]);
    expect(
      preset?.socialInsurance.employmentRules.map(
        (r) => r.metadata.effectiveFrom,
      ),
    ).toEqual(["2026-01-01", "2026-04-01"]);

    // 初期値一括供給の検証
    expect(preset?.defaults.planCreation.residentTax.assessmentYearOffset).toBe(
      1,
    );
    expect(
      preset?.defaults.payrollPreview.residentTaxAssessmentYearOffset,
    ).toBe(0);
    expect(preset?.defaults.bonusDraft.defaultPaymentDate).toBe("2026-06-30");
    expect(preset?.defaults.bonusDraft.paymentDetails).toBe("unverified");
  });

  it("未登録年（2025年・2027年・不正値）で2026年プリセットを流用しない", () => {
    for (const year of [2025, 2027, 2030, 0, Number.NaN]) {
      expect(getTakeHomeYearPreset(year)).toBeNull();
      expect(isTakeHomeSupportedYear(year)).toBe(false);
    }

    expect(() =>
      estimateCurrentYearResidentTaxYen({
        annualTaxableSalaryYen: 5_000_000,
        annualSocialInsuranceYen: 700_000,
        annualIdecoContributionYen: 0,
        targetYear: 2027,
      }),
    ).toThrow(/2027/);

    const state = createInitialState();
    const member = state.members.find((m) => m.role === "self" && m.active);
    if (!member) throw new Error("self member missing");
    member.birthDate = "1990-05-10";

    const unsupportedPlan = createCalculatedTakeHomePlan({
      id: "plan-2027",
      memberId: member.id,
      targetYear: 2027,
      birthDate: member.birthDate ?? null,
    });
    // 未登録年は2026年プリセットの初期値（kyokai-auto / 確認済みtrue）を流用しない
    expect(unsupportedPlan.socialInsurance.mode).toBe("unsupported-uncomputed");
    expect(unsupportedPlan.employment.oneEmployerFullYearConfirmed).toBe(false);
    expect(unsupportedPlan.employment.salaryIncomeOnlyConfirmed).toBe(false);

    const result = calculateTakeHome(unsupportedPlan, member);
    expect(result.status).toBe("missing-rule");
    expect(result.annualTakeHomeYen).toBeNull();

    const context = resolveConfirmedTakeHomeContext(state, "2027-06-01");
    expect(context.status).toBe("unsupported-year");
    expect(context.result).toBeNull();
  });
});

describe("TASK-164: A2/A3 計算・住民税4区分・M1・M3境界の保全", () => {
  function setupSelfState() {
    const state = createInitialState();
    const member = state.members.find((m) => m.role === "self" && m.active);
    if (!member) throw new Error("self member missing");
    member.birthDate = "1990-05-10";
    member.residencePrefecture = "JP-13";
    return { state, member };
  }

  it("M1: 直入力・月額方式・その他課税0でも保存済み12か月雇用保険配列が優先適用され、その他法定控除も自動方式で効く", () => {
    const { state, member } = setupSelfState();
    const plan = createCalculatedTakeHomePlan({
      id: "direct-monthly-2026",
      memberId: member.id,
      targetYear: 2026,
      birthDate: member.birthDate ?? null,
      residencePrefecture: "JP-13",
    });
    plan.inputMode = "monthly";
    plan.compensation.monthlyTaxableSalaryYen = 300_000;
    plan.compensation.monthlyNonTaxableCommutingYen = 10_000;
    plan.compensation.annualOtherTaxableSalaryYen = 0;
    plan.socialInsurance.employerPrefecture = "JP-13";
    plan.residentTax.mode = "manual-annual";
    plan.residentTax.assessmentYear = 2026;
    plan.residentTax.annualResidentTaxYen = 120_000;

    const baseline = calculateTakeHome(plan, member);
    expect(baseline.status).toBe("complete");

    const withOverride = structuredClone(plan);
    withOverride.compensation.monthlyEmploymentInsuranceWagesYen = Array.from(
      { length: 12 },
      () => 400_000,
    );
    const overrideResult = calculateTakeHome(withOverride, member);
    expect(overrideResult.status).toBe("complete");
    expect(overrideResult.employmentInsuranceYen).toBeGreaterThan(
      baseline.employmentInsuranceYen ?? 0,
    );

    const withOtherStatutory = structuredClone(plan);
    withOtherStatutory.socialInsurance.manual.annualOtherStatutoryDeductionYen = 24_000;
    const otherStatutoryResult = calculateTakeHome(withOtherStatutory, member);
    expect(otherStatutoryResult.status).toBe("complete");
    expect(otherStatutoryResult.otherStatutoryDeductionYen).toBe(24_000);
    expect(otherStatutoryResult.annualTakeHomeYen).not.toBe(
      baseline.annualTakeHomeYen,
    );

    state.takeHomePlans.push(withOverride);
    const context = resolveConfirmedTakeHomeContext(state, "2026-06-15");
    expect(context.status).toBe("persisted");
    expect(context.result?.employmentInsuranceYen).toBe(
      overrideResult.employmentInsuranceYen,
    );
  });

  it("O2: 住民税の4区分（同年度空欄未確認／同年度0円確認／同年度明示0円／別年度保存）を円単位で区別する", () => {
    const { state, member } = setupSelfState();
    const basePlan = createCalculatedTakeHomePlan({
      id: "rt-2026",
      memberId: member.id,
      targetYear: 2026,
      birthDate: member.birthDate ?? null,
      residencePrefecture: "JP-13",
    });
    basePlan.inputMode = "monthly";
    basePlan.compensation.monthlyTaxableSalaryYen = 350_000;
    basePlan.socialInsurance.employerPrefecture = "JP-13";

    // 1) 同年度・空欄＋0円確認なし → 当年概算を使用（0円にしない）
    const blankUnconfirmed = structuredClone(basePlan);
    blankUnconfirmed.residentTax = {
      mode: "manual-annual",
      assessmentYear: 2026,
      annualResidentTaxYen: null,
      zeroYenConfirmed: false,
      municipalityNote: "",
    };
    const s1 = structuredClone(state);
    s1.takeHomePlans.push(blankUnconfirmed);
    const c1 = resolveConfirmedTakeHomeContext(s1, "2026-06-15");
    expect(c1.status).toBe("persisted");
    expect(c1.provenance.residentTax).toBe("current-year-estimate");
    expect(c1.result?.residentTaxYen ?? 0).toBeGreaterThan(0);

    // 2) 同年度・空欄＋0円確認オン → 0円確定
    const blankZeroConfirmed = structuredClone(basePlan);
    blankZeroConfirmed.residentTax = {
      mode: "manual-annual",
      assessmentYear: 2026,
      annualResidentTaxYen: null,
      zeroYenConfirmed: true,
      municipalityNote: "",
    };
    const s2 = structuredClone(state);
    s2.takeHomePlans.push(blankZeroConfirmed);
    const c2 = resolveConfirmedTakeHomeContext(s2, "2026-06-15");
    expect(c2.status).toBe("persisted");
    expect(c2.provenance.residentTax).toBe("current-year-manual");
    expect(c2.result?.residentTaxYen).toBe(0);

    // 3) 同年度・明示0円（確認オフでも） → 0円確定
    const explicitZero = structuredClone(basePlan);
    explicitZero.residentTax = {
      mode: "manual-annual",
      assessmentYear: 2026,
      annualResidentTaxYen: 0,
      zeroYenConfirmed: false,
      municipalityNote: "",
    };
    const s3 = structuredClone(state);
    s3.takeHomePlans.push(explicitZero);
    const c3 = resolveConfirmedTakeHomeContext(s3, "2026-06-15");
    expect(c3.status).toBe("persisted");
    expect(c3.provenance.residentTax).toBe("current-year-manual");
    expect(c3.result?.residentTaxYen).toBe(0);

    // 4) 別年度保存額 → 当年未使用で当年概算
    const staleYear = structuredClone(basePlan);
    staleYear.residentTax = {
      mode: "manual-annual",
      assessmentYear: 2025,
      annualResidentTaxYen: 150_000,
      zeroYenConfirmed: false,
      municipalityNote: "",
    };
    const s4 = structuredClone(state);
    s4.takeHomePlans.push(staleYear);
    const c4 = resolveConfirmedTakeHomeContext(s4, "2026-06-15");
    expect(c4.status).toBe("persisted");
    expect(c4.provenance.residentTax).toBe("stale-manual-estimate");
    expect(c4.result?.residentTaxYen).toBe(c1.result?.residentTaxYen);
  });

  it("M3: 永続化済み手取りプランがなくても、賞与0円の計算済みプレビューは家計の正式な自動収入に採用される（TASK-210裁定1）", () => {
    const { state, member } = setupSelfState();
    const payroll: PayrollPlan = {
      id: "payroll-self-2026",
      memberId: member.id,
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
      nonTaxableCommutingAllowanceYenPerWorkday: 0,
      bonuses: [],
    };
    state.payrollPlans.push(payroll);

    const context = resolveConfirmedTakeHomeContext(state, "2026-06-15");
    expect(context.status).toBe("transient-preview");
    expect(context.result?.status).toBe("complete");

    const incomeTarget = state.incomeTargets.find(
      (target) => target.memberId === member.id,
    );
    if (!incomeTarget) throw new Error("income target missing");
    state.budgetIncomePolicies = [
      { targetId: incomeTarget.id, mode: "auto-take-home" },
    ];
    const resolvedBudgetIncome = resolveConfirmedIncomeTarget(
      state,
      incomeTarget.id,
      "2026-06-15",
    );
    // TASK-210裁定1: 概算初期値は初回表示から正式な計算値として扱い、
    // 賞与0円・保存操作なしでも家計の自動収入として即採用する。
    expect(resolvedBudgetIncome.status).toBe("selected");
    if (resolvedBudgetIncome.status === "selected")
      expect(resolvedBudgetIncome.valueYen).toBe(
        context.result?.status === "complete"
          ? context.result.averageMonthlyTakeHomeYen
          : null,
      );
  });

  it("前年4〜12月の賞与累計は、未確認なら未計算、確認額は計算・賞与確認・保存で同じ値になる", () => {
    const { state, member } = setupSelfState();
    const bonus = (id: string, paymentDate: string) => ({
      id,
      paymentDate,
      grossYen: 1_000_000,
      socialInsuranceEligible: true,
      employmentInsuranceEligible: true,
    });
    state.payrollPlans.push({
      id: "payroll-jan-bonus",
      memberId: member.id,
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
      nonTaxableCommutingAllowanceYenPerWorkday: 0,
      bonuses: [bonus("jan", "2026-01-20"), bonus("jun", "2026-06-20")],
    });
    const resolve = (prior?: number | null) => {
      const options = {
        transientEmployerPrefecture: "JP-13" as const,
        ...(prior === undefined ? {} : { transientPriorHealthBonusYen: prior }),
      };
      const asked = resolveConfirmedTakeHomeContext(
        state,
        "2026-06-15",
        options,
      );
      if (asked.status !== "transient-preview") throw new Error(asked.status);
      const confirmed = resolveConfirmedTakeHomeContext(state, "2026-06-15", {
        ...options,
        transientBonusInsuranceConfirmation: {
          treatment: "ordinary",
          scope: asked.bonusInput.scope,
        },
      });
      if (confirmed.status !== "transient-preview")
        throw new Error(confirmed.status);
      return confirmed;
    };

    for (const unconfirmed of [resolve(), resolve(null)]) {
      expect(unconfirmed.priorHealthBonusUnconfirmed).toBe(true);
      expect(unconfirmed.result.status).toBe("incomplete");
      expect(unconfirmed.result.annualTakeHomeYen).toBeNull();
      expect(unconfirmed.result.healthInsuranceYen).toBeNull();
    }

    const none = resolve(0);
    const partial = resolve(5_330_000);
    const reached = resolve(5_730_000);
    for (const context of [none, partial, reached])
      expect(context.result.status).toBe("complete");
    // 健康保険の年度上限573万円、東京都の2026年1月料率9.91%を労使折半。
    // 1月分の対象額は、累計0円=100万円、533万円=残り40万円、573万円=0円。
    const health = (context: typeof none) =>
      context.result.healthInsuranceYen ?? Number.NaN;
    expect(health(none) - health(reached)).toBe(49_550);
    expect(health(partial) - health(reached)).toBe(19_820);

    const saved = reduceState(
      state,
      createTakeHomePreviewPersistenceAction({
        ...reached,
        plan: { ...reached.plan, id: "saved-plan" },
      }),
    );
    const plan = saved.takeHomePlans[0];
    if (plan?.mode !== "calculated") throw new Error("plan missing");
    expect(plan.socialInsurance.healthBonusPriorFiscalYearCumulativeYen).toBe(
      5_730_000,
    );
    expect(plan.bonusInsuranceConfirmation).toEqual(
      reached.plan.bonusInsuranceConfirmation,
    );
    const persisted = resolveConfirmedTakeHomeContext(saved, "2026-06-15");
    expect(persisted.status).toBe("persisted");
    expect(persisted.result?.annualTakeHomeYen).toBe(
      reached.result.annualTakeHomeYen,
    );
  });

  it("UIソースが3層構造・プリセット供給・未確認空欄・未同期バッジを備えている", () => {
    const viewSource = readFileSync(
      new URL("../src/modules/take-home/take-home-view.ts", import.meta.url),
      "utf8",
    );
    expect(viewSource).toContain(
      'inheritedLayer.dataset.takeHomeLayer = "inherited"',
    );
    expect(viewSource).toContain(
      'primaryLayer.dataset.takeHomeLayer = "primary"',
    );
    expect(viewSource).toContain('advanced.dataset.takeHomeLayer = "details"');
    expect(viewSource).toContain("getTakeHomeYearPreset");
    expect(viewSource).toContain("take-home-payroll-pending-badge");
    expect(viewSource).toContain("take-home-resident-tax-badge");
    expect(viewSource).toContain("hasSavedMonthlyEmploymentWages");
    expect(viewSource).not.toContain('paymentDate: "2026-06-30"');
    expect(viewSource).not.toContain(
      "plan.residentTax.annualResidentTaxYen ?? 0",
    );
  });
});
