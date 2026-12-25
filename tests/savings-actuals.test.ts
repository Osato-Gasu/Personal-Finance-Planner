import { it, expect } from "vitest";
import {
  changeActual,
  forecastCash,
  latestActual,
  preserveCurrentMonths,
  readLegacyActuals,
} from "../src/domain/savings-actuals";
import { createInitialState, savingsFor } from "../src/domain/state";
import { simulateSavings } from "../src/domain/savings";
import { resolveStart } from "../src/domain/savings-import";
import { businessState } from "../src/sync/state";
import { appStateToLocalFirstDocument as doc } from "../src/sync/local-first-projection";
import {
  computeDomainDiffs,
  mergeDocuments3Way,
} from "../src/app/web/local-first/merge-3way";
import { applyDomainDiffsToAppState } from "../src/sync/diff-api";
import { syntheticHistory } from "./fixtures/migration";
const owner = "member-self",
  march = "2026-03",
  april = "2026-04";
it("TASK-201 starts only after the latest actual and rolls back through zero to the original forecast", () => {
  const state = createInitialState(),
    [s] = savingsFor(state);
  s.opening = { mode: "manual", date: "2026-02-28", yen: 500 };
  s.singles = [
    {
      id: "a",
      date: "2026-03-02",
      direction: "income",
      label: "給与",
      yen: 300,
    },
    {
      id: "b",
      date: "2026-04-02",
      direction: "income",
      label: "給与",
      yen: 10000,
    },
  ];
  const table = simulateSavings(s, "2026-05").months;
  let next = state;
  for (const [month, value, expected] of [
    [march, 0, 10000],
    [march, 30, 10030],
    [april, 0, 0],
    [march, 75, 0],
    [april, null, 10075],
    [march, null, 10800],
  ] as const) {
    next = changeActual(next, owner, month, value);
    const shifted = forecastCash(
      table,
      latestActual(next.savingsActuals?.[0]),
      1,
    );
    expect(shifted.at(-1)?.closing).toBe(expected);
    expect(shifted[1]).toEqual(table[1]);
  }
  expect(table.at(-1)?.closing).toBe(10800);
});
it("TASK-201 reads active cash only, preserves history and never remigrates a cleared month", () => {
  const empty = createInitialState();
  expect(readLegacyActuals(empty, owner, []).next).toBe(empty);
  const old = syntheticHistory(),
    copy = structuredClone(old);
  const first = readLegacyActuals(old, owner, []);
  expect(first.eligible).toBe(1);
  expect(first.next.savingsActuals?.[0]?.months).toEqual({ "2026-01": 135 });
  const cleared = changeActual(first.next, owner, "2026-01", null);
  const restored = businessState(JSON.stringify(cleared));
  expect(readLegacyActuals(restored, owner, []).next).toBe(restored);
  expect(restored.monthEnds).toEqual(copy.monthEnds);
  expect(resolveStart(restored, savingsFor(restored)[0])).toMatchObject({
    yen: 135,
  });
  expect(latestActual(restored.savingsActuals?.[0])).toBeUndefined();
  const row = old.monthEnds?.[0];
  if (!row) throw Error();
  const active = row.revisions.find((r) => r.id === row.activeId);
  if (!active) throw Error();
  active.values.cash.yen = 0;
  expect(
    readLegacyActuals(old, owner, []).next.savingsActuals?.[0]?.months[
      "2026-01"
    ],
  ).toBe(0);
  active.values.cash.confirmed = false;
  expect(readLegacyActuals(old, owner, []).held).toBe(1);
  expect(() =>
    readLegacyActuals({ ...old, monthEnds: [row, row] }, owner, []),
  ).toThrow();
  expect(() => readLegacyActuals(old, "other", [])).toThrow();
});
it("TASK-201 keeps explicit zero, merges missing clears once and never transfers them by role", () => {
  const old = changeActual(
    changeActual(syntheticHistory(), owner, march, 0),
    owner,
    april,
    null,
  );
  const partner = old.members.find((m) => m.role === "partner");
  if (!partner) throw Error();
  partner.id = "previous-partner";
  for (const target of old.incomeTargets)
    if (target.memberId === "member-partner") target.memberId = partner.id;
  const other = changeActual(syntheticHistory(), "member-partner", march, null);
  expect(preserveCurrentMonths(old, other)).toBe(old);
  const current = changeActual(
    changeActual(other, owner, march, null),
    owner,
    "2026-01",
    null,
  );
  const merged = preserveCurrentMonths(old, current);
  expect(businessState(JSON.stringify(merged)).savingsActuals).toEqual([
    {
      memberId: owner,
      months: { [march]: 0 },
      cleared: { [april]: true, "2026-01": true },
    },
  ]);
  expect(preserveCurrentMonths(merged, current)).toBe(merged);
  expect(readLegacyActuals(merged, owner, []).eligible).toBe(0);
  expect(old.savingsActuals?.[0]?.cleared).toEqual({ [april]: true });
  expect(() =>
    businessState(
      JSON.stringify(changeActual(old, "member-partner", march, null)),
    ),
  ).toThrow("対象者");
});

it("TASK-201 merges only monthly paths, including deletes in both orders", () => {
  const base = changeActual(createInitialState(), owner, march, 55);
  const deleted = doc(changeActual(base, owner, march, null));
  const zero = doc(changeActual(base, owner, march, 0));
  const other = doc(changeActual(base, owner, april, 23));
  for (const [local, remote, expected] of [
    [deleted, zero, {}],
    [zero, deleted, { [march]: 0 }],
    [other, deleted, { [april]: 23 }],
    [deleted, other, { [april]: 23 }],
  ] as const) {
    const result = mergeDocuments3Way(doc(base), local, remote, true);
    expect(result.conflicts).toEqual([]);
    const diffs = computeDomainDiffs(doc(base), result.merged);
    expect(
      diffs
        .map((d) => d.path)
        .every((p) => p.startsWith("assumptions.savingsSim.actual:")),
    ).toBe(true);
    const applied = applyDomainDiffsToAppState(base, diffs, []);
    expect(applied.ok && applied.nextState.savingsActuals?.[0]?.months).toEqual(
      expected,
    );
  }
});
