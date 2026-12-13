import { changeMonthEnd, emptyMonthEnd } from "../../src/domain/month-end";
import { createInitialState } from "../../src/domain/state";
export function syntheticHistory() {
  const state = createInitialState();
  const memberId = "member-self";
  for (const [id, expectedActiveId, yen] of [
    ["first", null, 120],
    ["second", "first", 135],
  ] as const) {
    const values = emptyMonthEnd();
    values.cash = { yen, source: "合成", confirmed: true };
    state.monthEnds = changeMonthEnd(state.monthEnds ?? [], memberId, {
      memberId,
      month: "2026-01",
      expectedActiveId,
      values,
      finalization: { id, reason: "合成訂正", at: "2026-02-01T00:00:00.000Z" },
    });
  }
  return state;
}
