import { rubberband, velocityOf, type Sample } from "../../animate/release";

// A press that travels this far is a swipe, and the click it ends with is swallowed.
const SLOP = 10;
// Release speed is read over this last stretch of the swipe, in ms.
const VELOCITY_WINDOW = 80;
// Controls that use the pointer themselves never start a swipe.
const NO_SWIPE = 'input, textarea, select, [contenteditable="true"], [role="slider"], [data-no-drag]';

export type TrackSwipe = {
    /** Stops a running glide, and says where the track is, in panels, and how many there are. */
    grab: () => { at: number; count: number; moving: boolean };
    /** The track's new position, in panels. */
    move: (at: number) => void;
    /** Let go, moving `velocity` panels a second. */
    release: (velocity: number) => void;
};

/** Moves a panel track with a sideways swipe or mouse drag, 1:1, giving way past either end. */
export function attachTrackSwipe(el: HTMLElement, swipe: TrackSwipe) {
    type Press = { x: number; y: number; id: number; from: number; count: number; width: number; dir: number; caught: boolean };
    let press: Press | null = null;
    let dragging = false;
    let samples: Sample[] = [];

    const place = (p: Press, x: number) => {
        const at = p.from - ((x - p.x) / p.width) * p.dir;
        const last = p.count - 1;
        if (at < 0) return -rubberband(-at * p.width, p.width) / p.width;
        if (at > last) return last + rubberband((at - last) * p.width, p.width) / p.width;
        return at;
    };

    const swallow = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
    };

    const end = (event: Pick<PointerEvent, "pointerId" | "clientX" | "timeStamp">, thrown: boolean) => {
        const p = press;
        if (!p || event.pointerId !== p.id) return;
        const moved = dragging;
        press = null;
        dragging = false;
        el.removeAttribute("data-dragging");
        if (!moved && !p.caught) return;
        // The release is not a click on whatever was under the pointer, nor is catching the track.
        el.addEventListener("click", swallow, { capture: true, once: true });
        window.setTimeout(() => el.removeEventListener("click", swallow, true));
        // Read at release, so a swipe held still before letting go throws nothing.
        const px = thrown && moved ? velocityOf([...samples, { x: event.clientX, t: event.timeStamp }], VELOCITY_WINDOW) : 0;
        swipe.release((-px / p.width) * p.dir);
    };

    const down = (event: PointerEvent) => {
        if (!event.isPrimary) return;
        // A press whose end never came lands first, so the track never stays between panels.
        if (press) end({ pointerId: press.id, clientX: press.x, timeStamp: event.timeStamp }, false);
        if (event.button !== 0 || (event.target as Element).closest(NO_SWIPE)) return;
        // One panel's step: its width plus the gap to the next.
        const rail = el.firstElementChild;
        const width = el.clientWidth + (rail ? parseFloat(getComputedStyle(rail).columnGap) || 0 : 0);
        if (!width) return;
        // Pressing a track still gliding stops it under the pointer.
        const { at, count, moving } = swipe.grab();
        press = { x: event.clientX, y: event.clientY, id: event.pointerId, from: at, count, width, dir: getComputedStyle(el).direction === "rtl" ? -1 : 1, caught: moving };
        dragging = false;
        samples = [{ x: event.clientX, t: event.timeStamp }];
    };

    const move = (event: PointerEvent) => {
        const p = press;
        if (!p || event.pointerId !== p.id) return;
        // The button came up outside the track, so this is a hover, not a drag.
        if (event.pointerType === "mouse" && !(event.buttons & 1)) return end(event, false);
        if (!dragging) {
            const dx = event.clientX - p.x;
            const dy = event.clientY - p.y;
            if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
            // Mostly up or down is the page scrolling.
            if (Math.abs(dy) > Math.abs(dx)) return end(event, false);
            dragging = true;
            // Trails the pointer by the slop, so passing it is no jump.
            p.x += Math.sign(dx) * SLOP;
            el.setPointerCapture?.(event.pointerId);
            el.setAttribute("data-dragging", "");
            window.getSelection?.()?.removeAllRanges();
        }
        swipe.move(place(p, event.clientX));
        samples.push({ x: event.clientX, t: event.timeStamp });
        samples = samples.filter((s) => event.timeStamp - s.t <= VELOCITY_WINDOW);
    };

    const up = (event: PointerEvent) => end(event, true);
    const cancel = (event: PointerEvent) => end(event, false);
    // Links and images inside would start a native drag and steal the swipe.
    const noNativeDrag = (event: DragEvent) => event.preventDefault();

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    // A capture taken away mid swipe ends it, or the next press would find it still held.
    el.addEventListener("lostpointercapture", cancel);
    el.addEventListener("dragstart", noNativeDrag);
    return () => {
        el.removeEventListener("pointerdown", down);
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", cancel);
        el.removeEventListener("lostpointercapture", cancel);
        el.removeEventListener("dragstart", noNativeDrag);
        el.removeAttribute("data-dragging");
    };
}
