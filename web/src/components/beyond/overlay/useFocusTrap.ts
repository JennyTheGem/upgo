import { useEffect, useRef, type RefObject } from "react";

const CANDIDATES = 'a[href], area[href], button, input:not([type="hidden"]), select, textarea, iframe, [contenteditable], [tabindex]';

// tabIndex ignores CSS, so an element hidden by display or visibility still reports one.
function shown(el: HTMLElement, container: HTMLElement) {
    if (el.checkVisibility) return el.checkVisibility({ visibilityProperty: true });
    const visibility = getComputedStyle(el).visibility;
    if (visibility === "hidden" || visibility === "collapse") return false;
    for (let node: HTMLElement | null = el; node && node !== container.parentElement; node = node.parentElement) {
        if (getComputedStyle(node).display === "none") return false;
    }
    return true;
}

/** Everything inside `container` that Tab can reach, in document order. */
export function tabbables(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(CANDIDATES)).filter(
        (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && !el.closest("[inert], [hidden]") && shown(el, container),
    );
}

/** Where focus returns on release: an element, a ref, or a function read at that moment. */
export type FocusTarget = HTMLElement | null | RefObject<HTMLElement | null> | (() => HTMLElement | null | undefined);

export const resolveFocusTarget = (target: FocusTarget | undefined) => (typeof target === "function" ? target() : target && "current" in target ? target.current : target);

// Open traps, newest last. Only the top one handles Tab, so a dialog opened
// over another keeps its own cycle.
const traps: object[] = [];

/**
 * Keep Tab inside `container`, move focus in, and hand it back on release.
 *
 * Focus goes to `initialFocus`, else the first tabbable element, else the
 * container. Escape stays with the caller: only it knows whether closing is safe.
 * `loose` is for a trap that shares the page with live content: Tab only wraps
 * while focus is inside, and release only hands focus back if it was still there.
 * `restoreFocus` picks where focus goes back to, read on release; else the element
 * focused before. If that is gone, the first tabbable in its nearest surviving ancestor.
 * Returns the release function.
 */
export function trapFocus(
    container: HTMLElement,
    initialFocus?: HTMLElement | null,
    { loose = false, restoreFocus }: { loose?: boolean; restoreFocus?: FocusTarget } = {},
): () => void {
    const self = {};
    traps.push(self);
    const restoreTo = document.activeElement as HTMLElement | null;
    // Kept, so an opener that unmounts still tells where it was.
    const path: HTMLElement[] = [];
    for (let node = restoreTo?.parentElement; node && node !== document.body; node = node.parentElement) path.push(node);
    (initialFocus ?? tabbables(container)[0] ?? container).focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
        if (e.key !== "Tab" || traps[traps.length - 1] !== self) return;
        const focused = document.activeElement;
        if (loose && !container.contains(focused)) return;
        const items = tabbables(container);
        if (!items.length) {
            e.preventDefault();
            return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        const inside = container.contains(focused);
        // A container holding focus itself is the start of the cycle.
        if (e.shiftKey && (focused === first || focused === container || !inside)) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && (focused === last || !inside)) {
            e.preventDefault();
            first.focus();
        }
    };
    document.addEventListener("keydown", onKey);

    return () => {
        traps.splice(traps.indexOf(self), 1);
        document.removeEventListener("keydown", onKey);
        // An inert container drops its focus to the body, which still counts as inside.
        const held = container.contains(document.activeElement) || document.activeElement === document.body;
        if (loose && !held) return;
        const live = (el: HTMLElement | null | undefined) => (el?.isConnected && !el.closest("[inert]") ? el : null);
        const target = live(resolveFocusTarget(restoreFocus)) ?? live(restoreTo);
        if (target) return target.focus({ preventScroll: true });
        // A tick later, so an app that moves focus itself on close wins; only lost focus is caught.
        queueMicrotask(() => {
            const active = document.activeElement;
            if (active && active !== document.body && active.isConnected && !container.contains(active)) return;
            for (const node of path) {
                // Never back into the closing container, which may sit in the same ancestor.
                const first = live(node) && tabbables(node).find((el) => !container.contains(el));
                if (first) return first.focus({ preventScroll: true });
            }
        });
    };
}

/** trapFocus while `active` is true. */
export function useFocusTrap(
    active: boolean,
    container: RefObject<HTMLElement | null>,
    initialFocus?: RefObject<HTMLElement | null>,
    restoreFocus?: FocusTarget,
): void {
    const restore = useRef(restoreFocus);
    useEffect(() => {
        restore.current = restoreFocus;
    });
    useEffect(() => {
        const node = container.current;
        if (!active || !node) return;
        return trapFocus(node, initialFocus?.current, { restoreFocus: () => resolveFocusTarget(restore.current) });
    }, [active, container, initialFocus]);
}
