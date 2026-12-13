import {
  previewMigration,
  type MigrationSource,
  type migrationInventory,
} from "../data/migration-preview";

// The operator selects one profile/entry explicitly. Keep this separate from
// normal startup, restore and the future cutover transaction.
export function migrationSelection() {
  let used = false;
  return async (
    source: MigrationSource,
    expected: ReturnType<typeof migrationInventory>,
    ask: (message: string) => boolean = (message) => window.confirm(message),
  ) => {
    if (used) throw new Error("移行元は選択済みです。");
    used = true;
    const preview = await previewMigration(source);
    if (
      !ask(
        preview.display + "\n旧正本の対象数・月末履歴・有効版と一致しますか？",
      )
    ) {
      preview.cancel();
      return null;
    }
    return preview.confirm(expected);
  };
}
