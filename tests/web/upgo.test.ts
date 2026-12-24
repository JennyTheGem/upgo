import { expect, test, vi } from "vitest";

import type { Goal, Project } from "../../web/src/upgo/types";
import { burnUp, doneByDay, doneStats, doneWeeks, editOp, formatForAgent, isFinished, slugify, sortProjects, groupGoals, moveGoal, NO_FILTER, patchGoal, progressOf, shows, trapEditOp, useUpgo } from "../../web/src/upgo/upgoStore";
import { goalMap, mapColorRules } from "../../web/src/upgo/mapGraph";

const goal = (id: string, section: number, extra: Partial<Goal> = {}): Goal => ({
  id,
  section,
  title: id,
  phase: "now",
  status: "planned",
  created: "",
  updated: "",
  ...extra,
});

const PROJECT: Project = {
  id: "p",
  path: "/x/p",
  sections: [
    { n: 1, title: "One" },
    { n: 2, title: "Two" },
  ],
  traps: [],
  archived: [],
  suggestions: [],
  items: [goal("a", 1), goal("b", 1), goal("c", 2), goal("d", 9)],
};

const ids = (p: Project) => p.items.map((g) => `${g.id}${g.section}`).join(" ");

test("moveGoal places a goal before, after, or at the end of a section", () => {
  expect(ids(moveGoal("b", { before: "a" })(PROJECT))).toBe("b1 a1 c2 d9");
  expect(ids(moveGoal("a", { after: "c" })(PROJECT))).toBe("b1 c2 a2 d9");
  expect(ids(moveGoal("a", { section: 2 })(PROJECT))).toBe("b1 c2 d9 a2");
});

test("groupGoals keeps section order and puts unknown sections last", () => {
  const groups = groupGoals(PROJECT, (g) => g.id !== "b");
  expect(groups.map((g) => [g.n, g.goals.map((x) => x.id).join(""), g.all.length])).toEqual([
    [1, "a", 2],
    [2, "c", 1],
    [null, "d", 1],
  ]);
});

test("editOp sends only changes and clears emptied fields", () => {
  const g = goal("a", 1, { body: "old", note: "n", size: "M" });
  const same = { title: "a", body: "old", note: "n", section: 1, phase: "now" as const, status: "planned" as const, size: "M" as const };
  expect(editOp(g, same)).toBeNull();
  expect(editOp(g, { ...same, title: "new", body: "", note: "", size: undefined, section: 2 })).toEqual({
    op: "edit",
    id: "a",
    title: "new",
    section: 2,
    clear: ["body", "note", "size"],
  });
});

test("an optimistic op shows at once and rolls back when the server refuses", async () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  let refuse!: (r: Response) => void;
  vi.stubGlobal("fetch", (url: string) => (url.endsWith("/ops") ? new Promise<Response>((r) => (refuse = r)) : Promise.resolve(json(PROJECT))));
  await useUpgo.getState().loadProject("p");
  const done = () => useUpgo.getState().details.p.project!.items[0].status;

  const running = useUpgo.getState().run("p", { op: "done", id: "a" }, patchGoal("a", { status: "done" }));
  expect(done()).toBe("done");
  refuse(json({ error: "no such goal" }, 400));
  await expect(running).rejects.toThrow("no such goal");
  expect(done()).toBe("planned");
});

test("shows hides closed goals unless asked, and filters by phase, size and search words", () => {
  const done = goal("x-done", 1, { status: "done" });
  const big = goal("big-one", 1, { size: "L", phase: "later", title: "Port the parser" });
  expect(shows(done, NO_FILTER)).toBe(false);
  expect(shows(done, { ...NO_FILTER, closed: true })).toBe(true);
  expect(shows(done, { ...NO_FILTER, statuses: ["done"] })).toBe(true);
  expect(shows(big, { ...NO_FILTER, phases: ["now"] })).toBe(false);
  expect(shows(big, { ...NO_FILTER, sizes: ["none"] })).toBe(false);
  expect(shows(big, { ...NO_FILTER, q: "parser big" })).toBe(true);
  expect(shows(big, { ...NO_FILTER, q: "parser small" })).toBe(false);
  expect(progressOf([done, big, goal("y", 1, { status: "dropped" })])).toMatchObject({ done: 1, open: 1, share: 0.5 });
  // An open maybe counts as open, not for the share.
  expect(progressOf([done, big, goal("m", 1, { phase: "maybe" })])).toMatchObject({ done: 1, open: 2, total: 2, share: 0.5 });
});

test("trapEditOp sends only changed fields and clears an emptied body", () => {
  const trap = { id: "t", title: "a", body: "b" };
  expect(trapEditOp(trap, { title: "a", body: "b" })).toBeNull();
  expect(trapEditOp(trap, { title: "c", body: "b" })).toEqual({ op: "trapEdit", id: "t", title: "c" });
  expect(trapEditOp(trap, { title: "a", body: "" })).toEqual({ op: "trapEdit", id: "t", body: "" });
});

test("burnUp counts goals done and alive by each local day, as upgo dates them", () => {
  const day = (n: number) => `2026-01-0${n}`;
  const items = [
    goal("a", 1, { created: day(1), updated: day(3), status: "done" }),
    goal("b", 1, { created: day(2), updated: day(2) }),
    goal("c", 1, { created: day(2), updated: day(4), status: "dropped" }),
    // An open maybe is left out, a done one counts.
    goal("d", 1, { created: day(1), updated: day(1), phase: "maybe" }),
  ];
  const b = burnUp(items, new Date(2026, 0, 5, 12).getTime());
  expect(b.done).toEqual([0, 0, 1, 1, 1]);
  expect(b.total).toEqual([1, 3, 3, 2, 2]);
  // Local midnights: a UTC midnight reads as the day before west of UTC.
  expect(b.dates).toEqual([1, 2, 3, 4, 5].map((d) => new Date(2026, 0, d).getTime()));
});

test("goalMap ties open goals to section hubs, links related refs once, orders working first", () => {
  const p: Project = {
    ...PROJECT,
    items: [
      goal("a", 1, { related: ["p:b", "p:zz", "other:c"] }),
      goal("b", 1, { phase: "next", related: ["p:a"] }),
      goal("c", 2, { working: true }),
      goal("x", 2, { status: "done" }),
    ],
  };
  const m = goalMap(p, { hub: (s) => s.title, goal: (g) => g.title });
  expect(m.nodes.map((n) => n.id)).toEqual(["section:1", "section:2", "c", "a", "b"]);
  expect(m.links).toEqual([
    { source: "section:2", target: "c" },
    { source: "section:1", target: "a" },
    { source: "section:1", target: "b" },
    { source: "a", target: "b" },
  ]);
  expect(m.runs).toEqual([
    { kind: "hub", count: 2 },
    { kind: "working", count: 1 },
    { kind: "now", count: 1 },
    { kind: "next", count: 1 },
  ]);
  expect(mapColorRules("#g", m.runs)).toContain(".beyGraphView__node:nth-child(n+4):nth-child(-n+4) { --upgo-map-dot: var(--upgo-phase-now); }");
});

test("doneByDay counts done goals per local day of their last update", () => {
  const at = (h: number) => new Date(2026, 0, 5, h).toISOString();
  const days = doneByDay([
    goal("a", 1, { status: "done", updated: at(9) }),
    goal("b", 1, { status: "done", updated: at(23) }),
    goal("c", 1, { updated: at(9) }),
    goal("d", 1, { status: "done", updated: "bad" }),
    goal("e", 1, { status: "done", updated: "2026-01-05" }),
  ]);
  expect(days).toEqual({ "2026-01-05": 3 });
});

test("sortProjects keeps registry order with favourites first; isFinished needs something done", () => {
  const p = (id: string, open: number, done: number, maybe = 0) => ({ id, path: `/x/${id}`, open, done, working: 0, maybe, now: [], next: [], recent: [] });
  expect(sortProjects([p("a", 1, 0), p("b", 1, 0), p("c", 1, 0)], ["c"]).map((x) => x.id)).toEqual(["c", "a", "b"]);
  expect([isFinished(p("a", 0, 2)), isFinished(p("b", 0, 0)), isFinished({ ...p("c", 0, 2), error: "x" }), isFinished(p("d", 1, 2, 1)), isFinished(p("e", 2, 2, 1))]).toEqual([true, false, false, true, false]);
});

test("doneWeeks spans back to the first done day within bounds; doneStats counts week, best, streak, average", () => {
  const today = new Date(2026, 2, 12); // a Thursday
  expect(doneWeeks({}, today, 12, 52)).toBe(12);
  expect(doneWeeks({ "2025-09-01": 1 }, today, 12, 52)).toBe(28);
  expect(doneWeeks({ "2020-01-01": 1 }, today, 12, 52)).toBe(52);
  const days = { "2026-03-12": 1, "2026-03-11": 2, "2026-03-10": 1, "2026-03-08": 3, "2026-03-01": 3 };
  expect(doneStats(days, today, 1)).toEqual({ week: 4, best: { day: "2026-03-08", count: 3 }, streak: 3, average: 2 });
  expect(doneStats({ "2026-03-11": 1 }, today, 0).streak).toBe(1);
});

test("slugify and formatForAgent match upgo's own", () => {
  expect(slugify("  Über Upgo!! v2 ")).toBe("uber-upgo-v2");
  expect(slugify("!!!")).toBe("");
  expect(slugify("a".repeat(40) + " " + "b".repeat(40))).toBe("a".repeat(40));
  expect(formatForAgent([goal("a", 1, { title: "A", body: "x" }), goal("b", 1, { title: "B" })])).toBe("a: A\nx\n\nb: B");
});

test("shows: scope narrows, search reads pointers and notes", () => {
  const g = goal("a", 1, { scope: ["web"], note: "left the cache", pointers: { files: ["core/src/x.ts"] } });
  expect(shows(g, { ...NO_FILTER, scopes: ["web"] })).toBe(true);
  expect(shows(g, { ...NO_FILTER, scopes: ["cli"] })).toBe(false);
  expect(shows(goal("b", 1), { ...NO_FILTER, scopes: ["web"] })).toBe(false);
  expect(shows(g, { ...NO_FILTER, q: "x.ts" })).toBe(true);
  expect(shows(g, { ...NO_FILTER, q: "cache" })).toBe(true);
  expect(shows(g, { ...NO_FILTER, q: "nowhere" })).toBe(false);
});

test("reloading the same data keeps the shown project", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({ ...PROJECT, id: "q" }))));
  const shown = () => useUpgo.getState().details.q.project!;
  await useUpgo.getState().loadProject("q");
  const first = shown();
  await useUpgo.getState().loadProject("q");
  expect(shown()).toBe(first);
});

test("a refused write carries the server's error and its details", async () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ error: "invalid file", details: ["a: too long", "b: unknown"] }), { status: 400 }));
  vi.stubGlobal("fetch", fetchMock);
  await expect(useUpgo.getState().run("p", { op: "done", id: "a" })).rejects.toThrow("invalid file: a: too long; b: unknown");
  expect(fetchMock.mock.calls[0]).toMatchObject(["/api/projects/p/ops", { method: "POST", headers: { "X-Upgo": "1" } }]);
});
