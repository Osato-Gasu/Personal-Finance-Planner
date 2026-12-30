import { confirmedTakeHomeOptions } from "./fixtures/take-home-eligibility";
import {
  monthlyHomeAllocation,
  showDevice,
  showHome,
} from "../src/app/web/home-view";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createInitialState,
  parseAppState,
  reduceState,
  type AppState,
} from "../src/domain/state";
import { calculateBudgetSummary } from "../src/domain/budget";
import {
  calculateNisaSavings,
  validateNisaLink,
} from "../src/domain/cashflow-nisa-projection";
import { initialSavings, simulateSavings } from "../src/domain/savings";
import { adopt, sources } from "../src/domain/savings-import";
import { changeActual } from "../src/domain/savings-actuals";
import {
  emptyCashflow,
  linkedNisaPlan,
  projectRepayment,
  type CashflowState,
} from "../src/domain/cashflow";
import {
  deriveScheduledBudget,
  saveUpstreamSchedule,
} from "../src/domain/cashflow-sources";
import {
  calculateSourceSavings,
  confirmSourceLink,
  validateSavingsLinkChange,
} from "../src/domain/cashflow-projection";
import { adultNisaRule2024 } from "../src/rules/jp/nisa/rules-2024";
import {
  projectNisaCash,
  type NisaCashPlan,
} from "../src/domain/nisa-cashflow";
import { modelRows } from "../src/modules/initial-projection";
import { showSavings } from "../src/app/web/savings-view";
import { showNisaPlans } from "../src/app/web/nisa-plans-view";
import { showRepaymentPlans } from "../src/app/web/repayment-plans-view";
import {
  activeCashflow,
  modelDebt,
  single,
  household,
} from "../src/app/web/plan-display";
import {
  plannedMonths,
  type MonthlyProjection,
} from "../src/app/web/monthly-forecast";
import type { SavingsScenario } from "../src/domain/savings";
import { putLivingChange } from "../src/app/web/savings-plans";
import type { PayrollPlan } from "../src/domain/payroll";

// Minimal DOM for driving the production renderers and their input handlers.
function required<T>(v: T | null | undefined): T {
  if (v === undefined || v === null) throw Error("missing fixture");
  return v;
}
class NodeStub {
  children: NodeStub[] = [];
  parentElement?: NodeStub;
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  style = {};
  classList = { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() };
  className = "";
  textContent = "";
  value = "";
  id = "";
  hidden = false;
  open = false;
  isConnected = true;
  type = "";
  checked = false;
  onclick?: () => void;
  onchange?: () => void;
  oninput?: () => void;
  onblur?: () => void;
  listeners = new Map<string, ((e: { target: NodeStub }) => void)[]>();
  constructor(public tag: string) {}
  prepend(...nodes: (NodeStub | string)[]) {
    const existing = this.children.slice();
    this.replaceChildren();
    this.append(...nodes, ...existing);
  }
  append(...nodes: (NodeStub | string)[]) {
    for (const value of nodes) {
      const child =
        typeof value === "string"
          ? Object.assign(new NodeStub("text"), { textContent: value })
          : value;
      child.remove();
      child.parentElement = this;
      this.children.push(child);
    }
  }
  remove() {
    if (this.parentElement)
      this.parentElement.children = this.parentElement.children.filter(
        (c) => c !== this,
      );
  }
  replaceChildren(...nodes: NodeStub[]) {
    this.children = [];
    this.append(...nodes);
  }
  setAttribute(key: string, value: string) {
    this.attrs[key] = value;
  }
  removeAttribute(key: string) {
    Reflect.deleteProperty(this.attrs, key);
  }
  get valueAsNumber() {
    return this.value === "" ? NaN : Number(this.value);
  }
  get options() {
    return this.children;
  }
  add(value: NodeStub) {
    this.append(value);
    if (this.children.length === 1) this.value = value.value;
  }
  addEventListener(key: string, fn: (e: { target: NodeStub }) => void) {
    const f = this.listeners.get(key) ?? [];
    f.push(fn);
    this.listeners.set(key, f);
  }
  finish() {
    this.emit("change");
    this.emit("focusout");
  }
  emit(key: string) {
    if (key === "change") this.onchange?.();
    if (key === "input") this.oninput?.();
    this.bubble(key, this);
  }
  bubble(key: string, target: NodeStub) {
    for (const fn of this.listeners.get(key) ?? []) fn({ target });
    this.parentElement?.bubble(key, target);
  }
  querySelector() {
    return null;
  }
  scrollIntoView() {}
  focus() {}
  select() {}
  closest() {
    return null;
  }
  all(): NodeStub[] {
    return [this, ...this.children.flatMap((n) => n.all())];
  }
  find(title: string) {
    const n = this.all().find(
      (n) => n.textContent === title || n.attrs["aria-label"] === title,
    );
    if (!n) throw Error("missing " + title + ": " + this.text().slice(0, 400));
    return n;
  }
  text() {
    return this.all()
      .map((n) => n.textContent)
      .join(" ");
  }
  get root() {
    return this as unknown as HTMLElement;
  }
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-05T04:00:00Z"));
  vi.stubGlobal("document", {
    createElement: (tag: string) => new NodeStub(tag),
    createElementNS: (_: string, tag: string) => new NodeStub(tag),
  });
  vi.stubGlobal(
    "Option",
    class extends NodeStub {
      constructor(label: string, value: string) {
        super("option");
        this.textContent = label;
        this.value = value;
      }
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const memberId = "member-self";
const opening = { date: "2026-12-31", yen: 100000 };
const jan = "2027-01",
  feb = "2027-02";
function setup(amounts = [3000, 7000]) {
  const state = createInitialState();
  const [scenario] = initialSavings(memberId);
  scenario.opening = { mode: "manual", ...opening };
  state.savingsScenarios = [scenario];
  state.budget.mode = "detailed";
  for (const [i, row] of modelRows(state).slice(0, amounts.length).entries()) {
    state.budget.categories.push(row.category);
    state.budget.items.push({
      ...row.item,
      origin: "actual",
      id: "e" + String(i),
      amountYen: amounts[i] ?? 0,
    });
  }
  return state;
}
const item = (num = 4000, id = "e0", from = jan, den = 1) => ({
  expenseId: id,
  appliesFromMonth: from,
  monthlyYen: { num: BigInt(num), den: BigInt(den) },
});
function input(state: AppState, expenses = [item()]): MonthlyProjection {
  const scenario = state.savingsScenarios?.[0];
  if (!scenario) throw Error();
  return {
    memberId,
    scenario,
    expenses,
    expenseIds: new Set(["e0", "e1", "e2"]),
  };
}

it.each([
  [3000, 1, 1, 3000],
  [9000, 3, 1, 3000],
  [24000, 12, 1, 2000],
  [6000, 3, 2, 4000],
  [3000, 1, 2, 6000],
])(
  "uses the saved amount per occurrence and saved monthly cycle %#",
  (amount, cycleValue, occurrencesPerCycle, expected) => {
    const state = setup([amount]);
    Object.assign(required(state.budget.items[0]), {
      cycleUnit: "month",
      cycleValue,
      occurrencesPerCycle,
      scope: "self",
    });
    expect(
      calculateBudgetSummary(parseAppState(state), null).self.expenseYen,
    ).toBe(expected);
  },
);

it("uses the stored simple monthly amount and requires a detailed cycle", () => {
  const state = setup([6000]);
  const budget = state.budget;
  budget.mode = "simple";
  budget.simpleMonthlyExpenseEdited = true;
  budget.simpleMonthlyExpenseYen = 4321;
  budget.burdenRatioAdopted = true;
  budget.burdenRatioBps = 2500;
  expect(
    calculateBudgetSummary(parseAppState(state), null).self.expenseYen,
  ).toBe(1080);
  const { cycleValue, ...missingCycle } = required(budget.items[0]);
  expect(cycleValue).toBe(1);
  const malformed = {
    ...state,
    budget: { ...budget, mode: "detailed", items: [missingCycle] },
  };
  expect(() => parseAppState(malformed)).toThrow(/cycleValue/);
});

it("reads a legacy zero-yen expense and rejects an explicit cycle change", () => {
  const state = setup([0]);
  const legacy = required(state.budget.items[0]);
  legacy.cycleUnit = "week";
  expect(required(parseAppState(state).budget.items[0]).amountYen).toBe(0);
  expect(() =>
    reduceState(state, {
      type: "update-expense",
      itemId: legacy.id,
      amountUpdate: { kind: "unchanged" },
      changes: { cycleUnit: "month", cycleValue: 3 },
    }),
  ).toThrow(/1回あたり出費を1円以上/);
  expect(legacy).toMatchObject({ cycleUnit: "week", amountYen: 0 });
});
function table(state: AppState, context?: MonthlyProjection) {
  const root = new NodeStub("root");
  const save = vi.fn(async () => {});
  showSavings(root.root, state, null, null, save, false, undefined, context);
  expect(save).not.toHaveBeenCalled();
  const rows = root
    .find("貯金表")
    .all()
    .filter((r) => r.tag === "tr");
  expect(rows[0]?.children.map((c) => c.textContent)).toEqual([
    "年月",
    "収入",
    "支出",
    "予測残高",
    "実績残高",
  ]);
  expect(root.find("計算条件").parentElement?.open).toBe(false);
  return (key = jan) => {
    const row = rows.find((r) => r.children[0]?.textContent.startsWith(key));
    if (!row) throw Error(key + " " + root.text().slice(0, 250));
    const amounts = row.children
      .slice(1, 4)
      .map((c) => Number(c.textContent.replaceAll(",", "")));
    return {
      row,
      save,
      income: amounts[0],
      expense: amounts[1],
      closing: amounts[2],
    };
  };
}
function aggregate() {
  const state = setup();
  const [s] = required(state.savingsScenarios);
  const source = sources(state, s).find((s) => s.kind === "budget");
  if (!source) throw Error();
  state.savingsScenarios = [adopt(s, source, jan, 10).scenario];
  return state;
}
it.each([
  [[], 10000],
  [[item()], 11000],
  [[item(0)], 7000],
  [[item(4000, "e2")], 14000],
  [[item(), item()], 11000],
  [[item(), item(0)], 10000],
  [[item(-1)], 10000],
  [[item(1, "unknown")], 10000],
  [[item(1, "e0", jan, 0)], 10000],
  [[item(1, "e0", "2027-13")], 10000],
  [[item(1, "e0", jan, 3), item(1, "e1", jan, 3)], 1],
] as const)(
  "uses adopted expense IDs and rounds the total once %#",
  (changes, total) => {
    const state = aggregate();
    const before = structuredClone(state);
    const result = table(state, input(state, [...changes]))();
    expect(result.expense).toBe(total);
    expect(result.closing).toBe(100000 - total);
    expect(state).toEqual(before);
  },
);
it("does not derive evidence for a serialized aggregate, foreign owner or another scenario", () => {
  const state = aggregate();
  const old = structuredClone(state);
  for (const [target, context] of [
    [old, input(old)],
    [state, { ...input(state), memberId: "other" }],
    [state, input(old)],
  ] as const)
    expect(table(target, context)()).toMatchObject({
      expense: 10000,
      closing: 90000,
    });
});
function scheduled() {
  const state = setup([4000]);
  const [s] = required(state.savingsScenarios);
  const schedule = deriveScheduledBudget(
    state,
    memberId,
    jan,
    new Map([["initial-category-0", jan + "-21"]]),
    "schedule",
    "v1",
  );
  const data = saveUpstreamSchedule(emptyCashflow, schedule);
  state.cashflow = confirmSourceLink(
    state,
    s,
    opening,
    data,
    [schedule],
    jan + "-05",
  );
  return state;
}
it("TASK-206 retains an approved dated budget when changing the imported monthly amount", () => {
  const state = setup([4000]);
  const initial = required(state.savingsScenarios)[0];
  const base = adopt(
    initial,
    { kind: "budget", id: memberId, yen: 4000 },
    jan,
    18,
  ).scenario;
  const scheduled = deriveScheduledBudget(
    state,
    memberId,
    feb,
    new Map([["initial-category-0", feb + "-21"]]),
    "schedule",
    "v1",
  );
  const approvals = confirmSourceLink(
    state,
    base,
    opening,
    saveUpstreamSchedule(emptyCashflow, scheduled),
    [scheduled],
    jan + "-05",
  );
  const next = putLivingChange(base, required(base.rules[0]), feb, 5000);
  expect(() =>
    validateSavingsLinkChange(base, next, approvals, opening),
  ).not.toThrow();
  expect(
    calculateSourceSavings(next, "2027-03", opening, approvals)
      .cash.months.slice(1)
      .map((m) => m.rows.map((r) => [r.date, r.yen])),
  ).toEqual([
    [[jan + "-18", 4000]],
    [[feb + "-21", 4000]],
    [["2027-03-18", 5000]],
  ]);
});
it("only blocks actual postings of the selected version and requires evidence of disjointness", () => {
  const state = scheduled();
  const other = item(4000, "e1");
  expect(table(state, input(state))()).toMatchObject({
    expense: 4000,
    closing: 96000,
  });
  expect(table(state, input(state, [other]))()).toMatchObject({
    expense: 8000,
    closing: 92000,
  });
  const old = structuredClone(state);
  const get = table(old, input(old, [other]));
  expect(get()).toMatchObject({ expense: 4000, closing: 96000 });
  expect(get(feb)).toMatchObject({ expense: 4000, closing: 92000 });
  delete old.cashflow?.link;
  expect(table(old, input(old))()).toMatchObject({
    expense: 4000,
    closing: 96000,
  });
});
it("leaves formal non-monthly payment conversion blocked without blocking a projected amount", () => {
  const state = setup([6000]);
  Object.assign(required(state.budget.items[0]), {
    cycleValue: 3,
    occurrencesPerCycle: 2,
  });
  expect(() =>
    deriveScheduledBudget(state, memberId, jan, new Map(), "s", "v"),
  ).toThrow("推定できない");
  expect(table(state, input(state))()).toMatchObject({
    expense: 4000,
    closing: 96000,
  });
});
it("anchors at the latest zero, ignores past dates and carries only the latest eligible amount", () => {
  const state = changeActual(setup(), memberId, feb, 0);
  const get = table(state, input(state, [item(4500, "e0", "2027-04"), item()]));
  expect(get()).toMatchObject({ expense: 0, closing: 100000 });
  expect(get(feb)).toMatchObject({
    expense: 0,
    closing: 100000,
    row: { className: "recorded" },
  });
  expect(get("2027-03")).toMatchObject({ expense: 4000, closing: -4000 });
  expect(get("2027-04")).toMatchObject({ expense: 4500, closing: -8500 });
  const cleared = changeActual(state, memberId, feb, null);
  expect(table(cleared, input(cleared))(feb)).toMatchObject({
    expense: 4000,
    closing: 92000,
  });
});
it("uses the inline actual editor including zero and leaves other rows unchanged", () => {
  const state = setup();
  const { row, save } = table(state)();
  const field = row.find(jan + " 月末残高（円）");
  expect(field.value).toBe("");
  field.onblur?.();
  expect(save).not.toHaveBeenCalled();
  field.value = "-1";
  field.emit("input");
  field.onblur?.();
  expect(field.attrs["aria-invalid"]).toBe("true");
  expect(save).not.toHaveBeenCalled();
  field.value = "0";
  field.emit("input");
  expect(save).not.toHaveBeenCalled();
  field.onblur?.();
  expect(save).toHaveBeenCalledWith(jan, 0);
});
it("keeps the dated ledger and daily minimum, respects current and requested months", () => {
  const state = aggregate(),
    [s] = required(state.savingsScenarios);
  const months = simulateSavings(s, "2027-04").months;
  expect(plannedMonths(months, s, emptyCashflow, jan, undefined)).toBe(months);
  for (const [now, from] of [
    [jan, feb],
    [feb, jan],
  ] as const) {
    const result = plannedMonths(
      months,
      s,
      emptyCashflow,
      now,
      undefined,
      input(state, [item(4000, "e0", from)]),
    );
    expect(result[1]).toEqual(months[1]);
    expect(result[2]?.closing).toBe(79000);
    expect(result[3]?.closing).toBe(68000);
    expect(result[2]?.rows).toBe(months[2]?.rows);
    expect(result[2]?.minimum).toBe(months[2]?.minimum);
  }
});

it.each([
  { current: "2027-05", from: jan, anchor: feb, applies: true },
  { current: jan, from: "2027-05", anchor: feb, applies: true },
  { current: jan, from: jan, anchor: "2027-04", applies: true },
  { current: "2027-05", from: undefined, anchor: undefined, applies: true },
  { current: jan, from: "2027-06", anchor: "2027-04", applies: false },
  { current: "2027-06", from: jan, anchor: undefined, applies: false },
  { current: jan, from: jan, anchor: "2027-05", applies: false },
])(
  "uses the latest start and includes the final existing month %#",
  ({ current, from, anchor, applies }) => {
    const state = setup([]);
    const [scenario] = required(state.savingsScenarios);
    const months = simulateSavings(scenario, "2027-05").months;
    const { monthlyYen } = item(1, "e0", jan, 3);
    const expenses = ["e0", "e1"].map((id) => ({
      expenseId: id,
      monthlyYen,
      ...(from === undefined ? {} : { appliesFromMonth: from }),
    }));
    const result = plannedMonths(
      months,
      scenario,
      emptyCashflow,
      current,
      anchor,
      { ...input(state), expenses },
    );
    expect(result.slice(0, -1)).toEqual(months.slice(0, -1));
    expect(result.at(-1)).toMatchObject({
      month: "2027-05",
      closing: opening.yen - (applies ? 1 : 0),
    });
    expect(result).toHaveLength(months.length);
  },
);

const basis = { ...opening, yen: 1000 };
const zero = { marketYen: 0, bookYen: 0, boughtYen: 0, waitingYen: 0 };
const plan: NisaCashPlan = {
  id: "A-plan",
  memberId,
  version: "v1",
  name: "現行",
  resident: true,
  birthDate: "1990-01-01",
  cutoff: basis.date,
  targetMonth: feb,
  ruleId: adultNisaRule2024.metadata.id,
  rates: {
    annualReturnBasisPoints: 0,
    annualFeeBasisPoints: 0,
    annualInflationBasisPoints: 0,
  },
  opening: {
    tsumitate: { ...zero, marketYen: 500, bookYen: 400 },
    growth: zero,
  },
  orders: [
    {
      id: "A",
      kind: "buy",
      date: jan + "-05",
      cadence: "once",
      timing: "beginning",
      bucket: "tsumitate",
      yen: 100,
    },
    {
      id: "B",
      kind: "buy",
      date: jan + "-20",
      cadence: "once",
      timing: "end",
      bucket: "growth",
      yen: 200,
    },
    { id: "S", kind: "sell", date: feb + "-28", bucket: "tsumitate", yen: 50 },
  ],
};
function nisaState() {
  const state = setup();
  required(state.members[0]).birthDate = plan.birthDate;
  required(state.savingsScenarios)[0].opening = { mode: "manual", ...basis };
  state.cashflow = {
    ...emptyCashflow,
    nisaPlans: [plan],
    nisaLink: {
      memberId,
      opening: basis,
      planId: plan.id,
      version: plan.version,
      noDebtConfirmed: true,
      offsets: [],
    },
  };
  return state;
}
function simpleNisaState() {
  const state = nisaState();
  required(state.cashflow).nisaPlans = [
    {
      ...plan,
      targetMonth: "2027-12",
      opening: {
        tsumitate: { ...zero, marketYen: 500, bookYen: 500 },
        growth: zero,
      },
      orders: [],
    },
  ];
  return state;
}

it("TASK-214 retains the adopted original when the four fields cannot reproduce it", () => {
  const state = nisaState();
  const current = structuredClone(required(state.cashflow?.nisaPlans?.[0]));
  current.rates.annualFeeBasisPoints = 25;
  required(state.cashflow).nisaPlans = [current];
  const before = structuredClone(state);
  const root = new NodeStub("root");
  const commit = vi.fn();
  showNisaPlans(root.root, state, commit);
  expect(root.text()).toContain(
    "採用中の計画は、現在の4項目では編集できません。",
  );
  expect(root.text()).toContain(
    required(projectNisaCash(current).points.at(-1)).marketYen.toLocaleString(
      "ja-JP",
    ) + "円",
  );
  const opening = control(root, "開始時評価額（円）");
  opening.value = "650";
  opening.emit("input");
  opening.finish();
  expect(commit).not.toHaveBeenCalled();
  expect(state).toEqual(before);
});
it("TASK-210: 積立期間年 must be a whole 1-100 year integer and never auto-saves on mount", () => {
  const state = simpleNisaState();
  const root = new NodeStub("root"),
    save = vi.fn();
  showNisaPlans(root.root, state, save);
  const period = control(root, "積立期間年");
  period.value = "0";
  period.finish();
  expect(save).not.toHaveBeenCalled();
  expect(root.text()).toContain("積立期間年は1〜100の整数");
  expect(state.cashflow?.nisaPlans).toEqual(
    simpleNisaState().cashflow?.nisaPlans,
  );
});
it("ranks formal, real timestamps and canonical IDs after version resolution", () => {
  const a = { id: "A", updatedAt: "bad" },
    b = { id: "B", updatedAt: "2026-12-25T00:00:00+09:00" },
    c = { id: "C", updatedAt: "2026-12-24T16:00:00Z" };
  expect(single([c, b, a])).toEqual([c]);
  expect(single([a, b, c])).toEqual([c]);
  expect(single([b, c, { ...a, formal: true }])[0]?.id).toBe("A");
  const state = nisaState();
  required(state.cashflow).nisaPlans = [
    plan,
    { ...plan, id: "0", version: "1" },
    { ...plan, id: "0", version: "2" },
    { ...plan, id: "!", memberId: "partner" },
  ];
  const before = structuredClone(state);
  const { visible, nisa, hidden } = activeCashflow(state);
  expect(nisa?.version).toBe("2");
  expect(hidden).toBe(true);
  expect(visible.nisaLink).toBeNull();
  expect(table(state)().closing).toBe(1000);
  expect(state).toEqual(before);
});
it("TASK-210: shows NISA and debt at their OFF default without the 未利用/オンにする labels, and never publishes on mount or focus", () => {
  const state = createInitialState();
  required(state.members[0]).birthDate = plan.birthDate;
  const before = structuredClone(state);
  const write = vi.fn();
  const root = new NodeStub("root");
  showNisaPlans(root.root, state, write);
  expect(control(root, "毎月積立額（円）").value).toBe("0");
  expect(root.text()).not.toContain("未利用");
  expect(root.text()).not.toContain("オンにする");
  const debt = new NodeStub("root");
  showRepaymentPlans(debt.root, state, write);
  expect(debt.text()).toContain("借入先は登録されていません（返済月額 0円）");
  expect(debt.all().some((node) => node.className === "loan-row")).toBe(false);
  debt.find("＋ 借入先を追加").onclick?.();
  expect(control(debt, "開始元本（円）").value).toBe("0");
  expect(debt.text()).not.toContain("未利用");
  expect(debt.text()).not.toContain("オンにする");
  expect(debt.text()).toContain("借入先なし");
  expect(debt.find("臨時返済").parentElement?.open).toBe(false);
  expect(debt.find("返済スケジュール表").parentElement?.open).toBe(false);
  control(debt, "年利（%）").emit("focusout");
  control(root, "毎月積立額（円）").emit("focusout");
  expect(state).toEqual(before);
  expect(write).not.toHaveBeenCalled();
});
it("TASK-210: shows 借入先なし when a formal repayment plan has zero loans", () => {
  const state = {
    ...createInitialState(),
    cashflow: {
      ...emptyCashflow,
      repaymentPlans: [{ ...modelDebt(memberId), id: "r1", loans: [] }],
    },
  };
  const root = new NodeStub("root");
  showRepaymentPlans(root.root, state, vi.fn());
  expect(root.text()).toContain("借入先なし");
});
it("uses one current loan list and appends a version without dropping older data", () => {
  const state = setup(),
    current = repaymentFixture("b", "v2");
  const plans = [
    { ...current, id: "z", name: "old" },
    { ...current, version: "v1" },
    current,
  ];
  state.cashflow = { ...emptyCashflow, repaymentPlans: plans };
  const root = new NodeStub("root"),
    save = vi.fn<(c: CashflowState) => void>();
  showRepaymentPlans(root.root, state, save);
  const amount = control(root, "毎月の返済設定額（円）");
  amount.value = "";
  amount.finish();
  expect(save).not.toHaveBeenCalled();
  amount.value = "35000";
  amount.emit("input");
  expect(root.text()).toContain("35,000円");
  amount.finish();
  const saved = required(save.mock.calls[0])[0];
  expect(saved.repaymentPlans.slice(0, -1)).toEqual(plans);
  expect(saved.repaymentPlans.at(-1)?.loans[0]?.monthly).toBe(35000);
  expect(saved.link).toBeUndefined();
});

it("keeps the home figures in step with the actual owner and the approved plan, with recovery folded", () => {
  const state = nisaState();
  const previous = required(state.cashflow);
  previous.nisaPlans = [plan, { ...plan, version: "v2", orders: [] }];
  const before = structuredClone(state);
  const root = new NodeStub("root");
  const history = showHome(root.root, state);
  expect(history.open).toBe(false);
  const links = root
    .all()
    .filter((n) => n.tag === "a")
    .map((n) => n.text());
  expect(links).toEqual([
    expect.stringContaining("月手取り"),
    expect.stringContaining("生活費"),
    expect.stringContaining("月の余り"),
    expect.stringContaining("NISA積立月額 0円"),
    expect.stringContaining("定例返済月額 0円"),
    expect.stringContaining("配分後の貯金額"),
  ]);
  expect(root.text()).not.toContain("表示名");
  expect(state).toEqual(before);
});
function withManualForecastIncome() {
  const state = createInitialState();
  state.budgetIncomePolicies = [];
  required(state.incomeTargets[0]).manualYen = 300_000;
  return state;
}
it("keeps the household forecast intact with a rejected monthly source and after a zero balance", () => {
  const state = withManualForecastIncome();
  const budget = household(state);
  const ctx = {
    memberId,
    scenario: undefined,
    expenseIds: new Set(["x"]),
    expenses: [item(4000, "unknown")],
  };
  expect(table(state, ctx)().closing).toBe(
    200000 + required(budget.remainingYen),
  );
  const actual = changeActual(state, memberId, jan, 0);
  expect(table(actual)(feb).closing).toBe(budget.remainingYen);
});
it("TASK-214: home does not show a provisional-expense badge", () => {
  const state = createInitialState();
  const self = required(state.members.find((m) => m.role === "self"));
  self.birthDate = "1990-01-01";
  self.residencePrefecture = "JP-13";
  expect(household(state, "2026-06-15").provisionalExpense).toBe(true);
  const root = new NodeStub("root");
  showHome(root.root, state);
  expect(root.text()).not.toContain("（仮）");
  const badge = root
    .all()
    .find((n) => n.tag === "small" && n.textContent === "仮");
  expect(badge).toBeUndefined();
});
it("TASK-210裁定1: a production-like state with real payroll and confirmed eligibility provides income without a saved take-home plan", () => {
  const state = createInitialState();
  const self = required(state.members.find((m) => m.role === "self"));
  self.birthDate = "1990-01-01";
  self.residencePrefecture = "JP-13";
  const payroll: PayrollPlan = {
    id: "payroll-self-2026",
    memberId: self.id,
    targetYear: 2026,
    active: true,
    baseMonthlyYen: 300_000,
    taxableAllowanceMonthlyYen: 0,
    averageMonthlyOvertimeMinutes: 0,
    scheduledMonthlyMinutes: 9_600,
    overtimeRateBasisPoints: 12_500,
    monthlyNonTaxableCommutingYen: 0,
    commutingFuelEstimate: {
      averageWorkdaysPerMonthTenths: null,
      roundTripDistanceKmTenths: null,
      fuelEfficiencyKmPerLiterTenths: null,
      gasolinePriceYenPerLiter: null,
    },
    commutingAllowanceMode: "none",
    nonTaxableCommutingAllowanceYenPerWorkday: 0,
    bonuses: [],
  };
  state.payrollPlans.push(payroll);
  const date = "2026-06-15";
  const options = confirmedTakeHomeOptions(state, date);
  const budget = household(state, date, options);
  expect(household(state, date).incomeYen).toBe(budget.incomeYen);
  expect(budget.incomeYen).not.toBeNull();
  const allocation = monthlyHomeAllocation(state, date, options);
  expect(allocation.budget.incomeYen).not.toBeNull();
});
it("TASK-210: keeps the last confirmed snapshot on write failure", () => {
  const state = simpleNisaState();
  const original = structuredClone(state);
  const root = new NodeStub("root");
  const commit = vi.fn<(next: AppState) => void>(() => {
    throw Error("保存失敗");
  });
  showNisaPlans(root.root, state, commit);
  const value = control(root, "開始時評価額（円）");
  value.value = "80";
  value.finish();

  expect(
    required(commit.mock.calls[0])[0].cashflow?.nisaPlans?.at(-1)?.opening,
  ).toEqual({
    tsumitate: { marketYen: 80, bookYen: 80, boughtYen: 0, waitingYen: 0 },
    growth: zero,
  });
  expect(root.text()).toContain("保存失敗");
  expect(state).toEqual(original);
});
it("adopts debt on a valid percentage edit and preserves 1495bp exactly", () => {
  const save = vi.fn<(cashflow: CashflowState) => void>();
  const root = new NodeStub("root");
  showRepaymentPlans(root.root, createInitialState(), save);
  root.find("＋ 借入先を追加").onclick?.();
  const rate = control(root, "年利（%）");
  for (const value of ["", "14.951"]) {
    rate.value = value;
    rate.finish();
    expect(save).not.toHaveBeenCalled();
  }
  rate.value = "14.95";
  rate.finish();
  const saved = required(save.mock.calls[0])[0];
  expect(saved.repaymentPlans[0]?.loans[0]?.rateBasisPoints).toBe(1495);
  const reopened = new NodeStub("root");
  showRepaymentPlans(
    reopened.root,
    { ...createInitialState(), cashflow: saved },
    save,
  );
  expect(control(reopened, "年利（%）").value).toBe("14.95");
  expect(save).toHaveBeenCalledOnce();
});
it("does not publish an unedited warning or starting balance", () => {
  const state = createInitialState();
  const save = vi.fn();
  const root = new NodeStub("root");
  showSavings(root.root, state, save);
  const start = control(root, "開始残高（円）");
  const warning = control(root, "警告ライン（円）");
  expect([start.value, warning.value]).toEqual(["200000", "100000"]);
  start.value = "300000";
  start.emit("input");
  start.emit("change");
  expect(save).not.toHaveBeenCalled();
  warning.value = "0";
  warning.emit("input");
  warning.emit("change");
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      opening: { date: "2026-12-31", mode: "manual", yen: 300000 },
      warningYen: 0,
    }),
  );
});

it.each([
  [true, true],
  [false, true],
  [true, false],
  [false, false],
] as const)(
  "uses offline device state without changing it on read %#",
  async (enabled, online) => {
    const root = new NodeStub("root");
    const toggle = new NodeStub("button");
    const button = vi.fn<
      (title: string, run: () => Promise<void>) => HTMLButtonElement
    >(() => toggle as unknown as HTMLButtonElement);
    const enable = vi.fn(async () => {});
    const disable = vi.fn(async () => {});
    showDevice(root.root, enabled, online, button, enable, disable);
    expect(root.text()).toContain(enabled ? "現在：オン" : "現在：オフ");
    expect(toggle.attrs.role).toBe("switch");
    expect(toggle.attrs["aria-checked"]).toBe(String(enabled));
    expect(enable).not.toHaveBeenCalled();
    expect(disable).not.toHaveBeenCalled();
    if (enabled || online) await button.mock.calls[0]?.[1]();
    expect(enable).toHaveBeenCalledTimes(!enabled && online ? 1 : 0);
    expect(disable).toHaveBeenCalledTimes(enabled ? 1 : 0);
  },
);

function control(root: NodeStub, label: string) {
  const field = root.find(label);
  return required(
    field
      .all()
      .find((node) => ["input", "select", "textarea"].includes(node.tag)),
  );
}

it("TASK-206 shows one event editor from the schedule and its monthly detail", () => {
  const state = setup([3000]);
  const root = new NodeStub("root");
  const edit = vi.fn((_before: SavingsScenario, next: SavingsScenario) => {
    state.savingsScenarios = [next];
  });
  const render = () =>
    showSavings(
      root.root,
      state,
      vi.fn(),
      null,
      null,
      false,
      undefined,
      undefined,
      edit,
    );
  render();
  const summary = root.find("将来の変動・イベント予定（0件）");
  expect(summary.parentElement?.open).toBe(false);
  control(root, "適用月").value = feb;
  control(root, "名称").value = "車検";
  control(root, "金額（円、支出はマイナス）").value = "-400";
  root.find("追加").onclick?.();
  expect(edit).toHaveBeenCalledTimes(1);
  expect(state.savingsScenarios?.[0].singles[0]?.date).toBe("2027-02-28");
  const tag = required(
    root.all().find((item) => item.className === "future-tag"),
  );
  expect(tag.parentElement?.textContent).toBe(feb);
  expect(tag.textContent).toBe("車検");
  expect(table(state)(feb).expense).toBe(household(state).expenseYen + 400);
  root.find("2027-02-28　単発イベント　車検　-400円").onclick?.();
  expect(control(root, "適用月").value).toBe(feb);
  expect(edit).toHaveBeenCalledTimes(1);
  const detail = root.find("2027-02 の収支");
  detail.find("車検").onclick?.();
  expect(control(root, "適用月").value).toBe(feb);
  const cost = control(root, "金額（円、支出はマイナス）");
  cost.value = "-500";
  cost.emit("input");
  expect(state.savingsScenarios?.[0].singles[0]?.yen).toBe(500);
  root.find("予定を削除").onclick?.();
  expect(state.savingsScenarios?.[0].singles).toEqual([]);
  expect(root.all().some((item) => item.className === "future-tag")).toBe(
    false,
  );
  root.replaceChildren();
  render();
  expect(root.find("将来の変動・イベント予定（0件）").parentElement?.open).toBe(
    false,
  );
  expect(edit).toHaveBeenCalledTimes(3);
});

it("TASK-206 replaces the live household amount after an actual and keeps it on reload", () => {
  const state = changeActual(setup([3000]), memberId, feb, 0);
  const root = new NodeStub("root");
  const before = table(state);
  const incomes = household(state).incomeYen ?? 0;
  const edit = vi.fn((_before: SavingsScenario, next: SavingsScenario) => {
    state.savingsScenarios = [next];
  });
  showSavings(
    root.root,
    state,
    vi.fn(),
    null,
    null,
    false,
    undefined,
    undefined,
    edit,
  );
  const kind = control(root, "予定の種類");
  kind.value = "living";
  kind.emit("change");
  const date = control(root, "適用月");
  date.value = feb;
  date.emit("input");
  expect(root.text()).toContain("2027-03 から適用します。");
  control(root, "変更後の月額（円）").value = "700";
  root.find("追加").onclick?.();
  expect(edit).toHaveBeenCalledOnce();
  const after = table(parseAppState(state));
  for (const month of [jan, feb]) {
    const { income, expense, closing } = before(month);
    expect(after(month)).toMatchObject({ income, expense, closing });
  }
  expect(after("2027-03")).toMatchObject({
    expense: 700,
    closing: incomes - 700,
  });
  expect(after("2027-04")).toMatchObject({
    expense: 700,
    closing: (incomes - 700) * 2,
  });
  expect(state.savingsActuals?.[0]?.months).toEqual({ [feb]: 0 });
});

it("TASK-206 shows cycle tags only on projected dates and reads one saved rule", () => {
  const state = setup([3000]);
  const root = new NodeStub("root");
  const edit = vi.fn((_before: SavingsScenario, next: SavingsScenario) => {
    state.savingsScenarios = [next];
  });
  showSavings(
    root.root,
    state,
    vi.fn(),
    null,
    null,
    false,
    undefined,
    undefined,
    edit,
  );
  const kind = control(root, "予定の種類");
  kind.value = "cycle";
  kind.emit("change");
  control(root, "起点年月").value = "2027-04";
  control(root, "周期（月）").value = "24";
  control(root, "終了月（任意）").value = "2029-04";
  control(root, "名称").value = "車検";
  root.find("追加").onclick?.();
  expect(edit).not.toHaveBeenCalled();
  control(root, "金額（円、支出はマイナス）").value = "-120000";
  root.find("追加").onclick?.();
  expect(edit).toHaveBeenCalledOnce();
  const horizon = control(root, "表示終了月");
  horizon.value = "2029-05";
  horizon.emit("input");
  expect(
    root
      .all()
      .filter((node) => node.className === "future-tag")
      .map((tag) => tag.parentElement?.textContent),
  ).toEqual(["2027-04", "2029-04"]);
  const read = parseAppState(JSON.parse(JSON.stringify(state)));
  expect(read.savingsScenarios?.[0].rules).toHaveLength(1);
  expect(read.savingsScenarios?.[0].singles).toHaveLength(0);
});
it("C-1 retains household forecasts after saving the opening and warning", () => {
  const state = withManualForecastIncome();
  const budget = household(state);
  const root = new NodeStub("root");
  showSavings(root.root, state, (s) => {
    state.savingsScenarios = [s];
  });
  for (const [label, value] of [
    ["開始残高（円）", "310000"],
    ["警告ライン（円）", "10000"],
  ] as const) {
    const field = control(root, label);
    field.value = value;
    field.emit("input");
    field.finish();
  }
  expect(state.savingsScenarios?.[0].warningYen).toBe(10000);
  const get = table(state);
  for (const [month, n] of [
    [jan, 1],
    [feb, 2],
  ] as const)
    expect(get(month)).toMatchObject({
      income: budget.incomeYen,
      expense: budget.expenseYen,
      closing: 310000 + n * required(budget.remainingYen),
    });
});
it.each(["rule", "single"])(
  "C-1 adds a first %s to the original forecast once",
  (kind) => {
    const state = withManualForecastIncome();
    const budget = household(state);
    const root = new NodeStub("root");
    vi.stubGlobal("confirm", () => true);
    showSavings(root.root, state, (next) => {
      state.savingsScenarios = [next];
    });
    root.find(kind === "rule" ? "繰り返しを追加" : "単発を追加").onclick?.();
    control(root, "費目").value = "追加";
    if (kind === "rule") {
      control(root, "開始月").value = jan;
      control(root, "毎月の日（1〜31）").value = "8";
      control(root, "金額（円）").value = "50";
    } else {
      control(root, "取引日").value = jan + "-08";
      control(root, "収支").value = "income";
      control(root, "金額（円）").value = "100";
    }
    root.find("保存内容を確認").onclick?.();
    expect(state.savingsScenarios).toHaveLength(1);
    const get = table(state);
    expect(get()).toMatchObject({
      income: required(budget.incomeYen) + (kind === "single" ? 100 : 0),
      expense: budget.expenseYen + (kind === "rule" ? 50 : 0),
    });
    expect(get(feb).closing).toBe(
      200000 +
        2 * required(budget.remainingYen) +
        (kind === "rule" ? -100 : 100),
    );
    expect(table(changeActual(state, memberId, jan, 0))(feb).closing).toBe(
      required(budget.remainingYen) - (kind === "rule" ? 50 : 0),
    );
  },
);
it("C-2 keeps monthly actuals editable after formal NISA creation with missing take-home", () => {
  const root = new NodeStub("root");
  const save = vi.fn<(next: AppState) => void>();
  const state = createInitialState();
  required(state.members[0]).birthDate = plan.birthDate;
  required(state.members[0]).residencePrefecture = "JP-13";
  showNisaPlans(root.root, state, save);
  const amount = control(root, "毎月積立額（円）");
  amount.value = "3000";
  amount.finish();
  expect(save, root.text().slice(0, 200)).toHaveBeenCalledOnce();
  const next = required(save.mock.calls[0])[0];
  expect(next.members[0]?.birthDate).toBe(plan.birthDate);
  expect(household(next).incomeYen).toBeNull();
  const { row, save: saveActual, expense } = table(next)();
  expect(expense).toBe(household(next).expenseYen);
  expect(row.children[1]?.textContent).toBe("未計算");
  const actual = row.find(jan + " 月末残高（円）");
  actual.value = "120";
  actual.emit("input");
  actual.onblur?.();
  expect(saveActual).toHaveBeenCalledWith(jan, 120);
});
it("C-3 saves repeated rate edits and preserves the graph", () => {
  let state = simpleNisaState();
  for (const rate of ["3", "4"]) {
    const root = new NodeStub("root");
    const save = vi.fn<(next: AppState) => void>();
    showNisaPlans(root.root, state, save);
    const field = control(root, "仮定利回り%");
    field.value = rate;
    field.emit("input");
    field.finish();
    expect(save).toHaveBeenCalledOnce();
    state = required(save.mock.calls[0])[0];
    const latest = required(state.cashflow?.nisaPlans?.at(-1));
    expect(latest.rates.annualReturnBasisPoints).toBe(Number(rate) * 100);
    expect(root.all().some((n) => n.tag === "svg")).toBe(true);
    expect(root.text()).toContain("将来の評価額");
  }
});
it("TASK-210 判断B: a linked plan version is the initial source of truth over a diverging unlinked draft, and old versions are kept", () => {
  const state = simpleNisaState();
  const original = required(state.cashflow?.nisaPlans?.[0]);
  const draft = {
    ...original,
    version: "draft-v2",
    opening: { tsumitate: zero, growth: zero },
  };
  required(state.cashflow).nisaPlans = [original, draft];
  // nisaLink still points at the original `plan` version, not the newer
  // unlinked draft (判断B): the screen must read the linked version first.
  const root = new NodeStub("root");
  const save = vi.fn<(next: AppState) => void>();
  showNisaPlans(root.root, state, save);
  expect(control(root, "開始時評価額（円）").value).toBe("500");
  expect(save).not.toHaveBeenCalled();
  const monthly = control(root, "毎月積立額（円）");
  monthly.value = "1000";
  monthly.finish();
  expect(save).toHaveBeenCalledOnce();
  const next = required(save.mock.calls[0])[0];
  // the previously-linked and the draft versions are both still there
  expect(next.cashflow?.nisaPlans).toEqual(
    expect.arrayContaining([original, draft]),
  );
  const saved = required(next.cashflow?.nisaPlans?.at(-1));
  expect(saved.orders).toMatchObject([{ yen: 1000, cadence: "monthly" }]);
});
it("TASK-210 実害1修正: an edit to an already-linked NISA plan re-links to the new version, so home/savings read the new amount", () => {
  const state = simpleNisaState();
  const root = new NodeStub("root");
  const save = vi.fn<(next: AppState) => void>();
  showNisaPlans(root.root, state, save);
  const monthly = control(root, "毎月積立額（円）");
  monthly.value = "1000";
  monthly.finish();
  expect(save).toHaveBeenCalledOnce();
  const next = required(save.mock.calls[0])[0];
  const cashflow = required(next.cashflow);
  expect(cashflow.nisaLink?.planId).toBe(plan.id);
  const savedPlan = required(cashflow.nisaPlans?.at(-1));
  expect(cashflow.nisaLink?.version).toBe(savedPlan.version);
  expect(cashflow.nisaLink?.version).not.toBe(plan.version);
  const relinked = linkedNisaPlan(cashflow);
  expect(relinked?.orders).toMatchObject([{ yen: 1000, cadence: "monthly" }]);
  // the once-confirmed opening/no-debt state carries over untouched
  expect(cashflow.nisaLink?.noDebtConfirmed).toBe(true);
  expect(cashflow.nisaLink?.opening).toEqual(basis);
  const restored = parseAppState(structuredClone(next));
  const reopened = new NodeStub("root");
  showNisaPlans(reopened.root, restored, save);
  expect(control(reopened, "毎月積立額（円）").value).toBe("1000");
  expect(save).toHaveBeenCalledOnce();
  expect(monthlyHomeAllocation(restored, jan + "-05").allocatedNisa).toBe(
    1000n,
  );
  expect(table(restored)(jan)).toMatchObject({ expense: 1000, closing: 0 });
});

function editMonthly(state: AppState, yen: number) {
  const root = new NodeStub("root");
  const save = vi.fn<(next: AppState) => void>();
  showNisaPlans(root.root, state, save);
  const amount = control(root, "毎月積立額（円）");
  amount.value = String(yen);
  amount.emit("input");
  expect(save).not.toHaveBeenCalled();
  amount.finish();
  expect(save, root.text()).toHaveBeenCalledOnce();
  return parseAppState(structuredClone(required(save.mock.calls[0])[0]));
}

it.each(["expense", "income"] as const)(
  "TASK-210 keeps a mapped %s forecast through monthly edits, zero and reload",
  (direction) => {
    const state = simpleNisaState();
    const original: NisaCashPlan = {
      ...required(state.cashflow?.nisaPlans?.[0]),
      resident: direction === "expense",
      orders: [
        {
          id: "legacy-monthly",
          kind: "buy",
          cadence: "monthly",
          timing: "end",
          date: plan.cutoff,
          bucket: "tsumitate",
          yen: 100,
        },
      ],
    };
    const data = required(state.cashflow);
    data.nisaPlans = [original];
    const row = {
      id: "included",
      label: "既計上",
      date: jan + "-10",
      direction,
      yen: 150,
    };
    required(state.savingsScenarios?.[0]).singles.push(row);
    required(data.nisaLink).offsets = [
      {
        eventId: required(projectNisaCash(original).events[0]).id,
        source: "single",
        rowId: row.id,
        date: row.date,
        direction,
        yen: row.yen,
      },
    ];
    const before = structuredClone(state);
    const base = direction === "expense" ? 950 : 1250;
    expect(table(state)().closing).toBe(base - 100);
    let saved = state;
    for (const yen of [300, 200, 0, 50]) {
      saved = editMonthly(saved, yen);
      const latest = required(linkedNisaPlan(required(saved.cashflow)));
      expect(latest.resident).toBe(original.resident);
      expect(saved.cashflow?.nisaPlans).toContainEqual(original);
      expect(saved.savingsScenarios).toEqual(before.savingsScenarios);
      expect(monthlyHomeAllocation(saved).allocatedNisa).toBe(BigInt(yen));
      const get = table(saved);
      expect(get().closing).toBe(base - yen);
      expect(get(feb).closing).toBe(base - 2 * yen);
    }
    expect(state).toEqual(before);
  },
);

it("TASK-210 replaces multiple embedded buys and a withdrawal exactly once, preserving the actual and rejecting row drift", () => {
  const state = nisaState();
  const scenario = required(state.savingsScenarios?.[0]);
  scenario.singles.push(
    {
      id: "cost",
      label: "積立込み",
      date: jan + "-10",
      direction: "expense",
      yen: 500,
      budgetExpenseId: "e0",
    },
    {
      id: "sale",
      label: "取り崩し込み",
      date: feb + "-20",
      direction: "income",
      yen: 80,
    },
  );
  const data = required(state.cashflow);
  required(data.nisaLink).offsets = projectNisaCash(plan).events.map(
    (event) => {
      const row = required(
        scenario.singles[event.kind === "nisa-withdrawal" ? 1 : 0],
      );
      return {
        eventId: event.id,
        source: "single",
        rowId: row.id,
        date: row.date,
        direction: row.direction,
        yen: row.yen,
      };
    },
  );
  const withActual = changeActual(state, memberId, jan, 720);
  const before = structuredClone(withActual);
  const root = new NodeStub("root");
  const commit = vi.fn();
  showNisaPlans(root.root, withActual, commit);
  expect(root.text()).toContain("現在の4項目では編集できません");
  expect(withActual.savingsActuals).toEqual(before.savingsActuals);
  const next = required(withActual.cashflow);
  validateNisaLink(withActual, scenario, basis, next, true);
  const changed = structuredClone(scenario);
  required(changed.singles[0]).yen++;
  expect(() => calculateNisaSavings(changed, feb, basis, next)).toThrow("対応");
  expect(commit).not.toHaveBeenCalled();
  expect(withActual).toEqual(before);
});

it("TASK-210 retains offsets beyond a shortened plan without extending its new contribution period", () => {
  const state = simpleNisaState();
  const original: NisaCashPlan = {
    ...required(state.cashflow?.nisaPlans?.[0]),
    targetMonth: "2028-12",
    orders: [
      {
        id: "monthly",
        kind: "buy",
        cadence: "monthly",
        timing: "end",
        date: plan.cutoff,
        bucket: "tsumitate",
        yen: 100,
      },
    ],
  };
  const data = required(state.cashflow);
  data.nisaPlans = [original];
  const row = {
    id: "later",
    label: "翌年",
    date: "2028-01-20",
    direction: "expense" as const,
    yen: 150,
  };
  const scenario = required(state.savingsScenarios?.[0]);
  scenario.singles.push(row);
  required(data.nisaLink).offsets = [
    {
      eventId: required(projectNisaCash(original).events[12]).id,
      source: "single",
      rowId: row.id,
      date: row.date,
      direction: row.direction,
      yen: row.yen,
    },
  ];
  const root = new NodeStub("root");
  const save = vi.fn<(next: AppState) => void>();
  showNisaPlans(root.root, state, save);
  const period = control(root, "積立期間年");
  period.value = "1";
  period.finish();
  expect(save).toHaveBeenCalledOnce();
  const saved = parseAppState(required(save.mock.calls[0])[0]);
  const result = calculateNisaSavings(
    scenario,
    "2028-01",
    basis,
    required(saved.cashflow),
  );
  expect(result.events).toHaveLength(12);
  expect(result.cash.months.at(-1)?.closing).toBe(-250);
});

it("TASK-210 calculates and saves without a prefecture and preserves unconfirmed residency", () => {
  const state = createInitialState();
  required(state.members[0]).birthDate = plan.birthDate;
  const root = new NodeStub("root");
  const save = vi.fn<(next: AppState) => void>();
  showNisaPlans(root.root, state, save);
  const amount = control(root, "毎月積立額（円）");
  amount.value = "3000";
  amount.emit("input");
  expect(root.text()).toContain("36,000円");
  expect(root.text()).not.toContain("居住");
  expect(save).not.toHaveBeenCalled();
  amount.finish();
  expect(save).toHaveBeenCalledOnce();
  const next = parseAppState(structuredClone(required(save.mock.calls[0])[0]));
  expect(next.members).toEqual(state.members);
  const saved = required(next.cashflow?.nisaPlans?.at(-1));
  expect(saved.resident).toBe(false);
  expect(projectNisaCash(saved).events).toHaveLength(12);
  expect(editMonthly(next, 4000).cashflow?.nisaPlans?.at(-1)?.resident).toBe(
    false,
  );
  expect(state.cashflow?.nisaPlans ?? []).toEqual([]);
});
it("TASK-210 keeps explicit confirmation and never infers it from a prefecture alone", () => {
  const state = createInitialState();
  required(state.members[0]).birthDate = plan.birthDate;
  required(state.members[0]).residencePrefecture = "JP-13";
  const root = new NodeStub("root");
  const save = vi.fn<(next: AppState) => void>();
  showNisaPlans(root.root, state, save);
  const amount = control(root, "毎月積立額（円）");
  amount.value = "3000";
  amount.finish();
  expect(save).toHaveBeenCalledOnce();
  const saved = required(save.mock.calls[0])[0];
  expect(saved.cashflow?.nisaPlans?.at(-1)?.resident).toBe(false);
  expect(
    editMonthly(simpleNisaState(), 3000).cashflow?.nisaPlans?.at(-1)?.resident,
  ).toBe(true);
});
function repaymentFixture(id: string, version: string) {
  const model = modelDebt(memberId);
  return {
    ...model,
    id,
    version,
    loans: model.loans.map((loan) => ({
      ...loan,
      principal: 500_000,
      monthly: 20_000,
      rateBasisPoints: 300,
    })),
  };
}
function formalDebt() {
  return {
    ...createInitialState(),
    cashflow: {
      ...emptyCashflow,
      repaymentPlans: [repaymentFixture("loan", "v1")],
    },
  };
}
it.each(["月別返済額", "臨時返済"])(
  "C-5 waits for an explicit amount on a new %s",
  (label) => {
    const root = new NodeStub("root");
    const save = vi.fn<(next: CashflowState) => void>();
    showRepaymentPlans(root.root, formalDebt(), save);
    root.find(label + "を追加").onclick?.();
    const extra = label === "臨時返済";
    if (extra) {
      const lender = control(root, "臨時返済の借入先");
      lender.value = "preview";
      lender.finish();
    }
    const date = control(root, extra ? "臨時返済日" : "返済額を変える月");
    date.value = extra ? feb + "-10" : feb;
    date.finish();
    expect(save).not.toHaveBeenCalled();
    const amount = control(
      root,
      extra ? "臨時返済の設定額（円）" : "その月の返済設定額（円）",
    );
    expect(amount.value).toBe("");
    amount.value = extra ? "5000" : "0";
    amount.finish();
    expect(save).toHaveBeenCalledOnce();
    const saved = required(save.mock.calls[0])[0].repaymentPlans.at(-1);
    if (extra)
      expect(saved?.extras[0]).toMatchObject({
        date: feb + "-10",
        amount: 5000,
      });
    else expect(saved?.loans[0]?.overrides).toEqual({ [feb]: 0 });
  },
);
it.each([
  ["毎月積立額（円）", "1000", "2000"],
  ["積立期間年", "3", "4"],
  ["初回定例返済日", feb + "-01", "2027-03-01"],
  ["毎月の返済設定額（円）", "20001", "20002"],
] as const)(
  "C-6 keeps %s mounted through intermediate keyboard changes and saves once on exit",
  (label, middle, final) => {
    const root = new NodeStub("root");
    const save = vi.fn((value: string | number | undefined) => {
      root.replaceChildren();
      return value;
    });
    if (label === "初回定例返済日" || label === "毎月の返済設定額（円）") {
      showRepaymentPlans(root.root, formalDebt(), (data) => {
        const loan = data.repaymentPlans.at(-1)?.loans[0];
        save(label === "初回定例返済日" ? loan?.firstDate : loan?.monthly);
      });
    } else {
      showNisaPlans(root.root, simpleNisaState(), (next) => {
        const n = next.cashflow?.nisaPlans?.at(-1);
        save(
          label === "毎月積立額（円）"
            ? n?.orders[0]?.yen
            : (() => {
                const start =
                  Number(n?.cutoff.slice(0, 4)) * 12 +
                  Number(n?.cutoff.slice(5, 7)) -
                  1;
                const target =
                  Number(n?.targetMonth.slice(0, 4)) * 12 +
                  Number(n?.targetMonth.slice(5, 7)) -
                  1;
                return (target - start) / 12;
              })(),
        );
      });
    }
    const field = control(root, label);
    field.emit("focusout");
    expect(save).not.toHaveBeenCalled();
    for (const value of [middle, final]) {
      field.value = value;
      field.emit("input");
      field.emit("change");
      expect(save).not.toHaveBeenCalled();
      expect(root.all()).toContain(field);
    }
    field.emit("focusout");
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith(
      field.type === "number" ? Number(final) : final,
    );
  },
);

it("carries household cash after an actual into dated balances, minimum and warning", () => {
  const state = withManualForecastIncome();
  const [scenario] = initialSavings(memberId);
  scenario.opening = { mode: "manual", ...opening };
  scenario.warningYen = 300000;
  const march = "2027-03";
  scenario.singles.push({
    id: "expense",
    label: "臨時支出",
    direction: "expense",
    date: march + "-08",
    yen: 50,
  });
  state.savingsScenarios = [scenario];
  const next = changeActual(state, memberId, jan, 300000);
  const net = required(household(next).remainingYen);
  const balance = 300000 + net - 50;
  const root = new NodeStub("root");
  showSavings(root.root, next, null);
  const ledger = root.find(march + " の収支");
  const panel = required(ledger.parentElement);
  expect(ledger.find(balance.toLocaleString("ja-JP")).tag).toBe("td");
  expect(
    panel.find("最低 " + balance.toLocaleString("ja-JP") + "円（2027-03-08）")
      .className,
  ).toBe("");
  expect(table(next)(march).closing).toBe(balance + net);
});

it("TASK-210 判断A: a legacy single-bucket plan migrates its unique monthly amount, never auto-saving before a real edit", () => {
  const state = createInitialState();
  required(state.members[0]).birthDate = plan.birthDate;
  required(state.members[0]).residencePrefecture = "JP-13";
  state.investmentScenarios.push({
    id: "scenario",
    memberId,
    kind: "standard",
    ...plan.rates,
  });
  state.nisaPlans.push({
    id: "legacy",
    memberId,
    active: true,
    activeScenarioId: "scenario",
    japanResidentConfirmed: true,
    startMonth: jan,
    targetMonth: "2028-01",
    currentBalanceYen: 900,
    currentBookValueYen: 900,
    usedLimitYen: 0,
    usedGrowthLimitYen: 0,
    monthlyTsumitateYen: 150,
    monthlyGrowthYen: 0,
    contributionTiming: "end",
    additionalPurchases: [],
  });
  const before = structuredClone(state);
  const root = new NodeStub("root");
  const save = vi.fn<(next: AppState) => void>();
  showNisaPlans(root.root, state, save);
  // startMonth -> targetMonth is exactly 12 months, so 積立期間年 carries over too.
  expect(control(root, "毎月積立額（円）").value).toBe("150");
  expect(control(root, "開始時評価額（円）").value).toBe("900");
  expect(control(root, "積立期間年").value).toBe("1");
  expect(save).not.toHaveBeenCalled();
  expect(state).toEqual(before);
  const amount = control(root, "毎月積立額（円）");
  amount.value = "200";
  amount.finish();
  expect(save).toHaveBeenCalledOnce();
  const saved = required(save.mock.calls[0])[0];
  expect(saved.cashflow?.nisaPlans?.at(-1)?.orders).toMatchObject([
    { yen: 200, cadence: "monthly" },
  ]);
  expect(saved.nisaPlans).toEqual(state.nisaPlans);
});

it("previews NISA without saving when birth is missing", () => {
  const state = createInitialState();
  const root = new NodeStub("root");
  const save = vi.fn();
  showNisaPlans(root.root, state, save);
  const amount = control(root, "毎月積立額（円）");
  amount.value = "3000";
  amount.finish();
  expect(root.text()).toContain("成人を想定した表示（計画に反映しません）");
  expect(save).not.toHaveBeenCalled();
  expect(state.cashflow?.nisaPlans ?? []).toEqual([]);
});

it("uses only the current adopted monthly payments and no double counting", () => {
  const state = setup([12_000, 7_000, 0, 0]);
  state.budgetIncomePolicies = [];
  required(state.incomeTargets[0]).manualYen = 40_000;
  const debt = repaymentFixture("loan", "v1");
  const other = { ...required(debt.loans[0]), id: "other", monthly: 3_000 };
  debt.loans = [{ ...required(debt.loans[0]), monthly: 6_000 }, other];
  const schedule = deriveScheduledBudget(
    state,
    memberId,
    jan,
    new Map(state.budget.categories.map(({ id }) => [id, jan + "-01"])),
    "living",
    "v1",
  );
  const payment = required(
    projectRepayment(debt).events.find((event) => event.loanId === "preview"),
  );
  state.cashflow = {
    ...emptyCashflow,
    repaymentPlans: [debt],
    schedules: [schedule],
    link: {
      ...openingLink(debt.id, debt.version),
      sources: [schedule],
      includedPayments: [
        {
          sourceId: schedule.id,
          entryId: required(schedule.entries[0]).id,
          repaymentId: payment.id,
        },
      ],
    },
  };
  const allocation = monthlyHomeAllocation(state, jan + "-05");
  expect(allocation.allocatedDebt).toBe(3_000n);
  expect(allocation.remaining).toBe(
    BigInt(required(allocation.budget.remainingYen)) - 3_000n,
  );
});

function openingLink(planId: string, version: string) {
  return { planId, version, memberId, opening, stops: [] };
}

it("adopts NISA on the first valid monthly amount, with no residency step and no ON button", () => {
  const state = createInitialState();
  required(state.members[0]).birthDate = plan.birthDate;
  required(state.members[0]).residencePrefecture = "JP-13";
  const root = new NodeStub("root");
  const save = vi.fn<(next: AppState) => void>();
  showNisaPlans(root.root, state, save);
  expect(root.all().some((n) => n.textContent === "NISAをオンにする")).toBe(
    false,
  );
  const field = control(root, "毎月積立額（円）");
  field.value = "";
  field.finish();
  expect(save).not.toHaveBeenCalled();
  field.value = "3000";
  field.emit("input");
  expect(save).not.toHaveBeenCalled();
  field.finish();
  expect(save).toHaveBeenCalledOnce();
  const next = required(save.mock.calls[0])[0];
  expect(next.members).toEqual(state.members);
  expect(next.cashflow?.nisaPlans?.[0]?.orders[0]).toMatchObject({ yen: 3000 });
});
