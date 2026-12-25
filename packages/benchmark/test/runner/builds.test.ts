import { describe, expect, it } from 'vitest';
import { emptyRunInfo, RESULT_FORMAT, validateResult, type ResultRecord, type RunBuilds } from '../../src/result.ts';
import { checkoutBuilds, envCommit, readBuilds, RUNTIME_COMMIT_ENV, SPEC_COMMIT_ENV } from '../../src/runner/builds.ts';
import { configId } from '../../src/site/model.ts';

const SPEC_SHA = 'sha512-spec==';
const RT_SHA = 'sha512-runtime==';
const COMMIT = 'a'.repeat(40);

const registryLock = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      '@ugas/runtime':
        specifier: 'catalog:'
        version: 0.14.0
      '@ugas/spec':
        specifier: 'catalog:'
        version: 1.0.0-draft.35
packages:
  '@ugas/runtime@0.14.0':
    resolution: {integrity: ${RT_SHA}}
  '@ugas/spec@1.0.0-draft.35':
    resolution: {integrity: ${SPEC_SHA}}
`;

const tarballLock = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      '@ugas/runtime':
        specifier: 0.14.0
        version: 0.14.0
      '@ugas/spec':
        specifier: file:../spec.tgz
        version: file:../spec.tgz
packages:
  '@ugas/runtime@0.14.0':
    resolution: {integrity: ${RT_SHA}}
  '@ugas/spec@file:../spec.tgz':
    resolution: {integrity: ${SPEC_SHA}, tarball: file:../spec.tgz}
    version: 1.0.0-draft.36
`;

describe('run builds', () => {
  it('reads the integrity from the lockfile and marks registry builds', () => {
    const { builds, warnings } = readBuilds(registryLock, {});
    expect(builds).toEqual({ spec: { integrity: SPEC_SHA, tarball: false }, runtime: { integrity: RT_SHA, tarball: false } });
    expect(warnings).toEqual([]);
  });

  it('reads this checkout lockfile', () => {
    const { builds } = checkoutBuilds({});
    expect(builds.spec?.integrity).toMatch(/^sha512-/);
    expect(builds.runtime?.integrity).toMatch(/^sha512-/);
  });

  it('marks a local tarball and warns when it has no commit', () => {
    const { builds, warnings } = readBuilds(tarballLock, {});
    expect(builds.spec).toEqual({ integrity: SPEC_SHA, tarball: true });
    expect(builds.runtime?.tarball).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('@ugas/spec');
    expect(warnings[0]).toContain(SPEC_COMMIT_ENV);
  });

  it('copies a valid commit in and then does not warn', () => {
    const { builds, warnings } = readBuilds(tarballLock, { [SPEC_COMMIT_ENV]: COMMIT, [RUNTIME_COMMIT_ENV]: 'b'.repeat(40) });
    expect(builds.spec?.commit).toBe(COMMIT);
    expect(builds.runtime?.commit).toBe('b'.repeat(40));
    expect(warnings).toEqual([]);
  });

  it('finds a local key that holds parentheses', () => {
    const lock = tarballLock.replaceAll('file:../spec.tgz', 'file:../spec(1).tgz');
    expect(readBuilds(lock, {}).builds.spec).toEqual({ integrity: SPEC_SHA, tarball: true });
  });

  it('refuses a commit that is not 40 lowercase hex characters', () => {
    for (const bad of ['abc', 'A'.repeat(40), `${'a'.repeat(39)}g`, 'a'.repeat(41)]) {
      expect(() => envCommit({ [SPEC_COMMIT_ENV]: bad }, SPEC_COMMIT_ENV)).toThrow(SPEC_COMMIT_ENV);
    }
    expect(envCommit({}, SPEC_COMMIT_ENV)).toBeUndefined();
    expect(envCommit({ [SPEC_COMMIT_ENV]: '' }, SPEC_COMMIT_ENV)).toBeUndefined();
  });
});

function record(builds?: RunBuilds): ResultRecord {
  return {
    format: RESULT_FORMAT, task: 't', solution: 'reference', spec: '1.0.0-draft.35', runtime: { name: '@ugas/runtime', version: '0.14.0' } as ResultRecord['runtime'],
    run: { ...emptyRunInfo(), model: 'm', ...(builds ? { builds } : {}) },
    grade: { pass: false, stages: { files: { status: 'fail', failures: ['x'] }, schema: { status: 'not_run', failures: [] }, references: { status: 'not_run', failures: [] }, entities: { status: 'not_run', failures: [] }, behaviour: { status: 'not_run', failures: [] } }, scenarios: [] },
  };
}

describe('run builds in the record and the site', () => {
  it('fits the record schema', () => {
    const plain = (b: RunBuilds) => ({ ...record(b), runtime: null });
    expect(validateResult(plain(readBuilds(tarballLock, { [SPEC_COMMIT_ENV]: COMMIT }).builds) as unknown)).toBe(true);
    expect(validateResult(plain({ spec: { integrity: null, tarball: true, commit: 'nope' }, runtime: null }) as unknown)).toBe(false);
  });

  it('keeps the configuration key of a registry run and moves a tarball run apart', () => {
    const old = configId(record());
    expect(configId(record(readBuilds(registryLock, {}).builds))).toBe(old);
    const tarball = configId(record(readBuilds(tarballLock, {}).builds));
    expect(tarball).not.toBe(old);
    const otherBuild = readBuilds(tarballLock.replace(`${SPEC_SHA}, tarball`, 'sha512-other==, tarball'), {}).builds;
    expect(configId(record(otherBuild))).not.toBe(tarball);
  });

  it('keys local directory builds apart by commit when they record no integrity', () => {
    const dir = (commit?: string) => configId(record({ spec: { integrity: null, tarball: true, ...(commit ? { commit } : {}) }, runtime: null }));
    expect(dir(COMMIT)).not.toBe(dir('b'.repeat(40)));
    expect(dir()).not.toBe(configId(record()));
  });
});
