import { useRef, useState, type CSSProperties, type RefObject } from "react";

import { useMeasuredSizes } from "./useMeasuredSizes";
import { useVirtualWindow } from "./useVirtualWindow";

export type VirtualRowsOptions<K> = {
    on: boolean;
    /** One stable key per row, in order. */
    keys: readonly K[];
    /** The mounted rows by key. */
    entries: () => Iterable<readonly [K, HTMLElement]>;
    /** The element holding the rows: its padding and row gap place them. */
    list: RefObject<HTMLElement | null>;
    /** The scroller, when it is not `list` itself. */
    scrollRef?: RefObject<HTMLElement | null>;
    /** A row's height until one is measured. */
    estimate?: number;
    overscan?: number;
};

/** The window of rows to mount, each at its measured height (by key), placed absolutely inside the list's padding. */
export function useVirtualRows<K = string>({ on, keys, entries, list, scrollRef, estimate = 36, overscan = 4 }: VirtualRowsOptions<K>) {
    // The list's row gap, its padding, `edges`: padding and border top plus bottom, and `inset`: border and padding above the first row.
    const [box, setBox] = useState({ gap: 0, top: 0, left: 0, right: 0, edges: 0, inset: 0 });
    const none = useRef<HTMLElement | null>(null);
    const heightOf = useMeasuredSizes({
        on, entries, estimate,
        extra: () => {
            if (!list.current) return;
            const css = getComputedStyle(list.current);
            const px = (v: string) => parseFloat(v) || 0;
            const next = {
                gap: px(css.rowGap), top: px(css.paddingTop), left: px(css.paddingLeft), right: px(css.paddingRight),
                edges: px(css.paddingTop) + px(css.paddingBottom) + px(css.borderTopWidth) + px(css.borderBottomWidth),
                inset: px(css.paddingTop) + px(css.borderTopWidth),
            };
            if ((Object.keys(next) as (keyof typeof next)[]).some((k) => next[k] !== box[k])) setBox(next);
        },
    });
    const sizes = on ? keys.map((k) => heightOf(k) + box.gap) : undefined;
    const { start, end, offsets, reveal } = useVirtualWindow({
        count: on ? keys.length : 0, size: estimate, sizes, overscan, keys: on ? keys : undefined,
        // An outer scroller reads the list's border box, so the rows start `inset` below it.
        scrollRef: on ? scrollRef ?? list : none, contentRef: scrollRef ? list : undefined, inset: scrollRef ? box.inset : 0,
    });

    const place = (i: number): CSSProperties | undefined => (offsets ? { top: box.top + offsets[i], left: box.left, right: box.right } : undefined);
    return { start, end, offsets, reveal, place, box, height: offsets ? Math.max(0, offsets[keys.length] - box.gap) : 0 };
}
