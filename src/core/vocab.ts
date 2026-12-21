// Zod-free vocabulary, so the dashboard can import it without bundling the schema.

export const PHASES = ["now", "next", "later", "wayLater", "maybe"] as const
export const STATUSES = ["planned", "partial", "done", "dropped"] as const
export const OPEN_STATUSES = ["planned", "partial"] as const
export const SIZES = ["S", "M", "L"] as const
export const POINTER_KEYS = ["files", "seam", "depends", "trap", "how", "check", "options", "where"] as const

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export type Phase = (typeof PHASES)[number]
export type Status = (typeof STATUSES)[number]
export type Size = (typeof SIZES)[number]
export type PointerKey = (typeof POINTER_KEYS)[number]

export const PHASE_LABEL: Record<Phase, string> = {
    now: "now",
    next: "next",
    later: "later",
    wayLater: "way later",
    maybe: "maybe",
}

export const isOpenStatus = (status: Status) => (OPEN_STATUSES as readonly string[]).includes(status)

// Hours a working mark lasts unless `upgo start` renews it, so a crashed agent's mark frees up.
export const WORKING_HOURS = 12

// A mark counts from its start time; an old `true` mark from local midnight of its `updated` day, as `today()` writes it.
export function isWorking(item: { working?: true | string; updated: string }, now = new Date()): boolean {
    if (!item.working) return false
    return now.getTime() - Date.parse(item.working === true ? `${item.updated}T00:00` : item.working) < WORKING_HOURS * 3_600_000
}
