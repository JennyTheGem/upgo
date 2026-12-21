import { useRef, useState, type ReactNode } from "react";

import { AlertGlyph } from "../../icon/statusGlyphs";
import { useStatus, type Status } from "../../state/status";
import Button, { type ButtonTone } from "../button/Button";
import Dialog, { type DialogProps } from "./Dialog";
import { cx } from "../../utils";

export type AlertAction<V extends string = string> = {
    value: V;
    label: string;
    /** Secondary by default. Mark at most one primary. Danger adds the warning glyph to the dialog. */
    tone?: ButtonTone;
    /** The answer that changes nothing. Focus starts here. Without one, focus starts on the first answer that is not danger. */
    safe?: boolean;
    /** Focus starts here instead of on the safe answer. */
    autoFocus?: boolean;
    /** Drives this button from outside. An async onAnswer drives it on its own. Passing it leaves blocking the other answers and dismissal to you. */
    status?: Status;
};

export type AskOptions<V extends string = string> = {
    /** The question. Names the dialog. */
    title: string;
    description?: ReactNode;
    /** Two or three answers, in reading order. */
    actions: AlertAction<V>[];
    /** The answer Escape and the backdrop give. Without one they do nothing: the question has to be answered. */
    dismiss?: V;
    /** A promise keeps the dialog open and that button loading until it settles. A rejection keeps it open, showing the error. */
    onAnswer?: (value: V) => void | Promise<unknown>;
};

export type DialogAlertProps<V extends string = string> = Omit<AskOptions<V>, "onAnswer"> & {
    open: boolean;
    /** Close the dialog from here. A promise keeps it open and that button loading until it settles. */
    onAnswer: (value: V) => void | Promise<unknown>;
    /** Announced when an async answer settles. Set to "" to stay silent. */
    successLabel?: string;
    errorLabel?: string;
} & Omit<DialogProps, keyof AskOptions | "open" | "onClose" | "icon" | "role" | "dismissible" | "initialFocus" | "children">;

/** The answer that changes nothing: the one marked safe, else the first that is not danger. */
export const safeAction = <V extends string>(actions: AlertAction<V>[]) =>
    actions.find((a) => a.safe) ?? actions.find((a) => a.tone !== "danger") ?? actions[0];

const noop = () => {};

// Controlled: close it from onAnswer. For `await ask({...})` mount DialogHost once instead.
export default function DialogAlert<V extends string = string>({
    open,
    title,
    description,
    actions,
    dismiss,
    onAnswer,
    successLabel = "Done",
    errorLabel = "Failed",
    className,
    ...rest
}: DialogAlertProps<V>) {
    const { status, observe } = useStatus(undefined, { success: successLabel, error: errorLabel });
    // The answer the internal status belongs to.
    const [picked, setPicked] = useState<V | null>(null);
    const focusRef = useRef<HTMLElement>(null);
    const focused = actions.find((a) => a.autoFocus) ?? safeAction(actions);
    const danger = actions.some((a) => a.tone === "danger");
    // Leaving or answering again mid-action would hide whether it worked. An answer driven from outside leaves that to the caller.
    const busy = status === "loading" && actions.find((a) => a.value === picked)?.status === undefined;

    const answer = (value: V) => {
        if (busy) return;
        // Only an async answer takes the status over, so a failed one keeps its error on its own button.
        if (observe(onAnswer(value))) setPicked(value);
    };

    return (
        <Dialog
            {...rest}
            open={open}
            onClose={dismiss === undefined ? noop : () => answer(dismiss)}
            role="alertdialog"
            dismissible={dismiss !== undefined}
            title={title}
            description={description}
            icon={danger ? <AlertGlyph /> : undefined}
            initialFocus={focusRef}
            className={cx(danger && "beyDialog__card--danger", className) || undefined}
        >
            <Dialog.Actions className={cx(actions.length > 2 && "beyDialog__actions--stack")}>
                {actions.map((action) => (
                    <Button
                        key={action.value}
                        ref={action === focused ? focusRef : undefined}
                        tone={action.tone ?? "secondary"}
                        status={action.status ?? (picked === action.value ? status : "idle")}
                        onClick={() => answer(action.value)}
                    >
                        {action.label}
                    </Button>
                ))}
            </Dialog.Actions>
        </Dialog>
    );
}
