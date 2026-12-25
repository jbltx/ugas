using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §9.2/§9.3: a periodic effect's Add, AddPost and Override act only through its executions, which write
    /// the Base Value. They are not held as Current-Value modifiers, so they never count twice and nothing
    /// returns at expiry. Its Multiply is never executed: it stays a Current-Value modifier (live unless
    /// Snapshot, §9.4.2) for the effect's lifetime. A non-periodic durational modifier is live and reverts.
    /// </summary>
    [TestFixture]
    public class PeriodicModifierTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController Owner(float health)
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Test", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Health", DefaultBaseValue = health, Category = AttributeCategory.Resource },
                new AttributeDefinition { Name = "Power", DefaultBaseValue = 0.5f, Category = AttributeCategory.Statistic },
            });
            var go = new GameObject("Owner");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            return gc;
        }

        private GameplayEffectDefinition Effect(string name, double period, float duration, params ModifierDefinition[] mods)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(duration),
                new PeriodDefinition { Period = period }, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(mods), null, null, null);
            return e;
        }

        private static ModifierDefinition Mod(ModifierOp op, float magnitude) =>
            new ModifierDefinition { Attribute = "Health", Operation = op, Magnitude = MagnitudeDefinition.Scalable(magnitude) };

        [Test]
        public void PeriodicAdd_IsNotALiveModifier_AndDoesNotRevert()
        {
            var gc = Owner(100f);
            gc.ApplyEffect(Effect("Burn", 1.0, 5f, Mod(ModifierOp.Add, -10f)));

            gc.Tick(0.5f); gc.Effects.CloseInstant();
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(100f).Within(1e-4f), "nothing held before the first execution");

            gc.Tick(0.5f); gc.Effects.CloseInstant();
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(90f).Within(1e-4f));
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(90f).Within(1e-4f), "the execution counts once, not twice");

            gc.Tick(5f); gc.Effects.CloseInstant();
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(50f).Within(1e-4f));
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(50f).Within(1e-4f), "nothing returns at expiry");
        }

        private static ModifierDefinition PowerMultiply(bool snapshot) => new ModifierDefinition
        {
            Attribute = "Health", Operation = ModifierOp.Multiply,
            Magnitude = new MagnitudeDefinition
            {
                Type = MagnitudeType.AttributeBased, BackingAttribute = "Power", Source = MagnitudeSource.Source,
                Coefficient = 1f, PostMultiplyAdditive = 1f, Snapshot = snapshot,
            },
        };

        private GameplayEffectDefinition PowerBuff(float add)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("PowerBuff", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Power", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(add) },
                }, null, null, null);
            return e;
        }

        [Test]
        public void PeriodicMultiply_IsHeldAsCurrentValue_AndWithdrawnAtExpiry()
        {
            // Mixed: the Add is executed into the base on each period, the Multiply is held.
            var gc = Owner(100f);
            gc.ApplyEffect(Effect("Fever", 1.0, 2f, Mod(ModifierOp.Add, -5f), Mod(ModifierOp.Multiply, 1.5f)));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(100f).Within(1e-4f));
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(150f).Within(1e-4f), "held from application");

            gc.Tick(1f); gc.Effects.CloseInstant();
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(95f).Within(1e-4f), "Multiply never reaches the base");
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(142.5f).Within(1e-4f));

            gc.Tick(2f); gc.Effects.CloseInstant();
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(90f).Within(1e-4f));
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(90f).Within(1e-4f), "withdrawn at expiry");
        }

        [Test]
        public void PeriodicMultiply_LiveMagnitude_FollowsSourceAttribute()
        {
            var target = Owner(100f);
            var source = Owner(100f);
            target.ApplyEffect(Effect("Hex", 1.0, 10f, PowerMultiply(false)), 1, source);
            Assert.That(target.GetCurrentValue("Health"), Is.EqualTo(150f).Within(1e-4f));

            source.ApplyEffect(PowerBuff(0.5f));
            Assert.That(target.GetCurrentValue("Health"), Is.EqualTo(200f).Within(1e-4f), "live: follows the source");
            Assert.That(target.GetBaseValue("Health"), Is.EqualTo(100f).Within(1e-4f));
        }

        [Test]
        public void PeriodicMultiply_SnapshotMagnitude_KeepsCapturedValue()
        {
            var target = Owner(100f);
            var source = Owner(100f);
            target.ApplyEffect(Effect("Hex", 1.0, 10f, PowerMultiply(true)), 1, source);
            Assert.That(target.GetCurrentValue("Health"), Is.EqualTo(150f).Within(1e-4f));

            source.ApplyEffect(PowerBuff(0.5f));
            Assert.That(target.GetCurrentValue("Health"), Is.EqualTo(150f).Within(1e-4f), "Snapshot: captured at application");
        }

        // Power 0.5, held Multiply Power x2 -> 1.0; the periodic Health Add reads Power x 10 (live, target).
        private GameplayEffectDefinition PoweredRegen(ExecutionPolicy policy)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("Regen", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(1f),
                new PeriodDefinition { Period = 1.0, ExecuteOnApplication = true }, policy, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Power", Operation = ModifierOp.Multiply, Magnitude = MagnitudeDefinition.Scalable(2f) },
                    new ModifierDefinition
                    {
                        Attribute = "Health", Operation = ModifierOp.Add,
                        Magnitude = new MagnitudeDefinition
                        {
                            Type = MagnitudeType.AttributeBased, BackingAttribute = "Power", Source = MagnitudeSource.Target, Coefficient = 10f,
                        },
                    },
                }, null, null, null);
            return e;
        }

        [Test]
        public void ExecuteOnApplication_ReadsHeldMultiply_OnActivation()
        {
            var gc = Owner(0f);
            gc.ApplyEffect(PoweredRegen(ExecutionPolicy.RunInParallel));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(10f).Within(1e-4f), "the execution on application sees Power 1.0");
            gc.Tick(1f); gc.Effects.CloseInstant();
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(20f).Within(1e-4f));
        }

        [Test]
        public void ExecuteOnApplication_ReadsHeldMultiply_OnSequencePromotion()
        {
            var gc = Owner(0f);
            var regen = PoweredRegen(ExecutionPolicy.RunInSequence);
            gc.ApplyEffect(regen);
            gc.ApplyEffect(regen);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(10f).Within(1e-4f));
            // t=1: the first instance executes then expires; the queued one is promoted and executes on application.
            gc.Tick(1f); gc.Effects.CloseInstant();
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(30f).Within(1e-4f), "the promoted instance sees Power 1.0");
        }

        [Test]
        public void NonPeriodicAdd_IsLive_AndReverts()
        {
            var gc = Owner(100f);
            gc.ApplyEffect(Effect("Weaken", 0.0, 5f, Mod(ModifierOp.Add, -10f)));
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(90f).Within(1e-4f));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(100f).Within(1e-4f));

            gc.Tick(5f); gc.Effects.CloseInstant();
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(100f).Within(1e-4f));
        }
    }
}
