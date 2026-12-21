import type { TFunction } from "i18next";

import { toast } from "../components/beyond/primitives/toast/toastQueue";
import type { Goal } from "./types";
import { restoreOps, type UndoKind } from "./undo";
import { useUpgo } from "./upgoStore";

/** How long Undo is on offer, in ms. */
const UNDO_MS = 8000;

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A notice with an Undo button. `undo` runs on click; a failure says why and offers it again. */
export function undoToast(t: TFunction, text: string, undo: () => Promise<unknown>) {
  const action = () => void undo().catch((err) => toast.error(t("upgo.failed", { error: message(err) }), { key: "upgo-op", actionLabel: t("upgo.undo"), action }));
  toast.success(text, { key: "upgo-undo", duration: UNDO_MS, actionLabel: t("upgo.undo"), action });
}

/** Offers to put the goals back. `items` is the project's goal order from before the change. */
export function offerUndo(t: TFunction, projectId: string, kind: UndoKind, goals: Goal[], items: readonly Goal[]) {
  if (!goals.length) return;
  const index = (g: Goal) => items.findIndex((x) => x.id === g.id);
  // Last first, so a goal's follower is back before it moves in front of it.
  let left = goals.map((g) => items[index(g)] ?? g).sort((a, b) => index(b) - index(a));
  undoToast(t, t(`upgo.undoToast.${kind}`, { count: goals.length, title: goals[0].title }), async () => {
    const { run } = useUpgo.getState();
    const failed: Goal[] = [];
    let error: unknown;
    for (const g of left) {
      // A follower deleted or moved away since no longer marks the place.
      const now = new Map(useUpgo.getState().details[projectId]?.project?.items.map((x) => [x.id, x.section]));
      const order = items.filter((x) => x.id === g.id || now.get(x.id) === x.section);
      try {
        for (const op of restoreOps(kind, g, order)) await run(projectId, op);
      } catch (err) {
        if (!failed.length) error = err;
        failed.push(g);
      }
    }
    left = failed;
    if (failed.length) throw error;
  });
}
