import {
  isBudgetOriginKey,
  orderedBudgetItems,
  parseBudgetUi,
  type BudgetUi,
  type RepresentativeSlot,
} from "./budget-ui";
import { validateActuals, type SavingsActuals } from "./savings-actuals";
import { validateCashflow, type CashflowState } from "./cashflow";
import {
  initialSavings,
  validateSavings,
  type SavingsScenario,
} from "./savings";
import { monthlyExpenseRational } from "./checked-arithmetic";
import {
  bonusInsuranceInputFromState,
  confirmableSingleBonus,
  savedSinglePayment,
} from "./take-home-bonus-insurance";
import {
  invalidateBonusInsuranceConfirmation,
  scopeWithSinglePayment,
  needsSocialInsuranceRepair,
  usesAutomaticInsurance,
  repairSocialInsurancePairs,
  SOCIAL_INSURANCE_PAIR_ERROR,
  parseTakeHomePlan,
  type SocialInsurancePairRepair,
  type TakeHomePairPolicy,
  validateTakeHomePlan,
  type BonusPayment,
  type BonusInsuranceConfirmation,
  type CalculatedTakeHomePlan,
  type TakeHomePlan,
} from "./take-home-plan";
import { calculateTakeHome } from "./take-home-calculator";
import { resolveTakeHomeForIncomeLink } from "./linked-value";
import type { CurrentTakeHomeOptions } from "./take-home-current-context";
import {
  calculateNisaPlan,
  parseInvestmentScenario,
  parseNisaPlan,
  validateInvestmentScenario,
  validateNisaPlan,
  type InvestmentScenario,
  type NisaPlan,
} from "./nisa";
import {
  calculateIdecoPlan,
  parseIdecoPlan,
  validateIdecoPlan,
  type IdecoPlan,
} from "./ideco";
import {
  EMPTY_COMMUTING_FUEL_ESTIMATE,
  parsePayrollPlan,
  parseSchemaVersion9PayrollPlan,
  parseSchemaVersion8PayrollPlan,
  validatePayrollPlan,
  type PayrollPlan,
  type SchemaVersion9PayrollPlan,
  type SchemaVersion8PayrollPlan,
} from "./payroll";
import { isTakeHomeSupportedYear } from "./take-home-support";
import {
  changeMonthEnd,
  validateMonthEnds,
  type MonthEnd,
  type MonthEndChange,
} from "./month-end";

export const SCHEMA_VERSION = 10 as const;
export const PREVIOUS_SCHEMA_VERSION = 9 as const;
export const SCHEMA_VERSION_8 = 8 as const;
export const SCHEMA_VERSION_7 = 7 as const;
export const SCHEMA_VERSION_6 = 6 as const;
export const SCHEMA_VERSION_5 = 5 as const;
export const SCHEMA_VERSION_4 = 4 as const;
export const SCHEMA_VERSION_3 = 3 as const;
export const SCHEMA_VERSION_2 = 2 as const;
export const LEGACY_SCHEMA_VERSION = 1 as const;

export type MemberRole = "self" | "partner";
export type MemberId = string;
export type LegacyRouteIdV1ToV6 =
  "overview" | "budget" | "take-home" | "investments" | "settings";
export type SchemaVersion7RouteId = LegacyRouteIdV1ToV6 | "life-plan";
export type RouteId = LegacyRouteIdV1ToV6 | "payroll";
export type ShareMode = "inherit" | "custom";
export type ExpenseScope = "shared" | "self" | "partner";
export type CycleUnit = "day" | "week" | "month" | "year";

export interface HouseholdMember {
  id: MemberId;
  role: MemberRole;
  displayName: string;
  active: boolean;
  birthDate?: string | undefined;
  residencePrefecture?: string | undefined;
}

export interface TakeHomeInput {
  id: string;
  memberId: MemberId;
  fixtureMonthlyTakeHomeYen: number;
}

export interface IncomeTarget {
  id: string;
  memberId: MemberId;
  manualYen: number;
}

export interface LinkDefinition {
  id: string;
  targetId: string;
  sourceType: "take-home-result";
  sourceId: string;
  field: "averageMonthlyTakeHomeYen";
  active: boolean;
}

export interface LivingExpense {
  id: string;
  memberId: MemberId;
  kind: "living-expense";
  amountYen: number;
}

export interface ContributionSource {
  id: string;
  memberId: MemberId;
  kind: "asset-contribution";
  sourceType: "nisa-fixture" | "ideco-fixture";
  sourceId: string;
  amountYen: number;
  active: boolean;
}

export interface BurdenRatio {
  burdenRatioBps: number;
  burdenRatioAdopted: boolean;
}
export function sameBurdenRatio(a: BurdenRatio, b: BurdenRatio) {
  return (
    a.burdenRatioBps === b.burdenRatioBps &&
    a.burdenRatioAdopted === b.burdenRatioAdopted
  );
}

export type BurdenRatioUpdate =
  { kind: "unchanged" } | { kind: "confirm"; value: number };
export interface BudgetState extends BurdenRatio {
  mode: "detailed" | "simple";
  simpleMonthlyExpenseYen: number;
  simpleMonthlyExpenseEdited: boolean;
  categories: BudgetCategory[];
  items: ExpenseItem[];
}

export interface BudgetCategory {
  id: string;
  name: string;
  description: string;
  shareMode: ShareMode;
  selfShareBasisPoints?: number | undefined;
  sortOrder: number;
  active: boolean;
}

export interface ExpenseItem {
  id: string;
  categoryId: string;
  purpose: string;
  kind: "living-expense";
  scope: ExpenseScope;
  amountYen: number | null;
  origin?: "actual" | "provisional";
  archived?: boolean;
  selfSharePercent?: number;
  cycleValue: number;
  cycleUnit: CycleUnit;
  occurrencesPerCycle: number;
  shareMode: ShareMode;
  selfShareBasisPoints?: number | undefined;
  source: { type: "manual" };
  memo: string;
  active: boolean;
}

export interface LifePlanEvent {
  id: string;
  name: string;
  kind: "income" | "expense";
  startYear: number;
  endYear: number;
  annualAmountYen: number;
  memo: string;
  active: boolean;
}

export interface LifePlanState {
  baseReferenceDate: string | null;
  projectionStartYear: number | null;
  startingLiquidAssetsYen: number;
  projectionYears: number;
  events: LifePlanEvent[];
}

export interface TakeHomeCompensationBinding {
  takeHomePlanId: string;
  payrollPlanId: string;
  active: boolean;
}

export interface BudgetIncomePolicy {
  targetId: string;
  mode: "auto-take-home" | "legacy";
}

export interface AppState {
  ui?: BudgetUi;
  schemaVersion: 10;
  monthEnds?: MonthEnd[];
  savingsActuals?: SavingsActuals[];
  savingsScenarios?: [SavingsScenario];
  cashflow?: CashflowState;
  activeRoute: RouteId;
  members: HouseholdMember[];
  payrollPlans: PayrollPlan[];
  takeHomePlans: TakeHomePlan[];
  takeHomeCompensationBindings: TakeHomeCompensationBinding[];
  incomeTargets: IncomeTarget[];
  budgetIncomePolicies: BudgetIncomePolicy[];
  links: LinkDefinition[];
  budget: BudgetState;
  contributionSources: ContributionSource[];
  nisaPlans: NisaPlan[];
  investmentScenarios: InvestmentScenario[];
  idecoPlans: IdecoPlan[];
  backup: BackupMetadata;
  lifePlan: LifePlanState;
}

export interface SchemaVersion9AppState extends Omit<
  AppState,
  "schemaVersion" | "payrollPlans"
> {
  schemaVersion: 9;
  payrollPlans: SchemaVersion9PayrollPlan[];
}

export interface SchemaVersion8AppState extends Omit<
  AppState,
  "schemaVersion" | "payrollPlans"
> {
  schemaVersion: 8;
  payrollPlans: SchemaVersion8PayrollPlan[];
}

export interface SchemaVersion7AppState {
  schemaVersion: 7;
  activeRoute: SchemaVersion7RouteId;
  members: HouseholdMember[];
  takeHomePlans: TakeHomePlan[];
  incomeTargets: IncomeTarget[];
  links: LinkDefinition[];
  budget: BudgetState;
  contributionSources: ContributionSource[];
  nisaPlans: NisaPlan[];
  investmentScenarios: InvestmentScenario[];
  idecoPlans: IdecoPlan[];
  backup: BackupMetadata;
  lifePlan: LifePlanState;
}

export interface BackupMetadata {
  lastSuccessfulSaveAt: string | null;
  lastExportedAt: string | null;
  reminderIntervalDays: number;
  reminderDismissedUntil: string | null;
}

export interface SchemaVersion6AppState {
  schemaVersion: 6;
  activeRoute: LegacyRouteIdV1ToV6;
  members: HouseholdMember[];
  takeHomePlans: TakeHomePlan[];
  incomeTargets: IncomeTarget[];
  links: LinkDefinition[];
  budget: BudgetState;
  contributionSources: ContributionSource[];
  nisaPlans: NisaPlan[];
  investmentScenarios: InvestmentScenario[];
  idecoPlans: IdecoPlan[];
  backup: BackupMetadata;
}

export interface SchemaVersion5AppState {
  schemaVersion: 5;
  activeRoute: LegacyRouteIdV1ToV6;
  members: HouseholdMember[];
  takeHomePlans: TakeHomePlan[];
  incomeTargets: IncomeTarget[];
  links: LinkDefinition[];
  budget: BudgetState;
  contributionSources: ContributionSource[];
  nisaPlans: NisaPlan[];
  investmentScenarios: InvestmentScenario[];
  idecoPlans: IdecoPlan[];
}

export interface SchemaVersion4AppState {
  schemaVersion: 4;
  activeRoute: LegacyRouteIdV1ToV6;
  members: HouseholdMember[];
  takeHomePlans: TakeHomePlan[];
  incomeTargets: IncomeTarget[];
  links: LinkDefinition[];
  budget: BudgetState;
  contributionSources: ContributionSource[];
  nisaPlans: NisaPlan[];
  investmentScenarios: InvestmentScenario[];
}

export interface SchemaVersion3AppState {
  schemaVersion: 3;
  activeRoute: LegacyRouteIdV1ToV6;
  members: HouseholdMember[];
  takeHomePlans: TakeHomePlan[];
  incomeTargets: IncomeTarget[];
  links: LinkDefinition[];
  budget: BudgetState;
  contributionSources: ContributionSource[];
}

export interface SchemaVersion2AppState {
  schemaVersion: 2;
  activeRoute: LegacyRouteIdV1ToV6;
  members: HouseholdMember[];
  takeHomeInputs: TakeHomeInput[];
  incomeTargets: IncomeTarget[];
  links: LinkDefinition[];
  budget: BudgetState;
  contributionSources: ContributionSource[];
}

export interface LegacyAppState {
  schemaVersion: 1;
  activeRoute: LegacyRouteIdV1ToV6;
  members: HouseholdMember[];
  takeHomeInputs: TakeHomeInput[];
  incomeTargets: IncomeTarget[];
  links: LinkDefinition[];
  livingExpenses: LivingExpense[];
  contributionSources: ContributionSource[];
}

export type AppAction =
  | { type: "set-budget-order"; ids: string[] }
  | {
      type: "add-budget-row";
      category?: BudgetCategory;
      item: ExpenseItem;
      representative?: RepresentativeSlot;
      append?: boolean;
    }
  | {
      type: "confirm-bonus-insurance";
      planId: string;
      confirmation: BonusInsuranceConfirmation;
    }
  | {
      /** TASK-191: only for the single bonus of the linked payroll. */
      type: "confirm-single-payroll-bonus";
      planId: string;
      /** The conditions that were on the screen. */
      scope: string;
      paymentConfirmed?: boolean;
      yearConfirmed?: boolean;
      /** null withdraws the confirmation of the prior-year total. */
      priorTotalYen?: number | null;
    }
  | { type: "change-month-end"; change: MonthEndChange }
  | { type: "navigate"; route: RouteId }
  | { type: "record-export-success"; at: string }
  | { type: "set-backup-reminder-interval"; days: number }
  | { type: "dismiss-backup-reminder"; until: string | null }
  | { type: "rename-member"; memberId: string; displayName: string }
  | {
      type: "update-member-profile";
      memberId: string;
      birthDate?: string | undefined;
      residencePrefecture?: string | undefined;
    }
  | { type: "set-partner-active"; memberId: string; active: boolean }
  | { type: "add-payroll-plan"; plan: PayrollPlan }
  | { type: "update-payroll-plan"; planId: string; plan: PayrollPlan }
  | { type: "set-payroll-plan-active"; planId: string; active: boolean }
  | { type: "delete-payroll-plan"; planId: string }
  | {
      type: "set-take-home-compensation-binding";
      takeHomePlanId: string;
      payrollPlanId: string | null;
    }
  /**
   * First persistence for a Payroll-backed Take-home preview.  Keeping the
   * plan and binding in one action is important: a failed save must never
   * publish only one half of the relationship.
   */
  | {
      type: "add-take-home-plan-with-payroll-binding";
      plan: CalculatedTakeHomePlan;
      payrollPlanId: string;
    }
  | { type: "update-take-home"; sourceId: string; amountYen: number }
  | { type: "add-take-home-plan"; plan: TakeHomePlan }
  | { type: "update-take-home-plan"; planId: string; plan: TakeHomePlan }
  | {
      type: "repair-take-home-social-insurance";
      repairs: readonly SocialInsurancePairRepair[];
    }
  | { type: "set-take-home-plan-active"; planId: string; active: boolean }
  | { type: "delete-take-home-plan"; planId: string }
  | { type: "add-take-home-bonus"; planId: string; bonus: BonusPayment }
  | { type: "add-bonus"; planId: string; bonus: BonusPayment }
  | {
      type: "update-take-home-bonus";
      planId: string;
      bonusId: string;
      bonus: BonusPayment;
    }
  | {
      type: "update-bonus";
      planId: string;
      bonusId: string;
      bonus: BonusPayment;
    }
  | { type: "delete-take-home-bonus"; planId: string; bonusId: string }
  | { type: "delete-bonus"; planId: string; bonusId: string }
  | { type: "update-manual-income"; targetId: string; amountYen: number }
  | {
      type: "set-budget-income-policy";
      targetId: string;
      mode: BudgetIncomePolicy["mode"];
    }
  | { type: "add-link"; link: LinkDefinition; referenceDate?: string }
  | {
      type: "link-budget-income-to-take-home-plan";
      link: LinkDefinition;
      referenceDate?: string;
    }
  | {
      type: "unlink-income";
      targetId: string;
      manualYen: number;
      referenceDate?: string;
    }
  | {
      type: "update-household";
      selfName: string;
      partnerName: string;
      partnerActive: boolean;
      selfManualYen?: number | undefined;
      partnerManualYen?: number | undefined;
      burdenRatioUpdate: BurdenRatioUpdate;
    }
  | { type: "set-budget-mode"; mode: BudgetState["mode"] }
  | { type: "set-simple-expense"; amountYen: number }
  | { type: "add-category"; category: BudgetCategory }
  | {
      type: "update-category";
      categoryId: string;
      changes: Pick<BudgetCategory, "name" | "description" | "shareMode"> & {
        selfShareBasisPoints?: number | undefined;
      };
    }
  | { type: "move-category"; categoryId: string; direction: "up" | "down" }
  | { type: "set-category-active"; categoryId: string; active: boolean }
  | {
      type: "delete-category";
      categoryId: string;
      moveToCategoryId?: string | undefined;
    }
  | { type: "add-expense"; item: ExpenseItem }
  | {
      type: "update-expense";
      itemId: string;
      amountUpdate:
        { kind: "unchanged" } | { kind: "confirm"; value: number | null };
      changes: Partial<
        Omit<ExpenseItem, "id" | "kind" | "source" | "amountYen" | "origin">
      > & { amountYen?: never; origin?: never };
    }
  | {
      type: "duplicate-expense";
      itemId: string;
      newId: string;
      append?: boolean;
    }
  | { type: "set-expense-active"; itemId: string; active: boolean }
  | { type: "delete-expense"; itemId: string }
  | { type: "add-nisa-plan"; plan: NisaPlan }
  | { type: "update-nisa-plan"; planId: string; plan: NisaPlan }
  | { type: "delete-nisa-plan"; planId: string }
  | { type: "add-ideco-plan"; plan: IdecoPlan }
  | { type: "update-ideco-plan"; planId: string; plan: IdecoPlan }
  | { type: "delete-ideco-plan"; planId: string }
  | { type: "add-investment-scenario"; scenario: InvestmentScenario }
  | {
      type: "update-investment-scenario";
      scenarioId: string;
      scenario: InvestmentScenario;
    }
  | { type: "delete-investment-scenario"; scenarioId: string }
  | {
      type: "update-life-plan-settings";
      baseReferenceDate: string | null;
      projectionStartYear: number | null;
      startingLiquidAssetsYen: number;
      projectionYears: number;
    }
  | { type: "add-life-plan-event"; event: LifePlanEvent }
  | {
      type: "update-life-plan-event";
      eventId: string;
      event: Omit<LifePlanEvent, "id">;
    }
  | {
      type: "set-life-plan-event-active";
      eventId: string;
      active: boolean;
    }
  | { type: "delete-life-plan-event"; eventId: string };

export const routeIds: readonly RouteId[] = [
  "overview",
  "payroll",
  "take-home",
  "budget",
  "investments",
  "settings",
];

export const schemaVersion7RouteIds: readonly SchemaVersion7RouteId[] = [
  "overview",
  "budget",
  "take-home",
  "investments",
  "life-plan",
  "settings",
];

export const legacyRouteIdsV1ToV6: readonly LegacyRouteIdV1ToV6[] = [
  "overview",
  "budget",
  "take-home",
  "investments",
  "settings",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function opaque(value: unknown): unknown {
  return value;
}

function requireString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${key} must be a non-empty string`);
  }
  return value;
}

function requireOptionalString(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`${key} must be a string`);
  return value;
}

function requireBoolean(record: Record<string, unknown>, key: string): boolean {
  const value = record[key];
  if (typeof value !== "boolean") throw new Error(`${key} must be a boolean`);
  return value;
}

function requireArray(record: Record<string, unknown>, key: string): unknown[] {
  const value = record[key];
  if (!Array.isArray(value)) throw new Error(`${key} must be an array`);
  return value;
}

export function assertSafeYen(
  value: unknown,
  field: string,
): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} must be a non-negative safe integer`);
  }
}

export function assertPositiveSafeInteger(
  value: unknown,
  field: string,
): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${field} must be a positive safe integer`);
  }
}

export function assertBasisPoints(
  value: unknown,
  field: string,
): asserts value is number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 10_000
  ) {
    throw new Error(`${field} must be an integer from 0 to 10000`);
  }
}

function uniqueIds(items: readonly { id: string }[], field: string): void {
  const ids = new Set<string>();
  for (const item of items) {
    if (!item.id || ids.has(item.id))
      throw new Error(`${field} IDs must be unique`);
    ids.add(item.id);
  }
}

function requirePresent<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

function assertTrimmedText(
  value: string,
  field: string,
  minimum: number,
  maximum: number,
): void {
  if (
    value !== value.trim() ||
    value.length < minimum ||
    value.length > maximum
  ) {
    throw new Error(
      `${field} length must be ${String(minimum)}..${String(maximum)} after trim`,
    );
  }
}

function assertIsoDate(value: string, field: string): void {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error(`${field} must be YYYY-MM-DD`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (
    year < 1 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > (days[month - 1] ?? 0)
  )
    throw new Error(`${field} must be a real calendar date`);
}

function validateLifePlanEvent(event: LifePlanEvent): void {
  if (typeof event.id !== "string" || event.id.length === 0)
    throw new Error("life plan event id must be a non-empty string");
  assertTrimmedText(event.name, "life plan event name", 1, 80);
  const eventKind = opaque(event.kind);
  if (eventKind !== "income" && eventKind !== "expense")
    throw new Error("life plan event kind is invalid");
  for (const [field, year] of [
    ["startYear", event.startYear],
    ["endYear", event.endYear],
  ] as const) {
    if (!Number.isInteger(year) || year < 1 || year > 9999)
      throw new Error(`${field} must be an integer from 1 to 9999`);
  }
  if (event.endYear < event.startYear)
    throw new Error("life plan event endYear must not precede startYear");
  assertSafeYen(event.annualAmountYen, "life plan event annualAmountYen");
  if (typeof event.memo !== "string" || event.memo.length > 500)
    throw new Error("life plan event memo must be at most 500 characters");
  if (typeof opaque(event.active) !== "boolean")
    throw new Error("life plan event active must be boolean");
}

function validateLifePlanState(lifePlan: LifePlanState): void {
  if (lifePlan.baseReferenceDate !== null)
    assertIsoDate(lifePlan.baseReferenceDate, "baseReferenceDate");
  if (
    lifePlan.projectionStartYear !== null &&
    (!Number.isInteger(lifePlan.projectionStartYear) ||
      lifePlan.projectionStartYear < 1 ||
      lifePlan.projectionStartYear > 9999)
  )
    throw new Error("projectionStartYear must be null or 1..9999");
  assertSafeYen(lifePlan.startingLiquidAssetsYen, "startingLiquidAssetsYen");
  if (
    !Number.isInteger(lifePlan.projectionYears) ||
    lifePlan.projectionYears < 1 ||
    lifePlan.projectionYears > 60
  )
    throw new Error("projectionYears must be 1..60");
  if (
    lifePlan.projectionStartYear !== null &&
    lifePlan.projectionStartYear + lifePlan.projectionYears - 1 > 9999
  )
    throw new Error("life plan projection horizon exceeds year 9999");
  uniqueIds(lifePlan.events, "life plan event");
  lifePlan.events.forEach(validateLifePlanEvent);
}

function assertPersistedDisplayName(value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("member displayName must be a non-empty string");
  }
}

function assertEditableDisplayName(
  value: unknown,
  field: string,
): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.trim().length === 0
  ) {
    throw new Error(`${field} must contain a non-whitespace character`);
  }
}

function checkPercent(percent: unknown, bp: number | undefined) {
  if (percent === undefined) return;
  if (
    typeof percent !== "number" ||
    !Number.isInteger(percent) ||
    percent < 0 ||
    percent > 100 ||
    (bp !== undefined && bp !== percent * 100)
  )
    throw Error("invalid selfSharePercent");
}

function checkExpenseAmount(item: ExpenseItem) {
  if (
    item.origin !== undefined &&
    !["actual", "provisional"].includes(item.origin)
  )
    throw Error("invalid expense origin");
  if (item.archived !== undefined && typeof item.archived !== "boolean")
    throw Error("invalid archive flag");
  if (item.amountYen === null) {
    if (item.origin !== "provisional") throw Error("missing actual amount");
  } else assertSafeYen(item.amountYen, "expense amountYen");
  checkPercent(item.selfSharePercent, item.selfShareBasisPoints);
}

function validateShare(
  shareMode: ShareMode,
  basisPoints: number | undefined,
  field: string,
): void {
  const rawShareMode = opaque(shareMode);
  if (rawShareMode !== "inherit" && rawShareMode !== "custom") {
    throw new Error(`${field} shareMode is invalid`);
  }
  if (shareMode === "custom")
    assertBasisPoints(basisPoints, `${field} selfShareBasisPoints`);
  if (shareMode === "inherit" && basisPoints !== undefined) {
    throw new Error(`${field} inherited share must not store basis points`);
  }
}

function validateLegacyMembersAndIncome(
  state: SchemaVersion2AppState | LegacyAppState,
): void {
  uniqueIds(state.members, "member");
  uniqueIds(state.takeHomeInputs, "take-home input");
  uniqueIds(state.incomeTargets, "income target");
  uniqueIds(state.links, "link");
  uniqueIds(state.contributionSources, "contribution source");
  const selfMembers = state.members.filter((member) => member.role === "self");
  if (selfMembers.length !== 1) throw new Error("self must occur exactly once");
  if (!selfMembers[0]?.active) throw new Error("self must be active");
  const partners = state.members.filter((member) => member.role === "partner");
  if (partners.length > 1) throw new Error("at most one partner is allowed");
  const memberIds = new Set(state.members.map((member) => member.id));
  for (const member of state.members) {
    if (opaque(member.role) !== "self" && opaque(member.role) !== "partner") {
      throw new Error("member role is invalid");
    }
    // Persisted names retain the schema v1 contract so migration never trims
    // or truncates previously valid bytes. UI actions enforce current limits.
    assertPersistedDisplayName(member.displayName);
  }
  for (const input of state.takeHomeInputs) {
    if (!memberIds.has(input.memberId))
      throw new Error("take-home member is missing");
    assertSafeYen(input.fixtureMonthlyTakeHomeYen, "fixtureMonthlyTakeHomeYen");
  }
  for (const target of state.incomeTargets) {
    if (!memberIds.has(target.memberId))
      throw new Error("income target member is missing");
    assertSafeYen(target.manualYen, "manualYen");
  }
  const targets = new Map(
    state.incomeTargets.map((target) => [target.id, target]),
  );
  const sources = new Map(
    state.takeHomeInputs.map((source) => [source.id, source]),
  );
  const activeTargets = new Set<string>();
  for (const link of state.links) {
    if (
      opaque(link.sourceType) !== "take-home-result" ||
      opaque(link.field) !== "averageMonthlyTakeHomeYen"
    ) {
      throw new Error("link source is invalid");
    }
    const target = targets.get(link.targetId);
    if (!target) throw new Error("link target is missing");
    if (link.active) {
      const source = sources.get(link.sourceId);
      if (!source) throw new Error("active link source is missing");
      if (source.memberId !== target.memberId) {
        throw new Error("active link source and target members must match");
      }
      if (activeTargets.has(link.targetId)) {
        throw new Error("only one active link is allowed for a target");
      }
      activeTargets.add(link.targetId);
    }
  }
  const contributionKeys = new Set<string>();
  for (const contribution of state.contributionSources) {
    if (
      opaque(contribution.kind) !== "asset-contribution" ||
      (opaque(contribution.sourceType) !== "nisa-fixture" &&
        opaque(contribution.sourceType) !== "ideco-fixture")
    ) {
      throw new Error("contribution source is invalid");
    }
    if (!memberIds.has(contribution.memberId))
      throw new Error("contribution member is missing");
    assertSafeYen(contribution.amountYen, "contribution amountYen");
    if (contribution.active) {
      const key = `${contribution.sourceType}\u0000${contribution.sourceId}`;
      if (contributionKeys.has(key))
        throw new Error("active contribution source must be unique");
      contributionKeys.add(key);
    }
  }
}

function validateCurrentMembersAndIncome(
  state: AppState | SchemaVersion7AppState | SchemaVersion3AppState,
  pairPolicy: TakeHomePairPolicy = "strict",
): void {
  uniqueIds(state.members, "member");
  uniqueIds(state.takeHomePlans, "take-home plan");
  uniqueIds(state.incomeTargets, "income target");
  uniqueIds(state.links, "link");
  uniqueIds(state.contributionSources, "contribution source");
  const selfMembers = state.members.filter((member) => member.role === "self");
  if (selfMembers.length !== 1) throw new Error("self must occur exactly once");
  if (!selfMembers[0]?.active) throw new Error("self must be active");
  if (state.members.filter((member) => member.role === "partner").length > 1)
    throw new Error("at most one partner is allowed");
  const memberIds = new Set(state.members.map((member) => member.id));
  for (const member of state.members) {
    if (opaque(member.role) !== "self" && opaque(member.role) !== "partner")
      throw new Error("member role is invalid");
    assertPersistedDisplayName(member.displayName);
    if (member.birthDate !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(member.birthDate))
        throw new Error("member birthDate is invalid");
      const [year, month, day] = member.birthDate.split("-").map(Number);
      const date = new Date(Date.UTC(year ?? 0, (month ?? 0) - 1, day));
      if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() + 1 !== month ||
        date.getUTCDate() !== day
      )
        throw new Error("member birthDate is invalid");
    }
    if (
      member.residencePrefecture !== undefined &&
      !/^JP-(0[1-9]|[1-3][0-9]|4[0-7])$/.test(member.residencePrefecture)
    )
      throw new Error("member residencePrefecture is invalid");
  }
  for (const plan of state.takeHomePlans) {
    validateTakeHomePlan(plan, pairPolicy);
    if (!memberIds.has(plan.memberId))
      throw new Error("take-home plan member is missing");
  }
  const activeCalculatedKeys = new Set<string>();
  for (const plan of state.takeHomePlans) {
    if (plan.mode !== "calculated" || !plan.active) continue;
    const key = `${plan.memberId}\u0000${String(plan.targetYear)}`;
    if (activeCalculatedKeys.has(key))
      throw new Error(
        "only one active calculated plan is allowed per member and year",
      );
    activeCalculatedKeys.add(key);
  }
  const targets = new Map(
    state.incomeTargets.map((target) => [target.id, target]),
  );
  for (const target of state.incomeTargets) {
    if (!memberIds.has(target.memberId))
      throw new Error("income target member is missing");
    assertSafeYen(target.manualYen, "manualYen");
  }
  const plans = new Map(state.takeHomePlans.map((plan) => [plan.id, plan]));
  const activeTargets = new Set<string>();
  for (const link of state.links) {
    if (
      opaque(link.sourceType) !== "take-home-result" ||
      opaque(link.field) !== "averageMonthlyTakeHomeYen"
    )
      throw new Error("link source is invalid");
    const target = targets.get(link.targetId);
    if (!target) throw new Error("link target is missing");
    if (link.active) {
      const plan = plans.get(link.sourceId);
      if (!plan || !plan.active)
        throw new Error("active link source is missing");
      if (plan.memberId !== target.memberId)
        throw new Error("active link source and target members must match");
      if (activeTargets.has(link.targetId))
        throw new Error("only one active link is allowed for a target");
      activeTargets.add(link.targetId);
    }
  }
  const contributionKeys = new Set<string>();
  for (const contribution of state.contributionSources) {
    if (
      opaque(contribution.kind) !== "asset-contribution" ||
      !["nisa-fixture", "ideco-fixture"].includes(contribution.sourceType)
    )
      throw new Error("contribution source is invalid");
    if (!memberIds.has(contribution.memberId))
      throw new Error("contribution member is missing");
    assertSafeYen(contribution.amountYen, "contribution amountYen");
    if (contribution.active) {
      const key = `${contribution.sourceType}\u0000${contribution.sourceId}`;
      if (contributionKeys.has(key))
        throw new Error("active contribution source must be unique");
      contributionKeys.add(key);
    }
  }
}

function validateCurrentRelationships(state: AppState): void {
  uniqueIds(state.payrollPlans, "payroll plan");
  const memberIds = new Set(state.members.map((member) => member.id));
  const activePayrollKeys = new Set<string>();
  for (const plan of state.payrollPlans) {
    validatePayrollPlan(plan);
    if (!memberIds.has(plan.memberId))
      throw new Error("payroll plan member is missing");
    if (plan.active && !plan.archived) {
      const key = `${plan.memberId}\u0000${String(plan.targetYear)}`;
      if (activePayrollKeys.has(key))
        throw new Error(
          "only one active payroll plan is allowed per member and year",
        );
      activePayrollKeys.add(key);
    }
  }

  const takeHomePlans = new Map(
    state.takeHomePlans.map((plan) => [plan.id, plan]),
  );
  const payrollPlans = new Map(
    state.payrollPlans.map((plan) => [plan.id, plan]),
  );
  const activeBindingTargets = new Set<string>();
  for (const binding of state.takeHomeCompensationBindings) {
    if (!binding.takeHomePlanId || !binding.payrollPlanId)
      throw new Error("take-home compensation binding IDs are required");
    if (typeof opaque(binding.active) !== "boolean")
      throw new Error("take-home compensation binding active is invalid");
    const takeHome = takeHomePlans.get(binding.takeHomePlanId);
    const payroll = payrollPlans.get(binding.payrollPlanId);
    if (!takeHome || takeHome.mode !== "calculated")
      throw new Error("take-home compensation binding target is missing");
    if (!payroll)
      throw new Error("take-home compensation binding payroll is missing");
    if (
      takeHome.memberId !== payroll.memberId ||
      takeHome.targetYear !== payroll.targetYear
    )
      throw new Error(
        "take-home compensation binding member and year must match",
      );
    if (binding.active) {
      if (!isTakeHomeSupportedYear(takeHome.targetYear))
        throw new Error(
          "active take-home compensation binding year is not supported",
        );
      if (activeBindingTargets.has(binding.takeHomePlanId))
        throw new Error(
          "only one active compensation binding is allowed per take-home plan",
        );
      activeBindingTargets.add(binding.takeHomePlanId);
    }
  }

  const targetIds = new Set(state.incomeTargets.map((target) => target.id));
  const policyTargets = new Set<string>();
  for (const policy of state.budgetIncomePolicies) {
    if (typeof policy.targetId !== "string" || policy.targetId.length === 0)
      throw new Error("budget income policy targetId is required");
    if (
      opaque(policy.mode) !== "auto-take-home" &&
      opaque(policy.mode) !== "legacy"
    )
      throw new Error("budget income policy mode is invalid");
    if (!targetIds.has(policy.targetId))
      throw new Error("budget income policy target is missing");
    if (policyTargets.has(policy.targetId))
      throw new Error("budget income policy targetId must be unique");
    policyTargets.add(policy.targetId);
  }
}

export function validateAppState(
  state: AppState,
  pairPolicy: TakeHomePairPolicy = "strict",
): void {
  if (opaque(state.schemaVersion) !== SCHEMA_VERSION)
    throw new Error("unsupported schema version");
  if (!routeIds.includes(state.activeRoute))
    throw new Error("activeRoute is invalid");
  validateLifePlanState(state.lifePlan);
  validateBackupMetadata(state.backup);
  validateCurrentMembersAndIncome(state, pairPolicy);
  if (state.savingsActuals !== undefined) {
    const records = state.savingsActuals;
    if (!Array.isArray(records)) throw Error("実績の形式が不正です。");
    const members = new Set(state.members.map((m) => m.id));
    for (const record of records) {
      if (!members.delete(record.memberId))
        throw Error("実績の対象者が不正です。");
      validateActuals(record, record.memberId);
    }
  }
  if (state.savingsScenarios !== undefined) {
    validateSavings(state.savingsScenarios);
    if (
      !state.members.some((m) => m.id === state.savingsScenarios?.[0].memberId)
    )
      throw new Error("貯金の対象メンバーが存在しません。");
  }
  if (state.cashflow !== undefined)
    validateCashflow(
      state.cashflow,
      state.members,
      state.savingsScenarios?.[0].memberId,
    );
  if (state.monthEnds !== undefined)
    validateMonthEnds(
      state.monthEnds,
      requirePresent(
        state.members.find((member) => member.role === "self"),
        "owner is missing",
      ).id,
    );
  validateCurrentRelationships(state);
  uniqueIds(state.nisaPlans, "NISA plan");
  uniqueIds(state.investmentScenarios, "investment scenario");
  const memberIds = new Set(state.members.map((member) => member.id));
  const scenarios = new Map(
    state.investmentScenarios.map((scenario) => [scenario.id, scenario]),
  );
  const activeNisaMembers = new Set<string>();
  const scenarioKinds = new Set<string>();
  for (const scenario of state.investmentScenarios) {
    validateInvestmentScenario(scenario);
    if (!memberIds.has(scenario.memberId))
      throw new Error("investment scenario member is missing");
    const key = `${scenario.memberId}\u0000${scenario.kind}`;
    if (scenarioKinds.has(key))
      throw new Error("scenario kind must be unique per member");
    scenarioKinds.add(key);
  }
  for (const plan of state.nisaPlans) {
    validateNisaPlan(plan);
    const member = state.members.find((item) => item.id === plan.memberId);
    if (!member) throw new Error("NISA plan member is missing");
    const scenario = scenarios.get(plan.activeScenarioId);
    if (!scenario || scenario.memberId !== plan.memberId)
      throw new Error(
        "NISA active scenario is missing or belongs to another member",
      );
    if (calculateNisaPlan(plan, scenario, member).status === "out-of-range")
      throw new Error("NISA plan exceeds the supported range");
    if (plan.active) {
      if (activeNisaMembers.has(plan.memberId))
        throw new Error("only one active NISA plan is allowed per member");
      activeNisaMembers.add(plan.memberId);
    }
  }
  uniqueIds(state.idecoPlans, "iDeCo plan");
  const activeIdecoMembers = new Set<string>();
  for (const plan of state.idecoPlans) {
    validateIdecoPlan(plan);
    const member = state.members.find((item) => item.id === plan.memberId);
    if (!member) throw new Error("iDeCo plan member is missing");
    const scenario = scenarios.get(plan.activeScenarioId);
    if (!scenario || scenario.memberId !== plan.memberId)
      throw new Error(
        "iDeCo active scenario is missing or belongs to another member",
      );
    if (
      calculateIdecoPlan(plan, scenario, member, {
        taxYear: Number(plan.startMonth.slice(0, 4)),
        referenceDate: `${plan.startMonth}-01`,
      }).status === "out-of-range"
    )
      throw new Error("iDeCo plan exceeds the supported range");
    if (plan.active) {
      if (activeIdecoMembers.has(plan.memberId))
        throw new Error("only one active iDeCo plan is allowed per member");
      activeIdecoMembers.add(plan.memberId);
    }
  }
  for (const plan of state.takeHomePlans) {
    if (plan.mode !== "calculated") continue;
    if (!Object.hasOwn(plan.deductions, "idecoContributionMode"))
      throw new Error("iDeCo contribution mode is required");
    if (!Object.hasOwn(plan.deductions, "linkedIdecoPlanId"))
      throw new Error("linked iDeCo plan identity is required");
    if (plan.deductions.idecoContributionMode !== "linked") continue;
    const linked = state.idecoPlans.find(
      (candidate) => candidate.id === plan.deductions.linkedIdecoPlanId,
    );
    if (!linked || linked.memberId !== plan.memberId)
      throw new Error(
        "linked iDeCo plan is missing or belongs to another member",
      );
  }
  uniqueIds(state.budget.categories, "budget category");
  uniqueIds(state.budget.items, "expense item");
  assertBasisPoints(state.budget.burdenRatioBps, "burdenRatioBps");
  if (typeof state.budget.burdenRatioAdopted !== "boolean")
    throw Error("invalid burden ratio adoption");
  assertSafeYen(
    state.budget.simpleMonthlyExpenseYen,
    "simpleMonthlyExpenseYen",
  );
  if (typeof state.budget.simpleMonthlyExpenseEdited !== "boolean")
    throw Error("invalid simple monthly expense edited flag");
  const budgetMode = opaque(state.budget.mode);
  if (
    typeof budgetMode !== "string" ||
    !new Set(["detailed", "simple"]).has(budgetMode)
  ) {
    throw new Error("budget mode is invalid");
  }
  const categories = new Map(
    state.budget.categories.map((category) => [category.id, category]),
  );
  const activeCategories = state.budget.categories
    .filter((category) => category.active)
    .sort((left, right) => left.sortOrder - right.sortOrder);
  activeCategories.forEach((category, index) => {
    if (category.sortOrder !== index)
      throw new Error("active category sortOrder must be continuous");
  });
  for (const category of state.budget.categories) {
    assertTrimmedText(category.name, "category name", 1, 50);
    assertTrimmedText(category.description, "category description", 0, 200);
    if (!Number.isSafeInteger(category.sortOrder) || category.sortOrder < 0) {
      throw new Error("category sortOrder must be a non-negative safe integer");
    }
    validateShare(
      category.shareMode,
      category.selfShareBasisPoints,
      "category",
    );
  }
  for (const item of state.budget.items) {
    if (!categories.has(item.categoryId))
      throw new Error("expense category is missing");
    if (
      opaque(item.kind) !== "living-expense" ||
      opaque(item.source.type) !== "manual"
    ) {
      throw new Error("expense item kind or source is invalid");
    }
    assertTrimmedText(item.purpose, "expense purpose", 1, 100);
    assertTrimmedText(item.memo, "expense memo", 0, 500);
    checkExpenseAmount(item);
    assertPositiveSafeInteger(item.cycleValue, "expense cycleValue");
    assertPositiveSafeInteger(
      item.occurrencesPerCycle,
      "expense occurrencesPerCycle",
    );
    if (!["day", "week", "month", "year"].includes(item.cycleUnit)) {
      throw new Error("expense cycleUnit is invalid");
    }
    if (!["shared", "self", "partner"].includes(item.scope)) {
      throw new Error("expense scope is invalid");
    }
    if (item.scope === "shared")
      validateShare(item.shareMode, item.selfShareBasisPoints, "expense");
    else if (
      item.shareMode !== "inherit" ||
      item.selfShareBasisPoints !== undefined
    ) {
      throw new Error("personal expense must inherit without custom share");
    }
  }
}

function assertIsoTimestamp(value: string | null, field: string): void {
  if (value === null) return;
  // Date.parse can silently ignore a NUL and everything following it.
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    !Number.isFinite(Date.parse(value))
  )
    throw new Error(`${field} must be an ISO timestamp or null`);
  // Date.parse normalizes short-month overflow. Check the written date
  // separately so a timezone offset cannot change the calendar day.
  const date = /^\d{4}-\d{2}-\d{2}(?=T|$)/i.exec(value)?.[0];
  if (!date || new Date(date).toISOString().slice(0, 10) !== date)
    throw new Error(`${field} must be an ISO timestamp or null`);
}

function validateBackupMetadata(metadata: BackupMetadata): void {
  assertIsoTimestamp(metadata.lastSuccessfulSaveAt, "lastSuccessfulSaveAt");
  assertIsoTimestamp(metadata.lastExportedAt, "lastExportedAt");
  assertIsoTimestamp(metadata.reminderDismissedUntil, "reminderDismissedUntil");
  if (
    !Number.isSafeInteger(metadata.reminderIntervalDays) ||
    metadata.reminderIntervalDays < 1 ||
    metadata.reminderIntervalDays > 365
  )
    throw new Error("reminderIntervalDays must be 1..365");
}

export function validateLegacyAppState(state: LegacyAppState): void {
  if (opaque(state.schemaVersion) !== LEGACY_SCHEMA_VERSION)
    throw new Error("unsupported schema version");
  if (!legacyRouteIdsV1ToV6.includes(state.activeRoute))
    throw new Error("activeRoute is invalid");
  validateLegacyMembersAndIncome(state);
  uniqueIds(state.livingExpenses, "living expense");
  const memberIds = new Set(state.members.map((member) => member.id));
  for (const expense of state.livingExpenses) {
    if (!memberIds.has(expense.memberId))
      throw new Error("living expense member is missing");
    assertSafeYen(expense.amountYen, "living expense amountYen");
  }
}

export function validateSchemaVersion2AppState(
  state: SchemaVersion2AppState,
): void {
  if (opaque(state.schemaVersion) !== SCHEMA_VERSION_2)
    throw new Error("unsupported schema version");
  if (!legacyRouteIdsV1ToV6.includes(state.activeRoute))
    throw new Error("activeRoute is invalid");
  validateLegacyMembersAndIncome(state);
  uniqueIds(state.budget.categories, "budget category");
  uniqueIds(state.budget.items, "expense item");
  assertBasisPoints(state.budget.burdenRatioBps, "globalSelfShareBasisPoints");
  assertSafeYen(
    state.budget.simpleMonthlyExpenseYen,
    "simpleMonthlyExpenseYen",
  );
  if (typeof state.budget.simpleMonthlyExpenseEdited !== "boolean")
    throw Error("invalid simple monthly expense edited flag");
}

function parseMembers(
  value: Record<string, unknown>,
  includeProfile = false,
): HouseholdMember[] {
  return requireArray(value, "members").map((item) => {
    if (!isRecord(item)) throw new Error("member must be an object");
    const role = requireString(item, "role");
    if (role !== "self" && role !== "partner")
      throw new Error("member role is invalid");
    const member: HouseholdMember = {
      id: requireString(item, "id"),
      role,
      displayName: requireString(item, "displayName"),
      active: requireBoolean(item, "active"),
    };
    if (includeProfile && item.birthDate !== undefined)
      member.birthDate = requireString(item, "birthDate");
    if (includeProfile && item.residencePrefecture !== undefined)
      member.residencePrefecture = requireString(item, "residencePrefecture");
    return member;
  });
}

function parseTakeHomeInputs(value: Record<string, unknown>): TakeHomeInput[] {
  return requireArray(value, "takeHomeInputs").map((item) => {
    if (!isRecord(item)) throw new Error("take-home input must be an object");
    assertSafeYen(item.fixtureMonthlyTakeHomeYen, "fixtureMonthlyTakeHomeYen");
    return {
      id: requireString(item, "id"),
      memberId: requireString(item, "memberId"),
      fixtureMonthlyTakeHomeYen: item.fixtureMonthlyTakeHomeYen,
    };
  });
}

function parseIncomeTargets(value: Record<string, unknown>): IncomeTarget[] {
  return requireArray(value, "incomeTargets").map((item) => {
    if (!isRecord(item)) throw new Error("income target must be an object");
    assertSafeYen(item.manualYen, "manualYen");
    return {
      id: requireString(item, "id"),
      memberId: requireString(item, "memberId"),
      manualYen: item.manualYen,
    };
  });
}

function parseLinks(value: Record<string, unknown>): LinkDefinition[] {
  return requireArray(value, "links").map((item) => {
    if (
      !isRecord(item) ||
      item.sourceType !== "take-home-result" ||
      item.field !== "averageMonthlyTakeHomeYen"
    ) {
      throw new Error("link source is invalid");
    }
    return {
      id: requireString(item, "id"),
      targetId: requireString(item, "targetId"),
      sourceType: item.sourceType,
      sourceId: requireString(item, "sourceId"),
      field: item.field,
      active: requireBoolean(item, "active"),
    };
  });
}

function parseContributions(
  value: Record<string, unknown>,
): ContributionSource[] {
  return requireArray(value, "contributionSources").map((item) => {
    if (!isRecord(item) || item.kind !== "asset-contribution")
      throw new Error("contribution source is invalid");
    if (
      item.sourceType !== "nisa-fixture" &&
      item.sourceType !== "ideco-fixture"
    )
      throw new Error("contribution sourceType is invalid");
    assertSafeYen(item.amountYen, "contribution amountYen");
    return {
      id: requireString(item, "id"),
      memberId: requireString(item, "memberId"),
      kind: item.kind,
      sourceType: item.sourceType,
      sourceId: requireString(item, "sourceId"),
      amountYen: item.amountYen,
      active: requireBoolean(item, "active"),
    };
  });
}

function parseLegacyBase(value: Record<string, unknown>) {
  if (
    typeof value.activeRoute !== "string" ||
    !legacyRouteIdsV1ToV6.includes(value.activeRoute as LegacyRouteIdV1ToV6)
  )
    throw new Error("activeRoute is invalid");
  return {
    activeRoute: value.activeRoute as LegacyRouteIdV1ToV6,
    members: parseMembers(value, false),
    takeHomeInputs: parseTakeHomeInputs(value),
    incomeTargets: parseIncomeTargets(value),
    links: parseLinks(value),
    contributionSources: parseContributions(value),
  };
}

export function parseLegacyAppState(value: unknown): LegacyAppState {
  if (!isRecord(value) || value.schemaVersion !== LEGACY_SCHEMA_VERSION)
    throw new Error("unsupported schema version");
  const livingExpenses = requireArray(value, "livingExpenses").map(
    (item): LivingExpense => {
      if (!isRecord(item) || item.kind !== "living-expense")
        throw new Error("living expense is invalid");
      assertSafeYen(item.amountYen, "living expense amountYen");
      return {
        id: requireString(item, "id"),
        memberId: requireString(item, "memberId"),
        kind: item.kind,
        amountYen: item.amountYen,
      };
    },
  );
  const state: LegacyAppState = {
    schemaVersion: 1,
    ...parseLegacyBase(value),
    livingExpenses,
  };
  validateLegacyAppState(state);
  return state;
}

// Only the global ratio uses this contract. Per-item and category shares
// retain their own inheritance and validation rules.
export function readBurdenRatio(value: Record<string, unknown>): BurdenRatio {
  if (
    value.burdenRatioBps !== undefined ||
    value.burdenRatioAdopted !== undefined
  ) {
    assertBasisPoints(value.burdenRatioBps, "burdenRatioBps");
    return {
      burdenRatioBps: value.burdenRatioBps,
      burdenRatioAdopted: requireBoolean(value, "burdenRatioAdopted"),
    };
  }
  const legacy = value.globalSelfShareBasisPoints;
  if (legacy !== undefined)
    assertBasisPoints(legacy, "globalSelfShareBasisPoints");
  checkPercent(value.selfSharePercent, legacy);
  return {
    burdenRatioBps:
      typeof value.selfSharePercent === "number"
        ? value.selfSharePercent * 100
        : (legacy ?? 10000),
    burdenRatioAdopted: false,
  };
}

function parseBudget(value: unknown): BudgetState {
  if (!isRecord(value)) throw new Error("budget must be an object");
  if (value.mode !== "detailed" && value.mode !== "simple")
    throw new Error("budget mode is invalid");
  const ratio = readBurdenRatio(value);
  assertSafeYen(value.simpleMonthlyExpenseYen, "simpleMonthlyExpenseYen");
  const simpleMonthlyExpenseEdited = Object.hasOwn(
    value,
    "simpleMonthlyExpenseEdited",
  )
    ? requireBoolean(value, "simpleMonthlyExpenseEdited")
    : false;
  const categories = requireArray(value, "categories").map((item) => {
    if (!isRecord(item)) throw new Error("category must be an object");
    if (item.shareMode !== "inherit" && item.shareMode !== "custom")
      throw new Error("category shareMode is invalid");
    const category: BudgetCategory = {
      id: requireString(item, "id"),
      name: requireString(item, "name"),
      description: requireOptionalString(item, "description") ?? "",
      shareMode: item.shareMode,
      sortOrder: item.sortOrder as number,
      active: requireBoolean(item, "active"),
    };
    if (item.selfShareBasisPoints !== undefined)
      category.selfShareBasisPoints = item.selfShareBasisPoints as number;
    return category;
  });
  const items = requireArray(value, "items").map((item) => {
    if (
      !isRecord(item) ||
      item.kind !== "living-expense" ||
      item.source === null ||
      !isRecord(item.source) ||
      item.source.type !== "manual"
    )
      throw new Error("expense item is invalid");
    if (
      item.scope !== "shared" &&
      item.scope !== "self" &&
      item.scope !== "partner"
    )
      throw new Error("expense scope is invalid");
    if (
      item.cycleUnit !== "day" &&
      item.cycleUnit !== "week" &&
      item.cycleUnit !== "month" &&
      item.cycleUnit !== "year"
    )
      throw new Error("expense cycleUnit is invalid");
    if (item.shareMode !== "inherit" && item.shareMode !== "custom")
      throw new Error("expense shareMode is invalid");
    const parsed: ExpenseItem = {
      id: requireString(item, "id"),
      categoryId: requireString(item, "categoryId"),
      purpose: requireString(item, "purpose"),
      kind: item.kind,
      scope: item.scope,
      amountYen: item.amountYen as number | null,
      ...(item.origin === undefined
        ? {}
        : { origin: item.origin as "actual" | "provisional" }),
      ...(item.archived === undefined
        ? {}
        : { archived: requireBoolean(item, "archived") }),
      ...(item.selfSharePercent === undefined
        ? {}
        : { selfSharePercent: item.selfSharePercent as number }),
      cycleValue: item.cycleValue as number,
      cycleUnit: item.cycleUnit,
      occurrencesPerCycle: item.occurrencesPerCycle as number,
      shareMode: item.shareMode,
      source: { type: "manual" },
      memo: requireOptionalString(item, "memo") ?? "",
      active: requireBoolean(item, "active"),
    };
    if (item.selfShareBasisPoints !== undefined)
      parsed.selfShareBasisPoints = item.selfShareBasisPoints as number;
    return parsed;
  });
  return {
    mode: value.mode,
    ...ratio,
    simpleMonthlyExpenseYen: value.simpleMonthlyExpenseYen,
    simpleMonthlyExpenseEdited,
    categories,
    items,
  };
}

export function parseAppState(
  value: unknown,
  pairPolicy: TakeHomePairPolicy = "strict",
): AppState {
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION)
    throw new Error("unsupported schema version");
  const members = parseMembers(value, true);
  const savings = value.savingsScenarios;
  if (savings !== undefined) validateSavings(savings);
  const cashflow = value.cashflow;
  if (cashflow !== undefined)
    validateCashflow(cashflow, members, savings?.[0].memberId);
  const monthEnds: unknown = Object.hasOwn(value, "monthEnds")
    ? value.monthEnds
    : [];
  validateMonthEnds(
    monthEnds,
    members.find((member) => member.role === "self")?.id ?? "",
  );
  const memberProfiles = new Map(members.map((member) => [member.id, member]));
  const ui = parseBudgetUi(value.ui);
  const state: AppState = {
    ...(ui ? { ui } : {}),
    schemaVersion: 10,
    monthEnds,
    ...(value.savingsActuals === undefined
      ? {}
      : {
          savingsActuals: structuredClone(
            value.savingsActuals,
          ) as SavingsActuals[],
        }),
    ...(savings === undefined
      ? {}
      : { savingsScenarios: structuredClone(savings) }),
    ...(cashflow === undefined ? {} : { cashflow: structuredClone(cashflow) }),
    activeRoute: (() => {
      if (
        typeof value.activeRoute !== "string" ||
        !routeIds.includes(value.activeRoute as RouteId)
      )
        throw new Error("activeRoute is invalid");
      return value.activeRoute as RouteId;
    })(),
    members,
    payrollPlans: requireArray(value, "payrollPlans").map(parsePayrollPlan),
    takeHomePlans: requireArray(value, "takeHomePlans").map((plan) => {
      if (
        !isRecord(plan) ||
        (plan.mode === "calculated" &&
          (!isRecord(plan.deductions) ||
            !Object.hasOwn(plan.deductions, "idecoContributionMode") ||
            !Object.hasOwn(plan.deductions, "linkedIdecoPlanId")))
      )
        throw new Error("schema v5 take-home iDeCo link fields are required");
      const memberId =
        isRecord(plan) && typeof plan.memberId === "string"
          ? plan.memberId
          : "";
      return parseTakeHomePlan(plan, memberProfiles.get(memberId), pairPolicy);
    }),
    takeHomeCompensationBindings: requireArray(
      value,
      "takeHomeCompensationBindings",
    ).map((item): TakeHomeCompensationBinding => {
      if (!isRecord(item))
        throw new Error("take-home compensation binding must be an object");
      return {
        takeHomePlanId: requireString(item, "takeHomePlanId"),
        payrollPlanId: requireString(item, "payrollPlanId"),
        active: requireBoolean(item, "active"),
      };
    }),
    incomeTargets: parseIncomeTargets(value),
    budgetIncomePolicies: requireArray(value, "budgetIncomePolicies").map(
      (item): BudgetIncomePolicy => {
        if (!isRecord(item))
          throw new Error("budget income policy must be an object");
        if (item.mode !== "auto-take-home" && item.mode !== "legacy")
          throw new Error("budget income policy mode is invalid");
        return {
          targetId: requireString(item, "targetId"),
          mode: item.mode,
        };
      },
    ),
    links: parseLinks(value),
    contributionSources: parseContributions(value),
    budget: parseBudget(value.budget),
    nisaPlans: requireArray(value, "nisaPlans").map(parseNisaPlan),
    investmentScenarios: requireArray(value, "investmentScenarios").map(
      parseInvestmentScenario,
    ),
    idecoPlans: requireArray(value, "idecoPlans").map(parseIdecoPlan),
    backup: parseBackupMetadata(value.backup),
    lifePlan: parseLifePlanState(value.lifePlan),
  };
  validateAppState(state, pairPolicy);
  return state;
}

export function parseSchemaVersion9AppState(
  value: unknown,
  pairPolicy: TakeHomePairPolicy = "strict",
): SchemaVersion9AppState {
  if (!isRecord(value) || value.schemaVersion !== PREVIOUS_SCHEMA_VERSION)
    throw new Error("unsupported schema version");
  const payrollPlans = requireArray(value, "payrollPlans").map(
    parseSchemaVersion9PayrollPlan,
  );
  const currentLike = {
    ...value,
    schemaVersion: 10,
    payrollPlans: payrollPlans.map((plan) => ({
      ...plan,
      commutingAllowanceMode: "legacy-monthly" as const,
      nonTaxableCommutingAllowanceYenPerWorkday: 800,
    })),
  };
  const parsed = parseAppState(currentLike, pairPolicy);
  return {
    ...parsed,
    schemaVersion: 9,
    payrollPlans,
  };
}

export function parseSchemaVersion8AppState(
  value: unknown,
  pairPolicy: TakeHomePairPolicy = "strict",
): SchemaVersion8AppState {
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION_8)
    throw new Error("unsupported schema version");
  const payrollPlans = requireArray(value, "payrollPlans").map(
    parseSchemaVersion8PayrollPlan,
  );
  const currentLike = {
    ...value,
    schemaVersion: 10,
    payrollPlans: payrollPlans.map((plan) => ({
      ...plan,
      commutingFuelEstimate: EMPTY_COMMUTING_FUEL_ESTIMATE,
      commutingAllowanceMode: "legacy-monthly" as const,
      nonTaxableCommutingAllowanceYenPerWorkday: 800,
    })),
  };
  const parsed = parseAppState(currentLike, pairPolicy);
  return {
    ...parsed,
    schemaVersion: 8,
    payrollPlans,
  };
}

export function parseSchemaVersion7AppState(
  value: unknown,
  pairPolicy: TakeHomePairPolicy = "strict",
): SchemaVersion7AppState {
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION_7)
    throw new Error("unsupported schema version");
  if (
    typeof value.activeRoute !== "string" ||
    !schemaVersion7RouteIds.includes(value.activeRoute as SchemaVersion7RouteId)
  )
    throw new Error("activeRoute is invalid");
  const currentLike = {
    ...value,
    schemaVersion: 8,
    activeRoute:
      value.activeRoute === "life-plan" ? "overview" : value.activeRoute,
    payrollPlans: [],
    takeHomeCompensationBindings: [],
    budgetIncomePolicies: [],
  };
  const previous: Partial<SchemaVersion8AppState> = parseSchemaVersion8AppState(
    currentLike,
    pairPolicy,
  );
  Reflect.deleteProperty(previous, "payrollPlans");
  Reflect.deleteProperty(previous, "takeHomeCompensationBindings");
  Reflect.deleteProperty(previous, "budgetIncomePolicies");
  return {
    ...previous,
    schemaVersion: 7,
    activeRoute: value.activeRoute as SchemaVersion7RouteId,
  } as SchemaVersion7AppState;
}

function parseBackupMetadata(value: unknown): BackupMetadata {
  if (!isRecord(value)) throw new Error("backup metadata is required");
  const nullableTimestamp = (key: string): string | null => {
    const item = value[key];
    if (item !== null && typeof item !== "string")
      throw new Error(`${key} must be a string or null`);
    return item;
  };
  const result: BackupMetadata = {
    lastSuccessfulSaveAt: nullableTimestamp("lastSuccessfulSaveAt"),
    lastExportedAt: nullableTimestamp("lastExportedAt"),
    reminderIntervalDays: value.reminderIntervalDays as number,
    reminderDismissedUntil: nullableTimestamp("reminderDismissedUntil"),
  };
  validateBackupMetadata(result);
  return result;
}

function parseLifePlanState(value: unknown): LifePlanState {
  if (!isRecord(value)) throw new Error("lifePlan must be an object");
  const baseReferenceDate = value.baseReferenceDate;
  if (baseReferenceDate !== null && typeof baseReferenceDate !== "string")
    throw new Error("baseReferenceDate must be a string or null");
  const projectionStartYear = value.projectionStartYear;
  if (projectionStartYear !== null && typeof projectionStartYear !== "number")
    throw new Error("projectionStartYear must be a number or null");
  const result: LifePlanState = {
    baseReferenceDate,
    projectionStartYear,
    startingLiquidAssetsYen: value.startingLiquidAssetsYen as number,
    projectionYears: value.projectionYears as number,
    events: requireArray(value, "events").map((item): LifePlanEvent => {
      if (!isRecord(item)) throw new Error("life plan event must be an object");
      if (item.kind !== "income" && item.kind !== "expense")
        throw new Error("life plan event kind is invalid");
      return {
        id: requireString(item, "id"),
        name: requireString(item, "name"),
        kind: item.kind,
        startYear: item.startYear as number,
        endYear: item.endYear as number,
        annualAmountYen: item.annualAmountYen as number,
        memo: requireOptionalString(item, "memo") ?? "",
        active: requireBoolean(item, "active"),
      };
    }),
  };
  validateLifePlanState(result);
  return result;
}

export function parseSchemaVersion6AppState(
  value: unknown,
  pairPolicy: TakeHomePairPolicy = "strict",
): SchemaVersion6AppState {
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION_6)
    throw new Error("unsupported schema version");
  if (
    typeof value.activeRoute !== "string" ||
    !legacyRouteIdsV1ToV6.includes(value.activeRoute as LegacyRouteIdV1ToV6)
  )
    throw new Error("activeRoute is invalid");
  const currentLike = {
    ...value,
    schemaVersion: 7,
    lifePlan: defaultLifePlanState(),
  };
  const previous: Partial<SchemaVersion7AppState> = parseSchemaVersion7AppState(
    currentLike,
    pairPolicy,
  );
  Reflect.deleteProperty(previous, "lifePlan");
  return {
    ...previous,
    schemaVersion: 6,
    activeRoute: value.activeRoute as LegacyRouteIdV1ToV6,
  } as SchemaVersion6AppState;
}

export function parseSchemaVersion5AppState(
  value: unknown,
  pairPolicy: TakeHomePairPolicy = "strict",
): SchemaVersion5AppState {
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION_5)
    throw new Error("unsupported schema version");
  const currentLike = {
    ...value,
    schemaVersion: 6,
    backup: {
      lastSuccessfulSaveAt: null,
      lastExportedAt: null,
      reminderIntervalDays: 30,
      reminderDismissedUntil: null,
    },
  };
  const previous: Partial<SchemaVersion6AppState> = parseSchemaVersion6AppState(
    currentLike,
    pairPolicy,
  );
  Reflect.deleteProperty(previous, "backup");
  return { ...previous, schemaVersion: 5 } as SchemaVersion5AppState;
}

export function parseSchemaVersion4AppState(
  value: unknown,
  pairPolicy: TakeHomePairPolicy = "strict",
): SchemaVersion4AppState {
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION_4)
    throw new Error("unsupported schema version");
  const members = parseMembers(value, true);
  const memberProfiles = new Map(members.map((member) => [member.id, member]));
  const state: SchemaVersion4AppState = {
    schemaVersion: 4,
    activeRoute: (() => {
      if (
        typeof value.activeRoute !== "string" ||
        !legacyRouteIdsV1ToV6.includes(value.activeRoute as LegacyRouteIdV1ToV6)
      )
        throw new Error("activeRoute is invalid");
      return value.activeRoute as LegacyRouteIdV1ToV6;
    })(),
    members,
    takeHomePlans: requireArray(value, "takeHomePlans").map((plan) => {
      const memberId =
        isRecord(plan) && typeof plan.memberId === "string"
          ? plan.memberId
          : "";
      return parseTakeHomePlan(plan, memberProfiles.get(memberId), pairPolicy);
    }),
    incomeTargets: parseIncomeTargets(value),
    links: parseLinks(value),
    contributionSources: parseContributions(value),
    budget: parseBudget(value.budget),
    nisaPlans: requireArray(value, "nisaPlans").map(parseNisaPlan),
    investmentScenarios: requireArray(value, "investmentScenarios").map(
      parseInvestmentScenario,
    ),
  };
  validateAppState(
    {
      ...state,
      schemaVersion: 10,
      payrollPlans: [],
      takeHomeCompensationBindings: [],
      budgetIncomePolicies: [],
      idecoPlans: [],
      backup: defaultBackupMetadata(),
      lifePlan: defaultLifePlanState(),
    },
    pairPolicy,
  );
  return state;
}

export function parseSchemaVersion3AppState(
  value: unknown,
  pairPolicy: TakeHomePairPolicy = "strict",
): SchemaVersion3AppState {
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION_3)
    throw new Error("unsupported schema version");
  const members = parseMembers(value, true);
  const memberProfiles = new Map(members.map((member) => [member.id, member]));
  const state: SchemaVersion3AppState = {
    schemaVersion: 3,
    activeRoute: (() => {
      if (
        typeof value.activeRoute !== "string" ||
        !legacyRouteIdsV1ToV6.includes(value.activeRoute as LegacyRouteIdV1ToV6)
      )
        throw new Error("activeRoute is invalid");
      return value.activeRoute as LegacyRouteIdV1ToV6;
    })(),
    members,
    takeHomePlans: requireArray(value, "takeHomePlans").map((plan) => {
      const memberId =
        isRecord(plan) && typeof plan.memberId === "string"
          ? plan.memberId
          : "";
      return parseTakeHomePlan(plan, memberProfiles.get(memberId), pairPolicy);
    }),
    incomeTargets: parseIncomeTargets(value),
    links: parseLinks(value),
    contributionSources: parseContributions(value),
    budget: parseBudget(value.budget),
  };
  validateAppState(
    {
      ...state,
      schemaVersion: 10,
      payrollPlans: [],
      takeHomeCompensationBindings: [],
      budgetIncomePolicies: [],
      nisaPlans: [],
      investmentScenarios: [],
      idecoPlans: [],
      backup: defaultBackupMetadata(),
      lifePlan: defaultLifePlanState(),
    },
    pairPolicy,
  );
  return state;
}

export function parseSchemaVersion2AppState(
  value: unknown,
): SchemaVersion2AppState {
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION_2)
    throw new Error("unsupported schema version");
  const state: SchemaVersion2AppState = {
    schemaVersion: 2,
    ...parseLegacyBase(value),
    budget: parseBudget(value.budget),
  };
  validateSchemaVersion2AppState(state);
  return state;
}

export function cloneState<
  T extends
    | AppState
    | SchemaVersion9AppState
    | SchemaVersion8AppState
    | SchemaVersion7AppState
    | SchemaVersion6AppState
    | SchemaVersion5AppState
    | SchemaVersion4AppState
    | SchemaVersion3AppState
    | SchemaVersion2AppState
    | LegacyAppState,
>(state: T): T {
  return structuredClone(state);
}

export function deepFreeze<T>(value: T): Readonly<T> {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function normalizeCategoryOrder(
  categories: BudgetCategory[],
): BudgetCategory[] {
  const active = categories
    .filter((category) => category.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const order = new Map(active.map((category, index) => [category.id, index]));
  return categories.map((category) => ({
    ...category,
    sortOrder: order.get(category.id) ?? category.sortOrder,
  }));
}

function cleanCategory(category: BudgetCategory): BudgetCategory {
  const cleaned = {
    ...category,
    name: category.name.trim(),
    description: category.description.trim(),
  };
  if (cleaned.shareMode === "inherit") delete cleaned.selfShareBasisPoints;
  return cleaned;
}

function expenseChanges(
  action: Extract<AppAction, { type: "update-expense" }>,
): Partial<ExpenseItem> {
  const update = opaque(action.amountUpdate);
  if (
    !isRecord(update) ||
    Object.hasOwn(action.changes, "amountYen") ||
    Object.hasOwn(action.changes, "origin")
  )
    throw Error("invalid expense amount update");
  if (update.kind === "unchanged" && Object.keys(update).length === 1)
    return { ...action.changes };
  if (
    update.kind !== "confirm" ||
    Object.keys(update).length !== 2 ||
    (update.value !== null && typeof update.value !== "number")
  )
    throw Error("invalid expense amount update");
  return {
    ...action.changes,
    amountYen: update.value,
    origin: update.value === null ? "provisional" : "actual",
  };
}

function cleanExpense(item: ExpenseItem): ExpenseItem {
  const cleaned = {
    ...item,
    purpose: item.purpose.trim(),
    memo: item.memo.trim(),
    source: { type: "manual" as const },
  };
  if (cleaned.scope !== "shared" || cleaned.shareMode === "inherit") {
    cleaned.shareMode = "inherit";
    delete cleaned.selfShareBasisPoints;
    delete cleaned.selfSharePercent;
  }
  return cleaned;
}

export function reduceState(
  state: AppState,
  action: AppAction,
  takeHomeOptions?: CurrentTakeHomeOptions,
): AppState {
  if (action.type === "add-budget-row") {
    const withCategory = action.category
      ? reduceState(state, { type: "add-category", category: action.category })
      : state;
    const next = reduceState(withCategory, {
      type: "add-expense",
      item: action.item,
    });
    if (action.append) {
      const ids = orderedBudgetItems(state).map(({ id }) => id);
      next.ui = { ...state.ui, budgetOrder: [...ids, action.item.id] };
    }
    if (action.representative) {
      const key = `budgetOrigin-${action.item.id}`;
      if (
        !isBudgetOriginKey(key) ||
        !action.category ||
        action.category.id !== action.item.categoryId
      )
        throw new Error("代表項目の分類を確認してください。");
      next.ui ??= {};
      next.ui[key] = {
        categoryId: action.category.id,
        slot: action.representative,
      };
    }
    return next;
  }
  if (action.type === "add-bonus")
    return reduceState(state, { ...action, type: "add-take-home-bonus" });
  if (action.type === "update-bonus")
    return reduceState(state, { ...action, type: "update-take-home-bonus" });
  if (action.type === "delete-bonus")
    return reduceState(state, { ...action, type: "delete-take-home-bonus" });
  if (action.type === "link-budget-income-to-take-home-plan")
    return reduceState(state, { ...action, type: "add-link" }, takeHomeOptions);
  assertActionApplicable(state, action, takeHomeOptions);
  const next = cloneState(state);
  switch (action.type) {
    case "set-budget-order":
      next.ui = { ...next.ui, budgetOrder: [...action.ids] };
      break;
    case "change-month-end":
      next.monthEnds = changeMonthEnd(
        next.monthEnds ?? [],
        requirePresent(
          next.members.find((member) => member.role === "self"),
          "owner is missing",
        ).id,
        action.change,
      );
      break;
    case "navigate":
      next.activeRoute = action.route;
      break;
    case "record-export-success":
      next.backup.lastExportedAt = action.at;
      next.backup.reminderDismissedUntil = null;
      break;
    case "set-backup-reminder-interval":
      next.backup.reminderIntervalDays = action.days;
      break;
    case "dismiss-backup-reminder":
      next.backup.reminderDismissedUntil = action.until;
      break;
    case "rename-member":
      requirePresent(
        next.members.find((m) => m.id === action.memberId),
        "rename member is missing",
      ).displayName = action.displayName;
      break;
    case "update-member-profile": {
      const member = requirePresent(
        next.members.find((item) => item.id === action.memberId),
        "member is missing",
      );
      if (action.birthDate) member.birthDate = action.birthDate;
      else delete member.birthDate;
      if (action.residencePrefecture)
        member.residencePrefecture = action.residencePrefecture;
      else delete member.residencePrefecture;
      break;
    }
    case "set-partner-active":
      requirePresent(
        next.members.find((m) => m.id === action.memberId),
        "partner is missing",
      ).active = action.active;
      break;
    case "add-payroll-plan":
      next.payrollPlans.push(structuredClone(action.plan));
      break;
    case "update-payroll-plan":
      next.payrollPlans[
        next.payrollPlans.findIndex((plan) => plan.id === action.planId)
      ] = structuredClone(action.plan);
      break;
    case "set-payroll-plan-active":
      requirePresent(
        next.payrollPlans.find((plan) => plan.id === action.planId),
        "payroll plan is missing",
      ).active = action.active;
      break;
    case "delete-payroll-plan":
      next.payrollPlans = next.payrollPlans.filter(
        (plan) => plan.id !== action.planId,
      );
      break;
    case "set-take-home-compensation-binding":
      next.takeHomeCompensationBindings =
        next.takeHomeCompensationBindings.filter(
          (binding) => binding.takeHomePlanId !== action.takeHomePlanId,
        );
      if (action.payrollPlanId !== null)
        next.takeHomeCompensationBindings.push({
          takeHomePlanId: action.takeHomePlanId,
          payrollPlanId: action.payrollPlanId,
          active: true,
        });
      break;
    case "add-take-home-plan-with-payroll-binding":
      next.takeHomePlans.push(structuredClone(action.plan));
      next.takeHomeCompensationBindings.push({
        takeHomePlanId: action.plan.id,
        payrollPlanId: action.payrollPlanId,
        active: true,
      });
      break;
    case "update-take-home":
      {
        const plan = requirePresent(
          next.takeHomePlans.find((item) => item.id === action.sourceId),
          "take-home source is missing",
        );
        if (plan.mode !== "legacy-manual")
          throw new Error("calculated plan requires update-take-home-plan");
        plan.manualAverageMonthlyTakeHomeYen = action.amountYen;
      }
      break;
    case "add-take-home-plan":
      next.takeHomePlans.push(structuredClone(action.plan));
      if (
        action.plan.mode === "calculated" &&
        isTakeHomeSupportedYear(action.plan.targetYear)
      ) {
        const payrollMatches = next.payrollPlans.filter(
          (plan) =>
            plan.active &&
            !plan.archived &&
            plan.memberId === action.plan.memberId &&
            plan.targetYear === action.plan.targetYear,
        );
        if (payrollMatches.length === 1) {
          next.takeHomeCompensationBindings.push({
            takeHomePlanId: action.plan.id,
            payrollPlanId: requirePresent(
              payrollMatches[0],
              "automatic payroll source is missing",
            ).id,
            active: true,
          });
        }
      }
      break;
    case "confirm-bonus-insurance": {
      const plan = next.takeHomePlans.find((item) => item.id === action.planId);
      if (plan?.mode !== "calculated")
        throw new Error("take-home plan is missing");
      // The single payment is confirmed by its own action, after this answer.
      plan.bonusInsuranceConfirmation = {
        treatment: action.confirmation.treatment,
        scope: action.confirmation.scope,
      };
      break;
    }
    case "confirm-single-payroll-bonus": {
      const plan = next.takeHomePlans.find((item) => item.id === action.planId);
      const confirmation =
        plan?.mode === "calculated"
          ? plan.bonusInsuranceConfirmation
          : undefined;
      if (plan?.mode !== "calculated" || !confirmation)
        throw new Error("take-home plan is missing");
      const saved = savedSinglePayment(plan);
      const { priorTotalYen } = action;
      const social = plan.socialInsurance;
      // Another total changes what the other two were confirmed for.
      const changed =
        typeof priorTotalYen === "number" &&
        priorTotalYen !== social.healthBonusPriorFiscalYearCumulativeYen;
      if (changed)
        social.healthBonusPriorFiscalYearCumulativeYen = priorTotalYen;
      const prior =
        priorTotalYen === undefined ? saved?.priorTotalYen : priorTotalYen;
      const paymentConfirmed =
        !changed &&
        (action.paymentConfirmed ?? saved?.paymentConfirmed ?? false);
      const yearConfirmed =
        !changed && (action.yearConfirmed ?? saved?.yearConfirmed ?? false);
      const { scope } = requirePresent(
        bonusInsuranceInputFromState(next, plan) ?? undefined,
        "payroll source is missing",
      );
      plan.bonusInsuranceConfirmation = {
        treatment: confirmation.treatment,
        scope: scopeWithSinglePayment(
          scope,
          paymentConfirmed || yearConfirmed || typeof prior === "number"
            ? {
                paymentConfirmed,
                yearConfirmed,
                ...(typeof prior === "number" ? { priorTotalYen: prior } : {}),
              }
            : null,
        ),
      };
      break;
    }
    case "update-take-home-plan": {
      const index = next.takeHomePlans.findIndex(
        (plan) => plan.id === action.planId,
      );
      const previous = next.takeHomePlans[index];
      const updated = structuredClone(action.plan);
      if (updated.mode === "calculated") {
        // Only an explicit confirmation action may introduce a confirmation.
        // A delayed ordinary edit may carry an obsolete copy of the plan.
        if (
          previous?.mode === "calculated" &&
          previous.bonusInsuranceConfirmation
        )
          updated.bonusInsuranceConfirmation =
            previous.bonusInsuranceConfirmation;
        else delete updated.bonusInsuranceConfirmation;
      }
      next.takeHomePlans[index] = updated;
      break;
    }
    case "repair-take-home-social-insurance":
      next.takeHomePlans = repairSocialInsurancePairs(
        next.takeHomePlans,
        action.repairs,
      );
      break;
    case "set-take-home-plan-active":
      requirePresent(
        next.takeHomePlans.find((plan) => plan.id === action.planId),
        "take-home plan is missing",
      ).active = action.active;
      break;
    case "delete-take-home-plan":
      next.takeHomePlans = next.takeHomePlans.filter(
        (plan) => plan.id !== action.planId,
      );
      break;
    case "add-take-home-bonus": {
      const plan = requirePresent(
        next.takeHomePlans.find((item) => item.id === action.planId),
        "take-home plan is missing",
      );
      if (plan.mode !== "calculated")
        throw new Error("legacy plan cannot contain bonuses");
      plan.compensation.bonuses.push(structuredClone(action.bonus));
      break;
    }
    case "update-take-home-bonus": {
      const plan = requirePresent(
        next.takeHomePlans.find((item) => item.id === action.planId),
        "take-home plan is missing",
      );
      if (plan.mode !== "calculated")
        throw new Error("legacy plan cannot contain bonuses");
      plan.compensation.bonuses[
        plan.compensation.bonuses.findIndex(
          (bonus) => bonus.id === action.bonusId,
        )
      ] = structuredClone(action.bonus);
      break;
    }
    case "delete-take-home-bonus": {
      const plan = requirePresent(
        next.takeHomePlans.find((item) => item.id === action.planId),
        "take-home plan is missing",
      );
      if (plan.mode !== "calculated")
        throw new Error("legacy plan cannot contain bonuses");
      plan.compensation.bonuses = plan.compensation.bonuses.filter(
        (bonus) => bonus.id !== action.bonusId,
      );
      break;
    }
    case "update-manual-income":
      requirePresent(
        next.incomeTargets.find((t) => t.id === action.targetId),
        "income target is missing",
      ).manualYen = action.amountYen;
      break;
    case "set-budget-income-policy": {
      const existing = next.budgetIncomePolicies.find(
        (policy) => policy.targetId === action.targetId,
      );
      if (existing) existing.mode = action.mode;
      else
        next.budgetIncomePolicies.push({
          targetId: action.targetId,
          mode: action.mode,
        });
      break;
    }
    case "add-link":
      next.links.push({ ...action.link });
      break;
    case "unlink-income": {
      requirePresent(
        next.incomeTargets.find((t) => t.id === action.targetId),
        "unlink target is missing",
      ).manualYen = action.manualYen;
      for (const link of next.links)
        if (link.targetId === action.targetId && link.active)
          link.active = false;
      break;
    }
    case "update-household": {
      const self = requirePresent(
        next.members.find((m) => m.role === "self"),
        "self is missing",
      );
      if (action.selfName !== self.displayName)
        self.displayName = action.selfName;
      const partner = requirePresent(
        next.members.find((m) => m.role === "partner"),
        "partner is missing",
      );
      if (action.partnerName !== partner.displayName)
        partner.displayName = action.partnerName;
      partner.active = action.partnerActive;
      if (action.burdenRatioUpdate.kind === "confirm") {
        next.budget.burdenRatioBps = action.burdenRatioUpdate.value;
        next.budget.burdenRatioAdopted = true;
      }
      const selfTarget = requirePresent(
        next.incomeTargets.find((t) => t.memberId === self.id),
        "self income target is missing",
      );
      const partnerTarget = requirePresent(
        next.incomeTargets.find((t) => t.memberId === partner.id),
        "partner income target is missing",
      );
      if (action.selfManualYen !== undefined)
        selfTarget.manualYen = action.selfManualYen;
      if (action.partnerManualYen !== undefined)
        partnerTarget.manualYen = action.partnerManualYen;
      break;
    }
    case "set-budget-mode":
      next.budget.mode = action.mode;
      break;
    case "set-simple-expense":
      next.budget.simpleMonthlyExpenseYen = action.amountYen;
      next.budget.simpleMonthlyExpenseEdited = true;
      break;
    case "add-category":
      next.budget.categories = normalizeCategoryOrder([
        ...next.budget.categories,
        cleanCategory(action.category),
      ]);
      break;
    case "update-category": {
      const category = requirePresent(
        next.budget.categories.find((c) => c.id === action.categoryId),
        "category is missing",
      );
      Object.assign(
        category,
        cleanCategory({ ...category, ...action.changes }),
      );
      if (category.shareMode === "inherit")
        delete category.selfShareBasisPoints;
      break;
    }
    case "move-category": {
      const active = next.budget.categories
        .filter((c) => c.active)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const index = active.findIndex((c) => c.id === action.categoryId);
      const otherIndex = action.direction === "up" ? index - 1 : index + 1;
      const other = requirePresent(
        active[otherIndex],
        "category move target is missing",
      );
      const current = requirePresent(
        active[index],
        "active category is missing",
      );
      [current.sortOrder, other.sortOrder] = [
        other.sortOrder,
        current.sortOrder,
      ];
      next.budget.categories = normalizeCategoryOrder(next.budget.categories);
      break;
    }
    case "set-category-active": {
      requirePresent(
        next.budget.categories.find((c) => c.id === action.categoryId),
        "category is missing",
      ).active = action.active;
      next.budget.categories = normalizeCategoryOrder(next.budget.categories);
      break;
    }
    case "delete-category": {
      if (
        next.budget.items.some(
          (item) => item.archived && item.categoryId === action.categoryId,
        )
      )
        throw Error("退避した費目の分類は変更できません。");
      if (action.moveToCategoryId)
        for (const item of next.budget.items)
          if (item.categoryId === action.categoryId)
            item.categoryId = action.moveToCategoryId;
      next.budget.categories = normalizeCategoryOrder(
        next.budget.categories.filter((c) => c.id !== action.categoryId),
      );
      break;
    }
    case "add-expense":
      next.budget.items.push(cleanExpense(action.item));
      break;
    case "update-expense": {
      const item = requirePresent(
        next.budget.items.find((i) => i.id === action.itemId),
        "expense item is missing",
      );
      const changes = expenseChanges(action);
      if (
        changes.shareMode === "custom" &&
        changes.selfShareBasisPoints !== undefined &&
        changes.selfShareBasisPoints !== item.selfShareBasisPoints &&
        changes.selfSharePercent === undefined
      )
        changes.selfSharePercent = changes.selfShareBasisPoints / 100;
      Object.assign(item, cleanExpense({ ...item, ...changes }));
      if (item.scope !== "shared" || item.shareMode === "inherit") {
        delete item.selfShareBasisPoints;
        delete item.selfSharePercent;
      }
      break;
    }
    case "duplicate-expense": {
      const source = requirePresent(
        next.budget.items.find((i) => i.id === action.itemId),
        "expense item is missing",
      );
      next.budget.items.push({
        ...source,
        source: { ...source.source },
        id: action.newId,
        purpose: `${source.purpose}（コピー）`,
      });
      if (action.append)
        next.ui = {
          ...next.ui,
          budgetOrder: [
            ...orderedBudgetItems(state).map(({ id }) => id),
            action.newId,
          ],
        };
      break;
    }
    case "set-expense-active":
      requirePresent(
        next.budget.items.find((i) => i.id === action.itemId),
        "expense item is missing",
      ).active = action.active;
      break;
    case "delete-expense":
      next.budget.items = next.budget.items.filter(
        (i) => i.id !== action.itemId,
      );
      break;
    case "add-nisa-plan":
      next.nisaPlans.push(structuredClone(action.plan));
      break;
    case "update-nisa-plan":
      next.nisaPlans[
        next.nisaPlans.findIndex((plan) => plan.id === action.planId)
      ] = structuredClone(action.plan);
      break;
    case "delete-nisa-plan":
      next.nisaPlans = next.nisaPlans.filter(
        (plan) => plan.id !== action.planId,
      );
      break;
    case "add-ideco-plan":
      next.idecoPlans.push(structuredClone(action.plan));
      break;
    case "update-ideco-plan":
      next.idecoPlans[
        next.idecoPlans.findIndex((plan) => plan.id === action.planId)
      ] = structuredClone(action.plan);
      break;
    case "delete-ideco-plan":
      next.idecoPlans = next.idecoPlans.filter(
        (plan) => plan.id !== action.planId,
      );
      break;
    case "add-investment-scenario":
      next.investmentScenarios.push(structuredClone(action.scenario));
      break;
    case "update-investment-scenario":
      next.investmentScenarios[
        next.investmentScenarios.findIndex(
          (scenario) => scenario.id === action.scenarioId,
        )
      ] = structuredClone(action.scenario);
      break;
    case "delete-investment-scenario":
      next.investmentScenarios = next.investmentScenarios.filter(
        (scenario) => scenario.id !== action.scenarioId,
      );
      break;
    case "update-life-plan-settings":
      next.lifePlan = {
        ...next.lifePlan,
        baseReferenceDate: action.baseReferenceDate,
        projectionStartYear: action.projectionStartYear,
        startingLiquidAssetsYen: action.startingLiquidAssetsYen,
        projectionYears: action.projectionYears,
      };
      break;
    case "add-life-plan-event":
      next.lifePlan.events.push(structuredClone(action.event));
      break;
    case "update-life-plan-event": {
      const index = next.lifePlan.events.findIndex(
        (event) => event.id === action.eventId,
      );
      next.lifePlan.events[index] = {
        id: action.eventId,
        ...structuredClone(action.event),
      };
      break;
    }
    case "set-life-plan-event-active":
      requirePresent(
        next.lifePlan.events.find((event) => event.id === action.eventId),
        "life plan event is missing",
      ).active = action.active;
      break;
    case "delete-life-plan-event":
      next.lifePlan.events = next.lifePlan.events.filter(
        (event) => event.id !== action.eventId,
      );
      break;
  }
  for (const plan of next.takeHomePlans) {
    const previous = state.takeHomePlans.find((item) => item.id === plan.id);
    if (
      plan.mode === "calculated" &&
      previous?.mode === "calculated" &&
      !needsSocialInsuranceRepair(plan)
    )
      retainBonusPaymentDetails(
        previous.compensation.bonuses,
        plan.compensation.bonuses,
      );
  }
  // Invalidate in the same action that changes an input/source. Do not revive
  // an old confirmation if the user changes inputs and then changes them back.
  for (const plan of next.takeHomePlans) {
    if (
      plan.mode !== "calculated" ||
      !plan.bonusInsuranceConfirmation ||
      needsSocialInsuranceRepair(plan)
    )
      continue;
    if (
      (action.type === "confirm-bonus-insurance" ||
        action.type === "confirm-single-payroll-bonus") &&
      action.planId === plan.id
    )
      continue;
    const previous = state.takeHomePlans.find((item) => item.id === plan.id);
    const input = bonusInsuranceInputFromState(next, plan);
    const confirmation = plan.bonusInsuranceConfirmation;
    // A stale imported record is already ignored by the calculator. Keep it
    // untouched on unrelated actions such as navigation; invalidate it only
    // when the binding / inputs change, or on first insertion with a bad scope.
    if (
      previous?.mode === "calculated"
        ? bonusInsuranceInputFromState(state, previous)?.scope !== input?.scope
        : confirmation.scope !== input?.scope
    )
      invalidateBonusInsuranceConfirmation(plan);
  }
  assertUnchangedUnrepairedPlans(state, next);
  return next;
}

/**
 * A lone positive bonus row without payment details (an old save, possibly an
 * annual payroll snapshot) must be re-entered before automatic bonus insurance.
 * That inference depends on the other rows, so the first edit of the bonus rows
 * records it on that row; editing other rows, a stale row copy or reloading
 * must not release it. Only explicit actual details ("entered") may. Viewing
 * an old save never reaches here, so it stays byte-for-byte unchanged.
 */
function retainBonusPaymentDetails(
  previous: readonly BonusPayment[],
  bonuses: BonusPayment[],
): void {
  if (JSON.stringify(previous) === JSON.stringify(bonuses)) return;
  for (const bonus of bonuses) {
    const before = previous.find((item) => item.id === bonus.id);
    if (bonus.paymentDetails === undefined && before?.paymentDetails)
      bonus.paymentDetails = before.paymentDetails;
  }
  const legacy = previous.filter(
    (item) => item.grossYen > 0 && item.paymentDetails === undefined,
  );
  const target =
    legacy.length === 1
      ? bonuses.find((item) => item.id === legacy[0]?.id)
      : undefined;
  if (target?.paymentDetails === undefined && target)
    target.paymentDetails = "unverified";
}

// A repair must keep the plan and end in a legal pair. An unrelated action
// may carry it only as-is, never edit or remove an invalid plan.
export function assertUnchangedUnrepairedPlans(
  previous: Readonly<AppState>,
  next: Readonly<AppState>,
): void {
  const before = new Map(
    previous.takeHomePlans
      .filter(needsSocialInsuranceRepair)
      .map((plan) => [plan.id, plan]),
  );
  for (const plan of next.takeHomePlans.filter(needsSocialInsuranceRepair)) {
    if (JSON.stringify(plan) !== JSON.stringify(before.get(plan.id)))
      throw new Error(SOCIAL_INSURANCE_PAIR_ERROR);
    before.delete(plan.id);
  }
  for (const id of before.keys()) {
    if (
      !next.takeHomePlans.some(
        (plan) => plan.id === id && plan.mode === "calculated",
      )
    )
      throw new Error(SOCIAL_INSURANCE_PAIR_ERROR);
  }
}

function hasActiveLink(state: AppState, targetId: string): boolean {
  return state.links.some((link) => link.active && link.targetId === targetId);
}

function validateStateWithSavedPairs(state: AppState): void {
  validateAppState(state, "preserve-saved-pair");
}

function assertActionApplicable(
  state: AppState,
  action: AppAction,
  takeHomeOptions?: CurrentTakeHomeOptions,
): void {
  switch (action.type) {
    case "set-budget-order":
    case "navigate":
      return;
    case "rename-member":
      if (!state.members.some((m) => m.id === action.memberId))
        throw new Error("rename member is missing");
      assertEditableDisplayName(action.displayName, "member displayName");
      return;
    case "update-member-profile": {
      const member = state.members.find((item) => item.id === action.memberId);
      if (!member) throw new Error("member is missing");
      validateStateWithSavedPairs({
        ...cloneState(state),
        members: state.members.map((item) =>
          item.id === action.memberId
            ? {
                ...item,
                ...(action.birthDate ? { birthDate: action.birthDate } : {}),
                ...(action.residencePrefecture
                  ? { residencePrefecture: action.residencePrefecture }
                  : {}),
              }
            : item,
        ),
      });
      return;
    }
    case "set-partner-active":
      if (
        !state.members.some(
          (m) => m.id === action.memberId && m.role === "partner",
        )
      )
        throw new Error("set-partner-active requires an existing partner");
      return;
    case "add-payroll-plan":
      if (state.payrollPlans.some((plan) => plan.id === action.plan.id))
        throw new Error("payroll plan ID is already in use");
      validateStateWithSavedPairs({
        ...cloneState(state),
        payrollPlans: [...state.payrollPlans, structuredClone(action.plan)],
      });
      return;
    case "update-payroll-plan":
      if (!state.payrollPlans.some((plan) => plan.id === action.planId))
        throw new Error("payroll plan is missing");
      if (action.plan.id !== action.planId)
        throw new Error("payroll plan ID cannot change");
      validateStateWithSavedPairs({
        ...cloneState(state),
        payrollPlans: state.payrollPlans.map((plan) =>
          plan.id === action.planId ? structuredClone(action.plan) : plan,
        ),
      });
      return;
    case "set-payroll-plan-active":
      if (!state.payrollPlans.some((plan) => plan.id === action.planId))
        throw new Error("payroll plan is missing");
      validateStateWithSavedPairs({
        ...cloneState(state),
        payrollPlans: state.payrollPlans.map((plan) =>
          plan.id === action.planId ? { ...plan, active: action.active } : plan,
        ),
      });
      return;
    case "delete-payroll-plan":
      if (!state.payrollPlans.some((plan) => plan.id === action.planId))
        throw new Error("payroll plan is missing");
      if (
        state.takeHomeCompensationBindings.some(
          (binding) => binding.payrollPlanId === action.planId,
        )
      )
        throw new Error("bound payroll plan must be unbound before deletion");
      return;
    case "set-take-home-compensation-binding": {
      if (
        state.payrollPlans.some(
          (plan) => plan.id === action.payrollPlanId && plan.archived,
        )
      )
        throw new Error("Cannot bind an archived payroll plan");
      const bindings = state.takeHomeCompensationBindings.filter(
        (binding) => binding.takeHomePlanId !== action.takeHomePlanId,
      );
      if (action.payrollPlanId !== null)
        bindings.push({
          takeHomePlanId: action.takeHomePlanId,
          payrollPlanId: action.payrollPlanId,
          active: true,
        });
      validateStateWithSavedPairs({
        ...cloneState(state),
        takeHomeCompensationBindings: bindings,
      });
      return;
    }
    case "add-take-home-plan-with-payroll-binding": {
      if (state.takeHomePlans.some((plan) => plan.id === action.plan.id))
        throw new Error("take-home plan ID is already in use");
      if (
        state.takeHomeCompensationBindings.some(
          (binding) => binding.takeHomePlanId === action.plan.id,
        )
      )
        throw new Error("take-home compensation binding already exists");
      validateTakeHomePlan(action.plan);
      if (!isTakeHomeSupportedYear(action.plan.targetYear))
        throw new Error("Payroll-bound take-home year is not supported");
      const member = state.members.find(
        (candidate) => candidate.id === action.plan.memberId,
      );
      if (!member) throw new Error("take-home plan member is missing");
      const payroll = state.payrollPlans.find(
        (candidate) => candidate.id === action.payrollPlanId,
      );
      if (!payroll) throw new Error("payroll plan is missing");
      if (payroll.archived)
        throw new Error("Cannot bind an archived payroll plan");
      if (!payroll.active)
        throw new Error(
          "Payroll-bound first persistence requires an active payroll plan",
        );
      if (
        payroll.memberId !== action.plan.memberId ||
        payroll.targetYear !== action.plan.targetYear
      )
        throw new Error(
          "payroll plan member and year must match take-home plan",
        );
      // Validate the complete candidate before reducing either side.  The
      // Store then writes/publishes this single candidate atomically.
      validateStateWithSavedPairs({
        ...cloneState(state),
        takeHomePlans: [...state.takeHomePlans, structuredClone(action.plan)],
        takeHomeCompensationBindings: [
          ...state.takeHomeCompensationBindings,
          {
            takeHomePlanId: action.plan.id,
            payrollPlanId: action.payrollPlanId,
            active: true,
          },
        ],
      });
      return;
    }
    case "update-take-home":
      if (
        !state.takeHomePlans.some(
          (plan) =>
            plan.id === action.sourceId && plan.mode === "legacy-manual",
        )
      )
        throw new Error("take-home source is missing");
      assertSafeYen(action.amountYen, "amountYen");
      return;
    case "add-take-home-plan":
      if (state.takeHomePlans.some((plan) => plan.id === action.plan.id))
        throw new Error("take-home plan ID is already in use");
      validateTakeHomePlan(action.plan);
      {
        const member = state.members.find(
          (candidate) => candidate.id === action.plan.memberId,
        );
        if (!member) throw new Error("take-home plan member is missing");
        if (calculateTakeHome(action.plan, member).status === "out-of-range")
          throw new Error("take-home plan exceeds the supported range");
      }
      return;
    case "confirm-bonus-insurance": {
      const plan = state.takeHomePlans.find(
        (item) => item.id === action.planId,
      );
      if (
        plan?.mode !== "calculated" ||
        !usesAutomaticInsurance(plan) ||
        bonusInsuranceInputFromState(state, plan)?.scope !==
          action.confirmation.scope
      )
        throw new Error(
          "賞与の確認対象が変わりました。最新の入力を確認してから選び直してください。",
        );
      validateTakeHomePlan({
        ...plan,
        bonusInsuranceConfirmation: action.confirmation,
      });
      return;
    }
    case "confirm-single-payroll-bonus": {
      const plan = state.takeHomePlans.find(
        (item) => item.id === action.planId,
      );
      const input =
        plan?.mode === "calculated"
          ? bonusInsuranceInputFromState(state, plan)
          : null;
      if (
        plan?.mode !== "calculated" ||
        !input ||
        input.scope !== action.scope ||
        !confirmableSingleBonus(plan, input)
      )
        throw new Error(
          "賞与の確認対象が変わりました。最新の入力を確認してから選び直してください。",
        );
      if (typeof action.priorTotalYen === "number")
        assertSafeYen(action.priorTotalYen, "priorTotalYen");
      return;
    }
    case "update-take-home-plan":
      if (!state.takeHomePlans.some((plan) => plan.id === action.planId))
        throw new Error("take-home plan is missing");
      if (action.plan.id !== action.planId)
        throw new Error("take-home plan ID cannot change");
      validateTakeHomePlan(action.plan);
      {
        const member = state.members.find(
          (candidate) => candidate.id === action.plan.memberId,
        );
        if (!member) throw new Error("take-home plan member is missing");
        if (calculateTakeHome(action.plan, member).status === "out-of-range")
          throw new Error("take-home plan exceeds the supported range");
      }
      return;
    case "delete-take-home-plan":
      if (!state.takeHomePlans.some((plan) => plan.id === action.planId))
        throw new Error("take-home plan is missing");
      if (
        state.links.some(
          (link) => link.active && link.sourceId === action.planId,
        )
      )
        throw new Error(
          "linked take-home plan must be unlinked before deletion",
        );
      if (
        state.takeHomeCompensationBindings.some(
          (binding) => binding.takeHomePlanId === action.planId,
        )
      )
        throw new Error("payroll binding must be removed before deletion");
      return;
    case "repair-take-home-social-insurance":
      return;
    case "set-take-home-plan-active":
      if (!state.takeHomePlans.some((plan) => plan.id === action.planId))
        throw new Error("take-home plan is missing");
      if (
        !action.active &&
        state.links.some(
          (link) => link.active && link.sourceId === action.planId,
        )
      )
        throw new Error(
          "linked take-home plan must be unlinked before deactivation",
        );
      validateStateWithSavedPairs({
        ...cloneState(state),
        takeHomePlans: state.takeHomePlans.map((plan) =>
          plan.id === action.planId ? { ...plan, active: action.active } : plan,
        ),
      });
      return;
    case "add-take-home-bonus":
    case "update-take-home-bonus":
    case "delete-take-home-bonus": {
      const plan = state.takeHomePlans.find(
        (item) => item.id === action.planId,
      );
      if (!plan || plan.mode !== "calculated")
        throw new Error("calculated take-home plan is missing");
      if (action.type === "add-take-home-bonus") {
        if (
          plan.compensation.bonuses.some(
            (bonus) => bonus.id === action.bonus.id,
          )
        )
          throw new Error("bonus ID is already in use");
        parseTakeHomePlan({
          ...structuredClone(plan),
          compensation: {
            ...structuredClone(plan.compensation),
            bonuses: [...plan.compensation.bonuses, action.bonus],
          },
        });
      } else {
        const bonusId =
          action.type === "update-take-home-bonus"
            ? action.bonusId
            : action.bonusId;
        if (!plan.compensation.bonuses.some((bonus) => bonus.id === bonusId))
          throw new Error("bonus is missing");
        if (action.type === "update-take-home-bonus") {
          if (action.bonus.id !== action.bonusId)
            throw new Error("bonus ID cannot change");
          parseTakeHomePlan({
            ...structuredClone(plan),
            compensation: {
              ...structuredClone(plan.compensation),
              bonuses: plan.compensation.bonuses.map((bonus) =>
                bonus.id === action.bonusId ? action.bonus : bonus,
              ),
            },
          });
        }
      }
      return;
    }
    case "update-manual-income":
      if (!state.incomeTargets.some((t) => t.id === action.targetId))
        throw new Error("income target is missing");
      if (hasActiveLink(state, action.targetId))
        throw new Error("linked income is read-only");
      assertSafeYen(action.amountYen, "amountYen");
      return;
    case "set-budget-income-policy":
      if (!state.incomeTargets.some((target) => target.id === action.targetId))
        throw new Error("budget income policy target is missing");
      if (
        opaque(action.mode) !== "auto-take-home" &&
        opaque(action.mode) !== "legacy"
      )
        throw new Error("budget income policy mode is invalid");
      return;
    case "add-link": {
      if (state.links.some((l) => l.id === action.link.id))
        throw new Error("link ID is already in use");
      const target = state.incomeTargets.find(
        (t) => t.id === action.link.targetId,
      );
      if (!target) throw new Error("link target is missing");
      const source = state.takeHomePlans.find(
        (s) => s.id === action.link.sourceId,
      );
      if (!source || !source.active) throw new Error("link source is missing");
      if (target.memberId !== source.memberId)
        throw new Error("link source and target members must match");
      const member = state.members.find(
        (candidate) => candidate.id === source.memberId,
      );
      if (
        !member ||
        resolveTakeHomeForIncomeLink(
          state,
          source,
          member,
          action.referenceDate ?? null,
          takeHomeOptions,
        )?.status !== "complete"
      )
        throw new Error("only a complete take-home result can be linked");
      if (!action.link.active) throw new Error("added link must be active");
      if (hasActiveLink(state, action.link.targetId))
        throw new Error("only one active link is allowed for a target");
      return;
    }
    case "unlink-income":
      if (!state.incomeTargets.some((t) => t.id === action.targetId))
        throw new Error("unlink target is missing");
      {
        const link = state.links.find(
          (candidate) =>
            candidate.active && candidate.targetId === action.targetId,
        );
        if (!link) throw new Error("active link is missing for unlink target");
        const source = state.takeHomePlans.find(
          (candidate) => candidate.id === link.sourceId,
        );
        if (!source) throw new Error("active link source is missing");
        assertSafeYen(action.manualYen, "manualYen");
        const member = state.members.find(
          (candidate) => candidate.id === source.memberId,
        );
        if (!member) throw new Error("active link member is missing");
        const result = resolveTakeHomeForIncomeLink(
          state,
          source,
          member,
          action.referenceDate ?? null,
          takeHomeOptions,
        );
        if (
          result === null ||
          result.averageMonthlyTakeHomeYen === null ||
          action.manualYen !== result.averageMonthlyTakeHomeYen
        ) {
          throw new Error(
            "unlink manual value must equal the current linked value",
          );
        }
      }
      return;
    case "update-household": {
      const self = state.members.find((m) => m.role === "self");
      const partner = state.members.find((m) => m.role === "partner");
      if (!self || !partner)
        throw new Error("household members are incomplete");
      if (action.selfName !== self.displayName)
        assertEditableDisplayName(action.selfName, "self name");
      if (action.partnerName !== partner.displayName)
        assertEditableDisplayName(action.partnerName, "partner name");
      const update = opaque(action.burdenRatioUpdate);
      if (
        !isRecord(update) ||
        Object.hasOwn(action, "globalSelfShareBasisPoints") ||
        Object.hasOwn(action, "burdenRatioBps")
      )
        throw Error("invalid burden ratio intent");
      if (update.kind === "confirm")
        assertBasisPoints(update.value, "burdenRatioBps");
      else if (update.kind !== "unchanged" || Object.keys(update).length !== 1)
        throw Error("invalid burden ratio intent");
      const selfTarget = state.incomeTargets.find(
        (t) => t.memberId === self.id,
      );
      const partnerTarget = state.incomeTargets.find(
        (t) => t.memberId === partner.id,
      );
      if (!selfTarget || !partnerTarget)
        throw new Error("household income targets are incomplete");
      if (action.selfManualYen !== undefined) {
        if (hasActiveLink(state, selfTarget.id))
          throw new Error("linked self income is read-only");
        assertSafeYen(action.selfManualYen, "selfManualYen");
      }
      if (action.partnerManualYen !== undefined) {
        if (hasActiveLink(state, partnerTarget.id))
          throw new Error("linked partner income is read-only");
        assertSafeYen(action.partnerManualYen, "partnerManualYen");
      }
      return;
    }
    case "set-budget-mode":
      return;
    case "set-simple-expense":
      assertSafeYen(action.amountYen, "simpleMonthlyExpenseYen");
      return;
    case "add-category":
      if (state.budget.categories.some((c) => c.id === action.category.id))
        throw new Error("category ID is already in use");
      validateStateWithSavedPairs({
        ...cloneState(state),
        budget: {
          ...state.budget,
          categories: normalizeCategoryOrder([
            ...state.budget.categories,
            cleanCategory(action.category),
          ]),
        },
      });
      return;
    case "update-category":
      if (!state.budget.categories.some((c) => c.id === action.categoryId))
        throw new Error("category is missing");
      return;
    case "move-category": {
      const active = state.budget.categories
        .filter((c) => c.active)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const index = active.findIndex((c) => c.id === action.categoryId);
      if (index < 0) throw new Error("active category is missing");
      const other = action.direction === "up" ? index - 1 : index + 1;
      if (other < 0 || other >= active.length)
        throw new Error("category cannot move further");
      return;
    }
    case "set-category-active":
      if (!state.budget.categories.some((c) => c.id === action.categoryId))
        throw new Error("category is missing");
      return;
    case "delete-category": {
      if (!state.budget.categories.some((c) => c.id === action.categoryId))
        throw new Error("category is missing");
      const items = state.budget.items.filter(
        (i) => i.categoryId === action.categoryId,
      );
      if (items.length > 0) {
        const target = state.budget.categories.find(
          (c) =>
            c.id === action.moveToCategoryId &&
            c.active &&
            c.id !== action.categoryId,
        );
        if (!target)
          throw new Error("category with items requires an active move target");
      }
      return;
    }
    case "add-expense":
      if (state.budget.items.some((i) => i.id === action.item.id))
        throw new Error("expense ID is already in use");
      assertExpenseDestination(state, action.item);
      return;
    case "update-expense": {
      const current = state.budget.items.find((i) => i.id === action.itemId);
      if (!current) throw new Error("expense item is missing");
      const candidate = { ...current, ...expenseChanges(action) };
      if (
        candidate.amountYen === 0 &&
        (candidate.cycleUnit !== current.cycleUnit ||
          candidate.cycleValue !== current.cycleValue)
      )
        throw new Error(
          "周期を変更するには、1回あたり出費を1円以上にしてください。",
        );
      if (
        action.changes.selfSharePercent === undefined &&
        candidate.selfShareBasisPoints !== current.selfShareBasisPoints
      )
        delete candidate.selfSharePercent;
      assertExpenseDestination(state, candidate);
      return;
    }
    case "duplicate-expense": {
      const source = state.budget.items.find((i) => i.id === action.itemId);
      if (!source) throw new Error("expense item is missing");
      if (state.budget.items.some((i) => i.id === action.newId))
        throw new Error("expense ID is already in use");
      const duplicate = cleanExpense({
        ...source,
        source: { ...source.source },
        id: action.newId,
        purpose: `${source.purpose}（コピー）`,
      });
      assertExpenseDestination(state, duplicate);
      return;
    }
    case "set-expense-active": {
      const item = state.budget.items.find(
        (candidate) => candidate.id === action.itemId,
      );
      if (!item) throw new Error("expense item is missing");
      if (action.active) assertExpenseDestination(state, item);
      return;
    }
    case "delete-expense":
      if (!state.budget.items.some((i) => i.id === action.itemId))
        throw new Error("expense item is missing");
      return;
    case "add-nisa-plan":
      if (state.nisaPlans.some((plan) => plan.id === action.plan.id))
        throw new Error("NISA plan ID is already in use");
      assertNisaStateChange({
        ...cloneState(state),
        nisaPlans: [...state.nisaPlans, structuredClone(action.plan)],
      });
      return;
    case "update-nisa-plan":
      if (!state.nisaPlans.some((plan) => plan.id === action.planId))
        throw new Error("NISA plan is missing");
      if (action.plan.id !== action.planId)
        throw new Error("NISA plan ID cannot change");
      assertNisaStateChange({
        ...cloneState(state),
        nisaPlans: state.nisaPlans.map((plan) =>
          plan.id === action.planId ? structuredClone(action.plan) : plan,
        ),
      });
      return;
    case "delete-nisa-plan":
      if (!state.nisaPlans.some((plan) => plan.id === action.planId))
        throw new Error("NISA plan is missing");
      return;
    case "add-ideco-plan":
      if (state.idecoPlans.some((plan) => plan.id === action.plan.id))
        throw new Error("iDeCo plan ID is already in use");
      assertNisaStateChange({
        ...cloneState(state),
        idecoPlans: [...state.idecoPlans, structuredClone(action.plan)],
      });
      return;
    case "update-ideco-plan":
      if (!state.idecoPlans.some((plan) => plan.id === action.planId))
        throw new Error("iDeCo plan is missing");
      if (action.plan.id !== action.planId)
        throw new Error("iDeCo plan ID cannot change");
      assertNisaStateChange({
        ...cloneState(state),
        idecoPlans: state.idecoPlans.map((plan) =>
          plan.id === action.planId ? structuredClone(action.plan) : plan,
        ),
      });
      return;
    case "delete-ideco-plan":
      if (!state.idecoPlans.some((plan) => plan.id === action.planId))
        throw new Error("iDeCo plan is missing");
      if (
        state.takeHomePlans.some(
          (plan) =>
            plan.mode === "calculated" &&
            plan.deductions.idecoContributionMode === "linked" &&
            plan.deductions.linkedIdecoPlanId === action.planId,
        )
      )
        throw new Error("linked iDeCo plan must be unlinked before deletion");
      return;
    case "add-investment-scenario":
      if (
        state.investmentScenarios.some(
          (scenario) => scenario.id === action.scenario.id,
        )
      )
        throw new Error("scenario ID is already in use");
      assertNisaStateChange({
        ...cloneState(state),
        investmentScenarios: [
          ...state.investmentScenarios,
          structuredClone(action.scenario),
        ],
      });
      return;
    case "update-investment-scenario":
      if (
        !state.investmentScenarios.some(
          (scenario) => scenario.id === action.scenarioId,
        )
      )
        throw new Error("scenario is missing");
      if (action.scenario.id !== action.scenarioId)
        throw new Error("scenario ID cannot change");
      assertNisaStateChange({
        ...cloneState(state),
        investmentScenarios: state.investmentScenarios.map((scenario) =>
          scenario.id === action.scenarioId
            ? structuredClone(action.scenario)
            : scenario,
        ),
      });
      return;
    case "delete-investment-scenario":
      if (
        !state.investmentScenarios.some(
          (scenario) => scenario.id === action.scenarioId,
        )
      )
        throw new Error("scenario is missing");
      if (
        state.nisaPlans.some(
          (plan) => plan.activeScenarioId === action.scenarioId,
        )
      )
        throw new Error("active NISA scenario cannot be deleted");
      if (
        state.idecoPlans.some(
          (plan) => plan.activeScenarioId === action.scenarioId,
        )
      )
        throw new Error("active iDeCo scenario cannot be deleted");
      return;
    case "update-life-plan-settings":
      validateLifePlanState({
        ...structuredClone(state.lifePlan),
        baseReferenceDate: action.baseReferenceDate,
        projectionStartYear: action.projectionStartYear,
        startingLiquidAssetsYen: action.startingLiquidAssetsYen,
        projectionYears: action.projectionYears,
      });
      return;
    case "add-life-plan-event":
      if (state.lifePlan.events.some((event) => event.id === action.event.id))
        throw new Error("life plan event ID is already in use");
      validateLifePlanState({
        ...structuredClone(state.lifePlan),
        events: [...state.lifePlan.events, structuredClone(action.event)],
      });
      return;
    case "update-life-plan-event":
      if (!state.lifePlan.events.some((event) => event.id === action.eventId))
        throw new Error("life plan event is missing");
      validateLifePlanState({
        ...structuredClone(state.lifePlan),
        events: state.lifePlan.events.map((event) =>
          event.id === action.eventId
            ? { id: action.eventId, ...structuredClone(action.event) }
            : structuredClone(event),
        ),
      });
      return;
    case "set-life-plan-event-active":
      if (!state.lifePlan.events.some((event) => event.id === action.eventId))
        throw new Error("life plan event is missing");
      return;
    case "delete-life-plan-event":
      if (!state.lifePlan.events.some((event) => event.id === action.eventId))
        throw new Error("life plan event is missing");
      return;
  }
}

function assertNisaStateChange(candidate: AppState): void {
  validateStateWithSavedPairs(candidate);
  for (const plan of candidate.nisaPlans) {
    const member = candidate.members.find((item) => item.id === plan.memberId);
    const scenario = candidate.investmentScenarios.find(
      (item) => item.id === plan.activeScenarioId,
    );
    if (!member) throw new Error("NISA plan member is missing");
    if (calculateNisaPlan(plan, scenario, member).status === "out-of-range")
      throw new Error("NISA plan exceeds the supported range");
  }
}

function assertExpenseDestination(state: AppState, item: ExpenseItem): void {
  checkExpenseAmount(item);
  assertPositiveSafeInteger(item.cycleValue, "expense cycleValue");
  assertPositiveSafeInteger(
    item.occurrencesPerCycle,
    "expense occurrencesPerCycle",
  );
  if (item.amountYen !== null) monthlyExpenseRational(item);
  const category = state.budget.categories.find(
    (c) => c.id === item.categoryId,
  );
  if (!category || !category.active)
    throw new Error("expense requires an active category");
  if (
    item.scope === "partner" &&
    !state.members.some((m) => m.role === "partner" && m.active)
  )
    throw new Error("partner expense requires an active partner");
}

// Older v10 saves keep their exact shape until a scenario is explicitly saved.
export function savingsFor(state: AppState): [SavingsScenario] {
  return (
    state.savingsScenarios ??
    initialSavings(
      requirePresent(
        state.members.find((m) => m.role === "self"),
        "owner is missing",
      ).id,
    )
  );
}

export function createInitialState(): AppState {
  return {
    schemaVersion: 10,
    monthEnds: [],

    activeRoute: "overview",
    members: [
      { id: "member-self", role: "self", displayName: "本人", active: true },
      {
        id: "member-partner",
        role: "partner",
        displayName: "相手",
        active: false,
      },
    ],
    payrollPlans: [],
    takeHomePlans: [],
    takeHomeCompensationBindings: [],
    incomeTargets: [
      { id: "budget-income-self", memberId: "member-self", manualYen: 0 },
      { id: "budget-income-partner", memberId: "member-partner", manualYen: 0 },
    ],
    budgetIncomePolicies: [
      { targetId: "budget-income-self", mode: "auto-take-home" },
      { targetId: "budget-income-partner", mode: "auto-take-home" },
    ],
    links: [],
    budget: {
      mode: "detailed",
      burdenRatioBps: 10000,
      burdenRatioAdopted: false,
      simpleMonthlyExpenseYen: 0,
      simpleMonthlyExpenseEdited: false,
      categories: [],
      items: [],
    },
    contributionSources: [],
    nisaPlans: [],
    investmentScenarios: [],
    idecoPlans: [],
    backup: defaultBackupMetadata(),
    lifePlan: defaultLifePlanState(),
  };
}

export function defaultLifePlanState(): LifePlanState {
  return {
    baseReferenceDate: null,
    projectionStartYear: null,
    startingLiquidAssetsYen: 0,
    projectionYears: 30,
    events: [],
  };
}

export function defaultBackupMetadata(): BackupMetadata {
  return {
    lastSuccessfulSaveAt: null,
    lastExportedAt: null,
    reminderIntervalDays: 30,
    reminderDismissedUntil: null,
  };
}
