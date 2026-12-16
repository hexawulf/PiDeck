/**
 * Per-route SEO tags for the SPA shell. Every route is served the same
 * index.html, so the canonical link and robots meta must be updated on route
 * change; otherwise Google sees the landing-page canonical on every URL.
 */

/** Routes that must not appear in search results (the sign-in page, the 4.0 styleguide mockups). */
const NOINDEX_PATHS = new Set(["/login", "/demo/styleguide"]);

export function isNoindexPath(pathname: string): boolean {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return NOINDEX_PATHS.has(normalized);
}

export function canonicalHref(origin: string, pathname: string): string {
  return origin + pathname;
}

/** Minimal DOM surface used by applyRouteSeo (lets unit tests run without a browser). */
export interface SeoDocument {
  head: { appendChild(el: unknown): unknown };
  querySelector(selector: string): { setAttribute(name: string, value: string): void; remove(): void } | null;
  createElement(tag: string): { setAttribute(name: string, value: string): void };
}

export function applyRouteSeo(doc: SeoDocument, loc: { origin: string; pathname: string }): void {
  let canonical = doc.querySelector('link[rel="canonical"]');
  if (!canonical) {
    const el = doc.createElement("link");
    el.setAttribute("rel", "canonical");
    doc.head.appendChild(el);
    canonical = doc.querySelector('link[rel="canonical"]');
  }
  canonical?.setAttribute("href", canonicalHref(loc.origin, loc.pathname));

  const robots = doc.querySelector('meta[name="robots"]');
  if (isNoindexPath(loc.pathname)) {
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
