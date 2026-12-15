import { StorageRepository } from "../src/data/storage-repository";
import { expect, it } from "vitest";
import {
  createInitialState,
  savingsFor,
  parseAppState,
} from "../src/domain/state";
import { migrateToCurrentState } from "../src/domain/migration";
import { businessState } from "../src/sync/state";
import {
  revise,
  simulateSavings,
  validateSavings,
  type SavingsScenario,
  type Schedule,
} from "../src/domain/savings";

function cost(yen: number): Schedule {
  return {
    label: "支払",
    day: 10,
    direction: "expense",
    amount: { mode: "direct", yen },
  };
}
function sample(): SavingsScenario {
  return {
    memberId: "member-self",
    opening: { mode: "manual", date: "2023-12-01", yen: 100 },
    warningYen: 80,
    rules: [
      {
        id: "pay",
        revisions: [
          {
            effectiveFrom: "2023-12",
            isActive: true,
            schedule: {
              label: "給与",
              direction: "income",
              day: 31,
              amount: { mode: "direct", yen: 50 },
            },
          },
        ],
      },
      {
        id: "bill",
        revisions: [
          { effectiveFrom: "2024-04", isActive: false },
          { effectiveFrom: "2024-03", isActive: true, schedule: cost(70) },
          {
            effectiveFrom: "2023-12",
            isActive: true,
            schedule: {
              ...cost(0),
              amount: {
                mode: "breakdown",
                items: [
                  { label: "甲", yen: 20 },
                  { label: "乙", yen: 10 },
                ],
              },
            },
          },
        ],
      },
    ],
    overrides: [{ ruleId: "bill", month: "2024-02", schedule: cost(15) }],
    singles: [
      {
        id: "one",
        label: "単発",
        date: "2024-02-29",
        direction: "expense",
        yen: 60,
      },
    ],
  };
}
function planned() {
  return revise(sample(), "bill", {
    isActive: true,
    effectiveFrom: "2024-01",
    schedule: cost(40),
  }).scenario;
}
it("合成12月〜翌5月の全行・月初・最低日・月末・境界未満を手計算と照合", () => {
  const s = planned(),
    before = structuredClone(s);
  const result = simulateSavings(s, "2024-05");
  expect(
    result.months.map((m) => [
      m.month,
      m.opening,
      m.rows.map((r) => [r.date.slice(8), r.label, r.yen, r.balance]),
      m.minimum,
      m.minimumDate,
      m.closing,
      m.warning,
    ]),
  ).toEqual([
    [
      "2023-12",
      100,
      [
        ["10", "支払", 30, 70],
        ["31", "給与", 50, 120],
      ],
      70,
      "2023-12-10",
      120,
      true,
    ],
    [
      "2024-01",
      120,
      [
        ["10", "支払", 40, 80],
        ["31", "給与", 50, 130],
      ],
      80,
      "2024-01-10",
      130,
      false,
    ],
    [
      "2024-02",
      130,
      [
        ["10", "支払", 15, 115],
        ["29", "単発", 60, 55],
        ["29", "給与", 50, 105],
      ],
      55,
      "2024-02-29",
      105,
      true,
    ],
    [
      "2024-03",
      105,
      [
        ["10", "支払", 70, 35],
        ["31", "給与", 50, 85],
      ],
      35,
      "2024-03-10",
      85,
      true,
    ],
    ["2024-04", 85, [["30", "給与", 50, 135]], 85, "2024-04-01", 135, false],
    ["2024-05", 135, [["31", "給与", 50, 185]], 135, "2024-05-01", 185, false],
  ]);
  expect(s).toEqual(before);
  expect(simulateSavings(s, "2024-05")).toEqual(result);
});
it("元改定と以降の編集は次の予約と月別確定額を保持", () => {
  const s = planned();
  const edit = revise(s, "bill", {
    effectiveFrom: "2024-01",
    isActive: true,
    schedule: cost(5),
  });
  expect(edit.until).toBe("2024-03");
  expect(
    simulateSavings(edit.scenario, "2024-03").months.map((m) => m.rows[0]?.yen),
  ).toEqual([30, 5, 15, 70]);
  expect(
    simulateSavings(s, "2024-03").months.map((m) => m.rows[0]?.yen),
  ).toEqual([30, 40, 15, 70]);
  const stop = revise(s, "bill", { effectiveFrom: "2024-01", isActive: false });
  expect(
    simulateSavings(stop.scenario, "2024-03").months.map((m) => m.rows[0]?.yen),
  ).toEqual([30, 50, 15, 70]);
});
it("基準日までの月次と単発は再計上せず、無イベント月も繰り越す", () => {
  const s = planned();
  s.opening = { mode: "manual", date: "2024-02-29", yen: -1 };
  s.rules = s.rules.filter((r) => r.id !== "pay");
  const { months } = simulateSavings(s, "2024-05");
  expect(months.map((m) => [m.rows.length, m.closing])).toEqual([
    [0, -1],
    [1, -71],
    [0, -71],
    [0, -71],
  ]);
});
it("同日の同種別はIDで固定、同額の最小値は先着、月初も候補", () => {
  const s = sample();
  s.rules = [];
  s.overrides = [];
  s.singles = ["z", "a", "b"].map((id) => ({
    id,
    label: id,
    date: "2023-12-10",
    direction: "expense",
    yen: 0,
  }));
  const m = simulateSavings(s, "2023-12").months[0];
  expect(m?.rows.map((r) => r.id)).toEqual(["a", "b", "z"]);
  expect(m?.minimumDate).toBe("2023-12-01");
  s.singles.reverse();
  expect(simulateSavings(s, "2023-12").months[0]).toEqual(m);
});
it("単発と繰返しは同一IDでも別行、同日なら支出を先に計上", () => {
  const s = sample();
  s.singles = [
    {
      id: "pay",
      date: "2023-12-31",
      label: "臨時",
      direction: "expense",
      yen: 30,
    },
  ];
  expect(
    simulateSavings(s, "2023-12").months[0]?.rows.map((r) => r.balance),
  ).toEqual([70, 40, 90]);
});
it.each([
  ["2023", "28"],
  ["2000", "29"],
  ["2100", "28"],
])("月末丸め %s", (year, last) => {
  const s = sample();
  s.rules = [
    {
      id: "a",
      revisions: [
        {
          effectiveFrom: year + "-02",
          isActive: true,
          schedule: { ...cost(1), day: 31 },
        },
      ],
    },
  ];
  s.overrides = [];
  s.opening = { mode: "manual", date: year + "-02-01", yen: 20 };
  expect(simulateSavings(s, year + "-02").months[0]?.rows[0]?.date).toBe(
    year + "-02-" + last,
  );
});
it("初期1件・旧v10未設定の同一性、自動は対象一致を要求し手動を優先", () => {
  const state = createInitialState();
  const raw = JSON.stringify(state);
  const [s] = savingsFor(state);
  expect(savingsFor(state)).toHaveLength(1);
  expect(JSON.stringify(state)).toBe(raw);
  expect(businessState(raw)).toEqual(state);
  const base = { memberId: s.memberId, date: "2024-01-31", yen: 62 };
  expect(() => simulateSavings(s, "2024-02")).toThrow("手動");
  expect(() =>
    simulateSavings(s, "2024-02", { ...base, memberId: "other" }),
  ).toThrow();
  expect(simulateSavings(s, "2024-02", base).months[1]?.opening).toBe(62);
  expect(simulateSavings(planned(), "2024-02", base).start.yen).toBe(100);
});
it("同期業務JSONで再読込しても同一、派生結果は含まない", () => {
  const state = createInitialState();
  state.savingsScenarios = [planned()];
  const raw = JSON.stringify(state);
  const other = businessState(raw);
  expect(other).toEqual(state);
  expect(simulateSavings(savingsFor(other)[0], "2024-05")).toEqual(
    simulateSavings(planned(), "2024-05"),
  );
  expect(JSON.parse(raw)).toEqual(state);
  expect(() =>
    parseAppState({
      ...state,
      savingsScenarios: [{ ...planned(), memberId: "unknown" }],
    }),
  ).toThrow();
  expect(() => migrateToCurrentState({ ...state, schemaVersion: 9 })).toThrow(
    "旧形式に貯金",
  );
});
it("入力・内訳合計・行直後は安全整数円だけ", () => {
  const s = planned();
  s.opening = {
    mode: "manual",
    date: "2023-12-01",
    yen: Number.MAX_SAFE_INTEGER,
  };
  expect(() => simulateSavings(s, "2023-12")).toThrow();
  s.overrides = [
    {
      ruleId: "bill",
      month: "2023-12",
      schedule: {
        ...cost(0),
        amount: {
          mode: "breakdown",
          items: [
            { label: "甲", yen: Number.MAX_SAFE_INTEGER },
            { label: "乙", yen: 1 },
          ],
        },
      },
    },
  ];
  expect(() => validateSavings([s])).toThrow();
});
const s = sample();
it.each(
  [
    [],
    [s, s],
    [{ ...s, rows: [] }],
    [{ ...s, warningYen: 1.5 }],
    [{ ...s, rules: [...s.rules, ...s.rules] }],
    [{ ...s, overrides: [...s.overrides, ...s.overrides] }],
    [{ ...s, singles: [...s.singles, ...s.singles] }],
    [{ ...s, singles: [{ ...s.singles[0], date: "2023-02-29" }] }],
    [{ ...s, singles: [{ ...s.singles[0], yen: -1 }] }],
    [{ ...s, overrides: [{ ...s.overrides[0], ruleId: "missing" }] }],
    [
      {
        ...s,
        rules: [
          {
            id: "a",
            revisions: [
              { effectiveFrom: "2024-01", isActive: false },
              { effectiveFrom: "2024-01", isActive: true, schedule: cost(1) },
            ],
          },
        ],
        overrides: [],
      },
    ],
    ...[
      { mode: "breakdown", items: [] },
      { mode: "direct", yen: 20, items: [] },
      { mode: "breakdown", items: [{ label: "甲", yen: 20, items: [] }] },
      { mode: "breakdown", yen: 20, items: [{ label: "甲", yen: 20 }] },
    ].map((amount) => [
      {
        ...s,
        overrides: [{ ...s.overrides[0], schedule: { ...cost(20), amount } }],
      },
    ]),
  ].map((value) => ({ value })),
)("不正な保存を拒否 %#", ({ value }) => {
  expect(() => validateSavings(value)).toThrow();
});

it("標準バックアップ・保存・取込でシナリオを保全し、自動開始値は永続化しない", () => {
  const bytes = new Map<string, string>();
  const repo = new StorageRepository({
    getItem: (k) => bytes.get(k) ?? null,
    setItem: (k, v) => {
      bytes.set(k, v);
    },
    removeItem: (k) => {
      bytes.delete(k);
    },
  });
  const state = createInitialState();
  state.savingsScenarios = [planned()];
  repo.save(state);
  expect(repo.load()).toEqual(state);
  const raw = repo.export(state);
  expect(repo.prepareImport(raw).preview).toEqual(state);
  state.savingsScenarios[0].opening = { mode: "auto" };
  const other = businessState(JSON.stringify(state));
  const start = { memberId: "member-self", date: "2023-12-01", yen: 100 };
  expect(simulateSavings(savingsFor(other)[0], "2024-05", start)).toEqual(
    simulateSavings(planned(), "2024-05"),
  );
  expect(other).toEqual(state);
});

it("開始日終了時の残高を初月の最初の最低候補にする", () => {
  const s: SavingsScenario = {
    memberId: "member-self",
    opening: { mode: "manual", date: "2026-05-15", yen: 100000 },
    warningYen: 95000,
    singles: [],
    rules: [],
    overrides: [],
  };
  const may = () => simulateSavings(s, "2026-05").months[0];
  const initial = {
    minimum: 100000,
    minimumDate: "2026-05-15",
    warning: false,
  };
  expect(may()).toMatchObject({ ...initial, rows: [] });
  function add(day: number, direction: "income" | "expense") {
    s.singles.push({
      id: "item" + String(day),
      label: "単発",
      date: "2026-05-" + String(day),
      direction,
      yen: 10000,
    });
  }
  for (const day of [14, 15]) {
    add(day, "expense");
    s.rules.push({
      id: "rule" + String(day),
      revisions: [
        {
          effectiveFrom: "2026-05",
          isActive: true,
          schedule: { ...cost(10000), day },
        },
      ],
    });
  }
  expect(may()).toMatchObject({ ...initial, rows: [] });
  add(16, "income");
  expect(may()).toMatchObject({ ...initial, closing: 110000 });
  add(17, "expense");
  expect(may()).toMatchObject({ ...initial, closing: 100000 });
  add(20, "expense");
  add(21, "income");
  add(22, "expense");
  expect(may()).toMatchObject({
    minimum: 90000,
    minimumDate: "2026-05-20",
    closing: 90000,
    warning: true,
  });
  expect(may()?.rows.map((r) => r.balance)).toEqual([
    110000, 100000, 90000, 100000, 90000,
  ]);
});
