import {
  needsSocialInsuranceRepair,
  SOCIAL_INSURANCE_PAIR_ERROR,
  type TakeHomePairPolicy,
} from "./take-home-plan";
import {
  SCHEMA_VERSION,
  parseAppState,
  parseSchemaVersion9AppState,
  parseSchemaVersion8AppState,
  parseSchemaVersion7AppState,
  parseSchemaVersion6AppState,
  parseSchemaVersion5AppState,
  parseLegacyAppState,
  parseSchemaVersion4AppState,
  parseSchemaVersion3AppState,
  parseSchemaVersion2AppState,
  validateAppState,
  type AppState,
  type BudgetCategory,
  type ExpenseItem,
  type HouseholdMember,
  type IncomeTarget,
  type SchemaVersion9AppState,
  type SchemaVersion8AppState,
  type SchemaVersion2AppState,
  type SchemaVersion3AppState,
  type SchemaVersion4AppState,
  type SchemaVersion5AppState,
  type SchemaVersion6AppState,
  type SchemaVersion7AppState,
  defaultBackupMetadata,
  defaultLifePlanState,
} from "./state";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function uniqueId(preferred: string, used: Set<string>): string {
  let candidate = preferred;
  let suffix = 2;
  while (used.has(candidate)) candidate = `${preferred}-${String(suffix++)}`;
  used.add(candidate);
  return candidate;
}

export function migrateToCurrentState(
  value: unknown,
  pairPolicy: TakeHomePairPolicy = "strict",
): AppState {
  if (isRecord(value) && value.schemaVersion === SCHEMA_VERSION)
    return parseAppState(value, pairPolicy);
  const state = migrateState(value);
  if (
    pairPolicy === "strict" &&
    state.takeHomePlans.some(needsSocialInsuranceRepair)
  )
    throw new Error(SOCIAL_INSURANCE_PAIR_ERROR);
  return state;
}

// Historical shapes are validated and migrated without interpreting the pair.
// The caller decides whether to enforce it on the migrated v10 state.
function migrateState(value: unknown): AppState {
  if (!isRecord(value)) throw new Error("state must be an object");
  if (
    Object.hasOwn(value, "monthEnds") &&
    (!Array.isArray(value.monthEnds) || value.monthEnds.length !== 0)
  )
    throw new Error("旧形式に月末実績を含めることはできません。");
  if (Object.hasOwn(value, "savingsScenarios"))
    throw new Error("旧形式に貯金シナリオを含めることはできません。");
  if (value.schemaVersion === 9)
    return migrateV9Owned(
      parseSchemaVersion9AppState(value, "preserve-saved-pair"),
    );
  if (value.schemaVersion === 8)
    return migrateV9Owned(
      migrateV8Owned(parseSchemaVersion8AppState(value, "preserve-saved-pair")),
    );
  if (value.schemaVersion === 7)
    return migrateV9Owned(
      migrateV8Owned(
        migrateV7Owned(
          parseSchemaVersion7AppState(value, "preserve-saved-pair"),
        ),
      ),
    );
  if (value.schemaVersion === 6)
    return migrateV9Owned(
      migrateV8Owned(
        migrateV7Owned(
          migrateV6Owned(
            parseSchemaVersion6AppState(value, "preserve-saved-pair"),
          ),
        ),
      ),
    );
  if (value.schemaVersion === 5)
    return migrateV9Owned(
      migrateV8Owned(
        migrateV7Owned(
          migrateV6Owned(
            migrateV5Owned(
              parseSchemaVersion5AppState(value, "preserve-saved-pair"),
            ),
          ),
        ),
      ),
    );
  if (value.schemaVersion === 4)
    return migrateV9Owned(
      migrateV8Owned(
        migrateV7Owned(
          migrateV6Owned(
            migrateV5Owned(
              migrateV4Owned(
                parseSchemaVersion4AppState(value, "preserve-saved-pair"),
              ),
            ),
          ),
        ),
      ),
    );
  if (value.schemaVersion === 3)
    return migrateV9Owned(
      migrateV8Owned(
        migrateV7Owned(
          migrateV6Owned(
            migrateV5Owned(
              migrateV4Owned(
                migrateV3Owned(
                  parseSchemaVersion3AppState(value, "preserve-saved-pair"),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  if (value.schemaVersion === 2)
    return migrateV9Owned(
      migrateV8Owned(
        migrateV7Owned(
          migrateV6Owned(
            migrateV5Owned(
              migrateV4Owned(
                migrateV3Owned(
                  migrateV2Owned(parseSchemaVersion2AppState(value)),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  if (value.schemaVersion !== 1) throw new Error("unsupported schema version");

  const legacy = parseLegacyAppState(value);
  const usedMemberIds = new Set(legacy.members.map((member) => member.id));
  const members: HouseholdMember[] = legacy.members.map((member) => ({
    ...member,
  }));
  if (!members.some((member) => member.role === "partner")) {
    members.push({
      id: uniqueId("member-partner", usedMemberIds),
      role: "partner",
      displayName: "相手",
      active: false,
    });
  }

  const usedTargetIds = new Set(
    legacy.incomeTargets.map((target) => target.id),
  );
  const incomeTargets: IncomeTarget[] = legacy.incomeTargets.map((target) => ({
    ...target,
  }));
  for (const member of members) {
    if (!incomeTargets.some((target) => target.memberId === member.id)) {
      incomeTargets.push({
        id: uniqueId(`budget-income-${member.id}`, usedTargetIds),
        memberId: member.id,
        manualYen: 0,
      });
    }
  }

  const categories: BudgetCategory[] = [];
  const items: ExpenseItem[] = [];
  if (legacy.livingExpenses.length > 0) {
    const categoryId = "migration-living-expenses";
    categories.push({
      id: categoryId,
      name: "移行済み生活費",
      description: "schema version 1から移行した費目",
      shareMode: "inherit",
      sortOrder: 0,
      active: true,
    });
    const roles = new Map(members.map((member) => [member.id, member.role]));
    for (const legacyExpense of legacy.livingExpenses) {
      const role = roles.get(legacyExpense.memberId);
      if (!role) throw new Error("living expense member is missing");
      items.push({
        id: legacyExpense.id,
        categoryId,
        purpose: `移行費目 ${legacyExpense.id}`,
        kind: "living-expense",
        scope: role,
        amountYen: legacyExpense.amountYen,
        cycleValue: 1,
        cycleUnit: "month",
        occurrencesPerCycle: 1,
        shareMode: "inherit",
        source: { type: "manual" },
        memo: `v1:${legacyExpense.id}`,
        active: true,
      });
    }
  }

  const migrated: SchemaVersion2AppState = {
    schemaVersion: 2,
    activeRoute: legacy.activeRoute,
    members,
    takeHomeInputs: legacy.takeHomeInputs.map((input) => ({ ...input })),
    incomeTargets,
    links: legacy.links.map((link) => ({ ...link })),
    budget: {
      mode: "detailed",
      burdenRatioBps: 5000,
      burdenRatioAdopted: false,
      simpleMonthlyExpenseYen: 0,
      simpleMonthlyExpenseEdited: false,
      categories,
      items,
    },
    contributionSources: legacy.contributionSources.map((source) => ({
      ...source,
    })),
  };
  return migrateV9Owned(
    migrateV8Owned(
      migrateV7Owned(
        migrateV6Owned(
          migrateV5Owned(
            migrateV4Owned(migrateV3Owned(migrateV2Owned(migrated))),
          ),
        ),
      ),
    ),
  );
}

function migrateV2Owned(
  previous: SchemaVersion2AppState,
): SchemaVersion3AppState {
  return {
    schemaVersion: 3,
    activeRoute: previous.activeRoute,
    members: previous.members,
    takeHomePlans: previous.takeHomeInputs.map((input) => ({
      id: input.id,
      memberId: input.memberId,
      targetYear: null,
      mode: "legacy-manual" as const,
      manualAverageMonthlyTakeHomeYen: input.fixtureMonthlyTakeHomeYen,
      active: true,
    })),
    incomeTargets: previous.incomeTargets,
    links: previous.links,
    budget: previous.budget,
    contributionSources: previous.contributionSources,
  };
}

function migrateV3Owned(
  previous: SchemaVersion3AppState,
): SchemaVersion4AppState {
  return {
    ...previous,
    schemaVersion: 4,
    nisaPlans: [],
    investmentScenarios: [],
  };
}

function migrateV4Owned(
  previous: SchemaVersion4AppState,
): SchemaVersion5AppState {
  return {
    ...previous,
    schemaVersion: 5,
    takeHomePlans: previous.takeHomePlans.map((plan) =>
      plan.mode === "calculated"
        ? {
            ...plan,
            deductions: {
              ...plan.deductions,
              idecoContributionMode: "manual" as const,
              linkedIdecoPlanId: null,
            },
          }
        : plan,
    ),
    idecoPlans: [],
  };
}

function migrateV5Owned(
  previous: SchemaVersion5AppState,
): SchemaVersion6AppState {
  return {
    ...previous,
    schemaVersion: 6,
    backup: defaultBackupMetadata(),
  };
}

function migrateV6Owned(
  previous: SchemaVersion6AppState,
): SchemaVersion7AppState {
  return {
    ...previous,
    schemaVersion: 7,
    lifePlan: defaultLifePlanState(),
  };
}

export function migrateV6(
  previous: SchemaVersion6AppState,
): SchemaVersion7AppState {
  return migrateV6Owned(structuredClone(previous));
}

function migrateV7Owned(
  previous: SchemaVersion7AppState,
): SchemaVersion8AppState {
  return {
    ...previous,
    schemaVersion: 8,
    activeRoute:
      previous.activeRoute === "life-plan" ? "overview" : previous.activeRoute,
    payrollPlans: [],
    takeHomeCompensationBindings: [],
    budgetIncomePolicies: [],
  };
}

export function migrateV7(
  previous: SchemaVersion7AppState,
): SchemaVersion8AppState {
  return migrateV7Owned(structuredClone(previous));
}

function migrateV8Owned(
  previous: SchemaVersion8AppState,
  pairPolicy: TakeHomePairPolicy = "preserve-saved-pair",
): SchemaVersion9AppState {
  return parseSchemaVersion9AppState(
    {
      ...previous,
      schemaVersion: 9,
      payrollPlans: previous.payrollPlans.map((plan) => ({
        ...plan,
        commutingFuelEstimate: {
          averageWorkdaysPerMonthTenths: null,
          roundTripDistanceKmTenths: null,
          fuelEfficiencyKmPerLiterTenths: null,
          gasolinePriceYenPerLiter: null,
        },
      })),
    },
    pairPolicy,
  );
}

export function migrateV8(
  previous: SchemaVersion8AppState,
): SchemaVersion9AppState {
  return migrateV8Owned(structuredClone(previous), "strict");
}

function migrateV9Owned(
  previous: SchemaVersion9AppState,
  pairPolicy: TakeHomePairPolicy = "preserve-saved-pair",
): AppState {
  const migrated: AppState = {
    ...previous,
    schemaVersion: 10,
    monthEnds: [],
    payrollPlans: previous.payrollPlans.map((plan) => ({
      ...plan,
      commutingAllowanceMode: "legacy-monthly",
      nonTaxableCommutingAllowanceYenPerWorkday: 800,
    })),
  };
  validateAppState(migrated, pairPolicy);
  return migrated;
}

export function migrateV9(previous: SchemaVersion9AppState): AppState {
  return migrateV9Owned(structuredClone(previous), "strict");
}
