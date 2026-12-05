import express, { type Express } from "express";
import fs from "fs";
import path from "path";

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

  app.use("/assets", express.static(path.join(distPath, "assets"), {
    maxAge: "1y",
    immutable: true,
    index: false,
  }));
  app.use("/assets", (_req, res) => res.sendStatus(404));

  app.use(express.static(distPath, {
    maxAge: "1h",
    setHeaders: (res, filePath) => {
      const cc = staticCacheControl(filePath);
      if (cc) res.setHeader("Cache-Control", cc);
    },
  }));
}
