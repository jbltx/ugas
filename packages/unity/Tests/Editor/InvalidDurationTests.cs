using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §9.1 test 3 / §9.4.2: a HasDuration effect whose Duration resolves to a value that is not finite and
    /// greater than zero fails the application: no instance, no tag, the Rejected event, nothing else.
    /// </summary>
    [TestFixture]
    public class InvalidDurationTests
    {
        private static readonly float[] Invalid = { 0f, -1f, float.NaN, float.PositiveInfinity };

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
            var go = new GameObject("UGAS InvalidDuration Test");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.Effects.OnEffectEvent += e => _events.Add(e);
            return gc;
        }

        private GameplayEffectDefinition Effect(MagnitudeDefinition duration, ExecutionPolicy exec = ExecutionPolicy.RunInParallel)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("Timed", DurationPolicy.HasDuration, duration, default, exec, 0,
                new List<ModifierDefinition>(), new List<string> { "Status.Timed" }, null, null);
            return e;
        }

        private static MagnitudeDefinition ByCaller() =>
            new MagnitudeDefinition { Type = MagnitudeType.SetByCaller, DataTag = "Data.Duration", Value = 5f };

        private static Dictionary<string, float> Caller(float v) => new Dictionary<string, float> { { "Data.Duration", v } };

        private void AssertRefused(UgasController gc, ActiveGameplayEffect result, int active, int tags)
        {
            Assert.That(result, Is.Null);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(active));
            Assert.That(gc.OwnedTags.GetTagCount("Status.Timed"), Is.EqualTo(tags));
            Assert.That(_events[_events.Count - 1].Kind, Is.EqualTo(EffectEventKind.Rejected));
        }

        [TestCaseSource(nameof(Invalid))]
        public void Direct_InvalidDuration_IsRefused(float d)
        {
            var gc = NewController();
            AssertRefused(gc, gc.ApplyEffect(Effect(MagnitudeDefinition.Scalable(d))), 0, 0);
            Assert.That(_events.Count, Is.EqualTo(1));
        }

        [TestCaseSource(nameof(Invalid))]
        public void SetByCaller_InvalidDuration_IsRefused(float d)
        {
            var gc = NewController();
            AssertRefused(gc, gc.ApplyEffect(Effect(ByCaller()), 1, null, Caller(d)), 0, 0);
        }

        [TestCaseSource(nameof(Invalid))]
        public void Queued_InvalidDuration_IsRefusedAndQueuesNothing(float d)
        {
            var gc = NewController();
            var e = Effect(ByCaller(), ExecutionPolicy.RunInSequence);
            var running = gc.ApplyEffect(e, 1, null, Caller(3f));
            Assert.That(running, Is.Not.Null);

            AssertRefused(gc, gc.ApplyEffect(e, 1, null, Caller(d)), 1, 1);

            // Nothing was queued: once the running instance expires, nothing takes its place.
            gc.Effects.Tick(4f);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0));
            Assert.That(gc.OwnedTags.GetTagCount("Status.Timed"), Is.EqualTo(0));
        }

        [TestCaseSource(nameof(Invalid))]
        public void Merge_InvalidDuration_IsRefusedAndKeepsTheInstance(float d)
        {
            var gc = NewController();
            var e = Effect(ByCaller(), ExecutionPolicy.RunInMerge);
            var running = gc.ApplyEffect(e, 1, null, Caller(3f));
            double expires = running.ExpiresAt;

            AssertRefused(gc, gc.ApplyEffect(e, 1, null, Caller(d)), 1, 1);
            Assert.That(running.InstanceCount, Is.EqualTo(1));
            Assert.That(running.ExpiresAt, Is.EqualTo(expires));
        }

        [Test]
        public void ValidDuration_StillApplies()
        {
            var gc = NewController();
            Assert.That(gc.ApplyEffect(Effect(ByCaller()), 1, null, Caller(0.5f)), Is.Not.Null);
            Assert.That(gc.OwnedTags.GetTagCount("Status.Timed"), Is.EqualTo(1));
        }

        [TestCase("0")]
        [TestCase("-1")]
        [TestCase(".nan")]
        [TestCase(".inf")]
        public void Import_StaticInvalidDuration_IsAnError(string value)
        {
            string yaml = "name: GE_Bad\ndurationPolicy: HasDuration\nduration:\n  type: ScalableFloat\n  value: " + value + "\n";
            var built = UgasSpecImporter.BuildAll(yaml, "bad.ugasentity", out var errors);
            Assert.That(built, Is.Empty);
            Assert.That(errors.Count, Is.EqualTo(1));
            StringAssert.Contains("finite", errors[0]); // a non-number is reported as such, others by ValidateEffect
        }

        [Test]
        public void Import_StaticValidDuration_Imports()
        {
            const string yaml = "name: GE_Ok\ndurationPolicy: HasDuration\nduration:\n  type: ScalableFloat\n  value: 2\n";
            var built = UgasSpecImporter.BuildAll(yaml, "ok.ugasentity", out var errors);
            foreach (var o in built) _spawned.Add(o);
            Assert.That(errors, Is.Empty);
            Assert.That(built.Count, Is.EqualTo(1));
        }
    }
}
