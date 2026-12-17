// Fills BeyondUI's icon registry from the bundled ../icons; nothing reaches a CDN.
import { registerIcons } from "../primitives/icon/iconRegistry.ts"

const SET = "material-symbols--"
const files = import.meta.glob("../icons/*.svg", { query: "?url", import: "default", eager: true }) as Record<string, string>

registerIcons(files)
// Bare names ("iconify:add") resolve to the default set too.
registerIcons(Object.fromEntries(Object.entries(files).filter(([p]) => p.includes(`/${SET}`)).map(([p, url]) => [p.replace(SET, ""), url])))

export { resolveIconSrc } from "../primitives/icon/iconRegistry.ts"
