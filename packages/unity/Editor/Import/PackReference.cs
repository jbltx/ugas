using System;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Scene;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Editor
{
    /// <summary>
    /// A scratch object <see cref="PackBinding"/> reads one serialized reference into, to get a reference of the right
    /// type to a definition of another file. Never saved.
    /// </summary>
    internal sealed class PackReference : ScriptableObject
    {
        public AttributeSetDefinition AttributeSet;
        public GameplayEffectDefinition Effect;
        public GameplayAbilityDefinition Ability;
        public GameplayControllerConfig Controller;
        public SceneDefinition Scene;

        /// <summary>The name of the field that holds a reference of type <paramref name="type"/>.</summary>
        public static string FieldFor(Type type) =>
            type == typeof(AttributeSetDefinition) ? nameof(AttributeSet) :
            type == typeof(GameplayEffectDefinition) ? nameof(Effect) :
            type == typeof(GameplayAbilityDefinition) ? nameof(Ability) :
            type == typeof(GameplayControllerConfig) ? nameof(Controller) :
            type == typeof(SceneDefinition) ? nameof(Scene) :
            throw new ArgumentException($"No reference field for {type.Name}.", nameof(type));

        /// <summary>The reference of type <paramref name="type"/> this object holds.</summary>
        public Object Get(Type type) =>
            type == typeof(AttributeSetDefinition) ? AttributeSet :
            type == typeof(GameplayEffectDefinition) ? Effect :
            type == typeof(GameplayAbilityDefinition) ? Ability :
            type == typeof(GameplayControllerConfig) ? Controller :
            type == typeof(SceneDefinition) ? (Object)Scene :
            throw new ArgumentException($"No reference field for {type.Name}.", nameof(type));
    }
}
