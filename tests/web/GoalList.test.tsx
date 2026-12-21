// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

import "./dom";
import { GoalList as List } from "../../web/src/upgo/GoalList";
import { GoalPanels } from "../../web/src/upgo/GoalPanels";
import type { Project } from "../../web/src/upgo/types";
import { PROMPTS, useUpgo } from "../../web/src/upgo/upgoStore";

const PROJECT: Project = {
  id: "p",
  path: "/p",
  sections: [{ n: 1, title: "Core" }],
  traps: [],
  items: [{ id: "a", section: 1, title: "Alpha goal", phase: "now", status: "planned", created: "2026-01-01", updated: "2026-01-01" }],
} as unknown as Project;

const TWO = {
  ...PROJECT,
  items: [...PROJECT.items, { id: "b", section: 1, title: "Beta goal", phase: "now", status: "planned", created: "2026-01-01", updated: "2026-01-01" }],
} as unknown as Project;

const GoalList = ({ project }: { project: Project }) => (
  <MemoryRouter>
    <GoalPanels project={project}>
      <List project={project} />
    </GoalPanels>
  </MemoryRouter>
);

const json = (body: unknown) => new Response(JSON.stringify(body));
const ops = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/ops")).map(([url, init]) => ({ url: String(url), method: init?.method, body: JSON.parse(init?.body as string) }));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  fetchMock = vi.fn(async () => json(PROJECT));
  vi.stubGlobal("fetch", fetchMock);
  await useUpgo.getState().loadProject("p");
  fetchMock.mockClear();
});

test("archived goals show read-only with the closed ones", async () => {
  const old = { ...PROJECT.items[0], id: "old", title: "Old goal", status: "done" };
  render(<GoalList project={{ ...PROJECT, archived: [old] } as Project} />);
  await screen.findByText("Alpha goal");
  expect(screen.queryByText("Old goal")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show done and dropped" }));
  expect(await screen.findByText("Old goal")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Select Old goal" })).toBeNull();
});

test("a section's name folds it and select-all skips its goals", async () => {
  render(<GoalList project={TWO} />);
  const fold = await screen.findByRole("button", { name: /^1\s*Core$/ });
  expect(fold.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(fold);
  expect(fold.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByText("Alpha goal")).toBeNull();
  expect(screen.queryByRole("button", { name: "Select all goals" })).toBeNull();
  // A click anywhere on the header row folds too, but not on its menu.
  fireEvent.click(fold.closest("header")!);
  expect(await screen.findByText("Alpha goal")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Actions for section Core" }));
  expect(fold.getAttribute("aria-expanded")).toBe("true");
});

test("a goal's title opens it in full: body, pointers and links", async () => {
  const goal = { ...PROJECT.items[0], body: "Why it matters", pointers: { files: ["web/a.ts"] }, related: ["p:b"] };
  render(<GoalList project={{ ...PROJECT, items: [goal] } as Project} />);
  fireEvent.click(await screen.findByRole("button", { name: "Alpha goal" }));
  expect(await screen.findByText("Why it matters")).toBeTruthy();
  expect(screen.getByText("web/a.ts")).toBeTruthy();
  expect(screen.getByText("p:b")).toBeTruthy();
  expect(ops(fetchMock)).toHaveLength(0);
});

test("a long list mounts only the rows near the view", async () => {
  const items = Array.from({ length: 200 }, (_, i) => ({ ...PROJECT.items[0], id: `g${i}`, title: `Goal ${i}` }));
  render(<GoalList project={{ ...PROJECT, items } as Project} />);
  expect(await screen.findByText("Goal 0")).toBeTruthy();
  expect(screen.queryByText("Goal 199")).toBeNull();
  expect(document.querySelectorAll(".upgoGoal").length).toBeLessThan(40);
});

test("a goal's check selects it and sends nothing", async () => {
  render(<GoalList project={PROJECT} />);
  const check = await screen.findByRole("button", { name: "Select Alpha goal" });
  fireEvent.click(check);
  expect(check.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("status").textContent).toBe("1 selected");
  expect(ops(fetchMock)).toHaveLength(0);
  fireEvent.click(check);
  expect(screen.queryByRole("status")).toBeNull();
});

test("Done in the bar sends one done per selected goal", async () => {
  render(<GoalList project={TWO} />);
  fireEvent.click(await screen.findByRole("button", { name: "Select all goals" }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(ops(fetchMock)).toHaveLength(2));
  expect(ops(fetchMock).map((o) => o.body)).toEqual([
    { op: "done", id: "a" },
    { op: "done", id: "b" },
  ]);
});

test("Copy as prompt puts the wrapper on top of the selected goals", async () => {
  const write = vi.fn(async () => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: write } });
  render(<GoalList project={TWO} />);
  fireEvent.click(await screen.findByRole("button", { name: "Select Alpha goal" }));
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Copy as prompt" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Plan" }));
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(write).toHaveBeenCalledWith(`${PROMPTS.plan}\n\na: Alpha goal`);
});

test("a narrow pane collapses the bar's text buttons to icons that keep their name", async () => {
  const { container } = render(<GoalList project={TWO} />);
  const select = await screen.findByRole("button", { name: "Select Alpha goal" });
  Object.defineProperty(container.querySelector(".upgoGoals"), "clientWidth", { value: 320 });
  fireEvent.click(select);
  const copy = screen.getByRole("button", { name: "Copy for agent" });
  expect(copy.className).toContain("beyBtn--collapsed");
  expect(screen.getByRole("button", { name: "Done" }).className).toContain("beyBtn--collapsed");
});

test("Drop needs a reason before anything is sent", async () => {
  render(<GoalList project={PROJECT} />);
  fireEvent.click(await screen.findByRole("button", { name: "Actions for Alpha goal" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Drop" }));

  const submit = await screen.findByRole("button", { name: "Drop goal" });
  fireEvent.click(submit);
  expect(await screen.findByText("Give a reason. It stays with the goal.")).toBeTruthy();
  expect(ops(fetchMock)).toHaveLength(0);

  fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), { target: { value: "  out of scope " } });
  fireEvent.click(screen.getByRole("button", { name: "Drop goal" }));
  await waitFor(() => expect(ops(fetchMock)).toHaveLength(1));
  expect(ops(fetchMock)[0].body).toEqual({ op: "drop", id: "a", reason: "out of scope" });
});

test("a dropped goal moves after the goal above it, or into the section whose heading is above", async () => {
  const project = { ...TWO, sections: [...TWO.sections, { n: 2, title: "Later" }] } as unknown as Project;
  fetchMock.mockImplementation(async () => json(project));
  render(<GoalList project={project} />);
  const row = (title: string) => screen.getByText(title).closest("li")!;
  const carry = (title: string, ...keys: string[]) => {
    const li = row(title);
    li.focus();
    for (const key of [" ", ...keys, " "]) fireEvent.keyDown(li, { key });
  };

  carry("Alpha goal", "ArrowDown");
  await waitFor(() => expect(ops(fetchMock).at(-1)?.body).toMatchObject({ op: "move", id: "a", after: "b" }));

  carry("Beta goal", "ArrowDown");
  await waitFor(() => expect(ops(fetchMock).at(-1)?.body).toMatchObject({ op: "move", id: "b", section: 2 }));
});

test("a pointer edit that fails after the clear puts the old pointers back", async () => {
  const goal = { ...PROJECT.items[0], pointers: { files: ["a.ts"], how: ["run it"] } };
  const project = { ...PROJECT, items: [goal] } as Project;
  let n = 0;
  fetchMock.mockImplementation(async (url: string) => (String(url).endsWith("/ops") && ++n === 2 ? new Response(JSON.stringify({ error: "bad line" }), { status: 400 }) : json(project)));
  render(<GoalList project={project} />);
  fireEvent.click(screen.getByRole("button", { name: "Actions for Alpha goal" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
  fireEvent.change(await screen.findByRole("textbox", { name: "Pointers" }), { target: { value: "files: b.ts" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(ops(fetchMock)).toHaveLength(3));
  expect(ops(fetchMock).map((o) => o.body)).toEqual([
    { op: "edit", id: "a", clear: ["pointers"] },
    { op: "edit", id: "a", pointers: { files: ["b.ts"] } },
    { op: "edit", id: "a", pointers: { files: ["a.ts"], how: ["run it"] } },
  ]);
  expect(await screen.findByText(/bad line/)).toBeTruthy();
});

test("the editor saves a goal whose stored scope and detail break today's rules, and sends only the change", async () => {
  const odd = { ...PROJECT.items[0], scope: ["src/a file.ts"], detail: "docs/a.json" };
  render(<GoalList project={{ ...PROJECT, items: [odd] } as Project} />);
  fireEvent.click(await screen.findByRole("button", { name: "Actions for Alpha goal" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
  fireEvent.change(await screen.findByRole("textbox", { name: /^Title/ }), { target: { value: "New title" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(ops(fetchMock).map((o) => o.body)).toEqual([{ op: "edit", id: "a", title: "New title" }]));
});
