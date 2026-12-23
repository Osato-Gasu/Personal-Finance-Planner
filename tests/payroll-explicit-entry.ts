// TASK-186: mounts the real explicit-save payroll screen (no draft callback) for
// the browser check in tools/test-payroll-bonus-web.mjs. Synthetic data only.
import { Store } from "../src/app/store";
import type { PayrollPlan } from "../src/domain/payroll";
import { createInitialState, type AppState } from "../src/domain/state";
import { createPayrollRenderer } from "../src/modules/payroll/payroll-view";

export function mount(root: HTMLElement, plan: PayrollPlan) {
  const state = createInitialState();
  const self = state.members.find(({ role }) => role === "self");
  if (!self) throw Error("self member is missing");
  state.payrollPlans = [{ ...plan, memberId: self.id }];
  const saved: AppState[] = [];
  const store = new Store(state, { save: (next) => void saved.push(next) });
  let sequence = 0;
  const render = createPayrollRenderer({
    document,
    store,
    createId: () => `t186-new-${String((sequence += 1))}`,
    getReferenceDate: () => `${String(plan.targetYear)}-12-23`,
    requestRender: () => undefined,
  });
  render(root);
  return saved;
}
