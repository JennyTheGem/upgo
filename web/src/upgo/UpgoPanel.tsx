import { useEffect } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Navigate, useParams } from "react-router";

import { useBreakpoint } from "../components/beyond/media/useBreakpoint";
import EmptyState from "../components/beyond/primitives/emptyState";
import ErrorState from "../components/beyond/primitives/errorState";
import SplitPane from "../components/beyond/primitives/splitPane";
import CopyText from "../components/beyond/text/copyText";
import { ProjectList } from "./ProjectList";
import { ProjectView } from "./ProjectView";
import { Overview } from "./Overview";
import { connectUpgo, OVERVIEW, projectPath, sortProjects, UPGO, useFavorites, useUpgo } from "./upgoStore";
import "./upgo.css";

/** Projects on the side, the picked one's goals beside it. On a phone one at a time: the list, or a project with a way back. */
export default function UpgoPanel() {
  const { t } = useTranslation();
  const projects = useUpgo((s) => s.projects);
  const state = useUpgo((s) => s.projectsState);
  const lastProject = useUpgo((s) => s.lastProject);
  const pickProject = useUpgo((s) => s.pickProject);
  const loadProjects = useUpgo((s) => s.loadProjects);
  const [favorites] = useFavorites();
  const { project } = useParams();
  const phone = useBreakpoint() === "phone";

  useEffect(() => connectUpgo(), []);
  const overview = project === OVERVIEW;
  const current = project === undefined || overview ? undefined : projects.find((p) => p.id === project);
  useEffect(() => {
    if (current) pickProject(current.id);
  }, [current, pickProject]);

  if (state === "failed")
    return (
      <ErrorState
        className="upgoPanel"
        title={t("upgo.projectsFailed")}
        onRetry={loadProjects}
        retryLabel={t("upgo.retry")}
        offlineTitle={t("offline.title")}
        offlineDescription={t("offline.description")}
      />
    );
  if (state === "ok" && !projects.length)
    return (
      <EmptyState
        className="upgoPanel"
        icon="iconify:flag-outline"
        title={t("upgo.noProjects.title")}
        description={<Trans i18nKey="upgo.noProjects.description" components={{ code: <code /> }} />}
        action={<CopyText value="upgo init" mono copyLabel={t("copy.label")} successLabel={t("copy.done")} errorLabel={t("copy.failed")} />}
      />
    );
  // A link to a project that is gone: the tab's start instead.
  if (state === "ok" && project !== undefined && !overview && !current) return <Navigate to={UPGO} replace />;

  if (phone)
    return (
      <div className="upgo upgo--stack">
        {overview ? <Overview projects={projects} back /> : current ? <ProjectView key={current.id} id={current.id} back /> : <ProjectList projects={projects} loading={state === "loading"} />}
      </div>
    );

  // Plain /p opens the project picked last, else the first in the list.
  if (state === "ok" && project === undefined) {
    const next = projects.some((p) => p.id === lastProject) ? lastProject! : sortProjects(projects, favorites)[0].id;
    return <Navigate to={projectPath(next)} replace />;
  }
  return (
    <SplitPane
      className="upgo"
      direction="row"
      unit="px"
      defaultSize={260}
      min={200}
      max={420}
      storageKey="upgo:split"
      handleLabel={t("upgo.projects.resize")}
    >
      <ProjectList projects={projects} current={current?.id} overview={overview} loading={state === "loading"} />
      {overview ? <Overview projects={projects} /> : current ? <ProjectView key={current.id} id={current.id} /> : <div />}
    </SplitPane>
  );
}
