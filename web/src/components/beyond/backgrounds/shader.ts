import { useEffect, useRef, type RefObject } from "react";
import { paletteReader, useCanvasBackground, type CanvasBackgroundOptions, type CanvasScene, type RGB } from "./canvasLoop";

// A fragment shader as a background: one triangle over the canvas, run by the
// canvas loop (frame cap, still frames, offscreen pause, adaptive resolution).
// A background writes its `main()` on top of SHADER_PRELUDE and names the
// uniforms it reads.

export const MAX_COLORS = 4;
// Time wraps here so float precision holds over a long session, crossfading
// over WRAP_FADE seconds from the old time to the wrapped one instead of jumping.
const TIME_WRAP = 3600;
const WRAP_FADE = 2;

/** A scene clock moved on by `step` seconds, wrapped once the crossfade past the wrap is over. */
export function advanceClock(time: number, step: number): number {
    const t = time + step;
    return Math.abs(t) >= TIME_WRAP + WRAP_FADE ? t % TIME_WRAP : t;
}

/** Past the wrap: the wrapped time and its share of the crossfade, 0 to 1. Null outside it. */
export function wrapFade(time: number): { time: number; fade: number } | null {
    const fade = (Math.abs(time) - TIME_WRAP) / WRAP_FADE;
    return fade > 0 && fade < 1 ? { time: time - Math.sign(time) * TIME_WRAP, fade } : null;
}

/** Draws through `frame` at `time`, and past the wrap again at the wrapped time over it. `frame` calls `blend` just before its draw to the screen. */
export function drawWrapped(gl: WebGLRenderingContext, time: number, frame: (time: number, blend: () => void) => void) {
    frame(time, () => {});
    const over = wrapFade(time);
    if (!over) return;
    frame(over.time, () => {
        gl.enable(gl.BLEND);
        gl.blendColor(0, 0, 0, over.fade);
        gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    });
    gl.disable(gl.BLEND);
}

/** A sampler uniform's source, uploaded premultiplied with rows bottom up. It uploads when a new object comes back, or every draw when `live` (a video, a canvas drawn into). */
export type Texture = { texture: TexImageSource; live?: boolean };

export type Uniforms = Record<string, number | readonly number[] | Texture>;

export type ShaderOptions = {
    /** Any CSS colours, up to four. Defaults to the theme's accent tokens. */
    colors?: string[];
    /** Time multiplier. */
    speed?: number;
    /** Uniforms beyond the shared ones, read every frame. A `Texture` value feeds a sampler. */
    uniforms?: () => Uniforms;
    /**
     * A second fragment, read once at mount. The scene then renders into a texture at its own
     * resolution, and this pass draws it to a canvas at device pixels, reading it from `uScene`.
     * Its uniforms are the shared ones (`uResolution` is the canvas) and the numeric `uniforms`.
     */
    post?: string;
};

/** Each two pass scene's own size in px, so a pointer can be read in scene px. */
export const sceneSizes = new WeakMap<HTMLCanvasElement, [number, number]>();

// The unit the post pass reads the scene from, clear of the scene's own samplers.
const SCENE_UNIT = 7;

// Shared by every shader background. Colours arrive in OKLab, so palette blends
// stay even; scenes work in linear light and end with finish().
export const SHADER_PRELUDE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uResolution;
uniform float uTime;
uniform float uPixel;
uniform vec3 uColors[${MAX_COLORS}];
uniform float uColorCount;

#ifndef HAS_DERIVATIVES
#define fwidth(x) ((x) * 0.0 + 0.002)
#endif

vec3 oklabToLinear(vec3 c) {
    float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
    float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
    float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
    l = l * l * l; m = m * m * m; s = s * s * s;
    return vec3(
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}

// t from 0 to 1 along the palette, blended in OKLab, returned in linear light.
vec3 paletteAt(float t) {
    float x = clamp(t, 0.0, 1.0) * max(uColorCount - 1.0, 1.0);
    vec3 c = mix(uColors[0], uColors[1], clamp(x, 0.0, 1.0));
    c = mix(c, uColors[2], clamp(x - 1.0, 0.0, 1.0));
    c = mix(c, uColors[3], clamp(x - 2.0, 0.0, 1.0));
    return max(oklabToLinear(c), 0.0);
}

float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
}

vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
}

// Gradient noise, about -0.7 to 0.7.
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = dot(hash22(i) * 2.0 - 1.0, f);
    float b = dot(hash22(i + vec2(1.0, 0.0)) * 2.0 - 1.0, f - vec2(1.0, 0.0));
    float c = dot(hash22(i + vec2(0.0, 1.0)) * 2.0 - 1.0, f - vec2(0.0, 1.0));
    float d = dot(hash22(i + 1.0) * 2.0 - 1.0, f - 1.0);
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 e = vec2(1.0, 0.0);
    float n000 = dot(hash33(i) * 2.0 - 1.0, f);
    float n100 = dot(hash33(i + e.xyy) * 2.0 - 1.0, f - e.xyy);
    float n010 = dot(hash33(i + e.yxy) * 2.0 - 1.0, f - e.yxy);
    float n110 = dot(hash33(i + e.xxy) * 2.0 - 1.0, f - e.xxy);
    float n001 = dot(hash33(i + e.yyx) * 2.0 - 1.0, f - e.yyx);
    float n101 = dot(hash33(i + e.xyx) * 2.0 - 1.0, f - e.xyx);
    float n011 = dot(hash33(i + e.yxx) * 2.0 - 1.0, f - e.yxx);
    float n111 = dot(hash33(i + 1.0) * 2.0 - 1.0, f - 1.0);
    return mix(
        mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
        mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}

float ign(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

// Linear colour and coverage to premultiplied sRGB, with a 1 LSB triangular
// dither so dark gradients never band.
vec4 finish(vec3 linear, float alpha) {
    float a = clamp(alpha, 0.0, 1.0);
    vec3 c = pow(clamp(linear, 0.0, 1.0), vec3(1.0 / 2.2)) * a;
    float n = (ign(gl_FragCoord.xy) + ign(gl_FragCoord.xy + 5.588238) - 1.0) / 255.0;
    return vec4(clamp(c + n, 0.0, a), a);
}
`;

/**
 * A post pass for a glow scene that writes its light as sRGB, at most 1: film grain at device
 * pixels where there is light, then the brightest channel as coverage, so the page is the ground.
 */
export const GRAIN_PASS = `
uniform sampler2D uScene;
uniform float uGrain;
uniform vec2 uSeed;

// The grain at grain 1.
const float GRAIN = 0.08;

void main() {
    vec3 s = texture2D(uScene, gl_FragCoord.xy / uResolution).rgb;
    vec2 g = gl_FragCoord.xy + uSeed;
    float n = (hash12(g) + hash12(g + 71.3) - 1.0) * GRAIN * uGrain;
    s = max(s + n * smoothstep(0.0, 0.05, max(s.r, max(s.g, s.b))), 0.0);
    float a = min(max(s.r, max(s.g, s.b)), 1.0);
    if (a <= 0.002) discard;
    gl_FragColor = finish(pow(min(s / a, 1.0), vec3(2.2)), a);
}
`;

/** The one triangle's vertex shader. A program built from the same texts elsewhere hits the browser's program cache. */
export const SHADER_VERTEX = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;
const VERTEX = SHADER_VERTEX;

const toLinear = (c: number) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** sRGB 0 to 255 as OKLab. */
export function oklab([r8, g8, b8]: RGB): [number, number, number] {
    const r = toLinear(r8), g = toLinear(g8), b = toLinear(b8);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
}

function compile(gl: WebGLRenderingContext, type: number, source: string) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
}

// Scene builds per canvas, so a release queued before a rebuild on the same canvas stands down.
const builds = new WeakMap<HTMLCanvasElement, number>();

/** The canvas's WebGL context, counted as a build for `releaseWhenGone`. */
export function webglContext<T extends "webgl" | "webgl2" = "webgl">(
    canvas: HTMLCanvasElement,
    attributes: WebGLContextAttributes,
    type?: T,
): (T extends "webgl2" ? WebGL2RenderingContext : WebGLRenderingContext) | null {
    const gl = canvas.getContext(type ?? "webgl", attributes) as (T extends "webgl2" ? WebGL2RenderingContext : WebGLRenderingContext) | null;
    if (gl) builds.set(canvas, (builds.get(canvas) ?? 0) + 1);
    return gl;
}

/**
 * Runs `setup`, with loss and restore handled for the scene's life: a lost context is kept restorable,
 * `onLost` drops what it held, and a restore runs `setup` again, then `redraw`. Listens first, since a
 * context lost at creation reports it later. Null when setup failed on a live context; else the unlisten.
 */
export function watchContext(canvas: HTMLCanvasElement, gl: WebGLRenderingContext, setup: () => boolean, onLost: () => void, redraw: () => void): (() => void) | null {
    const lost = (e: Event) => {
        e.preventDefault();
        onLost();
    };
    const restored = () => {
        if (setup()) redraw();
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    const off = () => {
        canvas.removeEventListener("webglcontextlost", lost);
        canvas.removeEventListener("webglcontextrestored", restored);
    };
    if (setup() || gl.isContextLost()) return off;
    off();
    return null;
}

/** Frees the context of a canvas that left the page now, not at GC: a browser keeps about 16 live. A rebuild on the same canvas keeps it, even off the page. */
export function releaseWhenGone(canvas: HTMLCanvasElement, gl: WebGLRenderingContext) {
    const build = builds.get(canvas);
    queueMicrotask(() => {
        if (!canvas.isConnected && builds.get(canvas) === build) gl.getExtension("WEBGL_lose_context")?.loseContext();
    });
}

export type PendingProgram = { program: WebGLProgram; shaders: WebGLShader[] };

/** Starts compiling and linking a vertex and fragment shader, attribute 0 bound to `aPos`, without waiting for the driver. */
export function startProgram(gl: WebGLRenderingContext, vertex: string, fragment: string): PendingProgram | null {
    const vs = compile(gl, gl.VERTEX_SHADER, vertex);
    const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
    const program = vs && fs && gl.createProgram();
    if (!program) {
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, "aPos");
    gl.linkProgram(program);
    return { program, shaders: [vs!, fs!] };
}

/** True once the driver is done with it, so asking for its status no longer stalls the page. Always true without the extension. */
export function programReady(gl: WebGLRenderingContext, { program }: PendingProgram): boolean {
    const ext = gl.getExtension("KHR_parallel_shader_compile");
    return !ext || !!gl.getProgramParameter(program, ext.COMPLETION_STATUS_KHR);
}

/** The linked program, or null when it failed, logged unless the context is lost. Waits for the driver while it still works. */
export function finishProgram(gl: WebGLRenderingContext, { program, shaders }: PendingProgram): WebGLProgram | null {
    const failed = shaders.filter((s) => !gl.getShaderParameter(s, gl.COMPILE_STATUS));
    const ok = !failed.length && !!gl.getProgramParameter(program, gl.LINK_STATUS);
    if (!ok && !gl.isContextLost()) {
        const logs = failed.length ? failed.map((s) => gl.getShaderInfoLog(s)) : [gl.getProgramInfoLog(program)];
        for (const log of logs) console.error(`BeyondUI shader: ${log}`);
    }
    for (const shader of shaders) gl.deleteShader(shader);
    if (ok) return program;
    gl.deleteProgram(program);
    return null;
}

/** Compiles and links a vertex and fragment shader, attribute 0 bound to `aPos`. Null when either fails, logged unless the context is lost. */
export function buildProgram(gl: WebGLRenderingContext, vertex: string, fragment: string): WebGLProgram | null {
    const pending = startProgram(gl, vertex, fragment);
    return pending && finishProgram(gl, pending);
}

type Live = RefObject<ShaderOptions & { fragment: string }>;

function shaderScene(canvas: HTMLCanvasElement, start: number, live: Live): CanvasScene | null {
    const gl = webglContext(canvas, {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
        powerPreference: "low-power",
    });
    if (!gl) return null;
    const palette = paletteReader(canvas);
    const postSource = live.current.post;
    let program: WebGLProgram | null = null;
    let buffer: WebGLBuffer | null = null;
    let locations = new WeakMap<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
    // The post pass, and the texture the scene renders into for it.
    let post: WebGLProgram | null = null;
    let target: { fbo: WebGLFramebuffer | null; tex: WebGLTexture | null; w: number; h: number } | null = null;
    let cssW = 1;
    let cssH = 1;
    // Per sampler: its texture, unit, last upload, and whether a failed upload was reported.
    let slots = new Map<string, { tex: WebGLTexture | null; unit: number; source: TexImageSource | null; warned: boolean }>();
    let uploaded: RGB[] | null = null;
    let time = start;
    let scale = 1;
    let head = "";
    // The fragment the program runs, and a newer one compiling beside it.
    let built = "";
    let pending: PendingProgram | null = null;
    let waiting = "";
    let poll = 0;

    const drop = () => {
        cancelAnimationFrame(poll);
        poll = 0;
        if (pending) {
            for (const shader of pending.shaders) gl.deleteShader(shader);
            gl.deleteProgram(pending.program);
        }
        pending = null;
    };

    const setup = () => {
        drop();
        const derivatives = !!gl.getExtension("OES_standard_derivatives");
        head = derivatives ? "#extension GL_OES_standard_derivatives : enable\n#define HAS_DERIVATIVES 1\n" : "";
        built = live.current.fragment;
        program = buildProgram(gl, VERTEX, head + SHADER_PRELUDE + built);
        const p = program;
        if (!p) return false;
        if (postSource) {
            post = buildProgram(gl, VERTEX, head + SHADER_PRELUDE + postSource);
            // Without it the scene alone would draw opaque on the sharp canvas.
            if (!post) {
                gl.deleteProgram(p);
                program = null;
                return false;
            }
            const tex = gl.createTexture();
            gl.activeTexture(gl.TEXTURE0 + SCENE_UNIT);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            // Linear, so the scene scales up smooth; no mipmaps and clamped edges for any size.
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            target = { fbo: gl.createFramebuffer(), tex, w: 0, h: 0 };
        }
        locations = new WeakMap();
        slots = new Map();
        uploaded = null;
        gl.useProgram(p);
        // One triangle past the corners covers the canvas with no diagonal seam.
        buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        return true;
    };

    const at = (p: WebGLProgram, name: string) => {
        let known = locations.get(p);
        if (!known) locations.set(p, known = new Map());
        if (!known.has(name)) known.set(name, gl.getUniformLocation(p, name));
        return known.get(name) ?? null;
    };

    // Sizes the scene texture, which clears it, only on a real change.
    const fit = (w: number, h: number) => {
        if (!target || (target.w === w && target.h === h)) return;
        gl.activeTexture(gl.TEXTURE0 + SCENE_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, target.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.tex, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        target.w = w;
        target.h = h;
    };

    const bind = (name: string, loc: WebGLUniformLocation, { texture: source, live }: Texture) => {
        let slot = slots.get(name);
        if (!slot) {
            slot = { tex: gl.createTexture(), unit: slots.size, source: null, warned: false };
            slots.set(name, slot);
            gl.activeTexture(gl.TEXTURE0 + slot.unit);
            gl.bindTexture(gl.TEXTURE_2D, slot.tex);
            // No mipmaps and clamped edges, so any size works in WebGL 1.
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        gl.activeTexture(gl.TEXTURE0 + slot.unit);
        gl.bindTexture(gl.TEXTURE_2D, slot.tex);
        // A video without a frame yet would throw.
        const noFrame = typeof HTMLVideoElement !== "undefined" && source instanceof HTMLVideoElement && source.readyState < 2;
        if ((live || source !== slot.source) && !noFrame) {
            slot.source = source;
            // Rows bottom up, like gl_FragCoord, and premultiplied so filtering never darkens a soft edge.
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
            try {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
            } catch {
                if (!slot.warned) console.error(`BeyondUI shader: ${name} could not be uploaded. A cross-origin source needs CORS.`);
                slot.warned = true;
                // One clear texel, so the shader samples nothing instead of an empty texture's opaque black.
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            }
        }
        gl.uniform1i(loc, slot.unit);
    };

    // On `p`, which must be the program in use.
    const set = (name: string, value: number | readonly number[] | Texture, p = program!) => {
        const loc = at(p, name);
        if (!loc) return;
        if (typeof value === "number") return gl.uniform1f(loc, value);
        if ("texture" in value) return bind(name, loc, value);
        if (value.length === 2) gl.uniform2fv(loc, value as number[]);
        else if (value.length === 3) gl.uniform3fv(loc, value as number[]);
        else if (value.length === 4) gl.uniform4fv(loc, value as number[]);
    };

    // A new fragment compiles off the main thread where the driver can, while the old program
    // keeps drawing; the newest one waiting goes next, so fast changes skip what they passed.
    const check = (redraw: boolean) => {
        poll = 0;
        if (!pending || gl.isContextLost()) return;
        if (!programReady(gl, pending)) {
            poll = requestAnimationFrame(() => check(true));
            return;
        }
        const next = finishProgram(gl, pending);
        pending = null;
        built = waiting;
        if (next) {
            gl.deleteProgram(program);
            program = next;
            uploaded = null;
            gl.useProgram(next);
        }
        if (redraw) draw(0);
    };

    const swap = () => {
        const wanted = live.current.fragment;
        if (!pending && wanted !== built) {
            waiting = wanted;
            pending = startProgram(gl, VERTEX, head + SHADER_PRELUDE + wanted);
            // One that cannot start counts as built, so it is not tried every frame.
            if (!pending) built = wanted;
        }
        if (pending && !poll) check(false);
    };

    const draw = (dt: number) => {
        if (!program || gl.isContextLost()) return;
        swap();
        time = advanceClock(time, dt * (live.current.speed ?? 1));
        const scene = program;
        const split = post && target ? post : null;
        const sw = split ? Math.max(1, Math.round(cssW * scale)) : canvas.width;
        const sh = split ? Math.max(1, Math.round(cssH * scale)) : canvas.height;
        if (split) {
            fit(sw, sh);
            sceneSizes.set(canvas, [sw, sh]);
        }
        gl.useProgram(scene);
        set("uResolution", [sw, sh]);
        set("uPixel", scale);
        const colors = palette(live.current.colors);
        if (colors !== uploaded && colors.length) {
            uploaded = colors;
            const list = colors.slice(0, MAX_COLORS);
            const flat = new Float32Array(MAX_COLORS * 3);
            // Unused slots repeat the last colour, so a short palette never blends into black.
            for (let i = 0; i < MAX_COLORS; i++) flat.set(oklab(list[Math.min(i, list.length - 1)]), i * 3);
            const loc = at(scene, "uColors");
            if (loc) gl.uniform3fv(loc, flat);
            set("uColorCount", list.length);
        }
        const extra = live.current.uniforms?.();
        if (extra) for (const name in extra) set(name, extra[name]);
        if (split) {
            gl.useProgram(split);
            set("uResolution", [canvas.width, canvas.height], split);
            set("uPixel", canvas.width / cssW, split);
            const loc = at(split, "uScene");
            if (loc) gl.uniform1i(loc, SCENE_UNIT);
            if (extra) for (const name in extra) {
                const value = extra[name];
                if (typeof value === "number" || !("texture" in value)) set(name, value, split);
            }
        }
        drawWrapped(gl, time, (t, blend) => {
            gl.useProgram(scene);
            set("uTime", t, scene);
            if (split) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, target!.fbo);
                gl.viewport(0, 0, sw, sh);
                gl.clear(gl.COLOR_BUFFER_BIT);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                gl.useProgram(split);
                set("uTime", t, split);
            }
            gl.viewport(0, 0, canvas.width, canvas.height);
            blend();
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        });
    };

    const unwatch = watchContext(canvas, gl, setup, () => { program = post = target = null; drop(); }, () => draw(0));
    if (!unwatch) return null;

    return {
        resize: (w, h, s) => {
            cssW = w;
            cssH = h;
            scale = s;
        },
        sharp: !!postSource,
        draw: (_now, dt) => draw(dt),
        destroy: () => {
            unwatch();
            drop();
            gl.deleteBuffer(buffer);
            gl.deleteProgram(program);
            gl.deleteProgram(post);
            gl.deleteFramebuffer(target?.fbo ?? null);
            gl.deleteTexture(target?.tex ?? null);
            sceneSizes.delete(canvas);
            post = target = null;
            for (const slot of slots.values()) gl.deleteTexture(slot.tex);
            slots.clear();
            program = buffer = null;
            releaseWhenGone(canvas, gl);
        },
    };
}

// Mounts `fragment` as a background for the component's life. `start` is the
// time in seconds of the first frame, so it decides what a still frame shows.
// Options are read every frame, so prop changes need no rebuild. A new fragment
// compiles on the same context and takes over once ready, the clock running on.
export function useShaderBackground(
    fragment: string,
    options: ShaderOptions & CanvasBackgroundOptions & { start: number },
): RefObject<HTMLCanvasElement | null> {
    const live = useRef({ ...options, fragment });
    useEffect(() => { live.current = { ...options, fragment }; });
    return useCanvasBackground((canvas) => shaderScene(canvas, options.start, live), options);
}
