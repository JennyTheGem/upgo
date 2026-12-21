import { useEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode, type Ref } from "react";

import { AlertGlyph } from "../../icon/statusGlyphs";
import { announce } from "../../state/announce";
import { FieldContext, useFieldText } from "./fieldContext";
import { cx } from "../../utils";
import "./field.css";

export type FieldProps = {
    /** The visible label. Becomes the control's accessible name. */
    label: ReactNode;
    /** Help text under the control, read after the name. */
    hint?: ReactNode;
    /** Error text. Giving one marks the control invalid. */
    error?: ReactNode;
    /** Marks the control required and shows a mark after the label. */
    required?: boolean;
    /** The control's id. Generated when left out. */
    id?: string;
    children: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "ref" | "id">;

// A label only forwards its click to a labelable element. For a custom control
// (a div with role=slider, a group), focus it, or where Tab would land inside.
const LABELABLE = "input,select,textarea,button,meter,output,progress";
const TABBABLE = ["input", "select", "textarea", "button", "a[href]", "[tabindex]"].map((s) => `${s}:not([tabindex="-1"]):not(:disabled)`).join(",");
function focusUnlabelable(e: MouseEvent<HTMLLabelElement>) {
    const label = e.currentTarget;
    const target = label.ownerDocument.getElementById(label.htmlFor);
    const hit = (e.target as Element).closest("a,button,input,select,textarea");
    if (!target || target.matches(LABELABLE) || (hit && label.contains(hit))) return;
    const inner = target.matches(TABBABLE)
        ? target
        : (target.querySelector<HTMLElement>('input[type="radio"]:checked:not(:disabled)') ?? target.querySelector<HTMLElement>(TABBABLE));
    inner?.focus();
}

// Wires a label, hint and error text to the control inside it through context,
// so the ids never have to be threaded by hand.
export default function Field({ label, hint, error, required = false, id, children, className, ref, ...rest }: FieldProps) {
    const { auto, hintId, errorId, describedBy } = useFieldText(hint, error);
    const controlId = id ?? `${auto}control`;
    const labelId = `${auto}label`;

    return (
        <div {...rest} ref={ref} className={cx("beyField", className)}>
            <label id={labelId} htmlFor={controlId} className="beyField__label" onClick={focusUnlabelable}>
                {label}
                {required && <span className="beyField__required" aria-hidden="true">*</span>}
            </label>
            <FieldContext.Provider value={{ id: controlId, labelId, describedBy, invalid: Boolean(error), required }}>
                {children}
            </FieldContext.Provider>
            {hint && <p id={hintId} className="beyField__hint">{hint}</p>}
            <FieldError id={errorId} error={error} />
        </div>
    );
}

// The element focus last left, so an error set on blur knows it belongs to the field just left.
let lastLeft: EventTarget | null = null;
let tracking = false;
const track = () => {
    if (tracking || typeof document === "undefined") return;
    tracking = true;
    document.addEventListener("focusout", (e) => {
        lastLeft = e.target;
    }, true);
};

/** The error row under a control, for groups that draw their own label. */
export function FieldError({ id, error, quiet = false }: {
    id?: string;
    error?: ReactNode;
    /** Skips the announcement, for a control that already speaks its own message. */
    quiet?: boolean;
}) {
    const [shownError, setShownError] = useState(error);
    if (error && error !== shownError) setShownError(error);
    const slot = useRef<HTMLDivElement>(null);
    const said = useRef("");

    useEffect(track, []);

    // Spoken once per new text, when it shows in the field being worked in or the one just left.
    // Errors a submit puts on other fields are left to the error summary.
    useEffect(() => {
        if (!error) {
            said.current = "";
            return;
        }
        const frame = requestAnimationFrame(() => {
            const field = slot.current?.parentElement;
            const text = slot.current?.querySelector(".beyField__error")?.textContent?.trim();
            if (!field || !text || text === said.current) return;
            said.current = text;
            const here = field.contains(document.activeElement) || (lastLeft instanceof Node && field.contains(lastLeft));
            if (here && !quiet) announce(text);
        });
        return () => cancelAnimationFrame(frame);
    });
    // Always mounted, so the error opens and closes its space instead of
    // jumping what sits below. The last text stays while it closes.
    return (
        <div ref={slot} className="beyField__errorSlot" data-open={error ? "" : undefined} aria-hidden={error ? undefined : true}>
            <div className="beyField__errorClip">
                {shownError && (
                    <p id={id} className="beyField__error">
                        <AlertGlyph />
                        <span>{shownError}</span>
                    </p>
                )}
            </div>
        </div>
    );
}
