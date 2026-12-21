import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";

import { AnimatePresence, motion } from "../../animate/motion";
import { POPOVER_SCALE, useSprings } from "../../animate/springs";
import { AlertGlyph, CheckGlyph, ChevronGlyph } from "../../icon/statusGlyphs";
import { announce } from "../../state/announce";
import { useStatus, type Status } from "../../state/status";
import { useFieldControl } from "../field/fieldContext";
import { nextRow, typeahead, typeBuffer } from "../../keys/listKeys";
import { placeSpace, usePortalTarget } from "../../overlay/portalTarget";
import { useVirtualRows } from "../../scroll/useVirtualRows";
import { originFor, popoverPosition } from "../../position/popoverPosition";
import { cx, firstInvalid, useFormReset } from "../../utils";
import "./select.css";

export type SelectOption = {
    label: string;
    value: string;
    disabled?: boolean;
    /** The label's language, like "de", so a screen reader reads it in its own voice. */
    lang?: string;
    /** The label's direction, so a right to left name lines up and keeps its punctuation in place. */
    dir?: "ltr" | "rtl" | "auto";
    /** Secondary text under the label, read as the option's description. */
    hint?: string;
    /** More content under the hint, like badges. Read with the description. */
    details?: ReactNode;
    /** Shown at the row's end, like a size or a count. Read with the description. */
    meta?: ReactNode;
};

export type SelectProps = {
    /** The picked option's value. Leave empty to show the placeholder. */
    value?: string;
    options: SelectOption[];
    /** Returning a promise puts the select in its loading state until it settles. */
    onValueChange: (value: string) => void | Promise<unknown>;
    /** Shown while no option is picked. */
    placeholder?: string;
    /** Submits the value with a form through a hidden input. */
    name?: string;
    disabled?: boolean;
    /** Marks the value as failing validation. Pair it with visible error text. */
    invalid?: boolean;
    /** Focusable and announced, but the list does not open. */
    readOnly?: boolean;
    /** Blocks form submit until an option is picked. A required Field sets it for you. */
    required?: boolean;
    /** Announced when a required select blocks submit. */
    missingLabel?: string;
    /** Names the select when no Field or label does. */
    label?: string;
    /** Externally driven status. An async onValueChange drives this on its own. */
    status?: Status;
    /** Announced when an async change settles. Set to "" to stay silent. */
    successLabel?: string;
    errorLabel?: string;
    /** The row shown when there are no options. */
    emptyLabel?: string;
    /** Fired as the list opens. */
    onOpen?: () => void;
    /** What the trigger shows for the picked option, by default its label. */
    renderValue?: (option: SelectOption) => ReactNode;
    /** Past this many options only the rows near the view are mounted, and the list is at least 20rem wide. */
    virtualAfter?: number;
    className?: string;
    ref?: Ref<HTMLButtonElement>;
} & Omit<ComponentProps<"button">, "children" | "onClick" | "type" | "role" | "ref" | "value" | "name">;

const GAP = 4;
const NO_KEYS: string[] = [];

// `cond && <Badge />` gives false or "", which draws nothing and must not count as content.
const filled = (node: ReactNode) => node != null && node !== false && node !== "";

// Controlled, like Switch: the shown value only changes when `value` does, so a
// change that failed to save never looks saved.
export default function Select({
    value,
    options,
    onValueChange,
    placeholder = "Select an option",
    name,
    disabled = false,
    invalid: invalidProp,
    readOnly = false,
    required: requiredProp,
    missingLabel = "Choose an option",
    label,
    status: statusProp,
    successLabel = "Updated",
    errorLabel = "Could not update, try again",
    emptyLabel = "No options",
    onOpen,
    renderValue,
    virtualAfter = 100,
    className,
    ref,
    onKeyDown,
    onPointerDown,
    ...rest
}: SelectProps) {
    const auto = useId();
    const field = useFieldControl({ id: rest.id, invalid: invalidProp, required: requiredProp, "aria-describedby": rest["aria-describedby"] });
    const triggerId = field.id ?? `${auto}trigger`;
    const listId = `${auto}list`;
    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel });
    const busy = status === "loading";
    const [open, setOpen] = useState(false);
    // Kept until the close animation ends, so the portal outlives `open`.
    const [mounted, setMounted] = useState(false);
    const springs = useSprings();
    const portalTarget = usePortalTarget();
    const panelRef = useRef<HTMLDivElement>(null);
    const els = useRef(new Map<string, HTMLDivElement>());
    // The focused option, and the one the open or a key moves focus to before it mounts.
    const [active, setActive] = useState<string | null>(null);
    const [goTo, setGoTo] = useState<string | null>(null);
    const [typed] = useState(typeBuffer);
    // A mouse opens the list on press, so the click its release sends is skipped.
    const pressed = useRef(false);

    const native = useRef<HTMLInputElement>(null);
    const [missing, setMissing] = useState(false);
    const invalid = field.invalid || (missing && !value);
    useFormReset(native, () => setMissing(false));

    const selectedIndex = options.findIndex((o) => o.value === value);
    const selected = options[selectedIndex];
    const trigger = () => document.getElementById(triggerId);

    const virtual = options.length > virtualAfter && mounted;
    const rows = useVirtualRows({ on: virtual, keys: virtual ? options.map((o) => o.value) : NO_KEYS, entries: () => els.current, list: panelRef });
    // Virtual: the rows near the view, plus the focused one and the one focus is heading to.
    let shown = options.map((_, i) => i);
    if (rows.offsets) {
        const keep = new Set<number>();
        for (let i = rows.start; i < rows.end; i++) keep.add(i);
        options.forEach((o, i) => (o.value === active || o.value === goTo) && keep.add(i));
        shown = [...keep].sort((a, b) => a - b);
    }

    const named = Boolean(label || field.labelId || rest["aria-label"] || rest["aria-labelledby"] || rest.id);
    useEffect(() => {
        if (import.meta.env.DEV && !named) console.warn("[Select] has no Field, `label` or aria-label, so it is announced without a name.");
    }, [named]);

    // Portaled out of the trigger, so it is placed in fixed coordinates and re-measured while open.
    useLayoutEffect(() => {
        if (!open) return;
        const place = () => {
            const t = trigger(), panel = panelRef.current;
            if (!t || !panel) return;
            const { box: r, viewport, dir } = placeSpace(panel, t.getBoundingClientRect());
            // Widen to the trigger before measuring, or the height is read at the wrong width.
            // Virtual rows sit out of flow and cannot widen it, so it takes a reading width.
            panel.style.minWidth = virtual ? `max(${r.width}px, min(20rem, ${viewport ? `${viewport.width}px` : "100vw"} - 2 * var(--padding-sm)))` : `${r.width}px`;
            // min-width holds it at least as wide as the trigger.
            const size = { width: Math.max(panel.offsetWidth, r.width), height: panel.offsetHeight };
            const p = popoverPosition(r, size, { align: "start", dir, offset: GAP, viewport });
            panel.style.left = `${p.x}px`;
            panel.style.top = `${p.y}px`;
            // Grows out of the trigger's middle on the near edge, and shrinks back into it.
            panel.style.transformOrigin = originFor(r, p, size);
        };
        place();
        window.addEventListener("resize", place);
        window.addEventListener("scroll", place, true);
        return () => {
            window.removeEventListener("resize", place);
            window.removeEventListener("scroll", place, true);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, options.length, rows.height]);

    // Virtual: the option focus heads to is shown first, then held in view while the rows near it measure.
    const virtualNow = rows.offsets !== null;
    const showGoTo = () => {
        const at = virtualNow && goTo !== null ? options.findIndex((o) => o.value === goTo) : -1;
        if (at >= 0) rows.reveal(at);
        return goTo !== null ? els.current.get(goTo) : undefined;
    };

    // The keyboard starts on the picked option, or on the one typed while closed.
    useLayoutEffect(() => {
        if (!open) return;
        const panel = panelRef.current;
        (showGoTo() ?? panel?.querySelector<HTMLElement>("[role=option]") ?? panel)?.focus({ preventScroll: virtualNow });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    useLayoutEffect(() => {
        if (open) showGoTo()?.focus({ preventScroll: virtualNow });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [goTo]);

    useEffect(() => {
        if (!open) return;
        const down = (e: PointerEvent) => {
            const target = e.target as Node;
            if (trigger()?.contains(target) || panelRef.current?.contains(target)) return;
            setOpen(false);
        };
        document.addEventListener("pointerdown", down);
        return () => document.removeEventListener("pointerdown", down);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    const blocked = disabled || readOnly || busy;

    const show = (at = -1) => {
        if (blocked || open) return;
        const start = at >= 0 ? at : selected && !selected.disabled ? selectedIndex : options.findIndex((o) => !o.disabled);
        setActive(null);
        setGoTo(options[start]?.value ?? null);
        onOpen?.();
        setMounted(true);
        setOpen(true);
    };

    // Focus returns to the trigger, so Tab carries on from there.
    const close = () => {
        setOpen(false);
        trigger()?.focus({ preventScroll: true });
    };

    const pick = (option: SelectOption) => {
        if (option.disabled) return;
        close();
        if (option.value !== value) observe(onValueChange(option.value));
    };

    const focusRow = (i: number) => {
        const option = options[i];
        if (!option) return;
        const el = els.current.get(option.value);
        if (el) el.focus();
        else setGoTo(option.value);
    };

    const find = (key: string, from: number) => typeahead(options, typed.add(key), from);
    // A space mid-word is part of the search, not a pick.
    const typing = (key: string) => key.length === 1 && (key !== " " || typed.active);

    const handleTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || open || e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            show();
        } else if (e.key.length === 1 && e.key !== " " && !blocked) {
            e.preventDefault();
            show(find(e.key, selectedIndex));
        }
    };

    const handlePanelKey = (e: KeyboardEvent<HTMLDivElement>) => {
        const at = options.findIndex((o) => o.value === active);
        if (e.key === "Escape" || e.key === "Tab") {
            // Escape is the select's alone: a dialog around it must not close too.
            e.stopPropagation();
            if (e.key === "Escape") e.preventDefault();
            close();
        } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
            e.preventDefault();
            e.stopPropagation();
            focusRow(nextRow(options, at, e.key));
        } else if (!e.altKey && !e.ctrlKey && !e.metaKey && typing(e.key)) {
            e.preventDefault();
            e.stopPropagation();
            focusRow(find(e.key, at));
        } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            if (options[at]) pick(options[at]);
        }
    };

    const end = busy
        ? <span className="beySpinner" />
        : status === "success" ? <CheckGlyph />
        : status === "error" ? <AlertGlyph />
        : <ChevronGlyph />;

    return (
        <>
            <button
                aria-label={label}
                {...rest}
                ref={ref}
                id={triggerId}
                type="button"
                role="combobox"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-controls={open ? listId : undefined}
                aria-describedby={field.describedBy}
                aria-busy={busy || undefined}
                aria-invalid={invalid || undefined}
                aria-readonly={readOnly || undefined}
                aria-required={field.required || undefined}
                disabled={disabled}
                data-bey-status={status !== "idle" ? status : undefined}
                className={cx(
                    "beySelect",
                    open && "beySelect--open",
                    busy && "beySelect--busy",
                    disabled && "deactive",
                    className,
                )}
                onPointerDown={(e) => {
                    onPointerDown?.(e);
                    pressed.current = !blocked && !e.defaultPrevented && e.pointerType === "mouse" && e.button === 0;
                    if (!pressed.current) return;
                    // Keeps the trigger from taking focus back from the list it just opened.
                    e.preventDefault();
                    if (open) close();
                    else show();
                }}
                onClick={(e) => {
                    // A keyboard click has no detail, so it is never the press's echo.
                    if (pressed.current && e.detail > 0) {
                        pressed.current = false;
                        return;
                    }
                    if (open) close();
                    else show();
                }}
                onKeyDown={handleTriggerKey}
            >
                <span
                    className={selected ? "beySelect__value" : "beySelect__value beySelect__value--placeholder"}
                    lang={selected && !renderValue ? selected.lang : undefined}
                    dir={selected && !renderValue ? selected.dir : undefined}
                >
                    {selected ? (renderValue ? renderValue(selected) : selected.label) : placeholder}
                </span>
                <span className="beySelect__end">{end}</span>
            </button>
            {(name || field.required) && (
                <input
                    ref={native}
                    // Submits and validates with the form. The trigger is the control, onInvalid hands it the error.
                    hidden
                    name={name}
                    form={rest.form}
                    value={value ?? ""}
                    onChange={() => {}}
                    required={field.required}
                    disabled={disabled}
                    onInvalid={(event) => {
                        event.preventDefault();
                        setMissing(true);
                        announce(missingLabel, "assertive");
                        if (firstInvalid(event.currentTarget)) trigger()?.focus();
                    }}
                />
            )}
            {mounted && createPortal(
                <AnimatePresence onExitComplete={() => setMounted(false)}>
                    {open && (
                        <motion.div
                            ref={panelRef}
                            id={listId}
                            role="listbox"
                            tabIndex={-1}
                            aria-labelledby={field.labelId ?? (label || rest["aria-label"] ? undefined : rest["aria-labelledby"])}
                            aria-label={field.labelId ? undefined : label ?? rest["aria-label"]}
                            aria-required={field.required || undefined}
                            className="beySelect__panel"
                            data-virtual={rows.offsets ? "" : undefined}
                            style={rows.offsets ? { "--bey-select-rows": `${rows.height}px` } as CSSProperties : undefined}
                            onKeyDown={handlePanelKey}
                            initial={{ opacity: 0, scale: POPOVER_SCALE }}
                            animate={{ opacity: 1, scale: 1 }}
                            // A closing panel takes no clicks while it fades.
                            exit={{ opacity: 0, scale: POPOVER_SCALE, pointerEvents: "none" }}
                            transition={springs.popover}
                        >
                            {options.length === 0 ? (
                                <div role="option" aria-selected={false} aria-disabled="true" tabIndex={-1} className="beySelect__option beySelect__option--empty">
                                    {emptyLabel}
                                </div>
                            ) : shown.map((i) => {
                                const option = options[i];
                                const on = option.value === value;
                                const details = filled(option.details);
                                const meta = filled(option.meta);
                                const rich = details || meta;
                                // With a description, the label alone names the row and the rest describes it.
                                const described = Boolean(option.hint) || rich;
                                const id = (part: string) => `${auto}${part}${i}`;
                                const describedBy = described ? cx(option.hint && id("h"), details && id("d"), meta && id("m")) : undefined;
                                return (
                                    <div
                                        key={option.value}
                                        ref={(el) => {
                                            if (!el) return;
                                            els.current.set(option.value, el);
                                            return () => {
                                                if (els.current.get(option.value) === el) els.current.delete(option.value);
                                            };
                                        }}
                                        role="option"
                                        style={rows.place(i)}
                                        aria-setsize={rows.offsets ? options.length : undefined}
                                        aria-posinset={rows.offsets ? i + 1 : undefined}
                                        aria-selected={on}
                                        aria-disabled={option.disabled || undefined}
                                        aria-labelledby={described ? id("l") : undefined}
                                        aria-describedby={describedBy}
                                        tabIndex={-1}
                                        className={cx("beySelect__option", on && "beySelect__option--selected", rich && "beySelect__option--rich", option.disabled && "deactive")}
                                        onFocus={() => {
                                            setActive(option.value);
                                            setGoTo(null);
                                        }}
                                        onClick={() => pick(option)}
                                    >
                                        <span className="beySelect__check">{on && <CheckGlyph />}</span>
                                        {described ? (
                                            <span className="beySelect__text">
                                                <span id={id("l")} className="beySelect__label" lang={option.lang} dir={option.dir}>{option.label}</span>
                                                {option.hint && <span id={id("h")} className="beySelect__hint">{option.hint}</span>}
                                                {details && <span id={id("d")} className="beySelect__details">{option.details}</span>}
                                            </span>
                                        ) : (
                                            <span className="beySelect__label" lang={option.lang} dir={option.dir}>{option.label}</span>
                                        )}
                                        {meta && <span id={id("m")} className="beySelect__meta">{option.meta}</span>}
                                    </div>
                                );
                            })}
                        </motion.div>
                    )}
                </AnimatePresence>,
                portalTarget ?? document.body,
            )}
        </>
    );
}
