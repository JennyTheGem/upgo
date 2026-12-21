import { expect, test } from "vitest";

import { formatPointers, parsePointers } from "../../web/src/upgo/pointers";
import type { Goal } from "../../web/src/upgo/types";
import { editOps } from "../../web/src/upgo/upgoStore";

test("pointers go to text and back in upgo's key order", () => {
  const p = { how: ["run it"], files: ["a.ts", "b.ts"] };
  const text = formatPointers(p);
  expect(text).toBe("files: a.ts\nfiles: b.ts\nhow: run it");
  expect(parsePointers(text + "\n\n")).toEqual({ pointers: { files: ["a.ts", "b.ts"], how: ["run it"] } });
  expect(parsePointers("nope: x").bad).toBe("nope: x");
  expect(parsePointers("files:").bad).toBe("files:");
});

const goal = { id: "g", section: 1, title: "G", phase: "now", status: "planned", created: "", updated: "", pointers: { files: ["a"], how: ["h"] } } as Goal;
const same = { title: "G", body: "", note: "", section: 1, phase: "now" as const, status: "planned" as const };

test("editOps: unchanged pointers send nothing, a new key merges, a dropped key clears first", () => {
  expect(editOps(goal, { ...same, pointers: { how: ["h"], files: ["a"] } })).toEqual([]);
  expect(editOps(goal, { ...same, pointers: { files: ["a"], how: ["h"], seam: ["s"] } })).toEqual([{ op: "edit", id: "g", pointers: { files: ["a"], how: ["h"], seam: ["s"] } }]);
  expect(editOps(goal, { ...same, title: "N", pointers: { files: ["a"] } })).toEqual([
    { op: "edit", id: "g", title: "N", clear: ["pointers"] },
    { op: "edit", id: "g", pointers: { files: ["a"] } },
  ]);
  expect(editOps(goal, { ...same, pointers: {} })).toEqual([{ op: "edit", id: "g", clear: ["pointers"] }]);
});

test("editOps clears emptied lists and sets changed ones", () => {
  const g = { ...goal, pointers: undefined, scope: ["web"], related: ["p:x"] } as Goal;
  expect(editOps(g, { ...same, scope: [], related: ["p:x", "p:y"], detail: "docs/a.md" })).toEqual([
    { op: "edit", id: "g", related: ["p:x", "p:y"], detail: "docs/a.md", clear: ["scope"] },
  ]);
});
