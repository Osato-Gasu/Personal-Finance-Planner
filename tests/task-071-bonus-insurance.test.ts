import {
  confirmedTakeHomeOptions,
  resolveConfirmedIncomeTarget,
  resolveConfirmedTakeHomeContext,
} from "./fixtures/take-home-eligibility";
import { describe, expect, it } from "vitest";
import { StorageRepository } from "../src/data/storage-repository";
import {
  createInitialState,
  parseAppState,
  reduceState,
} from "../src/domain/state";
import { calculateTakeHome } from "../src/domain/take-home-calculator";
import {
  createCalculatedTakeHomePlan,
  type BonusPayment,
  type CalculatedTakeHomePlan,
} from "../src/domain/take-home-plan";
import {
  bonusInsuranceInput,
  bonusInsuranceInputFromState,
} from "../src/domain/take-home-bonus-insurance";
import { createTakeHomePreviewPersistenceAction } from "../src/domain/take-home-current-context";
import { calculateTakeHomeFromState } from "../src/domain/take-home-linked-calculator";
import {
  adaptAnnualBonuses,
  EMPTY_COMMUTING_FUEL_ESTIMATE,
  type PayrollPlan,
} from "../src/domain/payroll";
import { selectOverview } from "../src/domain/overview";

const date = "2026-06-01";
function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined)
    throw new Error("fixture data missing");
  return value;
}

function row(month: string, id = month, grossYen = 100_600): BonusPayment {
  return {
    id,
    paymentDate: `2026-${month}-20`,
    grossYen,
    socialInsuranceEligible: true,
    employmentInsuranceEligible: true,
  };
}

function fixture(bonuses: BonusPayment[] = []) {
  const state = createInitialState();
  const member = required(state.members[0]);
  member.birthDate = "1990-01-01";
  member.residencePrefecture = "JP-13";
  const plan = createCalculatedTakeHomePlan({
    id: "test-th",
    memberId: member.id,
    targetYear: 2026,
    birthDate: member.birthDate,
    residencePrefecture: "JP-13",
  });
  plan.inputMode = "monthly";
  plan.employment.oneEmployerFullYearConfirmed = true;
  plan.employment.salaryIncomeOnlyConfirmed = true;
  plan.socialInsurance.employerPrefecture = "JP-13";
  plan.compensation.monthlyTaxableSalaryYen = 320_000;
  plan.compensation.monthlyNonTaxableCommutingYen = 10_000;
  plan.compensation.bonuses = bonuses;
  plan.residentTax = {
    mode: "manual-annual",
    assessmentYear: 2026,
    annualResidentTaxYen: 230_000,
    zeroYenConfirmed: false,
    municipalityNote: "",
  };
  state.takeHomePlans = [plan];
  return { state, member, plan };
}

function payroll(bonuses: BonusPayment[], id = "test-payroll"): PayrollPlan {
  return {
    id,
    memberId: "member-self",
    targetYear: 2026,
    active: true,
    baseMonthlyYen: 320_000,
    taxableAllowanceMonthlyYen: 0,
    averageMonthlyOvertimeMinutes: 0,
    scheduledMonthlyMinutes: 9_600,
    overtimeRateBasisPoints: 12_500,
    monthlyNonTaxableCommutingYen: 10_000,
    commutingFuelEstimate: { ...EMPTY_COMMUTING_FUEL_ESTIMATE },
    commutingAllowanceMode: "legacy-monthly",
    nonTaxableCommutingAllowanceYenPerWorkday: 0,
    bonuses,
  };
}

function ordinary(
  plan: CalculatedTakeHomePlan,
  member: ReturnType<typeof fixture>["member"],
) {
  plan.bonusInsuranceConfirmation = {
    treatment: "ordinary",
    scope: bonusInsuranceInput(plan, member).scope,
  };
}

describe("TASK-071 bonus social insurance", () => {
  it("keeps an unresolved insurance pair unchanged until repair, then uses the ordinary default", () => {
    const { state, member, plan } = fixture([row("05"), row("10")]);
    plan.socialInsurance.standardRemunerationMode = "manual-total";
    const source = payroll([row("05"), row("10")]);
    state.payrollPlans = [source];
    state.takeHomeCompensationBindings = [
      {
        takeHomePlanId: plan.id,
        payrollPlanId: source.id,
        active: true,
      },
    ];
    const input = required(bonusInsuranceInputFromState(state, plan, member));
    plan.bonusInsuranceConfirmation = {
      treatment: "ordinary",
      scope: input.scope,
    };
    const prior = JSON.stringify(plan);
    const updated = reduceState(state, {
      type: "update-payroll-plan",
      planId: source.id,
      plan: { ...source, baseMonthlyYen: source.baseMonthlyYen + 1000 },
    });
    expect(JSON.stringify(updated.takeHomePlans[0])).toBe(prior);
    expect(
      resolveConfirmedTakeHomeContext(updated, date).result?.annualTakeHomeYen,
    ).toBeNull();
    const repaired = reduceState(updated, {
      type: "repair-take-home-social-insurance",
      repairs: [
        {
          planId: plan.id,
          mode: "kyokai-auto",
          standardRemunerationMode: "estimate-from-remuneration",
        },
      ],
    });
    expect(repaired.takeHomePlans[0]).not.toHaveProperty(
      "bonusInsuranceConfirmation",
    );
    const result = resolveConfirmedTakeHomeContext(repaired, date).result;
    expect(result?.status).toBe("complete");
  });

  it.each(["ordinary", "included-in-monthly", "unknown-or-mixed"] as const)(
    "invalidates an old confirmation matching the repaired pair during legacy handoff (%s)",
    (treatment) => {
      const { state, member, plan } = fixture(
        treatment === "ordinary"
          ? [{ ...row("05"), paymentDetails: "entered" }]
          : [],
      );
      plan.socialInsurance.manual.annualHealthInsuranceYen = 200_000;
      const scope = bonusInsuranceInput(plan, member).scope;
      plan.bonusInsuranceConfirmation = { treatment, scope };
      const unaffected = {
        ...structuredClone(plan),
        id: "unaffected",
        active: false,
      };
      ordinary(unaffected, member);
      state.takeHomePlans.push(unaffected);

      const repair = {
        type: "repair-take-home-social-insurance",
        repairs: [
          {
            planId: plan.id,
            mode: "kyokai-auto",
            standardRemunerationMode: "estimate-from-remuneration",
          },
        ],
      } as const;
      plan.socialInsurance.standardRemunerationMode = "manual-total";
      const legacy = JSON.stringify({ ...state, schemaVersion: 9 });
      const bytes = new TextEncoder().encode(legacy);
      const rejectWrite = () => {
        throw new Error("handoff normalization must not write to storage");
      };
      const repository = new StorageRepository({
        getItem: () => null,
        setItem: rejectWrite,
        removeItem: rejectWrite,
      });
      const saved = repository.inspectLegacyHandoffForRepair(bytes);
      expect(saved.takeHomePlans[0]).toEqual(plan);
      const backup = repository.normalizeLegacyHandoffJson(
        bytes,
        repair.repairs,
      );
      const verified = repository.normalizeLegacyHandoffJson(
        new TextEncoder().encode(backup),
      );
      const handoff = repository.prepareImport(verified).preview;

      const repaired = required(handoff.takeHomePlans[0]);
      if (repaired.mode !== "calculated") throw new Error("expected a repair");
      const repairedScope = required(
        bonusInsuranceInputFromState(handoff, repaired),
      ).scope;
      expect(repairedScope).toBe(scope);
      const result = resolveConfirmedTakeHomeContext(handoff, date).result;
      if (treatment === "ordinary") {
        expect(repaired).not.toHaveProperty("bonusInsuranceConfirmation");
        expect(result?.status).toBe("complete");
      } else {
        expect(result).toMatchObject({
          status: "incomplete",
          annualTakeHomeYen: null,
        });
        expect(repaired.bonusInsuranceConfirmation).toEqual({
          treatment,
          scope: "invalidated",
        });
        expect(result?.warnings[0]).toContain("再確認");
      }
      expect(repaired.compensation).toEqual(plan.compensation);
      expect(repaired.socialInsurance.manual).toEqual(
        plan.socialInsurance.manual,
      );
      expect(handoff.takeHomePlans[1]).toEqual(unaffected);
      expect(new TextDecoder().decode(bytes)).toBe(legacy);
      expect(handoff.takeHomePlans).toEqual(
        reduceState(saved, repair).takeHomePlans,
      );

      const confirmed = reduceState(handoff, {
        type: "confirm-bonus-insurance",
        planId: plan.id,
        confirmation: { treatment: "ordinary", scope: repairedScope },
      });
      expect(
        resolveConfirmedTakeHomeContext(confirmed, date).result,
      ).toMatchObject({
        status: "complete",
        annualGrossYen: treatment === "ordinary" ? 4_060_600 : 3_960_000,
      });
    },
  );

  it.each([
    ["02", "07"],
    ["02", "07", "11"],
    ["02", "05", "08", "11"],
  ])(
    "needs workplace confirmation independent of the row count (%s, %s)",
    (...months) => {
      const { plan, member } = fixture(months.map((month) => row(month)));
      expect(calculateTakeHome(plan, member)).toMatchObject({
        status: "incomplete",
        annualTakeHomeYen: null,
      });
      plan.bonusInsuranceConfirmation = {
        treatment: "included-in-monthly",
        scope: bonusInsuranceInput(plan, member).scope,
      };
      expect(calculateTakeHome(plan, member).warnings[0]).toContain(
        "組入れ額・適用月",
      );
      ordinary(plan, member);
      const calculated = calculateTakeHome(plan, member);
      expect(calculated.status).toBe("complete");
      expect(calculated.annualGrossYen).toBe(
        330_000 * 12 + 100_600 * months.length,
      );
      expect(calculated.annualNonTaxableCommutingYen).toBe(120_000);
      expect(
        calculated.socialInsuranceBasis.bonuses.map(
          (item) => item.healthStandardBonusYen,
        ),
      ).toEqual(months.map(() => 100_000));
      expect(
        calculated.socialInsuranceBasis.bonuses.map(
          (item) => item.pensionStandardBonusYen,
        ),
      ).toEqual(months.map(() => 100_000));
    },
  );

  it.each([
    [[row("06", "June-1"), row("06", "June-2")], "月内合算"],
    [
      [row("03"), { ...row("09"), socialInsuranceEligible: false }],
      "入力フラグだけでは",
    ],
    [[{ ...row("02"), paymentDate: "2026-02-30" }], "支給日"],
    [[{ ...row("02"), paymentDate: "2025-02-20" }], "支給日"],
  ] as const)(
    "fails closed with out-of-model bonus details",
    (rows, reason) => {
      const { plan, member } = fixture([...rows]);
      ordinary(plan, member);
      expect(calculateTakeHome(plan, member)).toMatchObject({
        status: "incomplete",
        pensionYen: null,
        incomeTaxBenefitFromIdecoYen: null,
        annualTakeHomeYen: null,
        warnings: [expect.stringContaining(reason)],
      });
    },
  );

  it("keeps the no-bonus path and manual amounts, but does not ignore a zero-row declaration", () => {
    const { plan, member } = fixture();
    expect(calculateTakeHome(plan, member).status).toBe("complete");
    const scope = bonusInsuranceInput(plan, member).scope;
    for (const treatment of [
      "unknown-or-mixed",
      "included-in-monthly",
    ] as const) {
      plan.bonusInsuranceConfirmation = { treatment, scope };
      expect(calculateTakeHome(plan, member)).toMatchObject({
        status: "incomplete",
        annualTakeHomeYen: null,
      });
    }
    plan.socialInsurance.mode = "manual";
    plan.socialInsurance.standardRemunerationMode = "manual-total";
    plan.socialInsurance.manual = {
      annualHealthInsuranceYen: 200_000,
      annualCareInsuranceYen: 0,
      annualAdditionalInsuranceYen: 3_000,
      annualPensionYen: 340_000,
      annualEmploymentInsuranceYen: 14_000,
      annualOtherStatutoryDeductionYen: 0,
    };
    expect(calculateTakeHome(plan, member)).toMatchObject({
      status: "complete",
      healthInsuranceYen: 200_000,
      pensionYen: 340_000,
    });
  });

  it("shares the ordinary default with budget without writing legacy confirmation metadata", () => {
    const { state, member, plan } = fixture([row("05"), row("10")]);
    const old = parseAppState(JSON.parse(JSON.stringify(state)));
    const before = JSON.stringify(old);
    const legacy = required(old.takeHomePlans[0]);
    expect(legacy).not.toHaveProperty("bonusInsuranceConfirmation");
    expect(calculateTakeHomeFromState(old, legacy, member, date).status).toBe(
      "incomplete",
    );
    const result = resolveConfirmedTakeHomeContext(old, date).result;
    expect(result?.status).toBe("complete");
    expect(
      resolveConfirmedIncomeTarget(old, "budget-income-self", date),
    ).toMatchObject({
      status: "selected",
      valueYen: result?.averageMonthlyTakeHomeYen,
    });
    expect(
      selectOverview(
        old,
        date,
        confirmedTakeHomeOptions(old, date),
      ).members.find((item) => item.role === "self")?.takeHomeMonthlyYen,
    ).toBe(result?.averageMonthlyTakeHomeYen);
    expect(JSON.stringify(old)).toBe(before);
    ordinary(plan, member);
    const restored = parseAppState(JSON.parse(JSON.stringify(state)));
    expect(restored.takeHomePlans[0]).toHaveProperty(
      "bonusInsuranceConfirmation",
      plan.bonusInsuranceConfirmation,
    );
    expect(
      resolveConfirmedIncomeTarget(restored, "budget-income-self", date).status,
    ).toBe("selected");
  });

  it("recalculates after edits without reviving an old saved confirmation", () => {
    const edits: ((draft: CalculatedTakeHomePlan) => void)[] = [
      (draft) => {
        required(draft.compensation.bonuses[0]).grossYen += 1;
      },
      (draft) => {
        required(draft.compensation.bonuses[0]).paymentDate = "2026-05-21";
      },
      (draft) => {
        required(draft.compensation.bonuses[0]).employmentInsuranceEligible =
          false;
      },
      (draft) => {
        draft.compensation.bonuses.push(row("08"));
      },
      (draft) => {
        draft.socialInsurance.employerPrefecture = "JP-14";
      },
      (draft) => {
        draft.socialInsurance.mode = "manual";
        draft.socialInsurance.standardRemunerationMode = "manual-total";
      },
      (draft) => {
        draft.socialInsurance.standardRemunerationMode =
          "exact-standard-remuneration";
      },
    ];
    for (const edit of edits) {
      const { state, member, plan } = fixture([row("05"), row("10")]);
      ordinary(plan, member);
      const changed = structuredClone(plan);
      edit(changed);
      const after = reduceState(state, {
        type: "update-take-home-plan",
        planId: plan.id,
        plan: changed,
      });
      expect(after.takeHomePlans[0]).not.toHaveProperty(
        "bonusInsuranceConfirmation",
      );
      const reverted = structuredClone(plan);
      // A delayed editor may still carry the old affirmative confirmation.
      const final = reduceState(after, {
        type: "update-take-home-plan",
        planId: plan.id,
        plan: reverted,
      });
      expect(final.takeHomePlans[0]).not.toHaveProperty(
        "bonusInsuranceConfirmation",
      );
      expect(resolveConfirmedTakeHomeContext(final, date).result?.status).toBe(
        "complete",
      );
    }
  });

  it("does not remove stale imported confirmation metadata on navigation or revive it after an edit", () => {
    const { state, plan, member } = fixture([row("05")]);
    ordinary(plan, member);
    const stale = {
      ...plan,
      socialInsurance: {
        ...plan.socialInsurance,
        employerPrefecture: "JP-14" as const,
      },
    };
    state.takeHomePlans = [stale];
    const navigated = reduceState(state, {
      type: "navigate",
      route: "take-home",
    });
    expect(navigated.takeHomePlans[0]).toHaveProperty(
      "bonusInsuranceConfirmation",
      plan.bonusInsuranceConfirmation,
    );
    expect(
      resolveConfirmedTakeHomeContext(navigated, date).result?.status,
    ).toBe("incomplete");
    const edited = reduceState(navigated, {
      type: "update-take-home-plan",
      planId: plan.id,
      plan,
    });
    expect(edited.takeHomePlans[0]).not.toHaveProperty(
      "bonusInsuranceConfirmation",
    );
    expect(resolveConfirmedTakeHomeContext(edited, date).result?.status).toBe(
      "incomplete",
    );
  });

  it("does not transfer a confirmation between people or target years", () => {
    const { member, plan } = fixture([row("05")]);
    ordinary(plan, member);
    const other = { ...member, id: "different-person" };
    expect(
      calculateTakeHome({ ...plan, memberId: other.id }, other).status,
    ).toBe("incomplete");
    expect(
      calculateTakeHome({ ...plan, targetYear: 2027 }, member).status,
    ).not.toBe("complete");
  });

  it.each(["included-in-monthly", "unknown-or-mixed"] as const)(
    "keeps a zero-bonus preview blocked after the employer prefecture changes (%s)",
    (treatment) => {
      const { state, member } = fixture();
      state.takeHomePlans = [];
      state.payrollPlans = [payroll([])];
      delete member.residencePrefecture;
      const before = JSON.stringify(state);
      const first = resolveConfirmedTakeHomeContext(state, date);
      if (first.status !== "transient-preview")
        throw new Error("preview required");
      const confirmation = { treatment, scope: first.bonusInput.scope };
      const changed = resolveConfirmedTakeHomeContext(state, date, {
        transientEmployerPrefecture: "JP-13",
        transientBonusInsuranceConfirmation: confirmation,
      });
      if (changed.status !== "transient-preview")
        throw new Error("preview required");
      expect(changed.plan.bonusInsuranceConfirmation).toEqual({
        treatment,
        scope: "invalidated",
      });
      expect(changed.result).toMatchObject({
        status: "incomplete",
        averageMonthlyTakeHomeYen: null,
        warnings: [expect.stringContaining("再確認")],
      });
      expect(
        resolveConfirmedTakeHomeContext(state, date, {
          transientEmployerPrefecture: "JP-13",
        }).result?.status,
      ).toBe("complete");
      expect(
        resolveConfirmedTakeHomeContext(state, date, {
          transientEmployerPrefecture: "JP-13",
          transientBonusInsuranceConfirmation: {
            treatment: "ordinary",
            scope: changed.bonusInput.scope,
          },
        }).result?.status,
      ).toBe("complete");
      expect(JSON.stringify(state)).toBe(before);
    },
  );

  it("uses a linked annual row for a June estimate without treating it as actual payment", () => {
    const { state, member } = fixture();
    state.takeHomePlans = [];
    state.payrollPlans = [payroll([row("06")])];
    const before = JSON.stringify(state);
    const first = resolveConfirmedTakeHomeContext(state, date);
    if (first.status !== "transient-preview")
      throw new Error("preview required");
    const checked = resolveConfirmedTakeHomeContext(state, date, {
      transientBonusInsuranceConfirmation: {
        treatment: "ordinary",
        scope: first.bonusInput.scope,
      },
    });
    expect(checked.result).toMatchObject({
      status: "complete",
      estimatedPayrollBonus: {
        month: 6,
        grossYen: first.bonusInput.bonuses[0]?.grossYen,
      },
    });
    expect(checked.result?.assumptions.join(" ")).toContain("明細未確認");
    if (checked.status !== "transient-preview") throw new Error(checked.status);
    expect(checked.plan.compensation.bonuses).toEqual(
      first.plan.compensation.bonuses,
    );
    expect(JSON.stringify(state)).toBe(before);
    const manual = structuredClone(first.plan);
    manual.socialInsurance.mode = "manual";
    manual.socialInsurance.standardRemunerationMode = "manual-total";
    const linked = reduceState(
      state,
      createTakeHomePreviewPersistenceAction({ ...first, plan: manual }),
    );
    expect(
      calculateTakeHomeFromState(
        linked,
        required(linked.takeHomePlans[0]),
        member,
        date,
      ).warnings[0],
    ).toContain("手入力の社会保険料");
  });

  it.each(["new", "legacy-linked", "legacy-unlinked"] as const)(
    "does not treat an annual payroll snapshot as actual payment details (%s)",
    (format) => {
      const { state, member } = fixture();
      state.takeHomePlans = [];
      const annualRows = adaptAnnualBonuses({
        bonuses: [],
        annualBonusYen: 250_600,
        referenceDate: date,
        createId: () => "annual-total",
        allowMultipleReplacement: false,
      });
      const source = payroll(annualRows);
      state.payrollPlans = [source];
      const preview = resolveConfirmedTakeHomeContext(state, date, {
        transientEmployerPrefecture: "JP-13",
      });
      if (preview.status !== "transient-preview")
        throw new Error("preview required");
      const manual = structuredClone(preview.plan);
      manual.id = "saved-manual";
      manual.socialInsurance.mode = "manual";
      manual.socialInsurance.standardRemunerationMode = "manual-total";
      manual.socialInsurance.manual = {
        annualHealthInsuranceYen: 200_000,
        annualCareInsuranceYen: 0,
        annualAdditionalInsuranceYen: 3_000,
        annualPensionYen: 340_000,
        annualEmploymentInsuranceYen: 14_000,
        annualOtherStatutoryDeductionYen: 0,
      };
      let saved = reduceState(
        state,
        createTakeHomePreviewPersistenceAction({ ...preview, plan: manual }),
      );
      const getPlan = () => {
        const plan = required(saved.takeHomePlans[0]);
        if (plan.mode !== "calculated")
          throw new Error("calculated plan required");
        return plan;
      };
      const reload = () => {
        saved = parseAppState(JSON.parse(JSON.stringify(saved)));
      };
      if (format !== "new")
        delete required(getPlan().compensation.bonuses[0]).paymentDetails;
      if (format !== "legacy-unlinked") {
        reload();
        saved = reduceState(saved, {
          type: "set-take-home-compensation-binding",
          takeHomePlanId: manual.id,
          payrollPlanId: null,
        });
      } else {
        // An older version already unlinked the plan and discarded the source.
        saved.takeHomeCompensationBindings = [];
        saved.payrollPlans = [];
      }
      reload();
      expect(resolveConfirmedTakeHomeContext(saved, date).result).toMatchObject(
        {
          status: "complete",
          annualGrossYen: 330_000 * 12 + 250_600,
          healthInsuranceYen: 200_000,
          pensionYen: 340_000,
        },
      );
      const auto = structuredClone(getPlan());
      auto.socialInsurance.mode = "kyokai-auto";
      auto.socialInsurance.standardRemunerationMode =
        "estimate-from-remuneration";
      saved = reduceState(saved, {
        type: "update-take-home-plan",
        planId: auto.id,
        plan: auto,
      });
      const confirmOrdinary = () => {
        saved = reduceState(saved, {
          type: "confirm-bonus-insurance",
          planId: auto.id,
          confirmation: {
            treatment: "ordinary",
            scope: bonusInsuranceInput(getPlan(), member).scope,
          },
        });
      };
      confirmOrdinary();
      reload();
      expect(resolveConfirmedTakeHomeContext(saved, date).result).toMatchObject(
        {
          status: "incomplete",
          annualTakeHomeYen: null,
          warnings: [expect.stringContaining("実際の支給日・金額が未確認")],
        },
      );
      const retained = required(getPlan().compensation.bonuses[0]);
      expect(retained).toMatchObject(required(annualRows[0]));
      expect(getPlan().socialInsurance.manual).toEqual(
        manual.socialInsurance.manual,
      );
      expect(retained.paymentDetails).toBe(
        format === "new" ? "unverified" : undefined,
      );
      saved = reduceState(saved, {
        type: "update-bonus",
        planId: auto.id,
        bonusId: retained.id,
        bonus: {
          ...retained,
          paymentDate: "2026-12-18",
          grossYen: 250_600,
          paymentDetails: "entered",
        },
      });
      expect(getPlan().bonusInsuranceConfirmation).toBeUndefined();
      reload();
      expect(resolveConfirmedTakeHomeContext(saved, date).result).toMatchObject(
        {
          status: "complete",
          annualGrossYen: 330_000 * 12 + 250_600,
          socialInsuranceBasis: {
            bonuses: [
              expect.objectContaining({ pensionStandardBonusYen: 250_000 }),
            ],
          },
        },
      );
      expect(getPlan().socialInsurance.manual).toEqual(
        manual.socialInsurance.manual,
      );
    },
  );

  it("keeps an old annual-snapshot row awaiting actual details when another old row is edited", () => {
    const { state, member } = fixture();
    state.takeHomePlans = [];
    const annualRows = adaptAnnualBonuses({
      bonuses: [],
      annualBonusYen: 250_600,
      referenceDate: date,
      createId: () => "annual-total",
      allowMultipleReplacement: false,
    });
    state.payrollPlans = [payroll(annualRows)];
    const preview = resolveConfirmedTakeHomeContext(state, date, {
      transientEmployerPrefecture: "JP-13",
    });
    if (preview.status !== "transient-preview")
      throw new Error("preview required");
    const manual = structuredClone(preview.plan);
    manual.id = "saved-manual";
    manual.socialInsurance.mode = "manual";
    manual.socialInsurance.standardRemunerationMode = "manual-total";
    manual.socialInsurance.manual = {
      annualHealthInsuranceYen: 200_000,
      annualCareInsuranceYen: 0,
      annualAdditionalInsuranceYen: 3_000,
      annualPensionYen: 340_000,
      annualEmploymentInsuranceYen: 14_000,
      annualOtherStatutoryDeductionYen: 0,
    };
    let saved = reduceState(
      state,
      createTakeHomePreviewPersistenceAction({ ...preview, plan: manual }),
    );
    const getPlan = () => {
      const plan = required(saved.takeHomePlans[0]);
      if (plan.mode !== "calculated")
        throw new Error("calculated plan required");
      return plan;
    };
    const reload = () => {
      saved = parseAppState(JSON.parse(JSON.stringify(saved)));
    };
    // An older version saved the annual snapshot, unlinked it and then added
    // a zero-yen row; neither row records payment details.
    delete required(getPlan().compensation.bonuses[0]).paymentDetails;
    saved.takeHomeCompensationBindings = [];
    saved.payrollPlans = [];
    getPlan().compensation.bonuses.push({
      id: "old-zero",
      paymentDate: "2026-06-30",
      grossYen: 0,
      socialInsuranceEligible: true,
      employmentInsuranceEligible: true,
    });
    reload();
    const oldBytes = JSON.stringify(saved);
    expect(resolveConfirmedTakeHomeContext(saved, date).result?.status).toBe(
      "complete",
    );
    expect(JSON.stringify(saved)).toBe(oldBytes);
    const auto = structuredClone(getPlan());
    auto.socialInsurance.mode = "kyokai-auto";
    auto.socialInsurance.standardRemunerationMode =
      "estimate-from-remuneration";
    saved = reduceState(saved, {
      type: "update-take-home-plan",
      planId: auto.id,
      plan: auto,
    });
    expect(
      getPlan().compensation.bonuses.map((bonus) => bonus.paymentDetails),
    ).toEqual([undefined, undefined]);
    // Rows as rendered before any edit (no payment details).
    const [annual, zero] = getPlan().compensation.bonuses.map((bonus) =>
      structuredClone(bonus),
    );
    const staleAnnual = required(annual);
    const staleZero = required(zero);
    const edit = (bonus: BonusPayment) => {
      saved = reduceState(saved, {
        type: "update-bonus",
        planId: auto.id,
        bonusId: bonus.id,
        bonus,
      });
    };
    const confirmOrdinary = () => {
      saved = reduceState(saved, {
        type: "confirm-bonus-insurance",
        planId: auto.id,
        confirmation: {
          treatment: "ordinary",
          scope: bonusInsuranceInput(getPlan(), member).scope,
        },
      });
    };
    const blocked = () => {
      confirmOrdinary();
      reload();
      expect(resolveConfirmedTakeHomeContext(saved, date).result).toMatchObject(
        {
          status: "incomplete",
          annualTakeHomeYen: null,
          warnings: [expect.stringContaining("実際の支給日・金額が未確認")],
        },
      );
    };
    // R2 order: move the zero row to another month, then save a positive
    // amount through the ordinary inputs.
    edit({ ...staleZero, paymentDate: "2026-08-20" });
    edit({ ...staleZero, paymentDate: "2026-08-20", grossYen: 300_000 });
    reload();
    expect(
      getPlan().compensation.bonuses.map((bonus) => bonus.paymentDetails),
    ).toEqual(["unverified", undefined]);
    blocked();
    // Flag re-toggles from a stale render and reloading do not release the
    // original row.
    edit({ ...staleAnnual, socialInsuranceEligible: false });
    edit({ ...staleAnnual, socialInsuranceEligible: true });
    reload();
    expect(required(getPlan().compensation.bonuses[0]).paymentDetails).toBe(
      "unverified",
    );
    blocked();
    // Explicit actual details for the original row alone are not enough:
    // the edited old row has become the lone row without details.
    edit({
      ...staleAnnual,
      paymentDate: "2026-12-18",
      grossYen: 250_600,
      paymentDetails: "entered",
    });
    expect(required(getPlan().compensation.bonuses[1]).paymentDetails).toBe(
      "unverified",
    );
    blocked();
    edit({
      ...staleZero,
      paymentDate: "2026-08-20",
      grossYen: 300_000,
      paymentDetails: "entered",
    });
    confirmOrdinary();
    reload();
    expect(resolveConfirmedTakeHomeContext(saved, date).result).toMatchObject({
      status: "complete",
      annualGrossYen: 330_000 * 12 + 250_600 + 300_000,
      socialInsuranceBasis: {
        bonuses: [
          expect.objectContaining({ pensionStandardBonusYen: 300_000 }),
          expect.objectContaining({ pensionStandardBonusYen: 250_000 }),
        ],
      },
    });
    expect(getPlan().socialInsurance.manual).toEqual(
      manual.socialInsurance.manual,
    );
  });

  it("invalidates a linked confirmation on replacement and unlink, even for identical bonus rows", () => {
    const { state, member, plan } = fixture([row("05"), row("10")]);
    const source = payroll([row("05"), row("10")]);
    state.payrollPlans = [source];
    const action = {
      type: "set-take-home-compensation-binding",
      takeHomePlanId: plan.id,
      payrollPlanId: source.id,
    } as const;
    const bound = reduceState(state, action);
    const saved = required(bound.takeHomePlans[0]);
    if (saved.mode !== "calculated")
      throw new Error("calculated plan required");
    const input = required(bonusInsuranceInputFromState(bound, saved, member));
    const confirmation = { treatment: "ordinary", scope: input.scope } as const;
    const confirmed = reduceState(bound, {
      type: "confirm-bonus-insurance",
      planId: plan.id,
      confirmation,
    });
    expect(
      resolveConfirmedTakeHomeContext(confirmed, date).result?.status,
    ).toBe("complete");
    const unlinked = reduceState(confirmed, { ...action, payrollPlanId: null });
    expect(unlinked.takeHomePlans[0]).not.toHaveProperty(
      "bonusInsuranceConfirmation",
    );
    expect(resolveConfirmedTakeHomeContext(unlinked, date).result?.status).toBe(
      "complete",
    );
    const replaced = reduceState(confirmed, {
      type: "set-payroll-plan-active",
      planId: source.id,
      active: false,
    });
    const replacement = payroll(source.bonuses, "another-payroll");
    const available = reduceState(replaced, {
      type: "add-payroll-plan",
      plan: replacement,
    });
    const rebound = reduceState(available, {
      ...action,
      payrollPlanId: replacement.id,
    });
    expect(rebound.takeHomePlans[0]).not.toHaveProperty(
      "bonusInsuranceConfirmation",
    );
    expect(resolveConfirmedTakeHomeContext(rebound, date).result?.status).toBe(
      "complete",
    );
    expect(() =>
      reduceState(rebound, {
        type: "confirm-bonus-insurance",
        planId: plan.id,
        confirmation,
      }),
    ).toThrow("確認対象が変わりました");
  });
});
