using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// SPEC §9.1 test 4 / §9.4.2: an application, or a RunInMerge re-application, whose live AttributeBased
    /// magnitudes would close a dependency cycle fails and changes nothing. The check spans controllers, counts
    /// queued RunInSequence instances from the moment they are queued and attribute-referenced bounds, and
    /// ignores Snapshot magnitudes and the modifiers a periodic execution writes.
    /// </summary>
    [TestFixture]
    public class DependencyCycleTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private AttributeSetDefinition Set(params AttributeDefinition[] attributes)
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>(attributes));
            return set;
        }

        private static AttributeDefinition Attr(string name, float value) =>
            new AttributeDefinition { Name = name, DefaultBaseValue = value, Category = AttributeCategory.Statistic };

        private UgasController Controller(params AttributeDefinition[] attributes)
        {
            var go = new GameObject("gc");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            if (attributes.Length > 0) gc.RegisterAttributeSet(new RuntimeAttributeSet(Set(attributes)));
            return gc;
        }

        private GameplayEffectDefinition Effect(string name, DurationPolicy policy, params ModifierDefinition[] modifiers) =>
            Effect(name, policy, ExecutionPolicy.RunInParallel, 0f, 0.0, modifiers);

        private GameplayEffectDefinition Effect(string name, DurationPolicy policy, ExecutionPolicy execution, float duration,
            double period, params ModifierDefinition[] modifiers)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy,
                policy == DurationPolicy.HasDuration ? MagnitudeDefinition.Scalable(duration) : default,
                new PeriodDefinition { Period = period }, execution, 0,
                new List<ModifierDefinition>(modifiers), null, null, null);
            return e;
        }

        private static ModifierDefinition Mod(string attribute, string backing, MagnitudeSource source,
            ModifierOp op = ModifierOp.Add, bool snapshot = false) =>
            new ModifierDefinition
            {
                Attribute = attribute, Operation = op,
                Magnitude = new MagnitudeDefinition
                {
                    Type = MagnitudeType.AttributeBased, BackingAttribute = backing, Source = source,
                    Coefficient = 1f, Snapshot = snapshot,
                    PostMultiplyAdditive = op == ModifierOp.Multiply ? 1f : 0f, // a Multiply magnitude is a factor (§9.4.1)
                },
            };

        private static ModifierDefinition Flat(string attribute, float value) =>
            new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(value) };

        private static List<EffectEventKind> Record(UgasController gc)
        {
            var kinds = new List<EffectEventKind>();
            gc.Effects.OnEffectEvent += e => kinds.Add(e.Kind);
            return kinds;
        }

        [Test]
        public void SameController_ApplicationClosingACycle_FailsAndChangesNothing()
        {
            // E15: Might <- Strength stands; Strength <- Might would close Might -> Strength -> Might.
            var gc = Controller(Attr("Strength", 10f), Attr("Might", 0f));
            gc.ApplyEffect(Effect("Derive", DurationPolicy.Infinite, Mod("Might", "Strength", MagnitudeSource.Target)));
            var events = Record(gc);

            var feedback = gc.ApplyEffect(Effect("Feedback", DurationPolicy.Infinite, Mod("Strength", "Might", MagnitudeSource.Target)));

            Assert.That(feedback, Is.Null);
            Assert.That(events, Is.EqualTo(new[] { EffectEventKind.Rejected }));
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.GetCurrentValue("Strength"), Is.EqualTo(10f).Within(1e-4f));

            gc.ApplyEffect(Effect("Train", DurationPolicy.Instant, Flat("Strength", 5f)));
            Assert.That(gc.GetCurrentValue("Strength"), Is.EqualTo(15f).Within(1e-4f));
            Assert.That(gc.GetCurrentValue("Might"), Is.EqualTo(15f).Within(1e-4f), "the applied effect still follows its source");
        }

        private ModifierDefinition CurveMod(string attribute, string curveInput)
        {
            return new ModifierDefinition
            {
                Attribute = attribute, Operation = ModifierOp.Add,
                Magnitude = MagnitudeDefinition.ScalableCurved(1f, "Ramp", curveInput),
            };
        }

        private void RegisterRamp(UgasController gc)
        {
            var c = ScriptableObject.CreateInstance<CurveDefinition>();
            _spawned.Add(c);
            c.Populate("Ramp", new List<CurvePoint> { new CurvePoint(0f, 0f), new CurvePoint(100f, 100f) });
            gc.RegisterCurves(new[] { c });
        }

        [Test]
        public void AttributeCurveInput_IsUnresolved_ApplicationFails()
        {
            // §9.4.2: Level is the only curve input; a programmatic CurveInput naming an Attribute is unresolved,
            // like a missing curve (M11), so the application fails and leaves no edge behind.
            var gc = Controller(Attr("A", 1f), Attr("B", 2f));
            RegisterRamp(gc);
            Assert.That(gc.ApplyEffect(Effect("Scaled", DurationPolicy.Infinite, CurveMod("A", "B"))), Is.Null);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0));
            Assert.That(gc.GetCurrentValue("A"), Is.EqualTo(1f).Within(1e-4f));
            Assert.That(gc.ApplyEffect(Effect("Derive", DurationPolicy.Infinite, Mod("B", "A", MagnitudeSource.Target))), Is.Not.Null);
        }

        [Test]
        public void LevelCurveInput_ReadsTheSpecLevel_NotAnAttributeNamedLevel()
        {
            // §9.4.2: CurveInput Level is the EffectSpec.Level, so an Attribute named Level is no input and
            // A <- curve(Level) with Level <- A is no cycle; A keeps tracking the spec level (1) when Level changes.
            var gc = Controller(Attr("A", 0f), Attr("Level", 50f));
            RegisterRamp(gc);
            Assert.That(gc.ApplyEffect(Effect("Scaled", DurationPolicy.Infinite, CurveMod("A", "Level"))), Is.Not.Null);
            Assert.That(gc.GetCurrentValue("A"), Is.EqualTo(1f).Within(1e-4f));
            Assert.That(gc.ApplyEffect(Effect("Feedback", DurationPolicy.Infinite, Mod("Level", "A", MagnitudeSource.Target))), Is.Not.Null);
            Assert.That(gc.GetCurrentValue("A"), Is.EqualTo(1f).Within(1e-4f));
            Assert.That(gc.GetCurrentValue("Level"), Is.EqualTo(51f).Within(1e-4f));
        }

        [Test]
        public void SelfReference_IsACycleByItself()
        {
            var gc = Controller(Attr("Strength", 10f));
            var echo = gc.ApplyEffect(Effect("Echo", DurationPolicy.Infinite, Mod("Strength", "Strength", MagnitudeSource.Target)));
            Assert.That(echo, Is.Null);
            Assert.That(gc.GetCurrentValue("Strength"), Is.EqualTo(10f).Within(1e-4f));
        }

        [Test]
        public void TwoModifiersOfOneEffect_ClosingACycleTogether_Fail()
        {
            var gc = Controller(Attr("A", 1f), Attr("B", 1f));
            var both = gc.ApplyEffect(Effect("Both", DurationPolicy.Infinite,
                Mod("A", "B", MagnitudeSource.Target), Mod("B", "A", MagnitudeSource.Target)));
            Assert.That(both, Is.Null);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0));
        }

        [Test]
        public void TwoControllers_ApplicationClosingACycle_Fails_AndNoCycleIsLogged()
        {
            var a = Controller(Attr("Charisma", 1f));
            var b = Controller(Attr("Charisma", 1f));
            var echo = Effect("Echo", DurationPolicy.Infinite, Mod("Charisma", "Charisma", MagnitudeSource.Source));
            Assert.That(a.ApplyEffect(echo, 1, b, null), Is.Not.Null, "a.Charisma <- b.Charisma: no cycle");

            Assert.That(b.ApplyEffect(echo, 1, a, null), Is.Null, "b.Charisma <- a.Charisma closes the cycle");
            Assert.That(b.Effects.ActiveEffects.Count, Is.EqualTo(0));
            Assert.That(a.GetCurrentValue("Charisma"), Is.EqualTo(2f).Within(1e-4f));
            LogAssert.NoUnexpectedReceived();
        }

        [Test]
        public void ThreeControllers_ChainThatDoesNotCloseACycle_Applies()
        {
            var a = Controller(Attr("X", 1f));
            var b = Controller(Attr("X", 1f));
            var c = Controller(Attr("X", 1f));
            var link = Effect("Link", DurationPolicy.Infinite, Mod("X", "X", MagnitudeSource.Source));
            Assert.That(b.ApplyEffect(link, 1, a, null), Is.Not.Null);
            Assert.That(c.ApplyEffect(link, 1, b, null), Is.Not.Null);
            Assert.That(a.ApplyEffect(link, 1, c, null), Is.Null, "a <- c <- b <- a");
        }

        [Test]
        public void Merge_ClosingACycle_Fails_AndTheInstanceKeepsEndLevelSourceAndCaptures()
        {
            // E16: Attune on the sage reads the knight's Armor; a Ward merge from the sage would make the knight's
            // Armor read the sage's SpellPower.
            var mage = Controller(Attr("SpellPower", 10f));
            var sage = Controller(Attr("SpellPower", 20f));
            var knight = Controller(Attr("Armor", 0f), Attr("Guard", 0f));
            sage.ApplyEffect(Effect("Attune", DurationPolicy.Infinite, Mod("SpellPower", "Armor", MagnitudeSource.Source)), 1, knight, null);
            var ward = Effect("Ward", DurationPolicy.HasDuration, ExecutionPolicy.RunInMerge, 10f, 0.0,
                Mod("Armor", "SpellPower", MagnitudeSource.Source),
                Mod("Guard", "SpellPower", MagnitudeSource.Source, snapshot: true));
            var instance = knight.ApplyEffect(ward, 1, mage, null);
            Assert.That(instance, Is.Not.Null);
            double end = instance.ExpiresAt;
            var events = Record(knight);

            knight.Effects.Tick(2f);
            var merged = knight.ApplyEffect(ward, 3, sage, null);

            Assert.That(merged, Is.Null);
            Assert.That(events, Is.EqualTo(new[] { EffectEventKind.Rejected }), "no Merged event");
            Assert.That(instance.ExpiresAt, Is.EqualTo(end));
            Assert.That(instance.Level, Is.EqualTo(1));
            Assert.That(instance.Source, Is.SameAs(mage));
            Assert.That(instance.InstanceCount, Is.EqualTo(1));
            Assert.That(knight.GetCurrentValue("Guard"), Is.EqualTo(10f).Within(1e-4f), "the snapshot is not taken again");

            mage.ApplyEffect(Effect("Empower", DurationPolicy.Instant, Flat("SpellPower", 5f)));
            Assert.That(knight.GetCurrentValue("Armor"), Is.EqualTo(15f).Within(1e-4f), "still follows the mage");
            Assert.That(sage.GetCurrentValue("SpellPower"), Is.EqualTo(35f).Within(1e-4f));
        }

        [Test]
        public void Merge_FromASourceThatClosesNoCycle_StillMerges()
        {
            var mage = Controller(Attr("SpellPower", 10f));
            var other = Controller(Attr("SpellPower", 30f));
            var knight = Controller(Attr("Armor", 0f));
            var ward = Effect("Ward", DurationPolicy.HasDuration, ExecutionPolicy.RunInMerge, 10f, 0.0,
                Mod("Armor", "SpellPower", MagnitudeSource.Source));
            var instance = knight.ApplyEffect(ward, 1, mage, null);
            Assert.That(knight.ApplyEffect(ward, 1, other, null), Is.SameAs(instance));
            Assert.That(knight.GetCurrentValue("Armor"), Is.EqualTo(30f).Within(1e-4f));
        }

        [Test]
        public void Merge_TheInstancesOldSourceNoLongerCounts()
        {
            // target.X <- a.X through Ward, and b.X <- target.X. Merging Ward from b would close the cycle;
            // merging from a again does not, though the old edge is replaced by an identical one.
            var a = Controller(Attr("X", 1f));
            var b = Controller(Attr("X", 1f));
            var target = Controller(Attr("X", 0f));
            var ward = Effect("Ward", DurationPolicy.Infinite, ExecutionPolicy.RunInMerge, 0f, 0.0, Mod("X", "X", MagnitudeSource.Source));
            var instance = target.ApplyEffect(ward, 1, a, null);
            Assert.That(b.ApplyEffect(Effect("Read", DurationPolicy.Infinite, Mod("X", "X", MagnitudeSource.Source)), 1, target, null), Is.Not.Null);
            Assert.That(target.ApplyEffect(ward, 1, a, null), Is.SameAs(instance));
            Assert.That(target.ApplyEffect(ward, 1, b, null), Is.Null);
            // a.X reading target.X is a cycle only through Ward's current source, a.
            Assert.That(a.ApplyEffect(Effect("ReadA", DurationPolicy.Infinite, Mod("X", "X", MagnitudeSource.Source)), 1, target, null), Is.Null);
        }

        [Test]
        public void QueuedSequenceInstance_DependenciesStandWhileItWaits_AndLeaveWithIt()
        {
            var gc = Controller(Attr("A", 0f));
            var first = Controller(Attr("X", 1f));
            var second = Controller(Attr("X", 2f));
            var seq = Effect("Seq", DurationPolicy.HasDuration, ExecutionPolicy.RunInSequence, 5f, 0.0, Mod("A", "X", MagnitudeSource.Source));
            var back = Effect("Back", DurationPolicy.Infinite, Mod("X", "A", MagnitudeSource.Source));

            var running = gc.ApplyEffect(seq, 1, first, null);
            var queued = gc.ApplyEffect(seq, 1, second, null);
            Assert.That(gc.Effects.ActiveEffects, Has.Member(running));
            Assert.That(gc.Effects.QueuedEffects, Has.Member(queued));
            Assert.That(gc.GetCurrentValue("A"), Is.EqualTo(1f).Within(1e-4f), "a queued instance contributes nothing");

            Assert.That(second.ApplyEffect(back, 1, gc, null), Is.Null, "second.X <- gc.A <- second.X through the queued instance");
            Assert.That(first.ApplyEffect(back, 1, gc, null), Is.Null, "through the running instance");

            gc.Effects.RemoveEffect(queued.Handle);
            Assert.That(gc.Effects.QueuedEffects.Count, Is.EqualTo(0));
            Assert.That(second.ApplyEffect(back, 1, gc, null), Is.Not.Null, "the instance left the queue");
        }

        [Test]
        public void SequenceApplication_ThatWouldCloseACycleWhileQueued_IsRejected_WithNoQueuedEvent()
        {
            var gc = Controller(Attr("A", 1f), Attr("B", 1f));
            gc.ApplyEffect(Effect("Back", DurationPolicy.Infinite, Mod("B", "A", MagnitudeSource.Target)));
            var seq = Effect("Seq", DurationPolicy.HasDuration, ExecutionPolicy.RunInSequence, 5f, 0.0, Flat("A", 1f));
            var seqLive = Effect("SeqLive", DurationPolicy.HasDuration, ExecutionPolicy.RunInSequence, 5f, 0.0,
                Flat("A", 1f), Mod("A", "B", MagnitudeSource.Target));
            Assert.That(gc.ApplyEffect(seq), Is.Not.Null);
            var events = Record(gc);
            Assert.That(gc.ApplyEffect(seqLive), Is.Null);
            Assert.That(events, Is.EqualTo(new[] { EffectEventKind.Rejected }));
            Assert.That(gc.Effects.QueuedEffects.Count, Is.EqualTo(0));
        }

        [Test]
        public void Snapshot_MagnitudesCreateNoDependency()
        {
            var gc = Controller(Attr("Strength", 10f), Attr("Might", 0f));
            gc.ApplyEffect(Effect("Derive", DurationPolicy.Infinite, Mod("Might", "Strength", MagnitudeSource.Target)));
            var snap = gc.ApplyEffect(Effect("Feedback", DurationPolicy.Infinite,
                Mod("Strength", "Might", MagnitudeSource.Target, snapshot: true)));
            Assert.That(snap, Is.Not.Null);
            Assert.That(gc.GetCurrentValue("Strength"), Is.EqualTo(20f).Within(1e-4f));
            Assert.That(gc.GetCurrentValue("Might"), Is.EqualTo(20f).Within(1e-4f));
        }

        [Test]
        public void Periodic_MultiplyIsADependency_AddIsNot()
        {
            var gc = Controller(Attr("Strength", 10f), Attr("Might", 0f));
            gc.ApplyEffect(Effect("Derive", DurationPolicy.Infinite, Mod("Might", "Strength", MagnitudeSource.Target)));
            var add = Effect("TickAdd", DurationPolicy.Infinite, ExecutionPolicy.RunInParallel, 0f, 1.0,
                Mod("Strength", "Might", MagnitudeSource.Target));
            var mul = Effect("TickMul", DurationPolicy.Infinite, ExecutionPolicy.RunInParallel, 0f, 1.0,
                Mod("Strength", "Might", MagnitudeSource.Target, ModifierOp.Multiply));
            Assert.That(gc.ApplyEffect(mul), Is.Null, "§9.4.2: a periodic Multiply is held as a Current-Value modifier");
            Assert.That(gc.ApplyEffect(add), Is.Not.Null, "a periodic Add reads its backing at each execution");
        }

        [Test]
        public void AttributeReferencedBound_IsADependency()
        {
            var strength = Attr("Strength", 10f);
            strength.Max = AttributeBound.FromReference("Might");
            var gc = Controller(strength, Attr("Might", 100f));
            var derive = gc.ApplyEffect(Effect("Derive", DurationPolicy.Infinite, Mod("Might", "Strength", MagnitudeSource.Target)));
            Assert.That(derive, Is.Null, "Strength's Max reads Might; Might <- Strength closes the cycle");
        }

        [Test]
        public void InstantEffect_ReadsOnce_AndIsNeverACycle()
        {
            var gc = Controller(Attr("Strength", 10f));
            gc.ApplyEffect(Effect("Double", DurationPolicy.Instant, Mod("Strength", "Strength", MagnitudeSource.Target)));
            Assert.That(gc.GetCurrentValue("Strength"), Is.EqualTo(20f).Within(1e-4f));
        }

        [Test]
        public void UnregisteredModifiedAttribute_CreatesNoDependency()
        {
            var a = Controller(Attr("Other", 0f));
            var b = Controller(Attr("Charisma", 1f));
            var echo = Effect("Echo", DurationPolicy.Infinite, Mod("Charisma", "Charisma", MagnitudeSource.Source));
            Assert.That(a.ApplyEffect(echo, 1, b, null), Is.Not.Null, "skipped modifier on a");
            Assert.That(b.ApplyEffect(echo, 1, a, null), Is.Not.Null, "a.Charisma is not modified, so no cycle");
        }

        private static void DropCurrentValueCopies(GCSnapshot snapshot)
        {
            for (int i = 0; i < snapshot.Attributes.Count; i++)
            {
                var a = snapshot.Attributes[i];
                a.CurrentValue = null;
                snapshot.Attributes[i] = a;
            }
        }

        // §14.4, §14.4.1: a record standing for an infinite effect self-applied on `gc`, with no handle (the restore
        // gives it one).
        private static ActiveEffectRecord Record(GameplayEffectDefinition effect, UgasController gc, bool other = false,
            Dictionary<string, float> lastValues = null) =>
            new ActiveEffectRecord
            {
                Effect = effect, Level = 1, InstanceCount = 1, Source = gc,
                InstigatorIsOther = other, SourceLastValues = lastValues,
            };

        [Test]
        public void Restore_RecordsThatTogetherFormACycle_AreRefused_AndChangeNothing()
        {
            // E69: Derive stands; the document holds Derive and Feedback, each valid alone, a cycle together.
            var gc = Controller(Attr("Strength", 10f), Attr("Might", 0f));
            var derive = Effect("Derive", DurationPolicy.Infinite, Mod("Might", "Strength", MagnitudeSource.Target));
            var feedback = Effect("Feedback", DurationPolicy.Infinite, Mod("Strength", "Might", MagnitudeSource.Target));
            gc.ApplyEffect(derive);
            var snapshot = gc.CaptureSnapshot();
            snapshot.ActiveEffects.Clear();
            snapshot.ActiveEffects.Add(Record(derive, gc));
            snapshot.ActiveEffects.Add(Record(feedback, gc));

            var refused = Assert.Throws<SnapshotRefusedException>(() => gc.RestoreSnapshot(snapshot));
            Assert.That(refused.Reason, Is.EqualTo("dependency-cycle"));
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.GetCurrentValue("Might"), Is.EqualTo(10f).Within(1e-4f));

            gc.ApplyEffect(Effect("Train", DurationPolicy.Instant, Flat("Strength", 5f)));
            Assert.That(gc.GetCurrentValue("Might"), Is.EqualTo(15f).Within(1e-4f), "the standing Derive still follows Strength");
        }

        [Test]
        public void Restore_TheRecordsItReplacesNoLongerCount()
        {
            // Derive stands; a document holding only Feedback replaces it, so no cycle stands after the restore.
            var gc = Controller(Attr("Strength", 10f), Attr("Might", 0f));
            gc.ApplyEffect(Effect("Derive", DurationPolicy.Infinite, Mod("Might", "Strength", MagnitudeSource.Target)));
            var snapshot = gc.CaptureSnapshot();
            snapshot.ActiveEffects.Clear();
            snapshot.ActiveEffects.Add(Record(Effect("Feedback", DurationPolicy.Infinite, Mod("Strength", "Might", MagnitudeSource.Target)), gc));
            DropCurrentValueCopies(snapshot); // the document no longer gives them (§14.4 step 6)

            gc.RestoreSnapshot(snapshot);

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.GetCurrentValue("Strength"), Is.EqualTo(10f).Within(1e-4f));
        }

        [Test]
        public void Restore_ACycleThroughAnotherControllersStandingRecord_IsRefused()
        {
            // a's Might reads b's Strength (Lend on a by b stands); b's document has Borrow reading a's Might.
            var a = Controller(Attr("Strength", 10f), Attr("Might", 0f));
            var b = Controller(Attr("Strength", 10f), Attr("Might", 0f));
            a.ApplyEffect(Effect("Lend", DurationPolicy.Infinite, Mod("Might", "Strength", MagnitudeSource.Source)), 1, b, null);
            var snapshot = b.CaptureSnapshot();
            snapshot.ActiveEffects.Add(Record(Effect("Borrow", DurationPolicy.Infinite, Mod("Strength", "Might", MagnitudeSource.Source)), a,
                other: true, lastValues: new Dictionary<string, float> { ["Might"] = 10f }));

            var refused = Assert.Throws<SnapshotRefusedException>(() => b.RestoreSnapshot(snapshot));
            Assert.That(refused.Reason, Is.EqualTo("dependency-cycle"));
            Assert.That(b.Effects.ActiveEffects.Count, Is.EqualTo(0));
            Assert.That(a.GetCurrentValue("Might"), Is.EqualTo(10f).Within(1e-4f));
        }

        [Test]
        public void Restore_AFrozenMagnitudeIsNoDependency()
        {
            var gc = Controller(Attr("Strength", 10f), Attr("Might", 0f));
            gc.ApplyEffect(Effect("Derive", DurationPolicy.Infinite, Mod("Might", "Strength", MagnitudeSource.Target)));
            var snapshot = gc.CaptureSnapshot();
            var feedback = Record(Effect("Feedback", DurationPolicy.Infinite, Mod("Strength", "Might", MagnitudeSource.Target)), gc);
            feedback.CapturedMagnitudes = new[] { 3f };
            feedback.ActivationOrder = snapshot.ActiveEffects[0].ActivationOrder + 1;
            snapshot.ActiveEffects.Add(feedback);
            DropCurrentValueCopies(snapshot); // the document no longer gives them (§14.4 step 6)

            gc.RestoreSnapshot(snapshot);

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(2));
        }
    }
}
