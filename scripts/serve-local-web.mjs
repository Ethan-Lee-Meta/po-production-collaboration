#!/usr/bin/env node

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const webRoot = path.join(repositoryRoot, "apps", "web", "dist");
const mimeTypes = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".webp", "image/webp"],
]);

export function resolveStaticPath(root, requestPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const resolved = path.resolve(root, relative);
  return resolved === root || resolved.startsWith(`${root}${path.sep}`)
    ? resolved
    : null;
}

export function shouldProxyApi(requestPath) {
  return requestPath === "/api" || requestPath.startsWith("/api/");
}

function proxyApi(request, response) {
  const apiPort = Number(process.env.API_PORT ?? 8080);
  const upstream = http.request(
    {
      host: "127.0.0.1",
      port: apiPort,
      method: request.method,
      path: request.url,
      headers: {
        ...request.headers,
        host: `127.0.0.1:${apiPort}`,
        "x-forwarded-host": `127.0.0.1:${process.env.WEB_PORT ?? "4173"}`,
        "x-forwarded-proto": "http",
      },
    },
    (upstreamResponse) => {
      response.writeHead(
        upstreamResponse.statusCode ?? 502,
        upstreamResponse.headers,
      );
      upstreamResponse.pipe(response);
    },
  );
  upstream.on("error", () => {
    if (!response.headersSent) {
      response.writeHead(502, { "content-type": "application/problem+json" });
    }
    response.end(
      JSON.stringify({
        code: "UPSTREAM_UNAVAILABLE",
        detail: "The local API is unavailable.",
      }),
    );
  });
  request.pipe(upstream);
}

async function serveStatic(request, response, pathname) {
  let filePath = resolveStaticPath(webRoot, pathname);
  if (!filePath) {
    response.writeHead(400).end("Invalid path");
    return;
  }
  let details;
  try {
    details = await stat(filePath);
  } catch {
    if (path.extname(pathname)) {
      response.writeHead(404).end("Not found");
      return;
    }
    filePath = path.join(webRoot, "index.html");
    details = await stat(filePath);
  }
  if (details.isDirectory()) filePath = path.join(filePath, "index.html");
  const extension = path.extname(filePath).toLowerCase();
  response.writeHead(200, {
    "cache-control": "no-cache",
    "content-length": details.isDirectory()
      ? (await stat(filePath)).size
      : details.size,
    "content-type": mimeTypes.get(extension) ?? "application/octet-stream",
    "x-content-type-options": "nosniff",
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  createReadStream(filePath).pipe(response);
}

export function createLocalWebServer() {
  return http.createServer(async (request, response) => {
    const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1:4173");
    if (shouldProxyApi(requestUrl.pathname)) {
      proxyApi(request, response);
      return;
    }
    try {
      await serveStatic(request, response, requestUrl.pathname);
    } catch {
      if (!response.headersSent) response.writeHead(500);
      response.end("Local web server error");
    }
  });
}

async function main() {
  const server = createLocalWebServer();
  const webPort = Number(process.env.WEB_PORT ?? 4173);
  const shutdown = () => server.close(() => process.exit(0));
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  server.listen(webPort, "127.0.0.1", () => {
    process.stdout.write(
      `Local web server listening on http://127.0.0.1:${webPort}\n`,
    );
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
