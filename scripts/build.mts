import { build } from 'esbuild'
import manifest from '../package.json' with { type: 'json' }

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

// Check public package resolution as well as the contents of each lightweight build.
const helpers = Object.keys(manifest.exports).filter(key => key !== '.' && key !== './testing')
const light = await build({
  entryPoints: helpers.map(key => manifest.name + key.slice(1)),
  platform: 'browser', target: 'es2022', format: 'esm', bundle: true, outdir: 'dist', write: false, metafile: true,
})
for (const input of Object.keys(light.metafile.inputs)) {
  if (!/^src\/[^/]+\.ts$/.test(input)) throw new Error(`Unexpected helper dependency ${input}`)
}
for (const [path, output] of Object.entries(light.metafile.outputs)) {
  if (!path.endsWith('.js') || output.imports.length) throw new Error(`Expected self-contained JS at ${path}`)
  console.log(`${path} ${output.bytes} bytes`)
}
