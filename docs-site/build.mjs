import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync, rmSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { version, brief, example } from './src/rules.js'
import { playDocs, skills } from './src/project.js'
import { strToU8, zipSync } from 'fflate'
import { pages, masthead, footer, icon } from './src/pages.js'
import { hasResults, reportPath } from './src/benchmarks.js'
import { fillTemplate, pageStyles, reportLayout } from './src/report.js'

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
// An existing docs checkout also contains versioned spec trees. Retire only
// the website's former routes, media and generated module chunks.
for (const path of [
  'playground',
  'review',
  'journey/art',
  'assets/heist.js',
  'assets/targeting.js',
  'assets/review.css',
  'assets/review.js',
  'assets/sanctum/preview.js',
  'assets/sanctum/preview.css',
  ...['circuit', 'end', 'forks', 'genres', 'harbor', 'truck', 'worlds'].map(
    (name) => 'assets/' + name + '.webp',
  ),
])
  rmSync(join(out, path), { recursive: true, force: true })
const chunks = join(assets, 'chunks')
if (existsSync(chunks)) {
  for (const name of readdirSync(chunks)) {
    if (/^(?:chunk|dash|grove|pass|stages|rally)-[A-Z0-9]{8}\.js$/.test(name)) rmSync(join(chunks, name))
  }
}
cpSync('static', assets, { recursive: true })
for (const [pkg, name, weight] of [
  ['@fontsource', 'anton', 400],
  ['@fontsource-variable', 'inter', 'wght'],
]) {
  const folder = 'node_modules/' + pkg + '/' + name
  cpSync(`${folder}/files/${name}-latin-${weight}-normal.woff2`, join(assets, name + '.woff2'))
  cpSync(folder + '/LICENSE', join(assets, name + '-license.txt'))
}
cpSync('node_modules/lucide-static/LICENSE', join(assets, 'lucide-license.txt'))
// The benchmark library reads the published results, applies its publishing gate and writes the report
// inside this site's frame. It also returns the report the homepage and /benchmarks/ show. A refusal
// fails the build. Never a preview, even on a docs PR. A copy of the website without the benchmark
// workspace builds without it.
let bench
const results = '../packages/benchmark/published'
if (existsSync(results)) {
  // The resolution hook lets the library use this site's installed dependencies.
  await import('./benchmark-deps.mjs')
  const library = await import('../packages/benchmark/src/site/index.ts')
  const dest = join(out, reportPath)
  mkdirSync(join(out, 'benchmarks'), { recursive: true })
  try {
    const { lines, report } = library.buildReport({
      results,
      out: dest,
      preview: false,
      viewer: null,
      allowEmpty: true,
      // In GitHub Actions, link the run pages to the complete published archives.
      archives: process.env.GITHUB_REPOSITORY
        ? `${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${process.env.GITHUB_REPOSITORY}/releases/tag/benchmark/results`
        : null,
      layout: reportLayout({ template: layout, latest, specBase }),
    })
    for (const line of lines) (line.startsWith('warning:') ? console.error : console.log)(line)
    bench = { report, fragment: library.leaderboardFragment }
  } catch (error) {
    if (!(error instanceof library.SiteError)) throw error
    console.error('benchmark report: ' + error.message)
    process.exit(2)
  }
}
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
const symbols = [
  'play',
  'pause',
  'focus',
  'maximize',
  'minimize',
  'move',
  'snowflake',
  'moon',
  'landmark',
  'user-round',
  'ghost',
  'gem',
  'wand-sparkles',
  'sword',
  'footprints',
  'heart-pulse',
  'tornado',
  'hand',
  'backpack',
  'book-open',
  'rotate-ccw',
  'code-xml',
  'chevron-down',
  'chevron-right',
  'check',
  'x',
  'arrow-right',
  'list',
  'download',
  'sparkles',
  'history',
  'wind',
  'flame',
  'circle-check',
]
// Keep the small thumbnails available when the inventory opens after scene loading.
function inventoryImage(id) {
  return JSON.stringify('data:image/webp;base64,' + readFileSync(`art/sanctum/${id}.webp`, 'base64'))
}
await build({
  absWorkingDir: process.cwd(),
  entryPoints: [
    'src/journey.css',
    'src/app.js',
    'src/home.js',
    'src/quest/journey.js',
    'src/quest/journey.css',
    'src/site.css',
    'src/report.css',
    ...(release
      ? []
      : ['src/review.css', 'src/review.js', 'src/sanctum/preview.js', 'src/sanctum/preview.css']),
  ],
  define: {
    __EMBERBRAND_IMAGE__: inventoryImage('brand'),
    __ELIXIR_IMAGE__: inventoryImage('elixir'),
    __SANCTUM_ICONS__: JSON.stringify(Object.fromEntries(symbols.map((name) => [name, icon(name)]))),
  },
  outdir: assets,
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
  bundle: true,
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  minify: true,
  external: ['*.woff2', '*.webp'],
})
mkdirSync(join(out, 'journey'), { recursive: true })
cpSync('src/quest/index.html', join(out, 'journey/index.html'))
cpSync('art/sanctum', join(assets, 'sanctum'), { recursive: true })
mkdirSync(join(out, 'manuals'), { recursive: true })
writeFileSync(
  join(out, 'manuals/index.html'),
  '<!doctype html><meta charset="utf-8"><title>UGAS Docs</title><meta http-equiv="refresh" content="0;url=../docs/"><a href="../docs/">Open Docs</a>',
)
if (!release) {
  mkdirSync(join(out, 'journey/art'), { recursive: true })
  writeFileSync(
    join(out, 'journey/art/index.html'),
    readFileSync('src/sanctum/index.html', 'utf8').replace('<base href="../"', '<base href="../../"'),
  )
  mkdirSync(join(out, 'review'), { recursive: true })
  cpSync('src/review.html', join(out, 'review/index.html'))
}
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
    // The benchmarks page shows the report's own leaderboard, so it loads the report's style sheet.
    STYLES: pageStyles(page.key === 'benchmarks' && hasResults(bench) ? reportPath : ''),
    HEADER: masthead(page.key),
    CONTENT: page.html(bench),
    CLOSE: icon('x'),
    FOOTER: footer(path === '' ? archive : ''),
  }
  writeFileSync(join(location, 'index.html'), fillTemplate(layout, vars, latest, specBase))
}
const testCase = Object.fromEntries(
  Object.entries(example()).map(([name, content]) => [name, strToU8(content)]),
)
writeFileSync(join(out, 'agents', 'haste.zip'), zipSync(testCase, { mtime: new Date(2025, 0, 1) }))
writeFileSync(
  join(out, 'agents', 'quickstart.md'),
  `# UGAS agent quickstart

${brief}

Read https://ugas.jbltx.com/${version}/SPEC.md and use its schemas.
Load the same rules as the fourth chapter of Journey. Use the Wanderer controller,
its WandererStats attribute set and GE_Haste. Extract haste.zip, install
@ugas/runtime at the version above and run npx ugas-play validate . and node check.mjs.
The runner grades the scenario with a fresh controller and includes the trace.

## Resources

- Specification index — https://ugas.jbltx.com/llms.txt
${skills.map(({ label, name, url }) => `- ${label} with ${name} — ${url}`).join('\n')}
- Playtesting — ${playDocs}playtest.md
- Grading — ${playDocs}grading.md
- Replay — ${playDocs}replay.md
`,
)
