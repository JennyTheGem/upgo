export type GraphNode = {
    id: string;
    /** The node's name: its accessible name and the tag shown on hover or focus. */
    label: string;
    /** Nodes sharing a group glow together. Without groups the glow gathers around the best linked nodes. */
    group?: string;
};

export type GraphLink = { source: string; target: string };

export type Body = { x: number; y: number; vx: number; vy: number; pin: [number, number] | null };

/** The data resolved to indexes: links as index pairs, each node's neighbours and link count. */
export type Shape = { index: Map<string, number>; links: [number, number][]; near: number[][]; degree: number[] };

export type Forces = { linkDistance: number; repulsion: number; pull: number };

export type Sim = { bodies: Body[]; alpha: number; target: number; w: number; h: number };

// Calibration knobs.
export const SIM = {
    // Layout steps per second at animation speed 1.
    tickRate: 60,
    // Cools from 1 to alphaMin in about 300 steps.
    alphaDecay: 1 - Math.pow(0.001, 1 / 300),
    alphaMin: 0.002,
    // Share of its speed a node keeps each step.
    friction: 0.6,
    // Pull toward the middle, so a node with no links stays in the box.
    gravity: 0.05,
    // Px kept clear along the box edges.
    edge: 24,
    // Heat a drag or new data brings.
    reheat: 0.3,
    // Most steps one frame runs, so a slow frame never stalls the page.
    maxSteps: 4,
    // Safety cap for a layout settled at once.
    settleSteps: 400,
    // From this many nodes far groups push as one (Barnes-Hut), below it every pair counts.
    exactBelow: 100,
    // How small a far group must look to push as one: larger is faster and rougher.
    theta: 1.2,
    // A settle ends once no node moves more than this many px in a step.
    still: 0.1,
    // A cold start from this many nodes lays out a coarse copy first, merged down to this many.
    coarseFrom: 100,
    coarsest: 40,
    // Heat each finer copy starts at, and its most steps (the full graph's too).
    levelHeat: 1,
    levelSteps: 20,
};

export function shapeOf(nodes: GraphNode[], links: GraphLink[]): Shape {
    const index = new Map(nodes.map((n, i) => [n.id, i]));
    const near: number[][] = nodes.map(() => []);
    const seen = new Set<string>();
    const pairs: [number, number][] = [];
    for (const { source, target } of links) {
        const a = index.get(source);
        const b = index.get(target);
        if (a === undefined || b === undefined || a === b) continue;
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push([a, b]);
        near[a].push(b);
        near[b].push(a);
    }
    return { index, links: pairs, near, degree: near.map((n) => n.length) };
}

// Sunflower spiral around the middle, the same on every mount and on the server.
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const spiral = (i: number, w: number, h: number, spacing: number): Body => {
    const r = spacing * 0.5 * Math.sqrt(0.5 + i);
    return { x: w / 2 + r * Math.cos(i * GOLDEN), y: h / 2 + r * Math.sin(i * GOLDEN), vx: 0, vy: 0, pin: null };
};

/**
 * Bodies for the nodes, in node order. A node already laid out keeps its place by id; a new
 * one starts next to a neighbour that has a place, or on the spiral. Says whether any is new.
 */
export function placeBodies(prev: Map<string, Body>, nodes: GraphNode[], shape: Shape, w: number, h: number, spacing: number): { bodies: Body[]; added: boolean } {
    let added = false;
    const bodies: (Body | undefined)[] = nodes.map((n) => prev.get(n.id));
    nodes.forEach((_, i) => {
        if (bodies[i]) return;
        added = true;
        const by = shape.near[i].map((j) => bodies[j]).find(Boolean);
        const turn = i * GOLDEN;
        bodies[i] = by ? { x: by.x + Math.cos(turn) * spacing * 0.5, y: by.y + Math.sin(turn) * spacing * 0.5, vx: 0, vy: 0, pin: null } : spiral(i, w, h, spacing);
    });
    return { bodies: bodies as Body[], added };
}

type LinkWork = { ends: Int32Array; bias: Float64Array; scale: Float64Array };
const linkWork = new WeakMap<Shape, LinkWork>();

// Each link as flat index pairs with its degree bias and strength, worked out once per shape.
function linksOf(shape: Shape): LinkWork {
    let work = linkWork.get(shape);
    if (work) return work;
    const { links, degree } = shape;
    work = { ends: new Int32Array(links.length * 2), bias: new Float64Array(links.length), scale: new Float64Array(links.length) };
    links.forEach(([i, j], l) => {
        work!.ends[l * 2] = i;
        work!.ends[l * 2 + 1] = j;
        work!.bias[l] = degree[i] / (degree[i] + degree[j]);
        work!.scale[l] = 1 / Math.min(degree[i], degree[j]);
    });
    linkWork.set(shape, work);
    return work;
}

// Scratch reused by every step, grown to the largest graph. The quadtree keeps bodies in tree
// order (order[k] is a body index), so each cell holds the bodies lo..hi of that order.
let X = new Float64Array(0);
let Y = X;
let VX = X;
let VY = X;
let SX = X;
let SY = X;
let order = new Int32Array(0);
let ordered = 0;
let spare = order;
let stack = order;
let leaves = order;
let leafCount = 0;
// Per cell: bounds x0 y0 x1 y1, centre of mass x y, size squared, body count.
let geo = X;
// Per cell: first child, child count (0 for a leaf), lo, hi.
let tree = order;
let cells = 0;
// What one leaf's bodies push against: far cells as single bodies, near bodies one by one.
let farX = X;
let farY = X;
let farM = X;
let nearX = X;
let nearY = X;
let nearK = order;
const LEAF = 16;

function grow(n: number) {
    if (X.length >= n) return;
    const size = Math.max(n, X.length * 2);
    const cap = size * 2 + 1;
    [X, Y, VX, VY, SX, SY, nearX, nearY] = Array.from({ length: 8 }, () => new Float64Array(size));
    [farX, farY, farM] = Array.from({ length: 3 }, () => new Float64Array(cap));
    [order, spare, nearK, leaves] = Array.from({ length: 4 }, () => new Int32Array(size));
    stack = new Int32Array(cap);
    geo = new Float64Array(cap * 8);
    tree = new Int32Array(cap * 4);
    ordered = 0;
}

// Fills cell c with the bodies order[lo..hi], splitting them at the middle of their bounds.
function split(c: number, lo: number, hi: number) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let sx = 0;
    let sy = 0;
    for (let k = lo; k < hi; k++) {
        const i = order[k];
        const x = X[i];
        const y = Y[i];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        sx += x;
        sy += y;
    }
    const m = hi - lo;
    const size = Math.max(x1 - x0, y1 - y0);
    const g = c * 8;
    geo[g] = x0;
    geo[g + 1] = y0;
    geo[g + 2] = x1;
    geo[g + 3] = y1;
    geo[g + 4] = sx / m;
    geo[g + 5] = sy / m;
    geo[g + 6] = size * size;
    geo[g + 7] = m;
    const t = c * 4;
    tree[t + 1] = 0;
    tree[t + 2] = lo;
    tree[t + 3] = hi;
    // A small or stacked set stays one leaf, pushed pair by pair.
    if (m <= LEAF || size < 0.001) {
        leaves[leafCount++] = c;
        return;
    }
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    let n0 = 0;
    let n1 = 0;
    let n2 = 0;
    for (let k = lo; k < hi; k++) {
        const i = order[k];
        const q = (X[i] < mx ? 0 : 1) + (Y[i] < my ? 0 : 2);
        if (q === 0) n0++;
        else if (q === 1) n1++;
        else if (q === 2) n2++;
    }
    let a0 = lo;
    let a1 = lo + n0;
    let a2 = a1 + n1;
    let a3 = a2 + n2;
    for (let k = lo; k < hi; k++) {
        const i = order[k];
        const q = (X[i] < mx ? 0 : 1) + (Y[i] < my ? 0 : 2);
        if (q === 0) spare[a0++] = i;
        else if (q === 1) spare[a1++] = i;
        else if (q === 2) spare[a2++] = i;
        else spare[a3++] = i;
    }
    for (let k = lo; k < hi; k++) order[k] = spare[k];
    const b1 = lo + n0;
    const b2 = b1 + n1;
    const b3 = b2 + n2;
    // Bounds too fine to split in float: one leaf.
    if (n0 === m || n1 === m || n2 === m || b3 === lo) {
        leaves[leafCount++] = c;
        return;
    }
    let child = cells;
    tree[t] = child;
    tree[t + 1] = (n0 ? 1 : 0) + (n1 ? 1 : 0) + (n2 ? 1 : 0) + (b3 < hi ? 1 : 0);
    cells += tree[t + 1];
    if (n0) split(child++, lo, b1);
    if (n1) split(child++, b1, b2);
    if (n2) split(child++, b2, b3);
    if (b3 < hi) split(child, b3, hi);
}

// Every pair, each push applied to both ends.
function pushExact(n: number, q: number) {
    const [px, py, vx, vy] = [X, Y, VX, VY];
    for (let i = 0; i < n; i++) {
        const x = px[i];
        const y = py[i];
        let fx = 0;
        let fy = 0;
        for (let j = i + 1; j < n; j++) {
            let dx = px[j] - x;
            let dy = py[j] - y;
            if (dx === 0 && dy === 0) {
                dx = 0.1 * ((i % 3) - 1 || 1);
                dy = 0.1 * ((j % 3) - 1 || 1);
            }
            const w = q / Math.max(dx * dx + dy * dy, 1);
            fx -= dx * w;
            fy -= dy * w;
            vx[j] += dx * w;
            vy[j] += dy * w;
        }
        vx[i] += fx;
        vy[i] += fy;
    }
}

// Barnes-Hut, walked once per leaf: a cell far enough from the whole leaf for its size pushes
// all of the leaf's bodies as one body at its centre of mass, nearer cells open up.
function pushFar(n: number, q: number) {
    if (ordered !== n) {
        for (let i = 0; i < n; i++) order[i] = i;
        ordered = n;
    }
    cells = 1;
    leafCount = 0;
    split(0, 0, n);
    const [ord, sx, sy, vx, vy, g, t, st] = [order, SX, SY, VX, VY, geo, tree, stack];
    const [fx0, fy0, fm, nx, ny, nk] = [farX, farY, farM, nearX, nearY, nearK];
    for (let k = 0; k < n; k++) {
        sx[k] = X[ord[k]];
        sy[k] = Y[ord[k]];
    }
    const t2 = SIM.theta * SIM.theta;
    for (let l = 0; l < leafCount; l++) {
        const leaf = leaves[l];
        const lx0 = g[leaf * 8];
        const ly0 = g[leaf * 8 + 1];
        const lx1 = g[leaf * 8 + 2];
        const ly1 = g[leaf * 8 + 3];
        const llo = t[leaf * 4 + 2];
        const lhi = t[leaf * 4 + 3];
        let far = 0;
        let near = 0;
        let top = 0;
        st[top++] = 0;
        while (top > 0) {
            const c = st[--top];
            const lo = t[c * 4 + 2];
            const hi = t[c * 4 + 3];
            if (lo > llo || hi < lhi) {
                const cx = g[c * 8 + 4];
                const cy = g[c * 8 + 5];
                const dx = cx < lx0 ? lx0 - cx : cx > lx1 ? cx - lx1 : 0;
                const dy = cy < ly0 ? ly0 - cy : cy > ly1 ? cy - ly1 : 0;
                if (g[c * 8 + 6] < t2 * (dx * dx + dy * dy)) {
                    fx0[far] = cx;
                    fy0[far] = cy;
                    fm[far++] = g[c * 8 + 7];
                    continue;
                }
            }
            const kids = t[c * 4 + 1];
            if (kids === 0) {
                for (let j = lo; j < hi; j++) {
                    nx[near] = sx[j];
                    ny[near] = sy[j];
                    nk[near++] = j;
                }
                continue;
            }
            const first = t[c * 4];
            for (let m = 0; m < kids; m++) st[top++] = first + m;
        }
        for (let k = llo; k < lhi; k++) {
            const x = sx[k];
            const y = sy[k];
            let fx = 0;
            let fy = 0;
            for (let a = 0; a < far; a++) {
                const dx = fx0[a] - x;
                const dy = fy0[a] - y;
                const w = fm[a] / Math.max(dx * dx + dy * dy, 1);
                fx -= dx * w;
                fy -= dy * w;
            }
            for (let a = 0; a < near; a++) {
                let dx = nx[a] - x;
                let dy = ny[a] - y;
                if (dx === 0 && dy === 0) {
                    const j = nk[a];
                    if (j === k) continue;
                    dx = dy = j > k ? 0.1 : -0.1;
                }
                const w = 1 / Math.max(dx * dx + dy * dy, 1);
                fx -= dx * w;
                fy -= dy * w;
            }
            vx[ord[k]] += fx * q;
            vy[ord[k]] += fy * q;
        }
    }
}

/** One layout step: links pull to their length, nodes push apart, gravity holds the middle. Returns the farthest any node moved, in px. */
export function tick(sim: Sim, shape: Shape, { linkDistance, repulsion, pull }: Forces): number {
    const { bodies, w, h } = sim;
    sim.alpha += (sim.target - sim.alpha) * SIM.alphaDecay;
    const a = sim.alpha;
    const n = bodies.length;
    grow(n);
    for (let i = 0; i < n; i++) {
        const b = bodies[i];
        X[i] = b.x;
        Y[i] = b.y;
        VX[i] = b.vx;
        VY[i] = b.vy;
    }
    const { ends, bias, scale } = linksOf(shape);
    const ap = a * pull;
    for (let l = 0; l < bias.length; l++) {
        const i = ends[l * 2];
        const j = ends[l * 2 + 1];
        let dx = X[j] + VX[j] - X[i] - VX[i] || 0.01;
        let dy = Y[j] + VY[j] - Y[i] - VY[i] || 0.01;
        const d = Math.sqrt(dx * dx + dy * dy);
        const k = ((d - linkDistance) / d) * ap * scale[l];
        const bj = bias[l];
        dx *= k;
        dy *= k;
        VX[j] -= dx * bj;
        VY[j] -= dy * bj;
        VX[i] += dx * (1 - bj);
        VY[i] += dy * (1 - bj);
    }
    // Push scales with the link length squared, so the spacing keeps its proportions.
    const q = (repulsion * linkDistance * linkDistance * a) / 30;
    if (n < SIM.exactBelow) pushExact(n, q);
    else pushFar(n, q);
    // A wide box pulls harder up and down, so the layout spreads along its long side.
    const gx = SIM.gravity * a * Math.min(1, h / w || 1);
    const gy = SIM.gravity * a * Math.min(1, w / h || 1);
    const ex = Math.min(SIM.edge, w / 2);
    const ey = Math.min(SIM.edge, h / 2);
    const f = SIM.friction;
    let moved = 0;
    for (let i = 0; i < n; i++) {
        const b = bodies[i];
        if (b.pin) {
            [b.x, b.y] = b.pin;
            b.vx = 0;
            b.vy = 0;
            continue;
        }
        let x = X[i];
        let y = Y[i];
        let vx = (VX[i] + (w / 2 - x) * gx) * f;
        let vy = (VY[i] + (h / 2 - y) * gy) * f;
        x += vx;
        y += vy;
        if (x < ex || x > w - ex) {
            x = Math.min(Math.max(x, ex), w - ex);
            vx = 0;
        }
        if (y < ey || y > h - ey) {
            y = Math.min(Math.max(y, ey), h - ey);
            vy = 0;
        }
        const dx = x - X[i];
        const dy = y - Y[i];
        if (dx * dx + dy * dy > moved) moved = dx * dx + dy * dy;
        b.x = x;
        b.y = y;
        b.vx = vx;
        b.vy = vy;
    }
    return Math.sqrt(moved);
}

// Ticks until no node moves more than SIM.still in a step or the heat is gone; returns the steps.
function rest(sim: Sim, shape: Shape, forces: Forces, most: number): number {
    let steps = 0;
    while (steps < most && sim.alpha >= SIM.alphaMin) {
        steps++;
        if (tick(sim, shape, forces) < SIM.still) break;
    }
    return steps;
}

// The graph with each node merged into a linked partner, else into a merged neighbour; unlinked nodes pair up.
function merge({ links, near, degree }: Shape): { parent: Int32Array; coarse: Shape } {
    const n = degree.length;
    const parent = new Int32Array(n).fill(-1);
    let count = 0;
    for (let i = 0; i < n; i++) {
        if (parent[i] >= 0) continue;
        let best = -1;
        for (const j of near[i]) if (parent[j] < 0 && (best < 0 || degree[j] < degree[best])) best = j;
        if (best >= 0) parent[i] = parent[best] = count++;
    }
    let lone = -1;
    for (let i = 0; i < n; i++) {
        if (parent[i] >= 0) continue;
        if (near[i].length) parent[i] = parent[near[i][0]];
        else if (lone >= 0) [parent[i], lone] = [parent[lone], -1];
        else [parent[i], lone] = [count++, i];
    }
    const seen = new Set<number>();
    const pairs: [number, number][] = [];
    const close: number[][] = Array.from({ length: count }, () => []);
    for (const [i, j] of links) {
        const a = Math.min(parent[i], parent[j]);
        const b = Math.max(parent[i], parent[j]);
        if (a === b || seen.has(a * count + b)) continue;
        seen.add(a * count + b);
        pairs.push([a, b]);
        close[a].push(b);
        close[b].push(a);
    }
    return { parent, coarse: { index: new Map(), links: pairs, near: close, degree: close.map((c) => c.length) } };
}

// A cold start on a big graph: lays out ever coarser copies first, each spread out as the start of
// the level below, so the full graph begins untangled and close to rest.
function coarseStart(sim: Sim, shape: Shape, forces: Forces): boolean {
    const levels: { shape: Shape; parent: Int32Array }[] = [];
    let top = shape;
    while (top.degree.length > SIM.coarsest) {
        const { parent, coarse } = merge(top);
        if (coarse.degree.length > top.degree.length * 0.8) break;
        levels.push({ shape: top, parent });
        top = coarse;
    }
    if (!levels.length) return false;
    const { w, h } = sim;
    const spacing = forces.linkDistance;
    let level: Sim = { bodies: top.degree.map((_, i) => spiral(i, w, h, spacing)), alpha: 1, target: 0, w, h };
    rest(level, top, forces, SIM.settleSteps);
    for (let l = levels.length - 1; l >= 0; l--) {
        const { shape: fine, parent } = levels[l];
        const from = level.bodies;
        const scale = Math.sqrt(fine.degree.length / from.length);
        const bodies = l === 0 ? sim.bodies : fine.degree.map(() => ({ x: 0, y: 0, vx: 0, vy: 0, pin: null }));
        bodies.forEach((b, i) => {
            const p = from[parent[i]];
            b.x = w / 2 + (p.x - w / 2) * scale + Math.cos(i * GOLDEN) * spacing * 0.25;
            b.y = h / 2 + (p.y - h / 2) * scale + Math.sin(i * GOLDEN) * spacing * 0.25;
            b.vx = 0;
            b.vy = 0;
        });
        level = { bodies, alpha: SIM.levelHeat, target: 0, w, h };
        if (l > 0) rest(level, fine, forces, SIM.levelSteps);
    }
    sim.alpha = SIM.levelHeat;
    return true;
}

/** Runs the layout until it rests, at once. A cold start (alpha 1) on a big graph starts from a coarse layout. Returns the steps it took. */
export function settle(sim: Sim, shape: Shape, forces: Forces): number {
    sim.target = 0;
    const coarse = sim.alpha >= 1 && sim.bodies.length >= SIM.coarseFrom && !sim.bodies.some((b) => b.pin) && coarseStart(sim, shape, forces);
    const steps = rest(sim, shape, forces, coarse ? SIM.levelSteps : SIM.settleSteps);
    sim.alpha = 0;
    for (const b of sim.bodies) {
        b.vx = 0;
        b.vy = 0;
    }
    return steps;
}

export const DIRECTIONS: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };

/** The closest node in a direction, within a cone of about 63 degrees each side, or -1. */
export function nearest(bodies: Body[], from: number, [ux, uy]: [number, number]): number {
    const o = bodies[from];
    let best = -1;
    let score = Infinity;
    bodies.forEach((b, i) => {
        if (i === from) return;
        const dx = b.x - o.x;
        const dy = b.y - o.y;
        const along = dx * ux + dy * uy;
        const across = Math.abs(dx * uy - dy * ux);
        if (along <= 0 || across > along * 2) return;
        // Off axis counts double, so the node straight ahead wins over a closer one to the side.
        const s = along + across * 2;
        if (s < score) {
            score = s;
            best = i;
        }
    });
    return best;
}

export const MAX_CLUSTERS = 4;
const HUBS = 3;

/** The node sets the glow gathers behind: the largest groups, or else the best linked nodes and their neighbours. */
export function clustersOf(nodes: GraphNode[], shape: Shape): number[][] {
    if (nodes.some((n) => n.group)) {
        const groups = new Map<string, number[]>();
        nodes.forEach((n, i) => {
            if (!n.group) return;
            const list = groups.get(n.group) ?? [];
            list.push(i);
            groups.set(n.group, list);
        });
        return [...groups.values()].sort((a, b) => b.length - a.length).slice(0, MAX_CLUSTERS);
    }
    const order = nodes.map((_, i) => i).sort((a, b) => shape.degree[b] - shape.degree[a]);
    const taken = new Set<number>();
    const out: number[][] = [];
    for (const i of order) {
        if (out.length === HUBS || shape.degree[i] < 2) break;
        if (taken.has(i)) continue;
        const members = [i, ...shape.near[i]];
        members.forEach((m) => taken.add(m));
        out.push(members);
    }
    return out;
}
