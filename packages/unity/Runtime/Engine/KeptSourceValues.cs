using System;
using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Tags;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>
    /// The source of an instance restored with no instigator whose late <c>Source</c> reads use the values its
    /// record kept (SPEC §14.3.2 <c>SourceLastValues</c>, §9.4.2). It answers those reads and nothing else: it is
    /// no controller, owns no tag and cannot be changed.
    /// </summary>
    internal sealed class KeptSourceValues : IUgasRuntime
    {
        private static readonly GameplayTagContainer NoTags = new GameplayTagContainer(new GameplayTagRegistryRuntime());

        public KeptSourceValues(IReadOnlyDictionary<string, float> values)
        {
            var copy = new Dictionary<string, float>(StringComparer.Ordinal);
            if (values != null) foreach (var kv in values) copy[kv.Key] = kv.Value;
            Values = copy;
        }

        /// <summary>The kept value of each Attribute, by name.</summary>
        public IReadOnlyDictionary<string, float> Values { get; }

        public GameplayTagContainer OwnedTags => NoTags;

        public float GetCurrentValue(string attributeName) =>
            attributeName != null && Values.TryGetValue(attributeName, out var v) ? v : 0f;

        public ActiveGameplayEffect ApplyEffect(GameplayEffectDefinition effect, int level) =>
            throw new InvalidOperationException("An instigator that no longer exists cannot be applied to (§14.3.2).");

        public float ResolveMagnitude(in MagnitudeDefinition magnitude, int level, IUgasRuntime source = null,
            IReadOnlyDictionary<string, float> setByCaller = null) =>
            throw new InvalidOperationException("An instigator that no longer exists resolves no magnitude (§14.3.2).");

        public void AddToBaseValue(string attributeName, float delta) { }
        public void SetBaseValue(string attributeName, float value) { }
        public void MultiplyBaseValue(string attributeName, float magnitude) { }
        public void GrantTag(string tag) { }
        public void RemoveGrantedTag(string tag) { }
        public void RecalculateAttributes() { }
        public bool CanAfford(GameplayEffectDefinition cost, int level = 1) => false;
    }
}
