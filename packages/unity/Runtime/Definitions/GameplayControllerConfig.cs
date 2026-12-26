using System;
using System.Collections.Generic;
using UnityEngine;

namespace Jbltx.Ugas.Definitions
{
    /// <summary>An ability granted to a controller at startup.</summary>
    [Serializable]
    public struct GrantedAbilityConfig
    {
        public GameplayAbilityDefinition Ability;

        [Tooltip("Ability name, used when Ability is not assigned (bound with GameplayControllerConfig.BindGrantedAbilities).")]
        public string AbilityClass;

        [Min(1)] public int Level;

        [Tooltip("Input binding identifier; references an Action Name from the input layer.")]
        public string InputID;
    }

    /// <summary>
    /// An effect applied to a controller when it initialises (SPEC §4.3 step 6, the controller's
    /// <c>StartupEffects</c>). <see cref="Effect"/> is the asset reference; when it is empty the effect is
    /// resolved by <see cref="EffectClass"/> through <c>UgasController.RegisterEffect</c>.
    /// </summary>
    [Serializable]
    public struct StartupEffectConfig
    {
        public GameplayEffectDefinition Effect;

        [Tooltip("Effect name, used when Effect is not assigned (resolved via UgasController.RegisterEffect).")]
        public string EffectClass;

        [Min(1)] public int Level;
    }

    /// <summary>
    /// Authoring config for a <see cref="Jbltx.Ugas.Runtime.UgasController"/>, as a Unity asset
    /// (SPEC §4). Declares which attribute sets to register, abilities to grant, the tag registry to
    /// use, and the starting owned tags. Imported from a spec <c>gameplay_controller.yaml</c> by the
    /// editor importer (which also captures base values into <see cref="StartingAttributeValues"/>).
    /// </summary>
    [CreateAssetMenu(menuName = "UGAS/Gameplay Controller Config", fileName = "GameplayControllerConfig")]
    public sealed class GameplayControllerConfig : ScriptableObject
    {
        [Serializable]
        public struct StartingAttribute
        {
            public string SetName;
            public string AttributeName;
            public float BaseValue;
        }

        [SerializeField] private GameplayTagRegistry _tagRegistry;
        [SerializeField] private List<AttributeSetDefinition> _attributeSets = new List<AttributeSetDefinition>();
        [Tooltip("Attribute set names, in declared order; an entry whose set is not assigned is bound with GameplayControllerConfig.BindAttributeSets.")]
        [SerializeField] private List<string> _attributeSetNames = new List<string>();
        [SerializeField] private List<GrantedAbilityConfig> _grantedAbilities = new List<GrantedAbilityConfig>();
        [SerializeField] private List<string> _startingTags = new List<string>();
        [SerializeField] private List<StartingAttribute> _startingAttributeValues = new List<StartingAttribute>();
        [SerializeField, UnityEngine.Serialization.FormerlySerializedAs("_activeEffects")] private List<StartupEffectConfig> _startupEffects = new List<StartupEffectConfig>();
        [SerializeField] private ControllerReplication _replication = ControllerReplication.Mixed;
        [Tooltip("The team every controller created from this configuration is on (§4.6, §17.2), unless a scene placement or the creating code names another. Empty = no team (Neutral to everyone).")]
        [SerializeField] private string _team;

        [Tooltip("§9.5 rule 5: whether this configuration gives its controllers a Seed. Without one the runtime picks Seed 0.")]
        [SerializeField] private bool _hasSeed;
        [Tooltip("§9.5 rule 5: the Seed of each controller created from this configuration: its controller stream is the stream of this Seed and Sub 0.")]
        [SerializeField] private ulong _seed;

        [Header("Metadata")]
        [SerializeField] private string _displayName;

        public GameplayTagRegistry TagRegistry => _tagRegistry;
        public IReadOnlyList<AttributeSetDefinition> AttributeSets => _attributeSets;
        /// <summary>The attribute set names the definition lists (§4.6), in order; empty when the sets were assigned directly.</summary>
        public IReadOnlyList<string> AttributeSetNames => _attributeSetNames;
        public IReadOnlyList<GrantedAbilityConfig> GrantedAbilities => _grantedAbilities;
        public IReadOnlyList<string> StartingTags => _startingTags;
        public IReadOnlyList<StartingAttribute> StartingAttributeValues => _startingAttributeValues;

        /// <summary>Effects applied at initialisation, in declared order, after the owned tags (§4.3).</summary>
        public IReadOnlyList<StartupEffectConfig> StartupEffects => _startupEffects;
        public ControllerReplication Replication => _replication;

        /// <summary>The configuration's <c>Team</c> (§4.6, §17.2), or null. Never part of a snapshot.</summary>
        public string Team => string.IsNullOrEmpty(_team) ? null : _team;

        /// <summary>Whether this configuration gives its controllers a <see cref="Seed"/> (§9.5 rule 5).</summary>
        public bool HasSeed => _hasSeed;

        /// <summary>
        /// The Seed each controller created from this configuration is given (§9.5 rule 5), when <see cref="HasSeed"/>:
        /// its controller stream is the stream of this Seed and Sub 0 (§9.5 rule 3).
        /// </summary>
        public ulong Seed => _seed;

        /// <summary>Sets <see cref="Seed"/>; null gives none.</summary>
        public void SetSeed(ulong? seed)
        {
            _hasSeed = seed.HasValue;
            _seed = seed ?? 0;
        }

        /// <summary>Sets <see cref="Team"/> (importer / authoring / tests). Null or empty means no team.</summary>
        public void SetTeam(string team) => _team = team;

        public void SetTagRegistry(GameplayTagRegistry registry) => _tagRegistry = registry;
        public void SetAttributeSets(List<AttributeSetDefinition> sets) => _attributeSets = sets ?? new List<AttributeSetDefinition>();
        public void SetStartupEffects(List<StartupEffectConfig> effects) => _startupEffects = effects ?? new List<StartupEffectConfig>();
        public void SetGrantedAbilities(List<GrantedAbilityConfig> grants) => _grantedAbilities = grants ?? new List<GrantedAbilityConfig>();

        /// <summary>
        /// Sets the attribute sets by name (importer): each name is an entry of <see cref="AttributeSets"/>, unbound
        /// until <see cref="BindAttributeSets"/> or <see cref="BindNames"/> resolves it.
        /// </summary>
        public void SetAttributeSetNames(List<string> names)
        {
            _attributeSetNames = names ?? new List<string>();
            _attributeSets = new List<AttributeSetDefinition>();
            foreach (var _ in _attributeSetNames) _attributeSets.Add(null);
        }

        /// <summary>
        /// Binds every attribute set named in <see cref="AttributeSetNames"/> and not yet assigned, through
        /// <paramref name="lookup"/>. Returns the names the lookup could not resolve, in order; such a set stays
        /// unbound and the controller does not register it.
        /// </summary>
        public List<string> BindAttributeSets(Func<string, AttributeSetDefinition> lookup)
        {
            var unresolved = new List<string>();
            while (_attributeSets.Count < _attributeSetNames.Count) _attributeSets.Add(null);
            for (int i = 0; i < _attributeSetNames.Count; i++)
            {
                string n = _attributeSetNames[i];
                if (_attributeSets[i] != null || string.IsNullOrEmpty(n)) continue;
                _attributeSets[i] = lookup?.Invoke(n);
                if (_attributeSets[i] == null) unresolved.Add(n);
            }
            return unresolved;
        }

        /// <summary>
        /// Binds every startup effect that names its effect by <see cref="StartupEffectConfig.EffectClass"/> only,
        /// through <paramref name="lookup"/>. Returns the names the lookup could not resolve, in order; such an
        /// effect stays a name, which the runtime still resolves through <c>UgasController.RegisterEffect</c>.
        /// </summary>
        public List<string> BindStartupEffects(Func<string, GameplayEffectDefinition> lookup)
        {
            var unresolved = new List<string>();
            for (int i = 0; i < _startupEffects.Count; i++)
            {
                var e = _startupEffects[i];
                if (e.Effect != null || string.IsNullOrEmpty(e.EffectClass)) continue;
                e.Effect = lookup?.Invoke(e.EffectClass);
                if (e.Effect == null) unresolved.Add(e.EffectClass);
                _startupEffects[i] = e;
            }
            return unresolved;
        }

        /// <summary>
        /// Binds every name the configuration holds: attribute sets, startup effects and granted abilities, in that
        /// order. Returns the names no lookup could resolve.
        /// </summary>
        public List<string> BindNames(Func<string, AttributeSetDefinition> sets,
            Func<string, GameplayEffectDefinition> effects, Func<string, GameplayAbilityDefinition> abilities)
        {
            var unresolved = BindAttributeSets(sets);
            unresolved.AddRange(BindStartupEffects(effects));
            unresolved.AddRange(BindGrantedAbilities(abilities));
            return unresolved;
        }
        /// <summary>
        /// Binds every grant that names its ability by <see cref="GrantedAbilityConfig.AbilityClass"/> only, through
        /// <paramref name="lookup"/> (as an effect's GrantedAbilities are bound). Returns the names the lookup could
        /// not resolve, in order; such a grant stays unbound and the controller does not grant it at start-up.
        /// </summary>
        public List<string> BindGrantedAbilities(Func<string, GameplayAbilityDefinition> lookup)
        {
            var unresolved = new List<string>();
            for (int i = 0; i < _grantedAbilities.Count; i++)
            {
                var g = _grantedAbilities[i];
                if (g.Ability != null || string.IsNullOrEmpty(g.AbilityClass)) continue;
                g.Ability = lookup?.Invoke(g.AbilityClass);
                if (g.Ability == null) unresolved.Add(g.AbilityClass);
                _grantedAbilities[i] = g;
            }
            return unresolved;
        }

        public void SetStartingAttributeValues(List<StartingAttribute> values) => _startingAttributeValues = values ?? new List<StartingAttribute>();

        /// <summary>Populates the asset (used by the editor importer).</summary>
        public void Populate(List<string> startingTags, List<StartingAttribute> startingValues,
            ControllerReplication replication, string displayName)
        {
            _startingTags = startingTags ?? new List<string>();
            _startingAttributeValues = startingValues ?? new List<StartingAttribute>();
            _replication = replication;
            _displayName = displayName;
        }

        // The generated effect holding StartingTags (§9.7), shared by every controller bootstrapped from
        // this config and never serialized (§14). Superseded copies stay alive until this config is
        // disabled, because controllers may still hold them.
        [NonSerialized] private GameplayEffectDefinition _ownedTagsEffect;
        [NonSerialized] private List<string> _ownedTagsEffectTags;
        [NonSerialized] private List<GameplayEffectDefinition> _supersededOwnedTagsEffects;

        /// <summary>
        /// The runtime-generated Infinite effect that grants <see cref="StartingTags"/> (§4.3 step 5, §9.7),
        /// or null when there are none. Created once per config and regenerated if the tags change.
        /// </summary>
        public GameplayEffectDefinition GetOwnedTagsEffect()
        {
            if (_startingTags == null || _startingTags.Count == 0) return null;
            if (_ownedTagsEffect != null && SameTags(_ownedTagsEffectTags, _startingTags)) return _ownedTagsEffect;
            if (_ownedTagsEffect != null) (_supersededOwnedTagsEffects ??= new List<GameplayEffectDefinition>()).Add(_ownedTagsEffect);
            _ownedTagsEffectTags = new List<string>(_startingTags);
            _ownedTagsEffect = GameplayEffectDefinition.CreateGenerated("GE_Generated_OwnedTags", new List<string>(_startingTags));
            return _ownedTagsEffect;
        }

        private static bool SameTags(List<string> a, List<string> b)
        {
            if (a == null || a.Count != b.Count) return false;
            for (int i = 0; i < a.Count; i++) if (a[i] != b[i]) return false;
            return true;
        }

        private void OnDisable()
        {
            DestroyGenerated(_ownedTagsEffect);
            _ownedTagsEffect = null;
            _ownedTagsEffectTags = null;
            if (_supersededOwnedTagsEffects != null)
            {
                foreach (var e in _supersededOwnedTagsEffects) DestroyGenerated(e);
                _supersededOwnedTagsEffects = null;
            }
        }

        private static void DestroyGenerated(UnityEngine.Object o)
        {
            if (o == null) return;
            if (Application.isPlaying) Destroy(o);
            else DestroyImmediate(o);
        }
    }
}
