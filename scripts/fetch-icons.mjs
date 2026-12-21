// Downloads the Iconify icons the dashboard uses into web/src/icons, which is tracked in git,
// so neither the build nor the running app needs a network. Icons already there are skipped.
//
// Finds `iconify:<name>` literals in web/src. A name only known at runtime goes in
// web/beyondui.json `icons.include`; `icons.set` is the set of a bare name.
//
// Usage: node scripts/fetch-icons.mjs [--check]   --check only fails when one is missing
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "../web");
const srcDir = join(web, "src");
const outDir = join(srcDir, "icons");
const ICON_ID = /^[a-z0-9_-]+(?::[a-z0-9_-]+)?$/;

// Same as normalizeIconId in iconRegistry.ts, so a file name and a lookup agree.
const normalize = (token) => token.replace(/^iconify:/, "").toLowerCase().trim().replace(/\s+/g, "-");

const { set, include = [] } = JSON.parse(readFileSync(join(web, "beyondui.json"), "utf8")).icons;
const ids = new Set(include.map(normalize));
// Comments are skipped: they name example icons.
const code = (file) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, "$1");
for (const name of readdirSync(srcDir, { recursive: true })) {
  if (!/\.(ts|tsx|css)$/.test(name)) continue;
  for (const m of code(join(srcDir, name)).matchAll(/iconify:([A-Za-z0-9:_-]+)/g)) ids.add(normalize(m[1]));
}
const bad = [...ids].find((id) => !ICON_ID.test(id));
if (bad) throw new Error(`invalid icon name ${JSON.stringify(bad)}`);

const fileFor = (id) => join(outDir, `${id.replace(":", "--")}.svg`);
const missing = [...ids].filter((id) => !existsSync(fileFor(id)));
console.log(`icons: ${ids.size} used, ${missing.length} missing`);

if (process.argv.includes("--check")) {
  if (missing.length) {
    console.error(`missing in web/src/icons: ${missing.join(", ")}. Run \`npm run icons\`.`);
    process.exitCode = 1;
  }
} else {
  mkdirSync(outDir, { recursive: true });
  for (const id of missing) {
    const full = id.includes(":") ? id : `${set}:${id}`;
    // White is baked in so the .icon-img tint works. The API wants a slash, not a colon.
    const res = await fetch(`https://api.iconify.design/${full.replace(":", "/")}.svg?color=white`);
    const svg = await res.text();
    if (!res.ok || !svg.startsWith("<svg")) throw new Error(`${full}: HTTP ${res.status}, no such icon?`);
    writeFileSync(fileFor(id), svg);
  }
}
