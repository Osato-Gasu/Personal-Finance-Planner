import type { AppState, ExpenseItem } from "./state";

export const representativeNames = {
  communications: "通信費",
  supplies: "日用品",
} as const;

export type RepresentativeSlot = keyof typeof representativeNames;
export interface RepresentativeOrigin {
  categoryId: string;
  slot: RepresentativeSlot;
}

export interface BudgetUi {
  budgetOrder?: string[];
  [key: `budgetOrigin-${string}`]: RepresentativeOrigin | undefined;
}

export function isBudgetOriginKey(
  key: string,
): key is `budgetOrigin-${string}` {
  return /^budgetOrigin-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    key,
  );
}

export function parseBudgetUi(value: unknown): BudgetUi | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return;
  const ui: BudgetUi = {};
  for (const [key, entry] of Object.entries(value) as [string, unknown][]) {
    if (
      key === "budgetOrder" &&
      Array.isArray(entry) &&
      entry.every((id) => typeof id === "string")
    ) {
      ui.budgetOrder = [...entry];
    }
    if (
      isBudgetOriginKey(key) &&
      typeof entry === "object" &&
      entry !== null &&
      "categoryId" in entry &&
      typeof entry.categoryId === "string" &&
      entry.categoryId &&
      "slot" in entry &&
      (entry.slot === "communications" || entry.slot === "supplies")
    ) {
      ui[key] = { categoryId: entry.categoryId, slot: entry.slot };
    }
  }
  return Object.keys(ui).length ? ui : undefined;
}

export function orderedBudgetItems(state: Readonly<AppState>): ExpenseItem[] {
  const order = new Map(
    state.budget.categories.map((category) => [
      category.id,
      category.sortOrder,
    ]),
  );
  const slots = initialBudgetSlots(state);
  if (slots && budgetRepresentativeOrigins(state).length) {
    for (const [id, rank] of slots) order.set(id, rank);
  }
  const items = state.budget.items
    .filter((item) => !item.archived)
    .sort(
      (a, b) =>
        (order.get(a.categoryId) ?? 0) - (order.get(b.categoryId) ?? 0) ||
        a.purpose.localeCompare(b.purpose, "ja"),
    );
  const remaining = new Map(items.map((item) => [item.id, item]));
  const sorted: ExpenseItem[] = [];
  for (const id of state.ui?.budgetOrder ?? []) {
    const item = remaining.get(id);
    if (!item) continue;
    sorted.push(item);
    remaining.delete(id);
  }
  return [...sorted, ...remaining.values()];
}

export function budgetRepresentativeOrigins(state: Readonly<AppState>) {
  const origins: RepresentativeOrigin[] = [];
  const byCategory = new Map<string, ExpenseItem[]>();
  for (const item of state.budget.items) {
    if (item.archived) continue;
    const existing = byCategory.get(item.categoryId);
    if (existing) existing.push(item);
    else byCategory.set(item.categoryId, [item]);
  }
  for (const category of state.budget.categories) {
    const items = byCategory.get(category.id);
    if (items?.length !== 1) continue;
    const origin = state.ui?.[`budgetOrigin-${items[0]?.id ?? ""}`];
    if (origin?.categoryId === category.id) origins.push(origin);
  }
  return origins;
}

// Original preview IDs are stable. The additional slots only match a saved
// category when its provenance matches the one live expense in that category.
export const initialBudgetCategoryIds = [
  "initial-category-0",
  "initial-category-1",
  "initial-category-2",
  "initial-category-3",
] as const;

export function representativeRank(slot: RepresentativeSlot): number {
  return initialBudgetCategoryIds.length + (slot === "communications" ? 0 : 1);
}

export function initialBudgetSlots(state: Readonly<AppState>) {
  const ranks = new Map<string, number>(
    initialBudgetCategoryIds.map((id, index) => [id, index]),
  );
  for (const { categoryId, slot } of budgetRepresentativeOrigins(state))
    ranks.set(categoryId, representativeRank(slot));
  if (
    state.budget.categories.some(({ id }) => !ranks.has(id)) ||
    state.budget.items.some(({ archived }) => archived)
  )
    return;
  return ranks;
}
