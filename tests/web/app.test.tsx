// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

import { mediaAt } from "./dom";
import App from "../../web/src/App";
import type { Goal, Op, Project, ProjectSummary } from "../../web/src/upgo/types";
import { useUpgo } from "../../web/src/upgo/upgoStore";

const goal = (id: string, title: string, extra: Partial<Goal> = {}): Goal => ({ id, title, section: 1, phase: "next", status: "planned", created: "2026-10-12", updated: "2026-10-12", ...extra });

const projects = (): Record<string, Project> => {
  const base = { traps: [], archived: [], suggestions: [] };
  return {
    alpha: {
      ...base,
      id: "alpha",
      path: "E:/work/alpha",
      sections: [
        { n: 1, title: "Playback" },
        { n: 2, title: "Library" },
        { n: 3, title: "Empty" },
      ],
      traps: [{ id: "backdrop", title: "Backdrop root", body: "Never fade it." }],
      items: [
        goal("one-device", "One device", { phase: "later", body: "Only one plays.", detail: "docs/one-device.md" }),
        goal("profiles", "Audio profiles", { phase: "now", status: "partial" }),
        goal("snapshots", "Queue snapshots", { phase: "later" }),
        goal("playlists", "Smart playlists", { section: 2, body: "Caps.\nTemplates." }),
      ],
      suggestions: [
        { id: "dark-mode", title: "Dark mode", body: "Asked twice.", created: "2026-10-12" },
        { id: "offline", title: "Offline cache", section: 2, created: "2026-10-12" },
      ],
    },
    beta: { ...base, id: "beta", path: "E:/work/beta", sections: [{ n: 1, title: "Core" }], items: [goal("beta-thing", "Beta thing")] },
    broken: { ...base, id: "broken", path: "E:/work/broken", sections: [], items: [], error: "goals.json: phase is invalid" },
  };
};

const summary = (p: Project): ProjectSummary => {
  const open = p.items.filter((g) => g.status === "planned" || g.status === "partial");
  const brief = (phase: string) => open.filter((g) => g.phase === phase).map(({ id, title }) => ({ id, title }));
  return { id: p.id, path: p.path, open: open.length, done: 0, working: 0, maybe: 0, now: brief("now"), next: brief("next"), recent: [], error: p.error };
};

/** Just enough of the server's ops for these tests. */
function apply(p: Project, op: Op) {
  const drop = <T extends { id: string }>(list: T[], id: string) => list.filter((x) => x.id !== id);
  if (op.op === "delete") p.items = drop(p.items, op.id);
  else if (op.op === "add") p.items.push(goal(op.id!, op.title, { phase: op.phase, section: op.section }));
  else if (op.op === "move" && op.before) {
    const moved = p.items.find((g) => g.id === op.id)!;
    p.items = drop(p.items, op.id);
    p.items.splice(p.items.findIndex((g) => g.id === op.before), 0, moved);
  } else if (op.op === "move") {
    const moved = p.items.find((g) => g.id === op.id)!;
    p.items = drop(p.items, op.id);
    p.items.splice(op.after ? p.items.findIndex((g) => g.id === op.after) + 1 : p.items.length, 0, moved);
  } else if (op.op === "edit") Object.assign(p.items.find((g) => g.id === op.id)!, { ...(op.phase && { phase: op.phase }), ...(op.status && { status: op.status }) });
  else if (op.op === "suggestionPromote") {
    const s = p.suggestions.find((x) => x.id === op.id)!;
    p.suggestions = drop(p.suggestions, op.id);
    p.items.push(goal(s.id, s.title, { phase: op.phase, section: op.section ?? s.section }));
  } else if (op.op === "trapAdd") p.traps.splice(op.at ?? p.traps.length, 0, { id: op.id ?? "new", title: op.title, body: op.body });
  else if (op.op === "trapDelete") p.traps = drop(p.traps, op.id);
  else if (op.op === "suggestionDelete") p.suggestions = p.suggestions.filter((s) => !(op.ids ?? [op.id]).includes(s.id));
}

let state: Record<string, Project>;
let requests: { method: string; path: string; body?: unknown; headers?: unknown }[];
let refuse: { error: string; details?: string[] } | null;
let events: { url: string; listeners: Map<string, (e: { data: string }) => void> }[];

const emit = (type: string, data: unknown) => act(async () => events.at(-1)!.listeners.get(type)!({ data: JSON.stringify(data) }));
const list = () => ({ projects: Object.values(state).map(summary) });
const writes = () => requests.filter((r) => r.method !== "GET");
const ops = () => writes().map((r) => r.body);

async function server(url: string, init?: RequestInit): Promise<Response> {
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  requests.push({ method, path: url, body, headers: init?.headers });
  const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  if (url === "/api/projects") return reply(list());
  const [id, action, arg] = url.replace("/api/projects/", "").split("/");
  const p = state[id];
  if (!p) return reply({ error: "not found" }, 404);
  if (action === "detail") return arg === "one-device" ? reply({ path: "docs/one-device.md", text: "The long plan." }) : reply({ error: "no detail file" }, 404);
  if (method !== "GET" && refuse) return reply(refuse, 400);
  if (method === "DELETE") {
    delete state[id];
    return reply({ id });
  }
  if (action === "rename") {
    state = Object.fromEntries(Object.entries(state).map(([k, v]) => (k === id ? [body.to, { ...v, id: body.to }] : [k, v])));
    return reply({ id: body.to, updated: [], failed: [] });
  }
  if (action === "ops") apply(p, body);
  if (action === "suggestions") for (const { at, suggestion } of body.restore) p.suggestions.splice(at, 0, suggestion);
  return reply(p);
}

beforeEach(() => {
  state = projects();
  requests = [];
  refuse = null;
  events = [];
  useUpgo.setState({ projects: [], projectsState: "loading", details: {}, lastProject: null });
  vi.stubGlobal("fetch", vi.fn(server));
  vi.stubGlobal(
    "EventSource",
    class {
      listeners = new Map<string, (e: { data: string }) => void>();
      url: string;
      constructor(url: string) {
        this.url = url;
        events.push(this);
      }
      addEventListener(type: string, fn: (e: { data: string }) => void) {
        this.listeners.set(type, fn);
      }
      close() {}
    },
  );
});

const Where = () => <output data-testid="at">{useLocation().pathname}</output>;
const at = () => screen.getByTestId("at").textContent;
const nav = () => within(screen.getByRole("navigation", { name: "Projects" }));
const titles = () => [...document.querySelector(".upgoGoals")!.querySelectorAll(".upgoGoal__title")].map((e) => e.textContent);

async function open(path = "/", heading = "alpha") {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <Where />
    </MemoryRouter>,
  );
  await screen.findByRole("heading", { level: 2, name: heading });
  return user;
}

type User = Awaited<ReturnType<typeof open>>;

async function menu(user: User, name: string, ...picks: string[]) {
  await user.click(screen.getByRole("button", { name }));
  for (const pick of picks) await user.click(await screen.findByRole("menuitem", { name: pick }));
}

async function projectMenu(user: User, name: RegExp, pick: string) {
  fireEvent.contextMenu(nav().getByRole("link", { name }), { clientX: 40, clientY: 40 });
  await user.click(await screen.findByRole("menuitem", { name: pick }));
}

test("/ and unknown paths open a project, a project's link opens that one and is remembered", async () => {
  await open("/nope/x");
  expect(at()).toBe("/p/alpha");
  expect(screen.getByRole("link", { name: "Skip to content" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1, name: "upgo" })).toHaveClass("sr-only");
  // No sidebar, so no menu button either.
  expect(screen.queryByRole("button", { name: "Open menu" })).toBeNull();
  expect(document.querySelector(".beyAppShell__bar")).toBeNull();
  fireEvent.click(nav().getByRole("link", { name: /beta/ }));
  await screen.findByRole("heading", { level: 2, name: "beta" });
  expect(at()).toBe("/p/beta");
  expect(localStorage.getItem("upgo:project")).toBe("beta");
});

test.each([
  ["beta", "beta"],
  ["@tour", "alpha"],
])("last project %s opens %s", async (lastProject, shown) => {
  useUpgo.setState({ lastProject });
  await open("/", shown);
  expect(at()).toBe(`/p/${shown}`);
});

test("on a phone / shows the list with no top bar, a project has a way back", async () => {
  vi.stubGlobal("matchMedia", mediaAt(390));
  render(
    <MemoryRouter>
      <App />
      <Where />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("link", { name: /beta/ }));
  await screen.findByRole("heading", { level: 2, name: "beta" });
  expect(document.querySelector(".beyAppShell__bar")).toBeNull();
  fireEvent.click(screen.getByRole("link", { name: "Projects" }));
  expect(at()).toBe("/p");
});

test("a favourite goes on top and is kept under the old dashboard's key", async () => {
  localStorage.setItem("upgo:favorites", '["broken"]');
  const user = await open("/p/alpha");
  const order = () => nav().getAllByRole("link").slice(1).map((a) => a.getAttribute("href"));
  expect(order()).toEqual(["/p/broken", "/p/alpha", "/p/beta"]);
  await projectMenu(user, /beta/, "Add to favorites");
  expect(localStorage.getItem("upgo:favorites")).toBe('["broken","beta"]');
  expect(order()).toEqual(["/p/beta", "/p/broken", "/p/alpha"]);
  await projectMenu(user, /broken/, "Remove from favorites");
  expect(localStorage.getItem("upgo:favorites")).toBe('["beta"]');
});

test("unregistering asks first, then drops the project and its favourite", async () => {
  localStorage.setItem("upgo:favorites", '["alpha"]');
  const user = await open("/p/alpha");
  await projectMenu(user, /alpha/, "Unregister");
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
  expect(writes()).toEqual([]);
  await projectMenu(user, /alpha/, "Unregister");
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Unregister" }));
  await screen.findByRole("heading", { level: 2, name: "beta" });
  expect(writes()).toMatchObject([{ method: "DELETE", path: "/api/projects/alpha", headers: { "X-Upgo": "1" } }]);
  expect(localStorage.getItem("upgo:favorites")).toBe("[]");
});

test("renaming sends a slug and the open page and favourite follow the new id", async () => {
  localStorage.setItem("upgo:favorites", '["alpha"]');
  const user = await open("/p/alpha");
  await projectMenu(user, /alpha/, "Rename");
  const input = await screen.findByRole("textbox", { name: /New id/ });
  await user.clear(input);
  await user.type(input, "Alpha Two{Enter}");
  await waitFor(() => expect(at()).toBe("/p/alpha-two"));
  expect(writes()).toMatchObject([{ path: "/api/projects/alpha/rename", body: { to: "alpha-two" }, headers: { "X-Upgo": "1" } }]);
  expect(localStorage.getItem("upgo:favorites")).toBe('["alpha-two"]');
});

test("copies: a project's Now goals, one goal, and a Shift-click range in file order", async () => {
  const user = await open("/p/alpha");
  await projectMenu(user, /alpha/, "Copy Now goals for an agent");
  await waitFor(async () => expect(await navigator.clipboard.readText()).toBe("profiles: Audio profiles"));
  await menu(user, "Actions for Queue snapshots", "Copy for agent");
  await waitFor(async () => expect(await navigator.clipboard.readText()).toBe("snapshots: Queue snapshots"));

  await user.click(screen.getByRole("button", { name: "Select Smart playlists" }));
  fireEvent.click(screen.getByRole("button", { name: "Select Queue snapshots" }), { shiftKey: true });
  expect(screen.getByText("2 selected")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Copy for agent" }));
  await waitFor(async () => expect(await navigator.clipboard.readText()).toBe("snapshots: Queue snapshots\n\nplaylists: Smart playlists\nCaps.\nTemplates."));
});

test("a deleted goal comes back in its place from the notice's Undo", async () => {
  const user = await open("/p/alpha");
  await menu(user, "Actions for Audio profiles", "Delete");
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  await user.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() => expect(ops()).toMatchObject([{ op: "delete", id: "profiles" }, { op: "add", id: "profiles", status: "partial" }, { op: "move", id: "profiles", before: "snapshots" }]));
  await waitFor(() => expect(titles()).toEqual(["One device", "Audio profiles", "Queue snapshots", "Smart playlists"]));
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

test("a refused change rolls back and the notice says why, details included", async () => {
  const user = await open("/p/alpha");
  refuse = { error: "invalid file", details: ["phase: unknown"] };
  await menu(user, "Actions for Audio profiles", "Start");
  await waitFor(() => expect(document.querySelector(".upgoIsland")).toHaveTextContent("Not saved: invalid file: phase: unknown"));
  await user.click(screen.getByRole("button", { name: "Actions for Audio profiles" }));
  expect(await screen.findByRole("menuitem", { name: "Start" })).toBeInTheDocument();
});

test("Move down passes only the neighbours the filter shows", async () => {
  const user = await open("/p/alpha");
  await user.click(screen.getByRole("button", { name: "Phase" }));
  await user.click(await screen.findByRole("menuitemcheckbox", { name: "Later" }));
  await user.keyboard("{Escape}");
  expect(titles()).toEqual(["One device", "Queue snapshots"]);
  await menu(user, "Actions for One device", "Move down");
  await waitFor(() => expect(ops()).toEqual([{ op: "move", id: "one-device", after: "snapshots" }]));
});

test("sections: rename, move and delete only when empty", async () => {
  const user = await open("/p/alpha");
  await menu(user, "Actions for section Library", "Rename");
  const input = await screen.findByRole("textbox", { name: /Name/ });
  await user.clear(input);
  await user.type(input, "Content{Enter}");
  await waitFor(() => expect(ops()).toEqual([{ op: "sectionRename", n: 2, title: "Content" }]));
  await menu(user, "Actions for section Playback", "Move down");
  await waitFor(() => expect(ops()[1]).toEqual({ op: "sectionMove", n: 1, before: 3 }));
  await user.click(screen.getByRole("button", { name: "Actions for section Playback" }));
  expect(await screen.findByRole("menuitem", { name: "Delete (move its goals out first)" })).toHaveAttribute("aria-disabled", "true");
  await user.keyboard("{Escape}");
  await menu(user, "Actions for section Empty", "Delete section");
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete section" }));
  await waitFor(() => expect(ops()[2]).toEqual({ op: "sectionDelete", n: 3 }));
});

test("traps are folded, and can be added and deleted", async () => {
  const user = await open("/p/alpha");
  const fold = screen.getByRole("button", { name: /^Traps/ });
  expect(fold).toHaveAttribute("aria-expanded", "false");
  await user.click(fold);
  expect(fold).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("Never fade it.")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Add trap" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByRole("textbox", { name: /Title/ }), "Hot reload lies");
  await user.click(dialog.getByRole("button", { name: "Add trap" }));
  expect(await screen.findByText("Hot reload lies")).toBeInTheDocument();
  await menu(user, "Actions for Backdrop root", "Delete trap");
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete trap" }));
  await waitFor(() => expect(screen.queryByText("Never fade it.")).toBeNull());
  expect(ops()).toMatchObject([{ op: "trapAdd", title: "Hot reload lies" }, { op: "trapDelete", id: "backdrop" }]);
});

test("a deleted suggestion comes back at its old place", async () => {
  const user = await open("/p/alpha");
  await user.click(screen.getByRole("tab", { name: /Suggestions/ }));
  await menu(user, "Actions for Dark mode", "Delete");
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  await user.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() => expect(writes().at(-1)).toMatchObject({ path: "/api/projects/alpha/suggestions/restore", body: { restore: [{ at: 0, suggestion: { id: "dark-mode" } }] }, headers: { "X-Upgo": "1" } }));
  expect(await screen.findByRole("button", { name: "Dark mode" })).toBeInTheDocument();
});

test("a goal's panel loads its detail file", async () => {
  const user = await open("/p/alpha");
  await user.click(screen.getByRole("button", { name: "One device" }));
  expect(await screen.findByText("Only one plays.")).toBeInTheDocument();
  expect(await screen.findByText("The long plan.")).toBeInTheDocument();
});

test("the stream updates the list and reloads only an open project", async () => {
  await open("/p/alpha");
  expect(events.at(-1)!.url).toBe("/api/events");
  state.gamma = { ...state.beta, id: "gamma", path: "E:/work/gamma" };
  await emit("projects", list());
  expect(nav().getByRole("link", { name: /gamma/ })).toBeInTheDocument();
  state.alpha = { ...state.alpha, items: [...state.alpha.items, goal("new", "Added by an agent")] };
  requests = [];
  await emit("project", { id: "beta" });
  expect(requests).toEqual([]);
  await emit("project", { id: "alpha" });
  expect(await screen.findByText("Added by an agent")).toBeInTheDocument();
});

test("a project that cannot be read says why, in the list too", async () => {
  await open("/p/broken", "broken");
  expect(nav().getByText("Could not be read: goals.json: phase is invalid")).toBeInTheDocument();
  expect(screen.getByText("upgo could not read this project: goals.json: phase is invalid")).toBeInTheDocument();
});

test("without projects it says how to add one", async () => {
  state = {};
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
  expect(await screen.findByText("No upgo projects yet")).toBeInTheDocument();
});

const rightClick = async (user: User, el: Element, pick: string) => {
  fireEvent.contextMenu(el, { clientX: 40, clientY: 40 });
  await user.click(await screen.findByRole("menuitem", { name: pick }));
};
const undo = async (user: User) => user.click(await screen.findByRole("button", { name: "Undo" }));
const island = () => document.querySelector(".upgoIsland");

test("a related goal opens in this project or its own, and an unknown one says so", async () => {
  state.alpha.items[0].related = ["alpha:playlists", "beta:beta-thing", "gone:x", "alpha:nope"];
  const user = await open("/p/alpha");
  const pick = async (ref: string) => {
    if (!screen.queryByRole("button", { name: ref })) await user.click(screen.getByRole("button", { name: "One device" }));
    await user.click(await screen.findByRole("button", { name: ref }));
  };
  await pick("gone:x");
  await waitFor(() => expect(island()).toHaveTextContent("Project gone is not registered"));
  await pick("alpha:nope");
  await waitFor(() => expect(island()).toHaveTextContent("No goal nope in alpha"));
  await pick("alpha:playlists");
  expect(await screen.findByRole("dialog", { name: "Smart playlists" })).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await pick("beta:beta-thing");
  expect(await screen.findByRole("dialog", { name: "Beta thing" })).toBeInTheDocument();
  expect(at()).toBe("/p/beta");
});

test("an archived goal opens read-only", async () => {
  state.alpha.archived = [goal("old", "Old goal", { status: "done", body: "Long **gone**." })];
  state.alpha.items[0].related = ["alpha:old"];
  const user = await open("/p/alpha");
  await user.click(screen.getByRole("button", { name: "One device" }));
  await user.click(await screen.findByRole("button", { name: "alpha:old" }));
  const panel = within(await screen.findByRole("dialog", { name: "Old goal" }));
  expect(panel.getByText("gone").tagName).toBe("STRONG");
  expect(panel.queryByRole("button", { name: "Edit" })).toBeNull();
});

test("an archived goal opens as itself when a live goal took its id", async () => {
  state.alpha.archived = [goal("profiles", "First profiles", { status: "done", body: "Done long ago." })];
  const user = await open("/p/alpha");
  await user.click(screen.getByRole("button", { name: "Show done and dropped" }));
  await user.click(await screen.findByRole("button", { name: "First profiles" }));
  const panel = within(await screen.findByRole("dialog", { name: "First profiles" }));
  expect(panel.getByText("Done long ago.")).toBeInTheDocument();
  expect(panel.queryByRole("button", { name: "Edit" })).toBeNull();
});

test("an editor stays open while it saves", async () => {
  const user = await open("/p/alpha");
  await menu(user, "Actions for Audio profiles", "Edit");
  await user.type(await screen.findByRole("textbox", { name: /^Title/ }), "!");
  let answer = () => {};
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => new Promise<Response>((ok) => (answer = () => ok(server(url, init)))));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.keyboard("{Escape}");
  expect(document.querySelector(".beyDialog")).not.toHaveClass("beyDialog--closing");
  await act(async () => answer());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("Alt+Down moves the focused goal, keeps focus and can be undone; at the end nothing happens", async () => {
  const user = await open("/p/alpha");
  const title = () => screen.getByRole("button", { name: "One device" });
  title().focus();
  fireEvent.keyDown(title(), { key: "ArrowUp", altKey: true });
  fireEvent.keyDown(title(), { key: "ArrowDown", altKey: true });
  await waitFor(() => expect(ops()).toEqual([{ op: "move", id: "one-device", after: "profiles" }]));
  expect(titles().slice(0, 2)).toEqual(["Audio profiles", "One device"]);
  expect(title()).toHaveFocus();
  await undo(user);
  await waitFor(() => expect(ops().at(-1)).toEqual({ op: "move", id: "one-device", before: "profiles" }));
});

test("right-click opens a goal's, a section's and a suggestion's menu", async () => {
  const user = await open("/p/alpha");
  await rightClick(user, screen.getByRole("button", { name: "Queue snapshots" }), "Start");
  await waitFor(() => expect(ops()).toEqual([{ op: "start", id: "snapshots" }]));
  await rightClick(user, screen.getByRole("button", { name: /^2\s*Library$/ }), "Move up");
  await waitFor(() => expect(ops().at(-1)).toEqual({ op: "sectionMove", n: 2, before: 1 }));
  await user.click(screen.getByRole("tab", { name: /Suggestions/ }));
  await rightClick(user, screen.getByRole("button", { name: "Dark mode" }), "Copy for agent");
  await waitFor(async () => expect(await navigator.clipboard.readText()).toBe("dark-mode: Dark mode\nAsked twice."));
});

test("the header's star and Copy path", async () => {
  const user = await open("/p/alpha");
  await user.click(screen.getByRole("button", { name: "Favorite" }));
  expect(localStorage.getItem("upgo:favorites")).toBe('["alpha"]');
  expect(screen.getByRole("button", { name: "Favorite" })).toHaveAttribute("aria-pressed", "true");
  await projectMenu(user, /beta/, "Copy path");
  await waitFor(async () => expect(await navigator.clipboard.readText()).toBe("E:/work/beta"));
  await projectMenu(user, /beta/, "Open");
  await waitFor(() => expect(at()).toBe("/p/beta"));
});

test("a preset fills in the drop reason", async () => {
  const user = await open("/p/alpha");
  await menu(user, "Actions for Audio profiles", "Drop");
  await user.click(await screen.findByRole("button", { name: "Out of scope" }));
  await user.click(screen.getByRole("button", { name: "Drop goal" }));
  await waitFor(() => expect(ops()).toEqual([{ op: "drop", id: "profiles", reason: "Out of scope" }]));
  await undo(user);
  await waitFor(() => expect(ops().at(-1)).toEqual({ op: "edit", id: "profiles", status: "partial", clear: ["note"] }));
});

test("a deleted trap comes back with its id and place", async () => {
  const user = await open("/p/alpha");
  await user.click(screen.getByRole("button", { name: /^Traps/ }));
  await menu(user, "Actions for Backdrop root", "Delete trap");
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete trap" }));
  await undo(user);
  await waitFor(() => expect(ops().at(-1)).toEqual({ op: "trapAdd", id: "backdrop", title: "Backdrop root", body: "Never fade it.", at: 0 }));
});

test("with nothing in Now the first Next goals can move up", async () => {
  const user = await open("/p/beta", "beta");
  expect(screen.getByText("Nothing in Now. Up next:")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Move Beta thing to Now" }));
  await waitFor(() => expect(ops()).toEqual([{ op: "edit", id: "beta-thing", phase: "now" }]));
  await waitFor(() => expect(document.querySelector('[data-goal="beta-thing"]')).toHaveFocus());
});

test("a suggestion is read in full and shows the dropped goal it repeats", async () => {
  state.alpha.items.push(goal("dark", "Dark mode", { status: "dropped", note: "Too much work" }));
  const user = await open("/p/alpha");
  await user.click(screen.getByRole("tab", { name: /Suggestions/ }));
  expect(screen.getByText("Dropped before: Dark mode")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Dark mode" }));
  const panel = within(await screen.findByRole("dialog", { name: "Dark mode" }));
  expect(panel.getByText("Asked twice.")).toBeInTheDocument();
  expect(panel.getByText("Too much work")).toBeInTheDocument();
  await user.click(panel.getByRole("button", { name: "Open goal" }));
  expect(await screen.findByText("dark", { selector: ".beySheet .upgoMono" })).toBeInTheDocument();
});

test("promoting: straight into a phase with Undo, or through the filled-in form", async () => {
  const user = await open("/p/alpha");
  await user.click(screen.getByRole("tab", { name: /Suggestions/ }));
  await user.click(screen.getByRole("button", { name: "Select Dark mode" }));
  await menu(user, "Actions for Offline cache", "Promote to goal", "Later");
  await waitFor(() => expect(ops()).toMatchObject([{ op: "suggestionPromote", id: "offline", phase: "later" }]));
  // Its row is gone with the menu button that had the focus: the next one takes it, and keeps its own check.
  await waitFor(() => expect(screen.getByRole("button", { name: "Dark mode" })).toHaveFocus());
  expect(screen.getByRole("button", { name: "Select Dark mode" })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "Select Dark mode" }));
  await undo(user);
  await waitFor(() => expect(writes().slice(1).map((w) => w.body)).toMatchObject([{ restore: [{ at: 1, suggestion: { id: "offline" } }] }, { op: "delete", id: "offline" }]));

  // Select both, edit each: saving one goes on to the next, cancelling stops.
  requests = [];
  await user.click(await screen.findByRole("button", { name: "Select all suggestions" }));
  await menu(user, "Adopt selected", "Edit, then promote");
  const title = await screen.findByRole("textbox", { name: /^Title/ });
  expect(title).toHaveValue("Dark mode");
  // The second one is edited elsewhere meanwhile.
  state.alpha.suggestions = state.alpha.suggestions.map((s) => (s.id === "offline" ? { ...s, title: "Offline for good" } : s));
  await user.type(title, " please");
  await user.click(screen.getByRole("button", { name: "Add goal" }));
  await waitFor(() => expect(ops()).toMatchObject([{ op: "add", title: "Dark mode please", body: "Asked twice.", section: 1, phase: "next" }, { op: "suggestionDelete", id: "dark-mode" }]));
  await waitFor(() => expect(screen.getByRole("textbox", { name: /^Title/ })).toHaveValue("Offline for good"));
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(ops()).toHaveLength(2);
  await waitFor(() => expect(document.activeElement).not.toBe(document.body));
});
