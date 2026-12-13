import { it, expect } from "vitest";
import { decode, resolveView, type Session } from "../src/app/web/view";
import { session } from "../src/app/web/session";

const confirmed = {
  revision: 1,
  syncedAt: "2026-12-13T02:00:00.000Z",
  balance: 123,
};
function setup() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  } as unknown as Storage;
  const source: Session = {
    synthetic: true,
    read: () => ({ state: "verified", confirmed }),
  };
  return { data, storage, source };
}
it("通常版は合成副本が残っていても表示しない", () => {
  const { source, storage } = setup();
  resolveView(source, true, storage, "enable");
  for (const online of [true, false])
    expect(
      resolveView(session, online, storage, "enable").snapshot,
    ).toBeUndefined();
});
it("既定オフ、明示有効化、確定の更新と切断中の読取、解除", () => {
  const { source, storage, data } = setup();
  resolveView(source, true, storage);
  expect(data.size).toBe(0);
  expect(resolveView(source, false, storage, "enable").snapshot).toBeNull();
  resolveView(source, true, storage, "enable");
  const next = { ...confirmed, revision: 2, balance: 456 };
  source.read = () => ({ state: "verified", confirmed: next });
  resolveView(source, true, storage);
  source.read = () => {
    throw Error("offline");
  };
  expect(resolveView(source, false, storage).snapshot).toEqual(next);
  resolveView(source, false, storage, "disable");
  expect(data.size).toBe(0);
});
for (const state of ["unknown", "signedOut", "denied"] as const)
  it("接続中は副本を表示しない " + state, () => {
    const { source, storage, data } = setup();
    resolveView(source, true, storage, "enable");
    source.read = () => ({ state });
    expect(resolveView(source, true, storage).snapshot).toBeUndefined();
    expect(data.size).toBe(state === "unknown" ? 1 : 0);
  });
for (const value of [
  "{",
  "null",
  JSON.stringify({ ...confirmed, balance: 1.5 }),
  JSON.stringify({ ...confirmed, syncedAt: "bad" }),
  JSON.stringify({ ...confirmed, revision: 0 }),
])
  it("破損副本を拒否 " + value, () => {
    expect(decode(value)).toBeNull();
  });
