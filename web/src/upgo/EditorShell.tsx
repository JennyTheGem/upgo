import type { FormEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useBreakpoint } from "../components/beyond/media/useBreakpoint";
import Alert from "../components/beyond/primitives/alert";
import Button from "../components/beyond/primitives/button";
import Dialog from "../components/beyond/primitives/dialog";
import Field from "../components/beyond/primitives/field";
import Select from "../components/beyond/primitives/select";
import Sheet from "../components/beyond/primitives/sheet";
import type { Status as LoadStatus } from "../components/beyond/state/status";
import { SIZES, type Size } from "./types";

export const NO_SIZE = "none";
export type SizeChoice = Size | typeof NO_SIZE;

/** Size as a select, the same height and look as the phase and status fields beside it. */
export function SizeField({ value, onChange }: { value: SizeChoice; onChange: (value: SizeChoice) => void }) {
  const { t } = useTranslation();
  return (
    <Field label={t("upgo.editor.size")}>
      <Select
        value={value}
        options={[{ value: NO_SIZE, label: t("upgo.size.none") }, ...SIZES.map((s) => ({ value: s, label: t(`upgo.size.${s}`) }))]}
        onValueChange={(v) => onChange(v as SizeChoice)}
      />
    </Field>
  );
}

/**
 * The one editor frame for goals, suggestions and traps: a centred dialog, a bottom sheet on a phone.
 * Fields go in as children; the error line and Cancel and Save sit at the end. Saving waits for the server.
 */
export function EditorShell({
  open,
  onClose,
  title,
  description,
  onSubmit,
  status,
  error,
  submitLabel,
  wide,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  onSubmit: (e: FormEvent) => void;
  status: LoadStatus;
  error: string | null;
  submitLabel: string;
  /** Room for a second column of fields beside the first, on wide screens. */
  wide?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const phone = useBreakpoint() === "phone";
  // Closing mid-save would hide whether it worked.
  const busy = status === "loading";
  const form = (
    <form className="upgoEditor__form" onSubmit={onSubmit} noValidate>
      {children}
      {error && (
        <Alert tone="danger">{error}</Alert>
      )}
      <div className="upgoEditor__actions">
        <Button type="button" tone="ghost" onClick={busy ? undefined : onClose}>
          {t("upgo.editor.cancel")}
        </Button>
        <Button type="submit" tone="secondary" status={status} successLabel="" errorLabel={t("upgo.editor.failedShort")}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
  return phone ? (
    <Sheet open={open} onClose={onClose} dismissible={!busy} side="bottom" snapPoints={[0.92]} title={title} description={description} className={wide ? "upgoEditor upgoEditor--wide" : "upgoEditor"}>
      {form}
    </Sheet>
  ) : (
    <Dialog open={open} onClose={onClose} dismissible={!busy} title={title} description={description} className={wide ? "upgoEditor upgoEditor--wide" : "upgoEditor"}>
      {form}
    </Dialog>
  );
}
