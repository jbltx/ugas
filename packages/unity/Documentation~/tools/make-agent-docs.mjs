// Post-build step for the DocFX site. Run after `docfx docfx.json` from any directory:
//
//   node Documentation~/tools/make-agent-docs.mjs
//
// It writes, into Documentation~/_site:
//   - a Markdown twin next to every HTML page (replace `.html` with `.md`, or append `.md`; X.html.md is a copy), from the article sources and
//     from DocFX's markdown API output (obj/api-md), with cross-references resolved to links;
//   - a <link rel="alternate" type="text/markdown"> in each HTML page pointing at its twin;
//   - llms.txt (index, https://llmstxt.org) and llms-full.txt (every page, in the same order).
// It fails if any HTML page has no twin.
//
// DOCS_BASE_URL sets the absolute URL used in llms.txt (default: the published site).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = path.join(root, '_site');
const apiMd = path.join(root, 'obj', 'api-md');
const baseUrl = (process.env.DOCS_BASE_URL || 'https://www.jbltx.com/ugas-unity/').replace(/\/?$/, '/');
const pkg = JSON.parse(fs.readFileSync(path.join(root, '..', 'package.json'), 'utf8'));

const read = (p) => fs.readFileSync(p, 'utf8');
const toPosix = (p) => p.split(path.sep).join('/');

// --- Cross-reference maps -------------------------------------------------------------------------------

function parseXrefMap(file) {
  const map = new Map();
  if (!fs.existsSync(file)) return map;
  let uid = null, name = null;
  for (const line of read(file).split('\n')) {
    let m;
    if ((m = line.match(/^- uid: (.*)$/))) { uid = m[1].trim(); name = null; }
    else if (uid && (m = line.match(/^  name: (.*)$/))) name = m[1].trim();
    else if (uid && (m = line.match(/^  href: (.*)$/))) map.set(uid, { name: name || uid, href: m[1].trim() });
  }
  return map;
}

const localXref = parseXrefMap(path.join(site, 'xrefmap.yml'));
const unityXref = parseXrefMap(path.join(root, '.refs', 'unity-xrefmap.yml'));

// Link target for a uid, seen from the page at sitePath (e.g. "api/X.md").
function resolveUid(uid, sitePath) {
  const local = localXref.get(uid);
  if (local) {
    const [file, hash] = local.href.split('#');
    const md = file.replace(/\.html$/, '.md');
    const rel = toPosix(path.relative(path.dirname(sitePath), md)) || path.basename(md);
    return { name: local.name, href: rel + (hash ? '#' + hash : '') };
  }
  const unity = unityXref.get(uid);
  if (unity) return unity;
  if (/^System\.[\w.]+$/.test(uid)) return { name: uid.split('.').pop(), href: `https://learn.microsoft.com/dotnet/api/${uid.toLowerCase()}` };
  return null;
}

function xrefLink(uid, text, sitePath) {
  const target = resolveUid(uid, sitePath);
  const label = text || (target ? target.name : uid.split('.').pop());
  return target ? `[${label}](${target.href})` : `\`${label}\``;
}

function resolveXrefs(md, sitePath) {
  return md
    // DocFX inline tags: <xref href="Uid" ...></xref> and <xref href="Uid" ...>text</xref>
    .replace(/<xref href="([^"]+)"[^>]*>([\s\S]*?)<\/xref>/g, (_, uid, text) =>
      xrefLink(decodeURIComponent(uid).replace(/\?.*$/, ''), text.trim(), sitePath))
    // Markdown link form [text](xref:Uid)
    .replace(/\[([^\]]+)\]\(xref:([^)\s]+)\)/g, (_, text, uid) => xrefLink(decodeURIComponent(uid), text, sitePath))
    // Markdown autolink form <xref:Uid>
    .replace(/<xref:([^>\s]+)>/g, (_, uid) => xrefLink(decodeURIComponent(uid).replace(/\?.*$/, ''), '', sitePath));
}

// --- Twins ------------------------------------------------------------------------------------------------

function expandIncludes(md, file) {
  return md.replace(/\[!INCLUDE\s*\[[^\]]*\]\(([^)]+)\)\]/gi, (_, rel) => {
    const inc = path.resolve(path.dirname(file), rel);
    return expandIncludes(read(inc), inc);
  });
}

function articleTwin(sourceRel, sitePath) {
  const file = path.join(root, sourceRel);
  let md = expandIncludes(read(file), file).replace(/^---\n[\s\S]*?\n---\n+/, '');
  return resolveXrefs(md, sitePath);
}

// The markdown API output leaves external base types and interfaces as plain names; rebuild those two
// lists from the ManagedReference YAML so Unity types link to the Scripting API like the HTML pages do.
function uidList(yml, key) {
  const m = yml.match(new RegExp(`^  ${key}:\\n((?:  - .*\\n)+)`, 'm'));
  return m ? m[1].trim().split('\n').map((l) => l.replace(/^\s*- /, '').trim()) : null;
}

// Short display name for a UID, generic-aware: System.IEquatable{UGAS.PredictionKey} -> IEquatable{PredictionKey}.
function displayName(uid) {
  const open = uid.indexOf('{');
  if (open < 0) return uid.split('.').pop();
  const args = [];
  let depth = 0, start = open + 1;
  for (let i = start; i < uid.length; i++) {
    const c = uid[i];
    if (c === '{') depth++;
    else if (c === '}' && depth-- === 0) { args.push(uid.slice(start, i)); break; }
    else if (c === ',' && depth === 0) { args.push(uid.slice(start, i)); start = i + 1; }
  }
  return `${uid.slice(0, open).split('.').pop()}{${args.map((a) => displayName(a.trim())).join(', ')}}`;
}

function relinkTypeLists(md, sitePath) {
  const ymlFile = path.join(root, 'api', path.basename(sitePath).replace(/\.md$/, '.yml'));
  if (!fs.existsSync(ymlFile)) return md;
  const yml = read(ymlFile);
  const name = (uid) => xrefLink(uid, (resolveUid(uid, sitePath)?.name || displayName(uid)).replace(/\{/g, '<').replace(/\}/g, '>'), sitePath);
  const inheritance = uidList(yml, 'inheritance');
  if (inheritance) {
    const self = path.basename(sitePath, '.md');
    const chain = [...inheritance, self].map(name).join(' ← \n');
    md = md.replace(/(#### Inheritance\n\n)[\s\S]*?(?=\n\n)/, `$1${chain}`);
  }
  const implementsList = uidList(yml, 'implements');
  if (implementsList) md = md.replace(/(#### Implements\n\n)[\s\S]*?(?=\n\n|\n?$)/, `$1${implementsList.map(name).join(', \n')}`);
  return md;
}

function apiTwin(sitePath) {
  let md = read(path.join(apiMd, path.basename(sitePath)));
  md = relinkTypeLists(resolveXrefs(md, sitePath), sitePath);
  // Inherited Unity/System members are long and add nothing an agent needs; the base types are listed.
  md = md.replace(/#### Inherited Members\n[\s\S]*?(?=\n#{1,4} |\n?$)/g, '');
  // Enum fields have no anchor in the markdown output; add the one DocFX uses in HTML (Type_Uid_Field).
  const typeId = md.match(/^# <a id="([^"]+)"><\/a>/m)?.[1];
  if (typeId) md = md.replace(/^`(\w+) = [^`\n]*`/gm, (line, f) => `<a id="${typeId}_${f}"></a> ${line}`);
  // DocFX puts member anchors in headings (<a id="Uid_Member"></a>); member links use them, so they stay.
  // Unescape link destinations (DocFX writes Foo\-1.md for generic types).
  md = md.replace(/\]\(([^)\s]+)\)/g, (_, dest) => `](${dest.replace(/\\(.)/g, '$1')})`);
  return md.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

const manifest = JSON.parse(read(path.join(site, 'manifest.json')));
const pages = []; // { sitePath (.md), title, summary, md, kind }

for (const f of manifest.files) {
  const html = f.output?.['.html']?.relative_path;
  if (!html || (f.type !== 'Conceptual' && f.type !== 'ManagedReference')) continue;
  const sitePath = html.replace(/\.html$/, '.md');
  const md = f.type === 'Conceptual' ? articleTwin(f.source_relative_path, sitePath) : apiTwin(sitePath);
  fs.writeFileSync(path.join(site, sitePath), md);
  pages.push({ sitePath, kind: f.type, md, title: titleOf(md, sitePath) });
}

function titleOf(md, sitePath) {
  const h1 = md.match(/^# (.+)$/m);
  return h1 ? h1[1].replace(/\\/g, '').trim() : path.basename(sitePath, '.md');
}

// First prose paragraph, flattened to one line, for llms.txt descriptions.
function summaryOf(md) {
  const body = md.replace(/^# .*$/m, '').replace(/```[\s\S]*?```/g, '');
  for (const para of body.split(/\n\s*\n/)) {
    const t = para.trim();
    if (!t || /^(#|Namespace:|Assembly:|\||- |\* |<)/.test(t)) continue;
    const flat = t.replace(/\s+/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/`/g, '');
    return flat.length > 220 ? flat.slice(0, 217).replace(/\s+\S*$/, '') + '…' : flat;
  }
  return '';
}

// --- Alternate links + coverage --------------------------------------------------------------------------

const missing = [];
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'public') walk(p); continue; }
    if (!e.name.endsWith('.html') || e.name === 'toc.html') continue;
    const twin = p.replace(/\.html$/, '.md');
    if (!fs.existsSync(twin)) { missing.push(toPosix(path.relative(site, p))); continue; }
    // Alias so both rules work: replace .html with .md (X.md) or append .md to the URL (X.html.md).
    fs.copyFileSync(twin, p + '.md');
    const html = read(p);
    let out = html;
    if (!out.includes('type="text/markdown"')) {
      const link = `<link rel="alternate" type="text/markdown" href="${path.basename(twin)}">`;
      out = out.replace('</head>', `  ${link}\n  </head>`);
    }
    // The footer links llms.txt at the site root; make it relative to this page (works in version folders too).
    const toRoot = toPosix(path.relative(path.dirname(p), site));
    out = out.replace(/href="llms\.txt"/g, `href="${toRoot ? toRoot + '/' : ''}llms.txt"`);
    if (out !== html) fs.writeFileSync(p, out);
  }
}
walk(site);
if (missing.length) {
  console.error(`No Markdown twin for:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}

// --- llms.txt / llms-full.txt ----------------------------------------------------------------------------

const byPath = new Map(pages.map((p) => [p.sitePath, p]));
const url = (sitePath) => baseUrl + sitePath;

// Manual pages in table-of-contents order, then the landing page's links.
const manualToc = JSON.parse(read(path.join(site, 'manual', 'toc.json'))).items;
const manual = manualToc.map((i) => byPath.get('manual/' + i.href.replace(/\.html$/, '.md'))).filter(Boolean);
const changelog = manual.find((p) => p.sitePath === 'manual/changelog.md');
const manualCore = manual.filter((p) => p !== changelog);

// API grouped by namespace, in the API table of contents order.
const apiToc = JSON.parse(read(path.join(site, 'api', 'toc.json'))).items;
const namespaces = apiToc.map((ns) => ({
  page: byPath.get('api/' + ns.href.replace(/\.html$/, '.md')),
  name: ns.name,
  types: (ns.items || []).map((t) => byPath.get('api/' + t.href.replace(/\.html$/, '.md'))).filter(Boolean),
}));

const entry = (p, name) => {
  const s = summaryOf(p.md);
  return `- [${name || p.title}](${url(p.sitePath)})${s ? ': ' + s : ''}`;
};

const typeName = (p) => p.title.replace(/^(Class|Struct|Interface|Enum|Delegate) /, '');

let llms = `# ${pkg.displayName}\n\n> ${pkg.description}\n\n`;
llms += `Package \`${pkg.name}\` ${pkg.version}, Unity ${pkg.unity}+. Every page of this site is available as Markdown: `
  + `replace \`.html\` with \`.md\` in its URL, or append \`.md\` to it. [llms-full.txt](${url('llms-full.txt')}) has all pages in one file.\n\n`;
llms += `## Manual\n\n${manualCore.map((p) => entry(p)).join('\n')}\n\n`;
for (const ns of namespaces) {
  llms += `## API: ${ns.name}\n\n`;
  if (ns.page) llms += `- [Namespace ${ns.name}](${url(ns.page.sitePath)}): ${ns.types.length} types.\n`;
  llms += ns.types.map((t) => entry(t, typeName(t))).join('\n') + '\n\n';
}
llms += '## Optional\n\n';
if (changelog) llms += `${entry(changelog)}\n`;
llms += '- [UGAS specification](https://github.com/jbltx/ugas): the language-neutral spec this package implements.\n';
llms += '- [Source code](https://github.com/jbltx/ugas/tree/main/packages/unity)\n';
fs.writeFileSync(path.join(site, 'llms.txt'), llms);

const ordered = [
  byPath.get('index.md'),
  ...manualCore,
  ...namespaces.flatMap((ns) => [ns.page, ...ns.types]),
  changelog,
].filter(Boolean);
const seen = new Set(ordered);
const rest = pages.filter((p) => !seen.has(p));
if (rest.length) {
  console.error(`Pages missing from llms ordering: ${rest.map((p) => p.sitePath).join(', ')}`);
  process.exit(1);
}
// llms-full.txt sits at the site root: rebase each page's relative links (and same-page fragments) onto it.
const isLocal = (d) => !/^([a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(d);
function rebase(md, sitePath) {
  return md.replace(/\]\(([^)\s]+)\)/g, (all, dest) => {
    if (!isLocal(dest)) return all;
    const [file, hash] = dest.split('#');
    const target = file ? path.posix.normalize(path.posix.join(path.posix.dirname(sitePath), file)) : sitePath;
    return `](${target}${hash !== undefined ? '#' + hash : ''})`;
  });
}
const full = `# ${pkg.displayName} (${pkg.name} ${pkg.version})\n\n> ${pkg.description}\n\n`
  + ordered.map((p) => `<!-- Source: ${url(p.sitePath)} -->\n\n${rebase(p.md, p.sitePath).trim()}\n`).join('\n---\n\n');
fs.writeFileSync(path.join(site, 'llms-full.txt'), full);

// --- Link check: every local link and fragment in the twins and llms-full.txt must resolve -----------------

const slug = (t) => t.trim().toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
const anchorCache = new Map();
function anchorsOf(file) {
  if (!anchorCache.has(file)) {
    const text = read(file).replace(/```[\s\S]*?```/g, '');
    const ids = new Set();
    for (const m of text.matchAll(/<a (?:id|name)="([^"]+)"/g)) ids.add(m[1]);
    const counts = new Map();
    for (const m of text.matchAll(/^#{1,6} (.+)$/gm)) {
      const s = slug(m[1]); const n = counts.get(s) || 0; counts.set(s, n + 1);
      ids.add(n ? `${s}-${n}` : s);
    }
    anchorCache.set(file, ids);
  }
  return anchorCache.get(file);
}
const broken = [];
function checkLinks(file, base) {
  const text = read(file).replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const dest = m[1];
    if (!isLocal(dest)) continue;
    const [f, hash] = dest.split('#');
    const target = f ? path.join(site, path.posix.dirname(base), decodeURIComponent(f)) : file;
    const where = toPosix(path.relative(site, file));
    if (!fs.existsSync(target)) { broken.push(`${where}: ${dest}`); continue; }
    if (hash && target.endsWith('.md') && !anchorsOf(target).has(decodeURIComponent(hash))) broken.push(`${where}: ${dest} (no anchor)`);
  }
}
for (const p of pages) checkLinks(path.join(site, p.sitePath), p.sitePath);
checkLinks(path.join(site, 'llms-full.txt'), 'llms-full.txt');
(function checkFooter(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'public') checkFooter(p); continue; }
    if (!e.name.endsWith('.html')) continue;
    if (e.name !== 'toc.html') for (const ext of ['.md', '.html.md']) {
      const twin = p.replace(/\.html$/, ext);
      if (!fs.existsSync(twin)) broken.push(`${toPosix(path.relative(site, p))}: no ${ext} twin`);
    }
    for (const m of read(p).matchAll(/href="([^"]*llms\.txt)"/g))
      if (!fs.existsSync(path.join(path.dirname(p), m[1]))) broken.push(`${toPosix(path.relative(site, p))}: ${m[1]}`);
  }
})(site);
// Generic type names in inheritance/implements lists must be balanced (no stray `Foo>` from a split UID).
for (const p of pages) {
  for (const m of p.md.matchAll(/#### (?:Inheritance|Implements)\n\n([\s\S]*?)(?=\n\n|\n?$)/g)) {
    const text = m[1].replace(/\]\([^)]*\)/g, ']');
    if ((text.match(/</g) || []).length !== (text.match(/>/g) || []).length || /(^|[\s\[,])[\w.]*>/.test(text.replace(/<[^<>]*>/g, '')))
      broken.push(`${p.sitePath}: malformed type list: ${text.replace(/\s+/g, ' ')}`);
  }
}
if (broken.length) {
  console.error(`${broken.length} broken local links:\n  ${broken.slice(0, 50).join('\n  ')}`);
  process.exit(1);
}

console.log(`Wrote ${pages.length} Markdown twins, llms.txt (${llms.length} B), llms-full.txt (${full.length} B).`);
