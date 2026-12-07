import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import {
  observeProfilePath,
  profileEndpoint,
  profilePathEvidence,
  proveBrowserPid,
  proveProfilePath,
} from "./portable-profile-proof.mjs";

const profile = "C:\\isolated\\trial\\Default";
const socket = "/devtools/browser/01234567-0123-0123-0123-0123456789ab";
const deadline = (ms = 1000) => globalThis.performance.now() + ms;

describe("portable profile proof", () => {
  it("uses only the exact loopback socket from the port file", () => {
    expect(profileEndpoint("9222\r\n" + socket + "\r\n")).toBe(
      "ws://127.0.0.1:9222" + socket,
    );
    for (const value of [
      "9222",
      "0\n" + socket,
      "65536\n" + socket,
      "9222\n" + socket + "\nother",
      "9222\nws://example.com" + socket,
    ])
      expect(profileEndpoint(value)).toBeNull();
  });

  it("requires the browser PID, not a worker PID or ambiguous response", () => {
    expect(() =>
      proveBrowserPid([{ type: "browser", id: 7 }], 7),
    ).not.toThrow();
    expect(() =>
      proveBrowserPid(
        [
          { type: "renderer", id: 7 },
          { type: "browser", id: 8 },
        ],
        7,
      ),
    ).toThrow("different CDP process");
    expect(() =>
      proveBrowserPid(
        [
          { type: "browser", id: 7 },
          { type: "browser", id: 8 },
        ],
        7,
      ),
    ).toThrow("different CDP process");
  });

  it("will not resolve blank and relative values against the checkout", async () => {
    await expect(proveProfilePath("", profile)).rejects.toThrow("blank path");
    await expect(proveProfilePath(" \t", profile)).rejects.toThrow(
      "blank path",
    );
    await expect(proveProfilePath("Default", profile)).rejects.toThrow(
      "non-absolute path",
    );
    await expect(proveProfilePath("C:Default", profile)).rejects.toThrow(
      "non-absolute path",
    );
  });

  it("leaves raw empty and whitespace values distinguishable without publishing local paths", () => {
    expect(profilePathEvidence("", "trial").raw).toBe("");
    expect(profilePathEvidence(" \t", "trial").raw).toBe(" \t");
    expect(profilePathEvidence(profile, "trial").raw).toBe(
      "<isolated>/trial\\Default",
    );
    expect(
      profilePathEvidence("C:\\Users\\PRIVATE\\Default", "trial").raw,
    ).toBe("<redacted>");
  });

  it("retries only pending display values and preserves the first nonempty value", async () => {
    const values = ["", " \t", "wrong", profile];
    const observed = [];
    await expect(
      observeProfilePath(
        async () => values.shift(),
        (v) => observed.push(v),
        deadline(),
      ),
    ).resolves.toBe("wrong");
    expect(observed).toEqual(["", " \t", "wrong"]);
    expect(values).toEqual([profile]);
  });

  it("rejects late values and read errors", async () => {
    await expect(
      observeProfilePath(
        async () => {
          await delay(40);
          return profile;
        },
        () => {},
        deadline(10),
      ),
    ).rejects.toThrow("display timeout");
    await expect(
      observeProfilePath(
        async () => {
          throw new Error("read failure");
        },
        () => {},
        deadline(),
      ),
    ).rejects.toThrow("read failure");
  });
});
