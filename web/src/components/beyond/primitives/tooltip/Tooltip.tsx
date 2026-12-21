import {
    Children,
    cloneElement,
    isValidElement,
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useRef,
    useState,
    type CSSProperties,
    type FocusEvent,
    type MouseEvent,
    type PointerEvent,
    type ReactElement,
    type ReactNode,
    type Ref,
} from "react";
import { createPortal } from "react-dom";

import { originFor, popoverPosition, type Align, type Side } from "../../position/popoverPosition";
import { placeSpace, usePortalTarget } from "../../overlay/portalTarget";
import { cx, mergeRef } from "../../utils";
import "./tooltip.css";

// Once a tooltip has shown, the next one opens at once for this long.
const WARM_MS = 600;
// Time to move the pointer from the trigger onto the tooltip without it closing.
const GRACE_MS = 100;
// A touch held this long shows it, unless it moves further than SLOP_PX first.
const LONG_PRESS_MS = 500;
const SLOP_PX = 10;
// How long a long-press tooltip stays after the finger lifts.
const DWELL_MS = 1500;

// One tooltip on screen at a time, shared across every instance.
let warmUntil = 0;
let hideCurrent: (() => void) | null = null;

export type TooltipProps = {
    /** Plain text or inline content. Nothing focusable: the bubble is never reachable by keyboard. */
    content: ReactNode;
    /** One element that takes a ref and pointer and focus handlers. */
    children: ReactElement;
    side?: Side;
    align?: Align;
    /** Gap to the trigger in px. */
    offset?: number;
    /** Hover delay in ms before the first tooltip opens. */
    delay?: number;
    /** "description" wires aria-describedby. "label" repeats the trigger's name, so it is
        drawn only, and names a focusable or roled trigger that has no name of its own. */
    kind?: "description" | "label";
    /** Forces it shown or hidden. */
    open?: boolean;
    disabled?: boolean;
    /** Reach the bubble. */
    className?: string;
    style?: CSSProperties;
};

type TriggerProps = {
    ref?: Ref<HTMLElement>;
    "aria-describedby"?: string;
    "aria-hidden"?: boolean | "true" | "false";
    role?: string;
    tabIndex?: number;
    "aria-label"?: string;
    "aria-labelledby"?: string;
    "data-bey-tooltip"?: string;
    onPointerEnter?: (event: PointerEvent<HTMLElement>) => void;
    onPointerLeave?: (event: PointerEvent<HTMLElement>) => void;
    onPointerDown?: (event: PointerEvent<HTMLElement>) => void;
    onPointerMove?: (event: PointerEvent<HTMLElement>) => void;
    onPointerUp?: (event: PointerEvent<HTMLElement>) => void;
    onPointerCancel?: (event: PointerEvent<HTMLElement>) => void;
    onClickCapture?: (event: MouseEvent<HTMLElement>) => void;
    onContextMenu?: (event: MouseEvent<HTMLElement>) => void;
    onFocus?: (event: FocusEvent<HTMLElement>) => void;
    onBlur?: (event: FocusEvent<HTMLElement>) => void;
    children?: ReactNode;
};

const warm = () => hideCurrent !== null || performance.now() < warmUntil;

// Text anywhere inside already names the trigger, and with a badge or a hint it says more than the label would.
const hasText = (node: ReactNode): boolean =>
    Children.toArray(node).some((c) => {
        if (typeof c === "string" || typeof c === "number") return true;
        if (!isValidElement(c)) return false;
        const p = c.props as TriggerProps;
        return p["aria-hidden"] !== true && p["aria-hidden"] !== "true" && hasText(p.children);
    });

// aria-label only names an interactive or roled element, so a plain span or div gets nothing.
const FOCUSABLE = new Set(["a", "button", "input", "select", "textarea", "summary"]);
const namable = (el: ReactElement, props: TriggerProps) =>
    typeof el.type !== "string" || FOCUSABLE.has(el.type) || props.role !== undefined || props.tabIndex !== undefined;

// Keyboard focus only: a tap or click also focuses, and must not open a hint.
const focusVisible = (el: Element) => {
    try {
        return el.matches(":focus-visible");
    } catch {
        return true;
    }
};

export default function Tooltip({
    content,
    children,
    side = "top",
    align = "center",
    offset = 8,
    delay = 500,
    kind = "description",
    open,
    disabled = false,
    className,
    style,
}: TooltipProps) {
    const [shown, setShown] = useState(false);
    const portalTarget = usePortalTarget();
    const visible = !disabled && (open ?? shown);
    // Kept through the exit animation.
    const [mounted, setMounted] = useState(false);
    if (visible && !mounted) setMounted(true);
    const closing = mounted && !visible;
    const descId = useId();
    const anchor = useRef<HTMLElement | null>(null);
    const tip = useRef<HTMLDivElement>(null);
    const timer = useRef<number | undefined>(undefined);
    // What currently wants it open, and a dismissal that holds until the pointer or focus leaves.
    const want = useRef({ hover: false, focus: false, tip: false, touch: false, quiet: false });
    // The touch on the trigger: where it started, and whether holding it has shown the tooltip.
    const press = useRef<{ timer?: number; x: number; y: number; active: boolean; held: boolean }>({ x: 0, y: 0, active: false, held: false });

    const hide = useCallback(() => {
        window.clearTimeout(timer.current);
        setShown(false);
    }, []);

    const sync = (now = false) => {
        const w = want.current;
        window.clearTimeout(timer.current);
        if (w.quiet || !(w.hover || w.focus || w.tip || w.touch)) {
            if (now) setShown(false);
            else timer.current = window.setTimeout(() => setShown(false), GRACE_MS);
        } else if (warm()) {
            setShown(true);
        } else {
            timer.current = window.setTimeout(() => setShown(true), delay);
        }
    };

    useEffect(() => () => {
        window.clearTimeout(timer.current);
        window.clearTimeout(press.current.timer);
    }, []);

    // Unmounts once the fade out ends, or at once when there is none.
    useLayoutEffect(() => {
        const el = tip.current;
        if (!closing) return;
        // Where the browser lists them, only a fade that really started counts: closed at opacity 0, or hidden, none ever ends.
        const running = el?.getAnimations?.().some((a) => (a as CSSTransition).transitionProperty === "opacity");
        const fades = el && (running ?? getComputedStyle(el).transitionDuration.split(",").some((d) => parseFloat(d) > 0));
        if (!el || !fades) {
            setMounted(false);
            return;
        }
        const done = (event: TransitionEvent) => {
            if (event.target === el && event.propertyName === "opacity") setMounted(false);
        };
        el.addEventListener("transitionend", done);
        return () => el.removeEventListener("transitionend", done);
    }, [closing]);

    // Taking the screen closes whichever tooltip had it, and closing leaves the next one warm.
    useEffect(() => {
        if (!visible || open !== undefined) return;
        if (hideCurrent !== hide) hideCurrent?.();
        hideCurrent = hide;
        return () => {
            if (hideCurrent === hide) hideCurrent = null;
            warmUntil = performance.now() + WARM_MS;
        };
    }, [visible, open, hide]);

    useLayoutEffect(() => {
        if (!visible) return;
        const place = () => {
            const el = tip.current, at = anchor.current;
            if (!el || !at) return;
            const { box, viewport, dir } = placeSpace(el, at.getBoundingClientRect());
            const size = { width: el.offsetWidth, height: el.offsetHeight };
            const p = popoverPosition(box, size, { side, align, dir, offset, viewport });
            el.style.left = `${p.x}px`;
            el.style.top = `${p.y}px`;
            el.style.transformOrigin = originFor(box, p, size);
            el.dataset.side = p.side;
        };
        place();
        // Marked handled, so a dialog around it stays open for the next Escape. One held open by `open` lets it pass.
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== "Escape" || open !== undefined) return;
            event.preventDefault();
            want.current.quiet = true;
            hide();
        };
        // A long-press tooltip goes with the next touch anywhere else.
        const onDown = (event: globalThis.PointerEvent) => {
            if (!want.current.touch || anchor.current?.contains(event.target as Node)) return;
            want.current.touch = false;
            hide();
        };
        window.addEventListener("resize", place);
        window.addEventListener("scroll", place, true);
        document.addEventListener("keydown", onKey);
        document.addEventListener("pointerdown", onDown);
        return () => {
            window.removeEventListener("resize", place);
            window.removeEventListener("scroll", place, true);
            document.removeEventListener("keydown", onKey);
            document.removeEventListener("pointerdown", onDown);
        };
    }, [visible, open, side, align, offset, hide, content]);

    const props = (isValidElement(children) ? children.props : {}) as TriggerProps;
    const childRef = props.ref;
    const setAnchor = useCallback((node: HTMLElement | null) => mergeRef(anchor, childRef)(node), [childRef]);

    if (!isValidElement(children)) return children;
    if (disabled) return children;

    const set = (patch: Partial<typeof want.current>, now = false) => {
        Object.assign(want.current, patch);
        sync(now);
    };

    const endPress = () => {
        window.clearTimeout(press.current.timer);
        press.current.active = false;
    };

    const describe = kind === "description";

    // The handlers only touch refs when events fire, never during render; cloneElement
    // is the only way to reach the child, so the rule cannot tell.
    // eslint-disable-next-line react-hooks/refs
    const trigger = cloneElement(children as ReactElement<TriggerProps>, {
        ref: setAnchor,
        "data-bey-tooltip": "",
        ...(describe
            ? { "aria-describedby": cx(props["aria-describedby"], descId) }
            : namable(children, props) && !props["aria-label"] && !props["aria-labelledby"] && !hasText(props.children) && typeof content === "string"
                ? { "aria-label": content }
                : {}),
        onPointerEnter: (event) => {
            props.onPointerEnter?.(event);
            if (event.pointerType !== "touch") set({ hover: true });
        },
        onPointerLeave: (event) => {
            props.onPointerLeave?.(event);
            if (event.pointerType !== "touch") set({ hover: false, quiet: false });
        },
        // A press is the user acting, not asking: stay out of the way until they leave.
        // Pressing a disabled control does nothing, so its explanation stays.
        onPointerDown: (event) => {
            props.onPointerDown?.(event);
            const p = press.current;
            endPress();
            p.held = false;
            if (event.currentTarget.getAttribute("aria-disabled") !== "true") set({ quiet: true, touch: false }, true);
            if (event.pointerType !== "touch") return;
            Object.assign(p, { x: event.clientX, y: event.clientY, active: true });
            p.timer = window.setTimeout(() => {
                p.held = true;
                Object.assign(want.current, { touch: true, quiet: false });
                window.clearTimeout(timer.current);
                setShown(true);
            }, LONG_PRESS_MS);
        },
        onPointerMove: (event) => {
            props.onPointerMove?.(event);
            const p = press.current;
            if (p.active && !p.held && Math.hypot(event.clientX - p.x, event.clientY - p.y) > SLOP_PX) endPress();
        },
        onPointerUp: (event) => {
            props.onPointerUp?.(event);
            if (!press.current.active) return;
            endPress();
            if (press.current.held) timer.current = window.setTimeout(() => set({ touch: false }, true), DWELL_MS);
        },
        // The browser took the touch for a scroll.
        onPointerCancel: (event) => {
            props.onPointerCancel?.(event);
            if (!press.current.active) return;
            endPress();
            if (press.current.held) set({ touch: false }, true);
        },
        // A long press asked about the control, so the click its release sends is dropped.
        // One sent while the finger is still down (a hold to confirm) goes through.
        onClickCapture: (event) => {
            props.onClickCapture?.(event);
            if (!press.current.held || press.current.active) return;
            press.current.held = false;
            event.preventDefault();
            event.stopPropagation();
        },
        onContextMenu: (event) => {
            props.onContextMenu?.(event);
            if (press.current.active) event.preventDefault();
        },
        onFocus: (event) => {
            props.onFocus?.(event);
            if (focusVisible(event.currentTarget)) set({ focus: true });
        },
        onBlur: (event) => {
            props.onBlur?.(event);
            set({ focus: false, quiet: false }, true);
        },
    });

    return (
        <>
            {trigger}
            {describe && <span id={descId} hidden>{content}</span>}
            {mounted && createPortal(
                // The trigger carries the text for assistive tech, so the bubble only draws it.
                <div
                    ref={tip}
                    className={cx("beyTooltip", "outfit", className)}
                    style={style}
                    data-side={side}
                    data-state={visible ? "open" : "closed"}
                    aria-hidden="true"
                    onPointerEnter={() => set({ tip: true })}
                    onPointerLeave={() => set({ tip: false })}
                >
                    {content}
                </div>,
                portalTarget ?? document.body,
            )}
        </>
    );
}
