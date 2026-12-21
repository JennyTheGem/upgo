import { useEffect, useRef, useState, type ChangeEvent, type ComponentProps, type CSSProperties, type KeyboardEvent, type Ref } from "react";

import { AlertGlyph, CheckGlyph } from "../../icon/statusGlyphs";
import { useOptimisticValue } from "../../state/optimistic";
import { useStatus, type Status } from "../../state/status";
import { useFieldControl } from "../field/fieldContext";
import Input from "../input/Input";
import { cx } from "../../utils";
import "./inlineEdit.css";

export type InlineEditProps = {
    /** Controlled text. Update it from `onSave`. */
    value?: string;
    defaultValue?: string;
    /** Called with the edited text. Return a promise to show loading, then success or error. A rejection keeps the editor open with the text in it. */
    onSave?: (value: string) => unknown;
    /** Closes at once on the new text while the save runs, with no spinner. A rejection puts the saved text back and reopens the editor with yours. Leave off when the save must check the text first. */
    optimistic?: boolean;
    /** Names the text and the editor. */
    label: string;
    /** Shown while the text is empty. */
    placeholder?: string;
    /** Leaving the editor saves. Off by default: leaving cancels, like Escape, so a half edit is never saved by accident. */
    saveOnBlur?: boolean;
    /** Starts in the editor. */
    defaultEditing?: boolean;
    /** Externally driven status. */
    status?: Status;
    /** Marks the text as failing validation. Inside a Field, its `error` does this. */
    invalid?: boolean;
    disabled?: boolean;
    /** The text shows and cannot be edited. */
    readOnly?: boolean;
    /** The resting text's accessible name, from the label and the text it shows. */
    editLabel?: (label: string, text: string) => string;
    /** Announced after a save resolves. */
    savedLabel?: string;
    /** Announced after a save rejects. */
    errorLabel?: string;
    className?: string;
    style?: CSSProperties;
    ref?: Ref<HTMLDivElement>;
    // The rest reaches the wrapper.
} & Omit<ComponentProps<"div">, "ref" | "className" | "style" | "defaultValue" | "onChange">;

const statusMark = (status: Status) =>
    status === "loading" ? <span className="beySpinner" />
    : status === "success" ? <CheckGlyph />
    : status === "error" ? <AlertGlyph />
    : null;

export default function InlineEdit({
    value,
    defaultValue = "",
    onSave,
    optimistic = false,
    label,
    placeholder = "Empty",
    saveOnBlur = false,
    defaultEditing = false,
    status: statusProp,
    invalid,
    disabled = false,
    readOnly = false,
    editLabel = (name, text) => `Edit ${name}, ${text}`,
    savedLabel = "Saved",
    errorLabel = "Not saved. Your text is still in the field.",
    className,
    style,
    ref,
    "aria-describedby": describedBy,
    ...rest
}: InlineEditProps) {
    const field = useFieldControl({ invalid, "aria-describedby": describedBy });
    const [own, setOwn] = useState(defaultValue);
    // An optimistic save in flight shows its text until it settles.
    const opt = useOptimisticValue(value ?? own, errorLabel);
    const text = opt.shown;
    const [editing, setEditing] = useState(defaultEditing && !disabled && !readOnly);
    const [draft, setDraft] = useState(text);
    const { status: observed, observe } = useStatus(statusProp, { success: savedLabel, error: errorLabel });
    const status = statusProp ?? (opt.failed ? "error" : observed);
    const busy = status === "loading";
    const button = useRef<HTMLButtonElement>(null);
    const input = useRef<HTMLInputElement>(null);
    // Read in handlers, so a blur fired while the editor unmounts does nothing.
    const open = useRef(editing);
    const moveFocus = useRef(false);

    useEffect(() => {
        if (!moveFocus.current) return;
        moveFocus.current = false;
        if (editing) {
            input.current?.focus();
            input.current?.select();
        }
        else button.current?.focus();
    }, [editing]);

    const start = () => {
        if (disabled || readOnly || busy) return;
        setDraft(text);
        open.current = moveFocus.current = true;
        setEditing(true);
    };

    // Focus follows only when it was in the editor: a save on blur leaves it where the user went.
    const close = () => {
        open.current = false;
        moveFocus.current = document.activeElement === input.current;
        setEditing(false);
    };

    // A failed save reopens the editor with the text, unless a newer draft is already open.
    const reopen = (next: string) => {
        if (open.current) return;
        const active = document.activeElement;
        setDraft(next);
        open.current = true;
        moveFocus.current = !active || active === document.body || active === button.current;
        setEditing(true);
    };

    const saveOptimistic = (next: string) => {
        close();
        opt.run(next, () => onSave?.(next), undefined, setOwn, () => reopen(next));
    };

    const save = () => {
        if (busy) return;
        if (draft === text) return close();
        const next = draft;
        if (optimistic) return saveOptimistic(next);
        const done = () => {
            setOwn(next);
            close();
        };
        const result = onSave?.(next);
        if (observe(result)) (result as Promise<unknown>).then(done, () => {});
        else done();
    };

    const cancel = () => {
        if (busy) return;
        setDraft(text);
        close();
    };

    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key !== "Enter" && e.key !== "Escape") return;
        // Both keys are the editor's: a form around it does not submit, a dialog does not close.
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Enter") save();
        else cancel();
    };

    const shown = text || placeholder;

    return (
        <div ref={ref} className={cx("beyInlineEdit", className)} style={style} {...rest}>
            {editing ? (
                <Input
                    ref={input}
                    label={label}
                    value={draft}
                    placeholder={placeholder}
                    status={status}
                    invalid={invalid}
                    disabled={disabled}
                    aria-describedby={describedBy}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                        if (!busy) setDraft(e.target.value);
                    }}
                    onKeyDown={onKeyDown}
                    onBlur={() => {
                        if (!open.current || busy) return;
                        if (saveOnBlur) save();
                        else cancel();
                    }}
                />
            ) : readOnly ? (
                <span className="beyInlineEdit__text beyInlineEdit__text--readonly">
                    <span className={cx("beyInlineEdit__value", !text && "beyInlineEdit__value--empty")}>{shown}</span>
                </span>
            ) : (
                <button
                    ref={button}
                    type="button"
                    id={field.id}
                    className={cx("beyInlineEdit__text", field.invalid && "beyInlineEdit--invalid", disabled && "deactive")}
                    aria-label={editLabel(label, shown)}
                    aria-describedby={field.describedBy}
                    aria-busy={busy || undefined}
                    aria-keyshortcuts="F2"
                    disabled={disabled}
                    data-bey-status={status !== "idle" ? status : undefined}
                    onClick={start}
                    onKeyDown={(e) => {
                        if (e.key !== "F2") return;
                        e.preventDefault();
                        start();
                    }}
                >
                    <span className={cx("beyInlineEdit__value", !text && "beyInlineEdit__value--empty")}>{shown}</span>
                    {status !== "idle" && <span className="beyInput__status" aria-hidden="true">{statusMark(status)}</span>}
                </button>
            )}
        </div>
    );
}
