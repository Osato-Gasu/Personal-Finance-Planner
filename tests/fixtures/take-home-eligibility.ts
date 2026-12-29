import type { AppState } from "../../src/domain/state";
import { resolveIncomeTarget } from "../../src/domain/linked-value";
import {
  resolveCurrentTakeHomeContext,
  type CurrentTakeHomeOptions,
} from "../../src/domain/take-home-current-context";

/** The fixture explicitly confirms the employment and coverage of this input. */
export function confirmedTakeHomeOptions(
  state: Readonly<AppState>,
  date: string | null,
  options: CurrentTakeHomeOptions = {},
): CurrentTakeHomeOptions {
  const { eligibility } = resolveCurrentTakeHomeContext(state, date, options);
  return {
    ...options,
    ...(eligibility
      ? {
          eligibility: {
            scope: eligibility.scope,
            oneEmployerFullYear: true,
            salaryIncomeOnly: true,
            coveredByModel: true,
          },
        }
      : {}),
  };
}

export function resolveConfirmedTakeHomeContext(
  state: Readonly<AppState>,
  date: string | null,
  options?: CurrentTakeHomeOptions,
) {
  return resolveCurrentTakeHomeContext(
    state,
    date,
    confirmedTakeHomeOptions(state, date, options),
  );
}

export function resolveConfirmedIncomeTarget(
  state: Readonly<AppState>,
  targetId: string,
  date: string,
) {
  return resolveIncomeTarget(
    state,
    targetId,
    date,
    undefined,
    confirmedTakeHomeOptions(state, date),
  );
}
