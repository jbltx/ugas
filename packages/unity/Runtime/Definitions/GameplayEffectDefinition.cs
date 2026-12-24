using System;
using System.Collections.Generic;
using Jbltx.Ugas.Kernel;
using UnityEngine;

namespace Jbltx.Ugas.Definitions
{
    /// <summary>How a single numeric magnitude (a duration or a modifier amount) is resolved (SPEC §9).</summary>
    [Serializable]
    public struct MagnitudeDefinition
    {
        public MagnitudeType Type;

        [Tooltip("Static value for ScalableFloat / fallback for other types.")]
        public float Value;

        [Header("AttributeBased")]
        public string BackingAttribute;
        public MagnitudeSource Source;
        public float Coefficient;
        public float PreMultiplyAdditive;
        public float PostMultiplyAdditive;
        [Tooltip("AttributeBased on a durational modifier: false (default) keeps the magnitude live, re-evaluated when the backing attribute's Current Value changes; true captures it once at application (§9.4.2).")]
        public bool Snapshot;

        [Header("CustomCalculation / SetByCaller")]
        public string CalculatorClass;
        public string DataTag;

        [Header("ScalableFloat curve (optional, §9.4.2)")]
        [Tooltip("Named curve-table reference; a ScalableFloat's Value is scaled by curve(CurveInput). The curve is registered via UgasController.RegisterCurves (or RegisterCurve); an unresolved curve fails the application. Empty = flat Value.")]
        public string Curve;
        [Tooltip("The curve's x-axis input: an attribute name (e.g. Level) read from the target, or empty to use the applied ability/effect level.")]
        public string CurveInput;

        public static MagnitudeDefinition Scalable(float v) =>
            new MagnitudeDefinition { Type = MagnitudeType.ScalableFloat, Value = v, Coefficient = 1f };

        /// <summary>A ScalableFloat scaled by a named curve table at <paramref name="curveInput"/> (SPEC §9.4.2).</summary>
        public static MagnitudeDefinition ScalableCurved(float v, string curve, string curveInput) =>
            new MagnitudeDefinition { Type = MagnitudeType.ScalableFloat, Value = v, Coefficient = 1f, Curve = curve, CurveInput = curveInput };
    }

    /// <summary>A single attribute modifier within an effect (SPEC §9).</summary>
    [Serializable]
    public struct ModifierDefinition
    {
        [Tooltip("Target attribute name.")]
        public string Attribute;

        [Tooltip("Operation: Add (pre-mult flat), Multiply (factor: 1.25 = +25%, 1 = no change), AddPost (post-mult flat), Override.")]
        public ModifierOp Operation;

        public MagnitudeDefinition Magnitude;

        [Tooltip("Optional aggregation channel. Same-channel Multiply bonuses (factor - 1) sum; different channels multiply.")]
        public string Channel;
    }

    /// <summary>Periodic execution settings for a durational effect (SPEC §9).</summary>
    [Serializable]
    public struct PeriodDefinition
    {
        /// <summary>
        /// Seconds between periodic executions; 0 = not periodic. A double, so a period such as 1/60
        /// keeps the precision the schedule needs (60 executions land on a 1 s expiry). Assets saved
        /// with the earlier float field upgrade losslessly.
        /// </summary>
        [Tooltip("Seconds between periodic executions. 0 = not periodic.")]
        public double Period;

        public bool ExecuteOnApplication;
    }

    /// <summary>The query shape used to resolve an area effect's target set (SPEC §17.2/§17.3).</summary>
    public enum AreaShape
    {
        Sphere = 0,
        Cone = 1,
    }

    /// <summary>
    /// Area-of-effect application for an effect (SPEC §17.3): when <see cref="Enabled"/>, the effect is
    /// applied to every spatial anchor matching the filter within the shape, resolved by a single §17.2
    /// query at application time (a snapshot). Authored alongside the effect; consumed by
    /// <see cref="Jbltx.Ugas.Runtime.UgasController.ApplyAreaEffect"/>.
    /// </summary>
    [Serializable]
    public struct AreaDefinition
    {
        [Tooltip("When false, the effect applies to a single target (no area query).")]
        public bool Enabled;

        [Tooltip("Sphere (radius) or Cone (radius + half-angle). Cone requires provider OverlapCone support.")]
        public AreaShape Shape;

        [Tooltip("Query radius; MAY be AttributeBased so an upgrade or stat scales it (§17.3).")]
        public MagnitudeDefinition Radius;

        [Tooltip("Cone half-angle in degrees (Cone shape only).")]
        public float HalfAngleDeg;

        [Tooltip("Target must own ALL of these tags (§7 hierarchical). Empty = no requirement.")]
        public List<string> RequireTags;

        [Tooltip("Target must own NONE of these tags.")]
        public List<string> ExcludeTags;

        [Tooltip("Cap on affected targets after nearest-first ordering (0 = unbounded).")]
        public int MaxTargets;

        [Tooltip("Affiliation relative to the instigator (§17.2). Default ExcludeSelf: the instigator is not hit (§17.3).")]
        public Jbltx.Ugas.Spatial.Affiliation Affiliation;
    }

    /// <summary>One entry of an effect's <c>GrantedAbilities</c> (§9.8, written like a controller grant, §4.6).</summary>
    [Serializable]
    public struct EffectAbilityGrant
    {
        /// <summary>The ability granted; when null, <see cref="AbilityClass"/> names it (bound later by name).</summary>
        public GameplayAbilityDefinition Ability;

        [Tooltip("Name of the ability, used when Ability is not assigned.")]
        public string AbilityClass;

        [Tooltip("Level of the grant (>= 1). 0 or less means 1. The effect's own level plays no part (§9.8 rule 3).")]
        public int Level;

        [Tooltip("Input Action bound to the grant (§11.2), or empty.")]
        public string InputID;

        /// <summary>The grant's level: <see cref="Level"/>, or 1 when it gives none.</summary>
        public int GrantLevel => Level < 1 ? 1 : Level;

        /// <summary>The ability's name: the bound definition's, else <see cref="AbilityClass"/>.</summary>
        public string Name => Ability != null ? Ability.AbilityName : AbilityClass;
    }

    /// <summary>
    /// A gameplay effect, authored as a Unity asset (SPEC §9). Serialized to <c>.asset</c> YAML;
    /// imported from a spec <c>gameplay_effect.yaml</c> by the editor importer. The runtime applies
    /// it via <see cref="Jbltx.Ugas.Runtime.GameplayEffectsSystem"/>.
    /// </summary>
    [CreateAssetMenu(menuName = "UGAS/Gameplay Effect", fileName = "GameplayEffectDefinition")]
    public sealed class GameplayEffectDefinition : ScriptableObject
    {
        [SerializeField] private string _effectName;
        [SerializeField] private DurationPolicy _durationPolicy = DurationPolicy.Instant;
        [SerializeField] private MagnitudeDefinition _duration;
        [SerializeField] private PeriodDefinition _period;
        [SerializeField] private ExecutionPolicy _executionPolicy = ExecutionPolicy.RunInParallel;
        [SerializeField] private int _priority;
        [Tooltip("§9.6 cap on live instances (active + queued) of this effect on one target; 0 = unbounded. No effect under RunInMerge.")]
        [SerializeField] private int _maxInstances;
        [Tooltip("§9.6: what an application at MaxInstances does. Reject (the default) fails it.")]
        [SerializeField] private OverflowPolicy _overflowPolicy = OverflowPolicy.Reject;
        [SerializeField] private List<ModifierDefinition> _modifiers = new List<ModifierDefinition>();
        [SerializeField] private List<string> _grantedTags = new List<string>();
        [SerializeField] private List<string> _applicationRequiredTags = new List<string>();
        [SerializeField] private List<string> _applicationBlockedTags = new List<string>();
        [SerializeField] private List<string> _gameplayCues = new List<string>();
        [Tooltip("§9.1: tags that describe the effect itself; they never change the target.")]
        [SerializeField] private List<string> _effectTags = new List<string>();
        [Tooltip("§9.1: each successful application removes the target's instances of other effects whose GrantedTags or EffectTags match one of these.")]
        [SerializeField] private List<string> _removeEffectsWithTags = new List<string>();
        [Tooltip("§9.2: effects applied to the target when an instance expires. HasDuration only. Not applied by this runtime yet.")]
        [SerializeField] private List<string> _expirationEffects = new List<string>();
        [SerializeField] private AreaDefinition _area;
        [Tooltip("§9.8: abilities a running instance grants to its target, one grant per entry, in order. Not on Instant effects.")]
        [SerializeField] private List<EffectAbilityGrant> _grantedAbilities = new List<EffectAbilityGrant>();

        [Tooltip("Optional ExecCalc_* class name (§9.6): stateful/branching math run when this effect executes.")]
        [SerializeField] private string _executionClass;

        [Header("Metadata")]
        [SerializeField] private string _displayName;
        [SerializeField, TextArea] private string _description;

        public string EffectName => _effectName;
        public DurationPolicy DurationPolicy => _durationPolicy;
        public MagnitudeDefinition Duration => _duration;
        public PeriodDefinition Period => _period;
        public ExecutionPolicy ExecutionPolicy => _executionPolicy;
        public int Priority => _priority;

        /// <summary>§9.6 cap on active + queued instances on one target; 0 means unbounded.</summary>
        public int MaxInstances => _maxInstances;

        /// <summary>Sets <see cref="MaxInstances"/> (importer / authoring / tests). Values below 1 mean unbounded.</summary>
        public void SetMaxInstances(int maxInstances) => _maxInstances = maxInstances < 1 ? 0 : maxInstances;

        /// <summary>§9.6: what an application at <see cref="MaxInstances"/> does.</summary>
        public OverflowPolicy OverflowPolicy => _overflowPolicy;

        /// <summary>Sets <see cref="OverflowPolicy"/> (importer / authoring / tests).</summary>
        public void SetOverflowPolicy(OverflowPolicy policy) => _overflowPolicy = policy;

        /// <summary>§9.1: tags that describe the effect; matched by <see cref="RemoveEffectsWithTags"/>, never granted.</summary>
        public IReadOnlyList<string> EffectTags => _effectTags;

        /// <summary>Sets <see cref="EffectTags"/> (importer / authoring / tests).</summary>
        public void SetEffectTags(List<string> tags) => _effectTags = tags ?? new List<string>();

        /// <summary>
        /// §9.1: each successful application removes, from its target, the instances of other effects whose
        /// <see cref="GrantedTags"/> or <see cref="EffectTags"/> match one of these tags (hierarchical, §7.3).
        /// </summary>
        public IReadOnlyList<string> RemoveEffectsWithTags => _removeEffectsWithTags;

        /// <summary>Sets <see cref="RemoveEffectsWithTags"/> (importer / authoring / tests).</summary>
        public void SetRemoveEffectsWithTags(List<string> tags) => _removeEffectsWithTags = tags ?? new List<string>();

        /// <summary>§9.2: the effects named here are applied when an instance expires. Read, not applied yet.</summary>
        public IReadOnlyList<string> ExpirationEffects => _expirationEffects;

        /// <summary>Sets <see cref="ExpirationEffects"/> (importer / authoring / tests).</summary>
        public void SetExpirationEffects(List<string> names) => _expirationEffects = names ?? new List<string>();

        public IReadOnlyList<ModifierDefinition> Modifiers => _modifiers;
        public IReadOnlyList<string> GrantedTags => _grantedTags;
        public IReadOnlyList<string> ApplicationRequiredTags => _applicationRequiredTags;

        /// <summary>§9.1: the application fails while the target owns any of these tags (hierarchical, §7).</summary>
        public IReadOnlyList<string> ApplicationBlockedTags => _applicationBlockedTags;

        /// <summary>Sets <see cref="ApplicationBlockedTags"/> (importer / authoring / tests).</summary>
        public void SetApplicationBlockedTags(List<string> tags) => _applicationBlockedTags = tags ?? new List<string>();
        public IReadOnlyList<string> GameplayCues => _gameplayCues;
        public AreaDefinition Area => _area;

        /// <summary>
        /// §9.8: the abilities a running instance of this effect grants to its target, one grant per entry in
        /// declaration order, each at the entry's level. Empty on an Instant effect.
        /// </summary>
        public IReadOnlyList<EffectAbilityGrant> GrantedAbilities => _grantedAbilities;

        /// <summary>Sets <see cref="GrantedAbilities"/> (importer / authoring / tests).</summary>
        public void SetGrantedAbilities(List<EffectAbilityGrant> grants) => _grantedAbilities = grants ?? new List<EffectAbilityGrant>();

        /// <summary>
        /// Binds every entry that names its ability by <see cref="EffectAbilityGrant.AbilityClass"/> only, through
        /// <paramref name="lookup"/> (as an ability's Cost and Cooldown are bound by name). An entry the lookup
        /// cannot resolve stays unbound, and the runtime refuses it when an instance starts (§9.8 rule 7).
        /// </summary>
        public void BindGrantedAbilities(System.Func<string, GameplayAbilityDefinition> lookup)
        {
            if (lookup == null) return;
            for (int i = 0; i < _grantedAbilities.Count; i++)
            {
                var g = _grantedAbilities[i];
                if (g.Ability != null || string.IsNullOrEmpty(g.AbilityClass)) continue;
                g.Ability = lookup(g.AbilityClass);
                _grantedAbilities[i] = g;
            }
        }

        /// <summary>True if this effect has periodic execution configured.</summary>
        /// <summary>
        /// True for an effect the runtime generates from a declarative shortcut (§9.7), such as a
        /// controller's <c>OwnedTags</c>. A generated effect has no authored asset and is never serialized (§14).
        /// </summary>
        public bool IsGenerated { get; private set; }

        /// <summary>Creates a runtime-generated Infinite effect that grants <paramref name="grantedTags"/> (§9.7).</summary>
        public static GameplayEffectDefinition CreateGenerated(string effectName, List<string> grantedTags)
        {
            var e = CreateInstance<GameplayEffectDefinition>();
            e.hideFlags = HideFlags.DontSave;
            e.name = effectName;
            e.Populate(effectName, DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                null, grantedTags, null, null);
            e.IsGenerated = true;
            return e;
        }

        public bool IsPeriodic => _period.Period > 0.0;

        /// <summary>True if this effect is applied over an area rather than to a single target (§17.3).</summary>
        public bool HasArea => _area.Enabled;

        /// <summary>Sets the area definition (editor importer / authoring / tests).</summary>
        public void SetArea(in AreaDefinition area) => _area = area;

        /// <summary>The registered ExecCalc_* class run when this effect executes (§9.6); null/empty = none.</summary>
        public string ExecutionClass => _executionClass;

        /// <summary>True if this effect runs a custom execution calculation.</summary>
        public bool HasExecution => !string.IsNullOrEmpty(_executionClass);

        /// <summary>Sets the execution class name (editor importer / authoring / tests).</summary>
        public void SetExecutionClass(string executionClass) => _executionClass = executionClass;

        /// <summary>Spec `Metadata.DisplayName` (§9.1). Presentation only: never changes behaviour.</summary>
        public string DisplayName => _displayName;

        /// <summary>Spec `Metadata.Description` (§9.1). Presentation only: never changes behaviour.</summary>
        public string Description => _description;

        /// <summary>Sets the presentation metadata (used by the editor importer).</summary>
        public void SetMetadata(string displayName, string description)
        {
            _displayName = displayName;
            _description = description;
        }

        /// <summary>Populates the asset (used by the editor importer).</summary>
        public void Populate(
            string effectName, DurationPolicy durationPolicy, MagnitudeDefinition duration,
            PeriodDefinition period, ExecutionPolicy executionPolicy, int priority,
            List<ModifierDefinition> modifiers, List<string> grantedTags,
            List<string> applicationRequiredTags, List<string> gameplayCues)
        {
            _effectName = effectName;
            _durationPolicy = durationPolicy;
            _duration = duration;
            _period = period;
            _executionPolicy = executionPolicy;
            _priority = priority;
            _modifiers = modifiers ?? new List<ModifierDefinition>();
            _grantedTags = grantedTags ?? new List<string>();
            _applicationRequiredTags = applicationRequiredTags ?? new List<string>();
            _gameplayCues = gameplayCues ?? new List<string>();
        }
    }
}
