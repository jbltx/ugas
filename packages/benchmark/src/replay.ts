import { canonical, child, typedChild, writeOutputs, type CanonicalPath, type Output } from './outputs.ts';
import { stableStringify, type ScenarioResult } from './result.ts';

/**
 * The replay files for `scenarios`: `<dir>/<scenario-id>.json`, the file the ugas-js viewer's replay
 * page loads, holding the result object as graded. `dir` is already canonical; each file name is
 * appended to it as one plain component. The label is the typed directory plus the name, unnormalised,
 * and is the path opened after publication, so a label that does not reach the written file fails the write. Throws when a scenario id cannot be a file name.
 */
export function replayOutputs(dir: CanonicalPath, scenarios: ScenarioResult[], label: string = dir): Output[] {
  return scenarios.map((s) => {
    if (!/^[A-Za-z0-9._-]+$/.test(s.scenario) || s.scenario.startsWith('.')) throw new Error(`scenario id ${JSON.stringify(s.scenario)} cannot be a file name`);
    const name = `${s.scenario}.json`;
    const typed = typedChild(label, name);
    return { path: child(dir, name), label: typed, typed, text: stableStringify(s) };
  });
}

/** Resolve `dir` once, then write the replay files, refusing before writing anything when one exists or two collide. Returns the paths. */
export function writeReplays(dir: string, scenarios: ScenarioResult[]): string[] {
  const c = canonical(dir);
  if (c.kind !== 'missing' && c.kind !== 'directory') throw new Error(`${dir} is not a directory`);
  const outputs = replayOutputs(c.path, scenarios, dir);
  writeOutputs(outputs, [c.path], { dirs: outputs.length === 0 ? [] : [{ path: c.path, typed: dir }] });
  return outputs.map((o) => o.path);
}
