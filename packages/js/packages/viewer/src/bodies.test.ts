import { describe, expect, it } from 'vitest';
import type { CueSnapshot, InstanceSnapshot, ViewerPort } from '@ugas/runtime';
import { bodiesSettled, placed, planBodies } from './bodies.ts';
import { CueFeed } from './cues.ts';

const inst = (id: string, position: [number, number, number] | null = [0, 0, 0]) =>
  ({ id, position, rotation: [0, 0, 0, 1] }) as unknown as InstanceSnapshot;

describe('bodies follow the world', () => {
  it('moves the bodies still placed, creates the missing and removes the gone', () => {
    const plan = planBodies([inst('a'), inst('b'), inst('c', null)], ['a', 'x']);
    expect(plan.move.map((i) => i.id)).toEqual(['a']);
    expect(plan.create.map((i) => i.id)).toEqual(['b']);
    expect(plan.remove).toEqual(['x']);
  });
  it('gives a body only to an instance with a position', () => {
    expect(placed([inst('a'), inst('c', null)]).map((i) => i.id)).toEqual(['a']);
  });
  it('is settled when the bodies are exactly the placed instances', () => {
    expect(bodiesSettled([inst('a'), inst('c', null)], ['a'])).toBe(true);
    expect(bodiesSettled([inst('a')], [])).toBe(false);
    expect(bodiesSettled([], ['a'])).toBe(false);
  });
});

describe('CueFeed.resync', () => {
  it('replaces the running loops with the port active cues', () => {
    const cue = (instance: string, tag: string, type: CueSnapshot['type']) =>
      ({ tag, type, instance, source: null, effect: 'E', level: 1, at: 0 }) as CueSnapshot;
    let pending: CueSnapshot[] = [cue('a', 'T.Old', 'Add')];
    let active = [{ ...cue('b', 'T.New', 'Add'), type: 'Add' as const, count: 1 }];
    const port = {
      drainCues: () => { const out = pending; pending = []; return out; },
      activeCues: () => active,
      subscribe: () => () => {},
    } as unknown as ViewerPort;
    const feed = new CueFeed(port);
    expect([...feed.looping.keys()]).toEqual(['a|T.Old']);
    feed.resync();
    expect([...feed.looping.keys()]).toEqual(['b|T.New']);
    active = [];
    feed.resync();
    expect(feed.looping.size).toBe(0);
  });
});
