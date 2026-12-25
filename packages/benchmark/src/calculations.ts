/*
 * Execution Calculations the benchmark registers as the engine side (§9.5, §15.5). A task lists the
 * names it needs in `task.json` `calculations`; its brief states each one's name and contract, and
 * the agent's data calls it by `executions[].calculatorClass`. Only the names reach the result
 * (`replay.options.calculations`).
 */
import type { ExecutionCalculation } from '@ugas/runtime';

/**
 * `ExecCalc_ShieldAbsorb`: damage equal to the source's `Power`, taken from the target's `Shield`
 * first and the rest from its `Health`. Both captured at execution. Returns
 * `Add Shield -absorbed` then `Add Health -(Power - absorbed)`, where
 * `absorbed = min(max(Shield, 0), max(Power, 0))`.
 */
const shieldAbsorb: ExecutionCalculation = {
  sourceCaptures: [{ attribute: 'Power', captureTime: 'OnExecution' }],
  targetCaptures: [{ attribute: 'Shield', captureTime: 'OnExecution' }],
  execute(source, target) {
    const damage = Math.max(source.get('Power'), 0);
    const absorbed = Math.min(Math.max(target.get('Shield'), 0), damage);
    return [
      { attribute: 'Shield', operation: 'Add', magnitude: -absorbed },
      { attribute: 'Health', operation: 'Add', magnitude: -(damage - absorbed) },
    ];
  },
};

export const CALCULATIONS: Readonly<Record<string, ExecutionCalculation>> = Object.freeze({
  ExecCalc_ShieldAbsorb: shieldAbsorb,
});

/** The calculations a task names, or `undefined` when it names none. Throws on an unknown name. */
export function calculationsFor(names: readonly string[] | undefined): Readonly<Record<string, ExecutionCalculation>> | undefined {
  if (!names || names.length === 0) return undefined;
  const picked: Record<string, ExecutionCalculation> = {};
  for (const name of names) {
    const calc = Object.hasOwn(CALCULATIONS, name) ? CALCULATIONS[name] : undefined;
    if (!calc) throw new Error(`unknown calculation "${name}"; known: ${Object.keys(CALCULATIONS).sort().join(', ')}`);
    picked[name] = calc;
  }
  return picked;
}
