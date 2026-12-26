using System;
using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// #387: a direct Base Value write made outside an effect execution recalculates at once, so the host reads the new
    /// Current Value straight away. A write made inside an execution still waits for that execution's recalculation.
    /// </summary>
    [TestFixture]
    public class BaseWriteReadTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController Gc()
        {
            var so = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(so);
            SpecEntityMapper.PopulateAttributeSet(so,
                (Jbltx.Ugas.Editor.Yaml.YamlMapping)Jbltx.Ugas.Editor.Yaml.YamlParser.Parse(SpecData.Read("rpg_attribute_set.yaml.txt")));
            var go = new GameObject("GC");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(so));
            gc.FindAttribute("WeaponDamage").BaseValue = 10f;
            gc.RecalculateAttributes();
            return gc;
        }

        private GameplayEffectDefinition Buff(float add)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("Buff", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "WeaponDamage", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(add) } },
                null, null, null);
            return e;
        }

        private static void Write(UgasController gc, string op)
        {
            switch (op)
            {
                case "Set": gc.SetBaseValue("WeaponDamage", 20f); break;
                case "Add": gc.AddToBaseValue("WeaponDamage", 10f); break;
                case "Multiply": gc.MultiplyBaseValue("WeaponDamage", 2f); break;
            }
        }

        [TestCase("Set")]
        [TestCase("Add")]
        [TestCase("Multiply")]
        public void WriteThenRead_ReturnsTheNewCurrentValue(string op)
        {
            var gc = Gc();
            Write(gc, op);
            Assert.That(gc.GetCurrentValue("WeaponDamage"), Is.EqualTo(20f));
            Assert.That(gc.FindAttribute("WeaponDamage").CurrentValue, Is.EqualTo(20f));
        }

        [TestCase("Set")]
        [TestCase("Add")]
        [TestCase("Multiply")]
        public void WriteThenRead_WithAnActiveModifier_ReturnsTheNewCurrentValue(string op)
        {
            var gc = Gc();
            gc.ApplyEffect(Buff(5f), 1);
            Assert.That(gc.GetCurrentValue("WeaponDamage"), Is.EqualTo(15f));
            Write(gc, op);
            Assert.That(gc.GetCurrentValue("WeaponDamage"), Is.EqualTo(25f));
        }

        [Test]
        public void ClampedAttribute_ReadsRight_AfterItsBoundsBaseChanges()
        {
            var gc = Gc();
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(100f));
            gc.SetBaseValue("MaxHealth", 60f);
            Assert.That(gc.GetCurrentValue("MaxHealth"), Is.EqualTo(60f));
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(60f), "Health is clamped by MaxHealth's Current Value");
        }

        // Writes the target's base directly in the middle of an execution, then reads its Current Value.
        private sealed class WriteThenReadExecution : IExecutionCalculation
        {
            public float Read = float.NaN;
            public void Execute(ExecutionContext ctx)
            {
                ctx.Target.SetBaseValue("WeaponDamage", 50f);
                Read = ctx.TargetAttribute("WeaponDamage");
            }
        }

        [Test]
        public void CalculatorDuringAnExecution_ReadsTheValueFromBeforeItsWrite()
        {
            var gc = Gc();
            var calc = new WriteThenReadExecution();
            gc.RegisterExecution("WriteThenRead", calc);
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_Exec", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), null, null, null);
            e.SetExecutionClass("WriteThenRead");
            gc.ApplyEffect(e, 1);
            Assert.That(calc.Read, Is.EqualTo(10f), "the write waits for the execution's own recalculation");
            Assert.That(gc.GetCurrentValue("WeaponDamage"), Is.EqualTo(50f));
        }

        [Test]
        public void DirectBaseWrite_RaisesNoEffectEventOrCue()
        {
            var gc = Gc();
            gc.ApplyEffect(Buff(5f), 1);
            var seen = new List<string>();
            gc.OnGameplayCue += c => seen.Add("cue");
            gc.Effects.OnCue += (t, n, h) => seen.Add("effect-cue");
            gc.Effects.OnEffectEvent += ev => seen.Add("effect-event");
            gc.Effects.OnEffectExecuted += (d, l) => seen.Add("executed");
            gc.SetBaseValue("WeaponDamage", 20f);
            gc.AddToBaseValue("WeaponDamage", 1f);
            gc.MultiplyBaseValue("WeaponDamage", 2f);
            gc.Tick(0.1f);
            Assert.That(seen, Is.Empty);
            Assert.That(gc.GetCurrentValue("WeaponDamage"), Is.EqualTo(47f));
        }
    }
}
