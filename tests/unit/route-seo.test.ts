import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyRouteSeo, canonicalHref, isNoindexPath, type SeoDocument } from "@/lib/seo";

type Node = { tag: string; attrs: Record<string, string>; removed?: boolean };

function fakeDoc(initial: Node[] = []) {
  const nodes = initial.slice();
  const match = (n: Node, selector: string) =>
    !n.removed &&
    ((selector === 'link[rel="canonical"]' && n.tag === "link" && n.attrs.rel === "canonical") ||
      (selector === 'meta[name="robots"]' && n.tag === "meta" && n.attrs.name === "robots"));
  const wrap = (n: Node) => ({
    setAttribute: (k: string, v: string) => void (n.attrs[k] = v),
    remove: () => void (n.removed = true),
  });
  const doc: SeoDocument = {
    head: { appendChild: (el) => nodes.push((el as { __node?: Node }).__node ?? (el as Node)) },
    querySelector: (s) => {
      const n = nodes.find((x) => match(x, s));
      return n ? wrap(n) : null;
    },
    createElement: (tag) => {
      const n: Node = { tag, attrs: {} };
      return Object.assign(wrap(n), { __node: n });
    },
  };
  return { doc, nodes };
}

describe("route SEO tags", () => {
  it("flags only the sign-in page as noindex", () => {
    expect(isNoindexPath("/login")).toBe(true);
    expect(isNoindexPath("/login/")).toBe(true);
    expect(isNoindexPath("/")).toBe(false);
    expect(isNoindexPath("/demo")).toBe(false);
    expect(isNoindexPath("/demo/styleguide")).toBe(true);
    expect(isNoindexPath("/demo/styleguide/")).toBe(true);
    expect(isNoindexPath("/demo/hosts")).toBe(false);
  });

  it("builds the canonical on the official host, from the pathname only", () => {
    expect(canonicalHref("/login")).toBe("https://pideck.dev/login");
  });

  it("uses the same host as the static canonical in index.html", () => {
    const html = fs.readFileSync(path.resolve(__dirname, "../../client/index.html"), "utf8");
    expect(html).toContain(`<link rel="canonical" href="${canonicalHref("/")}" />`);
  });

  it("updates the canonical and adds noindex on /login", () => {
    const { doc, nodes } = fakeDoc([{ tag: "link", attrs: { rel: "canonical", href: "https://pideck.dev/" } }]);
    applyRouteSeo(doc, "/login");
    expect(nodes[0].attrs.href).toBe("https://pideck.dev/login");
    expect(nodes.find((n) => n.tag === "meta" && n.attrs.name === "robots")?.attrs.content).toBe("noindex");
  });

  it("removes noindex again on an indexable route", () => {
    const { doc, nodes } = fakeDoc([{ tag: "meta", attrs: { name: "robots", content: "noindex" } }]);
    applyRouteSeo(doc, "/");
    expect(nodes.find((n) => n.tag === "meta")?.removed).toBe(true);
    expect(nodes.find((n) => n.tag === "link")?.attrs.href).toBe("https://pideck.dev/");
  });
});
