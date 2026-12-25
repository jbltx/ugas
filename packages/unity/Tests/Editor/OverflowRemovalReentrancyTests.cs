using System;
using System.Collections.Generic;
using System.Linq;
using Jbltx.Ugas.Cues;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §9.6 ReplaceOldest and §9.1 RemoveEffectsWithTags under reentrant callbacks: the replaced or removed
    /// instance is tracked by identity, a nested rejection does not fail the outer application, and a committed
    /// application finishes its removals before a notification failure is rethrown.
    /// </summary>
    [TestFixture]
    public class OverflowRemovalReentrancyTests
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
            var go = new GameObject("UGAS Reentrancy Test");
            _spawned.Add(go);
            return go.AddComponent<UgasController>();
        }

        private GameplayEffectDefinition Effect(string name, DurationPolicy policy, float duration = 0f, PeriodDefinition period = default,
            string granted = null, string cue = null)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, MagnitudeDefinition.Scalable(duration), period, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), granted != null ? new List<string> { granted } : null, null,
                cue != null ? new List<string> { cue } : null);
            return e;
        }

        private GameplayEffectDefinition Replacing(string cue = null, PeriodDefinition period = default)
        {
            var e = Effect("Replacing", DurationPolicy.Infinite, period: period, granted: "Status.Replacing", cue: cue);
            e.SetMaxInstances(1);
            e.SetOverflowPolicy(OverflowPolicy.ReplaceOldest);
            return e;
        }

        private GameplayEffectDefinition Purge(string cue = null)
        {
            var e = Effect("Purge", DurationPolicy.Instant, cue: cue);
            e.SetRemoveEffectsWithTags(new List<string> { "Debuff" });
            return e;
        }

        [Test]
        public void ReplaceOldest_DoesNotRemoveAnEffectThatReusedTheOldestRecord()
        {
            var gc = NewController();
            var e = Replacing(period: new PeriodDefinition { Period = 1.0, ExecuteOnApplication = true });
            var other = Effect("Other", DurationPolicy.Infinite, granted: "Status.Other");
            var oldest = gc.ApplyEffect(e);
            int oldestHandle = oldest.Handle;
            bool done = false;
            gc.Effects.OnEffectExecuted += (def, _) =>
            {
                if (def != e || done || !gc.Effects.ActiveEffects.Contains(oldest)) return;
                done = true;
                gc.Effects.RemoveEffect(oldestHandle);
                gc.ApplyEffect(other); // reuses the pooled record of the oldest instance
            };

            gc.ApplyEffect(e);

            Assert.That(done, Is.True);
            Assert.That(gc.OwnedTags.GetTagCount("Status.Other"), Is.EqualTo(1));
            Assert.That(gc.OwnedTags.GetTagCount("Status.Replacing"), Is.EqualTo(1));
        }

        // Review PR 121, finding 2: a nested replacement does not pick the instance the outer one is replacing.
        [Test]
        public void ReplaceOldest_NestedReplacementKeepsMaxInstances()
        {
            var gc = NewController();
            var e = Replacing(period: new PeriodDefinition { Period = 1.0, ExecuteOnApplication = true });
            gc.ApplyEffect(e);
            bool reapplied = false;
            gc.Effects.OnEffectExecuted += (def, _) =>
            {
                if (def != e || reapplied) return;
                reapplied = true;
                gc.ApplyEffect(e);
            };

            gc.ApplyEffect(e);

            Assert.That(reapplied, Is.True);
            Assert.That(gc.Effects.ActiveEffects.Count(a => a.Definition == e), Is.EqualTo(1));
            Assert.That(gc.OwnedTags.GetTagCount("Status.Replacing"), Is.EqualTo(1));
            gc.ApplyEffect(e);
            Assert.That(gc.Effects.ActiveEffects.Count(a => a.Definition == e), Is.EqualTo(1));
        }

        [Test]
        public void ReplaceOldest_RemovesTheOldestWhenANotificationThrows()
        {
            var gc = NewController();
            var e = Replacing(cue: "GameplayCue.Replacing", period: new PeriodDefinition { Period = 1.0, ExecuteOnApplication = true });
            int firstHandle = gc.ApplyEffect(e).Handle;
            gc.Effects.OnCue += (tag, type, handle) =>
            {
                if (type == CueNotifyType.Execute) throw new InvalidOperationException("cue");
            };

            Assert.Throws<InvalidOperationException>(() => gc.ApplyEffect(e));

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].Handle, Is.Not.EqualTo(firstHandle));
            Assert.That(gc.OwnedTags.GetTagCount("Status.Replacing"), Is.EqualTo(1));
        }

        private GameplayEffectDefinition Sequence(string name)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(5f), default, ExecutionPolicy.RunInSequence, 0,
                new List<ModifierDefinition>(), new List<string> { "Debuff." + name }, null, null);
            return e;
        }

        private static List<int> PurgeRemovals(UgasController gc, GameplayEffectDefinition purge)
        {
            var removed = new List<int>();
            gc.Effects.OnEffectEvent += ev => { if (ev.Kind == EffectEventKind.Removed) removed.Add(ev.Handle); };
            gc.ApplyEffect(purge);
            return removed;
        }

        // Review PR 121: a restore keeps the waiting instances of different queues in the order they were applied,
        // so RemoveEffectsWithTags removes them in the same order as an uninterrupted run (§9.1, §14.3).
        [Test]
        public void RemoveEffectsWithTags_RemovesRestoredWaitingInstancesInApplicationOrder()
        {
            var a = Sequence("A");
            var b = Sequence("B");
            var purge = Purge();
            var src = NewController();
            src.ApplyEffect(a); // 1, runs
            src.ApplyEffect(b); // 2, runs
            src.ApplyEffect(b); // 3, waits
            src.ApplyEffect(a); // 4, waits
            var snapshot = src.CaptureSnapshot();

            var dst = NewController();
            dst.RestoreSnapshot(snapshot);

            var uninterrupted = PurgeRemovals(src, purge);
            var restored = PurgeRemovals(dst, purge);
            Assert.That(uninterrupted.Take(2), Is.EqualTo(new[] { 3, 4 }));
            Assert.That(restored, Is.EqualTo(uninterrupted));
        }

        [Test]
        public void RemoveEffectsWithTags_NestedRejectionDoesNotFailTheOuterApplication()
        {
            var gc = NewController();
            var purge = Purge();
            var debuff = Effect("Debuff", DurationPolicy.Infinite, granted: "Debuff");
            var invalid = Effect("Invalid", DurationPolicy.HasDuration, duration: 0f);
            gc.ApplyEffect(debuff);
            gc.Effects.OnEffectExecuted += (def, _) => { if (def == purge) gc.ApplyEffect(invalid); };

            gc.ApplyEffect(purge);

            Assert.That(gc.OwnedTags.GetTagCount("Debuff"), Is.EqualTo(0));
        }

        [Test]
        public void RemoveEffectsWithTags_RunsWhenTheApplicationsNotificationThrows()
        {
            var gc = NewController();
            var purge = Purge(cue: "GameplayCue.Purge");
            gc.ApplyEffect(Effect("Debuff", DurationPolicy.Infinite, granted: "Debuff"));
            gc.Effects.OnCue += (tag, type, handle) => { if (tag == "GameplayCue.Purge") throw new InvalidOperationException("cue"); };

            Assert.Throws<InvalidOperationException>(() => gc.ApplyEffect(purge));

            Assert.That(gc.OwnedTags.GetTagCount("Debuff"), Is.EqualTo(0));
        }

        // Review PR 121: a throwing OnEffectExecuted after an Instant commit still runs its removals (§9.1).
        [Test]
        public void RemoveEffectsWithTags_RunsWhenOnEffectExecutedThrows()
        {
            var gc = NewController();
            var purge = Purge();
            gc.ApplyEffect(Effect("Debuff", DurationPolicy.Infinite, granted: "Debuff"));
            gc.Effects.OnEffectExecuted += (def, _) => { if (def == purge) throw new InvalidOperationException("executed"); };

            Assert.Throws<InvalidOperationException>(() => gc.ApplyEffect(purge));

            Assert.That(gc.OwnedTags.GetTagCount("Debuff"), Is.EqualTo(0));
        }

        [Test]
        public void RemoveEffectsWithTags_RemovesEveryTargetWhenOneRemoveCueThrows()
        {
            var gc = NewController();
            gc.ApplyEffect(Effect("DebuffA", DurationPolicy.Infinite, granted: "Debuff", cue: "GameplayCue.A"));
            gc.ApplyEffect(Effect("DebuffB", DurationPolicy.Infinite, granted: "Debuff", cue: "GameplayCue.B"));
            gc.Effects.OnCue += (tag, type, handle) =>
            {
                if (type == CueNotifyType.Remove && tag == "GameplayCue.A") throw new InvalidOperationException("cue");
            };

            Assert.Throws<InvalidOperationException>(() => gc.ApplyEffect(Purge()));

            Assert.That(gc.OwnedTags.GetTagCount("Debuff"), Is.EqualTo(0));
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0));
        }
    }
}
