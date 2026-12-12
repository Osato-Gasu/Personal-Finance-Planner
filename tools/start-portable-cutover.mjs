import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { lstat, open, realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";

const loopback = "127.0.0.1";
const maxRecordBytes = 16_384;
const lifetimeMs = 30 * 60 * 1000;
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const challengePattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

async function readRecord(file, challenge) {
  try {
    const before = await lstat(file);
    if (!before.isFile() || before.size > maxRecordBytes) return [422];
    const record = await open(file, "r");
    try {
      const opened = await record.stat();
      if (
        !opened.isFile() ||
        opened.ino !== before.ino ||
        opened.dev !== before.dev ||
        opened.size !== before.size
      ) {
        return [422];
      }
      const bytes = Buffer.alloc(maxRecordBytes + 1);
      const { bytesRead } = await record.read(bytes, 0, bytes.length, 0);
      const after = await record.stat();
      if (
        bytesRead !== opened.size ||
        bytesRead > maxRecordBytes ||
        after.size !== opened.size ||
        after.mtimeMs !== opened.mtimeMs
      ) {
        return [422];
      }
      const text = new globalThis.TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, bytesRead),
      );
      const issued = JSON.parse(text);
      return issued?.challenge === challenge ? [200, Buffer.from(text)] : [422];
    } finally {
      await record.close();
    }
  } catch (error) {
    return [error.code === "ENOENT" ? 404 : 422];
  }
}

async function launch(html, profile, directory) {
  if (
    process.platform !== "win32" ||
    ![html, profile, directory].every((value) =>
      /^[a-z]:[\\/]/i.test(value ?? ""),
    ) ||
    !(await stat(html)).isFile() ||
    path.extname(html).toLowerCase() !== ".html" ||
    !(await stat(profile)).isDirectory()
  ) {
    throw new Error(
      "Windows 上の既存 HTML・Edge プロファイル・発行先の絶対パスを指定してください。",
    );
  }
  const recordDir = await realpath(directory);
  if (!(await stat(recordDir)).isDirectory())
    throw new Error("発行先がディレクトリではありません。");
  await stat(edge);

  const recordFile = path.join(
    recordDir,
    `cutover-record-${randomUUID()}.json`,
  );
  const token = randomBytes(32).toString("base64url");
  const route = "/cutover/" + token + "/";
  let boundChallenge;
  let authority;
  const server = createServer(
    { requestTimeout: 5000, headersTimeout: 5000 },
    (request, response) => {
      const challenge = request.url?.startsWith(route)
        ? request.url.slice(route.length)
        : "";
      if (
        request.headers.host !== authority ||
        request.headers.origin !== "null" ||
        !challengePattern.test(challenge)
      ) {
        response.writeHead(403).end();
        return;
      }
      const headers = {
        "Access-Control-Allow-Origin": "null",
        "Cache-Control": "no-store",
      };
      if (request.method === "OPTIONS") {
        response
          .writeHead(204, {
            ...headers,
            "Access-Control-Allow-Methods": "GET",
            "Access-Control-Allow-Private-Network": "true",
          })
          .end();
        return;
      }
      if (request.method !== "GET") {
        response.writeHead(405, headers).end();
        return;
      }
      boundChallenge ??= challenge;
      if (challenge !== boundChallenge) {
        response.writeHead(409, headers).end();
        return;
      }
      void readRecord(recordFile, challenge).then(([status, body]) => {
        response.writeHead(
          status,
          body
            ? {
                ...headers,
                "Content-Type": "application/json",
                "Content-Length": body.length,
              }
            : headers,
        );
        response.end(body);
      });
    },
  );
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, loopback, resolve);
  });
  const { port } = server.address();
  authority = loopback + ":" + String(port);
  const url = pathToFileURL(html);
  url.hash = "portable-cutover=" + String(port) + "." + token;
  const close = () => {
    globalThis.clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  };
  const timer = globalThis.setTimeout(close, lifetimeMs);
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  console.log("発行先（この起動専用） " + recordFile);
  const browser = spawn(edge, ["--user-data-dir=" + profile, url.href], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  browser.once("error", (error) => {
    console.error("Edge の起動に失敗しました。", error.message);
    process.exitCode = 1;
    close();
  });
  browser.once("exit", (code) => {
    if (code) {
      console.error(
        "Edge の起動が異常終了しました。終了コード " + String(code),
      );
      process.exitCode = 1;
      close();
    }
  });
  browser.unref();
}

if (process.argv.length !== 5) {
  console.error(
    "使用方法: node tools/start-portable-cutover.mjs <HTMLの絶対パス> <Edgeプロファイルの絶対パス> <発行先ディレクトリの絶対パス>",
  );
  process.exitCode = 1;
} else {
  await launch(...process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
