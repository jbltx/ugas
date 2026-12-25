using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// SPEC §9.4.2: an AttributeBased magnitude on a durational, non-periodic modifier is live by default and
    /// follows its backing attribute, also on another controller; <c>Snapshot: true</c> keeps the value it was
    /// applied with; a destroyed source leaves the last value in place.
    /// </summary>
    [TestFixture]
    public class LiveMagnitudeTests
    {
        // §9.4.2: a CustomCalculation runs only at application now, so a curve stands in for a callback the
        // recalculation runs (a restore's included): the calculation is run each time the curve is evaluated.
        private static void RegisterCallback(UgasController gc, string name, IMagnitudeCalculation calc) =>
            gc.RegisterCurve(name, level => calc.Calculate(new MagnitudeCalculationContext { Target = gc, Level = (int)level }));

        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController Controller(float charisma, float attack)
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Charisma", DefaultBaseValue = charisma, Category = AttributeCategory.Statistic },
                new AttributeDefinition { Name = "Attack", DefaultBaseValue = attack, Category = AttributeCategory.Statistic },
            });
            var go = new GameObject("gc");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            return gc;
        }

        private GameplayEffectDefinition Effect(string attribute, MagnitudeDefinition magnitude,
            DurationPolicy policy = DurationPolicy.Infinite, ExecutionPolicy execution = ExecutionPolicy.RunInParallel,
            float duration = 0f)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_" + attribute, policy,
                policy == DurationPolicy.HasDuration ? MagnitudeDefinition.Scalable(duration) : default,
                default, execution, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = magnitude },
                }, null, null, null);
            return e;
        }

        private static MagnitudeDefinition FromCharisma(MagnitudeSource source, bool snapshot = false) =>
            new MagnitudeDefinition
            {
                Type = MagnitudeType.AttributeBased, BackingAttribute = "Charisma", Source = source,
                Coefficient = 2f, Snapshot = snapshot,
            };

        private GameplayEffectDefinition AddCharisma(float v) =>
            Effect("Charisma", MagnitudeDefinition.Scalable(v), DurationPolicy.Instant);

        [Test]
        public void RemovingLastSourceEffect_ReleasesSourceFromBothLiveSets()
        {
            var bard = Controller(10f, 0f);
            var ally = Controller(0f, 50f);
            var anthem = ally.ApplyEffect(Effect("Attack", FromCharisma(MagnitudeSource.Source)), 1, bard, null);
            ally.ApplyEffect(AddCharisma(1f)); // a second sync so the swap leaves bard in the scratch set too
            ally.RemoveEffect(anthem.Handle);

            const System.Reflection.BindingFlags flags =
                System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic;
            foreach (var name in new[] { "_liveSources", "_liveSourcesNext" })
            {
                var set = (HashSet<UgasController>)typeof(UgasController).GetField(name, flags).GetValue(ally);
                Assert.That(set, Has.No.Member(bard), name + " still references the removed source");
            }
        }

        [Test]
        public void CrossController_LiveMagnitude_FollowsSourceAttribute()
        {
            var bard = Controller(10f, 0f);
            var ally = Controller(0f, 50f);
            ally.ApplyEffect(Effect("Attack", FromCharisma(MagnitudeSource.Source)), 1, bard, null);
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(70f).Within(1e-4f));

            bard.ApplyEffect(AddCharisma(5f));
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(80f).Within(1e-4f), "base change on the source");

            var buff = bard.ApplyEffect(Effect("Charisma", MagnitudeDefinition.Scalable(15f)));
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(110f).Within(1e-4f), "current-only change on the source");
            bard.RemoveEffect(buff.Handle);
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(80f).Within(1e-4f));
        }

        [Test]
        public void SameController_LiveMagnitude_FollowsBackingAttribute()
        {
            var gc = Controller(10f, 50f);
            gc.ApplyEffect(Effect("Attack", FromCharisma(MagnitudeSource.Target)));
            Assert.That(gc.GetCurrentValue("Attack"), Is.EqualTo(70f).Within(1e-4f));
            gc.ApplyEffect(AddCharisma(5f));
            Assert.That(gc.GetCurrentValue("Attack"), Is.EqualTo(80f).Within(1e-4f));
        }

        [Test]
        public void Snapshot_KeepsTheValueItWasAppliedWith()
        {
            var bard = Controller(10f, 0f);
            var ally = Controller(0f, 50f);
            ally.ApplyEffect(Effect("Attack", FromCharisma(MagnitudeSource.Source, snapshot: true)), 1, bard, null);
            bard.ApplyEffect(AddCharisma(5f));
            ally.RecalculateAttributes();
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(70f).Within(1e-4f));

            var self = Controller(10f, 50f);
            self.ApplyEffect(Effect("Attack", FromCharisma(MagnitudeSource.Target, snapshot: true)));
            self.ApplyEffect(AddCharisma(5f));
            Assert.That(self.GetCurrentValue("Attack"), Is.EqualTo(70f).Within(1e-4f));
        }

        [Test]
        public void Removal_Unsubscribes_FromTheSource()
        {
            var bard = Controller(10f, 0f);
            var ally = Controller(0f, 50f);
            var anthem = ally.ApplyEffect(Effect("Attack", FromCharisma(MagnitudeSource.Source)), 1, bard, null);
            int handle = anthem.Handle;
            ally.RemoveEffect(handle);
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(50f).Within(1e-4f));

            // A different live effect from another source stays the only subscription; the bard's changes
            // must not touch the ally any more.
            int calls = 0;
            var probe = new CountingMMC(() => calls++);
            RegisterCallback(ally, "Probe", probe);
            ally.ApplyEffect(Effect("Attack", new MagnitudeDefinition { Type = MagnitudeType.ScalableFloat, Value = 1f, Curve = "Probe" }));
            calls = 0;
            bard.ApplyEffect(AddCharisma(5f));
            Assert.That(calls, Is.EqualTo(0), "the ally no longer recalculates on the bard's changes");
        }

        [Test]
        public void SourceDestroyed_KeepsTheLastValue()
        {
            var bard = Controller(10f, 0f);
            var ally = Controller(0f, 50f);
            ally.ApplyEffect(Effect("Attack", FromCharisma(MagnitudeSource.Source)), 1, bard, null);
            bard.ApplyEffect(AddCharisma(5f));
            Object.DestroyImmediate(bard.gameObject);

            ally.ApplyEffect(AddCharisma(100f)); // forces a recompute on the ally (its own Charisma)
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(80f).Within(1e-4f));
        }

        [Test]
        public void SnapshotCapture_RestoresTheCapturedValue_ActiveAndQueued()
        {
            var bard = Controller(10f, 0f);
            var ally = Controller(0f, 50f);
            var effect = Effect("Attack", FromCharisma(MagnitudeSource.Source, snapshot: true),
                DurationPolicy.HasDuration, ExecutionPolicy.RunInSequence, 10f);
            ally.ApplyEffect(effect, 1, bard, null); // running, captured at 20
            bard.ApplyEffect(AddCharisma(5f));
            ally.ApplyEffect(effect, 1, bard, null); // queued, captured at 30
            bard.ApplyEffect(AddCharisma(5f));     // the bard is now at 20: a re-evaluation would give 40

            var snapshot = ally.CaptureSnapshot();
            ally.RestoreSnapshot(snapshot);
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(70f).Within(1e-4f), "running instance keeps 20");
            ally.Tick(10.5f);
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(80f).Within(1e-4f), "queued instance keeps 30");
        }

        [Test]
        public void SnapshotWithoutCaptures_StillLoads_AndReEvaluates()
        {
            var bard = Controller(10f, 0f);
            var ally = Controller(0f, 50f);
            ally.ApplyEffect(Effect("Attack", FromCharisma(MagnitudeSource.Source, snapshot: true)), 1, bard, null);
            bard.ApplyEffect(AddCharisma(5f));
            var snapshot = ally.CaptureSnapshot();
            for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
            {
                var r = snapshot.ActiveEffects[i];
                r.CapturedMagnitudes = null; // as written before captures were saved
                snapshot.ActiveEffects[i] = r;
            }
            ally.RestoreSnapshot(snapshot);
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(80f).Within(1e-4f));
        }

        // Review: a snapshot without captures takes them against the restored Current Values, not the pre-restore ones.
        [Test]
        public void SnapshotWithoutCaptures_CapturesAgainstTheRestoredValues()
        {
            var ally = Controller(10f, 50f);
            ally.ApplyEffect(Effect("Attack", FromCharisma(MagnitudeSource.Target, snapshot: true)));
            var snapshot = ally.CaptureSnapshot();
            for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
            {
                var r = snapshot.ActiveEffects[i];
                r.CapturedMagnitudes = null;
                snapshot.ActiveEffects[i] = r;
            }
            ally.ApplyEffect(AddCharisma(15f)); // Charisma is now 25; the snapshot restores it to 10
            ally.RestoreSnapshot(snapshot);
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(70f).Within(1e-4f), "captured 2 x 10, not 2 x 25");
            ally.ApplyEffect(AddCharisma(5f));
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(70f).Within(1e-4f), "the capture stays fixed");
        }

        // Review: a self-referencing Snapshot (Attack += snapshot(Attack)) without captures is not a live
        // self-dependency while the restore runs; it captures the restored inputs, whatever Attack was before.
        [Test]
        public void SnapshotWithoutCaptures_SelfReference_DoesNotDependOnThePreRestoreValue()
        {
            var doubling = Effect("Attack", new MagnitudeDefinition
            {
                Type = MagnitudeType.AttributeBased, BackingAttribute = "Attack", Source = MagnitudeSource.Target,
                Coefficient = 1f, Snapshot = true,
            });
            var gc = Controller(0f, 50f);
            gc.ApplyEffect(doubling);
            Assert.That(gc.GetCurrentValue("Attack"), Is.EqualTo(100f).Within(1e-4f));
            var snapshot = gc.CaptureSnapshot();
            for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
            {
                var r = snapshot.ActiveEffects[i];
                r.CapturedMagnitudes = null;
                snapshot.ActiveEffects[i] = r;
            }

            gc.RestoreSnapshot(snapshot);
            Assert.That(gc.GetCurrentValue("Attack"), Is.EqualTo(100f).Within(1e-4f), "captured from the restored Base 50");

            var other = Controller(0f, 50f);
            other.ApplyEffect(Effect("Attack", MagnitudeDefinition.Scalable(900f)));
            Assert.That(other.GetCurrentValue("Attack"), Is.EqualTo(950f).Within(1e-4f));
            other.RestoreSnapshot(snapshot);
            Assert.That(other.GetCurrentValue("Attack"), Is.EqualTo(100f).Within(1e-4f), "same state, same result");
        }

        // Review: a RunInMerge reapplication made while a restore is still waiting to capture keeps its own
        // application-time capture; the end of the restore does not capture it again.
        [Test]
        public void SnapshotWithoutCaptures_MergeDuringRestore_KeepsTheMergesCapture()
        {
            var anthem = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(anthem);
            anthem.Populate("GE_Anthem", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInMerge, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Attack", Operation = ModifierOp.Add, Magnitude = FromCharisma(MagnitudeSource.Target, snapshot: true) },
                }, new List<string> { "State.Anthem" }, null, null);
            var gc = Controller(10f, 50f);
            gc.ApplyEffect(anthem);
            var snapshot = gc.CaptureSnapshot();
            for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
            {
                var r = snapshot.ActiveEffects[i];
                r.CapturedMagnitudes = null;
                snapshot.ActiveEffects[i] = r;
            }

            bool once = false;
            gc.OwnedTags.OnTagChanged += (tag, added) =>
            {
                if (once || !added) return; // State.Anthem is the only tag in play
                once = true;
                gc.ApplyEffect(anthem);          // merges, capturing 2 x 10
                gc.ApplyEffect(AddCharisma(15f)); // after the merge: must not change its capture
            };
            gc.RestoreSnapshot(snapshot);

            Assert.That(once, Is.True, "the subscriber ran during the restore");
            Assert.That(gc.GetCurrentValue("Attack"), Is.EqualTo(70f).Within(1e-4f), "captured 2 x 10 at the merge, not 2 x 25");
        }

        private sealed class DestroySourceCalc : IExecutionCalculation
        {
            public void Execute(ExecutionContext context)
            {
                var gc = (UgasController)context.Target;
                gc.SetBaseValue("Charisma", 5f);
                gc.RecalculateAttributes(); // the ally now reads the uncommitted 5
                // EditMode does not call OnDestroy; invoke it as the engine would. A destroyed controller fails
                // the commit gate, so the commit rolls back.
                typeof(UgasController).GetMethod("OnDestroy", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
                    .Invoke(gc, null);
            }
        }

        // Review: a source destroyed during an ability commit that then rolls back leaves its dependents the
        // settled value, not the uncommitted one.
        [Test]
        public void SourceDestroyedDuringRolledBackCommit_KeepsTheSettledValue()
        {
            var bard = Controller(10f, 0f);
            var ally = Controller(0f, 50f);
            ally.ApplyEffect(Effect("Attack", FromCharisma(MagnitudeSource.Source)), 1, bard, null);

            var cost = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(cost);
            cost.Populate("Song.Cost", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                null, null, null, null);
            cost.SetExecutionClass("DestroySource");
            var song = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(song);
            song.Populate("Song", new AbilityTagSet(), null, null, null);
            song.BindEffects(cost, null);
            bard.RegisterExecution("DestroySource", new DestroySourceCalc());
            bard.GrantAbility(song);

            bard.BeginActivation("A", "Song");
            bard.ResolveActivation("A", true);
            Assert.That(bard.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(bard.GetCurrentValue("Charisma"), Is.EqualTo(10f).Within(1e-4f), "the commit rolled back");
            bard.SetBaseValue("Charisma", 1f);
            bard.RecalculateAttributes(); // the bard is gone: the ally no longer follows it
            ally.ApplyEffect(AddCharisma(100f)); // forces a recompute on the ally
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(70f).Within(1e-4f), "frozen at 2 x 10 after the rollback");
        }

        [Test]
        public void Merge_ToANewSource_DropsTheFrozenValue_AndFollowsTheNewSource()
        {
            var bard = Controller(10f, 0f);
            var minstrel = Controller(1f, 0f);
            var ally = Controller(0f, 50f);
            var anthem = Effect("Attack", FromCharisma(MagnitudeSource.Source), DurationPolicy.Infinite, ExecutionPolicy.RunInMerge);
            ally.ApplyEffect(anthem, 1, bard, null);
            Object.DestroyImmediate(bard.gameObject); // frozen at 20
            ally.ApplyEffect(anthem, 1, minstrel, null);
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(52f).Within(1e-4f), "read from the new source");
            minstrel.ApplyEffect(AddCharisma(4f));
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(60f).Within(1e-4f), "live on the new source");
        }

        [Test]
        public void Merge_RecapturesSnapshot_FromTheLatestApplication()
        {
            var bard = Controller(10f, 0f);
            var minstrel = Controller(1f, 0f);
            var ally = Controller(0f, 50f);
            var anthem = Effect("Attack", FromCharisma(MagnitudeSource.Source, snapshot: true), DurationPolicy.Infinite, ExecutionPolicy.RunInMerge);
            ally.ApplyEffect(anthem, 1, bard, null);
            ally.ApplyEffect(anthem, 1, minstrel, null);
            minstrel.ApplyEffect(AddCharisma(4f));
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(52f).Within(1e-4f));
        }

        [Test]
        public void ReplacingTheSourceAttributeSet_NotifiesDependents()
        {
            var bard = Controller(10f, 0f);
            var ally = Controller(0f, 50f);
            ally.ApplyEffect(Effect("Attack", FromCharisma(MagnitudeSource.Source)), 1, bard, null);

            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Charisma", DefaultBaseValue = 30f, Category = AttributeCategory.Statistic },
                new AttributeDefinition { Name = "Attack", DefaultBaseValue = 0f, Category = AttributeCategory.Statistic },
            });
            bard.RegisterAttributeSet(new RuntimeAttributeSet(set));
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(110f).Within(1e-4f));
        }

        [Test]
        public void ChangesBelowTheConvergenceTolerance_StillPropagate()
        {
            var bard = Controller(0f, 0f);
            var ally = Controller(0f, 0f);
            ally.ApplyEffect(Effect("Attack", FromCharisma(MagnitudeSource.Source)), 1, bard, null);
            bard.ApplyEffect(AddCharisma(1e-6f));
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(2e-6f).Within(1e-9f));
        }

        [Test]
        public void LongAcyclicChain_PropagatesToTheEnd()
        {
            const int length = 20;
            var chain = new UgasController[length];
            chain[0] = Controller(1f, 0f);
            var link = Effect("Charisma", new MagnitudeDefinition
            {
                Type = MagnitudeType.AttributeBased, BackingAttribute = "Charisma", Source = MagnitudeSource.Source, Coefficient = 1f,
            });
            for (int i = 1; i < length; i++)
            {
                chain[i] = Controller(0f, 0f);
                chain[i].ApplyEffect(link, 1, chain[i - 1], null);
            }
            Assert.That(chain[length - 1].GetCurrentValue("Charisma"), Is.EqualTo(1f).Within(1e-4f));
            chain[0].ApplyEffect(AddCharisma(4f));
            Assert.That(chain[length - 1].GetCurrentValue("Charisma"), Is.EqualTo(5f).Within(1e-4f));
        }

        [Test]
        public void LiveCycle_IsReported_AndStops()
        {
            // §9.1 test 4 rejects an application that closes a cycle, so this safety net is reached only by a
            // cycle the check cannot see: here an attribute set registered after the effects were applied.
            var a = new GameObject("gc").AddComponent<UgasController>();
            _spawned.Add(a.gameObject);
            var b = Controller(1f, 0f);
            var echo = Effect("Charisma", FromCharisma(MagnitudeSource.Source));
            Assert.That(a.ApplyEffect(echo, 1, b, null), Is.Not.Null, "a does not register Charisma yet: the modifier is skipped");
            Assert.That(b.ApplyEffect(echo, 1, a, null), Is.Not.Null);
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Charisma", DefaultBaseValue = 1f, Category = AttributeCategory.Statistic },
            });
            LogAssert.Expect(LogType.Error, new System.Text.RegularExpressions.Regex("form a cycle"));
            a.RegisterAttributeSet(new RuntimeAttributeSet(set));
            Assert.That(float.IsNaN(a.GetCurrentValue("Charisma")), Is.False);
        }

        [Test]
        public void LiveCycle_ClosedByAnApplication_IsRejected()
        {
            var a = Controller(1f, 0f);
            var b = Controller(1f, 0f);
            var echo = Effect("Charisma", FromCharisma(MagnitudeSource.Source));
            Assert.That(a.ApplyEffect(echo, 1, b, null), Is.Not.Null);
            Assert.That(b.ApplyEffect(echo, 1, a, null), Is.Null, "§9.1 test 4");
        }

        private sealed class CountingMMC : IMagnitudeCalculation
        {
            private readonly System.Action _onCall;
            public CountingMMC(System.Action onCall) { _onCall = onCall; }
            public float Calculate(MagnitudeCalculationContext c) { _onCall(); return 0f; }
        }
    }
}
