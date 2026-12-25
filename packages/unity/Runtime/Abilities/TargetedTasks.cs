using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Spatial;

namespace Jbltx.Ugas.Abilities
{
    /// <summary>
    /// Applies an effect to one target (SPEC §10.8 <c>ApplyEffectToTarget</c>), with the instigator as source
    /// (§9.4.2). The target is selected when the task activates, by the first §10.8 rule that applies:
    /// <list type="number">
    /// <item><b>Supplied target.</b> When the activation carries target data (§4.5), that target is the only
    /// candidate: it is selected when it passes the filter and is within range, otherwise nothing is selected and
    /// rule 2 does not apply.</item>
    /// <item><b>Nearest candidate.</b> Without target data, the first result of <c>Nearest(ownerAnchor, 1, filter)</c>
    /// (§17.2) that lies within range.</item>
    /// </list>
    /// </summary>
    /// <remarks>
    /// The filter is the task's <c>RequireTags</c>, <c>ExcludeTags</c> and <c>Affiliation</c>, relative to the
    /// instigator and <c>ExcludeSelf</c> by default, so the instigator never matches unless the data asks for it.
    /// Range is the task's <c>MaxRange</c>, falling back to the ability's; 0 or neither means unbounded. If no
    /// target is selected nothing is applied, and the task completes either way, so the sequence continues.
    /// </remarks>
    public sealed class ApplyEffectToTargetTask : AbilityTaskBase
    {
        private readonly UgasController _instigator;
        private readonly ISpatialQueryProvider _provider;
        private readonly GameplayEffectDefinition _effect;
        private readonly float _range;
        private readonly SpatialFilter _filter;
        private readonly UgasController _suppliedTarget;
        private readonly int _level;

        public override string Type => "ApplyEffectToTarget";

        /// <summary>The <c>Name</c> of the ability that runs this task: the <c>SourceAbility</c> of what it applies (§10.8, §9.9).</summary>
        public string SourceAbility { get; set; }

        /// <summary>The activation stream of the activation that runs this task (§9.5 rule 3); null: none.</summary>
        public ActivationStream Activation { get; set; }


        /// <summary>The controller hit by the most recent execution, or null if none was selected (for inspection/tests).</summary>
        public UgasController LastTarget { get; private set; }

        /// <summary>Legacy form: one required and one excluded tag, nearest selection, default affiliation.</summary>
        public ApplyEffectToTargetTask(
            UgasController instigator, ISpatialQueryProvider provider, GameplayEffectDefinition effect,
            float range, string requireTag, string ignoreTag, int level, float tickInterval = 0f, int priority = 0)
            : this(instigator, provider, effect, range,
                new SpatialFilter
                {
                    RequireTags = string.IsNullOrEmpty(requireTag) ? null : new[] { requireTag },
                    ExcludeTags = string.IsNullOrEmpty(ignoreTag) ? null : new[] { ignoreTag },
                },
                null, level, tickInterval, priority) { }

        /// <param name="range">The resolved range (task's, else ability's); 0 or less = unbounded.</param>
        /// <param name="filter">Tags and Affiliation; its Querier is set to <paramref name="instigator"/> here.</param>
        /// <param name="suppliedTarget">The activation's target data (§4.5), or null.</param>
        public ApplyEffectToTargetTask(
            UgasController instigator, ISpatialQueryProvider provider, GameplayEffectDefinition effect,
            float range, SpatialFilter filter, UgasController suppliedTarget, int level, float tickInterval = 0f, int priority = 0)
            : base(tickInterval, priority)
        {
            _instigator = instigator;
            _provider = provider;
            _effect = effect;
            _range = range;
            _filter = filter;
            _filter.Querier = instigator;
            _filter.MaxResults = 0;
            _suppliedTarget = suppliedTarget;
            _level = level;
        }

        protected override void OnActivate()
        {
            LastTarget = null;
            if (_instigator != null && _effect != null)
            {
                var target = Select();
                if (target != null)
                {
                    LastTarget = target;
                    target.ApplyEffect(_effect, _level, _instigator, null, SourceAbility, Activation); // instigator is the source (§9.4.2)
                }
            }

            Complete();
        }

        private UgasController Select()
        {
            // Rule 1: a supplied target is the only candidate. It may have been destroyed during a wait before this task.
            if (_suppliedTarget is object)
            {
                if (_suppliedTarget == null || _suppliedTarget.IsDestroyed || !_filter.Admits(_suppliedTarget)) return null;
                return _range > 0f && !TargetSelection.WithinRange(_provider, _instigator, _suppliedTarget, _range)
                    ? null : _suppliedTarget;
            }

            // Rule 2: the nearest candidate within range, from the owner's anchor (its Avatar's position, §17.1).
            // A bounded range uses one OverlapSphere (nearest-first), so selection and the range test read the same
            // provider snapshot; mixing Nearest with a separate range query can disagree under §17.6 staleness.
            if (_provider == null) return null;
            var origin = _instigator.transform.position;
            var hits = _range > 0f ? _provider.OverlapSphere(origin, _range, _filter) : _provider.Nearest(origin, 1, _filter);
            return hits.Count == 0 ? null : hits[0];
        }
    }

    /// <summary>Anchor and range tests shared by §8.3 check 8 and §10.8 target selection.</summary>
    public static class TargetSelection
    {
        /// <summary>
        /// Whether <paramref name="target"/>'s anchor is within <paramref name="range"/> of <paramref name="owner"/>'s
        /// (§17.3, measured by the provider's §17.2 query, a distance equal to the range included). The owner's anchor
        /// is its Avatar's world position (§17.1), here its transform, so an owner that queries through a provider
        /// need not be registered with it; the target must be an anchor the provider returns.
        /// </summary>
        public static bool WithinRange(ISpatialQueryProvider provider, UgasController owner, UgasController target, float range)
        {
            if (provider == null || owner == null || target == null || target.IsDestroyed) return false;
            var hits = provider.OverlapSphere(owner.transform.position, range,
                new SpatialFilter { Querier = owner, Affiliation = Affiliation.Any });
            for (int i = 0; i < hits.Count; i++)
                if (ReferenceEquals(hits[i], target)) return true;
            return false;
        }
    }

    /// <summary>
    /// Latent task that pauses the ability until the owner's tag state meets a condition (SPEC §10.8
    /// <c>WaitTagAdded</c> / <c>WaitTagRemoved</c>). Completes during its activation if the condition already
    /// holds; otherwise right after the effect event that meets it, before the next event (§10.7 rule 9).
    /// A tag changed outside an effect event (a loose tag) is seen on the owner's next update.
    /// </summary>
    public abstract class WaitTagTaskBase : AbilityTaskBase
    {
        private readonly UgasController _owner;
        private readonly string _tagName;
        private int _waitId;

        protected WaitTagTaskBase(UgasController owner, string tagName, float tickInterval, int priority)
            : base(tickInterval, priority)
        {
            _owner = owner;
            _tagName = tagName;
        }

        /// <summary>True when the owner's tags meet the wait's condition.</summary>
        protected abstract bool Met(bool ownerHasTag);

        private bool ConditionMet()
        {
            // No owner or no tag to wait on → nothing to wait for; don't hang the ability.
            if (_owner == null || string.IsNullOrEmpty(_tagName)) return true;
            return Met(_owner.OwnedTags != null && _owner.OwnedTags.HasTag(_tagName));
        }

        protected override void OnActivate()
        {
            if (ConditionMet()) { Complete(); return; }
            _waitId = _owner.Effects.ScheduleCondition(ConditionMet, () => { _waitId = 0; Complete(); });
        }

        protected override void OnCancel() => Release();

        protected override void OnTick(float step)
        {
            if (!ConditionMet()) return;
            Release();
            Complete();
        }

        private void Release()
        {
            if (_waitId != 0) _owner.Effects.CancelWait(_waitId);
            _waitId = 0;
        }
    }

    /// <summary>Waits until the owner has <c>Tag</c> (SPEC §10.8 <c>WaitTagAdded</c>), e.g. "resume once <c>State.Reloaded</c> appears".</summary>
    public sealed class WaitTagAddedTask : WaitTagTaskBase
    {
        public override string Type => "WaitTagAdded";

        public WaitTagAddedTask(UgasController owner, string tagName, float tickInterval = 0f, int priority = 0)
            : base(owner, tagName, tickInterval, priority) { }

        protected override bool Met(bool ownerHasTag) => ownerHasTag;
    }

    /// <summary>Waits until the owner no longer has <c>Tag</c> (SPEC §10.8 <c>WaitTagRemoved</c>).</summary>
    public sealed class WaitTagRemovedTask : WaitTagTaskBase
    {
        public override string Type => "WaitTagRemoved";

        public WaitTagRemovedTask(UgasController owner, string tagName, float tickInterval = 0f, int priority = 0)
            : base(owner, tagName, tickInterval, priority) { }

        protected override bool Met(bool ownerHasTag) => !ownerHasTag;
    }

    /// <summary>
    /// Latent input task (SPEC §10.3 Input-Based / WaitInputRelease): pauses the ability until the
    /// triggering input action is released — the "hold to aim / charge, release to fire" shape. Polls the
    /// owner's <see cref="Jbltx.Ugas.Input.IInputStateSource"/> (auto-wired by the input system), completing
    /// once the action is no longer held. If no input state is attached (an unwired eval-sim) or no action
    /// is named, it completes immediately rather than hanging the ability.
    /// </summary>
    public sealed class WaitInputReleaseTask : AbilityTaskBase
    {
        private readonly UgasController _owner;
        private readonly string _action;

        public override string Type => "WaitInputRelease";

        public WaitInputReleaseTask(UgasController owner, string action, float tickInterval = 0f, int priority = 0)
            : base(tickInterval, priority)
        {
            _owner = owner;
            _action = action;
        }

        protected override void OnTick(float step)
        {
            var input = _owner != null ? _owner.InputState : null;
            if (input == null || string.IsNullOrEmpty(_action)) { Complete(); return; } // unwired → don't hang
            if (!input.IsActionHeld(_action)) Complete(); // released
        }
    }
}
