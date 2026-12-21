import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

import i18n from "../../web/src/i18n";

test("every key the views name has a string", () => {
  const src = join(import.meta.dirname, "../../web/src");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !f.includes("beyond"));
  const keys = files.flatMap((f) => [...readFileSync(join(src, f), "utf8").matchAll(/"((?:app|shell|copy|island|offline|upgo)(?:\.[A-Za-z]+)+)"/g)].map((m) => m[1]));
  expect(keys.length).toBeGreaterThan(200);
  expect(keys.filter((k) => !i18n.exists(k) && !i18n.exists(k, { count: 2 }))).toEqual([]);
});
