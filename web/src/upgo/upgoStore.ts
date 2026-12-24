import { create } from "zustand";

import { usePersistentState } from "../components/beyond/state/usePersistentState";
import type { UpgoDetailResponse, UpgoForgetResponse, UpgoRenameResponse, UpgoSuggestionRestore } from "../../../src/core/api.ts";
import { formatPointers, parsePointers } from "./pointers";
import { isOpen, PHASES, type Goal, type Op, type Phase, type Project, type ProjectsResponse, type ProjectSummary, type Size, type Status, type Trap } from "./types";

export const UPGO = "/p";
export const projectPath = (id: string) => `${UPGO}/${encodeURIComponent(id)}`;
/** The overview of every project. An underscore never starts an upgo id, so no project can take this path. */
export const OVERVIEW = "_overview";
export const overviewPath = `${UPGO}/${OVERVIEW}`;

const BASE = "/api/projects";
const STREAM = "/api/events";

export interface Detail {
  project?: Project;
  /** "failed" only while nothing ever loaded. */
  state: "loading" | "ok" | "failed";
}

export type SizeKey = Size | "none";

/** Empty lists mean no filter. Closed goals show only with closed on, or when picked by status. */
export interface GoalFilter {
  q: string;
  phases: Phase[];
  statuses: Status[];
  sections: number[];
  sizes: SizeKey[];
  scopes: string[];
  closed: boolean;
}

export const NO_FILTER: GoalFilter = { q: "", phases: [], statuses: [], sections: [], sizes: [], scopes: [], closed: false };

/** True while anything narrows the list beyond hiding closed goals. */
export const narrowed = (f: GoalFilter) => !!(f.q.trim() || f.phases.length || f.statuses.length || f.sections.length || f.sizes.length || f.scopes.length);

interface UpgoState {
  projects: ProjectSummary[];
  /** "failed" only while no list ever loaded. */
  projectsState: "loading" | "ok" | "failed";
  details: Record<string, Detail>;
  /** The project picked last, so the tab opens it again. */
  lastProject: string | null;
  pickProject: (id: string) => void;
  loadProjects: () => Promise<void>;
  loadProject: (id: string) => Promise<void>;
  /** Runs one op. `optimistic` shows its effect at once; a failure puts back what the server last said and rejects. */
  run: (id: string, op: Op, optimistic?: (p: Project) => Project) => Promise<Project>;
  /** Puts deleted or dropped suggestions back at their old indexes (undo). */
  restoreSuggestions: (id: string, restore: UpgoSuggestionRestore[]) => Promise<Project>;
  /** Renames in upgo's registry, files and related refs, then reloads the list. */
  renameProject: (id: string, to: string) => Promise<UpgoRenameResponse>;
  /** Drops the project from upgo's registry; its files stay. */
  forgetProject: (id: string) => Promise<void>;
}

/** The error the server sent ({ error, details }), else the status. */
async function failure(res: Response): Promise<Error> {
  try {
    const body = (await res.json()) as { error?: unknown; details?: unknown };
    if (typeof body.error === "string" && body.error) return new Error(body.error + (Array.isArray(body.details) && body.details.length ? `: ${body.details.join("; ")}` : ""));
  } catch {
    // Not JSON.
  }
  return new Error(`${res.status}`);
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

/** Every write carries X-Upgo, the server refuses one without it. */
const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json", "X-Upgo": "1" }, body: JSON.stringify(body) });

const projectUrl = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

const LAST_KEY = "upgo:project";
const readLast = () => {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
};

// What the server said last per project, and ops still waiting, oldest first: they show on top until they settle.
// Every request takes a seq; an answer older than the one already shown is dropped.
const confirmed = new Map<string, Project>();
const answeredSeq = new Map<string, number>();
// The last server answer, as text: an identical answer keeps the object already shown.
const answerKey = new Map<string, string>();
const pending = new Map<number, { id: string; apply: (p: Project) => Project }>();
let seq = 0;
let listRev = 0;

function shown(id: string): Project | undefined {
  let p = confirmed.get(id);
  if (!p) return undefined;
  for (const x of pending.values()) if (x.id === id) p = x.apply(p);
  return p;
}

export const useUpgo = create<UpgoState>()((set, get) => {
  const show = (id: string, state: Detail["state"] = "ok") =>
    set((s) => {
      const project = shown(id);
      const was = s.details[id];
      return was && was.project === project && was.state === state ? s : { details: { ...s.details, [id]: { project, state } } };
    });
  const answer = (id: string, n: number, project: Project) => {
    if (n < (answeredSeq.get(id) ?? 0)) return;
    answeredSeq.set(id, n);
    const key = JSON.stringify(project);
    if (answerKey.get(id) === key) return;
    answerKey.set(id, key);
    confirmed.set(id, project);
  };

  return {
    projects: [],
    projectsState: "loading",
    details: {},
    lastProject: readLast(),
    pickProject: (id) => {
      if (get().lastProject === id) return;
      set({ lastProject: id });
      try {
        localStorage.setItem(LAST_KEY, id);
      } catch {
        // Private mode: remembered for this visit only.
      }
    },
    loadProjects: async () => {
      const rev = ++listRev;
      try {
        const { projects } = await getJson<ProjectsResponse>(BASE);
        if (rev === listRev && Array.isArray(projects)) set({ projects, projectsState: "ok" });
      } catch {
        if (rev === listRev && get().projectsState !== "ok") set({ projectsState: "failed" });
      }
    },
    loadProject: async (id) => {
      const n = ++seq;
      if (!confirmed.has(id)) show(id, "loading");
      try {
        answer(id, n, await getJson<Project>(projectUrl(id)));
        show(id);
      } catch {
        if (!confirmed.has(id)) show(id, "failed");
      }
    },
    run: async (id, op, optimistic) => {
      const n = ++seq;
      if (optimistic) {
        pending.set(n, { id, apply: optimistic });
        show(id);
      }
      try {
        const project = await getJson<Project>(`${projectUrl(id)}/ops`, post(op));
        answer(id, n, project);
        return project;
      } finally {
        pending.delete(n);
        show(id);
      }
    },
    restoreSuggestions: async (id, restore) => {
      const n = ++seq;
      try {
        const project = await getJson<Project>(`${projectUrl(id)}/suggestions/restore`, post({ restore }));
        answer(id, n, project);
        return project;
      } finally {
        show(id);
      }
    },
    renameProject: async (id, to) => {
      const out = await getJson<UpgoRenameResponse>(`${projectUrl(id)}/rename`, post({ to }));
      if (get().lastProject === id) get().pickProject(out.id);
      await get().loadProjects();
      return out;
    },
    forgetProject: async (id) => {
      await getJson<UpgoForgetResponse>(projectUrl(id), { method: "DELETE", headers: { "X-Upgo": "1" } });
      set((s) => ({ projects: s.projects.filter((p) => p.id !== id) }));
      await get().loadProjects();
    },
  };
});

/** Wrappers that tell the pasting agent what to do with the goals, as upgo's own. */
export const PROMPTS = {
  implement: 'Implement these goals. Run `upgo show <id>` and `upgo start <id>` for each first, and `upgo done <id> --note "..."` when one is finished.',
  review: "Review the work done for these goals. Check the code against each one and list what is missing, broken or could be simpler. Don't change files yet.",
  plan: "Plan these goals before writing code. Trace the code they touch, then propose the steps and any open questions. Don't change files yet.",
} as const;
export type Prompt = keyof typeof PROMPTS;

/** Goals as upgo copies them for an agent: `id: title`, the body under it, a blank line between; a prompt goes on top. */
export const formatForAgent = (items: Pick<Goal, "id" | "title" | "body">[], prompt?: Prompt) => {
  const list = items.map((g) => (g.body ? `${g.id}: ${g.title}\n${g.body}` : `${g.id}: ${g.title}`)).join("\n\n");
  return prompt ? `${PROMPTS[prompt]}\n\n${list}` : list;
};

/** A goal's detail file, as text. */
export const loadGoalDetail = (projectId: string, goalId: string) => getJson<UpgoDetailResponse>(`${projectUrl(projectId)}/detail/${encodeURIComponent(goalId)}`);

/** The open now goals of a project, fetched fresh so their bodies come along. */
export async function nowForAgent(id: string): Promise<{ text: string; count: number }> {
  const project = await getJson<Project>(projectUrl(id));
  const now = project.items.filter((g) => isOpen(g) && g.phase === "now");
  return { text: formatForAgent(now), count: now.length };
}

/** A name made into an upgo id, as upgo's slugify does: lowercase, a to z and digits, single hyphens. */
export const slugify = (text: string, max = 60) => {
  const s = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const at = cut.lastIndexOf("-");
  return (at > max / 2 ? cut.slice(0, at) : cut).replace(/-+$/, "");
};

/** Changes one goal, for an optimistic op. */
export const patchGoal = (goalId: string, change: Partial<Goal>) => (p: Project) => ({
  ...p,
  items: p.items.map((g) => (g.id === goalId ? { ...g, ...change } : g)),
});

/** The folder name of a project path. */
export const projectName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path;

/** As upgo's own list: favourites first, otherwise the registry's order. */
export const sortProjects = (list: ProjectSummary[], favorites: string[]) =>
  [...list].sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)));

/** Something done and nothing open but maybe goals, as upgo counts it. */
export const isFinished = (p: ProjectSummary) => !p.error && p.done > 0 && p.open === (p.maybe ?? 0);

/** The whole a done bar measures: done and open goals. An open maybe is no plan yet, so it is left out. */
export const plannedOf = (p: ProjectSummary) => p.done + p.open - (p.maybe ?? 0);

const isIdList = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");

/** Favourite project ids, kept in this browser. */
export function useFavorites() {
  const [favorites, setFavorites] = usePersistentState<string[]>("upgo:favorites", [], { validate: isIdList });
  const toggle = (id: string) => setFavorites((f) => (f.includes(id) ? f.filter((x) => x !== id) : [...f, id]));
  return [favorites, setFavorites, toggle] as const;
}

export function shows(g: Goal, f: GoalFilter): boolean {
  if (f.statuses.length ? !f.statuses.includes(g.status) : !(isOpen(g) || f.closed)) return false;
  if (f.phases.length && !f.phases.includes(g.phase)) return false;
  if (f.sections.length && !f.sections.includes(g.section)) return false;
  if (f.sizes.length && !f.sizes.includes(g.size ?? "none")) return false;
  if (f.scopes.length && !g.scope?.some((s) => f.scopes.includes(s))) return false;
  const text = haystack(g);
  return f.q.toLowerCase().split(/\s+/).every((w) => text.includes(w));
}

const haystacks = new WeakMap<Goal, string>();
/** Everything written on a goal, pointers included, lowercased once per goal object. */
function haystack(g: Goal): string {
  let text = haystacks.get(g);
  if (text === undefined) {
    const pointers = Object.values(g.pointers ?? {}).flat();
    text = [g.id, g.title, g.body, g.note, ...(g.scope ?? []), ...(g.related ?? []), g.detail, ...pointers].filter(Boolean).join(" ").toLowerCase();
    haystacks.set(g, text);
  }
  return text;
}

export interface SectionGroup {
  n: number | null;
  title: string;
  goals: Goal[];
  /** All goals of the section, filtered or not, in order: for move up and down. */
  all: Goal[];
}

/** Goals by section in the project's order; goals in no known section come last under n null. */
export function groupGoals(p: Project, visible: (g: Goal) => boolean): SectionGroup[] {
  const known = new Set(p.sections.map((s) => s.n));
  const groups: SectionGroup[] = p.sections.map((s) => {
    const all = p.items.filter((g) => g.section === s.n);
    return { n: s.n, title: s.title, all, goals: all.filter(visible) };
  });
  const loose = p.items.filter((g) => !known.has(g.section));
  if (loose.length) groups.push({ n: null, title: "", all: loose, goals: loose.filter(visible) });
  return groups;
}

/** Moves a goal next to another, or to the end of a section, for an optimistic move. */
export const moveGoal =
  (goalId: string, to: { before?: string; after?: string; section?: number }) =>
  (p: Project): Project => {
    const goal = p.items.find((g) => g.id === goalId);
    if (!goal) return p;
    const rest = p.items.filter((g) => g.id !== goalId);
    const target = rest.findIndex((g) => g.id === (to.before ?? to.after));
    if (target < 0) return { ...p, items: [...rest, { ...goal, section: to.section ?? goal.section }] };
    rest.splice(to.before ? target : target + 1, 0, { ...goal, section: rest[target].section });
    return { ...p, items: rest };
  };

type Edit = Extract<Op, { op: "edit" }>;
type Pointers = NonNullable<Goal["pointers"]>;
type EditNext = {
  title: string;
  body: string;
  note: string;
  section: number;
  phase: Phase;
  status: Status;
  size?: Size;
  /** Left out: unchanged. Empty: cleared. */
  scope?: string[];
  related?: string[];
  detail?: string;
};

/** The edit op for what changed, null when nothing did. Emptied text, size and lists are cleared. */
export function editOp(goal: Goal, next: EditNext): Edit | null {
  const op: Edit = { op: "edit", id: goal.id };
  const clear: NonNullable<Edit["clear"]> = [];
  if (next.title !== goal.title) op.title = next.title;
  if (next.body !== (goal.body ?? "")) {
    if (next.body) op.body = next.body;
    else clear.push("body");
  }
  if (next.note !== (goal.note ?? "")) {
    if (next.note) op.note = next.note;
    else clear.push("note");
  }
  if (next.section !== goal.section) op.section = next.section;
  if (next.phase !== goal.phase) op.phase = next.phase;
  if (next.status !== goal.status) op.status = next.status;
  if (next.size !== goal.size) {
    if (next.size) op.size = next.size;
    else clear.push("size");
  }
  for (const key of ["scope", "related"] as const) {
    const list = next[key];
    if (list === undefined || sameList(list, goal[key] ?? [])) continue;
    if (list.length) op[key] = list;
    else clear.push(key);
  }
  if (next.detail !== undefined && next.detail !== (goal.detail ?? "")) {
    if (next.detail) op.detail = next.detail;
    else clear.push("detail");
  }
  if (clear.length) op.clear = clear;
  return Object.keys(op).length > 2 ? op : null;
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * editOp plus pointers. upgo merges pointers per key, so a key that went away takes a clear first,
 * then the rest go in a second edit.
 */
export function editOps(goal: Goal, next: EditNext & { pointers?: Pointers }): Edit[] {
  const op = editOp(goal, next);
  const was = parsePointers(formatPointers(goal.pointers)).pointers;
  if (next.pointers === undefined) return op ? [op] : [];
  const now = parsePointers(formatPointers(next.pointers)).pointers;
  if (JSON.stringify(now) === JSON.stringify(was)) return op ? [op] : [];
  const keys = Object.keys(now);
  if (Object.keys(was).every((k) => k in now)) return [{ ...(op ?? { op: "edit", id: goal.id }), pointers: now }];
  const cleared: Edit = { ...(op ?? { op: "edit", id: goal.id }), clear: [...(op?.clear ?? []), "pointers"] };
  return keys.length ? [cleared, { op: "edit", id: goal.id, pointers: now }] : [cleared];
}

/** The trapEdit op for what changed, null when nothing did. An emptied body is sent as "" to clear it. */
export function trapEditOp(trap: Trap, next: { title: string; body: string }): Op | null {
  const op: Extract<Op, { op: "trapEdit" }> = { op: "trapEdit", id: trap.id };
  if (next.title !== trap.title) op.title = next.title;
  if (next.body !== (trap.body ?? "")) op.body = next.body;
  return Object.keys(op).length > 2 ? op : null;
}

export interface Progress {
  done: number;
  open: number;
  /** Open goals per phase. */
  phases: Record<Phase, number>;
  /** Done plus open, without open maybes and dropped goals. */
  total: number;
  /** Done out of total, 0 to 1. */
  share: number;
}

export function progressOf(items: Goal[]): Progress {
  const phases = Object.fromEntries(PHASES.map((ph) => [ph, 0])) as Record<Phase, number>;
  let done = 0;
  for (const g of items) {
    if (isOpen(g)) phases[g.phase]++;
    else if (g.status === "done") done++;
  }
  const open = PHASES.reduce((n, ph) => n + phases[ph], 0);
  const total = done + open - phases.maybe;
  return { done, open, phases, total, share: total ? done / total : 0 };
}

const parse = <T>(e: Event): T | null => {
  try {
    return JSON.parse((e as MessageEvent<string>).data) as T;
  } catch {
    return null;
  }
};

const backoff = (n: number) => Math.min(30_000, 1000 * 2 ** n);

/** The live stream while the tab is open, reconnecting with backoff. Returns the cleanup. */
export function connectUpgo(): () => void {
  const upgo = useUpgo.getState;
  void upgo().loadProjects();
  if (typeof EventSource === "undefined") return () => {};
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tries = 0;
  const reloadOpen = () => Object.keys(upgo().details).forEach((id) => void upgo().loadProject(id));

  const open = () => {
    const es = (source = new EventSource(STREAM));
    es.onopen = () => {
      // Back after a drop: catch up on what was missed.
      if (tries > 0) {
        void upgo().loadProjects();
        reloadOpen();
      }
      tries = 0;
    };
    es.addEventListener("projects", (e) => {
      const projects = parse<ProjectsResponse>(e)?.projects;
      if (!Array.isArray(projects)) return void upgo().loadProjects();
      listRev++;
      useUpgo.setState({ projects, projectsState: "ok" });
    });
    es.addEventListener("project", (e) => {
      const id = parse<{ id?: string }>(e)?.id;
      if (id && upgo().details[id]) void upgo().loadProject(id);
      else if (!id) reloadOpen();
    });
    es.onerror = () => {
      es.close();
      timer = setTimeout(open, backoff(tries++));
    };
  };
  open();

  return () => {
    clearTimeout(timer);
    source?.close();
  };
}

const DAY = 86_400_000;
const MAX_POINTS = 90;

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** A goal date in ms. upgo writes `YYYY-MM-DD`, a local day: its local midnight, not UTC's. NaN when unreadable. */
export const dayTime = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : Date.parse(s);
};

export interface BurnUp {
  /** Start of each point, ms. */
  dates: number[];
  /** Goals done by then. */
  done: number[];
  /** Goals that existed and were not dropped by then. */
  total: number[];
}

/** Done against all goals over time. An open maybe is no plan yet, so it is left out. A goal counts as done or dropped from its last update, the only date upgo keeps. */
export function burnUp(items: Goal[], now = Date.now()): BurnUp {
  const dated = items.filter((g) => g.phase !== "maybe" || !isOpen(g)).map((g) => ({ g, created: dayTime(g.created), updated: dayTime(g.updated) })).filter((x) => !Number.isNaN(x.created));
  const out: BurnUp = { dates: [], done: [], total: [] };
  if (!dated.length) return out;
  // Points on local days, stepped by calendar days so a DST change never shifts one to the day before.
  const first = midnight(new Date(Math.min(...dated.map((x) => x.created))));
  const days = Math.round((midnight(new Date(now)).getTime() - first.getTime()) / DAY) + 1;
  const step = Math.max(1, Math.ceil(days / MAX_POINTS));
  for (let i = 0; i * step < days; i++) {
    const end = addDays(first, (i + 1) * step).getTime();
    const by = (x: { updated: number }) => !Number.isNaN(x.updated) && x.updated < end;
    out.dates.push(addDays(first, i * step).getTime());
    out.done.push(dated.filter((x) => x.g.status === "done" && by(x)).length);
    out.total.push(dated.filter((x) => x.created < end && !(x.g.status === "dropped" && by(x))).length);
  }
  return out;
}

/** A local calendar day as `YYYY-MM-DD`. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Goals done per local day, dated by their last update. */
export function doneByDay(items: Goal[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of items) {
    const at = dayTime(g.updated);
    if (g.status !== "done" || Number.isNaN(at)) continue;
    const key = dayKey(new Date(at));
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

/** Weeks the calendar shows: back to the first done goal, at least `min`, at most `max`. */
export function doneWeeks(days: Record<string, number>, today: Date, min: number, max: number): number {
  const first = Object.keys(days).sort()[0];
  if (!first) return min;
  const [y, m, d] = first.split("-").map(Number);
  const span = Math.round((midnight(today).getTime() - new Date(y, m - 1, d).getTime()) / DAY) + 1;
  return Math.min(Math.max(Math.ceil(span / 7), min), max);
}

export type DoneStats = { week: number; best?: { day: string; count: number }; streak: number; average: number };

/** This week's count, the best day (latest on a tie), the run of days with something done up to today or yesterday, and the mean per active day. */
export function doneStats(days: Record<string, number>, today: Date, weekStart: number): DoneStats {
  const from = dayKey(addDays(today, -((today.getDay() - weekStart + 7) % 7)));
  const to = dayKey(today);
  const entries = Object.entries(days).filter(([, n]) => n > 0);
  let best: DoneStats["best"];
  for (const [day, count] of entries) if (!best || count > best.count || (count === best.count && day > best.day)) best = { day, count };
  let streak = 0;
  let at = days[to] ? today : addDays(today, -1);
  while (days[dayKey(at)]) {
    streak++;
    at = addDays(at, -1);
  }
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  return {
    week: entries.reduce((sum, [day, n]) => (day >= from && day <= to ? sum + n : sum), 0),
    best,
    streak,
    average: entries.length ? total / entries.length : 0,
  };
}

/** Each phase's colour, set once in upgo.css. */
export const PHASE_COLOR: Record<"done" | Phase, string> = {
  done: "var(--upgo-phase-done)",
  now: "var(--upgo-phase-now)",
  next: "var(--upgo-phase-next)",
  later: "var(--upgo-phase-later)",
  wayLater: "var(--upgo-phase-wayLater)",
  maybe: "var(--upgo-phase-maybe)",
};
