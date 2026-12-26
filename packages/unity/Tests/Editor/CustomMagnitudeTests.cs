using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Tests.Editor.Conformance;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// draft.36 (§9.4.2, §14.3.2, #109): a CustomCalculation magnitude is evaluated once, at application (when queued,
    /// for a queued instance), and kept for the instance's life; a save holds it in <c>customMagnitudes</c>, a load
    /// refuses a record that lacks it, and a restore never runs the calculator.
    /// </summary>
    [TestFixture]
    public class CustomMagnitudeTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        // Returns Value and counts its runs; Throw makes a run fail.
        private sealed class SettableMMC : IMagnitudeCalculation
        {
            public float Value;
            public int Runs;
            public bool Throw;
            public float Calculate(MagnitudeCalculationContext c)
            {
                Runs++;
                if (Throw) throw new System.InvalidOperationException("the calculator ran");
                return Value;
            }
        }

        private UgasController Controller(SettableMMC mmc)
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>
                { new AttributeDefinition { Name = "Health", DefaultBaseValue = 100f, Category = AttributeCategory.Statistic } });
            var go = new GameObject("gc");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            gc.RegisterMagnitudeCalculation("MMC", mmc);
            return gc;
        }

        private GameplayEffectDefinition Effect(string name, DurationPolicy policy, float duration, PeriodDefinition period,
            ExecutionPolicy exec = ExecutionPolicy.RunInParallel, string attribute = "Health")
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, MagnitudeDefinition.Scalable(duration), period, exec, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add,
                        Magnitude = new MagnitudeDefinition { Type = MagnitudeType.CustomCalculation, CalculatorClass = "MMC" } },
                }, null, null, null);
            return e;
        }

        [Test]
        public void Periodic_UsesTheValueKeptAtApplication()
        {
            var mmc = new SettableMMC { Value = 5f };
            var gc = Controller(mmc);
            gc.ApplyEffect(Effect("GE_Regen", DurationPolicy.Infinite, 0f, new PeriodDefinition { Period = 1, ExecuteOnApplication = true }));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(105f), "the execution on application uses the value evaluated before it");
            mmc.Value = 100f;
            gc.Tick(2.5f);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(115f), "every periodic execution uses the kept 5");
            Assert.That(mmc.Runs, Is.EqualTo(1), "the calculator runs once, at application");
        }

        [Test]
        public void Durational_KeepsItsValueOnRecompute()
        {
            var mmc = new SettableMMC { Value = 5f };
            var gc = Controller(mmc);
            gc.ApplyEffect(Effect("GE_Buff", DurationPolicy.Infinite, 0f, default));
            mmc.Value = 30f;
            gc.RecalculateAttributes();
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(105f), "the magnitude is never live");
            Assert.That(mmc.Runs, Is.EqualTo(1));
        }

        [Test]
        public void Queued_KeepsTheValueEvaluatedWhenQueued()
        {
            var mmc = new SettableMMC { Value = 1f };
            var gc = Controller(mmc);
            var e = Effect("GE_Seq", DurationPolicy.HasDuration, 1f, default, ExecutionPolicy.RunInSequence);
            gc.ApplyEffect(e);
            mmc.Value = 2f;
            gc.ApplyEffect(e); // queued: evaluated now
            mmc.Value = 3f;
            gc.Tick(1.5f);
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(102f), "the promoted instance keeps the value it had when queued");
            Assert.That(mmc.Runs, Is.EqualTo(2));
        }

        [Test]
        public void Merge_EvaluatesAgain()
        {
            var mmc = new SettableMMC { Value = 1f };
            var gc = Controller(mmc);
            var e = Effect("GE_Merge", DurationPolicy.Infinite, 0f, default, ExecutionPolicy.RunInMerge);
            gc.ApplyEffect(e);
            mmc.Value = 4f;
            gc.ApplyEffect(e);
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(104f), "a RunInMerge re-application evaluates it again");
        }

        // Merges into the effect, then refuses the Cooldown, so the commit rolls back.
        private sealed class MergeThenRefuseCooldown : IExecutionCalculation
        {
            public GameplayEffectDefinition Effect;
            public void Execute(ExecutionContext context)
            {
                var gc = (UgasController)context.Target;
                gc.ApplyEffect(Effect);
                gc.GrantTag("State.NoCooldown");
            }
        }

        // Review PR 166, P1: a commit that merges into an existing record and then fails restores the record's
        // kept CustomCalculation values with the rest of it.
        [Test]
        public void Merge_InARejectedCommit_RestoresTheKeptValue()
        {
            var mmc = new SettableMMC { Value = 1f };
            var gc = Controller(mmc);
            var e = Effect("GE_Merge", DurationPolicy.Infinite, 0f, default, ExecutionPolicy.RunInMerge);
            gc.ApplyEffect(e);
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(101f));

            var cost = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(cost);
            cost.Populate("Spell.Cost", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                null, null, null, null);
            cost.SetExecutionClass("Gate");
            gc.RegisterExecution("Gate", new MergeThenRefuseCooldown { Effect = e });
            var cooldown = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(cooldown);
            cooldown.Populate("Spell.Cooldown", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                null, new List<string> { "Cooldown.Spell" }, null, null);
            cooldown.SetApplicationBlockedTags(new List<string> { "State.NoCooldown" });
            var spell = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(spell);
            spell.Populate("Spell", new AbilityTagSet(), null, null, null);
            spell.BindEffects(cost, cooldown);
            gc.GrantAbility(spell);

            mmc.Value = 4f;
            gc.BeginActivation("A", "Spell");
            Assert.That(gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(mmc.Runs, Is.EqualTo(2), "the merge ran in the commit");
            Assert.That(gc.OwnedTags.HasTag("State.NoCooldown"), Is.False, "the commit rolled back");
            gc.RecalculateAttributes();
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(101f), "the rolled-back merge keeps the earlier value");
        }

        [Test]
        public void Capture_WritesTheKeptValue_AndRestoreNeverRunsTheCalculator()
        {
            var mmc = new SettableMMC { Value = 12.5f };
            var gc = Controller(mmc);
            gc.ApplyEffect(Effect("GE_Bleed", DurationPolicy.Infinite, 0f, default));
            mmc.Throw = true;
            var snapshot = gc.CaptureSnapshot();
            var record = snapshot.ActiveEffects[0];
            Assert.That(record.CustomMagnitudes, Is.Not.Null);
            Assert.That(record.CustomMagnitudes[0], Is.EqualTo(12.5f));
            Assert.DoesNotThrow(() => gc.RestoreSnapshot(snapshot));
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(112.5f));
            Assert.That(mmc.Runs, Is.EqualTo(1), "neither the capture nor the restore runs the calculator");
            Assert.That(gc.CaptureSnapshot().ActiveEffects[0].CustomMagnitudes[0], Is.EqualTo(12.5f), "a later capture writes it again");
        }

        [Test]
        public void Restore_RefusesARecordWithoutIt()
        {
            var mmc = new SettableMMC { Value = 3f };
            var gc = Controller(mmc);
            gc.ApplyEffect(Effect("GE_Bleed", DurationPolicy.Infinite, 0f, default));
            foreach (var kept in new[] { null, new Dictionary<int, float>(), new Dictionary<int, float> { [5] = 1f } })
            {
                var snapshot = gc.CaptureSnapshot();
                var r = snapshot.ActiveEffects[0];
                r.CustomMagnitudes = kept;
                snapshot.ActiveEffects[0] = r;
                var e = Assert.Throws<SnapshotRefusedException>(() => gc.RestoreSnapshot(snapshot));
                Assert.That(e.Reason, Is.EqualTo("content-mismatch"));
            }
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(103f), "a refused load changes nothing");
        }

        [Test]
        public void Restore_RefusesANonFiniteValueAsMalformed()
        {
            var gc = Controller(new SettableMMC { Value = 3f });
            gc.ApplyEffect(Effect("GE_Bleed", DurationPolicy.Infinite, 0f, default));
            var snapshot = gc.CaptureSnapshot();
            var r = snapshot.ActiveEffects[0];
            r.CustomMagnitudes = new Dictionary<int, float> { [0] = float.PositiveInfinity };
            snapshot.ActiveEffects[0] = r;
            var e = Assert.Throws<SnapshotRefusedException>(() => gc.RestoreSnapshot(snapshot));
            Assert.That(e.Reason, Is.EqualTo("malformed"));
        }

        [Test]
        public void Document_CustomMagnitudes_RoundTrip()
        {
            var read = SnapshotDocument.ReadCustomMagnitudes(MiniJson.Parse("{\"0\": 12.5, \"2\": 4}"), "record");
            Assert.That(read[0], Is.EqualTo(12.5f));
            Assert.That(read[2], Is.EqualTo(4f));
            Assert.That(SnapshotDocument.ReadCustomMagnitudes(MiniJson.Parse("{}"), "record"), Is.Null, "an empty map is absent");
            foreach (var bad in new[] { "{\"01\": 1}", "{\"Health\": 1}", "{\"-1\": 1}", "{\"0\": \"high\"}" })
            {
                var e = Assert.Throws<SnapshotRefusedException>(() => SnapshotDocument.ReadCustomMagnitudes(MiniJson.Parse(bad), "record"));
                Assert.That(e.Reason, Is.EqualTo("malformed"), bad);
            }
        }

        private RuntimeAttributeSet ManaSet()
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("M", null, new List<AttributeDefinition>
                { new AttributeDefinition { Name = "Mana", DefaultBaseValue = 10f, Category = AttributeCategory.Statistic } });
            return new RuntimeAttributeSet(set);
        }

        // #167: capture skips a modifier on an unregistered Attribute, so the offline check must not require it.
        [Test]
        public void OfflineAdvance_AcceptsASnapshotThatSkipsAnUnregisteredAttribute()
        {
            var gc = Controller(new SettableMMC { Value = 3f });
            gc.ApplyEffect(Effect("GE_Mana", DurationPolicy.Infinite, 0f, default, attribute: "Mana"));
            var snapshot = gc.CaptureSnapshot();
            Assert.That(snapshot.ActiveEffects[0].CustomMagnitudes, Is.Null);
            Assert.DoesNotThrow(() => OfflineAdvance.Advance(snapshot, 1, null, out _, _ => true));
        }

        // #167: a modifier on a listed Attribute still needs its value offline.
        [Test]
        public void OfflineAdvance_RefusesAMissingValueOnAListedAttribute()
        {
            var gc = Controller(new SettableMMC { Value = 3f });
            gc.ApplyEffect(Effect("GE_Bleed", DurationPolicy.Infinite, 0f, default));
            var snapshot = gc.CaptureSnapshot();
            var r = snapshot.ActiveEffects[0];
            r.CustomMagnitudes = null;
            snapshot.ActiveEffects[0] = r;
            var e = Assert.Throws<SnapshotRefusedException>(() => OfflineAdvance.Advance(snapshot, 1, null, out _, _ => true));
            Assert.That(e.Reason, Is.EqualTo("content-mismatch"));
        }

        // #167: registering the Attribute later evaluates the value once and keeps it.
        [Test]
        public void LateRegisteredAttribute_KeepsTheValueEvaluatedAtRegistration()
        {
            var mmc = new SettableMMC { Value = 4f };
            var gc = Controller(mmc);
            gc.ApplyEffect(Effect("GE_Mana", DurationPolicy.Infinite, 0f, default, attribute: "Mana"));
            Assert.That(mmc.Runs, Is.EqualTo(0));
            gc.RegisterAttributeSet(ManaSet());
            Assert.That(gc.GetCurrentValue("Mana"), Is.EqualTo(14f));
            mmc.Value = 50f;
            gc.RecalculateAttributes();
            Assert.That(gc.GetCurrentValue("Mana"), Is.EqualTo(14f), "the value is kept, never live");
            Assert.That(mmc.Runs, Is.EqualTo(1));
            mmc.Throw = true;
            var snapshot = gc.CaptureSnapshot();
            Assert.That(snapshot.ActiveEffects[0].CustomMagnitudes[0], Is.EqualTo(4f));
            Assert.DoesNotThrow(() => gc.RestoreSnapshot(snapshot));
        }

        // An Infinite effect whose modifiers each add a magnitude to their Attribute.
        private GameplayEffectDefinition EffectOf(string name, params (string Attribute, MagnitudeDefinition Magnitude)[] mods)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            var list = new List<ModifierDefinition>();
            foreach (var (attribute, magnitude) in mods)
                list.Add(new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = magnitude });
            e.Populate(name, DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0, list, null, null, null);
            return e;
        }

        private static MagnitudeDefinition Custom(string calculator)
            => new MagnitudeDefinition { Type = MagnitudeType.CustomCalculation, CalculatorClass = calculator };

        // #355: a calculator that throws at registration leaves the controller as it was before the call.
        [Test]
        public void LateRegisteredAttribute_ThrowingCalculator_RollsTheRegistrationBack()
        {
            var mmc = new SettableMMC { Value = 4f };
            var other = new SettableMMC { Value = 7f, Throw = true };
            var gc = Controller(mmc);
            gc.RegisterMagnitudeCalculation("Other", other);
            gc.ApplyEffect(EffectOf("GE_Mana", ("Mana", Custom("MMC"))));
            gc.ApplyEffect(EffectOf("GE_Mana2", ("Mana", Custom("Other"))));
            Assert.Throws<System.InvalidOperationException>(() => gc.RegisterAttributeSet(ManaSet()));
            Assert.That(gc.FindAttribute("Mana"), Is.Null, "the set is not installed");
            Assert.That(gc.AttributeSets.Count, Is.EqualTo(1));
            other.Throw = false;
            gc.RegisterAttributeSet(ManaSet());
            Assert.That(mmc.Runs, Is.EqualTo(2), "the failed call kept nothing: the first calculator runs again");
            Assert.That(gc.GetCurrentValue("Mana"), Is.EqualTo(21f));
        }

        // Reads the source's Power.
        private sealed class SourceReadingMMC : IMagnitudeCalculation
        {
            public float Read = float.NaN;
            public float Calculate(MagnitudeCalculationContext c)
            {
                Read = c.Source != null ? c.Source.GetCurrentValue("Power") : float.NaN;
                return 0f;
            }
        }

        // #355: the late capture at registration reads a destroyed instigator through the values it kept.
        [Test]
        public void LateRegisteredAttribute_DestroyedSource_ReadsTheKeptValues()
        {
            var mmc = new SourceReadingMMC();
            var gc = Controller(new SettableMMC());
            gc.RegisterMagnitudeCalculation("Reader", mmc);
            var srcSet = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(srcSet);
            srcSet.Populate("P", null, new List<AttributeDefinition>
                { new AttributeDefinition { Name = "Power", DefaultBaseValue = 30f, Category = AttributeCategory.Statistic } });
            var go = new GameObject("src");
            _spawned.Add(go);
            var src = go.AddComponent<UgasController>();
            src.RegisterAttributeSet(new RuntimeAttributeSet(srcSet));
            src.ApplyEffect(EffectOf("GE_Boost", ("Power", MagnitudeDefinition.Scalable(10f))));
            // A live Source read of Power, so the instance keeps Power when its instigator is destroyed.
            gc.ApplyEffect(EffectOf("GE_Aura",
                ("Health", new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "Power", Source = MagnitudeSource.Source, Coefficient = 1f }),
                ("Mana", Custom("Reader"))), 1, src, null);
            src.RequestDestroy();
            Assert.That(src.GetCurrentValue("Power"), Is.EqualTo(30f), "the destroyed GC reads its Base Values");
            gc.RegisterAttributeSet(ManaSet());
            Assert.That(mmc.Read, Is.EqualTo(40f), "the value the instigator had when destroyed, not the one after its cleanup");
        }
    }
}
