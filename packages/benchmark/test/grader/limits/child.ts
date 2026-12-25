// Prints, as JSON, what `loadYaml` and `loadYamlUnguarded` give for every limit case. Run by the limit
// tests with a small and a default stack: the answers must be the same.
import { loadYaml, loadYamlUnguarded } from '../../../src/grader/yaml.ts';
import { LIMIT_CASES, WITHIN_CASES } from './cases.ts';

const out = [...LIMIT_CASES, ...WITHIN_CASES].map(([name, text]) => {
  let unguarded: unknown;
  try { unguarded = loadYamlUnguarded(text); } catch (e) { unguarded = `threw ${(e as Error).name}`; }
  return { name, guarded: loadYaml(text), unguarded };
});
process.stdout.write(JSON.stringify(out));
