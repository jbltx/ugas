using System.Collections.Generic;
using System.Linq;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Editor.Yaml;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Scene;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// The importer builds a scene document (§18, jbltx/ugas #359) into a <see cref="SceneDefinition"/>: its
    /// placements, regions and spawn points, with the controllers and effects of the same file bound by name.
    /// </summary>
    [TestFixture]
    public class SceneImportTests
    {
        private readonly List<Object> _spawned = new List<Object>();
        private LoadedScene _loaded;

        [TearDown]
        public void TearDown()
        {
            if (_loaded != null)
            {
                var left = new List<UgasController>(_loaded.Instances);
                _loaded.Unload();
                foreach (var gc in left) if (gc != null) Object.DestroyImmediate(gc.gameObject);
                _loaded = null;
            }
            foreach (var o in _spawned) if (o != null) UgasSpecImporter.DestroyBuilt(o);
            _spawned.Clear();
        }

        private List<Object> Import(string text, out List<string> errors)
        {
            var entities = UgasSpecImporter.BuildAll(text, "scene.ugasentity", out errors);
            _spawned.AddRange(entities);
            return entities;
        }

        private SceneDefinition ImportScene(string text)
        {
            var entities = Import(text, out var errors);
            Assert.That(errors, Is.Empty);
            return entities.OfType<SceneDefinition>().Single();
        }

        private const string Arena = @"kind: Scene
name: Arena
placements:
  - controller: GC_Goblin
    instanceId: goblin_1
    playerIndex: 0
    position: [1, 2, 3]
    rotation: [0, 0, 0, 1]
    team: Red
    startupTags: [Role.Elite]
    startupEffects:
      - effectClass: GE_Armor
        level: 2
    attributeOverrides:
      Health: 40
  - controller: GC_Goblin
    instanceId: goblin_2
    enabled: false
regions:
  - name: LavaPit
    shape: Sphere
    origin: [0, 0, 10]
    radius: 4
    filter:
      excludeTags: [State.Immune.Fire]
    appliedEffects: [GE_Burning]
    grantedTags: [Zone.Hazard.Fire]
spawnPoints:
  - name: Respawn
    position: [5, 0, 5]
    tags: [Spawn.Team.Red]
";

        [Test]
        public void Detect_KnowsASceneByKindSchemaOrPlacements()
        {
            Assert.That(SpecEntityMapper.Detect((YamlMapping)YamlParser.Parse("kind: Scene\nname: A\n")), Is.EqualTo(SpecEntityKind.Scene));
            Assert.That(SpecEntityMapper.Detect((YamlMapping)YamlParser.Parse(
                "$schema: https://ugas.jbltx.com/x/schemas/scene.json\nname: A\n")), Is.EqualTo(SpecEntityKind.Scene));
            Assert.That(SpecEntityMapper.Detect((YamlMapping)YamlParser.Parse("name: A\nplacements: []\n")), Is.EqualTo(SpecEntityKind.Scene));
        }

        [Test]
        public void Scene_ImportsPlacementsRegionsAndSpawnPoints()
        {
            var scene = ImportScene(Arena);
            Assert.That(scene.SceneName, Is.EqualTo("Arena"));
            Assert.That(scene.name, Is.EqualTo("Arena"));
            Assert.That(scene.Placements.Count, Is.EqualTo(2));

            var p = scene.Placements[0];
            Assert.That(p.ControllerName, Is.EqualTo("GC_Goblin"));
            Assert.That(p.Controller, Is.Null, "GC_Goblin is defined in another file: it stays a name");
            Assert.That(p.InstanceId, Is.EqualTo("goblin_1"));
            Assert.That(p.PlayerIndex, Is.EqualTo(0));
            Assert.That(p.HasPosition, Is.True);
            Assert.That(p.Position, Is.EqualTo(new Vector3(1, 2, 3)));
            Assert.That(p.EulerRotation, Is.EqualTo(Vector3.zero));
            Assert.That(p.Team, Is.EqualTo("Red"));
            Assert.That(p.StartupTags, Is.EqualTo(new[] { "Role.Elite" }));
            Assert.That(p.StartupEffectNames, Is.EqualTo(new[] { "GE_Armor" }));
            Assert.That(p.StartupEffectLevel(0), Is.EqualTo(2));
            Assert.That(p.AttributeOverrides.Single().Attribute, Is.EqualTo("Health"));
            Assert.That(p.AttributeOverrides.Single().BaseValue, Is.EqualTo(40f));
            Assert.That(p.Enabled, Is.True);

            var q = scene.Placements[1];
            Assert.That(q.Enabled, Is.False);
            Assert.That(q.HasPosition, Is.False, "no position: a non-spatial controller (§18.2 rule 2)");
            Assert.That(q.HasPlayerIndex, Is.False);

            var r = scene.Regions.Single();
            Assert.That(r.Origin, Is.EqualTo(new Vector3(0, 0, 10)));
            Assert.That(r.Region.RegionName, Is.EqualTo("LavaPit"));
            Assert.That(r.Region.Shape, Is.EqualTo(RegionShape.Sphere));
            Assert.That(r.Region.Radius, Is.EqualTo(4f));
            Assert.That(r.Region.ExcludeTags, Is.EqualTo(new[] { "State.Immune.Fire" }));
            Assert.That(r.Region.AppliedEffectNames, Is.EqualTo(new[] { "GE_Burning" }));
            Assert.That(r.Region.GrantedTags, Is.EqualTo(new[] { "Zone.Hazard.Fire" }));

            var s = scene.SpawnPoints.Single();
            Assert.That(s.Name, Is.EqualTo("Respawn"));
            Assert.That(s.Position, Is.EqualTo(new Vector3(5, 0, 5)));
            Assert.That(s.Tags, Is.EqualTo(new[] { "Spawn.Team.Red" }));
        }

        [Test]
        public void ShortForms_AreReadAsTheirLongForms()
        {
            var scene = ImportScene(@"name: Meadow
placements:
  - controller: GC_Slime
    startupEffects:
      - GE_Passive_Regen
      - effectClass: GE_Slime_Armor
        level: 2
    attributeOverrides:
      Vitals.Health: 40
");
            var p = scene.Placements.Single();
            Assert.That(p.StartupEffectNames, Is.EqualTo(new[] { "GE_Passive_Regen", "GE_Slime_Armor" }));
            Assert.That(p.StartupEffectLevel(0), Is.EqualTo(1));
            Assert.That(p.StartupEffectLevel(1), Is.EqualTo(2));
            Assert.That(p.AttributeOverrides.Single().Attribute, Is.EqualTo("Health"));
        }

        [Test]
        public void NamesDefinedInTheSameFile_AreBound()
        {
            var entities = Import(@"name: GE_Burning
durationPolicy: Infinite
---
name: GC_Goblin
attributeSets:
  - name: Vitals
    attributes:
      - name: Health
        baseValue: 100
---
" + Arena, out var errors);
            Assert.That(errors, Is.Empty);
            var scene = entities.OfType<SceneDefinition>().Single();
            var config = entities.OfType<GameplayControllerConfig>().Single();
            var burning = entities.OfType<GameplayEffectDefinition>().Single();
            Assert.That(scene.Placements[0].Controller, Is.SameAs(config));
            Assert.That(scene.Placements[1].Controller, Is.SameAs(config));
            Assert.That(scene.Regions[0].Region.AppliedEffects.Single(), Is.SameAs(burning));
            Assert.That(scene.Placements[0].StartupEffects.Single(), Is.Null, "GE_Armor is not in the file");

            var armor = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(armor);
            var unresolved = scene.BindNames(_ => null, n => n == "GE_Armor" ? armor : null);
            Assert.That(unresolved, Is.Empty);
            Assert.That(scene.Placements[0].StartupEffects.Single(), Is.SameAs(armor));
        }

        [Test]
        public void BindNames_ReturnsTheNamesItCannotResolve()
        {
            var scene = ImportScene(Arena);
            Assert.That(scene.BindNames(_ => null, _ => null), Is.EqualTo(new[] { "GC_Goblin", "GE_Armor", "GC_Goblin", "GE_Burning" }));
        }

        [TestCase("name: A\nplacements:\n  - controller: C\n    team: \"\"\n", "team")]
        [TestCase("name: A\nplacements:\n  - controller: C\n    playerIndex: -1\n", "playerIndex")]
        [TestCase("name: A\nplacements:\n  - controller: C\n    rotation: [0, 90, 0]\n", "rotation")]
        [TestCase("name: A\nplacements:\n  - controller: C\n    instanceId: x\n  - controller: C\n    instanceId: x\n", "instanceId")]
        [TestCase("name: A\nplacements: []\nregions:\n  - name: R\n    shape: Box\n    origin: [0, 0, 0]\n    grantedTags: [Zone.A]\n", "halfExtents")]
        [TestCase("name: A\nplacements: []\nregions:\n  - name: R\n    shape: Sphere\n    origin: [0, 0, 0]\n    radius: 1\n", "neither")]
        [TestCase("name: A\nplacements: []\nregions:\n  - name: R\n    shape: Sphere\n    origin: [0, 0, 0]\n    radius: 1\n    filter:\n      affiliation: Hostile\n    grantedTags: [Zone.A]\n", "affiliation")]
        [TestCase("name: A\nplacements: []\nspawnPoints:\n  - name: S\n", "position")]
        [TestCase("kind: Scene\nname: A\n", "placements")]
        public void SchemaRefusals_AreReported(string text, string mentioned)
        {
            var entities = Import(text, out var errors);
            Assert.That(entities, Is.Empty);
            Assert.That(errors.Count, Is.EqualTo(1));
            Assert.That(errors[0], Does.Contain(mentioned));
        }

        [Test]
        public void ImportedScene_LoadsItsPlacementsAsLiveControllers()
        {
            var entities = Import(@"name: Vitals
attributes:
  - name: Health
    defaultBaseValue: 100
---
name: GC_Goblin
attributeSets:
  - Vitals
---
name: GE_Armor
durationPolicy: Infinite
grantedTags: [State.Armored]
---
name: GE_Burning
durationPolicy: Infinite
---
" + Arena, out var errors);
            Assert.That(errors, Is.Empty);
            var scene = entities.OfType<SceneDefinition>().Single();
            // The importer does not bind a controller's attribute sets; the test does.
            entities.OfType<GameplayControllerConfig>().Single()
                .SetAttributeSets(new List<AttributeSetDefinition> { entities.OfType<AttributeSetDefinition>().Single() });

            _loaded = SceneLoader.Load(scene, new UgasSpatialWorld());
            Assert.That(_loaded.Instances.Count, Is.EqualTo(1), "the disabled placement is not instantiated");
            var gc = _loaded.Instance("goblin_1");
            Assert.That(gc, Is.Not.Null);
            Assert.That(gc.transform.position, Is.EqualTo(new Vector3(1, 2, 3)));
            Assert.That(gc.Team, Is.EqualTo("Red"));
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(40f));
            Assert.That(gc.OwnedTags.HasTag("Role.Elite"), Is.True);
            Assert.That(gc.OwnedTags.HasTag("State.Armored"), Is.True);
        }
    }
}
