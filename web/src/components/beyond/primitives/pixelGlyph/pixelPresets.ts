// The Pixel Glyph's presets as plain functions: how lit one cell is, 0 to 1. Framework free, and
// sampled on any grid size, since every pattern works on cell centres from 0 to 1.

export const PIXEL_PRESETS = [
    "thinking", "searching", "browsing", "solving", "reading", "writing", "editing", "running", "testing", "listening", "speaking",
    "breathing", "loading", "uploading", "downloading", "syncing", "waiting", "asking", "retrying", "alert", "success", "error",
    "offline", "sleeping", "random",
] as const;

export type PixelPreset = (typeof PIXEL_PRESETS)[number];

/** A built-in preset, or a name added with definePixelPreset. */
export type PixelPresetName = PixelPreset | (string & {});

export type PixelPattern = (cell: PixelCell) => number;

const added = new Map<string, { pattern: PixelPattern; label: string }>();

/** What a screen reader hears for each preset when no `label` is given. */
export const PIXEL_LABELS: Record<PixelPreset, string> = {
    thinking: "Thinking",
    searching: "Searching",
    browsing: "Browsing",
    solving: "Solving",
    reading: "Reading",
    writing: "Writing",
    editing: "Editing",
    running: "Running",
    testing: "Testing",
    listening: "Listening",
    speaking: "Speaking",
    breathing: "Breathing",
    loading: "Loading",
    uploading: "Uploading",
    downloading: "Downloading",
    syncing: "Syncing",
    waiting: "Waiting for input",
    asking: "Asking you",
    retrying: "Retrying",
    alert: "Needs attention",
    success: "Done",
    error: "Failed",
    offline: "Offline",
    sleeping: "Idle",
    random: "Working",
};

/**
 * The preset a line of text opens with: "Retrying in 5s" is retrying, "Uploading 12 photos" uploading.
 * Matches a preset's name or its label's first word, so "Done" is success and "Failed" is error.
 */
export function pixelPresetFor(text: string): PixelPresetName | undefined {
    const word = text.trim().split(/[\s.,:;!?]+/)[0]?.toLowerCase();
    if (!word) return undefined;
    return [...PIXEL_PRESETS, ...added.keys()].find((p) => p.toLowerCase() === word || pixelLabel(p).split(" ")[0].toLowerCase() === word);
}

/** Presets whose progress shows as rows filling from the bottom. */
export const PIXEL_PROGRESS: readonly PixelPreset[] = ["loading", "uploading", "downloading"];

/** The colour a preset lights in, when it is not the ink. */
export const PIXEL_TONES: Partial<Record<PixelPreset, "success" | "danger" | "warning" | "quiet">> = {
    success: "success",
    error: "danger",
    alert: "warning",
    asking: "warning",
    offline: "quiet",
    sleeping: "quiet",
};

export type PixelCell = {
    /** Cell centre, 0 to 1, from the left and from the top. */
    x: number;
    y: number;
    /** Cells per side. */
    n: number;
    /** Index in reading order. */
    i: number;
    /** Seconds of motion so far, and since this preset came in. */
    t: number;
    age: number;
    /** A number from the seed, 0 to 1. */
    seed: number;
    /** Voice level, 0 to 1, for listening and speaking. */
    level?: number;
    /** 0 to 1, for the progress presets. */
    progress?: number;
};

const TAU = Math.PI * 2;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => {
    const k = clamp((v - a) / (b - a));
    return k * k * (3 - 2 * k);
};
const frac = (v: number) => v - Math.floor(v);
const cube = (v: number) => v * v * v;
/** A steady pseudo random number, 0 to 1, for a cell index and a salt. */
export const hash = (i: number, salt = 0) => frac(Math.sin(i * 127.1 + salt * 311.7) * 43758.5453);

function segment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
    const dx = bx - ax;
    const dy = by - ay;
    const k = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy));
    return Math.hypot(px - ax - k * dx, py - ay - k * dy);
}

/** Distance to a polyline, points as [x, y] pairs. */
function polyline(px: number, py: number, pts: readonly number[]) {
    let d = Infinity;
    for (let k = 0; k + 3 < pts.length; k += 2) d = Math.min(d, segment(px, py, pts[k], pts[k + 1], pts[k + 2], pts[k + 3]));
    return d;
}

// Marks drawn as strokes at 45 degrees through cell centres. A cell is on when the stroke passes near its
// centre, so the shape stays crisp at any size.
const CHECK = [0.1, 0.7, 0.3, 0.9, 0.9, 0.3];
const CROSS_A = [0.1, 0.1, 0.9, 0.9];
const CROSS_B = [0.9, 0.1, 0.1, 0.9];
const SLASH = [0.9, 0.1, 0.1, 0.9];
const on = (d: number, n: number) => (d <= 0.42 / n ? 1 : 0);

/** The outer ring of cells, and where a cell sits round it, 0 to 1 clockwise from the top left. */
function ring(c: PixelCell) {
    const edge = Math.max(Math.abs(c.x - 0.5), Math.abs(c.y - 0.5)) > 0.5 - 1 / c.n;
    const around = frac(Math.atan2(c.y - 0.5, c.x - 0.5) / TAU + 0.375);
    return { edge, around };
}

/** Rows filling from the bottom to `progress`. */
const fill = (c: PixelCell, progress: number) => smooth(-0.5 / c.n, 0.5 / c.n, progress - (1 - c.y));

/** A comet round the ring: bright head, fading tail. */
function comet(c: PixelCell, head: number, dir: 1 | -1) {
    const { edge, around } = ring(c);
    if (!edge) return 0;
    const behind = frac(dir * (head - around));
    return cube(clamp(1 - behind * 2.4));
}

/** A syllable-like level that rises and falls, for listening and speaking without a real one. */
const voice = (t: number, k: number) => clamp(0.45 + 0.3 * Math.sin(TAU * (t * 1.7 + k)) + 0.25 * Math.sin(TAU * (t * 0.63 + k * 1.7)));

/** A blip at `at` in a cycle from 0 to 1, about a tenth of the cycle wide. */
const blip = (p: number, at: number) => Math.exp(-(((p - at) / 0.06) ** 2));

export const PIXEL_PATTERNS: Record<PixelPreset, PixelPattern> = {
    thinking: (c) => cube(0.5 + 0.5 * Math.sin(TAU * (c.t * (0.35 + 0.4 * hash(c.i, c.seed)) + hash(c.i, c.seed + 1)))),
    searching: (c) => {
        const a = TAU * c.t * 0.45;
        return 1 - smooth(0.6 / c.n, 2.2 / c.n, Math.hypot(c.x - 0.5 - 0.3 * Math.cos(a), c.y - 0.5 - 0.3 * Math.sin(a)));
    },
    // Rows of light drift sideways, each at its own offset, like pages going past.
    browsing: (c) => cube(0.5 + 0.5 * Math.cos(TAU * (c.x + c.t * 0.35 + Math.floor(c.y * c.n) * 0.38))),
    solving: (c) => {
        const a = TAU * c.t * 0.3;
        return 1 - smooth(0.3 / c.n, 0.8 / c.n, Math.abs((c.x - 0.5) * Math.sin(a) - (c.y - 0.5) * Math.cos(a)));
    },
    reading: (c) => {
        const d = Math.abs(frac(c.y - c.t * 0.5 + 0.5) - 0.5);
        return 1 - smooth(0.3 / c.n, 1.4 / c.n, d);
    },
    writing: (c) => {
        const k = frac(c.t * 0.4) * 1.3;
        return clamp((k - c.i / (c.n * c.n)) * 8) * clamp((1.25 - k) * 8);
    },
    // A blinking caret goes back and forth, with the lines before it lit.
    editing: (c) => {
        const col = Math.floor(c.x * c.n);
        const caret = Math.min(c.n - 1, Math.floor((1 - Math.abs(1 - 2 * frac(c.t * 0.25))) * c.n));
        if (col === caret) return 0.55 + 0.45 * cube(0.5 + 0.5 * Math.cos(TAU * c.t * 1.4));
        return col < caret && Math.floor(c.y * c.n) % 2 === 1 ? 0.45 : 0;
    },
    running: (c) => cube(Math.max(0, Math.cos(TAU * (c.t * 0.9 - (c.x + c.y) * 0.8)))),
    // A checker that flips, like a test card.
    testing: (c) => {
        const k = 0.5 + 0.5 * Math.cos(TAU * c.t * 0.5);
        const odd = (Math.floor(c.x * c.n) + Math.floor(c.y * c.n)) % 2;
        return 0.1 + 0.9 * smooth(0.15, 0.85, odd ? k : 1 - k);
    },
    listening: (c) => {
        const col = Math.floor(c.x * c.n);
        const h = 0.15 + 0.85 * (c.level ?? voice(c.t, hash(col, c.seed))) * (0.6 + 0.4 * hash(col, c.seed + 2));
        return 1 - smooth(h - 0.5 / c.n, h + 0.5 / c.n, 1 - c.y);
    },
    speaking: (c) => {
        const col = Math.floor(c.x * c.n);
        const h = 0.08 + 0.42 * (c.level ?? voice(c.t, col * 0.21)) * (1 - 0.6 * Math.abs(c.x - 0.5));
        return 1 - smooth(h - 0.5 / c.n, h + 0.5 / c.n, Math.abs(c.y - 0.5));
    },
    breathing: (c) => {
        const r = 0.12 + 0.32 * (0.5 - 0.5 * Math.cos((TAU * c.t) / 4));
        return 1 - smooth(r - 0.5 / c.n, r + 0.7 / c.n, Math.hypot(c.x - 0.5, c.y - 0.5));
    },
    loading: (c) => (c.progress != null ? Math.max(fill(c, c.progress), 0.35 * comet(c, frac(c.t * 0.6), 1)) : comet(c, frac(c.t * 0.6), 1)),
    uploading: (c) => {
        const arrow = 1 - smooth(0.25 / c.n, 0.9 / c.n, Math.abs(frac(c.y + c.t * 0.5) - (0.3 + Math.abs(c.x - 0.5) * 0.7)));
        return c.progress != null ? Math.max(fill(c, c.progress), 0.35 * arrow) : arrow;
    },
    downloading: (c) => {
        const arrow = 1 - smooth(0.25 / c.n, 0.9 / c.n, Math.abs(frac(c.y - c.t * 0.5) - (0.7 - Math.abs(c.x - 0.5) * 0.7)));
        return c.progress != null ? Math.max(fill(c, c.progress), 0.35 * arrow) : arrow;
    },
    syncing: (c) => {
        const { edge, around } = ring(c);
        return edge ? smooth(0.2, 1, Math.cos(TAU * 2 * (around - c.t * 0.35))) : 0;
    },
    waiting: (c) => (Math.abs(c.y - 0.5) <= 0.5 / c.n + 1e-6 ? 0.25 + 0.75 * cube(0.5 + 0.5 * Math.cos(TAU * (c.t * 0.7 - c.x))) : 0),
    // The edge knocks twice, then waits.
    asking: (c) => {
        if (!ring(c).edge) return 0;
        const p = frac(c.t * 0.5);
        return 0.3 + 0.7 * Math.max(blip(p, 0.08), blip(p, 0.28));
    },
    retrying: (c) => {
        const p = frac(c.t * 0.5);
        return comet(c, p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2, -1);
    },
    alert: (c) => {
        // The middle column, or the middle two on an even grid.
        const middle = Math.abs(c.x - 0.5) <= 0.5 / c.n + 1e-6;
        const mark = middle && (c.y <= 0.55 || c.y > 1 - 1 / c.n) ? 1 : 0;
        return mark * (0.65 + 0.35 * (0.5 + 0.5 * Math.cos(TAU * c.t * 0.6)));
    },
    // The check draws on from left to right as it arrives.
    success: (c) => on(polyline(c.x, c.y, CHECK), c.n) * clamp((c.age * 3.5 - c.x) * 4),
    // The cross grows out from the middle.
    error: (c) => Math.max(on(polyline(c.x, c.y, CROSS_A), c.n), on(polyline(c.x, c.y, CROSS_B), c.n)) * clamp((c.age * 3 - Math.hypot(c.x - 0.5, c.y - 0.5)) * 4),
    offline: (c) => 0.45 * on(polyline(c.x, c.y, SLASH), c.n),
    sleeping: (c) => (0.12 + 0.25 * (0.5 - 0.5 * Math.cos((TAU * c.t) / 6))) * (0.4 + 0.6 * c.y),
    random: (c) => {
        const f = 0.6 + c.seed * 1.4;
        const a = 0.5 + 0.5 * Math.sin(TAU * (c.x * f + c.y * (1.6 - f * 0.5) + c.t * 0.25 + c.seed));
        const b = 0.5 + 0.5 * Math.sin(TAU * (c.y * f * 0.8 - c.x * 0.7 - c.t * 0.18 + c.seed * 3));
        return (a * b) ** 2 * 1.6;
    },
};

const builtIn = (name: string): name is PixelPreset => Object.hasOwn(PIXEL_PATTERNS, name);

/**
 * Adds a preset any Pixel Glyph or Activity Island can show by name. The pattern says how lit one cell is,
 * 0 to 1; the label is what a screen reader hears. A built-in name cannot be replaced.
 */
export function definePixelPreset(name: string, pattern: PixelPattern, label: string) {
    if (builtIn(name)) {
        if (import.meta.env.DEV) console.warn(`[PixelGlyph] "${name}" is a built-in preset and cannot be redefined.`);
        return;
    }
    added.set(name, { pattern, label });
}

/** What a screen reader hears for a preset: its label, or the name of an unknown one. */
export const pixelLabel = (preset: PixelPresetName) => (builtIn(preset) ? PIXEL_LABELS[preset] : (added.get(preset)?.label ?? preset));

export const pixelTone = (preset: PixelPresetName) => (builtIn(preset) ? PIXEL_TONES[preset] : undefined);

/** How lit one cell is for a preset, 0 to 1. An unknown name lights nothing. */
export const pixelLight = (preset: PixelPresetName, cell: PixelCell) => clamp((builtIn(preset) ? PIXEL_PATTERNS[preset] : added.get(preset)?.pattern)?.(cell) ?? 0);

/** A seed as a number from 0 to 1. The same seed gives the same number on every device. */
export function seedOf(seed: string | number = 0) {
    const s = String(seed);
    let h = 0;
    for (let k = 0; k < s.length; k++) h = (h * 31 + s.charCodeAt(k)) | 0;
    return hash(h, 7);
}

/** The time a still frame is drawn at under reduce motion: every pattern has cells lit there. */
export const PIXEL_STILL = 1.4;
