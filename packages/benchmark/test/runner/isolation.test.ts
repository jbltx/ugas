import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultRunsRoot, gitWorkTree, IsolationError, isInside, prepareWorkdir, REPO_ROOT } from '../../src/runner/workdir.ts';
import { tmp } from './helpers.ts';

describe('work directory isolation', () => {
  it('refuses a directory below a Claude Code instruction, settings or MCP file', () => {
    for (const name of ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.claude', '.mcp.json']) {
      const top = tmp();
      if (name === '.claude') mkdirSync(join(top, name)); else writeFileSync(join(top, name), 'x\n');
      expect(() => prepareWorkdir(join(top, 'a', 'b', 'work')), name).toThrow(new RegExp(`below ${join(top, name).replace(/[.]/g, '\\.')}`));
      expect(existsSync(join(top, 'a'))).toBe(false);
    }
    expect(prepareWorkdir(join(tmp(), 'work'))).toBeTruthy();
  });

  it('refuses a directory inside this repository', () => {
    expect(() => prepareWorkdir(join(REPO_ROOT, 'results', 'nope'))).toThrow(IsolationError);
    expect(() => prepareWorkdir(join(REPO_ROOT, 'results', 'nope'))).toThrow(/inside this repository/);
  });

  it('refuses a directory inside any git working tree', () => {
    const repo = tmp();
    mkdirSync(join(repo, '.git'));
    expect(() => prepareWorkdir(join(repo, 'a', 'b'))).toThrow(/inside the git working tree/);
    expect(gitWorkTree(join(repo, 'a'))).toBe(repo);
  });

  it('refuses a directory that already exists, empty or not', () => {
    const dir = tmp();
    expect(() => prepareWorkdir(dir)).toThrow(/already exists/);
    writeFileSync(join(dir, 'x'), '');
    expect(() => prepareWorkdir(dir)).toThrow(/already exists/);
  });

  it('accepts and creates an empty directory outside any checkout', () => {
    const dir = join(tmp(), 'new');
    expect(prepareWorkdir(dir)).toBe(dir);
  });

  it('defaults the runs root outside this repository', () => {
    expect(isInside(defaultRunsRoot(), REPO_ROOT)).toBe(false);
  });
});
