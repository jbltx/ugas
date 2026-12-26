using System;
using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using UnityEngine;

namespace Jbltx.Ugas.Scene
{
    /// <summary>A base-value override applied to a placed instance after its config defaults (§18.2).</summary>
    [Serializable]
    public sealed class AttributeOverride
    {
        public string Attribute;
        public float BaseValue;
    }

    /// <summary>
    /// A Gameplay Controller instance placed into a scene (SPEC §18.2): a controller config instanced
    /// at a world pose with startup state.
    /// </summary>
    [Serializable]
    public sealed class ScenePlacement
    {
        [Tooltip("The GameplayControllerConfig to instantiate.")]
        public GameplayControllerConfig Controller;

        [Tooltip("Controller configuration name, used when Controller is not assigned (bound with SceneDefinition.BindNames).")]
        public string ControllerName;

        [Tooltip("Stable identity — the persistence key and the handle for lookups.")]
        public string InstanceId;

        [Tooltip("The local player whose input this instance receives (§11.9, §18.2), numbered from 0. -1 = none: the instance receives no input. Unique among the enabled placements of a loaded world.")]
        public int PlayerIndex = -1;

        /// <summary>True when the placement names a local player (<see cref="PlayerIndex"/> is 0 or more).</summary>
        public bool HasPlayerIndex => PlayerIndex >= 0;

        [Tooltip("Whether the placement has a Position (§18.2 rule 2). Without one the instance is a non-spatial controller (§17.1): it is not registered with the spatial system, so no query, area or region sees it.")]
        public bool HasPosition = true;

        public Vector3 Position;
        public Vector3 EulerRotation;

        [Tooltip("The instance's team (§17.2, §18.2): replaces the controller configuration's Team when set.")]
        public string Team;

        [Tooltip("Tags granted to the instance on spawn (§7).")]
        public List<string> StartupTags = new List<string>();

        [Tooltip("Effects applied to the instance on spawn (§9).")]
        public List<GameplayEffectDefinition> StartupEffects = new List<GameplayEffectDefinition>();

        [Tooltip("The effect name of each StartupEffects entry, by index, used when the entry is not assigned (bound with SceneDefinition.BindNames).")]
        public List<string> StartupEffectNames = new List<string>();

        [Tooltip("The Level of each StartupEffects entry, by index (§18.2, §9.9). A missing entry or one below 1 applies at Level 1.")]
        public List<int> StartupEffectLevels = new List<int>();

        /// <summary>The Level the startup effect at <paramref name="index"/> is applied at (§18.2): 1 when not set.</summary>
        public int StartupEffectLevel(int index) =>
            StartupEffectLevels != null && index < StartupEffectLevels.Count && StartupEffectLevels[index] >= 1 ? StartupEffectLevels[index] : 1;

        [Tooltip("Base-value overrides applied after the config defaults (§5).")]
        public List<AttributeOverride> AttributeOverrides = new List<AttributeOverride>();

        [Tooltip("Whether the instance spawns active. Default true.")]
        public bool Enabled = true;
    }

    /// <summary>A §17.4 region placed at a world origin within the scene (§18.3).</summary>
    [Serializable]
    public sealed class SceneRegionPlacement
    {
        public RegionDefinition Region;
        public Vector3 Origin;
    }

    /// <summary>A named pose for dynamic spawning at runtime (SPEC §18.4).</summary>
    [Serializable]
    public sealed class SceneSpawnPoint
    {
        public string Name;
        public Vector3 Position;
        public Vector3 EulerRotation;
        public List<string> Tags = new List<string>();
    }

    /// <summary>
    /// Authored scene content (SPEC §18): the placements, regions, and spawn points a
    /// <see cref="Jbltx.Ugas.Scene.SceneLoader"/> instantiates into a world. The gameplay overlay —
    /// which controllers exist, where, and in what starting state — not level geometry.
    /// </summary>
    [CreateAssetMenu(menuName = "UGAS/Scene", fileName = "SceneDefinition")]
    public sealed class SceneDefinition : ScriptableObject
    {
        [SerializeField] private string _sceneName;
        [SerializeField] private List<ScenePlacement> _placements = new List<ScenePlacement>();
        [SerializeField] private List<SceneRegionPlacement> _regions = new List<SceneRegionPlacement>();
        [SerializeField] private List<SceneSpawnPoint> _spawnPoints = new List<SceneSpawnPoint>();
        [Tooltip("The names of the parent scenes this scene extends (§18.5). Recorded only: SceneLoader does not compose scenes.")]
        [SerializeField] private List<string> _extends = new List<string>();

        public string SceneName => _sceneName;
        public IReadOnlyList<ScenePlacement> Placements => _placements;
        public IReadOnlyList<SceneRegionPlacement> Regions => _regions;
        public IReadOnlyList<SceneSpawnPoint> SpawnPoints => _spawnPoints;

        /// <summary>The names of the parent scenes this scene extends (§18.5), as authored. SceneLoader does not compose them.</summary>
        public IReadOnlyList<string> Extends => _extends;

        /// <summary>Sets the names of the parent scenes this scene extends (§18.5).</summary>
        public void SetExtends(List<string> extends) => _extends = extends ?? new List<string>();

        /// <summary>
        /// Binds every placement controller, placement startup effect and region applied effect that is named but not
        /// assigned, through <paramref name="controllers"/> and <paramref name="effects"/> (as
        /// <see cref="GameplayControllerConfig.BindGrantedAbilities"/> binds abilities). Returns the names the lookups
        /// could not resolve, in order; such an entry stays unbound and the scene does not load until it is bound.
        /// </summary>
        public List<string> BindNames(Func<string, GameplayControllerConfig> controllers, Func<string, GameplayEffectDefinition> effects)
        {
            var unresolved = new List<string>();
            foreach (var p in _placements)
            {
                if (p == null) continue;
                if (p.Controller == null && !string.IsNullOrEmpty(p.ControllerName))
                {
                    p.Controller = controllers?.Invoke(p.ControllerName);
                    if (p.Controller == null) unresolved.Add(p.ControllerName);
                }
                if (p.StartupEffectNames == null) continue;
                for (int i = 0; i < p.StartupEffectNames.Count; i++)
                {
                    string name = p.StartupEffectNames[i];
                    if (string.IsNullOrEmpty(name)) continue;
                    while (p.StartupEffects.Count <= i) p.StartupEffects.Add(null);
                    if (p.StartupEffects[i] != null) continue;
                    p.StartupEffects[i] = effects?.Invoke(name);
                    if (p.StartupEffects[i] == null) unresolved.Add(name);
                }
            }
            foreach (var r in _regions)
                if (r?.Region != null) unresolved.AddRange(r.Region.BindAppliedEffects(effects));
            return unresolved;
        }

        /// <summary>Populates the asset (editor importer / authoring / tests).</summary>
        public void Populate(string sceneName, List<ScenePlacement> placements,
            List<SceneRegionPlacement> regions, List<SceneSpawnPoint> spawnPoints)
        {
            _sceneName = sceneName;
            _placements = placements ?? new List<ScenePlacement>();
            _regions = regions ?? new List<SceneRegionPlacement>();
            _spawnPoints = spawnPoints ?? new List<SceneSpawnPoint>();
        }
    }
}
