using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// The effect event hook: every applied / executed / expired / removed / merged / queued / rejected
    /// event is raised once, with its due time on the effects clock (§9.3 rule 1), not the tick time.
    /// Also covers the §7.2 AllTagCounts accessor.
    /// </summary>
    [TestFixture]
    public class EffectEventTests
    {
        private readonly List<Object> _spawned = new List<Object>();
        private readonly List<EffectEvent> _events = new List<EffectEvent>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
            _events.Clear();
        }

        private UgasController NewController()
        {
            var go = new GameObject("UGAS Event Test");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.Effects.OnEffectEvent += e => _events.Add(e);
            return gc;
        }

        private GameplayEffectDefinition Effect(string name, DurationPolicy policy, float duration = 0f,
            float period = 0f, bool executeOnApplication = false, ExecutionPolicy exec = ExecutionPolicy.RunInParallel,
            List<string> granted = null, List<string> required = null)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, MagnitudeDefinition.Scalable(duration),
                new PeriodDefinition { Period = period, ExecuteOnApplication = executeOnApplication },
                exec, 0, new List<ModifierDefinition>(), granted, required, null);
            return e;
        }

        private string Log()
        {
            var parts = new List<string>();
            foreach (var e in _events) parts.Add($"{e.Kind}@{e.DueTime:0.###}");
            return string.Join(" ", parts);
        }

        [Test]
        public void Periodic_ExecutionsAndExpiry_CarryTheirDueTime_NotTheTickTime()
        {
            var gc = NewController();
            gc.Tick(1f);
            gc.ApplyEffect(Effect("Regen", DurationPolicy.HasDuration, duration: 3f, period: 1f, executeOnApplication: true));
            // 0.75 steps end at 1.75, 2.5, 3.25, 4: no tick lands on 2 or 3, yet the events report 2 and 3.
            for (int i = 0; i < 4; i++) gc.Tick(0.75f);
            gc.Effects.CloseInstant(); // the execution and expiry due at 4 are pending until the instant closes

            Assert.That(Log(), Is.EqualTo("Applied@1 Executed@1 Executed@2 Executed@3 Executed@4 Expired@4"));
        }

        [Test]
        public void Subscriber_RemovingAnotherEffectOnExpiry_IsSafe_AndSeesCommittedState()
        {
            var gc = NewController();
            var other = gc.ApplyEffect(Effect("Other", DurationPolicy.Infinite, granted: new List<string> { "State.Other" }));
            int otherHandle = other.Handle;
            gc.ApplyEffect(Effect("Short", DurationPolicy.HasDuration, duration: 1f));
            gc.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Expired) gc.Effects.RemoveEffect(otherHandle); };

            Assert.DoesNotThrow(() => { gc.Tick(1f); gc.Effects.CloseInstant(); });
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0));
            Assert.That(Log(), Is.EqualTo("Applied@0 Applied@0 Expired@1 Removed@1"));
        }

        [Test]
        public void Subscriber_RemovingTheNewEffectOnApplied_DoesNotLeakTags()
        {
            var gc = NewController();
            gc.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Applied) gc.Effects.RemoveEffect(e.Handle); };
            gc.ApplyEffect(Effect("Buff", DurationPolicy.Infinite, granted: new List<string> { "State.Buff" }));

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0));
            Assert.That(gc.OwnedTags.GetTagCount("State.Buff"), Is.EqualTo(0));
        }

        [Test]
        public void RunInSequence_PromotedMidTick_StartsAtItsPredecessorsExpiry()
        {
            var gc = NewController();
            var seq = Effect("Seq", DurationPolicy.HasDuration, duration: 1f, period: 0.5f, exec: ExecutionPolicy.RunInSequence);
            gc.ApplyEffect(seq);
            gc.ApplyEffect(seq);
            gc.Tick(1.25f);
            gc.Tick(0.5f);
            gc.Tick(0.5f);

            Assert.That(Log(), Is.EqualTo(
                "Applied@0 Queued@0 Executed@0.5 Executed@1 Expired@1 Applied@1 Executed@1.5 Executed@2 Expired@2"));
        }

        [Test]
        public void Instant_RaisesAppliedOnly()
        {
            var gc = NewController();
            gc.ApplyEffect(Effect("Hit", DurationPolicy.Instant));
            Assert.That(Log(), Is.EqualTo("Applied@0"));
        }

        [Test]
        public void Merge_Queue_Remove_Reject_AreReported()
        {
            var gc = NewController();
            var merge = Effect("Merge", DurationPolicy.HasDuration, duration: 5f, exec: ExecutionPolicy.RunInMerge);
            var seq = Effect("Seq", DurationPolicy.HasDuration, duration: 2f, exec: ExecutionPolicy.RunInSequence);
            var gated = Effect("Gated", DurationPolicy.Instant, required: new List<string> { "State.Ready" });

            var first = gc.ApplyEffect(merge);
            gc.ApplyEffect(merge);
            gc.ApplyEffect(seq);
            var queued = gc.ApplyEffect(seq);
            gc.ApplyEffect(gated);
            gc.RemoveEffect(first.Handle);
            gc.Tick(2f); // Seq #1 expires at 2, the queued one starts at 2
            gc.Effects.CloseInstant();

            var kinds = new List<string>();
            foreach (var e in _events) kinds.Add($"{e.Kind}:{e.EffectName}");
            Assert.That(kinds, Is.EqualTo(new[]
            {
                "Applied:Merge", "Merged:Merge", "Applied:Seq", "Queued:Seq", "Rejected:Gated",
                "Removed:Merge", "Expired:Seq", "Applied:Seq",
            }));
            Assert.That(_events[7].Handle, Is.EqualTo(queued.Handle));
            Assert.That(_events[7].DueTime, Is.EqualTo(2.0).Within(1e-6));
        }

        [Test]
        public void AllTagCount_CountsDescendantGrants()
        {
            var gc = NewController();
            gc.ApplyEffect(Effect("A", DurationPolicy.Infinite, granted: new List<string> { "Status.Buff.Haste" }));
            gc.ApplyEffect(Effect("B", DurationPolicy.Infinite, granted: new List<string> { "Status.Buff.Shield" }));

            Assert.That(gc.OwnedTags.GetTagCount("Status.Buff"), Is.EqualTo(0));
            Assert.That(gc.OwnedTags.GetAllTagCount("Status.Buff"), Is.EqualTo(2));
            Assert.That(gc.OwnedTags.GetAllTagCount("Status"), Is.EqualTo(2));
            Assert.That(gc.OwnedTags.GetAllTagCount("Status.Buff.Haste"), Is.EqualTo(1));
        }
    
        [Test]
        public void ApplyEffect_WhoseInstanceASubscriberRemoved_ReturnsNull_NotTheRecycledRecord()
        {
            var gc = NewController();
            var a = Effect("A", DurationPolicy.Infinite);
            var b = Effect("B", DurationPolicy.Infinite);
            bool done = false;
            gc.Effects.OnEffectEvent += e =>
            {
                if (done || e.Kind != EffectEventKind.Applied || e.EffectName != "A") return;
                done = true;
                gc.Effects.RemoveEffect(e.Handle);
                gc.Effects.ApplyEffect(b);
            };

            var returned = gc.Effects.ApplyEffect(a);

            Assert.That(returned, Is.Null);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].Definition, Is.EqualTo(b));
        }

        [Test]
        public void PeriodicEffect_RemovedByItsOwnExecution_ReportsItsIdentity_AndStopsAdvancing()
        {
            var gc = NewController();
            var p = Effect("Periodic", DurationPolicy.Infinite, period: 1f);
            int handle = gc.Effects.ApplyEffect(p).Handle;
            gc.Effects.OnEffectExecuted += (def, lvl) => gc.Effects.RemoveEffect(handle);

            Assert.DoesNotThrow(() => gc.Tick(3f));

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0));
            Assert.That(_events.Count, Is.EqualTo(3));
            Assert.That(_events[1].Kind, Is.EqualTo(EffectEventKind.Executed));
            Assert.That(_events[1].EffectName, Is.EqualTo("Periodic"));
            Assert.That(_events[1].Handle, Is.EqualTo(handle));
            Assert.That(_events[2].Kind, Is.EqualTo(EffectEventKind.Removed));
            Assert.That(_events[2].Handle, Is.EqualTo(handle));
        }
}
}
