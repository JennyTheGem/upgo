import { createContext, useContext, useId, type ReactNode } from "react";
import { cx } from "../../utils";

// What a Field hands the control inside it. The control stays usable on its own:
// outside a Field every value here is simply undefined.
export type FieldContextValue = {
    id: string;
    labelId: string;
    describedBy?: string;
    invalid: boolean;
    required: boolean;
};

export const FieldContext = createContext<FieldContextValue | null>(null);

type Own = { id?: string; invalid?: boolean; required?: boolean; "aria-describedby"?: string };

/**
 * Merges a control's own props with the Field around it. Inside a Field its id
 * wins, since the label points at it (set `id` on the Field instead). Invalid
 * and required are either-or, and describedby ids are joined.
 */
export function useFieldControl(own: Own) {
    const field = useContext(FieldContext);
    const describedBy = cx(field?.describedBy, own["aria-describedby"]);
    return {
        id: field?.id ?? own.id,
        labelId: field?.labelId,
        describedBy: describedBy || undefined,
        invalid: Boolean(own.invalid || field?.invalid),
        required: Boolean(own.required || field?.required),
    };
}

/** Ids for a hint and an error, and the describedby that reads the error first. */
export function useFieldText(hint: ReactNode, error: ReactNode) {
    const auto = useId();
    const hintId = hint ? `${auto}hint` : undefined;
    const errorId = error ? `${auto}error` : undefined;
    return { auto, hintId, errorId, describedBy: cx(errorId, hintId) || undefined };
}
