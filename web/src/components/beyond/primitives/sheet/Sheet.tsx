import {
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type ComponentProps,
    type FocusEvent,
    type PointerEvent,
    type ReactNode,
    type Ref,
    type RefObject,
} from "react";
import { createPortal } from "react-dom";

import { AnimatePresence, animate, motion, motionValue } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { PortalTargetContext } from "../../overlay/portalTarget";
import type { FocusTarget } from "../../overlay/useFocusTrap";
import { useModal } from "../../overlay/useModal";
import { cx, mergeRef } from "../../utils";
import { settleSheet, sheetRests } from "./sheetSnap";
import "./sheet.css";

export type SheetProps = {
    open: boolean;
    /** Escape, a press on the backdrop, or a drag down past the last rest. */
    onClose: () => void;
    /** Names the sheet, shown at its top. */
    title: ReactNode;
    description?: ReactNode;
    /** Pinned under the title, above the scrolling content, such as tabs. */
    header?: ReactNode;
    /** The edge it slides in from. A bottom sheet can be dragged, a side sheet is a drawer. */
    side?: "bottom" | "left" | "right";
    /** Bottom only: visible heights as viewport fractions, ascending, such as [0.5, 0.9]. */
    snapPoints?: readonly number[];
    /** The index into snapPoints it opens at. */
    initialSnap?: number;
    /** False keeps Escape, the backdrop and the drag from closing it. */
    dismissible?: boolean;
    /** Takes focus on open. Defaults to the first focusable element, else the sheet itself. */
    initialFocus?: RefObject<HTMLElement | null>;
    /** Takes focus back on close: an element, a ref or a function read then. Defaults to the element focused before it opened. */
    restoreFocus?: FocusTarget;
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "title" | "role" | "ref" | "children" | "onAnimationStart" | "onDrag" | "onDragStart" | "onDragEnd">;

// Movement before a press becomes a sheet drag, a scroll or a sideways swipe.
const DRAG_SLOP = 4;
// A finger that stops this long before lifting released with no flick.
const FLICK_WINDOW_MS = 80;

type Gesture = {
    id: number;
    x: number;
    y: number;
    from: number;
    scroller: HTMLElement | null;
    mode: "pending" | "sheet" | "pass";
    lastY: number;
    lastT: number;
    velocity: number;
};

/** The nearest scrolled box between the press and the panel, which owns the gesture until it is at its top. */
function scrollerOf(target: EventTarget, panel: HTMLElement): HTMLElement | null {
    for (let el = target as HTMLElement | null; el && el !== panel; el = el.parentElement) {
        if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
    }
    return null;
}

/** How much of the panel sits below the screen at its rest, so the content can pad its end into view. */
const setRest = (panel: HTMLElement, offset: number) => panel.style.setProperty("--bey-sheet-hidden", `${offset}px`);

const noSubscribe = () => () => {};

// A modal like Dialog: portaled to the body, the page inert and still, focus
// trapped and returned. A bottom sheet follows a drag by touch, pen or mouse,
// rests at each snap point and closes when pulled down past the last one.
function Sheet({
    open,
    onClose,
    title,
    description,
    header,
    side = "bottom",
    snapPoints,
    initialSnap = 0,
    dismissible = true,
    initialFocus,
    restoreFocus,
    children,
    className,
    style,
    ref,
    ...rest
}: SheetProps) {
    const springs = useSprings();
    const titleId = useId();
    const descId = useId();
    const layerRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement | null>(null);
    const [layer, setLayer] = useState<HTMLDivElement | null>(null);
    // Kept until the close animation ends, so the portal outlives `open`.
    const [mounted, setMounted] = useState(open);
    if (open && !mounted) setMounted(true);
    const client = useSyncExternalStore(noSubscribe, () => true, () => false);
    const [y] = useState(() => motionValue(0));
    const gesture = useRef<Gesture | null>(null);
    const justDragged = useRef(false);
    const pressedBackdrop = useRef(false);
    // Still on screen, sliding away, so a reopen turns it around where it is.
    const leaving = useRef(false);
    const bottom = side === "bottom";
    // Keyed by value, so an inline array does not replay the opening slide on every render.
    const snapKey = bottom ? snapPoints?.join() : undefined;
    const snaps = useMemo(() => (snapKey ? snapKey.split(",").map(Number) : undefined), [snapKey]);

    useModal(open && client, layerRef, panelRef, { onEscape: dismissible ? onClose : undefined, initialFocus, restoreFocus });

    const setLayerNode = useCallback((node: HTMLDivElement | null) => {
        layerRef.current = node;
        setLayer(node);
    }, []);
    const setPanel = useMemo(() => mergeRef(panelRef, ref), [ref]);

    // Slide up from below to the opening rest, or from where it is when it was still leaving.
    useLayoutEffect(() => {
        const panel = panelRef.current;
        if (!open) leaving.current = Boolean(panel);
        if (!open || !bottom || !panel) return;
        const turn = leaving.current && typeof y.get() === "number";
        leaving.current = false;
        const height = panel.offsetHeight;
        const rests = sheetRests(height, snaps);
        const target = rests[Math.max(0, rests.length - 1 - initialSnap)] ?? 0;
        setRest(panel, target);
        if (springs.reduceMotion) {
            y.jump(target);
            return;
        }
        if (!turn) y.jump(height);
        const slide = animate(y, target, springs.dialog);
        return () => slide.stop();
        // client: a sheet open while hydrating has no panel until it flips.
    }, [open, client, bottom, snaps, initialSnap, springs, y]);

    // Pointer events cannot stop a scroll, so a sheet drag cancels the touch.
    useEffect(() => {
        const panel = panelRef.current;
        if (!open || !bottom || !panel) return;
        const hold = (e: TouchEvent) => { if (gesture.current?.mode === "sheet" && e.cancelable) e.preventDefault(); };
        panel.addEventListener("touchmove", hold, { passive: false });
        return () => panel.removeEventListener("touchmove", hold);
    }, [open, client, bottom]);

    useEffect(() => () => y.stop(), [y]);

    const settle = (panel: HTMLElement, target: number, velocity = 0) => {
        setRest(panel, target);
        if (springs.reduceMotion) y.jump(target);
        // The finger's speed carries into the spring, so there is no seam at release.
        else animate(y, target, { ...springs.release, velocity });
    };

    // Keyboard focus below the screen opens the sheet fully, so focus is never hidden.
    const onFocus = (e: FocusEvent<HTMLDivElement>) => {
        rest.onFocus?.(e);
        const panel = e.currentTarget;
        const el = e.target as HTMLElement;
        const hidden = parseFloat(panel.style.getPropertyValue("--bey-sheet-hidden")) || 0;
        if (!hidden || el === panel || gesture.current || !el.matches(":focus-visible")) return;
        if (el.getBoundingClientRect().bottom - panel.getBoundingClientRect().top > panel.offsetHeight - hidden) settle(panel, 0);
    };

    const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
        rest.onPointerDown?.(e);
        justDragged.current = false;
        // Portaled children still bubble here. Text fields and sliders keep their own drag.
        if (!bottom || (!dismissible && !snaps) || !e.isPrimary || e.button !== 0 || !e.currentTarget.contains(e.target as Node)
            || (e.target as Element).closest("input, select, textarea, [contenteditable], [role=slider]")) return;
        gesture.current = {
            id: e.pointerId, x: e.clientX, y: e.clientY, from: 0, mode: "pending",
            scroller: scrollerOf(e.target, e.currentTarget), lastY: e.clientY, lastT: e.timeStamp, velocity: 0,
        };
    };

    const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
        rest.onPointerMove?.(e);
        const g = gesture.current;
        if (!g || e.pointerId !== g.id || g.mode === "pass") return;
        if (g.mode === "pending") {
            // A mouse released outside never sent its pointerup.
            if (e.pointerType === "mouse" && !e.buttons) { gesture.current = null; return; }
            const dx = e.clientX - g.x;
            const dy = e.clientY - g.y;
            if (Math.abs(dx) < DRAG_SLOP && Math.abs(dy) < DRAG_SLOP) return;
            // Down: the sheet, once the list under the finger is at its top.
            // Up: the sheet until it is fully open, then the list.
            const claims = Math.abs(dy) > Math.abs(dx) && (dy > 0 ? !g.scroller || g.scroller.scrollTop <= 0 : y.get() > 0);
            g.mode = claims ? "sheet" : "pass";
            if (!claims) return;
            y.stop();
            g.from = y.get();
            g.y = e.clientY;
            e.currentTarget.setPointerCapture?.(e.pointerId);
        }
        const dt = e.timeStamp - g.lastT;
        if (dt > 0) g.velocity = 0.7 * ((e.clientY - g.lastY) / dt) * 1000 + 0.3 * g.velocity;
        g.lastY = e.clientY;
        g.lastT = e.timeStamp;
        y.set(Math.max(0, g.from + e.clientY - g.y));
    };

    const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
        (e.type === "pointercancel" ? rest.onPointerCancel : rest.onPointerUp)?.(e);
        const g = gesture.current;
        if (!g || e.pointerId !== g.id) return;
        gesture.current = null;
        if (g.mode !== "sheet") return;
        justDragged.current = true;
        const velocity = e.timeStamp - g.lastT > FLICK_WINDOW_MS ? 0 : g.velocity;
        const rests = sheetRests(e.currentTarget.offsetHeight, snaps);
        let target = settleSheet(y.get(), velocity, rests);
        if (target === "close") {
            if (dismissible) return onClose();
            target = rests[rests.length - 1];
        }
        settle(e.currentTarget, target, velocity);
    };

    if (!mounted || !client) return null;

    const away = side === "left" ? { x: "-100%" } : side === "right" ? { x: "100%" } : { y: "100%" };
    const fullHeight = snaps?.length ? `${snaps[snaps.length - 1] * 100}dvh` : undefined;

    return createPortal(
        <div ref={setLayerNode} className={cx("beySheet", `beySheet--${side}`, !open && "beySheet--closing")}>
            <PortalTargetContext.Provider value={layer}>
                <AnimatePresence onExitComplete={() => { leaving.current = false; setMounted(false); }}>
                    {open && (
                        <motion.div
                            key="backdrop"
                            className="beySheet__backdrop"
                            aria-hidden="true"
                            onPointerDown={(e) => { pressedBackdrop.current = e.target === e.currentTarget; }}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={(e) => {
                                if (dismissible && pressedBackdrop.current && e.target === e.currentTarget) onClose();
                            }}
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={springs.popover}
                        />
                    )}
                    {open && (
                        <motion.div
                            key="panel"
                            {...rest}
                            ref={setPanel}
                            role="dialog"
                            aria-modal="true"
                            aria-labelledby={titleId}
                            aria-describedby={cx(description && descId, rest["aria-describedby"]) || undefined}
                            tabIndex={-1}
                            className={cx("ui-content-container", "beySheet__panel", "outfit", className)}
                            style={{ ...(bottom && { y }), ...(fullHeight && { height: fullHeight, maxHeight: "none" }), ...style }}
                            // A drag that ends over a row must not also press it.
                            onClickCapture={(e) => {
                                if (justDragged.current) { justDragged.current = false; e.stopPropagation(); }
                                else rest.onClickCapture?.(e);
                            }}
                            onFocus={onFocus}
                            onPointerDown={onPointerDown}
                            onPointerMove={onPointerMove}
                            onPointerUp={onPointerEnd}
                            onPointerCancel={onPointerEnd}
                            initial={springs.reduceMotion ? { opacity: 0 } : bottom ? false : away}
                            animate={springs.reduceMotion ? { opacity: 1 } : bottom ? undefined : { x: 0 }}
                            exit={springs.reduceMotion ? { opacity: 0, transition: springs.exit } : { ...away, transition: springs.exit }}
                            transition={springs.dialog}
                        >
                            {bottom && <div className="beySheet__handle" aria-hidden="true" />}
                            <div className="beySheet__head">
                                <h2 id={titleId} className="beySheet__title">{title}</h2>
                                {description && <p id={descId} className="beySheet__description">{description}</p>}
                            </div>
                            {header && <div className="beySheet__header">{header}</div>}
                            <div className="beySheet__content">{children}</div>
                        </motion.div>
                    )}
                </AnimatePresence>
            </PortalTargetContext.Provider>
        </div>,
        document.body,
    );
}

export default Sheet;
