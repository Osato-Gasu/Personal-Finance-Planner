import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { showSavings } from "../src/app/web/savings-view";
import {
  household,
  readLiveBudget,
  today,
  yen as money,
} from "../src/app/web/plan-display";
import { type MonthlyProjection } from "../src/app/web/monthly-forecast";
import { calculateTakeHomeFromState } from "../src/domain/take-home-linked-calculator";
import { createCalculatedTakeHomePlan } from "../src/domain/take-home-plan";
import { adopt } from "../src/domain/savings-import";
import { confirmSourceLink } from "../src/domain/cashflow-projection";
import { emptyCashflow } from "../src/domain/cashflow";
import {
  deriveScheduledReceipts,
  saveUpstreamSchedule,
  takeHomeDepositsBasis,
} from "../src/domain/cashflow-sources";
import { createBudgetSyncLayout } from "../src/modules/budget/budget-sync-layout";
import { tryCalculateBudgetSummary } from "../src/domain/budget";
import { changeActual } from "../src/domain/savings-actuals";
import {
  initialSavings,
  type SavingsScenario,
  type Schedule,
} from "../src/domain/savings";
import {
  createInitialState,
  parseAppState,
  type AppState,
} from "../src/domain/state";

class ElementFixture {
  children: ElementFixture[] = [];
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  textContent = "";
  className = "";
  onclick?: () => void;
  value = "";
  parentElement?: ElementFixture;
  constructor(readonly tag: string) {}
  append(...children: (ElementFixture | string)[]) {
    for (const value of children) {
      const child =
        typeof value === "string"
          ? Object.assign(new ElementFixture("text"), { textContent: value })
          : value;
      child.parentElement = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children: ElementFixture[]) {
    this.children = [];
    this.append(...children);
  }
  setAttribute(name: string, value: string) {
    this.attrs[name] = value;
  }
  addEventListener() {}
  click() {}
  add(child: ElementFixture) {
    this.append(child);
  }
  all(): ElementFixture[] {
    return [this, ...this.children.flatMap((child) => child.all())];
  }
  get element() {
    return this as unknown as HTMLElement;
  }
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-05T04:00:00Z"));
  vi.stubGlobal("document", {
    createElement: (tag: string) => new ElementFixture(tag),
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
    },
  );
  vi.stubGlobal(
    "Option",
    class extends ElementFixture {
      constructor(label: string, value: string) {
        super("option");
        this.textContent = label;
        this.value = value;
      }
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const self = "member-self";
const partner = "member-partner";
const basis = "2026-12";
const jan = "2027-01";
const feb = "2027-02";
function ledger(opening = true) {
  let state = createInitialState();
  state.members = state.members.map((member) =>
    member.id === partner ? { ...member, active: true } : member,
  );
  state.incomeTargets = state.incomeTargets.map((target) => ({
    ...target,
    manualYen: target.memberId === self ? 300000 : 200000,
  }));
  state.budgetIncomePolicies = [];
  Object.assign(state.budget, {
    mode: "simple",
    simpleMonthlyExpenseYen: 120000,
    simpleMonthlyExpenseEdited: true,
    burdenRatioBps: 5000,
    burdenRatioAdopted: true,
  });
  if (opening) {
    state = changeActual(state, self, basis, 200000);
    state = changeActual(state, partner, basis, 100000);
  }
  return state;
}
function budgetFigures(state: AppState) {
  const layout = createBudgetSyncLayout(document);
  const summary = layout.summary(
    tryCalculateBudgetSummary(state, today()),
    new ElementFixture("span").element,
    5000,
  ) as unknown as ElementFixture;
  return summary
    .all()
    .filter((node) => node.className === "budget-figure")
    .map(
      (node) =>
        node.children.find((child) => child.tag === "strong")?.textContent,
    );
}
function savingsDisplay(state: AppState, projection?: MonthlyProjection) {
  const root = new ElementFixture("div");
  const save = vi.fn(async () => {});
  showSavings(
    root.element,
    state,
    null,
    null,
    null,
    false,
    undefined,
    projection,
  );
  const editable = new ElementFixture("div");
  showSavings(
    editable.element,
    state,
    null,
    null,
    save,
    false,
    undefined,
    projection,
  );
  expect(save).not.toHaveBeenCalled();
  const table = root
    .all()
    .find((node) => node.attrs["aria-label"] === "貯金表");
  return {
    row(month: string) {
      return table
        ?.all()
        .find(
          (node) =>
            node.tag === "tr" &&
            node.children[0]?.textContent.startsWith(month),
        )
        ?.children.slice(1)
        .map((cell) => cell.textContent || cell.children[0]?.textContent);
    },
    detail(month: string) {
      return root
        .all()
        .find(
          (node) =>
            node.tag === "article" && node.children[0]?.textContent === month,
        )
        ?.children.map((child) => child.textContent);
    },
    text: root.all().map((node) => node.textContent),
    button(name: string) {
      return root
        .all()
        .find((node) => node.tag === "button" && node.textContent === name);
    },
  };
}
function withSingle(state: AppState, yen: number) {
  const [scenario] = initialSavings(self);
  scenario.singles = [
    {
      id: "income",
      label: "手入力",
      date: jan + "-20",
      direction: "income",
      yen,
    },
  ];
  return { ...state, savingsScenarios: [scenario] as [typeof scenario] };
}

it("shows the existing household budget figures in the sync layout", () => {
  expect(budgetFigures(parseAppState(ledger(false)))).toEqual([
    "500,000円",
    "120,000円",
    "380,000円",
  ]);
});

it.each([
  [undefined, "500,000", "680,000", "1,060,000"],
  [200000, "500,000", "680,000", "1,060,000"],
  [150000, "450,000", "630,000", "1,010,000"],
] as const)(
  "uses the effective manual income only in its own month (%s)",
  (manual, income, close, next) => {
    const state = parseAppState(
      manual === undefined ? ledger() : withSingle(ledger(), manual),
    );
    const snapshot = JSON.stringify(state);
    const display = savingsDisplay(state);
    expect(display.row(basis)?.slice(2)).toEqual(["—", "200,000円"]);
    expect(display.row(jan)).toEqual([income, "120,000", close, "未入力"]);
    expect(display.detail(jan)).toContain(
      "月初 300,000円 ／ 月末 " + close + "円",
    );
    expect(display.row(feb)).toEqual(["500,000", "120,000", next, "未入力"]);
    expect(display.detail(feb)).toContain(
      "月初 " + close + "円 ／ 月末 " + next + "円",
    );
    expect(JSON.stringify(state)).toBe(snapshot);
    if (process.env.TASK211_REPORT === "1") {
      console.info(
        JSON.stringify({
          manual,
          budget: budgetFigures(state),
          jan: display.row(jan),
          janBalance: display
            .detail(jan)
            ?.find((text) => text.startsWith("月初 ")),
          feb: display.row(feb),
          febBalance: display
            .detail(feb)
            ?.find((text) => text.startsWith("月初 ")),
        }),
      );
    }
  },
);

it.each([
  ["neither", () => ledger(false)],
  ["self only", () => changeActual(ledger(false), self, basis, 200000)],
  ["partner only", () => changeActual(ledger(false), partner, basis, 100000)],
  [
    "different dates",
    () =>
      changeActual(
        changeActual(ledger(false), self, basis, 200000),
        partner,
        "2026-11",
        100000,
      ),
  ],
  ["cleared", () => changeActual(ledger(), partner, basis, null)],
  [
    "newer personal basis",
    () => {
      let state = ledger(false);
      state = changeActual(state, self, "2026-11", 150000);
      state = changeActual(state, partner, "2026-11", 100000);
      const [scenario] = initialSavings(self);
      scenario.opening = { mode: "manual", date: basis + "-31", yen: 200000 };
      return { ...state, savingsScenarios: [scenario] as [SavingsScenario] };
    },
  ],
] as const)("keeps a household balance unset with %s", (_name, setup) => {
  const display = savingsDisplay(parseAppState(setup()));
  expect(display.row(jan)?.slice(0, 3)).toEqual(["500,000", "120,000", "—"]);
  expect(display.row(feb)?.slice(0, 3)).toEqual(["500,000", "120,000", "—"]);
  expect(display.detail(jan)).toContain("月初 — ／ 月末 —");
  expect(display.detail(feb)).toContain("月初 — ／ 月末 —");
  expect(display.text).toContain(
    "世帯の開始残高には同じ基準日の本人と相手の月末実績が必要です。",
  );
});

it("uses a valid zero balance and a resolved zero-yen partner income", () => {
  const state = changeActual(ledger(), partner, basis, 0);
  const target = state.incomeTargets.find(
    ({ memberId }) => memberId === partner,
  );
  if (!target) throw Error("partner target");
  target.manualYen = 0;
  expect(budgetFigures(state)).toEqual(["300,000円", "120,000円", "180,000円"]);
  const display = savingsDisplay(parseAppState(state));
  expect(display.row(jan)).toEqual(["300,000", "120,000", "380,000", "未入力"]);
  expect(display.detail(jan)).toContain("月初 200,000円 ／ 月末 380,000円");
});

it("keeps the adopted 50% personal view when the partner is inactive", () => {
  const state = ledger();
  state.members = state.members.map((member) =>
    member.id === partner ? { ...member, active: false } : member,
  );
  expect(budgetFigures(state)).toEqual(["300,000円", "60,000円", "240,000円"]);
  expect(savingsDisplay(state).row(jan)).toEqual([
    "300,000",
    "60,000",
    "440,000",
    "未入力",
  ]);
});

const partnerTarget = "budget-income-partner";
function withIncomeLink(state: AppState, sourceId: string) {
  state.links.push({
    id: "partner-income",
    targetId: partnerTarget,
    sourceType: "take-home-result",
    sourceId,
    field: "averageMonthlyTakeHomeYen",
    active: true,
  });
  return state;
}
function automaticPartner(state: AppState) {
  state.budgetIncomePolicies = [
    { targetId: partnerTarget, mode: "auto-take-home" },
  ];
  return state;
}

it.each([
  ["missing auto source", () => automaticPartner(ledger())],
  ["broken individual link", () => withIncomeLink(ledger(), "absent")],
] as const)(
  "keeps the known personal income visible with a %s",
  (_name, setup) => {
    const state = setup();
    expect(budgetFigures(state)).toEqual(["未計算", "120,000円", "未計算"]);
    expect(household(state)).toMatchObject({
      incomeYen: 300000,
      expenseYen: 60000,
      remainingYen: 240000,
    });
    const display = savingsDisplay(state);
    expect(display.row(jan)).toEqual([
      "未計算（計上済み 300,000円）",
      "120,000",
      "—",
      "未入力",
    ]);
    expect(display.detail(feb)).toContain("月初 — ／ 月末 —");
    const manual = savingsDisplay(withSingle(state, 150000));
    expect(manual.row(jan)).toEqual([
      "450,000",
      "120,000",
      "630,000",
      "未入力",
    ]);
    expect(manual.row(feb)?.[2]).toBe("—");
  },
);

function calculatedTakeHome(id: string, memberId: string) {
  const plan = createCalculatedTakeHomePlan({
    id,
    memberId,
    targetYear: 2026,
    birthDate: "1990-01-01",
    residencePrefecture: "JP-13",
  });
  plan.inputMode = "monthly";
  plan.compensation.monthlyTaxableSalaryYen = 300000;
  plan.compensation.monthlyNonTaxableCommutingYen = 10000;
  plan.socialInsurance.employerPrefecture = "JP-13";
  plan.socialInsurance.monthlyRemunerationYen = 310000;
  plan.residentTax = {
    mode: "manual-annual",
    assessmentYear: 2026,
    annualResidentTaxYen: 100000,
    zeroYenConfirmed: false,
    municipalityNote: "",
  };
  return plan;
}
it.each(["automatic", "individual"] as const)(
  "uses the resolved %s partner source",
  (mode) => {
    vi.setSystemTime(new Date("2026-08-25T04:00:00Z"));
    const state = ledger(false);
    state.members = state.members.map((member) =>
      member.id === partner
        ? { ...member, birthDate: "1990-01-01", residencePrefecture: "JP-13" }
        : member,
    );
    const plan = calculatedTakeHome("partner-calculated", partner);
    state.takeHomePlans = [plan];
    if (mode === "automatic") automaticPartner(state);
    else withIncomeLink(state, plan.id);
    const member = state.members.find(({ id }) => id === partner);
    if (!member) throw Error("partner member");
    const result = calculateTakeHomeFromState(state, plan, member, today());
    if (
      result.status !== "complete" ||
      result.averageMonthlyTakeHomeYen === null
    )
      throw Error("synthetic take-home source could not be calculated");
    expect(result.averageMonthlyTakeHomeYen).not.toBe(200000);
    const monthly = 300000 + result.averageMonthlyTakeHomeYen;
    const paired = changeActual(
      changeActual(state, self, "2026-07", 200000),
      partner,
      "2026-07",
      100000,
    );
    expect(budgetFigures(paired)).toEqual([
      money(monthly),
      "120,000円",
      money(monthly - 120000),
    ]);
    expect(savingsDisplay(paired).row("2026-08")).toEqual([
      money(monthly).slice(0, -1),
      "120,000",
      money(300000 + monthly - 120000).slice(0, -1),
      "未入力",
    ]);
  },
);

function schedule(
  label: string,
  direction: Schedule["direction"],
  yen: number,
): Schedule {
  return { label, direction, day: 20, amount: { mode: "direct", yen } };
}

it("evaluates periodic rows, monthly overrides and expired income independently", () => {
  const state = ledger();
  const [scenario] = initialSavings(self);
  scenario.singles.push({
    id: "past",
    label: "実績以前",
    direction: "income",
    date: basis + "-25",
    yen: 100000,
  });
  scenario.rules.push({
    id: "cyclical-income",
    revisions: [
      {
        isActive: true,
        effectiveFrom: jan,
        cycle: { start: jan, interval: 2, end: "2027-03" },
        schedule: schedule("周期収入", "income", 100000),
      },
    ],
  });
  scenario.overrides.push({
    ruleId: "cyclical-income",
    month: feb,
    schedule: schedule("月別上書き", "income", 20000),
  });
  state.savingsScenarios = [scenario];
  const display = savingsDisplay(parseAppState(state));
  expect(display.row(jan)).toEqual(["400,000", "120,000", "580,000", "未入力"]);
  expect(display.row(feb)).toEqual(["320,000", "120,000", "780,000", "未入力"]);
  expect(display.row("2027-03")).toEqual([
    "400,000",
    "120,000",
    "1,060,000",
    "未入力",
  ]);
  expect(display.row("2027-04")).toEqual([
    "500,000",
    "120,000",
    "1,440,000",
    "未入力",
  ]);
});

function detailed(state: AppState, otherScopes = false) {
  state.budget.mode = "detailed";
  const amounts = otherScopes
    ? ([
        ["shared", 120000],
        ["self", 20000],
        ["partner", 30000],
      ] as const)
    : ([["shared", 120000]] as const);
  state.budget.categories = amounts.map(([scope], sortOrder) => ({
    id: scope,
    name: scope,
    description: "",
    active: true,
    sortOrder,
    shareMode: "inherit",
  }));
  state.budget.items = amounts.map(([scope, amountYen]) => ({
    id: scope + "-expense",
    categoryId: scope,
    purpose: scope,
    kind: "living-expense",
    scope,
    amountYen,
    origin: "actual",
    cycleUnit: "month",
    cycleValue: 1,
    occurrencesPerCycle: 1,
    shareMode: "inherit",
    source: { type: "manual" },
    memo: "",
    active: true,
  }));
  return state;
}
function selfExpenseInput(state: AppState): MonthlyProjection {
  return {
    memberId: self,
    scenario: state.savingsScenarios?.[0],
    expenseIds: new Set(["shared-expense"]),
    expenses: [
      { expenseId: "shared-expense", monthlyYen: { num: 60000n, den: 1n } },
    ],
  };
}

it("matches the household expense total and keeps the personal breakdown", () => {
  const state = detailed(ledger(), true);
  expect(budgetFigures(state)).toEqual(["500,000円", "170,000円", "330,000円"]);
  const { summary, portions } = readLiveBudget(state);
  expect(summary.categories.map((row) => row.householdExpenseYen)).toEqual([
    120000, 20000, 30000,
  ]);
  expect(
    summary.categories.reduce((sum, row) => sum + row.householdExpenseYen, 0),
  ).toBe(summary.householdExpenseYen);
  expect(household(state).expenseYen).toBe(80000);
  expect(
    [...(portions ?? [])].map(([id, value]) => [id, value.num / value.den]),
  ).toEqual([
    ["shared-expense", 60000n],
    ["self-expense", 20000n],
    ["partner-expense", 0n],
  ]);
  expect(savingsDisplay(state).row(jan)).toEqual([
    "500,000",
    "170,000",
    "630,000",
    "未入力",
  ]);
});

it("keeps household expenses when the unsaved live view receives the personal share", () => {
  const state = detailed(ledger());
  expect(savingsDisplay(state, selfExpenseInput(state)).row(jan)).toEqual([
    "500,000",
    "120,000",
    "680,000",
    "未入力",
  ]);
  const saved = { ...state, savingsScenarios: initialSavings(self) };
  expect(savingsDisplay(saved, selfExpenseInput(saved)).row(jan)).toEqual([
    "0",
    "60,000",
    "140,000",
    "未入力",
  ]);
});

it("replaces only the personal living expense and excludes matching expense IDs", () => {
  const state = detailed(ledger());
  const [scenario] = initialSavings(self);
  scenario.rules = [
    {
      id: "living",
      householdLiving: true,
      revisions: [
        {
          effectiveFrom: jan,
          isActive: true,
          livingChange: true,
          schedule: schedule("生活費変更", "expense", 50000),
        },
        { effectiveFrom: feb, isActive: false },
      ],
    },
    {
      id: "duplicate-cycle",
      revisions: [
        {
          effectiveFrom: jan,
          isActive: true,
          cycle: { start: jan, interval: 1 },
          budgetExpenseId: "shared-expense",
          schedule: schedule("同費目周期", "expense", 60000),
        },
      ],
    },
  ];
  scenario.singles.push(
    {
      id: "duplicate-single",
      date: feb + "-01",
      label: "同費目単発",
      direction: "expense",
      yen: 60000,
      budgetExpenseId: "shared-expense",
    },
    {
      id: "independent",
      date: "2027-03-20",
      label: "独立費目",
      direction: "expense",
      yen: 2000,
      budgetExpenseId: "other",
    },
  );
  state.savingsScenarios = [scenario];
  expect(savingsDisplay(state).row(jan)).toEqual([
    "500,000",
    "110,000",
    "690,000",
    "未入力",
  ]);
  expect(savingsDisplay(state).row(feb)).toEqual([
    "500,000",
    "120,000",
    "1,070,000",
    "未入力",
  ]);
  expect(savingsDisplay(state).row("2027-03")).toEqual([
    "500,000",
    "122,000",
    "1,448,000",
    "未入力",
  ]);
  expect(scenario.rules[0]?.revisions[0]).toMatchObject({
    schedule: { amount: { yen: 50000 } },
  });
});

it("counts an income override without replacing the same month's living expenses", () => {
  const state = detailed(ledger());
  const [scenario] = initialSavings(self);
  scenario.rules.push({
    id: "living",
    householdLiving: true,
    revisions: [
      {
        effectiveFrom: jan,
        isActive: true,
        livingChange: true,
        schedule: schedule("生活費変更", "expense", 50000),
      },
    ],
  });
  scenario.overrides.push({
    ruleId: "living",
    month: jan,
    schedule: schedule("月別手入力収入", "income", 150000),
  });
  scenario.singles.push({
    id: "duplicate-single",
    date: jan + "-01",
    label: "同費目単発",
    direction: "expense",
    yen: 60000,
    budgetExpenseId: "shared-expense",
  });
  state.savingsScenarios = [scenario];
  const display = savingsDisplay(parseAppState(state));
  expect(display.row(jan)).toEqual(["450,000", "120,000", "630,000", "未入力"]);
  expect(display.detail(jan)).toContain("月初 300,000円 ／ 月末 630,000円");
  expect(display.row(feb)).toEqual([
    "500,000",
    "110,000",
    "1,020,000",
    "未入力",
  ]);
  expect(display.detail(feb)).toContain("月初 630,000円 ／ 月末 1,020,000円");
});

it("leaves formally imported income and its personal opening intact", () => {
  const state = ledger();
  const [scenario] = initialSavings(self);
  const imported = adopt(
    scenario,
    { kind: "salary", id: "salary", yen: 150000 },
    jan,
    25,
  ).scenario;
  state.savingsScenarios = [imported];
  const before = JSON.stringify(state);
  const display = savingsDisplay(state);
  expect(display.row(jan)).toEqual(["150,000", "0", "350,000", "未入力"]);
  expect(display.detail(jan)).toContain("月初 200,000円 ／ 月末 350,000円");
  expect(JSON.stringify(state)).toBe(before);
});

it("keeps a dated adopted receipt and its approved personal opening", () => {
  vi.setSystemTime(new Date("2026-08-25T04:00:00Z"));
  const state = changeActual(
    changeActual(ledger(false), self, "2026-07", 200000),
    partner,
    "2026-07",
    100000,
  );
  const plan = calculatedTakeHome("self-calculated", self);
  state.takeHomePlans = [plan];
  const receipts = takeHomeDepositsBasis(state, self, plan.id);
  const dated = deriveScheduledReceipts(
    state,
    self,
    plan.id,
    [
      { id: "august", label: "確定入金", date: "2026-08-30", yen: 150000 },
      {
        id: "remaining",
        label: "年内残額",
        date: "2026-12-25",
        yen: receipts.annual - 150000,
      },
    ],
    "dated-income",
    "v1",
  );
  const opening = { date: "2026-07-31", yen: 200000 };
  const [scenario] = initialSavings(self);
  scenario.opening = { mode: "manual", ...opening };
  state.savingsScenarios = [scenario];
  state.cashflow = confirmSourceLink(
    state,
    scenario,
    opening,
    saveUpstreamSchedule(emptyCashflow, dated),
    [dated],
    today(),
  );
  const snapshot = JSON.stringify(state);
  const display = savingsDisplay(state);
  expect(display.row("2026-08")).toEqual(["150,000", "0", "350,000", "未入力"]);
  expect(display.detail("2026-08")).toContain(
    "月初 200,000円 ／ 月末 350,000円",
  );
  expect(display.row("2026-09")).toEqual(["0", "0", "350,000", "未入力"]);
  expect(JSON.stringify(state)).toBe(snapshot);
});

it("keeps automatic cash out of the dated CSV rows and leaves unknown balances blank", async () => {
  vi.stubGlobal("window", { setTimeout });
  const exportBlob = vi.spyOn(URL, "createObjectURL");
  try {
    savingsDisplay(ledger()).button("表示中の表をCSV保存")?.onclick?.();
    const automatic = await (exportBlob.mock.calls[0]?.[0] as Blob).text();
    expect(automatic.trim().split("\r\n")).toHaveLength(1);

    savingsDisplay(withSingle(ledger(), 200000))
      .button("表示中の表をCSV保存")
      ?.onclick?.();
    const known = await (exportBlob.mock.calls[1]?.[0] as Blob).text();
    expect(known.trim().split("\r\n").slice(1)).toEqual([
      '"2027-01-20","手入力",200000,500000',
    ]);

    savingsDisplay(withSingle(ledger(false), 200000))
      .button("表示中の表をCSV保存")
      ?.onclick?.();
    const unknown = await (exportBlob.mock.calls[2]?.[0] as Blob).text();
    expect(unknown.trim().split("\r\n").slice(1)).toEqual([
      '"2027-01-20","手入力",200000,',
    ]);
  } finally {
    for (const call of exportBlob.mock.results) {
      if (call.type === "return") URL.revokeObjectURL(call.value);
    }
    exportBlob.mockRestore();
  }
});
