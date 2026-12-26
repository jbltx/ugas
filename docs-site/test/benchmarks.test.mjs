import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { homeLimit, modelSection } from '../src/benchmarks.js'
import { pages } from '../src/pages.js'
import { reportLayout } from '../src/report.js'

// The website shows the benchmark library's report. A copy of the website without the benchmark
// workspace has no library: the tests that need it are skipped there.
const libraryPath = '../packages/benchmark/src/site/index.ts'
const standalone = !existsSync(libraryPath)
async function library() {
  await import('../benchmark-deps.mjs')
  return import('../' + libraryPath)
}
const template = readFileSync('index.html', 'utf8')
  .replaceAll('%%LATEST_VERSION%%', 'v9.9.9')
  .replace(/<template id="archive">[\s\S]+?<\/template>/, '')
const layout = () => reportLayout({ template, latest: 'v9.9.9', specBase: '/spec/' })
const decode = (html) => html.replaceAll('&#37;', '%')
const words = (html) =>
  decode(html)
    .replace(/<svg[\s\S]*?<\/svg>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
const rows = (html) =>
  [...html.matchAll(/<tr><th scope="row"><span class="cfg-model">[\s\S]*?<\/tr>/g)].map((m) => words(m[0]))

test('without the benchmark library the pages show the empty state and the homepage shows nothing', () => {
  assert.equal(modelSection(undefined, true), '')
  const page = modelSection(undefined)
  assert.match(page, /<p class="awaiting">No results are published yet\.<\/p>/)
  assert.doesNotMatch(page, /<table|benchmarks\/report/)
  assert.match(page, /Methodology/)
  assert.equal(pages[''].html(undefined).includes('Model benchmarks'), false)
})

test('the website places the library’s text as it is and formats no number itself', () => {
  const source = readFileSync('src/benchmarks.js', 'utf8')
  assert.doesNotMatch(source, /toFixed|toLocaleString|Intl\.|Math\.|numerator|denominator|median_|<t[dh]\b/)
  const report = {
    format: 'ugas-benchmark/report@1',
    preview: false,
    empty: false,
    leaderboard: [{}],
    text: {
      title: 'A <question> %%SPEC_BASE%%?',
      intro: 'An intro & more.',
      tally: '1 run.',
      empty: { head: 'Nothing yet.', rest: 'Soon.' },
      rules: { order: 'Ordered.', pass_rate: 'Rated 100%.' },
    },
  }
  const calls = []
  const bench = {
    report,
    fragment: (given, options) => {
      assert.equal(given, report)
      calls.push(options)
      return `<table data-form="${options.form}"><td>85%</td></table>`
    },
  }
  const home = modelSection(bench, true)
  const all = modelSection(bench)
  assert.deepEqual(calls, [
    { form: 'compact', limit: homeLimit },
    { form: 'full', base: 'benchmarks/report/' },
  ])
  assert.equal(homeLimit, 4)
  for (const view of [home, all]) {
    assert.match(view, /<p>A &lt;question&gt; &#37;&#37;SPEC_BASE&#37;&#37;\?<\/p>/)
    assert.match(view, /<td>85&#37;<\/td>/)
    assert.doesNotMatch(view, /%%|<question>|NaN|undefined/)
    assert.match(view, /href="https:\/\/github.com\/jbltx\/ugas\/releases\/tag\/benchmark\/results"/)
  }
  assert.match(home, /data-form="compact"/)
  assert.match(home, /Ordered\. Rated 100&#37;\./)
  assert.match(home, /href="benchmarks\/">All results/)
  assert.match(all, /data-form="full"/)
  assert.match(all, /An intro &amp; more\./)
  assert.match(all, /href="benchmarks\/report\/">Explore runs/)
  assert.match(all, /href="benchmarks\/report\/data.json" download/)
  // No result yet: the library's own words on the page, nothing on the homepage.
  const none = { report: { ...report, empty: true, leaderboard: [], text: { ...report.text, tally: null } }, fragment: () => '' }
  assert.equal(modelSection(none, true), '')
  assert.match(modelSection(none), /<p class="awaiting"><strong>Nothing yet\.<\/strong> Soon\.<\/p>/)
  assert.doesNotMatch(modelSection(none), /Explore runs|<table/)
  // A preview or another format is never shown as a result.
  assert.throws(() => modelSection({ ...bench, report: { ...report, preview: true } }))
  assert.throws(() => modelSection({ ...bench, report: { ...report, format: 'ugas-benchmark/site@1' } }))
})

test('the homepage, the benchmarks page and the report show each value with the same text', async (t) => {
  if (standalone) return t.skip('Standalone website checkout')
  const { sampleReport, leaderboardFragment } = await library()
  const { report, index } = sampleReport(layout())
  const bench = { report, fragment: leaderboardFragment }
  const places = {
    homepage: rows(pages[''].html(bench)),
    benchmarks: rows(pages.benchmarks.html(bench)),
    report: rows(index.slice(index.indexOf('<table class="board">'), index.indexOf('<ul class="legend"'))),
  }
  assert.equal(report.leaderboard.length, 2)
  for (const [place, found] of Object.entries(places)) {
    assert.equal(found.length, 2, place)
    report.leaderboard.forEach((entry, i) => {
      const { text } = entry
      for (const value of [
        entry.model,
        text.rest,
        text.passed_graded,
        text.pass_rate,
        'by task: ' + text.by_task,
        text.median_cost,
        text.median_time,
        text.median_tokens,
      ])
        assert.ok(found[i].includes(value), `${place}, row ${i + 1}: ${value} in ${found[i]}`)
    })
  }
  // The values are the library's own format, with the raw number kept beside each.
  assert.deepEqual(
    report.leaderboard.map(({ text }) => [text.passed_graded, text.pass_rate, text.median_cost, text.median_time, text.median_tokens]),
    [
      ['3 / 4', '75%', '$0.0138', '65.5 s', '318,503'],
      ['4 / 4', '100%', '$0.1818', '31.2 s', '157,266'],
    ],
  )
  assert.equal(report.leaderboard[0].median_tokens, 318502.5)
  const home = decode(pages[''].html(bench))
  const all = decode(pages.benchmarks.html(bench))
  for (const view of [home, all, index]) assert.ok(view.includes(report.text.title), report.text.title)
  for (const view of [all, index]) assert.ok(view.includes(report.text.intro))
  assert.doesNotMatch(report.text.title + report.text.intro, /repair/)
  for (const label of ['Model and agent', 'Pass rate', 'Median cost', 'Median time', 'Median tokens (all kinds)'])
    for (const view of [home, all, index]) assert.ok(view.includes('>' + label + '</th>'), label)
  // The homepage never lists more configurations than its limit.
  const many = { report, fragment: (given, options) => leaderboardFragment(given, { ...options, limit: 1 }) }
  assert.equal(rows(pages[''].html(many)).length, 1)
})

test('a report page sits in the website frame with its themes, font and policy', async (t) => {
  if (standalone) return t.skip('Standalone website checkout')
  const { sampleReport, HOST_COLOURS, PLAIN_LAYOUT } = await library()
  const { index } = sampleReport(layout())
  const plain = sampleReport(PLAIN_LAYOUT).index
  // The site's header, navigation, theme menu and footer, with links that lead back to the site root.
  assert.match(index, /<html data-home="\.\.\/\.\.\/" lang="en" data-theme="light"/)
  assert.match(index, /<title>Results · Benchmarks · UGAS<\/title>/)
  assert.doesNotMatch(index, /<base\b|%%\w+%%/)
  assert.match(index, /<a href="\.\.\/\.\.\/benchmarks\/" aria-current="page">Benchmarks<\/a>/)
  assert.match(index, /<a href="#main" class="skip">/)
  for (const choice of ['light', 'dark', 'system']) assert.ok(index.includes(`data-theme-choice="${choice}"`), choice)
  assert.match(index, /localStorage\.getItem\('ugas\.theme'\)/)
  assert.match(index, /<link rel="icon" href="\.\.\/\.\.\/assets\/mark\.svg">/)
  assert.match(index, /<footer>/)
  // What the page loads, in order: the site's styles, its colours for the report, then the report's two files.
  const loads = [...index.matchAll(/<(?:link rel="(?:stylesheet|preload|icon)"|script)[^>]*?(?:href|src)="([^"]+)"/g)].map((m) => m[1])
  assert.deepEqual(loads, [
    '../../assets/mark.svg',
    '../../assets/inter.woff2',
    '../../assets/site.css',
    '../../assets/report.css',
    'style.css',
    'site.js',
    '../../assets/app.js',
  ])
  // Nothing loads from another site, and the policy allows the one inline script by its digest.
  const inline = index.match(/<script>([\s\S]*?)<\/script>/)[1]
  const digest = createHash('sha256').update(inline).digest('base64')
  assert.ok(
    index.includes(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; script-src 'self' 'sha256-${digest}'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'">`,
    ),
  )
  assert.ok(index.indexOf('Content-Security-Policy') < index.indexOf('<script'))
  assert.doesNotMatch(index, /\sstyle="|\son[a-z]+="|javascript:/)
  assert.match(index, /These pages load nothing from another site\./)
  // The content is the report's own, unchanged.
  const content = plain.slice(plain.indexOf('<main id="main">\n') + 17, plain.indexOf('\n</main>'))
  assert.ok(index.includes('<main id="main"><div class="bench bench-col">\n' + content))
  // Every colour the report reads comes from the site: its own theme variable, or a value set for both themes.
  const site = readFileSync('src/site.css', 'utf8')
  const css = readFileSync('src/report.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const block = (selector) => css.split(selector + ' {')[1].split('}')[0]
  const set = (text) => new Map([...text.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]))
  const dark = set(block('\n.bench'))
  const light = set(block("[data-theme='light'] .bench"))
  const own = set(site.split(':root {')[1].split('}')[0])
  for (const name of HOST_COLOURS) {
    if (own.has(name)) {
      assert.ok(!dark.has(name), name + ' is the site’s own variable')
      continue
    }
    assert.ok(dark.has(name), name)
    // A literal colour is set once per theme. A value made from theme variables follows the theme by itself.
    if (/#[0-9a-f]{3,8}/i.test(dark.get(name))) assert.ok(light.has(name), name + ' has no Winter Frost value')
    else assert.match(dark.get(name), /var\(--/, name)
  }
  assert.doesNotMatch(css, /prefers-color-scheme/)
  for (const font of ['--display', '--body']) assert.match(dark.get(font), /^Inter,/)
})

/** Every relative link and file reference of the pages under `folder` leads to a file of the build. */
function checkLinks(dist, folder) {
  const files = readdirSync(join(dist, folder), { recursive: true })
    .map((name) => join(folder, name))
    .filter((name) => name.endsWith('.html') && !name.endsWith('ugas-replay.html'))
  let checked = 0
  const ids = new Map()
  const idsOf = (file) => {
    if (!ids.has(file))
      ids.set(file, new Set([...readFileSync(file, 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])))
    return ids.get(file)
  }
  for (const name of files) {
    const html = readFileSync(join(dist, name), 'utf8')
    const base = html.match(/<base href="([^"]*)"/)?.[1]
    const from = new URL(base ?? '.', new URL(name, 'http://site/'))
    for (const [, raw] of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const link = raw.replaceAll('&amp;', '&')
      if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(link)) continue
      // An in-page link is relative to the page itself, whatever the base.
      const url = new URL(link, link.startsWith('#') && !base ? new URL(name, 'http://site/') : from)
      let path = join(dist, decodeURIComponent(url.pathname))
      if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html')
      assert.ok(existsSync(path), `${name}: ${raw} leads nowhere`)
      const result = url.searchParams.get('result')
      if (result) assert.ok(existsSync(join(dirname(path), result)), `${name}: replay ${result} is missing`)
      if (url.hash && path.endsWith('.html'))
        assert.ok(idsOf(path).has(decodeURIComponent(url.hash.slice(1))), `${name}: ${raw} has no target`)
      checked += 1
    }
  }
  return { pages: files.length, links: checked }
}

test('the preview build shows the published results, or the empty state, with every link in place', (t) => {
  if (standalone) return t.skip('Standalone website checkout')
  const path = mkdtempSync(join(tmpdir(), 'ugas-bench-preview-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  execFileSync(process.execPath, [join(process.cwd(), 'build.mjs'), '--preview'], { cwd: path, stdio: 'pipe' })
  const dist = join(path, 'dist')
  const data = JSON.parse(readFileSync(join(dist, 'benchmarks/report/data.json'), 'utf8'))
  assert.equal(data.preview, false)
  const home = readFileSync(join(dist, 'index.html'), 'utf8')
  const all = readFileSync(join(dist, 'benchmarks/index.html'), 'utf8')
  const index = readFileSync(join(dist, 'benchmarks/report/index.html'), 'utf8')
  for (const html of [all, index]) assert.doesNotMatch(html, /%%\w+%%/)
  // The report is part of the site: same header and themes on every one of its pages.
  const reportPages = readdirSync(join(dist, 'benchmarks/report'), { recursive: true }).filter(
    (name) => name.endsWith('.html') && name !== 'ugas-replay.html',
  )
  for (const name of reportPages) {
    const html = readFileSync(join(dist, 'benchmarks/report', name), 'utf8')
    const home = '../'.repeat(name.split('/').length + 1)
    assert.ok(html.includes(`<html data-home="${home}" `), name)
    assert.ok(html.includes(`href="${home}assets/site.css"`) && html.includes(`href="${home}assets/report.css"`), name)
    assert.ok(html.includes(`<a href="${home}benchmarks/" aria-current="page">Benchmarks</a>`), name)
    assert.ok(html.includes('data-theme-choice="dark"') && html.includes('Content-Security-Policy'), name)
    assert.ok(html.includes('<div class="bench bench-col">'), name)
  }
  for (const file of ['assets/report.css', 'benchmarks/report/style.css', 'benchmarks/report/site.js'])
    assert.ok(existsSync(join(dist, file)), file)
  // The report's style sheet has no palette of its own inside the site.
  assert.doesNotMatch(readFileSync(join(dist, 'benchmarks/report/style.css'), 'utf8'), /:root|prefers-color-scheme/)
  if (data.runs.length === 0) {
    assert.equal(reportPages.length, 1)
    assert.match(index, /<strong>No results are published yet\.<\/strong>/)
    assert.match(all, /<p class="awaiting"><strong>No results are published yet\.<\/strong>/)
    assert.doesNotMatch(all, /<table|report\/style\.css/)
    assert.doesNotMatch(home, /Model benchmarks|bench-compact/)
  } else {
    assert.equal(reportPages.length, 1 + data.tasks.length + data.runs.length)
    assert.match(all, /href="benchmarks\/report\/style\.css"/)
    const shown = { homepage: rows(home), benchmarks: rows(all), report: rows(index.slice(0, index.indexOf('<ul class="legend"'))) }
    assert.equal(shown.benchmarks.length, data.leaderboard.length)
    assert.equal(shown.homepage.length, Math.min(homeLimit, data.leaderboard.length))
    data.leaderboard.forEach((row, i) => {
      const passed = `${row.pass_rate.numerator} / ${row.pass_rate.denominator}`
      for (const [place, found] of Object.entries(shown)) {
        if (i >= found.length) continue
        assert.ok(found[i].includes(passed), `${place}: ${passed}`)
        // Each number is written one way everywhere: the cells of this row on the benchmarks page are in the others.
        for (const value of shown.benchmarks[i].match(/\$\d+\.\d{4}|\d+\.\d s|\d+%/g))
          assert.ok(found[i].includes(value), `${place}, row ${i + 1}: ${value}`)
      }
    })
  }
  const links = checkLinks(dist, 'benchmarks')
  assert.equal(links.pages, reportPages.length + 1)
  assert.ok(links.links > 20)
  t.diagnostic(`link check: ${links.links} links on ${links.pages} pages`)
})

test('a copy of the website without the benchmark workspace builds and shows the empty state', (t) => {
  const path = mkdtempSync(join(tmpdir(), 'ugas-site-copy-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  const copy = join(path, 'site/docs-site')
  for (const name of ['build.mjs', 'benchmark-deps.mjs', 'index.html', 'package.json', 'src', 'static', 'art'])
    cpSync(name, join(copy, name), { recursive: true })
  symlinkSync(join(process.cwd(), 'node_modules'), join(copy, 'node_modules'))
  assert.equal(existsSync(join(copy, '../packages')), false)
  execFileSync(process.execPath, [join(copy, 'build.mjs'), '--preview'], { cwd: path, stdio: 'pipe' })
  const dist = join(path, 'dist')
  const all = readFileSync(join(dist, 'benchmarks/index.html'), 'utf8')
  assert.match(all, /<h1>Model benchmarks\.<\/h1>/)
  assert.match(all, /<p class="awaiting">No results are published yet\.<\/p>/)
  assert.doesNotMatch(all, /%%\w+%%|<table|benchmarks\/report/)
  assert.equal(existsSync(join(dist, 'benchmarks/report')), false)
  assert.doesNotMatch(readFileSync(join(dist, 'index.html'), 'utf8'), /Model benchmarks|bench-compact/)
  assert.deepEqual(checkLinks(dist, 'benchmarks').pages, 1)
})
