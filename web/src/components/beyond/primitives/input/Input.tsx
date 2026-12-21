import { useEffect, useId, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type ReactNode, type Ref } from "react";

import Icon from "../../icon/Icon";
import { AlertGlyph, CheckGlyph, CloseGlyph } from "../../icon/statusGlyphs";
import type { Status } from "../../state/status";
import Button from "../button/Button";
import { useFieldControl } from "../field/fieldContext";
import { charactersLeft, useLimitAnnounce } from "./limit";
import { useBeyondSettings } from "../../settings/settings";
import { cx, mergeRef, useFormReset } from "../../utils";
import "./input.css";

const keepFocus = (event: MouseEvent) => event.preventDefault();

const isTyping = (el: Element | null) =>
    el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));

export type InputProps = {
    /** Names the input when no Field or <label> does. */
    label?: string;
    /** Leading icon: an `iconify:` name or any node. Decoration, hidden from screen readers. */
    icon?: ReactNode;
    /** One key (matched against `event.key`, no modifiers) that focuses the input from anywhere. Shown as a hint while empty. Off when the provider sets `keyShortcuts={false}`. */
    shortcut?: string;
    /** Marks the value as failing validation. Inside a Field, its `error` does this. */
    invalid?: boolean;
    /** Externally driven status, such as an availability check while typing. */
    status?: Status;
    /** A control inside the box after the text, such as a reveal button. */
    end?: ReactNode;
    /** Text before the value inside the box, such as "https://" or a currency sign. Read after the name. */
    prefix?: ReactNode;
    /** Text after the value inside the box, such as a unit. Read after the name. */
    suffix?: ReactNode;
    /** A button that empties the field while it has text. Escape does the same. */
    clearable?: boolean;
    clearLabel?: string;
    /** Shows the length against `maxLength`, and announces what is left near the limit. */
    counter?: boolean;
    /** Read out as the text nears maxLength when `counter` is on. */
    remainingLabel?: (left: number) => string;
    /** Goes on the box around the input, so width and layout classes size the whole control. */
    className?: string;
    style?: CSSProperties;
    ref?: Ref<HTMLInputElement>;
    // The rest reaches the <input>.
} & Omit<ComponentProps<"input">, "ref" | "className" | "style" | "prefix">;

export default function Input({
    label,
    icon,
    shortcut,
    invalid: invalidProp,
    status = "idle",
    end,
    prefix,
    suffix,
    clearable = false,
    clearLabel = "Clear",
    counter = false,
    remainingLabel = charactersLeft,
    className,
    style,
    id: idProp,
    required: requiredProp,
    "aria-describedby": describedByProp,
    disabled = false,
    readOnly = false,
    type = "text",
    maxLength,
    ref,
    onChange,
    onKeyDown,
    ...rest
}: InputProps) {
    const ids = useId();
    const counted = counter && maxLength !== undefined && maxLength > 0;
    const field = useFieldControl({
        id: idProp,
        invalid: invalidProp,
        required: requiredProp,
        "aria-describedby": cx(describedByProp, prefix != null && `${ids}prefix`, suffix != null && `${ids}suffix`, counted && `${ids}count`) || undefined,
    });
    const busy = status === "loading";
    const own = useRef<HTMLInputElement>(null);
    const controlled = rest.value !== undefined;
    const initial = String(rest.defaultValue ?? "").length;
    const [typed, setTyped] = useState(initial);
    const length = controlled ? String(rest.value ?? "").length : typed;
    const filled = length > 0;
    useLimitAnnounce(length, counted ? maxLength : undefined, remainingLabel);

    // form.reset() fires no input event, so the counter and key hint follow the default here.
    useFormReset(own, () => {
        if (!controlled) setTyped(initial);
    });
    const { keyShortcuts } = useBeyondSettings();
    const key = disabled || !keyShortcuts ? undefined : shortcut;

    useEffect(() => {
        if (!key) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== key || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
            if (isTyping(document.activeElement)) return;
            own.current?.focus();
            // Hidden or inert: the key stays the page's.
            if (document.activeElement === own.current) event.preventDefault();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [key]);

    // An id alone counts: a <label htmlFor> elsewhere may name it.
    const named =
        field.labelId !== undefined ||
        field.id !== undefined ||
        label !== undefined ||
        rest["aria-label"] !== undefined ||
        rest["aria-labelledby"] !== undefined;
    useEffect(() => {
        if (import.meta.env.DEV && !named) console.warn("[Input] has no label, so it is announced as an unnamed text field.");
    }, [named]);

    // A press on the text around the value lands in the field, as one on its padding does.
    // The text is no control of its own, so the listener sits on the box.
    const box = useRef<HTMLSpanElement>(null);
    const addons = prefix != null || suffix != null || counted;
    useEffect(() => {
        const el = box.current;
        if (!el || !addons) return;
        const onDown = (event: Event) => {
            if (!(event.target as Element).closest(".beyInput__prefix, .beyInput__suffix, .beyInput__count")) return;
            event.preventDefault();
            own.current?.focus();
        };
        el.addEventListener("mousedown", onDown);
        return () => el.removeEventListener("mousedown", onDown);
    }, [addons]);

    const canClear = clearable && filled && !disabled && !readOnly;
    // The native setter and an input event, so onChange fires for controlled and uncontrolled alike.
    const clear = () => {
        const el = own.current;
        if (!el) return;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, "");
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.focus();
    };
    const handleKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
        onKeyDown?.(event);
        if (!canClear || event.defaultPrevented || event.key !== "Escape") return;
        // Handled, so a dialog around it stays open.
        event.preventDefault();
        clear();
    };

    // Spinner, then the outcome glyph, in a slot that overlays the input's end
    // padding, so the box never changes size.
    const statusMark =
        busy ? <span className="beySpinner" />
        : status === "success" ? <CheckGlyph />
        : status === "error" ? <AlertGlyph />
        : null;

    return (
        <span
            ref={box}
            className={cx(
                "beyInput",
                field.invalid && "beyInput--invalid",
                readOnly && "beyInput--readonly",
                disabled && "deactive",
                className,
            )}
            // The key overlays the text's end, so the text keeps room for it.
            style={key ? ({ "--bey-input-key-chars": key.length, ...style } as CSSProperties) : style}
            data-bey-status={status !== "idle" ? status : undefined}
        >
            {icon && <span className="beyInput__icon" aria-hidden="true">{typeof icon === "string" ? <Icon name={icon} color="currentColor" /> : icon}</span>}
            {prefix != null && <span id={`${ids}prefix`} className="beyInput__prefix">{prefix}</span>}
            <input
                aria-label={field.labelId ? undefined : label}
                aria-keyshortcuts={cx(key, clearable && "Escape") || undefined}
                {...rest}
                // Controlled keeps the caller's own, so React still warns on a value without onChange.
                onChange={controlled ? onChange : (event) => {
                    setTyped(event.target.value.length);
                    onChange?.(event);
                }}
                onKeyDown={handleKey}
                maxLength={maxLength}
                ref={mergeRef(own, ref)}
                type={type}
                id={field.id}
                required={field.required}
                aria-describedby={field.describedBy}
                aria-invalid={field.invalid || undefined}
                aria-busy={busy || undefined}
                disabled={disabled}
                readOnly={readOnly}
                className="beyInput__control"
            />
            {suffix != null && <span id={`${ids}suffix`} className="beyInput__suffix">{suffix}</span>}
            {counted && (
                <span id={`${ids}count`} className="beyInput__count" data-full={length >= maxLength || undefined}>
                    {length}/{maxLength}
                </span>
            )}
            {key && !filled && !statusMark && <kbd className="beyInput__key" aria-hidden="true">{key}</kbd>}
            {statusMark && <span className="beyInput__status" aria-hidden="true">{statusMark}</span>}
            {(end || clearable) && (
                <span className="beyInput__end">
                    {clearable && (
                        <Button
                            className="beyInput__clear"
                            tone="ghost"
                            size="sm"
                            shape="square"
                            label={clearLabel}
                            icon={<CloseGlyph />}
                            tooltip={false}
                            // Escape clears from the field, so the button is no extra Tab stop.
                            tabIndex={-1}
                            // Held in place while empty, so the text never rewraps when it shows.
                            data-hidden={canClear ? undefined : ""}
                            onMouseDown={keepFocus}
                            onClick={clear}
                        />
                    )}
                    {end}
                </span>
            )}
        </span>
    );
}
