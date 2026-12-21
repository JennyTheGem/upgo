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
