import { useEffect, useLayoutEffect, useRef, useState } from "react";

export type MeasuredSizesOptions<K> = {
    on: boolean;
    /** The mounted elements by key, read after every render and whenever one resizes. */
    entries: () => Iterable<readonly [K, HTMLElement]>;
    /** A height until one is measured. Unmeasured keys take the average of measured keys with the same estimate. */
    estimate: number | ((key: K) => number);
    /** Runs with each read, for gaps and paddings. */
    extra?: () => void;
    /** While true, measured heights are dropped (results that came and went). */
    forget?: boolean;
};

/** The `[data-entry]` elements inside `root`, keyed by their `data-entry`. */
export const dataEntries = (root: HTMLElement | null) =>
    Array.from(root?.querySelectorAll<HTMLElement>("[data-entry]") ?? [], (el) => [el.dataset.entry!, el] as const);

/** Heights kept by key while `on`. Returns a key's height, or its estimate until it is measured. */
export function useMeasuredSizes<K = string>({ on, entries, estimate, extra, forget }: MeasuredSizesOptions<K>) {
    const [heights] = useState(() => new Map<K, number>());
    const [, setMeasured] = useState(0);

    const measure = () => {
        let changed = false;
        for (const [k, el] of entries()) {
            const h = el.offsetHeight;
            if (h && heights.get(k) !== h) {
                heights.set(k, h);
                changed = true;
            }
        }
        extra?.();
        if (changed) setMeasured((n) => n + 1);
    };
    // An entry that changes height on its own (text size, a wrap, a fold) moves everything below it.
    const remeasure = useRef(measure);
    const [watch, setWatch] = useState<{ observer: ResizeObserver; seen: Set<HTMLElement> } | null>(null);
    useEffect(() => {
        if (!on || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(() => remeasure.current());
        setWatch({ observer, seen: new Set() });
        return () => {
            observer.disconnect();
            setWatch(null);
        };
    }, [on]);
    useLayoutEffect(() => {
        remeasure.current = measure;
        if (!on) return;
        remeasure.current();
        if (!watch) return;
        const now = new Set(Array.from(entries(), ([, el]) => el));
        for (const el of watch.seen) {
            if (now.has(el)) continue;
            watch.observer.unobserve(el);
            watch.seen.delete(el);
        }
        for (const el of now) {
            if (watch.seen.has(el)) continue;
            watch.observer.observe(el);
            watch.seen.add(el);
        }
    });
    useEffect(() => {
        if (forget) heights.clear();
    }, [forget, heights]);

    const guess = typeof estimate === "number" ? () => estimate : estimate;
    const avg = new Map<number, [sum: number, n: number]>();
    if (on) {
        for (const [k, h] of heights) {
            const g = guess(k);
            const s = avg.get(g) ?? [0, 0];
            avg.set(g, [s[0] + h, s[1] + 1]);
        }
    }
    return (key: K) => {
        const h = heights.get(key);
        if (h !== undefined) return h;
        const g = guess(key);
        const s = avg.get(g);
        return s ? s[0] / s[1] : g;
    };
}
