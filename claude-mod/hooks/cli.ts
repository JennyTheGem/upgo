import type { EngineInterface } from 'claude-code'

const FILE = 'goals.json'

// Nearest goals.json at or above the session root, as upgo finds it. A shell cd moves cwd, not the root.
export async function locate($: EngineInterface): Promise<string> {
  for (let dir = await $.session.root(); ; ) {
    const path = `${dir}/${FILE}`
    if (await $.fs.exists(path)) return path
    const up = dir.replace(/[\\/][^\\/]*$/, '')
    if (!up || up === dir) throw new Error(`no ${FILE}`)
    dir = up
  }
}

/** How to start upgo without a shell. On Windows upgo is a .cmd file, and cmd.exe would run what a title holds, so node gets the script behind it. */
async function starter($: EngineInterface): Promise<string[]> {
  if ((await $.session.machine()).sysname !== 'Windows_NT') return ['upgo']
  // `$PATH:` leaves the session's own folder out of the search.
  const { stdout } = await $.process.run(['where.exe', '$PATH:upgo'])
  for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
    const dir = line.trim().replace(/[\\/][^\\/]*$/, '')
    for (const script of [`${dir}/node_modules/@uplift-beyond/upgo/dist/cli.js`, `${dir}/cli.ts`]) {
      if (await $.fs.exists(script)) return ['node', script]
    }
  }
  throw new Error('upgo is not on PATH, run npm i -g @uplift-beyond/upgo')
}

/** Runs `upgo <command> <flags> -- <text>` on this project. Resolves what it printed, or rejects with its error. */
export async function runUpgo($: EngineInterface, command: string, text: string, flags: string[] = []): Promise<string> {
  // Keeps the slash: a bare `E:` means the current folder of that drive.
  const dir = (await locate($)).replace(/[^\\/]*$/, '')
  const ran = await $.process.run([...(await starter($)), command, ...flags, `--dir=${dir}`, '--', text])
  if (ran.exitCode !== 0) throw new Error(ran.stderr.trim().split('\n').at(-1) || `upgo ${command} failed`)
  return ran.stdout
}
