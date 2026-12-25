using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Controller initialisation (SPEC §4.3, §9.7): the configuration's OwnedTags are one grant from a
    /// runtime-generated Infinite effect, then the configuration's startup effects apply in declared
    /// order. Generated effects are never serialized (§14).
    /// </summary>
    [TestFixture]
    public class ControllerStartupTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private T New<T>() where T : ScriptableObject
        {
            var so = ScriptableObject.CreateInstance<T>();
            _spawned.Add(so);
            return so;
        }

        private UgasController NewController()
        {
            var go = new GameObject("UGAS Startup Test");
            _spawned.Add(go);
            return go.AddComponent<UgasController>();
        }

        private AttributeSetDefinition Set()
        {
            var set = New<AttributeSetDefinition>();
            set.Populate("Stats", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Power", DefaultBaseValue = 10f, Min = AttributeBound.Off, Max = AttributeBound.Off },
            });
            return set;
        }

        private GameplayEffectDefinition Effect(string name, ModifierOp op, float magnitude, List<string> granted = null)
        {
            var e = New<GameplayEffectDefinition>();
            e.Populate(name, DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Power", Operation = op, Magnitude = MagnitudeDefinition.Scalable(magnitude) } },
                granted, null, null);
            return e;
        }

        private GameplayControllerConfig Config(List<string> ownedTags, List<StartupEffectConfig> startup)
        {
            var config = New<GameplayControllerConfig>();
            config.Populate(ownedTags, null, ControllerReplication.Mixed, "Test");
            config.SetAttributeSets(new List<AttributeSetDefinition> { Set() });
            config.SetStartupEffects(startup);
            return config;
        }

        [Test]
        public void OwnedTags_AreOneGrantFromAGeneratedInfiniteEffect()
        {
            var gc = NewController();
            gc.Bootstrap(Config(new List<string> { "Class.Warrior" }, null));

            Assert.That(gc.OwnedTags.GetTagCount("Class.Warrior"), Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            var generated = gc.Effects.ActiveEffects[0].Definition;
            Assert.That(generated.IsGenerated, Is.True);
            Assert.That(generated.DurationPolicy, Is.EqualTo(DurationPolicy.Infinite));
        }

        [Test]
        public void StartupEffects_ApplyInDeclaredOrder_AfterOwnedTags()
        {
            var gc = NewController();
            var add = Effect("GE_Add", ModifierOp.Add, 5f);
            var mul = Effect("GE_Mul", ModifierOp.Multiply, 2f);
            var names = new List<string>();
            gc.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Applied) names.Add(e.EffectName); };
            gc.RegisterEffect(mul); // resolved by name
            gc.Bootstrap(Config(new List<string> { "Class.Warrior" }, new List<StartupEffectConfig>
            {
                new StartupEffectConfig { Effect = add, Level = 1 },
                new StartupEffectConfig { EffectClass = "GE_Mul", Level = 1 },
            }));

            Assert.That(names, Is.EqualTo(new[] { "GE_Generated_OwnedTags", "GE_Add", "GE_Mul" }));
            Assert.That(gc.GetCurrentValue("Power"), Is.EqualTo(30f).Within(1e-5)); // (10 + 5) x (1 + 1)
        }

        [Test]
        public void Snapshot_NeverCarriesTheGeneratedEffectOrItsTags()
        {
            var gc = NewController();
            var buff = Effect("GE_Buff", ModifierOp.Add, 1f, new List<string> { "State.Buffed" });
            gc.Bootstrap(Config(new List<string> { "Class.Warrior" }, new List<StartupEffectConfig>
                { new StartupEffectConfig { Effect = buff, Level = 1 } }));
            gc.GrantTag("Quest.Done"); // a loose tag is still captured

            var snapshot = gc.CaptureSnapshot();
            Assert.That(snapshot.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(snapshot.ActiveEffects[0].Effect, Is.SameAs(buff));
            Assert.That(snapshot.OwnedTags, Is.EquivalentTo(new[] { "Quest.Done" }));

            // Restoring onto a freshly initialised controller does not double-count the owned tag.
            var restored = NewController();
            restored.Bootstrap(Config(new List<string> { "Class.Warrior" }, null));
            restored.RestoreSnapshot(snapshot);
            Assert.That(restored.OwnedTags.GetTagCount("Class.Warrior"), Is.EqualTo(1));
            Assert.That(restored.OwnedTags.GetTagCount("State.Buffed"), Is.EqualTo(1));
            Assert.That(restored.OwnedTags.GetTagCount("Quest.Done"), Is.EqualTo(1));
        }
    
        [Test]
        public void RoundTrip_WithTheUnchangedConfig_DoesNotDoubleStartupEffects()
        {
            var buff = Effect("GE_Buff", ModifierOp.Add, 5f, new List<string> { "State.Buffed" });
            var regen = New<GameplayEffectDefinition>();
            regen.Populate("GE_Regen", DurationPolicy.Infinite, default,
                new PeriodDefinition { Period = 1f, ExecuteOnApplication = false }, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Power", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(1f) } },
                new List<string> { "State.Regen" }, null, null);
            var config = Config(new List<string> { "Class.Warrior" }, new List<StartupEffectConfig>
            {
                new StartupEffectConfig { Effect = buff, Level = 1 },
                new StartupEffectConfig { Effect = regen, Level = 1 },
            });

            var gc = NewController();
            gc.Bootstrap(config);
            gc.Tick(1.5f); // one regen tick: Base 11
            var snapshot = gc.CaptureSnapshot();

            var restored = NewController();
            restored.Bootstrap(config);
            restored.RestoreSnapshot(snapshot);

            Assert.That(restored.Effects.ActiveEffects.Count, Is.EqualTo(3)); // generated + buff + regen
            Assert.That(restored.OwnedTags.GetTagCount("Class.Warrior"), Is.EqualTo(1));
            Assert.That(restored.OwnedTags.GetTagCount("State.Buffed"), Is.EqualTo(1));
            Assert.That(restored.OwnedTags.GetTagCount("State.Regen"), Is.EqualTo(1));
            Assert.That(restored.GetBaseValue("Power"), Is.EqualTo(gc.GetBaseValue("Power")).Within(1e-5));
            Assert.That(restored.GetCurrentValue("Power"), Is.EqualTo(gc.GetCurrentValue("Power")).Within(1e-5)); // 11 + 5, not + 10

            gc.Tick(1f);
            restored.Tick(1f); // one more regen tick on each, not two on the restored one
            Assert.That(restored.GetBaseValue("Power"), Is.EqualTo(gc.GetBaseValue("Power")).Within(1e-5));
            Assert.That(restored.GetBaseValue("Power"), Is.EqualTo(12f).Within(1e-5));
        }

        [Test]
        public void ControllersFromOneConfig_ShareOneGeneratedDefinition()
        {
            var config = Config(new List<string> { "Class.Warrior" }, null);
            var a = NewController();
            var b = NewController();
            a.Bootstrap(config);
            b.Bootstrap(config);
            Assert.That(a.Effects.ActiveEffects[0].Definition, Is.SameAs(b.Effects.ActiveEffects[0].Definition));
        }

        private GameplayEffectDefinition Cued(string name, string cue)
        {
            var e = New<GameplayEffectDefinition>();
            e.Populate(name, DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), new List<string> { "State." + name }, null, new List<string> { cue });
            return e;
        }

        [Test]
        public void Restore_SendsNoCue_AndListsTheLoopsUnderTheirSavedHandles()
        {
            var a = Cued("A", "GameplayCue.A");
            var gc = NewController();
            gc.Bootstrap(Config(null, null));
            int oldHandle = gc.ApplyEffect(a).Handle;
            var snapshot = gc.CaptureSnapshot();

            var events = new List<string>();
            gc.OnGameplayCue += e => events.Add(e.Type + ":" + e.EffectHandle);
            gc.RestoreSnapshot(snapshot);

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            int newHandle = gc.Effects.ActiveEffects[0].Handle;
            Assert.That(newHandle, Is.EqualTo(oldHandle), "a restore keeps the saved handle (§14.4 step 2)");
            Assert.That(events, Is.Empty, "a restore sends no cue notification (§14.4)");
            Assert.That(gc.Effects.GetActiveCues(), Is.EqualTo(new List<(string, int)> { ("GameplayCue.A", newHandle) }));
        }

        private GameplayEffectDefinition InstantAdd(float magnitude)
        {
            var e = New<GameplayEffectDefinition>();
            e.Populate("Startup.Plus", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Power", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(magnitude) } },
                null, null, null);
            return e;
        }

        [Test]
        public void BaseValueOverrides_ApplyBeforeStartupEffects()
        {
            // §18.2 rule 3: override 100, then the configuration's Instant +5 writes over it: 105.
            var gc = NewController();
            gc.Bootstrap(Config(null, new List<StartupEffectConfig> { new StartupEffectConfig { Effect = InstantAdd(5f), Level = 1 } }),
                null, new[] { new KeyValuePair<string, float>("Power", 100f) });
            Assert.That(gc.GetBaseValue("Power"), Is.EqualTo(105f).Within(1e-4f));
            Assert.That(gc.GetCurrentValue("Power"), Is.EqualTo(105f).Within(1e-4f));
        }

        [Test]
        public void BaseValueOverride_OnUnregisteredAttribute_Throws_AndCreatesNothing()
        {
            // §18.2 rule 4: an override cannot add an Attribute.
            var gc = NewController();
            Assert.Throws<UgasException>(() => gc.Bootstrap(Config(null, null), null,
                new[] { new KeyValuePair<string, float>("Mana", 50f) }));
            Assert.That(gc.FindAttribute("Mana"), Is.Null);
        }
    
        private GameplayAbilityDefinition Ability(string name)
        {
            var a = New<GameplayAbilityDefinition>();
            a.Populate(name, default, new List<AbilityTaskDefinition>(), null, null);
            return a;
        }

        [Test]
        public void ThrowingRefusalCallback_RunsAfterBootstrapCompletes()
        {
            var gc = NewController();
            var ward = New<GameplayEffectDefinition>();
            ward.Populate("Ward", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(5f), default,
                ExecutionPolicy.RunInParallel, 0, new List<ModifierDefinition>(), null, null, null);
            var broken = Ability("Broken");
            broken.BindEffects(ward, null); // a Cost that is not Instant (§8.3)
            var known = Ability("Known");
            var config = Config(new List<string> { "Class.Warrior" }, new List<StartupEffectConfig>
            {
                new StartupEffectConfig { Effect = Effect("GE_Add", ModifierOp.Add, 5f), Level = 1 },
            });
            config.SetGrantedAbilities(new List<GrantedAbilityConfig>
            {
                new GrantedAbilityConfig { Ability = broken, Level = 1 },
                new GrantedAbilityConfig { Ability = known, Level = 1 },
            });
            int powerSeen = -1;
            gc.OnGrantRefused += (ability, reason) =>
            {
                powerSeen = (int)gc.GetCurrentValue("Power");
                throw new System.InvalidOperationException("boom");
            };

            UnityEngine.TestTools.LogAssert.Expect(LogType.Warning, new System.Text.RegularExpressions.Regex("does not grant 'Broken'"));
            Assert.Throws<System.InvalidOperationException>(() => gc.Bootstrap(config));

            Assert.That(powerSeen, Is.EqualTo(15), "the report comes after initialisation completes");
            Assert.That(gc.GetGrantedAbilities().Count, Is.EqualTo(1));
            Assert.That(gc.GetGrantedAbilities()[0].Definition, Is.SameAs(known));
            Assert.That(gc.OwnedTags.GetTagCount("Class.Warrior"), Is.EqualTo(1));
            Assert.That(gc.GetCurrentValue("Power"), Is.EqualTo(15f).Within(1e-5));
        }
    }
}
