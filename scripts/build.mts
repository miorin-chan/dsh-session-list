import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import manifest from '../package.json' with { type: 'json' }

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = resolve(root, 'dist')
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')
const check = process.argv.includes('--check')

// Consumers inline this pair in their own Client envelopes. Check both outputs without writing a second runtime.
const external = ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/dsh-client-ui-primitives']
const result = await build({
  entryPoints: ['src/index.ts'], platform: 'browser', target: 'es2022', format: 'cjs', jsx: 'automatic',
  bundle: true, outdir: 'dist', write: false, metafile: true, external,
  alias: { '@deepseek-ai/dsh-client-ui-primitives/client': '@deepseek-ai/dsh-client-ui-primitives' },
})
if (!check) {
  for (const file of result.outputFiles) {
    console.log(`${file.path.split('/').at(-1)} ${file.contents.length} bytes`)
  }
}
if (!result.outputFiles.some(file => file.path.endsWith('.css') && file.contents.length)) throw Error('Missing browser styles')
for (const output of Object.values(result.metafile.outputs)) {
  for (const entry of output.imports) {
    if (entry.external && !external.includes(entry.path)) throw Error(`Unexpected runtime import ${entry.path}`)
  }
}

// Emit compiled ESM JS and .d.ts files for every lightweight helper subpath so npm consumers run in Node without TS stripping.
const SUBPATH_SOURCES = {
  './archive': 'src/archive-service.ts',
  './attention': 'src/attention.ts',
  './catalog': 'src/catalog.ts',
  './drafts': 'src/drafts.ts',
  './preferences': 'src/preferences.ts',
  './scope': 'src/scope.ts',
  './search': 'src/sidebar-search.ts',
} as const

const helpers = Object.keys(manifest.exports).filter(key => key !== '.' && key !== './testing')
for (const key of helpers) {
  if (!(key in SUBPATH_SOURCES)) throw new Error(`Missing build source mapping for subpath ${key}`)
}

async function compile(outDir: string): Promise<void> {
  const light = await build({
    entryPoints: helpers.map(key => SUBPATH_SOURCES[key as keyof typeof SUBPATH_SOURCES]),
    platform: 'browser', target: 'es2022', format: 'esm', bundle: true, outdir: outDir, write: true, metafile: true,
  })
  for (const input of Object.keys(light.metafile.inputs)) {
    if (!/^src\/[^/]+\.ts$/.test(input)) throw new Error(`Unexpected helper dependency ${input}`)
  }
  for (const [path, output] of Object.entries(light.metafile.outputs)) {
    if (!path.endsWith('.js') || output.imports.length) throw new Error(`Expected self-contained JS at ${path}`)
    if (!check) console.log(`${path} ${output.bytes} bytes`)
  }

  execFileSync(process.execPath, [tsc, '-p', resolve(root, 'tsconfig.subpaths.json'), '--outDir', outDir], {
    cwd: root,
    stdio: 'inherit',
  })
}

async function snapshot(dir: string, prefix = ''): Promise<Map<string, Buffer>> {
  let entries
  try {
    entries = await readdir(join(dir, prefix), { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map()
    throw error
  }
  const nested = await Promise.all(entries.map(async entry => {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) return [...await snapshot(dir, path)]
    return entry.isFile() ? [[path, await readFile(join(dir, path))] as const] : []
  }))
  return new Map(nested.flat())
}

if (check) {
  const stage = await mkdtemp(join(tmpdir(), 'dsh-session-list-check-'))
  try {
    await compile(stage)
    const [expected, actual] = await Promise.all([snapshot(stage), snapshot(distDir)])
    const stale = [...new Set([...expected.keys(), ...actual.keys()])]
      .sort()
      .filter(key => !(actual.has(key) && expected.get(key)?.equals(actual.get(key) ?? Buffer.alloc(0))))
    for (const key of stale) console.error(`dist/${key} is missing, extra, or stale. Run pnpm run build.`)
    if (stale.length > 0) process.exitCode = 1
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
} else {
  await rm(distDir, { recursive: true, force: true })
  await compile(distDir)
}
