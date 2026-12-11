import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ARCHIVE, writeArchive } from "../src/core/archive.ts"
import { readRegistry } from "../src/core/registry.ts"
import { readSuggestions, SUGGESTIONS } from "../src/core/suggestions.ts"
import { render } from "../src/core/render.ts"
import { GOALS, MD, readGoals } from "../src/core/store.ts"
import { stripVTControlCharacters } from "node:util"
import { main } from "../cli.ts"
import { cli } from "./cliHarness.ts"
import { fixture, isolateRegistry, makeProject, tempDir } from "./helpers.ts"

beforeEach(() => isolateRegistry())

const ok = (r: ReturnType<typeof cli>) => {
    expect(r.err).toBe("")
    expect(r.code).toBe(0)
    return r.out
}
const fails = (r: ReturnType<typeof cli>, message: RegExp) => {
    expect(r.code).toBe(1)
    expect(r.err).toMatch(message)
}
const gitInit = (dir: string) => execFileSync("git", ["init", "-q", "."], { cwd: dir })
const items = (dir: string) => readGoals(dir).items
const item = (dir: string, id: string) => items(dir).find((i) => i.id === id)

async function registered(file = fixture()) {
    const dir = await makeProject(file)
    ok(cli(["init", "--no-hooks"], { cwd: dir }))
    return dir
}

describe("help and errors", () => {
    it("prints help", () => {
        expect(ok(cli(["help"], { cwd: tempDir() }))).toMatch(/^upgo: structured goals/)
        expect(ok(cli([], { cwd: tempDir() }))).toMatch(/upgo list/)
    })

    it("rejects unknown commands and flags", () => {
        fails(cli(["nope"], { cwd: tempDir() }), /unknown command `nope`/)
        fails(cli(["list", "--bogus"], { cwd: tempDir() }), /bogus/)
    })

    it("explains a folder without a project", () => {
        fails(cli(["list"], { cwd: tempDir() }), /no goals.json in .* \(run `upgo init`/)
    })
})

describe("init", () => {
    it("creates, registers and installs both hooks in a git repo", () => {
        const dir = join(tempDir(), "My Repo")
        mkdirSync(dir)
        gitInit(dir)
        const out = ok(cli(["init", "--purpose", "Ship it"], { cwd: dir }))
        expect(out).toMatch(/registered `my-repo`/)
        expect(out).toMatch(/git hook: installed/)
        expect(out).toMatch(/Claude hook: installed/)
        expect(readGoals(dir)).toMatchObject({ project: "my-repo", purpose: "Ship it", items: [] })
        expect(readFileSync(join(dir, MD), "utf8")).toBe(render(readGoals(dir)))
        expect(readRegistry()).toEqual([{ id: "my-repo", path: dir }])
        const hook = readFileSync(join(dir, ".git", "hooks", "pre-commit"), "utf8")
        expect(hook).toMatch(/^#!\/bin\/sh\n# upgo:/)
        expect(hook).toContain('check --dir "." || exit 1')
        const settings = JSON.parse(readFileSync(join(dir, ".claude", "settings.json"), "utf8"))
        expect(settings.hooks.PreToolUse[0].matcher).toBe("Edit|Write|MultiEdit|NotebookEdit")
        expect(settings.hooks.PreToolUse[0].hooks[0].command).toMatch(/cli\.ts" hook$/)
        expect(out).toMatch(/\.gitignore: added \/suggestions\.json/)
        expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe("/suggestions.json\n")
    })

    it("is idempotent", () => {
        const dir = tempDir()
        gitInit(dir)
        writeFileSync(join(dir, ".gitignore"), "node_modules")
        // Tracked before init: git skips ignore rules for it unless asked not to.
        writeFileSync(join(dir, "suggestions.json"), "{}")
        execFileSync("git", ["add", "suggestions.json"], { cwd: dir })
        ok(cli(["init"], { cwd: dir }))
        const out = ok(cli(["init"], { cwd: dir }))
        expect(out).not.toMatch(/gitignore/)
        expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe("node_modules\n/suggestions.json\n")
        expect(out).toMatch(/git hook: already installed/)
        expect(out).toMatch(/Claude hook: already installed/)
        expect(JSON.parse(readFileSync(join(dir, ".claude", "settings.json"), "utf8")).hooks.PreToolUse).toHaveLength(1)
        expect(readRegistry()).toHaveLength(1)
    })

    it("repoints hooks left by upgo at another path", () => {
        const dir = tempDir()
        gitInit(dir)
        mkdirSync(join(dir, ".claude"))
        writeFileSync(join(dir, ".claude", "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: 'node "/old/upgo/cli.ts" hook' }] }] } }))
        writeFileSync(join(dir, ".git", "hooks", "pre-commit"), '#!/bin/sh\n# upgo: x\nnode "/old/upgo/cli.ts" check --dir "." || exit 1\n')
        const out = ok(cli(["init"], { cwd: dir }))
        expect(out).toMatch(/git hook: updated/)
        expect(out).toMatch(/Claude hook: updated/)
        const hook = readFileSync(join(dir, ".git", "hooks", "pre-commit"), "utf8")
        expect(hook).not.toContain("/old/")
        expect(hook.match(/check --dir "\."/g)).toHaveLength(1)
        const pre = JSON.parse(readFileSync(join(dir, ".claude", "settings.json"), "utf8")).hooks.PreToolUse
        expect(pre).toHaveLength(1)
        expect(pre[0].hooks[0].command).toMatch(/^node "[^"]*cli\.ts" hook$/)
        expect(pre[0].hooks[0].command).not.toContain("/old/")
    })

    it("keeps existing settings and an existing pre-commit hook", () => {
        const dir = tempDir()
        gitInit(dir)
        mkdirSync(join(dir, ".claude"))
        writeFileSync(join(dir, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, hooks: { PreToolUse: [{ matcher: "Bash", hooks: [] }], Stop: [] } }))
        writeFileSync(join(dir, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho mine\nexit 0\n")
        ok(cli(["init"], { cwd: dir }))
        const settings = JSON.parse(readFileSync(join(dir, ".claude", "settings.json"), "utf8"))
        expect(settings.permissions).toEqual({ allow: ["Bash(ls)"] })
        expect(settings.hooks.Stop).toEqual([])
        expect(settings.hooks.PreToolUse.map((e: { matcher: string }) => e.matcher)).toEqual(["Bash", "Edit|Write|MultiEdit|NotebookEdit"])
        const hook = readFileSync(join(dir, ".git", "hooks", "pre-commit"), "utf8")
        expect(hook.indexOf("# upgo:")).toBeLessThan(hook.indexOf("exit 0"))
        expect(hook).toContain("echo mine")
    })

    it("refuses to clobber broken settings, skips git outside a repo, honors --no-hooks", () => {
        const broken = tempDir()
        mkdirSync(join(broken, ".claude"))
        writeFileSync(join(broken, ".claude", "settings.json"), "{ nope")
        fails(cli(["init"], { cwd: broken }), /settings.json is not valid JSON/)
        expect(readFileSync(join(broken, ".claude", "settings.json"), "utf8")).toBe("{ nope")

        const plain = tempDir()
        expect(ok(cli(["init"], { cwd: plain }))).toMatch(/git hook: skipped \(not a git repo\)/)

        const bare = tempDir()
        expect(ok(cli(["init", "--no-hooks"], { cwd: bare }))).not.toMatch(/hook/)
        expect(existsSync(join(bare, ".claude"))).toBe(false)
        expect(existsSync(join(bare, ".gitignore"))).toBe(false)
    })

    it("uses the existing goals.json id and refuses a different one or a taken id", async () => {
        const dir = await makeProject()
        expect(ok(cli(["init", "--no-hooks"], { cwd: dir }))).toMatch(/registered `demo`/)
        fails(cli(["init", "--no-hooks", "--id", "other"], { cwd: dir }), /already names this project `demo`/)
        const clash = await makeProject()
        fails(cli(["init", "--no-hooks"], { cwd: clash }), /`demo` is already registered/)
    })

    it("creates nothing when the new project's id is taken, so a second try with --id works", async () => {
        await registered()
        const dir = tempDir()
        fails(cli(["init", "--no-hooks", "--id", "demo"], { cwd: dir }), /`demo` is already registered/)
        expect(existsSync(join(dir, GOALS))).toBe(false)
        expect(ok(cli(["init", "--no-hooks", "--id", "other"], { cwd: dir }))).toMatch(/registered `other`/)
    })

    it("sets the purpose of an existing project under the lock", async () => {
        const dir = await makeProject()
        writeFileSync(join(dir, `${GOALS}.lock`), "someone")
        fails(cli(["init", "--no-hooks", "--purpose", "New"], { cwd: dir }), /locked by another writer/)
        expect(readGoals(dir).purpose).toBe("Demo project")
    })
})

describe("terminal view", () => {
    it("prints the upex-style layout on a tty", async () => {
        const dir = await registered()
        let out = ""
        const io = { out: (s: string) => void (out += s), err: (s: string) => void (out += s), stdin: async () => "", tty: true }
        const run = async (args: string[]) => {
            out = ""
            await main(args, io)
            return stripVTControlCharacters(out)
        }
        const list = await run(["list", "--dir", dir])
        expect(list).toMatch(/^\n {2}upgo {3}Goals {3}demo\n {2}─+\n {2}1 {2}Core\n {4}alpha +Alpha +now\n {4}beta +Beta +next +partial\n/)
        expect(list).toMatch(/\n {2}─+\n {2}5 items\n\n$/)
        expect(await run(["show", "beta", "--dir", dir])).toMatch(/^\n {2}upgo {3}Beta\n {2}─+\n {2}beta {3}§1 Core · next · partial/)
        expect(await run(["section", "list", "--dir", dir])).toMatch(/\n {2}1 {2}Core {3}3 open\n/)
        expect(await run(["help"])).toMatch(/\n {2}Reading\n {4}upgo list /)
        expect(await run(["done", "alpha", "--dir", dir])).toBe("  done alpha\n")
        expect(await run(["show", "nope", "--dir", dir])).toMatch(/^\n {2}upgo: no item `nope`/)
    })
})

describe("reading", () => {
    it("lists open items by default, grouped by section", async () => {
        const out = ok(cli(["list"], { cwd: await registered() }))
        expect(out).toBe(
            ["## 1. Core", "- `alpha` Alpha (now)", "- `beta` Beta (next, partial)", "- `gamma` Gamma (way later)", "", "## 2. UI", "- `delta` Delta (later)", "- `epsilon` Epsilon (maybe)", "", "5 items", ""].join("\n"),
        )
    })

    it("filters by phase, status, section, search and --all", async () => {
        const cwd = await registered()
        const idsOf = (out: string) => [...out.matchAll(/`([a-z-]+)`/g)].map((m) => m[1])
        expect(idsOf(ok(cli(["list", "--phase", "wayLater,maybe"], { cwd })))).toEqual(["gamma", "epsilon"])
        expect(idsOf(ok(cli(["list", "--status", "done,dropped"], { cwd })))).toEqual(["zeta", "eta"])
        expect(idsOf(ok(cli(["list", "--all", "--section", "2"], { cwd })))).toEqual(["delta", "epsilon", "zeta"])
        expect(idsOf(ok(cli(["list", "--search", "ALPHA BODY"], { cwd })))).toEqual(["alpha"])
        expect(idsOf(ok(cli(["list", "--search", "src/a.ts"], { cwd })))).toEqual(["alpha"])
        expect(ok(cli(["list", "--search", "zzz"], { cwd }))).toBe("no matching items\n")
        // Field names are not content: every item has a `status` key.
        expect(ok(cli(["list", "--search", "status"], { cwd }))).toBe("no matching items\n")
        expect(ok(cli(["list", "--search", "files"], { cwd }))).toBe("no matching items\n")
        fails(cli(["list", "--phase", "soon"], { cwd }), /--phase must be one of/)
        fails(cli(["list", "--section", "x"], { cwd }), /whole number/)
    })

    it("shows an item, a trap, and an item of another project", async () => {
        const cwd = await registered()
        expect(ok(cli(["show", "alpha"], { cwd }))).toBe(
            ["`alpha` Alpha", "§1 Core · now · planned · S · all", "", "Alpha body", "", "files: src/a.ts", "created 2026-10-01, updated 2026-10-01", ""].join("\n"),
        )
        expect(ok(cli(["show", "lock-trap"], { cwd }))).toMatch(/^trap `lock-trap` Locks are per file\n\nNever hold two/)
        expect(ok(cli(["show", "demo:beta"], { cwd: tempDir() }))).toMatch(/^`beta` Beta/)
        fails(cli(["show", "nope"], { cwd }), /no item `nope`/)
        fails(cli(["show", "ghost:x"], { cwd }), /no registered project `ghost`/)
    })

    it("takes a unique id prefix and suggests the closest id on a typo", async () => {
        const cwd = await registered()
        expect(ok(cli(["show", "alp"], { cwd }))).toMatch(/^`alpha` Alpha/)
        expect(ok(cli(["show", "lock"], { cwd }))).toMatch(/^trap `lock-trap`/)
        fails(cli(["show", "e"], { cwd }), /`e` matches several: `epsilon`, `eta`/)
        fails(cli(["show", "alpah"], { cwd }), /no item `alpah` in demo \(did you mean `alpha`\?\)/)
        expect(ok(cli(["done", "gam"], { cwd }))).toBe("done gamma\n")
        expect(ok(cli(["edit", "del", "--title", "D"], { cwd }))).toBe("edited delta\n")
        expect(item(cwd, "delta")?.title).toBe("D")
        fails(cli(["drop", "bta", "--reason", "x"], { cwd }), /did you mean `beta`/)
        fails(cli(["delete", "bet"], { cwd }), /no item `bet` in demo \(did you mean `beta`\?\)/)
    })

    it("lists projects, including unreadable ones", async () => {
        const cwd = await registered()
        expect(ok(cli(["projects"], { cwd }))).toMatch(/^demo {2}5 open {2}/)
        writeFileSync(join(cwd, GOALS), "{")
        expect(ok(cli(["projects"], { cwd }))).toMatch(/^demo {2}unreadable: goals.json is not valid JSON/)
    })
})

describe("writing", () => {
    it("adds with every field", async () => {
        const cwd = await registered()
        const args = ["add", "Brand new", "--section", "2", "--phase", "next", "--status", "partial", "--size", "M", "--scope", "web, desktop", "--body", "Why", "--detail", "docs/x.md"]
        expect(ok(cli([...args, "--related", "demo:alpha", "--files", "a.ts", "--files", "b.ts", "--trap", "careful"], { cwd }))).toBe("added brand-new\n")
        expect(item(cwd, "brand-new")).toMatchObject({
            section: 2,
            phase: "next",
            status: "partial",
            size: "M",
            scope: ["web", "desktop"],
            body: "Why",
            detail: "docs/x.md",
            related: ["demo:alpha"],
            pointers: { files: ["a.ts", "b.ts"], trap: ["careful"] },
        })
        expect(readFileSync(join(cwd, MD), "utf8")).toContain("`brand-new` Brand new (next, partial)")
    })

    it("adds with defaults and an explicit id, rejecting bad input", async () => {
        const cwd = await registered()
        ok(cli(["add", "Plain", "--section", "1", "--id", "custom-id"], { cwd }))
        expect(item(cwd, "custom-id")).toMatchObject({ phase: "later", status: "planned" })
        fails(cli(["add", "--section", "1"], { cwd }), /missing title/)
        fails(cli(["add", "X", "--section", "1", "--size", "XL"], { cwd }), /--size must be one of: S, M, L/)
        fails(cli(["add", "X", "--section", "9"], { cwd }), /no section 9/)
        fails(cli(["add", "X", "--section", "1", "--id", "alpha"], { cwd }), /already exists/)
        fails(cli(["add", "X", "--section", "1", "--id", "Bad Id"], { cwd }), /lowercase slug/)
        fails(cli(["add", "Dash \u2014 here", "--section", "1"], { cwd }), /em dash/)
    })

    it("edits fields, replaces one pointer key, clears fields", async () => {
        const cwd = await registered()
        ok(cli(["edit", "alpha", "--title", "Alpha 2", "--phase", "next", "--how", "carefully"], { cwd }))
        expect(item(cwd, "alpha")).toMatchObject({ title: "Alpha 2", phase: "next", pointers: { files: ["src/a.ts"], how: ["carefully"] } })
        ok(cli(["edit", "alpha", "--files", "src/z.ts"], { cwd }))
        expect(item(cwd, "alpha")?.pointers).toEqual({ files: ["src/z.ts"], how: ["carefully"] })
        ok(cli(["edit", "alpha", "--clear", "size,body,pointers"], { cwd }))
        const a = item(cwd, "alpha")!
        expect(a.size).toBeUndefined()
        expect(a.body).toBeUndefined()
        expect(a.pointers).toBeUndefined()
        fails(cli(["edit", "alpha"], { cwd }), /nothing to change/)
        fails(cli(["edit", "alpha", "--id", "x"], { cwd }), /ids cannot be changed/)
        fails(cli(["edit", "alpha", "--clear", "title"], { cwd }), /--clear must be one of/)
        fails(cli(["edit", "nope", "--title", "x"], { cwd }), /no item `nope`/)
    })

    it("marks done, drops with a reason, reopens and deletes", async () => {
        const cwd = await registered()
        expect(ok(cli(["done", "alpha", "--note", "shipped"], { cwd }))).toBe("done alpha\n")
        expect(item(cwd, "alpha")).toMatchObject({ status: "done", note: "shipped" })
        fails(cli(["drop", "beta"], { cwd }), /missing --reason/)
        expect(ok(cli(["drop", "beta", "--reason", "not worth it"], { cwd }))).toBe("dropped beta\n")
        expect(item(cwd, "beta")).toMatchObject({ status: "dropped", note: "not worth it" })
        expect(ok(cli(["reopen", "beta"], { cwd }))).toBe("reopened beta\n")
        expect(item(cwd, "beta")?.status).toBe("planned")
        expect(ok(cli(["delete", "beta"], { cwd }))).toBe("deleted beta\n")
        expect(item(cwd, "beta")).toBeUndefined()
        const md = readFileSync(join(cwd, MD), "utf8")
        expect(md).not.toContain("`alpha`")
        expect(md).not.toContain("`beta`")
    })

    it("starts and stops work on an item", async () => {
        const cwd = await registered()
        expect(ok(cli(["start", "alpha"], { cwd }))).toBe("working on alpha\n")
        expect(item(cwd, "alpha")?.working).toMatch(/^\d{4}-\d\d-\d\dT/)
        expect(readFileSync(join(cwd, MD), "utf8")).toContain("`alpha` Alpha (now, working on)")
        expect(ok(cli(["next"], { cwd }))).toMatch(/^`beta`/)
        expect(ok(cli(["stop", "alpha"], { cwd }))).toBe("stopped alpha\n")
        expect(item(cwd, "alpha")?.working).toBeUndefined()
        ok(cli(["start", "alpha"], { cwd }))
        ok(cli(["done", "alpha"], { cwd }))
        expect(item(cwd, "alpha")?.working).toBeUndefined()
        fails(cli(["start", "alpha"], { cwd }), /is done, reopen it first/)
    })

    it("frees a mark older than 12 hours and clears it on the next write", async () => {
        const stale = fixture()
        stale.items[0].working = "2020-01-01T00:00:00.000Z"
        const cwd = await registered(stale)
        expect(ok(cli(["next"], { cwd }))).toMatch(/^`alpha`/)
        expect(ok(cli(["show", "alpha"], { cwd }))).not.toContain("working on")
        expect(item(cwd, "alpha")?.working).toBe("2020-01-01T00:00:00.000Z")
        ok(cli(["edit", "beta", "--size", "M"], { cwd }))
        expect(item(cwd, "alpha")).not.toHaveProperty("working")
        expect(item(cwd, "alpha")?.updated).toBe(stale.items[0].updated)
        expect(readFileSync(join(cwd, MD), "utf8")).toContain("`alpha` Alpha (now)")
    })

    it("moves items every way", async () => {
        const cwd = await registered()
        const order = () => items(cwd).map((i) => i.id)
        ok(cli(["move", "gamma", "--up"], { cwd }))
        expect(order().slice(0, 3)).toEqual(["alpha", "gamma", "beta"])
        ok(cli(["move", "alpha", "--down"], { cwd }))
        expect(order().slice(0, 3)).toEqual(["gamma", "alpha", "beta"])
        ok(cli(["move", "beta", "--before", "gamma"], { cwd }))
        expect(order().slice(0, 3)).toEqual(["beta", "gamma", "alpha"])
        ok(cli(["move", "beta", "--after", "delta"], { cwd }))
        expect(item(cwd, "beta")?.section).toBe(2)
        ok(cli(["move", "beta", "--section", "3"], { cwd }))
        expect(order().at(-1)).toBe("beta")
        fails(cli(["move", "beta"], { cwd }), /give --section/)
        fails(cli(["move", "beta", "--up", "--down"], { cwd }), /either --up or --down/)
    })

    it("manages sections", async () => {
        const cwd = await registered()
        expect(ok(cli(["section", "list"], { cwd }))).toBe("1. Core (3 open)\n2. UI (2 open)\n3. Empty (0 open)\n")
        expect(ok(cli(["section", "add", "Later stuff"], { cwd }))).toBe("added section 4\n")
        ok(cli(["section", "add", "Ten", "--n", "10"], { cwd }))
        ok(cli(["section", "rename", "4", "Soon"], { cwd }))
        ok(cli(["section", "move", "10", "--before", "1"], { cwd }))
        expect(readGoals(cwd).sections.map((s) => `${s.n}:${s.title}`)).toEqual(["10:Ten", "1:Core", "2:UI", "3:Empty", "4:Soon"])
        ok(cli(["section", "move", "10"], { cwd }))
        expect(readGoals(cwd).sections.at(-1)?.n).toBe(10)
        ok(cli(["section", "delete", "4"], { cwd }))
        fails(cli(["section", "delete", "1"], { cwd }), /still holds 3 items/)
        fails(cli(["section", "rename", "x", "y"], { cwd }), /whole number/)
        fails(cli(["section", "explode"], { cwd }), /usage: upgo section/)
    })

    it("manages traps and the purpose", async () => {
        const cwd = await registered()
        expect(ok(cli(["trap", "add", "Mind the gap", "--body", "Really"], { cwd }))).toBe("added trap mind-the-gap\n")
        ok(cli(["trap", "edit", "mind-the-gap", "--title", "Gap", "--body", ""], { cwd }))
        expect(readGoals(cwd).traps[1]).toEqual({ id: "mind-the-gap", title: "Gap" })
        expect(ok(cli(["trap", "list"], { cwd }))).toBe("`lock-trap` Locks are per file\n`mind-the-gap` Gap\n")
        ok(cli(["trap", "delete", "mind-the-gap"], { cwd }))
        expect(readGoals(cwd).traps).toHaveLength(1)
        ok(cli(["purpose", "New aim"], { cwd }))
        expect(readGoals(cwd).purpose).toBe("New aim")
        ok(cli(["purpose", "--clear"], { cwd }))
        expect(readGoals(cwd).purpose).toBeUndefined()
    })

    it("manages suggestions in suggestions.json, never goals.json", async () => {
        const cwd = await registered()
        const goals = readFileSync(join(cwd, GOALS), "utf8")
        expect(ok(cli(["suggestion", "list"], { cwd }))).toBe("no suggestions\n")
        expect(ok(cli(["suggestion", "add", "Dark mode", "--body", "Users asked"], { cwd }))).toBe("suggested dark-mode\n")
        expect(ok(cli(["suggestion", "add", "Dark mode", "--force"], { cwd }))).toBe("suggested dark-mode-2\n")
        expect(ok(cli(["suggestion", "list"], { cwd }))).toBe("`dark-mode` Dark mode\n`dark-mode-2` Dark mode\n")
        expect(JSON.parse(readFileSync(join(cwd, "suggestions.json"), "utf8")).suggestions[0]).toMatchObject({ id: "dark-mode", title: "Dark mode", body: "Users asked" })
        fails(cli(["suggestion", "add", "Bad \u2014 dash"], { cwd }), /em dash/)
        fails(cli(["suggestion", "add", "x".repeat(201)], { cwd }), /refusing to save an invalid suggestions\.json/)
        fails(cli(["suggestion", "delete", "ghost"], { cwd }), /no suggestion `ghost`/)
        expect(ok(cli(["suggestion", "delete", "dark-mode", "dark-mode-2"], { cwd }))).toBe("deleted dark-mode, dark-mode-2\n")
        expect(ok(cli(["suggestion", "list"], { cwd }))).toBe("no suggestions\n")
        fails(cli(["suggestion", "nope"], { cwd }), /usage: upgo suggestion/)
        expect(readFileSync(join(cwd, GOALS), "utf8")).toBe(goals)
    })

    it("promotes a suggestion to a goal and removes it", async () => {
        const cwd = await registered()
        ok(cli(["suggestion", "add", "Dark mode", "--body", "Users asked"], { cwd }))
        fails(cli(["suggestion", "promote", "dark-mode"], { cwd }), /missing --section/)
        fails(cli(["suggestion", "promote", "ghost", "--section", "1"], { cwd }), /no suggestion `ghost`/)
        expect(ok(cli(["suggestion", "promote", "dark-mode", "--section", "1", "--phase", "next"], { cwd }))).toBe("promoted dark-mode to dark-mode\n")
        expect(items(cwd).find((i) => i.id === "dark-mode")).toMatchObject({ title: "Dark mode", body: "Users asked", section: 1, phase: "next", status: "planned" })
        expect(ok(cli(["suggestion", "list"], { cwd }))).toBe("no suggestions\n")
    })

    it("keeps section and size hints on a suggestion and uses them on promote", async () => {
        const cwd = await registered()
        fails(cli(["suggestion", "add", "Ghost", "--section", "99"], { cwd }), /no section 99/)
        fails(cli(["suggestion", "add", "Big", "--size", "XL"], { cwd }), /--size must be one of/)
        ok(cli(["suggestion", "add", "Offline", "--section", "1", "--size", "M"], { cwd }))
        expect(ok(cli(["suggestion", "list"], { cwd }))).toBe("`offline` Offline (§1, M)\n")
        ok(cli(["suggestion", "promote", "offline"], { cwd }))
        expect(items(cwd).find((i) => i.id === "offline")).toMatchObject({ section: 1, size: "M", phase: "later" })
    })

    it("refuses a suggestion that repeats a goal or suggestion unless --force", async () => {
        const cwd = await registered()
        fails(cli(["suggestion", "add", "Eta"], { cwd }), /already there[\s\S]*goal `eta` Eta \(dropped: not needed\)/)
        fails(cli(["suggestion", "add", "The alpha"], { cwd }), /goal `alpha`/)
        ok(cli(["suggestion", "add", "Offline sync for notes"], { cwd }))
        fails(cli(["suggestion", "add", "Offline notes sync"], { cwd }), /suggestion `offline-sync-for-notes`/)
        expect(ok(cli(["suggestion", "add", "Offline mode"], { cwd }))).toBe("suggested offline-mode\n")
        expect(ok(cli(["suggestion", "add", "Eta", "--force"], { cwd }))).toBe("suggested eta\n")
    })

    it("edits a suggestion in place", async () => {
        const cwd = await registered()
        ok(cli(["suggestion", "add", "Offline", "--body", "Why", "--section", "1", "--size", "M", "--related", "demo:alpha"], { cwd }))
        fails(cli(["suggestion", "edit", "offline"], { cwd }), /nothing to change/)
        fails(cli(["suggestion", "edit", "ghost", "--title", "X"], { cwd }), /no suggestion `ghost`/)
        fails(cli(["suggestion", "edit", "offline", "--section", "99"], { cwd }), /no section 99/)
        ok(cli(["suggestion", "edit", "offline", "--title", "Offline first", "--size", "L", "--clear", "body,section", "--related", ""], { cwd }))
        const [s] = JSON.parse(readFileSync(join(cwd, "suggestions.json"), "utf8")).suggestions
        expect(s).toEqual({ id: "offline", title: "Offline first", size: "L", created: s.created })
    })

    it("keeps related refs on a suggestion and carries them to the goal", async () => {
        const cwd = await registered()
        fails(cli(["suggestion", "add", "Linked", "--related", "demo:ghost"], { cwd }), /bad --related[\s\S]*`demo:ghost` does not exist/)
        ok(cli(["suggestion", "add", "Linked", "--section", "1", "--related", "demo:alpha"], { cwd }))
        ok(cli(["suggestion", "promote", "linked"], { cwd }))
        expect(item(cwd, "linked")).toMatchObject({ related: ["demo:alpha"] })
    })

    it("drops suggestions as dropped goals with a reason", async () => {
        const cwd = await registered()
        ok(cli(["suggestion", "add", "Kiosk", "--section", "2", "--size", "S", "--body", "Why"], { cwd }))
        ok(cli(["suggestion", "add", "Widgets"], { cwd }))
        fails(cli(["suggestion", "drop", "kiosk"], { cwd }), /missing --reason/)
        fails(cli(["suggestion", "drop", "ghost", "--reason", "no"], { cwd }), /no suggestion `ghost`/)
        expect(ok(cli(["suggestion", "drop", "kiosk", "widgets", "--reason", "not for us"], { cwd }))).toBe("dropped kiosk, widgets\n")
        expect(item(cwd, "kiosk")).toMatchObject({ section: 2, size: "S", body: "Why", status: "dropped", note: "not for us", phase: "later" })
        expect(item(cwd, "widgets")).toMatchObject({ section: 1, status: "dropped" })
        expect(ok(cli(["suggestion", "list"], { cwd }))).toBe("no suggestions\n")
        expect(ok(cli(["check"], { cwd }))).toMatch(/^ok/)
    })

    it("says the goal is saved when the suggestion cannot be removed", async () => {
        const cwd = await registered()
        ok(cli(["suggestion", "add", "Kiosk", "--section", "1"], { cwd }))
        writeFileSync(join(cwd, "suggestions.json.lock"), "held")
        fails(cli(["suggestion", "promote", "kiosk"], { cwd }), /promoted kiosk to kiosk, but suggestions.json could not be updated .*upgo suggestion delete kiosk/)
        expect(item(cwd, "kiosk")).toMatchObject({ section: 1 })
    })

    it("prints compact context for agents", async () => {
        const cwd = await registered()
        ok(cli(["suggestion", "add", "Kiosk"], { cwd }))
        expect(ok(cli(["suggestion", "context"], { cwd }))).toBe(
            [
                "demo: Demo project",
                "sections: 1. Core; 2. UI; 3. Empty",
                "open (5): Alpha; Beta; Gamma; Delta; Epsilon",
                "done (1): Zeta",
                "dropped (1), never suggest again:",
                "- Eta (not needed)",
                "pending suggestions (1): Kiosk",
                "",
            ].join("\n"),
        )
    })

    it("targets another project with --dir and --project", async () => {
        const target = await registered()
        const nested = join(target, "deep", "er")
        mkdirSync(nested, { recursive: true })
        ok(cli(["done", "alpha"], { cwd: nested }))
        ok(cli(["done", "beta", "--dir", target], { cwd: tempDir() }))
        ok(cli(["done", "delta", "--project", "demo"], { cwd: tempDir() }))
        expect(items(target).filter((i) => i.status === "done").map((i) => i.id)).toEqual(["alpha", "beta", "delta", "zeta"])
        fails(cli(["list", "--project", "ghost"], { cwd: tempDir() }), /no registered project `ghost`/)
    })
})

describe("check, render, forget", () => {
    it("passes a clean project and fails a hand-edited one, then render fixes it", async () => {
        const cwd = await registered()
        expect(ok(cli(["check"], { cwd }))).toBe(`ok: ${cwd.split(/[\\/]/).pop()}\n`)
        writeFileSync(join(cwd, MD), "# edited by hand\n")
        const r = cli(["check"], { cwd })
        expect(r.code).toBe(1)
        expect(r.err).toMatch(/1 issue\n {2}- goals.md is out of date/)
        ok(cli(["render"], { cwd }))
        ok(cli(["check"], { cwd }))
    })

    it("fixes missing dates and a stale goals.md with --fix, leaves the rest to report", async () => {
        const cwd = await registered()
        const raw = JSON.parse(readFileSync(join(cwd, GOALS), "utf8"))
        delete raw.items[0].created
        delete raw.items[1].updated
        writeFileSync(join(cwd, GOALS), JSON.stringify(raw))
        writeFileSync(join(cwd, MD), "# edited by hand\n")
        const name = cwd.split(/[\\/]/).pop()
        expect(ok(cli(["check", "--fix"], { cwd }))).toBe(`fixed ${name}: filled missing dates on 2 items\nfixed ${name}: regenerated goals.md\nok: ${name}\n`)
        expect([item(cwd, "alpha")?.created, item(cwd, "beta")?.updated]).toEqual(["2026-10-01", "2026-10-01"])
        expect(ok(cli(["check", "--fix"], { cwd }))).toBe(`ok: ${name}\n`)
        const dup = JSON.parse(readFileSync(join(cwd, GOALS), "utf8"))
        dup.items.push({ ...dup.items[2] })
        writeFileSync(join(cwd, GOALS), JSON.stringify(dup))
        writeFileSync(join(cwd, MD), "# edited by hand\n")
        const r = cli(["check", "--fix"], { cwd })
        expect([r.code, r.out]).toEqual([1, ""])
        expect(r.err).toMatch(/duplicate item id `gamma`/)
    })

    it("checks every registered project with --all", async () => {
        const good = await registered()
        const bad = await makeProject({ ...fixture(), project: "bad" })
        ok(cli(["init", "--no-hooks"], { cwd: bad }))
        writeFileSync(join(bad, GOALS), "{")
        const r = cli(["check", "--all"], { cwd: good })
        expect(r.code).toBe(1)
        expect(r.out).toBe("ok: demo\n")
        expect(r.err).toMatch(/^bad: 1 issue/)
    })

    it("renames a project and repoints every ref to it", async () => {
        const withRef = (project: string, id: string, ref: string) => ({ ...fixture(), project, items: fixture().items.map((i) => (i.id === id ? { ...i, related: [ref] } : i)) })
        const cwd = await registered(withRef("demo", "beta", "demo:alpha"))
        await writeArchive(cwd, "demo", [])
        const other = await makeProject(withRef("other", "alpha", "demo:beta"))
        writeFileSync(join(other, SUGGESTIONS), JSON.stringify({ version: 1, suggestions: [{ id: "idea", title: "Idea", related: ["demo:gamma"], created: "2026-10-01" }] }))
        ok(cli(["init", "--no-hooks"], { cwd: other }))
        expect(ok(cli(["rename", "demo", "demo-two"], { cwd }))).toBe("renamed demo to demo-two\nupdated refs in: other\n")
        expect(readRegistry().map((e) => e.id)).toEqual(["demo-two", "other"])
        expect(readGoals(cwd).project).toBe("demo-two")
        expect(readFileSync(join(cwd, MD), "utf8")).toMatch(/^# demo-two: goals/)
        expect(item(cwd, "beta")?.related).toEqual(["demo-two:alpha"])
        expect(JSON.parse(readFileSync(join(cwd, ARCHIVE), "utf8")).project).toBe("demo-two")
        expect(item(other, "alpha")?.related).toEqual(["demo-two:beta"])
        expect(readSuggestions(other)[0].related).toEqual(["demo-two:gamma"])
        ok(cli(["check", "--all"], { cwd }))
        fails(cli(["rename", "demo", "x"], { cwd }), /no registered project `demo`/)
        fails(cli(["rename", "demo-two", "other"], { cwd }), /`other` is already registered/)
        fails(cli(["rename", "demo-two", "Bad Id"], { cwd }), /bad new id/)
        writeFileSync(join(cwd, SUGGESTIONS), "{")
        fails(cli(["rename", "demo-two", "demo-three"], { cwd }), /rename stopped .*run `upgo rename demo-two demo-three` again/)
        expect(readGoals(cwd).project).toBe("demo-two")
        expect(readRegistry().map((e) => e.id)).toEqual(["demo-two", "other"])
    })

    it("forgets a project", async () => {
        const cwd = await registered()
        ok(cli(["forget", "demo"], { cwd }))
        expect(readRegistry()).toEqual([])
        fails(cli(["forget", "demo"], { cwd }), /no registered project/)
    })
})

describe("config", () => {
    it("shows, saves and validates the tray setting", () => {
        const cwd = tempDir()
        expect(ok(cli(["config"], { cwd }))).toMatch(/^tray off/)
        expect(ok(cli(["config", "tray", "on"], { cwd }))).toMatch(/^tray on/)
        expect(ok(cli(["config", "tray"], { cwd }))).toMatch(/^tray on/)
        fails(cli(["config", "tray", "yes"], { cwd }), /on or off/)
        fails(cli(["config", "theme"], { cwd }), /unknown setting/)
    })
})

describe("ui", () => {
    it("starts the dashboard server on the given port without opening a browser", async () => {
        const { spawn } = await import("node:child_process")
        const { UPGO_DIR } = await import("../src/core/registry.ts")
        const cwd = await registered()
        const child = spawn(process.execPath, [join(UPGO_DIR, "cli.ts"), "ui", "--port", "0", "--no-open"], { cwd, env: process.env })
        try {
            const url = await new Promise<string>((ok, no) => {
                let out = ""
                child.stdout.on("data", (c: Buffer) => {
                    out += c.toString()
                    const m = out.match(/upgo dashboard on (http:\/\/127\.0\.0\.1:\d+)/)
                    if (m) ok(m[1])
                })
                child.on("exit", (code) => no(new Error(`exited ${code}`)))
            })
            const { projects } = await (await fetch(`${url}/api/projects`)).json()
            expect(projects.map((p: { id: string }) => p.id)).toEqual(["demo"])
        } finally {
            child.kill()
        }
    })
})

describe("import", () => {
    const md = "# Demo\n\n## 1. Core\n\n- [ ] **(Next)** **First goal** (S, all). Body text.\n  - ↳ files: `src/a.ts`\n- [ ] **(Later)** **Second goal**\n"
    const done = "# Done\n\n## 1. Core\n- **Shipped thing (2026-09-01).** It works.\n"

    it("writes a valid goals.json next to the md, then init + render make it a project", () => {
        const dir = tempDir()
        writeFileSync(join(dir, "goals.md"), md)
        writeFileSync(join(dir, "goals-completed.md"), done)
        const out = ok(cli(["import", "goals.md", "--id", "demo"], { cwd: dir }))
        expect(out).toMatch(/1 sections, 2 open, 1 done, 0 dropped, 0 traps/)
        expect(items(dir).map((i) => [i.id, i.phase, i.status])).toEqual([
            ["first-goal", "next", "planned"],
            ["second-goal", "later", "planned"],
            ["shipped-thing", "later", "done"],
        ])
        expect(item(dir, "first-goal")).toMatchObject({ size: "S", scope: ["all"], pointers: { files: ["`src/a.ts`"] } })
        ok(cli(["init", "--no-hooks"], { cwd: dir }))
        ok(cli(["render"], { cwd: dir }))
        ok(cli(["check"], { cwd: dir }))
        expect(readFileSync(join(dir, "goals.md"), "utf8")).toContain("`first-goal` First goal (next)")
    })

    it("writes a dry run elsewhere and refuses to overwrite without --force", () => {
        const dir = tempDir()
        writeFileSync(join(dir, "goals.md"), md)
        const out = join(tempDir(), "dry", "goals.json")
        ok(cli(["import", join(dir, "goals.md"), "--out", out], { cwd: tempDir() }))
        expect(existsSync(out)).toBe(true)
        expect(existsSync(join(dir, "goals.json"))).toBe(false)
        fails(cli(["import", join(dir, "goals.md"), "--out", out], { cwd: dir }), /already exists \(pass --force/)
        ok(cli(["import", join(dir, "goals.md"), "--out", out, "--force"], { cwd: dir }))
        fails(cli(["import", "missing.md"], { cwd: dir }), /does not exist/)
    })
})
