import { useEffect, useRef, type RefObject } from "react";
import { useBeyondSettings } from "../settings/settings";
import { createWake, frameAfter, onPixelRatioChange, onThemeChange, paletteOf, shareOf, themeVersion, useRunning } from "./loop";
import "./background.css";

// The loop a canvas background runs on: frame cap, resize, still frames, and a
// resolution that steps down while frames run late and back up when they don't.
// A background only says how to size and draw itself.

export type RGB = [number, number, number];

export type CanvasScene = {
    /** The canvas changed size: CSS px, and the scene's px per CSS px. */
    resize: (width: number, height: number, scale: number) => void;
    /** The canvas stays at full resolution and the scene renders at `scale` on its own, so a pass after it can draw at device pixels. */
    sharp?: boolean;
    /** One frame. `dt` is seconds since the last, 0 for a still frame. */
    draw: (now: number, dt: number) => void;
    destroy?: () => void;
};

/** Canvas px per CSS px: where it starts and how far it may step. Capped by the device pixel ratio. */
export type Resolution = { scale: number; min: number; max: number };

/** Calibration knobs for the resolution steps, checked every `checkMs`. Any left out keep the default. */
export type Adapt = {
    checkMs: number;
    /** Steps down under this share of the frame cap, or when drawing takes this share of a frame. */
    slowRate: number;
    slowWork: number;
    /** Steps up only above this share of the cap with this little work. */
    fullRate: number;
    lightWork: number;
    /** Scale factor per step down and per step up. */
    down: number;
    up: number;
    /** A frame may arrive this early and still paint. */
    slackMs: number;
    /** Longest step in seconds a frame may take, so a stall doesn't teleport anything. */
    maxDt: number;
};

export const ADAPT: Adapt = {
    checkMs: 1000,
    slowRate: 0.75,
    slowWork: 0.5,
    fullRate: 0.9,
    lightWork: 0.15,
    down: 0.85,
    up: 1.05,
    slackMs: 2,
    maxDt: 0.1,
};

/** Seconds a paused toggle takes to slow to rest, and to get back up to speed. */
export const GLIDE = 0.5;

export type CanvasLoop = {
    /** Runs or holds. With `glide` seconds the clock eases to rest (or up to speed) instead of cutting. */
    run: (on: boolean, glide?: number) => void;
    setFps: (fps: number) => void;
    /** A new share of the full resolution, 0 to 1. */
    setShare: (share: number) => void;
    stop: () => void;
};

export function startCanvasLoop(canvas: HTMLCanvasElement, scene: CanvasScene, fps: number, resolution: Resolution, adapt?: Partial<Adapt>, share = 1): CanvasLoop {
    const knobs = { ...ADAPT };
    for (const key of Object.keys(ADAPT) as (keyof Adapt)[]) {
        const v = adapt?.[key];
        if (typeof v === "number" && Number.isFinite(v)) knobs[key] = v;
    }
    share = shareOf(share);
    // The share scales the whole range, so the steps keep working below it.
    const full = () => Math.max(resolution.min, Math.min(resolution.max, window.devicePixelRatio || 1));
    const ceiling = () => full() * share;
    const top = () => Math.min(resolution.scale * share, ceiling());
    let max = 1;
    let frameMs = 1000 / fps;
    let scale = resolution.scale * share;
    let cancel = () => {};
    const wake = createWake();
    let looping = false;
    let lastPaint = 0;
    let due = 0;
    let frames = 0;
    let work = 0;
    let checked = 0;
    // Clock speed, 0 to 1, and where it is heading: a paused toggle glides it.
    let rate = 1;
    let target = 1;
    let glideMs = 0;
    // Resizing clears the canvas, so while looping it waits for the next draw
    // instead of showing a blank frame.
    let resized = false;

    const size = () => {
        resized = false;
        // Read each time: zoom and another monitor change it.
        max = ceiling();
        scale = Math.min(scale, max);
        const w = canvas.clientWidth || 1;
        const h = canvas.clientHeight || 1;
        const out = scene.sharp ? full() : scale;
        const cw = Math.max(1, Math.round(w * out));
        const ch = Math.max(1, Math.round(h * out));
        if (canvas.width !== cw) canvas.width = cw;
        if (canvas.height !== ch) canvas.height = ch;
        scene.resize(w, h, scale);
    };

    const adaptTo = (now: number) => {
        const paintRate = (frames * 1000) / (now - checked);
        const busy = work / frames / frameMs;
        frames = work = 0;
        checked = now;
        let next = scale;
        if (paintRate < fps * knobs.slowRate || busy > knobs.slowWork) next = Math.max(resolution.min * share, scale * knobs.down);
        else if (paintRate > fps * knobs.fullRate && busy < knobs.lightWork) next = Math.min(max, scale * knobs.up);
        if (next !== scale) { scale = next; resized = true; }
    };

    const still = () => {
        if (resized) size();
        scene.draw(performance.now(), 0);
    };

    const tick = (now: number) => {
        if (!looping) return;
        if (now < due - knobs.slackMs) {
            cancel = frameAfter(due - knobs.slackMs - performance.now(), tick, wake);
            return;
        }
        // The first frame moves one frame's worth, so a running scene never sees a still's 0.
        const real = lastPaint ? Math.min((now - lastPaint) / 1000, knobs.maxDt) : frameMs / 1000;
        const step = glideMs ? (real * 1000) / glideMs : 1;
        rate = target ? Math.min(1, rate + step) : Math.max(0, rate - step);
        if (!target && !rate) {
            looping = false;
            return still();
        }
        // Paints fall on a fixed grid, so a cap between refresh multiples keeps its average rate.
        due = (lastPaint && now - due <= frameMs ? due : now) + frameMs;
        lastPaint = now;
        const start = performance.now();
        if (resized) size();
        // Smoothstep, so the clock leaves and reaches its speed without a kink.
        scene.draw(now, real * rate * rate * (3 - 2 * rate));
        work += performance.now() - start;
        frames++;
        if (now - checked >= knobs.checkMs) adaptTo(now);
        cancel = frameAfter(due - knobs.slackMs - performance.now(), tick, wake);
    };

    const run = (on: boolean, glide = 0) => {
        target = on ? 1 : 0;
        glideMs = Number.isFinite(glide) ? Math.max(0, glide) * 1000 : 0;
        if (on) {
            if (!glideMs) rate = 1;
            if (looping) return;
        } else {
            // Gliding to rest: the tick that reaches it draws the still frame.
            if (looping && glideMs) return;
            cancel();
            looping = false;
            if (glideMs) rate = 0;
            return still();
        }
        cancel();
        looping = true;
        lastPaint = due = frames = work = 0;
        checked = performance.now();
        cancel = frameAfter(0, tick, wake);
    };

    const ro = new ResizeObserver(() => {
        if (looping) return void (resized = true);
        size();
        scene.draw(performance.now(), 0);
    });
    size();
    ro.observe(canvas);
    // A new pixel ratio sizes the backing store again, though the CSS size held.
    const unwatchRatio = onPixelRatioChange(() => {
        scale = top();
        resized = true;
        if (!looping) still();
    });
    // A running loop reads new colours on its next frame; a still one draws again.
    const unwatch = onThemeChange(() => {
        if (!looping) scene.draw(performance.now(), 0);
    });

    return {
        run,
        // A new cap takes the next frame, the scene keeps its state.
        setFps: (next) => {
            if (next === fps) return;
            fps = next;
            frameMs = 1000 / fps;
            frames = work = 0;
            checked = performance.now();
            if (!looping) return;
            cancel();
            due = 0;
            cancel = frameAfter(0, tick, wake);
        },
        setShare: (next) => {
            next = shareOf(next);
            if (next === share) return;
            share = next;
            scale = top();
            resized = true;
            if (!looping) still();
        },
        stop: () => {
            looping = false;
            cancel();
            ro.disconnect();
            unwatchRatio();
            unwatch();
            scene.destroy?.();
            // Frees the backing store now, not whenever GC reaches it.
            canvas.width = canvas.height = 0;
        },
    };
}

export type CanvasBackgroundOptions = {
    /** Frame cap. */
    fps: number;
    /** Holds a still frame, slowing to rest over `glide` and back up to speed after. */
    paused?: boolean;
    /** Holds a still frame at once, for a scene with nothing left to move. */
    sleeping?: boolean;
    resolution: Resolution;
    /** Share of `resolution`, 0 to 1. Changes apply live. */
    share?: number;
    /** Seconds a `paused` toggle takes, before the animation speed setting. 0 cuts. */
    glide?: number;
    /** The resolution steps' knobs, read once at mount. */
    adapt?: Partial<Adapt>;
};

// Mounts a scene on a canvas for the component's life. `build` runs once;
// anything it reads should come through a ref, so a prop change reaches the
// running scene without a rebuild. Returns the ref for the canvas.
export function useCanvasBackground(
    build: (canvas: HTMLCanvasElement) => CanvasScene | null,
    { fps, paused = false, sleeping = false, resolution, share = 1, glide = GLIDE, adapt }: CanvasBackgroundOptions,
): RefObject<HTMLCanvasElement | null> {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const loop = useRef<CanvasLoop | null>(null);
    // Reduce motion, a hidden tab or scrolling away cut to the still frame; only `paused` glides.
    const free = useRunning(false, canvasRef);
    const { animationSpeed } = useBeyondSettings();
    const seconds = glide / (animationSpeed > 0 ? animationSpeed : 1);

    useEffect(() => {
        const canvas = canvasRef.current;
        const scene = canvas && build(canvas);
        if (!canvas || !scene) return;
        const current = startCanvasLoop(canvas, scene, fps, resolution, adapt, share);
        loop.current = current;
        return () => {
            current.stop();
            loop.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Every render, after the one above: takes the frame cap and share, starts or stops
    // the loop, and a still frame is drawn again so a prop change shows while it holds.
    useEffect(() => {
        loop.current?.setFps(fps);
        loop.current?.setShare(share);
        loop.current?.run(free && !paused && !sleeping, free && !sleeping ? seconds : 0);
    });

    return canvasRef;
}

// The palette as RGB, parsed again only when the colours change. Without
// colours it reads the theme's accent tokens from `el`, again after a theme change.
export function paletteReader(el: Element) {
    let key: string | undefined;
    let rgb: RGB[] = [];
    return (colors?: string[], tokens?: string[]): RGB[] => {
        // A theme change can move a var() colour too.
        const themed = !colors?.length || colors.some((c) => c.includes("var("));
        const next = `${themed ? `theme:${themeVersion}:` : ""}${colors?.join("|") ?? ""}:${tokens?.join("|") ?? ""}`;
        if (next !== key) {
            key = next;
            rgb = paletteOf(el, colors, tokens);
        }
        return rgb;
    };
}

export const rgba = (c: RGB, a = 1) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;

export const mixRGB = (a: RGB, b: RGB, t: number): RGB => [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
];

// A colour `t` of the way (0 to 1) along the palette, blending between stops.
export function along(palette: RGB[], t: number): RGB {
    if (palette.length < 2) return palette[0] ?? [255, 255, 255];
    const x = Math.min(Math.max(t, 0), 1) * (palette.length - 1);
    const i = Math.min(Math.floor(x), palette.length - 2);
    return mixRGB(palette[i], palette[i + 1], x - i);
}

export const backgroundClass = (name: string, className?: string) =>
    className ? `beyBackground ${name} ${className}` : `beyBackground ${name}`;
