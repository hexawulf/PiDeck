// PD-12 (security headers), PD-13 (asset caching, Firebase out of the entry
// bundle) and PD-14 (unknown /api path is a JSON 404) on the real hub build.
import { expect, test } from "./fixtures";

test("page, assets and unknown API paths get the right headers", async ({ page }) => {
  const api = page.request;

  const home = await api.get("/");
  expect(home.status()).toBe(200);
  const h = home.headers();
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(h["cross-origin-opener-policy"]).toBe("same-origin-allow-popups");
  expect(h["cache-control"]).toBe("no-cache");
  // HSTS follows the Secure cookie: the E2E build runs as production without
  // PIDECK_INSECURE_HTTP, so it is sent (browsers ignore it over plain HTTP).
  expect(h["strict-transport-security"]).toBe("max-age=15552000");

  const entry = (await home.text()).match(/<script[^>]+src="(\/assets\/[^"]+\.js)"/)?.[1];
  expect(entry, "entry script in index.html").toBeTruthy();
  const js = await api.get(entry!);
  expect(js.status()).toBe(200);
  expect(js.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
  expect(await js.text(), "Firebase SDK is not in the entry bundle").not.toContain("identitytoolkit.googleapis.com");

  expect((await api.get("/assets/does-not-exist-0000.js")).status()).toBe(404);

  const unknown = await api.get("/api/does-not-exist");
  expect(unknown.status()).toBe(404);
  expect(unknown.headers()["content-type"]).toMatch(/^application\/json/);

  // A browser navigation to a client route gets the page (API-style callers of
  // /logs get the back-compat stub, server/routes/compat.ts).
  const deep = await api.get("/logs", { headers: { accept: "text/html" } });
  expect(deep.status()).toBe(200);
  expect(await deep.text()).toContain('<div id="root">');
});

test("S4: precompressed /assets representations, Range, HEAD, 404, and /api stays no-store without ETag", async ({ page }) => {
  const api = page.request;

  const home = await api.get("/");
  const entry = (await home.text()).match(/<script[^>]+src="(\/assets\/[^"]+\.js)"/)?.[1];
  expect(entry, "entry script in index.html").toBeTruthy();

  // br preferred when both copies exist
  const br = await api.get(entry!, { headers: { "accept-encoding": "gzip, br" } });
  expect(br.status()).toBe(200);
  expect(br.headers()["content-encoding"]).toBe("br");
  expect(br.headers()["content-type"]).toMatch(/^text\/javascript/);
  expect(br.headers()["vary"]).toMatch(/accept-encoding/i);
  expect(br.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
  expect(br.headers()["etag"]).toBeUndefined();
  // Playwright auto-decompresses body(), so compare the SERVED representation
  // sizes via Content-Length, not body length.
  const brBytes = Number(br.headers()["content-length"]);

  // gzip when br is not accepted
  const gz = await api.get(entry!, { headers: { "accept-encoding": "gzip" } });
  expect(gz.status()).toBe(200);
  expect(gz.headers()["content-encoding"]).toBe("gzip");
  const gzBytes = Number(gz.headers()["content-length"]);

  // identity when nothing is accepted: no Content-Encoding, full size, still Vary
  const id = await api.get(entry!, { headers: { "accept-encoding": "identity" } });
  expect(id.status()).toBe(200);
  expect(id.headers()["content-encoding"]).toBeUndefined();
  expect(id.headers()["vary"]).toMatch(/accept-encoding/i);
  const idBytes = (await id.body()).length;
  expect(brBytes).toBeLessThan(idBytes);
  expect(gzBytes).toBeLessThan(idBytes);
  expect(Number(id.headers()["content-length"])).toBe(idBytes);

  // HEAD with br: same headers, empty body
  const head = await api.head(entry!, { headers: { "accept-encoding": "br" } });
  expect(head.status()).toBe(200);
  expect(head.headers()["content-encoding"]).toBe("br");
  expect(Number(head.headers()["content-length"])).toBe(brBytes);
  expect((await head.body()).length).toBe(0);

  // Range on the identity representation: 206 with the right slice
  const r1 = await api.get(entry!, { headers: { "accept-encoding": "identity", range: "bytes=0-99" } });
  expect(r1.status()).toBe(206);
  expect(r1.headers()["content-range"]).toBe(`bytes 0-99/${idBytes}`);
  expect((await r1.body()).length).toBe(100);

  // Range on the br representation applies to the encoded bytes (header-level;
  // body() would be decompressed by the client)
  const r2 = await api.get(entry!, { headers: { "accept-encoding": "br", range: "bytes=0-9" } });
  expect(r2.status()).toBe(206);
  expect(r2.headers()["content-range"]).toBe(`bytes 0-9/${brBytes}`);
  expect(r2.headers()["content-encoding"]).toBe("br");
  expect(Number(r2.headers()["content-length"])).toBe(10);

  // Unsatisfiable range -> 416
  const r3 = await api.get(entry!, { headers: { "accept-encoding": "identity", range: `bytes=${idBytes}-` } });
  expect(r3.status()).toBe(416);
  expect(r3.headers()["content-range"]).toBe(`bytes */${idBytes}`);

  // Missing asset: plain 404 even with br accepted
  const miss = await api.get("/assets/does-not-exist-0000.js", { headers: { "accept-encoding": "br" } });
  expect(miss.status()).toBe(404);

  // /api: no-store and NO ETag (S4)
  const me = await api.get("/api/auth/me");
  expect(me.headers()["cache-control"]).toBe("no-store");
  expect(me.headers()["etag"]).toBeUndefined();
  const hosts = await api.get("/api/hosts");
  expect(hosts.headers()["cache-control"]).toBe("no-store");
  expect(hosts.headers()["etag"]).toBeUndefined();
});
