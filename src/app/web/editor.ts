import { Store } from "../store";
import type { CurrentTakeHomeOptions } from "../../domain/take-home-current-context";
import type { AppState } from "../../domain/state";
import type { PayrollPlan } from "../../domain/payroll";
import { createBudgetRenderer } from "../../modules/budget/budget-view";
import { createBudgetSyncLayout } from "../../modules/budget/budget-sync-layout";
import { createPayrollRenderer } from "../../modules/payroll/payroll-view";
import {
  createTakeHomeRenderer,
  type PayrollSyncSource,
  type TakeHomeDisplayMemory,
} from "../../modules/take-home/take-home-view";
import { createTakeHomeSyncLayout } from "../../modules/take-home/take-home-sync-layout";
import "../numeric-fields.css";
import "./budget.css";
import { refreshApprovedBudget } from "../../domain/cashflow-sources";

export const pages = [
  ["#/payroll", "給与計算"],
  ["#/take-home", "手取り計算"],
  ["#/budget", "家計簿"],
] as const;

export function openTakeHomeDetails(root: ParentNode) {
  return new Set(
    Array.from(
      root.querySelectorAll<HTMLElement>(
        "details[open][data-take-home-advanced-plan-id]",
      ),
      (detail) => detail.dataset.takeHomeAdvancedPlanId ?? "",
    ),
  );
}

// Never pass this display projection to a writer. Reducers operate on the
// complete record set so a hidden row survives an unrelated edit.
export function visibleEditorState(state: Readonly<AppState>) {
  if (
    !state.budget.items.some((item) => item.archived) &&
    !state.payrollPlans.some((plan) => plan.archived)
  )
    return state;
  return {
    ...state,
    budget: {
      ...state.budget,
      items: state.budget.items.filter((item) => !item.archived),
    },
    payrollPlans: state.payrollPlans.filter((plan) => !plan.archived),
  };
}

export function editor(
  root: HTMLElement,
  state: AppState,
  route: string,
  active: () => boolean,
  commit: (body: string) => Promise<void>,
  initialTakeHomeDetails?: ReadonlySet<string>,
  onPayrollDraft?: (plan: PayrollPlan) => PayrollPlan | null,
  payrollSync?: PayrollSyncSource,
  takeHomeDisplayMemory?: TakeHomeDisplayMemory,
  takeHomeOptions?: CurrentTakeHomeOptions,
  onTakeHomeCalculationChange?: () => void,
  onBudgetDraft?: (state: Readonly<AppState>) => void,
  mountBudgetSchedule?: (host: HTMLElement) => void,
) {
  const now = () => new Date().toISOString();
  const getReferenceDate = () =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(
      new Date(),
    );
  let staged: string | undefined;
  const pendingBody = () => staged;
  const store = new Store(
    state,
    {
      save(next) {
        staged = JSON.stringify(
          route === "#/budget"
            ? refreshApprovedBudget(state, next, getReferenceDate(), () =>
                crypto.randomUUID(),
              )
            : next,
        );
      },
    },
    now,
    async (write) => {
      if (!active()) throw Error("再読込してください。");
      staged = undefined;
      const result = write();
      const body = pendingBody();
      if (body) await commit(body);
      return result;
    },
    true,
    true,
    getReferenceDate,
    visibleEditorState,
    takeHomeOptions,
  );
  const host = document.createElement("div");
  host.className = "sync-editor";
  const numericStatus = document.createElement("span");
  numericStatus.className = "numeric-sr-only";
  numericStatus.setAttribute("role", "status");
  root.append(host, numericStatus);
  function requestRender() {
    if (!active()) return;
    const open = openTakeHomeDetails(host);
    host.replaceChildren();
    render(host, open);
    if (route === "#/take-home") onTakeHomeCalculationChange?.();
  }
  const common = {
    document,
    store,
    createId: () => crypto.randomUUID(),
    getReferenceDate,
    requestRender,
  };
  const render =
    route === "#/budget"
      ? createBudgetRenderer({
          ...common,
          browserWindow: window,
          saveHint: "",
          ...(onBudgetDraft ? { onBudgetDraft } : {}),
          ...(takeHomeOptions ? { takeHomeOptions } : {}),
          layout: createBudgetSyncLayout(document, mountBudgetSchedule),
        })
      : route === "#/payroll"
        ? createPayrollRenderer({
            ...common,
            onPayrollDraft,
            hideSaveButton: Boolean(onPayrollDraft),
            carCommuteHelp: true,
          })
        : createTakeHomeRenderer({
            ...common,
            browserWindow: window,
            ...(payrollSync ? { payrollSync } : {}),
            layout: createTakeHomeSyncLayout(document),
            ...(takeHomeOptions ? { calculationOptions: takeHomeOptions } : {}),
            ...(takeHomeDisplayMemory
              ? { displayMemory: takeHomeDisplayMemory }
              : {}),
            announceNumeric: (message) => {
              numericStatus.textContent = message;
            },
          });
  render(host, initialTakeHomeDetails);
}
