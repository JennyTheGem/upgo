import { z } from "zod"
import { isUpgoDetailPath, isUpgoRef, ITEM_CLEARABLE, SUGGESTION_CLEARABLE, type UpgoOp } from "./api.ts"
import * as m from "./mutate.ts"
import { itemSchema, PHASES, pointersSchema, sectionSchema, SIZES, slug, STATUSES, suggestionSchema, type GoalsFile } from "./schema.ts"
import { updateGoals } from "./store.ts"
import { dropSuggestions, promoteSuggestion, reviseSuggestion, suggest } from "./suggest.ts"
import { removeSuggestions, updateSuggestions } from "./suggestions.ts"

// The write vocabulary of the dashboard: the server checks a request body against `opSchema` and runs it with
// `applyOp`, which does what the CLI command of the same name does.

const MAX_TEXT = 10_000
const MAX_LIST = 100

const noNul = (s: z.ZodString) => s.refine((v) => !v.includes("\0"), "must not contain NUL")
const text = noNul(z.string().max(MAX_TEXT))
const reason = noNul(z.string().trim().min(1).max(MAX_TEXT))
const title = noNul(itemSchema.shape.title)
const sectionTitle = noNul(sectionSchema.shape.title)
const line = (max: number) => noNul(z.string().trim().min(1).max(max).regex(/^[^\r\n]*$/, "must be one line"))
const n = z.number().int().nonnegative().max(100_000)
const list = <T extends z.ZodType<string>>(t: T) => z.array(t).min(1).max(MAX_LIST).transform((v) => [...new Set(v)])
const refs = list(z.string().refine(isUpgoRef, "must be `projectId:itemId`"))

// No length limit where undo sends stored text back.
const longText = noNul(z.string()).optional()

const itemFields = {
    body: text.optional(),
    phase: z.enum(PHASES).optional(),
    status: z.enum(STATUSES).optional(),
    size: z.enum(SIZES).optional(),
    note: longText,
    scope: list(slug).optional(),
    related: refs.optional(),
    detail: line(300).refine(isUpgoDetailPath, "must be a relative path to a .md file inside the project").optional(),
    // No length limit: an edit clears and re-sends them, and refusing a stored line would lose it.
    pointers: pointersSchema.refine((p) => Object.keys(p).length > 0, "must not be empty, clear it instead").optional(),
}

// In the stored shape, so undo of a delete can bring back whatever was in the file.
const { scope, related, detail, created } = itemSchema.shape
const stored = { body: longText, note: longText, scope, related, detail, created: created.optional() }

// An edit must change something and cannot set and clear the same field.
const edit = <T extends z.ZodObject>(schema: T) =>
    schema.superRefine((v, ctx) => {
        const { op: _op, id: _id, clear = [], ...set } = v as { op: string; id: string; clear?: string[] }
        const both = clear.find((k) => Object.hasOwn(set, k))
        if (both) ctx.addIssue(`give ${both} or clear it, not both`)
        else if (!clear.length && !Object.keys(set).length) ctx.addIssue("nothing to change")
    })

const oneOrMany = { id: slug.optional(), ids: list(slug).optional() }
const isOneOrMany = (v: { id?: string; ids?: string[] }) => (v.id === undefined) !== (v.ids === undefined)
const splitIds = <T extends { id?: string; ids?: string[] }>({ id, ids, ...rest }: T) => (ids ? { ...rest, ids } : { ...rest, id: id! })

const schema = z.discriminatedUnion(
    "op",
    [
        z.strictObject({ op: z.enum(["start", "stop", "reopen", "delete"]), id: slug }),
        z.strictObject({ op: z.literal("done"), id: slug, note: text.optional() }),
        z.strictObject({ op: z.literal("drop"), id: slug, reason }),
        z.strictObject({ op: z.literal("add"), title, section: n, id: slug.optional(), ...itemFields, ...stored }),
        edit(z.strictObject({ op: z.literal("edit"), id: slug, title: title.optional(), section: n.optional(), ...itemFields, clear: z.array(z.enum(ITEM_CLEARABLE)).max(MAX_LIST).optional() })),
        z
            .strictObject({ op: z.literal("move"), id: slug, section: n.optional(), before: slug.optional(), after: slug.optional(), up: z.boolean().optional(), down: z.boolean().optional() })
            .superRefine((v, ctx) => {
                const where = [v.before, v.after, v.up, v.down].filter(Boolean).length
                if (where > 1) ctx.addIssue("give only one of before, after, up or down")
                else if ((v.up || v.down) && v.section !== undefined) ctx.addIssue("up and down move within the section, leave out section")
                else if (!where && v.section === undefined) ctx.addIssue("give section, before, after, up or down")
            }),
        z.strictObject({ op: z.literal("sectionAdd"), title: sectionTitle, n: n.optional() }),
        z.strictObject({ op: z.literal("sectionRename"), n, title: sectionTitle }),
        z.strictObject({ op: z.literal("sectionMove"), n, before: n.optional() }),
        z.strictObject({ op: z.literal("sectionDelete"), n }),
        z.strictObject({ op: z.literal("trapAdd"), title, body: longText, id: slug.optional(), at: n.optional() }),
        edit(z.strictObject({ op: z.literal("trapEdit"), id: slug, title: title.optional(), body: longText })),
        z.strictObject({ op: z.literal("trapDelete"), id: slug }),
        z
            .strictObject({ op: z.literal("purpose"), text: reason.optional(), clear: z.literal(true).optional() })
            .refine((v) => (v.text === undefined) !== (v.clear === undefined), "give either text or clear: true")
            .transform(({ op, text, clear }) => (clear ? { op, clear } : { op, text: text! })),
        z.strictObject({ op: z.literal("suggestionAdd"), title, body: text.optional(), section: n.optional(), size: itemFields.size, related: itemFields.related, force: z.boolean().optional() }),
        edit(
            z.strictObject({
                op: z.literal("suggestionEdit"),
                id: slug,
                title: title.optional(),
                body: text.optional(),
                section: n.optional(),
                size: itemFields.size,
                related: itemFields.related,
                clear: z.array(z.enum(SUGGESTION_CLEARABLE)).max(MAX_LIST).optional(),
            }),
        ),
        z.strictObject({ op: z.literal("suggestionPromote"), id: slug, section: n.optional(), size: itemFields.size, phase: itemFields.phase }),
        z.strictObject({ op: z.literal("suggestionDrop"), reason, section: n.optional(), ...oneOrMany }).refine(isOneOrMany, "give id or ids").transform(splitIds),
        z.strictObject({ op: z.literal("suggestionDelete"), ...oneOrMany }).refine(isOneOrMany, "give id or ids").transform(splitIds),
    ],
    "must be an object with a known op",
)

// Compiles only while the schema and UpgoOp agree both ways. Every key counts, optional ones too, except `ids?: never`.
type Full<T> = T extends unknown ? { [K in keyof T as [Exclude<T[K], undefined>] extends [never] ? never : K]-?: T[K] } : never
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Fits = Same<Full<z.output<typeof schema>>, Full<UpgoOp>>
export const opSchema: Fits extends true ? z.ZodType<UpgoOp> : never = schema

// Undo of a suggestion delete. In the stored shape, so whatever was in the file can go back.
export const restoreSchema = z.strictObject({ restore: z.array(z.strictObject({ at: n, suggestion: suggestionSchema })).min(1).max(MAX_LIST) })

export async function applyOp(dir: string, op: UpgoOp, day: string): Promise<void> {
    const goals = (fn: (file: GoalsFile) => GoalsFile) => updateGoals(dir, fn)
    const run = (): Promise<unknown> => {
        switch (op.op) {
            case "start":
            case "stop":
                return goals((f) => m.setWorking(f, m.resolveItem(f, op.id), op.op === "start", day))
            case "done":
                return goals((f) => m.setStatus(f, m.resolveItem(f, op.id), "done", op.note, day))
            case "drop":
                return goals((f) => m.setStatus(f, m.resolveItem(f, op.id), "dropped", op.reason, day))
            case "reopen":
                return goals((f) => m.setStatus(f, m.resolveItem(f, op.id), "planned", undefined, day))
            case "delete":
                return goals((f) => m.deleteItem(f, op.id))
            case "add": {
                const { op: _op, body, note, phase = "later", ...input } = op
                return goals((f) => m.addItem(f, { ...input, phase, ...(body && { body }), ...(note && { note }) }, day).file)
            }
            case "edit": {
                const { op: _op, id, clear = [], ...fields } = op
                return goals((f) => m.editFields(f, m.resolveItem(f, id), fields, clear, day))
            }
            case "move":
                if (op.up || op.down) return goals((f) => m.nudgeItem(f, op.id, op.up ? "up" : "down"))
                return goals((f) => m.moveItem(f, op.id, { section: op.section, before: op.before, after: op.after }, day))
            case "sectionAdd":
                return goals((f) => m.addSection(f, op.title, op.n).file)
            case "sectionRename":
                return goals((f) => m.renameSection(f, op.n, op.title))
            case "sectionMove":
                return goals((f) => m.moveSection(f, op.n, op.before ?? null))
            case "sectionDelete":
                return goals((f) => m.deleteSection(f, op.n))
            case "trapAdd":
                return goals((f) => m.addTrap(f, { title: op.title, ...(op.body && { body: op.body }), ...(op.id && { id: op.id }) }, op.at).file)
            case "trapEdit":
                return goals((f) => m.editTrap(f, op.id, { title: op.title, body: op.body }))
            case "trapDelete":
                return goals((f) => m.deleteTrap(f, op.id))
            case "purpose":
                return goals((f) => m.setPurpose(f, "text" in op ? op.text : null))
            case "suggestionAdd":
                return suggest(dir, op, op.force === true, day)
            case "suggestionEdit": {
                const { op: _op, id, clear = [], ...fields } = op
                return reviseSuggestion(dir, id, fields, clear)
            }
            case "suggestionPromote":
                return promoteSuggestion(dir, op.id, op, day)
            case "suggestionDrop":
                return dropSuggestions(dir, op.ids ?? [op.id], op.reason, op.section, day)
            case "suggestionDelete":
                return updateSuggestions(dir, (list) => removeSuggestions(list, op.ids ?? [op.id]))
            default:
                throw new Error(`unknown op ${JSON.stringify(op satisfies never)}`)
        }
    }
    await run()
}
