import { resolveConfirmedTakeHomeContext } from "./fixtures/take-home-eligibility";
import {
  readConfirmationScope,
  scopeWithSinglePayment,
} from "../src/domain/take-home-plan";
import { describe, expect, it } from "vitest";
import { createInitialState, type AppState } from "../src/domain/state";
import type { PayrollPlan } from "../src/domain/payroll";
import { bonusInsuranceInputFromState } from "../src/domain/take-home-bonus-insurance";
import { createIdecoPlan, type IdecoPlan } from "../src/domain/ideco";
import {
  createCalculatedTakeHomePlan,
  type CalculatedTakeHomePlan,
} from "../src/domain/take-home-plan";
import { takeHomeHelp } from "../src/modules/take-home/take-home-help";
import { takeHomeGuidance } from "../src/modules/take-home/take-home-guidance";
import {
  takeHomeAssumptionLabel,
  takeHomeBirthDateNote,
  takeHomeFormula,
  takeHomeSettingCounts,
} from "../src/modules/take-home/take-home-summary";

const today = "2026-06-15";

function payroll(memberId: string, id = "pay"): PayrollPlan {
  return {
    id,
    memberId,
    targetYear: 2026,
    active: true,
    baseMonthlyYen: 300_000,
    taxableAllowanceMonthlyYen: 0,
    averageMonthlyOvertimeMinutes: 0,
    scheduledMonthlyMinutes: 9_600,
    overtimeRateBasisPoints: 12_500,
    monthlyNonTaxableCommutingYen: 10_000,
    commutingFuelEstimate: {
      averageWorkdaysPerMonthTenths: null,
      roundTripDistanceKmTenths: null,
      fuelEfficiencyKmPerLiterTenths: null,
      gasolinePriceYenPerLiter: null,
    },
    commutingAllowanceMode: "legacy-monthly",
    nonTaxableCommutingAllowanceYenPerWorkday: 0,
    bonuses: [],
  };
}

function bonus(id: string, paymentDate: string) {
  return {
    id,
    paymentDate,
    grossYen: 500_000,
    socialInsuranceEligible: true,
    employmentInsuranceEligible: true,
  };
}

function setup(
  options: {
    plan?: false | ((plan: CalculatedTakeHomePlan) => void);
    state?: (state: AppState) => void;
  } = {},
) {
  const state = createInitialState();
  const member = state.members.find((item) => item.role === "self");
  if (!member) throw new Error("self member missing");
  member.birthDate = "1990-05-10";
  member.residencePrefecture = "JP-13";
  state.payrollPlans.push(payroll(member.id));
  let plan: CalculatedTakeHomePlan | null = null;
  if (options.plan !== false) {
    plan = createCalculatedTakeHomePlan({
      id: "plan",
      memberId: member.id,
      targetYear: 2026,
      birthDate: member.birthDate,
      residencePrefecture: "JP-13",
    });
    plan.inputMode = "monthly";
    plan.socialInsurance.monthlyRemunerationYen = 310_000;
    options.plan?.(plan);
    state.takeHomePlans.push(plan);
    state.takeHomeCompensationBindings.push({
      takeHomePlanId: plan.id,
      payrollPlanId: "pay",
      active: true,
    });
  }
  options.state?.(state);
  return { state, member, plan: plan as CalculatedTakeHomePlan };
}

function guide(state: AppState, date = today) {
  return takeHomeGuidance(
    state,
    resolveConfirmedTakeHomeContext(state, date),
    date,
  );
}
/** A usable plan unless changed; its owner is the self member. */
function linkIdeco(
  state: AppState,
  plan: CalculatedTakeHomePlan,
  change: Partial<IdecoPlan> = {},
) {
  state.investmentScenarios = [
    {
      id: "scenario",
      memberId: plan.memberId,
      kind: "standard",
      annualReturnBasisPoints: 0,
      annualFeeBasisPoints: 0,
      annualInflationBasisPoints: 0,
    },
  ];
  state.idecoPlans = [
    {
      ...createIdecoPlan({
        id: "ideco",
        memberId: plan.memberId,
        activeScenarioId: "scenario",
      }),
      participantCategory: "category2",
      participantCategoryConfirmed: true,
      employerPensionType: "none",
      matchingContributionActive: false,
      idecoPlusActive: false,
      annualUnitContributionActive: false,
      startMonth: "2026-08",
      monthlyContributionYen: 10_000,
      currentBalanceYen: 0,
      currentContributionTotalYen: 0,
      monthlyFeeYen: 0,
      projectionTarget: { type: "month", month: "2026-12" },
      ...change,
    },
  ];
  plan.deductions.idecoContributionMode = "linked";
  plan.deductions.linkedIdecoPlanId = "ideco";
}
function confirmBonus(
  state: AppState,
  plan: CalculatedTakeHomePlan,
  treatment: "ordinary" | "included-in-monthly" | "unknown-or-mixed",
) {
  const input = bonusInsuranceInputFromState(state, plan);
  if (!input) throw new Error("bonus input missing");
  plan.bonusInsuranceConfirmation = { scope: input.scope, treatment };
}
const keys = (state: AppState, date = today) =>
  guide(state, date)?.targets.map((target) => target.key) ?? null;

describe("TASK-173 詳細の設定件数", () => {
  const count = (change?: (plan: CalculatedTakeHomePlan) => void) => {
    const { state, plan } = setup({ plan: (item) => change?.(item) });
    const counts = takeHomeSettingCounts(state, plan);
    // 表示・再読込だけでは変わらない。
    expect(
      takeHomeSettingCounts(
        JSON.parse(JSON.stringify(state)) as AppState,
        structuredClone(plan),
      ),
    ).toEqual(counts);
    return counts;
  };
  const resident = (
    plan: CalculatedTakeHomePlan,
    assessmentYear: number,
    annualResidentTaxYen: number | null,
    zeroYenConfirmed = false,
  ) => {
    plan.residentTax = {
      ...plan.residentTax,
      mode: "manual-annual",
      assessmentYear,
      annualResidentTaxYen,
      zeroYenConfirmed,
    };
  };

  it("設計で固定したモック期待 0・1・1・0・1・3 になる", () => {
    expect(count().total).toBe(0);
    expect(
      count((plan) => {
        resident(plan, 2026, 0);
      }).total,
    ).toBe(1);
    expect(
      count((plan) => {
        resident(plan, 2026, null, true);
      }).total,
    ).toBe(1);
    expect(
      count((plan) => {
        resident(plan, 2025, 120_000);
      }).total,
    ).toBe(0);
    expect(
      count((plan) => {
        resident(plan, 2025, 120_000);
        plan.deductions.annualIdecoContributionYen = 276_000;
      }).total,
    ).toBe(1);
    const three = count((plan) => {
      plan.socialInsurance.employerPrefecture = "JP-14";
      plan.socialInsurance.monthlyRemunerationYen = 340_000;
      resident(plan, 2026, 0);
    });
    expect(three).toEqual({
      employment: 0,
      socialInsurance: 2,
      residentTax: 1,
      deductions: 0,
      total: 3,
    });
  });

  it("空欄未確認・非適用の保存値・旧雇保年額は数えない", () => {
    expect(
      count((plan) => {
        resident(plan, 2026, null);
      }).total,
    ).toBe(0);
    // 給与連携中は直接入力側の月別雇保を使わない。
    expect(
      count((plan) => {
        plan.compensation.monthlyEmploymentInsuranceWagesYen = Array.from(
          { length: 12 },
          () => 1,
        );
        Object.assign(plan.compensation, {
          employmentInsuranceWageOverrideYen: 100,
        });
      }).total,
    ).toBe(0);
    // 手入力方式では県・報酬月額・雇保区分は計算に使わない。
    expect(
      count((plan) => {
        plan.socialInsurance.mode = "manual";
        plan.socialInsurance.standardRemunerationMode = "manual-total";
        plan.socialInsurance.employerPrefecture = "JP-14";
        plan.socialInsurance.monthlyRemunerationYen = 340_000;
        plan.employment.employmentInsuranceCategory = "construction";
        plan.socialInsurance.manual.annualHealthInsuranceYen = 0;
        plan.socialInsurance.manual.annualPensionYen = 5;
      }),
    ).toMatchObject({ employment: 0, socialInsurance: 3 });
  });

  it("雇用・その他法定控除・所得控除・連携iDeCoは実効の時だけ数える", () => {
    expect(
      count((plan) => {
        plan.employment.employmentInsuranceCategory = "construction";
        plan.socialInsurance.manual.annualOtherStatutoryDeductionYen = 10;
        plan.deductions.annualOtherIncomeDeductionsYen = 20;
        plan.deductions.idecoContributionMode = "linked";
        plan.deductions.linkedIdecoPlanId = "missing";
      }),
    ).toEqual({
      employment: 1,
      socialInsurance: 1,
      residentTax: 0,
      deductions: 1,
      total: 3,
    });
    const { state, plan } = setup({
      plan: (item) => {
        item.compensation.monthlyEmploymentInsuranceWagesYen = Array.from(
          { length: 12 },
          () => 300_000,
        );
      },
      state: (item) => {
        item.takeHomeCompensationBindings = [];
      },
    });
    expect(takeHomeSettingCounts(state, plan).employment).toBe(1);
  });
});

describe("TASK-173 内訳の式", () => {
  it("合算後切捨ての所得税等とその他法定控除を使い、年間手取りに一致する", () => {
    let roundedCase = false;
    for (const other of [0, 24_000]) {
      const { state } = setup({
        plan: (plan) => {
          plan.socialInsurance.manual.annualOtherStatutoryDeductionYen = other;
        },
      });
      const result = resolveConfirmedTakeHomeContext(state, today).result;
      if (!result) throw new Error("result missing");
      const formula = takeHomeFormula(result);
      if (!formula) throw new Error("formula missing");
      expect(formula.incomeTaxYen).toBe(result.incomeTaxAfterIdecoYen);
      expect(formula.takeHomeYen).toBe(result.annualTakeHomeYen);
      expect(
        formula.grossYen -
          formula.socialYen -
          formula.incomeTaxYen -
          formula.residentTaxYen,
      ).toBe(formula.takeHomeYen);
      expect(formula.socialYen).toBeGreaterThan(other);
      roundedCase ||=
        (result.nationalIncomeTaxYen ?? 0) +
          (result.reconstructionIncomeTaxYen ?? 0) !==
        formula.incomeTaxYen;
      // 一致しない・未確定の時は式を出さない。
      expect(takeHomeFormula({ ...result, annualTakeHomeYen: 1 })).toBeNull();
      expect(takeHomeFormula({ ...result, residentTaxYen: null })).toBeNull();
    }
    expect(roundedCase).toBe(true);
  });

  it("移行済み手入力には式を作らない", () => {
    const { state, member } = setup({ plan: false });
    state.takeHomePlans.push({
      id: "old",
      memberId: member.id,
      targetYear: 2026,
      mode: "legacy-manual",
      manualAverageMonthlyTakeHomeYen: 250_000,
      active: true,
    });
    const context = resolveConfirmedTakeHomeContext(state, today);
    if (!context.result) throw new Error("result missing");
    expect(context.result.annualTakeHomeYen).toBe(3_000_000);
    expect(takeHomeFormula(context.result)).toBeNull();
    expect(takeHomeAssumptionLabel(state, context, null)).toBe(
      "2026年・移行済み手入力",
    );
    expect(guide(state)).toBeNull();
  });
});

describe("TASK-173 前提ボタンの表示", () => {
  const label = (
    change?: (plan: CalculatedTakeHomePlan) => void,
    status: "synced" | "pending" | "stale" | null = "synced",
  ) => {
    const { state } = setup({
      plan: (plan) => {
        plan.socialInsurance.employerPrefecture = "JP-13";
        change?.(plan);
      },
    });
    return takeHomeAssumptionLabel(
      state,
      resolveConfirmedTakeHomeContext(state, today),
      status,
    );
  };

  it("標準・手入力・前年度値未使用・暫定・未確認を取り違えない", () => {
    expect(label()).toBe("2026年・標準条件");
    expect(label(undefined, "pending")).toBe("2026年・給与は暫定");
    expect(label(undefined, "stale")).toBe("2026年・以前の給与");
    const manual =
      (year: number, yen: number | null, zero = false) =>
      (plan: CalculatedTakeHomePlan) => {
        plan.residentTax = {
          ...plan.residentTax,
          mode: "manual-annual",
          assessmentYear: year,
          annualResidentTaxYen: yen,
          zeroYenConfirmed: zero,
        };
      };
    expect(label(manual(2026, 100_000))).toBe("2026年・住民税手入力");
    expect(label(manual(2026, 0))).toBe("2026年・住民税0円（手入力）");
    expect(label(manual(2026, null, true))).toBe(
      "2026年・住民税0円（確認済み）",
    );
    expect(label(manual(2025, 100_000))).toBe(
      "2026年・2025年度の住民税は未使用",
    );
    expect(label(manual(2026, null))).toBe(
      "2026年・住民税は概算（手入力が空欄）",
    );
    expect(label(manual(2026, 0), "pending")).toBe(
      "2026年・給与は暫定 ほか1件",
    );
    expect(
      label((plan) => {
        plan.socialInsurance.employerPrefecture = null;
      }),
    ).toBe("2026年・勤務先の県は仮設定");
  });

  it("年不明・未計算を標準と表示しない", () => {
    const { state } = setup();
    expect(
      takeHomeAssumptionLabel(
        state,
        resolveConfirmedTakeHomeContext(state, ""),
        null,
      ),
    ).toBe("計算の前提");
    expect(
      takeHomeAssumptionLabel(
        state,
        resolveConfirmedTakeHomeContext(state, "2027-01-02"),
        null,
      ),
    ).toBe("2027年・ルール未対応");
    expect(
      label((plan) => {
        plan.socialInsurance.mode = "manual";
        plan.socialInsurance.standardRemunerationMode = "manual-total";
        plan.socialInsurance.manual.annualHealthInsuranceYen = 0;
      }),
    ).toBe("2026年・社会保険の空欄は概算");
  });
});

describe("TASK-173 ヘルプ", () => {
  const points = (topic: Parameters<typeof takeHomeHelp>[0], legacy = false) =>
    takeHomeHelp(topic, "2026年の概算です", null, legacy).points;
  const about = (topic: Parameters<typeof takeHomeHelp>[0], word: string) =>
    points(topic).filter((point) => point.includes(word));

  it("条件つきの扱いは、当てはまる条件と一緒に書く", () => {
    // 給与連携は月別の対象賃金を使わない（計算側は連携時に外す）。
    const { state, plan } = setup();
    const annual = () =>
      resolveConfirmedTakeHomeContext(state, today).result
        ?.employmentInsuranceYen;
    const before = annual();
    plan.compensation.monthlyEmploymentInsuranceWagesYen = Array.from(
      { length: 12 },
      () => 1,
    );
    expect(annual()).toBe(before);
    const wages = about("employment", "対象賃金");
    expect(wages[0]).toMatch(/給与連携中.*使いません/);
    expect(wages[1]).toMatch(/給与連携していない直接入力.*優先/);

    // 年額の直接入力では、報酬月額を空欄にすると計算できない。
    plan.compensation.monthlyEmploymentInsuranceWagesYen = Array.from(
      { length: 12 },
      () => 300_000,
    );
    plan.socialInsurance.monthlyRemunerationYen = null;
    expect(guide(state)).toBeNull();
    state.takeHomeCompensationBindings = [];
    plan.inputMode = "annual";
    plan.compensation.annualTaxableSalaryYen = 3_600_000;
    expect(keys(state)).toEqual(["remuneration"]);
    const blank = about("socialInsurance", "報酬月額が空欄");
    expect(blank).toHaveLength(1);
    expect(blank[0]).toMatch(
      /自動計算で「報酬月額から概算」.*給与連携中または月額の直接入力.*年額の直接入力では.*必要/,
    );
  });

  it("移行済み手入力では、税の概算の前提を出さない", () => {
    expect(points("all", true).join()).toMatch(/12倍/);
    expect(points("all", true).join()).not.toMatch(/扶養|12で割った/);
  });
});

describe("TASK-173 未計算の1行と移動先", () => {
  it("計算が成立していれば出さない", () => {
    expect(guide(setup().state)).toBeNull();
    expect(guide(setup({ plan: false }).state)).toBeNull();
  });

  it("補う欄がない状態には移動先を付けない", () => {
    const { state } = setup();
    expect(guide(state, "")).toEqual({
      reason: "対象年を確認できません",
      targets: [],
    });
    expect(guide(state, "2027-01-02")).toEqual({
      reason: "2027年の計算ルールに未対応です",
      targets: [],
    });
    const two = setup({ plan: false });
    two.state.payrollPlans.push(payroll(two.member.id, "pay2"));
    expect(guide(two.state)?.targets).toEqual([]);
    expect(guide(two.state)?.reason).toContain("複数");
  });

  it("本人の不在と重複を区別し、実在する画面へのリンクにする", () => {
    const none = setup().state;
    for (const member of none.members)
      if (member.role === "self") member.active = false;
    const twice = setup();
    twice.state.members.push({ ...twice.member, id: "second" });
    const [a, b] = [guide(none), guide(twice.state)];
    expect(a?.reason).not.toBe(b?.reason);
    expect(b?.reason).toContain("重複");
    expect(a?.targets[0]?.href).toBe("#/");
    expect(b?.targets[0]?.href).toBe("#/");
  });

  it("給与なしは給与計算、連携先違いは入力元、複数・無効・要修復は対象のある欄へ", () => {
    const none = setup({ plan: false });
    none.state.payrollPlans = [];
    expect(guide(none.state)?.targets).toMatchObject([
      { key: "payroll-edit", href: "#/payroll" },
    ]);

    const elsewhere = setup();
    elsewhere.state.payrollPlans = [payroll(elsewhere.member.id, "other")];
    expect(keys(elsewhere.state)).toEqual(["payroll-binding"]);

    const ambiguous = setup();
    ambiguous.state.payrollPlans.push(payroll(ambiguous.member.id, "pay2"));
    expect(keys(ambiguous.state)).toEqual([]);

    const twins = setup();
    twins.state.takeHomePlans.push({ ...twins.plan, id: "plan2" });
    expect(keys(twins.state)).toEqual(["existing-data"]);

    const off = setup({
      plan: (plan) => {
        plan.active = false;
      },
    });
    expect(keys(off.state)).toEqual(["toggle-plan"]);

    const broken = setup({
      plan: (plan) => {
        plan.socialInsurance.standardRemunerationMode = "manual-total";
      },
    });
    expect(keys(broken.state)).toEqual(["repair"]);
  });

  describe("TASK-190 給与プランがないときの年齢の対象外", () => {
    const withoutPayroll = (birthDate: string | undefined) => {
      const { state, member } = setup({ plan: false });
      state.payrollPlans = [];
      if (birthDate === undefined) delete member.birthDate;
      else member.birthDate = birthDate;
      return state;
    };
    const link = [
      { key: "payroll-edit", action: "給与計算へ", href: "#/payroll" },
    ];
    const age = "2026年に65歳以上となるため、自動概算の対象外です";
    const salary = "2026年の給与が未入力です";

    it.each([
      ["65歳以上", "1955-05-10"],
      ["65歳に達する日が年内の最終日", "1962-01-01"],
    ])("%sは年齢を先に示し、給与への導線を残す", (_label, birthDate) => {
      const state = withoutPayroll(birthDate);
      const before = structuredClone(state);
      expect(guide(state)).toMatchObject({
        reason: age,
        reasonFirst: true,
        targets: link,
      });
      // 閲覧日の満年齢では変わらない。
      expect(guide(state, "2026-01-01")?.reason).toBe(age);
      expect(state).toEqual(before);
    });

    it.each([
      ["65歳に達する日が翌年の初日", "1962-01-02"],
      ["64歳以下", "1970-01-02"],
      ["年齢不明", undefined],
    ])("%sは従来の給与不足のまま", (_label, birthDate) => {
      const result = guide(withoutPayroll(birthDate));
      expect(result).toMatchObject({ reason: salary, targets: link });
      expect(result).not.toHaveProperty("reasonFirst");
    });

    it("非対応年・プランの無効や不整合・正式な結果の扱いを上書きしない", () => {
      expect(guide(withoutPayroll("1955-05-10"), "2027-01-02")).toEqual({
        reason: "2027年の計算ルールに未対応です",
        targets: [],
      });
      const saved = (change: (plan: CalculatedTakeHomePlan) => void) => {
        const { state, member } = setup({ plan: change });
        member.birthDate = "1955-05-10";
        state.payrollPlans = [];
        return state;
      };
      const off = saved((plan) => {
        plan.active = false;
      });
      expect(guide(off)?.reason).toBe("計算プランが無効です");
      expect(guide(saved(() => {}))?.reason).toBe(
        "連携元の給与が見つかりません",
      );
      const legacy = withoutPayroll("1955-05-10");
      legacy.takeHomePlans.push({
        id: "old",
        memberId: legacy.members.find((item) => item.role === "self")?.id ?? "",
        targetYear: 2026,
        mode: "legacy-manual",
        manualAverageMonthlyTakeHomeYen: 250_000,
        active: true,
      });
      expect(guide(legacy)).toBeNull();
    });
  });

  it("本人・主要・詳細の不足は表示順に並ぶ", () => {
    const { state, member } = setup({ plan: false });
    delete member.birthDate;
    delete member.residencePrefecture;
    const source = state.payrollPlans[0];
    if (!source) throw new Error("payroll missing");
    source.bonuses = [bonus("a", "2026-01-20"), bonus("b", "2026-06-20")];
    expect(keys(state)).toEqual(["prior-bonus", "bonus-treatment"]);
    source.bonuses = [];
    source.baseMonthlyYen = 0;
    source.monthlyNonTaxableCommutingYen = 0;
    member.birthDate = "1990-05-10";
    member.residencePrefecture = "JP-13";
    expect(guide(state)?.targets).toMatchObject([
      { key: "payroll-edit", href: "#/payroll" },
    ]);
  });

  it("手入力社会保険の空欄を補い、明示0円は保持する", () => {
    const { state, plan } = setup({
      plan: (item) => {
        item.socialInsurance.mode = "manual";
        item.socialInsurance.standardRemunerationMode = "manual-total";
        item.socialInsurance.manual.annualHealthInsuranceYen = 0;
      },
    });
    expect(guide(state)).toBeNull();
    expect(
      resolveConfirmedTakeHomeContext(state, today).result?.healthInsuranceYen,
    ).toBe(0);
    plan.socialInsurance.mode = "unsupported-uncomputed";
    plan.socialInsurance.standardRemunerationMode = "unsupported-uncomputed";
    expect(keys(state)).toEqual(["insurance-mode"]);
  });

  it("前提外は対象外と明記し、入力で救済できるとは書かない", () => {
    const { state } = setup({
      plan: (plan) => {
        plan.employment.salaryIncomeOnlyConfirmed = false;
      },
    });
    const result = guide(state);
    expect(result?.targets[0]?.key).toBe("employment-salary-only");
    expect(result?.targets[0]?.reason).toContain("対象外");
  });

  it("直接入力の不足（雇保12か月・標準報酬・実支給の賞与）を区別する", () => {
    const { state, plan } = setup({
      state: (item) => {
        item.takeHomeCompensationBindings = [];
      },
    });
    plan.compensation.monthlyTaxableSalaryYen = 300_000;
    plan.compensation.monthlyEmploymentInsuranceWagesYen = Array.from(
      { length: 12 },
      (_, index) => (index === 2 ? null : 300_000),
    );
    expect(keys(state)).toEqual(["wage-3"]);
    plan.compensation.monthlyEmploymentInsuranceWagesYen = null;
    plan.socialInsurance.standardRemunerationMode =
      "exact-standard-remuneration";
    plan.socialInsurance.standardMonthlyRemunerationYen = 301_234;
    expect(keys(state)).toEqual(["remuneration"]);
    plan.socialInsurance.standardRemunerationMode =
      "estimate-from-remuneration";
    plan.compensation.bonuses = [bonus("only", "2026-06-30")];
    expect(keys(state)).toEqual(["bonus-details", "bonus-treatment"]);
  });

  it("年齢の対象外と連携iDeCo未選択", () => {
    const old = setup();
    old.member.birthDate = "1955-05-10";
    expect(guide(old.state)?.reason).toContain("年齢");
    expect(keys(old.state)).toEqual(["insurance-mode"]);
    // 他の未入力が重なっても、補っても計算できない理由を先に出す。
    old.state.takeHomeCompensationBindings = [];
    old.plan.inputMode = "annual";
    old.plan.compensation.annualTaxableSalaryYen = 3_600_000;
    old.plan.socialInsurance.monthlyRemunerationYen = null;
    expect(guide(old.state)?.reason).toContain("年齢");
    expect(keys(old.state)).toEqual(["insurance-mode"]);
    // 65歳に達する日（誕生日の前日）が年内に入るかどうかの境目。
    old.member.birthDate = "1962-01-01";
    expect(keys(old.state)).toEqual(["insurance-mode"]);
    old.member.birthDate = "1962-01-02";
    expect(keys(old.state)).toEqual(["wage-1", "remuneration"]);
    // 保存前の概算に切替欄はない。手入力で保存する既存操作が出る時だけ案内する。
    const preview = setup({ plan: false });
    preview.member.birthDate = "1955-05-10";
    expect(guide(preview.state)?.reason).toContain("年齢");
    expect(keys(preview.state)).toEqual([]);
    const source = preview.state.payrollPlans[0];
    if (!source) throw new Error("payroll missing");
    source.bonuses = [bonus("a", "2026-06-20")];
    expect(guide(preview.state)?.reason).toContain("年齢");
    expect(keys(preview.state)).toEqual(["persist"]);
    const linked = setup({
      plan: (plan) => {
        plan.deductions.idecoContributionMode = "linked";
      },
    });
    expect(keys(linked.state)).toEqual(["ideco-mode"]);
  });

  it("賞与の区分で対象外なら明細を求めず、明示0円の報酬月額は報酬月額へ", () => {
    const { state, plan } = setup({
      state: (item) => {
        item.takeHomeCompensationBindings = [];
      },
    });
    plan.compensation.monthlyTaxableSalaryYen = 300_000;
    plan.compensation.bonuses = [
      { ...bonus("only", "2026-06-30"), paymentDetails: "unverified" },
    ];
    for (const treatment of [
      "included-in-monthly",
      "unknown-or-mixed",
    ] as const) {
      confirmBonus(state, plan, treatment);
      expect(keys(state)).toEqual(["insurance-mode"]);
    }
    confirmBonus(state, plan, "ordinary");
    expect(keys(state)).toEqual(["bonus-details"]);

    plan.compensation.bonuses = [];
    delete plan.bonusInsuranceConfirmation;
    plan.compensation.monthlyTaxableSalaryYen = 0;
    plan.socialInsurance.monthlyRemunerationYen = 0;
    expect(guide(state)?.targets).toMatchObject([
      { key: "remuneration", reason: "報酬月額が0円です" },
    ]);
    plan.socialInsurance.monthlyRemunerationYen = null;
    expect(keys(state)).toEqual(["salary"]);
  });

  it("連携iDeCoが計算できない理由と、補える欄を示す", () => {
    const { state, member, plan } = setup({
      plan: (item) => {
        item.socialInsurance.mode = "manual";
        item.socialInsurance.standardRemunerationMode = "manual-total";
        for (const field of [
          "annualHealthInsuranceYen",
          "annualCareInsuranceYen",
          "annualAdditionalInsuranceYen",
          "annualPensionYen",
          "annualEmploymentInsuranceYen",
        ] as const)
          item.socialInsurance.manual[field] = 0;
      },
    });
    linkIdeco(state, plan);
    expect(guide(state)).toBeNull();
    linkIdeco(state, plan, {
      projectionTarget: { type: "receipt-age", age: 65 },
    });
    expect(guide(state)).toBeNull();
    delete member.birthDate;
    expect(keys(state)).toEqual(["birth"]);
    // 自動計算は保存済みプランの生年月日で足りるが、iDeCoはプロフィールだけを使う。
    plan.socialInsurance.mode = "kyokai-auto";
    plan.socialInsurance.standardRemunerationMode =
      "estimate-from-remuneration";
    expect(plan.birthDate).not.toBeNull();
    expect(keys(state)).toEqual(["birth"]);
    linkIdeco(state, plan, { monthlyContributionYen: null });
    expect(keys(state)).toEqual(["ideco-mode"]);
    expect(guide(state)?.reason).toContain("月額掛金");
  });

  it("保存済みプランとプロフィールの生年月日が違えば、採用元を示す", () => {
    const { state, member, plan } = setup();
    const note = () =>
      takeHomeBirthDateNote(resolveConfirmedTakeHomeContext(state, today));
    expect(note()).toBeNull();
    plan.birthDate = "1980-05-10";
    expect(note()).toBe(
      "生年月日：プロフィールの1990-05-10を使用（計算プランに保存した1980-05-10は未使用）",
    );
    delete member.birthDate;
    expect(note()).toBe(
      "生年月日：計算プランに保存した1980-05-10を使用（プロフィールは未登録）",
    );
    plan.birthDate = null;
    expect(note()).toBeNull();
  });

  // 案内どおりに補うと計算に届き、途中で無駄な入力を求めない。
  it("不足の組合せでも、案内された操作はどれも計算に必要なものだけ", () => {
    const rows = [
      [],
      [["only", "unverified", true, "06"]],
      [
        ["first", "entered", true, "06"],
        ["second", "unverified", true, "12"],
      ],
      [["out", "unverified", false, "06"]],
      [
        ["a", "entered", true, "06"],
        ["b", "entered", true, "06"],
        ["c", "unverified", true, "12"],
      ],
    ] as const;
    const axes = {
      birth: [null, "1990-05-10", "1955-05-10", "plan-only"],
      prefecture: ["JP-13", null],
      inputMode: ["monthly", "annual"],
      salary: [300_000, 0],
      remuneration: [310_000, null, 0],
      standard: ["estimate-from-remuneration", "exact-standard-remuneration"],
      wages: [null, 300_000, "partial"],
      bonuses: [0, 1, 2, 3, 4],
      treatment: [null, "ordinary", "included-in-monthly", "unknown-or-mixed"],
      other: [0, 5],
      linked: [false, true],
      ideco: ["manual", "no-plan", "usable", "age", "blocked"],
    } as const;
    const names = Object.keys(axes) as (keyof typeof axes)[];
    const total = names.reduce((size, name) => size * axes[name].length, 1);
    const build = (index: number) => {
      let rest = index;
      const at = <K extends keyof typeof axes>(name: K) => {
        const values: readonly (typeof axes)[K][number][] = axes[name];
        const value = values[rest % values.length];
        rest = Math.floor(rest / values.length);
        return value as (typeof axes)[K][number];
      };
      const { state, member, plan } = setup();
      const source = state.payrollPlans[0];
      if (!source) throw new Error("payroll missing");
      const linked = at("linked");
      if (!linked) state.takeHomeCompensationBindings = [];
      const birth = at("birth");
      if (birth && birth !== "plan-only") member.birthDate = birth;
      else delete member.birthDate;
      plan.birthDate = birth === "plan-only" ? "1990-05-10" : birth;
      const prefecture = at("prefecture");
      if (!prefecture) delete member.residencePrefecture;
      plan.socialInsurance.employerPrefecture = prefecture;
      plan.inputMode = at("inputMode");
      const salary = at("salary");
      plan.compensation.monthlyTaxableSalaryYen = salary;
      plan.compensation.annualTaxableSalaryYen = salary * 12;
      plan.socialInsurance.monthlyRemunerationYen = at("remuneration");
      plan.socialInsurance.standardRemunerationMode = at("standard");
      const wages = at("wages");
      plan.compensation.monthlyEmploymentInsuranceWagesYen =
        wages === null
          ? null
          : Array.from({ length: 12 }, (_, month) =>
              wages === "partial" ? (month === 4 ? null : 1) : wages,
            );
      plan.compensation.bonuses = rows[at("bonuses")].map(
        ([id, paymentDetails, socialInsuranceEligible, month]) => ({
          ...bonus(id, `2026-${month}-30`),
          paymentDetails,
          socialInsuranceEligible,
        }),
      );
      source.baseMonthlyYen = salary;
      source.monthlyNonTaxableCommutingYen = 0;
      source.bonuses = structuredClone(plan.compensation.bonuses);
      const treatment = at("treatment");
      if (treatment) confirmBonus(state, plan, treatment);
      plan.compensation.annualOtherTaxableSalaryYen = at("other");
      const ideco = at("ideco");
      if (ideco === "no-plan") plan.deductions.idecoContributionMode = "linked";
      else if (ideco !== "manual")
        linkIdeco(state, plan, {
          ...(ideco === "age"
            ? { projectionTarget: { type: "receipt-age", age: 60 } }
            : {}),
          ...(ideco === "blocked" ? { monthlyContributionYen: null } : {}),
        });
      return { state, member, plan, source };
    };
    type Case = ReturnType<typeof build>;
    const fill = ({ state, member, plan, source }: Case, key: string) => {
      const social = plan.socialInsurance;
      if (key === "birth") member.birthDate = "1990-05-10";
      else if (key === "prefecture-correction")
        social.employerPrefecture = "JP-13";
      else if (key === "salary")
        plan.compensation.monthlyTaxableSalaryYen = 300_000;
      else if (key === "payroll-edit") source.baseMonthlyYen = 300_000;
      else if (key === "remuneration") {
        social.monthlyRemunerationYen = 300_000;
        social.standardMonthlyRemunerationYen = 300_000;
      } else if (key.startsWith("wage-")) {
        const wages: (number | null)[] =
          plan.compensation.monthlyEmploymentInsuranceWagesYen ??
          Array.from({ length: 12 }, () => null);
        plan.compensation.monthlyEmploymentInsuranceWagesYen = wages;
        wages[Number(key.slice(5)) - 1] = 1;
      } else if (key === "bonus-details") {
        const row = plan.compensation.bonuses.find(
          (item) => item.paymentDetails === "unverified",
        );
        if (row) row.paymentDetails = "entered";
      } else if (key === "bonus-treatment")
        confirmBonus(state, plan, "ordinary");
      else if (key === "bonus-actual") {
        // TASK-191: the two confirmations of a single payroll bonus.
        const confirmation = plan.bonusInsuranceConfirmation;
        if (confirmation)
          confirmation.scope = scopeWithSinglePayment(
            readConfirmationScope(confirmation.scope).scope,
            { paymentConfirmed: true, yearConfirmed: true },
          );
      } else if (key === "insurance-mode") {
        social.mode = "manual";
        social.standardRemunerationMode = "manual-total";
      } else if (key === "ideco-mode")
        plan.deductions.idecoContributionMode = "manual";
      else if (key.startsWith("manual-"))
        social.manual[
          key.slice(
            7,
          ) as keyof CalculatedTakeHomePlan["socialInsurance"]["manual"]
        ] = 0;
      else throw new Error(`no such control: ${key}`);
    };
    let reached = 0;
    for (let index = 0; index < total; index += 197) {
      const item = build(index);
      const path: string[] = [];
      for (
        let next = guide(item.state);
        next && path.length < 40;
        next = guide(item.state)
      ) {
        const key = next.targets[0]?.key;
        if (!key) {
          // 入力欄では直せないのは、控除が給与を上回る時だけ。
          expect(next.reason).toContain("法定控除合計");
          break;
        }
        path.push(key);
        fill(item, key);
      }
      const label = `${String(index)}: ${path.join(" > ")}`;
      // 区分の確認は、対象の入力が変わると従来どおりやり直しになる。
      // TASK-191 の賞与1件の確認も、その区分とともにやり直しになる。
      const others = path.filter(
        (key) => key !== "bonus-treatment" && key !== "bonus-actual",
      );
      expect(new Set(others).size, label).toBe(others.length);
      if (guide(item.state)) continue;
      reached += 1;
      for (const skipped of path) {
        // 区分は、選んで初めて対象外と分かることがある（従来の表示順）。
        if (skipped === "bonus-treatment") continue;
        const partial = build(index);
        for (const key of path) if (key !== skipped) fill(partial, key);
        const remainder = resolveConfirmedTakeHomeContext(partial.state, today);
        if (
          skipped === "bonus-actual" &&
          remainder.result?.estimatedPayrollBonus
        ) {
          expect(remainder.result.status).toBe("complete");
          expect(remainder.result.estimatedPayrollBonus.month).toBe(6);
        } else {
          expect(
            guide(partial.state),
            label + " without " + skipped,
          ).not.toBeNull();
        }
      }
    }
    expect(reached).toBeGreaterThan(100);
  }, 30_000);
});
