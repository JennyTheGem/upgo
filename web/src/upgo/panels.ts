import { createContext, useContext } from "react";

import type { EditorTarget } from "./GoalEditor";
import type { Goal } from "./types";

export interface Panels {
  /** Opens a goal read in full, by its id or as an archived goal (its id may be in use again). False when there is none. */
  view: (goal: string | Goal) => boolean;
  /** Opens the editor on a goal, or on a new goal in a section. */
  edit: (target: EditorTarget) => void;
}

export const PanelsContext = createContext<Panels | null>(null);

/** The project page's goal panels, from <GoalPanels>. */
export function useGoalPanels(): Panels {
  const panels = useContext(PanelsContext);
  if (!panels) throw new Error("useGoalPanels needs <GoalPanels> around it.");
  return panels;
}
