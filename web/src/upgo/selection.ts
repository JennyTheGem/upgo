import { useRef, useState } from "react";

import { rangeIds } from "./suggestionOps";

/** Picked ids over a list in display order: a click toggles, shift-click takes the range from the last pick. */
export function useSelection(order: string[]) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | null>(null);

  const set = (ids: string[], on: boolean) =>
    setSelected((cur) => {
      const next = new Set(cur);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const pick = (id: string, shift: boolean) => {
    const ids = shift ? rangeIds(order, anchor.current, id) : [id];
    anchor.current = id;
    set(ids, !selected.has(id));
  };

  // Picks that left the list (done, filtered out, deleted elsewhere) stop counting.
  const shown = new Set(order);
  const visible: ReadonlySet<string> = [...selected].every((id) => shown.has(id)) ? selected : new Set([...selected].filter((id) => shown.has(id)));

  return { selected: visible, pick, set, clear: () => setSelected(new Set()) };
}
