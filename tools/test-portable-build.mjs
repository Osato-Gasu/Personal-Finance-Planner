import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import {
  access,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { release, tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright-core";
import { numericFields } from "../src/app/numeric-definitions.ts";
import { includeProcessDescendants } from "./portable-edge-process-tree.mjs";
import {
  assertPortableHitArea,
  proveBrowserHitAreaNegative,
} from "./portable-hit-area-proof.mjs";
import {
  attestProfileEndpoint,
  observeProfilePath,
  profilePathEvidence,
  profileProofTimeoutMs,
  proveBrowserPid,
  proveProfileAllocation,
  proveProfilePath,
  runProfileControls,
  waitForProfileEndpoint,
} from "./portable-profile-proof.mjs";

const projectRoot = path.resolve(import.meta.dirname, "..");
const builtHtml = path.join(projectRoot, "Personal-Finance-Planner.html");
const distHtml = path.join(projectRoot, "dist", "index.html");
const pinnedHtml = process.env.PORTABLE_HTML_SHA256;
const pinnedCopies = [];
if (pinnedHtml !== undefined) {
  assert.match(pinnedHtml, /^[a-f0-9]{64}$/u, "expected a pinned HTML SHA-256");
}

function assertPinnedBytes(bytes, label) {
  if (pinnedHtml === undefined) return;
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    pinnedHtml,
    "pinned portable HTML mismatch: " + label,
  );
}

async function verifyPinnedFile(file, label) {
  if (pinnedHtml !== undefined) assertPinnedBytes(await readFile(file), label);
}

async function copyPortableHtml(file, label) {
  await copyFile(builtHtml, file);
  if (pinnedHtml !== undefined) {
    await verifyPinnedFile(file, label);
    pinnedCopies.push({ file, label });
  }
}
const oldCurrentKey = "personal-finance-planner:state:v10";
const handoffKey = "personal-finance-planner:file-handoff:v1";
let storageKey;
const schemaVersion9StorageKey = "personal-finance-planner:state:v9";
const schemaVersion8StorageKey = "personal-finance-planner:state:v8";
const schemaVersion6StorageKey = "personal-finance-planner:state:v6";
const legacyStorageKey = "personal-finance-planner:state:v1";
const routes = [
  ["overview", "総合サマリ"],
  ["payroll", "給与計算"],
  ["take-home", "手取り計算"],
  ["budget", "家計簿"],
  ["investments", "NISA + iDeCo"],
  ["settings", "設定"],
];

let portableRoot;
let profileTrial = 0;
async function launchSystemChromium(directory, onlyChannel, reportExit) {
  const channels = onlyChannel
    ? [onlyChannel]
    : process.env.PORTABLE_BROWSER_CHANNEL
      ? [process.env.PORTABLE_BROWSER_CHANNEL]
      : ["msedge", "chrome"];
  const failures = [];
  for (const channel of channels) {
    const executableSubpath =
      channel === "chrome"
        ? "Google/Chrome/Application/chrome.exe"
        : channel === "msedge"
          ? "Microsoft/Edge/Application/msedge.exe"
          : null;
    if (!executableSubpath)
      throw new Error("Unsupported portable browser channel");
    const bases = [
      process.env.ProgramFiles,
      process.env["ProgramFiles(x86)"],
      process.env.LOCALAPPDATA,
    ];
    const found = await Promise.all(
      bases.filter(Boolean).map(async (base) => {
        const p = path.resolve(base, executableSubpath);
        return await access(p).then(
          () => p,
          () => null,
        );
      }),
    );
    const executable = found.find(Boolean);
    if (!executable) {
      failures.push(channel + ": missing executable");
      continue;
    }
    // On Windows fs.mkdir(...,{recursive:true}) may return an extended path.
    // Build the argument independently; Chrome LevelDB needs ordinary separators.
    assert.match(directory, /^[A-Za-z]:\\/u);
    const parent = path.dirname(directory);
    const canonicalRoot = await realpath(portableRoot);
    const relativeParent = path.relative(portableRoot, parent);
    assert.ok(
      relativeParent !== ".." &&
        !relativeParent.startsWith(".." + path.sep) &&
        !path.isAbsolute(relativeParent),
      "profile parent outside trial root",
    );
    assert.ok(
      (await realpath(parent)) === path.join(canonicalRoot, relativeParent),
      "profile parent redirected",
    );
    try {
      await mkdir(directory);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const expected = await proveProfileAllocation(portableRoot, directory);
    const oldDefault = await lstat(expected).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (oldDefault) await proveProfilePath(expected, expected);
    const trial = path.basename(directory);
    const id = ++profileTrial;
    const started = globalThis.performance.now();
    const report = (details) =>
      console.log(
        "TASK-059 profile " +
          JSON.stringify({
            id,
            trial,
            channel,
            location:
              process.env.GITHUB_ACTIONS === "true"
                ? "windows-ci"
                : "windows-local",
            elapsedMs: Math.round(globalThis.performance.now() - started),
            ...details,
          }),
      );
    const portFile = path.join(directory, "DevToolsActivePort");
    await rm(portFile, { force: true });
    const child = spawn(
      executable,
      [
        "--user-data-dir=" + directory,
        "--remote-debugging-port=0",
        "--remote-debugging-address=127.0.0.1",
        "--no-first-run",
        "--no-default-browser-check",
        ...(channel === "msedge" ? ["--edge-skip-compat-layer-relaunch"] : []),
        "--disable-background-networking",
        ...(process.env.PORTABLE_HEADLESS === "1" ? ["--headless=new"] : []),
        "--hide-scrollbars",
        "about:blank",
      ],
      { windowsHide: true, stdio: "ignore" },
    );
    const done = once(child, "exit");
    void done.catch(() => {});
    let browser;
    let formalClose;
    const close = async () => {
      if (reportExit) {
        formalClose ??= closeR8Edge(
          child,
          done,
          browser,
          directory,
          reportExit,
        );
        return formalClose;
      }
      if (browser) {
        try {
          const session = await browser.newBrowserCDPSession();
          await session.send("Browser.close");
        } catch {
          /* Chrome can disconnect while handling Browser.close. */
        }
      } else if (child.exitCode === null) child.kill();
      const timeout = globalThis.setTimeout(() => {
        if (child.exitCode === null) child.kill();
      }, 6000);
      try {
        await done;
      } finally {
        globalThis.clearTimeout(timeout);
      }
    };
    try {
      const endpoint = await waitForProfileEndpoint({
        read: () => readFile(portFile, "utf8"),
        isRunning: () => child.exitCode === null && child.signalCode === null,
        deadline: globalThis.performance.now() + 20_000,
        report: (reads) =>
          report({ phase: "port-file", reopen: oldDefault !== null, ...reads }),
      });
      // A read-only PID query on the exact per-launch socket precedes
      // Playwright attachment, which can initialize browser context settings.
      const attachDeadline = globalThis.performance.now() + 30_000;
      const remainingAttachTime = () => {
        const remaining = Math.ceil(
          attachDeadline - globalThis.performance.now(),
        );
        assert.ok(remaining > 0, "isolated browser attachment timed out");
        return remaining;
      };
      const attachment = (operation) => {
        const remaining = remainingAttachTime();
        return r8Within(
          operation(),
          remaining,
          "isolated browser attachment timed out",
        );
      };
      await attestProfileEndpoint(endpoint, child.pid);
      assert.equal(
        child.exitCode,
        null,
        "isolated browser exited after attestation",
      );
      assert.equal(
        child.signalCode,
        null,
        "isolated browser terminated after attestation",
      );
      const connection = await chromium.connectOverCDP(endpoint, {
        timeout: remainingAttachTime(),
      });
      const identitySession = await attachment(() =>
        connection.newBrowserCDPSession(),
      );
      try {
        const { processInfo } = await attachment(() =>
          identitySession.send("SystemInfo.getProcessInfo"),
        );
        proveBrowserPid(processInfo, child.pid);
        assert.equal(
          child.exitCode,
          null,
          "isolated browser exited after attachment",
        );
        assert.equal(
          child.signalCode,
          null,
          "isolated browser terminated after attachment",
        );
        browser = connection;
      } finally {
        await attachment(() => identitySession.detach());
      }
      report({
        phase: "connected",
        childPidVerified: true,
        allocatedArgument: true,
        expected: "<isolated>/" + trial + "/Default",
        edge: browser.version(),
      });
      const profile = browser.contexts()[0];
      assert.ok(profile, "isolated default context missing");
      const proof = await profile.newPage();
      try {
        const navigationDeadline = globalThis.performance.now() + 30_000;
        await proof.goto("chrome://version/", { timeout: 30_000 });
        const raw = await observeProfilePath(
          (timeout) => proof.locator("#profile_path").innerText({ timeout }),
          (value) =>
            report({ phase: "sample", ...profilePathEvidence(value, trial) }),
          Math.min(
            navigationDeadline,
            globalThis.performance.now() + profileProofTimeoutMs,
          ),
        );
        await proveProfilePath(raw, expected);
        report({ phase: "accepted", exists: true, sameRealDirectory: true });
      } finally {
        await proof.close();
      }
      await profile.setOffline(true);
      return { browser, profile, channel, close, endpoint, pid: child.pid };
    } catch (error) {
      report({ phase: "rejected" });
      await close();
      throw error;
    }
  }
  throw new Error(
    "No supported isolated Chromium browser could launch.\n" +
      failures.join("\n"),
  );
}

// Only the formal runner asks for Windows process attestation. PID, command
// line and profile path stay in this process and are never put in the evidence.
async function r8EdgeProcesses() {
  const { stdout } = await promisify(execFile)(
    path.join(
      process.env.SystemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    ),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); " +
        "Get-CimInstance Win32_Process -ErrorAction Stop | " +
        "Select-Object ProcessId,ParentProcessId," +
        "@{Name='CreationDate';Expression={if ($null -ne $_.CreationDate) { $_.CreationDate.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture) }}}," +
        "@{Name='Edge';Expression={$_.Name -match '^(msedge.*|crashpad_handler)\\.exe$'}}," +
        "@{Name='CommandLine';Expression={if ($_.Name -match '^(msedge.*|crashpad_handler)\\.exe$') {$_.CommandLine}}} | " +
        "ConvertTo-Json -Compress",
    ],
    { windowsHide: true, timeout: 4000 },
  );
  const rows = stdout.trim() ? JSON.parse(stdout) : [];
  return Array.isArray(rows) ? rows : [rows];
}

// Windows can still list an exited process without its command line. Keep its
// creation time and parent link for descendant checks when signal 0 reports ESRCH.
async function r8CompleteEdgeProcesses(evidence) {
  const attempts = 5;
  for (let attempt = 1; ; attempt++) {
    const all = await r8EdgeProcesses();
    const exited = new Set();
    let incomplete = 0;
    for (const row of all) {
      if (
        !row.Edge ||
        (row.CreationDate && typeof row.CommandLine === "string")
      )
        continue;
      if (row.CreationDate && !r8ProcessExists(row.ProcessId))
        exited.add(row.ProcessId);
      else incomplete++;
    }
    if (incomplete === 0) {
      evidence.exitedInventoryRows += exited.size;
      return { all, exited };
    }
    // Without command lines we cannot rule out a detached profile process.
    if (attempt === attempts)
      throw new Error(
        "Edge process inventory incomplete: " +
          incomplete +
          " process(es) still incomplete after " +
          attempts +
          " attempts",
      );
    evidence.inventoryRetries++;
    await delay(200);
  }
}

// Only the first line: no PID, command line or profile path in the evidence.
function r8Reason(error) {
  return String(error?.message ?? error)
    .split(/\r?\n/u)[0]
    .slice(0, 200);
}

// Signal 0 only asks whether the process exists. Any other answer than
// "no such process" counts as still running.
function r8ProcessExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}

async function closeR8Edge(child, done, browser, directory, report) {
  const evidence = {
    cdp: "not-sent",
    forcedAttempt: false,
    forceAccepted: false,
    exitCode: null,
    signal: null,
    processes: { before: null, observed: null, remaining: null },
    inventoryRetries: 0,
    exitedInventoryRows: 0,
    exitedBeforeInventory: 0,
    preflightFailure: null,
    remainingFailure: null,
    normal: false,
  };
  const profile = path.resolve(directory).toLowerCase();
  const seen = new Map();
  const scan = async (rootPid, cdpPids = []) => {
    const { all, exited } = await r8CompleteEdgeProcesses(evidence);
    const owned = new Set();
    for (const p of all) {
      const command = typeof p.CommandLine === "string" ? p.CommandLine : "";
      const args = command.matchAll(
        /(?:"--(user-data-dir|database)=([^"]+)"|--(user-data-dir|database)="([^"]+)"|--(user-data-dir|database)=([^\s"]+))/giu,
      );
      for (const [, type1, value1, type2, value2, type3, value3] of args) {
        const value = path.resolve(value1 ?? value2 ?? value3).toLowerCase();
        const type = (type1 ?? type2 ?? type3).toLowerCase();
        if (
          type === "user-data-dir"
            ? value === profile
            : value.startsWith(profile + path.sep)
        )
          owned.add(p.ProcessId);
      }
      if (
        p.ProcessId === rootPid ||
        cdpPids.includes(p.ProcessId) ||
        (seen.has(p.ProcessId) && seen.get(p.ProcessId) === p.CreationDate)
      )
        owned.add(p.ProcessId);
    }
    includeProcessDescendants(all, owned);
    // An exited row can conceal ownership when its own parent has disappeared.
    const unattributed = new Set([...exited].filter((pid) => !owned.has(pid)));
    if (unattributed.size > 0) {
      includeProcessDescendants(all, unattributed);
      if ([...unattributed].some((pid) => !exited.has(pid) && !owned.has(pid)))
        throw new Error(
          "Edge process inventory incomplete: ownership of descendant of an exited process unconfirmed",
        );
    }
    for (const p of all) {
      if (!owned.has(p.ProcessId)) continue;
      seen.set(p.ProcessId, p.CreationDate);
    }
    evidence.processes.observed = seen.size;
    for (const pid of exited) owned.delete(pid);
    return owned;
  };
  const force = () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    evidence.forcedAttempt = true;
    try {
      evidence.forceAccepted = child.kill();
    } catch {
      evidence.forceAccepted = false;
    }
  };
  let preflight = false;
  try {
    let session;
    if (browser) {
      try {
        session = await r8Within(browser.newBrowserCDPSession(), 3000);
        const { processInfo } = await r8Within(
          session.send("SystemInfo.getProcessInfo"),
          3000,
        );
        const pids = processInfo.map(({ id }) => id);
        const before = await scan(child.pid, pids);
        evidence.processes.before = before.size;
        // A child can exit between the CDP answer and the Windows query.
        const missing = pids.filter((pid) => !before.has(pid));
        const running = missing.filter(r8ProcessExists);
        evidence.exitedBeforeInventory = missing.length - running.length;
        const failed = [
          !before.has(child.pid) && "browser process not in inventory",
          pids.length === 0 && "CDP reported no process",
          !processInfo.some(
            ({ type, id }) => type === "browser" && id === child.pid,
          ) && "CDP browser process does not match the launched process",
          running.length > 0 && "running CDP process missing from inventory",
        ].filter(Boolean);
        preflight = failed.length === 0;
        if (!preflight) evidence.preflightFailure = failed.join("; ");
      } catch (error) {
        evidence.processes.before = null;
        evidence.preflightFailure = r8Reason(error);
      }
    } else evidence.preflightFailure = "browser was not connected";
    if (session) {
      evidence.cdp = "attempted";
      try {
        await r8Within(session.send("Browser.close"), 3000);
        evidence.cdp = "acknowledged";
      } catch (error) {
        evidence.cdp =
          !browser.isConnected() && /closed|disconnect/iu.test(String(error))
            ? "expected-disconnect"
            : "unconfirmed";
      }
    } else force();
    try {
      [evidence.exitCode, evidence.signal] = await r8Within(done, 6000);
    } catch {
      force();
      try {
        [evidence.exitCode, evidence.signal] = await r8Within(done, 4000);
      } catch {
        /* No observed terminal process status. */
      }
    }
    try {
      const deadline = globalThis.performance.now() + 6000;
      do {
        evidence.processes.remaining = (await scan()).size;
        if (evidence.processes.remaining === 0) break;
        await delay(150);
      } while (globalThis.performance.now() < deadline);
    } catch (error) {
      evidence.processes.remaining = null;
      evidence.remainingFailure = r8Reason(error);
    }
    evidence.normal =
      preflight &&
      ["acknowledged", "expected-disconnect"].includes(evidence.cdp) &&
      !evidence.forcedAttempt &&
      evidence.exitCode === 0 &&
      evidence.signal === null &&
      evidence.processes.remaining === 0;
  } finally {
    // The main portable run does not save the evidence, so print it here.
    if (
      !evidence.normal ||
      evidence.inventoryRetries > 0 ||
      evidence.exitedInventoryRows > 0 ||
      evidence.exitedBeforeInventory > 0
    )
      console.log("R8 Edge exit " + JSON.stringify(evidence));
    report(evidence);
  }
}

async function r8Within(
  promise,
  ms,
  message = "R8 runner observation timed out",
) {
  const timer = new globalThis.AbortController();
  try {
    return await Promise.race([
      promise,
      delay(ms, undefined, { signal: timer.signal }).then(() => {
        throw new Error(message);
      }),
    ]);
  } finally {
    timer.abort();
  }
}

async function r8Open(directory, evidence) {
  evidence.edgeExits ??= [];
  const runtime = await launchSystemChromium(directory, "msedge", (exit) => {
    evidence.edgeExits.push(exit);
  });
  evidence.edge = runtime.browser.version();
  return runtime;
}

async function r8Close(runtime, evidence) {
  if (!runtime) return;
  await runtime.close();
  assert.equal(
    evidence.edgeExits.at(-1)?.normal,
    true,
    "normal exit of all isolated Edge processes was not confirmed",
  );
}

function assertStandaloneMarkup(html) {
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc\s*=/iu);
  assert.doesNotMatch(
    html,
    /<link\b[^>]*\brel\s*=\s*["'](?:stylesheet|modulepreload)["']/iu,
  );
  assert.doesNotMatch(html, /\bimport\s*\(/u);
  assert.doesNotMatch(html, /\b(?:src|href)\s*=\s*["']\/(?!\/)/iu);
  assert.match(html, /<script\b[^>]*>[\s\S]+<\/script>/iu);
  assert.match(html, /<style\b[^>]*>[\s\S]+<\/style>/iu);
}

async function expectRoute(page, standaloneUrl, route, label, decision) {
  if (decision?.reload) await page.reload({ waitUntil: "load" });
  else await page.goto(`${standaloneUrl}#/${route}`, { waitUntil: "load" });
  const fresh = page.getByLabel("運航側の切替記録");
  if (
    (await fresh
      .or(page.getByRole("navigation", { name: "主要画面" }))
      .first()
      .isVisible()) === false
  )
    await fresh
      .or(page.getByRole("navigation", { name: "主要画面" }))
      .first()
      .waitFor();
  const cutoverVisible = await fresh.isVisible();
  decision?.onDecision?.(cutoverVisible);
  if (cutoverVisible) {
    assert.notEqual(
      decision?.create,
      false,
      "normal startup required; cutover not authorized",
    );
    await authorizePortable(
      page,
      "create",
      undefined,
      false,
      decision?.onRecord,
    );
  }
  await page
    .getByRole("heading", { level: 2, name: label, exact: true })
    .waitFor();
  assert.equal(new globalThis.URL(page.url()).hash, `#/${route}`);
}

async function assertContains(locator, expected) {
  await locator.filter({ hasText: expected }).waitFor();
  const text = await locator.textContent();
  assert.ok(
    text?.includes(expected),
    `Expected ${JSON.stringify(text)} to contain ${expected}`,
  );
}

function fileKey(url) {
  const file = new globalThis.URL(url);
  file.hash = file.search = "";
  return `personal-finance-planner:file-state:v1:${file.href}`;
}

function currentStateKey(url) {
  return `personal-finance-planner:monthly:v1:${fileKey(url)}`;
}

// Test-side adapter for the current record. Do not intercept Storage: the
// application must use native reads, writes and Web Locks throughout.

function installStateReader() {
  const prefix = "personal-finance-planner:monthly:v1:";
  const dbName = "personal-finance-planner:portable:v1";
  let current = null;
  let dirty = false;
  const access = async (write, action) => {
    const db = await new Promise((resolve, reject) => {
      const request = globalThis.indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => request.transaction.abort();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        request.error?.name === "AbortError"
          ? resolve(null)
          : reject(request.error);
    });
    if (!db) return null;
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("ledger", write ? "readwrite" : "readonly");
        const store = tx.objectStore("ledger");
        const request = store.get("current");
        let result;
        request.onsuccess = () => {
          result = action(request.result ?? null);
          if (write) store.put(result, "current");
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  };
  globalThis.loadPortableFixture = async () => {
    current = await access(false, (root) => root);
  };
  globalThis.flushPortableFixture = async () => {
    if (dirty) {
      dirty = false;
      await access(true, () => current);
    }
  };
  globalThis.portableRawBytes = (key) => {
    if (key.startsWith(prefix)) {
      const record = current?.paths[key.slice(prefix.length)];
      return record
        ? JSON.stringify({ generation: record.generation, state: record.state })
        : null;
    }
    if (key === "personal-finance-planner:file-handoff:v1")
      return current?.receipt
        ? JSON.stringify(current.receipt)
        : globalThis.localStorage.getItem(key);
    return globalThis.localStorage.getItem(key);
  };
  globalThis.portableStateBytes = (key) => {
    const bytes = globalThis.portableRawBytes(key);
    return bytes !== null && key.startsWith(prefix)
      ? JSON.parse(bytes).state
      : bytes;
  };
  globalThis.seedPortableState = (key, state) => {
    if (!key.startsWith(prefix) || !current)
      throw new Error("fixture needs a current save key");
    const path = key.slice(prefix.length);
    current.paths[path] = {
      state,
      generation: (current.paths[path]?.generation ?? 0) + 1,
    };
    current.revision += 1;
    dirty = true;
  };
  globalThis.portableRootRead = () => access(false, (root) => root);
  globalThis.portableRootWrite = (root) => access(true, () => root);
}

async function readRaw(page, key) {
  return evaluateAfterWrites(
    page,
    (name) => globalThis.portableRawBytes(name),
    key,
  );
}

async function authorizePortable(
  page,
  mode,
  archive,
  readyOnly = false,
  onRecord,
) {
  await page.getByText("運航側の切替記録", { exact: true }).waitFor();
  const entry = fileKey(page.url());
  const challenge = await page
    .locator("#portable-cutover-challenge")
    .textContent();
  const source = await page.evaluate(() =>
    Object.fromEntries(
      Object.keys(globalThis.localStorage)
        .filter((key) =>
          /^personal-finance-planner:(state:v\d+|file-handoff:v1$|file-state:v1:|monthly:v1:personal-finance-planner:file-state:v1:)/u.test(
            key,
          ),
        )
        .sort()
        .map((key) => [key, globalThis.localStorage.getItem(key)]),
    ),
  );
  const record = {
    format: "personal-finance-planner:cutover-record:v1",
    mode,
    entry,
    challenge,
    region: "synthetic-" + globalThis.crypto.randomUUID(),
    issuedAt: "2026-12-06T00:00:00.000Z",
    sha256: createHash("sha256")
      .update(archive ?? JSON.stringify(source))
      .digest("hex"),
  };
  onRecord?.(record);
  const getFile = (name, text) => ({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(text),
  });
  await page
    .getByLabel("運航側の切替記録")
    .setInputFiles(getFile("cutover.json", JSON.stringify(record)));
  if (archive)
    await page
      .getByLabel("完全復旧用アーカイブ（復旧の場合のみ）")
      .setInputFiles(getFile("archive.json", archive));
  await page.getByRole("button", { name: "切替記録・保全を検証" }).click();
  await page.getByText("切替候補を検証しました。", { exact: false }).waitFor();
  await page.getByRole("checkbox", { name: /確認した専用領域/ }).check();
  if (readyOnly) return;
  await page.getByRole("button", { name: "確認して切り替える" }).click();
  if (mode === "restore") {
    await page.getByRole("heading", { name: "完全復旧の照合" }).waitFor();
    return;
  }
  await page
    .getByRole("link", { name: "総合サマリ", exact: true })
    .or(page.getByRole("button", { name: "この場所に引き継ぐ" }))
    .first()
    .waitFor();
}

// Reset only synthetic state inside the disposable regression context. The
// application must have no connection while this test helper removes the DB.
async function resetForLegacy(page, url) {
  const inert = new globalThis.URL("fixture.html", url).href;
  await page.goto(inert);
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = globalThis.indexedDB.deleteDatabase(
          "personal-finance-planner:portable:v1",
        );
        req.onsuccess = resolve;
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error("fixture database blocked"));
      }),
  );
  await page.goto(url, { waitUntil: "load" });
  await authorizePortable(page, "migrate");
}

async function confirmHandoff(page) {
  const confirm = page.getByRole("button", {
    name: "この場所に引き継ぐ",
    exact: true,
  });
  await confirm.click();
  const alert = page.getByRole("alert");
  await page
    .getByRole("navigation", { name: "主要画面" })
    .or(alert)
    .first()
    .waitFor();
  if (await confirm.count()) assert.fail(await alert.first().textContent());
}

async function readEffective(page, destination) {
  const bytes = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    destination,
  );
  if (bytes !== null) return bytes;
  const receipt = JSON.parse(await readRaw(page, handoffKey));
  assert.equal(
    `personal-finance-planner:monthly:v1:${receipt.destination}`,
    destination,
  );
  return receipt.backupJson;
}

async function addExpense(page, values) {
  const section = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "費目管理" }) });
  const form = section.locator("form.expense-form").first();
  await form.getByLabel("費目カテゴリ").selectOption({ label: "生活費" });
  await form.getByLabel("用途").fill(values.purpose);
  await form
    .getByLabel("1回あたり出費", { exact: true })
    .fill(String(values.amount));
  await form.getByLabel("周期値", { exact: true }).fill(String(values.cycle));
  await form.getByLabel("周期単位").selectOption(values.unit);
  await form
    .getByLabel("周期内回数", { exact: true })
    .fill(String(values.occurrences));
  await form.getByLabel("費目範囲").selectOption(values.scope);
  await form.getByRole("button", { name: "費目を追加" }).click();
  await waitForWrites(page);
}

async function testFileHandoff(browser, directory, observe, channel) {
  const locations = [];
  for (const side of ["A 分離", "B 分離"]) {
    const folder = path.join(directory, side);
    await mkdir(folder);
    const filename = path.join(folder, "index.html");
    await copyPortableHtml(filename, "handoff " + side);
    assert.deepEqual(await readFile(filename), await readFile(builtHtml));
    assert.deepEqual(await readdir(folder), ["index.html"]);
    locations.push(pathToFileURL(filename).href);
  }
  const [aUrl, bUrl] = locations;
  const aKey = currentStateKey(aUrl);
  const bKey = currentStateKey(bUrl);
  const aDestination = fileKey(aUrl);
  const bDestination = fileKey(bUrl);
  assert.notEqual(aKey, bKey);
  const withContext = async (action) => {
    const context = await browser.newContext({
      acceptDownloads: true,
      offline: true,
    });
    try {
      const newPage = async (url) => {
        const page = await context.newPage();
        page.setDefaultNavigationTimeout(90_000);
        await observe(page, url);
        return page;
      };
      await action(newPage);
    } finally {
      await context.close();
    }
  };
  const confirm = (page) =>
    page.getByRole("button", { name: "この場所に引き継ぐ", exact: true });
  const heading = (page, name) =>
    page.getByRole("heading", { level: 4, name, exact: true });
  const snapshot = (page) =>
    Promise.all(
      [oldCurrentKey, aKey, bKey, handoffKey].map((key) => readRaw(page, key)),
    );
  const budgetUrl = (url) => url + "#/budget";
  const loadBudget = async (page, url) => {
    await page.goto(budgetUrl(url), { waitUntil: "load" });
    assert.equal(page.url(), budgetUrl(url));
  };
  const saveFixture = async (page, url, suffix, amount) => {
    await expectRoute(page, url, "budget", "家計簿");
    await page.getByLabel("カテゴリ名").fill("生活費");
    await page
      .getByRole("button", { name: "カテゴリを追加", exact: true })
      .click();
    await addExpense(page, {
      purpose: "合成費目" + suffix,
      amount,
      cycle: 1,
      unit: "month",
      occurrences: 1,
      scope: "self",
    });
    await heading(page, "合成費目" + suffix).waitFor();
    await expectRoute(page, url, "settings", "設定");
    const name = page.getByLabel("本人の表示名", { exact: true });
    await name.fill("合成" + suffix);
    await name
      .locator("xpath=ancestor::form")
      .getByRole("button", { name: "表示名を保存" })
      .click();
    await page.getByText("人物設定を保存しました。", { exact: true }).waitFor();
  };

  const backupPath = path.join(directory, "actual-backup.json");
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
  let legacyBytes;
  let handoffBackupDigest;
  await withContext(async (newPage) => {
    const a = await newPage(aUrl);
    const b = await newPage(bUrl);
    assert.equal(a.context(), b.context());
    await saveFixture(a, aUrl, "A", 1234);
    assert.equal(await confirm(a).count(), 0);
    await expectRoute(b, bUrl, "budget", "家計簿");
    assert.equal(await confirm(b).count(), 0);
    assert.equal(await heading(b, "合成費目A").count(), 0);
    await saveFixture(b, bUrl, "B", 5678);

    const beforeExport = JSON.parse(await readEffective(a, aKey));
    const [download] = await Promise.all([
      a.waitForEvent("download"),
      a
        .getByRole("button", { name: "JSONバックアップを保存", exact: true })
        .click(),
    ]);
    await download.saveAs(backupPath);
    legacyBytes = await readFile(backupPath, "utf8");
    assert.deepEqual(JSON.parse(legacyBytes), beforeExport);
    assert.equal(beforeExport.budget.items[0].amountYen, 1234);
    await a
      .getByText("JSONバックアップを保存しました。", { exact: true })
      .waitFor();
    const aAfterExport = await readRaw(a, aKey);
    const bBefore = await readRaw(b, bKey);
    assert.notEqual(bBefore, aAfterExport);
    const choose = async () => {
      await b.locator('input[name="backup-import"]').setInputFiles(backupPath);
      await assertContains(b.locator(".import-preview"), "合成A");
      assert.equal(await readRaw(b, bKey), bBefore);
    };
    await choose();
    await b
      .getByRole("button", { name: "復元をキャンセル", exact: true })
      .click();
    await b.getByText("復元をキャンセルしました。", { exact: true }).waitFor();
    await b.reload();
    assert.equal(await b.getByLabel("本人の表示名").inputValue(), "合成B");
    assert.equal(await readRaw(b, bKey), bBefore);
    await choose();
    await b.getByRole("button", { name: "確認して復元", exact: true }).click();
    await b
      .getByText("バックアップを復元しました。", { exact: true })
      .waitFor();
    await b.reload();
    assert.deepEqual(JSON.parse(await readEffective(b, bKey)), beforeExport);
    await expectRoute(b, bUrl, "budget", "家計簿");
    await assertContains(
      heading(b, "合成費目A").locator(".."),
      "月換算：1,234円",
    );
    assert.equal(await heading(b, "合成費目B").count(), 0);
    await a.reload();
    assert.equal(await readRaw(a, aKey), aAfterExport);
    assert.equal(await a.getByLabel("本人の表示名").inputValue(), "合成A");
  });
  assert.ok(legacyBytes);

  // Seed only the old, unscoped location. No target or receipt exists yet.
  const seed = async (page, url) => {
    await page.goto(url, { waitUntil: "load" });
    assert.deepEqual(await snapshot(page), [null, null, null, null]);
    await page.evaluate(
      ([key, bytes]) => globalThis.localStorage.setItem(key, bytes),
      [oldCurrentKey, legacyBytes],
    );
    await page.reload({ waitUntil: "load" });
    await authorizePortable(page, "migrate");
  };
  const openOffer = async (page, url) => {
    await loadBudget(page, url);
    await confirm(page).waitFor();
    await page.getByText(url, { exact: true }).waitFor();
    assert.equal(await heading(page, "合成費目A").count(), 0);
  };

  await withContext(async (newPage) => {
    const page = await newPage(aUrl);
    const inherited = JSON.parse(legacyBytes);
    inherited.activeRoute = "settings";
    const self = inherited.members.find((member) => member.role === "self");
    assert.ok(self);
    const base = Buffer.byteLength(JSON.stringify(inherited, null, 2));
    self.displayName += "a".repeat(1_000_001 - base);
    const compact = JSON.stringify(inherited);
    assert.ok(Buffer.byteLength(compact) <= 1_000_000);
    assert.equal(
      Buffer.byteLength(JSON.stringify(inherited, null, 2)),
      1_000_001,
    );

    await page.goto(aUrl + "#/settings", { waitUntil: "load" });
    assert.deepEqual(await snapshot(page), [null, null, null, null]);
    await page.evaluate(
      ([key, bytes]) => globalThis.localStorage.setItem(key, bytes),
      [oldCurrentKey, compact],
    );
    await page.reload({ waitUntil: "load" });
    await authorizePortable(page, "migrate");
    await confirmHandoff(page);

    const settings = page.getByRole("heading", { name: "設定", level: 2 });
    await settings.waitFor();
    await page.reload();
    await settings.waitFor();
    assert.equal(await confirm(page).count(), 0);
    const saved = await snapshot(page);
    assert.equal(saved[0], compact);
    assert.equal(saved[2], null);
    assert.ok(saved[3]);
    const receipt = JSON.parse(saved[3]);
    assert.equal(receipt.destination, aDestination);
    assert.ok(Buffer.byteLength(receipt.backupJson) <= 1_000_000);
    assert.deepEqual(JSON.parse(receipt.backupJson), inherited);
    assert.deepEqual(JSON.parse(await readEffective(page, aKey)), inherited);

    let downloads = 0;
    page.on("download", () => {
      downloads++;
    });
    const limit = "復元可能なバックアップの容量上限を超えています。";
    await page
      .getByRole("button", { name: "JSONバックアップを保存", exact: true })
      .click();
    await assertContains(page.getByRole("alert"), limit);
    assert.deepEqual(await snapshot(page), saved);

    // Clear the export error before checking the independent restore error.
    await page.reload();
    await settings.waitFor();
    await page.locator('input[name="backup-import"]').setInputFiles({
      name: "synthetic-handoff.json",
      mimeType: "application/json",
      buffer: Buffer.from(receipt.backupJson),
    });
    await assertContains(page.getByRole("alert"), limit);
    assert.equal(await page.locator(".import-preview").count(), 0);
    assert.equal(downloads, 0);
    assert.deepEqual(await snapshot(page), saved);
  });

  await withContext(async (newPage) => {
    const a = await newPage(aUrl);
    const b = await newPage(bUrl);
    assert.equal(a.context(), b.context());
    await seed(a, aUrl);
    await openOffer(a, aUrl);
    await openOffer(b, bUrl);
    const prior = await snapshot(a);
    await b
      .getByRole("button", { name: "引き継ぎをキャンセル", exact: true })
      .click();
    await b.getByText(/引き継ぎをキャンセルしました/u).waitFor();
    assert.deepEqual(await snapshot(b), prior);
    // Both tabs were offered the same snapshot. Only A may consume it.
    await confirmHandoff(a);
    await heading(a, "合成費目A").waitFor();
    const after = await snapshot(a);
    assert.equal(after[0], legacyBytes);
    assert.equal(after[2], null);
    const receipt = JSON.parse(after[3]);
    assert.equal(receipt.destination, aDestination);
    assert.deepEqual(JSON.parse(receipt.backupJson), JSON.parse(legacyBytes));

    await confirm(b).click();
    await assertContains(b.getByRole("alert"), "別のタブ");
    assert.deepEqual(await snapshot(b), after);
    await b.reload();
    await b.getByRole("heading", { name: "家計簿", level: 2 }).waitFor();
    assert.equal(await confirm(b).count(), 0);
    assert.equal(await heading(b, "合成費目A").count(), 0);
    await a.reload();
    await heading(a, "合成費目A").waitFor();
    assert.equal(await confirm(a).count(), 0);
    await expectRoute(a, aUrl, "settings", "設定");
    const [recovery] = await Promise.all([
      a.waitForEvent("download"),
      a
        .getByRole("button", {
          name: "引き継ぎ時のバックアップを保存",
          exact: true,
        })
        .click(),
    ]);
    const recoveryPath = path.join(directory, "actual-handoff-backup.json");
    await recovery.saveAs(recoveryPath);
    assert.equal(await readFile(recoveryPath, "utf8"), receipt.backupJson);
    handoffBackupDigest = digest(await readFile(recoveryPath));
    // The downloaded automatic backup must also pass the real restore UI.
    await expectRoute(b, bUrl, "settings", "設定");
    const bBefore = await readRaw(b, bKey);
    await b.locator('input[name="backup-import"]').setInputFiles(recoveryPath);
    await assertContains(b.locator(".import-preview"), "合成A");
    await b.getByRole("button", { name: "復元をキャンセル" }).click();
    await b.getByText("復元をキャンセルしました。", { exact: true }).waitFor();
    assert.equal(await readRaw(b, bKey), bBefore);
    const aBeforeRestore = await snapshot(a);
    await b.locator('input[name="backup-import"]').setInputFiles(recoveryPath);
    await assertContains(b.locator(".import-preview"), "合成A");
    await b.getByRole("button", { name: "確認して復元", exact: true }).click();
    await b
      .getByText("バックアップを復元しました。", { exact: true })
      .waitFor();
    await b.reload();
    assert.deepEqual(
      JSON.parse(await readEffective(b, bKey)),
      JSON.parse(receipt.backupJson),
    );
    const aAfterRestore = await snapshot(a);
    assert.equal(aAfterRestore[0], aBeforeRestore[0]);
    assert.equal(aAfterRestore[1], aBeforeRestore[1]);
    assert.equal(aAfterRestore[3], aBeforeRestore[3]);
  });

  await withContext(async (newPage) => {
    const a = await newPage(aUrl);
    const b = await newPage(bUrl);
    await seed(a, aUrl);
    await openOffer(a, aUrl);
    await openOffer(b, bUrl);
    await Promise.all([confirm(a).click(), confirm(b).click()]);
    for (const page of [a, b]) {
      await page
        .getByRole("navigation", { name: "主要画面" })
        .or(page.getByRole("alert"))
        .first()
        .waitFor();
    }
    const after = await snapshot(a);
    assert.equal(after[0], legacyBytes);
    const destination = JSON.parse(after[3]).destination;
    assert.ok(destination === aDestination || destination === bDestination);
    const [winner, loser, loserKey] =
      destination === aDestination ? [a, b, bKey] : [b, a, aKey];
    await heading(winner, "合成費目A").waitFor();
    await assertContains(loser.getByRole("alert"), "別のタブ");
    assert.equal(await readRaw(loser, loserKey), null);
  });

  await withContext(async (newPage) => {
    const first = await newPage(aUrl);
    const stale = await newPage(aUrl);
    await seed(first, aUrl);
    await openOffer(first, aUrl);
    await openOffer(stale, aUrl);
    await first
      .getByRole("button", { name: "旧データを使わずに始める" })
      .click();
    await saveFixture(first, aUrl, "既存", 90);
    const before = await snapshot(first);
    await confirm(stale).click();
    await assertContains(stale.getByRole("alert"), "別のタブ");
    assert.deepEqual(await snapshot(stale), before);
  });

  await withContext(async (newPage) => {
    const a = await newPage(aUrl);
    await seed(a, aUrl);
    await openOffer(a, aUrl);
    await a.evaluate(() => {
      const native = globalThis.IDBObjectStore.prototype.put;
      globalThis.IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "ledger")
          throw new globalThis.DOMException(
            "synthetic capacity refusal",
            "QuotaExceededError",
          );
        return native.apply(this, args);
      };
      globalThis.restorePut = () => {
        globalThis.IDBObjectStore.prototype.put = native;
      };
    });
    const before = await snapshot(a);
    await confirm(a).click();
    await a.getByRole("alert").waitFor();
    assert.deepEqual(await snapshot(a), before);
    await a.evaluate(() => globalThis.restorePut());
    await a.reload();
    await confirmHandoff(a);
    await heading(a, "合成費目A").waitFor();
  });

  await withContext(async (newPage) => {
    const a = await newPage(aUrl);
    const pending = await newPage(bUrl);
    await seed(a, aUrl);
    await openOffer(a, aUrl);
    await openOffer(pending, bUrl);
    const before = await snapshot(a);
    await a.evaluate(() => {
      void globalThis.navigator.locks.request(
        "personal-finance-planner:file-write:v1",
        () =>
          new Promise((release) => {
            globalThis.releaseTestLock = release;
          }),
      );
    });
    await a.waitForFunction(
      () => typeof globalThis.releaseTestLock === "function",
    );
    await confirm(pending).click();
    assert.equal(await confirm(pending).isDisabled(), true);
    await pending.close();
    await a.evaluate(() => globalThis.releaseTestLock());
    await a.evaluate(() =>
      globalThis.navigator.locks.request(
        "personal-finance-planner:file-write:v1",
        () => undefined,
      ),
    );
    assert.deepEqual(await snapshot(a), before);
    await confirmHandoff(a);
    await heading(a, "合成費目A").waitFor();
  });

  await withContext(async (newPage) => {
    const a = await newPage(aUrl);
    await seed(a, aUrl);
    await openOffer(a, aUrl);
    const rootBefore = await a.evaluate(() => globalThis.portableRootRead());
    await a.evaluate(
      (k) => globalThis.localStorage.setItem(k, "synthetic stale old bytes"),
      oldCurrentKey,
    );
    await confirm(a).click();
    await assertContains(a.getByRole("alert"), "旧データが変更されました");
    assert.equal(
      await a.getByRole("navigation", { name: "主要画面" }).count(),
      0,
    );
    assert.deepEqual(
      await a.evaluate(() => globalThis.portableRootRead()),
      rootBefore,
    );
  });

  const cutover = await launchSystemChromium(
    path.join(directory, "r5-cutover"),
    channel,
  );
  try {
    const openCutoverTab = async (url) => {
      const page = await cutover.profile.newPage();
      await observe(page, url);
      await page.addInitScript(() => {
        globalThis.cutoverWrites = [];
        const prototype = globalThis.IDBObjectStore.prototype;
        for (const method of ["add", "put"]) {
          const original = prototype[method];
          prototype[method] = function (...args) {
            const request = original.apply(this, args);
            globalThis.cutoverWrites.push(method);
            return request;
          };
        }
      });
      await page.goto(url);
      return page;
    };
    const [a, b] = await Promise.all([aUrl, bUrl].map(openCutoverTab));
    await Promise.all([
      authorizePortable(a, "create", undefined, true),
      authorizePortable(b, "create", undefined, true),
    ]);
    const click = (page) =>
      page.getByRole("button", { name: "確認して切り替える" }).click();
    await Promise.all([click(a), click(b)]);
    const end = async (page) => {
      const main = page.getByRole("navigation", { name: "主要画面" });
      const rejected = page.getByRole("alert").filter({ hasText: "別のタブ" });
      await main.or(rejected).first().waitFor();
      return (await main.count()) ? "committed" : "refused";
    };
    const outcomes = await Promise.all([end(a), end(b)]);
    assert.deepEqual([...outcomes].sort(), ["committed", "refused"]);
    const [winner, loser] = outcomes[0] === "committed" ? [a, b] : [b, a];
    const winnerUrl = outcomes[0] === "committed" ? aUrl : bUrl;
    const winnerWrites = await winner.evaluate(() => globalThis.cutoverWrites);
    const loserWrites = await loser.evaluate(() => globalThis.cutoverWrites);
    assert.equal(winnerWrites.length, 1);
    assert.deepEqual(loserWrites, []);

    const root = await winner.evaluate(() => globalThis.portableRootRead());
    assert.deepEqual(
      await loser.evaluate(() => globalThis.portableRootRead()),
      root,
    );
    assert.equal(root.entry, fileKey(winnerUrl));
    assert.equal(root.revision, 1);
    assert.deepEqual(root.paths, {});

    await Promise.all([a.close(), b.close()]);
    const reopened = await cutover.profile.newPage();
    await observe(reopened, winnerUrl);
    await reopened.goto(winnerUrl);
    await reopened.getByRole("navigation", { name: "主要画面" }).waitFor();
    assert.deepEqual(
      await reopened.evaluate(() => globalThis.portableRootRead()),
      root,
    );
  } finally {
    await cutover.close();
  }

  for (const mode of ["abort-after-put", "commit-before-display"])
    await withContext(async (newPage) => {
      const a = await newPage(aUrl);
      await seed(a, aUrl);
      await openOffer(a, aUrl);
      const before = await a.evaluate(() => globalThis.portableRootRead());
      await a.evaluate((mode) => {
        const original = globalThis.IDBObjectStore.prototype.put;
        globalThis.IDBObjectStore.prototype.put = function (root, ...args) {
          const request = original.call(this, root, ...args);
          if (this.name === "ledger" && root.receipt) {
            if (mode === "abort-after-put") this.transaction.abort();
            else
              this.transaction.oncomplete = () => {
                globalThis.committedWithoutDisplay = root;
              };
          }
          return request;
        };
      }, mode);
      await confirm(a).click();
      if (mode === "abort-after-put") await a.getByRole("alert").waitFor();
      else
        await a.waitForFunction(() =>
          Boolean(globalThis.committedWithoutDisplay),
        );
      assert.equal(
        await a.getByRole("navigation", { name: "主要画面" }).count(),
        0,
      );
      const durable =
        mode === "commit-before-display"
          ? await a.evaluate(() => globalThis.committedWithoutDisplay)
          : null;
      await a.close();
      const again = await newPage(aUrl);
      await again.goto(aUrl + "#/" + JSON.parse(legacyBytes).activeRoute, {
        waitUntil: "load",
      });
      if (mode === "abort-after-put") {
        await confirm(again).waitFor();
        assert.deepEqual(
          await again.evaluate(() => globalThis.portableRootRead()),
          before,
        );
      } else {
        await again.getByRole("navigation", { name: "主要画面" }).waitFor();
        const after = await again.evaluate(() => globalThis.portableRootRead());
        assert.deepEqual(after, durable);
        assert.equal(after.receipt.destination, aDestination);
        assert.deepEqual(
          JSON.parse(after.receipt.backupJson),
          JSON.parse(legacyBytes),
        );
        assert.equal(after.paths[aDestination].generation, 1);
        assert.equal(after.revision, before.revision + 1);
        assert.equal(await confirm(again).count(), 0);
      }
    });

  await withContext(async (newPage) => {
    const a = await newPage(aUrl),
      b = await newPage(bUrl);
    await expectRoute(a, aUrl, "overview", "総合サマリ");
    await expectRoute(b, bUrl, "overview", "総合サマリ");
    await a.evaluate(
      ([k, v]) => globalThis.localStorage.setItem(k, v),
      [oldCurrentKey, legacyBytes],
    );
    for (const p of [a, b]) {
      await p.reload();
      await p
        .getByRole("heading", { name: "旧版で変更がありました" })
        .waitFor();
    }
    await a
      .getByRole("checkbox", {
        name: "旧版を閉じ、退避と差分確認を済ませました",
      })
      .check();
    await a.getByRole("button", { name: "新版の履歴を保持して再開" }).click();
    await a
      .getByRole("heading", { name: "旧版で変更がありました" })
      .waitFor({ state: "hidden" });
    await b.reload();
    await b.getByRole("heading", { name: "旧版で変更がありました" }).waitFor();
    assert.equal(
      Object.keys((await a.evaluate(() => globalThis.portableRootRead())).paths)
        .length,
      0,
    );
  });

  // A queued route write must not publish a route the user already left.
  await withContext(async (newPage) => {
    const a = await newPage(aUrl);
    const blocker = await newPage(bUrl);
    await expectRoute(a, aUrl, "overview", "総合サマリ");
    await expectRoute(blocker, bUrl, "overview", "総合サマリ");
    const before = await snapshot(a);
    await blocker.evaluate(() => {
      void globalThis.navigator.locks.request(
        "personal-finance-planner:file-write:v1",
        () =>
          new Promise((release) => {
            globalThis.releaseTestLock = release;
          }),
      );
    });
    await blocker.waitForFunction(
      () => typeof globalThis.releaseTestLock === "function",
    );
    await a.goto(budgetUrl(aUrl));
    await blocker.waitForFunction(async () =>
      (await globalThis.navigator.locks.query()).pending.some(
        (pending) => pending.name === "personal-finance-planner:file-write:v1",
      ),
    );
    await a.goto(aUrl + "#/overview");
    await blocker.evaluate(() => globalThis.releaseTestLock());
    await waitForWrites(a);
    assert.equal(a.url(), aUrl + "#/overview");
    assert.equal(
      await a.getByRole("heading", { level: 2 }).textContent(),
      "総合サマリ",
    );
    assert.deepEqual(await snapshot(a), before);
  });
  return {
    backupSha256: digest(legacyBytes),
    handoffBackupDigest,
    legacyBytes,
  };
}

async function testTransactionalFile(directory, channel, observe, legacyBytes) {
  const fs = path.join(directory, "r5-files");
  await mkdir(fs);
  const files = ["A", "B"].map((side) => path.join(fs, side + ".html"));
  for (const name of files)
    await copyPortableHtml(name, "transaction " + path.basename(name));
  const urls = files.map((name) => pathToFileURL(name).href);
  const lock = "personal-finance-planner:file-write:v1";
  const confirm = (page) =>
    page.getByRole("button", { name: "この場所に引き継ぐ", exact: true });
  const race = (page, instrument) =>
    page.addInitScript(
      ({ instrument, lock }) => {
        if (!instrument) return;
        globalThis.handoffEvents = [];
        globalThis.document.addEventListener(
          "click",
          (event) => {
            if (event.target.textContent === "この場所に引き継ぐ")
              globalThis.handoffEvents.push("click");
          },
          true,
        );
        const original = globalThis.IDBObjectStore.prototype.put;
        globalThis.IDBObjectStore.prototype.put = function (...args) {
          if (this.name === "ledger") {
            globalThis.handoffEvents.push("write");
            this.transaction.addEventListener(
              "complete",
              () => globalThis.handoffEvents.push("commit"),
              { once: true },
            );
          }
          return original.apply(this, args);
        };
        new globalThis.MutationObserver(() => {
          if (
            globalThis.document.querySelector('nav[aria-label="主要画面"]') &&
            !globalThis.handoffEvents.includes("main")
          )
            globalThis.handoffEvents.push("main");
          if (
            Array.from(
              globalThis.document.querySelectorAll('[role="alert"]'),
            ).some((el) => el.textContent.includes("別のタブ")) &&
            !globalThis.handoffEvents.includes("refused")
          )
            globalThis.handoffEvents.push("refused");
        }).observe(globalThis.document, { childList: true, subtree: true });
        globalThis.handoffPending = async () =>
          (await globalThis.navigator.locks.query()).pending.filter(
            (item) => item.name === lock,
          ).length;
      },
      { instrument, lock },
    );
  const open = async (
    context,
    url,
    instrument = true,
    maskStaleReceipt = false,
  ) => {
    const page = await context.newPage();
    await observe(page, url.split("#")[0]);
    await race(page, instrument);
    if (maskStaleReceipt)
      await page.addInitScript((receipt) => {
        const native = globalThis.Storage.prototype.getItem;
        globalThis.Storage.prototype.getItem = function (key) {
          return key === receipt ? null : native.call(this, key);
        };
      }, handoffKey);
    await page.goto(url, { waitUntil: "load" });
    return page;
  };
  const main = (page) => page.getByRole("navigation", { name: "主要画面" });
  const waitMain = async (page) => {
    await main(page).waitFor();
    await waitForWrites(page);
  };
  const readRoot = (page) => page.evaluate(() => globalThis.portableRootRead());
  const saveArchive = async (page) => {
    await expectRoute(page, page.url().split("#")[0], "settings", "設定");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "完全復旧用アーカイブを保存" }).click(),
    ]);
    return readFile(await download.path(), "utf8");
  };
  const result = [];
  let restoreSample;
  for (const same of [true, false])
    for (const order of [
      "overlap-1",
      "overlap-2",
      "overlap-3",
      "A-first",
      "B-first",
    ]) {
      const profile = path.join(directory, "r5-" + same + "-" + order);
      const {
        profile: context,
        close,
        browser,
      } = await launchSystemChromium(profile, channel);
      try {
        const a = await open(context, urls[0]);
        await a.getByLabel("運航側の切替記録").waitFor();
        await a.evaluate(
          ([key, value]) => {
            globalThis.localStorage.setItem(key, value);
            globalThis.localStorage.setItem("unrelated-synthetic-key", "keep");
          },
          [oldCurrentKey, legacyBytes],
        );
        await authorizePortable(a, "migrate");
        await confirm(a).waitFor();
        const b = await open(
          context,
          same ? urls[0] : urls[1],
          true,
          order === "A-first",
        );
        await confirm(b).waitFor();
        for (const page of [a, b]) {
          assert.equal(
            await page.evaluate(
              (key) => globalThis.localStorage.getItem(key),
              oldCurrentKey,
            ),
            legacyBytes,
          );
          await page.evaluate(() => {
            globalThis.handoffEvents.length = 0;
          });
        }
        const prior = await readRoot(a);
        assert.equal(prior.receipt, null);
        assert.equal(Object.keys(prior.paths).length, 0);
        if (order.startsWith("overlap")) {
          await a.evaluate((name) => {
            void globalThis.navigator.locks.request(
              name,
              () =>
                new Promise((release) => {
                  globalThis.releaseR5 = release;
                }),
            );
          }, lock);
          await a.waitForFunction(
            () => typeof globalThis.releaseR5 === "function",
          );
          await Promise.all([confirm(a).click(), confirm(b).click()]);
          await a.waitForFunction(
            async () => (await globalThis.handoffPending()) === 2,
          );
          await a.evaluate(() => globalThis.releaseR5());
        } else {
          const [first, second] = order === "A-first" ? [a, b] : [b, a];
          await confirm(first).click();
          await waitMain(first);
          await confirm(second).click();
        }
        for (const page of [a, b])
          await main(page).or(page.getByRole("alert")).first().waitFor();
        const winners = (
          await Promise.all(
            [a, b].map(async (page) => ({
              page,
              shown: await main(page).isVisible(),
            })),
          )
        ).filter((x) => x.shown);
        assert.equal(winners.length, 1);
        const winner = winners[0].page;
        const loser = winner === a ? b : a;
        if (order === "A-first") assert.equal(winner, a);
        if (order === "B-first") assert.equal(winner, b);
        await assertContains(loser.getByRole("alert"), "別のタブ");
        assert.equal(await confirm(loser).isDisabled(), true);
        assert.equal(await main(loser).count(), 0);
        const sequence = await Promise.all(
          [a, b].map((page) => page.evaluate(() => globalThis.handoffEvents)),
        );
        const fail = sequence[loser === a ? 0 : 1];
        assert.deepEqual(fail, ["click", "refused"]);
        const pass = sequence[winner === a ? 0 : 1];
        assert.equal(pass[0], "click");
        assert.ok(
          pass.indexOf("write") > 0 &&
            pass.indexOf("commit") > pass.indexOf("write") &&
            pass.indexOf("main") > pass.indexOf("commit"),
        );
        const after = await readRoot(winner);
        const dest = fileKey(winner.url());
        assert.equal(after.receipt.destination, dest);
        assert.equal(Object.keys(after.paths).length, 1);
        assert.deepEqual(
          JSON.parse(after.receipt.backupJson),
          JSON.parse(legacyBytes),
        );
        assert.equal(
          await loser.evaluate(
            (key) => globalThis.localStorage.getItem(key),
            oldCurrentKey,
          ),
          legacyBytes,
        );
        assert.equal(
          await loser.evaluate(() =>
            globalThis.localStorage.getItem("unrelated-synthetic-key"),
          ),
          "keep",
        );
        assert.equal(
          await loser.evaluate(
            (key) => globalThis.localStorage.getItem(key),
            handoffKey,
          ),
          null,
        );
        await expectRoute(
          winner,
          winner.url().split("#")[0],
          "settings",
          "設定",
        );
        await winner
          .getByLabel("本人の表示名", { exact: true })
          .fill("R5 合成変更");
        await winner
          .getByRole("button", { name: "表示名を保存" })
          .first()
          .click();
        await waitForWrites(winner);
        await winner.reload();
        assert.equal(
          await winner.getByLabel("本人の表示名", { exact: true }).inputValue(),
          "R5 合成変更",
        );
        const saved = await readRoot(winner);
        assert.ok(saved.paths[dest].generation > after.paths[dest].generation);
        assert.equal(saved.receipt.backupJson, after.receipt.backupJson);
        if (same) await loser.goto(loser.url().split("#")[0] + "#/settings");
        await loser.reload();
        await waitMain(loser);
        assert.equal(await confirm(loser).count(), 0);
        if (same)
          assert.equal(
            await readEffective(loser, currentStateKey(loser.url())),
            saved.paths[dest].state,
          );
        else
          assert.equal(
            (await readRoot(loser)).paths[fileKey(loser.url())],
            undefined,
          );
        if (!same && order === "B-first") {
          const archive = await saveArchive(winner);
          restoreSample = {
            profile,
            url: winner.url().split("#")[0],
            archive,
            saved: await readRoot(winner),
          };
        }
        const item = {
          channel,
          version: browser.version(),
          same,
          order,
          events: sequence,
          loserWrites: 0,
          receipts: 1,
        };
        result.push(item);
        console.log("TASK-057 race " + JSON.stringify(item));
      } finally {
        await close();
      }
    }
  assert.ok(restoreSample);
  const original = await launchSystemChromium(restoreSample.profile, channel);
  try {
    const page = await open(
      original.profile,
      restoreSample.url + "#/settings",
      false,
    );
    await waitMain(page);
    assert.deepEqual(await readRoot(page), restoreSample.saved);
  } finally {
    await original.close();
  }
  const recoveredPath = path.join(directory, "r5-recovery");
  const recovered = await launchSystemChromium(recoveredPath, channel);
  let installed;
  try {
    const page = await open(
      recovered.profile,
      restoreSample.url + "#/settings",
      false,
    );
    await authorizePortable(page, "restore", restoreSample.archive);
    assert.equal(await main(page).count(), 0);
    const ledger = await readRoot(page);
    installed = ledger;
    assert.deepEqual(ledger.paths, restoreSample.saved.paths);
    assert.deepEqual(ledger.receipt, restoreSample.saved.receipt);
    assert.deepEqual(ledger.source, restoreSample.saved.source);
    assert.deepEqual(
      ledger.retiredWitness.at(-1)?.shared,
      restoreSample.saved.witness,
    );
    assert.equal(ledger.revision, restoreSample.saved.revision);
    assert.equal(ledger.handoffClosed, true);
    assert.equal(await confirm(page).count(), 0);
  } finally {
    await recovered.close();
  }
  const reopenRecovery = await launchSystemChromium(recoveredPath, channel);
  try {
    const page = await open(reopenRecovery.profile, restoreSample.url, false);
    await page.getByText("復旧した確定世代", { exact: false }).waitFor();
    assert.equal(await main(page).count(), 0);
    assert.deepEqual(await readRoot(page), installed);
    await page.getByLabel("照合する完全アーカイブ").setInputFiles({
      name: "archive.json",
      mimeType: "application/json",
      buffer: Buffer.from(restoreSample.archive),
    });
    await page.getByRole("checkbox", { name: /ブラウザーを再起動し/ }).check();
    await page.goto(restoreSample.url + "#/settings");
    await page
      .getByRole("button", { name: "復旧照合を完了して編集を開始" })
      .click();
    await waitMain(page);
    assert.equal((await readRoot(page)).recovery, null);
    assert.equal((await readRoot(page)).revision, installed.revision);
    await page.evaluate(async () => {
      const original = await globalThis.portableRootRead();
      await globalThis.portableRootWrite({ ...original, version: 999 });
    });
    await page.reload();
    await assertContains(page.getByRole("alert"), "通常編集を停止");
    assert.equal(await main(page).count(), 0);
    const inert = new globalThis.URL("../fixture.html", restoreSample.url).href;
    await page.goto("about:blank");
    // Do not mutate any actual profile. This inert fixture runs on the same
    // isolated file origin and has no application connection to the DB.
    const removalPage = await reopenRecovery.profile.newPage();
    await removalPage.goto(inert);
    await removalPage.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const q = globalThis.indexedDB.deleteDatabase(
            "personal-finance-planner:portable:v1",
          );
          q.onsuccess = resolve;
          q.onerror = () => reject(q.error);
          q.onblocked = () => reject(new Error("synthetic removal blocked"));
        }),
    );
    await removalPage.close();
    await page.goto(restoreSample.url);
    await page.getByLabel("運航側の切替記録").waitFor();
    assert.equal(await main(page).count(), 0);
    assert.equal(await confirm(page).count(), 0);
  } finally {
    await reopenRecovery.close();
  }
  console.log(
    "TASK-057 persistent race matrix passed: " +
      channel +
      " trials=" +
      result.length +
      " completeRecovery=1",
  );
}

async function readTask073DefaultFixture(browser, web) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(web + "#/settings");
    await page
      .getByLabel("本人の表示名", { exact: true })
      .fill("TASK-073 synthetic fixture");
    await page.getByRole("button", { name: "表示名を保存" }).first().click();
    await page.getByText("人物設定を保存しました。", { exact: true }).waitFor();
    return await page.evaluate(() => {
      const raw = globalThis.localStorage.getItem(
        "personal-finance-planner:monthly:v1",
      );
      if (!raw) throw new Error("TASK-073 synthetic fixture was not saved");
      return JSON.parse(JSON.parse(raw).state);
    });
  } finally {
    await context.close();
  }
}

async function testSocialInsurancePairRepair(browser, url, observe) {
  const html = await readFile(builtHtml);
  assertPinnedBytes(html, "TASK-073 HTTP response");
  const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(html);
  });
  server.listen({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const web = "http://127.0.0.1:" + server.address().port + "/";
  // Do not inherit the intentionally overflowing budget fixture from the
  // preceding regression. Use a fresh context with only synthetic defaults.
  try {
    const state = await readTask073DefaultFixture(browser, web);
    const owner = state.members.find((member) => member.role === "self");
    const plan = {
      id: "task073-synthetic",
      memberId: owner.id,
      targetYear: 2026,
      mode: "calculated",
      inputMode: "annual",
      active: true,
      birthDate: "1990-01-01",
      residencePrefecture: "JP-13",
      compensation: {
        annualTaxableSalaryYen: 6_000_000,
        annualNonTaxableCommutingYen: 0,
        monthlyTaxableSalaryYen: 0,
        monthlyNonTaxableCommutingYen: 0,
        annualOtherTaxableSalaryYen: 0,
        bonuses: [],
        monthlyEmploymentInsuranceWagesYen: null,
        employmentInsuranceWageOverrideYen: null,
      },
      employment: {
        employmentType: "employee",
        oneEmployerFullYearConfirmed: true,
        salaryIncomeOnlyConfirmed: true,
        employmentInsuranceCategory: "general",
        note: "",
      },
      socialInsurance: {
        mode: "manual",
        standardRemunerationMode: "estimate-from-remuneration",
        employerPrefecture: null,
        standardMonthlyRemunerationYen: null,
        monthlyRemunerationYen: null,
        healthBonusPriorFiscalYearCumulativeYen: 0,
        manual: {
          annualHealthInsuranceYen: 90_000,
          annualCareInsuranceYen: 0,
          annualAdditionalInsuranceYen: 0,
          annualPensionYen: 0,
          annualEmploymentInsuranceYen: 0,
          annualOtherStatutoryDeductionYen: 0,
        },
      },
      residentTax: {
        mode: "manual-annual",
        assessmentYear: 2026,
        annualResidentTaxYen: 100_000,
        zeroYenConfirmed: false,
        municipalityNote: "",
      },
      deductions: {
        annualIdecoContributionYen: 0,
        idecoContributionMode: "manual",
        linkedIdecoPlanId: null,
        annualOtherIncomeDeductionsYen: 0,
        otherIncomeDeductionsNote: "",
      },
    };
    const other = {
      id: "task073-unrelated",
      memberId: owner.id,
      targetYear: 2025,
      mode: "legacy-manual",
      manualAverageMonthlyTakeHomeYen: 234567,
      active: true,
    };
    Object.assign(state, {
      schemaVersion: 10,
      monthEnds: [],
      activeRoute: "take-home",
      payrollPlans: [],
      takeHomePlans: [plan, other],
      links: [],
      takeHomeCompensationBindings: [],
    });
    const current = JSON.stringify({
      ...state,
      takeHomePlans: [{ ...plan, futureField: "exact-token" }, other],
    }).replace('"exact-token"', "9007199254740993");
    const old = JSON.stringify({ ...state, schemaVersion: 9 });
    const legacyKey = "personal-finance-planner:state:v9";
    const httpKey = "personal-finance-planner:monthly:v1";
    const names = Array.from(
      { length: 10 },
      (_, index) => "personal-finance-planner:state:v" + String(10 - index),
    );
    for (const [file, legacy] of [
      [false, false],
      [false, true],
      [true, false],
      [true, true],
    ]) {
      const caseName =
        (file ? "file" : "HTTP") + " / " + (legacy ? "legacy" : "current");
      console.log("TASK-073 pair repair start: " + caseName);
      const context = await browser.newContext({ acceptDownloads: true });
      try {
        const page = await context.newPage();
        const location = file ? url : web;
        if (file) await observe(page, url);
        else await page.addInitScript(installStateReader);
        await page.clock.setFixedTime(new Date("2026-08-13T03:00:00.000Z"));
        const key = file ? currentStateKey(location) : httpKey;
        const route = location + "#/take-home";
        if (file && legacy) {
          await page.goto(new globalThis.URL("fixture.html", url).href);
          await page.evaluate(
            ({ legacyKey, old }) =>
              globalThis.localStorage.setItem(legacyKey, old),
            { legacyKey, old },
          );
          await page.goto(route);
          await authorizePortable(page, "migrate");
        } else if (file) {
          await page.goto(route);
          await authorizePortable(page, "create");
          await evaluateAfterWrites(
            page,
            ({ key, current }) => globalThis.seedPortableState(key, current),
            { key, current },
          );
          await page.reload();
        } else {
          await page.addInitScript(
            ({ httpKey, names, legacy, legacyKey, old, current }) => {
              if (globalThis.sessionStorage.getItem("task073-seeded")) return;
              globalThis.sessionStorage.setItem("task073-seeded", "yes");
              if (legacy) globalThis.localStorage.setItem(legacyKey, old);
              else
                globalThis.localStorage.setItem(
                  httpKey,
                  JSON.stringify({
                    generation: 1,
                    state: current,
                    legacy: names.map(() => null),
                  }),
                );
            },
            { httpKey, names, legacy, legacyKey, old, current },
          );
          await page.goto(route);
        }
        const raw = () => readRaw(page, key);
        const assertOldUnchanged = async () =>
          assert.equal(
            await page.evaluate(
              (key) => globalThis.localStorage.getItem(key),
              legacyKey,
            ),
            old,
          );
        const pair = page.getByLabel(/修復する組合せ/);
        await pair.waitFor();
        assert.equal(await pair.inputValue(), "");
        if (legacy) {
          assert.equal(await raw(), null);
          await assertOldUnchanged();
        }
        if (!(file && legacy)) {
          const before = await raw();
          await page
            .locator(".take-home-result.status-incomplete")
            .getByRole("heading", { name: "未計算", exact: true })
            .waitFor();
          await assertContains(
            page.getByTestId("take-home-result-average-monthly"),
            "未計算",
          );
          await page.getByRole("link", { name: "設定", exact: true }).click();
          await page
            .getByRole("heading", { name: "設定", exact: true })
            .waitFor();
          for (const invalid of [current, old]) {
            await page.locator('input[name="backup-import"]').setInputFiles({
              name: "synthetic-task073.json",
              mimeType: "application/json",
              buffer: Buffer.from(invalid),
            });
            await page
              .getByRole("alert")
              .filter({ hasText: "組合せが不整合" })
              .waitFor();
            assert.equal(
              await page.getByRole("button", { name: "確認して復元" }).count(),
              0,
            );
          }
          await page
            .getByRole("button", { name: "JSONバックアップを保存" })
            .click();
          await page
            .getByRole("alert")
            .filter({ hasText: "組合せが不整合" })
            .waitFor();
          assert.equal(await raw(), before);
          if (!legacy) {
            await page
              .getByLabel("本人の表示名", { exact: true })
              .fill("TASK-073 synthetic rename");
            await page
              .getByRole("button", { name: "表示名を保存" })
              .first()
              .click();
            await page
              .getByText("人物設定を保存しました。", { exact: true })
              .waitFor();
            const carried = JSON.parse(await raw()).state;
            assert.match(carried, /"futureField":9007199254740993/u);
            const [unrepaired, retained] = JSON.parse(carried).takeHomePlans;
            const { futureField, ...unchanged } = unrepaired;
            assert.equal(typeof futureField, "number");
            assert.deepEqual([unchanged, retained], [plan, other]);
          }
          await page
            .getByRole("link", { name: "手取り計算", exact: true })
            .click();
        }
        await pair.selectOption({ label: "年額を手入力" });
        await page
          .getByRole("button", {
            name:
              file && legacy
                ? "この場所に引き継ぐ"
                : "選択した組合せを保存して修復",
            exact: true,
          })
          .click();
        try {
          await pair.waitFor({ state: "detached" });
        } catch (error) {
          console.log(
            "TASK-073 pair repair alerts",
            caseName,
            await page.getByRole("alert").allTextContents(),
          );
          throw error;
        }
        await page.reload();
        await page
          .getByRole("heading", { name: "概算結果", exact: true, level: 3 })
          .waitFor();
        assert.equal(await pair.count(), 0);
        const repaired = JSON.parse(JSON.parse(await raw()).state);
        assert.deepEqual(repaired.takeHomePlans, [
          {
            ...plan,
            socialInsurance: {
              ...plan.socialInsurance,
              standardRemunerationMode: "manual-total",
            },
          },
          other,
        ]);
        if (legacy) await assertOldUnchanged();
        await page.getByRole("link", { name: "設定", exact: true }).click();
        const downloadPromise = page.waitForEvent("download");
        await page
          .getByRole("button", { name: "JSONバックアップを保存" })
          .click();
        const backup = await downloadPromise;
        const bytes = await readFile(await backup.path());
        assert.deepEqual(
          JSON.parse(bytes).takeHomePlans,
          repaired.takeHomePlans,
        );
        await page.locator('input[name="backup-import"]').setInputFiles({
          name: "repaired-task073.json",
          mimeType: "application/json",
          buffer: bytes,
        });
        await page
          .getByRole("button", { name: "確認して復元", exact: true })
          .click();
        await page
          .getByText("バックアップを復元しました。", { exact: true })
          .waitFor();
        assert.deepEqual(
          JSON.parse(JSON.parse(await raw()).state).takeHomePlans,
          repaired.takeHomePlans,
        );
        console.log("TASK-073 pair repair PASS: " + caseName);
      } finally {
        await context.close();
      }
    }
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

async function testWebAndPortableBoundary(browser, url, observe) {
  const buffer = await readFile(builtHtml);
  assertPinnedBytes(buffer, "web/portable boundary response");
  const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(buffer);
  });
  server.listen({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const web = "http://127.0.0.1:" + server.address().port + "/";
  const context = await browser.newContext();
  try {
    const file = await context.newPage();
    const http = await context.newPage();
    await context.route("**/*", (r) =>
      r.request().url().startsWith(web) || r.request().url().startsWith("file:")
        ? r.continue()
        : r.abort(),
    );
    await observe(file, url);
    await http.addInitScript(installStateReader);
    await expectRoute(file, url, "settings", "設定");
    await file
      .getByLabel("本人の表示名", { exact: true })
      .fill("file-only synthetic");
    await file.getByRole("button", { name: "表示名を保存" }).first().click();
    await waitForWrites(file);
    const fileBefore = await file.evaluate(() => globalThis.portableRootRead());
    assert.equal(await file.evaluate(() => globalThis.localStorage.length), 0);
    await http.goto(web + "#/settings");
    await http.getByRole("heading", { level: 2, name: "設定" }).waitFor();
    assert.notEqual(
      await http.getByLabel("本人の表示名", { exact: true }).inputValue(),
      "file-only synthetic",
    );
    await http
      .getByLabel("本人の表示名", { exact: true })
      .fill("http-only synthetic");
    await http.getByRole("button", { name: "表示名を保存" }).first().click();
    await waitForWrites(http);
    assert.match(
      await http.evaluate(() =>
        globalThis.localStorage.getItem("personal-finance-planner:monthly:v1"),
      ),
      /http-only synthetic/u,
    );
    assert.equal(
      await http.evaluate(() => globalThis.portableRootRead()),
      null,
    );
    assert.deepEqual(
      await file.evaluate(() => globalThis.portableRootRead()),
      fileBefore,
    );
    assert.equal(await file.evaluate(() => globalThis.localStorage.length), 0);
  } finally {
    await context.close();
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
  console.log("TASK-057 HTTP and file:// independently persisted: PASS");
}

function waitForWrites(page) {
  return page.evaluate(() =>
    globalThis.navigator.locks.request(
      "personal-finance-planner:file-write:v1",
      () => undefined,
    ),
  );
}

async function evaluateAfterWrites(page, action, args) {
  await waitForWrites(page);
  await page.evaluate(() => globalThis.loadPortableFixture());
  const result = await page.evaluate(action, args);
  await page.evaluate(() => globalThis.flushPortableFixture());
  return result;
}

async function auditNumericInputs(page, seen) {
  const result = await page.locator("main").evaluate((main) => {
    const entries = [...main.querySelectorAll(".numeric-control")].map(
      (group) => ({
        key: group.dataset.numericKey,
        instance: group.dataset.numericInstance,
        mode: group.dataset.numericMode,
        unit: group.querySelector(".numeric-control-row .numeric-unit")
          ?.textContent,
        buttons: [...group.querySelectorAll("button")].map((button) => {
          const { width, height } = button.getBoundingClientRect();
          return { label: button.getAttribute("aria-label"), width, height };
        }),
      }),
    );
    const missing = [...main.querySelectorAll('input[type="number"]')]
      .filter(
        (field) =>
          !field.closest(".numeric-control") &&
          !field.readOnly &&
          !(field.name === "loan" && field.closest(".repayment-view")),
      )
      .map((field) => field.labels?.[0]?.textContent ?? field.name);
    return {
      entries,
      missing,
      width: main.ownerDocument.documentElement.clientWidth,
      scroll: main.ownerDocument.documentElement.scrollWidth,
    };
  });
  assert.deepEqual(result.missing, []);
  const identities = new Set();
  for (const { key, instance, mode, unit, buttons } of result.entries) {
    assert.ok(Object.hasOwn(numericFields, key), key);
    assert.ok(instance);
    assert.equal(mode, numericFields[key].save);
    assert.ok(unit);
    if (key !== "budget-expense-cycle")
      assert.equal(unit, numericFields[key].unit);
    assert.equal(buttons.length, 2);
    for (const button of buttons) {
      assert.ok(button.label?.includes(unit), key);
      if (button.width > 0)
        assert.ok(button.width >= 44 && button.height >= 44, key);
    }
    const id = JSON.stringify([key, instance]);
    assert.ok(!identities.has(id), id);
    identities.add(id);
    seen.add(key);
  }
  assert.ok(
    result.scroll <= result.width,
    JSON.stringify([result.width, result.scroll]),
  );
}

async function testRepaymentNumeric(page, seen) {
  const open = page.getByRole("link", { name: "返済計画", exact: true });
  await open.click();
  const repayment = page.locator(".repayment-view");
  const group = (key) =>
    repayment.locator('[data-numeric-key="repayment-' + key + '"]');
  const plus = (locator) => locator.locator('[data-numeric-direction="1"]');
  const fill = async (locator, value) => {
    const input = locator.locator("input");
    await input.fill(value);
    await input.press("Tab");
  };
  const before = await readRaw(page, storageKey);
  await repayment.locator('input[name="cutoff"]').fill("2026-08-31");
  await fill(group("cash"), "123457");
  await plus(group("cash")).press("Enter");
  assert.equal(await group("cash").locator("input").inputValue(), "123458");
  await plus(group("cash")).press("Space");
  assert.equal(await group("cash").locator("input").inputValue(), "123459");
  for (const key of [
    "income",
    "living",
    "nisa",
    "ideco",
    "regularBudget",
    "extraBudget",
  ])
    await fill(group(key), "0");
  const rate = group("rate");
  await fill(rate, "80000000000000.03");
  await plus(rate).click();
  assert.equal(await rate.locator("input").inputValue(), "80000000000000.13");
  await rate.locator('[data-numeric-direction="-1"]').click();
  assert.equal(await rate.locator("input").inputValue(), "80000000000000.03");
  await fill(rate, "2.35");
  await plus(rate).click();
  assert.equal(await rate.locator("input").inputValue(), "2.45");
  await fill(group("principal"), "1000");
  await fill(group("confirmed"), "0");
  await fill(group("accrued"), "0");
  await fill(group("monthly"), "0");
  await fill(group("day"), "31");
  await plus(group("day")).click();
  assert.equal(await group("day").locator("input").inputValue(), "31");
  await repayment.locator('input[name="first"]').fill("2026-09-30");
  await repayment
    .getByRole("button", { name: "月別の収支・予算上書きを追加" })
    .click();
  const override = group("income").last();
  await repayment.locator('input[name="month"]').last().fill("2026-09");
  await plus(override).click();
  assert.equal(await override.locator("input").inputValue(), "");
  await assertContains(override, "空欄");
  await fill(override, "0");
  await plus(override).click();
  assert.equal(await override.locator("input").inputValue(), "1");
  await group("income").first().locator("input").fill("5");
  await override.locator("input").fill("0");
  const run = repayment.getByRole("button", { name: "月別に試算する" });
  await run.click();
  await assertContains(repayment.locator(".repayment-results"), "123,459円");
  const exportWait = page.waitForEvent("download");
  await repayment.getByRole("button", { name: "貯金表へ出力" }).click();
  const exported = JSON.parse(
    await readFile(await (await exportWait).path(), "utf8"),
  );
  assert.equal(exported.plan, "基準案");
  assert.equal(exported.rows.length, 360);
  assert.equal(exported.rows[0].month, "2026-09");
  await override.locator("input").fill("");
  await run.click();
  await assertContains(repayment.locator(".repayment-results"), "123,464円");
  await repayment
    .getByRole("button", { name: "基準案をコピーして比較案を作る" })
    .click();
  assert.equal(
    await group("rate").last().locator("input").inputValue(),
    "2.45",
  );
  await plus(group("rate").last()).click();
  assert.deepEqual(
    await group("rate")
      .locator("input")
      .evaluateAll((fields) => fields.map((input) => input.value)),
    ["2.45", "2.55"],
  );
  for (const title of ["通常返済の月額上書き", "税引後賞与", "追加返済配分"])
    await repayment
      .getByRole("button", { name: title + "を追加", exact: true })
      .first()
      .click();
  for (const width of [320, 360, 375, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await auditNumericInputs(page, seen);
  }
  const prior = await readRaw(page, storageKey);
  assert.equal(prior, before, "repayment trial changed storage");
  await repayment.getByRole("button", { name: "総合サマリーへ戻る" }).click();
  await open.waitFor();
  assert.equal(
    await readRaw(page, storageKey),
    before,
    "leaving repayment changed storage",
  );
  console.log(
    "TASK-055 repayment: empty/zero, interest, bounds, focus, comparison and file bytes passed",
  );
}

async function testRepaymentRegularOverrides(page, readLedger) {
  const before = await readLedger();
  await page.getByRole("link", { name: "返済計画", exact: true }).click();
  const repayment = page.locator(".repayment-view");
  await repayment
    .getByRole("heading", { name: "月別の積立・返済シミュレーション" })
    .waitFor();

  const fill = async (group, values) => {
    for (const [name, value] of Object.entries(values))
      await group.locator(`input[name="${name}"]`).fill(String(value));
  };
  await fill(repayment.getByRole("group", { name: "両案の開始条件" }), {
    cutoff: "2026-02-28",
    cash: 300000,
  });
  await fill(repayment.getByRole("group", { name: /通常月の既定値/u }), {
    income: 0,
    living: 0,
    nisa: 0,
    ideco: 0,
    regularBudget: 60000,
    extraBudget: 0,
  });
  const lenders = repayment.getByRole("group", { name: "借入先", exact: true });
  await lenders.getByRole("button", { name: "借入先を追加" }).click();
  for (const [index, monthly] of [40000, 20000].entries()) {
    await fill(lenders.getByRole("group", { name: String(index + 1) }), {
      name: `合成借入先${index + 1}`,
      principal: 300000,
      rate: 0,
      confirmed: 0,
      accrued: 0,
      monthly,
      first: "2026-03-01",
      day: 31,
    });
  }

  const overrides = repayment.getByRole("group", {
    name: "通常返済の月額上書き",
    exact: true,
  });
  const add = overrides.getByRole("button", {
    name: "通常返済の月額上書きを追加",
  });
  const run = repayment.getByRole("button", { name: "月別に試算する" });
  const results = repayment.locator(".repayment-results");
  const error = repayment.locator(":scope > [role=status]");
  const runWith = async (rows) => {
    const remove = overrides.getByRole("button", { name: "末尾の行を削除" });
    while ((await remove.count()) > rows.length) await remove.last().click();
    while ((await remove.count()) < rows.length) await add.click();
    for (const [index, row] of rows.entries())
      await fill(overrides.getByRole("group", { name: String(index + 1) }), {
        loan: 1,
        month: "2026-03",
        ...row,
      });
    await run.click();
  };
  const regularPaid = async (month, lender) => {
    assert.equal(await results.count(), 1, await error.innerText());
    await repayment.getByLabel("表示する年月").selectOption(month);
    await repayment.getByLabel("表示する借入先").selectOption(lender);
    return results
      .getByText("通常返済の実充当", { exact: true })
      .locator("xpath=following-sibling::dd")
      .innerText();
  };

  const principal = lenders.locator('input[name="principal"]').first();
  for (const value of ["1200.00000000000001", "1e-400"]) {
    await principal.fill(value);
    assert.equal(await principal.inputValue(), value);
    await run.click();
    assert.equal(await results.count(), 0, value);
    await assertContains(error, "前月末の元本");
  }
  for (const [value, expected] of [
    ["0", "0円"],
    ["1.2e3", "1,200円"],
  ]) {
    await principal.fill(value);
    await run.click();
    assert.equal(await regularPaid("2026-03", "0"), expected);
  }
  await principal.fill("300000");
  console.log(
    "PASS TASK-107 元本の端数・アンダーフローを拒否し、0円・整数の指数表記を受理",
  );

  let passed = 0;
  for (const [first, second, expected] of [
    ["", "", "40,000円"],
    ["", "12000", "12,000円"],
    ["12000", "", "12,000円"],
    ["", "0", "0円"],
    ["0", "", "0円"],
  ]) {
    await runWith([{ amount: first }, { amount: second }]);
    assert.equal(await regularPaid("2026-03", "0"), expected);
    assert.equal(await regularPaid("2026-04", "0"), "40,000円");
    console.log(
      `PASS TASK-085 ${JSON.stringify([first, second])}: ${expected}, 翌月40,000円`,
    );
    passed++;
  }
  for (const [first, second] of [
    ["12000", "0"],
    ["0", "12000"],
    ["12000", "12000"],
  ]) {
    await runWith([{ amount: first }, { amount: second }]);
    assert.equal(await results.count(), 0);
    await assertContains(error, "同じ借入先・年月の上書きが重複しています。");
    console.log(`PASS TASK-085 ${JSON.stringify([first, second])}: 重複エラー`);
    passed++;
  }
  await runWith([
    { amount: "12000" },
    { loan: 2, amount: "8000" },
    { month: "2026-04", amount: "17000" },
  ]);
  assert.equal(await regularPaid("2026-03", "0"), "12,000円");
  assert.equal(await regularPaid("2026-03", "1"), "8,000円");
  assert.equal(await regularPaid("2026-04", "0"), "17,000円");
  assert.equal(await regularPaid("2026-04", "1"), "20,000円");
  console.log("PASS TASK-085 別の借入先と年月の上書きを受理");
  passed++;

  await runWith([{ loan: 3, amount: "" }]);
  assert.equal(await results.count(), 0);
  await assertContains(error, "入力済みの借入先番号を指定してください。");
  console.log("PASS TASK-085 空欄行でも借入先番号の参照を検証");
  passed++;

  await repayment.getByRole("button", { name: "総合サマリーへ戻る" }).click();
  assert.equal(
    await readLedger(),
    before,
    "repayment trial changed the ledger",
  );
  console.log("PASS TASK-085 試算前後で台帳が同一");
  return passed + 1;
}

async function testMonthEndNumericLedger(browser, url, observe) {
  const context = await browser.newContext({ offline: true });
  try {
    const key = currentStateKey(url);
    const createPage = async () => {
      const p = await context.newPage();
      await observe(p, url);
      await p.goto(url + "#/overview");
      return p;
    };
    const month = (p) => p.getByLabel("対象年月", { exact: true });
    const cash = (p) => p.locator('[data-numeric-key="month-end-cash"]');
    const amount = (p) => cash(p).locator("input");
    const setAmount = async (p, value) => {
      await amount(p).fill(value);
      await amount(p).press("Tab");
    };
    const confirmCash = async (p) => {
      const group = p.getByRole("group", { name: "現預金", exact: true });
      await group.getByLabel("出所", { exact: true }).fill("合成月末記録");
      await group.getByLabel("確認済み", { exact: true }).check();
    };
    const records = async (p) => {
      const raw = await readRaw(p, key);
      assert.ok(raw, "File ledger current path is missing");
      return JSON.parse(JSON.parse(raw).state);
    };
    const a = await createPage();
    await authorizePortable(a, "create");
    await a.getByRole("link", { name: "設定", exact: true }).click();
    await a
      .getByRole("button", { name: "通知間隔を保存", exact: true })
      .click();
    await a
      .getByText("バックアップ通知間隔を保存しました。", { exact: true })
      .waitFor();
    await a.getByRole("link", { name: "総合サマリ", exact: true }).click();
    await month(a).fill("2024-02");
    await setAmount(a, "997");
    await confirmCash(a);
    const before = await readRaw(a, key);
    assert.ok(before, "fixture requires an explicitly saved starting state");
    await cash(a)
      .locator('[data-numeric-direction="1"]')
      .click({ clickCount: 3 });
    assert.equal(await amount(a).inputValue(), "1000");
    assert.equal(
      await a
        .getByRole("group", { name: "現預金", exact: true })
        .getByLabel("確認済み", { exact: true })
        .isChecked(),
      false,
    );
    assert.equal(
      await readRaw(a, key),
      before,
      "stepping changed the committed ledger",
    );
    await confirmCash(a);
    await a.getByRole("button", { name: "下書きを保存", exact: true }).click();
    await a.getByText("保存済み下書きあり", { exact: true }).waitFor();
    let state = await records(a);
    assert.equal(state.monthEnds[0].draft.cash.yen, 1000);
    assert.deepEqual(state.monthEnds[0].revisions, []);
    const finance = (state) => ({
      ...state,
      monthEnds: undefined,
      backup: undefined,
    });
    assert.deepEqual(
      finance(state),
      finance(JSON.parse(JSON.parse(before).state)),
    );
    await a.getByRole("button", { name: "初版を確定", exact: true }).click();
    await a.getByText("有効版 Rev1", { exact: true }).waitFor();
    const oldRev = (await records(a)).monthEnds[0].revisions[0];
    const b = await createPage();
    await month(b).fill("2024-02");
    await b.getByText("有効版 Rev1", { exact: true }).waitFor();
    await setAmount(b, "2000");
    await setAmount(a, "1010");
    await confirmCash(a);
    await a.getByLabel("訂正理由", { exact: true }).fill("合成訂正");
    await a.getByRole("button", { name: "訂正版を確定", exact: true }).click();
    await a.getByText("有効版 Rev2", { exact: true }).waitFor();
    const committed = await readRaw(a, key);
    await b.getByRole("button", { name: "下書きを保存", exact: true }).click();
    await b
      .locator("#month-end-save-status")
      .getByText(/別のタブ/u)
      .waitFor();
    assert.equal(
      await readRaw(a, key),
      committed,
      "stale tab changed the ledger",
    );
    const oldMonthButton = await a
      .getByRole("button", { name: "下書きを保存", exact: true })
      .elementHandle();
    try {
      await month(a).fill("2024-03");
      await oldMonthButton.evaluate((button) => button.click());
      await a
        .locator("#month-end-save-status")
        .getByText(/対象年月が変わりました/u)
        .waitFor();
      assert.equal(
        await readRaw(a, key),
        committed,
        "stale editor wrote to another month",
      );
    } finally {
      await oldMonthButton.dispose();
    }
    state = await records(a);
    assert.deepEqual(state.monthEnds[0].revisions[0], oldRev);
    assert.equal(state.monthEnds[0].revisions.length, 2);
    console.log(
      "TASK-055 month-end numeric on TASK-057 ledger: no step writes, explicit draft and history, stale tab and month rejected",
    );

    await month(a).fill("2024-02");
    await setAmount(a, "1020");
    await a.getByRole("button", { name: "下書きを保存", exact: true }).click();
    await a.getByText("保存済み下書きあり", { exact: true }).waitFor();
    const readLedger = () =>
      evaluateAfterWrites(a, () => globalThis.portableRootRead());
    const savedLedger = await readLedger();
    const saved = (await records(a)).monthEnds[0];
    assert.equal(saved.draft.cash.yen, 1020);
    const cashGroup = a.getByRole("group", { name: "現預金", exact: true });
    const source = cashGroup.getByLabel("出所", { exact: true });
    const confirmed = cashGroup.getByLabel("確認済み", { exact: true });
    const reason = a.getByLabel("訂正理由", { exact: true });
    const history = a.getByLabel("確定版の履歴", { exact: true });
    const cashDetails = (shown, origin) =>
      a.getByText(`現預金：${shown} 円／${origin}／確認済み`, {
        exact: true,
      });
    await a.evaluate(() => {
      const prototype = globalThis.IDBObjectStore.prototype;
      globalThis.monthEndLedgerWrites = [];
      for (const method of ["put", "add", "delete", "clear"]) {
        const native = prototype[method];
        prototype[method] = function (...args) {
          const request = Reflect.apply(native, this, args);
          if (this.name !== "ledger") return request;
          globalThis.monthEndLedgerWrites.push(method);
          const onWrite = globalThis.beforeMonthEndCommit;
          globalThis.beforeMonthEndCommit = undefined;
          onWrite?.(this.transaction);
          return request;
        };
      }
    });
    const writes = () => a.evaluate(() => globalThis.monthEndLedgerWrites);
    assert.equal(await history.inputValue(), saved.revisions[1].id);
    await setAmount(a, "1030");
    await source.fill("合成の入力中明細");
    await confirmed.check();
    await a.getByRole("button", { name: "借入を追加", exact: true }).click();
    const loan = a.locator(".month-end-loan");
    const loanName = loan.getByLabel("借入先名", { exact: true });
    const principal = loan.getByRole("group", { name: "元本", exact: true });
    const loanAmount = principal.getByLabel("金額（円）", { exact: true });
    const loanSource = principal.getByLabel("出所", { exact: true });
    const loanConfirmed = principal.getByLabel("確認済み", { exact: true });
    await loanName.fill("合成の入力中借入");
    await loanAmount.fill("400");
    await loanSource.fill("合成の借入明細");
    await loanConfirmed.check();
    await reason.fill("合成の入力中訂正理由");

    for (const [revision, shown] of [
      ["Rev1（旧版）", "1,000"],
      ["Rev2（有効）", "1,010"],
    ]) {
      await history.selectOption({ label: revision });
      await cashDetails(shown, "合成月末記録").waitFor();
      assert.equal(await amount(a).inputValue(), "1030");
      assert.equal(await source.inputValue(), "合成の入力中明細");
      assert.equal(await confirmed.isChecked(), true);
      assert.equal(await loanName.inputValue(), "合成の入力中借入");
      assert.equal(await loanAmount.inputValue(), "400");
      assert.equal(await loanSource.inputValue(), "合成の借入明細");
      assert.equal(await loanConfirmed.isChecked(), true);
      assert.equal(await reason.inputValue(), "合成の入力中訂正理由");
      assert.deepEqual(
        await readLedger(),
        savedLedger,
        "history wrote to the ledger",
      );
    }
    await history.selectOption({ label: "Rev1（旧版）" });
    assert.deepEqual(await writes(), [], "history requested a ledger write");
    await a.getByRole("button", { name: "下書きを保存", exact: true }).click();
    const afterDraft = (await records(a)).monthEnds[0];
    assert.equal((await readLedger()).revision, savedLedger.revision + 1);
    assert.equal(await history.inputValue(), saved.revisions[0].id);
    await cashDetails("1,000", "合成月末記録").waitFor();
    assert.deepEqual(await writes(), ["put"]);
    assert.deepEqual(afterDraft.revisions, saved.revisions);
    assert.deepEqual(afterDraft.draft.cash, {
      yen: 1030,
      source: "合成の入力中明細",
      confirmed: true,
    });
    assert.equal(afterDraft.draft.debts[0].name, "合成の入力中借入");
    assert.deepEqual(afterDraft.draft.debts[0].principal, {
      yen: 400,
      source: "合成の借入明細",
      confirmed: true,
    });

    await reason.fill("合成の旧版閲覧中の訂正");
    const finalize = a.getByRole("button", {
      name: "訂正版を確定",
      exact: true,
    });
    const beforeFailure = await readLedger();
    await a.evaluate(() => {
      globalThis.beforeMonthEndCommit = (transaction) => transaction.abort();
    });
    await finalize.click();
    await a.locator("#month-end-save-status").getByText(/.+/u).waitFor();
    assert.deepEqual(await readLedger(), beforeFailure);
    assert.equal(await history.inputValue(), saved.revisions[0].id);
    await cashDetails("1,000", "合成月末記録").waitFor();
    assert.equal(await reason.inputValue(), "合成の旧版閲覧中の訂正");
    assert.deepEqual(await writes(), ["put", "put"]);

    await finalize.click();
    await a.getByText("有効版 Rev3", { exact: true }).waitFor();
    const finalized = (await records(a)).monthEnds[0];
    const [rev1, rev2, rev3] = finalized.revisions;
    assert.deepEqual([rev1, rev2], saved.revisions);
    assert.equal(rev3.parentId, rev2.id);
    assert.equal(rev3.reason, "合成の旧版閲覧中の訂正");
    assert.deepEqual(rev3.values, afterDraft.draft);
    assert.equal((await readLedger()).revision, savedLedger.revision + 2);
    assert.equal(await history.inputValue(), rev3.id);
    await cashDetails("1,030", "合成の入力中明細").waitFor();
    assert.deepEqual(await writes(), ["put", "put", "put"]);

    await history.selectOption({ label: "Rev1（旧版）" });
    await reason.fill("合成の確定処理中の月切替");
    await a.evaluate(() => {
      globalThis.beforeMonthEndCommit = () => {
        const input = globalThis.document.querySelector(
          '.month-end-editor input[type="month"]',
        );
        input.value = "2024-03";
        input.dispatchEvent(new globalThis.Event("change", { bubbles: true }));
      };
    });
    await finalize.click();
    const switched = (await records(a)).monthEnds[0].revisions.at(-1);
    assert.equal(switched.number, 4);
    assert.equal(switched.parentId, rev3.id);
    assert.equal(await month(a).inputValue(), "2024-03");
    await a.getByText("有効版なし", { exact: true }).waitFor();
    await month(a).fill("2024-02");
    assert.equal(await history.inputValue(), switched.id);
    assert.deepEqual(await writes(), ["put", "put", "put", "put"]);
    console.log(
      "TASK-082 month-end history: Rev2 → Rev1 → Rev2 preserved draft fields; ledger writes=0 until explicit save",
    );
    console.log(
      "TASK-083 month-end correction: 4 cases passed (draft retains Rev1, abort retains Rev1, commit shows Rev3 with Rev2 parent, in-flight month switch stays on target); history writes=0",
    );
  } finally {
    await context.close();
  }
}

async function testMonthEndLateSave(page) {
  const month = page.getByLabel("対象年月", { exact: true });
  const history = page.getByLabel("確定版の履歴", { exact: true });
  const cash = page.getByRole("group", { name: "現預金", exact: true });
  const amount = cash.getByLabel("金額（円）", { exact: true });
  const source = cash.getByLabel("出所", { exact: true });
  const confirmed = cash.getByLabel("確認済み", { exact: true });
  const reason = page.getByLabel("訂正理由", { exact: true });
  const draft = page.getByRole("button", { name: "下書きを保存", exact: true });
  const finalize = (name) => page.getByRole("button", { name, exact: true });
  const status = page.locator("#month-end-save-status");
  const previous = page.locator("#month-end-previous-save-status");
  const ledger = async () => {
    await waitForWrites(page);
    return page.evaluate(() => globalThis.portableRootRead());
  };
  const setCash = async (value, origin) => {
    await amount.fill(value);
    await source.fill(origin);
    await confirmed.check();
  };

  await month.fill("2024-03");
  await setCash("2000", "合成・月B初版");
  await finalize("初版を確定").click();
  await page.getByText("有効版 Rev1", { exact: true }).waitFor();
  await setCash("2010", "合成・月B訂正版");
  await reason.fill("合成の訂正");
  await finalize("訂正版を確定").click();
  await page.getByText("有効版 Rev2", { exact: true }).waitFor();
  const stored = await ledger();
  const monthBRevision = await history.inputValue();

  await month.fill("2024-02");
  await setCash("1000", "合成・月A");
  const oldButton = await draft.elementHandle();
  const lock = "personal-finance-planner:file-write:v1";
  await page.evaluate(
    (name) =>
      new Promise((acquired) => {
        void globalThis.navigator.locks.request(
          name,
          () =>
            new Promise((release) => {
              globalThis.releaseTask086Lock = release;
              acquired();
            }),
        );
      }),
    lock,
  );
  try {
    await draft.click();
    await page.waitForFunction(
      async (name) =>
        (await globalThis.navigator.locks.query()).pending.some(
          (entry) => entry.name === name,
        ),
      lock,
    );
    await month.fill("2024-03");
    await setCash("2999", "合成・月B編集中");
    await reason.fill("月Bの訂正理由を入力中");
    await history.selectOption({ label: "Rev1（旧版）" });
    const older = await history.inputValue();
    await page.evaluate(() => globalThis.releaseTask086Lock());
    await previous
      .getByText(
        "2024-02 の下書きは保存されませんでした。対象年月が変わりました。表示を確認して再操作してください。",
        { exact: true },
      )
      .waitFor({ timeout: 5000 });
    assert.equal(await previous.getAttribute("role"), "status");
    assert.equal(await status.textContent(), "");
    assert.equal(await month.inputValue(), "2024-03");
    assert.equal(await history.inputValue(), older);
    await page.getByText("現預金：2,000 円／合成・月B初版／確認済み").waitFor();
    assert.equal(await amount.inputValue(), "2999");
    assert.equal(await source.inputValue(), "合成・月B編集中");
    assert.equal(await confirmed.isChecked(), true);
    assert.equal(await reason.inputValue(), "月Bの訂正理由を入力中");
    assert.ok(await draft.isEnabled());
    assert.ok(await finalize("訂正版を確定").isEnabled());
    assert.deepEqual(await ledger(), stored);
    console.log(
      "PASS TASK-086 ロック待ち拒否と月Bの入力・履歴・操作可否・台帳の保持",
    );

    await oldButton.evaluate((button) => button.click());
    await status.getByText(/対象年月が変わりました/u).waitFor();
    assert.deepEqual(await ledger(), stored);
    console.log("PASS TASK-086 月切替後に押した旧ボタンの拒否と既存通知");
  } finally {
    await page.evaluate(() => globalThis.releaseTask086Lock?.());
    await oldButton.dispose();
  }

  // Run inside the real write, before the transaction can commit.
  const abortNextWrite = (nextMonth) =>
    page.evaluate((target) => {
      const prototype = globalThis.IDBObjectStore.prototype;
      const put = prototype.put;
      prototype.put = function (...args) {
        const request = Reflect.apply(put, this, args);
        if (
          this.name === "ledger" &&
          this.transaction.db.name === "personal-finance-planner:portable:v1"
        ) {
          prototype.put = put;
          if (target) {
            const selector = globalThis.document.querySelector(
              'select[aria-label="保存済み対象年月"]',
            );
            selector.value = target;
            selector.dispatchEvent(
              new globalThis.Event("change", { bubbles: true }),
            );
          }
          this.transaction.abort();
        }
        return request;
      };
    }, nextMonth);
  await month.fill("2024-02");
  await setCash("1010", "合成・月A確定中");
  await abortNextWrite("2024-03");
  await finalize("初版を確定").click();
  await previous
    .getByText(
      /^2024-02 の確定内容は保存されませんでした。新版の保存を確認できません。/u,
    )
    .waitFor({ timeout: 5000 });
  assert.equal(await month.inputValue(), "2024-03");
  assert.equal(await history.inputValue(), monthBRevision);
  assert.equal(await amount.inputValue(), "2010");
  assert.equal(await status.textContent(), "");
  assert.ok(await finalize("訂正版を確定").isEnabled());
  assert.deepEqual(await ledger(), stored);
  console.log("PASS TASK-086 台帳の実書込み中断後に元の月と失敗理由を通知");

  await month.fill("2024-02");
  await setCash("1020", "合成・月A再操作前");
  await abortNextWrite(null);
  await finalize("初版を確定").click();
  await status.getByText(/^新版の保存を確認できません。/u).waitFor();
  assert.equal(await previous.textContent(), "");
  assert.equal(await amount.inputValue(), "1020");
  assert.deepEqual(await ledger(), stored);
  await setCash("1030", "合成・月A再操作");
  await finalize("初版を確定").click();
  await page.getByText("有効版 Rev1", { exact: true }).waitFor();
  await page.getByText("現預金：1,030 円／合成・月A再操作／確認済み").waitFor();
  assert.equal((await ledger()).revision, stored.revision + 1);
  console.log("PASS TASK-086 同月での失敗理由、入力訂正、再確定");
}

const narrowLongName =
  "合成の借入先名（長い単一行入力の確認用、全文を選択して確認する）";
const narrowLongSource =
  "合成の出所表示が長い場合の折返し確認用テキスト（月末編集）";

async function assertMonthEndFits(page, width, label, reports) {
  const report = await page.evaluate(() => {
    // Overflow is judged at the natural horizontal position; never scroll sideways here.
    const scrollRoot = globalThis.document.documentElement;
    const scrollTo = (y) =>
      globalThis.scrollTo({ left: 0, top: y, behavior: "instant" });
    scrollTo(globalThis.scrollY);
    const clientWidth = scrollRoot.clientWidth;
    const editor = globalThis.document.querySelector(".month-end-editor");
    const outside = [];
    for (const el of editor.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.left < -0.5 || r.right > clientWidth + 0.5)
        outside.push({
          tag: el.tagName.toLowerCase(),
          cls: typeof el.className === "string" ? el.className : "",
          text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 30),
          left: +r.left.toFixed(2),
          right: +r.right.toFixed(2),
        });
    }
    const scrollWidth = scrollRoot.scrollWidth;
    const controls = [
      ...editor.querySelectorAll("input, select, textarea, button"),
    ].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && !el.disabled;
    });
    const unhittable = [];
    const unfocusable = [];
    for (const el of controls) {
      const before = globalThis.scrollY;
      const r0 = el.getBoundingClientRect();
      if (r0.top < 0 || r0.bottom > globalThis.innerHeight)
        scrollTo(before + r0.top + r0.height / 2 - globalThis.innerHeight / 2);
      const r = el.getBoundingClientRect();
      const hit = globalThis.document.elementFromPoint(
        r.left + r.width / 2,
        r.top + r.height / 2,
      );
      const name =
        el.tagName.toLowerCase() +
        (el.getAttribute("aria-label") || el.textContent || el.value || "")
          .trim()
          .slice(0, 24);
      if (!hit || (hit !== el && !el.contains(hit))) unhittable.push(name);
      el.focus({ preventScroll: true });
      if (globalThis.document.activeElement !== el) unfocusable.push(name);
    }
    scrollTo(globalThis.scrollY);
    return {
      clientWidth,
      scrollWidth,
      scrollX: globalThis.scrollX,
      sourceWidths: [...editor.querySelectorAll("label")]
        .filter((label) => label.textContent.trim() === "出所")
        .map(
          (label) =>
            +label
              .querySelector("input")
              .getBoundingClientRect()
              .width.toFixed(2),
        ),
      outsideCount: outside.length,
      outside: outside.slice(0, 8),
      controlCount: controls.length,
      unhittable: unhittable.slice(0, 8),
      unfocusable: unfocusable.slice(0, 8),
    };
  });
  const entry = { label, width, ...report };
  reports.push(entry);
  console.log("TASK074-FIT " + JSON.stringify(entry));
  assert.equal(
    report.clientWidth,
    width,
    "viewport width not applied: " + label,
  );
  assert.equal(report.scrollX, 0, "horizontal scroll position moved: " + label);
  assert.ok(
    report.scrollWidth <= width && report.outsideCount === 0,
    "month-end editor overflows at " + label + ": " + JSON.stringify(entry),
  );
  assert.deepEqual(
    report.unhittable,
    [],
    "month-end control not hittable at " + label,
  );
  assert.deepEqual(
    report.unfocusable,
    [],
    "month-end control not focusable at " + label,
  );
}

// TASK-075: a month-end amount must show its whole value inside the field, right after
// typing and after focus leaves it. The text advance width is compared with the input's
// content box; the field's outer size and the DOM value alone are not evidence.
function measureMonthEndAmount(input) {
  const style = globalThis.getComputedStyle(input);
  const probe = globalThis.document.createElement("span");
  for (const name of [
    "fontFamily",
    "fontSize",
    "fontWeight",
    "fontStyle",
    "letterSpacing",
    "fontVariantNumeric",
    "fontFeatureSettings",
    "wordSpacing",
  ])
    probe.style[name] = style[name];
  probe.style.whiteSpace = "pre";
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.top = "-9999px";
  probe.textContent = input.value;
  globalThis.document.body.append(probe);
  const textWidth = probe.getBoundingClientRect().width;
  probe.remove();
  const box = input.getBoundingClientRect();
  const inset = [
    "borderLeftWidth",
    "borderRightWidth",
    "paddingLeft",
    "paddingRight",
  ].reduce((sum, name) => sum + Number.parseFloat(style[name]), 0);
  return {
    value: input.value,
    textWidth: +textWidth.toFixed(2),
    contentWidth: +(box.width - inset).toFixed(2),
    scrollLeft: input.scrollLeft,
  };
}

async function assertMonthEndAmounts(
  page,
  width,
  kind,
  group,
  values,
  reports,
) {
  const input = group.locator('input[type="number"]').first();
  for (const value of values) {
    await input.fill(value);
    for (const phase of ["typed", "blurred"]) {
      if (phase === "blurred") await input.press("Tab");
      const measured = await input.evaluate(measureMonthEndAmount);
      const entry = {
        width,
        kind,
        value,
        phase,
        ...measured,
        fits: measured.textWidth <= measured.contentWidth,
      };
      reports.push(entry);
      console.log("TASK075-AMOUNT " + JSON.stringify(entry));
      assert.equal(measured.value, value, `${kind} amount changed at ${width}`);
      assert.ok(
        entry.fits,
        `${kind} amount text is clipped at ${width} (${phase}, ${value}): ${JSON.stringify(entry)}`,
      );
      assert.equal(
        measured.scrollLeft,
        0,
        `${kind} amount text scrolled inside the field at ${width} (${phase}, ${value})`,
      );
    }
  }
}

// TASK-075: 訂正理由 keeps its text on one row; only the input may wrap below it.
async function assertReasonRow(page, width, reports) {
  const report = await page
    .getByLabel("訂正理由", { exact: true })
    .evaluate((input) => {
      const text = input.closest("label").firstChild;
      const rows = new Set();
      for (let i = 0; i < text.textContent.length; i++) {
        const range = globalThis.document.createRange();
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        rows.add(Math.round(range.getBoundingClientRect().top));
      }
      return {
        label: text.textContent,
        glyphRows: rows.size,
        inputWidth: +input.getBoundingClientRect().width.toFixed(2),
      };
    });
  const entry = { width, ...report };
  reports.push(entry);
  console.log("TASK075-REASON " + JSON.stringify(entry));
  assert.equal(report.label, "訂正理由");
  assert.equal(
    report.glyphRows,
    1,
    `訂正理由 is split across rows at ${width}: ${JSON.stringify(entry)}`,
  );
}

async function testMonthEndNarrowLayout(browser, url, observe) {
  const context = await browser.newContext({ offline: true });
  const reports = [];
  try {
    const page = await context.newPage();
    await observe(page, url);
    await page.goto(url + "#/overview");
    await authorizePortable(page, "create");
    await page.getByRole("link", { name: "設定", exact: true }).click();
    await page
      .getByRole("button", { name: "通知間隔を保存", exact: true })
      .click();
    await page
      .getByText("バックアップ通知間隔を保存しました。", { exact: true })
      .waitFor();
    await page.getByRole("link", { name: "総合サマリ", exact: true }).click();
    const month = () => page.getByLabel("対象年月", { exact: true });
    const loanGroups = () => page.locator(".month-end-loan");
    const cashGroup = () =>
      page.getByRole("group", { name: "現預金", exact: true });
    const saveDraft = async () => {
      await page
        .getByRole("button", { name: "下書きを保存", exact: true })
        .click();
      await page.waitForFunction(
        () =>
          !globalThis.document.querySelector(
            ".month-end-editor fieldset:disabled",
          ),
      );
      assert.equal(
        (await page.locator("#month-end-save-status").textContent()).trim(),
        "",
        "draft save reported an error",
      );
    };
    await month().fill("2024-02");
    await page
      .locator('[data-numeric-key="month-end-cash"]')
      .locator("input")
      .fill("997");
    await cashGroup().getByLabel("出所", { exact: true }).fill("合成月末記録");
    await cashGroup().getByLabel("確認済み", { exact: true }).check();
    await saveDraft();
    await page.getByRole("button", { name: "初版を確定", exact: true }).click();
    await page.getByText("有効版 Rev1", { exact: true }).waitFor();
    await page.getByRole("button", { name: "借入を追加", exact: true }).click();
    await loanGroups()
      .last()
      .getByLabel("借入先名", { exact: true })
      .fill(narrowLongName);
    await loanGroups()
      .last()
      .getByLabel("出所", { exact: true })
      .first()
      .fill(narrowLongSource);
    // TASK-075: the saved loan carries principal 1001 (its first 出所 belongs to the principal).
    await loanGroups()
      .last()
      .locator('input[type="number"]')
      .first()
      .fill("1001");
    await saveDraft();
    assert.equal(
      await loanGroups().count(),
      1,
      "fixture requires one saved loan",
    );
    let revision = 1;
    for (const width of [320, 360, 375, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.reload({ waitUntil: "load" });
      await page.getByRole("heading", { name: "世帯サマリー" }).waitFor();
      await month().fill("2024-02");
      await page
        .getByRole("button", { name: "借入を追加", exact: true })
        .waitFor();
      // Every width starts from the same saved state: exactly one loan,
      // restored from the saved draft or from the active revision.
      assert.equal(
        await loanGroups().count(),
        1,
        `width ${width} did not restore the one saved loan`,
      );
      await assertMonthEndFits(
        page,
        width,
        `${width} initial with saved loan`,
        reports,
      );
      // TASK-075: the saved loan's principal, typed and after focus leaves, at every width.
      await assertMonthEndAmounts(
        page,
        width,
        "existing",
        loanGroups().first(),
        ["1001", "8888888", "9007199254740991", "1001"],
        reports,
      );
      await assertReasonRow(page, width, reports);
      await page
        .getByRole("button", { name: "借入を追加", exact: true })
        .click();
      assert.equal(await loanGroups().count(), 2, "loan add did not render");
      const added = loanGroups().last();
      await assertMonthEndFits(page, width, `${width} after loan add`, reports);
      await assertMonthEndAmounts(
        page,
        width,
        "added",
        added,
        ["1001", "8888888", "9007199254740991"],
        reports,
      );
      await added.getByLabel("借入先名", { exact: true }).fill("合成追加借入");
      await added
        .getByLabel("出所", { exact: true })
        .first()
        .fill(narrowLongSource);
      const principal = added.locator('input[type="number"]').first();
      await principal.fill("1000");
      await principal.press("Tab");
      await added.locator('[data-numeric-direction="1"]').first().click();
      assert.notEqual(
        await principal.inputValue(),
        "1000",
        "stepper did not change the amount",
      );
      await assertMonthEndFits(
        page,
        width,
        `${width} after edit and step`,
        reports,
      );
      await saveDraft();
      await assertMonthEndFits(
        page,
        width,
        `${width} after draft save`,
        reports,
      );
      // The saved draft must keep the added loan and its name after a reload.
      await page.reload({ waitUntil: "load" });
      await page.getByRole("heading", { name: "世帯サマリー" }).waitFor();
      await month().fill("2024-02");
      await page
        .getByRole("button", { name: "借入を追加", exact: true })
        .waitFor();
      assert.equal(
        await loanGroups().count(),
        2,
        "saved draft did not keep the added loan",
      );
      assert.equal(
        await loanGroups()
          .last()
          .getByLabel("借入先名", { exact: true })
          .inputValue(),
        "合成追加借入",
        "saved draft did not keep the added loan name",
      );
      await loanGroups()
        .last()
        .getByRole("button", { name: "この借入を下書きから外す", exact: true })
        .click();
      assert.equal(
        await loanGroups().count(),
        1,
        "remove did not restore loan count",
      );
      await assertMonthEndFits(page, width, `${width} after remove`, reports);
      // Persist the one-loan state so the next width starts from the same data.
      await saveDraft();
      await page.getByRole("link", { name: "返済計画", exact: true }).click();
      await page.getByRole("button", { name: "総合サマリーへ戻る" }).click();
      await page.getByRole("link", { name: "返済計画", exact: true }).waitFor();
      await month().fill("2024-02");
      // Finalize a corrected revision at this width.
      const next = revision + 1;
      await page
        .getByLabel("訂正理由", { exact: true })
        .fill(`合成訂正 ${width}`);
      await page
        .getByRole("button", { name: "訂正版を確定", exact: true })
        .click();
      await page.getByText(`有効版 Rev${next}`, { exact: true }).waitFor();
      assert.equal(
        (await page.locator("#month-end-save-status").textContent()).trim(),
        "",
        "finalize reported an error",
      );
      revision = next;
      await assertMonthEndFits(
        page,
        width,
        `${width} after finalize Rev${next}`,
        reports,
      );
    }
    console.log(
      "TASK-074 month-end narrow layout passed: widths=320,360,375,1280, each with initial, loan add, edit, draft save, remove, corrected finalize to Rev" +
        revision +
        "; checks=" +
        reports.length,
    );
  } finally {
    await context.close();
  }
}

const r8Db = "personal-finance-planner:ui-step";
const r8Store = "steps";
const r8OldKey = "personal-finance-planner:ui-step:v1";
const r8X = "payroll-base";
const r8Y = "payroll-allowance";
const r8Spare = "payroll-annual-bonus";
const r8Saved = "刻み幅を保存しました。";

function watchR8Native({ name, store }) {
  const events = [];
  globalThis.r8Events = events;
  let next = 0;
  let operation = null;
  const ids = new WeakMap();
  const txns = new WeakMap();
  const safe = (record) => {
    try {
      events.push({ ...record, at: globalThis.performance.now() });
    } catch {
      /* Observation is optional to the product. */
    }
  };
  globalThis.document.addEventListener(
    "click",
    (event) => {
      try {
        const button = event.target.closest("button");
        if (
          button?.textContent === "刻み幅を確定" ||
          button?.textContent === "項目設定を解除（既定に戻す）"
        ) {
          const key = button.closest("[data-step-item]").dataset.stepItem;
          operation = ++next;
          safe({
            type: "input",
            operation,
            key,
            reset: button.textContent !== "刻み幅を確定",
          });
        }
      } catch {
        /* No interference with dispatch. */
      }
    },
    { capture: true, passive: true },
  );
  const open = globalThis.IDBFactory.prototype.open;
  globalThis.IDBFactory.prototype.open = function (...args) {
    const q = Reflect.apply(open, this, args);
    if (args[0] === name) {
      try {
        const id = ++next;
        const owner = operation;
        safe({ type: "open", id, operation: owner });
        q.addEventListener("success", () => ids.set(q.result, id));
        for (const type of ["success", "error", "blocked", "upgradeneeded"])
          q.addEventListener(type, () =>
            safe({ type: "open:" + type, id, operation: owner }),
          );
      } catch {
        /* Preserve native result. */
      }
    }
    return q;
  };
  const transaction = globalThis.IDBDatabase.prototype.transaction;
  globalThis.IDBDatabase.prototype.transaction = function (...args) {
    const tx = Reflect.apply(transaction, this, args);
    if (this.name === name && tx.objectStoreNames.contains(store)) {
      try {
        const id = ++next;
        const correlation = {
          id,
          operation,
          connection: ids.get(this),
          mode: tx.mode,
        };
        txns.set(tx, correlation);
        safe({ type: "transaction", ...correlation });
        for (const type of ["complete", "abort"])
          tx.addEventListener(type, () => safe({ type, ...correlation }));
      } catch {
        /* Preserve native result. */
      }
    }
    return tx;
  };
  for (const method of ["put", "delete"]) {
    const native = globalThis.IDBObjectStore.prototype[method];
    globalThis.IDBObjectStore.prototype[method] = function (...args) {
      const correlation = txns.get(this.transaction);
      const target = this.name === store && correlation;
      const requestId = target ? ++next : null;
      if (target)
        safe({ type: "issue:" + method, ...correlation, requestId, args });
      const q = Reflect.apply(native, this, args);
      if (target) {
        try {
          safe({ type: "returned:" + method, ...correlation, requestId });
          for (const type of ["success", "error"])
            q.addEventListener(type, () =>
              safe({ type: "request:" + type, ...correlation, requestId }),
            );
        } catch {
          /* Preserve native result. */
        }
      }
      return q;
    };
  }
}

const r8FinanceDb = "personal-finance-planner:portable:v1";
const r8WebFinance = "personal-finance-planner:monthly:v1";

const r8Digest = (value) => createHash("sha256").update(value).digest("hex");
const r8Route = (url) => {
  const entry = new globalThis.URL(url);
  entry.hash = entry.search = "";
  return r8Digest(entry.href);
};

async function r8Identity() {
  const html = r8Digest(await readFile(builtHtml));
  assert.equal(
    html,
    process.env.TASK056_R8_HTML_SHA256,
    "launcher bytes differ from the fixed candidate",
  );
  return { html, candidate: process.env.TASK056_R8_SHA };
}

async function r8Snapshot(page) {
  return page.evaluate(
    async ({ name, store, old, financeDb, webFinance }) => {
      const names = await globalThis.indexedDB.databases();
      const step = names.find((info) => info.name === name);
      const financeSchema =
        names.find((info) => info.name === financeDb)?.version ?? null;
      const ledger =
        financeSchema === null ? null : await globalThis.portableRootRead();
      const read = () =>
        new Promise((resolve, reject) => {
          const q = globalThis.indexedDB.open(name, 1);
          q.onupgradeneeded = () => q.transaction.abort();
          q.onblocked = () => reject(new Error("Evidence read blocked"));
          q.onerror = () => reject(q.error);
          q.onsuccess = () => {
            const db = q.result;
            let tx;
            try {
              tx = db.transaction(store, "readonly");
            } catch (error) {
              db.close();
              reject(error);
              return;
            }
            const all = tx.objectStore(store).openCursor();
            const items = {};
            all.onsuccess = () => {
              if (all.result) {
                items[JSON.stringify(all.result.key)] = all.result.value;
                all.result.continue();
              }
            };
            tx.oncomplete = () => {
              db.close();
              resolve(items);
            };
            tx.onabort = () => {
              db.close();
              reject(tx.error);
            };
          };
        });
      const rawWeb =
        globalThis.location.protocol === "file:"
          ? null
          : globalThis.localStorage.getItem(webFinance);
      return {
        ledger,
        financeSchema,
        web: rawWeb === null ? null : JSON.parse(rawWeb),
        old: globalThis.localStorage.getItem(old),
        schema: step?.version ?? null,
        values: step?.version === 1 ? await read() : {},
      };
    },
    {
      name: r8Db,
      store: r8Store,
      old: r8OldKey,
      financeDb: r8FinanceDb,
      webFinance: r8WebFinance,
    },
  );
}

function r8Financial({ ledger, financeSchema, web, old }) {
  // Use the same JSON.stringify(state, null, 2) as StorageRepository.export,
  // on the read-only stored synthetic state. Clicking Export updates finance.
  const record = ({ generation, state }) => ({
    generation,
    state: JSON.parse(state),
    financeJSON: r8Digest(JSON.stringify(JSON.parse(state), null, 2)),
  });
  return {
    file: {
      schema: financeSchema,
      region: ledger ? r8Digest(ledger.region) : null,
      entry: ledger ? r8Digest(ledger.entry) : null,
      revision: ledger?.revision ?? null,
      ledgerSHA256: ledger ? r8Digest(JSON.stringify(ledger)) : null,
      paths: Object.fromEntries(
        Object.entries(ledger?.paths ?? {}).map(([target, saved]) => [
          r8Digest(target),
          record(saved),
        ]),
      ),
    },
    web:
      web === null
        ? null
        : { ...record(web), envelopeSHA256: r8Digest(JSON.stringify(web)) },
    legacyStep: { present: old !== null, value: old },
  };
}

const r8StepKey = (route, key) => JSON.stringify([route, "item:" + key]);
const r8Record = (snapshot, targets = []) => {
  const selected = new Set(targets);
  return {
    schema: snapshot.schema,
    targets: Object.fromEntries(
      targets.map((target) => [
        target,
        {
          present: Object.hasOwn(snapshot.values, target),
          value: snapshot.values[target] ?? null,
        },
      ]),
    ),
    other: Object.fromEntries(
      Object.entries(snapshot.values).filter(([key]) => !selected.has(key)),
    ),
    finance: r8Financial(snapshot),
  };
};

function r8SameSteps(before, after) {
  assert.equal(after.schema, before.schema);
  assert.deepEqual(after.values, before.values);
  assert.equal(after.old, before.old);
}

async function r8Operation(evidence, operation, page, targets, run) {
  const proof = { operation, result: "not-passed" };
  evidence.operations.push(proof);
  const before = await r8Snapshot(page);
  proof.before = r8Record(before, targets);
  const traceAt = await r8TraceLength(page);
  let outcome;
  try {
    outcome = await run(before);
    proof.display = outcome.display;
    proof.write = outcome.write;
  } finally {
    if (traceAt !== null) {
      proof.trace = await page.evaluate(
        (i) => globalThis.r8Events.slice(i),
        traceAt,
      );
    }
    const after = await r8Snapshot(page);
    proof.after = r8Record(after, targets);
    if (outcome) {
      outcome.verify(before, after);
      proof.result = outcome.result;
    }
  }
}

async function r8Display(locator, expected) {
  const status = locator.getByText(expected, {
    exact: typeof expected === "string",
  });
  await status.waitFor({ timeout: 7000 });
  return status.textContent();
}

async function r8FileEntry(
  page,
  url,
  route,
  heading,
  evidence,
  entryId,
  create = false,
) {
  evidence.start ??= [];
  const proof = {
    entryId,
    route: r8Route(url),
    requested: create ? "create-A" : "normal-only",
  };
  evidence.start.push(proof);
  await expectRoute(page, url, route, heading, {
    create,
    reload: entryId.endsWith(":reload"),
    onDecision: (visible) => {
      proof.cutoverVisible = visible;
    },
    onRecord: (record) => {
      proof.cutover = {
        mode: record.mode,
        region: r8Digest(record.region),
        id: r8Digest(JSON.stringify(record)),
      };
    },
  });
  assert.equal(r8Route(page.url()), proof.route);
  const edit = page.locator(
    route === "payroll"
      ? '[data-numeric-key="payroll-base"] > .numeric-control-row .numeric-frame > input'
      : 'input[name="backup-reminder-days"]',
  );
  await edit.waitFor();
  proof.editable = await edit.isEditable();
  proof.legacyWarning = await page
    .locator(".legacy-change-warning")
    .isVisible();
  const { ledger, schema } = await r8Snapshot(page);
  proof.region = ledger ? r8Digest(ledger.region) : null;
  proof.ledgerEntry = ledger ? r8Digest(ledger.entry) : null;
  proof.revision = ledger?.revision ?? null;
  proof.stepSchema = schema;
  assert.ok(proof.editable && !proof.legacyWarning && proof.region);
  if (create) {
    assert.equal(proof.cutoverVisible, true);
    assert.equal(proof.region, proof.cutover.region);
    assert.equal(proof.ledgerEntry, r8Digest(fileKey(url)));
    evidence.initialCutover = proof.cutover.id;
    evidence.region = proof.region;
    evidence.ledgerEntry = proof.ledgerEntry;
  } else {
    assert.equal(proof.cutoverVisible, false);
    assert.equal(proof.region, evidence.region);
    assert.equal(proof.ledgerEntry, evidence.ledgerEntry);
    proof.cutoverRef = evidence.initialCutover;
    assert.ok(proof.cutoverRef);
  }
  proof.result = "normal-editable";
}

async function r8Field(page, key) {
  const p = page.locator('[data-step-item="' + key + '"]');
  await p.locator(":scope > summary").click();
  const input = p.locator("input");
  await input.waitFor({ timeout: 6000 });
  const save = p.getByRole("button", { name: "刻み幅を確定", exact: true });
  await save
    .and(p.locator('[aria-disabled="false"]'))
    .waitFor({ timeout: 6000 });
  return {
    p,
    input,
    save,
    reset: p.getByRole("button", { name: /既定に戻す/u }),
  };
}

async function r8Hold(page, key) {
  await page.evaluate(
    ({ name, store, key }) => {
      globalThis.r8Released = false;
      globalThis.r8Held = "opening";
      const q = globalThis.indexedDB.open(name, 1);
      q.onupgradeneeded = () => q.transaction.abort();
      q.onerror = () => {
        globalThis.r8Held = "error";
      };
      q.onsuccess = () => {
        const db = q.result;
        const tx = db.transaction(store, "readwrite");
        const object = tx.objectStore(store);
        const until = globalThis.performance.now() + 4000;
        tx.oncomplete = () => {
          db.close();
          globalThis.r8Held = "complete";
        };
        tx.onabort = () => {
          db.close();
          globalThis.r8Held = "abort";
        };
        const next = () => {
          const req = object.get(key);
          req.onsuccess = () => {
            if (!req.result) {
              tx.abort();
              return;
            }
            globalThis.r8Held = "held";
            if (!globalThis.r8Released && globalThis.performance.now() < until)
              next();
          };
        };
        next();
      };
    },
    { name: r8Db, store: r8Store, key },
  );
  await page.waitForFunction(() => globalThis.r8Held === "held", null, {
    timeout: 3000,
  });
}

async function r8Trial(root, caseName, mode, order, index) {
  const directory = path.join(root, caseName + "-" + index);
  await mkdir(directory);
  const a = path.join(directory, "経路 A.html");
  const b = path.join(directory, "B.html");
  await Promise.all([copyFile(builtHtml, a), copyFile(builtHtml, b)]);
  const files = [pathToFileURL(a).href, pathToFileURL(b).href];
  const bytes = (file) =>
    readFile(file).then((buffer) =>
      createHash("sha256").update(buffer).digest("hex"),
    );
  const identity = await r8Identity();
  assert.deepEqual(await Promise.all([bytes(a), bytes(b)]), [
    identity.html,
    identity.html,
  ]);
  const paths = files.map((url) =>
    createHash("sha256").update(url).digest("hex"),
  );
  const profile = path.join(directory, "isolated");
  const open = () => r8Open(profile, evidence);
  let runtime;
  const out = process.env.TASK056_R8_EVIDENCE;
  assert.ok(out);
  const evidence = {
    caseName,
    index,
    order,
    ...identity,
    profile: r8Digest(profile),
    paths,
    clock: [],
    steps: {},
    operations: [],
    network: [],
  };
  let seq = 0;
  const mark = (event, data = {}) => {
    const time = globalThis.performance.now();
    evidence.clock.push({ seq: ++seq, event, time, ...data });
    return time;
  };
  const entry = (page, i, id, create = false) =>
    r8FileEntry(page, files[i], "payroll", "給与計算", evidence, id, create);
  const newPage = async (watch) => {
    const page = await runtime.profile.newPage();
    await page.addInitScript(installStateReader);
    if (watch)
      await page.addInitScript(watchR8Native, { name: r8Db, store: r8Store });
    page.on("request", (event) => {
      if (
        !event.isNavigationRequest() ||
        !files.includes(event.url().split("#")[0])
      )
        evidence.network.push(event.resourceType());
    });
    return page;
  };
  const storeKey = (pathIndex, key) => r8StepKey(paths[pathIndex], key);
  const expected = {};
  try {
    runtime = await open();
    evidence.edge = runtime.browser.version();
    const seed = [await newPage(false), await newPage(false)];
    await entry(seed[0], 0, "A:setup", true);
    await entry(seed[1], 1, "B:setup");
    assert.equal(evidence.start[0].stepSchema, null);
    assert.equal(evidence.start[1].stepSchema, null);
    const empty = await r8Snapshot(seed[0]);
    assert.equal(empty.schema, null);
    mark("normal-start-before-step-db");
    // This is a deliberately unrelated legacy test marker, never used by the application.
    await seed[0].evaluate(
      (key) =>
        globalThis.localStorage.setItem(key, "synthetic legacy unchanged"),
      r8OldKey,
    );
    const beforeCreate = await r8Snapshot(seed[0]);
    evidence.beforeCreate = r8Financial(beforeCreate);
    for (let i = 0; i < 2; i++) {
      for (const [j, key] of [r8X, r8Y, r8Spare].entries()) {
        const value = (i + 1) * 100 + j + 1;
        const id = storeKey(i, key);
        await r8SetStep(
          evidence,
          seed[i],
          await r8Field(seed[i], key),
          "seed-" + i + "-" + key,
          id,
          value,
        );
        expected[id] = { version: 1, value };
      }
    }
    const seeded = await r8Snapshot(seed[0]);
    const mirrored = await r8Snapshot(seed[1]);
    evidence.seeded = { values: seeded.values, finance: r8Financial(seeded) };
    assert.deepEqual(seeded.values, expected);
    assert.deepEqual(mirrored.values, expected);
    assert.deepEqual(r8Financial(seeded), evidence.beforeCreate);
    await Promise.all(seed.map((page) => page.close()));

    const tabs = await Promise.all(
      Array.from({ length: 4 }, () => newPage(mode !== "control")),
    );
    for (const [i, page] of tabs.entries())
      await entry(page, Math.floor(i / 2), ["A1", "A2", "B1", "B2"][i]);
    const allBefore = await Promise.all(tabs.map((page) => r8Snapshot(page)));
    evidence.before = allBefore.map((snapshot) => ({
      values: snapshot.values,
      finance: r8Financial(snapshot),
    }));
    for (const snapshot of allBefore) {
      assert.deepEqual(snapshot.values, expected);
      assert.deepEqual(r8Financial(snapshot), evidence.beforeCreate);
    }
    const same = mode === "causal" || mode === "simultaneous";
    const ops = same
      ? [
          { key: r8X, path: 0, n: 701, tab: 0 },
          {
            key: r8X,
            path: 0,
            n: 702,
            tab: 1,
            reset: caseName.includes("reset"),
          },
        ]
      : [
          { key: r8X, path: 0, n: 701, tab: 0 },
          { key: r8Y, path: 0, n: 702, tab: 1 },
          { key: r8X, path: 1, n: 703, tab: 2 },
          { key: r8Y, path: 1, n: 704, tab: 3, reset: true },
        ];
    const touched = [
      ...new Set(ops.map(({ path, key }) => storeKey(path, key))),
    ];
    const operations = ops.map(({ tab, path, key, n, reset }) => ({
      operation: caseName + "-" + index + "-tab-" + tab,
      tab,
      target: storeKey(path, key),
      request: reset ? "reset" : n,
      before: r8Record(allBefore[tab], touched),
    }));
    evidence.operations.push(...operations);
    const controls = await Promise.all(
      ops.map(({ tab, key }) => r8Field(tabs[tab], key)),
    );
    await Promise.all(
      ops.map(({ n, reset }, i) =>
        reset ? undefined : controls[i].input.fill(String(n)),
      ),
    );
    const target = await Promise.all(
      ops.map(async ({ reset }, i) => {
        const button = reset ? controls[i].reset : controls[i].save;
        await button.evaluate((el) =>
          el.scrollIntoView({ block: "center", behavior: "instant" }),
        );
        const box = await button.boundingBox();
        assert.ok(box && box.width > 0 && box.height > 0);
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }),
    );
    const checkResult = async (i) => {
      const { p } = controls[i];
      operations[i].display = await r8Display(p, r8Saved);
      mark("saved-display", {
        tab: ops[i].tab,
        operation: operations[i].operation,
      });
    };
    const trigger = async (i) => {
      const { tab } = ops[i];
      mark("input-dispatch", { tab });
      await tabs[tab].mouse.click(target[i].x, target[i].y);
    };
    const events = (i) => tabs[ops[i].tab].evaluate(() => globalThis.r8Events);
    const registration = async (i) => {
      await tabs[ops[i].tab].waitForFunction(
        () => {
          const records = globalThis.r8Events;
          return records.some(
            (record) =>
              record.type === "transaction" &&
              record.mode === "readwrite" &&
              record.operation !== null,
          );
        },
        null,
        { timeout: 1700, polling: 10 },
      );
      mark("registered", { tab: ops[i].tab });
    };
    const terminal = async (i) => {
      const log = await events(i);
      const input = log.find((x) => x.type === "input" && x.key === ops[i].key);
      assert.ok(input, "product input must be observed");
      const rw = log.find(
        (x) =>
          x.type === "transaction" &&
          x.mode === "readwrite" &&
          x.operation === input.operation,
      );
      assert.ok(rw, "native readwrite must be observed");
      assert.ok(
        log.some((x) => x.type === "open:success" && x.id === rw.connection),
      );
      const issued = log.filter(
        (x) => x.id === rw.id && x.type.startsWith("issue:"),
      );
      assert.equal(issued.length, 1);
      assert.deepEqual(issued[0].args.at(-1), [
        paths[ops[i].path],
        "item:" + ops[i].key,
      ]);
      assert.equal(issued[0].type, ops[i].reset ? "issue:delete" : "issue:put");
      assert.ok(
        log.some(
          (x) =>
            x.type === "returned:" + (ops[i].reset ? "delete" : "put") &&
            x.id === rw.id &&
            x.requestId === issued[0].requestId,
        ),
      );
      assert.ok(
        log.some(
          (x) =>
            x.type === "request:success" &&
            x.id === rw.id &&
            x.requestId === issued[0].requestId,
        ),
      );
      assert.ok(log.some((x) => x.type === "complete" && x.id === rw.id));
      assert.ok(!log.some((x) => x.type === "abort" && x.id === rw.id));
      evidence.steps[ops[i].tab] = log;
      operations[i].write = {
        basis: "native",
        operation: input.operation,
        transaction: rw.id,
        terminal: "complete",
        issued: 1,
      };
      mark("terminal", { tab: ops[i].tab, operation: operations[i].operation });
    };
    const putExpected = ({ path, key, n, reset }) => {
      if (reset) Reflect.deleteProperty(expected, storeKey(path, key));
      else expected[storeKey(path, key)] = { version: 1, value: n };
    };
    if (mode === "causal") {
      for (const i of order === "A" ? [0, 1] : [1, 0]) {
        const pre = await r8Snapshot(tabs[ops[i].tab]);
        operations[i].before = r8Record(pre, touched);
        assert.deepEqual(pre.values, expected);
        assert.deepEqual(r8Financial(pre), evidence.beforeCreate);
        await trigger(i);
        await checkResult(i);
        await terminal(i);
        putExpected(ops[i]);
        const post = await r8Snapshot(tabs[ops[i].tab]);
        operations[i].after = r8Record(post, touched);
        assert.deepEqual(post.values, expected);
        assert.deepEqual(r8Financial(post), evidence.beforeCreate);
      }
    } else if (mode === "control") {
      const groups =
        order === "A"
          ? [
              [0, 1],
              [2, 3],
            ]
          : [
              [2, 3],
              [0, 1],
            ];
      for (const group of groups) await Promise.all(group.map(trigger));
      for (const i of ops.keys()) {
        await checkResult(i);
        putExpected(ops[i]);
      }
      evidence.observation = "unmodified product, UI and before/after only";
      for (const proof of operations)
        proof.write = {
          basis: "non-instrumented UI and snapshots",
          issued: "not observed",
          terminal: "not observed",
        };
    } else {
      const holder = tabs[3];
      await r8Hold(holder, [paths[1], "item:" + r8Spare]);
      const start = mark("holder-acquired");
      try {
        const groups = same
          ? [[0, 1]]
          : order === "A"
            ? [
                [0, 1],
                [2, 3],
              ]
            : [
                [2, 3],
                [0, 1],
              ];
        for (const group of groups)
          await Promise.all(
            group.map(async (i) => {
              await trigger(i);
              await registration(i);
            }),
          );
        const all = mark("all-registered");
        assert.ok(all - start <= 2000, "registration deadline exceeded");
        const releaseAt = mark("release-directed");
        assert.ok(releaseAt - all <= 100 && releaseAt - start <= 2000);
        await holder.evaluate(() => {
          globalThis.r8Released = true;
        });
        await holder.waitForFunction(
          () => globalThis.r8Held === "complete",
          null,
          { timeout: 1000, polling: 10 },
        );
        assert.ok(mark("holder-complete") - releaseAt <= 1000);
      } catch (error) {
        mark("trial-abandoned");
        await holder.evaluate(() => {
          globalThis.r8Released = true;
        });
        throw error;
      }
      for (const i of ops.keys()) {
        await checkResult(i);
        await terminal(i);
        if (!same) putExpected(ops[i]);
      }
      if (same) {
        const record = (await r8Snapshot(tabs[0])).values[storeKey(0, r8X)];
        assert.ok([701, 702].includes(record?.value));
        expected[storeKey(0, r8X)] = record;
      }
    }
    const after = await Promise.all(tabs.map((page) => r8Snapshot(page)));
    evidence.after = after.map((snapshot) => ({
      values: snapshot.values,
      finance: r8Financial(snapshot),
    }));
    for (const snapshot of after) {
      assert.deepEqual(snapshot.values, expected);
      assert.deepEqual(r8Financial(snapshot), evidence.beforeCreate);
    }
    for (const proof of operations) {
      proof.after ??= r8Record(after[proof.tab], touched);
      proof.result = proof.after.targets[proof.target];
    }
    for (const [i, page] of tabs.entries())
      await entry(
        page,
        Math.floor(i / 2),
        ["A1", "A2", "B1", "B2"][i] + ":reload",
      );
    evidence.reloaded = [];
    for (const page of tabs) {
      const s = await r8Snapshot(page);
      evidence.reloaded.push({ values: s.values, finance: r8Financial(s) });
      assert.deepEqual(s.values, expected);
      assert.deepEqual(r8Financial(s), evidence.beforeCreate);
    }
    await r8Close(runtime, evidence);
    runtime = undefined;
    mark("edge-exited-normally");
    runtime = await open();
    evidence.restarted = [];
    for (let i = 0; i < 2; i++) {
      const page = await newPage(false);
      await entry(page, i, ["A:restart", "B:restart"][i]);
      const s = await r8Snapshot(page);
      evidence.restarted.push({ values: s.values, finance: r8Financial(s) });
      assert.deepEqual(s.values, expected);
      assert.deepEqual(r8Financial(s), evidence.beforeCreate);
    }
    assert.deepEqual(evidence.network, []);
    await r8Close(runtime, evidence);
    runtime = undefined;
    evidence.verdict = "pass";
  } catch (error) {
    evidence.verdict = "not-passed";
    evidence.error = String(error);
    if (runtime) {
      evidence.failureTrace = await Promise.all(
        runtime.profile
          .pages()
          .map((page) =>
            page.evaluate(() => globalThis.r8Events ?? []).catch(() => []),
          ),
      );
      evidence.failureSnapshots = await Promise.all(
        runtime.profile.pages().map((page) =>
          r8Snapshot(page)
            .then((s) => ({ values: s.values, finance: r8Financial(s) }))
            .catch(() => null),
        ),
      );
    }
    throw error;
  } finally {
    try {
      await runtime?.close();
    } finally {
      await writeFile(
        path.join(out, caseName + "-" + index + ".json"),
        JSON.stringify(evidence, null, 2),
      );
    }
  }
}

function r8StoredFinance(snapshot, url) {
  const file = new globalThis.URL(url).protocol === "file:";
  const saved = file ? snapshot.ledger?.paths[fileKey(url)] : snapshot.web;
  assert.ok(saved, "synthetic financial state missing");
  return { generation: saved.generation, state: JSON.parse(saved.state) };
}

function r8FinanceChange(before, after, url, change, didSave = true) {
  r8SameSteps(before, after);
  const previous = r8StoredFinance(before, url);
  const current = r8StoredFinance(after, url);
  assert.equal(current.generation, previous.generation + 1);
  const expected = globalThis.structuredClone(previous.state);
  change(expected, current.state);
  if (didSave) {
    assert.ok(current.state.backup.lastSuccessfulSaveAt);
    expected.backup.lastSuccessfulSaveAt =
      current.state.backup.lastSuccessfulSaveAt;
  }
  assert.deepEqual(current.state, expected);
  if (before.ledger) {
    assert.equal(after.ledger.region, before.ledger.region);
    assert.equal(after.ledger.entry, before.ledger.entry);
    assert.equal(after.ledger.revision, before.ledger.revision + 1);
    const others = ({ ledger }) =>
      Object.fromEntries(
        Object.entries(ledger.paths).filter(([key]) => key !== fileKey(url)),
      );
    assert.deepEqual(others(after), others(before));
  }
}

function r8NoChange(before, after) {
  r8SameSteps(before, after);
  assert.deepEqual(r8Financial(after), r8Financial(before));
}

function r8OneStep(before, after, target, value) {
  assert.deepEqual(r8Financial(after), r8Financial(before));
  assert.equal(after.schema, 1);
  const expected = { ...before.values };
  if (value === null) Reflect.deleteProperty(expected, target);
  else expected[target] = { version: 1, value };
  assert.deepEqual(after.values, expected);
}

async function r8TraceLength(page) {
  return page.evaluate(() => globalThis.r8Events?.length ?? null);
}

async function r8NativeResult(page, from, method, terminal, target) {
  const events = await page.evaluate((i) => globalThis.r8Events.slice(i), from);
  const deliveries = events.filter(({ type }) => type === "input");
  assert.equal(deliveries.length, 1);
  const { operation } = deliveries[0];
  const writes = events.filter(
    (e) =>
      e.operation === operation &&
      e.type === "transaction" &&
      e.mode === "readwrite",
  );
  assert.equal(writes.length, 1);
  const { id } = writes[0];
  const related = events.filter((e) => e.id === id);
  const issues = related.filter(({ type }) => type.startsWith("issue:"));
  assert.equal(issues.length, method ? 1 : 0);
  assert.equal(
    events.filter(({ type }) => type.startsWith("issue:")).length,
    issues.length,
  );
  if (method) {
    const [issue] = issues;
    assert.equal(issue.type, "issue:" + method);
    assert.deepEqual(issue.args.at(-1), JSON.parse(target));
    assert.ok(
      related.some(
        (e) =>
          e.type === "returned:" + method && e.requestId === issue.requestId,
      ),
    );
    assert.ok(
      related.some(
        (e) => e.type === "request:success" && e.requestId === issue.requestId,
      ),
    );
  }
  assert.deepEqual(
    related
      .filter((e) => ["complete", "abort"].includes(e.type))
      .map((e) => e.type),
    [terminal],
  );
  return {
    basis: "native",
    operation,
    transaction: id,
    terminal,
    issued: issues.length,
  };
}

async function r8NoStepWrite(page, from) {
  const events = await page.evaluate((i) => globalThis.r8Events.slice(i), from);
  assert.ok(!events.some(({ type }) => type.startsWith("issue:")));
  return { basis: "native", issued: 0 };
}

async function r8SetStep(evidence, page, field, operation, target, value) {
  await r8Operation(evidence, operation, page, [target], async () => {
    const at = await r8TraceLength(page);
    if (value !== null) await field.input.fill(String(value));
    await (value === null ? field.reset : field.save).click();
    const display = await r8Display(field.p, r8Saved);
    const write =
      at === null
        ? { basis: "UI and stored value", issued: "not observed" }
        : await r8NativeResult(
            page,
            at,
            value === null ? "delete" : "put",
            "complete",
            target,
          );
    return {
      display,
      write,
      result: "saved",
      verify: (before, after) => r8OneStep(before, after, target, value),
    };
  });
}

async function r8FormalPage(runtime, watch = false) {
  const page = await runtime.profile.newPage();
  await page.addInitScript(installStateReader);
  if (watch)
    await page.addInitScript(watchR8Native, { name: r8Db, store: r8Store });
  return page;
}

async function r8FileCase(root, name, run) {
  const directory = path.join(root, name);
  await mkdir(directory);
  const html = path.join(directory, name + ".html");
  const url = pathToFileURL(html).href;
  const profile = path.join(directory, "profile");
  const evidence = {
    ...(await r8Identity()),
    profile: r8Digest(profile),
    route: r8Route(url),
    operations: [],
  };
  let runtime;
  try {
    await copyFile(builtHtml, html);
    assert.equal(r8Digest(await readFile(html)), evidence.html);
    runtime = await r8Open(profile, evidence);
    evidence.external = [];
    runtime.profile.on("request", (request) => {
      const protocol = new globalThis.URL(request.url()).protocol;
      if (protocol === "http:" || protocol === "https:")
        evidence.external.push(request.resourceType());
    });
    await run(runtime, url, evidence);
    assert.deepEqual(evidence.external, []);
    await r8Close(runtime, evidence);
    evidence.result = "pass";
  } catch (error) {
    evidence.result = "not-passed";
    evidence.error = String(error);
    throw error;
  } finally {
    try {
      await runtime?.close();
    } finally {
      await writeFile(
        path.join(process.env.TASK056_R8_EVIDENCE, name + ".json"),
        JSON.stringify(evidence, null, 2),
      );
    }
  }
}

async function r8UiTrial(root) {
  await r8FileCase(root, "ui", async (runtime, url, evidence) => {
    const page = await r8FormalPage(runtime, true);
    const other = await r8FormalPage(runtime, true);
    await r8FileEntry(page, url, "payroll", "給与計算", evidence, "UI:A", true);
    const target = r8StepKey(r8Route(url), r8X);
    await r8SetStep(
      evidence,
      page,
      await r8Field(page, r8Spare),
      "keep-unrelated",
      r8StepKey(r8Route(url), r8Spare),
      81,
    );
    const field = await r8Field(page, r8X);
    await r8SetStep(evidence, page, field, "create-override", target, 41);
    await r8FileEntry(other, url, "payroll", "給与計算", evidence, "UI:A2");
    const otherField = await r8Field(other, r8X);
    assert.equal(await field.input.inputValue(), "41");
    assert.equal(await otherField.input.inputValue(), "41");
    await r8SetStep(evidence, other, otherField, "A2-reset", target, null);
    const plus = page.locator(
      '[data-numeric-key="payroll-base"] button[data-numeric-direction="1"]',
    );
    await r8Operation(evidence, "A1-stale-reset", page, [target], async () => {
      const at = await r8TraceLength(page);
      assert.match(await plus.getAttribute("aria-label"), /41 /u);
      await field.reset.click();
      const display = await r8Display(
        field.p,
        "解除する刻み設定はありません。",
      );
      const write = await r8NativeResult(page, at, null, "complete", target);
      assert.match(await plus.getAttribute("aria-label"), /1 /u);
      assert.equal(await field.input.inputValue(), "1");
      const amount = page.locator(
        '[data-numeric-key="payroll-base"] > .numeric-control-row .numeric-frame > input',
      );
      const previous = Number(await amount.inputValue());
      await plus.click();
      assert.equal(Number(await amount.inputValue()), previous + 1);
      return {
        display,
        write,
        result: "unchanged; cached override gone",
        verify: r8NoChange,
      };
    });

    await r8FileEntry(page, url, "settings", "設定", evidence, "UI:A/settings");
    const reminderTarget = r8StepKey(r8Route(url), "settings-backup-reminder");
    const checkFields = async () => {
      const step = await r8Field(page, "settings-backup-reminder");
      const interval = page.locator('input[name="backup-reminder-days"]');
      assert.equal(
        await step.input.evaluate((input) => input.form === null),
        true,
      );
      assert.equal(await interval.evaluate((input) => !!input.form), true);
      assert.equal(
        await step.input.evaluate(
          (input) =>
            !!input.labels.length &&
            input
              .getAttribute("aria-describedby")
              .split(" ")
              .every((id) => globalThis.document.getElementById(id)),
        ),
        true,
      );
      return { step, interval };
    };
    const formSave = page.getByRole("button", {
      name: "通知間隔を保存",
      exact: true,
    });
    const { step } = await checkFields();
    await r8Operation(
      evidence,
      "invalid-step-enter",
      page,
      [reminderTarget],
      async () => {
        const at = await r8TraceLength(page);
        await step.input.fill("0");
        await step.input.press("Enter");
        const display = await r8Display(
          step.p,
          "正の数を、項目の精度と範囲内で入力してください。",
        );
        assert.equal(
          await step.input.evaluate(
            (input) => input === globalThis.document.activeElement,
          ),
          true,
        );
        return {
          display,
          write: await r8NoStepWrite(page, at),
          result: "step rejected",
          verify: r8NoChange,
        };
      },
    );
    await r8Operation(
      evidence,
      "ime-lock",
      page,
      [reminderTarget],
      async () => {
        const at = await r8TraceLength(page);
        await step.input.dispatchEvent("compositionstart");
        await step.input.dispatchEvent("keydown", {
          key: "Enter",
          isComposing: true,
        });
        assert.equal(await step.save.getAttribute("aria-disabled"), "true");
        await step.save.dispatchEvent("click");
        await step.reset.dispatchEvent("click");
        await step.input.dispatchEvent("compositionend");
        const display = await step.save.getAttribute("aria-disabled");
        assert.equal(display, "false");
        return {
          display: "aria-disabled: true → " + display,
          write: await r8NoStepWrite(page, at),
          result: "IME controls locked",
          verify: r8NoChange,
        };
      },
    );
    for (const [i, invalid] of ["0", "", "1.5"].entries()) {
      const controls =
        i === 0
          ? {
              step,
              interval: page.locator('input[name="backup-reminder-days"]'),
            }
          : await checkFields();
      const days = 47 + i;
      await r8Operation(
        evidence,
        "save-reminder-draft-" + i,
        page,
        [reminderTarget],
        async () => {
          const at = await r8TraceLength(page);
          await controls.interval.fill(String(days));
          await controls.step.input.fill(invalid);
          if (invalid)
            assert.equal(
              await controls.step.input.evaluate((input) =>
                input.checkValidity(),
              ),
              false,
            );
          await formSave.click();
          const display = await r8Display(
            page,
            "バックアップ通知間隔を保存しました。",
          );
          return {
            display,
            write: await r8NoStepWrite(page, at),
            result: { reminderDays: days, stepDraft: invalid },
            verify: (before, after) =>
              r8FinanceChange(before, after, url, (state) => {
                state.backup.reminderIntervalDays = days;
              }),
          };
        },
      );
    }

    const { step: invalidParent } = await checkFields();
    await r8Operation(
      evidence,
      "parent-validation-still-applies",
      page,
      [reminderTarget],
      async () => {
        const at = await r8TraceLength(page);
        const interval = page.locator('input[name="backup-reminder-days"]');
        await interval.fill("0");
        await invalidParent.input.fill("2");
        await formSave.click();
        assert.equal(
          await interval.evaluate(
            (input) =>
              input.validity.rangeUnderflow &&
              input === globalThis.document.activeElement,
          ),
          true,
        );
        return {
          display: "親フォームの制約で通知間隔へフォーカス",
          write: await r8NoStepWrite(page, at),
          result: "parent rejected",
          verify: r8NoChange,
        };
      },
    );
  });
}

async function r8FailureTrial(root) {
  await r8FileCase(root, "failure-finance", async (runtime, url, evidence) => {
    const page = await r8FormalPage(runtime, true);
    await page.addInitScript((name) => {
      const put = globalThis.IDBObjectStore.prototype.put;
      globalThis.IDBObjectStore.prototype.put = function (...args) {
        const request = Reflect.apply(put, this, args);
        if (this.name === name && globalThis.r8Abort)
          request.addEventListener("success", () => this.transaction.abort());
        return request;
      };
    }, r8Store);
    await r8FileEntry(
      page,
      url,
      "payroll",
      "給与計算",
      evidence,
      "failure:A",
      true,
    );
    assert.equal((await r8Snapshot(page)).schema, null);
    await page.setViewportSize({ width: 320, height: 900 });
    const markup = await r8Field(page, r8X);
    const target = r8StepKey(r8Route(url), r8X);
    assert.equal(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth,
      ),
      320,
    );
    await r8SetStep(evidence, page, markup, "seed-step", target, 41);
    await r8SetStep(
      evidence,
      page,
      await r8Field(page, r8Spare),
      "seed-unrelated",
      r8StepKey(r8Route(url), r8Spare),
      82,
    );
    await page.evaluate(() => {
      globalThis.r8Abort = true;
    });
    await r8Operation(
      evidence,
      "step-request-success-then-abort",
      page,
      [target],
      async () => {
        const at = await r8TraceLength(page);
        await markup.input.fill("99");
        await markup.save.click();
        const display = await r8Display(markup.p, /保存できませんでした/u);
        assert.equal(await markup.input.inputValue(), "41");
        assert.equal(
          await markup.p.getByText(r8Saved, { exact: true }).count(),
          0,
        );
        const write = await r8NativeResult(page, at, "put", "abort", target);
        return { display, write, result: "aborted", verify: r8NoChange };
      },
    );
    await r8FileEntry(
      page,
      url,
      "settings",
      "設定",
      evidence,
      "failure:A/settings",
    );
    // A setting-view navigation can replace the document. The fault remains
    // armed in that document without modifying the finance stores.
    await page.evaluate(() => {
      globalThis.r8Abort = true;
    });
    await r8Operation(
      evidence,
      "financial-save-with-step-fault-armed",
      page,
      [target],
      async () => {
        const at = await r8TraceLength(page);
        await page
          .getByLabel("本人の表示名", { exact: true })
          .fill("刻み失敗後の合成データ");
        await page
          .getByRole("button", { name: "表示名を保存" })
          .first()
          .click();
        const display = await r8Display(page, "人物設定を保存しました。");
        return {
          display,
          write: await r8NoStepWrite(page, at),
          result: "finance saved",
          verify: (before, after) =>
            r8FinanceChange(before, after, url, (state) => {
              state.members.find((m) => m.role === "self").displayName =
                "刻み失敗後の合成データ";
            }),
        };
      },
    );

    let imported;
    await r8Operation(
      evidence,
      "financial-export-with-history-update",
      page,
      [target],
      async (before) => {
        const at = await r8TraceLength(page);
        const download = page.waitForEvent("download");
        await page
          .getByRole("button", { name: "JSONバックアップを保存" })
          .click();
        const bytes = await readFile(await (await download).path());
        const display = await r8Display(
          page,
          "JSONバックアップを保存しました。",
        );
        const hash = r8Digest(bytes);
        assert.equal(
          hash,
          r8Financial(before).file.paths[r8Digest(fileKey(url))].financeJSON,
        );
        assert.doesNotMatch(bytes.toString("utf8"), /ui-step|payroll-base/u);
        imported = JSON.parse(bytes.toString("utf8"));
        return {
          display,
          write: await r8NoStepWrite(page, at),
          result: { downloadSHA256: hash },
          verify: (prior, after) =>
            r8FinanceChange(prior, after, url, (state, actual) => {
              assert.ok(actual.backup.lastExportedAt);
              state.backup.lastExportedAt = actual.backup.lastExportedAt;
              state.backup.reminderDismissedUntil = null;
            }),
        };
      },
    );
    imported.members.find((m) => m.role === "self").displayName =
      "復元した合成人物";
    const upload = page.locator('input[name="backup-import"]');
    const valid = {
      name: "synthetic.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(imported)),
    };
    for (const action of ["reject", "cancel", "restore"]) {
      await r8Operation(
        evidence,
        "financial-import-" + action,
        page,
        [target],
        async () => {
          const at = await r8TraceLength(page);
          let display;
          if (action === "reject") {
            await upload.setInputFiles({
              ...valid,
              buffer: Buffer.from("{broken"),
            });
            const alert = page.getByRole("alert");
            await alert.waitFor();
            display = await alert.textContent();
            assert.ok(display);
          } else {
            await upload.setInputFiles(valid);
            await r8Display(page, /^復元候補を検証しました/u);
            await page
              .getByRole("button", {
                name: action === "cancel" ? "復元をキャンセル" : "確認して復元",
              })
              .click();
            display = await r8Display(
              page,
              action === "cancel"
                ? "復元をキャンセルしました。"
                : "バックアップを復元しました。",
            );
          }
          return {
            display,
            write: await r8NoStepWrite(page, at),
            result: action,
            verify:
              action !== "restore"
                ? r8NoChange
                : (before, after) =>
                    r8FinanceChange(
                      before,
                      after,
                      url,
                      (expected) => {
                        for (const key of Object.keys(expected))
                          Reflect.deleteProperty(expected, key);
                        Object.assign(expected, imported);
                      },
                      false,
                    ),
          };
        },
      );
    }
  });
}

async function r8WebTrial(root) {
  const html = await readFile(builtHtml);
  const evidence = { ...(await r8Identity()), operations: [], external: [] };
  assert.equal(r8Digest(html), evidence.html);
  const server = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(html);
  });
  server.listen({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const host = "http://127.0.0.1:" + server.address().port;
  const profile = path.join(root, "step-web");
  evidence.profile = r8Digest(profile);
  const [a, b] = ["/route-a", "/route-b"].map((segment) =>
    r8Route(host + segment),
  );
  const [ta, tb] = [a, b].map((route) => r8StepKey(route, r8X));
  const allTargets = [ta, tb];
  let runtime;
  const open = async () => {
    runtime = await r8Open(profile, evidence);
    await runtime.profile.setOffline(false);
    await runtime.profile.route("**/*", (request) => {
      if (
        !request
          .request()
          .url()
          .startsWith(host + "/")
      ) {
        evidence.external.push(request.request().resourceType());
        return request.abort();
      }
      return request.continue();
    });
    return r8FormalPage(runtime, true);
  };
  const entry = (page, pathname, route = "payroll") =>
    expectRoute(
      page,
      host + pathname,
      route,
      route === "payroll" ? "給与計算" : "設定",
      { create: false },
    );
  const observe = (page, operation, pathname, value) =>
    r8Operation(evidence, operation, page, allTargets, async () => {
      await entry(page, pathname);
      const panel = page.locator('[data-step-item="' + r8X + '"]');
      if ((await panel.getAttribute("open")) !== null)
        await panel.locator(":scope > summary").click();
      const { input, p } = await r8Field(page, r8X);
      assert.equal(await input.inputValue(), String(value));
      return {
        display: await p.locator("[aria-live]").textContent(),
        write: { basis: "read-only UI and snapshots", issued: "not inferred" },
        result: { value },
        verify: r8NoChange,
      };
    });
  try {
    const page = await open();
    await entry(page, "/route-a");
    const field = await r8Field(page, r8X);
    assert.ok(
      (await r8Snapshot(page)).web,
      "synthetic web financial state missing",
    );
    await r8SetStep(evidence, page, field, "web-A-save", ta, 420);
    await observe(page, "web-A-query", "/route-a?q=1", 420);
    for (const [route, display] of [
      ["settings", "設定"],
      ["payroll", "給与計算"],
    ]) {
      await r8Operation(
        evidence,
        "web-A-fragment-" + route,
        page,
        allTargets,
        async () => {
          await entry(page, "/route-a?q=1", route);
          return {
            display,
            write: {
              basis: "navigation and read-only step comparison",
              issued: "not inferred",
            },
            result: route,
            verify: (before, after) =>
              r8FinanceChange(before, after, host, (state) => {
                state.activeRoute = route;
              }),
          };
        },
      );
    }
    await observe(page, "web-B-separate-path", "/route-b", 1);
    // The previous operation left this panel open.
    const bPanel = page.locator('[data-step-item="' + r8X + '"]');
    await bPanel.locator(":scope > summary").click();
    await r8SetStep(
      evidence,
      page,
      await r8Field(page, r8X),
      "web-B-save",
      tb,
      270,
    );
    await observe(page, "web-A-retained", "/route-a?q=2", 420);
    await r8Close(runtime, evidence);
    runtime = undefined;
    const reopened = await open();
    await entry(reopened, "/route-a");
    const after = await r8Snapshot(reopened);
    evidence.restarted = r8Record(after, allTargets);
    assert.equal(after.values[ta]?.value, 420);
    assert.equal(after.values[tb]?.value, 270);
    assert.deepEqual(evidence.restarted, evidence.operations.at(-1).after);
    await r8Close(runtime, evidence);
    assert.deepEqual(evidence.external, []);
    evidence.result = "pass";
  } catch (error) {
    evidence.result = "not-passed";
    evidence.error = String(error);
    throw error;
  } finally {
    try {
      await runtime?.close();
      await new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    } finally {
      await writeFile(
        path.join(process.env.TASK056_R8_EVIDENCE, "web.json"),
        JSON.stringify(evidence, null, 2),
      );
    }
  }
}

async function r8EntryGuard(root) {
  const directory = path.join(root, "entry-guard");
  await mkdir(directory);
  const dormant = path.join(directory, "synthetic.html");
  await writeFile(dormant, "<!doctype html><title>隔離検証用</title>");
  const entry = path.join(directory, "entry.html");
  await copyFile(builtHtml, entry);
  assert.equal(r8Digest(await readFile(entry)), (await r8Identity()).html);
  const target = pathToFileURL(entry).href;
  const route = createHash("sha256").update(target).digest("hex");
  const observations = [];
  for (const setup of ["none", "schema-only", "values"]) {
    const profile = path.join(directory, setup);
    const proof = {
      setup,
      profile: r8Digest(profile),
      ...(await r8Identity()),
    };
    observations.push(proof);
    let edge;
    try {
      edge = await r8Open(profile, proof);
      const page = await edge.profile.newPage();
      await page.addInitScript(installStateReader);
      await page.goto(pathToFileURL(dormant).href);
      if (setup !== "none") {
        await page.evaluate(
          ({ setup, name, store, route }) =>
            new Promise((res, rej) => {
              const open = globalThis.indexedDB.open(name, 1);
              open.onupgradeneeded = () => open.result.createObjectStore(store);
              open.onerror = () => rej(open.error);
              open.onsuccess = () => {
                const db = open.result;
                if (setup === "schema-only") {
                  db.close();
                  res();
                  return;
                }
                const tx = db.transaction(store, "readwrite");
                tx.objectStore(store).put({ version: 1, value: 123 }, [
                  route,
                  "item:payroll-base",
                ]);
                tx.oncomplete = () => {
                  db.close();
                  res();
                };
                tx.onabort = () => {
                  db.close();
                  rej(tx.error);
                };
              };
            }),
          { setup, name: r8Db, store: r8Store, route },
        );
      }
      const before = await r8Snapshot(page);
      const targets = [r8StepKey(route, r8X)];
      proof.operation = "file-entry-" + setup;
      proof.before = r8Record(before, targets);
      assert.equal(before.ledger, null);
      assert.equal(before.schema, setup === "none" ? null : 1);
      const names = await page.evaluate(() => globalThis.indexedDB.databases());
      await page.goto(target);
      await page.getByLabel("運航側の切替記録").waitFor();
      const financeHeading = await page.getByRole("alert").textContent();
      const options = {
        verifySources: await page
          .getByRole("button", { name: "この領域の切替前保存を照合" })
          .isVisible(),
        archive: await page
          .getByLabel("完全復旧用アーカイブ（復旧の場合のみ）")
          .isVisible(),
        commit: await page
          .getByRole("button", { name: "確認して切り替える" })
          .isEnabled(),
        financeHeading,
      };
      assert.equal(options.verifySources, true);
      assert.equal(options.archive, true);
      assert.equal(options.commit, false);
      assert.equal(await page.locator("[data-step-item]").count(), 0);
      proof.display = options;
      proof.names = names;
      if (setup === "none") {
        await authorizePortable(page, "create", undefined, false, (record) => {
          proof.cutover = {
            mode: record.mode,
            id: r8Digest(JSON.stringify(record)),
            region: r8Digest(record.region),
          };
        });
      }
      const after = await r8Snapshot(page);
      proof.after = r8Record(after, targets);
      r8SameSteps(before, after);
      assert.equal(after.old, before.old);
      if (setup !== "none") {
        assert.notEqual(names.length, 0);
        // Existing IndexedDB is not an empty region. No cutover authorization is issued.
        assert.equal(after.ledger, null);
      } else {
        assert.ok(after.ledger);
        assert.equal(proof.after.finance.file.region, proof.cutover.region);
      }
      proof.write = {
        basis: "negative fixture and read-only comparison",
        issued: "not inferred",
      };
      await r8Close(edge, proof);
      proof.result =
        setup === "none"
          ? "authorized create (synthetic A)"
          : "cutover not authorized";
    } catch (error) {
      proof.result = "not-passed";
      proof.error = String(error);
      throw error;
    } finally {
      try {
        await edge?.close();
      } finally {
        await writeFile(
          path.join(process.env.TASK056_R8_EVIDENCE, "entry-guard.json"),
          JSON.stringify(observations, null, 2),
        );
      }
    }
  }
  assert.deepEqual(observations[1].display, observations[0].display);
  assert.deepEqual(observations[2].display, observations[0].display);
}

async function runR8Formal() {
  assert.ok(process.env.TASK056_R8_EVIDENCE);
  assert.match(process.env.TASK056_R8_SHA ?? "", /^[\da-f]{40}$/u);
  assert.match(process.env.TASK056_R8_HTML_SHA256 ?? "", /^[\da-f]{64}$/u);
  await r8Identity();
  const root = await mkdtemp(
    path.join(tmpdir(), "Personal Finance Planner R8 "),
  );
  portableRoot = root;
  let completed = false;
  try {
    const cases = [
      ["concurrent-a", "held", "A", 3],
      ["concurrent-b", "held", "B", 3],
      ["control-a", "control", "A", 1],
      ["control-b", "control", "B", 1],
      ["causal-save-a", "causal", "A", 3],
      ["causal-save-b", "causal", "B", 3],
      ["causal-reset-a", "causal", "A", 3],
      ["causal-reset-b", "causal", "B", 3],
      ["simultaneous", "simultaneous", "A", 3],
    ];
    const selected = process.env.TASK056_R8_CASE;
    assert.ok(
      !selected ||
        [
          "ui",
          "failure-finance",
          "web",
          "entry-guard",
          ...cases.map(([name]) => name),
        ].includes(selected),
      "unknown TASK-056 R8 case",
    );
    if (!selected || selected === "ui") await r8UiTrial(root);
    if (!selected || selected === "failure-finance") await r8FailureTrial(root);
    if (!selected || selected === "web") await r8WebTrial(root);
    if (!selected || selected === "entry-guard") await r8EntryGuard(root);
    for (const [test, mode, order, count] of cases) {
      if (selected && selected !== test) continue;
      for (let i = 1; i <= count; i++) {
        await r8Trial(root, test, mode, order, i);
        console.log("TASK-056 R8 " + test + " " + i + "/" + count + " PASS");
      }
    }
    completed = true;
  } finally {
    if (completed && path.dirname(root) === path.resolve(tmpdir()))
      await rm(root, { recursive: true, force: true, maxRetries: 4 });
  }
}

async function testPayrollOvertimeSettings(root, channel, observe) {
  const dir = path.join(root, "task-062");
  await mkdir(dir);
  const files = [path.join(dir, "A.html"), path.join(dir, "B.html")];
  const urls = files.map((file) => pathToFileURL(file).href);
  await Promise.all(
    files.map((file, i) => copyPortableHtml(file, "TASK-062 route " + i)),
  );
  const profile = path.join(dir, "profile");
  const proof = {};
  const open = () =>
    channel === "msedge"
      ? r8Open(profile, proof)
      : launchSystemChromium(profile, channel);
  const close = (runtime) =>
    channel === "msedge" ? r8Close(runtime, proof) : runtime?.close();
  let runtime;
  const entry = async (i, create = false) => {
    const page = await runtime.profile.newPage();
    await observe(page, urls[i]);
    await r8FileEntry(
      page,
      urls[i],
      "payroll",
      "給与計算",
      proof,
      "route-" + i,
      create,
    );
    return page;
  };
  const key = "payroll-overtime";
  const defaultLabel = "刻み幅：約0.0167 時間（1分）";
  const inheritedLabel = "刻み幅：約0.5167 時間（31分）";
  const halfHourLabel = "刻み幅：0.5 時間";
  const hint = (page) => page.locator("#payroll-overtime-effective-step");
  const expectHint = async (page, expected) => {
    await page
      .locator("#payroll-overtime-effective-step")
      .filter({ hasText: expected })
      .waitFor();
    assert.equal(await hint(page).textContent(), expected);
    assert.equal(await hint(page).isVisible(), true);
  };
  const target = r8StepKey(r8Route(urls[0]), key);
  const step = (page, direction) =>
    page.locator(
      `[data-numeric-key="${key}"] [data-numeric-direction="${direction}"]`,
    );
  const verifyMinutes = async (page, minutes) => {
    assert.equal(
      await page.locator("#payroll-overtime").inputValue(),
      String(minutes / 60),
    );
  };
  try {
    runtime = await open();
    let page = await entry(0, true);
    await expectHint(page, defaultLabel);
    const overtime = page.getByLabel("残業（月平均）", { exact: true });
    assert.match(
      await overtime.getAttribute("aria-describedby"),
      /\bpayroll-overtime-effective-step\b/u,
    );
    await page.getByLabel("基本給（月）", { exact: true }).fill("320000");
    await overtime.fill("0.5");
    await overtime.press("Tab");
    await step(page, 1).click();
    await verifyMinutes(page, 31);
    await page.getByRole("button", { name: "給与計画を保存" }).click();
    await page.getByRole("button", { name: "給与計画を更新" }).waitFor();
    // Register both disposable launch routes before taking the no-write
    // baseline. The first launch of B legitimately creates its ledger entry.
    await (await entry(1)).close();
    const finance = r8Financial(await r8Snapshot(page));

    let editor = await r8Field(page, key);
    assert.equal(
      await editor.p
        .getByLabel("残業（月平均）の刻み幅（時間）", { exact: true })
        .count(),
      1,
    );
    const saved = async (panel) => {
      await panel
        .getByRole("status")
        .getByText("刻み幅を保存しました。", { exact: true })
        .waitFor();
    };
    // An untouched approximation explicitly saved creates the exact item override.
    await editor.input.press("Enter");
    await saved(editor.p);
    assert.deepEqual((await r8Snapshot(page)).values[target], {
      version: 1,
      value: 1,
    });
    for (const value of ["", "0", "-1", "0.51", "150119987579017"]) {
      await editor.input.fill(value);
      await editor.save.click();
      await assertContains(
        editor.p,
        "正の数を、項目の精度と範囲内で入力してください。",
      );
      await expectHint(page, defaultLabel);
      assert.deepEqual((await r8Snapshot(page)).values[target], {
        version: 1,
        value: 1,
      });
    }
    for (const [value, label] of [
      ["0.25", "刻み幅：0.25 時間"],
      ["1", "刻み幅：1 時間"],
      ["0.5", halfHourLabel],
    ]) {
      await editor.input.fill(value);
      await editor.save.click();
      await saved(editor.p);
      await expectHint(page, label);
    }
    assert.deepEqual((await r8Snapshot(page)).values[target], {
      version: 1,
      value: 30,
    });
    await editor.p.locator("summary").click();
    await expectHint(page, halfHourLabel);
    await step(page, 1).click();
    await verifyMinutes(page, 61);
    await step(page, -1).press("Enter");
    await verifyMinutes(page, 31);
    await r8FileEntry(page, urls[0], "payroll", "給与計算", proof, "A:reload");
    await expectHint(page, halfHourLabel);
    await verifyMinutes(page, 31);
    await close(runtime);
    runtime = undefined;
    runtime = await open();

    page = await entry(0);
    await expectHint(page, halfHourLabel);
    await verifyMinutes(page, 31);
    await step(page, 1).click();
    await verifyMinutes(page, 61);
    await step(page, -1).click();
    await verifyMinutes(page, 31);
    const separate = await entry(1);
    await expectHint(separate, defaultLabel);
    await separate.close();
    assert.deepEqual(r8Financial(await r8Snapshot(page)), finance);

    // Route navigation itself persists activeRoute. Measure each sequence of
    // settings and step operations without including these navigation writes.
    await expectRoute(page, urls[0], "settings", "設定", { create: false });
    const settingsFinance = r8Financial(await r8Snapshot(page));
    await page.locator(".settings-step-group > summary").click();
    const common = page.locator('[data-step-unit="時間／月"]');
    await common.locator("summary").click();
    const commonSave = common.getByRole("button", {
      name: "刻み幅を確定",
      exact: true,
    });
    await commonSave.and(common.locator('[aria-disabled="false"]')).waitFor();
    await common.locator("input").fill("0.5");
    await common.locator('[data-step-direction="1"]').press("Enter");
    await commonSave.click();
    await saved(common);
    const commonTarget = JSON.stringify([r8Route(urls[0]), "unit:時間／月"]);
    assert.deepEqual((await r8Snapshot(page)).values[commonTarget], {
      version: 1,
      value: 31,
    });
    assert.deepEqual(r8Financial(await r8Snapshot(page)), settingsFinance);
    await r8FileEntry(page, urls[0], "payroll", "給与計算", proof, "A:common");
    const inheritedFinance = r8Financial(await r8Snapshot(page));
    await expectHint(page, halfHourLabel);
    editor = await r8Field(page, key);
    await editor.reset.click();
    await saved(editor.p);
    await expectHint(page, inheritedLabel);
    assert.equal((await r8Snapshot(page)).values[target], undefined);
    await editor.save.click();
    await saved(editor.p);
    assert.deepEqual((await r8Snapshot(page)).values[target], {
      version: 1,
      value: 31,
    });
    await editor.p.locator("summary").click();
    await step(page, 1).click();
    await verifyMinutes(page, 62);
    await step(page, -1).click();
    await verifyMinutes(page, 31);
    assert.deepEqual(r8Financial(await r8Snapshot(page)), inheritedFinance);
  } finally {
    try {
      await close(runtime);
    } finally {
      console.log(
        "TASK-062 overtime settings evidence: " +
          JSON.stringify({ channel, ...proof }),
      );
    }
  }
  console.log("TASK-062 overtime settings passed");
}

async function testBudgetShares(page, url) {
  const saved = () => readRaw(page, currentStateKey(url));
  const budget = async () => JSON.parse(JSON.parse(await saved()).state).budget;
  const card = (name) =>
    page.locator("article.entity-card").filter({
      has: page.getByRole("heading", { name, exact: true }),
    });
  const openEditor = async (name) => {
    const details = card(name).locator(":scope > details");
    await details.locator(":scope > summary").click();
    return details.locator(":scope > form");
  };
  const modes = (form) => form.locator('select[name$="-share-mode"]');
  const share = (form) =>
    form.locator(".numeric-control[data-numeric-key$='-share']");
  const shareInput = (form) => share(form).locator("input");
  const assertDraft = async (form, value, reason) => {
    const input = shareInput(form);
    const before = await saved();
    await input.fill(value);
    await form.locator('button[type="submit"]').click();
    assert.match(
      await input.evaluate((field) => field.validationMessage),
      reason,
    );
    assert.equal(await input.inputValue(), value);
    assert.equal(
      await saved(),
      before,
      "invalid share changed the saved generation or state",
    );
  };
  const save = async (form, value) => {
    await shareInput(form).fill(value);
    await form.locator('button[type="submit"]').click();
    await waitForWrites(page);
  };
  const reload = async () => {
    await page.reload();
    await page.getByRole("heading", { level: 2, name: "家計簿" }).waitFor();
  };
  const check = async (form, basisPoints, expected, reopen) => {
    assert.equal(await basisPoints(), expected);
    assert.equal(await shareInput(form).inputValue(), String(expected / 100));
    await reload();
    const reloaded = reopen ? await reopen() : form;
    assert.equal(await basisPoints(), expected);
    assert.equal(
      await shareInput(reloaded).inputValue(),
      String(expected / 100),
    );
  };
  await page.goto(url + "#/budget");
  await authorizePortable(page, "create");
  await page.getByRole("heading", { level: 2, name: "家計簿" }).waitFor();
  const household = page
    .getByRole("button", { name: "世帯設定を保存" })
    .locator("..");
  const globalShare = async () => (await budget()).burdenRatioBps;
  await page.getByLabel("同棲モード").check();
  for (const [value, expected] of [
    ["1.0049", 100],
    ["1.0051", 101],
    ["0", 0],
    ["100", 10000],
    ["1.005", 101],
  ]) {
    await save(household, value);
    await check(household, globalShare, expected);
    console.log(
      `PASS TASK-088 世帯既定 ${value} → ${expected}bp（保存・再読込）`,
    );
  }
  for (const value of [
    "1.00500",
    "1e0",
    "",
    "-0.0001",
    "100.0001",
    "101",
    "1.",
  ]) {
    await assertDraft(
      household,
      value,
      /本人の既定負担割合.*(?:小数4桁以内|入力してください)/u,
    );
    console.log(
      `PASS TASK-088 世帯既定 ${JSON.stringify(value)} を拒否、保存世代と値を保持`,
    );
  }
  await shareInput(household).fill("1.01");
  await shareInput(household).press("Tab");
  await share(household).locator('[data-numeric-direction="1"]').click();
  assert.equal(await shareInput(household).inputValue(), "1.11");
  await share(household).locator('[data-numeric-direction="-1"]').click();
  assert.equal(await shareInput(household).inputValue(), "1.01");
  assert.equal(await globalShare(), 101);
  console.log("PASS TASK-088 保存済み101bpの表示と±0.1ポイントの増減");

  const categoryForm = page
    .getByRole("button", { name: "カテゴリを追加" })
    .locator("..");
  const categoryShare = async () =>
    (await budget()).categories.find((entry) => entry.name === "割合試験")
      .selfShareBasisPoints;
  const categoryEditor = () => openEditor("割合試験");
  await categoryForm.getByLabel("カテゴリ名").fill("割合試験");
  await modes(categoryForm).selectOption("custom");
  await assertDraft(categoryForm, "", /カテゴリ本人割合.*入力してください/u);
  await save(categoryForm, "3.005");
  await check(await categoryEditor(), categoryShare, 301, categoryEditor);
  console.log("PASS TASK-088 カテゴリ追加（拒否・保存・再読込）");
  const categoryEdit = card("割合試験").locator("form");
  await assertDraft(categoryEdit, "1e0", /カテゴリ本人割合.*小数4桁以内/u);
  await save(categoryEdit, "4.005");
  await check(await categoryEditor(), categoryShare, 401, categoryEditor);
  console.log("PASS TASK-088 カテゴリ編集（拒否・保存・再読込）");

  const expenseForm = page
    .getByRole("button", { name: "費目を追加" })
    .locator("..");
  const expense = async () =>
    (await budget()).items.find((entry) => entry.purpose === "合成費目");
  const expenseShare = async () => (await expense()).selfShareBasisPoints;
  const expenseEditor = () => openEditor("合成費目");
  await expenseForm
    .getByLabel("費目カテゴリ")
    .selectOption({ label: "割合試験" });
  await expenseForm.getByLabel("用途").fill("合成費目");
  await expenseForm.getByLabel("1回あたり出費", { exact: true }).fill("10000");
  await modes(expenseForm).selectOption("custom");
  await assertDraft(expenseForm, "0.00000", /費目本人割合.*小数4桁以内/u);
  await save(expenseForm, "5.005");
  await check(await expenseEditor(), expenseShare, 501, expenseEditor);
  console.log("PASS TASK-088 費目追加（拒否・保存・再読込）");
  const expenseEdit = card("合成費目").locator("form");
  await assertDraft(expenseEdit, "100.0001", /費目本人割合.*小数4桁以内/u);
  await save(expenseEdit, "6.005");
  await check(await expenseEditor(), expenseShare, 601, expenseEditor);
  console.log("PASS TASK-088 費目編集（拒否・保存・再読込）");

  const self = page.getByTestId("self-summary");
  await assertContains(self, "負担額 601円");
  await assertDraft(expenseEdit, "-1", /費目本人割合.*小数4桁以内/u);
  await modes(expenseEdit).selectOption("inherit");
  await expenseEdit.locator('button[type="submit"]').click();
  assert.equal(await expenseShare(), undefined);
  await assertContains(self, "負担額 401円");
  await categoryEditor();
  await assertDraft(categoryEdit, "1e0", /カテゴリ本人割合.*小数4桁以内/u);
  await modes(categoryEdit).selectOption("inherit");
  await categoryEdit.locator('button[type="submit"]').click();
  assert.equal(await categoryShare(), undefined);
  await reload();
  await assertContains(self, "負担額 101円");
  console.log(
    "PASS TASK-088 無効な下書きを残したまま費目→カテゴリ→世帯を継承、再読込後も同じ円配分",
  );

  await expenseEditor();
  await modes(expenseEdit).selectOption("custom");
  await assertDraft(expenseEdit, "", /費目本人割合.*入力してください/u);
  await expenseEdit.getByLabel("費目範囲").selectOption("self");
  await expenseEdit.locator('button[type="submit"]').click();
  assert.equal((await expense()).scope, "self");
  assert.equal(await expenseShare(), undefined);
  await assertContains(self, "負担額 10,000円");
  console.log(
    "PASS TASK-088 共同から個人費へ切替、無効な割合を保存せず全額本人負担",
  );
}

async function testBudgetWithoutActiveCategories(page, url) {
  const savedBudget = async () => {
    const raw = await readRaw(page, currentStateKey(url));
    return JSON.parse(JSON.parse(raw).state).budget;
  };
  const button = (name) => page.getByRole("button", { name, exact: true });
  const addCategory = async (name) => {
    await page.getByLabel("カテゴリ名", { exact: true }).fill(name);
    await button("カテゴリを追加").click();
    await waitForWrites(page);
  };
  const purpose = "合成費目";
  const category = "合成カテゴリ";
  const other = "予備カテゴリ";
  const item = page.locator(".expense-list article").filter({
    has: page.getByRole("heading", { name: purpose, exact: true }),
  });
  const itemEditor = item.locator(":scope > details");
  const addExpense = button("費目を追加");
  const duplicate = button(`${purpose}を複製`);
  const expectBlockedForms = async () => {
    assert.equal(await addExpense.count(), 0);
    assert.equal(await itemEditor.count(), 0);
    await page
      .getByText(
        "費目を追加・編集するには、カテゴリを追加するか、既存のカテゴリを有効化してください。",
        {
          exact: true,
        },
      )
      .waitFor();
  };

  await expectRoute(page, url, "budget", "家計簿");
  await page
    .getByText("最初にカテゴリを追加してください。", { exact: true })
    .waitFor();
  await page.getByText("費目はまだありません。", { exact: true }).waitFor();
  assert.equal(await addExpense.count(), 0);
  await addCategory(category);
  await addExpense.waitFor();
  console.log("PASS TASK-090 空の初期状態からカテゴリを追加できる");

  const addForm = addExpense.locator("..");
  await addForm.getByLabel("用途", { exact: true }).fill(purpose);
  await addForm.getByLabel("1回あたり出費", { exact: true }).fill("4321");
  await addForm.getByLabel("メモ", { exact: true }).fill("保存する合成メモ");
  await addExpense.click();
  await item.waitFor();
  await itemEditor.waitFor();
  const before = await savedBudget();
  assert.equal(before.categories.length, 1);
  assert.equal(before.categories[0].active, true);
  assert.equal(before.items.length, 1);
  assert.equal(before.items[0].categoryId, before.categories[0].id);
  assert.equal(before.items[0].amountYen, 4321);
  assert.equal(before.items[0].memo, "保存する合成メモ");

  await button(`${category}を無効化`).click();
  await button(`${category}を有効化`).waitFor();
  await assertContains(item, `カテゴリ：${category}`);
  await expectBlockedForms();
  assert.equal(await duplicate.isDisabled(), true);
  const inactive = {
    ...before,
    categories: [{ ...before.categories[0], active: false }],
  };
  assert.deepEqual(await savedBudget(), inactive);
  console.log(
    "PASS TASK-090 最後のカテゴリを無効化しても一覧・所属・保存値を保持し、追加・複製・編集を抑止",
  );

  await page.getByRole("link", { name: "総合サマリ", exact: true }).click();
  await page
    .getByRole("heading", { name: "総合サマリ", exact: true, level: 2 })
    .waitFor();
  await page.getByRole("link", { name: "家計簿", exact: true }).click();
  await item.waitFor();
  await expectBlockedForms();
  await page.reload();
  await item.waitFor();
  await expectBlockedForms();
  await assertContains(item, `カテゴリ：${category}`);
  assert.deepEqual(await savedBudget(), inactive);
  console.log(
    "PASS TASK-090 別画面から戻り再読込しても一覧・所属・保存値を保持",
  );

  await button(`${category}を有効化`).click();
  await addExpense.waitFor();
  await itemEditor.locator(":scope > summary").click();
  await itemEditor.getByLabel("メモ", { exact: true }).fill("編集後の合成メモ");
  await itemEditor.getByRole("button", { name: "費目編集を保存" }).click();
  const edited = await savedBudget();
  assert.deepEqual(edited, {
    ...before,
    items: [{ ...before.items[0], memo: "編集後の合成メモ" }],
  });
  console.log("PASS TASK-090 再有効化すると既存の費目を編集・保存できる");

  await addCategory(other);
  await button(`${category}を無効化`).click();
  await assertContains(item, `カテゴリ：${category}`);
  await addExpense.waitFor();
  await itemEditor.locator(":scope > summary").click();
  const select = itemEditor.locator('select[name="expense-category"]');
  await select.selectOption({ label: other });
  await itemEditor.getByRole("button", { name: "費目編集を保存" }).click();
  const moved = await savedBudget();
  assert.equal(moved.categories.filter((entry) => entry.active).length, 1);
  const destination = moved.categories.find((entry) => entry.name === other);
  assert.equal(destination.active, true);
  assert.deepEqual(moved.items, [
    { ...edited.items[0], categoryId: destination.id },
  ]);
  console.log(
    "PASS TASK-090 別の有効カテゴリが残ると費目を既存操作で移動できる",
  );
}

async function runBudgetPortable(task, test) {
  const root = await mkdtemp(
    path.join(tmpdir(), `Personal Finance Planner ${task} `),
  );
  portableRoot = root;
  let runtime;
  try {
    const html = path.join(root, "index.html");
    await copyPortableHtml(html, `${task} isolated entry`);
    runtime = await launchSystemChromium(path.join(root, "profile"));
    const page = await runtime.profile.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(installStateReader);
    await test(page, pathToFileURL(html).href);
    assert.deepEqual(errors, []);
    await verifyPinnedFile(html, `${task} isolated entry after test`);
    await verifyPinnedFile(builtHtml, `${task} source launcher after test`);
  } finally {
    await runtime?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4 });
  }
}

if (process.argv.includes("--task-088")) {
  await runBudgetPortable("TASK-088", testBudgetShares);
  process.exit(0);
}

if (process.argv.includes("--task-090")) {
  await runBudgetPortable("TASK-090", testBudgetWithoutActiveCategories);
  process.exit(0);
}

if (process.argv.includes("--task-056-r8")) {
  await runR8Formal();
  process.exit(0);
}

const temporaryDirectory = await mkdtemp(
  path.join(tmpdir(), "Personal Finance Planner ポータブル "),
);
portableRoot = temporaryDirectory;
let browser;
let closeBrowser;
try {
  console.log(
    "TASK-059 profile environment " +
      JSON.stringify({
        sha:
          process.env.GITHUB_SHA ?? process.env.TASK059_SHA ?? "not-recorded",
        node: process.version,
        windows: release(),
        playwright: JSON.parse(
          await readFile(
            path.join(projectRoot, "node_modules/playwright-core/package.json"),
            "utf8",
          ),
        ).version,
        workspace: "checkout",
      }),
  );
  await verifyPinnedFile(builtHtml, "root");
  await verifyPinnedFile(distHtml, "dist");
  assert.deepEqual(await readFile(builtHtml), await readFile(distHtml));
  const html = await readFile(builtHtml, "utf8");
  assertStandaloneMarkup(html);

  const standaloneHtml = path.join(temporaryDirectory, "index.html");
  await copyPortableHtml(standaloneHtml, "standalone entry");
  assert.deepEqual(await readdir(temporaryDirectory), ["index.html"]);
  await writeFile(
    path.join(temporaryDirectory, "fixture.html"),
    "<!doctype html><title>synthetic fixture</title>",
  );
  if (pinnedHtml !== undefined) {
    console.log(
      "TASK-061 product inputs before browser: root, dist, and standalone entry SHA-256=" +
        pinnedHtml,
    );
  }
  const standaloneUrl = pathToFileURL(standaloneHtml).href;
  storageKey = currentStateKey(standaloneUrl);

  const launched = await launchSystemChromium(
    path.join(temporaryDirectory, "browser-profile"),
  );
  closeBrowser = launched.close;
  browser = launched.browser;
  await runProfileControls(temporaryDirectory, (directory) =>
    launchSystemChromium(directory, launched.channel),
  );
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  // Hosted Windows runners can spend more than Playwright's 30-second default
  // warming the system browser before the first file:// navigation completes.
  page.setDefaultNavigationTimeout(90_000);
  const consoleErrors = [];
  const pageErrors = [];
  const unexpectedRequests = [];
  const observeRuntimePage = async (runtimePage, url = standaloneUrl) => {
    await runtimePage.addInitScript(installStateReader);
    runtimePage.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    runtimePage.on("pageerror", (error) => pageErrors.push(error.message));
    runtimePage.on("request", (request) => {
      const requestUrl = request.url().split("#", 1)[0];
      if (
        request.isNavigationRequest() &&
        request.resourceType() === "document" &&
        (requestUrl === url ||
          requestUrl === new globalThis.URL("fixture.html", url).href)
      ) {
        return;
      }
      unexpectedRequests.push(`${request.resourceType()} ${request.url()}`);
    });
  };
  await testPayrollOvertimeSettings(
    temporaryDirectory,
    launched.channel,
    observeRuntimePage,
  );
  await observeRuntimePage(page);
  const expandedKeys = new Set();

  await page.addInitScript(() => {
    const NativeDate = Date;
    const fixedNow = "2026-08-13T03:00:00.000Z";
    class FixedDate extends NativeDate {
      constructor(...args) {
        super(...(args.length === 0 ? [fixedNow] : args));
      }
      static now() {
        return new NativeDate(fixedNow).getTime();
      }
    }
    globalThis.Date = FixedDate;
  });

  await verifyPinnedFile(standaloneHtml, "standalone entry before navigation");
  await page.goto(standaloneUrl, { waitUntil: "load" });
  await authorizePortable(page, "create");
  await page
    .getByRole("heading", { level: 1, name: "暮らしと資産プランナー" })
    .waitFor();
  assert.equal(await page.title(), "暮らしと資産プランナー");
  assert.equal(
    await page
      .getByRole("navigation", { name: "主要画面" })
      .getByRole("link")
      .count(),
    6,
  );
  await page.waitForURL(`${standaloneUrl}#/overview`);

  for (const [route, label] of routes) {
    await expectRoute(page, standaloneUrl, route, label);
    await auditNumericInputs(page, expandedKeys);
    if (["payroll", "take-home", "budget", "investments"].includes(route)) {
      assert.ok(
        (await page.locator("main [data-area='input']").count()) > 0,
        `${route} must expose an input area`,
      );
      assert.ok(
        (await page.locator("main [data-area='result']").count()) > 0,
        `${route} must expose a result area`,
      );
      await page.setViewportSize({ width: 360, height: 800 });
      assert.equal(
        await evaluateAfterWrites(
          page,
          () =>
            globalThis.document.documentElement.scrollWidth <=
            globalThis.document.documentElement.clientWidth,
        ),
        true,
        `${route} must not overflow at 360px`,
      );
      await page.setViewportSize({ width: 1280, height: 900 });
    }
  }

  const reference2027Context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  try {
    await reference2027Context.addInitScript(() => {
      const NativeDate = Date;
      const fixedNow = "2027-08-24T03:00:00.000Z";
      class FixedDate extends NativeDate {
        constructor(...args) {
          super(...(args.length === 0 ? [fixedNow] : args));
        }
        static now() {
          return new NativeDate(fixedNow).getTime();
        }
      }
      globalThis.Date = FixedDate;
    });
    const page2027 = await reference2027Context.newPage();
    page2027.setDefaultNavigationTimeout(90_000);
    await observeRuntimePage(page2027);
    await expectRoute(page2027, standaloneUrl, "payroll", "給与計算");
    await assertContains(
      page2027.getByTestId("payroll-context"),
      "2027年（自動）",
    );
    assert.equal(await page2027.getByLabel("人物", { exact: true }).count(), 0);
    assert.equal(
      await page2027.getByLabel("対象年", { exact: true }).count(),
      0,
    );
    await page2027.getByLabel("基本給（月）", { exact: true }).fill("300000");
    await page2027.getByLabel("車で通勤", { exact: true }).check();
    await page2027
      .getByLabel("出勤日数（月平均）", { exact: true })
      .fill("0.0");
    await page2027.getByText("詳細", { exact: true }).click();
    await page2027.getByLabel("ガソリン単価（1L）", { exact: true }).fill("0");
    await page2027.getByLabel("往復距離（日）", { exact: true }).fill("0.0");
    await page2027.getByLabel("燃費", { exact: true }).fill("10.0");
    await page2027.getByRole("button", { name: "給与計画を保存" }).click();
    await page2027.getByRole("button", { name: "給与計画を更新" }).waitFor();
    await assertContains(
      page2027.getByTestId("payroll-take-home-linkability"),
      "この年は給与総支給のみ計算できます。手取り自動連携は2026年のみ対応しています。",
    );
    assert.equal(
      await page2027
        .getByTestId("payroll-take-home-linkability")
        .getAttribute("data-linkability"),
      "gross-only",
    );
    await assertContains(
      page2027.locator("[data-result-kind='practical-annual-income']"),
      "3,600,000円",
    );
    const payroll2027 = await evaluateAfterWrites(
      page2027,
      (key) => {
        const bytes = globalThis.portableStateBytes(key);
        if (!bytes) throw new Error("2027 state is missing");
        return JSON.parse(bytes).payrollPlans[0];
      },
      storageKey,
    );
    assert.equal(payroll2027.targetYear, 2027);
    await page2027.reload({ waitUntil: "load" });
    await page2027.getByRole("button", { name: "給与計画を更新" }).waitFor();
    await assertContains(
      page2027.locator("[data-result-kind='practical-annual-income']"),
      "3,600,000円",
    );

    await page2027.getByRole("link", { name: "手取り計算" }).click();
    await assertContains(
      page2027.locator("main [data-area='result']"),
      "2027年の手取り計算ルールは未登録です",
    );
    assert.equal(
      await page2027
        .getByRole("button", { name: "2026年計算プランを作成" })
        .count(),
      0,
    );
    const supportedYearState = await evaluateAfterWrites(
      page2027,
      (key) => {
        const bytes = globalThis.portableStateBytes(key);
        if (!bytes) throw new Error("2027 state is missing");
        const state = JSON.parse(bytes);
        return {
          state,
          takeHomePlans: state.takeHomePlans,
          bindings: state.takeHomeCompensationBindings,
        };
      },
      storageKey,
    );
    assert.deepEqual(supportedYearState.takeHomePlans, []);
    assert.deepEqual(supportedYearState.bindings, []);

    await page2027.getByRole("link", { name: "家計簿", exact: true }).click();
    await assertContains(page2027.getByTestId("household-income"), "未計算");
    await page2027.getByRole("link", { name: "NISA + iDeCo" }).click();
    await assertContains(page2027.locator(".funding-context"), "未計算");

    await page2027.getByRole("link", { name: "設定" }).click();
    await page2027.waitForFunction(async (key) => {
      await globalThis.loadPortableFixture();
      const bytes = globalThis.portableStateBytes(key);
      if (!bytes) return false;
      return JSON.parse(bytes).activeRoute === "settings";
    }, storageKey);
    const beforeInvalidUnsupportedImport = await evaluateAfterWrites(
      page2027,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    );
    const beforeInvalidRecord = await readRaw(page2027, storageKey);
    assert.ok(beforeInvalidUnsupportedImport);
    const invalidUnsupportedState = JSON.parse(beforeInvalidUnsupportedImport);
    invalidUnsupportedState.takeHomePlans = [
      {
        id: "unsupported-take-home-2027",
        memberId: invalidUnsupportedState.payrollPlans[0].memberId,
        targetYear: 2027,
        mode: "calculated",
        birthDate: null,
        residencePrefecture: null,
        inputMode: "annual",
        compensation: {
          annualTaxableSalaryYen: 0,
          annualNonTaxableCommutingYen: 0,
          monthlyTaxableSalaryYen: 0,
          monthlyNonTaxableCommutingYen: 0,
          annualOtherTaxableSalaryYen: 0,
          bonuses: [],
          monthlyEmploymentInsuranceWagesYen: null,
          employmentInsuranceWageOverrideYen: null,
        },
        employment: {
          employmentType: "employee",
          oneEmployerFullYearConfirmed: true,
          salaryIncomeOnlyConfirmed: true,
          employmentInsuranceCategory: "general",
          note: "",
        },
        socialInsurance: {
          mode: "kyokai-auto",
          standardRemunerationMode: "estimate-from-remuneration",
          employerPrefecture: null,
          standardMonthlyRemunerationYen: null,
          monthlyRemunerationYen: null,
          healthBonusPriorFiscalYearCumulativeYen: 0,
          manual: {
            annualHealthInsuranceYen: null,
            annualCareInsuranceYen: null,
            annualAdditionalInsuranceYen: null,
            annualPensionYen: null,
            annualEmploymentInsuranceYen: null,
            annualOtherStatutoryDeductionYen: 0,
          },
        },
        residentTax: {
          mode: "unsupported-uncomputed",
          assessmentYear: 2028,
          annualResidentTaxYen: null,
          zeroYenConfirmed: false,
          municipalityNote: "",
        },
        deductions: {
          annualIdecoContributionYen: 0,
          idecoContributionMode: "manual",
          linkedIdecoPlanId: null,
          annualOtherIncomeDeductionsYen: 0,
          otherIncomeDeductionsNote: "",
        },
        active: true,
      },
    ];
    invalidUnsupportedState.takeHomeCompensationBindings = [
      {
        takeHomePlanId: invalidUnsupportedState.takeHomePlans[0].id,
        payrollPlanId: invalidUnsupportedState.payrollPlans[0].id,
        active: true,
      },
    ];
    await page2027.locator('input[name="backup-import"]').setInputFiles({
      name: "unsupported-binding-v10.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(invalidUnsupportedState), "utf8"),
    });
    await assertContains(page2027.getByRole("alert"), "year is not supported");
    assert.equal(
      await evaluateAfterWrites(
        page2027,
        (key) => globalThis.portableStateBytes(key),
        storageKey,
      ),
      beforeInvalidUnsupportedImport,
    );
    assert.equal(await readRaw(page2027, storageKey), beforeInvalidRecord);
  } finally {
    await reference2027Context.close();
  }

  const portableBonusObservations = [
    {
      paymentDate: "2026-06-30",
      grossYen: 400_000,
      socialInsuranceEligible: true,
      employmentInsuranceEligible: true,
    },
    {
      paymentDate: "2026-12-10",
      grossYen: 500_000,
      socialInsuranceEligible: true,
      employmentInsuranceEligible: false,
    },
  ];
  await expectRoute(page, standaloneUrl, "payroll", "給与計算");
  await assertContains(
    page.getByTestId("payroll-context"),
    "本人 / 2026年（自動）",
  );
  assert.equal(await page.getByLabel("人物", { exact: true }).count(), 0);
  assert.equal(await page.getByLabel("対象年", { exact: true }).count(), 0);
  assert.equal(
    await page.getByLabel("この給与計画を有効にする", { exact: true }).count(),
    0,
  );
  assert.equal(await page.locator(".payroll-bonus-row").count(), 0);
  const carCommute = page.getByLabel("車で通勤", { exact: true });
  assert.equal(await carCommute.count(), 1);
  assert.equal(await carCommute.isChecked(), false);
  assert.equal(
    await page.getByLabel("通勤手当（月・非課税）", { exact: true }).count(),
    0,
  );
  assert.equal(
    await page.getByLabel("出勤日数（月平均）", { exact: true }).isDisabled(),
    true,
  );
  assert.equal(
    await page.getByLabel("通勤手当（日）", { exact: true }).inputValue(),
    "800",
  );
  assert.equal(
    await page.getByLabel("通勤手当（日）", { exact: true }).isDisabled(),
    true,
  );
  assert.equal(
    await page
      .getByLabel("通勤手当（日）", { exact: true })
      .evaluate((element) =>
        Boolean(element.closest("details.payroll-details")),
      ),
    true,
  );
  await assertContains(
    page.locator("#payroll-commuting-mode-status"),
    "0円（入力値保持）",
  );
  assert.equal(
    await page.locator("#payroll-commuting-mode-status").textContent(),
    "0円（入力値保持）",
  );
  const payrollDetails = page.locator("details.payroll-details");
  assert.equal(await payrollDetails.getAttribute("open"), null);
  await payrollDetails.locator(":scope > summary").click();
  assert.equal(await payrollDetails.getAttribute("open"), "");
  await payrollDetails.locator(":scope > summary").click();
  assert.equal(await payrollDetails.getAttribute("open"), null);
  await carCommute.focus();
  await carCommute.press("Space");
  assert.equal(await carCommute.isChecked(), true);
  assert.equal(
    await page.getByLabel("出勤日数（月平均）", { exact: true }).isEnabled(),
    true,
  );
  await page.getByLabel("基本給（月）", { exact: true }).fill("320000");
  await page.getByLabel("残業（月平均）", { exact: true }).fill("10");
  await page.getByLabel("手当（月）", { exact: true }).fill("20000");
  await page.getByLabel("出勤日数（月平均）", { exact: true }).fill("20.0");
  await page.getByLabel("賞与（年）", { exact: true }).fill("400000");
  await page.getByText("詳細", { exact: true }).click();
  await page.getByLabel("ガソリン単価（1L）", { exact: true }).fill("180");
  const commuteDistance = page.locator("#payroll-distance");
  const distanceControl = page.locator(
    '.numeric-control[data-numeric-key="payroll-distance"]',
  );
  await commuteDistance.fill("600000000000000.2");
  await commuteDistance.press("Tab");
  await distanceControl.locator('[data-numeric-direction="1"]').click();
  assert.equal(await commuteDistance.inputValue(), "600000000000000.3");
  await distanceControl.locator('[data-numeric-direction="-1"]').click();
  assert.equal(await commuteDistance.inputValue(), "600000000000000.2");
  await page.getByLabel("往復距離（日）", { exact: true }).fill("20.0");
  await page.getByLabel("燃費", { exact: true }).fill("10.0");
  await page.getByRole("button", { name: "給与計画を保存" }).click();
  await page.getByRole("button", { name: "給与計画を更新" }).waitFor();
  const createdPayroll = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      return state.payrollPlans[0];
    },
    storageKey,
  );
  assert.ok(createdPayroll?.id);
  // TASK-054: the form must not round-trip its display as stored minutes.
  const beforeMinuteProbe = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  await evaluateAfterWrites(
    page,
    ({ key, bytes }) => {
      const state = JSON.parse(bytes);
      state.payrollPlans[0].averageMonthlyOvertimeMinutes = 31;
      state.payrollPlans[0].scheduledMonthlyMinutes = 61;
      globalThis.seedPortableState(key, JSON.stringify(state));
    },
    { key: storageKey, bytes: beforeMinuteProbe },
  );
  await page.reload({ waitUntil: "load" });
  const paid = () =>
    evaluateAfterWrites(
      page,
      (key) => {
        const item = JSON.parse(globalThis.portableStateBytes(key))
          .payrollPlans[0];
        return [
          item.averageMonthlyOvertimeMinutes,
          item.scheduledMonthlyMinutes,
        ];
      },
      storageKey,
    );
  const payrollInputs = page.locator(".payroll-form .numeric-control");
  assert.deepEqual(
    (
      await payrollInputs.evaluateAll((els) =>
        els.map((e) => e.dataset.numericKey),
      )
    ).sort(),
    [
      "payroll-allowance",
      "payroll-annual-bonus",
      "payroll-base",
      "payroll-daily-commuting-allowance",
      "payroll-distance",
      "payroll-efficiency",
      "payroll-gasoline-price",
      "payroll-overtime",
      "payroll-rate",
      "payroll-scheduled",
      "payroll-workdays",
    ],
  );
  const overtimeControl = payrollInputs.filter({
    has: page.locator("#payroll-overtime"),
  });
  const overtimePlus = overtimeControl.locator('[data-numeric-direction="1"]');
  const overtimeInput = page.locator("#payroll-overtime");
  const updatePayroll = page.getByRole("button", { name: "給与計画を更新" });
  await assertContains(overtimeControl, "31分（正確な値）");
  await page.locator("#payroll-base").fill("320001");
  await updatePayroll.click();
  assert.deepEqual(await paid(), [31, 61]);
  await overtimePlus.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.deepEqual(await paid(), [31, 61]);
  await updatePayroll.click();
  assert.deepEqual(await paid(), [32, 61]);
  await overtimeInput.fill("0.51");
  await overtimePlus.click();
  await assertContains(overtimeControl, "入力を確定");
  assert.equal(await overtimeInput.inputValue(), "0.51");
  await overtimeInput.press("Tab");
  await overtimePlus.click();
  await assertContains(overtimeControl, "整数分に換算できません");
  await updatePayroll.click();
  await assertContains(
    page.locator(".payroll-form + .operation-status"),
    "分に換算",
  );
  assert.deepEqual(await paid(), [32, 61]);
  await overtimeInput.fill("0.5");
  await overtimeInput.dispatchEvent("compositionstart");
  await overtimePlus.click();
  await assertContains(overtimeControl, "入力を確定");
  assert.equal(await overtimeInput.inputValue(), "0.5");
  await overtimeInput.dispatchEvent("compositionend");
  await overtimeInput.evaluate((el) =>
    el.dispatchEvent(
      new globalThis.InputEvent("input", {
        inputType: "insertFromPaste",
        data: "0.5",
        bubbles: true,
      }),
    ),
  );
  await updatePayroll.click();
  assert.deepEqual(await paid(), [30, 61]);
  const baseInput = page.locator("#payroll-base");
  const baseGroup = payrollInputs.filter({ has: baseInput });
  await baseInput.fill("1e2");
  await baseInput.press("Tab");
  await baseGroup.locator('[data-numeric-direction="1"]').click();
  assert.equal(await baseInput.inputValue(), "1e2");
  await assertContains(baseGroup, "送信時に使える数値形式");
  await updatePayroll.click();
  await assertContains(
    page.locator(".payroll-form + .operation-status"),
    "0以上の整数",
  );
  await baseInput.fill("320001");
  await page.locator("details.payroll-details > summary").click();
  const rateInput = page.locator("#payroll-rate");
  const storedRate = () =>
    evaluateAfterWrites(
      page,
      (key) =>
        JSON.parse(globalThis.portableStateBytes(key)).payrollPlans[0]
          .overtimeRateBasisPoints,
      storageKey,
    );
  const originalRate = await rateInput.inputValue();
  await baseInput.fill("0");
  await rateInput.fill("600000000000.0003");
  await updatePayroll.click();
  assert.equal(await storedRate(), 6_000_000_000_000_003);
  assert.equal(await rateInput.inputValue(), "600000000000.0003");
  await page.locator("details.payroll-details > summary").click();
  const rateControl = payrollInputs.filter({ has: rateInput });
  await rateControl.locator('[data-numeric-direction="1"]').click();
  assert.equal(await rateInput.inputValue(), "600000000000.0004");
  await rateControl.locator('[data-numeric-direction="-1"]').click();
  assert.equal(await rateInput.inputValue(), "600000000000.0003");
  await rateInput.fill(originalRate);
  await baseInput.fill("320001");
  const scheduledPlus = payrollInputs
    .filter({ has: page.locator("#payroll-scheduled") })
    .locator('[data-numeric-direction="-1"]');
  await scheduledPlus.press("Space");
  assert.deepEqual(await paid(), [30, 61]);
  await updatePayroll.click();
  assert.deepEqual(await paid(), [30, 60]);

  for (const width of [320, 360, 375, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await assertPortableHitArea(overtimePlus, "payroll-overtime-plus", width);
    const fields = await page
      .locator(".payroll-form > .payroll-field")
      .evaluateAll((nodes) =>
        nodes.map((field) => {
          const { left, right, top, bottom } = field.getBoundingClientRect();
          return {
            id: field.querySelector("label").htmlFor,
            left,
            right,
            top,
            bottom,
          };
        }),
      );
    assert.deepEqual(
      fields.map(({ id }) => id),
      [
        "payroll-base",
        "payroll-allowance",
        "payroll-overtime",
        "payroll-annual-bonus",
        "payroll-car-commute",
        "payroll-workdays",
      ],
    );
    if (width === 1280) {
      for (let row = 0; row < 3; row++) {
        const [left, right] = fields.slice(row * 2, row * 2 + 2);
        assert.ok(left.right <= right.left && left.top === right.top);
        if (row > 0) assert.ok(fields[row * 2 - 2].bottom <= left.top);
      }
    } else {
      for (const [i, field] of fields.entries()) {
        assert.equal(field.left, fields[0].left);
        if (i > 0) assert.ok(fields[i - 1].bottom <= field.top);
      }
    }
    console.log(
      "TASK-062 payroll grid " + width + " CSS px: " + JSON.stringify(fields),
    );
    assert.equal(
      await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth <=
          globalThis.document.documentElement.clientWidth,
      ),
      true,
    );
  }
  await evaluateAfterWrites(
    page,
    ({ key, bytes }) => {
      globalThis.seedPortableState(key, bytes);
    },
    { key: storageKey, bytes: beforeMinuteProbe },
  );
  await page.reload({ waitUntil: "load" });

  assert.equal(createdPayroll.commutingAllowanceMode, "car-daily");
  assert.equal(createdPayroll.nonTaxableCommutingAllowanceYenPerWorkday, 800);
  assert.equal(createdPayroll.monthlyNonTaxableCommutingYen, 0);
  assert.deepEqual(createdPayroll.commutingFuelEstimate, {
    averageWorkdaysPerMonthTenths: 200,
    roundTripDistanceKmTenths: 200,
    fuelEfficiencyKmPerLiterTenths: 100,
    gasolinePriceYenPerLiter: 180,
  });
  assert.deepEqual(createdPayroll.bonuses, [
    {
      id: createdPayroll.bonuses[0].id,
      paymentDate: "2026-08-13",
      grossYen: 400_000,
      socialInsuranceEligible: true,
      employmentInsuranceEligible: true,
    },
  ]);
  assert.equal(await page.getByTestId("payroll-primary-result").count(), 3);
  assert.deepEqual(
    await page.locator(".payroll-result-label-trigger").allTextContents(),
    ["月収", "実質月収", "年収"],
  );
  assert.equal(
    await page
      .locator(".payroll-primary-result > .payroll-result-breakdown")
      .count(),
    0,
  );
  assert.equal(
    await page.locator(".payroll-result-help-panel:visible").count(),
    0,
  );
  assert.equal(
    await page
      .locator("[data-result-kind='monthly-income'] > strong")
      .textContent(),
    "381,000円",
  );
  assert.equal(
    await page
      .locator("[data-result-kind='practical-monthly-income'] > strong")
      .textContent(),
    "373,800円",
  );
  assert.equal(
    await page
      .locator("[data-result-kind='practical-annual-income'] > strong")
      .textContent(),
    "4,885,600円",
  );
  await assertContains(
    page.locator("[data-result-kind='practical-monthly-income']"),
    "7,200円",
  );
  await assertContains(
    page.getByTestId("payroll-practical-note"),
    "税・社会保険の計算には使いません",
  );
  assert.equal(
    await page.getByTestId("payroll-practical-note").isVisible(),
    true,
  );
  const monthlyHelp = page.getByRole("button", {
    name: "月収の詳細",
    exact: true,
  });
  const monthlyHelpPanel = page.locator("#payroll-result-monthly-income-help");
  const practicalHelp = page.getByRole("button", {
    name: "実質月収の詳細",
    exact: true,
  });
  const practicalHelpPanel = page.locator(
    "#payroll-result-practical-monthly-income-help",
  );
  const annualHelp = page.getByRole("button", {
    name: "年収の詳細",
    exact: true,
  });
  const annualHelpPanel = page.locator(
    "#payroll-result-practical-annual-income-help",
  );
  for (const { trigger, panel, labels } of [
    {
      trigger: monthlyHelp,
      panel: monthlyHelpPanel,
      labels: ["税、社会保険控除前", "基本給", "手当", "残業代", "通勤手当"],
    },
    {
      trigger: practicalHelp,
      panel: practicalHelpPanel,
      labels: [
        "月収",
        "通勤手当",
        "推定ガソリン代",
        "通勤収支",
        "実質月収",
        "税引後手取りではなく",
      ],
    },
    {
      trigger: annualHelp,
      panel: annualHelpPanel,
      labels: [
        "実質月収 × 12",
        "賞与（年）",
        "年収",
        "税務上の年収・年間総支給ではありません",
      ],
    },
  ]) {
    assert.equal(await panel.isVisible(), false);
    await trigger.hover();
    assert.equal(await panel.isVisible(), true);
    for (const label of labels) await assertContains(panel, label);
    await page.mouse.move(0, 0);
    assert.equal(await panel.isVisible(), false);
  }
  await monthlyHelp.focus();
  assert.equal(await monthlyHelp.getAttribute("aria-expanded"), "true");
  await monthlyHelp.press("Escape");
  assert.equal(await monthlyHelp.getAttribute("aria-expanded"), "false");
  await monthlyHelp.press("Enter");
  assert.equal(await monthlyHelp.getAttribute("aria-expanded"), "true");
  await monthlyHelp.press("Enter");
  assert.equal(await monthlyHelp.getAttribute("aria-expanded"), "false");
  await monthlyHelp.press("Space");
  assert.equal(await monthlyHelp.getAttribute("aria-expanded"), "true");
  await monthlyHelp.press("Space");
  assert.equal(await monthlyHelp.getAttribute("aria-expanded"), "false");
  await monthlyHelp.dispatchEvent("click");
  assert.equal(await monthlyHelp.getAttribute("aria-expanded"), "true");
  await monthlyHelp.dispatchEvent("click");
  assert.equal(await monthlyHelp.getAttribute("aria-expanded"), "false");
  await monthlyHelp.dispatchEvent("click");
  assert.equal(await monthlyHelp.getAttribute("aria-expanded"), "true");
  const helpBox = await monthlyHelpPanel.boundingBox();
  assert.ok(helpBox);
  assert.ok(helpBox.x >= 0 && helpBox.x + helpBox.width <= 1280);
  await monthlyHelp.press("Escape");
  await page.getByText("詳細", { exact: true }).click();
  const dailyAllowanceHelp = page.getByRole("button", {
    name: "通勤手当（日）の説明",
    exact: true,
  });
  const dailyAllowanceHelpPanel = page.locator(
    "#payroll-daily-commuting-allowance-help",
  );
  await dailyAllowanceHelp.focus();
  assert.equal(await dailyAllowanceHelp.getAttribute("aria-expanded"), "true");
  await assertContains(dailyAllowanceHelpPanel, "非課税通勤手当");
  await assertContains(dailyAllowanceHelpPanel, "距離別非課税限度額");
  await assertContains(dailyAllowanceHelpPanel, "課税超過分は自動判定しません");
  await dailyAllowanceHelp.press("Escape");
  assert.equal(await dailyAllowanceHelp.getAttribute("aria-expanded"), "false");
  await dailyAllowanceHelp.dispatchEvent("click");
  assert.equal(await dailyAllowanceHelp.getAttribute("aria-expanded"), "true");
  await dailyAllowanceHelp.dispatchEvent("click");
  assert.equal(await dailyAllowanceHelp.getAttribute("aria-expanded"), "false");
  await page.getByText("詳細", { exact: true }).click();

  const touchState = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  assert.ok(touchState);
  const touchContext = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 375, height: 900 },
  });
  try {
    await touchContext.addInitScript(() => {
      const NativeDate = Date;
      const fixedNow = "2026-08-13T03:00:00.000Z";
      class FixedDate extends NativeDate {
        constructor(...args) {
          super(...(args.length === 0 ? [fixedNow] : args));
        }
        static now() {
          return new NativeDate(fixedNow).getTime();
        }
      }
      globalThis.Date = FixedDate;
    });
    const touchPage = await touchContext.newPage();
    touchPage.setDefaultNavigationTimeout(90_000);
    await observeRuntimePage(touchPage);
    await touchPage.goto(`${standaloneUrl}#/payroll`, { waitUntil: "load" });
    await authorizePortable(touchPage, "create");
    await evaluateAfterWrites(
      touchPage,
      ({ key, value }) => globalThis.seedPortableState(key, value),
      { key: storageKey, value: touchState },
    );
    await touchPage.reload({ waitUntil: "load" });
    const touchMonthlyHelp = touchPage.getByRole("button", {
      name: "月収の詳細",
      exact: true,
    });
    await touchMonthlyHelp.tap();
    assert.equal(await touchMonthlyHelp.getAttribute("aria-expanded"), "true");
    await touchMonthlyHelp.tap();
    assert.equal(await touchMonthlyHelp.getAttribute("aria-expanded"), "false");
    await touchPage.getByText("詳細", { exact: true }).tap();
    const touchDailyHelp = touchPage.getByRole("button", {
      name: "通勤手当（日）の説明",
      exact: true,
    });
    await touchDailyHelp.tap();
    assert.equal(await touchDailyHelp.getAttribute("aria-expanded"), "true");
    await assertContains(
      touchPage.locator("#payroll-daily-commuting-allowance-help"),
      "課税超過分は自動判定しません",
    );
    await touchDailyHelp.tap();
    assert.equal(await touchDailyHelp.getAttribute("aria-expanded"), "false");
    const touchCarCommute = touchPage.getByLabel("車で通勤", { exact: true });
    await touchCarCommute.tap();
    assert.equal(await touchCarCommute.isChecked(), false);
    await touchCarCommute.tap();
    assert.equal(await touchCarCommute.isChecked(), true);
    assert.equal(
      await evaluateAfterWrites(
        touchPage,
        () =>
          globalThis.document.documentElement.scrollWidth <=
          globalThis.document.documentElement.clientWidth,
      ),
      true,
    );
  } finally {
    await touchContext.close();
  }

  const carValuesBeforeOff = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      const plan = state.payrollPlans[0];
      return {
        commutingFuelEstimate: plan.commutingFuelEstimate,
        daily: plan.nonTaxableCommutingAllowanceYenPerWorkday,
        monthlyCompatibility: plan.monthlyNonTaxableCommutingYen,
      };
    },
    storageKey,
  );
  await carCommute.uncheck();
  await assertContains(
    page.locator("#payroll-commuting-mode-status"),
    "0円（入力値保持）",
  );
  assert.equal(
    await page.locator("#payroll-commuting-mode-status").textContent(),
    "0円（入力値保持）",
  );
  assert.equal(
    await page.getByLabel("出勤日数（月平均）", { exact: true }).isDisabled(),
    true,
  );
  await page.getByRole("button", { name: "給与計画を更新" }).click();
  await page.getByRole("button", { name: "給与計画を更新" }).waitFor();
  const offPayroll = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      return state.payrollPlans[0];
    },
    storageKey,
  );
  assert.equal(offPayroll.commutingAllowanceMode, "none");
  assert.deepEqual(
    offPayroll.commutingFuelEstimate,
    carValuesBeforeOff.commutingFuelEstimate,
  );
  assert.equal(
    offPayroll.nonTaxableCommutingAllowanceYenPerWorkday,
    carValuesBeforeOff.daily,
  );
  assert.equal(
    offPayroll.monthlyNonTaxableCommutingYen,
    carValuesBeforeOff.monthlyCompatibility,
  );
  assert.equal(
    await page
      .locator("[data-result-kind='monthly-income'] > strong")
      .textContent(),
    "365,000円",
  );
  assert.equal(
    await page
      .locator("[data-result-kind='practical-monthly-income'] > strong")
      .textContent(),
    "365,000円",
  );
  assert.equal(
    await page
      .locator("[data-result-kind='practical-annual-income'] > strong")
      .textContent(),
    "4,780,000円",
  );
  await carCommute.check();
  assert.equal(
    await page.getByLabel("出勤日数（月平均）", { exact: true }).inputValue(),
    "20.0",
  );
  assert.equal(
    await page.getByLabel("通勤手当（日）", { exact: true }).inputValue(),
    "800",
  );
  await page.getByRole("button", { name: "給与計画を更新" }).click();
  const restoredPayroll = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      return state.payrollPlans[0];
    },
    storageKey,
  );
  assert.equal(restoredPayroll.commutingAllowanceMode, "car-daily");
  assert.deepEqual(
    restoredPayroll.commutingFuelEstimate,
    carValuesBeforeOff.commutingFuelEstimate,
  );
  assert.equal(
    await page
      .locator("[data-result-kind='practical-monthly-income'] > strong")
      .textContent(),
    "373,800円",
  );

  const legacyV9Bytes = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      state.schemaVersion = 9;
      for (const plan of state.payrollPlans) {
        plan.monthlyNonTaxableCommutingYen = 5_000;
        delete plan.commutingAllowanceMode;
        delete plan.nonTaxableCommutingAllowanceYenPerWorkday;
      }
      return JSON.stringify(state);
    },
    storageKey,
  );
  const legacyContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  try {
    const legacyPage = await legacyContext.newPage();
    legacyPage.setDefaultNavigationTimeout(90_000);
    await observeRuntimePage(legacyPage);
    await legacyPage.goto(`${standaloneUrl}#/payroll`, { waitUntil: "load" });
    await evaluateAfterWrites(
      legacyPage,
      ({ currentKey, previousKey, receiptKey, bytes }) => {
        globalThis.localStorage.setItem(previousKey, bytes);
        globalThis.localStorage.removeItem(currentKey);
        globalThis.localStorage.removeItem(receiptKey);
      },
      {
        currentKey: storageKey,
        previousKey: schemaVersion9StorageKey,
        receiptKey: handoffKey,
        bytes: legacyV9Bytes,
      },
    );
    await resetForLegacy(legacyPage, standaloneUrl + "#/payroll");
    await confirmHandoff(legacyPage);
    assert.equal(
      await evaluateAfterWrites(
        legacyPage,
        (key) => globalThis.portableStateBytes(key),
        schemaVersion9StorageKey,
      ),
      legacyV9Bytes,
    );
    const migratedLegacy = JSON.parse(
      await readEffective(legacyPage, storageKey),
    ).payrollPlans[0];
    assert.equal(migratedLegacy.commutingAllowanceMode, "legacy-monthly");
    assert.equal(migratedLegacy.nonTaxableCommutingAllowanceYenPerWorkday, 800);
    const legacyCheckbox = legacyPage.getByLabel("車で通勤", { exact: true });
    assert.equal(
      await legacyCheckbox.evaluate((element) => element.indeterminate),
      true,
    );
    assert.equal(await legacyCheckbox.getAttribute("aria-checked"), "mixed");
    await assertContains(
      legacyPage.locator("#payroll-commuting-mode-status"),
      "旧月額を使用中",
    );
    assert.equal(
      await legacyPage
        .getByLabel("通勤手当（月・非課税）", { exact: true })
        .count(),
      0,
    );
    await legacyPage.getByText("詳細", { exact: true }).click();
    await assertContains(
      legacyPage.getByTestId("payroll-legacy-commuting"),
      "旧通勤手当（月）",
    );
    await assertContains(
      legacyPage.getByTestId("payroll-legacy-commuting"),
      "5,000円",
    );
    assert.equal(
      await legacyPage
        .locator("[data-result-kind='monthly-income'] > strong")
        .textContent(),
      "370,000円",
    );
    await legacyPage.getByLabel("基本給（月）", { exact: true }).fill("321000");
    await legacyPage.getByRole("button", { name: "給与計画を更新" }).click();
    assert.equal(
      await evaluateAfterWrites(
        legacyPage,
        (key) => {
          const state = JSON.parse(globalThis.portableStateBytes(key));
          return state.payrollPlans[0].commutingAllowanceMode;
        },
        storageKey,
      ),
      "legacy-monthly",
    );
    await legacyCheckbox.check();
    await legacyPage.getByRole("button", { name: "給与計画を更新" }).click();
    assert.equal(
      await evaluateAfterWrites(
        legacyPage,
        (key) => {
          const state = JSON.parse(globalThis.portableStateBytes(key));
          return state.payrollPlans[0].commutingAllowanceMode;
        },
        storageKey,
      ),
      "car-daily",
    );

    await evaluateAfterWrites(
      legacyPage,
      ({ currentKey, previousKey, receiptKey, bytes }) => {
        globalThis.localStorage.setItem(previousKey, bytes);
        globalThis.localStorage.removeItem(currentKey);
        globalThis.localStorage.removeItem(receiptKey);
      },
      {
        currentKey: storageKey,
        previousKey: schemaVersion9StorageKey,
        receiptKey: handoffKey,
        bytes: legacyV9Bytes,
      },
    );
    await resetForLegacy(legacyPage, standaloneUrl + "#/payroll");
    await confirmHandoff(legacyPage);
    const legacyOffCheckbox = legacyPage.getByLabel("車で通勤", {
      exact: true,
    });
    await legacyOffCheckbox.evaluate((element) => {
      element.indeterminate = false;
      element.checked = false;
      element.dispatchEvent(new globalThis.Event("change", { bubbles: true }));
    });
    assert.equal(
      await legacyPage
        .getByLabel("出勤日数（月平均）", { exact: true })
        .isDisabled(),
      true,
    );
    await legacyPage.getByRole("button", { name: "給与計画を更新" }).click();
    const adoptedOff = await evaluateAfterWrites(
      legacyPage,
      (key) => {
        const state = JSON.parse(globalThis.portableStateBytes(key));
        return state.payrollPlans[0];
      },
      storageKey,
    );
    assert.equal(adoptedOff.commutingAllowanceMode, "none");
    assert.equal(adoptedOff.monthlyNonTaxableCommutingYen, 5_000);
    assert.deepEqual(
      adoptedOff.commutingFuelEstimate,
      migratedLegacy.commutingFuelEstimate,
    );
  } finally {
    await legacyContext.close();
  }

  await evaluateAfterWrites(
    page,
    ({ key, bonuses }) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      state.payrollPlans[0].bonuses = bonuses.map((bonus, index) => ({
        id: `legacy-bonus-${String(index + 1)}`,
        ...bonus,
      }));
      globalThis.seedPortableState(key, JSON.stringify(state));
    },
    { key: storageKey, bonuses: portableBonusObservations },
  );
  await page.reload({ waitUntil: "load" });
  await page.getByText("賞与明細（既存データ）", { exact: true }).waitFor();
  const beforeUnrelatedBonusEdit = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      return state.payrollPlans[0].bonuses;
    },
    storageKey,
  );
  await page.getByLabel("基本給（月）", { exact: true }).fill("321000");
  await page.getByRole("button", { name: "給与計画を更新" }).click();
  const savedPayroll = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      return state.payrollPlans[0];
    },
    storageKey,
  );
  assert.equal(savedPayroll.baseMonthlyYen, 321_000);
  assert.deepEqual(savedPayroll.bonuses, beforeUnrelatedBonusEdit);

  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const resultBefore = await page.locator(".result-card").boundingBox();
    assert.ok(resultBefore);
    await page.getByText("詳細", { exact: true }).click();
    await page.getByText("賞与明細（既存データ）", { exact: true }).click();
    const mobileMonthlyHelp = page.getByRole("button", {
      name: "月収の詳細",
      exact: true,
    });
    await mobileMonthlyHelp.dispatchEvent("click");
    const mobileHelpBox = await page
      .locator("#payroll-result-monthly-income-help")
      .boundingBox();
    assert.ok(mobileHelpBox);
    assert.ok(
      mobileHelpBox.x >= 0 && mobileHelpBox.x + mobileHelpBox.width <= width,
    );
    assert.equal(
      await evaluateAfterWrites(
        page,
        () =>
          globalThis.document.documentElement.scrollWidth <=
          globalThis.document.documentElement.clientWidth,
      ),
      true,
      `Payroll must not overflow at ${String(width)}px with disclosures open`,
    );
    await mobileMonthlyHelp.dispatchEvent("click");
    const resultAfter = await page.locator(".result-card").boundingBox();
    assert.ok(resultAfter);
    assert.equal(
      Math.round(resultAfter.width * 64),
      Math.round(resultBefore.width * 64),
    );
    assert.equal(
      Math.round(resultAfter.height * 64),
      Math.round(resultBefore.height * 64),
    );
    await page.getByText("詳細", { exact: true }).click();
    await page.getByText("賞与明細（既存データ）", { exact: true }).click();
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.getByLabel("賞与（年）", { exact: true }).fill("950000");
  const beforeCancelledFlatten = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  page.once("dialog", async (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "給与計画を更新" }).click();
  await page.getByText("賞与明細の置換を取り消しました").waitFor();
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    ),
    beforeCancelledFlatten,
  );
  page.once("dialog", async (dialog) => dialog.accept());
  await page.getByRole("button", { name: "給与計画を更新" }).click();
  await page.getByRole("button", { name: "給与計画を更新" }).waitFor();
  const flattenedPayroll = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      return state.payrollPlans[0];
    },
    storageKey,
  );
  assert.deepEqual(flattenedPayroll.bonuses, [
    {
      id: flattenedPayroll.bonuses[0].id,
      paymentDate: "2026-08-13",
      grossYen: 950_000,
      socialInsuranceEligible: true,
      employmentInsuranceEligible: true,
    },
  ]);

  let compactChoiceCount = 0;
  for (const [route, label] of routes) {
    await expectRoute(page, standaloneUrl, route, label);
    const choices = page.locator('input[type="checkbox"], input[type="radio"]');
    const choiceCount = await choices.count();
    compactChoiceCount += choiceCount;
    for (let index = 0; index < choiceCount; index += 1) {
      const box = await choices.nth(index).boundingBox();
      if (!box) continue;
      assert.ok(box.width <= 24 && box.height <= 24);
    }
  }
  assert.ok(compactChoiceCount > 0);
  await expectRoute(page, standaloneUrl, "settings", "設定");

  await assertContains(
    page.locator("main"),
    "バックアップをまだ保存していません",
  );
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "JSONバックアップを保存" }).click(),
  ]);
  assert.match(
    download.suggestedFilename(),
    /^personal-finance-planner-\d{4}-\d{2}-\d{2}\.json$/u,
  );
  await page.getByText("JSONバックアップを保存しました。").waitFor();
  const exportedBytes = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  assert.equal(
    JSON.parse(exportedBytes).backup.lastExportedAt,
    "2026-08-13T03:00:00.000Z",
  );
  const reminderDays = page.getByLabel("通知間隔（日）", { exact: true });
  const saveDays = page.getByRole("button", { name: "通知間隔を保存" });
  const beforeFraction = await readRaw(page, storageKey);
  assert.ok(beforeFraction);
  await reminderDays.fill("100.000000000000001");
  await saveDays.click();
  await assertContains(page.getByRole("alert"), "通知間隔は1〜365の整数");
  assert.equal(await readRaw(page, storageKey), beforeFraction);
  await reminderDays.fill("1.5e1");
  await saveDays.click();
  await page.getByText("バックアップ通知間隔を保存しました。").waitFor();
  await page.reload({ waitUntil: "load" });
  assert.equal(await reminderDays.inputValue(), "15");
  await reminderDays.fill("14");

  await page.evaluate(() => {
    void globalThis.navigator.locks.request(
      "personal-finance-planner:file-write:v1",
      () =>
        new Promise((resolve) => {
          const root = globalThis.document.documentElement;
          root.dataset.task055ReminderLocked = "yes";
          root.addEventListener("task055-reminder-release", () => resolve(), {
            once: true,
          });
        }),
    );
  });
  const reminderLock = page.locator('html[data-task055-reminder-locked="yes"]');
  await reminderLock.waitFor();
  try {
    await page.getByRole("button", { name: "通知間隔を保存" }).click();
    const group = page.locator('[data-numeric-key="settings-backup-reminder"]');
    await group.locator('[data-numeric-direction="1"]').click();
    assert.equal(await group.locator("input").inputValue(), "14");
    await assertContains(group, "保存中");
  } finally {
    await reminderLock.evaluate((root) =>
      root.dispatchEvent(new globalThis.Event("task055-reminder-release")),
    );
  }

  await page
    .getByText("バックアップ通知間隔を保存しました。", { exact: true })
    .waitFor();
  await page.reload({ waitUntil: "load" });
  assert.equal(
    await page.getByLabel("通知間隔（日）", { exact: true }).inputValue(),
    "14",
  );

  const beforeInvalidImport = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  await page.locator('input[name="backup-import"]').setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from("{broken", "utf8"),
  });
  await page.getByRole("alert").waitFor();
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    ),
    beforeInvalidImport,
  );

  const importedState = JSON.parse(beforeInvalidImport);
  importedState.members.find((member) => member.role === "self").displayName =
    "本人\r\n旧版";
  const importBuffer = Buffer.from(JSON.stringify(importedState), "utf8");
  await page.locator('input[name="backup-import"]').setInputFiles({
    name: "valid.json",
    mimeType: "application/json",
    buffer: importBuffer,
  });
  await page.getByText(/復元候補を検証しました/u).waitFor();
  await page.getByRole("button", { name: "復元をキャンセル" }).click();
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    ),
    beforeInvalidImport,
  );
  await page.locator('input[name="backup-import"]').setInputFiles({
    name: "valid.json",
    mimeType: "application/json",
    buffer: importBuffer,
  });
  await page.getByRole("button", { name: "確認して復元" }).click();
  await page.getByText("バックアップを復元しました。").waitFor();
  assert.equal(
    JSON.parse(
      await evaluateAfterWrites(
        page,
        (key) => globalThis.portableStateBytes(key),
        storageKey,
      ),
    ).members.find((member) => member.role === "self").displayName,
    "本人\r\n旧版",
  );

  await page.goto(`${standaloneUrl}#/unknown`, { waitUntil: "load" });
  await page.waitForURL(`${standaloneUrl}#/overview`);
  await page.getByRole("heading", { level: 2, name: "総合サマリ" }).waitFor();
  await assertContains(page.getByTestId("overview-reference-month"), "2026-08");
  await assertContains(
    page.getByRole("heading", { name: "人物別の計算状態" }).locator(".."),
    "手取り 未設定／NISA 未設定／iDeCo 未設定",
  );
  assert.equal(await page.locator("main [role='alert']").count(), 0);

  await page.getByRole("link", { name: "家計簿", exact: true }).click();
  await page.waitForURL(`${standaloneUrl}#/budget`);
  await page.getByRole("heading", { level: 2, name: "家計簿" }).waitFor();
  await page.getByRole("link", { name: "手取り計算" }).click();
  await page.waitForURL(`${standaloneUrl}#/take-home`);
  await page.goBack();
  await page.waitForURL(`${standaloneUrl}#/budget`);

  await page.getByRole("link", { name: "NISA + iDeCo" }).click();
  await page.waitForURL(`${standaloneUrl}#/investments`);
  await page.getByRole("heading", { level: 2, name: "NISA + iDeCo" }).waitFor();
  if ((await page.getByTestId("nisa-birth-member-self").count()) !== 1) {
    throw new Error(
      `NISA UI did not render: body=${JSON.stringify(await page.locator("body").innerText())}; pageErrors=${JSON.stringify(pageErrors)}; consoleErrors=${JSON.stringify(consoleErrors)}`,
    );
  }
  await page.getByRole("heading", { name: "iDeCoベータ" }).waitFor();
  await page.getByTestId("nisa-member-select").selectOption("member-partner");
  await waitForWrites(page);
  assert.equal(
    await page.getByTestId("nisa-create-member-partner").isDisabled(),
    true,
  );
  await page.getByTestId("nisa-member-select").selectOption("member-self");
  await waitForWrites(page);
  await page.getByTestId("nisa-birth-member-self").fill("2008-01-02");
  await page.getByTestId("nisa-birth-member-self").press("Tab");
  await waitForWrites(page);
  await page.getByTestId("nisa-create-member-self").click();
  await waitForWrites(page);
  await page
    .getByRole("heading", { name: "運用シナリオ（推奨値なし）" })
    .waitFor();
  await auditNumericInputs(page, expandedKeys);
  await page.getByTestId("nisa-resident-confirmed").check();
  await waitForWrites(page);
  await page.getByRole("heading", { name: "試算状態: incomplete" }).waitFor();
  for (const testId of [
    "nisa-current-balance",
    "nisa-current-book-value",
    "nisa-used-limit",
    "nisa-used-growth-limit",
    "nisa-monthly-tsumitate",
    "nisa-monthly-growth",
  ]) {
    assert.equal(await page.getByTestId(testId).inputValue(), "");
  }
  const blankPlanBytes = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  assert.equal(JSON.parse(blankPlanBytes).nisaPlans[0].currentBalanceYen, null);
  assert.equal(await page.getByTestId("nisa-return-bp").inputValue(), "");
  assert.equal(await page.getByTestId("nisa-fee-bp").inputValue(), "");
  assert.equal(await page.getByTestId("nisa-inflation-bp").inputValue(), "");
  await page.getByTestId("nisa-return-bp").focus();
  assert.equal(
    await page
      .getByTestId("nisa-return-bp")
      .evaluate((element) => element === globalThis.document.activeElement),
    true,
  );
  await page.getByTestId("nisa-return-bp").pressSequentially("0");
  await page.getByTestId("nisa-return-bp").press("Tab");
  await waitForWrites(page);
  await page.getByTestId("nisa-fee-bp").pressSequentially("0");
  await page.getByTestId("nisa-fee-bp").press("Tab");
  await waitForWrites(page);
  await page.getByTestId("nisa-inflation-bp").pressSequentially("0");
  await page.getByTestId("nisa-inflation-bp").press("Tab");
  await waitForWrites(page);
  for (const testId of [
    "nisa-current-balance",
    "nisa-current-book-value",
    "nisa-used-limit",
    "nisa-used-growth-limit",
    "nisa-monthly-growth",
  ]) {
    await page.getByTestId(testId).fill("0");
    await page.getByTestId(testId).press("Tab");
    await waitForWrites(page);
  }
  async function checkInvestmentBalance(balance) {
    await balance.fill("234");
    await balance.press("Tab");
    await waitForWrites(page);
    const saved = await readRaw(page, storageKey);
    assert.ok(saved);
    for (const invalid of [
      "100.000000000000001",
      "1e-400",
      "9007199254740992",
    ]) {
      await balance.fill(invalid);
      await balance.press("Tab");
      await waitForWrites(page);
      assert.equal(await readRaw(page, storageKey), saved);
      assert.equal(await balance.inputValue(), invalid);
    }
    await balance.fill("2.5e2");
    await balance.press("Tab");
    await waitForWrites(page);
    assert.equal(await balance.inputValue(), "250");
    assert.notEqual(await readRaw(page, storageKey), saved);
    await balance.fill("0");
    await balance.press("Tab");
    await waitForWrites(page);
  }
  await checkInvestmentBalance(page.getByTestId("nisa-current-balance"));
  await page.getByTestId("nisa-monthly-tsumitate").fill("100000");
  await page.getByTestId("nisa-monthly-tsumitate").press("Tab");
  await waitForWrites(page);
  await page.getByRole("heading", { name: "試算状態: complete" }).waitFor();
  await assertContains(
    page.getByTestId("nisa-result"),
    "2026年: つみたて投資枠 上限 1,200,000円／使用 1,200,000円／残枠 0円",
  );
  await assertContains(
    page.getByTestId("nisa-limit-reach"),
    "計画期間内に到達しない",
  );
  const limitReachText = await page
    .getByTestId("nisa-limit-reach")
    .textContent();
  assert.ok(limitReachText?.includes("非課税保有限度額への到達"));
  assert.ok(limitReachText?.includes("成長投資枠内数への到達"));
  assert.ok(!limitReachText?.includes("1,800万円"));
  assert.ok(!limitReachText?.includes("1,200万円"));
  await page.getByTestId("nisa-current-balance").fill("");
  await page.getByTestId("nisa-current-balance").press("Tab");
  await waitForWrites(page);
  await page.getByRole("heading", { name: "試算状態: incomplete" }).waitFor();
  const clearBytes = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  assert.equal(JSON.parse(clearBytes).nisaPlans[0].currentBalanceYen, null);
  await page.reload({ waitUntil: "load" });
  assert.equal(await page.getByTestId("nisa-current-balance").inputValue(), "");
  await page.getByTestId("nisa-current-balance").fill("0");
  await page.getByTestId("nisa-current-balance").press("Tab");
  await waitForWrites(page);
  await page.getByRole("heading", { name: "試算状態: complete" }).waitFor();
  await page.getByTestId("nisa-add-purchase").click();
  await waitForWrites(page);
  const purchaseRow = page
    .locator(".inline-form")
    .filter({ has: page.getByRole("button", { name: "臨時拠出を削除" }) });
  assert.equal(
    await purchaseRow.getByLabel("金額", { exact: true }).inputValue(),
    "",
  );
  await page.getByRole("heading", { name: "試算状態: incomplete" }).waitFor();
  await purchaseRow.getByLabel("金額", { exact: true }).fill("1");
  await purchaseRow.getByLabel("金額", { exact: true }).press("Tab");
  await waitForWrites(page);
  await page.getByRole("heading", { name: "試算状態: invalid" }).waitFor();
  await assertContains(page.getByTestId("nisa-issues"), "1円超過");
  const nisaBytesBeforeReload = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  assert.ok(nisaBytesBeforeReload, "NISA state was not saved");
  assert.equal(
    JSON.parse(nisaBytesBeforeReload).nisaPlans[0].additionalPurchases[0]
      .amountYen,
    1,
  );
  await page.reload({ waitUntil: "load" });
  await page.getByRole("heading", { name: "試算状態: invalid" }).waitFor();
  await assertContains(page.getByTestId("nisa-issues"), "1円超過");
  await auditNumericInputs(page, expandedKeys);
  const reloadedPurchaseRow = page
    .locator(".inline-form")
    .filter({ has: page.getByRole("button", { name: "臨時拠出を削除" }) });
  assert.equal(
    await reloadedPurchaseRow.getByLabel("金額", { exact: true }).inputValue(),
    "1",
  );
  await reloadedPurchaseRow
    .locator('[data-numeric-direction="1"]')
    .press("Enter");
  await waitForWrites(page);
  await assertContains(page.getByTestId("nisa-issues"), "2円超過");
  await page.getByRole("button", { name: "臨時拠出を削除" }).click();
  await waitForWrites(page);
  await page.getByRole("heading", { name: "試算状態: complete" }).waitFor();
  await page
    .getByTestId("nisa-scenario-select")
    .selectOption({ label: "強気" });
  await waitForWrites(page);
  await page.getByRole("heading", { name: "試算状態: incomplete" }).waitFor();
  assert.equal(await page.getByTestId("nisa-return-bp").inputValue(), "");
  await page
    .getByTestId("nisa-scenario-select")
    .selectOption({ label: "標準" });
  await waitForWrites(page);
  await page.getByRole("heading", { name: "試算状態: complete" }).waitFor();

  await page.getByTestId("ideco-member-select").selectOption("member-partner");
  await waitForWrites(page);
  assert.equal(
    await page.getByTestId("ideco-create-member-partner").isDisabled(),
    true,
  );
  await page.getByTestId("ideco-member-select").selectOption("member-self");
  await waitForWrites(page);
  await page.getByTestId("ideco-create-member-self").click();
  await waitForWrites(page);
  await auditNumericInputs(page, expandedKeys);
  const idecoCard = page.locator(".ideco-card");
  await idecoCard
    .getByTestId("ideco-participant-category")
    .selectOption("category2");
  await waitForWrites(page);
  await idecoCard.getByTestId("ideco-category-confirmed").check();
  await waitForWrites(page);
  await idecoCard.getByLabel("企業年金区分").selectOption("none");
  await waitForWrites(page);
  await idecoCard.getByLabel("マッチング拠出").selectOption("false");
  await waitForWrites(page);
  await idecoCard.getByTestId("ideco-plus").selectOption("false");
  await waitForWrites(page);
  await idecoCard.getByTestId("ideco-annual-unit").selectOption("false");
  await waitForWrites(page);
  await idecoCard.getByTestId("ideco-start-month").fill("2026-11");
  await idecoCard.getByTestId("ideco-start-month").press("Tab");
  await waitForWrites(page);
  await idecoCard.getByLabel("目標年月", { exact: true }).fill("2026-12");
  await idecoCard.getByLabel("目標年月", { exact: true }).press("Tab");
  await waitForWrites(page);
  for (const testId of ["ideco-current-balance", "ideco-monthly-fee"]) {
    assert.equal(await idecoCard.getByTestId(testId).inputValue(), "");
    await idecoCard.getByTestId(testId).fill("0");
    await idecoCard.getByTestId(testId).press("Tab");
    await waitForWrites(page);
  }
  await checkInvestmentBalance(idecoCard.getByTestId("ideco-current-balance"));
  await idecoCard
    .getByLabel("開始月直前までの本人拠出元本累計", { exact: true })
    .fill("0");
  await idecoCard
    .getByLabel("開始月直前までの本人拠出元本累計", { exact: true })
    .press("Tab");
  await waitForWrites(page);
  assert.equal(
    await idecoCard.getByTestId("ideco-monthly-contribution").inputValue(),
    "",
  );
  await idecoCard
    .getByRole("heading", { name: "iDeCo試算状態: incomplete" })
    .waitFor();
  await idecoCard.getByTestId("ideco-monthly-contribution").fill("0");
  await idecoCard.getByTestId("ideco-monthly-contribution").press("Tab");
  await waitForWrites(page);
  await idecoCard
    .getByRole("heading", { name: "iDeCo試算状態: complete" })
    .waitFor();

  const idecoBeforeAudit = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  const idecoAgeSelect = idecoCard
    .locator("label")
    .filter({ hasText: "目標の指定方法" })
    .locator("select");
  await idecoAgeSelect.selectOption("receipt-age");
  await waitForWrites(page);
  await idecoCard
    .getByRole("button", { name: "基準年のスナップショットを追加" })
    .click();
  await waitForWrites(page);
  await auditNumericInputs(page, expandedKeys);
  const ageControl = idecoCard.locator(
    '[data-numeric-key="ideco-receipt-age"]',
  );
  const age = await ageControl.locator("input").inputValue();
  await ageControl.locator('[data-numeric-direction="1"]').click();
  await waitForWrites(page);
  assert.equal(
    await ageControl.locator("input").inputValue(),
    String(Number(age) + 1),
  );
  const taxYearControl = idecoCard.locator(
    '[data-numeric-key="ideco-tax-year"]',
  );
  const beforeRejectedYear = await readRaw(page, storageKey);
  await taxYearControl.locator('[data-numeric-direction="1"]').click();
  await waitForWrites(page);
  assert.equal(await readRaw(page, storageKey), beforeRejectedYear);
  assert.equal(
    await page.locator(".app-shell + .numeric-sr-only").textContent(),
    "",
  );

  await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      for (const plans of [state.nisaPlans, state.idecoPlans]) {
        const [plan] = plans;
        plans.unshift({
          ...plan,
          id: "scenario-focus-test-" + plan.id,
          active: false,
        });
      }
      globalThis.seedPortableState(key, JSON.stringify(state));
    },
    storageKey,
  );
  await page.reload();
  await auditNumericInputs(page, expandedKeys);
  const returns = page.locator(
    ".nisa-card [data-numeric-key='investment-return']",
  );
  assert.equal(await returns.count(), 2);
  const secondPlus = returns.last().locator('[data-numeric-direction="1"]');
  const focusKey = await secondPlus.getAttribute("data-numeric-focus");
  await secondPlus.focus();
  await secondPlus.press("Enter");
  await waitForWrites(page);
  assert.equal(
    await page.evaluate(
      () => globalThis.document.activeElement?.dataset.numericFocus,
    ),
    focusKey,
  );
  assert.equal(await returns.last().locator("input").inputValue(), "1");
  assert.equal(await returns.first().locator("input").inputValue(), "1");

  await evaluateAfterWrites(
    page,
    ({ key, bytes }) => globalThis.seedPortableState(key, bytes),
    { key: storageKey, bytes: idecoBeforeAudit },
  );
  await page.reload();
  await idecoCard.getByTestId("ideco-monthly-contribution").fill("23001");

  await idecoCard.getByTestId("ideco-monthly-contribution").press("Tab");
  await waitForWrites(page);
  await idecoCard
    .getByRole("heading", { name: "iDeCo試算状態: invalid" })
    .waitFor();
  await assertContains(idecoCard.getByTestId("ideco-result"), "1円");
  await idecoCard.getByTestId("ideco-monthly-contribution").fill("23000");
  await idecoCard.getByTestId("ideco-monthly-contribution").press("Tab");
  await waitForWrites(page);
  await idecoCard
    .getByRole("heading", { name: "iDeCo試算状態: complete" })
    .waitFor();
  await assertContains(
    idecoCard.getByTestId("ideco-result"),
    "jp-ideco-2024-12-01",
  );
  await idecoCard.getByTestId("ideco-start-month").fill("2026-12");
  await idecoCard.getByTestId("ideco-start-month").press("Tab");
  await waitForWrites(page);
  await idecoCard.getByTestId("ideco-monthly-contribution").fill("62000");
  await idecoCard.getByTestId("ideco-monthly-contribution").press("Tab");
  await waitForWrites(page);
  await idecoCard
    .getByRole("heading", { name: "iDeCo試算状態: complete" })
    .waitFor();
  await assertContains(
    idecoCard.getByTestId("ideco-result"),
    "jp-ideco-2026-12-01",
  );
  await idecoCard.getByTestId("ideco-monthly-contribution").fill("62001");
  await idecoCard.getByTestId("ideco-monthly-contribution").press("Tab");
  await waitForWrites(page);
  await idecoCard
    .getByRole("heading", { name: "iDeCo試算状態: invalid" })
    .waitFor();
  await assertContains(idecoCard.getByTestId("ideco-result"), "1円");
  await idecoCard.getByTestId("ideco-monthly-contribution").fill("62000");
  await idecoCard.getByTestId("ideco-monthly-contribution").press("Tab");
  await waitForWrites(page);
  await idecoCard.getByTestId("ideco-plus").selectOption("true");
  await waitForWrites(page);
  await idecoCard
    .getByRole("heading", { name: "iDeCo試算状態: unsupported" })
    .waitFor();
  await idecoCard.getByTestId("ideco-plus").selectOption("false");
  await waitForWrites(page);
  await idecoCard.getByTestId("ideco-annual-unit").selectOption("true");
  await waitForWrites(page);
  await idecoCard
    .getByRole("heading", { name: "iDeCo試算状態: unsupported" })
    .waitFor();
  await assertContains(
    idecoCard.getByTestId("ideco-result"),
    "月別指定（年単位）拠出は今回のベータでは未対応",
  );
  await idecoCard.getByTestId("ideco-annual-unit").selectOption("false");
  await waitForWrites(page);
  await idecoCard
    .getByTestId("ideco-scenario-select")
    .selectOption({ label: "bull" });
  await waitForWrites(page);
  await idecoCard
    .getByRole("heading", { name: "iDeCo試算状態: incomplete" })
    .waitFor();
  await idecoCard
    .getByTestId("ideco-scenario-select")
    .selectOption({ label: "standard" });
  await waitForWrites(page);
  await idecoCard
    .getByRole("heading", { name: "iDeCo試算状態: complete" })
    .waitFor();
  await assertContains(
    idecoCard.getByTestId("ideco-result"),
    "住民税軽減額未計算",
  );
  await assertContains(
    idecoCard.getByTestId("ideco-result"),
    "iDeCo受取時の税引前",
  );
  await assertContains(
    idecoCard.getByTestId("ideco-result"),
    "税計算基準日: 2026-08-13",
  );
  await idecoCard.getByTestId("ideco-start-month").fill("2026-11");
  await idecoCard.getByTestId("ideco-start-month").press("Tab");
  await waitForWrites(page);
  await idecoCard.getByTestId("ideco-monthly-contribution").fill("23000");
  await idecoCard.getByTestId("ideco-monthly-contribution").press("Tab");
  await waitForWrites(page);
  await page.reload({ waitUntil: "load" });
  assert.equal(
    await page
      .locator(".ideco-card")
      .getByTestId("ideco-monthly-contribution")
      .inputValue(),
    "23000",
  );
  await page.setViewportSize({ width: 360, height: 800 });
  assert.equal(
    await evaluateAfterWrites(
      page,
      () =>
        globalThis.document.documentElement.scrollWidth <=
        globalThis.document.documentElement.clientWidth,
    ),
    true,
  );
  await page
    .locator(".ideco-card")
    .getByTestId("ideco-monthly-contribution")
    .focus();
  assert.equal(
    await page
      .locator(".ideco-card")
      .getByTestId("ideco-monthly-contribution")
      .evaluate((element) => element === globalThis.document.activeElement),
    true,
  );
  await page.setViewportSize({ width: 360, height: 800 });
  assert.equal(
    await evaluateAfterWrites(
      page,
      () =>
        globalThis.document.documentElement.scrollWidth <=
        globalThis.document.documentElement.clientWidth,
    ),
    true,
  );
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.getByRole("link", { name: "手取り計算" }).click();
  await waitForWrites(page);
  await page.waitForURL(`${standaloneUrl}#/take-home`);
  await page.getByRole("heading", { level: 3, name: "計算条件" }).waitFor();
  await assertContains(page.locator("main"), "本人 / 2026年（自動）");
  await assertContains(page.locator("main"), "給与: 給与計算から取得");
  await assertContains(page.locator("main"), "就業前提: 概算のため仮定");
  await assertContains(
    page.locator("main"),
    "賞与の社会保険区分を勤務先に確認",
  );
  await assertContains(page.locator("main"), "月収（給与計算から）");
  await assertContains(page.locator("main"), "年間総支給（賞与込）");
  await assertContains(page.locator("main"), "通勤手当（月）");
  const stateBeforeTransientPreview = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  const transientState = JSON.parse(stateBeforeTransientPreview);
  assert.equal(transientState.takeHomePlans.length, 0);
  assert.equal(transientState.takeHomeCompensationBindings.length, 0);
  await page.reload({ waitUntil: "load" });
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    ),
    stateBeforeTransientPreview,
  );

  const employerPrefecture = page.getByLabel("事業所都道府県（計算に必要）");
  const bonusTreatment = page.getByLabel("賞与の社会保険区分（勤務先に確認）");
  const seedPreviewBonuses = async (bonuses) => {
    await evaluateAfterWrites(
      page,
      ({ key, bytes, bonuses }) => {
        if (bonuses === null) {
          globalThis.seedPortableState(key, bytes);
        } else {
          const state = JSON.parse(bytes);
          state.payrollPlans[0].bonuses = bonuses;
          globalThis.seedPortableState(key, JSON.stringify(state));
        }
      },
      { key: storageKey, bytes: stateBeforeTransientPreview, bonuses },
    );
    await page.reload({ waitUntil: "load" });
  };
  for (const treatment of ["included-in-monthly", "unknown-or-mixed"]) {
    await seedPreviewBonuses([]);
    await page.locator("details.take-home-bonus-exception > summary").click();
    await bonusTreatment.selectOption(treatment);
    await employerPrefecture.selectOption("JP-13");
    await assertContains(
      page.locator("main"),
      "申告済みの賞与の扱いを勤務先に再確認",
    );
    assert.equal(await bonusTreatment.inputValue(), "");
    await page
      .locator(".take-home-result.status-incomplete")
      .getByRole("heading", { name: "未計算", exact: true })
      .waitFor();
    await bonusTreatment.selectOption("ordinary");
    await page
      .locator(".take-home-result.status-complete")
      .getByRole("heading", { name: "概算結果", exact: true })
      .waitFor();
  }
  await seedPreviewBonuses(null);
  await employerPrefecture.selectOption("JP-13");
  await waitForWrites(page);
  await bonusTreatment.selectOption("ordinary");
  await assertContains(page.locator("main"), "給与連携の賞与が年額1行");
  await page
    .locator(".take-home-result.status-incomplete")
    .getByRole("heading", { name: "未計算", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "給与連携を保存して社会保険料を手入力" })
    .waitFor();
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    ),
    stateBeforeTransientPreview,
  );

  const manualSave = page.getByRole("button", {
    name: "給与連携を保存して社会保険料を手入力",
  });
  page.once("dialog", (dialog) => dialog.accept());
  await manualSave.click();
  await waitForWrites(page);
  const annualDetails = page.locator("details.take-home-details");
  await annualDetails.locator(":scope > summary").click();
  const annualSource = annualDetails.getByLabel("給与情報の入力元");
  await annualSource.selectOption("");
  await waitForWrites(page);
  await page.reload({ waitUntil: "load" });
  await annualDetails.locator(":scope > summary").click();
  assert.equal(await annualSource.inputValue(), "");
  assert.equal(
    await annualDetails.getByLabel("社会保険計算方法").inputValue(),
    "manual",
  );
  await annualDetails
    .getByLabel("社会保険計算方法")
    .selectOption("kyokai-auto");
  await waitForWrites(page);
  await bonusTreatment.selectOption("ordinary");
  await waitForWrites(page);
  await assertContains(page.locator("main"), "実際の支給日・金額が未確認");
  await page
    .locator(".take-home-result.status-incomplete")
    .getByRole("heading", { name: "未計算", exact: true })
    .waitFor();
  const actualDate = annualDetails.getByLabel("実際の賞与支給日");
  const actualAmount = annualDetails.getByLabel("実際の賞与額", {
    exact: true,
  });
  assert.equal(await actualDate.inputValue(), "");
  assert.equal(await actualAmount.inputValue(), "");
  await actualDate.fill("2026-12-18");
  const readBonusState = () =>
    evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    );
  const beforeBonusEntry = await readBonusState();
  await actualAmount.fill("100.000000000000001");
  await annualDetails.getByRole("button", { name: "実支給明細を保存" }).click();
  assert.equal(await readBonusState(), beforeBonusEntry);
  await assertContains(
    annualDetails,
    "実際の賞与額は1円以上の整数で入力してください。",
  );
  assert.equal(await actualDate.inputValue(), "2026-12-18");
  await actualAmount.fill(
    String(transientState.payrollPlans[0].bonuses[0].grossYen),
  );
  await annualDetails.getByRole("button", { name: "実支給明細を保存" }).click();
  await waitForWrites(page);
  await page.reload({ waitUntil: "load" });
  const enteredBonus = JSON.parse(await readBonusState()).takeHomePlans[0]
    .compensation.bonuses[0];
  assert.equal(
    enteredBonus.grossYen,
    transientState.payrollPlans[0].bonuses[0].grossYen,
  );
  assert.equal(enteredBonus.paymentDate, "2026-12-18");
  assert.equal(enteredBonus.paymentDetails, "entered");
  assert.equal(await bonusTreatment.inputValue(), "");
  await bonusTreatment.selectOption("ordinary");
  await waitForWrites(page);
  await page
    .locator(".take-home-result.status-complete")
    .getByRole("heading", { name: "概算結果", exact: true })
    .waitFor();

  // Restore the untouched preview with two actual payment months.
  await seedPreviewBonuses(savedPayroll.bonuses);
  await employerPrefecture.selectOption("JP-13");
  assert.equal(await bonusTreatment.inputValue(), "");
  await bonusTreatment.selectOption("included-in-monthly");
  await assertContains(page.locator("main"), "組入れ額・適用月");
  await bonusTreatment.selectOption("ordinary");
  await page
    .locator(".take-home-result.status-complete")
    .getByRole("heading", { name: "概算結果", exact: true })
    .waitFor();
  const payrollNav = page.getByRole("link", { name: "給与計算", exact: true });
  const takeHomeNav = page.getByRole("link", { name: "手取り計算" });
  await payrollNav.click();
  await waitForWrites(page);
  await takeHomeNav.click();
  await waitForWrites(page);
  assert.equal(await bonusTreatment.inputValue(), "ordinary");
  await page
    .locator(".take-home-result.status-complete")
    .getByRole("heading", { name: "概算結果", exact: true })
    .waitFor();

  await payrollNav.click();
  await waitForWrites(page);
  const baseSalary = page.locator("#payroll-base");
  const originalSalary = await baseSalary.inputValue();
  for (const value of [String(Number(originalSalary) + 1000), originalSalary]) {
    await baseSalary.fill(value);
    await page.getByRole("button", { name: "給与計画を更新" }).click();
    const committedSalary = await evaluateAfterWrites(
      page,
      (key) =>
        JSON.parse(globalThis.portableStateBytes(key)).payrollPlans[0]
          .baseMonthlyYen,
      storageKey,
    );
    assert.equal(committedSalary, Number(value));
  }
  await takeHomeNav.click();
  await waitForWrites(page);
  assert.equal(await bonusTreatment.inputValue(), "");
  await page
    .locator(".take-home-result.status-incomplete")
    .getByRole("heading", { name: "未計算", exact: true })
    .waitFor();
  await bonusTreatment.selectOption("ordinary");
  await page
    .locator(".take-home-result.status-complete")
    .getByRole("heading", { name: "概算結果", exact: true })
    .waitFor();
  await assertContains(
    page.locator("main"),
    "住民税: 2026年支払額を概算（前年相当）",
  );
  await assertContains(
    page.locator("main"),
    "勤務先都道府県（健康保険用）: 東京都（今回の入力・保存前）",
  );
  await assertContains(
    page.locator("main"),
    "平均月間手取りは年間手取りを12分割した平均です",
  );
  await assertContains(
    page.locator("main"),
    "配偶者・扶養控除はモデル化していません",
  );
  for (const testId of [
    "take-home-result-average-monthly",
    "take-home-result-annual",
    "take-home-result-tax-insurance-total",
  ]) {
    const value = await page
      .getByTestId(testId)
      .locator("strong")
      .textContent();
    assert.match(value ?? "", /^[\d,]+円$/u);
  }
  await page.setViewportSize({ width: 360, height: 800 });
  assert.equal(
    await evaluateAfterWrites(
      page,
      () =>
        globalThis.document.documentElement.scrollWidth <=
        globalThis.document.documentElement.clientWidth,
    ),
    true,
  );
  await page.setViewportSize({ width: 1280, height: 900 });

  const savePreview = page.getByRole("button", {
    name: "この給与連携を保存",
  });
  const dismissedConfirmation = new Promise((resolve) => {
    page.once("dialog", async (dialog) => {
      await dialog.dismiss();
      resolve();
    });
  });
  await savePreview.click();
  await waitForWrites(page);
  await dismissedConfirmation;
  const stateAfterDismissal = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      return {
        plans: state.takeHomePlans,
        bindings: state.takeHomeCompensationBindings,
      };
    },
    storageKey,
  );
  assert.deepEqual(stateAfterDismissal, { plans: [], bindings: [] });

  const acceptedConfirmation = new Promise((resolve) => {
    page.once("dialog", async (dialog) => {
      await dialog.accept();
      resolve();
    });
  });
  await savePreview.click();
  await waitForWrites(page);
  await acceptedConfirmation;
  await page
    .getByText("詳細計算設定（保存済みの値・例外設定）", { exact: true })
    .waitFor();
  const persistedTakeHomeState = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      return {
        plans: state.takeHomePlans,
        bindings: state.takeHomeCompensationBindings,
        policies: state.budgetIncomePolicies,
      };
    },
    storageKey,
  );
  assert.equal(persistedTakeHomeState.plans.length, 1);
  assert.equal(persistedTakeHomeState.bindings.length, 1);
  assert.equal(
    persistedTakeHomeState.bindings[0].takeHomePlanId,
    persistedTakeHomeState.plans[0].id,
  );
  assert.equal(
    persistedTakeHomeState.bindings[0].payrollPlanId,
    savedPayroll.id,
  );
  assert.equal(
    persistedTakeHomeState.plans[0].employment.employmentInsuranceCategory,
    "general",
  );
  assert.equal(
    persistedTakeHomeState.plans[0].socialInsurance.employerPrefecture,
    "JP-13",
  );
  assert.deepEqual(persistedTakeHomeState.policies, [
    { targetId: "budget-income-self", mode: "auto-take-home" },
    { targetId: "budget-income-partner", mode: "auto-take-home" },
  ]);
  const advanced = page.locator("details.take-home-details");
  assert.equal(await advanced.getAttribute("open"), null);
  await advanced.locator(":scope > summary").click();
  await waitForWrites(page);
  const payrollBinding = page.getByLabel("給与情報の入力元");
  assert.equal(await payrollBinding.inputValue(), savedPayroll.id);
  const monthlySalary = advanced.getByLabel("月額課税給与", { exact: true });
  const editedSalary = Number(await monthlySalary.inputValue()) + 1;
  await monthlySalary.fill(String(editedSalary));
  await monthlySalary.press("Tab");
  const savedAdvancedSalary = await evaluateAfterWrites(
    page,
    (key) =>
      JSON.parse(globalThis.portableStateBytes(key)).takeHomePlans[0]
        .compensation.monthlyTaxableSalaryYen,
    storageKey,
  );
  assert.equal(savedAdvancedSalary, editedSalary);
  const salaryGroup = advanced.locator(
    '[data-numeric-key="take-home-monthly-salary"]',
  );
  const salaryPlus = salaryGroup.locator('[data-numeric-direction="1"]');
  const salaryMinus = salaryGroup.locator('[data-numeric-direction="-1"]');
  const numericAnnouncement = page.locator(".app-shell + .numeric-sr-only");
  const savedSalary = () =>
    evaluateAfterWrites(
      page,
      (key) =>
        JSON.parse(globalThis.portableStateBytes(key)).takeHomePlans[0]
          .compensation.monthlyTaxableSalaryYen,
      storageKey,
    );
  await salaryPlus.press("Enter");
  assert.equal(await savedSalary(), editedSalary + 1);
  await assertContains(numericAnnouncement, "円／月");
  assert.equal(await advanced.getAttribute("open"), "");
  assert.equal(
    await salaryPlus.evaluate((e) => e === globalThis.document.activeElement),
    true,
  );
  await salaryMinus.press("Space");
  assert.equal(await savedSalary(), editedSalary);

  await salaryGroup.evaluate((group) => {
    const proto = globalThis.IDBObjectStore.prototype;
    const write = proto.put;
    proto.put = function (...args) {
      if (this.name === "ledger") {
        proto.put = write;
        throw new Error("Synthetic save failure");
      }
      return write.apply(this, args);
    };
    const plus = group.querySelector('[data-numeric-direction="1"]');
    plus.click();
    plus.click();
  });
  assert.equal(await savedSalary(), editedSalary);
  await assertContains(page.locator(".form-error"), "Synthetic save failure");
  assert.equal(await numericAnnouncement.textContent(), "");
  const holdNumericWriteLock = () =>
    page.evaluate(
      () =>
        new Promise((ready) => {
          void globalThis.navigator.locks.request(
            "personal-finance-planner:file-write:v1",
            () =>
              new Promise((release) => {
                globalThis.releaseNumericTestLock = release;
                ready();
              }),
          );
        }),
    );
  const releaseNumericWriteLock = () =>
    page.evaluate(() => globalThis.releaseNumericTestLock());
  await holdNumericWriteLock();
  try {
    await salaryPlus.click();
    await page
      .locator(".form-error")
      .filter({ hasText: "別の操作で保存中" })
      .waitFor({ timeout: 5000 });
    assert.equal(await numericAnnouncement.textContent(), "");
  } finally {
    await releaseNumericWriteLock();
  }
  assert.equal(await savedSalary(), editedSalary);

  await holdNumericWriteLock();
  const commuteInput = advanced.getByLabel("月額非課税通勤手当", {
    exact: true,
  });
  const originalCommute = await commuteInput.inputValue();
  try {
    await monthlySalary.fill(String(editedSalary + 1));
    await monthlySalary.press("Tab");
    await commuteInput.fill(String(Number(originalCommute) + 1));
    await commuteInput.press("Tab");
  } finally {
    await releaseNumericWriteLock();
  }
  assert.equal(await savedSalary(), editedSalary + 1);
  await assertContains(page.locator(".form-error"), "保存内容が変更されました");
  assert.equal(await commuteInput.inputValue(), originalCommute);
  await monthlySalary.fill(String(editedSalary));
  await monthlySalary.press("Tab");
  assert.equal(await savedSalary(), editedSalary);

  // TASK-054: enumerate each visible form branch and compare DOM keys and units
  // against the code ledger, including the repeated month and bonus instances.
  const beforeLedgerProbe = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  const assertLedger = async (scope, expected) => {
    const actual = await scope
      .locator(".numeric-control")
      .evaluateAll((groups) =>
        groups.map((group) => ({
          key: group.dataset.numericKey,
          instance: group.dataset.numericInstance,
          mode: group.dataset.numericMode,
          unit: group.querySelector(".numeric-control-row .numeric-unit")
            ?.textContent,
        })),
      );
    assert.deepEqual(
      actual.map((field) => field.key).sort(),
      [...expected].sort(),
    );
    assert.equal(
      new Set(
        actual.map((field) => JSON.stringify([field.key, field.instance])),
      ).size,
      actual.length,
    );
    for (const field of actual) {
      assert.ok(Object.hasOwn(numericFields, field.key));
      assert.equal(field.unit, numericFields[field.key].unit);
      assert.equal(field.mode, numericFields[field.key].save);
    }
  };
  const stableFields = [
    "take-home-other-statutory",
    "take-home-other-income",
    "take-home-ideco",
  ];
  await assertLedger(advanced, [
    ...stableFields,
    "take-home-monthly-salary",
    "take-home-monthly-commute",
    "take-home-bonus",
    "take-home-bonus",
    "take-home-prior-health-bonus",
    "take-home-monthly-remuneration",
  ]);
  await advanced.getByLabel("年収入力を使用", { exact: true }).check();
  await waitForWrites(page);
  await advanced
    .getByLabel("標準報酬の入力方法")
    .selectOption("exact-standard-remuneration");
  await waitForWrites(page);
  const wageFields = Array.from(
    { length: 12 },
    () => "take-home-employment-wage",
  );
  await assertLedger(advanced, [
    ...stableFields,
    ...wageFields,
    "take-home-annual-salary",
    "take-home-annual-commute",
    "take-home-bonus",
    "take-home-bonus",
    "take-home-prior-health-bonus",
    "take-home-standard-remuneration",
  ]);
  await advanced.getByLabel("社会保険計算方法").selectOption("manual");
  await waitForWrites(page);
  await advanced.getByLabel("通知書で上書き", { exact: true }).check();
  await waitForWrites(page);
  const addBonus = advanced.getByRole("button", {
    name: "賞与を追加",
    exact: true,
  });
  await addBonus.click();
  await waitForWrites(page);
  await assertLedger(advanced, [
    ...stableFields,
    ...wageFields,
    "take-home-annual-salary",
    "take-home-annual-commute",
    "take-home-monthly-remuneration",
    "take-home-assessment-year",
    "take-home-resident-tax",
    "take-home-annualHealthInsuranceYen",
    "take-home-annualCareInsuranceYen",
    "take-home-annualAdditionalInsuranceYen",
    "take-home-annualPensionYen",
    "take-home-annualEmploymentInsuranceYen",
    "take-home-bonus",
    "take-home-bonus",
    "take-home-bonus",
  ]);

  const health = advanced.locator(
    '[data-numeric-key="take-home-annualHealthInsuranceYen"]',
  );
  const healthInput = health.locator("input");
  const healthPlus = health.locator('[data-numeric-direction="1"]');
  const storedHealth = () =>
    evaluateAfterWrites(
      page,
      (key) =>
        JSON.parse(globalThis.portableStateBytes(key)).takeHomePlans[0]
          .socialInsurance.manual.annualHealthInsuranceYen,
      storageKey,
    );
  assert.equal(await storedHealth(), null);
  await healthPlus.click();
  await assertContains(health, "継承値は増減できません");
  assert.equal(await storedHealth(), null);
  const beforeInvalidHealth = await readRaw(page, storageKey);
  assert.ok(beforeInvalidHealth);
  for (const invalid of ["100.000000000000001", "1e-400", "9007199254740992"]) {
    await healthInput.fill(invalid);
    await healthInput.press("Tab");
    await waitForWrites(page);
    assert.equal(await readRaw(page, storageKey), beforeInvalidHealth);
    assert.equal(await healthInput.inputValue(), invalid);
    await assertContains(health.locator("..").getByRole("alert"), "整数で入力");
  }
  await healthInput.fill("2.5e2");
  await healthInput.press("Tab");
  assert.equal(await storedHealth(), 250);
  assert.equal(await health.locator("..").getByRole("alert").count(), 0);
  await healthInput.fill("100");
  await healthInput.press("Tab");
  assert.equal(await storedHealth(), 100);
  // TASK-164: a cleared amount is unconfirmed, not 0 yen; 0 yen is typed.
  await healthInput.fill("");
  await healthInput.press("Tab");
  assert.equal(await storedHealth(), null);
  await healthInput.fill("0");
  await healthInput.press("Tab");
  assert.equal(await storedHealth(), 0);
  await healthPlus.press("Enter");
  assert.equal(await storedHealth(), 1);
  const bonusGroups = advanced.locator('[data-numeric-key="take-home-bonus"]');
  const retainedBonusInstance = await bonusGroups
    .nth(2)
    .getAttribute("data-numeric-instance");
  const bonusesBefore = await evaluateAfterWrites(
    page,
    (key) =>
      JSON.parse(globalThis.portableStateBytes(key)).takeHomePlans[0]
        .compensation.bonuses,
    storageKey,
  );
  await advanced
    .getByRole("button", { name: "削除", exact: true })
    .first()
    .click();
  await waitForWrites(page);
  await advanced
    .getByRole("button", { name: "削除", exact: true })
    .first()
    .click();
  await waitForWrites(page);
  assert.equal(
    await bonusGroups.getAttribute("data-numeric-instance"),
    retainedBonusInstance,
  );
  await bonusGroups.locator('[data-numeric-direction="1"]').evaluate((plus) => {
    plus.click();
    plus.click();
  });
  const bonusesAfter = await evaluateAfterWrites(
    page,
    (key) =>
      JSON.parse(globalThis.portableStateBytes(key)).takeHomePlans[0]
        .compensation.bonuses,
    storageKey,
  );
  assert.deepEqual(bonusesAfter, [
    { ...bonusesBefore[2], grossYen: bonusesBefore[2].grossYen + 1 },
  ]);
  for (const width of [320, 360, 375, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const plus = bonusGroups.locator('[data-numeric-direction="1"]');
    const rect = await plus.boundingBox();
    assert.ok(rect && rect.height >= 44 && rect.width >= 44);
    await plus.focus();
    assert.equal(
      await plus.evaluate((el) => el === globalThis.document.activeElement),
      true,
    );
  }
  await evaluateAfterWrites(
    page,
    ({ key, bytes }) => globalThis.seedPortableState(key, bytes),
    { key: storageKey, bytes: beforeLedgerProbe },
  );
  await page.reload({ waitUntil: "load" });
  await advanced.locator(":scope > summary").click();

  assert.equal(await advanced.getAttribute("open"), "");
  assert.equal(await monthlySalary.inputValue(), String(editedSalary));
  await advanced.locator(":scope > summary").click();
  assert.equal(await advanced.getAttribute("open"), null);
  await advanced.locator(":scope > summary").click();
  assert.equal(await advanced.getAttribute("open"), "");
  const persistedAverageMonthly = await page
    .getByTestId("take-home-result-average-monthly")
    .locator("strong")
    .textContent();
  assert.match(persistedAverageMonthly ?? "", /^[\d,]+円$/u);
  await page.reload({ waitUntil: "load" });
  await page
    .locator(".take-home-result.status-complete")
    .getByRole("heading", { name: "概算結果", exact: true })
    .waitFor();
  assert.equal(await advanced.getAttribute("open"), null);
  const stateAfterPersistenceReload = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      return {
        planCount: state.takeHomePlans.length,
        bindingCount: state.takeHomeCompensationBindings.length,
      };
    },
    storageKey,
  );
  assert.deepEqual(stateAfterPersistenceReload, {
    planCount: 1,
    bindingCount: 1,
  });
  assert.equal(await bonusTreatment.inputValue(), "ordinary");
  await bonusTreatment.selectOption("unknown-or-mixed");
  await waitForWrites(page);
  await page
    .locator(".take-home-result.status-incomplete")
    .getByRole("heading", { name: "未計算", exact: true })
    .waitFor();
  await assertContains(
    page.getByTestId("take-home-result-average-monthly"),
    "未計算",
  );
  await bonusTreatment.selectOption("ordinary");
  await waitForWrites(page);
  await page
    .locator(".take-home-result.status-complete")
    .getByRole("heading", { name: "概算結果", exact: true })
    .waitFor();

  await page.getByRole("link", { name: "家計簿", exact: true }).click();
  await waitForWrites(page);
  assert.equal(
    await page.getByLabel("本人手取りの連携方法").inputValue(),
    "auto-take-home",
  );
  await assertContains(
    page.getByTestId("household-income"),
    persistedAverageMonthly,
  );
  await page.getByLabel("本人手取りの連携方法").selectOption("legacy");
  await waitForWrites(page);
  await page.getByLabel("相手手取りの連携方法").selectOption("legacy");
  await waitForWrites(page);

  // TASK-019 IR-01: exercise the real explicit-link route.  The persisted
  // plan intentionally keeps resident tax unsupported-uncomputed; the
  // current context estimate must still be linkable, survive a temporary
  // manual-tax edit, and be safely unlinkable after manual mode is turned off.
  await page.getByRole("link", { name: "手取り計算" }).click();
  await waitForWrites(page);
  await page.waitForURL(`${standaloneUrl}#/take-home`);
  await page
    .locator(".take-home-result.status-complete")
    .getByRole("heading", { name: "概算結果", exact: true })
    .waitFor();
  await page.locator("details.take-home-details > summary").click();
  await waitForWrites(page);
  await page.getByRole("button", { name: "連携元の指定" }).click();
  await waitForWrites(page);
  const explicitLinkState = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      return {
        sourceId: state.links.find(
          (candidate) =>
            candidate.targetId === "budget-income-self" && candidate.active,
        )?.sourceId,
        planId: state.takeHomePlans[0]?.id,
      };
    },
    storageKey,
  );
  assert.equal(explicitLinkState.sourceId, explicitLinkState.planId);

  assert.equal(await advanced.getAttribute("open"), "");
  await page.getByLabel("通知書で上書き").check();
  await waitForWrites(page);
  assert.equal(await advanced.getAttribute("open"), "");
  assert.equal(
    await page.getByLabel("住民税の年度", { exact: true }).inputValue(),
    "2026",
  );
  await page.getByLabel("住民税年額", { exact: true }).fill("1");
  await page.getByLabel("住民税年額", { exact: true }).press("Tab");
  await waitForWrites(page);
  await page
    .locator(".take-home-result.status-complete")
    .getByRole("heading", { name: "概算結果", exact: true })
    .waitFor();
  assert.equal(await advanced.getAttribute("open"), "");
  await page.getByLabel("自動概算", { exact: true }).check();
  await waitForWrites(page);
  await page
    .locator(".take-home-result.status-complete")
    .getByRole("heading", { name: "概算結果", exact: true })
    .waitFor();
  await assertContains(
    page.locator("main"),
    "住民税: 2026年支払額を概算（前年相当）",
  );
  assert.equal(await advanced.getAttribute("open"), "");
  await page.getByRole("button", { name: "家計連携を解除" }).click();
  await waitForWrites(page);
  const explicitUnlinkState = await evaluateAfterWrites(
    page,
    (key) => {
      const state = JSON.parse(globalThis.portableStateBytes(key));
      return {
        activeLinkCount: state.links.filter(
          (candidate) =>
            candidate.targetId === "budget-income-self" && candidate.active,
        ).length,
        manualYen: state.incomeTargets.find(
          (candidate) => candidate.id === "budget-income-self",
        )?.manualYen,
      };
    },
    storageKey,
  );
  assert.equal(explicitUnlinkState.activeLinkCount, 0);
  assert.equal(
    `${Number(explicitUnlinkState.manualYen).toLocaleString("ja-JP")}円`,
    persistedAverageMonthly,
  );

  await page.getByRole("link", { name: "家計簿", exact: true }).click();
  await waitForWrites(page);
  assert.equal(
    await page.getByLabel("本人手取りの連携方法").inputValue(),
    "legacy",
  );
  assert.equal(
    await page.getByLabel("本人の月間手取り", { exact: true }).inputValue(),
    String(explicitUnlinkState.manualYen),
  );

  await page.getByLabel("本人の月間手取り", { exact: true }).fill("300000");
  await page.getByLabel("同棲モード").check();
  await waitForWrites(page);
  await page.getByLabel("相手の月間手取り", { exact: true }).fill("200000");

  const globalShare = page.locator('[data-numeric-key="budget-global-share"]');
  const shareInput = globalShare.locator("input");
  await shareInput.fill("2.35");
  await shareInput.press("Tab");
  await globalShare.locator('[data-numeric-direction="1"]').click();
  assert.equal(await shareInput.inputValue(), "2.45");

  await page.getByLabel("本人の既定負担割合（%）", { exact: true }).fill("60");
  await page.getByRole("button", { name: "世帯設定を保存" }).click();
  await waitForWrites(page);

  await page.getByLabel("カテゴリ名").fill("生活費");
  await page.getByLabel("カテゴリ説明").fill("毎月の生活費");
  await page.getByRole("button", { name: "カテゴリを追加" }).click();
  await waitForWrites(page);

  await addExpense(page, {
    purpose: "家賃",
    amount: 100_000,
    cycle: 1,
    unit: "month",
    occurrences: 1,
    scope: "shared",
  });
  await addExpense(page, {
    purpose: "日用品",
    amount: 4_500,
    cycle: 2,
    unit: "month",
    occurrences: 1,
    scope: "self",
  });

  await addExpense(page, {
    purpose: "昼食",
    amount: 500,
    cycle: 1,
    unit: "week",
    occurrences: 3,
    scope: "self",
  });

  const search = page.getByLabel("用途検索");
  await search.click();
  await waitForWrites(page);
  await page.keyboard.type("昼食");
  assert.equal(await search.inputValue(), "昼食");
  assert.equal(
    await search.evaluate(
      (element) => element === element.ownerDocument.activeElement,
    ),
    true,
  );
  const expenseList = page.locator(".expense-list");
  await expenseList
    .getByRole("heading", { name: "昼食", exact: true })
    .waitFor();
  assert.equal(await expenseList.getByRole("heading", { level: 4 }).count(), 1);
  await page.keyboard.press("Backspace");
  assert.equal(await search.inputValue(), "昼");
  assert.equal(
    await search.evaluate(
      (element) => element === element.ownerDocument.activeElement,
    ),
    true,
  );
  await page.keyboard.type("食");
  assert.equal(await search.inputValue(), "昼食");
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Backspace");
  assert.equal(await search.inputValue(), "");

  await assertContains(page.getByTestId("household-income"), "500,000円");
  await assertContains(page.getByTestId("household-expense"), "108,772円");
  await assertContains(page.getByTestId("household-remaining"), "391,228円");
  await assertContains(page.getByTestId("self-summary"), "負担額 68,772円");
  await assertContains(page.getByTestId("partner-summary"), "負担額 40,000円");
  await page.getByText("2か月あたり1回", { exact: false }).waitFor();
  await page.getByText("月換算：2,250円", { exact: true }).waitFor();
  await page.getByText("月換算：6,522円", { exact: true }).waitFor();

  const categoryCard = page.locator("article.entity-card").filter({
    has: page.getByRole("heading", { name: "生活費", exact: true }),
  });
  await categoryCard.getByText("編集", { exact: true }).click();
  await auditNumericInputs(page, expandedKeys);
  await waitForWrites(page);
  await categoryCard
    .getByLabel("生活費カテゴリ負担設定")
    .selectOption("custom");
  await waitForWrites(page);
  await categoryCard
    .getByLabel("生活費カテゴリ本人割合（%）", { exact: true })
    .fill("70");
  await categoryCard
    .getByRole("button", { name: "カテゴリ編集を保存" })
    .click();
  await waitForWrites(page);
  await assertContains(page.getByTestId("self-summary"), "負担額 78,772円");

  const rentCard = page
    .locator("article.entity-card")
    .filter({ has: page.getByRole("heading", { name: "家賃", exact: true }) });
  await rentCard.getByText("編集", { exact: true }).click();
  await auditNumericInputs(page, expandedKeys);
  await waitForWrites(page);
  await rentCard.getByLabel("費目負担設定").selectOption("custom");
  await waitForWrites(page);
  await rentCard.getByLabel("費目本人割合（%）", { exact: true }).fill("80");
  await rentCard.getByRole("button", { name: "費目編集を保存" }).click();
  await waitForWrites(page);
  await assertContains(page.getByTestId("self-summary"), "負担額 88,772円");

  await page.getByRole("button", { name: "日用品を無効化" }).click();
  await waitForWrites(page);
  await assertContains(page.getByTestId("household-expense"), "106,522円");
  await page.getByRole("button", { name: "日用品を有効化" }).click();
  await waitForWrites(page);
  await assertContains(page.getByTestId("household-expense"), "108,772円");

  await page.getByLabel("簡易集計").check();
  await waitForWrites(page);
  await page.getByLabel("月間世帯生活費", { exact: true }).fill("50000");
  await page.getByRole("button", { name: "簡易生活費を保存" }).click();
  await waitForWrites(page);
  await assertContains(page.getByTestId("household-expense"), "50,000円");
  const simpleExpense = page.getByLabel("月間世帯生活費", { exact: true });
  const beforeInvalid = await readRaw(page, storageKey);
  assert.ok(beforeInvalid);
  for (const invalid of ["100.000000000000001", "1e-400", "9007199254740992"]) {
    await simpleExpense.fill(invalid);
    await page.getByRole("button", { name: "簡易生活費を保存" }).click();
    await waitForWrites(page);
    assert.equal(await readRaw(page, storageKey), beforeInvalid);
    assert.equal(await simpleExpense.inputValue(), invalid);
  }
  await simpleExpense.fill("2.5e2");
  await page.getByRole("button", { name: "簡易生活費を保存" }).click();
  await waitForWrites(page);
  await assertContains(page.getByTestId("household-expense"), "250円");
  await simpleExpense.fill("50000");
  await page.getByRole("button", { name: "簡易生活費を保存" }).click();
  await waitForWrites(page);
  await page.getByLabel("詳細集計").check();
  await waitForWrites(page);
  await assertContains(page.getByTestId("household-expense"), "108,772円");
  await page.getByRole("heading", { name: "家賃", exact: true }).waitFor();

  const savedBeforeReload = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  assert.ok(savedBeforeReload, "application state was not saved to IndexedDB");
  assert.equal(JSON.parse(savedBeforeReload).schemaVersion, 10);
  await page.reload({ waitUntil: "load" });
  await page.getByRole("heading", { level: 2, name: "家計簿" }).waitFor();
  await assertContains(page.getByTestId("household-expense"), "108,772円");
  const savedAfterReload = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  assert.equal(savedAfterReload, savedBeforeReload);

  const portableV8Bytes = await evaluateAfterWrites(
    page,
    ({ currentKey, previousKey }) => {
      const current = JSON.parse(globalThis.portableStateBytes(currentKey));
      current.schemaVersion = 8;
      for (const plan of current.takeHomePlans)
        delete plan.bonusInsuranceConfirmation;
      for (const payrollPlan of current.payrollPlans) {
        delete payrollPlan.commutingFuelEstimate;
        delete payrollPlan.commutingAllowanceMode;
        delete payrollPlan.nonTaxableCommutingAllowanceYenPerWorkday;
      }
      const bytes = JSON.stringify(current);
      globalThis.localStorage.setItem(previousKey, bytes);
      globalThis.localStorage.removeItem(currentKey);
      return bytes;
    },
    { currentKey: storageKey, previousKey: schemaVersion8StorageKey },
  );
  await resetForLegacy(page, standaloneUrl + "#/budget");
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      schemaVersion8StorageKey,
    ),
    portableV8Bytes,
  );
  await confirmHandoff(page);
  const migratedV10 = JSON.parse(await readEffective(page, storageKey));
  assert.equal(migratedV10.schemaVersion, 10);
  assert.deepEqual(migratedV10.payrollPlans[0].commutingFuelEstimate, {
    averageWorkdaysPerMonthTenths: null,
    roundTripDistanceKmTenths: null,
    fuelEfficiencyKmPerLiterTenths: null,
    gasolinePriceYenPerLiter: null,
  });
  assert.equal(
    migratedV10.payrollPlans[0].commutingAllowanceMode,
    "legacy-monthly",
  );
  assert.equal(
    migratedV10.payrollPlans[0].nonTaxableCommutingAllowanceYenPerWorkday,
    800,
  );
  assert.equal(
    migratedV10.takeHomePlans[0].bonusInsuranceConfirmation,
    undefined,
  );
  await page.getByRole("link", { name: "手取り計算" }).click();
  await waitForWrites(page);
  await page
    .locator(".take-home-result.status-incomplete")
    .getByRole("heading", { name: "未計算", exact: true })
    .waitFor();
  assert.equal(await bonusTreatment.inputValue(), "");
  await bonusTreatment.selectOption("ordinary");
  await waitForWrites(page);
  await page
    .locator(".take-home-result.status-complete")
    .getByRole("heading", { name: "概算結果", exact: true })
    .waitFor();

  await page.getByRole("link", { name: "総合サマリ" }).click();
  await waitForWrites(page);
  await page.waitForURL(`${standaloneUrl}#/overview`);
  await page.getByRole("heading", { name: "世帯サマリー" }).waitFor();
  await page.getByRole("heading", { name: "人物別サマリー" }).waitFor();
  await page.getByRole("heading", { name: "人物別資産形成" }).waitFor();
  await page.getByRole("heading", { name: "警告・前提" }).waitFor();
  await page.getByRole("heading", { name: "適用ルールと根拠" }).waitFor();
  await assertContains(page.getByTestId("overview-household"), "月間生活費");
  await assertContains(page.getByTestId("overview-household"), "月間NISA拠出");
  await assertContains(page.getByTestId("overview-household"), "月間iDeCo掛金");
  await assertContains(page.getByTestId("overview-household"), "月間投資額");
  await assertContains(page.getByTestId("overview-household"), "投資差引後");
  await assertContains(page.locator("table.overview-table").first(), "本人");
  await assertContains(page.locator("table.overview-table").first(), "相手");
  await assertContains(
    page.locator("table.overview-table").nth(1),
    "想定残高合計",
  );
  assert.equal(
    await page
      .locator(
        ".pipeline-overview input, .pipeline-overview button, .pipeline-overview select, [data-testid='overview-household'] input, [data-testid='overview-household'] button, [data-testid='overview-household'] select",
      )
      .count(),
    0,
  );
  const evidenceLinks = page.getByTestId("overview-rules").locator("a");
  assert.ok((await evidenceLinks.count()) > 0);
  for (const link of await evidenceLinks.all()) {
    assert.match(await link.getAttribute("href"), /^https:\/\//u);
  }
  const overviewWarningsBeforeReload = await page
    .getByTestId("overview-warnings")
    .innerText();
  const overviewBytesBeforeReload = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  await page.reload({ waitUntil: "load" });
  await page.getByRole("heading", { name: "世帯サマリー" }).waitFor();
  assert.equal(
    await page.getByTestId("overview-warnings").innerText(),
    overviewWarningsBeforeReload,
  );
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    ),
    overviewBytesBeforeReload,
  );

  const periodCases = [
    {
      name: "before-start",
      startMonth: "2026-09",
      targetMonth: "2026-12",
      expectedStatus: "iDeCo 未設定",
      expectedAmount: "0円",
    },
    {
      name: "start",
      startMonth: "2026-08",
      targetMonth: "2026-12",
      expectedStatus: "iDeCo 計算済み",
      expectedAmount: null,
    },
    {
      name: "target",
      startMonth: "2026-08",
      targetMonth: "2026-08",
      expectedStatus: "iDeCo 計算済み",
      expectedAmount: null,
    },
    {
      name: "after-end",
      startMonth: "2026-07",
      targetMonth: "2026-07",
      expectedStatus: "iDeCo 未設定",
      expectedAmount: "0円",
    },
  ];
  for (const periodCase of periodCases) {
    const periodBytes = await evaluateAfterWrites(
      page,
      ({ key, startMonth, targetMonth }) => {
        const bytes = globalThis.portableStateBytes(key);
        if (bytes === null) throw new Error("overview state is missing");
        const state = JSON.parse(bytes);
        const plan = state.idecoPlans.find(
          (candidate) =>
            candidate.memberId === "member-self" && candidate.active,
        );
        if (!plan) throw new Error("active self iDeCo plan is missing");
        plan.startMonth = startMonth;
        plan.projectionTarget = { type: "month", month: targetMonth };
        plan.taxContributionSnapshots = [];
        const updated = JSON.stringify(state);
        globalThis.seedPortableState(key, updated);
        return updated;
      },
      {
        key: storageKey,
        startMonth: periodCase.startMonth,
        targetMonth: periodCase.targetMonth,
      },
    );
    await page.reload({ waitUntil: "load" });
    await page.getByRole("heading", { name: "世帯サマリー" }).waitFor();
    await assertContains(
      page.getByRole("heading", { name: "人物別の計算状態" }).locator(".."),
      periodCase.expectedStatus,
    );
    const idecoCard = page.locator("article.summary-card").filter({
      has: page.getByRole("heading", { name: "月間iDeCo掛金" }),
    });
    if (periodCase.expectedAmount === null) {
      assert.notEqual(await idecoCard.locator("strong").innerText(), "0円");
    } else {
      assert.equal(
        await idecoCard.locator("strong").innerText(),
        periodCase.expectedAmount,
      );
      await assertContains(
        page.getByTestId("overview-warnings"),
        "iDeCoの状態はnot-configuredです。",
      );
    }
    assert.equal(
      await evaluateAfterWrites(
        page,
        (key) => globalThis.portableStateBytes(key),
        storageKey,
      ),
      periodBytes,
      `${periodCase.name} overview changed persisted bytes`,
    );
  }

  const maliciousName = '<img src=x onerror="globalThis.__overviewXss=1">';
  const maliciousBytes = await evaluateAfterWrites(
    page,
    ({ key, displayName }) => {
      const bytes = globalThis.portableStateBytes(key);
      if (bytes === null) throw new Error("overview state is missing");
      const state = JSON.parse(bytes);
      const self = state.members.find((member) => member.role === "self");
      if (!self) throw new Error("self member is missing");
      self.displayName = displayName;
      state.budget.mode = "simple";
      state.budget.simpleMonthlyExpenseYen = 9_000_000;
      const updated = JSON.stringify(state);
      globalThis.seedPortableState(key, updated);
      return updated;
    },
    { key: storageKey, displayName: maliciousName },
  );
  await page.reload({ waitUntil: "load" });
  await page.getByRole("heading", { name: "人物別サマリー" }).waitFor();
  const maliciousRow = page
    .locator("table.overview-table")
    .first()
    .locator("tr", {
      hasText: maliciousName,
    });
  await maliciousRow.getByText(maliciousName, { exact: true }).waitFor();
  assert.equal(await page.locator("main img").count(), 0);
  assert.equal(
    await evaluateAfterWrites(page, () => globalThis.__overviewXss),
    undefined,
  );
  assert.match(
    await maliciousRow.locator('td[data-label="投資差引後"]').innerText(),
    /^-/u,
  );
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    ),
    maliciousBytes,
  );

  await evaluateAfterWrites(
    page,
    ({ key, bytes }) => globalThis.seedPortableState(key, bytes),
    { key: storageKey, bytes: overviewBytesBeforeReload },
  );
  await page.reload({ waitUntil: "load" });
  await page.getByRole("heading", { name: "世帯サマリー" }).waitFor();
  await page.setViewportSize({ width: 360, height: 800 });
  const overviewViewport = await evaluateAfterWrites(page, () => {
    const { documentElement } = globalThis.document;
    const overflow = [...globalThis.document.querySelectorAll("main *")]
      .filter(
        (node) =>
          node.getBoundingClientRect().right > documentElement.clientWidth,
      )
      .slice(0, 12)
      .map((node) => node.tagName + "." + node.className);
    return {
      scroll: documentElement.scrollWidth,
      client: documentElement.clientWidth,
      overflow,
    };
  });
  assert.ok(
    overviewViewport.scroll <= overviewViewport.client,
    JSON.stringify(overviewViewport),
  );
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 800 });
    const entry = page.getByRole("link", { name: "返済計画", exact: true });
    await entry.waitFor();
    const amount = page
      .locator(".month-end-editor")
      .getByRole("spinbutton", { name: "金額（円）", exact: true })
      .first();
    const viewport = await amount.evaluate((input) => {
      const { clientWidth, scrollWidth } = input.ownerDocument.documentElement;
      return {
        clientWidth,
        scrollWidth,
        amountRight: input.getBoundingClientRect().right,
      };
    });
    assert.equal(viewport.clientWidth, width);
    assert.ok(
      viewport.scrollWidth <= width && viewport.amountRight <= width,
      `Repayment entry or month-end amount overflows: ${JSON.stringify(viewport)}`,
    );
    await entry.click();
    await page.getByRole("button", { name: "総合サマリーへ戻る" }).click();
    await entry.waitFor();
    console.log(
      `Repayment entry and month-end amount fit: viewport=${width}px, document=${viewport.scrollWidth}px`,
    );
  }
  await testRepaymentNumeric(page, expandedKeys);
  await testRepaymentRegularOverrides(page, () => readRaw(page, storageKey));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByRole("button", { name: "借入を追加", exact: true }).click();
  await auditNumericInputs(page, expandedKeys);
  const addedLoan = page.getByRole("group", { name: /^借入 \[/u });
  for (const width of [360, 375]) {
    await page.setViewportSize({ width, height: 800 });
    const viewport = await addedLoan.evaluate((loan) => {
      const { clientWidth, scrollWidth } = loan.ownerDocument.documentElement;
      const overflow = [...loan.querySelectorAll("legend, input, fieldset")]
        .filter((node) => {
          const { left, right } = node.getBoundingClientRect();
          return left < 0 || right > clientWidth;
        })
        .map((node) => node.tagName);
      return { clientWidth, scrollWidth, overflow };
    });
    assert.equal(viewport.clientWidth, width);
    assert.ok(
      viewport.scrollWidth <= width && viewport.overflow.length === 0,
      `Added month-end loan overflows: ${JSON.stringify(viewport)}`,
    );
    console.log(
      `Added month-end loan fits: viewport=${width}px, document=${viewport.scrollWidth}px`,
    );
  }
  await addedLoan
    .getByRole("button", { name: "この借入を下書きから外す" })
    .click();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByRole("link", { name: "家計簿", exact: true }).focus();
  assert.equal(
    await page
      .getByRole("link", { name: "家計簿", exact: true })
      .evaluate((element) => element === element.ownerDocument.activeElement),
    true,
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("link", { name: "家計簿", exact: true }).click();
  await waitForWrites(page);
  await page.waitForURL(`${standaloneUrl}#/budget`);

  const legacyLongName = "長".repeat(51);
  const legacyState = {
    schemaVersion: 1,
    activeRoute: "budget",
    members: [
      {
        id: "legacy-self",
        role: "self",
        displayName: "本人\r\n旧版",
        active: true,
      },
      {
        id: "legacy-partner",
        role: "partner",
        displayName: legacyLongName,
        active: true,
      },
    ],
    takeHomeInputs: [],
    incomeTargets: [
      { id: "legacy-income-self", memberId: "legacy-self", manualYen: 100_000 },
      {
        id: "legacy-income-partner",
        memberId: "legacy-partner",
        manualYen: 80_000,
      },
    ],
    links: [],
    livingExpenses: [
      {
        id: "legacy-expense",
        memberId: "legacy-self",
        kind: "living-expense",
        amountYen: 1_000,
      },
    ],
    contributionSources: [],
  };
  const legacyFixtureSessionKey =
    "personal-finance-planner:test:legacy-fixture";
  await evaluateAfterWrites(
    page,
    ({ fixtureKey, legacyKey, state }) => {
      globalThis.sessionStorage.setItem(
        fixtureKey,
        JSON.stringify({ legacyKey, state }),
      );
    },
    {
      fixtureKey: legacyFixtureSessionKey,
      legacyKey: legacyStorageKey,
      state: legacyState,
    },
  );
  await page.addInitScript(
    ({ fixtureKey, receiptKey, currentKey }) => {
      const fixtureBytes = globalThis.sessionStorage.getItem(fixtureKey);
      if (fixtureBytes === null) return;
      const fixture = JSON.parse(fixtureBytes);
      for (const key of Object.keys(globalThis.localStorage)) {
        if (key.startsWith("personal-finance-planner:state:v"))
          globalThis.localStorage.removeItem(key);
      }
      globalThis.localStorage.removeItem(currentKey);
      globalThis.localStorage.removeItem(receiptKey);
      globalThis.localStorage.setItem(
        fixture.legacyKey,
        JSON.stringify(fixture.state),
      );
      globalThis.sessionStorage.removeItem(fixtureKey);
    },
    {
      fixtureKey: legacyFixtureSessionKey,
      receiptKey: handoffKey,
      currentKey: storageKey,
    },
  );
  await resetForLegacy(page, standaloneUrl + "#/budget");
  await confirmHandoff(page);
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      legacyStorageKey,
    ),
    JSON.stringify(legacyState),
  );
  const legacySelfName = page.getByLabel("本人表示名");
  const legacyPartnerName = page.getByLabel("相手表示名");
  assert.equal(await legacySelfName.inputValue(), String.raw`本人\r\n旧版`);
  assert.equal(await legacyPartnerName.inputValue(), legacyLongName);
  await legacySelfName.fill(String.raw`本人\r\n旧版更新`);
  await legacyPartnerName.fill(`${legacyLongName}更新`);
  await page.getByLabel("本人の月間手取り", { exact: true }).fill("345678");
  await page.getByLabel("本人の既定負担割合（%）", { exact: true }).fill("64");
  await page.getByLabel("同棲モード").uncheck();
  await waitForWrites(page);
  await page.getByRole("button", { name: "世帯設定を保存" }).click();
  await waitForWrites(page);
  const legacyNamesAfterSave = await evaluateAfterWrites(
    page,
    (key) => {
      const bytes = globalThis.portableStateBytes(key);
      if (!bytes) throw new Error("migrated v4 state is missing");
      return JSON.parse(bytes).members.map((member) => member.displayName);
    },
    storageKey,
  );
  assert.deepEqual(legacyNamesAfterSave, [
    "本人\r\n旧版更新",
    `${legacyLongName}更新`,
  ]);
  await page.reload({ waitUntil: "load" });
  assert.equal(
    await page.getByLabel("本人表示名").inputValue(),
    String.raw`本人\r\n旧版更新`,
  );
  assert.equal(
    await page.getByLabel("相手表示名").inputValue(),
    `${legacyLongName}更新`,
  );
  const beforeInvalidBudgetNameEdit = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  await page.getByLabel("本人表示名").fill(" \n ");
  await page.getByRole("button", { name: "世帯設定を保存" }).click();
  await waitForWrites(page);
  assert.match(await page.getByRole("alert").innerText(), /self name/);
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    ),
    beforeInvalidBudgetNameEdit,
  );
  await page.getByRole("link", { name: "設定" }).click();
  await waitForWrites(page);
  await page.waitForURL(`${standaloneUrl}#/settings`);
  const settingsSelfName = page.getByLabel("本人の表示名");
  const settingsPartnerName = page.getByLabel("相手の表示名");
  assert.equal(
    settingsSelfName ? await settingsSelfName.inputValue() : "",
    String.raw`本人\r\n旧版更新`,
  );
  await settingsSelfName.fill(String.raw` 本人\n設定更新 `);
  await settingsSelfName
    .locator("xpath=ancestor::form")
    .getByRole("button", { name: "表示名を保存" })
    .click();
  await waitForWrites(page);
  await settingsPartnerName.fill(`${legacyLongName}${String.raw`\r`}更新`);
  await settingsPartnerName
    .locator("xpath=ancestor::form")
    .getByRole("button", { name: "表示名を保存" })
    .click();
  await waitForWrites(page);
  const explicitLegacyNames = await evaluateAfterWrites(
    page,
    (key) => {
      const bytes = globalThis.portableStateBytes(key);
      if (!bytes) throw new Error("edited v6 state is missing");
      return JSON.parse(bytes).members.map((member) => member.displayName);
    },
    storageKey,
  );
  assert.deepEqual(explicitLegacyNames, [
    " 本人\n設定更新 ",
    `${legacyLongName}\r更新`,
  ]);
  await page.reload({ waitUntil: "load" });
  assert.equal(
    await page.getByLabel("本人の表示名").inputValue(),
    String.raw` 本人\n設定更新 `,
  );
  assert.equal(
    await page.getByLabel("相手の表示名").inputValue(),
    `${legacyLongName}${String.raw`\r`}更新`,
  );
  const beforeInvalidDisplayNameEdit = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  await page.getByLabel("本人の表示名").fill(" \n ");
  await page
    .getByLabel("本人の表示名")
    .locator("xpath=ancestor::form")
    .getByRole("button", { name: "表示名を保存" })
    .click();
  await waitForWrites(page);
  assert.match(await page.getByRole("alert").innerText(), /displayName/);
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    ),
    beforeInvalidDisplayNameEdit,
  );

  const migratedV6Bytes = await evaluateAfterWrites(
    page,
    ({
      currentKey,
      previousKey,
      version8Key,
      receiptKey,
      v1Key,
      sourceBytes,
    }) => {
      const previous = JSON.parse(sourceBytes);
      for (const member of previous.members)
        if (member.role === "partner") member.active = false;
      previous.schemaVersion = 6;
      for (const plan of previous.takeHomePlans) {
        delete plan.bonusInsuranceConfirmation;
        if (plan.mode === "calculated") {
          // Keep this life-plan arithmetic fixture independent of automatic
          // bonus classification. Historical v6 accepts explicit premiums.
          plan.socialInsurance.mode = "manual";
          plan.socialInsurance.standardRemunerationMode = "manual-total";
          Object.assign(plan.socialInsurance.manual, {
            annualHealthInsuranceYen: 200_000,
            annualCareInsuranceYen: 0,
            annualAdditionalInsuranceYen: 3_000,
            annualPensionYen: 350_000,
            annualEmploymentInsuranceYen: 20_000,
          });
        }
      }
      delete previous.lifePlan;
      delete previous.payrollPlans;
      delete previous.takeHomeCompensationBindings;
      delete previous.budgetIncomePolicies;
      const bytes = JSON.stringify(previous);
      globalThis.localStorage.setItem(previousKey, bytes);
      globalThis.localStorage.removeItem(currentKey);
      globalThis.localStorage.removeItem(version8Key);
      globalThis.localStorage.removeItem(receiptKey);
      globalThis.localStorage.removeItem(v1Key);
      return bytes;
    },
    {
      currentKey: storageKey,
      previousKey: schemaVersion6StorageKey,
      version8Key: schemaVersion8StorageKey,
      receiptKey: handoffKey,
      v1Key: legacyStorageKey,
      sourceBytes: overviewBytesBeforeReload,
    },
  );
  await resetForLegacy(page, standaloneUrl + "#/overview");
  await confirmHandoff(page);
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      schemaVersion6StorageKey,
    ),
    migratedV6Bytes,
  );
  assert.equal(
    JSON.parse(await readEffective(page, storageKey)).schemaVersion,
    10,
  );

  await page.goto(`${standaloneUrl}#/life-plan`, { waitUntil: "load" });
  await page.waitForURL(`${standaloneUrl}#/overview`);
  await page
    .getByRole("heading", { level: 3, name: "将来資産シミュレーション" })
    .waitFor();
  await assertContains(
    page.getByTestId("life-plan-disclosure"),
    "将来の制度や運用成果を予測するものではありません",
  );
  for (const requiredDisclosure of [
    "開始時現預金は、保存した投影開始年の1月1日期首残高として使用します",
    "最初の投影行も完全な1暦年です",
    "経過月による按分は行いません",
    "ブラウザーの年越しでは、保存済みの基準日と開始年は変わりません",
  ]) {
    await assertContains(
      page.getByTestId("life-plan-disclosure"),
      requiredDisclosure,
    );
  }
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) =>
        JSON.parse(globalThis.portableStateBytes(key)).lifePlan
          .baseReferenceDate,
      storageKey,
    ),
    null,
  );
  await auditNumericInputs(page, expandedKeys);
  const lifePlanSettings = page.getByTestId("life-plan-settings-form");
  await lifePlanSettings.getByLabel("手残り計算の基準日").fill("2026-08-13");
  await lifePlanSettings
    .getByLabel("投影開始年（1月1日時点）", { exact: true })
    .fill("2027");
  await lifePlanSettings
    .getByLabel("開始年1月1日の現預金残高（円）", { exact: true })
    .fill("10000");
  await lifePlanSettings
    .getByLabel("投影年数（1～60年）", { exact: true })
    .fill("3");
  await lifePlanSettings.getByRole("button", { name: "設定を保存" }).click();
  await waitForWrites(page);

  let addLifeEvent = page.getByTestId("life-plan-add-event-form");
  await addLifeEvent.getByLabel("イベント名").fill("住宅購入");
  await addLifeEvent.getByLabel("種類").selectOption("expense");
  await waitForWrites(page);
  await addLifeEvent.getByLabel("開始年", { exact: true }).fill("2027");
  await addLifeEvent.getByLabel("終了年", { exact: true }).fill("2027");
  await addLifeEvent
    .getByLabel("年間金額（円）", { exact: true })
    .fill("900000000");
  await addLifeEvent.getByRole("button", { name: "イベントを追加" }).click();
  await waitForWrites(page);

  addLifeEvent = page.getByTestId("life-plan-add-event-form");
  await addLifeEvent.getByLabel("イベント名").fill("副収入");
  await addLifeEvent.getByLabel("種類").selectOption("income");
  await waitForWrites(page);
  await addLifeEvent.getByLabel("開始年", { exact: true }).fill("2028");
  await addLifeEvent.getByLabel("終了年", { exact: true }).fill("2029");
  await addLifeEvent
    .getByLabel("年間金額（円）", { exact: true })
    .fill("100000");
  await addLifeEvent.getByRole("button", { name: "イベントを追加" }).click();
  await waitForWrites(page);

  await assertContains(
    page.getByTestId("life-plan-result"),
    "2027年に現預金残高が初めてマイナス",
  );
  await assertContains(
    page.getByTestId("life-plan-result"),
    "負債は含まず、純資産ではありません",
  );
  for (const heading of ["年末現預金", "NISA", "iDeCo", "金融資産合計"]) {
    await page
      .getByTestId("life-plan-assets-table")
      .getByRole("columnheader", { name: heading, exact: true })
      .waitFor();
  }
  assert.equal(await page.locator("table.life-plan-table tbody tr").count(), 3);
  const housingCard = page
    .locator(".life-plan-event")
    .filter({ hasText: "住宅購入" });
  const housingEventId = await housingCard.getAttribute("data-event-id");
  assert.ok(housingEventId);
  const housingEventBeforeEdit = await evaluateAfterWrites(
    page,
    ({ key, eventId }) => {
      const bytes = globalThis.portableStateBytes(key);
      if (!bytes) return null;
      return (
        JSON.parse(bytes).lifePlan.events.find((item) => item.id === eventId) ??
        null
      );
    },
    { key: storageKey, eventId: housingEventId },
  );
  assert.ok(housingEventBeforeEdit);
  await housingCard.getByRole("button", { name: "編集", exact: true }).click();
  await waitForWrites(page);
  const housingEdit = page
    .locator(".life-plan-event")
    .filter({ hasText: "住宅購入" });
  await housingEdit.getByLabel("イベント名").fill("住宅購入（更新）");
  await housingEdit.getByRole("button", { name: "変更を保存" }).click();
  await waitForWrites(page);
  const updatedHousingCard = page
    .locator(".life-plan-event")
    .filter({ hasText: "住宅購入（更新）" });
  await updatedHousingCard
    .getByText("住宅購入（更新）", { exact: true })
    .waitFor();
  await updatedHousingCard
    .getByRole("button", { name: "編集", exact: true })
    .waitFor();
  assert.equal(
    await updatedHousingCard
      .getByRole("button", { name: "変更を保存" })
      .count(),
    0,
  );
  const incomeCard = page
    .locator(".life-plan-event")
    .filter({ hasText: "副収入" });
  await incomeCard.getByRole("button", { name: "無効にする" }).click();
  await waitForWrites(page);
  await assertContains(
    page.locator(".life-plan-event").filter({ hasText: "副収入" }),
    "無効",
  );
  const lifePlanBytesBeforeReload = await evaluateAfterWrites(
    page,
    (key) => globalThis.portableStateBytes(key),
    storageKey,
  );
  await page.reload({ waitUntil: "load" });
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    ),
    lifePlanBytesBeforeReload,
  );
  assert.deepEqual(
    await evaluateAfterWrites(
      page,
      ({ key, eventId }) => {
        const bytes = globalThis.portableStateBytes(key);
        if (!bytes) return null;
        return (
          JSON.parse(bytes).lifePlan.events.find(
            (item) => item.id === eventId,
          ) ?? null
        );
      },
      { key: storageKey, eventId: housingEventId },
    ),
    { ...housingEventBeforeEdit, name: "住宅購入（更新）" },
  );
  await page.setViewportSize({ width: 360, height: 800 });
  assert.equal(
    await evaluateAfterWrites(
      page,
      () =>
        globalThis.document.documentElement.scrollWidth <=
        globalThis.document.documentElement.clientWidth,
    ),
    true,
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("link", { name: "総合サマリ" }).click();
  await waitForWrites(page);
  await page.waitForURL(`${standaloneUrl}#/overview`);
  await page
    .locator(".life-plan-event")
    .filter({ hasText: "住宅購入（更新）" })
    .getByRole("button", { name: "削除" })
    .click();
  await waitForWrites(page);
  assert.equal(
    await page
      .locator(".life-plan-event")
      .filter({ hasText: "住宅購入（更新）" })
      .count(),
    0,
  );
  await page.getByRole("link", { name: "家計簿", exact: true }).click();
  await waitForWrites(page);
  await page.waitForURL(`${standaloneUrl}#/budget`);
  await page.waitForFunction(async (key) => {
    await globalThis.loadPortableFixture();
    const bytes = globalThis.portableStateBytes(key);
    if (!bytes) return false;
    try {
      return JSON.parse(bytes).activeRoute === "budget";
    } catch {
      return false;
    }
  }, storageKey);

  const overflowBytes = await evaluateAfterWrites(
    page,
    (key) => {
      const bytes = globalThis.portableStateBytes(key);
      if (!bytes) throw new Error("v4 state is missing");
      const state = JSON.parse(bytes);
      state.activeRoute = "budget";
      if (state.budget.categories.length === 0)
        state.budget.categories.push({
          id: "overflow-category",
          name: "範囲検証",
          description: "",
          shareMode: "inherit",
          sortOrder: 0,
          active: true,
        });
      const source = state.budget.items[0] ?? {
        id: "overflow-first",
        categoryId: state.budget.categories[0].id,
        purpose: "範囲検証費",
        kind: "living-expense",
        scope: "self",
        amountYen: 1,
        cycleValue: 1,
        cycleUnit: "month",
        occurrencesPerCycle: 1,
        shareMode: "inherit",
        source: { type: "manual" },
        memo: "",
        active: true,
      };
      state.budget.items = [
        { ...source, amountYen: Number.MAX_SAFE_INTEGER },
        { ...source, id: "overflow-second", amountYen: 1 },
      ];
      const overflow = JSON.stringify(state);
      globalThis.seedPortableState(key, overflow);
      return overflow;
    },
    storageKey,
  );
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    ),
    overflowBytes,
  );
  await page.reload({ waitUntil: "load" });
  await assertContains(
    page.getByTestId("calculation-status"),
    "計算範囲超過／未計算",
  );
  await page.getByLabel("並び替え").selectOption("monthly");
  await waitForWrites(page);
  await assertContains(
    page.getByTestId("calculation-status"),
    "計算範囲超過／未計算",
  );
  assert.equal(
    await evaluateAfterWrites(
      page,
      (key) => globalThis.portableStateBytes(key),
      storageKey,
    ),
    overflowBytes,
  );

  await page.setViewportSize({ width: 360, height: 800 });
  const viewportFits = await evaluateAfterWrites(
    page,
    () =>
      globalThis.document.documentElement.scrollWidth <=
      globalThis.document.documentElement.clientWidth,
  );
  assert.equal(viewportFits, true);
  await page.keyboard.press("Tab");
  await waitForWrites(page);
  assert.notEqual(
    await evaluateAfterWrites(
      page,
      () => globalThis.document.activeElement?.tagName,
    ),
    "BODY",
  );

  const expandedDefinitionKeys = Object.keys(numericFields).filter(
    (key) => !/^(payroll|take-home)-/u.test(key),
  );
  assert.deepEqual(
    expandedDefinitionKeys.filter((key) => !expandedKeys.has(key)),
    [],
  );
  console.log(
    "TASK-055 numeric input DOM audit exercised " +
      expandedKeys.size +
      " definition keys",
  );
  const evidence = await testFileHandoff(
    browser,
    temporaryDirectory,
    observeRuntimePage,
    launched.channel,
  );
  console.log(
    `TASK-037 file handoff and real-download restore passed: channel=${launched.channel}, browser=${browser.version()}, backup-sha256=${evidence.backupSha256}, automatic-backup-sha256=${evidence.handoffBackupDigest}.`,
  );
  await testTransactionalFile(
    temporaryDirectory,
    launched.channel,
    observeRuntimePage,
    evidence.legacyBytes,
  );
  await testWebAndPortableBoundary(browser, standaloneUrl, observeRuntimePage);
  await testMonthEndNumericLedger(browser, standaloneUrl, observeRuntimePage);
  const lateSaveContext = await browser.newContext({ offline: true });
  try {
    const monthEnd = await lateSaveContext.newPage();
    await observeRuntimePage(monthEnd);
    await expectRoute(monthEnd, standaloneUrl, "overview", "総合サマリ");
    await testMonthEndLateSave(monthEnd);
  } finally {
    await lateSaveContext.close();
  }
  await testMonthEndNarrowLayout(browser, standaloneUrl, observeRuntimePage);
  await testSocialInsurancePairRepair(
    browser,
    standaloneUrl,
    observeRuntimePage,
  );
  assert.deepEqual(consoleErrors, []);
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(unexpectedRequests, []);
  if (pinnedHtml !== undefined) {
    // Keep the additional fixture out of the existing browser test sequence.
    await proveBrowserHitAreaNegative(browser);
    await verifyPinnedFile(builtHtml, "root after test");
    await verifyPinnedFile(distHtml, "dist after test");
    for (const { file, label } of pinnedCopies) {
      await verifyPinnedFile(file, label + " after test");
    }
    console.log(
      "TASK-061 product inputs after test: root, dist, and " +
        pinnedCopies.length +
        " copies SHA-256=" +
        pinnedHtml,
    );
  }
  console.log(
    `Portable file:// browser test passed: channel=${launched.channel}, checks=TASK071-workplace-confirmation-and-annual-row-fail-closed-and-TASK053-advanced-details-and-TASK019-transient-no-write-confirm-cancel-atomic-persist-reload-explicit-link-manual-off-safe-unlink-plus-TASK018-TASK017-TASK016-regressions, routes=${routes.length}, payrollContext=self-current-year, payrollPrimaryResults=3, task019CurrentContext=passed, task019AutomaticPayrollBinding=passed, task019ExplicitLink=passed, task019BudgetAndOverviewDownstream=passed, task019Viewport=360px, unsupportedYear2027=zero-write, unsupportedBindingImport=blocked, userOverride=passed, compactChoices=${String(compactChoiceCount)}, legacyNames=lossless-explicit-edit, legacyLocalStorage=preserved, runtimeRequests=0, consoleErrors=0, pageErrors=0.`,
  );
} finally {
  await closeBrowser?.();
  const resolvedTmp = path.resolve(tmpdir());
  if (
    path.dirname(temporaryDirectory) === resolvedTmp &&
    path.basename(temporaryDirectory).startsWith("Personal Finance Planner")
  )
    await rm(temporaryDirectory, {
      recursive: true,
      force: true,
      maxRetries: 4,
    }).catch((error) =>
      console.warn("Could not remove isolated test directory:", error.message),
    );
}
