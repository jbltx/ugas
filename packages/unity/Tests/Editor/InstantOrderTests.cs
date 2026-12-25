using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §9.3 instant ordering on the absolute effects clock: applications and removals made at an instant
    /// come before that instant's executions and expiries, the schedule is anchored on activation, the
    /// result does not depend on the tick size, and snapshots carry relative timing (§14.3) restored onto the
    /// restoring controller's own clock.
    /// </summary>
    [TestFixture]
    public class InstantOrderTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController NewController()
        {
            var go = new GameObject("UGAS Instant Order");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Vitals", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "MaxHealth", DefaultBaseValue = 100f },
                new AttributeDefinition { Name = "Health", DefaultBaseValue = 100f,
                    Min = AttributeBound.FromLiteral(0f), Max = AttributeBound.FromReference("MaxHealth") },
            });
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            gc.RecalculateAttributes();
            return gc;
        }

        private GameplayEffectDefinition Effect(string name, DurationPolicy policy, string attribute, float magnitude,
            float duration = 0f, double period = 0.0, bool executeOnApplication = false,
            ExecutionPolicy executionPolicy = ExecutionPolicy.RunInParallel, ModifierOp op = ModifierOp.Add)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, MagnitudeDefinition.Scalable(duration),
                new PeriodDefinition { Period = period, ExecuteOnApplication = executeOnApplication },
                executionPolicy, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = attribute, Operation = op, Magnitude = MagnitudeDefinition.Scalable(magnitude) },
                },
                null, null, null);
            return e;
        }

        // B09 through the frame path (UgasController.Tick, which Update calls): the frame's Tick lands on
        // the buff's expiry, then later in the same frame an Instant heal is applied. The expiry is still
        // pending, so the heal is made under the buff.
        [Test]
        public void InstantWrite_AfterTheFrameTick_AtABuffsExpiry_IsMadeUnderTheBuff()
        {
            var gc = NewController();
            gc.ApplyEffect(Effect("Vigor", DurationPolicy.HasDuration, "MaxHealth", 50f, duration: 5f));
            for (int i = 0; i < 5; i++) gc.Tick(1f); // frames end exactly at t = 5

            gc.ApplyEffect(Effect("Heal", DurationPolicy.Instant, "Health", 30f));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(130f), "clamped under MaxHealth 150");

            gc.Tick(1f); // the next frame closes t = 5 first: Vigor expires
            Assert.That(gc.GetCurrentValue("MaxHealth"), Is.EqualTo(100f));
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(100f));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(130f));
        }

        // §9.3 rule 6 (P14 shape): an effect removed at the instant of an execution does not execute at it.
        [Test]
        public void Removal_AtAPendingExecution_PreventsIt()
        {
            var gc = NewController();
            var poison = gc.ApplyEffect(Effect("Poison", DurationPolicy.Infinite, "Health", -10f, period: 1f));
            gc.Tick(2f); // executes at 1; the execution at 2 is pending
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(90f));

            gc.RemoveEffect(poison.Handle);
            gc.Effects.CloseInstant();
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(90f));
        }

        // §9.3 rules 3 and 4: one update of the whole span gives the same events as many small ones.
        [TestCase(10f, 1)]
        [TestCase(0.1f, 100)]
        [TestCase(0.3f, 34)]
        public void Events_DoNotDependOnTheTickSize(float step, int count)
        {
            var gc = NewController();
            var log = new List<string>();
            gc.Effects.OnEffectEvent += e => log.Add($"{e.Kind}@{e.DueTime:0.######}");
            gc.ApplyEffect(Effect("Regen", DurationPolicy.HasDuration, "Health", -5f, duration: 1f, period: 0.1));
            for (int i = 0; i < count; i++) gc.Tick(step);
            gc.Effects.CloseInstant();

            var expected = new List<string> { "Applied@0" };
            for (int k = 1; k <= 10; k++) expected.Add($"Executed@{k * 0.1:0.######}");
            expected.Add("Expired@1");
            Assert.That(log, Is.EqualTo(expected));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(50f));
        }

        [Test]
        public void Snapshot_V2_RoundTrip_ResumesOnTheRestoringClock()
        {
            var a = NewController();
            a.ApplyEffect(Effect("Regen", DurationPolicy.HasDuration, "Health", -1f, duration: 3f, period: 1f));
            a.Tick(1.5f); // executed at 1; next at 2; expires at 3
            var snapshot = a.CaptureSnapshot();
            Assert.That(snapshot.Version, Is.EqualTo(2));
            Assert.That(snapshot.ActiveEffects[0].RemainingDuration, Is.EqualTo(1.5));
            Assert.That(snapshot.ActiveEffects[0].PeriodElapsed, Is.EqualTo(0.5));
            Assert.That(snapshot.ActiveEffects[0].ExecutionCount, Is.EqualTo(1));

            var b = NewController();
            b.Tick(10f); // a different clock: restore keeps it and schedules from it
            var log = new List<string>();
            b.Effects.OnEffectEvent += e => log.Add($"{e.Kind}@{e.DueTime:0.###}");
            b.RestoreSnapshot(snapshot);
            Assert.That(b.Effects.Now, Is.EqualTo(10.0));
            b.Tick(2f);
            b.Effects.CloseInstant();
            Assert.That(log, Is.EqualTo(new[] { "Executed@10.5", "Executed@11.5", "Expired@11.5" }));
        }

        [Test]
        public void Snapshot_V1_IsMigrated()
        {
            var regen = Effect("Regen", DurationPolicy.HasDuration, "Health", -1f, duration: 3f, period: 1f);
            var v1 = new GCSnapshot { Version = 1 };
            v1.ActiveEffects.Add(new ActiveEffectRecord
            {
                Effect = regen, Level = 1, HasDuration = true,
                RemainingDuration = 1.5f, PeriodElapsed = 0.5f, ExecutionCount = 1, Stacks = 1,
            });

            var b = NewController();
            v1.Attributes.AddRange(b.CaptureSnapshot().Attributes); // a Base Value for each registered attribute (§14.4.1)
            var log = new List<string>();
            b.Effects.OnEffectEvent += e => log.Add($"{e.Kind}@{e.DueTime:0.###}");
            b.RestoreSnapshot(v1);
            b.Tick(2f);
            b.Effects.CloseInstant();
            Assert.That(log, Is.EqualTo(new[] { "Executed@0.5", "Executed@1.5", "Expired@1.5" }));
        }

        [Test]
        public void Snapshot_FromAFutureVersion_IsRejected()
        {
            var b = NewController();
            var e = Assert.Throws<SnapshotRefusedException>(() => b.RestoreSnapshot(new GCSnapshot { Version = GCSnapshot.CurrentVersion + 1 }));
            Assert.That(e.Reason, Is.EqualTo("unsupported-version")); // §14.4.1
        }

        // The same-instant tolerance does not grow with the clock's age: after a long uptime a short
        // effect applied now must not count as already expired.
        [Test]
        public void ShortEffect_AfterLongUptime_DoesNotExpireOnCloseInstant()
        {
            var gc = NewController();
            gc.Tick(100000f);
            gc.ApplyEffect(Effect("Blip", DurationPolicy.HasDuration, "MaxHealth", 50f, duration: 0.05f));
            gc.Effects.CloseInstant();
            Assert.That(gc.GetCurrentValue("MaxHealth"), Is.EqualTo(150f), "still active at the same instant");

            gc.Tick(0.04f);
            Assert.That(gc.GetCurrentValue("MaxHealth"), Is.EqualTo(150f), "still active before its expiry");
            gc.Tick(0.02f);
            Assert.That(gc.GetCurrentValue("MaxHealth"), Is.EqualTo(100f), "expired once its duration has passed");
        }

        // A periodic effect started after a long uptime does not fire early.
        [Test]
        public void Periodic_AfterLongUptime_DoesNotFireEarly()
        {
            var gc = NewController();
            gc.Tick(100000f);
            gc.ApplyEffect(Effect("Bleed", DurationPolicy.Infinite, "Health", -1f, period: 0.05f));
            gc.Effects.CloseInstant();
            gc.Tick(0.04f);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(100f));
            gc.Tick(0.02f);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(99f));
        }

        // A subscriber that closes the instant from inside an execution must not corrupt the outer
        // instant's pass: both effects due together still execute once each.
        [Test]
        public void ReentrantCloseInstant_FromExecutionSubscriber_DoesNotThrow()
        {
            var gc = NewController();
            gc.ApplyEffect(Effect("BleedA", DurationPolicy.Infinite, "Health", -1f, period: 1f));
            gc.ApplyEffect(Effect("BleedB", DurationPolicy.Infinite, "Health", -1f, period: 1f));
            int executions = 0;
            gc.Effects.OnEffectExecuted += (e, level) => { executions++; gc.Effects.CloseInstant(); gc.Effects.Tick(0f); };

            Assert.DoesNotThrow(() => gc.Tick(1.5f));
            Assert.That(executions, Is.EqualTo(2));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(98f));
        }

        // A positive-delta Tick from inside a Tick would advance a clock the outer Tick is still walking,
        // so it throws. The outer Tick still ends on its own target and the clock stays consistent.
        [Test]
        public void NestedPositiveTick_FromExecutionSubscriber_Throws()
        {
            var gc = NewController();
            gc.ApplyEffect(Effect("Bleed", DurationPolicy.Infinite, "Health", -1f, period: 1f));
            System.Exception nested = null;
            gc.Effects.OnEffectExecuted += (e, level) =>
            {
                try { gc.Effects.Tick(1f); } catch (System.Exception ex) { nested = ex; }
            };

            gc.Tick(1.5f);
            Assert.That(nested, Is.TypeOf<System.InvalidOperationException>());
            Assert.That(gc.Effects.Now, Is.EqualTo(1.5).Within(1e-9));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(99f));

            gc.Tick(0.1f);
            Assert.That(gc.Effects.Now, Is.EqualTo(1.6).Within(1e-6));
        }

        // A callback that throws mid-Tick leaves the clock at the last processed instant, not the target,
        // and the next Tick advances from there.
        [Test]
        public void ThrowingExecutionSubscriber_LeavesTheClockAtTheProcessedInstant()
        {
            var gc = NewController();
            gc.ApplyEffect(Effect("Bleed", DurationPolicy.Infinite, "Health", -1f, period: 1f));
            bool throwOnce = true;
            gc.Effects.OnEffectExecuted += (e, level) =>
            {
                if (throwOnce) { throwOnce = false; throw new System.InvalidOperationException("boom"); }
            };

            Assert.Throws<System.InvalidOperationException>(() => gc.Effects.Tick(1.5f));
            Assert.That(gc.Effects.Now, Is.EqualTo(1.0).Within(1e-9));

            gc.Effects.Tick(0.5f);
            Assert.That(gc.Effects.Now, Is.EqualTo(1.5).Within(1e-9));
            Assert.DoesNotThrow(() => gc.Effects.Tick(1f)); // not stuck in the advancing state
            Assert.That(gc.Effects.Now, Is.EqualTo(2.5).Within(1e-9));
        }

        // Restore schedules the remaining executions from one anchor on the restoring clock, so a 1/60
        // period over 1 s still executes 60 times, as uninterrupted playback does.
        [Test]
        public void Snapshot_RestoreMidRun_KeepsSixtyExecutionsOfASixtiethPeriod()
        {
            var burn = Effect("Burn", DurationPolicy.HasDuration, "Health", -1f, duration: 1f, period: 1.0 / 60.0);

            var straight = NewController();
            straight.ApplyEffect(burn);
            straight.Tick(0.99f);
            straight.Tick(0.02f);
            straight.Effects.CloseInstant();
            Assert.That(straight.GetBaseValue("Health"), Is.EqualTo(40f), "uninterrupted: 60 executions");

            var a = NewController();
            a.ApplyEffect(burn);
            a.Tick(0.99f);
            var snapshot = a.CaptureSnapshot();

            var b = NewController();
            b.RestoreSnapshot(snapshot);
            b.Tick(0.02f);
            b.Effects.CloseInstant();
            Assert.That(b.GetBaseValue("Health"), Is.EqualTo(40f), "restored: still 60 executions");
        }

        // Durations and tick deltas widen through the same conversion, so a Tick of exactly the duration
        // reaches the expiry instant and leaves it pending until the instant closes.
        [TestCase(1f / 60f)]
        [TestCase(1f / 3f)]
        public void TickOfTheDuration_LeavesTheExpiryPending_UntilCloseInstant(float duration)
        {
            var gc = NewController();
            gc.ApplyEffect(Effect("Vigor", DurationPolicy.HasDuration, "MaxHealth", 50f, duration: duration));
            gc.Tick(duration);
            Assert.That(gc.GetCurrentValue("MaxHealth"), Is.EqualTo(150f), "expiry still pending");

            gc.Effects.CloseInstant();
            Assert.That(gc.GetCurrentValue("MaxHealth"), Is.EqualTo(100f), "expired when the instant closes");
        }

        // A final execution that coincides with expiry on an old capturing clock still coincides after
        // the snapshot is restored onto a younger controller.
        [Test]
        public void Snapshot_RestoreOntoAYoungerClock_KeepsTheFinalExecutionAtExpiry()
        {
            var burn = Effect("Burn", DurationPolicy.HasDuration, "Health", -1f, duration: 0.1f, period: 0.01);

            var straight = NewController();
            straight.Tick(1000000f);
            straight.ApplyEffect(burn);
            straight.Tick(0.085f);
            straight.Tick(0.1f);
            straight.Effects.CloseInstant();
            Assert.That(straight.GetBaseValue("Health"), Is.EqualTo(90f), "uninterrupted: 10 executions");

            var a = NewController();
            a.Tick(1000000f);
            a.ApplyEffect(burn);
            a.Tick(0.085f);
            var snapshot = a.CaptureSnapshot();

            var b = NewController();
            b.RestoreSnapshot(snapshot);
            b.Tick(0.1f);
            b.Effects.CloseInstant();
            Assert.That(b.GetBaseValue("Health"), Is.EqualTo(90f), "restored: still 10 executions");
        }

        // The clock is summed with compensation, so many small ticks reach the same time as one large
        // tick and the same executions are due when the instant closes (tick-size independence, §9.3).
        [Test]
        public void RepeatedSmallTicks_ReachTheSameClockAsOneLargeTick()
        {
            var bleed = Effect("Bleed", DurationPolicy.Infinite, "Health", -1f, period: 0.1);

            var straight = NewController();
            int straightCount = 0;
            straight.Effects.OnEffectExecuted += (e, level) => straightCount++;
            straight.ApplyEffect(bleed);
            straight.Tick(1000f);
            straight.Effects.CloseInstant();
            Assert.That(straightCount, Is.EqualTo(10000));

            var stepped = NewController();
            int steppedCount = 0;
            stepped.Effects.OnEffectExecuted += (e, level) => steppedCount++;
            stepped.ApplyEffect(bleed);
            for (int i = 0; i < 50000; i++) stepped.Tick(0.02f);
            Assert.That(stepped.Effects.Now, Is.EqualTo(1000.0).Within(1e-12));
            stepped.Effects.CloseInstant();
            Assert.That(steppedCount, Is.EqualTo(10000));
        }

        // 3,600,000 frame ticks (about 17 hours at 60 Hz) on a long-running periodic effect keep the clock
        // on the decimal total.
        [Test]
        public void ManyFrameTicks_KeepsTheClockOnTheDecimalTotal()
        {
            var gc = NewController();
            int count = 0;
            gc.Effects.OnEffectExecuted += (e, level) => count++;
            gc.ApplyEffect(Effect("Regen", DurationPolicy.Infinite, "Health", 0f, period: 1.0));
            const int frames = 3600000;
            float dt = 1f / 60f;
            for (int i = 0; i < frames; i++) gc.Tick(dt);
            double expected = (double)(3600000m * (decimal)dt);
            Assert.That(gc.Effects.Now, Is.EqualTo(expected).Within(1e-9));
            gc.Effects.CloseInstant();
            Assert.That(count, Is.EqualTo((int)System.Math.Floor(expected)));
        }

        // An event due within tolerance of the Tick target belongs to the target instant and stays
        // pending, even when an earlier instant with a smaller tolerance is processed just before it.
        [Test]
        public void TargetInstantExpiry_StaysPending_WhenAPeriodicFiresJustBeforeIt()
        {
            var gc = NewController();
            gc.ApplyEffect(Effect("Buff", DurationPolicy.HasDuration, "MaxHealth", 50f, duration: 1000f));
            gc.Tick(999f);
            gc.ApplyEffect(Effect("Tick", DurationPolicy.Infinite, "Health", -1f, period: 0.9995f));

            gc.Tick(1f);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(99f), "the periodic fired once");
            Assert.That(gc.GetCurrentValue("MaxHealth"), Is.EqualTo(150f), "the buff's expiry at 1000 is still pending");

            gc.Effects.CloseInstant();
            Assert.That(gc.GetCurrentValue("MaxHealth"), Is.EqualTo(100f), "expired once the instant closes");
        }

        // A refreshed expiry 1.5e-6 before an execution boundary is a distinct instant on the capturing
        // clock, so restore keeps it distinct and the boundary does not execute.
        [Test]
        public void Snapshot_RefreshedExpiryNearABoundary_StaysDistinctAfterRestore()
        {
            var burn = Effect("Burn", DurationPolicy.HasDuration, "Health", -1f, duration: 1f, period: 0.1,
                executionPolicy: ExecutionPolicy.RunInMerge);

            var straight = NewController();
            straight.Tick(1000000f);
            straight.ApplyEffect(burn);
            straight.Tick(0.0999985f);
            straight.ApplyEffect(burn);
            straight.Tick(1.2f);
            straight.Effects.CloseInstant();
            Assert.That(straight.GetBaseValue("Health"), Is.EqualTo(90f), "uninterrupted: 10 executions");

            var a = NewController();
            a.Tick(1000000f);
            a.ApplyEffect(burn);
            a.Tick(0.0999985f);
            a.ApplyEffect(burn);
            var snapshot = a.CaptureSnapshot();

            var b = NewController();
            b.Tick(1000000f);
            b.RestoreSnapshot(snapshot);
            b.Tick(1.2f);
            b.Effects.CloseInstant();
            Assert.That(b.GetBaseValue("Health"), Is.EqualTo(90f), "restored: still 10 executions");
        }

        // Capture closes the instant first, so an expiry due at the capture time happens before the
        // snapshot is taken: the effect is not in it, and the restored controller matches the original.
        [Test]
        public void Snapshot_CapturedAtExpiry_ExpiresBeforeCapture()
        {
            var vigor = Effect("Vigor", DurationPolicy.HasDuration, "MaxHealth", 50f, duration: 0.016f);

            var a = NewController();
            a.Tick(1000000f);
            a.ApplyEffect(vigor);
            a.Tick(0.016f);
            var snapshot = a.CaptureSnapshot();
            Assert.That(snapshot.ActiveEffects, Is.Empty, "expired when the capture instant closed");
            Assert.That(a.GetCurrentValue("MaxHealth"), Is.EqualTo(100f), "original expired");

            var b = NewController();
            b.RestoreSnapshot(snapshot);
            Assert.That(b.GetCurrentValue("MaxHealth"), Is.EqualTo(100f), "restored without it");
        }

        // A periodic effect captured at its expiry on an aged clock keeps its final execution: capture
        // closes the instant, so the execution and the expiry both happen before the snapshot.
        [Test]
        public void Snapshot_CapturedAtExpiryOnAnAgedClock_KeepsTheFinalExecution()
        {
            var burn = Effect("Burn", DurationPolicy.HasDuration, "Health", -1f, duration: 0.016f, period: 0.016);

            var straight = NewController();
            straight.Tick(1000000f);
            straight.ApplyEffect(burn);
            straight.Tick(0.016f);
            straight.Tick(0.1f);
            straight.Effects.CloseInstant();
            Assert.That(straight.GetBaseValue("Health"), Is.EqualTo(99f), "uninterrupted: 1 execution");

            var a = NewController();
            a.Tick(1000000f);
            a.ApplyEffect(burn);
            a.Tick(0.016f);
            var snapshot = a.CaptureSnapshot();

            var b = NewController();
            b.RestoreSnapshot(snapshot);
            b.Tick(0.1f);
            b.Effects.CloseInstant();
            Assert.That(b.GetBaseValue("Health"), Is.EqualTo(99f), "restored: still 1 execution");
        }

        // Only RemainingDuration is normalized when an expiry coincides with one of its own executions: A's
        // expiry is written as an exact offset from its execution, so after the restore the two stay in one
        // instant, ahead of B's execution. The resolution is clock-only (§9.3 rule 7), so a Period a few
        // 1e-10 past the Duration no longer counts as coincident (#118).
        [Test]
        public void Snapshot_Restore_KeepsACoincidentExpiryWithItsOwnExecution()
        {
            var effectA = Effect("A", DurationPolicy.HasDuration, "MaxHealth", 50f, duration: 1f, period: 1.0);
            var effectB = Effect("B", DurationPolicy.Infinite, "Health", -1f, period: 0.00100000025);

            List<string> Run(bool restore)
            {
                var a = NewController();
                a.ApplyEffect(effectA);
                a.Tick(0.999f);
                a.ApplyEffect(effectB);
                var gc = a;
                if (restore)
                {
                    var snapshot = a.CaptureSnapshot();
                    gc = NewController();
                    gc.RestoreSnapshot(snapshot);
                }
                var log = new List<string>();
                gc.Effects.OnEffectEvent += e =>
                {
                    if (e.Kind == EffectEventKind.Executed || e.Kind == EffectEventKind.Expired) log.Add($"{e.Kind}:{e.EffectName}");
                };
                gc.Tick(0.0015f);
                gc.Effects.CloseInstant();
                return log;
            }

            Assert.That(Run(false), Is.EqualTo(new[] { "Executed:A", "Expired:A", "Executed:B" }), "uninterrupted");
            Assert.That(Run(true), Is.EqualTo(new[] { "Executed:A", "Expired:A", "Executed:B" }), "restored: A's execution and expiry stay in one instant");
        }

        // A restore onto an aged clock must not merge events that were distinct on the capturing clock: the
        // clock term of the tolerance is a few ulps, not 1e-12 of the clock (1e-6 at 1e6 s).
        [Test]
        public void Snapshot_RestoreOntoAnAgedClock_KeepsADistinctFinalExecutionDistinct()
        {
            var burn = Effect("Burn", DurationPolicy.HasDuration, "Health", -1f, duration: 1f, period: 0.1,
                executionPolicy: ExecutionPolicy.RunInMerge);

            var straight = NewController();
            straight.ApplyEffect(burn);
            straight.Tick(0.0999995f);
            straight.ApplyEffect(burn);
            straight.Tick(1.2f);
            straight.Effects.CloseInstant();
            Assert.That(straight.GetBaseValue("Health"), Is.EqualTo(90f), "uninterrupted: 10 executions");

            var a = NewController();
            a.ApplyEffect(burn);
            a.Tick(0.0999995f);
            a.ApplyEffect(burn);
            var snapshot = a.CaptureSnapshot();

            var b = NewController();
            b.Tick(1000000f);
            b.RestoreSnapshot(snapshot);
            b.Tick(1.2f);
            b.Effects.CloseInstant();
            Assert.That(b.GetBaseValue("Health"), Is.EqualTo(90f), "restored: still 10 executions");
        }

        // Normalizing a coincident expiry must not shift the effect's other executions: B (Override 50)
        // executes before A (Add 1) at 0.5 uninterrupted, and still does after a restore.
        [Test]
        public void Snapshot_CoincidentExpiryNormalization_KeepsOtherExecutionsInPlace()
        {
            var effectB = Effect("B", DurationPolicy.Infinite, "Health", 50f, period: 0.001, op: ModifierOp.Override);
            var effectA = Effect("A", DurationPolicy.HasDuration, "Health", 1f, duration: 1f, period: 0.5000000002);

            float Run(bool restore)
            {
                var a = NewController();
                a.ApplyEffect(effectB);
                a.ApplyEffect(effectA);
                a.Tick(0.499f);
                var gc = a;
                if (restore)
                {
                    var snapshot = a.CaptureSnapshot();
                    gc = NewController();
                    gc.RestoreSnapshot(snapshot);
                }
                gc.Tick(0.0015f);
                gc.Effects.CloseInstant();
                return gc.GetBaseValue("Health");
            }

            Assert.That(Run(false), Is.EqualTo(51f), "uninterrupted: B then A");
            Assert.That(Run(true), Is.EqualTo(51f), "restored: B then A");
        }

        // An expiry subscriber that applies an effect whose duration is within the clock tolerance (0 is refused, §9.1) adds work due at Now; CloseInstant
        // processes it too, so a snapshot can be captured.
        [Test]
        public void CloseInstant_SettlesWorkAddedByEventSubscribers()
        {
            var gc = NewController();
            var blip = Effect("Blip", DurationPolicy.HasDuration, "MaxHealth", 50f, duration: 1e-16f);
            gc.ApplyEffect(Effect("Vigor", DurationPolicy.HasDuration, "MaxHealth", 50f, duration: 1f));
            bool applied = false;
            gc.Effects.OnEffectEvent += e =>
            {
                if (e.Kind == EffectEventKind.Expired && e.EffectName == "Vigor" && !applied) { applied = true; gc.ApplyEffect(blip); }
            };
            gc.Tick(1f);
            GCSnapshot snapshot = null;
            Assert.DoesNotThrow(() => snapshot = gc.CaptureSnapshot());
            Assert.That(applied, Is.True);
            Assert.That(snapshot.ActiveEffects, Is.Empty);
            Assert.That(gc.GetCurrentValue("MaxHealth"), Is.EqualTo(100f));
        }

        // A queued RunInSequence instance whose duration is within the clock tolerance promoted at Now is processed by the same close.
        [Test]
        public void CloseInstant_SettlesAPromotedZeroDurationInstance()
        {
            var gc = NewController();
            var seq = Effect("Seq", DurationPolicy.HasDuration, "MaxHealth", 50f, duration: 1e-16f,
                executionPolicy: ExecutionPolicy.RunInSequence);
            gc.ApplyEffect(seq);
            gc.ApplyEffect(seq);
            GCSnapshot snapshot = null;
            Assert.DoesNotThrow(() => snapshot = gc.CaptureSnapshot());
            Assert.That(snapshot.ActiveEffects, Is.Empty);
        }

        // A subscriber that keeps adding work due at Now makes CloseInstant throw instead of looping forever.
        [Test]
        public void CloseInstant_ThrowsOnARunawaySubscriber()
        {
            var gc = NewController();
            var blip = Effect("Blip", DurationPolicy.HasDuration, "MaxHealth", 50f, duration: 1e-16f); // within the instant's clock tolerance; 0 is refused (§9.1)
            gc.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Expired) gc.ApplyEffect(blip); };
            gc.ApplyEffect(blip);
            Assert.Throws<UgasException>(() => gc.Effects.CloseInstant());
        }

        // Review: a chain of 100 RunInSequence instances of 0.1 ends at 10 whatever the tick partition; chained
        // deadlines must not drift by repeated float addition (§9.3 rules 3 and 7).
        [Test]
        public void RunInSequenceChain_ExpiresAlikeForOneTickAndManyTicks()
        {
            var one = NewController();
            var many = NewController();
            var seqOne = Effect("Seq", DurationPolicy.HasDuration, "MaxHealth", 1f, duration: 0.1f,
                executionPolicy: ExecutionPolicy.RunInSequence);
            var seqMany = Effect("Seq", DurationPolicy.HasDuration, "MaxHealth", 1f, duration: 0.1f,
                executionPolicy: ExecutionPolicy.RunInSequence);
            int expiredOne = 0, expiredMany = 0;
            one.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Expired) expiredOne++; };
            many.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Expired) expiredMany++; };
            for (int i = 0; i < 100; i++) { one.ApplyEffect(seqOne); many.ApplyEffect(seqMany); }

            one.Tick(10f);
            for (int i = 0; i < 100; i++) many.Tick(0.1f);

            Assert.That(expiredMany, Is.EqualTo(expiredOne));
            Assert.That(many.GetCurrentValue("MaxHealth"), Is.EqualTo(one.GetCurrentValue("MaxHealth")));
            Assert.That(expiredOne, Is.EqualTo(99), "the last instance expires at 10, the end of the tick: still pending");
        }
    
        // Review: periodic RunInSequence instances (duration = period = 0.1) execute at their end, so the instant of
        // each expiry is processed at the execution's due time. Promotion must still start the successor from the
        // predecessor's compensated end, so the chain ends alike for one tick and many (§9.3 rules 3 and 7).
        [Test]
        public void PeriodicRunInSequenceChain_ExpiresAlikeForOneTickAndManyTicks()
        {
            var one = NewController();
            var many = NewController();
            var seqOne = Effect("Seq", DurationPolicy.HasDuration, "Health", -0.5f, duration: 0.1f, period: 0.1,
                executionPolicy: ExecutionPolicy.RunInSequence);
            var seqMany = Effect("Seq", DurationPolicy.HasDuration, "Health", -0.5f, duration: 0.1f, period: 0.1,
                executionPolicy: ExecutionPolicy.RunInSequence);
            int expiredOne = 0, expiredMany = 0, execOne = 0, execMany = 0;
            one.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Expired) expiredOne++; if (e.Kind == EffectEventKind.Executed) execOne++; };
            many.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Expired) expiredMany++; if (e.Kind == EffectEventKind.Executed) execMany++; };
            for (int i = 0; i < 100; i++) { one.ApplyEffect(seqOne); many.ApplyEffect(seqMany); }

            one.Tick(10f);
            for (int i = 0; i < 100; i++) many.Tick(0.1f);

            Assert.That(expiredMany, Is.EqualTo(expiredOne));
            Assert.That(execMany, Is.EqualTo(execOne));
            Assert.That(expiredOne, Is.EqualTo(99), "the last instance expires at 10, the end of the tick: still pending");
        }

        // Periodic execution deadlines are absolute (activation + k * period): one tick and many execute alike.
        [Test]
        public void LongPeriodic_ExecutesAlikeForOneTickAndManyTicks()
        {
            var one = NewController();
            var many = NewController();
            int execOne = 0, execMany = 0;
            one.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Executed) execOne++; };
            many.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Executed) execMany++; };
            one.ApplyEffect(Effect("Tick", DurationPolicy.Infinite, "Health", -0.1f, period: 0.1));
            many.ApplyEffect(Effect("Tick", DurationPolicy.Infinite, "Health", -0.1f, period: 0.1));

            one.Tick(10f);
            for (int i = 0; i < 100; i++) many.Tick(0.1f);

            Assert.That(execMany, Is.EqualTo(execOne));
            Assert.That(execOne, Is.EqualTo(99), "the execution at 10 is at the end of the tick: still pending");
        }
}
}
