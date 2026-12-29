import { createSocialInsuranceRepairForm } from "../modules/take-home/social-insurance-repair";
import { needsSocialInsuranceRepair } from "../domain/take-home-plan";
import "./numeric-fields.css";
import { connectNumericSteps } from "./numeric-step-view";
import {
  HashRouter,
  createBrowserHashEnvironment,
  hashForRoute,
  routeIds,
} from "./router";
import { Store } from "./store";
import { createInitialState, type RouteId } from "../domain/state";
import { StorageRepository } from "../data/storage-repository";
import {
  MonthEndStorage,
  legacyChangeMessage,
} from "../data/month-end-storage";
import { createMonthEndRenderer } from "../modules/month-end/month-end-view";
import { fileLocation } from "../data/file-storage";
import { PortablePersistence, readPortable } from "../data/portable-storage";
import { showPortableSetup, showRecoveryVerification } from "./portable-setup";
import {
  createBudgetRenderer,
  type EntityIdFactory,
} from "../modules/budget/budget-view";
import { createTakeHomeRenderer } from "../modules/take-home/take-home-view";
import type { CurrentTakeHomeOptions } from "../domain/take-home-current-context";
import { createPayrollRenderer } from "../modules/payroll/payroll-view";
import { createInvestmentsRenderer } from "../modules/investments/investments-view";
import { createOverviewRenderer } from "../modules/overview/overview-view";
import { renderRepaymentView } from "../modules/overview/repayment-view";
import { createLifePlanRenderer } from "../modules/life-plan/life-plan-view";
import {
  createSettingsRenderer,
  type BackupDownload,
} from "../modules/settings/settings-view";

const routeLabels: Record<RouteId, string> = {
  overview: "総合サマリ",
  payroll: "給与計算",
  "take-home": "手取り計算",
  budget: "家計簿",
  investments: "NISA + iDeCo",
  settings: "設定",
};

function element<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function defaultIdFactory(browserWindow: Window): EntityIdFactory {
  return () => browserWindow.crypto.randomUUID();
}

function localIsoDate(): string {
  const now = new Date();
  return `${String(now.getFullYear()).padStart(4, "0")}-${String(
    now.getMonth() + 1,
  ).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function browserDownload(
  _browserWindow: Window,
  document: Document,
): BackupDownload {
  return (contents, filename) => {
    const url = URL.createObjectURL(
      new Blob([contents], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };
}

interface AppOptions {
  createId?: EntityIdFactory;
  getReferenceDate?: () => string;
  getNow?: () => string;
  downloadBackup?: BackupDownload;
}

export function startApp(
  browserWindow: Window,
  document: Document,
  options: AppOptions = {},
): () => void {
  const root = document.querySelector<HTMLElement>("#app");
  if (!root) throw new Error("app root is missing");
  let stop = (): void => undefined;
  let disposed = false;
  let file: PortablePersistence | undefined;
  const href = browserWindow.location.href;
  const download =
    options.downloadBackup ?? browserDownload(browserWindow, document);
  const fatal = (): void => {
    const shell = element(document, "div");
    shell.className = "app-shell fatal-error";
    const alert = element(
      document,
      "p",
      "新版の保存を確認できないため通常編集を停止しました。再読込しても解消しない場合は、検証済みの完全アーカイブから別の確認済み領域へ復旧してください。",
    );
    alert.setAttribute("role", "alert");
    shell.append(element(document, "h1", "暮らしと資産プランナー"), alert);
    root.replaceChildren(shell);
  };
  const mountReady = (
    persistence: MonthEndStorage | PortablePersistence,
  ): void => {
    if (disposed) return;
    try {
      const repository = new StorageRepository(persistence);
      const initialState = repository.load() ?? createInitialState();
      stop = mountApplication(
        browserWindow,
        document,
        root,
        options,
        repository,
        initialState,
        persistence,
        !!browserWindow.navigator.locks,
      );
    } catch {
      fatal();
    }
  };
  const boot =
    browserWindow.location.protocol === "file:"
      ? browserWindow.crypto.randomUUID()
      : "";
  let recoveryDb: IDBDatabase | undefined;
  const launch = async (): Promise<void> => {
    const locks = (browserWindow.navigator as Partial<Navigator>).locks;
    if (!/^Win/i.test(browserWindow.navigator.platform) || !locks)
      throw new Error("unsupported portable runtime");
    const result = await readPortable(browserWindow.indexedDB);
    if (disposed) {
      result?.db.close();
      return;
    }
    if (!result) {
      stop = showPortableSetup(
        browserWindow,
        document,
        root,
        boot,
        download,
        () => {
          void launch().catch(fatal);
        },
      );
      return;
    }
    if (result.root.recovery) {
      recoveryDb = result.db;
      await showRecoveryVerification(
        browserWindow,
        document,
        root,
        result.db,
        result.root,
        boot,
        () => {
          void launch().catch(fatal);
        },
      );
      return;
    }
    const portable = new PortablePersistence(
      result.db,
      browserWindow.localStorage,
      href,
      locks,
      result.root,
    );
    file = portable;
    const offers = portable.legacyChange() ? [] : portable.offers();
    if (offers.length > 0) {
      const shell = element(document, "div");
      shell.className = "app-shell";
      const main = element(document, "main");
      main.append(
        element(document, "h1", "暮らしと資産プランナー"),
        element(document, "h2", "旧データの引き継ぎ"),
        element(
          document,
          "p",
          "旧データの元の場所は確認できません。ほかのタブで旧版を編集中の場合は閉じてから、引き継ぎ先を確認してください。",
        ),
        element(document, "p", fileLocation(href).href),
      );
      const confirm = element(document, "button", "この場所に引き継ぐ");
      const source = element(document, "select");
      if (offers.length > 1) {
        const label = element(document, "label", "引き継ぐ旧保存");
        for (const [index, item] of offers.entries()) {
          const option = element(
            document,
            "option",
            `旧保存 ${item.key.split(":").at(-1) ?? ""}`,
          );
          option.value = String(index);
          source.append(option);
        }
        label.append(source);
        main.append(label);
      }
      const cancel = element(document, "button", "引き継ぎをキャンセル");
      const skip = element(document, "button", "旧データを使わずに始める");
      const status = element(document, "p");
      const repairPanel = element(document, "section");
      let repair:
        ReturnType<typeof createSocialInsuranceRepairForm> | undefined;
      const showRepair = (): void => {
        repair = undefined;
        repairPanel.replaceChildren();
        confirm.disabled = false;
        skip.disabled = false;
        const offer = offers[Number(source.value)];
        if (!offer) return;
        try {
          const saved = portable.inspectLegacyHandoffForRepair(offer);
          if (!saved.takeHomePlans.some(needsSocialInsuranceRepair)) return;
          repair = createSocialInsuranceRepairForm(
            document,
            saved.takeHomePlans,
            (id) =>
              saved.members.find((member) => member.id === id)?.displayName ??
              id,
          );
          repair.form.addEventListener("submit", (event) => {
            event.preventDefault();
            confirm.click();
          });
          repairPanel.append(
            element(
              document,
              "p",
              "旧保存は変更していません。組合せを修復してからこの場所に引き継げます。",
            ),
            repair.form,
          );
          skip.disabled = true;
        } catch {
          // Other errors are handled by the existing strict handoff path.
        }
      };
      source.addEventListener("change", showRepair);
      showRepair();
      const report = (message: string, failure = false): void => {
        status.setAttribute("role", failure ? "alert" : "status");
        status.textContent = message;
      };
      confirm.addEventListener("click", () => {
        const offer = offers[Number(source.value)];
        if (!offer) return;
        if (repair && !repair.form.reportValidity()) return;
        const repairs = repair?.read();
        confirm.disabled =
          cancel.disabled =
          skip.disabled =
          source.disabled =
            true;
        report("退避JSONを検証して引き継いでいます。");
        void portable.inherit(offer, repairs).then(
          () => mountReady(portable),
          (error: unknown) => {
            report(
              error instanceof Error
                ? error.message
                : "引き継げませんでした。再読込またはJSONの明示復元を使用してください。",
              true,
            );
          },
        );
      });
      cancel.addEventListener("click", () =>
        report("引き継ぎをキャンセルしました。データは変更していません。"),
      );
      skip.addEventListener("click", () => mountReady(portable));
      main.append(repairPanel, confirm, cancel, skip, status);
      shell.append(main);
      root.replaceChildren(shell);
      return;
    }
    mountReady(portable);
  };
  if (browserWindow.location.protocol === "file:") void launch().catch(fatal);
  else {
    try {
      const storage = browserWindow.localStorage;
      mountReady(
        new MonthEndStorage(storage, storage, browserWindow.navigator.locks),
      );
    } catch {
      fatal();
    }
  }
  return () => {
    disposed = true;
    stop();
    file?.close();
    recoveryDb?.close();
  };
}

function mountApplication(
  browserWindow: Window,
  document: Document,
  root: HTMLElement,
  options: AppOptions,
  repository: StorageRepository,
  initialState: ReturnType<typeof createInitialState>,
  persistence: MonthEndStorage | PortablePersistence,
  monthEndWritable: boolean,
): () => void {
  const getNow = options.getNow ?? (() => new Date().toISOString());
  const getReferenceDate = options.getReferenceDate ?? localIsoDate;
  const takeHomeOptions: CurrentTakeHomeOptions = {};
  const store = new Store(
    initialState,
    repository,
    getNow,
    persistence.write,
    persistence instanceof PortablePersistence,
    true,
    getReferenceDate,
    undefined,
    takeHomeOptions,
  );
  const download =
    options.downloadBackup ?? browserDownload(browserWindow, document);
  const legacyWarning = element(document, "section");
  legacyWarning.className = "legacy-change-warning";
  legacyWarning.hidden = true;
  let fileNormallyEditable = false;
  const protocol = browserWindow.location.protocol;
  const numericSteps = connectNumericSteps(browserWindow, document, root, () =>
    protocol === "file:"
      ? fileNormallyEditable
      : protocol === "http:" || protocol === "https:",
  );
  const renderLegacyWarning = (): void => {
    const change = persistence.legacyChange();
    fileNormallyEditable =
      persistence instanceof PortablePersistence && change === null;
    numericSteps.refresh();
    legacyWarning.replaceChildren();
    legacyWarning.hidden = !change;
    if (!change) return;
    const heading = element(document, "h2", legacyChangeMessage);
    heading.setAttribute("aria-live", "assertive");
    legacyWarning.append(
      heading,
      element(
        document,
        "p",
        "新版の書き込みを停止しました。旧版と新版の保存は変更していません。旧版のタブを閉じてから、以下の手順で確認してください。",
      ),
    );
    legacyWarning.append(
      element(
        document,
        "p",
        "新版と変更された旧版の JSON を別々に保存し、端末内で内容を確認してください。旧版 JSON を新版に復元すると月末実績を失うため、ここでは復元しません。必要な変更は再開後に新版へ手入力してください。",
      ),
    );
    const backup = element(document, "button", "新版を別ファイルに退避");
    const backupReport = element(document, "p");
    backupReport.setAttribute("role", "status");
    backup.addEventListener("click", () => {
      backup.disabled = true;
      backupReport.textContent = "";
      void persistence
        .readCurrentBackup()
        .then((bytes) => download(bytes, "newer-backup.json"))
        .catch((error: unknown) => {
          backupReport.textContent =
            error instanceof Error
              ? error.message
              : "新版を退避できませんでした。";
        })
        .finally(() => {
          backup.disabled = false;
        });
    });
    const records = element(document, "ul");
    for (const [i, record] of change.records.entries()) {
      const row = element(document, "li", record.label);
      for (const [label, bytes, suffix] of [
        ["旧版の照合時点を退避", record.before, "before"],
        ["旧版の変更後を退避", record.after, "after"],
      ] as const) {
        if (bytes === null) continue;
        const button = element(document, "button", label);
        button.addEventListener("click", () => {
          void download(bytes, `older-${String(i + 1)}-${suffix}.json`);
        });
        row.append(button);
      }
      if (record.after === null) row.append("（変更後の保存なし）");
      records.append(row);
    }
    if (!change.records.length)
      records.append(
        element(
          document,
          "li",
          "比較元の記録がないため、旧保存なしを確認してください。",
        ),
      );
    const confirmed = element(document, "input");
    confirmed.type = "checkbox";
    const label = element(
      document,
      "label",
      "旧版を閉じ、退避と差分確認を済ませました",
    );
    label.prepend(confirmed);
    const resume = element(document, "button", "新版の履歴を保持して再開");
    resume.disabled = true;
    confirmed.addEventListener("change", () => {
      resume.disabled = !confirmed.checked;
    });
    const report = element(document, "p");
    report.setAttribute("role", "status");
    resume.addEventListener("click", () => {
      if (!confirmed.checked) return;
      resume.disabled = true;
      confirmed.disabled = true;
      void persistence.acknowledgeLegacy(change).then(
        () => browserWindow.location.reload(),
        (error: unknown) => {
          report.textContent =
            error instanceof Error
              ? error.message
              : "再開できません。再読込してください。";
        },
      );
    });
    if (persistence.revision() !== null)
      legacyWarning.append(backup, backupReport);
    legacyWarning.append(records, label, resume, report);
  };
  persistence.onLegacyChange = renderLegacyWarning;
  const monthEndRenderer = createMonthEndRenderer({
    document,
    store,
    now: getNow,
    createId: options.createId ?? defaultIdFactory(browserWindow),
    writable: monthEndWritable,
  });
  const router = new HashRouter(createBrowserHashEnvironment(browserWindow));
  const wideLayout = browserWindow.matchMedia("screen and (min-width: 74rem)");
  const syncPanelOrder = (): void => {
    for (const layout of root.querySelectorAll(
      ".take-home-layout, .overview-start, .life-plan-comparison",
    )) {
      const [first, second] = layout.children;
      if (
        !first ||
        !second ||
        first.hasAttribute("data-wide-first") === wideLayout.matches
      ) {
        continue;
      }
      // Move the other panel when focus is inside the panel about to become first.
      if (second.contains(document.activeElement)) layout.append(first);
      else layout.prepend(second);
    }
  };
  let currentRoute = initialState.activeRoute;
  let openRepayment = (): void => undefined;
  let render: (route: RouteId) => void = () => undefined;
  const budgetRenderer = createBudgetRenderer({
    takeHomeOptions,
    browserWindow,
    document,
    store,
    createId: options.createId ?? defaultIdFactory(browserWindow),
    requestRender: () => render(currentRoute),
    getReferenceDate,
  });
  const numericStatus = element(document, "span");
  numericStatus.className = "numeric-sr-only";
  numericStatus.setAttribute("role", "status");
  const takeHomeRenderer = createTakeHomeRenderer({
    calculationOptions: takeHomeOptions,
    announceNumeric: (message) => {
      numericStatus.textContent = message;
    },
    browserWindow,
    document,
    store,
    createId: options.createId ?? defaultIdFactory(browserWindow),
    requestRender: () => render(currentRoute),
    getReferenceDate,
    requiresLegacyTakeHomeRepair: () =>
      repository.requiresLegacyTakeHomeRepair(),
  });
  const payrollRenderer = createPayrollRenderer({
    document,
    store,
    createId: options.createId ?? defaultIdFactory(browserWindow),
    requestRender: () => render(currentRoute),
    getReferenceDate,
  });
  const investmentsRenderer = createInvestmentsRenderer({
    announceNumeric: (message) => {
      numericStatus.textContent = message;
    },
    browserWindow,
    document,
    store,
    createId: options.createId ?? defaultIdFactory(browserWindow),
    requestRender: () => render(currentRoute),
    getReferenceDate,
  });
  const overviewRenderer = createOverviewRenderer({
    takeHomeOptions,
    document,
    store,
    getReferenceDate,
    openRepayment: () => openRepayment(),
  });
  const lifePlanRenderer = createLifePlanRenderer({
    document,
    store,
    createId: options.createId ?? defaultIdFactory(browserWindow),
    getSuggestedReferenceDate: getReferenceDate,
    requestRender: () => render(currentRoute),
  });
  const settingsRenderer = createSettingsRenderer({
    document,
    store,
    repository,
    handoffBackup:
      persistence instanceof PortablePersistence
        ? (persistence.backup() ?? undefined)
        : undefined,
    download,
    now: getNow,
    getReferenceDate,
    requestRender: () => render(currentRoute),
  });

  render = (route: RouteId): void => {
    const numericFocus =
      currentRoute === route
        ? document.activeElement?.getAttribute("data-numeric-focus")
        : null;
    const focusedNavigation = root.querySelector("nav a:focus");
    const restoreNavigation =
      focusedNavigation?.getAttribute("href") === hashForRoute(route);
    let activeLink: HTMLAnchorElement | undefined;
    const openTakeHomePlanIds = new Set<string>();
    if (currentRoute === "take-home" && route === "take-home") {
      for (const details of root.querySelectorAll<HTMLElement>(
        "details[open][data-take-home-advanced-plan-id]",
      )) {
        const planId = details.dataset.takeHomeAdvancedPlanId;
        if (planId !== undefined) openTakeHomePlanIds.add(planId);
      }
    }
    const isEnteringInvestments =
      currentRoute !== "investments" && route === "investments";
    currentRoute = route;
    numericStatus.textContent = "";
    root.replaceChildren();
    const shell = element(document, "div");
    shell.className = "app-shell planner-workspace";
    shell.append(element(document, "h1", "暮らしと資産プランナー"));
    renderLegacyWarning();
    shell.append(legacyWarning);
    const navigation = element(document, "nav");
    navigation.setAttribute("aria-label", "主要画面");
    const list = element(document, "ul");
    for (const routeId of routeIds) {
      const item = element(document, "li");
      const link = element(document, "a", routeLabels[routeId]);
      link.href = hashForRoute(routeId);
      if (routeId === route) {
        link.setAttribute("aria-current", "page");
        activeLink = link;
      }
      item.append(link);
      list.append(item);
    }
    navigation.append(list);
    shell.append(navigation);
    const main = element(document, "main");
    main.append(element(document, "h2", routeLabels[route]));
    if (route === "overview") {
      openRepayment = () => {
        main.replaceChildren(element(document, "h2", "返済計画"));
        renderRepaymentView(main, store.getState(), () => {
          render("overview");
          root
            .querySelector<HTMLAnchorElement>("[data-repayment-entry]")
            ?.focus();
        });
      };
      const lifePlan = element(document, "section");
      lifePlan.className = "dashboard-card embedded-life-plan";
      lifePlan.append(element(document, "h3", "将来資産シミュレーション"));
      lifePlanRenderer(lifePlan);
      overviewRenderer(main, lifePlan);
      const monthEnd = element(document, "section");
      monthEnd.append(element(document, "h3", "月末実績"));
      monthEndRenderer(monthEnd);
      main.append(monthEnd);
    } else if (route === "payroll") {
      payrollRenderer(main);
    } else if (route === "budget") {
      budgetRenderer(main);
    } else if (route === "take-home") {
      takeHomeRenderer(main, openTakeHomePlanIds);
    } else if (route === "investments") {
      investmentsRenderer(main, {
        resetTransientState: isEnteringInvestments,
      });
    } else {
      settingsRenderer(main);
      if (persistence instanceof PortablePersistence) {
        const recovery = element(document, "section");
        const button = element(
          document,
          "button",
          "完全復旧用アーカイブを保存",
        );
        const status = element(document, "p");
        status.setAttribute("role", "status");
        button.addEventListener("click", () => {
          button.disabled = true;
          void persistence
            .archive(browserWindow.crypto)
            .then((bytes) => download(bytes, "portable-recovery.json"))
            .then(() => {
              status.textContent =
                "確定した世代の完全アーカイブを保存しました。";
            })
            .catch(() => {
              status.textContent = "完全アーカイブを保存できませんでした。";
            })
            .finally(() => {
              button.disabled = false;
            });
        });
        recovery.append(
          element(document, "h3", "単一HTMLの完全復旧"),
          element(
            document,
            "p",
            "別の確認済み領域に復旧します。旧版への上書きでは復旧できません。保存領域の消失をあらかじめ検出できるとは限りません。",
          ),
          button,
          status,
        );
        main.append(recovery);
      }
    }
    shell.append(main);
    root.append(shell, numericStatus);
    syncPanelOrder();
    if (numericFocus) {
      const match = Array.from(
        root.querySelectorAll<HTMLElement>("[data-numeric-focus]"),
      ).find((control) => control.dataset.numericFocus === numericFocus);
      match?.focus({ preventScroll: true });
    }
    if (restoreNavigation) activeLink?.focus({ preventScroll: true });
  };

  const unsubscribe = store.subscribe((state) => render(state.activeRoute));
  const navigate = async (): Promise<void> => {
    try {
      const route = router.current();
      if (store.getState().activeRoute === route) {
        render(route);
        return;
      }
      let renderUnchanged: RouteId | undefined;
      await store.write(() => {
        // The hash may have changed while another tab held the write lock.
        const latest = router.current();
        if (store.getState().activeRoute !== latest) {
          store.dispatch({ type: "navigate", route: latest });
        } else {
          renderUnchanged = latest;
        }
      }, true);
      if (renderUnchanged) render(renderUnchanged);
    } catch (error) {
      render(router.current());
      const alert = element(
        document,
        "p",
        `画面遷移を保存できません。${
          error instanceof Error ? ` ${error.message}` : ""
        }`,
      );
      alert.setAttribute("role", "alert");
      root.prepend(alert);
    }
  };
  const stopRouter = router.start(() => {
    void navigate();
  });
  wideLayout.addEventListener("change", syncPanelOrder);
  return () => {
    wideLayout.removeEventListener("change", syncPanelOrder);
    unsubscribe();
    stopRouter();
    numericSteps.close();
  };
}
