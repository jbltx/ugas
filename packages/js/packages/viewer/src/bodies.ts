import type { InstanceSnapshot } from '@ugas/runtime';

/** The instances that have a body: those with a position (§17.1). */
export function placed(instances: readonly InstanceSnapshot[]): InstanceSnapshot[] {
  return instances.filter((i) => i.position);
}

/**
 * After a load or a destroy, how the bodies follow the world: `move` the bodies whose instance is
 * still placed (to its loaded pose, at rest), `create` a body for a placed instance with none, and
 * `remove` the bodies whose instance is gone.
 */
export function planBodies(instances: readonly InstanceSnapshot[], bodies: Iterable<string>): {
  move: InstanceSnapshot[];
  create: InstanceSnapshot[];
  remove: string[];
} {
  const have = new Set(bodies);
  const want = placed(instances);
  const ids = new Set(want.map((i) => i.id));
  return {
    move: want.filter((i) => have.has(i.id)),
    create: want.filter((i) => !have.has(i.id)),
    remove: [...have].filter((id) => !ids.has(id)),
  };
}

/** True when the bodies are exactly the placed instances. */
export function bodiesSettled(instances: readonly InstanceSnapshot[], bodies: Iterable<string>): boolean {
  const plan = planBodies(instances, bodies);
  return plan.create.length === 0 && plan.remove.length === 0;
}
