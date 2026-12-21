import type { GraphLink, GraphNode } from "../components/beyond/primitives/graphView";
import { isOpen, PHASES, type Goal, type Phase, type Project, type Section } from "./types";

export type GoalMap = {
  nodes: GraphNode[];
  links: GraphLink[];
  /** Node order is hubs, then working goals, then the rest by phase: runs the CSS colours by position. */
  runs: { kind: "hub" | "working" | Phase; count: number }[];
  goals: Map<string, Goal>;
};

export const hubId = (n: number) => `section:${n}`;

/** Open goals as nodes, each tied to its section's hub, plus links from `related` refs inside this project. */
export function goalMap(project: Pick<Project, "id" | "items" | "sections">, label: { hub: (s: Section) => string; goal: (g: Goal) => string }): GoalMap {
  const open = project.items.filter(isOpen);
  const sections = project.sections.filter((s) => open.some((g) => g.section === s.n));
  const working = open.filter((g) => g.working);
  const byPhase = PHASES.map((p) => [p, open.filter((g) => !g.working && g.phase === p)] as const);
  const ordered = [...working, ...byPhase.flatMap(([, gs]) => gs)];

  const nodes: GraphNode[] = [
    ...sections.map((s) => ({ id: hubId(s.n), label: label.hub(s), group: hubId(s.n) })),
    ...ordered.map((g) => ({ id: g.id, label: label.goal(g), group: hubId(g.section) })),
  ];
  const goals = new Map(ordered.map((g) => [g.id, g]));
  const links: GraphLink[] = ordered.map((g) => ({ source: hubId(g.section), target: g.id }));
  const seen = new Set<string>();
  for (const g of ordered) {
    for (const ref of g.related ?? []) {
      const [proj, item] = ref.split(":");
      if (proj !== project.id || item === g.id || !goals.has(item)) continue;
      const key = [g.id, item].sort().join(" ");
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ source: g.id, target: item });
    }
  }
  const runs: GoalMap["runs"] = [
    { kind: "hub", count: sections.length },
    { kind: "working", count: working.length },
    ...byPhase.map(([p, gs]) => ({ kind: p, count: gs.length })),
  ];
  return { nodes, links, runs: runs.filter((r) => r.count > 0), goals };
}

/** nth-child rules that colour each run of nodes, scoped to one graph by its id. */
export function mapColorRules(scope: string, runs: GoalMap["runs"]): string {
  let at = 0;
  return runs
    .map(({ kind, count }) => {
      const from = at + 1;
      at += count;
      const color = kind === "hub" ? "var(--color-foreground)" : kind === "working" ? "var(--color-accent-solid)" : `var(--upgo-phase-${kind})`;
      const hub = kind === "hub" ? " --bey-graph-dot: 0.75rem;" : "";
      return `${scope} .beyGraphView__node:nth-child(n+${from}):nth-child(-n+${at}) {${hub} --upgo-map-dot: ${color}; }`;
    })
    .join("\n");
}
