import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

import "../../web/src/i18n";
import { toast } from "../../web/src/components/beyond/primitives/toast/toastQueue";

// What jsdom lacks. No WebGL either, so the glow takes its CSS fallback.
const observer = class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
};
/** Answers width queries for a window this wide, false to the rest. */
export const mediaAt = (width: number) =>
  ((media: string) => {
    const [, side, px] = /\((min|max)-width: ([\d.]+)px\)/.exec(media) ?? [];
    const matches = side === "min" ? width >= +px : side === "max" ? width <= +px : false;
    return { matches, media, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false };
  }) as typeof window.matchMedia;
window.matchMedia ??= mediaAt(1280);
globalThis.CSS ??= { escape: (s: string) => s } as typeof CSS;
globalThis.ResizeObserver ??= observer;
globalThis.IntersectionObserver ??= observer as unknown as typeof IntersectionObserver;
HTMLCanvasElement.prototype.getContext = () => null;

afterEach(() => {
  cleanup();
  toast.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});
