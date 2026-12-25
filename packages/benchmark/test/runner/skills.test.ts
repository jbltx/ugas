import { mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hashSkill, installSkills, listSkills, skillProblems } from '../../src/runner/skills.ts';
import { fakeSkills, tmp } from './helpers.ts';

describe('skills copy', () => {
  it('copies each skill without tests, evals, caches and dot files', () => {
    const src = fakeSkills();
    expect(listSkills(src)).toEqual(['ugas-author']);
    const work = tmp();
    installSkills(src, work);
    const dest = join(work, '.claude', 'skills', 'ugas-author');
    expect(readdirSync(join(work, '.claude', 'skills'))).toEqual(['ugas-author']);
    expect(readdirSync(dest).sort()).toEqual(['SKILL.md', 'scripts']);
    expect(readdirSync(join(dest, 'scripts'))).toEqual(['validate.py']);
  });

  it('gives a stable hash across two copies and a new one when a file changes', () => {
    const src = fakeSkills();
    const [a] = installSkills(src, tmp());
    const [b] = installSkills(src, tmp());
    expect(a!.sha256).toBe(b!.sha256);
    expect(hashSkill(join(src, 'ugas-author'))).toBe(a!.sha256);
    writeFileSync(join(src, 'ugas-author', 'tests', 'test_x.py'), 'changed\n');
    expect(installSkills(src, tmp())[0]!.sha256).toBe(a!.sha256);
    writeFileSync(join(src, 'ugas-author', 'scripts', 'validate.py'), 'print("changed")\n');
    expect(installSkills(src, tmp())[0]!.sha256).not.toBe(a!.sha256);
  });

  it('refuses a directory with no skill', () => {
    expect(() => installSkills(tmp(), tmp())).toThrow(/holds no skill/);
  });

  const cases: Array<[string, (skill: string, dir: string) => void, RegExp]> = [
    ['a symlinked SKILL.md', (s) => { writeFileSync(join(s, 'real.md'), 'x\n'); symlinkSync(join(s, 'real.md'), join(s, 'SKILL.md.tmp')); }, /SKILL.md: symlink/],
    ['a symlink inside the skill', (s) => symlinkSync(join(s, 'scripts', 'validate.py'), join(s, 'scripts', 'link.py')), /scripts\/link.py: symlink/],
    ['a SKILL.md that is a folder', (s) => mkdirSync(join(s, 'SKILL.md.tmp')), /SKILL.md: not a regular file/],
    ['an empty SKILL.md', (s) => writeFileSync(join(s, 'SKILL.md.tmp'), ''), /SKILL.md: empty/],
    ['a symlinked skill folder', (s, d) => symlinkSync(s, join(d, 'other')), /other: symlink/],
  ];
  for (const [name, make, why] of cases) {
    it(`refuses ${name} before copying anything`, () => {
      const src = fakeSkills();
      const skill = join(src, 'ugas-author');
      make(skill, src);
      // Replace SKILL.md by the prepared entry, if the case made one.
      if (readdirSync(skill).includes('SKILL.md.tmp')) renameReplace(skill);
      expect(skillProblems(src).join('; ')).toMatch(why);
      const work = tmp();
      expect(() => installSkills(src, work)).toThrow(why);
      expect(readdirSync(work)).toEqual([]);
    });
  }
});

function renameReplace(skill: string): void {
  rmSync(join(skill, 'SKILL.md'));
  renameSync(join(skill, 'SKILL.md.tmp'), join(skill, 'SKILL.md'));
}
