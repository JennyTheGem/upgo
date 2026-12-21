import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type Ref } from "react";

import { AlertGlyph, CheckGlyph } from "../../icon/statusGlyphs";
import { useStatus, type Status } from "../../state/status";
import { useFieldControl } from "../field/fieldContext";
import { charactersLeft, useLimitAnnounce } from "../input/limit";
import { cx, mergeRef } from "../../utils";
import "../input/input.css";
import "./textarea.css";

const NATIVE_GROW = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");

// Growth without field-sizing: measure the text, and CSS clamps to the row limits.
function fit(el: HTMLTextAreaElement | null) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
}

export { nearLimit } from "../input/limit";

export type TextareaProps = {
    /** Names the textarea when no Field or <label> does. */
    label?: string;
    /** Marks the value as failing validation. Inside a Field, its `error` does this. */
    invalid?: boolean;
    /** Externally driven status. An async onValueCommit drives this on its own. */
    status?: Status;
    /** Grows with the text between minRows and maxRows. Off, it keeps minRows and can be resized by hand. */
    autoGrow?: boolean;
    minRows?: number;
    /** Scrolls past this many rows. Leave out to grow without limit. */
    maxRows?: number;
    /** Ctrl or Cmd + Enter. Returning a promise shows loading, then the outcome. */
    onValueCommit?: (value: string) => void | Promise<unknown>;
    /** Read out as the text nears maxLength, which also shows a counter. */
    remainingLabel?: (left: number) => string;
    /** Announced when an async commit settles. Set to "" to stay silent. */
    successLabel?: string;
    errorLabel?: string;
    /** Goes on the box around the textarea, so width and layout classes size the whole control. */
    className?: string;
    style?: CSSProperties;
    ref?: Ref<HTMLTextAreaElement>;
    // The rest reaches the <textarea>.
} & Omit<ComponentProps<"textarea">, "ref" | "className" | "style" | "rows">;

export default function Textarea({
    label,
    invalid: invalidProp,
    status: statusProp,
    autoGrow = true,
    minRows = 3,
    maxRows,
    onValueCommit,
    remainingLabel = charactersLeft,
    successLabel = "Updated",
    errorLabel = "Could not update, try again",
    className,
    style,
    id: idProp,
    required: requiredProp,
    "aria-describedby": describedByProp,
    disabled = false,
    readOnly = false,
    maxLength,
    ref,
    onChange,
    onKeyDown,
    ...rest
}: TextareaProps) {
    const counted = maxLength !== undefined && maxLength > 0;
    const counterId = `${useId()}count`;
    const field = useFieldControl({
        id: idProp,
        invalid: invalidProp,
        required: requiredProp,
        "aria-describedby": cx(describedByProp, counted && counterId) || undefined,
    });
    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel });
    const busy = status === "loading";
    const own = useRef<HTMLTextAreaElement>(null);
    const controlled = rest.value !== undefined;
    const [typed, setTyped] = useState(() => String(rest.defaultValue ?? "").length);
    const count = controlled ? String(rest.value).length : typed;

    const measured = autoGrow && !NATIVE_GROW;
    useLayoutEffect(() => {
        if (measured) fit(own.current);
    });
    // A new width rewraps the text, and a box first shown from hidden measured 0.
    // A frame later, so the new height is not reported back in the same pass.
    useEffect(() => {
        const el = own.current;
        if (!measured || !el) return;
        let frame = 0;
        const observer = new ResizeObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => fit(el));
        });
        observer.observe(el);
        return () => {
            observer.disconnect();
            cancelAnimationFrame(frame);
        };
    }, [measured]);

    useLimitAnnounce(count, counted ? maxLength : undefined, remainingLabel);

    const named =
        field.labelId !== undefined ||
        field.id !== undefined ||
        label !== undefined ||
        rest["aria-label"] !== undefined ||
        rest["aria-labelledby"] !== undefined;
    useEffect(() => {
        if (import.meta.env.DEV && !named) console.warn("[Textarea] has no label, so it is announced as an unnamed text field.");
    }, [named]);

    const statusMark =
        busy ? <span className="beySpinner" />
        : status === "success" ? <CheckGlyph />
        : status === "error" ? <AlertGlyph />
        : null;

    const rows = { "--bey-rows-min": minRows, "--bey-rows-max": maxRows } as CSSProperties;

    return (
        <span
            className={cx(
                "beyInput",
                "beyTextarea",
                autoGrow && "beyTextarea--grow",
                maxRows !== undefined && "beyTextarea--capped",
                (onValueCommit !== undefined || statusProp !== undefined) && "beyTextarea--status",
                field.invalid && "beyInput--invalid",
                readOnly && "beyInput--readonly",
                disabled && "deactive",
                className,
            )}
            style={{ ...rows, ...style }}
            data-bey-status={status !== "idle" ? status : undefined}
        >
            <textarea
                aria-label={field.labelId ? undefined : label}
                aria-keyshortcuts={onValueCommit ? "Control+Enter Meta+Enter" : undefined}
                {...rest}
                // Controlled keeps the caller's own, so React still warns on a value without onChange.
                onChange={controlled ? onChange : (event) => {
                    setTyped(event.target.value.length);
                    if (measured) fit(event.currentTarget);
                    onChange?.(event);
                }}
                onKeyDown={(event) => {
                    onKeyDown?.(event);
                    if (!onValueCommit || event.defaultPrevented || event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
                    event.preventDefault();
                    if (!busy && !disabled && !readOnly) observe(onValueCommit(event.currentTarget.value));
                }}
                ref={mergeRef(own, ref)}
                id={field.id}
                rows={minRows}
                maxLength={maxLength}
                required={field.required}
                aria-describedby={field.describedBy}
                aria-invalid={field.invalid || undefined}
                aria-busy={busy || undefined}
                disabled={disabled}
                readOnly={readOnly}
                className="beyInput__control"
            />
            {counted && (
                <span id={counterId} className="beyTextarea__count" data-full={count >= maxLength || undefined}>
                    {count}/{maxLength}
                </span>
            )}
            {statusMark && <span className="beyInput__status" aria-hidden="true">{statusMark}</span>}
        </span>
    );
}
