import { createContext, useContext } from "react";

// Where floating children (a select list, a tooltip, a menu) portal to. A modal
// provides its own layer, because everything outside it is inert, so a list
// portaled to the body would be drawn but could not be clicked.
export const PortalTargetContext = createContext<HTMLElement | null>(null);

/** The layer to portal into, or null for the body. Read the body at portal time, not in render, so SSR never touches document. */
export function usePortalTarget(): HTMLElement | null {
    return useContext(PortalTargetContext);
}

/** Marks an OverlayFrame. It contains fixed children, so they place against it instead of the window. */
export const FRAME_CLASS = "beyOverlayFrame";

type Rect = { left: number; top: number; width: number; height: number };

/**
 * The anchor's rect in the space `floating` is placed in, that space's size (the
 * window, or the OverlayFrame around it) and the floating box's writing direction.
 * Pass all three to popoverPosition.
 */
export function placeSpace(
    floating: Element,
    anchor: Rect,
): { box: Rect; viewport?: { width: number; height: number }; dir: "ltr" | "rtl" } {
    const dir = getComputedStyle(floating).direction === "rtl" ? "rtl" : "ltr";
    const frame = floating.closest(`.${FRAME_CLASS}`);
    if (!frame) return { box: anchor, dir };
    // Fixed children sit in the frame's padding box, inside its border.
    const f = frame.getBoundingClientRect();
    const left = f.left + frame.clientLeft;
    const top = f.top + frame.clientTop;
    return {
        box: { left: anchor.left - left, top: anchor.top - top, width: anchor.width, height: anchor.height },
        viewport: { width: frame.clientWidth, height: frame.clientHeight },
        dir,
    };
}
