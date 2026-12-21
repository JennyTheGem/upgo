import { useEffect, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import { useBreakpoint } from "../components/beyond/media/useBreakpoint";
import Alert from "../components/beyond/primitives/alert";
import Badge from "../components/beyond/primitives/badge";
import Button from "../components/beyond/primitives/button";
import KeyValue from "../components/beyond/primitives/keyValue";
import Sheet from "../components/beyond/primitives/sheet";
import Skeleton from "../components/beyond/primitives/skeleton";
import { Markdown } from "./Markdown";
import { Related } from "./Related";
import { isOpen, POINTER_KEYS, type Goal, type Project } from "./types";
import { dayTime, loadGoalDetail, PHASE_COLOR } from "./upgoStore";

type FileState = { state: "loading" } | { state: "ready"; text: string } | { state: "failed"; error: string };

/** A goal read in full: body, note, pointers, links, dates and its detail file, with Edit at the end. Without `onEdit` (an archived goal) it is read-only. */
export function GoalDetail({ project, goal, open, onClose, onEdit }: { project: Project; goal: Goal | undefined; open: boolean; onClose: () => void; onEdit?: (goal: Goal) => void }) {
  const { t } = useTranslation();
  const phone = useBreakpoint() === "phone";
  return (
    <Sheet
      open={open && !!goal}
      onClose={onClose}
      side={phone ? "bottom" : "right"}
      snapPoints={phone ? [0.92] : undefined}
      title={goal?.title ?? ""}
      description={goal ? <span className="upgoMono">{goal.id}</span> : undefined}
      className="upgoGoalDetail"
    >
      {goal && <Body project={project} goal={goal} />}
      {goal && onEdit && (
        <div className="upgoGoalDetail__actions">
          <Button tone="secondary" icon="iconify:edit-outline" onClick={() => onEdit(goal)}>
            {t("upgo.goal.edit")}
          </Button>
        </div>
      )}
    </Sheet>
  );
}

function Body({ project, goal }: { project: Project; goal: Goal }) {
  const { t, i18n } = useTranslation();
  const day = (s: string) => {
    const ms = dayTime(s);
    return Number.isNaN(ms) ? s : new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: "medium" }).format(ms);
  };
  const section = project.sections.find((s) => s.n === goal.section);
  const open = isOpen(goal);
  const pointers = POINTER_KEYS.filter((k) => goal.pointers?.[k]?.length);

  return (
    <div className="upgoGoalDetail__body">
      <p className="upgoGoalDetail__tags">
        <Badge size="sm" dot className="upgoPhaseBadge" style={{ "--upgo-phase": PHASE_COLOR[open ? goal.phase : "done"] } as CSSProperties}>
          {t(open ? `upgo.phase.${goal.phase}` : `upgo.status.${goal.status}`)}
        </Badge>
        {goal.status === "partial" && <Badge size="sm">{t("upgo.status.partial")}</Badge>}
        {goal.working && (
          <Badge size="sm" tone="accent" dot>
            {t("upgo.goal.working")}
          </Badge>
        )}
        {goal.size && <Badge size="sm">{t(`upgo.size.${goal.size}`)}</Badge>}
      </p>

      {goal.body && <Markdown className="upgoGoalDetail__prose" text={goal.body} />}
      {goal.note && (
        <section className="upgoGoalDetail__part">
          <h3 className="upgoGoalDetail__heading">{t("upgo.editor.note")}</h3>
          <p className="upgoGoalDetail__text">{goal.note}</p>
        </section>
      )}

      <KeyValue
        items={[
          { label: t("upgo.editor.section"), value: section?.title },
          ...(goal.scope?.length ? [{ label: t("upgo.editor.scope"), value: goal.scope.join(", ") }] : []),
          { label: t("upgo.detail.created"), value: day(goal.created) },
          { label: t("upgo.detail.updated"), value: day(goal.updated) },
        ]}
      />

      {pointers.length > 0 && (
        <section className="upgoGoalDetail__part">
          <h3 className="upgoGoalDetail__heading">{t("upgo.editor.pointers")}</h3>
          <KeyValue
            className="upgoGoalDetail__pointers"
            items={pointers.map((k) => ({
              key: k,
              label: k,
              value: (
                <ul className="upgoGoalDetail__lines">
                  {goal.pointers![k]!.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              ),
            }))}
          />
        </section>
      )}

      {!!goal.related?.length && <Related projectId={project.id} refs={goal.related} />}

      {goal.detail && <DetailFile project={project} goal={goal} />}
    </div>
  );
}

/** The goal's detail .md file, loaded when the panel opens. */
function DetailFile({ project, goal }: { project: Project; goal: Goal }) {
  const { t } = useTranslation();
  const [tries, setTries] = useState(0);
  // A result counts only for the request it answers, so a new goal, file or retry shows loading again.
  const request = `${project.id}/${goal.id}/${goal.detail}/${goal.updated}/${tries}`;
  const [result, setResult] = useState<{ request: string; file: FileState } | null>(null);
  const file: FileState = result?.request === request ? result.file : { state: "loading" };
  useEffect(() => {
    let live = true;
    loadGoalDetail(project.id, goal.id).then(
      (r) => live && setResult({ request, file: { state: "ready", text: r.text } }),
      (e: unknown) => live && setResult({ request, file: { state: "failed", error: e instanceof Error ? e.message : String(e) } }),
    );
    return () => {
      live = false;
    };
  }, [project.id, goal.id, request]);

  return (
    <section className="upgoGoalDetail__part" aria-busy={file.state === "loading" || undefined}>
      <h3 className="upgoGoalDetail__heading">
        {t("upgo.editor.detail")} <span className="upgoMono upgoGoalDetail__path">{goal.detail}</span>
      </h3>
      {file.state === "loading" && <Skeleton shape="text" lines={5} />}
      {file.state === "ready" && (
        <Markdown className="upgoGoalDetail__file" text={file.text} tabIndex={0} role="region" aria-label={t("upgo.detail.file", { path: goal.detail })} />
      )}
      {file.state === "failed" && (
        <Alert tone="danger" action={<Button size="sm" tone="ghost" onClick={() => setTries((n) => n + 1)}>{t("upgo.retry")}</Button>}>
          {t("upgo.detail.failed", { error: file.error })}
        </Alert>
      )}
    </section>
  );
}
