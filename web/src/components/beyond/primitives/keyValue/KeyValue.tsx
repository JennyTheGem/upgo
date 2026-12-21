import type { ComponentProps, Key, ReactNode } from "react";

import { cx, stableKeys } from "../../utils";
import "./keyValue.css";

export type KeyValueItem = {
    label: ReactNode;
    value: ReactNode;
    /** A stable key, needed when the label is not a string. */
    key?: Key;
};

export type KeyValueProps = {
    items: KeyValueItem[];
    /** Side by side until the box gets narrow, always stacked, or always side by side. */
    orientation?: "auto" | "stacked" | "inline";
    /** Shown for a value that is missing or an empty string. */
    emptyValue?: ReactNode;
} & Omit<ComponentProps<"dl">, "children">;

/** Labels beside their values, stacked when the box gets narrow. */
export default function KeyValue({ items, orientation = "auto", emptyValue = "Not set", className, ...rest }: KeyValueProps) {
    const keys = stableKeys(items, (item) => item.key ?? (typeof item.label === "string" ? item.label : ""));
    return (
        <dl className={cx("beyKeyValue", className)} data-orientation={orientation} {...rest}>
            {items.map((item, i) => {
                const missing = item.value == null || item.value === "";
                return (
                    <div key={keys[i]} className="beyKeyValue__row">
                        <dt className="beyKeyValue__label">{item.label}</dt>
                        <dd className="beyKeyValue__value" data-empty={missing ? "" : undefined}>
                            {missing ? emptyValue : item.value}
                        </dd>
                    </div>
                );
            })}
        </dl>
    );
}
