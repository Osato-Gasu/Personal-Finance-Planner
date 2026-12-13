import { exactStorageInteger, numericField } from "../../app/numeric-input";
import { renderUnitStepSettings } from "../../app/numeric-step-view";
import type { Store } from "../../app/store";
import { commitPreparedImport } from "../../data/import-coordinator";
import {
  MAX_IMPORT_BYTES,
  STANDARD_JSON_SIZE_LIMIT_ERROR,
  type PreparedImport,
  type StorageRepository,
} from "../../data/storage-repository";
import { selectBackupReminder } from "../../domain/backup";
import {
  displayNameFromEditor,
  displayNameToEditor,
} from "../../domain/display-name";

export type BackupDownload = (
  contents: string,
  filename: string,
) => void | Promise<void>;

export async function saveBackup(
  repository: StorageRepository,
  store: Store,
  download: BackupDownload,
  now: () => string,
): Promise<{ historyRecorded: boolean }> {
  const at = now();
  const serialized = repository.export(structuredClone(store.getState()));
  await download(
    serialized,
    `personal-finance-planner-${at.slice(0, 10)}.json`,
  );
  try {
    await store.dispatchFromUi({ type: "record-export-success", at });
    return { historyRecorded: true };
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === STANDARD_JSON_SIZE_LIMIT_ERROR
    ) {
      return { historyRecorded: false };
    }
    throw error;
  }
}

interface Options {
  document: Document;
  store: Store;
  repository: StorageRepository;
  handoffBackup?: string | undefined;
  download: BackupDownload;
  now: () => string;
  getReferenceDate: () => string;
  requestRender: () => void;
}

function node<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  return result;
}

export function createSettingsRenderer(
  options: Options,
): (main: HTMLElement) => void {
  let prepared: PreparedImport | null = null;
  let selection = 0;
  let reading = false;
  let status = "";
  let isError = false;

  const report = (message: string, error = false): void => {
    status = message;
    isError = error;
    options.requestRender();
  };

  return (main): void => {
    const state = options.store.getState();
    if (status) {
      const message = node(options.document, "p", status);
      message.setAttribute("role", isError ? "alert" : "status");
      main.append(message);
    }

    renderUnitStepSettings(options.document, main);
    const profile = node(options.document, "section");
    profile.className = "settings-profiles";
    profile.append(node(options.document, "h3", "人物設定"));
    for (const member of state.members) {
      const form = node(options.document, "form");
      form.className = "form-grid compact";
      const label = node(
        options.document,
        "label",
        `${member.role === "self" ? "本人" : "相手"}の表示名`,
      );
      const input = node(options.document, "textarea");
      input.name = `member-name-${member.id}`;
      input.value = displayNameToEditor(member.displayName);
      input.required = true;
      input.rows = 3;
      let touched = false;
      input.addEventListener("input", () => {
        touched = true;
      });
      label.append(input);
      const save = node(options.document, "button", "表示名を保存");
      save.type = "submit";
      form.append(label, save);
      form.addEventListener("submit", (event) => {
        void (async () => {
          event.preventDefault();
          try {
            if (touched)
              await options.store.dispatchFromUi({
                type: "rename-member",
                memberId: member.id,
                displayName: displayNameFromEditor(input.value),
              });
            report("人物設定を保存しました。");
          } catch (error) {
            report(
              error instanceof Error
                ? error.message
                : "人物設定を保存できません。",
              true,
            );
          }
        })();
      });
      form.append(
        node(
          options.document,
          "p",
          "改行は\\r、\\nとして表示・編集します。\\は\\\\として保持します。",
        ),
      );
      profile.append(form);
    }
    main.append(profile);

    const backup = node(options.document, "section");
    backup.className = "settings-backup";
    backup.append(node(options.document, "h3", "バックアップ"));
    backup.append(
      node(
        options.document,
        "p",
        "このHTMLの保存先はファイルの場所ごとに分かれます。移動や改名前にJSONバックアップを保存し、新しい場所で復元してください。",
      ),
      node(
        options.document,
        "p",
        "復元は現在の保存データを置き換えます。候補の検証内容を確認してから実行してください。検証失敗や取消では現在のデータを変更しません。",
      ),
    );
    const reminder = selectBackupReminder(
      state.backup,
      options.getReferenceDate(),
    );
    backup.append(
      node(
        options.document,
        "p",
        reminder.due ? reminder.message : "バックアップ期限内です。",
      ),
    );
    backup.append(
      node(
        options.document,
        "p",
        `保存形式: schema version ${String(state.schemaVersion)}`,
      ),
    );
    backup.append(
      node(
        options.document,
        "p",
        `最終保存: ${state.backup.lastSuccessfulSaveAt ?? "未記録"}`,
      ),
    );
    backup.append(
      node(
        options.document,
        "p",
        `最終エクスポート: ${state.backup.lastExportedAt ?? "未実施"}`,
      ),
    );

    const exportButton = node(
      options.document,
      "button",
      "JSONバックアップを保存",
    );
    exportButton.addEventListener("click", () => {
      void (async () => {
        try {
          const result = await saveBackup(
            options.repository,
            options.store,
            options.download,
            options.now,
          );
          report(
            result.historyRecorded
              ? "JSONバックアップを保存しました。"
              : "JSONバックアップを保存しました。容量上限に達しているため、最終エクスポート日時の記録は更新していません。",
          );
        } catch (error) {
          report(
            error instanceof Error
              ? error.message
              : "バックアップを保存できません。",
            true,
          );
        }
      })();
    });
    backup.append(exportButton);
    if (options.handoffBackup !== undefined) {
      const contents = options.handoffBackup;
      const recovery = node(
        options.document,
        "button",
        "引き継ぎ時のバックアップを保存",
      );
      recovery.addEventListener("click", () => {
        void (async () => {
          try {
            await options.download(
              contents,
              "personal-finance-planner-handoff.json",
            );
            report("引き継ぎ時のバックアップを保存しました。");
          } catch {
            report("引き継ぎ時のバックアップを保存できません。", true);
          }
        })();
      });
      backup.append(recovery);
    }

    const reminderForm = node(options.document, "form");
    const intervalLabel = node(options.document, "label", "通知間隔（日）");
    const interval = node(options.document, "input");
    interval.type = "number";
    interval.name = "backup-reminder-days";
    interval.min = "1";
    interval.max = "365";
    interval.value = String(state.backup.reminderIntervalDays);

    const intervalSave = node(options.document, "button", "通知間隔を保存");
    intervalSave.type = "submit";
    reminderForm.append(
      numericField(
        {
          document: options.document,
          input: interval,
          key: "settings-backup-reminder",
          instance: "backup",
          isLocked: () => options.store.isWritePending(),
          label: "通知間隔",
        },
        intervalLabel,
      ),
      intervalSave,
    );
    reminderForm.addEventListener("submit", (event) => {
      void (async () => {
        event.preventDefault();
        try {
          const days = exactStorageInteger(interval.value, 1);
          if (days === null || days < 1 || days > 365)
            throw new Error("通知間隔は1〜365の整数で入力してください。");
          await options.store.dispatchFromUi({
            type: "set-backup-reminder-interval",
            days,
          });
          report("バックアップ通知間隔を保存しました。");
        } catch (error) {
          report(
            error instanceof Error
              ? error.message
              : "通知間隔を保存できません。",
            true,
          );
        }
      })();
    });
    const dismiss = node(options.document, "button", "7日間通知しない");
    dismiss.type = "button";
    dismiss.addEventListener("click", () => {
      void (async () => {
        const until = new Date(
          Date.parse(`${options.getReferenceDate()}T00:00:00.000Z`) +
            7 * 86_400_000,
        ).toISOString();
        try {
          await options.store.dispatchFromUi({
            type: "dismiss-backup-reminder",
            until,
          });
          report("バックアップ通知を7日間停止しました。");
        } catch (error) {
          report(
            error instanceof Error ? error.message : "保存できません。",
            true,
          );
        }
      })();
    });
    reminderForm.append(dismiss);
    backup.append(reminderForm);

    const importHeading = node(
      options.document,
      "h4",
      "JSONバックアップを復元",
    );
    const file = node(options.document, "input");
    file.type = "file";
    file.name = "backup-import";
    file.accept = "application/json,.json";
    file.addEventListener("change", () => {
      const selected = file.files?.[0];
      const current = ++selection;
      prepared = null;
      reading = selected !== undefined;
      report(reading ? "復元ファイルを読み込んでいます。" : "");
      if (!selected) return;
      void (async () => {
        try {
          if (selected.size > MAX_IMPORT_BYTES)
            throw new Error("import exceeds size limit");
          const bytes = await selected.arrayBuffer();
          if (current !== selection) return;
          prepared = options.repository.prepareImport(new Uint8Array(bytes));
          reading = false;
          report(
            `復元候補を検証しました。schema ${String(prepared.preview.schemaVersion)}、人物 ${String(prepared.preview.members.length)}件。確認後に復元してください。`,
          );
        } catch (error) {
          if (current !== selection) return;
          prepared = null;
          reading = false;
          report(
            error instanceof Error ? error.message : "JSONを検証できません。",
            true,
          );
        }
      })();
    });
    backup.append(importHeading, file);
    const current = selection;
    const cancel = node(options.document, "button", "復元をキャンセル");
    cancel.addEventListener("click", () => {
      if (current !== selection || (!reading && !prepared)) return;
      selection++;
      prepared = null;
      reading = false;
      report("復元をキャンセルしました。");
    });
    const candidate = prepared;
    if (candidate) {
      const preview = node(options.document, "div");
      preview.className = "import-preview";
      preview.append(
        node(
          options.document,
          "p",
          `確認: schema ${String(candidate.preview.schemaVersion)} / ${candidate.preview.members.map((member) => member.displayName).join("、")} / 月末実績 ${String(candidate.preview.monthEnds?.length ?? 0)}か月`,
        ),
        node(
          options.document,
          "p",
          "復元すると現在の保存をすべて置き換えます。履歴はマージしません。",
        ),
      );
      const confirm = node(options.document, "button", "確認して復元");
      confirm.addEventListener("click", () => {
        if (prepared !== candidate) return;
        void (async () => {
          try {
            confirm.disabled = cancel.disabled = file.disabled = true;
            await options.store.write(() => {
              if (prepared !== candidate)
                throw new Error(
                  "復元候補が変更されました。選び直してください。",
                );
              commitPreparedImport(
                options.repository,
                options.store,
                candidate,
              );
            });
            if (prepared !== candidate) return;
            prepared = null;
            report("バックアップを復元しました。");
          } catch (error) {
            if (prepared !== candidate) return;
            report(
              error instanceof Error
                ? error.message
                : "復元できません。既存データは変更していません。",
              true,
            );
          }
        })();
      });
      preview.append(confirm, cancel);
      backup.append(preview);
    } else if (reading) {
      backup.append(cancel);
    }
    main.append(backup);
  };
}
