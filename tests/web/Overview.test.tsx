// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { expect, test } from "vitest";

import "./dom";
import { GoalPanels } from "../../web/src/upgo/GoalPanels";
import { Overview } from "../../web/src/upgo/Overview";
import type { Project, ProjectSummary } from "../../web/src/upgo/types";

const summary = (id: string, extra: Partial<ProjectSummary> = {}): ProjectSummary => ({
  id,
  path: `/code/${id}`,
  open: 2,
  done: 1,
  working: 0,
  maybe: 0,
  now: [],
  next: [],
  recent: [],
  ...extra,
});

function Where() {
  const location = useLocation();
  return <p>{`at ${location.pathname} ${JSON.stringify(location.state)}`}</p>;
}

const ALPHA = {
  id: "alpha",
  path: "/code/alpha",
  sections: [{ n: 1, title: "Core" }],
  traps: [],
  items: [{ id: "ship", section: 1, title: "Ship it", body: "Out the door", phase: "now", status: "planned", working: true, created: "2026-01-01", updated: "2026-01-01" }],
  archived: [],
  suggestions: [],
} as unknown as Project;

test("the overview tables every project and opens a goal in progress in its project, once", async () => {
  const projects = [
    summary("alpha", { working: 1, now: [{ id: "ship", title: "Ship it", working: true }], recent: [{ id: "old", title: "Old one", updated: "2026-12-01" }] }),
    summary("beta", { now: [{ id: "plan", title: "Plan it" }], recent: [{ id: "new", title: "New one", updated: "2026-12-09" }] }),
  ];
  render(
    <MemoryRouter initialEntries={["/p/_overview"]}>
      <Routes>
        <Route path="/p/_overview" element={<Overview projects={projects} />} />
        <Route
          path="/p/:project"
          element={
            <GoalPanels project={ALPHA}>
              <Where />
            </GoalPanels>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByRole("table", { name: "Projects" }).querySelectorAll("tbody tr")).toHaveLength(2);
  // Done goals stay off the overview.
  expect(screen.queryByText("New one")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Ship it" }));
  // The project opens the goal in its panel, then forgets the ask so a reload or Back does not open it again.
  expect(await screen.findByText("Out the door")).toBeTruthy();
  expect(screen.getByText("at /p/alpha null")).toBeTruthy();
});
