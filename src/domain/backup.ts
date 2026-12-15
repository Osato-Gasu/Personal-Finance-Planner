import type { BackupMetadata } from "./state";

const DAY_MS = 86_400_000;

// 保存済み文字列の暦日を使い、時差による日付の繰り上げ・繰り下げを避ける。
function writtenDayMs(timestamp: string): number {
  return Date.parse(timestamp.slice(0, 10) + "T00:00:00.000Z");
}

export interface BackupReminder {
  due: boolean;
  message: string;
}

export function selectBackupReminder(
  metadata: Readonly<BackupMetadata>,
  referenceDate: string,
): BackupReminder {
  const referenceMs = Date.parse(`${referenceDate}T00:00:00.000Z`);
  if (
    !Number.isFinite(referenceMs) ||
    referenceDate.startsWith("0000-") ||
    new Date(referenceMs).toISOString().slice(0, 10) !== referenceDate
  )
    throw new Error("referenceDate is invalid");
  const dismissedMs =
    metadata.reminderDismissedUntil === null
      ? null
      : writtenDayMs(metadata.reminderDismissedUntil);
  if (dismissedMs !== null && dismissedMs > referenceMs)
    return { due: false, message: "" };
  if (metadata.lastExportedAt === null)
    return {
      due: true,
      message:
        "バックアップをまだ保存していません。設定画面からJSONを保存してください。",
    };
  const exportedMs = writtenDayMs(metadata.lastExportedAt);
  const due =
    referenceMs - exportedMs >= metadata.reminderIntervalDays * DAY_MS;
  return {
    due,
    message: due
      ? `前回のバックアップから${String(metadata.reminderIntervalDays)}日以上経過しています。`
      : "",
  };
}
