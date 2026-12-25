import { describe, expect, test } from 'vitest';
import { createWorld, loadGame, type World } from '../src/index.ts';

const S = 'https://ugas.jbltx.com/v1.0.0-draft.37/schemas';
const doc = (schema: string, body: string) => `---\n$schema: ${S}/${schema}.json\n${body}`;

/**
 * A small game: controller `Hero` (tags State.Alive) granted `Count` on `inputId`; `Count` applies
 * `Tick` (+1 Hits) to its owner, optionally waiting on WaitInputRelease first. Two placements: the
 * controlled `p` (PlayerIndex 0) and an uncontrolled `q` with the same grants.
 */
function world(opts: {
  actions: string;
  sets: string;
  mappings: string;
  grants?: string;
  tasks?: string;
  extraTags?: string[];
  /** Replaces the two placements' extra fields (YAML lines, indented 4): `p` first, then `q`. */
  placements?: [string, string];
  /** Create the world even when the load reports issues (a game loaded past them). */
  ignoreIssues?: boolean;
  /**
   * The load must report an issue matching this, and the world is created past it: the schema or
   * the reference checker catches the authoring error first, and the runtime still refuses it.
   */
  loadIssue?: RegExp;
  /** The host's `inputComponents` world option (§11.4). */
  inputComponents?: Record<string, number>;
}): World {
  const [pExtra, qExtra] = opts.placements ?? ['    playerIndex: 0\n', ''];
  const files = [
    doc('gameplay_tag', `tags:\n${['State.Alive', 'State.Busy', 'State.Missing'].map((t) => `  - tag: ${t}\n`).join('')}`),
    doc('attribute_set', 'name: Stats\nattributes:\n  - name: Hits\n    defaultBaseValue: 0\n'),
    doc('gameplay_effect', 'name: Tick\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Hits\n    operation: Add\n    magnitude: { type: ScalableFloat, value: 1 }\n'),
    doc('gameplay_effect', 'name: Busy\ndurationPolicy: Infinite\ngrantedTags: [State.Busy]\n'),
    doc('gameplay_ability', `name: Count\ninstancing: Multiple\ntasks:\n${opts.tasks ?? '  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n'}`),
    doc('gameplay_controller', `name: Hero\nownerActor: { actorType: PlayerState }\nattributeSets:\n  - name: Stats\nabilities:\n${opts.grants ?? '  - abilityClass: Count\n    inputId: Act\n'}ownedTags: [State.Alive${(opts.extraTags ?? []).map((t) => ', ' + t).join('')}]\n`),
    doc('scene', `name: T\nplacements:\n  - controller: Hero\n    instanceId: p\n${pExtra}    position: [0, 0, 0]\n  - controller: Hero\n    instanceId: q\n${qExtra}    position: [5, 0, 0]\n`),
    opts.actions, opts.sets, opts.mappings,
  ];
  const { game, issues } = loadGame([{ path: 'game.yaml', text: files.join('\n') }]);
  if (opts.loadIssue) expect(issues.map((i) => i.message).some((m) => opts.loadIssue!.test(m)), JSON.stringify(issues)).toBe(true);
  else if (issues.length && !opts.ignoreIssues) throw new Error(JSON.stringify(issues));
  return createWorld(game, undefined, opts.inputComponents ? { inputComponents: opts.inputComponents } : {});
}
const action = (name: string, trigger: string) => doc('input_action', `name: ${name}\nvalueType: Digital\ntriggerBehavior: ${trigger}\n`);
const set = (name: string, actions: string[], extra = '') => doc('input_action_set', `name: ${name}\nactions: [${actions.join(', ')}]\n${extra}`);
/** Each listed entry is one binding (alternatives, §11.10 rule 2); `A+B` is one chord binding of A and B. */
const mapping = (setName: string, binds: Record<string, string[]>) =>
  doc('input_mapping', `actionSet: ${setName}\nplatform: PC\nbindings:\n${Object.entries(binds).flatMap(([a, ins]) => ins.map((b) =>
    `  - action: ${a}\n    inputs:\n${b.split('+').map((i) => `      - { device: Keyboard, input: ${i} }\n`).join('')}`)).join('')}`);
const hits = (w: World, id = 'p') => w.getSnapshot().instances.find((i) => i.id === id)!.attributes.Hits;
const basic = (trigger: string, extra: Partial<Parameters<typeof world>[0]> = {}) => world({
  actions: action('Act', trigger), sets: set('Main', ['Act'], 'activationTags: { requiredTags: [State.Alive] }\n'),
  mappings: mapping('Main', { Act: ['Key.Space', 'Key.E'] }), ...extra,
});

describe('triggers (§11.2)', () => {
  test('OnPressed fires once on the press, not while held, not on release', () => {
    const w = basic('OnPressed');
    w.setRawInput('Key.Space', 1);
    expect(hits(w)).toBe(0); // processed at the next advance
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    w.advance(0.1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('two bindings of one action are alternatives; a second one held adds no press (§11.10 rule 2)', () => {
    const w = basic('OnPressed');
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    w.setRawInput('Key.E', 0);
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
  });

  test('OnReleased fires once on the release', () => {
    const w = basic('OnReleased');
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a chord binding is on only while all its inputs are (§11.10 rule 2)', () => {
    const w = basic('OnPressed', { mappings: mapping('Main', { Act: ['Key.LeftShift+Key.1'] }) });
    w.setRawInput('Key.LeftShift', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    w.setRawInput('Key.LeftShift', 0);
    w.setRawInput('Key.LeftShift', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
  });

  test('WhileHeld fires when the action turns on, then once at each later update (§11.10 rule 4)', () => {
    const w = basic('WhileHeld');
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
  });

  test('WhileHeld: a tap between two updates triggers once, at the press (§11.10 rule 4)', () => {
    const w = basic('WhileHeld');
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('WhileHeld fires once per advance while held', () => {
    const w = basic('WhileHeld');
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.advance(0.1);
    w.advance(0.1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(3);
  });

  test('a press and release between two ticks still triggers OnPressed once', () => {
    const w = basic('OnPressed');
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('OnTap and OnDoubleTap bound to a grant load with no refused binding', () => {
    expect(basic('OnTap').getSnapshot().refusedBindings).toEqual([]);
    const w = basic('OnDoubleTap');
    expect(w.getSnapshot().refusedBindings).toEqual([]);
    for (let i = 0; i < 2; i++) { w.setRawInput('Key.Space', 1); w.setRawInput('Key.Space', 0); }
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('OnTap with no grant bound to it loads and activates nothing', () => {
    const w = world({
      actions: action('Act', 'OnPressed') + '\n' + action('Tap', 'OnTap'),
      sets: set('Main', ['Act', 'Tap']), mappings: mapping('Main', { Act: ['Key.Space'], Tap: ['Key.T'] }),
    });
    w.setRawInput('Key.T', 1);
    w.setRawInput('Key.T', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });
});

describe('action sets (§11.3)', () => {
  test('a set is active from the controlled instance tags; blocked tags turn it off', () => {
    const on = basic('OnPressed');
    expect(on.getSnapshot().actionSets).toEqual(['Main']);
    const off = world({
      actions: action('Act', 'OnPressed'), sets: set('Main', ['Act'], 'activationTags: { blockedTags: [State.Alive] }\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }),
    });
    expect(off.getSnapshot().actionSets).toEqual([]);
    off.setRawInput('Key.Space', 1);
    off.advance(0.1);
    expect(hits(off)).toBe(0);
  });

  test('an action triggers only through an active set that lists it', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'activationTags: { requiredTags: [State.Missing] }\n') + '\n' + set('Other', ['Act']),
      mappings: mapping('Main', { Act: ['Key.Space'] }),
    });
    expect(w.getSnapshot().actionSets).toEqual(['Other']);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0); // Other lists Act but binds nothing; Main binds it but is off
  });

  test('the same action in two active sets: the higher Priority set mapping wins', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Low', ['Act'], 'priority: 0\n') + '\n' + set('High', ['Act'], 'priority: 5\n'),
      mappings: mapping('Low', { Act: ['Key.Space'] }) + '\n' + mapping('High', { Act: ['Key.E'] }),
    });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('an active Exclusive set turns off non-exclusive sets at the same or lower priority', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Base', ['Act'], 'priority: 0\n') + '\n' + set('Modal', ['Act'], 'priority: 1\nexclusive: true\nactivationTags: { requiredTags: [State.Alive] }\n'),
      mappings: mapping('Base', { Act: ['Key.Space'] }) + '\n' + mapping('Modal', { Act: ['Key.E'] }),
    });
    expect(w.getSnapshot().actionSets).toEqual(['Modal']);
  });
});

describe('input and time (§11.10)', () => {
  /** `Act` in `Main` (blocked by State.Busy) and `Vehicle` (requires it), each binding the inputs given. */
  const sets = (trigger: string, main: string[], vehicle: string[], tasks?: string) => world({
    actions: action('Act', trigger),
    sets: set('Main', ['Act'], 'activationTags: { blockedTags: [State.Busy] }\n') + '\n' +
      set('Vehicle', ['Act'], 'activationTags: { requiredTags: [State.Busy] }\n'),
    mappings: (main.length ? mapping('Main', { Act: main }) + '\n' : '') + (vehicle.length ? mapping('Vehicle', { Act: vehicle }) : ''),
    ...(tasks && { tasks }),
  });
  const busy = (w: World) => w.controller('p').applyEffect('Busy').handle!;
  const waitRelease = '  - type: WaitInputRelease\n    params: { inputId: Act }\n  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n';

  test('rule 5: a set that becomes active under a held input keeps the action off until the next press', () => {
    const w = sets('OnPressed', [], ['Key.Space']);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    busy(w);
    w.advance(0.1);
    w.advance(0.1);
    expect(w.getSnapshot().actionSets).toEqual(['Vehicle']);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('rule 5: WhileHeld does not fire either while latched', () => {
    const w = sets('WhileHeld', [], ['Key.Space']);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    busy(w);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('rule 6: a set that stops being active turns its action off without OnReleased', () => {
    const w = sets('OnReleased', ['Key.Space'], []);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    busy(w);
    w.advance(0.1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('rule 6: the action is no longer held, so WaitInputRelease completes', () => {
    const w = sets('OnPressed', ['Key.Space'], [], waitRelease);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(w.getSnapshot().instances[0]!.abilities[0]!.active).toBe(true);
    busy(w);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    expect(w.getSnapshot().instances[0]!.abilities[0]!.active).toBe(false);
  });

  test('rule 6: an action another active set still provides stays on', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'activationTags: { blockedTags: [State.Busy] }\n') + '\n' + set('Other', ['Act'], 'priority: -1\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }) + '\n' + mapping('Other', { Act: ['Key.Space'] }),
      tasks: waitRelease,
    });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    busy(w);
    w.advance(0.1);
    expect(w.getSnapshot().actionSets).toEqual(['Other']);
    expect(hits(w)).toBe(0);
    expect(w.getSnapshot().instances[0]!.abilities[0]!.active).toBe(true);
  });

  test('rule 7: equal Priority, the set whose Name comes first in ordinal order wins', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Zeta', ['Act']) + '\n' + set('Alpha', ['Act']),
      mappings: mapping('Zeta', { Act: ['Key.E'] }) + '\n' + mapping('Alpha', { Act: ['Key.Space'] }),
    });
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('rules 1 and 3: every edge triggers, in call order', () => {
    const w = basic('OnPressed');
    for (let i = 0; i < 3; i++) {
      w.setRawInput('Key.Space', 1);
      w.setRawInput('Key.Space', 0);
    }
    w.advance(0.1);
    expect(hits(w)).toBe(3);
  });
});

describe('routing (§11.9)', () => {
  test('WaitInputRelease completes when the held action is released', () => {
    const w = basic('OnPressed', {
      tasks: '  - type: WaitInputRelease\n    params: { inputId: Act }\n  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n',
    });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    const p = () => w.getSnapshot().instances[0]!;
    expect(p().abilities[0]!.active).toBe(true);
    w.advance(0.5);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    expect(p().abilities[0]!.active).toBe(false);
  });

  test('every grant on the action is attempted, in grant order; other InputIDs are not', () => {
    const w = world({
      actions: action('Act', 'OnPressed') + '\n' + action('Other', 'OnPressed'),
      sets: set('Main', ['Act', 'Other']), mappings: mapping('Main', { Act: ['Key.Space'], Other: ['Key.E'] }),
      grants: '  - abilityClass: Count\n    inputId: Act\n  - abilityClass: Count\n    inputId: Other\n  - abilityClass: Count\n    inputId: Act\n',
    });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
  });

  test('an uncontrolled instance receives nothing', () => {
    const w = basic('WhileHeld');
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w, 'p')).toBe(2);
    expect(hits(w, 'q')).toBe(0);
    expect(w.getSnapshot().instances[1]!.abilities).toEqual([{ ability: 'Count', level: 1, inputId: 'Act', active: false }]);
  });

  test('the controlled instance is the placement with PlayerIndex 0, wherever it is declared', () => {
    const w = basic('WhileHeld', { placements: ['', '    playerIndex: 0\n'] });
    expect(w.getSnapshot().instances.map((i) => i.controlled)).toEqual([false, true]);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w, 'p')).toBe(0);
    expect(hits(w, 'q')).toBe(1);
  });

  test('no PlayerIndex: no controlled instance, no input, no active action set', () => {
    const w = basic('WhileHeld', { placements: ['', ''] });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    const s = w.getSnapshot();
    expect(s.instances.map((i) => [i.controlled, i.intent])).toEqual([[false, null], [false, null]]);
    expect(s.actionSets).toEqual([]);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
  });

  test('only PlayerIndex 1: player 1 controls it, player 0 has no controlled instance (§11.9)', () => {
    const w = basic('WhileHeld', { placements: ['    playerIndex: 1\n', ''] });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    const s = w.getSnapshot();
    expect(s.instances.map((i) => [i.controlled, i.intent !== null])).toEqual([[true, true], [false, false]]);
    expect(s.actionSets).toEqual([]);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
    w.setRawInput('Key.Space', 1, 1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 0]);
    expect(w.getSnapshot().players?.map((p) => [p.index, p.instance, p.actionSets])).toEqual([[0, null, []], [1, 'p', ['Main']]]);
  });

  test('two placements with one PlayerIndex are refused when the scene is loaded (§18.2 rule 7)', () => {
    expect(() => basic('WhileHeld', { placements: ['    playerIndex: 0\n', '    playerIndex: 0\n'] }))
      .toThrow(/placement 1 \("q"\): playerIndex 0 is already given to "p"/);
  });
});

/** A mapping in YAML binding lines: each entry `[action, inputs ('A+B' a chord), extra binding lines]`. */
const rawMapping = (setName: string, binds: [string, string, string?][]) =>
  doc('input_mapping', `actionSet: ${setName}\nplatform: PC\nbindings:\n${binds.map(([a, ins, extra]) =>
    `  - action: ${a}\n    inputs:\n${ins.split('+').map((i) => `      - { device: Keyboard, input: ${i} }\n`).join('')}${extra ?? ''}`).join('')}`);

describe('ConsumeInput and binding Priority (§11.2, §11.5)', () => {
  /** `Act` on Key.1 (Priority 0) counts; `Alt` on the chord Shift+1 with the Priority given. */
  const chord = (altPriority: number, altConsume = true) => world({
    actions: action('Act', 'OnPressed') + '\n' + doc('input_action', `name: Alt\nvalueType: Digital\nconsumeInput: ${altConsume}\n`),
    sets: set('Main', ['Act', 'Alt']),
    mappings: rawMapping('Main', [['Act', 'Key.1'], ['Alt', 'Key.LeftShift+Key.1', `    priority: ${altPriority}\n`]]),
  });

  test('a higher-priority chord consumes its input: the simple binding does not fire, until its key is pressed again', () => {
    const w = chord(1);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.LeftShift', 0); // 1 still held: stays off, no press
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.1', 0);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a chord that turns on over an action already on turns it off without OnReleased', () => {
    const w = world({
      actions: action('Act', 'OnReleased') + '\n' + doc('input_action', 'name: Alt\nvalueType: Digital\n'),
      sets: set('Main', ['Act', 'Alt']),
      mappings: rawMapping('Main', [['Act', 'Key.1'], ['Alt', 'Key.LeftShift+Key.1', '    priority: 1\n']]),
    });
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    w.setRawInput('Key.LeftShift', 1);
    w.advance(0.1);
    w.setRawInput('Key.1', 0);
    w.setRawInput('Key.LeftShift', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('consumeInput: false lets the event through', () => {
    const w = chord(1, false);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('equal priorities consume nothing', () => {
    const w = chord(0);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a lower-priority chord does not hide a higher simple binding', () => {
    const w = chord(-1);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });
});

describe('modifiers on Digital bindings (§11.6)', () => {
  const withModifiers = (mods: string, names: string[]) => world({
    actions: action('Act', 'OnPressed') + '\n' + mods,
    sets: set('Main', ['Act']),
    mappings: rawMapping('Main', [['Act', 'Key.Space', `    modifiers: [${names.join(', ')}]\n`]]),
  });
  const mod = (name: string, type: string, params: string) => doc('input_modifier', `name: ${name}\ntype: ${type}\nparams: ${params}\n`);

  test('the input is on when the pipeline output is nonzero: TriggerThreshold', () => {
    const w = withModifiers(mod('Press', 'TriggerThreshold', '{ pressThreshold: 0.5 }'), ['Press']);
    w.setRawInput('Key.Space', 0.3);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0.8);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('modifiers run in order: Sensitivity then DeadZone', () => {
    const w = withModifiers(mod('Half', 'Sensitivity', '{ multiplier: 0.5 }') + '\n' + mod('Dead', 'DeadZone', '{ innerThreshold: 0.3 }'), ['Half', 'Dead']);
    w.setRawInput('Key.Space', 0.5); // 0.25 < 0.3
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 1); // 0.5
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  const refusedOf = (w: World) => w.getSnapshot().refusedBindings;

  test('a Custom modifier on a Digital binding is left out and listed as not-implemented', () => {
    const w = withModifiers(doc('input_modifier', 'name: Mine\ntype: Custom\nparams: { calculatorClass: X }\n'), ['Mine']);
    expect(refusedOf(w)).toEqual([{ set: 'Main', action: 'Act', input: 'Key.Space', code: 'not-implemented', reason: 'modifier "Mine": Custom is not implemented on a Digital binding' }]);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('a ResponseCurve SCurve on one component is sign(c) × u²(3 - 2u), u = min(|c|, 1) (§11.6 "Vector Values")', () => {
    const run = (v: number, inner: number) => {
      const w = withModifiers(mod('S', 'ResponseCurve', '{ curveType: SCurve }') + '\n' + mod('D', 'DeadZone', `{ innerThreshold: ${inner} }`), ['S', 'D']);
      expect(refusedOf(w)).toEqual([]);
      w.setRawInput('Key.Space', v);
      w.advance(0.1);
      return hits(w);
    };
    // f(0.25) = 0.0625 × 2.5 = 0.15625; f(0.5) = 0.5; f(2) = f(1) = 1.
    expect(run(0.25, 0.15)).toBe(1);
    expect(run(0.25, 0.16)).toBe(0);
    expect(run(-0.25, 0.15)).toBe(1);
    expect(run(2, 0.99)).toBe(1);
  });

  test('a DeadZone on one component rescales: 0 at or below I, sign at or above O, (a - I) / (O - I) between', async () => {
    const { modifierStep: stepOf } = await import('../src/input.ts');
    const modifierStep = (m: Parameters<typeof stepOf>[0]) => stepOf(m) as (v: number) => number;
    const dz = modifierStep({ name: 'D', type: 'DeadZone', params: { innerThreshold: 0.2, outerThreshold: 0.6 } })!;
    expect([dz(0.2), dz(-0.2), dz(0.6), dz(-0.6), dz(0.9), dz(0)]).toEqual([0, 0, 1, -1, 1, 0]);
    expect(dz(0.4)).toBeCloseTo(0.5, 12);
    expect(dz(-0.3)).toBeCloseTo(-0.25, 12);
    // Radial is the same as Axial on one component; I >= O has no middle band.
    expect(modifierStep({ name: 'D', type: 'DeadZone', params: { innerThreshold: 0.2, outerThreshold: 0.6, deadZoneShape: 'Radial' } })!(0.4)).toBeCloseTo(0.5, 12);
    const step = modifierStep({ name: 'D', type: 'DeadZone', params: { innerThreshold: 0.5, outerThreshold: 0.5 } })!;
    expect([step(0.5), step(0.51), step(-0.51)]).toEqual([0, 1, -1]);
  });

  test('TriggerThreshold on one component gives sign(c) strictly above PressThreshold; Normalize gives sign(c)', async () => {
    const { modifierStep: stepOf } = await import('../src/input.ts');
    const modifierStep = (m: Parameters<typeof stepOf>[0]) => stepOf(m) as (v: number) => number;
    const t = modifierStep({ name: 'T', type: 'TriggerThreshold', params: { pressThreshold: 0.5 } })!;
    expect([t(0.5), t(0.51), t(-0.51), t(-0.5), t(0)]).toEqual([0, 1, -1, 0, 0]);
    const n = modifierStep({ name: 'N', type: 'Normalize' })!;
    expect([n(-0.2), n(0), n(3)]).toEqual([-1, 0, 1]);
  });

  test('an unknown modifier, in a game loaded past its issues, is left out and listed as data-refused', () => {
    const w = world({
      actions: action('Act', 'OnPressed'), sets: set('Main', ['Act']),
      mappings: rawMapping('Main', [['Act', 'Key.Space', '    modifiers: [Nope]\n']]), ignoreIssues: true,
    });
    expect(refusedOf(w)).toEqual([{ set: 'Main', action: 'Act', input: 'Key.Space', code: 'data-refused', reason: 'unknown modifier "Nope"' }]);
  });

  test('a game with one refused binding creates its world and its other bindings work', () => {
    const w = world({
      actions: action('Act', 'OnPressed'), sets: set('Main', ['Act']),
      mappings: rawMapping('Main', [['Act', 'Key.Space', '    modifiers: [Nope]\n'], ['Act', 'Key.E']]), ignoreIssues: true,
    });
    expect(refusedOf(w).map((r) => r.input)).toEqual(['Key.Space']);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('§11.6 one-component values: RadialScaling clamps to ±MaxRadius, it does not divide', () => {
    // 0.2 clamped to ±0.5 stays 0.2, below the 0.3 dead zone; divided by 0.5 it would be 0.4.
    const w = withModifiers(mod('R', 'RadialScaling', '{ maxRadius: 0.5 }') + '\n' + mod('Dead', 'DeadZone', '{ innerThreshold: 0.3 }'), ['R', 'Dead']);
    w.setRawInput('Key.Space', 0.2);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0.9); // 0.5
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('§11.6 defaults: PressThreshold 0.5, MaxRadius 1, the other parameters change nothing', () => {
    const run = (mods: string, names: string[], v: number) => {
      const w = withModifiers(mods, names);
      w.setRawInput('Key.Space', v);
      w.advance(0.1);
      return hits(w);
    };
    expect(run(mod('T', 'TriggerThreshold', '{}'), ['T'], 0.5)).toBe(0);
    expect(run(mod('T', 'TriggerThreshold', '{}'), ['T'], 0.51)).toBe(1);
    // RadialScaling (MaxRadius 1) then a dead zone at 0.99: 3 is clamped to 1, which is above it.
    expect(run(mod('R', 'RadialScaling', '{}') + '\n' + mod('D', 'DeadZone', '{ innerThreshold: 0.99 }'), ['R', 'D'], 3)).toBe(1);
    expect(run(mod('R', 'RadialScaling', '{}') + '\n' + mod('D', 'DeadZone', '{ innerThreshold: 0.99 }'), ['R', 'D'], 0.9)).toBe(0);
    for (const type of ['DeadZone', 'Sensitivity', 'ResponseCurve', 'AxisInvert', 'AxisScale', 'AxisSwizzle', 'Clamp']) {
      // Identity, then a dead zone at 0.4: 0.5 passes only if the modifier kept it.
      expect(run(mod('M', type, '{}') + '\n' + mod('D', 'DeadZone', '{ innerThreshold: 0.4 }'), ['M', 'D'], 0.5), type).toBe(1);
      expect(run(mod('M', type, '{}') + '\n' + mod('D', 'DeadZone', '{ innerThreshold: 0.6 }'), ['M', 'D'], 0.5), type).toBe(0);
    }
    expect(run(mod('M', 'ResponseCurve', '{ curveType: Custom }') + '\n' + mod('D', 'DeadZone', '{ innerThreshold: 0.6 }'), ['M', 'D'], 0.5)).toBe(0);
    expect(run(mod('S', 'AxisSwizzle', '{ swizzleOrder: YXZ }'), ['S'], 1)).toBe(0);
    expect(run(mod('Norm', 'Normalize', '{}') + '\n' + mod('D', 'DeadZone', '{ innerThreshold: 0.9 }'), ['Norm', 'D'], 0.1)).toBe(1);
  });

  test('modifiers apply to an Axis1D binding too; it is on when the result is nonzero', () => {
    const w = world({
      actions: doc('input_action', 'name: Act\nvalueType: Axis1D\ntriggerBehavior: OnPressed\n') + '\n' + mod('Dead', 'DeadZone', '{ innerThreshold: 0.3 }'),
      sets: set('Main', ['Act']),
      mappings: rawMapping('Main', [['Act', 'Key.Space', '    modifiers: [Dead]\n']]),
    });
    w.setRawInput('Key.Space', 0.2);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0.5);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('the snapshot lists no refused bindings when there are none', () => {
    expect(basic('OnPressed').getSnapshot().refusedBindings).toEqual([]);
  });
});

describe('input buffering (§11.7)', () => {
  /** `Count` fails while the owner has State.Busy; set `Main` buffers with the config given. */
  const buffered = (config: string, trigger = 'OnPressed') => world({
    actions: action('Act', trigger),
    sets: set('Main', ['Act'], `activationTags: { requiredTags: [State.Alive] }\ninputBuffer: ${config}\n`),
    mappings: mapping('Main', { Act: ['Key.Space'] }),
    tasks: '  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\nactivationBlockedTags: [State.Busy]\n',
  });
  const press = (w: World) => { w.setRawInput('Key.Space', 1); w.setRawInput('Key.Space', 0); };

  test('a press during a block activates at the first update after the block ends, within the window', () => {
    const w = buffered('{ enabled: true, bufferWindow: 0.3, maxBufferSize: 2 }');
    const h = w.controller('p').applyEffect('Busy').handle!;
    press(w);
    w.advance(0.1); // t=0.1, blocked: buffered
    expect(hits(w)).toBe(0);
    w.controller('p').removeEffect(h);
    w.advance(0.1); // t=0.2: drained
    expect(hits(w)).toBe(1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('an entry older than the window is dropped', () => {
    const w = buffered('{ enabled: true, bufferWindow: 0.15, maxBufferSize: 2 }');
    const h = w.controller('p').applyEffect('Busy').handle!;
    press(w);
    w.advance(0.1);
    w.advance(0.1);
    w.controller('p').removeEffect(h);
    w.advance(0.1); // 0.3 - 0.1 >= 0.15
    expect(hits(w)).toBe(0);
  });

  test('no buffer when disabled, and none when the set is no longer active at the drain', () => {
    const off = buffered('{ enabled: false }');
    const h1 = off.controller('p').applyEffect('Busy').handle!;
    press(off);
    off.advance(0.1);
    off.controller('p').removeEffect(h1);
    off.advance(0.1);
    expect(hits(off)).toBe(0);

    // Main is active only while Busy: the press is buffered through it, then Busy ends, so does Main.
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'activationTags: { requiredTags: [State.Busy] }\ninputBuffer: { enabled: true, bufferWindow: 1, maxBufferSize: 2 }\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }),
      tasks: '  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\nactivationBlockedTags: [State.Busy]\n',
    });
    const h2 = w.controller('p').applyEffect('Busy').handle!;
    press(w);
    w.advance(0.1);
    w.controller('p').removeEffect(h2);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('a buffered entry is tried at each update until it succeeds; one success clears the buffer', () => {
    const w = buffered('{ enabled: true, bufferWindow: 1, maxBufferSize: 3 }');
    const h = w.controller('p').applyEffect('Busy').handle!;
    press(w);
    w.advance(0.1);
    press(w);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.controller('p').removeEffect(h);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('past MaxBufferSize the oldest entry is dropped, not the new one', () => {
    const w = buffered('{ enabled: true, bufferWindow: 0.15, maxBufferSize: 1 }');
    const h = w.controller('p').applyEffect('Busy').handle!;
    press(w);
    w.advance(0.1); // entry at 0.1
    press(w);
    w.advance(0.1); // entry at 0.2 pushes out the one at 0.1
    w.controller('p').removeEffect(h);
    w.advance(0.1); // t=0.3: the 0.1 entry would have expired, the 0.2 one has not
    expect(hits(w)).toBe(1);
  });

  test('a script gives the same result whether its advances are split or not, once the window is longer than an update', () => {
    const run = (steps: number[]) => {
      const w = buffered('{ enabled: true, bufferWindow: 0.5, maxBufferSize: 2 }');
      const h = w.controller('p').applyEffect('Busy').handle!;
      press(w);
      w.advance(0.1);
      w.controller('p').removeEffect(h);
      for (const dt of steps) w.advance(dt);
      return hits(w);
    };
    expect(run([0.2])).toBe(1);
    expect(run([0.1, 0.1])).toBe(1);
  });
});

describe('hidden actions (§11.10 "A hidden Action")', () => {
  const waitRelease = '  - type: WaitInputRelease\n    params: { inputId: Act }\n  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n';
  const shift1 = (extra: Partial<Parameters<typeof world>[0]> = {}, actBinds: [string, string, string?][] = [['Act', 'Key.1']]) => world({
    actions: action('Act', 'OnPressed') + '\n' + doc('input_action', 'name: Alt\nvalueType: Digital\n'),
    sets: set('Main', ['Act', 'Alt']),
    mappings: rawMapping('Main', [...actBinds, ['Alt', 'Key.LeftShift+Key.1', '    priority: 1\n']]),
    ...extra,
  });

  test('an action turned off by hiding completes a WaitInputRelease', () => {
    const w = shift1({ tasks: waitRelease });
    w.setRawInput('Key.1', 1);
    w.advance(0.1); // Act on: the ability waits for its release
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.LeftShift', 1); // Shift+1 hides plain 1
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a hidden binding stays off until its own value is zero; another binding of the action still works', () => {
    const w = shift1({}, [['Act', 'Key.1'], ['Act', 'Key.E']]);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Key.1', 1);
    w.advance(0.1); // plain 1 hidden
    w.setRawInput('Key.LeftShift', 0); // 1 still held: stays off
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.E', 1); // the other binding is not latched
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('releasing the binding that was on fires OnReleased even while another binding is hidden', () => {
    const w = world({
      actions: action('Act', 'OnReleased') + '\n' + doc('input_action', 'name: Alt\nvalueType: Digital\n'),
      sets: set('Main', ['Act', 'Alt']),
      mappings: rawMapping('Main', [['Act', 'Key.1'], ['Act', 'Key.E'], ['Alt', 'Key.LeftShift+Key.1', '    priority: 1\n']]),
    });
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Key.1', 1); // plain 1 hidden; E keeps Act on
    w.advance(0.1);
    w.setRawInput('Key.E', 0); // a real release
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });
});

describe('hold thresholds (§11.5, §11.10 "Hold thresholds")', () => {
  /** `Act` on Key.Space with HoldThreshold 0.3; Count waits 0.25 s then ticks, so the tick time shows the hold instant. */
  const held = (extra: Partial<Parameters<typeof world>[0]> = {}) => world({
    actions: action('Act', 'OnPressed'), sets: set('Main', ['Act']),
    mappings: rawMapping('Main', [['Act', 'Key.Space', '    holdThreshold: 0.3\n']]),
    tasks: '  - type: WaitDelay\n    params: { duration: 0.25 }\n  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n',
    ...extra,
  });

  test('no binding is refused for HoldThreshold', () => {
    expect(held().getSnapshot().refusedBindings).toEqual([]);
  });

  test('the hold turns on at exactly press time plus threshold, with one advance or many small ones', () => {
    // Pressed at t=0.1: on at 0.4, so the tick lands at 0.65.
    const big = held();
    big.setRawInput('Key.Space', 1);
    big.advance(0.1);
    big.advance(0.5); // t=0.6
    expect(hits(big)).toBe(0);
    big.advance(0.1); // t=0.7
    expect(hits(big)).toBe(1);

    const small = held();
    small.setRawInput('Key.Space', 1);
    small.advance(0.1);
    for (let i = 0; i < 25; i++) small.advance(0.02); // t=0.6
    expect(hits(small)).toBe(0);
    small.advance(0.1);
    expect(hits(small)).toBe(1);

    // One advance past the hold and the wait: the same single tick.
    const one = held();
    one.setRawInput('Key.Space', 1);
    one.advance(0.1);
    one.advance(2);
    expect(hits(one)).toBe(1);
  });

  test('a hold that ends at an update turns on at that update', () => {
    const w = held({ tasks: '  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n' });
    w.setRawInput('Key.Space', 1);
    w.advance(0.25);
    w.advance(0.25); // due at 0.55
    expect(hits(w)).toBe(0);
    w.advance(0.05);
    expect(hits(w)).toBe(1);
  });

  test('a hold interrupted before the threshold never turns on for that press', () => {
    const w = held();
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.advance(0.2); // t=0.3, due 0.4
    w.setRawInput('Key.Space', 0);
    w.advance(0.05);
    w.setRawInput('Key.Space', 1); // a new hold from 0.4, due 0.7
    w.advance(0.2); // t=0.55
    w.advance(1);
    expect(hits(w)).toBe(1);
  });

  test('a hold counts only while not hidden: hiding interrupts it and the input must return to zero', () => {
    const w = world({
      actions: action('Act', 'OnPressed') + '\n' + doc('input_action', 'name: Alt\nvalueType: Digital\n'),
      sets: set('Main', ['Act', 'Alt']),
      mappings: rawMapping('Main', [['Act', 'Key.1', '    holdThreshold: 0.3\n'], ['Alt', 'Key.LeftShift+Key.1', '    priority: 1\n']]),
    });
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    w.setRawInput('Key.LeftShift', 1); // hidden at 0.2, before the hold ends
    w.advance(0.1);
    w.setRawInput('Key.LeftShift', 0); // no longer hidden, 1 still held
    w.advance(0.1);
    w.advance(1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.1', 0);
    w.setRawInput('Key.1', 1);
    w.advance(0.1);
    w.advance(0.5);
    expect(hits(w)).toBe(1);
  });
});

describe('hold order and the set latch (§10.7, §11.10)', () => {
  /**
   * `Set10` (an Instant Override of Hits to 10) and `Add1` (+1 Hits): Hits ends at 10 when `Add1`
   * runs first and at 11 when `Set10` does, so it shows the order of two things due at one instant.
   */
  const extra = [
    doc('gameplay_effect', 'name: Ten\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Hits\n    operation: Override\n    magnitude: { type: ScalableFloat, value: 10 }\n'),
    doc('gameplay_ability', 'name: Set10\ninstancing: Multiple\ntasks:\n  - type: ApplyEffectToOwner\n    params: { effectClass: Ten }\n'),
    doc('gameplay_ability', 'name: Add1\ninstancing: Multiple\ntasks:\n  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n'),
    doc('gameplay_ability', 'name: WaitAdd1\ninstancing: Multiple\ntasks:\n  - type: WaitDelay\n    params: { duration: 0.25 }\n  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n'),
    doc('gameplay_ability', 'name: LongWaitAdd1\ninstancing: Multiple\ntasks:\n  - type: WaitDelay\n    params: { duration: 0.5 }\n  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n'),
  ].join('\n');
  const grant = (ability: string, id: string) => `  - abilityClass: ${ability}\n    inputId: ${id}\n`;
  const hold = (t: number) => `    holdThreshold: ${t}\n`;
  /**
   * Advances to `end` in steps of 0.25, or from 0.5 in one step when `jump` (the instant due then
   * splits the advance). `presses[t]`: keys pressed so that they are routed at `t`.
   */
  const run = (w: World, presses: Record<number, string[]>, end: number, jump: boolean) => {
    let t = 0;
    while (t < end) {
      const step = jump && t >= 0.5 ? end - t : 0.25;
      for (const k of presses[t + step] ?? []) w.setRawInput(k, 1);
      w.advance(step);
      t += step;
    }
  };

  for (const jump of [false, true]) {
    const how = jump ? 'between updates' : 'at an update';
    test(`a hold and a wait due at one instant complete in the order they began (${how})`, () => {
      // The wait begins at 0.25 (due 0.75), the hold at its press at 0.5 (due 0.75): the wait first.
      const waitFirst = world({
        actions: action('H', 'OnPressed') + '\n' + action('W', 'OnPressed') + '\n' + extra,
        sets: set('Main', ['H', 'W']),
        mappings: rawMapping('Main', [['H', 'Key.1', hold(0.25)], ['W', 'Key.2']]),
        grants: grant('Set10', 'H') + grant('LongWaitAdd1', 'W'),
      });
      run(waitFirst, { 0.25: ['Key.2'], 0.5: ['Key.1'] }, 1, jump);
      expect(hits(waitFirst)).toBe(10);
      // The hold begins at its press at 0.25 (due 0.75), the wait at 0.5 (due 0.75): the hold first.
      const holdFirst = world({
        actions: action('H', 'OnPressed') + '\n' + action('W', 'OnPressed') + '\n' + extra,
        sets: set('Main', ['H', 'W']),
        mappings: rawMapping('Main', [['H', 'Key.1', hold(0.5)], ['W', 'Key.2']]),
        grants: grant('Set10', 'H') + grant('WaitAdd1', 'W'),
      });
      run(holdFirst, { 0.25: ['Key.1'], 0.5: ['Key.2'] }, 1, jump);
      expect(hits(holdFirst)).toBe(11);
    });

    test(`two holds due at one instant complete in press order (${how})`, () => {
      const two = (first: 'Key.1' | 'Key.2') => {
        const w = world({
          actions: action('H1', 'OnPressed') + '\n' + action('H2', 'OnPressed') + '\n' + extra,
          sets: set('Main', ['H1', 'H2']),
          mappings: rawMapping('Main', [['H1', 'Key.1', hold(first === 'Key.1' ? 0.5 : 0.25)], ['H2', 'Key.2', hold(first === 'Key.2' ? 0.5 : 0.25)]]),
          grants: grant('Set10', 'H1') + grant('Add1', 'H2'),
        });
        run(w, { 0.25: [first], 0.5: [first === 'Key.1' ? 'Key.2' : 'Key.1'] }, 1, jump);
        return hits(w);
      };
      expect(two('Key.1')).toBe(11); // Set10, then Add1
      expect(two('Key.2')).toBe(10); // Add1, then Set10
    });
  }

  test('two holds started by one input call complete in Action order: set Priority, then set Name', () => {
    // H1 is declared first, but H2's set wins on Priority, then on Name.
    for (const [setH1, setH2] of [['A', 'B\npriority: 1'], ['B', 'A']]) {
      const w = world({
        actions: action('H1', 'OnPressed') + '\n' + action('H2', 'OnPressed') + '\n' + extra,
        sets: set(setH1!, ['H1']) + '\n' + set(setH2!, ['H2']),
        mappings: rawMapping(setH1!.split('\n')[0]!, [['H1', 'Key.1', hold(0.25)]]) + '\n'
          + rawMapping(setH2!.split('\n')[0]!, [['H2', 'Key.1', hold(0.25)]]),
        grants: grant('Set10', 'H1') + grant('Add1', 'H2'),
      });
      w.setRawInput('Key.1', 1);
      w.advance(0.25);
      w.advance(1);
      expect(hits(w)).toBe(10); // Add1 (H2), then Set10 (H1); declaration order would give 11
    }
  });

  test('edges of one input call trigger in Action order: set Priority, then set Name', () => {
    // A1 is declared first, but A2's set wins on Priority, then on Name.
    for (const [setA1, setA2] of [['A', 'B\npriority: 1'], ['B', 'A']]) {
      const w = world({
        actions: action('A1', 'OnPressed') + '\n' + action('A2', 'OnPressed') + '\n' + extra,
        sets: set(setA1!, ['A1']) + '\n' + set(setA2!, ['A2']),
        mappings: rawMapping(setA1!.split('\n')[0]!, [['A1', 'Key.1']]) + '\n'
          + rawMapping(setA2!.split('\n')[0]!, [['A2', 'Key.1']]),
        grants: grant('Set10', 'A1') + grant('Add1', 'A2'),
      });
      w.setRawInput('Key.1', 1);
      w.advance(0.25);
      expect(hits(w)).toBe(10); // Add1 (A2), then Set10 (A1); declaration order would give 11
    }
  });

  test('edges of one input call in one set trigger in binding declaration order', () => {
    const w = world({
      actions: action('A1', 'OnPressed') + '\n' + action('A2', 'OnPressed') + '\n' + extra,
      sets: set('Main', ['A1', 'A2']),
      mappings: rawMapping('Main', [['A2', 'Key.1'], ['A1', 'Key.1']]),
      grants: grant('Set10', 'A1') + grant('Add1', 'A2'),
    });
    w.setRawInput('Key.1', 1);
    w.advance(0.25);
    expect(hits(w)).toBe(10); // A2's binding is declared first
  });

  const noPlatform = (m: string) => m.replace('platform: PC\n', '');

  test('in one set the PC mapping comes before the one with no Platform, whatever the load order', () => {
    const w = world({
      actions: action('A1', 'OnPressed') + '\n' + action('A2', 'OnPressed') + '\n' + extra,
      sets: set('Main', ['A1', 'A2']),
      // The mapping with no Platform loads first; the PC one still comes first.
      mappings: noPlatform(rawMapping('Main', [['A1', 'Key.1']])) + '\n' + rawMapping('Main', [['A2', 'Key.1']]),
      grants: grant('Set10', 'A1') + grant('Add1', 'A2'),
    });
    expect(w.getSnapshot().refusedBindings).toEqual([]);
    w.setRawInput('Key.1', 1);
    w.advance(0.25);
    expect(hits(w)).toBe(10); // Add1 (A2, PC), then Set10 (A1); load order would give 11
  });

  test('two holds started by one call in one set: the PC mapping first, then the one with no Platform', () => {
    const w = world({
      actions: action('H1', 'OnPressed') + '\n' + action('H2', 'OnPressed') + '\n' + extra,
      sets: set('Main', ['H1', 'H2']),
      mappings: noPlatform(rawMapping('Main', [['H1', 'Key.1', hold(0.25)]])) + '\n' + rawMapping('Main', [['H2', 'Key.1', hold(0.25)]]),
      grants: grant('Set10', 'H1') + grant('Add1', 'H2'),
    });
    w.setRawInput('Key.1', 1);
    w.advance(0.25);
    w.advance(1);
    expect(hits(w)).toBe(10);
  });

  for (const [label, repeat] of [['PC', (m: string) => m], ['no Platform', noPlatform]] as const) {
    test(`a repeated (ActionSet, ${label}) pair gives no bindings and is refused; the other mapping of the set works`, () => {
      const other = label === 'PC' ? noPlatform : (m: string) => m;
      const w = world({
        actions: action('A1', 'OnPressed') + '\n' + action('A2', 'OnPressed') + '\n' + extra,
        sets: set('Main', ['A1', 'A2']),
        mappings: repeat(rawMapping('Main', [['A1', 'Key.1']])) + '\n' + other(rawMapping('Main', [['A2', 'Key.2']])) + '\n'
          + repeat(rawMapping('Main', [['A1', 'Key.3']])),
        grants: grant('Set10', 'A1') + grant('Add1', 'A2'),
        loadIssue: /is repeated \(§11\.5\)/,
      });
      expect(w.getSnapshot().refusedBindings).toEqual([{
        set: 'Main', code: 'data-refused',
        reason: `2 mappings for set "Main" with ${label === 'PC' ? 'Platform PC' : 'no Platform'}: none applies`,
      }]);
      for (const k of ['Key.1', 'Key.3']) { w.setRawInput(k, 1); w.advance(0.25); w.setRawInput(k, 0); w.advance(0.25); }
      expect(hits(w)).toBe(0);
      w.setRawInput('Key.2', 1);
      w.advance(0.25);
      expect(hits(w)).toBe(1);
    });
  }

  test('an input held when its set becomes active starts no hold there; the next press does', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Gated', ['Act'], 'activationTags: { requiredTags: [State.Busy] }\n'),
      mappings: rawMapping('Gated', [['Act', 'Key.Space', hold(0.25)]]),
    });
    w.setRawInput('Key.Space', 1);
    w.advance(0.25);
    w.controller('p').applyEffect('Busy'); // Gated becomes active at 0.5 under the held input
    w.advance(0.25);
    w.advance(2);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0);
    w.advance(0.25); // t=2.75
    w.setRawInput('Key.Space', 1);
    w.advance(0.25); // pressed at 3, due 3.25
    w.advance(0.125);
    expect(hits(w)).toBe(0);
    w.advance(0.125); // t=3.25
    expect(hits(w)).toBe(1);
  });
});

describe('per-set buffering (§11.7)', () => {
  test("a set's MaxBufferSize drops the oldest entry of that set only", () => {
    // Set A (max 1) and B (max 2) share one buffer. both grants fail while Busy.
    const w = world({
      actions: action('Act', 'OnPressed') + '\n' + action('B1', 'OnPressed'),
      sets: set('A', ['Act'], 'inputBuffer: { enabled: true, bufferWindow: 0.15, maxBufferSize: 1 }\n') + '\n'
        + set('B', ['B1'], 'inputBuffer: { enabled: true, bufferWindow: 1, maxBufferSize: 2 }\n'),
      mappings: mapping('A', { Act: ['Key.Space'] }) + '\n' + mapping('B', { B1: ['Key.E'] }),
      grants: '  - abilityClass: Count\n    inputId: Act\n  - abilityClass: Count\n    inputId: B1\n',
      tasks: '  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\nactivationBlockedTags: [State.Busy]\n',
    });
    const h = w.controller('p').applyEffect('Busy').handle!;
    const tap = (k: string) => { w.setRawInput(k, 1); w.setRawInput(k, 0); };
    tap('Key.E'); // B entry at 0.1
    w.advance(0.1);
    tap('Key.Space'); // A entry
    w.advance(0.1);
    tap('Key.Space'); // second A entry: drops the first A entry, not the B entry
    w.advance(0.1);
    w.advance(0.2); // t=0.5: A@0.3 has expired (window 0.15), B@0.1 has not (window 1)
    expect(hits(w)).toBe(0);
    // Dropping the oldest entry of the whole buffer would have lost B.
    w.controller('p').removeEffect(h);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  const blocked = '  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\nactivationBlockedTags: [State.Busy]\n';

  test('an entry whose recorded set stops being active is discarded, even if another active set has its Action', () => {
    // Press while Busy: through Hi (Priority 1, active only while Busy). Busy ends: Lo still has Act.
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Hi', ['Act'], 'priority: 1\nactivationTags: { requiredTags: [State.Busy] }\ninputBuffer: { enabled: true, bufferWindow: 1, maxBufferSize: 2 }\n') + '\n'
        + set('Lo', ['Act'], 'inputBuffer: { enabled: true, bufferWindow: 1, maxBufferSize: 2 }\n'),
      mappings: mapping('Hi', { Act: ['Key.Space'] }) + '\n' + mapping('Lo', { Act: ['Key.Space'] }),
      tasks: blocked,
    });
    const h = w.controller('p').applyEffect('Busy').handle!;
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    w.controller('p').removeEffect(h);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('a hold that completes and activates nothing is buffered, stamped with its completion instant', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'inputBuffer: { enabled: true, bufferWindow: 0.15, maxBufferSize: 2 }\n'),
      mappings: rawMapping('Main', [['Act', 'Key.Space', '    holdThreshold: 0.3\n']]),
      tasks: blocked,
    });
    const h = w.controller('p').applyEffect('Busy').handle!;
    w.setRawInput('Key.Space', 1);
    w.advance(0.1); // pressed at 0.1
    w.advance(0.3); // the hold completes at 0.4, blocked: buffered at 0.4
    expect(hits(w)).toBe(0);
    w.controller('p').removeEffect(h);
    w.advance(0.1); // t=0.5: within the window of 0.4, outside that of the press
    expect(hits(w)).toBe(1);
  });
});

describe('OnTap (§11.2)', () => {
  /** `Act` (OnTap, TapThreshold given) on Key.Space in `Main`, blocked by State.Busy. */
  const tap = (threshold?: number, extra: Partial<Parameters<typeof world>[0]> = {}) => world({
    actions: doc('input_action', `name: Act\nvalueType: Digital\ntriggerBehavior: OnTap\n${threshold === undefined ? '' : `tapThreshold: ${threshold}\n`}`),
    sets: set('Main', ['Act'], 'activationTags: { blockedTags: [State.Busy] }\n'),
    mappings: mapping('Main', { Act: ['Key.Space'] }),
    ...extra,
  });

  test('a release within TapThreshold fires once, at the release', () => {
    const w = tap(0.5);
    w.setRawInput('Key.Space', 1);
    w.advance(0.25);
    w.advance(0.25);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 0);
    w.advance(0.25);
    expect(hits(w)).toBe(1);
    w.advance(0.25);
    expect(hits(w)).toBe(1);
  });

  test('a release exactly TapThreshold after the press fires; a later one does not', () => {
    const at = tap(0.5);
    at.setRawInput('Key.Space', 1);
    at.advance(0.25); // pressed at 0.25
    at.advance(0.5);
    at.setRawInput('Key.Space', 0);
    at.advance(0); // released at 0.75
    expect(hits(at)).toBe(1);
    const late = tap(0.5);
    late.setRawInput('Key.Space', 1);
    late.advance(0.25);
    late.advance(0.5);
    late.advance(0.25);
    late.setRawInput('Key.Space', 0);
    late.advance(0); // released at 1
    expect(hits(late)).toBe(0);
  });

  test('the boundary is the press time plus the threshold, as a hold computes it, with 0.1 steps', () => {
    const w = tap(0.2);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1); // pressed at 0.1
    w.advance(0.1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1); // released at 0.1 + 0.1 + 0.1, which is 0.1 + 0.2
    expect(hits(w)).toBe(1);
  });

  test('a press and release between two updates is a tap of no duration', () => {
    const w = tap(0.5);
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('TapThreshold defaults to 0.2', () => {
    for (const [held, want] of [[0.125, 1], [0.25, 0]] as const) {
      const w = tap();
      w.setRawInput('Key.Space', 1);
      w.advance(0.25);
      w.advance(held);
      w.setRawInput('Key.Space', 0);
      w.advance(0);
      expect(hits(w)).toBe(want);
    }
  });

  test('an action turned off by its set stopping is not released: no tap (§11.10 rule 6)', () => {
    const w = tap(0.5);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    const h = w.controller('p').applyEffect('Busy').handle!;
    w.advance(0.1);
    w.controller('p').removeEffect(h);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
  });

  test('an action turned off by hiding is not released: no tap (§11.10 "A hidden Action")', () => {
    const w = world({
      actions: doc('input_action', 'name: Act\nvalueType: Digital\ntriggerBehavior: OnTap\ntapThreshold: 1\n') + '\n'
        + doc('input_action', 'name: Alt\nvalueType: Digital\n'),
      sets: set('Main', ['Act', 'Alt']),
      mappings: rawMapping('Main', [['Act', 'Key.1'], ['Alt', 'Key.LeftShift+Key.1', '    priority: 1\n']]),
    });
    w.setRawInput('Key.1', 1);
    w.setRawInput('Key.LeftShift', 1); // Act hidden: off without a release
    w.setRawInput('Key.LeftShift', 0);
    w.setRawInput('Key.1', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.1', 1);
    w.setRawInput('Key.1', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a press held when the set becomes active is no tap; the next press is (§11.10 rule 5)', () => {
    const w = tap(0.5, { sets: set('Main', ['Act'], 'activationTags: { requiredTags: [State.Busy] }\n') });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.controller('p').applyEffect('Busy');
    w.advance(0.1); // the set becomes active under the held key
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('with a HoldThreshold, the tap is measured from the hold completing; released before it, nothing', () => {
    const w = world({
      actions: doc('input_action', 'name: Act\nvalueType: Digital\ntriggerBehavior: OnTap\ntapThreshold: 0.25\n'),
      sets: set('Main', ['Act']),
      mappings: rawMapping('Main', [['Act', 'Key.Space', '    holdThreshold: 0.5\n']]),
    });
    w.setRawInput('Key.Space', 1);
    w.advance(0.25); // pressed at 0.25
    w.advance(0.25);
    w.setRawInput('Key.Space', 0);
    w.advance(0); // released at 0.5, before the hold completes at 0.75
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Space', 1);
    w.advance(0.25); // pressed at 0.75, on at 1.25
    w.advance(0.75);
    w.setRawInput('Key.Space', 0);
    w.advance(0); // released at 1.5: 0.25 after it turned on
    expect(hits(w)).toBe(1);
  });

  test('a tap that activates nothing is buffered, stamped with its release (§11.7)', () => {
    const w = world({
      actions: doc('input_action', 'name: Act\nvalueType: Digital\ntriggerBehavior: OnTap\ntapThreshold: 0.25\n'),
      sets: set('Main', ['Act'], 'inputBuffer: { enabled: true, bufferWindow: 0.15, maxBufferSize: 2 }\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }),
      tasks: '  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\nactivationBlockedTags: [State.Busy]\n',
    });
    const h = w.controller('p').applyEffect('Busy').handle!;
    w.setRawInput('Key.Space', 1);
    w.advance(0.1); // pressed at 0.1
    w.setRawInput('Key.Space', 0);
    w.advance(0.1); // released at 0.2: a tap, blocked, buffered at 0.2
    expect(hits(w)).toBe(0);
    w.controller('p').removeEffect(h);
    w.advance(0.1); // t=0.3: within the window of the release, outside that of the press
    expect(hits(w)).toBe(1);
  });
});

describe('Axis2D and Axis3D bindings (§11.5, §11.6)', () => {
  const modifier = (name: string, type: string, params = '') =>
    doc('input_modifier', `name: ${name}\ntype: ${type}\n${params ? `params: { ${params} }\n` : ''}`);
  /** `Move` (Axis2D) and `Look` (Axis2D, WhileHeld, bound to `Count`), with the binding lines and modifiers given. */
  const axes = (bindings: string, modifiers: string[] = [], opts: { ignoreIssues?: boolean; loadIssue?: RegExp } = {}) => world({
    actions: [
      doc('input_action', 'name: Move\nvalueType: Axis2D\ntriggerBehavior: WhileHeld\n'),
      doc('input_action', 'name: Look\nvalueType: Axis2D\ntriggerBehavior: WhileHeld\n'),
      doc('input_action', 'name: Hand\nvalueType: Axis3D\ntriggerBehavior: WhileHeld\n'),
      ...modifiers,
    ].join('\n'),
    sets: set('Main', ['Move', 'Look', 'Hand']),
    mappings: doc('input_mapping', `actionSet: Main\nplatform: PC\nbindings:\n${bindings}`),
    grants: '  - abilityClass: Count\n    inputId: Look\n',
    ...opts,
  });
  const stick = (input: string, mods: string[] = [], action = 'Move') =>
    `  - action: ${action}\n    inputs:\n      - { device: Gamepad, input: ${input} }\n${mods.length ? `    modifiers: [${mods.join(', ')}]\n` : ''}`;
  const pair = (mods: string[] = [], action = 'Move') =>
    `  - action: ${action}\n    inputs:\n      - { device: Gamepad, input: Gamepad.LeftStick.X }\n      - { device: Gamepad, input: Gamepad.LeftStick.Y }\n${mods.length ? `    modifiers: [${mods.join(', ')}]\n` : ''}`;
  const move = (w: World, x: number, y: number) => {
    w.setRawInput('Gamepad.LeftStick.X', x);
    w.setRawInput('Gamepad.LeftStick.Y', y);
    return w.getSnapshot().actions.Move as number[];
  };
  const close = (got: readonly number[], want: readonly number[]) => want.forEach((c, i) => expect(got[i]).toBeCloseTo(c, 12));

  test('two single-axis inputs are X and Y; the mover reads the value', () => {
    const w = axes(pair());
    close(move(w, 0.25, -0.5), [0.25, -0.5]);
    const p = w.getSnapshot().instances.find((i) => i.id === 'p')!;
    close(p.intent!.velocity, [1.25, 0, 2.5]);
  });

  test('one input that reports a 2D vector reads its .X and .Y inputs', () => {
    close(move(axes(stick('Gamepad.LeftStick')), 0.25, 0.5), [0.25, 0.5]);
  });

  test('AxisInvert and AxisScale act per component', () => {
    const w = axes(pair(['Inv', 'Scale']), [modifier('Inv', 'AxisInvert', 'invertY: true'), modifier('Scale', 'AxisScale', 'scaleX: 2')]);
    close(move(w, 0.25, 0.5), [0.5, -0.5]);
  });

  test('Sensitivity: MultiplierX and MultiplierY, each defaulting to Multiplier', () => {
    close(move(axes(pair(['S']), [modifier('S', 'Sensitivity', 'multiplier: 2, multiplierY: 3')]), 0.25, 0.25), [0.5, 0.75]);
  });

  test('an Axial DeadZone rescales each component: 0 at or below I, sign at or above O, (a - I) / (O - I) between', () => {
    const w = axes(pair(['D']), [modifier('D', 'DeadZone', 'innerThreshold: 0.2, outerThreshold: 0.6')]);
    close(move(w, 0.1, 0.4), [0, 0.5]);
    close(move(w, 0.2, -0.3), [0, -0.25]); // at I: 0
    close(move(w, 0.6, -0.9), [1, -1]); // at O and beyond: sign
  });

  test('a Radial DeadZone rescales the length: zero at or below I, v / m at or above O, (v / m)(m - I) / (O - I) between', () => {
    const w = axes(pair(['D']), [modifier('D', 'DeadZone', 'innerThreshold: 0.2, outerThreshold: 0.4, deadZoneShape: Radial')]);
    close(move(w, 0.09, 0.12), [0, 0]); // 0.15 < 0.2
    close(move(w, 0.12, 0.16), [0, 0]); // 0.2, at I
    close(move(w, 0.18, 0.24), [0.3, 0.4]); // 0.3: half way, length 0.5
    close(move(w, 0.24, 0.32), [0.6, 0.8]); // 0.4, at O: length 1
    close(move(w, 0.3, 0.4), [0.6, 0.8]); // 0.5 > 0.4: length 1
  });

  test('a Radial DeadZone on Axis3D uses the 3D length', async () => {
    const { vectorModifierStep } = await import('../src/input.ts');
    const dz = vectorModifierStep({ name: 'D', type: 'DeadZone', params: { innerThreshold: 0.5, outerThreshold: 1.5, deadZoneShape: 'Radial' } }, 3);
    if (typeof dz === 'string') throw new Error(dz);
    close(dz([0.3, 0, 0.4]), [0, 0, 0]); // m = 0.5, at I
    const m = Math.hypot(0.1, 0.1, 0.6); // above I, though X and Y alone have length 0.14
    close(dz([0.1, 0.1, 0.6]), [0.1, 0.1, 0.6].map((c) => (c / m) * (m - 0.5)));
    close(dz([2 / 3, 2 / 3, 1 / 3]), [1 / 3, 1 / 3, 1 / 6]); // m = 1: (v / m) × 0.5
    close(dz([0, 3, 4]), [0, 0.6, 0.8]);
  });

  test('Sensitivity on Axis3D: MultiplierX, MultiplierY and MultiplierZ, each defaulting to Multiplier', async () => {
    const { vectorModifierStep } = await import('../src/input.ts');
    const s = vectorModifierStep({ name: 'S', type: 'Sensitivity', params: { multiplier: 2, multiplierX: 3, multiplierZ: -1 } }, 3);
    if (typeof s === 'string') throw new Error(s);
    close(s([1, 1, 1]), [3, 2, -1]);
    const d = vectorModifierStep({ name: 'S', type: 'Sensitivity', params: { multiplier: 2 } }, 3);
    if (typeof d === 'string') throw new Error(d);
    close(d([1, 0.5, 0.25]), [2, 1, 0.5]);
  });

  test('a ResponseCurve on a vector applies to its length and keeps the direction: v × f(m) / m', () => {
    close(move(axes(pair(['E']), [modifier('E', 'ResponseCurve', 'curveType: Exponential, exponent: 2')]), 0.3, 0.4), [0.15, 0.2]); // f(0.5) = 0.25
    const s = axes(pair(['S']), [modifier('S', 'ResponseCurve', 'curveType: SCurve')]);
    close(move(s, 0.3, 0.4), [0.3, 0.4]); // f(0.5) = 0.5
    close(move(s, 0.15, 0.2), [0.09375, 0.125]); // f(0.25) = 0.15625
    close(move(s, 1.2, 1.6), [0.6, 0.8]); // f(2) = f(1) = 1
    close(move(s, 0, 0), [0, 0]);
  });

  test('Clamp acts per component', () => {
    close(move(axes(pair(['K']), [modifier('K', 'Clamp', 'min: -0.25, max: 0.5')]), 0.75, -0.5), [0.5, -0.25]);
  });

  test('TriggerThreshold acts per component: sign(c) strictly above PressThreshold, else 0', () => {
    const w = axes(pair(['T']), [modifier('T', 'TriggerThreshold', 'pressThreshold: 0.5')]);
    close(move(w, 0.6, -0.6), [1, -1]);
    close(move(w, 0.5, -0.51), [0, -1]);
    close(move(w, 0.2, 0.3), [0, 0]);
  });

  test('RadialScaling clamps the magnitude to MaxRadius; Normalize gives length 1, zero stays zero', () => {
    close(move(axes(pair(['R']), [modifier('R', 'RadialScaling', 'maxRadius: 0.25')]), 0.3, 0.4), [0.15, 0.2]);
    close(move(axes(pair(['R']), [modifier('R', 'RadialScaling', 'maxRadius: 0.25')]), 0.06, 0.08), [0.06, 0.08]);
    const n = axes(pair(['Norm']), [modifier('Norm', 'Normalize')]);
    close(move(n, 0.03, 0.04), [0.6, 0.8]);
    close(move(n, 0, 0), [0, 0]);
  });

  test('AxisSwizzle YXZ swaps X and Y; ZYX on a 2D value takes Z, which is 0', () => {
    close(move(axes(pair(['W']), [modifier('W', 'AxisSwizzle', 'swizzleOrder: YXZ')]), 0.25, 0.5), [0.5, 0.25]);
    close(move(axes(pair(['W']), [modifier('W', 'AxisSwizzle', 'swizzleOrder: ZYX')]), 0.25, 0.5), [0, 0.5]);
  });

  test('AxisSwizzle: letter i names the source of output i; XY and YX on two components; a missing component gives 0', async () => {
    const { vectorModifierStep } = await import('../src/input.ts');
    const on = (order: string, v: number[]) => {
      const s = vectorModifierStep({ name: 'W', type: 'AxisSwizzle', params: { swizzleOrder: order } }, v.length as 2 | 3);
      if (typeof s === 'string') throw new Error(s);
      return s(v);
    };
    const v = [1, 2, 3];
    expect(on('XYZ', v)).toEqual([1, 2, 3]);
    expect(on('XZY', v)).toEqual([1, 3, 2]);
    expect(on('YXZ', v)).toEqual([2, 1, 3]);
    expect(on('YZX', v)).toEqual([2, 3, 1]); // a cycle: sources, not destinations ([3, 1, 2])
    expect(on('ZXY', v)).toEqual([3, 1, 2]);
    expect(on('ZYX', v)).toEqual([3, 2, 1]);
    expect(on('XY', v)).toEqual([1, 2, 3]);
    expect(on('YX', v)).toEqual([2, 1, 3]);
    expect(on('YX', [1, 2])).toEqual([2, 1]);
    expect(on('XY', [1, 2])).toEqual([1, 2]);
    expect(on('ZXY', [1, 2])).toEqual([0, 1]); // Z is missing on a 2D value
    expect(on('YZX', [1, 2])).toEqual([2, 0]);
  });

  test('a SwizzleOrder that is not one of the eight valid strings is data-refused', () => {
    for (const order of ['XX', 'XYZW', 'xyz', 'X']) {
      // The schema refuses the modifier document itself, so the binding names an unknown modifier.
      const w = axes(pair(['W']) + pair(), [modifier('W', 'AxisSwizzle', `swizzleOrder: ${order}`)], { loadIssue: /swizzleOrder/ });
      expect(w.getSnapshot().refusedBindings.map((r) => [r.action, r.code]), order).toEqual([['Move', 'data-refused']]);
    }
  });

  test('modifiers that change nothing on a vector are accepted: Linear curves, Clamp without bounds', () => {
    const w = axes(pair(['L', 'E', 'C', 'K']), [
      modifier('L', 'ResponseCurve', 'curveType: Linear'), modifier('E', 'ResponseCurve', 'curveType: Exponential'),
      modifier('C', 'ResponseCurve', 'curveType: Custom'), modifier('K', 'Clamp'),
    ]);
    expect(w.getSnapshot().refusedBindings).toEqual([]);
    close(move(w, 0.25, 0.5), [0.25, 0.5]);
  });

  test('a composite takes the pipeline too: Right - Left is X, Up - Down is Y, normalised', () => {
    const w = axes(`  - action: Move\n    compositeInputs:\n      up: { device: Keyboard, input: Key.W }\n      down: { device: Keyboard, input: Key.S }\n      left: { device: Keyboard, input: Key.A }\n      right: { device: Keyboard, input: Key.D }\n    modifiers: [Scale]\n`,
      [modifier('Scale', 'AxisScale', 'scaleX: 0.5')]);
    w.setRawInput('Key.D', 1);
    w.setRawInput('Key.W', 1);
    close(w.getSnapshot().actions.Move as number[], [Math.SQRT1_2 / 2, Math.SQRT1_2]);
  });

  test('an axis binding is on when its value after modifiers is nonzero (§11.10 rule 2)', () => {
    const w = axes(pair(['D'], 'Look'), [modifier('D', 'DeadZone', 'innerThreshold: 0.3, deadZoneShape: Radial')]);
    w.setRawInput('Gamepad.LeftStick.X', 0.2);
    w.setRawInput('Gamepad.LeftStick.Y', 0.2);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Gamepad.LeftStick.Y', -0.3);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('the highest-Priority binding with a nonzero value gives the value', () => {
    const w = axes(pair() + stick('Gamepad.RightStick') + '    priority: 1\n');
    close(move(w, 0.25, 0), [0.25, 0]);
    w.setRawInput('Gamepad.RightStick.Y', 0.5);
    close(w.getSnapshot().actions.Move as number[], [0, 0.5]);
  });

  test('an Axis3D binding of three inputs, with AxisScale on Z', async () => {
    const { InputRouter } = await import('../src/index.ts');
    const files = [
      doc('input_action', 'name: Hand\nvalueType: Axis3D\ntriggerBehavior: WhileHeld\n'),
      doc('input_modifier', 'name: Z\ntype: AxisScale\nparams: { scaleZ: -2 }\n'),
      set('Main', ['Hand']),
      doc('input_mapping', 'actionSet: Main\nbindings:\n  - action: Hand\n    inputs:\n      - { device: Gyro, input: Gyro.Pitch }\n      - { device: Gyro, input: Gyro.Yaw }\n      - { device: Gyro, input: Gyro.Roll }\n    modifiers: [Z]\n'),
    ];
    const { game } = loadGame([{ path: 'g.yaml', text: files.join('\n') }]);
    const router = new InputRouter(game);
    router.process([['Gyro.Pitch', 0.5], ['Gyro.Roll', 0.25]], () => router.sets, () => {}, 0);
    expect(router.vectorValue('Hand', router.sets)).toEqual([0.5, 0, -0.5]);
    expect(router.refusedBindings()).toEqual([]);
  });

  test.each([
    ['Custom', 'Custom', 'calculatorClass: X', 'Move'],
    ['Custom on Axis3D', 'Custom', 'calculatorClass: X', 'Hand'],
  ])('%s is left out and listed as not-implemented', (_label, type, params, action) => {
    const bind = action === 'Hand'
      ? '  - action: Hand\n    inputs:\n      - { device: Gyro, input: Gyro.Pitch }\n      - { device: Gyro, input: Gyro.Yaw }\n      - { device: Gyro, input: Gyro.Roll }\n    modifiers: [M]\n'
      : pair(['M']);
    const w = axes(bind + pair(), [modifier('M', type, params)]);
    expect(w.getSnapshot().refusedBindings.map((r) => [r.action, r.code])).toEqual([[action, 'not-implemented']]);
    if (action === 'Move') close(move(w, 0.25, 0.5), [0.25, 0.5]); // the other binding still works
  });

  test('Forward or Backward on an Axis2D composite is an authoring error: data-refused', () => {
    const w = axes('  - action: Move\n    compositeInputs:\n      up: { device: Keyboard, input: Key.W }\n      forward: { device: Keyboard, input: Key.R }\n'
      + '  - action: Look\n    compositeInputs:\n      backward: { device: Keyboard, input: Key.F }\n', [], { loadIssue: /forward is set for Axis2D action 'Move'/ });
    expect(w.getSnapshot().refusedBindings.map((r) => [r.action, r.code])).toEqual([['Move', 'data-refused'], ['Look', 'data-refused']]);
  });

  test('an Axis3D composite: X = Right - Left, Y = Up - Down, Z = Forward - Backward, scaled to length 1 when longer', async () => {
    const { InputRouter } = await import('../src/index.ts');
    const slots = ['up: Key.Q', 'down: Key.E', 'left: Key.A', 'right: Key.D', 'forward: Key.W', 'backward: Key.S'];
    const files = [
      doc('input_action', 'name: Hand\nvalueType: Axis3D\ntriggerBehavior: WhileHeld\n'), set('Main', ['Hand']),
      doc('input_mapping', `actionSet: Main\nbindings:\n  - action: Hand\n    compositeInputs:\n${slots.map((x) => { const [k, i] = x.split(': '); return `      ${k}: { device: Keyboard, input: ${i} }\n`; }).join('')}`),
    ];
    const { game } = loadGame([{ path: 'g.yaml', text: files.join('\n') }]);
    const router = new InputRouter(game);
    expect(router.refusedBindings()).toEqual([]);
    const value = (keys: string[]) => router.vectorValue('Hand', router.sets, (i) => (keys.includes(i) ? 1 : 0))!;
    expect(value(['Key.W'])).toEqual([0, 0, 1]);
    close(value(['Key.S', 'Key.A']), [-Math.SQRT1_2, 0, -Math.SQRT1_2]);
    const all = value(['Key.D', 'Key.Q', 'Key.W']);
    all.forEach((c) => expect(c).toBeCloseTo(1 / Math.sqrt(3), 12));
    // Opposite keys cancel: zero, so the binding is off.
    expect(value(['Key.W', 'Key.S'])).toEqual([0, 0, 0]);
    // A slot is 1 while held, whatever its raw value.
    expect(router.vectorValue('Hand', router.sets, (i) => (i === 'Key.W' ? 0.25 : 0))).toEqual([0, 0, 1]);
  });

  test('opposite composite keys held together give zero and the binding is off', () => {
    const w = axes('  - action: Look\n    compositeInputs:\n      up: { device: Keyboard, input: Key.W }\n      down: { device: Keyboard, input: Key.S }\n');
    w.setRawInput('Key.W', 1); // on: one trigger
    w.setRawInput('Key.S', 1); // cancels: off
    w.advance(0.1);
    w.advance(0.1); // no WhileHeld repeat: the action is off
    expect(hits(w)).toBe(1);
    w.setRawInput('Key.S', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
  });

  test('a Move whose bindings are all refused gives zeros, not WASD or the refused composite', () => {
    const w = axes('  - action: Move\n    compositeInputs:\n      up: { device: Keyboard, input: Key.W }\n    modifiers: [S]\n',
      [modifier('S', 'Custom', 'calculatorClass: X')]);
    w.setRawInput('Key.W', 1);
    expect(w.getSnapshot().actions.Move).toEqual([0, 0]);
  });

  test('an Axis2D binding with neither two inputs nor one 2D input is data-refused', () => {
    const w = axes(stick('Gamepad.LeftTrigger'), [], { ignoreIssues: true });
    expect(w.getSnapshot().refusedBindings.map((r) => [r.action, r.input, r.code])).toEqual([['Move', 'Gamepad.LeftTrigger', 'data-refused']]);
  });
});

describe('local players (§11.9)', () => {
  const two = (trigger: string, extra: Partial<Parameters<typeof world>[0]> = {}) =>
    basic(trigger, { placements: ['    playerIndex: 0\n', '    playerIndex: 1\n'], ...extra });

  test('each player drives the instance with its PlayerIndex; held state is per player', () => {
    const w = two('WhileHeld');
    expect(w.getSnapshot().instances.map((i) => i.controlled)).toEqual([true, true]);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([2, 0]);
    w.setRawInput('Key.Space', 1, 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([2, 2]);
  });

  test('a press by one player does not complete the other player\'s chord or press', () => {
    const w = basic('OnPressed', {
      placements: ['    playerIndex: 0\n', '    playerIndex: 1\n'], mappings: mapping('Main', { Act: ['Key.LeftShift+Key.1'] }),
    });
    w.setRawInput('Key.LeftShift', 1, 0);
    w.setRawInput('Key.1', 1, 1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
    w.setRawInput('Key.1', 1, 0);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 0]);
  });

  test('each player\'s sets follow the tags of its own instance', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'activationTags: { blockedTags: [State.Busy] }\n') + '\n' + set('Vehicle', ['Act'], 'activationTags: { requiredTags: [State.Busy] }\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }) + '\n' + mapping('Vehicle', { Act: ['Key.E'] }),
      placements: ['    playerIndex: 0\n', '    playerIndex: 1\n'],
    });
    w.controller('q').applyEffect('Busy');
    w.advance(0.1);
    expect(w.getSnapshot().players?.map((p) => [p.index, p.instance, p.actionSets])).toEqual([[0, 'p', ['Main']], [1, 'q', ['Vehicle']]]);
    expect(w.getSnapshot().actionSets).toEqual(['Main']);
    w.setRawInput('Key.Space', 1, 1);
    w.setRawInput('Key.E', 1, 0);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
    w.setRawInput('Key.E', 1, 1);
    w.setRawInput('Key.Space', 1, 0);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 1]);
  });

  test('each player has its own input buffer (§11.7)', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'inputBuffer: { enabled: true, bufferWindow: 0.3, maxBufferSize: 2 }\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }),
      tasks: '  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\nactivationBlockedTags: [State.Busy]\n',
      placements: ['    playerIndex: 0\n', '    playerIndex: 1\n'],
    });
    const hp = w.controller('p').applyEffect('Busy').handle!;
    w.controller('q').applyEffect('Busy');
    w.setRawInput('Key.Space', 1, 0);
    w.advance(0.1); // p blocked: buffered in player 0's buffer; q pressed nothing
    w.controller('p').removeEffect(hp);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 0]);
  });

  test('the mover moves each controlled instance from its own player\'s Move', () => {
    const w = basic('OnPressed', { placements: ['    playerIndex: 0\n', '    playerIndex: 1\n'] });
    w.setRawInput('Key.D', 1, 1);
    w.advance(0.1);
    const s = w.getSnapshot();
    expect(s.instances.map((i) => i.intent?.velocity[0])).toEqual([0, 5]);
    expect(s.actions.Move).toEqual([0, 0]);
    expect(s.players?.map((p) => p.actions.Move)).toEqual([[0, 0], [1, 0]]);
  });

  test('a one-player game has no players field; a bad player index is refused', () => {
    const w = basic('OnPressed');
    w.advance(0.1);
    expect('players' in w.getSnapshot()).toBe(false);
    expect(() => w.setRawInput('Key.Space', 1, -1)).toThrow(/player must be an integer from 0/);
    expect(() => w.setRawInput('Key.Space', 1, 0.5)).toThrow(/player must be an integer from 0/);
  });

  test('input to a player that controls nothing goes nowhere', () => {
    const w = basic('WhileHeld');
    w.setRawInput('Key.Space', 1, 3);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
  });
});

describe('remapping (§11.8)', () => {
  const ref = (bindingIndex: number, slot: number | string = 0) => ({ actionSet: 'Main', platform: 'PC', bindingIndex, slot });
  const kb = (input: string) => ({ device: 'Keyboard', input });
  const released = '  - type: WaitInputRelease\n    params: { inputId: Act }\n  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n';

  test('a remap takes effect at the next update, for its player only; the old input does nothing', () => {
    const w = basic('OnPressed', { placements: ['    playerIndex: 0\n', '    playerIndex: 1\n'] });
    expect(w.remapBinding('Act', 'Key.Space', 'Key.Q')).toEqual({ applied: true, changed: [ref(0)], conflicts: [] });
    expect(w.bindingsForAction('Act').map((b) => b.inputs.map((i) => i.input))).toEqual([['Key.Q'], ['Key.E']]);
    expect(w.bindingsForAction('Act', { player: 1 }).map((b) => b.inputs.map((i) => i.input))).toEqual([['Key.Space'], ['Key.E']]);
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Q', 1, 1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
    w.setRawInput('Key.Q', 1);
    w.setRawInput('Key.Space', 1, 1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 1]);
    expect(w.getBindingOverrides()).toEqual([{ actionSet: 'Main', platform: 'PC', action: 'Act', from: kb('Key.Space'), to: kb('Key.Q') }]);
    expect(w.getBindingOverrides(1)).toEqual([]);
  });

  test('a remap is processed in call order with input calls', () => {
    const w = basic('OnPressed');
    w.setRawInput('Key.Q', 1);
    w.remapBinding('Act', 'Key.Space', 'Key.Q');
    w.advance(0.1);
    // Q was pressed before the remap: held when the binding changed, it stays off until released.
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Q', 0);
    w.setRawInput('Key.Q', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a remap changes every rebindable binding of the action that uses the input, in any slot and every set', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act']) + '\n' + set('Alt', ['Act']),
      mappings: rawMapping('Main', [['Act', 'Key.Space'], ['Act', 'Key.LeftShift+Key.Space'], ['Act', 'Key.Space', '    isRebindable: false\n']])
        + '\n' + rawMapping('Alt', [['Act', 'Key.Space']]),
    });
    expect(w.remapBinding('Act', 'Key.Space', 'Key.Q').changed).toEqual([ref(0), ref(1, 1), { ...ref(0), actionSet: 'Alt' }]);
    expect(w.bindingsForAction('Act', { set: 'Main' }).map((b) => b.inputs.map((i) => i.input))).toEqual([['Key.Q'], ['Key.LeftShift', 'Key.Q'], ['Key.Space']]);
    // Only in one set when given.
    expect(w.remapBinding('Act', 'Key.Q', 'Key.R', { set: 'Alt' }).changed).toEqual([{ ...ref(0), actionSet: 'Alt' }]);
    expect(w.bindingsForAction('Act', { set: 'Main' })[0]!.inputs[0]!.input).toBe('Key.Q');
  });

  const twoActions = (other = '', otherInputs = 'Key.E') => world({
    actions: action('Act', 'OnPressed') + '\n' + action('Other', 'OnReleased'),
    sets: set('Main', ['Act', 'Other']),
    mappings: rawMapping('Main', [['Act', 'Key.Space'], ['Other', otherInputs, other]]),
    grants: '  - abilityClass: Count\n    inputId: Act\n  - abilityClass: Count\n    inputId: Other\n',
  });

  test('report (the default): the remap applies and lists the conflicts; a chord using the input in one slot counts', () => {
    const w = twoActions('', 'Key.LeftShift+Key.E');
    expect(w.remapBinding('Act', 'Key.Space', 'Key.E')).toEqual({ applied: true, changed: [ref(0)], conflicts: [ref(1, 1)] });
    expect(w.bindingsForAction('Other')[0]!.inputs.map((i) => i.input)).toEqual(['Key.LeftShift', 'Key.E']);
    expect(w.bindingsForAction('Act')[0]!.inputs[0]!.input).toBe('Key.E');
  });

  test('a conflict is a binding of another action: another binding of the same action is not one', () => {
    const w = world({ actions: action('Act', 'OnPressed'), sets: set('Main', ['Act']), mappings: rawMapping('Main', [['Act', 'Key.Space'], ['Act', 'Key.E']]) });
    expect(w.remapBinding('Act', 'Key.Space', 'Key.E', { mode: 'swap' })).toEqual({ applied: true, changed: [ref(0)], conflicts: [] });
  });

  test('swap: each conflicting slot takes the old input; conflicts are the swapped slots, also in changed', () => {
    const w = twoActions();
    expect(w.remapBinding('Act', 'Key.Space', 'Key.E', { mode: 'swap' })).toEqual({ applied: true, changed: [ref(0), ref(1)], conflicts: [ref(1)] });
    expect(w.bindingsForAction('Other')[0]!.inputs[0]!.input).toBe('Key.Space');
    expect(w.bindingsForAction('Act')[0]!.inputs[0]!.input).toBe('Key.E');
    expect(w.getBindingOverrides()).toEqual([
      { actionSet: 'Main', platform: 'PC', action: 'Act', from: kb('Key.Space'), to: kb('Key.E') },
      { actionSet: 'Main', platform: 'PC', action: 'Other', from: kb('Key.E'), to: kb('Key.Space') },
    ]);
  });

  test('every reason: a refused call changes nothing and says why', () => {
    const refused = (reason: string) => ({ applied: false, reason, changed: [], conflicts: [] });
    const fixed = twoActions('    isRebindable: false\n');
    expect(fixed.remapBinding('Other', 'Key.E', 'Key.Q')).toEqual(refused('NoMatch')); // not rebindable
    expect(fixed.remapBinding('Act', 'Key.Z', 'Key.Q')).toEqual(refused('NoMatch'));
    expect(fixed.remapBinding('Nope', 'Key.Space', 'Key.Q')).toEqual(refused('NoMatch'));
    expect(fixed.remapBinding('Act', 'Key.Space', 'Key.Q', { set: 'Nope' })).toEqual(refused('NoMatch'));
    expect(fixed.remapBinding('Act', 'Key.Space', 'Key.E', { mode: 'swap' })).toEqual(refused('SwapNotRebindable'));
    expect(fixed.remapBinding('Act', 'Key.Space', '')).toEqual(refused('InvalidInput'));
    expect(fixed.remapBinding('Act', 'Key.Space', 'Key.Nope')).toEqual(refused('InvalidInput'));
    expect(fixed.remapBinding('Act', 'Key.Space', { device: 'Keyboard', input: 'Gamepad.FaceBottom' })).toEqual(refused('InvalidInput'));
    expect(fixed.remapBinding('Act', 'Key.Space', { device: 'Joystick', input: 'Button1' })).toEqual(refused('InvalidInput'));
    expect(fixed.remapBinding('Act', 'Key.Space', 'Gamepad.LeftStick')).toEqual(refused('ComponentMismatch'));
    // Report mode still lists a conflict that is not rebindable.
    expect(fixed.remapBinding('Act', 'Key.Space', 'Key.E').conflicts).toEqual([ref(1)]);
    expect(fixed.getBindingOverrides()).toHaveLength(1);

    const chord = world({ actions: action('Act', 'OnPressed'), sets: set('Main', ['Act']), mappings: rawMapping('Main', [['Act', 'Key.LeftShift+Key.1']]) });
    expect(chord.remapBinding('Act', 'Key.1', 'Key.LeftShift')).toEqual(refused('DuplicateInput'));
    expect(chord.getBindingOverrides()).toEqual([]);
    // A swap into a chord that already holds the old input.
    const swapInto = twoActions('', 'Key.Space+Key.E');
    expect(swapInto.remapBinding('Act', 'Key.Space', 'Key.E', { mode: 'swap' })).toEqual(refused('DuplicateInput'));
    expect(swapInto.getBindingOverrides()).toEqual([]);
    // A bad mode or player is a programming error.
    expect(() => fixed.remapBinding('Act', 'Key.Space', 'Key.Q', { mode: 'warn' as 'report' })).toThrow(/mode must be/);
    expect(() => fixed.remapBinding('Act', 'Key.Space', 'Key.Q', { player: -1 })).toThrow(/player must be an integer from 0/);
  });

  const stick = () => world({
    actions: doc('input_action', 'name: Move\nvalueType: Axis2D\n'), sets: set('Main', ['Move']),
    mappings: doc('input_mapping', 'actionSet: Main\nplatform: PC\nbindings:\n  - action: Move\n    inputs:\n      - { device: Gamepad, input: Gamepad.LeftStick }\n'),
    grants: '  - abilityClass: Count\n    inputId: Move\n',
  });

  test('a remap may change the device when the component counts match', () => {
    const w = stick();
    expect(w.remapBinding('Move', 'Gamepad.LeftStick', 'Key.W').reason).toBe('ComponentMismatch');
    expect(w.remapBinding('Move', 'Gamepad.LeftStick', 'Gamepad.RightStick.X').reason).toBe('ComponentMismatch');
    expect(w.remapBinding('Move', 'Gamepad.LeftStick', 'Mouse.Axis').applied).toBe(true);
    w.setRawInput('Mouse.Axis', [1, 0]);
    w.advance(0.1);
    expect(w.getSnapshot().actions.Move).toEqual([1, 0]);

    const key = basic('OnPressed');
    expect(key.remapBinding('Act', { device: 'Keyboard', input: 'Key.Space' }, { device: 'Gamepad', input: 'Gamepad.FaceBottom' }).applied).toBe(true);
    expect(key.bindingsForAction('Act')[0]!.inputs).toEqual([{ slot: 0, device: 'Gamepad', input: 'Gamepad.FaceBottom' }]);
    const horn = { device: 'Custom', customDeviceName: 'Wheel', input: 'Horn' };
    expect(key.remapBinding('Act', 'Key.E', horn).applied).toBe(true);
    expect(key.bindingsForAction('Act')[1]!.inputs).toEqual([{ slot: 0, ...horn }]);
    key.setRawInput('Gamepad.FaceBottom', 1);
    key.advance(0.1);
    key.setRawInput('Gamepad.FaceBottom', 0);
    key.setRawInput('Horn', 1);
    key.advance(0.1);
    expect(hits(key)).toBe(2);
    // The custom input is named whole: another custom device does not match it.
    expect(key.remapBinding('Act', { ...horn, customDeviceName: 'Stick' }, 'Key.Q').reason).toBe('NoMatch');
    expect(key.remapBinding('Act', horn, 'Key.Q').applied).toBe(true);
    // A string that follows the Touch notation names a Touch input (§11.4).
    expect(key.remapBinding('Act', 'Key.Q', 'Touch.Button.Hint').applied).toBe(true);
    expect(key.bindingsForAction('Act')[1]!.inputs).toEqual([{ slot: 0, device: 'Touch', input: 'Touch.Button.Hint' }]);
  });

  test('remaps are per player: reset and load act on one player\'s remaps', () => {
    const w = basic('OnPressed', { placements: ['    playerIndex: 0\n', '    playerIndex: 1\n'] });
    w.remapBinding('Act', 'Key.Space', 'Key.Q', { player: 1 });
    w.remapBinding('Act', 'Key.E', 'Key.R');
    expect(w.getBindingOverrides(1)).toEqual([{ actionSet: 'Main', platform: 'PC', action: 'Act', from: kb('Key.Space'), to: kb('Key.Q') }]);
    w.resetBindings('Main');
    expect(w.getBindingOverrides()).toEqual([]);
    expect(w.getBindingOverrides(1)).toHaveLength(1);
    w.setRawInput('Key.Q', 1, 1);
    w.setRawInput('Key.Q', 1, 0);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 1]);
    w.setBindingOverrides([], 1);
    expect(w.getBindingOverrides(1)).toEqual([]);
    w.resetBindings('Nope');
    expect(w.getBindingOverrides()).toEqual([]);
  });

  test('a saved remap names its slot by content: it finds the slot at another position', () => {
    const a = twoActions();
    a.remapBinding('Act', 'Key.Space', 'Key.E', { mode: 'swap' });
    const saved = JSON.parse(JSON.stringify(a.getBindingOverrides()));
    // The same game with its bindings in the other order.
    const b = world({
      actions: action('Act', 'OnPressed') + '\n' + action('Other', 'OnReleased'),
      sets: set('Main', ['Act', 'Other']),
      mappings: rawMapping('Main', [['Other', 'Key.E'], ['Act', 'Key.Space']]),
    });
    b.setBindingOverrides(saved);
    expect(b.getBindingOverrides()).toEqual([saved[1], saved[0]]); // in b's binding order
    expect(b.bindingsForAction('Act')).toEqual([{ actionSet: 'Main', platform: 'PC', bindingIndex: 1, action: 'Act', rebindable: true, inputs: [{ slot: 0, ...kb('Key.E') }] }]);
    b.setRawInput('Key.E', 1);
    b.advance(0.1);
    expect(hits(b)).toBe(1);
  });

  test('a load drops the entries that no longer match, silently, and keeps the others', () => {
    const w = twoActions('    isRebindable: false\n');
    const entry = (action: string, from: string, to: unknown, extra = {}) => ({ actionSet: 'Main', platform: 'PC', action, from: kb(from), to, ...extra });
    const good = entry('Act', 'Key.Space', kb('Key.Q'));
    w.setBindingOverrides([
      entry('Act', 'Key.Z', kb('Key.R')), // no slot with that authored input
      entry('Gone', 'Key.Space', kb('Key.R')), // no such action
      entry('Act', 'Key.Space', kb('Key.R'), { actionSet: 'Gone' }), // no such set
      entry('Act', 'Key.Space', kb('Key.R'), { platform: 'Console' }), // no Console mapping
      entry('Other', 'Key.E', kb('Key.R')), // not rebindable
      entry('Act', 'Key.Space', kb('Key.Nope')), // not a valid input
      entry('Act', 'Key.Space', 'Gamepad.LeftStick'), // not a device input object
      entry('Act', 'Key.Space', { device: 'Gamepad', input: 'Gamepad.LeftStick' }), // two components for one
      null,
      good,
    ] as never);
    expect(w.getBindingOverrides()).toEqual([good]);
    expect(() => w.setBindingOverrides({} as never)).toThrow(/expected an array/);
    expect(w.getBindingOverrides()).toEqual([good]);
    // An entry that would put one input in two slots of a binding is dropped too.
    const chord = world({ actions: action('Act', 'OnPressed'), sets: set('Main', ['Act']), mappings: rawMapping('Main', [['Act', 'Key.LeftShift+Key.1']]) });
    chord.setBindingOverrides([{ actionSet: 'Main', platform: 'PC', action: 'Act', from: kb('Key.1'), to: kb('Key.LeftShift') }]);
    expect(chord.getBindingOverrides()).toEqual([]);
  });

  test('a load keeps an entry for another platform\'s mapping when it matches; it changes nothing here; reset drops it', () => {
    const w = world({
      actions: action('Act', 'OnPressed'), sets: set('Main', ['Act']),
      mappings: mapping('Main', { Act: ['Key.Space'] }) + '\n'
        + doc('input_mapping', 'actionSet: Main\nplatform: Console\nbindings:\n  - action: Act\n    inputs:\n      - { device: Gamepad, input: Gamepad.FaceBottom }\n'),
    });
    const pad = (input: string) => ({ device: 'Gamepad', input });
    const pc = { actionSet: 'Main', platform: 'PC', action: 'Act', from: kb('Key.Space'), to: kb('Key.Q') };
    const sw = { actionSet: 'Main', platform: 'Console', action: 'Act', from: pad('Gamepad.FaceBottom'), to: pad('Gamepad.FaceRight') };
    w.setBindingOverrides([sw, { ...sw, from: pad('Gamepad.FaceTop') }, pc]);
    expect(w.getBindingOverrides()).toEqual([pc, sw]);
    expect(w.bindingsForAction('Act').map((b) => [b.platform, b.inputs.map((i) => i.input)])).toEqual([['PC', ['Key.Q']]]);
    w.resetBindings('Main');
    expect(w.getBindingOverrides()).toEqual([]);
  });

  test('reset restores the set\'s authored inputs', () => {
    const w = basic('OnPressed');
    w.remapBinding('Act', 'Key.Space', 'Key.Q');
    w.resetBindings('Main');
    expect(w.getBindingOverrides()).toEqual([]);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  // §11.8 "A changed binding is released, then new".

  test('a held binding that is rebound turns off with no OnReleased; WaitInputRelease completes', () => {
    const w = basic('OnReleased', { tasks: released });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.controller('p').tryActivateAbility(w.controller('p').grantedAbilities()[0]!.handle);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.remapBinding('Act', 'Key.Space', 'Key.Q');
    w.advance(0.1);
    // Not released by the player: no OnReleased trigger; the action is no longer held, so the wait ends.
    expect(hits(w)).toBe(1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a rebound binding whose new input is held stays off until released, even when the action was on through its old input', () => {
    const w = basic('OnPressed', { tasks: released });
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Q', 1);
    w.advance(0.1); // on through Space: a press, Count waits for the release
    expect(hits(w)).toBe(0);
    w.remapBinding('Act', 'Key.Space', 'Key.Q');
    w.advance(0.1); // the binding turns off: the wait ends (+1); Q, held, does not press
    expect(hits(w)).toBe(1);
    w.setRawInput('Key.Q', 0);
    w.setRawInput('Key.Q', 1);
    w.advance(0.1); // the next press turns it on
    w.setRawInput('Key.Q', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
  });

  test('an action on through a binding the call does not change stays on; the changed one stays off until released', () => {
    const w = basic('WhileHeld');
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.E', 1);
    w.setRawInput('Key.Q', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    w.remapBinding('Act', 'Key.Space', 'Key.Q');
    w.advance(0.1); // still on through E
    expect(hits(w)).toBe(2);
    w.setRawInput('Key.E', 0);
    w.advance(0.1); // E released: off, though Q is held
    w.advance(0.1);
    expect(hits(w)).toBe(2);
    w.setRawInput('Key.Q', 0);
    w.setRawInput('Key.Q', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(3);
  });

  test('a hold in progress on a rebound binding is dropped', () => {
    const w = world({ actions: action('Act', 'OnPressed'), sets: set('Main', ['Act']), mappings: rawMapping('Main', [['Act', 'Key.Space', '    holdThreshold: 0.3\n']]) });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.remapBinding('Act', 'Key.Space', 'Key.Q');
    w.advance(0.1);
    w.advance(0.5);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.Q', 1);
    w.advance(0.1);
    w.advance(0.3);
    expect(hits(w)).toBe(1);
  });

  test('buffered entries are kept across a remap', () => {
    const w = world({
      actions: action('Act', 'OnPressed'),
      sets: set('Main', ['Act'], 'inputBuffer: { enabled: true, bufferWindow: 0.5, maxBufferSize: 2 }\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }),
      tasks: '  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\nactivationBlockedTags: [State.Busy]\n',
    });
    const h = w.controller('p').applyEffect('Busy').handle!;
    w.setRawInput('Key.Space', 1);
    w.advance(0.1); // blocked: buffered
    w.remapBinding('Act', 'Key.Space', 'Key.Q');
    w.advance(0.1);
    w.controller('p').removeEffect(h);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  test('a swapped binding of another action is released, then new: no OnReleased', () => {
    const w = twoActions();
    w.setRawInput('Key.E', 1);
    w.advance(0.1); // Other on
    w.remapBinding('Act', 'Key.Space', 'Key.E', { mode: 'swap' });
    w.advance(0.1); // Other's binding is now Space: off, no OnReleased; Act's is E, held: off until released
    w.setRawInput('Key.E', 0);
    w.advance(0.1);
    expect(hits(w)).toBe(0);
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });

  for (const how of ['reset', 'load'] as const) {
    test(`a binding changed by ${how} is released, then new`, () => {
      const w = basic('OnReleased', { tasks: released });
      w.remapBinding('Act', 'Key.Space', 'Key.Q');
      w.setRawInput('Key.Q', 1);
      w.setRawInput('Key.Space', 1);
      w.advance(0.1); // on through Q; Count waits for the release
      w.controller('p').tryActivateAbility(w.controller('p').grantedAbilities()[0]!.handle);
      if (how === 'reset') w.resetBindings('Main');
      else w.setBindingOverrides([]);
      w.advance(0.1); // off without OnReleased: the wait ends; Space, held, stays off
      expect(hits(w)).toBe(1);
      w.setRawInput('Key.Q', 0);
      w.setRawInput('Key.Space', 0);
      w.advance(0.1); // nothing was on: no OnReleased
      expect(hits(w)).toBe(1);
    });
  }
});

describe('a destroyed GC (§4.3, §11.9)', () => {
  test('its player is released at step 5, after its attempts are cancelled: a charged attack (WaitInputRelease) does not fire', () => {
    const w = basic('OnPressed', { tasks: '  - type: WaitInputRelease\n    params: { inputId: Act }\n  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n' });
    const p = w.controller('p');
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(p.grantedAbilities()[0]!.active).toBe(true);
    w.destroy('p');
    // Released first, the wait would have completed and Tick been applied while p still existed.
    expect(p.baseValue('Hits')).toBe(0);
    expect(p.destroyed).toBe(true);
    w.advance(0.1);
    expect(w.getSnapshot().instances.some((i) => i.controlled)).toBe(false);
  });
});

describe('a GC destroyed by what its own input fired (§4.3, §11.9)', () => {
  test('the destruction is carried out after the activation; routing goes on', () => {
    const w = basic('OnPressed');
    const p = w.controller('p');
    p.group.observer = { created: () => {}, effect: (gc, e) => { if (gc === p && e.event === 'applied' && e.effect === 'Tick') w.destroy('p'); }, ability: () => {} };
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(p.destroyed).toBe(true);
    expect(p.baseValue('Hits')).toBe(1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    expect(w.getSnapshot().instances.some((i) => i.controlled)).toBe(false);
    expect(w.instanceIds).toEqual(['q']);
  });
});

describe('a player changes GC (§11.9)', () => {
  const free = (trigger: string, extra: Partial<Parameters<typeof world>[0]> = {}) => basic(trigger, extra);
  const controlled = (w: World) => w.getSnapshot().instances.map((i) => i.controlled);

  test('control moves to another instance at the next update; input then goes to it', () => {
    const w = free('WhileHeld');
    w.setPlayerInstance(0, 'q');
    expect(controlled(w)).toEqual([true, false]);
    w.advance(0.1);
    expect(controlled(w)).toEqual([false, true]);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 1]);
    w.setRawInput('Key.D', 1);
    w.advance(0.1);
    expect(w.getSnapshot().instances.map((i) => i.intent?.velocity[0] ?? null)).toEqual([null, 5]);
  });

  test('a held action turns off with no OnReleased, and a WaitInputRelease on the old GC completes', () => {
    const w = free('OnReleased', { tasks: '  - type: WaitInputRelease\n    params: { inputId: Act }\n  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n' });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.controller('p').tryActivateAbility(w.controller('p').grantedAbilities()[0]!.handle);
    w.setPlayerInstance(0, 'q');
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 0]);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1); // released on q, where it never turned on: no OnReleased anywhere
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 0]);
  });

  test('an input already held stays off on the new GC until released', () => {
    const w = free('OnPressed');
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.setPlayerInstance(0, 'q');
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 0]);
    w.setRawInput('Key.Space', 0);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 1]);
  });

  test('a hold in progress is dropped', () => {
    const w = free('OnPressed', { mappings: rawMapping('Main', [['Act', 'Key.Space', '    holdThreshold: 0.3\n']]) });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.setPlayerInstance(0, 'q');
    w.advance(0.1);
    w.advance(0.5);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
  });

  test('the player\'s buffer is cleared: its entries were for the old GC', () => {
    const w = free('OnPressed', {
      sets: set('Main', ['Act'], 'inputBuffer: { enabled: true, bufferWindow: 0.5, maxBufferSize: 2 }\n'),
      tasks: '  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\nactivationBlockedTags: [State.Busy]\n',
    });
    w.controller('p').applyEffect('Busy');
    w.setRawInput('Key.Space', 1);
    w.advance(0.1); // blocked on p: buffered
    w.setPlayerInstance(0, 'q');
    w.advance(0.1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
  });

  test('abilities active on the old GC are not cancelled', () => {
    const w = free('OnPressed', { tasks: '  - type: WaitDelay\n    params: { duration: 0.25 }\n  - type: ApplyEffectToOwner\n    params: { effectClass: Tick }\n' });
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    w.setPlayerInstance(0, 'q');
    w.advance(0.1);
    w.advance(0.5);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([1, 0]);
  });

  test('the new GC\'s tags choose the player\'s sets', () => {
    const w = free('OnPressed', {
      sets: set('Main', ['Act'], 'activationTags: { blockedTags: [State.Busy] }\n') + '\n' + set('Vehicle', ['Act'], 'activationTags: { requiredTags: [State.Busy] }\n'),
      mappings: mapping('Main', { Act: ['Key.Space'] }) + '\n' + mapping('Vehicle', { Act: ['Key.E'] }),
    });
    w.controller('q').applyEffect('Busy');
    w.setPlayerInstance(0, 'q');
    w.advance(0.1);
    expect(w.getSnapshot().actionSets).toEqual(['Vehicle']);
    w.setRawInput('Key.E', 1);
    w.advance(0.1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 1]);
  });

  test('control is taken away and given to a player that had none', () => {
    const w = free('WhileHeld');
    w.setRawInput('Key.Space', 1, 1); // player 1 controls nothing yet; its input is held
    w.setPlayerInstance(0, null);
    w.setPlayerInstance(1, 'p');
    w.advance(0.1);
    expect(controlled(w)).toEqual([true, false]);
    expect(w.getSnapshot().players?.map((p) => [p.index, p.instance])).toEqual([[0, null], [1, 'p']]);
    expect(hits(w, 'p')).toBe(0); // held before control: off until released
    w.setRawInput('Key.Space', 1, 0);
    w.setRawInput('Key.Space', 0, 1);
    w.setRawInput('Key.Space', 1, 1);
    w.advance(0.1);
    expect(hits(w, 'p')).toBe(1);
    w.setPlayerInstance(1, null);
    w.advance(0.1);
    w.advance(0.1);
    expect(hits(w, 'p')).toBe(1);
    expect(controlled(w)).toEqual([false, false]);
    // Released while controlling nothing, then pressed once in control again: a press.
    w.setRawInput('Key.Space', 0, 1);
    w.advance(0.1);
    w.setPlayerInstance(1, 'p');
    w.advance(0.1);
    w.setRawInput('Key.Space', 1, 1);
    w.advance(0.1);
    expect(hits(w, 'p')).toBe(2);
  });

  test('bad calls are refused at the call', () => {
    const w = free('OnPressed', { placements: ['    playerIndex: 0\n', '    playerIndex: 1\n'] });
    expect(() => w.setPlayerInstance(0, 'nope')).toThrow(/unknown instance "nope"/);
    expect(() => w.setPlayerInstance(0, 'q')).toThrow(/controlled by player 1/);
    expect(() => w.setPlayerInstance(-1, 'q')).toThrow(/player must be an integer from 0/);
    // Once player 1 lets go of q (in call order), player 0 may take it.
    w.setPlayerInstance(1, null);
    w.setPlayerInstance(0, 'q');
    w.advance(0.1);
    expect(controlled(w)).toEqual([false, true]);
  });
});

describe('several local players (§11.10 "Several local players")', () => {
  const extra = [
    doc('gameplay_tag', 'tags:\n  - tag: GameplayCue.Ping\n'),
    doc('gameplay_effect', 'name: Ping\ndurationPolicy: Instant\ngameplayCues: [GameplayCue.Ping]\n'),
    doc('gameplay_ability', 'name: Pinger\ninstancing: Multiple\ntasks:\n  - type: ApplyEffectToOwner\n    params: { effectClass: Ping }\n'),
  ].join('\n');

  test('holds of all players due at one instant complete in the order they began, not by player', () => {
    for (const first of [1, 0]) {
      const w = world({
        actions: action('Act', 'OnPressed') + '\n' + extra, sets: set('Main', ['Act']),
        mappings: rawMapping('Main', [['Act', 'Key.Space', '    holdThreshold: 0.25\n']]),
        grants: '  - abilityClass: Pinger\n    inputId: Act\n',
        placements: ['    playerIndex: 0\n', '    playerIndex: 1\n'],
      });
      w.drainCues();
      w.setRawInput('Key.Space', 1, first);
      w.setRawInput('Key.Space', 1, 1 - first);
      w.advance(0.1);
      w.advance(0.5);
      expect(w.drainCues().map((c) => c.instance)).toEqual(first === 1 ? ['q', 'p'] : ['p', 'q']);
    }
  });

  const pinger = (sets: string, tasks = '') => world({
    actions: action('Act', 'WhileHeld') + '\n' + extra.replace('params: { effectClass: Ping }\n', `params: { effectClass: Ping }\n${tasks}`),
    sets, mappings: mapping('Main', { Act: ['Key.Space'] }),
    grants: '  - abilityClass: Pinger\n    inputId: Act\n',
    placements: ['    playerIndex: 0\n', '    playerIndex: 1\n'],
  });

  test('input calls of all players keep call order; WhileHeld repeats go by ascending player', () => {
    const w = pinger(set('Main', ['Act']));
    w.drainCues();
    w.setRawInput('Key.Space', 1, 1);
    w.setRawInput('Key.Space', 1, 0);
    w.advance(0.1);
    expect(w.drainCues().map((c) => c.instance)).toEqual(['q', 'p']);
    w.advance(0.1);
    expect(w.drainCues().map((c) => c.instance)).toEqual(['p', 'q']);
  });

  test('every player\'s buffer is drained before any player\'s WhileHeld repeat', () => {
    const w = pinger(set('Main', ['Act'], 'inputBuffer: { enabled: true, bufferWindow: 0.5, maxBufferSize: 2 }\n'), 'activationBlockedTags: [State.Busy]\n');
    const h = w.controller('q').applyEffect('Busy').handle!;
    w.drainCues();
    w.setRawInput('Key.Space', 1, 0);
    w.setRawInput('Key.Space', 1, 1); // blocked on q: buffered
    w.advance(0.1);
    expect(w.drainCues().map((c) => c.instance)).toEqual(['p']);
    w.controller('q').removeEffect(h);
    w.advance(0.1);
    // q's buffered entry, then the repeats: p, q. Player by player would give p, q, q.
    expect(w.drainCues().map((c) => c.instance)).toEqual(['q', 'p', 'q']);
  });
});

describe('OnDoubleTap (§11.2 "Taps")', () => {
  /** `Act` (OnDoubleTap, TapThreshold 0.25, DoubleTapWindow given) on Key.Space; `placements` as `world`. */
  const dtap = (window = 0.5, extra: Partial<Parameters<typeof world>[0]> = {}) => world({
    actions: doc('input_action', `name: Act\nvalueType: Digital\ntriggerBehavior: OnDoubleTap\ntapThreshold: 0.25\ndoubleTapWindow: ${window}\n`),
    sets: set('Main', ['Act']),
    mappings: mapping('Main', { Act: ['Key.Space'] }),
    ...extra,
  });
  /** Presses at the current time plus `wait`, releases `held` later; each call processed at its time. */
  const tapAt = (w: World, wait: number, held: number, player = 0) => {
    w.advance(wait);
    w.setRawInput('Key.Space', 1, player);
    w.advance(0);
    w.advance(held);
    w.setRawInput('Key.Space', 0, player);
    w.advance(0);
  };

  test('triggers at the release of the second tap; inclusive TapThreshold and DoubleTapWindow', () => {
    const w = dtap(0.5);
    tapAt(w, 0.25, 0.25); // pressed 0.25, released 0.5: held exactly TapThreshold, a tap
    expect(hits(w)).toBe(0);
    w.advance(0.5);
    w.setRawInput('Key.Space', 1);
    w.advance(0); // pressed at 1.0: exactly DoubleTapWindow after the release
    expect(hits(w)).toBe(0); // not at the press
    w.advance(0.25);
    w.setRawInput('Key.Space', 0);
    w.advance(0); // released at 1.25: the second tap completes
    expect(hits(w)).toBe(1);
  });

  test('a second press later than DoubleTapWindow is a new first tap', () => {
    const w = dtap(0.5);
    tapAt(w, 0.25, 0); // released 0.25
    tapAt(w, 0.75, 0); // pressed 1.0, 0.75 after: a new first tap
    expect(hits(w)).toBe(0);
    tapAt(w, 0.5, 0); // pressed 1.5, exactly 0.5 after 1.0
    expect(hits(w)).toBe(1);
  });

  test('a second press held longer than TapThreshold is no tap and gives nothing', () => {
    const w = dtap(0.5);
    tapAt(w, 0.25, 0);
    tapAt(w, 0.25, 0.5);
    expect(hits(w)).toBe(0);
  });

  test('a press held longer than TapThreshold clears the pending first tap', () => {
    const w = dtap(5);
    tapAt(w, 0.25, 0); // first tap
    tapAt(w, 0.25, 0.5); // too long: no tap, the first is cleared
    tapAt(w, 0.25, 0); // a new first tap, though within 5 s of the first
    expect(hits(w)).toBe(0);
    tapAt(w, 0.25, 0);
    expect(hits(w)).toBe(1);
  });

  test('a third tap starts a new pair: it does not pair with the second', () => {
    const w = dtap(0.5);
    for (let i = 0; i < 3; i++) { w.setRawInput('Key.Space', 1); w.setRawInput('Key.Space', 0); }
    w.advance(0.1);
    expect(hits(w)).toBe(1);
    w.setRawInput('Key.Space', 1);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1); // the fourth tap pairs with the third
    expect(hits(w)).toBe(2);
  });

  test('taps are per player: one tap each does not pair', () => {
    const w = dtap(0.5, { placements: ['    playerIndex: 0\n', '    playerIndex: 1\n'] });
    tapAt(w, 0.25, 0, 0);
    tapAt(w, 0.25, 0, 1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 0]);
    tapAt(w, 0.25, 0, 1);
    expect([hits(w, 'p'), hits(w, 'q')]).toEqual([0, 1]);
  });

  test('a rebound binding drops the pending first tap, like a pending hold', () => {
    const w = dtap(5);
    tapAt(w, 0.25, 0);
    w.remapBinding('Act', 'Key.Space', 'Key.Q');
    w.advance(0.1);
    for (const n of [0, 1]) {
      w.setRawInput('Key.Q', 1);
      w.setRawInput('Key.Q', 0);
      w.advance(0.1);
      expect(hits(w)).toBe(n);
    }
  });

  test('an action turned off by its set stopping drops the pending first tap', () => {
    const w = dtap(5, { sets: set('Main', ['Act'], 'activationTags: { blockedTags: [State.Busy] }\n') });
    tapAt(w, 0.25, 0); // first tap
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    const h = w.controller('p').applyEffect('Busy').handle!;
    w.advance(0.1); // off without a release
    w.controller('p').removeEffect(h);
    w.setRawInput('Key.Space', 0);
    w.advance(0.1);
    tapAt(w, 0.1, 0); // a first tap again
    expect(hits(w)).toBe(0);
  });
});

describe('vector Device Inputs (§11.10 "Vector inputs")', () => {
  /** `Look` (Axis2D, OnPressed) on Gamepad.LeftStick with an Axial DeadZone of 0.5, through the router. */
  const router = async () => {
    const { InputRouter } = await import('../src/index.ts');
    const files = [
      doc('input_action', 'name: Look\nvalueType: Axis2D\ntriggerBehavior: OnPressed\n'),
      doc('input_modifier', 'name: D\ntype: DeadZone\nparams: { innerThreshold: 0.5 }\n'),
      set('Main', ['Look']),
      doc('input_mapping', 'actionSet: Main\nbindings:\n  - action: Look\n    inputs:\n      - { device: Gamepad, input: Gamepad.LeftStick }\n    modifiers: [D]\n'),
    ];
    const { game } = loadGame([{ path: 'g.yaml', text: files.join('\n') }]);
    return new InputRouter(game);
  };

  test('a stick move in one call is one value: a diagonal move makes no extra edge', async () => {
    const r = await router();
    const edges: string[] = [];
    const emit = (e: { kind: string; action: string; held?: boolean }) => void edges.push(e.kind === 'held' ? `held ${e.held}` : 'trigger');
    r.process([['Gamepad.LeftStick', [1, 0]]], () => r.sets, emit, 0);
    expect(edges).toEqual(['held true', 'trigger']);
    edges.length = 0;
    r.process([['Gamepad.LeftStick', [0, 1]]], () => r.sets, emit, 0.1); // one call: stays on
    expect(edges).toEqual([]);
    expect(r.vectorValue('Look', r.sets)).toEqual([0, 1]);
    // The same move as two component calls passes through (0, 0): off, then on again.
    r.process([['Gamepad.LeftStick.Y', 0], ['Gamepad.LeftStick.X', 1]], () => r.sets, emit, 0.2);
    expect(edges).toEqual(['held false', 'held true', 'trigger']);
  });

  test('a call naming one component changes it alone', async () => {
    const r = await router();
    r.process([['Gamepad.LeftStick', [0.75, 1]]], () => r.sets, () => {}, 0);
    r.process([['Gamepad.LeftStick.Y', -1]], () => r.sets, () => {}, 0.1);
    expect(r.vectorValue('Look', r.sets)).toEqual([0.5, -1]);
  });

  test('setRawInput takes the vector in one call; a bad vector throws', () => {
    const w = world({
      actions: doc('input_action', 'name: Move\nvalueType: Axis2D\ntriggerBehavior: WhileHeld\n'),
      sets: set('Main', ['Move']),
      mappings: doc('input_mapping', 'actionSet: Main\nplatform: PC\nbindings:\n  - action: Move\n    inputs:\n      - { device: Gamepad, input: Gamepad.LeftStick }\n'),
      grants: '  - abilityClass: Count\n    inputId: Move\n',
    });
    w.setRawInput('Gamepad.LeftStick', [0.25, -0.5]);
    expect(w.getSnapshot().actions.Move).toEqual([0.25, -0.5]);
    w.setRawInput('Gamepad.LeftStick.X', 0);
    expect(w.getSnapshot().actions.Move).toEqual([0, -0.5]);
    for (const bad of [[1], [1, 2, 3, 4], [1, Number.NaN]]) expect(() => w.setRawInput('Gamepad.LeftStick', bad)).toThrow(/2 or 3 finite numbers/);
  });

  test('MultiplierZ is read from the game file', async () => {
    const { InputRouter } = await import('../src/index.ts');
    const files = [
      doc('input_action', 'name: Hand\nvalueType: Axis3D\ntriggerBehavior: WhileHeld\n'),
      doc('input_modifier', 'name: S\ntype: Sensitivity\nparams: { multiplier: 2, multiplierZ: -3 }\n'),
      set('Main', ['Hand']),
      doc('input_mapping', 'actionSet: Main\nbindings:\n  - action: Hand\n    inputs:\n      - { device: Gyro, input: Gyro.Pitch }\n      - { device: Gyro, input: Gyro.Yaw }\n      - { device: Gyro, input: Gyro.Roll }\n    modifiers: [S]\n'),
    ];
    const { game, issues } = loadGame([{ path: 'g.yaml', text: files.join('\n') }]);
    expect(issues).toEqual([]);
    const r = new InputRouter(game);
    expect(r.vectorValue('Hand', r.sets, () => 0.5)).toEqual([1, 1, -1.5]);
  });
});

describe('one value per Action (§11.10 "One value per Action")', () => {
  test('the highest binding Priority gives the value, the first declared on a tie; never a sum', async () => {
    const { InputRouter } = await import('../src/index.ts');
    const bind = (input: string, priority: number) => `  - action: Move\n    inputs:\n      - { device: ${input.split('.')[0]}, input: ${input} }\n    priority: ${priority}\n`;
    const files = [
      doc('input_action', 'name: Move\nvalueType: Axis2D\ntriggerBehavior: WhileHeld\n'), set('Main', ['Move']),
      doc('input_mapping', `actionSet: Main\nbindings:\n${bind('Gamepad.LeftStick', 0)}`),
      doc('input_mapping', `actionSet: Main\nplatform: PC\nbindings:\n${bind('Gamepad.RightStick', 0)}${bind('Mouse.Axis', 1)}`),
    ];
    const { game, issues } = loadGame([{ path: 'g.yaml', text: files.join('\n') }]);
    expect(issues).toEqual([]);
    const r = new InputRouter(game);
    const raw = new Map([['Gamepad.LeftStick.X', 0.5], ['Gamepad.RightStick.Y', 0.25]]);
    // A tie at Priority 0: the PC mapping first, then the one with no Platform.
    expect(r.vectorValue('Move', r.sets, (i) => raw.get(i) ?? 0)).toEqual([0, 0.25]);
    raw.set('Mouse.Axis.X', -0.125);
    expect(r.vectorValue('Move', r.sets, (i) => raw.get(i) ?? 0)).toEqual([-0.125, 0]);
  });
});

describe('an Action\'s value comes only from bindings that are on (§11.10 "One value per Action")', () => {
  const close = (got: readonly number[], want: readonly number[]) => want.forEach((c, i) => expect(got[i]).toBeCloseTo(c, 12));
  const stickPair = (side: string, extra = '') =>
    `  - action: Move\n    inputs:\n      - { device: Gamepad, input: Gamepad.${side}Stick.X }\n      - { device: Gamepad, input: Gamepad.${side}Stick.Y }\n${extra}`;
  /** `Move` (Axis2D) and `Act` (Digital, OnPressed, ConsumeInput) in `Main`, with the binding lines given. */
  const game = (bindings: string, extra: Partial<Parameters<typeof world>[0]> = {}) => world({
    actions: doc('input_action', 'name: Move\nvalueType: Axis2D\ntriggerBehavior: WhileHeld\n') + '\n' + action('Act', 'OnPressed'),
    sets: set('Main', ['Move', 'Act']),
    mappings: doc('input_mapping', `actionSet: Main\nplatform: PC\nbindings:\n${bindings}`),
    ...extra,
  });
  const moveOf = (w: World) => w.getSnapshot().actions.Move as number[];
  const velocity = (w: World) => w.getSnapshot().instances.find((i) => i.id === 'p')!.intent!.velocity;
  /** Act on the chord Gamepad.LeftStick.X + Key.LeftShift at Priority 1: it hides the left stick from Move. */
  const actChord = '  - action: Act\n    inputs:\n      - { device: Gamepad, input: Gamepad.LeftStick.X }\n      - { device: Keyboard, input: Key.LeftShift }\n    priority: 1\n';

  test('a hidden Move binding gives zero and the mover does not move', () => {
    const w = game(stickPair('Left') + actChord);
    w.setRawInput('Key.LeftShift', 1);
    w.setRawInput('Gamepad.LeftStick.X', 0.5);
    expect(moveOf(w)).toEqual([0, 0]); // before the update too
    w.advance(0.1);
    expect(hits(w)).toBe(1); // Act is on
    expect(moveOf(w)).toEqual([0, 0]);
    close(velocity(w), [0, 0, 0]);
  });

  test('a binding latched until release gives zero until it is released; the next press moves', () => {
    const w = game(stickPair('Left') + actChord);
    w.setRawInput('Gamepad.LeftStick.X', 0.5);
    w.advance(0.1);
    close(moveOf(w), [0.5, 0]); // a key pressed this tick moves this tick
    w.setRawInput('Key.LeftShift', 1); // Shift+X hides the stick
    w.advance(0.1);
    expect(moveOf(w)).toEqual([0, 0]);
    w.setRawInput('Key.LeftShift', 0); // the stick is still held: latched off
    w.advance(0.1);
    expect(moveOf(w)).toEqual([0, 0]);
    close(velocity(w), [0, 0, 0]);
    w.setRawInput('Gamepad.LeftStick.X', 0);
    w.advance(0.1);
    w.setRawInput('Gamepad.LeftStick.X', 0.25);
    w.advance(0.1);
    close(moveOf(w), [0.25, 0]);
    expect(velocity(w)[0]).toBeGreaterThan(0);
  });

  test('a Move held when its set becomes active (rule 5) gives zero until release; the next press moves', () => {
    const w = world({
      actions: doc('input_action', 'name: Move\nvalueType: Axis2D\ntriggerBehavior: WhileHeld\n') + '\n' + action('Act', 'OnPressed'),
      sets: set('Main', ['Act']) + '\n' + set('Walk', ['Move'], 'activationTags: { requiredTags: [State.Busy] }\n'),
      mappings: rawMapping('Main', [['Act', 'Key.Space']]) + '\n' + doc('input_mapping', `actionSet: Walk\nplatform: PC\nbindings:\n${stickPair('Left')}`),
      tasks: '  - type: ApplyEffectToOwner\n    params: { effectClass: Busy }\n',
    });
    w.setRawInput('Gamepad.LeftStick.Y', 0.5);
    w.advance(0.1);
    expect(moveOf(w)).toEqual([0, 0]); // Walk is not active
    w.setRawInput('Key.Space', 1); // State.Busy: Walk becomes active with the stick held
    w.advance(0.1);
    expect(w.getSnapshot().actionSets).toContain('Walk');
    expect(moveOf(w)).toEqual([0, 0]);
    w.setRawInput('Gamepad.LeftStick.Y', 0);
    w.advance(0.1);
    w.setRawInput('Gamepad.LeftStick.Y', 0.5);
    w.advance(0.1);
    close(moveOf(w), [0, 0.5]);
  });

  test('a Move binding with a HoldThreshold gives zero until the hold completes', () => {
    const w = game(stickPair('Left', '    holdThreshold: 0.25\n'));
    w.setRawInput('Gamepad.LeftStick.X', 0.5);
    expect(moveOf(w)).toEqual([0, 0]);
    w.advance(0.1);
    expect(moveOf(w)).toEqual([0, 0]);
    close(velocity(w), [0, 0, 0]);
    w.advance(0.1);
    expect(moveOf(w)).toEqual([0, 0]);
    w.advance(0.1); // 0.3: pressed at 0.1, the hold completes at 0.35
    expect(moveOf(w)).toEqual([0, 0]);
    w.advance(0.1);
    close(moveOf(w), [0.5, 0]);
    expect(velocity(w)[0]).toBeGreaterThan(0);
  });

  test('when the higher-Priority binding is hidden, the lower one that is on gives the value', () => {
    const w = game(stickPair('Left', '    priority: 1\n') + stickPair('Right') + actChord.replace('priority: 1', 'priority: 2'));
    w.setRawInput('Gamepad.LeftStick.X', 0.5);
    w.setRawInput('Gamepad.RightStick.Y', 0.25);
    w.advance(0.1);
    close(moveOf(w), [0.5, 0]); // both on: the higher Priority
    w.setRawInput('Key.LeftShift', 1); // the left stick is hidden
    w.advance(0.1);
    close(moveOf(w), [0, 0.25]);
  });
});

describe('the Custom response curve (§11.6)', () => {
  const points = '[{ in: 1, out: 0.5 }, { in: 0.2, out: 0 }, { in: 0.6, out: 0.4 }]'; // unsorted

  test('on one component: sign(c) × f(|c|), linear between the points in ascending In, flat outside', async () => {
    const { modifierStep } = await import('../src/input.ts');
    const f = modifierStep({ name: 'C', type: 'ResponseCurve', params: { curveType: 'Custom', curvePoints: [{ in: 1, out: 0.5 }, { in: 0.2, out: 0 }, { in: 0.6, out: 0.4 }] } }) as (v: number) => number;
    expect(f(0)).toBe(0);
    expect(f(0.1)).toBe(0); // below the first In: the first Out
    expect(f(0.4)).toBeCloseTo(0.2, 12);
    expect(f(0.8)).toBeCloseTo(0.45, 12);
    expect(f(-0.4)).toBeCloseTo(-0.2, 12);
    expect(f(2)).toBe(0.5); // above the last In: the last Out
    expect(f(-2)).toBe(-0.5);
    const one = modifierStep({ name: 'C', type: 'ResponseCurve', params: { curveType: 'Custom', curvePoints: [{ in: 0.5, out: 0.75 }] } }) as (v: number) => number;
    expect([one(0.1), one(-3), one(0)]).toEqual([0.75, -0.75, 0]); // one point: constant
  });

  test('on a vector: v × f(m) / m on the length m, direction kept', async () => {
    const { vectorModifierStep } = await import('../src/input.ts');
    const f = vectorModifierStep({ name: 'C', type: 'ResponseCurve', params: { curveType: 'Custom', curvePoints: [{ in: 1, out: 0.5 }, { in: 0.2, out: 0 }, { in: 0.6, out: 0.4 }] } }, 2) as (v: number[]) => number[];
    const close = (got: number[], want: number[]) => want.forEach((c, i) => expect(got[i]).toBeCloseTo(c, 12));
    close(f([0.3, 0.4]), [0.18, 0.24]); // m 0.5, f 0.3
    close(f([3, 4]), [0.3, 0.4]); // m 5 above the last In: f 0.5
    expect(f([0.1, 0])).toEqual([0, 0]); // below the first In: f 0
    expect(f([0, 0])).toEqual([0, 0]);
  });

  test('a Move binding with the curve moves the mover by the curved value', () => {
    const w = world({
      actions: action('Act', 'OnPressed') + '\n' + doc('input_action', 'name: Move\nvalueType: Axis2D\ntriggerBehavior: WhileHeld\n') + '\n'
        + doc('input_modifier', `name: C\ntype: ResponseCurve\nparams: { curveType: Custom, curvePoints: ${points} }\n`),
      sets: set('Main', ['Act', 'Move']),
      mappings: doc('input_mapping', 'actionSet: Main\nplatform: PC\nbindings:\n  - action: Move\n    inputs:\n      - { device: Gamepad, input: Gamepad.LeftStick }\n    modifiers: [C]\n'),
    });
    expect(w.getSnapshot().refusedBindings).toEqual([]);
    w.setRawInput('Gamepad.LeftStick', [0.3, 0.4]);
    w.advance(0.1);
    const m = w.getSnapshot().actions.Move as number[];
    expect(m[0]).toBeCloseTo(0.18, 12);
    expect(m[1]).toBeCloseTo(0.24, 12);
  });

  test('two CurvePoints with the same In are data-refused, on one component and on a vector', () => {
    const w = world({
      actions: action('Act', 'OnPressed') + '\n' + doc('input_action', 'name: Move\nvalueType: Axis2D\ntriggerBehavior: WhileHeld\n') + '\n'
        + doc('input_modifier', 'name: C\ntype: ResponseCurve\nparams: { curveType: Custom, curvePoints: [{ in: 0.5, out: 0 }, { in: 0.5, out: 1 }] }\n'),
      sets: set('Main', ['Act', 'Move']),
      mappings: doc('input_mapping', 'actionSet: Main\nplatform: PC\nbindings:\n  - action: Act\n    inputs:\n      - { device: Keyboard, input: Key.Space }\n    modifiers: [C]\n'
        + '  - action: Move\n    inputs:\n      - { device: Gamepad, input: Gamepad.LeftStick }\n    modifiers: [C]\n'),
      loadIssue: /curvePoints with a repeated in/,
    });
    expect(w.getSnapshot().refusedBindings.map((r) => [r.action, r.code])).toEqual([['Act', 'data-refused'], ['Move', 'data-refused']]);
  });
});

describe('a vector Device Input on a one-component binding (§11.4, §11.5)', () => {
  test('is data-refused; its component inputs stay valid', () => {
    const w = world({
      actions: action('Act', 'OnPressed') + '\n' + doc('input_action', 'name: Aim\nvalueType: Axis1D\ntriggerBehavior: OnPressed\n'),
      sets: set('Main', ['Act', 'Aim']),
      mappings: doc('input_mapping', 'actionSet: Main\nplatform: PC\nbindings:\n'
        + '  - action: Act\n    inputs:\n      - { device: Gamepad, input: Gamepad.LeftStick }\n'
        + '  - action: Aim\n    inputs:\n      - { device: Mouse, input: Mouse.Axis }\n'
        + '  - action: Act\n    inputs:\n      - { device: Gamepad, input: Gamepad.RightStick.X }\n'),
      loadIssue: /names vector input 'Gamepad.LeftStick' for Digital action/,
    });
    expect(w.getSnapshot().refusedBindings).toEqual([
      { set: 'Main', action: 'Act', input: 'Gamepad.LeftStick', code: 'data-refused', reason: 'Gamepad.LeftStick reports a 2D vector; a Digital binding reads one component, such as Gamepad.LeftStick.X (§11.4, §11.5)' },
      { set: 'Main', action: 'Aim', input: 'Mouse.Axis', code: 'data-refused', reason: 'Mouse.Axis reports a 2D vector; a Axis1D binding reads one component, such as Mouse.Axis.X (§11.4, §11.5)' },
    ]);
    w.setRawInput('Gamepad.RightStick', [0.75, 0]);
    w.advance(0.1);
    expect(hits(w)).toBe(1);
  });
});

describe('inputs outside the catalogue report what the host declares (§11.4)', () => {
  const pad = (input: string) => `      - { device: Custom, customDeviceName: Pad, input: ${input} }\n`;
  /** `Move` (Axis2D, bound to `Count`) on the given inputs, and `Act` (Digital) on Key.Space. */
  const game = (moveInputs: string, inputComponents?: Record<string, number>, ignoreIssues = false) => world({
    actions: doc('input_action', 'name: Move\nvalueType: Axis2D\ntriggerBehavior: WhileHeld\n') + '\n' + action('Act', 'OnPressed'),
    sets: set('Main', ['Move', 'Act']),
    mappings: doc('input_mapping', `actionSet: Main\nplatform: PC\nbindings:\n  - action: Move\n    inputs:\n${moveInputs}  - action: Act\n    inputs:\n      - { device: Keyboard, input: Key.Space }\n`),
    grants: '  - abilityClass: Count\n    inputId: Move\n',
    ignoreIssues, ...(inputComponents && { inputComponents }),
  });
  const custom = (input: string) => ({ device: 'Custom', customDeviceName: 'Pad', input });

  test('a custom input declared with 2 components is a vector input of an Axis2D binding', () => {
    const w = game(pad('MyPad.Stick'), { 'MyPad.Stick': 2 });
    expect(w.getSnapshot().refusedBindings).toEqual([]);
    w.setRawInput('MyPad.Stick', [0.25, -0.5]);
    expect(w.getSnapshot().actions.Move).toEqual([0.25, -0.5]);
    w.setRawInput('MyPad.Stick.X', 0.5);
    expect(w.getSnapshot().actions.Move).toEqual([0.5, -0.5]);
  });

  test('undeclared, it reports one component, whatever its name: one alone on an Axis2D binding is data-refused', () => {
    for (const name of ['MyPad.Stick', 'Gamepad.LeftStick', 'Mouse.Axis']) {
      const w = game(pad(name), undefined, true);
      expect(w.getSnapshot().refusedBindings.map((r) => [r.action, r.code, r.reason])).toEqual([
        ['Move', 'data-refused', 'a Axis2D binding needs 2 single-axis inputs or one input that reports a 2D vector (§11.5)'],
      ]);
    }
    // Two undeclared custom inputs are X and Y.
    const w = game(pad('MyPad.Stick') + pad('Gamepad.RightStick'));
    w.setRawInput('MyPad.Stick', 0.5);
    w.setRawInput('Gamepad.RightStick', -1);
    expect(w.getSnapshot().actions.Move).toEqual([0.5, -1]);
  });

  test('a declared vector input on a Digital binding is data-refused, as a catalogued stick is', () => {
    const w = world({
      actions: action('Act', 'OnPressed'), sets: set('Main', ['Act']),
      mappings: doc('input_mapping', `actionSet: Main\nplatform: PC\nbindings:\n  - action: Act\n    inputs:\n${pad('MyPad.Stick')}`),
      ignoreIssues: true, inputComponents: { 'MyPad.Stick': 2 },
    });
    expect(w.getSnapshot().refusedBindings.map((r) => [r.code, r.reason])).toEqual([
      ['data-refused', 'MyPad.Stick reports a 2D vector; a Digital binding reads one component, such as MyPad.Stick.X (§11.4, §11.5)'],
    ]);
  });

  test('a remap between a catalogue stick and a declared 2-component input applies; to an undeclared one is ComponentMismatch', () => {
    const w = game('      - { device: Gamepad, input: Gamepad.LeftStick }\n', { 'MyPad.Stick': 2 });
    expect(w.remapBinding('Move', 'Gamepad.LeftStick', custom('MyPad.Other')).reason).toBe('ComponentMismatch');
    expect(w.remapBinding('Move', 'Gamepad.LeftStick', custom('Gamepad.RightStick')).reason).toBe('ComponentMismatch');
    expect(w.remapBinding('Move', 'Gamepad.LeftStick', custom('MyPad.Stick')).applied).toBe(true);
    w.setRawInput('MyPad.Stick', [1, 0]);
    w.advance(0.1);
    expect(w.getSnapshot().actions.Move).toEqual([1, 0]);
    // And back from the declared input to a catalogue stick.
    const back = game(pad('MyPad.Stick'), { 'MyPad.Stick': 2 });
    expect(back.remapBinding('Move', custom('MyPad.Stick'), 'Gamepad.RightStick').applied).toBe(true);
    expect(back.remapBinding('Act', 'Key.Space', custom('MyPad.Stick')).reason).toBe('ComponentMismatch');
    expect(back.remapBinding('Act', 'Key.Space', custom('MyPad.Button')).applied).toBe(true);
  });

  test('a saved remap whose input no longer reports the same count is dropped at load', () => {
    const saved = [{ actionSet: 'Main', platform: 'PC', action: 'Move', from: { device: 'Gamepad', input: 'Gamepad.LeftStick' }, to: custom('MyPad.Stick') }];
    const declared = game('      - { device: Gamepad, input: Gamepad.LeftStick }\n', { 'MyPad.Stick': 2 });
    declared.setBindingOverrides(saved);
    expect(declared.getBindingOverrides()).toEqual(saved);
    const undeclared = game('      - { device: Gamepad, input: Gamepad.LeftStick }\n');
    undeclared.setBindingOverrides(saved);
    expect(undeclared.getBindingOverrides()).toEqual([]);
    const three = game('      - { device: Gamepad, input: Gamepad.LeftStick }\n', { 'MyPad.Stick': 3 });
    three.setBindingOverrides(saved);
    expect(three.getBindingOverrides()).toEqual([]);
  });

  test('a bad declaration throws at creation; a catalogued input keeps its count', () => {
    expect(() => game(pad('X'), { 'Gamepad.LeftStick': 1 })).toThrow(/"Gamepad.LeftStick" is a catalogued input .* reports 2 components; it cannot be declared with 1/);
    expect(() => game(pad('X'), { 'Key.Space': 2 })).toThrow(/"Key.Space" is a catalogued input/);
    for (const n of [0, 4, 1.5, '2']) expect(() => game(pad('X'), { 'MyPad.Stick': n as number })).toThrow(/integer count of components from 1 to 3/);
    expect(() => game(pad('X'), [] as never)).toThrow(/expected an object/);
    // Declaring a catalogued input with its own count is allowed and changes nothing.
    expect(game('      - { device: Gamepad, input: Gamepad.LeftStick }\n', { 'Gamepad.LeftStick': 2, 'Key.Space': 1 }).getSnapshot().refusedBindings).toEqual([]);
  });
});

describe('grants made by effects on an input (§9.8, §11.9)', () => {
  test('a trigger attempts every bound grant in grant order: the configuration\'s and an effect\'s', () => {
    const w = basic('OnPressed', {
      grants: '  - abilityClass: Count\n    inputId: Act\nstartupEffects:\n  - effectClass: Gear\n',
      mappings: mapping('Main', { Act: ['Key.Space'] }) + doc('gameplay_effect', 'name: Gear\ndurationPolicy: Infinite\ngrantedAbilities:\n  - abilityClass: Count\n    inputId: Act\n'),
    });
    const gc = w.controller('p');
    expect(gc.grantedAbilities().map((g) => [g.handle, g.sourceEffect?.effect])).toEqual([[1, undefined], [2, 'Gear']]);
    w.setRawInput('Key.Space', 1);
    w.advance(0.1);
    expect(hits(w)).toBe(2);
  });
});
