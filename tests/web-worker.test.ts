import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";

const source = readFileSync(
  new URL("../tools/web-worker.mjs", import.meta.url),
  "utf8",
);

async function refuse(status: number, failing: string[]) {
  const opened: string[] = [];
  const stored: string[] = [];
  const messages: unknown[] = [];
  let respond: ((event: object) => void) | undefined;
  const origin = "https://synthetic.invalid";
  runInNewContext(source, {
    privateSync: true,
    version: "synthetic",
    files: { "/index.html": "" },
    crypto,
    Response,
    URL,
    fetch: () => Promise.resolve(new Response("denied", { status })),
    caches: {
      open(name: string) {
        if (failing.includes(name)) return Promise.reject(Error("open"));
        opened.push(name);
        return Promise.resolve({
          match: () => Promise.resolve(new Response('<html lang="ja">')),
          put(key: string) {
            if (failing.includes("put")) return Promise.reject(Error("quota"));
            stored.push(key);
            return Promise.resolve();
          },
        });
      },
    },
    self: {
      location: { origin },
      addEventListener(type: string, listener: (event: object) => void) {
        if (type === "fetch") respond = listener;
      },
      clients: {
        matchAll: () =>
          Promise.resolve([
            { postMessage: (message: unknown) => messages.push(message) },
          ]),
      },
    },
  });
  let result: Promise<Response> | undefined;
  const before = Date.now();
  respond?.({
    request: { method: "GET", mode: "navigate", url: origin + "/" },
    respondWith(response: Promise<Response>) {
      result = response;
    },
  });
  const response = await result;
  if (!response) throw Error("no response");
  const shell = /^<html data-revoked-shell="(\d+)" lang/.exec(
    await response.text(),
  );
  expect(response.status).toBe(status);
  expect(Number(shell?.[1])).toBeGreaterThanOrEqual(before);
  return { opened, stored, messages, startedAt: shell?.[1] };
}

it("reports a refused navigation even when its start time cannot be stored", async () => {
  const v1 = "pfp-private-revoked-v1";
  const v2 = "pfp-private-revoked-v2";
  for (const status of [401, 403]) {
    const recorded = await refuse(status, []);
    expect(recorded.stored).toHaveLength(1);
    expect(recorded.stored[0]?.split("/")[1]).toBe(recorded.startedAt);
    expect(recorded.opened).not.toContain(v1);
    expect(recorded.messages).toEqual([v1]);
    // The empty marker of older workers always erases.
    for (const failing of [["put"], [v2]]) {
      const fallback = await refuse(status, failing);
      expect(fallback.opened).toContain(v1);
      expect(fallback.messages).toEqual([v1]);
    }
    const unrecorded = await refuse(status, [v1, v2]);
    expect(unrecorded.messages).toEqual(["pfp-private-revoked-unrecorded"]);
  }
});
