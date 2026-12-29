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
    /// <summary>World saves (SPEC §14.6): <see cref="LoadedScene.CaptureWorld"/> and <see cref="SceneLoader.LoadWorld"/>.</summary>
    [TestFixture]
    public class WorldSaveTests
    {
        // The game data's effect lookup for an advance (§14.5): these documents list no ExpirationEffects.
        private static bool NoData(string name) => false;

        private readonly List<Object> _spawned = new List<Object>();
        private readonly List<LoadedScene> _scenes = new List<LoadedScene>();

        [TearDown]
        public void TearDown()
        {
            foreach (var s in _scenes)
            {
                // An unload keeps the instances of no placement (§18.3): the test owns them.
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
        private GameplayEffectDefinition _buff, _hit;
        private SceneDefinition _scene;

        private LoadedScene Setup(UgasWorld clock, UgasSpatialWorld world, List<SceneRegionPlacement> regions = null, Jbltx.Ugas.Input.UgasLocalPlayers players = null)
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
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(5f) } },
                new List<string> { "State.Buffed" }, null, null);
            _hit = New<GameplayEffectDefinition>();
            _hit.Populate("Hit", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-10f) } },
                null, null, null);

            _scene = New<SceneDefinition>();
            _scene.Populate("Camp",
                new List<ScenePlacement>
                {
                    new ScenePlacement { Controller = _config, InstanceId = "a", Position = new Vector3(1, 0, 0), StartupTags = new List<string> { "Rank.Elite" } },
                    new ScenePlacement { Controller = _config, InstanceId = "b", HasPosition = false },
                },
                regions ?? new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());
            var loaded = SceneLoader.Load(_scene, world, players, (p, gc) => clock.Add(gc));
            _scenes.Add(loaded);
            return loaded;
        }

        private LoadedScene Load(WorldSave save, LoadedScene current, UgasWorld clock)
        {
            var next = SceneLoader.LoadWorld(save, current, clock, n => n == "Soldier" ? _config : null, n => n == "Camp");
            _scenes.Add(next);
            return next;
        }

        [Test]
        public void ACaptureLeavesOutAControllerADestructionRequestEnded()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            scene.Instance("b").RequestDestroy();

            var save = scene.CaptureWorld();

            Assert.That(save.Instances.ConvertAll(i => i.InstanceId), Is.EqualTo(new[] { "a" }));
        }

        [Test]
        public void ALoadEndsTheOldControllersSilently_AndTheirTeardownDoesNothing()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var a = scene.Instance("a");
            var save = scene.CaptureWorld();
            var ability = New<GameplayAbilityDefinition>();
            ability.Populate("GA_Wait", default, new List<AbilityTaskDefinition>
            {
                new AbilityTaskDefinition { Type = "WaitDelay", Params = new List<TaskParam> { new TaskParam { Key = "Duration", Value = "10" } } },
            }, null, null);
            var handle = a.GrantAbility(ability);
            a.BeginActivation("pending", handle);
            a.ApplyEffect(_buff);
            int attemptEvents = 0, effectEvents = 0;
            a.OnActivationAttempt += (_, __) => attemptEvents++;
            a.Effects.OnEffectEvent += _ => effectEvents++;

            Load(save, scene, clock);
            // EditMode does not call OnDestroy; invoke it as the engine would, after the load.
            typeof(UgasController).GetMethod("OnDestroy", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
                .Invoke(a, null);

            Assert.That(attemptEvents, Is.Zero, "a pending attempt is dropped with no outcome");
            Assert.That(effectEvents, Is.Zero, "an ended GC emits nothing");
        }

        [Test]
        public void ALoadPutsAPlayedWorldBackAtItsSave()
        {
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world);
            var a = scene.Instance("a");
            a.ApplyEffect(_buff);
            a.ApplyEffect(_hit);
            clock.Tick(2f);
            var save = scene.CaptureWorld();

            Assert.That(save.Scene, Is.EqualTo("Camp"));
            Assert.That(save.Time, Is.EqualTo(2.0).Within(1e-9));
            Assert.That(save.Instances.ConvertAll(i => i.InstanceId), Is.EqualTo(new[] { "a", "b" }));
            Assert.That(save.Instances[0].Position, Is.EqualTo(new Vector3(1, 0, 0)));
            Assert.That(save.Instances[1].Position, Is.Null, "a placement without Position has no anchor");
            Assert.That(save.Instances[0].Controller, Is.Null, "a placement is written without Controller");
            Assert.That(save.Instances[0].Snapshot.ActiveEffects[0].ActivationOrder, Is.Not.Null);
            float health = a.GetBaseValue("Health");

            // The world goes on, then the save is loaded over it.
            a.ApplyEffect(_hit);
            clock.Tick(3f);
            var oldEvents = 0;
            a.Effects.OnEffectEvent += _ => oldEvents++;
            int loadedCount = 0;
            LoadedScene notified = null;
            clock.WorldLoaded += s => { loadedCount++; notified = s; };

            var next = Load(save, scene, clock);

            Assert.That(loadedCount, Is.EqualTo(1), "the host is told once that the load completed");
            Assert.That(notified, Is.SameAs(next));
            Assert.That(oldEvents, Is.Zero, "an ended GC emits nothing");
            Assert.That(a == null, Is.True, "every GC the world held ended");
            Assert.That(clock.Now, Is.EqualTo(2.0).Within(1e-9), "the clock is set to Time");
            var a2 = next.Instance("a");
            Assert.That(a2, Is.Not.Null.And.Not.SameAs(a));
            Assert.That(a2.GetBaseValue("Health"), Is.EqualTo(health).Within(1e-4f));
            Assert.That(a2.GetCurrentValue("Health"), Is.EqualTo(health + 5f).Within(1e-4f));
            Assert.That(a2.OwnedTags.GetTagCount("Rank.Elite"), Is.EqualTo(1), "startup tags are generated once");
            Assert.That(a2.OwnedTags.GetTagCount("Unit"), Is.EqualTo(1));
            Assert.That(a2.OwnedTags.GetTagCount("State.Buffed"), Is.EqualTo(1));
            Assert.That(a2.transform.position, Is.EqualTo(new Vector3(1, 0, 0)));

            // The restored Buff expires 8 after the load, on the world's clock.
            clock.Tick(7.9f);
            Assert.That(a2.OwnedTags.GetTagCount("State.Buffed"), Is.EqualTo(1));
            clock.Tick(0.2f);
            Assert.That(a2.OwnedTags.GetTagCount("State.Buffed"), Is.Zero);
        }

        [Test]
        public void AnEntryWithAControllerIsCreatedFromItAndItsTeam()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var save = scene.CaptureWorld();
            var template = save.Instances[1].Snapshot;
            var snapshot = new GCSnapshot { OwnerActorId = "summon", Version = template.Version };
            snapshot.Attributes.AddRange(template.Attributes);
            save.Instances.Add(new SavedInstance { InstanceId = "summon", Controller = "Soldier", Team = "blue", Position = Vector3.zero, Snapshot = snapshot });
            save.Instances.RemoveAt(0); // a was destroyed: the load does not instantiate it

            var next = Load(save, scene, clock);
            Assert.That(next.Instance("a"), Is.Null);
            var summon = next.Instance("summon");
            Assert.That(summon.Team, Is.EqualTo("blue"));
            Assert.That(summon.OwnedTags.GetTagCount("Unit"), Is.EqualTo(1));
            Assert.That(summon.OwnedTags.GetTagCount("Rank.Elite"), Is.Zero);

            var again = next.CaptureWorld();
            Assert.That(again.Instances.ConvertAll(i => i.InstanceId), Is.EqualTo(new[] { "b", "summon" }));
            Assert.That(again.Instances[1].Controller, Is.EqualTo("Soldier"));
            Assert.That(again.Instances[1].Team, Is.EqualTo("blue"));
        }

        [Test]
        public void AnEntryWithAControllerUnderAPlacementsIdIsCreatedFromIt()
        {
            // §14.6 rule 2 (draft.25): an entry with Controller is created from it and its Team, also when the scene has a
            // placement of its InstanceId; that placement is then not instantiated.
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var save = scene.CaptureWorld();
            save.Instances[0].Controller = "Soldier";
            save.Instances[0].Team = "blue";

            var next = Load(save, scene, clock);
            Assert.That(next.Instances.Count, Is.EqualTo(2));
            var a = next.Instance("a");
            Assert.That(a.Team, Is.EqualTo("blue"));
            Assert.That(a.OwnedTags.GetTagCount("Rank.Elite"), Is.Zero, "no startupTags: it is the instance of no placement");
            Assert.That(a.OwnedTags.GetTagCount("Unit"), Is.EqualTo(1));

            var again = next.CaptureWorld();
            Assert.That(again.Instances[0].Controller, Is.EqualTo("Soldier"));
            Assert.That(again.Instances[0].Team, Is.EqualTo("blue"));
            Assert.That(again.Instances[1].Controller, Is.Null);
        }

        [Test]
        public void ARefusedLoadChangesNothing()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var a = scene.Instance("a");
            a.ApplyEffect(_buff);
            var save = scene.CaptureWorld();
            save.Instances.Add(save.Instances[0]);
            int loadedCount = 0;
            clock.WorldLoaded += _ => loadedCount++;

            var e = Assert.Throws<SnapshotRefusedException>(() => SceneLoader.LoadWorld(save, scene, clock, _ => _config));
            Assert.That(e.Reason, Is.EqualTo("malformed"));
            Assert.That(loadedCount, Is.Zero);
            Assert.That(scene.Instance("a"), Is.SameAs(a));
            Assert.That(a != null, Is.True);
            Assert.That(clock.Members.Count, Is.EqualTo(2));
            Assert.That(a.OwnedTags.GetTagCount("State.Buffed"), Is.EqualTo(1));

            // A snapshot refused once its instance is created leaves no staged instance behind.
            save.Instances.RemoveAt(2);
            save.Instances[1].Snapshot.Version = 99;
            int objects = Object.FindObjectsByType<UgasController>(FindObjectsSortMode.None).Length;
            e = Assert.Throws<SnapshotRefusedException>(() => SceneLoader.LoadWorld(save, scene, clock, _ => _config));
            Assert.That(e.Reason, Is.EqualTo("unsupported-version"));
            Assert.That(Object.FindObjectsByType<UgasController>(FindObjectsSortMode.None).Length, Is.EqualTo(objects));
            Assert.That(clock.Members.Count, Is.EqualTo(2));
        }

        [Test]
        public void ALoadBeforeTheHostLoadedTheSceneIsRefused()
        {
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world);
            var save = scene.CaptureWorld();
            scene.Unload();

            Assert.Throws<InvalidOperationException>(() => SceneLoader.LoadWorld(save, scene, clock, _ => _config, n => n == "Camp"));
            save.Scene = "Elsewhere";
            var e = Assert.Throws<SnapshotRefusedException>(() => SceneLoader.LoadWorld(save, scene, clock, _ => _config, n => n == "Camp"));
            Assert.That(e.Reason, Is.EqualTo("unknown-reference"));

            // Once the host has loaded the scene, the load is made and the scene's own instances end.
            save.Scene = "Camp";
            var reloaded = SceneLoader.Load(_scene, world, null, (p, gc) => clock.Add(gc));
            _scenes.Add(reloaded);
            var placed = reloaded.Instance("a");
            var next = Load(save, reloaded, clock);
            Assert.That(placed == null, Is.True);
            Assert.That(next.Instance("a"), Is.Not.Null);
        }

        [Test]
        public void ALoadRanksRunningInstancesAcrossControllersByActivationOrder()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            scene.Instance("b").ApplyEffect(_buff);
            scene.Instance("a").ApplyEffect(_buff);
            var save = scene.CaptureWorld();
            long b = save.Instances[1].Snapshot.ActiveEffects[0].ActivationOrder.Value;
            long a = save.Instances[0].Snapshot.ActiveEffects[0].ActivationOrder.Value;
            Assert.That(b, Is.LessThan(a));

            var next = Load(save, scene, clock);
            long order(UgasController gc)
            {
                foreach (var x in gc.Effects.ActiveEffects) if (x.Definition == _buff) return x.ActivationOrder;
                return -1;
            }
            Assert.That(order(next.Instance("b")), Is.LessThan(order(next.Instance("a"))),
                "b's Buff became active first, though a is listed first");
        }
        private RegionDefinition Zone(string name, string tag)
        {
            var d = New<RegionDefinition>();
            d.Populate(name, RegionShape.Sphere, 5f, new List<string> { tag });
            return d;
        }

        [Test]
        public void ATagListenerOfAnEndingGcDoesNotInterruptTheLoad()
        {
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world, new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Zone("Z", "Zone.Z"), Origin = Vector3.zero } });
            world.Tick();
            var a = scene.Instance("a");
            Assert.That(a.OwnedTags.HasTag("Zone.Z"), Is.True);
            var save = scene.CaptureWorld();
            a.OwnedTags.OnTagChanged += (_, __) => throw new InvalidOperationException("boom");

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene, clock));
            Assert.That(a == null, Is.True);
            Assert.That(next.Instance("a").OwnedTags.HasTag("Zone.Z"), Is.True);
        }

        [Test]
        public void MembershipsBindToTheRegionOfTheSameName()
        {
            // §14.2: RegionMembership.Region is the region's Name; the scene loaded again places a region of that name.
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world, new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Zone("Z", "Zone.Z"), Origin = Vector3.zero } });
            world.Tick();
            var save = scene.CaptureWorld();
            scene.Unload();
            _scene.Populate("Camp", new List<ScenePlacement>(_scene.Placements),
                new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Zone("Z", "Zone.Z"), Origin = Vector3.zero } },
                new List<SceneSpawnPoint>());
            var reloaded = SceneLoader.Load(_scene, world, null, (p, gc) => clock.Add(gc));
            _scenes.Add(reloaded);
            var zone = reloaded.Regions[0];

            var next = Load(save, reloaded, clock);
            var a = next.Instance("a");
            var regions = a.CaptureSnapshot().Regions;
            Assert.That(regions.Count, Is.EqualTo(1));
            Assert.That(regions[0].Region, Is.SameAs(zone));
            Assert.That(a.OwnedTags.GetTagCount("Zone.Z"), Is.EqualTo(1));
        }

        [Test]
        public void TwoRegionsOfOneNameAreAnAuthoringErrorAtSceneLoad()
        {
            // §18.5: a save names a region by its Name, so the scene load itself refuses two regions of one Name.
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var zone = Zone("Z", "Zone.Z");
            UnityEngine.TestTools.LogAssert.Expect(LogType.Error, new System.Text.RegularExpressions.Regex("distinct Names"));
            Assert.Throws<UgasException>(() => Setup(clock, world, new List<SceneRegionPlacement>
            {
                new SceneRegionPlacement { Region = zone, Origin = Vector3.zero },
                new SceneRegionPlacement { Region = zone, Origin = new Vector3(100, 0, 0) },
            }));
            Assert.That(world.Regions.Count, Is.EqualTo(0), "nothing of the scene is created");
        }

        [Test]
        public void AnEmptyWorldKeepsItsClock()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            clock.Tick(2f);
            var save = scene.CaptureWorld();
            save.Instances.Clear();
            save.Time = 5.0;
            var next = Load(save, scene, clock);
            Assert.That(clock.Now, Is.EqualTo(5.0).Within(1e-9));
            Assert.That(next.CaptureWorld().Time, Is.EqualTo(5.0).Within(1e-9), "an empty world's capture reads the world's clock");
        }

        [Test]
        public void ARestoredControllerQueriesTheWorldsProvider()
        {
            // As Load does, a world load binds each restored controller to the world's provider, so area applications
            // that are made before a save are still made after it is loaded.
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world);
            var nova = New<GameplayEffectDefinition>();
            nova.Populate("Nova", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-1f) } },
                null, null, null);
            nova.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(3f), Affiliation = Affiliation.Any });
            Assert.That(scene.Instance("a").ApplyEffectInArea(nova).Made, Is.True);

            var next = Load(scene.CaptureWorld(), scene, clock);

            Assert.That(next.Instance("a").SpatialProvider, Is.SameAs(world.Provider));
            Assert.That(next.Instance("a").ApplyEffectInArea(nova).Made, Is.True);
        }

        [Test]
        public void AWorldLoadedHandlerFindsTheRestoredAnchorsOfAGridProvider()
        {
            // Review PR 124: a grid index is refreshed once the restored anchors are registered, before WorldLoaded, so
            // an area application made there finds them and not the destroyed pre-load controllers (§17.6).
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld(new GridSpatialProvider());
            var scene = Setup(clock, world);
            var nova = New<GameplayEffectDefinition>();
            nova.Populate("Nova", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-1f) } },
                null, null, null);
            nova.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(3f), Affiliation = Affiliation.Any });
            Assert.That(scene.Instance("a").ApplyEffectInArea(nova).Targets.Count, Is.EqualTo(1));
            var save = scene.CaptureWorld();
            AreaApplicationResult? seen = null;
            UgasController restored = null;
            clock.WorldLoaded += s => { restored = s.Instance("a"); seen = restored.ApplyEffectInArea(nova); };

            Load(save, scene, clock);

            Assert.That(seen.HasValue, Is.True);
            Assert.That(seen.Value.Made, Is.True);
            Assert.That(seen.Value.Targets.Count, Is.EqualTo(1));
            Assert.That(seen.Value.Targets[0].Target, Is.SameAs(restored));
        }

        // An attempt in progress on `gc` whose cleanup removes the effect it applied: +5 Strength, left out of a save.
        private void Channel(UgasController gc, UgasWorld clock)
        {
            var focus = New<GameplayEffectDefinition>();
            focus.Populate("GE_Focus", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Strength", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(5f) } },
                null, null, null);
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
            clock.Tick(0.016f);
            Assert.That(gc.GetCurrentValue("Strength"), Is.EqualTo(15f).Within(1e-4f));
        }

        private GameplayEffectDefinition Reads(string name, string attribute, MagnitudeDefinition magnitude)
        {
            var e = New<GameplayEffectDefinition>();
            e.Populate(name, DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = magnitude } },
                null, null, null);
            return e;
        }

        private static MagnitudeDefinition SourceRead(string attribute) => new MagnitudeDefinition
            { Type = MagnitudeType.AttributeBased, BackingAttribute = attribute, Source = MagnitudeSource.Source, Coefficient = 1f };

        private static float Copy(WorldSave save, string id, string attribute) =>
            save.Instances.Find(i => i.InstanceId == id).Snapshot.Attributes.Find(a => a.Name == attribute).CurrentValue.Value;

        // #147: a controller whose GameObject name is not its InstanceId is probed under its InstanceId.
        [Test]
        public void AnAsIfCancelledCaptureOfARenamedInstance_DoesNotThrow()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var a = scene.Instance("a");
            a.gameObject.name = "renamed";
            Channel(a, clock);

            WorldSave save = null;
            Assert.DoesNotThrow(() => save = scene.CaptureWorld());
            Assert.That(Copy(save, "a", "Strength"), Is.EqualTo(10f).Within(1e-4f));
        }

        // #147: a chain of live reads that goes back and forth between two controllers settles fully.
        [Test]
        public void AnAsIfCancelledCapture_SettlesAChainThatComesBackToTheSameControllers()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            b.ApplyEffect(Reads("DexFromStr", "Dexterity", SourceRead("Strength")), 1, a);
            a.ApplyEffect(Reads("IntFromDex", "Intelligence", SourceRead("Dexterity")), 1, b);
            b.ApplyEffect(Reads("VitFromInt", "Vitality", SourceRead("Intelligence")), 1, a);
            Channel(a, clock);
            Assert.That(b.GetCurrentValue("Vitality"), Is.EqualTo(45f).Within(1e-4f));

            var save = scene.CaptureWorld();

            Assert.That(Copy(save, "a", "Strength"), Is.EqualTo(10f).Within(1e-4f));
            Assert.That(Copy(save, "b", "Dexterity"), Is.EqualTo(20f).Within(1e-4f));
            Assert.That(Copy(save, "a", "Intelligence"), Is.EqualTo(30f).Within(1e-4f));
            Assert.That(Copy(save, "b", "Vitality"), Is.EqualTo(40f).Within(1e-4f));
        }

        private sealed class SourceStrengthMMC : IMagnitudeCalculation
        {
            public float Calculate(MagnitudeCalculationContext c) => c.SourceAttribute("Strength") * 2f;
        }

        // #147: a CustomCalculation that reads its instigator reads the instigator's as-if-cancelled values in the probe.
        [Test]
        public void AnAsIfCancelledCapture_GivesACustomCalculationItsInstigatorsValues()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            b.RegisterMagnitudeCalculation("MMC_Strength", new SourceStrengthMMC());
            b.ApplyEffect(Reads("Warded", "Armor", new MagnitudeDefinition { Type = MagnitudeType.CustomCalculation, CalculatorClass = "MMC_Strength" }), 1, a);
            Channel(a, clock);
            var save = scene.CaptureWorld();

            Assert.That(Copy(save, "b", "Armor"), Is.EqualTo(20f).Within(1e-4f), "2 × Strength 10, as if cancelled");
        }

        [Test]
        public void AnAnchoredSpawnedInstanceIsInTheSpatialWorld()
        {
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world, new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Zone("Z", "Zone.Z"), Origin = Vector3.zero } });
            var go = new GameObject("summon");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            clock.Add(gc);
            scene.AddSpawned("summon", gc, "Soldier", anchored: true);
            world.Tick();
            Assert.That(gc.OwnedTags.HasTag("Zone.Z"), Is.True, "a spawned spatial anchor is evaluated by the regions");
        }

        [Test]
        public void AnUnloadDestroysThePlacementsAndKeepsASpawnedInstance()
        {
            // §18.3: only the instances of the scene's placements are destroyed; a spawned one leaves the regions as by an exit.
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world, new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Zone("Z", "Zone.Z"), Origin = Vector3.zero } });
            var go = new GameObject("summon");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            clock.Add(gc);
            scene.AddSpawned("summon", gc, "Soldier", anchored: true);
            world.Tick();
            Assert.That(gc.OwnedTags.HasTag("Zone.Z"), Is.True);
            var a = scene.Instance("a");

            scene.Unload();

            Assert.That(gc.IsDestroyed, Is.False, "a spawned instance is the instance of no placement");
            Assert.That(gc.OwnedTags.HasTag("Zone.Z"), Is.False, "it left the region as by an exit");
            Assert.That(a.IsDestroyed, Is.True);
        }

        [Test]
        public void AnInstanceAnUnloadKeptIsInTheNextSceneAndEndsAtAWorldLoad()
        {
            // Issue 135: an unload keeps a spawned instance in the world (§18.3), so a world load ends it (§14.6 rule 5).
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world);
            var save = scene.CaptureWorld();
            var go = new GameObject("summon");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            clock.Add(gc);
            scene.AddSpawned("summon", gc, "Soldier", anchored: false);
            scene.Unload();

            var again = SceneLoader.Load(_scene, world, null, (p, c) => clock.Add(c));
            _scenes.Add(again);
            Assert.That(again.InstanceIdOf(gc), Is.EqualTo("summon"), "the world still holds the kept instance");
            Assert.That(again.CaptureWorld().Instances.ConvertAll(i => i.InstanceId), Is.EqualTo(new[] { "summon", "a", "b" }));

            Load(save, again, clock);

            Assert.That(gc.IsDestroyed, Is.True, "every GC the world held ends at a world load");
        }

        [Test]
        public void AKeptInstanceKeepsItsIdentity_AndThePlacementOfThatIdIsNotInstantiated()
        {
            // Issue 356: a kept instance holding a placement's InstanceId keeps it (§18.2 rule 9), so a capture has no duplicate.
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var annexDef = New<SceneDefinition>();
            annexDef.Populate("Annex", new List<ScenePlacement>(), new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());
            var annex = SceneLoader.Load(annexDef, world);
            _scenes.Add(annex);
            var go = new GameObject("summon");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            clock.Add(gc);
            annex.AddSpawned("a", gc, "Soldier", anchored: false);
            annex.Unload();

            var again = Setup(clock, world);
            gc.Bootstrap(_config);

            Assert.That(again.Instance("a"), Is.SameAs(gc));
            Assert.That(again.NotInstantiated, Is.EqualTo(new[] { _scene.Placements[0] }));
            var save = again.CaptureWorld();
            Assert.That(save.Instances.ConvertAll(i => i.InstanceId), Is.EqualTo(new[] { "a", "b" }));
            Assert.DoesNotThrow(() => Load(save, again, clock));
        }

        [Test]
        public void APlacementWhoseIdASpawnedInstanceOfAnotherLoadedSceneHolds_IsNotInstantiated()
        {
            // Issue 356: §18.2 rule 9 covers a spawned GC of another scene still loaded in the world.
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var annexDef = New<SceneDefinition>();
            annexDef.Populate("Annex", new List<ScenePlacement>(), new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());
            var annex = SceneLoader.Load(annexDef, world);
            _scenes.Add(annex);
            var go = new GameObject("summon");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            clock.Add(gc);
            annex.AddSpawned("a", gc, "Soldier", anchored: false);

            var camp = Setup(clock, world);

            Assert.That(camp.NotInstantiated, Is.EqualTo(new[] { _scene.Placements[0] }));
            Assert.That(camp.Instance("a"), Is.Null);
            Assert.That(camp.Instance("b"), Is.Not.Null);
        }

        [Test]
        public void APlacementWhoseIdAPlacementOfAnotherLoadedSceneHolds_IsNotInstantiated_UntilThatSceneUnloads()
        {
            // Issue 356: §18.2 rule 9 covers the instance of a placement of another loaded scene.
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var first = Setup(clock, world);

            var second = SceneLoader.Load(_scene, world, null, (p, c) => clock.Add(c));
            _scenes.Add(second);
            Assert.That(second.NotInstantiated, Is.EqualTo(new[] { _scene.Placements[0], _scene.Placements[1] }));
            Assert.That(second.Instances, Is.Empty);

            second.Unload();
            first.Unload();
            var third = SceneLoader.Load(_scene, world, null, (p, c) => clock.Add(c));
            _scenes.Add(third);
            Assert.That(third.NotInstantiated, Is.Empty, "an unloaded scene holds no identity any more");
            Assert.That(third.Instance("a"), Is.Not.Null);
        }

        [Test]
        public void InstancesKeptBySeveralUnloadsAreAdoptedInCreationOrder()
        {
            // Issue 356: survivors of several unloads join the next scene in creation order (§17.2), not unload order.
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var annexDef = New<SceneDefinition>();
            annexDef.Populate("Annex", new List<ScenePlacement>(), new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());
            var annex = SceneLoader.Load(annexDef, world);
            _scenes.Add(annex);
            var scene = Setup(clock, world);
            var early = new GameObject("early").AddComponent<UgasController>();
            _spawned.Add(early.gameObject);
            var late = new GameObject("late").AddComponent<UgasController>();
            _spawned.Add(late.gameObject);
            clock.Add(early);
            clock.Add(late);
            annex.AddSpawned("early", early, "Soldier", anchored: false);
            scene.AddSpawned("late", late, "Soldier", anchored: false);
            scene.Unload();
            annex.Unload();

            var again = SceneLoader.Load(_scene, world, null, (p, c) => clock.Add(c));
            _scenes.Add(again);

            Assert.That(again.CaptureWorld().Instances.ConvertAll(i => i.InstanceId), Is.EqualTo(new[] { "early", "late", "a", "b" }));
        }

        [Test]
        public void AThrowingWorldLoadedListenerDoesNotFailACommittedLoad()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var save = scene.CaptureWorld();
            int later = 0;
            clock.WorldLoaded += _ => throw new InvalidOperationException("boom");
            clock.WorldLoaded += _ => later++;
            UnityEngine.TestTools.LogAssert.Expect(LogType.Exception, new System.Text.RegularExpressions.Regex("boom"));

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene, clock));
            Assert.That(next.Instance("a"), Is.Not.Null);
            Assert.That(later, Is.EqualTo(1), "every listener is told");
        }

        [Test]
        public void AThrowingTagListenerOfALoadedGcDoesNotFailTheCommittedLoad()
        {
            // The listener throws while a restored membership regenerates its tag, after the old world has ended.
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world, new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Zone("Z", "Zone.Z"), Origin = Vector3.zero } });
            world.Tick();
            var save = scene.CaptureWorld();
            int loaded = 0;
            clock.WorldLoaded += _ => loaded++;
            UnityEngine.TestTools.LogAssert.Expect(LogType.Exception, new System.Text.RegularExpressions.Regex("boom"));

            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = SceneLoader.LoadWorld(save, scene, clock, n => n == "Soldier" ? _config : null, n => n == "Camp",
                (id, gc) => { if (id == "a") gc.OwnedTags.OnTagChanged += (_, present) => { if (present && gc.OwnedTags.HasTag("Zone.Z")) throw new InvalidOperationException("boom"); }; }));
            _scenes.Add(next);
            Assert.That(next.Instance("a"), Is.Not.Null);
            Assert.That(next.Instance("b"), Is.Not.Null);
            Assert.That(next.Instance("a").OwnedTags.HasTag("Zone.Z"), Is.True, "the membership is restored");
            Assert.That(loaded, Is.EqualTo(1), "WorldLoaded is raised");
        }

        [Test]
        public void ACaptureWritesTheEntriesTheClosedInstantLeft()
        {
            // An expiry the capture's CloseInstant processes gives b an anchor: the save writes it.
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var b = scene.Instance("b");
            b.ApplyEffect(_buff, 1);
            bool expired = false;
            b.Effects.OnEffectEvent += ev =>
            {
                if (ev.Kind != EffectEventKind.Expired) return;
                expired = true;
                scene.SetAnchor(b, new Vector3(4, 0, 0));
            };
            clock.Tick(10f);
            Assert.That(expired, Is.False, "the expiry is still due at Now");

            var save = scene.CaptureWorld();
            var saved = save.Instances.Find(x => x.InstanceId == "b");
            Assert.That(expired, Is.True, "the capture closed the instant");
            Assert.That(saved.Position, Is.EqualTo(new Vector3(4, 0, 0)), "the anchor set by the closed instant is written");
        }

        [Test]
        public void AWorldWhoseInstancesWereAllDestroyedBeforeItsFirstCaptureWritesItsClock()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            clock.Tick(3f);
            foreach (var gc in new List<UgasController>(scene.Instances)) Object.DestroyImmediate(gc.gameObject);
            Assert.That(scene.CaptureWorld().Time, Is.EqualTo(3.0).Within(1e-9));
        }

        [Test]
        public void AReleaseListenerThatRequestsDestroy_DuringALoad_EmitsNothing()
        {
            var clock = new UgasWorld();
            var players = new Jbltx.Ugas.Input.UgasLocalPlayers();
            var scene = Setup(clock, new UgasSpatialWorld(), null, players);
            var a = scene.Instance("a");
            players.SetControlled(0, a);
            var save = scene.CaptureWorld();
            a.ApplyEffect(_buff);
            int effectEvents = 0;
            a.Effects.OnEffectEvent += _ => effectEvents++;
            players.ControlChanged += (_, previous, __) => { if (ReferenceEquals(previous, a)) a.RequestDestroy(); };

            Load(save, scene, clock);

            Assert.That(effectEvents, Is.Zero, "the old GC ended silently before the release was notified");
        }

        [Test]
        public void AControlChangedListenerThatSpawnsDoesNotAbortTheCommit()
        {
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var players = new Jbltx.Ugas.Input.UgasLocalPlayers();
            var scene = Setup(clock, world, null, players);
            players.SetControlled(0, scene.Instance("a"));
            var save = scene.CaptureWorld();
            bool spawned = false;
            players.ControlChanged += (_, __, ___) =>
            {
                if (spawned) return;
                spawned = true;
                var go = new GameObject("late");
                _spawned.Add(go);
                var late = go.AddComponent<UgasController>();
                clock.Add(late);
                scene.AddSpawned("late", late, "Soldier", anchored: false);
            };

            // The scene the load replaces refuses the spawn while the load commits: the listener's error is logged.
            UnityEngine.TestTools.LogAssert.Expect(LogType.Exception, new System.Text.RegularExpressions.Regex("InvalidOperationException.*world load"));
            LoadedScene next = null;
            Assert.DoesNotThrow(() => next = Load(save, scene, clock));
            Assert.That(spawned, Is.True);
            Assert.That(next.Instance("a"), Is.Not.Null);
            Assert.That(next.Instance("late"), Is.Null);
            Assert.That(scene.Instance("late"), Is.Null, "the replaced scene took no instance during the commit");
        }

        [Test]
        public void AListenerCannotLoadAWorldIntoTheSceneAWorldLoadIsReplacing()
        {
            var clock = new UgasWorld();
            var players = new Jbltx.Ugas.Input.UgasLocalPlayers();
            var scene = Setup(clock, new UgasSpatialWorld(), null, players);
            players.SetControlled(0, scene.Instance("a"));
            var save = scene.CaptureWorld();
            bool nested = false;
            players.ControlChanged += (_, __, ___) =>
            {
                if (nested) return;
                nested = true;
                Load(save, scene, clock);
            };
            UnityEngine.TestTools.LogAssert.Expect(LogType.Exception, new System.Text.RegularExpressions.Regex("InvalidOperationException.*world load"));
            var next = Load(save, scene, clock);
            Assert.That(nested, Is.True);
            Assert.That(next.Instance("a"), Is.Not.Null);
            int named = 0;
            foreach (var gc in Object.FindObjectsByType<UgasController>(FindObjectsSortMode.None)) if (gc.name == "a") named++;
            Assert.That(named, Is.EqualTo(1), "no controller of a nested load is left behind");
        }

        [Test]
        public void AnOnCreatedCallbackCannotLoadAWorldIntoTheSceneAWorldLoadIsStaging()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var save = scene.CaptureWorld();
            Exception nested = null;
            bool tried = false;
            var next = SceneLoader.LoadWorld(save, scene, clock, n => n == "Soldier" ? _config : null, n => n == "Camp",
                (id, gc) =>
                {
                    if (tried) return;
                    tried = true;
                    try { Load(save, scene, clock); }
                    catch (Exception e) { nested = e; }
                });
            _scenes.Add(next);
            Assert.That(nested, Is.InstanceOf<InvalidOperationException>(), "the nested load is refused while staging");
            Assert.That(next.Instance("a"), Is.Not.Null);
            int named = 0;
            foreach (var gc in Object.FindObjectsByType<UgasController>(FindObjectsSortMode.None)) if (gc.name == "a") named++;
            Assert.That(named, Is.EqualTo(1), "no controller of a nested load is left behind");
        }

        [Test]
        public void ALoadWithNoHandleLeftForItsRegionEffectsIsRefusedBeforeTheCommit()
        {
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world, new List<SceneRegionPlacement>
            {
                new SceneRegionPlacement { Region = Zone("Z1", "Zone.Z1"), Origin = Vector3.zero },
                new SceneRegionPlacement { Region = Zone("Z2", "Zone.Z2"), Origin = Vector3.zero },
            });
            world.Tick();
            var a = scene.Instance("a");
            var save = scene.CaptureWorld();
            Assert.That(save.Instances[0].Snapshot.Regions.Count, Is.EqualTo(2));
            // Room for every live effect a new controller generates from its configuration, and none for the two
            // region effects the commit regenerates.
            int generated = a.Effects.ActiveEffects.Count - 2 - save.Instances[0].Snapshot.ActiveEffects.Count;
            save.Instances[0].Snapshot.LastEffectHandle = int.MaxValue - 1 - generated;
            foreach (var r in save.Instances[0].Snapshot.ActiveEffects) Assert.That(r.Handle, Is.LessThan(int.MaxValue - 1 - generated));

            var e = Assert.Throws<SnapshotRefusedException>(() => Load(save, scene, clock));
            Assert.That(e.Reason, Is.EqualTo("malformed"));
            Assert.That(a != null, Is.True, "the world is left as it was");
            Assert.That(scene.Instance("a"), Is.SameAs(a));
        }

        [Test]
        public void ALoadDoesNotTakeAPlayerIndexAnotherSceneHolds()
        {
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world);
            _scene.Placements[0].PlayerIndex = 0;
            var full = scene.CaptureWorld();
            // A save without the placement of PlayerIndex 0 releases it; another scene then takes it.
            var partial = scene.CaptureWorld();
            partial.Instances.RemoveAt(0);
            var next = Load(partial, scene, clock);

            var other = New<SceneDefinition>();
            other.Populate("Other",
                new List<ScenePlacement> { new ScenePlacement { Controller = _config, InstanceId = "p", HasPosition = false, PlayerIndex = 0 } },
                new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());
            var otherClock = new UgasWorld();
            var otherScene = SceneLoader.Load(other, world, null, (p, gc) => otherClock.Add(gc));
            _scenes.Add(otherScene);

            Assert.Throws<InvalidOperationException>(() => Load(full, next, clock));
            Assert.That(next.Instance("b"), Is.Not.Null, "the world is left as it was");
            Assert.That(next.Instance("a"), Is.Null);
        }

        [Test]
        public void ACaptureClosesTheWorldsInstantOnce()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var field = typeof(UgasWorld).GetField("CloseInstantCalls", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
            Assert.That(field, Is.Not.Null);
            int before = (int)field.GetValue(clock);
            scene.CaptureWorld();
            Assert.That((int)field.GetValue(clock) - before, Is.EqualTo(1), "one close for the whole world, not one per controller");
        }

        [Test]
        public void AListenerCannotUnloadTheSceneAWorldLoadIsReplacing()
        {
            var clock = new UgasWorld();
            var players = new Jbltx.Ugas.Input.UgasLocalPlayers();
            var scene = Setup(clock, new UgasSpatialWorld(), null, players);
            players.SetControlled(0, scene.Instance("a"));
            var save = scene.CaptureWorld();
            bool unloaded = false;
            players.ControlChanged += (_, __, ___) =>
            {
                if (unloaded) return;
                unloaded = true;
                scene.Unload();
            };
            UnityEngine.TestTools.LogAssert.Expect(LogType.Exception, new System.Text.RegularExpressions.Regex("InvalidOperationException.*world load"));
            var next = Load(save, scene, clock);
            Assert.That(unloaded, Is.True);
            Assert.That(next.Instance("a"), Is.Not.Null);
            Assert.That(next.Instance("b"), Is.Not.Null);
        }

        [Test]
        public void MissingCapturesAreTakenTogetherWhateverTheOrderOfTheInstances()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            GameplayEffectDefinition Aura(string name, string attribute, string backing)
            {
                var e = New<GameplayEffectDefinition>();
                e.Populate(name, DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                    new List<ModifierDefinition> { new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = new MagnitudeDefinition
                    {
                        Type = MagnitudeType.AttributeBased, BackingAttribute = backing, Source = MagnitudeSource.Source, Coefficient = 1f, Snapshot = true,
                    } } }, null, null, null);
                return e;
            }
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            a.SetBaseValue("Strength", 7f);
            b.SetBaseValue("Dexterity", 40f);
            a.RecalculateAttributes();
            b.RecalculateAttributes();
            a.ApplyEffect(Aura("AuraA", "Strength", "Dexterity"), 1, b);
            b.ApplyEffect(Aura("AuraB", "Dexterity", "Strength"), 1, a);
            var save = scene.CaptureWorld();
            foreach (var inst in save.Instances)
            {
                var records = inst.Snapshot.ActiveEffects;
                for (int i = 0; i < records.Count; i++) { var r = records[i]; r.CapturedMagnitudes = null; records[i] = r; }
            }

            var next = Load(save, scene, clock);
            float strength = next.Instance("a").GetCurrentValue("Strength");
            float dexterity = next.Instance("b").GetCurrentValue("Dexterity");
            // Every capture reads the restored world with no missing capture applied yet.
            Assert.That(strength, Is.EqualTo(7f + 40f).Within(1e-4f));
            Assert.That(dexterity, Is.EqualTo(40f + 7f).Within(1e-4f));

            save.Instances.Reverse();
            var reversed = Load(save, next, clock);
            Assert.That(reversed.Instance("a").GetCurrentValue("Strength"), Is.EqualTo(strength).Within(1e-4f));
            Assert.That(reversed.Instance("b").GetCurrentValue("Dexterity"), Is.EqualTo(dexterity).Within(1e-4f));
        }

        [Test]
        public void AMissingCaptureReadsItsSourceInItsSavedStateWhereverItIsListed()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var aura = New<GameplayEffectDefinition>();
            aura.Populate("Aura", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Strength", Operation = ModifierOp.Add, Magnitude = new MagnitudeDefinition
                {
                    Type = MagnitudeType.AttributeBased, BackingAttribute = "Dexterity", Source = MagnitudeSource.Source, Coefficient = 1f, Snapshot = true,
                } } }, null, null, null);
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            b.SetBaseValue("Dexterity", 40f);
            b.RecalculateAttributes();
            a.ApplyEffect(aura, 1, b);
            float strength = a.GetCurrentValue("Strength");
            var save = scene.CaptureWorld();
            var records = save.Instances[0].Snapshot.ActiveEffects;
            for (int i = 0; i < records.Count; i++) { var r = records[i]; r.CapturedMagnitudes = null; records[i] = r; }

            var next = Load(save, scene, clock);
            Assert.That(next.Instance("a").GetCurrentValue("Strength"), Is.EqualTo(strength).Within(1e-4f),
                "b, listed after a, is read in its saved state");
        }

        [Test]
        public void ARecordWithNoHandleIsRefused()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            scene.Instance("a").ApplyEffect(_buff);
            var save = scene.CaptureWorld();
            var records = save.Instances[0].Snapshot.ActiveEffects;
            var r = records[0]; r.Handle = 0; records[0] = r;
            var ex = Assert.Throws<SnapshotRefusedException>(() => SceneLoader.LoadWorld(save, scene, clock, n => n == "Soldier" ? _config : null, n => n == "Camp"));
            Assert.That(ex.Reason, Is.EqualTo("malformed"));
            Assert.That(scene.Instance("a"), Is.Not.Null, "nothing changed");
        }

        [Test]
        public void AWorldWhoseInstancesMovedClocksThenWereDestroyedWritesTheNewClock()
        {
            var first = new UgasWorld();
            var scene = Setup(first, new UgasSpatialWorld());
            scene.CaptureWorld();
            var second = new UgasWorld();
            foreach (var gc in scene.Instances) second.Add(gc);
            second.Tick(7f);
            foreach (var gc in new List<UgasController>(scene.Instances)) Object.DestroyImmediate(gc.gameObject);
            Assert.That(scene.CaptureWorld().Time, Is.EqualTo(7.0).Within(1e-9));
        }

        [Test]
        public void ACaptureOfTheSceneALoadIsReplacingIsRefused()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var save = scene.CaptureWorld();
            Exception during = null;
            WorldSave captured = null;
            var next = SceneLoader.LoadWorld(save, scene, clock, n => n == "Soldier" ? _config : null, n => n == "Camp",
                (id, gc) => { if (during == null && captured == null) { try { captured = scene.CaptureWorld(); } catch (Exception e) { during = e; } } });
            _scenes.Add(next);
            Assert.That(captured, Is.Null, "no empty save of the replaced scene");
            Assert.That(during, Is.InstanceOf<InvalidOperationException>());
        }

        [Test]
        public void ACaptureWithNoLoadedSceneIsRefusedAndLeavesTheClock()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            clock.Tick(1f);
            scene.Unload();
            Assert.Throws<InvalidOperationException>(() => scene.CaptureWorld());
            Assert.That(clock.Now, Is.EqualTo(1.0).Within(1e-9));
        }

        [Test]
        public void AControllerCannotBeSpawnedUnderASecondIdentity()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            Assert.Throws<ArgumentException>(() => scene.AddSpawned("c", scene.Instance("a"), "Soldier", false));
            Assert.That(scene.CaptureWorld().Instances.Count, Is.EqualTo(2));
        }

        [Test]
        public void ASnapshotWithRunningRecordsOutOfActivationOrderIsRefused()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var a = scene.Instance("a");
            a.ApplyEffect(_buff);
            a.ApplyEffect(_buff);
            var save = scene.CaptureWorld();
            var fx = save.Instances[0].Snapshot.ActiveEffects;
            Assert.That(fx.Count, Is.EqualTo(2));
            var r0 = fx[0]; var r1 = fx[1];
            (r0.ActivationOrder, r1.ActivationOrder) = (r1.ActivationOrder, r0.ActivationOrder);
            fx[0] = r0; fx[1] = r1;
            var e = Assert.Throws<SnapshotRefusedException>(() => Load(save, scene, clock));
            Assert.That(e.Reason, Is.EqualTo("malformed"));
            Assert.That(a != null, Is.True, "a refused load changes nothing");
        }

        [Test]
        public void ALoadEmitsNoEffectEventForTheConfigurationsOwnedTags()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var save = scene.CaptureWorld();
            int events = 0;
            var next = SceneLoader.LoadWorld(save, scene, clock, n => n == "Soldier" ? _config : null, n => n == "Camp",
                (id, gc) => gc.Effects.OnEffectEvent += _ => events++);
            _scenes.Add(next);
            Assert.That(next.Instance("a").OwnedTags.GetTagCount("Unit"), Is.EqualTo(1));
            Assert.That(events, Is.Zero, "a load emits no effect event");
        }

        [Test]
        public void ACaptureOfAnInstanceWithNoIdentityIsRefused()
        {
            var clock = new UgasWorld();
            Setup(clock, new UgasSpatialWorld());
            var scene = New<SceneDefinition>();
            scene.Populate("Camp", new List<ScenePlacement> { new ScenePlacement { Controller = _config, InstanceId = "", HasPosition = false } },
                new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());
            var loaded = SceneLoader.Load(scene, new UgasSpatialWorld(), null, (p, gc) => clock.Add(gc));
            _scenes.Add(loaded);
            Assert.Throws<InvalidOperationException>(() => loaded.CaptureWorld());
        }

        [Test]
        public void TheReplacedSceneCannotBeCapturedAfterALoad()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var save = scene.CaptureWorld();
            Load(save, scene, clock);
            Assert.Throws<InvalidOperationException>(() => scene.CaptureWorld());
        }

        [Test]
        public void TwoPlacementsOfOnePlayerIndexInASaveAreRefused()
        {
            // The scene is valid: only one of the two placements of PlayerIndex 0 is enabled (§18.2).
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            _scene.Placements[0].PlayerIndex = 0;
            _scene.Placements[1].PlayerIndex = 0;
            _scene.Placements[1].Enabled = false;
            var save = scene.CaptureWorld();
            Assert.That(save.Instances.Count, Is.EqualTo(2));

            var e = Assert.Throws<SnapshotRefusedException>(() => Load(save, scene, clock));
            Assert.That(e.Reason, Is.EqualTo("malformed"));
            Assert.That(scene.Instance("a") != null, Is.True, "the world is left as it was");
        }

        [Test]
        public void AnAdvanceRefusesTwoPlacementsOfOnePlayerIndex_AsTheLoadDoes()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            _scene.Placements[0].PlayerIndex = 0;
            _scene.Placements[1].PlayerIndex = 0;
            _scene.Placements[1].Enabled = false;
            var save = scene.CaptureWorld();

            var e = Assert.Throws<SnapshotRefusedException>(() =>
                OfflineAdvance.Advance(save, 1, null, _scene, n => n == "Soldier" ? _config : null, out _, NoData));
            Assert.That(e.Reason, Is.EqualTo("malformed"));
        }

        [Test]
        public void AnAdvanceGivenAnotherScene_IsACallerError_AndAnUnknownSceneIsRefused()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var save = scene.CaptureWorld();
            Func<string, GameplayControllerConfig> configs = n => n == "Soldier" ? _config : null;
            var other = New<SceneDefinition>();
            other.Populate("Other", new List<ScenePlacement>(), new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());

            var e = Assert.Throws<ArgumentException>(() => OfflineAdvance.Advance(save, 1, null, other, configs, out _, NoData));
            Assert.That(e, Is.Not.InstanceOf<SnapshotRefusedException>());
            var refused = Assert.Throws<SnapshotRefusedException>(() => OfflineAdvance.Advance(save, 1, null, (SceneDefinition)null, configs, out _, NoData));
            Assert.That(refused.Reason, Is.EqualTo("unknown-reference"));
            Assert.That(OfflineAdvance.Advance(save, 1, null, _scene, configs, out _, NoData).Time, Is.EqualTo(save.Time + 1).Within(1e-9));
        }

        [Test]
        public void AnAdvanceWhoseClockOverflows_IsACallerError()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var save = scene.CaptureWorld();
            save.Time = 1e308;

            var e = Assert.Throws<ArgumentOutOfRangeException>(() =>
                OfflineAdvance.Advance(save, 1e308, null, _scene, n => n == "Soldier" ? _config : null, out _, NoData));
            Assert.That(e.ParamName, Is.EqualTo("elapsed"));
        }

        [Test]
        public void AnAdvanceWhoseToleranceSwampsThePeriod_IsRefused_NotLooped()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var regen = New<GameplayEffectDefinition>();
            regen.Populate("Regen", DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1f }, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(1f) } },
                null, null, null);
            scene.Instance("a").ApplyEffect(regen);
            var save = scene.CaptureWorld();
            save.Time = 1e308;

            // The record is outside the window of the save's Time (§14.3.3): refused, before any count is taken.
            var e = Assert.Throws<SnapshotRefusedException>(() =>
                OfflineAdvance.Advance(save, 1, null, _scene, n => n == "Soldier" ? _config : null, out _, NoData));
            Assert.That(e.Reason, Is.EqualTo("clock-mismatch"));
        }

        // Ruling on PR 123 (§8.3, §14.4.1, §14.5): a world save holding a grant GrantRefusal would now refuse is
        // refused whole as content-mismatch by the load and by the advance, the world left as it was.
        private GameplayAbilityDefinition AbilityDef(string name)
        {
            var so = New<GameplayAbilityDefinition>();
            so.Populate(name, default, new List<AbilityTaskDefinition>(), null, null);
            return so;
        }

        private void MakeRefused(GameplayAbilityDefinition ability)
        {
            var cost = New<GameplayEffectDefinition>();
            cost.Populate("AreaCost", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0, new List<ModifierDefinition>(), null, null, null);
            cost.SetArea(new AreaDefinition { Enabled = true, Radius = MagnitudeDefinition.Scalable(1f) });
            ability.BindEffects(cost, null);
            Assert.That(UgasController.GrantRefusal(ability), Is.Not.Null);
        }

        [TestCase(false)]
        [TestCase(true)]
        public void ALoadAndAnAdvanceRefuseAGrantThatWouldNowBeRefused(bool byRecord)
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var a = scene.Instance("a");
            var strike = AbilityDef("Strike");
            if (byRecord)
            {
                var kit = New<GameplayEffectDefinition>();
                kit.Populate("Kit", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0, new List<ModifierDefinition>(), null, null, null);
                kit.SetGrantedAbilities(new List<EffectAbilityGrant> { new EffectAbilityGrant { Ability = strike } });
                a.ApplyEffect(kit);
            }
            else a.GrantAbility(strike);
            var save = scene.CaptureWorld();
            MakeRefused(strike);
            int effects = a.Effects.ActiveEffects.Count;
            int grants = a.GetGrantedAbilities().Count;

            var e = Assert.Throws<SnapshotRefusedException>(() => Load(save, scene, clock));
            Assert.That(e.Reason, Is.EqualTo("content-mismatch"));
            Assert.That(scene.Instance("a"), Is.SameAs(a), "the world is left as it was");
            Assert.That(a.Effects.ActiveEffects.Count, Is.EqualTo(effects));
            Assert.That(a.GetGrantedAbilities().Count, Is.EqualTo(grants));

            e = Assert.Throws<SnapshotRefusedException>(() =>
                OfflineAdvance.Advance(save, 1, null, _scene, n => n == "Soldier" ? _config : null, out _, NoData));
            Assert.That(e.Reason, Is.EqualTo("content-mismatch"));
        }

        // Review of PR 125 (§14.4.1, §14.5): a set the entry lists, empty or not, that its configuration does not
        // register is refused by the load and by the advance alike.
        [Test]
        public void ALoadAndAnAdvanceRefuseAnUnregisteredAttributeSet()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var save = scene.CaptureWorld();
            var entry = save.Instances[0].Snapshot;
            entry.AttributeSets = new List<string>();
            foreach (var a in entry.Attributes) if (!entry.AttributeSets.Contains(a.Set)) entry.AttributeSets.Add(a.Set);
            Assert.DoesNotThrow(() => OfflineAdvance.Advance(save, 1, null, _scene, n => n == "Soldier" ? _config : null, out _, NoData),
                "the sets it registers are accepted");
            entry.AttributeSets.Add("Default");

            var e = Assert.Throws<SnapshotRefusedException>(() => Load(save, scene, clock));
            Assert.That(e.Reason, Is.EqualTo("unknown-reference"));
            e = Assert.Throws<SnapshotRefusedException>(() =>
                OfflineAdvance.Advance(save, 1, null, _scene, n => n == "Soldier" ? _config : null, out _, NoData));
            Assert.That(e.Reason, Is.EqualTo("unknown-reference"));
        }

        // Ruling 1 on PR 125 (§4.2, §14.4.1): OwnerActorID is the GC's identity, the placement's InstanceId, not its
        // configuration's Name. Two GCs of one configuration do not take each other's captures.
        [Test]
        public void ACaptureOfOneGCIsRefusedByAnotherOfTheSameConfiguration()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            var snapshot = a.CaptureSnapshot();
            Assert.That(snapshot.OwnerActorId, Is.EqualTo("a"));
            Assert.That(snapshot.OwnerActorId, Is.Not.EqualTo(_config.name));

            var e = Assert.Throws<SnapshotRefusedException>(() => b.RestoreSnapshot(snapshot));
            Assert.That(e.Reason, Is.EqualTo("unknown-reference"));
            Assert.DoesNotThrow(() => a.RestoreSnapshot(a.CaptureSnapshot()));
        }

        // #113: a capture a record did not carry reads its instance with its regions' GrantedTags.
        private sealed class ZoneMMC : IMagnitudeCalculation
        {
            public float Calculate(MagnitudeCalculationContext c) =>
                c.Target is UgasController gc && gc.OwnedTags.HasTag("Zone.Z") ? 10f : 0f;
        }

        [Test]
        public void AMissingCaptureReadsTheRegionsGrantedTags()
        {
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world, new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Zone("Z", "Zone.Z"), Origin = Vector3.zero } });
            world.Tick();
            var a = scene.Instance("a");
            Assert.That(a.OwnedTags.HasTag("Zone.Z"), Is.True);
            a.RegisterMagnitudeCalculation("MMC_Zone", new ZoneMMC());
            a.ApplyEffect(Reads("ZoneStrength", "Strength", new MagnitudeDefinition { Type = MagnitudeType.CustomCalculation, CalculatorClass = "MMC_Zone" }));
            a.ApplyEffect(Reads("Mirror", "Armor", new MagnitudeDefinition
                { Type = MagnitudeType.AttributeBased, BackingAttribute = "Strength", Source = MagnitudeSource.Target, Coefficient = 1f, Snapshot = true }));
            float armor = a.GetCurrentValue("Armor");
            var save = scene.CaptureWorld();
            var records = save.Instances.Find(i => i.InstanceId == "a").Snapshot.ActiveEffects;
            for (int i = 0; i < records.Count; i++)
            {
                var r = records[i];
                r.CapturedMagnitudes = null;
                r.CapturedValues = null;
                records[i] = r;
            }
            int tagEvents = 0;

            var next = SceneLoader.LoadWorld(save, scene, clock, n => n == "Soldier" ? _config : null, n => n == "Camp", (id, gc) =>
            {
                gc.RegisterMagnitudeCalculation("MMC_Zone", new ZoneMMC());
                if (id == "a") gc.OwnedTags.OnTagChanged += (tag, _) => { if (tag.Id == gc.OwnedTags.Registry.Resolve("Zone.Z").Id) tagEvents++; };
            });
            _scenes.Add(next);

            var loaded = next.Instance("a");
            Assert.That(loaded.GetCurrentValue("Armor"), Is.EqualTo(armor).Within(1e-4f), "captured with the region's tag");
            Assert.That(loaded.OwnedTags.GetTagCount("Zone.Z"), Is.EqualTo(1), "the tag is the region's one grant");
            Assert.That(tagEvents, Is.EqualTo(1), "only the commit's membership raises the tag");
        }

        // #114: an effect applied with its owner as explicit source reads the controller that replaces it.
        [Test]
        public void ASelfSourcedEffectReadsItsReplacementAfterALoad()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var a = scene.Instance("a");
            a.RegisterMagnitudeCalculation("MMC_Strength", new SourceStrengthMMC());
            a.ApplyEffect(Reads("Warded", "Armor", new MagnitudeDefinition { Type = MagnitudeType.CustomCalculation, CalculatorClass = "MMC_Strength" }), 1, a);
            float armor = a.GetCurrentValue("Armor");
            var save = scene.CaptureWorld();

            var next = SceneLoader.LoadWorld(save, scene, clock, n => n == "Soldier" ? _config : null, n => n == "Camp",
                (id, gc) => gc.RegisterMagnitudeCalculation("MMC_Strength", new SourceStrengthMMC()));
            _scenes.Add(next);

            Assert.That(next.Instance("a").GetCurrentValue("Armor"), Is.EqualTo(armor).Within(1e-4f));
        }

        // #114: a controller destroyed before the load leaves the provider and the regions too.
        [Test]
        public void ALoadUnregistersAControllerDestroyedBeforeIt()
        {
            var clock = new UgasWorld();
            var provider = new SimpleSpatialProvider();
            var world = new UgasSpatialWorld(provider);
            var scene = Setup(clock, world, new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Zone("Z", "Zone.Z"), Origin = Vector3.zero } });
            world.Tick();
            var a = scene.Instance("a");
            var zone = scene.Regions[0];
            Assert.That(zone.Occupants, Does.Contain(a));
            var save = scene.CaptureWorld();
            Object.DestroyImmediate(a.gameObject);

            Load(save, scene, clock);

            foreach (var gc in provider.Anchors) Assert.That(ReferenceEquals(gc, a), Is.False, "the destroyed anchor is unregistered");
            foreach (var gc in zone.Occupants) Assert.That(ReferenceEquals(gc, a), Is.False, "the destroyed member left the region");
        }

        // #114: a capture refused for a region transition closes no instant.
        [Test]
        public void ACaptureRefusedDuringARegionEntryRunsNothing()
        {
            var clock = new UgasWorld();
            var world = new UgasSpatialWorld();
            var scene = Setup(clock, world, new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Zone("Z", "Zone.Z"), Origin = Vector3.zero } });
            var a = scene.Instance("a");
            var b = scene.Instance("b");
            a.transform.position = new Vector3(100, 0, 0);
            world.Tick();
            Assert.That(a.OwnedTags.HasTag("Zone.Z"), Is.False);
            a.transform.position = new Vector3(1, 0, 0);
            var flash = New<GameplayEffectDefinition>(); // due within this instant
            flash.Populate("Flash", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(1e-16f), default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), new List<string> { "State.Flash" }, null, null);
            Exception refused = null;
            bool flashed = false, tried = false;
            a.OwnedTags.OnTagChanged += (_, present) =>
            {
                if (tried || !present || !a.OwnedTags.HasTag("Zone.Z")) return;
                tried = true;
                b.ApplyEffect(flash);
                bool before = b.OwnedTags.HasTag("State.Flash");
                try { scene.CaptureWorld(); }
                catch (Exception x) { refused = x; }
                flashed = before && b.OwnedTags.HasTag("State.Flash");
            };

            world.Tick();

            Assert.That(tried, Is.True);
            Assert.That(refused, Is.Not.Null, "a capture during a region entry is refused");
            Assert.That(flashed, Is.True, "the refused capture did not close the instant");
        }
        // #385: a direct Base Value write leaves the Current Value to the next recalculation; a capture brings it up to date.
        private static AttributeState Health(GCSnapshot s) => s.Attributes.Find(x => x.Name == "Health");

        private static string Values(WorldSave save)
        {
            var parts = new List<string>();
            foreach (var i in save.Instances)
                foreach (var x in i.Snapshot.Attributes) parts.Add($"{i.InstanceId}.{x.Name}={x.BaseValue}/{x.CurrentValue}");
            return string.Join(",", parts);
        }

        [Test]
        public void ACaptureRightAfterABaseValueWriteRoundTrips()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            scene.Instance("a").SetBaseValue("Health", 40f);

            var save = scene.CaptureWorld();
            var h = Health(save.Instances.Find(i => i.InstanceId == "a").Snapshot);
            Assert.That(h.BaseValue, Is.EqualTo(40f));
            Assert.That(h.CurrentValue, Is.EqualTo(40f));

            var next = Load(save, scene, clock);
            Assert.That(next.Instance("a").GetCurrentValue("Health"), Is.EqualTo(40f));
            Assert.That(Values(next.CaptureWorld()), Is.EqualTo(Values(save)), "capture, load, capture gives the same values");
        }

        [Test]
        public void ACaptureRightAfterABaseValueWriteUnderAModifierRoundTrips()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var a = scene.Instance("a");
            a.ApplyEffect(_buff);
            a.SetBaseValue("Health", 40f);

            var save = scene.CaptureWorld();
            var h = Health(save.Instances.Find(i => i.InstanceId == "a").Snapshot);
            Assert.That(h.CurrentValue, Is.EqualTo(45f));

            var next = Load(save, scene, clock);
            Assert.That(next.Instance("a").GetCurrentValue("Health"), Is.EqualTo(45f));
            Assert.That(Values(next.CaptureWorld()), Is.EqualTo(Values(save)));
        }

        [Test]
        public void ASnapshotRightAfterABaseValueWriteRoundTrips()
        {
            var clock = new UgasWorld();
            var scene = Setup(clock, new UgasSpatialWorld());
            var a = scene.Instance("a");
            a.ApplyEffect(_buff);
            a.AddToBaseValue("Health", -20f);
            float expected = a.GetBaseValue("Health") + 5f;

            var snapshot = a.CaptureSnapshot();
            Assert.That(Health(snapshot).CurrentValue, Is.EqualTo(expected));
            Assert.DoesNotThrow(() => a.RestoreSnapshot(snapshot));
            Assert.That(a.GetCurrentValue("Health"), Is.EqualTo(expected));
        }
    }
}
