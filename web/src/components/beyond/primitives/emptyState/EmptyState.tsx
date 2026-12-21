import type { ComponentProps, ReactNode, Ref } from "react";

import { renderIcon } from "../../icon/Icon";
import { cx } from "../../utils";
import "./emptyState.css";

export type EmptyStateProps = {
    /** The one line that says what is missing. */
    title?: ReactNode;
    /** A second line: why it is empty, or how to fill it. */
    description?: ReactNode;
    /** A tile above the title. An icon name resolved through the registry, or any node. */
    icon?: ReactNode;
    /** Buttons that fill the void, such as "New note". Leave out where the user cannot. */
    action?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "title" | "ref">;

// Rendered once a load succeeded and returned nothing, so an empty list never
// reads as still loading.
export default function EmptyState({ title = "Nothing here yet", description, icon, action, className, children, ref, ...rest }: EmptyStateProps) {
    return (
        <div {...rest} ref={ref} className={cx("beyEmpty", "outfit", className)}>
            {icon !== undefined && <span className="beyEmpty__icon" aria-hidden="true">{renderIcon(icon)}</span>}
            <div className="beyEmpty__text">
                <p className="beyEmpty__title">{title}</p>
                {description && <p className="beyEmpty__description">{description}</p>}
            </div>
            {children}
            {action && <div className="beyEmpty__actions">{action}</div>}
        </div>
    );
}
