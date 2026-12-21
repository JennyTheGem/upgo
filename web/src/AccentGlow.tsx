import { useEffect, useState, type ComponentProps, type RefObject } from "react";

import DuskBand from "./components/beyond/backgrounds/duskBand";
import { webglSupported } from "./components/beyond/backgrounds/loop";
import { useAfterPaint } from "./useAfterPaint";

/** True while the element scrolls, until 200ms after its last scroll event. */
function useScrolling(ref?: RefObject<HTMLElement | null>) {
  const [scrolling, setScrolling] = useState(false);
  useEffect(() => {
    const el = ref?.current;
    if (!el) return;
    let timer: number | undefined;
    const onScroll = () => {
      setScrolling(true);
      clearTimeout(timer);
      timer = window.setTimeout(() => setScrolling(false), 200);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      clearTimeout(timer);
    };
  }, [ref]);
  return scrolling;
}

type Props = ComponentProps<typeof DuskBand> & {
  /** Class of the wrapper the shader sits in. */
  className: string;
  /** Marks the wrapper and remounts the shader, for callers that recolour it. */
  finished?: boolean;
  /** Pauses the shader while this element scrolls. */
  scroller?: RefObject<HTMLElement | null>;
};

/** The one way to show a shader: mounts after first paint, pauses while the page scrolls, a plain wrapper (CSS fallback) without WebGL. */
export function AccentGlow({ className, finished, scroller, paused, ...band }: Props) {
  const [gl] = useState(webglSupported);
  const scrolling = useScrolling(scroller);
  const ready = useAfterPaint(gl);
  return (
    <div className={className} data-fallback={!gl || undefined} data-finished={finished || undefined} aria-hidden>
      {gl && ready && <DuskBand key={String(finished)} {...band} paused={paused || scrolling} />}
    </div>
  );
}
