import { URL } from "node:url";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Stage a fresh pair. Only the operator replaces the badge targets after reconciliation.
export async function stageEntries(directory, origin, revision, confirmed) {
  const url = new URL(origin);
  if (
    url.protocol !== "https:" ||
    origin !== url.origin ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    confirmed !== true
  )
    throw Error("移行結果と接続先を照合してください。");
  await mkdir(directory);
  await writeFile(
    join(directory, "recovery.html"),
    '<!doctype html><html lang="ja"><meta charset="utf-8"><title>復旧専用</title><h1>復旧専用</h1><p>旧保存は保全されています。通常の編集は本人専用Webで行ってください。復旧時は元のアーカイブを保全し、運航と照合してください。</p><a href="' +
      url.origin +
      '/#/">本人専用Webを開く</a></html>',
    { flag: "wx" },
  );
  await writeFile(
    join(directory, "planner.url"),
    "[InternetShortcut]\r\nURL=" + url.origin + "/#/\r\n",
    { flag: "wx" },
  );
}
