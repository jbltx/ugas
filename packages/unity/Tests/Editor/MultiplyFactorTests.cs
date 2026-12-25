using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Spec 1.0.0-draft.34 (§5.2, §5.3, §9.4.1): a <c>Multiply</c> magnitude is a factor. Same-channel modifiers add
    /// their bonuses (f − 1), a channel of one modifier and a modifier with no channel are f, 0 writes 0, and a
    /// Snapshot magnitude restored from a save is taken again from the value it read.
    /// </summary>
    [TestFixture]
    public class MultiplyFactorTests
    {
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

        private GameplayEffectDefinition Multiply(string name, MagnitudeDefinition magnitude, string channel = null,
            DurationPolicy policy = DurationPolicy.Infinite)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Attack", Operation = ModifierOp.Multiply, Magnitude = magnitude, Channel = channel },
                }, null, null, null);
            return e;
        }

        [Test]
        public void SameChannel_AddsBonuses_OtherChannelsAndNoChannelMultiply()
        {
            var gc = Controller(0f, 100f);
            gc.ApplyEffect(Multiply("GE_Fire", MagnitudeDefinition.Scalable(1.2f), "Gear"));
            gc.ApplyEffect(Multiply("GE_Elite", MagnitudeDefinition.Scalable(1.15f), "Gear"));
            gc.ApplyEffect(Multiply("GE_Legendary", MagnitudeDefinition.Scalable(1.5f), "Legendary"));
            gc.ApplyEffect(Multiply("GE_Rage", MagnitudeDefinition.Scalable(2f)));
            Assert.That(gc.GetCurrentValue("Attack"), Is.EqualTo(100f * 1.35f * 1.5f * 2f).Within(1e-3f));
        }

        // A channel that holds one modifier is that modifier's factor exactly: 1 + (1e-8 − 1) is 0 in single precision.
        [Test]
        public void SingleModifierChannel_IsItsFactor()
        {
            var gc = Controller(0f, 100f);
            gc.ApplyEffect(Multiply("GE_Tiny", MagnitudeDefinition.Scalable(1e-8f), "Gear"));
            Assert.That(gc.GetCurrentValue("Attack"), Is.EqualTo(100f * 1e-8f));
        }

        [Test]
        public void FactorZero_ZeroesTheCurrentValue_AndTheBaseValue()
        {
            var gc = Controller(0f, 100f);
            var held = gc.ApplyEffect(Multiply("GE_Freeze", MagnitudeDefinition.Scalable(0f), "Gear"));
            Assert.That(gc.GetCurrentValue("Attack"), Is.EqualTo(0f));
            gc.RemoveEffect(held.Handle);
            Assert.That(gc.GetCurrentValue("Attack"), Is.EqualTo(100f));
            gc.ApplyEffect(Multiply("GE_Wipe", MagnitudeDefinition.Scalable(0f), policy: DurationPolicy.Instant));
            Assert.That(gc.GetBaseValue("Attack"), Is.EqualTo(0f));
        }

        // An AttributeBased Multiply of +10% per Charisma point is coefficient 0.1 with postMultiplyAdditive 1.
        private static MagnitudeDefinition PerCharisma() => new MagnitudeDefinition
        {
            Type = MagnitudeType.AttributeBased, BackingAttribute = "Charisma", Source = MagnitudeSource.Target,
            Coefficient = 0.1f, PostMultiplyAdditive = 1f, Snapshot = true,
        };

        [Test]
        public void SnapshotMultiply_RestoresTheSameFactor()
        {
            var gc = Controller(10f, 50f);
            gc.ApplyEffect(Multiply("GE_Inspire", PerCharisma()));
            Assert.That(gc.GetCurrentValue("Attack"), Is.EqualTo(100f).Within(1e-4f));
            var snapshot = gc.CaptureSnapshot();
            gc.RestoreSnapshot(snapshot);
            Assert.That(gc.GetCurrentValue("Attack"), Is.EqualTo(100f).Within(1e-4f));
        }

        // A save written before draft.34 kept the old bonus (1.0 for a x2). The value the capture read is kept too, so
        // the factor is taken again from it with the converted effect.
        [Test]
        public void SnapshotMultiply_FromAnOldSave_IsTakenAgainFromTheValueItRead()
        {
            var gc = Controller(10f, 50f);
            gc.ApplyEffect(Multiply("GE_Inspire", PerCharisma()));
            var snapshot = gc.CaptureSnapshot();
            for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
            {
                var r = snapshot.ActiveEffects[i];
                Assert.That(r.CapturedValues, Is.Not.Null);
                Assert.That(r.CapturedValues[0], Is.EqualTo(10f));
                r.CapturedMagnitudes = new[] { 1f }; // the old bonus
                snapshot.ActiveEffects[i] = r;
            }
            gc.RestoreSnapshot(snapshot);
            Assert.That(gc.GetCurrentValue("Attack"), Is.EqualTo(100f).Within(1e-4f));
        }
    }
}
