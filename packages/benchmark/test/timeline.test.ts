import { cpSync, existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadUgasJsPlayer } from '../src/players/ugas-js.ts';
import { stableStringify, validateResult } from '../src/result.ts';
import { FakeDriver } from '../src/runner/fake.ts';
import { runOne } from '../src/runner/run.ts';
import { plainTranscriptName, writeRunTimeline } from '../src/runner/timeline.ts';
import type { AgentDriver } from '../src/runner/types.ts';
import { deriveTimeline, MAX_DETAIL_CHARS, MAX_PREVIEW_BYTES, MAX_PREVIEW_TOTAL_BYTES, MAX_TIMELINE_BYTES, MAX_TIMELINE_EVENTS, MAX_TIMELINE_PREVIEWS, redactKeyed, scrub, secretValues, spellings, TIMELINE_FILE, TIMELINE_FORMAT, timelineProblem, validateTimeline, type Timeline, type ToolEvent } from '../src/timeline.ts';
import { listTasks } from '../src/task.ts';
import { tmp } from './runner/helpers.ts';

// Fixed, made-up paths: nothing here depends on the machine, the user or the temp directory.
const WORK = '/srv/runs/batch/fireball-1/work';
const HOME = '/srv/people/someone';
/** A string with the prefix of a model API key, made of parts and a filler: no real key has this body. */
const FAKE_KEY = `${['sk', 'ant'].join('-')}-${'not-a-key-'.repeat(2)}`;
const at = (ms: number) => new Date(Date.UTC(2030, 0, 1, 0, 0, 0, ms)).toISOString();

let n = 0;
const id = () => `tool-${(n += 1)}`;
const init = (cwd: string = WORK) => ({ type: 'system', subtype: 'init', cwd, model: 'm', apiKeySource: 'none', plugins: [{ name: 'p', path: `${HOME}/plugins/p` }], written_at: at(0) });
const use = (ms: number, msg: string, name: string, input: Record<string, unknown>, toolId: string, usage: Record<string, number> = { input_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 20, output_tokens: 1 }) =>
  ({ type: 'assistant', timestamp: at(ms), message: { id: msg, usage, content: [{ type: 'tool_use', id: toolId, name, input }] } });
const res = (ms: number, toolId: string, extra: Record<string, unknown> = {}, top: Record<string, unknown> = {}) =>
  ({ type: 'user', timestamp: at(ms), message: { content: [{ type: 'tool_result', tool_use_id: toolId, content: `secret tool output ${HOME}`, ...extra }] }, ...top });
const end = (ms: number, subtype = 'success') => ({ type: 'result', subtype, num_turns: 3, written_at: at(ms), result: `free text ${HOME}` });
const text = (lines: unknown[]) => lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n');
const derive = (lines: unknown[], workdir: string | null = WORK, forbidden: string[] = [HOME], secrets: string[] = []): Timeline => {
  const d = deriveTimeline(text(lines), { workdir, forbidden, secrets });
  expect(d.problem).toBeNull();
  return d.timeline!;
};
const tools = (t: Timeline) => t.events.filter((e): e is ToolEvent => e.kind === 'tool');

describe('deriving a timeline', () => {
  it('keeps turns, tool calls, statuses, durations and the end, with offsets from the first line', () => {
    const [a, b, c, d] = [id(), id(), id(), id()];
    const t = derive([
      init(),
      { type: 'assistant', timestamp: at(1000), message: { id: 'm1', usage: { input_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }, content: [{ type: 'thinking', thinking: `private thought ${HOME}` }, { type: 'text', text: 'hello there' }] } },
      use(1500, 'm1', 'Read', { file_path: `${WORK}/.claude/skills/s/SKILL.md` }, a),
      res(1530, a),
      use(2000, 'm2', 'Bash', { command: 'python3 check.py' }, b),
      { type: 'system', subtype: 'permission_denied', tool_use_id: b, tool_name: 'Bash', message: `denied in ${HOME}`, written_at: at(2001) },
      res(2002, b, { is_error: true }),
      use(3000, 'm3', 'Write', { file_path: 'ugas/p/entities/a.yaml', content: 'Name: A\n' }, c),
      res(3010, c),
      use(4000, 'm3', 'Bash', { command: 'false' }, d),
      res(4500, d, { is_error: true }),
      use(5000, 'm4', 'Grep', { pattern: 'x', path: WORK }, id()),
      end(6000),
    ]);
    expect(t.format).toBe(TIMELINE_FORMAT);
    expect(t.clock).toBe('transcript');
    expect(t.duration_ms).toBe(6000);
    expect(t.counts).toEqual({ lines: 13, unreadable_lines: 0, turns: 4, tool_calls: 5, errors: 1, denials: 1, writes: 1 });
    expect(t.events.map((e) => e.kind)).toEqual(['turn', 'tool', 'turn', 'tool', 'turn', 'tool', 'tool', 'turn', 'tool', 'end']);
    expect(t.events[0]).toEqual({ kind: 'turn', turn: 1, t_ms: 1000, context_tokens: 122, text_chars: 11, thinking: true });
    expect(tools(t).map((e) => [e.tool, e.category, e.status, e.duration_ms, e.path, e.t_ms])).toEqual([
      ['Read', 'read', 'ok', 30, '.claude/skills/s/SKILL.md', 1500],
      ['Bash', 'run', 'denied', 1, null, 2000],
      ['Write', 'write', 'ok', 10, 'ugas/p/entities/a.yaml', 3000],
      ['Bash', 'run', 'error', 500, null, 4000],
      ['Grep', 'read', 'no_result', null, '.', 5000],
    ]);
    expect(t.events.at(-1)).toEqual({ kind: 'end', t_ms: 6000, outcome: 'success', turns: 3 });
    expect(validateTimeline(t)).toBe(true);
  });

  it('holds no tool output, model text, init field, absolute time or machine path', () => {
    const a = id();
    const json = stableStringify(derive([init(), { type: 'assistant', timestamp: at(5), message: { id: 'm', content: [{ type: 'text', text: 'my plan' }, { type: 'thinking', thinking: 'thoughts' }] } }, use(10, 'm', 'Bash', { command: `cat ${HOME}/.netrc`, description: 'describe it' }, a), res(20, a), end(30)]));
    for (const s of ['secret tool output', 'my plan', 'thoughts', 'free text', 'apiKeySource', 'plugins', 'describe it', '2030-01-01', HOME, WORK, 'someone']) expect(json).not.toContain(s);
    expect(json).toContain('cat <path>');
  });

  it('orders by sequence and says so when no line carries a time', () => {
    const a = id();
    const t = derive([{ type: 'system', subtype: 'init', cwd: WORK }, { type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: a, name: 'Read', input: { file_path: 'a' } }] } }, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: a }] } }, { type: 'result', subtype: 'success' }]);
    expect(t.clock).toBe('sequence');
    expect(t.duration_ms).toBeNull();
    expect(t.events.every((e) => e.t_ms === null)).toBe(true);
    expect(tools(t)[0]).toMatchObject({ status: 'ok', duration_ms: null });
    // A time that is not ISO 8601 UTC is no time.
    expect(derive([{ type: 'system', subtype: 'init', cwd: WORK, written_at: 'yesterday' }, { type: 'result', subtype: 'success', written_at: '2030-01-01 00:00' }]).clock).toBe('sequence');
  });

  it('is the same bytes for the same transcript, and takes the work directory from the init message when none is given', () => {
    const a = id();
    const lines = [init(), use(10, 'm', 'Write', { file_path: `${WORK}/ugas/a.yaml`, content: 'A: 1\n' }, a), res(20, a), end(30)];
    const one = stableStringify(derive(lines));
    expect(stableStringify(derive(lines))).toBe(one);
    expect(stableStringify(derive(lines, null))).toBe(one);
    expect(deriveTimeline(text(lines.slice(1)), { workdir: null })).toEqual({ timeline: null, problem: 'the work directory is not known, so paths cannot be made relative' });
    expect(deriveTimeline(text([init('relative/dir'), end(1)]), { workdir: null }).timeline).toBeNull();
  });
});

describe('paths', () => {
  const pathOf = (file_path: unknown, workdir = WORK) => {
    const a = id();
    const e = tools(derive([init(workdir), use(1, 'm', 'Read', { file_path }, a), res(2, a)], workdir))[0];
    return [e.path, e.outside];
  };
  it('makes a path inside the work directory relative and reduces any other to "outside"', () => {
    expect(pathOf(`${WORK}/ugas/p/a.yaml`)).toEqual(['ugas/p/a.yaml', false]);
    expect(pathOf('ugas/p/a.yaml')).toEqual(['ugas/p/a.yaml', false]);
    expect(pathOf('./ugas/../ugas/a.yaml')).toEqual(['ugas/a.yaml', false]);
    expect(pathOf(WORK)).toEqual(['.', false]);
    expect(pathOf(`${WORK}/`)).toEqual(['.', false]);
    for (const out of [`${WORK}2/a.yaml`, '/etc/passwd', `${HOME}/x`, '../other/a.yaml', `${WORK}/../../x`, '~/x', 'C:\\x\\y', 'c:/x', 'a\\b']) expect(pathOf(out), out).toEqual([null, true]);
    expect(pathOf(undefined)).toEqual([null, false]);
    expect(pathOf(42)).toEqual([null, false]);
  });

  it('knows both spellings of a macOS temp path', () => {
    expect(spellings(['/var/folders/x/work/'])).toEqual(['/private/var/folders/x/work', '/var/folders/x/work']);
    expect(spellings(['/private/tmp/w', 'relative', '/'])).toEqual(['/private/tmp/w', '/tmp/w']);
    expect(pathOf('/private/var/folders/x/work/a.yaml', '/var/folders/x/work')).toEqual(['a.yaml', false]);
    expect(pathOf('/var/folders/x/work/a.yaml', '/private/var/folders/x/work')).toEqual(['a.yaml', false]);
  });

  it('cuts a long path and never keeps one that starts like an absolute path', () => {
    const [p] = pathOf(`ugas/${'d'.repeat(600)}/a.yaml`);
    expect(p).toMatch(/^ugas\/d+ \[cut: \d+ more characters\]$/);
    expect(pathOf(`${WORK}//etc/x`)).toEqual(['etc/x', false]);
  });
});

describe('scrubbing', () => {
  const roots = { workdir: spellings([WORK]), forbidden: spellings([HOME, '/opt/checkout']), secrets: ['hunter2-hunter2'] };
  const s = (v: string) => scrub(v, roots).text;
  it('replaces the work directory, hides every other absolute path and keeps what is not a machine path', () => {
    expect(s(`cd ${WORK} && python3 ${WORK}/.claude/skills/s/v.py ${WORK}/ugas/p`)).toBe('cd <workdir> && python3 <workdir>/.claude/skills/s/v.py <workdir>/ugas/p');
    expect(s(`cat ${WORK}2/x`)).toBe('cat <path>');
    expect(s(`cat ${HOME}/.ssh/id; ls -I${HOME}/x "${HOME}"`)).toBe('cat <path>; ls -I<path> "<path>"');
    expect(s('ls /opt/checkout/tasks/x/reference > /tmp/out 2>/dev/null')).toBe('ls <path> > <path> 2>/dev/null');
    expect(s('cat /etc/hosts ~/x file:///etc/x C:\\Users\\me x=/usr/lib:/usr/local')).toBe('cat <path> <path> <path> <path> x=<path>');
    expect(s('see -I/Users/someone/inc and a/var/folders/zz/T/x')).toBe('see -I<path> and a<path>');
    // Not machine paths: URLs, relative paths, globs, ratios, a lone slash.
    for (const keep of ['$schema: https://ugas.jbltx.com/v1.0.0-draft.17/schemas/x.json', 'ugas/p/entities/a.yaml', './a/b ../c/d', "find . -not -path '*/.git/*' -name '**/*.yaml'", '8 damage/second', 'a / b', 'http://localhost:1/x']) expect(s(keep), keep).toBe(keep);
  });

  it('drops a string that holds a credential shape or a known secret value, whole', () => {
    // Built here from parts, so this file holds nothing shaped like a real credential.
    const shaped = [`export X=${FAKE_KEY}`, `curl -H "X: ${['Bea', 'rer'].join('')} ${'ab12'.repeat(8)}"`, `x ${['gh', 'p_'].join('')}${'a1'.repeat(18)}`, `-----BEGIN OPENSSH ${'PRIVATE'} KEY-----`, `${['AK', 'IA'].join('')}${'ABCD'.repeat(4)}`];
    for (const bad of [...shaped, 'echo hunter2-hunter2']) {
      expect(scrub(bad, roots), bad).toEqual({ text: null, changed: true, redacted: 0 });
    }
    expect(s('Tags:\n  - Tag: State.Debuff.Poisoned\nTokenCost: 12')).toBe('Tags:\n  - Tag: State.Debuff.Poisoned\nTokenCost: 12');
    expect(secretValues({ ANTHROPIC_API_KEY: 'abcdefgh12', CLAUDE_CODE_OAUTH_TOKEN: 'short', PATH: '/usr/bin:/bin', MY_PASSWORD: 'longenough' })).toEqual(['abcdefgh12', 'longenough']);
  });

  it('removes characters that hide or reorder text', () => {
    expect(s('a\u202eb\u0000c\u200bd\ue000e\u0007')).toBe('abcde');
    expect(s('line 1\n\tline 2')).toBe('line 1\n\tline 2');
  });

  it('puts a credential in a command or a file out of the timeline, and counts it', () => {
    const [a, b] = [id(), id()];
    const t = derive([init(), use(1, 'm', 'Bash', { command: `echo ${FAKE_KEY}` }, a), res(2, a), use(3, 'm', 'Write', { file_path: 'ugas/a.yaml', content: 'key: hunter2-hunter2\n' }, b), res(4, b)], WORK, [HOME], ['hunter2-hunter2']);
    expect(tools(t).map((e) => [e.detail, e.preview, e.preview_cut])).toEqual([['[not shown: it looks like a credential]', null, false], [null, null, true]]);
    expect(t.cut).toEqual({ events: 0, previews: 1, redacted: 2 });
    expect(stableStringify(t)).not.toMatch(/hunter2|not-a-key/);
  });
});

describe('a secret-named key keeps its name and loses its value', () => {
  // Built at run time from parts: no credential-shaped literal sits in the repository.
  const V = ['Qz', '8v', 'Rk', '3m'].join('').repeat(4);
  const SPELLINGS: Array<[string, string]> = [
    ['JSON, quoted key', `{"api_key":"${V}"}`],
    ['JSON, spaced', `{ "client_secret" : "${V}" }`],
    ['single quotes', `{'access_token': '${V}'}`],
    ['YAML, bare', `service:\n  api_key: ${V}\n`],
    ['YAML, quoted', `password: "${V}"\n`],
    ['env', `ANTHROPIC_API_KEY=${V}\n`],
    ['shell export', `export GITHUB_TOKEN="${V}" && run`],
    ['HTTP header, bearer', `curl -H "Authorization: ${['Bea', 'rer'].join('')} ${V}" x`],
    ['HTTP header, x-api-key', `curl -H 'x-api-key: ${V}' x`],
    ['URL query', `curl "https://api.example.test/v1?user=a&token=${V}&page=2"`],
    ['URL userinfo', `git clone https://someone:${V}@git.example.test/r.git`],
    ['flag, spaced', `tool --api-key ${V} --verbose`],
    ['flag, equals', `tool --token=${V}`],
    ['flag, quoted', `tool --password '${V}'`],
  ];
  const noFragment = (json: string) => {
    for (let i = 0; i + 6 <= V.length; i += 1) expect(json.includes(V.slice(i, i + 6)), `fragment at ${i}`).toBe(false);
  };
  for (const [what, line] of SPELLINGS) {
    it(`redacts the value in ${what}, in a command and in a file preview, and counts both`, () => {
      const [a, b] = [id(), id()];
      const t = derive([init(), use(1, 'm', 'Bash', { command: line }, a), res(2, a), use(3, 'm', 'Write', { file_path: 'ugas/a.yaml', content: line }, b), res(4, b)]);
      const json = stableStringify(t);
      noFragment(json);
      expect(t.cut.redacted).toBe(2);
      expect(t.previews).toHaveLength(1);
      expect(t.previews[0].text).toContain('[redacted]');
      expect(tools(t)[0].detail).toContain('[redacted]');
    });
  }

  it('keeps the key name and the text around the value', () => {
    expect(redactKeyed(`{"api_key":"${V}","n":1}`)).toEqual({ text: '{"api_key":"[redacted]","n":1}', redacted: 1 });
    expect(redactKeyed(`ANTHROPIC_API_KEY=${V} next`)).toEqual({ text: 'ANTHROPIC_API_KEY=[redacted] next', redacted: 1 });
    expect(redactKeyed(`https://u:${V}@h/x`)).toEqual({ text: 'https://u:[redacted]@h/x', redacted: 1 });
    // A second pass finds nothing more.
    expect(redactKeyed(redactKeyed(`token: "${V}" --api-key ${V}`).text).redacted).toBe(0);
  });

  it('leaves short values, variable references and gameplay words alone', () => {
    const keep = [
      'token: none', 'password: ""', "secret: ''", 'api_key: changeme', 'password: $DB_PASSWORD', 'token: ${TOKEN}', '--token "$GITHUB_TOKEN"',
      'Tokens:\n  gold: 5\n  silver_coins_bag: 1200\n', 'Key: DungeonKeyOfTheNorthTower', 'Cost: ManaCostReductionModifier', 'Secret: true',
      'name: Secret\nid: SecretPassageEntrance\n', 'keys: [KeyOfTheNorthTowerGate]', 'TokenCost: 12', 'tags: [State.Debuff.Poisoned]',
      'max_tokens: 4096', 'context_tokens: 123456789012', 'https://example.test/a/b@c',
      // Quoted: a short value, a variable reference after an auth scheme, and a value closed before 8 characters.
      'password: "a b c"', "token: 'not yet'", '"Authorization": "Bearer $TOKEN"', "--token 'Bearer ${TOKEN}'", 'token: "abc" + "defghijkl"',
      // Several blanks or a tab after the scheme: still a variable reference.
      '"Authorization": "Bearer   $LONG_TOKEN"', '"Authorization": "Bearer\t$LONG_TOKEN"', "Authorization: 'Basic \t  ${CREDS}'",
    ];
    for (const k of keep) expect(redactKeyed(k), k).toEqual({ text: k, redacted: 0 });
  });

  it('ends a single-quoted value at its closing quote only when it cannot mean anything else', () => {
    const A = ['first', 'fake', 'value'].join('-');
    const B = ['second', 'fake', 'value'].join('-');
    for (const [text, want, n] of [
      // Clear: no backslash, the closing quote is not doubled.
      [`password: '${A}'\ntoken: '${B}'`, `password: '[redacted]'\ntoken: '[redacted]'`, 2],
      // Ambiguous (a backslash or a doubled quote): redacted to the end of the text.
      [`password: 'abc\\${A}\\'\ntoken: '${B}'`, `password: '[redacted]`, 1],
      [`password: 'it''s ${A}'\ntoken: '${B}'`, `password: '[redacted]`, 1],
      [`{password: '${A}\\', token: '${B}'}`, `{password: '[redacted]`, 1],
      // Python or JavaScript: the backslash escapes the quote, so the value runs on past it.
      [`password = '${A}\\'${B}'`, `password = '[redacted]`, 1],
    ] as Array<[string, string, number]>) {
      expect(redactKeyed(text), text).toEqual({ text: want, redacted: n });
      const out = scrub(text, { workdir: [], forbidden: [], secrets: [] }).text ?? '';
      for (const v of [A, B]) expect(out.includes(v.slice(0, 8)) || out.includes(v.slice(-8)), out).toBe(false);
    }
  });

  it('leaves no 6-character fragment of a secret in any spelling (fixed seed)', () => {
    let seed = 0x2f6e2b1;
    const rnd = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % n;
    };
    const pick = <T>(a: T[]) => a[rnd(a.length)];
    const keys = ['password', 'api_key', 'API_KEY', 'x-api-key', '"token"', "'secret'", 'client_secret', 'Authorization', '--token', '--api-key'];
    const seps = [':', '=', ': ', ' = '];
    const schemes = ['', 'Bearer ', 'Bearer  ', 'Basic   ', 'Token\t'];
    const parts = ['fakeAlpha', 'fake beta', 'fa\\ke', "fa\\'ke", "fa''ke", 'fa\\"ke', 'gamma fake'];
    // A bare value is its first word by design, so it gets bodies without blanks or quotes.
    const bareParts = ['fakeAlpha', 'fa\\ke', 'gammaFake', 'deltaFake'];
    const roots = { workdir: [], forbidden: [], secrets: [] };
    for (let i = 0; i < 400; i += 1) {
      const q = pick(['', "'", '"']);
      const from = q === '' ? bareParts : parts;
      const body = `${pick(from)}${pick(from)}${pick(from)}`;
      const key = pick(keys);
      const sep = key.startsWith('--') ? pick([' ', '=']) : pick(seps);
      const body2 = `zz${pick(from)}${pick(from)}${pick(from)}`;
      const other = `${pick(['other_token', 'password'])}${pick(seps)}${q}${body2}${q}`;
      const text = `${key}${sep}${q}${pick(schemes)}${body}${q}${pick([' ', ', ', '\n'])}${other}`;
      const secrets = [body, body2];
      const outs = [redactKeyed(text).text, scrub(text, roots).text ?? ''];
      for (const out of outs) {
        for (const secret of secrets) {
          for (let k = 0; k + 6 <= secret.length; k += 1) {
            const frag = secret.slice(k, k + 6);
            expect(out.includes(frag), `${JSON.stringify(text)} -> ${JSON.stringify(out)} holds ${JSON.stringify(frag)}`).toBe(false);
          }
        }
      }
    }
  });

  it('stays linear on pathological input: every pattern returns on a bounded worst case', () => {
    const n = 200_000;
    for (const bad of [
      'a_'.repeat(n), '-'.repeat(n), `${'x_'.repeat(30)}token`.repeat(n / 64), 'token:'.repeat(n / 6), `"api_key":"`.repeat(n / 11),
      'a://b:'.repeat(n / 6), `a://${'b'.repeat(255)}:`.repeat(n / 260), '--token '.repeat(n / 8), `password=${'x'.repeat(n)}`,
      // Quoted values: a quote that never closes, one that closes too soon each time, escapes only, and the other quote all along.
      `token:"${'x'.repeat(n)}`, 'token:"x'.repeat(n / 8), `token:"${'\\'.repeat(n)}`, `token:'${'token:"'.repeat(n / 7)}`, `--token "${'Token '.repeat(n / 6)}`, `token:'${"''".repeat(n / 2)}`, `token:'${'\\'.repeat(n)}`, `token:"Bearer${' '.repeat(n)}`, `token:"Bearer${' '.repeat(n)}$TOKEN"`,
      `token:'${"\\'".repeat(n / 2)}`, `token:"${'\\"'.repeat(n / 2)}`, `token:'${"'".repeat(n)}`, `token:"${'"'.repeat(n)}`, `${"token:'a\\\\".repeat(n / 10)}`,
    ]) {
      expect(typeof redactKeyed(bad).text).toBe('string');
    }
  });
});

describe('a credential with white space in it is never published in part', () => {
  // Built at run time from parts: no credential-shaped literal sits in the repository.
  const PHRASE = [['correct', 'horse'].join('-'), ['battery', 'staple', 'long', 'password'].join('-')].join(' ');
  const noFragment = (json: string, secret: string) => {
    for (let i = 0; i + 6 <= secret.length; i += 1) expect(json.includes(secret.slice(i, i + 6)), `fragment at ${i}`).toBe(false);
  };
  const both = (line: string, secrets: string[] = []) => {
    const [a, b] = [id(), id()];
    return derive([init(), use(1, 'm', 'Bash', { command: line }, a), res(2, a), use(3, 'm', 'Write', { file_path: 'ugas/a.yaml', content: line }, b), res(4, b)], WORK, [HOME], secrets);
  };

  // The value of a secret-named key is redacted first; a known secret must be looked for before that, or
  // its first word goes and the rest no longer matches.
  const KNOWN: Array<[string, string]> = [
    ['double quotes', `password: "${PHRASE}"\n`],
    ['single quotes', `password: '${PHRASE}'\n`],
    ['no quote', `password: ${PHRASE}\n`],
    ['a flag', `tool --password ${PHRASE} --verbose`],
    ['an env line', `DB_PASSWORD=${PHRASE}\n`],
  ];
  for (const [what, line] of KNOWN) {
    it(`drops a command and a file that hold a known secret after a secret-named key, with ${what}`, () => {
      const roots = { workdir: spellings([WORK]), forbidden: spellings([HOME]), secrets: [PHRASE] };
      expect(scrub(line, roots)).toEqual({ text: null, changed: true, redacted: 0 });
      const t = both(line, [PHRASE]);
      noFragment(stableStringify(t), PHRASE);
      expect(tools(t).map((e) => [e.detail, e.preview, e.preview_cut])).toEqual([['[not shown: it looks like a credential]', null, false], [null, null, true]]);
      expect(t.previews).toHaveLength(0);
      expect(t.cut).toEqual({ events: 0, previews: 1, redacted: 2 });
    });
  }

  it('looks for a known secret in the string as given, hiding characters included', () => {
    const hidden = ['abcd', 'efgh1234'].join('\u200b');
    const roots = { workdir: spellings([WORK]), forbidden: [], secrets: [hidden] };
    expect(scrub(`x ${hidden}`, roots).text).toBeNull();
    // And still with the hiding characters removed from the text.
    expect(scrub('x ab\u200bcd\u200befgh1234', { ...roots, secrets: ['abcdefgh1234'] }).text).toBeNull();
    const t = both(`echo ${hidden}`, [hidden]);
    noFragment(stableStringify(t), 'abcdefgh1234');
    expect(t.previews).toHaveLength(0);
  });

  // No known secret here: the key's name alone says the value is one, and a quoted value goes whole.
  const QUOTED: Array<[string, string]> = [
    ['YAML, double quotes', `api_key: "${PHRASE}"\n`],
    ['YAML, single quotes', `api_key: '${PHRASE}'\n`],
    ['JSON', `{"client_secret": "${PHRASE}", "n": 1}`],
    ['shell export', `export GITHUB_TOKEN="${PHRASE}" && run`],
    ['a flag', `tool --token '${PHRASE}' --verbose`],
    ['a flag with equals', `tool --api-key="${PHRASE}"`],
    ['an auth scheme', `{"Authorization": "${['Bea', 'rer'].join('')} ${PHRASE}"}`],
    ['an escaped quote', `{"api_key": "ab\\"${PHRASE}"}`],
    ['the other quote inside', `api_key: "it's ${PHRASE}"\n`],
    ['several lines', `API_KEY="first line of it\n${PHRASE}\nlast line"\n`],
    ['a quote that never closes', `api_key: "${PHRASE}`],
  ];
  for (const [what, line] of QUOTED) {
    it(`redacts a quoted value whole, not its first word: ${what}`, () => {
      const t = both(line);
      noFragment(stableStringify(t), PHRASE);
      expect(t.cut.redacted).toBe(2);
      expect(t.previews).toHaveLength(1);
      expect(t.previews[0].text).toContain('[redacted]');
      expect(tools(t)[0].detail).toContain('[redacted]');
    });
  }

  it('keeps the quotes, the key and the text after the closing quote', () => {
    expect(redactKeyed(`api_key: "${PHRASE}" # note\nnext: 1\n`)).toEqual({ text: 'api_key: "[redacted]" # note\nnext: 1\n', redacted: 1 });
    expect(redactKeyed(`{'token': '${PHRASE}', 'n': "two words"}`)).toEqual({ text: `{'token': '[redacted]', 'n': "two words"}`, redacted: 1 });
    expect(redactKeyed(`tool --password "${PHRASE}" --verbose`)).toEqual({ text: 'tool --password "[redacted]" --verbose', redacted: 1 });
    expect(redactKeyed(`"Authorization": "Basic ${PHRASE}"`)).toEqual({ text: '"Authorization": "Basic [redacted]"', redacted: 1 });
    // A second pass finds nothing more.
    expect(redactKeyed(redactKeyed(`token: "${PHRASE}" --api-key '${PHRASE}'`).text).redacted).toBe(0);
  });

  it('redacts a quoted private key whole: the lines after its first word are the key', () => {
    const head = `-----BEGIN ${'PRIVATE'} KEY-----`;
    const body = ['Zm9v', 'YmFy', 'cXV4'].join('').repeat(8);
    const json = `{"type": "service_account", "private_key": "${head}\\n${body}\\n-----END ${'PRIVATE'} KEY-----\\n", "client_id": "1"}`;
    expect(redactKeyed(json)).toEqual({ text: '{"type": "service_account", "private_key": "[redacted]", "client_id": "1"}', redacted: 1 });
    const env = `PRIVATE_KEY="${head}\n${body}\n-----END ${'PRIVATE'} KEY-----"\nNAME=x\n`;
    expect(redactKeyed(env)).toEqual({ text: 'PRIVATE_KEY="[redacted]"\nNAME=x\n', redacted: 1 });
    for (const file of [json, env]) {
      const t = both(file);
      noFragment(stableStringify(t), body);
      expect(stableStringify(t)).not.toContain('PRIVATE KEY');
      expect(t.previews).toHaveLength(1);
    }
  });
});

describe('file previews', () => {
  it('shows the file as it stood after each Write and Edit, and nothing for a call that failed', () => {
    const [a, b, c, d, e, f] = [id(), id(), id(), id(), id(), id()];
    const t = derive([
      init(),
      use(1, 'm', 'Write', { file_path: 'ugas/a.yaml', content: 'Name: A\nValue: 1\n' }, a), res(2, a),
      use(3, 'm', 'Edit', { file_path: `${WORK}/ugas/a.yaml`, old_string: 'Value: 1', new_string: 'Value: 2' }, b), res(4, b),
      use(5, 'm', 'Edit', { file_path: 'ugas/a.yaml', old_string: 'absent', new_string: 'x' }, c), res(6, c, { is_error: true }),
      use(7, 'm', 'Write', { file_path: 'ugas/b.yaml', content: 'never written' }, d), res(8, d, {}, { tool_result_meta: [{ id: d, permission_decision: { decision: 'reject' } }] }),
      // A file this transcript did not write: the tool's own report holds the original.
      use(9, 'm', 'Edit', { file_path: 'ugas/c.yaml', old_string: 'x', new_string: 'y', replace_all: true }, e), res(10, e, {}, { tool_use_result: { originalFile: 'x x $&\n' } }),
      use(11, 'm', 'Write', { file_path: '/etc/outside.yaml', content: 'outside' }, f), res(12, f),
    ]);
    expect(tools(t).map((x) => [x.status, x.preview])).toEqual([['ok', 0], ['ok', 1], ['error', null], ['denied', null], ['ok', 2], ['ok', null]]);
    expect(t.previews.map((p) => [p.path, p.text, p.bytes, p.lines, p.cut, p.scrubbed])).toEqual([
      ['ugas/a.yaml', 'Name: A\nValue: 1\n', 17, 2, false, false],
      ['ugas/a.yaml', 'Name: A\nValue: 2\n', 17, 2, false, false],
      ['ugas/c.yaml', 'y y $&\n', 7, 1, false, false],
    ]);
    expect(t.previews[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(t.counts.writes).toBe(3);
    expect(JSON.stringify(t)).not.toContain('never written');
  });

  it('prefers the tool report to its own copy after a command may have changed the file', () => {
    const [a, b, c] = [id(), id(), id()];
    const t = derive([
      init(),
      use(1, 'm', 'Write', { file_path: 'a.yaml', content: 'v: 1\n' }, a), res(2, a),
      use(3, 'm', 'Bash', { command: 'sed -i s/1/5/ a.yaml' }, b), res(4, b),
      use(5, 'm', 'Edit', { file_path: 'a.yaml', old_string: 'v', new_string: 'w' }, c), res(6, c),
    ]);
    // No report and a command in between: the edit cannot be replayed, so no preview is invented.
    expect(tools(t).map((x) => x.preview)).toEqual([0, null, null]);
  });

  it('cuts a long file, marks a scrubbed one, and counts previews past the limits', () => {
    const long = `${'é'.repeat(MAX_PREVIEW_BYTES)}\n`;
    const lines: unknown[] = [init()];
    const ids = Array.from({ length: MAX_TIMELINE_PREVIEWS + 3 }, () => id());
    ids.forEach((x, i) => lines.push(use(i * 2, 'm', 'Write', { file_path: `f${i}.yaml`, content: i === 0 ? long : i === 1 ? `# see ${HOME}/notes\nA: 1\n` : `n: ${i}\n` }, x), res(i * 2 + 1, x)));
    const t = derive(lines);
    expect(t.previews).toHaveLength(MAX_TIMELINE_PREVIEWS);
    expect(t.cut.previews).toBe(3);
    expect(tools(t).filter((e) => e.preview_cut)).toHaveLength(3);
    expect(t.previews[0]).toMatchObject({ cut: true, bytes: MAX_PREVIEW_BYTES * 2 + 1, scrubbed: false });
    expect(Buffer.byteLength(t.previews[0].text)).toBeLessThanOrEqual(MAX_PREVIEW_BYTES);
    expect(t.previews[0].text).toMatch(/^é+$/);
    expect(t.previews[1]).toMatchObject({ text: '# see <path>\nA: 1\n', scrubbed: true, cut: false });
    expect(timelineProblem(JSON.parse(stableStringify(t)))).toBeNull();
  });

  it('stops at the total preview size', () => {
    const lines: unknown[] = [init()];
    const per = MAX_PREVIEW_BYTES;
    const count = Math.ceil(MAX_PREVIEW_TOTAL_BYTES / per) + 2;
    Array.from({ length: count }, () => id()).forEach((x, i) => lines.push(use(i, 'm', 'Write', { file_path: `f${i}.yaml`, content: 'a'.repeat(per) }, x), res(i, x)));
    const t = derive(lines);
    expect(t.previews.reduce((sum, p) => sum + Buffer.byteLength(p.text), 0)).toBeLessThanOrEqual(MAX_PREVIEW_TOTAL_BYTES);
    expect(t.previews.length + t.cut.previews).toBe(count);
    expect(t.cut.previews).toBeGreaterThan(0);
  });
});

describe('bounds and bad input', () => {
  it('keeps at most the event limit plus the end, and counts the rest', () => {
    const lines: unknown[] = [init()];
    for (let i = 0; i < MAX_TIMELINE_EVENTS + 50; i += 1) lines.push(use(i, `m${i}`, 'Read', { file_path: 'a' }, id()));
    lines.push(end(999_999));
    const t = derive(lines);
    expect(t.events).toHaveLength(MAX_TIMELINE_EVENTS + 1);
    expect(t.events.at(-1)!.kind).toBe('end');
    expect(t.cut.events).toBe((MAX_TIMELINE_EVENTS + 50) * 2 - MAX_TIMELINE_EVENTS);
    expect(t.counts.tool_calls).toBe(MAX_TIMELINE_EVENTS + 50);
    expect(validateTimeline(t)).toBe(true);
    expect(Buffer.byteLength(stableStringify(t))).toBeLessThan(MAX_TIMELINE_BYTES);
  });

  it('stays under the file limit at the worst case of every bound together', () => {
    const lines: unknown[] = [init()];
    const fat = '"\\'.repeat(4000);
    for (let i = 0; i < MAX_TIMELINE_EVENTS; i += 1) {
      const x = id();
      lines.push(use(i, 'm', 'Write', { file_path: `${'p'.repeat(400)}${i}`, content: fat }, x), res(i, x));
    }
    const t = derive(lines);
    expect(Buffer.byteLength(stableStringify(t))).toBeLessThanOrEqual(MAX_TIMELINE_BYTES);
    expect(timelineProblem(JSON.parse(stableStringify(t)))).toBeNull();
  });

  it('cuts a long detail and takes an odd tool name as unknown', () => {
    const [a, b] = [id(), id()];
    const t = derive([init(), use(1, 'm', 'Bash', { command: `echo ${'x'.repeat(100_000)}` }, a), use(2, 'm', '<script>alert(1)</script>', { command: 'x' }, b)]);
    const [bash, odd] = tools(t);
    expect(Array.from(bash.detail!).length).toBeLessThanOrEqual(MAX_DETAIL_CHARS + 40);
    expect(bash.detail).toMatch(/\[cut: \d+ more characters\]$/);
    expect(odd).toMatchObject({ tool: 'unknown', category: 'other', detail: null });
  });

  it('counts lines it cannot read and never throws on any shape', () => {
    const deep = `${'['.repeat(5000)}${']'.repeat(5000)}`;
    const odd = [
      'not json', deep, '[]', 'null', '42', '"text"', '{}',
      { type: 'assistant' }, { type: 'assistant', message: null }, { type: 'assistant', message: { content: 'text' } },
      { type: 'assistant', message: { id: 7, usage: 'x', content: [null, 3, 'x', { type: 'tool_use' }, { type: 'tool_use', id: 9, name: 9, input: 'x' }, { type: 'text', text: 9 }] } },
      { type: 'assistant', message: { id: 'm', usage: { input_tokens: -1, cache_read_input_tokens: 1e300 }, content: [{ type: 'tool_use', id: 'dup', name: 'Write', input: { file_path: {}, content: 4 } }, { type: 'tool_use', id: 'dup', name: 'Edit', input: { file_path: 'a', old_string: '', new_string: 4 } }] } },
      { type: 'user', message: { content: [null, { type: 'tool_result' }, { type: 'tool_result', tool_use_id: 'dup' }, { type: 'tool_result', tool_use_id: 'never-opened' }] }, tool_result_meta: 'x', tool_use_result: 'x' },
      { type: 'user', message: { content: 'a prompt' } },
      { type: 'system', subtype: 'permission_denied', tool_use_id: 3 }, { type: 'system', subtype: 'permission_denied', tool_use_id: 'gone' },
      { type: 'result', subtype: 'BAD SUBTYPE <b>', num_turns: -4, written_at: at(5) }, { type: 'result', subtype: 'success' },
      { type: 'other' }, { timestamp: 12 },
    ];
    const d = deriveTimeline(text([init(), ...odd]), { workdir: WORK });
    expect(d.problem).toBeNull();
    const t = d.timeline!;
    expect(t.counts.unreadable_lines).toBe(6);
    expect(t.events.filter((e) => e.kind === 'end')).toEqual([{ kind: 'end', t_ms: 5, outcome: 'unknown', turns: null }]);
    expect(validateTimeline(t)).toBe(true);
    for (const empty of ['', '\n\n', '\u0000', '{"type":"system","subtype":"init","cwd":"/w/x"}']) expect(deriveTimeline(empty, { workdir: WORK }).timeline).toMatchObject({ events: [], previews: [] });
  });

  it('refuses a value that is not a timeline, naming why', () => {
    const good = derive([init(), use(1, 'm', 'Write', { file_path: 'a', content: 'x' }, 'w1'), res(2, 'w1')]);
    expect(timelineProblem(JSON.parse(stableStringify(good)))).toBeNull();
    const bad = (change: (t: Record<string, any>) => void) => { const t = JSON.parse(stableStringify(good)); change(t); return timelineProblem(t); };
    expect(bad((t) => { t.format = 'other'; })).toMatch(/does not fit the timeline schema/);
    expect(bad((t) => { t.extra = 1; })).toMatch(/does not fit the timeline schema/);
    expect(bad((t) => { t.events[1].path = '/etc/passwd'; })).toMatch(/does not fit the timeline schema/);
    expect(bad((t) => { t.events[1].tool = '<b>'; })).toMatch(/does not fit the timeline schema/);
    expect(bad((t) => { t.previews[0].text = 'x'.repeat(MAX_PREVIEW_BYTES + 1); })).toMatch(/does not fit the timeline schema/);
    expect(bad((t) => { t.events[1].preview = 5; })).toBe('an event names a preview that is not there or is already used');
    expect(bad((t) => { t.events.push({ ...t.events[1] }); })).toBe('an event names a preview that is not there or is already used');
    for (const v of [null, 4, 'x', [], {}]) expect(timelineProblem(v)).toMatch(/does not fit the timeline schema/);
  });
});

describe('writing a timeline beside the record', () => {
  it('takes only a plain file name for the transcript', () => {
    for (const ok of ['transcript.jsonl', 'a', 't_1.log']) expect(plainTranscriptName(ok)).toBe(true);
    for (const bad of ['', '.hidden', '../x', 'a/b', '/etc/passwd', 'record.json', 'timeline.json', 'summary.json', null, 4, 'x'.repeat(300)]) expect(plainTranscriptName(bad), String(bad)).toBe(false);
  });

  it('writes the file whole, or says why not, and never follows a link', () => {
    const dir = tmp();
    const a = id();
    writeFileSync(join(dir, 'transcript.jsonl'), text([init(), use(1, 'm', 'Write', { file_path: 'ugas/a.yaml', content: 'A: 1\n' }, a), res(2, a), end(3)]));
    expect(writeRunTimeline(dir, 'transcript.jsonl', { workdir: WORK })).toBeNull();
    const t = JSON.parse(readFileSync(join(dir, TIMELINE_FILE), 'utf8'));
    expect(timelineProblem(t)).toBeNull();
    expect(t.previews[0].path).toBe('ugas/a.yaml');
    expect(writeRunTimeline(dir, 'missing.jsonl', { workdir: WORK })).toBe('the transcript cannot be read (ENOENT)');
    expect(writeRunTimeline(dir, '../x', { workdir: WORK })).toBe('the transcript is not a plain file name in the run directory');
    symlinkSync(join(dir, 'transcript.jsonl'), join(dir, 'link.jsonl'));
    expect(writeRunTimeline(dir, 'link.jsonl', { workdir: WORK })).toMatch(/^the transcript cannot be read \(E(LOOP|MLINK)\)$/);
    expect(writeRunTimeline(join(dir, 'no-such-dir'), 'transcript.jsonl', { workdir: WORK })).toBe('the transcript cannot be read (ENOENT)');
  });

  it('a run with a transcript gets a timeline, and its grade is the same bytes as without one', async () => {
    const task = listTasks(fileURLToPath(new URL('../tasks/', import.meta.url))).find((x) => x.task.id === 'fireball')!;
    const player = await loadUgasJsPlayer();
    const base = tmp();
    const withTranscript = (transcript: string | null, lines: (workdir: string) => unknown[]): AgentDriver => ({
      name: 'scripted', callsModel: false, permissions: null, version: async () => '1',
      run: async (req) => {
        cpSync(task.reference, join(req.workdir, 'ugas'), { recursive: true });
        if (transcript !== null) writeFileSync(join(req.runDir, transcript), text(lines(req.workdir)));
        return { model: 'm', effort: null, tokens: null, cost_usd: null, wall_time_s: 0, turns: null, exit: 'ok', error: null, transcript, touchedPaths: [], unverifiedAccess: [] };
      },
    });
    const run = (name: string, driver: AgentDriver) => runOne({ task, driver, solution: 'agent', model: null, effort: null, skillsDir: null, workdir: join(base, `${name}-w`), runDir: join(base, name), runId: 'r', player, timeoutMs: 5000 });
    const a = id();
    const made = await run('with', withTranscript('transcript.jsonl', (w) => [init(w), use(5, 'm', 'Write', { file_path: join(w, 'ugas/fireball/entities/x.yaml'), content: 'Name: X\n' }, a), res(9, a), end(20)]));
    const plain = await run('without', new FakeDriver(task.reference));
    expect(validateResult(made), JSON.stringify(validateResult.errors)).toBe(true);
    expect(stableStringify(made.grade)).toBe(stableStringify(plain.grade));
    expect(made.run.error).toBeNull();
    const t = JSON.parse(readFileSync(join(base, 'with', TIMELINE_FILE), 'utf8')) as Timeline;
    expect(timelineProblem(t)).toBeNull();
    expect(tools(t)[0]).toMatchObject({ tool: 'Write', path: 'ugas/fireball/entities/x.yaml', status: 'ok', preview: 0 });
    expect(readFileSync(join(base, 'with', TIMELINE_FILE), 'utf8')).not.toContain(base);
    expect(existsSync(join(base, 'without', TIMELINE_FILE))).toBe(false);
    // A transcript the driver names but did not write: a note on the run, the same grade, no timeline.
    const silent = withTranscript(null, () => []);
    const missing = await run('missing', { ...silent, run: async (req) => ({ ...(await silent.run(req)), transcript: 'transcript.jsonl' }) });
    expect(missing.run.error).toBe('runner: no timeline: the transcript cannot be read (ENOENT)');
    expect(stableStringify(missing.grade)).toBe(stableStringify(plain.grade));
    expect(existsSync(join(base, 'missing', TIMELINE_FILE))).toBe(false);
  });
});

describe('a cut never publishes part of a credential', () => {
  // Built at run time from parts: no credential-shaped literal sits in the repository.
  const KNOWN = ['zq', 'Wx', '7p', 'Lm', 'R4'].join('').repeat(3).slice(0, 25);
  const SHAPED = `${['gh', 'p'].join('')}_${['A1', 'b2', 'C3'].join('').repeat(6)}`;
  const CASES: Array<[string, string, string[]]> = [['a known secret', KNOWN, [KNOWN]], ['a credential shape', SHAPED, []]];
  /** No run of 6 characters of `secret` appears in the timeline's JSON. */
  const noFragment = (t: Timeline, secret: string) => {
    const json = stableStringify(t);
    for (let i = 0; i + 6 <= secret.length; i += 1) expect(json.includes(secret.slice(i, i + 6)), `fragment at ${i}`).toBe(false);
  };
  /** `secret` starting 12 characters before `at`, after a space so a shape's word boundary holds. */
  const straddle = (at: number, secret: string) => `${'a'.repeat(at - 13)} ${secret}`;

  for (const [what, secret, secrets] of CASES) {
    it(`drops a preview whose ${what} straddles the per-file cut`, () => {
      const w = id();
      const t = derive([init(), use(1, 'm1', 'Write', { file_path: 'ugas/a.yaml', content: `${straddle(MAX_PREVIEW_BYTES, secret)}\nmore\n` }, w), res(2, w), end(3)], WORK, [HOME], secrets);
      noFragment(t, secret);
      expect(t.cut.redacted).toBeGreaterThanOrEqual(1);
      expect(t.previews).toHaveLength(0);
    });

    it(`drops a preview whose ${what} straddles the per-run preview budget`, () => {
      const lines: unknown[] = [init()];
      const write = (path: string, content: string) => { const w = id(); lines.push(use(1, 'm1', 'Write', { file_path: path, content }, w), res(2, w)); };
      write('ugas/first.yaml', 'b'.repeat(4000));
      for (let i = 0; i < 31; i += 1) write(`ugas/f${i}.yaml`, 'b'.repeat(MAX_PREVIEW_BYTES));
      const left = MAX_PREVIEW_TOTAL_BYTES - 4000 - 31 * MAX_PREVIEW_BYTES;
      write('ugas/last.yaml', `${straddle(left, secret)}\n`);
      lines.push(end(3));
      const t = derive(lines, WORK, [HOME], secrets);
      noFragment(t, secret);
      expect(t.cut.redacted).toBeGreaterThanOrEqual(1);
    });

    it(`drops a detail whose ${what} straddles the detail cut, also after a path shrinks the text`, () => {
      const [a, b] = [id(), id()];
      const t = derive([
        init(),
        use(1, 'm1', 'Bash', { command: straddle(MAX_DETAIL_CHARS, secret) }, a),
        use(2, 'm2', 'Bash', { command: `/Users/${'y'.repeat(1900)} ${secret} tail` }, b),
        end(3),
      ], WORK, [HOME], secrets);
      noFragment(t, secret);
      expect(t.cut.redacted).toBe(2);
    });

    it(`drops a path whose ${what} straddles the path cut, or sits in a segment normalising removes`, () => {
      const [a, b] = [id(), id()];
      const t = derive([
        init(),
        use(1, 'm1', 'Read', { file_path: `ugas/${'d'.repeat(240 - 18)}/${secret}.yaml` }, a),
        use(2, 'm2', 'Read', { file_path: `ugas/${secret}/../a.yaml` }, b),
        end(3),
      ], WORK, [HOME], secrets);
      noFragment(t, secret);
      expect(t.cut.redacted).toBe(2);
    });

    it(`drops a tool name whose ${what} straddles the name cut`, () => {
      const t = derive([init(), use(1, 'm1', `${'x'.repeat(51)}.${secret}`, {}, id()), end(3)], WORK, [HOME], secrets);
      noFragment(t, secret);
      expect(tools(t)[0].tool).toBe('unknown');
      expect(t.cut.redacted).toBe(1);
    });
  }

  it('drops a detail or a preview too long to check, whole, and counts it', () => {
    const w = id();
    const big = 'c'.repeat(1024 * 1024 + 1);
    const t = derive([init(), use(1, 'm1', 'Bash', { command: big }, id()), use(2, 'm2', 'Write', { file_path: 'ugas/big.yaml', content: big }, w), res(3, w), end(4)]);
    expect(tools(t)[0].detail).toBe('[not shown: too long to check]');
    expect(t.cut.redacted).toBe(1);
    expect(t.previews).toHaveLength(0);
    expect(tools(t)[1].preview_cut).toBe(true);
  });
});
