using Jbltx.Ugas.Runtime;

namespace Jbltx.Ugas.Abilities
{
    /// <summary>
    /// A latent task that waits a fixed duration, then completes (SPEC §10.8) — the canonical cast-time /
    /// wind-up primitive. Built from a <c>WaitDelay</c> task entry with a <c>Duration</c> parameter.
    /// </summary>
    /// <remarks>
    /// With an effects timeline it is due at exactly its activation time plus the duration and completes at
    /// that time, in the instant's §10.7 rule 8 order, whatever the update step (rule 7). Without one (a
    /// task built with no owner) it counts the time passed to <see cref="AbilityTaskBase.Tick"/>.
    /// </remarks>
    public sealed class WaitDelayTask : AbilityTaskBase
    {
        public override string Type => "WaitDelay";

        private readonly float _seconds;
        private readonly GameplayEffectsSystem _timeline;
        private float _elapsed;
        private int _waitId;

        public WaitDelayTask(float seconds, float tickInterval = 0f, int priority = 0)
            : this(seconds, null, tickInterval, priority) { }

        public WaitDelayTask(float seconds, GameplayEffectsSystem timeline, float tickInterval = 0f, int priority = 0)
            : base(tickInterval, priority)
        {
            _seconds = seconds;
            _timeline = timeline;
        }

        protected override void OnActivate()
        {
            if (!(_seconds > 0f)) { Complete(); return; } // §10.7 rule 2: the condition already holds
            if (_timeline != null)
                _waitId = _timeline.ScheduleWait(GameplayEffectsSystem.ToTime(_seconds), () => { _waitId = 0; Complete(); });
        }

        protected override void OnCancel()
        {
            if (_waitId != 0) _timeline.CancelWait(_waitId);
            _waitId = 0;
        }

        protected override void OnTick(float step)
        {
            if (_timeline != null) return; // completed by the timeline
            _elapsed += step;
            if (_elapsed >= _seconds) Complete();
        }
    }
}
