import { describe, expect, it } from "vitest";
import { createInitialState } from "../src/domain/state";
import { resolveCurrentTakeHomeContext } from "../src/domain/take-home-current-context";
import {
  createCalculatedTakeHomePlan,
  type CalculatedTakeHomePlan,
  type TakeHomePlanStatus,
} from "../src/domain/take-home-plan";
import {
  takeHomeAssumptionButtonLabel,
  takeHomeResultHeading,
} from "../src/modules/take-home/take-home-disclosure";
import { takeHomeAssumptionLabel } from "../src/modules/take-home/take-home-summary";

describe("TASK-176 結果見出し", () => {
  it.each<[TakeHomePlanStatus, string]>([
    ["complete", "概算結果"],
    ["incomplete", "未計算"],
    ["unsupported", "対象外"],
    ["missing-rule", "ルール未対応"],
    ["out-of-range", "対象範囲外"],
  ])("%s は内部の値を出さず「%s」と表示する", (status, heading) => {
    expect(takeHomeResultHeading(status)).toBe(heading);
  });
});

describe("TASK-176 前提ボタン", () => {
  function labels(
    change: (plan: CalculatedTakeHomePlan) => void = () => {},
    date = "2026-06-15",
  ) {
    const state = createInitialState();
    const member = state.members.find((item) => item.role === "self");
    if (!member) throw new Error("self member missing");
    member.birthDate = "1990-05-10";
    member.residencePrefecture = "JP-13";
    const plan = createCalculatedTakeHomePlan({
      id: "plan",
      memberId: member.id,
      targetYear: 2026,
      birthDate: member.birthDate,
      residencePrefecture: "JP-13",
    });
    plan.inputMode = "monthly";
    plan.compensation.monthlyTaxableSalaryYen = 300_000;
    plan.socialInsurance.employerPrefecture = "JP-13";
    plan.socialInsurance.monthlyRemunerationYen = 300_000;
    change(plan);
    state.takeHomePlans.push(plan);
    const context = resolveCurrentTakeHomeContext(state, date);
    return [
      takeHomeAssumptionLabel(state, context, "synced"),
      takeHomeAssumptionButtonLabel(state, context, "synced"),
    ];
  }

  it("標準条件のときだけ「標準条件」と表示する", () => {
    const [full, button] = labels();
    expect(full).toBe("2026年・標準条件");
    expect(button).toBe("2026年・標準条件");
  });

  it("標準と違う条件は、内容を言い換えずに開く案内にする", () => {
    const [full, button] = labels((plan) => {
      plan.deductions.annualIdecoContributionYen = 120_000;
    });
    expect(full).toBe("2026年・控除の個別設定");
    expect(button).toBe("2026年・前提を見る");
  });

  it("未計算は標準条件や計算済みに言い換えない", () => {
    const [full, button] = labels((plan) => {
      plan.socialInsurance.mode = "unsupported-uncomputed";
    });
    expect(full).toBe("2026年・未計算");
    expect(button).toBe("2026年・前提を見る");
  });

  it("対象年の外は、判断に必要な状態を残す", () => {
    expect(labels(undefined, "2027-01-02")[1]).toBe("2027年・ルール未対応");
  });
});
