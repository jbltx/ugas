/*
 * Where the agent's shell may be. Claude Code starts each Bash call in the directory the call before it ended
 * in, so a relative path in a command is relative to where earlier `cd`s left the shell, not to the work
 * directory. This never tries to know that directory: it keeps every directory the shell MAY be in, and a flag
 * for "or somewhere it cannot name". A relative path is then read from each of them (see `shellAccess`), and the
 * leak check counts a leak in any reading. A directory that is wrongly kept only adds a flag; one wrongly
 * dropped could hide a read outside the run, so a directory is dropped only on the grounds below.
 *
 * What is read with certainty: a command made only of the words and operators `parse` accepts, whose every
 * command name is in `STAYS` (a program, which cannot move the shell that started it) or is a plain `cd` with one
 * literal path. Anything else (another way to change directory, `eval`, a subshell, a variable, a name not on
 * the list) leaves the shell somewhere unknown: every directory so far stays possible, the work directory is
 * possible again, and the command's paths are read from all of them. From the next call on, paths are read from
 * the work directory alone, as they were before this tracker, until a `cd` says for sure where the shell is.
 *
 * A `cd` may run or not, succeed or not. Inside one call the shell's rules say which: after `cd a && x`, `x`
 * runs only in `a`; after `cd a; x` or `cd a || x` it may run in both. After the call both stay possible, and so
 * does every directory the command passed through (a shell error can stop it at any point). Two grounds drop
 * a directory:
 * - `ran`: the harness's own record of the call says the shell ran the command line (`afterCall`). Only then is
 *   "the call never ran" (denied, in the background, no result) set aside. No output text is ever read.
 * - a `cd` that cannot fail: it is the first command of the call (nothing before it can skip it), it has no
 *   redirection (one that fails skips the command), and it goes to the work directory or, when the sandbox seals
 *   it, to a directory inside the installed configuration folder that is a real directory with no link on the
 *   way. The agent can neither remove nor replace such a directory.
 *
 * Calibrated on 895 transcripts of Claude Code 2.1.352 and 2.1.357: the shell keeps its directory between calls
 * while it is inside the work directory (a second `cd` to the same relative path fails there) and is put back in
 * the work directory when it leaves it. Its Bash tool documents that each call starts a fresh shell: no variable,
 * function or option of an earlier call remains, only the directory. A shell start-up file the agent wrote, and a directory it moved or swapped for a link while the
 * shell was in it, are out of reach of a transcript check, as the leak check already says. The file tools
 * (Read, Glob, Grep) are not read from here: their relative paths stay relative to the work directory.
 */
import { lstatSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { contains } from '../paths.ts';
import { physical } from './leak.ts';
import { realish } from './workdir.ts';

/** The directories the shell may be in, and whether it may also be somewhere not listed. Unknown always lists the work directory. */
export interface ShellDirs { dirs: string[]; unknown: boolean }

/** What the tracker knows of the run, all from the runner. */
export interface DirFacts {
  /** The work directory as captured: where the shell starts. */
  work: string;
  /** The installed configuration folder when the proven sandbox keeps it read only; null otherwise. */
  sealed: string | null;
  /** Whether `dir` is a real directory now and `walked`, the same path as the shell walks it, crosses no link. */
  real: (dir: string, walked: string) => boolean;
}

/** The most directories kept; beyond it the shell is somewhere unknown. */
export const MAX_DIRS = 8;

/** `DirFacts.real` on the file system: a directory, its own real path, with no link on the way to it. */
export function realDir(dir: string, walked: string): boolean {
  try { return lstatSync(dir).isDirectory() && realish(dir) === dir && physical(walked) === dir; } catch { return false; }
}

export const startDirs = (work: string): ShellDirs => ({ dirs: [work], unknown: false });

/** The shell is known to be in exactly one directory. */
export const certain = (s: ShellDirs): boolean => !s.unknown && s.dirs.length === 1;

function merge(work: string, ...sets: ShellDirs[]): ShellDirs {
  const dirs = [...new Set(sets.flatMap((s) => s.dirs))];
  let unknown = sets.some((s) => s.unknown);
  if (dirs.length > MAX_DIRS) { dirs.length = MAX_DIRS; unknown = true; }
  if (unknown && !dirs.includes(work)) dirs.unshift(work);
  return { dirs, unknown };
}

/**
 * Programs and harmless builtins: none changes the directory of the shell that runs it, and none takes a
 * directory to work from in place of the shell's. Not here on purpose: `mv` (it can move the directory the shell
 * is in), `git`, `make`, `tar`, `env`, `xargs`, `sh` and the like (they run elsewhere or run other commands).
 */
const STAYS = new Set([
  'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'find', 'sort', 'uniq', 'cut', 'tr', 'sed', 'awk', 'diff', 'cmp', 'file', 'stat', 'du', 'tree', 'nl', 'od', 'xxd',
  'basename', 'dirname', 'realpath', 'readlink', 'echo', 'printf', 'pwd', 'true', 'false', 'test', 'date', 'sleep', 'mkdir', 'rmdir', 'touch', 'cp', 'rm', 'tee',
  'python3', 'python', 'jq', 'shasum', 'sha256sum', 'md5sum', 'curl', 'column', 'which',
]);

interface Word { text: string; plain: boolean }
/** `redirected`: the command has a redirection, and a redirection that fails skips the command. */
interface Simple { text: string; kind: 'cd' | 'stays' | 'assign'; target: string | null; redirected: boolean }
type Pipeline = Simple[];
/** One `&&`/`||` chain: both operators bind alike, left to right. */
interface Chain { first: Pipeline; rest: Array<{ op: '&&' | '||'; pipe: Pipeline }> }

/** Characters a word may hold outside quotes. No backslash, backtick, parenthesis, brace, `!`, `#` or `<`. */
const WORD_CHAR = /[A-Za-z0-9_.\/+,:=@%^~*?\[\]-]/;
/** A literal `cd` operand: no flag or `+n`/`-n` stack entry, no `~`, variable, glob or quote. */
const CD_TARGET = /^[A-Za-z0-9_.\/][A-Za-z0-9_.\/+-]*$/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** A redirection word; an empty group 1 means the next word is its target. */
const REDIRECT = /^(?:\d*>>?|&>>?)(.*)$/;

/** What one simple command is, or null when it is not one this reads with certainty. */
function classify(text: string, words: Word[]): Simple | null {
  const args: Word[] = [];
  for (let i = 0; i < words.length; i++) {
    const m = REDIRECT.exec(words[i]!.text);
    if (m === null) { args.push(words[i]!); continue; }
    if (m[1] === '' && ++i >= words.length) return null;
  }
  const first = args[0];
  if (first === undefined) return null;
  const redirected = args.length !== words.length;
  if (ASSIGNMENT.test(first.text)) return args.length === 1 ? { text, kind: 'assign', target: null, redirected } : null;
  if (!first.plain) return null;
  if (first.text === 'cd') {
    const t = args[1];
    return args.length === 2 && t!.plain && CD_TARGET.test(t!.text) ? { text, kind: 'cd', target: t!.text, redirected } : null;
  }
  return STAYS.has(first.text) ? { text, kind: 'stays', target: null, redirected } : null;
}

/**
 * The command as chains of pipelines of simple commands, or null when any part of it is outside what this reads
 * with certainty. Accepted: words of `WORD_CHAR`; single quotes; double quotes holding no backtick and no `$(`,
 * `${` or `$[`; a `$` not followed by `(`, `{`, `[` or a quote; the operators `&&`, `||`, `|`, `;` and newline;
 * redirections to a file or a descriptor. A `cd` after an assignment is refused (`CDPATH=..; cd x`).
 */
function parse(command: string): Chain[] | null {
  const chains: Chain[] = [];
  let chain: Chain | null = null;
  let pipe: Pipeline = [];
  let op: '&&' | '||' = '&&'; // the operator the pipeline being read follows
  let waiting = false; // an operator was read and its command has not come yet
  let words: Word[] = [];
  let cur: string | null = null;
  let plain = true;
  let start = 0;
  let assigned = false;
  const endWord = (): void => { if (cur !== null) words.push({ text: cur, plain }); cur = null; plain = true; };
  /** Ends the simple command at `at`: added, empty, or not one this reads with certainty. */
  const endSimple = (at: number): 'ok' | 'empty' | 'bad' => {
    endWord();
    if (words.length === 0) return 'empty';
    const s = classify(command.slice(start, at), words);
    words = [];
    if (s === null || (s.kind === 'cd' && assigned)) return 'bad';
    if (s.kind === 'assign') assigned = true;
    pipe.push(s);
    waiting = false;
    return 'ok';
  };
  const endPipe = (): void => {
    if (chain === null) chain = { first: pipe, rest: [] };
    else chain.rest.push({ op, pipe });
    pipe = [];
  };
  /** Ends a statement at `at`. An empty one is fine between two others, not where an operator waits for its command. */
  const endStatement = (at: number): boolean => {
    const r = endSimple(at);
    if (r === 'bad' || (r === 'empty' && waiting)) return false;
    if (r === 'ok') endPipe();
    if (chain !== null) chains.push(chain);
    chain = null;
    return true;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    const next = command[i + 1];
    if (c === "'") {
      const j = command.indexOf("'", i + 1);
      if (j < 0) return null;
      cur = (cur ?? '') + command.slice(i, j + 1); plain = false; i = j;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < command.length && command[j] !== '"'; j++) {
        if (command[j] === '\\') j++;
        else if (command[j] === '`' || (command[j] === '$' && '({['.includes(command[j + 1] ?? ' '))) return null;
      }
      if (j >= command.length) return null;
      cur = (cur ?? '') + command.slice(i, j + 1); plain = false; i = j;
    } else if (c === ' ' || c === '\t') endWord();
    else if (c === ';' || c === '\n') {
      if ((c === ';' && next === ';') || !endStatement(i)) return null;
      start = i + 1;
    } else if (c === '&' && next === '&') {
      if (endSimple(i) !== 'ok') return null;
      endPipe(); op = '&&'; waiting = true; i++; start = i + 1;
    } else if (c === '&') {
      // Part of a redirection (`2>&1`, `&>file`); alone it puts the command in the background.
      if (cur !== null && cur.endsWith('>')) cur += c;
      else if (next === '>') { endWord(); cur = c; plain = false; }
      else return null;
    } else if (c === '|') {
      if ((cur !== null && cur.endsWith('>')) || next === '&') return null; // `>|`, `|&`
      if (endSimple(i) !== 'ok') return null;
      if (next === '|') { endPipe(); op = '||'; i++; }
      waiting = true; start = i + 1;
    } else if (c === '>') {
      if (cur !== null && !/^(?:\d+|&|\d*>)$/.test(cur)) endWord();
      cur = (cur ?? '') + c; plain = false;
    } else if (c === '$') {
      if ('({[\'"'.includes(next ?? ' ')) return null;
      cur = (cur ?? '') + c; plain = false;
    } else if (WORD_CHAR.test(c)) cur = (cur ?? '') + c;
    else return null;
  }
  if (!endStatement(command.length)) return null;
  return chains.length === 0 ? null : chains;
}

/** One Bash call as the tracker reads it. */
export interface CallPlan {
  /** The command in stretches, each with the directories it may run in (`unknown`: or one not listed): a relative path in it is read from each. */
  parts: Array<{ text: string; dirs: string[]; unknown: boolean }>;
  /** Where the shell may be when the call starts. */
  entry: ShellDirs;
  /** Where it may be once the command line ran: where each of its commands may have left it. */
  reach: ShellDirs;
}

/**
 * Reads one command from where the shell may be. `readable` false is a command to take as unknown whatever its
 * text (a call the tracker has no right to follow). A command that is not read with certainty is one stretch
 * read from every directory so far and from the work directory, and leaves the shell unknown.
 */
export function planCall(command: string, entry: ShellDirs, facts: DirFacts, readable = true): CallPlan {
  const { work } = facts;
  const chains = readable ? parse(command) : null;
  if (chains === null) {
    const all = merge(work, startDirs(work), entry, { dirs: [], unknown: true });
    return { parts: [{ text: command, dirs: all.dirs, unknown: true }], entry, reach: all };
  }
  /** `cd target` from `at`: where it leaves the shell when it succeeds, and when it does not. */
  const change = (at: ShellDirs, target: string, cannotBeSkipped: boolean): { succ: ShellDirs; fail: ShellDirs } => {
    const abs = isAbsolute(target);
    const succ: ShellDirs = { dirs: [], unknown: !abs && at.unknown };
    // From a directory that is not listed, a relative `cd` may fail whatever the listed ones say.
    const fail: ShellDirs = { dirs: [], unknown: !abs && at.unknown };
    // An absolute operand does not depend on where the shell is, nor on `CDPATH`.
    for (const d of abs ? [work] : at.dirs) {
      const dir = abs ? resolve(target) : resolve(d, target);
      const real = facts.real(dir, abs ? target : `${d}/${target}`);
      succ.dirs.push(dir);
      // Through a link, or to a directory that is gone: where the shell lands cannot be named.
      if (!real) succ.unknown = true;
      const cannotFail = cannotBeSkipped && real && (dir === work || (facts.sealed !== null && contains(facts.sealed, dir)));
      if (!cannotFail) { fail.dirs.push(...(abs ? at.dirs : [d])); fail.unknown ||= at.unknown; }
    }
    return { succ: merge(work, succ), fail: merge(work, fail) };
  };
  const parts: CallPlan['parts'] = [];
  let reach: ShellDirs = { dirs: [], unknown: false };
  // With `||` a command can run only where a `cd` failed: no `cd` is then taken as unable to fail.
  let firstCommand = !chains.some((c) => c.rest.some((r) => r.op === '||'));
  const run = (pipe: Pipeline, at: ShellDirs): { succ: ShellDirs; fail: ShellDirs } => {
    for (const s of pipe) parts.push({ text: s.text, dirs: at.dirs, unknown: at.unknown });
    const cds = pipe.filter((s) => s.kind === 'cd');
    let out = { succ: at, fail: at };
    if (cds.length > 0 && pipe.length === 1) out = change(at, cds[0]!.target!, firstCommand && !cds[0]!.redirected);
    else if (cds.length > 0) {
      // In a pipeline a `cd` runs in a subshell (bash) or in the shell itself (the last one, zsh): both stay possible.
      const any = merge(work, at, ...cds.map((s) => change(at, s.target!, false).succ));
      out = { succ: any, fail: any };
    }
    firstCommand = false;
    reach = merge(work, reach, out.succ, out.fail);
    return out;
  };
  let at = entry;
  for (const chain of chains) {
    let { succ, fail } = run(chain.first, at);
    for (const { op, pipe } of chain.rest) {
      if (op === '&&') { const r = run(pipe, succ); succ = r.succ; fail = merge(work, fail, r.fail); }
      else { const r = run(pipe, fail); succ = merge(work, succ, r.succ); fail = r.fail; }
    }
    at = merge(work, succ, fail);
  }
  return { parts, entry, reach };
}

/**
 * Where the shell may be after the call. `ran`: the harness's record says the shell ran the command line (see
 * `bashRan` in claude-code.ts); otherwise the call may have done nothing, and where it started stays possible.
 * A shell left outside the work directory may have been put back in it. Once the shell may be somewhere unknown,
 * the directories listed so far say nothing sure: only the work directory is kept, the reading of every path
 * before this tracker existed.
 */
export function afterCall(plan: CallPlan, ran: boolean, work: string): ShellDirs {
  const s = ran ? plan.reach : merge(work, plan.entry, plan.reach);
  if (s.unknown) return lostDirs(work);
  return s.dirs.some((d) => !contains(work, d)) ? merge(work, s, startDirs(work)) : s;
}

/** The shell somewhere unknown: read from the work directory, and never taken as known. */
export function lostDirs(work: string): ShellDirs {
  return { dirs: [work], unknown: true };
}
