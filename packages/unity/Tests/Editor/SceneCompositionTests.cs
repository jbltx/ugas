using System.Collections.Generic;
using System.Linq;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Scene;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Scene composition (SPEC §18.5): a scene that <c>extends</c> parent scenes loads the additive union of their
    /// placements, regions and spawn points, parents first in listed order, then the scene (jbltx/ugas #377).
    /// </summary>
    [TestFixture]
    public class SceneCompositionTests
    {
        private readonly List<Object> _spawned = new List<Object>();
        private readonly List<Object> _imported = new List<Object>();
        private readonly List<LoadedScene> _scenes = new List<LoadedScene>();
        private GameplayControllerConfig _config;

        [SetUp]
        public void SetUp()
        {
            var set = New<AttributeSetDefinition>();
            SpecEntityMapper.PopulateAttributeSet(set,
                (Jbltx.Ugas.Editor.Yaml.YamlMapping)Jbltx.Ugas.Editor.Yaml.YamlParser.Parse(SpecData.Read("rpg_attribute_set.yaml.txt")));
            _config = New<GameplayControllerConfig>();
            _config.SetAttributeSets(new List<AttributeSetDefinition> { set });
            _config.Populate(new List<string>(), new List<GameplayControllerConfig.StartingAttribute>(), ControllerReplication.Mixed, "Soldier");
        }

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
            foreach (var o in _imported) if (o != null) UgasSpecImporter.DestroyBuilt(o);
            _imported.Clear();
        }

        private T New<T>() where T : ScriptableObject
        {
            var so = ScriptableObject.CreateInstance<T>();
            _spawned.Add(so);
            return so;
        }

        private RegionDefinition Zone(string name)
        {
            var d = New<RegionDefinition>();
            d.Populate(name, RegionShape.Sphere, 5f, new List<string> { "Zone." + name });
            return d;
        }

        // A scene with one placement, one region and one spawn point, each named after the scene.
        private SceneDefinition Scene(string name, params SceneDefinition[] parents)
        {
            var s = New<SceneDefinition>();
            s.Populate(name,
                new List<ScenePlacement> { new ScenePlacement { Controller = _config, InstanceId = name + "_gc", Position = Vector3.zero } },
                new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Zone(name + "Zone"), Origin = Vector3.zero } },
                new List<SceneSpawnPoint> { new SceneSpawnPoint { Name = name + "_spawn" } });
            s.SetExtends(parents.ToList());
            return s;
        }

        private LoadedScene Load(SceneDefinition scene, UgasSpatialWorld world = null, UgasWorld clock = null)
        {
            var loaded = SceneLoader.Load(scene, world ?? new UgasSpatialWorld(), null, (p, gc) => clock?.Add(gc));
            _scenes.Add(loaded);
            return loaded;
        }

        private static string[] Ids(LoadedScene s) => s.Instances.Select(gc => gc.name).ToArray();
        private static string[] RegionNames(LoadedScene s) => s.Regions.Select(r => r.Definition.RegionName).ToArray();

        private static void AssertRefused(SceneDefinition scene, UgasSpatialWorld world, string fragment)
        {
            LogAssert.Expect(LogType.Error, new System.Text.RegularExpressions.Regex(System.Text.RegularExpressions.Regex.Escape(fragment)));
            var e = Assert.Throws<UgasException>(() => SceneLoader.Load(scene, world));
            StringAssert.Contains(fragment, e.Message);
            Assert.That(world.Regions, Is.Empty, "a refused scene instantiates no region");
        }

        [Test]
        public void AChildLoadsItsParentFirst()
        {
            var child = Scene("Child", Scene("Base"));
            var loaded = Load(child);
            Assert.That(Ids(loaded), Is.EqualTo(new[] { "Base_gc", "Child_gc" }));
            Assert.That(RegionNames(loaded), Is.EqualTo(new[] { "BaseZone", "ChildZone" }));
            Assert.That(loaded.SpawnPoint("Base_spawn"), Is.Not.Null);
            Assert.That(loaded.SpawnPoint("Child_spawn"), Is.Not.Null);
            Assert.That(loaded.Instance("Base_gc").OwnedTags.HasTag("Zone.ChildZone"), Is.True, "a parent's instance is in the child's region");
        }

        [Test]
        public void TwoParentsLoadInListedOrder()
        {
            var loaded = Load(Scene("Child", Scene("A"), Scene("B")));
            Assert.That(Ids(loaded), Is.EqualTo(new[] { "A_gc", "B_gc", "Child_gc" }));
            Assert.That(RegionNames(loaded), Is.EqualTo(new[] { "AZone", "BZone", "ChildZone" }));
        }

        [Test]
        public void AGrandparentLoadsFirst()
        {
            var loaded = Load(Scene("Child", Scene("Parent", Scene("Grand"))));
            Assert.That(Ids(loaded), Is.EqualTo(new[] { "Grand_gc", "Parent_gc", "Child_gc" }));
            Assert.That(loaded.SpawnPoint("Grand_spawn"), Is.Not.Null);
        }

        [Test]
        public void AParentReachedByTwoPathsIsReported()
        {
            var shared = Scene("Shared");
            var child = Scene("Child", Scene("A", shared), Scene("B", shared));
            AssertRefused(child, new UgasSpatialWorld(), "'Shared' is composed twice");
        }

        [Test]
        public void ADuplicateInstanceIdAcrossComposedScenesIsReported()
        {
            var parent = Scene("Base");
            var child = Scene("Child", parent);
            child.Placements[0].InstanceId = "Base_gc";
            AssertRefused(child, new UgasSpatialWorld(), "both use InstanceId 'Base_gc'");
        }

        [Test]
        public void ADuplicateRegionNameAcrossComposedScenesIsReported()
        {
            var parent = Scene("Base");
            var child = New<SceneDefinition>();
            child.Populate("Child", new List<ScenePlacement>(),
                new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Zone("BaseZone") } }, new List<SceneSpawnPoint>());
            child.SetExtends(new List<SceneDefinition> { parent });
            AssertRefused(child, new UgasSpatialWorld(), "both use Name 'BaseZone'");
        }

        [Test]
        public void SpawnPointsSharingANameAreAllRegisteredInMergeOrder()
        {
            var parent = Scene("Base");
            var child = New<SceneDefinition>();
            var own = new SceneSpawnPoint { Name = "Base_spawn" };
            var ownTwin = new SceneSpawnPoint { Name = "Base_spawn" };
            child.Populate("Child", new List<ScenePlacement>(), new List<SceneRegionPlacement>(),
                new List<SceneSpawnPoint> { own, ownTwin });
            child.SetExtends(new List<SceneDefinition> { parent });
            var loaded = Load(child);
            Assert.That(loaded.SpawnPoints, Is.EqualTo(new[] { parent.SpawnPoints[0], own, ownTwin }));
            Assert.That(loaded.SpawnPoint("Base_spawn"), Is.SameAs(parent.SpawnPoints[0]));
        }

        [Test]
        public void ACycleIsReported()
        {
            var a = Scene("A");
            var b = Scene("B", a);
            a.SetExtends(new List<SceneDefinition> { b });
            AssertRefused(a, new UgasSpatialWorld(), "form a cycle");
        }

        [Test]
        public void AnUnboundParentIsReported()
        {
            var child = Scene("Child");
            child.SetExtends(new List<string> { "Missing" });
            var world = new UgasSpatialWorld();
            AssertRefused(child, world, "extends 'Missing', which names no available scene");
            Assert.That(child.BindNames(null, null, n => null), Is.EqualTo(new[] { "Missing" }));
        }

        [Test]
        public void UnloadRemovesEverythingTheComposedLoadCreated()
        {
            var world = new UgasSpatialWorld();
            var loaded = Load(Scene("Child", Scene("Base")), world);
            var gcs = loaded.Instances.ToList();
            loaded.Unload();
            Assert.That(gcs.All(gc => gc == null || gc.IsDestroyed), Is.True);
            Assert.That(world.Regions, Is.Empty);
            Assert.That(loaded.SpawnPoint("Base_spawn"), Is.Null);
        }

        [Test]
        public void AWorldSaveOfAComposedSceneRoundTrips()
        {
            var clock = new UgasWorld();
            var loaded = Load(Scene("Child", Scene("Base")), new UgasSpatialWorld(), clock);
            var before = loaded.Instance("Base_gc");
            var save = loaded.CaptureWorld();
            Assert.That(save.Instances.Select(i => i.InstanceId), Is.EqualTo(new[] { "Base_gc", "Child_gc" }));

            var next = SceneLoader.LoadWorld(save, loaded, clock, n => n == "Soldier" ? _config : null);
            _scenes.Remove(loaded);
            _scenes.Add(next);
            Assert.That(next.Instance("Base_gc"), Is.Not.Null.And.Not.SameAs(before), "the parent's placement is restored from the save");
            Assert.That(next.Instance("Child_gc"), Is.Not.Null);
            Assert.That(next.SpawnPoint("Base_spawn"), Is.Not.Null, "the parent's spawn points stay registered");
            Assert.That(next.CaptureWorld().Instances.Select(i => i.InstanceId), Is.EqualTo(new[] { "Base_gc", "Child_gc" }));
        }

        [Test]
        public void ImportBindsAParentOfTheSameFile()
        {
            const string text = @"kind: Scene
name: Base
placements: []
regions:
  - name: Lava
    shape: Sphere
    origin: [0, 0, 0]
    radius: 4
    grantedTags: [Zone.Lava]
spawnPoints:
  - name: BaseSpawn
    position: [0, 0, 0]
---
kind: Scene
name: Overlay
extends: [Base]
placements: []
spawnPoints:
  - name: OverlaySpawn
    position: [1, 0, 0]
";
            var entities = UgasSpecImporter.BuildAll(text, "scenes.ugasentity", out var errors);
            _imported.AddRange(entities);
            Assert.That(errors, Is.Empty);
            var scenes = entities.OfType<SceneDefinition>().ToList();
            var overlay = scenes.Single(s => s.SceneName == "Overlay");
            Assert.That(overlay.Parents[0], Is.SameAs(scenes.Single(s => s.SceneName == "Base")));
            var loaded = Load(overlay);
            Assert.That(RegionNames(loaded), Is.EqualTo(new[] { "Lava" }));
            Assert.That(loaded.SpawnPoint("BaseSpawn"), Is.Not.Null);
            Assert.That(loaded.SpawnPoint("OverlaySpawn"), Is.Not.Null);
        }
    }
}
