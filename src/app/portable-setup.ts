import {
  activateRecovery,
  initializePortable,
  maxPortableArchiveBytes,
  PortableConflictError,
  verifyRecovered,
  type Ledger,
  oldBackup,
  oldPortableBytes,
  portableEntry,
  prepareCutover,
  readCutoverRecord,
} from "../data/portable-storage";
import type { BackupDownload } from "../modules/settings/settings-view";

export function showPortableSetup(
  win: Window,
  document: Document,
  root: HTMLElement,
  challenge: string,
  download: BackupDownload,
  onReady: () => void,
): void {
  const node = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    return el;
  };
  const entry = portableEntry(win.location.href);
  const main = node("main");
  main.className = "app-shell";
  const alert = node(
    "p",
    "新版の保存を確認できないため、通常操作を停止しています。以前に新版を使用した場合、または不明の場合は、別の確認済み領域へ完全アーカイブで復旧してください。",
  );
  alert.setAttribute("role", "alert");
  main.append(
    node("h1", "暮らしと資産プランナー"),
    alert,
    node(
      "p",
      "旧版の全タブを閉じ、切替後は旧版を開いて編集しないでください。空に見える保存領域も、初回利用の証明ではありません。",
    ),
    node(
      "p",
      "運航側がブラウザー領域・パス・旧保存・保全を照合した切替記録が必要です。新版の保存が消失しても事前に検出できるとは限りません。",
    ),
  );
  const challengeText = node("output", challenge);
  challengeText.id = "portable-cutover-challenge";
  main.append(node("p", "この画面だけで使える切替確認番号"), challengeText);
  const status = node("p");
  const report = (message: string, failure = false) => {
    status.setAttribute("role", failure ? "alert" : "status");
    status.textContent = message;
  };
  const inspect = node("button", "この領域の切替前保存を照合");
  const record = node("input");
  record.type = "file";
  record.accept = "application/json,.json";
  const recordLabel = node("label", "運航側の切替記録");
  recordLabel.append(record);
  const archive = node("input");
  archive.type = "file";
  archive.accept = "application/json,.json";
  const archiveLabel = node("label", "完全復旧用アーカイブ（復旧の場合のみ）");
  archiveLabel.append(archive);
  const verify = node("button", "切替記録・保全を検証");
  const confirmed = node("input");
  confirmed.type = "checkbox";
  const confirmLabel = node(
    "label",
    "運航側と確認した専用領域です。旧版と元の新版を編集せず、必要な保全を済ませました",
  );
  confirmLabel.prepend(confirmed);
  const commit = node("button", "確認して切り替える");
  const actions = node("section");
  const verified = node("p");
  let commitVerified: (() => Promise<void>) | undefined;
  let working = false;
  const update = () => {
    inspect.disabled = record.disabled = archive.disabled = working;
    verify.disabled = working || !record.files?.[0];
    confirmed.disabled = working || !commitVerified;
    commit.disabled = working || !commitVerified || !confirmed.checked;
  };
  const clear = () => {
    commitVerified = undefined;
    confirmed.checked = false;
    verified.textContent = "";
    update();
  };
  const guarded = async (run: () => Promise<void>) => {
    if (working) return;
    working = true;
    update();
    try {
      await run();
    } catch (error) {
      if (error instanceof PortableConflictError) {
        report(error.message, true);
        return;
      }
      report(
        "検証または切替に失敗しました。既存データは変更していません。領域・パスと保全を運航側に確認してください。以前の新版利用が不明なら復旧を選んでください。",
        true,
      );
    } finally {
      working = false;
      update();
    }
  };
  inspect.addEventListener("click", () => {
    clear();
    void guarded(async () => {
      const source = oldPortableBytes(win.localStorage);
      const backup = await oldBackup(win.crypto, source, entry);
      actions.replaceChildren();
      const raw = node("button", "復旧用の旧保存元記録を保存");
      raw.addEventListener("click", () => {
        void Promise.resolve()
          .then(() => download(backup.bytes, "portable-old-records.json"))
          .catch(() => report("元記録を保存できませんでした。", true));
      });
      actions.append(raw);
      const state = backup.state;
      if (state !== null) {
        const save = node("button", "この場所の切替前実効 JSON を保存");
        save.addEventListener("click", () => {
          void Promise.resolve()
            .then(() => download(state, "portable-before-cutover.json"))
            .catch(() => report("実効 JSON を保存できませんでした。", true));
        });
        actions.append(save);
      }
      report("対象パス識別子 " + entry + " ／旧保存 SHA-256 " + backup.sha256);
    });
  });
  archive.addEventListener("change", clear);
  record.addEventListener("change", clear);
  confirmed.addEventListener("change", update);
  verify.addEventListener("click", () => {
    clear();
    void guarded(async () => {
      const file = record.files?.[0];
      if (!file || file.size > 16_384) throw new Error("invalid record");
      const authorization = readCutoverRecord(
        await file.text(),
        entry,
        challenge,
      );
      const source = oldPortableBytes(win.localStorage);
      const candidateArchive = archive.files?.[0];
      if (candidateArchive && candidateArchive.size > maxPortableArchiveBytes)
        throw new Error("archive too large");
      const prepared = await prepareCutover(
        win.crypto,
        authorization,
        source,
        await candidateArchive?.text(),
      );
      verified.textContent =
        {
          create: "確認済み空領域に新規作成",
          migrate: "未切替と確認した旧保存から一方向に移行",
          restore: "確認済みの別の空領域で完全復旧",
        }[authorization.mode] +
        " ／確定世代 " +
        String(prepared.revision);
      commitVerified = async () => {
        await initializePortable(
          win.indexedDB,
          prepared,
          win.localStorage,
          source,
        );
        onReady();
      };
      report(
        "切替候補を検証しました。旧版と元の領域の編集を止めたことを確認してください。",
      );
    });
  });
  commit.addEventListener("click", () => {
    const action = commitVerified;
    if (!action || !confirmed.checked) return;
    clear();
    void guarded(action);
  });
  main.append(
    inspect,
    actions,
    recordLabel,
    archiveLabel,
    verify,
    verified,
    confirmLabel,
    commit,
    status,
  );
  update();
  root.replaceChildren(main);
}

export async function showRecoveryVerification(
  win: Window,
  document: Document,
  root: HTMLElement,
  db: IDBDatabase,
  ledger: Ledger,
  startup: string,
  onReady: () => void,
): Promise<void> {
  const main = document.createElement("main");
  main.className = "app-shell";
  const h = document.createElement("h1");
  h.textContent = "完全復旧の照合";
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.textContent = "この領域は照合中です。通常操作・保存はできません。";
  main.append(h, status);
  root.replaceChildren(main);
  if (ledger.recovery?.startup === startup) {
    const restart = document.createElement("p");
    restart.textContent =
      "復旧用の記録を確定しました。ブラウザーを終了し、同じ専用プロファイルからこのファイルを開き直してください。";
    main.append(restart);
    db.close();
    return;
  }
  try {
    await verifyRecovered(win.crypto, ledger, startup);
  } catch {
    db.close();
    status.setAttribute("role", "alert");
    status.textContent =
      "復旧後の照合に失敗しました。通常編集は停止しており、完全アーカイブを確認してください。";
    return;
  }
  const result = document.createElement("p");
  result.textContent =
    "復旧した確定世代 " +
    String(ledger.revision) +
    "・対象数 " +
    String(Object.keys(ledger.paths).length) +
    "・退避と消費状態の一致を確認しました。元の新版領域を編集先から外し、この復旧先だけを使用してください。";
  const file = document.createElement("input");
  file.type = "file";
  file.accept = "application/json,.json";
  const label = document.createElement("label");
  label.textContent = "照合する完全アーカイブ";
  label.append(file);
  const approval = document.createElement("input");
  approval.type = "checkbox";
  const approvalLabel = document.createElement("label");
  approvalLabel.textContent =
    "ブラウザーを再起動し、復旧点を確認して元の領域を編集先から外しました";
  approvalLabel.prepend(approval);
  const button = document.createElement("button");
  button.textContent = "復旧照合を完了して編集を開始";
  const update = () => {
    button.disabled = !file.files?.[0] || !approval.checked;
  };
  file.addEventListener("change", update);
  approval.addEventListener("change", update);
  button.addEventListener("click", () => {
    const selected = file.files?.[0];
    if (!selected || !approval.checked) return;
    file.disabled = approval.disabled = button.disabled = true;
    void (async () => {
      if (selected.size > maxPortableArchiveBytes)
        throw new Error("archive too large");
      await activateRecovery(
        db,
        win.crypto,
        ledger,
        startup,
        await selected.text(),
      );
      db.close();
      onReady();
    })().catch(() => {
      status.setAttribute("role", "alert");
      status.textContent =
        "復旧アーカイブまたは確定世代が一致しません。通常編集は開始していません。";
      file.disabled = approval.disabled = false;
      update();
    });
  });
  main.append(result, label, approvalLabel, button);
  update();
}
