/* global window, document, performance, structuredClone */
/**
 * TASK-187 required checks: release, dispatch and reflection gates with two tabs
 * of one profile on the real IndexedDB. Every race is placed with a barrier on a
 * storage call or on a server reply, never with a sleep.
 */
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { once } from "node:events";
import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL, URL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { build } from "vite";

/** Changes one place of the controller for each of `changes`. */
const changing = (changes, done) => ({
  name: "changed-controller",
  enforce: "pre",
  transform(code, id) {
    if (!id.endsWith("/local-first/controller.ts")) return;
    for (const [from, to] of changes) {
      assert.equal(code.split(from).length, 2, "one place to change");
      done();
      code = code.replace(from, () => to);
    }
    return code;
  },
});

/** `changes`: the candidate that a negative control must tell from this one. */
async function bundle(...changes) {
  let changed = 0;
  const result = await build({
    configFile: false,
    logLevel: "error",
    plugins: [changing(changes, () => (changed += 1))],
    build: {
      write: false,
      minify: false,
      target: "es2022",
      lib: {
        entry: path.resolve("tests/operation-gates-browser.ts"),
        formats: ["iife"],
        name: "operationGates",
      },
    },
  });
  assert.equal(changed, changes.length);
  return [result].flat()[0].output[0].code;
}

async function until(what, test) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    if (await test()) return;
    await delay(20);
  }
  assert.fail("timed out waiting for " + what);
}
/** Lets already booked work run, to show that nothing more follows. */
const quiet = () => delay(700);

/** The same clock as in the pages. */
const clock = () => performance.timeOrigin + performance.now();

/** Scripted /api/diff and /api/ops; `hold` keeps the next reply back. */
function fakeServer() {
  const posts = [];
  const checks = [];
  const script = { post: "lost", check: "notFound" };
  const held = [];
  /** Model of the server's conditional write, for the "commit" reply. */
  const model = { revision: 1, records: new Map() };
  const applied = new Map();
  /** When each POST came in, was answered, and each operation was applied. */
  const times = { posts: [], answers: [], confirmed: [] };
  /** Which tab each POST came from, and what was applied, in that order. */
  const tabs = new Map();
  const order = [];
  const seen = (kind, route, id) =>
    order.push({ kind, id, tab: tabs.get(route.request().frame().page()) });
  /** Both requests are past the duplicate check: only the base decides. */
  const commit = (route, id) => {
    const { baseRevision } = route.request().postDataJSON();
    if (baseRevision !== model.revision) return [409, null];
    model.revision += 1;
    model.records.set(id, model.revision);
    applied.set(id, (applied.get(id) ?? 0) + 1);
    times.confirmed.push({ id, at: clock() });
    seen("confirmed", route, id);
    return [200, { newRevision: model.revision }];
  };
  const send = (route, status, body) => {
    const request = route.request();
    if (request.method() === "POST")
      times.answers.push({
        id: request.postDataJSON().operationId,
        status,
        at: clock(),
      });
    return route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  };
  const reply = async (route, kind, id) => {
    if (kind === "lost") return route.abort();
    const json = (status, body) => send(route, status, body);
    if (kind === "ok") return json(200, { newRevision: 2 });
    // The Worker's own refusal; a bare 422 may come from anything in between.
    if (kind === "refused")
      return json(422, {
        error: "Business transition validation failed",
        operationId: id,
      });
    if (kind === "commit") return json(...commit(route, id));
    if (kind === "record") {
      const newRevision = model.records.get(id);
      return json(
        200,
        newRevision === undefined
          ? { found: false, operationId: id }
          : { found: true, operationId: id, newRevision },
      );
    }
    if (kind === "notFound")
      return json(200, { found: false, operationId: id });
    if (kind === "malformed") return json(200, { found: false });
    if (kind === "found")
      return json(200, { found: true, operationId: id, newRevision: 2 });
    return json(Number(kind), null);
  };
  const handle = async (route) => {
    const request = route.request();
    const isPost = request.url().endsWith("/api/diff");
    const id = isPost
      ? request.postDataJSON().operationId
      : request.url().split("/api/ops/")[1];
    if (isPost) {
      times.posts.push({ id, at: clock() });
      seen("received", route, id);
    }
    (isPost ? posts : checks).push(isPost ? request.postDataJSON() : id);
    const want = isPost ? "post" : "check";
    const index = held.findIndex((entry) => entry.want === want);
    if (index >= 0) {
      const [entry] = held.splice(index, 1);
      entry.arrived({
        answer: (kind) => reply(route, kind, id),
        /** Writes now; the answer leaves only when `deliver` is called. */
        commit() {
          const result = commit(route, id);
          return () => send(route, ...result);
        },
      });
      return;
    }
    await reply(route, script[want], id);
  };
  return {
    posts,
    checks,
    script,
    applied,
    times,
    tabs,
    order,
    model,
    handle,
    /** Resolves with the next matching request, which then waits. */
    hold(want) {
      return new Promise((arrived) => held.push({ want, arrived }));
    },
  };
}

async function world(browser, origin, code) {
  const context = await browser.newContext();
  const server = fakeServer();
  await context.route("**/api/**", server.handle);
  const tab = async (options) => {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    if (options?.clock) await page.clock.install({ time: new Date() });
    if (options?.freeze) {
      await page.clock.install({ time: new Date("2026-12-22T00:00:00Z") });
      await page.clock.pauseAt(new Date("2026-12-22T00:01:00Z"));
    }
    await page.goto(origin);
    await page.addScriptTag({ content: code });
    const call = (name, ...args) =>
      page.evaluate(([n, a]) => window.gates[n](...a), [name, args]);
    const name = "tab " + (server.tabs.size + 1);
    server.tabs.set(page, name);
    await call("nameTab", name);
    await call("open", options);
    const api = {
      page,
      name,
      call,
      stored: () => call("stored"),
      /** Saves a value and waits until it is on the device. */
      async save(yen) {
        await call("edit", yen);
        // Behind an unresolved operation the edit is kept beside the snapshot.
        await until(
          "save " + yen,
          async () =>
            salary(await api.stored(), yen) ||
            keptSalaries(await call("pending")).includes(yen),
        );
      },
      async atBarrier() {
        await until("barrier", () => call("blocked"));
      },
    };
    return api;
  };
  return { context, server, tab };
}

const salary = (stored, yen) =>
  stored?.localState.actuals.payroll.p1?.baseMonthlyYen === yen;
const keptSalaries = ({ series }) =>
  series.flatMap(({ edits }) =>
    edits.map(({ newValue }) => newValue.baseMonthlyYen),
  );
const operationId = (stored) => stored.syncMeta.inFlight?.operationId;
const stopped = (stored) =>
  stored.gate?.operations[operationId(stored)]?.state === "halted" ||
  stored.syncMeta.inFlight?.checkHalted === true;
const ticket = (stored) =>
  stored.gate?.operations[operationId(stored)]?.ticket ?? 0;

/** A: 300,000 was sent, the answer lost and the lookup refused for good. */
async function stoppedAt300k(w) {
  const a = await w.tab({ deaf: true });
  await a.call("reconcile", 1, 250000);
  w.server.script.check = "400";
  await a.call("edit", 300000);
  await until("stop", async () => {
    const stored = await a.stored();
    return Boolean(stored) && stopped(stored);
  });
  assert.equal(w.server.posts.length, 1);
  return a;
}

async function assertRefused(w, a, before, restart = true) {
  await a.call("release");
  await a.call("settle");
  await quiet();
  const after = await a.stored();
  assert.deepEqual(after.localState, before.localState);
  assert.deepEqual(after.committedBase, before.committedBase);
  assert.deepEqual(after.syncMeta, before.syncMeta);
  assert.deepEqual(after.gate, before.gate);
  assert.ok(
    after.syncMeta.inFlight?.checkHalted === true ||
      Object.values(after.gate?.operations ?? {}).some(
        (op) => op.state === "halted",
      ),
    "the stop must remain",
  );
  assert.equal(w.server.posts.length, 1, "no POST of the old request");
  if (!restart) return;
  // And after a restart of the browser tab.
  const restarted = await w.tab();
  await quiet();
  assert.equal(stopped(await restarted.stored()), true);
  assert.equal(w.server.posts.length, 1);
}

/** Holds A's release at its commit, applies `change`, then lets it go on. */
function releaseRace(change, restart) {
  return async (w) => {
    const a = await stoppedAt300k(w);
    await a.call("arm");
    await a.call("start", "resumeOperationCheck");
    await a.atBarrier();
    await change(w, a);
    const before = await a.stored();
    w.server.script.check = "notFound";
    await assertRefused(w, a, before, restart);
  };
}

const releaseChecks = {
  "newer save and stop of another tab (same id, save generation only)":
    releaseRace(async (w, a) => {
      const first = await a.stored();
      const b = await w.tab();
      await b.save(360000);
      const next = await b.stored();
      assert.equal(operationId(next), operationId(first));
      assert.equal(ticket(next), ticket(first));
      assert.ok(next.gate.saveGeneration > first.gate.saveGeneration);
    }),
  "newer stop ticket only": releaseRace(async (w, a) => {
    const first = await a.stored();
    const b = await w.tab();
    // Another tab resumes, and its formal lookup stops the operation again.
    await b.call("resumeOperationCheck");
    await until("second stop", async () => {
      const stored = await b.stored();
      return stopped(stored) && ticket(stored) > ticket(first);
    });
    const next = await b.stored();
    assert.equal(next.gate.saveGeneration, first.gate.saveGeneration);
    assert.equal(operationId(next), operationId(first));
    assert.equal(next.syncMeta.sessionToken, first.syncMeta.sessionToken);
  }),
  "session generation only": releaseRace(async (w, a) => {
    const first = await a.stored();
    await a.call("changeSession", "another-session");
    const next = await a.stored();
    assert.deepEqual(next.gate, first.gate);
  }),
  "operation id only": releaseRace(async (w, a) => {
    await a.call("changeOperationId", "33333333-3333-4333-8333-333333333333");
  }, false),
  async "newer save already stored before the press"(w) {
    const a = await stoppedAt300k(w);
    const b = await w.tab();
    await b.save(360000);
    const before = await b.stored();
    w.server.script.check = "notFound";
    await a.call("arm");
    await a.call("start", "resumeOperationCheck");
    await a.atBarrier();
    await assertRefused(w, a, before);
    assert.equal(salary(await a.stored(), 360000), true);
  },
  async "everything unchanged: released and sent once, unchanged"(w) {
    const a = await stoppedAt300k(w);
    const first = await a.stored();
    w.server.script.check = "notFound";
    w.server.script.post = "ok";
    await a.call("resumeOperationCheck");
    await until(
      "confirmation",
      async () => (await a.stored()).syncMeta.inFlight === null,
    );
    assert.equal(w.server.posts.length, 2);
    assert.deepEqual(w.server.posts[1], w.server.posts[0]);
    assert.equal(w.server.posts[1].operationId, operationId(first));
  },
};

/** A's first POST is lost; the next attempt is stopped at its lookup. */
async function lostThenLookup(w) {
  const a = await w.tab({ deaf: true });
  await a.call("reconcile", 1, 250000);
  await a.call("edit", 300000);
  await until("first POST", () => w.server.posts.length === 1);
  await until(
    "lost answer stored",
    async () => (await a.stored()).syncMeta.lastErrorMessage !== null,
  );
  const lookup = w.server.hold("check");
  await a.call("start", "flushNow");
  return { a, lookup: await lookup };
}

/** A's POST is started and its answer kept back while B saves 360,000. */
async function lateAnswer(w, answer) {
  const a = await w.tab({ deaf: true });
  await a.call("reconcile", 1, 250000);
  const post = w.server.hold("post");
  await a.call("edit", 300000);
  const sent = await post;
  const b = await w.tab();
  await b.save(360000);
  const before = await b.stored();
  w.server.script.check = "notFound";
  await sent.answer(answer);
  await delay(1000);
  const after = await b.stored();
  for (const part of ["localState", "committedBase", "syncMeta", "gate"])
    assert.deepEqual(after[part], before[part], answer + " changed " + part);
  assert.equal(w.server.posts.length, 1, "no retry booked by a late answer");
}

const sendChecks = {
  async "a newer save before the POST: nothing is sent"(w) {
    const { a, lookup } = await lostThenLookup(w);
    w.server.script.post = "ok";
    await a.call("arm");
    await lookup.answer("notFound");
    await a.atBarrier();
    const b = await w.tab();
    await b.save(360000);
    const before = await b.stored();
    await a.call("release");
    await a.call("settle");
    await quiet();
    assert.equal(w.server.posts.length, 1, "the old candidate must not leave");
    const after = await b.stored();
    assert.deepEqual(after.localState, before.localState);
    assert.deepEqual(after.syncMeta.inFlight.diffs, w.server.posts[0].diffs);
    assert.deepEqual(after.syncMeta.queuedDiffs, before.syncMeta.queuedDiffs);
  },
  async "nothing newer: the same id, content and base are sent again"(w) {
    const { a, lookup } = await lostThenLookup(w);
    w.server.script.post = "ok";
    await a.call("arm");
    await lookup.answer("notFound");
    await a.atBarrier();
    await a.call("release");
    await a.call("settle");
    await until("resend", () => w.server.posts.length === 2);
    assert.deepEqual(w.server.posts[1], w.server.posts[0]);
  },
  "a late success changes nothing": (w) => lateAnswer(w, "ok"),
  "a late 409 changes nothing": (w) => lateAnswer(w, "409"),
  "a late refusal changes nothing": (w) => lateAnswer(w, "refused"),
  "a late 422 of unknown origin changes nothing": (w) => lateAnswer(w, "422"),
  async "parallel POSTs of one id: the 409 side finds it confirmed"(w) {
    const a = await w.tab({ deaf: true, unlocked: true });
    await a.call("reconcile", 1, 250000);
    const first = w.server.hold("post");
    await a.call("edit", 300000);
    const fromA = await first;
    const second = w.server.hold("post");
    const b = await w.tab({ deaf: true, unlocked: true, idle: true });
    await b.call("start", "flushNow");
    // B looks the stored operation up, finds nothing yet and sends it too.
    const fromB = await second;
    assert.deepEqual(w.server.posts[1], w.server.posts[0]);
    // The server commits B's request, A's then loses the conditional update,
    // and A learns that before B has heard of its own success.
    w.server.script.check = "record";
    w.server.script.post = "commit";
    const answerB = fromB.commit();
    await fromA.answer("commit");
    await until(
      "A's confirmation",
      async () => (await a.stored()).syncMeta.inFlight === null,
    );
    await answerB();
    await b.call("settle");
    // Whatever either tab does next must not apply the edit again.
    await a.call("flushNow");
    await b.call("flushNow");
    const restarted = await w.tab({ idle: true });
    await restarted.call("reconcile", 2, 300000);
    await restarted.call("flushNow");
    await quiet();
    const id = w.server.posts[0].operationId;
    assert.deepEqual(
      [...w.server.applied],
      [[id, 1]],
      "the operation must be applied exactly once",
    );
    const stored = await a.stored();
    assert.equal(stored.syncMeta.serverRevision, 2);
    assert.equal(stored.syncMeta.inFlight, null);
    assert.deepEqual(stored.syncMeta.queuedDiffs, []);
    assert.equal(w.server.posts.length, 2, "no third POST and no new id");
  },
};

/** A's POST meets 409 and the same id is then `check` on the server. */
async function conflictedPost(w, check) {
  const a = await w.tab({ deaf: true });
  await a.call("reconcile", 1, 250000);
  w.server.script.post = "409";
  w.server.script.check = check;
  await a.call("edit", 300000);
  await until("re-check", () => w.server.checks.length >= 1);
  await quiet();
  w.server.script.post = "lost";
  return { a, id: w.server.posts[0].operationId };
}

/** Nothing proves the operation unapplied on an older base: it stays. */
function preserved(first, later, revision) {
  return async (w) => {
    const { a, id } = await conflictedPost(w, first);
    w.server.script.check = later;
    await a.call("reconcile", revision, 250000);
    await a.call("flushNow");
    await quiet();
    for (const post of w.server.posts) {
      assert.equal(post.operationId, id, "no new id");
      assert.equal(post.baseRevision, 1);
    }
    const stored = await a.stored();
    assert.equal(operationId(stored), id);
    assert.equal(salary(stored, 300000), true);
  };
}

const conflictChecks = {
  async "409, base moved by another operation, found:false: migrates"(w) {
    const { a, id } = await conflictedPost(w, "notFound");
    assert.equal(w.server.posts.length, 1);
    await a.call("reconcile", 2, 250000);
    // What was merged goes out with the next screen change, as before.
    await a.call("flushNow");
    await until("rebased send", () => w.server.posts.length === 2);
    assert.notEqual(w.server.posts[1].operationId, id);
    assert.equal(w.server.posts[1].baseRevision, 2);
  },
  "409, lookup unavailable: preserved": preserved("503", "503", 2),
  "409, lookup stopped: preserved": preserved("400", "400", 2),
  "409, malformed answer: preserved": preserved("malformed", "malformed", 2),
  "409, base not known to have moved: preserved": preserved(
    "notFound",
    "notFound",
    1,
  ),
  "409, found:false older than the new base: preserved": preserved(
    "notFound",
    "503",
    2,
  ),
};

/** Nothing may be asked or sent again, whatever the tab does next. */
async function assertStaysStopped(w, a) {
  await until("stop", async () => stopped(await a.stored()));
  const asked = w.server.checks.length;
  const sent = w.server.posts.length;
  await a.call("flushNow");
  await a.call("reloadFromLocalStore");
  await a.call("reconcile", 1, 250000);
  await a.call("reconcile", 2, 250000);
  const restarted = await w.tab();
  await restarted.call("reconcile", 2, 250000);
  await restarted.call("flushNow");
  // Longer than the first two retry waits.
  await delay(5000);
  assert.equal(w.server.checks.length, asked, "no further lookup");
  assert.equal(w.server.posts.length, sent, "no further POST");
  assert.equal(stopped(await a.stored()), true);
}

/** A's POST is under way; `overtake` moves on; only then the 409 arrives. */
async function lateConflict(w, a, post, overtake) {
  await overtake(w, a);
  const before = await a.stored();
  const kept = await a.call("pending");
  const asked = w.server.checks.length;
  const sent = w.server.posts.length;
  await post.answer("409");
  await a.call("settle");
  await delay(1000);
  // Looking up is harmless while edits are kept; after a stop it is not.
  if (kept.series.length === 0)
    assert.equal(w.server.checks.length, asked, "the re-check must not start");
  assert.equal(w.server.posts.length, sent, "no further POST");
  const after = await a.stored();
  for (const part of ["localState", "committedBase", "syncMeta"])
    assert.deepEqual(after[part], before[part], "changed " + part);
  // A held copy records the formal answer, which leaves the version as it is.
  if (kept.series.length === 0) assert.deepEqual(after.gate, before.gate);
  else assert.equal(after.gate.saveGeneration, before.gate.saveGeneration);
  assert.deepEqual((await a.call("pending")).series, kept.series);
}

const overtaken = {
  async "a newer save"(w, a) {
    const first = await a.stored();
    const b = await w.tab({ idle: true });
    await b.call("reconcile", first.syncMeta.serverRevision, 250000);
    await b.save(360000);
    // Ruling of 2026-12-24: an edit kept beside the snapshot does not advance
    // the shared save generation. The kept edit itself stops the resend.
    const next = await b.stored();
    assert.equal(next.gate.saveGeneration, first.gate.saveGeneration);
    assert.deepEqual(next.localState, first.localState);
    assert.deepEqual(keptSalaries(await b.call("pending")), [360000]);
  },
  async "a stop in another tab"(w, a) {
    const first = await a.stored();
    const b = await w.tab({ idle: true });
    w.server.script.check = "400";
    await b.call("reconcile", 2, 250000);
    await until("other stop", async () => stopped(await b.stored()));
    const next = await b.stored();
    assert.equal(next.gate.saveGeneration, first.gate.saveGeneration);
    assert.ok(ticket(next) > ticket(first));
  },
};

/** A misses the broadcast. Only the shared record can prevent a stale GET. */
const retryChecks = {};
for (const duringBackoff of [true, false]) {
  const when = duringBackoff ? "during backoff" : "after the retry gate read";
  retryChecks["peer stops " + when + ": no GET or POST"] = async (w) => {
    const a = await w.tab({ deaf: true, freeze: true });
    // In one task: the edit's own 0 ms send runs even on a paused clock, and
    // would hold the sender lock while this flush returns without a POST.
    await a.page.evaluate((yen) => {
      window.gates.edit(yen);
      return window.gates.flushNow();
    }, 300000);
    assert.equal(w.server.posts.length, 1);
    assert.equal(w.server.checks.length, 0);
    const first = await a.stored();
    assert.equal(first.syncMeta.inFlight.status, "ambiguous");
    // Let the tab store that it outlived the lost POST, before the barriers.
    await a.page.clock.fastForward(1000);
    await quiet();
    // In the second case let prepare's write and the preliminary read finish.
    // The next storage call is the dispatch gate, before the actual fetch.
    await a.call("arm", duringBackoff ? 0 : 2);
    if (!duringBackoff) {
      await a.page.clock.fastForward(2000);
      await a.atBarrier();
    }
    await overtaken["a stop in another tab"](w, a);
    const before = await a.stored();
    assert.deepEqual(w.server.checks, [operationId(first)]);
    if (duringBackoff) {
      await a.page.clock.fastForward(2000);
      await a.atBarrier(); // The real retry callback ran.
    }
    await a.call("release");
    await until("A observed the stop", () => a.call("halted"));
    await a.page.clock.fastForward(60000);
    const restart = await w.tab({ idle: true });
    assert.equal(await restart.call("halted"), true);
    assert.deepEqual(await restart.stored(), before);
    assert.deepEqual(w.server.checks, [operationId(first)], "only B's GET");
    assert.equal(w.server.posts.length, 1, "only A's initial POST");
  };
}

for (const held of [false, true]) {
  retryChecks[(held ? "held" : "ordinary") + " resend: stopped after miss"] =
    async (w) => {
      const { a, lookup } = await (held ? heldCopy(w) : lostThenLookup(w));
      await a.call("arm", held ? 1 : 0); // held copies reflect the miss first
      await lookup.answer("notFound");
      await a.atBarrier();
      await overtaken["a stop in another tab"](w, a);
      const before = await a.stored();
      const checks = w.server.checks.length;
      const posts = w.server.posts.length;
      await a.call("release");
      await a.call("settle");
      assert.equal(w.server.checks.length, checks);
      assert.equal(w.server.posts.length, posts);
      assert.deepEqual(await a.stored(), before);
    };
}

const recheckChecks = {};
for (const status of ["400", "422"]) {
  recheckChecks["409 then " + status + ": stops for good"] = async (w) => {
    const { a } = await conflictedPost(w, status);
    await assertStaysStopped(w, a);
  };
  recheckChecks["held copy, 409 then " + status + ": stops for good"] = async (
    w,
  ) => {
    const { a, lookup } = await heldCopy(w);
    w.server.script.post = "409";
    w.server.script.check = status;
    await lookup.answer("notFound");
    await a.call("settle");
    assert.equal(w.server.posts.length, 1);
    await assertStaysStopped(w, a);
  };
}
for (const [what, overtake] of Object.entries(overtaken)) {
  const outcome = what === "a newer save" ? "nothing sent" : "not started";
  recheckChecks[what + " before the re-check: " + outcome] = async (w) => {
    const a = await w.tab({ deaf: true });
    await a.call("reconcile", 1, 250000);
    const post = w.server.hold("post");
    await a.call("edit", 300000);
    await lateConflict(w, a, await post, overtake);
  };
  recheckChecks["held copy, " + what + " before the re-check: " + outcome] =
    async (w) => {
      const { a, lookup } = await heldCopy(w);
      const post = w.server.hold("post");
      await lookup.answer("notFound");
      await lateConflict(w, a, await post, overtake);
    };
}

const PEER_OP = "22222222-2222-4222-8222-222222222222";

/** A is ahead of an older stored copy, holds it, and its lookup has stopped. */
async function heldCopy(w) {
  const a = await w.tab({ deaf: true });
  await a.call("reconcile", 2, 250000);
  await a.call("storeOlderCopy", PEER_OP);
  w.server.script.check = "400";
  await a.call("reloadFromLocalStore");
  assert.equal(await a.call("halted"), true);
  assert.equal(w.server.posts.length, 0);
  w.server.script.check = "notFound";
  // The press releases the stop; the next load asks again and resends.
  await a.call("resumeOperationCheck");
  const lookup = w.server.hold("check");
  await a.call("start", "reloadFromLocalStore");
  return { a, lookup: await lookup };
}

async function heldCopyOvertaken(w, skip) {
  const { a, lookup } = await heldCopy(w);
  await a.call("arm", skip);
  await lookup.answer("notFound");
  await a.atBarrier();
  // Another tab settles the held operation and opens a new one.
  w.server.script.check = "found";
  const b = await w.tab({ unlocked: true, idle: true });
  await b.call("reconcile", 2, 250000);
  await b.call("flushNow");
  w.server.script.check = "notFound";
  await b.save(360000);
  await until("B's POST", () => w.server.posts.length === 1);
  assert.notEqual(w.server.posts[0].operationId, PEER_OP);
  await a.call("release");
  await a.call("settle");
  await quiet();
  assert.equal(
    w.server.posts.filter((post) => post.operationId === PEER_OP).length,
    0,
    "the held POST must not leave",
  );
  assert.equal(salary(await b.stored(), 360000), true);
}

const heldChecks = {
  "held copy, another id stored before the answer is applied: nothing is sent":
    (w) => heldCopyOvertaken(w, 0),
  "held copy, another id stored before the resend: nothing is sent": (w) =>
    heldCopyOvertaken(w, 1),
  async "held copy, nothing newer: the same operation is sent"(w) {
    const { a, lookup } = await heldCopy(w);
    await lookup.answer("notFound");
    await a.call("settle");
    await until("held resend", () => w.server.posts.length >= 1);
    assert.equal(w.server.posts[0].operationId, PEER_OP);
    assert.equal(w.server.posts[0].baseRevision, 1);
  },
};

/** A and B both remember the same stop; A resumes it, B stays unaware. */
async function resumedBehindB(w) {
  const a = await stoppedAt300k(w);
  const b = await w.tab({ deaf: true });
  assert.equal(await b.call("halted"), true);
  // The lookup of the resume fails for the moment: the operation stays open.
  w.server.script.check = "503";
  await a.call("resumeOperationCheck");
  assert.equal(stopped(await a.stored()), false);
  return { a, b };
}

const staleStopChecks = {
  async "an old stop written back does not return"(w) {
    const { b } = await resumedBehindB(w);
    w.server.script.check = "notFound";
    w.server.script.post = "ok";
    await b.call("edit", 360000);
    await until("B's write and send", () => w.server.posts.length >= 2);
    assert.deepEqual(w.server.posts[1], w.server.posts[0]);
    await quiet();
    const stored = await b.stored();
    assert.equal(salary(stored, 360000), true);
    assert.equal(stopped(stored), false);
  },
  async "a restarted tab keeps the resume"(w) {
    await resumedBehindB(w);
    w.server.script.check = "notFound";
    w.server.script.post = "ok";
    const restarted = await w.tab();
    await restarted.call("reconcile", 1, 250000);
    await until("resend", () => w.server.posts.length >= 2);
    assert.deepEqual(w.server.posts[1], w.server.posts[0]);
    assert.equal(stopped(await restarted.stored()), false);
  },
  async "only a new permanent failure stops it again"(w) {
    const { b } = await resumedBehindB(w);
    const earlier = ticket(await b.stored());
    w.server.script.check = "400";
    await b.call("flushNow");
    await until("new stop", async () => stopped(await b.stored()));
    assert.ok(ticket(await b.stored()) > earlier);
    assert.equal(w.server.posts.length, 1);
  },
};

/** Nothing of the frozen version or of the kept edits may be lost. */
async function assertKept(tab, before, yens) {
  const after = await tab.stored();
  for (const part of ["localState", "committedBase", "syncMeta"])
    assert.deepEqual(after[part], before[part], "changed " + part);
  assert.deepEqual(
    keptSalaries(await tab.call("pending")).toSorted(),
    yens,
    "kept edits",
  );
}

/** Two tabs carry one series; B appends while A is about to resend for it. */
async function appendedDuringResend(w, skip) {
  const { a: first, lookup } = await lostThenLookup(w);
  const writer = await w.tab({ deaf: true });
  await writer.save(360000);
  await lookup.answer("503");
  await first.call("settle");
  await first.page.close();
  await writer.page.close();
  w.server.script.check = "503";
  const a = await w.tab({ deaf: true });
  const b = await w.tab({ deaf: true });
  assert.equal(await b.call("pendingStatus"), "stored");
  const before = await b.stored();
  const check = w.server.hold("check");
  const resend = a.call("reconcile", 1, 250000);
  const asked = await check;
  await a.call("arm", skip);
  await asked.answer("notFound");
  await a.atBarrier();
  await b.save(370000);
  w.server.script.post = "lost";
  await a.call("release");
  await resend;
  assert.equal(w.server.posts.length, 1, "A has not seen the appended edit");
  await assertKept(b, before, [360000, 370000]);
  // B knows the whole series, so it may send.
  w.server.script.check = "notFound";
  await b.call("reconcile", 1, 250000);
  assert.equal(w.server.posts.length, 2);
  assert.deepEqual(w.server.posts[1], w.server.posts[0]);
}

/** TASK-174 M1 and M2 on the port of TASK-171; A never hears of B or C. */
const pendingChecks = {
  async "one series of another tab: only the series resends"(w) {
    const { a, lookup } = await lostThenLookup(w);
    const b = await w.tab({ deaf: true });
    await b.save(360000);
    const before = await b.stored();
    w.server.script.post = "lost";
    await lookup.answer("notFound");
    await a.call("settle");
    await quiet();
    assert.equal(w.server.posts.length, 1, "the ordinary route sends nothing");
    assert.equal(await a.call("pendingStatus"), "review");
    await assertKept(b, before, [360000]);
    await b.call("reconcile", 1, 250000);
    assert.equal(w.server.posts.length, 2, "the series sends once");
    assert.deepEqual(w.server.posts[1], w.server.posts[0]);
    await assertKept(b, before, [360000]);
  },
  async "two series of other tabs: neither route sends"(w) {
    const { a, lookup } = await lostThenLookup(w);
    const b = await w.tab({ deaf: true });
    const c = await w.tab({ deaf: true });
    await b.save(360000);
    await c.save(370000);
    const before = await b.stored();
    w.server.script.post = "ok";
    await lookup.answer("notFound");
    await a.call("settle");
    for (const tab of [a, b, c]) {
      await tab.call("reconcile", 1, 250000);
      await tab.call("flushNow");
    }
    await quiet();
    assert.equal(w.server.posts.length, 1);
    await assertKept(b, before, [360000, 370000]);
    // This tab's own later edit is stored as well, never only in memory.
    await a.save(380000);
    await assertKept(b, before, [360000, 370000, 380000]);
    const restarted = await w.tab();
    await restarted.call("flushNow");
    await quiet();
    assert.equal(await restarted.call("pendingStatus"), "review");
    assert.equal(w.server.posts.length, 1);
  },
  async "after the series is settled the waiting tab goes on"(w) {
    const { a, lookup } = await lostThenLookup(w);
    const b = await w.tab({ deaf: true });
    await b.save(360000);
    await lookup.answer("notFound");
    await a.call("settle");
    assert.equal(await a.call("pendingStatus"), "review");
    w.server.script.check = "found";
    w.server.script.post = "lost";
    await b.call("reconcile", 2, 300000);
    await until("consumption", async () => salary(await b.stored(), 360000));
    assert.deepEqual((await b.call("pending")).series, []);
    await a.call("reconcile", 2, 300000);
    assert.equal(await a.call("pendingStatus"), "none");
    assert.equal(salary(await a.stored(), 360000), true);
  },
  async "422 while another tab keeps edits: no second POST"(w) {
    const a = await w.tab({ deaf: true });
    const post = w.server.hold("post");
    await a.call("edit", 300000);
    const sent = await post;
    const b = await w.tab({ deaf: true });
    await b.save(360000);
    const before = await b.stored();
    await sent.answer("refused");
    await until(
      "stored refusal",
      async () => (await b.call("pending")).rejected.length === 1,
    );
    w.server.script.post = "ok";
    const id = operationId(before);
    assert.equal((await b.call("pending")).rejected[0].operationId, id);
    await b.call("reconcile", 1, 250000);
    assert.equal(await b.call("pendingStatus"), "stopped");
    await b.call("flushNow");
    await a.call("flushNow");
    await a.call("reconcile", 1, 250000);
    await quiet();
    await a.page.close();
    await b.page.close();
    const restarted = await w.tab();
    await restarted.call("flushNow");
    await restarted.call("reconcile", 1, 250000);
    await quiet();
    assert.equal(w.server.posts.length, 1);
    assert.equal(await restarted.call("pendingStatus"), "stopped");
    await assertKept(restarted, before, [360000]);
  },
  async "422 without kept edits: a prepared resend is refused"(w) {
    const a = await w.tab({ deaf: true, unlocked: true });
    const post = w.server.hold("post");
    await a.call("edit", 300000);
    const sent = await post;
    // B has read the open operation and waits for its lookup.
    const lookup = w.server.hold("check");
    const b = await w.tab({ deaf: true, unlocked: true, idle: true });
    await b.call("start", "flushNow");
    const asked = await lookup;
    // The snapshot write that follows A's refusal has not happened yet.
    await a.call("arm", 2);
    await sent.answer("refused");
    await a.atBarrier();
    const [refused] = (await b.call("pending")).rejected;
    assert.equal(refused.operationId, w.server.posts[0].operationId);
    w.server.script.post = "ok";
    await asked.answer("notFound");
    await b.call("settle");
    await quiet();
    assert.equal(w.server.posts.length, 1);
    await a.call("release");
  },
  async "a resend cut off by closing the tab is not repeated"(w) {
    const { a, lookup } = await lostThenLookup(w);
    const post = w.server.hold("post");
    await lookup.answer("notFound");
    await post;
    assert.equal(w.server.posts.length, 2, "the resend after the lookup");
    // Neither its answer nor a refusal is ever recorded.
    await a.page.close();
    w.server.script.post = "ok";
    const b = await w.tab();
    const asked = w.server.checks.length;
    // The lock of the closed tab may be released a moment later.
    await until("lookup", async () => {
      await b.call("flushNow");
      return w.server.checks.length > asked;
    });
    await b.call("reconcile", 1, 250000);
    await delay(5000);
    assert.equal(w.server.posts.length, 2, "nobody sends it a third time");
    const checks = w.server.checks.length;
    assert.ok(checks > 1, "the result is still looked up");
    assert.ok(checks < 12, "but not in a tight loop: " + checks);
    // Later edits are kept, and do not send it either.
    const before = await b.stored();
    await b.save(360000);
    const c = await w.tab();
    await c.call("flushNow");
    await c.call("reconcile", 1, 250000);
    await quiet();
    assert.equal(w.server.posts.length, 2);
    await assertKept(c, before, [360000]);
    // A formal success still settles it.
    w.server.script.check = "found";
    await c.call("reconcile", 2, 300000);
    await until("settled", async () => salary(await c.stored(), 360000));
  },
  async "a first send cut off by closing the tab is repeated once"(w) {
    const a = await w.tab({ deaf: true });
    let post = w.server.hold("post");
    await a.call("edit", 300000);
    await post;
    await a.page.close();
    post = w.server.hold("post");
    const b = await w.tab();
    // The lock of the closed tab may be released a moment later.
    await until("takeover", async () => {
      await b.call("start", "flushNow");
      return w.server.posts.length === 2;
    });
    await post;
    assert.deepEqual(w.server.posts[1], w.server.posts[0]);
    await b.page.close();
    w.server.script.post = "ok";
    const c = await w.tab();
    await c.call("flushNow");
    await delay(3000);
    assert.equal(w.server.posts.length, 2);
  },
  "same series: an edit appended before the first check of the resend": (w) =>
    appendedDuringResend(w, 2),
  "same series: an edit appended after the resend was reserved": (w) =>
    appendedDuringResend(w, 3),
  async "a 422 of unknown origin: kept and looked up only"(w) {
    const a = await w.tab({ deaf: true });
    w.server.script.post = "422";
    await a.call("edit", 300000);
    await until("answer", async () =>
      Boolean((await a.stored())?.syncMeta.lastErrorKind),
    );
    const before = await a.stored();
    w.server.script.post = "ok";
    assert.deepEqual((await a.call("pending")).rejected, []);
    const b = await w.tab();
    for (const tab of [a, b]) {
      await tab.call("flushNow");
      await tab.call("reconcile", 1, 250000);
    }
    await delay(3000);
    assert.equal(w.server.posts.length, 1, "neither sent again nor reissued");
    assert.ok(w.server.checks.length > 0);
    const after = await b.stored();
    assert.deepEqual(after.localState, before.localState);
    assert.equal(operationId(after), operationId(before));
    w.server.script.check = "found";
    await b.call("reconcile", 2, 300000);
    await until("settled", async () => !operationId(await b.stored()));
  },
  async "409 while another tab keeps edits: looked up, not sent again"(w) {
    const a = await w.tab({ deaf: true });
    const post = w.server.hold("post");
    await a.call("edit", 300000);
    const sent = await post;
    const b = await w.tab({ deaf: true });
    await b.save(360000);
    const before = await b.stored();
    w.server.script.post = "ok";
    await sent.answer("409");
    await a.call("settle");
    await delay(5000);
    assert.equal(w.server.posts.length, 1);
    assert.deepEqual((await b.call("pending")).rejected, []);
    await assertKept(b, before, [360000]);
  },
  async "other failures are no refusal"(w) {
    for (const [index, kind] of ["500", "lost", "409"].entries()) {
      const a = await w.tab({ deaf: true });
      w.server.script.post = kind;
      await a.call("edit", 300000 + index);
      await a.call("flushNow");
      await quiet();
      assert.ok(w.server.posts.length > 0);
      assert.deepEqual((await a.call("pending")).rejected, []);
      await a.page.close();
    }
  },
};

/** Two tabs hold the same kept edit behind A's lost POST; no tab else is open. */
async function sharedSeries(w) {
  const { a: first, lookup } = await lostThenLookup(w);
  const writer = await w.tab({ deaf: true });
  await writer.save(360000);
  await lookup.answer("503");
  await first.call("settle");
  await first.page.close();
  await writer.page.close();
  w.server.script.check = "503";
  const a = await w.tab({ deaf: true });
  const b = await w.tab({ deaf: true });
  for (const tab of [a, b])
    assert.equal(await tab.call("pendingStatus"), "stored");
  assert.equal(w.server.posts.length, 1);
  return { a, b, id: w.server.posts[0].operationId };
}

const postsOf = (w, id) =>
  w.server.posts.filter(({ operationId }) => operationId === id).length;
const series = async (tab) => (await tab.call("pending")).series;

/** A few reads and screen changes, as an open tab makes them by itself. */
async function busy(tabs, revision, yen) {
  for (let turn = 0; turn < 3; turn++)
    for (const tab of tabs) {
      await tab.call("reconcile", revision, yen);
      await tab.call("flushNow");
    }
  await delay(1500);
}

/** The next edits go out as one new operation on the version `base`. */
async function assertRebased(w, tab, { id, base, yen, posts }) {
  await until("rebased send", () => w.server.posts.length === posts);
  const last = w.server.posts.at(-1);
  assert.notEqual(last.operationId, id, "a new operation");
  assert.equal(last.baseRevision, base);
  assert.equal(last.diffs[0].value.baseMonthlyYen, yen);
  assert.deepEqual(await series(tab), []);
}

/** The kept edits' own resend is under way when its tab is closed. */
async function resendCutOff(w) {
  const { a, b, id } = await sharedSeries(w);
  await b.page.close();
  w.server.script.check = "notFound";
  const post = w.server.hold("post");
  const resend = a.call("reconcile", 1, 250000).catch(() => {});
  await post;
  assert.equal(postsOf(w, id), 2);
  await a.page.close();
  await resend;
  // The lock of the closed tab may be released a moment later.
  await quiet();
  return id;
}

/** Runs `start` until the right to send again is stored, before that POST. */
async function untilReserved(tab, id, start) {
  const attempt = async () => (await tab.call("rights"))?.[id]?.attemptId;
  const before = await attempt();
  await tab.call("arm");
  start().catch(() => {});
  await tab.atBarrier();
  while ((await attempt()) === before) {
    await tab.call("arm");
    await tab.call("release");
    await tab.atBarrier();
  }
}

/** Nothing goes by itself any more, but all values are still there. */
async function assertAwaitsUser(w, tab, id, yens) {
  await until("manual confirmation", () => tab.call("halted"));
  const before = await tab.stored();
  const [asked, sent] = [w.server.checks.length, w.server.posts.length];
  await delay(5000);
  assert.equal(await tab.call("refreshing"), false, "no more reads");
  assert.equal(w.server.checks.length, asked, "no more lookups");
  assert.equal(w.server.posts.length, sent, "no more POSTs");
  assert.equal(operationId(before), id);
  await assertKept(tab, before, yens);
}

/** The browser dies right after the resend was handed over. */
async function diedAtResend(w, tab, id, start) {
  await tab.call("crashAtPost");
  start().catch(() => {});
  await until("resend", () => postsOf(w, id) === 2);
  assert.equal(await tab.call("crashed"), true);
  await tab.page.close();
  await quiet();
}

/** The press got a 409, but whether the id was applied could not be asked. */
async function conflictThenUnavailable(w, tab, id) {
  const sent = postsOf(w, id);
  w.server.script.check = "notFound";
  const post = w.server.hold("post");
  // The press itself may send, and then waits for the answer.
  const read = tab
    .call("resumeOperationCheck")
    .then(() => tab.call("reconcile", 4, 250000));
  const answer = await post;
  w.server.script.check = "503";
  const asked = w.server.checks.length;
  await answer.answer("409");
  await read;
  await until("the failed lookup", () => w.server.checks.length > asked);
  await quiet();
  assert.equal(postsOf(w, id), sent + 1);
}

/** The lookup answers again: the edits go on, without another press. */
async function assertGoesOn(w, tab, id, yen) {
  const sent = [w.server.posts.length, postsOf(w, id)];
  w.server.script.check = "notFound";
  w.server.script.post = "ok";
  for (let turn = 0; turn < 5 && w.server.posts.length === sent[0]; turn++) {
    await busy([tab], 4, 250000);
    assert.equal(await tab.call("halted"), false, "no second press");
  }
  assert.equal(postsOf(w, id), sent[1], "the refused id is not sent again");
  await assertRebased(w, tab, { id, base: 4, yen, posts: sent[0] + 1 });
}

/** The answer to the first POST cannot be stored; the tab stays open. */
async function failedRecord(w, answer) {
  const a = await w.tab({ deaf: true });
  const post = w.server.hold("post");
  await a.call("edit", 300000);
  const sent = await post;
  const id = w.server.posts[0].operationId;
  await a.call("failRecords", 2);
  await sent.answer(answer);
  await quiet();
  await busy([a], 1, 250000);
  assert.equal(postsOf(w, id), 1, "not sent again");
  await assertAwaitsUser(w, a, id, []);
  // Recorded by now: other tabs do not send it either.
  const b = await w.tab({ deaf: true });
  await b.call("flushNow");
  await quiet();
  assert.equal(w.server.posts.length, 1);
}

const resolvedChecks = {
  async "1: edits another tab added are read again before the resend"(w) {
    const { a, b, id } = await sharedSeries(w);
    await b.save(370000);
    w.server.script.check = "notFound";
    w.server.script.post = "ok";
    await a.call("reconcile", 1, 250000);
    assert.equal(postsOf(w, id), 2, "judged on the latest edits");
    assert.deepEqual(w.server.posts[1], w.server.posts[0]);
    assert.equal(await a.call("shown"), 370000);
    w.server.script.check = "found";
    await a.call("reconcile", 2, 300000);
    await assertRebased(w, a, { id, base: 2, yen: 370000, posts: 3 });
  },
  async "1: edits another tab added are settled with the operation"(w) {
    const { a, b, id } = await sharedSeries(w);
    await b.save(370000);
    w.server.script.check = "found";
    w.server.script.post = "ok";
    await a.call("reconcile", 2, 300000);
    assert.notEqual(await a.call("pendingStatus"), "review");
    await assertRebased(w, a, { id, base: 2, yen: 370000, posts: 2 });
  },
  async "2: several tabs see it at once: one resend in all, kept edits"(w) {
    const { a, b, id } = await sharedSeries(w);
    const c = await w.tab({ deaf: true });
    const before = await a.stored();
    const lookups = [];
    const calls = [];
    for (const tab of [a, b, c]) {
      const lookup = w.server.hold("check");
      calls.push(tab.call("reconcile", 1, 250000));
      lookups.push(await lookup);
    }
    w.server.script.check = "notFound";
    await Promise.all(lookups.map((lookup) => lookup.answer("notFound")));
    await Promise.all(calls);
    await busy([a, b, c], 1, 250000);
    assert.equal(postsOf(w, id), 2, "the first POST and one resend");
    assert.equal(w.server.posts.length, 2);
    await assertKept(a, before, [360000]);
    await assertAwaitsUser(w, b, id, [360000]);
  },
  async "2: several tabs see it at once: one resend in all, no edits"(w) {
    const { a, lookup } = await lostThenLookup(w);
    const id = w.server.posts[0].operationId;
    const b = await w.tab({ deaf: true, idle: true });
    const c = await w.tab({ deaf: true, idle: true });
    await lookup.answer("notFound");
    await Promise.all([a, b, c].map((tab) => tab.call("flushNow")));
    await a.call("settle");
    await busy([a, b, c], 1, 250000);
    assert.equal(postsOf(w, id), 2, "the first POST and one resend");
    await assertAwaitsUser(w, a, id, []);
  },
  async "2: several tabs resume at once: one POST for the press"(w) {
    const id = await resendCutOff(w);
    const a = await w.tab({ deaf: true });
    const b = await w.tab({ deaf: true });
    await assertAwaitsUser(w, a, id, [360000]);
    await b.call("reconcile", 1, 250000);
    await Promise.all([a, b].map((tab) => tab.call("resumeOperationCheck")));
    await busy([a, b], 1, 250000);
    assert.equal(postsOf(w, id), 3);
  },
  async "3: after a success the edits go on from the new base"(w) {
    const { a, id } = await sharedSeries(w);
    w.server.script.check = "notFound";
    w.server.script.post = "ok";
    await a.call("reconcile", 1, 250000);
    w.server.script.check = "found";
    await a.call("reconcile", 2, 300000);
    await assertRebased(w, a, { id, base: 2, yen: 360000, posts: 3 });
    assert.equal(postsOf(w, id), 2);
  },
  async "3: after a lost resend the frozen base stays until it is known"(w) {
    const { a, id } = await sharedSeries(w);
    w.server.script.check = "notFound";
    await a.call("reconcile", 1, 250000);
    await assertAwaitsUser(w, a, id, [360000]);
    // Found by a later read: a proof, so nobody has to confirm it.
    w.server.script.check = "found";
    w.server.script.post = "ok";
    await a.call("reconcile", 2, 300000);
    await assertRebased(w, a, { id, base: 2, yen: 360000, posts: 3 });
    assert.equal(await a.call("halted"), false);
  },
  async "3: after a conflict nothing is issued anew without the user"(w) {
    const { a, id } = await sharedSeries(w);
    w.server.script.check = "notFound";
    w.server.script.post = "409";
    await a.call("reconcile", 1, 250000);
    await assertAwaitsUser(w, a, id, [360000]);
    await busy([a], 2, 250000);
    assert.equal(w.server.posts.length, 2, "not even on the newer version");
    await assertAwaitsUser(w, a, id, [360000]);
    await a.call("resumeOperationCheck");
    w.server.script.post = "ok";
    await a.call("reconcile", 2, 250000);
    await assertRebased(w, a, { id, base: 2, yen: 360000, posts: 3 });
  },
  async "4: the tab that kept the edits is closed: an open tab settles"(w) {
    const { a, lookup } = await lostThenLookup(w);
    const id = w.server.posts[0].operationId;
    const b = await w.tab({ deaf: true, idle: true });
    await lookup.answer("503");
    await a.call("settle");
    w.server.script.check = "503";
    await a.save(360000);
    w.server.script.check = "notFound";
    await b.call("flushNow");
    assert.equal(await b.call("pendingStatus"), "review");
    await a.page.close();
    w.server.script.check = "found";
    w.server.script.post = "ok";
    await b.call("reconcile", 2, 300000);
    await assertRebased(w, b, { id, base: 2, yen: 360000, posts: 2 });
    assert.equal(await b.call("pendingStatus"), "none");
    assert.equal(postsOf(w, id), 1);
  },
  async "4: the first POST is cut off with edits kept behind it: resent once"(
    w,
  ) {
    const { a: first, lookup } = await lostThenLookup(w);
    await lookup.answer("503");
    await first.call("settle");
    // Stored by a tab that was closed before it could send the operation.
    const id = "44444444-4444-4444-8444-444444444444";
    await first.call("changeOperationId", id);
    await first.page.close();
    const post = w.server.hold("post");
    const a = await w.tab({ deaf: true });
    await post;
    assert.equal(postsOf(w, id), 1);
    await a.save(360000);
    assert.equal((await series(a))[0].resendState, "attempting");
    await a.page.close();
    await quiet();
    w.server.script.post = "ok";
    const b = await w.tab({ deaf: true });
    assert.equal(postsOf(w, id), 2, "one takeover");
    w.server.script.check = "found";
    await b.call("reconcile", 2, 300000);
    await assertRebased(w, b, { id, base: 2, yen: 360000, posts: 4 });
  },
  async "pair: a tab that kept a copy joins the new version, sends nothing"(w) {
    const { a, b, id } = await sharedSeries(w);
    w.server.script.check = "found";
    w.server.script.post = "ok";
    await a.call("reconcile", 2, 300000);
    await assertRebased(w, a, { id, base: 2, yen: 360000, posts: 2 });
    await until("A's end", async () => !operationId(await a.stored()));
    const before = await a.stored();
    await b.call("reconcile", 3, 360000);
    await b.call("flushNow");
    await quiet();
    assert.equal(await b.call("pendingStatus"), "none");
    assert.equal(await b.call("shown"), 360000);
    assert.equal(w.server.posts.length, 2, "neither operation is sent again");
    assert.deepEqual((await b.stored()).localState, before.localState);
  },
  async "pair: an edit made on the kept copy goes onto the new version"(w) {
    const { a, b, id } = await sharedSeries(w);
    w.server.script.check = "record";
    w.server.script.post = "commit";
    w.server.model.revision = 2;
    w.server.model.records.set(id, 2);
    await a.call("reconcile", 2, 300000);
    await assertRebased(w, a, { id, base: 2, yen: 360000, posts: 2 });
    await until("A's end", async () => !operationId(await a.stored()));
    // B still shows its old copy: its edit cannot be added to the settled one.
    await b.call("edit", 380000);
    await until("B's edit", async () => salary(await b.stored(), 380000));
    await b.call("reconcile", 3, 360000);
    await assertRebased(w, b, { id, base: 3, yen: 380000, posts: 3 });
    await quiet();
    assert.equal(w.server.posts.length, 3);
    assert.equal(postsOf(w, id), 1);
    assert.equal(new Set(w.server.posts.map((p) => p.operationId)).size, 3);
    assert.notEqual(await b.call("pendingStatus"), "failed");
  },
  async "pair: an edit is stored although the version moves back and forth"(w) {
    const { a: first, lookup } = await lostThenLookup(w);
    const id = w.server.posts[0].operationId;
    await lookup.answer("503");
    await first.call("settle");
    await first.page.close();
    w.server.script.check = "503";
    const a = await w.tab({ deaf: true });
    await quiet();
    // Refused on another version, which is gone again at the next look.
    await a.call("changeOperationId", "55555555-5555-4555-8555-555555555555");
    await a.call("arm", 1);
    await a.call("edit", 360000);
    await a.atBarrier();
    await a.call("changeOperationId", id);
    await a.call("release");
    await until("save", async () =>
      keptSalaries(await a.call("pending")).includes(360000),
    );
    assert.equal(await a.call("pendingStatus"), "stored");
  },
  async "handover 1: an operation of the version before is resent once"(w) {
    const a = await w.tab({ deaf: true });
    let post = w.server.hold("post");
    await a.call("edit", 300000);
    await post;
    const id = w.server.posts[0].operationId;
    await quiet();
    await a.call("asOlderVersion");
    await a.page.close();
    await quiet();
    post = w.server.hold("post");
    const b = await w.tab({ deaf: true });
    await post;
    assert.deepEqual(w.server.posts[1], w.server.posts[0]);
    await b.page.close();
    await quiet();
    const c = await w.tab({ deaf: true });
    await busy([c], 1, 250000);
    assert.equal(postsOf(w, id), 2, "the POST of the older version counts");
    await assertAwaitsUser(w, c, id, []);
  },
  async "handover 2: closed between the right and the resend: still resent"(w) {
    const a = await w.tab({ deaf: true });
    const post = w.server.hold("post");
    await a.call("edit", 300000);
    await post;
    const id = w.server.posts[0].operationId;
    await a.page.close();
    await quiet();
    const b = await w.tab({ deaf: true, idle: true });
    await untilReserved(b, id, () => b.call("flushNow"));
    assert.equal(postsOf(w, id), 1);
    await b.page.close();
    await quiet();
    w.server.script.post = "ok";
    const c = await w.tab({ deaf: true });
    await until("resend", () => postsOf(w, id) === 2);
    await until("settled", async () => !operationId(await c.stored()));
    assert.equal(w.server.posts.length, 2);
  },
  async "handover 2: the same with edits kept behind the operation"(w) {
    const { a, b, id } = await sharedSeries(w);
    await b.page.close();
    w.server.script.check = "notFound";
    await untilReserved(a, id, () => a.call("reconcile", 1, 250000));
    assert.equal(postsOf(w, id), 1);
    await a.page.close();
    await quiet();
    w.server.script.post = "ok";
    const c = await w.tab({ deaf: true });
    assert.equal(postsOf(w, id), 2);
    w.server.script.check = "found";
    await c.call("reconcile", 2, 300000);
    await assertRebased(w, c, { id, base: 2, yen: 360000, posts: 3 });
  },
  async "handover 2: a live tab loses a right that another has taken"(w) {
    const { a, b, id } = await sharedSeries(w);
    await b.page.close();
    w.server.script.check = "notFound";
    await untilReserved(a, id, () => a.call("reconcile", 1, 250000));
    // Passes A's sender lock: only the stored right decides.
    const c = await w.tab({ deaf: true, unlocked: true });
    await until("resend", () => postsOf(w, id) === 2);
    await a.call("release");
    await busy([a, c], 1, 250000);
    assert.equal(postsOf(w, id), 2, "one resend in all");
  },
  async "handed over: the browser dies at once: no third POST"(w) {
    const a = await w.tab({ deaf: true });
    const post = w.server.hold("post");
    await a.call("edit", 300000);
    await post;
    const id = w.server.posts[0].operationId;
    await a.page.close();
    await quiet();
    const b = await w.tab({ deaf: true, idle: true });
    await diedAtResend(w, b, id, () => b.call("flushNow"));
    const c = await w.tab({ deaf: true });
    await busy([c], 1, 250000);
    assert.equal(postsOf(w, id), 2, "the first POST and one resend");
    await assertAwaitsUser(w, c, id, []);
  },
  async "handed over: the same with edits kept behind the operation"(w) {
    const { a, b, id } = await sharedSeries(w);
    await b.page.close();
    w.server.script.check = "notFound";
    await diedAtResend(w, a, id, () => a.call("reconcile", 1, 250000));
    const c = await w.tab({ deaf: true });
    await busy([c], 1, 250000);
    assert.equal(postsOf(w, id), 2, "the first POST and one resend");
    await assertAwaitsUser(w, c, id, [360000]);
  },
  async "handed over: a resend the user asked for is not repeated either"(w) {
    const id = await resendCutOff(w);
    const c = await w.tab({ deaf: true });
    await assertAwaitsUser(w, c, id, [360000]);
    await c.call("crashAtPost");
    await c.call("resumeOperationCheck");
    c.call("reconcile", 1, 250000).catch(() => {});
    await until("the POST of the press", () => postsOf(w, id) === 3);
    await c.page.close();
    await quiet();
    const d = await w.tab({ deaf: true });
    await busy([d], 1, 250000);
    assert.equal(postsOf(w, id), 3);
    await assertAwaitsUser(w, d, id, [360000]);
  },
  async "409 after a resume, then 503: goes on once the lookup answers"(w) {
    const { a, lookup } = await lostThenLookup(w);
    const id = w.server.posts[0].operationId;
    const post = w.server.hold("post");
    await lookup.answer("notFound");
    await post;
    await a.page.close();
    await quiet();
    const b = await w.tab({ deaf: true });
    await b.call("flushNow");
    await assertAwaitsUser(w, b, id, []);
    await conflictThenUnavailable(w, b, id);
    await assertGoesOn(w, b, id, 300000);
  },
  async "409 after a resume, then 503: the same with kept edits"(w) {
    const id = await resendCutOff(w);
    const c = await w.tab({ deaf: true });
    await assertAwaitsUser(w, c, id, [360000]);
    await conflictThenUnavailable(w, c, id);
    await assertGoesOn(w, c, id, 360000);
  },
  async "409 after a resume, then 503: the same in the next tab"(w) {
    const id = await resendCutOff(w);
    const c = await w.tab({ deaf: true });
    await assertAwaitsUser(w, c, id, [360000]);
    await conflictThenUnavailable(w, c, id);
    await c.page.close();
    await quiet();
    const d = await w.tab({ deaf: true });
    await assertGoesOn(w, d, id, 360000);
  },
  async "409 after a resume, then 503: the same for a held copy"(w) {
    const { a, lookup } = await heldCopy(w);
    const post = w.server.hold("post");
    await lookup.answer("notFound");
    const answer = await post;
    w.server.script.check = "503";
    await answer.answer("409");
    await a.call("settle");
    await quiet();
    assert.equal(postsOf(w, PEER_OP), 1);
    w.server.script.check = "notFound";
    w.server.script.post = "ok";
    for (let turn = 0; turn < 3; turn++) {
      await a.call("reloadFromLocalStore");
      await a.call("reconcile", 2, 250000);
      await a.call("flushNow");
    }
    await quiet();
    assert.equal(postsOf(w, PEER_OP), 1, "the refused id is not sent again");
    assert.equal(await a.call("halted"), false, "no second press");
  },
  "handover 4: a 422 of unknown origin whose record fails is not resent": (w) =>
    failedRecord(w, "422"),
  "handover 4: a formal refusal whose record fails is not resent": (w) =>
    failedRecord(w, "refused"),
  async "A: a used-up resend is settled by an explicit resume"(w) {
    const { a, lookup } = await lostThenLookup(w);
    const id = w.server.posts[0].operationId;
    const post = w.server.hold("post");
    await lookup.answer("notFound");
    await post;
    await a.page.close();
    await quiet();
    // The next lookup is refused for good, and another device saves.
    w.server.script.check = "400";
    const b = await w.tab({ deaf: true });
    await until("stop", async () => stopped(await b.stored()));
    w.server.script.check = "notFound";
    w.server.script.post = "409";
    await b.call("resumeOperationCheck");
    await b.call("reconcile", 2, 250000);
    await until("formal answer", () => postsOf(w, id) === 3);
    await b.call("settle");
    await quiet();
    w.server.script.post = "ok";
    await b.call("reconcile", 2, 250000);
    await b.call("flushNow");
    await assertRebased(w, b, { id, base: 2, yen: 300000, posts: 4 });
    assert.equal(await b.call("halted"), false);
    // And it can be edited again.
    await b.call("edit", 310000);
    await until("edit", async () => salary(await b.stored(), 310000));
  },
  async "A: a used-up resend without a stop asks the user, then settles"(w) {
    const { a, lookup } = await lostThenLookup(w);
    const id = w.server.posts[0].operationId;
    const post = w.server.hold("post");
    await lookup.answer("notFound");
    await post;
    await a.page.close();
    await quiet();
    const b = await w.tab({ deaf: true });
    await b.call("flushNow");
    await assertAwaitsUser(w, b, id, []);
    // Edits are kept while it waits, also over a restart.
    await b.save(360000);
    await b.page.close();
    const c = await w.tab({ deaf: true });
    await assertAwaitsUser(w, c, id, [360000]);
    w.server.script.post = "ok";
    await c.call("resumeOperationCheck");
    await c.call("reconcile", 1, 250000);
    assert.equal(postsOf(w, id), 3, "the press allows one POST");
    w.server.script.check = "found";
    await c.call("reconcile", 2, 300000);
    await assertRebased(w, c, { id, base: 2, yen: 360000, posts: 4 });
  },
  async "B: a cut-off resend for kept edits asks the user, then settles"(w) {
    const id = await resendCutOff(w);
    const c = await w.tab({ deaf: true });
    await assertAwaitsUser(w, c, id, [360000]);
    // The press is cut off as well: it asks again, and never sends by itself.
    const post = w.server.hold("post");
    await c.call("resumeOperationCheck");
    const resend = c.call("reconcile", 1, 250000).catch(() => {});
    await post;
    await c.page.close();
    await resend;
    await quiet();
    const d = await w.tab({ deaf: true });
    await assertAwaitsUser(w, d, id, [360000]);
    assert.equal(postsOf(w, id), 3);
    w.server.script.post = "ok";
    await d.call("resumeOperationCheck");
    await d.call("reconcile", 1, 250000);
    assert.equal(postsOf(w, id), 4);
    w.server.script.check = "found";
    await d.call("reconcile", 2, 300000);
    await assertRebased(w, d, { id, base: 2, yen: 360000, posts: 5 });
  },
  async "B: the server is several versions on: the press settles it"(w) {
    const { a, id } = await sharedSeries(w);
    w.server.script.check = "notFound";
    await a.call("reconcile", 4, 250000);
    await assertAwaitsUser(w, a, id, [360000]);
    w.server.script.post = "409";
    await a.call("resumeOperationCheck");
    await a.call("reconcile", 4, 250000);
    assert.equal(postsOf(w, id), 2);
    w.server.script.post = "ok";
    await a.call("reconcile", 4, 250000);
    await assertRebased(w, a, { id, base: 4, yen: 360000, posts: 3 });
  },
};
for (const answer of ["ok", "409", "refused", "lost"]) {
  resolvedChecks["3: a late answer (" + answer + ") of the old operation"] =
    async (w) => {
      const a = await w.tab({ deaf: true });
      const post = w.server.hold("post");
      await a.call("edit", 300000);
      const old = await post;
      const id = w.server.posts[0].operationId;
      // B passes A's sender lock, so nothing may tell it to take over the POST.
      w.server.script.check = "503";
      const b = await w.tab({ deaf: true, unlocked: true });
      await b.save(360000);
      w.server.script.check = "found";
      const next = w.server.hold("post");
      await b.call("reconcile", 2, 300000);
      const fresh = await next;
      await assertRebased(w, b, { id, base: 2, yen: 360000, posts: 2 });
      // Whether its next step is a lookup may change, the version may not.
      const version = async () => {
        const { localState, committedBase, syncMeta } = await b.stored();
        const { inFlight, queuedDiffs, serverRevision } = syncMeta;
        const operation = { ...inFlight, status: null };
        return {
          localState,
          committedBase,
          operation,
          queuedDiffs,
          serverRevision,
        };
      };
      const before = await version();
      await old.answer(answer);
      await a.call("settle");
      await delay(1500);
      assert.deepEqual(await version(), before);
      await fresh.answer("ok");
      assert.equal(postsOf(w, id), 1);
      assert.equal(w.server.posts.length, 2);
    };
}

/** TASK-196. Fixed before the run; never raised to make a run pass. */
const LOCK_LIMIT_MS = 5000;
const LOCK_GAP_MS = 500;
const denied = async (tab) =>
  (await tab.call("lockLog")).filter(({ kind }) => kind === "denied");

/** From each refusal to the next request, never from refusal to refusal. */
const requestGaps = (log) =>
  log
    .filter(({ kind }) => kind === "denied")
    .map(({ at }) => {
      const next = log.find((event) => event.kind === "asked" && event.at > at);
      return next ? next.at - at : null;
    })
    .filter((gap) => gap !== null);
const isTooSoon = (gap) => gap < LOCK_GAP_MS;

/** A stored 300,000 as an operation and stops with the sender lock in hand. */
async function heldBeforeSend(w) {
  w.server.script.post = "commit";
  w.server.script.check = "record";
  const a = await w.tab({ deaf: true });
  await a.call("holdBeforeSend");
  await a.call("edit", 300000);
  await a.atBarrier();
  const before = await a.stored();
  assert.ok(operationId(before), "the operation is stored");
  assert.equal(before.syncMeta.inFlight.diffs.length, 1);
  assert.equal(w.server.posts.length, 0);
  return { a, before, id: operationId(before) };
}

/**
 * TASK-198. What is wrong with the order of a run; empty if nothing is. Reads
 * identities and the position in the list of one observer, never a time.
 *
 * - `holder.events`: A's own list, read just before A is closed.
 * - `waiter.events`: B's own list. Its first `whileHeld` entries were read while
 *   the browser still named A as the holder, so before A let go.
 * - `server.order`: what the server got and applied, by the page it came from;
 *   its first `whileHeld` entries came before A was told to close.
 *
 * When the server got the POST is not compared with the lock at all.
 */
function orderFaults({ id, holder, waiter, server }) {
  const faults = [];
  const expect = (holds, fault) => holds || faults.push(fault);
  const SENDER_LOCK = "pfp-local-first-sender";
  const isSenderLock = ({ lock, mode }) =>
    lock === SENDER_LOCK && mode === "exclusive";
  const only = (events, kind) => events.filter((event) => event.kind === kind);

  const taken = only(holder.events, "granted").at(-1);
  expect(
    taken &&
      isSenderLock(taken) &&
      taken.tab === holder.tab &&
      holder.browserSaysSo,
    "the holder did not have the lock",
  );
  expect(
    !only(holder.events, "ended").some(({ grant }) => grant === taken?.grant),
    "the holder had let go before",
  );
  expect(only(holder.events, "sent").length === 0, "the holder sent");

  const early = waiter.events.slice(0, waiter.whileHeld);
  // A refusal has no Lock object, so no mode: the lock asked for and the tab.
  const refused = only(early, "refused").filter(
    ({ lock, tab }) => lock === SENDER_LOCK && tab === waiter.tab,
  );
  expect(refused.length >= 2, "refused less than twice");
  expect(only(early, "granted").length === 0, "granted while held");
  expect(only(early, "sent").length === 0, "sent while held");
  expect(server.whileHeld === 0, "at the server while held");

  // With one acquisition in all, a POST cannot belong to another one.
  const granted = only(waiter.events, "granted");
  const sent = only(waiter.events, "sent");
  expect(granted.length === 1, granted.length + " acquisitions");
  expect(sent.length === 1, sent.length + " POSTs sent");
  for (const post of sent) {
    expect(post.operationId === id, "sent another operation");
    const at = waiter.events.indexOf(post);
    const lock = granted.find(({ grant }) => grant === post.grant);
    if (post.grant === null) {
      const before = only(waiter.events.slice(0, at), "granted").length;
      faults.push(before ? "sent after letting go" : "sent without the lock");
    } else if (!lock) faults.push("sent under the lock of another tab");
    else {
      const end = waiter.events.findIndex(
        ({ kind, grant }) => kind === "ended" && grant === lock.grant,
      );
      expect(
        isSenderLock(lock) &&
          [lock.tab, post.tab].every((tab) => tab === waiter.tab) &&
          waiter.events.indexOf(lock) < at &&
          (end < 0 || at < end),
        "sent outside its acquisition",
      );
    }
  }

  for (const kind of ["received", "confirmed"]) {
    const entries = only(server.order, kind);
    expect(entries.length === 1, entries.length + " " + kind);
    for (const entry of entries) {
      expect(entry.id === id, kind + " another operation");
      expect(entry.tab === waiter.tab, kind + " from another tab");
    }
  }
  return faults;
}

/**
 * The 5 s from the release that B's page saw to the POST at the server and its
 * confirmation. The server has another clock, so B's page brackets both: they
 * come after the request left it and before the answer is back.
 */
function limitFaults({ releasedAt, order: { waiter } }) {
  const at = (kind) => waiter.events.find((event) => event.kind === kind)?.at;
  if (at("sent") - releasedAt > LOCK_LIMIT_MS) return ["later than the limit"];
  if (at("answered") - releasedAt <= LOCK_LIMIT_MS) return [];
  return ["not known to be within the limit"];
}
const runFaults = (run) => [...orderFaults(run.order), ...limitFaults(run)];

/** B starts while A holds the lock, and A is closed: no notice, no edit. */
async function contention(w, requests, options, reached = () => true) {
  const { a, before, id } = await heldBeforeSend(w);
  const b = await w.tab({ deaf: true, ...options });
  await b.page.bringToFront();
  await until(
    "failed requests",
    async () => (await denied(b)).length >= requests && reached(),
  );
  const failed = await denied(b);
  assert.equal(await b.call("lockHeld"), true, "A still holds the lock");
  const held = await b.stored();
  const heldRights = (await b.call("rights")) ?? {};
  const aClient = await a.call("clientId");
  const aEvents = await a.call("trace");
  const whileHeld = (await b.call("trace")).length;
  // B's page watches the lock itself, apart from the controller.
  const holder = await b.call("lockHolder");
  const seen = b.call("releasedBy", holder);
  const { posts, confirmed } = w.server.times;
  const heldPosts = posts.length;
  const heldConfirmed = confirmed.length;
  const heldOrder = w.server.order.length;
  const closingAt = clock();
  await a.page.close();
  const releasedAt = await seen;
  await delay(LOCK_LIMIT_MS);
  const log = await b.call("lockLog");
  const events = await b.call("trace");
  const acquired = log.filter(({ kind }) => kind === "acquired");
  const gaps = requestGaps(log);
  /** Of B's page and of the server: two clocks, never compared. */
  const inPage = ({ at }) => Math.round(at - failed[0].at);
  const atServer = ({ at }) => Math.round(at - closingAt);
  const ofKind = (list, kind) => list.filter((event) => event.kind === kind);
  const measured = {
    operationId: id,
    limitMs: LOCK_LIMIT_MS,
    minGapMs: LOCK_GAP_MS,
    requestedAtMs: ofKind(log, "asked").map(inPage),
    failedAtMs: failed.map(inPage),
    gapsMs: gaps.map(Math.round),
    releasedAtMs: inPage({ at: releasedAt }),
    acquiredAtMs: acquired.map(inPage),
    sentAtMs: ofKind(events, "sent").map(inPage),
    answeredAtMs: ofKind(events, "answered").map(inPage),
    serverSinceClosingMs: {
      posted: posts.map(atServer),
      confirmed: confirmed.map(atServer),
    },
    whileHeld: { posts: heldPosts, confirmed: heldConfirmed },
    afterRelease: { posts: posts.length, confirmed: confirmed.length },
  };
  const order = {
    id,
    holder: {
      tab: a.name,
      events: aEvents,
      browserSaysSo: aClient !== undefined && aClient === holder,
    },
    waiter: { tab: b.name, events, whileHeld },
    server: { order: [...w.server.order], whileHeld: heldOrder },
  };
  return {
    b,
    before,
    id,
    held,
    heldRights,
    failed,
    closingAt,
    releasedAt,
    acquired,
    gaps,
    measured,
    order,
  };
}

/**
 * B fails twice before A is closed. Fails here only if the run itself does not
 * get that far.
 */
async function repeatedContention(w, requests = 2, options = {}) {
  const run = await contention(w, requests, options);
  const { before, held, heldRights, failed, measured } = run;
  // While held: nothing sent, nothing used up, the edit as it was.
  assert.deepEqual(held, before);
  assert.deepEqual(heldRights, {});
  assert.deepEqual(measured.whileHeld, { posts: 0, confirmed: 0 });
  if (requests > 1)
    assert.ok(failed[1].at - failed[0].at <= LOCK_LIMIT_MS, "second failure");
  return run;
}
const report = (name, measured) =>
  console.log("TASK-196 measured " + JSON.stringify({ name, ...measured }));

async function assertSentOnce(w, tab, { id, before }) {
  assert.deepEqual(
    w.server.posts.map((post) => post.operationId),
    [id],
  );
  assert.deepEqual([...w.server.applied], [[id, 1]]);
  const { syncMeta, localState } = await tab.stored();
  assert.equal(syncMeta.inFlight, null);
  assert.deepEqual(syncMeta.queuedDiffs, []);
  assert.equal(syncMeta.serverRevision, 2);
  assert.deepEqual(localState, before.localState);
  assert.equal(await tab.call("shown"), 300000);
}

const senderLockChecks = {
  async "goes on by itself after two failed requests"(w) {
    const run = await repeatedContention(w);
    report("candidate", run.measured);
    const { posts, confirmed } = w.server.times;
    assert.equal(posts.length, 1, "one POST after the release");
    assert.equal(confirmed.length, 1, "one confirmation after the release");
    assert.ok(run.gaps.length > 0);
    assert.deepEqual(run.gaps.filter(isTooSoon), [], "gaps " + run.gaps);
    assert.equal(run.acquired.length, 1);
    assert.deepEqual(runFaults(run), [], "A let go first, sent with the lock");
    await assertSentOnce(w, run.b, run);
    // The same window again: nothing twice, and nobody asks any more.
    const requests = (await run.b.call("lockLog")).length;
    await delay(LOCK_LIMIT_MS);
    await assertSentOnce(w, run.b, run);
    assert.equal((await run.b.call("lockLog")).length, requests);
    assert.deepEqual(await run.b.call("trace"), run.order.waiter.events);
  },
  async "sends nothing once the other tab has confirmed it"(w) {
    const { a, before, id } = await heldBeforeSend(w);
    const b = await w.tab({ deaf: true });
    await until("failed requests", async () => (await denied(b)).length >= 2);
    await a.call("release");
    await delay(LOCK_LIMIT_MS);
    await assertSentOnce(w, b, { id, before });
  },
  async "two waiting tabs apply it once"(w) {
    const { a, before, id } = await heldBeforeSend(w);
    const b = await w.tab({ deaf: true });
    const c = await w.tab({ deaf: true });
    for (const tab of [b, c])
      await until(
        "failed requests",
        async () => (await denied(tab)).length >= 2,
      );
    await a.page.close();
    await delay(LOCK_LIMIT_MS);
    for (const tab of [b, c]) await assertSentOnce(w, tab, { id, before });
  },
  async "does not overtake the backoff of the tab that sent"(w) {
    const { a, before, id } = await heldBeforeSend(w);
    const b = await w.tab({ deaf: true });
    await until("failed request", async () => (await denied(b)).length >= 1);
    w.server.script.post = "503";
    await a.call("release");
    await until("the refused POST", () => w.server.posts.length === 1);
    w.server.script.post = "commit";
    await until("the next POST", () => w.server.posts.length === 2);
    await delay(LOCK_LIMIT_MS);
    const { posts, confirmed } = w.server.times;
    assert.ok(posts[1].at - posts[0].at >= 1950, "after the backoff");
    assert.deepEqual(
      posts.map((post) => post.id),
      [id, id],
    );
    assert.equal(confirmed.length, 1);
    assert.equal((await b.stored()).syncMeta.inFlight, null);
    assert.deepEqual((await b.stored()).localState, before.localState);
  },
  async "offline it waits, and goes on when the connection is back"(w) {
    const { a, before, id } = await heldBeforeSend(w);
    const b = await w.tab({ deaf: true });
    await until("failed request", async () => (await denied(b)).length >= 1);
    await w.context.setOffline(true);
    await a.page.close();
    await delay(3000);
    assert.equal(w.server.posts.length, 0);
    assert.deepEqual((await b.call("rights")) ?? {}, {});
    assert.deepEqual(await b.stored(), before);
    await w.context.setOffline(false);
    await delay(LOCK_LIMIT_MS);
    await assertSentOnce(w, b, { id, before });
  },
  async "edits behind an open operation still ask to be read again"(w) {
    const { a, b: second, id } = await sharedSeries(w);
    await a.page.close();
    await second.page.close();
    const other = await w.tab({ deaf: true, idle: true });
    await other.call("takeLock");
    w.server.script.check = "notFound";
    w.server.script.post = "ok";
    const sent = w.server.posts.length;
    const b = await w.tab({ deaf: true });
    assert.equal((await denied(b)).length, 1);
    assert.equal(w.server.posts.length, sent);
    // This is what makes the screen read, and so reconcile, once more.
    assert.equal(await b.call("refreshing"), true);
    await other.page.close();
    await b.call("reconcile", 1, 250000);
    assert.equal(w.server.posts.length, sent + 1);
    assert.equal(w.server.posts.at(-1).operationId, id);
  },
};

// Real storage: B is held at one call of its step, disposed and let go again.
for (const [skip, call] of [
  "the first read",
  "the stored operation",
  "the gate",
  "the lookup",
  "the reserved right",
  "the POST",
].entries())
  senderLockChecks["disposed with the lock in hand, before " + call] = async (
    w,
  ) => {
    const { a, before, id } = await heldBeforeSend(w);
    const b = await w.tab({ deaf: true });
    await until("failed request", async () => (await denied(b)).length >= 1);
    await b.call("arm", skip);
    await a.page.close();
    await b.atBarrier();
    assert.equal(await b.call("lockHeld"), true, "B has the lock");
    assert.equal(w.server.posts.length, 0);
    await b.call("dispose");
    await b.call("release");
    await delay(3000);
    assert.equal(w.server.posts.length, 0, "nothing leaves a disposed tab");
    assert.equal(await b.call("lockHeld"), false);
    assert.deepEqual((await b.call("rights")) ?? {}, {});
    const after = await b.stored();
    assert.deepEqual(after.localState, before.localState);
    assert.equal(operationId(after), id);
    assert.equal(after.syncMeta.consecutiveFailures, 0);
  };

/**
 * TASK-198. The checks before it, which compared the clock of the server with
 * the one of the page. Kept only to show what they made of a run.
 */
const clockFaults = ({ closingAt, releasedAt, acquired, server }) =>
  Object.entries({
    "A let go first": acquired[0].at >= closingAt,
    "sent with the lock": server.postedAt >= acquired[0].at,
    "POST in time": server.postedAt - releasedAt <= LOCK_LIMIT_MS,
    "confirmed in time": server.confirmedAt - releasedAt <= LOCK_LIMIT_MS,
  })
    .filter(([, holds]) => !holds)
    .map(([name]) => name);

/** The same run, had the server's clock shown the POST `ms` after the grant. */
function withServerClock(run, ms) {
  const { posts, confirmed } = run.server;
  const shift = run.acquired[0].at + ms - posts[0].at;
  return {
    ...run,
    closingAt: run.closingAt + shift,
    server: {
      postedAt: posts[0].at + shift,
      confirmedAt: confirmed[0].at + shift,
    },
  };
}

/** One change each to the record of a right run, and what must be found. */
const wrongOrders = {
  "the lock was never taken": [
    ({ waiter }, { granted, ended, sent }) => {
      waiter.events = waiter.events.filter((e) => e !== granted && e !== ended);
      sent.grant = null;
    },
    ["0 acquisitions", "sent without the lock"],
  ],
  "sent under the lock of another tab": [
    ({ holder }, { sent }) => {
      sent.grant = holder.events.findLast((e) => e.kind === "granted").grant;
    },
    ["sent under the lock of another tab"],
  ],
  "the acquisition belongs to another tab": [
    ({ holder }, { granted }) => (granted.tab = holder.tab),
    ["sent outside its acquisition"],
  ],
  "sent under an earlier acquisition of the same tab": [
    ({ waiter }, { granted, ended, sent }) => {
      const later = { ...granted, grant: granted.grant + " later" };
      waiter.events = waiter.events.filter((e) => e !== ended);
      waiter.events.splice(waiter.events.indexOf(sent), 0, ended, later);
    },
    ["2 acquisitions", "sent outside its acquisition"],
  ],
  "an earlier step sends during a later acquisition": [
    ({ waiter }, { granted, ended, sent }) => {
      const later = { ...granted, grant: granted.grant + " later" };
      waiter.events = waiter.events.filter((e) => e !== ended);
      waiter.events.splice(waiter.events.indexOf(sent), 0, ended, later);
      sent.grant = later.grant;
    },
    ["2 acquisitions"],
  ],
  "sent after its own release": [
    ({ waiter }, { ended, sent }) => {
      waiter.events = waiter.events.filter((e) => e !== ended);
      waiter.events.splice(waiter.events.indexOf(sent), 0, ended);
      sent.grant = null;
    },
    ["sent after letting go"],
  ],
  "the same, but it still names the acquisition": [
    ({ waiter }, { ended, sent }) => {
      waiter.events = waiter.events.filter((e) => e !== ended);
      waiter.events.splice(waiter.events.indexOf(sent), 0, ended);
    },
    ["sent outside its acquisition"],
  ],
  "sent before the lock was granted": [
    ({ waiter }, { granted, sent }) => {
      waiter.events = waiter.events.filter((e) => e !== sent);
      waiter.events.splice(waiter.events.indexOf(granted), 0, sent);
    },
    ["sent outside its acquisition"],
  ],
  "sent while A held the lock": [
    ({ waiter }, { sent }) => {
      waiter.events = waiter.events.filter((e) => e !== sent);
      waiter.events.splice(waiter.whileHeld, 0, sent);
      waiter.whileHeld += 1;
      sent.grant = null;
    },
    ["sent while held", "sent without the lock"],
  ],
  "granted and sent while A held the lock": [
    ({ waiter }) => (waiter.whileHeld = waiter.events.length),
    ["granted while held", "sent while held"],
  ],
  "at the server while A held the lock": [
    ({ server }) => (server.whileHeld = 1),
    ["at the server while held"],
  ],
  "A had let go before": [
    ({ holder }) => {
      const granted = holder.events.findLast((e) => e.kind === "granted");
      holder.events.push({ ...granted, kind: "ended" });
    },
    ["the holder had let go before"],
  ],
  "another page was the holder": [
    ({ holder }) => (holder.browserSaysSo = false),
    ["the holder did not have the lock"],
  ],
  "a shared lock": [
    (_order, { granted }) => (granted.mode = "shared"),
    ["sent outside its acquisition"],
  ],
  "another lock": [
    (_order, { granted }) => (granted.lock = "another"),
    ["sent outside its acquisition"],
  ],
  "refused once only": [
    ({ waiter }) => {
      const first = waiter.events.findIndex((e) => e.kind === "refused");
      waiter.events = waiter.events.filter(
        (e, index) => e.kind !== "refused" || index === first,
      );
    },
    ["refused less than twice"],
  ],
  "both refusals were of another lock": [
    ({ waiter }) => {
      for (const event of waiter.events)
        if (event.kind === "refused") event.lock = "another";
    },
    ["refused less than twice"],
  ],
  "one of the two refusals was of another lock": [
    ({ waiter }) => {
      waiter.events.find((e) => e.kind === "refused").lock = "another";
    },
    ["refused less than twice"],
  ],
  "both refusals were of another tab": [
    ({ holder, waiter }) => {
      for (const event of waiter.events)
        if (event.kind === "refused") event.tab = holder.tab;
    },
    ["refused less than twice"],
  ],
  "no POST": [
    ({ waiter, server }, { sent }) => {
      waiter.events = waiter.events.filter((e) => e !== sent);
      server.order = [];
    },
    ["0 POSTs sent", "0 received", "0 confirmed"],
  ],
  "sent twice": [
    ({ waiter }, { sent }) =>
      waiter.events.splice(waiter.events.indexOf(sent), 0, { ...sent }),
    ["2 POSTs sent"],
  ],
  "another operation sent": [
    (_order, { sent }) => (sent.operationId = "another"),
    ["sent another operation"],
  ],
  "received twice": [
    ({ server }) => server.order.push({ ...server.order[0] }),
    ["2 received"],
  ],
  "received from another tab": [
    ({ holder, server }) => (server.order[0].tab = holder.tab),
    ["received from another tab"],
  ],
  "another operation received": [
    ({ server }) => (server.order[0].id = "another"),
    ["received another operation"],
  ],
  "not confirmed": [({ server }) => server.order.pop(), ["0 confirmed"]],
  "confirmed twice": [
    ({ server }) => server.order.push({ ...server.order[1] }),
    ["2 confirmed"],
  ],
  "another operation confirmed": [
    ({ server }) => (server.order[1].id = "another"),
    ["confirmed another operation"],
  ],
};

/** A copy of the order with `change` made to it. */
function changedOrder(order, change) {
  const copy = structuredClone(order);
  const last = (kind) => copy.waiter.events.findLast((e) => e.kind === kind);
  change(copy, {
    granted: last("granted"),
    sent: last("sent"),
    ended: last("ended"),
  });
  return copy;
}

const orderChecks = {
  async "replayed: a server clock that is behind fails the old check alone"(w) {
    const run = { ...(await repeatedContention(w)), server: w.server.times };
    report("replayed", run.measured);
    assert.deepEqual(runFaults(run), []);
    assert.deepEqual(clockFaults(withServerClock(run, 5)), []);
    for (const ms of [-5, -6, -11]) {
      const skewed = withServerClock(run, ms);
      assert.deepEqual(clockFaults(skewed), ["sent with the lock"], ms + " ms");
      assert.deepEqual(runFaults(skewed), [], ms + " ms");
    }
    // The server may well get the POST after the lock was let go.
    const late = changedOrder(run.order, ({ waiter }, { sent, ended }) => {
      waiter.events = waiter.events.filter((e) => e !== ended);
      waiter.events.splice(waiter.events.indexOf(sent) + 1, 0, ended);
    });
    assert.deepEqual(orderFaults(late), []);
    for (const [name, [change, faults]] of Object.entries(wrongOrders))
      assert.deepEqual(
        orderFaults(changedOrder(run.order, change)),
        faults,
        name,
      );
    // The limit: exceeded, and not measurable, are two things. Neither passes.
    const at = (kind) =>
      run.order.waiter.events.find((event) => event.kind === kind).at;
    const releasedBefore = (kind, ms) =>
      limitFaults({ ...run, releasedAt: at(kind) - ms });
    assert.deepEqual(releasedBefore("answered", LOCK_LIMIT_MS - 1), []);
    assert.deepEqual(releasedBefore("sent", LOCK_LIMIT_MS + 1), [
      "later than the limit",
    ]);
    const unanswered = changedOrder(run.order, ({ waiter }) => {
      waiter.events = waiter.events.filter((e) => e.kind !== "answered");
    });
    assert.deepEqual(limitFaults({ ...run, order: unanswered }), [
      "not known to be within the limit",
    ]);
  },
};
// The same observer on real locks that are used in a wrong way.
for (const [misuse, faults] of Object.entries({
  "while held": [
    "sent while held",
    "at the server while held",
    "0 acquisitions",
    "sent without the lock",
  ],
  "not taken": ["0 acquisitions", "sent without the lock"],
  "let go first": ["sent after letting go"],
}))
  orderChecks["real locks, misused: " + misuse] = async (w) => {
    const run = await contention(
      w,
      2,
      { misuse },
      () => misuse !== "while held" || w.server.times.confirmed.length > 0,
    );
    report("negative control: " + misuse, run.measured);
    assert.deepEqual(orderFaults(run.order), faults);
    // Nothing else is wrong: the edit is sent and applied once.
    await assertSentOnce(w, run.b, run);
  };

/** Candidates that must not pass, and how they fail. */
const tooSoon = [
  "const SENDER_LOCK_RETRY_MS = 1000;",
  "const SENDER_LOCK_RETRY_MS = 300;",
];
const tooSoonChecks = {
  async "a request 300 ms after a refusal is found, however late the next refusal"(
    w,
  ) {
    const example = [
      { kind: "asked", at: 0 },
      { kind: "denied", at: 0 },
      { kind: "asked", at: 300 },
      { kind: "denied", at: 600 },
    ];
    assert.deepEqual(requestGaps(example), [300]);
    const run = await repeatedContention(w, 2, { denialDelayMs: 300 });
    report("negative control: 300 ms", run.measured);
    const [first, second] = run.measured.failedAtMs;
    assert.ok(second - first >= LOCK_GAP_MS, "refusals alone look fine");
    assert.ok(run.gaps.some(isTooSoon), "gaps " + run.gaps);
  },
};
const oneRequest = [
  "    this.#senderTimer = globalThis.setTimeout(",
  "    if ((this.booked = (this.booked ?? 0) + 1) > 1) return;\n" +
    "    this.#senderTimer = globalThis.setTimeout(",
];
const noRequest = [
  "    if (!lockResult.acquired) {\n",
  "    if (!lockResult.acquired) {\n      return;\n",
];
const oneRequestChecks = {
  async "a single automatic request leaves the edit unsent"(w) {
    const { b, before, measured } = await repeatedContention(w);
    report("negative control: one request", measured);
    assert.equal(measured.failedAtMs.length, 2);
    assert.deepEqual(measured.afterRelease, { posts: 0, confirmed: 0 });
    assert.equal(await b.call("lockHeld"), false);
    assert.deepEqual(await b.stored(), before);
  },
};
const noRequestChecks = {
  async "without a repeated request only a reload sends the edit"(w) {
    const run = await repeatedContention(w, 1);
    report("control: no repeated request", run.measured);
    assert.deepEqual(run.measured.afterRelease, { posts: 0, confirmed: 0 });
    assert.equal(await run.b.call("lockHeld"), false);
    assert.deepEqual(await run.b.stored(), run.before);
    await run.b.page.close();
    const reloaded = await w.tab({ deaf: true });
    await until("the POST", () => w.server.posts.length > 0);
    await quiet();
    await assertSentOnce(w, reloaded, run);
  },
};

/**
 * TASK-197. A step has the sender lock, but its outbox is replaced before it
 * sends. Fixed before the run; never raised to make a run pass.
 */
const REPLACED_LIMIT_MS = 5000;
/** Longer than the longest backoff. */
const WATCH_MS = 35000;
const EDIT = 300000;
const reportReplaced = (name, measured) =>
  console.log("TASK-197 measured " + JSON.stringify({ name, ...measured }));

/** The value that a POST sets for the plan edited here, and nothing else. */
const sentYen = (post) => {
  assert.deepEqual(
    post.diffs.map((diff) => diff.path),
    ["actuals.payroll.p1"],
  );
  return post.diffs[0].value.baseMonthlyYen;
};
/** How often the edit was applied, under whatever operation id. */
const appliedEdits = (w) =>
  w.server.times.confirmed.filter(
    ({ id }) =>
      sentYen(w.server.posts.find((post) => post.operationId === id)) === EDIT,
  ).length;
const repeatedIds = (w) =>
  w.server.posts.length -
  new Set(w.server.posts.map((post) => post.operationId)).size;

function commits(w) {
  w.server.script.post = "commit";
  w.server.script.check = "record";
}
/** Another device changed the other plan (or, with `yen`, the edited one). */
async function replaceOutbox(w, tab, revision, otherYen, yen = 250000) {
  w.server.model.revision = revision;
  await tab.call("read", revision, yen, otherYen);
}

/** B asked to send the stored edit and has the lock; nothing is booked. */
async function grantedStep(w, options = { deaf: true }) {
  commits(w);
  const b = await w.tab(options);
  await b.page.bringToFront();
  await b.call("holdGrant");
  await b.call("editAndSend", EDIT);
  await b.atBarrier();
  const before = await b.stored();
  assert.equal(salary(before, EDIT), true, "the edit is stored");
  assert.equal(before.syncMeta.inFlight, null);
  assert.equal(before.syncMeta.queuedDiffs.length, 1);
  assert.equal(await b.call("lockHeld"), true);
  assert.deepEqual(await b.call("bookings"), []);
  return b;
}

/** Lets the step go on; from here on nobody touches the tab. */
async function letGo(b) {
  b.timersBefore = (await b.call("timerLog")).length;
  const releasedAt = clock();
  await b.call("release");
  return releasedAt;
}

/**
 * Every booking since the step went on, also one that asks for nothing when it
 * fires: a request too many is another matter than a booking too many.
 */
async function assertBookings(b, expected) {
  const booked = (await b.call("timerLog"))
    .slice(b.timersBefore)
    .filter(({ kind }) => kind === "booked")
    .map(({ origin, replaced }) => (replaced ? "replaced step" : origin));
  assert.deepEqual(booked, expected, "bookings since the step went on");
}

async function summary(w, b, from) {
  const at = (entry) => Math.round(entry.at - from);
  const { posts, answers, confirmed } = w.server.times;
  return {
    limitMs: REPLACED_LIMIT_MS,
    lock: (await b.call("lockLog")).map((entry) => [entry.kind, at(entry)]),
    timers: (await b.call("timerLog")).map((entry) => [
      entry.kind,
      entry.replaced ? "replaced step" : entry.origin,
      Math.round(entry.delayMs),
      at(entry),
    ]),
    posts: posts.map((entry, index) => ({
      id: entry.id,
      base: w.server.posts[index].baseRevision,
      at: at(entry),
    })),
    answers: answers.map((entry) => ({ ...entry, at: at(entry) })),
    confirmed: confirmed.map((entry) => ({ ...entry, at: at(entry) })),
  };
}

/** Never more than one step to come, whoever booked it. */
async function assertOneBooking(b) {
  let open = 0;
  for (const { kind } of await b.call("timerLog")) {
    open += kind === "booked" ? 1 : -1;
    assert.ok(open <= 1, "two steps booked at once");
  }
}

async function assertEditConfirmed(w, b, { revision, otherYen }) {
  assert.equal(appliedEdits(w), 1, "the edit is applied once");
  assert.equal(w.server.times.confirmed.length, 1);
  const { syncMeta, localState } = await b.stored();
  assert.equal(syncMeta.inFlight, null);
  assert.deepEqual(syncMeta.queuedDiffs, []);
  assert.equal(syncMeta.serverRevision, revision);
  const { p1, p2 } = localState.actuals.payroll;
  assert.equal(p1.baseMonthlyYen, EDIT);
  assert.equal(p2?.baseMonthlyYen, otherYen);
  assert.equal(await b.call("shown"), EDIT);
}

/** What still leaves the tab, or is booked, once everything has ended. */
async function followUps(w, b, watch = () => delay(REPLACED_LIMIT_MS)) {
  const count = async () => [
    (await b.call("lockLog")).filter(({ kind }) => kind === "asked").length,
    (await b.call("timerLog")).filter(({ kind }) => kind === "booked").length,
    w.server.posts.length,
    w.server.checks.length,
  ];
  const before = await count();
  await watch();
  const after = await count();
  const [requests, booked, posts, checks] = after.map(
    (value, index) => value - before[index],
  );
  return { requests, booked, posts, checks };
}
const NOTHING = { requests: 0, booked: 0, posts: 0, checks: 0 };

/** The edit is stored, not sent, and nothing would ever send it. */
async function assertStuck(w, b) {
  await delay(REPLACED_LIMIT_MS);
  assert.equal(w.server.posts.length, 0);
  assert.deepEqual(await b.call("bookings"), []);
  assert.equal(await b.call("lockHeld"), false);
  const { syncMeta, localState } = await b.stored();
  assert.equal(localState.actuals.payroll.p1.baseMonthlyYen, EDIT);
  assert.equal(syncMeta.inFlight, null);
  assert.equal(syncMeta.queuedDiffs.length, 1);
}

async function replacedAtGrant(w) {
  const b = await grantedStep(w);
  await replaceOutbox(w, b, 2, 210000);
  assert.equal((await b.stored()).syncMeta.serverRevision, 2);
  assert.equal(w.server.posts.length, 0);
  assert.deepEqual(await b.call("bookings"), []);
  return { b, releasedAt: await letGo(b) };
}

/** The operation is stored; its step stops before it looks at the outbox. */
async function replacedAfterGate(w) {
  commits(w);
  const b = await w.tab({ deaf: true });
  await b.page.bringToFront();
  await b.call("holdAfterGate");
  await b.call("editAndSend", EDIT);
  await b.atBarrier();
  const old = operationId(await b.stored());
  assert.ok(old, "the operation is stored");
  assert.equal(await b.call("lockHeld"), true);
  await replaceOutbox(w, b, 2, 210000);
  const stored = await b.stored();
  assert.equal(stored.syncMeta.inFlight, null);
  assert.equal(stored.syncMeta.serverRevision, 2);
  assert.equal(w.server.posts.length, 0);
  assert.deepEqual((await b.call("rights")) ?? {}, {}, "no send right used");
  // The canonical read asked for the fate of the stored id: allowed.
  assert.deepEqual(w.server.checks, [old]);
  assert.deepEqual(await b.call("bookings"), []);
  return { b, old, releasedAt: await letGo(b) };
}

async function assertRecovered(
  w,
  name,
  { b, releasedAt, old, bookings = ["replaced step"] },
) {
  await until("the POST", () => w.server.times.confirmed.length > 0);
  await quiet();
  reportReplaced(name, await summary(w, b, releasedAt));
  assert.equal(w.server.posts.length, 1);
  assert.equal(w.server.posts[0].baseRevision, 2);
  assert.notEqual(w.server.posts[0].operationId, old);
  assert.ok(
    w.server.times.confirmed[0].at - releasedAt <= REPLACED_LIMIT_MS,
    "within the limit",
  );
  await assertOneBooking(b);
  await assertEditConfirmed(w, b, { revision: 3, otherYen: 210000 });
  await assertBookings(b, bookings);
  assert.deepEqual(await followUps(w, b), NOTHING);
  await assertBookings(b, bookings);
}

/** B waits behind another holder; its repeated request is booked. */
async function waitingBehind(w) {
  commits(w);
  const a = await w.tab({ deaf: true, idle: true });
  await a.call("takeLock");
  const b = await w.tab({ deaf: true });
  await b.page.bringToFront();
  await b.call("editAndSend", EDIT);
  await b.call("settle");
  await until("the stored edit", async () => salary(await b.stored(), EDIT));
  const seen = (await denied(b)).length;
  await until("the next refusal", async () => (await denied(b)).length > seen);
  await until("its booking", async () => (await b.call("bookings")).length > 0);
  const [booking, ...more] = await b.call("bookings");
  assert.equal(booking.origin, "sender");
  assert.equal(booking.replaced, false);
  assert.deepEqual(more, []);
  assert.equal(w.server.posts.length, 0, "nothing sent while it is held");
  await b.call("holdGrant");
  const seenFree = b.call("releasedBy", await b.call("lockHolder"));
  const closingAt = clock();
  await a.page.close();
  return { b, freeAt: await seenFree, closingAt };
}

const replacedChecks = {
  async "between the grant and the step: sent once by itself"(w) {
    await assertRecovered(w, "at the grant", await replacedAtGrant(w));
  },
  async "control: not replaced, the step itself sends"(w) {
    const b = await grantedStep(w);
    await letGo(b);
    await until("the POST", () => w.server.times.confirmed.length > 0);
    await quiet();
    assert.equal(w.server.posts.length, 1);
    await assertEditConfirmed(w, b, { revision: 2 });
    const timers = await b.call("timerLog");
    assert.ok(!timers.some(({ replaced }) => replaced));
  },
  async "the repeated request has fired, a usual one is refused behind it"(w) {
    const { b, freeAt, closingAt } = await waitingBehind(w);
    await b.atBarrier();
    const last = (await b.call("timerLog")).at(-1);
    assert.equal(last.kind, "fired");
    assert.equal(last.origin, "sender");
    const refused = (await denied(b)).length;
    await b.call("flushNow");
    assert.equal((await denied(b)).length, refused + 1);
    const [booking, ...more] = await b.call("bookings");
    assert.equal(booking.origin, "sender");
    assert.deepEqual(more, []);
    await replaceOutbox(w, b, 2, 210000);
    assert.equal(w.server.posts.length, 0);
    const releasedAt = await letGo(b);
    await assertRecovered(w, "joined", { b, releasedAt, bookings: [] });
    const timers = await b.call("timerLog");
    assert.ok(!timers.some(({ replaced }) => replaced), "joins that request");
    reportReplaced("joined: the other holder", {
      closingToSeenMs: Math.round(freeAt - closingAt),
      refusalToRequestMs: requestGaps(await b.call("lockLog")).map(Math.round),
    });
  },
  async "a usual request takes the repeated one over before it fires"(w) {
    const { b } = await waitingBehind(w);
    await b.call("start", "flushNow");
    await b.atBarrier();
    const last = (await b.call("timerLog")).at(-1);
    assert.equal(last.kind, "cancelled");
    assert.equal(last.origin, "sender");
    assert.deepEqual(await b.call("bookings"), []);
    await replaceOutbox(w, b, 2, 210000);
    const releasedAt = await letGo(b);
    await assertRecovered(w, "taken over", { b, releasedAt });
  },
  async "another tab confirmed the edit: nothing is sent"(w) {
    const { a, before, id } = await heldBeforeSend(w);
    const b = await w.tab({ deaf: true });
    await until("a refusal", async () => (await denied(b)).length >= 1);
    await b.call("holdGrant");
    await a.call("release");
    await until("the POST of A", () => w.server.times.confirmed.length > 0);
    await b.atBarrier();
    await b.call("reloadFromLocalStore");
    await letGo(b);
    await delay(REPLACED_LIMIT_MS);
    await assertSentOnce(w, b, { id, before });
    assert.deepEqual(await b.call("bookings"), []);
  },
  async "a conflict: waits for the choice through the longest backoff"(w) {
    const b = await grantedStep(w, { deaf: true, clock: true });
    await replaceOutbox(w, b, 2, 210000, 260000);
    assert.equal(await b.call("conflicts"), 1);
    await letGo(b);
    await until("release", async () => !(await b.call("lockHeld")));
    const after = await followUps(w, b, () => b.page.clock.runFor(WATCH_MS));
    assert.deepEqual(after, NOTHING);
    await assertBookings(b, []);
    assert.equal(w.server.posts.length, 0);
    assert.equal(salary(await b.stored(), EDIT), true);
  },
  async "offline: used up nothing, and goes on with the connection"(w) {
    const b = await grantedStep(w);
    await replaceOutbox(w, b, 2, 210000);
    await w.context.setOffline(true);
    await letGo(b);
    assert.deepEqual(await followUps(w, b, () => delay(3000)), NOTHING);
    assert.deepEqual((await b.call("rights")) ?? {}, {});
    await w.context.setOffline(false);
    const releasedAt = clock();
    // What the page does on the `online` event.
    await b.call("flushNow");
    await assertRecovered(w, "online again", { b, releasedAt, bookings: [] });
  },
  async "a booked backoff stays the next step, at its own time"(w) {
    commits(w);
    w.server.script.post = "503";
    const b = await w.tab({ deaf: true });
    await b.call("editAndSend", EDIT);
    const backoff = async () =>
      (await b.call("bookings")).filter(({ origin }) => origin === "backoff");
    await until("the backoff", async () => (await backoff()).length === 1);
    w.server.script.post = "commit";
    await b.call("holdGrant");
    await b.call("edit", EDIT + 1000);
    await b.atBarrier();
    await b.call("reloadFromLocalStore");
    await letGo(b);
    await until("release", async () => !(await b.call("lockHeld")));
    assert.equal((await b.call("bookings")).length, 1);
    assert.equal((await backoff()).length, 1);
    assert.equal(w.server.posts.length, 1);
    await until("both", () => w.server.times.confirmed.length === 2);
    await quiet();
    const [first, second] = w.server.times.posts;
    assert.ok(second.at - first.at >= 1950, "after the backoff");
    assert.equal(second.id, first.id);
    assert.equal(w.server.posts.length, 3);
    assert.equal(appliedEdits(w), 1);
    const timers = await b.call("timerLog");
    assert.ok(!timers.some(({ replaced }) => replaced));
  },
  async "nothing follows the confirmation through the longest backoff"(w) {
    const b = await grantedStep(w, { deaf: true, clock: true });
    await replaceOutbox(w, b, 2, 210000);
    await letGo(b);
    await until(
      "the stored result",
      async () => (await b.stored()).syncMeta.serverRevision === 3,
    );
    await quiet();
    const after = await followUps(w, b, () => b.page.clock.runFor(WATCH_MS));
    assert.deepEqual(after, NOTHING);
    await assertBookings(b, ["replaced step"]);
    await assertEditConfirmed(w, b, { revision: 3, otherYen: 210000 });
  },
};

/**
 * How the recovered send can end for good. `isAt`: its stored state. The
 * bookings on the way there are those of the send, not of the stop.
 */
const stops = {
  "refused for good": {
    post: "refused",
    check: "record",
    bookings: [],
    isAt: ({ syncMeta }) => syncMeta.lastErrorKind === "permanent",
  },
  "its lookup refused": {
    post: "lost",
    check: "400",
    bookings: ["backoff"],
    isAt: (stored) => stopped(stored),
  },
  "resent once without an answer": {
    post: "lost",
    check: "notFound",
    bookings: ["backoff"],
    isAt: (stored) =>
      stored.gate?.operations[operationId(stored)]?.state === "confirm",
  },
};
/** On the clock of the page, and once more in real time. */
const watches = {
  "synthetic clock": {
    options: { deaf: true, clock: true },
    watch: (b) => b.page.clock.runFor(WATCH_MS),
  },
  "real time": { options: { deaf: true }, watch: () => delay(WATCH_MS) },
};
const stoppedChecks = {};
for (const [end, { post, check, bookings, isAt }] of Object.entries(stops))
  for (const [kind, { options, watch }] of Object.entries(watches))
    stoppedChecks[end + ": nothing follows for 35 seconds, " + kind] = async (
      w,
    ) => {
      const b = await grantedStep(w, options);
      await replaceOutbox(w, b, 2, 210000);
      w.server.script.post = post;
      w.server.script.check = check;
      await letGo(b);
      await until("the stop", async () => isAt(await b.stored()));
      await quiet();
      assert.deepEqual(await b.call("bookings"), []);
      assert.equal(await b.call("lockHeld"), false);
      const before = await b.stored();
      const pageAt = () => b.page.evaluate(() => performance.now());
      const [from, startedAt] = [await pageAt(), clock()];
      const after = await followUps(w, b, () => watch(b));
      const pageMs = Math.round((await pageAt()) - from);
      const realMs = Math.round(clock() - startedAt);
      reportReplaced("stopped, " + end + ", " + kind, {
        watchMs: WATCH_MS,
        pageMs,
        realMs,
        after,
        openBookings: (await b.call("bookings")).length,
        posts: w.server.posts.length,
        confirmed: w.server.times.confirmed.length,
      });
      assert.ok(pageMs >= WATCH_MS, "the whole window has passed");
      if (kind === "real time") assert.ok(realMs >= WATCH_MS);
      assert.deepEqual(after, NOTHING);
      assert.deepEqual(await b.call("bookings"), []);
      await assertBookings(b, ["replaced step", ...bookings]);
      // Stopped, not lost: the same edit is still on the device.
      assert.deepEqual(await b.stored(), before);
      assert.equal(salary(before, EDIT), true);
      assert.equal(repeatedIds(w), w.server.posts.length - 1);
      assert.equal(w.server.times.confirmed.length, 0);
    };

/** The recovered POST has reached the server and holds the lock. */
async function recoveredPost(w) {
  const arrived = w.server.hold("post");
  const { b } = await replacedAtGrant(w);
  const post = await arrived;
  const first = w.server.posts[0].operationId;
  assert.equal(await b.call("lockHeld"), true, "the POST holds the lock");
  assert.deepEqual(await b.call("bookings"), []);
  return { b, post, first };
}
/** A tab that shares the open operation asks for the lock and is refused. */
async function secondTab(w) {
  const c = await w.tab({ deaf: true, idle: true });
  await c.call("start", "flushNow");
  await until("its booking", async () => (await c.call("bookings")).length > 0);
  assert.equal((await denied(c)).length, 1);
  const [booking] = await c.call("bookings");
  assert.equal(booking.origin, "sender");
  assert.equal(booking.replaced, false);
  return c;
}

const replacedConflictChecks = {
  async "a second tab with the same edit: one successor"(w) {
    const { b, post, first } = await recoveredPost(w);
    const c = await secondTab(w);
    w.server.model.revision = 3;
    await post.answer("commit");
    await until("the lookup", () => w.server.checks.length > 0);
    await until(
      "the stored refusal",
      async () => (await b.stored()).syncMeta.consecutiveFailures === 1,
    );
    await b.call("read", 3, 250000, 220000);
    await c.call("read", 3, 250000, 220000);
    await until("the successor", () => w.server.times.confirmed.length > 0);
    await delay(REPLACED_LIMIT_MS);
    reportReplaced("409, second tab", await summary(w, c, clock()));
    assert.equal(w.server.posts.length, 2);
    assert.equal(repeatedIds(w), 0);
    assert.notEqual(w.server.posts[1].operationId, first);
    assert.equal(w.server.posts[1].baseRevision, 3);
    const ended = (await c.call("timerLog")).filter(
      ({ kind }) => kind !== "booked",
    );
    assert.ok(ended.length > 0, "the booked request fired or was taken over");
    await assertEditConfirmed(w, c, { revision: 4, otherYen: 220000 });
    assert.deepEqual(await followUps(w, c), NOTHING);
  },
  async "the fate of the first stays unknown: nothing overtakes it"(w) {
    const { b, post, first } = await recoveredPost(w);
    const c = await secondTab(w);
    w.server.model.revision = 3;
    w.server.script.check = "503";
    await post.answer("commit");
    await until("the lookup", () => w.server.checks.length > 0);
    for (const tab of [b, c]) await tab.call("read", 3, 250000, 220000);
    await delay(REPLACED_LIMIT_MS);
    assert.deepEqual(
      w.server.posts.map((entry) => entry.operationId),
      [first],
    );
    assert.equal(w.server.times.confirmed.length, 0);
    const stored = await c.stored();
    assert.equal(operationId(stored), first);
    assert.equal(salary(stored, EDIT), true);
  },
  async "the first was applied after all: no successor"(w) {
    const { b, post, first } = await recoveredPost(w);
    const c = await secondTab(w);
    post.commit();
    await post.answer("409");
    await delay(REPLACED_LIMIT_MS);
    for (const tab of [b, c])
      assert.equal((await tab.stored()).syncMeta.inFlight, null);
    assert.deepEqual(
      w.server.posts.map((entry) => entry.operationId),
      [first],
    );
    await assertEditConfirmed(w, b, { revision: 3, otherYen: 210000 });
  },
};

/** The page as built for sync, with its own listeners and requests. */
async function bundleApp(...changes) {
  let changed = 0;
  const result = await build({
    configFile: false,
    logLevel: "error",
    root: path.resolve("src/app/web"),
    publicDir: false,
    plugins: [
      {
        name: "private-sync",
        transformIndexHtml: {
          order: "pre",
          handler: (html) => html.replace("./main.ts", "./sync.ts"),
        },
      },
      changing(changes, () => (changed += 1)),
    ],
    build: { write: false, minify: false, target: "es2022" },
  });
  assert.equal(changed, changes.length);
  return new Map(
    [result]
      .flat()[0]
      .output.map((file) => ["/" + file.fileName, file.code ?? file.source]),
  );
}

/** The rules by which the real server applies changes to its document. */
async function serverRules() {
  const id = "virtual:server-rules";
  const files = [
    "src/sync/diff-api.ts",
    "src/app/web/local-first/idb-store.ts",
    "tests/fixtures/migration.ts",
  ];
  const result = await build({
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "server-rules",
        resolveId: (source) => (source.endsWith(id) ? id : null),
        load: (source) =>
          source === id
            ? files
                .map((file) => path.resolve(file).replaceAll("\\", "/"))
                .map((file) => "export * from " + JSON.stringify(file) + ";")
                .join("\n")
            : null,
      },
    ],
    build: { write: false, ssr: true, rollupOptions: { input: id } },
  });
  const [chunk] = [result].flat()[0].output;
  return import(
    "data:text/javascript;base64," + Buffer.from(chunk.code).toString("base64")
  );
}

/** Runs before the page: logs the sender lock and can stop a granted step. */
function watchLock() {
  const log = [];
  let hold = false;
  let blocked = false;
  let release;
  const request = window.LockManager.prototype.request;
  window.LockManager.prototype.request = function (...args) {
    const [name, options, task] = args;
    if (!options.ifAvailable) return request.apply(this, args);
    log.push("asked");
    return request.call(this, name, options, async (lock) => {
      log.push(lock ? "acquired" : "denied");
      if (lock && hold) {
        hold = false;
        await new Promise((resolve) => {
          blocked = true;
          release = resolve;
        });
      }
      return task(lock);
    });
  };
  window.senderLock = {
    log: () => log,
    blocked: () => blocked,
    holdGrant() {
      hold = true;
    },
    release: () => release(),
  };
}

const APP_PLAN = {
  id: "p1",
  memberId: "member-self",
  targetYear: 2026,
  active: true,
  baseMonthlyYen: 250000,
  taxableAllowanceMonthlyYen: 20000,
  averageMonthlyOvertimeMinutes: 0,
  scheduledMonthlyMinutes: 9600,
  overtimeRateBasisPoints: 12500,
  monthlyNonTaxableCommutingYen: 0,
  commutingFuelEstimate: {
    averageWorkdaysPerMonthTenths: null,
    roundTripDistanceKmTenths: null,
    fuelEfficiencyKmPerLiterTenths: null,
    gasolinePriceYenPerLiter: null,
  },
  commutingAllowanceMode: "none",
  nonTaxableCommutingAllowanceYenPerWorkday: 0,
  bonuses: [],
};

/**
 * The app at #/payroll. Its edit is stored, the step has the lock, and the
 * screen has read a version in which another device changed the other plan.
 */
async function appWorld(browser, origin, files, rules) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  let state = {
    ...rules.syntheticHistory(),
    payrollPlans: [APP_PLAN, { ...APP_PLAN, id: "p2", targetYear: 2025 }],
  };
  let revision = 1;
  const records = new Map();
  const posts = [];
  const confirmed = [];
  let holding;
  const json = (route, status, body) =>
    route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  await context.route(origin + "**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/state")
      return json(route, 200, {
        revision,
        savedAt: new Date().toISOString(),
        history: [],
        payload: JSON.stringify(state),
      });
    if (pathname.startsWith("/api/ops/")) {
      const id = pathname.slice("/api/ops/".length);
      const newRevision = records.get(id);
      return json(
        route,
        200,
        newRevision === undefined
          ? { found: false, operationId: id }
          : { found: true, operationId: id, newRevision },
      );
    }
    if (pathname === "/api/diff") {
      const body = request.postDataJSON();
      const post = { id: body.operationId, yen: sentYen(body) };
      posts.push(post);
      const held = holding;
      holding = undefined;
      held?.arrived();
      await held?.go;
      if (body.baseRevision !== revision) return json(route, 409, null);
      const applied = rules.applyDomainDiffsToAppState(state, body.diffs, []);
      if (!applied.ok) return json(route, 422, null);
      state = applied.nextState;
      revision += 1;
      records.set(post.id, revision);
      confirmed.push({ ...post, at: clock() });
      return json(route, 200, { newRevision: revision });
    }
    const name = pathname === "/" ? "/index.html" : pathname;
    const body = files.get(name);
    if (body === undefined) return route.fulfill({ status: 404, body: "" });
    const type = { html: "text/html", css: "text/css" }[name.split(".").pop()];
    return route.fulfill({
      contentType: (type ?? "text/javascript") + "; charset=utf-8",
      body: typeof body === "string" ? body : Buffer.from(body),
    });
  });
  await context.addInitScript(watchLock);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(origin + "#/payroll");
  const field = page.locator("#payroll-base");
  await field.waitFor();
  const lock = (name) =>
    page.evaluate((call) => window.senderLock[call](), name);
  const app = {
    context,
    page,
    lock,
    denied: async () =>
      (await lock("log")).filter((kind) => kind === "denied").length,
    posts,
    confirmed,
    plans: () => state.payrollPlans.map((item) => item.baseMonthlyYen),
    /** Another device changes a plan. */
    advance(id, yen) {
      state = {
        ...state,
        payrollPlans: state.payrollPlans.map((item) =>
          item.id === id ? { ...item, baseMonthlyYen: yen } : item,
        ),
      };
      revision += 1;
    },
    /** The next POST waits before the server looks at it. */
    holdPost() {
      const arrived = Promise.withResolvers();
      const go = Promise.withResolvers();
      holding = { arrived: arrived.resolve, go: go.promise };
      return { arrived: arrived.promise, answer: go.resolve };
    },
    /** The stored queue, read past the app. */
    stored: () =>
      page.evaluate(
        async ([name, store]) => {
          const done = (request) =>
            new Promise((resolve, reject) => {
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
          const db = await done(window.indexedDB.open(name));
          const read = db.transaction(store).objectStore(store).get("syncMeta");
          const meta = await done(read);
          db.close();
          return JSON.parse(JSON.stringify(meta));
        },
        [rules.LOCAL_FIRST_DB_NAME, rules.LOCAL_FIRST_STORE_NAME],
      ),
    storedRevision: (expected) =>
      until(
        "stored revision " + expected,
        async () => (await app.stored()).serverRevision === expected,
      ),
    /** The screen is hidden and shown again, for the app's own listener. */
    async leaveAndReturn() {
      for (const next of ["hidden", "visible"])
        await page.evaluate((value) => {
          Object.defineProperty(document, "visibilityState", {
            configurable: true,
            get: () => value,
          });
          document.dispatchEvent(new window.Event("visibilitychange"));
        }, next);
    },
  };
  await lock("holdGrant");
  await field.fill(String(EDIT));
  await field.blur();
  await until("the barrier", () => lock("blocked"));
  await until(
    "the stored edit",
    async () => (await app.stored()).queuedDiffs.length === 1,
  );
  app.advance("p2", 210000);
  // The screen reads the confirmed version again; that asks for no send.
  await page.evaluate(() => window.dispatchEvent(new window.Event("pageshow")));
  await app.storedRevision(2);
  assert.equal(posts.length, 0);
  return app;
}

async function assertAppConfirmed(app, { posts, otherYen }) {
  await until("the confirmation", () => app.confirmed.length > 0);
  await delay(REPLACED_LIMIT_MS);
  assert.equal(app.posts.length, posts);
  assert.equal(new Set(app.posts.map(({ id }) => id)).size, posts);
  assert.equal(app.confirmed.length, 1);
  assert.equal(app.confirmed[0].yen, EDIT);
  assert.deepEqual(app.plans(), [EDIT, otherYen]);
  const { inFlight, queuedDiffs } = await app.stored();
  assert.equal(inFlight, null);
  assert.deepEqual(queuedDiffs, []);
}
async function firstPostHeld(app) {
  const post = app.holdPost();
  await app.lock("release");
  await post.arrived;
  assert.equal(app.posts.length, 1);
  return post;
}

const appChecks = {
  async "replaced between the grant and the step: sent once"(app) {
    const releasedAt = clock();
    await app.lock("release");
    await assertAppConfirmed(app, { posts: 1, otherYen: 210000 });
    const tookMs = Math.round(app.confirmed[0].at - releasedAt);
    reportReplaced("app", { limitMs: REPLACED_LIMIT_MS, tookMs });
    assert.ok(tookMs <= REPLACED_LIMIT_MS);
  },
  async "409, left and returned before the answer: one successor"(app) {
    const post = await firstPostHeld(app);
    const refused = await app.denied();
    await app.leaveAndReturn();
    await until("a refusal", async () => (await app.denied()) > refused);
    app.advance("p2", 220000);
    post.answer();
    await assertAppConfirmed(app, { posts: 2, otherYen: 220000 });
  },
  async "409, left and returned after the answer: one successor"(app) {
    const post = await firstPostHeld(app);
    app.advance("p2", 220000);
    post.answer();
    await app.storedRevision(3);
    await app.leaveAndReturn();
    await assertAppConfirmed(app, { posts: 2, otherYen: 220000 });
  },
  async "409 on the same item: waits for the choice"(app) {
    const post = await firstPostHeld(app);
    await app.leaveAndReturn();
    app.advance("p1", 260000);
    post.answer();
    await until(
      "the conflict",
      async () => (await app.stored()).pendingConflicts?.length === 1,
    );
    await app.leaveAndReturn();
    await delay(REPLACED_LIMIT_MS);
    assert.equal(app.posts.length, 1);
    assert.equal(app.confirmed.length, 0);
    const [kept] = (await app.stored()).pendingConflicts;
    assert.equal(kept.local, EDIT);
  },
};
const appWithoutChecks = {
  async "left unsent until the screen is left"(app) {
    await app.lock("release");
    await delay(REPLACED_LIMIT_MS);
    assert.equal(app.posts.length, 0);
    assert.equal((await app.stored()).queuedDiffs.length, 1);
    await app.leaveAndReturn();
    await assertAppConfirmed(app, { posts: 1, otherYen: 210000 });
  },
};

/** Stops a step where no transaction is open and the queue is free. */
const gateHook = [
  "      await this.#readGate();\n      const operationId = stepOutbox",
  "      await this.#readGate();\n" +
    "      await (globalThis as any).afterGate?.();\n" +
    "      const operationId = stepOutbox",
];
/** The same place with and without its note that nothing was sent. */
const withoutNote = (next) => {
  const end =
    '        return { state: "idle" as const, retryAfterMs: null };\n      }\n' +
    next;
  return ["        replacedUnsent = this.#outbox !== stepOutbox;\n" + end, end];
};
const withoutGrant = withoutNote("      // Store the operation id");
const withoutGate = withoutNote("      if (this.#gate.operations[");
const extraRequest = [
  '    if (state === "confirmed") {\n',
  '    if (state === "confirmed") {\n' +
    "      setTimeout(() => void this.#runOutboxStep(), 1500);\n",
];
/** Books once more after the confirmation; when it fires it asks for nothing. */
const extraBooking = [
  [
    "      this.#retryTimer !== undefined ||\n      !this.#hasStepToSend()\n",
    "      this.#retryTimer !== undefined\n",
  ],
  [
    '    if (state === "confirmed") {\n',
    '    if (state === "confirmed") {\n      this.#scheduleSenderRetry(300);\n',
  ],
];
const afterGateChecks = {
  async "between the stored operation and the POST: sent once by itself"(w) {
    await assertRecovered(w, "after the gate", await replacedAfterGate(w));
  },
};
/** Stuck, and only an explicit request sends it. */
const stuckChecks = (reach) => ({
  async "the edit stays until it is sent by hand"(w) {
    const { b, releasedAt } = await reach(w);
    await assertStuck(w, b);
    reportReplaced(
      "no wake-up: " + reach.name,
      await summary(w, b, releasedAt),
    );
    await b.call("flushNow");
    await until("the POST", () => w.server.times.confirmed.length > 0);
    await quiet();
    assert.equal(w.server.posts.length, 1);
    await assertEditConfirmed(w, b, { revision: 3, otherYen: 210000 });
  },
});
const withoutGrantChecks = stuckChecks(replacedAtGrant);
const withoutGateChecks = stuckChecks(replacedAfterGate);
const extraRequestChecks = {
  async "is found although nothing is sent twice"(w) {
    const { b } = await replacedAtGrant(w);
    await until("the POST", () => w.server.times.confirmed.length > 0);
    await quiet();
    const after = await followUps(w, b);
    assert.ok(after.requests > 0);
    assert.equal(after.posts, 0);
    await assertEditConfirmed(w, b, { revision: 3, otherYen: 210000 });
  },
};
const extraBookingChecks = {
  async "fails the check that the candidate passes, by the count alone"(w) {
    const run = await replacedAtGrant(w);
    // The very check of the candidate, "at the grant".
    const error = await assertRecovered(w, "one booking too many", run).then(
      () => assert.fail("the booking too many was not found"),
      (reason) => reason,
    );
    assert.match(error.message, /^bookings since the step went on/);
    assert.deepEqual(error.expected, ["replaced step"]);
    assert.deepEqual(error.actual, ["replaced step", "sender"]);
    // Nothing else tells this candidate from the right one.
    assert.deepEqual(await followUps(w, run.b), NOTHING);
    const requests = (await run.b.call("lockLog")).filter(
      ({ kind }) => kind === "asked",
    );
    assert.equal(requests.length, 2, "the replaced step and its successor");
    assert.equal(w.server.posts.length, 1);
    await assertEditConfirmed(w, run.b, { revision: 3, otherYen: 210000 });
  },
};
/** A fault of the server, not of the candidate: the checks must see it. */
const twiceChecks = {
  async "is found although no operation id repeats"(w) {
    const { b, post } = await recoveredPost(w);
    post.commit();
    w.server.script.check = "notFound";
    await post.answer("409");
    await until(
      "the stored refusal",
      async () => (await b.stored()).syncMeta.consecutiveFailures === 1,
    );
    await replaceOutbox(w, b, 4, 220000);
    await b.call("flushNow");
    await until("the second", () => w.server.times.confirmed.length > 1);
    assert.equal(repeatedIds(w), 0);
    assert.ok([...w.server.applied.values()].every((times) => times === 1));
    assert.equal(appliedEdits(w), 2);
  },
};

export async function checkOperationGates(browser) {
  const code = await bundle();
  const changes = new Map([
    [tooSoonChecks, [tooSoon]],
    [oneRequestChecks, [oneRequest]],
    [noRequestChecks, [noRequest]],
    [afterGateChecks, [gateHook]],
    [withoutGrantChecks, [withoutGrant]],
    [withoutGateChecks, [gateHook, withoutGate]],
    [extraRequestChecks, [extraRequest]],
    [extraBookingChecks, extraBooking],
  ]);
  const apps = new Map([
    [appChecks, []],
    [appWithoutChecks, [withoutGrant]],
  ]);
  let rules;
  const web = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end("<!doctype html><title>operation gates</title>");
  });
  web.listen(0, "127.0.0.1");
  await once(web, "listening");
  const origin = "http://127.0.0.1:" + web.address().port + "/";
  const failures = [];
  const only = process.env.GATES_GROUP;
  try {
    for (const [group, checks] of Object.entries({
      "release race": releaseChecks,
      "dispatch and reflection race": sendChecks,
      "stale stop flowback": staleStopChecks,
      "after a 409": conflictChecks,
      "held copy": heldChecks,
      "retry dispatch": retryChecks,
      "409 recovery": recheckChecks,
      "pending edits": pendingChecks,
      "resolved operation": resolvedChecks,
      "sender lock": senderLockChecks,
      "sender lock, order": orderChecks,
      "sender lock, too soon": tooSoonChecks,
      "sender lock, one request": oneRequestChecks,
      "sender lock, no request": noRequestChecks,
      "replaced outbox": replacedChecks,
      "replaced outbox, stopped": stoppedChecks,
      "replaced outbox, after the gate": afterGateChecks,
      "replaced outbox, 409": replacedConflictChecks,
      "replaced outbox, app": appChecks,
      "replaced outbox, no wake-up after the grant": withoutGrantChecks,
      "replaced outbox, no wake-up after the gate": withoutGateChecks,
      "replaced outbox, app without the wake-up": appWithoutChecks,
      "replaced outbox, one request too many": extraRequestChecks,
      "replaced outbox, one booking too many": extraBookingChecks,
      "replaced outbox, applied twice": twiceChecks,
    })) {
      if (only && group !== only) continue;
      const change = changes.get(checks);
      const groupCode = change ? await bundle(...change) : code;
      const app = apps.get(checks);
      const files = app && (await bundleApp(...app));
      if (app) rules ??= await serverRules();
      for (const [name, check] of Object.entries(checks)) {
        let w;
        try {
          w = files
            ? await appWorld(browser, origin, files, rules)
            : await world(browser, origin, groupCode);
          // A barrier that is never reached must fail, not hang the run.
          await Promise.race([
            check(w),
            delay(60000, undefined, { ref: false }).then(() =>
              assert.fail("check did not finish"),
            ),
          ]);
          console.log("TASK-187 " + group + ": " + name + " OK");
        } catch (error) {
          failures.push(group + ": " + name);
          console.log("TASK-187 " + group + ": " + name + " FAILED");
          console.log(String(error?.message ?? error).slice(0, 600));
        } finally {
          await w?.context.close();
        }
      }
    }
  } finally {
    web.close();
  }
  assert.deepEqual(failures, [], "TASK-187 operation gate checks");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const browser = await chromium.launch({
    channel: process.env.PORTABLE_BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  try {
    await checkOperationGates(browser);
  } finally {
    await browser.close();
  }
}
