/* global window */
/**
 * TASK-172 required checks: several tabs of one profile edit at the same time on
 * the real IndexedDB. The order of saves is placed with a barrier on the write,
 * never with a sleep; values only enter through the edit functions of the app.
 *
 * TAB_EDITS_OBSERVE=<file>: runs only the races and writes what became of each
 * value, without judging it. TAB_EDITS_ROOT=<checkout> takes the code from there.
 * Together they give the comparison with an unmodified version.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { build } from "vite";

const BASE = "actuals.payroll.p1.baseMonthlyYen";
const PLAN = "actuals.payroll.p1";

async function bundle() {
  const root = path.resolve(process.env.TAB_EDITS_ROOT || ".");
  const result = await build({
    configFile: false,
    logLevel: "error",
    root,
    build: {
      write: false,
      minify: false,
      target: "es2022",
      lib: {
        entry: path.join(root, "tests/tab-edits-browser.ts"),
        formats: ["iife"],
        name: "tabEdits",
      },
    },
  });
  return [result].flat()[0].output[0].code;
}

async function until(what, test) {
  for (let attempt = 0; attempt < 500; attempt++) {
    if (await test()) return;
    await delay(20);
  }
  assert.fail("timed out waiting for " + what);
}
/** Lets already booked work run, to show that nothing more follows. */
const quiet = () => delay(700);
const byNumber = (left, right) => left - right;

async function world(browser, origin, code) {
  const context = await browser.newContext();
  // Applies operations with the code of the server, away from the tabs.
  const other = await browser.newContext();
  const helper = await other.newPage();
  const load = async (page) => {
    await page.goto(origin);
    await page.addScriptTag({ content: code });
  };
  const run = (page, name, ...args) =>
    page.evaluate(([n, a]) => window.tabs[n](...a), [name, args]);
  await load(helper);
  const server = {
    online: false,
    revision: 1,
    state: await run(helper, "initialState"),
    records: new Map(),
    posts: [],
    applied: [],
    /** Set to a promise: the write happens, its answer waits. */
    held: null,
    document: () => run(helper, "document", server.state),
    /** What another device saves. */
    async elsewhere(change) {
      server.online = true;
      change(server.state);
      server.revision += 1;
    },
    plan: () => server.state.payrollPlans.find(({ id }) => id === "p1"),
  };
  let queue = Promise.resolve();
  const commit = async (op) => {
    const known = server.records.get(op.operationId);
    if (known) return [200, { newRevision: known }];
    if (op.baseRevision !== server.revision)
      return [409, { serverRevision: server.revision }];
    const next = await run(helper, "commit", server.state, op);
    if (!next) return [422, null];
    server.state = next;
    server.revision += 1;
    server.records.set(op.operationId, server.revision);
    server.applied.push(op);
    return [200, { newRevision: server.revision }];
  };
  await context.route("**/api/**", async (route) => {
    if (!server.online) return route.abort();
    const request = route.request();
    const answer = async (status, body) => {
      await route
        .fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify(body),
        })
        .catch(() => undefined);
    };
    if (request.url().endsWith("/api/diff")) {
      const op = request.postDataJSON();
      server.posts.push(op);
      const { held } = server;
      const result = (queue = queue.then(() => commit(op)));
      const [status, body] = await result;
      await held;
      return answer(status, body);
    }
    const id = request.url().split("/api/ops/")[1];
    const newRevision = server.records.get(id);
    return answer(
      200,
      newRevision
        ? { found: true, operationId: id, newRevision }
        : { found: false, operationId: id },
    );
  });

  const wrap = (page) => {
    const call = (name, ...args) => run(page, name, ...args);
    const api = {
      page,
      call,
      conflicts: () => call("conflicts"),
      async only() {
        const items = await api.conflicts();
        assert.equal(items.length, 1, "one conflict: " + JSON.stringify(items));
        return items[0];
      },
      plan: async () =>
        (await call("shown"))?.payrollPlans.find(({ id }) => id === "p1"),
      stored: () => call("stored"),
      reconcile: () => call("reconcile", server.revision, server.state),
      async chooseValue(at, value) {
        const item = (await api.conflicts()).find((each) => each.path === at);
        assert.ok(item, "conflict at " + at);
        const index = item.values.findIndex((each) =>
          typeof value === "function" ? value(each) : each === value,
        );
        assert.ok(index >= 0, "candidate " + JSON.stringify(item.values));
        return call("choose", at, index);
      },
    };
    return api;
  };
  const w = {
    context,
    server,
    /** A page with the code, but without a controller. */
    async page() {
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await load(page);
      return wrap(page);
    },
    async tab(options) {
      const tab = await w.page();
      await tab.call("open", server.revision, server.state, options);
      return tab;
    },
    /** Reconnects until the server has everything and nothing waits here. */
    async settle(tab) {
      server.online = true;
      // A step that the tab booked itself may hold the sender lock meanwhile.
      await until("everything to be confirmed", async () => {
        await tab.reconcile();
        await tab.call("flushNow");
        return !(await tab.call("hasPending"));
      });
      const { localState } = await tab.stored();
      const document = await server.document();
      assert.deepEqual(localState.actuals.payroll, document.actuals.payroll);
      const ids = server.applied.map(({ operationId }) => operationId);
      assert.equal(new Set(ids).size, ids.length, "each operation once");
    },
    async close() {
      await context.close();
      await other.close();
    },
  };
  return w;
}

/** Both saves stand at the write; then one finishes, and the other goes on. */
async function dueTogether(tabs, order) {
  for (const tab of tabs) await tab.call("arm");
  for (const tab of tabs) await tab.call("start", "flushNow");
  for (const tab of tabs) await until("both writes", () => tab.call("blocked"));
  for (const index of order) {
    await tabs[index].call("release");
    await tabs[index].call("settle");
  }
}
/** One save after the other; no tab hears of the other. */
async function noticeWithheld(tabs, order) {
  for (const index of order) await tabs[index].call("flushNow");
}
/** The control: the notice is handled before the second save. */
async function noticeHandled(tabs, order) {
  const [first, second] = order;
  await tabs[first].call("flushNow");
  await tabs[second].call("reload");
  await tabs[second].call("flushNow");
}
const timings = {
  "due together": dueTogether,
  "notice withheld": noticeWithheld,
  "notice handled": noticeHandled,
};
const orders = { "A then B": [0, 1], "B then A": [1, 0] };
const items = {
  M2: [
    ["type", { baseMonthlyYen: 110000 }],
    ["type", { baseMonthlyYen: 120000 }],
  ],
  M3: [
    ["type", { baseMonthlyYen: 110000 }],
    ["type", { taxableAllowanceMonthlyYen: 25000 }],
  ],
  "M3 leaves of one row": [
    ["typeRow", "row-1", { amountYen: 81000 }],
    ["typeRow", "row-1", { memo: "Bのメモ" }],
  ],
  "M3 two rows": [
    ["typeRow", "row-1", { amountYen: 81000 }],
    ["typeRow", "row-2", { amountYen: 82000 }],
  ],
};

/** Where each entered value is after both saves and in a tab opened afresh. */
async function race(w, item, timing, order) {
  const tabs = [await w.tab({ deaf: true }), await w.tab({ deaf: true })];
  for (const [index, [name, ...args]] of items[item].entries())
    await tabs[index].call(name, ...args);
  await timings[timing](tabs, orders[order]);
  const copy = await tabs[0].stored();
  for (const { page } of tabs) await page.close();
  const fresh = await w.tab();
  const conflicts = await fresh.conflicts();
  const text = JSON.stringify([
    copy.localState,
    copy.syncMeta.pendingConflicts ?? [],
  ]);
  const screen = JSON.stringify([
    await fresh.call("shown"),
    conflicts.map(({ values }) => values),
  ]);
  const entered = items[item].map(
    ([, ...args]) => Object.entries(args.at(-1))[0],
  );
  const has = (where, [field, value]) =>
    where.includes(`"${field}":${JSON.stringify(value)}`) ||
    conflicts.some(
      ({ path: at, values }) => at.endsWith(field) && values.includes(value),
    );
  return {
    fresh,
    conflicts,
    observed: {
      item,
      timing,
      order,
      saveGeneration: copy.gate?.saveGeneration ?? null,
      queuedDiffs: copy.syncMeta.queuedDiffs.length,
      inFlight: copy.syncMeta.inFlight?.operationId ?? null,
      conflicts: conflicts.map(({ path: at, values, base, item: raw }) => ({
        path: at,
        base,
        values,
        origins: [raw.localOrigin, raw.remoteOrigin],
      })),
      lost: entered
        .filter((each) => !has(text, each) || !has(screen, each))
        .map(([field, value]) => `${field}=${String(value)}`),
    },
  };
}

async function twoCandidates(w, options = { deaf: true }) {
  const a = await w.tab(options);
  const b = await w.tab(options);
  await a.call("type", { baseMonthlyYen: 110000 });
  await b.call("type", { baseMonthlyYen: 120000 });
  await a.call("flushNow");
  await b.call("flushNow");
  await a.call("reload");
  return [a, b];
}
const sorted = ({ values }) => [...values].sort(byNumber);

/**
 * What can happen while both values are already up for choice. `reached` tells
 * whether the choice was there at all.
 */
const windows = {
  "another tab saves": async (w, _tabs, late) => {
    await late.call("type", { taxableAllowanceMonthlyYen: 25000 });
    await late.call("flushNow");
  },
  "another tab saves the same item": async (w, _tabs, late) => {
    await late.call("type", { baseMonthlyYen: 130000 });
    await late.call("flushNow");
  },
  "a late notice": async (_w, [a, b]) => {
    await b.call("reload");
    await a.call("reload");
  },
  "a page is reloaded": async (w, [, b]) => {
    await b.page.reload();
  },
  "the server moves on": async (w, tabs) => {
    await w.server.elsewhere((state) => {
      state.payrollPlans[0].averageMonthlyOvertimeMinutes = 900;
    });
    for (const tab of tabs) await tab.reconcile();
  },
  "the server gets a third value": async (w, tabs) => {
    await w.server.elsewhere((state) => {
      state.payrollPlans[0].baseMonthlyYen = 400000;
    });
    for (const tab of tabs) await tab.reconcile();
  },
};
async function candidateWindow(w, name) {
  // B hears of A's save while it still has its own value: both are listed.
  const a = await w.tab({ deaf: true });
  const b = await w.tab({ deaf: true });
  const late = await w.tab({ deaf: true });
  await a.call("type", { baseMonthlyYen: 110000 });
  await a.call("flushNow");
  await b.call("type", { baseMonthlyYen: 120000 });
  await b.call("reload");
  await b.call("flushNow");
  await a.call("reload");
  const before = await b.conflicts();
  const reached = before.some(
    ({ path: at, values }) =>
      at === BASE && values.includes(110000) && values.includes(120000),
  );
  await windows[name](w, [a, b], late);
  const fresh = await w.tab();
  const after = await fresh.conflicts();
  const listed = after.find(({ path: at }) => at === BASE)?.values ?? [];
  return {
    fresh,
    observed: {
      window: name,
      reached,
      before: before.map(({ path: at, values, base, item }) => ({
        path: at,
        values,
        base,
        origins: [item.localOrigin, item.remoteOrigin],
      })),
      after: after.map(({ path: at, values, base, item }) => ({
        path: at,
        values,
        base,
        origins: [item.localOrigin, item.remoteOrigin],
      })),
      lost: [110000, 120000].filter((value) => !listed.includes(value)),
    },
  };
}

const raceChecks = {};
for (const item of Object.keys(items))
  for (const timing of Object.keys(timings))
    for (const order of Object.keys(orders))
      for (const round of item.includes(" ") || timing === "notice handled"
        ? [1]
        : [1, 2, 3])
        raceChecks[`${item}: ${timing}, ${order}, ${round}`] = async (w) => {
          const { fresh, conflicts, observed } = await race(
            w,
            item,
            timing,
            order,
          );
          assert.deepEqual(observed.lost, []);
          if (item === "M2") {
            assert.equal(conflicts.length, 1);
            assert.deepEqual(sorted(conflicts[0]), [110000, 120000]);
            assert.equal(conflicts[0].base, 100000);
            // The choice, whichever, is what the server gets in the end.
            const wanted = round === 2 ? 110000 : 120000;
            assert.equal(await fresh.chooseValue(BASE, wanted), true);
            await w.settle(fresh);
            assert.equal(w.server.plan().baseMonthlyYen, wanted);
          } else {
            assert.deepEqual(conflicts, []);
            await w.settle(fresh);
            const server = JSON.stringify(w.server.state);
            for (const [, ...args] of items[item])
              for (const [field, value] of Object.entries(args.at(-1)))
                assert.ok(
                  server.includes(`"${field}":${JSON.stringify(value)}`),
                  field,
                );
          }
        };

const windowChecks = Object.fromEntries(
  Object.keys(windows).map((name) => [
    name,
    async (w) => {
      const { fresh, observed } = await candidateWindow(w, name);
      assert.equal(observed.reached, true, "the choice was there before");
      assert.deepEqual(observed.lost, []);
      const { before, after } = observed;
      const ids = (list) =>
        list
          .find(({ path: at }) => at === BASE)
          .origins.flatMap((origin) => origin.ids);
      if (name !== "another tab saves the same item")
        assert.deepEqual(ids(after).sort(), ids(before).sort());
      else
        assert.deepEqual(sorted(await fresh.only()), [110000, 120000, 130000]);
      // A choice that is still open sends nothing.
      w.server.online = true;
      await fresh.call("flushNow");
      assert.equal(w.server.posts.length, 0);
    },
  ]),
);

const choiceChecks = {
  "three tabs: each value can be chosen": async (w) => {
    const tabs = [await w.tab(), await w.tab(), await w.tab()];
    for (const [index, tab] of tabs.entries())
      await tab.call("type", { baseMonthlyYen: 110000 + index * 10000 });
    await dueTogether(tabs, [1, 2, 0]);
    const last = await w.tab();
    assert.deepEqual(sorted(await last.only()), [110000, 120000, 130000]);
    assert.equal(await last.chooseValue(BASE, w.wanted), true);
    assert.deepEqual(await last.conflicts(), []);
    await w.settle(last);
    assert.equal(w.server.plan().baseMonthlyYen, w.wanted);
  },
  "two tabs and another device: each value can be chosen": async (w) => {
    const [, b] = await twoCandidates(w);
    await w.server.elsewhere((state) => {
      state.payrollPlans[0].baseMonthlyYen = 130000;
    });
    await b.reconcile();
    assert.deepEqual(sorted(await b.only()), [110000, 120000]);
    const kept = w.wanted === 130000 ? 120000 : w.wanted;
    assert.equal(await b.chooseValue(BASE, kept), true);
    assert.deepEqual((await b.only()).values, [kept, 130000]);
    assert.equal(await b.chooseValue(BASE, w.wanted), true);
    await w.settle(b);
    assert.equal(w.server.plan().baseMonthlyYen, w.wanted);
  },
};

const otherChoices = {
  "a choice on an old screen changes nothing": async (w) => {
    const [a, b] = await twoCandidates(w);
    await a.call("remember");
    assert.equal(await b.chooseValue(BASE, 110000), true);
    const values = async () => {
      const { localState, committedBase, syncMeta, gate } = await b.stored();
      const { pendingConflicts, queuedDiffs } = syncMeta;
      return [localState, committedBase, pendingConflicts, queuedDiffs, gate];
    };
    const before = await values();
    assert.equal(await a.call("chooseRemembered", "local"), false);
    assert.deepEqual(await values(), before);
    assert.equal((await a.plan()).baseMonthlyYen, 110000);
  },
  "a choice shown before another item was saved elsewhere": async (w) => {
    const c = await w.tab({ deaf: true });
    // A and B hear of every save.
    const [a] = await twoCandidates(w, {});
    await a.call("remember");
    await c.call("type", { taxableAllowanceMonthlyYen: 25000 });
    await c.call("flushNow");
    await until(
      "the notice",
      async () => (await a.plan()).taxableAllowanceMonthlyYen === 25000,
    );
    const { localState, syncMeta, gate } = await a.stored();
    for (const choice of ["local", "remote"])
      assert.equal(await a.call("chooseRemembered", choice), false);
    const after = await a.stored();
    assert.deepEqual(after.localState, localState);
    assert.deepEqual(
      after.syncMeta.pendingConflicts,
      syncMeta.pendingConflicts,
    );
    assert.deepEqual(after.gate, gate);
    assert.equal(w.server.posts.length, 0);
    assert.deepEqual(sorted(await a.only()), [110000, 120000]);
    assert.equal(await a.chooseValue(BASE, 110000), true);
    await w.settle(a);
    assert.equal(w.server.plan().baseMonthlyYen, 110000);
    assert.equal(w.server.plan().taxableAllowanceMonthlyYen, 25000);
  },
  "a choice without the third value is asked again": async (w) => {
    const c = await w.tab({ deaf: true });
    const [, b] = await twoCandidates(w);
    await b.call("remember");
    await c.call("type", { baseMonthlyYen: 130000 });
    await c.call("flushNow");
    assert.equal(await b.call("chooseRemembered", "local"), false);
    assert.deepEqual(sorted(await b.only()), [110000, 120000, 130000]);
  },
  "an explicit return to the old amount": async (w) => {
    const a = await w.tab({ deaf: true });
    const b = await w.tab({ deaf: true });
    const saved = (yen) =>
      until("the save of " + yen, async () => {
        const { localState } = await a.stored();
        return localState.actuals.payroll.p1.baseMonthlyYen === yen;
      });
    await a.call("type", { baseMonthlyYen: 110000 });
    await saved(110000);
    await a.call("type", { baseMonthlyYen: 100000 });
    await saved(100000);
    await b.call("type", { baseMonthlyYen: 120000 });
    await b.call("flushNow");
    assert.deepEqual(sorted(await b.only()), [100000, 120000]);
    assert.equal(await b.chooseValue(BASE, 100000), true);
    await w.settle(b);
    assert.equal(w.server.plan().baseMonthlyYen, 100000);
  },
  "an edit on top of the received value is no conflict": async (w) => {
    const a = await w.tab();
    const b = await w.tab();
    await a.call("type", { baseMonthlyYen: 110000 });
    await a.call("flushNow");
    await until(
      "the notice",
      async () => (await b.plan()).baseMonthlyYen === 110000,
    );
    await b.call("type", { baseMonthlyYen: 120000 });
    await b.call("flushNow");
    assert.deepEqual(await b.conflicts(), []);
    await w.settle(b);
    assert.equal(w.server.plan().baseMonthlyYen, 120000);
  },
  "the same value of two tabs is listed once": async (w) => {
    const c = await w.tab({ deaf: true });
    const [a] = await twoCandidates(w);
    await c.call("type", { baseMonthlyYen: 110000 });
    await c.call("flushNow");
    await a.call("reload");
    const item = await a.only();
    assert.deepEqual(sorted(item), [110000, 120000]);
    const { localOrigin, remoteOrigin } = item.item;
    assert.deepEqual(
      [localOrigin.ids.length, remoteOrigin.ids.length].sort(byNumber),
      [1, 2],
    );
  },
};
for (const hears of [false, true])
  otherChoices[
    "the same value of a third tab stays when the second types on" +
      (hears ? ", after the notice" : "")
  ] = async (w) => {
    const c = await w.tab({ deaf: true });
    const [, b] = await twoCandidates(w);
    await c.call("type", { baseMonthlyYen: 120000 });
    await c.call("flushNow");
    if (hears) await b.call("reload");
    await b.call("type", { baseMonthlyYen: 130000 });
    await b.call("flushNow");
    const d = await w.tab();
    assert.deepEqual(sorted(await d.only()), [110000, 120000, 130000]);
    assert.equal(await d.chooseValue(BASE, 120000), true);
    await w.settle(d);
    assert.equal(w.server.plan().baseMonthlyYen, 120000);
  };
for (const [order, sequence] of Object.entries(orders)) {
  otherChoices[`two choices at the same time, ${order}`] = async (w) => {
    const tabs = await twoCandidates(w);
    // Each tab chooses the value of the other one.
    const chosen = [];
    for (const tab of tabs) {
      chosen.push((await tab.only()).values[1]);
      await tab.call("arm");
      await tab.call("startChoice", "remote");
      await until("the choice", () => tab.call("blocked"));
    }
    const results = [];
    for (const index of sequence) {
      await tabs[index].call("release");
      results.push((await tabs[index].call("settle"))[0]);
    }
    assert.deepEqual(results, [true, false]);
    const winner = chosen[sequence[0]];
    await w.settle(tabs[sequence[1]]);
    assert.equal(w.server.plan().baseMonthlyYen, winner);
  };
  for (const wanted of ["deleted", "kept"])
    otherChoices[`deleted against edited, ${order}: ${wanted}`] = async (w) => {
      const tabs = [await w.tab({ deaf: true }), await w.tab({ deaf: true })];
      await tabs[0].call("deletePlan");
      await tabs[1].call("type", { baseMonthlyYen: 120000 });
      await dueTogether(tabs, sequence);
      const c = await w.tab();
      const item = await c.only();
      assert.equal(item.path, PLAN);
      const isDeleted = (value) => value === "(deleted)";
      assert.equal(
        await c.chooseValue(PLAN, (value) =>
          wanted === "deleted" ? isDeleted(value) : !isDeleted(value),
        ),
        true,
      );
      await w.settle(c);
      assert.equal(
        w.server.plan()?.baseMonthlyYen,
        wanted === "deleted" ? undefined : 120000,
      );
    };
}

const sendChecks = {
  "alternating saves without a notice": async (w) => {
    const a = await w.tab({ deaf: true });
    const b = await w.tab({ deaf: true });
    for (const step of [1, 2, 3]) {
      await a.call("type", { baseMonthlyYen: 110000 + step });
      await a.call("flushNow");
      await b.call("type", { taxableAllowanceMonthlyYen: 25000 + step });
      await b.call("flushNow");
    }
    await a.page.close();
    await b.page.close();
    const c = await w.tab();
    assert.deepEqual(await c.conflicts(), []);
    await w.settle(c);
    assert.equal(w.server.plan().baseMonthlyYen, 110003);
    assert.equal(w.server.plan().taxableAllowanceMonthlyYen, 25003);
  },
  "an old tab sends nothing after a conflict": async (w) => {
    const a = await w.tab({ deaf: true });
    const b = await w.tab({ deaf: true });
    await a.call("type", { baseMonthlyYen: 110000 });
    await a.call("flushNow");
    await b.call("type", { baseMonthlyYen: 120000 });
    await b.call("flushNow");
    assert.deepEqual(await a.conflicts(), [], "A has not heard of it");
    w.server.online = true;
    await a.call("flushNow");
    await quiet();
    assert.equal(w.server.posts.length, 0);
    assert.deepEqual(sorted(await a.only()), [110000, 120000]);
  },
  "edits behind an operation of unknown fate stay apart (TASK-174)": async (
    w,
  ) => {
    const a = await w.tab({ deaf: true });
    const b = await w.tab({ deaf: true });
    await b.call("type", { baseMonthlyYen: 120000 });
    await a.call("type", { baseMonthlyYen: 110000 });
    await a.call("flushNow");
    // The answer to 110000 was lost: these two edits are kept behind it.
    await a.call("type", { baseMonthlyYen: 105000 });
    await a.call("flushNow");
    await b.call("flushNow");
    w.server.online = true;
    for (const tab of [a, b]) {
      await tab.reconcile();
      await tab.call("flushNow");
    }
    const kept = await a.call("pending");
    assert.deepEqual(
      kept
        .flat()
        .map(([, value]) => value.baseMonthlyYen)
        .sort(byNumber),
      [105000, 120000],
    );
    const { localState } = await a.stored();
    assert.equal(localState.actuals.payroll.p1.baseMonthlyYen, 110000);
    assert.equal(w.server.posts.length, 0);
  },
  "a write dies halfway": async (w) => {
    const [, b] = await twoCandidates(w);
    const before = await b.stored();
    await b.call("abortNextWrite");
    assert.equal(await b.chooseValue(BASE, 110000), false);
    assert.deepEqual(await b.stored(), before);
    assert.deepEqual(sorted(await b.only()), [110000, 120000]);
    await b.call("type", { taxableAllowanceMonthlyYen: 25000 });
    await b.call("abortNextWrite");
    await b.call("start", "flushNow");
    await b.call("settle");
    await b.call("flushNow");
    const c = await w.tab();
    assert.deepEqual(sorted(await c.only()), [110000, 120000]);
    assert.equal((await c.plan()).taxableAllowanceMonthlyYen, 25000);
  },
  "access is revoked during a save": async (w) => {
    const a = await w.tab();
    const b = await w.tab();
    await b.call("type", { baseMonthlyYen: 120000 });
    await b.call("arm");
    await b.call("start", "flushNow");
    await until("the write", () => b.call("blocked"));
    await a.call("revoke");
    await b.call("release");
    await b.call("settle");
    await quiet();
    assert.equal((await a.stored()) ?? null, null);
  },
};
for (const unlocked of [false, true])
  sendChecks[
    "a late answer settles its own operation" + (unlocked ? ", no locks" : "")
  ] = async (w) => {
    const options = { deaf: true, unlocked };
    const a = await w.tab(options);
    const b = await w.tab(options);
    const c = await w.tab(options);
    await a.call("type", { baseMonthlyYen: 110000 });
    await b.call("type", { baseMonthlyYen: 120000 });
    await c.call("type", { taxableAllowanceMonthlyYen: 25000 });
    let answer;
    w.server.held = new Promise((resolve) => (answer = resolve));
    w.server.online = true;
    await a.call("start", "flushNow");
    await until("the POST", () => w.server.applied.length === 1);
    w.server.held = null;
    await b.call("start", "flushNow");
    await until(
      "the conflict",
      async () =>
        ((await b.stored()).syncMeta.pendingConflicts ?? []).length === 1,
    );
    await c.call("start", "flushNow");
    await until(
      "the other item",
      async () =>
        (await c.stored()).localState.actuals.payroll.p1
          .taxableAllowanceMonthlyYen === 25000,
    );
    answer();
    for (const tab of [a, b, c]) await tab.call("settle");
    await quiet();
    assert.equal(w.server.posts.length, 1);
    const d = await w.tab({ unlocked });
    assert.deepEqual(sorted(await d.only()), [110000, 120000]);
    assert.equal((await d.plan()).taxableAllowanceMonthlyYen, 25000);
    assert.equal(await d.chooseValue(BASE, 120000), true);
    for (const { path: at } of await d.conflicts())
      await d.chooseValue(at, 120000);
    await w.settle(d);
    assert.equal(w.server.plan().baseMonthlyYen, 120000);
    assert.equal(w.server.plan().taxableAllowanceMonthlyYen, 25000);
  };

const versionChecks = {
  "a page of the first version is open": async (w) => {
    const seed = await w.tab();
    await seed.call("type", { baseMonthlyYen: 110000 });
    await seed.call("flushNow");
    await seed.page.close();
    const old = await w.page();
    await old.call("openAsFirstVersion");
    const fresh = await w.page();
    await fresh.call("startOpen", w.server.revision, w.server.state);
    await until("the hold", async () =>
      (await fresh.call("holds")).includes("blocked"),
    );
    assert.equal(await fresh.call("hasState"), false, "no input yet");
    // The old page can still save what is typed there.
    await old.call("writeAsFirstVersion", 115000);
    await quiet();
    assert.equal(await fresh.call("hasState"), false);
    await old.page.close();
    await fresh.call("opened");
    assert.deepEqual(await fresh.call("holds"), ["blocked", null]);
    assert.equal((await fresh.plan()).baseMonthlyYen, 115000);
    const late = await w.page();
    assert.equal(await late.call("openOld", 1), "VersionError");
    assert.equal(await late.call("openOld", 2), "VersionError");
    assert.equal(await fresh.call("databaseVersion"), 3);
  },
  "the page of the first version is reloaded": async (w) => {
    await (await w.tab()).page.close();
    const old = await w.page();
    await old.call("openAsFirstVersion");
    const fresh = await w.page();
    await fresh.call("startOpen", w.server.revision, w.server.state);
    await until("the hold", async () =>
      (await fresh.call("holds")).includes("blocked"),
    );
    await old.page.reload();
    await fresh.call("opened");
    assert.equal((await fresh.plan()).baseMonthlyYen, 100000);
    // Edits work in both afterwards.
    await fresh.call("type", { baseMonthlyYen: 120000 });
    await fresh.call("flushNow");
    await w.settle(await w.tab());
    assert.equal(w.server.plan().baseMonthlyYen, 120000);
  },
};

const groups = {
  "same and different items": raceChecks,
  "candidates already listed": windowChecks,
  choices: Object.fromEntries([
    ...Object.entries(choiceChecks).flatMap(([name, check]) =>
      [110000, 120000, 130000].map((wanted) => [
        `${name}: ${wanted}`,
        (w) => check(Object.assign(w, { wanted })),
      ]),
    ),
    ...Object.entries(otherChoices),
  ]),
  "sending and storage": sendChecks,
  "earlier version": versionChecks,
};

async function observe(open) {
  const trials = [];
  const add = async (run) => {
    const w = await open();
    try {
      trials.push((await run(w)).observed);
    } catch (error) {
      trials.push({ failed: String(error?.message ?? error).slice(0, 300) });
    } finally {
      await w.close();
    }
  };
  for (const item of Object.keys(items))
    for (const timing of Object.keys(timings))
      for (const order of Object.keys(orders))
        for (const round of [1, 2, 3])
          await add(async (w) => {
            const result = await race(w, item, timing, order);
            Object.assign(result.observed, { round });
            return result;
          });
  for (const name of Object.keys(windows))
    for (let round = 0; round < 3; round++)
      await add((w) => candidateWindow(w, name));
  return trials;
}

export async function checkTabEdits(browser) {
  const code = await bundle();
  const web = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end("<!doctype html><title>tab edits</title>");
  });
  web.listen(0, "127.0.0.1");
  await once(web, "listening");
  const origin = "http://127.0.0.1:" + web.address().port + "/";
  const open = () => world(browser, origin, code);
  const failures = [];
  let passed = 0;
  try {
    if (process.env.TAB_EDITS_OBSERVE) {
      const trials = await observe(open);
      await writeFile(
        process.env.TAB_EDITS_OBSERVE,
        JSON.stringify(trials, null, 2) + "\n",
      );
      return;
    }
    for (const [group, checks] of Object.entries(groups)) {
      if (process.env.TAB_EDITS_GROUP && group !== process.env.TAB_EDITS_GROUP)
        continue;
      for (const [name, check] of Object.entries(checks)) {
        const w = await open();
        try {
          // A barrier that is never reached must fail, not hang the run.
          await Promise.race([
            check(w),
            delay(60000, undefined, { ref: false }).then(() =>
              assert.fail("check did not finish"),
            ),
          ]);
          passed += 1;
          console.log("TASK-172 " + group + ": " + name + " OK");
        } catch (error) {
          failures.push(group + ": " + name);
          console.log("TASK-172 " + group + ": " + name + " FAILED");
          console.log(String(error?.message ?? error).slice(0, 800));
        } finally {
          await w.close();
        }
      }
    }
  } finally {
    web.close();
  }
  assert.deepEqual(failures, [], "TASK-172 tab edit checks");
  console.log(`TASK-172 tab edits: ${passed} checks OK`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const browser = await chromium.launch({
    channel: process.env.PORTABLE_BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  try {
    await checkTabEdits(browser);
  } finally {
    await browser.close();
  }
}
