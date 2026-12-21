import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import Button from "../components/beyond/primitives/button";
import Dialog from "../components/beyond/primitives/dialog";
import Field from "../components/beyond/primitives/field";
import Input from "../components/beyond/primitives/input";
import { useStatus } from "../components/beyond/state/status";

const PRESETS = ["scope", "done", "worth", "duplicate"] as const;
const MAX_REASON = 2000;

/** Asks why something is dropped, with common reasons to pick from. Waits for the server. */
export function ReasonDialog({
  open,
  title,
  description,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: string;
  submitLabel: string;
  onSubmit: (reason: string) => Promise<unknown>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const { status, observe } = useStatus(undefined, { success: "", error: t("upgo.failedShort") });
  const busy = status === "loading";
  const input = useRef<HTMLInputElement>(null);
  const [reason, setReason] = useState("");
  const [checking, setChecking] = useState(false);
  const cancel = () => {
    if (!busy) onCancel();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setChecking(true);
    if (!reason.trim()) return input.current?.focus();
    observe(onSubmit(reason.trim()));
  };
  return (
    <Dialog open={open} onClose={cancel} title={title} description={description} initialFocus={input}>
      <form noValidate onSubmit={submit} className="upgoReason">
        <Field label={t("upgo.drop.label")} required error={checking && !reason.trim() ? t("upgo.drop.required") : undefined}>
          <Input ref={input} value={reason} maxLength={MAX_REASON} required autoComplete="off" onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="upgoReason__presets" role="group" aria-label={t("upgo.drop.presets")}>
          {PRESETS.map((p) => (
            <Button
              key={p}
              size="sm"
              tone="secondary"
              onClick={() => {
                setReason(t(`upgo.drop.preset.${p}`));
                input.current?.focus();
              }}
            >
              {t(`upgo.drop.preset.${p}`)}
            </Button>
          ))}
        </div>
        <Dialog.Actions>
          <Button tone="secondary" onClick={cancel}>
            {t("upgo.cancel")}
          </Button>
          <Button type="submit" status={status}>
            {submitLabel}
          </Button>
        </Dialog.Actions>
      </form>
    </Dialog>
  );
}
