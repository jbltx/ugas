using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §9.6 RunInMerge: a re-application folds into the existing instance. Its modifiers and granted tags
    /// stay present once (InstanceCount, no stacks), it ends at the later of its current end and the new
    /// application's end, its period schedule is kept, and the existing handle is returned.
    /// </summary>
    [TestFixture]
    public class MergeSemanticsTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController NewController()
        {
            var go = new GameObject("UGAS Merge");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Stats", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Power", DefaultBaseValue = 100f },
                new AttributeDefinition { Name = "Health", DefaultBaseValue = 100f },
            });
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            gc.RecalculateAttributes();
            return gc;
        }

        private GameplayEffectDefinition Merge(string name, string attribute, float magnitude, float duration,
            double period = 0.0, bool executeOnApplication = false, List<string> granted = null)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(duration),
                new PeriodDefinition { Period = period, ExecuteOnApplication = executeOnApplication },
                ExecutionPolicy.RunInMerge, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(magnitude) },
                },
                granted, null, null);
            return e;
        }

        [Test]
        public void Merge_KeepsModifierAndTagOnce_AndReturnsTheExistingHandle()
        {
            var gc = NewController();
            var might = Merge("Might", "Power", 10f, 8f, granted: new List<string> { "State.Buff.Might" });

            var first = gc.ApplyEffect(might);
            gc.Tick(2f);
            var second = gc.ApplyEffect(might);

            Assert.That(second.Handle, Is.EqualTo(first.Handle));
            Assert.That(first.InstanceCount, Is.EqualTo(2));
            Assert.That(gc.GetCurrentValue("Power"), Is.EqualTo(110f).Within(1e-4f));
            Assert.That(gc.OwnedTags.GetTagCount("State.Buff.Might"), Is.EqualTo(1));
        }

        [Test]
        public void Merge_EndsAtTheLaterEnd_NeverEarlier()
        {
            var gc = NewController();
            var might = Merge("Might", "Power", 10f, 8f);
            var log = new List<string>();
            gc.Effects.OnEffectEvent += e => log.Add($"{e.Kind}@{e.DueTime:0.###}");

            gc.ApplyEffect(might); // ends at 8
            gc.Tick(4f);
            gc.ApplyEffect(might); // would end at 12: extends
            gc.Tick(9f);
            gc.Effects.CloseInstant();

            Assert.That(log, Is.EqualTo(new[] { "Applied@0", "Merged@4", "Expired@12" }));
        }

        [Test]
        public void Merge_KeepsThePeriodSchedule_AndDoesNotReExecute()
        {
            var gc = NewController();
            var burn = Merge("Burn", "Health", -5f, 4f, period: 2.0, executeOnApplication: true);
            var log = new List<string>();
            gc.Effects.OnEffectEvent += e => log.Add($"{e.Kind}@{e.DueTime:0.###}");

            gc.ApplyEffect(burn);
            gc.Tick(3f);
            gc.ApplyEffect(burn); // merged at 3: no execution, schedule stays 0, 2, 4, 6; ends at 7
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(90f).Within(1e-4f));
            gc.Tick(5f);
            gc.Effects.CloseInstant();

            Assert.That(log, Is.EqualTo(new[]
            {
                "Applied@0", "Executed@0", "Executed@2", "Merged@3", "Executed@4", "Executed@6", "Expired@7",
            }));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(80f).Within(1e-4f));
        }

        [Test]
        public void Snapshot_V1Stacks_MigrateToInstanceCount_WithModifiersOnce()
        {
            var might = Merge("Might", "Power", 10f, 8f);
            var v1 = new GCSnapshot { Version = 1 };
            v1.ActiveEffects.Add(new ActiveEffectRecord
            {
                Effect = might, Level = 1, HasDuration = true, RemainingDuration = 5f, Stacks = 3,
            });

            var gc = NewController();
            // A Base Value for each registered attribute (§14.4.1), with no Current Value copy (§14.4 step 6).
            foreach (var a in gc.CaptureSnapshot().Attributes) v1.Attributes.Add(new AttributeState { Set = a.Set, Name = a.Name, BaseValue = a.BaseValue });
            gc.RestoreSnapshot(v1);

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].InstanceCount, Is.EqualTo(3));
            Assert.That(gc.GetCurrentValue("Power"), Is.EqualTo(110f).Within(1e-4f));
        }

        [Test]
        public void Snapshot_V2_RoundTripsInstanceCount()
        {
            var a = NewController();
            var might = Merge("Might", "Power", 10f, 8f);
            a.ApplyEffect(might);
            a.ApplyEffect(might);
            var snapshot = a.CaptureSnapshot();
            Assert.That(snapshot.ActiveEffects[0].InstanceCount, Is.EqualTo(2));

            var b = NewController();
            b.RestoreSnapshot(snapshot);
            Assert.That(b.Effects.ActiveEffects[0].InstanceCount, Is.EqualTo(2));
            Assert.That(b.GetCurrentValue("Power"), Is.EqualTo(110f).Within(1e-4f));
        }
    }
}
