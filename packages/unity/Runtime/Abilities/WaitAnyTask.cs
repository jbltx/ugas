using System;
using System.Collections.Generic;

namespace Jbltx.Ugas.Abilities
{
    /// <summary>
    /// Waits on alternatives (SPEC §10.7 Concurrency, §10.8 <c>WaitAny</c>): activates its children in declaration
    /// order, completes when the first one completes and cancels the others. A child that completes during its own
    /// activation completes the task at once, and the children after it are not activated. Children that complete
    /// in the same tick are taken in declaration order. Cancelling the task cancels every child still waiting.
    /// </summary>
    public sealed class WaitAnyTask : AbilityTaskBase
    {
        private readonly IAbilityTask[] _children;

        public override string Type => "WaitAny";

        /// <summary>The child tasks, in declaration order (for inspection/tests).</summary>
        public IReadOnlyList<IAbilityTask> Children => _children;

        public WaitAnyTask(IReadOnlyList<IAbilityTask> children, float tickInterval = 0f, int priority = 0)
            : base(tickInterval, priority)
        {
            _children = new IAbilityTask[children != null ? children.Count : 0];
            for (int i = 0; i < _children.Length; i++) _children[i] = children[i];
        }

        protected override void OnActivate()
        {
            // No child: nothing to wait for; don't hang the ability.
            if (_children.Length == 0) { Complete(); return; }
            for (int i = 0; i < _children.Length && State == AbilityTaskState.Active; i++)
            {
                var child = _children[i];
                if (child is AbilityTaskBase b) b.Completed += OnChildCompleted;
                child.Activate();
                if (child.State == AbilityTaskState.Completed) Win(child);
            }
        }

        protected override void OnTick(float step)
        {
            // Polled children (WaitInputRelease, custom tasks) tick in declaration order: the first that completes wins.
            for (int i = 0; i < _children.Length && State == AbilityTaskState.Active; i++)
            {
                var child = _children[i];
                // A child with no completion event (a custom IAbilityTask) may complete between ticks.
                if (child.State == AbilityTaskState.Completed) { Win(child); break; }
                if (child.State != AbilityTaskState.Active) continue;
                child.Tick(step);
                if (child.State == AbilityTaskState.Completed) Win(child);
            }
        }

        protected override void OnCancel() => Release(null);

        private void OnChildCompleted(IAbilityTask child)
        {
            if (State == AbilityTaskState.Active) Win(child);
        }

        private void Win(IAbilityTask winner)
        {
            if (State != AbilityTaskState.Active) return;
            Release(winner);
            Complete();
        }

        // Unsubscribes from every child and cancels each one but the winner.
        private void Release(IAbilityTask winner)
        {
            for (int i = 0; i < _children.Length; i++)
            {
                var child = _children[i];
                if (child is AbilityTaskBase b) b.Completed -= OnChildCompleted;
                if (!ReferenceEquals(child, winner)) child.Cancel();
            }
        }
    }
}
