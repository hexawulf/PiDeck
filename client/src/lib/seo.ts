/**
 * Per-route SEO tags for the SPA shell. Every route is served the same
 * index.html, so the canonical link and robots meta must be updated on route
 * change; otherwise Google sees the landing-page canonical on every URL.
 */

/**
 * The official site, as in the static canonical of client/index.html. Self-hosted
 * installs point here too, so a public install does not compete with pideck.dev
 * in search results.
 */
const SITE_ORIGIN = "https://pideck.dev";

/** Routes that must not appear in search results (the sign-in page, the 4.0 styleguide mockups). */
const NOINDEX_PATHS = new Set(["/login", "/demo/styleguide"]);

export function isNoindexPath(pathname: string): boolean {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return NOINDEX_PATHS.has(normalized);
}

export function canonicalHref(pathname: string): string {
  return SITE_ORIGIN + pathname;
}

/** Minimal DOM surface used by applyRouteSeo (lets unit tests run without a browser). */
export interface SeoDocument {
  head: { appendChild(el: unknown): unknown };
  querySelector(selector: string): { setAttribute(name: string, value: string): void; remove(): void } | null;
  createElement(tag: string): { setAttribute(name: string, value: string): void };
}

export function applyRouteSeo(doc: SeoDocument, pathname: string): void {
  let canonical = doc.querySelector('link[rel="canonical"]');
  if (!canonical) {
    const el = doc.createElement("link");
    el.setAttribute("rel", "canonical");
    doc.head.appendChild(el);
    canonical = doc.querySelector('link[rel="canonical"]');
  }
  canonical?.setAttribute("href", canonicalHref(pathname));

  const robots = doc.querySelector('meta[name="robots"]');
  if (isNoindexPath(pathname)) {
    if (robots) {
      robots.setAttribute("content", "noindex");
    } else {
      const el = doc.createElement("meta");
      el.setAttribute("name", "robots");
      el.setAttribute("content", "noindex");
      doc.head.appendChild(el);
    }
  } else if (robots) {
    robots.remove();
  }
}
