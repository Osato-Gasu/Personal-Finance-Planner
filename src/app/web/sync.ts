import { pages, editor, openTakeHomeDetails } from "./editor";
import { LocalFirstController } from "./local-first/controller";
import "./style.css";
import "./savings.css";
import { showSavings } from "./savings-view";
import { showRepaymentPlans } from "./repayment-plans-view";
import { showNisaPlans } from "./nisa-plans-view";
import { editCashflowSource } from "./cashflow-sources-view";
import { emptyCashflow } from "../../domain/cashflow";
import { linkedPlan } from "../../domain/cashflow-projection";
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
  exchange,
  forget,
  invalidation,
  key,
  onRevoke,
  readLatest,
  remember,
  Revoked,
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
function placeSignOutButton() {
  if (desktopQuery.matches) {
    if (signOutBtn.parentElement !== navFooter) navFooter.append(signOutBtn);
  } else {
    if (signOutBtn.parentElement !== headerActions)
      headerActions.append(signOutBtn);
  }
}
desktopQuery.addEventListener("change", placeSignOutButton);

function setStatus(message: string, alert = false) {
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

const localFirst = new LocalFirstController({
  onEscalation: (event) => {
    console.error("[local-first escalation]", event);
    setStatus("同期を確認してください。", true);
  },
  onConflicts: (report) => {
    console.warn("[local-first conflict]", report.conflicts.length);
    setStatus("別端末と競合しています。", true);
  },
});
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
  editorLinks.get("#/month-end"),
].filter((link): link is HTMLAnchorElement => link !== undefined);
for (const link of trailingLinks) {
  link.classList.add("nav-secondary");
  const href = link.getAttribute("href") ?? "#/";
  registerNavLink(link, href, link.textContent);
}
const navLinksContainer = document.createElement("div");
navLinksContainer.className = "nav-links";
navLinksContainer.append(...coreLinks, ...trailingLinks);
nav.replaceChildren(navLinksContainer, navFooter);
placeSignOutButton();
const navType = (
  performance.getEntriesByType("navigation")[0] as
    PerformanceNavigationTiming | undefined
)?.type;
if ((!location.hash || location.hash === "#/") && navType !== "reload")
  history.replaceState(null, "", "#/payroll");

function updateNavCurrent() {
  const current = location.hash || "#/";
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
    const overview = selectOverview(state, today);
    const gross = yenSummary(overview.household.grossMonthlyYen);
    if (gross) values.set("#/payroll", "総支給 " + gross);
    const takeHome = yenSummary(overview.household.takeHomeMonthlyYen);
    if (takeHome) values.set("#/take-home", "手取り " + takeHome);
    const remain = yenSummary(overview.household.afterLivingExpenseYen);
    if (remain) values.set("#/budget", "余り " + remain);
    const nisa = yenSummary(overview.household.nisaContributionYen);
    if (nisa) values.set("#/nisa-plans", "積立 " + nisa);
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
  try {
    const confirmed = migrationInventory(state).確定月;
    if (confirmed > 0)
      values.set("#/month-end", "確定 " + String(confirmed) + "ヶ月");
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
function clear(message: string, alert = false) {
  ++epoch;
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
function fail(e: unknown) {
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
  if (pendingWrite === operation && (operation || id === epoch))
    await load(
      undefined,
      true,
      location.hash === route ? initialMonth : undefined,
    );
  if (operation && pendingWrite === operation) throw Error(unconfirmed);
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
    if (e instanceof Revoked) return e;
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
localFirst.subscribe(() => {
  const current = localFirst.currentState();
  if (current) updateNavSummaries(current);
});

function display(
  copy: Copy,
  online: boolean,
  initialMonth?: string,
  initialTakeHomeDetails?: ReadonlySet<string>,
) {
  const { current, syncedAt } = copy;
  const committedState = businessState(current.payload);
  void localFirst.reconcileServerState(current.revision, committedState);
  const state = localFirst.currentState() ?? committedState;
  updateNavSummaries(state);
  updateNavCurrent();
  syncMetaNode.textContent =
    new Date(syncedAt).toLocaleString("ja-JP", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }) +
    " ・ v" +
    String(current.revision);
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
  if (pages.some(([route]) => route === location.hash)) {
    if (!online) {
      add("p", "編集にはオンラインでの再認証が必要です。");
      return;
    }
    const id = epoch;
    editor(
      details,
      state,
      location.hash,
      () => id === epoch,
      async (body) => {
        if (id !== epoch) throw Error("再読込してください。");
        const selectedMonth = details.querySelector<HTMLInputElement>(
          'input[type="month"]',
        )?.value;
        await submitWrite("save", current.revision, body, selectedMonth);
      },
      initialMonth,
      initialTakeHomeDetails,
      (plan) => {
        if (id === epoch) localFirst.applyPayrollEdit(plan);
      },
    );
    const source =
      location.hash === "#/budget"
        ? "budget"
        : location.hash === "#/payroll"
          ? "salary"
          : null;
    if (source)
      editCashflowSource(details, state, source, (cashflow) => {
        if (id === epoch)
          void save(
            "save",
            current.revision,
            JSON.stringify({ ...state, cashflow }),
          );
      });
    return;
  }
  if (location.hash === "#/repayment-plans") {
    const id = epoch;
    showRepaymentPlans(
      details,
      state,
      online
        ? (cashflow) => {
            if (id === epoch)
              void save(
                "save",
                current.revision,
                JSON.stringify({ ...state, cashflow }),
              );
          }
        : null,
    );
    return;
  }
  if (location.hash === "#/nisa-plans") {
    const id = epoch;
    showNisaPlans(
      details,
      state,
      online
        ? (next) => {
            if (id === epoch)
              void save("save", current.revision, JSON.stringify(next));
          }
        : null,
    );
    return;
  }
  if (location.hash === "#/savings") {
    const id = epoch;
    showSavings(
      details,
      state,
      online
        ? (scenario) => {
            if (id !== epoch) return;
            void save(
              "save",
              current.revision,
              JSON.stringify({ ...state, savingsScenarios: [scenario] }),
            );
          }
        : null,
      online
        ? (cashflow, scenario) => {
            if (id === epoch)
              void save(
                "save",
                current.revision,
                JSON.stringify({
                  ...state,
                  cashflow,
                  savingsScenarios: [scenario],
                }),
                !!(
                  cashflow.link?.sources?.length ||
                  state.cashflow?.link?.sources?.length
                ),
              );
          }
        : null,
    );
    return;
  }
  for (const member of state.members) {
    add("p", member.displayName);
    if (online) {
      const name = add("input");
      name.value = member.displayName;
      name.setAttribute("aria-label", member.displayName + "の表示名");
      button("表示名を保存", () =>
        save(
          "save",
          current.revision,
          JSON.stringify(
            reduceState(state, {
              type: "rename-member",
              memberId: member.id,
              displayName: name.value,
            }),
          ),
        ),
      );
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
  button("再読込", load);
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
        return save("restore", current.revision, list.value);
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
  pendingWrite = undefined;
  signOutBtn.hidden = true;
  window.clearTimeout(retry);
  clear("端末内の副本を消去しています。", true);
});
function checkShell() {
  // Concurrent pageshow, online and hash changes share one decision.
  return (pendingProbe ??= probeShell().finally(() => {
    pendingProbe = undefined;
  }));
}
async function probeShell() {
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
  ) {
    await forget(localStorage);
    throw new Revoked("認証を確認できないため副本を消去しました。");
  }
  if (!response.ok || !type?.includes("javascript"))
    throw Error("認証を確認できないため表示できません。");
  cachedStart = false;
  return true;
}
const navigationDenial = "pfp-private-revoked-v1";
async function eraseAfterDenial() {
  await forget(localStorage);
  await caches.delete(navigationDenial);
  throw new Revoked("認証を確認できないため副本を消去しました。");
}
async function load(
  optIn?: { selected: string | null },
  reachable = false,
  initialMonth?: string,
  resume?: PendingWrite,
) {
  window.clearTimeout(retry);
  const id = clear("接続を確認しています。");
  updateNavCurrent();
  element("h1").textContent =
    location.hash === "#/device"
      ? "端末設定"
      : location.hash === "#/savings"
        ? "貯金シミュレーション"
        : location.hash === "#/repayment-plans"
          ? "返済計画"
          : location.hash === "#/nisa-plans"
            ? "NISA計画"
            : (pages.find(([route]) => route === location.hash)?.[1] ??
              "ホーム");
  try {
    if ("serviceWorker" in navigator) {
      const refused =
        document.documentElement.hasAttribute("data-revoked-shell") ||
        (await caches.has(navigationDenial));
      if (id !== epoch) return;
      if (refused) {
        document.documentElement.removeAttribute("data-revoked-shell");
        await eraseAfterDenial();
      }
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
      if (copy) display(copy, false);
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
    const current = await exchange(localStorage);
    if (id !== epoch) return;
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
      clear("サインアウト中");
      void forget(localStorage)
        .then(() => {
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
      );
    setStatus(
      resumed
        ? "最新版を表示しました。前の保存結果は確認できていません。"
        : matched
          ? "確定済み"
          : unconfirmed,
      !matched || resumed,
    );
    display(
      copy,
      true,
      initialMonth ??
        (awaiting?.route === location.hash ? awaiting.initialMonth : undefined),
      awaiting?.route === location.hash
        ? awaiting.openTakeHomePlans
        : undefined,
    );
  } catch (e) {
    if (id === epoch && pendingWrite && !(e instanceof Revoked))
      showPending(pendingWrite);
    else report(id, e);
  }
}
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
    fail(Error("端末設定が変更されました。再読込してください。"));
    return;
  }
  // Only an offline view depends on a changed copy. Authenticated tabs
  // must not fetch again in response to one another's sync timestamps.
  if (e.key === key && viewingOffline) void load();
});
if ("serviceWorker" in navigator)
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data === navigationDenial)
      void eraseAfterDenial().catch((e: unknown) => fail(e));
  });
if ("serviceWorker" in navigator)
  void navigator.serviceWorker.register("/sw.js").catch(() => {
    add("p", "オフライン起動を準備できませんでした。");
  });
