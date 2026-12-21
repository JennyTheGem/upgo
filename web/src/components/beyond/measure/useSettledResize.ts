import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Calls `onSettle` once on mount, then once each resize of `ref` has stopped for `wait` ms,
 * instead of on every frame of an animated resize. `onSettle` need not be stable.
 */
export function useSettledResize(
    ref: RefObject<Element | null>,
    onSettle: (entry: ResizeObserverEntry) => void,
    wait = 100,
): void {
    const latest = useRef(onSettle);
    useLayoutEffect(() => { latest.current = onSettle; });

    useEffect(() => {
        const el = ref.current;
        if (!el || typeof ResizeObserver === "undefined") return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let first = true;
        const observer = new ResizeObserver((entries) => {
            const entry = entries[entries.length - 1];
            clearTimeout(timer);
            if (first) {
                first = false;
                latest.current(entry);
            } else {
                timer = setTimeout(() => latest.current(entry), wait);
            }
        });
        observer.observe(el);
        return () => {
            observer.disconnect();
            clearTimeout(timer);
        };
    }, [ref, wait]);
}
