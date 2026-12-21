// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import "./dom";
import { GoalRow } from "../../web/src/upgo/GoalRow";
import type { Goal } from "../../web/src/upgo/types";

// Badge renders once per row render, so its calls count the row's renders.
const badge = vi.hoisted(() => vi.fn());
vi.mock("../../web/src/components/beyond/primitives/badge", () => ({ default: (p: { children?: unknown }) => (badge(), <span>{p.children as string}</span>) }));

type Props = Parameters<typeof GoalRow>[0];
const goal = { id: "a", section: 1, title: "Alpha", phase: "now", status: "planned", created: "2026-01-01", updated: "2026-01-01" } as unknown as Goal;
const base: Props = { goal, sections: [], canUp: false, canDown: false, selected: false, onSelect: vi.fn(), onAction: vi.fn() };

function badges(first: Props, second: Props) {
  badge.mockClear();
  const { rerender } = render(<GoalRow {...first} />);
  const once = badge.mock.calls.length;
  rerender(<GoalRow {...second} />);
  return badge.mock.calls.length / once;
}

test("a row skips re-rendering when its props are the same", () => {
  expect(badges(base, { ...base })).toBe(1);
});

test("a row re-renders when something it shows changes", () => {
  expect(badges(base, { ...base, selected: true })).toBe(2);
});
