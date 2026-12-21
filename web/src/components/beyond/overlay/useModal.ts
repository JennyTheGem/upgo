import { useEffect, useRef, type RefObject } from "react";

import { resolveFocusTarget, trapFocus, type FocusTarget } from "./useFocusTrap";
import { lockScroll } from "./useScrollLock";

// Open modals, newest last. Only the top one answers Escape.
const layers: object[] = [];

// Live regions stay live, so announcements still reach a screen reader while a modal is open.
const KEEP = "[aria-live], [role=status], [role=alert], script, style";

// Layers made modal by inertOutside, oldest first, with what each made inert.
const inerted: { layer: HTMLElement; changed: Set<Element> }[] = [];

/** Give back any inert an older modal put on `layer` or around it, so a modal opened over it stays live. */
function reclaim(layer: HTMLElement) {
    for (const { changed } of inerted) {
        for (const el of changed) {
            if (!el.contains(layer)) continue;
            el.removeAttribute("inert");
            changed.delete(el);
        }
    }
}

/**
 * Make everything outside `layer` inert, from the layer up to the body, and
 * return the undo. Siblings added while it holds (a late portal, a new host) go
 * inert too, except a newer modal's layer. The undo lifts only what it set.
 */
export function inertOutside(layer: HTMLElement): () => void {
    reclaim(layer);
    const own = { layer, changed: new Set<Element>() };
    inerted.push(own);
    const mark = (el: Element, path: Element) => {
        if (el === path || el.hasAttribute("inert") || el.matches(KEEP)) return;
        if (inerted.slice(inerted.indexOf(own) + 1).some((newer) => el.contains(newer.layer))) return;
        el.setAttribute("inert", "");
        own.changed.add(el);
    };
    // Each parent on the way up, with its child that leads to the layer.
    const paths = new Map<Element, Element>();
    for (let node: Element = layer; node.parentElement && node !== document.body; node = node.parentElement) {
        paths.set(node.parentElement, node);
        for (const sibling of Array.from(node.parentElement.children)) mark(sibling, node);
    }
    const observer = new MutationObserver((records) => {
        for (const { target, addedNodes } of records) {
            const path = paths.get(target as Element);
            for (const added of Array.from(addedNodes)) {
                if (path && added instanceof Element && added.parentElement === target) mark(added, path);
            }
        }
    });
    paths.forEach((_, parent) => observer.observe(parent, { childList: true }));
    return () => {
        observer.disconnect();
        inerted.splice(inerted.indexOf(own), 1);
        own.changed.forEach((el) => el.removeAttribute("inert"));
    };
}

export type ModalOptions = {
    /** Called on Escape when this is the top modal. Leave it out for one that must be answered. */
    onEscape?: () => void;
    initialFocus?: RefObject<HTMLElement | null>;
    /** Takes focus back on close, read at that moment. Defaults to the element focused before it opened. */
    restoreFocus?: FocusTarget;
};

/**
 * Everything a modal needs while `active`: focus trapped in `box` and returned
 * on close, the page outside `layer` inert, scrolling locked, Escape routed to
 * the top modal only.
 */
export function useModal(
    active: boolean,
    layer: RefObject<HTMLElement | null>,
    box: RefObject<HTMLElement | null>,
    { onEscape, initialFocus, restoreFocus }: ModalOptions = {},
): void {
    const escape = useRef(onEscape);
    const restore = useRef(restoreFocus);
    useEffect(() => {
        escape.current = onEscape;
        restore.current = restoreFocus;
    });

    useEffect(() => {
        const layerNode = layer.current;
        const boxNode = box.current;
        if (!active || !layerNode || !boxNode) return;
        const self = {};
        layers.push(self);
        // An older modal may have made this layer inert before it got here, which would block focus.
        reclaim(layerNode);
        // Focus is taken before the page goes inert, which would drop it.
        const release = trapFocus(boxNode, initialFocus?.current, { restoreFocus: () => resolveFocusTarget(restore.current) });
        const lift = inertOutside(layerNode);
        const unlock = lockScroll();
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || layers[layers.length - 1] !== self || !escape.current) return;
            e.preventDefault();
            escape.current();
        };
        // On window, so a tooltip or menu inside that takes Escape on document runs first.
        window.addEventListener("keydown", onKey);
        return () => {
            layers.splice(layers.indexOf(self), 1);
            window.removeEventListener("keydown", onKey);
            unlock();
            // The opener can only take focus back once it is no longer inert.
            lift();
            release();
        };
    }, [active, layer, box, initialFocus]);
}
