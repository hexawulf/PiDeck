#!/usr/bin/env node
// Author:      0xWulf (dev@0xwulf.dev)
// Description: 5-minute (configurable) count of requests and bytes on a SIGNED-IN
//              /dashboard against a local harness hub. Signs in through the real
//              /api/auth/login with the throwaway password file, then keeps the
//              dashboard open with Live refresh and counts every request and its
//              encoded bytes over CDP Network events. Reports per-minute totals
//              and a per-path breakdown (api vs assets vs documents).
import { chromium } from "@playwright/test";
import fs from "node:fs";

/**
 * @param {object} opts
 * @param {string} opts.baseURL   harness hub, e.g. http://127.0.0.1:5127
 * @param {string} opts.passwordFile  throwaway admin password (one line)
 * @param {number} [opts.seconds]  measurement window (default 300)
 */
export async function runCounter({ baseURL, passwordFile, seconds = 300 }) {
  const password = fs.readFileSync(passwordFile, "utf8").trim();
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      extraHTTPHeaders: { "X-Forwarded-Proto": "https" },
    });
    const page = await ctx.newPage();
    const login = await page.request.post(`${baseURL}/api/auth/login`, {
      data: { password },
      headers: { "Content-Type": "application/json", Origin: baseURL },
    });
    if (!login.ok()) throw new Error(`login failed: ${login.status()} ${await login.text()}`);
    await page.goto(`${baseURL}/dashboard`, { waitUntil: "load", timeout: 60_000 });
    await page.locator('[data-widget="cpu"]').waitFor({ timeout: 60_000 });

    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    const open = new Map();
    const perMinute = [];
    let bytes = 0;
    let requestCount = 0;
    const byKind = { api: 0, asset: 0, document: 0, other: 0 };
    const byPath = new Map();
    const t0 = Date.now();
    const bucket = () => Math.floor((Date.now() - t0) / 60_000);
    const ensureBucket = (i) => { while (perMinute.length <= i) perMinute.push({ requests: 0, bytes: 0 }); };
    ensureBucket(bucket());
    const classify = (url) => {
      const p = new URL(url).pathname;
      if (p.startsWith("/api/")) return "api";
      if (p.startsWith("/assets/")) return "asset";
      if (p.endsWith(".html") || p === "/" || p === "/dashboard") return "document";
      return "other";
    };
    cdp.on("Network.requestWillBeSent", (e) => {
      open.set(e.requestId, e.request.url);
      requestCount += 1;
      ensureBucket(bucket());
      perMinute[bucket()].requests += 1;
      const kind = classify(e.request.url);
      byKind[kind] += 1;
      const p = new URL(e.request.url).pathname;
      byPath.set(p, (byPath.get(p) ?? 0) + 1);
    });
    cdp.on("Network.loadingFinished", (e) => {
      if (!open.has(e.requestId)) return;
      open.delete(e.requestId);
      bytes += e.encodedDataLength;
      ensureBucket(bucket());
      perMinute[bucket()].bytes += e.encodedDataLength;
    });
    cdp.on("Network.loadingFailed", (e) => { open.delete(e.requestId); });

    await page.waitForTimeout(seconds * 1000);
    const wallSeconds = (Date.now() - t0) / 1000;
    await ctx.close();
    return {
      seconds: +wallSeconds.toFixed(1),
      requests: requestCount,
      bytes,
      requestsPerMin: +(requestCount / (wallSeconds / 60)).toFixed(2),
      bytesPerMin: +Math.round(bytes / (wallSeconds / 60)),
      byKind,
      perMinute: perMinute.map((b, i) => ({ minute: i + 1, ...b })),
      topPaths: [...byPath.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([path, n]) => ({ path, requests: n })),
    };
  } finally {
    await browser.close();
  }
}
