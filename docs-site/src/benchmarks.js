import { benchmarkGuide, github } from './project.js'

// The benchmark library (packages/benchmark/src/site/index.ts) owns the numbers, how they are written
// and the words around them. This module places them in the website and formats nothing.
// `bench` is { report, fragment } from that library, or undefined in a copy of the website without it.

// Page templates fill %%NAME%% marks. Text from a record must never form one.
const guard = (html) => html.replaceAll('%', '&#37;')
const text = (value) =>
  guard(
    String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
  )

export const reportPath = 'benchmarks/report/'
/** Most configurations the homepage shows. */
export const homeLimit = 4

/** A published report, or nothing. A preview is never shown as a result. */
function published(bench) {
  if (!bench) return null
  const { report } = bench
  if (report?.format !== 'ugas-benchmark/report@1' || report.preview !== false || !Array.isArray(report.leaderboard))
    throw Error('Expected a published UGAS benchmark report')
  return report
}

/** True when the page shows the full leaderboard and needs the report's style sheet. */
export const hasResults = (bench) => !!published(bench) && !published(bench).empty

export function modelSection(bench, compact = false) {
  const report = published(bench)
  const results = !!report && !report.empty
  if (compact && !results) return ''
  const tag = compact ? 'h2' : 'h1'
  const words = report?.text
  const table = results
    ? guard(bench.fragment(report, compact ? { form: 'compact', limit: homeLimit } : { form: 'full', base: reportPath }))
    : ''
  const lead = words
    ? `<p>${text(words.title)}</p>${compact ? '' : `<p class="fine">${text(words.intro)}</p>${words.tally ? `<p class="fine">${text(words.tally)}</p>` : ''}`}`
    : ''
  const empty = words
    ? `<p class="awaiting"><strong>${text(words.empty.head)}</strong> ${text(words.empty.rest)}</p>`
    : '<p class="awaiting">No results are published yet.</p>'
  const rules = compact && results ? `<p class="fine">${text(words.rules.order)} ${text(words.rules.pass_rate)}</p>` : ''
  const links = compact
    ? '<a class="cta" href="benchmarks/">All results →</a>'
    : results
      ? `<a class="cta" href="${reportPath}">Explore runs →</a><a href="${reportPath}data.json" download>Download JSON</a>`
      : ''
  return `<section class="band scores"><div class="eyeline">AI agents</div><${tag}>Model benchmarks.</${tag}>
 ${lead}
 ${table || empty}
 ${rules}
 <div class="row">${links}
 <a href="${benchmarkGuide}#results-site">Methodology ↗</a>
 <a href="${github}/releases/tag/benchmark/results">Published records ↗</a></div></section>`
}
