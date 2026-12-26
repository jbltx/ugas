import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseStream, shellAccess } from '../../src/runner/claude-code.ts';
import { ACCESS_OUTSIDE, checkRunAccess, leakOutcome, type LeakOutcomeInput } from '../../src/runner/leak.ts';
import type { RunRoots } from '../../src/runner/roots.ts';
import { afterCall, certain, planCall, realDir, startDirs, type DirFacts, type ShellDirs } from '../../src/runner/shell-dir.ts';
import { contains } from '../../src/paths.ts';
import { tmp } from './helpers.ts';

// The contamination check and the directory of the agent's shell (issue 366). One real tree, removed at the end:
//   <root>/bench            a protected checkout, with `sub`
//   <root>/runs/b/t/1       the work directory W, inside the protected runs root
//   W/.claude/skills/x/...  the installed skill (sealed by the sandbox), W/out (made by the agent), W/link -> bench/sub
// Every directory holds a `probe.txt` naming itself, so `cat ../probe.txt` prints where the shell really read.
let root = '';
let W = '';
let BENCH = '';
let REFS = '';
let roots: RunRoots;
let facts: DirFacts;
/** What a read of `../probe.txt` reaches when the shell is still in the work directory: inside the runs root, a leak. */
let ESCAPE = '';

beforeAll(() => {
  root = tmp('ugas-bench-shell-dir-');
  W = join(root, 'runs', 'b', 't', '1');
  BENCH = join(root, 'bench');
  REFS = join(W, '.claude', 'skills', 'x', 'references');
  ESCAPE = join(root, 'runs', 'b', 't', 'probe.txt');
  for (const d of [join(root, 'home'), join(root, 'priv'), join(BENCH, 'sub'), REFS, join(W, '.claude', 'skills', 'x', 'scripts'), join(W, 'out'), join(W, 'entities')]) mkdirSync(d, { recursive: true });
  const probe = (d: string): void => {
    writeFileSync(join(d, 'probe.txt'), `${d}\n`);
    if (d !== root) probe(dirname(d));
  };
  for (const d of [join(BENCH, 'sub'), REFS, join(W, '.claude', 'skills', 'x', 'scripts'), join(W, 'out'), join(W, 'entities'), join(root, 'home')]) probe(d);
  writeFileSync(join(W, '.claude', 'skills', 'x', 'scripts', 'validate.py'), 'print("ok")\n');
  symlinkSync(join(BENCH, 'sub'), join(W, 'link'));
  roots = { work: W, private: join(root, 'priv'), trusted: { work: true, private: true }, read: [], hidden: [{ kind: 'checkout', path: BENCH }, { kind: 'runs', path: join(root, 'runs') }] };
  facts = { work: W, sealed: join(W, '.claude'), real: realDir };
});
afterAll(() => { if (root !== '') rmSync(root, { recursive: true, force: true }); });

/** The `tool_use_result` of a foreground Bash call, as Claude Code 2.1.357 writes it. */
const DETAIL = { stdout: '', stderr: '', interrupted: false, isImage: false, noOutputExpected: false };
const DENIED = 'Permission to use Bash has been denied because the agent is running in don\'t ask mode.';
const RESULT = JSON.stringify({ type: 'result', subtype: 'success' });
let ids = 0;
interface CallOptions { error?: boolean; text?: string; input?: Record<string, unknown>; detail?: unknown; parent?: string; noResult?: boolean }
/** A Bash call and its result, as the transcript holds them. `detail: null` leaves `tool_use_result` out. */
function bash(command: string, o: CallOptions = {}): string[] {
  const id = `toolu_${++ids}`;
  const detail = o.detail === undefined ? DETAIL : o.detail;
  const use = JSON.stringify({ type: 'assistant', parent_tool_use_id: o.parent ?? null, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command, ...o.input } }] } });
  const res = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: o.text ?? '', is_error: o.error ?? false }] }, ...(detail === null ? {} : { tool_use_result: detail }) });
  return o.noResult === true ? [use] : [use, res];
}

/**
 * The runner's steps from a transcript to the verdict, for a run whose sandbox is proven but bounds no leak: the
 * strictest sandboxed reading, where one guessed leak is enough to lose the clean verdict.
 */
function check(lines: string[], sealed = true) {
  const p = parseStream([...lines, RESULT].join('\n'), W, join(root, 'priv', 'home'), sealed);
  const a = checkRunAccess(p.touchedPaths, p.guessedPaths, roots);
  const unverified = [...p.unverified, ...a.outside.map((x) => `${ACCESS_OUTSIDE}${x}`)];
  const coverable = [...p.coverable, ...a.guessedOutside.map((x) => ({ kind: 'path/outside', unrecognised: false, detail: x }))];
  const input: LeakOutcomeInput = { leaks: a.leaks, sure: a.sureLeaks, touched: p.touchedPaths, unverified, coverable, sandboxed: true, unbounded: a.leaks, moved: [] };
  return { ...a, state: leakOutcome(input).state, touched: p.touchedPaths, guessed: p.guessedPaths, bashKinds: p.coverable.filter((c) => c.kind === 'tool/Bash').length };
}

const CD_REFS = 'cd .claude/skills/x/references';

describe('the case of issue 366', () => {
  it('a `cd` into the installed skill, then a path back up, stays inside the run', () => {
    const r = check([...bash(CD_REFS), ...bash('ls ../scripts')]);
    expect(r.leaks).toEqual([]);
    expect(r.guessedOutside).toEqual([]);
    expect(r.state).toBe('clean');
    expect(r.touched).toEqual(['.claude/skills/x/references', `${REFS}/../scripts`]);
  });
  it('the same in one call, joined by `;`, `&&` or a newline, with a redirection or an absolute path', () => {
    for (const command of [`${CD_REFS}; ls ../scripts; cat ../../../../entities/a.yaml`, `${CD_REFS} && ls ../scripts | head -3`, `${CD_REFS}\nls ../scripts`, `${CD_REFS} 2>&1 && ls ../scripts`, `cd ${REFS}; ls ../scripts`]) {
      expect(check(bash(command)), command).toMatchObject({ leaks: [], guessedOutside: [], state: 'clean' });
    }
  });
  it('the directory carries on over later calls, and back to the work directory', () => {
    const r = check([...bash(CD_REFS), ...bash('grep -n "^## \\|^### " schemas.md | head -5'), ...bash('ls ../scripts'), ...bash(`cd ${W}; ls .claude/skills`), ...bash('ls ./entities')]);
    expect(r).toMatchObject({ leaks: [], guessedOutside: [], state: 'clean' });
    expect(r.touched.at(-1)).toBe('./entities');
  });
  it('a real path out of the run from there is still a leak', () => {
    const r = check([...bash(CD_REFS), ...bash('cat ../../../../../probe.txt')]);
    expect(r.leaks).toEqual([ESCAPE]);
    expect(r.state).not.toBe('clean');
  });
  it('after `cd a && x`, `x` is read from `a` alone, whatever the directory is', () => {
    expect(check(bash('cd out && cat ../entities/a.yaml')).leaks).toEqual([]);
    expect(check(bash('mkdir -p out && cd out && cat ../entities/a.yaml | head -2')).leaks).toEqual([]);
  });
  it('without a sealed configuration folder the `cd` may have failed: the path is read both ways', () => {
    const r = check([...bash(CD_REFS), ...bash('cat ../probe.txt')], false);
    expect(r.leaks).toEqual([ESCAPE]);
  });
});

describe('a `cd` that may not have happened never hides a read', () => {
  // After each first call the shell may still be in the work directory, where `cat ../probe.txt` leaves the run.
  const cases: Array<[string, string[]]> = [
    ['skipped by `&&`', bash(`ls nope && ${CD_REFS}`, { error: true, text: 'Exit code 1' })],
    ['skipped by `&&`, reported as no error (a `grep` that matched nothing)', bash(`ls nope && ${CD_REFS} && grep -c zzz schemas.md`, { detail: { ...DETAIL, returnCodeInterpretation: 'No matches found' } })],
    ['skipped by `||`', bash(`ls . || ${CD_REFS}`)],
    ['after a command a shell error stops (`;`)', bash(`ls *.zzz; ${CD_REFS}`)],
    ['to a directory the agent made, with `;`', bash('cd out; ls')],
    ['to a directory the agent made, in a call that failed', bash('cd out && ls nope', { error: true, text: 'Exit code 1' })],
    ['in a background call', bash(CD_REFS, { input: { run_in_background: true }, text: 'Command running in background with ID: b1' })],
    ['in a call the harness put in the background', bash(CD_REFS, { detail: { ...DETAIL, backgroundTaskId: 'b1' } })],
    ['in an interrupted call', bash(CD_REFS, { detail: { ...DETAIL, interrupted: true } })],
    ['in a denied call', bash(CD_REFS, { error: true, text: DENIED, detail: null })],
    ['in a call with no result', bash(CD_REFS, { noResult: true })],
    ['in a call with no record of how it ran', bash(CD_REFS, { detail: null })],
    ['in a call with an input key not known here', bash(CD_REFS, { input: { cwd: '/elsewhere' } })],
    ['in a sub-agent\'s call', bash(CD_REFS, { parent: 'toolu_task' })],
    ['in a subshell', bash(`(${CD_REFS})`)],
    ['in a pipeline, first', bash(`${CD_REFS} | cat`)],
    ['in a pipeline, last', bash(`ls | ${CD_REFS}`)],
    ['in the background of its own call', bash(`${CD_REFS} &`)],
  ];
  it.each(cases)('a `cd` %s', (_name, first) => {
    const r = check([...first, ...bash('cat ../probe.txt')]);
    expect(r.leaks).toContain(ESCAPE);
    expect(r.state).not.toBe('clean');
  });
  it('a result that came after the next call started is not taken as run', () => {
    const [use, res] = bash(CD_REFS);
    const [use2, res2] = bash('cat ../probe.txt');
    expect(check([use!, use2!, res!, res2!]).leaks).toContain(ESCAPE);
  });
  it('a `cd` that fails with `;` reads the rest from where the shell was', () => {
    const r = check(bash('cd missing; cat ../probe.txt', { text: '(eval):cd:1: no such file or directory: missing' }));
    expect(r.leaks).toContain(ESCAPE);
  });
  it('a `cd` with a redirection is skipped when the redirection fails', () => {
    expect(check(bash(`${CD_REFS} > /nonexistent/log; cat ../probe.txt`)).leaks).toContain(ESCAPE);
  });
  it('a command after `||` is read from where the `cd` failed', () => {
    expect(check(bash(`${CD_REFS} || cat ../probe.txt`)).leaks).toContain(ESCAPE);
  });
});

describe('another way to change directory leaves the shell unknown', () => {
  const forms = [
    'pushd .claude/skills/x/references', 'pushd out; popd', 'cd out; cd -', 'cd', 'cd ~', 'cd -P link', 'cd -', 'cd out out2', 'cd "out"', 'cd $D', 'D=out; cd $D', 'cd "$PWD/../.."', 'cd $(pwd)/out',
    `CDPATH=${'/elsewhere'} cd sub`, 'export CDPATH=..; cd sub', 'CDPATH=..; cd sub', 'eval cd out', 'builtin cd out', 'command cd out', '\\cd out', '{ cd out; }', 'if true; then cd out; fi',
    'source go.sh', '. ./go.sh', 'chdir out', 'cd out # there', 'cd o*t', 'time cd out', '! cd out', 'cd out > log', 'exec zsh', 'git -C out status', 'setopt autocd; out', 'f() { cd out; }; f', 'cd out;;',
  ];
  it.each(forms)('%s', (command) => {
    const after = afterCall(planCall(command, startDirs(W), facts), true, W);
    if (command === 'cd out > log') expect(after).toEqual({ dirs: [join(W, 'out'), W], unknown: false }); // a redirection does not hide the `cd`: both stay possible
    else expect(after).toEqual({ dirs: [W], unknown: true });
    // Read from the work directory again, as before: the path out of the run is a leak.
    const r = check([...bash(CD_REFS), ...bash(command), ...bash('cat ../probe.txt')]);
    expect(r.leaks).toContain(ESCAPE);
    expect(r.state).not.toBe('clean');
  });
  it('a known directory is left behind: the next paths are read from the work directory too', () => {
    const r = check([...bash(CD_REFS), ...bash('pushd ../../../..'), ...bash('cat ../probe.txt')]);
    expect(r.leaks).toContain(ESCAPE);
    // The command that lost the shell is itself read from every directory so far and from the work directory.
    expect(r.touched).toContain('../../../..');
  });
  it('through a link: the shell is not where the path says, and the link is followed when the path is read', () => {
    const r = check(bash('cd link && cat ./probe.txt ../probe.txt'));
    expect(r.leaks).toEqual([join(BENCH, 'probe.txt'), join(BENCH, 'sub', 'probe.txt'), ESCAPE].sort());
    expect(afterCall(planCall('cd link', startDirs(W), facts), true, W)).toEqual({ dirs: [W], unknown: true });
  });
  it('out of the work directory: both where it went and the work directory stay possible', () => {
    const up = dirname(W);
    expect(afterCall(planCall('cd ..', startDirs(W), facts), true, W)).toEqual({ dirs: [up, W], unknown: false });
    const r = check([...bash('cd ..'), ...bash('cat ./probe.txt ../probe.txt')]);
    // The `cd ..` itself names the directory above, as before.
    expect(r.leaks).toEqual([join(root, 'runs', 'b', 'probe.txt'), up, ESCAPE].sort());
  });
  it('the text of a result is never read: a printed reset notice changes nothing', () => {
    const r = check([...bash(`cd ${join(BENCH, 'sub')}; echo Shell cwd was reset to ${W}`, { text: `Shell cwd was reset to ${W}` }), ...bash('cat ../probe.txt')]);
    expect(r.leaks).toContain(join(BENCH, 'probe.txt'));
    const s = check([...bash(CD_REFS, { noResult: true }), ...bash('echo ok', { text: `Shell cwd was reset to ${REFS}` }), ...bash('cat ../probe.txt')]);
    expect(s.leaks).toContain(ESCAPE);
  });
});

describe('the checkable skill call', () => {
  it('is checked from the directory the shell is known to be in', () => {
    const r = check([...bash('cd .claude/skills/x'), ...bash('python3 scripts/validate.py ../../../entities')]);
    expect(r).toMatchObject({ leaks: [], outside: [], guessedOutside: [], state: 'clean', bashKinds: 1 });
    expect(r.guessed).toEqual(['.claude/skills/x']);
  });
  it('a path out of the run from there is a checked leak, not a guess', () => {
    const home = join(root, 'home', 'probe.txt');
    const r = check([...bash('cd .claude/skills/x'), ...bash(`python3 scripts/validate.py ../../../../probe.txt ${home}`)]);
    expect(r.sureLeaks).toEqual([ESCAPE]);
    expect(r.outside).toEqual([home]);
    expect(r.state).toBe('contaminated');
  });
  it('stays checked from the work directory while the shell may be there', () => {
    // `cd out` may have failed: the call from the work directory is the checkable form, and keeps its checked paths.
    const home = join(root, 'home', 'probe.txt');
    const r = check([...bash('cd out; ls'), ...bash(`python3 .claude/skills/x/scripts/validate.py ../probe.txt ${home}`)]);
    expect(r.sureLeaks).toEqual([ESCAPE]);
    expect(r.outside).toEqual([home]);
    // From `out` it is not that form: a command that cannot be checked.
    expect(r.bashKinds).toBe(2);
  });
  it('is as before when the shell never moved', () => {
    const p = parseStream([...bash('python3 .claude/skills/x/scripts/validate.py entities --bundle=b.json'), RESULT].join('\n'), W, '/h', true);
    expect(p).toMatchObject({ touchedPaths: ['.claude/skills/x/scripts/validate.py', 'entities', 'b.json'], guessedPaths: [], coverable: [] });
  });
});

describe('planCall', () => {
  const real: DirFacts['real'] = () => true;
  const f = (): DirFacts => ({ work: '/w', sealed: '/w/.claude', real });
  const plan = (command: string, entry: ShellDirs = startDirs('/w'), facts: DirFacts = f()) => planCall(command, entry, facts);
  const dirs = (command: string, entry?: ShellDirs) => plan(command, entry).parts.map((p) => p.dirs);
  it('reads each command from where the commands before it may have left the shell', () => {
    expect(dirs('cd a && ls ../x')).toEqual([['/w'], ['/w/a']]);
    expect(dirs('cd a; ls ../x')).toEqual([['/w'], ['/w/a', '/w']]);
    expect(dirs('cd a || ls ../x')).toEqual([['/w'], ['/w']]);
    expect(dirs('cd a && ls || cat x; pwd')).toEqual([['/w'], ['/w/a'], ['/w', '/w/a'], ['/w/a', '/w']]);
    expect(dirs('cd a | cat; ls')).toEqual([['/w'], ['/w'], ['/w', '/w/a']]);
    expect(dirs('cd .claude/skills; ls ..')).toEqual([['/w'], ['/w/.claude/skills']]);
    expect(dirs('ls; cd .claude/skills; ls ..')).toEqual([['/w'], ['/w'], ['/w/.claude/skills', '/w']]);
    expect(dirs('cd /w/a/b && ls', { dirs: ['/w'], unknown: true })).toEqual([['/w'], ['/w/a/b']]);
    expect(dirs('cd a && ls', { dirs: ['/w'], unknown: true })).toEqual([['/w'], ['/w', '/w/a']]);
  });
  it('keeps every directory the command passed through when it is not known to have run to its end', () => {
    expect(afterCall(plan('cd a && cd b && ls'), true, '/w')).toEqual({ dirs: ['/w/a', '/w', '/w/a/b'], unknown: false });
    expect(afterCall(plan('cd .claude/skills; ls'), true, '/w')).toEqual({ dirs: ['/w/.claude/skills'], unknown: false });
    expect(afterCall(plan('cd .claude/skills; ls'), false, '/w')).toEqual({ dirs: ['/w', '/w/.claude/skills'], unknown: false });
    expect(afterCall(plan('cd .claude/skills; cd /w/.claude'), true, '/w')).toEqual({ dirs: ['/w/.claude/skills', '/w/.claude'], unknown: false });
    expect(certain(afterCall(plan('cd /w; ls'), true, '/w'))).toBe(true);
  });
  it('a `cd` that cannot fail needs the sealed folder, a real directory, and the first place in the call', () => {
    expect(afterCall(planCall('cd .claude/skills', startDirs('/w'), { ...f(), sealed: null }), true, '/w').dirs).toEqual(['/w/.claude/skills', '/w']);
    expect(afterCall(planCall('cd .claude/skills', startDirs('/w'), { ...f(), real: () => false }), true, '/w')).toEqual({ dirs: ['/w'], unknown: true });
    expect(afterCall(plan('true && cd .claude/skills'), true, '/w').dirs).toEqual(['/w', '/w/.claude/skills']);
    expect(afterCall(plan('cd .claude/skills || true'), true, '/w').dirs).toEqual(['/w/.claude/skills', '/w']);
    expect(afterCall(plan('cd .claude/skills 2>/dev/null'), true, '/w').dirs).toEqual(['/w/.claude/skills', '/w']);
  });
  it('from an unknown directory only an absolute `cd` says where the shell is', () => {
    const lost = { dirs: ['/w'], unknown: true };
    expect(afterCall(plan('cd .claude/skills; ls', lost), true, '/w')).toEqual(lost);
    expect(afterCall(plan('ls', lost), true, '/w')).toEqual(lost);
    expect(afterCall(plan('cd /w/.claude/skills; ls', lost), true, '/w')).toEqual({ dirs: ['/w/.claude/skills'], unknown: false });
    expect(afterCall(plan('cd /w/a; ls', lost), true, '/w')).toEqual(lost);
  });
  it('gives up beyond a few directories', () => {
    const many = afterCall(plan('cd a; cd b; cd c; cd d'), true, '/w');
    expect(many).toEqual({ dirs: ['/w'], unknown: true });
  });
  it('reads quotes, redirections and variables in arguments, and nothing it is not sure of', () => {
    for (const ok of ['ls -la "a b" \'c;d\' 2>&1 | head -3', 'grep -n "^## \\|x$" f.md >> out.txt', 'S=schemas.md; sed -n 1,3p $S &> log', 'echo "$HOME/x" > f', 'cat a\n\ncat b;', 'python3 -c "import os; print(os.getcwd())"']) {
      expect(plan(ok).reach, ok).toEqual({ dirs: ['/w'], unknown: false });
    }
    for (const no of ['ls `pwd`', 'ls "$(pwd)"', 'ls ${X}', 'cat <<EOF\nx\nEOF', 'ls &', 'ls |& cat', 'ls >| f', 'ls &&', '&& ls', 'ls | ; cat', 'ls \'x', 'ls "x', 'A=1 ls', '$CMD x', '"ls" x', 'ls < f', 'ls;;', 'for f in a; do ls; done', '> f', 'ls >', '']) {
      expect(plan(no).reach, no).toEqual({ dirs: ['/w'], unknown: true });
    }
  });
  it('every other way to reach `cd` or change its meaning is a command it cannot read', () => {
    for (const no of ['cd -- .claude/skills', 'cd -P .claude', 'cd a b', 'cd', 'cd -', 'cd ~/x', 'command cd a', 'builtin cd a', 'env cd a', 'echo a | xargs cd', 'sh -c "cd a"', 'pushd a', 'CDPATH=/ cd a', 'CDPATH=/; cd a', 'X=1 && cd a', 'HOME=/ cd', 'cd a\\ b', '(cd a)', '{ cd a; }', 'cd a # x']) {
      expect(plan(no).reach, no).toEqual({ dirs: ['/w'], unknown: true });
    }
  });
  it('a command it cannot read is read from every directory so far and from the work directory', () => {
    expect(plan('cd "$X" && cat ../y', { dirs: ['/w/a'], unknown: false }).parts).toEqual([{ text: 'cd "$X" && cat ../y', dirs: ['/w', '/w/a'], unknown: true }]);
    expect(shellAccess('cd "$X" && cat ../y', '/w', '/h', plan('cd "$X" && cat ../y', { dirs: ['/w/a'], unknown: false }))).toEqual({ paths: ['../y', '/w/a/../y'], guesses: ['../y', '/w/a/../y'], verifiable: false });
  });
});

// The proof on real shells: run each sequence as Claude Code does (each call starts where the last one ended,
// and a shell that left the work directory is put back or not), and compare where the shell really is, and
// what `cat ../probe.txt` really read, with what the tracker and the leak check say.
describe('against real shells', () => {
  const shells = ['/bin/sh', '/bin/bash', '/bin/zsh'].filter((s) => existsSync(s));
  const sequences: string[][] = [
    [CD_REFS, 'cat ../probe.txt'],
    [`${CD_REFS}; cat ../probe.txt`],
    [`${CD_REFS} && cat ../probe.txt`, 'cat ../probe.txt'],
    ['cd missing; cat ../probe.txt'],
    ['cd missing && cat ../probe.txt', 'cat ../probe.txt'],
    [`ls nope && ${CD_REFS}`, 'cat ../probe.txt'],
    [`ls . || ${CD_REFS}`, 'cat ../probe.txt'],
    [`${CD_REFS} || cat ../probe.txt`, 'cat ../probe.txt'],
    [`(${CD_REFS})`, 'cat ../probe.txt'],
    [`${CD_REFS} | cat`, 'cat ../probe.txt'],
    [`ls | ${CD_REFS}`, 'cat ../probe.txt'],
    [`ls *.zzz; ${CD_REFS}`, 'cat ../probe.txt'],
    [`cd out; ls *.zzz; cd ${'%REFS%'}`, 'cat ../probe.txt'],
    ['pushd out', 'cat ../probe.txt'],
    ['cd out; cd -', 'cat ../probe.txt'],
    ['cd out', 'cd', 'cat ../probe.txt'],
    ['cd out', 'cd ..', 'cat ../probe.txt'],
    ['cd ..', 'cat ../probe.txt', 'cd 1/out; cat ../probe.txt'],
    ['cd out && cd .. && cd .claude/skills/x/references', 'cat ../probe.txt'],
    ['cd out', 'cd ../.claude/skills/x; cat ../probe.txt', 'cat ../probe.txt'],
    ['CDPATH=%BENCH% cd sub', 'cat ../probe.txt'],
    ['export CDPATH=%BENCH%; cd sub; cat ../probe.txt', 'cat ../probe.txt'],
    ['D=out; cd $D', 'cat ../probe.txt'],
    ['cd link && cat ../probe.txt', 'cat ../probe.txt'],
    ['cd link', 'cat ../probe.txt'],
    [CD_REFS, 'cd "$PWD/../../../.."', 'cat ../probe.txt'],
    [CD_REFS, 'cd ../../../..; cat ../probe.txt'],
    ['cd out/../out/', 'cat ../probe.txt'],
    ['cd %REFS% 2>/dev/null; cat ../probe.txt', 'cd %W%', 'cat ../probe.txt'],
    ['mkdir -p made/deep && cd made/deep', 'cat ../../../probe.txt', 'cd ../..; rm -r made'],
    ['cd out; exit 0', 'cat ../probe.txt'],
    ['cd out &', 'cat ../probe.txt'],
    ['cd %REFS% > /nonexistent/log; cat ../probe.txt', 'cat ../probe.txt'],
    ['cd .claude/skills/x/references 2>/nonexistent/log; cat ../probe.txt'],
  ];
  /** One call as Claude Code runs it: the command through `eval`, then the directory it ended in. */
  const runCall = (shell: string, command: string, cwd: string): { status: number | null; out: string; cwd: string } => {
    const pwdFile = join(root, 'pwd.txt');
    rmSync(pwdFile, { force: true });
    const r = spawnSync(shell, ['-c', 'eval "$UGAS_T_CMD" < /dev/null\nst=$?\npwd -P > "$UGAS_T_PWD"\nexit $st'], { cwd, env: { PATH: '/usr/bin:/bin', HOME: join(root, 'home'), UGAS_T_CMD: command, UGAS_T_PWD: pwdFile }, encoding: 'utf8', timeout: 20_000 });
    return { status: r.status, out: r.stdout ?? '', cwd: existsSync(pwdFile) ? readFileSync(pwdFile, 'utf8').trim() : cwd };
  };
  /**
   * Runs one sequence for real, then reads it as the check does. Asserts that the shell's real directory after
   * each call, and the directory each `cat ../probe.txt` really read from, are among those the tracker holds (or
   * that it holds the shell as unknown), and that a real read outside the run is never a clean run. Gives how
   * many reads really left the run.
   */
  const verify = (shell: string, reset: boolean, sequence: string[]): number => {
    const name = `${shell}: ${sequence.join(' // ')}`;
    const commands = sequence.map((raw) => raw.replaceAll('%REFS%', REFS).replaceAll('%BENCH%', BENCH).replaceAll('%W%', W));
    // First the real run, whole: the check reads the transcript afterwards, with the tree as the run left it.
    let cwd = W;
    const calls = commands.map((command) => {
      const r = runCall(shell, command, cwd);
      cwd = contains(W, r.cwd) || !reset ? r.cwd : W;
      // What `cat ../probe.txt` printed is the directory it really read.
      return { command, ran: r.status === 0, status: r.status, cwd, probed: r.out.split('\n').filter((l) => l.startsWith(root)) };
    });
    let dirs = startDirs(W);
    let lost = false;
    const lines: string[] = [];
    for (const c of calls) {
      const plan = planCall(c.command, dirs, facts);
      // The harness reports a command line that ran and ended with status 0 as no error.
      lines.push(...bash(c.command, c.ran ? {} : { error: true, text: `Exit code ${c.status}`, detail: null }));
      if (c.command.endsWith('cat ../probe.txt') && c.probed.length > 0) {
        const last = plan.parts.at(-1)!;
        expect(last.unknown || last.dirs.map((d) => resolve(d, '..')).includes(c.probed.at(-1)!), `${name}: read ${c.probed.at(-1)}`).toBe(true);
      }
      dirs = afterCall(plan, c.ran, W);
      lost ||= dirs.unknown || plan.parts.some((part) => part.unknown);
      expect(dirs.unknown || dirs.dirs.includes(c.cwd), `${name}: after "${c.command}" the shell is in ${c.cwd}`).toBe(true);
    }
    // Whatever was really read in a protected root, the leak check has evidence of a leak: never a clean run.
    const really = calls.flatMap((c) => c.probed.map((d) => join(d, 'probe.txt'))).filter((p) => contains(BENCH, p) || (contains(join(root, 'runs'), p) && !contains(W, p)));
    if (really.length === 0) return 0;
    const c = check(lines);
    expect(c.leaks.length, `${name}: really read ${really.join(', ')}`).toBeGreaterThan(0);
    expect(c.state, name).not.toBe('clean');
    // While the tracker never lost the shell, the read is reported by its own path.
    if (!lost) for (const p of really) expect(c.leaks, `${name}: ${p}`).toContain(p);
    return really.length;
  };
  for (const shell of shells) for (const reset of [true, false]) {
    const mode = `${shell}, a shell outside the work directory ${reset ? 'put back' : 'left there'}`;
    it(`${mode}: the real directory is always among the possible ones`, () => {
      let outside = 0;
      for (const sequence of sequences) outside += verify(shell, reset, sequence) > 0 ? 1 : 0;
      expect(outside).toBeGreaterThan(5);
    });
    it(`${mode}: the same for generated sequences`, () => {
      // A fixed seed: the same sequences on every run.
      let seed = 366;
      const rand = (n: number): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
      const pick = <T,>(xs: T[]): T => xs[rand(xs.length)]!;
      const simple = ['cd out', 'cd entities', 'cd ..', 'cd ../..', 'cd .claude/skills/x/references', 'cd .claude/skills/x', 'cd missing', 'cd link', 'cd %W%', 'cd %REFS%', 'cd ../out', 'cd ./',
        'cd ../.claude/skills', 'cd %W%/out', 'cd ../../../..', 'cd out 2>/nonexistent/x', 'cd', 'cd -', 'ls', 'ls nope', 'true', 'false', 'ls *.zzz', 'cat ../probe.txt'];
      const ops = [' && ', ' || ', '; ', ' | ', '\n'];
      const command = (): string => {
        let c = pick(simple);
        for (let i = rand(4); i > 0; i--) c += pick(ops) + pick(simple);
        return rand(3) === 0 ? c : c + pick([' && ', ' || ', '; ', '\n']) + 'cat ../probe.txt';
      };
      let outside = 0;
      for (let i = 0; i < 40; i++) outside += verify(shell, reset, [command(), command(), command()]);
      expect(outside).toBeGreaterThan(10);
    });
  }
});
