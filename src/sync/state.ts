import type { AppState } from "../domain/state";
import { StorageRepository } from "../data/storage-repository";
import { comparableJson } from "../data/file-storage";

export const limit = 1_999_000;
const parser = new StorageRepository({
  getItem: () => null,
  setItem() {
    throw Error();
  },
  removeItem() {
    throw Error();
  },
});
export function businessState(payload: string) {
  if (new TextEncoder().encode(payload).length > limit) throw new RangeError();
  const state = parser.inspectSaved(payload);
  const raw = JSON.parse(payload) as AppState;
  // Permit only the ratio normalization already validated by parseBudget.
  Reflect.deleteProperty(raw.budget, "globalSelfShareBasisPoints");
  Reflect.deleteProperty(raw.budget, "selfSharePercent");
  raw.budget.burdenRatioBps = state.budget.burdenRatioBps;
  raw.budget.burdenRatioAdopted = state.budget.burdenRatioAdopted;
  if (!Object.hasOwn(raw.budget, "simpleMonthlyExpenseEdited")) {
    raw.budget.simpleMonthlyExpenseEdited = false;
  }
  if (
    comparableJson(JSON.stringify(state)) !==
    comparableJson(JSON.stringify(raw))
  )
    throw Error("業務データの形式を確認してください。");
  return state;
}
export type Current = {
  contractVersion?: 2;
  revision: number;
  payload: string;
  savedAt: string;
  history: number[];
  operation?: SyncOperation;
};

export type SyncOperation = { id: string; revision: number };

export function validOperationId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      id,
    )
  );
}
