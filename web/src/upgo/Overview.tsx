import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import Badge from "../components/beyond/primitives/badge";
import Button from "../components/beyond/primitives/button";
import DataTable, { type DataTableColumn } from "../components/beyond/primitives/dataTable";
import DonutChart from "../components/beyond/primitives/donutChart";
import ProgressBar from "../components/beyond/primitives/progressBar";
import ScrollArea from "../components/beyond/primitives/scrollArea";
import StatTile from "../components/beyond/primitives/statTile";
import type { ProjectSummary } from "./types";
import { plannedOf, projectName, projectPath, sortProjects, UPGO, useFavorites } from "./upgoStore";

const share = (p: ProjectSummary) => p.done / Math.max(plannedOf(p), 1);

/** Every project at once: totals and open goals by phase, what is in progress, and a sortable project table. */
export function Overview({ projects, back }: { projects: ProjectSummary[]; back?: boolean }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const lang = i18n.resolvedLanguage;
  const [favorites] = useFavorites();
  const navigate = useNavigate();
  const openGoal = (project: string, goal: string) => navigate(projectPath(project), { state: { goal } });
  const count = new Intl.NumberFormat(lang);
  const percent = new Intl.NumberFormat(lang, { style: "percent" });

  const sorted = sortProjects(projects, favorites).filter((p) => !p.error);
  const sum = (pick: (p: ProjectSummary) => number) => sorted.reduce((n, p) => n + pick(p), 0);
  const open = sum((p) => p.open);
  const done = sum((p) => p.done);
  const working = sorted.flatMap((p) => [...p.now, ...p.next].filter((g) => g.working).map((g) => ({ p, g })));

  const now = sum((p) => p.now.length);
  const next = sum((p) => p.next.length);
  const maybe = sum((p) => p.maybe);
  const phases = [
    { label: t("upgo.phase.now"), value: now, color: "var(--upgo-phase-now)" },
    { label: t("upgo.phase.next"), value: next, color: "var(--upgo-phase-next)" },
    { label: t("upgo.overview.later"), value: Math.max(open - now - next - maybe, 0), color: "var(--upgo-phase-later)" },
    { label: t("upgo.phase.maybe"), value: maybe, color: "var(--upgo-phase-maybe)" },
  ].filter((part) => part.value > 0);

  const columns: DataTableColumn<ProjectSummary>[] = [
    {
      key: "name",
      header: t("upgo.overview.project"),
      sortable: true,
      compare: (a, b) => projectName(a.path).localeCompare(projectName(b.path), lang),
      cell: (p) => (
        <Link to={projectPath(p.id)} className="upgoOverview__link" title={p.path}>
          {projectName(p.path)}
        </Link>
      ),
    },
    { key: "now", header: t("upgo.phase.now"), align: "end", sortable: true, compare: (a, b) => a.now.length - b.now.length, cell: (p) => p.now.length },
    { key: "open", header: t("upgo.overview.open"), align: "end", sortable: true, compare: (a, b) => a.open - b.open, cell: (p) => p.open },
    {
      key: "done",
      header: t("upgo.overview.done"),
      sortable: true,
      compare: (a, b) => share(a) - share(b),
      cell: (p) => (
        <span className="upgoOverview__progress">
          <ProgressBar size="sm" value={p.done} max={Math.max(plannedOf(p), 1)} aria-label={t("upgo.progress.headline", { done: p.done, total: plannedOf(p) })} />
          <span className="upgoOverview__percent">{percent.format(share(p))}</span>
        </span>
      ),
    },
  ];

  return (
    <div className="upgoView">
      <ScrollArea className="upgoMain" tabStop={false}>
        <section className="upgoPage upgoOverview" aria-labelledby={id}>
          <header className="upgoHead">
            {back && (
              <Button asChild tone="ghost" size="sm" icon="iconify:arrow-back" className="upgoHead__back">
                <Link to={UPGO}>{t("upgo.projects.label")}</Link>
              </Button>
            )}
            <h2 id={id} className="upgoHead__name">
              {t("upgo.overview.title")}
            </h2>
          </header>

          {/* Top row: the figures, the phase split on the right. */}
          <div className="upgoOverview__top">
            <div className="upgoOverview__figures" role="group" aria-label={t("upgo.overview.summary")}>
              <StatTile className="upgoOverview__figure" label={t("upgo.overview.openGoals")} value={open} format="count" locale={lang} />
              <StatTile className="upgoOverview__figure" label={t("upgo.overview.working")} value={working.length} format="count" locale={lang} />
              <StatTile className="upgoOverview__figure" label={t("upgo.overview.doneGoals")} value={done} format="count" locale={lang} />
              <StatTile className="upgoOverview__figure" label={t("upgo.overview.projects")} value={sorted.length} format="count" locale={lang} />
            </div>
            {phases.length > 0 && (
              <DonutChart
                className="upgoOverview__donut"
                data={phases}
                label={t("upgo.overview.byPhase")}
                totalLabel={t("upgo.overview.open")}
                formatValue={(v) => count.format(v)}
                nameHeader={t("upgo.overview.phase")}
                valueHeader={t("upgo.overview.open")}
              />
            )}
          </div>

          {working.length > 0 && (
            <section className="upgoOverview__part" aria-labelledby={`${id}-working`}>
              <h3 id={`${id}-working`} className="upgoOverview__heading">
                {t("upgo.overview.working")}
              </h3>
              <ul className="upgoOverview__list">
                {working.map(({ p, g }) => (
                  <li key={`${p.id}:${g.id}`} className="upgoOverview__goal">
                    <button type="button" className="upgoOverview__title" title={g.title} onClick={() => openGoal(p.id, g.id)}>
                      {g.title}
                    </button>
                    <Badge size="sm" tone="accent" dot className="upgoOverview__project" title={projectName(p.path)}>
                      <span className="upgoOverview__projectName">{projectName(p.path)}</span>
                    </Badge>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="upgoOverview__part" aria-labelledby={`${id}-projects`}>
            <h3 id={`${id}-projects`} className="upgoOverview__heading">
              {t("upgo.overview.projects")}
            </h3>
            <DataTable
              caption={t("upgo.overview.projects")}
              hideCaption
              columns={columns}
              rows={sorted}
              rowKey={(p) => p.id}
              sortMessage={(column, direction) => (direction ? t(`upgo.overview.sorted.${direction}`, { column }) : t("upgo.overview.sorted.none"))}
            />
          </section>
        </section>
      </ScrollArea>
    </div>
  );
}
