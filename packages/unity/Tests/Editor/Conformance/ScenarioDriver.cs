using System;
using System.Collections.Generic;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Scene;
using Jbltx.Ugas.Spatial;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor.Conformance
{
    internal enum StepMode
    {
        /// <summary>One Tick per gap between named instants (every at, remove_at, until, duration).</summary>
        Landing,
        /// <summary>Ticks of 0.1, the last one of each gap shortened to land on the named instant.</summary>
        Fixed,
        /// <summary>Stops only where something happens or is observed; `until` instants are jumped over.</summary>
        Jump,
    }

    /// <summary>
    /// Replays a scenario on a real <see cref="UgasController"/> and records one observation per
    /// <c>expect</c> entry. The driver only stops the clock at instants the scenario names, applies and
    /// removes through the controller, and reads state and the effect event stream. It never computes
    /// a schedule, an ordering or a value itself.
    /// </summary>
    internal static class ScenarioDriver
    {
        private const double TimeEps = 1e-9;

        /// <summary>One live controller of the run and the effect events it raised.</summary>
        private sealed class Live
        {
            public string Id;
            public UgasController Gc;
            public readonly List<EffectEvent> Events = new List<EffectEvent>();
            // Per event, what to add to its DueTime to read it on scenario time: after a world load the world's clock
            // reads the save's Time at the scenario time of the load (core README "World saves").
            public readonly List<double> Offsets = new List<double>();
            // The cue notifications (§12.4) of the controller, in the order sent, each {at, cue, type, effect}.
            public readonly List<Dictionary<string, object>> Cues = new List<Dictionary<string, object>>();
            // The effect an Add named, by handle, for its Remove (the record is gone by then).
            private readonly Dictionary<int, string> _cueEffects = new Dictionary<int, string>();
            private string _lastExecuted;

            // Records the events of `gc` while it is the GC this id names: a world load replaces it (§14.6).
            public void Observe(UgasController gc, Func<double> offset)
            {
                Gc = gc;
                // A load (§14.4, §14.6) sends no Add for the records it brings in: name them now, and drop the
                // names of the GC this one replaces, whose handles may be reused.
                RefreshCueEffects();
                gc.Effects.OnEffectEvent += e =>
                {
                    if (Gc != gc) return;
                    // A Remove names the instance whose end took the count to 0, which may never have sent an Add.
                    if ((e.Kind == EffectEventKind.Applied || e.Kind == EffectEventKind.Queued) && e.EffectName != null) _cueEffects[e.Handle] = e.EffectName;
                    NameQueued(gc);
                    Events.Add(e);
                    Offsets.Add(offset());
                };
                // An Execute notification follows the execution that sent it (handle -1): name it by that execution.
                gc.Effects.OnEffectExecuted += (effect, level) => { if (Gc == gc) _lastExecuted = effect != null ? effect.EffectName : null; };
                gc.Effects.OnCue += (tag, type, handle) =>
                {
                    if (Gc != gc) return;
                    NameQueued(gc);
                    string effect;
                    if (type == Jbltx.Ugas.Cues.CueNotifyType.Execute) effect = _lastExecuted;
                    else if (!_cueEffects.TryGetValue(handle, out effect) || type == Jbltx.Ugas.Cues.CueNotifyType.Add)
                    {
                        effect = null;
                        foreach (var a in gc.Effects.ActiveEffects)
                            if (a.Handle == handle) { effect = a.Definition.EffectName; break; }
                        if (effect != null) _cueEffects[handle] = effect;
                    }
                    Cues.Add(new Dictionary<string, object>
                    {
                        ["at"] = gc.Effects.Now + offset(), ["cue"] = tag, ["type"] = type.ToString(), ["effect"] = effect,
                    });
                };
            }

            // A queued instance may start and end inside one Tick, its Applied still held when its Remove arrives
            // inline: name the waiting instances, by their handle, before they can start.
            private void NameQueued(UgasController gc)
            {
                foreach (var q in gc.Effects.QueuedEffects)
                    if (q.Handle > 0 && q.Definition != null) _cueEffects[q.Handle] = q.Definition.EffectName;
            }

            public double At(int i) => Events[i].DueTime + Offsets[i];

            // A restore sends no Add (§14.4): name the cue effects by the records it left, so their Remove is named too.
            public void RefreshCueEffects()
            {
                _cueEffects.Clear();
                foreach (var a in Gc.Effects.ActiveEffects) _cueEffects[a.Handle] = a.Definition.EffectName;
            }
        }

        public static List<object> Run(Scenario s, World world, StepMode mode)
        {
            var observations = new object[s.Expect.Count];
            var live = new List<Live>();
            var byId = new Dictionary<string, Live>();
            var objects = new List<GameObject>();
            LoadedScene loaded = null;
            try
            {
                // Engine part: the spatial index of the controllers' anchors (§17.1). Teams use the default team
                // model (§17.2), which every controller has unless a title replaces it. With one controller both are inert.
                var spatial = new SimpleSpatialProvider();
                // The controllers of a scenario can affect one another, so they share one clock (§9.3 rule 4).
                var clock = new UgasWorld();
                double clockOffset = 0;
                Func<double> offsetNow = () => clockOffset;

                // Scene part: the placements are the controllers, loaded by the runtime's SceneLoader (§18.3).
                UgasSpatialWorld spatialWorld = null;
                // The hook runs before each placement's startup state is applied (§18.3), so its startup
                // effects' events are observed and the curves and effects they read are registered.
                LoadedScene LoadScene() => SceneLoader.Load(world.Scene, spatialWorld, null, OnCreated);
                void OnCreated(ScenePlacement placement, UgasController gc)
                {
                    // A scene loaded again holds new GCs under the same identities: an id names the GC it holds now.
                    if (!byId.TryGetValue(placement.InstanceId, out var l))
                    {
                        l = new Live { Id = placement.InstanceId };
                        live.Add(l);
                        byId[placement.InstanceId] = l;
                    }
                    clock.Add(gc);
                    l.Observe(gc, offsetNow);
                    foreach (var effect in world.Effects.Values) gc.RegisterEffect(effect);
                    gc.RegisterCurves(world.Curves);
                    world.Prepare(gc);
                    gc.SpatialProvider = spatial;
                }

                if (world.Scene != null)
                {
                    spatialWorld = new UgasSpatialWorld(spatial);
                    bool ignore = UnityEngine.TestTools.LogAssert.ignoreFailingMessages;
                    UnityEngine.TestTools.LogAssert.ignoreFailingMessages = true; // a refused scene logs an error
                    try { loaded = LoadScene(); }
                    catch (UgasException) { loaded = null; }
                    finally { UnityEngine.TestTools.LogAssert.ignoreFailingMessages = ignore; }
                    for (int i = 0; i < s.Expect.Count; i++)
                        if ((string)s.Expect[i]["check"] == "scene")
                            observations[i] = new Dictionary<string, object> { ["loaded"] = loaded != null };
                    if (loaded == null) return new List<object>(observations);
                    // SceneLoader evaluated region membership once at load (§18.3); then only at `evaluate` entries.
                }

                // Controllers are created in declared order, each one completely (§4.3: starting values, owned
                // tags, then its startup effects) before the next, all at t = 0.
                foreach (var spec in world.Controllers)
                {
                    var go = new GameObject("UGAS Conformance " + s.Id + (spec.Id != null ? "/" + spec.Id : ""));
                    objects.Add(go);
                    if (spec.Position is Vector3 position) go.transform.position = position;
                    var gc = go.AddComponent<UgasController>();
                    var l = new Live { Id = spec.Id };
                    clock.Add(gc);
                    l.Observe(gc, offsetNow);
                    foreach (var effect in world.Effects.Values) gc.RegisterEffect(effect);
                    gc.RegisterCurves(world.Curves);
                    world.Prepare(gc);
                    // A pack entry's `team` replaces the configuration's, as a scene placement's does (§17.2, §18.2).
                    gc.Bootstrap(spec.Config, spec.Team);
                    // The configuration's GrantedAbilities are the runtime's to make, at creation (§4.3 step 4).
                    if (spec.Position.HasValue)
                    {
                        spatial.Register(gc);
                        gc.SpatialProvider = spatial;
                    }
                    live.Add(l);
                    if (spec.Id != null) byId[spec.Id] = l;
                }

                Live Of(string id) => id == null ? live[0] : byId.TryGetValue(id, out var x) ? x
                    : throw new InvalidOperationException($"{s.Id}: no controller '{id}'");
                Live Observed(Dictionary<string, object> x) => Of(x.TryGetValue("controller", out var c) ? (string)c : null);

                var handles = new Dictionary<int, int?>();
                // `held_by` names the timeline entry whose application made the instance that holds a grant (§9.8).
                // Effect handles are controller-local: the entry must also have applied to the observed controller.
                var appliedTo = new Dictionary<int, UgasController>();
                HeldBy = (gc, effect) =>
                {
                    foreach (var e in s.Timeline)
                        if (e.Id != null && e.Apply != null && handles.TryGetValue(e.Index, out var h) && h == effect
                            && appliedTo.TryGetValue(e.Index, out var on) && on == gc) return e.Id;
                    return null;
                };
                var saves = new Dictionary<string, GCSnapshot>();
                var saveOwner = new Dictionary<string, UgasController>();
                // The documents whose running records carry an ActivationOrder in a lone snapshot: written in the
                // scenario with them, or advanced from one (§14.3.5, §14.5). A lone capture writes none.
                var ordered = new HashSet<string>();
                // The documents written in the scenario, or advanced from one: no timeline entry applied their records.
                var written = new HashSet<string>();
                // §14.5: the observations of an `advance` entry, the outcome and, when it advanced, its list.
                void ObserveAdvance(TimelineEntry entry, Dictionary<string, object> outcome, MissedEvents missed,
                    Func<string, ActiveEffectRecord, object> apply, bool withOwner)
                {
                    for (int i = 0; i < s.Expect.Count; i++)
                    {
                        var x = s.Expect[i];
                        if (!x.TryGetValue("as", out var name) || (string)name != entry.As) continue;
                        if ((string)x["check"] == "advance") observations[i] = outcome;
                        else if ((string)x["check"] == "missed" && missed != null)
                        {
                            var list = new List<object>();
                            foreach (var m in missed.Executions)
                            {
                                var d = new Dictionary<string, object>
                                {
                                    ["effect"] = m.Record.Effect != null ? m.Record.Effect.EffectName : null,
                                    ["apply"] = apply(m.Owner, m.Record),
                                    ["first_at"] = m.FirstAt,
                                    ["period"] = m.Period,
                                    ["count"] = m.Count,
                                    ["on_application"] = m.OnApplication,
                                };
                                if (withOwner) d["owner"] = m.Owner;
                                list.Add(d);
                            }
                            // §14.5 draft.28: the expirations whose ExpirationEffects the advance listed and did not apply.
                            var expirations = new List<object>();
                            foreach (var m in missed.Expirations)
                            {
                                var d = new Dictionary<string, object>
                                {
                                    ["effect"] = m.Record.Effect != null ? m.Record.Effect.EffectName : null,
                                    ["apply"] = apply(m.Owner, m.Record),
                                    ["at"] = m.At,
                                    ["effects"] = new List<object>(m.Effects),
                                };
                                if (withOwner) d["owner"] = m.Owner;
                                expirations.Add(d);
                            }
                            observations[i] = new Dictionary<string, object> { ["list"] = list, ["expirations"] = expirations };
                        }
                    }
                }
                Dictionary<string, object> Refused(Exception e)
                {
                    // A refusal of the document has its §14.4.1 reason; a refusal of the elapsed time has none.
                    var outcome = new Dictionary<string, object> { ["outcome"] = "refused" };
                    if (e is SnapshotRefusedException r) outcome["reason"] = r.Reason;
                    return outcome;
                }
                void ObserveSaved(string name, Dictionary<string, object> doc)
                {
                    for (int i = 0; i < s.Expect.Count; i++)
                        if ((string)s.Expect[i]["check"] == "saved" && (string)s.Expect[i]["save"] == name)
                            observations[i] = new Dictionary<string, object> { ["document"] = doc };
                }
                var activated = new Dictionary<int, GameplayAbility>();
                // The grant each `grant` entry made, for its `ungrant_at` and for an `activate` whose handle names it.
                var granted = new Dictionary<int, AbilitySpecHandle>();
                // The entry whose attempt each ability is running: `cancel_at` cancels that attempt only, so a cancel
                // for an attempt that ended and was followed by another activation is a no-op.
                var attempt = new Dictionary<GameplayAbility, int>();
                // A scene scenario saves, restores, loads and advances world saves (§14.6, core README "World saves").
                var worldSaves = new Dictionary<string, WorldSave>();
                if (world.Scene != null)
                    clock.WorldLoaded += scene =>
                    {
                        // The runtime says the load has completed: observe the GCs it created, by identity (§14.6).
                        loaded = scene;
                        foreach (var gc in scene.Instances)
                        {
                            string id = scene.InstanceIdOf(gc);
                            if (!byId.TryGetValue(id, out var l)) { l = new Live { Id = id }; live.Add(l); byId[id] = l; }
                            // A restored effect keeps its handle: the entries that applied to the ended GC now
                            // name its replacement, so `held_by` still finds them (§9.8, §14.6).
                            var replaced = l.Gc;
                            if (!ReferenceEquals(replaced, null))
                                foreach (var k in new List<int>(appliedTo.Keys))
                                    if (ReferenceEquals(appliedTo[k], replaced)) appliedTo[k] = gc;
                            l.Observe(gc, offsetNow);
                        }
                    };
                void Created(string id, UgasController gc)
                {
                    foreach (var effect in world.Effects.Values) gc.RegisterEffect(effect);
                    gc.RegisterCurves(world.Curves);
                    world.Prepare(gc);
                    gc.SpatialProvider = spatial;
                }
                Jbltx.Ugas.Spatial.SpatialRegion RegionNamed(string name)
                {
                    foreach (var r in loaded.Regions) if (r.Definition.RegionName == name) return r;
                    return null;
                }
                // decode: the save read again once the scene is loaded, so its memberships name that scene's regions.
                void LoadWorld(WorldSave save, double at, Func<WorldSave> decode = null, double? expectedTime = null)
                {
                    try { SceneLoader.LoadWorld(save, loaded, clock, world.Configuration, name => name == world.Scene.name, Created, expectedTime); }
                    catch (InvalidOperationException) when (save.Scene == world.Scene.name && loaded.Definition == null)
                    {
                        // The world holds no scene: the host loads the one the save names, then makes the call again
                        // (§14.4, §14.6). That preparatory load is not observed: its GCs are replaced at once.
                        loaded = SceneLoader.Load(world.Scene, spatialWorld, null, (p, gc) => { clock.Add(gc); Created(p.InstanceId, gc); });
                        if (decode != null) save = decode();
                        SceneLoader.LoadWorld(save, loaded, clock, world.Configuration, name => name == world.Scene.name, Created, expectedTime);
                    }
                    clockOffset = at - save.Time;
                    // The loaded records send no Add: name their cue effects for their Remove (§14.6).
                    foreach (var l in live) if (l.Gc != null) l.RefreshCueEffects();
                }
                void PersistWorld(TimelineEntry entry, double at)
                {
                    if (entry.Save != null)
                    {
                        var save = loaded.CaptureWorld();
                        worldSaves[entry.Save] = save;
                        var doc = WorldSaveDocument.Write(save);
                        for (int i = 0; i < s.Expect.Count; i++)
                            if ((string)s.Expect[i]["check"] == "saved" && (string)s.Expect[i]["save"] == entry.Save)
                                observations[i] = new Dictionary<string, object> { ["document"] = doc };
                    }
                    else if (entry.Restore != null)
                    {
                        if (!worldSaves.TryGetValue(entry.Restore, out var save))
                            throw new InvalidOperationException($"{s.Id}: restore of '{entry.Restore}', which no earlier save or advance wrote");
                        LoadWorld(save, at);
                    }
                    else if (entry.Advance != null)
                    {
                        // §14.5: the world save is advanced as one document; the world is not touched.
                        try
                        {
                            bool fromWritten = !(entry.Advance is string);
                            WorldSave source;
                            if (entry.Advance is string name)
                            {
                                if (!worldSaves.TryGetValue(name, out source))
                                    throw new InvalidOperationException($"{s.Id}: advance of '{name}', which no earlier save or advance wrote");
                                fromWritten = written.Contains(name);
                            }
                            else source = WorldSaveDocument.Read((Dictionary<string, object>)entry.Advance, world, RegionNamed);
                            var advanced = OfflineAdvance.Advance(source, entry.By ?? 0, entry.Timestamp, (Func<string, SceneDefinition>)(_ => world.Scene), world.Configuration, out var missed, n => world.Effects.ContainsKey(n));
                            worldSaves[entry.As] = advanced;
                            if (fromWritten) written.Add(entry.As);
                            ObserveSaved(entry.As, WorldSaveDocument.Write(advanced));
                            bool issues = false;
                            for (int k = 0; k < advanced.Instances.Count; k++)
                                issues |= LastGrant(advanced.Instances[k].Snapshot) > LastGrant(source.Instances[k].Snapshot);
                            ObserveAdvance(entry, new Dictionary<string, object> { ["outcome"] = "advanced", ["issues_grant_handles"] = issues }, missed,
                                (o, r) => fromWritten || !byId.TryGetValue(o, out var owner) ? null : HeldBy(owner.Gc, r.Handle),
                                withOwner: true);
                        }
                        catch (Exception e) when (e is SnapshotRefusedException || e is ArgumentOutOfRangeException || e is SnapshotDocument.Unmappable)
                        {
                            ObserveAdvance(entry, Refused(e), null, null, true);
                        }
                    }
                    else
                    {
                        var outcome = new Dictionary<string, object> { ["outcome"] = "loaded" };
                        WorldSave Decode() => WorldSaveDocument.Read(entry.Load, world, RegionNamed);
                        try { LoadWorld(Decode(), at, Decode, entry.ExpectedTime); }
                        catch (SnapshotRefusedException e) { outcome["outcome"] = "refused"; outcome["reason"] = e.Reason; }
                        catch (Exception) { outcome["outcome"] = "refused"; }
                        for (int i = 0; i < s.Expect.Count; i++)
                            if ((string)s.Expect[i]["check"] == "load" && (string)s.Expect[i]["id"] == entry.Id)
                                observations[i] = outcome;
                    }
                }

                double now = 0;
                foreach (double t in Stops(s, mode))
                {
                    Advance(clock, ref now, t, mode);

                    // Timeline entries in file order, applications and activations alike; then explicit removals
                    // and cancellations in timeline order (§9.3 rule 6).
                    foreach (var entry in s.Timeline)
                    {
                        if (!Same(entry.At, t) || entry.IsPersistence) continue;
                        Observe(s, observations, x => Is(x, "before", entry.Id), Observed);
                        var actor = Of(entry.Actor);
                        if (entry.Move != null)
                        {
                            var to = entry.To;
                            var position = new Vector3((float)Scenario.Num(to[0]), (float)Scenario.Num(to[1]), (float)Scenario.Num(to[2]));
                            // In a scene the host reports the anchor to the world, which makes one of an instance without (§17.1).
                            if (loaded != null) loaded.SetAnchor(actor.Gc, position);
                            else actor.Gc.transform.position = position;
                        }
                        else if (entry.Evaluate != null)
                        {
                            if (spatialWorld == null) throw new InvalidOperationException($"{s.Id}: `evaluate` needs a scene");
                            spatialWorld.Tick();
                        }
                        else if (entry.Unload != null)
                        {
                            // §18.3: the host unloads the scene; the world then holds no scene.
                            if (loaded == null) throw new InvalidOperationException($"{s.Id}: `unload` needs a scene");
                            // An instance of no placement outlives the unload (§18.3): the driver destroys it at the end.
                            foreach (var gc in loaded.Instances) if (gc != null) objects.Add(gc.gameObject);
                            loaded.Unload();
                        }
                        else if (entry.Destroy != null)
                        {
                            // §4.3: the title's destruction request. The GameObject stays, so the destroyed GC's state
                            // (no effect, grant or tag; its Base Values) stays readable.
                            Of(entry.Destroy).Gc.RequestDestroy();
                        }
                        else if (entry.Grant != null)
                        {
                            // Title code's GrantAbility (§4.5), with the entry's InputID.
                            if (!world.Abilities.TryGetValue(entry.Grant, out var def))
                                throw new InvalidOperationException($"{s.Id}: no ability named '{entry.Grant}'");
                            granted[entry.Index] = actor.Gc.GrantAbility(def, entry.Level, entry.Input);
                        }
                        else if (entry.Trigger != null)
                        {
                            // §11.9 rule 4: every grant bound to the Action is attempted, in grant order.
                            actor.Gc.TryActivateAbilitiesByInputID(entry.Trigger);
                        }
                        else if (entry.Ungrant != null)
                        {
                            // Title code's RemoveAbility (§4.5) on the grant the entry's handle names.
                            var named = GrantOf(s, entry, entry.Ungrant, actor.Gc, granted, handles);
                            bool removed = named.IsValid && actor.Gc.RemoveAbility(named);
                            for (int i = 0; i < s.Expect.Count; i++)
                                if ((string)s.Expect[i]["check"] == "ungrant" && (string)s.Expect[i]["id"] == entry.Id)
                                    observations[i] = new Dictionary<string, object> { ["removed"] = removed };
                        }
                        else if (entry.Activate != null)
                        {
                            // The entry's `target` is the activation's target data (§4.5): §8.3 range, §10.8 rule 1.
                            var target = entry.Target != null ? Of(entry.Target).Gc : null;
                            bool? ok = null;
                            AbilitySpecHandle grant = AbilitySpecHandle.Invalid;
                            HashSet<GameplayAbility> wasActive = null;
                            if (entry.Handle == null)
                            {
                                wasActive = ActiveGrants(actor.Gc, entry.Activate);
                                ok = entry.Seed is ulong bySeed
                                    ? actor.Gc.TryActivateAbilityByName(entry.Activate, target, new ActivationSeed(bySeed))
                                    : actor.Gc.TryActivateAbilityByName(entry.Activate, target);
                            }
                            else if ((grant = GrantOf(s, entry, entry.Activate, actor.Gc, granted, handles)).IsValid)
                                ok = entry.Seed is ulong grantSeed
                                    ? actor.Gc.TryActivateAbility(grant, target, new ActivationSeed(grantSeed))
                                    : actor.Gc.TryActivateAbility(grant, target);
                            else
                                Note(world, $"`activate` {entry.Activate} by handle {MiniJson.Write(entry.Handle)} (no such grant)");
                            if (ok == true)
                            {
                                // An attempt that ended within the call (its grant removed by its own task, §9.8 rule 6)
                                // has no running grant left to cancel.
                                var started = grant.IsValid ? actor.Gc.GetAbility(grant) : NewlyActive(actor.Gc, entry.Activate, wasActive);
                                if (started != null)
                                {
                                    activated[entry.Index] = started;
                                    attempt[started] = entry.Index;
                                }
                            }
                            if (ok.HasValue) RecordActivation(s, observations, entry, ok.Value);
                        }
                        else
                        {
                            int first = actor.Events.Count;
                            var source = entry.Source != null ? Of(entry.Source).Gc : null;
                            var applied = Effect(world, s, entry.Apply);
                            if (applied.HasArea || entry.Origin != null)
                            {
                                // An area application (§17.3): ApplyGameplayEffectInArea (§4.5) gives each target's
                                // handle; each target's outcome is the first apply-class event its application raised.
                                var starts = new Dictionary<Live, int>();
                                foreach (var l in live) starts[l] = l.Events.Count;
                                Vector3? origin = entry.Origin == null ? (Vector3?)null : new Vector3((float)Scenario.Num(entry.Origin[0]),
                                    (float)Scenario.Num(entry.Origin[1]), (float)Scenario.Num(entry.Origin[2]));
                                var result = actor.Gc.ApplyEffectInArea(applied, entry.Level, source, origin);
                                appliedTo[entry.Index] = actor.Gc;
                                // One that is not made raises no event (§17.3 rule 1); a timeline entry records it as
                                // rejected at its time (core README "An area application").
                                if (!result.Made)
                                {
                                    actor.Events.Add(new EffectEvent(EffectEventKind.Rejected, entry.Apply, 0, t));
                                    actor.Offsets.Add(0);
                                }
                                RecordArea(s, observations, entry, result, live, starts);
                                Observe(s, observations, x => Is(x, "after", entry.Id), Observed);
                                continue;
                            }
                            var instance = source != null
                                ? actor.Gc.ApplyEffect(Effect(world, s, entry.Apply), entry.Level, source)
                                : actor.Gc.ApplyEffect(Effect(world, s, entry.Apply), entry.Level);
                            handles[entry.Index] = instance != null ? instance.Handle : (int?)null;
                            appliedTo[entry.Index] = actor.Gc;
                            RecordOutcome(s, observations, entry, actor.Events, first, actor.Gc.IsDestroyed);
                        }
                        Observe(s, observations, x => Is(x, "after", entry.Id), Observed);
                    }
                    foreach (var entry in s.Timeline)
                    {
                        if (entry.RemoveAt is double r && Same(r, t) && handles.TryGetValue(entry.Index, out var h) && h.HasValue)
                            Of(entry.Actor).Gc.RemoveEffect(h.Value);
                        // RemoveAbility on the grant the entry made; nothing happens when it is no longer held.
                        if (entry.UngrantAt is double u && Same(u, t) && granted.TryGetValue(entry.Index, out var g))
                            Of(entry.Actor).Gc.RemoveAbility(g);
                        if (entry.CancelAt is double c && Same(c, t) && activated.TryGetValue(entry.Index, out var a)
                            && a.State == AbilityState.Active && attempt.TryGetValue(a, out var owner) && owner == entry.Index)
                            a.CancelAbility();
                    }

                    // Every application and removal of this instant is made: let the runtime run what is due at it.
                    clock.CloseInstant();

                    // A save, then a restore or a load, end their instant (§14.2; corpus "Order within one instant",
                    // step 5): they run once everything due at it is processed, in timeline order.
                    foreach (var entry in s.Timeline)
                    {
                        if (!Same(entry.At, t) || !entry.IsPersistence) continue;
                        Observe(s, observations, x => Is(x, "before", entry.Id), Observed);
                        if (world.Scene != null)
                        {
                            PersistWorld(entry, t);
                            Observe(s, observations, x => Is(x, "after", entry.Id), Observed);
                            continue;
                        }
                        // A `save` with `controller` captures that controller alone; its `restore` replaces the
                        // state of the controller it was captured from (README "World saves").
                        var gc = entry.Restore != null && saveOwner.TryGetValue(entry.Restore, out var owner) ? owner
                            : Of(entry.Controller).Gc;
                        if (entry.Save != null)
                        {
                            var snap = gc.CaptureSnapshot();
                            saves[entry.Save] = snap;
                            saveOwner[entry.Save] = gc;
                            var doc = SnapshotDocument.Write(gc, snap, live.Count > 1 ? (Func<UgasController, string>)(c => live.Find(l => l.Gc == c)?.Id) : null);
                            for (int i = 0; i < s.Expect.Count; i++)
                                if ((string)s.Expect[i]["check"] == "saved" && (string)s.Expect[i]["save"] == entry.Save)
                                    observations[i] = new Dictionary<string, object> { ["document"] = doc };
                        }
                        else if (entry.Restore != null)
                        {
                            saves.TryGetValue(entry.Restore, out var snap);
                            if (snap == null)
                                throw new InvalidOperationException($"{s.Id}: restore of '{entry.Restore}', which no earlier save wrote");
                            gc.RestoreSnapshot(snap);
                            live.Find(l => l.Gc == gc)?.RefreshCueEffects();
                        }
                        else if (entry.Advance != null)
                        {
                            // §14.5: the document is advanced before a load; the controller is not touched.
                            try
                            {
                                GCSnapshot source;
                                bool fromWritten = !(entry.Advance is string);
                                var holder = gc;
                                if (entry.Advance is string name)
                                {
                                    if (!saves.TryGetValue(name, out source))
                                        throw new InvalidOperationException($"{s.Id}: advance of '{name}', which no earlier save or advance wrote");
                                    if (saveOwner.TryGetValue(name, out var o)) holder = o;
                                    fromWritten = written.Contains(name);
                                }
                                else source = SnapshotDocument.Read((Dictionary<string, object>)entry.Advance, world, gc, id => live.Find(l => l.Id == id)?.Gc);
                                var advanced = OfflineAdvance.Advance(source, entry.By ?? 0, entry.Timestamp, out var missed, n => world.Effects.ContainsKey(n));
                                saves[entry.As] = advanced;
                                saveOwner[entry.As] = holder;
                                bool withOrder = entry.Advance is string n ? ordered.Contains(n) : true;
                                if (withOrder) ordered.Add(entry.As);
                                if (fromWritten) written.Add(entry.As);
                                ObserveSaved(entry.As, SnapshotDocument.Write(holder, advanced,
                                    live.Count > 1 ? (Func<UgasController, string>)(c => live.Find(l => l.Gc == c)?.Id) : null, activationOrder: withOrder));
                                ObserveAdvance(entry, new Dictionary<string, object>
                                    {
                                        ["outcome"] = "advanced",
                                        ["issues_grant_handles"] = LastGrant(advanced) > LastGrant(source),
                                    }, missed, (o, r) => fromWritten ? null : HeldBy(holder, r.Handle), withOwner: false);
                            }
                            catch (Exception e) when (e is SnapshotRefusedException || e is ArgumentOutOfRangeException || e is SnapshotDocument.Unmappable)
                            {
                                ObserveAdvance(entry, Refused(e), null, null, false);
                            }
                        }
                        else
                        {
                            // A refusal is an exception; a SnapshotRefusedException carries its §14.4.1 reason.
                            // Any throw is a refusal here, so one load never aborts the rest of the scenario.
                            var outcome = new Dictionary<string, object> { ["outcome"] = "loaded" };
                            try
                            {
                                gc.RestoreSnapshot(SnapshotDocument.Read(entry.Load, world, gc, id => live.Find(l => l.Id == id)?.Gc));
                                live.Find(l => l.Gc == gc)?.RefreshCueEffects();
                            }
                            catch (SnapshotRefusedException e) { outcome["outcome"] = "refused"; outcome["reason"] = e.Reason; }
                            catch (Exception) { outcome["outcome"] = "refused"; }
                            for (int i = 0; i < s.Expect.Count; i++)
                                if ((string)s.Expect[i]["check"] == "load" && (string)s.Expect[i]["id"] == entry.Id)
                                    observations[i] = outcome;
                        }
                        Observe(s, observations, x => Is(x, "after", entry.Id), Observed);
                    }

                    Observe(s, observations, x => IsMoment(x) && x.TryGetValue("at", out var at) && Same(Scenario.Num(at), t), Observed);
                    for (int i = 0; i < s.Expect.Count; i++)
                    {
                        var x = s.Expect[i];
                        if (!x.TryGetValue("at", out var at) || !Same(Scenario.Num(at), t)) continue;
                        var gc = Observed(x).Gc;
                        switch ((string)x["check"])
                        {
                            case "affordable":
                                int costLevel = x.TryGetValue("level", out var lv) ? (int)Scenario.Num(lv) : 1;
                                observations[i] = new Dictionary<string, object> { ["affordable"] = gc.CanAfford(Effect(world, s, (string)x["cost"]), costLevel) };
                                break;

                            case "active":
                                var ability = gc.GetAbility((string)x["ability"]);
                                observations[i] = new Dictionary<string, object> { ["active"] = ability != null && ability.State == AbilityState.Active };
                                break;
                        }
                    }
                }

                for (int i = 0; i < s.Expect.Count; i++)
                {
                    var x = s.Expect[i];
                    switch ((string)x["check"])
                    {
                        case "executions":
                            observations[i] = ObserveExecutions(x, Observed(x));
                            break;
                        case "events":
                            observations[i] = ObserveEvents(x, Observed(x));
                            break;
                        case "cues":
                            observations[i] = ObserveCues(x, Observed(x));
                            break;
                        // `affordable` and `active` are observed at their instant.
                    }
                }
            }
            finally
            {
                if (loaded != null)
                {
                    foreach (var gc in loaded.Instances) if (gc != null) objects.Add(gc.gameObject);
                    loaded.Unload();
                }
                foreach (var go in objects) if (go != null) Object.DestroyImmediate(go);
            }
            return new List<object>(observations);
        }

        // §14.4: LastGrantHandle, or its default when absent: the greatest grant handle of the document (0 when none).
        private static ulong LastGrant(GCSnapshot s)
        {
            ulong last = s.LastGrantHandle;
            foreach (var g in s.GrantedAbilities) if (g.Handle.Value > last) last = g.Handle.Value;
            foreach (var r in s.ActiveEffects)
                if (r.GrantHandles != null) foreach (var h in r.GrantHandles) if (h.Value > last) last = h.Value;
            return last;
        }

        private static Jbltx.Ugas.Definitions.GameplayEffectDefinition Effect(World world, Scenario s, string name)
        {
            if (!world.Effects.TryGetValue(name, out var def))
                throw new InvalidOperationException($"{s.Id}: no effect named '{name}'");
            return def;
        }

        // Every instant the scenario names, in order. Jump skips instants named only by `until`.
        private static List<double> Stops(Scenario s, StepMode mode)
        {
            var set = new SortedSet<double> { 0, s.Duration };
            foreach (var e in s.Timeline)
            {
                set.Add(e.At);
                if (e.RemoveAt is double r) set.Add(r);
                if (e.CancelAt is double c) set.Add(c);
                if (e.UngrantAt is double u) set.Add(u);
            }
            foreach (var x in s.Expect)
            {
                if (x.TryGetValue("at", out var at)) set.Add(Scenario.Num(at));
                if (mode != StepMode.Jump && x.TryGetValue("until", out var u)) set.Add(Scenario.Num(u));
            }
            var stops = new List<double>();
            foreach (double t in set)
                if (stops.Count == 0 || !Same(stops[stops.Count - 1], t)) stops.Add(t);
            return stops;
        }

        // One update of the shared world advances every controller (§9.3 rule 4).
        private static void Advance(UgasWorld clock, ref double now, double target, StepMode mode)
        {
            while (target - now > TimeEps)
            {
                double dt = target - now;
                if (mode == StepMode.Fixed && dt > 0.1 + TimeEps) dt = 0.1;
                clock.Tick((float)dt);
                now += dt;
            }
            now = target;
        }

        private static void Note(World world, string unsupported)
        {
            if (!world.Unsupported.Contains(unsupported)) world.Unsupported.Add(unsupported);
        }

        private static bool Same(double a, double b) => Math.Abs(a - b) <= TimeEps;

        private static bool Is(Dictionary<string, object> x, string key, string id) =>
            id != null && IsMoment(x) && x.TryGetValue(key, out var v) && (string)v == id;

        // The checks observed at one moment (`at`, `before` or `after` an entry): `state`, `grants` and `active_cues`.
        private static bool IsMoment(Dictionary<string, object> x) =>
            (string)x["check"] == "state" || (string)x["check"] == "grants" || (string)x["check"] == "active_cues";

        // The grant an `activate` or `ungrant` handle names: the one a `grant` entry made, the grant of the ability that
        // the instance an `apply` entry made holds (`held_by`, §9.8), or the n-th grant of the ability in grant order.
        internal static AbilitySpecHandle GrantOf(Scenario s, TimelineEntry entry, string ability, UgasController gc,
            Dictionary<int, AbilitySpecHandle> granted, Dictionary<int, int?> applied)
        {
            if (entry.Handle.TryGetValue("grant", out var id))
                return granted.TryGetValue(s.Entry((string)id).Index, out var g) ? g : AbilitySpecHandle.Invalid;
            if (entry.Handle.TryGetValue("held_by", out var by))
            {
                if (!applied.TryGetValue(s.Entry((string)by).Index, out var effect) || !effect.HasValue) return AbilitySpecHandle.Invalid;
                // `entry` counts the instance's grants of the ability from 0, in declaration order (default 0).
                int skip = entry.Handle.TryGetValue("entry", out var nth) ? (int)Scenario.Num(nth) : 0;
                foreach (var a in gc.GetGrantedAbilities())
                    if (a.HeldByEffect == effect.Value && a.Definition.AbilityName == ability && skip-- == 0) return a.Handle;
                return AbilitySpecHandle.Invalid;
            }
            if (entry.Handle.TryGetValue("position", out var pos))
            {
                var handles = gc.GetAbilityHandles(ability);
                int n = (int)Scenario.Num(pos);
                return n >= 0 && n < handles.Count ? handles[n] : AbilitySpecHandle.Invalid;
            }
            return AbilitySpecHandle.Invalid;
        }

        private static HashSet<GameplayAbility> ActiveGrants(UgasController gc, string ability)
        {
            var set = new HashSet<GameplayAbility>();
            foreach (var h in gc.GetAbilityHandles(ability))
                if (gc.GetAbility(h) is GameplayAbility a && a.State == AbilityState.Active) set.Add(a);
            return set;
        }

        // The grant of the ability an activation by name started: the first, in grant order, that is active now and
        // was not before the call, so a second grant activated while the first runs is told apart from it.
        private static GameplayAbility NewlyActive(UgasController gc, string ability, HashSet<GameplayAbility> wasActive)
        {
            GameplayAbility firstActive = null;
            foreach (var h in gc.GetAbilityHandles(ability))
            {
                if (!(gc.GetAbility(h) is GameplayAbility a) || a.State != AbilityState.Active) continue;
                if (!wasActive.Contains(a)) return a;
                if (firstActive == null) firstActive = a;
            }
            return firstActive ?? gc.GetAbility(ability);
        }

        // The `apply` entry whose instance has this effect handle, or null (set per scenario run).
        [ThreadStatic] private static Func<UgasController, int, string> HeldBy;

        // What GetGrantedAbilities (§4.5) returns, in grant order. A grant an instance holds has `held_by`: the entry
        // that applied the instance, or null for an instance no entry applied (a startup effect).
        private static Dictionary<string, object> ObserveGrants(UgasController gc)
        {
            var list = new List<object>();
            foreach (var a in gc.GetGrantedAbilities())
            {
                var d = new Dictionary<string, object> { ["ability"] = a.Definition.AbilityName, ["level"] = a.Level };
                if (!string.IsNullOrEmpty(a.InputID)) d["input"] = a.InputID;
                if (a.HeldByEffect != 0) d["held_by"] = HeldBy?.Invoke(gc, a.HeldByEffect);
                list.Add(d);
            }
            return new Dictionary<string, object> { ["grants"] = list };
        }

        private static void Observe(Scenario s, object[] observations, Func<Dictionary<string, object>, bool> match,
            Func<Dictionary<string, object>, Live> controllerOf)
        {
            for (int i = 0; i < s.Expect.Count; i++)
                if (match(s.Expect[i]))
                    observations[i] = (string)s.Expect[i]["check"] == "grants" ? ObserveGrants(controllerOf(s.Expect[i]).Gc)
                        : (string)s.Expect[i]["check"] == "active_cues" ? ObserveActiveCues(controllerOf(s.Expect[i]).Gc)
                        : ObserveState(controllerOf(s.Expect[i]).Gc, s.Expect[i]);
        }

        private static void RecordActivation(Scenario s, object[] observations, TimelineEntry entry, bool ok)
        {
            if (entry.Id == null) return;
            for (int i = 0; i < s.Expect.Count; i++)
            {
                var x = s.Expect[i];
                if ((string)x["check"] == "activation" && (string)x["id"] == entry.Id)
                    observations[i] = new Dictionary<string, object> { ["outcome"] = ok ? "activated" : "rejected" };
            }
        }

        private static Dictionary<string, object> ObserveState(UgasController gc, Dictionary<string, object> x)
        {
            var o = new Dictionary<string, object>();
            if (x.TryGetValue("current", out var cur)) o["current"] = Values(cur, n => gc.FindAttribute(n) != null ? (object)(double)gc.GetCurrentValue(n) : null);
            if (x.TryGetValue("base", out var bas)) o["base"] = Values(bas, n => gc.FindAttribute(n) != null ? (object)(double)gc.GetBaseValue(n) : null);
            if (x.TryGetValue("tags", out var tags)) o["tags"] = Values(tags, n => gc.OwnedTags.GetTagCount(n));
            if (x.TryGetValue("all_tags", out var all)) o["all_tags"] = Values(all, n => gc.OwnedTags.GetAllTagCount(n));
            // `has_tags` (a list): each tag's AllTagCounts entry, in `all_tags` as the observation format says.
            if (x.TryGetValue("has_tags", out var has))
            {
                var d = o.TryGetValue("all_tags", out var a) ? (Dictionary<string, object>)a : new Dictionary<string, object>();
                foreach (var n in (List<object>)has) d[(string)n] = gc.OwnedTags.GetAllTagCount((string)n);
                o["all_tags"] = d;
            }
            return o;
        }

        private static Dictionary<string, object> Values(object names, Func<string, object> read)
        {
            var d = new Dictionary<string, object>();
            foreach (var kv in (Dictionary<string, object>)names) d[kv.Key] = read(kv.Key);
            return d;
        }

        // The outcome of one application is the first apply-class event that application raised.
        private static void RecordOutcome(Scenario s, object[] observations, TimelineEntry entry, List<EffectEvent> events, int first,
            bool targetDestroyed = false)
        {
            if (entry.Id == null) return;
            string outcome = null;
            for (int i = first; i < events.Count && outcome == null; i++)
            {
                switch (events[i].Kind)
                {
                    case EffectEventKind.Applied: outcome = "applied"; break;
                    case EffectEventKind.Merged: outcome = "merged"; break;
                    case EffectEventKind.Queued: outcome = "queued"; break;
                    case EffectEventKind.Rejected: outcome = "rejected"; break;
                    case EffectEventKind.Refreshed: outcome = "refreshed"; break;
                }
            }
            // §4.3: an application to a destroyed GC dispatches no event; the call returns the invalid handle.
            if (outcome == null && targetDestroyed) outcome = "rejected";
            for (int i = 0; i < s.Expect.Count; i++)
            {
                var x = s.Expect[i];
                if ((string)x["check"] == "application" && (string)x["id"] == entry.Id)
                    observations[i] = new Dictionary<string, object> { ["outcome"] = outcome };
            }
        }

        // An area application's outcome: `made` with its targets in order, or `rejected` when it was not made.
        private static void RecordArea(Scenario s, object[] observations, TimelineEntry entry, AreaApplicationResult result,
            List<Live> live, Dictionary<Live, int> starts)
        {
            if (entry.Id == null) return;
            var targets = new List<object>();
            foreach (var (gc, _) in result.Targets)
            {
                var l = live.Find(x => x.Gc == gc);
                string outcome = null;
                if (l != null)
                    for (int i = starts.TryGetValue(l, out var from) ? from : 0; i < l.Events.Count && outcome == null; i++)
                    {
                        if (l.Events[i].EffectName != entry.Apply) continue;
                        switch (l.Events[i].Kind)
                        {
                            case EffectEventKind.Applied: outcome = "applied"; break;
                            case EffectEventKind.Merged: outcome = "merged"; break;
                            case EffectEventKind.Queued: outcome = "queued"; break;
                            case EffectEventKind.Rejected: outcome = "rejected"; break;
                            case EffectEventKind.Refreshed: outcome = "refreshed"; break;
                        }
                    }
                targets.Add(new Dictionary<string, object> { ["controller"] = l?.Id, ["outcome"] = outcome });
            }
            for (int i = 0; i < s.Expect.Count; i++)
            {
                var x = s.Expect[i];
                if ((string)x["check"] == "application" && (string)x["id"] == entry.Id)
                    observations[i] = result.Made
                        ? new Dictionary<string, object> { ["outcome"] = "made", ["targets"] = targets }
                        : new Dictionary<string, object> { ["outcome"] = "rejected" };
            }
        }

        private static Dictionary<string, object> ObserveExecutions(Dictionary<string, object> x, Live l)
        {
            string effect = (string)x["effect"];
            double until = x.TryGetValue("until", out var u) ? Scenario.Num(u) : double.PositiveInfinity;
            int count = 0;
            for (int i = 0; i < l.Events.Count; i++)
                if (l.Events[i].Kind == EffectEventKind.Executed && l.Events[i].EffectName == effect && l.At(i) <= until + 1e-6) count++;
            return new Dictionary<string, object> { ["count"] = count };
        }

        private static Dictionary<string, object> ObserveCues(Dictionary<string, object> x, Live l)
        {
            string cue = x.TryGetValue("cue", out var c) ? (string)c : null;
            var seq = new List<object>();
            foreach (var n in l.Cues) if (cue == null || (string)n["cue"] == cue) seq.Add(n);
            return new Dictionary<string, object> { ["sequence"] = seq };
        }

        // What GetActiveCues (§12.4) returns, each entry with the EffectName and Level of the instance it names.
        private static Dictionary<string, object> ObserveActiveCues(UgasController gc)
        {
            var list = new List<object>();
            foreach (var (tag, handle) in gc.Effects.GetActiveCues())
            {
                string effect = null; int level = 0;
                foreach (var a in gc.Effects.ActiveEffects)
                    if (a.Handle == handle) { effect = a.Definition.EffectName; level = a.Level; break; }
                list.Add(new Dictionary<string, object> { ["cue"] = tag, ["effect"] = effect, ["level"] = level });
            }
            return new Dictionary<string, object> { ["cues"] = list };
        }

        private static Dictionary<string, object> ObserveEvents(Dictionary<string, object> x, Live l)
        {
            string effect = (string)x["effect"];
            var seq = new List<object>();
            for (int i = 0; i < l.Events.Count; i++)
            {
                var e = l.Events[i];
                if (e.EffectName != effect) continue;
                seq.Add(new Dictionary<string, object> { ["event"] = e.Kind.ToString().ToLowerInvariant(), ["at"] = l.At(i) });
            }
            return new Dictionary<string, object> { ["sequence"] = seq };
        }
    }
}
