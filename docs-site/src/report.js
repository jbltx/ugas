// The website as the frame of the benchmark report. The benchmark library renders each page's content;
// this module sets it in the site's header, footer, font and themes (see `Layout` in
// packages/benchmark/src/site/render.ts).
import { createHash } from 'node:crypto'
import { masthead, footer, icon } from './pages.js'

const escape = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** Fills the site template. Page content may hold %%SPEC_BASE%% and %%LATEST_VERSION%% marks of its own. */
export function fillTemplate(template, vars, latest, specBase) {
  return template
    .replace(/%%(\w+)%%/g, (_, key) => vars[key])
    .replaceAll('%%LATEST_VERSION%%', latest)
    .replaceAll('%%SPEC_BASE%%', specBase)
}

const journeyStyles = '<link rel="stylesheet" href="assets/journey.css">'
/** What a page loads to show a part of the report: the site's colours for it, then the report's own two files. */
const reportFiles = (report) => `<link rel="stylesheet" href="assets/report.css">
  <link rel="stylesheet" href="${report}style.css">
  <script src="${report}site.js"></script>`
/** The style sheets of a site page. With `report`, the page also shows a part of the report from that folder. */
export const pageStyles = (report) => journeyStyles + (report ? '\n  ' + reportFiles(report) : '')

const mark = '<!--report content-->'

/**
 * A layout for the report's pages. A report page has no <base>: the links in its content are relative to
 * the page. The site's own links get the path back to the site root instead. The content security
 * policy lets the page load the site's own files and nothing else, so text from a run can never become
 * code or a style.
 */
export function reportLayout({ template, latest, specBase }) {
  return {
    palette: 'host',
    page(shell) {
      const home = shell.root + '../../'
      const name = (shell.preview ? 'Preview. ' : '') + shell.name
      let html = fillTemplate(
        template,
        {
          SPEC_BASE: specBase,
          BASE: './',
          TITLE: escape(name) + ' · Benchmarks',
          DESCRIPTION: escape(shell.description),
          PAGE: 'report',
          SCRIPT: 'app',
          STYLES: mark + 'styles',
          HEADER: masthead('benchmarks', '#main'),
          CONTENT: mark,
          CLOSE: icon('x'),
          FOOTER: footer(''),
        },
        latest,
        specBase,
      )
      html = html
        .replace(/\s*<base href="[^"]*">/, '')
        .replace(/(\s(?:href|src))="(?![a-z][a-z0-9+.-]*:|\/|#)([^"]*)"/gi, (_, attr, url) => `${attr}="${home}${url}"`)
        .replace('<html ', `<html data-home="${home}" `)
      const inline = html.match(/<script>([\s\S]*?)<\/script>/)
      const hash = inline ? ` 'sha256-${createHash('sha256').update(inline[1]).digest('base64')}'` : ''
      const policy = `default-src 'none'; style-src 'self'; script-src 'self'${hash}; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'`
      return html
        .replace(
          '<meta charset="utf-8">',
          `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${policy}">\n  <meta name="referrer" content="no-referrer">`,
        )
        .replace(
          mark + 'styles',
          `<link rel="stylesheet" href="${home}assets/report.css">\n  <link rel="stylesheet" href="${shell.stylesheet}">\n  <script src="${shell.script}"></script>`,
        )
        .replace(mark, () => shell.content)
    },
  }
}
