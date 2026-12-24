// Plays a behaviour fixture of model `rng` (README "Model `rng` (§9.5.1)") on DeterministicRng.
// Fixture plumbing only: argument defaults, the output log, the derived seeds (`derive`, §9.5.1),
// named checkpoints, error strings.
import { DeterministicRng, RngError, type RngState } from '../src/gc/rng.ts';
import type { Json } from '../src/scenario/types.ts';
import type { BehaviorFixture, BehaviorObservation } from './adapter.ts';

const ERRORS: Record<string, string> = {
  'invalid-range': 'invalid integer range',
  'rng-budget': 'RNG work budget exhausted',
};

export function runRngFixture(f: BehaviorFixture): BehaviorObservation[] {
  const init = f.initial ?? {};
  const rng = new DeterministicRng((init.seed as string | undefined) ?? '42', (init.sub as number | undefined) ?? 54);
  const output: Json[] = [];
  const saved = new Map<string, RngState>();
  const derived: string[] = []; // every derived seed taken, in draw order; `restore` keeps them
  return f.steps.map(({ op, args = {} }) => {
    let error: string | null = null;
    try {
      if (op === 'next') {
        const kind = (args.kind as string | undefined) ?? 'raw';
        if (kind === 'raw') output.push(rng.next());
        else if (kind === 'float') output.push(rng.nextFloat());
        else if (kind === 'int') output.push(rng.nextInt((args.minimum as number | undefined) ?? 0, (args.maximum as number | undefined) ?? 1));
        else throw new Error(`unknown RNG kind ${kind}`);
      } else if (op === 'derive') derived.push(rng.deriveSeed());
      else if (op === 'save') saved.set(args.name as string, rng.save());
      else if (op === 'restore') {
        const s = saved.get(args.name as string);
        if (!s) error = 'unknown RNG checkpoint';
        else rng.restore(s);
      } else if (op !== 'observe') throw new Error(`unknown rng operation ${op}`);
    } catch (e) {
      const mapped = e instanceof RngError ? ERRORS[e.code] : undefined;
      if (!mapped) throw e;
      error = mapped;
    }
    return { error, output: [...output], draws: rng.draws, derived: [...derived], state: rng.state, increment: rng.increment };
  });
}
