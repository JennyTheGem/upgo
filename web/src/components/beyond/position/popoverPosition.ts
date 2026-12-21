// Placement for anything that floats next to an anchor: tooltips, menus,
// popovers, a context menu at a point. Plain math, no DOM writes.

export type Side = "top" | "right" | "bottom" | "left";
/** A physical side, or one that follows the writing direction: inline-end is right in LTR, left in RTL. */
export type PlaceSide = Side | "inline-start" | "inline-end";
export type Align = "start" | "center" | "end";
export type Dir = "ltr" | "rtl";
/** A DOMRect fits, as does pointRect() for a context menu. */
export type Box = { left: number; top: number; width: number; height: number };
export type Size = { width: number; height: number };

export type PlaceOptions = {
    /** The side of the anchor to open on. Default "bottom". */
    side?: PlaceSide;
    /** Where along that side. "start" is the anchor's top edge, or its inline start (left in LTR, right in RTL). Default "center". */
    align?: Align;
    /** Writing direction, for "start", "end" and the inline sides. placeSpace() reads it. Default "ltr". */
    dir?: Dir;
    /** Gap between the anchor and the floating box. Default 8. */
    offset?: number;
    /** Closest the box may come to a viewport edge, or per edge (a tab bar, a safe area). Edges left out stay 8. Default 8. */
    margin?: number | Partial<Record<Side, number>>;
    /** Defaults to the visual viewport, so an on-screen keyboard or a pinch zoom counts. */
    viewport?: Size;
    /** Move to the other side or alignment when that one has more room. Default true. */
    flip?: boolean;
};

export type Placement = {
    /** Viewport coordinates for a position: fixed box. */
    x: number;
    y: number;
    /** Where it ended up after flipping, always physical. */
    side: Side;
    /** Logical like the option, so it can be passed back with the same dir. */
    align: Align;
    /** The most room on the resolved side, to cap a scrolling panel with. */
    maxWidth: number;
    maxHeight: number;
};

const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };
const OTHER_END: Record<Align, Align> = { start: "end", end: "start", center: "center" };

/** Like Math.min(max(...)), but min wins when the range is empty. */
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** A zero size anchor, for a menu opened where the pointer is. */
export const pointRect = (x: number, y: number): Box => ({ left: x, top: y, width: 0, height: 0 });

/** The part of the window the user can see, in the same coordinates as getBoundingClientRect(). */
function visibleArea(): Box {
    const v = window.visualViewport;
    return v
        ? { left: v.offsetLeft, top: v.offsetTop, width: v.width, height: v.height }
        : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
}

export function popoverPosition(anchor: Box, floating: Size, options: PlaceOptions = {}): Placement {
    const { side: asked = "bottom", align: alignAs = "center", dir = "ltr", offset = 8, margin = 8, flip = true } = options;
    const area = options.viewport ? { left: 0, top: 0, ...options.viewport } : visibleArea();
    const m = typeof margin === "number" ? { top: margin, right: margin, bottom: margin, left: margin } : { top: 8, right: 8, bottom: 8, left: 8, ...margin };
    const minX = area.left + m.left;
    const maxX = area.left + area.width - m.right;
    const minY = area.top + m.top;
    const maxY = area.top + area.height - m.bottom;
    const right = anchor.left + anchor.width;
    const bottom = anchor.top + anchor.height;
    const rtl = dir === "rtl";

    const room = (s: Side) =>
        (s === "top" ? anchor.top - minY : s === "bottom" ? maxY - bottom : s === "left" ? anchor.left - minX : maxX - right) - offset;
    const vertical = (s: Side) => s === "top" || s === "bottom";
    const need = (s: Side) => (vertical(s) ? floating.height : floating.width);

    let side: Side = asked === "inline-start" ? (rtl ? "right" : "left") : asked === "inline-end" ? (rtl ? "left" : "right") : asked;
    if (flip && room(side) < need(side) && room(OPPOSITE[side]) > room(side)) side = OPPOSITE[side];

    // The cross axis: x under a top or bottom side, y beside a left or right one. RTL mirrors only x.
    const [start, length, size, lo, hi] = vertical(side)
        ? [anchor.left, anchor.width, floating.width, minX, maxX]
        : [anchor.top, anchor.height, floating.height, minY, maxY];
    const mirror = rtl && vertical(side);
    const crossAt = (a: Align) => {
        const at = mirror ? OTHER_END[a] : a;
        return at === "start" ? start : at === "end" ? start + length - size : start + length / 2 - size / 2;
    };
    const overflow = (at: number) => Math.max(0, lo - at) + Math.max(0, at + size - hi);
    let align = alignAs;
    if (flip && overflow(crossAt(OTHER_END[align])) < overflow(crossAt(align))) align = OTHER_END[align];
    const cross = crossAt(align);

    const main =
        side === "top" ? anchor.top - offset - floating.height
        : side === "bottom" ? bottom + offset
        : side === "left" ? anchor.left - offset - floating.width
        : right + offset;

    const [x, y] = vertical(side) ? [cross, main] : [main, cross];
    const spare = Math.max(0, room(side));
    // The cross axis gets the whole span: a box that does not fit its alignment slides along it instead.
    return {
        x: clamp(x, minX, maxX - floating.width),
        y: clamp(y, minY, maxY - floating.height),
        side,
        align,
        maxWidth: vertical(side) ? Math.max(0, maxX - minX) : spare,
        maxHeight: vertical(side) ? spare : Math.max(0, maxY - minY),
    };
}

/** A CSS transform-origin on the edge facing the anchor, at the anchor's centre, so the box grows out of it. */
export function originFor(anchor: Box, placed: Pick<Placement, "x" | "y" | "side">, floating: Size): string {
    const x = clamp(anchor.left + anchor.width / 2 - placed.x, 0, floating.width);
    const y = clamp(anchor.top + anchor.height / 2 - placed.y, 0, floating.height);
    if (placed.side === "bottom") return `${x}px 0px`;
    if (placed.side === "top") return `${x}px ${floating.height}px`;
    return placed.side === "right" ? `0px ${y}px` : `${floating.width}px ${y}px`;
}
