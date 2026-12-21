import http from "node:http"
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ARCHIVE } from "../src/core/archive.ts"
import { MAX_DETAIL } from "../src/core/projects.ts"
import { readRegistry, register } from "../src/core/registry.ts"
import { GOALS, MD, readGoals, updateGoals } from "../src/core/store.ts"
import { readSuggestions, SUGGESTIONS, updateSuggestions } from "../src/core/suggestions.ts"
import { startServer, type RunningServer } from "../server.ts"
import { fixture, isolateRegistry, makeProject, tempDir } from "./helpers.ts"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Res = { status: number; headers: http.IncomingHttpHeaders; body: string; json: () => any }

let server: RunningServer
let project: string
let staticDir: string

function req(path: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Res> {
    return new Promise((ok, no) => {
        const r = http.request(
            { host: "127.0.0.1", port: server.port, path, method: opts.method ?? "GET", headers: { Host: `127.0.0.1:${server.port}`, ...opts.headers } },
            (res) => {
                let body = ""
                res.setEncoding("utf8")
                res.on("data", (c) => (body += c))
                res.on("end", () => ok({ status: res.statusCode ?? 0, headers: res.headers, body, json: () => JSON.parse(body) }))
            },
        )
        r.on("error", no)
        r.end(opts.body)
    })
}

const send = (action: string, body: unknown, headers: Record<string, string> = {}) =>
    req(`/api/projects/demo/${action}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "Content-Type": "application/json", "X-Upgo": "1", ...headers } })
const post = (op: unknown, headers?: Record<string, string>) => send("ops", op, headers)
const archive = (items: unknown[]) => writeFileSync(join(project, ARCHIVE), JSON.stringify({ version: 1, project: "demo", items }))
const oldItem = (id: string, extra = {}) => ({ id, section: 1, title: id, phase: "now", status: "done", created: "2026-01-01", updated: "2026-01-02", ...extra })

beforeEach(async () => {
    isolateRegistry()
    const f = fixture()
    f.items[0].detail = "docs/alpha.md"
    f.items[1].detail = "../outside.md"
    f.items[3].detail = "docs/notes.txt"
    project = await makeProject(f)
    mkdirSync(join(project, "docs"))
    writeFileSync(join(project, "docs", "alpha.md"), "# Alpha detail")
    writeFileSync(join(project, "docs", "notes.txt"), "secret")
    await register("demo", project)
    staticDir = tempDir()
    writeFileSync(join(staticDir, "index.html"), "<!doctype html><title>upgo</title>")
    mkdirSync(join(staticDir, "assets"))
    writeFileSync(join(staticDir, "assets", "app.js"), "console.log(1)")
    server = await startServer({ port: 0, staticDir })
})

afterEach(() => server.close())

describe("server basics", () => {
    it("binds to 127.0.0.1 and sends security headers", async () => {
        expect(server.url).toBe(`http://127.0.0.1:${server.port}`)
        const r = await req("/api/projects")
        expect(r.headers["x-content-type-options"]).toBe("nosniff")
        expect(r.headers["content-security-policy"]).toMatch(/default-src 'self'/)
    })

    it("refuses foreign Host headers (DNS rebinding)", async () => {
        expect((await req("/api/projects", { headers: { Host: "evil.example:4141" } })).status).toBe(403)
        expect((await req("/", { headers: { Host: "evil.example" } })).status).toBe(403)
        expect((await req("/api/projects", { headers: { Host: `localhost:${server.port}` } })).status).toBe(200)
    })
})

describe("reading", () => {
    it("lists projects with counts and flags unreadable ones", async () => {
        const other = await makeProject({ ...fixture(), project: "other" })
        await register("other", other)
        writeFileSync(join(other, GOALS), "{")
        const { projects } = (await req("/api/projects")).json()
        expect(projects[0]).toEqual({
            id: "demo",
            path: project,
            purpose: "Demo project",
            open: 5,
            done: 1,
            working: 0,
            maybe: 1,
            now: [{ id: "alpha", title: "Alpha" }],
            next: [{ id: "beta", title: "Beta" }],
            recent: [{ id: "zeta", title: "Zeta", updated: "2026-10-01" }],
        })
        expect(projects[1]).toEqual({ id: "other", path: other, open: 0, done: 0, working: 0, maybe: 0, now: [], next: [], recent: [], error: expect.stringMatching(/not valid JSON/) })
    })

    it("returns one project and 404s unknown ids and routes", async () => {
        const r = (await req("/api/projects/demo")).json()
        expect(r).toMatchObject({ id: "demo", path: project, purpose: "Demo project", archived: [], suggestions: [] })
        expect(r).not.toHaveProperty("error")
        expect([r.items.length, r.sections.length, r.traps.length]).toEqual([7, 3, 1])
        expect((await req("/api/projects/ghost")).status).toBe(404)
        expect((await req("/api/projects/..%2F..%2Fetc")).status).toBe(404)
        expect((await req("/api/nothing")).status).toBe(404)
        expect((await req("/api/projects/demo", { method: "PUT" })).status).toBe(405)
    })

    it("serves an item's detail file only when it is an .md inside the project", async () => {
        expect((await req("/api/projects/demo/detail/alpha")).json()).toEqual({ path: "docs/alpha.md", text: "# Alpha detail" })
        expect((await req("/api/projects/demo/detail/beta")).status).toBe(403)
        expect((await req("/api/projects/demo/detail/delta")).status).toBe(403)
        expect((await req("/api/projects/demo/detail/gamma")).status).toBe(404)
        expect((await req("/api/projects/demo/detail/nope")).status).toBe(404)
    })

    it("serves details of archived items, but no folder, link out of the project or huge file", async () => {
        const outside = tempDir()
        writeFileSync(join(outside, "x.md"), "outside")
        symlinkSync(outside, join(project, "link"), "junction")
        mkdirSync(join(project, "docs", "folder.md"))
        writeFileSync(join(project, "docs", "full.md"), "x".repeat(MAX_DETAIL))
        writeFileSync(join(project, "docs", "big.md"), "x".repeat(MAX_DETAIL + 1))
        const details = { old: "docs/alpha.md", link: "link/x.md", abs: join(outside, "x.md"), folder: "docs/folder.md", full: "docs/full.md", big: "docs/big.md", gone: "docs/none.md" }
        archive(Object.entries(details).map(([id, detail]) => oldItem(id, { detail })))
        const status: Record<string, number> = {}
        for (const id of Object.keys(details)) status[id] = (await req(`/api/projects/demo/detail/${id}`)).status
        expect(status).toEqual({ old: 200, link: 403, abs: 403, folder: 403, full: 200, big: 413, gone: 404 })
    })

    it("reports a working mark as true only until it expires", async () => {
        const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
        // Written by hand: a save would clear the expired mark.
        const f = readGoals(project)
        f.items[0].working = ago(1)
        f.items[1].working = ago(13)
        writeFileSync(join(project, GOALS), JSON.stringify(f))
        const [p] = (await req("/api/projects")).json().projects
        expect([p.working, p.now, p.next]).toEqual([1, [{ id: "alpha", title: "Alpha", working: true }], [{ id: "beta", title: "Beta" }]])
        const { items } = (await req("/api/projects/demo")).json()
        expect(items[0].working).toBe(true)
        expect(items[1]).not.toHaveProperty("working")
    })

    it("serves what it can of a project with broken files", async () => {
        writeFileSync(join(project, SUGGESTIONS), "{")
        writeFileSync(join(project, ARCHIVE), "[]")
        let r = await req("/api/projects/demo")
        expect(r.status).toBe(200)
        expect(r.json()).toMatchObject({ purpose: "Demo project", archived: [], suggestions: [], error: expect.stringMatching(/goals-archive[.]json does not match.*; suggestions[.]json is not valid JSON/) })
        expect(r.json().items).toHaveLength(7)
        writeFileSync(join(project, GOALS), "{")
        archive([oldItem("old")])
        r = await req("/api/projects/demo")
        expect(r.status).toBe(200)
        expect(r.json()).toMatchObject({ id: "demo", sections: [], traps: [], items: [], archived: [{ id: "old" }], error: expect.stringMatching(/^goals[.]json is not valid JSON/) })
    })
})

describe("suggestions", () => {
    const s = (id: string, extra = {}) => ({ id, title: id.toUpperCase(), created: "2026-11-03", ...extra })
    const ids = (r: Res) => r.json().suggestions.map((x: { id: string }) => x.id)

    it("deletes them and restores them at their old index", async () => {
        await updateSuggestions(project, () => [s("a"), s("b"), s("c")])
        expect((await send("suggestions/restore", { restore: [{ at: 0, suggestion: s("a") }] }, { "X-Upgo": "" })).status).toBe(403)
        expect(ids(await post({ op: "suggestionDelete", ids: ["a", "c"] }))).toEqual(["b"])
        const restore = [{ at: 2, suggestion: s("c") }, { at: 0, suggestion: s("a", { size: "M" }) }]
        const r = await send("suggestions/restore", { restore })
        expect([r.status, ids(r), r.json().suggestions[0]]).toEqual([200, ["a", "b", "c"], s("a", { size: "M" })])
        // Again: nothing twice.
        expect(ids(await send("suggestions/restore", { restore }))).toEqual(["a", "b", "c"])
        for (const bad of [{}, { restore: [] }, { restore: [{ at: -1, suggestion: s("x") }] }, { restore: [{ at: 0, suggestion: { id: "x" } }] }, { restore: [{ at: 0, suggestion: s("x"), y: 1 }] }, { restore, dismiss: ["a"] }])
            expect((await send("suggestions/restore", bad)).status, JSON.stringify(bad)).toBe(400)
        expect((await send("suggestions", { dismiss: ["a"] })).status).toBe(404)
        expect(readSuggestions(project).map((x) => x.id)).toEqual(["a", "b", "c"])
    })
})

describe("writing", () => {
    it("applies ops, returns the new file and regenerates goals.md", async () => {
        const r = await post({ op: "add", section: 1, title: "From the UI", phase: "now" })
        expect(r.status).toBe(200)
        expect(r.json()).toMatchObject({ id: "demo", path: project, archived: [], suggestions: [] })
        expect(r.json().items.map((i: { id: string }) => i.id)).toContain("from-the-ui")
        expect(readFileSync(join(project, MD), "utf8")).toContain("`from-the-ui` From the UI (now)")
        expect((await post({ op: "start", id: "alpha" })).json().items[0].working).toBe(true)
        await post({ op: "edit", id: "alpha", phase: "later", clear: ["size"] })
        expect(readGoals(project).items[0]).toMatchObject({ phase: "later" })
        expect(readGoals(project).items[0].size).toBeUndefined()
        await post({ op: "drop", id: "beta", reason: "nah" })
        await post({ op: "move", id: "gamma", before: "alpha" })
        await post({ op: "sectionRename", n: 2, title: "Interface" })
        const f = readGoals(project)
        expect(f.items.find((i) => i.id === "beta")).toMatchObject({ status: "dropped", note: "nah" })
        expect(f.items[0].id).toBe("gamma")
        expect(f.sections[1].title).toBe("Interface")
    })

    it("requires the custom header, JSON and a local origin", async () => {
        const op = { op: "done", id: "alpha" }
        expect((await req("/api/projects/demo/ops", { method: "POST", body: JSON.stringify(op), headers: { "Content-Type": "application/json" } })).status).toBe(403)
        expect((await post(op, { "Content-Type": "text/plain" })).status).toBe(415)
        expect((await post(op, { Origin: "https://evil.example" })).status).toBe(403)
        expect((await post(op, { Origin: `http://127.0.0.1:${server.port}` })).status).toBe(200)
        expect((await post({ op: "reopen", id: "alpha" }, { Origin: "http://localhost:5173" })).status).toBe(403)
        expect(readGoals(project).items[0].status).toBe("done")
    })

    it("trusts the Vite dev port only in dev mode", async () => {
        expect((await req("/api/projects", { headers: { Host: "localhost:5173" } })).status).toBe(403)
        await server.close()
        server = await startServer({ port: 0, staticDir, dev: true })
        expect((await req("/api/projects", { headers: { Host: "localhost:5173" } })).status).toBe(200)
        expect((await post({ op: "done", id: "alpha" }, { Origin: "http://localhost:5173" })).status).toBe(200)
    })

    it("rejects bad bodies with readable errors and leaves the file alone", async () => {
        const before = readFileSync(join(project, GOALS), "utf8")
        let r = await post("{ nope")
        expect([r.status, r.json().error]).toEqual([400, "body is not valid JSON"])
        r = await post({ op: "edit", id: "alpha", phase: "soon" })
        expect(r.status).toBe(400)
        expect(r.json().details[0]).toMatch(/^phase:/)
        r = await post({ op: "done", id: "alpha", path: "C:/Windows" })
        expect(r.status).toBe(400)
        r = await post({ op: "delete", id: "nope" })
        expect([r.status, r.json().error]).toEqual([400, "no item `nope` in demo"])
        r = await post({ op: "sectionDelete", n: 1 })
        expect(r.json().error).toMatch(/still holds/)
        r = await post({ op: "add", section: 1, title: "dash \u2014 here" })
        expect(r.json().error).toBe("refusing to save an invalid goals.json")
        expect(r.json().details[0]).toMatch(/em dash/)
        r = await post(JSON.stringify({ op: "done", id: "alpha", note: "x".repeat(1_100_000) }))
        expect(r.status).toBe(413)
        expect(readFileSync(join(project, GOALS), "utf8")).toBe(before)
    })
})

describe("renaming a project", () => {
    it("renames it and says which projects now point at the new id", async () => {
        const other = await makeProject({ ...fixture(), project: "other", items: fixture().items.map((i) => (i.id === "beta" ? { ...i, related: ["demo:alpha"] } : i)) })
        await register("other", other)
        for (const bad of [{ to: "Bad" }, { to: "demo" }, { to: "other" }, { to: "x", y: 1 }, {}]) expect((await send("rename", bad)).status, JSON.stringify(bad)).toBe(400)
        expect((await send("rename", { to: "demo-two" }, { "X-Upgo": "" })).status).toBe(403)
        const r = await send("rename", { to: "demo-two" })
        expect([r.status, r.json()]).toEqual([200, { id: "demo-two", updated: ["other"], failed: [] }])
        expect(readRegistry().map((e) => e.id)).toEqual(["demo-two", "other"])
        expect(readGoals(other).items[1].related).toEqual(["demo-two:alpha"])
        expect((await req("/api/projects/demo")).status).toBe(404)
    })
})

describe("removing a project", () => {
    it("unregisters it with the header and a local origin, leaving its files", async () => {
        const del = (headers: Record<string, string>) => req("/api/projects/demo", { method: "DELETE", headers })
        expect((await del({})).status).toBe(403)
        expect((await del({ "X-Upgo": "1", Origin: "https://evil.example" })).status).toBe(403)
        expect((await del({ "X-Upgo": "1", Origin: `http://127.0.0.1:${server.port}` })).json()).toEqual({ id: "demo" })
        expect((await req("/api/projects")).json().projects).toEqual([])
        expect((await del({ "X-Upgo": "1" })).status).toBe(404)
        expect(readGoals(project).project).toBe("demo")
    })
})

describe("static files", () => {
    it("serves assets and falls back to index.html, never outside the folder", async () => {
        const js = await req("/assets/app.js")
        expect([js.status, js.headers["content-type"], js.body]).toEqual([200, "text/javascript; charset=utf-8", "console.log(1)"])
        expect((await req("/")).body).toMatch(/<title>upgo/)
        for (const route of ["/p/demo", "/p/_overview", "/p/demo/map?goal=alpha"]) expect((await req(route)).body).toMatch(/<title>upgo/)
        writeFileSync(join(staticDir, "..", "secret.txt"), "nope")
        expect((await req("/..%2fsecret.txt")).body).toMatch(/<title>upgo/)
        expect((await req("/", { method: "POST" })).status).toBe(405)
    })

    it("says so when the dashboard is not built", async () => {
        await server.close()
        server = await startServer({ port: 0, staticDir: tempDir() })
        const r = await req("/")
        expect([r.status, r.body]).toEqual([503, expect.stringMatching(/npm run build/)])
    })
})

describe("live events", () => {
    function listen(): Promise<{ events: string[]; close: () => void }> {
        return new Promise((ok) => {
            const events: string[] = []
            const r = http.get({ host: "127.0.0.1", port: server.port, path: "/api/events", headers: { Host: `127.0.0.1:${server.port}` } }, (res) => {
                expect(res.headers["content-type"]).toBe("text/event-stream")
                res.setEncoding("utf8")
                res.on("data", (c: string) => events.push(c))
                ok({ events, close: () => r.destroy() })
            })
        })
    }

    // The project lists pushed so far.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lists = (events: string[]): any[][] =>
        [...events.join("").matchAll(/event: projects\ndata: (.*)\n\n/g)].map((m) => JSON.parse(m[1]).projects)

    it("sends the project list on connect", async () => {
        const sse = await listen()
        await vi.waitFor(() => expect(lists(sse.events)).toHaveLength(1), { timeout: 5000 })
        expect({ projects: lists(sse.events)[0] }).toEqual((await req("/api/projects")).json())
        sse.close()
    })

    it("pushes the project and the list when a project's files change on disk", async () => {
        const sse = await listen()
        await updateGoals(project, (f) => ({ ...f, purpose: "changed by an agent" }))
        await vi.waitFor(
            () => {
                expect(sse.events.join("")).toContain('event: project\ndata: {"id":"demo"}')
                expect(lists(sse.events).at(-1)![0].purpose).toBe("changed by an agent")
            },
            { timeout: 5000 },
        )
        sse.close()
    })

    it("pushes the project when only its suggestions change", async () => {
        const sse = await listen()
        await updateSuggestions(project, () => [{ id: "a", title: "A", created: "2026-11-03" }])
        await vi.waitFor(() => expect(sse.events.join("")).toContain('event: project\ndata: {"id":"demo"}'), { timeout: 5000 })
        sse.close()
    })

    it("pushes the list when the registry changes", async () => {
        const sse = await listen()
        await register("other", await makeProject({ ...fixture(), project: "other" }))
        await vi.waitFor(() => expect(lists(sse.events).at(-1)!.map((p) => p.id)).toEqual(["demo", "other"]), { timeout: 5000 })
        sse.close()
    })
})
