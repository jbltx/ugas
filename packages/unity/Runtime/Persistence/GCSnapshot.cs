using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;

namespace Jbltx.Ugas.Persistence
{
    /// <summary>
    /// A snapshot of a controller's persistable state (SPEC §14.2): attribute base values, active
    /// (non-Instant) effects, and directly-granted abilities. Current values and owned tags are
    /// <i>derived</i> — recomputed on restore from the base values + re-applied effects — and are never
    /// the authoritative snapshot state (§14.2).
    /// </summary>
    /// <remarks>
    /// This reference snapshot holds live <see cref="GameplayEffectDefinition"/> /
    /// <see cref="GameplayAbilityDefinition"/> references for in-memory round-trips (save/load within a
    /// session, reconnection, replay). Disk serialization — writing effect/ability <i>class names</i>
    /// and resolving them through registries on load — is a follow-up that reuses
    /// <c>UgasController.ResolveEffect</c>.
    /// </remarks>
    public sealed class GCSnapshot
    {
        /// <summary>The snapshot format this runtime writes.</summary>
        public const int CurrentVersion = 2;

        /// <summary>
        /// Monotonic snapshot version for forward-compatibility checks (§14.2). Both versions store effect
        /// timing relative to the capture instant (§14.3.1): no absolute deadline and nothing tied to the
        /// capturing clock. Version 2 holds it in double precision and is captured after the capture
        /// instant closes; version 1 held floats and reads the same way. A version above
        /// <see cref="CurrentVersion"/> is rejected.
        /// </summary>
        public int Version = CurrentVersion;

        /// <summary>The snapshotted controller's identity.</summary>
        public string OwnerActorId;

        /// <summary>
        /// The title's clock reading at capture, not tick time: the reference point for offline advancement (§14.5).
        /// Null: none. An advance writes the reading it is given, or removes it.
        /// </summary>
        public double? CaptureTimestamp;

        public readonly List<AttributeState> Attributes = new List<AttributeState>();

        /// <summary>
        /// The names of the Attribute Sets the document lists (§14.2 <c>AttributeSets</c>), an empty set included, which
        /// <see cref="Attributes"/> cannot show. A restore refuses a set the controller does not register
        /// (<c>unknown-reference</c>, §14.4.1). Null: not stated, and only the sets of <see cref="Attributes"/> are checked.
        /// </summary>
        public List<string> AttributeSets;
        public readonly List<ActiveEffectRecord> ActiveEffects = new List<ActiveEffectRecord>();
        public readonly List<AbilityGrant> GrantedAbilities = new List<AbilityGrant>();

        /// <summary>
        /// The greatest grant handle the controller had issued at capture (§14.2). 0 means absent: a restore then
        /// takes the greatest saved grant handle. After a restore the controller issues grant handles above it (§14.4 step 3).
        /// </summary>
        public ulong LastGrantHandle;

        /// <summary>
        /// The greatest effect handle the controller had issued at capture (§14.2). 0 means absent: a restore then
        /// takes the greatest saved record <see cref="ActiveEffectRecord.Handle"/>. After a restore the controller
        /// issues effect handles above it (§14.4 step 2).
        /// </summary>
        public int LastEffectHandle;

        /// <summary>
        /// Tags owned by the controller that are NOT contributed by an active effect's <c>GrantedTags</c>
        /// (SPEC §14.2 / §7): loose/directly-granted tags — lifecycle (<c>State.Alive</c>), class, faction,
        /// quest flags, etc. Effect-granted tags are re-derived on restore from the re-applied effects, so
        /// they are deliberately excluded here to avoid double-granting a ref-counted tag.
        /// </summary>
        public readonly List<string> OwnedTags = new List<string>();

        /// <summary>
        /// §14.2 region memberships: the regions the controller is a member of, in the order the regions were
        /// placed (§18.3), each with the handles of the saved instances it applied. Empty: a member of none.
        /// </summary>
        public readonly List<RegionMembership> Regions = new List<RegionMembership>();
        /// <summary>
        /// §14.3.6 <c>Stream</c>: the controller stream (§9.5 rule 3). A capture always writes it, whether or not anything
        /// has drawn from it. Null: the snapshot says nothing of it, and a restore leaves the controller stream as it is.
        /// </summary>
        public Jbltx.Ugas.Prediction.StreamState? Stream;
    }

    /// <summary>A region the controller is a member of, and the instances it applied to it (SPEC §14.2 <c>RegionMembership</c>).</summary>
    public struct RegionMembership
    {
        /// <summary>The region. This in-memory snapshot holds the live region; a document names it by <c>Name</c> (§17.4).</summary>
        public Jbltx.Ugas.Spatial.SpatialRegion Region;

        /// <summary>
        /// Handles of the saved instances the region applied that are still running or waiting, in the order it
        /// applied them. The region's generated <c>GrantedTags</c> effect is not listed: it is regenerated (§14.2).
        /// </summary>
        public List<int> AppliedEffects;
    }

    /// <summary>A restored attribute's authoritative base value (§14.2).</summary>
    public struct AttributeState
    {
        public string Set;
        public string Name;
        public float BaseValue;

        /// <summary>
        /// The Current Value at capture, a copy a load may compare (§14.2, §14.4 step 6); null: none. An advance in
        /// which a record ended or started removes every copy of the document (§14.5).
        /// </summary>
        public float? CurrentValue;
    }

    /// <summary>
    /// A non-Instant active effect's resumable state (SPEC §14.3). Instant effects leave no active
    /// state — they are captured implicitly through the attribute base values.
    /// </summary>
    public struct ActiveEffectRecord
    {
        /// <summary>
        /// The instance's handle at capture (§9.9, §14.3); restore creates the instance under it again (§14.4 step 2).
        /// 0 (older records) restores under a new handle above the sequence.
        /// </summary>
        public int Handle;

        public GameplayEffectDefinition Effect;
        public int Level;
        public bool HasDuration;

        /// <summary>
        /// Tick time left at capture (§14.3.1), &gt; 0. Only meaningful when <see cref="HasDuration"/>.
        /// Restore expires the instance this long after the restoring clock's current time.
        /// </summary>
        public double RemainingDuration;

        /// <summary>
        /// Tick time since the last periodic execution, or since application before the first (§14.3.3);
        /// 0 &lt;= PeriodElapsed &lt; Period. The next execution is due Period − PeriodElapsed after restore.
        /// </summary>
        public double PeriodElapsed;

        /// <summary>Total periodic executions fired so far (§14.3.3).</summary>
        public int ExecutionCount;

        /// <summary>
        /// Whether the document holds a <c>PeriodicState</c> for the record (§14.3.3). A load refuses one on an effect
        /// without a Period, and a running record of a periodic effect without one (<c>content-mismatch</c>, §14.4.1).
        /// Null: not stated (a record built in code), and neither is checked.
        /// </summary>
        public bool? HasPeriodicState;

        /// <summary>
        /// v2: how many applications the instance stands for (§9.6 InstanceCount, §14.3.4). Modifiers and
        /// granted tags are present once regardless. A value below 1 restores as 1.
        /// </summary>
        public int InstanceCount;

        /// <summary>
        /// v1 only: the old stack count. Migrated on restore into <see cref="InstanceCount"/>; modifiers then
        /// count once, so a v1 snapshot with merged stacks restores to different (now correct) values.
        /// </summary>
        public int Stacks;

        /// <summary>
        /// The effect's instigator id (§14.3.2 provenance) and its live source runtime, so a source-scaled
        /// magnitude (§9.4.2) re-derives against the original instigator on restore instead of falling back
        /// to the restoring controller. <see cref="Source"/> is the in-memory live reference (this snapshot
        /// holds live definition references); disk serialization would resolve <see cref="InstigatorId"/>.
        /// </summary>
        public int InstigatorId;
        public IUgasRuntime Source;

        /// <summary>
        /// §14.3.2: the instance's instigator is another GC, whether or not it still exists. A restore binds
        /// <see cref="Source"/> when that GC still exists, and otherwise restores the instance with no instigator,
        /// reading every late <c>Source</c> read from <see cref="SourceLastValues"/>. False for a self-applied
        /// instance and for one with no instigator (a region applied it, §17.4).
        /// </summary>
        public bool InstigatorIsOther;

        /// <summary>
        /// §14.3.2: the instance has no instigator (a region applied it, or last merged into it, §17.4); a document
        /// omits its <c>InstigatorGC</c>. False with no <see cref="InstigatorIsOther"/>: self-applied.
        /// </summary>
        public bool NoInstigator;

        /// <summary>§14.3.2 <c>SourceAbility</c>: the <c>Name</c> of the ability that applied the instance; null when none did.</summary>
        public string SourceAbility;

        /// <summary>
        /// §14.3.2 / §14.6: in a world save, the <c>InstanceId</c> of the instigator, a GC of the save; null otherwise. A
        /// world load resolves it once every instance is created, against the instances of the save, and binds
        /// <see cref="Source"/> to the one it names. A self-applied record's is its own instance's.
        /// </summary>
        public string InstigatorInstanceId;

        /// <summary>
        /// §14.3.5: the running instance's rank among the running instances of its world, in the order they became
        /// active. A capture writes it on every running record; a world save carries it on each (§14.6) and a world
        /// load ranks the restored instances of all its controllers by it. A restore of one snapshot does not read it.
        /// Null on a waiting record.
        /// </summary>
        public long? ActivationOrder;

        /// <summary>
        /// §14.3.2 <c>SourceLastValues</c>: for each Attribute the effect reads from its instigator by a late
        /// <c>Source</c> read (a live <c>Source</c> magnitude, or one evaluated at a periodic execution, §9.4.2), its
        /// value at the capture, or the kept value once the instigator no longer exists. Written when
        /// <see cref="InstigatorIsOther"/> and the effect makes such a read; a restore refuses such a record that
        /// lacks one (<c>content-mismatch</c>, §14.4.1). Null or empty: none.
        /// </summary>
        public IReadOnlyDictionary<string, float> SourceLastValues;

        /// <summary>Per-application SetByCaller magnitudes (§9.4.2), so a durational SetByCaller effect resolves
        /// to the same values after restore instead of falling back to the static magnitude.</summary>
        public IReadOnlyDictionary<string, float> SetByCaller;

        /// <summary>
        /// Magnitudes captured at application, by modifier index (§9.4.2, §14.3 <c>CapturedAttributes</c>): a
        /// <c>Snapshot</c> AttributeBased magnitude, or a live one frozen when its source GC was destroyed.
        /// NaN marks a modifier with no capture. Restore keeps these values instead of evaluating the
        /// magnitude again. Null (a snapshot written before captures were saved) re-evaluates them.
        /// This in-memory record stores the resolved magnitude, not the backing attribute's value.
        /// </summary>
        public float[] CapturedMagnitudes;

        /// <summary>
        /// §9.4.2, §14.3.2 <c>CustomMagnitudes</c>: the kept value of each modifier whose magnitude is a
        /// <c>CustomCalculation</c>, by its index in the effect's <c>Modifiers</c>. A restore uses these and never runs
        /// the calculator; a load refuses a record that lacks one (<c>content-mismatch</c>) or holds a value that is not
        /// finite (<c>malformed</c>). An index that names no such modifier is ignored. Null or empty: none.
        /// </summary>
        public IReadOnlyDictionary<int, float> CustomMagnitudes;

        /// <summary>
        /// §14.3.2 <c>CapturedAttributes</c>: the Current Value each <c>Snapshot</c> AttributeBased magnitude read at
        /// application, by modifier index (NaN: none). A save writes these, not values rebuilt from
        /// <see cref="CapturedMagnitudes"/>, which is lossy. Null: not kept (a record built in code).
        /// </summary>
        public float[] CapturedValues;

        /// <summary>
        /// §9.5, §14.3.2 <c>CapturedAttributes</c>: the value each <c>OnApplication</c> source capture of the effect's
        /// Execution Calculation read at application, by attribute name. Null: none kept, taken again when the load ends.
        /// </summary>
        public Dictionary<string, float> SourceApplicationCaptures;

        /// <summary>As <see cref="SourceApplicationCaptures"/>, for the target captures.</summary>
        public Dictionary<string, float> TargetApplicationCaptures;

        /// <summary>
        /// §14.3.4: present if and only if the effect's policy is RunInSequence. Every record of one
        /// queue carries it, with QueueIndex 0 .. n−1 per effect; 0 is the running instance.
        /// </summary>
        public ExecutionPolicyState? ExecutionPolicyState;

        /// <summary>
        /// §9.8 / §14.3: the handles of the grants a running instance holds, one per granted entry of its effect's
        /// GrantedAbilities in declaration order. Null or empty when it holds none; a waiting record holds none.
        /// The grants themselves are not in <see cref="GCSnapshot.GrantedAbilities"/>: the restore makes them again.
        /// </summary>
        public List<AbilitySpecHandle> GrantHandles;
        /// <summary>
        /// §14.3.6 <c>Stream</c>: the instance's effect stream (§9.5 rule 3), present exactly when its effect has an
        /// execution. A waiting record carries the stream it took when it was applied, with <c>Draws</c> 0. A restore
        /// installs it as is: no seed is drawn.
        /// </summary>
        public Jbltx.Ugas.Prediction.StreamState? Stream;
        /// <summary>
        /// Whether the document holds a <c>Stream</c> for the record. A load refuses a record of an effect with an
        /// execution that has none, and a <c>Stream</c> on an effect without one (<c>content-mismatch</c>, §14.4.1).
        /// Null: not stated (a record built in code), and the missing stream is not checked.
        /// </summary>
        public bool? HasStream;
    }

    /// <summary>A RunInSequence record's place in its queue (SPEC §14.3.4).</summary>
    public struct ExecutionPolicyState
    {
        /// <summary>0-based position in the queue of its effect: 0 is running, higher values wait, in order.</summary>
        public int QueueIndex;
    }

    /// <summary>A granted ability not sourced from an active effect (§14.2).</summary>
    public struct AbilityGrant
    {
        public GameplayAbilityDefinition Ability;
        public int Level;

        /// <summary>The Input Action the grant is bound to (§4.6, §11.9), or null. Older records leave it null.</summary>
        public string InputID;

        /// <summary>The grant's handle at capture (§8.1); restore grants it under this handle again (§14.4 step 3). Older records leave it invalid.</summary>
        public AbilitySpecHandle Handle;
    }
}
