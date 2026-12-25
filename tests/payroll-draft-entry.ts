// TASK-185: mounts the real sync payroll screen with a recording draft callback
// for the browser check in tools/test-payroll-noop-web.mjs. Synthetic data only.
import "../src/app/numeric-fields.css";
import { Store } from "../src/app/store";
import type { PayrollPlan } from "../src/domain/payroll";
import { createInitialState } from "../src/domain/state";
import { createPayrollRenderer } from "../src/modules/payroll/payroll-view";

export function mount(root: HTMLElement, plans: PayrollPlan[]) {
  const state = createInitialState();
  const self = state.members.find(({ role }) => role === "self");
  if (!self) throw Error("self member is missing");
  state.payrollPlans = plans.map((plan) => ({ ...plan, memberId: self.id }));
  const drafts: PayrollPlan[] = [];
  const store = new Store(state, { save: () => undefined });
  let sequence = 0;
  const render = createPayrollRenderer({
    document,
    store,
    createId: () => `t185-new-${String((sequence += 1))}`,
    getReferenceDate: () =>
      new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(
        new Date(),
      ),
    requestRender: () => undefined,
    onPayrollDraft: (plan) => {
      drafts.push(plan);
      return plan;
    },
    hideSaveButton: true,
  });
  render(root);
  return drafts;
}
