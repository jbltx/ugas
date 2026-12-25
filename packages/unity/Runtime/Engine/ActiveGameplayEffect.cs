using System.Collections.Generic;
using Jbltx.Ugas.Definitions;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>
    /// A live instance of a non-Instant <see cref="GameplayEffectDefinition"/> applied to a
    /// controller (SPEC §9, §14). These records are pooled by <see cref="GameplayEffectsSystem"/>
    /// (reset and reused) to avoid per-application GC allocations on the hot path.
    /// </summary>
    public sealed class ActiveGameplayEffect
    {
        public int Handle;
        public GameplayEffectDefinition Definition;

        // This instance's identity within its controller, issued when the record is taken from the pool and never
        // reused (0 once it is pooled). Unlike Handle it does not change when a restore moves the instance to
        // another handle (§14.4 step 2), so a holder that must find the instance later (a region) keeps this.
        internal long Serial;

        /// <summary>
        /// When this instance became active, as a position in its <see cref="UgasWorld"/>'s activation order
        /// (§9.3 rule 4): at one instant the executions, then the expiries, of every controller in the world are
        /// processed in ascending order of this value. 0 while the instance waits in a RunInSequence queue.
        /// </summary>
        public long ActivationOrder;
        public int Level = 1;

        public bool HasDuration;

        // Absolute schedule on the effects clock (§9.3 rule 1: the schedule runs from activation).
        /// <summary>When this instance became active (or, after a v1 snapshot migration, its schedule anchor).</summary>
        public double ActivatedAt;
        // The rounding error of ActivatedAt when a RunInSequence successor starts at its predecessor's compensated
        // end: its periodic executions and its expiry are summed from the exact start (see Deadline).
        internal double ActivatedAtError;
        /// <summary>When a HasDuration instance ends; +Infinity for Infinite or not-yet-active (queued) instances.</summary>
        public double ExpiresAt = double.PositiveInfinity;
        // The rounding error of ExpiresAt (exact expiry ~ ExpiresAt + ExpiresAtError) when it ends a chain of
        // RunInSequence durations: a successor starts from the exact sum, so the chain does not drift (§9.3 rule 7).
        internal double ExpiresAtError;
        /// <summary>The period in tick-time units, 0 when not periodic.</summary>
        public double Period;
        /// <summary>Scheduled periodic executions performed so far (excludes ExecuteOnApplication).</summary>
        public int ScheduledExecutions;
        /// <summary>The duration resolved at application, used when a queued instance starts.</summary>
        public double Duration;
        /// <summary>
        /// When a restored instance's first scheduled execution is due (§14.3.3); NaN when the schedule
        /// runs from <see cref="ActivatedAt"/>. Execution j is then due at FirstExecutionAt + (j − 1) × Period.
        /// </summary>
        public double FirstExecutionAt = double.NaN;

        /// <summary>When the next scheduled periodic execution is due; +Infinity when not periodic.</summary>
        public double NextExecutionAt
        {
            get
            {
                if (!(Period > 0)) return double.PositiveInfinity;
                return ExecutionDueAt(new Deadline(ActivatedAt, ActivatedAtError), FirstExecutionAt, ScheduledExecutions, Period);
            }
        }

        // When the scheduled execution after `scheduled` ones is due: from the restored first execution's time when
        // there is one, else from the compensated start. OfflineAdvance schedules its records with it too.
        internal static double ExecutionDueAt(Deadline start, double firstExecutionAt, long scheduled, double period) =>
            double.IsNaN(firstExecutionAt)
                ? start.PlusTimes(scheduled + 1L, period).Value
                : Deadline.At(firstExecutionAt).PlusTimes(scheduled, period).Value;

        /// <summary>Time left at <paramref name="now"/> (HasDuration); negative means Infinite/none.</summary>
        public double RemainingAt(double now) => HasDuration ? ExpiresAt - now : -1.0;

        /// <summary>Time since the last periodic execution (or activation) at <paramref name="now"/>.</summary>
        public double PeriodElapsedAt(double now) => Period > 0 ? Period - (NextExecutionAt - now) : 0.0;

        /// <summary>
        /// How many applications this instance stands for (§9.6): 1, plus one per RunInMerge re-application
        /// folded into it. Informational only: modifiers and granted tags stay present once, whatever the count.
        /// </summary>
        public int InstanceCount = 1;
        public int ExecutionCount;
        public int InstigatorId = -1;

        /// <summary>The source/instigator, for resolving Source-scaled magnitudes (§9.4.2/§9.9). Null = self.</summary>
        public IUgasRuntime Source;

        /// <summary>Per-application SetByCaller magnitudes (§9.4.2), keyed by DataTag; set at ApplyEffect time. Null = none.</summary>
        public IReadOnlyDictionary<string, float> SetByCaller;

        /// <summary>
        /// Magnitudes captured at application, by modifier index (§9.4.2): a <c>Snapshot</c> AttributeBased
        /// magnitude, or a live one frozen when its source GC was destroyed. NaN = live. Null = none captured.
        /// </summary>
        public float[] Captured;

        /// <summary>
        /// §9.4.2, §14.3.2 <c>CustomMagnitudes</c>: the value of each <c>CustomCalculation</c> magnitude of the effect's
        /// modifiers, by modifier index, evaluated once at application (when queued, for a queued instance; again on a
        /// <c>RunInMerge</c> merge) and kept for the instance's life. NaN = none. Null = none kept.
        /// </summary>
        public float[] CustomMagnitudes;

        /// <summary>
        /// §14.3.2 <c>CapturedAttributes</c>: the Current Value each <c>Snapshot</c> AttributeBased magnitude read, by
        /// modifier index, kept so a save writes the value read rather than one rebuilt from the magnitude (§9.4.2).
        /// NaN = none. Null = none kept.
        /// </summary>
        public float[] CapturedValues;

        /// <summary>
        /// §9.5, §14.3.2 <c>CapturedAttributes</c>: the values of the Execution Calculation's <c>OnApplication</c> source
        /// captures, taken when the effect was applied (again on a merge), by attribute name. Null = none.
        /// </summary>
        public Dictionary<string, float> SourceApplicationCaptures;

        /// <summary>As <see cref="SourceApplicationCaptures"/>, for the target captures.</summary>
        public Dictionary<string, float> TargetApplicationCaptures;

        // A restored instance whose save holds no OnApplication capture values: they are taken when the restore ends.
        internal bool PendingApplicationCaptures;

        /// <summary>
        /// §14.3.2: the values of the instigator's attributes this instance reads by a late <c>Source</c> read, kept
        /// when that instigator (another GC) was destroyed, so a later capture can still write them. Null = none kept.
        /// </summary>
        internal IReadOnlyDictionary<string, float> KeptSourceValues;

        /// <summary>
        /// §14.3.2: the instance has no instigator, set when a region's application made or last merged into it
        /// (§17.4). Any other application into it clears it. A self-applied instance with no Source is not this.
        /// </summary>
        internal bool NoInstigator;

        /// <summary>
        /// §9.2 rule 7: the clock of the expiry whose <c>ExpirationEffects</c> made this instance (a waiting one keeps it
        /// when it starts); NaN for any other instance. An instance that expires at that same instant applies none of its
        /// own list. A snapshot does not carry it.
        /// </summary>
        internal double ExpiryAppliedAt = double.NaN;

        /// <summary>
        /// §9.9 <c>EffectContext.SourceAbility</c>: the <c>Name</c> of the ability whose Commit or task applied this
        /// instance (§8.4, §10.8), or the expired instance's for one an expiry applied (§9.2); null when none did. After a
        /// <c>RunInMerge</c> re-application it is the latest application's (§9.6, §14.3.2).
        /// </summary>
        public string SourceAbility { get; internal set; }

        // §12.4: running, but its cue tags are not counted yet (between joining the running set and starting its
        // cues). An instance that ends in that window never took a count, so it sends no Remove.
        internal bool CuesPending;

        /// <summary>
        /// Restored from a snapshot that carried no captured magnitudes: its Snapshot magnitudes are taken
        /// when the restore ends, and until then they contribute nothing (§9.4.2, §14.3).
        /// </summary>
        public bool PendingCapture;

        /// <summary>The captured magnitude of modifier <paramref name="index"/>, if it has one.</summary>
        public bool TryGetCaptured(int index, out float value)
        {
            value = Captured != null && index < Captured.Length ? Captured[index] : float.NaN;
            return !float.IsNaN(value);
        }

        /// <summary>Captures <paramref name="value"/> as modifier <paramref name="index"/>'s magnitude.</summary>
        public void Capture(int index, int modifierCount, float value)
        {
            if (Captured == null)
            {
                Captured = new float[modifierCount];
                for (int i = 0; i < Captured.Length; i++) Captured[i] = float.NaN;
            }
            Captured[index] = value;
        }

        /// <summary>The kept <c>CustomCalculation</c> magnitude of modifier <paramref name="index"/>, if it has one.</summary>
        public bool TryGetCustom(int index, out float value)
        {
            value = CustomMagnitudes != null && index < CustomMagnitudes.Length ? CustomMagnitudes[index] : float.NaN;
            return !float.IsNaN(value);
        }

        /// <summary>Keeps <paramref name="value"/> as modifier <paramref name="index"/>'s <c>CustomCalculation</c> magnitude.</summary>
        public void KeepCustom(int index, int modifierCount, float value)
        {
            if (CustomMagnitudes == null)
            {
                CustomMagnitudes = new float[modifierCount];
                for (int i = 0; i < CustomMagnitudes.Length; i++) CustomMagnitudes[i] = float.NaN;
            }
            CustomMagnitudes[index] = value;
        }

        /// <summary>Keeps <paramref name="value"/> as the attribute value modifier <paramref name="index"/>'s capture read.</summary>
        public void CaptureValue(int index, int modifierCount, float value)
        {
            if (CapturedValues == null)
            {
                CapturedValues = new float[modifierCount];
                for (int i = 0; i < CapturedValues.Length; i++) CapturedValues[i] = float.NaN;
            }
            CapturedValues[index] = value;
        }


        // §9.8: the handles of the grants this instance holds, in declaration order (refused entries skipped).
        // Empty while it waits in a RunInSequence queue and once it has ended.
        internal readonly List<AbilitySpecHandle> HeldGrants = new List<AbilitySpecHandle>();

        /// <summary>The grants this running instance holds (§9.8), in declaration order; empty when it holds none.</summary>
        public IReadOnlyList<AbilitySpecHandle> GrantHandles => HeldGrants;

        /// <summary>
        /// Whether this instance is derived state that a §14 snapshot leaves out: a runtime-generated effect (§9.7),
        /// regenerated from its source on load. An instance a region applied is saved like any other and listed in
        /// the snapshot's region memberships (§14.2).
        /// </summary>
        internal bool IsDerived => Definition != null && Definition.IsGenerated;

        // §9.5 rule 3: the instance's effect stream, held for as long as it exists (the time it waits in a queue
        // included). Every execution continues it. Only an instance of an effect with an execution has one.
        internal Jbltx.Ugas.Prediction.UgasRandom StreamValue;
        internal bool HasStreamValue;

        /// <summary>The instance's effect stream (§9.5 rule 3), or null when its effect has no execution.</summary>
        public Jbltx.Ugas.Prediction.UgasRandom? Stream => HasStreamValue ? StreamValue : (Jbltx.Ugas.Prediction.UgasRandom?)null;

        public bool IsInfinite => Definition != null && Definition.DurationPolicy == DurationPolicy.Infinite;
        public bool IsPeriodic => Definition != null && Definition.IsPeriodic;

        /// <summary>Resets the record for reuse from the pool.</summary>
        public void Reset()
        {
            Handle = 0;
            Serial = 0;
            CuesPending = false;
            Definition = null;
            ActivationOrder = 0;
            Level = 1;
            HasDuration = false;
            ActivatedAt = 0;
            ActivatedAtError = 0;
            ExpiresAt = double.PositiveInfinity;
            ExpiresAtError = 0;
            Period = 0;
            ScheduledExecutions = 0;
            Duration = 0;
            FirstExecutionAt = double.NaN;
            InstanceCount = 1;
            ExecutionCount = 0;
            InstigatorId = -1;
            Source = null;
            SetByCaller = null;
            Captured = null;
            CapturedValues = null;
            CustomMagnitudes = null;
            SourceApplicationCaptures = null;
            TargetApplicationCaptures = null;
            PendingApplicationCaptures = false;
            KeptSourceValues = null;
            NoInstigator = false;
            ExpiryAppliedAt = double.NaN;
            SourceAbility = null;
            PendingCapture = false;
            HeldGrants.Clear();
            StreamValue = default;
            HasStreamValue = false;
        }
    }
}
