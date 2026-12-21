import { closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from "node:fs"
import { extname, isAbsolute, relative, resolve, sep } from "node:path"
import type { UpgoDetailResponse, UpgoItem, UpgoProject, UpgoProjectsResponse } from "./api.ts"
import { readArchive, tryArchive } from "./archive.ts"
import { findEntry, readRegistry, type Entry } from "./registry.ts"
import type { GoalsFile, Item } from "./schema.ts"
import { readGoals } from "./store.ts"
import { readSuggestions } from "./suggestions.ts"
import { summarize } from "./summary.ts"
import { oneLine, UpgoError } from "./util.ts"
import { isWorking } from "./vocab.ts"

// What the dashboard reads.

// Largest detail file served.
export const MAX_DETAIL = 1_000_000

const problem = (e: unknown) => (e instanceof UpgoError ? oneLine(e) : (e as Error).message)

export const inside = (root: string, path: string) => {
    const rel = relative(root, path)
    return rel !== "" && !isAbsolute(rel) && rel.split(sep)[0] !== ".."
}

export function findProject(id: string): Entry {
    const entry = findEntry(id)
    if (!entry) throw new UpgoError(`no registered project \`${id}\``, [], 404)
    return entry
}

export function listProjects(): UpgoProjectsResponse {
    return {
        projects: readRegistry().map(({ id, path }) => {
            try {
                return { id, path, ...summarize(readGoals(path), tryArchive(path).archived) }
            } catch (e) {
                return { id, path, open: 0, done: 0, working: 0, maybe: 0, now: [], next: [], recent: [], error: problem(e) }
            }
        }),
    }
}

// The file holds a start time (or an old `true`); the API says true while the mark counts, else nothing.
function apiItem({ working, ...item }: Item): UpgoItem {
    return { ...item, ...(isWorking({ ...item, working }) && { working: true }) }
}

// A broken file leaves its part empty and shows in `error`.
export function getProject(id: string): UpgoProject {
    const { path } = findProject(id)
    const errors: string[] = []
    const attempt = <T>(fn: () => T, fallback: T): T => {
        try {
            return fn()
        } catch (e) {
            errors.push(problem(e))
            return fallback
        }
    }
    const { purpose, sections, traps, items } = attempt<Pick<GoalsFile, "purpose" | "sections" | "traps" | "items">>(() => readGoals(path), { sections: [], traps: [], items: [] })
    const archived = attempt(() => readArchive(path), [])
    const suggestions = attempt(() => readSuggestions(path), [])
    return {
        id,
        path,
        ...(purpose !== undefined && { purpose }),
        sections,
        traps,
        items: items.map(apiItem),
        archived: archived.map(apiItem),
        suggestions,
        ...(errors.length > 0 && { error: errors.join("; ") }),
    }
}

// The detail file of a live or archived item: a .md inside the project, also after symlinks, at most MAX_DETAIL bytes.
export function readDetail(projectId: string, itemId: string): UpgoDetailResponse {
    const { path: dir } = findProject(projectId)
    const named = (i: Item) => i.id === itemId
    const item = readGoals(dir).items.find(named) ?? readArchive(dir).find(named)
    if (!item) throw new UpgoError(`no item \`${itemId}\``, [], 404)
    const { detail } = item
    if (!detail) throw new UpgoError("this item has no detail file", [], 404)
    const refused = new UpgoError("detail files must be .md files inside the project", [], 403)
    if (!inside(resolve(dir), resolve(dir, detail))) throw refused
    let root: string, real: string
    try {
        root = realpathSync(dir)
        real = realpathSync(resolve(root, detail))
    } catch {
        throw new UpgoError(`${detail} does not exist`, [], 404)
    }
    // Checked before opening: a folder fails to open on Windows and a FIFO would block the server.
    if (!inside(root, real) || extname(real).toLowerCase() !== ".md" || !statSync(real, { throwIfNoEntry: false })?.isFile()) throw refused
    const fd = openSync(real, "r")
    try {
        if (!fstatSync(fd).isFile()) throw refused
        // One byte past the cap shows a file that is too big, also one still growing.
        const buf = Buffer.allocUnsafe(MAX_DETAIL + 1)
        let n = 0
        for (let got = 1; got > 0 && n < buf.length; n += got) got = readSync(fd, buf, n, buf.length - n, null)
        if (n > MAX_DETAIL) throw new UpgoError(`${detail} is larger than ${MAX_DETAIL / 1_000_000} MB`, [], 413)
        return { path: detail, text: buf.toString("utf8", 0, n) }
    } finally {
        closeSync(fd)
    }
}
