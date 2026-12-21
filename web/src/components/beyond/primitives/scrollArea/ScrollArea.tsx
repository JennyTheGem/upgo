import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type ComponentProps,
    type PointerEvent,
    type Ref,
} from "react";

import { useReduceMotion } from "../../animate/useReduceMotion";
import { cx, FOCUSABLE, mergeRef } from "../../utils";
import "./scrollArea.css";

// How long the bar stays after the last scroll or pointer move.
const IDLE_MS = 1000;
// Shortest thumb, so a long list still leaves something to grab.
const MIN_THUMB = 24;
// A track press scrolls this share of the visible length.
const PAGE = 0.9;


type Axis = "x" | "y";

export type ScrollAreaProps = {
    /** Which way the content scrolls. Default "y". */
    axis?: "x" | "y" | "both";
    /** Names the viewport as a region. Give one whenever nothing inside can take focus, since the viewport then becomes the tab stop. */
    label?: string;
    /** Forces whether the viewport is a tab stop. False for a list the keys move from elsewhere, such as a field above it. "scroll" makes it one whenever it scrolls, even with focusable content inside (a table with sort buttons). Unset, it is one when it scrolls with nothing focusable inside. */
    tabStop?: boolean | "scroll";
    /** Reach the scrolling element, to read or set its position. */
    viewportRef?: Ref<HTMLDivElement>;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref">;

const metrics = (vp: HTMLElement, axis: Axis) =>
    axis === "y"
        ? { client: vp.clientHeight, scroll: vp.scrollHeight, at: vp.scrollTop }
        : { client: vp.clientWidth, scroll: vp.scrollWidth, at: Math.abs(vp.scrollLeft) };

const thumbSize = (track: number, client: number, scroll: number) =>
    Math.min(track, Math.max(MIN_THUMB, (track * client) / scroll));

const axesOf = (axis: "x" | "y" | "both"): Axis[] => (axis === "both" ? ["y", "x"] : [axis]);

const trackOf = (bar: HTMLElement, axis: Axis) => (axis === "y" ? bar.clientHeight : bar.clientWidth);

/** A container that scrolls natively, with a thin overlay bar that fades when idle and grows under the pointer. */
export default function ScrollArea({ axis = "y", label, tabStop, viewportRef, onScroll, onPointerMove, className, children, ref, ...rest }: ScrollAreaProps) {
    const reduceMotion = useReduceMotion();
    const root = useRef<HTMLDivElement | null>(null);
    const viewport = useRef<HTMLDivElement | null>(null);
    const content = useRef<HTMLDivElement>(null);
    const barY = useRef<HTMLDivElement>(null);
    const barX = useRef<HTMLDivElement>(null);
    const idle = useRef<number | undefined>(undefined);
    // Where the pointer took hold of the thumb, so the thumb never jumps to centre on it.
    const drag = useRef<{ axis: Axis; grab: number } | null>(null);
    const [tabbable, setTabbable] = useState(false);
    const [scrolls, setScrolls] = useState(false);
    const setRoot = useMemo(() => mergeRef(root, ref), [ref]);
    const setViewport = useMemo(() => mergeRef(viewport, viewportRef), [viewportRef]);

    const barOf = (a: Axis) => (a === "y" ? barY : barX).current;
    const rtl = (vp: HTMLElement) => getComputedStyle(vp).direction === "rtl";

    const sync = useCallback(() => {
        const vp = viewport.current, el = root.current;
        if (!vp || !el) return;
        // An axis dropped by a prop change leaves no mark behind.
        if (axis !== "both") el.removeAttribute(axis === "y" ? "data-overflow-x" : "data-overflow-y");
        let overflows = false;
        for (const a of axesOf(axis)) {
            const bar = a === "y" ? barY.current : barX.current;
            const thumb = bar?.firstElementChild as HTMLElement | null;
            const { client, scroll, at } = metrics(vp, a);
            const on = scroll - client > 1;
            el.toggleAttribute(a === "y" ? "data-overflow-y" : "data-overflow-x", on);
            if (!on || !bar || !thumb) continue;
            overflows = true;
            const track = trackOf(bar, a);
            const size = thumbSize(track, client, scroll);
            const offset = (track - size) * Math.min(1, at / (scroll - client));
            const along = a === "x" && rtl(vp) ? track - size - offset : offset;
            thumb.style[a === "y" ? "height" : "width"] = `${size}px`;
            thumb.style.transform = a === "y" ? `translate3d(0, ${along}px, 0)` : `translate3d(${along}px, 0, 0)`;
        }
        setTabbable(overflows && !vp.querySelector(FOCUSABLE));
        setScrolls(overflows);
    }, [axis]);

    const wake = () => {
        const el = root.current;
        if (!el) return;
        el.setAttribute("data-active", "");
        window.clearTimeout(idle.current);
        idle.current = window.setTimeout(() => el.removeAttribute("data-active"), IDLE_MS);
    };

    useLayoutEffect(() => {
        sync();
        const observer = new ResizeObserver(() => sync());
        if (viewport.current) observer.observe(viewport.current);
        if (content.current) observer.observe(content.current);
        return () => observer.disconnect();
    }, [sync]);

    useEffect(() => () => window.clearTimeout(idle.current), []);

    const stop = tabStop === "scroll" ? scrolls : tabStop ?? tabbable;
    useEffect(() => {
        if (import.meta.env.DEV && stop && !label) {
            console.warn("[ScrollArea] is a tab stop with no `label`, so it is announced unnamed.");
        }
    }, [stop, label]);

    const startDrag = (a: Axis) => (event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        const box = event.currentTarget.getBoundingClientRect();
        drag.current = { axis: a, grab: a === "y" ? event.clientY - box.top : event.clientX - box.left };
        event.currentTarget.setPointerCapture?.(event.pointerId);
        root.current?.setAttribute("data-dragging", a);
        event.preventDefault();
        event.stopPropagation();
    };

    // Sizes are read live on every move, so a list that grows under the drag keeps the thumb under the pointer.
    const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
        const d = drag.current, vp = viewport.current, bar = barOf(d?.axis ?? "y");
        if (!d || !vp || !bar) return;
        const { client, scroll } = metrics(vp, d.axis);
        const track = trackOf(bar, d.axis);
        const span = track - thumbSize(track, client, scroll);
        const max = scroll - client;
        if (span <= 0 || max <= 0) return;
        const box = bar.getBoundingClientRect();
        const pos = (d.axis === "y" ? event.clientY - box.top : event.clientX - box.left) - d.grab;
        const ratio = Math.max(0, Math.min(1, pos / span));
        if (d.axis === "y") vp.scrollTop = ratio * max;
        else vp.scrollLeft = rtl(vp) ? -(1 - ratio) * max : ratio * max;
        wake();
    };

    const endDrag = () => {
        if (!drag.current) return;
        drag.current = null;
        root.current?.removeAttribute("data-dragging");
        wake();
    };

    // A press on the track pages toward it, like a native bar.
    const page = (a: Axis) => (event: PointerEvent<HTMLDivElement>) => {
        const vp = viewport.current, thumb = event.currentTarget.firstElementChild;
        if (event.button !== 0 || event.target !== event.currentTarget || !vp || !thumb) return;
        const box = thumb.getBoundingClientRect();
        const before = a === "y" ? event.clientY < box.top : event.clientX < box.left;
        const by = (before ? -1 : 1) * PAGE * (a === "y" ? vp.clientHeight : vp.clientWidth);
        vp.scrollBy?.({ [a === "y" ? "top" : "left"]: by, behavior: reduceMotion ? "instant" : "smooth" });
        event.preventDefault();
        wake();
    };

    return (
        <div
            ref={setRoot}
            className={cx("beyScrollArea", className)}
            data-axis={axis}
            onPointerMove={(event) => {
                onPointerMove?.(event);
                if (event.pointerType !== "touch") wake();
            }}
            {...rest}
        >
            <div
                ref={setViewport}
                className="beyScrollArea__viewport"
                role={label ? "region" : undefined}
                aria-label={label}
                tabIndex={stop ? 0 : undefined}
                onScroll={(event) => {
                    onScroll?.(event);
                    sync();
                    wake();
                }}
            >
                <div ref={content} className="beyScrollArea__content">{children}</div>
            </div>
            {/* Drawn only: the viewport already scrolls natively for every input and assistive tech. */}
            {axesOf(axis).map((a) => (
                <div
                    key={a}
                    ref={a === "y" ? barY : barX}
                    className="beyScrollArea__bar"
                    data-axis={a}
                    aria-hidden="true"
                    // Pointer only on purpose: the keyboard scrolls the viewport itself.
                    // eslint-disable-next-line no-restricted-syntax
                    onPointerDown={page(a)}
                >
                    <div
                        className="beyScrollArea__thumb"
                        // eslint-disable-next-line no-restricted-syntax
                        onPointerDown={startDrag(a)}
                        onPointerMove={moveDrag}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        onLostPointerCapture={endDrag}
                    />
                </div>
            ))}
        </div>
    );
}
