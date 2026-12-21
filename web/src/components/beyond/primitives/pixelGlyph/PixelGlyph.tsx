import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type Ref } from "react";

import { animate, motionValue, type MotionValue } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { useRunning } from "../../backgrounds/loop";
import { useBeyondSettings } from "../../settings/settings";
import { announce } from "../../state/announce";
import { STATUS_DWELL, type Status } from "../../state/status";
import { cx, mergeRef } from "../../utils";
import { PIXEL_PROGRESS, PIXEL_STILL, pixelLabel, pixelLight, pixelTone, seedOf, type PixelPresetName } from "./pixelPresets";
import "./pixelGlyph.css";

export type PixelGlyphProps = {
    /** What it shows: a built-in preset or one added with definePixelPreset. A change blends from one pattern into the next on a spring. */
    preset?: PixelPresetName;
    /** Cells per side, 3 to 8. */
    cells?: number;
    /** Width and height: a number is px, a string any CSS length. Defaults to 1.5rem. */
    size?: number | string;
    /** The lit colour, any CSS colour. Defaults to the secondary accent token; outcomes keep their own. */
    color?: string;
    /** Picks the twinkle and the random look. The same seed looks the same on every device. */
    seed?: string | number;
    /** Motion speed multiplier. */
    speed?: number;
    /** Holds the current frame. Reduce motion, a hidden tab and being off screen hold it too. */
    paused?: boolean;
    /** Listening and speaking: the voice level, 0 to 1. Without it the bars follow a voice-like rhythm. */
    level?: number;
    /** Loading, uploading and downloading: how far along, 0 to 1. Set, rows fill from the bottom and it is a progressbar. */
    progress?: number;
    /** The accessible name, announced when it changes. Defaults to the preset's name; an empty string makes it decorative. */
    label?: string;
    /** An outcome over `preset`: loading shows loading, success and error show theirs, then it returns after the shared dwell. */
    status?: Status;
    successLabel?: string;
    errorLabel?: string;
    ref?: Ref<HTMLSpanElement>;
} & Omit<HTMLAttributes<HTMLSpanElement>, "children" | "color">;

type Layer = { preset: PixelPresetName; weight: MotionValue<number>; since: number };

const clampCells = (n: number) => Math.min(8, Math.max(3, Math.round(n) || 5));

/**
 * A small grid of glowing pixels that shows what the app is doing: thinking, searching, reading, uploading,
 * listening, done, failed and more, each lighting the cells its own way. A sibling of the Status Orb for
 * places where a globe is too much: a line of text, a button, a status pill.
 */
export default function PixelGlyph({
    preset = "thinking",
    cells = 5,
    size = "1.5rem",
    color,
    seed,
    speed = 1,
    paused = false,
    level,
    progress,
    label,
    status,
    successLabel,
    errorLabel,
    className,
    style,
    ref,
    ...rest
}: PixelGlyphProps) {
    const n = clampCells(cells);
    const springs = useSprings();
    const { animationSpeed } = useBeyondSettings();
    const box = useRef<HTMLSpanElement | null>(null);
    const running = useRunning(paused, box);

    // An outcome shows over the preset for the shared dwell; loading stays while it lasts.
    const [outcome, setOutcome] = useState<Status | undefined>(status);
    const [seen, setSeen] = useState(status);
    if (seen !== status) {
        setSeen(status);
        setOutcome(status);
    }
    useEffect(() => {
        if (outcome !== "success" && outcome !== "error") return;
        const t = window.setTimeout(() => setOutcome(undefined), STATUS_DWELL[outcome]);
        return () => window.clearTimeout(t);
    }, [outcome]);
    const shown: PixelPresetName = outcome === "loading" ? "loading" : outcome === "success" ? "success" : outcome === "error" ? "error" : preset;

    // Seconds of motion so far: it only moves while running, at the speed and the animation-speed setting.
    const clock = useRef(PIXEL_STILL);
    const layers = useRef<Layer[]>([]);
    const input = useRef({ level, progress, seed: seedOf(seed), n });
    const draw = useRef(() => {});
    useLayoutEffect(() => {
        input.current = { level, progress, seed: seedOf(seed), n };
        draw.current = () => {
            const el = box.current;
            if (!el) return;
            const { level: lv, progress: pr, seed: sd, n: side } = input.current;
            const t = clock.current;
            const items = el.children;
            for (let i = 0; i < items.length; i++) {
                const x = ((i % side) + 0.5) / side;
                const y = (Math.floor(i / side) + 0.5) / side;
                let lit = 0;
                for (const layer of layers.current) {
                    const w = layer.weight.get();
                    if (w > 0.001) lit += w * pixelLight(layer.preset, { x, y, n: side, i, t, age: t - layer.since, seed: sd, level: lv, progress: pr });
                }
                (items[i] as HTMLElement).style.setProperty("--bey-pixel-lit", lit.toFixed(3));
            }
        };
        draw.current();
    });

    // A new preset comes in at weight 0 and springs up while the others spring down from where they are.
    const live = useRef(springs);
    useLayoutEffect(() => {
        live.current = springs;
    });
    useLayoutEffect(() => {
        const springs = live.current;
        const list = layers.current;
        if (!list.length) {
            list.push({ preset: shown, weight: motionValue(1), since: -Infinity });
            draw.current();
            return;
        }
        if (list[list.length - 1].preset === shown) return;
        // Faded out layers are dropped. An outcome draws on from its start, so it counts its age from now.
        layers.current = list.filter((layer) => layer.weight.get() > 0 || layer.weight.isAnimating());
        layers.current.push({ preset: shown, weight: motionValue(0), since: springs.reduceMotion ? -Infinity : clock.current });
        const runs = layers.current.map((layer, i, all) => {
            const to = i === all.length - 1 ? 1 : 0;
            if (springs.reduceMotion) return void layer.weight.jump(to);
            return animate(layer.weight, to, springs.morph);
        });
        draw.current();
        return () => runs.forEach((r) => r?.stop());
    }, [shown]);

    // Without the loop, each step of a blend redraws.
    useEffect(() => {
        if (running) return;
        const offs = layers.current.map((layer) => layer.weight.on("change", () => draw.current()));
        return () => offs.forEach((off) => off());
    }, [running, shown]);

    useEffect(() => {
        if (!running) return;
        const rate = speed * (animationSpeed > 0 ? animationSpeed : 1);
        let prev = performance.now();
        let id = requestAnimationFrame(function frame(now) {
            // A long gap (a stalled tab) does not jump the pattern ahead.
            clock.current += (Math.min(now - prev, 100) / 1000) * rate;
            prev = now;
            draw.current();
            id = requestAnimationFrame(frame);
        });
        return () => cancelAnimationFrame(id);
    }, [running, speed, animationSpeed]);

    const name = label ?? (shown === "success" ? successLabel : shown === "error" ? errorLabel : undefined) ?? pixelLabel(shown);
    const named = name !== "";
    const said = useRef(name);
    useEffect(() => {
        if (name === said.current) return;
        said.current = name;
        if (name) announce(name);
    }, [name]);

    const determinate = progress != null && (PIXEL_PROGRESS as readonly string[]).includes(shown);
    const vars = { "--bey-pixel-n": n, "--bey-pixel-size": typeof size === "number" ? `${size}px` : size, ...(color ? { "--bey-pixel-ink": color } : {}) };

    return (
        <span
            role={named ? (determinate ? "progressbar" : "img") : undefined}
            aria-label={named ? name : undefined}
            aria-hidden={named ? undefined : true}
            aria-valuemin={named && determinate ? 0 : undefined}
            aria-valuemax={named && determinate ? 100 : undefined}
            aria-valuenow={named && determinate ? Math.round(Math.min(1, Math.max(0, progress)) * 100) : undefined}
            {...rest}
            ref={mergeRef(box, ref)}
            className={cx("beyPixel", className)}
            data-preset={shown}
            data-tone={pixelTone(shown)}
            style={{ ...vars, ...style } as CSSProperties}
        >
            {Array.from({ length: n * n }, (_, i) => (
                <span key={i} className="beyPixel-cell" />
            ))}
        </span>
    );
}
