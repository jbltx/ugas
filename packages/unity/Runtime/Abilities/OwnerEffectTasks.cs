using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;

namespace Jbltx.Ugas.Abilities
{
    /// <summary>
    /// Applies an effect to the ability's owner (SPEC §10.3): the payload of self-targeted verbs like
    /// gather (grant materials), consume (restore a need), or buff-self. Instantaneous: it completes
    /// during its own activation (§10.7 rule 2). Resolves its <c>EffectClass</c>
    /// against the instigator's effect registry and applies it, with the owner as the source.
    /// </summary>
    public sealed class ApplyEffectToOwnerTask : AbilityTaskBase
    {
        private readonly UgasController _owner;
        private readonly GameplayEffectDefinition _effect;
        private readonly int _level;

        public override string Type => "ApplyEffectToOwner";

        /// <summary>The <c>Name</c> of the ability that runs this task: the <c>SourceAbility</c> of what it applies (§10.8, §9.9).</summary>
        public string SourceAbility { get; set; }

        /// <summary>The activation stream of the activation that runs this task (§9.5 rule 3); null: none.</summary>
        public ActivationStream Activation { get; set; }


        public ApplyEffectToOwnerTask(UgasController owner, GameplayEffectDefinition effect, int level, float tickInterval = 0f, int priority = 0)
            : base(tickInterval, priority)
        {
            _owner = owner;
            _effect = effect;
            _level = level;
        }

        protected override void OnActivate()
        {
            // A condition continuation the application meets may throw: the task still completes (§10.7 rule 2).
            try { if (_owner != null && _effect != null) _owner.ApplyEffect(_effect, _level, _owner, null, SourceAbility, Activation); }
            finally { Complete(); }
        }
    }

    /// <summary>
    /// Removes an active effect from the ability's owner by effect class (SPEC §10.3): the payload of
    /// verbs that clear a state — dropping a stance, cancelling a channel, ending a self-applied buff.
    /// Removes every active and queued instance of the effect, whoever applied it, together (§9.6 rule 5): the
    /// waiting ones first so none starts, then the running ones in the order they became active. No-op when there is none.
    /// Instantaneous: it completes during its own activation (§10.7 rule 2).
    /// </summary>
    public sealed class RemoveEffectFromOwnerTask : AbilityTaskBase
    {
        private readonly UgasController _owner;
        private readonly string _effectName;

        public override string Type => "RemoveEffectFromOwner";

        // The effect class this task removes.
        internal string EffectName => _effectName;

        public RemoveEffectFromOwnerTask(UgasController owner, string effectName, float tickInterval = 0f, int priority = 0)
            : base(tickInterval, priority)
        {
            _owner = owner;
            _effectName = effectName;
        }

        protected override void OnActivate()
        {
            // Reference check: a cleanup task runs during a §4.3 cleanup after the host destroyed the GameObject.
            try { if (!(_owner is null)) _owner.RemoveAllEffectsByName(_effectName); }
            finally { Complete(); }
        }
    }
}
