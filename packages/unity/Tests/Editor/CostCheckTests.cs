using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Prediction;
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

        // `ManaRoll`: spends NextInt(1, 7) Mana. `Ghost`: spends an Attribute the controller does not register.
        private sealed class ManaRoll : IExecutionCalculation
        {
            public void Execute(ExecutionContext ctx) => ctx.AddToTarget("Mana", -ctx.Rng.NextInt(1, 7));
        }

        private sealed class Ghost : IExecutionCalculation
        {
            public void Execute(ExecutionContext ctx) => ctx.AddToTarget("Stamina", -1);
        }

        private UgasController Roller(float mana)
        {
            var gc = Controller(Attr("Mana", mana));
            gc.RegisterExecution("ManaRoll", new ManaRoll());
            gc.RegisterExecution("Ghost", new Ghost());
            return gc;
        }

        private GameplayEffectDefinition ExecCost(string executionClass, params (string attr, ModifierOp op, float mag)[] mods)
        {
            var e = Cost(mods);
            e.SetExecutionClass(executionClass);
            return e;
        }

        // The roll the Commit makes: controller stream -> activation stream -> the cost's effect stream (§9.5 rule 3).
        private static int CommitRoll(UgasRandom controller)
        {
            var activation = new UgasRandom(controller.DeriveSeed(), 0);
            var effect = new UgasRandom(activation.DeriveSeed(), 0);
            return effect.NextInt(1, 7);
        }

        [Test]
        public void CostExecution_IsChecked_WithTheRollTheCommitWouldMake_AndDrawsNothing()
        {
            int roll = CommitRoll(new UgasRandom(0, 0)); // a controller with no Seed has Seed 0 (§9.5 rule 5)
            var rich = Roller(1 + roll);
            var cost = ExecCost("ManaRoll", ("Mana", ModifierOp.Add, -1));
            var before = rich.ControllerStream;
            Assert.That(rich.CanAfford(cost), Is.True);
            Assert.That(rich.CanAfford(cost), Is.True);
            Assert.That(StreamState.Of(rich.ControllerStream), Is.EqualTo(StreamState.Of(before)), "the check draws nothing");
            Assert.That(Roller(roll).CanAfford(cost), Is.False);

            // The Commit that follows draws the same roll.
            var ability = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(ability);
            ability.Populate("Gamble", default, new List<AbilityTaskDefinition>(), null, null);
            ability.BindEffects(cost, null);
            Assert.That(rich.TryActivateAbility(rich.GrantAbility(ability)), Is.True);
            Assert.That(rich.FindAttribute("Mana").BaseValue, Is.EqualTo(0f));
        }

        [Test]
        public void CostExecution_WithAPredictionKey_RollsFromACopyOfItsStream()
        {
            var key = new ActivationSeed(77, 3);
            var effect = new UgasRandom(new UgasRandom(77, 3).DeriveSeed(), 0);
            int roll = effect.NextInt(1, 7);
            var cost = ExecCost("ManaRoll");
            GameplayAbilityDefinition Gamble()
            {
                var a = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
                _spawned.Add(a);
                a.Populate("Gamble", default, new List<AbilityTaskDefinition>(), null, null);
                a.BindEffects(cost, null);
                return a;
            }
            var poor = Roller(roll - 1);
            Assert.That(poor.TryActivateAbility(poor.GrantAbility(Gamble()), null, key), Is.False);
            Assert.That(poor.FindAttribute("Mana").BaseValue, Is.EqualTo(roll - 1f));
            var exact = Roller(roll);
            Assert.That(exact.TryActivateAbility(exact.GrantAbility(Gamble()), null, key), Is.True);
            Assert.That(exact.FindAttribute("Mana").BaseValue, Is.EqualTo(0f));
        }

        [Test]
        public void CostExecution_ResultOnAnAttributeTheOwnerLacks_IsNotAffordable()
            => Assert.That(Roller(10).CanAfford(ExecCost("Ghost")), Is.False);

        // `Meddler`: reads the owner, then reaches for it beyond its reads through `Target` (Way), then returns a result.
        private sealed class Meddler : IExecutionCalculation
        {
            public GameplayEffectDefinition Effect;
            public int Way;
            public void Execute(ExecutionContext ctx)
            {
                ctx.Target.OwnedTags.AddTag("State.Meddled");
                switch (Way)
                {
                    case 0: ctx.Target.GrantTag("State.Meddled"); break;
                    case 1: ctx.Target.AddToBaseValue("Mana", -50); break;
                    case 2: ctx.Target.ApplyEffect(Effect, 1); break;
                    case 3: ((UgasController)ctx.Target).GrantTag("State.Meddled"); break;
                }
                ctx.AddToTarget("Mana", -1000);
            }
        }

        // Review PR 415: the check changes nothing. A calculation that reaches for the owner beyond its reads changes
        // no tag, Attribute or effect of it and raises no event; the check leaves it to the Commit and reads the Modifiers.
        [Test]
        public void CostExecution_ThatReachesForTheOwner_ChangesNothing_AndIsLeftToTheCommit()
        {
            var held = Cost();
            held.Populate("Held", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0, null,
                new List<string> { "State.Held" }, null, null);
            for (int way = 0; way < 4; way++)
            {
                var gc = Controller(Attr("Mana", 100));
                gc.RegisterExecution("Meddler", new Meddler { Effect = held, Way = way });
                var effectEvents = new List<string>();
                var tagEvents = new List<string>();
                gc.Effects.OnEffectEvent += e => effectEvents.Add(e.Kind + ":" + e.EffectName);
                gc.OwnedTags.OnTagChanged += (t, present) => tagEvents.Add(t.Id + ":" + present);
                Assert.That(gc.CanAfford(ExecCost("Meddler", ("Mana", ModifierOp.Add, -10))), Is.True, $"way {way}");
                Assert.That(gc.CanAfford(ExecCost("Meddler", ("Mana", ModifierOp.Add, -101))), Is.False, $"way {way}");
                Assert.That(gc.OwnedTags.IsEmpty, Is.True, $"way {way}");
                Assert.That(gc.FindAttribute("Mana").BaseValue, Is.EqualTo(100f), $"way {way}");
                Assert.That(gc.GetCurrentValue("Mana"), Is.EqualTo(100f), $"way {way}");
                Assert.That(gc.Effects.ActiveEffects, Is.Empty, $"way {way}");
                Assert.That(effectEvents, Is.Empty, $"way {way}");
                Assert.That(tagEvents, Is.Empty, $"way {way}");
            }
        }

        // A calculation that only reads counts in the check, its reads of the owner's tags included.
        private sealed class TagReader : IExecutionCalculation
        {
            public void Execute(ExecutionContext ctx) =>
                ctx.AddToTarget("Mana", ctx.Target.OwnedTags.HasTag("State.Rich") ? -10 : -1000);
        }

        [Test]
        public void CostExecution_ThatOnlyReads_IsChecked()
        {
            var gc = Controller(Attr("Mana", 100));
            gc.RegisterExecution("TagReader", new TagReader());
            var cost = ExecCost("TagReader");
            Assert.That(gc.CanAfford(cost), Is.False);
            gc.GrantTag("State.Rich");
            Assert.That(gc.CanAfford(cost), Is.True);
            Assert.That(gc.OwnedTags.GetTagCount("State.Rich"), Is.EqualTo(1));
        }
    }
}
