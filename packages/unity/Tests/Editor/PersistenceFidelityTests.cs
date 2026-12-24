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
    /// Regression coverage for the independent persistence/progression eval findings:
    ///   F-PERSIST-1  directly-granted (loose) tags round-trip through a snapshot onto a fresh controller.
    ///   F-PERSIST-2  an effect's instigator/source is persisted, so a source-scaled magnitude (§9.4.2)
    ///                re-derives against the original instigator after restore, not the restoring controller.
    ///   F-PROGRESS-2 RecalculateAttributes resolves a dependency on a LATER-ordered attribute in a single
    ///                call (iterates to a fixed point) — no stale value after e.g. leveling.
    ///   F-PROGRESS-1 a ScalableFloat magnitude with a level curve scales by the applied level.
    /// </summary>
    [TestFixture]
    public class PersistenceFidelityTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private AttributeSetDefinition Set(string name, params AttributeDefinition[] attrs)
        {
            var so = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(so);
            so.Populate(name, null, new List<AttributeDefinition>(attrs));
            return so;
        }

        private static AttributeDefinition Stat(string n, float v) =>
            new AttributeDefinition { Name = n, DefaultBaseValue = v, Category = AttributeCategory.Statistic };

        private UgasController Controller(AttributeSetDefinition set)
        {
            var go = new GameObject("gc");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            return gc;
        }

        private GameplayEffectDefinition Effect(string name, DurationPolicy policy, params ModifierDefinition[] mods)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, default, default, ExecutionPolicy.RunInParallel, 0, new List<ModifierDefinition>(mods), null, null, null);
            return e;
        }

        // ===================== F-PERSIST-1 — loose tags round-trip =====================
        [Test]
        public void Snapshot_RestoresDirectlyGrantedTags_OntoFreshController()
        {
            var a = Controller(Set("S", Stat("Health", 100f)));
            a.GrantTag("State.Alive");
            a.GrantTag("Class.Barbarian");
            a.GrantTag("Quest.RescueThePrince");
            var snap = a.CaptureSnapshot();

            var b = Controller(Set("S", Stat("Health", 100f))); // fresh controller, as loading a save
            b.RestoreSnapshot(snap);

            Assert.That(b.OwnedTags.HasTag("State.Alive"), Is.True, "directly-granted lifecycle tag restored (was lost before F-PERSIST-1)");
            Assert.That(b.OwnedTags.HasTag("Class.Barbarian"), Is.True, "class tag restored");
            Assert.That(b.OwnedTags.HasTag("Quest.RescueThePrince"), Is.True, "quest flag restored");
        }

        // ===================== F-PERSIST-2 — instigator/source round-trip =====================
        [Test]
        public void Snapshot_RestoresEffectInstigator_SourceScaledMagnitudeReDerivesAgainstSource()
        {
            var source = Controller(Set("Src", Stat("Might", 100f)));
            var target = Controller(Set("Tgt", Stat("Might", 10f), Stat("MaxHealth", 50f)));

            // Infinite buff on target: MaxHealth += SOURCE.Might (AttributeBased, Source-scaled §9.4.2).
            var buff = Effect("GE_SourceBuff", DurationPolicy.Infinite,
                new ModifierDefinition
                {
                    Attribute = "MaxHealth", Operation = ModifierOp.Add,
                    Magnitude = new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "Might", Source = MagnitudeSource.Source, Coefficient = 1f },
                });
            target.ApplyEffect(buff, 1, source);
            Assert.That(target.GetCurrentValue("MaxHealth"), Is.EqualTo(150f).Within(1e-4f), "50 + source Might 100 = 150 pre-save");

            var snap = target.CaptureSnapshot();
            var restored = Controller(Set("Tgt", Stat("Might", 10f), Stat("MaxHealth", 50f))); // fresh; source still alive
            restored.RestoreSnapshot(snap);

            Assert.That(restored.GetCurrentValue("MaxHealth"), Is.EqualTo(150f).Within(1e-4f),
                "source-scaled buff re-derives against the RESTORED instigator (source Might 100 → 150), not the restoring controller's Might 10 (which would give 60)");
        }

        // ===================== §14.3.2 — SourceLastValues =====================
        private GameplayEffectDefinition Anthem() =>
            Effect("GE_Anthem", DurationPolicy.Infinite,
                new ModifierDefinition
                {
                    Attribute = "Attack", Operation = ModifierOp.Add,
                    Magnitude = new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "Charisma", Source = MagnitudeSource.Source, Coefficient = 2f },
                });

        [Test]
        public void Snapshot_KeepsTheValueALiveSourceMagnitudeReadsOfAnotherInstigator()
        {
            var bard = Controller(Set("Bard", Stat("Charisma", 25f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            ally.ApplyEffect(Anthem(), 1, bard);

            var record = ally.CaptureSnapshot().ActiveEffects[0];

            Assert.That(record.InstigatorIsOther, Is.True, "the instigator is another GC (§14.3.2)");
            Assert.That(record.SourceLastValues, Is.Not.Null, "a record of another instigator with a live Source read keeps its values");
            Assert.That(record.SourceLastValues["Charisma"], Is.EqualTo(25f).Within(1e-4f), "the instigator's Charisma at the capture");
        }

        [Test]
        public void Restore_ReadsTheKeptValue_WhenTheInstigatorNoLongerExists()
        {
            var bard = Controller(Set("Bard", Stat("Charisma", 25f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            ally.ApplyEffect(Anthem(), 1, bard);
            var snap = ally.CaptureSnapshot();
            Object.DestroyImmediate(bard.gameObject);

            var restored = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            restored.RestoreSnapshot(snap);

            Assert.That(restored.GetCurrentValue("Attack"), Is.EqualTo(100f).Within(1e-4f),
                "50 + 2 x the kept Charisma 25, not the restoring controller's own Charisma 10");
            var again = restored.CaptureSnapshot().ActiveEffects[0];
            Assert.That(again.InstigatorIsOther, Is.True, "a later capture still marks the instigator as another GC");
            Assert.That(again.SourceLastValues["Charisma"], Is.EqualTo(25f).Within(1e-4f), "and writes the same kept value again");
        }

        [Test]
        public void Restore_RefusesARecordOfAnotherInstigatorWithoutItsKeptValue()
        {
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            var snap = new GCSnapshot { OwnerActorId = ally.name };
            snap.Attributes.Add(new AttributeState { Set = "Ally", Name = "Attack", BaseValue = 50f });
            snap.Attributes.Add(new AttributeState { Set = "Ally", Name = "Charisma", BaseValue = 10f });
            snap.ActiveEffects.Add(new ActiveEffectRecord
            {
                Handle = 1, Effect = Anthem(), Level = 1, InstanceCount = 1, InstigatorIsOther = true,
                SourceLastValues = new Dictionary<string, float> { ["Luck"] = 3f },
            });

            var refused = Assert.Throws<SnapshotRefusedException>(() => ally.RestoreSnapshot(snap));
            Assert.That(refused.Reason, Is.EqualTo("content-mismatch"), "§14.4.1");
            Assert.That(ally.GetCurrentValue("Attack"), Is.EqualTo(50f).Within(1e-4f), "a refused load changes nothing");
            Assert.That(ally.Effects.ActiveEffects.Count, Is.EqualTo(0), "no instance was restored");
        }

        // ===================== F-PROGRESS-2 — recalc resolves a later-ordered dependency =====================
        [Test]
        public void RecalculateAttributes_ResolvesLaterOrderedDependency_InOneRecalc()
        {
            // Derived is declared FIRST, Source LAST. Derived += self.Source (AttributeBased).
            var gc = Controller(Set("S", Stat("Derived", 0f), Stat("Source", 50f)));
            var effect = Effect("GE_Derive", DurationPolicy.Infinite,
                new ModifierDefinition
                {
                    Attribute = "Derived", Operation = ModifierOp.Add,
                    Magnitude = new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "Source", Coefficient = 1f },
                });
            gc.ApplyEffect(effect); // no external source → reads self.Source
            Assert.That(gc.GetCurrentValue("Derived"), Is.EqualTo(50f).Within(1e-4f), "Derived = 0 + Source 50");

            // Change the (later-ordered) Source base, then a SINGLE recalc: Derived must resolve to the new value.
            gc.FindAttribute("Source").BaseValue = 100f;
            gc.RecalculateAttributes();
            Assert.That(gc.GetCurrentValue("Derived"), Is.EqualTo(100f).Within(1e-4f),
                "one recalc resolves the dependency on the later-ordered Source (fixed-point) — not the stale 50 a single forward pass would leave");
        }

        // ===================== F-PROGRESS-1 — ScalableFloat level curve (named-table seam, §9.4.2) =====================
        [Test]
        public void ScalableFloat_LevelCurve_ScalesByAppliedLevel()
        {
            // A registered curve table (an engine seam): level 1 → ×1, level 10 → ×3, linear between.
            System.Func<float, float> powerCurve = lvl => Mathf.Lerp(1f, 3f, Mathf.InverseLerp(1f, 10f, lvl));

            var lo = Controller(Set("S", Stat("Power", 0f))); lo.RegisterCurve("PowerCurve", powerCurve);
            lo.ApplyEffect(CurvedBoon("GE_L1"), 1);
            Assert.That(lo.GetBaseValue("Power"), Is.EqualTo(10f).Within(1e-4f), "level 1: 10 × curve(1)=1 = 10");

            var hi = Controller(Set("S", Stat("Power", 0f))); hi.RegisterCurve("PowerCurve", powerCurve);
            hi.ApplyEffect(CurvedBoon("GE_L10"), 10);
            Assert.That(hi.GetBaseValue("Power"), Is.EqualTo(30f).Within(1e-4f), "level 10: 10 × curve(10)=3 = 30 (curve scales by level; was flat 10 before F-PROGRESS-1)");

            var mid = Controller(Set("S", Stat("Power", 0f))); mid.RegisterCurve("PowerCurve", powerCurve);
            mid.ApplyEffect(CurvedBoon("GE_L5"), 5);
            Assert.That(mid.GetBaseValue("Power"), Is.EqualTo(18.8889f).Within(1e-3f), "level 5 interpolates ≈ 18.89");

            // No curve registered → the application fails (§9.4.2); it never falls back to the flat Value.
            var flat = Controller(Set("S", Stat("Power", 0f)));
            flat.ApplyEffect(CurvedBoon("GE_Flat"), 10);
            Assert.That(flat.GetBaseValue("Power"), Is.EqualTo(0f).Within(1e-4f), "no curve registered → application fails, nothing changes");
        }

        private GameplayEffectDefinition CurvedBoon(string name) =>
            Effect(name, DurationPolicy.Instant,
                new ModifierDefinition { Attribute = "Power", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.ScalableCurved(10f, "PowerCurve", null) });

        // Edit Mode does not run OnDestroy on DestroyImmediate: run it as Play Mode would, then destroy.
        private static void Kill(UgasController gc)
        {
            typeof(UgasController).GetMethod("OnDestroy", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
                .Invoke(gc, null);
            Object.DestroyImmediate(gc.gameObject);
        }

        // Unity can destroy a source without running OnDestroy (Edit Mode, a never-active GameObject): a later
        // capture still keeps its values from the attribute data the controller holds, so the snapshot loads.
        [Test]
        public void Capture_AfterASourceIsDestroyedWithoutOnDestroy_KeepsItsValues()
        {
            var bard = Controller(Set("Bard", Stat("Charisma", 25f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            ally.ApplyEffect(Anthem(), 1, bard);
            Object.DestroyImmediate(bard.gameObject); // Edit Mode: OnDestroy does not run

            var snap = ally.CaptureSnapshot();
            var record = snap.ActiveEffects[0];
            Assert.That(record.InstigatorIsOther, Is.True);
            Assert.That(record.SourceLastValues, Is.Not.Null, "the destroyed source's values are kept");
            Assert.That(record.SourceLastValues["Charisma"], Is.EqualTo(25f).Within(1e-4f));
            var fresh = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            Assert.DoesNotThrow(() => fresh.RestoreSnapshot(snap), "a runtime-generated snapshot loads");
        }

        // A source that backs only a periodic Add still keeps its values when destroyed, so a later capture loads.
        [Test]
        public void Capture_AfterAPeriodicOnlySourceIsDestroyed_KeepsItsValues()
        {
            var bard = Controller(Set("Bard", Stat("Charisma", 25f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_Chant", DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1.0 }, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition
                    {
                        Attribute = "Attack", Operation = ModifierOp.Add,
                        Magnitude = new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "Charisma", Source = MagnitudeSource.Source, Coefficient = 1f },
                    },
                }, null, null, null);
            ally.ApplyEffect(e, 1, bard);
            Kill(bard);

            var snap = ally.CaptureSnapshot();
            var record = snap.ActiveEffects.Find(r => r.Effect == e);
            Assert.That(record.InstigatorIsOther, Is.True);
            Assert.That(record.SourceLastValues, Is.Not.Null, "the destroyed source's values are kept");
            Assert.That(record.SourceLastValues["Charisma"], Is.EqualTo(25f).Within(1e-4f));
            var fresh = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            Assert.DoesNotThrow(() => fresh.RestoreSnapshot(snap), "a runtime-generated snapshot loads");
        }

        // §4.3, §9.1: the host's teardown is a destruction request, so an application in the name of a GC it
        // destroyed fails and the target holds nothing to capture.
        [Test]
        public void Capture_OfAnApplicationFromAnAlreadyDestroyedSource_HasNoRecord()
        {
            var bard = Controller(Set("Bard", Stat("Charisma", 25f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            Kill(bard);
            Assert.That(ally.ApplyEffect(Anthem(), 1, bard), Is.Null);

            Assert.That(ally.CaptureSnapshot().ActiveEffects, Is.Empty);
        }

        // A merge from another already-destroyed source is refused (§4.3), so the capture keeps the values of the first
        // source, the ones the instance still reads.
        [Test]
        public void Capture_AfterAMergeFromAnotherDestroyedSource_KeepsTheNewSourcesValues()
        {
            var first = Controller(Set("Bard", Stat("Charisma", 25f)));
            var second = Controller(Set("Bard", Stat("Charisma", 99f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_AnthemMerge", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInMerge, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition
                    {
                        Attribute = "Attack", Operation = ModifierOp.Add,
                        Magnitude = new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "Charisma", Source = MagnitudeSource.Source, Coefficient = 1f },
                    },
                }, null, null, null);
            ally.ApplyEffect(e, 1, first);
            Kill(first);
            Kill(second);
            ally.ApplyEffect(e, 1, second);

            var record = ally.CaptureSnapshot().ActiveEffects.Find(r => r.Effect == e);
            Assert.That(record.SourceLastValues, Is.Not.Null);
            Assert.That(record.SourceLastValues["Charisma"], Is.EqualTo(25f).Within(1e-4f), "the first source's values: the second application was refused");
        }

        // An instance from another GC with no late Source reads, restored after that GC is gone, has no instigator:
        // the next capture does not read it as self-applied.
        [Test]
        public void Restore_OfAConstantEffectWhoseInstigatorIsGone_KeepsNoInstigator()
        {
            var bard = Controller(Set("Bard", Stat("Charisma", 25f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f)));
            var e = Effect("GE_Blessing", DurationPolicy.Infinite,
                new ModifierDefinition { Attribute = "Attack", Operation = ModifierOp.Add, Magnitude = new MagnitudeDefinition { Type = MagnitudeType.ScalableFloat, Value = 5f } });
            ally.ApplyEffect(e, 1, bard);
            var snap = ally.CaptureSnapshot();
            Assert.That(snap.ActiveEffects[0].InstigatorIsOther, Is.True, "precondition");
            Kill(bard);

            var fresh = Controller(Set("Ally", Stat("Attack", 50f)));
            fresh.RestoreSnapshot(snap);
            var record = fresh.CaptureSnapshot().ActiveEffects[0];
            Assert.That(record.InstigatorIsOther || record.NoInstigator, Is.True, "never read as self-applied");
            Assert.That(record.NoInstigator, Is.True);
        }

        // A document record of a destroyed instigator names no InstigatorGC but keeps its SourceLastValues: read back,
        // it still marks another GC, so the kept values are read.
        [Test]
        public void SnapshotDocument_RoundTripsKeptSourceValues_OfADestroyedInstigator()
        {
            var bard = Controller(Set("Bard", Stat("Charisma", 25f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            var anthem = Anthem();
            ally.ApplyEffect(anthem, 1, bard);
            Kill(bard);
            var doc = Conformance.SnapshotDocument.Write(ally, ally.CaptureSnapshot(), c => c == ally ? "ally" : "bard");

            var fresh = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            using (var world = new Conformance.World())
            {
                world.Effects[anthem.EffectName] = anthem;
                fresh.RestoreSnapshot(Conformance.SnapshotDocument.Read(doc, world, fresh, id => id == "ally" ? fresh : null));
            }

            Assert.That(fresh.GetCurrentValue("Attack"), Is.EqualTo(100f).Within(1e-4f), "50 + 2 x the kept Charisma 25");
        }
    
        // §14.3.2 CapturedAttributes holds the Current Value a Snapshot magnitude read, as the record kept it, not one
        // rebuilt from the magnitude: (1.5 + 1e8) rounds to 1e8 in single precision, which inverts to 0. A load keeps
        // the value, so the next save writes it again (#136).
        [Test]
        public void SnapshotDocument_WritesTheCapturedValue_NotOneRebuiltFromTheMagnitude()
        {
            var e = Effect("GE_Focus", DurationPolicy.Infinite,
                new ModifierDefinition
                {
                    Attribute = "Attack", Operation = ModifierOp.Add,
                    Magnitude = new MagnitudeDefinition
                    {
                        Type = MagnitudeType.AttributeBased, BackingAttribute = "Power", Source = MagnitudeSource.Target,
                        Coefficient = 1f, PreMultiplyAdditive = 1e8f, Snapshot = true,
                    },
                });
            var gc = Controller(Set("S", Stat("Attack", 0f), Stat("Power", 1.5f)));
            gc.ApplyEffect(e, 1);
            var doc = Conformance.SnapshotDocument.Write(gc, gc.CaptureSnapshot());
            Assert.That(CapturedTarget(doc, "Power"), Is.EqualTo(1.5), "the value read, not the inverted magnitude");

            var fresh = Controller(Set("S", Stat("Attack", 0f), Stat("Power", 7f)));
            using (var world = new Conformance.World())
            {
                world.Effects[e.EffectName] = e;
                fresh.RestoreSnapshot(Conformance.SnapshotDocument.Read(doc, world, fresh));
            }
            var again = Conformance.SnapshotDocument.Write(fresh, fresh.CaptureSnapshot());
            Assert.That(CapturedTarget(again, "Power"), Is.EqualTo(1.5), "a load keeps the captured value for the next save");
        }

        // §9.5: a calculation that captures the source's Power OnApplication and deals it to Health at each execution.
        private sealed class PowerOnApplicationCalc : IExecutionCalculation
        {
            public IReadOnlyList<AttributeCapture> SourceCaptureDefinitions { get; } =
                new[] { new AttributeCapture("Power", CaptureTime.OnApplication) };

            public void Execute(ExecutionContext context) => context.AddToTarget("Health", -context.SourceAttribute("Power"));
        }

        private GameplayEffectDefinition Burn()
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_Burn", DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1f },
                ExecutionPolicy.RunInParallel, 0, new List<ModifierDefinition>(), null, null, null);
            e.SetExecutionClass("PowerOnApplication");
            return e;
        }

        private UgasController BurnTarget()
        {
            var gc = Controller(Set("Victim", Stat("Health", 100f)));
            gc.RegisterExecution("PowerOnApplication", new PowerOnApplicationCalc());
            return gc;
        }

        // §9.5: an OnApplication capture keeps the value read when the effect was applied, whatever the source does later.
        [Test]
        public void OnApplicationCapture_KeepsTheAppliedTimeValue_AfterTheSourceChanges()
        {
            var mage = Controller(Set("Mage", Stat("Power", 10f)));
            var victim = BurnTarget();
            victim.ApplyEffect(Burn(), 1, mage);
            mage.FindAttribute("Power").BaseValue = 30f;
            mage.RecalculateAttributes();

            victim.Tick(1.5f);
            Assert.That(victim.GetBaseValue("Health"), Is.EqualTo(90f).Within(1e-4f), "the captured Power 10, not 30");
        }

        // §9.5, §14.3.2: an OnApplication capture is written to CapturedAttributes by side, and a load keeps it.
        [Test]
        public void OnApplicationCapture_RoundTripsThroughCapturedAttributes()
        {
            var mage = Controller(Set("Mage", Stat("Power", 10f)));
            var victim = BurnTarget();
            var burn = Burn();
            victim.ApplyEffect(burn, 1, mage);
            mage.FindAttribute("Power").BaseValue = 30f;
            mage.RecalculateAttributes();

            var doc = Conformance.SnapshotDocument.Write(victim, victim.CaptureSnapshot(), c => c == victim ? "victim" : "mage");
            var record = (Dictionary<string, object>)((System.Collections.IList)doc["activeEffects"])[0];
            var captured = (Dictionary<string, object>)record["capturedAttributes"];
            Assert.That(System.Convert.ToDouble(((Dictionary<string, object>)captured["source"])["Power"]), Is.EqualTo(10.0));

            var fresh = BurnTarget();
            using (var world = new Conformance.World())
            {
                world.Effects[burn.EffectName] = burn;
                fresh.RestoreSnapshot(Conformance.SnapshotDocument.Read(doc, world, fresh, id => id == "victim" ? fresh : id == "mage" ? mage : null));
            }
            fresh.Tick(1.5f);
            Assert.That(fresh.GetBaseValue("Health"), Is.EqualTo(90f).Within(1e-4f), "the restored capture, not the live Power 30");
            var again = Conformance.SnapshotDocument.Write(fresh, fresh.CaptureSnapshot(), c => c == fresh ? "victim" : "mage");
            var againCaptured = (Dictionary<string, object>)((Dictionary<string, object>)((System.Collections.IList)again["activeEffects"])[0])["capturedAttributes"];
            Assert.That(System.Convert.ToDouble(((Dictionary<string, object>)againCaptured["source"])["Power"]), Is.EqualTo(10.0));
        }

        // §9.5, §9.1 test 3: a capture of an Attribute its side does not register fails the application.
        [Test]
        public void CaptureOfAnUnregisteredAttribute_FailsTheApplication()
        {
            var peasant = Controller(Set("Peasant", Stat("Strength", 3f)));
            var victim = BurnTarget();
            Assert.That(victim.ApplyEffect(Burn(), 1, peasant), Is.Null);
            Assert.That(victim.Effects.ActiveEffects, Is.Empty);
        }

        // §9.5: a calculation that captures the source's Power OnExecution and deals it to Health at each execution.
        private sealed class PowerOnExecutionCalc : IExecutionCalculation
        {
            public IReadOnlyList<AttributeCapture> SourceCaptureDefinitions { get; } =
                new[] { new AttributeCapture("Power", CaptureTime.OnExecution) };

            public void Execute(ExecutionContext context) => context.AddToTarget("Health", -context.SourceAttribute("Power"));
        }

        private GameplayEffectDefinition Strike(string calc, DurationPolicy policy = DurationPolicy.Instant, float period = 0f)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_Strike_" + calc + policy, policy, default,
                period > 0f ? new PeriodDefinition { Period = period } : default,
                ExecutionPolicy.RunInParallel, 0, new List<ModifierDefinition>(), null, null, null);
            e.SetExecutionClass(calc);
            return e;
        }

        private UgasController Duelist()
        {
            var gc = Controller(Set("Duelist", Stat("Health", 100f), Stat("Power", 7f)));
            gc.RegisterExecution("PowerOnApplication", new PowerOnApplicationCalc());
            gc.RegisterExecution("PowerOnExecution", new PowerOnExecutionCalc());
            return gc;
        }

        // #154, §9.5: a Source capture of an Instant application with no instigator reads the target, as it does on a
        // durational effect and as a Source magnitude does (§9.4.2).
        [TestCase("PowerOnApplication")]
        [TestCase("PowerOnExecution")]
        public void SourceCapture_OfAnInstantApplicationWithNoSource_ReadsTheTarget(string calc)
        {
            var gc = Duelist();
            gc.ApplyEffect(Strike(calc));
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(93f).Within(1e-4f), "the target's Power 7, not 0");
        }

        // A mage whose own buff raises its Power from 10 to 30; destroying it removes the buff after step 2 (§4.3).
        private UgasController BuffedMage()
        {
            var mage = Controller(Set("Mage", Stat("Power", 10f)));
            mage.ApplyEffect(Effect("GE_Focus", DurationPolicy.Infinite,
                new ModifierDefinition { Attribute = "Power", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(20f) }));
            Assert.That(mage.GetCurrentValue("Power"), Is.EqualTo(30f).Within(1e-4f));
            return mage;
        }

        private UgasController OnExecutionTarget()
        {
            var gc = Controller(Set("Victim", Stat("Health", 100f)));
            gc.RegisterExecution("PowerOnExecution", new PowerOnExecutionCalc());
            return gc;
        }

        // #154, §9.4.2, §9.5: an OnExecution Source capture is a late Source read: once the instigator is destroyed it
        // returns the instigator's Current Value at step 2 of its cleanup (§4.3).
        [Test]
        public void OnExecutionSourceCapture_AfterTheSourceIsDestroyed_ReadsItsLastValue()
        {
            var mage = BuffedMage();
            var victim = OnExecutionTarget();
            victim.ApplyEffect(Strike("PowerOnExecution", DurationPolicy.Infinite, 1f), 1, mage);
            Kill(mage);

            victim.Tick(1.5f);
            Assert.That(victim.GetBaseValue("Health"), Is.EqualTo(70f).Within(1e-4f), "the mage's last Power 30");
        }

        // #154, §14.3.2: the Attribute an OnExecution Source capture reads is kept in SourceLastValues, and a load
        // restores the instance reading it.
        [Test]
        public void OnExecutionSourceCapture_IsKeptInSourceLastValues_AndRestored()
        {
            var mage = BuffedMage();
            var victim = OnExecutionTarget();
            var strike = Strike("PowerOnExecution", DurationPolicy.Infinite, 1f);
            victim.ApplyEffect(strike, 1, mage);
            var live = victim.CaptureSnapshot().ActiveEffects.Find(r => r.Effect == strike);
            Assert.That(live.SourceLastValues, Is.Not.Null, "an existing instigator's values are written");
            Assert.That(live.SourceLastValues["Power"], Is.EqualTo(30f).Within(1e-4f));
            Kill(mage);

            var snap = victim.CaptureSnapshot();
            var record = snap.ActiveEffects.Find(r => r.Effect == strike);
            Assert.That(record.SourceLastValues, Is.Not.Null, "the destroyed source's values are kept");
            Assert.That(record.SourceLastValues["Power"], Is.EqualTo(30f).Within(1e-4f));

            var fresh = OnExecutionTarget();
            fresh.RestoreSnapshot(snap);
            fresh.Tick(1.5f);
            Assert.That(fresh.GetBaseValue("Health"), Is.EqualTo(70f).Within(1e-4f), "the kept Power 30 after the load");
        }

        // §14.4.1: a record of another instigator that lacks an OnExecution Source capture's Attribute is refused.
        [Test]
        public void Restore_OfARecordLackingAnOnExecutionCapturesValue_IsRefused()
        {
            var mage = BuffedMage();
            var victim = OnExecutionTarget();
            var strike = Strike("PowerOnExecution", DurationPolicy.Infinite, 1f);
            victim.ApplyEffect(strike, 1, mage);
            var snap = victim.CaptureSnapshot();
            int i = snap.ActiveEffects.FindIndex(r => r.Effect == strike);
            var r0 = snap.ActiveEffects[i];
            r0.SourceLastValues = null;
            snap.ActiveEffects[i] = r0;

            var fresh = OnExecutionTarget();
            var e = Assert.Throws<SnapshotRefusedException>(() => fresh.RestoreSnapshot(snap));
            Assert.That(e.Reason, Is.EqualTo("content-mismatch"));
        }

        private static double CapturedTarget(Dictionary<string, object> doc, string attribute)
        {
            var record = (Dictionary<string, object>)((System.Collections.IList)doc["activeEffects"])[0];
            var captured = (Dictionary<string, object>)record["capturedAttributes"];
            return System.Convert.ToDouble(((Dictionary<string, object>)captured["target"])[attribute]);
        }

        // A RunInSequence instance queued through the Effects API (no recalculation follows) still keeps its
        // destroyed source's values, so a later capture loads.
        [Test]
        public void Capture_AfterAQueuedInstanceSourceIsDestroyed_KeepsItsValues()
        {
            var bard = Controller(Set("Bard", Stat("Charisma", 25f)));
            var bard2 = Controller(Set("Bard", Stat("Charisma", 30f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_Verse", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInSequence, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition
                    {
                        Attribute = "Attack", Operation = ModifierOp.Add,
                        Magnitude = new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "Charisma", Source = MagnitudeSource.Source, Coefficient = 1f },
                    },
                }, null, null, null);
            ally.Effects.ApplyEffect(e, 1, -1, bard);
            ally.Effects.ApplyEffect(e, 1, -1, bard2);
            Assert.That(ally.Effects.QueuedEffects.Count, Is.EqualTo(1));
            Kill(bard2);

            var snap = ally.CaptureSnapshot();
            var queued = snap.ActiveEffects.Find(r => r.Effect == e && r.ExecutionPolicyState?.QueueIndex == 1);
            Assert.That(queued.SourceLastValues, Is.Not.Null, "the destroyed source's values are kept");
            Assert.That(queued.SourceLastValues["Charisma"], Is.EqualTo(30f).Within(1e-4f));
            var fresh = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            Assert.DoesNotThrow(() => fresh.RestoreSnapshot(snap), "a runtime-generated snapshot loads");
        }

        private GameplayEffectDefinition Verse(ExecutionPolicy policy)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_Verse", DurationPolicy.Infinite, default, default, policy, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition
                    {
                        Attribute = "Attack", Operation = ModifierOp.Add,
                        Magnitude = new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "Charisma", Source = MagnitudeSource.Source, Coefficient = 1f },
                    },
                }, null, null, null);
            return e;
        }

        // A queued instance restored through the Effects API (captured magnitudes given, so no recalculation reads
        // its source) still keeps its source's values once that source is destroyed, so a later capture loads.
        [Test]
        public void Capture_AfterARestoredQueuedInstanceSourceIsDestroyed_KeepsItsValues()
        {
            var bard = Controller(Set("Bard", Stat("Charisma", 25f)));
            var bard2 = Controller(Set("Bard", Stat("Charisma", 30f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            var e = Verse(ExecutionPolicy.RunInSequence);
            ally.Effects.RestoreActive(e, 1, false, -1.0, double.PositiveInfinity, 0, 1, bard, -1, null, new[] { 25f });
            ally.Effects.RestoreQueued(e, 1, -1.0, bard2, -1, null, new[] { 30f });
            Assert.That(ally.Effects.QueuedEffects.Count, Is.EqualTo(1));
            Kill(bard2);

            var snap = ally.CaptureSnapshot();
            var queued = snap.ActiveEffects.Find(r => r.Effect == e && r.ExecutionPolicyState?.QueueIndex == 1);
            Assert.That(queued.SourceLastValues, Is.Not.Null, "the destroyed source's values are kept");
            Assert.That(queued.SourceLastValues["Charisma"], Is.EqualTo(30f).Within(1e-4f));
            var fresh = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            Assert.DoesNotThrow(() => fresh.RestoreSnapshot(snap), "a runtime-generated snapshot loads");
        }

        private sealed class MergeThenFailCalc : IExecutionCalculation
        {
            public GameplayEffectDefinition Merge;
            public UgasController Replacement;

            public void Execute(ExecutionContext context)
            {
                ((UgasController)context.Target).ApplyEffect(Merge, 1, Replacement);
                typeof(UgasController).GetMethod("OnDestroy", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
                    .Invoke(Replacement, null);
                throw new System.InvalidOperationException("fail the commit");
            }
        }

        // A commit that merges onto an instance of a destroyed source, then loses the new source, rolls back to
        // the original source's kept values, not the replacement's.
        [Test]
        public void RolledBackMerge_KeepsTheOriginalSourcesKeptValues()
        {
            var bard = Controller(Set("Bard", Stat("Charisma", 25f)));
            var minstrel = Controller(Set("Bard", Stat("Charisma", 99f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            var e = Verse(ExecutionPolicy.RunInMerge);
            ally.ApplyEffect(e, 1, bard);
            Kill(bard);

            var cost = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(cost);
            cost.Populate("Song.Cost", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0, null, null, null, null);
            cost.SetExecutionClass("MergeThenFail");
            var song = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(song);
            song.Populate("Song", new AbilityTagSet(), null, null, null);
            song.BindEffects(cost, null);
            ally.RegisterExecution("MergeThenFail", new MergeThenFailCalc { Merge = e, Replacement = minstrel });
            ally.GrantAbility(song);

            ally.BeginActivation("A", "Song");
            try { ally.ResolveActivation("A", true); } catch (System.InvalidOperationException) { }
            Assert.That(ally.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Rejected), "the commit rolled back");

            var record = ally.CaptureSnapshot().ActiveEffects.Find(r => r.Effect == e);
            Assert.That(record.SourceLastValues, Is.Not.Null);
            Assert.That(record.SourceLastValues["Charisma"], Is.EqualTo(25f).Within(1e-4f), "the original source's kept value");
        }

        private sealed class DestroySourceThenFailCalc : IExecutionCalculation
        {
            public UgasController Source;

            public void Execute(ExecutionContext context)
            {
                typeof(UgasController).GetMethod("OnDestroy", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
                    .Invoke(Source, null);
                throw new System.InvalidOperationException("fail the commit");
            }
        }

        // A source destroyed during a commit that rolls back stays destroyed, so its kept values survive the rollback.
        [Test]
        public void SourceDestroyedInARolledBackCommit_KeepsItsValues()
        {
            var bard = Controller(Set("Bard", Stat("Charisma", 25f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            var e = Anthem();
            ally.ApplyEffect(e, 1, bard);

            var cost = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(cost);
            cost.Populate("Song.Cost", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0, null, null, null, null);
            cost.SetExecutionClass("DestroyThenFail");
            var song = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(song);
            song.Populate("Song", new AbilityTagSet(), null, null, null);
            song.BindEffects(cost, null);
            ally.RegisterExecution("DestroyThenFail", new DestroySourceThenFailCalc { Source = bard });
            ally.GrantAbility(song);

            ally.BeginActivation("A", "Song");
            try { ally.ResolveActivation("A", true); } catch (System.InvalidOperationException) { }
            Assert.That(ally.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Rejected), "the commit rolled back");
            Object.DestroyImmediate(bard.gameObject);

            var record = ally.CaptureSnapshot().ActiveEffects.Find(r => r.Effect == e);
            Assert.That(record.SourceLastValues, Is.Not.Null, "the destroyed source's values are kept");
            Assert.That(record.SourceLastValues["Charisma"], Is.EqualTo(25f).Within(1e-4f));
        }


        private sealed class MergeDestroyThenFailCalc : IExecutionCalculation
        {
            public GameplayEffectDefinition Merge;
            public UgasController Original, Replacement;

            public void Execute(ExecutionContext context)
            {
                ((UgasController)context.Target).ApplyEffect(Merge, 1, Replacement);
                typeof(UgasController).GetMethod("OnDestroy", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
                    .Invoke(Original, null);
                throw new System.InvalidOperationException("fail the commit");
            }
        }

        // A commit merges the instance from A to B, destroys A, then fails: the rollback restores A, which the
        // merge had unsubscribed from, and the record still keeps A's values so a later capture loads.
        [Test]
        public void RolledBackMerge_KeepsTheValuesOfAnOriginalSourceDestroyedDuringIt()
        {
            var bard = Controller(Set("Bard", Stat("Charisma", 25f)));
            var minstrel = Controller(Set("Bard", Stat("Charisma", 99f)));
            var ally = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            var e = Verse(ExecutionPolicy.RunInMerge);
            ally.ApplyEffect(e, 1, bard);

            var cost = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(cost);
            cost.Populate("Song.Cost", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0, null, null, null, null);
            cost.SetExecutionClass("MergeDestroyThenFail");
            var song = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(song);
            song.Populate("Song", new AbilityTagSet(), null, null, null);
            song.BindEffects(cost, null);
            ally.RegisterExecution("MergeDestroyThenFail", new MergeDestroyThenFailCalc { Merge = e, Original = bard, Replacement = minstrel });
            ally.GrantAbility(song);

            ally.BeginActivation("A", "Song");
            try { ally.ResolveActivation("A", true); } catch (System.InvalidOperationException) { }
            Assert.That(ally.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Rejected), "the commit rolled back");
            Object.DestroyImmediate(bard.gameObject);

            var snap = ally.CaptureSnapshot();
            var record = snap.ActiveEffects.Find(r => r.Effect == e);
            Assert.That(record.SourceLastValues, Is.Not.Null, "the destroyed original source's values are kept");
            Assert.That(record.SourceLastValues["Charisma"], Is.EqualTo(25f).Within(1e-4f));
            var fresh = Controller(Set("Ally", Stat("Attack", 50f), Stat("Charisma", 10f)));
            Assert.DoesNotThrow(() => fresh.RestoreSnapshot(snap), "a runtime-generated snapshot loads");
        }
    }
}
