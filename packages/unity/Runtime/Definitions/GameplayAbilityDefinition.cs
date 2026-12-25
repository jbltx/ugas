using System;
using System.Collections.Generic;
using UnityEngine;

namespace Jbltx.Ugas.Definitions
{
    /// <summary>Tag sets governing an ability's activation, blocking, and cancellation (SPEC §8).</summary>
    [Serializable]
    public struct AbilityTagSet
    {
        public List<string> AbilityTags;
        public List<string> BlockedByTags;
        public List<string> BlockAbilitiesWithTags;
        public List<string> CancelAbilitiesWithTags;
        public List<string> ActivationRequiredTags;
        public List<string> ActivationBlockedTags;
        public List<string> ActivationOwnedTags;
    }

    /// <summary>A serialized key/value parameter for an ability task.</summary>
    [Serializable]
    public struct TaskParam
    {
        public string Key;
        public string Value;
    }

    /// <summary>A single ability-task entry (SPEC §10).</summary>
    [Serializable]
    public struct AbilityTaskDefinition
    {
        [Tooltip("Task type identifier, e.g. PlayMontage, WaitGameplayEvent.")]
        public string Type;

        public List<TaskParam> Params;

        [Tooltip("Seconds between ticks; 0 = every frame. Only meaningful for ticking tasks.")]
        public float TickInterval;

        [Tooltip("Tick scheduling priority when the per-frame budget is exhausted; higher ticks first.")]
        public int Priority;

        [Serializable]
        private struct TaskList
        {
            public List<AbilityTaskDefinition> Tasks;
        }

        /// <summary>
        /// Encodes task definitions as one param value: the <c>Tasks</c> param of a <c>WaitAny</c> (§10.8), whose
        /// children are task definitions. A child's own <c>Tasks</c> param nests the same way.
        /// </summary>
        public static string EncodeTasks(IEnumerable<AbilityTaskDefinition> tasks)
            => JsonUtility.ToJson(new TaskList { Tasks = tasks != null ? new List<AbilityTaskDefinition>(tasks) : new List<AbilityTaskDefinition>() });

        /// <summary>Decodes a value written by <see cref="EncodeTasks"/>; an empty or absent value is no task.</summary>
        public static List<AbilityTaskDefinition> DecodeTasks(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return new List<AbilityTaskDefinition>();
            return JsonUtility.FromJson<TaskList>(value).Tasks ?? new List<AbilityTaskDefinition>();
        }
    }

    /// <summary>
    /// A gameplay ability, authored as a Unity asset (SPEC §8). Serialized to <c>.asset</c> YAML;
    /// imported from a spec <c>gameplay_ability.yaml</c> by the editor importer. Cost and cooldown
    /// reference <see cref="GameplayEffectDefinition"/> assets.
    /// </summary>
    [CreateAssetMenu(menuName = "UGAS/Gameplay Ability", fileName = "GameplayAbilityDefinition")]
    public sealed class GameplayAbilityDefinition : ScriptableObject
    {
        [SerializeField] private string _abilityName;
        [SerializeField] private AbilityTagSet _tags;
        [SerializeField] private GameplayEffectDefinition _cost;
        [SerializeField] private GameplayEffectDefinition _cooldown;
        [SerializeField] private List<AbilityTaskDefinition> _tasks = new List<AbilityTaskDefinition>();
        [Tooltip("Targeting range (§8.7, §17.3). 0 = self-targeted or no range gate.")]
        [SerializeField, Min(0f)] private float _maxRange;
        [Tooltip("Who the ability may hit, relative to its owner (§8.7, §17.2). Unset: each task's affiliation, else ExcludeSelf.")]
        [SerializeField] private bool _hasTarget;
        [SerializeField] private Jbltx.Ugas.Spatial.Affiliation _target;

        [Header("Provenance")]
        [Tooltip("Original Cost effect name from the spec pack (resolved to an asset at import time).")]
        [SerializeField] private string _costRef;
        [SerializeField] private string _cooldownRef;

        [Header("Metadata")]
        [SerializeField] private string _displayName;
        [SerializeField, TextArea] private string _description;

        public string AbilityName => _abilityName;
        public AbilityTagSet Tags => _tags;
        public GameplayEffectDefinition Cost => _cost;
        public GameplayEffectDefinition Cooldown => _cooldown;
        public IReadOnlyList<AbilityTaskDefinition> Tasks => _tasks;

        /// <summary>
        /// The ability's <c>MaxRange</c> (§8.7): the range of §8.3 check 8 when an activation names a target, and the
        /// fallback range of its <c>ApplyEffectToTarget</c> tasks (§10.8). 0 means no range gate.
        /// </summary>
        public float MaxRange => _maxRange;

        /// <summary>Sets <see cref="MaxRange"/> (importer / authoring / tests). Negative values mean 0.</summary>
        public void SetMaxRange(float maxRange) => _maxRange = Mathf.Max(0f, maxRange);

        /// <summary>
        /// The ability's root <c>target</c> (§8.7, §17.2), or null when it declares none: the affiliation of §8.3 check 9
        /// when an activation names a target, and the fallback affiliation of its <c>ApplyEffectToTarget</c> and
        /// <c>ApplyEffectToActorsInRadius</c> tasks (§10.8).
        /// </summary>
        public Jbltx.Ugas.Spatial.Affiliation? Target => _hasTarget ? _target : (Jbltx.Ugas.Spatial.Affiliation?)null;

        /// <summary>Sets <see cref="Target"/> (importer / authoring / tests); null clears it.</summary>
        public void SetTarget(Jbltx.Ugas.Spatial.Affiliation? target)
        {
            _hasTarget = target.HasValue;
            _target = target ?? default;
        }

        /// <summary>Spec-pack reference names, kept for late binding when the asset isn't resolved yet.</summary>
        public string CostRef => _costRef;
        public string CooldownRef => _cooldownRef;

        /// <summary>Populates the asset (used by the editor importer).</summary>
        public void Populate(string abilityName, AbilityTagSet tags, List<AbilityTaskDefinition> tasks,
            string costRef, string cooldownRef, string displayName = null, string description = null)
        {
            _abilityName = abilityName;
            _tags = tags;
            _tasks = tasks ?? new List<AbilityTaskDefinition>();
            _costRef = costRef;
            _cooldownRef = cooldownRef;
            _displayName = displayName;
            _description = description;
        }

        /// <summary>Late-binds the cost/cooldown effect assets (editor importer second pass).</summary>
        public void BindEffects(GameplayEffectDefinition cost, GameplayEffectDefinition cooldown)
        {
            _cost = cost;
            _cooldown = cooldown;
        }
    }
}
