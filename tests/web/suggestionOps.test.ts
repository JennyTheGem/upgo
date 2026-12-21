import { expect, test } from "vitest";

import { batchOf, deleteOp, dropOp, forAgent, groupSuggestions, parseRelated, promoteOps, rangeIds, restoreOf, suggestionEditOp } from "../../web/src/upgo/suggestionOps";

const s = { id: "a", title: "T", body: "B", section: 2, size: "M" as const, created: "" };

test("suggestionEditOp sends changes, clears emptied fields, and null when unchanged", () => {
  expect(suggestionEditOp(s, { title: "T", body: "B", section: 2, size: "M" })).toBeNull();
  expect(suggestionEditOp(s, { title: "N", body: "B", section: 3, size: "L" })).toEqual({ op: "suggestionEdit", id: "a", title: "N", section: 3, size: "L" });
  expect(suggestionEditOp(s, { title: "T", body: "", section: undefined, size: undefined })).toEqual({ op: "suggestionEdit", id: "a", clear: ["body", "section", "size"] });
});

test("suggestionEditOp sets, keeps and clears related", () => {
  const r = { ...s, related: ["p:x"] };
  const same = { title: "T", body: "B", section: 2, size: "M" as const };
  expect(suggestionEditOp(r, { ...same, related: ["p:x"] })).toBeNull();
  expect(suggestionEditOp(r, { ...same, related: ["p:x", "q:y"] })).toEqual({ op: "suggestionEdit", id: "a", related: ["p:x", "q:y"] });
  expect(suggestionEditOp(r, { ...same, related: [] })).toEqual({ op: "suggestionEdit", id: "a", clear: ["related"] });
  expect(parseRelated("p:x, q:y  p:x\nz:1")).toEqual(["p:x", "q:y", "z:1"]);
});

test("rangeIds runs between the anchor and the click, either way, and falls back to the click", () => {
  const order = ["a", "b", "c", "d"];
  expect(rangeIds(order, "b", "d")).toEqual(["b", "c", "d"]);
  expect(rangeIds(order, "d", "b")).toEqual(["b", "c", "d"]);
  expect(rangeIds(order, null, "c")).toEqual(["c"]);
  expect(rangeIds(order, "gone", "c")).toEqual(["c"]);
});

test("bulk ops: one drop and delete with ids, one promote per suggestion, undo keeps old indexes", () => {
  const all = ["a", "b", "c"].map((id, i) => ({ id, title: id, section: i === 1 ? undefined : 1, created: "2026-01-0" + (i + 1) }));
  expect(dropOp(["a", "c"], "no")).toEqual({ op: "suggestionDrop", ids: ["a", "c"], reason: "no" });
  expect(deleteOp(["a", "c"])).toEqual({ op: "suggestionDelete", ids: ["a", "c"] });
  expect(promoteOps(all, "next", 7)).toEqual([
    { op: "suggestionPromote", id: "a", phase: "next", section: undefined },
    { op: "suggestionPromote", id: "b", phase: "next", section: 7 },
    { op: "suggestionPromote", id: "c", phase: "next", section: undefined },
  ]);
  expect(restoreOf(all, ["c", "a"]).map((r) => [r.at, r.suggestion.id])).toEqual([[0, "a"], [2, "c"]]);
  expect(forAgent([{ ...all[0], body: "x" }, all[1]])).toBe("a: a\nx\n\nb: b");
});

test("groupSuggestions groups by section with a last group for none, or newest first in batches", () => {
  const now = Date.parse("2026-03-10T12:00:00");
  const list = [
    { id: "a", title: "a", section: 1, created: "2026-03-10" },
    { id: "b", title: "b", created: "2026-03-09" },
    { id: "c", title: "c", section: 1, created: "2025-01-01" },
  ];
  const bySection = groupSuggestions(list, [{ n: 1, title: "S" }, { n: 2, title: "Empty" }], false, now);
  expect(bySection.map((g) => [g.key, g.list.map((x) => x.id)])).toEqual([["s1", ["a", "c"]], ["none", ["b"]]]);
  const recent = groupSuggestions(list, [], true, now);
  expect(recent.map((g) => [g.key, g.list.map((x) => x.id)])).toEqual([["today", ["a"]], ["yesterday", ["b"]], ["older", ["c"]]]);
});

test("batchOf counts local days: just after midnight yesterday is yesterday, late tonight today is today", () => {
  expect(batchOf("2026-01-01", new Date(2026, 0, 2, 0, 30).getTime())).toBe("yesterday");
  expect(batchOf("2026-01-02", new Date(2026, 0, 2, 23, 59).getTime())).toBe("today");
  expect(batchOf("bad", Date.now())).toBe("older");
});
