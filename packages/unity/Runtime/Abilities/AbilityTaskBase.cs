using System;

namespace Jbltx.Ugas.Abilities
{
    /// <summary>
    /// Base class for latent ability tasks (SPEC §10). Handles the lifecycle state and
    /// <see cref="IAbilityTask.TickInterval"/> accumulation so concrete tasks only implement
    /// <see cref="OnTick"/> and call <see cref="Complete"/> when their trigger fires.
    /// </summary>
    /// <remarks>
    /// An instantaneous task overrides <see cref="OnActivate"/> and completes there (§10.7 rule 2). A task
    /// that completes outside a tick (a scheduled wait, a condition met by an event) reports it through
    /// <see cref="Completed"/>, so its ability advances at that moment.
    /// </remarks>
    public abstract class AbilityTaskBase : IAbilityTask
    {
        public abstract string Type { get; }
        public AbilityTaskState State { get; protected set; } = AbilityTaskState.Inactive;
        public float TickInterval { get; protected set; }
        public int Priority { get; protected set; }

        /// <summary>Raised once when the task completes. The owning ability resumes its sequence from it.</summary>
        public event Action<IAbilityTask> Completed;

        private float _sinceTick;

        protected AbilityTaskBase(float tickInterval = 0f, int priority = 0)
        {
            TickInterval = tickInterval;
            Priority = priority;
            State = AbilityTaskState.Ready;
        }

        public virtual void Activate()
        {
            if (State != AbilityTaskState.Ready) return;
            State = AbilityTaskState.Active;
            OnActivate();
        }

        public void Tick(float deltaSeconds)
        {
            if (State != AbilityTaskState.Active) return;

            if (TickInterval <= 0f)
            {
                OnTick(deltaSeconds); // every-frame task
                return;
            }

            _sinceTick += deltaSeconds;
            while (_sinceTick >= TickInterval && State == AbilityTaskState.Active)
            {
                _sinceTick -= TickInterval;
                OnTick(TickInterval);
            }
        }

        public virtual void Cancel()
        {
            if (State != AbilityTaskState.Active && State != AbilityTaskState.Ready) return;
            State = AbilityTaskState.Cancelled;
            OnCancel();
        }

        /// <summary>Called once on Ready → Active. An instantaneous task does its work and completes here.</summary>
        protected virtual void OnActivate() { }

        /// <summary>Called once when cancelled: release subscriptions and scheduled waits.</summary>
        protected virtual void OnCancel() { }

        /// <summary>Advances a polled task by one (interval-quantized) step; call <see cref="Complete"/> when done.</summary>
        protected virtual void OnTick(float step) { }

        protected void Complete()
        {
            if (State != AbilityTaskState.Active) return;
            State = AbilityTaskState.Completed;
            Completed?.Invoke(this);
        }
    }
}
