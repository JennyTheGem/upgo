import { useEffect, useState } from "react";

/** False on the first paint, true once the browser is idle: heavy extras (a shader compile) wait so the page shows first. */
export function useAfterPaint(enabled = true): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const show = () => setReady(true);
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(show, { timeout: 500 });
      return () => cancelIdleCallback(id);
    }
    const id = window.setTimeout(show, 50);
    return () => window.clearTimeout(id);
  }, [enabled]);
  return ready;
}
