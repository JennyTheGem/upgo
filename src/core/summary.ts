import type { UpgoProjectSummary, UpgoSummaryItem } from "./api.ts"
import type { GoalsFile, Item } from "./schema.ts"
import { isOpenStatus, isWorking, type Phase } from "./vocab.ts"

// Done items per project the overview gets, newest first.
export const RECENT = 5

// Live plus archived items, minus exact copies an interrupted `upgo archive` left in both files.
export function withArchived<T extends object>(items: T[], archived: T[]): T[] {
    if (!archived.length) return items
    const live = new Set(items.map((i) => JSON.stringify(i)))
    return [...items, ...archived.filter((i) => !live.has(JSON.stringify(i)))]
}

// What the overview shows of one project. Archived items count as done only.
export function summarize(file: GoalsFile, archived: Item[] = [], now = new Date()): Omit<UpgoProjectSummary, "id" | "path" | "error"> {
    const open = file.items.filter((i) => isOpenStatus(i.status))
    const done = file.items.filter((i) => i.status === "done")
    const brief = (i: Item): UpgoSummaryItem => ({ id: i.id, title: i.title, ...(isWorking(i, now) && { working: true }) })
    const inPhase = (p: Phase) => open.filter((i) => i.phase === p).map(brief)
    return {
        ...(file.purpose !== undefined && { purpose: file.purpose }),
        open: open.length,
        done: withArchived(file.items, archived).filter((i) => i.status === "done").length,
        working: file.items.filter((i) => isWorking(i, now)).length,
        maybe: open.filter((i) => i.phase === "maybe").length,
        now: inPhase("now"),
        next: inPhase("next"),
        recent: done
            .sort((a, b) => b.updated.localeCompare(a.updated))
            .slice(0, RECENT)
            .map(({ id, title, updated }) => ({ id, title, updated })),
    }
}
