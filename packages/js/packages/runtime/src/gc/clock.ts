// Several Gameplay Controllers on one clock. An effect can read another controller's attributes
// (§9.4.2), so every controller must have processed the same events when one of them reads.
// Prefer `ControllerGroup.advanceUntil` and `flush`; these take an explicit list.
import { GameplayController } from './controller.ts';

/**
 * Moves every controller up to `t`, processing the events due strictly before `t` in the one
 * order of §9.3 rule 4 across them (waits, then executions, then expiries at each instant, each in
 * the order of their group's sequence). Then every clock is set to `t`. The caller makes its calls
 * at `t`, then calls `flushAll`. The controllers should share one group, so their ordering keys
 * come from one sequence.
 */
export function advanceAllUntil(controllers: readonly GameplayController[], t: number): void {
  GameplayController.advanceTogether(controllers, t);
}

/** Processes the events due at the current instant on every controller, in the one order. */
export function flushAll(controllers: readonly GameplayController[]): void {
  GameplayController.flushTogether(controllers);
}
