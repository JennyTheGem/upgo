import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { useStatus, type Status } from "../../state/status";
import Button from "../button/Button";
import Dialog, { type DialogProps } from "./Dialog";
import Field from "../field/Field";
import Input, { type InputProps } from "../input/Input";

export type PromptOptions = {
    /** The question. Names the dialog, and the input too when there is no `label`. */
    title: string;
    description?: ReactNode;
    /** A visible label over the input. Without one the title names it. */
    label?: string;
    defaultValue?: string;
    placeholder?: string;
    submitLabel?: string;
    cancelLabel?: string;
    /** An empty or blank value shows `requiredError` instead of submitting. */
    required?: boolean;
    requiredError?: string;
    /** Return an error message to block the submit. Checked on submit, then on every change until it passes. */
    validate?: (value: string) => string | undefined;
    /** Reaches the <input>, for `type`, `maxLength`, `autoComplete` and the like. */
    inputProps?: Omit<InputProps, "value" | "defaultValue" | "onChange" | "label" | "placeholder" | "required" | "ref">;
    /** A promise keeps the dialog open and loading until it settles. A rejection keeps it open, showing the error. */
    onSubmit?: (value: string) => void | Promise<unknown>;
};

export type DialogPromptProps = Omit<PromptOptions, "onSubmit"> & {
    open: boolean;
    /** Gets the value once it passes validation. Close the dialog from here. A promise keeps it open and loading until it settles. */
    onSubmit: (value: string) => void | Promise<unknown>;
    /** Cancel, Escape or the backdrop. Ignored while a submit is in flight. */
    onCancel: () => void;
    /** An error from outside, such as a name the server refused. Shown while set; clear it when the next submit starts. */
    error?: string;
    /** Externally driven status of the submit button. An async onSubmit drives this on its own. Passing it leaves dismissal to you. */
    status?: Status;
    /** Announced when an async submit settles. Set to "" to stay silent. */
    successLabel?: string;
    errorLabel?: string;
} & Omit<DialogProps, keyof PromptOptions | "open" | "onClose" | "onCancel" | "onSubmit" | "error" | "icon" | "role" | "dismissible" | "initialFocus" | "children">;

// Controlled: close it from onSubmit and onCancel. For a one line
// `await prompt({...})` mount DialogHost once instead.
export default function DialogPrompt({
    open,
    title,
    description,
    label,
    defaultValue = "",
    placeholder,
    submitLabel = "OK",
    cancelLabel = "Cancel",
    required = false,
    requiredError = "Enter a value",
    validate,
    inputProps,
    onSubmit,
    onCancel,
    error: errorProp,
    status: statusProp,
    successLabel = "Done",
    errorLabel = "Failed",
    ...rest
}: DialogPromptProps) {
    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel });
    const busy = status === "loading";
    const inputRef = useRef<HTMLInputElement>(null);
    const [value, setValue] = useState(defaultValue);
    // Checked on submit first, then live, so the error leaves as soon as it is fixed.
    const [checking, setChecking] = useState(false);
    // Each opening starts from the default again.
    const [wasOpen, setWasOpen] = useState(open);
    if (open !== wasOpen) {
        setWasOpen(open);
        if (open) {
            setValue(defaultValue);
            setChecking(false);
        }
    }

    const check = (next: string) => (required && !next.trim() ? requiredError : validate?.(next));
    const error = errorProp ?? (checking ? check(value) : undefined);

    // The dialog has already moved focus in. A non modal one in a frame takes none, so the page keeps its focus.
    useEffect(() => {
        if (open && document.activeElement === inputRef.current) inputRef.current?.select();
    }, [open]);

    // Leaving mid-submit would hide whether it worked. A caller passing `status` owns that call.
    const cancel = () => {
        if (!busy || statusProp !== undefined) onCancel();
    };

    const submit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (busy) return;
        setChecking(true);
        if (check(value) !== undefined) {
            inputRef.current?.focus();
            return;
        }
        observe(onSubmit(value));
    };

    const input = (
        <Input
            {...inputProps}
            ref={inputRef}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={placeholder}
            required={required}
        />
    );

    return (
        <Dialog {...rest} open={open} onClose={cancel} title={title} description={description} initialFocus={inputRef}>
            {/* Own error messages instead of the browser's bubble, so they read like every other Field. */}
            <form noValidate onSubmit={submit} className="flex flex-col gap-lg">
                {label === undefined ? (
                    <Field label={<span className="sr-only">{title}</span>} error={error}>{input}</Field>
                ) : (
                    <Field label={label} required={required} error={error}>{input}</Field>
                )}
                <Dialog.Actions>
                    <Button tone="secondary" onClick={cancel}>{cancelLabel}</Button>
                    <Button type="submit" status={status}>{submitLabel}</Button>
                </Dialog.Actions>
            </form>
        </Dialog>
    );
}
