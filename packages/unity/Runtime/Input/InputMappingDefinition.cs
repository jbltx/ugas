using System.Collections.Generic;
using UnityEngine;

namespace Jbltx.Ugas.Input
{
    /// <summary>
    /// Authored device→action bindings for one action set + platform (SPEC §11.5). The runtime resolves
    /// them each frame against an <see cref="IInputSource"/> via <see cref="InputMappingResolver"/>.
    /// </summary>
    [CreateAssetMenu(menuName = "UGAS/Input Mapping", fileName = "InputMappingDefinition")]
    public sealed class InputMappingDefinition : ScriptableObject
    {
        [SerializeField] private string _actionSet;
        [Tooltip("Platform this mapping applies to; empty = all platforms (§11.5).")]
        [SerializeField] private string _platform;
        [SerializeField] private List<InputBinding> _bindings = new List<InputBinding>();

        public string ActionSet => _actionSet;
        public string Platform => _platform;
        public IReadOnlyList<InputBinding> Bindings => _bindings;

        public void Populate(string actionSet, string platform, List<InputBinding> bindings)
        {
            _actionSet = actionSet;
            _platform = platform;
            _bindings = bindings ?? new List<InputBinding>();
        }
    }
}
