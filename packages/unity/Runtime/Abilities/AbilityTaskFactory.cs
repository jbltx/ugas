using System.Collections.Generic;
using System.Globalization;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Spatial;

namespace Jbltx.Ugas.Abilities
{
    /// <summary>
    /// The execution context a task needs beyond its authored definition (SPEC §10): the instigating
    /// controller, the spatial provider it queries (§17), the ability level, the activation's target data
    /// (§4.5) and the ability's <c>MaxRange</c> (§8.7). Supplied by <c>GameplayAbility.OnActivate</c>;
    /// <c>default</c> for context-free tasks.
    /// </summary>
    public readonly struct AbilityTaskContext
    {
        public readonly UgasController Instigator;
        public readonly ISpatialQueryProvider Provider;
        public readonly int Level;

        /// <summary>The target the activation carries (§4.5), or null: the supplied target of §10.8 rule 1.</summary>
        public readonly UgasController Target;

        /// <summary>The ability's <c>MaxRange</c> (§8.7), the fallback of a task's own; 0 = unbounded.</summary>
        public readonly float AbilityMaxRange;

        public AbilityTaskContext(UgasController instigator, ISpatialQueryProvider provider, int level)
            : this(instigator, provider, level, null, 0f) { }

        /// <summary>The <c>Name</c> of the ability whose tasks these are: the <c>SourceAbility</c> of what they apply (§10.8, §9.9).</summary>
        public readonly string SourceAbility;

        public AbilityTaskContext(UgasController instigator, ISpatialQueryProvider provider, int level,
            UgasController target, float abilityMaxRange)
            : this(instigator, provider, level, target, abilityMaxRange, null) { }

        /// <summary>The activation stream of the activation whose tasks these are (§9.5 rule 3): what they apply takes its seed from it.</summary>
        public readonly ActivationStream Activation;

        /// <summary>The ability's <c>target</c> (§8.7), the fallback of a task's own <c>Affiliation</c> (§10.8); null = none.</summary>
        public readonly Affiliation? AbilityTarget;

        public AbilityTaskContext(UgasController instigator, ISpatialQueryProvider provider, int level,
            UgasController target, float abilityMaxRange, string sourceAbility, ActivationStream activation, Affiliation? abilityTarget)
            : this(instigator, provider, level, target, abilityMaxRange, sourceAbility, activation)
        {
            AbilityTarget = abilityTarget;
        }

        public AbilityTaskContext(UgasController instigator, ISpatialQueryProvider provider, int level,
            UgasController target, float abilityMaxRange, string sourceAbility)
            : this(instigator, provider, level, target, abilityMaxRange, sourceAbility, null) { }

        public AbilityTaskContext(UgasController instigator, ISpatialQueryProvider provider, int level,
            UgasController target, float abilityMaxRange, string sourceAbility, ActivationStream activation)
        {
            Activation = activation;
            SourceAbility = sourceAbility;
            Instigator = instigator;
            Provider = provider;
            Level = level;
            Target = target;
            AbilityMaxRange = abilityMaxRange;
            AbilityTarget = null;
        }
    }

    /// <summary>
    /// Builds <see cref="IAbilityTask"/> instances from authored <see cref="AbilityTaskDefinition"/>
    /// data (SPEC §10). Unknown task types fall back to a <see cref="NoOpTask"/> that completes
    /// immediately, so an ability never hangs on a type this reference implementation doesn't model yet.
    /// </summary>
    public static class AbilityTaskFactory
    {
        /// <summary>Context-free convenience: builds tasks that don't need an instigator/provider.</summary>
        public static IAbilityTask Create(in AbilityTaskDefinition def) => Create(def, default);

        public static IAbilityTask Create(in AbilityTaskDefinition def, in AbilityTaskContext ctx)
        {
            switch (def.Type)
            {
                case "WaitDelay":
                    // Genre packs author the wait as `Duration`; older data uses `Seconds`. Accept both.
                    return new WaitDelayTask(GetFloat(def.Params, "Duration", GetFloat(def.Params, "Seconds", 0f)),
                        ctx.Instigator != null ? ctx.Instigator.Effects : null, def.TickInterval, def.Priority);
                case "ApplyEffectToOwner":
                    return new ApplyEffectToOwnerTask(
                        ctx.Instigator,
                        ctx.Instigator != null ? ctx.Instigator.ResolveEffect(GetString(def.Params, "EffectClass", null)) : null,
                        ctx.Level,
                        def.TickInterval,
                        def.Priority) { SourceAbility = ctx.SourceAbility, Activation = ctx.Activation };
                case "RemoveEffectFromOwner":
                    return new RemoveEffectFromOwnerTask(ctx.Instigator, GetString(def.Params, "EffectClass", null), def.TickInterval, def.Priority);
                case "ApplyEffectToActorsInRadius":
                    return new ApplyEffectInRadiusTask(
                        ctx.Instigator,
                        ctx.Provider,
                        ctx.Instigator != null ? ctx.Instigator.ResolveEffect(GetString(def.Params, "EffectClass", null)) : null,
                        GetFloat(def.Params, "Radius", 0f),
                        Filter(def.Params, ctx.AbilityTarget),
                        ctx.Level,
                        def.TickInterval,
                        def.Priority) { SourceAbility = ctx.SourceAbility, Activation = ctx.Activation };
                case "ApplyEffectToTarget":
                    // §10.8: the task's MaxRange, falling back to the ability's; 0 or neither = unbounded.
                    return new ApplyEffectToTargetTask(
                        ctx.Instigator,
                        ctx.Provider,
                        ctx.Instigator != null ? ctx.Instigator.ResolveEffect(GetString(def.Params, "EffectClass", null)) : null,
                        GetFloat(def.Params, "MaxRange", GetFloat(def.Params, "Range", GetFloat(def.Params, "Radius", ctx.AbilityMaxRange))),
                        Filter(def.Params, ctx.AbilityTarget),
                        ctx.Target,
                        ctx.Level,
                        def.TickInterval,
                        def.Priority) { SourceAbility = ctx.SourceAbility, Activation = ctx.Activation };
                case "WaitTagAdded":
                    return new WaitTagAddedTask(
                        ctx.Instigator,
                        GetString(def.Params, "Tag", GetString(def.Params, "WaitTag", null)),
                        def.TickInterval,
                        def.Priority);
                case "WaitTagRemoved":
                    return new WaitTagRemovedTask(
                        ctx.Instigator,
                        GetString(def.Params, "Tag", GetString(def.Params, "WaitTag", null)),
                        def.TickInterval,
                        def.Priority);
                case "WaitInputRelease":
                    return new WaitInputReleaseTask(
                        ctx.Instigator,
                        GetString(def.Params, "InputID", GetString(def.Params, "Action", GetString(def.Params, "InputAction", null))),
                        def.TickInterval,
                        def.Priority);
                case "WaitAny":
                {
                    // §10.8: Params.Tasks holds the children (encoded by AbilityTaskDefinition.EncodeTasks).
                    var defs = AbilityTaskDefinition.DecodeTasks(GetString(def.Params, "Tasks", null));
                    var children = new List<IAbilityTask>(defs.Count);
                    for (int i = 0; i < defs.Count; i++) children.Add(Create(defs[i], ctx));
                    return new WaitAnyTask(children, def.TickInterval, def.Priority);
                }
                default:
                    return new NoOpTask(def.Type, def.TickInterval, def.Priority);
            }
        }

        // §10.8 Target selection: RequireTags, ExcludeTags and Affiliation. Affiliation is the task's own, falling back
        // to the ability's target (§8.7), then ExcludeSelf. The singular RequireTag/TargetTag and
        // IgnoreTargetsWithTag/IgnoreTag of older data are read when the list is absent.
        private static SpatialFilter Filter(List<TaskParam> p, Affiliation? abilityTarget) => new SpatialFilter
        {
            RequireTags = GetList(p, "RequireTags") ?? GetList(p, "RequireTag") ?? GetList(p, "TargetTag"),
            ExcludeTags = GetList(p, "ExcludeTags") ?? GetList(p, "IgnoreTargetsWithTag") ?? GetList(p, "IgnoreTag"),
            Affiliation = SpatialFilter.ParseAffiliation(GetString(p, "Affiliation", null), abilityTarget ?? Affiliation.ExcludeSelf),
        };

        // A list param, imported as its items joined by ',' (see SpecEntityMapper); null when absent or empty.
        private static string[] GetList(List<TaskParam> p, string key)
        {
            string raw = GetString(p, key, null);
            if (string.IsNullOrWhiteSpace(raw)) return null;
            var items = new List<string>();
            foreach (var part in raw.Trim('[', ']').Split(','))
            {
                string t = part.Trim().Trim('"', '\'');
                if (t.Length > 0) items.Add(t);
            }
            return items.Count > 0 ? items.ToArray() : null;
        }

        private static string GetString(List<TaskParam> p, string key, string fallback)
        {
            if (p != null)
            {
                for (int i = 0; i < p.Count; i++)
                    if (p[i].Key == key) return p[i].Value;
            }
            return fallback;
        }

        private static float GetFloat(List<TaskParam> p, string key, float fallback)
        {
            if (p != null)
            {
                for (int i = 0; i < p.Count; i++)
                    if (p[i].Key == key &&
                        float.TryParse(p[i].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var v))
                        return v;
            }
            return fallback;
        }
    }

    /// <summary>Completes during its activation — fallback for task types not yet modeled (SPEC §10.7).</summary>
    public sealed class NoOpTask : AbilityTaskBase
    {
        public override string Type { get; }

        public NoOpTask(string type, float tickInterval = 0f, int priority = 0) : base(tickInterval, priority)
        {
            Type = type;
        }

        protected override void OnActivate() => Complete();
    }
}
