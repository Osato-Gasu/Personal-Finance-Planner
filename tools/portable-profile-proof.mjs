import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, realpath, stat, symlink } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const profileProofTimeoutMs = 3000;

function requireProof(condition, code) {
  if (!condition) throw new Error("portable profile proof: " + code);
}

function isDriveAbsolute(value) {
  return typeof value === "string" && /^[a-z]:[\\/]/iu.test(value);
}

async function directoryIdentity(value, code) {
  try {
    const canonical = await realpath(value);
    const info = await stat(canonical, { bigint: true });
    requireProof(info.isDirectory(), code);
    return { canonical, dev: info.dev, ino: info.ino };
  } catch {
    throw new Error("portable profile proof: " + code);
  }
}

export async function proveProfileAllocation(root, directory) {
  requireProof(
    isDriveAbsolute(root) && isDriveAbsolute(directory),
    "non-absolute allocation",
  );
  const relative = path.relative(root, directory);
  requireProof(
    relative !== "" &&
      relative !== ".." &&
      !relative.startsWith(".." + path.sep) &&
      !path.isAbsolute(relative),
    "allocation outside trial root",
  );
  const canonicalRoot = await realpath(root);
  const expected = path.join(canonicalRoot, relative);
  const actual = await directoryIdentity(directory, "allocation missing");
  requireProof(actual.canonical === expected, "allocation redirected");
  return path.join(expected, "Default");
}

export async function proveProfilePath(raw, expected) {
  requireProof(typeof raw === "string" && raw.trim() !== "", "blank path");
  requireProof(isDriveAbsolute(raw), "non-absolute path");
  const intended = await directoryIdentity(expected, "expected path missing");
  requireProof(intended.canonical === expected, "expected path redirected");
  const observed = await directoryIdentity(raw, "observed path missing");
  requireProof(
    observed.canonical === intended.canonical &&
      observed.dev === intended.dev &&
      observed.ino === intended.ino,
    "different profile",
  );
}

export function profileEndpoint(portFile) {
  const [port, socket, ...tail] = portFile.split(/\r?\n/u);
  if (
    !/^\d{1,5}$/u.test(port) ||
    +port <= 0 ||
    +port > 65535 ||
    !/^\/devtools\/browser\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(
      socket,
    ) ||
    tail.some(Boolean)
  )
    return null;
  return "ws://127.0.0.1:" + port + socket;
}

export async function waitForProfileEndpoint({
  read,
  isRunning,
  report,
  deadline,
  interval = 100,
  maxReads = 200,
}) {
  const reads = { missing: 0, busy: 0, incomplete: 0 };
  try {
    for (
      let i = 0;
      i < maxReads && globalThis.performance.now() < deadline;
      i++
    ) {
      requireProof(isRunning(), "browser exited before DevTools");
      let contents;
      try {
        contents = await read();
      } catch (error) {
        // Windows may briefly deny sharing while Chromium creates or writes
        // this exact file. Other errors are not part of startup readiness.
        if (error.code === "ENOENT") reads.missing++;
        else if (error.code === "EBUSY") reads.busy++;
        else throw error;
      }
      requireProof(isRunning(), "browser exited before DevTools");
      const remaining = deadline - globalThis.performance.now();
      if (remaining <= 0) break;
      if (contents !== undefined) {
        const endpoint = profileEndpoint(contents);
        if (endpoint) return endpoint;
        reads.incomplete++;
      }
      await delay(Math.min(interval, remaining));
    }
    throw new Error("portable profile proof: DevTools port file timeout");
  } finally {
    report(reads);
  }
}

export async function attestProfileEndpoint(endpoint, pid) {
  requireProof(Number.isSafeInteger(pid) && pid > 0, "missing process");
  const socket = new globalThis.WebSocket(endpoint);
  let timer;
  try {
    const processes = await new Promise((resolve, reject) => {
      const fail = () =>
        reject(new Error("portable profile proof: CDP unavailable"));
      timer = globalThis.setTimeout(fail, profileProofTimeoutMs);
      socket.addEventListener(
        "open",
        () => {
          socket.send(
            JSON.stringify({ id: 1, method: "SystemInfo.getProcessInfo" }),
          );
        },
        { once: true },
      );
      socket.addEventListener("close", fail, { once: true });
      socket.addEventListener("error", fail, { once: true });
      socket.addEventListener("message", ({ data }) => {
        try {
          const reply = JSON.parse(data);
          if (reply.id !== 1) return;
          resolve(reply.result?.processInfo);
        } catch {
          fail();
        }
      });
    });
    proveBrowserPid(processes, pid);
  } finally {
    globalThis.clearTimeout(timer);
    socket.close();
  }
}

export function proveBrowserPid(processes, pid) {
  const browser = Array.isArray(processes)
    ? processes.filter(({ type }) => type === "browser")
    : [];
  requireProof(
    browser.length === 1 && browser[0].id === pid,
    "different CDP process",
  );
}

export async function observeProfilePath(read, report, deadline) {
  do {
    const remaining = Math.ceil(deadline - globalThis.performance.now());
    requireProof(remaining > 0, "display timeout");
    const raw = await read(remaining);
    report(raw);
    requireProof(globalThis.performance.now() < deadline, "display timeout");
    requireProof(typeof raw === "string", "invalid display value");
    if (raw.trim() !== "") return raw;
    await delay(Math.min(25, remaining));
  } while (globalThis.performance.now() < deadline);
  throw new Error("portable profile proof: display timeout");
}

// Preserve empty/whitespace values exactly. Replace only the part that can
// contain the checkout path or Windows account name, never log it in CI.
export function profilePathEvidence(raw, trial) {
  if (typeof raw !== "string") return { type: typeof raw };
  if (!raw.trim()) return { raw, absolute: false };
  const parts = raw.split(/[\\/]/u);
  const tail = parts.slice(-2);
  const insideTrial =
    tail[0]?.toLowerCase() === trial.toLowerCase() &&
    tail[1]?.toLowerCase() === "default";
  return {
    raw: insideTrial
      ? "<isolated>/" + raw.slice(raw.length - tail.join("/").length)
      : "<redacted>",
    sha256: createHash("sha256").update(raw).digest("hex"),
    absolute: isDriveAbsolute(raw),
  };
}

export async function runProfileControls(root, launch) {
  const allowed = path.join(root, "task059-controls");
  const caseA = path.join(allowed, "control-a");
  const caseB = path.join(allowed, "control-b");
  const outside = path.join(root, "task059-outside");
  await mkdir(allowed);
  await mkdir(path.join(outside, "Default"), { recursive: true });

  let a;
  let b;
  const passed = [];
  const rejects = async (name, operation, reason) => {
    await assert.rejects(operation, reason);
    passed.push(name);
  };
  try {
    a = await launch(caseA);
    b = await launch(caseB);
    const expected = await proveProfileAllocation(allowed, caseA);
    await proveProfilePath(expected, expected);
    passed.push("native");
    const alternate = expected.replaceAll("\\", "/");
    assert.notEqual(alternate, expected);
    await proveProfilePath(alternate, expected);
    passed.push("same-directory-alternate-separators");

    await rejects("empty", () => proveProfilePath("", expected), /blank path/u);
    await rejects(
      "whitespace",
      () => proveProfilePath(" \t", expected),
      /blank path/u,
    );
    await rejects(
      "relative",
      () => proveProfilePath("Default", expected),
      /non-absolute path/u,
    );
    await rejects(
      "missing",
      () => proveProfilePath(path.join(allowed, "missing"), expected),
      /observed path missing/u,
    );
    await rejects(
      "checkout",
      () => proveProfilePath(path.resolve(import.meta.dirname, ".."), expected),
      /different profile/u,
    );
    await rejects(
      "other-trial",
      () => proveProfilePath(path.join(caseB, "Default"), expected),
      /different profile/u,
    );
    await rejects(
      "other-cdp",
      () => attestProfileEndpoint(b.endpoint, a.pid),
      /different CDP process/u,
    );
    // Both sessions remain usable. No state-changing CDP command was sent
    // through the intentionally wrong endpoint during rejection.
    await attestProfileEndpoint(a.endpoint, a.pid);
    await attestProfileEndpoint(b.endpoint, b.pid);

    const redirected = path.join(allowed, "redirected");
    await symlink(outside, redirected, "junction");
    await rejects(
      "allocation-junction",
      () => proveProfileAllocation(allowed, redirected),
      /allocation redirected/u,
    );
    await rejects(
      "observation-junction",
      () => proveProfilePath(path.join(redirected, "Default"), expected),
      /different profile/u,
    );
    const wrongDefault = path.join(allowed, "wrong-default");
    await mkdir(wrongDefault);
    await symlink(
      path.join(outside, "Default"),
      path.join(wrongDefault, "Default"),
      "junction",
    );
    const wrongExpected = await proveProfileAllocation(allowed, wrongDefault);
    await rejects(
      "default-junction",
      () => proveProfilePath(wrongExpected, wrongExpected),
      /expected path redirected/u,
    );

    const observed = [];
    const values = ["", expected];
    const settled = await observeProfilePath(
      async () => values.shift(),
      (value) => observed.push(value),
      globalThis.performance.now() + 1000,
    );
    assert.equal(settled, expected);
    assert.deepEqual(observed, ["", expected]);
    await proveProfilePath(settled, expected);
    passed.push("same-connection-display-ready");

    let reads = 0;
    const wrong = await observeProfilePath(
      async () => {
        reads++;
        return path.join(caseB, "Default");
      },
      () => {},
      globalThis.performance.now() + 1000,
    );
    await rejects(
      "nonempty-mismatch-not-retried",
      () => proveProfilePath(wrong, expected),
      /different profile/u,
    );
    assert.equal(reads, 1);
    await rejects(
      "display-timeout",
      () =>
        observeProfilePath(
          async () => "",
          () => {},
          globalThis.performance.now() + 60,
        ),
      /display timeout/u,
    );
    await rejects(
      "display-error",
      () =>
        observeProfilePath(
          async () => {
            throw new Error("synthetic display error");
          },
          () => {},
          globalThis.performance.now() + 1000,
        ),
      /synthetic display error/u,
    );

    console.log("TASK-059 profile controls PASS " + JSON.stringify(passed));
  } finally {
    try {
      await b?.close();
    } finally {
      await a?.close();
    }
  }
}
