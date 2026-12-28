using System;
using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Scene;

namespace Jbltx.Ugas.Persistence
{
    /// <summary>
    /// The scheduled executions of one instance that an offline advance lists and does not perform (SPEC §14.5
    /// <c>MissedExecutions</c>).
    /// </summary>
    public sealed class MissedExecutions
    {
        /// <summary>The <c>OwnerActorID</c> of the snapshot that holds the instance: a handle is unique in one GC only (§9.9).</summary>
        public string Owner;

        /// <summary>The instance, as its record was in the document before the advance.</summary>
        public ActiveEffectRecord Record;

        /// <summary>Tick time after the capture of the first listed execution (0 &lt; FirstAt &lt;= elapsed).</summary>
        public double FirstAt;

        /// <summary>The instance's <c>Period</c>.</summary>
        public double Period;

        /// <summary>The listed executions: <c>Count</c> executions of the instance's schedule (§9.3 rule 1), the first at
        /// <see cref="FirstAt"/>, each next one <see cref="Period"/> later. At least 1.</summary>
        public long Count;

        /// <summary>True: the first listed execution is the execution on application of a record that started in the gap.</summary>
        public bool OnApplication;
    }

    /// <summary>
    /// An instance that expired in the gap of an offline advance and whose effect lists <c>ExpirationEffects</c> (SPEC §9.2,
    /// §14.5 <c>MissedExpiration</c>): the applications its expiry would have made, listed and not made.
    /// </summary>
    public sealed class MissedExpiration
    {
        /// <summary>The <c>OwnerActorID</c> of the snapshot that held the instance.</summary>
        public string Owner;

        /// <summary>The instance, as its record was in the document before the advance.</summary>
        public ActiveEffectRecord Record;

        /// <summary>Tick time after the capture of its expiry (0 &lt; At &lt;= elapsed).</summary>
        public double At;

        /// <summary>The names its effect's <c>ExpirationEffects</c> lists that the game data has, in listed order.</summary>
        public List<string> Effects;
    }

    /// <summary>What an offline advance lists and does not perform (SPEC §14.5 <c>MissedEvents</c>).</summary>
    public sealed class MissedEvents
    {
        /// <summary>The executions of the gap, one entry per instance, in the order the instances became active.</summary>
        public List<MissedExecutions> Executions = new List<MissedExecutions>();

        /// <summary>The expiries of the gap whose effect lists <c>ExpirationEffects</c>, in the order they were processed.</summary>
        public List<MissedExpiration> Expirations = new List<MissedExpiration>();
    }

    /// <summary>
    /// The work of one offline advance, counted for the tests, and the switch that makes an advance process every
    /// instant one by one: the plain run the batched counts are compared with.
    /// </summary>
    internal sealed class AdvanceWork
    {
        /// <summary>True: no count is taken at once. Every instant is processed as live play processes it.</summary>
        public bool StepOnly;

        /// <summary>Instants processed one by one.</summary>
        public long Instants;

        /// <summary>Counts taken at once, each over any number of instants.</summary>
        public long Batches;

        /// <summary>Instants replayed to settle the counts of a batch (<c>LeadSkip</c>).</summary>
        public long Replayed;
    }

    /// <summary>
    /// Offline duration advancement (SPEC §14.5): advances a saved document by the time that passed between the save and
    /// the load, before the load. The advanced document is what a capture would write of a world loaded from the document
    /// and run for <c>elapsed</c> with no call from the host, except that no periodic execution is performed: each is
    /// listed instead, and no expiration effect (§9.2) is applied: each is listed too. Base Values, <c>ExecutionCount</c> and every <c>Stream</c> stay as saved, and no event is emitted.
    /// </summary>
    /// <remarks>
    /// This runtime performs none of the listed executions: what to do with the list is the title's decision (a reward of
    /// its own, nothing, or performing the executions after the load, §14.5). An advance changes no GC and may be made at
    /// any time; the document it is given is not changed.
    /// </remarks>
    public static class OfflineAdvance
    {
        /// <summary>
        /// Advances a lone snapshot by <paramref name="elapsed"/> tick-time units (§14.5 <c>AdvanceOfflineTime</c>).
        /// </summary>
        /// <param name="snapshot">The document; it is not changed.</param>
        /// <param name="elapsed">The gap since the capture, already converted to tick time by the title: finite, not negative.</param>
        /// <param name="timestamp">The title's clock reading for the advanced document, written as its
        /// <c>CaptureTimestamp</c>; null removes it. An advance by 0 leaves it as saved.</param>
        /// <param name="missed">The executions of the gap, one entry per instance, in the order the instances became active, and
        /// the expiries whose <c>ExpirationEffects</c> were not applied, in the order they were processed.</param>
        /// <param name="knownEffect">Whether the game data has an effect of a name, for the <c>Effects</c> of each
        /// <see cref="MissedExpiration"/> (§14.5): the game data's lookup, the one that gives each record its effect. A listed
        /// name it does not have is left out, and a record whose names are all unknown is not listed. Required.</param>
        /// <returns>The advanced document.</returns>
        /// <exception cref="ArgumentOutOfRangeException"><paramref name="elapsed"/> is negative or not finite: refused, with
        /// no reason of §14.4.1.</exception>
        /// <exception cref="SnapshotRefusedException">The document fails the check of §14.4.1 (except
        /// <c>value-mismatch</c> and <c>dependency-cycle</c>). A lone snapshot does not say which GC it is for, so its
        /// owner, the attributes that GC registers and the regions of its world are not checked: the load checks them.</exception>
        public static GCSnapshot Advance(GCSnapshot snapshot, double elapsed, double? timestamp, out MissedEvents missed, Func<string, bool> knownEffect) =>
            Advance(snapshot, elapsed, timestamp, out missed, knownEffect, null);

        // The advance of a lone snapshot, with its work counted when `work` is given.
        internal static GCSnapshot Advance(GCSnapshot snapshot, double elapsed, double? timestamp, out MissedEvents missed, Func<string, bool> knownEffect,
            AdvanceWork work)
        {
            if (snapshot == null) throw new ArgumentNullException(nameof(snapshot));
            if (knownEffect == null) throw new ArgumentNullException(nameof(knownEffect));
            CheckElapsed(elapsed);
            UgasController.CheckDocument(snapshot, regionsResolved: false);
            var copy = Clone(snapshot);
            missed = new MissedEvents();
            if (elapsed == 0) return copy;
            Run(new List<GCSnapshot> { copy }, worldSave: false, elapsed, origin: 0.0, timestamp, missed, knownEffect, work);
            return copy;
        }

        /// <summary>
        /// Advances a world save by <paramref name="elapsed"/> tick-time units, as one document (§14.5, §14.6 rule 4): the
        /// records that start in the gap rank across every controller as they would have live, and the list is one list.
        /// </summary>
        /// <param name="save">The world save; it is not changed.</param>
        /// <param name="elapsed">The gap since the capture, in tick time: finite, not negative.</param>
        /// <param name="timestamp">The clock reading written on the save and each of its snapshots; null removes it.</param>
        /// <param name="scene">The scene definition of the data named <see cref="WorldSave.Scene"/>, or null when the data has none.</param>
        /// <param name="configurations">The controller configuration of a <c>Name</c>, or null when the data has none.</param>
        /// <param name="missed">The executions and the expirations of the gap, each one list for the save.</param>
        /// <param name="knownEffect">Whether the game data has an effect of a name: the lookup that gives each record its
        /// effect. A listed name it does not have is left out (§14.5).</param>
        /// <returns>The advanced world save, its <c>Time</c> increased by <paramref name="elapsed"/>.</returns>
        /// <exception cref="ArgumentOutOfRangeException"><paramref name="elapsed"/> is negative or not finite.</exception>
        /// <exception cref="ArgumentException"><paramref name="scene"/> is a scene other than the one the save names: a
        /// caller error, with no reason of §14.4.1.</exception>
        /// <exception cref="SnapshotRefusedException">The save fails the check a world load makes (§14.4.1), except
        /// <c>value-mismatch</c> and <c>dependency-cycle</c>; each instance is checked against its configuration.</exception>
        public static WorldSave Advance(WorldSave save, double elapsed, double? timestamp, SceneDefinition scene,
            Func<string, GameplayControllerConfig> configurations, out MissedEvents missed, Func<string, bool> knownEffect)
        {
            if (save == null) throw new ArgumentNullException(nameof(save));
            if (knownEffect == null) throw new ArgumentNullException(nameof(knownEffect));
            if (scene != null && !string.IsNullOrEmpty(save.Scene) && LoadedScene.SceneNameOfDefinition(scene) != save.Scene)
                throw new ArgumentException($"World save names scene '{save.Scene}'; the scene given is '{LoadedScene.SceneNameOfDefinition(scene)}' (§14.5).", nameof(scene));
            return Advance(save, elapsed, timestamp, n => scene, configurations, out missed, knownEffect, null);
        }

        /// <summary>
        /// Advances a world save (§14.5), its scene found by the <see cref="WorldSave.Scene"/> it names.
        /// </summary>
        /// <param name="scenes">The scene definition of a scene name, or null when the data has none
        /// (refused as <c>unknown-reference</c>).</param>
        public static WorldSave Advance(WorldSave save, double elapsed, double? timestamp, Func<string, SceneDefinition> scenes,
            Func<string, GameplayControllerConfig> configurations, out MissedEvents missed, Func<string, bool> knownEffect) =>
            Advance(save, elapsed, timestamp, scenes, configurations, out missed, knownEffect, null);

        // The advance of a world save, with its work counted when `work` is given.
        internal static WorldSave Advance(WorldSave save, double elapsed, double? timestamp, Func<string, SceneDefinition> scenes,
            Func<string, GameplayControllerConfig> configurations, out MissedEvents missed, Func<string, bool> knownEffect, AdvanceWork work)
        {
            if (save == null) throw new ArgumentNullException(nameof(save));
            if (scenes == null) throw new ArgumentNullException(nameof(scenes));
            if (knownEffect == null) throw new ArgumentNullException(nameof(knownEffect));
            CheckElapsed(elapsed);
            CheckWorldSave(save, scenes, configurations);
            var copy = new WorldSave
            {
                Version = save.Version,
                ContentVersion = save.ContentVersion,
                CaptureTimestamp = save.CaptureTimestamp,
                Scene = save.Scene,
                Time = save.Time,
            };
            foreach (var e in save.Instances)
                copy.Instances.Add(new SavedInstance
                {
                    InstanceId = e.InstanceId,
                    Controller = e.Controller,
                    Team = e.Team,
                    Position = e.Position,
                    Rotation = e.Rotation,
                    Snapshot = Clone(e.Snapshot),
                });
            missed = new MissedEvents();
            if (elapsed == 0) return copy;
            var snapshots = new List<GCSnapshot>();
            foreach (var e in copy.Instances) snapshots.Add(e.Snapshot);
            // The clock the advance compares at and writes: Time and elapsed are each finite, their sum need not be.
            double clock = save.Time + elapsed;
            if (double.IsInfinity(clock))
                throw new ArgumentOutOfRangeException(nameof(elapsed), elapsed, $"World save Time {save.Time} advanced by {elapsed} is not a finite clock (§14.5, §14.6).");
            Run(snapshots, worldSave: true, elapsed, origin: save.Time, timestamp, missed, knownEffect, work);
            copy.Time = clock;
            copy.CaptureTimestamp = timestamp;
            return copy;
        }

        private static void CheckElapsed(double elapsed)
        {
            if (double.IsNaN(elapsed) || double.IsInfinity(elapsed) || elapsed < 0)
                throw new ArgumentOutOfRangeException(nameof(elapsed), elapsed, "An offline advance takes a finite, not negative elapsed time (§14.5).");
        }

        // §14.5: a world save's advance checks it as the world load does: its form, each snapshot, and each instance
        // against the configuration it is created from (the sets it lists, their attributes, a Base Value for each) and the
        // regions of the save's scene.
        private static void CheckWorldSave(WorldSave save, Func<string, SceneDefinition> scenes, Func<string, GameplayControllerConfig> configurations)
        {
            if (save.Version != WorldSave.CurrentVersion)
                throw new SnapshotRefusedException("unsupported-version", $"World save version {save.Version} is not supported (this runtime reads {WorldSave.CurrentVersion}).");
            SceneLoader.CheckWorldSaveForm(save);
            var scene = string.IsNullOrEmpty(save.Scene) ? null : scenes(save.Scene);
            if (scene == null || LoadedScene.SceneNameOfDefinition(scene) != save.Scene)
                throw new SnapshotRefusedException("unknown-reference", $"World save names scene '{save.Scene}', which the data does not have (§14.4.1).");
            var regions = new HashSet<string>();
            foreach (var r in scene.Regions)
                if (r?.Region != null) regions.Add(!string.IsNullOrEmpty(r.Region.RegionName) ? r.Region.RegionName : r.Region.name);

            // The configuration and placement of each entry, as the world load resolves them (§14.6 rule 2, §18.2).
            var resolved = SceneLoader.ResolveWorldSaveEntries(save, scene, configurations);
            for (int i = 0; i < save.Instances.Count; i++)
            {
                var entry = save.Instances[i];
                var config = resolved[i].Config;
                var snapshot = entry.Snapshot;
                UgasController.CheckDocument(snapshot, regionsResolved: true, clock: save.Time);
                foreach (var m in snapshot.Regions)
                    if (!regions.Contains(m.Region.Name))
                        throw new SnapshotRefusedException("unknown-reference", $"World save entry '{entry.InstanceId}' is a member of region '{m.Region.Name}', which is not a region of scene '{save.Scene}' (§14.4.1).");

                // The sets and attributes the configuration registers, and a Base Value for each (§14.4.1).
                var registered = new Dictionary<string, HashSet<string>>();
                foreach (var set in config.AttributeSets)
                {
                    if (set == null) continue;
                    var names = new HashSet<string>();
                    foreach (var a in set.Attributes) names.Add(a.Name);
                    registered[set.SetName] = names;
                }
                if (snapshot.AttributeSets != null)
                    foreach (var setName in snapshot.AttributeSets)
                        if (setName == null || !registered.ContainsKey(setName))
                            throw new SnapshotRefusedException("unknown-reference", $"World save entry '{entry.InstanceId}' lists Attribute Set '{setName}', which its configuration does not register (§14.4.1).");
                var given = new HashSet<string>();
                foreach (var a in snapshot.Attributes)
                {
                    if (!registered.TryGetValue(a.Set ?? "", out var names))
                        throw new SnapshotRefusedException("unknown-reference", $"World save entry '{entry.InstanceId}' has Attribute Set '{a.Set}', which its configuration does not register (§14.4.1).");
                    if (!names.Contains(a.Name))
                        throw new SnapshotRefusedException("unknown-reference", $"World save entry '{entry.InstanceId}' has Attribute '{a.Set}.{a.Name}', which its configuration does not register (§14.4.1).");
                    given.Add(a.Set + "\n" + a.Name);
                }
                foreach (var kv in registered)
                    foreach (var name in kv.Value)
                        if (!given.Contains(kv.Key + "\n" + name))
                            throw new SnapshotRefusedException("content-mismatch", $"World save entry '{entry.InstanceId}' has no Base Value for '{kv.Key}.{name}', which its configuration registers (§14.4.1).");
            }
        }

        /// <summary>A copy of a snapshot that shares nothing an advance changes.</summary>
        internal static GCSnapshot Clone(GCSnapshot s)
        {
            var copy = new GCSnapshot
            {
                Version = s.Version,
                OwnerActorId = s.OwnerActorId,
                CaptureTimestamp = s.CaptureTimestamp,
                LastGrantHandle = s.LastGrantHandle,
                LastEffectHandle = s.LastEffectHandle,
                // §14.5: an advance draws nothing; every stream stays as saved (§14.3.6).
                Stream = s.Stream,
            };
            copy.Attributes.AddRange(s.Attributes);
            if (s.AttributeSets != null) copy.AttributeSets = new List<string>(s.AttributeSets);
            foreach (var r in s.ActiveEffects) copy.ActiveEffects.Add(CloneRecord(r));
            copy.GrantedAbilities.AddRange(s.GrantedAbilities);
            copy.OwnedTags.AddRange(s.OwnedTags);
            foreach (var m in s.Regions)
                copy.Regions.Add(new RegionMembership { Region = m.Region, AppliedEffects = m.AppliedEffects == null ? null : new List<int>(m.AppliedEffects) });
            return copy;
        }

        private static ActiveEffectRecord CloneRecord(ActiveEffectRecord r)
        {
            if (r.GrantHandles != null) r.GrantHandles = new List<AbilitySpecHandle>(r.GrantHandles);
            // A copy is of a checked document, and an advance may start a waiting record: its PeriodicState is the
            // advance's to write, so the copy no longer states it.
            r.HasPeriodicState = null;
            return r;
        }

        // One record of the document while it is advanced.
        private sealed class Slot
        {
            public GCSnapshot Snapshot;
            public ActiveEffectRecord Record;
            public ActiveEffectRecord Saved;   // as it was in the document before the advance
            public bool Waiting;
            public bool Removed;
            public int QueueIndex;              // the saved QueueIndex of a waiting record
        }

        // An instance that runs during the gap (§14.5 NewRun), scheduled on the clock as live play schedules it: a
        // restored record from the load's clock (GameplayEffectsSystem.RestoreActive), a promoted one from its
        // predecessor's compensated end (§9.3 rule 7).
        private sealed class Running
        {
            public Slot Slot;
            public Deadline Start;
            public double FirstExecutionAt = double.NaN;   // a restored record's first scheduled execution
            public double End = double.PositiveInfinity;   // its expiry; +Infinity for an Infinite record
            public double EndError;
            public double Period;                          // 0 when not periodic
            public long Scheduled;                         // scheduled executions due so far
            public long Count;                             // listed executions, the one on application included
            public double FirstAt = double.NaN;            // clock of the first listed execution
            public bool OnApplication;
            public bool Ended;

            public double NextExecutionAt => Period > 0
                ? ActiveGameplayEffect.ExecutionDueAt(Start, FirstExecutionAt, Scheduled, Period)
                : double.PositiveInfinity;
        }

        private static void Run(List<GCSnapshot> snapshots, bool worldSave, double elapsed, double origin, double? timestamp, MissedEvents events,
            Func<string, bool> knownEffect, AdvanceWork work)
        {
            work ??= new AdvanceWork();
            // The records of each snapshot, and the order the running ones keep in it.
            var slots = new Dictionary<GCSnapshot, List<Slot>>();
            var runningOrder = new Dictionary<GCSnapshot, List<Slot>>();
            var lastGrant = new Dictionary<GCSnapshot, ulong>();
            var lastEffect = new Dictionary<GCSnapshot, int>();
            long nextOrder = 1;
            bool ordersExhausted = false;       // a given ActivationOrder is long.MaxValue: none is left above it
            var runs = new List<Running>();
            foreach (var s in snapshots)
            {
                // The records as given, for the list; then the document is read as the current version, as a restore
                // reads it (handles, timings, counts, sequence state), before anything is simulated.
                var given = new List<ActiveEffectRecord>();
                foreach (var r in s.ActiveEffects) given.Add(CloneRecord(r));
                UgasController.NormalizeForLoad(s);
                var list = new List<Slot>();
                var order = new List<Slot>();
                for (int i = 0; i < s.ActiveEffects.Count; i++)
                {
                    var r = s.ActiveEffects[i];
                    var saved = given[i];
                    bool waiting = r.ExecutionPolicyState.HasValue && r.ExecutionPolicyState.Value.QueueIndex > 0;
                    var slot = new Slot
                    {
                        Snapshot = s, Record = r, Saved = saved, Waiting = waiting,
                        QueueIndex = r.ExecutionPolicyState?.QueueIndex ?? 0,
                    };
                    list.Add(slot);
                    if (!waiting) order.Add(slot);
                    if (r.ActivationOrder is long o && o >= nextOrder)
                    {
                        if (o == long.MaxValue) ordersExhausted = true;
                        else nextOrder = o + 1;
                    }
                }
                slots[s] = list;
                runningOrder[s] = order;
                lastGrant[s] = s.LastGrantHandle != 0 ? s.LastGrantHandle : GreatestGrantHandle(s);
                int effect = s.LastEffectHandle;
                if (effect == 0) foreach (var r in s.ActiveEffects) if (r.Handle > effect) effect = r.Handle;
                lastEffect[s] = effect;
            }

            // Every instance that runs during the gap, in the order it became active (§14.3.5): by ActivationOrder in a
            // world save, in record order in a lone snapshot.
            var initial = new List<Slot>();
            foreach (var s in snapshots) initial.AddRange(runningOrder[s]);
            if (worldSave)
            {
                var position = new Dictionary<Slot, int>();
                for (int i = 0; i < initial.Count; i++) position[initial[i]] = i;
                initial.Sort((a, b) =>
                {
                    int c = (a.Record.ActivationOrder ?? 0).CompareTo(b.Record.ActivationOrder ?? 0);
                    return c != 0 ? c : position[a].CompareTo(position[b]);
                });
            }
            foreach (var slot in initial) runs.Add(CheckEndWindow(Restored(slot, origin), origin + elapsed));

            // 1. Live play from the load: the Tick that starts it closes the instant at the load, then processes every
            // instant due before the gap's end, earliest first; the capture closes the instant at the end (§9.3 rule 4,
            // §14.5). Each instant is grouped by the live scheduler's own rule (GameplayEffectsSystem.InInstant):
            // executions before expiries, each in the order the instances became active. No execution is performed:
            // each is counted against the instant it is processed in.
            bool changed = false;
            double target = origin + elapsed;
            double now = origin;

            void Expire(Running x)
            {
                x.Ended = true;
                changed = true;
                var s = x.Slot.Snapshot;
                x.Slot.Removed = true;
                // Dropped with its GrantHandles: those grants are gone (§9.8); its handle leaves every membership.
                foreach (var m in s.Regions) m.AppliedEffects?.RemoveAll(h => h == x.Slot.Record.Handle);
                var next = FirstWaiting(slots[s], x.Slot.Record.Effect);
                // §9.2, §14.5: its ExpirationEffects are listed, after the hand-over, and not applied.
                if (next == null) { ListExpiration(x); return; }
                // The hand-over (§9.6): it starts at x's exact end, behind every record that runs in its snapshot.
                next.Waiting = false;
                runningOrder[s].Add(next);
                var record = next.Record;
                if (x.Slot.Record.ActivationOrder != null)
                {
                    // Above every ActivationOrder of the document as given (§14.5): a value that wraps would rank it
                    // first. The document is well formed; the arithmetic has no room, so the call is refused.
                    if (ordersExhausted)
                        throw new ArgumentException($"No ActivationOrder is left above {long.MaxValue} for a record that starts in the gap (§14.5).",
                            worldSave ? "save" : "snapshot");
                    record.ActivationOrder = nextOrder;
                    if (nextOrder == long.MaxValue) ordersExhausted = true;
                    else nextOrder++;
                }
                // Its grants, above LastGrantHandle, in declaration order (§9.8, §14.5).
                List<AbilitySpecHandle> held = null;
                ulong grant = lastGrant[s];
                // A load keeps room above the grant handles for every grant (UgasController.ValidateForRestore):
                // a promotion that would leave none is refused rather than writing a handle that wraps.
                ulong room = (ulong)s.GrantedAbilities.Count + 1;
                foreach (var e in record.Effect.GrantedAbilities)
                    if (UgasController.GrantRefusal(e.Ability) == null)
                    {
                        if (grant >= ulong.MaxValue - room)
                            throw new SnapshotRefusedException("malformed", $"Snapshot grant handles reach {grant}; no grant handle is left for the grants of a record that starts in the gap (§14.4.1, §14.5).");
                        (held ??= new List<AbilitySpecHandle>()).Add(new AbilitySpecHandle(++grant));
                    }
                lastGrant[s] = grant;
                record.GrantHandles = held;
                next.Record = record;
                runs.Add(CheckEndWindow(Promoted(next, new Deadline(x.End, x.EndError)), origin + elapsed));
                ListExpiration(x);
            }

            void ListExpiration(Running x)
            {
                var listed = x.Slot.Record.Effect != null ? x.Slot.Record.Effect.ExpirationEffects : null;
                if (listed == null || listed.Count == 0) return;
                var names = new List<string>(listed.Count);
                foreach (var n in listed) if (knownEffect(n)) names.Add(n);
                if (names.Count == 0) return;   // every entry is unknown: it applies nothing (§9.2 rule 8)
                events.Expirations.Add(new MissedExpiration
                {
                    Owner = x.Slot.Snapshot.OwnerActorId,
                    Record = x.Slot.Saved,
                    At = x.End - origin,
                    Effects = names,
                });
            }

            // One instant (UgasWorld.ProcessInstant): the events collected at its start, so a record promoted in it
            // waits for the next one.
            void Instant(double t, double limit)
            {
                work.Instants++;
                var collected = runs.ToArray();
                foreach (var x in collected)
                    if (!x.Ended && GameplayEffectsSystem.InInstant(x.NextExecutionAt, t, limit))
                    {
                        double at = x.NextExecutionAt;
                        if (x.Count == 0) x.FirstAt = at;
                        x.Scheduled++;
                        x.Count++;
                    }
                foreach (var x in collected)
                    if (!x.Ended && GameplayEffectsSystem.InInstant(x.End, t, limit)) Expire(x);
            }

            bool DueAt(double t)
            {
                foreach (var x in runs)
                    if (!x.Ended && (GameplayEffectsSystem.InInstant(x.NextExecutionAt, t, double.PositiveInfinity)
                        || GameplayEffectsSystem.InInstant(x.End, t, double.PositiveInfinity))) return true;
                return false;
            }

            Instant(now, double.PositiveInfinity);
            for (int instants = 0; ; instants++)
            {
                if (!work.StepOnly) SkipExecutions(runs, target, elapsed, ref now, work);
                double due = double.PositiveInfinity;
                foreach (var x in runs)
                {
                    if (x.Ended) continue;
                    double next = x.NextExecutionAt;
                    if (next < due && GameplayEffectsSystem.BeforeTarget(next, target)) due = next;
                    if (x.End < due && GameplayEffectsSystem.BeforeTarget(x.End, target)) due = x.End;
                }
                if (double.IsPositiveInfinity(due)) break;
                if (due > now) now = due;
                Instant(now, target);
            }
            now = target;
            for (int pass = 0; DueAt(now); pass++)
            {
                if (pass >= MaxCloseInstantPasses) throw UnsettledInstant(now, elapsed);
                // Once no expiry is due here, each pass runs one execution of every instance still due: the passes
                // decide nothing but the counts, which are taken at once.
                bool expiry = false;
                foreach (var x in runs)
                    if (!x.Ended && GameplayEffectsSystem.InInstant(x.End, now, double.PositiveInfinity)) expiry = true;
                if (!expiry && !work.StepOnly)
                {
                    work.Batches++;
                    foreach (var x in runs)
                        if (!x.Ended && x.Period > 0)
                        {
                            long before = x.Scheduled;
                            Take(x, k => GameplayEffectsSystem.InInstant(Due(x, k), now, double.PositiveInfinity), elapsed);
                            // Live play's capture gives up past that many passes (UgasWorld.CloseInstant).
                            if (x.Scheduled - before > MaxCloseInstantPasses - pass) throw UnsettledInstant(now, elapsed);
                        }
                    break;
                }
                Instant(now, double.PositiveInfinity);
            }

            // 2. The executions of the gap, one entry per instance, and the timers of the records that remain, as the
            // capture writes them (GameplayEffectsSystem.CaptureTiming).
            foreach (var x in runs)
            {
                var record = x.Slot.Record;
                if (x.Count > 0)
                    events.Executions.Add(new MissedExecutions
                    {
                        Owner = x.Slot.Snapshot.OwnerActorId,
                        Record = x.Slot.Saved,
                        Period = x.Period,
                        Count = x.Count,
                        OnApplication = x.OnApplication,
                        FirstAt = x.FirstAt - origin,
                    });
                if (!x.Ended)
                {
                    GameplayEffectsSystem.CaptureTiming(now, x.Period, x.NextExecutionAt, record.HasDuration, x.End,
                        record.Effect.name, out double remaining, out double periodElapsed);
                    if (x.Period > 0) record.PeriodElapsed = periodElapsed;
                    if (record.HasDuration) record.RemainingDuration = remaining;
                }
                x.Slot.Record = record;
            }

            // 3. The document.
            foreach (var s in snapshots)
            {
                // §14.3: the running records, then the waiting records by queue, the queues in the order of their running
                // records, with QueueIndex from 0.
                var records = new List<ActiveEffectRecord>();
                var running = new List<Slot>();
                foreach (var slot in runningOrder[s]) if (!slot.Removed) running.Add(slot);
                foreach (var slot in running)
                {
                    var r = slot.Record;
                    if (r.ExecutionPolicyState.HasValue) r.ExecutionPolicyState = new ExecutionPolicyState { QueueIndex = 0 };
                    records.Add(r);
                }
                foreach (var head in running)
                {
                    if (!head.Record.ExecutionPolicyState.HasValue) continue;
                    var queue = new List<Slot>();
                    foreach (var slot in slots[s])
                        if (slot.Waiting && !slot.Removed && slot.Record.Effect == head.Record.Effect) queue.Add(slot);
                    queue.Sort((a, b) => a.QueueIndex.CompareTo(b.QueueIndex));
                    for (int i = 0; i < queue.Count; i++)
                    {
                        var r = queue[i].Record;
                        r.ExecutionPolicyState = new ExecutionPolicyState { QueueIndex = i + 1 };
                        records.Add(r);
                    }
                }
                s.ActiveEffects.Clear();
                s.ActiveEffects.AddRange(records);
                // The last handles, as given or defaulted, past the grant handles the advance issued; 0 stays absent.
                s.LastEffectHandle = lastEffect[s];
                s.LastGrantHandle = lastGrant[s];
            }
            // A CurrentValue copy is a value of the saved state: when a record ended or started, every copy of the
            // document goes, in a world save from every snapshot (§14.5).
            if (changed)
                foreach (var s in snapshots)
                    for (int i = 0; i < s.Attributes.Count; i++)
                    {
                        var a = s.Attributes[i];
                        a.CurrentValue = null;
                        s.Attributes[i] = a;
                    }
            // The caller's clock reading, where the host would have given one; none removes it (§14.5).
            foreach (var s in snapshots) s.CaptureTimestamp = timestamp;
        }

        // Well under long.MaxValue, so the count, its adjustment by one or two and the execution on application fit.
        private const double MaxCount = 1L << 62;

        // The passes live play's capture makes to close the instant at the end of the gap before it gives up
        // (UgasWorld.MaxCloseInstantPasses): one execution of each instance due per pass.
        private const int MaxCloseInstantPasses = 1000;

        private static ArgumentOutOfRangeException TooManyExecutions(double elapsed) =>
            new ArgumentOutOfRangeException("elapsed", elapsed, $"An offline advance lists at most {MaxCount} executions of one instance (§14.5).");

        // The instant at the end of the gap holds more executions of one instance than live play's capture closes.
        private static ArgumentOutOfRangeException UnsettledInstant(double clock, double elapsed) =>
            new ArgumentOutOfRangeException("elapsed", elapsed,
                $"The instant at clock {clock} holds more executions than a capture closes in {MaxCloseInstantPasses} passes; live play could not capture it (§14.5).");

        // §14.5: the window of §14.3.3 on the clock a periodic run ends at, its expiry or the gap's end (`target`).
        // Outside it its due times stop moving: the document is refused (clock-mismatch) before anything is counted
        // for it. The advance works on a copy, so a refusal changes nothing.
        private static Running CheckEndWindow(Running x, double target)
        {
            if (x.Period <= 0) return x;
            double end = Math.Min(x.End, target);
            if (!(GameplayEffectsSystem.TimeResolution(end) < x.Period))
                throw new SnapshotRefusedException("clock-mismatch",
                    $"The advance runs a record of '{x.Slot.Record.Effect.EffectName}' to the clock {end}, where the time resolution is not below its Period {x.Period} (§14.3.3, §14.5).");
            return x;
        }

        // A running record of the document, restored at the load's clock (GameplayEffectsSystem.RestoreActive).
        private static Running Restored(Slot slot, double now)
        {
            var r = slot.Record;
            var x = new Running { Slot = slot, Start = Deadline.At(now) };
            if (r.Effect.IsPeriodic)
            {
                x.Period = r.Effect.Period.Period;
                x.FirstExecutionAt = now + Math.Max(0.0, x.Period - r.PeriodElapsed);
            }
            if (r.HasDuration) x.End = now + Math.Max(0.0, r.RemainingDuration);
            return x;
        }

        // A waiting record that starts at its predecessor's compensated end (GameplayEffectsSystem.StartSchedule),
        // with its execution on application.
        private static Running Promoted(Slot slot, Deadline start)
        {
            var r = slot.Record;
            var x = new Running { Slot = slot, Start = start };
            if (r.Effect.IsPeriodic) x.Period = r.Effect.Period.Period;
            if (r.HasDuration)
            {
                var end = start.Plus(Math.Max(0.0, r.RemainingDuration));
                x.End = end.Value;
                x.EndError = end.Error;
            }
            if (x.Period > 0 && r.Effect.Period.ExecuteOnApplication)
            {
                x.OnApplication = true;
                x.Count = 1;
                x.FirstAt = start.Value;
            }
            return x;
        }

        // Counts at once the executions live play processes before the next structural event (an expiry, which may
        // promote a record, or the gap's end), then leaves the instants near it to the instant loop. Three exact
        // skips, each shown to hold over every instant it covers; when none applies, the loop processes one instant.
        private static void SkipExecutions(List<Running> runs, double target, double elapsed, ref double now, AdvanceWork work)
        {
            // The next structural event: the earliest expiry the instants before the target process. An expiry in the
            // target instant is left to the capture, as live play leaves it (GameplayEffectsSystem.InInstant).
            double limit = double.PositiveInfinity;
            foreach (var y in runs)
                if (!y.Ended && y.End < limit && GameplayEffectsSystem.BeforeTarget(y.End, target)) limit = y.End;
            var periodic = new List<Running>();
            foreach (var x in runs)
                if (!x.Ended && x.Period > 0) periodic.Add(x);
            if (periodic.Count == 0) return;
            if (double.IsPositiveInfinity(limit))
            {
                // No expiry is pending: every execution due before the target instant is processed before it, whatever
                // instants live play groups it into, and nothing else happens until the target.
                foreach (var x in periodic) Take(x, k => GameplayEffectsSystem.BeforeTarget(Due(x, k), target), elapsed);
                work.Batches++;
                return;
            }
            if (QuietSkip(periodic, limit, target, now, elapsed)) { work.Batches++; return; }
            if (DenseSkip(periodic, limit, target, elapsed, ref now)) work.Batches++;
            if (LeadSkip(periodic, limit, target, now, elapsed, work)) work.Batches++;
        }

        // A safe point g before the event with no due of any instance in [g - TimeResolution(g) - margin, g): every
        // instant opened before g reaches no further than g, and every due before g opens or joins one. So when live
        // play's clock first reaches g, each instance has run exactly its executions due before g, however they were
        // grouped: a closed-form count per instance. The latest point is tried first, then points further back at
        // doubling distances (the schedules may be dense near the event only); each is checked as it is. False when no
        // such point is found above the clock.
        private static bool QuietSkip(List<Running> periodic, double limit, double target, double now, double elapsed)
        {
            double bound = Math.Min(limit, target);
            double latest = bound - 2 * GameplayEffectsSystem.TimeResolution(bound) - Margin(bound);
            // No instant opened before g processes the expiry, and every due before g is before the target instant.
            if (!(latest + GameplayEffectsSystem.TimeResolution(latest) < limit) || !GameplayEffectsSystem.BeforeTarget(latest, target)) return false;
            double back = GameplayEffectsSystem.TimeResolution(latest);
            var before = new long[periodic.Count];
            for (int probe = 0; probe < 2100; probe++, back *= 2)
            {
                double g = probe == 0 ? latest : latest - back;
                if (!(now < g) || double.IsInfinity(back)) return false;
                if (QuietAt(periodic, g, now, elapsed, before)) return true;
            }
            return false;
        }

        // Commits the counts before a quiet point found at or just below g; false when none is found there. `before`
        // is its scratch: the index of each instance's first execution due in the window or after it.
        private static bool QuietAt(List<Running> periodic, double g, double now, double elapsed, long[] before)
        {
            for (int attempt = 0; attempt < MaxQuietAttempts; attempt++)
            {
                double from = g - GameplayEffectsSystem.TimeResolution(g) - Margin(g);
                if (!(now < from)) return false;
                double earliest = double.PositiveInfinity;
                double last = now;
                bool pending = false;
                for (int i = 0; i < periodic.Count; i++)
                {
                    var x = periodic[i];
                    long k = before[i] = Find(x, j => Due(x, j) < from, elapsed);
                    double d = Due(x, k);
                    if (d < g && d < earliest) earliest = d;
                    if (k > x.Scheduled) { pending = true; last = Math.Max(last, Due(x, k - 1)); }
                }
                if (double.IsPositiveInfinity(earliest))
                {
                    foreach (var x in periodic) Take(x, k => Due(x, k) < g, elapsed);
                    return true;
                }
                // A due in the window. The point just below it is quiet all the same when the latest instant opened
                // before it does not reach it, by live play's own rule and no margin (InInstant): that instant opens
                // at the latest due before the window, or at the clock when that is later. Until every due before the
                // window has run, the next instant opens at one of them, so they all run before any other.
                if (pending && now >= 0 && !GameplayEffectsSystem.InInstant(earliest, last, double.PositiveInfinity))
                {
                    for (int i = 0; i < periodic.Count; i++) Commit(periodic[i], before[i], elapsed);
                    return true;
                }
                // Try just below it.
                g = earliest;
            }
            return false;
        }

        // The tries for a quiet point just below one probe.
        private const int MaxQuietAttempts = 8;

        // Dense schedules, where no quiet point exists. From the next instant, at M_1 (the earliest due), the instances
        // due in it (`lead`) are taken to execute in every one of K instants, the clock of instant k being
        // M_k = min over lead of its (k-1)-th next due; each other instance (`rest`) is not due in instant 1 and then
        // executes in an instant exactly when the instant's reach X_k = M_k + TimeResolution(M_k) passes one more of its
        // dues, so it has run every due up to X_k after instant k (live play's rule, InInstant, for an instance that
        // gains at most one due per instant). A rest whose next due is past X_K takes no part (idle). That holds for
        // every k in 1..K when:
        //  (a) each lead's due is in its instant: due_j(k) - M_k <= TimeResolution;
        //  (b) with a rest that is not idle, the clock is the lead's: M_k <= X_(k-1), which every rest due exceeds;
        //  (c) each rest that is not idle gains at most one due per instant: X_k - X_(k-1) < its period;
        //  (d) no expiry is reached and every due is before the target instant: X_K < limit, BeforeTarget(X_K).
        // The exact dues are linear in k (Deadline rounds them by at most an ulp), so M is concave, due_j - M is convex
        // and the steps of M shrink: (a) holds over 1..K when it holds at 1 and K, (b) and (c) when they hold at the
        // first step, each with a margin of a few ulps for the rounding. A K that passes therefore holds over its whole
        // prefix; the search only commits a K it checked, so it needs no monotone predicate.
        private static bool DenseSkip(List<Running> periodic, double limit, double target, double elapsed, ref double now)
        {
            double m1 = double.PositiveInfinity;
            foreach (var x in periodic) m1 = Math.Min(m1, Due(x, x.Scheduled));
            // A due before the clock is a backlog at that clock: its instants are processed one by one.
            if (!(m1 >= now)) return false;
            double x1 = m1 + GameplayEffectsSystem.TimeResolution(m1);
            var lead = new List<Running>();
            var rest = new List<Running>();
            foreach (var x in periodic) (Due(x, x.Scheduled) <= x1 ? lead : rest).Add(x);
            long room = long.MaxValue;
            foreach (var x in lead) room = Math.Min(room, (long)MaxCount - x.Count);
            if (room < 1) return false;

            double Clock(long k)
            {
                double c = double.PositiveInfinity;
                foreach (var x in lead) c = Math.Min(c, Due(x, x.Scheduled + k - 1));
                return c;
            }

            bool Valid(long k)
            {
                double mk = Clock(k);
                double xk = mk + GameplayEffectsSystem.TimeResolution(mk);
                if (!(xk < limit) || !GameplayEffectsSystem.BeforeTarget(xk, target)) return false;
                double margin = Margin(Math.Max(Math.Abs(m1), Math.Abs(xk)));
                double reach = (m1 >= 0 ? GameplayEffectsSystem.TimeResolution(m1)
                    : mk <= 0 ? GameplayEffectsSystem.TimeResolution(mk) : GameplayEffectsSystem.TimeResolution(0)) - margin;
                // A lone lead sets the clock of each instant: its due is the clock, with no rounding to allow for.
                if (lead.Count > 1)
                    foreach (var x in lead)
                        if (!(Due(x, x.Scheduled) - m1 <= reach) || !(Due(x, x.Scheduled + k - 1) - mk <= reach)) return false;
                if (k >= 2)
                {
                    double step = Clock(2) - m1;
                    double window = (step + margin) * (1 + 1e-15) + margin;
                    foreach (var x in rest)
                    {
                        if (Due(x, x.Scheduled) > xk) continue;   // idle
                        if (!(step <= reach) || !(window < x.Period - margin)) return false;
                    }
                }
                return true;
            }

            if (!Valid(1)) return false;
            // lo passed its check; hi failed or is past the room.
            long lo = 1, hi, span = 1;
            while (true)
            {
                long probe = span >= room - lo ? room : lo + span;
                if (!Valid(probe)) { hi = probe; break; }
                if (probe == room) throw TooManyExecutions(elapsed);
                lo = probe;
                span *= 2;
            }
            while (hi - lo > 1)
            {
                long mid = lo + (hi - lo) / 2;
                if (Valid(mid)) lo = mid; else hi = mid;
            }
            double clock = Clock(lo);
            double reachK = clock + GameplayEffectsSystem.TimeResolution(clock);
            foreach (var x in lead) Commit(x, x.Scheduled + lo, elapsed);
            foreach (var x in rest) Take(x, k => Due(x, k) <= reachK, elapsed);
            now = clock;
            return true;
        }

        // Dense schedules of unequal periods, at any ratio of the periods to the clock's float spacing: no quiet point
        // exists and DenseSkip's margins do not hold. The `leads` are the instances of the least period P. While (1)
        // holds, each lead executes in every instant, so the instants before the event are counted by a lead's
        // schedule: instant j runs its j-th next execution, at a clock no later than that execution's due. Every other
        // instance runs an execution in an instant exactly when its next one is in the instant (InInstant), a map of
        // its count that keeps order: of two states at the same instant, the one behind stays behind or level. So the
        // counts W instants before the end of the batch are bracketed (2), the instants from there are replayed from
        // both ends of the bracket, and where the two replays agree the counts are those of live play. Only then is the
        // batch committed. The cost is the replay, W instants: it does not grow with the length of the batch.
        //
        // (1) Each lead executes in every instant: its next due D is never more than `lag` above the instant's clock,
        // and an instant reaches at least `lag` above its clock. An instant opens at the earliest next due. When that
        // is another instance's, look back to the last instant of the batch that instance sat out: its due was past
        // that instant's reach, which the lead's due of that instant was not. Since then both executed in every
        // instant, n times, the lead once more: D gained (n + 1) P, the other due n periods, each not less than P. With
        // e the rounding of one due (half a spacing: a Deadline is its exact sum rounded), D is under P + 4e above the
        // clock: two dues then, two now. When the other instance has not sat out in the batch (another lead never
        // does), the gap is the one at the start, `ahead` at most, plus 4e. Two forms of the check:
        //  - margin: max(ahead, P) + Margin <= TimeResolution, at any clocks. The margin covers 4e and the rounding
        //    of the reach.
        //  - grid: within one binade every due and every reach is a multiple of the spacing u = 2e, so the gaps are
        //    whole numbers of u. The due that passed a reach passed it by u at least: the gap is at most the multiple
        //    of u under P + 4e - u = P + u, or ahead + 2u; and a reach is its clock plus TimeResolution rounded to a
        //    multiple of u.
        //
        // (2) The bracket before instant j0. The instant before it ran the first lead's execution due at A: it opened no
        // earlier than A - lag, and every due before an instant's clock has run (the batch starts with no due behind
        // the clock, and an instant opens at the earliest next due); it reached no further than an instant at A
        // reaches, so no due past that has run.
        //
        // An instance whose period is so close above P that the replays could not meet in MaxReplay instants must stay
        // idle: the batch ends before an instant reaches its next due. False when (1) cannot be shown or the batch is
        // too short: the loop then processes the instant.
        private static bool LeadSkip(List<Running> periodic, double limit, double target, double now, double elapsed, AdvanceWork work)
        {
            // Every due before the event is then before the target instant, and every clock is at or above 0, where a
            // later clock reaches further.
            if (periodic.Count < 2 || !(now >= 0) || !GameplayEffectsSystem.BeforeTarget(limit, target)) return false;
            double period = double.PositiveInfinity, first = double.PositiveInfinity;
            foreach (var x in periodic)
            {
                period = Math.Min(period, x.Period);
                first = Math.Min(first, Due(x, x.Scheduled));
            }
            // A due before the clock is a backlog at that clock: its instants are processed one by one.
            if (!(first >= now)) return false;
            double resolution = GameplayEffectsSystem.TimeResolution(first);   // the least of the batch: clocks do not decrease
            // A period an instant does not reach: no instance executes in every instant.
            if (!(period < resolution)) return false;

            // The batch ends before an instant could reach the event, or the next due of an instance that must stay idle.
            double ceiling = limit;
            double ahead = 0;
            var leads = new List<Running>();
            var others = new List<Running>();
            foreach (var x in periodic)
            {
                double gain = x.Period - period;
                if (gain == 0)
                {
                    leads.Add(x);
                    ahead = Math.Max(ahead, Due(x, x.Scheduled) - first);
                }
                else if (4 * GameplayEffectsSystem.TimeResolution(limit) / gain <= MaxReplay) others.Add(x);
                else ceiling = Math.Min(ceiling, Due(x, x.Scheduled));
            }
            if (!(Math.Max(ahead, period) < resolution)) return false;
            var lead = leads[0];
            long from = lead.Scheduled;
            long end = LeadEnd(lead, ceiling, elapsed);
            // (1), margin form.
            double lag = double.NaN;
            if (end - from >= MinLeadBatch)
            {
                double top = Due(lead, end - 1);
                lag = Math.Max(ahead, period) + Margin(top + GameplayEffectsSystem.TimeResolution(top));
            }
            if (!(lag <= resolution))
            {
                // (1), grid form: the batch also ends before an instant could reach the top of the binade.
                long bits = BitConverter.DoubleToInt64Bits(first);
                long exponent = bits & 0x7FF0000000000000L;
                if (exponent == 0 || exponent >= 0x7FE0000000000000L) return false;
                double u = BitConverter.Int64BitsToDouble(bits + 1) - first;
                ceiling = Math.Min(ceiling, BitConverter.Int64BitsToDouble(exponent + 0x0010000000000000L));
                end = LeadEnd(lead, ceiling, elapsed);
                // Divisions by u, a power of two, are exact. GridSlack: what a Deadline's sum is off by before rounding.
                double units = Math.Max(ahead / u + 2, Math.Floor(period / u + 1 + GridSlack));
                if (!(units <= Math.Ceiling(resolution / u - 0.5 - GridSlack))) return false;
                lag = units * u;
            }
            long instants = end - from;
            // Under MinLeadBatch instants the loop is as fast.
            if (instants < MinLeadBatch) return false;
            foreach (var x in leads)
                if (x.Scheduled > MaxExactIndex - instants) return false;

            int n = others.Count;
            var lo = new long[n];
            var hi = new long[n];
            var dueLo = new double[n];
            var dueHi = new double[n];
            var dueLead = new double[leads.Count];
            long window = Math.Min(instants, 64);
            while (true)
            {
                long j0 = instants - window;
                if (j0 == 0)
                    for (int i = 0; i < n; i++) lo[i] = hi[i] = others[i].Scheduled;
                else
                {
                    double at = Due(lead, from + j0 - 1);   // the due the instant before j0 ran
                    double below = at - lag;
                    for (int i = 0; i < n; i++)
                    {
                        var x = others[i];
                        lo[i] = Find(x, k => Due(x, k) < below, elapsed);
                        hi[i] = Find(x, k => GameplayEffectsSystem.InInstant(Due(x, k), at, double.PositiveInfinity), elapsed);
                        if (hi[i] >= MaxExactIndex) return false;
                    }
                }
                bool same = true;
                for (int i = 0; i < n; i++)
                {
                    dueLo[i] = Due(others[i], lo[i]);
                    dueHi[i] = Due(others[i], hi[i]);
                    if (lo[i] != hi[i]) same = false;
                }
                for (long j = j0; j < instants; j++)
                {
                    double earliest = double.PositiveInfinity;
                    for (int l = 0; l < dueLead.Length; l++)
                    {
                        dueLead[l] = Due(leads[l], leads[l].Scheduled + j);
                        earliest = Math.Min(earliest, dueLead[l]);
                    }
                    double clock = earliest;
                    for (int i = 0; i < n; i++) clock = Math.Min(clock, dueLo[i]);
                    // Once the replays agree they are live play's: its leads execute here, or (1) does not hold.
                    if (same)
                        for (int l = 0; l < dueLead.Length; l++)
                            if (!GameplayEffectsSystem.InInstant(dueLead[l], clock, target)) return false;
                    for (int i = 0; i < n; i++)
                        if (GameplayEffectsSystem.InInstant(dueLo[i], clock, target)) dueLo[i] = Due(others[i], ++lo[i]);
                    if (same) continue;
                    clock = earliest;
                    for (int i = 0; i < n; i++) clock = Math.Min(clock, dueHi[i]);
                    same = true;
                    for (int i = 0; i < n; i++)
                    {
                        if (GameplayEffectsSystem.InInstant(dueHi[i], clock, target)) dueHi[i] = Due(others[i], ++hi[i]);
                        if (lo[i] != hi[i]) same = false;
                    }
                }
                work.Replayed += window;
                if (same) break;
                if (window < MaxWindow) window = Math.Min(instants, window * 4);
                // The replays do not meet: the batch is cut to this window, replayed next from the counts as they are.
                else instants = window;
            }
            foreach (var x in leads)
            {
                long to = x.Scheduled + instants;
                Take(x, k => k < to, elapsed);
            }
            for (int i = 0; i < n; i++) Commit(others[i], lo[i], elapsed);
            return true;
        }

        // The index of the lead's first execution whose instant could reach `ceiling`, MaxExactIndex at most: the
        // batch takes the executions before it.
        private static long LeadEnd(Running lead, double ceiling, double elapsed) =>
            Find(lead, k => k < MaxExactIndex && !GameplayEffectsSystem.InInstant(ceiling, Due(lead, k), double.PositiveInfinity), elapsed);

        // What the grid form of (1) allows for the error of a Deadline's compensated sum before its rounding, in
        // spacings: far above what the sum leaves, far under one.
        private const double GridSlack = 1e-9;

        // LeadSkip: the instants a replay needs for one instance to settle, at most, or the instance stays idle; the
        // widest window replayed for a bracket; and the batch under which the instants are left to the loop.
        private const long MaxReplay = 1L << 14;
        private const long MaxWindow = 4 * MaxReplay;
        private const long MinLeadBatch = 16;

        // Below this index a schedule's due is its exact sum rounded once: the index is exact in a double.
        private const long MaxExactIndex = 1L << 52;

        // The rounding the checks above allow for, in ulps of the largest clock involved: a Deadline's Value is its exact
        // sum rounded (half an ulp), so the difference of two dues is off by at most one ulp, and an instant's reach
        // M + TimeResolution(M) by half an ulp more (the product 1e-15 * M is exact to far less). Three ulps cover
        // that; TimeResolution is at least 4.5 ulps of the clock, so a reach is never consumed by it.
        private static double Margin(double clock)
        {
            double a = Math.Abs(clock);
            if (a == 0 || double.IsInfinity(a) || double.IsNaN(a)) return 3 * double.Epsilon;
            double next = BitConverter.Int64BitsToDouble(BitConverter.DoubleToInt64Bits(a) + 1);
            return 3 * (next - a);
        }

        // Counts the executions of x from its next one while `due` holds of their index, doubling then bisecting:
        // bounded whatever the ratio of the period to the clock. Each caller's `due` compares one instance's dues,
        // which never decrease with the index, against fixed bounds, so it is monotone.
        private static void Take(Running x, Func<long, bool> due, double elapsed) => Commit(x, Find(x, due, elapsed), elapsed);

        // The index of x's first execution from its next one for which `due` fails.
        private static long Find(Running x, Func<long, bool> due, double elapsed)
        {
            long from = x.Scheduled;
            if (!due(from)) return from;
            // At most `room` executions fit the count: the probe stops at index from + room, whose being due refuses.
            long max = from + ((long)MaxCount - x.Count);
            long lo = from, hi, step = 1;
            while (true)
            {
                long probe = step >= max - lo ? max : lo + step;
                if (!due(probe)) { hi = probe; break; }
                if (probe == max) throw TooManyExecutions(elapsed);
                lo = probe;
                step *= 2;
            }
            while (hi - lo > 1)
            {
                long mid = lo + (hi - lo) / 2;
                if (due(mid)) lo = mid; else hi = mid;
            }
            return hi;
        }

        // Lists x's executions up to index `hi` (excluded).
        private static void Commit(Running x, long hi, double elapsed)
        {
            long from = x.Scheduled;
            if (hi == from) return;
            if (x.Count == 0) x.FirstAt = x.NextExecutionAt;
            x.Count += hi - from;
            x.Scheduled = hi;
        }

        private static double Due(Running x, long scheduled) =>
            ActiveGameplayEffect.ExecutionDueAt(x.Start, x.FirstExecutionAt, scheduled, x.Period);

        // The waiting record of that effect with the lowest QueueIndex left in the snapshot.
        private static Slot FirstWaiting(List<Slot> slots, GameplayEffectDefinition effect)
        {
            Slot first = null;
            foreach (var s in slots)
                if (s.Waiting && !s.Removed && s.Record.Effect == effect && (first == null || s.QueueIndex < first.QueueIndex)) first = s;
            return first;
        }

        private static ulong GreatestGrantHandle(GCSnapshot s)
        {
            ulong greatest = 0;
            foreach (var g in s.GrantedAbilities) if (g.Handle.Value > greatest) greatest = g.Handle.Value;
            foreach (var r in s.ActiveEffects)
                if (r.GrantHandles != null) foreach (var h in r.GrantHandles) if (h.Value > greatest) greatest = h.Value;
            return greatest;
        }
    }
}
