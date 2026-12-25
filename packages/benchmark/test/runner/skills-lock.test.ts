import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hashSkill, MAX_SKILL_FILE, readRegular } from '../../src/runner/skills.ts';
import { checkSkillsDir, compareSkills, hashSkills, loadSkillsLock, lockText, parseSkillsLock, publishLock, SKILLS_LOCK_FILE } from '../../src/runner/skills-lock.ts';
import { REPO_ROOT } from '../../src/runner/workdir.ts';
import { fakeSkills, tmp } from './helpers.ts';

const source = { repository: 'jbltx/ugas', tag: '1.0.0-draft.17', commit: 'f'.repeat(40), path: '.claude/skills' };
const CLI = join(REPO_ROOT, 'src', 'runner', 'skills-lock-cli.ts');
const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

describe('skills lock', () => {
  it('the repository lock fits its schema and names the pinned source', () => {
    const { lock, sha256 } = loadSkillsLock();
    expect(lock.source.repository).toBe('jbltx/ugas');
    expect(lock.source.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(lock.skills.length).toBeGreaterThan(0);
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hashes the lock over LF content, whatever the line endings', () => {
    const text = readFileSync(SKILLS_LOCK_FILE, 'utf8');
    expect(parseSkillsLock(text.replace(/\n/g, '\r\n')).sha256).toBe(parseSkillsLock(text).sha256);
  });

  it('refuses a lock that does not fit the schema or is unsorted', () => {
    const good = JSON.parse(lockText(fakeSkills(), source));
    expect(() => parseSkillsLock(JSON.stringify({ ...good, extra: 1 }))).toThrow(/schema/);
    expect(() => parseSkillsLock(JSON.stringify({ ...good, source: { ...source, commit: 'abc' } }))).toThrow(/schema/);
    expect(() => parseSkillsLock(JSON.stringify({ ...good, skills: [good.skills[0], good.skills[0]] }))).toThrow(/unique and sorted/);
    expect(() => parseSkillsLock('{')).toThrow(/not JSON/);
  });

  it('uses the runner hash, so a lock written from a folder matches it', () => {
    const dir = fakeSkills();
    const { lock } = parseSkillsLock(lockText(dir, source));
    expect(lock.skills).toEqual([{ name: 'ugas-author', sha256: hashSkill(join(dir, 'ugas-author')) }]);
    expect(checkSkillsDir(dir, lock)).toEqual({ skills: lock.skills, problems: [] });
  });

  it('lists missing, extra and different skills', () => {
    const lock = { format: 'ugas-benchmark/skills-lock@1' as const, source, skills: [{ name: 'a', sha256: '1'.repeat(64) }, { name: 'b', sha256: '2'.repeat(64) }] };
    expect(compareSkills([{ name: 'b', sha256: '3'.repeat(64) }, { name: 'c', sha256: '4'.repeat(64) }], lock)).toEqual([
      'a: missing', `b: sha256 ${'3'.repeat(64)}, lock has ${'2'.repeat(64)}`, 'c: not in the lock',
    ]);
  });

  it('reports a changed byte, an unreadable directory and a FIFO without hanging', () => {
    const dir = fakeSkills();
    const { lock } = parseSkillsLock(lockText(dir, source));
    writeFileSync(join(dir, 'ugas-author', 'scripts', 'validate.py'), 'print("ok!")\n');
    expect(checkSkillsDir(dir, lock).problems).toEqual([expect.stringMatching(/^ugas-author: sha256 /)]);
    expect(checkSkillsDir(join(dir, 'nope'), lock).skills).toBeNull();
    spawnSync('mkfifo', [join(dir, 'ugas-author', 'scripts', 'pipe')]);
    expect(checkSkillsDir(dir, lock).problems.join()).toMatch(/special file/);
    rmSync(join(dir, 'ugas-author', 'scripts', 'pipe'));
    expect(() => readRegular(join(dir, 'ugas-author'), 10)).toThrow();
  });

  it('refuses a skill file over the size limit', () => {
    const dir = fakeSkills();
    writeFileSync(join(dir, 'ugas-author', 'big.bin'), Buffer.alloc(MAX_SKILL_FILE + 1));
    expect(() => hashSkills(dir)).toThrow(/more than/);
  });
});

describe('pnpm bench:skills', () => {
  it('writes a lock, refuses to replace it without --force, and checks a directory', () => {
    const dir = fakeSkills();
    const lock = join(tmp(), 'skills.lock.json');
    const write = ['--write', dir, '--repository', source.repository, '--tag', source.tag, '--commit', source.commit, '--path', source.path, '--lock', lock];
    expect(cli(...write).status).toBe(0);
    const first = readFileSync(lock, 'utf8');
    const again = cli(...write);
    expect(again.status).toBe(1);
    expect(again.stderr).toMatch(/exists; pass --force/);
    expect(readFileSync(lock, 'utf8')).toBe(first);
    expect(cli(...write, '--force').status).toBe(0);

    const ok = cli('--check', dir, '--lock', lock);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toMatch(/PASS ugas-author/);

    mkdirSync(join(dir, 'other'));
    writeFileSync(join(dir, 'other', 'SKILL.md'), 'x\n');
    const bad = cli('--check', dir, '--lock', lock);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/FAIL other: not in the lock/);
  });

  it('refuses bad usage with exit 2 and writes nothing', () => {
    const lock = join(tmp(), 'skills.lock.json');
    expect(cli().status).toBe(2);
    expect(cli('--write', fakeSkills(), '--lock', lock).status).toBe(2);
    expect(cli('--check', fakeSkills(), '--tag', 'x').status).toBe(2);
    expect(() => readFileSync(lock)).toThrow();
  });

  it('publishes a new lock without replacing a file created meanwhile, and replaces atomically only with force', () => {
    const lock = join(tmp(), 'skills.lock.json');
    // Another writer created the lock after any existence check: without force it must stay.
    writeFileSync(lock, 'theirs\n');
    expect(() => publishLock(lock, 'mine\n', false)).toThrow(/exists/);
    expect(readFileSync(lock, 'utf8')).toBe('theirs\n');
    publishLock(lock, 'mine\n', true);
    expect(readFileSync(lock, 'utf8')).toBe('mine\n');
    const fresh = join(tmp(), 'new.lock.json');
    publishLock(fresh, 'new\n', false);
    expect(readFileSync(fresh, 'utf8')).toBe('new\n');
  });
});
