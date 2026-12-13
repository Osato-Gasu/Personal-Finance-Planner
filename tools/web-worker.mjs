/* global version, self, caches, files, fetch, crypto, Response, URL */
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
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.search
  )
    return;
  const key = url.pathname === "/" ? "/index.html" : url.pathname;
  if (!Object.hasOwn(files, key)) return;
  event.respondWith(
    (async () => {
      const cached = await (await caches.open(name)).match(key);
      if (request.mode === "navigate") {
        try {
          return await fetch(request);
        } catch (error) {
          if (!cached || key !== "/index.html") throw error;
          // A new document can report online even on a failed navigation.
          const shell = await cached.text();
          return new Response(
            shell.replace("<html ", "<html data-offline-shell "),
            {
              headers: { "Content-Type": "text/html; charset=utf-8" },
            },
          );
        }
      }
      return cached || fetch(request);
    })(),
  );
});
