using System;
using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Scene;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Offline duration advancement of a lone snapshot (SPEC §14.5): the advanced document has the structure of live
    /// play and the Base Values of the capture, and the executions of the gap are listed, not performed.
    /// </summary>
    [TestFixture]
    public class OfflineAdvanceTests
    {
        // The game data's effect lookup for an advance (§14.5): these documents list no ExpirationEffects.
        private static bool NoData(string name) => false;

        private readonly List<Object> _spawned = new List<Object>();
        private readonly List<LoadedScene> _scenes = new List<LoadedScene>();

        [TearDown]
        public void TearDown()
        {
            foreach (var s in _scenes)
            {
                // An unload keeps the instances of no placement (§18.3): the test owns them.
                var left = new List<UgasController>(s.Instances);
                s.Unload();
                foreach (var gc in left) if (gc != null) Object.DestroyImmediate(gc.gameObject);
            }
            _scenes.Clear();
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController Controller()
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Health", DefaultBaseValue = 100f, Category = AttributeCategory.Statistic },
                new AttributeDefinition { Name = "Armor", DefaultBaseValue = 0f, Category = AttributeCategory.Statistic },
            });
            var go = new GameObject("gc");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            return gc;
        }

        private GameplayEffectDefinition Effect(string name, DurationPolicy policy, float duration, double period, bool onApplication,
            ExecutionPolicy execution, string attribute, float amount)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, policy == DurationPolicy.HasDuration ? MagnitudeDefinition.Scalable(duration) : default,
                period > 0 ? new PeriodDefinition { Period = period, ExecuteOnApplication = onApplication } : default,
                execution, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(amount) } },
                null, null, null);
            return e;
        }

        [Test]
        public void ExecutionsOfTheGap_AreListed_NotPerformed()
        {
            var gc = Controller();
            var poison = Effect("Poison", DurationPolicy.HasDuration, 10f, 1f, false, ExecutionPolicy.RunInParallel, "Health", -5f);
            gc.ApplyEffect(poison, 1);
            gc.Tick(2.5f);
            var saved = gc.CaptureSnapshot();
            Assert.That(saved.Attributes.Find(a => a.Name == "Health").CurrentValue, Is.EqualTo(90f), "a capture writes the CurrentValue copy");

            var advanced = OfflineAdvance.Advance(saved, 5, 1600, out var missedEvents, NoData); var missed = missedEvents.Executions;

            Assert.That(missed, Has.Count.EqualTo(1));
            Assert.That(missed[0].FirstAt, Is.EqualTo(0.5).Within(1e-9));
            Assert.That(missed[0].Count, Is.EqualTo(5));
            Assert.That(missed[0].OnApplication, Is.False);
            Assert.That(missed[0].Owner, Is.EqualTo(saved.OwnerActorId));
            var r = advanced.ActiveEffects[0];
            Assert.That(r.RemainingDuration, Is.EqualTo(2.5).Within(1e-9));
            Assert.That(r.PeriodElapsed, Is.EqualTo(0.5).Within(1e-9));
            Assert.That(r.ExecutionCount, Is.EqualTo(2), "no listed execution is counted");
            Assert.That(advanced.Attributes.Find(a => a.Name == "Health").BaseValue, Is.EqualTo(90f), "Base Values are those of the capture");
            Assert.That(advanced.Attributes.Find(a => a.Name == "Health").CurrentValue, Is.EqualTo(90f), "no record ended or started: the copy stays");
            Assert.That(advanced.CaptureTimestamp, Is.EqualTo(1600));
            Assert.That(saved.ActiveEffects[0].RemainingDuration, Is.EqualTo(7.5).Within(1e-9), "the source document is not changed");
        }

        [TestCase(7f)]
        [TestCase(1000000f)]
        public void LivePlay_AndTheAdvance_CountTheSameExecutions_NearAnExpiry(float gap)
        {
            // The last execution falls 3e-10 after the expiry: one clock-only resolution (§9.3 rule 7), at the clock of
            // the expiry, must decide it the same way live and in the advance, however long the gap (#118).
            var gc = Controller();
            var burn = Effect("Burn", DurationPolicy.HasDuration, 3f, 1.0000000001, false, ExecutionPolicy.RunInSequence, "Health", -5f);
            gc.ApplyEffect(burn, 1);
            gc.ApplyEffect(burn, 1);
            var saved = gc.CaptureSnapshot();

            OfflineAdvance.Advance(saved, gap, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            long advanced = 0;
            foreach (var m in missed) advanced += m.Count;

            var live = Controller();
            live.RestoreSnapshot(saved);
            float before = live.GetBaseValue("Health");
            live.Tick(gap);
            long executed = (long)Math.Round((before - live.GetBaseValue("Health")) / 5f);

            Assert.That(executed, Is.EqualTo(advanced));
        }

        [Test]
        public void LivePlay_AndTheAdvance_PromoteQueuesInTheSameOrder_AfterALongChain()
        {
            // A 151-record chain of 0.2 ends where the exact sum, 30.2, rounds; its 151st record starts at 30, the
            // instant the other queue's second record starts: both start in one instant, the older queue first.
            var gc = Controller();
            var shortQueue = Effect("Short", DurationPolicy.HasDuration, 0.2f, 0.2, true, ExecutionPolicy.RunInSequence, "Health", -1f);
            var longQueue = Effect("Long", DurationPolicy.HasDuration, 30f, 30.0, true, ExecutionPolicy.RunInSequence, "Armor", 1f);
            shortQueue.name = "Short";
            longQueue.name = "Long";
            gc.ApplyEffect(longQueue, 1);
            gc.ApplyEffect(longQueue, 1);
            for (int i = 0; i < 151; i++) gc.ApplyEffect(shortQueue, 1);
            var saved = gc.CaptureSnapshot();

            OfflineAdvance.Advance(saved, 1000000f, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            var advanced = new List<string>();
            foreach (var m in missed) if (m.OnApplication) advanced.Add(m.Record.Effect.name);

            var live = Controller();
            live.RestoreSnapshot(saved);
            var started = new List<string>();
            live.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Applied) started.Add(e.EffectName); };
            live.Tick(1000000f);

            Assert.That(advanced, Is.EqualTo(started));
        }

        [Test]
        public void LivePlay_AndTheAdvance_CountExecutions_AgainstTheInstantAnExpiryIsProcessedIn()
        {
            // B's expiry opens an instant that holds A's second expiry but not A's last execution: live play performs
            // one execution of A, and the advance lists one.
            var gc = Controller();
            var b = Effect("B", DurationPolicy.HasDuration, 2f, 0, false, ExecutionPolicy.RunInParallel, "Armor", 1f);
            var a = Effect("A", DurationPolicy.HasDuration, 1f, 1.0000000000000007, false, ExecutionPolicy.RunInSequence, "Health", -5f);
            gc.ApplyEffect(b, 1);
            gc.Tick(1e-15f);
            gc.ApplyEffect(a, 1);
            gc.ApplyEffect(a, 1);
            var saved = gc.CaptureSnapshot();

            OfflineAdvance.Advance(saved, 3, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            long advanced = 0;
            foreach (var m in missed) advanced += m.Count;

            var live = Controller();
            live.RestoreSnapshot(saved);
            float before = live.GetBaseValue("Health");
            live.Tick(3f);
            long executed = (long)Math.Round((before - live.GetBaseValue("Health")) / 5f);

            Assert.That(advanced, Is.EqualTo(executed));
        }

        [Test]
        public void LivePlay_AndTheAdvance_GroupAClusterOfExecutions_IntoTheSameInstants()
        {
            // Eight deadlines 4u apart chain instants of two executions each; the last one reaches the successor's
            // expiry together with its execution. Skipping part of the chain would shift the instants and let the
            // expiry suppress that execution.
            double u = Math.Pow(2, -52);
            var gc = Controller();
            for (int i = 0; i < 8; i++)
                gc.ApplyEffect(Effect("I" + i, DurationPolicy.Infinite, 0f, 1 + 4 * i * u, false, ExecutionPolicy.RunInParallel, "Health", -1f), 1);
            var seq = Effect("S", DurationPolicy.HasDuration, 0.5f, 0.5 + 4 * u, false, ExecutionPolicy.RunInSequence, "Armor", 1f);
            gc.ApplyEffect(seq, 1);
            gc.ApplyEffect(seq, 1);
            var saved = gc.CaptureSnapshot();
            for (int i = 0; i < saved.ActiveEffects.Count; i++)
            {
                var r = saved.ActiveEffects[i];
                if (r.Effect != seq) continue;
                r.RemainingDuration = r.ExecutionPolicyState.Value.QueueIndex == 0 ? 0.5 + 30 * u : 0.5;
                saved.ActiveEffects[i] = r;
            }

            OfflineAdvance.Advance(saved, 1.1f, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            long advanced = 0;
            foreach (var m in missed) if (m.Record.Effect == seq) advanced += m.Count;

            var live = Controller();
            live.RestoreSnapshot(saved);
            live.Tick(1.1f);
            long executed = (long)Math.Round(live.GetBaseValue("Armor"));

            Assert.That(advanced, Is.EqualTo(executed));
        }

        [TestCase(1e-24)]
        [TestCase(1e-22)]
        [TestCase(1e-15)]
        public void APeriodAtOrBelowTheTimeResolution_IsRefusedQuickly(double period)
        {
            // Live play cannot apply such an effect (§9.1 test 6) or capture such a record (§14.2). The record is
            // outside the window of the gap's start clock 0 (§14.3.3): the advance refuses the document at once
            // (clock-mismatch, §14.5) instead of counting executions it cannot tell apart.
            var gc = Controller();
            var slow = Effect("Slow", DurationPolicy.Infinite, 0f, 1.0, false, ExecutionPolicy.RunInParallel, "Health", -1f);
            gc.ApplyEffect(slow, 1);
            var saved = gc.CaptureSnapshot();
            var r = saved.ActiveEffects[0];
            r.Effect = Effect("Fast", DurationPolicy.Infinite, 0f, period, false, ExecutionPolicy.RunInParallel, "Health", -1f);
            r.PeriodElapsed = 0;
            saved.ActiveEffects[0] = r;

            var watch = System.Diagnostics.Stopwatch.StartNew();
            var refusal = Assert.Throws<SnapshotRefusedException>(() => OfflineAdvance.Advance(saved, 1e-6, null, out _, NoData));

            Assert.That(watch.Elapsed.TotalSeconds, Is.LessThan(2));
            Assert.That(refusal.Reason, Is.EqualTo("clock-mismatch"));
        }

        [Test]
        public void APeriodJustAboveTheTimeResolution_AdvancesAsLivePlayRunsIt()
        {
            // The resolution below clock 1 is 1e-15 (§9.3 rule 7): live play applies and captures this record, and the
            // advance lists what live play performs.
            var gc = Controller();
            var fast = Effect("Fast", DurationPolicy.Infinite, 0f, 1.25e-15, false, ExecutionPolicy.RunInParallel, "Health", -1f);
            gc.ApplyEffect(fast, 1);
            var saved = gc.CaptureSnapshot();
            double gap = 1e-14; // what Tick(1e-14f) advances the clock by (GameplayEffectsSystem.ToTime)

            OfflineAdvance.Advance(saved, gap, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            long advanced = 0;
            foreach (var m in missed) advanced += m.Count;

            var live = Controller();
            live.RestoreSnapshot(saved);
            float before = live.GetBaseValue("Health");
            live.Tick(1e-14f);
            live.CaptureSnapshot();
            long executed = (long)Math.Round(before - live.GetBaseValue("Health"));

            Assert.That(executed, Is.GreaterThan(0));
            Assert.That(advanced, Is.EqualTo(executed));
        }

        private GCSnapshot SharedPhase(int effects)
        {
            var gc = Controller();
            for (int i = 0; i < effects; i++)
                gc.ApplyEffect(Effect("R" + i, DurationPolicy.Infinite, 0f, 1.0 / 60, false, ExecutionPolicy.RunInParallel, "Health", -1f), 1);
            return gc.CaptureSnapshot();
        }

        [TestCase(2)]
        [TestCase(5)]
        public void PeriodicEffectsSharingAPeriodAndPhase_AdvanceAsLivePlayCounts(int effects)
        {
            var saved = SharedPhase(effects);

            OfflineAdvance.Advance(saved, 60, null, out var missedEvents, NoData); var missed = missedEvents.Executions;

            var live = Controller();
            live.RestoreSnapshot(saved);
            float before = live.GetBaseValue("Health");
            live.Tick(60f);
            live.CaptureSnapshot();
            long executed = (long)Math.Round(before - live.GetBaseValue("Health"));
            long advanced = 0;
            foreach (var m in missed) advanced += m.Count;

            Assert.That(missed, Has.Count.EqualTo(effects));
            Assert.That(advanced, Is.EqualTo(executed));
        }

        [TestCase(2)]
        [TestCase(5)]
        [Timeout(60000)]
        public void PeriodicEffectsSharingAPeriodAndPhase_AdvanceThirtyDaysQuickly(int effects)
        {
            // Each instance's next execution is due with the others': the advance counts them per instance between
            // expiries, not one instant at a time (155 million instants).
            var saved = SharedPhase(effects);

            var watch = System.Diagnostics.Stopwatch.StartNew();
            OfflineAdvance.Advance(saved, 2592000, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            watch.Stop();
            TestContext.Progress.WriteLine($"{effects} effects, 30 days at 60 Hz: {watch.Elapsed.TotalMilliseconds:F1} ms");

            Assert.That(watch.Elapsed.TotalSeconds, Is.LessThan(1));
            Assert.That(missed, Has.Count.EqualTo(effects));
            foreach (var m in missed) Assert.That(m.Count, Is.EqualTo(2592000L * 60));
        }

        // A world of one instance "a" on `clock`, with `effect` applied to it, saved at `time` with no time of its period
        // elapsed; the scene and configuration a load and an advance take.
        private WorldSave SavedWorld(UgasWorld clock, GameplayEffectDefinition effect, double time,
            out LoadedScene scene, out SceneDefinition definition, out GameplayControllerConfig config)
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Health", DefaultBaseValue = 100f, Category = AttributeCategory.Statistic },
                new AttributeDefinition { Name = "Armor", DefaultBaseValue = 0f, Category = AttributeCategory.Statistic },
            });
            config = ScriptableObject.CreateInstance<GameplayControllerConfig>();
            _spawned.Add(config);
            config.SetAttributeSets(new List<AttributeSetDefinition> { set });
            config.Populate(new List<string>(), new List<GameplayControllerConfig.StartingAttribute>(), ControllerReplication.Mixed, "Unit");
            definition = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(definition);
            definition.Populate("Camp", new List<ScenePlacement> { new ScenePlacement { Controller = config, InstanceId = "a", HasPosition = false } },
                new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());
            scene = SceneLoader.Load(definition, new UgasSpatialWorld(), null, (p, gc) => clock.Add(gc));
            _scenes.Add(scene);
            scene.Instance("a").ApplyEffect(effect, 1);
            var save = scene.CaptureWorld();
            save.Time = time;
            var r = save.Instances[0].Snapshot.ActiveEffects[0];
            r.PeriodElapsed = 0;
            save.Instances[0].Snapshot.ActiveEffects[0] = r;
            return save;
        }

        [Test]
        public void ASaveWhoseDeadlinesRoundToOneClock_IsRefusedByTheAdvanceAndTheLoad()
        {
            // At clock 100 a period of 1e-15 is below the clock's spacing, and below the time resolution there: the
            // record is outside the window of the save's Time (§14.3.3), and both the advance (§14.5) and the load
            // refuse it (clock-mismatch, §14.4.1). The record is written over a captured one: live play could not
            // apply the effect (§9.1 test 6).
            var clock = new UgasWorld();
            var slow = Effect("Slow", DurationPolicy.Infinite, 0f, 1.0, false, ExecutionPolicy.RunInParallel, "Armor", 1f);
            var fast = Effect("Fast", DurationPolicy.Infinite, 0f, 1e-15, false, ExecutionPolicy.RunInParallel, "Armor", 1f);
            var save = SavedWorld(clock, slow, 100, out var scene, out var definition, out var config);
            var r = save.Instances[0].Snapshot.ActiveEffects[0];
            r.Effect = fast;
            save.Instances[0].Snapshot.ActiveEffects[0] = r;

            var advance = Assert.Throws<SnapshotRefusedException>(() => OfflineAdvance.Advance(save, 1e-12, null, definition, n => config, out _, NoData));
            Assert.That(advance.Reason, Is.EqualTo("clock-mismatch"));
            var load = Assert.Throws<SnapshotRefusedException>(() => SceneLoader.LoadWorld(save, scene, clock, n => config));
            Assert.That(load.Reason, Is.EqualTo("clock-mismatch"));
        }

        // The least period accepted below clock 1, where the time resolution is 1e-15, with a margin (§9.3 rule 7).
        private const double DensePeriod = 1.25e-15;

        private GCSnapshot Dense(float duration)
        {
            var gc = Controller();
            gc.ApplyEffect(Effect("A", DurationPolicy.Infinite, 0f, DensePeriod, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            gc.ApplyEffect(duration > 0
                ? Effect("B", DurationPolicy.HasDuration, duration, DensePeriod, false, ExecutionPolicy.RunInParallel, "Armor", 1f)
                : Effect("B", DurationPolicy.Infinite, 0f, DensePeriod, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            return gc.CaptureSnapshot();
        }

        [TestCase(0f)]
        [TestCase(5e-12f)]
        [Timeout(60000)]
        public void DenseSchedulesSharingAPeriodAndPhase_AdvanceAsLivePlayCounts(float duration)
        {
            // Every instant holds one execution of each instance, and the next ones are due just past its reach; with
            // an expiry in the gap, the instant it is processed in decides the last execution it allows.
            var saved = Dense(duration);

            OfflineAdvance.Advance(saved, 1e-11, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            long advanced = 0;
            foreach (var m in missed) advanced += m.Count;

            var live = Controller();
            live.RestoreSnapshot(saved);
            float before = live.GetBaseValue("Armor");
            live.Tick(1e-11f);
            live.CaptureSnapshot();
            long executed = (long)Math.Round(live.GetBaseValue("Armor") - before);

            Assert.That(executed, Is.GreaterThan(5000));
            Assert.That(advanced, Is.EqualTo(executed));
        }

        [TestCase(0f)]
        [TestCase(5e-7f)]
        [Timeout(60000)]
        public void DenseSchedulesSharingAPeriodAndPhase_AdvanceQuickly(float duration)
        {
            // Eight hundred million executions of each instance: counted in batches, never one instant at a time.
            var saved = Dense(duration);

            var watch = System.Diagnostics.Stopwatch.StartNew();
            OfflineAdvance.Advance(saved, 1e-6, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            watch.Stop();

            Assert.That(watch.Elapsed.TotalSeconds, Is.LessThan(1));
            Assert.That(missed, Has.Count.EqualTo(2));
            Assert.That(missed[0].Count, Is.InRange(799_999_000L, 800_001_000L));
            if (duration == 0f) Assert.That(missed[1].Count, Is.EqualTo(missed[0].Count));
            else Assert.That(missed[1].Count, Is.InRange(399_999_000L, 400_001_000L));
        }

        [Test]
        [Timeout(60000)]
        public void DenseSchedulesBesideASlowerEffect_AdvanceQuickly()
        {
            // The dense pair runs in rounds while the slower instance, due at 1, waits: hundreds of millions of
            // instants of the pair are counted in batches though the slower one takes no part in their rounds.
            var gc = Controller();
            gc.ApplyEffect(Effect("A", DurationPolicy.Infinite, 0f, DensePeriod, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            gc.ApplyEffect(Effect("B", DurationPolicy.HasDuration, 5e-7f, DensePeriod, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            gc.ApplyEffect(Effect("C", DurationPolicy.Infinite, 0f, 1.0, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            var saved = gc.CaptureSnapshot();

            var watch = System.Diagnostics.Stopwatch.StartNew();
            OfflineAdvance.Advance(saved, 1e-6, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            watch.Stop();

            Assert.That(watch.Elapsed.TotalSeconds, Is.LessThan(1));
            Assert.That(missed, Has.Count.EqualTo(2));
            Assert.That(missed[0].Count, Is.InRange(799_999_000L, 800_001_000L));
            Assert.That(missed[1].Count, Is.InRange(399_999_000L, 400_001_000L));
        }

        [Test]
        public void DenseSchedulesBesideASlowerEffect_AdvanceAsLivePlayCounts()
        {
            // The slower instance's executions fall inside the dense run: each is processed in the instant live play
            // gives it, and the dense rounds resume after it.
            var gc = Controller();
            gc.ApplyEffect(Effect("A", DurationPolicy.Infinite, 0f, DensePeriod, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            gc.ApplyEffect(Effect("B", DurationPolicy.HasDuration, 5e-12f, DensePeriod, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            gc.ApplyEffect(Effect("C", DurationPolicy.Infinite, 0f, 1.37e-12, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            var saved = gc.CaptureSnapshot();

            OfflineAdvance.Advance(saved, 1e-11, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            long advanced = 0;
            foreach (var m in missed) advanced += m.Count;

            var live = Controller();
            live.RestoreSnapshot(saved);
            float before = live.GetBaseValue("Armor");
            live.Tick(1e-11f);
            live.CaptureSnapshot();
            long executed = (long)Math.Round(live.GetBaseValue("Armor") - before);

            Assert.That(executed, Is.GreaterThan(5000));
            Assert.That(advanced, Is.EqualTo(executed));
        }

        private GCSnapshot UnequalDense(float duration)
        {
            var gc = Controller();
            gc.ApplyEffect(Effect("A", DurationPolicy.Infinite, 0f, DensePeriod, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            gc.ApplyEffect(Effect("B", DurationPolicy.HasDuration, duration, 1.1 * DensePeriod, false, ExecutionPolicy.RunInParallel, "Health", -1f), 1);
            return gc.CaptureSnapshot();
        }

        [Test]
        [Timeout(60000)]
        public void DenseSchedulesOfUnequalPeriods_AdvanceAsLivePlayCounts()
        {
            // B keeps step with A for a few instants, then falls behind and runs in the instants its dues reach; its
            // expiry decides its last execution.
            var saved = UnequalDense(5e-12f);

            OfflineAdvance.Advance(saved, 1e-11, null, out var missedEvents, NoData); var missed = missedEvents.Executions;

            var live = Controller();
            live.RestoreSnapshot(saved);
            float armor = live.GetBaseValue("Armor"), health = live.GetBaseValue("Health");
            live.Tick(1e-11f);
            live.CaptureSnapshot();
            long a = (long)Math.Round(live.GetBaseValue("Armor") - armor);
            long b = (long)Math.Round(health - live.GetBaseValue("Health"));

            Assert.That(missed, Has.Count.EqualTo(2));
            Assert.That(b, Is.GreaterThan(3000));
            Assert.That(missed[0].Count, Is.EqualTo(a));
            Assert.That(missed[1].Count, Is.EqualTo(b));
        }

        [Test]
        [Timeout(60000)]
        public void DenseSchedulesOfUnequalPeriods_AdvanceQuickly()
        {
            // Billions of instants with one expiry: counted in a few batches, not one instant at a time.
            var saved = UnequalDense(5e-7f);

            var watch = System.Diagnostics.Stopwatch.StartNew();
            OfflineAdvance.Advance(saved, 1e-6, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            watch.Stop();

            Assert.That(watch.Elapsed.TotalSeconds, Is.LessThan(1));
            Assert.That(missed, Has.Count.EqualTo(2));
            Assert.That(missed[0].Count, Is.InRange(799_999_000L, 800_001_000L));
            Assert.That(missed[1].Count, Is.InRange((long)(5e-7 / (1.1 * DensePeriod)) - 1000, (long)(5e-7 / (1.1 * DensePeriod)) + 1000));
        }

        // A world at clock 100, where the clock's spacing u is 2^-46 and an instant reaches about 7u (the time
        // resolution there, 1e-13): A infinite with a period of 8.75u, B with a period of 10.5u and `remaining` u left;
        // both with no time of their period elapsed, both just above the resolution, so in the window of §14.3.3.
        // Advances the save by `gap` u and runs it live: the executions of A and B each way.
        private void RoundingClock(double remaining, double gap, out List<MissedExecutions> missed, out long a, out long b)
        {
            double u = Math.Pow(2, -46);
            var clock = new UgasWorld();
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Health", DefaultBaseValue = 100000f, Category = AttributeCategory.Statistic },
                new AttributeDefinition { Name = "Armor", DefaultBaseValue = 0f, Category = AttributeCategory.Statistic },
            });
            var config = ScriptableObject.CreateInstance<GameplayControllerConfig>();
            _spawned.Add(config);
            config.SetAttributeSets(new List<AttributeSetDefinition> { set });
            config.Populate(new List<string>(), new List<GameplayControllerConfig.StartingAttribute>(), ControllerReplication.Mixed, "Unit");
            var definition = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(definition);
            definition.Populate("Camp", new List<ScenePlacement> { new ScenePlacement { Controller = config, InstanceId = "a", HasPosition = false } },
                new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());
            var scene = SceneLoader.Load(definition, new UgasSpatialWorld(), null, (p, gc) => clock.Add(gc));
            _scenes.Add(scene);
            scene.Instance("a").ApplyEffect(Effect("A", DurationPolicy.Infinite, 0f, 8.75 * u, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            scene.Instance("a").ApplyEffect(Effect("B", DurationPolicy.HasDuration, 1f, 10.5 * u, false, ExecutionPolicy.RunInParallel, "Health", -1f), 1);
            var save = scene.CaptureWorld();
            save.Time = 100;
            var records = save.Instances[0].Snapshot.ActiveEffects;
            for (int i = 0; i < records.Count; i++)
            {
                var r = records[i];
                r.PeriodElapsed = 0;
                if (r.HasDuration) r.RemainingDuration = remaining * u;
                records[i] = r;
            }

            OfflineAdvance.Advance(save, gap * u, null, definition, n => config, out var events, NoData); missed = events.Executions;

            var live = SceneLoader.LoadWorld(save, scene, clock, n => config);
            _scenes.Add(live);
            var gcLive = live.Instance("a");
            float armor = gcLive.GetBaseValue("Armor"), health = gcLive.GetBaseValue("Health");
            clock.Tick((float)(gap * u));
            live.CaptureWorld();
            a = (long)Math.Round(gcLive.GetBaseValue("Armor") - armor);
            b = (long)Math.Round(health - gcLive.GetBaseValue("Health"));
        }

        [Test]
        [Timeout(60000)]
        public void DeadlinesAndReachesThatRoundApart_AdvanceAsLivePlayRunsThem()
        {
            // Deadlines of 8.75u and 10.5u and their reaches round independently, so whether the next instant holds B
            // is no monotone function of how many instants are skipped. The advance runs what live play runs.
            RoundingClock(294, 700, out var missed, out long a, out long b);

            Assert.That(missed, Has.Count.EqualTo(2));
            Assert.That(b, Is.EqualTo(28), "live play");
            Assert.That(missed[0].Count, Is.EqualTo(a), "A");
            Assert.That(missed[1].Count, Is.EqualTo(b), "B");
        }

        [Test]
        [Timeout(60000)]
        public void DenseSchedulesAboveClockOne_AdvanceAsLivePlayCounts()
        {
            // Thousands of instants where an instant reaches only a few ulps of the clock: the batches the advance takes
            // there group the executions as live play does.
            RoundingClock(21000, 42000, out var missed, out long a, out long b);

            Assert.That(missed, Has.Count.EqualTo(2));
            Assert.That(b, Is.GreaterThan(1500));
            Assert.That(missed[0].Count, Is.EqualTo(a), "A");
            Assert.That(missed[1].Count, Is.EqualTo(b), "B");
        }

        [Test]
        [Timeout(60000)]
        public void DenseSchedulesAboveClockOne_BesideASlowerEffect_AdvanceQuickly()
        {
            // A and B share a period of 2.5e-14, just above the time resolution at the gap's end, clock 20 (2e-14), so
            // the runs stay in the window of §14.3.3; C runs once a second. Eight hundred trillion instants, counted in
            // batches between C's executions and B's expiry.
            var gc = Controller();
            gc.ApplyEffect(Effect("A", DurationPolicy.Infinite, 0f, 2.5e-14, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            gc.ApplyEffect(Effect("B", DurationPolicy.HasDuration, 10f, 2.5e-14, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            gc.ApplyEffect(Effect("C", DurationPolicy.Infinite, 0f, 1.0, false, ExecutionPolicy.RunInParallel, "Health", -1f), 1);
            var saved = gc.CaptureSnapshot();

            var watch = System.Diagnostics.Stopwatch.StartNew();
            OfflineAdvance.Advance(saved, 20, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            watch.Stop();

            Assert.That(watch.Elapsed.TotalSeconds, Is.LessThan(1));
            Assert.That(missed, Has.Count.EqualTo(3));
            Assert.That((double)missed[0].Count, Is.EqualTo(8e14).Within(8e5));
            Assert.That((double)missed[1].Count, Is.EqualTo(4e14).Within(4e5));
            Assert.That(missed[2].Count, Is.EqualTo(20));
        }

        [Test]
        public void ARunPastTheWindowOfItsEndClock_IsRefused()
        {
            // A period of 1e-15 is accepted at clock 0 but not at clock 3000, where the resolution is 3e-12: a run to
            // there is outside the window of its end clock, and the advance refuses the document (clock-mismatch,
            // §14.5) before it counts anything. (Within the window an instance's count stays below about 1e15, far
            // under the 2^62 a count holds.)
            var gc = Controller();
            gc.ApplyEffect(Effect("Fast", DurationPolicy.HasDuration, 3000f, 1.25e-15, false, ExecutionPolicy.RunInParallel, "Armor", 1f), 1);
            var saved = gc.CaptureSnapshot();

            var watch = System.Diagnostics.Stopwatch.StartNew();
            var e = Assert.Throws<SnapshotRefusedException>(() => OfflineAdvance.Advance(saved, 4000, null, out _, NoData));
            Assert.That(e.Reason, Is.EqualTo("clock-mismatch"));
            Assert.That(watch.Elapsed.TotalSeconds, Is.LessThan(1));
        }

        [Test]
        public void AWaitingRecord_StartsWhenItsPredecessorExpires_AndExecutesOnApplication()
        {
            var gc = Controller();
            var burn = Effect("Burn", DurationPolicy.HasDuration, 3f, 1f, true, ExecutionPolicy.RunInSequence, "Health", -5f);
            gc.ApplyEffect(burn, 1);
            gc.ApplyEffect(burn, 1);
            gc.Tick(1f);
            var saved = gc.CaptureSnapshot();

            var advanced = OfflineAdvance.Advance(saved, 3, null, out var missedEvents, NoData); var missed = missedEvents.Executions;

            Assert.That(missed, Has.Count.EqualTo(2));
            Assert.That(missed[0].FirstAt, Is.EqualTo(1).Within(1e-9));
            Assert.That(missed[0].Count, Is.EqualTo(2));
            Assert.That(missed[1].FirstAt, Is.EqualTo(2).Within(1e-9));
            Assert.That(missed[1].Count, Is.EqualTo(2));
            Assert.That(missed[1].OnApplication, Is.True);
            Assert.That(advanced.ActiveEffects, Has.Count.EqualTo(1));
            var r = advanced.ActiveEffects[0];
            Assert.That(r.ExecutionPolicyState?.QueueIndex, Is.EqualTo(0));
            Assert.That(r.RemainingDuration, Is.EqualTo(2).Within(1e-9));
            Assert.That(r.PeriodElapsed, Is.EqualTo(0).Within(1e-9), "an execution was due at the end of the gap");
            Assert.That(advanced.Attributes.TrueForAll(a => a.CurrentValue == null), "a record ended: every copy is removed");
            Assert.That(advanced.CaptureTimestamp, Is.Null);

            // The advanced document loads, and the next execution is a whole period later.
            gc.RestoreSnapshot(advanced);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(90f));
            gc.Tick(0.5f);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(90f));
            gc.Tick(1f);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(85f));
        }

        [Test]
        public void AnInfinitePeriodicEffect_OverThirtyDays_IsOneEntry()
        {
            var gc = Controller();
            var regen = Effect("Regen", DurationPolicy.Infinite, 0f, 1f, false, ExecutionPolicy.RunInParallel, "Health", 1f);
            gc.ApplyEffect(regen, 1);
            gc.Tick(0.5f);
            var advanced = OfflineAdvance.Advance(gc.CaptureSnapshot(), 2592000, null, out var missedEvents, NoData); var missed = missedEvents.Executions;
            Assert.That(missed, Has.Count.EqualTo(1));
            Assert.That(missed[0].Count, Is.EqualTo(2592000));
            Assert.That(advanced.ActiveEffects[0].PeriodElapsed, Is.EqualTo(0.5).Within(1e-6));
        }

        [Test]
        public void AnAdvanceByZero_ChangesNothing()
        {
            var gc = Controller();
            var shield = Effect("Shield", DurationPolicy.HasDuration, 3f, 0f, false, ExecutionPolicy.RunInParallel, "Armor", 20f);
            gc.ApplyEffect(shield, 1);
            var saved = gc.CaptureSnapshot();
            saved.CaptureTimestamp = 1000;
            var same = OfflineAdvance.Advance(saved, 0, 2000, out var missedEvents, NoData); var missed = missedEvents.Executions;
            Assert.That(missed, Is.Empty);
            Assert.That(same.CaptureTimestamp, Is.EqualTo(1000));
            Assert.That(same.ActiveEffects[0].RemainingDuration, Is.EqualTo(3).Within(1e-9));
            Assert.That(same.Attributes.Find(a => a.Name == "Armor").CurrentValue, Is.EqualTo(20f));
        }

        [Test]
        public void ANegativeOrInfiniteElapsed_IsRefused()
        {
            var gc = Controller();
            var saved = gc.CaptureSnapshot();
            Assert.Throws<ArgumentOutOfRangeException>(() => OfflineAdvance.Advance(saved, -1, null, out _, NoData));
            Assert.Throws<ArgumentOutOfRangeException>(() => OfflineAdvance.Advance(saved, double.PositiveInfinity, null, out _, NoData));
            Assert.Throws<ArgumentOutOfRangeException>(() => OfflineAdvance.Advance(saved, double.NaN, null, out _, NoData));
        }

        [Test]
        public void AnInvalidDocument_IsRefusedAsALoadRefusesIt()
        {
            var gc = Controller();
            var shield = Effect("Shield", DurationPolicy.HasDuration, 3f, 0f, false, ExecutionPolicy.RunInParallel, "Armor", 20f);
            gc.ApplyEffect(shield, 1);
            var saved = gc.CaptureSnapshot();
            var r = saved.ActiveEffects[0];
            r.HasDuration = false;
            saved.ActiveEffects[0] = r;
            var e = Assert.Throws<SnapshotRefusedException>(() => OfflineAdvance.Advance(saved, 1, null, out _, NoData));
            Assert.That(e.Reason, Is.EqualTo("content-mismatch"));
        }

        [Test]
        public void AGapOfMoreExecutionsThanACountHolds_IsRefused()
        {
            var gc = Controller();
            var regen = Effect("Regen", DurationPolicy.Infinite, 0f, 1f, false, ExecutionPolicy.RunInParallel, "Health", 1f);
            gc.ApplyEffect(regen, 1);
            // The resolution at 1e19 is 1e4, not below the Period: the run's end clock is outside the window, and the
            // document is refused before any count is taken (clock-mismatch, §14.5).
            var e = Assert.Throws<SnapshotRefusedException>(() => OfflineAdvance.Advance(gc.CaptureSnapshot(), 1e19, null, out _, NoData));
            Assert.That(e.Reason, Is.EqualTo("clock-mismatch"));
        }

        [Test]
        public void APromotionWithNoGrantHandleLeft_IsRefused_NotWrapped()
        {
            var gc = Controller();
            var strike = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(strike);
            strike.Populate("Strike", default, new List<AbilityTaskDefinition>(), null, null);
            var seq = Effect("Seq", DurationPolicy.HasDuration, 1f, 0f, false, ExecutionPolicy.RunInSequence, "Armor", 1f);
            seq.SetGrantedAbilities(new List<EffectAbilityGrant> { new EffectAbilityGrant { Ability = strike } });
            for (int i = 0; i < 4; i++) gc.ApplyEffect(seq, 1);
            var saved = gc.CaptureSnapshot();
            saved.LastGrantHandle = ulong.MaxValue - 2;

            var e = Assert.Throws<SnapshotRefusedException>(() => OfflineAdvance.Advance(saved, 3, null, out _, NoData));
            Assert.That(e.Reason, Is.EqualTo("malformed"));
        }

        [Test]
        public void AVersion1Record_IsTimedAsARestoreTimesIt()
        {
            var gc = Controller();
            var shield = Effect("Shield", DurationPolicy.HasDuration, 3f, 0f, false, ExecutionPolicy.RunInParallel, "Armor", 20f);
            gc.ApplyEffect(shield, 1);
            var saved = gc.CaptureSnapshot();
            saved.Version = 1;
            var r = saved.ActiveEffects[0];
            r.RemainingDuration = 0.1f; // a v1 float, widened
            r.Stacks = 1;
            saved.ActiveEffects[0] = r;

            var advanced = OfflineAdvance.Advance(saved, 0.1, null, out _, NoData);

            Assert.That(advanced.ActiveEffects, Is.Empty, "a restore of 0.1f run for 0.1 expires it at that boundary");
        }

        [Test]
        public void AnAdvancedVersion1Snapshot_IsWrittenInTheCurrentVersion()
        {
            var gc = Controller();
            var regen = Effect("Regen", DurationPolicy.Infinite, 0f, 1f, false, ExecutionPolicy.RunInParallel, "Health", 1f);
            gc.ApplyEffect(regen, 1);
            var saved = gc.CaptureSnapshot();
            saved.Version = 1;
            var r = saved.ActiveEffects[0];
            r.PeriodElapsed = 0;
            r.Stacks = 2;
            r.InstanceCount = 0;
            saved.ActiveEffects[0] = r;

            var advanced = OfflineAdvance.Advance(saved, 0.99999999, null, out var missedEvents, NoData); var missed = missedEvents.Executions;

            Assert.That(missed, Is.Empty);
            Assert.That(advanced.Version, Is.EqualTo(GCSnapshot.CurrentVersion), "a capture writes the current version");
            Assert.That(advanced.ActiveEffects[0].InstanceCount, Is.EqualTo(2), "v1 Stacks migrate as a restore migrates them");
            Assert.That(advanced.ActiveEffects[0].PeriodElapsed, Is.EqualTo(0.99999999).Within(1e-12));
            // Read again, the double phase is kept: no execution is due at once.
            OfflineAdvance.Advance(advanced, 1e-12, null, out var againEvents, NoData); var again = againEvents.Executions;
            Assert.That(again, Is.Empty, "the phase is not rounded through a float");
        }

        [Test]
        public void AnAdvancedVersion1SequenceRecord_GetsItsExecutionPolicyState_AndLoads()
        {
            var gc = Controller();
            var seq = Effect("Seq", DurationPolicy.HasDuration, 5f, 0f, false, ExecutionPolicy.RunInSequence, "Armor", 1f);
            gc.ApplyEffect(seq, 1);
            var saved = gc.CaptureSnapshot();
            saved.Version = 1;
            var r = saved.ActiveEffects[0];
            r.ExecutionPolicyState = null; // v1 predates §14.3.4
            r.Stacks = 1;
            saved.ActiveEffects[0] = r;

            var advanced = OfflineAdvance.Advance(saved, 1, null, out _, NoData);

            Assert.That(advanced.ActiveEffects[0].ExecutionPolicyState?.QueueIndex, Is.EqualTo(0));
            Assert.DoesNotThrow(() => OfflineAdvance.Advance(advanced, 1, null, out _, NoData));
            Assert.DoesNotThrow(() => Controller().RestoreSnapshot(advanced));
        }

        [Test]
        public void Version1RecordsWithoutHandles_TakeTheHandlesARestoreGives_BeforeTheGap()
        {
            var gc = Controller();
            var seq = Effect("Seq", DurationPolicy.HasDuration, 5f, 0f, false, ExecutionPolicy.RunInSequence, "Armor", 1f);
            gc.ApplyEffect(seq, 1);
            gc.ApplyEffect(seq, 1);
            var saved = gc.CaptureSnapshot();
            saved.Version = 1;
            saved.LastEffectHandle = 0;
            for (int i = 0; i < saved.ActiveEffects.Count; i++)
            {
                var r = saved.ActiveEffects[i];
                r.Handle = 0;
                r.Stacks = 1;
                saved.ActiveEffects[i] = r;
            }

            var advanced = OfflineAdvance.Advance(saved, 5, null, out _, NoData);

            Assert.That(advanced.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(advanced.ActiveEffects[0].Handle, Is.EqualTo(2), "the successor keeps the handle a restore gives it");
            Assert.That(advanced.LastEffectHandle, Is.EqualTo(2));
        }

        [Test]
        public void CurrentVersionRecordsWithoutHandles_TakeTheHandlesARestoreGives_BeforeTheGap()
        {
            var gc = Controller();
            var seq = Effect("Seq", DurationPolicy.HasDuration, 5f, 0f, false, ExecutionPolicy.RunInSequence, "Armor", 1f);
            gc.ApplyEffect(seq, 1);
            gc.ApplyEffect(seq, 1);
            var saved = gc.CaptureSnapshot();
            saved.LastEffectHandle = 0;
            for (int i = 0; i < saved.ActiveEffects.Count; i++)
            {
                var r = saved.ActiveEffects[i];
                r.Handle = 0;
                saved.ActiveEffects[i] = r;
            }

            var advanced = OfflineAdvance.Advance(saved, 5, null, out _, NoData);

            Assert.That(advanced.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(advanced.ActiveEffects[0].Handle, Is.EqualTo(2), "the successor keeps the handle a restore gives it");
            Assert.That(advanced.LastEffectHandle, Is.EqualTo(2));
        }

        [Test]
        public void StandaloneGrantsWithoutHandles_TakeTheHandlesARestoreGives_BeforeAPromotion()
        {
            var gc = Controller();
            var strike = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(strike);
            strike.Populate("Strike", default, new List<AbilityTaskDefinition>(), null, null);
            var dash = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(dash);
            dash.Populate("Dash", default, new List<AbilityTaskDefinition>(), null, null);
            var seq = Effect("Seq", DurationPolicy.HasDuration, 1f, 0f, false, ExecutionPolicy.RunInSequence, "Armor", 1f);
            seq.SetGrantedAbilities(new List<EffectAbilityGrant> { new EffectAbilityGrant { Ability = strike } });
            gc.ApplyEffect(seq, 1);
            gc.ApplyEffect(seq, 1);
            gc.GrantAbility(dash);
            var saved = gc.CaptureSnapshot();
            Assert.That(saved.GrantedAbilities.Count, Is.EqualTo(1));
            var g = saved.GrantedAbilities[0];
            g.Handle = AbilitySpecHandle.Invalid; // an older record
            saved.GrantedAbilities[0] = g;
            saved.LastGrantHandle = 1;            // the head holds grant 1

            var advanced = OfflineAdvance.Advance(saved, 1, null, out _, NoData);

            Assert.That(advanced.GrantedAbilities[0].Handle.Value, Is.EqualTo(2UL), "a restore grants it above the sequence first");
            Assert.That(advanced.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(advanced.ActiveEffects[0].GrantHandles[0].Value, Is.EqualTo(3UL), "the promotion grants above it");
            Assert.That(advanced.LastGrantHandle, Is.EqualTo(3UL));
        }

        [Test]
        public void ExhaustedHandleSequences_AreRefusedAsTheLoadRefusesThem()
        {
            var saved = Controller().CaptureSnapshot();
            saved.LastEffectHandle = int.MaxValue;
            var e = Assert.Throws<SnapshotRefusedException>(() => OfflineAdvance.Advance(saved, 1, null, out _, NoData));
            Assert.That(e.Reason, Is.EqualTo("malformed"));

            saved = Controller().CaptureSnapshot();
            saved.LastGrantHandle = ulong.MaxValue;
            e = Assert.Throws<SnapshotRefusedException>(() => OfflineAdvance.Advance(saved, 1, null, out _, NoData));
            Assert.That(e.Reason, Is.EqualTo("malformed"));
        }

        [Test]
        public void APromotionWithNoActivationOrderLeft_IsACallerError_NotWrapped()
        {
            var gc = Controller();
            var seq = Effect("Seq", DurationPolicy.HasDuration, 1f, 0f, false, ExecutionPolicy.RunInSequence, "Armor", 1f);
            var aura = Effect("Aura", DurationPolicy.Infinite, 0f, 0f, false, ExecutionPolicy.RunInParallel, "Armor", 1f);
            gc.ApplyEffect(seq, 1);
            gc.ApplyEffect(seq, 1);
            gc.ApplyEffect(aura, 1);
            var saved = gc.CaptureSnapshot();
            long order = long.MaxValue - 1;
            for (int i = 0; i < saved.ActiveEffects.Count; i++)
            {
                var r = saved.ActiveEffects[i];
                bool waiting = r.ExecutionPolicyState.HasValue && r.ExecutionPolicyState.Value.QueueIndex > 0;
                r.ActivationOrder = waiting ? (long?)null : order++;
                saved.ActiveEffects[i] = r;
            }

            var e = Assert.Throws<ArgumentException>(() => OfflineAdvance.Advance(saved, 1, null, out _, NoData));
            Assert.That(e, Is.Not.InstanceOf<SnapshotRefusedException>());
        }

        [Test]
        public void TwoRecordsOfOneDocument_CompareTimesAtTheSameResolution()
        {
            var gc = Controller();
            // Both end at 10. The periodic one has a long Period; the other is 1e-6 from its expiry at the end of the gap.
            var slow = Effect("Slow", DurationPolicy.HasDuration, 10f, 10000f, false, ExecutionPolicy.RunInParallel, "Health", -1f);
            var shield = Effect("Shield", DurationPolicy.HasDuration, 10f, 0f, false, ExecutionPolicy.RunInParallel, "Armor", 20f);
            gc.ApplyEffect(slow, 1);
            gc.ApplyEffect(shield, 1);

            var advanced = OfflineAdvance.Advance(gc.CaptureSnapshot(), 10 - 1e-6, null, out _, NoData);

            Assert.That(advanced.ActiveEffects, Has.Count.EqualTo(2), "neither ends before its expiry: both compare at the resolution of the same clock");
            foreach (var x in advanced.ActiveEffects) Assert.That(x.RemainingDuration, Is.EqualTo(1e-6).Within(1e-9));
            var ended = OfflineAdvance.Advance(gc.CaptureSnapshot(), 10, null, out _, NoData);
            Assert.That(ended.ActiveEffects, Is.Empty, "both end at their expiry");
        }
    }
}