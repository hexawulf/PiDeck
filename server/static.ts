import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import fs from "fs";
import path from "path";
import type { Socket } from "net";
import { pipeline } from "stream";

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

/** Cache-Control for a static file: HTML must revalidate (it names the hashed bundles). */
export function staticCacheControl(filePath: string): string | null {
  return filePath.endsWith(".html") ? "no-cache" : null;
}

/**
 * S4: pick the representation for an /assets request. The build writes .br
 * and .gz copies next to every compressible file (scripts/precompress-assets.mjs);
 * we serve the best one the client accepts. Identity is always available.
 * Exported pure for tests.
 */
export function pickEncoding(
  acceptEncoding: string | undefined,
  available: { br: boolean; gzip: boolean },
): "br" | "gzip" | "identity" {
  if (!acceptEncoding) return "identity";
  // q=0 means "do not send". Good enough for real clients (they never send q=0
  // for an encoding they list, but honour it anyway).
  const accepts = (token: string) => {
    const m = new RegExp(`(?:^|,)\\s*${token}\\s*(?:;\\s*q=([0-9.]+))?`, "i").exec(acceptEncoding);
    if (!m) return false;
    const q = m[1] === undefined ? 1 : Number(m[1]);
    return Number.isFinite(q) && q > 0;
  };
  if (available.br && accepts("br")) return "br";
  if (available.gzip && accepts("gzip")) return "gzip";
  return "identity";
}

const MIME: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** Parse a single-range "bytes=a-b" header. Returns null when absent/invalid/multi. Exported for tests. */
export function parseRange(range: string | undefined, size: number): { start: number; end: number } | "unsatisfiable" | null {
  if (!range) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  if (m[1] === "") {
    // suffix range: last N bytes
    const n = Number(m[2]);
    if (!Number.isFinite(n) || n <= 0) return "unsatisfiable";
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(m[1]);
  const end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  if (!Number.isFinite(start) || start > end || start >= size) return "unsatisfiable";
  return { start, end };
}

const statFile = (file: string): fs.Stats | null => {
  try {
    const st = fs.statSync(file);
    return st.isFile() ? st : null;
  } catch {
    return null;
  }
};

/**
 * Serve /assets from disk, preferring a precompressed copy (.br/.gz) when the
 * client accepts it. Content-Type always describes the ORIGINAL file;
 * Content-Length/Range describe the served representation. No ETag (hashed
 * names + immutable); Vary: Accept-Encoding always.
 *
 * pipeline(), not pipe(): a client that aborts a download must close the file
 * (pipe leaks the descriptor), and a read error must not be an unhandled
 * "error" event, which would end the process.
 */
function serveAssets(assetsDir: string) {
  return (req: Request, res: Response, next: () => void) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    let rel: string;
    try {
      rel = decodeURIComponent(req.path).replace(/^\/+/, "");
    } catch {
      return next(); // malformed escape: the 404 handler after this mount answers
    }
    if (!rel || rel.includes("..") || rel.includes("\0")) return next();
    const file = path.join(assetsDir, rel);
    if (!file.startsWith(assetsDir + path.sep)) return next();
    const identity = statFile(file);
    if (!identity) return next();
    const br = statFile(file + ".br");
    const gzip = statFile(file + ".gz");
    const enc = pickEncoding(req.headers["accept-encoding"], { br: br !== null, gzip: gzip !== null });
    const [served, size] =
      enc === "br" && br ? [file + ".br", br.size] : enc === "gzip" && gzip ? [file + ".gz", gzip.size] : [file, identity.size];
    res.setHeader("Content-Type", MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("Vary", "Accept-Encoding");
    if (enc !== "identity") res.setHeader("Content-Encoding", enc);
    const range = parseRange(req.headers.range, size);
    if (range === "unsatisfiable") {
      res.setHeader("Content-Range", `bytes */${size}`);
      res.status(416).end();
      return;
    }
    if (range) {
      res.status(206);
      res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
    }
    res.setHeader("Content-Length", range ? range.end - range.start + 1 : size);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    const body = fs.createReadStream(served, range ? { start: range.start, end: range.end } : undefined);
    // Nothing is sent before the file is open: one that vanished or cannot be
    // read (a build swapped under the running hub) is an uncached 404.
    body.once("error", () => {
      if (res.headersSent || res.destroyed) return;
      for (const h of ["Content-Type", "Content-Encoding", "Content-Length", "Content-Range", "Cache-Control"]) res.removeHeader(h);
      res.sendStatus(404);
    });
    body.once("open", () => {
      // The client may have hung up while the file was being opened: pipeline()
      // throws on a closed response, and from this callback that ends the process.
      if (res.destroyed) body.destroy();
      else pipeline(body, res, () => {});
    });
  };
}

const MAX_WAITING_ON_SOCKET = 16;

/**
 * One request at a time per connection. Browsers and proxies wait for each
 * answer; a client that sends many requests at once (HTTP pipelining) gets the
 * answers in order anyway, but every waiting one held an open file, and Node
 * tells a waiting answer nothing when the client hangs up: the files stayed
 * open until the hub ran out of descriptors.
 */
export function oneRequestPerSocket(): RequestHandler {
  const waiting = new WeakMap<Socket, (() => void)[]>();
  return (req, res, next) => {
    const socket = req.socket;
    const run = () => {
      res.once("close", () => {
        const start = waiting.get(socket)?.shift();
        if (start && !socket.destroyed) start();
        else waiting.delete(socket);
      });
      next();
    };
    const queue = waiting.get(socket);
    if (!queue) {
      waiting.set(socket, []);
      run();
    } else if (queue.length >= MAX_WAITING_ON_SOCKET) socket.destroy();
    else queue.push(run);
  };
}

/**
 * The built client. Mounted once, before the API routes (the SPA fallback
 * for unknown page paths is in hub.ts, after them).
 * - /assets: content-hashed file names, so one year + immutable; a missing
 *   asset is a plain 404, never index.html (PD-13).
 * - everything else (index.html, favicon, …): one hour, HTML no-cache.
 */
export function serveStatic(app: Express, distPath = path.resolve(import.meta.dirname, "public")) {
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  app.use(oneRequestPerSocket());
  app.use("/assets", serveAssets(path.join(distPath, "assets")));
  app.use("/assets", (_req, res) => res.sendStatus(404));

  app.use(express.static(distPath, {
    maxAge: "1h",
    setHeaders: (res, filePath) => {
      const cc = staticCacheControl(filePath);
      if (cc) res.setHeader("Cache-Control", cc);
    },
  }));
}
