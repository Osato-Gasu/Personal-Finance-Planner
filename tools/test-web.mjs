/* global navigator, localStorage, caches, fetch, document, window, MutationObserver, Event */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, writeFile, rm, readFile, readdir } from "node:fs/promises";
import { stageEntries } from "./web-cutover.mjs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { join, extname } from "node:path";
import {
  checkCashflowRepayment,
  checkDelayedCashflowConflict,
  checkSavings,
} from "./test-savings-web.mjs";
import { checkNisaCashflow } from "./test-nisa-web.mjs";
import { chromium } from "playwright-core";
import { setTimeout as delay } from "node:timers/promises";

const browser = await chromium.launch({
  channel: process.env.PORTABLE_BROWSER_CHANNEL || "msedge",
  headless: true,
});
try {
  for (const kind of ["web", "synthetic", "sync"]) await check(kind);
} finally {
  await browser.close();
}

async function check(kind) {
  const root = "dist/" + kind;
  const files = new Map();
  for (const file of await readdir(root, { recursive: true })) {
    if (file !== "assets")
      files.set(
        "/" + file.replaceAll("\\", "/"),
        await readFile(root + "/" + file),
      );
  }
  let current;
  if (kind === "sync") {
    const { syntheticHistory } =
      await import("../dist/test-only/migration.mjs");
    current = {
      revision: 1,
      savedAt: new Date().toISOString(),
      history: [],
      payload: JSON.stringify(syntheticHistory()),
    };
  }
  let denied = false;
  let disconnected = false;
  let update = false;
  const requests = [];
  let delayedProbe;
  let navigationStatus = 200;
  let dropProbe = false;
  let heldState;
  let droppedState = false;
  let interruptedCashflow;
  const server = createServer((req, res) => {
    if (disconnected) {
      req.socket.destroy();
      return;
    }
    const url = req.url === "/" ? "/index.html" : req.url;
    requests.push([req.method, url]);
    if (navigationStatus !== 200 && url === "/index.html") {
      res.writeHead(navigationStatus).end("denied");
      return;
    }
    if (dropProbe && url === "/sw.js" && req.method === "HEAD") {
      req.socket.destroy();
      return;
    }
    if (delayedProbe && url === "/index.html") {
      // Fail only the navigation. The static origin can still deny access.
      req.socket.destroy();
      return;
    }
    if (
      delayedProbe &&
      url === "/sw.js" &&
      req.headers["service-worker"] !== "script" &&
      req.headers["sec-fetch-dest"] !== "serviceworker"
    ) {
      delayedProbe.resolve(res);
      return;
    }
    if (current && url.startsWith("/api/")) {
      res.setHeader("Content-Type", "application/json");
      if (droppedState && url === "/api/state" && req.method === "GET") {
        // Drop every attempt, including transparent browser resends, until
        // the test releases it.
        req.socket.destroy();
        return;
      }
      if (heldState && url === "/api/state" && req.method === "GET") {
        heldState.resolve(res);
        heldState = undefined;
        return;
      }
      if (denied) {
        res.writeHead(403).end("null");
        return;
      }
      if (url === "/api/state" && req.method === "GET") {
        res.end(JSON.stringify(current));
        return;
      }
      if (url === "/api/save" && req.method === "POST") {
        let payload = "";
        req.setEncoding("utf8");
        req.on("data", (part) => {
          payload += part;
        });
        req.on("end", () => {
          if (interruptedCashflow === "conflict") {
            // Another device commits first without this tab's operation.
            interruptedCashflow = undefined;
            current = { ...current, revision: current.revision + 1 };
          }
          if (req.headers["if-match"] !== '"' + current.revision + '"') {
            res.writeHead(409).end("null");
            return;
          }
          current = { ...current, payload, revision: current.revision + 1 };
          if (interruptedCashflow === "post") {
            interruptedCashflow = undefined;
            req.socket.destroy();
            return;
          }
          if (interruptedCashflow === "get") {
            interruptedCashflow = undefined;
            droppedState = true;
          }
          res.end(JSON.stringify({ revision: current.revision }));
        });
        return;
      }
      res.writeHead(404).end();
      return;
    }
    const body = files.get(url);
    if (!body) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Type",
      {
        ".js": "text/javascript",
        ".html": "text/html",
        ".css": "text/css",
        ".webmanifest": "application/manifest+json",
        ".png": "image/png",
      }[extname(url)],
    );
    res.end(
      update && url === "/sw.js"
        ? body
            .toString()
            .replace("const version = '", "const version = 'updated-")
        : body,
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const context = await browser.newContext();
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    if (kind === "sync") {
      const initial = current;
      const { savingsHistory } =
        await import("../dist/test-only/migration.mjs");
      current = { ...initial, payload: JSON.stringify(savingsHistory()) };
      await checkSavings(browser, origin, () => current);
      const repayment = savingsHistory();
      repayment.savingsScenarios = [
        {
          memberId: repayment.members.find(({ role }) => role === "self").id,
          opening: { mode: "manual", date: "2026-12-31", yen: 1000 },
          warningYen: 0,
          rules: [],
          overrides: [],
          singles: [],
        },
      ];
      current = { ...initial, payload: JSON.stringify(repayment) };
      await checkCashflowRepayment(
        browser,
        origin,
        () => current,
        (phase) => {
          if (phase === "resume") droppedState = false;
          else interruptedCashflow = phase;
        },
      );
      current = {
        ...initial,
        payload: JSON.stringify({
          ...repayment,
          cashflow: { contractVersion: 1, repaymentPlans: [] },
        }),
      };
      await checkDelayedCashflowConflict(
        browser,
        origin,
        () => current,
        () => {
          interruptedCashflow = "conflict";
        },
      );
      repayment.savingsScenarios[0].singles.push({
        id: "legacy-nisa-receipt",
        date: "2027-02-28",
        label: "計上済みの取り崩し",
        direction: "income",
        yen: 50,
      });
      current = { ...initial, payload: JSON.stringify(repayment) };
      await checkNisaCashflow(
        browser,
        origin,
        () => current,
        (phase) => {
          interruptedCashflow = phase;
        },
      );
      current = initial;
      requests.length = 0;
    }
    let page = await context.newPage();
    const show = async (text) =>
      page
        .getByText(text, { exact: false })
        .first()
        .waitFor({ timeout: 10000 });
    const click = async (name) =>
      page.getByText(name, { exact: true }).click({ timeout: 10000 });
    const offline = async (value) => {
      disconnected = value;
      await context.setOffline(value);
      await page.waitForFunction((v) => navigator.onLine !== v, value);
    };
    const copy = () =>
      page.evaluate(() => localStorage.getItem("pfp:synthetic:confirmed:v1"));
    await page.goto(origin + "/#/device");
    await show("オフライン閲覧 オフ");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.reload();
    await show("オフライン閲覧 オフ");
    const client = await context.newCDPSession(page);
    await client.send("Page.enable");
    const manifest = await client.send("Page.getAppManifest");
    assert.deepEqual(
      manifest.errors.filter((error) => error.critical),
      [],
    );
    const info = JSON.parse(manifest.data);
    assert.equal(info.start_url, "/#/");
    assert.equal(info.display, "standalone");
    assert.deepEqual(
      info.icons.map((i) => files.get(i.src).readUInt32BE(16)),
      [192, 512],
    );
    await page.evaluate(async () => {
      await fetch("/api/state");
      await fetch("/cdn-cgi/access/login");
    });
    const keys = await page.evaluate(async () => {
      const [key] = await caches.keys();
      return (await (await caches.open(key)).keys()).map((r) => r.url).sort();
    });
    assert.deepEqual(
      keys,
      [...files.keys()]
        .filter((x) => x !== "/sw.js")
        .map((x) => origin + x)
        .sort(),
    );
    assert.equal(await copy(), null);
    console.log(
      kind,
      "SPA reload, manifest, icons, static-only cache OK",
      browser.version(),
    );
    if (kind === "sync") {
      const savedCopy = () =>
        page.evaluate(() => localStorage.getItem("pfp:private:confirmed:v1"));
      assert.equal(await savedCopy(), null);
      for (const code of [401, 403]) {
        await click("この端末で有効化");
        await show("オフライン閲覧 オン");
        assert.ok(await savedCopy());
        navigationStatus = code;
        const refusal = await page.reload();
        assert.equal(refusal.status(), code);
        await show("認証を確認できない");
        assert.equal(await savedCopy(), null);
        navigationStatus = 200;
        await offline(true);
        await page.reload();
        await show("副本はありません");
        assert.equal(await page.getByText("最終同期").count(), 0);
        await offline(false);
        await page.reload();
        await show("オフライン閲覧 オフ");
      }
      const sibling = await context.newPage();
      await sibling.goto(origin + "/#/device");
      await sibling.getByText("サインアウト").click();
      await show("端末設定が変更されました");
      assert.equal(await savedCopy(), null);
      assert.equal(await page.getByText("この端末で有効化").count(), 0);
      await sibling.close();
      await page.reload();
      await click("この端末で有効化");
      await show("オフライン閲覧 オン");
      await click("ホーム");
      await show("確定版 1");
      for (const label of ["家計簿", "給与計算", "月末確定"]) {
        await page.getByRole("link", { name: label, exact: true }).click();
        await page
          .getByRole("heading", { level: 1, name: label, exact: true })
          .waitFor();
        await page.locator(".sync-editor input").first().waitFor();
        assert.equal(await page.locator("h1").first().textContent(), label);
      }
      await click("ホーム");
      await show("確定版 1");
      const other = await browser.newPage();
      try {
        await other.goto(origin + "/#/");
        await other.getByText("確定版 1", { exact: false }).waitFor();
        await page.getByRole("textbox").first().fill("合成PC");
        await page.getByText("表示名を保存").first().click();
        await show("確定版 2");
        await other.getByRole("textbox").first().fill("合成携帯");
        await other.getByText("表示名を保存").first().click();
        await other.getByText("別の端末で更新", { exact: false }).waitFor();
        await other.reload();
        await other.getByText("合成PC", { exact: true }).waitFor();
        await other.getByRole("textbox").first().fill("合成携帯");
        await other.getByText("表示名を保存").first().click();
        await other.getByText("確定版 3", { exact: false }).waitFor();
        assert.equal(
          await other.evaluate(() =>
            localStorage.getItem("pfp:private:confirmed:v1"),
          ),
          null,
        );
      } finally {
        await other.close();
      }
      await page.reload();
      await show("合成携帯");
      let confirmed = await savedCopy();
      assert.equal(JSON.parse(confirmed).current.revision, 3);
      // Navigation failure alone does not authorize reading the local copy.
      await page.addInitScript(() => {
        window.exposedSnapshot = false;
        new MutationObserver((records) => {
          for (const record of records)
            for (const node of record.addedNodes)
              if (/最終同期|合成携帯/.test(node.textContent ?? ""))
                window.exposedSnapshot = true;
        }).observe(document, { childList: true, subtree: true });
      });
      for (const code of [503, 403, 302]) {
        delayedProbe = Promise.withResolvers();
        await page.reload({ waitUntil: "domcontentloaded" });
        const response = await Promise.race([
          delayedProbe.promise,
          delay(10000, null, { ref: false }),
        ]);
        assert.ok(response, "同期版の接続確認が未到達");
        await show("接続を確認しています");
        await page.evaluate(() => {
          for (const event of ["online", "hashchange", "pageshow"])
            window.dispatchEvent(new Event(event));
        });
        assert.equal(await page.evaluate(() => window.exposedSnapshot), false);
        assert.equal(await savedCopy(), confirmed);
        delayedProbe = undefined;
        if (code === 302) response.setHeader("Location", "/login");
        response.writeHead(code).end();
        await show("認証を確認できない");
        assert.equal(await page.evaluate(() => window.exposedSnapshot), false);
        assert.equal(await savedCopy(), code === 503 ? confirmed : null);
        if (code !== 503) {
          await page.goto(origin + "/#/device");
          await click("この端末で有効化");
          await show("オフライン閲覧 オン");
          await click("ホーム");
          await show("合成携帯");
          confirmed = await savedCopy();
          assert.equal(JSON.parse(confirmed).current.revision, 3);
        }
      }
      const writes = requests.filter(([method]) => method === "POST").length;
      await offline(true);
      await page.reload();
      await show("閲覧のみ");
      await show("合成携帯");
      assert.equal(await page.locator("input,button").count(), 0);
      await click("確定した全項目を見る");
      await delay(1800);
      assert.equal(await page.locator("details[open]").count(), 1);
      // Edge can keep navigator.onLine false and omit the online event even
      // after the static origin answers again.
      const stuckOffline = (tab = page) =>
        tab.evaluate(() => {
          Object.defineProperty(navigator, "onLine", {
            configurable: true,
            get: () => false,
          });
          window.addEventListener(
            "online",
            (e) => e.stopImmediatePropagation(),
            true,
          );
          window.exposedSnapshot = false;
        });
      const reads = () =>
        requests.filter(
          ([method, url]) => method === "GET" && url === "/api/state",
        ).length;
      await stuckOffline();
      let before = reads();
      disconnected = false;
      await context.setOffline(false);
      await show("確定済み");
      assert.ok(reads() > before, "静的応答後に認証APIを未照合");
      await page.evaluate(() => {
        for (const event of ["offline", "hashchange", "pageshow"])
          window.dispatchEvent(new Event(event));
      });
      await delay(1800);
      await show("確定済み");
      assert.equal(await page.getByText("閲覧のみ").count(), 0);
      await offline(true);
      await page.reload();
      await show("閲覧のみ");
      denied = true;
      await offline(false);
      await show("認証を確認できない");
      assert.equal(await savedCopy(), null);
      assert.equal(
        requests.filter(([method]) => method === "POST").length,
        writes,
      );
      // The same stale flag with a denial must erase without showing the copy.
      denied = false;
      await page.goto(origin + "/#/device");
      await click("この端末で有効化");
      await show("オフライン閲覧 オン");
      await click("ホーム");
      await show("合成携帯");
      assert.ok(await savedCopy());
      await offline(true);
      await page.reload();
      await show("閲覧のみ");
      await stuckOffline();
      before = reads();
      denied = true;
      disconnected = false;
      await context.setOffline(false);
      await show("認証を確認できない");
      assert.ok(reads() > before, "静的応答後に認証APIを未照合");
      assert.equal(await savedCopy(), null);
      await page.evaluate(() => {
        for (const event of ["offline", "hashchange", "pageshow"])
          window.dispatchEvent(new Event(event));
      });
      await delay(1800);
      await show("認証を確認できない");
      assert.equal(await page.evaluate(() => window.exposedSnapshot), false);
      assert.equal(await savedCopy(), null);
      assert.equal(
        requests.filter(([method]) => method === "POST").length,
        writes,
      );
      await checkEntries(current.payload);
      // Start online in two tabs, disconnect and resume without navigation.
      // A stale OS flag must neither prevent a save nor trigger copy ping-pong.
      denied = false;
      await page.reload();
      await show("合成携帯");
      await click("端末設定");
      await click("この端末で有効化");
      await show("オフライン閲覧 オン");
      await click("ホーム");
      await show("合成携帯");
      const peer = await context.newPage();
      try {
        await peer.goto(origin + "/#/");
        await peer.getByText("合成携帯", { exact: true }).waitFor();
        await offline(true);
        await show("閲覧のみ");
        await peer.getByText("閲覧のみ", { exact: false }).waitFor();
        await stuckOffline();
        await stuckOffline(peer);
        before = reads();
        disconnected = false;
        await context.setOffline(false);
        await show("確定済み");
        await peer.getByText("確定済み", { exact: true }).waitFor();
        assert.ok(reads() >= before + 2);
        const settled = reads();
        const edit = page.getByRole("textbox").first();
        await edit.fill("合成復帰");
        await peer.getByText("再読込", { exact: true }).click();
        await peer.getByText("確定済み", { exact: true }).waitFor();
        await delay(1800);
        assert.equal(reads(), settled + 1);
        assert.equal(await edit.inputValue(), "合成復帰");
        await page.getByText("表示名を保存").first().click();
        await show("確定版 4");
        await page.getByText("合成復帰", { exact: true }).waitFor();
        assert.equal(
          requests.filter(([method]) => method === "POST").length,
          writes + 1,
        );
        assert.equal(JSON.parse(await savedCopy()).current.revision, 4);
      } finally {
        await peer.close();
      }
      const monthInput = page.locator(".month-end-editor input[type=month]");
      await page.getByRole("link", { name: "月末確定" }).click();
      await monthInput.fill("2025-02");

      const saved = async () =>
        JSON.parse(JSON.parse(await savedCopy()).current.payload);
      for (const [index, label] of [
        "下書きを保存",
        "初版を確定",
        "訂正版を確定",
      ].entries()) {
        if (index === 2) await page.getByLabel("訂正理由").fill("合成訂正");
        await page.getByRole("button", { name: label }).first().click();
        await show("確定版 " + String(index + 5));
        assert.equal(await monthInput.inputValue(), "2025-02");
        const entry = (await saved()).monthEnds.find(
          (e) => e.month === "2025-02",
        );
        assert.equal(entry.revisions.length, index);
      }
      await page.getByRole("link", { name: "家計簿" }).click();
      const stale = await browser.newPage();
      try {
        await stale.goto(origin + "/#/budget");
        await stale.getByLabel("本人の既定負担割合").first().fill("37");
        await page.getByLabel("本人の既定負担割合").first().fill("43");
        await page.getByRole("button", { name: "世帯設定を保存" }).click();
        await show("確定版 8");
        await stale.getByRole("button", { name: "世帯設定を保存" }).click();
        await stale.getByText("別の端末で更新", { exact: false }).waitFor();
        await stale.reload();
        await stale.getByText("確定版 8", { exact: false }).waitFor();
        assert.equal(
          await stale.getByLabel("本人の既定負担割合").first().inputValue(),
          "43",
        );
      } finally {
        await stale.close();
      }
      assert.equal(
        await page.getByLabel("本人の既定負担割合").first().inputValue(),
        "43",
      );
      await page.getByRole("link", { name: "給与計算" }).click();
      await page
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .fill("340000");
      await page.locator(".payroll-submit").first().click();
      await show("確定版 9");
      assert.ok(
        (await saved()).payrollPlans.some((p) => p.baseMonthlyYen === 340000),
      );
      await click("ホーム");
      await show("確定版 9");
      // A denial answered after this tab switched to the read-only copy must
      // hide it although no storage event reaches the same tab.
      const held = Promise.withResolvers();
      heldState = held;
      await page.evaluate(() => window.dispatchEvent(new Event("hashchange")));
      const pending = await Promise.race([
        held.promise,
        delay(10000, null, { ref: false }),
      ]);
      assert.ok(pending, "遅延させる認証GETが未到達");
      dropProbe = true;
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await show("閲覧のみ");
      await show("最終同期");
      pending.writeHead(403).end("null");
      await show("認証を確認できない");
      assert.equal(await page.getByText("最終同期").count(), 0);
      assert.equal(await savedCopy(), null);
      await page.evaluate(() => {
        for (const event of ["offline", "hashchange", "pageshow"])
          window.dispatchEvent(new Event(event));
      });
      await delay(1800);
      assert.equal(await page.getByText("最終同期").count(), 0);
      assert.equal(await savedCopy(), null);
      assert.equal(
        requests.filter(([method]) => method === "POST").length,
        writes + 7,
      );
      dropProbe = false;
      console.log("sync: two profiles, conflict, offline read-only, denial OK");
      return;
    }
    if (kind === "web") {
      await show("認証を確認できない");
      assert.equal(await page.locator("button").count(), 0);
      await offline(true);
      await page.reload();
      await show("認証を確認できない");
      assert.equal(await copy(), null);
      return;
    }
    await offline(true);
    await page.reload();
    await show("副本はありません");
    await offline(false);
    await show("遠隔で消去できません");
    await click("この端末で有効化");
    const saved = await copy();
    assert.ok(saved);
    await page.evaluate(() => localStorage.setItem("fixture-session", "next"));
    await page.reload();
    await show("オフライン閲覧 オン");
    const latest = await copy();
    assert.notEqual(latest, saved);
    await click("ホーム");
    await offline(true);
    await page.reload();
    await show("閲覧のみ");
    await show("2,300 円");
    await show("2026-12-13T02:00:00.000Z");
    assert.equal(
      await page.locator("input,textarea,button,form,select").count(),
      0,
    );
    assert.equal(await copy(), latest);
    await offline(false);
    await show("確定済み");
    assert.ok(requests.every(([method]) => method === "GET"));
    update = true;
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.ready).update();
    });
    await page.waitForFunction(
      async () => !!(await navigator.serviceWorker.ready).waiting,
    );
    await page.close();
    page = await context.newPage();
    await page.goto(origin);
    await page.waitForFunction(async () =>
      (await caches.keys()).some((k) => k.startsWith("pfp-web-shell-updated-")),
    );
    assert.equal(await copy(), latest);
    await click("端末設定");
    await click("無効化して副本を消去");
    assert.equal(await copy(), null);
    await click("この端末で有効化");
    await click("サインアウト");
    assert.equal(await copy(), null);
    await page.evaluate(() => localStorage.removeItem("fixture-session"));
    await page.reload();
    await click("この端末で有効化");
    await page.evaluate(() =>
      localStorage.setItem("fixture-session", "denied"),
    );
    await page.reload();
    await show("認証を確認できない");
    assert.equal(await copy(), null);
    await page.evaluate(() => localStorage.setItem("fixture-session", "next"));
    await page.reload();
    await click("この端末で有効化");
    await click("ホーム");
    await show("2,300 円");
    assert.equal(await copy(), latest);
    await page.addInitScript(() => {
      window.exposedSnapshot = false;
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (/残高|最終同期|2,300/.test(node.textContent ?? ""))
              window.exposedSnapshot = true;
          }
        }
      }).observe(document, { childList: true, subtree: true });
    });
    for (const code of [503, 403]) {
      delayedProbe = Promise.withResolvers();
      await page.reload({ waitUntil: "domcontentloaded" });
      const response = await Promise.race([
        delayedProbe.promise,
        delay(10000, null, { ref: false }),
      ]);
      assert.ok(response, "接続確認リクエスト未到達");
      await show("接続を確認しています");
      assert.equal(
        await page.evaluate(() =>
          document.documentElement.hasAttribute("data-offline-shell"),
        ),
        true,
      );
      await page.evaluate(() => {
        for (const event of ["online", "storage", "hashchange", "pageshow"])
          window.dispatchEvent(new Event(event));
      });
      assert.equal(await page.evaluate(() => window.exposedSnapshot), false);
      assert.equal(await copy(), latest);
      delayedProbe = undefined;
      response.writeHead(code).end();
      await show("認証を確認できない");
      assert.equal(await page.evaluate(() => window.exposedSnapshot), false);
      assert.equal(await copy(), code === 403 ? null : latest);
      console.log("cached navigation: no snapshot before or after", code);
    }
    console.log(
      "offline default, opt-in, last confirmation, read-only, update, disable, sign-out, denial OK",
    );
  } finally {
    await context.close();
    server.close();
    server.closeAllConnections();
  }
}

async function checkEntries(payload) {
  const folder = await mkdtemp(join(tmpdir(), "pfp-switch-"));
  const page = await browser.newPage({ serviceWorkers: "block" });
  try {
    const old = join(folder, "old.html"),
      archive = join(folder, "old.json"),
      pair = join(folder, "pair");
    const original = pathToFileURL(old).href;
    const entry = "personal-finance-planner:file-state:v1:" + original;
    const ledger = JSON.stringify({
      version: 1,
      region: "synthetic",
      entry,
      revision: 1,
      paths: { [entry]: { state: payload, generation: 1 } },
      receipt: null,
      handoffClosed: false,
      source: {},
      witness: {},
      pathWitness: {},
      retiredWitness: [],
      recovery: null,
    });
    const bytes = JSON.stringify({
      format: "personal-finance-planner:portable-archive:v1",
      payload: ledger,
      sha256: createHash("sha256").update(ledger).digest("hex"),
    });
    await writeFile(archive, bytes);
    await writeFile(old, "<!doctype html><input id=old-editor>");
    await page.goto(original);
    await page.evaluate(
      ([k, v]) => localStorage.setItem(k, v),
      [entry, payload],
    );
    const web = "https://synthetic.invalid";
    await stageEntries(pair, web, 3, true);
    const normal = (await readFile(join(pair, "planner.url"), "utf8"))
      .split("URL=")[1]
      .trim();
    assert.equal(normal, web + "/#/");
    await page.route("**/*", (route) => {
      if (
        route
          .request()
          .url()
          .startsWith(web + "/")
      )
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: "<h1>合成Web</h1>",
        });
      if (route.request().url().startsWith("file:")) return route.continue();
      return route.abort();
    });
    await page.goto(normal);
    await page.getByRole("heading", { name: "合成Web" }).waitFor();
    await page.goto(pathToFileURL(join(pair, "recovery.html")).href);
    await page.getByRole("heading", { name: "復旧専用" }).waitFor();
    assert.equal(
      await page
        .locator("input,textarea,button,script,[contenteditable]")
        .count(),
      0,
    );
    await page.getByRole("link", { name: "本人専用Webを開く" }).click();
    await page.getByRole("heading", { name: "合成Web" }).waitFor();
    assert.equal(page.url(), normal);
    await page.unrouteAll();
    await page.goto(original);
    assert.equal(
      await page.evaluate((k) => localStorage.getItem(k), entry),
      payload,
    );
    assert.equal(await readFile(archive, "utf8"), bytes);
    console.log(
      "synthetic normal and recovery navigation, original storage and archive unchanged",
    );
  } finally {
    await page.close();
    await rm(folder, { force: true, recursive: true });
  }
}
