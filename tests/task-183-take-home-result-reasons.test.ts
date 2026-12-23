import { describe, expect, it } from "vitest";
import { calculateTakeHome } from "../src/domain/take-home-calculator";
import {
  createCalculatedTakeHomePlan,
  type CalculatedTakeHomePlan,
  type TakeHomeResult,
} from "../src/domain/take-home-plan";
import { SOCIAL_INSURANCE_REASON } from "../src/domain/take-home-social-reasons";

/*
 * TASK-183: the status of an automatic social insurance result, for every
 * reason it can be stopped, and which reason comes first when several apply.
 */

const member = {
  id: "self",
  role: "self" as const,
  displayName: "本人",
  active: true,
  birthDate: "1990-01-01",
  residencePrefecture: "JP-13",
};

type Change = (plan: CalculatedTakeHomePlan) => void;

/** A plan that completes as is; each case breaks what it names. */
function calculate(...changes: Change[]): TakeHomeResult {
  const plan = createCalculatedTakeHomePlan({
    id: "plan",
    memberId: member.id,
    birthDate: member.birthDate,
    residencePrefecture: "JP-13",
  });
  plan.employment.oneEmployerFullYearConfirmed = true;
  plan.employment.salaryIncomeOnlyConfirmed = true;
  plan.compensation.annualTaxableSalaryYen = 6_000_000;
  plan.compensation.monthlyEmploymentInsuranceWagesYen = Array.from(
    { length: 12 },
    () => 500_000,
  );
  plan.socialInsurance.mode = "kyokai-auto";
  plan.socialInsurance.standardRemunerationMode = "estimate-from-remuneration";
  plan.socialInsurance.employerPrefecture = "JP-13";
  plan.socialInsurance.monthlyRemunerationYen = 300_000;
  plan.residentTax.mode = "manual-annual";
  plan.residentTax.annualResidentTaxYen = 0;
  plan.residentTax.zeroYenConfirmed = true;
  for (const change of changes) change(plan);
  return calculateTakeHome(plan, member);
}

const noPrefecture: Change = (plan) => {
  plan.socialInsurance.employerPrefecture = null;
};
const noBirthDate: Change = (plan) => {
  plan.birthDate = null;
};
const born =
  (birthDate: string): Change =>
  (plan) => {
    plan.birthDate = birthDate;
  };
const age75InYear = born("1951-06-02");
const age75Before = born("1950-12-31");
const age65to74 = born("1956-01-02");
const remuneration =
  (yen: number | null): Change =>
  (plan) => {
    plan.socialInsurance.monthlyRemunerationYen = yen;
  };
const offGrade: Change = (plan) => {
  plan.socialInsurance.standardRemunerationMode = "exact-standard-remuneration";
  plan.socialInsurance.standardMonthlyRemunerationYen = 300_001;
};
const noWages: Change = (plan) => {
  plan.compensation.monthlyEmploymentInsuranceWagesYen = null;
};
const partialWages: Change = (plan) => {
  plan.compensation.monthlyEmploymentInsuranceWagesYen = Array.from(
    { length: 12 },
    (_, index) => (index === 5 ? null : 500_000),
  );
};

const PREFECTURE = "事業所都道府県が未入力です";
const BIRTH_DATE = "生年月日が未入力です";
const AGE_75_IN_YEAR =
  "2026年中の75歳到達後に必要な後期高齢者医療保険料は自動計算対象外です";
const AGE_75_BEFORE = "75歳以上の健康保険は協会けんぽ自動計算対象外です";
const AGE_65_TO_74 =
  "65～74歳の介護保険第1号被保険者の保険料は自動計算対象外です。第1号介護保険料を0円として扱っていません。社会保険計算方法を年額手入力へ切り替え、項目別に入力してください";
const NO_REMUNERATION = "標準報酬月額または報酬月額が未入力です";
const NOT_POSITIVE = "標準報酬月額または報酬月額は正の金額が必要です";
const OFF_GRADE = "標準報酬月額が公式等級に一致しません";
const NO_WAGES = "雇用保険の月別対象賃金（賞与を除く）が未入力です";
const PARTIAL_WAGES =
  "雇用保険の月別対象賃金（賞与を除く）は12か月すべての入力が必要です";

function expectStopped(
  result: TakeHomeResult,
  status: "unsupported" | "incomplete",
  message: string,
) {
  expect(result).toMatchObject({
    status,
    healthInsuranceYen: null,
    statutoryDeductionsYen: null,
    annualTakeHomeYen: null,
    averageMonthlyTakeHomeYen: null,
  });
  expect(result.warnings).toEqual([message]);
  expect(result.unsupportedConditions).toEqual(
    status === "unsupported" ? [message] : [],
  );
}

describe("TASK-183 status of each reason", () => {
  it("completes when nothing is wrong", () => {
    expect(calculate().status).toBe("complete");
  });

  it.each([
    ["75歳到達年", age75InYear, "unsupported", AGE_75_IN_YEAR],
    ["75歳以上", age75Before, "unsupported", AGE_75_BEFORE],
    ["65～74歳", age65to74, "unsupported", AGE_65_TO_74],
    ["都道府県なし", noPrefecture, "incomplete", PREFECTURE],
    ["生年月日なし", noBirthDate, "incomplete", BIRTH_DATE],
    ["報酬なし", remuneration(null), "incomplete", NO_REMUNERATION],
    ["報酬が正でない", remuneration(0), "incomplete", NOT_POSITIVE],
    ["公式等級に不一致", offGrade, "incomplete", OFF_GRADE],
    ["雇用保険賃金なし", noWages, "incomplete", NO_WAGES],
    ["雇用保険賃金の一部なし", partialWages, "incomplete", PARTIAL_WAGES],
  ] as const)("%s", (_label, change, status, message) => {
    expectStopped(calculate(change), status, message);
  });
});

describe("TASK-183 first reason wins", () => {
  it.each([
    [
      "都道府県は生年月日より先",
      [noPrefecture, noBirthDate],
      "incomplete",
      PREFECTURE,
    ],
    [
      "都道府県は年齢より先",
      [noPrefecture, age65to74],
      "incomplete",
      PREFECTURE,
    ],
    ["都道府県を補うと年齢", [age65to74], "unsupported", AGE_65_TO_74],
    [
      "生年月日は報酬より先",
      [noBirthDate, remuneration(null)],
      "incomplete",
      BIRTH_DATE,
    ],
    [
      "年齢は報酬より先",
      [age65to74, remuneration(0)],
      "unsupported",
      AGE_65_TO_74,
    ],
    [
      "年齢は雇用保険賃金より先",
      [age75InYear, noWages],
      "unsupported",
      AGE_75_IN_YEAR,
    ],
    [
      "報酬は雇用保険賃金より先",
      [remuneration(0), noWages],
      "incomplete",
      NOT_POSITIVE,
    ],
    [
      "等級は雇用保険賃金より先",
      [offGrade, partialWages],
      "incomplete",
      OFF_GRADE,
    ],
  ] as const)("%s", (_label, changes, status, message) => {
    expectStopped(calculate(...changes), status, message);
  });
});

/** Runs with one reason reworded, then puts the wording back. */
function reworded<T>(
  key: keyof typeof SOCIAL_INSURANCE_REASON,
  rewrite: (message: string) => string,
  run: () => T,
): T {
  const reason = SOCIAL_INSURANCE_REASON[key];
  const original = reason.message;
  reason.message = rewrite(original);
  try {
    return run();
  } finally {
    reason.message = original;
  }
}

describe("TASK-183 rewording does not change the status", () => {
  it.each([
    ["age75ReachedInTargetYear", age75InYear, AGE_75_IN_YEAR],
    ["age75OrOver", age75Before, AGE_75_BEFORE],
    ["careFirstCategory", age65to74, AGE_65_TO_74],
  ] as const)(
    "%s stays unsupported without 「対象外」",
    (key, change, message) => {
      const rewrite = (text: string) =>
        text.replace("自動計算対象外です", "算定できません");
      expect(rewrite(message)).not.toContain("対象外");
      reworded(key, rewrite, () => {
        expectStopped(calculate(change), "unsupported", rewrite(message));
      });
    },
  );

  it.each([
    ["prefectureMissing", noPrefecture, PREFECTURE],
    ["birthDateMissing", noBirthDate, BIRTH_DATE],
    ["remunerationMissing", remuneration(null), NO_REMUNERATION],
    ["remunerationNotPositive", remuneration(0), NOT_POSITIVE],
    ["standardRemunerationOffGrade", offGrade, OFF_GRADE],
    ["employmentWagesMissing", noWages, NO_WAGES],
    ["employmentWagesPartial", partialWages, PARTIAL_WAGES],
  ] as const)(
    "%s stays incomplete with 「対象外」 added",
    (key, change, message) => {
      const rewrite = (text: string) => `${text}（対象外）`;
      reworded(key, rewrite, () => {
        expectStopped(calculate(change), "incomplete", rewrite(message));
      });
    },
  );
});
