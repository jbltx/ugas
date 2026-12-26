using System;
using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Scene;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// The value check of a load (SPEC §14.4 step 6) over a whole world (§14.6) and over documents that list regions:
    /// a valid save always loads, a save whose values were changed is refused as <c>value-mismatch</c>, and the check
    /// raises nothing and leaves nothing behind.
    /// </summary>
    [TestFixture]
    public class WorldValueCheckTests
    {
        private static bool NoData(string name) => false;

        private readonly List<Object> _spawned = new List<Object>();
        private readonly List<LoadedScene> _scenes = new List<LoadedScene>();

        [TearDown]
        public void TearDown()
        {
            foreach (var s in _scenes)
            {
                var left = new List<UgasController>(s.Instances);
                s.Unload();
                foreach (var gc in left) if (gc != null) Object.DestroyImmediate(gc.gameObject);
            }
            _scenes.Clear();
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private T New<T>() where T : ScriptableObject
        {
            var so = ScriptableObject.CreateInstance<T>();
            _spawned.Add(so);
            return so;
        }

        private GameplayControllerConfig _config;
        private GameplayEffectDefinition _buff, _zoneArmor;
        private SceneDefinition _scene;
        private SimpleSpatialProvider _provider;
        private UgasSpatialWorld _world;
        private UgasWorld _clock;

        private void NewWorld()
        {
            _clock = new UgasWorld();
            _provider = new SimpleSpatialProvider();
            _world = new UgasSpatialWorld(_provider);
        }

        // The data: the Soldier configuration and a scene with two placements, a at (1, 0, 0) and b with no anchor.
        // With `zone`, a region Z around the origin grants Zone.Z and applies ZoneArmor (+3 Armor) to the anchors inside.
        private void Data(bool zone)
        {
            var set = New<AttributeSetDefinition>();
            SpecEntityMapper.PopulateAttributeSet(set,
                (Jbltx.Ugas.Editor.Yaml.YamlMapping)Jbltx.Ugas.Editor.Yaml.YamlParser.Parse(SpecData.Read("rpg_attribute_set.yaml.txt")));
            _config = New<GameplayControllerConfig>();
            _config.SetAttributeSets(new List<AttributeSetDefinition> { set });
            _config.Populate(new List<string> { "Unit" }, new List<GameplayControllerConfig.StartingAttribute>(), ControllerReplication.Mixed, "Soldier");
            _config.SetTeam("red");

            _buff = New<GameplayEffectDefinition>();
            _buff.Populate("Buff", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(10f), default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-20f) } },
                new List<string> { "State.Buffed" }, null, null);
            _zoneArmor = Reads("ZoneArmor", "Armor", MagnitudeDefinition.Scalable(3f));

            var regions = new List<SceneRegionPlacement>();
            if (zone)
            {
                var z = New<RegionDefinition>();
                z.Populate("Z", RegionShape.Sphere, 5f, new List<string> { "Zone.Z" });
                z.SetAppliedEffects(new List<GameplayEffectDefinition> { _zoneArmor });
                regions.Add(new SceneRegionPlacement { Region = z, Origin = Vector3.zero });
            }
            _scene = New<SceneDefinition>();
            _scene.Populate("Camp",
                new List<ScenePlacement>
                {
                    new ScenePlacement { Controller = _config, InstanceId = "a", Position = new Vector3(1, 0, 0), StartupTags = new List<string> { "Rank.Elite" } },
                    new ScenePlacement { Controller = _config, InstanceId = "b", HasPosition = false },
                },
                regions, new List<SceneSpawnPoint>());
        }

        private LoadedScene LoadScene()
        {
            var loaded = SceneLoader.Load(_scene, _world, null, (p, gc) => _clock.Add(gc));
            _scenes.Add(loaded);
            return loaded;
        }

        private LoadedScene Setup(bool zone = false)
        {
            NewWorld();
            Data(zone);
            return LoadScene();
        }

        private LoadedScene Load(WorldSave save, LoadedScene current, Action<string, UgasController> onCreated = null)
        {
            var next = SceneLoader.LoadWorld(save, current, _clock, n => n == "Soldier" ? _config : null, n => n == "Camp", onCreated);
            _scenes.Add(next);
            return next;
        }

        private SnapshotRefusedException Refused(WorldSave save, LoadedScene current, Action<string, UgasController> onCreated = null) =>
            Assert.Throws<SnapshotRefusedException>(() =>
                SceneLoader.LoadWorld(save, current, _clock, n => n == "Soldier" ? _config : null, n => n == "Camp", onCreated));

        private GameplayEffectDefinition Reads(string name, string attribute, MagnitudeDefinition magnitude)
        {
            var e = New<GameplayEffectDefinition>();
            e.Populate(name, DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = magnitude } },
                null, null, null);
            return e;
        }

        private static MagnitudeDefinition SourceRead(string attribute, bool snapshot = false) => new MagnitudeDefinition
            { Type = MagnitudeType.AttributeBased, BackingAttribute = attribute, Source = MagnitudeSource.Source, Coefficient = 1f, Snapshot = snapshot };

        // An attempt in progress on `gc` whose cleanup removes the effect it applied: +5 Strength, left out of a save.
        private void Channel(UgasController gc, float strength = 15f)
        {
            var focus = Reads("GE_Focus", "Strength", MagnitudeDefinition.Scalable(5f));
            gc.RegisterEffect(focus);
            var channel = New<GameplayAbilityDefinition>();
            channel.Populate("GA_Channel", default, new List<AbilityTaskDefinition>
            {
                new AbilityTaskDefinition { Type = "ApplyEffectToOwner", Params = new List<TaskParam> { new TaskParam { Key = "EffectClass", Value = "GE_Focus" } } },
                new AbilityTaskDefinition { Type = "WaitDelay", Params = new List<TaskParam> { new TaskParam { Key = "Duration", Value = "10" } } },
                new AbilityTaskDefinition { Type = "RemoveEffectFromOwner", Params = new List<TaskParam> { new TaskParam { Key = "EffectClass", Value = "GE_Focus" } } },
            }, null, null);
            gc.GrantAbility(channel);
            Assert.That(gc.TryActivateAbilityByName("GA_Channel"), Is.True);
            _clock.Tick(0.016f);
            Assert.That(gc.GetCurrentValue("Strength"), Is.EqualTo(strength).Within(1e-4f));
        }

        private static GCSnapshot SnapshotOf(WorldSave save, string id) => save.Instances.Find(i => i.InstanceId == id).Snapshot;

        private static float Copy(GCSnapshot snapshot, string attribute) =>
            snapshot.Attributes.Find(a => a.Name == attribute).CurrentValue.Value;

        private static void SetCopy(GCSnapshot snapshot, string attribute, float value)
        {
            int i = snapshot.Attributes.FindIndex(a => a.Name == attribute);
            var a = snapshot.Attributes[i];
            a.CurrentValue = value;
            snapshot.Attributes[i] = a;
        }

        private static void SetBase(GCSnapshot snapshot, string attribute, float value)
        {
            int i = snapshot.Attributes.FindIndex(a => a.Name == attribute);
            var a = snapshot.Attributes[i];
            a.BaseValue = value;
            snapshot.Attributes[i] = a;
        }

        // Every controller there is, a hidden or inactive one (a value probe) included.
        private static int Controllers() => Resources.FindObjectsOfTypeAll<UgasController>().Length;

        // Every Current Value of every instance of `scene`, by "instance.Attribute".
        private static Dictionary<string, float> Values(LoadedScene scene)
        {
            var values = new Dictionary<string, float>();
            foreach (var gc in scene.Instances)
                foreach (var set in gc.AttributeSets.Values)
                    foreach (var attr in set.Attributes) values[scene.InstanceIdOf(gc) + "." + attr.Name] = attr.CurrentValue;
            return values;
        }

        private static void AssertSame(Dictionary<string, float> expected, Dictionary<string, float> actual)
        {
            Assert.That(actual.Count, Is.EqualTo(expected.Count));
            foreach (var kv in expected) Assert.That(actual[kv.Key], Is.EqualTo(kv.Value).Within(1e-4f), kv.Key);
        }

        // A world where a and b are both inside the region, each reading the other.
        private LoadedScene RegionWorldWithCrossReads()
        {
            var scene = Setup(zone: true);
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            scene.SetAnchor(b, new Vector3(0, 0, 2));
            _world.Tick();
            Assert.That(a.OwnedTags.HasTag("Zone.Z"), Is.True);
            Assert.That(b.OwnedTags.HasTag("Zone.Z"), Is.True);
            Assert.That(a.GetCurrentValue("Armor"), Is.EqualTo(3f).Within(1e-4f), "the region applied ZoneArmor");
            b.ApplyEffect(Reads("DexFromStr", "Dexterity", SourceRead("Strength")), 1, a);
            a.ApplyEffect(Reads("IntFromDex", "Intelligence", SourceRead("Dexterity")), 1, b);
            b.ApplyEffect(Reads("VitFromInt", "Vitality", SourceRead("Intelligence")), 1, a);
            a.ApplyEffect(Reads("ArmorFromArmor", "WeaponDamage", SourceRead("Armor")), 1, b);
            a.ApplyEffect(_buff);
            return scene;
        }

        // ---- A valid world save always loads ----

        [Test]
        public void ACaptureOfAWorldWithRegionsAndCrossReads_LoadsAtOnce()
        {
            var scene = RegionWorldWithCrossReads();
            var before = Values(scene);
            var save = scene.CaptureWorld();
            Assert.That(SnapshotOf(save, "a").Regions.Count, Is.EqualTo(1));
            Assert.That(SnapshotOf(save, "a").Regions[0].AppliedEffects.Count, Is.EqualTo(1));
            Assert.That(SnapshotOf(save, "b").Regions.Count, Is.EqualTo(1));

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene));

            AssertSame(before, Values(next));
            var a = next.Instance("a");
            Assert.That(a.GetCurrentValue("Armor"), Is.EqualTo(3f).Within(1e-4f));
            Assert.That(a.GetCurrentValue("WeaponDamage"), Is.EqualTo(13f).Within(1e-4f), "10 + b's Armor 3");
            Assert.That(next.Instance("b").GetCurrentValue("Vitality"), Is.EqualTo(40f).Within(1e-4f));
            Assert.That(a.OwnedTags.GetTagCount("Zone.Z"), Is.EqualTo(1));
            // The restored members are still inside: the next evaluation applies nothing again.
            _world.Tick();
            Assert.That(a.GetCurrentValue("Armor"), Is.EqualTo(3f).Within(1e-4f));
        }

        [Test]
        public void ALoadedWorld_IsCapturedAndLoadedAgain()
        {
            var scene = RegionWorldWithCrossReads();
            var before = Values(scene);
            var first = scene.CaptureWorld();

            var next = Load(first, scene);
            var second = next.CaptureWorld();
            LoadedScene last = null;
            Assert.DoesNotThrow(() => last = Load(second, next));
            AssertSame(before, Values(last));
            // The first save still loads over the world it was loaded into before.
            Assert.DoesNotThrow(() => last = Load(first, last));
            AssertSame(before, Values(last));
        }

        [Test]
        public void ASaveLoadedOverAWorldThatWasPlayedOn_Loads()
        {
            var scene = RegionWorldWithCrossReads();
            var before = Values(scene);
            var save = scene.CaptureWorld();
            var a = scene.Instance("a");
            a.ApplyEffect(Reads("Later", "Strength", MagnitudeDefinition.Scalable(7f)));
            a.transform.position = new Vector3(100, 0, 0);
            _world.Tick();
            _clock.Tick(3f);
            Assert.That(a.OwnedTags.HasTag("Zone.Z"), Is.False, "a left the region");
            Assert.That(scene.Instance("b").GetCurrentValue("Dexterity"), Is.EqualTo(27f).Within(1e-4f));

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene));
            AssertSame(before, Values(next));
        }

        [Test]
        public void ASaveListedInAnotherOrder_Loads()
        {
            // Each copy is compared with the whole restored world, wherever its sources stand in Instances (§14.6).
            var scene = RegionWorldWithCrossReads();
            var before = Values(scene);
            var save = scene.CaptureWorld();
            save.Instances.Reverse();

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene));
            AssertSame(before, Values(next));
        }

        [Test]
        public void AnAsIfCancelledCaptureOfRegionMembers_WritesTheirValuesAsIfCancelled_AndLoads()
        {
            // #358: a controller in a region no longer keeps its live values when cleanup effects are left out.
            var scene = RegionWorldWithCrossReads();
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            Channel(a);
            Assert.That(b.GetCurrentValue("Vitality"), Is.EqualTo(45f).Within(1e-4f));

            var save = scene.CaptureWorld();

            Assert.That(SnapshotOf(save, "a").Regions.Count, Is.EqualTo(1));
            Assert.That(Copy(SnapshotOf(save, "a"), "Strength"), Is.EqualTo(10f).Within(1e-4f), "Focus is left out of the save");
            Assert.That(Copy(SnapshotOf(save, "b"), "Dexterity"), Is.EqualTo(20f).Within(1e-4f));
            Assert.That(Copy(SnapshotOf(save, "a"), "Intelligence"), Is.EqualTo(30f).Within(1e-4f));
            Assert.That(Copy(SnapshotOf(save, "b"), "Vitality"), Is.EqualTo(40f).Within(1e-4f));
            Assert.That(Copy(SnapshotOf(save, "a"), "Armor"), Is.EqualTo(3f).Within(1e-4f));
            Assert.That(a.GetCurrentValue("Strength"), Is.EqualTo(15f).Within(1e-4f), "nothing is cancelled");

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene));
            Assert.That(next.Instance("a").GetCurrentValue("Strength"), Is.EqualTo(10f).Within(1e-4f));
            Assert.That(next.Instance("b").GetCurrentValue("Vitality"), Is.EqualTo(40f).Within(1e-4f));
        }

        private sealed class SourceStrengthMMC : IMagnitudeCalculation
        {
            public float Calculate(MagnitudeCalculationContext c) => c.SourceAttribute("Strength") * 2f;
        }

        [Test]
        public void CustomCalculationsSnapshotsAndPeriodicReadsOfAnotherInstance_Load()
        {
            var scene = Setup();
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            a.ApplyEffect(Reads("Mighty", "Strength", MagnitudeDefinition.Scalable(4f)));
            b.RegisterMagnitudeCalculation("MMC_Strength", new SourceStrengthMMC());
            b.ApplyEffect(Reads("Warded", "Armor", new MagnitudeDefinition { Type = MagnitudeType.CustomCalculation, CalculatorClass = "MMC_Strength" }), 1, a);
            b.ApplyEffect(Reads("Mirrored", "Dexterity", SourceRead("Strength", snapshot: true)), 1, a);
            var drain = New<GameplayEffectDefinition>();
            drain.Populate("Drain", DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1f }, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Mana", Operation = ModifierOp.Add, Magnitude = new MagnitudeDefinition
                        { Type = MagnitudeType.AttributeBased, BackingAttribute = "Strength", Source = MagnitudeSource.Source, Coefficient = -1f } },
                    new ModifierDefinition { Attribute = "Vitality", Operation = ModifierOp.Multiply, Magnitude = MagnitudeDefinition.Scalable(1.5f) },
                }, null, null, null);
            b.ApplyEffect(drain, 1, a);
            // The captured and kept magnitudes are those of the application; a changes afterwards.
            a.ApplyEffect(Reads("Mightier", "Strength", MagnitudeDefinition.Scalable(6f)));
            _clock.Tick(1.5f);
            Assert.That(b.GetCurrentValue("Armor"), Is.EqualTo(28f).Within(1e-4f), "2 × Strength 14, kept");
            Assert.That(b.GetCurrentValue("Dexterity"), Is.EqualTo(24f).Within(1e-4f), "10 + Strength 14, captured");
            Assert.That(b.GetBaseValue("Mana"), Is.EqualTo(30f).Within(1e-4f), "one execution at Strength 20");
            Assert.That(b.GetCurrentValue("Vitality"), Is.EqualTo(15f).Within(1e-4f));
            var before = Values(scene);
            var save = scene.CaptureWorld();

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene, (id, gc) => gc.RegisterMagnitudeCalculation("MMC_Strength", new SourceStrengthMMC())));
            AssertSame(before, Values(next));
            _clock.Tick(1f);
            Assert.That(next.Instance("b").GetBaseValue("Mana"), Is.EqualTo(10f).Within(1e-4f), "the restored Drain reads the restored a");
        }

        [Test]
        public void AWorldWithAKeptSurvivor_Loads()
        {
            // An instance a scene unload kept (§18.3) is written with its Controller and created again from it.
            NewWorld();
            Data(zone: true);
            var annexDef = New<SceneDefinition>();
            annexDef.Populate("Annex", new List<ScenePlacement>(), new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());
            var annex = SceneLoader.Load(annexDef, _world);
            _scenes.Add(annex);
            var go = new GameObject("summon");
            _spawned.Add(go);
            var summon = go.AddComponent<UgasController>();
            _clock.Add(summon);
            summon.Bootstrap(_config);
            annex.AddSpawned("summon", summon, "Soldier", anchored: true);
            annex.Unload();

            var scene = LoadScene();
            Assert.That(scene.InstanceIdOf(summon), Is.EqualTo("summon"), "the world still holds the kept instance");
            var a = scene.Instance("a");
            scene.SetAnchor(summon, new Vector3(0, 0, 1));
            _world.Tick();
            Assert.That(summon.OwnedTags.HasTag("Zone.Z"), Is.True);
            summon.ApplyEffect(Reads("Mighty", "Strength", MagnitudeDefinition.Scalable(4f)));
            a.ApplyEffect(Reads("DexFromStr", "Dexterity", SourceRead("Strength")), 1, summon);
            summon.ApplyEffect(Reads("IntFromDex", "Intelligence", SourceRead("Dexterity")), 1, a);
            Channel(summon, 19f);
            Assert.That(a.GetCurrentValue("Dexterity"), Is.EqualTo(29f).Within(1e-4f));

            var save = scene.CaptureWorld();
            Assert.That(save.Instances.ConvertAll(i => i.InstanceId), Is.EqualTo(new[] { "summon", "a", "b" }));
            Assert.That(save.Instances[0].Controller, Is.EqualTo("Soldier"));
            Assert.That(save.Instances[0].Snapshot.Regions.Count, Is.EqualTo(1));

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene));
            Assert.That(summon.IsDestroyed, Is.True, "the kept instance ended at the load");
            Assert.That(next.Instance("summon").GetCurrentValue("Strength"), Is.EqualTo(14f).Within(1e-4f), "as if cancelled");
            Assert.That(next.Instance("a").GetCurrentValue("Dexterity"), Is.EqualTo(24f).Within(1e-4f));
            Assert.That(next.Instance("summon").GetCurrentValue("Intelligence"), Is.EqualTo(34f).Within(1e-4f));
            Assert.That(next.Instance("summon").GetCurrentValue("Armor"), Is.EqualTo(3f).Within(1e-4f));
        }

        [Test]
        public void AnInstigatorDestroyedBeforeTheCapture_LeavesKeptValues_AndTheSaveLoads()
        {
            var scene = Setup();
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            b.ApplyEffect(Reads("Mighty", "Strength", MagnitudeDefinition.Scalable(4f)));
            a.ApplyEffect(Reads("DexFromStr", "Dexterity", SourceRead("Strength")), 1, b);
            b.RequestDestroy();
            Assert.That(a.GetCurrentValue("Dexterity"), Is.EqualTo(24f).Within(1e-4f), "the last value is kept");

            var save = scene.CaptureWorld();
            Assert.That(save.Instances.ConvertAll(i => i.InstanceId), Is.EqualTo(new[] { "a" }));

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene));
            Assert.That(next.Instance("a").GetCurrentValue("Dexterity"), Is.EqualTo(24f).Within(1e-4f));
        }

        [Test]
        public void AnAdvancedSave_Loads_WithItsCopiesKeptOrRemoved()
        {
            var scene = RegionWorldWithCrossReads();
            var save = scene.CaptureWorld();

            // Nothing ends or starts in 0.5: the copies are kept, and still those of the advanced state.
            var soon = OfflineAdvance.Advance(save, 0.5, null, _scene, n => n == "Soldier" ? _config : null, out _, NoData);
            Assert.That(SnapshotOf(soon, "a").Attributes.Exists(x => x.CurrentValue.HasValue), Is.True);
            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(soon, scene));
            Assert.That(next.Instance("a").GetCurrentValue("Health"), Is.EqualTo(80f).Within(1e-4f));

            // Buff ends in the gap: the advance removes every copy, and the load compares none.
            var late = OfflineAdvance.Advance(save, 20, null, _scene, n => n == "Soldier" ? _config : null, out _, NoData);
            Assert.That(SnapshotOf(late, "b").Attributes.Exists(x => x.CurrentValue.HasValue), Is.False);
            Assert.DoesNotThrow(() => next = Load(late, next));
            Assert.That(next.Instance("a").GetCurrentValue("Health"), Is.EqualTo(100f).Within(1e-4f));
        }

        [Test]
        public void ALateReadOfAGCOutsideTheWorld_ComparesNoCopyOfTheSave()
        {
            // §14.4 step 6, §14.6 rule 8: the instigator exists and the save does not restore it, so its values at the
            // load are not those of the capture: no copy of the save is compared, not even one that reads nothing of it.
            var scene = Setup();
            var a = scene.Instance("a");
            var go = new GameObject("outside");
            _spawned.Add(go);
            var outside = go.AddComponent<UgasController>();
            outside.Bootstrap(_config);
            a.ApplyEffect(Reads("DexFromStr", "Dexterity", SourceRead("Strength")), 1, outside);
            var save = scene.CaptureWorld();
            Assert.That(Copy(SnapshotOf(save, "a"), "Dexterity"), Is.EqualTo(20f).Within(1e-4f));
            outside.ApplyEffect(Reads("Mighty", "Strength", MagnitudeDefinition.Scalable(4f)));
            SetCopy(SnapshotOf(save, "b"), "Health", 1f);

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene));
            Assert.That(next.Instance("a").GetCurrentValue("Dexterity"), Is.EqualTo(24f).Within(1e-4f), "it reads the GC as it is now");
        }

        // ---- A save whose values were changed is refused ----

        [Test]
        public void ACopyTheRestoredWorldDoesNotGive_IsValueMismatch_AndTheWorldIsLeftAsItWas()
        {
            var scene = RegionWorldWithCrossReads();
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            var zone = scene.Regions[0];
            var save = scene.CaptureWorld();
            a.ApplyEffect(Reads("Later", "Strength", MagnitudeDefinition.Scalable(7f)));
            _clock.Tick(2f);
            var before = Values(scene);
            SetCopy(SnapshotOf(save, "b"), "Health", 99f);
            int controllers = Controllers(), effectEvents = 0, cues = 0, tagEvents = 0, loaded = 0, created = 0, createdEvents = 0;
            int anchors = _provider.Anchors.Count;
            foreach (var gc in scene.Instances)
            {
                gc.Effects.OnEffectEvent += _ => effectEvents++;
                gc.OnGameplayCue += _ => cues++;
                gc.OwnedTags.OnTagChanged += (_, __) => tagEvents++;
            }
            _clock.WorldLoaded += _ => loaded++;

            var e = Refused(save, scene, (id, gc) =>
            {
                created++;
                gc.Effects.OnEffectEvent += _ => createdEvents++;
                gc.OnGameplayCue += _ => createdEvents++;
            });

            Assert.That(e.Reason, Is.EqualTo("value-mismatch"));
            Assert.That(created, Is.EqualTo(2), "the copies are compared once the whole save is restored");
            Assert.That(createdEvents, Is.Zero, "the staged instances raised no effect event and no cue");
            Assert.That(effectEvents, Is.Zero);
            Assert.That(cues, Is.Zero);
            Assert.That(tagEvents, Is.Zero);
            Assert.That(loaded, Is.Zero, "a refused load tells nothing");
            Assert.That(Controllers(), Is.EqualTo(controllers), "no instance the load created remains");
            Assert.That(_clock.Members.Count, Is.EqualTo(2));
            Assert.That(_clock.Now, Is.EqualTo(2.0).Within(1e-9));
            Assert.That(scene.Instance("a"), Is.SameAs(a));
            Assert.That(scene.Instance("b"), Is.SameAs(b));
            Assert.That(a.IsDestroyed, Is.False);
            AssertSame(before, Values(scene));
            Assert.That(zone.Occupants, Is.EquivalentTo(new[] { a, b }), "the region holds the same members");
            Assert.That(_provider.Anchors.Count, Is.EqualTo(anchors));
            Assert.That(a.CaptureSnapshot().Regions[0].AppliedEffects.Count, Is.EqualTo(1));

            // The same save with the copy put back loads.
            SetCopy(SnapshotOf(save, "b"), "Health", 100f);
            Assert.DoesNotThrow(() => Load(save, scene));
        }

        [Test]
        public void ACopyOfAnInstanceInARegion_IsCompared()
        {
            // #358: a document that lists regions is checked like any other.
            var scene = RegionWorldWithCrossReads();
            var save = scene.CaptureWorld();
            Assert.That(SnapshotOf(save, "a").Regions.Count, Is.EqualTo(1));
            SetCopy(SnapshotOf(save, "a"), "Armor", 0f);

            Assert.That(Refused(save, scene).Reason, Is.EqualTo("value-mismatch"));
        }

        [Test]
        public void ABaseValueChangedInTheSave_IsValueMismatch()
        {
            var scene = RegionWorldWithCrossReads();
            var save = scene.CaptureWorld();
            SetBase(SnapshotOf(save, "a"), "Strength", 12f);

            Assert.That(Refused(save, scene).Reason, Is.EqualTo("value-mismatch"));
        }

        [Test]
        public void ACopyThatReadsAnInstanceListedLater_IsComparedWithThatInstanceRestored()
        {
            // As conformance scenario E98: a's Dexterity is right only once b, listed after it, is restored.
            var scene = Setup();
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            b.ApplyEffect(Reads("Mighty", "Strength", MagnitudeDefinition.Scalable(4f)));
            a.ApplyEffect(Reads("DexFromStr", "Dexterity", SourceRead("Strength")), 1, b);
            var save = scene.CaptureWorld();
            Assert.That(save.Instances[0].InstanceId, Is.EqualTo("a"));
            Assert.That(Copy(SnapshotOf(save, "a"), "Dexterity"), Is.EqualTo(24f).Within(1e-4f));

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene));

            // A copy written for b's configuration values, not its saved state, is refused.
            SetCopy(SnapshotOf(save, "a"), "Dexterity", 20f);
            Assert.That(Refused(save, next).Reason, Is.EqualTo("value-mismatch"));
        }

        [Test]
        public void ARemovedRecord_IsValueMismatch()
        {
            var scene = RegionWorldWithCrossReads();
            var save = scene.CaptureWorld();
            var records = SnapshotOf(save, "a").ActiveEffects;
            int buff = records.FindIndex(r => r.Effect == _buff);
            records.RemoveAt(buff);

            Assert.That(Refused(save, scene).Reason, Is.EqualTo("value-mismatch"));
        }

        [Test]
        public void ASaveWithoutCopies_IsNotCompared()
        {
            // §14.2: the copies are optional. A title that patches its data removes them before the load (§14.4.1).
            var scene = RegionWorldWithCrossReads();
            var save = scene.CaptureWorld();
            SetBase(SnapshotOf(save, "a"), "Strength", 12f);
            foreach (var entry in save.Instances)
                for (int i = 0; i < entry.Snapshot.Attributes.Count; i++)
                {
                    var x = entry.Snapshot.Attributes[i];
                    x.CurrentValue = null;
                    entry.Snapshot.Attributes[i] = x;
                }

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene));
            Assert.That(next.Instance("b").GetCurrentValue("Dexterity"), Is.EqualTo(22f).Within(1e-4f));
        }

        // ---- The check leaves nothing behind, also when something throws ----

        [Test]
        public void AnAsIfCancelledCapture_LeavesNoProbeBehind_AndRaisesNothing()
        {
            var scene = RegionWorldWithCrossReads();
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            var zone = scene.Regions[0];
            Channel(a);
            int controllers = Controllers(), anchors = _provider.Anchors.Count, effectEvents = 0, cues = 0, tagEvents = 0;
            foreach (var gc in scene.Instances)
            {
                gc.Effects.OnEffectEvent += _ => effectEvents++;
                gc.OnGameplayCue += _ => cues++;
                gc.OwnedTags.OnTagChanged += (_, __) => tagEvents++;
            }
            var before = Values(scene);

            scene.CaptureWorld();
            a.CaptureSnapshot();

            Assert.That(Controllers(), Is.EqualTo(controllers), "every probe is destroyed");
            Assert.That(_provider.Anchors.Count, Is.EqualTo(anchors));
            Assert.That(zone.Occupants, Is.EquivalentTo(new[] { a, b }));
            Assert.That(_clock.Members.Count, Is.EqualTo(2));
            Assert.That(effectEvents, Is.Zero);
            Assert.That(cues, Is.Zero);
            Assert.That(tagEvents, Is.Zero);
            AssertSame(before, Values(scene));
            Assert.That(a.OwnedTags.GetTagCount("Zone.Z"), Is.EqualTo(1));
        }

        [Test]
        public void ACallbackThatThrowsOnTheProbe_LeavesNoProbeBehind()
        {
            var scene = Setup(zone: true);
            var a = scene.Instance("a");
            var zone = scene.Regions[0];
            _world.Tick();
            bool armed = false;
            a.RegisterCurve("Fragile", x => armed ? throw new InvalidOperationException("boom") : 2f);
            a.ApplyEffect(Reads("Curved", "MaxMana", MagnitudeDefinition.ScalableCurved(1f, "Fragile", null)));
            var lone = a.CaptureSnapshot();
            Assert.That(lone.Regions.Count, Is.EqualTo(1));
            Channel(a);
            int controllers = Controllers(), anchors = _provider.Anchors.Count;
            var before = Values(scene);

            armed = true;
            // The probe of a restore, of a lone capture and of a world capture each run the curve and fail.
            Assert.Throws<InvalidOperationException>(() => a.RestoreSnapshot(lone));
            Assert.Throws<InvalidOperationException>(() => a.CaptureSnapshot());
            Assert.Throws<InvalidOperationException>(() => scene.CaptureWorld());
            armed = false;

            Assert.That(Controllers(), Is.EqualTo(controllers), "every probe is destroyed");
            Assert.That(_provider.Anchors.Count, Is.EqualTo(anchors));
            Assert.That(zone.Occupants, Is.EquivalentTo(new[] { a }));
            AssertSame(before, Values(scene));
            Assert.That(a.GetCurrentValue("Strength"), Is.EqualTo(15f).Within(1e-4f), "the attempt is still in progress");
            Assert.That(a.OwnedTags.GetTagCount("Zone.Z"), Is.EqualTo(1));
            Assert.DoesNotThrow(() => scene.CaptureWorld());
        }

        [Test]
        public void ACallbackThatThrowsWhileAWorldLoadIsStaged_LeavesNoInstanceBehind()
        {
            var scene = RegionWorldWithCrossReads();
            var a = scene.Instance("a");
            a.RegisterCurve("Fragile", x => 2f);
            a.ApplyEffect(Reads("Curved", "MaxMana", MagnitudeDefinition.ScalableCurved(1f, "Fragile", null)));
            var save = scene.CaptureWorld();
            var zone = scene.Regions[0];
            int controllers = Controllers(), anchors = _provider.Anchors.Count;
            var before = Values(scene);

            Assert.Throws<InvalidOperationException>(() => SceneLoader.LoadWorld(save, scene, _clock, n => n == "Soldier" ? _config : null, n => n == "Camp",
                (id, gc) => gc.RegisterCurve("Fragile", x => throw new InvalidOperationException("boom"))));

            Assert.That(Controllers(), Is.EqualTo(controllers));
            Assert.That(_provider.Anchors.Count, Is.EqualTo(anchors));
            Assert.That(_clock.Members.Count, Is.EqualTo(2));
            Assert.That(zone.Occupants, Is.EquivalentTo(new[] { a, scene.Instance("b") }));
            AssertSame(before, Values(scene));
            Assert.DoesNotThrow(() => Load(save, scene, (id, gc) => gc.RegisterCurve("Fragile", x => 2f)));
        }

        // ---- One snapshot that lists regions ----

        [Test]
        public void ASnapshotOfARegionMemberThatReadsAnotherGC_IsRestoredAtOnce()
        {
            // Each reads the other, which a restore of one snapshot does not restore: its copies are not compared.
            var scene = RegionWorldWithCrossReads();
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            var before = Values(scene);
            var ofA = a.CaptureSnapshot();
            var ofB = b.CaptureSnapshot();
            Assert.That(ofA.Regions.Count, Is.EqualTo(1));

            Assert.DoesNotThrow(() => a.RestoreSnapshot(ofA));
            Assert.DoesNotThrow(() => b.RestoreSnapshot(ofB));
            AssertSame(before, Values(scene));
            Assert.That(a.OwnedTags.GetTagCount("Zone.Z"), Is.EqualTo(1));
        }

        [Test]
        public void ACopyOfASnapshotThatListsRegions_IsCompared_AndTheProbeLeavesTheRegionAsItWas()
        {
            // #358: a document that lists regions is checked; before, its copies were never compared.
            var scene = Setup(zone: true);
            var a = scene.Instance("a");
            var zone = scene.Regions[0];
            _world.Tick();
            a.ApplyEffect(_buff);
            var snapshot = a.CaptureSnapshot();
            Assert.That(snapshot.Regions.Count, Is.EqualTo(1));
            Assert.DoesNotThrow(() => a.RestoreSnapshot(snapshot), "a capture is restored at once");

            SetCopy(snapshot, "Armor", 30f);
            int controllers = Controllers(), anchors = _provider.Anchors.Count, effectEvents = 0, cues = 0, tagEvents = 0;
            a.Effects.OnEffectEvent += _ => effectEvents++;
            a.OnGameplayCue += _ => cues++;
            a.OwnedTags.OnTagChanged += (_, __) => tagEvents++;
            a.ApplyEffect(Reads("Later", "Strength", MagnitudeDefinition.Scalable(7f)));
            effectEvents = 0;

            var e = Assert.Throws<SnapshotRefusedException>(() => a.RestoreSnapshot(snapshot));

            Assert.That(e.Reason, Is.EqualTo("value-mismatch"));
            Assert.That(a.GetCurrentValue("Strength"), Is.EqualTo(17f).Within(1e-4f), "a refused load changes nothing");
            Assert.That(a.GetCurrentValue("Armor"), Is.EqualTo(3f).Within(1e-4f));
            Assert.That(effectEvents, Is.Zero);
            Assert.That(cues, Is.Zero);
            Assert.That(tagEvents, Is.Zero);
            Assert.That(Controllers(), Is.EqualTo(controllers), "the probe is destroyed");
            Assert.That(_provider.Anchors.Count, Is.EqualTo(anchors));
            Assert.That(zone.Occupants, Is.EquivalentTo(new[] { a }), "the probe was never an occupant");
            Assert.That(a.OwnedTags.GetTagCount("Zone.Z"), Is.EqualTo(1));
            Assert.That(a.CaptureSnapshot().Regions[0].AppliedEffects.Count, Is.EqualTo(1));
            // The region still removes exactly what it applied when a leaves.
            a.transform.position = new Vector3(100, 0, 0);
            _world.Tick();
            Assert.That(a.GetCurrentValue("Armor"), Is.EqualTo(0f).Within(1e-4f));
            Assert.That(a.OwnedTags.HasTag("Zone.Z"), Is.False);
        }

        [Test]
        public void AnAsIfCancelledSnapshotOfARegionMember_HoldsItsValuesAsIfCancelled_AndIsRestored()
        {
            var scene = Setup(zone: true);
            var a = scene.Instance("a");
            _world.Tick();
            Channel(a);

            var snapshot = a.CaptureSnapshot();

            Assert.That(snapshot.Regions.Count, Is.EqualTo(1));
            Assert.That(Copy(snapshot, "Strength"), Is.EqualTo(10f).Within(1e-4f), "Focus is left out of the snapshot");
            Assert.That(Copy(snapshot, "Armor"), Is.EqualTo(3f).Within(1e-4f));
            Assert.DoesNotThrow(() => a.RestoreSnapshot(snapshot));
            Assert.That(a.GetCurrentValue("Strength"), Is.EqualTo(10f).Within(1e-4f));
            Assert.That(a.OwnedTags.GetTagCount("Zone.Z"), Is.EqualTo(1));
        }
    }
}
