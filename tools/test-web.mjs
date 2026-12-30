/* global navigator, localStorage, sessionStorage, caches, fetch, document, window, MutationObserver, Event */
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  writeFile,
  rm,
  readFile,
  readdir,
} from "node:fs/promises";
import { stageEntries } from "./web-cutover.mjs";
import { tmpdir } from "node:os";
import { pathToFileURL, URL } from "node:url";
import { performance } from "node:perf_hooks";
import { setTimeout, clearTimeout } from "node:timers";
import { createHash } from "node:crypto";
import { join, extname } from "node:path";
import {
  checkCashflowRepayment,
  checkDelayedCashflowConflict,
  checkSavings,
} from "./test-savings-web.mjs";
import { checkNisaCashflow } from "./test-nisa-web.mjs";
import { checkNisaSimulator } from "./test-nisa-simulator-web.mjs";
import { checkOperationGates } from "./test-operation-gates-web.mjs";
import { checkPayrollBonusProtection } from "./test-payroll-bonus-web.mjs";
import { checkTabEdits } from "./test-tab-edits-web.mjs";
import { checkTabEditsScreen } from "./test-tab-edits-screen-web.mjs";
import {
  checkInitialIncomeChain,
  checkMissingPayrollChain,
  checkUpstreamChain,
} from "./test-upstream-web.mjs";
import { checkTakeHomeLayout } from "./test-take-home-layout-web.mjs";
import { checkBudgetLayout } from "./test-budget-layout-web.mjs";
import { checkPayrollNoop } from "./test-payroll-noop-web.mjs";
import { checkPayrollCompact } from "./test-payroll-compact-web.mjs";
import { chromium } from "playwright-core";
import { setTimeout as delay } from "node:timers/promises";

const browser = await chromium.launch({
  channel: process.env.PORTABLE_BROWSER_CHANNEL || "msedge",
  headless: true,
});

function waitNavVersion(tab, revision, timeout = 10000) {
  return tab.waitForFunction(
    (expected) => {
      const meta = document.querySelector("#nav-sync-status .nav-sync-meta");
      const visible = Boolean(
        meta &&
        meta.getBoundingClientRect().width > 0 &&
        meta.getBoundingClientRect().height > 0 &&
        window.getComputedStyle(meta).visibility !== "hidden",
      );
      return Boolean(meta?.textContent?.endsWith("・ v" + expected) && visible);
    },
    revision,
    { timeout },
  );
}

function waitNavConfirmed(tab, timeout = 10000) {
  return tab.waitForFunction(
    () => {
      const stateEl = document.querySelector(
        "#nav-sync-status .nav-sync-state",
      );
      const statusEl = document.querySelector("#status");
      const visible = Boolean(
        stateEl &&
        stateEl.getBoundingClientRect().width > 0 &&
        stateEl.getBoundingClientRect().height > 0 &&
        window.getComputedStyle(stateEl).visibility !== "hidden",
      );
      return (
        stateEl?.textContent === "自動同期" &&
        visible &&
        Boolean(statusEl && statusEl.hidden && statusEl.textContent === "")
      );
    },
    undefined,
    { timeout },
  );
}
const recoveryPayrollPlanId = "payroll-self-recovery-2026";
const repaymentOnly = process.argv.includes("--actual-repayment");
const delayedCashflowOnly = process.argv.includes("--delayed-cashflow");
const nisaCashflowOnly = process.argv.includes("--nisa-cashflow");
const nisaSimulatorOnly = process.argv.includes("--nisa-simulator");
const previousJstMonthEnd = () => {
  const [year, month] = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Tokyo",
  })
    .format(new Date())
    .split("-")
    .map(Number);
  return new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
};
const actualOnly = process.argv.includes("--savings-actuals");
const task209Only = process.argv.includes("--task-209");
const chainOnly = process.argv.includes("--upstream-chain");
const task218Only = process.argv.includes("--task-218-layout");
const takeHomeLayoutOnly =
  task218Only || process.argv.includes("--take-home-layout");
const budgetLayoutOnly =
  !takeHomeLayoutOnly && process.argv.includes("--budget-layout");
const layoutOnly = budgetLayoutOnly || takeHomeLayoutOnly;
const noopOnly = process.argv.includes("--payroll-noop");
const compactOnly = process.argv.includes("--payroll-compact");
const pendingOnly = process.argv.includes("--pending-edits");
const pendingCutsOnly = process.argv.includes("--pending-cuts");
const outdatedOnly = process.argv.includes("--outdated-pending");
const syntheticOnly = process.argv.includes("--synthetic-update");
const updateTrial = syntheticOnly
  ? process.env.TEST_WEB_UPDATE_TRIAL
  : undefined;
const updateRepeats = updateTrial
  ? Number(process.env.TEST_WEB_UPDATE_REPEATS ?? 1)
  : 1;
const updateHold = updateTrial ? process.env.TEST_WEB_UPDATE_HOLD : undefined;
const pendingTrial = pendingCutsOnly
  ? process.env.TEST_WEB_PENDING_TRIAL
  : undefined;
const pendingCase = pendingTrial
  ? process.env.TEST_WEB_PENDING_CASE
  : undefined;
try {
  const pendingEditsOnly =
    repaymentOnly ||
    delayedCashflowOnly ||
    nisaCashflowOnly ||
    nisaSimulatorOnly ||
    task209Only ||
    actualOnly ||
    pendingOnly ||
    pendingCutsOnly ||
    outdatedOnly;
  if (!layoutOnly)
    for (const kind of syntheticOnly
      ? ["synthetic"]
      : chainOnly || noopOnly || compactOnly || pendingEditsOnly
        ? ["sync"]
        : ["web", "synthetic", "sync"])
      for (
        let trial = 1;
        trial <= (syntheticOnly ? updateRepeats : 1);
        trial++
      ) {
        try {
          await check(kind);
          if (updateTrial)
            console.log(JSON.stringify({ trial, result: "pass" }));
        } catch (error) {
          if (!updateTrial) throw error;
          console.error(error);
          console.log(JSON.stringify({ trial, result: "fail" }));
          process.exitCode = 1;
        }
      }
  // Last and with its own server: it takes long, and the timing of the checks
  // above must not depend on it.
  if (
    !syntheticOnly &&
    !chainOnly &&
    !noopOnly &&
    !compactOnly &&
    !pendingEditsOnly
  )
    await check("sync", true);
  if (
    !syntheticOnly &&
    !chainOnly &&
    !layoutOnly &&
    !noopOnly &&
    !compactOnly &&
    !pendingEditsOnly
  ) {
    await checkOperationGates(browser);
    await checkTabEdits(browser);
    await checkTabEditsScreen(browser);
  }
} finally {
  await browser.close();
}

async function verifyWorkerUpdate(
  context,
  page,
  origin,
  version,
  requestUpdate,
  serverEvents,
) {
  // An about:blank target can see the registration without holding a client.
  const observer = await context.newPage();
  const cdp = await context.newCDPSession(observer);
  const oldSession = await context.newCDPSession(page);
  const { targetInfo } = await oldSession.send("Target.getTargetInfo");
  await oldSession.detach();
  const registrations = new Map();
  const versions = new Map();
  const events = [];
  const note = (event, data = {}) =>
    events.push({ at: performance.now(), event, ...data });
  cdp.on(
    "ServiceWorker.workerRegistrationUpdated",
    ({ registrations: updates }) => {
      for (const item of updates) registrations.set(item.registrationId, item);
    },
  );
  cdp.on("ServiceWorker.workerVersionUpdated", ({ versions: updates }) => {
    for (const item of updates) {
      versions.set(item.versionId, item);
      note("workerVersion", item);
    }
  });
  let stage = "old controller";
  let old;
  let next;
  let deadline = performance.now() + 30000;
  async function waitFor(
    predicate,
    failure = "Service Worker update deadline exceeded",
  ) {
    while (performance.now() < deadline) {
      const value = predicate();
      if (value) return value;
      await delay(Math.min(20, Math.max(0, deadline - performance.now())));
    }
    throw new Error(failure);
  }
  function deadlineSteps(failure) {
    const limit = deadline;
    const signal = globalThis.AbortSignal.timeout(
      Math.max(0, Math.ceil(limit - performance.now())),
    );
    return async (step) => {
      if (signal.aborted || performance.now() >= limit)
        throw new Error(failure);
      const expired = Promise.withResolvers();
      const onAbort = () => expired.reject(new Error(failure));
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        const result = await Promise.race([expired.promise, step()]);
        if (performance.now() >= limit) throw new Error(failure);
        return result;
      } finally {
        signal.removeEventListener("abort", onAbort);
      }
    };
  }
  const scoped = (item) =>
    registrations.get(item.registrationId)?.scopeURL === origin + "/" &&
    item.scriptURL === origin + "/sw.js";
  try {
    await cdp.send("ServiceWorker.enable");
    old = await waitFor(() =>
      [...versions.values()].find(
        (item) =>
          scoped(item) &&
          item.status === "activated" &&
          item.controlledClients?.includes(targetInfo.targetId),
      ),
    );
    const priorVersions = new Set(versions.keys());
    stage = "update request / waiting";
    deadline = performance.now() + 30000;
    note("update requested");
    const updateStep = deadlineSteps("Service Worker update deadline exceeded");
    await updateStep(requestUpdate);
    if (updateTrial === "old") {
      await updateStep(() =>
        page.waitForFunction(
          async () => !!(await navigator.serviceWorker.ready).waiting,
        ),
      );
    } else {
      next = await waitFor(() =>
        [...versions.values()].find(
          (item) =>
            !priorVersions.has(item.versionId) &&
            old.registrationId === item.registrationId &&
            scoped(item) &&
            item.status === "installed",
        ),
      );
      assert.deepEqual(versions.get(old.versionId)?.controlledClients, [
        targetInfo.targetId,
      ]);
      note("waiting", { versionId: next.versionId });
    }
    stage = "close old client";
    note("close start");
    await updateStep(() => page.close());
    note("close complete");
    stage = "activate new worker";
    if (next) {
      await waitFor(
        () =>
          !versions.get(old.versionId)?.controlledClients?.length &&
          versions.get(next.versionId)?.status === "activated" &&
          events.some(
            (item) =>
              item.versionId === next.versionId &&
              item.runningStatus === "running",
          ),
      );
      note("activated", { versionId: next.versionId });
    }
    stage = "navigate with new worker";
    const opened = await context.newPage();
    const navSession = await context.newCDPSession(opened);
    await navSession.send("Page.enable");
    await navSession.send("Network.enable");
    if (updateTrial) {
      await opened.exposeBinding("__reportUpdateDocument", ({ frame }) => {
        if (frame === opened.mainFrame())
          note("document start", { url: frame.url() });
      });
      await opened.addInitScript(() => window.__reportUpdateDocument());
    }
    navSession.on(
      "Network.requestWillBeSent",
      ({ requestId, loaderId, type, request }) => {
        if (type === "Document")
          note("CDP request", { requestId, loaderId, url: request.url });
      },
    );
    navSession.on("Network.loadingFailed", ({ requestId, type, errorText }) => {
      if (type === "Document") note("CDP failure", { requestId, errorText });
    });
    navSession.on("Page.frameNavigated", ({ frame }) => {
      if (!frame.parentId)
        note("CDP commit", { loaderId: frame.loaderId, url: frame.url });
    });
    opened.on("request", (req) => {
      if (req.isNavigationRequest())
        note("playwright request", { url: req.url() });
    });
    opened.on("response", (response) => {
      if (response.request().isNavigationRequest())
        note("playwright response", { status: response.status() });
    });
    opened.on("requestfailed", (req) => {
      if (req.isNavigationRequest())
        note("playwright requestfailed", { error: req.failure() });
    });
    note("goto start");
    deadline = performance.now() + 30000;
    const response = await opened.goto(origin, { timeout: 30000 });
    note("goto resolved");
    if (!next) {
      await opened.waitForFunction(async () =>
        (await caches.keys()).some((key) =>
          key.startsWith("pfp-web-shell-updated-"),
        ),
      );
      return opened;
    }
    assert.equal(versions.get(old.versionId)?.status, "redundant");
    assert.deepEqual(
      [...versions.values()]
        .filter((item) => scoped(item) && item.status === "activated")
        .map((item) => item.versionId),
      [next.versionId],
    );
    assert.ok(response?.fromServiceWorker());
    stage = "prove new worker controls the new document";
    const proofFailure =
      "No matching Service Worker version controls the new document";
    const navigationStep = deadlineSteps(proofFailure);
    assert.ok(
      await navigationStep(() =>
        opened.evaluate(() => Boolean(navigator.serviceWorker.controller)),
      ),
    );
    const { targetInfo: openedTarget } = await navigationStep(() =>
      navSession.send("Target.getTargetInfo"),
    );
    // Take a fresh snapshot. The original observer may still have the client
    // list from activation, before the new document existed.
    const currentVersions = new Map();
    navSession.on(
      "ServiceWorker.workerVersionUpdated",
      ({ versions: updates }) => {
        for (const item of updates) currentVersions.set(item.versionId, item);
      },
    );
    await navigationStep(() => navSession.send("ServiceWorker.enable"));
    const controller = await waitFor(() => {
      const item = currentVersions.get(next.versionId);
      return (
        item?.registrationId === next.registrationId &&
        scoped(item) &&
        item.status === "activated" &&
        item.controlledClients?.includes(openedTarget.targetId) &&
        item
      );
    }, proofFailure);
    note("controller confirmed", {
      registrationId: controller.registrationId,
      versionId: controller.versionId,
      clientId: openedTarget.targetId,
    });
    assert.deepEqual(
      await navigationStep(() =>
        opened.evaluate(async () =>
          (await caches.keys()).filter((key) =>
            key.startsWith("pfp-web-shell-"),
          ),
        ),
      ),
      ["pfp-web-shell-" + version],
    );
    return opened;
  } catch (error) {
    note("error", { stage, message: String(error) });
    throw new Error(
      `SW update ${origin}, ${stage}, supplied=${version}, old=${old?.versionId}, new=${next?.versionId}, events=${JSON.stringify(events.slice(-24))}`,
      { cause: error },
    );
  } finally {
    if (updateTrial)
      console.log(JSON.stringify({ origin, version, events, serverEvents }));
    await observer.close();
  }
}

async function check(kind, layouts = false) {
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
  let diffApi;
  let projectionApi;
  let syncStateApi;
  if (kind === "sync") {
    const { syntheticHistory } =
      await import("../dist/test-only/migration.mjs");
    diffApi = await import("../dist/test-only/diff-api.mjs");
    projectionApi =
      await import("../dist/test-only/local-first-projection.mjs");
    syncStateApi = await import("../dist/test-only/sync-state.mjs");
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
  let updateManifestHeld = false;
  const updateServerEvents = [];
  const noteUpdateServer = (event, details) => {
    updateServerEvents.push({ at: performance.now(), event, ...details });
  };
  const requests = [];
  let delayedProbe;
  let navigationStatus = 200;
  let heldNavigation;
  let dropProbe = false;
  let heldState;
  let droppedState = false;
  let interruptedCashflow;
  const diffOps = new Map();
  const tombstones = new Map();
  const listTombstones = () =>
    Array.from(tombstones.entries()).map(([k, deletedAt]) => {
      const [collection, ...rest] = k.split(":");
      return { collection, rowId: rest.join(":"), deletedAt };
    });
  function serve(req, res) {
    if (disconnected) {
      req.socket.destroy();
      return;
    }
    const url = req.url === "/" ? "/index.html" : req.url;
    if (update && updateTrial) {
      if (
        updateHold &&
        !updateManifestHeld &&
        url === "/manifest.webmanifest" &&
        req.headers["sec-fetch-mode"] === "cors"
      ) {
        updateManifestHeld = true;
        noteUpdateServer("hold install response", { url });
        if (updateHold === "release") {
          const timer = setTimeout(() => {
            noteUpdateServer("release install response", { url });
            serve(req, res);
          }, 500);
          res.on("close", () => clearTimeout(timer));
        }
        return;
      }
      if (req.headers["sec-fetch-mode"] === "navigate" || url === "/sw.js") {
        noteUpdateServer("request reached server", {
          url,
          worker: req.headers["service-worker"],
        });
        res.on("finish", () =>
          noteUpdateServer("server response", {
            url,
            status: res.statusCode,
          }),
        );
      }
    }
    requests.push([req.method, url]);
    if (heldNavigation && url === "/index.html") {
      heldNavigation.resolve(res);
      heldNavigation = undefined;
      return;
    }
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
    if (kind === "sync" && url.startsWith("/api/")) {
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
        res.end(JSON.stringify(current ?? null));
        return;
      }
      if (url === "/api/diff-state" && req.method === "GET") {
        if (!current) {
          res.end("null");
          return;
        }
        const appState = syncStateApi.businessState(current.payload);
        res.end(
          JSON.stringify({
            revision: current.revision,
            state: projectionApi.appStateToLocalFirstDocument(appState),
            tombstones: listTombstones(),
            updatedAt: current.savedAt,
            ...(current.operation ? { operation: current.operation } : {}),
          }),
        );
        return;
      }
      if (url.startsWith("/api/ops/") && req.method === "GET") {
        const opId = url.slice("/api/ops/".length);
        if (!syncStateApi.validOperationId(opId)) {
          res
            .writeHead(400)
            .end(JSON.stringify({ error: "Invalid operationId" }));
          return;
        }
        const rev =
          diffOps.get(opId) ??
          (current?.operation?.id === opId ? current.revision : undefined);
        res.end(
          JSON.stringify(
            rev !== undefined
              ? { found: true, operationId: opId, newRevision: rev }
              : { found: false, operationId: opId },
          ),
        );
        return;
      }
      if (url === "/api/diff" && req.method === "POST") {
        if (
          req.headers.origin !== "http://" + req.headers.host ||
          req.headers["content-type"] !== "application/json"
        ) {
          res.writeHead(403).end("null");
          return;
        }
        let raw = "";
        req.setEncoding("utf8");
        req.on("data", (part) => {
          raw += part;
        });
        req.on("end", () => {
          if (Buffer.byteLength(raw, "utf8") > diffApi.DIFF_PAYLOAD_LIMIT) {
            res
              .writeHead(413)
              .end(JSON.stringify({ error: "Payload too large" }));
            return;
          }
          const parsed = diffApi.parseAndValidateDiffRequest(
            raw,
            req.headers["if-match"] ?? null,
          );
          if (!parsed.ok) {
            res.writeHead(parsed.error.status).end(
              JSON.stringify({
                error: parsed.error.error,
                operationId: parsed.operationId,
              }),
            );
            return;
          }
          const { operationId, baseRevision, diffs } = parsed.data;
          const existing =
            diffOps.get(operationId) ??
            (current?.operation?.id === operationId
              ? current.revision
              : undefined);
          if (existing !== undefined) {
            res.end(
              JSON.stringify({
                applied: true,
                idempotent: true,
                operationId,
                newRevision: existing,
              }),
            );
            return;
          }
          const base = current?.revision ?? 0;
          const existingTombstones = listTombstones();
          if (!current || baseRevision !== base) {
            res.writeHead(409).end(
              JSON.stringify({
                serverRevision: base,
                serverState: current
                  ? projectionApi.appStateToLocalFirstDocument(
                      syncStateApi.businessState(current.payload),
                    )
                  : null,
                tombstones: existingTombstones,
              }),
            );
            return;
          }
          const applied = diffApi.applyDomainDiffsToAppState(
            syncStateApi.businessState(current.payload),
            diffs,
            existingTombstones,
          );
          if (!applied.ok) {
            res
              .writeHead(applied.error.status)
              .end(JSON.stringify({ error: applied.error.error, operationId }));
            return;
          }
          if (
            Buffer.byteLength(applied.nextPayload, "utf8") > syncStateApi.limit
          ) {
            res.writeHead(413).end(
              JSON.stringify({
                error: "Resulting document exceeds size limit",
              }),
            );
            return;
          }
          const revision = base + 1;
          current = {
            savedAt: new Date().toISOString(),
            history: [base, ...current.history],
            payload: applied.nextPayload,
            revision,
            operation: { id: operationId, revision },
          };
          diffOps.set(operationId, revision);
          for (const tomb of applied.tombstonesToPersist) {
            const tKey = `${tomb.collection}:${tomb.rowId}`;
            const prev = tombstones.get(tKey);
            if (!prev || tomb.deletedAt > prev) {
              tombstones.set(tKey, tomb.deletedAt);
            }
          }
          res.end(
            JSON.stringify({
              applied: true,
              idempotent: false,
              operationId,
              newRevision: revision,
              serverState: applied.nextDocument,
            }),
          );
        });
        return;
      }
      if (
        (url === "/api/save" || url === "/api/import") &&
        req.method === "POST"
      ) {
        let payload = "";
        req.setEncoding("utf8");
        req.on("data", (part) => {
          payload += part;
        });
        req.on("end", () => {
          if (current && interruptedCashflow === "conflict") {
            // Another device commits first without this tab's operation.
            interruptedCashflow = undefined;
            current = { ...current, revision: current.revision + 1 };
          }
          const base = current?.revision ?? 0;
          if (
            req.headers["if-match"] !== '"' + base + '"' ||
            (url === "/api/import") !== (base === 0)
          ) {
            res.writeHead(409).end("null");
            return;
          }
          const revision = base + 1;
          const id = req.headers["x-pfp-operation-id"];
          current = {
            savedAt: new Date().toISOString(),
            history: current ? [base, ...current.history] : [],
            payload,
            revision,
            operation: id ? { id, revision } : undefined,
          };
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
  }
  const server = createServer(serve);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const context = await browser.newContext();
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    if (kind === "sync") {
      const initial = current;
      const { syntheticIncomeHistory } =
        await import("../dist/test-only/migration.mjs");
      const chain = async () => {
        const empty = JSON.parse(initial.payload);
        empty.monthEnds = [];
        const profileOnly = globalThis.structuredClone(empty);
        profileOnly.members[0].birthDate = "1990-07-01";
        const edited = globalThis.structuredClone(profileOnly);
        Object.assign(edited.budget, {
          mode: "simple",
          simpleMonthlyExpenseYen: 185_000,
          simpleMonthlyExpenseEdited: true,
        });
        for (const [scenario, state, monthlyYen, needsEligibility] of [
          ["empty ledger", empty, 237_789],
          ["birth date only", profileOnly, 239_845],
          [
            "history with saved payroll",
            syntheticIncomeHistory(),
            239_845,
            true,
          ],
        ]) {
          current = { ...initial, payload: JSON.stringify(state) };
          await checkInitialIncomeChain(
            browser,
            origin,
            () => current,
            openLocalSnapshot,
            scenario,
            monthlyYen,
            needsEligibility,
          );
        }
        current = { ...initial, payload: JSON.stringify(edited) };
        await checkMissingPayrollChain(
          browser,
          origin,
          () => current,
          openLocalSnapshot,
        );
        current = undefined;
        await checkUpstreamChain(browser, origin, () => current);
      };
      if (chainOnly) {
        await chain();
        return;
      }
      if (task209Only) {
        const state = syntheticIncomeHistory();
        if (process.env.TASK_214_SCREENSHOTS) {
          state.monthEnds = [];
          state.savingsActuals = [
            {
              memberId: "member-self",
              months: { "2026-10": 0, "2026-11": 620_000 },
              cleared: {},
            },
          ];
          state.cashflow = {
            contractVersion: 1,
            repaymentPlans: [
              {
                id: "synthetic-loan-plan",
                version: "synthetic-version",
                memberId: "member-self",
                name: "返済計画",
                cutoff: "2026-11-30",
                loans: [
                  {
                    id: "synthetic-loan",
                    name: "合成ローン",
                    principal: 830_000,
                    monthly: 16_000,
                    rateBasisPoints: 150,
                    day: 20,
                    firstDate: "2026-12-20",
                    confirmedInterest: 0,
                    accruedInterest: 0,
                    overrides: {},
                  },
                ],
                extras: [],
              },
            ],
          };
        }
        current = { ...initial, payload: JSON.stringify(state) };
        await checkTask209Themes(context, origin, () => current);
        const deficitState = JSON.parse(initial.payload);
        deficitState.monthEnds = [];
        deficitState.budgetIncomePolicies = [
          { targetId: "budget-income-self", mode: "legacy" },
          { targetId: "budget-income-partner", mode: "legacy" },
        ];
        deficitState.incomeTargets[0].manualYen = 0;
        deficitState.savingsActuals = [
          { memberId: "member-self", months: { "2026-11": 0 }, cleared: {} },
        ];
        const deficit = {
          ...initial,
          revision: 2,
          payload: JSON.stringify(deficitState),
        };
        current = deficit;
        const deficitContext = await browser.newContext();
        const page = await deficitContext.newPage();
        try {
          await page.clock.setFixedTime(new Date("2026-12-29T03:00:00Z"));
          for (const width of [1280, 390]) {
            await page.setViewportSize({ width, height: 844 });
            await page.goto(origin + "/#/payroll");
            await page.locator("#payroll-base").waitFor();
            if (width < 768)
              await page
                .getByRole("button", { name: "画面一覧を開く" })
                .click();
            await page
              .locator("nav[aria-label=画面一覧]")
              .getByRole("link", { name: "ホーム", exact: true })
              .click();
            await page.locator(".home-allocation").waitFor();
            const home = await page.locator("#details").innerText();
            assert.match(home, /-130,000円/, home);
            await page
              .locator(".home-allocation-bar.is-danger")
              .waitFor({ timeout: 4000 });
            assert.equal(
              await page.locator(".home-allocation-bar span").count(),
              0,
            );
            await page
              .locator(".home-highlight.is-danger")
              .first()
              .getByText("-130,000円")
              .waitFor();
            await page.goto(origin + "/#/savings");
            await page
              .locator(".plan-band > span.is-danger")
              .first()
              .getByText("0円", { exact: true })
              .waitFor();
            assert.equal(
              await page
                .locator(".month-grid .recorded.is-danger .actual-badge")
                .count(),
              1,
            );
            assert.equal(
              (await page.locator(".month-grid tr.is-danger").count()) > 1,
              true,
            );
          }
          assert.deepEqual(current, deficit);
          console.log(
            "TASK-214 zero income, deficit cards and warning rows PASS (2 widths)",
          );
        } finally {
          await deficitContext.close();
        }
        return;
      }
      if (layouts) {
        const write = (state) => {
          current = { ...initial, payload: JSON.stringify(state) };
        };
        if (!takeHomeLayoutOnly)
          await checkBudgetLayout(browser, origin, write, () => current);
        if (!budgetLayoutOnly)
          await checkTakeHomeLayout(
            browser,
            origin,
            write,
            () => current,
            task218Only,
          );
        return;
      }
      const reset = (next) => {
        current = next;
        diffOps.clear();
        tombstones.clear();
      };
      if (pendingCutsOnly) {
        await checkPendingEdits(
          browser,
          origin,
          () => current,
          (next) => {
            current = next;
          },
        );
        return;
      }
      async function runRepayment() {
        const { savingsHistory } =
          await import("../dist/test-only/migration.mjs");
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
        return repayment;
      }
      if (repaymentOnly) {
        await runRepayment();
        return;
      }
      if (delayedCashflowOnly) {
        await runRepayment();
        const state = JSON.parse(current.payload);
        current = {
          ...initial,
          payload: JSON.stringify(state),
        };
        await checkDelayedCashflowConflict(
          browser,
          origin,
          () => current,
          () => {
            interruptedCashflow = "conflict";
          },
        );
        return;
      }
      if (nisaCashflowOnly || nisaSimulatorOnly) {
        const repayment = await runRepayment();
        repayment.members.find(({ role }) => role === "self").birthDate =
          "1990-01-02";
        repayment.savingsScenarios[0].opening = {
          mode: "manual",
          date: previousJstMonthEnd(),
          yen: 1000,
        };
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
        if (nisaSimulatorOnly)
          await checkNisaSimulator(
            browser,
            origin,
            () => current,
            reset,
            requests,
          );
        return;
      }
      if (!noopOnly && !compactOnly && !pendingOnly && !outdatedOnly) {
        await checkSavingsMonthlyProjection(
          browser,
          origin,
          JSON.parse(initial.payload),
          (state) => reset({ ...initial, payload: JSON.stringify(state) }),
          () => current,
        );
        const blank = JSON.parse(initial.payload);
        blank.monthEnds = [];
        reset({ ...initial, payload: JSON.stringify(blank) });
        await checkSavingsActuals(browser, origin, () => current);
        reset(initial);
        if (actualOnly) return;
      }
      if (!noopOnly && !compactOnly) {
        await checkPayrollBonusProtection(
          browser,
          origin,
          () => current,
          reset,
          waitNavConfirmed,
        );
        current = initial;
      }
      if (!compactOnly)
        await checkPayrollNoop(
          browser,
          origin,
          () => current,
          reset,
          requests,
          waitNavConfirmed,
        );
      if (noopOnly) return;
      reset(initial);
      await checkPayrollCompact(
        browser,
        origin,
        () => current,
        reset,
        requests,
        waitNavConfirmed,
      );
      if (compactOnly) return;
      reset(initial);
      await checkOutdatedPending(
        browser,
        origin,
        () => current,
        (next) => {
          current = next;
        },
      );
      if (outdatedOnly) return;
      current = initial;
      diffOps.clear();
      tombstones.clear();
      await checkOutdatedPending(
        browser,
        origin,
        () => current,
        (next) => {
          current = next;
        },
        true,
      );
      current = initial;
      diffOps.clear();
      tombstones.clear();
      await checkPendingEdits(
        browser,
        origin,
        () => current,
        (next) => {
          current = next;
        },
      );
      await checkPendingBudgetRows(browser, origin, initial);
      if (pendingOnly) return;
      current = initial;
      diffOps.clear();
      tombstones.clear();
      await checkUpstreamConfirmation(browser, origin, () => current);
      current = initial;
      await checkUpstreamConfirmation(browser, origin, () => current, true);
      current = initial;
      await checkSupersededUpstreamConflict(browser, origin, () => current);
      current = initial;
      diffOps.clear();
      tombstones.clear();
      await checkPayrollDiffRecovery(
        browser,
        origin,
        () => current,
        (next) => {
          current = next;
        },
      );
      current = initial;
      diffOps.clear();
      tombstones.clear();
      const { savingsHistory } =
        await import("../dist/test-only/migration.mjs");
      current = { ...initial, payload: JSON.stringify(savingsHistory()) };
      await checkSavings(browser, origin, () => current);
      const repayment = await runRepayment();
      const repaymentState = JSON.parse(current.payload);
      current = {
        ...initial,
        payload: JSON.stringify(repaymentState),
      };
      await checkDelayedCashflowConflict(
        browser,
        origin,
        () => current,
        () => {
          interruptedCashflow = "conflict";
        },
      );
      repayment.members.find(({ role }) => role === "self").birthDate =
        "1990-01-02";
      repayment.savingsScenarios[0].opening = {
        mode: "manual",
        date: previousJstMonthEnd(),
        yen: 1000,
      };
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
      await checkNisaSimulator(browser, origin, () => current, reset, requests);
      await chain();
      current = initial;
      diffOps.clear();
      tombstones.clear();
      requests.length = 0;
    }
    let page = await context.newPage();
    const show = async (text) =>
      page
        .getByText(text, { exact: false })
        .first()
        .waitFor({ timeout: 10000 });
    const showVersion = async (revision, tab = page) =>
      waitNavVersion(tab, revision, 10000);
    const showConfirmed = async (tab = page) => waitNavConfirmed(tab, 10000);
    const click = async (name) =>
      ["この端末で有効化", "無効化して副本を消去"].includes(name)
        ? page.getByTitle(name, { exact: true }).click()
        : ["ホーム", "端末設定"].includes(name)
          ? page
              .locator("nav")
              .getByRole("link", { name, exact: true })
              .click({ timeout: 10000 })
          : page.getByText(name, { exact: true }).click({ timeout: 10000 });
    const sharedBudget = async (tab) => {
      await tab.getByRole("link", { name: "家計簿", exact: true }).click();
      return tab.locator('input[name="global-share"]').first();
    };
    const offline = async (value) => {
      disconnected = value;
      await context.setOffline(value);
      await page.waitForFunction((v) => navigator.onLine !== v, value);
    };
    const copy = () =>
      page.evaluate(() => localStorage.getItem("pfp:synthetic:confirmed:v1"));
    await page.goto(origin + "/#/device");
    await show("現在：オフ");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.reload();
    await show("現在：オフ");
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
        await show("現在：オン");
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
        await show("現在：オフ");
      }
      // A navigation refused after another tab has replaced the session must
      // not erase the new session through the worker's message, its stored
      // denial or the refused shell.
      for (const [code, requestedAfterRevocation] of [
        [401, false],
        [403, false],
        [302, false],
        [403, true],
      ]) {
        const tab = await context.newPage();
        try {
          await click("この端末で有効化");
          await show("現在：オン");
          await tab.goto(origin + "/#/device");
          await tab.getByText("現在：オン").waitFor();
          const session = () =>
            tab.evaluate(async () => {
              const db = await new Promise((resolve, reject) => {
                const open =
                  window.globalThis.indexedDB.open("pfp-local-first-v1");
                open.onsuccess = () => resolve(open.result);
                open.onerror = () => reject(open.error);
              });
              try {
                const stores = {};
                for (const name of db.objectStoreNames)
                  stores[name] = await new Promise((resolve, reject) => {
                    const all = db.transaction(name).objectStore(name).getAll();
                    all.onsuccess = () => resolve(all.result);
                    all.onerror = () => reject(all.error);
                  });
                // Any tab's authenticated read refreshes the copy's syncedAt.
                const storage = { ...localStorage };
                const copyKey = "pfp:private:confirmed:v1";
                const { syncedAt, ...copy } = JSON.parse(
                  storage[copyKey] ?? "{}",
                );
                storage[copyKey] = JSON.stringify(copy);
                return {
                  storage,
                  copied: !!syncedAt,
                  stores: JSON.stringify(stores),
                };
              } finally {
                db.close();
              }
            });
          const old = await session();
          const arrived = Promise.withResolvers();
          const navigate = async () => {
            heldNavigation = arrived;
            const done = page.reload().catch((e) => e);
            const held = await Promise.race([
              arrived.promise,
              delay(10000, null, { ref: false }),
            ]);
            assert.ok(held, "保留対象のナビゲーションが未到達");
            return { done, held };
          };
          let navigation;
          if (!requestedAfterRevocation) navigation = await navigate();
          // Fail the first read of the new generation to request in between.
          const read = Promise.withResolvers();
          if (requestedAfterRevocation) heldState = read;
          await tab.getByTitle("無効化して副本を消去", { exact: true }).click();
          if (requestedAfterRevocation) {
            (await read.promise).writeHead(503).end("null");
            const retry = tab.getByRole("button", { name: "再読込" });
            await retry.waitFor();
            navigation = await navigate();
            await retry.click();
          }
          await tab.getByText("現在：オフ").waitFor();
          await tab.getByTitle("この端末で有効化", { exact: true }).click();
          await tab.getByText("現在：オン").waitFor();
          const renewed = await session();
          const token = "pfp:local-first:session-token:v1";
          assert.ok(renewed.storage[token]);
          assert.notEqual(renewed.storage[token], old.storage[token]);
          assert.ok(renewed.stores.includes(renewed.storage[token]));
          if (code === 302)
            navigation.held.setHeader("Location", "/index.html?login");
          navigation.held.writeHead(code).end("denied");
          await navigation.done;
          await delay(500);
          // The refused tab and a later launch both judge the denial.
          for (const step of ["通知後", "再起動後"]) {
            assert.deepEqual(
              await session(),
              renewed,
              `${step}: ${code} の旧ナビゲーション拒否で新セッションを変更しないこと`,
            );
            assert.equal(
              await tab.getByText("無効化して副本を消去").count(),
              1,
              step,
            );
            if (step === "通知後") {
              await page.goto(origin + "/#/device");
              await show("現在：オン");
              await delay(300);
            }
          }
          await click("無効化して副本を消去");
          await show("現在：オフ");
        } finally {
          await tab.close();
        }
      }
      console.log("sync: late navigation denial keeps the newer session OK");
      // A denial that the worker could not record always erases: the empty
      // marker at the next launch, the message in the open tab, even when
      // the tab cannot read the cache either.
      for (const report of ["marker", "message", "unreadable"]) {
        await click("この端末で有効化");
        await show("現在：オン");
        assert.ok(await savedCopy());
        if (report === "marker") {
          await page.evaluate(() => caches.open("pfp-private-revoked-v1"));
          await page.reload();
        } else
          await page.evaluate((unreadable) => {
            if (unreadable)
              for (const name of ["has", "open"])
                Object.defineProperty(caches, name, {
                  value: () => Promise.reject(Error("synthetic")),
                });
            navigator.serviceWorker.dispatchEvent(
              new window.MessageEvent("message", {
                data: "pfp-private-revoked-unrecorded",
              }),
            );
          }, report === "unreadable");
        await show("認証を確認できない");
        assert.equal(await savedCopy(), null, report);
        await page.reload();
        await show("現在：オフ");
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
      await show("現在：オン");
      await click("ホーム");
      await showVersion(1);
      for (const label of ["家計簿", "給与計算"]) {
        await page.getByRole("link", { name: label, exact: true }).click();
        await page
          .getByRole("heading", { level: 1, name: label, exact: true })
          .waitFor();
        await page.locator(".sync-editor input").first().waitFor();
        assert.equal(await page.locator("h1").first().textContent(), label);
      }
      await click("ホーム");
      await showVersion(1);
      const other = await browser.newPage();
      try {
        await other.goto(origin + "/#/");
        await other
          .getByRole("heading", { level: 1, name: "給与計算", exact: true })
          .waitFor();
        assert.deepEqual(
          await other.locator("nav a .nav-label").allTextContents(),
          [
            "給与計算",
            "手取り計算",
            "家計簿",
            "NISA計画",
            "返済計画",
            "貯金表",
            "ホーム",
            "端末設定",
          ],
        );
        await other.getByRole("link", { name: "ホーム", exact: true }).click();
        await showVersion(1, other);
        const firstBudget = await sharedBudget(page);
        const otherBudget = await sharedBudget(other);
        await firstBudget.fill("40");
        await firstBudget.press("Tab");
        await showVersion(2);
        await otherBudget.fill("60");
        await otherBudget.press("Tab");
        await other
          .locator("#status")
          .filter({ hasText: "別端末と競合しています" })
          .waitFor();
        await other.reload();
        const retriedBudget = other
          .locator('input[name="global-share"]')
          .first();
        assert.equal(JSON.parse(current.payload).budget.burdenRatioBps, 4000);
        await other.getByRole("button", { name: "別端末の値を採用" }).click();
        await showVersion(2, other);
        await other.waitForFunction(
          () =>
            document.querySelector('input[name="global-share"]')?.value ===
            "40",
        );
        assert.equal(await retriedBudget.inputValue(), "40");
        await retriedBudget.fill("60");
        await retriedBudget.press("Tab");
        await showVersion(3, other);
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
      await click("ホーム");
      await show("履歴・復元");
      let confirmed = await savedCopy();
      assert.equal(JSON.parse(confirmed).current.revision, 3);
      // Navigation failure alone does not authorize reading the local copy.
      await page.addInitScript(() => {
        window.exposedSnapshot = false;
        new MutationObserver((records) => {
          for (const record of records)
            for (const node of record.addedNodes)
              if (/最終同期|履歴・復元/.test(node.textContent ?? ""))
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
          await show("現在：オン");
          await click("ホーム");
          await show("履歴・復元");
          confirmed = await savedCopy();
          assert.equal(JSON.parse(confirmed).current.revision, 3);
        }
      }
      const writes = requests.filter(([method]) => method === "POST").length;
      await offline(true);
      await page.reload();
      await show("閲覧のみ");
      await show("履歴・復元");
      const expectedOfflineMeta = await page.evaluate((syncedAt) => {
        return (
          new Date(syncedAt).toLocaleString("ja-JP", {
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }) + " ・ v3"
        );
      }, JSON.parse(confirmed).syncedAt);
      assert.equal(
        await page.locator("#nav-sync-status .nav-sync-meta").textContent(),
        expectedOfflineMeta,
      );
      assert.equal(
        await page.locator("#nav-sync-status .nav-sync-meta").isVisible(),
        true,
      );
      assert.equal(await page.locator("input, textarea, select").count(), 0);
      assert.deepEqual(
        await page.locator("button:not(.app-signout-btn)").allTextContents(),
        ["☰", "閉じる"],
      );
      assert.equal(
        await page
          .locator("button.app-signout-btn")
          .evaluate((el) => el.hidden),
        true,
      );
      await click("履歴・復元");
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
      await showConfirmed();
      assert.ok(reads() > before, "静的応答後に認証APIを未照合");
      await page.evaluate(() => {
        for (const event of ["offline", "hashchange", "pageshow"])
          window.dispatchEvent(new Event(event));
      });
      await delay(1800);
      await showConfirmed();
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
      await show("現在：オン");
      await click("ホーム");
      await show("履歴・復元");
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
      await show("履歴・復元");
      await click("端末設定");
      await click("この端末で有効化");
      await show("現在：オン");
      await click("ホーム");
      await show("履歴・復元");
      const peer = await context.newPage();
      try {
        await peer.goto(origin + "/#/");
        await peer.getByRole("link", { name: "ホーム", exact: true }).click();
        await peer.getByText("履歴・復元", { exact: true }).waitFor();
        await offline(true);
        await show("閲覧のみ");
        await peer.locator("#status").filter({ hasText: "閲覧のみ" }).waitFor();
        await stuckOffline();
        await stuckOffline(peer);
        before = reads();
        disconnected = false;
        await context.setOffline(false);
        await showConfirmed();
        await showConfirmed(peer);
        assert.ok(reads() >= before + 2);
        const settled = reads();
        const edit = await sharedBudget(page);
        await edit.fill("45");
        await peer.reload();
        await showConfirmed(peer);
        await delay(1800);
        assert.ok(reads() >= settled + 1);
        assert.equal(await edit.inputValue(), "45");
        await edit.press("Tab");
        await showVersion(4);
        assert.equal(await edit.inputValue(), "45");
        assert.equal(
          requests.filter(([method]) => method === "POST").length,
          writes + 1,
        );
        await page.reload();
        await showVersion(4);
        assert.equal(JSON.parse(await savedCopy()).current.revision, 4);
      } finally {
        await peer.close();
      }
      const saved = async () =>
        JSON.parse(JSON.parse(await savedCopy()).current.payload);
      await page.getByRole("link", { name: "貯金表" }).click();
      for (const [index, value] of ["0", "10000", ""].entries()) {
        const month = "2025-02";
        await openActualMonth(page, month);
        const input = page.getByLabel(month + " 月末残高（円）").first();
        await input.fill(value);
        if (!value) page.once("dialog", (dialog) => dialog.accept());
        await input.press("Tab");
        await showVersion(index + 5);
        await page.getByLabel("実績の対象月").waitFor({ state: "attached" });
        assert.equal(
          (await saved()).savingsActuals[0].months[month],
          value ? Number(value) : undefined,
        );
      }
      await page.getByRole("link", { name: "家計簿" }).click();
      const stale = await browser.newPage();
      try {
        await stale.goto(origin + "/#/budget");
        const staleShare = stale.locator('input[name="global-share"]').first();
        const currentShare = page.locator('input[name="global-share"]').first();
        await staleShare.fill("37");
        await currentShare.fill("43");
        await currentShare.press("Tab");
        await showVersion(8);
        await staleShare.press("Tab");
        await stale
          .locator("#status")
          .filter({ hasText: "別端末と競合しています" })
          .waitFor();
        await stale.reload();
        await stale.getByRole("button", { name: "別端末の値を採用" }).click();
        await showVersion(8, stale);
        await stale.waitForFunction(
          () =>
            document.querySelector('input[name="global-share"]')?.value ===
            "43",
        );
        assert.equal(
          await stale
            .locator('input[name="global-share"]')
            .first()
            .inputValue(),
          "43",
        );
      } finally {
        await stale.close();
      }
      assert.equal(
        await page.locator('input[name="global-share"]').first().inputValue(),
        "43",
      );
      await page.getByRole("link", { name: "給与計算" }).click();
      const diffSaved = page.waitForResponse(
        (response) =>
          response.url() === origin + "/api/diff" &&
          response.request().method() === "POST" &&
          response.ok(),
      );
      await page
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .fill("340000");
      const diffPayload = await (await diffSaved).json();
      assert.equal(diffPayload.newRevision, 9);
      const homeLoaded = page.waitForResponse(
        async (res) =>
          res.url() === origin + "/api/state" &&
          res.request().method() === "GET" &&
          res.ok() &&
          (await res.json())?.revision === 9,
      );
      await click("ホーム");
      await homeLoaded;
      await show("履歴・復元");
      await showVersion(9);
      assert.ok(
        (await saved()).payrollPlans.some((p) => p.baseMonthlyYen === 340000),
      );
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
      await page.evaluate(() => {
        Object.defineProperty(navigator, "onLine", {
          configurable: true,
          get: () => false,
        });
        window.dispatchEvent(new Event("offline"));
      });
      await show("閲覧のみ");
      await page
        .locator("#details")
        .getByText("履歴・復元", { exact: true })
        .waitFor();
      // Verify sensitive sync meta & nav summary values ARE visible BEFORE 403 revocation.
      const beforeRevokeCopy = JSON.parse(await savedCopy());
      const expectedBeforeMeta = await page.evaluate(
        ([syncedAt, rev]) =>
          new Date(syncedAt).toLocaleString("ja-JP", {
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          }) +
          " ・ v" +
          String(rev),
        [beforeRevokeCopy.syncedAt, beforeRevokeCopy.current.revision],
      );
      assert.equal(
        (
          await page.locator("#nav-sync-status .nav-sync-meta").textContent()
        )?.trim(),
        expectedBeforeMeta,
        "403直前に同期メタ情報が期待日時・版で表示されていること",
      );
      assert.equal(
        await page.locator("#nav-sync-status .nav-sync-meta").isVisible(),
        true,
      );
      const yenNavValue = page
        .locator(".nav-value")
        .filter({ hasText: /(?:総支給|手取り|余り|積立|元本|基準) [0-9,]+円$/ })
        .first();
      await yenNavValue.waitFor();
      assert.equal(
        await yenNavValue.isVisible(),
        true,
        "403直前にナビゲーションの金額サマリーが実表示されていること",
      );
      const yenNavId = await yenNavValue.getAttribute("id");
      assert.ok(yenNavId, "金額サマリー要素にIDがあること");
      const yenParentDescribedBy = await yenNavValue.evaluate((el) =>
        el.parentElement?.getAttribute("aria-describedby"),
      );
      assert.equal(
        yenParentDescribedBy,
        yenNavId,
        "403直前にaria-describedbyが金額サマリー要素IDと一致していること",
      );
      const assertNavSensitiveCleared = async (when) => {
        assert.equal(
          (await page.locator(".nav-sync-meta").textContent())?.trim() ?? "",
          "",
          `${when}: 同期メタ情報が消去されていること`,
        );
        const navValues = await page.evaluate(() =>
          Array.from(document.querySelectorAll(".nav-value"), (el) => ({
            text: (el.textContent ?? "").trim(),
            hidden: el.hidden,
            describedBy: el.parentElement?.getAttribute("aria-describedby"),
          })),
        );
        assert.ok(
          navValues.length > 0,
          `${when}: .nav-value 要素が存在すること`,
        );
        for (const item of navValues) {
          assert.equal(
            item.text,
            "",
            `${when}: .nav-value の金額テキストが消去されていること`,
          );
          assert.equal(
            item.hidden,
            true,
            `${when}: .nav-value が非表示であること`,
          );
          assert.equal(
            item.describedBy,
            null,
            `${when}: aria-describedby が解除されていること`,
          );
        }
      };
      pending.writeHead(403).end("null");
      await show("認証を確認できない");
      assert.equal(
        await page.locator("#details").getByText("履歴・復元").count(),
        0,
      );
      await assertNavSensitiveCleared("認証拒否直後");
      assert.equal(await savedCopy(), null);
      await page.evaluate(() => {
        for (const event of ["offline", "hashchange", "pageshow"])
          window.dispatchEvent(new Event(event));
      });
      await delay(1800);
      assert.equal(
        await page.locator("#details").getByText("履歴・復元").count(),
        0,
      );
      await assertNavSensitiveCleared("認証拒否1800ms後");
      await page.evaluate(() => {
        const ch = new window.BroadcastChannel("pfp-local-first-sync");
        ch.postMessage({
          type: "state-updated",
          senderTabId: "revoked-peer-test",
          at: new Date().toISOString(),
        });
        ch.close();
      });
      await delay(300);
      await assertNavSensitiveCleared("他タブ通知後");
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
    await show("現在：オン");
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
    await show("自動同期");
    assert.ok(requests.every(([method]) => method === "GET"));
    const version = files
      .get("/sw.js")
      .toString()
      .match(/const version = '([^']+)'/)[1];
    page = await verifyWorkerUpdate(
      context,
      page,
      origin,
      "updated-" + version,
      () => {
        update = true;
        return page.evaluate(async () => {
          await (await navigator.serviceWorker.ready).update();
        });
      },
      updateServerEvents,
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

async function checkUpstreamConfirmation(
  browser,
  origin,
  readState,
  lost = false,
) {
  const page = await browser.newPage();
  const peer = await browser.newPage();
  const shareInput = page.locator('input[name="global-share"]').first();
  const saveUrl = origin + "/api/diff";
  const saves = [];
  let nextPost;
  page.on("request", (request) => {
    if (request.url() === saveUrl) saves.push(request);
  });
  try {
    const initial = readState();
    assert.equal(JSON.parse(initial.payload).cashflow, undefined);
    await page.route(saveUrl, (route) => {
      if (nextPost) {
        const held = nextPost;
        nextPost = undefined;
        held.resolve(route);
        return;
      }
      return route.continue();
    });
    await page.goto(origin + "/#/budget");
    await shareInput.fill("44");
    const queued = (nextPost = Promise.withResolvers());
    await shareInput.press("Tab");
    const post = await queued.promise;
    const request = post.request();
    const body = request.postDataJSON();
    const id = body.operationId;
    assert.ok(id);
    assert.equal(body.baseRevision, initial.revision);
    assert.equal(request.headers()["if-match"], '"' + initial.revision + '"');
    assert.ok(body.diffs.some((diff) => diff.domain === "budget"));
    assert.equal(readState().revision, initial.revision);
    const committed = await post.fetch({ maxRetries: 0 });
    assert.equal(committed.status(), 200);
    if (lost) {
      await post.abort("failed");
    } else await post.fulfill({ response: committed });
    await waitNavVersion(page, initial.revision + 1);
    await waitNavConfirmed(page);
    assert.equal(readState().operation.id, id);
    assert.equal(JSON.parse(readState().payload).cashflow, undefined);
    assert.equal(await shareInput.inputValue(), "44");
    assert.equal(saves.length, 1);
    await shareInput.fill("45");
    await shareInput.press("Tab");
    await waitNavVersion(page, initial.revision + 2);
    await waitNavConfirmed(page);
    assert.equal(saves.length, 2);
    assert.notEqual(readState().operation.id, id);
    assert.equal(saves[1].postDataJSON().baseRevision, initial.revision + 1);
    assert.equal(
      saves[1].headers()["if-match"],
      '"' + (initial.revision + 1) + '"',
    );
    assert.equal(readState().revision, initial.revision + 2);
    assert.equal(await shareInput.inputValue(), "45");
    if (!lost) {
      const delayedConflict = (nextPost = Promise.withResolvers());
      await shareInput.fill("46");
      await shareInput.press("Tab");
      const stale = await delayedConflict.promise;
      assert.equal(
        stale.request().postDataJSON().baseRevision,
        initial.revision + 2,
      );
      await peer.goto(origin + "/#/budget");
      const peerInput = peer.locator('input[name="global-share"]').first();
      await peerInput.fill("47");
      await peerInput.press("Tab");
      await waitNavVersion(peer, initial.revision + 3);
      await waitNavConfirmed(peer);
      const rejected = await stale.fetch({ maxRetries: 0 });
      assert.equal(rejected.status(), 409);
      await stale.fulfill({ response: rejected });
      await page
        .locator("#status")
        .filter({ hasText: "別端末と競合" })
        .waitFor();
      const pending = (await openLocalSnapshot(page)).main.meta;
      assert.equal(pending.serverRevision, initial.revision + 3);
      assert.equal(pending.pendingConflicts.length, 1);
      await page.reload();
      await page.locator(".sync-conflict-box").waitFor();
      assert.equal(saves.length, 3);
      assert.equal(readState().revision, initial.revision + 3);
      const conflictText = await page
        .locator(".sync-conflict-box")
        .textContent();
      assert.ok(conflictText.includes("46") && conflictText.includes("47"));
      await page
        .getByRole("button", { name: "この端末の値を採用", exact: true })
        .click();
      await waitNavVersion(page, initial.revision + 4);
      await waitNavConfirmed(page);
      assert.equal(saves.length, 4);
      assert.equal(readState().revision, initial.revision + 4);
      assert.equal(await shareInput.inputValue(), "46");
    }
    console.log(
      lost
        ? "upstream: lost first budget response reconciled"
        : "upstream: confirmed diffs and peer revision conflict resolved",
    );
  } finally {
    await Promise.all([page.close(), peer.close()]);
  }
}

async function checkSupersededUpstreamConflict(browser, origin, readState) {
  const page = await browser.newPage();
  const peer = await browser.newPage();
  page.setDefaultTimeout(8000);
  peer.setDefaultTimeout(8000);
  const saveUrl = origin + "/api/diff";
  const shareInput = (tab) => tab.locator('input[name="global-share"]').first();
  const save = (tab) => shareInput(tab).press("Tab");
  const saves = [];
  page.on("request", (request) => {
    if (request.url() === saveUrl) saves.push(request);
  });
  try {
    const initial = readState();
    await Promise.all([
      page.goto(origin + "/#/budget"),
      peer.goto(origin + "/#/budget"),
    ]);
    const queued = Promise.withResolvers();
    await page.route(saveUrl, (route) => queued.resolve(route), { times: 1 });
    await shareInput(page).fill("41");
    await save(page);
    const stale = await queued.promise;
    assert.equal(stale.request().postDataJSON().baseRevision, initial.revision);
    const advance = async (value, revision) => {
      await shareInput(peer).fill(value);
      await save(peer);
      await waitNavVersion(peer, revision);
    };
    await advance("42", initial.revision + 1);
    const rejected = await stale.fetch({ maxRetries: 0 });
    assert.equal(rejected.status(), 409);
    await advance("43", initial.revision + 2);
    const newest = readState();
    await stale.fulfill({ response: rejected });
    await page.locator("#status").filter({ hasText: "別端末と競合" }).waitFor();
    await page.reload();
    await page.locator(".sync-conflict-box").waitFor();
    const conflictText = await page.locator(".sync-conflict-box").textContent();
    assert.ok(conflictText.includes("41") && conflictText.includes("43"));
    assert.equal(saves.length, 1);
    assert.strictEqual(readState(), newest);
    await page.reload();
    await page.locator(".sync-conflict-box").waitFor();
    await page
      .getByRole("button", { name: "別端末の値を採用", exact: true })
      .click();
    await waitNavConfirmed(page);
    assert.equal(await shareInput(page).inputValue(), "43");
    assert.equal(saves.length, 1);
    assert.strictEqual(readState(), newest);
    await shareInput(page).fill("47");
    await save(page);
    await waitNavConfirmed(page);
    assert.equal(saves.length, 2);
    assert.equal(saves[1].postDataJSON().baseRevision, newest.revision);
    assert.equal(saves[1].headers()["if-match"], '"' + newest.revision + '"');
    assert.equal(readState().revision, newest.revision + 1);
    assert.equal(await shareInput(page).inputValue(), "47");
    console.log(
      "upstream: genuine 409, newer peer saves and remote conflict resolution without replay OK",
    );
  } finally {
    await Promise.all([page.close(), peer.close()]);
  }
}

function payrollRecoverySeed(readState) {
  // Seed a valid payroll plan on canonical app_state (rev 1).
  const seeded = JSON.parse(readState().payload);
  seeded.members.find((member) => member.id === "member-self").birthDate =
    "1990-05-10";
  seeded.payrollPlans = [
    {
      id: recoveryPayrollPlanId,
      memberId: "member-self",
      targetYear: 2026,
      active: true,
      baseMonthlyYen: 310000,
      taxableAllowanceMonthlyYen: 15000,
      averageMonthlyOvertimeMinutes: 0,
      scheduledMonthlyMinutes: 9600,
      overtimeRateBasisPoints: 12500,
      monthlyNonTaxableCommutingYen: 5000,
      commutingFuelEstimate: {
        averageWorkdaysPerMonthTenths: null,
        roundTripDistanceKmTenths: null,
        fuelEfficiencyKmPerLiterTenths: null,
        gasolinePriceYenPerLiter: null,
      },
      commutingAllowanceMode: "legacy-monthly",
      nonTaxableCommutingAllowanceYenPerWorkday: 800,
      bonuses: [],
    },
  ];
  return { ...readState(), payload: JSON.stringify(seeded) };
}

async function openLocalSnapshot(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = window.indexedDB.open("pfp-local-first-v1");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(["state", "pendingEdits"], "readonly");
          const main = tx.objectStore("state");
          const meta = main.get("syncMeta");
          const local = main.get("localState");
          const base = main.get("committedBase");
          const pending = tx.objectStore("pendingEdits").getAll();
          tx.onabort = () => reject(tx.error);
          tx.oncomplete = () => {
            db.close();
            resolve({
              main: {
                local: local.result,
                base: base.result,
                meta: meta.result,
              },
              pending: pending.result,
            });
          };
        };
      }),
  );
}

async function putParallelSeries(page, duplicate) {
  await page.evaluate(
    ({ duplicate, id }) =>
      new Promise((resolve, reject) => {
        const request = window.indexedDB.open("pfp-local-first-v1");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("pendingEdits", "readwrite");
          const store = tx.objectStore("pendingEdits");
          if (duplicate) {
            const existing = store.getAll();
            existing.onsuccess = () => {
              const original = existing.result[0];
              const edits = original.edits.map((edit) => ({
                ...edit,
                id: window.crypto.randomUUID(),
              }));
              store.put({ ...original, id, edits });
            };
          } else {
            store.delete(id);
          }
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
    { duplicate, id: "test-only-parallel-series" },
  );
}

function interruptPendingCommit(options) {
  const injectedEdit = typeof options === "number" ? options : undefined;
  if (window.location.protocol !== "http:") return;
  const cut = injectedEdit
    ? "edit-arrived"
    : sessionStorage.getItem("task171-cut");
  const proof =
    cut && options?.trackDocuments
      ? JSON.parse(sessionStorage.getItem("task171-proof"))
      : null;
  if (options?.trackDocuments) {
    const documentId = proof?.documentId ?? window.crypto.randomUUID();
    window.__pendingDocumentId = documentId;
    const originalFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = new window.URL(
        input instanceof window.Request ? input.url : input,
        window.location.href,
      );
      if (
        url.origin === window.location.origin &&
        (url.pathname === "/api/state" ||
          url.pathname === "/api/diff" ||
          url.pathname.startsWith("/api/ops/"))
      ) {
        const request = new window.Request(input, init);
        request.headers.set("x-test-pending-document", documentId);
        return originalFetch.call(this, request);
      }
      return originalFetch.call(this, input, init);
    };
    if (options.recordDeletes) {
      const original = window.IDBObjectStore.prototype.delete;
      window.IDBObjectStore.prototype.delete = function (id) {
        if (this.name === "pendingEdits") {
          this.transaction.addEventListener("complete", () => {
            window.__pendingDeleteCommitted = { documentId, seriesId: id };
            void window.__reportPendingCommit(window.__pendingDeleteCommitted);
          });
        }
        return original.call(this, id);
      };
    }
  }
  if (!cut) return;
  sessionStorage.removeItem("task171-cut");
  sessionStorage.removeItem("task171-proof");
  const prototype = window.IDBObjectStore.prototype;
  const originalDelete = prototype.delete;
  if (proof)
    window.__pendingCut = {
      ...proof,
      phase: "armed",
      armedAt: window.performance.now(),
    };
  prototype.delete = function (id) {
    if (this.name !== "pendingEdits" || (proof && id !== proof.seriesId))
      return originalDelete.call(this, id);
    if (cut === "committed") {
      const tx = this.transaction;
      const complete = tx.oncomplete;
      tx.oncomplete = () => {
        if (proof) {
          window.__pendingCut.phase = "completion-suppressed";
          window.__pendingCut.interruptedAt = window.performance.now();
        }
        window.__pendingInterrupted = true;
      };
      tx.onabort = complete;
      return originalDelete.call(this, id);
    }
    const request =
      cut === "main-written" ? this.get(id) : originalDelete.call(this, id);
    const tx = this.transaction;
    tx.addEventListener("abort", () => {
      if (proof) {
        window.__pendingCut.phase = "aborted";
        window.__pendingCut.interruptedAt = window.performance.now();
      }
      window.__pendingInterrupted = true;
    });
    request.onsuccess = () => {
      if (!injectedEdit) {
        tx.abort();
        return;
      }
      prototype.delete = originalDelete;
      const field = document.querySelector("#payroll-allowance");
      field.value = String(injectedEdit);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    return request;
  };
}

async function checkOutdatedPending(
  browser,
  origin,
  readState,
  setState,
  conflicting = false,
) {
  setState(payrollRecoverySeed(readState));
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    let page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(origin + "/#/payroll");
    await waitNavConfirmed(page);
    const older = (await openLocalSnapshot(page)).main;
    await page.locator("#payroll-base").fill("320000");
    await page.locator("#payroll-base").blur();
    const ownRevision = older.meta.serverRevision + 1;
    await waitNavVersion(page, ownRevision);
    await waitNavConfirmed(page);
    const peerId = globalThis.crypto.randomUUID();
    const held = { blocked: true };
    const peerUrl = origin + "/api/ops/" + peerId;
    await context.route(peerUrl, (route) =>
      held.blocked
        ? route.fulfill({ status: 503, json: null })
        : route.continue(),
    );
    const lookup = page.waitForResponse(peerUrl);
    await page.evaluate(
      ({ older, peerId, id, conflicting }) =>
        new Promise((resolve, reject) => {
          const request = window.indexedDB.open("pfp-local-first-v1");
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction("state", "readwrite");
            const store = tx.objectStore("state");
            const plan = older.local.actuals.payroll[id];
            plan.taxableAllowanceMonthlyYen = 25000;
            if (conflicting) plan.baseMonthlyYen = 340000;
            older.meta.inFlight = {
              operationId: peerId,
              baseRevision: older.meta.serverRevision,
              diffs: [
                {
                  domain: "payroll",
                  layer: "actuals",
                  path: "actuals.payroll." + id,
                  op: "set",
                  value: plan,
                },
              ],
              status: "ambiguous",
              createdAt: new Date().toISOString(),
            };
            store.put(older.local, "localState");
            store.put(older.base, "committedBase");
            store.put(older.meta, "syncMeta");
            tx.onabort = () => reject(tx.error);
            tx.oncomplete = () => {
              db.close();
              const channel = new window.BroadcastChannel(
                "pfp-local-first-sync",
              );
              channel.postMessage({
                type: "state-updated",
                senderTabId: "synthetic-peer",
              });
              channel.close();
              resolve();
            };
          };
        }),
      { older, peerId, id: recoveryPayrollPlanId, conflicting },
    );
    await lookup;
    const frozen = (await openLocalSnapshot(page)).main;
    await page.locator("#payroll-base").fill("330000");
    await page.locator("#payroll-base").blur();
    await page
      .locator(".nav-sync-state")
      .filter({ hasText: "端末に保持" })
      .waitFor();
    const pending = await openLocalSnapshot(page);
    assert.deepEqual(pending.main, frozen);
    assert.equal(
      pending.pending[0].edits[0].baseDisplayValue.baseMonthlyYen,
      320000,
    );
    assert.equal(pending.pending[0].edits[0].newValue.baseMonthlyYen, 330000);

    if (conflicting) {
      await page.locator("#payroll-base").fill("350000");
      await page.locator("#payroll-base").blur();
      await page
        .locator(".nav-sync-state")
        .filter({ hasText: "端末に保持" })
        .waitFor();
    }
    await page.close();
    page = await context.newPage();
    await page.goto(origin + "/#/payroll");
    await page.locator("#payroll-base").waitFor();
    const expected = conflicting ? 350000 : 330000;
    assert.equal(
      await page.locator("#payroll-base").inputValue(),
      String(expected),
    );
    assert.equal(readState().revision, ownRevision);
    held.blocked = false;
    await page.reload();
    if (conflicting) {
      const conflict = page
        .locator(".sync-conflict-item")
        .filter({ hasText: "baseMonthlyYen" });
      await conflict.waitFor();
      const values = await conflict.textContent();
      assert.ok(values.includes("350000"));
      assert.ok(values.includes("340000"));
      assert.equal(values.includes("330000"), false);
      assert.equal(readState().revision, ownRevision);
      await conflict
        .getByRole("button", { name: "この端末の値を採用" })
        .click();
    }
    await waitNavVersion(page, ownRevision + 1);
    await waitNavConfirmed(page);
    const saved = JSON.parse(readState().payload).payrollPlans[0];
    assert.equal(saved.baseMonthlyYen, expected);
    assert.equal(saved.taxableAllowanceMonthlyYen, 25000);
    assert.equal((await openLocalSnapshot(page)).pending.length, 0);
  } finally {
    await context.close();
  }
  console.log(
    "TASK-171: restored an edit made while the outdated copy's operation could not be checked",
  );
}

async function checkPendingBudgetRows(browser, origin, initial) {
  const base = JSON.parse(payrollRecoverySeed(() => initial).payload);
  const category = {
    id: "pending-budget-category",
    name: "合成の費目",
    description: "",
    shareMode: "inherit",
    sortOrder: 0,
    active: true,
  };
  base.budget.categories.push(category);
  const item = {
    id: "pending-budget-first",
    categoryId: category.id,
    purpose: "同じ表示名",
    kind: "living-expense",
    scope: "shared",
    amountYen: 80000,
    cycleValue: 1,
    cycleUnit: "month",
    occurrencesPerCycle: 1,
    shareMode: "inherit",
    source: { type: "manual" },
    memo: "旧メモ",
    active: true,
  };
  base.budget.items.push(item, { ...item, id: "pending-budget-second" });
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    const testPage = origin + "/pending-rows-fixture";
    const moduleUrl = origin + "/test-only-local-first.mjs";
    await context.route(testPage, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>TASK-171</title>",
      }),
    );
    const module = await readFile("dist/test-only/local-first-controller.mjs");
    await context.route(moduleUrl, (route) =>
      route.fulfill({ contentType: "text/javascript", body: module }),
    );
    let page = await context.newPage();
    await page.goto(testPage);
    const committed = globalThis.structuredClone(base);
    committed.payrollPlans[0].baseMonthlyYen += 1000;
    const originalOperationId = await page.evaluate(
      async ({ moduleUrl, base, committed }) => {
        const { LocalFirstController } = await import(moduleUrl);
        let operationId;
        const controller = new LocalFirstController({
          transport: {
            async send(operation) {
              operationId = operation.operationId;
              return { kind: "ambiguous" };
            },
            async checkOperation() {
              throw new Error("Synthetic unavailable receipt");
            },
          },
        });
        try {
          await controller.reconcileServerState(1, base);
          controller.applyStateEdit(committed);
          await controller.flushNow();
          const pending = window.structuredClone(committed);
          const [first, second] = pending.budget.items;
          first.deletedAt = "2026-12-22T00:00:00.000Z";
          second.memo = "";
          pending.budget.items.push({
            ...second,
            id: "pending-budget-recreated",
            amountYen: 90000,
          });
          controller.applyStateEdit(pending);
          await controller.retryPendingEdits();
          if (controller.pendingEditStatus() !== "stored")
            throw new Error(
              "The row changes were not durably stored: " +
                controller.pendingEditStatus(),
            );
          return operationId;
        } finally {
          controller.dispose();
        }
      },
      { moduleUrl, base, committed },
    );
    const stored = (await openLocalSnapshot(page)).pending[0].edits;
    assert.deepEqual(
      stored.map(({ fieldPath, isDeleted, newValue }) => [
        fieldPath,
        isDeleted,
        newValue?.memo,
      ]),
      [
        ["actuals.budgetItems[pending-budget-first]", true, undefined],
        ["actuals.budgetItems[pending-budget-second]", false, ""],
        ["actuals.budgetItems[pending-budget-recreated]", false, ""],
      ],
    );
    assert.equal(new Set(stored.map(({ group }) => group)).size, 1);
    assert.deepEqual(
      stored.map(({ seq }) => seq),
      [1, 2, 3],
    );

    await page.close();
    page = await context.newPage();
    await page.goto(testPage);
    const restored = await page.evaluate(
      async ({ moduleUrl, committed, originalOperationId }) => {
        const { LocalFirstController } = await import(moduleUrl);
        const transmissions = [];
        const controller = new LocalFirstController({
          transport: {
            async send(operation) {
              transmissions.push(operation);
              return { kind: "confirmed", newRevision: 3 };
            },
            async checkOperation(operationId) {
              return operationId === originalOperationId
                ? { found: true, newRevision: 2 }
                : { found: false };
            },
          },
        });
        try {
          await controller.reconcileServerState(2, committed, undefined, true);
          const rows = controller.currentState().budget.items;
          await controller.reconcileServerState(
            2,
            committed,
            undefined,
            false,
            {
              id: originalOperationId,
              revision: 2,
            },
          );
          await controller.flushNow();
          return { rows, transmissions };
        } finally {
          controller.dispose();
        }
      },
      { moduleUrl, committed, originalOperationId },
    );
    assert.deepEqual(
      restored.rows.map(({ id, deletedAt, purpose, memo }) => [
        id,
        Boolean(deletedAt),
        purpose,
        memo,
      ]),
      [
        ["pending-budget-second", false, "同じ表示名", ""],
        ["pending-budget-recreated", false, "同じ表示名", ""],
      ],
    );
    assert.equal(restored.transmissions.length, 1);
    assert.notEqual(restored.transmissions[0].operationId, originalOperationId);
    assert.deepEqual(
      restored.transmissions[0].diffs.map(({ op, rowId }) => [op, rowId]),
      [
        ["tombstone", "pending-budget-first"],
        ["set", "pending-budget-second"],
        ["set", "pending-budget-recreated"],
      ],
    );
    assert.equal((await openLocalSnapshot(page)).pending.length, 0);
  } finally {
    await context.close();
  }
  console.log(
    "TASK-171: atomic row edits preserve stable IDs, empty values and tombstones",
  );
}

async function checkPendingEdits(browser, origin, readState, setState) {
  setState(payrollRecoverySeed(readState));
  for (const [outcome, cut] of [
    ["committed", "main-written"],
    ["not-applied", "delete-queued"],
    ["committed", "committed"],
    ["committed", "edit-arrived"],
    ["conflict", null],
    ["revoke", null],
    ["permanent", null],
    ["late-permanent", null],
    ["normal-race", null],
  ]) {
    if (pendingCase && cut !== pendingCase) continue;
    const baseline = readState();
    const baselinePlan = JSON.parse(baseline.payload).payrollPlans[0];
    const baselineAmount = baselinePlan.baseMonthlyYen;
    const offlineRestart = cut === "main-written";
    const context = await browser.newContext({
      serviceWorkers: offlineRestart ? "allow" : "block",
    });
    let held = true;
    const reloadCut = cut && cut !== "edit-arrived";
    let cutDocument;
    let recover = false;
    const cutRequests = [];
    const committedDeletes = [];
    const oldStateRequest = Promise.withResolvers();
    function releaseCutRequest(request) {
      if (!cutDocument) return false;
      const path = new URL(request.url()).pathname;
      const documentId = request.headers()["x-test-pending-document"];
      const allowed =
        pendingTrial === "old" ||
        (documentId === cutDocument.documentId &&
          (path === "/api/state" ||
            path === "/api/ops/" + cutDocument.operationId));
      cutRequests.push({ path, documentId, allowed });
      if (
        path === "/api/state" &&
        documentId === cutDocument.previousDocumentId
      )
        oldStateRequest.resolve();
      return allowed;
    }
    let lookupMissing = outcome === "late-permanent";
    const raceLookupArrived = Promise.withResolvers();
    const raceLookupAnswer = Promise.withResolvers();
    const attempts = [];
    try {
      if (reloadCut) {
        if (pendingTrial) {
          await context.exposeBinding("__reportPendingCommit", (_, commit) => {
            committedDeletes.push(commit);
          });
        }
        await context.addInitScript(interruptPendingCommit, {
          trackDocuments: true,
          recordDeletes: Boolean(pendingTrial),
        });
      }
      await context.route(origin + "/api/state", (route) => {
        if (!held || releaseCutRequest(route.request()))
          return route.continue();
        return route.fulfill({ json: baseline });
      });
      await context.route(origin + "/api/ops/*", async (route) => {
        if (!held || releaseCutRequest(route.request()))
          return route.continue();
        if (outcome === "normal-race") {
          raceLookupArrived.resolve();
          await raceLookupAnswer.promise;
        }
        if (!lookupMissing) return route.fulfill({ status: 503, json: null });
        return route.fulfill({
          json: {
            found: false,
            operationId: route.request().url().split("/").at(-1),
          },
        });
      });
      await context.route(origin + "/api/diff", async (route) => {
        attempts.push(route.request().postDataJSON());
        if (
          reloadCut &&
          attempts.length > 1 &&
          !recover &&
          pendingTrial !== "old"
        ) {
          cutRequests.push({
            path: "/api/diff",
            documentId: route.request().headers()["x-test-pending-document"],
            allowed: false,
          });
          return route.abort("failed");
        }
        if (attempts.length === 1) {
          if (outcome === "committed") await route.fetch();
          await route.abort("failed");
        } else if (outcome === "permanent" || outcome === "late-permanent") {
          if (outcome === "late-permanent") {
            raceLookupArrived.resolve();
            await raceLookupAnswer.promise;
          }
          await route.fulfill({
            status: 422,
            json: {
              error: "Synthetic permanent rejection",
              operationId: route.request().postDataJSON().operationId,
            },
          });
        } else {
          await route.continue();
        }
      });

      let page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(origin + "/#/payroll");
      const salary = () => page.locator("#payroll-base");
      await salary().waitFor();
      if (offlineRestart) {
        await page.getByRole("link", { name: "端末設定" }).click();
        await page.getByTitle("この端末で有効化", { exact: true }).click();
        await page.getByText("現在：オン").waitFor();
        await page.waitForFunction(() =>
          Boolean(navigator.serviceWorker.controller),
        );
        await page.getByRole("link", { name: "給与計算", exact: true }).click();
        await salary().waitFor();
      }
      const send = page.waitForRequest(origin + "/api/diff");
      const failed = page.waitForEvent("requestfailed", {
        predicate: (req) => req.url() === origin + "/api/diff",
      });
      await salary().fill(String(baselineAmount + 1000));
      await salary().blur();
      await send;
      await failed;
      if (outcome === "normal-race" || outcome === "late-permanent") {
        await Promise.race([
          raceLookupArrived.promise,
          delay(10000, undefined, { ref: false }).then(() => {
            throw new Error("The normal outbox did not start its lookup");
          }),
        ]);
      } else {
        await page.waitForResponse(
          (res) => res.url().includes("/api/ops/") && res.status() === 503,
        );
        // The page stores the failed lookup after the response has arrived.
        const deadline = Date.now() + 10000;
        while (
          (await openLocalSnapshot(page)).main.meta.consecutiveFailures < 2
        ) {
          assert.ok(Date.now() < deadline, "The failed lookup was not stored");
          await delay(20);
        }
      }
      const before = await openLocalSnapshot(page);

      if (cut === "main-written") {
        await page.evaluate(() => {
          const prototype = window.IDBObjectStore.prototype;
          const put = prototype.put;
          prototype.put = function (...args) {
            if (this.name === "pendingEdits") {
              prototype.put = put;
              throw new window.DOMException(
                "Synthetic capacity failure",
                "QuotaExceededError",
              );
            }
            return put.apply(this, args);
          };
        });
      }
      // A3: preserve an explicit return to the original value despite equality.
      await salary().fill(String(baselineAmount));
      await salary().blur();
      if (cut === "main-written") {
        const retry = page.getByRole("button", {
          name: "端末への保存を再試行",
        });
        await retry.waitFor();
        assert.equal(await salary().inputValue(), String(baselineAmount));
        assert.deepEqual(await openLocalSnapshot(page), before);
        await retry.click();
      }
      const kept = () =>
        page
          .locator(".nav-sync-state")
          .filter({ hasText: "端末に保持" })
          .waitFor();
      await kept();
      const after = await openLocalSnapshot(page);
      assert.deepEqual(after.main, before.main);
      assert.equal(after.pending.length, 1);
      assert.equal(
        after.pending[0].edits[0].newValue.baseMonthlyYen,
        baselineAmount,
      );
      assert.equal(
        after.pending[0].edits[0].afterOpId,
        attempts[0].operationId,
      );
      assert.equal(attempts.length, outcome === "late-permanent" ? 2 : 1);

      if (outcome === "normal-race") {
        await putParallelSeries(page, true);
        lookupMissing = true;
        raceLookupAnswer.resolve();
        await page
          .locator(".nav-sync-state")
          .filter({ hasText: "未同期の編集を確認" })
          .waitFor();
        const snapshot = await openLocalSnapshot(page);
        assert.deepEqual(snapshot.main, before.main);
        assert.equal(snapshot.pending.length, 2);
        assert.equal(attempts.length, 1);
        continue;
      }

      if (outcome === "permanent" || outcome === "late-permanent") {
        if (outcome === "late-permanent") {
          const reservation = await openLocalSnapshot(page);
          assert.equal(reservation.pending[0].resendState, "attempting");
        }
        const rejected = page.waitForResponse(
          (res) => res.url() === origin + "/api/diff" && res.status() === 422,
        );
        lookupMissing = true;
        if (outcome === "late-permanent") raceLookupAnswer.resolve();
        await rejected;
        const stopped = () =>
          page
            .locator(".nav-sync-state")
            .filter({ hasText: "再送を停止" })
            .waitFor();
        await stopped();
        const snapshot = await openLocalSnapshot(page);
        assert.deepEqual(snapshot.main, before.main);
        assert.equal(snapshot.pending[0].resendState, "permanent");
        const expectedAttempts = attempts.length;
        assert.equal(expectedAttempts, 2);
        await page.close();
        page = await context.newPage();
        await page.goto(origin + "/#/payroll");
        await stopped();
        await page.waitForResponse(
          (res) => res.url().includes("/api/ops/") && res.ok(),
        );
        assert.equal(attempts.length, expectedAttempts);
        assert.deepEqual(await openLocalSnapshot(page), snapshot);
        continue;
      }

      if (outcome === "revoke") {
        await page.route(origin + "/api/state", (route) =>
          route.fulfill({ status: 403, json: null }),
        );
        await page.reload();
        await page
          .locator("#status")
          .filter({ hasText: "認証を確認できない" })
          .waitFor();
        const revoked = await openLocalSnapshot(page);
        assert.equal(revoked.main.meta, undefined);
        assert.equal(revoked.pending.length, 0);
        assert.equal(attempts.length, 1);
        continue;
      }

      if (cut === "delete-queued") {
        await putParallelSeries(page, true);
        lookupMissing = true;
        await page
          .locator(".nav-sync-state")
          .filter({ hasText: "未同期の編集を確認" })
          .waitFor();
        const ambiguous = await openLocalSnapshot(page);
        assert.deepEqual(ambiguous.main, before.main);
        assert.equal(ambiguous.pending.length, 2);
        assert.equal(attempts.length, 1);
        lookupMissing = false;
        await putParallelSeries(page, false);
      }

      await page.close();
      if (offlineRestart) await context.setOffline(true);
      page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(origin + "/#/payroll");
      await salary().waitFor();
      if (offlineRestart) {
        assert.ok(
          await page.evaluate(() =>
            document.documentElement.hasAttribute("data-offline-shell"),
          ),
        );
      }
      assert.equal(await salary().inputValue(), String(baselineAmount));
      const final =
        outcome === "committed" || outcome === "conflict"
          ? baselineAmount
          : baselineAmount + 2000;
      const allowance = page.locator("#payroll-allowance");
      if (outcome === "not-applied") {
        await salary().fill(String(final));
      } else {
        await allowance.fill(
          String(baselinePlan.taxableAllowanceMonthlyYen + 1000),
        );
        await allowance.blur();
      }
      await kept();
      if (cut === "main-written") {
        await page.clock.setFixedTime(new Date("2025-01-01T00:00:00.000Z"));
        const distance = page.locator("#payroll-distance");
        await page
          .locator("details")
          .filter({ has: distance })
          .evaluate((node) => {
            node.open = true;
          });
        await distance.fill("30");
        await distance.blur();
        await kept();
        await distance.fill("");
        await distance.blur();
        await kept();
      }
      const resumed = await openLocalSnapshot(page);
      assert.deepEqual(resumed.main, before.main);
      assert.equal(
        resumed.pending[0].edits.length,
        cut === "main-written" ? 4 : 2,
      );
      assert.ok(
        resumed.pending[0].edits[1].seq > after.pending[0].edits[0].seq,
      );
      if (cut === "main-written") {
        const [, , entered, cleared] = resumed.pending[0].edits;
        assert.equal(
          entered.newValue.commutingFuelEstimate.roundTripDistanceKmTenths,
          300,
        );
        assert.equal(
          cleared.newValue.commutingFuelEstimate.roundTripDistanceKmTenths,
          null,
        );
        assert.equal(cleared.isDeleted, false);
        assert.ok(cleared.seq > entered.seq);
        assert.ok(cleared.editedAt < after.pending[0].edits[0].editedAt);
      }
      assert.equal(attempts.length, 1);

      if (outcome !== "committed") {
        const other = JSON.parse(baseline.payload);
        other.members[0].displayName = "合成の別操作";
        if (outcome === "conflict") {
          other.payrollPlans[0].baseMonthlyYen = baselineAmount + 3000;
        }
        setState({
          ...baseline,
          payload: JSON.stringify(other),
          revision: baseline.revision + 1,
          history: [baseline.revision, ...baseline.history],
          operation: {
            id: globalThis.crypto.randomUUID(),
            revision: baseline.revision + 1,
          },
        });
      }
      if (offlineRestart && !reloadCut) await context.setOffline(false);
      let nextSend;
      if (cut) {
        if (cut === "edit-arrived") {
          await page.evaluate(
            interruptPendingCommit,
            baselinePlan.taxableAllowanceMonthlyYen + 3000,
          );
          held = false;
          await page.waitForFunction(
            () => window.__pendingInterrupted === true,
          );
          await kept();
          const late = await openLocalSnapshot(page);
          assert.deepEqual(late.main, before.main);
          assert.equal(
            late.pending[0].edits.length,
            resumed.pending[0].edits.length + 1,
          );
        } else {
          cutDocument = {
            documentId: globalThis.crypto.randomUUID(),
            operationId: attempts[0].operationId,
            seriesId: resumed.pending[0].id,
            previousDocumentId: await page.evaluate(
              () => window.__pendingDocumentId,
            ),
          };
          await page.evaluate(
            ({ phase, proof }) => {
              sessionStorage.setItem("task171-cut", phase);
              sessionStorage.setItem("task171-proof", JSON.stringify(proof));
            },
            { phase: cut, proof: cutDocument },
          );
          if (pendingTrial) {
            if (offlineRestart) await context.setOffline(false);
            await page.evaluate(() =>
              window.dispatchEvent(new Event("online")),
            );
            await Promise.race([
              oldStateRequest.promise,
              delay(10000, undefined, { ref: false }).then(() => {
                throw new Error(
                  `[${cut}] control did not observe the old document's state request`,
                );
              }),
            ]);
            if (pendingTrial === "old") {
              const handle = await page.waitForFunction(
                ({ previousDocumentId, seriesId }) =>
                  window.__pendingDeleteCommitted?.documentId ===
                    previousDocumentId &&
                  window.__pendingDeleteCommitted.seriesId === seriesId &&
                  window.__pendingDeleteCommitted,
                cutDocument,
              );
              console.log(
                JSON.stringify({
                  cut,
                  oldCommit: await handle.jsonValue(),
                  ...cutDocument,
                }),
              );
            }
          }
          try {
            if (offlineRestart && !pendingTrial)
              await context.setOffline(false);
            await page.reload();
            const elapsedSinceArmed = await page.evaluate(() => {
              const hook = window.__pendingCut;
              if (!hook) throw new Error("Pending commit hook was not armed");
              return window.performance.now() - hook.armedAt;
            });
            await page.waitForFunction(
              ({ documentId, operationId, phase }) =>
                window.__pendingCut?.documentId === documentId &&
                window.__pendingCut.operationId === operationId &&
                window.__pendingCut.phase === phase &&
                window.__pendingCut.interruptedAt -
                  window.__pendingCut.armedAt <=
                  10000 &&
                window.__pendingInterrupted === true,
              {
                ...cutDocument,
                phase:
                  cut === "committed" ? "completion-suppressed" : "aborted",
              },
              { timeout: Math.max(1, 10000 - elapsedSinceArmed) },
            );
          } catch (error) {
            const snapshot = await openLocalSnapshot(page).catch(() => null);
            const hook = await page
              .evaluate(() => window.__pendingCut)
              .catch(() => null);
            throw new Error(
              `[${cut}] document=${JSON.stringify(cutDocument)} hook=${JSON.stringify(hook)} requests=${JSON.stringify(cutRequests)} deletes=${JSON.stringify(committedDeletes)} posts=${attempts.length} pending=${snapshot?.pending.length} revision=${snapshot?.main.meta?.serverRevision}`,
              { cause: error },
            );
          }
          const interrupted = await openLocalSnapshot(page);
          assert.ok(
            committedDeletes.every(
              ({ documentId, seriesId }) =>
                seriesId !== cutDocument.seriesId ||
                documentId === cutDocument.documentId,
            ),
            "Only the document with the armed hook can commit the pending delete",
          );
          if (pendingTrial)
            console.log(
              JSON.stringify({
                cut,
                cutDocument,
                cutRequests,
                committedDeletes,
                hook: await page.evaluate(() => window.__pendingCut),
              }),
            );
          if (cut === "committed") {
            assert.equal(
              interrupted.main.meta.serverRevision,
              baseline.revision + 1,
            );
            assert.equal(
              interrupted.main.base.actuals.payroll[recoveryPayrollPlanId]
                .baseMonthlyYen,
              baselineAmount + 1000,
            );
            assert.equal(interrupted.pending.length, 0);
          } else {
            assert.deepEqual(interrupted.main.base, resumed.main.base);
            assert.deepEqual(interrupted.pending, resumed.pending);
          }
        }
        assert.equal(attempts.length, 1);
        await page.close();
        if (reloadCut) {
          recover = true;
          held = false;
        }
        page = await context.newPage();
        page.setDefaultTimeout(10000);
        nextSend = page.waitForRequest(origin + "/api/diff");
        await page.goto(origin + "/#/payroll");
      } else {
        held = false;
        await page.reload();
        const box = page.locator(".sync-conflict-box");
        await box.waitFor();
        const text = await box.textContent();
        assert.ok(text.includes(String(final)));
        assert.ok(text.includes(String(baselineAmount + 3000)));
        assert.equal((await openLocalSnapshot(page)).pending.length, 0);
        await page.reload();
        await box.waitFor();
        assert.ok((await box.textContent()).includes(String(final)));
        const newAllowance = baselinePlan.taxableAllowanceMonthlyYen + 2000;
        await page.locator("#payroll-allowance").fill(String(newAllowance));
        await page.locator("#payroll-allowance").blur();
        await page.waitForFunction(
          ({ id, value }) =>
            new Promise((resolve) => {
              const req = window.indexedDB.open("pfp-local-first-v1");
              req.onerror = () => resolve(false);
              req.onsuccess = () => {
                const db = req.result;
                const tx = db.transaction("state");
                const local = tx.objectStore("state").get("localState");
                tx.oncomplete = () => {
                  db.close();
                  resolve(
                    local.result?.actuals.payroll[id]
                      ?.taxableAllowanceMonthlyYen === value,
                  );
                };
              };
            }),
          { id: recoveryPayrollPlanId, value: newAllowance },
        );
        assert.equal(attempts.length, 1);
        nextSend = page.waitForRequest(origin + "/api/diff");
        await box.getByRole("button", { name: "この端末の値を採用" }).click();
      }
      let transmitted;
      try {
        transmitted = (await nextSend).postDataJSON();
      } catch (error) {
        const snapshot = await openLocalSnapshot(page);
        throw new Error(
          `[${outcome}/${cut}] pending=${snapshot.pending.length} main=${snapshot.main.meta.serverRevision} queued=${snapshot.main.meta.queuedDiffs.length} status=${await page.locator(".nav-sync-state").textContent()}`,
          { cause: error },
        );
      }
      assert.notEqual(transmitted.operationId, attempts[0].operationId);
      assert.equal(transmitted.baseRevision, baseline.revision + 1);
      await waitNavConfirmed(page);
      const finalState = readState();
      assert.equal(finalState.revision, baseline.revision + 2);
      assert.equal(
        JSON.parse(finalState.payload).payrollPlans[0].baseMonthlyYen,
        final,
      );
      assert.equal((await openLocalSnapshot(page)).pending.length, 0);
      assert.equal(attempts.length, 2);
      if (cut === "edit-arrived") {
        assert.equal(
          JSON.parse(finalState.payload).payrollPlans[0]
            .taxableAllowanceMonthlyYen,
          baselinePlan.taxableAllowanceMonthlyYen + 3000,
        );
      }
    } finally {
      raceLookupAnswer.resolve();
      await context.close();
    }
  }
  console.log(
    "TASK-171: pending edit restart, same-value return and witnessed retirement",
  );
}

async function checkPayrollDiffRecovery(browser, origin, readState, setState) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  try {
    setState(payrollRecoverySeed(readState));

    // 1. Response loss after commit -> GET /api/ops/:id reconciliation without double-apply.
    await page.goto(origin + "/#/payroll");
    const baseSalary = page.getByRole("spinbutton", { name: /基本給/ }).first();
    await baseSalary.waitFor();
    assert.equal(await baseSalary.inputValue(), "310000");

    const baseRev = readState().revision;
    let capturedDiffBody = null;
    const diffReqPromise = page.waitForRequest(
      (req) => req.url() === origin + "/api/diff" && req.method() === "POST",
    );
    const opsReconcilePromise = page.waitForResponse(
      (res) =>
        res.url().startsWith(origin + "/api/ops/") &&
        res.request().method() === "GET" &&
        res.ok(),
      { timeout: 15000 },
    );
    await page.route(
      origin + "/api/diff",
      async (route) => {
        await route.fetch();
        await route.abort("failed");
      },
      { times: 1 },
    );
    await baseSalary.fill("365000");
    await baseSalary.blur();
    const firstDiffReq = await diffReqPromise;
    capturedDiffBody = firstDiffReq.postDataJSON();
    const opsRes = await opsReconcilePromise;
    const opsJson = await opsRes.json();
    assert.equal(opsJson.found, true);
    assert.equal(opsJson.operationId, capturedDiffBody.operationId);
    assert.equal(opsJson.newRevision, baseRev + 1);
    assert.equal(readState().revision, baseRev + 1);
    assert.equal(
      JSON.parse(readState().payload).payrollPlans[0].baseMonthlyYen,
      365000,
    );

    // Explicit idempotent replay of the exact same operationId must return 200 idempotent without bumping revision.
    const replay = await page.evaluate(
      async ({ body, rev }) => {
        const res = await fetch("/api/diff", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "If-Match": '"' + String(rev) + '"',
          },
          body: JSON.stringify(body),
        });
        return { status: res.status, json: await res.json() };
      },
      { body: capturedDiffBody, rev: baseRev },
    );
    assert.equal(replay.status, 200);
    assert.equal(replay.json.idempotent, true);
    assert.equal(replay.json.newRevision, baseRev + 1);
    assert.equal(readState().revision, baseRev + 1);

    // Invalid UUID on /api/ops/:id must return 400.
    const invalidOps = await page.evaluate(async () => {
      const res = await fetch("/api/ops/not-a-uuid");
      return res.status;
    });
    assert.equal(invalidOps, 400);

    // Invalid Content-Type on /api/diff must return 403 and leave state/revision unchanged.
    const revBefore403 = readState().revision;
    const payloadBefore403 = readState().payload;
    const badHeaderStatus = await page.evaluate(
      async ({ body, rev }) => {
        const res = await fetch("/api/diff", {
          method: "POST",
          headers: {
            "Content-Type": "text/plain",
            "If-Match": '"' + String(rev) + '"',
          },
          body: JSON.stringify(body),
        });
        return res.status;
      },
      { body: capturedDiffBody, rev: revBefore403 },
    );
    assert.equal(badHeaderStatus, 403);
    assert.equal(readState().revision, revBefore403);
    assert.equal(readState().payload, payloadBefore403);

    // Cross-origin Origin header on /api/diff must also return 403 and leave state/revision unchanged.
    const badOriginRes = await fetch(origin + "/api/diff", {
      method: "POST",
      headers: {
        Origin: "https://evil.invalid",
        "Content-Type": "application/json",
        "If-Match": '"' + String(revBefore403) + '"',
      },
      body: JSON.stringify(capturedDiffBody),
    });
    assert.equal(badOriginRes.status, 403);
    assert.equal(readState().revision, revBefore403);
    assert.equal(readState().payload, payloadBefore403);

    // Reloading #/payroll must show the persisted 365000 from /api/state.
    await page.reload();
    await baseSalary.waitFor();
    assert.equal(await baseSalary.inputValue(), "365000");

    // 2. 409 conflict & recovery: another device advances revision to baseRev + 2.
    const peerState = JSON.parse(readState().payload);
    peerState.payrollPlans[0].taxableAllowanceMonthlyYen = 25000;
    const peerRev = readState().revision + 1;
    setState({
      savedAt: new Date().toISOString(),
      history: [readState().revision, ...readState().history],
      payload: JSON.stringify(peerState),
      revision: peerRev,
    });

    const conflictPromise = page.waitForResponse(
      (res) =>
        res.url() === origin + "/api/diff" &&
        res.request().method() === "POST" &&
        res.status() === 409,
    );
    await baseSalary.fill("380000");
    await baseSalary.blur();
    const conflictRes = await conflictPromise;
    const conflictJson = await conflictRes.json();
    assert.equal(conflictJson.serverRevision, peerRev);
    assert.equal(
      conflictJson.serverState.actuals.payroll[recoveryPayrollPlanId]
        .taxableAllowanceMonthlyYen,
      25000,
    );

    // Reload reconciles serverRevision = peerRev (field-level 3-way merge preserves peer's 25000 allowance);
    // subsequent edit to 390000 commits cleanly to peerRev + 1 while preserving BOTH 390000 and 25000.
    await page.reload();
    await baseSalary.waitFor();
    const recoveredPromise = page.waitForResponse(
      (res) =>
        res.url() === origin + "/api/diff" &&
        res.request().method() === "POST" &&
        res.ok(),
    );
    await baseSalary.fill("390000");
    await baseSalary.blur();
    const recoveredJson = await (await recoveredPromise).json();
    assert.equal(recoveredJson.newRevision, peerRev + 1);
    assert.equal(readState().revision, peerRev + 1);
    const finalPlan = JSON.parse(readState().payload).payrollPlans[0];
    assert.equal(finalPlan.baseMonthlyYen, 390000);
    assert.equal(finalPlan.taxableAllowanceMonthlyYen, 25000);
    await page.reload();
    await baseSalary.waitFor();
    assert.equal(await baseSalary.inputValue(), "390000");
    assert.equal(
      await page
        .getByRole("spinbutton", { name: /手当（月）/ })
        .first()
        .inputValue(),
      "25000",
    );

    // 3. Held /api/diff response: verify visible transition "同期中..." BEFORE HTTP starts AND while HTTP response is held -> "確定済み".
    let diffRequestStarted = false;
    const heldStarted = Promise.withResolvers();
    const heldGate = Promise.withResolvers();
    await page.route(
      origin + "/api/diff",
      async (route) => {
        diffRequestStarted = true;
        const res = await route.fetch();
        heldStarted.resolve();
        await heldGate.promise;
        await route.fulfill({ response: res });
      },
      { times: 1 },
    );
    const syncingRevBefore = readState().revision;
    const assertSyncingVisible = (tab = page) =>
      tab.waitForFunction(() => {
        const stateEl = document.querySelector(
          "#nav-sync-status .nav-sync-state",
        );
        return (
          stateEl?.textContent === "同期中..." &&
          stateEl.getBoundingClientRect().width > 0 &&
          stateEl.getBoundingClientRect().height > 0 &&
          window.getComputedStyle(stateEl).visibility !== "hidden"
        );
      });
    await baseSalary.fill("395000");
    await assertSyncingVisible();
    assert.equal(
      diffRequestStarted,
      false,
      "expected 同期中... BEFORE HTTP /api/diff request starts",
    );
    await heldStarted.promise;
    assert.equal(diffRequestStarted, true);
    await assertSyncingVisible();
    heldGate.resolve();
    await waitNavVersion(page, syncingRevBefore + 1);
    await waitNavConfirmed(page);
    assert.equal(
      JSON.parse(readState().payload).payrollPlans[0].baseMonthlyYen,
      395000,
    );

    // 4. Two-tab same-context verification:
    //    (a) tab2 holds /api/diff -> tab1 shows "同期中..." -> release -> tab1 returns to "確定済み" & shows 398000 WITHOUT manual reload.
    //    (b) tab1 has unsaved displayName input on #/home while tab2 commits payroll -> tab1 preserves unsaved input & saves BOTH cleanly.
    //    (c) tab2 renames member via /api/save -> tab1 edits payroll (/api/diff) -> tab1 saves normally -> BOTH preserved!
    const tab2 = await context.newPage();
    try {
      await tab2.goto(origin + "/#/payroll");
      await tab2
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .waitFor();
      const twoTabRev = readState().revision;
      const tab2Held = Promise.withResolvers();
      const tab2Gate = Promise.withResolvers();
      await context.route(
        origin + "/api/diff",
        async (route) => {
          const res = await route.fetch();
          tab2Held.resolve();
          await tab2Gate.promise;
          await route.fulfill({ response: res });
        },
        { times: 1 },
      );
      await tab2
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .fill("398000");
      await tab2
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .blur();
      await Promise.race([
        tab2Held.promise,
        delay(15000).then(() => {
          throw new Error("tab2 /api/diff was not intercepted within 15s");
        }),
      ]);
      // Tab 1 MUST display "同期中..." while Tab 2 is syncing!
      await assertSyncingVisible(page);
      tab2Gate.resolve();
      await waitNavVersion(tab2, twoTabRev + 1);
      await waitNavConfirmed(tab2);
      // Tab 1 automatically transitions "同期中..." -> "確定済み" at twoTabRev + 1 and updates input to 398000 WITHOUT manual reload!
      await waitNavVersion(page, twoTabRev + 1);
      await waitNavConfirmed(page);
      await page.waitForFunction(() => {
        const el = document.querySelector("#payroll-base");
        return el && el.value === "398000";
      });
      assert.equal(await baseSalary.inputValue(), "398000");

      // (b) A focused budget edit stays intact while the peer commits payroll.
      await page.getByRole("link", { name: "家計簿", exact: true }).click();
      const unsavedShare = page.locator('input[name="global-share"]').first();
      await unsavedShare.waitFor();
      await unsavedShare.fill("46");
      const unsavedGuardRev = readState().revision;
      await tab2
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .fill("398500");
      await tab2
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .blur();
      await waitNavVersion(tab2, unsavedGuardRev + 1);
      await waitNavConfirmed(tab2);
      // Tab 1 refreshes canonical state without clearing the focused edit.
      await waitNavVersion(page, unsavedGuardRev + 1);
      await waitNavConfirmed(page);
      assert.equal(await unsavedShare.inputValue(), "46");
      await unsavedShare.blur();
      await waitNavVersion(page, unsavedGuardRev + 2);
      await waitNavConfirmed(page);
      const afterUnsavedSave = JSON.parse(readState().payload);
      assert.equal(afterUnsavedSave.budget.burdenRatioBps, 4600);
      assert.equal(afterUnsavedSave.payrollPlans[0].baseMonthlyYen, 398500);

      // (d) Tab 1 edits #/budget while Tab 2 commits #/payroll -> saving #/budget preserves BOTH budget and peer payroll!
      await page.getByRole("link", { name: "家計簿", exact: true }).click();
      const budgetShareInput = page
        .locator('input[name="global-share"]')
        .first();
      await budgetShareInput.waitFor();
      await budgetShareInput.fill("47");
      const budgetGuardRev = readState().revision;
      await tab2
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .fill("398700");
      await tab2
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .blur();
      await waitNavVersion(tab2, budgetGuardRev + 1);
      await waitNavConfirmed(tab2);
      await waitNavVersion(page, budgetGuardRev + 1);
      await waitNavConfirmed(page);
      assert.equal(await budgetShareInput.inputValue(), "47");
      await budgetShareInput.blur();
      await waitNavVersion(page, budgetGuardRev + 2);
      await waitNavConfirmed(page);
      const afterBudgetSave = JSON.parse(readState().payload);
      assert.equal(afterBudgetSave.payrollPlans[0].baseMonthlyYen, 398700);
      assert.equal(afterBudgetSave.budget.burdenRatioBps, 4700);

      // (e) Tab 1 focuses & clears #payroll-base ("") while Tab 2 commits allowance=28000 ->
      //     Tab 1's empty #payroll-base MUST NOT be wiped, and resuming input with 360000 WITHOUT reload
      //     MUST preserve BOTH Tab 1's 360000 and Tab 2's 28000 in canonical state!
      await page.getByRole("link", { name: "給与計算", exact: true }).click();
      await baseSalary.waitFor();
      await baseSalary.focus();
      await baseSalary.fill("");
      const payrollFocusRev = readState().revision;
      await tab2
        .getByRole("spinbutton", { name: /手当（月）/ })
        .first()
        .fill("28000");
      await tab2
        .getByRole("spinbutton", { name: /手当（月）/ })
        .first()
        .blur();
      await waitNavVersion(tab2, payrollFocusRev + 1);
      await waitNavConfirmed(tab2);
      await waitNavVersion(page, payrollFocusRev + 1);
      await waitNavConfirmed(page);
      assert.equal(
        await baseSalary.inputValue(),
        "",
        "expected focused/empty #payroll-base not to be overwritten by peer commit",
      );
      await baseSalary.fill("360000");
      await baseSalary.blur();
      await waitNavVersion(page, payrollFocusRev + 2);
      await waitNavConfirmed(page);
      const afterResumePayroll = JSON.parse(readState().payload)
        .payrollPlans[0];
      assert.equal(afterResumePayroll.baseMonthlyYen, 360000);
      assert.equal(afterResumePayroll.taxableAllowanceMonthlyYen, 28000);

      // (e2) Nested commutingFuelEstimate fields: Tab 1 clears #payroll-distance while Tab 2 commits
      //      #payroll-gasoline-price=180 -> Tab 1 resumes #payroll-distance=30 WITHOUT reload ->
      //      canonical state preserves BOTH roundTripDistanceKmTenths=300 AND gasolinePriceYenPerLiter=180!
      const openPayrollDetails = async (targetPage) => {
        const det = targetPage
          .locator("#details details", {
            has: targetPage.locator("#payroll-distance"),
          })
          .first();
        await det.waitFor();
        if ((await det.getAttribute("open")) === null) {
          await det.locator(":scope > summary").click();
        }
      };
      await openPayrollDetails(page);
      const carToggle1 = page.getByLabel("車で通勤");
      if (!(await carToggle1.isChecked())) {
        const carRev = readState().revision;
        await carToggle1.check();
        await page.locator("#payroll-workdays").fill("20");
        await page.locator("#payroll-workdays").blur();
        await waitNavVersion(page, carRev + 1);
        await waitNavConfirmed(page);
      }
      await openPayrollDetails(page);
      const initFuelRev = readState().revision;
      await page.locator("#payroll-distance").fill("20");
      await page.locator("#payroll-distance").blur();
      await waitNavVersion(page, initFuelRev + 1);
      await waitNavConfirmed(page);
      await page.locator("#payroll-gasoline-price").fill("170");
      await page.locator("#payroll-gasoline-price").blur();
      await waitNavVersion(page, initFuelRev + 2);
      await waitNavConfirmed(page);
      await waitNavVersion(tab2, initFuelRev + 2);
      await waitNavConfirmed(tab2);
      await openPayrollDetails(tab2);
      // Tab 1 clears #payroll-distance ("") while Tab 2 commits #payroll-gasoline-price = 180.
      const clearDistRev = readState().revision;
      await page.locator("#payroll-distance").focus();
      await page.locator("#payroll-distance").fill("");
      await waitNavVersion(page, clearDistRev + 1);
      await waitNavConfirmed(page);
      await waitNavVersion(tab2, clearDistRev + 1);
      await waitNavConfirmed(tab2);
      await openPayrollDetails(tab2);
      const fuelPeerRev = readState().revision;
      await tab2.locator("#payroll-gasoline-price").fill("180");
      await tab2.locator("#payroll-gasoline-price").blur();
      await waitNavVersion(tab2, fuelPeerRev + 1);
      await waitNavConfirmed(tab2);
      await waitNavVersion(page, fuelPeerRev + 1);
      await waitNavConfirmed(page);
      assert.equal(await page.locator("#payroll-distance").inputValue(), "");
      assert.equal(
        await page.locator("#payroll-gasoline-price").inputValue(),
        "170",
        "Tab 1 DOM still holds stale 170 before resuming distance input",
      );
      // Tab 1 resumes #payroll-distance = 30 WITHOUT reloading -> BOTH 30km (300 tenths) and 180 yen preserved!
      await page.locator("#payroll-distance").fill("30");
      await page.locator("#payroll-distance").blur();
      await waitNavVersion(page, fuelPeerRev + 2);
      await waitNavConfirmed(page);
      const afterFuelResume = JSON.parse(readState().payload).payrollPlans[0]
        .commutingFuelEstimate;
      assert.equal(afterFuelResume.roundTripDistanceKmTenths, 300);
      assert.equal(afterFuelResume.gasolinePriceYenPerLiter, 180);

      // (f) A focused NISA edit survives a peer payroll diff, then commits by full write.
      await page.getByRole("link", { name: "NISA計画", exact: true }).click();
      const nisaMonthly = page.getByLabel("毎月積立額（円）");
      await nisaMonthly.fill("1200");
      const nisaGuardRev = readState().revision;
      await tab2.getByRole("link", { name: "給与計算", exact: true }).click();
      await tab2
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .fill("398900");
      await tab2
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .blur();
      await waitNavVersion(tab2, nisaGuardRev + 1);
      await waitNavConfirmed(tab2);
      await waitNavVersion(page, nisaGuardRev + 1);
      await waitNavConfirmed(page);
      assert.equal(await nisaMonthly.inputValue(), "1200");
      const nisaSave = page.waitForResponse(
        (res) =>
          res.url() === origin + "/api/save" &&
          res.request().method() === "POST" &&
          res.status() === 200,
      );
      await nisaMonthly.blur();
      await nisaSave;
      await waitNavVersion(page, nisaGuardRev + 2);
      await waitNavConfirmed(page);
      const afterNisaSave = JSON.parse(readState().payload);
      assert.equal(afterNisaSave.budget.burdenRatioBps, 4700);
      assert.equal(afterNisaSave.payrollPlans[0].baseMonthlyYen, 398900);
      assert.equal(
        afterNisaSave.cashflow?.nisaPlans
          ?.at(-1)
          ?.orders?.find((o) => o.cadence === "monthly")?.yen,
        1200,
      );

      // (g) Repayment uses /api/save (full write); retain a focused edit across a peer diff.
      await page.getByRole("link", { name: "返済計画", exact: true }).click();
      const principal = page.getByLabel("開始元本（円）");
      await principal.fill("300");
      const repayBaseRev = readState().revision;
      await tab2
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .fill("399000");
      await tab2
        .getByRole("spinbutton", { name: /基本給/ })
        .first()
        .blur();
      await waitNavVersion(tab2, repayBaseRev + 1);
      await waitNavConfirmed(tab2);
      await waitNavVersion(page, repayBaseRev + 1);
      await waitNavConfirmed(page);
      assert.equal(await principal.inputValue(), "300");
      const repaySave = page.waitForResponse(
        (res) =>
          res.url() === origin + "/api/save" &&
          res.request().method() === "POST" &&
          res.status() === 200,
      );
      await principal.blur();
      const repayResponse = await repaySave;
      assert.equal((await repayResponse.json()).revision, repayBaseRev + 2);
      await waitNavVersion(page, repayBaseRev + 2);
      await waitNavConfirmed(page);
      const afterRepay = JSON.parse(readState().payload);
      assert.equal(afterRepay.payrollPlans[0].baseMonthlyYen, 399000);
      assert.ok(
        afterRepay.cashflow?.repaymentPlans?.some((plan) =>
          plan.loans.some((loan) => loan.principal === 300),
        ),
      );
    } finally {
      await tab2.close();
    }

    // 5. Same-field conflict browser UI resolution (both "remote" and "local" choices)
    //    + /api/save blocked before resolution and allowed after.
    await page.getByRole("link", { name: "給与計算", exact: true }).click();
    await baseSalary.waitFor();
    for (const choice of ["remote", "local"]) {
      const peerConflictState = JSON.parse(readState().payload);
      const remoteSalary = choice === "remote" ? 420000 : 440000;
      const remoteAllowance = choice === "remote" ? 28000 : 31000;
      const localSalary = choice === "remote" ? 410000 : 430000;
      peerConflictState.payrollPlans[0].baseMonthlyYen = remoteSalary;
      peerConflictState.payrollPlans[0].taxableAllowanceMonthlyYen =
        remoteAllowance;
      const conflictRev = readState().revision + 1;
      setState({
        savedAt: new Date().toISOString(),
        history: [readState().revision, ...readState().history],
        payload: JSON.stringify(peerConflictState),
        revision: conflictRev,
      });

      const cPromise = page.waitForResponse(
        (res) =>
          res.url() === origin + "/api/diff" &&
          res.request().method() === "POST" &&
          res.status() === 409,
      );
      await baseSalary.fill(String(localSalary));
      await baseSalary.blur();
      await cPromise;

      // Reload surfaces persisted conflict UI with explicit 2-choice buttons.
      await page.reload();
      await page.locator(".sync-conflict-box").waitFor();
      assert.ok(
        (await page.locator(".sync-conflict-box").textContent())?.includes(
          `actuals.payroll.${recoveryPayrollPlanId}.baseMonthlyYen`,
        ),
      );

      // A repayment full write is blocked while the payroll conflict is unresolved.
      let blockedSaveCount = 0;
      const onReq = (req) => {
        if (req.url() === origin + "/api/save" && req.method() === "POST")
          blockedSaveCount++;
      };
      page.on("request", onReq);
      await page.getByRole("link", { name: "返済計画", exact: true }).click();
      const blockedPrincipal = page.getByLabel("開始元本（円）");
      await blockedPrincipal.fill("301");
      await blockedPrincipal.blur();
      await page
        .locator("#status")
        .filter({ hasText: "別端末と競合しています" })
        .waitFor();
      assert.equal(blockedSaveCount, 0);
      page.off("request", onReq);

      // Resolve via UI button.
      await page.getByRole("link", { name: "給与計算", exact: true }).click();
      await page.locator(".sync-conflict-box").waitFor();
      if (choice === "remote") {
        // Let the navigation finish drawing, so the old button stays on screen.
        await page.waitForTimeout(1500);
        const shownButton = await page
          .getByRole("button", { name: "別端末の値を採用", exact: true })
          .elementHandle();
        // TASK-182: another tab stores the same amounts with another base while
        // this screen still shows the old candidate, because no notice arrives;
        // the old button does nothing.
        await page.evaluate(async () => {
          const db = await new Promise((resolve, reject) => {
            const open = globalThis.indexedDB.open("pfp-local-first-v1");
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
          });
          await new Promise((resolve, reject) => {
            const tx = db.transaction("state", "readwrite");
            const store = tx.objectStore("state");
            const read = store.get("syncMeta");
            read.onsuccess = () => {
              const meta = read.result;
              meta.pendingConflicts[0].base += 1;
              store.put(meta, "syncMeta");
            };
            const readGate = store.get("operationGate");
            readGate.onsuccess = () => {
              const gate = readGate.result;
              gate.saveGeneration += 1;
              store.put(gate, "operationGate");
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
          db.close();
        });
        let outdatedSends = 0;
        const onSend = (req) => {
          if (
            req.method() === "POST" &&
            [origin + "/api/diff", origin + "/api/save"].includes(req.url())
          )
            outdatedSends++;
        };
        page.on("request", onSend);
        assert.ok(await shownButton.evaluate((node) => node.isConnected));
        await shownButton.click();
        await page
          .locator("#status")
          .filter({ hasText: "前の選択は適用していません" })
          .waitFor();
        await page.locator(".sync-conflict-box").waitFor();
        assert.equal(outdatedSends, 0);
        page.off("request", onSend);
        await page
          .getByRole("button", { name: "別端末の値を採用", exact: true })
          .click();
        await waitNavConfirmed(page);
        await page.reload();
        await baseSalary.waitFor();
        assert.equal(await baseSalary.inputValue(), String(remoteSalary));
        assert.equal(
          await page
            .getByRole("spinbutton", { name: /手当（月）/ })
            .first()
            .inputValue(),
          String(remoteAllowance),
        );
        // After resolution, the same full-write path succeeds.
        const saveRevBeforeRemote = readState().revision;
        await page.getByRole("link", { name: "返済計画", exact: true }).click();
        const remoteSave = page.waitForResponse(
          (res) =>
            res.url() === origin + "/api/save" &&
            res.request().method() === "POST" &&
            res.status() === 200,
        );
        await page.getByLabel("開始元本（円）").fill("302");
        await page.getByLabel("開始元本（円）").blur();
        await remoteSave;
        await waitNavVersion(page, saveRevBeforeRemote + 1);
        await waitNavConfirmed(page);
        const afterRemoteSavePlan = JSON.parse(readState().payload)
          .payrollPlans[0];
        assert.equal(afterRemoteSavePlan.baseMonthlyYen, remoteSalary);
        assert.equal(
          afterRemoteSavePlan.taxableAllowanceMonthlyYen,
          remoteAllowance,
        );
        await page.getByRole("link", { name: "給与計算", exact: true }).click();
        await baseSalary.waitFor();
      } else {
        const resolvedDiffPromise = page.waitForResponse(
          (res) =>
            res.url() === origin + "/api/diff" &&
            res.request().method() === "POST" &&
            res.ok(),
        );
        await page
          .getByRole("button", { name: "この端末の値を採用", exact: true })
          .click();
        await resolvedDiffPromise;
        await waitNavVersion(page, conflictRev + 1);
        await waitNavConfirmed(page);
        await page.reload();
        await baseSalary.waitFor();
        assert.equal(await baseSalary.inputValue(), String(localSalary));
        assert.equal(
          await page
            .getByRole("spinbutton", { name: /手当（月）/ })
            .first()
            .inputValue(),
          String(remoteAllowance),
        );
        // Local resolution also permits a repayment full write.
        const saveRevBefore = readState().revision;
        await page.getByRole("link", { name: "返済計画", exact: true }).click();
        const localSave = page.waitForResponse(
          (res) =>
            res.url() === origin + "/api/save" &&
            res.request().method() === "POST" &&
            res.status() === 200,
        );
        await page.getByLabel("開始元本（円）").fill("303");
        await page.getByLabel("開始元本（円）").blur();
        await localSave;
        await waitNavVersion(page, saveRevBefore + 1);
        await waitNavConfirmed(page);
        const afterLocalSavePlan = JSON.parse(readState().payload)
          .payrollPlans[0];
        assert.equal(afterLocalSavePlan.baseMonthlyYen, localSalary);
        assert.equal(
          afterLocalSavePlan.taxableAllowanceMonthlyYen,
          remoteAllowance,
        );
      }
    }

    // 5b. In-flight refreshCanonicalInBackground() interrupted by 403 while reconcileServerState()
    //     is awaiting IndexedDB commit must NOT resurrect .nav-sync-meta, .nav-value, or aria-describedby.
    const racePage = await context.newPage();
    try {
      await racePage.goto(origin + "/#/payroll");
      await racePage.locator("#payroll-base").waitFor();
      await waitNavConfirmed(racePage);
      await page.getByRole("link", { name: "給与計算", exact: true }).click();
      await baseSalary.waitFor();
      const raceRev = readState().revision;
      const targetRev = raceRev + 1;
      await racePage.evaluate((expectedRev) => {
        window.__idbCompleteHeld = false;
        window.__idbCompleteDone = false;
        window.__releaseIdbComplete = null;
        const origTx = window.IDBDatabase.prototype.transaction;
        const origPut = window.IDBObjectStore.prototype.put;
        let armed = true;
        window.IDBDatabase.prototype.transaction = function (
          storeNames,
          mode,
          ...rest
        ) {
          const tx = origTx.call(this, storeNames, mode, ...rest);
          if (armed && mode === "readwrite") {
            let matchesTargetRev = false;
            const origObjectStore = tx.objectStore.bind(tx);
            tx.objectStore = (name) => {
              const store = origObjectStore(name);
              store.put = function (value, key) {
                if (
                  key === "syncMeta" &&
                  value &&
                  value.serverRevision === expectedRev
                ) {
                  matchesTargetRev = true;
                  armed = false;
                }
                return origPut.call(this, value, key);
              };
              return store;
            };
            let userOnComplete = null;
            Object.defineProperty(tx, "oncomplete", {
              configurable: true,
              get: () => userOnComplete,
              set: (fn) => {
                userOnComplete = fn;
                const desc = Object.getOwnPropertyDescriptor(
                  window.IDBTransaction.prototype,
                  "oncomplete",
                );
                desc.set.call(tx, (ev) => {
                  if (matchesTargetRev) {
                    window.__idbCompleteHeld = true;
                    window.__releaseIdbComplete = () => {
                      if (typeof userOnComplete === "function") {
                        userOnComplete.call(tx, ev);
                      }
                      window.queueMicrotask(() => {
                        window.__idbCompleteDone = true;
                      });
                    };
                    return;
                  }
                  if (typeof userOnComplete === "function") {
                    userOnComplete.call(tx, ev);
                  }
                });
              },
            });
          }
          return tx;
        };
      }, targetRev);
      const raceState200 = racePage.waitForResponse(
        async (res) =>
          res.url() === origin + "/api/state" &&
          res.status() === 200 &&
          (await res.json()).revision === targetRev,
      );
      await baseSalary.fill("354000");
      await baseSalary.blur();
      await waitNavVersion(page, targetRev);
      await waitNavConfirmed(page);
      await raceState200;
      await racePage.waitForFunction(() => window.__idbCompleteHeld === true);
      // While reconcileServerState() is paused on targetRev, inject a 403 on GET /api/state in racePage.
      await racePage.route(
        origin + "/api/state",
        (route) =>
          route.fulfill({
            status: 403,
            contentType: "application/json",
            body: "null",
          }),
        { times: 1 },
      );
      await racePage.evaluate(() =>
        window.dispatchEvent(new Event("hashchange")),
      );
      // Before the held IndexedDB write completes and the serialized clear runs,
      // status shows "消去しています" (never prematurely claiming "消去しました")
      // while UI sensitive elements are already wiped immediately.
      await racePage
        .locator("#status")
        .filter({ hasText: "端末内の副本を消去しています。" })
        .waitFor();
      assert.equal(
        (await racePage.locator(".nav-sync-meta").textContent())?.trim() ?? "",
        "",
      );
      // Release the held reconcileServerState() completion and explicitly wait for
      // the held callback, the serialized IndexedDB clear, AND the final revoked message!
      await racePage.evaluate(() => window.__releaseIdbComplete?.());
      await racePage.waitForFunction(() => window.__idbCompleteDone === true);
      await racePage
        .locator("#status")
        .filter({ hasText: "認証を確認できない" })
        .waitFor();
      await racePage.waitForFunction(
        () =>
          new Promise((resolve) => {
            const req = window.indexedDB.open("pfp-local-first-v1");
            req.onerror = () => resolve(false);
            req.onsuccess = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains("state")) {
                db.close();
                resolve(true);
                return;
              }
              const tx = db.transaction("state", "readonly");
              const keysReq = tx.objectStore("state").getAllKeys();
              tx.oncomplete = () => {
                db.close();
                resolve(keysReq.result.length === 0);
              };
              tx.onerror = () => {
                db.close();
                resolve(false);
              };
            };
          }),
      );
      assert.equal(
        (await racePage.locator(".nav-sync-meta").textContent())?.trim() ?? "",
        "",
      );
      const raceAfterRelease = await racePage.evaluate(() =>
        Array.from(document.querySelectorAll(".nav-value"), (el) => ({
          text: (el.textContent ?? "").trim(),
          hidden: el.hidden,
          describedBy: el.parentElement?.getAttribute("aria-describedby"),
        })),
      );
      for (const item of raceAfterRelease) {
        assert.equal(item.text, "");
        assert.equal(item.hidden, true);
        assert.equal(item.describedBy, null);
      }
    } finally {
      await racePage.close();
    }

    // 5c. Background refreshCanonicalInBackground() GET /api/state itself returning 403
    //     must NOT stay stuck on "端末内の副本を消去しています。" — it must transition cleanly
    //     to "認証を確認できない" with a visible "再読込" button and cleared sensitive UI.
    const bg403Page = await context.newPage();
    try {
      await page.reload();
      await baseSalary.waitFor();
      await waitNavConfirmed(page);
      await bg403Page.goto(origin + "/#/payroll");
      await bg403Page.locator("#payroll-base").waitFor();
      await waitNavConfirmed(bg403Page);
      await bg403Page.route(
        origin + "/api/state",
        (route) =>
          route.fulfill({
            status: 403,
            contentType: "application/json",
            body: "null",
          }),
        { times: 1 },
      );
      await baseSalary.fill("354500");
      await baseSalary.blur();
      await bg403Page
        .locator("#status")
        .filter({ hasText: "認証を確認できない" })
        .waitFor();
      await bg403Page
        .getByRole("button", { name: "再読込", exact: true })
        .waitFor();
      assert.equal(
        (await bg403Page.locator(".nav-sync-meta").textContent())?.trim() ?? "",
        "",
      );
    } finally {
      await bg403Page.close();
    }

    // 6. Auth revocation (403) on POST /api/diff in Tab 1 must clear #details, .nav-sync-meta,
    //    .nav-value, aria-describedby, pendingWrite draft, AND IndexedDB in BOTH Tab 1 and peer Tab 2!
    const peer403Tab = await context.newPage();
    const heldPeerSaveGate = Promise.withResolvers();
    try {
      await page.reload();
      await baseSalary.waitFor();
      await waitNavConfirmed(page);
      await peer403Tab.goto(origin + "/#/budget");
      const peerBudgetInput = peer403Tab
        .locator('input[name="global-share"]')
        .first();
      await peerBudgetInput.waitFor();
      await waitNavConfirmed(peer403Tab);
      // Verify peer Tab 2 displays sync meta and yen summary BEFORE Tab 1's 403.
      assert.ok(
        ((await peer403Tab.locator(".nav-sync-meta").textContent())?.trim() ??
          "") !== "",
      );
      await peer403Tab
        .locator(".nav-value")
        .filter({ hasText: /円$/ })
        .first()
        .waitFor();
      // Put Tab 2 into a pending /api/diff confirmation state BEFORE Tab 1 hits 403.
      const heldPeerSaveArrived = Promise.withResolvers();
      const heldPeerRev = readState().revision;
      const heldPeerSaveDone = Promise.withResolvers();
      await peer403Tab.route(
        origin + "/api/diff",
        async (route) => {
          const body = route.request().postDataJSON();
          assert.ok(body.operationId);
          assert.equal(body.baseRevision, heldPeerRev);
          heldPeerSaveArrived.resolve();
          await heldPeerSaveGate.promise;
          try {
            await route.abort("failed");
          } finally {
            heldPeerSaveDone.resolve();
          }
        },
        { times: 1 },
      );
      await peerBudgetInput.fill("55");
      await peerBudgetInput.blur();
      await Promise.race([
        heldPeerSaveArrived.promise,
        delay(15000).then(() => {
          throw new Error("peer403Tab /api/diff did not arrive within 15s");
        }),
      ]);

      await page.route(
        origin + "/api/diff",
        (route) =>
          route.fulfill({
            status: 403,
            contentType: "application/json",
            body: "null",
          }),
        { times: 1 },
      );
      const authRev = readState().revision;
      await baseSalary.fill("355000");
      await baseSalary.blur();
      // The shared operation gate serializes Tab 1 behind Tab 2's held write.
      const peerSaveFailed = peer403Tab.waitForEvent(
        "requestfailed",
        (req) => req.url() === origin + "/api/diff",
      );
      heldPeerSaveGate.resolve();
      await Promise.all([peerSaveFailed, heldPeerSaveDone.promise]);
      await page
        .locator("#status")
        .filter({ hasText: "認証を確認できない" })
        .waitFor();
      assert.equal(readState().revision, authRev);
      // Wait for Tab 2 to process the cross-tab storage invalidation event.
      await peer403Tab
        .locator("#status")
        .filter({ hasText: "端末設定が変更されました" })
        .waitFor();
      // Register the /api/state abort route BEFORE releasing the held /api/save
      // so Playwright keeps CDP Fetch interception active across both routes.
      const peerReloadAborted = Promise.withResolvers();
      await peer403Tab.route(
        origin + "/api/state",
        async (route) => {
          peerReloadAborted.resolve();
          await route.abort("failed");
        },
        { times: 1 },
      );
      // Release Tab 2's pre-revocation held /api/diff and also fail a manual reload GET ->
      // explicitly wait for both failed requests and settled error status, then verify
      // Tab 2's pre-revocation pendingWrite draft MUST NOT reappear!
      await peer403Tab.getByRole("button", { name: "再読込" }).click();
      await Promise.race([
        peerReloadAborted.promise,
        delay(15000).then(() => {
          throw new Error(
            "peer403Tab /api/state reload did not fire within 15s",
          );
        }),
      ]);
      await peer403Tab
        .locator("#status")
        .filter({ hasText: "確定を確認できません" })
        .waitFor();
      for (const [label, tab] of [
        ["Tab 1 (403直接受信)", page],
        ["Tab 2 (保存待ち＋他タブ失効通知)", peer403Tab],
      ]) {
        assert.equal(
          await tab.locator("#details input").count(),
          0,
          `${label}: #details の入力欄（および未確定下書き）が消去されていること`,
        );
        assert.equal(
          (await tab.locator(".nav-sync-meta").textContent())?.trim() ?? "",
          "",
          `${label}: .nav-sync-meta が消去されていること`,
        );
        const navAfter = await tab.evaluate(() =>
          Array.from(document.querySelectorAll(".nav-value"), (el) => ({
            text: (el.textContent ?? "").trim(),
            hidden: el.hidden,
            describedBy: el.parentElement?.getAttribute("aria-describedby"),
          })),
        );
        for (const item of navAfter) {
          assert.equal(item.text, "", `${label}: .nav-value が空であること`);
          assert.equal(
            item.hidden,
            true,
            `${label}: .nav-value が非表示であること`,
          );
          assert.equal(
            item.describedBy,
            null,
            `${label}: aria-describedby が解除されていること`,
          );
        }
      }
      // Verify IndexedDB store `pfp-local-first-v1` is completely cleared after 403.
      const idbKeysAfter403 = await page.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const req = window.indexedDB.open("pfp-local-first-v1");
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains("state")) {
                db.close();
                resolve([]);
                return;
              }
              const tx = db.transaction("state", "readonly");
              const getAllKeys = tx.objectStore("state").getAllKeys();
              tx.oncomplete = () => {
                db.close();
                resolve(getAllKeys.result);
              };
              tx.onerror = () => {
                db.close();
                reject(tx.error);
              };
            };
          }),
      );
      assert.deepEqual(
        idbKeysAfter403,
        [],
        "403後に IndexedDB の local-first データが完全消去されていること",
      );
    } finally {
      heldPeerSaveGate.resolve();
      await peer403Tab.close();
    }

    console.log(
      "sync: payroll /api/diff response loss, /api/ops reconciliation, idempotency, 409 recovery, syncing transition, 2-tab & conflict UI OK",
    );
  } finally {
    await context.close();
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

async function openActualMonth(page, month) {
  const summary = page.getByText("収支の明細・取り込み・連携", { exact: true });
  await summary.waitFor();
  if (!(await summary.evaluate((node) => node.parentElement.open)))
    await summary.click();
  await page.getByLabel("実績の対象月").fill(month);
}

async function checkSavingsMonthlyProjection(
  browser,
  origin,
  seed,
  write,
  read,
) {
  const memberId = seed.members.find(({ role }) => role === "self").id;
  const opening = { date: "2026-11-30", yen: 14000 };
  const category = {
    id: "projection-category",
    name: "生活費",
    description: "",
    active: true,
    sortOrder: 0,
    shareMode: "inherit",
  };
  const expense = {
    id: "projection-expense",
    categoryId: category.id,
    purpose: "非月次の生活費",
    kind: "living-expense",
    scope: "self",
    amountYen: 6000,
    cycleUnit: "month",
    cycleValue: 3,
    occurrencesPerCycle: 2,
    shareMode: "inherit",
    source: { type: "manual" },
    memo: "",
    active: true,
  };
  const state = {
    ...seed,
    monthEnds: [],
    links: [],
    budgetIncomePolicies: [],
    incomeTargets: seed.incomeTargets.map((target) => ({
      ...target,
      manualYen: 0,
    })),
    budget: {
      ...seed.budget,
      mode: "detailed",
      simpleMonthlyExpenseYen: 4321,
      simpleMonthlyExpenseEdited: true,
      categories: [category],
      items: [expense],
    },
    savingsActuals: [{ memberId, months: { "2027-01": 14000 }, cleared: {} }],
  };
  for (const existing of ["edit", "later", "linked", "rule", "household"]) {
    const liveHousehold = existing === "household";
    const ruleId = "approved-rule";
    const scheduled = existing === "later" || existing === "linked";
    const scenario = {
      memberId,
      opening: { ...opening, mode: "manual" },
      warningYen: 0,
      rules:
        existing !== "rule"
          ? []
          : [
              {
                id: ruleId,
                revisions: [
                  {
                    effectiveFrom: "2027-02",
                    isActive: true,
                    schedule: {
                      label: "保存済みの生活費",
                      direction: "expense",
                      day: 15,
                      amount: { mode: "direct", yen: 4000 },
                    },
                  },
                ],
              },
            ],
      overrides: [],
      singles: [],
      ...(existing !== "rule"
        ? {}
        : {
            imports: [
              {
                ruleId,
                source: { kind: "budget", id: memberId, yen: 4000 },
                from: "2027-02",
                day: 15,
                at: "2027-01-01T00:00:00.000Z",
              },
            ],
          }),
    };
    const schedule = {
      id: "approved-budget",
      version: "initial",
      memberId,
      kind: "budget",
      sourceId: memberId,
      inputBasis: "saved-without-expense-breakdown",
      entries: [
        {
          id: "approved-expense",
          label: "承認済みの生活費",
          date: existing === "linked" ? "2027-02-15" : "2027-05-15",
          yen: 4000,
        },
      ],
    };
    write({
      ...state,
      budget:
        existing === "edit"
          ? {
              ...state.budget,
              items: [
                { ...expense, cycleUnit: "week", cycleValue: 2 },
                {
                  ...expense,
                  id: "old-zero",
                  purpose: "旧形式の0円費目",
                  amountYen: 0,
                  cycleUnit: "year",
                },
              ],
            }
          : state.budget,
      incomeTargets: state.incomeTargets.map((target) =>
        liveHousehold && target.memberId === memberId
          ? { ...target, manualYen: 1000 }
          : target,
      ),
      savingsScenarios: [scenario],
      cashflow: scheduled
        ? {
            contractVersion: 1,
            repaymentPlans: [],
            schedules: [schedule],
            link: {
              memberId,
              opening,
              stops: [],
              sources: [{ id: schedule.id, version: schedule.version }],
            },
          }
        : { contractVersion: 1, repaymentPlans: [] },
    });
    const page = await browser.newPage(
      existing === "edit" ? { viewport: { width: 390, height: 844 } } : {},
    );
    try {
      await page.clock.setFixedTime(new Date("2027-01-15T03:00:00.000Z"));
      if (existing === "edit") {
        await page.goto(origin + "/#/budget");
        await checkBudgetMonthCycle(page, read, expense);
        await page.getByRole("link", { name: "貯金表", exact: true }).click();
      } else await page.goto(origin + "/#/savings");
      const table = page.getByRole("table", { name: "貯金表", exact: true });
      await table.waitFor({ timeout: 8000 });
      for (const [month, expenseYen, balance] of [
        ["2026-12", "0", "14,000"],
        ["2027-01", "0", "14,000"],
        ["2027-02", "4,000", liveHousehold ? "11,000" : "10,000"],
        ["2027-03", "4,000", liveHousehold ? "8,000" : "6,000"],
        ["2027-04", "4,000", liveHousehold ? "5,000" : "2,000"],
      ]) {
        const cells = table.getByRole("row", { name: new RegExp("^" + month) });
        assert.deepEqual(
          (await cells.getByRole("cell").allTextContents()).slice(1, 3),
          [expenseYen, balance],
          existing + " " + month,
        );
      }
    } finally {
      await page.close();
    }
  }
  console.log(
    "sync: monthly projection, approved linked/rule expenses and actual boundary OK (5 cases)",
  );
}

async function checkBudgetMonthCycle(page, read, expense) {
  page.setDefaultTimeout(8000);
  const budget = () => JSON.parse(read().payload).budget;
  const saved = () => budget().items.find(({ id }) => id === expense.id);
  const category = page.locator(".budget-category").filter({
    has: page.getByRole("heading", { name: "生活費", exact: true }),
  });
  const row = page
    .locator(".budget-expense")
    .filter({ hasText: expense.purpose });
  const summary = row.locator(":scope > .budget-row-note");
  const cycle = row.locator('[name="expense-month-cycle"]');
  const months = row.getByLabel("月数", { exact: true });
  const amount = row.getByLabel("1回あたり出費", { exact: true });
  const open = async () => {
    await category.waitFor();
    if (!(await category.evaluate((element) => element.open)))
      await category.locator(":scope > summary").click();
    await row.waitFor();
  };
  const help = page.getByLabel("月割りの使い方");
  const copy = page.getByText(
    "家計簿は月割り、貯金表は発生月。重複入力しない。",
    {
      exact: true,
    },
  );
  await help.waitFor();
  assert.equal(await copy.isVisible(), false);
  await help.click();
  await copy.waitFor();
  const lines = () =>
    copy.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length;
    });
  assert.equal(await lines(), 1);
  await page.locator("html").evaluate((element) => {
    element.style.fontSize = "200%";
  });
  assert.ok((await lines()) > 1);
  assert.ok(
    await copy.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  );
  await page
    .locator("html")
    .evaluate((element) => element.style.removeProperty("font-size"));
  await help.click();
  await open();
  assert.equal(await cycle.inputValue(), "legacy");
  assert.match(await summary.innerText(), /2週間あたり2回/);
  assert.equal(await amount.inputValue(), "6000");
  assert.equal(await row.getByRole("button", { name: /保存/ }).count(), 0);
  for (const control of [
    help,
    row.locator(".budget-manage > summary"),
    cycle,
    amount,
  ]) {
    const box = await control.boundingBox();
    assert.ok(box?.width >= 44 && box?.height >= 44);
  }
  const before = globalThis.structuredClone(saved());
  await page.reload();
  await open();
  assert.equal(await cycle.inputValue(), "legacy");
  await row.locator(".budget-manage > summary").click();
  const memo = row.getByLabel("メモ", { exact: true });
  const revision = read().revision;
  await memo.fill("周期には触れない");
  await memo.blur();
  await waitNavVersion(page, revision + 1);
  await waitNavConfirmed(page);
  assert.deepEqual(saved(), { ...before, memo: "周期には触れない" });

  // A mode change uses the existing full-state CAS. Reload after the
  // separate diff-write check above to start it from the confirmed revision.
  await page.reload();
  await waitNavVersion(page, revision + 1);
  await page.getByRole("radio", { name: "簡易集計" }).press("Space");
  await waitNavVersion(page, revision + 2);
  await waitNavConfirmed(page);
  assert.equal(await cycle.count(), 0);
  assert.equal(budget().simpleMonthlyExpenseYen, 4321);
  await page.getByRole("radio", { name: "詳細集計" }).press("Space");
  await waitNavVersion(page, revision + 3);
  await waitNavConfirmed(page);
  await open();
  assert.equal(await cycle.inputValue(), "legacy");

  const zero = page
    .locator(".budget-expense")
    .filter({ hasText: "旧形式の0円費目" });
  await zero.locator('[name="expense-month-cycle"]').selectOption("monthly");
  await page
    .getByRole("alert")
    .filter({ hasText: "周期を変更するには" })
    .waitFor();
  assert.equal(read().revision, revision + 3);
  assert.equal(
    budget().items.find(({ id }) => id === "old-zero").cycleUnit,
    "year",
  );

  await open();
  await cycle.selectOption("interval");
  for (const invalid of ["0", "-1", "1.5", "9007199254740992", ""]) {
    await months.fill(invalid);
    await months.blur();
    assert.equal(read().revision, revision + 3);
    assert.equal(saved().cycleUnit, "week");
  }
  await months.fill("3");
  await months.blur();
  await waitNavVersion(page, revision + 4);
  await waitNavConfirmed(page);
  assert.deepEqual(saved(), {
    ...before,
    cycleUnit: "month",
    cycleValue: 3,
    memo: "周期には触れない",
  });
  assert.match(await summary.innerText(), /3か月あたり2回/);
  await row.getByText("4,000円", { exact: true }).waitFor();
  for (const [index, input, monthly] of [
    [5, "4500", "3,000円"],
    [6, "6000", "4,000円"],
  ]) {
    await open();
    await amount.fill(input);
    await amount.blur();
    await row.getByText(monthly, { exact: true }).waitFor();
    await waitNavVersion(page, revision + index);
    assert.equal(saved().cycleValue, 3);
    assert.equal(saved().occurrencesPerCycle, 2);
  }
  console.log(
    "sync: TASK-205 expense cycle, validation, mode round-trip and 390px layout OK",
  );
}

async function checkSavingsActuals(browser, origin, read) {
  const first = await browser.newPage({
    viewport: { width: 1280, height: 860 },
  });
  const second = await browser.newPage({
    viewport: { width: 375, height: 760 },
  });
  const march = "2026-03",
    april = "2026-04";
  const months = () => JSON.parse(read().payload).savingsActuals?.[0].months;
  async function open(page, month) {
    await openActualMonth(page, month);
    return page.getByLabel(month + " 月末残高（円）").first();
  }
  async function commit(input, value, revision, page) {
    await input.fill(value);
    if (!value) page.once("dialog", (d) => d.accept());
    await input.press("Tab");
    await waitNavVersion(page, revision);
    await page.getByLabel("実績の対象月").waitFor({ state: "attached" });
  }
  try {
    for (const page of [first, second]) {
      page.setDefaultTimeout(6500);
      await page.goto(origin + "/#/savings");
      await page.getByLabel("実績の対象月").waitFor({ state: "attached" });
      assert.deepEqual(
        await page.locator("nav a .nav-label").allTextContents(),
        [
          "給与計算",
          "手取り計算",
          "家計簿",
          "NISA計画",
          "返済計画",
          "貯金表",
          "ホーム",
          "端末設定",
        ],
      );
      assert.deepEqual(
        await page
          .locator(
            "nav a.nav-secondary:not(.nav-secondary + .nav-secondary) .nav-label",
          )
          .allTextContents(),
        ["NISA計画", "ホーム"],
      );
      for (const label of [
        "給与計算",
        "手取り計算",
        "家計簿",
        "NISA計画",
        "返済計画",
        "ホーム",
        "端末設定",
        "貯金表",
      ]) {
        if (page.viewportSize().width < 768) {
          await page.getByRole("button", { name: "画面一覧を開く" }).click();
        }
        await page
          .locator("nav[aria-label=画面一覧]")
          .getByRole("link", { name: label, exact: true })
          .click();
        await page
          .locator("h1")
          .filter({ hasText: label === "貯金表" ? "貯金" : label })
          .waitFor();
      }
    }
    for (const page of [first, second]) {
      assert.deepEqual(
        await page.locator(".month-grid thead th").allTextContents(),
        ["年月", "収入", "支出", "予測残高", "実績残高"],
      );
      assert.equal(await page.locator(".savings > details[open]").count(), 0);
    }
    await second.setViewportSize({ width: 390, height: 760 });
    await second.locator(".month-grid").waitFor();
    await second.setViewportSize({ width: 375, height: 760 });
    const unchanged = await open(first, march);
    await unchanged.press("Tab");
    assert.equal(read().revision, 1);
    const a = await open(first, march);
    const b = await open(second, april);
    await a.fill("x");
    await a.press("Tab");
    await first.getByText("0以上の整数で入力してください。").waitFor();
    assert.equal(read().revision, 1);
    await commit(a, "0", 2, first);
    assert.deepEqual(months(), { [march]: 0 });
    await commit(b, "400", 3, second);
    assert.deepEqual(months(), { [march]: 0, [april]: 400 });
    await first.reload();
    const left = await open(first, april),
      right = await open(second, april);
    first.once("dialog", (d) => d.dismiss());
    await left.fill("");
    await left.press("Tab");
    assert.equal(read().revision, 3);
    await commit(await open(first, april), "500", 4, first);
    await commit(right, "", 5, second);
    assert.deepEqual(months(), { [march]: 0 });
    await second.reload();
    await second
      .locator('.month-grid tr.recorded input[value="0"]')
      .and(second.getByLabel(march + " 月末残高（円）"))
      .waitFor();
    await second
      .locator(".month-grid tr.recorded")
      .getByText("✓ 実績", { exact: true })
      .waitFor();
    await commit(await open(second, march), "", 6, second);
    assert.deepEqual(months(), {});
    await commit(await open(second, march), "100", 7, second);
    assert.deepEqual(months(), { [march]: 100 });
    await first.reload();
    const stale = await open(first, march);
    const held = Promise.withResolvers(),
      release = Promise.withResolvers();
    await second.route(
      "**/api/diff",
      async (route) => {
        const response = await route.fetch();
        held.resolve(response.status());
        await release.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    try {
      const updating = await open(second, march);
      await updating.fill("123");
      assert.equal(read().revision, 7);
      await updating.press("Tab");

      assert.equal(
        await Promise.race([held.promise, delay(6500).then(() => null)]),
        200,
      );
      const pendingRow = second
        .locator(".month-grid tr.recorded")
        .getByLabel(march + " 月末残高（円）");
      assert.equal(await pendingRow.getAttribute("value"), "100");
      assert.equal(await updating.inputValue(), "123");
      assert.ok(await updating.isDisabled());
      await commit(stale, "0", 9, first);
    } finally {
      release.resolve();
    }
    await second.getByLabel("実績の対象月").waitFor({ state: "attached" });
    await second.reload();
    await second
      .locator('.month-grid tr.recorded input[value="0"]')
      .and(second.getByLabel(march + " 月末残高（円）"))
      .waitFor();
    await second
      .locator(".month-grid tr.recorded")
      .getByText("✓ 実績", { exact: true })
      .waitFor();
    assert.deepEqual(months(), { [march]: 0 });
    const sent = Promise.withResolvers(),
      resume = Promise.withResolvers();
    await second.route(
      "**/api/diff",
      async (route) => {
        const response = await route.fetch();
        sent.resolve(response.status());
        await resume.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    const source = await open(second, march);
    await source.fill("500");
    await source.press("Tab");
    try {
      assert.equal(
        await Promise.race([sent.promise, delay(6500).then(() => null)]),
        200,
      );
      const target = second
        .locator(".month-grid")
        .getByLabel(april + " 月末残高（円）");
      await target.focus();
      await target.fill("777");
    } finally {
      resume.resolve();
    }
    await waitNavVersion(second, 10);
    await second.getByLabel("実績の対象月").waitFor({ state: "attached" });
    const draft = second
      .locator(".month-grid")
      .getByLabel(april + " 月末残高（円）");
    assert.deepEqual(
      await draft.evaluateAll((nodes) =>
        nodes.map((n) => [n.value, n === document.activeElement]),
      ),
      [["777", true]],
      "same-tab draft and focus after March acknowledgement",
    );
    assert.deepEqual(months(), { [march]: 500 });
    await draft.press("Tab");
    await waitNavVersion(second, 11);
    assert.deepEqual(months(), { [march]: 500, [april]: 777 });
    console.log("TASK-201 same-tab draft retained and committed once");
    console.log(
      "TASK-201 two sessions, 1280/375 navigation, invalid/cancel, concurrent months, zero, delete, reload, re-entry and delayed acknowledgement PASS",
    );
  } finally {
    await first.close();
    await second.close();
  }
}

async function checkTask209Themes(context, origin, read) {
  const before = read();
  const output =
    process.env.TASK_214_SCREENSHOTS ?? process.env.TASK_209_SCREENSHOTS;
  const prefix = process.env.TASK_214_SCREENSHOTS ? "cand-" : "impl-";
  if (output) await mkdir(output, { recursive: true });
  const themes = [
    ["slate", "スレート × エメラルド", "rgb(15, 23, 42)"],
    ["navy", "ネイビー × ブルー", "rgb(30, 41, 59)"],
    ["mono", "モノトーン × アンバー", "rgb(24, 24, 27)"],
    ["forest", "深緑", "rgb(15, 61, 53)"],
  ];
  const screens = [
    ["salary", "payroll", "給与計算"],
    ["takehome", "take-home", "手取り計算"],
    ["budget", "budget", "家計簿"],
    ["nisa", "nisa-plans", "NISA計画"],
    ["repayment", "repayment-plans", "返済計画"],
    ["savings", "savings", "貯金表"],
    ["home", "", "ホーム"],
    ["settings", "device", "端末設定"],
  ];
  let checked = 0;
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date("2026-12-29T03:00:00Z"));
  try {
    for (const [width, height, suffix] of [
      [1280, 800, "pc"],
      [390, 844, "390"],
    ]) {
      await page.setViewportSize({ width, height });
      for (const [theme, name, header] of themes) {
        await page.goto(origin + "/#/device");
        const control = page.getByRole("button", { name, exact: true });
        await control.click();
        await page.reload();
        await control.waitFor();
        assert.equal(await control.getAttribute("aria-pressed"), "true");
        for (const [file, route, title] of screens) {
          await page.goto(origin + "/#/" + route);
          await page
            .getByRole("heading", { name: title, exact: true })
            .first()
            .waitFor();
          await page
            .locator("#details > *")
            .first()
            .waitFor({ state: "attached" });
          assert.equal(
            await page.locator("body").getAttribute("data-theme"),
            theme,
          );
          assert.equal(
            await page
              .locator(".app-header")
              .evaluate((el) => window.getComputedStyle(el).backgroundColor),
            header,
          );
          assert.ok(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth <=
                document.documentElement.clientWidth,
            ),
          );
          const cards = {
            salary: ".payroll-primary-result",
            takehome: ".take-home-figure",
            budget: ".budget-figure",
            nisa: ".plan-band > span",
            repayment: ".plan-band > span",
            savings: ".plan-band > span",
            home: ".home-flow:not(.home-allocation-tiles) > a",
          }[file];
          if (cards) {
            const results = await page
              .locator(cards)
              .evaluateAll((items) =>
                items.map((item) => item.getBoundingClientRect().height),
              );
            assert.equal(results.length, 3, file);
            assert.ok(
              results.every((height) => height === results[0]),
              file,
            );
          } else assert.equal(await page.locator(".plan-band").count(), 0);
          assert.ok(
            await page
              .locator("#details")
              .evaluate((item) => item.getBoundingClientRect().width <= 940),
          );
          if (file === "takehome") {
            const detail = page.getByText("詳細計算設定", { exact: true });
            await detail.click();
            await page
              .getByText("健康保険料は協会けんぽの全国平均で推定しています。")
              .waitFor();
            await detail.click();
            assert.equal(
              await page.locator(".take-home-composition-bar span").count(),
              4,
            );
          }
          if (file === "nisa") {
            const stroke = await page
              .locator(".nisa-simulator-plot .nisa-simulator-value")
              .evaluate((curve) => window.getComputedStyle(curve).stroke);
            const accent = {
              slate: "rgb(4, 120, 87)",
              navy: "rgb(29, 78, 216)",
              mono: "rgb(146, 64, 14)",
              forest: "rgb(15, 81, 72)",
            }[theme];
            assert.equal(stroke, accent);
            assert.equal(
              await page.locator(".nisa-plan-fields input").count(),
              4,
            );
          }
          if (file === "repayment") {
            const loanRows = page.locator(".loan-row");
            assert.equal(await loanRows.count(), prefix === "cand-" ? 1 : 0);
            if (prefix === "cand-") {
              const detail = loanRows.locator("summary");
              await detail.click();
              assert.ok(
                await page.getByLabel("基準日の確定利息（円）").isVisible(),
              );
              await detail.click();
            }
          }
          if (file === "budget") {
            const ratio = page
              .locator(".budget-fold > summary")
              .filter({ hasText: /^負担割合$/ });
            await ratio.click();
            const segments = await page
              .locator(".budget-presets button")
              .evaluateAll((buttons) =>
                buttons.map((button) => {
                  const { top, height, width } = button.getBoundingClientRect();
                  const style = window.getComputedStyle(button);
                  return {
                    top,
                    height,
                    width,
                    color: style.backgroundColor,
                    pressed: button.getAttribute("aria-pressed"),
                  };
                }),
              );
            assert.equal(segments.length, 3);
            assert.ok(
              segments.every(
                ({ top, height, width }) =>
                  top === segments[0].top && height <= 56 && width >= 65,
              ),
            );
            const active = segments.filter(({ pressed }) => pressed === "true");
            assert.equal(active.length, 1);
            assert.ok(
              segments
                .filter(({ pressed }) => pressed === "false")
                .every(({ color }) => color !== active[0].color),
            );
            const custom = page.getByRole("button", {
              name: "任意%",
              exact: true,
            });
            const value = page.locator('input[name="global-share"]');
            assert.equal(await value.isVisible(), false);
            await custom.click();
            assert.equal(await value.isVisible(), true);
            await ratio.click();
          }
          if (width === 390 && ["nisa", "repayment"].includes(file)) {
            assert.ok(
              await page.locator(".plan-band").evaluate((band) => {
                const card = band.closest(".savings").getBoundingClientRect();
                const inside = band.getBoundingClientRect();
                return inside.left >= card.left && inside.right <= card.right;
              }),
            );
          }
          if (width === 390 && file === "takehome") {
            assert.ok(
              await page
                .locator(".take-home-figure > strong")
                .evaluateAll((figures) =>
                  figures.every((figure) => {
                    const value = document.createRange();
                    value.selectNodeContents(figure);
                    const text = value.getBoundingClientRect();
                    const card = figure.parentElement.getBoundingClientRect();
                    return text.left > card.left && text.right < card.right;
                  }),
                ),
            );
            const correction = page.locator(".take-home-identity-correction");
            if (await correction.isVisible()) {
              assert.ok(
                await correction.evaluate((label) => {
                  const text = document.createRange();
                  text.selectNodeContents(label.firstChild);
                  return (
                    text.getBoundingClientRect().bottom <=
                    label.querySelector("input").getBoundingClientRect().top
                  );
                }),
              );
            }
          }
          if (file === "settings") {
            const toggle = page.getByRole("switch", { name: "オフライン閲覧" });
            assert.equal(await toggle.getAttribute("aria-checked"), "false");
            const help = page.locator(".device-offline-help");
            assert.equal(await help.getAttribute("open"), null);
            await help.locator("summary").click();
            assert.match(await help.innerText(), /副本を消去/);
            await help.locator("summary").click();
            assert.ok(
              await page.locator(".device-settings").evaluate((settings) => {
                const offline = settings
                  .querySelector(".device-offline-card")
                  .getBoundingClientRect();
                const themes = settings
                  .querySelector(".device-theme-card")
                  .getBoundingClientRect();
                return offline.bottom < themes.top;
              }),
            );
          }
          if (output && theme === "slate") {
            await page.locator("main").evaluate((main) => {
              main.scrollTop = 0;
            });
            await page.screenshot({
              path: join(output, prefix + file + "-" + suffix + ".png"),
            });
          }
          if (process.env.TASK_210_WIDTHS && theme === "slate")
            console.log(
              "WIDTH",
              suffix,
              file,
              await page
                .locator("#details")
                .first()
                .evaluate((el) => el.getBoundingClientRect().width),
            );
          checked++;
        }
      }
    }
    const offline = page.getByRole("switch", { name: "オフライン閲覧" });
    await offline.click();
    await page.getByText("現在：オン", { exact: true }).waitFor();
    assert.equal(await offline.getAttribute("aria-checked"), "true");
    await offline.click();
    await page.getByText("現在：オフ", { exact: true }).waitFor();
    assert.equal(await offline.getAttribute("aria-checked"), "false");
    assert.deepEqual(read(), before);
    console.log(
      "TASK-209 theme, reload, layout and zero writes PASS (" +
        String(checked) +
        " screen checks)",
    );
  } finally {
    await page.close();
  }
}
