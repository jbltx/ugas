// The §14 proof on the example games: save at an observation point, write the save as JSON text,
// load it back, continue; the continued run equals a run that never saved.
//
// Two things are not saved, on purpose, and the reference run accounts for them:
// - In-progress activations (§14.2): restored grants are inactive. At a point where an ability is
//   mid-cast, the reference run cancels it at that instant (CancelAbility, §8.6); everything it
//   committed (cost, cooldown) stays, as in the save.
// - Raw input: held keys are the host's and stay set, but a load is a change of GC for every
//   player (§14.6, §11.9): a held key stays off until released. The run releases and presses
//   again each key held at the save, in the instant of the load.
// The effect events after the save are compared too, handles included (those of ordinary records
// and of later applications are the same; a generated effect's are the runtime's own).
// The `effects` list is compared as a set: its order is the order instances became active, and the
// generated effects (`<OwnedTags>`, a region's GrantedTags) are regenerated after the saved records
// (§14.4 step 4).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { createHeadlessHost, createWorld, parseScript, type PlaytestStep, type Snapshot } from '../src/index.ts';
import { loadGameDir } from '../src/node/index.ts';

const games = fileURLToPath(new URL('../../../games/', import.meta.url));
const cases = [
  ['duel', 'strike'],
  ['arena', 'walk-into-lava'],
  ['arena', 'cast-fireball'],
] as const;

type Host = ReturnType<typeof createHeadlessHost>;

function setup(game: string, script: string) {
  const { game: data, issues } = loadGameDir(`${games}${game}`);
  expect(issues).toEqual([]);
  const steps = parseScript(JSON.parse(readFileSync(`${games}${game}/playtests/${script}.json`, 'utf8'))).steps;
  return { host: () => createHeadlessHost(createWorld(data)), steps };
}

async function run(host: Host, steps: readonly PlaytestStep[], out: Record<string, Snapshot>): Promise<void> {
  for (const step of steps) {
    if ('set' in step) for (const [k, v] of Object.entries(step.set)) host.set(k, v);
    else if ('advance' in step) await host.advance(step.advance);
    else if ('observe' in step) out[step.observe] = host.snapshot();
  }
}

/** The snapshot with `effects` as a sorted list (see the header). */
const norm = (s: Snapshot) => JSON.parse(JSON.stringify({ ...s, instances: s.instances.map((i) => ({ ...i, effects: [...i.effects].sort() })) }));

/** What §14 persists, read from the controllers (the world's snapshot is cached until the next change). */
const persisted = (host: Host) => host.snapshot().instances.map((i) => {
  const gc = host.world.controller(i.id);
  return {
    id: i.id, position: i.position,
    attributes: Object.fromEntries(gc.attributeNames.map((a) => [a, [gc.baseValue(a), gc.currentValue(a)]])),
    tags: [...gc.explicitTags()].sort(), effects: gc.activeEffects().map((e) => e.effect).sort(), abilities: gc.grantedAbilities(),
  };
});

/** Each instance's effect events from index `from` on; a generated effect's handle is the runtime's own and is left out. */
const ids = (host: Host) => host.snapshot().instances.map((i) => i.id);
const marks = (host: Host) => ids(host).map((id) => host.world.controller(id).events.length);
const eventsSince = (host: Host, from: number[]) => ids(host).map((id, n) => host.world.controller(id).events.slice(from[n]).map((e) =>
  ({ ...e, handle: e.effect.startsWith('<') ? 'generated' : e.handle })));

function cancelActive(host: Host): string[] {
  const cancelled: string[] = [];
  for (const inst of host.snapshot().instances) {
    const gc = host.world.controller(inst.id);
    for (const g of gc.grantedAbilities()) if (g.active) { gc.cancelAbility(g.handle); cancelled.push(`${inst.id}:${g.ability}`); }
  }
  return cancelled;
}

describe.each(cases)('%s %s: save, JSON, load, continue', (game, script) => {
  const { host, steps } = setup(game, script);
  const points = steps.flatMap((s, i) => ('observe' in s ? [[s.observe, i] as const] : []));

  test.each(points)('at "%s"', async (_label, k) => {
    const before = steps.slice(0, k + 1);
    const after = steps.slice(k + 1);

    const reference = host();
    const refOut: Record<string, Snapshot> = {};
    await run(reference, before, refOut);
    cancelActive(reference);
    const refAtSave = persisted(reference);
    const refMark = marks(reference);
    await run(reference, after, refOut);

    const saved = host();
    const outA: Record<string, Snapshot> = {};
    await run(saved, before, outA);
    const text = JSON.stringify(saved.save!());
    saved.load!(JSON.parse(text));
    const held = new Map<string, number | readonly number[]>();
    for (const step of before) if ('set' in step) for (const [k, v] of Object.entries(step.set)) held.set(k, v);
    for (const [k, v] of held) if (typeof v === 'number' ? v !== 0 : v.some((c) => c !== 0)) { saved.set(k, 0); saved.set(k, v); }
    // Right after the load: the state the reference has once the in-progress cast is cancelled.
    expect(persisted(saved)).toEqual(refAtSave);
    // Saving again gives the same save.
    expect(JSON.stringify(saved.save!())).toBe(text);
    const outB: Record<string, Snapshot> = {};
    const mark = marks(saved);
    await run(saved, after, outB);
    // The guiding property (§14.1): the same later events, in the same order, at the same times.
    expect(eventsSince(saved, mark)).toEqual(eventsSince(reference, refMark));

    const labels = Object.keys(outB);
    expect(labels).toEqual(after.flatMap((s) => ('observe' in s ? [s.observe] : [])));
    for (const l of labels) expect(norm(outB[l]!), l).toEqual(norm(refOut[l]!));
  });
});

test('a point mid-cast is one where the reference cancels: the casts of strike and cast-fireball', async () => {
  for (const [game, script] of [['duel', 'strike'], ['arena', 'cast-fireball']] as const) {
    const { host, steps } = setup(game, script);
    const h = host();
    await run(h, steps.slice(0, steps.findIndex((s) => 'observe' in s && s.observe === 'casting') + 1), {});
    expect(cancelActive(h).length).toBe(1);
  }
});

test('the headless host drops its tick carry on a load: the same time from the same save runs the same ticks', async () => {
  const { host: make } = setup('duel', 'strike');
  const data = make().save();
  const used = make();
  await used.advance(0.008);
  used.load(data);
  await used.advance(0.008);
  const fresh = make();
  fresh.load(data);
  await fresh.advance(0.008);
  expect(norm(used.snapshot())).toEqual(norm(fresh.snapshot()));
  expect(used.world.save()).toEqual(fresh.world.save());
});
