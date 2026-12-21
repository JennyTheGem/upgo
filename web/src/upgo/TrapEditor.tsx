import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import Field from "../components/beyond/primitives/field";
import Input from "../components/beyond/primitives/input";
import Textarea from "../components/beyond/primitives/textarea";
import type { Status as LoadStatus } from "../components/beyond/state/status";
import { EditorShell } from "./EditorShell";
import { undoToast } from "./offerUndo";
import type { Project, Trap } from "./types";
import { trapEditOp, useUpgo } from "./upgoStore";

const MAX_TITLE = 200;

/** Adds a trap, or edits the given one, in the shared editor. Saving waits for the server. */
export function TrapEditor({ project, trap, open, onClose, onSaved }: { project: Project; trap?: Trap; open: boolean; onClose: () => void; onSaved?: () => void }) {
  const { t } = useTranslation();
  const run = useUpgo((s) => s.run);
  const [title, setTitle] = useState(trap?.title ?? "");
  const [body, setBody] = useState(trap?.body ?? "");
  const [missing, setMissing] = useState(false);
  const [status, setStatus] = useState<LoadStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (status === "loading") return;
    const name = title.trim();
    if (!name) return setMissing(true);
    setStatus("loading");
    setError(null);
    try {
      if (!trap) await run(project.id, { op: "trapAdd", title: name, body: body.trim() || undefined });
      else {
        const op = trapEditOp(trap, { title: name, body: body.trim() });
        if (op) {
          await run(project.id, op);
          undoToast(t, t("upgo.traps.editedToast", { title: trap.title }), () => run(project.id, { op: "trapEdit", id: trap.id, title: trap.title, body: trap.body ?? "" }));
        }
      }
      setStatus("success");
      onSaved?.();
      onClose();
    } catch (err) {
      setStatus("error");
      setError(t("upgo.editor.failed", { error: err instanceof Error ? err.message : String(err) }));
    }
  };

  return (
    <EditorShell
      open={open}
      onClose={onClose}
      title={t(trap ? "upgo.traps.editTitle" : "upgo.traps.addTitle")}
      description={trap ? <span className="upgoMono">{trap.id}</span> : t("upgo.traps.addDescription")}
      onSubmit={save}
      status={status}
      error={error}
      submitLabel={t(trap ? "upgo.editor.save" : "upgo.traps.add")}
    >
      <Field label={t("upgo.editor.title")} required error={missing ? t("upgo.traps.nameRequired") : undefined}>
        <Input
          value={title}
          maxLength={MAX_TITLE}
          onChange={(e) => {
            setTitle(e.target.value);
            setMissing(false);
          }}
          autoComplete="off"
        />
      </Field>
      <Field label={t("upgo.editor.body")}>
        <Textarea value={body} autoGrow minRows={3} maxRows={12} onChange={(e) => setBody(e.target.value)} />
      </Field>
    </EditorShell>
  );
}
