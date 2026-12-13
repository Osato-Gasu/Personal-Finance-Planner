import "./style.css";
import { session } from "./session";
import { resolveView } from "./view";

function element(selector: string) {
  const node = document.querySelector<HTMLElement>(selector);
  if (!node) throw Error(selector);
  return node;
}
const status = element("#status");
const details = element("#details");
function paragraph(text: string) {
  const p = document.createElement("p");
  p.textContent = text;
  details.append(p);
}
function button(text: string, onClick: () => void) {
  const b = document.createElement("button");
  b.textContent = text;
  b.onclick = onClick;
  details.append(b);
}
function clear() {
  status.textContent = "";
  details.replaceChildren();
}
const cachedStart =
  session.synthetic &&
  document.documentElement.hasAttribute("data-offline-shell");
let connection: "checking" | "offline" | "resolved" = cachedStart
  ? "checking"
  : "resolved";
let blocked: "denied" | "unknown" | undefined;
function render(action?: "enable" | "disable") {
  clear();
  const settings = location.hash === "#/device";
  if (!settings && location.hash !== "#/")
    history.replaceState(null, "", "/#/");
  element("h1").textContent = settings ? "端末設定" : "ホーム";
  // Gate every render, including pageshow, storage and route changes.
  if (connection === "checking") {
    status.textContent = "接続を確認しています。";
    return;
  }
  try {
    const restriction = blocked;
    const view = resolveView(
      restriction
        ? { ...session, read: () => ({ state: restriction }) }
        : session,
      !!restriction || (connection === "resolved" && navigator.onLine),
      localStorage,
      action,
    );
    status.textContent = view.message;
    if (!settings && view.snapshot) {
      paragraph(
        "最終同期 " +
          view.snapshot.syncedAt +
          "（確定版 " +
          String(view.snapshot.revision) +
          "）",
      );
      paragraph(
        "残高 " + view.snapshot.balance.toLocaleString("ja-JP") + " 円",
      );
    }
    if (settings) {
      paragraph("オフライン閲覧 " + (view.enabled ? "オン" : "オフ"));
      if (view.enabled) button("無効化して副本を消去", () => render("disable"));
      else if (view.verified) {
        paragraph(
          "本人専用端末に限り、確定した内容を保存します。オフライン中は認証を取り消しても遠隔で消去できません。",
        );
        button("この端末で有効化", () => render("enable"));
      }
      if (view.verified && session.signOut)
        button("サインアウト", () => {
          session.signOut?.();
          render("disable");
        });
    }
  } catch {
    clear();
    status.textContent =
      "端末の保存領域を確認できません。消去の完了も確認できません。";
  }
}
// Edge may also omit the online event after a cached navigation.
// Only the synthetic build probes its own static origin, never a write endpoint.
let retry: number | undefined;
let probing = false;
async function checkConnection() {
  if (probing || connection === "resolved") return;
  probing = true;
  window.clearTimeout(retry);
  try {
    const response = await fetch("/sw.js", {
      cache: "no-store",
      redirect: "manual",
    });
    if (response.status === 401 || response.status === 403) blocked = "denied";
    else if (
      !response.ok ||
      !response.headers.get("Content-Type")?.includes("javascript")
    )
      blocked = "unknown";
    connection = "resolved";
  } catch {
    connection = "offline";
    retry = window.setTimeout(() => void checkConnection(), 1500);
  } finally {
    probing = false;
  }
  render();
}
void checkConnection();
window.addEventListener("online", () => {
  if (connection !== "resolved") {
    connection = "checking";
    void checkConnection();
  }
  render();
});
for (const event of ["hashchange", "offline", "pageshow", "storage"])
  window.addEventListener(event, () => render());
window.addEventListener("pagehide", clear);
render();
if ("serviceWorker" in navigator)
  void navigator.serviceWorker.register("/sw.js").catch(() => {
    paragraph("オフライン起動を準備できませんでした。");
  });
