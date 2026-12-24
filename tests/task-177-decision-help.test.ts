import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  bonusInsuranceBlockReason,
  type BonusInsuranceInput,
} from "../src/domain/take-home-bonus-insurance";
import { adaptAnnualBonuses } from "../src/domain/payroll";
import {
  createCalculatedTakeHomePlan,
  type BonusInsuranceTreatment,
  type BonusPayment,
} from "../src/domain/take-home-plan";
import { takeHomeHelp } from "../src/modules/take-home/take-home-help";
import payrollHelp from "./fixtures/task-177-payroll-help.json";

/*
 * TASK-177: the guidance says what the calculator really does. Take-home
 * wording is fixed by the TASK-175 snapshot; this file holds the payroll
 * wording and the cases the bonus guidance tells apart.
 */

const bonus = (month: number, id = `b${String(month)}`): BonusPayment => ({
  id,
  paymentDate: `2026-${String(month).padStart(2, "0")}-10`,
  grossYen: 300_000,
  socialInsuranceEligible: true,
  employmentInsuranceEligible: true,
  paymentDetails: "entered",
});

function blocked(
  treatment: BonusInsuranceTreatment,
  bonuses: readonly BonusPayment[],
  payrollLinked: boolean,
): string | null {
  const plan = createCalculatedTakeHomePlan({
    id: "plan",
    memberId: "self",
    targetYear: 2026,
    residencePrefecture: "JP-13",
  });
  plan.socialInsurance.mode = "kyokai-auto";
  plan.bonusInsuranceConfirmation = { treatment, scope: "same" };
  const input: BonusInsuranceInput = {
    scope: "same",
    bonuses,
    payrollLinked,
  };
  return bonusInsuranceBlockReason(plan, input);
}

describe("TASK-177 賞与の案内と算定の対応範囲", () => {
  it("確認済みの通常賞与でも、給与連携の1行だけは自動算定しない", () => {
    expect(blocked("ordinary", [bonus(6)], true)).toContain("年額1行");
    expect(blocked("ordinary", [bonus(6)], false)).toBeNull();
  });

  it("2回・3回・性質の違う2回＋2回は、通常と確認できれば算定する", () => {
    for (const months of [
      [6, 12],
      [3, 6, 12],
      [3, 6, 9, 12],
    ])
      expect(
        blocked(
          "ordinary",
          months.map((month) => bonus(month)),
          true,
        ),
      ).toBeNull();
  });

  it("組入れあり・不明・同月複数は停止する", () => {
    const rows = [bonus(6), bonus(12)];
    expect(blocked("included-in-monthly", rows, false)).toContain(
      "標準報酬月額に入る賞与等",
    );
    expect(blocked("unknown-or-mixed", rows, false)).toContain("未確認");
    expect(blocked("ordinary", [bonus(6), bonus(6, "other")], false)).toContain(
      "同じ月",
    );
  });

  it("年額の入力は、既存1行の支給日を保ち、新しい1行は基準日にする", () => {
    const options = {
      annualBonusYen: 500_000,
      referenceDate: "2026-08-13",
      createId: () => "new",
      allowMultipleReplacement: false,
    };
    expect(
      adaptAnnualBonuses({ ...options, bonuses: [bonus(6)] })[0]?.paymentDate,
    ).toBe("2026-06-10");
    expect(
      adaptAnnualBonuses({ ...options, bonuses: [] })[0]?.paymentDate,
    ).toBe("2026-08-13");
    // 0 yen removes the row, so the help must not promise to keep its date.
    expect(
      adaptAnnualBonuses({
        ...options,
        annualBonusYen: 0,
        bonuses: [bonus(6)],
      }),
    ).toEqual([]);
  });

  // TASK-191: one linked bonus counts only with its two own confirmations.
  it("手取りの案内は連携1件に、区分とは別の2つの確認が要ると説明する", () => {
    const points = takeHomeHelp("primary", "", null, false).points.join("\n");
    expect(points).toContain("「通常の賞与のみ（確認済み）」");
    expect(points).toContain("連携している賞与が1件だけの場合");
    expect(points).toContain("実際の支給日と金額");
    expect(points).toContain("この1件だけで揃っていること");
    expect(points).toContain("区分とは別の確認です");
    expect(points).not.toContain("「通常の賞与のみ」は");
    // Same-month payments are combined before the truncation.
    expect(points).toContain("月ごとの合計の千円未満を切り捨て");
    expect(points).not.toContain("1回ごとに");
  });
});

describe("TASK-177 給与の項目ヘルプ", () => {
  const source = readFileSync(
    new URL("../src/modules/payroll/payroll-view.ts", import.meta.url),
    "utf8",
  );

  it.each(Object.entries(payrollHelp))("%s の文言を固定する", (_, text) => {
    expect(source).toContain(JSON.stringify(text));
  });
});
