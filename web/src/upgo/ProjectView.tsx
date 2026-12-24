import { createRef, useEffect, useId, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { AccentGlow } from "../AccentGlow";
import Alert from "../components/beyond/primitives/alert";
import Badge from "../components/beyond/primitives/badge";
import Button from "../components/beyond/primitives/button";
import ProgressBar from "../components/beyond/primitives/progressBar";
import ErrorState from "../components/beyond/primitives/errorState";
import InlineEdit from "../components/beyond/primitives/inlineEdit";
import ScrollArea from "../components/beyond/primitives/scrollArea";
import Skeleton from "../components/beyond/primitives/skeleton";
import Tabs from "../components/beyond/primitives/tabs";
import TruncateMiddle from "../components/beyond/text/truncateMiddle";
import { GoalList } from "./GoalList";
import { BurnUpChart } from "./BurnUpChart";
import { DoneHeatmap } from "./DoneHeatmap";
import { GoalPanels } from "./GoalPanels";
import { useGoalPanels } from "./panels";
import { PageScroll } from "./rows";
import { GoalMap } from "./GoalMap";
import { Suggestions } from "./Suggestions";
import { offerUndo } from "./offerUndo";
import { withArchived } from "../../../src/core/summary.ts";
import { toast } from "../components/beyond/primitives/toast/toastQueue";
import { isOpen, PHASES, type Goal, type Phase, type Project } from "./types";
import { patchGoal, PHASE_COLOR, progressOf, projectName, UPGO, useFavorites, useUpgo } from "./upgoStore";

type Tab = "goals" | "suggestions" | "map" | "progress";

// The dusk band, turned to hang from the top of the header: low and slow, so the name over it keeps its contrast.
const GLOW = { intensity: 0.45, speed: 0.35, grain: 0.5, height: 1.2 };

// A finished project glows green. Read from app.css tokens.
const FINISHED = ["var(--upgo-finished-glow)", "var(--upgo-finished-glow-2)"];

// A hidden tab's list stays mounted (it keeps its filter) but stops following the scroll.
const NO_SCROLL = createRef<HTMLElement>();

function Glow({ finished, scroller }: { finished: boolean; scroller: RefObject<HTMLElement | null> }) {
  return <AccentGlow className="upgoGlow" {...GLOW} finished={finished} scroller={scroller} colors={finished ? FINISHED : undefined} />;
}

function Purpose({ project }: { project: Project }) {
  const { t } = useTranslation();
  const run = useUpgo((s) => s.run);
  return (
    <InlineEdit
      className="upgoHead__purpose"
      value={project.purpose ?? ""}
      label={t("upgo.purpose.label")}
      placeholder={t("upgo.purpose.placeholder")}
      optimistic
      onSave={(raw) => {
        const text = raw.trim();
        return run(project.id, text ? { op: "purpose", text } : { op: "purpose", clear: true }, (p) => ({ ...p, purpose: text || undefined }));
      }}
      savedLabel={t("upgo.purpose.saved")}
      errorLabel={t("upgo.purpose.failed")}
    />
  );
}

// How many Next goals stand in while Now is empty.
const UP_NEXT = 2;

/** The open goals in Now, numbered, with what is being worked on. While Now is empty: the first Next goals, each with a way into Now. */
function NowList({ project }: { project: Project }) {
  const { t } = useTranslation();
  const { view } = useGoalPanels();
  const headingId = useId();
  const run = useUpgo((s) => s.run);
  const list = useRef<HTMLOListElement>(null);
  // Moving a goal to Now removes the clicked button: its title takes the focus.
  const moved = useRef<string | null>(null);
  useEffect(() => {
    const id = moved.current;
    moved.current = null;
    if (id && document.activeElement === document.body) list.current?.querySelector<HTMLElement>(`[data-goal="${CSS.escape(id)}"]`)?.focus();
  }, [project.items]);
  const inPhase = (phase: Phase) => project.items.filter((g) => isOpen(g) && g.phase === phase);
  const now = inPhase("now");
  const next = now.length ? [] : inPhase("next").slice(0, UP_NEXT);
  const shown = now.length ? now : next;
  if (!shown.length) return null;
  const toNow = (g: Goal) => {
    moved.current = g.id;
    const items = project.items;
    run(project.id, { op: "edit", id: g.id, phase: "now" }, patchGoal(g.id, { phase: "now" })).then(
      () => offerUndo(t, project.id, "phase", [g], items),
      (err) => toast.error(t("upgo.failed", { error: err instanceof Error ? err.message : String(err) }), { key: "upgo-op" }),
    );
  };
  return (
    <section className="upgoNow" aria-labelledby={headingId}>
      <h3 id={headingId} className="upgoNow__title">
        {now.length ? (
          <>
            {t("upgo.phase.now")} <Badge size="sm">{now.length}</Badge>
          </>
        ) : (
          t("upgo.upNext.title")
        )}
      </h3>
      <ol ref={list} className="upgoNow__list">
        {shown.map((g) => (
          <li key={g.id} className="upgoNow__item">
            <button type="button" className="upgoNow__text" data-goal={g.id} title={g.title} onClick={() => view(g.id)}>
              {g.title}
            </button>
            <span className="upgoNow__tags">
              {g.working && (
                <Badge size="sm" tone="accent" dot>
                  {t("upgo.goal.working")}
                </Badge>
              )}
              {g.status === "partial" && <Badge size="sm">{t("upgo.status.partial")}</Badge>}
              {g.size && (
                <Badge size="sm" title={t(`upgo.size.${g.size}`)}>
                  {g.size}
                </Badge>
              )}
              {!now.length && <Button tone="ghost" shape="circle" size="sm" icon="iconify:arrow-upward" label={t("upgo.upNext.move", { title: g.title })} onClick={() => toNow(g)} />}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Done, then the open goals of each phase, as one stacked bar with its legend. Maybes are in the legend only. */
function Progress({ project }: { project: Project }) {
  const { t } = useTranslation();
  const progress = progressOf(withArchived(project.items, project.archived ?? []));
  if (!progress.total) return null;
  const parts = [
    { value: progress.done, label: t("upgo.status.done"), color: PHASE_COLOR.done },
    ...PHASES.filter((p) => progress.phases[p]).map((p) => ({ value: progress.phases[p], label: t(`upgo.phase.${p}`), color: PHASE_COLOR[p], legendOnly: p === "maybe" })),
  ];
  return (
    <ProgressBar
      className="upgoProgress"
      label={t("upgo.progress.label")}
      value={progress.done}
      max={progress.total}
      parts={parts}
      legend
      showValue
      valueText={t("upgo.progress.summary", { percent: Math.round(progress.share * 100), count: progress.total - progress.done })}
    />
  );
}

const SKELETON_GOALS = 8;

/** The page's shape while it loads: header, Now, the phase bar, tabs, then goal rows. */
function Loading() {
  const { t } = useTranslation();
  return (
    <div className="upgoView">
      <div className="upgoMain upgoPage upgoPage--loading" aria-busy="true" aria-label={t("upgo.loading")}>
        <div className="upgoSkeleton__head">
          <Skeleton shape="text" className="upgoHead__skeleton" />
          <Skeleton shape="text" className="upgoSkeleton__purpose" />
          <Skeleton shape="text" className="upgoSkeleton__path" />
        </div>
        <Skeleton className="upgoSkeleton__now" />
        <Skeleton className="upgoSkeleton__bar" />
        <div className="upgoSkeleton__tabs">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} shape="text" />
          ))}
        </div>
        <ul className="upgoGoals__list">
          {Array.from({ length: SKELETON_GOALS }, (_, i) => (
            <li key={i} className="upgoGoal upgoSkeleton__row">
              <Skeleton shape="circle" className="upgoSkeleton__check" />
              <Skeleton shape="text" style={{ inlineSize: `${40 + ((i * 17) % 45)}%` }} />
              <Skeleton className="upgoSkeleton__badge" />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** One project: name, purpose and path, the Now list and progress by phase, then goals and suggestions under tabs. */
export function ProjectView({ id, back }: { id: string; back?: boolean }) {
  const { t } = useTranslation();
  const detail = useUpgo((s) => s.details[id]);
  const loadProject = useUpgo((s) => s.loadProject);
  const [favorites, , toggleFavorite] = useFavorites();
  const headingId = useId();
  const [tab, setTab] = useState<Tab>("goals");
  const scroller = useRef<HTMLDivElement>(null);

  // Always fresh: a cached copy shows at once, but the stream was closed while the tab was away.
  useEffect(() => {
    void loadProject(id);
  }, [id, loadProject]);

  const project = detail?.project;
  if (detail?.state === "failed")
    return (
      <ErrorState
        className="upgoMain"
        title={t("upgo.projectFailed")}
        onRetry={() => loadProject(id)}
        retryLabel={t("upgo.retry")}
        offlineTitle={t("offline.title")}
        offlineDescription={t("offline.description")}
      />
    );
  if (!project) return <Loading />;
  const progress = progressOf(withArchived(project.items, project.archived ?? []));
  const favorite = favorites.includes(id);
  const finished = progress.open === progress.phases.maybe && progress.done > 0;

  return (
    <div className="upgoView">
      <Glow finished={finished} scroller={scroller} />
      <ScrollArea className="upgoMain" tabStop={false} viewportRef={scroller}>
        <PageScroll value={scroller}>
          <section className="upgoPage" aria-labelledby={headingId}>
            <GoalPanels project={project}>
              <header className="upgoHead">
                {back && (
                  <Button asChild tone="ghost" size="sm" icon="iconify:arrow-back" className="upgoHead__back">
                    <Link to={UPGO}>{t("upgo.projects.label")}</Link>
                  </Button>
                )}
                <div className="upgoHead__title">
                  <h2 id={headingId} className="upgoHead__name">
                    {projectName(project.path)}
                  </h2>
                  <Button
                    tone="ghost"
                    shape="circle"
                    size="sm"
                    icon={favorite ? "iconify:star" : "iconify:star-outline"}
                    label={t("upgo.projects.favoriteMark")}
                    tooltip={t(favorite ? "upgo.projects.unfavorite" : "upgo.projects.favorite")}
                    aria-pressed={favorite}
                    onClick={() => toggleFavorite(id)}
                  />
                </div>
                <Purpose project={project} />
                <TruncateMiddle className="upgoMono upgoHead__path" text={project.path} tooltip />
                {project.error && (
                  <Alert tone="danger">
                    {t("upgo.projectBroken", { error: project.error })}
                  </Alert>
                )}
                <NowList project={project} />
                <Progress project={project} />
              </header>
              <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="upgoTabs">
                <Tabs.List look="underline" size="sm" label={t("upgo.tabs.label")} className="upgoTabs__list">
                  <Tabs.Tab value="goals" badge={project.items.filter(isOpen).length || undefined}>
                    {t("upgo.tabs.goals")}
                  </Tabs.Tab>
                  <Tabs.Tab value="suggestions" badge={project.suggestions.length || undefined}>
                    {t("upgo.tabs.suggestions")}
                  </Tabs.Tab>
                  <Tabs.Tab value="map">{t("upgo.tabs.map")}</Tabs.Tab>
                  <Tabs.Tab value="progress">{t("upgo.tabs.progress")}</Tabs.Tab>
                </Tabs.List>
                <Tabs.Panel value="goals">
                  <PageScroll value={tab === "goals" ? scroller : NO_SCROLL}>
                    <GoalList project={project} />
                  </PageScroll>
                </Tabs.Panel>
                <Tabs.Panel value="suggestions">
                  <PageScroll value={tab === "suggestions" ? scroller : NO_SCROLL}>
                    <Suggestions project={project} />
                  </PageScroll>
                </Tabs.Panel>
                <Tabs.Panel value="map">
                  {tab === "map" && <GoalMap project={project} />}
                </Tabs.Panel>
                <Tabs.Panel value="progress">
                  {tab === "progress" && (
                    <>
                      <BurnUpChart project={project} />
                      <DoneHeatmap project={project} />
                    </>
                  )}
                </Tabs.Panel>
              </Tabs>
            </GoalPanels>
          </section>
        </PageScroll>
      </ScrollArea>
    </div>
  );
}
