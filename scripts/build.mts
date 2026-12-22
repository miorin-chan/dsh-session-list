import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import manifest from '../package.json' with { type: 'json' }

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = resolve(root, 'dist')
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')

// Consumers inline this pair in their own Client envelopes. Check both outputs without writing a second runtime.
const external = ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/dsh-client-ui-primitives']
const result = await build({
  entryPoints: ['src/index.ts'], platform: 'browser', target: 'es2022', format: 'cjs', jsx: 'automatic',
  bundle: true, outdir: 'dist', write: false, metafile: true, external,
  alias: { '@deepseek-ai/dsh-client-ui-primitives/client': '@deepseek-ai/dsh-client-ui-primitives' },
})
for (const file of result.outputFiles) {
  console.log(`${file.path.split('/').at(-1)} ${file.contents.length} bytes`)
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

rmSync(distDir, { recursive: true, force: true })

const helpers = Object.keys(manifest.exports).filter(key => key !== '.' && key !== './testing')
for (const key of helpers) {
  if (!(key in SUBPATH_SOURCES)) throw new Error(`Missing build source mapping for subpath ${key}`)
}

const light = await build({
  entryPoints: helpers.map(key => SUBPATH_SOURCES[key as keyof typeof SUBPATH_SOURCES]),
  platform: 'browser', target: 'es2022', format: 'esm', bundle: true, outdir: 'dist', write: true, metafile: true,
})
for (const input of Object.keys(light.metafile.inputs)) {
  if (!/^src\/[^/]+\.ts$/.test(input)) throw new Error(`Unexpected helper dependency ${input}`)
}
for (const [path, output] of Object.entries(light.metafile.outputs)) {
  if (!path.endsWith('.js') || output.imports.length) throw new Error(`Expected self-contained JS at ${path}`)
  console.log(`${path} ${output.bytes} bytes`)
}

execFileSync(process.execPath, [tsc, '-p', resolve(root, 'tsconfig.subpaths.json')], {
  cwd: root,
  stdio: 'inherit',
})
