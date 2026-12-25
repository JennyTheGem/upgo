import { spawnSync } from "node:child_process"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { UPGO_DIR } from "../src/core/registry.ts"
import { trayIcon } from "../src/tray.ts"
import { tempDir } from "./helpers.ts"

// $tray is a plain hashtable here, so no real tray icon shows up.
it.runIf(process.platform === "win32")("loads the logo, and falls back to node's icon when the file is missing or bad", () => {
    const dir = tempDir()
    const bad = join(dir, "bad.ico")
    writeFileSync(bad, "not an icon")
    const hash = (set: string) => `$tray = @{}
${set}
$out = New-Object System.IO.MemoryStream
$tray.Icon.ToBitmap().Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
[Convert]::ToBase64String($out.ToArray())`
    const script = [
        "$ErrorActionPreference = 'Continue'\nAdd-Type -AssemblyName System.Drawing",
        hash(`$tray.Icon = [System.Drawing.Icon]::ExtractAssociatedIcon('${process.execPath.replaceAll("'", "''")}')`),
        ...[join(UPGO_DIR, "web", "public", "favicon.ico"), join(dir, "missing.ico"), bad].map((f) => hash(trayIcon(f))),
    ].join("\n")
    const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 15000,
    })
    const [node, logo, missing, broken] = r.stdout.trim().split(/\r?\n/)
    expect(node).toMatch(/^iVBOR/)
    expect(logo).toMatch(/^iVBOR/)
    expect(logo).not.toBe(node)
    expect(missing).toBe(node)
    expect(broken).toBe(node)
})
