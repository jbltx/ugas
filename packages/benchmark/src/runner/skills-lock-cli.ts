// pnpm bench:skills --check <dir> [--lock <file>]
// pnpm bench:skills --write <dir> --repository <owner/name> --tag <tag> --commit <sha> --path <path> [--lock <file>] [--force]
// --check compares a skills directory with the lock: the same names and the same runner hashes.
// --write writes the lock from a directory, for when the pin moves; it never replaces an existing
// lock without --force. No network and no git: the operator obtains the directory (see the README).
// Exit 0 on a match or a written lock, 1 on a difference or refusal, 2 on usage.
import { resolve } from 'node:path';
import { userPathProblem } from './user-paths.ts';
import { checkSkillsDir, loadSkillsLock, lockText, pathExists, publishLock, SKILLS_LOCK_FILE } from './skills-lock.ts';

const USAGE = `usage:
  pnpm bench:skills --check <dir> [--lock <file>]
  pnpm bench:skills --write <dir> --repository <owner/name> --tag <tag> --commit <sha> --path <path> [--lock <file>] [--force]`;

const VALUE = new Set(['--check', '--write', '--repository', '--tag', '--commit', '--path', '--lock']);
const args = process.argv.slice(2);
const opt: Record<string, string> = {};
let force = false;
function usage(text: string): never {
  process.stderr.write(`${text}\n${USAGE}\n`);
  process.exit(2);
}
for (let i = 0; i < args.length; i += 1) {
  const a = args[i]!;
  if (a === '--force') force = true;
  else if (VALUE.has(a)) {
    const v = args[++i];
    if (v === undefined || v.startsWith('--')) usage(`${a} needs a value`);
    opt[a] = v;
  } else usage(`unknown argument ${a}`);
}
// Before any path is used: one with ".." after a symlink names one place to the text and another to the kernel.
for (const f of ['--lock', '--check', '--write']) {
  const problem = opt[f] === undefined ? null : userPathProblem(f, opt[f]);
  if (problem !== null) usage(problem);
}
function fail(text: string): never {
  process.stderr.write(`${text}\n`);
  process.exit(1);
}

const lockPath = resolve(opt['--lock'] ?? SKILLS_LOCK_FILE);
if ((opt['--check'] === undefined) === (opt['--write'] === undefined)) usage('give exactly one of --check and --write');

if (opt['--check'] !== undefined) {
  for (const f of ['--repository', '--tag', '--commit', '--path']) if (opt[f] !== undefined) usage(`${f} goes with --write only`);
  if (force) usage('--force goes with --write only');
  const dir = resolve(opt['--check']);
  let loaded;
  try { loaded = loadSkillsLock(lockPath); } catch (e) { fail(`cannot read ${lockPath}: ${(e as Error).message}`); }
  const { skills, problems } = checkSkillsDir(dir, loaded.lock);
  if (problems.length > 0) {
    for (const p of problems) process.stderr.write(`FAIL ${p}\n`);
    fail(`${dir} does not match ${lockPath}`);
  }
  const s = loaded.lock.source;
  process.stdout.write(`PASS ${skills!.map((k) => k.name).join(', ')}\n${dir} matches ${s.repository} ${s.tag} (${s.commit}) ${s.path}; lock sha256 ${loaded.sha256}\n`);
  process.exit(0);
}

const missing = ['--repository', '--tag', '--commit', '--path'].filter((f) => opt[f] === undefined);
if (missing.length > 0) usage(`--write needs ${missing.join(', ')}`);
const dir = resolve(opt['--write']!);
let text: string;
try {
  text = lockText(dir, { repository: opt['--repository']!, tag: opt['--tag']!, commit: opt['--commit']!, path: opt['--path']! });
} catch (e) { fail(`not written: ${(e as Error).message}`); }
if (pathExists(lockPath) && !force) fail(`not written: ${lockPath} exists; pass --force to replace it`);
// The check above only refuses early; publishLock is the guarantee, also against a lock created meanwhile.
try { publishLock(lockPath, text, force); } catch (e) { fail(`not written: ${(e as Error).message}`); }
process.stdout.write(`wrote ${lockPath}\n`);
