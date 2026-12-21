import {
    cloneElement,
    Fragment,
    isValidElement,
    useEffect,
    useId,
    useLayoutEffect,
    useRef,
    useState,
    type CSSProperties,
    type KeyboardEvent,
    type MouseEvent,
    type PointerEvent,
    type ReactElement,
    type ReactNode,
    type RefObject,
} from "react";
import { createPortal } from "react-dom";

import { AnimatePresence, motion } from "../../animate/motion";
import { POPOVER_SCALE, useSprings } from "../../animate/springs";
import { renderIcon } from "../../icon/Icon";
import { CheckGlyph, ChevronGlyph } from "../../icon/statusGlyphs";
import { nextRow, typeahead, typeBuffer } from "../../keys/listKeys";
import { placeSpace, usePortalTarget } from "../../overlay/portalTarget";
import { originFor, popoverPosition, type Align, type Box, type PlaceSide } from "../../position/popoverPosition";
import { cx } from "../../utils";
import "./dropdownMenu.css";

// Time to cross from a row onto its submenu before the submenu closes.
const CLOSE_DELAY = 220;
// Travel before a release over a row selects it, so a plain click never does.
const DRAG_MIN = 4;

export type MenuItem = {
    type?: "item";
    id: string;
    label: string;
    /** An icon name resolved through the registry, or any node. */
    icon?: ReactNode;
    /** A key hint at the trailing edge. Hidden on touch, and not part of the name. */
    shortcut?: string;
    tone?: "danger";
    disabled?: boolean;
    /** Makes the row a menuitemcheckbox. */
    checked?: boolean;
    /** Stay open after selecting, for rows flipped several in a row. */
    keepOpen?: boolean;
    onSelect?: () => void;
    /** A submenu. */
    items?: MenuEntry[];
};
/** Names the rows after it, up to the next divider or label. */
export type MenuLabel = { type: "label"; id: string; label: string };
export type MenuDivider = { type: "divider"; id: string };
export type MenuEntry = MenuItem | MenuLabel | MenuDivider;

export type DropdownMenuProps = {
    items: MenuEntry[];
    /** The trigger: one element that takes an id and click and key handlers. */
    children: ReactElement;
    /** Controlled open state. Leave out to let the trigger drive it. */
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    /** Place the menu against this element instead of the trigger. */
    anchor?: RefObject<HTMLElement | null>;
    side?: PlaceSide;
    align?: Align;
    /** Gap to the anchor in px. */
    offset?: number;
    /** Names the menu. By default the trigger names it. */
    label?: string;
    /** The row shown when there are no items. */
    emptyLabel?: string;
    /** Reach the menu panel. */
    className?: string;
    style?: CSSProperties;
};

type Focus = "first" | "last" | "menu" | null;

type TriggerProps = {
    id?: string;
    onClick?: (event: MouseEvent<HTMLElement>) => void;
    onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
    onPointerDown?: (event: PointerEvent<HTMLElement>) => void;
    onMouseDown?: (event: MouseEvent<HTMLElement>) => void;
};

const isItem = (entry: MenuEntry): entry is MenuItem => entry.type === undefined || entry.type === "item";
// A trigger that is off or working never opens on a press or an arrow key. Its click is its own to block.
const inert = (el: Element) => el.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');

/** The chevron the trigger of a menu can show. Points down, rotate it for a submenu. */
export const MenuChevron = ChevronGlyph;

/** Press on a trigger, drag onto a row of menu `uid` and release: selects it. Released anywhere else, nothing happens. */
export function dragToSelect(event: PointerEvent<HTMLElement>, uid: string) {
    const { clientX, clientY, pointerId, currentTarget } = event;
    // A pen captures the pointer, which would pin the release to the trigger.
    if (currentTarget.hasPointerCapture?.(pointerId)) currentTarget.releasePointerCapture(pointerId);
    const end = (up: globalThis.PointerEvent) => {
        document.removeEventListener("pointerup", end);
        document.removeEventListener("pointercancel", end);
        if (up.type !== "pointerup" || Math.hypot(up.clientX - clientX, up.clientY - clientY) < DRAG_MIN) return;
        (up.target as Element | null)?.closest?.<HTMLElement>(`[data-bey-menu="${uid}"] [data-bey-row]`)?.click();
    };
    document.addEventListener("pointerup", end);
    document.addEventListener("pointercancel", end);
}

export default function DropdownMenu({
    items,
    children,
    open,
    onOpenChange,
    anchor,
    side = "bottom",
    align = "start",
    offset = 4,
    label,
    emptyLabel = "No actions",
    className,
    style,
}: DropdownMenuProps) {
    const [shown, setShown] = useState(false);
    const visible = open ?? shown;
    // Kept until the close animation ends, so the portal outlives `visible`.
    const [mounted, setMounted] = useState(false);
    if (visible && !mounted) setMounted(true);
    // Only an open the user asked for moves focus, so a menu held open by `open` never steals it.
    // Counted, so a reopen during the close animation, which keeps the same panel, still moves focus.
    const [focusAt, setFocusAt] = useState<{ at: Focus; n: number }>({ at: null, n: 0 });
    const uid = useId();
    const portalTarget = usePortalTarget();
    // What the last mouse or pen press on the trigger did, so the click after it is not counted twice.
    const press = useRef<"open" | "close" | null>(null);
    const props = (isValidElement(children) ? children.props : {}) as TriggerProps;
    const triggerId = props.id ?? `${uid}trigger`;
    const menuId = `${uid}menu`;
    const trigger = () => document.getElementById(triggerId);

    const setOpen = (next: boolean, focus: Focus = null) => {
        setFocusAt((f) => ({ at: next ? focus : null, n: f.n + 1 }));
        setShown(next);
        onOpenChange?.(next);
    };

    const closeAll = (refocus: boolean) => {
        setOpen(false);
        if (refocus) trigger()?.focus({ preventScroll: true });
    };

    useEffect(() => {
        if (!visible) return;
        const down = (event: globalThis.PointerEvent) => {
            const target = event.target as Element | null;
            if (trigger()?.contains(target) || target?.closest?.(`[data-bey-menu="${uid}"]`)) return;
            setOpen(false);
        };
        document.addEventListener("pointerdown", down);
        return () => document.removeEventListener("pointerdown", down);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visible]);

    if (!isValidElement(children)) return children;

    // The handlers touch `press` only when events fire; the rule cannot see into cloneElement.
    // eslint-disable-next-line react-hooks/refs
    const cloned = cloneElement(children as ReactElement<Record<string, unknown>>, {
        id: triggerId,
        "aria-haspopup": "menu",
        "aria-expanded": visible,
        "aria-controls": visible ? menuId : undefined,
        // Mouse and pen act on press. Touch waits for the tap, so a scroll never opens it.
        onPointerDown: (event: PointerEvent<HTMLElement>) => {
            props.onPointerDown?.(event);
            press.current = null;
            if (event.pointerType === "touch" || event.button !== 0 || event.defaultPrevented || inert(event.currentTarget)) return;
            press.current = visible ? "close" : "open";
            if (visible) return closeAll(false);
            setOpen(true, "menu");
            dragToSelect(event, uid);
        },
        onMouseDown: (event: MouseEvent<HTMLElement>) => {
            props.onMouseDown?.(event);
            // Focus stays in the menu that just opened.
            if (press.current === "open") event.preventDefault();
        },
        onClick: (event: MouseEvent<HTMLElement>) => {
            props.onClick?.(event);
            // A keyboard click has no detail, so Enter and Space always toggle.
            if (event.defaultPrevented || (press.current && event.detail > 0)) return;
            if (visible) closeAll(false);
            else setOpen(true, "first");
        },
        onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
            props.onKeyDown?.(event);
            if (event.defaultPrevented || (event.key !== "ArrowDown" && event.key !== "ArrowUp") || inert(event.currentTarget)) return;
            event.preventDefault();
            setOpen(true, event.key === "ArrowDown" ? "first" : "last");
        },
    });

    return (
        <>
            {cloned}
            {mounted && createPortal(
                <AnimatePresence onExitComplete={() => setMounted(false)}>
                    {visible && (
                        <MenuPanel
                            key="root"
                            id={menuId}
                            uid={uid}
                            entries={items}
                            depth={0}
                            anchor={() => anchor?.current ?? trigger()}
                            side={side}
                            align={align}
                            offset={offset}
                            focus={focusAt.at}
                            focusKey={focusAt.n}
                            labelledBy={label ? undefined : triggerId}
                            label={label}
                            emptyLabel={emptyLabel}
                            closeAll={closeAll}
                            closeSelf={() => closeAll(true)}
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

export type MenuPanelProps = {
    id: string;
    uid: string;
    entries: MenuEntry[];
    depth: number;
    /** An element, or anything with a rect, such as a point. */
    anchor: () => { getBoundingClientRect(): Box } | null;
    side: PlaceSide;
    align: Align;
    offset: number;
    focus: Focus;
    focusKey: number;
    labelledBy?: string;
    label?: string;
    emptyLabel: string;
    closeAll: (refocus: boolean) => void;
    closeSelf: () => void;
    className?: string;
    style?: CSSProperties;
    onPointerEnter?: () => void;
    onPointerLeave?: () => void;
    /** Appear at rest, for a menu that replaces another one. */
    instant?: boolean;
};

// The exit reads AnimatePresence's `custom`: true when another menu takes this one's place, so it goes at once.
const PANEL_MOTION = {
    out: { opacity: 0, scale: POPOVER_SCALE },
    in: { opacity: 1, scale: 1 },
    // A closing menu takes no clicks while it fades.
    exit: (replaced?: boolean) =>
        replaced ? { opacity: 0, pointerEvents: "none" as const, transition: { duration: 0 } } : { opacity: 0, scale: POPOVER_SCALE, pointerEvents: "none" as const },
};

/** The menu itself, shared with ContextMenu and Menubar. */
export function MenuPanel({
    id,
    uid,
    entries,
    depth,
    anchor,
    side,
    align,
    offset,
    focus,
    focusKey,
    labelledBy,
    label,
    emptyLabel,
    closeAll,
    closeSelf,
    className,
    style,
    onPointerEnter,
    onPointerLeave,
    instant = false,
}: MenuPanelProps) {
    const springs = useSprings();
    const portalTarget = usePortalTarget();
    const ref = useRef<HTMLDivElement>(null);
    const [sub, setSub] = useState<{ index: number; focus: Focus; n: number } | null>(null);
    const opens = useRef(0);
    const timer = useRef<number | undefined>(undefined);
    const [typed] = useState(typeBuffer);
    const rows = entries.filter(isItem);
    // One slot for every row when any has an icon or a check, so the labels line up.
    const slot = rows.some((row) => row.icon !== undefined || row.checked !== undefined);

    const rowEls = () => Array.from(ref.current?.querySelectorAll<HTMLElement>("[data-bey-row]") ?? []);
    const focusRow = (index: number) => rowEls()[index]?.focus();

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const place = () => {
            const at = anchor();
            if (!at) return;
            const { box, viewport, dir } = placeSpace(el, at.getBoundingClientRect());
            const size = () => ({ width: el.offsetWidth, height: el.offsetHeight });
            const scroll = el.scrollTop;
            // Measured uncapped, capped to the room on the side it lands on, then placed at that height.
            el.style.maxHeight = "";
            const first = popoverPosition(box, size(), { side, align, dir, offset, viewport });
            el.style.maxHeight = `${first.maxHeight}px`;
            const p = popoverPosition(box, size(), { side: first.side, align: first.align, dir, offset, viewport, flip: false });
            el.style.left = `${p.x}px`;
            el.style.top = `${p.y}px`;
            el.style.transformOrigin = originFor(box, p, size());
            el.dataset.side = p.side;
            el.scrollTop = scroll;
        };
        place();
        const onScroll = (event: Event) => {
            if (!(event.target instanceof Node && el.contains(event.target))) place();
        };
        window.addEventListener("resize", place);
        window.addEventListener("scroll", onScroll, true);
        return () => {
            window.removeEventListener("resize", place);
            window.removeEventListener("scroll", onScroll, true);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [side, align, offset, entries.length]);

    // On each open asked for: the first or last enabled row, or the panel when there is none.
    useLayoutEffect(() => {
        if (!focus) return;
        if (focus === "menu") {
            ref.current?.focus();
            return;
        }
        const index = nextRow(rows, -1, focus === "first" ? "Home" : "End");
        if (index >= 0) focusRow(index);
        else ref.current?.focus();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focusKey]);

    useEffect(() => () => window.clearTimeout(timer.current), []);

    const openSub = (index: number, subFocus: Focus) => {
        window.clearTimeout(timer.current);
        // Already open from a hover: step in rather than reopen.
        const open = sub?.index === index ? document.getElementById(`${id}-${index}-menu`) : null;
        if (open) {
            if (subFocus) open.querySelector<HTMLElement>('[data-bey-row]:not([aria-disabled="true"])')?.focus();
            return;
        }
        setSub({ index, focus: subFocus, n: ++opens.current });
    };

    // Closing with focus inside the submenu hands it back to the row that opened it.
    const closeSub = () => {
        window.clearTimeout(timer.current);
        const row = ref.current?.querySelector<HTMLElement>('[data-bey-row][aria-expanded="true"]');
        const inside = document.activeElement?.closest<HTMLElement>(`[data-bey-menu="${uid}"]`);
        setSub(null);
        if (row && inside && Number(inside.dataset.depth) > depth) row.focus();
    };

    const scheduleClose = () => {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(closeSub, CLOSE_DELAY);
    };

    const activate = (index: number, keyboard: boolean) => {
        const item = rows[index];
        if (!item || item.disabled) return;
        if (item.items) return openSub(index, keyboard ? "first" : null);
        // Closed first, so an action that moves focus (a dialog) keeps it.
        if (!item.keepOpen) closeAll(true);
        item.onSelect?.();
    };

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        // A submenu's keys reach here through its portal; it has handled them.
        if (!event.currentTarget.contains(event.target as Node)) return;
        const key = event.key;
        const at = rowEls().indexOf(document.activeElement as HTMLElement);
        // A submenu opens on the inline end, so RTL swaps the arrows.
        const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
        const [into, out] = rtl ? ["ArrowLeft", "ArrowRight"] : ["ArrowRight", "ArrowLeft"];
        // Focus goes back to the trigger, and the Tab carries on from there.
        if (key === "Tab") return closeAll(true);
        if (key === "ArrowDown" || key === "ArrowUp" || key === "Home" || key === "End") focusRow(nextRow(rows, at, key));
        else if (key === "Escape" || (key === out && depth > 0)) closeSelf();
        else if (key === into && rows[at]?.items && !rows[at].disabled) openSub(at, "first");
        else if (key === "Enter" || key === " ") activate(at, true);
        else if (key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
            const found = typeahead(rows, typed.add(key), at);
            if (found >= 0) focusRow(found);
        } else return;
        event.preventDefault();
        event.stopPropagation();
    };

    const unpress = (event: PointerEvent<HTMLElement>) => {
        delete event.currentTarget.dataset.pressed;
    };

    let rowIndex = 0;
    const renderRow = (item: MenuItem) => {
        const index = rowIndex++;
        const rowId = `${id}-${index}`;
        const hasSub = item.items !== undefined;
        const expanded = hasSub && sub?.index === index;
        return (
            <Fragment key={item.id}>
                <div
                    id={rowId}
                    data-bey-row=""
                    role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                    aria-checked={item.checked}
                    aria-disabled={item.disabled || undefined}
                    aria-haspopup={hasSub ? "menu" : undefined}
                    aria-expanded={hasSub ? expanded : undefined}
                    aria-controls={expanded ? `${rowId}-menu` : undefined}
                    tabIndex={-1}
                    className={cx(
                        "beyMenu__item",
                        item.tone === "danger" && "beyMenu__item--danger",
                        item.disabled && "deactive",
                    )}
                    onClick={() => activate(index, false)}
                    // Drawn on press, for touch, which has no hover.
                    onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
                        if (!item.disabled) event.currentTarget.dataset.pressed = "";
                    }}
                    onPointerUp={unpress}
                    onPointerCancel={unpress}
                    // The pointer and the keyboard share one highlight: hovering focuses the row.
                    onPointerEnter={(event: PointerEvent<HTMLDivElement>) => {
                        if (event.pointerType !== "mouse" || item.disabled) return;
                        event.currentTarget.focus({ preventScroll: true });
                        if (hasSub) openSub(index, null);
                    }}
                    onPointerLeave={(event: PointerEvent<HTMLDivElement>) => {
                        unpress(event);
                        if (event.pointerType === "mouse" && expanded) scheduleClose();
                    }}
                >
                    {slot && (
                        <span className="beyMenu__icon">
                            {item.checked ? <CheckGlyph /> : item.checked === undefined && item.icon !== undefined ? renderIcon(item.icon) : null}
                        </span>
                    )}
                    <span className="beyMenu__label">{item.label}</span>
                    {item.shortcut !== undefined && <kbd className="beyMenu__kbd" aria-hidden="true">{item.shortcut}</kbd>}
                    {hasSub && <span className="beyMenu__chevron"><MenuChevron /></span>}
                </div>
                {hasSub && createPortal(
                    <AnimatePresence>
                        {expanded && (
                            <MenuPanel
                                key="sub"
                                id={`${rowId}-menu`}
                                uid={uid}
                                entries={item.items!}
                                depth={depth + 1}
                                anchor={() => document.getElementById(rowId)}
                                side="inline-end"
                                align="start"
                                offset={0}
                                focus={sub?.focus ?? null}
                                focusKey={sub?.n ?? 0}
                                labelledBy={rowId}
                                emptyLabel={emptyLabel}
                                closeAll={closeAll}
                                closeSelf={closeSub}
                                onPointerEnter={() => window.clearTimeout(timer.current)}
                                onPointerLeave={scheduleClose}
                            />
                        )}
                    </AnimatePresence>,
                    portalTarget ?? document.body,
                )}
            </Fragment>
        );
    };

    // Labels open a group that runs to the next label or divider.
    const blocks: ReactNode[] = [];
    let group: { label: MenuLabel; rows: ReactNode[] } | null = null;
    const flush = () => {
        if (!group) return;
        const headingId = `${id}-${group.label.id}`;
        blocks.push(
            <div key={group.label.id} role="group" aria-labelledby={headingId}>
                <div id={headingId} className="beyMenu__heading">{group.label.label}</div>
                {group.rows}
            </div>,
        );
        group = null;
    };
    for (const entry of entries) {
        if (entry.type === "label") {
            flush();
            group = { label: entry, rows: [] };
        } else if (entry.type === "divider") {
            flush();
            blocks.push(<div key={entry.id} role="separator" className="beyMenu__divider" />);
        } else {
            const node = renderRow(entry);
            if (group) group.rows.push(node);
            else blocks.push(node);
        }
    }
    flush();

    return (
        <motion.div
            ref={ref}
            id={id}
            role="menu"
            tabIndex={-1}
            aria-labelledby={labelledBy}
            aria-label={labelledBy ? undefined : label}
            data-bey-menu={uid}
            data-depth={depth}
            className={cx("beyMenu", "outfit", className)}
            style={{ ...style, zIndex: depth ? `calc(var(--z-overlay) + ${depth})` : undefined }}
            onKeyDown={onKeyDown}
            onPointerEnter={(event) => { if (event.pointerType === "mouse") onPointerEnter?.(); }}
            onPointerLeave={(event) => { if (event.pointerType === "mouse") onPointerLeave?.(); }}
            variants={PANEL_MOTION}
            initial={instant ? false : "out"}
            animate="in"
            exit="exit"
            transition={springs.popover}
        >
            {rows.length === 0 && (
                <div role="menuitem" aria-disabled="true" tabIndex={-1} className="beyMenu__item beyMenu__item--empty">
                    {emptyLabel}
                </div>
            )}
            {blocks}
        </motion.div>
    );
}
