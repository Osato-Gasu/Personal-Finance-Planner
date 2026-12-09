import { describe, expect, it } from "vitest";
import { Store } from "../src/app/store";
import { createBudgetRenderer } from "../src/modules/budget/budget-view";
import { calculateTakeHome } from "../src/domain/take-home-calculator";
import { resolveIncomeTarget } from "../src/domain/linked-value";
import { selectOverview } from "../src/domain/overview";
import {
  createInitialState,
  validateAppState,
  type AppState,
  type HouseholdMember,
} from "../src/domain/state";
import {
  createCalculatedTakeHomePlan,
  type CalculatedTakeHomePlan,
} from "../src/domain/take-home-plan";
import { resolveCurrentTakeHomeContext } from "../src/domain/take-home-current-context";

function required<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

function createSelfMember(): HouseholdMember {
  return {
    id: "member-self",
    role: "self",
    displayName: "本人",
    active: true,
    birthDate: "1990-01-01",
    residencePrefecture: "JP-13",
  };
}

function createManualPlan(options: {
  annualGrossYen: number;
  annualHealthInsuranceYen: number;
  annualResidentTaxYen?: number;
  id?: string;
}): CalculatedTakeHomePlan {
  const plan = createCalculatedTakeHomePlan({
    id: options.id ?? "take-home-self-2026",
    memberId: "member-self",
    targetYear: 2026,
    birthDate: "1990-01-01",
    residencePrefecture: "JP-13",
  });
  plan.inputMode = "annual";
  plan.compensation.annualTaxableSalaryYen = options.annualGrossYen;
  plan.compensation.annualNonTaxableCommutingYen = 0;
  plan.compensation.annualOtherTaxableSalaryYen = 0;
  plan.employment.oneEmployerFullYearConfirmed = true;
  plan.employment.salaryIncomeOnlyConfirmed = true;
  plan.socialInsurance.mode = "manual";
  plan.socialInsurance.standardRemunerationMode = "manual-total";
  plan.socialInsurance.manual = {
    annualHealthInsuranceYen: options.annualHealthInsuranceYen,
    annualCareInsuranceYen: 0,
    annualAdditionalInsuranceYen: 0,
    annualPensionYen: 0,
    annualEmploymentInsuranceYen: 0,
    annualOtherStatutoryDeductionYen: 0,
  };
  const residentTax = options.annualResidentTaxYen ?? 0;
  plan.residentTax = {
    mode: "manual-annual",
    assessmentYear: 2026,
    annualResidentTaxYen: residentTax,
    zeroYenConfirmed: residentTax === 0,
    municipalityNote: "",
  };
  return plan;
}

function createStateWithPlan(
  plan: CalculatedTakeHomePlan,
  linkMode: "auto" | "explicit" = "auto",
): AppState {
  const state = createInitialState();
  const self = required(state.members[0], "missing self member");
  self.birthDate = "1990-01-01";
  self.residencePrefecture = "JP-13";
  state.takeHomePlans = [plan];
  const target = required(
    state.incomeTargets.find((candidate) => candidate.memberId === self.id),
    "missing self income target",
  );
  target.manualYen = 250_000;
  if (linkMode === "auto") {
    state.budgetIncomePolicies = [
      { targetId: target.id, mode: "auto-take-home" },
    ];
    state.links = [];
  } else {
    state.budgetIncomePolicies = [];
    state.links = [
      {
        id: "link-self-take-home",
        sourceType: "take-home-result",
        sourceId: plan.id,
        field: "averageMonthlyTakeHomeYen",
        targetId: target.id,
        active: true,
      },
    ];
  }
  return state;
}

describe("TASK-064 negative statutory take-home handling", () => {
  it("returns incomplete when statutory deductions exceed annual gross (100 vs 166)", () => {
    const member = createSelfMember();
    const plan = createManualPlan({
      annualGrossYen: 100,
      annualHealthInsuranceYen: 166,
    });

    const result = calculateTakeHome(plan, member);

    expect(result.status).toBe("incomplete");
    expect(result.annualTakeHomeYen).toBeNull();
    expect(result.averageMonthlyTakeHomeYen).toBeNull();
    expect(result.deductionRatePercent).toBeNull();
    expect(result.warnings.join(" ")).toContain("法定控除合計");
  });

  it("handles exact boundary: gross=100 with deductions=99, 100, 101 and 0/0", () => {
    const member = createSelfMember();

    const below = calculateTakeHome(
      createManualPlan({ annualGrossYen: 100, annualHealthInsuranceYen: 99 }),
      member,
    );
    expect(below.status).toBe("complete");
    expect(below.annualTakeHomeYen).toBe(1);
    expect(below.averageMonthlyTakeHomeYen).toBe(0);

    const exactZero = calculateTakeHome(
      createManualPlan({ annualGrossYen: 100, annualHealthInsuranceYen: 100 }),
      member,
    );
    expect(exactZero.status).toBe("complete");
    expect(exactZero.annualTakeHomeYen).toBe(0);
    expect(exactZero.averageMonthlyTakeHomeYen).toBe(0);
    expect(exactZero.deductionRatePercent).toBe(100);

    const exceededByOne = calculateTakeHome(
      createManualPlan({ annualGrossYen: 100, annualHealthInsuranceYen: 101 }),
      member,
    );
    expect(exceededByOne.status).toBe("incomplete");
    expect(exceededByOne.annualTakeHomeYen).toBeNull();
    expect(exceededByOne.averageMonthlyTakeHomeYen).toBeNull();
    expect(exceededByOne.deductionRatePercent).toBeNull();

    const zeroGrossZeroDeduction = calculateTakeHome(
      createManualPlan({ annualGrossYen: 0, annualHealthInsuranceYen: 0 }),
      member,
    );
    expect(zeroGrossZeroDeduction.status).toBe("complete");
    expect(zeroGrossZeroDeduction.annualTakeHomeYen).toBe(0);
    expect(zeroGrossZeroDeduction.deductionRatePercent).toBe(0);
  });

  it("does not pass negative take-home to auto budget, explicit link, or overview", () => {
    const negativePlan = createManualPlan({
      annualGrossYen: 100,
      annualHealthInsuranceYen: 166,
    });

    const autoState = createStateWithPlan(negativePlan, "auto");
    const autoTargetId = required(
      autoState.incomeTargets[0],
      "missing auto target",
    ).id;
    const autoLinked = resolveIncomeTarget(
      autoState,
      autoTargetId,
      "2026-08-25",
    );
    expect(autoLinked.status).toBe("broken-link");
    if (autoLinked.status === "broken-link") {
      expect(autoLinked.warning).toContain(
        "auto-take-home-uncomputed:incomplete",
      );
    }

    const explicitState = createStateWithPlan(
      structuredClone(negativePlan),
      "explicit",
    );
    const explicitTargetId = required(
      explicitState.incomeTargets[0],
      "missing explicit target",
    ).id;
    const explicitLinked = resolveIncomeTarget(
      explicitState,
      explicitTargetId,
      "2026-08-25",
    );
    expect(explicitLinked.status).toBe("broken-link");
    if (explicitLinked.status === "broken-link") {
      expect(explicitLinked.warning).toContain("uncomputed-link:incomplete");
    }

    const overview = selectOverview(autoState, "2026-08-25");
    const selfOverview = overview.members.find(
      (member) => member.role === "self",
    );
    expect(selfOverview?.takeHomeStatus).toBe("incomplete");
    expect(selfOverview?.takeHomeMonthlyYen).toBeNull();
    expect(selfOverview?.grossMonthlyYen).toBeNull();
    expect(selfOverview?.afterLivingExpenseYen).toBeNull();
    expect(overview.household.takeHomeMonthlyYen).toBeNull();
    expect(
      overview.warnings.some((warning) =>
        warning.message.includes("法定控除合計"),
      ),
    ).toBe(true);
  });

  it("keeps household budget deficit after positive take-home as a valid negative metric", () => {
    const plan = createManualPlan({
      annualGrossYen: 1_200_000,
      annualHealthInsuranceYen: 0,
    });
    const state = createStateWithPlan(plan, "auto");
    state.budget.mode = "simple";
    state.budget.simpleMonthlyExpenseYen = 150_000;
    state.budget.globalSelfShareBasisPoints = 10_000;

    const overview = selectOverview(state, "2026-08-25");
    const selfOverview = overview.members.find(
      (member) => member.role === "self",
    );
    expect(selfOverview?.takeHomeStatus).toBe("complete");
    expect(selfOverview?.takeHomeMonthlyYen).toBe(100_000);
    expect(selfOverview?.afterLivingExpenseYen).toBe(-50_000);
    expect(
      overview.warnings.some(
        (warning) => warning.code === "after-living-negative",
      ),
    ).toBe(true);
  });

  it("returns incomplete for payroll-linked and resident-tax-estimate paths when deductions exceed gross", () => {
    const state = createInitialState();
    const self = required(state.members[0], "missing self member");
    self.birthDate = "1990-01-01";
    self.residencePrefecture = "JP-13";
    state.payrollPlans = [
      {
        id: "payroll-self-2026",
        memberId: self.id,
        targetYear: 2026,
        active: true,
        baseMonthlyYen: 1_000,
        taxableAllowanceMonthlyYen: 0,
        averageMonthlyOvertimeMinutes: 0,
        scheduledMonthlyMinutes: 10_000,
        overtimeRateBasisPoints: 12_500,
        monthlyNonTaxableCommutingYen: 0,
        commutingFuelEstimate: {
          averageWorkdaysPerMonthTenths: null,
          roundTripDistanceKmTenths: null,
          fuelEfficiencyKmPerLiterTenths: null,
          gasolinePriceYenPerLiter: null,
        },
        commutingAllowanceMode: "legacy-monthly",
        nonTaxableCommutingAllowanceYenPerWorkday: 800,
        bonuses: [],
      },
    ];

    const resolution = resolveCurrentTakeHomeContext(state, "2026-08-25");
    expect(resolution.status).toBe("transient-preview");
    if (resolution.status !== "transient-preview") return;
    expect(resolution.result.status).toBe("incomplete");
    expect(resolution.result.annualTakeHomeYen).toBeNull();
    expect(resolution.result.averageMonthlyTakeHomeYen).toBeNull();
    expect(resolution.result.deductionRatePercent).toBeNull();
  });

  it("allows saving, reloading, re-editing, and switching complete -> incomplete -> complete without stale values", async () => {
    const validPlan = createManualPlan({
      annualGrossYen: 1_200_000,
      annualHealthInsuranceYen: 120_000,
    });
    const initial = createStateWithPlan(validPlan, "auto");
    const targetId = required(
      initial.incomeTargets[0],
      "missing initial target",
    ).id;
    let savedState: AppState | null = null;
    const store = new Store(initial, {
      save(state: AppState) {
        savedState = structuredClone(state);
      },
    });

    // 1. Valid state
    expect(
      resolveIncomeTarget(store.getState(), targetId, "2026-08-25"),
    ).toEqual({
      status: "selected",
      valueYen: 90_000,
      sourceId: validPlan.id,
    });

    // 2. Edit to negative take-home (gross 100, deductions 166) -> must save without out-of-range rejection
    const negativeDraft = structuredClone(validPlan);
    negativeDraft.compensation.annualTaxableSalaryYen = 100;
    negativeDraft.socialInsurance.manual.annualHealthInsuranceYen = 166;
    await store.dispatchFromUi({
      type: "update-take-home-plan",
      planId: validPlan.id,
      plan: negativeDraft,
    });

    expect(savedState).not.toBeNull();
    // Reload from persisted JSON
    const reloaded = JSON.parse(JSON.stringify(savedState)) as AppState;
    validateAppState(reloaded);
    const reloadedLinked = resolveIncomeTarget(
      reloaded,
      targetId,
      "2026-08-25",
    );
    expect(reloadedLinked.status).toBe("broken-link");
    const reloadedOverview = selectOverview(reloaded, "2026-08-25");
    const selfReloaded = reloadedOverview.members.find(
      (member) => member.role === "self",
    );
    expect(selfReloaded?.takeHomeStatus).toBe("incomplete");
    expect(selfReloaded?.takeHomeMonthlyYen).toBeNull();
    expect(reloaded.takeHomePlans[0]?.mode).toBe("calculated");

    // 3. Re-edit back to valid state -> recovers cleanly without stale error
    const recoveredDraft = structuredClone(negativeDraft);
    recoveredDraft.compensation.annualTaxableSalaryYen = 2_400_000;
    recoveredDraft.socialInsurance.manual.annualHealthInsuranceYen = 0;
    await store.dispatchFromUi({
      type: "update-take-home-plan",
      planId: validPlan.id,
      plan: recoveredDraft,
    });

    const recoveredLinked = resolveIncomeTarget(
      store.getState(),
      targetId,
      "2026-08-25",
    );
    expect(recoveredLinked.status).toBe("selected");
    if (recoveredLinked.status === "selected") {
      expect(recoveredLinked.valueYen).toBeGreaterThan(0);
    }
    const recoveredOverview = selectOverview(store.getState(), "2026-08-25");
    expect(
      recoveredOverview.members.find((member) => member.role === "self")
        ?.takeHomeStatus,
    ).toBe("complete");
  });

  it.each(["auto", "explicit"] as const)(
    "renders empty uncomputed income input (preserving manualYen) on broken-link and recovers on normal for %s link",
    async (linkMode) => {
      interface FakeEl {
        tagName: string;
        children: FakeEl[];
        attributes: Record<string, string>;
        dataset: Record<string, string>;
        classList: { add(): void; remove(): void; toggle(): void };
        className: string;
        textContent: string;
        name: string;
        type: string;
        value: string;
        placeholder: string;
        required: boolean;
        readOnly: boolean;
        disabled: boolean;
        checked: boolean;
        selected: boolean;
        min: string;
        max: string;
        step: string;
        rows: number;
        id: string;
        htmlFor: string;
        append(...nodes: (FakeEl | string)[]): void;
        setAttribute(k: string, v: string): void;
        addEventListener(): void;
      }
      function makeEl(tagName: string): FakeEl {
        const el: FakeEl = {
          tagName,
          children: [],
          attributes: {},
          dataset: {},
          classList: {
            add() {
              // no-op
            },
            remove() {
              // no-op
            },
            toggle() {
              // no-op
            },
          },
          className: "",
          textContent: "",
          name: "",
          type: "",
          value: "",
          placeholder: "",
          required: false,
          readOnly: false,
          disabled: false,
          checked: false,
          selected: false,
          min: "",
          max: "",
          step: "",
          rows: 0,
          id: "",
          htmlFor: "",
          append(...nodes: (FakeEl | string)[]) {
            for (const n of nodes) {
              if (typeof n !== "string") this.children.push(n);
            }
          },
          setAttribute(k: string, v: string) {
            this.attributes[k] = v;
          },
          addEventListener() {
            // no-op
          },
        };
        return el;
      }
      function findInput(root: FakeEl, name: string): FakeEl | undefined {
        if (root.tagName === "input" && root.name === name) return root;
        for (const child of root.children) {
          const found = findInput(child, name);
          if (found) return found;
        }
        return undefined;
      }
      const fakeDoc = {
        createElement: (tag: string) => makeEl(tag),
        createTextNode: (text: string) => text,
        createDocumentFragment: () => makeEl("fragment"),
      } as unknown as Document;

      const validPlan = createManualPlan({
        annualGrossYen: 1_200_000,
        annualHealthInsuranceYen: 120_000,
      });
      const initial = createStateWithPlan(validPlan, linkMode);
      const store = new Store(initial);
      const render = createBudgetRenderer({
        browserWindow: {} as unknown as Window,
        document: fakeDoc,
        store,
        createId: () => "id-1",
        requestRender: () => {
          // no-op
        },
        getReferenceDate: () => "2026-08-25",
      });

      const renderAndGetSelfIncome = (): FakeEl => {
        const main = makeEl("main");
        render(main as unknown as HTMLElement);
        return required(
          findInput(main, "self-income"),
          "missing self-income input",
        );
      };

      // 1. Normal: shows calculated monthly take-home (90,000)
      const normalInput = renderAndGetSelfIncome();
      expect(normalInput.value).toBe("90000");
      expect(normalInput.readOnly).toBe(true);

      // 2. Deductions exceed gross (100 vs 166): input is empty with "未算出" placeholder, manualYen (250,000) preserved
      const negativeDraft = structuredClone(validPlan);
      negativeDraft.compensation.annualTaxableSalaryYen = 100;
      negativeDraft.socialInsurance.manual.annualHealthInsuranceYen = 166;
      await store.dispatchFromUi({
        type: "update-take-home-plan",
        planId: validPlan.id,
        plan: negativeDraft,
      });
      const brokenInput = renderAndGetSelfIncome();
      expect(brokenInput.value).toBe("");
      expect(brokenInput.placeholder).toBe("未算出");
      expect(brokenInput.required).toBe(false);
      expect(brokenInput.readOnly).toBe(true);
      expect(store.getState().incomeTargets[0]?.manualYen).toBe(250_000);

      // 3. Recover to normal: shows new calculated monthly take-home
      const recoveredDraft = structuredClone(negativeDraft);
      recoveredDraft.compensation.annualTaxableSalaryYen = 2_400_000;
      recoveredDraft.socialInsurance.manual.annualHealthInsuranceYen = 0;
      await store.dispatchFromUi({
        type: "update-take-home-plan",
        planId: validPlan.id,
        plan: recoveredDraft,
      });
      const recoveredInput = renderAndGetSelfIncome();
      expect(Number(recoveredInput.value)).toBeGreaterThan(0);
      expect(recoveredInput.placeholder).toBe("");
      expect(recoveredInput.readOnly).toBe(true);
    },
  );
});
