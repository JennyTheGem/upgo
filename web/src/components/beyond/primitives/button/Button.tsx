import {
    Children,
    cloneElement,
    isValidElement,
    useCallback,
    useContext,
    useEffect,
    useId,
    useRef,
    type ComponentProps,
    type CSSProperties,
    type MouseEvent,
    type ReactElement,
    type ReactNode,
    type Ref,
} from "react";

import { renderIcon } from "../../icon/Icon";
import { AlertGlyph, CheckGlyph, ChevronGlyph, CopyGlyph, ExternalGlyph } from "../../icon/statusGlyphs";
import { useStatus, type Status } from "../../state/status";
import DropdownMenu, { type MenuEntry } from "../dropdownMenu/DropdownMenu";
import Tooltip, { type TooltipProps } from "../tooltip/Tooltip";
import { GroupContext } from "./groupContext";
import { formatCooldown, useCooldown } from "./useCooldown";
import { useHold } from "./useHold";
import { useTwoStep } from "./useTwoStep";
import { copyText, cx } from "../../utils";
import "./button.css";

export type ButtonShape = "rect" | "square" | "circle" | "pill" | "bar";
export type ButtonSize = "sm" | "md" | "lg";
export type ButtonWeight = "regular" | "medium" | "semibold" | "bold";
/** The edge a hold-to-confirm fill grows from. */
export type HoldFrom = "left" | "right" | "top" | "bottom";
// Open on purpose: a tone is nothing but a set of --bey-btn-* variables, so a
// consumer writes `.myTone { --bey-btn-bg: ... }` and passes tone="myTone".
// The literals stay for autocomplete.
export type ButtonTone = "primary" | "secondary" | "danger" | "ghost" | "field" | "nav" | "link" | (string & {});

const WEIGHTS: Record<ButtonWeight, number> = { regular: 400, medium: 500, semibold: 600, bold: 700 };

// Three independent axes rather than one variant string. Any look is a
// combination, so a new one never needs a new variant added to the union.
export type ButtonProps = {
    tone?: ButtonTone;
    shape?: ButtonShape;
    size?: ButtonSize;
    /** Label weight. Medium by default. */
    weight?: ButtonWeight;
    /** Keeps the 1px edge but makes it transparent, so heights still line up. */
    borderless?: boolean;
    /** Stretches to the width of its container. */
    fullWidth?: boolean;
    /** An icon name resolved through the registry, or any node. */
    icon?: ReactNode;
    iconEnd?: ReactNode;
    /** A key hint at the trailing edge, also set as aria-keyshortcuts. Hidden on touch, and not part of the name. */
    shortcut?: string;
    /** A count or dot. Announced with the label, so name the button accordingly. */
    badge?: ReactNode;
    /** Hide the label visually and keep it as the accessible name (collapsed rails). */
    collapsed?: boolean;
    /** The accessible name when there is no visible text. */
    label?: string;
    /** A button with no visible text shows its name as a tooltip. false turns that off, a string shows that text on any button. */
    tooltip?: boolean | string;
    tooltipSide?: TooltipProps["side"];
    /** Standalone toggle (aria-pressed), secondary tone by default. Inside a Group, selection comes from the Group instead. */
    pressed?: boolean;
    onPressedChange?: (pressed: boolean) => void;
    /** This button's identity inside a Button.Group. */
    value?: string;
    /** Renders an <a>, so middle-click, ctrl-click and copy-link work. */
    href?: string;
    /** Opens in a new tab with a trailing glyph. Defaults to true for an absolute href on another origin. */
    external?: boolean;
    /** Screen reader text added to an external link's name. */
    newTabLabel?: string;
    /** A skip link to this target ("#main"): hidden until keyboard focus, then moves focus there. */
    skipTo?: string;
    /** Take over the single child element (a router Link) instead of rendering a <button>. */
    asChild?: boolean;
    /** Copies this text on click, a function is read at click time. Secondary tone, "Copy" text and a copy glyph by default. */
    copy?: string | (() => string);
    /** Adds a joined chevron that opens these actions: a split button. */
    menu?: MenuEntry[];
    /** The chevron's accessible name. */
    menuLabel?: string;
    /** Externally driven status. An async onClick drives this on its own. */
    status?: Status;
    /** Announced when an async onClick settles. Set to "" to stay silent. */
    successLabel?: string;
    errorLabel?: string;
    /** Require a press and hold. `true` is 800ms. */
    holdToConfirm?: boolean | number;
    /** Which edge the hold fill grows from. Defaults to "left". */
    holdFrom?: HoldFrom;
    /** Read as the description of a hold-to-confirm button. */
    holdHint?: string;
    /** How far in px a held pointer may drift off the button before the hold cancels. */
    holdSlop?: number;
    /** Press twice: the first press arms it, the second within this window (`true` is 3000ms) goes through. Escape and blur disarm. */
    twoStep?: boolean | number;
    /** The text while armed. */
    confirmLabel?: ReactNode;
    /** Announced when it arms. */
    confirmHint?: string;
    /** Seconds the button stays unavailable after each press that did not fail. A submit the form's validation stops does not count. */
    cooldown?: number;
    /** Start in the cooldown, for a code that was sent just before this rendered. */
    cooldownOnMount?: boolean;
    /** The text while cooling down. Defaults to the label plus "in 30s". */
    cooldownLabel?: (seconds: number) => ReactNode;
    /** Announced when the cooldown ends. Defaults to "<label> is ready". */
    readyLabel?: string;
    /** With disabled: aria-disabled instead of the native attribute, so it keeps focus and a tooltip can say why. */
    focusableWhenDisabled?: boolean;
    /** Returning a promise puts the button in its pending state until it settles. */
    onClick?: (event: MouseEvent<HTMLElement>) => void | Promise<unknown>;
    ref?: Ref<HTMLElement>;
    // `value` on a native button is a form value, which this deliberately shadows.
} & Omit<ComponentProps<"button">, "value" | "onClick" | "ref">;

type BaseProps = Omit<ButtonProps, "copy" | "skipTo" | "menu" | "menuLabel" | "tooltip" | "tooltipSide"> & {
    /** The tone when neither the button nor its group names one. */
    fallbackTone?: ButtonTone;
};

/** What the button shows as text. With asChild that is the child's own children. */
const ownText = (asChild: boolean | undefined, children: ReactNode) =>
    asChild && isValidElement(children) ? (children.props as { children?: ReactNode }).children : children;
// Renders nothing, so it shows no text: {null}, {false}, "".
const isBlank = (text: ReactNode) => text === undefined || text === null || typeof text === "boolean" || text === "";

const KEY_NAMES: Record<string, string> = { ctrl: "Control", cmd: "Meta", "⌘": "Meta", opt: "Alt", option: "Alt", "⌥": "Alt", "⇧": "Shift", esc: "Escape" };

/** "Ctrl K" or "⌘K" to the aria-keyshortcuts form, "Control+K". */
export const keyShortcuts = (hint: string) =>
    hint.replace(/([⌘⌥⇧])/g, " $1 ").trim().split(/\s*\+\s*|\s+/).map((key) => KEY_NAMES[key.toLowerCase()] ?? key).join("+");

/** True for an http(s) href on another origin. mailto: and tel: never open a tab. */
function isExternalHref(href: string | undefined) {
    if (!href || !/^(https?:)?\/\//i.test(href)) return false;
    if (typeof window === "undefined") return true;
    try {
        return new URL(href, window.location.href).origin !== window.location.origin;
    } catch {
        // Not a parseable address yet ("https://" half typed): nothing to open.
        return false;
    }
}

function setRef(ref: unknown, node: HTMLElement | null) {
    if (typeof ref === "function") ref(node);
    else if (ref) (ref as { current: HTMLElement | null }).current = node;
}

// Scrolling alone leaves keyboard focus behind, so move it. A missing target keeps the plain jump.
function focusTarget(event: MouseEvent<HTMLElement>, to: string) {
    if (!to.startsWith("#")) return;
    const target = document.getElementById(decodeURIComponent(to.slice(1)));
    if (!target) return;
    event.preventDefault();
    if (!target.hasAttribute("tabindex") && target.tabIndex < 0) target.setAttribute("tabindex", "-1");
    target.focus();
}

/** A submit the form's own validation will stop, so nothing was sent. Reads validity without firing invalid events. */
function stoppedSubmit(element: HTMLElement) {
    const { form, type, formNoValidate } = element as HTMLButtonElement;
    if (!form || type !== "submit" || form.noValidate || formNoValidate) return false;
    return Array.from(form.elements).some((el) => (el as HTMLInputElement).willValidate && !(el as HTMLInputElement).validity.valid);
}

export default function Button({ copy, skipTo, menu, menuLabel = "More options", tooltip = true, tooltipSide, ...props }: ButtonProps) {
    const groupRef = useRef<HTMLSpanElement>(null);
    // A split whose main half does nothing draws two menu triggers: wrap the button in DropdownMenu instead.
    const deadSplit = !!menu && copy === undefined && !props.onClick && !props.href && !props.asChild && props.type !== "submit";
    useEffect(() => {
        if (import.meta.env.DEV && deadSplit) {
            console.warn("[Button] `menu` makes a split button, but the main half has no action. For a menu-only trigger, wrap the Button in DropdownMenu.");
        }
    }, [deadSplit]);
    let base: BaseProps = props;
    const theirs = props.onClick;

    if (copy !== undefined) {
        base = {
            ...base,
            fallbackTone: "secondary",
            icon: props.icon ?? <CopyGlyph />,
            children: props.children ?? (props.label === undefined ? "Copy" : undefined),
            successLabel: props.successLabel ?? "Copied",
            errorLabel: props.errorLabel ?? "Copy failed",
            onClick: (event) => {
                theirs?.(event);
                return event.defaultPrevented ? undefined : copyText(copy);
            },
        };
    }
    if (skipTo !== undefined) {
        base = {
            ...base,
            href: skipTo,
            children: props.children ?? "Skip to main content",
            className: cx("beyBtn--skip", props.className),
            onClick: (event) => {
                theirs?.(event);
                if (!event.defaultPrevented) focusTarget(event, skipTo);
            },
        };
    }

    const text = ownText(base.asChild, base.children);
    // What a screen reader hears: text of its own wins over label, as it does in ButtonBase.
    const name = typeof text === "string" ? text : base.label;
    const textHidden = isBlank(text) || base.collapsed;
    const tip = typeof tooltip === "string" ? tooltip : tooltip && textHidden ? name : undefined;

    // Always wrapped, so gaining or losing a tooltip never remounts the button.
    // One that repeats the name is drawn only, so it is never announced twice.
    const element = (
        <Tooltip content={tip ?? ""} disabled={!tip} kind={tip === name ? "label" : "description"} side={tooltipSide}>
            <ButtonBase {...base} />
        </Tooltip>
    );
    if (!menu) return element;

    return (
        <span ref={groupRef} className={cx("beyBtnSplit", base.shape === "pill" && "beyBtnSplit--pill", base.fullWidth && "beyBtnSplit--full")}>
            {element}
            <DropdownMenu items={menu} anchor={groupRef} align="end">
                <Button
                    className="beyBtnSplit__chevron"
                    tone={base.tone ?? base.fallbackTone}
                    size={base.size}
                    borderless={base.borderless}
                    shape="square"
                    icon={<ChevronGlyph />}
                    label={menuLabel}
                    disabled={base.disabled}
                    focusableWhenDisabled={base.focusableWhenDisabled}
                />
            </DropdownMenu>
        </span>
    );
}

function ButtonBase({
    tone,
    fallbackTone = "primary",
    shape,
    size,
    weight,
    borderless,
    fullWidth = false,
    icon,
    iconEnd,
    shortcut,
    badge,
    collapsed = false,
    label,
    pressed,
    onPressedChange,
    value,
    href,
    external,
    newTabLabel = "(opens in a new tab)",
    asChild = false,
    status: statusProp,
    successLabel = "Done",
    errorLabel = "Failed",
    holdToConfirm,
    holdFrom = "left",
    holdHint = "Press and hold to confirm",
    holdSlop,
    twoStep,
    confirmLabel = "Confirm",
    confirmHint = "Press again to confirm",
    cooldown,
    cooldownOnMount = false,
    cooldownLabel,
    readyLabel,
    focusableWhenDisabled = false,
    children,
    className,
    style,
    onClick,
    type = "button",
    disabled,
    ref,
    onBlur,
    onKeyDown,
    onKeyUp,
    onPointerDown,
    onPointerUp,
    onPointerMove,
    onPointerLeave,
    onPointerCancel,
    ...rest
}: BaseProps) {
    const group = useContext(GroupContext);
    // A group's defaults fill in only where this button said nothing, so an
    // option row sets tone and size once instead of on every child.
    // A toggle defaults to secondary: the primary fill already looks pressed.
    const resolvedTone = tone ?? group?.defaults.tone ?? (pressed !== undefined ? "secondary" : fallbackTone);
    // An icon with no text is square unless a shape is named.
    const resolvedShape = shape ?? group?.defaults.shape ?? (icon !== undefined && isBlank(ownText(asChild, children)) ? "square" : "rect");
    const resolvedSize = size ?? group?.defaults.size ?? "md";
    const resolvedBorderless = borderless ?? group?.defaults.borderless ?? false;
    const inGroup = group !== null && value !== undefined;
    const active = inGroup ? group.isActive(value) : undefined;

    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel });
    const busy = status === "loading";
    const hintId = useId();
    const text = ownText(asChild, children);
    const noText = isBlank(text);

    const spoken = typeof text === "string" ? text : label;
    const cool = useCooldown(cooldown, cooldownOnMount, readyLabel ?? (spoken ? `${spoken} is ready` : "Ready"));
    const hold = useHold(holdToConfirm, Boolean(disabled) || busy || cool.cooling, {
        onKeyDown,
        onKeyUp,
        onPointerDown,
        onPointerUp,
        onPointerMove,
        onPointerLeave,
        onPointerCancel,
    }, holdSlop);
    const confirm = useTwoStep(twoStep, confirmHint, { onKeyDown: hold.handlers.onKeyDown, onBlur });
    // asChild: Button's ref (which a tooltip anchors to) and the child's own, both on the child.
    const theirRef = asChild && isValidElement(children) ? (children.props as { ref?: unknown }).ref : undefined;
    const childRef = useCallback((node: HTMLElement | null) => {
        setRef(ref, node);
        setRef(theirRef, node);
    }, [ref, theirRef]);

    // A visible label is the accessible name on its own, and stays one when
    // collapsed, since .sr-only keeps it in the accessibility tree.
    const named =
        !noText ||
        label !== undefined ||
        rest["aria-label"] !== undefined ||
        rest["aria-labelledby"] !== undefined;
    useEffect(() => {
        if (import.meta.env.DEV && !named) {
            console.warn("[Button] has no visible text and no `label`, so it is announced as an unnamed button.");
        }
    }, [named]);

    const handleClick = (event: MouseEvent<HTMLElement>) => {
        // A hold-to-confirm button ignores an ordinary click; only the press it
        // dispatches itself counts.
        // A two-step button's first press only arms it.
        if (disabled || busy || cool.cooling || hold.blocks() || confirm.intercept()) {
            event.preventDefault();
            return;
        }

        const result = onClick?.(event);
        if (event.defaultPrevented) return;

        if (inGroup) group.select(value);
        else onPressedChange?.(!pressed);

        // A failed press can be retried at once, so only one that did not fail cools down.
        if (observe(result)) (result as Promise<unknown>).then(cool.start, () => {});
        else if (cool.total > 0 && !stoppedSubmit(event.currentTarget)) cool.start();
    };

    // The role and the selected-state attribute both follow from what the group
    // is, so a call site can never pair a switcher with the wrong one.
    const groupAria = inGroup
        ? group.type === "switcher"
            ? group.semantics === "tab"
                ? { role: "tab", "aria-selected": active }
                : { role: "radio", "aria-checked": active }
            : group.type === "multi"
                ? { "aria-pressed": active }
                : {}
        : pressed !== undefined
            ? { "aria-pressed": pressed }
            : {};

    // Radiogroup and tablist are one tab stop: arrows move within them. With no
    // selection yet every option stays tabbable so the group can be reached.
    const tabIndex =
        inGroup && group.type === "switcher"
            ? group.hasSelection
                ? active ? 0 : -1
                : 0
            : undefined;

    const isActive = active ?? pressed ?? false;
    const settled = status === "success" || status === "error";
    // With an icon the spinner and the outcome glyph take its slot, so the box
    // never changes size. Without one they centre over the content, which fades.
    const inSlot = (busy || settled) && icon !== undefined;
    const asOverlay = (busy || settled) && icon === undefined;

    const childHref = asChild && isValidElement(children) ? (children.props as { href?: string }).href : undefined;
    const isExternal = (href !== undefined || asChild) && (external ?? isExternalHref(href ?? childHref));

    const classes = cx(
        "beyBtn",
        `beyBtn--${resolvedTone}`,
        `beyBtn--${resolvedShape}`,
        `beyBtn--${resolvedSize}`,
        collapsed && "beyBtn--collapsed",
        resolvedBorderless && "beyBtn--borderless",
        fullWidth && "beyBtn--full",
        isActive && "beyBtn--active",
        inGroup && "beyBtn--inGroup",
        inGroup && group.usesPill && "beyBtn--pilled",
        busy && "beyBtn--pending",
        asOverlay && "beyBtn--pendingOverlay",
        hold.holding && "beyBtn--holding",
        hold.ms > 0 && (holdFrom === "top" || holdFrom === "bottom") && "beyBtn--holdVertical",
        confirm.armed && "beyBtn--armed",
        (disabled || cool.cooling) && "deactive",
        "outfit",
        className,
    );

    // Keyed by status, so each new glyph mounts and fades in over the last.
    const statusGlyph =
        status === "loading" ? <span className="beySpinner" />
        : status === "success" ? <CheckGlyph />
        : status === "error" ? <AlertGlyph />
        : null;
    const mark = statusGlyph && <span key={status} className="beyBtn__mark">{statusGlyph}</span>;

    // Every label the button can show shares one grid cell, so it is always as
    // wide as the widest and nothing beside it moves when one swaps for another.
    // The last cooldown entry only reserves the width of the longest count.
    const swap = (labels: ReactNode[], shown: number) => (
        <span className="beyBtn__swap">
            {labels.map((node, i) => (
                <span key={i} data-shown={i === shown || undefined} aria-hidden={i === shown ? undefined : true}>{node}</span>
            ))}
        </span>
    );
    const coolText = (labelNode: ReactNode, seconds: number) =>
        cooldownLabel ? cooldownLabel(seconds) : <>{labelNode} in {formatCooldown(seconds)}</>;
    // Armed and cooling never overlap: a cooldown blocks the press that would arm.
    const shownLabel = (labelNode: ReactNode) => {
        const labels = [labelNode];
        let shown = 0;
        if (confirm.ms > 0) {
            if (confirm.armed) shown = labels.length;
            labels.push(confirmLabel);
        }
        if (cool.total > 0) {
            if (cool.cooling) shown = labels.length;
            labels.push(coolText(labelNode, cool.left), coolText(labelNode, cool.total));
        }
        return labels.length > 1 ? swap(labels, shown) : labelNode;
    };

    const content = (labelNode: ReactNode) => (
        <>
            {inGroup && group.renderPill(isActive)}
            {(hold.ms > 0 || confirm.ms > 0) && <span className="beyBtn__hold" aria-hidden="true" />}
            {icon !== undefined && (
                <span className="beyBtn__icon">
                    <span className="beyBtn__glyph" data-hidden={inSlot || undefined}>{renderIcon(icon)}</span>
                    {inSlot && mark}
                </span>
            )}
            {!isBlank(labelNode) && (
                <span className={collapsed ? "sr-only" : "beyBtn__label"}>
                    {shownLabel(labelNode)}
                    {isExternal && (
                        <>
                            {/* No-break space: the glyph never wraps away from the last word. */}
                            {" "}
                            <span className="sr-only">{newTabLabel}</span>
                            {!collapsed && <span className="beyBtn__external" aria-hidden="true"><ExternalGlyph /></span>}
                        </>
                    )}
                </span>
            )}
            {iconEnd !== undefined && <span className="beyBtn__icon">{renderIcon(iconEnd)}</span>}
            {shortcut !== undefined && <kbd className="beyBtn__kbd" aria-hidden="true">{shortcut}</kbd>}
            {badge !== undefined && <span className="beyBtn__badge">{badge}</span>}
            {asOverlay && <span className="beyBtn__spinnerOverlay" aria-hidden="true">{mark}</span>}
            {hold.ms > 0 && <span id={hintId} hidden>{holdHint}</span>}
        </>
    );

    const vars: Record<string, string> = {};
    if (hold.ms > 0) {
        vars["--bey-btn-hold-duration"] = `${hold.ms}ms`;
        vars["--bey-btn-hold-origin"] = holdFrom;
    }
    if (confirm.ms > 0) vars["--bey-btn-arm-duration"] = `${confirm.ms}ms`;
    if (weight !== undefined) vars["--bey-btn-weight"] = String(WEIGHTS[weight]);

    const shared = {
        className: classes,
        style: Object.keys(vars).length > 0 ? { ...vars, ...style } as CSSProperties : style,
        onClick: handleClick,
        ...hold.handlers,
        ...confirm.handlers,
        tabIndex,
        "aria-busy": busy || undefined,
        "aria-keyshortcuts": shortcut ? keyShortcuts(shortcut) : undefined,
        // The paint hook every component in the library shares. The message
        // itself goes to the announce() live region, never inside the control.
        "data-bey-status": status !== "idle" ? status : undefined,
        "data-bey-value": value,
        ...(isExternal ? { target: "_blank", rel: "noopener noreferrer" } : {}),
        ...groupAria,
        ...rest,
        // After rest: a label tooltip passes the bare label, which would drop the new tab hint.
        "aria-label": noText && label !== undefined ? (isExternal ? `${label} ${newTabLabel}` : label) : rest["aria-label"],
        "aria-describedby": cx(rest["aria-describedby"], hold.ms > 0 && hintId) || undefined,
    };

    // asChild hands the element to the caller (a router Link), keeping every
    // style and behaviour. The child's own children become the label.
    if (asChild) {
        const child = Children.only(children);
        if (!isValidElement(child)) return null;
        const childProps = child.props as Record<string, unknown> & { className?: string; children?: ReactNode };
        // Button's handlers run first, then the child's own, unless Button blocked the
        // event (disabled, busy, or a hold not yet complete).
        const handlers: Record<string, unknown> = {};
        for (const [key, theirs] of Object.entries(childProps)) {
            if (/^on[A-Z]/.test(key) && typeof theirs === "function") {
                handlers[key] = (event: { defaultPrevented?: boolean }) => {
                    (shared[key as keyof typeof shared] as ((e: unknown) => void) | undefined)?.(event);
                    if (!event?.defaultPrevented) (theirs as (e: unknown) => void)(event);
                };
            }
        }
        const overrides: Record<string, unknown> = {
            ...shared,
            ...handlers,
            ref: childRef,
            // A child element has no `disabled` of its own here, so say it.
            "aria-disabled": disabled || cool.cooling || undefined,
            className: cx(classes, childProps.className),
        };
        return cloneElement(child as ReactElement<Record<string, unknown>>, overrides, content(childProps.children));
    }

    // A control that navigates has to be an anchor, or middle-click, ctrl-click
    // and copy-link all silently do nothing.
    if (href !== undefined) {
        // An anchor without an href leaves the tab order and loses its role, so a focusable one keeps both.
        const soft = disabled && focusableWhenDisabled;
        return (
            <a
                // `rest` is typed for a <button>; the DOM props that differ are
                // the ones a caller would not pass to an anchor anyway.
                {...(shared as ComponentProps<"a">)}
                ref={ref as Ref<HTMLAnchorElement>}
                href={disabled ? undefined : href}
                role={soft ? "link" : shared.role}
                tabIndex={soft ? (shared.tabIndex ?? 0) : shared.tabIndex}
                aria-disabled={disabled || cool.cooling || undefined}
            >
                {content(children)}
            </a>
        );
    }

    return (
        <button
            {...shared}
            ref={ref as Ref<HTMLButtonElement>}
            type={type}
            disabled={disabled && !focusableWhenDisabled}
            // A cooldown blocks input but keeps focus, so the countdown can be read.
            aria-disabled={(disabled && focusableWhenDisabled) || cool.cooling || undefined}
        >
            {content(children)}
        </button>
    );
}
