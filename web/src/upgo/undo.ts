import type { Goal, Op } from "./types";

export type UndoKind = "drop" | "delete" | "phase" | "status" | "done" | "reopen" | "move";

/** The goal that follows this one in its section, if any. */
const follower = (goal: Goal, items: readonly Goal[]) => items.slice(items.findIndex((g) => g.id === goal.id) + 1).find((g) => g.section === goal.section);

/**
 * The ops that put a goal back the way it was before a change.
 * `items` is the project's goal order from before the change, so a deleted or moved goal returns to its place.
 */
export function restoreOps(kind: UndoKind, before: Goal, items: readonly Goal[]): Op[] {
  const { id } = before;
  switch (kind) {
    case "phase":
      return [{ op: "edit", id, phase: before.phase }];
    // These touch the note and end the work on it too.
    case "drop":
    case "done":
    case "reopen":
    case "status":
      return [
        { op: "edit", id, status: before.status, ...(before.note ? { note: before.note } : { clear: ["note" as const] }) },
        ...(before.working ? [{ op: "start" as const, id }] : []),
      ];
    case "move": {
      const next = follower(before, items);
      return [next ? { op: "move", id, before: next.id } : { op: "move", id, section: before.section }];
    }
    case "delete": {
      const add: Op = {
        op: "add",
        id,
        title: before.title,
        section: before.section,
        phase: before.phase,
        status: before.status,
        size: before.size,
        body: before.body,
        note: before.note,
        scope: before.scope?.length ? before.scope : undefined,
        related: before.related?.length ? before.related : undefined,
        detail: before.detail,
        pointers: before.pointers && Object.keys(before.pointers).length ? before.pointers : undefined,
        created: before.created,
      };
      const next = follower(before, items);
      return [add, ...(next ? [{ op: "move" as const, id, before: next.id }] : []), ...(before.working ? [{ op: "start" as const, id }] : [])];
    }
  }
}
