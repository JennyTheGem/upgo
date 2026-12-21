import { GlowCanvas, type GlowProps } from "../glow";

export type DuskBandProps = GlowProps & {
    /** How far up the box the band rises: 2 doubles it. */
    height?: number;
};

// A smoky band of light along the bottom, hot at the horizon and cooling as it
// rises. Its top edge wobbles with noise and the smoke drifts sideways.
const FRAGMENT = `
uniform float uHeight;

void main() {
    vec2 uv = boxUv();
    float t = uTime * DRIFT;
    float h = (uv.y + 0.5) / max(uHeight, 0.05);
    float wob = fbm(vec2(uv.x * 1.6 + t * 0.05, t * 0.03), 4);
    float smoke = 0.6 + 0.8 * fbm(vec2(uv.x * 3.0 + t * 0.03, h * 3.0 - t * 0.04), 4);
    float top = 0.22 + 0.1 * wob;
    float hh = h - 0.1 * wob;
    float above = max(hh, 0.0);
    float body = exp(-above * above / (top * top * 0.5)) * smoke;
    float edge = exp(-pow(above, 1.5) * 14.0) * (0.6 + 0.5 * smoke);
    vec3 col = mix(bodyColor(), farColor(), smoothstep(0.1, 0.38, hh));
    col = mix(hotColor(), col, smoothstep(0.0, 0.14, hh));
    vec3 c = col * (body * 0.7 + edge * 0.5);
    c += hotColor() * exp(-hh * hh * 40.0) * (1.0 - smoothstep(0.0, 0.5, hh)) * 0.3;
    glow(c);
}`;

// A dusk glow along the bottom of the box, smoky and hot at the horizon, with
// film grain, fading into the page. Still under reduce motion.
export default function DuskBand({ height = 1, ...rest }: DuskBandProps) {
    return <GlowCanvas {...rest} fragment={FRAGMENT} name="beyDuskBand" uniforms={() => ({ uHeight: height })} />;
}
