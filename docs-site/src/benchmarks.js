import { benchmarkGuide, github } from './project.js'

const escape = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('%', '&#37;')
const number = (value) => (value == null ? '—' : value.toLocaleString('en-US', { maximumFractionDigits: 3 }))

// Keep the report's configuration labels, order, exclusions and denominators.
// Never inject a model label as markup or substitute data from a preview run.
export function resultsTable(report, limit = Infinity) {
  if (!report) return ''
  if (
    report.format !== 'ugas-benchmark/site@1' ||
    report.preview !== false ||
    !Array.isArray(report.leaderboard)
  )
    throw Error('Expected a published UGAS benchmark report')
  if (!report.leaderboard.length) return ''
  return `<div class="bench-scroll" tabindex="0" role="region" aria-label="Published model results"><table>
 <thead><tr><th>Model configuration</th><th>Passed / graded</th><th>Pass rate</th><th>Median tokens</th><th>Median cost</th><th>Median time</th></tr></thead>
 <tbody>${report.leaderboard
   .slice(0, limit)
   .map((row) => {
     const { numerator, denominator } = row.pass_rate
     return `<tr><th scope="row">${escape(row.config)}</th>
   <td>${numerator} / ${denominator}</td><td>${denominator ? ((100 * numerator) / denominator).toFixed(1) + '%' : '—'}</td>
   <td>${number(row.median_tokens == null ? null : Math.round(row.median_tokens))}</td><td>${row.median_cost_usd == null ? '—' : '$' + number(row.median_cost_usd)}</td>
   <td>${row.median_wall_time_s == null ? '—' : number(row.median_wall_time_s) + ' s'}</td></tr>`
   })
   .join('')}</tbody></table></div>`
}
export function modelSection(report, compact = false) {
  const table = resultsTable(report, compact ? 4 : Infinity)
  if (compact && !table) return ''
  const tag = compact ? 'h2' : 'h1'
  return `<section class="band scores"><div class="eyeline">AI agents</div><${tag}>Model benchmarks.</${tag}>
 <p>How often can a coding agent write or repair gameplay data that passes the hidden scenarios?</p>
 ${table || '<p class="awaiting">No results published yet. Model scores will appear here after the first approved runs.</p>'}
 ${table ? '<p class="fine">Configurations ordered by median cost. Pass rates exclude runner failures and unsupported attempts.</p>' : ''}
 <div class="row">${compact ? '<a class="cta" href="benchmarks/">All results →</a>' : table ? '<a class="cta" href="benchmarks/report/">Explore runs →</a><a href="benchmarks/report/data.json" download>Download JSON</a>' : ''}
 <a href="${benchmarkGuide}#results-site">Methodology ↗</a>
 <a href="${github}/releases/tag/benchmark/results">Published records ↗</a></div></section>`
}
