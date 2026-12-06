import "./numeric-fields.css";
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
import { FileStorage, fileLocation, fileWriteGate } from "../data/file-storage";
import {
  createBudgetRenderer,
  type EntityIdFactory,
} from "../modules/budget/budget-view";
import { createTakeHomeRenderer } from "../modules/take-home/take-home-view";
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
  const mount = (skipLegacy = false): void => {
    try {
      const storage = browserWindow.localStorage;
      const href = browserWindow.location.href;
      const file =
        browserWindow.location.protocol === "file:"
          ? new FileStorage(storage, href)
          : null;
      const gate = file
        ? fileWriteGate(browserWindow.navigator.locks)
        : undefined;
      const persistence = new MonthEndStorage(
        storage,
        file ?? storage,
        browserWindow.navigator.locks,
        file?.key,
      );
      const offers =
        skipLegacy || persistence.revision() !== null
          ? []
          : (file?.legacyOffers() ?? []);
      if (file && gate && offers.length > 0) {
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
        const report = (message: string, failure = false): void => {
          status.setAttribute("role", failure ? "alert" : "status");
          status.textContent = message;
        };
        confirm.addEventListener("click", () => {
          const offer = offers[Number(source.value)];
          if (!offer) return;
          confirm.disabled =
            cancel.disabled =
            skip.disabled =
            source.disabled =
              true;
          report("退避JSONを検証して引き継いでいます。");
          void gate(() => {
            if (storage.getItem(persistence.key) !== null)
              throw new Error("別のタブで保存済みです。再読込してください。");
            file.inherit(offer, new StorageRepository(file));
          }).then(
            () => mount(),
            (error: unknown) => {
              report(
                `引き継げませんでした。既存データは変更していません。${error instanceof Error ? ` ${error.message}` : ""}`,
                true,
              );
              confirm.disabled =
                cancel.disabled =
                skip.disabled =
                source.disabled =
                  false;
            },
          );
        });
        cancel.addEventListener("click", () =>
          report("引き継ぎをキャンセルしました。データは変更していません。"),
        );
        skip.addEventListener("click", () => mount(true));
        main.append(confirm, cancel, skip, status);
        shell.append(main);
        root.replaceChildren(shell);
        return;
      }
      const monthEndWritable = !!browserWindow.navigator.locks;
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
        file,
        monthEndWritable,
      );
    } catch (error) {
      const shell = element(document, "div");
      shell.className = "app-shell fatal-error";
      shell.append(element(document, "h1", "暮らしと資産プランナー"));
      const alert = element(
        document,
        "p",
        `保存データを読み込めません。既存データは変更していません。${
          error instanceof Error ? ` ${error.message}` : ""
        }`,
      );
      alert.setAttribute("role", "alert");
      shell.append(alert);
      root.replaceChildren(shell);
    }
  };
  mount();
  return () => stop();
}

function mountApplication(
  browserWindow: Window,
  document: Document,
  root: HTMLElement,
  options: AppOptions,
  repository: StorageRepository,
  initialState: ReturnType<typeof createInitialState>,
  persistence: MonthEndStorage,
  file: FileStorage | null,
  monthEndWritable: boolean,
): () => void {
  const getNow = options.getNow ?? (() => new Date().toISOString());
  const store = new Store(initialState, repository, getNow, persistence.write);
  const download =
    options.downloadBackup ?? browserDownload(browserWindow, document);
  const legacyWarning = element(document, "section");
  legacyWarning.className = "legacy-change-warning";
  legacyWarning.hidden = true;
  const renderLegacyWarning = (): void => {
    const change = persistence.legacyChange();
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
    if (persistence.revision() === null) {
      legacyWarning.append(
        element(
          document,
          "p",
          "新版にはまだ保存がありません。旧版で最後の保存を確認し、新版を再読込してから入力し直してください。",
        ),
      );
      return;
    }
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
    legacyWarning.append(backup, backupReport, records, label, resume, report);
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
  const getReferenceDate = options.getReferenceDate ?? localIsoDate;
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
    handoffBackup: file?.backup() ?? undefined,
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
      investmentsRenderer(main);
    } else settingsRenderer(main);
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
      await store.write(() => {
        // The hash may have changed while another tab held the write lock.
        const latest = router.current();
        if (store.getState().activeRoute !== latest) {
          store.dispatch({ type: "navigate", route: latest });
        } else {
          render(latest);
        }
      }, true);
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
  };
}
