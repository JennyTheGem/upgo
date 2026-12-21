/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// upgo's CSS types through tokens. BeyondUI's copied-in files are its own.
const root = join(import.meta.dirname, "../../web/src");

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "components" && dir === root ? [] : cssFiles(path);
    return e.name.endsWith(".css") ? [path] : [];
  });
}

// A value is fine when it is a token, inherited or a plain reset; a font size may also be relative to its parent.
const allowed = /^(var\(--[\w-]+\)|inherit|normal|0)$/;
const allowedFor: Record<string, RegExp> = { "font-size": /^[\d.]+(em|%)$/, "line-height": /^1$/ };
// Anywhere in a rule, also the font shorthand; custom properties (--md-line-height) are token definitions.
const props = /(?<![\w-])(font-size|font-weight|letter-spacing|line-height|font)\s*:\s*([^;}]+)/g;

function rawTypeValues(css: string): string[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  return [...code.matchAll(props)].flatMap((m) => {
    const value = m[2].trim().replace(/\s*!important$/, "");
    if (allowed.test(value) || allowedFor[m[1]]?.test(value)) return [];
    return [`${code.slice(0, m.index).split("\n").length}: ${m[0].trim()}`];
  });
}

describe("design system", () => {
  it("flags raw type values and passes tokens", () => {
    const css = [
      "/* font-size: 2rem; */",
      "a {",
      "  font-size: 0.9rem;",
      "  font-weight: var(--weight-heading) !important;",
      "  line-height: 1.75;",
      "  --md-line-height: 1.6;",
      "  font: inherit;",
      "  font-size: 0.92em;",
      "}",
      "b { letter-spacing: 0.02em; font-weight: 700 }",
      "i { font: 600 1rem/1.2 var(--font-sans); }",
    ].join("\n");
    expect(rawTypeValues(css)).toEqual([
      "3: font-size: 0.9rem",
      "5: line-height: 1.75",
      "10: letter-spacing: 0.02em",
      "10: font-weight: 700",
      "11: font: 600 1rem/1.2 var(--font-sans)",
    ]);
  });

  it("upgo CSS uses type tokens only", () => {
    const files = cssFiles(root);
    expect(files.length).toBe(2);
    const found = files.flatMap((file) => rawTypeValues(readFileSync(file, "utf8")).map((l) => `${relative(root, file)}:${l}`));
    expect(found).toEqual([]);
  });
});
