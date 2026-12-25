namespace Jbltx.Ugas.Runtime
{
    /// <summary>What happened to a gameplay effect (SPEC §9.1, §9.3, §9.6).</summary>
    public enum EffectEventKind
    {
        /// <summary>An instance became active, or an Instant effect was applied. A queued instance that starts running is Applied then.</summary>
        Applied,
        /// <summary>A periodic execution, including the one from ExecuteOnApplication. Never raised for an Instant application.</summary>
        Executed,
        /// <summary>A HasDuration instance reached its end.</summary>
        Expired,
        /// <summary>An instance, or a queued entry, was removed explicitly.</summary>
        Removed,
        /// <summary>A RunInMerge application folded into the existing instance.</summary>
        Merged,
        /// <summary>A RunInSequence application waits behind the running instance.</summary>
        Queued,
        /// <summary>The application failed and changed nothing (§9.1).</summary>
        Rejected,
        /// <summary>An application at MaxInstances under RefreshDuration: no instance was made, the running ones were extended (§9.6).</summary>
        Refreshed,
    }

    /// <summary>
    /// One effect event. <see cref="DueTime"/> is when the event was due on the effects system's clock
    /// (§9.3 rule 1: the schedule runs from the activation time), not the time of the tick that
    /// processed it.
    /// </summary>
    public readonly struct EffectEvent
    {
        public readonly EffectEventKind Kind;
        public readonly string EffectName;
        /// <summary>The instance handle; 0 for an Instant or rejected application.</summary>
        public readonly int Handle;
        public readonly double DueTime;

        public EffectEvent(EffectEventKind kind, string effectName, int handle, double dueTime)
        {
            Kind = kind;
            EffectName = effectName;
            Handle = handle;
            DueTime = dueTime;
        }

        public override string ToString() => $"{Kind} {EffectName}#{Handle} @ {DueTime}";
    }
}
