import { createRef, Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useVirtualWindow } from "../components/beyond/scroll/useVirtualWindow";
import { PageScroll } from "./rows";

/**
 * A list of `rows`, every row exactly `size` px tall (its CSS must hold that), of which only the ones
 * near the view are mounted. The page scrolls as a whole, so the list measures against the page's box.
 */
export function VirtualRows<T>({
  rows,
  size,
  rowKey,
  renderRow,
  className,
  motionKey,
}: {
  rows: readonly T[];
  size: number;
  rowKey: (row: T) => string;
  /** Returns the row's `<li>`. */
  renderRow: (row: T, index: number) => ReactNode;
  className?: string;
  /** When it changes (a section folds), rows glide from where they were to where they are now. */
  motionKey?: string;
}) {
  const scrollRef = useContext(PageScroll);
  // The hook reads where the list starts only on mount and resize. Content above it (traps folding,
  // the Now list) can move it without either, so a move hands the hook a fresh ref, which measures again.
  const [moved, setMoved] = useState(0);
  const contentRef = useMemo(() => (void moved, createRef<HTMLUListElement>()), [moved]);
  const { start, end } = useVirtualWindow({ count: rows.length, size, overscan: 6, scrollRef, contentRef });

  useEffect(() => {
    const scroller = scrollRef.current;
    const page = scroller?.firstElementChild;
    if (!scroller || !page || typeof ResizeObserver === "undefined") return;
    const top = () => (contentRef.current ? contentRef.current.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop : 0);
    const was = top();
    const observer = new ResizeObserver(() => {
      if (Math.abs(top() - was) > 1) setMoved((n) => n + 1);
    });
    observer.observe(page);
    return () => observer.disconnect();
  }, [scrollRef, contentRef]);

  // FLIP: a row's top is its index times the row height, so no layout read is needed.
  const tops = useRef(new Map<string, number>());
  const lastMotion = useRef(motionKey);
  useLayoutEffect(() => {
    const list = contentRef.current;
    if (!list) return;
    const glide = lastMotion.current !== motionKey && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    lastMotion.current = motionKey;
    const next = new Map<string, number>();
    const els = list.children;
    rows.slice(start, end).forEach((row, i) => {
      const key = rowKey(row);
      const top = (start + i) * size;
      next.set(key, top);
      const el = els[i];
      if (!glide || !el?.animate) return;
      const was = tops.current.get(key);
      if (was === undefined) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
      else if (was !== top) el.animate([{ transform: `translateY(${was - top}px)` }, { transform: "none" }], { duration: 240, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
    });
    tops.current = next;
  });

  return (
    <ul
      ref={contentRef}
      className={className}
      style={{ paddingBlock: `${start * size}px ${(rows.length - end) * size}px`, ["--row" as string]: `${size}px` }}
    >
      {rows.slice(start, end).map((row, i) => (
        <Fragment key={rowKey(row)}>{renderRow(row, start + i)}</Fragment>
      ))}
    </ul>
  );
}
