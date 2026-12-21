import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import ActivityIsland, { type ActivityIslandProps } from "./components/beyond/primitives/activityIsland";
import { getToasts, registerHost, subscribe, toast, TOAST_DURATIONS, type ToastEntry } from "./components/beyond/primitives/toast/toastQueue";

type Look = Omit<ActivityIslandProps, "label"> & { label?: string };

/** How long a notice stays: 0, Infinity or a bad value keep it until dismissed (null). */
function noticeDwell(notice: ToastEntry): number | null {
  const ms = notice.duration ?? TOAST_DURATIONS[notice.variant];
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/** Shows toast() notices, hanging from the top edge of the window at its middle. Docked and out of flow, so it moves nothing. */
export function Island() {
  const { t } = useTranslation();
  const notices = useSyncExternalStore(subscribe, getToasts, getToasts);
  useEffect(registerHost, []);

  const notice = notices[0];
  let look: Look = { open: false, activity: "sleeping" };
  if (notice) {
    const dismiss = () => toast.dismiss(notice.id);
    const outcome = notice.variant === "success" || notice.variant === "error" ? notice.variant : undefined;
    const { action, actionLabel } = notice;
    look = {
      label: notice.message,
      status: notice.variant === "loading" ? "loading" : (outcome ?? "idle"),
      icon: notice.variant === "info" ? null : undefined,
      activity: notice.variant === "warning" ? "alert" : undefined,
      action:
        action && actionLabel
          ? {
              label: actionLabel,
              onClick: () => {
                dismiss();
                action();
              },
            }
          : undefined,
      closeAfter: noticeDwell(notice),
      onClose: dismiss,
      onDismiss: dismiss,
      announcement: notice.message,
      announceOutcome: false,
    };
  }

  // Folding away, it keeps the last line on screen.
  const [last, setLast] = useState("");
  if (look.label && look.label !== last) setLast(look.label);

  return (
    <div className="upgoIslandDock">
      <ActivityIsland
        className="upgoIsland"
        placement="edge"
        status="loading"
        dismissLabel={t("island.dismiss")}
        successLabel={t("island.success")}
        errorLabel={t("island.error")}
        {...look}
        label={look.label ?? last}
      />
    </div>
  );
}
