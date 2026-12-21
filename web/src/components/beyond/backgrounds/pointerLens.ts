import { useEffect, useRef, type RefObject } from "react";
import { sceneSizes, type Uniforms } from "./shader";

// Calibration knobs.
const CONFIG = {
    // Seconds to catch up with the pointer, and the quickest a prop can ask for.
    response: 0.4,
    minResponse: 0.02,
    // How fast the lens fades in or out against how fast it follows.
    fadeShare: 0.8,
    // Longest step, so a stall doesn't jump the lens.
    maxDt: 0.1,
};

type Point = { x: number; y: number };
type Lens = Point & { pointer: Point | null; hover: number; last: number };
type Rates = { follow: number; fade: number };

const idle: Uniforms = { uPointer: [0, 0], uHover: 0 };

// One frame of the lens, eased after the pointer in client px so a scroll under
// a still pointer moves it right. Its place goes out in scene px, rows bottom up.
function frame(s: Lens, canvas: HTMLCanvasElement | null, rates: Rates): Uniforms {
    const now = performance.now();
    const dt = s.last ? Math.min((now - s.last) / 1000, CONFIG.maxDt) : 0;
    s.last = now;
    const box = canvas?.getBoundingClientRect();
    if (!canvas || !box?.width || !box.height) return idle;
    const p = s.pointer;
    const inside = !!p && p.x >= box.left && p.x <= box.right && p.y >= box.top && p.y <= box.bottom;
    if (inside) {
        // Comes in where the pointer is, not gliding from where it last left.
        if (s.hover < 0.01) Object.assign(s, { x: p.x, y: p.y });
        const k = 1 - Math.exp(-dt * rates.follow);
        s.x += (p.x - s.x) * k;
        s.y += (p.y - s.y) * k;
    }
    s.hover += ((inside ? 1 : 0) - s.hover) * (1 - Math.exp(-dt * rates.fade));
    if (s.hover < 0.001) s.hover = 0;
    // A two pass scene renders at its own size, not the canvas's.
    const [w, h] = sceneSizes.get(canvas) ?? [canvas.width, canvas.height];
    return {
        uPointer: [(s.x - box.left) * (w / box.width), (box.bottom - s.y) * (h / box.height)],
        uHover: s.hover,
    };
}

/**
 * The pointer for a shader background: `uPointer` (scene px, rows bottom up)
 * eases after it over `response` seconds and `uHover` fades 0 to 1 while it is
 * over the canvas. Call the returned function in `uniforms`. Off, it reports no pointer.
 */
export function usePointerLens(
    reacts: boolean,
    canvasRef: RefObject<HTMLCanvasElement | null>,
    response = CONFIG.response,
): () => Uniforms {
    const follow = 1 / Math.max(CONFIG.minResponse, Number.isFinite(response) ? response : CONFIG.response);
    const rates = { follow, fade: follow * CONFIG.fadeShare };
    const lens = useRef<Lens>({ x: 0, y: 0, pointer: null, hover: 0, last: 0 });

    useEffect(() => {
        const s = lens.current;
        if (!reacts) {
            s.pointer = null;
            s.hover = 0;
            return;
        }
        const move = (e: PointerEvent) => { s.pointer = { x: e.clientX, y: e.clientY }; };
        const leave = () => { s.pointer = null; };
        // A lifted finger is gone; a mouse stays until it leaves the window.
        const up = (e: PointerEvent) => { if (e.pointerType !== "mouse") leave(); };
        const root = document.documentElement;
        window.addEventListener("pointermove", move, { passive: true });
        window.addEventListener("pointerdown", move, { passive: true });
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", leave);
        root.addEventListener("pointerleave", leave);
        return () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerdown", move);
            window.removeEventListener("pointerup", up);
            window.removeEventListener("pointercancel", leave);
            root.removeEventListener("pointerleave", leave);
            leave();
        };
    }, [reacts]);

    return () => (reacts ? frame(lens.current, canvasRef.current, rates) : idle);
}
