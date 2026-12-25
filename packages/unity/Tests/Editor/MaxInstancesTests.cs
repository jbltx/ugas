using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §9.6 MaxInstances: at the cap (active + queued), a further application fails, changes nothing and
    /// raises Rejected; RunInMerge ignores the cap; no cap means unbounded.
    /// </summary>
    [TestFixture]
    public class MaxInstancesTests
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
            var go = new GameObject("UGAS MaxInstances Test");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.Effects.OnEffectEvent += e => _events.Add(e);
            return gc;
        }

        private GameplayEffectDefinition Effect(ExecutionPolicy exec, int maxInstances)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("Capped", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(5f), default, exec, 0,
                new List<ModifierDefinition>(), new List<string> { "Status.Capped" }, null, null);
            e.SetMaxInstances(maxInstances);
            return e;
        }

        [Test]
        public void Parallel_AtCap_RejectsAndChangesNothing()
        {
            var gc = NewController();
            var e = Effect(ExecutionPolicy.RunInParallel, 2);

            Assert.That(gc.ApplyEffect(e), Is.Not.Null);
            Assert.That(gc.ApplyEffect(e), Is.Not.Null);
            Assert.That(gc.ApplyEffect(e), Is.Null);

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(2));
            Assert.That(gc.OwnedTags.GetTagCount("Status.Capped"), Is.EqualTo(2));
            Assert.That(_events[_events.Count - 1].Kind, Is.EqualTo(EffectEventKind.Rejected));
        }

        [Test]
        public void Sequence_QueuedInstancesCountTowardTheCap()
        {
            var gc = NewController();
            var e = Effect(ExecutionPolicy.RunInSequence, 2);

            gc.ApplyEffect(e);                       // runs
            gc.ApplyEffect(e);                       // queued
            Assert.That(gc.ApplyEffect(e), Is.Null); // active + queued = 2
            Assert.That(_events[_events.Count - 1].Kind, Is.EqualTo(EffectEventKind.Rejected));
        }

        [Test]
        public void Merge_IgnoresTheCap()
        {
            var gc = NewController();
            var e = Effect(ExecutionPolicy.RunInMerge, 1);

            var first = gc.ApplyEffect(e);
            var second = gc.ApplyEffect(e);

            Assert.That(second, Is.SameAs(first));
            Assert.That(_events[_events.Count - 1].Kind, Is.EqualTo(EffectEventKind.Merged));
        }

        [Test]
        public void NoCap_IsUnbounded()
        {
            var gc = NewController();
            var e = Effect(ExecutionPolicy.RunInParallel, 0);
            for (int i = 0; i < 5; i++) Assert.That(gc.ApplyEffect(e), Is.Not.Null);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(5));
        }
    }
}
