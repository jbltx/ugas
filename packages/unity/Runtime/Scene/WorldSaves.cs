using System;
using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Spatial;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Scene
{
    public sealed partial class LoadedScene
    {
        // One GC of the world, in creation order (§17.2): a placement's instance, or one the title spawned.
        private struct Entry
        {
            public string Id;
            public UgasController Gc;
            // The placement of this scene it is the instance of, or null for an instance the title spawned.
            public ScenePlacement Placement;
            // The configuration name of an instance that is no placement (§14.6 SavedInstance.Controller).
            public string Controller;
            // Whether it is a spatial anchor (§17.1): a placement with a Position, or as the title said.
            public bool Anchored;
        }

        private readonly List<Entry> _entries = new List<Entry>();

        // The world's clock as last seen, so a capture of a world with no instance left still writes its time.
        internal UgasWorld _clock;

        /// <summary>The scene definition this world was loaded from (§18.3), or null.</summary>
        public SceneDefinition Definition { get; internal set; }

        internal Jbltx.Ugas.Input.UgasLocalPlayers LocalPlayers => _localPlayers;

        /// <summary>The spatial world this scene's instances and regions are in.</summary>
        public UgasSpatialWorld World => _world;

        internal static string SceneNameOfDefinition(SceneDefinition scene)
            => scene == null ? null : !string.IsNullOrEmpty(scene.SceneName) ? scene.SceneName : scene.name;

        /// <summary>The identity of <paramref name="gc"/> in this world (§14.6 <c>InstanceId</c>), or null.</summary>
        public string InstanceIdOf(UgasController gc)
        {
            foreach (var e in _entries) if (ReferenceEquals(e.Gc, gc)) return e.Id;
            return null;
        }

        /// <summary>
        /// The host reports the anchor of an instance of this world (§17.1): its transform takes
        /// <paramref name="position"/>, and an instance that had no anchor becomes a spatial anchor. The next region
        /// evaluation reads it, and a world capture writes it.
        /// </summary>
        public void SetAnchor(UgasController gc, Vector3 position)
        {
            if (gc == null) throw new ArgumentNullException(nameof(gc));
            gc.transform.position = position;
            gc.HasAnchor = true;
            for (int i = 0; i < _entries.Count; i++)
            {
                if (!ReferenceEquals(_entries[i].Gc, gc) || _entries[i].Anchored) continue;
                var e = _entries[i];
                e.Anchored = true;
                _entries[i] = e;
                _world?.Register(gc);
            }
        }

        /// <summary>
        /// Adds an instance the title spawned to this world (§14.6), after every instance already in it, so a world
        /// capture writes it with <paramref name="controller"/> (its configuration's <c>Name</c>) and its team, and a
        /// world load creates it again from them. <paramref name="anchored"/> says whether it is a spatial anchor
        /// (§17.1): its anchor is then its transform. Unloading the scene does not destroy it (§18.3).
        /// </summary>
        public void AddSpawned(string instanceId, UgasController gc, string controller, bool anchored)
        {
            ThrowIfWorldLoadCommitting(nameof(AddSpawned));
            if (string.IsNullOrEmpty(instanceId)) throw new ArgumentException("A spawned instance needs an identity (§14.6).", nameof(instanceId));
            if (gc == null) throw new ArgumentNullException(nameof(gc));
            if (string.IsNullOrEmpty(controller)) throw new ArgumentException("A spawned instance needs its configuration name (§14.6).", nameof(controller));
            foreach (var e in _entries)
                if (e.Id == instanceId && e.Gc != null)
                    throw new ArgumentException($"Instance '{instanceId}' is already in this world (§14.6).", nameof(instanceId));
            foreach (var e in _entries)
                if (ReferenceEquals(e.Gc, gc))
                    throw new ArgumentException($"This controller is already in this world as instance '{e.Id}' (§14.6).", nameof(gc));
            AddInstance(instanceId, gc, null, controller, anchored);
            if (anchored) _world?.Register(gc);
        }

        /// <summary>
        /// Captures the world as a world save (SPEC §14.6): closes the instant once, for the whole world, then captures
        /// every GC of this scene, in creation order, with the anchor it has. The save's <c>Time</c> is the world's
        /// clock. Every running record carries its <c>ActivationOrder</c>, one order across every controller.
        /// </summary>
        /// <param name="captureTimestamp">A title-defined clock reading (§14.5), written on the save and every snapshot; null for none.</param>
        /// <exception cref="InvalidOperationException">The instances are not on one clock, or an effects operation is in progress.</exception>
        /// <remarks>The save holds the state as if every active attempt of the world had been cancelled at once (§14.2,
        /// §14.6 rule 1), and every <c>CurrentValue</c> and <c>SourceLastValues</c> is of that state. Nothing is
        /// cancelled: the captured world goes on with its abilities active.</remarks>
        public WorldSave CaptureWorld(double? captureTimestamp = null)
        {
            // A capture of a scene a world load is replacing would read its handed-over, empty world.
            ThrowIfWorldLoadCommitting("A world capture");
            // §14.2: a capture with no loaded scene is refused and leaves the clock untouched.
            if (Definition == null)
                throw new InvalidOperationException("A world capture needs a loaded scene (§14.2, §14.6).");
            var clock = SharedClock(out var before);
            ThrowIfUnidentified(before);
            // A region entry or exit in progress is checked before the instant closes: a refused capture changes nothing.
            foreach (var e in before) e.Gc.ThrowIfRegionTransition();
            foreach (var e in before) e.Gc.ThrowIfOutsideClockWindow();
            if (clock != null)
            {
                if (!clock.CanReplaceMembers)
                    throw new InvalidOperationException("A world capture cannot run while an effects operation is in progress (§14.2).");
                clock.CloseInstant();
            }
            // Collected once the instant is closed: a callback it ran may have spawned an instance, set an anchor or
            // destroyed one, and the entries describe the same settled state as the snapshots.
            var settled = SharedClock(out var alive);
            if (settled != null && clock != null && settled != clock)
                throw new InvalidOperationException("A world capture needs every instance on one clock (§9.3 rule 4): add them to one UgasWorld.");
            clock ??= settled;
            ThrowIfUnidentified(alive);

            var idOf = new Dictionary<UgasController, string>();
            foreach (var e in alive) idOf[e.Gc] = e.Id;
            // Every Current Value a direct Base Value write left for later is brought up to date before any controller
            // is read, so a live reader of another controller sees the same values (#385).
            foreach (var e in alive) e.Gc.RecalculateIfBaseChanged();
            var save = new WorldSave
            {
                Scene = SceneNameOfDefinition(Definition),
                Time = clock != null ? clock.Now : 0.0,
                CaptureTimestamp = captureTimestamp,
            };
            var gcs = new List<UgasController>(alive.Count);
            var snapshots = new List<GCSnapshot>(alive.Count);
            bool anyLeftOut = false;
            foreach (var e in alive)
            {
                // The instant is closed for the whole world above: each controller is read as it stands, with what
                // its active attempts' cancel would remove left out (§14.2).
                var snapshot = e.Gc.CaptureSnapshot(closeInstant: false, asIfValues: false, out bool leftOut);
                anyLeftOut |= leftOut;
                gcs.Add(e.Gc);
                snapshots.Add(snapshot);
                snapshot.OwnerActorId = e.Id;
                snapshot.CaptureTimestamp = captureTimestamp;
                for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
                {
                    var r = snapshot.ActiveEffects[i];
                    if (r.NoInstigator) r.InstigatorInstanceId = null;
                    else if (!r.InstigatorIsOther) r.InstigatorInstanceId = e.Id;
                    else r.InstigatorInstanceId = r.Source is UgasController other && other != null && idOf.TryGetValue(other, out var id) ? id : null;
                    snapshot.ActiveEffects[i] = r;
                }
                var saved = new SavedInstance { InstanceId = e.Id, Snapshot = snapshot };
                if (e.Placement == null)
                {
                    saved.Controller = e.Controller;
                    saved.Team = e.Gc.Team;
                }
                if (e.Anchored)
                {
                    saved.Position = e.Gc.transform.position;
                    var rotation = e.Gc.transform.rotation;
                    if (rotation != Quaternion.identity) saved.Rotation = rotation;
                }
                save.Instances.Add(saved);
            }
            // §14.6: the derived copies are of the state as if every attempt of the world had been cancelled at once.
            if (anyLeftOut) UgasController.ComputeAsIfCancelled(gcs, snapshots);
            return save;
        }

        // A save names each instance by its InstanceId (§14.6): one without an identity could not be loaded again.
        private static void ThrowIfUnidentified(List<Entry> alive)
        {
            foreach (var e in alive)
                if (string.IsNullOrEmpty(e.Id))
                    throw new InvalidOperationException($"A world capture needs every instance to have an InstanceId (§14.6): '{e.Gc.name}' has none.");
        }

        // The one clock every live instance is on (§9.3 rule 4), and those instances in creation order. A world with no
        // instance left reads the clock it was last seen on: the one its instances shared, kept by each as it departed.
        private UgasWorld SharedClock(out List<Entry> alive)
        {
            UgasWorld clock = null, departed = null;
            long lastDeparture = long.MinValue;
            alive = new List<Entry>();
            foreach (var e in _entries)
            {
                // A GC a destruction request ended (§4.3) is gone from the world even while its GameObject stays.
                if (e.Gc == null || e.Gc.IsDestroyed)
                {
                    // Destroyed: no longer in the world, but the last one to go tells which clock the world was on
                    // then, wherever UgasWorld.Add had moved the instances since the last capture.
                    if (!ReferenceEquals(e.Gc, null) && e.Gc.DepartedWorld != null && e.Gc.DepartureOrder > lastDeparture)
                    {
                        lastDeparture = e.Gc.DepartureOrder;
                        departed = e.Gc.DepartedWorld;
                    }
                    continue;
                }
                alive.Add(e);
                var world = e.Gc.Effects.World;
                if (clock == null) clock = world;
                else if (clock != world)
                    throw new InvalidOperationException("A world capture needs every instance on one clock (§9.3 rule 4): add them to one UgasWorld.");
            }
            if (clock != null) _clock = clock;
            else if (departed != null) _clock = departed;
            return _clock;
        }

        // The instances of no placement an unload keeps (§18.3), in creation order.
        internal void TakeSurvivors(List<(string id, UgasController gc, string controller, bool anchored)> into)
        {
            foreach (var e in _entries)
                if (e.Placement == null && e.Gc != null && !e.Gc.IsDestroyed) into.Add((e.Id, e.Gc, e.Controller, e.Anchored));
        }

        // Set while a world load commits over this scene: its instances are being ended and handed over.
        internal bool _worldLoadCommitting;

        internal void ThrowIfWorldLoadCommitting(string operation)
        {
            if (_worldLoadCommitting)
                throw new InvalidOperationException($"{operation} cannot run on a scene while a world load replaces it: wait for UgasWorld.WorldLoaded and use the scene it returns.");
        }

        // The world this scene held is replaced by a world load: nothing of it is left here, and Unload does nothing.
        internal void HandOver()
        {
            _spawned.Clear();
            _instances.Clear();
            _entries.Clear();
            _regions.Clear();
            _spawnPoints.Clear();
            _players.Clear();
            // No scene is held here any more: a capture through a kept reference is refused, not an empty save.
            Definition = null;
            SceneLoader.UntrackScene(_world, this);
        }
    }

    public static partial class SceneLoader
    {
        // The GCs an unload kept in a world (§18.3), held until the next scene is loaded into it.
        private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<UgasSpatialWorld, List<(string id, UgasController gc, string controller, bool anchored)>> s_survivors
            = new System.Runtime.CompilerServices.ConditionalWeakTable<UgasSpatialWorld, List<(string id, UgasController gc, string controller, bool anchored)>>();

        internal static void KeepSurvivors(UgasSpatialWorld world, LoadedScene unloaded)
        {
            if (world == null) return;
            unloaded.TakeSurvivors(s_survivors.GetOrCreateValue(world));
        }

        internal static void AdoptSurvivors(UgasSpatialWorld world, LoadedScene loaded)
        {
            if (world == null || !s_survivors.TryGetValue(world, out var kept)) return;
            s_survivors.Remove(world);
            // Several unloads append in unload order: the world's order is creation order (§17.2).
            kept.Sort((x, y) => x.gc.CreationOrder.CompareTo(y.gc.CreationOrder));
            foreach (var (id, gc, controller, anchored) in kept)
                if (gc != null && !gc.IsDestroyed) loaded.AddInstance(id, gc, null, controller, anchored);
        }

        /// <summary>
        /// Loads a world save (SPEC §14.6) into the world <paramref name="current"/> holds, and returns the scene that
        /// then holds it. The load is accepted or refused as a whole: every check is made, and every instance created
        /// and restored apart from the world, before anything of the world changes.
        /// </summary>
        /// <remarks>
        /// <para>The scene itself is the host's to load (§14.6 "Load"): <paramref name="current"/> must hold the scene
        /// the save names. A load requested before the host has loaded it is refused with an
        /// <see cref="InvalidOperationException"/>, and changes nothing.</para>
        /// <para>An accepted load ends every GC the world held, with no effect event and no cue notification, sets
        /// the clock to the save's <c>Time</c> (no time passes), creates the instances in the save's order (a placement
        /// from its placement, with its <c>StartupTags</c> and no startup effect; any other entry from its
        /// <c>Controller</c> and <c>Team</c>), gives each the anchor of its entry, restores each from its snapshot
        /// (§14.4), ranks the running instances of every controller by their saved <c>ActivationOrder</c>, and binds
        /// the region memberships. No region is evaluated. Local players then control the placements their
        /// <c>PlayerIndex</c> names (§11.9). Last, <see cref="UgasWorld.WorldLoaded"/> is raised once.</para>
        /// <para>Before anything of the world changes, the <c>CurrentValue</c> copies of the save are compared with
        /// the instances as restored, all of them together (§14.4 step 6): a difference above the value tolerance
        /// refuses the load as <c>value-mismatch</c>. No copy is compared when a record makes a late <c>Source</c>
        /// read of a GC that exists and is not an instance of the save, or lacks a Snapshot capture.</para>
        /// <para>Not supported yet: a GC the host keeps outside the world on the world's clock (rule 10), streams
        /// (rule 8), and a silent end in Play mode: an ended GC is destroyed, so its OnDestroy still retires its pending
        /// attempts and active abilities with their outcomes. Tags granted with <c>GrantTag</c> are not restored by a world
        /// load: an instance's tags come from its configuration, its placement, its effects and its regions.</para>
        /// </remarks>
        /// <param name="save">The world save.</param>
        /// <param name="current">The scene the host loaded, which holds the world's instances and regions.</param>
        /// <param name="clock">The world's clock: the <see cref="UgasWorld"/> every instance of the world is on.</param>
        /// <param name="configurations">The controller configuration of a <c>Name</c>, or null when the data has none.</param>
        /// <param name="scenes">Whether the data has a scene of a <c>Name</c>; null: only the one <paramref name="current"/> holds.</param>
        /// <param name="onCreated">Called for each instance right after its controller is created, before anything is
        /// applied to it or restored, with its <c>InstanceId</c>: the host registers what its effects read (effects,
        /// curves, calculations) and gives it its Seed. It must not move the controller to another world.</param>
        /// <param name="expectedTime">The host's own count of tick time for the save, such as a world tick it keeps
        /// beside it (§14.6 rule 10). A save whose <c>Time</c> is not this time is refused (<c>clock-mismatch</c>):
        /// the next advance would run every execution due in the gap. Null: the load is given none.</param>
        /// <exception cref="SnapshotRefusedException">The save is refused with a §14.4.1 reason; nothing changed.</exception>
        public static LoadedScene LoadWorld(WorldSave save, LoadedScene current, UgasWorld clock,
            Func<string, GameplayControllerConfig> configurations, Func<string, bool> scenes = null,
            Action<string, UgasController> onCreated = null, double? expectedTime = null)
        {
            if (save == null) throw new ArgumentNullException(nameof(save));
            if (current == null) throw new ArgumentNullException(nameof(current));
            if (clock == null) throw new ArgumentNullException(nameof(clock));
            // A callback of this load (an onCreated, a listener it installs, a listener of the commit) cannot load
            // over `current` again: the outer load would replace the nested load's instances without ending them.
            current.ThrowIfWorldLoadCommitting("A world load");
            if (!clock.CanReplaceMembers)
                throw new InvalidOperationException("A world load cannot run while an effects operation is in progress.");

            // The guard covers the whole load, staging and commit: AddSpawned, Unload and another LoadWorld refuse.
            current._worldLoadCommitting = true;
            try { return LoadWorldGuarded(save, current, clock, configurations, scenes, onCreated, expectedTime); }
            finally { current._worldLoadCommitting = false; }
        }

        private static LoadedScene LoadWorldGuarded(WorldSave save, LoadedScene current, UgasWorld clock,
            Func<string, GameplayControllerConfig> configurations, Func<string, bool> scenes,
            Action<string, UgasController> onCreated, double? expectedTime)
        {
            var plan = CheckWorldSave(save, current, clock, configurations, scenes);
            // §14.6 rule 10: the host's own count of time is the clock the save was captured at (clock-mismatch,
            // §14.4.1). Checked before staging: onCreated runs for each staged instance, and a refusal changes nothing.
            if (expectedTime is double expected && !(Math.Abs(expected - save.Time) <= GameplayEffectsSystem.TimeResolution(Math.Max(Math.Abs(expected), Math.Abs(save.Time)))))
                throw new SnapshotRefusedException("clock-mismatch",
                    $"The save's Time is {save.Time} and the host expects {expectedTime}: the next advance would run every execution due between them (§14.6).");

            // Staging: every instance is created and restored on a clock of its own that reads Time, apart from the
            // world, so a refusal from any snapshot (§14.4.1) leaves the world exactly as it was.
            var staged = new UgasWorld();
            staged.SetClock(save.Time);
            var created = new List<UgasController>(plan.Count);
            try
            {
                var byId = new Dictionary<string, UgasController>();
                for (int i = 0; i < plan.Count; i++)
                {
                    var entry = save.Instances[i];
                    var go = new GameObject(entry.InstanceId);
                    if (entry.Position is Vector3 position)
                        go.transform.SetPositionAndRotation(position, entry.Rotation ?? Quaternion.identity);
                    var gc = go.AddComponent<UgasController>();
                    created.Add(gc);
                    staged.Add(gc);
                    onCreated?.Invoke(entry.InstanceId, gc);
                    var placement = plan[i].Placement;
                    if (placement == null)
                    {
                        // No StartupTags and no placement Team: it is the instance of no placement of the scene (rule 2).
                        gc.AssignTeam(entry.Team ?? "");
                        gc.BootstrapForWorldLoad(plan[i].Config, null);
                    }
                    else
                    {
                        gc.BootstrapForWorldLoad(placement.Controller, string.IsNullOrEmpty(placement.Team) ? null : placement.Team);
                        // The placement's StartupTags are generated again (§14.4 step 4, §18.2).
                        foreach (var tag in placement.StartupTags) if (!string.IsNullOrEmpty(tag)) gc.GrantTag(tag);
                    }
                    byId[entry.InstanceId] = gc;
                }

                // Restored once every instance exists, so an InstigatorGC names an instance of the save wherever it
                // stands in Instances (rule 8).
                // The Snapshot captures a record did not carry are taken once every instance is restored: a source
                // listed later is read in its saved state, not its configuration's (§9.4.2, §14.4).
                foreach (var gc in created) gc.DeferRestoreCaptures = true;
                var loaded = new List<GCSnapshot>(plan.Count);
                for (int i = 0; i < plan.Count; i++)
                {
                    // The memberships ForLoad leaves to the commit each regenerate a region effect under a new handle:
                    // the restore counts them, so a sequence with no room for them is refused here, not in the commit.
                    created[i].WorldLoadRegionCount = plan[i].Memberships.Regions.Count;
                    loaded.Add(ForLoad(save.Instances[i].Snapshot, created[i], byId));
                    created[i].RestoreSnapshot(loaded[i]);
                    created[i].WorldLoadRegionCount = 0;
                }
                foreach (var gc in created) gc.RecalculateAttributes();
                // The memberships are bound only in the commit, but the restored world is read with each instance's
                // regions' GrantedTags (§14.4 step 4), by a missing capture and by the value check: they are held on
                // each instance meanwhile, with no tag event, and taken off again before the commit generates them.
                var counts = new List<Dictionary<int, int>>(created.Count);
                try
                {
                    for (int i = 0; i < created.Count; i++)
                    {
                        var tags = created[i].OwnedTags;
                        counts.Add(tags.CaptureCounts());
                        foreach (var m in plan[i].Memberships.Regions)
                            foreach (var tag in m.Region.Definition.GrantedTags)
                                if (!string.IsNullOrEmpty(tag)) tags.AddTagSilently(tags.Registry.Resolve(tag));
                    }
                    // The Current Values with the region tags in place give the values the captures read.
                    foreach (var gc in created) gc.RecalculateAttributes();
                    // Every missing capture is taken before any is applied, so the order of Instances changes nothing.
                    var captures = new List<List<ActiveGameplayEffect>>(created.Count);
                    foreach (var gc in created) captures.Add(gc.Effects.TakeRestoreCaptures());
                    for (int i = 0; i < created.Count; i++) created[i].Effects.CommitRestoreCaptures(captures[i]);
                    foreach (var gc in created)
                    {
                        gc.DeferRestoreCaptures = false;
                        gc.Effects.StartRestoredCues();
                    }

                    // §14.3.5: the restored running instances of every controller rank by their saved ActivationOrder.
                    var ranked = new List<KeyValuePair<long, ActiveGameplayEffect>>();
                    for (int i = 0; i < plan.Count; i++)
                        foreach (var r in save.Instances[i].Snapshot.ActiveEffects)
                        {
                            if (!IsRunning(r) || r.ActivationOrder == null || r.Handle <= 0) continue;
                            foreach (var a in created[i].Effects.ActiveEffects)
                                if (a.Handle == r.Handle) { ranked.Add(new KeyValuePair<long, ActiveGameplayEffect>(r.ActivationOrder.Value, a)); break; }
                        }
                    ranked.Sort((x, y) => x.Key.CompareTo(y.Key));
                    foreach (var kv in ranked) kv.Value.ActivationOrder = staged.NextActivationOrder();

                    // A live magnitude may read an instance listed later: every value is derived from the whole world.
                    foreach (var gc in created) gc.RecalculateAttributes();

                    // §14.4 step 6, §14.6: the staged instances are the whole save, restored apart from the world, so
                    // the CurrentValue copies of every snapshot are compared with them here, once, before anything of
                    // the world changes. A difference refuses the load (value-mismatch) like any other staged refusal.
                    var documents = new List<GCSnapshot>(plan.Count);
                    for (int i = 0; i < plan.Count; i++) documents.Add(save.Instances[i].Snapshot);
                    UgasController.ValidateWorldCurrentValues(created, documents, loaded);
                }
                finally { for (int i = 0; i < counts.Count; i++) created[i].OwnedTags.RestoreCounts(counts[i]); }
            }
            catch
            {
                // A refused load leaves nothing behind and raises nothing (§14.4.1): each staged instance is ended
                // silently before it is destroyed, so its teardown runs no cleanup and emits no event.
                foreach (var gc in created)
                {
                    try { gc.EndForWorldLoad(); }
                    catch (Exception e) { Debug.LogException(e); }
                    DestroyController(gc);
                }
                throw;
            }

            // Commit. From here the load cannot be refused: every step runs to the end, and a listener that throws
            // (a tag, control, region or WorldLoaded handler, a destroy callback) is logged, never a load failure, so
            // the world is never left between the old instances and the new ones and the scene is always returned.
            // Every GC the world held ends (§4.3): no effect event and no cue notification; its region memberships go
            // with no exit, and no player controls it.
            // A listener cannot add to or unload `current` while the load replaces it: AddSpawned and Unload refuse.
            return CommitWorldLoad(save, current, clock, plan, staged, created);
        }

        private static LoadedScene CommitWorldLoad(WorldSave save, LoadedScene current, UgasWorld clock,
            List<PlannedInstance> plan, UgasWorld staged, List<UgasController> created)
        {
            var world = current.World;
            var players = current.LocalPlayers;
            // Copies, taken before any listener runs: a listener may add to or unload `current` while the load commits.
            var instances = new List<UgasController>(current.Instances);
            var regions = new List<SpatialRegion>(current.Regions);
            var ending = new List<UgasController>();
            foreach (var gc in instances) if (gc != null) ending.Add(gc);
            // §14.6: every old GC ends at the load call, silently, before any listener runs; a destruction request a
            // release listener makes then does nothing, and Unity's later teardown of it does nothing either (§4.3).
            foreach (var gc in ending) Committed(gc.EndForWorldLoad);
            foreach (var gc in instances) Committed(() => players?.Release(gc));
            // Every reference the world held goes, a controller already destroyed included: its anchor and its
            // memberships would otherwise stay in the provider and the regions across loads.
            foreach (var gc in instances)
            {
                if (ReferenceEquals(gc, null)) continue;
                Committed(() => world?.Unregister(gc));
                foreach (var region in regions) Committed(() => region.DetachEndingMember(gc));
            }
            clock.ReplaceMembersForWorldLoad(staged, save.Time);
            foreach (var gc in ending) Committed(() => DestroyController(gc));
            Committed(() => ReleasePlayerIndices(world, current));

            var next = new LoadedScene(world, players) { Definition = current.Definition, _clock = clock };
            foreach (var region in regions) next.AddRegion(region);
            if (current.Definition != null) foreach (var sp in ComposeOrSelf(current.Definition).SpawnPoints) next.AddSpawnPoint(sp);
            current.HandOver();

            Dictionary<int, LoadedScene> held = world != null ? s_reservations.GetOrCreateValue(world) : null;
            for (int i = 0; i < plan.Count; i++)
            {
                var entry = save.Instances[i];
                var gc = created[i];
                var placement = plan[i].Placement;
                next.AddInstance(entry.InstanceId, gc, placement, placement == null ? entry.Controller : null, entry.Position.HasValue);
                // As Load does: a restored controller queries the world's provider unless the host bound another.
                if (world != null && gc.SpatialProvider == null) gc.SpatialProvider = world.Provider;
                // Rule 9: the anchor of the entry, and none without a Position, placement or not.
                if (entry.Position.HasValue) Committed(() => world?.Register(gc));
                if (placement != null && placement.HasPlayerIndex)
                {
                    next.AddPlayer(placement.PlayerIndex, gc);
                    if (held != null) held[placement.PlayerIndex] = next;
                }
            }
            // The memberships come from the snapshots, bound to the regions of the scene; nothing is evaluated (§18.3).
            for (int i = 0; i < plan.Count; i++)
            {
                var gc = created[i];
                var memberships = plan[i].Memberships;
                if (memberships.Regions.Count > 0) Committed(() => gc.RestoreRegionMembershipsForWorldLoad(memberships));
            }

            // Rule 7: each local player controls the placement its PlayerIndex names, a change of GC for every player.
            Committed(next.ApplyPlayers);
            // §17.6: refresh the index once every restored anchor is registered, so a grid provider's queries (a
            // WorldLoaded handler's area application) see them and not the destroyed ones. This evaluates no region.
            Committed(() => world?.Provider.Rebuild());
            Committed(() => clock.RaiseWorldLoaded(next));
            return next;
        }

        // A step of a committed world load: what it throws is a listener's error, logged, and the load goes on.
        private static void Committed(Action step)
        {
            try { step(); }
            catch (Exception e) { Debug.LogException(e); }
        }

        private struct PlannedInstance
        {
            public ScenePlacement Placement;
            public GameplayControllerConfig Config;
            // The snapshot's memberships, bound to the regions of the scene the world holds.
            public GCSnapshot Memberships;
        }

        // The region of the held scene of the Name of `region` (§14.2: RegionMembership.Region is the region's Name).
        // Two regions of one Name in a scene are an authoring error: a load cannot tell which one a membership names.
        private static SpatialRegion SameRegion(LoadedScene current, SpatialRegion region)
        {
            if (region == null || region.Definition == null) return null;
            string name = region.Name;
            SpatialRegion found = null;
            foreach (var r in current.Regions)
            {
                if (r.IsReleased || r.Definition == null || r.Name != name) continue;
                if (found != null)
                    throw new InvalidOperationException($"Scene '{LoadedScene.SceneNameOfDefinition(current.Definition)}' places two regions named '{name}' (an authoring error): a world load cannot bind a membership to one of them (§14.2).");
                found = r;
            }
            return found;
        }

        private static bool IsRunning(in ActiveEffectRecord r)
            => !r.ExecutionPolicyState.HasValue || r.ExecutionPolicyState.Value.QueueIndex == 0;

        // §14.4.1 and §14.6: the rules of a world save's form that need no game data (malformed). A world load and an
        // offline advance (§14.5) both make them.
        internal static void CheckWorldSaveForm(WorldSave save)
        {
            if (double.IsNaN(save.Time) || double.IsInfinity(save.Time) || save.Time < 0)
                throw new SnapshotRefusedException("malformed", $"World save Time {save.Time} is not a time (§14.6: never negative).");
            var ids = new HashSet<string>();
            var orders = new HashSet<long>();
            foreach (var entry in save.Instances)
            {
                if (entry == null || string.IsNullOrEmpty(entry.InstanceId))
                    throw new SnapshotRefusedException("malformed", "World save lists an instance with no InstanceId (§14.6).");
                if (!ids.Add(entry.InstanceId))
                    throw new SnapshotRefusedException("malformed", $"World save lists InstanceId '{entry.InstanceId}' twice (§14.4.1).");
                if (entry.Snapshot == null)
                    throw new SnapshotRefusedException("malformed", $"World save entry '{entry.InstanceId}' has no Snapshot (§14.6).");
                if (entry.Snapshot.OwnerActorId != entry.InstanceId)
                    throw new SnapshotRefusedException("malformed", $"World save entry '{entry.InstanceId}' holds a snapshot of '{entry.Snapshot.OwnerActorId}' (§14.6).");
                if (entry.Rotation.HasValue && !entry.Position.HasValue)
                    throw new SnapshotRefusedException("malformed", $"World save entry '{entry.InstanceId}' has a Rotation and no Position (§14.4.1).");
                long? lastOrder = null;
                bool sawWaiting = false;
                foreach (var r in entry.Snapshot.ActiveEffects)
                {
                    // gc_snapshot.json: every record has its Handle; a load ranks and binds records by it.
                    if (r.Handle <= 0)
                        throw new SnapshotRefusedException("malformed", $"World save entry '{entry.InstanceId}' has an effect record with no Handle (§14.3).");
                    if (!IsRunning(r))
                    {
                        sawWaiting = true;
                        if (r.ActivationOrder != null)
                            throw new SnapshotRefusedException("malformed", $"World save entry '{entry.InstanceId}' has a waiting record with an ActivationOrder (§14.3.5).");
                        continue;
                    }
                    if (sawWaiting)
                        throw new SnapshotRefusedException("malformed", $"World save entry '{entry.InstanceId}' has a running record after a waiting one (§14.3.5).");
                    if (r.ActivationOrder == null)
                        throw new SnapshotRefusedException("malformed", $"World save entry '{entry.InstanceId}' has a running record with no ActivationOrder (§14.3.5).");
                    if (!orders.Add(r.ActivationOrder.Value))
                        throw new SnapshotRefusedException("malformed", $"World save uses ActivationOrder {r.ActivationOrder.Value} twice (§14.3.5).");
                    if (lastOrder.HasValue && r.ActivationOrder.Value < lastOrder.Value)
                        throw new SnapshotRefusedException("malformed", $"World save entry '{entry.InstanceId}' has running records out of ActivationOrder (§14.3.5).");
                    lastOrder = r.ActivationOrder.Value;
                }
            }
        }

        // The configuration of a world save entry, and the placement it is created from (null when it names a Controller).
        internal struct ResolvedEntry
        {
            public GameplayControllerConfig Config;
            public ScenePlacement Placement;
        }

        // §14.6 rule 2 and §18.2: each entry's configuration and placement in the scene, and no two entries placements of
        // one PlayerIndex. A world load and an offline advance (§14.5) both make this check.
        internal static List<ResolvedEntry> ResolveWorldSaveEntries(WorldSave save, SceneDefinition scene, Func<string, GameplayControllerConfig> configurations)
        {
            var placements = new Dictionary<string, ScenePlacement>();
            if (scene != null)
                foreach (var p in ComposeOrSelf(scene).Placements) // §18.5: the placements of the composed load
                    if (p != null && !string.IsNullOrEmpty(p.InstanceId)) placements[p.InstanceId] = p;
            var playerIndices = new Dictionary<int, string>();
            var resolved = new List<ResolvedEntry>(save.Instances.Count);
            foreach (var entry in save.Instances)
            {
                var r = new ResolvedEntry();
                if (!string.IsNullOrEmpty(entry.Controller))
                {
                    r.Config = configurations?.Invoke(entry.Controller);
                    if (r.Config == null)
                        throw new SnapshotRefusedException("unknown-reference", $"World save entry '{entry.InstanceId}' names controller '{entry.Controller}', which the data does not have (§14.4.1).");
                }
                else if (placements.TryGetValue(entry.InstanceId, out var placement) && placement.Controller != null)
                {
                    r.Placement = placement;
                    r.Config = placement.Controller;
                }
                else
                    throw new SnapshotRefusedException("unknown-reference", $"World save entry '{entry.InstanceId}' has no Controller and the scene has no placement of it (§14.6 rule 2).");
                // §18.2: two placements of the save may name one PlayerIndex when only one is enabled in the scene;
                // both cannot be restored, as a local player controls at most one GC (§11.9).
                if (r.Placement != null && r.Placement.HasPlayerIndex)
                {
                    if (playerIndices.TryGetValue(r.Placement.PlayerIndex, out var other))
                        throw new SnapshotRefusedException("malformed", $"World save entries '{other}' and '{entry.InstanceId}' are placements of PlayerIndex {r.Placement.PlayerIndex} (§11.9, §18.2).");
                    playerIndices.Add(r.Placement.PlayerIndex, entry.InstanceId);
                }
                resolved.Add(r);
            }
            return resolved;
        }

        // §14.4.1 and §14.6: every check a world save needs, before anything is created. Throws on the first fault.
        private static List<PlannedInstance> CheckWorldSave(WorldSave save, LoadedScene current, UgasWorld clock,
            Func<string, GameplayControllerConfig> configurations, Func<string, bool> scenes)
        {
            if (save.Version != WorldSave.CurrentVersion)
                throw new SnapshotRefusedException("unsupported-version", $"World save version {save.Version} is not supported (this runtime reads {WorldSave.CurrentVersion}).");
            CheckWorldSaveForm(save);

            string held = LoadedScene.SceneNameOfDefinition(current.Definition);
            if (string.IsNullOrEmpty(save.Scene) || save.Scene != held)
            {
                bool known = !string.IsNullOrEmpty(save.Scene) && scenes != null && scenes(save.Scene);
                if (!known)
                    throw new SnapshotRefusedException("unknown-reference", $"World save names scene '{save.Scene}', which the data does not have (§14.4.1).");
                throw new InvalidOperationException($"World save names scene '{save.Scene}', which the host has not loaded (it holds '{held}'): load the scene first, then the world save (§14.6 \"Load\").");
            }

            // Rule 10 asks a GC kept outside the world on the world's clock to keep every deadline's time left across
            // the load; this runtime does not re-time one yet, so such a world is not loaded.
            var inWorld = new HashSet<GameplayEffectsSystem>();
            foreach (var gc in current.Instances) if (gc != null) inWorld.Add(gc.Effects);
            foreach (var member in clock.Members)
                // A destroyed controller is no GC (Unity may not have called its OnDestroy, e.g. in Edit Mode).
                if (!member.Departed && !inWorld.Contains(member) && !(member.Gate is UgasController owner && owner == null))
                    throw new InvalidOperationException("The world's clock has a GC outside the world (§14.6 rule 11); a world load does not support one yet.");

            var resolved = ResolveWorldSaveEntries(save, current.Definition, configurations);
            var plan = new List<PlannedInstance>(save.Instances.Count);
            for (int i = 0; i < save.Instances.Count; i++)
            {
                var entry = save.Instances[i];
                var planned = new PlannedInstance { Config = resolved[i].Config, Placement = resolved[i].Placement };
                plan.Add(planned);
                // §18.2: PlayerIndex is unique within one loaded world. An index another scene holds is not taken over.
                if (planned.Placement != null && planned.Placement.HasPlayerIndex
                    && current.World != null && s_reservations.TryGetValue(current.World, out var reserved)
                    && reserved.TryGetValue(planned.Placement.PlayerIndex, out var holder) && !ReferenceEquals(holder, current))
                    throw new InvalidOperationException($"World save entry '{entry.InstanceId}' is the placement of PlayerIndex {planned.Placement.PlayerIndex}, which another scene loaded into this world holds (§11.9, §18.2): unload it first.");

                // The memberships, bound by Name to the regions of the scene the world holds (§14.2, §14.4 step 4).
                var memberships = new GCSnapshot();
                memberships.ActiveEffects.AddRange(entry.Snapshot.ActiveEffects);
                memberships.LastEffectHandle = entry.Snapshot.LastEffectHandle;
                foreach (var m in entry.Snapshot.Regions)
                {
                    var region = SameRegion(current, m.Region);
                    if (region == null)
                        throw new SnapshotRefusedException("unknown-reference", $"World save entry '{entry.InstanceId}' is a member of a region that is not a region of scene '{save.Scene}' (§14.4.1).");
                    memberships.Regions.Add(new RegionMembership { Region = region, AppliedEffects = m.AppliedEffects });
                }
                UgasController.ValidateRegionsForWorldLoad(memberships);
                planned.Memberships = memberships;
                plan[plan.Count - 1] = planned;
            }
            return plan;
        }

        // The snapshot an instance is restored from: its instigators bound to the instances the load created (rule 8),
        // its memberships left to the commit, and no loose tags (its tags come from its configuration, its placement,
        // its effects and its regions, §14.4 step 4).
        private static GCSnapshot ForLoad(GCSnapshot s, UgasController gc, Dictionary<string, UgasController> byId)
        {
            var copy = new GCSnapshot
            {
                Version = s.Version,
                // The entry is bound to its controller by InstanceId (§14.6), which is checked against the save.
                OwnerActorId = gc.name,
                AttributeSets = s.AttributeSets,
                CaptureTimestamp = s.CaptureTimestamp,
                LastGrantHandle = s.LastGrantHandle,
                LastEffectHandle = s.LastEffectHandle,
                // §14.3.6: the controller stream, when the snapshot has one; without it the instance keeps the stream of
                // its configuration's Seed, with no word drawn (§14.6).
                Stream = s.Stream,
            };
            copy.Attributes.AddRange(s.Attributes);
            copy.GrantedAbilities.AddRange(s.GrantedAbilities);
            foreach (var record in s.ActiveEffects)
            {
                var r = record;
                if (r.NoInstigator) { }
                else if (!r.InstigatorIsOther)
                {
                    // Its own instigator: an explicit Source names the controller that replaces it, so a late Source read
                    // reads it (§14.3.2); none stays none.
                    r.Source = r.Source == null ? null : gc;
                    r.InstigatorId = gc.InstanceNumber;
                }
                else if (r.InstigatorInstanceId != null)
                {
                    if (byId.TryGetValue(r.InstigatorInstanceId, out var other))
                    {
                        r.Source = other;
                        r.InstigatorId = other.InstanceNumber;
                    }
                    else r.Source = null; // an instigator that no longer exists: the kept values, if any (§14.3.2)
                }
                copy.ActiveEffects.Add(r);
            }
            return copy;
        }

        private static void DestroyController(UgasController gc)
        {
            if (gc == null) return;
            if (Application.isPlaying) Object.Destroy(gc.gameObject);
            else Object.DestroyImmediate(gc.gameObject);
        }
    }
}
