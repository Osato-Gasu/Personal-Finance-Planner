import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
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
