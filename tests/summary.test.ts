import type { GoalsFile, Item } from "../src/core/schema.ts"
import { RECENT, summarize } from "../src/core/summary.ts"
import { D } from "./helpers.ts"

const at = (id: string, rest: Partial<Item> = {}): Item => ({ id, section: 1, title: id.toUpperCase(), phase: "later", status: "planned", created: D, updated: D, ...rest })
const file = (items: Item[], purpose?: string): GoalsFile => ({ version: 1, project: "p", purpose, sections: [], traps: [], items })

describe("summarize", () => {
    it("counts open, done and maybe, and lists now, next and the latest done items", () => {
        const items = [
            at("a", { status: "done", updated: "2026-01-01", note: "old" }),
            at("b", { phase: "next", size: "S", status: "partial" }),
            at("c", { status: "done", updated: "2026-02-01" }),
            at("d", { phase: "now" }),
            at("e", { phase: "maybe" }),
            at("f", { phase: "now", status: "dropped", note: "no" }),
            ...Array.from({ length: 6 }, (_, n) => at(`g${n}`, { status: "done", updated: "2025-01-01" })),
        ]
        const s = summarize(file(items, "aim"))
        expect(s).toMatchObject({ purpose: "aim", open: 3, done: 8, working: 0, maybe: 1, now: [{ id: "d", title: "D" }], next: [{ id: "b", title: "B" }] })
        expect(s.recent).toHaveLength(RECENT)
        expect(s.recent.map((r) => r.id)).toEqual(["c", "a", "g0", "g1", "g2"])
        expect(s.recent[1]).toEqual({ id: "a", title: "A", updated: "2026-01-01" })
        expect(summarize(file([]))).toEqual({ open: 0, done: 0, working: 0, maybe: 0, now: [], next: [], recent: [] })
    })

    it("counts archived goals as done, but not a copy still in both files", () => {
        const done = at("a", { status: "done" })
        const old = at("old", { status: "done", updated: "2020-01-01" })
        expect(summarize(file([done, at("b")]), [done, old])).toMatchObject({ open: 1, done: 2, recent: [{ id: "a" }] })
    })

    it("shows a working mark only while it counts", () => {
        const items = [at("a", { phase: "now", working: "2026-10-12T08:00:00Z" }), at("b", { phase: "now", working: "2026-10-11T08:00:00Z" })]
        const s = summarize(file(items), [], new Date("2026-10-12T09:00:00Z"))
        expect([s.working, s.now]).toEqual([1, [{ id: "a", title: "A", working: true }, { id: "b", title: "B" }]])
    })
})
