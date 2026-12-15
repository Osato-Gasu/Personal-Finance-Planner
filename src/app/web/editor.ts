import { Store } from "../store";
import type { AppState } from "../../domain/state";
import { createBudgetRenderer } from "../../modules/budget/budget-view";
import { createPayrollRenderer } from "../../modules/payroll/payroll-view";
import { createMonthEndRenderer } from "../../modules/month-end/month-end-view";

export const pages = [
  ["#/budget", "家計簿"],
  ["#/payroll", "給与計算"],
  ["#/month-end", "月末確定"],
] as const;
export function editor(
  root: HTMLElement,
  state: AppState,
  route: string,
  active: () => boolean,
  commit: (body: string) => Promise<void>,
  initialMonth?: string,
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
        staged = JSON.stringify(next);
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
  );
  const host = document.createElement("div");
  host.className = "sync-editor";
  root.append(host);
  function requestRender() {
    if (!active()) return;
    host.replaceChildren();
    render(host);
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
          saveHint: "保存時は本人専用の同期先で確定を確認します。",
        })
      : route === "#/payroll"
        ? createPayrollRenderer(common)
        : createMonthEndRenderer({
            ...common,
            now,
            writable: true,
            initialMonth,
          });
  requestRender();
}
