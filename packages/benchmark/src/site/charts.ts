// The drawings of a run page, as SVG text made at build time: the trace of one scenario (attribute
// values, effects held, checks) and the strip of an agent's tool calls. Both use one form, lanes over
// a shared time axis, so they read the same way. Everything is drawn here, with no script: the page's
// script only adds a playhead on top. Every name drawn is untrusted and goes through `esc`; colours and
// sizes come from classes in the style sheet, never from a value in a record.
import type { Timeline, ToolCategory, ToolEvent, TurnEvent } from '../timeline.ts';
import { fmtValue, MAX_MAP_TEAMS, shortName, type ScenarioView } from './behaviour.ts';

/**
 * The characters that change the direction text is laid out in without showing themselves: the
 * embeddings, overrides and isolates (U+202A to U+202E, U+2066 to U+2069) and the marks (U+200E, U+200F,
 * U+061C). In a name an agent wrote they can make a path or a value read as another one.
 */
const BIDI_CONTROL = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/**
 * Text made safe for HTML text and attribute values. A direction control character is replaced by its
 * code point in brackets, such as `[U+202E]`, so it is seen and reorders nothing.
 */
export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    .replace(BIDI_CONTROL, (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`);
}

/** Drawing width in user units; the drawing scales to its container. */
const W = 720;
const X0 = 8;
const X1 = W - 8;
/** A coordinate with at most two decimals, so the same input always gives the same text. */
const n = (v: number): string => String(Math.round(v * 100) / 100);
/** A rough text width at the label size, to keep labels from overlapping. */
const textWidth = (s: string): number => Array.from(s).length * 6.6 + 6;

/** Tick values from 0 to `max`: a step of 1, 2 or 5 times a power of ten, at most eight ticks. */
export function ticks(max: number): number[] {
  if (!(max > 0)) return [0];
  const raw = max / 7;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let i = 0; i * step <= max * (1 + 1e-9) && out.length < 12; i += 1) out.push(Number((i * step).toPrecision(12)));
  return out;
}

/** Labels placed left to right in as few rows as fit, at most `maxRows`; `row` is -1 for one that found no room. */
function placeRows<T extends { x: number; w: number }>(items: T[], maxRows: number): Array<T & { row: number }> {
  const end: number[] = [];
  return items.map((it) => {
    let row = end.findIndex((e) => e <= it.x);
    if (row === -1 && end.length < maxRows) { row = end.length; end.push(0); }
    if (row !== -1) end[row] = it.x + it.w;
    return { ...it, row };
  });
}

function axis(y: number, max: number, x: (t: number) => number, unit: string): string {
  const ts = ticks(max);
  return `<line class="axis" x1="${X0}" x2="${X1}" y1="${n(y)}" y2="${n(y)}"/>${ts.map((t, i) => `<line class="axis" x1="${n(x(t))}" x2="${n(x(t))}" y1="${n(y)}" y2="${n(y + 4)}"/><text class="tick" x="${n(x(t))}" y="${n(y + 16)}" text-anchor="${i === 0 ? 'start' : x(t) > X1 - 20 ? 'end' : 'middle'}">${esc(fmtValue(t))}${i === ts.length - 1 ? esc(unit) : ''}</text>`).join('')}`;
}

/**
 * One scenario as lanes over time: what the scenario did, each charted attribute as a step line with the
 * values the checks expect, each effect, ability and tag as bars while it is held, and the checks at the
 * times they are made. A circle is a check that passed, a cross one that failed.
 */
export function scenarioChart(view: ScenarioView, label: string): string {
  const D = view.duration > 0 ? view.duration : 1;
  const x = (t: number) => X0 + (Math.min(Math.max(t, 0), D) / D) * (X1 - X0);
  /** Where what the frames say stops: the first frame not read, or the end. */
  const knownEnd = view.known === null ? D : Math.min(view.known, D);
  /** A short upright bar at time `t` over a lane, saying a limit stopped what is drawn there. */
  const cutMark = (t: number, top: number, h: number, words: string) => `<g class="cut"><title>${esc(words)}</title><line x1="${n(x(t))}" x2="${n(x(t))}" y1="${n(top)}" y2="${n(top + h)}"/></g>`;
  const parts: string[] = [];
  const guides: number[] = [];
  let y = 4;

  if (view.steps.length > 0) {
    parts.push(`<text class="lane-name" x="${X0}" y="${n(y + 11)}">Scenario steps</text>`);
    if (view.stepsTotal > view.steps.length) parts.push(`<text class="lane-kind" x="${X1}" y="${n(y + 11)}" text-anchor="end">${esc(`the first ${view.steps.length} of ${view.stepsTotal}; later steps not marked`)}</text>`);
    y += 16;
    const placed = placeRows(view.steps.map((s) => ({ ...s, x: x(s.t), w: textWidth(s.label) + 8 })), 4);
    const rows = Math.max(1, ...placed.map((p) => p.row + 1));
    const unlabelled = placed.filter((p) => p.row === -1).length;
    for (const p of placed) {
      guides.push(p.x);
      if (p.row === -1) continue;
      // A label that would run off the right edge is anchored at its end instead.
      const flip = p.x + p.w > X1;
      parts.push(`<path class="step-mark" d="M${n(p.x - 4)} ${n(y + p.row * 16 + 2)}h8l-4 7z"/><text class="step-label" x="${n(flip ? p.x - 7 : p.x + 7)}" y="${n(y + p.row * 16 + 10)}"${flip ? ' text-anchor="end"' : ''}>${esc(p.label)}</text>`);
    }
    y += rows * 16 + 4;
    if (unlabelled > 0) { parts.push(`<text class="lane-kind" x="${X0}" y="${n(y + 6)}">${unlabelled} more steps at times already full are marked by a line only</text>`); y += 12; }
  }
  const top = y;

  for (const c of view.controllers) {
    if (c.id !== '') { parts.push(`<text class="lane-group" x="${X0}" y="${n(y + 12)}">${esc(shortName(c.id))}</text>`); y += 18; }
    for (const a of c.attributes) {
      const H = 34;
      const span = a.max - a.min;
      const yv = (v: number) => (span === 0 ? y + 16 + H / 2 : y + 16 + 3 + (1 - (v - a.min) / span) * (H - 6));
      // Where the line stops: a limit on its points, the first frame not read, or the end.
      const end = Math.min(a.cut ?? D, knownEnd);
      const whole = a.cut === null && view.known === null;
      const range = !whole ? `from ${fmtValue(a.first)} (not charted from ${fmtValue(end)} s)` : a.first === a.last ? fmtValue(a.first) : `${fmtValue(a.first)} to ${fmtValue(a.last)}`;
      parts.push(`<text class="lane-name" x="${X0}" y="${n(y + 11)}">${esc(shortName(a.name))}</text><text class="lane-value" x="${X1}" y="${n(y + 11)}" text-anchor="end">${esc(range)}</text>`);
      parts.push(`<rect class="lane-bg" x="${X0}" y="${n(y + 16)}" width="${X1 - X0}" height="${H}"/>`);
      let d = '';
      a.points.forEach((p, i) => { d += i === 0 ? `M${n(x(p.t))} ${n(yv(p.v))}` : `H${n(x(p.t))}V${n(yv(p.v))}`; });
      d += `H${n(x(end))}`;
      parts.push(whole
        ? `<path class="line" d="${d}"/><circle class="line-end" cx="${n(x(D))}" cy="${n(yv(a.last))}" r="3"/>`
        : `<path class="line" d="${d}"/>${cutMark(end, y + 16, H, `${shortName(a.name)}: not charted from ${fmtValue(end)} s (${a.cut !== null && a.cut <= knownEnd ? 'limit MAX_CHART_POINTS' : 'limit MAX_CHART_FRAMES'})`)}`);
      for (const e of a.expected) {
        const [cx, cy] = [x(e.t), yv(e.v)];
        const title = `<title>${esc(`Check ${e.index + 1} expects ${shortName(a.name)} = ${fmtValue(e.v)} at ${fmtValue(e.t)} s: ${e.pass ? 'pass' : 'fail'}`)}</title>`;
        parts.push(e.pass
          ? `<circle class="chk chk-pass" cx="${n(cx)}" cy="${n(cy)}" r="4.5">${title}</circle>`
          : `<g class="chk chk-fail">${title}<circle class="chk-ring" cx="${n(cx)}" cy="${n(cy)}" r="6.5"/><path d="M${n(cx - 4)} ${n(cy - 4)}l8 8M${n(cx + 4)} ${n(cy - 4)}l-8 8"/></g>`);
      }
      y += 16 + H + 6;
    }
    for (const l of c.spans) {
      const kind = l.kind === 'effect' ? 'effect' : l.kind === 'ability' ? 'ability' : 'tag';
      const most = Math.max(0, ...l.spans.map((s) => s.n));
      parts.push(`<text class="lane-name" x="${X0}" y="${n(y + 11)}">${esc(shortName(l.name))}</text><text class="lane-kind" x="${X1}" y="${n(y + 11)}" text-anchor="end">${kind}${most > 1 ? `, up to ×${esc(fmtValue(most))}` : ''}</text>`);
      for (const s of l.spans) {
        const w = Math.max(2, x(s.to) - x(s.from));
        const until = !s.held ? `to ${fmtValue(s.to)} s` : view.known === null ? 'on, still held at the end' : `on, still held in the last frame read (${fmtValue(s.to)} s on is not known)`;
        parts.push(`<rect class="span span-${kind}${s.held ? ' span-held' : ''}" x="${n(x(s.from))}" y="${n(y + 15)}" width="${n(w)}" height="12" rx="2"><title>${esc(`${shortName(l.name)}${s.n > 1 ? ` ×${fmtValue(s.n)}` : ''}: ${fmtValue(s.from)} s ${until}`)}</title></rect>`);
        // Still held when the frames stop: an arrow head at the end says the bar does not end there.
        if (s.held) parts.push(`<path class="held-end" d="M${n(x(s.from) + w)} ${n(y + 13)}l6 8l-6 8z"/>`);
        if (s.n > 1 && w > 26) parts.push(`<text class="span-n span-n-${kind}" x="${n(x(s.from) + 4)}" y="${n(y + 24.5)}">×${esc(fmtValue(s.n))}</text>`);
      }
      for (const t of l.executed) parts.push(`<line class="exec" x1="${n(x(t))}" x2="${n(x(t))}" y1="${n(y + 12)}" y2="${n(y + 30)}"/>`);
      for (const t of l.rejected) parts.push(`<path class="rejected" d="M${n(x(t) - 3)} ${n(y + 18)}l6 6M${n(x(t) + 3)} ${n(y + 18)}l-6 6"><title>${esc(`rejected at ${fmtValue(t)} s`)}</title></path>`);
      if (l.cut !== null) parts.push(cutMark(l.cut, y + 12, 18, `${shortName(l.name)}: not every mark from ${fmtValue(l.cut)} s on is drawn (limit MAX_LANE_MARKS)`));
      y += 34;
    }
  }

  const timed = view.checks.filter((c) => c.t !== null);
  const untimed = view.checks.filter((c) => c.t === null);
  if (view.checks.length > 0) {
    parts.push(`<text class="lane-name" x="${X0}" y="${n(y + 11)}">${view.checksTotal > view.checks.length ? esc(`Checks (the first ${view.checks.length} of ${view.checksTotal})`) : 'Checks'}</text>`);
    if (untimed.length > 0) {
      const full = `not tied to a time: ${untimed.map((c) => `${c.index + 1} ${c.pass ? '✓' : '✗'}`).join('  ')}`;
      const cps = Array.from(full);
      parts.push(`<text class="lane-kind" x="${X1}" y="${n(y + 11)}" text-anchor="end">${esc(cps.length <= 90 ? full : `${cps.slice(0, 80).join('').trimEnd()} … (${untimed.length} in all)`)}</text>`);
    }
    y += 16;
    const placed = placeRows(timed.map((c) => ({ ...c, x: x(c.t!) - 9, w: 24 })), 4);
    const rows = Math.max(1, ...placed.map((p) => p.row + 1));
    for (const p of placed) {
      if (p.row === -1) continue;
      const cx = Math.min(Math.max(p.x + 9, X0 + 9), X1 - 9);
      parts.push(`<g class="flag flag-${p.pass ? 'pass' : 'fail'}"><title>${esc(`Check ${p.index + 1} (${p.kind}) at ${fmtValue(p.t!)} s: ${p.pass ? 'pass' : 'fail'}`)}</title><rect x="${n(cx - 10)}" y="${n(y + p.row * 18)}" width="20" height="15" rx="3"/><text x="${n(cx)}" y="${n(y + p.row * 18 + 11.5)}" text-anchor="middle">${p.pass ? '✓' : '✗'}${p.index + 1}</text></g>`);
    }
    const hidden = placed.filter((p) => p.row === -1).length;
    y += rows * 18 + 2;
    if (hidden > 0) { parts.push(`<text class="lane-kind" x="${X0}" y="${n(y + 10)}">${hidden} more checks at times already full; see the checks table</text>`); y += 14; }
  }
  const bottom = y + 2;
  const guideLines = [...new Set(guides.map((g) => n(g)))].map((g) => `<line class="guide" x1="${g}" x2="${g}" y1="${n(top)}" y2="${n(bottom)}"/>`).join('');
  // Past the first frame not read, nothing is known: shade it and say so, under the marks that are still known.
  const unknown = knownEnd >= D ? '' : `<g class="unknown"><title>${esc(`From ${fmtValue(knownEnd)} s on, the state frames are not read (limit MAX_CHART_FRAMES)`)}</title><rect x="${n(x(knownEnd))}" y="${n(top)}" width="${n(X1 - x(knownEnd))}" height="${n(Math.max(0, bottom - top))}"/></g>`;
  const height = bottom + 24;
  return `<svg class="trace" dir="ltr" viewBox="0 0 ${W} ${n(height)}" role="img" aria-label="${esc(label)}" data-x0="${X0}" data-x1="${X1}" data-max="${esc(String(D))}" data-top="${n(top)}" data-bottom="${n(bottom)}">${unknown}${guideLines}${parts.join('')}${axis(bottom, D, x, ' s')}</svg>`;
}

/** Where the scenario placed its controllers, seen from above (x to the right, y up). Null when it places fewer than two. */
export function placementMap(view: ScenarioView): string | null {
  const ps = view.placed;
  if (ps.length < 2) return null;
  const S = 150;
  const pad = 26;
  const [minX, maxX, minY, maxY] = [Math.min(...ps.map((p) => p.x)), Math.max(...ps.map((p) => p.x)), Math.min(...ps.map((p) => p.y)), Math.max(...ps.map((p) => p.y))];
  const extent = Math.max(maxX - minX, maxY - minY, 1e-9);
  const k = (S - 2 * pad) / extent;
  const px = (v: number) => pad + (v - minX) * k + ((S - 2 * pad) - (maxX - minX) * k) / 2;
  const py = (v: number) => S - pad - (v - minY) * k - ((S - 2 * pad) - (maxY - minY) * k) / 2;
  const kinds = markKinds(view);
  const dots = ps.map((p) => {
    const shape = mark(kinds.get(p.team)!, px(p.x), py(p.y));
    return `${shape}<text class="actor-name" x="${n(px(p.x))}" y="${n(py(p.y) - 9)}" text-anchor="middle">${esc(shortName(p.id))}</text>`;
  }).join('');
  const unit = ticks(extent)[1] ?? extent;
  return `<svg class="placement" dir="ltr" viewBox="0 0 ${S} ${S}" role="img" aria-label="${esc(`Controllers seen from above: ${placementWords(view)}`)}"><rect class="lane-bg" x="1" y="1" width="${S - 2}" height="${S - 2}" rx="4"/>${dots}<line class="axis" x1="10" x2="${n(10 + unit * k)}" y1="${S - 8}" y2="${S - 8}"/><text class="tick" x="${n(14 + unit * k)}" y="${S - 5}">${esc(fmtValue(unit))}</text></svg>`;
}

/** The marks of the placement map: one shape a team, in the order teams first appear, then one for no team and one shared by teams past MAX_MAP_TEAMS. */
type MarkKind = 0 | 1 | 2 | 3 | 'none' | 'other';
const TEAM_KINDS: MarkKind[] = [0, 1, 2, 3];
if (TEAM_KINDS.length !== MAX_MAP_TEAMS) throw new Error('one team mark a team up to MAX_MAP_TEAMS');

/** The mark each team of the map gets (null: no team). */
function markKinds(view: ScenarioView): Map<string | null, MarkKind> {
  const out = new Map<string | null, MarkKind>();
  let next = 0;
  for (const p of view.placed) {
    if (out.has(p.team)) continue;
    out.set(p.team, p.team === null ? 'none' : next < TEAM_KINDS.length ? TEAM_KINDS[next++] : 'other');
  }
  return out;
}

/** One mark centred on (x, y): a circle, a square, a triangle, a diamond; a hollow ring for no team; a cross for other teams. Shapes tell them apart without colour. */
function mark(kind: MarkKind, x: number, y: number): string {
  switch (kind) {
    case 0: return `<circle class="actor actor-t0" cx="${n(x)}" cy="${n(y)}" r="5"/>`;
    case 1: return `<rect class="actor actor-t1" x="${n(x - 4.5)}" y="${n(y - 4.5)}" width="9" height="9"/>`;
    case 2: return `<path class="actor actor-t2" d="M${n(x)} ${n(y - 6)}L${n(x + 6)} ${n(y + 4.5)}H${n(x - 6)}Z"/>`;
    case 3: return `<path class="actor actor-t3" d="M${n(x)} ${n(y - 6)}L${n(x + 6)} ${n(y)}L${n(x)} ${n(y + 6)}L${n(x - 6)} ${n(y)}Z"/>`;
    case 'none': return `<circle class="actor actor-none" cx="${n(x)}" cy="${n(y)}" r="4"/>`;
    case 'other': return `<path class="actor actor-other" d="M${n(x - 4)} ${n(y - 4)}l8 8M${n(x + 4)} ${n(y - 4)}l-8 8"/>`;
  }
}

/** The map's legend: each mark it draws, with the team it stands for. Team names are untrusted and escaped here. */
export function placementLegend(view: ScenarioView): string {
  const kinds = markKinds(view);
  if (view.placed.length < 2 || kinds.size === 0) return '';
  const items: string[] = [];
  let other = false;
  for (const [team, kind] of kinds) {
    if (kind === 'other') { other = true; continue; }
    items.push(`<li><svg class="key" dir="ltr" viewBox="0 0 14 14" aria-hidden="true">${mark(kind, 7, 7)}</svg>${team === null ? 'no team' : `team ${esc(shortName(team))}`}</li>`);
  }
  if (other) items.push(`<li><svg class="key" dir="ltr" viewBox="0 0 14 14" aria-hidden="true">${mark('other', 7, 7)}</svg>other team (not told apart; see the note)</li>`);
  return `<ul class="legend map-legend" aria-label="Marks of the map">${items.join('')}</ul>`;
}

/** Where each placed controller stands, in words: the map's text alternative. Names are untrusted: the caller escapes. */
export function placementWords(view: ScenarioView): string {
  return view.placed.map((p) => `${shortName(p.id)}${p.team === null ? '' : ` (team ${shortName(p.team)})`} at ${fmtValue(p.x)}, ${fmtValue(p.y)}`).join('; ');
}

/** What a scenario chart of this page draws, as a legend: only the marks at least one chart uses. Fixed text and drawings, nothing from a record. */
export function chartLegend(views: ScenarioView[]): string {
  const lanes = views.flatMap((v) => v.controllers);
  const attrs = lanes.flatMap((c) => c.attributes);
  const spans = lanes.flatMap((c) => c.spans);
  const sw = (inner: string) => `<svg class="key" dir="ltr" viewBox="0 0 26 14" aria-hidden="true">${inner}</svg>`;
  const items: Array<[boolean, string, string]> = [
    [views.some((v) => v.steps.length > 0), sw('<path class="step-mark" d="M9 3h8l-4 7z"/>'), 'something the scenario did'],
    [attrs.length > 0, sw('<path class="line" d="M1 4H13V10H25"/>'), 'an attribute\'s value'],
    [attrs.some((a) => a.expected.some((e) => e.pass)), sw('<path class="line" d="M1 7H25"/><circle class="chk chk-pass" cx="13" cy="7" r="4.5"/>'), 'the value a check expects, met'],
    [attrs.some((a) => a.expected.some((e) => !e.pass)), sw('<g class="chk chk-fail"><circle class="chk-ring" cx="13" cy="7" r="6"/><path d="M9.5 3.5l7 7M16.5 3.5l-7 7"/></g>'), 'the value a check expects, not met'],
    [spans.some((l) => l.spans.length > 0), sw('<rect class="span span-effect" x="1" y="1" width="24" height="12" rx="2"/>'), 'an effect, ability or tag while it is held'],
    [spans.some((l) => l.spans.some((x) => x.held)), sw('<rect class="span span-effect" x="1" y="1" width="16" height="12" rx="2"/><path class="held-end" d="M17 -1l6 8l-6 8z"/>'), 'still held at the last moment charted'],
    [spans.some((l) => l.executed.length > 0), sw('<line class="exec" x1="13" x2="13" y1="0" y2="14"/>'), 'an effect executed'],
    [spans.some((l) => l.rejected.length > 0), sw('<path class="rejected" d="M10 4l6 6M16 4l-6 6"/>'), 'an effect rejected'],
    [views.some((v) => v.checks.some((c) => c.t !== null)), sw('<g class="flag flag-pass"><rect x="3" y="0.75" width="20" height="12.5" rx="3"/><text x="13" y="10.5" text-anchor="middle">✓1</text></g>'), 'a check at the time it is made: ✓ passed, ✗ failed, with its number in the checks table'],
    [views.some((v) => v.known !== null) || attrs.some((a) => a.cut !== null) || spans.some((l) => l.cut !== null), sw('<g class="cut"><line x1="13" x2="13" y1="0" y2="14"/></g>'), 'a limit stopped the drawing here; the note under the chart says which'],
  ];
  const shown = items.filter(([used]) => used);
  return shown.length === 0 ? '' : `<ul class="legend" aria-label="How a scenario chart is drawn">${shown.map(([, key, words]) => `<li>${key}${words}</li>`).join('')}</ul>`;
}

export const CATEGORY_LABEL: Record<ToolCategory, string> = { write: 'Write and edit files', run: 'Run commands', read: 'Read and search', learn: 'Skills and web', other: 'Other tools' };
const CATEGORY_ORDER: ToolCategory[] = ['write', 'run', 'read', 'learn', 'other'];

/** Seconds from a millisecond offset, one decimal. */
export const fmtMs = (ms: number | null): string => (ms === null ? '' : `${(ms / 1000).toFixed(1)} s`);
/** A token count in thousands above a thousand. */
export const fmtK = (v: number): string => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v));

/** What one tool call was, in words, for a tooltip or a list. */
export function toolSummary(e: ToolEvent): string {
  const what = e.path !== null ? ` ${e.path}` : e.outside ? ' (a path outside the work directory)' : '';
  const status = e.status === 'ok' ? 'worked' : e.status === 'error' ? 'failed' : e.status === 'denied' ? 'denied' : 'no result';
  return `${e.tool}${what}: ${status}${e.duration_ms === null ? '' : `, ${fmtMs(e.duration_ms)}`}`;
}

/**
 * The run's tool calls as marks on lanes, one lane a kind of tool, over the transcript's own times (or
 * over the order of events when it carries none). Each mark links to its step in the list below.
 */
export function timelineStrip(tl: Timeline): string {
  const tools = tl.events.filter((e): e is ToolEvent => e.kind === 'tool');
  const turns = tl.events.filter((e): e is TurnEvent => e.kind === 'turn');
  const byTime = tl.clock === 'transcript' && tl.duration_ms !== null && tl.duration_ms > 0;
  const D = byTime ? tl.duration_ms! / 1000 : Math.max(1, tl.events.length - 1);
  const pos = new Map(tl.events.map((e, i) => [e, byTime ? (e.t_ms ?? 0) / 1000 : i]));
  const x = (t: number) => X0 + (Math.min(Math.max(t, 0), D) / D) * (X1 - X0);
  // What is drawn only (lanes, labels, axis) and the links, kept apart: the drawing is hidden from
  // assistive technology, which gets the group's label and each link's own name.
  const deco: string[] = [];
  const links: string[] = [];
  let y = 4;
  // When later events were not kept, what is drawn stops at the last kept one.
  const cut = tl.cut.events > 0;
  // The end event is kept whatever is cut, so it does not count: what is known stops at the last other event.
  const lastKept = Math.max(0, ...tl.events.filter((e) => e.kind !== 'end').map((e) => pos.get(e) ?? 0));
  const shownEnd = cut ? Math.min(lastKept, D) : D;

  const context = turns.filter((t) => t.context_tokens !== null);
  if (context.length >= 2) {
    const vs = context.map((t) => t.context_tokens!);
    const [min, max] = [Math.min(...vs), Math.max(...vs)];
    const H = 30;
    const yv = (v: number) => (max === min ? y + 16 + H / 2 : y + 16 + 3 + (1 - (v - min) / (max - min)) * (H - 6));
    deco.push(`<text class="lane-name" x="${X0}" y="${n(y + 11)}">Context given to the model, in tokens</text><text class="lane-value" x="${X1}" y="${n(y + 11)}" text-anchor="end">${esc(`${fmtK(vs[0])} to ${fmtK(vs[vs.length - 1])}`)}</text><rect class="lane-bg" x="${X0}" y="${n(y + 16)}" width="${X1 - X0}" height="${H}"/>`);
    let d = '';
    context.forEach((t, i) => { d += i === 0 ? `M${n(x(pos.get(t)!))} ${n(yv(t.context_tokens!))}` : `H${n(x(pos.get(t)!))}V${n(yv(t.context_tokens!))}`; });
    deco.push(`<path class="line line-quiet" d="${d}H${n(x(shownEnd))}"/>`);
    for (const t of context) deco.push(`<circle class="turn-dot" cx="${n(x(pos.get(t)!))}" cy="${n(yv(t.context_tokens!))}" r="2"><title>${esc(`Response ${t.turn}: ${t.context_tokens} tokens of context`)}</title></circle>`);
    y += 16 + H + 8;
  }

  let step = 0;
  const stepOf = new Map<ToolEvent, number>(tools.map((e) => [e, (step += 1)]));
  for (const cat of CATEGORY_ORDER) {
    const mine = tools.filter((e) => e.category === cat);
    if (mine.length === 0) continue;
    deco.push(`<text class="lane-name" x="${X0}" y="${n(y + 11)}">${CATEGORY_LABEL[cat]}</text><text class="lane-kind" x="${X1}" y="${n(y + 11)}" text-anchor="end">${mine.length} ${mine.length === 1 ? 'call' : 'calls'}${cut ? ' kept' : ''}</text><line class="rail" x1="${X0}" x2="${X1}" y1="${n(y + 23)}" y2="${n(y + 23)}"/>`);
    for (const e of mine) {
      const at = pos.get(e)!;
      const x0 = x(at);
      const w = byTime && e.duration_ms !== null ? Math.max(4, x(at + e.duration_ms / 1000) - x0) : 4;
      const bad = e.status === 'error' || e.status === 'denied';
      links.push(`<a href="#step-${stepOf.get(e)}" class="mark-link"><title>${esc(`Step ${stepOf.get(e)}. ${toolSummary(e)}`)}</title><rect class="hit" x="${n(x0 - 4)}" y="${n(y + 11)}" width="${n(w + 8)}" height="24"/><rect class="mark mark-${cat} is-${e.status}${e.preview !== null ? ' has-preview' : ''}" x="${n(x0)}" y="${n(y + 17)}" width="${n(w)}" height="12" rx="2"/>${bad ? `<path class="bad bad-${e.status}" d="M${n(x0 + w / 2 - 3)} ${n(y + 32)}l6 6M${n(x0 + w / 2 + 3)} ${n(y + 32)}l-6 6"/>` : ''}</a>`);
    }
    y += mine.some((e) => e.status === 'error' || e.status === 'denied') ? 44 : 36;
  }
  const bottom = y;
  const end = tl.events.find((e) => e.kind === 'end');
  const endMark = end === undefined ? '' : `<line class="end-line" x1="${n(x(pos.get(end)!))}" x2="${n(x(pos.get(end)!))}" y1="2" y2="${n(bottom)}"><title>${esc(`End: ${end.outcome}`)}</title></line>`;
  const height = bottom + 24;
  const label = `The agent's ${cut ? `first ${tools.length} kept` : tools.length} tool calls ${byTime ? `over ${fmtMs(tl.duration_ms)}` : 'in order'}${cut ? `; ${tl.cut.events} later events are not kept` : ''}. Each mark links to its step in the list below.`;
  const unknown = cut && shownEnd < D ? `<g class="unknown"><title>${esc(`${tl.cut.events} later events are not kept (limit MAX_TIMELINE_EVENTS)`)}</title><rect x="${n(x(shownEnd))}" y="2" width="${n(X1 - x(shownEnd))}" height="${n(Math.max(0, bottom - 2))}"/></g>` : '';
  const axisHtml = byTime ? axis(bottom, D, x, ' s') : `<line class="axis" x1="${X0}" x2="${X1}" y1="${n(bottom)}" y2="${n(bottom)}"/><text class="tick" x="${X0}" y="${n(bottom + 16)}">in order: the transcript carries no times</text>`;
  // A group, not an image: an image's children are presentational, and these marks are links.
  return `<svg class="trace strip" dir="ltr" viewBox="0 0 ${W} ${n(height)}" role="group" aria-label="${esc(label)}"><g aria-hidden="true">${endMark}${unknown}${deco.join('')}${axisHtml}</g>${links.join('')}</svg>`;
}

/**
 * YAML as HTML with three classes of span: `k` a key, `c` a comment, `v` a plain number, true, false or
 * null. A light reading, line by line, that never has to be right: every piece of the text goes through
 * `esc` whatever it is taken for, and the only tags are the spans written here.
 */
export function yamlHtml(text: string): string {
  return text.split('\n').map((line) => {
    if (/^\s*#/.test(line)) return `<span class="c">${esc(line)}</span>`;
    const m = /^(\s*(?:-\s+)*)([A-Za-z0-9_$.<>-][^:#'"]*?)(:)(\s.*|)$/.exec(line);
    const [head, rest] = m === null ? ['', line] : [`${esc(m[1])}<span class="k">${esc(m[2])}</span>${m[3]}`, m[4]];
    const c = /^((?:[^'"#]|'[^']*'|"[^"]*")*?)(\s#.*)$/.exec(rest);
    const [body, comment] = c === null ? [rest, ''] : [c[1], `<span class="c">${esc(c[2])}</span>`];
    const v = /^(\s*(?:-\s+)*)(-?\d+(?:\.\d+)?|true|false|null|~)(\s*)$/.exec(body);
    return `${head}${v === null ? esc(body) : `${esc(v[1])}<span class="v">${esc(v[2])}</span>${esc(v[3])}`}${comment}`;
  }).join('\n');
}

/** A linear map from the domain `[d0, d1]` to the range `[r0, r1]`; a flat domain maps to `r0`. */
export function scaleLinear(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0;
  return (v) => (span === 0 ? r0 : r0 + ((v - d0) / span) * (r1 - r0));
}

/** One configuration on the cost chart: its label, median cost per run, pass rate by task and its 95% interval. */
export interface CostPoint { config: string; median_cost_usd: number | null; task_pass_rate: number | null; pass_interval: [number, number] | null }

/** The cost chart's frame, in user units. */
export const COST_CHART = { width: W, height: 300, left: 48, right: W - 16, top: 16, bottom: 260 } as const;

const fmtUsd = (v: number): string => `$${Number(v.toPrecision(6))}`;

/**
 * Pass rate by task against median cost per run, one point per configuration with a thin whisker for the 95%
 * interval, each labelled with its number, 1..n in row order; points at nearly the same spot share one label.
 * `key` lists the plotted configurations in that order, for an ordered list under the chart. Configurations
 * with no cost or no pass rate are left off and get no number; `left_off` counts them. `svg` is null when
 * nothing can be drawn.
 */
export function costChart(rows: CostPoint[]): { svg: string | null; left_off: number; key: string[] } {
  const pts = rows.flatMap((r) => (r.median_cost_usd === null || r.task_pass_rate === null || r.pass_interval === null || !Number.isFinite(r.median_cost_usd)
    ? [] : [{ label: r.config, cost: Math.max(0, r.median_cost_usd), rate: r.task_pass_rate, lo: r.pass_interval[0], hi: r.pass_interval[1] }]));
  const left_off = rows.length - pts.length;
  if (pts.length === 0) return { svg: null, left_off, key: [] };
  const { width, height, left, right, top, bottom } = COST_CHART;
  const xTicks = ticks(Math.max(...pts.map((p) => p.cost)) || 1).filter((_, i, a) => a.length <= 6 || i % 2 === 0);
  const xMax = Math.max(xTicks[xTicks.length - 1], ...pts.map((p) => p.cost)) || 1;
  const x = scaleLinear(0, xMax, left, right);
  const y = scaleLinear(0, 1, bottom, top);
  const parts: string[] = [];
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    parts.push(`<line class="guide" x1="${left}" x2="${right}" y1="${n(y(t))}" y2="${n(y(t))}"/><text class="tick" x="${left - 6}" y="${n(y(t) + 4)}" text-anchor="end">${t * 100}%</text>`);
  }
  parts.push(`<line class="axis" x1="${left}" x2="${right}" y1="${bottom}" y2="${bottom}"/>`);
  xTicks.forEach((t, i) => parts.push(`<line class="axis" x1="${n(x(t))}" x2="${n(x(t))}" y1="${bottom}" y2="${bottom + 4}"/><text class="tick" x="${n(x(t))}" y="${bottom + 16}" text-anchor="${i === 0 ? 'start' : x(t) > right - 20 ? 'end' : 'middle'}">${esc(fmtUsd(t))}</text>`));
  parts.push(`<text class="tick" x="${right}" y="${height - 4}" text-anchor="end">median cost per run (USD)</text>`);
  // Each plotted point gets its number, 1..n in row order; points drawn at nearly the same spot share one label.
  const marks: string[] = [];
  const groups: Array<{ px: number; py: number; nums: number[] }> = [];
  pts.forEach((p, i) => {
    const px = x(p.cost); const py = y(p.rate);
    marks.push(`<g class="cost-point"><title>${esc(`${i + 1}. ${p.label}: ${Math.round(p.rate * 100)}% by task (${Math.round(p.lo * 100)} to ${Math.round(p.hi * 100)}), median ${fmtUsd(p.cost)} per run`)}</title><line class="line-quiet" x1="${n(px)}" x2="${n(px)}" y1="${n(y(p.lo))}" y2="${n(y(p.hi))}"/><line class="line-quiet" x1="${n(px - 4)}" x2="${n(px + 4)}" y1="${n(y(p.lo))}" y2="${n(y(p.lo))}"/><line class="line-quiet" x1="${n(px - 4)}" x2="${n(px + 4)}" y1="${n(y(p.hi))}" y2="${n(y(p.hi))}"/><circle class="line-end" cx="${n(px)}" cy="${n(py)}" r="5"/></g>`);
    const g = groups.find((o) => Math.abs(o.px - px) < 12 && Math.abs(o.py - py) < 12);
    if (g === undefined) groups.push({ px, py, nums: [i + 1] }); else g.nums.push(i + 1);
  });
  const labels = groups.map(({ px, py, nums }) => {
    const text = nums.join(', ');
    const w = textWidth(text);
    const toLeft = px + 9 + w > right;
    const lx = toLeft ? Math.min(Math.max(px - 9, w + 2), width - 2) : Math.max(Math.min(px + 9, width - 2 - w), 2);
    const ly = Math.min(Math.max(py + 4, top + 10), bottom - 4);
    return `<text class="lane-value" x="${n(lx)}" y="${n(ly)}" text-anchor="${toLeft ? 'end' : 'start'}">${esc(text)}</text>`;
  });
  const desc = `${pts.length} ${pts.length === 1 ? 'configuration' : 'configurations'}: pass rate by task from 0 to 100% against median cost per run from $0 to ${fmtUsd(xMax)}, each with its 95% interval. The leaderboard table above lists the same numbers.`;
  return {
    svg: `<svg class="trace cost-chart" dir="ltr" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="cost-chart-title cost-chart-desc"><title id="cost-chart-title">Pass rate against cost</title><desc id="cost-chart-desc">${esc(desc)}</desc>${parts.join('')}${marks.join('')}${labels.join('')}</svg>`,
    left_off,
    key: pts.map((p) => p.label),
  };
}
