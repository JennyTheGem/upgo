import { readArchive } from "./archive.ts"
import type { SUGGESTION_CLEARABLE } from "./api.ts"
import { refChecker } from "./check.ts"
import { addItem, fromSuggestion, hintedSection, patchOf, requireSection, type ItemInput } from "./mutate.ts"
import type { GoalsFile, Suggestion } from "./schema.ts"
import { readGoals, updateGoals } from "./store.ts"
import { addSuggestion, duplicatesOf, editSuggestion, readSuggestions, SUGGESTIONS, updateSuggestions, type SuggestionPatch } from "./suggestions.ts"
import { UpgoError } from "./util.ts"

// Suggestion changes that also need goals.json. The CLI and the dashboard both go through these.

type Hints = { section?: number | null; related?: string[] | null }

// Hints are checked now; refs must resolve, or adopting the suggestion later fails `upgo check`.
function checkedGoals(dir: string, { section, related }: Hints): GoalsFile {
    const file = readGoals(dir)
    if (section != null) requireSection(file, section)
    if (related?.length) {
        const bad = related.map(refChecker(file, dir)).filter((p) => p !== null)
        if (bad.length) throw new UpgoError("bad --related:", bad)
    }
    return file
}

// Refuses one that repeats a goal or suggestion unless `force`. Returns the new id.
export async function suggest(dir: string, input: Parameters<typeof addSuggestion>[1], force: boolean, day: string): Promise<string> {
    let id = ""
    await updateSuggestions(dir, (list) => {
        const goals = checkedGoals(dir, input)
        // Archived done work counts too, or it gets suggested again.
        const dupes = force ? [] : duplicatesOf(input.title, { ...goals, items: [...goals.items, ...readArchive(dir)] }, list)
        if (dupes.length) throw new UpgoError("this looks like something already there (pass --force to add anyway):", dupes)
        const r = addSuggestion(list, input, day)
        id = r.id
        return r.list
    })
    return id
}

export async function reviseSuggestion(dir: string, id: string, fields: SuggestionPatch, clear: readonly (typeof SUGGESTION_CLEARABLE)[number][]): Promise<void> {
    await updateSuggestions(dir, (list) => {
        checkedGoals(dir, fields)
        return editSuggestion(list, id, patchOf<SuggestionPatch>(fields, clear))
    })
}

// Goals first, so a failure in between never loses an idea. Returns what it did, in one line.
async function toGoals(dir: string, ids: string[], goalFrom: (s: Suggestion, file: GoalsFile) => ItemInput, done: (added: string[]) => string, day: string): Promise<string> {
    const added: string[] = []
    await updateGoals(
        dir,
        (file) => {
            const all = readSuggestions(dir)
            return ids.reduce((f, id) => {
                const s = all.find((x) => x.id === id)
                if (!s) throw new UpgoError(`no suggestion \`${id}\``)
                const r = addItem(f, goalFrom(s, f), day)
                added.push(r.id)
                return r.file
            }, file)
        },
        async () => {
            try {
                // One dismissed meanwhile is fine.
                await updateSuggestions(dir, (list) => list.filter((x) => !ids.includes(x.id)))
            } catch (e) {
                // Must say the goals are in, or a retry adds them twice.
                throw new UpgoError(`${done(added)}, but ${SUGGESTIONS} could not be updated (${(e as Error).message.split("\n")[0]}): run \`upgo suggestion delete ${ids.join(" ")}\``)
            }
        },
    )
    return done(added)
}

export function promoteSuggestion(dir: string, id: string, to: Partial<Pick<ItemInput, "section" | "size" | "phase">>, day: string): Promise<string> {
    const goalFrom = (s: Suggestion) => {
        const section = to.section ?? s.section
        if (section === undefined) throw new UpgoError(`missing --section, \`${id}\` has none of its own`)
        return fromSuggestion(s, { section, phase: to.phase ?? "later", size: to.size })
    }
    return toGoals(dir, [id], goalFrom, ([added]) => `promoted ${id} to ${added}`, day)
}

// Saved as dropped goals so nobody suggests them again.
export function dropSuggestions(dir: string, ids: string[], reason: string, section: number | undefined, day: string): Promise<string> {
    const goalFrom = (s: Suggestion, f: GoalsFile) => {
        const into = section ?? hintedSection(f, s) ?? f.sections[0]?.n
        if (into === undefined) throw new UpgoError("no sections yet (add one with `upgo section add`)")
        return fromSuggestion(s, { section: into, phase: "later", status: "dropped", note: reason })
    }
    return toGoals(dir, [...new Set(ids)], goalFrom, (added) => `dropped ${added.join(", ")}`, day)
}
