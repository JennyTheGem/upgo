import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import Field from "../components/beyond/primitives/field";
import Input from "../components/beyond/primitives/input";
import Select from "../components/beyond/primitives/select";
import Textarea from "../components/beyond/primitives/textarea";
import { toast } from "../components/beyond/primitives/toast/toastQueue";
import type { Status as LoadStatus } from "../components/beyond/state/status";
import { isUpgoDetailPath, isUpgoId, isUpgoRef } from "../../../src/core/api.ts";
import { EditorShell, NO_SIZE, SizeField, type SizeChoice } from "./EditorShell";
import { formatPointers, parsePointers } from "./pointers";
import { parseRelated } from "./suggestionOps";
import { PHASES, POINTER_KEYS, STATUSES, type Goal, type Phase, type Project, type Status, type Suggestion } from "./types";
import { editOps, useUpgo } from "./upgoStore";

const MAX_TITLE = 200;

/** What the editor opens on: a goal to edit, a new goal's section, or a suggestion to make a goal of. */
export interface EditorTarget {
  goal?: Goal;
  section?: number;
  suggestion?: Suggestion;
  /** Called once it saved and closed. */
  onSaved?: () => void;
}

type Draft = {
  title: string;
  body: string;
  note: string;
  section: string;
  phase: Phase;
  status: Status;
  size: SizeChoice;
  id: string;
  scope: string;
  related: string;
  detail: string;
  pointers: string;
};
type Problem = "title" | "section" | "id" | "scope" | "related" | "detail" | "pointers";

const draftOf = (target: EditorTarget, fallbackSection?: number): Draft => {
  const g: Partial<Goal> | undefined = target.goal ?? target.suggestion;
  return {
    title: g?.title ?? "",
    body: g?.body ?? "",
    note: g?.note ?? "",
    section: String(g?.section ?? target.section ?? fallbackSection ?? ""),
    phase: g?.phase ?? (target.suggestion ? "next" : "now"),
    status: g?.status ?? "planned",
    size: g?.size ?? NO_SIZE,
    id: "",
    scope: (g?.scope ?? []).join(", "),
    related: (g?.related ?? []).join(", "),
    detail: g?.detail ?? "",
    pointers: formatPointers(g?.pointers),
  };
};

/** Adds or edits one goal: the main fields on the left, scope, links and pointers on the right. Saving waits for the server. */
export function GoalEditor({ project, target, open, onClose }: { project: Project; target: EditorTarget; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const run = useUpgo((s) => s.run);
  const goal = target.goal;
  const [draft, setDraft] = useState(() => {
    const draft = draftOf(target, project.sections[0]?.n);
    // A suggestion may name a section that is gone.
    return goal || project.sections.some((s) => String(s.n) === draft.section) ? draft : { ...draft, section: String(project.sections[0]?.n ?? "") };
  });
  const [problem, setProblem] = useState<{ field: Problem; text: string } | null>(null);
  const [status, setStatus] = useState<LoadStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    if (key === problem?.field) setProblem(null);
  };
  const errorOf = (field: Problem) => (problem?.field === field ? problem.text : undefined);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (status === "loading") return;
    const fail = (field: Problem, text: string) => setProblem({ field, text });
    const title = draft.title.trim();
    if (!title) return fail("title", t("upgo.editor.titleRequired"));
    if (!draft.section) return fail("section", t("upgo.editor.sectionRequired"));
    const id = draft.id.trim();
    if (id && !isUpgoId(id)) return fail("id", t("upgo.editor.idInvalid"));
    // An untouched field is left as stored, also when it is older than these rules.
    const was = goal && draftOf(target);
    const kept = (key: "scope" | "related" | "detail" | "pointers") => was?.[key] === draft[key];
    const scope = parseRelated(draft.scope);
    if (!kept("scope") && !scope.every(isUpgoId)) return fail("scope", t("upgo.editor.scopeInvalid"));
    const related = parseRelated(draft.related);
    if (!kept("related") && !related.every(isUpgoRef)) return fail("related", t("upgo.editor.relatedInvalid"));
    const detail = draft.detail.trim();
    if (!kept("detail") && detail && !isUpgoDetailPath(detail)) return fail("detail", t("upgo.editor.detailInvalid"));
    const { pointers, bad } = parsePointers(draft.pointers);
    if (!kept("pointers") && bad) return fail("pointers", t("upgo.editor.pointersInvalid", { line: bad }));

    const section = Number(draft.section);
    const size = draft.size === NO_SIZE ? undefined : draft.size;
    setStatus("loading");
    setError(null);
    try {
      if (!goal) {
        await run(project.id, {
          op: "add",
          title,
          section,
          id: id || undefined,
          phase: draft.phase,
          status: draft.status,
          size,
          body: draft.body.trim() || undefined,
          scope: scope.length ? scope : undefined,
          related: related.length ? related : undefined,
          detail: detail || undefined,
          pointers: Object.keys(pointers).length ? pointers : undefined,
        });
        // The goal is in: a suggestion that stays behind must not keep the form open for a second one.
        if (target.suggestion)
          await run(project.id, { op: "suggestionDelete", id: target.suggestion.id }).catch((err) => toast.error(t("upgo.suggestions.leftBehind", { error: err instanceof Error ? err.message : String(err) }), { key: "upgo-op" }));
      } else {
        const ops = editOps(goal, {
          ...draft,
          title,
          section,
          size,
          body: draft.body.trim(),
          note: draft.note.trim(),
          scope: kept("scope") ? undefined : scope,
          related: kept("related") ? undefined : related,
          detail: kept("detail") ? undefined : detail,
          pointers: kept("pointers") ? undefined : pointers,
        });
        for (const [i, op] of ops.entries()) {
          try {
            await run(project.id, op);
          } catch (err) {
            // The pointers were cleared but the new ones did not go in: put the old ones back.
            if (i > 0 && goal.pointers && Object.keys(goal.pointers).length) await run(project.id, { op: "edit", id: goal.id, pointers: goal.pointers }).catch(() => {});
            throw err;
          }
        }
      }
      setStatus("success");
      onClose();
      target.onSaved?.();
    } catch (err) {
      setStatus("error");
      setError(t("upgo.editor.failed", { error: err instanceof Error ? err.message : String(err) }));
    }
  };

  return (
    <EditorShell
      open={open}
      onClose={onClose}
      title={t(goal ? "upgo.editor.editTitle" : "upgo.editor.newTitle")}
      description={goal ? <span className="upgoMono">{goal.id}</span> : undefined}
      onSubmit={save}
      status={status}
      error={error}
      submitLabel={t(goal ? "upgo.editor.save" : "upgo.editor.add")}
      wide
    >
      <div className="upgoEditor__columns">
        <div className="upgoEditor__fields">
          <Field label={t("upgo.editor.title")} required error={errorOf("title")}>
            <Textarea
              value={draft.title}
              maxLength={MAX_TITLE}
              autoGrow
              minRows={1}
              maxRows={3}
              // A title is one line in upgo: it wraps here, and Enter saves.
              onChange={(e) => set("title", e.target.value.replace(/\s*\n\s*/g, " "))}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }}
            />
          </Field>
          <Field label={t("upgo.editor.body")}>
            <Textarea value={draft.body} autoGrow minRows={3} maxRows={12} onChange={(e) => set("body", e.target.value)} />
          </Field>
          {goal && (
            <Field label={t("upgo.editor.note")}>
              <Textarea value={draft.note} autoGrow minRows={2} maxRows={8} onChange={(e) => set("note", e.target.value)} />
            </Field>
          )}
          <Field label={t("upgo.editor.section")} required error={errorOf("section")}>
            <Select
              value={draft.section || undefined}
              options={project.sections.map((s) => ({ value: String(s.n), label: s.title }))}
              onValueChange={(v) => set("section", v)}
              placeholder={t("upgo.editor.sectionPick")}
              emptyLabel={t("upgo.editor.noSections")}
            />
          </Field>
          <div className="upgoEditor__row">
            <Field label={t("upgo.editor.phase")}>
              <Select value={draft.phase} options={PHASES.map((p) => ({ value: p, label: t(`upgo.phase.${p}`) }))} onValueChange={(v) => set("phase", v as Phase)} />
            </Field>
            <Field label={t("upgo.editor.status")}>
              <Select value={draft.status} options={STATUSES.map((s) => ({ value: s, label: t(`upgo.status.${s}`) }))} onValueChange={(v) => set("status", v as Status)} />
            </Field>
            <SizeField value={draft.size} onChange={(v) => set("size", v)} />
          </div>
        </div>
        <div className="upgoEditor__fields upgoEditor__side">
          {!goal && (
            <Field label={t("upgo.editor.id")} error={errorOf("id")}>
              <Input className="upgoMono" value={draft.id} placeholder={t("upgo.editor.idPlaceholder")} maxLength={60} onChange={(e) => set("id", e.target.value)} autoComplete="off" spellCheck={false} />
            </Field>
          )}
          <Field label={t("upgo.editor.scope")} error={errorOf("scope")}>
            <Input value={draft.scope} placeholder="web, chat-feed" onChange={(e) => set("scope", e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label={t("upgo.editor.related")} error={errorOf("related")}>
            <Input className="upgoMono" value={draft.related} placeholder={`${project.id}:other-goal`} onChange={(e) => set("related", e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label={t("upgo.editor.detail")} error={errorOf("detail")}>
            <Input className="upgoMono" value={draft.detail} placeholder="docs/plan.md" onChange={(e) => set("detail", e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label={t("upgo.editor.pointers")} hint={t("upgo.editor.pointersHint", { keys: POINTER_KEYS.join(", ") })} error={errorOf("pointers")}>
            <Textarea className="upgoMono" value={draft.pointers} placeholder={t("upgo.editor.pointersPlaceholder")} autoGrow minRows={4} maxRows={12} onChange={(e) => set("pointers", e.target.value)} spellCheck={false} />
          </Field>
        </div>
      </div>
    </EditorShell>
  );
}
