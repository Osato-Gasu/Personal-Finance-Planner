/* global document, window */
/**
 * TASK-172 required checks on the screen of the private app: several values of
 * one item are all offered, and pages of an earlier version hold the new one
 * back. Needs dist/sync and dist/test-only (npm run test:web builds both).
 *
 * TAB_EDITS_OLD_APPS=<dir>;<dir>: dist/sync folders of real earlier versions,
 * which then stand in for the earlier pages of the last checks.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const DB_NAME = "pfp-local-first-v1";
const PLAN_ID = "payroll-self-2026";
const types = {
  ".js": "text/javascript",
  ".html": "text/html",
  ".css": "text/css",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
};

async function readApp(root) {
  const files = new Map();
  for (const file of await readdir(root, {
    recursive: true,
    withFileTypes: true,
  }))
    if (file.isFile()) {
      const name = (file.parentPath + "/" + file.name).replaceAll("\\", "/");
      files.set(
        name.slice(root.replaceAll("\\", "/").length),
        await readFile(name),
      );
    }
  return files;
}

const plan = {
  id: PLAN_ID,
  memberId: "member-self",
  targetYear: 2026,
  active: true,
  baseMonthlyYen: 100000,
  taxableAllowanceMonthlyYen: 20000,
  averageMonthlyOvertimeMinutes: 600,
  scheduledMonthlyMinutes: 9600,
  overtimeRateBasisPoints: 12500,
  monthlyNonTaxableCommutingYen: 0,
  commutingFuelEstimate: {
    averageWorkdaysPerMonthTenths: 200,
    roundTripDistanceKmTenths: 100,
    fuelEfficiencyKmPerLiterTenths: 150,
    gasolinePriceYenPerLiter: 170,
  },
  commutingAllowanceMode: "none",
  nonTaxableCommutingAllowanceYenPerWorkday: 0,
  bonuses: [],
};

/** The app and its server in memory; `app` is the version that is served. */
async function startServer(app) {
  const { syntheticHistory } = await import("../dist/test-only/migration.mjs");
  const { applyDomainDiffsToAppState } =
    await import("../dist/test-only/diff-api.mjs");
  const { appStateToLocalFirstDocument } =
    await import("../dist/test-only/local-first-projection.mjs");
  const state = { ...syntheticHistory(), payrollPlans: [plan] };
  const model = { app, online: false, revision: 1, state, posts: 0 };
  const records = new Map();
  const json = (res, status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const web = createServer((req, res) => {
    const url = req.url.split("?")[0];
    if (url === "/api/state")
      return json(res, 200, {
        revision: model.revision,
        savedAt: "2026-12-24T00:00:00.000Z",
        history: [],
        payload: JSON.stringify(model.state),
      });
    if (url === "/api/diff-state")
      return json(res, 200, {
        revision: model.revision,
        state: appStateToLocalFirstDocument(model.state),
        tombstones: [],
        updatedAt: "2026-12-24T00:00:00.000Z",
      });
    if (url.startsWith("/api/ops/")) {
      const operationId = url.slice("/api/ops/".length);
      const newRevision = records.get(operationId);
      return json(
        res,
        200,
        newRevision
          ? { found: true, operationId, newRevision }
          : { found: false, operationId },
      );
    }
    if (url === "/api/diff") {
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (part) => (raw += part));
      req.on("end", () => {
        // Refused for now, before anything is written: no answer is lost.
        if (!model.online) return json(res, 503, null);
        model.posts += 1;
        const op = JSON.parse(raw);
        const known = records.get(op.operationId);
        if (known) return json(res, 200, { newRevision: known });
        if (op.baseRevision !== model.revision)
          return json(res, 409, { serverRevision: model.revision });
        const applied = applyDomainDiffsToAppState(model.state, op.diffs, []);
        if (!applied.ok) return json(res, 422, { error: "refused" });
        model.state = applied.nextState;
        model.revision += 1;
        records.set(op.operationId, model.revision);
        return json(res, 200, { newRevision: model.revision });
      });
      return undefined;
    }
    const body =
      model.app.get(url === "/" ? "/index.html" : url) ?? app.get(url);
    if (!body) return res.writeHead(404).end();
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Type",
      types[extname(url === "/" ? ".html" : url)] ?? "text/html",
    );
    return res.end(body);
  });
  web.listen(0, "127.0.0.1");
  await once(web, "listening");
  return {
    model,
    origin: "http://127.0.0.1:" + web.address().port,
    close: () => web.close(),
  };
}

const salaryOf = (page) =>
  page.getByRole("spinbutton", { name: /基本給/ }).first();
const box = (page) => page.locator(".sync-conflict-box");

async function openPayroll(context, origin, { isDeaf, isHeld } = {}) {
  const page = await context.newPage();
  if (isDeaf)
    await page.addInitScript(() => {
      delete window.BroadcastChannel;
    });
  page.setDefaultTimeout(10000);
  await page.goto(origin + "/#/payroll");
  if (!isHeld) await salaryOf(page).waitFor();
  return page;
}

/** The stored amount, read beside the app at whatever version there is. */
const storedSalary = (page) =>
  page.evaluate(
    ([name, id]) =>
      new Promise((resolve, reject) => {
        const open = window.indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db
            .transaction("state", "readonly")
            .objectStore("state")
            .get("localState");
          read.onsuccess = () => {
            db.close();
            resolve(read.result?.actuals.payroll[id]?.baseMonthlyYen);
          };
          read.onerror = () => reject(read.error);
        };
      }),
    [DB_NAME, PLAN_ID],
  );

async function until(what, test) {
  const end = Date.now() + 12000;
  while (Date.now() < end) {
    if (await test()) return;
    await delay(30);
  }
  assert.fail("timed out waiting for " + what);
}

/** Types on a page; `isStored` also waits until the device has it. */
async function enter(page, yen, isStored = true) {
  await salaryOf(page).fill(String(yen));
  await salaryOf(page).blur();
  if (isStored)
    await until(
      "the save of " + yen,
      async () => (await storedSalary(page)) === yen,
    );
}

const settled = (server, yen) =>
  until(
    "the server to have " + yen,
    () => server.model.state.payrollPlans[0].baseMonthlyYen === yen,
  );

/** Three values of one item: all are listed, and any one can be chosen. */
async function threeValues(context, server, wanted) {
  const pages = [];
  for (let index = 0; index < 3; index++)
    // No notice arrives: every page types before it has heard of the others.
    pages.push(await openPayroll(context, server.origin, { isDeaf: true }));
  await Promise.all(
    pages.map((page, index) => enter(page, 110000 + index * 10000, false)),
  );
  const isListed = async (page) => {
    if ((await box(page).count()) === 0) return false;
    const text = await box(page).textContent();
    return ["110000", "120000", "130000"].every((value) =>
      text.includes(value),
    );
  };
  const last = await openPayroll(context, server.origin);
  await until("the three values", async () => {
    if (await isListed(last)) return true;
    await last.reload();
    await salaryOf(last).waitFor();
    await last.waitForTimeout(300);
    return isListed(last);
  });
  for (const page of pages) await page.close();
  assert.equal(await box(last).getByRole("button").count(), 4);
  assert.equal(server.model.posts, 0);
  const text = await box(last).textContent();
  assert.match(text, /別のタブと競合/);
  assert.match(text, /確定済みの値（100000）/);
  // The value of this screen is named only by its place in the list.
  const own = /候補1: (\d+)/.exec(text)[1];
  server.model.online = true;
  await box(last)
    .getByRole("button", {
      name:
        own === String(wanted)
          ? "この端末の値を採用"
          : new RegExp(`候補\\d+の値（${wanted}）を採用`),
    })
    .click();
  await settled(server, wanted);
  await until("no choice left", async () => (await box(last).count()) === 0);
  // The choices go first; the form is drawn again right after.
  await until(
    "the chosen value on screen",
    async () => (await salaryOf(last).inputValue()) === String(wanted),
  );
  assert.equal(await storedSalary(last), wanted);
}

/**
 * Two values are listed on A when another tab saves another item: A draws the
 * choices anew. A button of the old drawing, still pressed, changes nothing.
 */
async function redrawn(context, server) {
  const a = await openPayroll(context, server.origin);
  const b = await openPayroll(context, server.origin, { isDeaf: true });
  const c = await openPayroll(context, server.origin);
  await enter(a, 110000);
  await enter(b, 120000, false);
  await until("the conflict", async () => {
    await a.reload();
    await salaryOf(a).waitFor();
    await a.waitForTimeout(300);
    return (await box(a).count()) > 0;
  });
  const button = await box(a)
    .getByRole("button", { name: /110000|この端末の値を採用/ })
    .first()
    .elementHandle();
  const text = await box(a).textContent();
  const allowance = (page) =>
    page.getByRole("spinbutton", { name: /手当（月）/ }).first();
  await allowance(c).fill("25000");
  await allowance(c).blur();
  await until(
    "the new drawing",
    async () => !(await button.evaluate((node) => node.isConnected)),
  );
  assert.equal(await box(a).textContent(), text, "the same candidates");
  const stored = await storedSalary(a);
  await button.evaluate((node) => node.click());
  await a
    .locator("#status")
    .filter({ hasText: "前の選択は適用していません" })
    .waitFor();
  assert.equal(await box(a).textContent(), text);
  assert.equal(await storedSalary(a), stored);
  assert.equal(server.model.posts, 0);
  // The present buttons work, here and for the other tab's screen.
  server.model.online = true;
  const wanted = /候補2: (\d+)/.exec(text)[1];
  await box(a)
    .getByRole("button", { name: new RegExp(`候補2の値（${wanted}）を採用`) })
    .click();
  await until("no choice left", async () => (await box(a).count()) === 0);
  await settled(server, Number(wanted));
  assert.equal(
    server.model.state.payrollPlans[0].taxableAllowanceMonthlyYen,
    25000,
  );
}

/** Leaves the database as version `version` did, with an open page or not. */
const asVersion = (page, version, staysOpen) =>
  page.evaluate(
    async ([name, to, keep]) => {
      const request = (open) =>
        new Promise((resolve, reject) => {
          open.onsuccess = () => resolve(open.result);
          open.onerror = () => reject(open.error);
        });
      const from = await request(window.indexedDB.open(name));
      const store = from.transaction("state", "readonly").objectStore("state");
      const [keys, values] = await Promise.all([
        request(store.getAllKeys()),
        request(store.getAll()),
      ]);
      from.close();
      await request(window.indexedDB.deleteDatabase(name));
      const open = window.indexedDB.open(name, to);
      open.onupgradeneeded = () => {
        const created = open.result.createObjectStore("state");
        keys.forEach((key, index) => created.put(values[index], key));
        if (to > 1)
          open.result.createObjectStore("pendingEdits", { keyPath: "id" });
      };
      const db = await request(open);
      if (keep) window.earlierDatabase = db;
      else db.close();
    },
    [DB_NAME, version, staysOpen],
  );

async function heldBack(context, server, text) {
  const page = await openPayroll(context, server.origin, { isHeld: true });
  await box(page).filter({ hasText: text }).waitFor();
  await page.waitForTimeout(700);
  assert.equal(await page.getByRole("spinbutton").count(), 0, "no input yet");
  return page;
}

/** The first version never lets go of the database: only closing it helps. */
async function firstVersion(context, server, old) {
  const current = server.model.app;
  if (old) server.model.app = old;
  const earlier = await openPayroll(context, server.origin);
  await enter(earlier, 110000);
  if (!old) {
    await earlier.goto(server.origin + "/manifest.webmanifest");
    await asVersion(earlier, 1, true);
  }
  server.model.app = current;
  const fresh = await heldBack(context, server, "開いたままです");
  assert.equal(await box(fresh).getByRole("button").count(), 0);
  let yen = 110000;
  if (old) {
    yen = 115000;
    // Reading beside the app would queue behind the waiting conversion.
    await enter(earlier, yen, false);
    await earlier.waitForTimeout(1500);
    assert.equal(await fresh.getByRole("spinbutton").count(), 0);
  }
  await earlier.close();
  await salaryOf(fresh).waitFor();
  assert.equal(await salaryOf(fresh).inputValue(), String(yen));
  await until("no notice", async () => (await box(fresh).count()) === 0);
  server.model.online = true;
  await enter(fresh, 130000);
  await settled(server, 130000);
}

/** The second version cannot be seen: the user says that none is open. */
async function secondVersion(context, server, old) {
  const current = server.model.app;
  if (old) server.model.app = old;
  const earlier = await openPayroll(context, server.origin);
  await enter(earlier, 110000);
  if (!old) {
    await earlier.goto(server.origin + "/manifest.webmanifest");
    await asVersion(earlier, 2, false);
  }
  server.model.app = current;
  const fresh = await heldBack(context, server, "続ける");
  let yen = 110000;
  if (old) {
    // Nothing is converted yet: the earlier page still saves.
    yen = 115000;
    await enter(earlier, yen);
  }
  await box(fresh).getByRole("button", { name: "続ける" }).click();
  await salaryOf(fresh).waitFor();
  assert.equal(await salaryOf(fresh).inputValue(), String(yen));
  if (old) {
    // Left open against the advice: its late save is refused, the entry stays there,
    // and nothing claims that it was saved.
    await enter(earlier, 125000, false);
    await earlier.waitForTimeout(1500);
    assert.equal(await storedSalary(fresh), yen);
    assert.equal(await salaryOf(earlier).inputValue(), "125000");
    const status = await earlier.locator("#nav-sync-status").innerText();
    assert.doesNotMatch(status, /確定済み|保存済み/);
    assert.equal(server.model.posts, 0);
  }
  await earlier.close();
  server.model.online = true;
  await enter(fresh, 130000);
  await settled(server, 130000);
}

export async function checkTabEditsScreen(browser) {
  const app = await readApp("dist/sync");
  const checks = {
    "three values of one item: 110000": (context, server) =>
      threeValues(context, server, 110000),
    "three values of one item: 120000": (context, server) =>
      threeValues(context, server, 120000),
    "three values of one item: 130000": (context, server) =>
      threeValues(context, server, 130000),
    "another item is saved elsewhere": redrawn,
    "a page of database version 1 is open": firstVersion,
    "a page of database version 2 may be open": secondVersion,
  };
  const [first, second] = (process.env.TAB_EDITS_OLD_APPS ?? "")
    .split(";")
    .filter(Boolean);
  if (first) {
    const old = await readApp(first);
    checks["a real page of database version 1"] = (context, server) =>
      firstVersion(context, server, old);
  }
  if (second) {
    const old = await readApp(second);
    checks["a real page of database version 2"] = (context, server) =>
      secondVersion(context, server, old);
  }
  const failures = [];
  const only = process.env.TAB_EDITS_SCREEN;
  for (const [name, check] of Object.entries(checks)) {
    if (only && !name.includes(only)) continue;
    const server = await startServer(app);
    const context = await browser.newContext({ serviceWorkers: "block" });
    try {
      await check(context, server);
      console.log("TASK-172 screen: " + name + " OK");
    } catch (error) {
      failures.push(name);
      console.log("TASK-172 screen: " + name + " FAILED");
      console.log(String(error?.stack ?? error).slice(0, 1200));
      for (const page of context.pages())
        console.log(
          (await page.evaluate(() => document.body.innerText).catch(() => ""))
            .slice(0, 700)
            .replaceAll("\n", " | "),
        );
    } finally {
      await context.close();
      server.close();
    }
  }
  assert.deepEqual(failures, [], "TASK-172 screen checks");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const browser = await chromium.launch({
    channel: process.env.PORTABLE_BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  try {
    await checkTabEditsScreen(browser);
  } finally {
    await browser.close();
  }
}
