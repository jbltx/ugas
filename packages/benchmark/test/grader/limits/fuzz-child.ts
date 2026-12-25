// Prints, as JSON, what `loadYaml` gives for every text of the seeded corpus. Run by the limit tests
// with a small and a default stack: the answers must be the same, and the last net must never fire.
import { loadYaml } from '../../../src/grader/yaml.ts';
import { corpus } from './fuzz.ts';

const [seed, count] = process.argv.slice(2).map(Number) as [number, number];
process.stdout.write(JSON.stringify(corpus(seed, count).map((t) => {
  const r = loadYaml(t);
  return r.ok ? 'ok' : r.limit ?? `error`;
})));
