import { animate, motionValue } from "../../animate/motion";
import type { Transition } from "../../animate/motion";
import { project, velocityOf } from "../../animate/release";
import type { Sample } from "../../animate/release";

// Px a mouse moves before a press becomes a drag, so a click still selects.
const DRAG_SLOP = 6;
// Ms of pointer history the release speed is read from.
const VELOCITY_WINDOW = 80;
// How far a throw coasts, as scroll deceleration.
const DECELERATION = 0.998;
// A wheel line in px, for wheels that count in lines.
const LINE = 16;

export type RowScrollSprings = { reduceMotion: boolean; settle: Transition; release: Transition };

/**
 * Lets a mouse scroll a sideways row: a vertical wheel moves it along, and a drag moves it 1:1 and coasts on release.
 * Touch, pens, trackpads and Shift with the wheel already scroll it natively. Returns the cleanup.
 */
export function attachRowScroll(el: HTMLElement, springs: () => RowScrollSprings) {
    const left = motionValue(el.scrollLeft);
    const off = left.on("change", (v) => { el.scrollLeft = v; });
    let dest = el.scrollLeft;

    const dir = () => (getComputedStyle(el).direction === "rtl" ? -1 : 1);
    // An RTL row scrolls from 0 to minus its overflow.
    const clamp = (v: number) => {
        const max = Math.max(0, el.scrollWidth - el.clientWidth);
        return dir() < 0 ? Math.min(0, Math.max(-max, v)) : Math.min(max, Math.max(0, v));
    };
    // Starts from the live offset, so a glide already running turns from where it is.
    const glide = (to: number, transition: Transition) => {
        dest = clamp(to);
        if (!left.isAnimating()) left.jump(el.scrollLeft);
        if (springs().reduceMotion) {
            left.stop();
            left.jump(dest);
            return;
        }
        animate(left, dest, transition);
    };
    const stop = () => left.stop();

    const wheel = (e: WheelEvent) => {
        if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) {
            stop();
            return;
        }
        const unit = e.deltaMode === 1 ? LINE : e.deltaMode === 2 ? el.clientWidth : 1;
        const from = left.isAnimating() ? dest : el.scrollLeft;
        const to = clamp(from + dir() * e.deltaY * unit);
        // At the end of the row the page scrolls on.
        if (to === clamp(from)) return;
        e.preventDefault();
        glide(to, springs().settle);
    };

    let press: { x: number; left: number; id: number } | null = null;
    let dragging = false;
    let samples: Sample[] = [];
    const swallow = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
    };

    const down = (e: PointerEvent) => {
        stop();
        press = e.pointerType === "mouse" && e.button === 0 ? { x: e.clientX, left: el.scrollLeft, id: e.pointerId } : null;
        dragging = false;
        samples = press ? [{ x: e.clientX, t: e.timeStamp }] : [];
    };
    const move = (e: PointerEvent) => {
        if (!press || e.pointerId !== press.id) return;
        // The button came up outside the row.
        if (!(e.buttons & 1)) {
            press = null;
            return;
        }
        const dx = e.clientX - press.x;
        if (!dragging) {
            if (Math.abs(dx) < DRAG_SLOP || el.scrollWidth <= el.clientWidth) return;
            dragging = true;
            el.setPointerCapture?.(e.pointerId);
            el.setAttribute("data-dragging", "");
        }
        el.scrollLeft = press.left - dx;
        samples.push({ x: e.clientX, t: e.timeStamp });
        samples = samples.filter((s) => e.timeStamp - s.t <= VELOCITY_WINDOW);
    };
    const up = (e: PointerEvent) => {
        if (!press || e.pointerId !== press.id) return;
        press = null;
        if (!dragging) return;
        dragging = false;
        el.removeAttribute("data-dragging");
        // The release is not a click on the tab under the pointer.
        el.addEventListener("click", swallow, { capture: true, once: true });
        window.setTimeout(() => el.removeEventListener("click", swallow, true));
        // The row moves against the pointer, so it coasts the other way.
        const velocity = e.type === "pointerup" ? -velocityOf([...samples, { x: e.clientX, t: e.timeStamp }], VELOCITY_WINDOW) : 0;
        glide(el.scrollLeft + project(velocity, DECELERATION), { ...springs().release, velocity });
    };

    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("touchstart", stop, { passive: true });
    el.addEventListener("keydown", stop);
    return () => {
        el.removeEventListener("wheel", wheel);
        el.removeEventListener("pointerdown", down);
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
        el.removeEventListener("touchstart", stop);
        el.removeEventListener("keydown", stop);
        el.removeEventListener("click", swallow, true);
        off();
        left.stop();
    };
}
