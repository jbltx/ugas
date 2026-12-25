/*
 * Adapter for the ugas-js grading API (`gradeScenarioDir` from `@ugas/runtime/node`,
 * `runtimeInfo` from `@ugas/runtime`), installed from npm.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { VERSION } from '@ugas/spec';
import { runtimeInfo } from '@ugas/runtime';
import { gradeScenarioDir } from '@ugas/runtime/node';
import type { ScenarioPlayer } from '../player.ts';
import type { RuntimeInfo, ScenarioResult } from '../result.ts';

export type { GradeError, GradeErrorCode } from '@ugas/runtime';
export type { RefusedGrant } from '../result.ts';

const PACKAGE = '@ugas/runtime';

/** The commit the package was published from, when its package.json records one. */
function gitHead(): string | null {
  const manifest = JSON.parse(readFileSync(createRequire(import.meta.url).resolve(`${PACKAGE}/package.json`), 'utf8')) as { gitHead?: unknown };
  return typeof manifest.gitHead === 'string' ? manifest.gitHead : null;
}

/** Throws when the runtime runs another spec version than this repo, since a result must name one spec version. */
export async function loadUgasJsPlayer(): Promise<ScenarioPlayer> {
  const { name, version, spec } = runtimeInfo();
  if (spec !== VERSION) {
    throw new Error(`${PACKAGE} ${version} runs @ugas/spec ${spec}, but this benchmark grades ${VERSION}; align the catalog versions`);
  }
  const info: RuntimeInfo = { name, version, commit: gitHead(), dirty: null };
  return {
    info: () => ({ ...info }),
    // Stored as given, never rewritten.
    play: (dataDir, scenario, calculations) =>
      gradeScenarioDir(dataDir, scenario, calculations ? { trace: true, calculations } : { trace: true }) as unknown as ScenarioResult,
  };
}
