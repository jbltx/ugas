// A driver that makes no model call. It copies a solution root to `<workdir>/ugas/`,
// as an agent that wrote exactly those files would have: a seeded pack (repair or project task) is
// replaced, so a file the solution does not hold is gone.
import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentDriver, AgentRunInfo, AgentRunRequest } from './types.ts';

export class FakeDriver implements AgentDriver {
  readonly name = 'fake';
  readonly callsModel = false;
  readonly permissions = null;
  private readonly solutionRoot: string;
  constructor(solutionRoot: string) {
    this.solutionRoot = solutionRoot;
  }

  async version(): Promise<string> {
    return '0.0.0';
  }

  async run({ workdir }: AgentRunRequest): Promise<AgentRunInfo> {
    const start = performance.now();
    rmSync(join(workdir, 'ugas'), { recursive: true, force: true });
    cpSync(this.solutionRoot, join(workdir, 'ugas'), { recursive: true, filter: (src) => !src.endsWith('break.json') });
    return {
      model: 'fake', effort: null, tokens: null, cost_usd: null, wall_time_s: (performance.now() - start) / 1000,
      turns: null, exit: 'ok', error: null, transcript: null, touchedPaths: null, unverifiedAccess: [],
    };
  }
}
