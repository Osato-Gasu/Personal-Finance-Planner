import assert from "node:assert/strict";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import {
  attestProfileEndpoint,
  observeProfilePath,
  proveProfileAllocation,
  proveProfilePath,
} from "./portable-profile-proof.mjs";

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
    a = await launch(caseA, "msedge");
    b = await launch(caseB, "msedge");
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
