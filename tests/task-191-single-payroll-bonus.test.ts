import {
  confirmedTakeHomeOptions,
  resolveConfirmedTakeHomeContext,
} from "./fixtures/take-home-eligibility";
import { describe, expect, it } from "vitest";
import { applyPayrollPlanToState } from "../src/app/web/local-first/controller";
import { StorageRepository } from "../src/data/storage-repository";
import { resolveIncomeTarget } from "../src/domain/linked-value";
import { selectOverview } from "../src/domain/overview";
import {
  adaptAnnualBonuses,
  EMPTY_COMMUTING_FUEL_ESTIMATE,
  type PayrollPlan,
} from "../src/domain/payroll";
import {
  createInitialState,
  parseAppState,
  reduceState,
  type AppAction,
  type AppState,
} from "../src/domain/state";
import {
  bonusInsuranceInputFromState,
  savedSinglePayment,
  singleBonusState,
} from "../src/domain/take-home-bonus-insurance";
import { resolveTakeHomeDisplay } from "../src/domain/take-home-display-estimate";
import { calculateTakeHomeFromState } from "../src/domain/take-home-linked-calculator";
import {
  createCalculatedTakeHomePlan,
  scopeWithSinglePayment,
  type BonusInsuranceTreatment,
  type BonusPayment,
  type CalculatedTakeHomePlan,
} from "../src/domain/take-home-plan";
import { businessState } from "../src/sync/state";
import { takeHomeGuidance } from "../src/modules/take-home/take-home-guidance";

/* TASK-191: the comparison table of the design, with synthetic data only. */

const date = "2026-06-30";

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined)
    throw new Error("fixture data missing");
  return value;
}

function row(paymentDate = "2026-06-30", grossYen = 300_000): BonusPayment {
  return {
    id: paymentDate,
    paymentDate,
    grossYen,
    socialInsuranceEligible: true,
    employmentInsuranceEligible: true,
  };
}

function payroll(bonuses: BonusPayment[]): PayrollPlan {
  return {
    id: "pay",
    memberId: "member-self",
    targetYear: 2026,
    active: true,
    baseMonthlyYen: 320_000,
    taxableAllowanceMonthlyYen: 0,
    averageMonthlyOvertimeMinutes: 0,
    scheduledMonthlyMinutes: 9_600,
    overtimeRateBasisPoints: 12_500,
    monthlyNonTaxableCommutingYen: 10_000,
    commutingFuelEstimate: { ...EMPTY_COMMUTING_FUEL_ESTIMATE },
    commutingAllowanceMode: "legacy-monthly",
    nonTaxableCommutingAllowanceYenPerWorkday: 0,
    bonuses,
  };
}

/** Everything but the bonus is settled. */
function build(bonuses: BonusPayment[], linked = true): AppState {
  const state = createInitialState();
  const member = required(state.members.find(({ role }) => role === "self"));
  member.birthDate = "1990-01-01";
  member.residencePrefecture = "JP-13";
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
  plan.residentTax = {
    mode: "manual-annual",
    assessmentYear: 2026,
    annualResidentTaxYen: 230_000,
    zeroYenConfirmed: false,
    municipalityNote: "",
  };
  state.takeHomePlans = [plan];
  if (linked) {
    state.payrollPlans = [payroll(bonuses)];
    state.takeHomeCompensationBindings = [
      { takeHomePlanId: "plan", payrollPlanId: "pay", active: true },
    ];
  } else {
    plan.compensation.monthlyTaxableSalaryYen = 320_000;
    plan.compensation.monthlyNonTaxableCommutingYen = 10_000;
    plan.compensation.bonuses = bonuses;
  }
  return state;
}

const planOf = (state: AppState): CalculatedTakeHomePlan => {
  const plan = required(state.takeHomePlans[0]);
  if (plan.mode !== "calculated") throw new Error("calculated plan missing");
  return plan;
};
const inputOf = (state: AppState) =>
  required(bonusInsuranceInputFromState(state, planOf(state)));
const treat = (
  state: AppState,
  treatment: BonusInsuranceTreatment = "ordinary",
) =>
  reduceState(state, {
    type: "confirm-bonus-insurance",
    planId: "plan",
    confirmation: { treatment, scope: inputOf(state).scope },
  });
type Change = Omit<
  Extract<AppAction, { type: "confirm-single-payroll-bonus" }>,
  "type" | "planId" | "scope"
>;
const confirm = (state: AppState, change: Change) =>
  reduceState(state, {
    type: "confirm-single-payroll-bonus",
    planId: "plan",
    scope: inputOf(state).scope,
    ...change,
  });
const both = { paymentConfirmed: true, yearConfirmed: true };
const result = (state: AppState, today = date) =>
  calculateTakeHomeFromState(
    state,
    planOf(state),
    required(state.members.find(({ role }) => role === "self")),
    today,
  );
const savedSingle = (state: AppState) =>
  savedSinglePayment(planOf(state)) ?? undefined;
const guidance = (state: AppState) =>
  takeHomeGuidance(state, resolveConfirmedTakeHomeContext(state, date), date);
const editPayroll = (
  state: AppState,
  change: (plan: PayrollPlan) => void,
): PayrollPlan => {
  const plan = structuredClone(required(state.payrollPlans[0]));
  change(plan);
  return plan;
};
/** What the same bonus gives when it is typed into the plan and confirmed. */
const direct = (bonuses: BonusPayment[], prior = 0) => {
  const state = build(
    bonuses.map((item) => ({ ...item, paymentDetails: "entered" as const })),
    false,
  );
  planOf(state).socialInsurance.healthBonusPriorFiscalYearCumulativeYen = prior;
  return result(treat(state));
};
const same = (left: ReturnType<typeof result>, right: typeof left) => {
  expect(left.status).toBe("complete");
  expect(right.status).toBe("complete");
  for (const key of [
    "annualTakeHomeYen",
    "averageMonthlyTakeHomeYen",
    "healthInsuranceYen",
    "careInsuranceYen",
    "additionalInsuranceYen",
    "pensionYen",
    "employmentInsuranceYen",
    "statutoryDeductionsYen",
  ] as const)
    expect(left[key]).toEqual(right[key]);
};

describe("TASK-191 件数と区分の対照", () => {
  it("区分回答だけの連携1件は未計算で、①②がそろうと直接入力の確認済み1件と一致する", () => {
    const answered = treat(build([row()]));
    expect(result(answered)).toMatchObject({
      status: "incomplete",
      averageMonthlyTakeHomeYen: null,
    });
    same(result(confirm(answered, both)), direct([row()]));
    // One after the other, in either order.
    const payment = confirm(answered, { paymentConfirmed: true });
    const year = confirm(answered, { yearConfirmed: true });
    same(result(confirm(payment, { yearConfirmed: true })), direct([row()]));
    same(result(confirm(year, { paymentConfirmed: true })), direct([row()]));
  });

  it("厳密経路の①だけ・②だけ・区分だけ・取消と、年額概算の適用を区別する", () => {
    const answered = treat(build([row()]));
    const cases: [AppState, string, string][] = [
      [answered, "年額1行", "賞与1件の実支給・年内分の確認が必要"],
      [
        confirm(answered, { paymentConfirmed: true }),
        "この1件だけであることを確認できていません",
        "賞与1件の実支給・年内分の確認が必要（年内分が未確認）",
      ],
      [
        confirm(answered, { yearConfirmed: true }),
        "実際の支給日と金額を確認できていません",
        "賞与1件の実支給・年内分の確認が必要（実支給が未確認）",
      ],
      [
        confirm(confirm(answered, both), {
          paymentConfirmed: false,
          yearConfirmed: false,
        }),
        "年額1行",
        "賞与1件の実支給・年内分の確認が必要",
      ],
    ];
    for (const [state, warning, reason] of cases) {
      expect(result(state).status).toBe("incomplete");
      expect(result(state).warnings.join(" ")).toContain(warning);
      const options = confirmedTakeHomeOptions(state, date);
      const strictDateKnown = savedSingle(state)?.paymentConfirmed === true;
      const calculated = resolveConfirmedTakeHomeContext(state, date).result;
      if (strictDateKnown) {
        expect(guidance(state)?.reason).toBe(reason);
        expect(guidance(state)?.targets[0]?.key).toBe("bonus-actual");
        expect(calculated?.status).toBe("incomplete");
      } else {
        expect(guidance(state)).toBeNull();
        expect(calculated?.estimatedPayrollBonus?.month).toBe(6);
      }
      expect(
        resolveIncomeTarget(
          state,
          "budget-income-self",
          date,
          undefined,
          options,
        ).status,
      ).toBe(strictDateKnown ? "broken-link" : "selected");
      expect(
        selectOverview(state, date, options).members.find(
          ({ role }) => role === "self",
        )?.takeHomeMonthlyYen,
      ).toBe(calculated?.averageMonthlyTakeHomeYen);
    }
    const confirmed = confirm(answered, both);
    expect(guidance(confirmed)).toBeNull();
    expect(
      resolveIncomeTarget(
        confirmed,
        "budget-income-self",
        date,
        undefined,
        confirmedTakeHomeOptions(confirmed, date),
      ).status,
    ).toBe("selected");
  });

  it("0円行の追加と年額から作った仮行は、区分だけでは通らない", () => {
    const annual = adaptAnnualBonuses({
      bonuses: [],
      annualBonusYen: 300_000,
      referenceDate: date,
      createId: () => "annual",
      allowMultipleReplacement: false,
    });
    for (const bonuses of [[row(), row("2026-12-10", 0)], annual]) {
      const state = treat(build(bonuses));
      expect(result(state).status).toBe("incomplete");
      expect(savedSingle(state)).toBeUndefined();
    }
    same(
      result(confirm(treat(build([row(), row("2026-12-10", 0)])), both)),
      direct([row()]),
    );
  });

  it("0件は従来どおり計算し、組入れ・混在・古い申告は止める", () => {
    for (const bonuses of [[], [row("2026-06-30", 0)]]) {
      const state = build(bonuses);
      expect(result(state).status).toBe("complete");
      expect(guidance(state)).toBeNull();
      expect(singleBonusState(planOf(state), inputOf(state))).toBeNull();
      for (const treatment of [
        "included-in-monthly",
        "unknown-or-mixed",
      ] as const) {
        const declared = treat(state, treatment);
        expect(result(declared).status).toBe("incomplete");
        planOf(declared).bonusInsuranceConfirmation = {
          treatment,
          scope: "invalidated",
        };
        expect(result(declared).status).toBe("incomplete");
        expect(result(declared).warnings.join(" ")).toContain("再確認");
      }
    }
  });

  it("組入れ・混在・区分未確認では①②を受け付けず、年額手入力は従来どおり計算する", () => {
    for (const bonuses of [[row()], [row(), row("2026-12-10")]])
      for (const treatment of [
        "included-in-monthly",
        "unknown-or-mixed",
        null,
      ] as const) {
        const base = build(bonuses);
        const state = treatment ? treat(base, treatment) : base;
        expect(result(state).status).toBe("incomplete");
        expect(() => confirm(state, both)).toThrow("確認対象が変わりました");
        // A record placed there by other means does not help either.
        const forced = structuredClone(state);
        const saved = planOf(forced).bonusInsuranceConfirmation;
        if (saved) saved.scope = scopeWithSinglePayment(saved.scope, both);
        expect(result(forced).warnings).toEqual(result(state).warnings);
        const manual = structuredClone(state);
        const social = planOf(manual).socialInsurance;
        social.mode = "manual";
        social.standardRemunerationMode = "manual-total";
        social.manual = {
          annualHealthInsuranceYen: 200_000,
          annualCareInsuranceYen: 0,
          annualAdditionalInsuranceYen: 0,
          annualPensionYen: 380_000,
          annualEmploymentInsuranceYen: 20_000,
          annualOtherStatutoryDeductionYen: 0,
        };
        expect(result(manual).status).toBe("complete");
      }
  });

  it("別月2件は追加確認なしで計算し、同月複数は止める", () => {
    const two = treat(build([row(), row("2026-12-10")]));
    same(result(two), direct([row(), row("2026-12-10")]));
    expect(guidance(two)).toBeNull();
    const month = treat(build([row(), row("2026-06-10")]));
    expect(result(month).status).toBe("incomplete");
    for (const state of [two, month])
      expect(() => confirm(state, both)).toThrow("確認対象が変わりました");
  });

  it("直接入力の1件は、明細が未確認なら従来どおり止まる", () => {
    const state = treat(
      build([{ ...row(), paymentDetails: "unverified" }], false),
    );
    expect(result(state).status).toBe("incomplete");
    expect(() => confirm(state, both)).toThrow("確認対象が変わりました");
  });

  it("1〜3月は前年累計の確認が別に要り、明示0円と正額で直接入力と一致する", () => {
    const bonus = row("2026-02-25", 1_500_000);
    const answered = treat(build([bonus]));
    const unconfirmed = confirm(answered, both);
    expect(result(unconfirmed).status).toBe("incomplete");
    expect(result(unconfirmed).warnings.join(" ")).toContain(
      "健康保険標準賞与累計の確認が必要",
    );
    // Zero equals the stored default: the other two confirmations stay.
    const none = confirm(unconfirmed, { priorTotalYen: 0 });
    same(result(none), direct([bonus]));
    expect(result(confirm(none, { priorTotalYen: null })).status).toBe(
      "incomplete",
    );
    // Another total changes what was confirmed, so ①② are asked again.
    const total = confirm(none, { priorTotalYen: 5_700_000 });
    expect(savedSingle(total)).toEqual({
      paymentConfirmed: false,
      yearConfirmed: false,
      priorTotalYen: 5_700_000,
    });
    expect(result(total).status).toBe("incomplete");
    const again = confirm(total, both);
    same(result(again), direct([bonus], 5_700_000));
    expect(result(again).annualTakeHomeYen).not.toBe(
      result(none).annualTakeHomeYen,
    );
  });
});

describe("TASK-191 確認の保存と失効", () => {
  const confirmed = () => confirm(treat(build([row()])), both);

  it("通常の再読込では維持し、壊れた記録・旧形式は未確認にする", () => {
    const reloaded = parseAppState(JSON.parse(JSON.stringify(confirmed())));
    expect(reloaded).toEqual(confirmed());
    expect(result(reloaded).status).toBe("complete");
    const { scope } = inputOf(confirmed());
    for (const broken of [
      "",
      "\n",
      "\nsingle-payment:",
      "\nsingle-payment:{",
      "\nsingle-payment:null",
      "\nsingle-payment:true",
      '\nsingle-payment:{"paymentConfirmed":true}',
      '\nsingle-payment:{"paymentConfirmed":1,"yearConfirmed":true}',
      '\nsingle-payment:{"paymentConfirmed":true,"yearConfirmed":true,"priorTotalYen":-1}',
      '\nsingle-payment:{"paymentConfirmed":true,"yearConfirmed":true}\n?',
      '\nother:{"paymentConfirmed":true,"yearConfirmed":true}',
    ]) {
      const raw = structuredClone(confirmed());
      required(planOf(raw).bonusInsuranceConfirmation).scope = scope + broken;
      // The whole state is accepted as it is; only the confirmation is gone.
      const parsed = businessState(JSON.stringify(raw));
      expect(parsed).toEqual(raw);
      expect(savedSingle(parsed)).toBeUndefined();
      if (broken === "") {
        expect(result(parsed).status).toBe("incomplete");
        expect(
          resolveConfirmedTakeHomeContext(parsed, date).result
            ?.estimatedPayrollBonus?.month,
        ).toBe(6);
        expect(guidance(parsed)).toBeNull();
      } else {
        expect(result(parsed).status).toBe("incomplete");
        expect(guidance(parsed)?.reason).toBe(
          "賞与1件の実支給・年内分の確認が必要",
        );
      }
      expect(result(confirm(parsed, both)).status).toBe("complete");
    }
  });

  it("保存する形は、確認記録を知らない旧版が受け付ける項目だけ", () => {
    // An older parser keeps exactly these two members and compares the bytes.
    const saved = required(planOf(confirmed()).bonusInsuranceConfirmation);
    expect(Object.keys(saved)).toEqual(["treatment", "scope"]);
    // There the scope is no longer that of the input: asked again, not used.
    expect(saved.scope).not.toBe(inputOf(confirmed()).scope);
    expect(saved.scope.startsWith(inputOf(confirmed()).scope)).toBe(true);
  });

  const edits: [string, (plan: PayrollPlan) => void][] = [
    ["金額", (plan) => (required(plan.bonuses[0]).grossYen += 1)],
    [
      "支給日",
      (plan) => (required(plan.bonuses[0]).paymentDate = "2026-06-29"),
    ],
    [
      "社保対象フラグ",
      (plan) => (required(plan.bonuses[0]).socialInsuranceEligible = false),
    ],
    ["行の作り直し", (plan) => (required(plan.bonuses[0]).id = "again")],
    ["行の削除", (plan) => (plan.bonuses = [])],
    ["行の追加", (plan) => plan.bonuses.push(row("2026-12-10"))],
  ];
  it.each(edits)("%sの変更で失効し、値を戻しても復活しない", (_, edit) => {
    const before = confirmed();
    const original = required(before.payrollPlans[0]);
    const changed = editPayroll(before, edit);
    // The local-first path of the payroll screen, without the reducer.
    const local = applyPayrollPlanToState(
      applyPayrollPlanToState(before, changed),
      original,
    );
    expect(local.payrollPlans).toEqual(before.payrollPlans);
    expect(savedSingle(local)).toBeUndefined();
    expect(result(local).status).toBe("incomplete");
    const update = (state: AppState, plan: PayrollPlan) =>
      reduceState(state, {
        type: "update-payroll-plan",
        planId: plan.id,
        plan,
      });
    const reduced = update(update(before, changed), original);
    expect(savedSingle(reduced)).toBeUndefined();
    expect(result(reduced).status).toBe("incomplete");
    expect(savedSingle(before)).toEqual(both);
  });

  it("連携元・勤務先・区分の変更と値の戻しで再確認になる", () => {
    const before = confirmed();
    const bind = (state: AppState, payrollPlanId: string | null) =>
      reduceState(state, {
        type: "set-take-home-compensation-binding",
        takeHomePlanId: "plan",
        payrollPlanId,
      });
    const rebound = bind(bind(before, null), "pay");
    expect(rebound.takeHomeCompensationBindings).toEqual(
      before.takeHomeCompensationBindings,
    );
    expect(savedSingle(rebound)).toBeUndefined();
    expect(result(rebound).status).toBe("incomplete");

    const prefecture = (state: AppState, code: "JP-13" | "JP-14") => {
      const plan = structuredClone(planOf(state));
      plan.socialInsurance.employerPrefecture = code;
      return reduceState(state, {
        type: "update-take-home-plan",
        planId: "plan",
        plan,
      });
    };
    const moved = prefecture(prefecture(before, "JP-14"), "JP-13");
    expect(savedSingle(moved)).toBeUndefined();
    expect(result(moved).status).toBe("incomplete");

    const reanswered = treat(treat(before, "unknown-or-mixed"));
    expect(savedSingle(reanswered)).toBeUndefined();
    expect(result(reanswered).status).toBe("incomplete");
  });

  it("対象年の外では使わない", () => {
    expect(result(confirmed(), "2026-12-31").status).toBe("complete");
    expect(result(confirmed(), "2027-01-01").status).toBe("incomplete");
  });

  it("取込では確認を引き継がず、他の内容は変えない", () => {
    const values = new Map<string, string>();
    const repository = new StorageRepository({
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => void values.set(key, value),
      removeItem: (key) => void values.delete(key),
    });
    const { preview } = repository.prepareImport(JSON.stringify(confirmed()));
    const expected = confirmed();
    const kept = required(planOf(expected).bonusInsuranceConfirmation);
    kept.scope = inputOf(expected).scope;
    expect(preview).toEqual(expected);
    expect(result(preview).status).toBe("incomplete");
  });

  it("古い画面の条件での確認と、存在しない計画への確認は受け付けない", () => {
    const before = confirmed();
    const scope = inputOf(before).scope;
    const changed = applyPayrollPlanToState(
      before,
      editPayroll(before, (plan) => {
        required(plan.bonuses[0]).grossYen += 1;
      }),
    );
    for (const planId of ["plan", "missing"])
      expect(() =>
        reduceState(changed, {
          type: "confirm-single-payroll-bonus",
          planId,
          scope,
          ...both,
        }),
      ).toThrow("確認対象が変わりました");
  });

  it("画面での表示と計算は保存内容を変えない", () => {
    for (const state of [treat(build([row()])), confirmed()]) {
      const bytes = JSON.stringify(state);
      guidance(state);
      result(state);
      resolveTakeHomeDisplay(
        state,
        resolveConfirmedTakeHomeContext(state, date),
        date,
      );
      expect(JSON.stringify(state)).toBe(bytes);
    }
  });
});
