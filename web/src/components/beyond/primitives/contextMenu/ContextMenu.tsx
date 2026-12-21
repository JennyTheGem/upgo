import {
    cloneElement,
    isValidElement,
    useEffect,
    useId,
    useRef,
    useState,
    useSyncExternalStore,
    type CSSProperties,
    type KeyboardEvent,
    type MouseEvent,
    type PointerEvent,
    type ReactElement,
} from "react";
import { createPortal } from "react-dom";

import { AnimatePresence } from "../../animate/motion";
import { useLongPress } from "../../gesture/useLongPress";
import { usePortalTarget } from "../../overlay/portalTarget";
import { pointRect, type Box } from "../../position/popoverPosition";
import { haptic } from "../../utils";
import { MenuPanel, type MenuEntry } from "../dropdownMenu/DropdownMenu";
import "./contextMenu.css";

export type ContextMenuProps = {
    /** The rows, or a function of the element the menu opened on, so one region serves every row in a list (`target.closest("li")`). Held open by the prop, it gets the region. */
    items: MenuEntry[] | ((target: Element) => MenuEntry[]);
    /** The region: one element that takes pointer, key and context menu handlers. It, or a row in it, has to take focus for the keyboard to reach the menu. */
    children: ReactElement;
    /** Controlled open state. Held open by the prop, it hangs under the region and never takes focus. */
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    /** Leaves the browser's own menu in place. */
    disabled?: boolean;
    /** Names the menu. */
    label?: string;
    /** The row shown when there are no items. */
    emptyLabel?: string;
    /** Reach the menu panel. */
    className?: string;
    style?: CSSProperties;
};

type Handler<E> = ((event: E) => void) | undefined;

type RegionProps = {
    id?: string;
    onContextMenu?: Handler<MouseEvent<HTMLElement>>;
    onKeyDown?: Handler<KeyboardEvent<HTMLElement>>;
    onPointerDown?: Handler<PointerEvent<HTMLElement>>;
    onPointerMove?: Handler<PointerEvent<HTMLElement>>;
    onPointerUp?: Handler<PointerEvent<HTMLElement>>;
    onPointerCancel?: Handler<PointerEvent<HTMLElement>>;
    onPointerLeave?: Handler<PointerEvent<HTMLElement>>;
    onClickCapture?: Handler<MouseEvent<HTMLElement>>;
};

type Anchor = { getBoundingClientRect(): Box };
type Opened = { n: number; focus: "first" | "menu" | null; anchor: Anchor; offset: number; target: Element };
type Point = { x: number; y: number };

const noSubscribe = () => () => {};

const chain = <E,>(own: Handler<E>, ours: Handler<E>): Handler<E> =>
    ours ? (event) => { own?.(event); ours(event); } : own;

// A portal inside the region (a dialog, another menu) bubbles its events here through React. They are not the region's.
const inRegion = (event: { currentTarget: Element; target: EventTarget }) => event.currentTarget.contains(event.target as Node);

// Rides on the element it opened on, so the menu scrolls with it, and keeps its last place once that element is gone.
function follow(el: Element, point?: Point): Anchor {
    const start = el.getBoundingClientRect();
    const dx = point ? point.x - start.left : 0;
    const dy = point ? point.y - start.top : 0;
    let last: Box = start;
    return {
        getBoundingClientRect: () => {
            if (el.isConnected) {
                const r = el.getBoundingClientRect();
                last = point ? pointRect(r.left + dx, r.top + dy) : r;
            }
            return last;
        },
    };
}

export default function ContextMenu({
    items,
    children,
    open,
    onOpenChange,
    disabled = false,
    label = "Actions",
    emptyLabel = "No actions",
    className,
    style,
}: ContextMenuProps) {
    const [shown, setShown] = useState(false);
    const visible = open ?? shown;
    // Kept until the close animation ends, so the portal outlives `visible`.
    const [mounted, setMounted] = useState(false);
    if (visible && !mounted) setMounted(true);
    const [opened, setOpened] = useState<Opened | null>(null);
    const count = useRef(0);
    const uid = useId();
    const portalTarget = usePortalTarget();
    const returnTo = useRef<HTMLElement | null>(null);
    const pressAt = useRef<Point & { target: Element; touch: boolean }>(null);
    const props = (isValidElement(children) ? children.props : {}) as RegionProps;
    const regionId = props.id ?? `${uid}region`;
    const region = () => document.getElementById(regionId);

    const setOpen = (next: boolean) => {
        if (!next) setOpened((o) => o && { ...o, focus: null });
        setShown(next);
        onOpenChange?.(next);
    };

    // A new panel for every open, so a second one elsewhere moves it.
    const show = (from: Element, focus: "first" | "menu", point?: Point) => {
        const active = document.activeElement;
        const el = region();
        returnTo.current = (el?.contains(active) ? active : el) as HTMLElement | null;
        setOpened({ n: ++count.current, focus, anchor: follow(from, point), offset: point ? 0 : 4, target: from });
        setOpen(true);
    };

    const close = (refocus: boolean) => {
        setOpen(false);
        if (refocus) returnTo.current?.focus({ preventScroll: true });
    };

    const hold = useLongPress(disabled ? undefined : () => {
        const p = pressAt.current;
        if (!p) return;
        if (p.touch) haptic();
        show(p.target, "menu", p);
    });

    // Held open by the prop with no press, a function of items reads the region. The store renders again once it exists.
    const held = useSyncExternalStore(noSubscribe, () => (!opened && typeof items === "function" ? region() : null), () => null);

    useEffect(() => {
        if (!visible) return;
        const inMenu = (target: EventTarget | null) => !!(target as Element | null)?.closest?.(`[data-bey-menu="${uid}"]`);
        const down = (event: globalThis.PointerEvent) => {
            if (!inMenu(event.target)) setOpen(false);
        };
        // The browser's own menu never opens over this one, from a right click or the menu key.
        const context = (event: globalThis.MouseEvent) => {
            if (inMenu(event.target)) event.preventDefault();
        };
        document.addEventListener("pointerdown", down);
        document.addEventListener("contextmenu", context);
        return () => {
            document.removeEventListener("pointerdown", down);
            document.removeEventListener("contextmenu", context);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visible]);

    if (!isValidElement(children)) return children;

    // Built only while shown: a closed menu never calls the app with a target that may be gone.
    const target = opened?.target ?? held;
    const entries = typeof items !== "function" ? items : visible && target ? items(target) : [];

    // The handlers touch refs only when events fire; the rule cannot see into cloneElement.
    // eslint-disable-next-line react-hooks/refs
    const cloned = cloneElement(children as ReactElement<Record<string, unknown>>, {
        id: regionId,
        "data-bey-context": disabled ? undefined : "",
        "data-long-press": hold?.["data-long-press"],
        onPointerDown: (event: PointerEvent<HTMLElement>) => {
            props.onPointerDown?.(event);
            // Only the innermost region holds, and only for its own primary pointer.
            if (event.defaultPrevented || !event.isPrimary || (event.target as Element).closest("[data-bey-context]") !== event.currentTarget) return;
            pressAt.current = { target: event.target as Element, x: event.clientX, y: event.clientY, touch: event.pointerType === "touch" };
            hold?.onPointerDown(event);
        },
        onPointerMove: chain(props.onPointerMove, hold?.onPointerMove),
        onPointerUp: chain(props.onPointerUp, hold?.onPointerUp),
        onPointerCancel: chain(props.onPointerCancel, hold?.onPointerCancel),
        onPointerLeave: chain(props.onPointerLeave, hold?.onPointerLeave),
        onClickCapture: chain(props.onClickCapture, hold?.onClickCapture),
        onContextMenu: (event: MouseEvent<HTMLElement>) => {
            props.onContextMenu?.(event);
            // A touch hold fires this too; the hold opens the menu instead.
            hold?.onContextMenu(event);
            if (disabled || event.defaultPrevented || !inRegion(event)) return;
            event.preventDefault();
            show(event.target as Element, "menu", { x: event.clientX, y: event.clientY });
        },
        onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
            props.onKeyDown?.(event);
            if (disabled || event.defaultPrevented || !inRegion(event) || !(event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))) return;
            event.preventDefault();
            show(event.target as Element, "first");
        },
    });

    return (
        <>
            {cloned}
            {mounted && createPortal(
                <AnimatePresence onExitComplete={() => { if (!visible) setMounted(false); }}>
                    {visible && (
                        <MenuPanel
                            key={opened?.n ?? 0}
                            id={`${uid}menu${opened?.n ?? 0}`}
                            uid={uid}
                            entries={entries}
                            depth={0}
                            anchor={() => opened?.anchor ?? region()}
                            side="bottom"
                            align="start"
                            offset={opened?.offset ?? 4}
                            focus={opened?.focus ?? null}
                            focusKey={opened?.n ?? 0}
                            label={label}
                            emptyLabel={emptyLabel}
                            closeAll={close}
                            closeSelf={() => close(true)}
                            className={className}
                            style={style}
                        />
                    )}
                </AnimatePresence>,
                portalTarget ?? document.body,
            )}
        </>
    );
}
