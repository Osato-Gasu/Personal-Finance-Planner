/* global privateSync, version, self, caches, files, fetch, crypto, Response, URL */
// files and version are injected by build-web.mjs.
const prefix = "pfp-web-shell-";
const name = prefix + version;
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(name);
      for (const [url, hash] of Object.entries(files)) {
        const response = await fetch(url, {
          cache: "no-store",
          redirect: "error",
        });
        const bytes = await response.arrayBuffer();
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        const actual = Array.from(new Uint8Array(digest), (x) =>
          x.toString(16).padStart(2, "0"),
        ).join("");
        if (response.status !== 200 || actual !== hash)
          throw Error("静的ファイルの内容が一致しません");
        await cache.put(
          url,
          new Response(bytes, {
            headers: { "Content-Type": response.headers.get("Content-Type") },
          }),
        );
      }
    })(),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== name) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});
// A refused navigation never starts the app. Persist only its start time, not
// the response. A later launch must clear the local copy before reading it,
// unless the session was replaced after that time (settleDenials in sync.ts).
async function handleNavigation(request, cached) {
  const startedAt = String(Date.now());
  let response;
  try {
    response = await fetch(request);
  } catch (error) {
    if (!cached) throw error;
    return renderShell(cached, "data-offline-shell", 200);
  }
  if (
    privateSync &&
    (response.status === 401 ||
      response.status === 403 ||
      response.type === "opaqueredirect")
  ) {
    const message = await recordDenial(startedAt);
    for (const client of await self.clients.matchAll({ type: "window" }))
      client.postMessage(message);
    // Preserve the Access login redirect and its destination.
    if (cached && response.type !== "opaqueredirect")
      return renderShell(
        cached,
        'data-revoked-shell="' + startedAt + '"',
        response.status,
      );
  }
  return response;
}
// Returns the message for the open tabs. When the time cannot be stored, fall
// back to the empty marker, and then to a message, that always erase.
async function recordDenial(startedAt) {
  try {
    const denials = await caches.open("pfp-private-revoked-v2");
    await denials.put(
      "/" + startedAt + "/" + crypto.randomUUID(),
      new Response(""),
    );
  } catch {
    try {
      await caches.open("pfp-private-revoked-v1");
    } catch {
      return "pfp-private-revoked-unrecorded";
    }
  }
  return "pfp-private-revoked-v1";
}
async function renderShell(cached, flag, status) {
  const shell = await cached.text();
  return new Response(shell.replace("<html ", "<html " + flag + " "), {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    (url.search && !(privateSync && request.mode === "navigate"))
  )
    return;
  const key = url.pathname === "/" ? "/index.html" : url.pathname;
  if (!Object.hasOwn(files, key)) return;
  event.respondWith(
    (async () => {
      const cached = await (await caches.open(name)).match(key);
      if (request.mode === "navigate")
        return handleNavigation(
          request,
          key === "/index.html" && !url.search ? cached : null,
        );
      return cached || fetch(request);
    })(),
  );
});
