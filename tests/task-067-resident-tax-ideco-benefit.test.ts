import { resolveConfirmedTakeHomeContext } from "./fixtures/take-home-eligibility";
import { bonusInsuranceInput } from "../src/domain/take-home-bonus-insurance";
import { describe, expect, it } from "vitest";
import { Store } from "../src/app/store";
import { createInitialState, type AppState } from "../src/domain/state";
import { createIdecoPlan, type IdecoPlan } from "../src/domain/ideco";
import { createCalculatedTakeHomePlan } from "../src/domain/take-home-plan";
import {
  calculateIdecoTaxBenefitComparison,
  estimateCurrentYearResidentTaxYen,
} from "../src/domain/take-home-current-context";
import { calculateTakeHomeFromState } from "../src/domain/take-home-linked-calculator";
import { createIdecoRenderer } from "../src/modules/investments/ideco-view";

function required<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message);
  return value;
}

function buildLinkedFixture(options?: {
  manualResidentTaxYen?: number | null;
  otherStatutoryDeductionYen?: number;
  otherIncomeDeductionsYen?: number;
  monthlyIdecoYen?: number;
  paidYen?: number;
}): {
  state: AppState;
  idecoPlan: IdecoPlan;
  member: AppState["members"][number];
} {
  const state = createInitialState();
  const self = required(state.members[0], "self member missing");
  self.birthDate = "1990-04-01";
  self.residencePrefecture = "JP-13";

  const scenarioId = "scenario-self-standard";
  state.investmentScenarios.push({
    id: scenarioId,
    memberId: self.id,
    kind: "standard",
    annualReturnBasisPoints: 300,
    annualFeeBasisPoints: 10,
    annualInflationBasisPoints: 100,
  });

  const idecoPlan = createIdecoPlan({
    id: "ideco-self-1",
    memberId: self.id,
    activeScenarioId: scenarioId,
  });
  idecoPlan.participantCategory = "category2";
  idecoPlan.participantCategoryConfirmed = true;
  idecoPlan.employerPensionType = "none";
  idecoPlan.matchingContributionActive = false;
  idecoPlan.idecoPlusActive = false;
  idecoPlan.annualUnitContributionActive = false;
  idecoPlan.startMonth = "2026-01";
  idecoPlan.monthlyContributionYen = options?.monthlyIdecoYen ?? 20_000;
  idecoPlan.currentBalanceYen = 100_000;
  idecoPlan.currentContributionTotalYen = 100_000;
  idecoPlan.monthlyFeeYen = 171;
  idecoPlan.projectionTarget = { type: "month", month: "2050-12" };
  idecoPlan.taxContributionSnapshots = [
    {
      taxYear: 2026,
      paidThroughMonth: "2026-05",
      paidYen: options?.paidYen ?? 80_000,
    },
  ];
  state.idecoPlans.push(idecoPlan);

  const takeHomePlan = createCalculatedTakeHomePlan({
    id: "th-self-2026",
    memberId: self.id,
    targetYear: 2026,
    birthDate: self.birthDate,
    residencePrefecture: "JP-13",
  });
  takeHomePlan.inputMode = "annual";
  takeHomePlan.compensation.annualTaxableSalaryYen = 6_000_000;
  takeHomePlan.employment.oneEmployerFullYearConfirmed = true;
  takeHomePlan.employment.salaryIncomeOnlyConfirmed = true;
  takeHomePlan.socialInsurance.mode = "manual";
  takeHomePlan.socialInsurance.standardRemunerationMode = "manual-total";
  takeHomePlan.socialInsurance.manual = {
    annualHealthInsuranceYen: 300_000,
    annualCareInsuranceYen: 0,
    annualAdditionalInsuranceYen: 0,
    annualPensionYen: 540_000,
    annualEmploymentInsuranceYen: 36_000,
    annualOtherStatutoryDeductionYen: options?.otherStatutoryDeductionYen ?? 0,
  };
  takeHomePlan.deductions.idecoContributionMode = "linked";
  takeHomePlan.deductions.linkedIdecoPlanId = idecoPlan.id;
  takeHomePlan.deductions.annualOtherIncomeDeductionsYen =
    options?.otherIncomeDeductionsYen ?? 0;
  if (options?.manualResidentTaxYen === null) {
    takeHomePlan.residentTax.mode = "unsupported-uncomputed";
    takeHomePlan.residentTax.annualResidentTaxYen = null;
    takeHomePlan.residentTax.zeroYenConfirmed = false;
  } else {
    takeHomePlan.residentTax.mode = "manual-annual";
    takeHomePlan.residentTax.assessmentYear = 2026;
    takeHomePlan.residentTax.annualResidentTaxYen =
      options?.manualResidentTaxYen ?? 250_000;
    takeHomePlan.residentTax.zeroYenConfirmed =
      (options?.manualResidentTaxYen ?? 250_000) === 0;
  }
  state.takeHomePlans.push(takeHomePlan);

  return { state, idecoPlan, member: self };
}

describe("TASK-067 (#6): resident tax estimate includes other statutory deductions once", () => {
  it("reduces estimated resident tax when annualOtherStatutoryDeductionYen is provided and floors at 0", () => {
    const withoutOther = estimateCurrentYearResidentTaxYen({
      annualTaxableSalaryYen: 6_000_000,
      annualSocialInsuranceYen: 876_000,
      annualIdecoContributionYen: 220_000,
    });
    const withOther = estimateCurrentYearResidentTaxYen({
      annualTaxableSalaryYen: 6_000_000,
      annualSocialInsuranceYen: 876_000,
      annualOtherStatutoryDeductionYen: 100_000,
      annualIdecoContributionYen: 220_000,
    });
    expect(withoutOther - withOther).toBe(10_000);

    const zeroBoundary = estimateCurrentYearResidentTaxYen({
      annualTaxableSalaryYen: 6_000_000,
      annualSocialInsuranceYen: 876_000,
      annualOtherStatutoryDeductionYen: Number.MAX_SAFE_INTEGER,
      annualIdecoContributionYen: 220_000,
    });
    expect(zeroBoundary).toBe(0);

    expect(() =>
      estimateCurrentYearResidentTaxYen({
        annualTaxableSalaryYen: 6_000_000,
        annualSocialInsuranceYen: 876_000,
        annualOtherStatutoryDeductionYen: -1,
        annualIdecoContributionYen: 0,
      }),
    ).toThrow();
  });

  it("applies annualOtherStatutoryDeductionYen once in fallback estimate, ignores annualOtherIncomeDeductionsYen, and preserves manual resident tax", () => {
    const base = buildLinkedFixture({
      manualResidentTaxYen: null,
      otherStatutoryDeductionYen: 0,
      otherIncomeDeductionsYen: 0,
    });
    const withOtherStatutory = buildLinkedFixture({
      manualResidentTaxYen: null,
      otherStatutoryDeductionYen: 120_000,
      otherIncomeDeductionsYen: 0,
    });
    const withOtherIncome = buildLinkedFixture({
      manualResidentTaxYen: null,
      otherStatutoryDeductionYen: 120_000,
      otherIncomeDeductionsYen: 500_000,
    });

    const rBase = resolveConfirmedTakeHomeContext(base.state, "2026-06-01");
    const rStatutory = resolveConfirmedTakeHomeContext(
      withOtherStatutory.state,
      "2026-06-01",
    );
    const rIncome = resolveConfirmedTakeHomeContext(
      withOtherIncome.state,
      "2026-06-01",
    );

    expect(rBase.status).toBe("persisted");
    expect(rStatutory.status).toBe("persisted");
    expect(rIncome.status).toBe("persisted");
    if (
      rBase.status === "persisted" &&
      rStatutory.status === "persisted" &&
      rIncome.status === "persisted"
    ) {
      expect(
        required(rBase.result.residentTaxYen, "base residentTaxYen") -
          required(
            rStatutory.result.residentTaxYen,
            "statutory residentTaxYen",
          ),
      ).toBe(12_000);
      expect(rIncome.result.residentTaxYen).toBe(
        rStatutory.result.residentTaxYen,
      );
    }

    const manual = buildLinkedFixture({
      manualResidentTaxYen: 310_000,
      otherStatutoryDeductionYen: 120_000,
    });
    const rManual = resolveConfirmedTakeHomeContext(manual.state, "2026-06-01");
    expect(rManual.status).toBe("persisted");
    if (rManual.status === "persisted") {
      expect(rManual.result.residentTaxYen).toBe(310_000);
    }
  });

  it("preserves TASK-064 regression: negative statutory take-home stays incomplete", () => {
    const { state } = buildLinkedFixture({
      manualResidentTaxYen: 7_000_000,
    });
    const resolved = resolveConfirmedTakeHomeContext(state, "2026-06-01");
    expect(resolved.status).toBe("persisted");
    if (resolved.status === "persisted") {
      expect(resolved.result.status).toBe("incomplete");
      expect(resolved.result.annualTakeHomeYen).toBeNull();
    }
  });
});

describe("TASK-067 (#5): iDeCo tax benefit comparison and opt-in resident tax estimate", () => {
  it("TASK-071 does not derive iDeCo tax benefits from an unconfirmed automatic bonus", () => {
    const { state, idecoPlan, member } = buildLinkedFixture({
      manualResidentTaxYen: null,
    });
    const plan = required(state.takeHomePlans[0], "take-home fixture missing");
    if (plan.mode !== "calculated") throw new Error("calculated plan required");
    plan.inputMode = "monthly";
    plan.socialInsurance.mode = "kyokai-auto";
    plan.socialInsurance.standardRemunerationMode =
      "estimate-from-remuneration";
    plan.socialInsurance.employerPrefecture = "JP-13";
    plan.compensation.monthlyTaxableSalaryYen = 450_000;
    plan.compensation.bonuses = [
      {
        id: "independent-bonus",
        paymentDetails: "entered",
        paymentDate: "2026-06-20",
        grossYen: 250_000,
        socialInsuranceEligible: true,
        employmentInsuranceEligible: true,
      },
    ];
    const compare = () =>
      calculateIdecoTaxBenefitComparison(
        state,
        idecoPlan,
        member,
        "2026-06-01",
        { includeResidentTaxEstimate: true },
      );
    expect(compare()).toMatchObject({
      incomeTaxBenefitYen: null,
      residentTaxBenefitYen: null,
      totalTaxBenefitYen: null,
      messages: [expect.stringContaining("賞与の社会保険区分")],
    });
    plan.bonusInsuranceConfirmation = {
      treatment: "ordinary",
      scope: bonusInsuranceInput(plan, member).scope,
    };
    expect(compare().totalTaxBenefitYen).toBeGreaterThan(0);
  });

  it("keeps resident tax and total uncomputed until opted in, then computes both independently of manual resident tax", () => {
    const { state, idecoPlan, member } = buildLinkedFixture({
      manualResidentTaxYen: 250_000,
      otherStatutoryDeductionYen: 50_000,
    });
    const beforeOptIn = calculateIdecoTaxBenefitComparison(
      state,
      idecoPlan,
      member,
      "2026-06-01",
      { includeResidentTaxEstimate: false },
    );
    expect(beforeOptIn.incomeTaxBenefitYen).toBeGreaterThan(0);
    expect(beforeOptIn.residentTaxBenefitYen).toBeNull();
    expect(beforeOptIn.totalTaxBenefitYen).toBeNull();

    const afterOptIn = calculateIdecoTaxBenefitComparison(
      state,
      idecoPlan,
      member,
      "2026-06-01",
      { includeResidentTaxEstimate: true },
    );
    expect(afterOptIn.incomeTaxBenefitYen).toBe(
      beforeOptIn.incomeTaxBenefitYen,
    );
    expect(afterOptIn.residentTaxBenefitYen).toBe(22_000);
    expect(afterOptIn.totalTaxBenefitYen).toBe(
      required(afterOptIn.incomeTaxBenefitYen, "incomeTaxBenefitYen") +
        required(afterOptIn.residentTaxBenefitYen, "residentTaxBenefitYen"),
    );

    const differentManual = buildLinkedFixture({
      manualResidentTaxYen: 999_000,
      otherStatutoryDeductionYen: 50_000,
    });
    const afterOptInDifferentManual = calculateIdecoTaxBenefitComparison(
      differentManual.state,
      differentManual.idecoPlan,
      differentManual.member,
      "2026-06-01",
      { includeResidentTaxEstimate: true },
    );
    expect(afterOptInDifferentManual.residentTaxBenefitYen).toBe(
      afterOptIn.residentTaxBenefitYen,
    );

    const unenteredResident = buildLinkedFixture({
      manualResidentTaxYen: null,
      otherStatutoryDeductionYen: 50_000,
    });
    const regularTakeHome = calculateTakeHomeFromState(
      unenteredResident.state,
      required(
        unenteredResident.state.takeHomePlans[0],
        "unentered take-home plan",
      ),
      unenteredResident.member,
      "2026-06-01",
    );
    expect(regularTakeHome.status).toBe("incomplete");

    const unenteredBefore = calculateIdecoTaxBenefitComparison(
      unenteredResident.state,
      unenteredResident.idecoPlan,
      unenteredResident.member,
      "2026-06-01",
      { includeResidentTaxEstimate: false },
    );
    expect(unenteredBefore.incomeTaxBenefitYen).toBe(
      beforeOptIn.incomeTaxBenefitYen,
    );
    expect(unenteredBefore.residentTaxBenefitYen).toBeNull();
    expect(unenteredBefore.totalTaxBenefitYen).toBeNull();

    const unenteredAfter = calculateIdecoTaxBenefitComparison(
      unenteredResident.state,
      unenteredResident.idecoPlan,
      unenteredResident.member,
      "2026-06-01",
      { includeResidentTaxEstimate: true },
    );
    expect(unenteredAfter.incomeTaxBenefitYen).toBe(
      afterOptIn.incomeTaxBenefitYen,
    );
    expect(unenteredAfter.residentTaxBenefitYen).toBe(22_000);
    expect(unenteredAfter.totalTaxBenefitYen).toBe(
      required(unenteredAfter.incomeTaxBenefitYen, "unentered incomeTax") +
        22_000,
    );
  });

  it("returns uncomputed with reasons for unsupported year, missing snapshot, ambiguous linkage, and TASK-064 incomplete take-home", () => {
    const { state, idecoPlan, member } = buildLinkedFixture();

    const unsupported = calculateIdecoTaxBenefitComparison(
      state,
      idecoPlan,
      member,
      "2027-06-01",
      { includeResidentTaxEstimate: true },
    );
    expect(unsupported.incomeTaxBenefitYen).toBeNull();
    expect(unsupported.residentTaxBenefitYen).toBeNull();
    expect(unsupported.totalTaxBenefitYen).toBeNull();
    expect(unsupported.messages[0]).toContain("2027年");

    const missingSnapshot = structuredClone(state);
    const missingIdeco = required(
      missingSnapshot.idecoPlans[0],
      "missing ideco plan",
    );
    const missingMember = required(
      missingSnapshot.members[0],
      "missing member",
    );
    missingIdeco.taxContributionSnapshots = [];
    const missingResult = calculateIdecoTaxBenefitComparison(
      missingSnapshot,
      missingIdeco,
      missingMember,
      "2026-06-01",
      { includeResidentTaxEstimate: true },
    );
    expect(missingResult.incomeTaxBenefitYen).toBeNull();
    expect(missingResult.residentTaxBenefitYen).toBeNull();

    const ambiguous = structuredClone(state);
    const secondPlan = structuredClone(
      required(ambiguous.takeHomePlans[0], "base take-home plan"),
    );
    secondPlan.id = "th-self-2026-dup";
    ambiguous.takeHomePlans.push(secondPlan);
    const ambiguousResult = calculateIdecoTaxBenefitComparison(
      ambiguous,
      required(ambiguous.idecoPlans[0], "ambiguous ideco"),
      required(ambiguous.members[0], "ambiguous member"),
      "2026-06-01",
      { includeResidentTaxEstimate: true },
    );
    expect(ambiguousResult.incomeTaxBenefitYen).toBeNull();
    expect(ambiguousResult.residentTaxBenefitYen).toBeNull();

    const negativeTakeHome = buildLinkedFixture({
      manualResidentTaxYen: 7_000_000,
    });
    const negResult = calculateIdecoTaxBenefitComparison(
      negativeTakeHome.state,
      negativeTakeHome.idecoPlan,
      negativeTakeHome.member,
      "2026-06-01",
      { includeResidentTaxEstimate: true },
    );
    expect(negResult.incomeTaxBenefitYen).toBeNull();
    expect(negResult.residentTaxBenefitYen).toBeNull();
  });

  it("resets transient opt-in on uncheck, member switch, tax-year change, view reopen, and plan switch without mutating AppState", () => {
    interface FakeEl {
      tagName: string;
      textContent: string;
      className: string;
      type: string;
      value: string;
      checked: boolean;
      disabled: boolean;
      dataset: Record<string, string>;
      children: (FakeEl | string)[];
      listeners: Record<string, (() => void)[]>;
      append: (...nodes: (FakeEl | string)[]) => void;
      replaceChildren: () => void;
      setAttribute: (k: string, v: string) => void;
      addEventListener: (event: string, fn: () => void) => void;
      dispatchChange: () => void;
    }
    function makeEl(tag: string): FakeEl {
      const el: FakeEl = {
        tagName: tag,
        textContent: "",
        className: "",
        type: "",
        value: "",
        checked: false,
        disabled: false,
        dataset: {},
        children: [],
        listeners: {},
        append(...nodes: (FakeEl | string)[]) {
          for (const item of nodes) this.children.push(item);
        },
        replaceChildren() {
          this.children = [];
        },
        setAttribute() {},
        addEventListener(event: string, fn: () => void) {
          this.listeners[event] ??= [];
          this.listeners[event].push(fn);
        },
        dispatchChange() {
          for (const fn of this.listeners.change ?? []) fn();
        },
      };
      return el;
    }
    function walk(root: FakeEl, visitor: (el: FakeEl) => void): void {
      visitor(root);
      const children = (root as { children?: (FakeEl | string)[] }).children;
      if (!children) return;
      for (const child of children) {
        if (typeof child !== "string") walk(child, visitor);
      }
    }
    function findByTestId(root: FakeEl, testId: string): FakeEl {
      let found: FakeEl | undefined;
      walk(root, (el) => {
        const dataset = (el as { dataset?: Record<string, string> }).dataset;
        if (!found && dataset?.testid === testId) found = el;
      });
      if (!found) throw new Error(`missing testid: ${testId}`);
      return found;
    }
    const prevOption = (globalThis as { Option?: unknown }).Option;
    (globalThis as { Option?: unknown }).Option = class FakeOption {
      text: string;
      value: string;
      constructor(text = "", value = "") {
        this.text = text;
        this.value = value;
      }
    };
    try {
      const fakeDoc = {
        createElement: (tag: string) => makeEl(tag),
        createTextNode: (text: string) => text,
        createDocumentFragment: () => makeEl("fragment"),
      } as unknown as Document;

      const { state, idecoPlan } = buildLinkedFixture({
        manualResidentTaxYen: 250_000,
      });
      const beforeStateJson = JSON.stringify(state);
      const store = new Store(state);
      const main = makeEl("main");
      let currentRefDate = "2026-06-01";
      let idSeq = 1;
      const renderer = createIdecoRenderer({
        document: fakeDoc,
        store,
        createId: () => `id-${String(idSeq++)}`,
        requestRender: () => {
          main.replaceChildren();
          renderer(main as unknown as HTMLElement);
        },
        announceNumeric: () => {},
        getReferenceDate: () => currentRefDate,
      });

      const render = () => {
        main.replaceChildren();
        renderer(main as unknown as HTMLElement);
      };
      const readDl = () => {
        const entries = new Map<string, string>();
        const dts: FakeEl[] = [];
        const dds: FakeEl[] = [];
        walk(findByTestId(main, "ideco-result"), (el) => {
          if (el.tagName === "dt") dts.push(el);
          if (el.tagName === "dd") dds.push(el);
        });
        dts.forEach((dt, index) => {
          entries.set(dt.textContent, dds[index]?.textContent ?? "");
        });
        return entries;
      };

      render();
      let toggle = findByTestId(main, "ideco-resident-tax-estimate-toggle");
      expect(toggle.checked).toBe(false);
      expect(readDl().get("住民税軽減額")).toBe("未計算");
      expect(readDl().get("総税軽減額")).toBe("未計算");

      toggle.checked = true;
      toggle.dispatchChange();
      toggle = findByTestId(main, "ideco-resident-tax-estimate-toggle");
      expect(toggle.checked).toBe(true);
      expect(readDl().get("住民税軽減額")).toBe("22,000円");
      expect(readDl().get("総税軽減額")).not.toBe("未計算");
      expect(JSON.stringify(store.getState())).toBe(beforeStateJson);

      const thCheck = calculateTakeHomeFromState(
        store.getState(),
        required(store.getState().takeHomePlans[0], "takeHomePlans[0]"),
        required(store.getState().members[0], "members[0]"),
        "2026-06-01",
      );
      expect(thCheck.residentTaxYen).toBe(250_000);

      // Uncheck resets display
      toggle.checked = false;
      toggle.dispatchChange();
      expect(readDl().get("住民税軽減額")).toBe("未計算");

      // Re-check, then change taxYear 2026 -> 2027 -> 2026 on same renderer -> stays unchecked
      toggle = findByTestId(main, "ideco-resident-tax-estimate-toggle");
      toggle.checked = true;
      toggle.dispatchChange();
      expect(readDl().get("住民税軽減額")).toBe("22,000円");

      currentRefDate = "2027-06-01";
      render();
      toggle = findByTestId(main, "ideco-resident-tax-estimate-toggle");
      expect(toggle.checked).toBe(false);
      expect(readDl().get("住民税軽減額")).toBe("未計算");

      currentRefDate = "2026-06-01";
      render();
      toggle = findByTestId(main, "ideco-resident-tax-estimate-toggle");
      expect(toggle.checked).toBe(false);
      expect(readDl().get("住民税軽減額")).toBe("未計算");

      // Re-check, then switch member self -> partner -> self on same renderer -> stays unchecked
      toggle.checked = true;
      toggle.dispatchChange();
      expect(readDl().get("住民税軽減額")).toBe("22,000円");
      const memberSelect = findByTestId(main, "ideco-member-select");
      const partner = required(store.getState().members[1], "partner member");
      const selfMember = required(store.getState().members[0], "self member");
      memberSelect.value = partner.id;
      memberSelect.dispatchChange();
      const memberSelectAfter = findByTestId(main, "ideco-member-select");
      memberSelectAfter.value = selfMember.id;
      memberSelectAfter.dispatchChange();
      toggle = findByTestId(main, "ideco-resident-tax-estimate-toggle");
      expect(toggle.checked).toBe(false);
      expect(readDl().get("住民税軽減額")).toBe("未計算");

      // Re-check, then simulate route leave & re-entry on same renderer -> stays unchecked
      toggle.checked = true;
      toggle.dispatchChange();
      expect(readDl().get("住民税軽減額")).toBe("22,000円");
      main.replaceChildren();
      renderer(main as unknown as HTMLElement, { resetTransientState: true });
      toggle = findByTestId(main, "ideco-resident-tax-estimate-toggle");
      expect(toggle.checked).toBe(false);
      expect(readDl().get("住民税軽減額")).toBe("未計算");

      // Re-check, then switch the active plan from A to B and back to A.
      toggle.checked = true;
      toggle.dispatchChange();
      expect(readDl().get("住民税軽減額")).toBe("22,000円");

      const setPlanActive = (plan: IdecoPlan, active: boolean) => {
        store.dispatch({
          type: "update-ideco-plan",
          planId: plan.id,
          plan: { ...plan, active },
        });
        render();
      };
      setPlanActive(idecoPlan, false);
      const otherPlan = createIdecoPlan({
        id: "ideco-self-2",
        memberId: idecoPlan.memberId,
        activeScenarioId: idecoPlan.activeScenarioId,
      });
      store.dispatch({ type: "add-ideco-plan", plan: otherPlan });
      render();
      setPlanActive(otherPlan, false);
      setPlanActive(idecoPlan, true);

      // A is the first result card. B remains in the view, but is inactive.
      toggle = findByTestId(main, "ideco-resident-tax-estimate-toggle");
      expect(toggle.checked).toBe(false);
      expect(readDl().get("住民税軽減額")).toBe("未計算");
      expect(readDl().get("総税軽減額")).toBe("未計算");
    } finally {
      if (prevOption === undefined) {
        delete (globalThis as { Option?: unknown }).Option;
      } else {
        (globalThis as { Option?: unknown }).Option = prevOption;
      }
    }
  });
});
