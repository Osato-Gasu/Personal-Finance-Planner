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
function render(action?: "enable" | "disable") {
  clear();
  const settings = location.hash === "#/device";
  if (!settings && location.hash !== "#/")
    history.replaceState(null, "", "/#/");
  element("h1").textContent = settings ? "端末設定" : "ホーム";
  try {
    const view = resolveView(session, navigator.onLine, localStorage, action);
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
for (const event of ["hashchange", "online", "offline", "pageshow", "storage"])
  window.addEventListener(event, () => render());
window.addEventListener("pagehide", clear);
render();
if ("serviceWorker" in navigator)
  void navigator.serviceWorker.register("/sw.js").catch(() => {
    paragraph("オフライン起動を準備できませんでした。");
  });
