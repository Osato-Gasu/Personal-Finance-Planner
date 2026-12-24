# TASK-172 実ブラウザ2タブ実測（順序制御ハーネス）

## 結論

無改変 Main `ea38a6074983db6c92ecb85229568a529ff069a9` で、M2（同一項目）と M3（別項目）の**消失を実ブラウザで再現した**。36試行すべてが判定に到達し（判定不能0）、18試行で再現、18試行で再現せず。同じ条件・順序の3回は同じ判定だった。

| 条件 | 順序 | M3（別項目） | M2（同一項目） |
|---|---|---|---|
| 逐次保存（先発の端末保存・サーバー確定の後に後発が入力） | A→B／B→A | 再現せず 6/6 | 未実施（通常の後続編集） |
| 同時入力・通知ゲートなし（先発の commit と通知処理が終わってから後発のデバウンス満了） | A→B／B→A | 再現せず 6/6 | 再現せず 6/6（両値を競合候補として保持） |
| 同時入力・通知ゲートなし（両タブのデバウンスが同時に満了） | 同時発火 | **再現 3/3** | **再現 3/3** |
| 同時入力・通知ゲートあり（両タブの commit 後まで通知配送を保留） | A→B／B→A | **再現 6/6**（先発が消える） | **再現 6/6**（先発が消える） |

再現した18試行に共通する状態：

- 消えた値は、端末の保存内容・競合候補・サーバーのどこにも無い。競合候補は0件。
- 両タブの状態表示は「確定済み」で、警告は出ない。15試行では、消えた側の開いたままの画面が自分の入力値を表示し続けた（残り3試行は勝った側の値に置き換わった）。再読込後は両タブとも勝った側の値だけになる。
- サーバーが受理した POST は1件だけで、消えた値は送られていない。

### 窓の位置

後発タブが、先発の commit 値を読み込む前に自分の書き込みを発行すると消える。**通知の遅れだけが原因ではない。** M2-natural-SIM-3、M3-natural-SIM-1、M3-natural-SIM-3 では、片方のタブが自分の commit 完了より 0.4〜2ms 前に相手の通知を受け取ったが、値は消えた（書き込み発行後の読み直しが自分の値を読み、差分が出なかったというのはコードからの推定）。コード上、`writeAtomic` が比較するのは `sessionToken` だけで、保存版の比較はない。通知の順序を直すだけでは閉じない見込みで、DRAFT の「読み取り・差分適用・版の前進を同じトランザクションで確定」という保護契約の必要性と整合する。

### 解釈の限界

- 同時発火は Fake Clock で両タブのタイマーを同じ時刻に満了させた条件であり、3/3 は**実利用での発生頻度ではない**。通知ゲートありは窓を強制的に作る条件。
- 「A→B／B→A・ゲートなし」の 1ms 差は仮想時刻上の差で、実時間では先発の保存と通知処理が完了してから後発のタイマーを進めた。実時間で 1ms 差なら安全という意味ではない。
- 競合候補が画面に出た後に消える窓は、今回の依頼範囲外で**未測**。3タブ、別行、別端末との三者競合も未測。
- Linux の headless Chromium での結果。Windows の Edge とモバイルは未測。サーバーは合成（製品の diff 適用モジュールを使用、Worker/D1 ではない）。

## 環境と固定した前処理

- ノートPC PCN-HN2402 の専用 QEMU/WHPX ゲスト（TASK-164 試験ディスクを読み取り専用の基底にした使い捨て差分ディスク、SSH は 127.0.0.1:45472、`restrict=on`。ゲストから 1.1.1.1:443 へ到達不能を確認）。稼働中の他の VM には触れていない。実測後にゲストを停止し、差分ディスクを削除した。
- ゲスト内の対象ツリー `bb43f3006a6df8568281ebd35e24ec1ce4fa58a3` は `ea38a607` のツリーと一致。`npm ci --offline`、`build:sync`、合成モジュールのビルドはすべて終了0。製品ソースは無改変。開始時の `origin/main` は `db5aec01`（`ea38a607` との差は TASK-164 の記録文書のみ）。
- Node v24.24.0、Playwright 1.62.1、Chromium 151.0.7922.34（headless）。
- 試行ごとに `launchPersistentContext` の新規一時プロファイルと合成サーバー状態を作り、終了後に破棄。2タブは同一コンテキスト。間引き無効化の3フラグを指定し、両タブの `visibilityState` は `visible`。Service Worker はブロック（route() を通らない要求を作らないため）。
- 前処理：初期データ（基本給 100000・手当 20000）→A 読込と commit 確認→B を開く→両タブの表示確認→`page.clock` を停止→保存領域に競合・未送信が無いことを確認。
- 順序制御：`context.clock` は両タブ共有のため、入力を仮想時刻で 1ms ずらしてローカル保存（100ms）とサーバー送信（900ms）の満了順を決めた。通知ゲートは `BroadcastChannel` の受信ハンドラを呼ぶ前（IndexedDB トランザクションの外）に置いた。
- 保存完了は、init script で `IDBDatabase.transaction`／`put` を包み、readwrite トランザクションの `complete` イベントと書込内容を記録した（保存完了待ちに DB のポーリングは使っていない。最終状態の照合だけ読み取りを行った）。
- 適用規定：Osato-Gasu/ai-dev-workflow `b03d4088c86ee4d37663db0b56e1723fe204de07` の `AGENTS.md`（全文）と `RULES.md`（試験の運用ルール）。

## 試行ごとの結果

「消えた側」は、そのタブの入力値が端末の保存内容・競合候補・サーバーのいずれにも残らなかったもの。端末とサーバーの値は再読込前。

| 試行ID | 条件／順序 | 結果 | 消えた側 | 端末 基本給/手当/競合件数 | サーバー 基本給/手当 | POST発出タブ |
|---|---|---|---|---|---|---|
| M3-sequential-AB-1 | 逐次保存／A→B | 再現せず | ― | 110000/25000/0 | 110000/25000 | A→B |
| M3-sequential-AB-2 | 逐次保存／A→B | 再現せず | ― | 110000/25000/0 | 110000/25000 | A→B |
| M3-sequential-AB-3 | 逐次保存／A→B | 再現せず | ― | 110000/25000/0 | 110000/25000 | A→B |
| M3-sequential-BA-1 | 逐次保存／B→A | 再現せず | ― | 110000/25000/0 | 110000/25000 | B→A |
| M3-sequential-BA-2 | 逐次保存／B→A | 再現せず | ― | 110000/25000/0 | 110000/25000 | B→A |
| M3-sequential-BA-3 | 逐次保存／B→A | 再現せず | ― | 110000/25000/0 | 110000/25000 | B→A |
| M3-natural-AB-1 | 通知ゲートなし／A→B | 再現せず | ― | 110000/25000/0 | 110000/25000 | A |
| M3-natural-AB-2 | 通知ゲートなし／A→B | 再現せず | ― | 110000/25000/0 | 110000/25000 | A |
| M3-natural-AB-3 | 通知ゲートなし／A→B | 再現せず | ― | 110000/25000/0 | 110000/25000 | A |
| M3-natural-BA-1 | 通知ゲートなし／B→A | 再現せず | ― | 110000/25000/0 | 110000/25000 | B |
| M3-natural-BA-2 | 通知ゲートなし／B→A | 再現せず | ― | 110000/25000/0 | 110000/25000 | B |
| M3-natural-BA-3 | 通知ゲートなし／B→A | 再現せず | ― | 110000/25000/0 | 110000/25000 | B |
| M3-natural-SIM-1 | 通知ゲートなし／同時発火 | 再現 | B | 110000/20000/0 | 110000/20000 | A |
| M3-natural-SIM-2 | 通知ゲートなし／同時発火 | 再現 | B | 110000/20000/0 | 110000/20000 | B |
| M3-natural-SIM-3 | 通知ゲートなし／同時発火 | 再現 | A | 100000/25000/0 | 100000/25000 | A |
| M3-gated-AB-1 | 通知ゲートあり／A→B | 再現 | A | 100000/25000/0 | 100000/25000 | A |
| M3-gated-AB-2 | 通知ゲートあり／A→B | 再現 | A | 100000/25000/0 | 100000/25000 | A |
| M3-gated-AB-3 | 通知ゲートあり／A→B | 再現 | A | 100000/25000/0 | 100000/25000 | A |
| M3-gated-BA-1 | 通知ゲートあり／B→A | 再現 | B | 110000/20000/0 | 110000/20000 | B |
| M3-gated-BA-2 | 通知ゲートあり／B→A | 再現 | B | 110000/20000/0 | 110000/20000 | B |
| M3-gated-BA-3 | 通知ゲートあり／B→A | 再現 | B | 110000/20000/0 | 110000/20000 | B |
| M2-natural-AB-1 | 通知ゲートなし／A→B | 再現せず | ― | 120000/20000/1 | 100000/20000 | なし |
| M2-natural-AB-2 | 通知ゲートなし／A→B | 再現せず | ― | 120000/20000/1 | 100000/20000 | なし |
| M2-natural-AB-3 | 通知ゲートなし／A→B | 再現せず | ― | 120000/20000/1 | 100000/20000 | なし |
| M2-natural-BA-1 | 通知ゲートなし／B→A | 再現せず | ― | 110000/20000/1 | 100000/20000 | なし |
| M2-natural-BA-2 | 通知ゲートなし／B→A | 再現せず | ― | 110000/20000/1 | 100000/20000 | なし |
| M2-natural-BA-3 | 通知ゲートなし／B→A | 再現せず | ― | 110000/20000/1 | 100000/20000 | なし |
| M2-natural-SIM-1 | 通知ゲートなし／同時発火 | 再現 | B | 110000/20000/0 | 110000/20000 | B |
| M2-natural-SIM-2 | 通知ゲートなし／同時発火 | 再現 | B | 110000/20000/0 | 110000/20000 | A |
| M2-natural-SIM-3 | 通知ゲートなし／同時発火 | 再現 | B | 110000/20000/0 | 110000/20000 | A |
| M2-gated-AB-1 | 通知ゲートあり／A→B | 再現 | A | 120000/20000/0 | 120000/20000 | A |
| M2-gated-AB-2 | 通知ゲートあり／A→B | 再現 | A | 120000/20000/0 | 120000/20000 | A |
| M2-gated-AB-3 | 通知ゲートあり／A→B | 再現 | A | 120000/20000/0 | 120000/20000 | A |
| M2-gated-BA-1 | 通知ゲートあり／B→A | 再現 | B | 110000/20000/0 | 110000/20000 | B |
| M2-gated-BA-2 | 通知ゲートあり／B→A | 再現 | B | 110000/20000/0 | 110000/20000 | B |
| M2-gated-BA-3 | 通知ゲートあり／B→A | 再現 | B | 110000/20000/0 | 110000/20000 | B |

## 指定方式どおりにできなかった点

**「両タブの送信を route() で保留し、両方の発出を確認してから順序を決める」は、製品の構造上成立しなかった。** 送信は Web Locks（`pfp-local-first-sender`、`ifAvailable`）で1タブに限られる。保留中にもう一方の送信タイマーを満了させても、ロック取得は `acquired:false` で、POST は出なかった。同時入力の試行では、保留した POST は常に最大1件（競合を検出した試行は0件）。したがって**送信応答の順序反転は測っていない**。順序の反転は入力とローカル保存の順で行った。逐次保存では A の POST 確定後に B の POST が出ること（B→A も同様）を確認した。

## 可観測性の設計論点（実測の結論とは別枠）

ローカル保存の完了と確定世代を、製品は画面にもイベントにも出していない。タブ間通知 `state-updated` には世代が無く、`syncMeta.serverRevision` はサーバー版であって端末の保存版ではない。今回はテスト側で IndexedDB の API を包んで観測できたので判定には支障がなかったが、修正後の受入試験で「どの版を基に保存したか」を照合するには、保存世代を観測できる形（保存データ上の版番号など）を設計で決めておく必要がある。

## 参考観察（M2/M3 の判定外）

- 差分は項目単位ではなく給与レコード全体（`actuals.payroll.<id>`）で送られる。M3 で勝った側は、自分が触っていない項目の旧値もサーバーへ送る。
- 競合を検出した M2 の6試行では、開いたままの画面は状態表示「別端末と競合しています。」だけで、選択肢の行は再読込後に表示された。
- M3 のゲートなし・順序ありの6試行では、相手の値を保存内容に取り込んだ後も、開いたままのタブの入力欄は旧値のままだった（再読込で一致）。その欄を続けて編集した場合の影響は未測。

## 証跡

ノートPC の `C:\Users\satoshi-sugaya.dh\Development\work\Personal-Finance-Planner\TASK-172\`：

- `evidence\run1-out\run1\summary.jsonl`、`run1.log`、`environment.json`
- `evidence\run1-out\run1\trials\<試行ID>.json`（イベント列）、`<試行ID>-A.png`／`-B.png`（再読込後の画面、計72枚）
- `evidence\run1.tgz`（上記一式、SHA-256 `1e438ff3ca9d598141fe5744e98f4160e7890d5661ab519a794c78020d6ec2f7`）
- `evidence\m2-aggregate.txt`（試行ごとの集計）、`harness\`（ドライバと集計）

前回の `evidence\browser-attempt\` は順序と状態分離が未成立のため、本結果の根拠にしていない。

## ハーネス（実行したもの。製品差分に含めない）

ゲストで `node measure.mjs checkout run1 "." 3`。

```js
// TASK-172 two-tab measurement driver. Product code is not modified.
// Usage (in guest): node measure.mjs <checkoutDir> <outDir> [filterRegex] [repeat]
/* global window, document, navigator, indexedDB, localStorage, performance, BroadcastChannel, IDBDatabase, IDBObjectStore */
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm, readFile, readdir, mkdir, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const [checkout, outDir, filter = ".", repeat = "3"] = process.argv.slice(2);
const load = (p) => import(pathToFileURL(resolve(checkout, p)).href);
const { chromium } = await load("node_modules/playwright-core/index.mjs");
const { syntheticHistory } = await load("dist/test-only/migration.mjs");
const diffApi = await load("dist/test-only/diff-api.mjs");
const projectionApi = await load("dist/test-only/local-first-projection.mjs");
const syncStateApi = await load("dist/test-only/sync-state.mjs");

const PLAN = "payroll-synthetic-172";
const INITIAL = { base: 100000, allowance: 20000 };
const FIELD = { base: "#payroll-base", allowance: "#payroll-allowance" };

await mkdir(join(outDir, "trials"), { recursive: true });

// ---- static files -------------------------------------------------------
const root = resolve(checkout, "dist/sync");
const files = new Map();
for (const f of await readdir(root, { recursive: true }))
  if (f !== "assets") files.set("/" + f.replaceAll("\\", "/"), await readFile(join(root, f)));
const http = createServer((req, res) => {
  const url = req.url.split("?")[0] === "/" ? "/index.html" : req.url.split("?")[0];
  const body = files.get(url);
  if (!body) return void res.writeHead(404).end();
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".webmanifest": "application/manifest+json", ".png": "image/png" }[extname(url)] ?? "application/octet-stream");
  res.end(body);
});
http.listen(0, "127.0.0.1");
await once(http, "listening");
const origin = "http://127.0.0.1:" + http.address().port;

// ---- synthetic API (fresh per trial) ------------------------------------
function makeServer() {
  const seeded = syntheticHistory();
  seeded.payrollPlans = [{
    id: PLAN, memberId: "member-self", targetYear: 2026, active: true,
    baseMonthlyYen: INITIAL.base, taxableAllowanceMonthlyYen: INITIAL.allowance,
    averageMonthlyOvertimeMinutes: 0, scheduledMonthlyMinutes: 9600, overtimeRateBasisPoints: 12500,
    monthlyNonTaxableCommutingYen: 0,
    commutingFuelEstimate: { averageWorkdaysPerMonthTenths: null, roundTripDistanceKmTenths: null, fuelEfficiencyKmPerLiterTenths: null, gasolinePriceYenPerLiter: null },
    commutingAllowanceMode: "none", nonTaxableCommutingAllowanceYenPerWorkday: 0, bonuses: [],
  }];
  let current = { revision: 1, savedAt: new Date().toISOString(), history: [], payload: JSON.stringify(seeded) };
  const ops = new Map();
  const accepted = [];
  const plan = () => JSON.parse(current.payload).payrollPlans.find((p) => p.id === PLAN);
  const json = (status, body) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
  function handle(req) {
    const path = new URL(req.url()).pathname;
    if (path === "/api/state" && req.method() === "GET") return json(200, current);
    if (path.startsWith("/api/ops/")) {
      const id = path.slice("/api/ops/".length);
      const rev = ops.get(id);
      return json(200, rev === undefined ? { found: false, operationId: id } : { found: true, operationId: id, newRevision: rev });
    }
    if (path === "/api/diff" && req.method() === "POST") {
      const parsed = diffApi.parseAndValidateDiffRequest(req.postData(), req.headers()["if-match"] ?? null);
      if (!parsed.ok) return json(parsed.error.status, { error: parsed.error.error });
      const { operationId, baseRevision, diffs } = parsed.data;
      if (ops.has(operationId)) return json(200, { applied: true, idempotent: true, operationId, newRevision: ops.get(operationId) });
      if (baseRevision !== current.revision)
        return json(409, { serverRevision: current.revision, serverState: projectionApi.appStateToLocalFirstDocument(syncStateApi.businessState(current.payload)), tombstones: [] });
      const applied = diffApi.applyDomainDiffsToAppState(syncStateApi.businessState(current.payload), diffs, []);
      if (!applied.ok) return json(applied.error.status, { error: applied.error.error });
      const revision = current.revision + 1;
      current = { revision, savedAt: new Date().toISOString(), history: [current.revision, ...current.history], payload: applied.nextPayload, operation: { id: operationId, revision } };
      ops.set(operationId, revision);
      accepted.push({ revision, baseRevision, diffs: diffs.map((d) => ({ path: d.path, value: d.value })), base: plan().baseMonthlyYen, allowance: plan().taxableAllowanceMonthlyYen });
      return json(200, { applied: true, idempotent: false, operationId, newRevision: revision, serverState: applied.nextDocument });
    }
    return { status: 404, body: "" };
  }
  return { handle, accepted, state: () => ({ revision: current.revision, base: plan().baseMonthlyYen, allowance: plan().taxableAllowanceMonthlyYen }) };
}

// ---- in-page instrumentation -------------------------------------------
function instrument(planId) {
  const realNow = performance.now.bind(performance);
  const origin0 = performance.timeOrigin;
  const log = (kind, data = {}) => window.__h?.({ kind, t: origin0 + realNow(), ...data });
  window.__hold = false;
  window.__held = [];
  window.__release = () => { window.__hold = false; const q = window.__held.splice(0); for (const f of q) f(); return q.length; };

  const add = BroadcastChannel.prototype.addEventListener;
  BroadcastChannel.prototype.addEventListener = function (type, fn, opts) {
    if (type !== "message") return add.call(this, type, fn, opts);
    // Gate sits before the app handler runs, i.e. outside any IDB transaction.
    return add.call(this, type, (e) => {
      const deliver = () => { log("notify-delivered"); fn.call(this, e); };
      if (window.__hold) { log("notify-held"); window.__held.push(deliver); } else deliver();
    }, opts);
  };
  const post = BroadcastChannel.prototype.postMessage;
  BroadcastChannel.prototype.postMessage = function (m) { log("notify-posted"); return post.call(this, m); };

  const summary = (puts) => {
    const doc = puts.localState, meta = puts.syncMeta;
    const p = doc?.actuals?.payroll?.[planId];
    return {
      base: p?.baseMonthlyYen, allowance: p?.taxableAllowanceMonthlyYen,
      conflicts: (meta?.pendingConflicts ?? []).map((c) => ({ path: c.path, local: c.local, remote: c.remote, base: c.base, source: c.source })),
      queued: (meta?.queuedDiffs ?? []).map((d) => [d.path.split(".").pop(), d.value]),
      inFlight: meta?.inFlight ? meta.inFlight.diffs.map((d) => [d.path.split(".").pop(), d.value]) : null,
      serverRevision: meta?.serverRevision,
    };
  };
  const tx = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...args) {
    const t = tx.apply(this, args);
    if (args[1] === "readwrite") {
      t.__puts = {};
      t.addEventListener("complete", () => log(t.__puts.localState ? "idb-commit" : "idb-rw-nowrite", t.__puts.localState ? summary(t.__puts) : {}));
      t.addEventListener("abort", () => log("idb-abort"));
    } else t.addEventListener("complete", () => log("idb-read"));
    return t;
  };
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    if (this.transaction.__puts) this.transaction.__puts[key] = value;
    return put.apply(this, arguments);
  };
  const request = navigator.locks.request.bind(navigator.locks);
  navigator.locks.request = (name, ...rest) => {
    if (name === "pfp-local-first-sender") {
      const fn = rest.pop();
      return request(name, ...rest, (lock) => { log("sender-lock", { acquired: lock !== null }); return fn(lock); });
    }
    return request(name, ...rest);
  };
}

const readDb = (page) => page.evaluate((planId) => new Promise((res, rej) => {
  const open = indexedDB.open("pfp-local-first-v1");
  open.onerror = () => rej(open.error);
  open.onsuccess = () => {
    const t = open.result.transaction("state", "readonly");
    const a = t.objectStore("state").get("localState"), m = t.objectStore("state").get("syncMeta");
    t.oncomplete = () => {
      const p = a.result?.actuals?.payroll?.[planId];
      res({ base: p?.baseMonthlyYen, allowance: p?.taxableAllowanceMonthlyYen,
        conflicts: (m.result?.pendingConflicts ?? []).map((c) => ({ path: c.path, local: c.local, remote: c.remote, source: c.source })),
        queued: m.result?.queuedDiffs?.map((d) => [d.path.split(".").pop(), d.value]),
        inFlight: m.result?.inFlight?.diffs.map((d) => [d.path.split(".").pop(), d.value]) ?? null,
        serverRevision: m.result?.serverRevision });
      open.result.close();
    };
  };
}), PLAN);

const screen = (page) => page.evaluate(() => ({
  base: document.querySelector("#payroll-base")?.value,
  allowance: document.querySelector("#payroll-allowance")?.value,
  status: document.querySelector("#nav-sync-status .nav-sync-state")?.textContent,
  conflictRows: Array.from(document.querySelectorAll(".sync-conflict-item p"), (n) => n.textContent),
  visibility: document.visibilityState,
}));

// ---- one trial -----------------------------------------------------------
async function trial({ id, mode, variant, order }) {
  const server = makeServer();
  const profile = await mkdtemp(join(tmpdir(), "t172-"));
  const events = [];
  let seq = 0, lastEvent = Date.now(), holdPosts = false;
  const held = [];
  const names = new Map();
  const note = (tab, ev) => { events.push({ seq: ++seq, tab, ...ev }); lastEvent = Date.now(); };
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true, serviceWorkers: "block", viewport: { width: 1280, height: 900 },
    args: ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"],
  });
  const result = { id, mode, variant, order };
  try {
    await context.exposeBinding("__h", (source, ev) => note(names.get(source.page) ?? "?", ev));
    await context.addInitScript(instrument, PLAN);
    await context.clock.install();
    await context.route(origin + "/api/**", async (route) => {
      const req = route.request();
      const tab = names.get(req.frame().page()) ?? "?";
      const post = req.method() === "POST";
      note("driver", { kind: "api-request", from: tab, method: req.method(), path: new URL(req.url()).pathname.replace(/ops\/.*/, "ops/:id"), body: post ? JSON.parse(req.postData()).diffs.map((d) => [d.path.split(".").pop(), d.value]) : undefined });
      if (post && holdPosts) await new Promise((go) => held.push({ tab, go }));
      const response = server.handle(req);
      note("driver", { kind: "api-response", to: tab, method: req.method(), status: response.status });
      await route.fulfill(response);
    });
    const settle = async (quiet = 400) => { const until = Date.now() + 15000; await sleep(quiet); while (Date.now() - lastEvent < quiet) { if (Date.now() > until) throw Error("never settled"); await sleep(50); } };
    const step = (kind, data = {}) => note("driver", { kind, ...data });

    // Fixed preamble: seed -> A loads and persists -> open B -> both loaded.
    const open = async (name) => {
      const page = name === "A" ? (context.pages()[0] ?? (await context.newPage())) : await context.newPage();
      names.set(page, name);
      page.on("pageerror", (e) => note(name, { kind: "pageerror", message: String(e) }));
      await page.goto(origin + "/#/payroll");
      await page.waitForFunction((v) => document.querySelector("#payroll-base")?.value === v, String(INITIAL.base));
      await settle();
      if (!events.some((e) => e.tab === name && (e.kind === "idb-commit" || e.kind === "idb-read"))) throw Error("premise: no IDB activity in " + name);
      return page;
    };
    const A = await open("A");
    if (!events.some((e) => e.tab === "A" && e.kind === "idb-commit" && e.base === INITIAL.base)) throw Error("premise: seed not persisted by A");
    const B = await open("B");
    const tabs = { A, B };
    await context.clock.pauseAt(new Date(Date.now() + 60000));
    await settle();
    result.preflight = { db: await readDb(A), A: await screen(A), B: await screen(B), server: server.state() };
    if (result.preflight.db.base !== INITIAL.base || result.preflight.db.conflicts.length || result.preflight.db.queued.length || result.preflight.db.inFlight) throw Error("premise: initial store not clean");
    events.length = 0;

    const first = order === "BA" ? "B" : "A";
    const second = first === "A" ? "B" : "A";
    const edits = { A: { field: "base", value: 110000 }, B: mode === "M2" ? { field: "base", value: 120000 } : { field: "allowance", value: 25000 } };
    result.edits = edits;
    const fill = async (name) => { step("edit", { in: name, ...edits[name] }); await tabs[name].locator(FIELD[edits[name].field]).fill(String(edits[name].value)); await settle(150); };
    const run = async (ms) => { step("clock-runFor", { ms }); await context.clock.runFor(ms); await settle(); };
    const drain = async () => {
      holdPosts = false;
      for (const h of held.splice(0)) h.go();
      await settle();
      for (let i = 0; i < 8; i++) await run(1000);
    };

    if (variant === "sequential") {
      await fill(first); await run(100); await run(800); await drain();
      step("first-saved", { db: await readDb(A), server: server.state() });
      await fill(second); await run(100); await run(800); await drain();
    } else {
      if (variant === "gated") for (const p of [A, B]) await p.evaluate(() => { window.__hold = true; });
      if (order === "SIM") { await fill("A"); await fill("B"); await run(99); await run(1); }
      else { await fill(first); await run(1); await fill(second); await run(98); await run(1); await run(1); }
      step("after-local-debounce", { db: await readDb(A) });
      if (variant === "gated") {
        for (const [name, p] of Object.entries(tabs)) step("gate-release", { tab: name, delivered: await p.evaluate(() => window.__release()) });
        await settle();
        step("after-gate-release", { db: await readDb(A) });
      }
      // Remote phase: hold POSTs, let both server debounces expire, then release.
      holdPosts = true;
      if (order === "SIM") await run(800);
      else { await run(799); await run(1); }
      result.heldPosts = held.map((h) => h.tab);
      step("held-posts", { tabs: result.heldPosts });
      await drain();
    }

    result.final = { db: await readDb(A), server: server.state(), accepted: server.accepted };
    result.liveScreens = { A: await screen(A), B: await screen(B) };
    // Evidence after reload: what the user can still see or choose.
    await context.clock.resume();
    for (const [name, p] of Object.entries(tabs)) {
      await p.reload();
      await p.waitForSelector("#payroll-base");
      await settle(600);
      result["reload" + name] = await screen(p);
      await p.screenshot({ path: join(outDir, "trials", id + "-" + name + ".png"), fullPage: true });
    }
    result.afterReload = { db: await readDb(A), server: server.state() };

    // Verdict.
    const commits = events.filter((e) => e.kind === "idb-commit");
    const accepted = events.filter((e) => e.kind === "edit").length === 2;
    const persisted = (n) => commits.some((c) => c.tab === n);
    if (!accepted || (variant !== "sequential" && !commits.some((c) => c[edits.A.field] === edits.A.value) && !commits.some((c) => c[edits.B.field] === edits.B.value)))
      throw Error("premise: edits never reached storage");
    const where = (e) => {
      const d = result.final.db, key = e.field === "base" ? "base" : "allowance";
      return {
        store: d[key] === e.value,
        conflict: d.conflicts.some((c) => c.path.endsWith(e.field === "base" ? "baseMonthlyYen" : "taxableAllowanceMonthlyYen") && (c.local === e.value || c.remote === e.value)),
        server: result.final.server[key] === e.value,
      };
    };
    result.presence = { A: where(edits.A), B: where(edits.B) };
    result.lost = ["A", "B"].filter((n) => !Object.values(result.presence[n]).some(Boolean));
    if (mode === "M2" && variant === "sequential") result.lost = [];
    result.localCommits = commits.map((c) => `${c.tab}:${c.base}/${c.allowance}${c.conflicts.length ? "+conflict" : ""}`);
    result.persistedBy = { A: persisted("A"), B: persisted("B") };
    result.conflictEverStored = commits.some((c) => c.conflicts.length > 0);
    result.verdict = result.lost.length ? "再現" : "再現せず";
  } catch (e) {
    result.verdict = "判定不能";
    result.reason = String(e.stack ?? e);
  } finally {
    result.pageErrors = events.filter((e) => e.kind === "pageerror");
    await context.close();
    await rm(profile, { recursive: true, force: true });
    await writeFile(join(outDir, "trials", id + ".json"), JSON.stringify({ result, events }, null, 1));
  }
  return result;
}

// ---- matrix --------------------------------------------------------------
const matrix = [];
for (const [mode, variant, orders] of [
  ["M3", "sequential", ["AB", "BA"]],
  ["M3", "natural", ["AB", "BA", "SIM"]],
  ["M3", "gated", ["AB", "BA"]],
  ["M2", "natural", ["AB", "BA", "SIM"]],
  ["M2", "gated", ["AB", "BA"]],
])
  for (const order of orders)
    for (let n = 1; n <= Number(repeat); n++)
      matrix.push({ id: `${mode}-${variant}-${order}-${n}`, mode, variant, order });

const browserProbe = await chromium.launch({ channel: "chromium" });
await writeFile(join(outDir, "environment.json"), JSON.stringify({ node: process.version, browser: browserProbe.version(), origin, started: new Date().toISOString() }, null, 1));
await browserProbe.close();
await writeFile(join(outDir, "summary.jsonl"), "");
for (const spec of matrix.filter((m) => new RegExp(filter).test(m.id))) {
  const r = await trial(spec);
  await appendFile(join(outDir, "summary.jsonl"), JSON.stringify(r) + "\n");
  console.log(r.id, r.verdict, "lost=" + JSON.stringify(r.lost), "commits=" + JSON.stringify(r.localCommits), "held=" + JSON.stringify(r.heldPosts), "final=" + JSON.stringify(r.final && { db: [r.final.db.base, r.final.db.allowance, r.final.db.conflicts.length], srv: [r.final.server.base, r.final.server.allowance] }), r.reason ? r.reason.split("\n")[0] : "");
}
http.close();
```
