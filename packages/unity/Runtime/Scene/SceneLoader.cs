using System.Collections.Generic;
using System.Runtime.CompilerServices;
using System.Runtime.ExceptionServices;
using Jbltx.Ugas.Input;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Spatial;
using UnityEngine;

namespace Jbltx.Ugas.Scene
{
    /// <summary>
    /// A loaded scene instance (SPEC §18): the controllers, regions, and spawn points a
    /// <see cref="SceneLoader"/> produced, with lookups by instance id / spawn-point name and an
    /// <see cref="Unload"/> that reverses the load.
    /// </summary>
    public sealed partial class LoadedScene
    {
        private readonly UgasSpatialWorld _world;
        private readonly List<UgasController> _spawned = new List<UgasController>();
        private readonly Dictionary<string, UgasController> _instances = new Dictionary<string, UgasController>();
        private readonly List<SpatialRegion> _regions = new List<SpatialRegion>();
        private readonly Dictionary<string, SceneSpawnPoint> _spawnPoints = new Dictionary<string, SceneSpawnPoint>();
        private readonly Dictionary<int, UgasController> _players = new Dictionary<int, UgasController>();
        private readonly UgasLocalPlayers _localPlayers;

        public LoadedScene(UgasSpatialWorld world) : this(world, null) { }

        /// <summary>A scene whose <see cref="Unload"/> releases, in <paramref name="localPlayers"/>, every
        /// player controlling one of its instances, whether the scene or title code assigned it (§11.9).</summary>
        public LoadedScene(UgasSpatialWorld world, UgasLocalPlayers localPlayers)
        {
            _world = world;
            _localPlayers = localPlayers;
            SceneLoader.TrackScene(world, this);
        }

        /// <summary>The instance the scene placed for local player <paramref name="playerIndex"/> (§18.2), or null.</summary>
        public UgasController PlacedFor(int playerIndex)
            => _players.TryGetValue(playerIndex, out var gc) ? gc : null;

        /// <summary>Every spawned instance, in placement order.</summary>
        public IReadOnlyList<UgasController> Instances => _spawned;

        /// <summary>The enabled placements this load did not instantiate because a GC of the world already holds
        /// their <c>InstanceId</c> (§18.2 rule 9), in declaration order.</summary>
        public IReadOnlyList<ScenePlacement> NotInstantiated => _notInstantiated;
        internal readonly List<ScenePlacement> _notInstantiated = new List<ScenePlacement>();

        /// <summary>The regions this scene added to the world.</summary>
        public IReadOnlyList<SpatialRegion> Regions => _regions;

        /// <summary>The instance placed under <paramref name="instanceId"/>, or null.</summary>
        public UgasController Instance(string instanceId)
            => instanceId != null && _instances.TryGetValue(instanceId, out var gc) ? gc : null;

        /// <summary>The spawn point named <paramref name="name"/>, or null.</summary>
        public SceneSpawnPoint SpawnPoint(string name)
            => name != null && _spawnPoints.TryGetValue(name, out var sp) ? sp : null;

        internal void AddInstance(string id, UgasController gc) => AddInstance(id, gc, null, null, false);

        internal void AddInstance(string id, UgasController gc, ScenePlacement placement, string controller, bool anchored)
        {
            _spawned.Add(gc);
            if (!string.IsNullOrEmpty(id)) _instances[id] = gc;
            _entries.Add(new Entry { Id = id, Gc = gc, Placement = placement, Controller = controller, Anchored = anchored });
            if (gc != null) gc.HasAnchor = anchored;
        }

        // Staged only: control is handed over by ApplyPlayers once the whole scene has loaded, so a load that
        // fails part-way changes no player's mapping and emits no ControlChanged.
        internal void AddPlayer(int playerIndex, UgasController gc) => _players[playerIndex] = gc;

        // The load's commit step: every mapping is applied, then every ControlChanged raised. A throwing
        // handler is a listener error, not a load failure: it is logged and the scene stays loaded.
        internal void ApplyPlayers()
        {
            if (_localPlayers == null || _players.Count == 0) return;
            try { _localPlayers.SetControlledAll(_players); }
            catch (System.Exception e) { Debug.LogException(e); }
        }

        internal void AddRegion(SpatialRegion region) => _regions.Add(region);

        internal void AddSpawnPoint(SceneSpawnPoint spawnPoint)
        {
            if (spawnPoint != null && !string.IsNullOrEmpty(spawnPoint.Name)) _spawnPoints[spawnPoint.Name] = spawnPoint;
        }

        /// <summary>
        /// Unloads the scene (SPEC §18.3): destroys the instances of its placements (§4.3, unregistering them from
        /// the world), keeps the instances the title spawned, and drops the scene's regions. Capture per-instance state via §14 before unloading if it must resume.
        /// </summary>
        public void Unload()
        {
            ThrowIfWorldLoadCommitting(nameof(Unload));
            // Every step runs even when one throws (a GC's removal listener, a region's Release): every
            // instance, every region, the player releases, the reservations and the bookkeeping are all
            // drained, then the first exception is rethrown.
            ExceptionDispatchInfo first = null;
            // Only the instances of the scene's placements are destroyed, in creation order: an instance the title
            // spawned is the instance of no placement and stays (§18.3). It leaves the regions below as by an exit.
            for (int i = 0; i < _entries.Count; i++)
            {
                var gc = _entries[i].Gc;
                if (gc is null || _entries[i].Placement == null) continue;
                // Release before the Unity-null check: a GC destroyed outside Unload still holds its
                // player mapping (matched by reference), and its player must see ControlChanged (§11.9).
                // A throwing ControlChanged handler is logged, so it cannot leave the scene half-unloaded.
                try { _localPlayers?.Release(gc); } // a despawned GC is controlled by nobody (§11.9)
                catch (System.Exception e) { Debug.LogException(e); }
                try { _world.Unregister(gc); }
                catch (System.Exception e) { first ??= ExceptionDispatchInfo.Capture(e); }
                if (gc == null) continue; // already destroyed
                // A callback the §4.3 cleanup runs may throw: the cleanup still completes, and the GameObject still goes.
                try { gc.RequestDestroy(); } // §4.3
                catch (System.Exception e) { first ??= ExceptionDispatchInfo.Capture(e); }
                try
                {
                    // DestroyImmediate off the play loop (EditMode tests / editor tooling); Destroy at runtime.
                    // Object.Destroy is deferred and throws in edit mode, so a scene couldn't be torn down there.
                    if (gc == null) continue;
                    if (Application.isPlaying) Object.Destroy(gc.gameObject);
                    else Object.DestroyImmediate(gc.gameObject);
                }
                catch (System.Exception e) { first ??= ExceptionDispatchInfo.Capture(e); }
            }
            // §18.3: the instances of no placement stay in the world. The next scene loaded into it holds them first,
            // in creation order, so a world capture writes them and a world load ends them (§14.6 rules 2 and 5).
            SceneLoader.KeepSurvivors(_world, this);
            for (int i = 0; i < _regions.Count; i++)
            {
                try { _world.RemoveRegion(_regions[i]); }
                catch (System.Exception e) { first ??= ExceptionDispatchInfo.Capture(e); }
            }
            _spawned.Clear();
            _instances.Clear();
            _entries.Clear();
            _regions.Clear();
            // The world holds no scene any more (§18.3).
            Definition = null;
            _spawnPoints.Clear();
            try { SceneLoader.ReleasePlayerIndices(_world, this); }
            catch (System.Exception e) { first ??= ExceptionDispatchInfo.Capture(e); }
            _players.Clear();
            SceneLoader.UntrackScene(_world, this);
            first?.Throw();
        }
    }

    /// <summary>
    /// Instantiates a <see cref="SceneDefinition"/> into a <see cref="UgasSpatialWorld"/> (SPEC §18.3):
    /// regions first, then placements in declaration order (each applying startup state in the §18.2
    /// order — attribute overrides → tags → effects — and registering spatially when it has a Position), then
    /// spawn points, then one region evaluation.
    /// </summary>
    public static partial class SceneLoader
    {
        /// <summary>Loads <paramref name="scene"/> without assigning local players; see the overload.</summary>
        public static LoadedScene Load(SceneDefinition scene, UgasSpatialWorld world) => Load(scene, world, null);

        /// <summary>
        /// Loads <paramref name="scene"/> into <paramref name="world"/>. Each enabled placement with a
        /// <c>PlayerIndex</c> becomes the GC that local player controls in <paramref name="players"/> (§11.9,
        /// §18.2); placements without one are controlled by nobody and receive no input.
        /// </summary>
        /// <exception cref="UgasException">The scene is invalid (§18.2): two enabled placements name the same
        /// <c>PlayerIndex</c>, or an override names an unregistered Attribute. The error is logged and nothing
        /// of the scene is left behind.</exception>
        /// <remarks>Control is handed over last, once every placement has loaded: that is the commit step. A
        /// <see cref="UgasLocalPlayers.ControlChanged"/> handler that throws does not fail the load: every
        /// mapping is applied, every handler still runs, the exception is logged, and the scene is returned
        /// loaded (its instances registered and its <c>PlayerIndex</c> values held until <see cref="LoadedScene.Unload"/>).</remarks>
        public static LoadedScene Load(SceneDefinition scene, UgasSpatialWorld world, UgasLocalPlayers players)
            => Load(scene, world, players, null);

        /// <summary>
        /// As <see cref="Load(SceneDefinition, UgasSpatialWorld, UgasLocalPlayers)"/>, calling
        /// <paramref name="onCreated"/> for each instantiated placement right after its controller is created and
        /// before anything is applied to it (§18.3). A host subscribes there to observe the startup effects' events,
        /// and registers what those effects read (curves, effects by name) before they apply.
        /// </summary>
        /// <exception cref="UgasException">The scene has an authoring error (§17.4, §18.2): an unknown controller,
        /// a duplicate <c>InstanceId</c> or <c>PlayerIndex</c>, an unresolved startup effect, an override on an
        /// unregistered Attribute, or an invalid region. It is found before anything is created, logged, and
        /// nothing of the scene is instantiated.</exception>
        public static LoadedScene Load(SceneDefinition scene, UgasSpatialWorld world, UgasLocalPlayers players,
            System.Action<ScenePlacement, UgasController> onCreated)
        {
            var loaded = new LoadedScene(world, players) { Definition = scene };
            if (scene == null || world == null) return loaded;

            // §18.2 rule 11: a scene with an authoring error is not loaded at all. Every check runs before
            // anything is created, so an invalid scene leaves nothing behind.
            // §18.5: the load is the additive union of the scene and the scenes it extends, parents first.
            var composed = Compose(scene);
            ValidateScene(scene, composed);
            ValidatePlayerIndices(scene, composed);
            // §18.2: PlayerIndex is unique within one loaded world, so a scene may not claim an index another
            // scene loaded into this world still holds. Reserved before anything is created; released by Unload.
            ReservePlayerIndices(scene, composed, world, loaded);

            // The instances an earlier unload of this world kept are still in it (§18.3), created before this load's.
            SceneLoader.AdoptSurvivors(world, loaded);

            var lazy = new LoadSpatialProvider(world.Provider);
            var lazyUsers = new List<UgasController>();
            try
            {
                // 1. Regions first — a zone is ready before an instance spawns into it; no occupancy yet (§18.3).
                var regions = composed.Regions;
                for (int i = 0; i < regions.Count; i++)
                {
                    var rp = regions[i];
                    if (rp == null || rp.Region == null) continue;
                    loaded.AddRegion(world.AddRegion(rp.Region, rp.Origin));
                }

                // 2. Placements in declaration order (§18.3).
                var placements = composed.Placements;
                for (int i = 0; i < placements.Count; i++)
                {
                    var p = placements[i];
                    if (p == null || !p.Enabled) continue;
                    // §18.2 rule 9: an identity a GC of the world holds stays with it, whoever that GC is: an instance
                    // an unload kept, the instance of a placement of another loaded scene, or a spawned one.
                    if (!string.IsNullOrEmpty(p.InstanceId) && IdentityHeld(world, p.InstanceId))
                    {
                        loaded._notInstantiated.Add(p);
                        continue;
                    }

                    var go = new GameObject(string.IsNullOrEmpty(p.InstanceId) ? p.Controller.name : p.InstanceId);
                    go.transform.SetPositionAndRotation(p.HasPosition ? p.Position : Vector3.zero, Quaternion.Euler(p.EulerRotation));
                    var gc = go.AddComponent<UgasController>();
                    // §18.2 rule 2: only a placement with a Position is a spatial anchor.
                    loaded.AddInstance(p.InstanceId, gc, p, null, p.HasPosition);
                    // §18.3: the host sees the controller before any startup state is applied to it.
                    onCreated?.Invoke(p, gc);
                    // §18.2 rule 2: only a placement with a Position is a spatial anchor. It is one before any of its
                    // startup effects, the configuration's included, so a startup area effect has its origin and
                    // finds it with the instances created before it (§17.3 rule 8).
                    // A grid provider indexes the new anchor as it registers (§17.6). Another provider's index is only
                    // marked dirty and rebuilt once, when a load-time query needs it, so a load never re-indexes the
                    // world per placement. This evaluates no region.
                    if (p.HasPosition) lazy.Register(gc);
                    // A host that binds the world's own provider in onCreated still gets the lazy index during the load.
                    if (gc.SpatialProvider == null || ReferenceEquals(gc.SpatialProvider, world.Provider))
                    { gc.SpatialProvider = lazy; lazyUsers.Add(gc); }
                    // §18.2 Team: the placement's team, when present, in place of the configuration's (§17.2).
                    // Startup state order (§18.2 rule 3): attribute overrides become Base Values inside the §4.3
                    // sequence, before the configuration's OwnedTags and startup effects; tags and effects follow.
                    var overrides = new List<KeyValuePair<string, float>>(p.AttributeOverrides.Count);
                    foreach (var o in p.AttributeOverrides)
                        if (o != null) overrides.Add(new KeyValuePair<string, float>(o.Attribute, o.BaseValue));
                    gc.Bootstrap(p.Controller, string.IsNullOrEmpty(p.Team) ? null : p.Team, overrides);

                    var tags = p.StartupTags;
                    for (int t = 0; t < tags.Count; t++) gc.GrantTag(tags[t]);

                    var effects = p.StartupEffects;
                    for (int e = 0; e < effects.Count; e++) gc.ApplyEffect(effects[e], p.StartupEffectLevel(e));
                    if (p.HasPlayerIndex) loaded.AddPlayer(p.PlayerIndex, gc);
                }

                // 3. Spawn points — registered, they instantiate nothing (§18.4).
                var spawns = composed.SpawnPoints;
                for (int i = 0; i < spawns.Count; i++) loaded.AddSpawnPoint(spawns[i]);

                // 4. First evaluation: region membership once, after the last placement (§17.4, §18.3). Any
                // region in the world counts, so a placement-only scene loaded into a world that already has
                // regions still gets their tags before the world first advances.
                FinishLazyIndex(lazy, lazyUsers, world.Provider);
                if (world.Regions.Count > 0) world.Tick();
            }
            catch
            {
                // An error past validation (a throwing host hook or effect handler): leave nothing of the scene behind.
                try { loaded.Unload(); }
                catch (System.Exception e) { Debug.LogException(e); }
                throw;
            }

            // 5. Only now that every placement bootstrapped do local players take control (§11.9), so a
            // failed load leaves each player's existing mapping untouched.
            loaded.ApplyPlayers();
            return loaded;
        }

        // The scenes loaded into a world and not unloaded or handed over: together they hold every GC of the world.
        private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<UgasSpatialWorld, List<LoadedScene>> s_scenes
            = new System.Runtime.CompilerServices.ConditionalWeakTable<UgasSpatialWorld, List<LoadedScene>>();

        internal static void TrackScene(UgasSpatialWorld world, LoadedScene scene)
        {
            if (world != null) s_scenes.GetOrCreateValue(world).Add(scene);
        }

        internal static void UntrackScene(UgasSpatialWorld world, LoadedScene scene)
        {
            if (world != null && s_scenes.TryGetValue(world, out var list)) list.Remove(scene);
        }

        // Whether a live GC of the world holds instanceId (§18.2 rule 9), in any scene loaded into it.
        private static bool IdentityHeld(UgasSpatialWorld world, string instanceId)
        {
            if (!s_scenes.TryGetValue(world, out var list)) return false;
            foreach (var s in list)
                if (s.Instance(instanceId) != null) return true;
            return false;
        }

        // Hands the load's controllers back the world's provider and leaves its index fresh (one rebuild at most).
        private static void FinishLazyIndex(LoadSpatialProvider lazy, List<UgasController> users, ISpatialQueryProvider provider)
        {
            for (int i = 0; i < users.Count; i++)
                if (users[i] != null && ReferenceEquals(users[i].SpatialProvider, lazy)) users[i].SpatialProvider = provider;
            lazy.EnsureFresh();
        }

        /// <summary>
        /// The world's provider during a load: anchors register as placements spawn, and a provider that does not
        /// index on registration is rebuilt once, lazily, before the next query (§17.3 rule 8, §17.6).
        /// </summary>
        private sealed class LoadSpatialProvider : ISpatialQueryProvider
        {
            private readonly ISpatialQueryProvider _inner;
            private readonly bool _incremental;
            private bool _dirty;

            public LoadSpatialProvider(ISpatialQueryProvider inner)
            {
                _inner = inner;
                _incremental = inner is GridSpatialProvider || inner is SimpleSpatialProvider;
            }

            public void EnsureFresh()
            {
                if (!_dirty) return;
                _dirty = false;
                _inner.Rebuild();
            }

            public void Register(UgasController gc)
            {
                _inner.Register(gc);
                if (!_incremental) _dirty = true;
            }

            public void Unregister(UgasController gc) => _inner.Unregister(gc);
            public void Rebuild() { _dirty = false; _inner.Rebuild(); }
            public float Distance(Vector3 a, Vector3 b) => _inner.Distance(a, b);

            public IReadOnlyList<UgasController> OverlapSphere(Vector3 center, float radius, in SpatialFilter filter)
            { EnsureFresh(); return _inner.OverlapSphere(center, radius, filter); }

            public IReadOnlyList<UgasController> OverlapCone(Vector3 origin, Vector3 direction, float radius, float halfAngleDeg, in SpatialFilter filter)
            { EnsureFresh(); return _inner.OverlapCone(origin, direction, radius, halfAngleDeg, filter); }

            public IReadOnlyList<UgasController> Nearest(Vector3 center, int count, in SpatialFilter filter)
            { EnsureFresh(); return _inner.Nearest(center, count, filter); }
        }

        // §17.4 / §18.2 authoring errors other than PlayerIndex, all found before anything is created.
        /// <summary>The placements, regions and spawn points of one scene load (§18.5): the union of the scene and
        /// the scenes it extends, parents first in listed order, then the scene.</summary>
        internal sealed class ComposedScene
        {
            public readonly List<ScenePlacement> Placements = new List<ScenePlacement>();
            public readonly List<SceneRegionPlacement> Regions = new List<SceneRegionPlacement>();
            public readonly List<SceneSpawnPoint> SpawnPoints = new List<SceneSpawnPoint>();
        }

        // §18.5: an unbound parent, a cycle or a scene reached twice is an authoring error; the scene is not loaded.
        internal static ComposedScene Compose(SceneDefinition scene)
        {
            var order = scene.Composition(out var error);
            if (order == null)
            {
                Debug.LogError($"UGAS: scene '{scene.name}' is invalid: {error}");
                throw new UgasException(error);
            }
            var composed = new ComposedScene();
            foreach (var s in order)
            {
                composed.Placements.AddRange(s.Placements);
                composed.Regions.AddRange(s.Regions);
                composed.SpawnPoints.AddRange(s.SpawnPoints);
            }
            return composed;
        }

        // The composition of a scene already loaded, or the scene alone if its parents no longer compose.
        internal static ComposedScene ComposeOrSelf(SceneDefinition scene)
        {
            var order = scene.Composition(out _) ?? new List<SceneDefinition> { scene };
            var composed = new ComposedScene();
            foreach (var s in order)
            {
                composed.Placements.AddRange(s.Placements);
                composed.Regions.AddRange(s.Regions);
                composed.SpawnPoints.AddRange(s.SpawnPoints);
            }
            return composed;
        }

        private static void ValidateScene(SceneDefinition scene, ComposedScene composed)
        {
            string error = null;
            var ids = new Dictionary<string, int>();
            var placements = composed.Placements;
            for (int i = 0; i < placements.Count && error == null; i++)
            {
                var p = placements[i];
                if (p == null) continue;
                // A disabled placement is still authored data: its InstanceId stays reserved (§18.2 rule 10).
                if (p.Controller == null) { error = $"placement {i} names no available controller (§18.2)."; break; }
                if (!string.IsNullOrEmpty(p.InstanceId))
                {
                    if (ids.TryGetValue(p.InstanceId, out var first))
                    { error = $"placements {first} and {i} both use InstanceId '{p.InstanceId}' (§18.2)."; break; }
                    ids.Add(p.InstanceId, i);
                }
                for (int e = 0; e < p.StartupEffects.Count; e++)
                    if (p.StartupEffects[e] == null) { error = $"placement {i} StartupEffects entry {e} names no available effect (§18.2)."; break; }
                if (error != null) break;
                foreach (var o in p.AttributeOverrides)
                {
                    if (o == null || Registers(p.Controller, o.Attribute)) continue;
                    error = $"attribute override '{o.Attribute}' of placement {i} names an Attribute its controller '{p.Controller.name}' does not register (§18.2).";
                    break;
                }
            }
            var regions = composed.Regions;
            for (int i = 0; i < regions.Count && error == null; i++)
            {
                var r = regions[i]?.Region;
                if (r == null) continue;
                if (!r.IsValid) error = $"region {i} declares neither AppliedEffects nor GrantedTags (§17.4).";
                else if (r.Shape == Jbltx.Ugas.Definitions.RegionShape.Box && r.HasZeroOrientation)
                    error = $"region {i} has the zero quaternion as its Orientation (§17.4).";
                else
                    for (int e = 0; e < r.AppliedEffects.Count; e++)
                    {
                        if (r.AppliedEffects[e] == null) { error = $"region {i} AppliedEffects entry {e} names no available effect (§17.4)."; break; }
                        // §17.3 rule 8: a region applies with no instigator, and an area application needs one.
                        if (r.AppliedEffects[e].HasArea) { error = $"region {i} AppliedEffects entry {e} names '{r.AppliedEffects[e].EffectName}', which declares an Area; a region cannot make an area application (§17.3)."; break; }
                    }
            }
            // §18.5: a save names a region by its Name, so the regions of one scene have distinct Names.
            var regionNames = new Dictionary<string, int>();
            for (int i = 0; i < regions.Count && error == null; i++)
            {
                var r = regions[i]?.Region;
                if (r == null) continue;
                string name = string.IsNullOrEmpty(r.RegionName) ? r.name : r.RegionName;
                if (regionNames.TryGetValue(name, out var first))
                    error = $"regions {first} and {i} both use Name '{name}'; the regions of a scene have distinct Names (§17.4, §18.5).";
                else regionNames.Add(name, i);
            }
            // §18.4 names a spawn point for selection; a name two composed spawn points share would silently pick one.
            var spawnNames = new Dictionary<string, int>();
            for (int i = 0; i < composed.SpawnPoints.Count && error == null; i++)
            {
                var sp = composed.SpawnPoints[i];
                if (sp == null || string.IsNullOrEmpty(sp.Name)) continue;
                if (spawnNames.TryGetValue(sp.Name, out var first))
                    error = $"spawn points {first} and {i} both use Name '{sp.Name}' (§18.4, §18.5).";
                else spawnNames.Add(sp.Name, i);
            }
            if (error == null) return;
            Debug.LogError($"UGAS: scene '{scene.name}' is invalid: {error}");
            throw new UgasException(error);
        }

        private static bool Registers(Jbltx.Ugas.Definitions.GameplayControllerConfig config, string attributeName)
        {
            if (string.IsNullOrEmpty(attributeName)) return false;
            foreach (var setDef in config.AttributeSets)
            {
                if (setDef == null) continue;
                foreach (var a in setDef.Attributes)
                    if (a.Name == attributeName) return true;
            }
            return false;
        }

        private static void ValidatePlayerIndices(SceneDefinition scene, ComposedScene composed)
        {
            var seen = new Dictionary<int, int>();
            var placements = composed.Placements;
            for (int i = 0; i < placements.Count; i++)
            {
                var p = placements[i];
                // Disabled placements are not loaded, so they may share an index with an enabled one.
                if (p == null || !p.Enabled || !p.HasPlayerIndex) continue;
                if (seen.TryGetValue(p.PlayerIndex, out var first))
                {
                    var message = $"placements {first} and {i} both name PlayerIndex {p.PlayerIndex}; a local player controls at most one GC (§11.9, §18.2).";
                    Debug.LogError($"UGAS: scene '{scene.name}' is invalid: {message}");
                    throw new UgasException(message);
                }
                seen.Add(p.PlayerIndex, i);
            }
        }

        // PlayerIndex reservations per world (§18.2: unique within one loaded world), across loaded scenes.
        // Weakly keyed so a dropped world is not kept alive.
        private static readonly ConditionalWeakTable<UgasSpatialWorld, Dictionary<int, LoadedScene>> s_reservations
            = new ConditionalWeakTable<UgasSpatialWorld, Dictionary<int, LoadedScene>>();

        private static void ReservePlayerIndices(SceneDefinition scene, ComposedScene composed, UgasSpatialWorld world, LoadedScene loaded)
        {
            var held = s_reservations.GetOrCreateValue(world);
            var placements = composed.Placements;
            var claimed = new List<int>();
            for (int i = 0; i < placements.Count; i++)
            {
                var p = placements[i];
                if (p == null || !p.Enabled || !p.HasPlayerIndex) continue;
                if (held.ContainsKey(p.PlayerIndex))
                {
                    var message = $"placement {i} names PlayerIndex {p.PlayerIndex}, already held by another scene loaded into this world; PlayerIndex is unique within one loaded world (§11.9, §18.2).";
                    Debug.LogError($"UGAS: scene '{scene.name}' is invalid: {message}");
                    throw new UgasException(message);
                }
                claimed.Add(p.PlayerIndex);
            }
            for (int i = 0; i < claimed.Count; i++) held[claimed[i]] = loaded;
        }

        internal static void ReleasePlayerIndices(UgasSpatialWorld world, LoadedScene loaded)
        {
            if (world == null || !s_reservations.TryGetValue(world, out var held)) return;
            var mine = new List<int>();
            foreach (var kv in held) if (ReferenceEquals(kv.Value, loaded)) mine.Add(kv.Key);
            for (int i = 0; i < mine.Count; i++) held.Remove(mine[i]);
        }
    }
}
