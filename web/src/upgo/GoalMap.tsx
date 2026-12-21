import { useId, useMemo, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import Badge from "../components/beyond/primitives/badge";
import EmptyState from "../components/beyond/primitives/emptyState";
import GraphView from "../components/beyond/primitives/graphView";
import { useGoalPanels } from "./panels";
import { goalMap, mapColorRules } from "./mapGraph";
import type { Project } from "./types";
import { PHASE_COLOR } from "./upgoStore";

// Section glows and lit links, in the phase hues so the map stays in the tab's palette.
const MAP_COLORS = ["var(--upgo-phase-next)", "var(--upgo-phase-later)", "var(--upgo-phase-wayLater)", "var(--upgo-phase-now)"];
// Low and slow, so each section reads as a soft patch, not one wash.
const MAP_GLOW = { intensity: 0.4, grain: 0.3, speed: 0.4 };
// Tighter than GraphView's defaults (72, 1, 1): a few hubs with many goals otherwise spread to the edges.
const MAP_FORCES = { linkDistance: 36, repulsion: 0.35, pull: 1.5 };

/** Open goals as a graph: each section gathers its goals around a hub, related goals link up. A click opens the goal. */
export function GoalMap({ project }: { project: Project }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const { view } = useGoalPanels();
  const { id: projectId, items, sections } = project;
  const map = useMemo(
    () =>
      goalMap({ id: projectId, items, sections }, {
        hub: (s) => t("upgo.map.hub", { n: s.n, title: s.title }),
        goal: (g) => (g.working ? t("upgo.map.working", { title: g.title }) : g.title),
      }),
    [projectId, items, sections, t],
  );
  const list = useMemo(() => new Intl.ListFormat(i18n.resolvedLanguage, { type: "conjunction" }), [i18n.resolvedLanguage]);
  if (!map.goals.size) return <EmptyState title={t("upgo.map.empty")} />;

  return (
    <section className="upgoMap">
      <p className="upgoMap__note">{t("upgo.map.note")}</p>
      <style>{mapColorRules(`#${CSS.escape(id)}`, map.runs)}</style>
      <GraphView
        id={id}
        className="upgoMap__graph"
        nodes={map.nodes}
        links={map.links}
        zoomable
        linkDistance={MAP_FORCES.linkDistance}
        repulsion={MAP_FORCES.repulsion}
        pull={MAP_FORCES.pull}
        colors={MAP_COLORS}
        glow={MAP_GLOW}
        label={t("upgo.map.label")}
        summary={(nodes, links) => t("upgo.map.summary", { nodes, links })}
        describe={(_, linked) => (linked.length ? t("upgo.map.linked", { list: list.format(linked.map((n) => n.label)) }) : t("upgo.map.unlinked"))}
        onSelect={(node) => {
          const goal = map.goals.get(node.id);
          if (goal) view(goal.id);
        }}
      />
      <ul className="upgoMap__legend" aria-label={t("upgo.map.legend")}>
        {map.runs.map(({ kind }) => (
          <li key={kind}>
            {kind === "working" ? (
              <Badge size="sm" tone="accent" dot>
                {t("upgo.goal.working")}
              </Badge>
            ) : (
              <Badge size="sm" dot className="upgoPhaseBadge" style={{ "--upgo-phase": kind === "hub" ? "var(--color-foreground)" : PHASE_COLOR[kind] } as CSSProperties}>
                {t(kind === "hub" ? "upgo.map.section" : `upgo.phase.${kind}`)}
              </Badge>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
