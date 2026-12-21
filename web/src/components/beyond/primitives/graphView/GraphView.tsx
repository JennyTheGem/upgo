import { memo, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ComponentProps, type KeyboardEvent, type PointerEvent, type Ref } from "react";
import { GlowCanvas, type GlowProps } from "../../backgrounds/glow";
import type { Uniforms } from "../../backgrounds/shader";
import { useReduceMotion } from "../../animate/useReduceMotion";
import { velocityOf, type Sample } from "../../animate/release";
import { useBeyondSettings } from "../../settings/settings";
import { cx, mergeRef } from "../../utils";
import { clustersOf, DIRECTIONS, MAX_CLUSTERS, nearest, placeBodies, settle, shapeOf, SIM, tick, type Body, type Forces, type GraphLink, type GraphNode, type Sim } from "./graph";
import "./graphView.css";

export type { GraphLink, GraphNode } from "./graph";

export type GraphViewProps = {
    nodes: GraphNode[];
    links: GraphLink[];
    /** The selected node's id. Leave it out to let the graph keep its own. */
    selected?: string | null;
    defaultSelected?: string | null;
    /** A click, tap, Enter or Space on a node. */
    onSelect?: (node: GraphNode) => void;
    /** The graph's accessible name. */
    label?: string;
    /** Read after the graph's name: its size and how to move around. */
    summary?: (nodes: number, links: number) => string;
    /** Read after a node's name: what it links to. */
    describe?: (node: GraphNode, linked: GraphNode[]) => string;
    /** Length a link settles at, in CSS px. */
    linkDistance?: number;
    /** How hard nodes push apart. 1 is the default, 0 none. */
    repulsion?: number;
    /** How hard links pull to their length. 1 is the default. */
    pull?: number;
    /** The grainy glow gathered behind groups of nodes: false leaves it out, an object tunes it. */
    glow?: boolean | GlowSettings;
    /** Wheel, pinch, a drag on the background and the + - 0 keys move around the graph. */
    zoomable?: boolean;
    /** The furthest out and in it zooms, 1 being the whole box. */
    minZoom?: number;
    maxZoom?: number;
    /** Any CSS colours, up to four, for the glow and for the links of the node in focus, from its far end to the node. */
    colors?: string[];
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref" | "children" | "onSelect">;

// Calibration knobs.
const COLORS = ["var(--color-chart-3)", "var(--color-danger)", "var(--color-chart-4)"];
// Px a press travels before it counts as a drag.
const SLOP = 4;
// Box size the layout assumes before it can measure one.
const FALLBACK: [number, number] = [640, 400];
// Px between a box edge and the name tag.
const TAG_EDGE = 8;
// Heat a resize brings, so the layout eases into the new box.
const RESIZE_HEAT = 0.1;
// Weight is every blob's strength; ease is the share the hover light closes per 1/60 s.
// A blob's radius is size times its group's spread plus core times the link length.
// Resolution is the share the smooth scene renders at; its grain stays at device pixels.
const GLOW = { weight: 0.9, ease: 0.16, size: 0.85, core: 0.75, intensity: 0.8, grain: 0.3, resolution: 0.5, dragFps: 60 };
// A dim light right behind the node hovered or focused.
// Its radius is reach times the link length; within lock px of its node it stops gliding and sticks to it.
const SPOT = { strength: 0.2, reach: 0.9, lock: 1 };
// Pan and zoom. ease: seconds the view takes to catch up with a wheel or key. step: one key press.
// wheel and pinch: zoom per wheel px, a trackpad pinch arriving as ctrl + wheel. decay: share of a
// released pan's speed kept per ms. margin: how far past the box it pans, as its share. reveal: px a
// node reached by keyboard keeps from the edge.
const VIEW = { ease: 0.09, step: 1.4, wheel: 0.0015, pinch: 0.01, decay: 0.994, margin: 0.5, reveal: 48 };
// Pointer samples kept for the release speed.
const SAMPLES = 8;
// Ms a link that stopped being lit keeps following its nodes, longer than its fade out, at animation speed 1.
const TRAIL = 700;
// Links per shared rest path, so lighting a node redraws a few short paths, not one long one.
const CHUNK = 128;

const listFormat = new Intl.ListFormat("en", { type: "conjunction" });
const count = (nodes: number, links: number) => `${nodes} ${nodes === 1 ? "node" : "nodes"}, ${links} ${links === 1 ? "link" : "links"}.`;
const SUMMARY = (nodes: number, links: number) => `${count(nodes, links)} Arrow keys move between nodes.`;
const SUMMARY_ZOOM = (nodes: number, links: number) => `${count(nodes, links)} Arrow keys move between nodes, plus and minus zoom, 0 shows it all.`;
const DESCRIBE = (_node: GraphNode, linked: GraphNode[]) => (linked.length ? `Linked to ${listFormat.format(linked.map((n) => n.label))}` : "No links");

// NaN or a negative falls back, so a bad prop never breaks the layout.
const positive = (n: number, fallback: number) => (Number.isFinite(n) && n >= 0 ? n : fallback);
const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(Math.max(v, lo), hi));
// Tenths of a px as an integer: the shared paths draw at scale 0.1, and integers write fast.
const tenths = (v: number) => Math.round(v * 10);

type View = { x: number; y: number; z: number };
// The view at zoom z with screen point px, py still over the same graph point.
const zoomAround = (v: View, z: number, px: number, py: number): View => ({ x: px - ((px - v.x) * z) / v.z, y: py - ((py - v.y) * z) / v.z, z });
// Focus from the keyboard, so a click leaves the light to the pointer.
const keyed = (el: Element) => {
    try {
        return el.matches(":focus-visible");
    } catch {
        return false;
    }
};
type Pan = { pointers: Map<number, [number, number]>; xs: Sample[]; ys: Sample[] };

export type GlowSettings = Pick<GlowProps, "intensity" | "grain" | "speed" | "fps" | "resolution">;

type Drag = { id: string; pointer: number; ox: number; oy: number; x0: number; y0: number; moved: boolean; xs: Sample[]; ys: Sample[] };

// A link drawn on its own while lit or fading out; the rest share one path. Lit until `until`, `at` is where it was drawn.
type Active = { g: SVGGElement; grad: SVGLinearGradientElement; rest: SVGLineElement; lit: SVGLineElement; until: number; at: string };

type Handlers = {
    down: (e: PointerEvent<HTMLButtonElement>, id: string) => void;
    move: (e: PointerEvent) => void;
    end: (e: PointerEvent) => void;
    enter: (id: string) => void;
    leave: (id: string) => void;
    focus: (id: string, keyed: boolean) => void;
    blur: (id: string) => void;
    click: (node: GraphNode) => void;
    key: (e: KeyboardEvent, i: number) => void;
};

// Gooey light: every blob is two drops, its own palette colour and the next one, summed into one
// field like metaballs, so nearby blobs fuse into one soft mass. Where drops meet, their colours mix
// directly in OKLab and most of the colourfulness a plain average loses comes back, so blends never
// pass through a third colour and never turn grey. The dense middle glows lighter in its own colour,
// and a blob's second drop circles it slowly.
const FRAGMENT = `
uniform vec4 uBlob0;
uniform vec4 uBlob1;
uniform vec4 uBlob2;
uniform vec4 uBlob3;
uniform float uBlobCount;
uniform vec4 uSpot;

// Brightness of the full mass, kept under the shoulder so it never clips toward white.
const float LEVEL = 0.48;
// How fast the light fills in with the field: lower spreads a lighter wash further out.
const float COVER = 2.4;
// Falloff of one drop: lower reaches further.
const float SPREAD = 1.1;
// Turns per second of a blob's second drop around it, at speed 1.
const float TURN = 0.15;
// Inner glow: field values where it starts and peaks, how much richer in colour and how much brighter.
// It never lifts toward white, which reads as grey once the ceiling dims it.
const vec2 INNER = vec2(1.0, 2.2);
const float INNER_CHROMA = 0.3;
const float INNER_GAIN = 0.5;
// Least chroma a colour keeps for its lightness, so a pale palette colour dimmed by the ceiling
// stays tinted instead of turning grey.
const float MIN_CHROMA = 0.22;
// Brightest the light may get, as linear luminance after intensity, so a white dot on it keeps about
// 6:1 contrast, and a dimmed one still clears 3:1. The hue holds, only the brightness is capped.
const float CEILING = 0.11;
// The hover light: a soft round light on top of the goo, never part of it. Its share above the
// ceiling it may add, so it still shows over the brightest goo, and its falloff.
const float SPOT_ROOM = 0.25;
const float SPOT_FALLOFF = 2.2;
// Chroma pushed past the palette's own: 0 keeps it, 1 doubles it.
const float VIBRANCE = 0.45;
// Share of the chroma a mix loses that comes back: 0 is a plain average, 1 keeps it all.
const float KEEP = 0.45;

// A colour lifted to the least chroma its lightness allows. A colour with no hue at all stays as it is.
vec3 tinted(vec3 lab) {
    float c = length(lab.yz);
    float want = MIN_CHROMA * lab.x;
    if (c > 0.0001 && c < want) lab.yz *= want / c;
    return lab;
}

// The palette colour at t, in OKLab.
vec3 labAt(float t) {
    float x = clamp(t, 0.0, 1.0) * max(uColorCount - 1.0, 1.0);
    vec3 c = mix(uColors[0], uColors[1], clamp(x, 0.0, 1.0));
    c = mix(c, uColors[2], clamp(x - 1.0, 0.0, 1.0));
    return mix(c, uColors[3], clamp(x - 2.0, 0.0, 1.0));
}

// Adds a drop of palette colour t: field sums the drops, lab and chroma their colour weighted by it.
void drop(vec2 p, vec2 at, float reach, float t, float w, inout vec3 lab, inout float chroma, inout float field) {
    vec2 d = (p - at) / max(reach, 0.02);
    float g = exp(-dot(d, d) * SPREAD) * w;
    vec3 c = labAt(t);
    lab += c * g;
    chroma += length(c.yz) * g;
    field += g;
}

void blob(vec2 p, vec4 b, float t, float phase, inout vec3 lab, inout float chroma, inout float field) {
    if (b.w <= 0.0) return;
    float a = phase + uTime * DRIFT * TURN;
    vec2 side = vec2(cos(a), sin(a)) * b.z * 0.55;
    float next = t + 1.0 / max(uColorCount - 1.0, 1.0);
    drop(p, b.xy - side * 0.35, b.z, t, b.w, lab, chroma, field);
    drop(p, b.xy + side, b.z * 0.8, next > 1.001 ? 0.0 : next, b.w * 0.8, lab, chroma, field);
}

void main() {
    vec2 uv = boxUv();
    float t = uTime * DRIFT;
    vec2 q = vec2(fbm(uv * 0.9 + vec2(t * 0.04, 0.0), 2), fbm(uv * 0.9 + vec2(4.1, 2.7) - t * 0.03, 2));
    vec2 p = uv + 0.05 * q;
    float n = max(uBlobCount - 1.0, 1.0);
    vec3 lab = vec3(0.0);
    float chroma = 0.0;
    float field = 0.0;
    blob(p, uBlob0, 0.0, 0.0, lab, chroma, field);
    blob(p, uBlob1, 1.0 / n, 2.1, lab, chroma, field);
    blob(p, uBlob2, 2.0 / n, 4.2, lab, chroma, field);
    blob(p, uBlob3, 3.0 / n, 1.0, lab, chroma, field);
    float f = max(field, 0.0001);
    lab /= f;
    float lost = length(lab.yz);
    // Capped, so two nearly opposite colours stay a soft neutral instead of a random hue.
    float inner = smoothstep(INNER.x, INNER.y, field);
    lab.yz *= mix(1.0, min(chroma / f / max(lost, 0.0001), 3.0), KEEP) * (1.0 + VIBRANCE) * (1.0 + inner * INNER_CHROMA);
    lab = tinted(lab);
    vec3 hue = oklabToLinear(lab);
    // Out of gamut: toward grey at the same brightness until no channel is negative, never a hard clip.
    float y = max(dot(hue, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    float lo = min(min(hue.r, hue.g), hue.b);
    if (lo < 0.0) hue = mix(vec3(y), hue, y / max(y - lo, 0.0001));
    hue *= 1.0 + inner * INNER_GAIN;
    vec3 c = hue * (1.0 - exp(-field * COVER)) * LEVEL;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722)) * uIntensity;
    c *= min(1.0, CEILING / max(l, 0.0001));
    vec2 sd = (uv - uSpot.xy) / max(uSpot.z, 0.02);
    vec3 light = max(oklabToLinear(tinted(labAt(0.75))), 0.0) * exp(-dot(sd, sd) * SPOT_FALLOFF) * uSpot.w * LEVEL;
    float sl = dot(light, vec3(0.2126, 0.7152, 0.0722)) * uIntensity;
    glow(c + light * min(1.0, CEILING * SPOT_ROOM / max(sl, 0.0001)));
}`;

const SVG = "http://www.w3.org/2000/svg";

const setLine = (el: Element, a: Body, b: Body) => {
    el.setAttribute("x1", String(a.x));
    el.setAttribute("y1", String(a.y));
    el.setAttribute("x2", String(b.x));
    el.setAttribute("y2", String(b.y));
};

const setStops = (grad: SVGLinearGradientElement, stops: string[]) => {
    grad.replaceChildren(
        ...stops.map((c, s) => {
            const stop = document.createElementNS(SVG, "stop");
            stop.setAttribute("offset", String(stops.length > 1 ? s / (stops.length - 1) : 0));
            stop.setAttribute("style", `stop-color: ${c}`);
            return stop;
        }),
    );
};

// The selected node and the tab stop by id. Each node reads its own share, so a change renders only the nodes it touches.
type Marks = { current: string | null; stop: string | null };
const marksStore = (start: Marks) => {
    let marks = start;
    const listeners = new Set<() => void>();
    return {
        get: () => marks,
        set: (next: Marks) => {
            if (next.current === marks.current && next.stop === marks.stop) return;
            marks = next;
            listeners.forEach((l) => l());
        },
        subscribe: (l: () => void) => {
            listeners.add(l);
            return () => void listeners.delete(l);
        },
    };
};
type MarksStore = ReturnType<typeof marksStore>;

// Memoized, so a hover renders no node: lighting is set on the few it touches.
const Node = memo(function Node({ node, i, marks, descId, on }: { node: GraphNode; i: number; marks: MarksStore; descId: string; on: Handlers }) {
    const isCurrent = () => marks.get().current === node.id;
    const isStop = () => marks.get().stop === node.id;
    const current = useSyncExternalStore(marks.subscribe, isCurrent, isCurrent);
    const stop = useSyncExternalStore(marks.subscribe, isStop, isStop);
    return (
        <button
            type="button"
            className="beyGraphView__node"
            aria-label={node.label}
            aria-current={current || undefined}
            aria-describedby={stop ? descId : undefined}
            tabIndex={stop ? 0 : -1}
            onPointerDown={(e) => on.down(e, node.id)}
            onPointerMove={on.move}
            onPointerUp={on.end}
            onPointerCancel={on.end}
            onLostPointerCapture={on.end}
            onPointerEnter={() => on.enter(node.id)}
            onPointerLeave={() => on.leave(node.id)}
            onFocus={(e) => on.focus(node.id, keyed(e.currentTarget))}
            onBlur={() => on.blur(node.id)}
            onClick={() => on.click(node)}
            onKeyDown={(e) => on.key(e, i)}
        />
    );
});

const Nodes = memo(function Nodes({ nodes, marks, descId, on }: { nodes: GraphNode[]; marks: MarksStore; descId: string; on: Handlers }) {
    return nodes.map((n, i) => <Node key={n.id} node={n} i={i} marks={marks} descId={descId} on={on} />);
});

// Linked nodes on a force layout. Links rest as dashed hairlines; hovering, focusing or
// selecting a node draws its links out from it in the palette and dims the rest. Nodes drag
// 1:1 and their neighbours follow, a release keeps its speed. Arrow keys move between
// nodes by direction. Under reduce motion the layout settles at once and only a drag moves.
export default function GraphView({
    nodes,
    links,
    selected,
    defaultSelected = null,
    onSelect,
    label = "Graph",
    summary,
    describe = DESCRIBE,
    linkDistance = 72,
    repulsion = 1,
    pull = 1,
    glow = true,
    zoomable = true,
    minZoom = 0.5,
    maxZoom = 4,
    colors = COLORS,
    className,
    ref,
    ...rest
}: GraphViewProps) {
    const reduceMotion = useReduceMotion();
    const { animationSpeed } = useBeyondSettings();
    const uid = useId();
    const shape = useMemo(() => shapeOf(nodes, links), [nodes, links]);
    const clusters = useMemo(() => clustersOf(nodes, shape), [nodes, shape]);
    // Per node, the links it has.
    const linksAt = useMemo(() => {
        const out: number[][] = nodes.map(() => []);
        shape.links.forEach(([i, j], k) => {
            out[i].push(k);
            out[j].push(k);
        });
        return out;
    }, [nodes, shape]);
    // The layout restarts only when the ids or links change, not on every new array.
    const layoutKey = useMemo(() => `${nodes.map((n) => n.id).join("\n")}|${shape.links.join(";")}`, [nodes, shape]);
    const forces: Forces = useMemo(
        () => ({ linkDistance: Math.max(1, positive(linkDistance, 72)), repulsion: positive(repulsion, 1), pull: positive(pull, 1) }),
        [linkDistance, repulsion, pull],
    );

    const rootRef = useRef<HTMLDivElement>(null);
    const setRoot = useMemo(() => mergeRef(rootRef, ref), [ref]);
    const restRef = useRef<SVGGElement>(null);
    const defsRef = useRef<SVGDefsElement>(null);
    const activeRef = useRef<SVGGElement>(null);
    const viewRef = useRef<SVGGElement>(null);
    const worldRef = useRef<HTMLDivElement>(null);
    // What is on screen, where a wheel or key is taking it, the point a zoom holds still, a pan's pointers and its glide.
    const view = useRef<View>({ x: 0, y: 0, z: 1 });
    const goal = useRef<View>({ x: 0, y: 0, z: 1 });
    const anchor = useRef<[number, number]>([0, 0]);
    const pan = useRef<Pan | null>(null);
    const momentum = useRef<{ vx: number; vy: number } | null>(null);
    const viewFrame = useRef(0);
    const tagRef = useRef<HTMLSpanElement>(null);
    const sim = useRef<Sim>({ bodies: [], alpha: 0, target: 0, w: 0, h: 0 });
    const laidOut = useRef<{ ids: string[]; key: string; forces: Forces | null }>({ ids: [], key: "", forces: null });
    // What is on the page: node buttons by index with their last translate, the shared rest path,
    // links drawn on their own, the nodes carrying lighting, the tag's place and size.
    const drawn = useRef({
        nodes: null as GraphNode[] | null,
        els: [] as HTMLButtonElement[],
        xy: new Float64Array(0),
        rest: [] as string[],
        key: null as string | null,
        lit: -1,
        stops: "",
        near: [] as HTMLButtonElement[],
        active: new Map<number, Active>(),
        tag: "",
        side: "",
        tagSize: [0, 0],
        timer: 0,
        next: Infinity,
        zoom: 1,
    });
    // Which end each link draws out from: the end last in focus.
    const fromTarget = useRef<boolean[]>([]);
    const spot = useRef({ x: 0, y: 0, w: 0, on: -1, t: 0 });
    const dragRef = useRef<Drag | null>(null);
    const clickBlock = useRef(false);
    const frame = useRef(0);
    const steps = useRef(0);
    const live = useRef<
        { step: (dt: number) => boolean; heat: (alpha: number) => void; paint: () => void; tidy: () => void; tag: () => void } & Pick<Handlers, "down" | "move" | "end" | "click" | "key"> & {
            viewStep: (dt: number) => boolean;
            settled: () => void;
            reveal: (id: string) => void;
            panDown: (e: globalThis.PointerEvent) => void;
            panMove: (e: globalThis.PointerEvent) => void;
            panEnd: (e: globalThis.PointerEvent) => void;
            wheel: (e: WheelEvent) => void;
            reset: () => void;
        }
    >(null!);

    const [hovered, setHovered] = useState<string | null>(null);
    const [dragging, setDragging] = useState(false);
    const [focused, setFocused] = useState<string | null>(null);
    const [keyFocus, setKeyFocus] = useState(false);
    const [moving, setMoving] = useState(false);
    const [tagId, setTagId] = useState<string | null>(null);
    const [own, setOwn] = useState(defaultSelected);
    const [stop, setStop] = useState<string | null>(null);
    // Held still, the glow draws only on a render: one per frame while the layout or view moves.
    const [, redraw] = useReducer((n: number) => n + 1, 0);
    const redrawFrame = useRef(0);
    const current = selected !== undefined ? selected : own;
    // Stable, so the memoized nodes keep them; the work runs through the latest render.
    const [on] = useState<Handlers>(() => ({
        down: (e, id) => live.current.down(e, id),
        move: (e) => live.current.move(e),
        end: (e) => live.current.end(e),
        enter: (id) => setHovered(id),
        leave: (id) => setHovered((h) => (h === id ? null : h)),
        focus: (id, key) => {
            setFocused(id);
            setKeyFocus(key);
            if (key) live.current.reveal(id);
            setStop(id);
        },
        blur: (id) => setFocused((f) => (f === id ? null : f)),
        click: (node) => live.current.click(node),
        key: (e, i) => live.current.key(e, i),
    }));

    const at = (id: string | null | undefined) => (id == null ? -1 : (shape.index.get(id) ?? -1));
    const pointed = [hovered, focused].map(at).find((i) => i >= 0) ?? -1;
    const lit = pointed >= 0 ? pointed : at(current);
    // The tag names the node in focus, and keeps the last one while it fades out.
    if (pointed >= 0 && nodes[pointed].id !== tagId) setTagId(nodes[pointed].id);
    const tagIndex = pointed >= 0 ? pointed : at(tagId);
    // The light follows the pointer, or focus that came from the keyboard; never a node focused by a click.
    const spotAt = [hovered, keyFocus ? focused : null].map(at).find((i) => i >= 0) ?? -1;
    const zLo = Math.max(0.05, positive(minZoom, 0.5));
    const zHi = Math.max(zLo, positive(maxZoom, 4));
    const tabStop = [stop, current].map(at).find((i) => i >= 0) ?? (nodes.length ? 0 : -1);
    const descId = `${uid}-desc`;
    const summaryId = `${uid}-summary`;
    const stopNode = nodes[tabStop];
    const [marks] = useState(() => marksStore({ current: current ?? null, stop: stopNode?.id ?? null }));
    const palette = colors.length ? colors : COLORS;
    const stops = palette.slice(0, MAX_CLUSTERS).reverse();
    const speed = animationSpeed > 0 ? animationSpeed : 1;
    const trail = TRAIL / speed;
    const glowSettings: GlowSettings = glow && typeof glow === "object" ? glow : {};
    const glowStill = !!glow && (reduceMotion || glowSettings.speed === 0);

    const redrawGlow = () => {
        if (!glowStill || redrawFrame.current) return;
        redrawFrame.current = requestAnimationFrame(() => {
            redrawFrame.current = 0;
            redraw();
        });
    };

    // Links not drawn on their own, in shared paths of CHUNK links: all of them, or those holding `only`.
    const drawRest = (only?: Iterable<number>) => {
        const d = drawn.current;
        const { bodies } = sim.current;
        const paths = restRef.current?.children;
        if (!paths) return;
        const chunks = only ? new Set(Array.from(only, (k) => Math.floor(k / CHUNK))) : Array.from(paths, (_, c) => c);
        for (const c of chunks) {
            let path = "";
            for (let k = c * CHUNK; k < Math.min((c + 1) * CHUNK, shape.links.length); k++) {
                if (d.active.has(k)) continue;
                const a = bodies[shape.links[k][0]];
                const b = bodies[shape.links[k][1]];
                if (a && b) path += `M${tenths(a.x)} ${tenths(a.y)}L${tenths(b.x)} ${tenths(b.y)}`;
            }
            if (path !== d.rest[c]) paths[c]?.setAttribute("d", path);
            d.rest[c] = path;
        }
    };

    const paintTag = () => {
        const d = drawn.current;
        const tag = tagRef.current;
        const b = sim.current.bodies[tagIndex];
        if (!tag || !b) return;
        const v = view.current;
        const x = b.x * v.z + v.x;
        const y = b.y * v.z + v.y;
        const [tw, th] = d.tagSize;
        const side = y - th - SIM.edge < 0 ? "below" : "above";
        if (side !== d.side) tag.dataset.side = d.side = side;
        const place = `${clamp(x, tw / 2 + TAG_EDGE, sim.current.w - tw / 2 - TAG_EDGE)}px ${y}px`;
        if (place !== d.tag) tag.style.translate = d.tag = place;
    };

    // A node's button to its body, written only when it moved.
    const place = (i: number) => {
        const d = drawn.current;
        const b = sim.current.bodies[i];
        const el = d.els[i];
        if (!b || !el || (d.xy[2 * i] === b.x && d.xy[2 * i + 1] === b.y)) return;
        d.xy[2 * i] = b.x;
        d.xy[2 * i + 1] = b.y;
        el.style.translate = `${b.x}px ${b.y}px`;
    };

    // Lit and fading links follow their nodes; `all` moves every node and the shared path too.
    const paint = (all = true) => {
        const d = drawn.current;
        const { bodies } = sim.current;
        if (all) {
            for (let i = 0; i < d.els.length; i++) place(i);
            tidy([], false);
            drawRest();
        }
        for (const [k, a] of d.active) {
            const p = bodies[shape.links[k][0]];
            const q = bodies[shape.links[k][1]];
            const back = !!fromTarget.current[k];
            const where = p && q && `${p.x} ${p.y} ${q.x} ${q.y} ${back}`;
            if (!where || where === a.at) continue;
            a.at = where;
            setLine(a.rest, p, q);
            const [from, to] = back ? [q, p] : [p, q];
            setLine(a.lit, from, to);
            setLine(a.grad, from, to);
        }
        paintTag();
    };

    // Drops links whose fade out is over into `gone`. `check` looks again after new fades.
    const tidy = (gone: number[], check = true) => {
        const d = drawn.current;
        const now = performance.now();
        if (!check && d.next > now) return gone;
        let next = Infinity;
        for (const [k, a] of d.active) {
            if (a.until > now) {
                next = Math.min(next, a.until);
                continue;
            }
            a.g.remove();
            a.grad.remove();
            d.active.delete(k);
            gone.push(k);
        }
        if (next !== d.next) {
            clearTimeout(d.timer);
            d.timer = next < Infinity ? window.setTimeout(() => live.current.tidy(), next - now + 1) : 0;
            d.next = next;
        }
        return gone;
    };

    const clearActive = () => {
        const d = drawn.current;
        for (const a of d.active.values()) {
            a.g.remove();
            a.grad.remove();
        }
        d.active.clear();
        for (const el of d.near) {
            el.removeAttribute("data-lit");
            el.removeAttribute("data-near");
        }
        d.near = [];
        d.lit = -1;
    };

    // Lights the links and nodes of the node in focus, and lets the ones before it fade. Returns the links that joined or left the shared paths.
    const light = () => {
        const d = drawn.current;
        const changed: number[] = [];
        const key = stops.join("|");
        if (key !== d.stops) {
            d.stops = key;
            for (const a of d.active.values()) setStops(a.grad, stops);
        }
        if (lit === d.lit) return changed;
        const now = performance.now();
        const lighting = new Set(lit >= 0 ? linksAt[lit] : []);
        for (const [k, a] of d.active) {
            if (a.until !== Infinity || lighting.has(k)) continue;
            a.until = now + trail;
            a.rest.removeAttribute("data-lit");
            a.lit.removeAttribute("data-lit");
        }
        for (const k of lighting) {
            const [i, j] = shape.links[k];
            if (lit === j) fromTarget.current[k] = true;
            else if (lit === i) fromTarget.current[k] = false;
            let a = d.active.get(k);
            if (!a) {
                const g = document.createElementNS(SVG, "g");
                const restLine = document.createElementNS(SVG, "line");
                const litLine = document.createElementNS(SVG, "line");
                const grad = document.createElementNS(SVG, "linearGradient");
                restLine.setAttribute("class", "beyGraphView__rest");
                litLine.setAttribute("class", "beyGraphView__lit");
                litLine.setAttribute("pathLength", "1");
                litLine.setAttribute("stroke", `url(#${uid}-g${k})`);
                grad.id = `${uid}-g${k}`;
                grad.setAttribute("gradientUnits", "userSpaceOnUse");
                setStops(grad, stops);
                g.append(restLine, litLine);
                activeRef.current?.append(g);
                defsRef.current?.append(grad);
                a = { g, grad, rest: restLine, lit: litLine, until: Infinity, at: "" };
                d.active.set(k, a);
                changed.push(k);
            }
            a.until = Infinity;
            a.rest.setAttribute("data-lit", "");
            a.lit.setAttribute("data-lit", "");
        }
        for (const el of d.near) {
            el.removeAttribute("data-lit");
            el.removeAttribute("data-near");
        }
        d.near = lit >= 0 ? [lit, ...shape.near[lit]].map((i) => d.els[i]).filter(Boolean) : [];
        for (const el of d.near) el.setAttribute("data-near", "");
        d.els[lit]?.setAttribute("data-lit", "");
        d.lit = lit;
        return tidy(changed);
    };

    const wake = () => {
        if (frame.current) return;
        let last: number | null = null;
        const run = (now: number) => {
            const dt = last === null ? 0 : Math.min(now - last, 100) / 1000;
            last = now;
            frame.current = live.current.step(dt) ? requestAnimationFrame(run) : 0;
        };
        frame.current = requestAnimationFrame(run);
    };

    // A point in the box, and in the graph under the view.
    const local = (e: { clientX: number; clientY: number }): [number, number] => {
        const r = rootRef.current?.getBoundingClientRect();
        return [e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)];
    };
    const toGraph = ([x, y]: [number, number]) => {
        const v = view.current;
        return [(x - v.x) / v.z, (y - v.y) / v.z];
    };

    // Zoom in its limits, and a pan that keeps some of the box in view.
    const fit = (v: View): View => {
        const s = sim.current;
        const z = clamp(v.z, zLo, zHi);
        const axis = (len: number, at: number) => clamp(at, Math.min(0, len - len * z) - len * VIEW.margin, Math.max(0, len - len * z) + len * VIEW.margin);
        return { x: axis(s.w, v.x), y: axis(s.h, v.y), z };
    };

    const applyView = () => {
        const v = view.current;
        const d = drawn.current;
        if (worldRef.current) worldRef.current.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`;
        viewRef.current?.setAttribute("transform", `translate(${v.x} ${v.y}) scale(${v.z})`);
        if (v.z !== d.zoom) rootRef.current?.style.setProperty("--bey-graph-zoom", String((d.zoom = v.z)));
        paintTag();
        redrawGlow();
    };

    // Eases the view to its goal; under reduce motion it goes at once.
    const glide = () => {
        if (reduceMotion) {
            momentum.current = null;
            view.current = { ...goal.current };
            applyView();
            return;
        }
        if (viewFrame.current) return;
        setMoving(true);
        let last: number | null = null;
        const run = (now: number) => {
            const dt = last === null ? 16 : Math.min(now - last, 100);
            last = now;
            const more = live.current.viewStep(dt);
            viewFrame.current = more ? requestAnimationFrame(run) : 0;
            if (!more) live.current.settled();
        };
        viewFrame.current = requestAnimationFrame(run);
    };

    const viewStep = (dt: number) => {
        let v = view.current;
        const g = goal.current;
        const m = momentum.current;
        if (m) {
            v = fit({ ...v, x: v.x + m.vx * dt, y: v.y + m.vy * dt });
            goal.current = { ...g, x: v.x, y: v.y };
            const keep = VIEW.decay ** dt;
            m.vx *= keep;
            m.vy *= keep;
            if (Math.hypot(m.vx, m.vy) < 0.01) momentum.current = null;
        }
        const to = goal.current;
        const k = 1 - Math.exp((-dt * (animationSpeed > 0 ? animationSpeed : 1)) / 1000 / VIEW.ease);
        const [ax, ay] = anchor.current;
        const next = zoomAround(v, v.z + (to.z - v.z) * k, ax, ay);
        // Only what the zoom around the anchor does not explain eases, so the point under it holds still.
        const held = zoomAround(to, next.z, ax, ay);
        next.x += (held.x - next.x) * k;
        next.y += (held.y - next.y) * k;
        const done = !momentum.current && Math.abs(to.z - next.z) < 1e-4 && Math.abs(to.x - next.x) + Math.abs(to.y - next.y) < 0.1;
        view.current = done ? { ...to } : next;
        applyView();
        return !done;
    };

    const zoomBy = (k: number, x: number, y: number) => {
        momentum.current = null;
        const g = goal.current;
        goal.current = fit(zoomAround(g, clamp(g.z * k, zLo, zHi), x, y));
        anchor.current = [x, y];
        glide();
    };

    const resetView = () => {
        momentum.current = null;
        goal.current = { x: 0, y: 0, z: 1 };
        anchor.current = [sim.current.w / 2, sim.current.h / 2];
        glide();
    };

    // Pans just enough to bring a node reached by keyboard into view.
    const reveal = (id: string) => {
        const b = sim.current.bodies[at(id)];
        if (!zoomable || !b) return;
        const s = sim.current;
        const g = goal.current;
        const pad = Math.min(VIEW.reveal, s.w / 2, s.h / 2);
        const push = (p: number, len: number) => (p < pad ? pad - p : p > len - pad ? len - pad - p : 0);
        const dx = push(b.x * g.z + g.x, s.w);
        const dy = push(b.y * g.z + g.y, s.h);
        if (!dx && !dy) return;
        goal.current = fit({ ...g, x: g.x + dx, y: g.y + dy });
        anchor.current = [s.w / 2, s.h / 2];
        glide();
    };

    // A drag on the background pans 1:1, two pointers pinch, and a release glides on at its speed.
    const panDown = (e: globalThis.PointerEvent) => {
        if (!zoomable || (e.target as Element).closest?.(".beyGraphView__node") || (e.pointerType === "mouse" && e.button !== 0)) return;
        const p = pan.current ?? (pan.current = { pointers: new Map(), xs: [], ys: [] });
        rootRef.current?.setPointerCapture?.(e.pointerId);
        p.pointers.set(e.pointerId, local(e));
        momentum.current = null;
        goal.current = { ...view.current };
        p.xs = [{ x: view.current.x, t: e.timeStamp }];
        p.ys = [{ x: view.current.y, t: e.timeStamp }];
        setMoving(true);
    };

    const panMove = (e: globalThis.PointerEvent) => {
        const p = pan.current;
        const was = p?.pointers.get(e.pointerId);
        if (!p || !was) return;
        const before = [...p.pointers.values()];
        const now = local(e);
        p.pointers.set(e.pointerId, now);
        const v = view.current;
        let next: View;
        if (before.length === 1) next = { x: v.x + now[0] - was[0], y: v.y + now[1] - was[1], z: v.z };
        else {
            const after = [...p.pointers.values()];
            const mid = (ps: [number, number][]) => [(ps[0][0] + ps[1][0]) / 2, (ps[0][1] + ps[1][1]) / 2, Math.hypot(ps[0][0] - ps[1][0], ps[0][1] - ps[1][1])];
            const [x0, y0, d0] = mid(before);
            const [x1, y1, d1] = mid(after);
            const z = clamp(v.z * (d0 > 0 ? d1 / d0 : 1), zLo, zHi);
            const zv = zoomAround(v, z, x0, y0);
            next = { x: zv.x + x1 - x0, y: zv.y + y1 - y0, z };
        }
        view.current = goal.current = fit(next);
        p.xs = [...p.xs, { x: view.current.x, t: e.timeStamp }].slice(-SAMPLES);
        p.ys = [...p.ys, { x: view.current.y, t: e.timeStamp }].slice(-SAMPLES);
        applyView();
    };

    const panEnd = (e: globalThis.PointerEvent) => {
        const p = pan.current;
        if (!p?.pointers.delete(e.pointerId)) return;
        if (p.pointers.size) {
            p.xs = [];
            p.ys = [];
            return;
        }
        pan.current = null;
        // The lift is a sample too, so a pause before it reads as still; a cancel glides nowhere.
        const up = e.type === "pointerup";
        const vx = up ? velocityOf([...p.xs, { x: view.current.x, t: e.timeStamp }]) / 1000 : 0;
        const vy = up ? velocityOf([...p.ys, { x: view.current.y, t: e.timeStamp }]) / 1000 : 0;
        if (!reduceMotion && Math.hypot(vx, vy) > 0.05) {
            momentum.current = { vx, vy };
            glide();
        } else if (!viewFrame.current) setMoving(false);
    };

    const onWheel = (e: WheelEvent) => {
        if (!zoomable) return;
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? sim.current.h : 1;
        const [x, y] = local(e);
        zoomBy(Math.exp(-e.deltaY * unit * (e.ctrlKey ? VIEW.pinch : VIEW.wheel)), x, y);
    };

    const onPointerDown = (e: PointerEvent<HTMLButtonElement>, id: string) => {
        // A drag whose release never arrived ends here, so this press starts fresh.
        const stale = dragRef.current;
        if (stale?.pointer === e.pointerId) {
            stale.xs = stale.ys = [];
            release(stale);
        }
        clickBlock.current = false;
        if (e.button !== 0 || dragRef.current) return;
        const b = sim.current.bodies[at(id)];
        if (!b) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const at0 = local(e);
        const [x, y] = toGraph(at0);
        dragRef.current = { id, pointer: e.pointerId, ox: b.x - x, oy: b.y - y, x0: at0[0], y0: at0[1], moved: false, xs: [{ x, t: e.timeStamp }], ys: [{ x: y, t: e.timeStamp }] };
    };

    const onPointerMove = (e: PointerEvent) => {
        const d = dragRef.current;
        if (!d || e.pointerId !== d.pointer) return;
        const screen = local(e);
        if (!d.moved && Math.hypot(screen[0] - d.x0, screen[1] - d.y0) < SLOP) return;
        const [x, y] = toGraph(screen);
        if (!d.moved) setDragging(true);
        d.moved = true;
        d.xs = [...d.xs, { x, t: e.timeStamp }].slice(-SAMPLES);
        d.ys = [...d.ys, { x: y, t: e.timeStamp }].slice(-SAMPLES);
        const s = sim.current;
        const i = at(d.id);
        const b = s.bodies[i];
        if (!b) return;
        const edgeX = Math.min(SIM.edge, s.w / 2);
        const edgeY = Math.min(SIM.edge, s.h / 2);
        b.pin = [clamp(x + d.ox, edgeX, s.w - edgeX), clamp(y + d.oy, edgeY, s.h - edgeY)];
        [b.x, b.y] = b.pin;
        // Held warm while dragging, so the neighbours keep following.
        if (!reduceMotion) s.target = SIM.reheat;
        // Under reduce motion this paints; with motion the frame it wakes paints the rest before the screen does.
        live.current.heat(SIM.reheat);
        if (!reduceMotion) place(i);
    };

    const onPointerEnd = (e: PointerEvent) => {
        const d = dragRef.current;
        if (!d || e.pointerId !== d.pointer) return;
        // The lift is a sample too, so a pause before it reads as still; a cancel throws nothing.
        if (e.type === "pointerup") {
            const [x, y] = toGraph(local(e));
            d.xs.push({ x, t: e.timeStamp });
            d.ys.push({ x: y, t: e.timeStamp });
        } else d.xs = d.ys = [];
        release(d);
    };

    const release = (d: Drag) => {
        dragRef.current = null;
        if (!d.moved) return;
        setDragging(false);
        clickBlock.current = true;
        const s = sim.current;
        s.target = 0;
        const b = s.bodies[at(d.id)];
        if (!b) return;
        b.pin = null;
        // The release speed, per layout step, so a throw carries on.
        if (!reduceMotion) {
            b.vx = velocityOf(d.xs) / SIM.tickRate;
            b.vy = velocityOf(d.ys) / SIM.tickRate;
            wake();
        }
    };

    const select = (node: GraphNode) => {
        if (clickBlock.current) {
            clickBlock.current = false;
            return;
        }
        if (selected === undefined) setOwn(node.id);
        setStop(node.id);
        onSelect?.(node);
    };

    const onKeyDown = (e: KeyboardEvent, i: number) => {
        // A touch drag sends no click to swallow, so Enter would lose its own.
        clickBlock.current = false;
        if (zoomable && ["+", "=", "-", "0"].includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault();
            const b = sim.current.bodies[i];
            const g = goal.current;
            if (e.key === "0") resetView();
            else if (b) zoomBy(e.key === "-" ? 1 / VIEW.step : VIEW.step, b.x * g.z + g.x, b.y * g.z + g.y);
            return;
        }
        const dir = DIRECTIONS[e.key];
        let j: number;
        if (dir) j = nearest(sim.current.bodies, i, dir);
        else if (e.key === "Home") j = 0;
        else if (e.key === "End") j = nodes.length - 1;
        else return;
        e.preventDefault();
        if (j < 0 || j === i) return;
        setStop(nodes[j].id);
        drawn.current.els[j]?.focus();
    };

    // Every render: the latest closures for the loop and handlers, the layout kept in step with
    // the data and box, the lighting, then a paint of what changed.
    useLayoutEffect(() => {
        const heat = (alpha: number) => {
            const s = sim.current;
            s.alpha = Math.max(s.alpha, alpha);
            if (reduceMotion) {
                if (!dragRef.current?.moved) settle(s, shape, forces);
                paint();
                redrawGlow();
            } else wake();
        };
        live.current = {
            down: onPointerDown,
            move: onPointerMove,
            end: onPointerEnd,
            click: select,
            key: onKeyDown,
            paint,
            heat,
            tag: paintTag,
            tidy: () => drawRest(tidy([])),
            viewStep,
            settled: () => {
                if (!pan.current) setMoving(false);
            },
            reveal,
            panDown,
            panMove,
            panEnd,
            wheel: onWheel,
            reset: resetView,
            step: (dt) => {
                const s = sim.current;
                steps.current += dt * speed * SIM.tickRate;
                const n = Math.min(Math.floor(steps.current), SIM.maxSteps);
                steps.current -= Math.floor(steps.current);
                for (let i = 0; i < n; i++) tick(s, shape, forces);
                paint();
                redrawGlow();
                return !!dragRef.current?.moved || s.alpha >= SIM.alphaMin;
            },
        };

        const el = rootRef.current;
        if (!el) return;
        const d = drawn.current;
        let all = false;
        // Keyed on the ids and links, so new arrays with the same data keep the lit links drawn.
        if (d.key !== layoutKey) {
            clearActive();
            d.key = layoutKey;
            d.rest = [];
            all = true;
        }
        if (d.nodes !== nodes) {
            d.nodes = nodes;
            d.els = [];
            for (let c = worldRef.current?.firstElementChild; c; c = c.nextElementSibling) if (c.classList.contains("beyGraphView__node")) d.els.push(c as HTMLButtonElement);
            d.xy = new Float64Array(nodes.length * 2).fill(NaN);
            d.lit = -2;
            all = true;
        }
        const s = sim.current;
        const fresh = s.w === 0;
        if (fresh) {
            s.w = el.clientWidth || FALLBACK[0];
            s.h = el.clientHeight || FALLBACK[1];
        }
        const done = laidOut.current;
        if (layoutKey !== done.key || forces !== done.forces) {
            const prev = new Map(done.ids.map((id, i) => [id, s.bodies[i]]));
            s.bodies = placeBodies(prev, nodes, shape, s.w, s.h, forces.linkDistance).bodies;
            if (layoutKey !== done.key) fromTarget.current = [];
            laidOut.current = { ids: nodes.map((n) => n.id), key: layoutKey, forces };
            if (fresh) {
                s.alpha = 1;
                settle(s, shape, forces);
                el.dataset.ready = "";
            } else heat(SIM.reheat);
            all = true;
        }
        // A node removed mid drag takes its pointer capture along, so no release comes.
        if (dragRef.current && at(dragRef.current.id) < 0) release(dragRef.current);
        marks.set({ current: current ?? null, stop: stopNode?.id ?? null });
        const changed = light();
        if (all) paint();
        else {
            if (changed.length) drawRest(changed);
            paint(false);
        }
    });

    // A new box size moves the layout with its middle and lets it ease into the new shape. The
    // tag is measured here too, so a frame never waits on layout to read it.
    useEffect(() => {
        const el = rootRef.current;
        const tag = tagRef.current;
        if (!el || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver((entries) => {
            if (tag && entries.some((e) => e.target === tag)) {
                drawn.current.tagSize = [tag.offsetWidth, tag.offsetHeight];
                live.current.tag();
            }
            if (!entries.some((e) => e.target === el)) return;
            const s = sim.current;
            const w = el.clientWidth;
            const h = el.clientHeight;
            if (!w || !h || (w === s.w && h === s.h)) return;
            const dx = (w - s.w) / 2;
            const dy = (h - s.h) / 2;
            s.w = w;
            s.h = h;
            for (const b of s.bodies) {
                b.x += dx;
                b.y += dy;
                if (b.pin) b.pin = [b.pin[0] + dx, b.pin[1] + dy];
            }
            live.current.heat(RESIZE_HEAT);
            live.current.paint();
        });
        observer.observe(el);
        if (tag) observer.observe(tag);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        const d = drawn.current;
        return () => {
            cancelAnimationFrame(frame.current);
            cancelAnimationFrame(viewFrame.current);
            cancelAnimationFrame(redrawFrame.current);
            clearTimeout(d.timer);
            // Zeroed, so a remount that keeps these refs (StrictMode, Activity) starts them again.
            frame.current = viewFrame.current = redrawFrame.current = 0;
            d.next = Infinity;
        };
    }, []);

    // Native, so the wheel can stop the page scrolling and the consumer's own handlers stay theirs.
    useEffect(() => {
        const el = rootRef.current;
        if (!el) return;
        const on: [string, (e: never) => void][] = [
            ["pointerdown", (e: globalThis.PointerEvent) => live.current.panDown(e)],
            ["pointermove", (e: globalThis.PointerEvent) => live.current.panMove(e)],
            ["pointerup", (e: globalThis.PointerEvent) => live.current.panEnd(e)],
            ["pointercancel", (e: globalThis.PointerEvent) => live.current.panEnd(e)],
            ["lostpointercapture", (e: globalThis.PointerEvent) => live.current.panEnd(e)],
            ["wheel", (e: WheelEvent) => live.current.wheel(e)],
            ["dblclick", (e: MouseEvent) => !(e.target as Element).closest?.(".beyGraphView__node") && live.current.reset()],
        ];
        for (const [type, fn] of on) el.addEventListener(type, fn as EventListener, { passive: type !== "wheel" });
        return () => on.forEach(([type, fn]) => el.removeEventListener(type, fn as EventListener));
    }, []);

    // Read by the glow every frame: each cluster's middle, reach and brightness, in box height units.
    const blobs = (): Uniforms => {
        const s = sim.current;
        const h = s.h || 1;
        const v = view.current;
        const out: Uniforms = { uBlobCount: clusters.length };
        for (let c = 0; c < MAX_CLUSTERS; c++) {
            const members = clusters[c] ?? [];
            let count = 0;
            let mx = 0;
            let my = 0;
            for (const m of members) {
                const b = s.bodies[m];
                if (!b) continue;
                count++;
                mx += b.x;
                my += b.y;
            }
            if (!count) {
                out[`uBlob${c}`] = [0, 0, 0, 0];
                continue;
            }
            mx /= count;
            my /= count;
            let spread = 0;
            for (const m of members) {
                const b = s.bodies[m];
                if (b) spread += (b.x - mx) ** 2 + (b.y - my) ** 2;
            }
            spread /= count;
            out[`uBlob${c}`] = [(mx * v.z + v.x - s.w / 2) / h, (s.h / 2 - my * v.z - v.y) / h, ((Math.sqrt(spread) * GLOW.size + forces.linkDistance * GLOW.core) * v.z) / h, GLOW.weight];
        }
        // Glides to a newly hovered or focused node, then sticks to it, so a drag carries it with no lag.
        // One that starts from dark starts in place; without a node it fades out.
        const p = spot.current;
        const b = s.bodies[spotAt];
        const now = performance.now();
        const k = reduceMotion ? 1 : 1 - (1 - GLOW.ease) ** ((Math.min(now - p.t, 100) * speed * 60) / 1000);
        p.t = now;
        if (b) {
            if (p.w < 0.02 || p.on === spotAt) p.on = spotAt;
            else {
                p.on = -1;
                p.x += (b.x - p.x) * k;
                p.y += (b.y - p.y) * k;
                if (Math.abs(b.x - p.x) + Math.abs(b.y - p.y) < SPOT.lock) p.on = spotAt;
            }
            if (p.on === spotAt) {
                p.x = b.x;
                p.y = b.y;
            }
        } else p.on = -1;
        p.w += ((b ? SPOT.strength : 0) - p.w) * k;
        out.uSpot = [(p.x * v.z + v.x - s.w / 2) / h, (s.h / 2 - p.y * v.z - v.y) / h, (forces.linkDistance * SPOT.reach * v.z) / h, p.w];
        return out;
    };

    return (
        <div
            {...rest}
            ref={setRoot}
            role="group"
            aria-label={label}
            aria-describedby={cx(summaryId, rest["aria-describedby"]) || undefined}
            className={cx("beyGraphView", className)}
            data-lit={lit >= 0 || undefined}
            data-zoomable={zoomable || undefined}
        >
            {glow && nodes.length > 0 && (
                <GlowCanvas
                    intensity={GLOW.intensity}
                    grain={GLOW.grain}
                    resolution={GLOW.resolution}
                    {...glowSettings}
                    fps={dragging || moving ? Math.max(GLOW.dragFps, glowSettings.fps ?? 0) : glowSettings.fps}
                    fragment={FRAGMENT}
                    name="beyGraphView__glow"
                    colors={palette}
                    uniforms={blobs}
                />
            )}
            <svg className="beyGraphView__links" aria-hidden="true" focusable="false">
                <defs ref={defsRef} />
                <g ref={viewRef}>
                    <g ref={restRef}>
                        {Array.from({ length: Math.ceil(shape.links.length / CHUNK) }, (_, c) => (
                            <path key={c} className="beyGraphView__rest beyGraphView__shared" transform="scale(0.1)" />
                        ))}
                    </g>
                    <g ref={activeRef} />
                </g>
            </svg>
            <div ref={worldRef} className="beyGraphView__world">
                <Nodes nodes={nodes} marks={marks} descId={descId} on={on} />
            </div>
            <span ref={tagRef} className="beyGraphView__tag" aria-hidden="true" data-open={pointed >= 0 || undefined}>
                {nodes[tagIndex]?.label}
            </span>
            <span id={summaryId} hidden>
                {(summary ?? (zoomable ? SUMMARY_ZOOM : SUMMARY))(nodes.length, shape.links.length)}
            </span>
            {stopNode && (
                <span id={descId} hidden>
                    {describe(stopNode, shape.near[tabStop].map((j) => nodes[j]))}
                </span>
            )}
        </div>
    );
}
