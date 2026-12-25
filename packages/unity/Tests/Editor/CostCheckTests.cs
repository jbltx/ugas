using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §8.3 cost check through <see cref="UgasController.CanAfford"/>: the cost's modifiers are applied to
    /// each Base Value in authored order, unclamped, and every result must stay at or above the resolved Min
    /// (0 when the attribute has none).
    /// </summary>
    [TestFixture]
    public class CostCheckTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController Controller(params AttributeDefinition[] attrs)
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("CostSet", null, new List<AttributeDefinition>(attrs));
            var go = new GameObject("Cost");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            gc.RecalculateAttributes();
            return gc;
        }

        private static AttributeDefinition Attr(string name, float baseValue, AttributeBound min = default, AttributeBound max = default) =>
            new AttributeDefinition { Name = name, DefaultBaseValue = baseValue, Min = min, Max = max };

        private GameplayEffectDefinition Cost(params (string attr, ModifierOp op, float mag)[] mods)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            var list = new List<ModifierDefinition>();
            foreach (var m in mods)
                list.Add(new ModifierDefinition { Attribute = m.attr, Operation = m.op, Magnitude = MagnitudeDefinition.Scalable(m.mag) });
            e.Populate("Cost", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0, list, null, null, null);
            return e;
        }

        [Test]
        public void MissingResourceAttribute_IsNotAffordable() =>
            Assert.That(Controller(Attr("Mana", 100)).CanAfford(Cost(("Stamina", ModifierOp.Add, -1))), Is.False);

        [Test]
        public void NullCost_IsAffordable() => Assert.That(Controller(Attr("Mana", 0)).CanAfford(null), Is.True);

        [Test]
        public void ExactSpendToZero_IsAffordable_OneMore_IsNot()
        {
            var gc = Controller(Attr("Mana", 75));
            Assert.That(gc.CanAfford(Cost(("Mana", ModifierOp.Add, -75))), Is.True);
            Assert.That(gc.CanAfford(Cost(("Mana", ModifierOp.Add, -76))), Is.False);
        }

        [Test]
        public void ReadsBaseValue_NotTheBuffedCurrentValue()
        {
            var gc = Controller(Attr("Mana", 50));
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("Buff", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Mana", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(100) } },
                null, null, null);
            gc.ApplyEffect(e);
            Assert.That(gc.GetCurrentValue("Mana"), Is.EqualTo(150f));
            Assert.That(gc.CanAfford(Cost(("Mana", ModifierOp.Add, -60))), Is.False);
        }

        [Test]
        public void ComparesAgainstTheResolvedMin()
        {
            var gc = Controller(Attr("Stamina", 30, min: AttributeBound.FromLiteral(10)));
            Assert.That(gc.CanAfford(Cost(("Stamina", ModifierOp.Add, -20))), Is.True);
            Assert.That(gc.CanAfford(Cost(("Stamina", ModifierOp.Add, -21))), Is.False);
        }

        [Test]
        public void ModifiersOnOneAttribute_AreCumulative_InAuthoredOrder()
        {
            var gc = Controller(Attr("Gold", 100));
            // Each spend alone is affordable; together they are not.
            Assert.That(gc.CanAfford(Cost(("Gold", ModifierOp.Add, -60), ("Gold", ModifierOp.Add, -60))), Is.False);
            // Multiply then Add: 100 * 0.5 - 50 = 0, affordable; Add then Multiply: (100 - 50) * 0.5 = 25.
            Assert.That(gc.CanAfford(Cost(("Gold", ModifierOp.Multiply, 0.5f), ("Gold", ModifierOp.Add, -50))), Is.True);
            Assert.That(gc.CanAfford(Cost(("Gold", ModifierOp.Multiply, 0.5f), ("Gold", ModifierOp.Add, -51))), Is.False);
        }

        [Test]
        public void Override_IsCheckedUnclamped()
        {
            var gc = Controller(Attr("Heat", 10));
            Assert.That(gc.CanAfford(Cost(("Heat", ModifierOp.Override, -1))), Is.False);
            Assert.That(gc.CanAfford(Cost(("Heat", ModifierOp.Override, 0))), Is.True);
        }

        private GameplayEffectDefinition CostWith(MagnitudeDefinition magnitude)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("Cost", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Mana", Operation = ModifierOp.Add, Magnitude = magnitude } },
                null, null, null);
            return e;
        }

        [Test]
        public void SetByCallerCost_WithoutItsKey_IsNotAffordable_AndDoesNotThrow()
        {
            var gc = Controller(Attr("Mana", 100));
            var cost = CostWith(new MagnitudeDefinition { Type = MagnitudeType.SetByCaller, DataTag = "Data.Cost", Value = -10 });
            bool affordable = true;
            Assert.DoesNotThrow(() => affordable = gc.CanAfford(cost));
            Assert.That(affordable, Is.False);
            Assert.That(gc.CanAfford(cost, 1, new Dictionary<string, float> { ["Data.Other"] = -10 }), Is.False);
            Assert.That(gc.CanAfford(cost, 1, new Dictionary<string, float> { ["Data.Cost"] = -10 }), Is.True);
        }

        [Test]
        public void AttributeBasedCost_OnAnUnregisteredBackingAttribute_IsNotAffordable_AndDoesNotThrow()
        {
            var gc = Controller(Attr("Mana", 100), Attr("Level", 5));
            var missing = CostWith(new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "SpellPower", Coefficient = -1 });
            bool affordable = true;
            Assert.DoesNotThrow(() => affordable = gc.CanAfford(missing));
            Assert.That(affordable, Is.False);
            var present = CostWith(new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "Level", Coefficient = -1 });
            Assert.That(gc.CanAfford(present), Is.True);
        }
    }
}
