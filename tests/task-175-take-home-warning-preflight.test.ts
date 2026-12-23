import { describe, expect, it } from "vitest";
import { createInitialState, type AppState } from "../src/domain/state";
import type { PayrollPlan } from "../src/domain/payroll";
import { resolveCurrentTakeHomeContext } from "../src/domain/take-home-current-context";
import { createIdecoPlan } from "../src/domain/ideco";
import { TAKE_HOME_WARNING } from "../src/domain/take-home-warnings";
import {
  createCalculatedTakeHomePlan,
  type CalculatedTakeHomePlan,
} from "../src/domain/take-home-plan";
import {
  takeHomeHelp,
  type HelpText,
  type HelpTopic,
} from "../src/modules/take-home/take-home-help";
import snapshot from "./fixtures/task-175-take-home-help.snapshot.json";

/*
 * TASK-175: the whole help wording, and the few conditions that are easy to
 * get wrong. The snapshot file is edited by hand after reviewing the diff;
 * do not replace these comparisons with self-updating snapshots.
 */

const today = "2026-06-15";
const yearLabel = "2026年の概算です";

const SET = "標準報酬月額は、設定済みの報酬月額からの概算です";
const SALARY =
  "標準報酬月額は、課税給与月額と非課税通勤手当の合計からの概算です";
const UNKNOWN = "標準報酬月額は概算です";
const IDECO =
  "年額で入力したiDeCo掛金が制度上限内かは、この手取り試算では確認していません";

interface Setup {
  /** No saved plan: the screen shows the preview made from the payroll. */
  preview?: boolean;
  /** The saved plan is not linked to the payroll. */
  direct?: boolean;
  plan?: (plan: CalculatedTakeHomePlan) => void;
}

function setup(options: Setup = {}) {
  const state = createInitialState();
  const member = state.members.find((item) => item.role === "self");
  if (!member) throw new Error("self member missing");
  member.birthDate = "1990-05-10";
  member.residencePrefecture = "JP-13";
  const payroll: PayrollPlan = {
    id: "pay",
    memberId: member.id,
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
  state.payrollPlans.push(payroll);
  if (!options.preview) {
    const plan = createCalculatedTakeHomePlan({
      id: "plan",
      memberId: member.id,
      targetYear: 2026,
      birthDate: member.birthDate,
      residencePrefecture: "JP-13",
    });
    plan.inputMode = "monthly";
    plan.employment.oneEmployerFullYearConfirmed = true;
    plan.employment.salaryIncomeOnlyConfirmed = true;
    plan.socialInsurance.employerPrefecture = "JP-13";
    // Differs from the salary total (310,000) so the source can be told apart.
    plan.socialInsurance.monthlyRemunerationYen = 410_000;
    options.plan?.(plan);
    state.takeHomePlans.push(plan);
    if (!options.direct)
      state.takeHomeCompensationBindings.push({
        takeHomePlanId: plan.id,
        payrollPlanId: "pay",
        active: true,
      });
  }
  return state;
}

function linkIdeco(state: AppState, monthlyContributionYen: number) {
  const plan = state.takeHomePlans[0] as CalculatedTakeHomePlan;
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
      monthlyContributionYen,
      currentBalanceYen: 0,
      currentContributionTotalYen: 0,
      monthlyFeeYen: 0,
      projectionTarget: { type: "month", month: "2026-12" },
    },
  ];
  plan.deductions.idecoContributionMode = "linked";
  plan.deductions.linkedIdecoPlanId = "ideco";
}

/** The same entry as the screen: resolve once, then project the result. */
function show(state: AppState, topic: HelpTopic = "all") {
  const context = resolveCurrentTakeHomeContext(state, today);
  const result = context.result;
  if (!result) throw new Error("result missing");
  const legacy = context.plan?.mode === "legacy-manual";
  const help = takeHomeHelp(topic, yearLabel, result, legacy, context);
  return { context, result, help };
}

const ofRemuneration = (help: HelpText) =>
  help.points.filter((point) => point.includes("標準報酬月額は"));
const ofIdecoLimit = (help: HelpText) =>
  help.points.filter(
    (point) => point.includes("iDeCo") && point.includes("制度上限"),
  );

const manualInsurance = (plan: CalculatedTakeHomePlan) => {
  plan.socialInsurance.mode = "manual";
  plan.socialInsurance.standardRemunerationMode = "manual-total";
  plan.socialInsurance.manual = {
    annualHealthInsuranceYen: 111_000,
    annualCareInsuranceYen: 0,
    annualAdditionalInsuranceYen: 0,
    annualPensionYen: 222_000,
    annualEmploymentInsuranceYen: 33_000,
    annualOtherStatutoryDeductionYen: 0,
  };
};

const legacyState = () => {
  const state = setup({ preview: true });
  state.takeHomePlans.push({
    id: "legacy",
    memberId: state.payrollPlans[0]?.memberId ?? "",
    mode: "legacy-manual",
    targetYear: 2026,
    manualAverageMonthlyTakeHomeYen: 250_000,
    active: true,
  });
  return state;
};

function wording() {
  const topics = [
    "payroll",
    "primary",
    "employment",
    "socialInsurance",
    "residentTax",
    "deductions",
    "source",
  ] as const;
  const complete = setup({
    plan: (plan) => {
      plan.deductions.annualIdecoContributionYen = 120_000;
    },
  });
  return {
    ...Object.fromEntries(
      topics.map((topic) => [
        topic,
        takeHomeHelp(topic, yearLabel, null, false),
      ]),
    ),
    "all: 設定済みの報酬月額とiDeCo手入力": show(complete).help,
    "all: 給与由来の未保存プレビュー": show(setup({ preview: true })).help,
    "all: 由来不明の概算": takeHomeHelp(
      "all",
      yearLabel,
      show(setup()).result,
      false,
    ),
    "all: 未計算": takeHomeHelp("all", yearLabel, null, false),
    "all: 移行済み手入力": show(legacyState()).help,
  };
}

describe("TASK-175 ヘルプ全文", () => {
  it("全8テーマの見出し・要点・箇条書き・出典を固定する", () => {
    expect(wording()).toStrictEqual(snapshot);
  });

  it("スナップショットは2警告の正例を持つ", () => {
    const text = JSON.stringify(snapshot);
    for (const warning of [SET, SALARY, UNKNOWN, IDECO])
      expect(text).toContain(warning);
  });
});

describe("TASK-175 iDeCoの上限の案内", () => {
  const manual = (annualIdecoContributionYen: number) =>
    setup({
      plan: (plan) => {
        plan.deductions.annualIdecoContributionYen = annualIdecoContributionYen;
      },
    });

  it("正の手入力を採用した結果にだけ出す", () => {
    const positive = show(manual(120_000));
    expect(positive.result.status).toBe("complete");
    expect(positive.result.incomeTaxBenefitFromIdecoYen).toBeGreaterThan(0);
    expect(ofIdecoLimit(positive.help)).toEqual([IDECO]);

    const zero = show(manual(0));
    expect(zero.result.status).toBe("complete");
    expect(zero.result.incomeTaxBenefitFromIdecoYen).toBe(0);
    expect(ofIdecoLimit(zero.help)).toEqual([]);

    const state = manual(120_000);
    (
      state.takeHomePlans[0] as CalculatedTakeHomePlan
    ).socialInsurance.employerPrefecture = null;
    state.members.forEach((member) => delete member.residencePrefecture);
    const uncomputed = show(state);
    expect(uncomputed.result.status).not.toBe("complete");
    expect(ofIdecoLimit(uncomputed.help)).toEqual([]);
  });

  it("連携中は手入力の案内を流用せず、控除の説明で示す", () => {
    const state = manual(120_000);
    linkIdeco(state, 10_000);
    const linked = show(state);
    expect(linked.result.status).toBe("complete");
    expect(linked.result.incomeTaxBenefitFromIdecoYen).toBeGreaterThan(0);
    expect(ofIdecoLimit(linked.help)).toEqual([]);
    expect(
      show(state, "deductions").help.points.filter((point) =>
        point.startsWith("iDeCo計画との連携中は"),
      ),
    ).toHaveLength(1);
  });

  it("住民税の軽減額の警告は変えない", () => {
    for (const amount of [0, 120_000])
      expect(show(manual(amount)).help.points).toContain(
        "iDeCoによる住民税軽減額は未計算です",
      );
  });
});

describe("TASK-175 標準報酬月額の由来", () => {
  const blank = (plan: CalculatedTakeHomePlan) => {
    plan.socialInsurance.monthlyRemunerationYen = null;
  };
  const annual = (plan: CalculatedTakeHomePlan) => {
    plan.inputMode = "annual";
    plan.compensation.annualTaxableSalaryYen = 3_600_000;
    plan.compensation.monthlyEmploymentInsuranceWagesYen = Array.from(
      { length: 12 },
      () => 300_000,
    );
  };
  const monthly = (plan: CalculatedTakeHomePlan) => {
    plan.compensation.monthlyTaxableSalaryYen = 300_000;
    plan.compensation.monthlyNonTaxableCommutingYen = 10_000;
  };

  // [名前, 合成状態, 実際に使う標準報酬月額, 表示]
  it.each<[string, () => AppState, number, string]>([
    ["給与連携・設定あり", () => setup(), 410_000, SET],
    ["給与連携・空欄", () => setup({ plan: blank }), 320_000, SALARY],
    [
      "給与連携は保存上の年額方式でも月額で補う",
      () =>
        setup({
          plan: (plan) => {
            annual(plan);
            blank(plan);
          },
        }),
      320_000,
      SALARY,
    ],
    [
      "直接月額・空欄",
      () =>
        setup({
          direct: true,
          plan: (plan) => {
            monthly(plan);
            blank(plan);
          },
        }),
      320_000,
      SALARY,
    ],
    [
      "直接月額・設定あり",
      () => setup({ direct: true, plan: monthly }),
      410_000,
      SET,
    ],
    [
      "直接年額・設定あり",
      () => setup({ direct: true, plan: annual }),
      410_000,
      SET,
    ],
    ["未登録給与プレビュー", () => setup({ preview: true }), 320_000, SALARY],
  ])("%s", (_, build, standard, expected) => {
    const { result, help } = show(build());
    expect(result.status).toBe("complete");
    expect(
      result.socialInsuranceBasis.healthStandardMonthlyRemunerationYen,
    ).toBe(standard);
    expect(ofRemuneration(help)).toEqual([expected]);
  });

  it("概算を使わない結果には出さない", () => {
    const exact = show(
      setup({
        plan: (plan) => {
          plan.socialInsurance.standardRemunerationMode =
            "exact-standard-remuneration";
          plan.socialInsurance.standardMonthlyRemunerationYen = 500_000;
        },
      }),
    );
    expect(exact.result.status).toBe("complete");
    expect(
      exact.result.socialInsuranceBasis.healthStandardMonthlyRemunerationYen,
    ).toBe(500_000);
    expect(ofRemuneration(exact.help)).toEqual([]);

    const manual = show(setup({ plan: manualInsurance }));
    expect(manual.result.status).toBe("complete");
    expect(manual.result.healthInsuranceYen).toBe(111_000);
    expect(manual.result.pensionYen).toBe(222_000);
    expect(ofRemuneration(manual.help)).toEqual([]);

    const empty = show(
      setup({
        direct: true,
        plan: (plan) => {
          annual(plan);
          blank(plan);
        },
      }),
    );
    expect(empty.result.status).toBe("incomplete");
    expect(ofRemuneration(empty.help)).toEqual([]);

    const legacy = show(legacyState());
    expect(legacy.result.status).toBe("complete");
    expect(ofRemuneration(legacy.help)).toEqual([]);
  });

  it("結果と別のプランからは由来を決めない", () => {
    const state = setup();
    const { context, result } = show(state);
    const other = { ...result, planId: "other" };
    expect(
      ofRemuneration(takeHomeHelp("all", yearLabel, other, false, context)),
    ).toEqual([UNKNOWN]);
  });
});

describe("TASK-175 生成元の文言に依存しない", () => {
  const ideco = () =>
    setup({
      plan: (plan) => {
        plan.deductions.annualIdecoContributionYen = 120_000;
      },
    });
  const cases = [
    ideco,
    () => setup(),
    () => setup({ preview: true }),
    () => {
      const state = setup();
      linkIdeco(state, 10_000);
      return state;
    },
    // A manual resident tax keeps the calculator result as it is.
    () =>
      setup({
        plan: (plan) => {
          plan.deductions.annualIdecoContributionYen = 120_000;
          plan.residentTax = {
            ...plan.residentTax,
            mode: "manual-annual",
            assessmentYear: 2026,
            annualResidentTaxYen: 100_000,
          };
        },
      }),
  ];
  const points = () => cases.map((build) => show(build()).help.points);
  const original = { ...TAKE_HOME_WARNING };
  const all = (text: string) => ({
    generalEstimate: text,
    idecoLimitNotVerified: text,
    standardRemunerationEstimated: text,
  });

  it.each<[string, Partial<typeof TAKE_HOME_WARNING>]>([
    [
      "2種の警告を同じ短文にする",
      {
        idecoLimitNotVerified: "概算の注意です",
        standardRemunerationEstimated: "概算の注意です",
      },
    ],
    ["出し分ける3種をすべて同じ短文にする", all("概算の注意です")],
    [
      "警告文の一部を言い換える",
      {
        generalEstimate: original.generalEstimate.replace("概算", "試算"),
        idecoLimitNotVerified: original.idecoLimitNotVerified.replace(
          "未検証",
          "未確認",
        ),
        standardRemunerationEstimated:
          original.standardRemunerationEstimated.replace("概算", "推計"),
      },
    ],
    ["省く前提の文と同じにする", all("住民税は手入力")],
    [
      "出し分けない警告と同じ文にする",
      all("iDeCoによる住民税軽減額は未計算です"),
    ],
  ])("%s", (_, reworded) => {
    const before = points();
    try {
      Object.assign(TAKE_HOME_WARNING, reworded);
      // The calculator really emits the new wording.
      expect(show(ideco()).result.warnings).toEqual(
        expect.arrayContaining(Object.values(reworded)),
      );
      expect(points()).toEqual(before);
    } finally {
      Object.assign(TAKE_HOME_WARNING, original);
    }
  });

  it("種別は警告と同じ並びで、文言を持たない", () => {
    for (const build of cases) {
      const { result } = show(build());
      const kinds = result.warningKinds ?? [];
      for (const kind of Object.keys(TAKE_HOME_WARNING))
        expect(result.warnings[kinds.indexOf(kind as never)]).toBe(
          original[kind as keyof typeof original],
        );
    }
  });
});

describe("TASK-175 同年度の住民税", () => {
  const resident = (change: Partial<CalculatedTakeHomePlan["residentTax"]>) =>
    show(
      setup({
        plan: (plan) => {
          plan.residentTax = {
            ...plan.residentTax,
            mode: "manual-annual",
            assessmentYear: 2026,
            annualResidentTaxYen: null,
            zeroYenConfirmed: false,
            ...change,
          };
        },
      }),
    );
  const estimated = (help: HelpText) =>
    help.points.some((point) => point.startsWith("住民税は2026年支払額の概算"));

  it("明示の0円は手入力の0円として使う", () => {
    const { result, help } = resident({ zeroYenConfirmed: true });
    expect(result.residentTaxYen).toBe(0);
    expect(help.points).toContain("住民税:手入力（2026年度）");
    expect(estimated(help)).toBe(false);
  });

  it("空欄で未確認なら概算する", () => {
    const { result, help } = resident({});
    expect(result.residentTaxYen).toBeGreaterThan(0);
    expect(help.points).not.toContain("住民税:手入力（2026年度）");
    expect(estimated(help)).toBe(true);
  });

  it("別の年度の選択は使わず概算する", () => {
    const { result, help } = resident({
      assessmentYear: 2025,
      annualResidentTaxYen: 1,
    });
    expect(result.residentTaxYen).toBeGreaterThan(1);
    expect(estimated(help)).toBe(true);
    expect(help.points).toContain(
      "手入力住民税は2025年度のため、2026年の概算には使用していません。",
    );
  });
});
