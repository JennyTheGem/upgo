import { useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode, type Ref } from "react";

import { LayoutGroup, motion } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { rovingIndex } from "../../keys/listKeys";
import { announce } from "../../state/announce";
import { useFieldControl } from "../field/fieldContext";
import type { ButtonShape, ButtonSize, ButtonTone } from "./Button";
import { GroupContext, type GroupIndicator, type GroupSemantics } from "./groupContext";
import { cx, firstInvalid, mergeRef, useFormReset } from "../../utils";
import "./buttonGroup.css";

type BaseProps = {
    /** `radio` for a plain switcher, `tab` when the options control panels. */
    semantics?: GroupSemantics;
    indicator?: GroupIndicator;
    /** Joined segments rather than separate buttons. */
    attached?: boolean;
    orientation?: "horizontal" | "vertical";
    /** The group's accessible name. */
    label?: string;
    /** Defaults every child falls back to, so options do not repeat themselves. */
    tone?: ButtonTone;
    shape?: ButtonShape;
    size?: ButtonSize;
    /** Drops every child's border colour. */
    borderless?: boolean;
    className?: string;
    children?: ReactNode;
    ref?: Ref<HTMLDivElement>;
    // The rest reaches the <div>; role and orientation stay derived.
} & Omit<ComponentProps<"div">, "onChange" | "role" | "ref" | "defaultValue">;

// A discriminated union so `value` and `onValueChange` are typed by what the group is:
// one string for a switcher, an array for a multi-toggle.
export type ButtonGroupProps =
    | ({ type?: "actions"; value?: never; onValueChange?: never } & NoForm & BaseProps)
    | ({ type: "switcher"; value?: string; onValueChange?: (value: string) => void } & SwitcherForm & BaseProps)
    | ({ type: "multi"; value?: string[]; onValueChange?: (value: string[]) => void } & NoForm & BaseProps);

// A switcher is a form field: it submits, validates and resets like a radio group.
type SwitcherForm = {
    /** Uncontrolled: the option selected at first, and again after form.reset(). */
    defaultValue?: string;
    /** Submits the selected value with a form. */
    name?: string;
    /** Blocks form submit until an option is selected. A required Field sets it for you. */
    required?: boolean;
    /** The id of the form it submits with, when it sits outside it. */
    form?: string;
    invalid?: boolean;
    /** Announced when a required group blocks submit. */
    missingLabel?: string;
};
type NoForm = { [K in keyof SwitcherForm]?: never };

export default function ButtonGroup(props: ButtonGroupProps) {
    const {
        semantics = "radio",
        indicator = "pill",
        attached = false,
        orientation = "horizontal",
        label,
        className,
        children,
        ref,
        tone,
        shape,
        size,
        borderless,
        onKeyDown,
        type: _type,
        value: _value,
        onValueChange: _onValueChange,
        defaultValue,
        name,
        required: requiredProp,
        form,
        invalid: invalidProp,
        missingLabel = "Choose an option",
        "aria-describedby": describedByProp,
        id: idProp,
        ...rest
    } = props;

    const type = props.type ?? "actions";
    const switcher = type === "switcher";
    const controlled = props.value !== undefined;
    const [own, setOwn] = useState(defaultValue);
    // The union already tied `value` to `onValueChange` at the call site, which is
    // where it matters. Widening both here, once, keeps the memo below reading
    // plain values instead of `props`, so its dependencies stay honest.
    const selected = (controlled || !switcher ? props.value : own) as string | string[] | undefined;
    const onValueChange = props.onValueChange as ((value: string | string[]) => void) | undefined;

    const field = useFieldControl({ id: idProp, invalid: invalidProp, required: requiredProp, "aria-describedby": describedByProp });
    const [missing, setMissing] = useState(false);
    const native = useRef<HTMLInputElement>(null);
    const radio = switcher && semantics === "radio";

    const springs = useSprings();
    const pillId = useId();
    const listRef = useRef<HTMLDivElement | null>(null);

    // The group is one tab stop on its selected option. If that option is
    // disabled or missing, every option stays tabbable so the group is still
    // reachable. Read from the DOM, since only the options know they are disabled.
    const [selectedUsable, setSelectedUsable] = useState(true);
    useLayoutEffect(() => {
        if (type !== "switcher" || typeof selected !== "string" || selected === "") return;
        const usable = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-bey-value]") ?? [])].some(
            (el) => el.dataset.beyValue === selected && !el.matches(':disabled, [aria-disabled="true"]'),
        );
        setSelectedUsable(usable);
        // children: an option can be disabled without the selection changing.
    }, [type, selected, children]);

    const context = useMemo(() => {
        const current = Array.isArray(selected) ? selected : [];

        const isActive = (value: string) =>
            type === "multi" ? current.includes(value) : type === "switcher" && selected === value;

        const select = (value: string) => {
            if (type === "multi") {
                onValueChange?.(current.includes(value) ? current.filter((v) => v !== value) : [...current, value]);
            } else if (type === "switcher") {
                if (!controlled) setOwn(value);
                setMissing(false);
                onValueChange?.(value);
            }
        };

        const usesPill = indicator === "pill" && !springs.reduceMotion;

        return {
            type,
            semantics,
            indicator,
            usesPill,
            defaults: { tone, shape, size, borderless },
            hasSelection: type === "switcher" ? selected != null && selected !== "" && selectedUsable : true,
            isActive,
            select,
            renderPill: (active: boolean) =>
                active && usesPill ? (
                    // Scoped by useId, so two switchers on one page never
                    // fight over a single pill.
                    <motion.span
                        layoutId={`${pillId}-pill`}
                        className="beyBtnGroup__pill"
                        transition={springs.switcher}
                        aria-hidden="true"
                    />
                ) : null,
        };
    }, [type, semantics, indicator, selected, selectedUsable, controlled, onValueChange, springs, pillId, tone, shape, size, borderless]);

    // form.reset() fires no input event, so an uncontrolled group resets itself.
    const initial = useRef(defaultValue);
    useFormReset(native, () => {
        setMissing(false);
        if (!controlled) setOwn(initial.current);
    });

    // A radiogroup and a tablist are each one tab stop, so arrows move inside
    // them and selection follows focus. A radiogroup takes every arrow, a tablist
    // only its orientation's. `multi` and `actions` keep the normal tab order,
    // which is correct for their roles.
    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        onKeyDown?.(event);
        if (type !== "switcher" || event.defaultPrevented) return;
        // Not `button[...]`: an option can render as an anchor via href or asChild.
        const selector = '[data-bey-value]:not(:disabled):not([aria-disabled="true"])';
        const items = [...(listRef.current?.querySelectorAll<HTMLElement>(selector) ?? [])];
        const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
        const target = rovingIndex(event.key, items.indexOf(document.activeElement as HTMLElement), items.length, radio ? "both" : orientation, rtl);
        if (target < 0) return;

        event.preventDefault();
        const el = items[target];
        el.focus();
        if (el.dataset.beyValue !== undefined) context.select(el.dataset.beyValue);
    };

    const role = type === "switcher" ? (semantics === "tab" ? "tablist" : "radiogroup") : "group";

    const classes = cx(
        "beyBtnGroup",
        `beyBtnGroup--${orientation}`,
        attached && "beyBtnGroup--attached",
        attached && (shape === "pill" || shape === "circle") && "beyBtnGroup--round",
        className,
    );

    return (
        <GroupContext.Provider value={context}>
            <LayoutGroup id={pillId}>
                <div
                    aria-label={label}
                    aria-labelledby={switcher && !label ? field.labelId : undefined}
                    {...rest}
                    id={switcher ? field.id : idProp}
                    ref={mergeRef(listRef, ref)}
                    className={classes}
                    role={role}
                    aria-orientation={switcher ? orientation : undefined}
                    aria-describedby={switcher ? field.describedBy : describedByProp}
                    aria-required={(radio && field.required) || undefined}
                    aria-invalid={(radio && (field.invalid || (missing && !selected))) || undefined}
                    onKeyDown={handleKeyDown}
                >
                    {children}
                    {switcher && (name || field.required) && (
                        <input
                            ref={native}
                            // Submits and validates with the form. The options are the control, onInvalid hands them the error.
                            hidden
                            name={name}
                            form={form}
                            value={typeof selected === "string" ? selected : ""}
                            onChange={() => {}}
                            required={field.required}
                            onInvalid={(event) => {
                                event.preventDefault();
                                setMissing(true);
                                announce(missingLabel, "assertive");
                                if (!firstInvalid(event.currentTarget)) return;
                                const options = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-bey-value]:not(:disabled):not([aria-disabled="true"])') ?? [])];
                                (options.find((el) => el.tabIndex === 0) ?? options[0])?.focus();
                            }}
                        />
                    )}
                </div>
            </LayoutGroup>
        </GroupContext.Provider>
    );
}
