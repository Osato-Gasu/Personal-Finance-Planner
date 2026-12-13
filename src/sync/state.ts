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
  if (comparableJson(JSON.stringify(state)) !== comparableJson(payload))
    throw Error("業務データの形式を確認してください。");
  return state;
}
export type Current = {
  revision: number;
  payload: string;
  savedAt: string;
  history: number[];
};
