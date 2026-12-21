import { createContext, useCallback, useLayoutEffect, useRef, type RefObject } from "react";

import { usePersistentState } from "../components/beyond/state/usePersistentState";

/** The project page's scroll box: long lists inside it mount only the rows near the view. */
export const PageScroll = createContext<RefObject<HTMLElement | null>>({ current: null });

/** Row heights in px. upgo.css sizes every row from the --row the list sets. */
export const GOAL_ROW = 52;
export const SUGGESTION_ROW = 72;

export type SectionRow<G, I> =
  | { kind: "head"; key: string; group: G }
  | { kind: "goal"; key: string; group: G; item: I; i: number };

/** Groups as one flat run of fixed-height rows: each heading, then its items. */
export function sectionRows<G, I>(groups: readonly G[], groupKey: (g: G) => string, items: (g: G) => readonly I[], itemKey: (item: I) => string): SectionRow<G, I>[] {
  return groups.flatMap((group) => {
    const k = groupKey(group);
    return [
      { kind: "head" as const, key: `head:${k}`, group },
      ...items(group).map((item, i) => ({ kind: "goal" as const, key: `item:${itemKey(item)}`, group, item, i })),
    ];
  });
}

/**
 * When `motionKey` changes (a section folds or opens), rows glide from where they were to where they are,
 * and new rows fade in. Rows are the list's `<li>`s holding a `[data-row-key]`. Uses `translate`, so it
 * stacks with any transform the list sets itself.
 */
export function useFoldGlide(list: RefObject<HTMLElement | null>, motionKey: string) {
  const tops = useRef(new Map<string, number>());
  const last = useRef(motionKey);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const glide = last.current !== motionKey && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    last.current = motionKey;
    const base = el.getBoundingClientRect().top;
    const next = new Map<string, number>();
    for (const row of el.querySelectorAll<HTMLElement>("[data-row-key]")) {
      const li = row.closest("li");
      if (!li) continue;
      const key = row.dataset.rowKey!;
      const top = li.getBoundingClientRect().top - base;
      next.set(key, top);
      if (!glide || !li.animate) continue;
      const was = tops.current.get(key);
      if (was === undefined) li.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
      else if (Math.abs(was - top) > 0.5) li.animate([{ translate: `0 ${was - top}px` }, { translate: "0 0" }], { duration: 240, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
    }
    tops.current = next;
  });
}

/** Folded section keys, kept per list (and project) across reloads. */
export function useFolded(storageKey: string) {
  const [folded, setFolded] = usePersistentState<string[]>(storageKey, [], { validate: (v) => Array.isArray(v) && v.every((k) => typeof k === "string") });
  const toggle = useCallback((key: string) => setFolded((f) => (f.includes(key) ? f.filter((k) => k !== key) : [...f, key])), [setFolded]);
  return { folded, toggle };
}
