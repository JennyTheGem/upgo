import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";

import { toast } from "../components/beyond/primitives/toast/toastQueue";
import { GoalDetail } from "./GoalDetail";
import { GoalEditor, type EditorTarget } from "./GoalEditor";
import { PanelsContext, type Panels } from "./panels";
import type { Goal, Project } from "./types";

type Shown = { goal: Goal; archived: boolean };

/** By id a live goal, else the archived one. */
function findGoal(project: Project, what: string | Goal): Shown | undefined {
  if (typeof what !== "string") return { goal: what, archived: true };
  const live = project.items.find((g) => g.id === what);
  const goal = live ?? project.archived?.find((g) => g.id === what);
  return goal && { goal, archived: !live };
}

/** One goal detail panel and one editor for the whole project page: goals, map and the Now list all open these. */
export function GoalPanels({ project, children }: { project: Project; children: ReactNode }) {
  const { t } = useTranslation();
  // The overview and related goals link to a goal: its project opens with that goal in the panel.
  const location = useLocation();
  const navigate = useNavigate();
  const asked = (location.state as { goal?: unknown } | null)?.goal;
  const [detail, setDetail] = useState<{ shown?: Shown; open: boolean; key: number }>(() => {
    const shown = typeof asked === "string" ? findGoal(project, asked) : undefined;
    return { shown, open: !!shown, key: 0 };
  });
  const [editor, setEditor] = useState<{ target: EditorTarget; open: boolean; key: number }>({ target: {}, open: false, key: 0 });
  const latest = useRef(project);
  useEffect(() => {
    latest.current = project;
  });
  const panels = useMemo<Panels>(
    () => ({
      view: (what) => {
        const shown = findGoal(latest.current, what);
        if (shown) setDetail((d) => ({ shown, open: true, key: d.open && d.shown?.goal.id === shown.goal.id ? d.key : d.key + 1 }));
        else toast.error(t("upgo.related.noGoal", { goal: what, project: latest.current.id }), { key: "upgo-op" });
        return !!shown;
      },
      edit: (target) => setEditor((e) => ({ target, open: true, key: e.key + 1 })),
    }),
    [t],
  );
  // Used once: a reload or Back does not open it again.
  useEffect(() => {
    if (asked === undefined) return;
    if (typeof asked === "string") panels.view(asked);
    navigate(location.pathname, { replace: true, state: null });
  }, [asked, location.pathname, navigate, panels]);
  const fresh = detail.shown?.archived ? detail.shown : detail.shown && findGoal(project, detail.shown.goal.id);
  // A goal deleted while open closes its panel, so it does not pop back if the goal returns. While it closes it shows what it had.
  if (detail.open && !fresh) setDetail((d) => ({ ...d, open: false }));
  const shown = fresh ?? detail.shown;
  return (
    <PanelsContext.Provider value={panels}>
      {children}
      <GoalDetail
        key={`detail-${detail.key}`}
        project={project}
        goal={shown?.goal}
        open={detail.open}
        onClose={() => setDetail((d) => ({ ...d, open: false }))}
        onEdit={
          shown && !shown.archived
            ? (goal) => {
                setDetail((d) => ({ ...d, open: false }));
                panels.edit({ goal });
              }
            : undefined
        }
      />
      <GoalEditor key={`editor-${editor.key}`} project={project} target={editor.target} open={editor.open} onClose={() => setEditor((e) => ({ ...e, open: false }))} />
    </PanelsContext.Provider>
  );
}
