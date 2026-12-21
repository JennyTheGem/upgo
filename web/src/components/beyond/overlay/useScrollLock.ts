import { useEffect } from "react";

let locks = 0;
let saved = { overflow: "", paddingRight: "" };

/**
 * Stop the page scrolling under an overlay. Counted, so nested overlays release
 * it only when the last one closes. The scrollbar's width becomes padding, so
 * the page does not shift sideways when it disappears.
 */
export function lockScroll(): () => void {
    const root = document.documentElement;
    if (locks++ === 0) {
        saved = { overflow: root.style.overflow, paddingRight: root.style.paddingRight };
        const bar = window.innerWidth - root.clientWidth;
        root.style.overflow = "hidden";
        if (bar > 0) root.style.paddingRight = `${bar}px`;
    }
    let released = false;
    return () => {
        if (released) return;
        released = true;
        if (--locks === 0) {
            root.style.overflow = saved.overflow;
            root.style.paddingRight = saved.paddingRight;
        }
    };
}

/** lockScroll while `active` is true. */
export function useScrollLock(active: boolean): void {
    useEffect(() => (active ? lockScroll() : undefined), [active]);
}
