import { changeActual } from "../../domain/savings-actuals";
import {
  pages,
  editor,
  openTakeHomeDetails,
  visibleEditorState,
} from "./editor";
import { createTakeHomeDisplayMemory } from "../../modules/take-home/take-home-view";
import {
  LocalFirstController,
  type ConflictReport,
} from "./local-first/controller";
import { readDocValueAtPath } from "./local-first/document-path";
import type { OlderVersionHold } from "./local-first/idb-store";
import { isBlockedByInner } from "./local-first/tab-edits";
import type { ConflictChoice, ConflictItem } from "./local-first/types";
import { createCanonicalRetry } from "./canonical-retry";
import "./style.css";
import "./payroll.css";
import "./savings.css";
import "./nisa-simulator.css";
import { showSavings } from "./savings-view";
import { showRepaymentPlans } from "./repayment-plans-view";
import { showNisaPlans } from "./nisa-plans-view";
import { showNisaSimulator } from "./nisa-simulator-view";
import { editCashflowSource } from "./cashflow-sources-view";
import { emptyCashflow } from "../../domain/cashflow";
import { linkedPlan } from "../../domain/cashflow-projection";
import { refreshApprovedBudget } from "../../domain/cashflow-sources";
import type { PayrollPlan } from "../../domain/payroll";
import { selectOverview } from "../../domain/overview";
import { resolveStart } from "../../domain/savings-import";
import { savingsFor } from "../../domain/state";
import {
  previewMigration,
  migrationInventory,
} from "../../data/migration-preview";
import {
  restoreArchive,
  maxPortableArchiveBytes,
} from "../../data/portable-storage";
import { reduceState } from "../../domain/state";
import {
  businessState,
  limit,
  type Current,
  type SyncOperation,
} from "../../sync/state";
import {
  establish,
  exchange,
  forget,
  guardDenial,
  invalidation,
  key,
  onRevoke,
  predatesSession,
  readLatest,
  remember,
  Revoked,
  SessionChanged,
  SaveConflict,
  SaveRejected,
  type Copy,
} from "../../sync/client";

function element(selector: string) {
  const node = document.querySelector<HTMLElement>(selector);
  if (!node) throw Error();
  return node;
}
const status = element("#status"),
  details = element("#details"),
  headerActions = element("#header-actions");
const syncStatusBox = document.createElement("div");
syncStatusBox.className = "nav-sync-status";
syncStatusBox.id = "nav-sync-status";
const syncStateNode = document.createElement("span");
syncStateNode.className = "nav-sync-state";
const syncMetaNode = document.createElement("span");
syncMetaNode.className = "nav-sync-meta";
const retryPendingButton = document.createElement("button");
retryPendingButton.type = "button";
retryPendingButton.textContent = "端末への保存を再試行";
syncStatusBox.append(syncStateNode, syncMetaNode);

const navFooter = document.createElement("div");
navFooter.className = "nav-footer";
const signOutBtn = document.createElement("button");
signOutBtn.type = "button";
signOutBtn.className = "app-signout-btn";
signOutBtn.textContent = "サインアウト";
signOutBtn.hidden = true;
navFooter.append(syncStatusBox, signOutBtn);

const desktopQuery = window.matchMedia("(min-width: 48rem)");
function placeHeaderChrome() {
  if (desktopQuery.matches) {
    if (syncStatusBox.parentElement !== navFooter)
      navFooter.prepend(syncStatusBox);
    if (signOutBtn.parentElement !== navFooter) navFooter.append(signOutBtn);
  } else {
    if (syncStatusBox.parentElement !== headerActions)
      headerActions.prepend(syncStatusBox);
    if (signOutBtn.parentElement !== headerActions)
      headerActions.append(signOutBtn);
  }
}
desktopQuery.addEventListener("change", placeHeaderChrome);

function setStatus(message: string, alert = false) {
  retryPendingButton.remove();
  const calm =
    message === "" ||
    message === "接続を確認しています。" ||
    message === "確定済み";
  const showBanner = alert || !calm;
  status.textContent = showBanner ? message : "";
  status.hidden = !showBanner;
  if (message) syncStateNode.textContent = message;
  syncStatusBox.classList.toggle("is-alert", alert);
}

const haltedMessage = "同期を確認してください。";

const holdBox = document.createElement("section");
holdBox.className = "sync-conflict-box";
holdBox.setAttribute("role", "alert");
/** Nothing can be edited until pages of an earlier version are out of the way. */
function showOlderVersionHold(hold: OlderVersionHold | null) {
  if (!hold) {
    holdBox.remove();
    if (!isAuthRevoked()) void load();
    return;
  }
  const message = document.createElement("p");
  message.textContent =
    hold.state === "blocked"
      ? "以前の版の画面が、別のタブかウィンドウで開いたままです。その画面の入力内容を確認してから、閉じるか再読込してください。終わると、この画面で編集を始められます。"
      : "アプリが新しい版になりました。以前の版の画面を別のタブかウィンドウで開いている場合は、入力内容を確認してから、閉じるか再読込してください。残っていないことを確認したら「続ける」を押してください。";
  holdBox.replaceChildren(message);
  if (hold.state === "possible") {
    const proceed = document.createElement("button");
    proceed.type = "button";
    proceed.textContent = "続ける";
    proceed.onclick = () => {
      proceed.disabled = true;
      hold.proceed();
    };
    holdBox.append(proceed);
  }
  details.before(holdBox);
}

const localFirst = new LocalFirstController({
  onOlderVersion: showOlderVersionHold,
  onEscalation: (event) => {
    if (isAuthRevoked()) return;
    console.error("[local-first escalation]", event);
    setStatus(haltedMessage, true);
  },
  onConflicts: (report) => {
    if (isAuthRevoked()) return;
    console.warn("[local-first conflict]", report.conflicts.length);
    setStatus("別端末と競合しています。", true);
  },
  onAuthRevoked: () => {
    clearSyncMeta();
    const revokeEpoch = clear("端末内の副本を消去しています。", true);
    void Promise.all([forget(localStorage), localFirst.revokeAndClearLocal()])
      .then(([, cleared]) => {
        if (revokeEpoch !== epoch) return;
        showRevokedResult(
          cleared
            ? "認証を確認できないため副本を消去しました。"
            : "認証を確認できません。端末内データの消去を完了できなかったため、再読込して確認してください。",
        );
      })
      .catch(() => {
        if (revokeEpoch !== epoch) return;
        showRevokedResult(
          "認証を確認できません。端末内データの消去を完了できなかったため、再読込して確認してください。",
        );
      });
  },
});
retryPendingButton.onclick = () => void localFirst.retryPendingEdits();
void localFirst.hydrateFromLocal();

const nav = element("nav");
const trailingLinks = Array.from(nav.querySelectorAll("a"));
const navEntries = new Map<
  string,
  {
    link: HTMLAnchorElement;
    label: string;
    value: HTMLSpanElement;
  }
>();
function registerNavLink(link: HTMLAnchorElement, href: string, label: string) {
  const labelNode = document.createElement("span");
  labelNode.className = "nav-label";
  labelNode.textContent = label;
  const valueNode = document.createElement("span");
  valueNode.className = "nav-value";
  valueNode.id = "nav-value-" + (href.replace(/[^a-z0-9-]/gi, "") || "home");
  valueNode.hidden = true;
  link.href = href;
  link.setAttribute("aria-label", label);
  link.replaceChildren(labelNode, valueNode);
  navEntries.set(href, { link, label, value: valueNode });
  return link;
}
const createLink = (href: string, label: string) =>
  registerNavLink(document.createElement("a"), href, label);
const editorLinks = new Map<string, HTMLAnchorElement>(
  pages.map(([href, label]) => [href, createLink(href, label)]),
);
const coreLinks = [
  editorLinks.get("#/payroll"),
  editorLinks.get("#/take-home"),
  editorLinks.get("#/budget"),
  createLink("#/nisa-plans", "NISA計画"),
  createLink("#/repayment-plans", "返済計画"),
  createLink("#/savings", "貯金表"),
].filter((link): link is HTMLAnchorElement => link !== undefined);
coreLinks
  .find((link) => link.getAttribute("href") === "#/nisa-plans")
  ?.classList.add("nav-secondary");
for (const link of trailingLinks) {
  link.classList.add("nav-secondary");
  const href = link.getAttribute("href") ?? "#/";
  registerNavLink(link, href, link.textContent);
}
const navLinksContainer = document.createElement("div");
navLinksContainer.className = "nav-links";
navLinksContainer.append(...coreLinks, ...trailingLinks);
nav.replaceChildren(navLinksContainer, navFooter);
placeHeaderChrome();
document.body.classList.add("sync-shell");
const menu = document.createElement("button");
menu.type = "button";
menu.className = "screen-menu";
menu.textContent = "☰";
menu.setAttribute("aria-label", "画面一覧を開く");
menu.setAttribute("aria-haspopup", "dialog");
element("header").prepend(menu);

const drawer = document.createElement("dialog");
drawer.className = "screen-drawer";
drawer.setAttribute("aria-label", "画面一覧");
const closeMenu = document.createElement("button");
closeMenu.type = "button";
closeMenu.textContent = "閉じる";
drawer.append(closeMenu);
document.body.append(drawer);
menu.onclick = () => drawer.showModal();
closeMenu.onclick = () => drawer.close();
drawer.onclick = (event) => {
  if (
    event.target === drawer ||
    (event.target instanceof Element && event.target.closest("a"))
  )
    drawer.close();
};
function placeNavigation() {
  if (desktopQuery.matches) {
    drawer.close();
    element(".workspace").prepend(nav);
  } else drawer.append(nav);
}
desktopQuery.addEventListener("change", placeNavigation);
placeNavigation();

const shortcuts = document.createElement("div");
shortcuts.className = "screen-shortcuts";
shortcuts.setAttribute("role", "navigation");
shortcuts.setAttribute("aria-label", "よく使う画面");
for (const [href, label] of [
  ["#/payroll", "給与"],
  ["#/budget", "家計簿"],
  ["#/nisa-plans", "NISA"],
  ["#/savings", "貯金表"],
  ["#/", "ホーム"],
] as const) {
  const link = document.createElement("a");
  link.href = href;
  link.textContent = label;
  shortcuts.append(link);
}
document.body.append(shortcuts);
const navType = (
  performance.getEntriesByType("navigation")[0] as
    PerformanceNavigationTiming | undefined
)?.type;
if ((!location.hash || location.hash === "#/") && navType !== "reload")
  history.replaceState(null, "", "#/payroll");

function updateNavCurrent() {
  const current = location.hash || "#/";
  for (const link of shortcuts.querySelectorAll("a")) {
    if (link.hash === current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  for (const [href, entry] of navEntries) {
    if (href === current) {
      entry.link.setAttribute("aria-current", "page");
      try {
        entry.link.scrollIntoView({ inline: "nearest", block: "nearest" });
      } catch {
        // Older environments may not support scrollIntoView options.
      }
    } else entry.link.removeAttribute("aria-current");
  }
}

function yenSummary(value: number | null | undefined) {
  return value === null || value === undefined
    ? undefined
    : value.toLocaleString("ja-JP") + "円";
}

function updateNavSummaries(state: ReturnType<typeof businessState>) {
  const values = new Map<string, string>();
  try {
    const today = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Tokyo",
    }).format(new Date());
    const overview = selectOverview(visibleEditorState(state), today);
    const gross = yenSummary(overview.household.grossMonthlyYen);
    if (gross) values.set("#/payroll", "総支給 " + gross);
    const takeHome = yenSummary(overview.household.takeHomeMonthlyYen);
    if (takeHome) values.set("#/take-home", "手取り " + takeHome);
    const remain = yenSummary(overview.household.afterLivingExpenseYen);
    if (remain) values.set("#/budget", "余り " + remain);
  } catch {
    // Summary values are optional visual hints; never block navigation.
  }
  try {
    const plan = linkedPlan(state.cashflow ?? emptyCashflow);
    if (plan) {
      const total = plan.loans.reduce((sum, loan) => sum + loan.principal, 0);
      values.set(
        "#/repayment-plans",
        "元本 " + total.toLocaleString("ja-JP") + "円",
      );
    }
  } catch {
    // Ignore optional summary errors.
  }
  try {
    const [scenario] = savingsFor(state);
    const opening = resolveStart(state, scenario);
    if (opening.mode === "manual")
      values.set(
        "#/savings",
        "基準 " + opening.yen.toLocaleString("ja-JP") + "円",
      );
  } catch {
    // Ignore optional summary errors.
  }
  for (const [href, entry] of navEntries) {
    const text = values.get(href);
    if (text) {
      entry.value.textContent = text;
      entry.value.hidden = false;
      entry.link.setAttribute("aria-describedby", entry.value.id);
    } else {
      entry.value.textContent = "";
      entry.value.hidden = true;
      entry.link.removeAttribute("aria-describedby");
    }
  }
}
let epoch = 0;
let viewingOffline = false;
type PendingWrite = SyncOperation & {
  baseRevision: number;
  requestFinished: boolean;
  route: string;
  draft: Node[] | undefined;
  initialMonth: string | undefined;
  openTakeHomePlans: ReadonlySet<string> | undefined;
};
let pendingWrite: PendingWrite | undefined;
let displayedPending: PendingWrite | undefined;
const unconfirmed =
  "保存結果を確認できません。再読込して確定内容を確認してください。";

function confirmation(current: Current) {
  return (
    current.operation ?? businessState(current.payload).cashflow?.operation
  );
}

function matches(current: Current, awaiting: PendingWrite) {
  const operation = confirmation(current);
  return (
    current.revision === awaiting.revision &&
    operation?.id === awaiting.id &&
    operation.revision === awaiting.revision
  );
}
// A save acknowledges its own edit only. Wait for other live drafts before
// replacing this view, and discard deferred refreshes on navigation.
let savingsRefreshDeferred = false;
function refreshSavings() {
  if (location.hash !== "#/savings") return;
  if (details.querySelector("[data-actual-draft]:enabled")) {
    savingsRefreshDeferred = true;
    return;
  }
  void load();
}
function clear(message: string, alert = false) {
  ++epoch;
  savingsRefreshDeferred = false;
  viewingOffline = false;
  displayedPending = undefined;
  setStatus(message, alert);
  details.replaceChildren();
  return epoch;
}
function add<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  details.append(node);
  return node;
}
let authRevoked = false;
function isAuthRevoked() {
  return authRevoked;
}
function clearNavSummaries() {
  for (const entry of navEntries.values()) {
    entry.value.textContent = "";
    entry.value.hidden = true;
    entry.link.removeAttribute("aria-describedby");
  }
}
function clearSyncMeta() {
  authRevoked = true;
  pendingWrite = undefined;
  displayedPending = undefined;
  signOutBtn.hidden = true;
  window.clearTimeout(retry);
  activeSyncedAt = "";
  activeRevision = 0;
  syncMetaNode.textContent = "";
  clearNavSummaries();
}
function showRevokedResult(message: string) {
  clear(message, true);
  button("再読込", load);
}
function cashflowBusiness(cf: ReturnType<typeof businessState>["cashflow"]) {
  if (!cf) return cf;
  return Object.fromEntries(
    Object.entries(cf).filter(([fieldKey]) => fieldKey !== "operation"),
  );
}
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function collectChangedLeafPaths(
  baseObj: unknown,
  nextObj: unknown,
  prefix: string[] = [],
): string[][] {
  if (JSON.stringify(baseObj) === JSON.stringify(nextObj)) return [];
  if (isPlainObject(baseObj) && isPlainObject(nextObj)) {
    const keys = new Set([...Object.keys(baseObj), ...Object.keys(nextObj)]);
    const paths: string[][] = [];
    for (const k of keys) {
      paths.push(
        ...collectChangedLeafPaths(baseObj[k], nextObj[k], [...prefix, k]),
      );
    }
    return paths;
  }
  return [prefix];
}
function readPath(obj: unknown, path: readonly string[]): unknown {
  let cur: unknown = obj;
  for (const seg of path) {
    if (!isPlainObject(cur)) return undefined;
    cur = cur[seg];
  }
  return cur;
}
function writePath(
  target: Record<string, unknown>,
  path: readonly string[],
  value: unknown,
): void {
  if (path.length === 0) return;
  let cur: Record<string, unknown> = target;
  for (let i = 0; i < path.length - 1; i++) {
    const seg = path[i];
    if (!seg) return;
    const next = cur[seg];
    if (!isPlainObject(next)) {
      const created: Record<string, unknown> = {};
      cur[seg] = created;
      cur = created;
    } else {
      cur = next;
    }
  }
  const leaf = path[path.length - 1];
  if (!leaf) return;
  if (value === undefined) {
    Reflect.deleteProperty(cur, leaf);
  } else {
    cur[leaf] = structuredClone(value);
  }
}
function fail(e: unknown) {
  if (e instanceof Revoked) {
    clearSyncMeta();
    const revokeEpoch = clear("端末内の副本を消去しています。", true);
    void localFirst
      .revokeAndClearLocal()
      .then((cleared) => {
        if (revokeEpoch !== epoch) return;
        showRevokedResult(
          cleared
            ? e.message || "認証を確認できないため副本を消去しました。"
            : "認証を確認できません。端末内データの消去を完了できなかったため、再読込して確認してください。",
        );
      })
      .catch(() => {
        if (revokeEpoch !== epoch) return;
        showRevokedResult(
          "認証を確認できません。端末内データの消去を完了できなかったため、再読込して確認してください。",
        );
      });
    return;
  }
  clear(
    e instanceof Error &&
      !(e instanceof TypeError) &&
      !(e instanceof SyntaxError) &&
      e.message
      ? e.message
      : "確定を確認できません。再読込して保存内容を確認してください。",
    true,
  );
  button("再読込", load);
}
// Stale results are dropped, except a revocation, which always hides.
function report(id: number, e: unknown) {
  if (id === epoch || e instanceof Revoked) fail(e);
}
function button(label: string, act: () => void | Promise<void>) {
  const b = add("button", label);
  b.type = "button";
  const id = epoch;
  b.onclick = () => {
    if (id !== epoch) return;
    b.disabled = true;
    try {
      void Promise.resolve(act()).catch((e: unknown) => {
        report(id, e);
      });
    } catch (e) {
      fail(e);
    }
  };
}
function showPending(awaiting: PendingWrite, message = unconfirmed) {
  displayedPending = awaiting;
  setStatus(message, message === unconfirmed);
  if (location.hash === awaiting.route && awaiting.draft) {
    const draft = add("div");
    draft.inert = true;
    draft.append(...awaiting.draft);
  }
  button("再読込", load);
  if (awaiting.draft && awaiting.requestFinished)
    button("未確定の編集を閉じて最新版を開く", () =>
      load(undefined, false, undefined, awaiting),
    );
}
async function submitWrite(
  action: "import" | "save" | "restore",
  revision: number,
  body: string,
  initialMonth?: string,
  trackLink = false,
) {
  if (pendingWrite) throw Error(unconfirmed);
  if (localFirst.pendingEditStatus() !== "none") {
    showPendingEditStatus();
    throw Error("同期の結果を確認してから保存してください。");
  }
  if (localFirst.pendingConflicts()) {
    setStatus("別端末と競合しています。解決してから保存してください。", true);
    throw Error("別端末との競合を解決してください。");
  }
  const route = location.hash;
  const upstream =
    trackLink || ["#/payroll", "#/take-home", "#/budget"].includes(route);
  const draft = upstream ? Array.from(details.childNodes) : undefined;
  const openTakeHomePlans =
    route === "#/take-home" ? openTakeHomeDetails(details) : undefined;
  const id = clear("保存を確認しています。");
  let operation: PendingWrite | undefined;
  let operationId: string | undefined;
  try {
    if (action === "save") {
      const state = businessState(body);
      if (state.cashflow || upstream) {
        const stamp = { id: crypto.randomUUID(), revision: revision + 1 };
        operation = pendingWrite = {
          ...stamp,
          baseRevision: revision,
          requestFinished: false,
          route,
          draft,
          initialMonth,
          openTakeHomePlans,
        };
        if (state.cashflow)
          body = JSON.stringify({
            ...state,
            cashflow: { ...state.cashflow, operation: stamp },
          });
        else operationId = stamp.id;
        if (draft) showPending(operation, "保存を確認しています。");
      }
    }
    await exchange(localStorage, {
      action,
      revision,
      body,
      ...(operationId ? { operationId } : {}),
    });
  } catch (e) {
    let failure = e;
    if (operation && pendingWrite === operation) {
      if (e instanceof SaveConflict)
        failure = await settleConflict(e, operation);
      else if (e instanceof SaveRejected) pendingWrite = undefined;
    }
    if (failure instanceof Revoked) pendingWrite = undefined;
    // Denied before any write, by a session that no longer exists.
    if (failure instanceof SessionChanged && pendingWrite === operation)
      pendingWrite = undefined;
    if (operation && pendingWrite === operation) {
      operation.requestFinished = true;
      if (id === epoch || displayedPending === operation) {
        clear(unconfirmed);
        showPending(operation);
      }
      throw Error(unconfirmed, { cause: e });
    }
    report(operation && displayedPending === operation ? epoch : id, failure);
    throw failure;
  }
  if (operation) operation.requestFinished = true;
  if (
    !isAuthRevoked() &&
    pendingWrite === operation &&
    (operation || id === epoch)
  )
    await load(
      undefined,
      true,
      location.hash === route ? initialMonth : undefined,
    );
  if (!isAuthRevoked() && operation && pendingWrite === operation)
    throw Error(unconfirmed);
}

// Chromium resends a POST on a reused connection that closed before any
// response byte. If the first attempt was committed, the resend meets 409.
// Read once, never POST again, and reject only when the revision this write
// would take is held by another operation or does not exist yet. Otherwise
// the result stays unknown until a later GET matches the operation.
async function settleConflict(
  conflict: SaveConflict,
  awaiting: NonNullable<typeof pendingWrite>,
) {
  try {
    const latest = await exchange(localStorage);
    if (latest && pendingWrite === awaiting) {
      const operation = confirmation(latest);
      if (
        latest.revision <= awaiting.baseRevision ||
        (latest.revision === awaiting.revision && operation?.id !== awaiting.id)
      ) {
        pendingWrite = undefined;
        return conflict;
      }
    }
  } catch (e) {
    if (e instanceof Revoked || e instanceof SessionChanged) return e;
  }
  return conflict;
}

async function save(
  action: "import" | "save" | "restore",
  revision: number,
  body: string,
  trackLink = false,
) {
  try {
    await submitWrite(action, revision, body, undefined, trackLink);
  } catch {
    // submitWrite displays the failure without repeating a request.
  }
}
function choose() {
  add(
    "p",
    "旧保存は変更しません。完全復旧用アーカイブを選び、元の件数と月末履歴を照合してください。通常JSONは照合のみです。",
  );
  const file = add("input");
  file.type = "file";
  file.setAttribute("aria-label", "移行元");
  button("選択したファイルを確認", async () => {
    const id = epoch;
    const selected = file.files?.[0];
    if (!selected || selected.size > maxPortableArchiveBytes)
      throw Error("ファイルを確認してください。");
    const text = await selected.text();
    const json: unknown = JSON.parse(text);
    const archive = !!json && typeof json === "object" && "format" in json;
    const paths = archive
      ? Object.keys((await restoreArchive(crypto, text)).paths)
      : [];
    if (id !== epoch) return;
    clear("照合する保存先を選択してください。");
    for (const path of archive ? paths : [""]) {
      const href = path.slice("personal-finance-planner:file-state:v1:".length);
      button(href || "通常JSONを照合", async () => {
        const attempt = clear("照合中");
        try {
          const preview = await previewMigration(
            archive ? { kind: "archive", text, href } : { kind: "json", text },
          );
          if (attempt !== epoch) return;
          setStatus("旧保存と照合してください。");
          add("pre", preview.display);
          if (!archive) {
            add("p", "通常JSONから完全移行はできません。");
            return;
          }
          if (preview.bytes > limit)
            throw Error("容量上限を超えています。旧保存を保持してください。");
          add("p", "旧保存で確認した確定履歴の総件数を入力してください。");
          const count = add("input");
          count.inputMode = "numeric";
          count.setAttribute("aria-label", "確定履歴の総件数");
          button("件数と履歴を照合済み・一度だけ取り込む", async () => {
            if (count.value !== String(preview.inventory.確定履歴))
              throw Error("件数が一致しません。");
            const body = await preview.confirm({
              ...preview.inventory,
              確定履歴: Number(count.value),
            });
            if (attempt === epoch) await save("import", 0, body);
          });
        } catch (e) {
          if (attempt === epoch) fail(e);
        }
      });
    }
  });
}
let activeRevision = 0;
let activeSyncedAt = "";

function renderSyncMeta(syncedAt: string, revision: number) {
  syncMetaNode.textContent =
    new Date(syncedAt).toLocaleString("ja-JP", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }) +
    " ・ v" +
    String(revision);
}

let refreshingCanonical = false;
const incompletePayrollInputs = new WeakSet<HTMLInputElement>();
details.addEventListener("input", (event) => {
  if (location.hash !== "#/payroll") return;
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (
    !target.validity.valid ||
    (target.type !== "checkbox" &&
      target.type !== "radio" &&
      target.value.trim() === "")
  ) {
    incompletePayrollInputs.add(target);
  } else {
    incompletePayrollInputs.delete(target);
  }
});

interface TakeHomePayrollWatch {
  epoch: number;
  displayed: PayrollPlan[];
  pendingIds: Set<string>;
  touched: boolean;
  listener: (() => void) | null;
}
let takeHomePayroll: TakeHomePayrollWatch | null = null;
/** Kept across the redraws of the take-home screen, until it is left. */
let takeHomeDisplayMemory = createTakeHomeDisplayMemory();
for (const event of ["input", "change"])
  details.addEventListener(event, () => {
    if (takeHomePayroll?.epoch === epoch) takeHomePayroll.touched = true;
  });

function isPayrollOutdated(watch: TakeHomePayrollWatch, planId?: string) {
  if (localFirst.hasPendingEdits()) return false;
  const latest = localFirst.currentState()?.payrollPlans;
  if (!latest) return false;
  const pick = (plans: PayrollPlan[]) =>
    JSON.stringify(
      planId === undefined ? plans : plans.filter(({ id }) => id === planId),
    );
  return pick(latest) !== pick(watch.displayed);
}

/** Follows a finished payroll sync without discarding input on this screen. */
function followConfirmedPayroll() {
  const watch = takeHomePayroll;
  if (
    !watch ||
    watch.epoch !== epoch ||
    location.hash !== "#/take-home" ||
    localFirst.hasPendingEdits()
  )
    return;
  const changed = watch.pendingIds.size > 0 || isPayrollOutdated(watch);
  if (!changed) return;
  watch.pendingIds.clear();
  if (
    !watch.touched &&
    !pendingWrite &&
    !details.contains(document.activeElement)
  )
    void load(
      undefined,
      false,
      undefined,
      undefined,
      openTakeHomeDetails(details),
    );
  else watch.listener?.();
}

/** The canonical state still has to be read again. */
function canonicalOutdated() {
  return (
    localFirst.needsCanonicalRefresh() ||
    (localFirst.needsFullStateReload() && !localFirst.hasPendingEdits())
  );
}
/** Until a lost send result is re-read, keep trying at a widening interval. */
const canonicalRetry = createCanonicalRetry({
  outdated: canonicalOutdated,
  revoked: isAuthRevoked,
  refresh: () => void refreshCanonicalInBackground(),
});

async function refreshCanonicalInBackground() {
  if (isAuthRevoked() || refreshingCanonical) return;
  if (pendingWrite) {
    canonicalRetry.schedule();
    return;
  }
  const startEpoch = epoch;
  refreshingCanonical = true;
  try {
    const readMark = localFirst.readMark();
    const latest = await exchange(localStorage);
    if (!latest || isAuthRevoked() || epoch !== startEpoch) return;
    const committed = businessState(latest.payload);
    await localFirst.reconcileServerState(
      latest.revision,
      committed,
      readMark,
      false,
      latest.operation,
    );
    if (
      localFirst.isAheadOf(latest.revision) ||
      isAuthRevoked() ||
      epoch !== startEpoch ||
      localFirst.pendingConflicts() ||
      localFirst.hasPendingEdits() ||
      localFirst.needsCanonicalRefresh()
    )
      return;
    activeRevision = latest.revision;
    activeSyncedAt = new Date().toISOString();
    renderSyncMeta(activeSyncedAt, activeRevision);
    syncStateNode.textContent = "確定済み";
    syncStatusBox.classList.remove("is-alert");
    updateNavSummaries(committed);
    if (location.hash === "#/payroll") {
      const hasIncompletePayrollInput = Array.from(
        details.querySelectorAll<HTMLInputElement>("input"),
      ).some((el) => !el.validity.valid || incompletePayrollInputs.has(el));
      if (!hasIncompletePayrollInput) {
        await load();
      }
    }
    followConfirmedPayroll();
  } catch (e: unknown) {
    if (e instanceof Revoked) {
      fail(e);
      return;
    }
    // Keep existing UI and unsaved form inputs intact on transient refresh failure.
  } finally {
    refreshingCanonical = false;
    canonicalRetry.schedule();
  }
}

function showPendingEditStatus(): boolean {
  const pending = localFirst.pendingEditStatus();
  if (pending === "none") return false;
  if (pending === "failed") {
    setStatus(
      "端末に編集を保持できませんでした。画面を閉じる前に再試行してください。",
      true,
    );
    syncStatusBox.append(retryPendingButton);
  } else if (localFirst.isOperationCheckHalted()) {
    setStatus(haltedMessage, true);
  } else if (pending === "writing") {
    setStatus("未同期の編集を端末に保存しています。", true);
  } else if (pending === "stored") {
    setStatus("未同期の編集を端末に保持しました。", true);
  } else if (pending === "stopped") {
    setStatus("再送を停止しました。未同期の編集は端末に保持しています。", true);
  } else {
    setStatus("端末の未同期の編集を確認してください。", true);
  }
  return true;
}

localFirst.subscribe(() => {
  if (authRevoked) return;
  const current = localFirst.currentState();
  if (current) updateNavSummaries(current);
  redrawConflicts();
  const ownSyncedRev = localFirst.ownConfirmedRevision();
  if (showPendingEditStatus()) {
    if (localFirst.needsCanonicalRefresh() && !viewingOffline)
      canonicalRetry.schedule();
    return;
  }
  if (localFirst.pendingConflicts()) {
    setStatus("別端末と競合しています。", true);
    return;
  }
  if (localFirst.isOperationCheckHalted()) {
    setStatus(haltedMessage, true);
    return;
  }
  if (localFirst.needsCanonicalRefresh()) void refreshCanonicalInBackground();
  if (localFirst.hasPendingEdits()) {
    syncStateNode.textContent = "同期中...";
    return;
  }
  if (localFirst.needsFullStateReload()) {
    void refreshCanonicalInBackground();
    return;
  }
  if (ownSyncedRev > activeRevision) {
    activeRevision = ownSyncedRev;
    activeSyncedAt = new Date().toISOString();
    renderSyncMeta(activeSyncedAt, activeRevision);
    syncStateNode.textContent = "確定済み";
    syncStatusBox.classList.remove("is-alert");
  } else if (
    syncStateNode.textContent === "同期中..." ||
    syncStateNode.textContent.startsWith("未同期の編集")
  ) {
    setStatus("確定済み");
  }
  if (
    location.hash === "#/savings" &&
    details.querySelector("[data-actual-pending]") &&
    !details.contains(document.activeElement)
  )
    refreshSavings();
  followConfirmedPayroll();
});

/** Redraws the current candidates, then says the old selection did nothing. */
async function showOutdatedChoice() {
  await load();
  if (isAuthRevoked()) return;
  setStatus(
    "競合の内容が更新されたため、前の選択は適用していません。現在の表示を確認して選び直してください。",
    true,
  );
}

/** A deletion, an empty entry and zero are different choices. */
function describeCandidate(value: unknown) {
  if (value === undefined) return "削除";
  if (typeof value === "object" && value !== null && "deletedAt" in value)
    return value.deletedAt ? "削除" : JSON.stringify(value);
  return value === "" || value === null ? "空欄" : JSON.stringify(value);
}

function conflictRow(
  conflict: ConflictItem,
  listed: readonly ConflictItem[],
  confirmed: unknown,
) {
  const row = document.createElement("div");
  row.className = "sync-conflict-item";
  const detail = document.createElement("p");
  row.append(detail);
  const isBlocked = isBlockedByInner(conflict, listed);
  const choose = (label: string, choice: ConflictChoice) => {
    const select = document.createElement("button");
    select.type = "button";
    select.textContent = label;
    select.disabled = isBlocked;
    select.onclick = () => {
      void localFirst
        .resolveConflict(conflict, choice)
        .then(async (applied) => {
          if (!applied) return showOutdatedChoice();
          if (choice !== "remote") await localFirst.flushNow();
          await load();
        });
    };
    row.append(select);
  };
  const local = describeCandidate(conflict.local);
  const remote = describeCandidate(conflict.remote);
  choose("この端末の値を採用", "local");
  if (conflict.source === "peer-tab") {
    const others = (conflict.others ?? []).map(({ value }) =>
      describeCandidate(value),
    );
    const values = [local, remote, ...others].map(
      (value, index) => `候補${String(index + 1)}: ${value}`,
    );
    detail.textContent = `${conflict.path}（別のタブと競合。この端末の値は候補1です。${values.join(" ／ ")}）`;
    choose(`候補2の値（${remote}）を採用`, "remote");
    others.forEach((value, other) =>
      choose(`候補${String(other + 3)}の値（${value}）を採用`, { other }),
    );
    const server = describeCandidate(confirmed);
    if (![local, remote, ...others].includes(server))
      choose(`確定済みの値（${server}）を採用`, "server");
  } else {
    detail.textContent = `${conflict.path}（この端末: ${local} ／ 別端末: ${remote}）`;
    choose("別端末の値を採用", "remote");
  }
  if (isBlocked) {
    const note = document.createElement("p");
    note.textContent = "先に、この中の項目の値を選んでください。";
    row.append(note);
  }
  return row;
}

/** The choices on screen, and the report that they were drawn from. */
let shownConflicts: { box: HTMLElement; report: ConflictReport } | undefined;

function drawConflicts(box: HTMLElement, report: ConflictReport) {
  shownConflicts = { box, report };
  const msg = document.createElement("p");
  msg.textContent =
    "別端末または別のタブと同じ項目が競合しています。採用する値を選んでください。";
  box.replaceChildren(
    msg,
    ...report.conflicts.map((conflict) =>
      conflictRow(
        conflict,
        report.conflicts,
        readDocValueAtPath(report.remoteDocument, conflict.path),
      ),
    ),
  );
}

/** Another tab stored a newer version: the old buttons must not stay. */
function redrawConflicts() {
  if (!shownConflicts?.box.isConnected) return;
  const report = localFirst.pendingConflicts();
  if (report === shownConflicts.report) return;
  if (report) drawConflicts(shownConflicts.box, report);
  else shownConflicts.box.remove();
}

async function display(
  copy: Copy,
  online: boolean,
  initialMonth?: string,
  initialTakeHomeDetails?: ReadonlySet<string>,
  readMark?: number,
) {
  const { current, syncedAt } = copy;
  const renderEpoch = epoch;
  activeRevision = current.revision;
  activeSyncedAt = syncedAt;
  const committedState = businessState(current.payload);
  await localFirst.reconcileServerState(
    current.revision,
    committedState,
    readMark,
    !online,
    online ? current.operation : undefined,
  );
  if (renderEpoch !== epoch) return;
  if (
    online &&
    localFirst.needsCanonicalRefresh() &&
    !localFirst.canContinueDuringLookup() &&
    localFirst.pendingEditStatus() === "none"
  ) {
    // The fate of a sent edit is unknown: this copy and the local state do not
    // belong together yet, so offer nothing to edit or save.
    setStatus("送信した内容の結果を確認しています。", true);
    canonicalRetry.whenSettled(() => {
      if (renderEpoch === epoch)
        void load(
          undefined,
          false,
          initialMonth,
          undefined,
          initialTakeHomeDetails,
        );
    });
    canonicalRetry.schedule();
    return;
  }
  if (online && !localFirst.needsCanonicalRefresh()) canonicalRetry.finish();
  if (online && localFirst.isAheadOf(current.revision)) {
    // Confirmed, here or in another tab, while this copy was on its way: show the newer one instead.
    await load(
      undefined,
      false,
      initialMonth,
      undefined,
      initialTakeHomeDetails,
    );
    return;
  }
  // A halted lookup with the server elsewhere: show the confirmed version and
  // offer no save that would be built on the other one.
  const stale = online && localFirst.isHaltedBehind(current.revision);
  const editable = online && !stale;
  if (localFirst.isOperationCheckHalted()) setStatus(haltedMessage, true);
  const state =
    !stale &&
    (localFirst.hasPendingEdits() ||
      (!online && localFirst.isAheadOf(current.revision)))
      ? (localFirst.currentState() ?? committedState)
      : committedState;
  updateNavSummaries(state);
  updateNavCurrent();
  renderSyncMeta(activeSyncedAt, activeRevision);
  if (location.hash === "#/device") {
    const enabled = !!localStorage.getItem(key);
    add("p", "オフライン閲覧 " + (enabled ? "オン" : "オフ"));
    if (enabled)
      button("無効化して副本を消去", async () => {
        await forget(localStorage);
        return load();
      });
    else if (online) {
      add(
        "p",
        "本人専用端末にのみ保存してください。切断中は認証を取り消しても遠隔で消去できません。",
      );
      const selected = localStorage.getItem(invalidation);
      button("この端末で有効化", () => load({ selected }));
    }
    return;
  }
  const currentSnapshot = () =>
    stale ? state : (localFirst.currentState() ?? state);
  const pendingStatus = localFirst.pendingEditStatus();
  showPendingEditStatus();
  const conflictReport = localFirst.pendingConflicts();
  if (conflictReport && online) {
    const box = add("div");
    box.className = "sync-conflict-box";
    drawConflicts(box, conflictReport);
  }
  if (pages.some(([route]) => route === location.hash)) {
    const editingPendingPayroll =
      !online &&
      location.hash === "#/payroll" &&
      pendingStatus !== "none" &&
      pendingStatus !== "review";
    if (!editable && !editingPendingPayroll) {
      add(
        "p",
        stale
          ? "未確定の操作の結果を確認できないため、ここでは編集できません。"
          : "編集にはオンラインでの再認証が必要です。",
      );
      return;
    }
    const id = epoch;
    const editorBaseRevision = current.revision;
    const editorBaseState = state;
    let displayedState = state;
    const lastEmittedPayrollPlans = new Map(
      state.payrollPlans.map((plan) => [plan.id, structuredClone(plan)]),
    );
    const committedPayrollById = new Map(
      committedState.payrollPlans.map((plan) => [
        plan.id,
        JSON.stringify(plan),
      ]),
    );
    // An amount returned to the confirmed value is still unconfirmed while an
    // earlier or later edit of the same plan is on its way.
    const pendingPayrollPlanIds = localFirst.pendingPayrollPlanIds();
    for (const plan of state.payrollPlans) {
      if (committedPayrollById.get(plan.id) !== JSON.stringify(plan)) {
        pendingPayrollPlanIds.add(plan.id);
      }
    }
    const payrollWatch: TakeHomePayrollWatch = {
      epoch: id,
      displayed: state.payrollPlans,
      pendingIds: pendingPayrollPlanIds,
      touched: false,
      listener: null,
    };
    takeHomePayroll = location.hash === "#/take-home" ? payrollWatch : null;
    editor(
      details,
      state,
      location.hash,
      () => id === epoch,
      async (body) => {
        if (id !== epoch) throw Error("再読込してください。");
        if (!online || localFirst.pendingEditStatus() !== "none") {
          throw Error("同期の結果を確認してから保存してください。");
        }
        if (
          !pendingWrite &&
          !localFirst.pendingConflicts() &&
          (location.hash === "#/budget" || location.hash === "#/take-home")
        ) {
          const edited = businessState(body);
          if (localFirst.applyEditorChange(displayedState, edited)) {
            displayedState = localFirst.currentState() ?? displayedState;
            return;
          }
        }
        if (localFirst.hasPendingEdits())
          throw Error("同期の結果を確認してから保存してください。");
        const selectedMonth = details.querySelector<HTMLInputElement>(
          'input[type="month"]',
        )?.value;
        if (activeRevision > editorBaseRevision) {
          const latest = currentSnapshot();
          const edited = businessState(body);
          if (
            location.hash === "#/budget" &&
            JSON.stringify(latest.budget) ===
              JSON.stringify(editorBaseState.budget) &&
            JSON.stringify(latest.budgetIncomePolicies) ===
              JSON.stringify(editorBaseState.budgetIncomePolicies) &&
            JSON.stringify(latest.incomeTargets) ===
              JSON.stringify(editorBaseState.incomeTargets) &&
            JSON.stringify(latest.links) ===
              JSON.stringify(editorBaseState.links) &&
            JSON.stringify(cashflowBusiness(latest.cashflow)) ===
              JSON.stringify(cashflowBusiness(editorBaseState.cashflow))
          ) {
            const mergedBeforeRefresh = {
              ...latest,
              budget: edited.budget,
              budgetIncomePolicies: edited.budgetIncomePolicies,
              incomeTargets: edited.incomeTargets,
              links: edited.links,
            };
            const todayJst = new Intl.DateTimeFormat("sv-SE", {
              timeZone: "Asia/Tokyo",
            }).format(new Date());
            const mergedState = refreshApprovedBudget(
              latest,
              mergedBeforeRefresh,
              todayJst,
              () => crypto.randomUUID(),
            );
            await submitWrite(
              "save",
              activeRevision,
              JSON.stringify(mergedState),
              selectedMonth,
            );
            return;
          }
          if (
            location.hash === "#/take-home" &&
            JSON.stringify(latest) === JSON.stringify(editorBaseState)
          ) {
            // Only the payroll already shown here was confirmed meanwhile.
            await submitWrite("save", activeRevision, body, selectedMonth);
            return;
          }
          // Non-mergeable concurrent revision drift: submit against editorBaseRevision
          // so Worker CAS returns 409 instead of silently rolling back peer changes.
          await submitWrite("save", editorBaseRevision, body, selectedMonth);
          return;
        }
        await submitWrite("save", editorBaseRevision, body, selectedMonth);
      },
      initialTakeHomeDetails,
      (plan) => {
        if (id !== epoch) return null;
        const held = () =>
          localFirst
            .currentState()
            ?.payrollPlans.find((candidate) => candidate.id === plan.id) ??
          null;
        /** The plan now held; null when the edit was refused and changed nothing. */
        const apply = (next: PayrollPlan, typedOver?: PayrollPlan) => {
          const before = JSON.stringify(held());
          localFirst.applyPayrollEdit(next, undefined, typedOver);
          const after = held();
          const shown = JSON.stringify(after);
          return shown === before && shown !== JSON.stringify(next)
            ? null
            : after;
        };
        const prevEmitted = lastEmittedPayrollPlans.get(plan.id);
        lastEmittedPayrollPlans.set(plan.id, structuredClone(plan));
        const latestPlan = localFirst
          .currentState()
          ?.payrollPlans.find((candidate) => candidate.id === plan.id);
        if (
          prevEmitted &&
          latestPlan &&
          JSON.stringify(latestPlan) !== JSON.stringify(prevEmitted)
        ) {
          const newlyChangedPaths = collectChangedLeafPaths(prevEmitted, plan);
          if (newlyChangedPaths.length === 0) return held();
          const mergedPlan: Record<string, unknown> = structuredClone(
            latestPlan,
          ) as unknown as Record<string, unknown>;
          for (const path of newlyChangedPaths) {
            writePath(mergedPlan, path, readPath(plan, path));
          }
          // Typed over what this screen showed, which is not the latest value.
          return apply(mergedPlan as unknown as PayrollPlan, prevEmitted);
        }
        return apply(plan);
      },
      {
        status: (planId) =>
          payrollWatch.pendingIds.has(planId)
            ? "pending"
            : isPayrollOutdated(payrollWatch, planId)
              ? "stale"
              : "synced",
        subscribe: (listener) => {
          payrollWatch.listener = listener;
        },
      },
      takeHomeDisplayMemory,
    );
    const source =
      location.hash === "#/budget"
        ? "budget"
        : location.hash === "#/payroll"
          ? "salary"
          : null;
    // Plan management ends the payroll screen, below the section added here.
    const planManagement = details.querySelector(".payroll-plan-management");
    if (source && online && pendingStatus === "none")
      editCashflowSource(details, state, source, (cashflow) => {
        if (id !== epoch) return;
        if (activeRevision > editorBaseRevision) {
          const latest = currentSnapshot();
          if (
            JSON.stringify(cashflowBusiness(latest.cashflow)) ===
            JSON.stringify(cashflowBusiness(editorBaseState.cashflow))
          ) {
            void save(
              "save",
              activeRevision,
              JSON.stringify({ ...latest, cashflow }),
            );
            return;
          }
          void save(
            "save",
            editorBaseRevision,
            JSON.stringify({ ...editorBaseState, cashflow }),
          );
          return;
        }
        void save(
          "save",
          editorBaseRevision,
          JSON.stringify({ ...currentSnapshot(), cashflow }),
        );
      });
    if (planManagement) details.append(planManagement);
    return;
  }
  if (location.hash === "#/repayment-plans") {
    const id = epoch;
    const repaymentBaseRevision = current.revision;
    const repaymentBaseState = state;
    showRepaymentPlans(
      details,
      state,
      editable
        ? (cashflow) => {
            if (id !== epoch) return;
            if (activeRevision > repaymentBaseRevision) {
              const latest = currentSnapshot();
              if (
                JSON.stringify(cashflowBusiness(latest.cashflow)) ===
                JSON.stringify(cashflowBusiness(repaymentBaseState.cashflow))
              ) {
                void save(
                  "save",
                  activeRevision,
                  JSON.stringify({ ...latest, cashflow }),
                );
                return;
              }
              void save(
                "save",
                repaymentBaseRevision,
                JSON.stringify({ ...repaymentBaseState, cashflow }),
              );
              return;
            }
            void save(
              "save",
              repaymentBaseRevision,
              JSON.stringify({ ...currentSnapshot(), cashflow }),
            );
          }
        : null,
    );
    return;
  }
  if (location.hash === "#/nisa-plans") {
    const id = epoch;
    const nisaBaseRevision = current.revision;
    const nisaBaseState = state;
    showNisaSimulator(details, () => {
      formalHeading.focus({ preventScroll: true });
      formalHeading.scrollIntoView({ block: "start" });
    });
    const formalHeading = add("h2", "正式なNISA計画");
    formalHeading.className = "nisa-formal-heading";
    formalHeading.tabIndex = -1;
    showNisaPlans(
      details,
      state,
      editable
        ? (next) => {
            if (id !== epoch) return;
            if (activeRevision > nisaBaseRevision) {
              const latest = currentSnapshot();
              const membersChangedLocally =
                JSON.stringify(next.members) !==
                JSON.stringify(nisaBaseState.members);
              let mergedMembers = latest.members;
              let membersMergeable = true;
              if (membersChangedLocally) {
                if (
                  JSON.stringify(latest.members) ===
                  JSON.stringify(nisaBaseState.members)
                ) {
                  mergedMembers = next.members;
                } else {
                  mergedMembers = latest.members.map((latestMember) => {
                    const baseMember = nisaBaseState.members.find(
                      (m) => m.id === latestMember.id,
                    );
                    const nextMember = next.members.find(
                      (m) => m.id === latestMember.id,
                    );
                    if (!baseMember || !nextMember) return latestMember;
                    if (nextMember.birthDate !== baseMember.birthDate) {
                      if (latestMember.birthDate !== baseMember.birthDate) {
                        membersMergeable = false;
                        return latestMember;
                      }
                      return {
                        ...latestMember,
                        birthDate: nextMember.birthDate,
                      };
                    }
                    return latestMember;
                  });
                }
              }
              const canMergeNisa =
                JSON.stringify(cashflowBusiness(latest.cashflow)) ===
                  JSON.stringify(cashflowBusiness(nisaBaseState.cashflow)) &&
                membersMergeable;
              if (canMergeNisa) {
                void save(
                  "save",
                  activeRevision,
                  JSON.stringify({
                    ...latest,
                    cashflow: next.cashflow,
                    ...(membersChangedLocally
                      ? { members: mergedMembers }
                      : {}),
                  }),
                );
                return;
              }
              void save("save", nisaBaseRevision, JSON.stringify(next));
              return;
            }
            void save("save", nisaBaseRevision, JSON.stringify(next));
          }
        : null,
    );
    return;
  }
  if (location.hash === "#/savings") {
    const id = epoch;
    const savingsBaseRevision = current.revision;
    const savingsBaseState = state;
    showSavings(
      details,
      state,
      editable
        ? (scenario) => {
            if (id !== epoch) return;
            if (activeRevision > savingsBaseRevision) {
              const latest = currentSnapshot();
              if (
                JSON.stringify(latest.savingsScenarios) ===
                JSON.stringify(savingsBaseState.savingsScenarios)
              ) {
                void save(
                  "save",
                  activeRevision,
                  JSON.stringify({
                    ...latest,
                    savingsScenarios: [scenario],
                  }),
                );
                return;
              }
              void save(
                "save",
                savingsBaseRevision,
                JSON.stringify({
                  ...savingsBaseState,
                  savingsScenarios: [scenario],
                }),
              );
              return;
            }
            void save(
              "save",
              savingsBaseRevision,
              JSON.stringify({
                ...currentSnapshot(),
                savingsScenarios: [scenario],
              }),
            );
          }
        : null,
      editable
        ? (cashflow, scenario) => {
            if (id !== epoch) return;
            const trackLink = !!(
              cashflow.link?.sources?.length ||
              state.cashflow?.link?.sources?.length
            );
            if (activeRevision > savingsBaseRevision) {
              const latest = currentSnapshot();
              const canMergeSavings =
                JSON.stringify(cashflowBusiness(latest.cashflow)) ===
                  JSON.stringify(cashflowBusiness(savingsBaseState.cashflow)) &&
                JSON.stringify(latest.savingsScenarios) ===
                  JSON.stringify(savingsBaseState.savingsScenarios);
              if (canMergeSavings) {
                void save(
                  "save",
                  activeRevision,
                  JSON.stringify({
                    ...latest,
                    cashflow,
                    savingsScenarios: [scenario],
                  }),
                  trackLink,
                );
                return;
              }
              void save(
                "save",
                savingsBaseRevision,
                JSON.stringify({
                  ...savingsBaseState,
                  cashflow,
                  savingsScenarios: [scenario],
                }),
                trackLink,
              );
              return;
            }
            void save(
              "save",
              savingsBaseRevision,
              JSON.stringify({
                ...currentSnapshot(),
                cashflow,
                savingsScenarios: [scenario],
              }),
              trackLink,
            );
          }
        : null,
      editable
        ? async (month, value) => {
            if (id !== epoch) return;
            const latest = currentSnapshot();
            const memberId = savingsFor(state)[0].memberId;
            if (savingsFor(latest)[0].memberId !== memberId)
              throw Error("対象者を確認してください。");
            localFirst.applyStateEdit(
              changeActual(latest, memberId, month, value),
              "blur-or-leave",
            );
            await localFirst.flushNow();
            if (id === epoch) refreshSavings();
          }
        : null,
      localFirst.hasPendingEdits(),
      () => {
        if (id === epoch && savingsRefreshDeferred) refreshSavings();
      },
    );
    return;
  }
  const homeBaseRevision = current.revision;
  for (const member of state.members) {
    add("p", member.displayName);
    if (editable) {
      const name = add("input");
      name.value = member.displayName;
      name.setAttribute("aria-label", member.displayName + "の表示名");
      button("表示名を保存", () => {
        if (activeRevision > homeBaseRevision) {
          const latest = currentSnapshot();
          const latestMember = latest.members.find((m) => m.id === member.id);
          if (latestMember && latestMember.displayName === member.displayName) {
            return save(
              "save",
              activeRevision,
              JSON.stringify(
                reduceState(latest, {
                  type: "rename-member",
                  memberId: member.id,
                  displayName: name.value,
                }),
              ),
            );
          }
          // Concurrent rename on the same member: submit against homeBaseRevision so Worker CAS returns 409.
          return save(
            "save",
            homeBaseRevision,
            JSON.stringify(
              reduceState(state, {
                type: "rename-member",
                memberId: member.id,
                displayName: name.value,
              }),
            ),
          );
        }
        return save(
          "save",
          homeBaseRevision,
          JSON.stringify(
            reduceState(currentSnapshot(), {
              type: "rename-member",
              memberId: member.id,
              displayName: name.value,
            }),
          ),
        );
      });
    }
  }
  const inventory = migrationInventory(state);
  add(
    "p",
    "確定月 " + String(inventory.確定月) + " ・ 訂正 " + String(inventory.訂正),
  );
  const summary = add("details");
  const label = document.createElement("summary");
  label.textContent = "確定した全項目を見る";
  const data = document.createElement("pre");
  data.textContent = JSON.stringify(state, null, 2);
  summary.append(label, data);
  if (!online) return;
  // The same control as before; on an explicit press it also resumes a halted
  // result lookup.
  button("再読込", async () => {
    await localFirst.resumeOperationCheck();
    await load();
  });
  if (stale) return;
  if (current.history.length) {
    add("p", "復元すると現在の内容も履歴に残ります。");
    const list = add("select");
    list.setAttribute("aria-label", "復元する版");
    for (const revision of current.history)
      list.add(new Option("確定版 " + String(revision), String(revision)));
    button("選択した版を復元", () => {
      const impact = [
        state.cashflow?.link ? "返済計画と収支連携" : "",
        state.cashflow?.nisaLink || state.cashflow?.nisaPlans?.length
          ? "NISA計画、現金・評価の連携"
          : "",
      ].filter(Boolean);
      const restoreImpact = impact.length
        ? "\n" +
          impact.join("、") +
          "が復元先の内容に置き換わります。連携のない版へ戻すと現在の連携は解除されます。"
        : "";
      if (
        confirm(
          "版 " +
            list.value +
            " を新しい確定版として保存しますか？" +
            restoreImpact,
        )
      )
        return save("restore", homeBaseRevision, list.value);
      return load();
    });
  }
}
// Edge can misreport connectivity after a cached navigation or a network
// transition. Check the origin before reading a local copy in either case.
let cachedStart = document.documentElement.hasAttribute("data-offline-shell");
let retry: number | undefined;
let pendingProbe: Promise<boolean> | undefined;
onRevoke(() => {
  const alreadyRevoked = isAuthRevoked();
  clearSyncMeta();
  if (!alreadyRevoked) {
    clear("端末内の副本を消去しています。", true);
  }
  void localFirst.revokeAndClearLocal();
});
function checkShell() {
  // Concurrent pageshow, online and hash changes share one decision.
  return (pendingProbe ??= probeShell().finally(() => {
    pendingProbe = undefined;
  }));
}
async function probeShell() {
  const denied = guardDenial(localStorage);
  let response: Response;
  try {
    // HEAD bypasses the service worker's static GET cache.
    response = await fetch("/sw.js", {
      method: "HEAD",
      cache: "no-store",
      redirect: "manual",
      mode: "same-origin",
    });
  } catch (e) {
    if (e instanceof TypeError) return false;
    throw e;
  }
  const type = response.headers.get("Content-Type");
  if (
    response.status === 401 ||
    response.status === 403 ||
    response.type === "opaqueredirect" ||
    (response.ok && type?.includes("text/html"))
  )
    await denied();
  if (!response.ok || !type?.includes("javascript"))
    throw Error("認証を確認できないため表示できません。");
  cachedStart = false;
  return true;
}
// The message, and the empty marker of an older worker without a start time.
const navigationDenial = "pfp-private-revoked-v1";
// Entries "/<start time>/<id>" written by tools/web-worker.mjs.
const navigationDenials = "pfp-private-revoked-v2";
const unrecordedDenial = "pfp-private-revoked-unrecorded";
// A refused navigation erases the copy unless it predates the session in use.
// The worker records the denial before it notifies the tabs, so a missing
// entry means that another tab has already handled it, unless the worker
// reports that it could not record it.
async function settleDenials(message?: unknown) {
  const shell = document.documentElement.getAttribute("data-revoked-shell");
  document.documentElement.removeAttribute("data-revoked-shell");
  let denied =
    message === unrecordedDenial ||
    // An older worker leaves the attribute empty.
    (shell !== null &&
      !predatesSession(localStorage, shell ? Number(shell) : NaN));
  let legacy = false;
  let cache: Cache | undefined;
  let entries: readonly Request[] = [];
  try {
    legacy = await caches.has(navigationDenial);
    denied ||= legacy;
    if (await caches.has(navigationDenials)) {
      cache = await caches.open(navigationDenials);
      entries = await cache.keys();
    }
    denied ||= entries.some(
      ({ url }) =>
        !predatesSession(
          localStorage,
          Number(new URL(url).pathname.split("/")[1]),
        ),
    );
  } catch (e) {
    // A reported denial whose start time is unreadable erases. Without any
    // report, stay hidden: the records are still there for the next launch.
    if (!denied && message === undefined) throw e;
    denied = true;
  }
  const settle = async () => {
    for (const entry of entries) await cache?.delete(entry);
    if (legacy) await caches.delete(navigationDenial);
  };
  if (denied) {
    await forget(localStorage);
    // A record that cannot be removed only erases again.
    await settle().catch(() => undefined);
    throw new Revoked("認証を確認できないため副本を消去しました。");
  }
  await settle();
}
async function load(
  optIn?: { selected: string | null },
  reachable = false,
  initialMonth?: string,
  resume?: PendingWrite,
  openTakeHomePlans?: ReadonlySet<string>,
) {
  window.clearTimeout(retry);
  const id = clear("接続を確認しています。");
  updateNavCurrent();
  element("h1").textContent = navEntries.get(location.hash)?.label ?? "ホーム";
  try {
    if ("serviceWorker" in navigator) {
      await settleDenials();
      if (id !== epoch) return;
    }
    const connected =
      reachable || (!cachedStart && navigator.onLine) || (await checkShell());
    if (id !== epoch) return;
    if (!connected) {
      viewingOffline = true;
      const copy = await readLatest(localStorage);
      if (id !== epoch) return;
      setStatus(
        copy ? "オフライン・閲覧のみ" : "オフライン用の副本はありません。",
        true,
      );
      if (copy) await display(copy, false);
      // A failed background check must not replace the open read-only details.
      const watchConnection = async () => {
        if (id !== epoch) return;
        try {
          const restored = await checkShell();
          if (id !== epoch) return;
          if (restored) await load(undefined, true);
          else schedule();
        } catch (e) {
          report(id, e);
        }
      };
      function schedule() {
        retry = window.setTimeout(() => void watchConnection(), 1500);
      }
      schedule();
      return;
    }
    const expected = localStorage.getItem(invalidation);
    if (optIn && expected !== optIn.selected)
      throw Error("端末設定が変更されました。再読込してください。");
    const startedAt = Date.now();
    const readMark = localFirst.readMark();
    const current = await exchange(localStorage);
    if (id !== epoch) return;
    establish(localStorage, expected, startedAt);
    authRevoked = false;
    const awaiting = pendingWrite;
    const matched = !awaiting || (!!current && matches(current, awaiting));
    // A newer version rules out a future write against the old base, but
    // cannot establish the outcome of the pending operation.
    const resumed =
      !matched &&
      resume === awaiting &&
      awaiting.requestFinished &&
      !!current &&
      current.revision >= awaiting.revision;
    if (!matched && awaiting.draft && !resumed) {
      showPending(awaiting);
      return;
    }
    signOutBtn.hidden = false;
    signOutBtn.disabled = false;
    signOutBtn.onclick = () => {
      signOutBtn.disabled = true;
      clearSyncMeta();
      clear("サインアウト中");
      void Promise.all([forget(localStorage), localFirst.revokeAndClearLocal()])
        .then(([, cleared]) => {
          if (!cleared) {
            showRevokedResult(
              "サインアウト時に端末内データの消去を完了できませんでした。再読込して確認してください。",
            );
            return;
          }
          location.replace("/cdn-cgi/access/logout");
        })
        .catch((e: unknown) => {
          fail(e);
        });
    };
    if (!current) {
      if (localStorage.getItem(key)) throw Error("保存先が一致しません。");
      status.textContent = "初回取込";
      choose();
      return;
    }
    const copy = { current, syncedAt: new Date().toISOString() };
    await remember(localStorage, copy, expected, !!optIn);
    if (id !== epoch) return;
    if (pendingWrite === awaiting) pendingWrite = undefined;
    if (awaiting && matched)
      void localFirst.reconcileServerState(
        current.revision,
        businessState(current.payload),
        readMark,
        false,
        current.operation,
      );
    setStatus(
      resumed
        ? "最新版を表示しました。前の保存結果は確認できていません。"
        : matched
          ? "確定済み"
          : unconfirmed,
      !matched || resumed,
    );
    await display(
      copy,
      true,
      initialMonth ??
        (awaiting?.route === location.hash ? awaiting.initialMonth : undefined),
      awaiting?.route === location.hash
        ? awaiting.openTakeHomePlans
        : openTakeHomePlans,
      readMark,
    );
  } catch (e) {
    if (id === epoch && pendingWrite && !(e instanceof Revoked))
      showPending(pendingWrite);
    else report(id, e);
  }
}
window.addEventListener("hashchange", () => {
  if (location.hash !== "#/take-home")
    takeHomeDisplayMemory = createTakeHomeDisplayMemory();
});
for (const event of ["online", "offline", "hashchange", "pageshow"])
  window.addEventListener(event, () => {
    if (event === "online" || event === "hashchange")
      void localFirst.flushNow();
    void load();
  });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void localFirst.flushNow();
  else void localFirst.flushNow();
});
window.addEventListener("pagehide", () => {
  // Leaving the page ends the confirmations, also when Back restores it.
  takeHomeDisplayMemory = createTakeHomeDisplayMemory();
  void localFirst.flushNow();
  window.clearTimeout(retry);
  clear("");
});
window.addEventListener("storage", (e) => {
  if (
    e.key === invalidation ||
    e.key === null ||
    (e.key === key && !e.newValue)
  ) {
    if (isAuthRevoked()) return;
    clearSyncMeta();
    const revokeEpoch = clear(
      "端末設定が変更されました。再読込してください。",
      true,
    );
    button("再読込", load);
    void localFirst.revokeAndClearLocal().then((cleared) => {
      if (!cleared && revokeEpoch === epoch) {
        showRevokedResult(
          "端末設定が変更されましたが、端末内データの消去を完了できませんでした。再読込して確認してください。",
        );
      }
    });
    return;
  }
  // Only an offline view depends on a changed copy. Authenticated tabs
  // must not fetch again in response to one another's sync timestamps.
  if (e.key === key && viewingOffline) void load();
});
if ("serviceWorker" in navigator)
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data === navigationDenial || event.data === unrecordedDenial)
      void settleDenials(event.data).catch((e: unknown) => fail(e));
  });
if ("serviceWorker" in navigator)
  void navigator.serviceWorker.register("/sw.js").catch(() => {
    add("p", "オフライン起動を準備できませんでした。");
  });
