using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Tags;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>
    /// The runtime surface that the Effects and Abilities systems use to act on their owning
    /// controller, decoupling those systems from the concrete <see cref="UgasController"/>
    /// MonoBehaviour.
    /// </summary>
    public interface IUgasRuntime
    {
        /// <summary>The owned-tag container (interned handles).</summary>
        GameplayTagContainer OwnedTags { get; }

        /// <summary>Reads the named attribute's current (derived) value; 0 if absent.</summary>
        float GetCurrentValue(string attributeName);

        /// <summary>Applies a gameplay effect to this controller (e.g. an ability's cost/cooldown).</summary>
        ActiveGameplayEffect ApplyEffect(GameplayEffectDefinition effect, int level);

        /// <summary>
        /// Resolves a magnitude definition to a concrete value. AttributeBased magnitudes read this
        /// controller's attributes unless <paramref name="source"/> is given and the magnitude's
        /// <c>Source</c> is <c>Source</c> (§9.4.2), in which case they read the source/instigator.
        /// </summary>
        float ResolveMagnitude(in MagnitudeDefinition magnitude, int level, IUgasRuntime source = null,
            IReadOnlyDictionary<string, float> setByCaller = null);

        /// <summary>Adds <paramref name="delta"/> to the named attribute's base value (Instant effects).</summary>
        void AddToBaseValue(string attributeName, float delta);

        /// <summary>Overrides the named attribute's base value (Instant Override).</summary>
        void SetBaseValue(string attributeName, float value);

        /// <summary>
        /// Multiplies the named attribute's base value by <paramref name="magnitude"/>, a factor as in the
        /// §5.3 pipeline, applied to the Base Value by an Instant effect (§5.2). e.g. magnitude 2 doubles the
        /// base, 0.75 removes 25%, 1 changes nothing and 0 writes 0.
        /// </summary>
        void MultiplyBaseValue(string attributeName, float magnitude);

        /// <summary>Grants a tag (by name) for the lifetime of an active effect.</summary>
        void GrantTag(string tag);

        /// <summary>Removes a previously granted tag (by name).</summary>
        void RemoveGrantedTag(string tag);

        /// <summary>Recomputes derived (current) attribute values after a change.</summary>
        void RecalculateAttributes();

        /// <summary>
        /// The §8.3 cost check: true when applying <paramref name="cost"/>'s modifiers to each Base Value,
        /// in authored order and without clamping, leaves every modified attribute at or above its resolved
        /// <c>Min</c> (or 0 when it has none). A null cost is always affordable.
        /// </summary>
        bool CanAfford(GameplayEffectDefinition cost, int level = 1);
    }
}
