import http from "node:http"
import { existsSync, readFileSync, statSync, watch, type FSWatcher } from "node:fs"
import { basename, dirname, extname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { z } from "zod"
import type { UpgoForgetResponse, UpgoRenameResponse } from "./src/core/api.ts"
import { ARCHIVE } from "./src/core/archive.ts"
import { applyOp, opSchema, restoreSchema } from "./src/core/ops.ts"
import { findProject, getProject, inside, listProjects, readDetail } from "./src/core/projects.ts"
import { forget, readRegistry, registryPath, UPGO_DIR, type Entry } from "./src/core/registry.ts"
import { renameProject } from "./src/core/rename.ts"
import { formatIssues, slug } from "./src/core/schema.ts"
import { GOALS } from "./src/core/store.ts"
import { restoreSuggestions, SUGGESTIONS, updateSuggestions } from "./src/core/suggestions.ts"
import { today, UpgoError } from "./src/core/util.ts"

export type ServerOptions = { port?: number; staticDir?: string; dev?: boolean }
export type RunningServer = { url: string; port: number; close: () => Promise<void> }

const HOST = "127.0.0.1"
const DEV_PORT = 5173
const MAX_BODY = 1_000_000
const WATCHED = [GOALS, SUGGESTIONS, ARCHIVE]
const renameBody = z.strictObject({ to: slug })
const TYPES: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".json": "application/json",
    ".txt": "text/plain; charset=utf-8",
    ".png": "image/png",
    ".ico": "image/x-icon",
}
const SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SECURITY_HEADERS })
    res.end(JSON.stringify(body))
}

const fail = (res: http.ServerResponse, status: number, error: string, details?: string[]) => send(res, status, details?.length ? { error, details } : { error })

function check<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
    const r = schema.safeParse(body)
    if (!r.success) throw new UpgoError(`invalid ${what}`, formatIssues(r.error))
    return r.data
}

function readBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((ok, no) => {
        let size = 0
        const chunks: Buffer[] = []
        // Past the limit the rest is drained, not stored, so the 413 still reaches the client.
        req.on("data", (c: Buffer) => {
            size += c.length
            if (size <= MAX_BODY) chunks.push(c)
        })
        req.on("end", () => (size > MAX_BODY ? no(new UpgoError("request body too large", [], 413)) : ok(Buffer.concat(chunks).toString("utf8"))))
        req.on("error", no)
    })
}

export async function startServer(opts: ServerOptions = {}): Promise<RunningServer> {
    const staticDir = resolve(opts.staticDir ?? join(UPGO_DIR, "web", "dist"))
    const clients = new Set<http.ServerResponse>()
    const watchers = new Map<string, FSWatcher>()
    const timers = new Map<string, NodeJS.Timeout>()
    let port = opts.port ?? 4141

    // Only our own host names, so a DNS-rebinding page cannot reach the API. The Vite dev proxy (5173, also
    // every other Vite app's default) only with UPGO_DEV=1.
    const dev = opts.dev ?? process.env.UPGO_DEV === "1"
    const authorities = () => (dev ? [port, DEV_PORT] : [port]).flatMap((p) => [`127.0.0.1:${p}`, `localhost:${p}`])

    const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    const broadcast = (event: string, data: unknown) => {
        const text = sse(event, data)
        for (const res of clients) res.write(text)
    }
    const debounce = (key: string, fn: () => void) => {
        clearTimeout(timers.get(key))
        timers.set(key, setTimeout(fn, 100))
    }

    const pushProjects = () =>
        debounce("projects", () => {
            if (!clients.size) return
            try {
                broadcast("projects", listProjects())
            } catch {
                // A broken registry shows as an error on the next GET.
            }
        })

    const syncWatchers = () => {
        let entries: Entry[]
        try {
            entries = readRegistry()
        } catch {
            entries = []
        }
        const wanted = new Map(entries.map((e) => [e.id, e.path]))
        for (const [id, w] of watchers) {
            if (!wanted.has(id)) {
                w.close()
                watchers.delete(id)
            }
        }
        for (const [id, path] of wanted) {
            if (watchers.has(id) || !existsSync(path)) continue
            try {
                const w = watch(path, (_event, filename) => {
                    if (!filename || !WATCHED.includes(basename(filename.toString()))) return
                    debounce(`p:${id}`, () => broadcast("project", { id }))
                    pushProjects()
                })
                w.on("error", () => watchers.delete(id))
                watchers.set(id, w)
            } catch {
                // An unwatchable folder still works, it just is not live.
            }
        }
    }

    const regFile = registryPath()
    const regWatcher = existsSync(dirname(regFile))
        ? watch(dirname(regFile), (_event, filename) => {
              if (filename && basename(filename.toString()) === basename(regFile)) {
                  debounce("registry", () => {
                      syncWatchers()
                      pushProjects()
                  })
              }
          })
        : null
    syncWatchers()

    // Writes need our header and, when the browser sends one, our own origin.
    const refusal = (req: http.IncomingMessage) => {
        if (req.headers["x-upgo"] !== "1") return "missing X-Upgo header"
        const origin = req.headers.origin
        if (origin && !authorities().some((a) => origin === `http://${a}`)) return "foreign origin"
    }

    async function api(req: http.IncomingMessage, res: http.ServerResponse, parts: string[]): Promise<void> {
        const method = req.method ?? "GET"

        if (method === "GET" && parts.length === 1 && parts[0] === "events") {
            const projects = listProjects()
            res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", ...SECURITY_HEADERS })
            res.write(sse("projects", projects))
            clients.add(res)
            req.on("close", () => clients.delete(res))
            return
        }

        if (method === "GET" && parts.length === 1 && parts[0] === "projects") return send(res, 200, listProjects())

        if (parts[0] !== "projects" || !parts[1]) return fail(res, 404, "not found")
        const { id } = findProject(parts[1])

        if (method === "GET" && parts.length === 2) return send(res, 200, getProject(id))
        if (method === "GET" && parts.length === 4 && parts[2] === "detail") return send(res, 200, readDetail(id, parts[3]))

        if (method === "DELETE" && parts.length === 2) {
            const refused = refusal(req)
            if (refused) return fail(res, 403, refused)
            await forget(id)
            return send(res, 200, { id } satisfies UpgoForgetResponse)
        }

        const action = parts.slice(2).join("/")
        if (method === "POST" && ["ops", "rename", "suggestions/restore"].includes(action)) {
            const refused = refusal(req)
            if (refused) return fail(res, 403, refused)
            if (!req.headers["content-type"]?.startsWith("application/json")) return fail(res, 415, "expected application/json")
            const raw = await readBody(req)
            let body: unknown
            try {
                body = JSON.parse(raw)
            } catch {
                return fail(res, 400, "body is not valid JSON")
            }
            if (action === "rename") {
                const { to } = check(renameBody, body, "request")
                return send(res, 200, { id: to, ...(await renameProject(id, to)) } satisfies UpgoRenameResponse)
            }
            // The project may have been renamed or dropped while the body came in.
            const { path } = findProject(id)
            if (action === "ops") await applyOp(path, check(opSchema, body, "operation"), today())
            else {
                const { restore } = check(restoreSchema, body, "request")
                await updateSuggestions(path, (list) => restoreSuggestions(list, restore))
            }
            return send(res, 200, getProject(id))
        }

        return fail(res, ["GET", "POST", "DELETE"].includes(method) ? 404 : 405, "not found")
    }

    function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): void {
        if (req.method !== "GET" && req.method !== "HEAD") return fail(res, 405, "method not allowed")
        const index = join(staticDir, "index.html")
        if (!existsSync(index)) {
            res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", ...SECURITY_HEADERS })
            res.end("upgo dashboard is not built yet: run `npm run build` in the upgo folder.\n")
            return
        }
        const candidate = resolve(staticDir, `.${decodeURIComponent(pathname)}`)
        const file = inside(staticDir, candidate) && existsSync(candidate) && statSync(candidate).isFile() ? candidate : index
        res.writeHead(200, {
            "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
            "Cache-Control": file === index ? "no-store" : "public, max-age=31536000, immutable",
            ...SECURITY_HEADERS,
        })
        res.end(req.method === "HEAD" ? undefined : readFileSync(file))
    }

    const server = http.createServer(async (req, res) => {
        try {
            if (!authorities().includes(req.headers.host ?? "")) return fail(res, 403, "unknown host")
            const { pathname } = new URL(req.url ?? "/", "http://upgo")
            if (pathname === "/api" || pathname.startsWith("/api/")) {
                await api(req, res, pathname.split("/").slice(2).filter(Boolean).map(decodeURIComponent))
            } else serveStatic(req, res, pathname)
        } catch (e) {
            if (res.headersSent) return void res.end()
            if (e instanceof UpgoError) return fail(res, e.status, e.message.split("\n")[0].replace(/:$/, ""), e.details)
            fail(res, 500, (e as Error).message)
        }
    })

    await new Promise<void>((ok, no) => {
        server.once("error", no)
        server.listen(port, HOST, () => ok())
    }).catch((e: unknown) => {
        // Open watchers would keep a failed `upgo ui` alive.
        regWatcher?.close()
        for (const w of watchers.values()) w.close()
        throw e
    })
    port = (server.address() as { port: number }).port
    const heartbeat = setInterval(() => {
        for (const res of clients) res.write(": ping\n\n")
    }, 25_000)

    return {
        url: `http://${HOST}:${port}`,
        port,
        close: async () => {
            clearInterval(heartbeat)
            for (const t of timers.values()) clearTimeout(t)
            for (const w of watchers.values()) w.close()
            regWatcher?.close()
            for (const res of clients) res.end()
            clients.clear()
            server.closeAllConnections()
            await new Promise<void>((ok) => server.close(() => ok()))
        },
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const { url } = await startServer({ port: Number(process.env.UPGO_PORT) || 4141 })
    process.stdout.write(`upgo dashboard on ${url}\n`)
}
