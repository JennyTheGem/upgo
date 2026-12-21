import { expect, test, vi } from "vitest";

import { getToasts, toast } from "../../web/src/components/beyond/primitives/toast/toastQueue";
import { offerUndo } from "../../web/src/upgo/offerUndo";
import type { Goal, Op, Project } from "../../web/src/upgo/types";
import { restoreOps } from "../../web/src/upgo/undo";
import { useUpgo } from "../../web/src/upgo/upgoStore";

const goal = (id: string, section: number, extra: Partial<Goal> = {}) =>
  ({ id, section, title: id.toUpperCase(), phase: "next", status: "planned", created: "2026-10-01", updated: "2026-10-12", ...extra }) as Goal;

const items = [goal("a", 1), goal("b", 1, { status: "partial", size: "M", scope: ["web"], pointers: { files: ["x.ts"] } }), goal("c", 2), goal("d", 1)];

test("a deleted goal comes back with its fields, in front of the goal that followed it", () => {
  expect(restoreOps("delete", items[1], items)).toEqual([
    { op: "add", id: "b", title: "B", section: 1, phase: "next", status: "partial", size: "M", scope: ["web"], pointers: { files: ["x.ts"] }, created: "2026-10-01" },
    { op: "move", id: "b", before: "d" },
  ]);
  // Last in its section: added at the end, no move.
  expect(restoreOps("delete", items[3], items)).toHaveLength(1);
});

test("a moved goal goes back in front of its follower, else to the end of its section", () => {
  expect(restoreOps("move", items[0], items)).toEqual([{ op: "move", id: "a", before: "b" }]);
  expect(restoreOps("move", items[3], items)).toEqual([{ op: "move", id: "d", section: 1 }]);
});

test("status changes give back status, note and working mark", () => {
  for (const kind of ["drop", "done", "reopen", "status"] as const) {
    expect(restoreOps(kind, items[1], items)).toEqual([{ op: "edit", id: "b", status: "partial", clear: ["note"] }]);
    expect(restoreOps(kind, goal("w", 1, { note: "kept", working: true }), items)).toEqual([{ op: "edit", id: "w", status: "planned", note: "kept" }, { op: "start", id: "w" }]);
  }
  expect(restoreOps("phase", items[0], items)).toEqual([{ op: "edit", id: "a", phase: "next" }]);
});

test("undo skips followers that left the section, puts back the rest after a failure and can be tried again", async () => {
  let refuse = "d";
  const sent: string[] = [];
  const run = vi.fn(async (_: string, op: Op) => {
    if ("id" in op && op.id === refuse) throw new Error("locked");
    sent.push(`${op.op} ${(op as { id: string }).id}`);
    return {} as Project;
  });
  // a, b and d were deleted; e, the goal after them, has moved to section 2 since.
  const before = [...items, goal("e", 1), goal("f", 1)];
  const { run: real, details } = useUpgo.getState();
  useUpgo.setState({ run, details: { p: { state: "ok", project: { items: [goal("c", 2), goal("e", 2), goal("f", 1)] } as Project } } });
  offerUndo(((key: string) => key) as never, "p", "delete", [before[0], before[1], before[3]], before);
  const undo = () => getToasts()[0].action!();
  undo();
  await vi.waitFor(() => expect(getToasts()[0]).toMatchObject({ variant: "error", actionLabel: "upgo.undo" }));
  expect(sent).toEqual(["add b", "move b", "add a", "move a"]);
  expect(run.mock.calls.filter(([, op]) => op.op === "move").map(([, op]) => op)).toEqual([
    { op: "move", id: "b", before: "f" },
    { op: "move", id: "a", before: "f" },
  ]);
  refuse = "";
  undo();
  await vi.waitFor(() => expect(sent.slice(4)).toEqual(["add d", "move d"]));
  useUpgo.setState({ run: real, details });
  toast.clear();
});
