import type { UpgoItem } from "../../../src/core/api.ts";

export {
  UPGO_PHASES as PHASES,
  UPGO_POINTER_KEYS as POINTER_KEYS,
  UPGO_SIZES as SIZES,
  UPGO_STATUSES as STATUSES,
  type UpgoItem as Goal,
  type UpgoOp as Op,
  type UpgoPhase as Phase,
  type UpgoPointerKey as PointerKey,
  type UpgoPointers as Pointers,
  type UpgoProject as Project,
  type UpgoProjectSummary as ProjectSummary,
  type UpgoProjectsResponse as ProjectsResponse,
  type UpgoSection as Section,
  type UpgoSize as Size,
  type UpgoStatus as Status,
  type UpgoSuggestion as Suggestion,
  type UpgoTrap as Trap,
} from "../../../src/core/api.ts";

export const isOpen = (g: UpgoItem) => g.status === "planned" || g.status === "partial";
