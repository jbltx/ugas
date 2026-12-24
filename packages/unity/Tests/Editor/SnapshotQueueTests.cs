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
    /// §14.3.4 RunInSequence queues in a snapshot: waiting instances are serialized one record each, every
    /// record of the queue carries an ExecutionPolicyState, QueueIndex is 0 .. n−1, and restore rebuilds
    /// the queue in ascending QueueIndex whatever the record order. Invalid queues are rejected.
    /// </summary>
    [TestFixture]
    public class SnapshotQueueTests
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
            var go = new GameObject("UGAS Snapshot Queue Test");
            _spawned.Add(go);
            return go.AddComponent<UgasController>();
        }

        private GameplayEffectDefinition Sequence()
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("Seq", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(2f), default,
                ExecutionPolicy.RunInSequence, 0, new List<ModifierDefinition>(), new List<string> { "Status.Seq" }, null, null);
            return e;
        }

        // A queue of three (levels 1, 2, 3), the first 0.5 into its 2-second run.
        private GCSnapshot CaptureQueueOfThree(GameplayEffectDefinition seq)
        {
            var gc = NewController();
            gc.ApplyEffect(seq, 1);
            gc.ApplyEffect(seq, 2);
            gc.ApplyEffect(seq, 3);
            gc.Tick(0.5f);
            return gc.CaptureSnapshot();
        }

        private static List<int> QueuedLevels(UgasController gc)
        {
            var levels = new List<int>();
            foreach (var q in gc.Effects.QueuedEffects) levels.Add(q.Level);
            return levels;
        }

        private static void SetQueueIndex(GCSnapshot snapshot, int record, int index)
        {
            var r = snapshot.ActiveEffects[record];
            r.ExecutionPolicyState = new ExecutionPolicyState { QueueIndex = index };
            snapshot.ActiveEffects[record] = r;
        }

        [Test]
        public void Capture_WritesEveryInstanceOfTheQueue_WithItsQueueIndex()
        {
            var snapshot = CaptureQueueOfThree(Sequence());

            Assert.That(snapshot.ActiveEffects.Count, Is.EqualTo(3));
            for (int i = 0; i < 3; i++)
            {
                var r = snapshot.ActiveEffects[i];
                Assert.That(r.ExecutionPolicyState.HasValue, Is.True);
                Assert.That(r.ExecutionPolicyState.Value.QueueIndex, Is.EqualTo(i));
                Assert.That(r.Level, Is.EqualTo(i + 1));
                Assert.That(r.InstanceCount, Is.EqualTo(1));
            }
            Assert.That(snapshot.ActiveEffects[0].RemainingDuration, Is.EqualTo(1.5).Within(1e-9));
            // Waiting instances have not started: full duration, no period progress.
            for (int i = 1; i < 3; i++)
            {
                Assert.That(snapshot.ActiveEffects[i].RemainingDuration, Is.EqualTo(2.0).Within(1e-9));
                Assert.That(snapshot.ActiveEffects[i].PeriodElapsed, Is.EqualTo(0.0));
                Assert.That(snapshot.ActiveEffects[i].ExecutionCount, Is.EqualTo(0));
            }
        }

        [Test]
        public void Restore_RebuildsTheQueue_AndRunsItInOrder()
        {
            var seq = Sequence();
            var snapshot = CaptureQueueOfThree(seq);
            var gc = NewController();
            gc.RestoreSnapshot(snapshot);

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].Level, Is.EqualTo(1));
            Assert.That(QueuedLevels(gc), Is.EqualTo(new[] { 2, 3 }));
            // Waiting instances contribute nothing until they start.
            Assert.That(gc.OwnedTags.GetTagCount("Status.Seq"), Is.EqualTo(1));

            gc.Tick(1.5f);
            gc.Effects.CloseInstant();
            Assert.That(gc.Effects.ActiveEffects[0].Level, Is.EqualTo(2));
            Assert.That(QueuedLevels(gc), Is.EqualTo(new[] { 3 }));

            gc.Tick(2f);
            gc.Effects.CloseInstant();
            Assert.That(gc.Effects.ActiveEffects[0].Level, Is.EqualTo(3));
            Assert.That(gc.Effects.QueuedEffects.Count, Is.EqualTo(0));
            Assert.That(gc.OwnedTags.GetTagCount("Status.Seq"), Is.EqualTo(1));
        }

        [Test]
        public void Restore_UsesQueueIndex_NotRecordOrder()
        {
            var snapshot = CaptureQueueOfThree(Sequence());
            // The waiting records in reverse: a running record after a waiting one would be malformed (§14.4.1).
            snapshot.ActiveEffects.Reverse(1, 2);

            var gc = NewController();
            gc.RestoreSnapshot(snapshot);

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].Level, Is.EqualTo(1));
            Assert.That(QueuedLevels(gc), Is.EqualTo(new[] { 2, 3 }));
        }

        [Test]
        public void Restore_PromotesASuccessor_WhenATagSubscriberRemovesTheRestoredHead()
        {
            var seq = Sequence();
            var snapshot = CaptureQueueOfThree(seq);
            var gc = NewController();
            gc.RestoreSnapshot(new GCSnapshot()); // initialize before subscribing
            bool removed = false;
            gc.OwnedTags.OnTagChanged += (tag, added) =>
            {
                if (!added || removed) return;
                removed = true;
                gc.RemoveEffect(gc.Effects.ActiveEffects[0].Handle);
            };

            gc.RestoreSnapshot(snapshot);

            Assert.That(removed, Is.True);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].Level, Is.EqualTo(2));
            Assert.That(QueuedLevels(gc), Is.EqualTo(new[] { 3 }));
            Assert.That(gc.OwnedTags.GetTagCount("Status.Seq"), Is.EqualTo(1));

            gc.Tick(2f);
            gc.Effects.CloseInstant();
            Assert.That(gc.Effects.ActiveEffects[0].Level, Is.EqualTo(3));
            Assert.That(gc.Effects.QueuedEffects.Count, Is.EqualTo(0));
        }

        [Test]
        public void Restore_StartsTheLoopingCuesOfARestorePromotedSuccessor_Once()
        {
            var seq = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(seq);
            seq.Populate("SeqCue", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(2f), default,
                ExecutionPolicy.RunInSequence, 0, new List<ModifierDefinition>(), new List<string> { "Status.Seq" }, null,
                new List<string> { "GameplayCue.Seq" });
            var snapshot = CaptureQueueOfThree(seq);
            var gc = NewController();
            gc.RestoreSnapshot(new GCSnapshot());
            bool removed = false;
            gc.OwnedTags.OnTagChanged += (tag, added) =>
            {
                if (!added || removed) return;
                removed = true;
                gc.RemoveEffect(gc.Effects.ActiveEffects[0].Handle);
            };
            var adds = new List<int>();
            gc.OnGameplayCue += ev => { if (ev.Type == Jbltx.Ugas.Cues.CueNotifyType.Add) adds.Add(ev.EffectHandle); };

            gc.RestoreSnapshot(snapshot);

            Assert.That(removed, Is.True);
            Assert.That(gc.Effects.ActiveEffects[0].Level, Is.EqualTo(2));
            Assert.That(adds, Is.EqualTo(new[] { gc.Effects.ActiveEffects[0].Handle }));
        }

        [Test]
        public void Restore_RecalculatesBetweenPromotions_OfDifferentQueues()
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Power", DefaultBaseValue = 10f, Category = AttributeCategory.Statistic },
                new AttributeDefinition { Name = "Out", DefaultBaseValue = 0f, Category = AttributeCategory.Statistic },
            });
            var buff = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(buff);
            buff.Populate("Buff", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(2f), default,
                ExecutionPolicy.RunInSequence, 0, new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Power", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(10f) },
                }, new List<string> { "Status.Buff" }, null, null);
            var dot = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(dot);
            dot.Populate("Dot", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(2f),
                new PeriodDefinition { Period = 1f, ExecuteOnApplication = true }, ExecutionPolicy.RunInSequence, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition
                    {
                        Attribute = "Out", Operation = ModifierOp.Add,
                        Magnitude = new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "Power", Coefficient = 1f },
                    },
                }, new List<string> { "Status.Dot" }, null, null);

            UgasController WithSet()
            {
                var c = NewController();
                c.RegisterAttributeSet(new RuntimeAttributeSet(set));
                return c;
            }

            var source = WithSet();
            source.ApplyEffect(buff, 1);
            source.ApplyEffect(buff, 2);
            source.ApplyEffect(dot, 1);
            source.ApplyEffect(dot, 2);
            source.Tick(0.5f);
            var snapshot = source.CaptureSnapshot();
            float outBefore = source.GetBaseValue("Out");

            var gc = WithSet();
            gc.RestoreSnapshot(gc.CaptureSnapshot());
            // Remove each queue's restored head once, as soon as it grants its tag.
            var removedHeads = new HashSet<GameplayEffectDefinition>();
            gc.OwnedTags.OnTagChanged += (tag, added) =>
            {
                if (!added) return;
                foreach (var a in new List<ActiveGameplayEffect>(gc.Effects.ActiveEffects))
                    if (removedHeads.Add(a.Definition)) gc.RemoveEffect(a.Handle);
            };

            gc.RestoreSnapshot(snapshot);

            // The promoted Buff (+10) counts before the promoted Dot executes on application: 10 + 10 = 20.
            Assert.That(gc.GetCurrentValue("Power"), Is.EqualTo(20f).Within(1e-4f));
            Assert.That(gc.GetBaseValue("Out"), Is.EqualTo(outBefore + 20f).Within(1e-4f));
        }

        [Test]
        public void Restore_RejectsAGapInQueueIndex_AndChangesNothing()
        {
            var snapshot = CaptureQueueOfThree(Sequence());
            SetQueueIndex(snapshot, 2, 3); // 0, 1, 3

            var gc = NewController();
            Assert.That(Assert.Throws<SnapshotRefusedException>(() => gc.RestoreSnapshot(snapshot)).Reason, Is.EqualTo("malformed"));
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0));
            Assert.That(gc.Effects.QueuedEffects.Count, Is.EqualTo(0));
        }

        [Test]
        public void Restore_RejectsADuplicateQueueIndex()
        {
            var snapshot = CaptureQueueOfThree(Sequence());
            SetQueueIndex(snapshot, 2, 1); // 0, 1, 1

            Assert.That(Assert.Throws<SnapshotRefusedException>(() => NewController().RestoreSnapshot(snapshot)).Reason, Is.EqualTo("malformed"));
        }

        [Test]
        public void Restore_RejectsASequenceRecordWithoutExecutionPolicyState()
        {
            var snapshot = CaptureQueueOfThree(Sequence());
            var r = snapshot.ActiveEffects[1];
            r.ExecutionPolicyState = null;
            snapshot.ActiveEffects[1] = r;
            // Read as a running record, it would also lack the ActivationOrder the others carry (malformed): the
            // document holds one fault only when none carries one (§14.3.5).
            for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
            {
                var x = snapshot.ActiveEffects[i];
                x.ActivationOrder = null;
                snapshot.ActiveEffects[i] = x;
            }

            Assert.That(Assert.Throws<SnapshotRefusedException>(() => NewController().RestoreSnapshot(snapshot)).Reason, Is.EqualTo("content-mismatch"));
        }
    }
}
