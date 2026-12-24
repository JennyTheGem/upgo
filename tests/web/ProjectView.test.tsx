// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";

import "./dom";
import { ProjectView } from "../../web/src/upgo/ProjectView";
import type { Project } from "../../web/src/upgo/types";
import { useUpgo } from "../../web/src/upgo/upgoStore";

const PROJECT = {
  id: "p",
  path: "/p",
  sections: [{ n: 1, title: "Core" }],
  traps: [],
  items: [{ id: "a", section: 1, title: "Alpha goal", phase: "now", status: "planned", created: "2026-01-01", updated: "2026-01-01" }],
  archived: [],
  suggestions: [],
} as unknown as Project;

test("the Map and Progress panels mount only once their tab is open", async () => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(PROJECT)));
  await useUpgo.getState().loadProject("p");
  const { container } = render(
    <MemoryRouter>
      <ProjectView id="p" />
    </MemoryRouter>,
  );
  const map = () => container.querySelector(".upgoMap");
  const charts = () => container.querySelector(".upgoBurnUp, .upgoDoneMap");
  expect(map()).toBeNull();
  expect(charts()).toBeNull();

  fireEvent.click(screen.getByRole("tab", { name: "Map" }));
  expect(map()).not.toBeNull();
  expect(charts()).toBeNull();

  fireEvent.click(screen.getByRole("tab", { name: "Progress" }));
  expect(charts()).not.toBeNull();
});

test("the phase bar holds up past 100 goals and leaves maybes to the legend", async () => {
  const many = (n: number, phase: string, status: string) =>
    Array.from({ length: n }, (_, i) => ({ ...PROJECT.items[0], id: `${phase}-${status}-${i}`, phase, status }));
  const big = { ...PROJECT, id: "big", items: [...many(150, "now", "done"), ...many(50, "next", "planned"), ...many(20, "maybe", "planned")] };
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(big)));
  await useUpgo.getState().loadProject("big");
  const { container } = render(
    <MemoryRouter>
      <ProjectView id="big" />
    </MemoryRouter>,
  );
  const grow = [...container.querySelectorAll<HTMLElement>(".upgoProgress .beyProgress__part")].map((x) => Number(x.style.flexGrow));
  expect(grow).toEqual([0.75, 0.25]);
  expect(container.querySelector(".upgoProgress")).toHaveTextContent("75% done, 50 open");
  expect(container.querySelector(".upgoProgress .beyProgress__legend")).toHaveTextContent("20 Maybe");
});
