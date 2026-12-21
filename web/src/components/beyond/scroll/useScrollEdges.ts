import { useCallback, useLayoutEffect, useState, type RefObject } from "react";

/** Which edges a scroll container rests at. Inline start and end follow the writing direction. */
export type ScrollEdges = { atTop: boolean; atBottom: boolean; atStart: boolean; atEnd: boolean };

const AT_REST: ScrollEdges = { atTop: true, atBottom: true, atStart: true, atEnd: true };
const same = (a: ScrollEdges, b: ScrollEdges) =>
    a.atTop === b.atTop && a.atBottom === b.atBottom && a.atStart === b.atStart && a.atEnd === b.atEnd;

/**
 * Whether `ref` is scrolled to each of its edges, for edge fades and shadows. A side that
 * does not overflow counts as at both edges. A `column-reverse` scroller (a chat) starts at the
 * bottom and still reports its physical top and bottom. Rechecks on scroll, on resize and on every render.
 */
export function useScrollEdges(ref: RefObject<HTMLElement | null>): ScrollEdges {
    const [edges, setEdges] = useState(AT_REST);

    const check = useCallback(() => {
        const el = ref.current;
        if (!el) return;
        // Right to left and reversed flex scroll to negative offsets from the far edge, so the
        // distance is the absolute value, counted from the edge the content starts at.
        const x = Math.abs(el.scrollLeft);
        const y = Math.abs(el.scrollTop);
        const flow = getComputedStyle(el).flexDirection;
        const fromBottom = flow === "column-reverse";
        const fromEnd = flow === "row-reverse";
        const atOriginY = y <= 1;
        const atFarY = y + el.clientHeight >= el.scrollHeight - 1;
        const atOriginX = x <= 1;
        const atFarX = x + el.clientWidth >= el.scrollWidth - 1;
        const next = {
            atTop: fromBottom ? atFarY : atOriginY,
            atBottom: fromBottom ? atOriginY : atFarY,
            atStart: fromEnd ? atFarX : atOriginX,
            atEnd: fromEnd ? atOriginX : atFarX,
        };
        setEdges((prev) => (same(prev, next) ? prev : next));
    }, [ref]);

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        el.addEventListener("scroll", check, { passive: true });
        // The box or its content changing size moves the edges without a scroll.
        const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(check);
        if (observer) [el, ...el.children].forEach((node) => observer.observe(node));
        return () => {
            el.removeEventListener("scroll", check);
            observer?.disconnect();
        };
    }, [ref, check]);

    useLayoutEffect(check);

    return edges;
}
