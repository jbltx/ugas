import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { version, brief } from './src/rules.js'
import { playDocs, skills } from './src/project.js'
import { resolveShot } from './src/pulse.js'
import { pages, masthead, footer, icon } from './src/pages.js'

const preview = process.argv[2] === '--preview'
const release = !preview && process.argv[2]
const out = resolve(release || 'dist')
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
const assets = join(out, 'assets')
const template = readFileSync(release ? join(out, 'index.html') : 'index.html', 'utf8').replaceAll(
  '%%LATEST_VERSION%%',
  version,
)
const latest = template.match(/data-version="([^"]+)"/)[1]
const specBase = preview ? '/spec/' : `https://ugas.jbltx.com/${latest}/`
const archive = template.match(/<template id="archive">([\s\S]+?)<\/template>/)[1]
const layout = template.replace(/<template id="archive">[\s\S]+?<\/template>/, '')
cpSync('static', assets, { recursive: true })
for (const [pkg, name, weight] of [
  ['@fontsource', 'anton', 400],
  ['@fontsource', 'orbitron', 900],
  ['@fontsource-variable', 'inter', 'wght'],
]) {
  const folder = 'node_modules/' + pkg + '/' + name
  cpSync(`${folder}/files/${name}-latin-${weight}-normal.woff2`, join(assets, name + '.woff2'))
  cpSync(folder + '/LICENSE', join(assets, name + '-license.txt'))
}
cpSync('node_modules/lucide-static/LICENSE', join(assets, 'lucide-license.txt'))
const bundled = [
  '@ugas/runtime',
  '@ugas/spec',
  'yaml',
  'ajv',
  'fast-deep-equal',
  'fast-uri',
  'json-schema-traverse',
  'require-from-string',
  'fflate',
  'three',
]
writeFileSync(
  join(assets, 'licenses.txt'),
  bundled
    .map((name) => {
      const file = name === 'require-from-string' ? 'license' : 'LICENSE'
      return name + '\n' + readFileSync(join('node_modules', name, file), 'utf8')
    })
    .join('\n\n'),
)
await build({
  absWorkingDir: process.cwd(),
  entryPoints: ['src/app.js', 'src/home.js', 'src/site.css'],
  define: { __PULSE_RUNNER__: JSON.stringify(resolveShot.toString()) },
  outdir: assets,
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
  bundle: true,
  minify: true,
  external: ['*.woff2', '*.webp'],
})
for (const [path, page] of Object.entries(pages)) {
  const location = join(out, path)
  mkdirSync(location, { recursive: true })
  const vars = {
    SPEC_BASE: specBase,
    BASE: path ? '../'.repeat(path.split('/').length) : './',
    TITLE: page.title,
    DESCRIPTION: page.desc,
    PAGE: page.key,
    SCRIPT: page.key === 'home' ? 'home' : 'app',
    HEADER: masthead(page.key),
    CONTENT: page.html(),
    CLOSE: icon('x'),
    FOOTER: page.key === 'heist' ? '' : footer(path === '' ? archive : ''),
  }
  writeFileSync(
    join(location, 'index.html'),
    layout
      .replace(/%%(\w+)%%/g, (_, key) => vars[key])
      .replaceAll('%%LATEST_VERSION%%', latest)
      .replaceAll('%%SPEC_BASE%%', specBase),
  )
}
writeFileSync(
  join(out, 'agents', 'quickstart.md'),
  `# UGAS agent quickstart

${brief(4)}

Read https://ugas.jbltx.com/${version}/SPEC.md and use its schemas.
Create a Motion attribute set with Speed, a Conveyor controller and a SpeedBoost effect.
Test from a fresh controller with fixed inputs. Start the effect at 1 s and check
current Speed at 0, 4.9, 5.0 and 5.1 s. Expected values are 5, 10, 5 and 5.
Use the @ugas/runtime CLI to validate and grade. Return the scenario and grade,
including the first divergent step on failure.

## Resources

- Specification index — https://ugas.jbltx.com/llms.txt
${skills.map(({ label, name, url }) => `- ${label} with ${name} — ${url}`).join('\n')}
- Playtesting — ${playDocs}playtest.md
- Grading — ${playDocs}grading.md
- Replay — ${playDocs}replay.md
`,
)
