import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { UpgoOp } from "../src/core/api.ts"
import { applyOp, opSchema } from "../src/core/ops.ts"
import { register } from "../src/core/registry.ts"
import type { Suggestion } from "../src/core/schema.ts"
import { GOALS, readGoals, updateGoals } from "../src/core/store.ts"
import { readSuggestions, SUGGESTIONS, updateSuggestions } from "../src/core/suggestions.ts"
import type { Goal } from "../web/src/upgo/types"
import { restoreOps } from "../web/src/upgo/undo"
import { fixture, isolateRegistry, makeProject } from "./helpers.ts"

const DAY = "2026-10-12"
let dir: string

beforeEach(async () => {
    isolateRegistry()
    dir = await makeProject()
    await register("demo", dir)
})

// Through JSON, as a request body arrives.
const run = async (op: UpgoOp) => {
    await applyOp(dir, opSchema.parse(JSON.parse(JSON.stringify(op))), DAY)
    return readGoals(dir)
}
const item = async (op: UpgoOp, id = "alpha") => (await run(op)).items.find((i) => i.id === id)
const idea = (id: string, extra: Partial<Suggestion> = {}): Suggestion => ({ id, title: `Idea ${id}`, created: "2026-10-01", ...extra })
const ideas = () => readSuggestions(dir)

describe("goal ops", () => {
    it("adds with every field, later by default, leaving out empty text", async () => {
        const added = await item({ op: "add", title: " New ", section: 2, body: "", note: "", scope: ["web"], related: ["demo:beta"], detail: "docs/n.md", pointers: { where: ["w"], files: ["a, b.ts"] } }, "new")
        expect(added).toEqual({ id: "new", section: 2, title: "New", phase: "later", status: "planned", scope: ["web"], related: ["demo:beta"], detail: "docs/n.md", pointers: { where: ["w"], files: ["a, b.ts"] }, created: DAY, updated: DAY })
        expect(await item({ op: "add", title: "X", section: 1, id: "picked", phase: "now", status: "partial", size: "L" }, "picked")).toMatchObject({ phase: "now", status: "partial", size: "L" })
        await expect(run({ op: "add", title: "X", section: 1, id: "alpha" })).rejects.toThrow(/already exists/)
    })

    it("undoes a delete whatever the file held, on its old date", async () => {
        const odd = { body: "x".repeat(10_001), scope: ["src/lib/orb.ts"], detail: "docs/spec.json", pointers: { check: ["y".repeat(501)] } }
        await updateGoals(dir, (f) => ({ ...f, items: f.items.map((i) => (i.id === "alpha" ? { ...i, ...odd } : i)) }))
        const { items } = readGoals(dir)
        await run({ op: "delete", id: "alpha" })
        for (const op of restoreOps("delete", items.find((i) => i.id === "alpha") as Goal, items as Goal[])) await run(op)
        expect(readGoals(dir).items).toEqual(items.map((i) => (i.id === "alpha" ? { ...i, updated: DAY } : i)))
    })

    it("undoes done, drop, reopen, status and move, note and place included", async () => {
        await updateGoals(dir, (f) => ({ ...f, items: f.items.map((i) => (i.id === "alpha" ? { ...i, status: "partial", note: "half way" } : i.id === "beta" ? { ...i, status: "done", note: "shipped" } : i)) }))
        const { items } = readGoals(dir)
        const [alpha, beta] = ["alpha", "beta"].map((id) => items.find((i) => i.id === id) as Goal)
        const strip = (list: Goal[]) => list.map(({ updated: _, ...i }) => i)
        const cases: [Parameters<typeof restoreOps>[0], Goal, UpgoOp][] = [
            ["done", alpha, { op: "done", id: "alpha", note: "x" }],
            ["drop", alpha, { op: "drop", id: "alpha", reason: "x" }],
            ["status", alpha, { op: "edit", id: "alpha", status: "planned" }],
            ["reopen", beta, { op: "reopen", id: "beta" }],
            ["move", alpha, { op: "move", id: "alpha", section: 2 }],
        ]
        for (const [kind, goal, op] of cases) {
            await run(op)
            expect(strip(readGoals(dir).items as Goal[])).not.toEqual(strip(items as Goal[]))
            for (const back of restoreOps(kind, goal, items as Goal[])) await run(back)
            expect(strip(readGoals(dir).items as Goal[])).toEqual(strip(items as Goal[]))
        }
    })

    it("puts a deleted trap back where it was", async () => {
        await run({ op: "trapAdd", title: "Second" })
        const { traps } = readGoals(dir)
        await run({ op: "trapDelete", id: traps[0].id })
        expect((await run({ op: "trapAdd", ...traps[0], at: 0 })).traps).toEqual(traps)
        // An edit's undo sends the stored text, however long.
        const long = "x".repeat(10_001)
        expect((await run({ op: "trapEdit", id: traps[0].id, body: long })).traps[0].body).toBe(long)
        expect(opSchema.safeParse({ op: "edit", id: "a", note: long }).success).toBe(true)
    })

    it("edits, merges pointers per key and clears", async () => {
        expect(await item({ op: "edit", id: "alpha", title: "A2", section: 2, pointers: { check: ["npm test"] }, clear: ["size", "scope"] })).toEqual({
            id: "alpha",
            section: 2,
            title: "A2",
            phase: "now",
            status: "planned",
            body: "Alpha body",
            pointers: { files: ["src/a.ts"], check: ["npm test"] },
            created: "2026-10-01",
            updated: DAY,
        })
        expect(await item({ op: "edit", id: "alpha", clear: ["pointers"] })).not.toHaveProperty("pointers")
    })

    it("starts, stops, finishes, drops, reopens and deletes, by a unique id prefix where the CLI takes one", async () => {
        expect((await item({ op: "start", id: "alpha" }))?.working).toEqual(expect.any(String))
        expect(await item({ op: "stop", id: "alp" })).not.toHaveProperty("working")
        await run({ op: "start", id: "alpha" })
        const done = await item({ op: "done", id: "alpha", note: " shipped " })
        expect(done).toMatchObject({ status: "done", note: "shipped" })
        expect(done).not.toHaveProperty("working")
        await expect(run({ op: "start", id: "alpha" })).rejects.toThrow(/reopen it first/)
        const reopened = await item({ op: "reopen", id: "alpha" })
        expect(reopened?.status).toBe("planned")
        expect(reopened).not.toHaveProperty("note")
        expect(await item({ op: "drop", id: "alpha", reason: "no" })).toMatchObject({ status: "dropped", note: "no" })
        expect(await item({ op: "delete", id: "alpha" })).toBeUndefined()
        await expect(run({ op: "delete", id: "bet" })).rejects.toThrow(/no item `bet`/)
    })

    it("moves by anchor, section and step", async () => {
        const order = async (op: UpgoOp) => (await run(op)).items.map((i) => i.id).slice(0, 4)
        expect(await order({ op: "move", id: "gamma", before: "alpha" })).toEqual(["gamma", "alpha", "beta", "delta"])
        expect(await order({ op: "move", id: "gamma", down: true })).toEqual(["alpha", "gamma", "beta", "delta"])
        expect(await order({ op: "move", id: "beta", up: true, down: false })).toEqual(["alpha", "beta", "gamma", "delta"])
        expect(await order({ op: "move", id: "alpha", after: "delta" })).toEqual(["beta", "gamma", "delta", "alpha"])
        expect(await order({ op: "move", id: "delta", section: 1 })).toEqual(["beta", "gamma", "delta", "alpha"])
    })

    it("changes sections, traps and the purpose", async () => {
        const sections = async (op: UpgoOp) => (await run(op)).sections.map((s) => `${s.n} ${s.title}`)
        expect(await sections({ op: "sectionAdd", title: "Docs" })).toEqual(["1 Core", "2 UI", "3 Empty", "4 Docs"])
        expect(await sections({ op: "sectionRename", n: 4, title: "Guide" })).toContain("4 Guide")
        expect((await sections({ op: "sectionMove", n: 4, before: 1 }))[0]).toBe("4 Guide")
        expect((await sections({ op: "sectionMove", n: 4 })).at(-1)).toBe("4 Guide")
        expect(await sections({ op: "sectionDelete", n: 4 })).toHaveLength(3)
        await expect(run({ op: "sectionDelete", n: 3 })).rejects.toThrow(/still holds/)

        expect((await run({ op: "trapAdd", title: "Watch out", body: "b" })).traps[1]).toEqual({ id: "watch-out", title: "Watch out", body: "b" })
        expect((await run({ op: "trapEdit", id: "watch-out", title: "Careful" })).traps[1]).toEqual({ id: "watch-out", title: "Careful", body: "b" })
        expect((await run({ op: "trapEdit", id: "watch-out", body: "" })).traps[1]).toEqual({ id: "watch-out", title: "Careful" })
        expect((await run({ op: "trapDelete", id: "watch-out" })).traps).toEqual(fixture().traps)

        expect((await run({ op: "purpose", text: " Aim " })).purpose).toBe("Aim")
        expect(await run({ op: "purpose", clear: true })).not.toHaveProperty("purpose")
    })
})

describe("suggestion ops", () => {
    it("adds one, refusing repeats, bad sections and unknown refs", async () => {
        await run({ op: "suggestionAdd", title: "Offline mode", body: "why", section: 1, size: "M", related: ["demo:beta"] })
        expect(ideas()).toEqual([{ id: "offline-mode", title: "Offline mode", body: "why", section: 1, size: "M", related: ["demo:beta"], created: DAY }])
        await expect(run({ op: "suggestionAdd", title: "Eta" })).rejects.toMatchObject({ details: ["goal `eta` Eta (dropped: not needed)"] })
        await expect(run({ op: "suggestionAdd", title: "The offline mode" })).rejects.toThrow(/already there/)
        await expect(run({ op: "suggestionAdd", title: "Kiosk", section: 9 })).rejects.toThrow(/no section 9/)
        await expect(run({ op: "suggestionAdd", title: "Kiosk", related: ["demo:ghost"] })).rejects.toMatchObject({ details: ["`demo:ghost` does not exist"] })
        await run({ op: "suggestionAdd", title: "Eta", force: true })
        expect(ideas().map((s) => s.id)).toEqual(["offline-mode", "eta"])
    })

    it("edits and clears", async () => {
        await updateSuggestions(dir, () => [idea("a", { body: "b", section: 1, size: "S", related: ["demo:beta"] })])
        await run({ op: "suggestionEdit", id: "a", title: "New", section: 2, clear: ["size", "related"] })
        expect(ideas()).toEqual([{ id: "a", title: "New", body: "b", section: 2, created: "2026-10-01" }])
        await run({ op: "suggestionEdit", id: "a", clear: ["body", "section"] })
        expect(ideas()).toEqual([{ id: "a", title: "New", created: "2026-10-01" }])
        await expect(run({ op: "suggestionEdit", id: "a", section: 9 })).rejects.toThrow(/no section 9/)
        await expect(run({ op: "suggestionEdit", id: "ghost", title: "x" })).rejects.toThrow(/no suggestion/)
    })

    it("promotes with its own hints or the given ones", async () => {
        await updateSuggestions(dir, () => [idea("a", { body: "b", section: 1, size: "S", related: ["demo:beta"] }), idea("b", { section: 1, size: "S" }), idea("c")])
        expect(await item({ op: "suggestionPromote", id: "a" }, "idea-a")).toMatchObject({ section: 1, size: "S", phase: "later", body: "b", related: ["demo:beta"], status: "planned" })
        expect(await item({ op: "suggestionPromote", id: "b", section: 2, size: "L", phase: "now" }, "idea-b")).toMatchObject({ section: 2, size: "L", phase: "now" })
        await expect(run({ op: "suggestionPromote", id: "c" })).rejects.toThrow(/missing --section/)
        expect(ideas().map((s) => s.id)).toEqual(["c"])
    })

    it("a double click promotes only once", async () => {
        await updateSuggestions(dir, () => [idea("a", { section: 1 })])
        const both = await Promise.allSettled([run({ op: "suggestionPromote", id: "a" }), run({ op: "suggestionPromote", id: "a" })])
        expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"])
        expect(readGoals(dir).items.filter((i) => i.title === "Idea a")).toHaveLength(1)
    })

    it("drops into the hinted section, else the first, and deletes", async () => {
        await updateSuggestions(dir, () => ["a", "b", "c", "d"].map((id) => idea(id, id === "a" ? { section: 2 } : id === "b" ? { section: 9 } : {})))
        const f = await run({ op: "suggestionDrop", ids: ["a", "b", "a"], reason: " no " })
        expect(f.items.filter((i) => i.id.startsWith("idea-")).map((i) => [i.id, i.section, i.status, i.note])).toEqual([
            ["idea-b", 1, "dropped", "no"],
            ["idea-a", 2, "dropped", "no"],
        ])
        await run({ op: "suggestionDrop", id: "c", reason: "x", section: 3 })
        expect(readGoals(dir).items.at(-1)).toMatchObject({ id: "idea-c", section: 3 })
        const before = readFileSync(join(dir, GOALS), "utf8")
        await expect(run({ op: "suggestionDrop", ids: ["d", "ghost"], reason: "x" })).rejects.toThrow(/no suggestion `ghost`/)
        await expect(run({ op: "suggestionDelete", ids: ["d", "ghost"] })).rejects.toThrow(/no suggestion `ghost`/)
        expect(ideas().map((s) => s.id)).toEqual(["d"])
        await run({ op: "suggestionDelete", id: "d" })
        expect(ideas()).toEqual([])
        expect(readFileSync(join(dir, GOALS), "utf8")).toBe(before)
    })

    it("keeps the suggestion when the goal cannot be saved, and the goal when the suggestion cannot go", async () => {
        await updateSuggestions(dir, () => [idea("a", { section: 1 })])
        await expect(run({ op: "suggestionPromote", id: "a", section: 9 })).rejects.toThrow(/no section 9/)
        expect(ideas()).toHaveLength(1)
        writeFileSync(join(dir, `${SUGGESTIONS}.lock`), "held")
        await expect(run({ op: "suggestionPromote", id: "a" })).rejects.toThrow(/promoted a to idea-a, but suggestions.json could not be updated/)
        expect(readGoals(dir).items.some((i) => i.id === "idea-a")).toBe(true)
        expect(ideas()).toHaveLength(1)
        expect(existsSync(join(dir, `${GOALS}.lock`))).toBe(false)
    })
})

describe("opSchema", () => {
    it("rejects bad ops", () => {
        const add = { op: "add", title: "ok", section: 1 }
        const edit = { op: "edit", id: "a" }
        for (const body of [
            null,
            [],
            "start",
            {},
            { op: "nope" },
            { op: "toString" },
            { op: "start" },
            { op: "start", id: "../x" },
            { op: "start", id: "Big" },
            { op: "start", id: "a", extra: 1 },
            { op: "done", id: "a", note: "x".repeat(10_001) },
            { op: "drop", id: "a" },
            { op: "drop", id: "a", reason: "  " },
            { ...add, title: "two\nlines" },
            { ...add, title: " " },
            { ...add, title: "x".repeat(201) },
            { ...add, section: "1" },
            { ...add, section: 1.5 },
            { ...add, phase: "soon" },
            { ...add, body: "a\0b" },
            { ...add, id: "Bad Id" },
            { ...add, created: "yesterday" },
            { ...add, scope: [] },
            { ...edit, scope: ["Not A Slug"] },
            { ...edit, scope: Array.from({ length: 101 }, (_, i) => `s${i}`) },
            { ...add, related: ["no-colon"] },
            { ...add, related: ["a:b:c"] },
            ...[{ nope: ["x"] }, { toString: ["x"] }, {}, { files: "a.ts" }, { files: [] }, { files: [" "] }].map((pointers) => ({ ...add, pointers })),
            ...["../x.md", "docs/../../x.md", "..\\x.md", "/etc/x.md", "\\\\host\\x.md", "C:\\x.md", "C:x.md", "docs/x.txt", "docs/x", "docs/.../x.md", "docs/.. /x.md", "a\nb.md"].map((detail) => ({ ...edit, detail })),
            edit,
            { ...edit, clear: [] },
            { ...edit, clear: ["id"] },
            { ...edit, body: "x", clear: ["body"] },
            { ...edit, pointers: { files: ["a"] }, clear: ["pointers"] },
            { op: "move", id: "a" },
            { op: "move", id: "a", up: false },
            { op: "move", id: "a", up: true, down: true },
            { op: "move", id: "a", before: "b", after: "c" },
            { op: "move", id: "a", up: true, section: 2 },
            { op: "sectionAdd", title: "x".repeat(121) },
            { op: "sectionMove", n: 1, before: null },
            { op: "trapEdit", id: "a" },
            { op: "purpose" },
            { op: "purpose", text: " " },
            { op: "purpose", clear: false },
            { op: "purpose", text: "x", clear: true },
            { op: "suggestionEdit", id: "a", related: ["p:i"], clear: ["related"] },
            { op: "suggestionPromote", id: "a", size: "XL" },
            { op: "suggestionPromote", ids: ["a"] },
            { op: "suggestionDelete" },
            { op: "suggestionDelete", id: "a", ids: ["b"] },
            { op: "suggestionDelete", ids: [] },
            { op: "suggestionDelete", ids: ["a", "../b"] },
            { op: "suggestionDrop", ids: ["a"] },
        ])
            expect(opSchema.safeParse(body).success, JSON.stringify(body)).toBe(false)
    })
})
