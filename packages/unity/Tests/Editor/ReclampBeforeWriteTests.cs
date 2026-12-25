using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §5.2/§5.4: a Base Value write first re-clamps the stored Base Value to the current bounds, then
    /// operates, then clamps. A bound that drops does not itself rewrite the Base Value; the next write
    /// does (B06: 150 -> 100 -> 70).
    /// </summary>
    [TestFixture]
    public class ReclampBeforeWriteTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController Owner()
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Test", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "MaxHealth", DefaultBaseValue = 100f, Category = AttributeCategory.Statistic },
                new AttributeDefinition
                {
                    Name = "Health", DefaultBaseValue = 100f, Category = AttributeCategory.Resource,
                    Min = AttributeBound.FromLiteral(0f), Max = AttributeBound.FromReference("MaxHealth"),
                },
            });
            var go = new GameObject("Owner");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            gc.RecalculateAttributes();
            return gc;
        }

        private GameplayEffectDefinition Effect(string name, DurationPolicy policy, float duration, string attr, ModifierOp op, float magnitude)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, MagnitudeDefinition.Scalable(duration), default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = attr, Operation = op, Magnitude = MagnitudeDefinition.Scalable(magnitude) } },
                null, null, null);
            return e;
        }

        // Raises MaxHealth to 150 for 5s, heals Health's Base to 150, then lets the buff expire.
        private UgasController OverCapAfterBuff()
        {
            var gc = Owner();
            gc.ApplyEffect(Effect("Vigor", DurationPolicy.HasDuration, 5f, "MaxHealth", ModifierOp.Add, 50f));
            gc.ApplyEffect(Effect("Heal", DurationPolicy.Instant, 0f, "Health", ModifierOp.Add, 50f));
            gc.Tick(6f);
            gc.Effects.CloseInstant();
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(150f).Within(1e-4f), "the bound dropping does not rewrite the Base Value (B07)");
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(100f).Within(1e-4f));
            return gc;
        }

        [Test]
        public void InstantAdd_ReclampsTheStoredBaseFirst()
        {
            var gc = OverCapAfterBuff();
            gc.ApplyEffect(Effect("Hit", DurationPolicy.Instant, 0f, "Health", ModifierOp.Add, -30f));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(70f).Within(1e-4f), "150 -> 100 -> 70, not 120");
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(70f).Within(1e-4f));
        }

        [Test]
        public void InstantMultiply_ReclampsTheStoredBaseFirst()
        {
            var gc = OverCapAfterBuff();
            gc.ApplyEffect(Effect("Halve", DurationPolicy.Instant, 0f, "Health", ModifierOp.Multiply, 0.5f));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(50f).Within(1e-4f), "150 -> 100 -> x0.5 = 50, not 75");
        }
    }
}
