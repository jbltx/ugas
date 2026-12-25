using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Spatial;
using Jbltx.Ugas.Tags;
using UnityEngine;

namespace Jbltx.Ugas.Abilities
{
    /// <summary>
    /// The spatial ability task (SPEC §10.3 / §17.3): on its first evaluation it applies an effect to
    /// every actor within a radius of the instigator, skipping anyone owning the ignore tag, then
    /// completes. This is the runtime behind an authored <c>ApplyEffectToActorsInRadius</c> task — e.g.
    /// the Barbarian Whirlwind striking every enemy in range with its damage effect.
    /// </summary>
    /// <remarks>
    /// The target set is a single §17.2 query at execution time (a snapshot); each hit receives the
    /// effect through the normal §9 pipeline. If the instigator has no spatial provider, effect, or the
    /// effect can't be resolved, the task completes as a no-op rather than hanging the ability.
    /// </remarks>
    public sealed class ApplyEffectInRadiusTask : AbilityTaskBase
    {
        private readonly UgasController _instigator;
        private readonly ISpatialQueryProvider _provider;
        private readonly GameplayEffectDefinition _effect;
        private readonly float _radius;
        private readonly SpatialFilter _filter;
        private readonly int _level;

        public override string Type => "ApplyEffectToActorsInRadius";

        /// <summary>The <c>Name</c> of the ability that runs this task: the <c>SourceAbility</c> of what it applies (§10.8, §9.9).</summary>
        public string SourceAbility { get; set; }

        /// <summary>The activation stream of the activation that runs this task (§9.5 rule 3); null: none.</summary>
        public ActivationStream Activation { get; set; }


        /// <summary>The set affected by the most recent execution (for inspection/tests); empty until it runs.</summary>
        public IReadOnlyList<UgasController> LastAffected { get; private set; } = System.Array.Empty<UgasController>();

        public ApplyEffectInRadiusTask(
            UgasController instigator, ISpatialQueryProvider provider, GameplayEffectDefinition effect,
            float radius, string ignoreTag, int level, float tickInterval = 0f, int priority = 0)
            : this(instigator, provider, effect, radius,
                new SpatialFilter { ExcludeTags = string.IsNullOrEmpty(ignoreTag) ? null : new[] { ignoreTag } },
                level, tickInterval, priority) { }

        /// <summary>
        /// With the §10.8 filter: <paramref name="filter"/>'s tags and <c>Affiliation</c> (relative to the instigator,
        /// default ExcludeSelf, so the instigator is never hit by default). Its <c>Querier</c> is set here.
        /// </summary>
        public ApplyEffectInRadiusTask(
            UgasController instigator, ISpatialQueryProvider provider, GameplayEffectDefinition effect,
            float radius, SpatialFilter filter, int level, float tickInterval = 0f, int priority = 0)
            : base(tickInterval, priority)
        {
            _instigator = instigator;
            _provider = provider;
            _effect = effect;
            _radius = radius;
            _filter = filter;
            _filter.Querier = instigator;
            _level = level;
        }

        protected override void OnActivate()
        {
            if (_instigator != null && _provider != null && _effect != null)
            {
                // Tags matched by name in each candidate's own registry (§7); Affiliation relative to the instigator (§17.2).
                var hits = _provider.OverlapSphere(_instigator.transform.position, _radius, _filter);
                // Snapshot before applying (§17.3 rule 1): the provider reuses its result buffer. The
                // instigator is the source, so Source-scaled damage resolves against it (§9.4.2).
                var targets = new List<UgasController>(hits);
                for (int i = 0; i < targets.Count; i++) targets[i].ApplyEffect(_effect, _level, _instigator, null, SourceAbility, Activation);
                LastAffected = targets;
            }

            Complete();
        }
    }
}
