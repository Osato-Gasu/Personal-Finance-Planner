/**
 * TASK-176: what the take-home screen shows before anything is opened, and the
 * text that moved behind an explicit opening. Display only: nothing here takes
 * part in the calculation, the saved data or the guidance choice.
 */
import type { AppState } from "../../domain/state";
import type { CurrentTakeHomeContextResolution } from "../../domain/take-home-current-context";
import type { TakeHomePlanStatus } from "../../domain/take-home-plan";
import {
  takeHomeAssumptionLabel,
  takeHomeAssumptionNotes,
} from "./take-home-summary";

const resultHeadings: Record<TakeHomePlanStatus, string> = {
  complete: "概算結果",
  incomplete: "未計算",
  unsupported: "対象外",
  "missing-rule": "ルール未対応",
  "out-of-range": "対象範囲外",
};

export function takeHomeResultHeading(status: TakeHomePlanStatus): string {
  return resultHeadings[status];
}

/**
 * The button that opens the premises. It carries the year and at most whether
 * there is something to read; "標準条件" only when that is really so.
 */
export function takeHomeAssumptionButtonLabel(
  state: Readonly<AppState>,
  context: CurrentTakeHomeContextResolution,
  payrollStatus: "synced" | "pending" | "stale" | null,
): string {
  const label = takeHomeAssumptionLabel(state, context, payrollStatus);
  if (context.currentYear === null || context.status === "unsupported-year")
    return label;
  const notes = takeHomeAssumptionNotes(state, context, payrollStatus);
  if (notes?.length === 0 || context.plan?.mode === "legacy-manual")
    return label;
  return `${String(context.currentYear)}年・前提を見る`;
}
