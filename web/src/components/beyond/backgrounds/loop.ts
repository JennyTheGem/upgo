import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { useReduceMotion } from "../animate/useReduceMotion";

// The render loop every animated background shares: a frame cap that sleeps
// between paints instead of waking on every vsync, and one answer to "should it
// move right now".

// How early the timer wakes before `ms`, so it still lands on the frame a plain
// rAF loop would have painted. Follows the worst recent timer lateness, then
// eases back down.
const EARLY_MIN_MS = 3;
const EARLY_MAX_MS = 20;
const EARLY_MARGIN_MS = 2;
// Per wake, so one late timer (a long task) stops costing extra wakes within a second.
const EARLY_DECAY = 0.9;

/** One loop's timer lateness, so a busy loop never makes another wake early. */
export type Wake = { earlyMs: number };
// Starts at the most, so the first wakes land in time before any lateness is measured.
export const createWake = (): Wake => ({ earlyMs: EARLY_MAX_MS });

// requestAnimationFrame after at least `ms`: sleeps through the frames before it
// instead of waking 240 times a second on a 240Hz panel just to skip them.
// Returns a cancel.
export function frameAfter(ms: number, cb: FrameRequestCallback, wake: Wake): () => void {
    let raf = 0;
    const go = () => { raf = requestAnimationFrame(cb); };
    if (!(ms > wake.earlyMs)) {
        go();
        return () => cancelAnimationFrame(raf);
    }
    const wait = ms - wake.earlyMs;
    const due = performance.now() + wait;
    const timer = window.setTimeout(() => {
        const late = performance.now() - due;
        wake.earlyMs = Math.min(EARLY_MAX_MS, Math.max(EARLY_MIN_MS, late + EARLY_MARGIN_MS, wake.earlyMs * EARLY_DECAY));
        go();
    }, wait);
    return () => {
        window.clearTimeout(timer);
        cancelAnimationFrame(raf);
    };
}

// How early a frame may arrive and still paint, so rAF jitter doesn't skip frames
// when the cap matches the refresh rate. Kept under one 240Hz vsync.
const FRAME_SLACK_MS = 2;

export type FrameThrottle = ((now: number) => number | null) & { msUntilDue: () => number; wake: Wake };

// Call with the rAF timestamp; a non-null return means "paint now" and is the ms
// since the previous paint (spanning skipped frames, so time-based loops keep
// their speed). Paints fall on a fixed grid, so the average rate holds.
export function createFrameThrottle(fps: number): FrameThrottle {
    const frameTime = 1000 / fps;
    let painted = performance.now();
    let due = painted + frameTime;
    const throttle = (now: number) => {
        if (now < due - FRAME_SLACK_MS) return null;
        // More than a frame behind (a stall, a paused loop): restart the grid.
        due = (now - due > frameTime ? now : due) + frameTime;
        const elapsed = now - painted;
        painted = now;
        return elapsed;
    };
    return Object.assign(throttle, { msUntilDue: () => due - FRAME_SLACK_MS - performance.now(), wake: createWake() });
}

// requestAnimationFrame for a throttled loop. Ids are never 0, so a loop's
// `raf === 0` "not running" check still holds.
const pending = new Map<number, () => void>();
let seq = 0;

export function requestThrottledFrame(throttle: FrameThrottle, cb: FrameRequestCallback): number {
    const id = ++seq;
    pending.set(id, frameAfter(throttle.msUntilDue(), (t) => {
        pending.delete(id);
        cb(t);
    }, throttle.wake));
    return id;
}

export function cancelThrottledFrame(id: number): void {
    pending.get(id)?.();
    pending.delete(id);
}

/** A `resolution` prop, a share 0 to 1 of the full resolution. Anything else counts as 1. */
export const shareOf = (n: number | undefined) => typeof n === "number" && Number.isFinite(n) ? Math.min(Math.max(n, 0.05), 1) : 1;

/** Calls `cb` when the device pixel ratio changes (browser zoom, another monitor). Returns an unsubscribe. */
export function onPixelRatioChange(cb: () => void): () => void {
    let media: MediaQueryList | undefined;
    // The query matches one ratio, so it is armed again for the new one each time it fires.
    const arm = () => {
        media?.removeEventListener("change", fire);
        media = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
        media?.addEventListener("change", fire);
    };
    const fire = () => {
        arm();
        cb();
    };
    arm();
    return () => media?.removeEventListener("change", fire);
}

let webglOk = false;

// Frees the probe context so remounts don't pile up live contexts. Only a pass is
// cached: a failure can be transient (the context limit), so it is retried.
export function webglSupported(): boolean {
    if (webglOk) return true;
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl") || canvas.getContext("experimental-webgl")) as WebGLRenderingContext | null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return webglOk = !!gl;
}

const subscribeVisibility = (onChange: () => void) => {
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
};
const readVisible = () => document.visibilityState === "visible";

// A data saver or a reduced data preference holds backgrounds still, like reduce motion.
const REDUCED_DATA = "(prefers-reduced-data: reduce)";
const connection = () => (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
const subscribeSaveData = (onChange: () => void) => {
    const media = window.matchMedia?.(REDUCED_DATA);
    const net = connection();
    media?.addEventListener?.("change", onChange);
    net?.addEventListener?.("change", onChange);
    return () => {
        media?.removeEventListener?.("change", onChange);
        net?.removeEventListener?.("change", onChange);
    };
};
const readSaveData = () => !!connection()?.saveData || !!window.matchMedia?.(REDUCED_DATA).matches;

// Whether a background should be moving: not paused, not under reduce motion or
// a data saver, the tab is showing and `target`, when given, is on screen. When
// it is false the background holds a still frame.
export function useRunning(paused = false, target?: RefObject<Element | null>): boolean {
    const reduceMotion = useReduceMotion();
    const saveData = useSyncExternalStore(subscribeSaveData, readSaveData, () => false);
    const visible = useSyncExternalStore(subscribeVisibility, readVisible, () => true);
    const [onScreen, setOnScreen] = useState(true);
    useEffect(() => {
        const el = target?.current;
        if (!el || typeof IntersectionObserver === "undefined") return;
        // Entries queue up in order, so the last one is the current answer.
        const io = new IntersectionObserver((entries) => setOnScreen(entries[entries.length - 1].isIntersecting));
        io.observe(el);
        return () => io.disconnect();
    }, [target]);
    return !paused && !reduceMotion && !saveData && visible && onScreen;
}

const clamp255 = (v: number) => Math.round(Math.min(255, Math.max(0, v)));

// A colour already in a form a canvas hands back: #rrggbb, rgb(), rgba() or color(srgb).
function readRgb(text: string): [number, number, number] | null {
    const hex = /^#([0-9a-f]{6})$/i.exec(text);
    if (hex) {
        const n = parseInt(hex[1], 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    const fn = /^(?:rgba?\(|color\(\s*(srgb)\s)([^)%]*)\)$/i.exec(text);
    const v = fn?.[2].match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi);
    if (!fn || !v || v.length < 3) return null;
    // color(srgb) channels run 0 to 1.
    const k = fn[1] ? 255 : 1;
    return [clamp255(Number(v[0]) * k), clamp255(Number(v[1]) * k), clamp255(Number(v[2]) * k)];
}

// Anything else (oklch, lab, a wide gamut color()): painted and read back as sRGB.
function readPixel(g: CanvasRenderingContext2D): [number, number, number] | null {
    try {
        g.clearRect(0, 0, 1, 1);
        g.fillRect(0, 0, 1, 1);
        const d = g.getImageData(0, 0, 1, 1).data;
        return [d[0], d[1], d[2]];
    } catch {
        return null;
    }
}

// Any CSS colour as [r, g, b], through the canvas parser, so names, rgb(), oklch()
// and resolved custom properties all work. Null when it does not parse.
let probe: CanvasRenderingContext2D | null | undefined;
export function parseColor(color: string): [number, number, number] | null {
    const text = color.trim();
    if (!text) return null;
    const direct = readRgb(text);
    if (direct) return direct;
    probe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!probe) return null;
    probe.fillStyle = "#010203";
    probe.fillStyle = text;
    const out = String(probe.fillStyle);
    if (out === "#010203") return null;
    return readRgb(out) ?? readPixel(probe);
}

// The palette a background draws in when it is given none: the theme's accents,
// read from the element so a scoped theme reaches it.
export const ACCENT_TOKENS = ["--color-accent-solid", "--color-accent-secondary"];

// Bumped when the root may have new colours: its class or style changed, or a
// colour token finished its transition. One observer for every background.
export let themeVersion = 0;
const themeListeners = new Set<() => void>();
let themeWatch: (() => void) | null = null;

/** Calls `cb` whenever the theme's colours may have changed. Returns an unsubscribe. */
export function onThemeChange(cb: () => void): () => void {
    themeListeners.add(cb);
    if (!themeWatch && typeof MutationObserver !== "undefined") {
        const root = document.documentElement;
        const bump = () => {
            themeVersion++;
            themeListeners.forEach((l) => l());
        };
        const ended = (e: TransitionEvent) => {
            if (e.target === root && e.propertyName.startsWith("--color-")) bump();
        };
        const observer = new MutationObserver(bump);
        observer.observe(root, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
        root.addEventListener("transitionend", ended);
        themeWatch = () => {
            observer.disconnect();
            root.removeEventListener("transitionend", ended);
        };
    }
    return () => {
        themeListeners.delete(cb);
        if (themeListeners.size || !themeWatch) return;
        themeWatch();
        themeWatch = null;
    };
}
export function tokenColors(el: Element, tokens = ACCENT_TOKENS): string[] {
    const style = getComputedStyle(el);
    return tokens.map((t) => style.getPropertyValue(t).trim()).filter(Boolean);
}

const VAR = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g;

/** A colour with its `var(--x)` read from `el`, since the canvas parser cannot see custom properties. */
export function resolveVars(color: string, el: Element): string {
    if (!color.includes("var(")) return color;
    const style = getComputedStyle(el);
    // A few rounds, for a token that points at another token.
    for (let i = 0; i < 4 && color.includes("var("); i++) {
        color = color.replace(VAR, (_, name: string, fallback?: string) => style.getPropertyValue(name).trim() || fallback?.trim() || "");
    }
    return color;
}

/** The colours given, or the theme's tokens, as RGB. Unparseable colours are left out. */
export function paletteOf(el: Element, colors?: string[], tokens?: string[]): [number, number, number][] {
    return (colors?.length ? colors.map((c) => resolveVars(c, el)) : tokenColors(el, tokens))
        .map(parseColor)
        .filter((c): c is [number, number, number] => !!c);
}

