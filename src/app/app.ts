import {
  HashRouter,
  createBrowserHashEnvironment,
  hashForRoute,
  routeIds,
} from "./router";
import { Store } from "./store";
import { createInitialState, type RouteId } from "../domain/state";
import { StorageRepository } from "../data/storage-repository";
import { MonthEndStorage } from "../data/month-end-storage";
import { createMonthEndRenderer } from "../modules/month-end/month-end-view";
import {
  FileStorage,
  fileLocation,
  fileWriteGate,
  type WriteGate,
} from "../data/file-storage";
import {
  createBudgetRenderer,
  type EntityIdFactory,
} from "../modules/budget/budget-view";
import { createTakeHomeRenderer } from "../modules/take-home/take-home-view";
import { createPayrollRenderer } from "../modules/payroll/payroll-view";
import { createInvestmentsRenderer } from "../modules/investments/investments-view";
import { createOverviewRenderer } from "../modules/overview/overview-view";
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

function portableMonthEndVerified(): boolean {
  return false;
}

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
      // Keep month-end persistence unavailable in the portable build until
      // the designated Edge/file:// two-tab and old-writer checks pass.
      const useNewStorage = !file || portableMonthEndVerified();
      const monthEndWritable = useNewStorage && !!browserWindow.navigator.locks;
      const repository = new StorageRepository(
        file && !useNewStorage ? file : persistence,
        undefined,
        monthEndWritable,
      );
      const initialState = repository.load() ?? createInitialState();
      stop = mountApplication(
        browserWindow,
        document,
        root,
        options,
        repository,
        initialState,
        useNewStorage ? persistence.write : gate,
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
  gate: WriteGate | undefined,
  file: FileStorage | null,
  monthEndWritable: boolean,
): () => void {
  const getNow = options.getNow ?? (() => new Date().toISOString());
  const store = new Store(initialState, repository, getNow, gate);
  const monthEndRenderer = createMonthEndRenderer({
    document,
    store,
    now: getNow,
    createId: options.createId ?? defaultIdFactory(browserWindow),
    writable: monthEndWritable,
  });
  const router = new HashRouter(createBrowserHashEnvironment(browserWindow));
  const getReferenceDate = options.getReferenceDate ?? localIsoDate;
  let currentRoute = initialState.activeRoute;
  let render: (route: RouteId) => void = () => undefined;
  const budgetRenderer = createBudgetRenderer({
    browserWindow,
    document,
    store,
    createId: options.createId ?? defaultIdFactory(browserWindow),
    requestRender: () => render(currentRoute),
    getReferenceDate,
  });
  const takeHomeRenderer = createTakeHomeRenderer({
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
    download:
      options.downloadBackup ?? browserDownload(browserWindow, document),
    now: getNow,
    getReferenceDate,
    requestRender: () => render(currentRoute),
  });

  render = (route: RouteId): void => {
    currentRoute = route;
    root.replaceChildren();
    const shell = element(document, "div");
    shell.className = "app-shell";
    shell.append(element(document, "h1", "暮らしと資産プランナー"));
    const navigation = element(document, "nav");
    navigation.setAttribute("aria-label", "主要画面");
    const list = element(document, "ul");
    for (const routeId of routeIds) {
      const item = element(document, "li");
      const link = element(document, "a", routeLabels[routeId]);
      link.href = hashForRoute(routeId);
      if (routeId === route) link.setAttribute("aria-current", "page");
      item.append(link);
      list.append(item);
    }
    navigation.append(list);
    shell.append(navigation);
    const main = element(document, "main");
    main.append(element(document, "h2", routeLabels[route]));
    if (route === "overview") {
      overviewRenderer(main);
      const lifePlan = element(document, "section");
      lifePlan.className = "embedded-life-plan";
      lifePlan.append(element(document, "h3", "将来資産シミュレーション"));
      lifePlanRenderer(lifePlan);
      main.append(lifePlan);
      const monthEnd = element(document, "section");
      monthEnd.append(element(document, "h3", "月末実績"));
      monthEndRenderer(monthEnd);
      main.append(monthEnd);
    } else if (route === "payroll") {
      payrollRenderer(main);
    } else if (route === "budget") {
      budgetRenderer(main);
    } else if (route === "take-home") {
      takeHomeRenderer(main);
    } else if (route === "investments") {
      investmentsRenderer(main);
    } else settingsRenderer(main);
    shell.append(main);
    root.append(shell);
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
  return () => {
    unsubscribe();
    stopRouter();
  };
}
