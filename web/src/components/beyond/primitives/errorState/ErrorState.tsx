import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";

import { AlertGlyph, RefreshGlyph } from "../../icon/statusGlyphs";
import type { Status } from "../../state/status";
import Button from "../button/Button";
import EmptyState, { type EmptyStateProps } from "../emptyState/EmptyState";
import { cx } from "../../utils";
import "./errorState.css";

export type ErrorStateProps = {
    /** Shows a Retry button. A returned promise spins it until it settles. Also runs on reconnect after going offline. */
    onRetry?: () => unknown;
    retryLabel?: string;
    /** Drives the Retry button from outside, such as a retry you started elsewhere. */
    retryStatus?: Status;
    /** Replaces the title while the browser is offline. */
    offlineTitle?: ReactNode;
    offlineDescription?: ReactNode;
} & EmptyStateProps;

const subscribe = (change: () => void) => {
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => {
        window.removeEventListener("online", change);
        window.removeEventListener("offline", change);
    };
};

// Rendered where a load failed, so a failure never looks like endless loading or
// an empty result. Offline, it names the real cause and retries on reconnect.
export default function ErrorState({
    title = "Could not load this",
    description,
    icon = <AlertGlyph />,
    onRetry,
    retryLabel = "Try again",
    retryStatus,
    offlineTitle = "You are offline",
    offlineDescription = "It tries again once you are back online.",
    action,
    className,
    ...rest
}: ErrorStateProps) {
    const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);

    // The reconnect retry presses the button, so it spins and a rejection is caught.
    const retryButton = useRef<HTMLElement>(null);
    const wasOffline = useRef(!online);
    useEffect(() => {
        if (!online) wasOffline.current = true;
        else if (wasOffline.current) {
            wasOffline.current = false;
            retryButton.current?.click();
        }
    }, [online]);

    const actions = (onRetry || action) && (
        <>
            {onRetry && (
                <Button ref={retryButton} tone="secondary" icon={<RefreshGlyph />} status={retryStatus} onClick={() => onRetry() as void | Promise<unknown>}>
                    {retryLabel}
                </Button>
            )}
            {action}
        </>
    );

    return (
        <EmptyState
            role="alert"
            {...rest}
            title={online ? title : offlineTitle}
            description={online ? description : (onRetry ? offlineDescription : description)}
            icon={icon}
            action={actions}
            className={cx("beyErrorState", className)}
        />
    );
}
