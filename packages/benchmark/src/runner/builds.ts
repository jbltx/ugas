import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { PackageBuild, RunBuilds } from '../result.ts';
import { REPO_ROOT } from './workdir.ts';

export const SPEC_COMMIT_ENV = 'UGAS_BENCH_SPEC_COMMIT';
export const RUNTIME_COMMIT_ENV = 'UGAS_BENCH_RUNTIME_COMMIT';
const COMMIT = /^[0-9a-f]{40}$/;

type Lock = { importers?: Record<string, { dependencies?: Record<string, { version?: unknown }> }>; packages?: Record<string, { resolution?: Record<string, unknown> }> };

/** The build of `name` as the lockfile records it for the root importer; null when the lockfile does not name it. */
export function lockedBuild(lock: Lock, name: string): PackageBuild | null {
  const version = lock.importers?.['.']?.dependencies?.[name]?.version;
  if (typeof version !== 'string') return null;
  // The exact key first, so a local path such as `file:../spec(1).tgz` stays whole; then without the
  // peer suffixes a version such as `1.0.0(peer@1)` carries and the `packages` key leaves out.
  const entry = lock.packages?.[`${name}@${version}`] ?? lock.packages?.[`${name}@${version.replace(/\(.*$/, '')}`];
  const resolution = entry?.resolution ?? {};
  const integrity = typeof resolution.integrity === 'string' ? resolution.integrity : null;
  // A registry package has only an integrity; a local tarball or folder has a `tarball` or `directory` field, or a `file:` version.
  const tarball = version.startsWith('file:') || typeof resolution.tarball === 'string' && !/^https?:/.test(resolution.tarball) || typeof resolution.directory === 'string';
  return { integrity, tarball };
}

/** A commit from the environment: absent when unset or empty; an error when not 40 lowercase hex characters. */
export function envCommit(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = env[key];
  if (value === undefined || value === '') return undefined;
  if (!COMMIT.test(value)) throw new Error(`${key} must be a full git commit, 40 lowercase hex characters`);
  return value;
}

/**
 * The spec and runtime builds the runs use: integrity and tarball from the lockfile, the commit from
 * `UGAS_BENCH_SPEC_COMMIT` / `UGAS_BENCH_RUNTIME_COMMIT`. A warning for each tarball build with no commit,
 * since a tarball does not carry the commit it was built from. Throws on an invalid commit.
 */
export function readBuilds(lockText: string, env: NodeJS.ProcessEnv): { builds: RunBuilds; warnings: string[] } {
  const lock = (parse(lockText) ?? {}) as Lock;
  const warnings: string[] = [];
  const one = (name: string, key: string): PackageBuild | null => {
    const commit = envCommit(env, key);
    const build = lockedBuild(lock, name);
    if (build === null) return null;
    if (build.tarball && commit === undefined) warnings.push(`${name} is installed from a local tarball and ${key} is not set: its runs record no commit for that build`);
    return commit === undefined ? build : { ...build, commit };
  };
  return { builds: { spec: one('@ugas/spec', SPEC_COMMIT_ENV), runtime: one('@ugas/runtime', RUNTIME_COMMIT_ENV) }, warnings };
}

/** `readBuilds` on this checkout's `pnpm-lock.yaml`. */
export const checkoutBuilds = (env: NodeJS.ProcessEnv = process.env) => readBuilds(readFileSync(join(REPO_ROOT, 'pnpm-lock.yaml'), 'utf8'), env);
