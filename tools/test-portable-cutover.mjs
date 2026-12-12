import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rmdir,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import {
  attestProfileEndpoint,
  waitForProfileEndpoint,
} from "./portable-profile-proof.mjs";

const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const root = path.resolve(import.meta.dirname, "..");
const output = process.argv[2];
assert.equal(process.platform, "win32");
assert.ok(
  output && path.isAbsolute(output),
  "合成試験の親ディレクトリを絶対パスで指定してください。",
);
const fixture = await mkdtemp(path.join(output, "task087-"));
const html = path.join(fixture, "合成 テスト.html");
await copyFile(path.join(root, "Personal-Finance-Planner.html"), html);
const file = pathToFileURL(html).href;
const entry = "personal-finance-planner:file-state:v1:" + file;
const nav = (page) => page.getByRole("navigation", { name: "主要画面" });
const commit = (page) =>
  page.getByRole("button", { name: "確認して切り替える" });
const confirm = (page) =>
  page.getByRole("checkbox", { name: /確認した専用領域/ });
const challenge = (page) =>
  page.locator("#portable-cutover-challenge").textContent();
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const profileState = (page) =>
  page.evaluate(async () => ({
    databases: await globalThis.indexedDB.databases(),
    localStorage: { ...globalThis.localStorage },
  }));
let testExit = 1;
const processes = [];

function own(command, args, options) {
  const child = spawn(command, args, { ...options, windowsHide: true });
  const exited = once(child, "exit");
  exited.catch(() => {});
  processes.push({ child, exited });
  return child;
}

async function openLaunch(label) {
  const profile = path.join(fixture, label);
  const records = path.join(fixture, label + "-records");
  await mkdir(profile);
  await mkdir(records);
  const edgeProcess = own(
    edge,
    [
      "--user-data-dir=" + profile,
      "--remote-debugging-port=0",
      "--remote-debugging-address=127.0.0.1",
      "--no-first-run",
      "--no-default-browser-check",
      "--edge-skip-compat-layer-relaunch",
      "--disable-background-networking",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const ws = await waitForProfileEndpoint({
    read: () => readFile(path.join(profile, "DevToolsActivePort"), "utf8"),
    isRunning: () =>
      edgeProcess.exitCode === null && edgeProcess.signalCode === null,
    deadline: globalThis.performance.now() + 20_000,
    report: (details) => console.log(label, "Edge port", details),
  });
  await attestProfileEndpoint(ws, edgeProcess.pid);
  const browser = await chromium.connectOverCDP(ws, { timeout: 8000 });
  processes.at(-1).browser = browser;
  const context = browser.contexts()[0];
  context.setDefaultTimeout(30_000);
  const helper = own(
    process.execPath,
    [
      path.join(root, "tools/start-portable-cutover.mjs"),
      html,
      profile,
      records,
    ],
    {
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const stdout = readline.createInterface({ input: helper.stdout });
  const recordPath = new Promise((resolve, reject) => {
    stdout.once("line", (line) =>
      resolve(line.replace(/^発行先（この起動専用） /, "")),
    );
    stdout.once("close", () =>
      reject(new Error("ランチャーが発行先の出力前に終了")),
    );
  });
  const [page, target] = await Promise.all([
    context.waitForEvent("page", { timeout: 30_000 }),
    recordPath,
  ]);
  await page.waitForURL(
    (url) =>
      url.protocol === "file:" && url.hash.startsWith("#portable-cutover="),
  );
  await page
    .getByText("切替記録は未発行です（未確認）。", { exact: true })
    .waitFor();
  assert.equal(path.dirname(target), records);
  assert.match(path.basename(target), /^cutover-record-[a-f0-9-]+\.json$/);
  assert.equal(await page.getByLabel("運航側の切替記録").count(), 0);
  assert.equal(
    await page.getByRole("button", { name: "切替記録・保全を検証" }).count(),
    0,
  );
  const url = new globalThis.URL(page.url());
  const [port, token] = url.hash.slice("#portable-cutover=".length).split(".");
  const endpoint =
    "http://127.0.0.1:" +
    port +
    "/cutover/" +
    token +
    "/" +
    (await challenge(page));
  console.log(
    label,
    "起動・対象ファイル・未発行・手動選択なし",
    browser.version(),
  );
  return { context, page, target, endpoint };
}

function record(pageChallenge, overrides = {}) {
  return {
    format: "personal-finance-planner:cutover-record:v1",
    mode: "create",
    entry,
    challenge: pageChallenge,
    region: "synthetic-" + randomUUID(),
    issuedAt: new Date().toISOString(),
    sha256: sha256("{}"),
    ...overrides,
  };
}

async function publish(target, text) {
  const staged = target + ".tmp";
  await writeFile(staged, text, { flag: "wx" });
  await rename(staged, target);
}

const fetchStatus = async (url, origin = "null", method = "GET") => {
  const response = await globalThis.fetch(url, {
    method,
    headers: { Origin: origin },
    signal: globalThis.AbortSignal.timeout(3000),
  });
  await response.body?.cancel();
  return response.status;
};

try {
  const { context, page, target, endpoint } = await openLaunch("create");
  const empty = await profileState(page);
  assert.deepEqual(empty, { databases: [], localStorage: {} });
  const originalNumber = await challenge(page);
  const valid = record(originalNumber);
  await publish(
    path.join(path.dirname(target), "cutover-record-unrelated.json"),
    JSON.stringify(valid),
  );
  assert.equal(await fetchStatus(endpoint), 404);
  assert.equal(await fetchStatus(endpoint, "https://example.invalid"), 403);
  assert.equal(
    await fetchStatus(
      endpoint.replace(/\/cutover\/[^/]+\//, "/cutover/wrong/"),
    ),
    403,
  );
  assert.equal(await fetchStatus(endpoint, "null", "POST"), 405);
  await mkdir(target);
  assert.equal(await fetchStatus(endpoint), 422);
  await rmdir(target);
  await publish(target, "{");
  assert.equal(await fetchStatus(endpoint), 422);
  await publish(target, "x".repeat(16_385));
  assert.equal(await fetchStatus(endpoint), 422);
  await publish(target, JSON.stringify({ ...valid, challenge: randomUUID() }));
  assert.equal(await fetchStatus(endpoint), 422);
  await page.getByText(/切替記録を読み取れないか/).waitFor();
  assert.equal(await commit(page).isDisabled(), true);
  const wrongTarget = page.waitForResponse(
    (response) => response.url() === endpoint && response.status() === 200,
  );
  await publish(target, JSON.stringify({ ...valid, entry: entry + "-other" }));
  await wrongTarget;
  assert.equal(await commit(page).isDisabled(), true);
  assert.deepEqual(await profileState(page), empty);
  const second = await context.newPage();
  await second.goto(page.url(), { waitUntil: "commit" });
  await second.getByText(/別の画面用の起動/).waitFor();
  const secondNumber = await challenge(second);
  assert.notEqual(secondNumber, originalNumber);
  await second.reload({ waitUntil: "commit" });
  await second.getByText(/別の画面用の起動/).waitFor();
  assert.notEqual(await challenge(second), secondNumber);
  assert.equal(await commit(second).isDisabled(), true);
  await second.close();
  await publish(target, JSON.stringify({ ...valid, sha256: sha256("wrong") }));
  await page.getByText(/検証または切替に失敗しました/).waitFor();
  assert.equal(await commit(page).isDisabled(), true);
  assert.deepEqual(await profileState(page), empty);
  console.log(
    "別ファイル・不正な接続・読取不能・不正記録・別番号・別対象・別タブ・再読込の拒否",
  );

  await publish(target, "\ufeff" + JSON.stringify(valid));
  await page.getByText("運航側の切替記録を自動照合しました。").waitFor();
  assert.equal(await challenge(page), originalNumber);
  assert.equal(await commit(page).isDisabled(), true);
  assert.deepEqual(await profileState(page), empty);
  await confirm(page).check();
  assert.equal(await commit(page).isEnabled(), true);
  assert.deepEqual(await profileState(page), empty);

  const oldKey = "personal-finance-planner:state:v10";
  const oldBytes = "synthetic legacy bytes changed after verification";
  await page.evaluate(
    ([key, bytes]) => globalThis.localStorage.setItem(key, bytes),
    [oldKey, oldBytes],
  );
  const inspect = page.getByRole("button", {
    name: "この領域の切替前保存を照合",
  });
  await inspect.click();
  assert.equal(
    await confirm(page).isChecked(),
    false,
    "旧保存の再照合で明示確認を解除する",
  );
  await page.getByText(/検証または切替に失敗しました/).waitFor();
  assert.equal(
    await page.getByText("運航側の切替記録を自動照合しました。").count(),
    0,
  );
  assert.equal(await commit(page).isDisabled(), true);
  assert.deepEqual(await profileState(page), {
    databases: [],
    localStorage: { [oldKey]: oldBytes },
  });
  await page.evaluate((key) => globalThis.localStorage.removeItem(key), oldKey);
  await inspect.click();
  await page.getByText("運航側の切替記録を自動照合しました。").waitFor();
  assert.equal(await commit(page).isDisabled(), true);
  assert.equal(await confirm(page).isChecked(), false);
  await confirm(page).check();
  assert.deepEqual(await profileState(page), empty);
  console.log(
    "旧保存の再照合で古い検証・明示確認を解除し、再検証と明示確認の後に確定を許可",
  );

  await commit(page).click();
  await nav(page).waitFor();
  assert.equal(
    (await profileState(page)).databases[0]?.name,
    "personal-finance-planner:portable:v1",
  );
  console.log(
    "同一画面への発行後に自動照合・確定操作までは書込みなし・確定後に通常画面",
  );

  await page.goto(file + "#/settings", { waitUntil: "commit" });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "完全復旧用アーカイブを保存" }).click(),
  ]);
  const archive = await readFile(await download.path());
  const normal = await context.newPage();
  const requests = [];
  normal.on("request", (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  await normal.goto(file, { waitUntil: "commit" });
  await nav(normal).waitFor();
  assert.deepEqual(requests, []);
  console.log(
    "通常起動は同じ保存先で動作、HTTP リクエストなし、完全復旧用アーカイブを保存",
  );

  const recovery = await openLaunch("restore");
  const restore = record(await challenge(recovery.page), {
    mode: "restore",
    sha256: sha256(archive),
  });
  await publish(recovery.target, JSON.stringify(restore));
  await recovery.page
    .getByText(/完全復旧用アーカイブを選択してください/)
    .waitFor();
  assert.equal(await commit(recovery.page).isDisabled(), true);
  const archiveInput = recovery.page.getByLabel(
    "完全復旧用アーカイブ（復旧の場合のみ）",
  );
  await archiveInput.setInputFiles({
    name: "synthetic-wrong.json",
    mimeType: "application/json",
    buffer: Buffer.from("{}"),
  });
  await recovery.page.getByText(/検証または切替に失敗しました/).waitFor();
  assert.equal(await commit(recovery.page).isDisabled(), true);
  await archiveInput.setInputFiles({
    name: "synthetic-archive.json",
    mimeType: "application/json",
    buffer: archive,
  });
  await recovery.page
    .getByText("運航側の切替記録を自動照合しました。")
    .waitFor();
  await confirm(recovery.page).check();
  assert.deepEqual(await profileState(recovery.page), empty);
  await commit(recovery.page).click();
  await recovery.page
    .getByRole("heading", { name: "完全復旧の照合" })
    .waitFor();
  assert.equal(await nav(recovery.page).count(), 0);
  console.log(
    "完全復旧はアーカイブの選択・照合・明示確定を維持し、復旧直後の編集を停止",
  );
  testExit = 0;
} finally {
  for (const { child, exited, browser } of processes.reverse()) {
    if (browser) {
      void browser
        .newBrowserCDPSession()
        .then((session) => session.send("Browser.close"))
        .catch(() => {});
    } else {
      child.kill();
    }
    const result = await Promise.race([
      exited,
      delay(10_000, null, { ref: false }),
    ]);
    if (!result) {
      child.kill();
      const forced = await Promise.race([
        exited,
        delay(5000, null, { ref: false }),
      ]);
      assert.ok(forced, "専用プロセスの終了を確認できませんでした");
      console.log("専用プロセスを試験側から停止", child.pid);
    }
    console.log(
      "専用プロセス終了",
      child.pid,
      child.exitCode,
      child.signalCode,
    );
  }
  process.exitCode = testExit;
}
