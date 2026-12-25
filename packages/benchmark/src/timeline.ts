// A run's timeline: what the agent did, in order, derived from the driver's transcript and small enough
// to publish. The transcript itself is never published: it holds machine paths, tool output and the
// model's free text. The timeline keeps none of those. It belongs to the non-deterministic `run` side:
// nothing here reads or changes a grade, a contamination verdict or the publishing gate.
//
// What is kept, and why it is safe to show:
// - tool calls in order, each with the tool's name, its path relative to the work directory (a path
//   outside it is only said to be outside), a short detail (a command, a pattern, a URL, a skill name),
//   whether it worked, and how long it took;
// - for each Write or Edit that worked, the file as it stood after that step, cut at a fixed size;
// - per model response, the size of the context it was given (the transcript's own count);
// - the times the transcript lines carry, as offsets from the first one.
// What is never kept: tool output, the model's text and thinking, the init message (settings, plugin
// paths), environment names or values, and any absolute path.
//
// Every string goes through `scrub`: the work directory becomes `<workdir>`, any other absolute path
// becomes `<path>`, a string that looks like a credential is dropped whole. `deriveTimeline` then refuses
// to return a timeline whose JSON still holds one of the caller's machine paths.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { posix } from 'node:path';
import { Ajv, type ValidateFunction } from 'ajv';
import { jsonTooDeep } from './grader/yaml.ts';
import { stableStringify } from './result.ts';

export const TIMELINE_FORMAT = 'ugas-benchmark/timeline@1';
/** The timeline's file name in a run directory, beside `record.json`. */
export const TIMELINE_FILE = 'timeline.json';

/** Largest transcript read to derive a timeline; a larger one gives no timeline. */
export const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
/** Most events kept (the closing `end` event comes on top); later ones are counted in `cut.events`. */
export const MAX_TIMELINE_EVENTS = 1000;
/** Most file previews kept; later ones are counted in `cut.previews`. */
export const MAX_TIMELINE_PREVIEWS = 64;
/** Most UTF-8 bytes of one preview's text; a longer file is cut and marked. */
export const MAX_PREVIEW_BYTES = 8 * 1024;
/** Most UTF-8 bytes of all preview text in one timeline; previews past it are counted in `cut.previews`. */
export const MAX_PREVIEW_TOTAL_BYTES = 256 * 1024;
/** Longest detail (a command, a pattern, a URL), in code points. */
export const MAX_DETAIL_CHARS = 240;
/** Longest path kept, in code points. */
export const MAX_PATH_CHARS = 240;
/** Longest tool name kept, in characters. */
export const MAX_TOOL_CHARS = 64;
/** Largest `timeline.json`, in bytes: what the limits above can add up to, with room. A reader refuses a larger file. */
export const MAX_TIMELINE_BYTES = 2 * 1024 * 1024;
/** Largest file whose text is followed to replay an Edit on it, and how many such files are followed. */
const MAX_TRACKED_FILE_BYTES = 1024 * 1024;
const MAX_TRACKED_FILES = 500;
/**
 * Longest string checked for credentials, in UTF-16 code units (the tracked file bound). Every string is
 * checked whole before it is cut; one longer than this is not checked and is dropped whole, never shown in part.
 */
export const MAX_SCAN_CHARS = MAX_TRACKED_FILE_BYTES;
/** Longest offset kept, in milliseconds (seven days); a time further from the first one is dropped. */
const MAX_OFFSET_MS = 7 * 24 * 3600 * 1000;

export type ToolCategory = 'read' | 'write' | 'run' | 'learn' | 'other';
export type ToolStatus = 'ok' | 'error' | 'denied' | 'no_result';

/** One model response: `context_tokens` is input plus cache read plus cache write as the transcript reports them, null when it does not. */
export interface TurnEvent { kind: 'turn'; turn: number; t_ms: number | null; context_tokens: number | null; text_chars: number; thinking: boolean }
/**
 * One tool call. `path` is relative to the work directory, with `/`; null when the tool names no path or
 * the path is outside (`outside` true). `preview` is an index into `previews`, null when there is none;
 * `preview_cut` is true when a preview was made and left out for a limit.
 */
export interface ToolEvent {
  kind: 'tool'; turn: number; t_ms: number | null; tool: string; category: ToolCategory;
  path: string | null; outside: boolean; detail: string | null; status: ToolStatus; duration_ms: number | null;
  preview: number | null; preview_cut: boolean;
}
/** The transcript's result message: its subtype (`success`, `error_max_budget_usd`, ...) and turn count. */
export interface EndEvent { kind: 'end'; t_ms: number | null; outcome: string; turns: number | null }
export type TimelineEvent = TurnEvent | ToolEvent | EndEvent;

/** A file as it stood after one Write or Edit. `bytes`, `lines` and `sha256` describe the whole file, before any cut or scrub. */
export interface TimelinePreview { path: string; bytes: number; lines: number; sha256: string; text: string; cut: boolean; scrubbed: boolean }

export interface Timeline {
  format: typeof TIMELINE_FORMAT;
  /** `transcript`: offsets are the transcript lines' own times. `sequence`: no line carried a time, so only the order is known. */
  clock: 'transcript' | 'sequence';
  duration_ms: number | null;
  /** Totals over the whole transcript, events left out for a limit included. */
  counts: { lines: number; unreadable_lines: number; turns: number; tool_calls: number; errors: number; denials: number; writes: number };
  /** What a limit left out: events, previews, and strings dropped whole because they looked like a credential or were too long to check. */
  cut: { events: number; previews: number; redacted: number };
  events: TimelineEvent[];
  previews: TimelinePreview[];
}

const ajv = new Ajv({ allErrors: false, strict: true });
export const validateTimeline: ValidateFunction<Timeline> = ajv.compile<Timeline>(
  JSON.parse(readFileSync(new URL('../schemas/timeline.schema.json', import.meta.url), 'utf8')),
);

/** Why a parsed value is not a timeline a reader can use, or null when it is: the schema, then the links between events and previews. */
export function timelineProblem(value: unknown): string | null {
  if (!validateTimeline(value)) {
    const e = (validateTimeline.errors ?? [])[0];
    return `does not fit the timeline schema${e === undefined ? '' : ` (${e.instancePath || '/'} ${e.message ?? ''})`.slice(0, 200)}`;
  }
  const used = new Set<number>();
  for (const ev of value.events) {
    if (ev.kind !== 'tool' || ev.preview === null) continue;
    if (ev.preview >= value.previews.length || used.has(ev.preview)) return 'an event names a preview that is not there or is already used';
    used.add(ev.preview);
  }
  return null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown): number | null => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : null);
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** `s` cut to `max` code points, with the number left out. */
function cutChars(s: string, max: number): string {
  if (s.length <= max) return s;
  const cps = Array.from(s);
  return cps.length <= max ? s : `${cps.slice(0, max).join('')} [cut: ${cps.length - max} more characters]`;
}

/** Control characters and the characters that reorder or hide text on screen; tab and line feed are kept by `keep`. */
const UNSAFE_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\ue000]/g;

/** Shapes that are almost always a credential. A string holding one is dropped whole, never cut around it. */
const CREDENTIAL = /sk-ant-[\w-]{8,}|\bsk-[A-Za-z0-9]{20,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY|\bxox[abprs]-[A-Za-z0-9-]{10,}|\beyJ[\w-]{16,}\.[\w-]{16,}\.[\w-]{8,}|\bBearer\s+[\w.~+/-]{20,}/i;

/**
 * Key names whose value is a credential, case-insensitive, as a whole identifier: a bare `secret`, `token`,
 * `password`, or a compound such as `api_key`, `x-api-key`, `ANTHROPIC_API_KEY`, `refresh-token`. A bare
 * `key`, `keys`, `tokens` or `cost` is not one, so gameplay data keeps its words. The optional prefix is
 * bounded (40 characters) and the name starts after a non-word character, so a match is tried at most 40
 * ways from each word start: linear in the input.
 */
const SECRET_KEY = String.raw`(?:[\w-]{0,40}[_-])?(?:api[_-]?key|access[_-]?key(?:[_-]?id)?|secret[_-]?(?:access[_-]?)?key|private[_-]?key|client[_-]?secret|(?:auth|access|refresh|bearer|session|id)?[_-]?token|secret|password|passwd|credentials?|authorization)(?![\w-])`;
/** Auth scheme words before a value (`Authorization: Bearer ...`): kept, the value after them replaced. */
const SCHEMES = ['bearer', 'basic', 'token'];
/** Characters that end a bare value. */
const BARE_STOP = new Set([...' \t\n\r\f\v"\'`,;&<>{}[]()']);
/**
 * Command-line flag head (--api-key value, --token=value), and the head of a key and its separator in JSON,
 * YAML, env, shell, HTTP headers and URL queries (key, optional closing quote, `=` or `:`). Only the head is
 * matched by a pattern; the value after it is read by `valueAt`, a forward-only scanner, so no backtracking
 * or lookahead ever rescans it.
 */
const FLAG_HEAD = new RegExp(String.raw`(?<![\w-])--${SECRET_KEY}(?:=|[ \t]+)`, 'gi');
const PAIR_HEAD = new RegExp(String.raw`(?<![\w-])${SECRET_KEY}["']?[ \t]*[:=][ \t]*`, 'gi');
/** URL userinfo: scheme://user:password@host. Any password up to 512 characters counts. */
const USERINFO = new RegExp(String.raw`(?<head>\b[A-Za-z][A-Za-z0-9+.-]{0,30}://[^\s/:@"'\x60]{1,256}:)(?<value>(?!\[)[^\s/@"'\x60]{1,512})(?=@)`, 'g');
const REDACTED = '[redacted]';

const isBlank = (c: string | undefined) => c === ' ' || c === '\t';

/** `i` moved past blanks, then past one auth scheme word and the blanks after it (only when blanks follow it). */
function skipScheme(s: string, i: number): number {
  let j = i;
  while (isBlank(s[j])) j += 1;
  for (const w of SCHEMES) {
    if (s.length >= j + w.length + 1 && s.slice(j, j + w.length).toLowerCase() === w && isBlank(s[j + w.length])) {
      let k = j + w.length;
      while (isBlank(s[k])) k += 1;
      return k;
    }
  }
  return j;
}

/**
 * The value that starts at `i` (just after a head): `[from, to)` is replaced, or null when it stays. Single
 * pass, forward only, so linear in what it reads.
 * - Bare: 12 or more characters up to white space, a quote or a delimiter.
 * - Double quotes: `\` takes the next character (JSON, YAML, shell, Python, JavaScript); up to the closing
 *   quote, or the end of the text when none closes it.
 * - Single quotes mean different things by language (a literal `\` and `''` in YAML and shell, `\'` in Python
 *   and JavaScript). Only a value without a backslash whose closing quote is not doubled ends there; any
 *   other goes to the end of the text. When unsure, more is redacted, never less.
 * A variable reference (`$`) or a redaction mark (`[`), alone or after a scheme, is not a value. A quoted
 * value needs 8 characters, so `token: none`, `password: ""` and short game values stay.
 */
function valueAt(s: string, i: number): { from: number; to: number } | null {
  let j = i;
  while (isBlank(s[j])) j += 1;
  const q = s[j];
  if (q === '"' || q === "'") {
    const from = skipScheme(s, j + 1);
    if (s[from] === '$' || s[from] === '[') return null;
    let to = s.length;
    let sure = true;
    for (let k = from; k < s.length; k += 1) {
      const c = s[k];
      if (c === '\\') {
        if (q === '"') { k += 1; continue; }
        sure = false;
        break;
      }
      if (c === q) {
        if (q === "'" && s[k + 1] === "'") sure = false;
        else to = k;
        break;
      }
    }
    if (q === "'" && !sure) to = s.length;
    return to - from >= 8 ? { from, to } : null;
  }
  const from = skipScheme(s, j);
  if (s[from] === '$' || s[from] === '[') return null;
  let to = from;
  while (to < s.length && !BARE_STOP.has(s[to]) && !/\s/.test(s[to])) to += 1;
  return to - from >= 12 ? { from, to } : null;
}

/** `s` with the value after each match of `head` replaced. */
function redactAfter(s: string, head: RegExp, count: { n: number }): string {
  let out = '';
  let kept = 0;
  head.lastIndex = 0;
  for (let m = head.exec(s); m !== null; m = head.exec(s)) {
    const v = valueAt(s, head.lastIndex);
    if (v === null) continue;
    count.n += 1;
    out += s.slice(kept, v.from) + REDACTED;
    kept = v.to;
    if (kept >= s.length) break;
    head.lastIndex = Math.max(head.lastIndex, kept);
  }
  return out + s.slice(kept);
}

/**
 * `s` with the value of each secret-named key replaced by `[redacted]`, and how many were replaced. A bare
 * value is its first word only, so what follows it stays: look for the secrets you know in `s` before this.
 */
export function redactKeyed(s: string): { text: string; redacted: number } {
  const count = { n: 0 };
  let text = s.replace(USERINFO, (...args: unknown[]) => {
    const g = args[args.length - 1] as { head: string };
    count.n += 1;
    return `${g.head}${REDACTED}`;
  });
  text = redactAfter(text, FLAG_HEAD, count);
  text = redactAfter(text, PAIR_HEAD, count);
  return { text, redacted: count.n };
}

/** What `scrub` needs to know of the machine: the work directory's spellings, other paths to hide, and exact values to drop. */
export interface ScrubRoots { workdir: string[]; forbidden: string[]; secrets: string[] }

/** `/var/x` and `/private/var/x` are one directory on macOS, as are `/tmp/x` and `/private/tmp/x`: both spellings of each given path. */
export function spellings(paths: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const raw of paths) {
    const p = raw.length > 1 ? raw.replace(/\/+$/, '') : raw;
    if (p.length < 2 || !p.startsWith('/')) continue;
    out.add(p);
    if (/^\/private\/(var|tmp)(\/|$)/.test(p)) out.add(p.slice('/private'.length));
    if (/^\/(var|tmp)(\/|$)/.test(p)) out.add(`/private${p}`);
  }
  return [...out].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The rest of a path once its start is found: up to white space, a quote or a shell delimiter. */
const REST = '[^\\s"\'`<>|;,()]*';
const WORKDIR_MARK = '\ue000';
/**
 * Paths not known to the caller, found by shape: a URL other than http(s), a Windows drive path, a path
 * under `/Users/` or `/var/folders/` wherever it stands, and an absolute or `~` path at the start of a
 * word. http(s) URLs and the null and standard devices are kept whole (the first alternative), so a
 * `$schema` line stays as written. A relative path (`ugas/pack/entities/a.yaml`) or a glob (a star, then a slash)
 * is never touched: its slashes follow a word character or a `*`.
 * Best effort by nature: the paths the caller knows are handled exactly, before this, and checked again
 * at the end of `deriveTimeline`.
 */
const UNKNOWN_PATH = new RegExp([
  `(https?://${REST}|/dev/(?:null|stdin|stdout|stderr)(?![\\w/.-]))`,
  `(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]{0,30}://${REST}`,
  `\\b[A-Za-z]:\\\\${REST}`,
  `(?:/private)?/(?:Users|var/folders)/${REST}`,
  `(?<![\\w.~*${WORKDIR_MARK}/])~?/[^\\s"'\`<>|;,():/]${REST}`,
].join('|'), 'g');

/**
 * `s` with nothing of the machine in it. In order: a string holding one of the secret values gives null,
 * and this is looked for in the string as given, before anything is taken out of it; characters that could
 * hide or reorder text are removed; the value of each secret-named key becomes `[redacted]` (counted in
 * `redacted`); a string that still holds a credential shape gives null; each spelling of the work directory
 * becomes `<workdir>`; each forbidden path, with the rest of its word, becomes `<path>`; then, unless
 * `byShape` is false (a path already made relative to the work directory), any other absolute path found
 * by shape becomes `<path>`.
 */
export function scrub(s: string, roots: ScrubRoots, byShape = true): { text: string | null; changed: boolean; redacted: number } {
  if (holdsKnown(s, roots)) return { text: null, changed: true, redacted: 0 };
  const before = s.replace(UNSAFE_CHARS, '');
  const keyed = redactKeyed(before);
  let text = keyed.text;
  if (holdsSecret(text, roots)) return { text: null, changed: true, redacted: keyed.redacted };
  for (const w of roots.workdir) text = text.replace(new RegExp(`${escapeRe(w)}(?![^\\s/"'\`<>|;:,()])`, 'g'), WORKDIR_MARK);
  for (const f of roots.forbidden) text = text.replace(new RegExp(`${escapeRe(f)}${REST}`, 'g'), '<path>');
  if (byShape) text = text.replace(UNKNOWN_PATH, (m, kept: string | undefined) => (kept === undefined ? '<path>' : m));
  text = text.replaceAll(WORKDIR_MARK, '<workdir>');
  return { text, changed: text !== before, redacted: keyed.redacted };
}

/**
 * True when `s` holds one of the secret values, as given or with hiding characters removed. Ask this of the
 * whole string before any part of it is replaced or cut: a secret with white space in it can lose its first
 * word to the redaction of a secret-named key, and what is left of it is then found by nothing.
 */
function holdsKnown(s: string, roots: ScrubRoots): boolean {
  const known = roots.secrets.filter((v) => v.length >= 8);
  if (known.length === 0) return false;
  const text = s.replace(UNSAFE_CHARS, '');
  return known.some((v) => s.includes(v) || text.includes(v));
}

/** True when `s`, with hiding characters removed, holds a credential shape, the value of a secret-named key, or one of the secret values. Check a value whole, before any cut. */
function holdsSecret(s: string, roots: ScrubRoots): boolean {
  const text = s.replace(UNSAFE_CHARS, '');
  return CREDENTIAL.test(text) || redactKeyed(text).redacted > 0 || holdsKnown(s, roots);
}

/** Where a tool's path points: `rel` inside the work directory (with `/`, `.` for the directory itself), or outside. */
function place(raw: unknown, workdir: string[]): { rel: string | null; outside: boolean } {
  if (typeof raw !== 'string' || raw === '') return { rel: null, outside: false };
  if (raw.includes('\\') || raw.includes('\0') || /^[A-Za-z]:/.test(raw) || raw.startsWith('~') || workdir.length === 0) return { rel: null, outside: true };
  const abs = posix.normalize(raw.startsWith('/') ? raw : `${workdir[0]}/${raw}`);
  for (const w of workdir) {
    if (abs === w || abs === `${w}/`) return { rel: '.', outside: false };
    if (abs.startsWith(`${w}/`)) return { rel: abs.slice(w.length + 1).replace(/\/+$/, '') || '.', outside: false };
  }
  return { rel: null, outside: true };
}

const CATEGORY: Record<string, ToolCategory> = {
  Read: 'read', Glob: 'read', Grep: 'read', LS: 'read', NotebookRead: 'read',
  Write: 'write', Edit: 'write', MultiEdit: 'write', NotebookEdit: 'write',
  Bash: 'run', BashOutput: 'run', KillShell: 'run',
  Skill: 'learn', WebFetch: 'learn', WebSearch: 'learn', ToolSearch: 'learn',
};
/** The input field that holds each tool's path, and the one shown as its detail. */
const PATH_FIELD: Record<string, string> = { Read: 'file_path', Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path', NotebookRead: 'notebook_path', Glob: 'path', Grep: 'path', LS: 'path' };
const DETAIL_FIELD: Record<string, string> = { Bash: 'command', Glob: 'pattern', Grep: 'pattern', Skill: 'skill', WebFetch: 'url', WebSearch: 'query', ToolSearch: 'query' };

/** A line's own time in milliseconds, or null: the `timestamp` or `written_at` field, when it is an ISO 8601 UTC time. */
function lineTime(msg: Record<string, unknown>): number | null {
  const v = typeof msg.timestamp === 'string' ? msg.timestamp : typeof msg.written_at === 'string' ? msg.written_at : null;
  if (v === null || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(v)) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/** `text` cut to at most `max` UTF-8 bytes on a character boundary. */
function cutBytes(text: string, max: number): { text: string; cut: boolean } {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= max) return { text, cut: false };
  let end = max;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return { text: bytes.subarray(0, end).toString('utf8'), cut: true };
}

export interface DeriveOptions {
  /** The run's work directory, absolute. Null: taken from the transcript's init message (`cwd`), for a run whose work directory is no longer known. */
  workdir: string | null;
  /** Machine paths that must not appear in the timeline (the run directory, the home directory, the checkout, ...). */
  forbidden?: string[];
  /** Exact values that must not appear (credentials the runner holds). Never written anywhere. */
  secrets?: string[];
}

export type Derived = { timeline: Timeline; problem: null } | { timeline: null; problem: string };

/**
 * The timeline of one transcript (Claude Code stream-json, one JSON object a line). Pure: the same text
 * and options give the same timeline. Never throws on any input; a transcript nothing can be read from
 * gives a timeline with no events. Returns a problem, and no timeline, when no work directory is known
 * or when the result would still hold a forbidden path.
 */
export function deriveTimeline(text: string, options: DeriveOptions): Derived {
  const lines = text.split('\n');
  let workdirRaw = options.workdir;
  const parsed: Array<Record<string, unknown> | null> = [];
  let unreadable = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    let msg: unknown = null;
    if (!jsonTooDeep(line)) { try { msg = JSON.parse(line); } catch { msg = null; } }
    if (!isObject(msg)) { unreadable += 1; parsed.push(null); continue; }
    parsed.push(msg);
    if (workdirRaw === null && msg.type === 'system' && msg.subtype === 'init' && typeof msg.cwd === 'string') workdirRaw = msg.cwd;
  }
  if (workdirRaw === null || !workdirRaw.startsWith('/') || workdirRaw.length < 2) return { timeline: null, problem: 'the work directory is not known, so paths cannot be made relative' };
  const workdir = spellings([posix.normalize(workdirRaw)]);
  if (workdir.length === 0) return { timeline: null, problem: 'the work directory is not known, so paths cannot be made relative' };
  const forbidden = spellings(options.forbidden ?? []).filter((f) => !workdir.includes(f));
  const roots: ScrubRoots = { workdir, forbidden, secrets: options.secrets ?? [] };

  const events: TimelineEvent[] = [];
  const previews: TimelinePreview[] = [];
  const counts: Timeline['counts'] = { lines: parsed.length, unreadable_lines: unreadable, turns: 0, tool_calls: 0, errors: 0, denials: 0, writes: 0 };
  const cut: Timeline['cut'] = { events: 0, previews: 0, redacted: 0 };
  let previewBytes = 0;
  let t0: number | null = null;
  let last: number | null = null;
  const offset = (msg: Record<string, unknown>): number | null => {
    const t = lineTime(msg);
    if (t === null) return null;
    if (t0 === null) t0 = t;
    const d = t - t0;
    if (d < 0 || d > MAX_OFFSET_MS) return null;
    if (last === null || d > last) last = d;
    return d;
  };
  /**
   * A short string for the page: one line, scrubbed, cut to `max` code points. The whole value is checked
   * before the cut, so a cut never leaves part of a credential; a value longer than MAX_SCAN_CHARS is not
   * checked and is dropped whole. Both drops are counted in `cut.redacted`.
   */
  const clean = (v: unknown, max: number, byShape = true): string | null => {
    if (typeof v !== 'string') return null;
    if (v.length > MAX_SCAN_CHARS) { cut.redacted += 1; return '[not shown: too long to check]'; }
    // A known secret is looked for in the value as given. Then keyed values are redacted on the whole value
    // and the rest is checked; only then is it made one line and cut.
    if (holdsKnown(v, roots)) { cut.redacted += 1; return '[not shown: it looks like a credential]'; }
    const keyed = redactKeyed(v.replace(UNSAFE_CHARS, ''));
    cut.redacted += keyed.redacted;
    const s = holdsSecret(keyed.text, roots) ? { text: null, redacted: 0 } : scrub(keyed.text.replace(/\s+/g, ' ').trim(), roots, byShape);
    cut.redacted += s.redacted;
    if (s.text === null) { cut.redacted += 1; return '[not shown: it looks like a credential]'; }
    return cutChars(s.text, max);
  };
  const push = (e: TimelineEvent): TimelineEvent | null => {
    if (events.length >= MAX_TIMELINE_EVENTS) { cut.events += 1; return null; }
    events.push(e);
    return e;
  };

  /** The text of each file the transcript wrote, by relative path, to replay an Edit on. */
  const tracked = new Map<string, string>();
  const track = (rel: string, content: string) => {
    if (Buffer.byteLength(content) > MAX_TRACKED_FILE_BYTES || (!tracked.has(rel) && tracked.size >= MAX_TRACKED_FILES)) { tracked.delete(rel); return; }
    tracked.set(rel, content);
  };
  /** Tool calls waiting for their result, by tool_use id. */
  const open = new Map<string, { event: ToolEvent | null; t: number | null; rel: string | null; after: string | null; tool: string; category: ToolCategory; input: Record<string, unknown> }>();
  const turnOf = new Map<string, TurnEvent | null>();
  let turn = 0;
  let ended = false;

  const settle = (id: string, status: ToolStatus, t: number | null, original: unknown) => {
    const call = open.get(id);
    if (call === undefined) return;
    open.delete(id);
    if (status === 'error') counts.errors += 1;
    if (status === 'denied') counts.denials += 1;
    let after = call.after;
    // The tool's own report of the file as it was is preferred to the text followed here, which a command could have changed since.
    if (status === 'ok' && call.tool === 'Edit' && typeof original === 'string') after = applyEdit(original, call.input) ?? after;
    if (status === 'ok' && call.rel !== null && after !== null) {
      counts.writes += 1;
      track(call.rel, after);
    } else if (call.category === 'run') tracked.clear(); // a command may have changed any file
    else if (call.category === 'write' && call.rel !== null && status === 'ok') tracked.delete(call.rel); // changed in a way not replayed here
    const ev = call.event;
    if (ev === null) return;
    ev.status = status;
    if (t !== null && call.t !== null && t >= call.t) ev.duration_ms = t - call.t;
    if (status !== 'ok' || call.rel === null || after === null) return;
    if (previews.length >= MAX_TIMELINE_PREVIEWS || previewBytes >= MAX_PREVIEW_TOTAL_BYTES) { ev.preview_cut = true; cut.previews += 1; return; }
    // The whole file is scrubbed before it is cut, so a cut never leaves part of a credential. A file too
    // large to check is not previewed at all.
    if (after.length > MAX_SCAN_CHARS) { ev.preview_cut = true; cut.previews += 1; return; }
    const path = clean(call.rel, MAX_PATH_CHARS, false);
    const s = scrub(after, roots);
    cut.redacted += s.redacted;
    if (path === null || s.text === null) { if (s.text === null) cut.redacted += 1; ev.preview_cut = true; cut.previews += 1; return; }
    const body = cutBytes(s.text, Math.min(MAX_PREVIEW_BYTES, MAX_PREVIEW_TOTAL_BYTES - previewBytes));
    previewBytes += Buffer.byteLength(body.text);
    ev.preview = previews.length;
    previews.push({ path, bytes: Buffer.byteLength(after), lines: after === '' ? 0 : after.split('\n').length - (after.endsWith('\n') ? 1 : 0), sha256: sha256(after), text: body.text, cut: body.cut, scrubbed: s.changed });
  };

  for (const msg of parsed) {
    if (msg === null) continue;
    const t = offset(msg);
    if (msg.type === 'assistant' && isObject(msg.message) && Array.isArray(msg.message.content)) {
      const id = typeof msg.message.id === 'string' ? msg.message.id : null;
      let te = id === null ? undefined : turnOf.get(id);
      if (te === undefined) {
        turn += 1;
        counts.turns += 1;
        const u = isObject(msg.message.usage) ? msg.message.usage : {};
        const parts = [count(u.input_tokens), count(u.cache_read_input_tokens), count(u.cache_creation_input_tokens)];
        const context = parts[0] === null ? null : parts[0] + (parts[1] ?? 0) + (parts[2] ?? 0);
        te = push({ kind: 'turn', turn, t_ms: t, context_tokens: context !== null && Number.isSafeInteger(context) ? context : null, text_chars: 0, thinking: false }) as TurnEvent | null;
        if (id !== null) turnOf.set(id, te);
      }
      const myTurn = te?.turn ?? turn;
      for (const block of msg.message.content as unknown[]) {
        if (!isObject(block)) continue;
        if (block.type === 'text' && typeof block.text === 'string' && te !== null) te.text_chars = Math.min(Number.MAX_SAFE_INTEGER, te.text_chars + block.text.length);
        if ((block.type === 'thinking' || block.type === 'redacted_thinking') && te !== null) te.thinking = true;
        if (block.type !== 'tool_use') continue;
        counts.tool_calls += 1;
        // The name is checked whole before it is cut; one holding a credential, or too long to check, is `unknown`.
        const rawName = typeof block.name === 'string' && block.name.length <= MAX_SCAN_CHARS && /^[A-Za-z0-9_.:-]+$/.test(block.name) ? block.name : null;
        const nameSecret = rawName !== null && holdsSecret(rawName, roots);
        if (nameSecret) cut.redacted += 1;
        const name = rawName === null || nameSecret ? 'unknown' : rawName.slice(0, MAX_TOOL_CHARS);
        const input = isObject(block.input) ? block.input : {};
        // The raw path is checked whole before it is normalised and made relative: those steps drop parts
        // of it, which could leave a fragment of a credential the check on the relative path cannot see.
        const rawPath = input[PATH_FIELD[name] ?? ''];
        const pathSecret = typeof rawPath === 'string' && (rawPath.length > MAX_SCAN_CHARS || holdsSecret(rawPath, roots));
        if (pathSecret) cut.redacted += 1;
        const where = pathSecret ? { rel: null, outside: false } : place(rawPath, workdir);
        let after: string | null = null;
        if (where.rel !== null && name === 'Write' && typeof input.content === 'string') after = input.content;
        if (where.rel !== null && name === 'Edit' && tracked.has(where.rel)) after = applyEdit(tracked.get(where.rel)!, input);
        const ev = push({
          kind: 'tool', turn: myTurn, t_ms: t, tool: name, category: CATEGORY[name] ?? 'other',
          path: where.rel === null ? null : clean(where.rel, MAX_PATH_CHARS, false), outside: where.outside,
          detail: clean(input[DETAIL_FIELD[name] ?? ''], MAX_DETAIL_CHARS), status: 'no_result', duration_ms: null, preview: null, preview_cut: false,
        }) as ToolEvent | null;
        if (typeof block.id === 'string' && !open.has(block.id)) open.set(block.id, { event: ev, t, rel: where.rel, after, tool: name, category: CATEGORY[name] ?? 'other', input });
      }
    } else if (msg.type === 'user' && isObject(msg.message) && Array.isArray(msg.message.content)) {
      const rejected = new Set<string>();
      if (Array.isArray(msg.tool_result_meta)) {
        for (const m of msg.tool_result_meta as unknown[]) {
          if (isObject(m) && typeof m.id === 'string' && isObject(m.permission_decision) && m.permission_decision.decision === 'reject') rejected.add(m.id);
        }
      }
      const original = isObject(msg.tool_use_result) ? msg.tool_use_result.originalFile : undefined;
      for (const block of msg.message.content as unknown[]) {
        if (!isObject(block) || block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue;
        settle(block.tool_use_id, rejected.has(block.tool_use_id) ? 'denied' : block.is_error === true ? 'error' : 'ok', t, original);
      }
    } else if (msg.type === 'system' && msg.subtype === 'permission_denied' && typeof msg.tool_use_id === 'string') {
      settle(msg.tool_use_id, 'denied', t, undefined);
    } else if (msg.type === 'result' && !ended) {
      ended = true;
      const shaped = typeof msg.subtype === 'string' && /^[a-z0-9_]{1,64}$/.test(msg.subtype);
      const secretOutcome = shaped && holdsSecret(msg.subtype as string, roots);
      if (secretOutcome) cut.redacted += 1;
      const outcome = shaped && !secretOutcome ? msg.subtype as string : 'unknown';
      events.push({ kind: 'end', t_ms: t, outcome, turns: count(msg.num_turns) });
    }
  }

  const timeline: Timeline = { format: TIMELINE_FORMAT, clock: t0 === null ? 'sequence' : 'transcript', duration_ms: last, counts, cut, events, previews };
  // By construction the limits keep the file well under MAX_TIMELINE_BYTES; if a change ever breaks that, previews go first, then events.
  while (Buffer.byteLength(stableStringify(timeline)) > MAX_TIMELINE_BYTES) {
    if (timeline.previews.length > 0) {
      const gone = timeline.previews.length - 1;
      timeline.previews.pop();
      for (const e of timeline.events) if (e.kind === 'tool' && e.preview === gone) { e.preview = null; e.preview_cut = true; }
      cut.previews += 1;
    } else if (timeline.events.length > 0) { timeline.events.pop(); cut.events += 1; } else break;
  }
  const json = stableStringify(timeline);
  for (const p of [...workdir, ...forbidden]) {
    if (json.includes(p) || json.includes(JSON.stringify(p).slice(1, -1))) return { timeline: null, problem: 'the timeline held a machine-dependent path and was not written' };
  }
  const problem = timelineProblem(JSON.parse(json));
  return problem === null ? { timeline, problem: null } : { timeline: null, problem: `internal error: the derived timeline ${problem}` };
}

/** `original` after one Edit call's replacement, or null when the call cannot be replayed (its text is not there). */
function applyEdit(original: string, input: Record<string, unknown>): string | null {
  const from = input.old_string;
  const to = input.new_string;
  if (typeof from !== 'string' || typeof to !== 'string' || from === '' || !original.includes(from)) return null;
  return input.replace_all === true ? original.split(from).join(to) : original.replace(from, () => to);
}

/** Environment names whose values are credentials by their name. */
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL/i;

/** The values of the credential-named variables in `env`, for `DeriveOptions.secrets`. Compared in memory only; never logged or written. */
export function secretValues(env: NodeJS.ProcessEnv = process.env): string[] {
  return Object.entries(env).flatMap(([k, v]) => (SECRET_NAME.test(k) && typeof v === 'string' && v.length >= 8 ? [v] : []));
}

/** A file's bytes, read without following a symlink at its last component; throws when it is not a regular file or holds more than `max` bytes. */
export function readRegular(path: string, max: number): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error('not a regular file');
    if (st.size > max) throw new Error(`${st.size} bytes, more than ${max}`);
    const buf = Buffer.alloc(st.size);
    let n = 0;
    while (n < buf.length) { const k = readSync(fd, buf, n, buf.length - n, n); if (k === 0) break; n += k; }
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

/** The timeline of the transcript file at `transcriptPath`, as `deriveTimeline` gives it; a file that cannot be read is a problem, never a throw. */
export function deriveTimelineFile(transcriptPath: string, options: DeriveOptions): Derived {
  let text: string;
  try { text = readRegular(transcriptPath, MAX_TRANSCRIPT_BYTES).toString('utf8'); } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    return { timeline: null, problem: `the transcript cannot be read (${typeof code === 'string' ? code : e instanceof Error ? e.message : 'error'})` };
  }
  return deriveTimeline(text, options);
}
