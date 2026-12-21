import { useId, useState, type ComponentProps, type CSSProperties, type ReactNode, type Ref } from "react";

import ResizeHandle, { useStoredSize } from "../resizeHandle/ResizeHandle";
import { cx } from "../../utils";
import "./splitPane.css";

export type SplitPaneProps = {
    /** The two panes, in reading order. */
    children: [ReactNode, ReactNode];
    /** "row" puts the panes side by side, "column" stacks them. A column needs a height from its parent. */
    direction?: "row" | "column";
    /** Controlled size of the primary pane, in `unit`. */
    size?: number;
    /** Uncontrolled starting size. Also where Enter and a double click on the handle reset to. */
    defaultSize?: number;
    /** Called once per change: on release, on a key, on a reset. */
    onSizeChange?: (size: number) => void;
    /** Remember the size in localStorage under this key. Only an uncontrolled pane (no `size`) uses it. */
    storageKey?: string;
    unit?: "%" | "px";
    min?: number;
    max?: number;
    /** The primary pane can fold away entirely, dragged past half its minimum or with a key at the minimum. */
    collapsible?: boolean;
    /** Which pane `size` belongs to. The other takes the rest. */
    primary?: "first" | "second";
    /** The arrow key step. Defaults to 2% or 16px. */
    step?: number;
    /** The Shift + arrow step. Defaults to five steps. */
    bigStep?: number;
    disabled?: boolean;
    /** Names the handle. */
    handleLabel?: string;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "ref" | "defaultValue" | "onChange">;

const BOUNDS = { "%": { min: 10, max: 90, size: 50 }, px: { min: 120, max: 640, size: 280 } };

/** Two panes with a resize handle between them. */
export default function SplitPane({
    children,
    direction = "row",
    size: sizeProp,
    defaultSize,
    onSizeChange,
    storageKey,
    unit = "%",
    min = BOUNDS[unit].min,
    max = BOUNDS[unit].max,
    collapsible = false,
    primary = "first",
    step,
    bigStep,
    disabled = false,
    handleLabel = "Resize panes",
    className,
    style,
    ref,
    ...rest
}: SplitPaneProps) {
    const id = useId();
    const reset = defaultSize ?? BOUNDS[unit].size;
    const [own, setOwn] = useState(reset);
    const [stored, store] = useStoredSize(sizeProp === undefined ? storageKey : undefined, min, max, collapsible ? 0 : undefined);
    const size = sizeProp ?? stored ?? own;
    const collapsed = collapsible && size === 0;
    // The first paint only: after that the handle owns the property, so a re-render never cuts across its glide.
    const [first] = useState(size);

    const change = (next: number) => {
        if (sizeProp === undefined) {
            setOwn(next);
            store(next);
        }
        onSizeChange?.(next);
    };

    const pane = (which: "first" | "second") => (
        <div
            id={which === primary ? `${id}pane` : undefined}
            className="beySplit__pane"
            inert={which === primary && collapsed}
        >
            {children[which === "first" ? 0 : 1]}
        </div>
    );

    return (
        <div
            {...rest}
            ref={ref}
            className={cx("beySplit", `beySplit--${direction}`, collapsed && "beySplit--collapsed", className)}
            data-primary={primary}
            style={{ "--bey-split-size": `${first}${unit}`, ...style } as CSSProperties}
        >
            {pane("first")}
            <ResizeHandle
                value={size}
                onChange={change}
                min={min}
                max={max}
                resetValue={reset}
                collapsedValue={collapsible ? 0 : undefined}
                unit={unit}
                step={step}
                bigStep={bigStep}
                orientation={direction === "row" ? "vertical" : "horizontal"}
                reverse={primary === "second"}
                cssVar="--bey-split-size"
                controls={`${id}pane`}
                label={handleLabel}
                disabled={disabled}
            />
            {pane("second")}
        </div>
    );
}
