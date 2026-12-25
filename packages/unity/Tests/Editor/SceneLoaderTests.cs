using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Scene;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Conformance for scene composition (SPEC §18) via <see cref="SceneLoader"/>: loading a
    /// SceneDefinition spawns each placement at its pose from its controller config, applies startup
    /// state (attribute overrides → tags), registers regions before placements so occupants receive
    /// their zone tags on the first tick, and exposes instances + spawn points by name.
    /// </summary>
    [TestFixture]
    public class SceneLoaderTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private AttributeSetDefinition RpgSet()
        {
            var so = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(so);
            SpecEntityMapper.PopulateAttributeSet(so,
                (Jbltx.Ugas.Editor.Yaml.YamlMapping)Jbltx.Ugas.Editor.Yaml.YamlParser.Parse(SpecData.Read("rpg_attribute_set.yaml.txt")));
            return so;
        }

        private GameplayControllerConfig Config(string name, AttributeSetDefinition set)
        {
            var cfg = ScriptableObject.CreateInstance<GameplayControllerConfig>();
            _spawned.Add(cfg);
            cfg.SetAttributeSets(new List<AttributeSetDefinition> { set });
            cfg.Populate(new List<string>(), new List<GameplayControllerConfig.StartingAttribute>(), ControllerReplication.Mixed, name);
            return cfg;
        }

        [Test]
        public void Load_ConfigurationStartupAreaEffect_FindsItsOwnAnchor()
        {
            // §18.2 rule 2 / §17.3 rule 8: a placement with a Position is an anchor before any of its startup effects,
            // the configuration's included, so a configuration startup area effect is made and finds it.
            var nova = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(nova);
            nova.Populate("Nova", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-10f) },
                },
                null, null, null);
            nova.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(3f), Affiliation = Affiliation.Any });

            var cfg = Config("Bomb", RpgSet());
            cfg.SetStartupEffects(new List<StartupEffectConfig>
            {
                new StartupEffectConfig { Effect = nova, Level = 1 },
            });
            var scene = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(scene);
            scene.Populate("Field",
                new List<ScenePlacement>
                {
                    new ScenePlacement
                    {
                        Controller = cfg, InstanceId = "bomb", Position = Vector3.zero,
                        AttributeOverrides = new List<AttributeOverride>
                        {
                            new AttributeOverride { Attribute = "MaxHealth", BaseValue = 100f },
                            new AttributeOverride { Attribute = "Health", BaseValue = 100f },
                        },
                    },
                },
                new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());

            var loaded = SceneLoader.Load(scene, new UgasSpatialWorld());
            foreach (var gc in loaded.Instances) _spawned.Add(gc.gameObject);

            Assert.That(loaded.Instance("bomb").GetBaseValue("Health"), Is.EqualTo(90f));
        }

        [Test]
        public void Load_StartupAreaEffect_WithGridProvider_FindsItsOwnAnchor()
        {
            // A grid provider's index is refreshed when a placement registers, so the query sees it (§17.6).
            // §18.2 rule 2 / §17.3 rule 8: a placement with a Position is an anchor before any of its startup effects,
            // the configuration's included, so a configuration startup area effect is made and finds it.
            var nova = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(nova);
            nova.Populate("Nova", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-10f) },
                },
                null, null, null);
            nova.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(3f), Affiliation = Affiliation.Any });

            var cfg = Config("Bomb", RpgSet());
            cfg.SetStartupEffects(new List<StartupEffectConfig>
            {
                new StartupEffectConfig { Effect = nova, Level = 1 },
            });
            var scene = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(scene);
            scene.Populate("Field",
                new List<ScenePlacement>
                {
                    new ScenePlacement
                    {
                        Controller = cfg, InstanceId = "bomb", Position = Vector3.zero,
                        AttributeOverrides = new List<AttributeOverride>
                        {
                            new AttributeOverride { Attribute = "MaxHealth", BaseValue = 100f },
                            new AttributeOverride { Attribute = "Health", BaseValue = 100f },
                        },
                    },
                },
                new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());

            var loaded = SceneLoader.Load(scene, new UgasSpatialWorld(new GridSpatialProvider()));
            foreach (var gc in loaded.Instances) _spawned.Add(gc.gameObject);

            Assert.That(loaded.Instance("bomb").GetBaseValue("Health"), Is.EqualTo(90f));
        }

        [Test]
        public void Load_SpawnsPlacements_AppliesStartupState_ActivatesRegions()
        {
            var rpg = RpgSet();
            var playerConfig = Config("Player", rpg);
            var enemyConfig = Config("Enemy", rpg);

            var hazard = ScriptableObject.CreateInstance<RegionDefinition>();
            _spawned.Add(hazard);
            hazard.Populate("LavaPit", RegionShape.Sphere, 5f, new List<string> { "Zone.Hazard.Fire" });

            var scene = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(scene);
            scene.Populate("Arena",
                new List<ScenePlacement>
                {
                    new ScenePlacement { Controller = playerConfig, InstanceId = "player-1", Position = Vector3.zero, StartupTags = new List<string> { "Faction.Player" } },
                    new ScenePlacement
                    {
                        Controller = enemyConfig, InstanceId = "enemy-1", Position = new Vector3(3, 0, 0),
                        StartupTags = new List<string> { "Faction.Enemy" },
                        AttributeOverrides = new List<AttributeOverride> { new AttributeOverride { Attribute = "Health", BaseValue = 60f } },
                    },
                },
                new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = hazard, Origin = Vector3.zero } },
                new List<SceneSpawnPoint> { new SceneSpawnPoint { Name = "Respawn", Position = new Vector3(0, 0, -8) } });

            var world = new UgasSpatialWorld();
            var loaded = SceneLoader.Load(scene, world);
            foreach (var gc in loaded.Instances) _spawned.Add(gc.gameObject); // register for teardown

            var player = loaded.Instance("player-1");
            var enemy = loaded.Instance("enemy-1");
            Assert.That(player, Is.Not.Null);
            Assert.That(enemy, Is.Not.Null);

            Assert.That(player.transform.position, Is.EqualTo(Vector3.zero));
            Assert.That(enemy.transform.position, Is.EqualTo(new Vector3(3, 0, 0)));
            Assert.That(player.OwnedTags.HasTag("Faction.Player"), Is.True);
            Assert.That(enemy.OwnedTags.HasTag("Faction.Enemy"), Is.True);
            Assert.That(enemy.GetBaseValue("Health"), Is.EqualTo(60f).Within(1e-4f), "attribute override applied after config defaults");
            Assert.That(loaded.SpawnPoint("Respawn"), Is.Not.Null);

            // Regions loaded before placements → one tick grants the hazard tag to both occupants (§18.3).
            world.Tick();
            Assert.That(player.OwnedTags.HasTag("Zone.Hazard.Fire"), Is.True);
            Assert.That(enemy.OwnedTags.HasTag("Zone.Hazard.Fire"), Is.True);
        }

        [Test]
        public void Unload_DespawnsInstances_InEditMode_WithoutThrowing()
        {
            var rpg = RpgSet();
            var cfg = Config("Unit", rpg);

            var scene = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(scene);
            scene.Populate("TearDownArena",
                new List<ScenePlacement> { new ScenePlacement { Controller = cfg, InstanceId = "u1", Position = Vector3.zero } },
                new List<SceneRegionPlacement>(),
                new List<SceneSpawnPoint>());

            var world = new UgasSpatialWorld();
            var loaded = SceneLoader.Load(scene, world);
            var unit = loaded.Instance("u1");
            Assert.That(unit, Is.Not.Null, "instance spawned");

            // Regression: Unload used Object.Destroy, which is deferred and throws off the play loop, so a
            // §18 scene couldn't be torn down in EditMode (the harness's own eval substrate).
            Assert.DoesNotThrow(() => loaded.Unload(), "Unload must not throw in EditMode");
            Assert.That(unit == null, Is.True, "the spawned GameObject was destroyed on unload");
        }

        [Test]
        public void Unload_DestroysThePlacementsGameObject_WhenItsCleanupThrows()
        {
            // Issue 135: a callback that throws during the §4.3 cleanup still leaves no GameObject of the placement behind.
            var cfg = Config("Unit", RpgSet());
            var scene = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(scene);
            scene.Populate("ThrowingArena",
                new List<ScenePlacement> { new ScenePlacement { Controller = cfg, InstanceId = "u1", Position = Vector3.zero } },
                new List<SceneRegionPlacement>(),
                new List<SceneSpawnPoint>());
            var loaded = SceneLoader.Load(scene, new UgasSpatialWorld());
            var unit = loaded.Instance("u1");
            unit.GrantTag("State.Marked");
            unit.OwnedTags.OnTagChanged += (tag, present) => { if (!present) throw new System.InvalidOperationException("cleanup boom"); };

            Assert.Throws<System.InvalidOperationException>(() => loaded.Unload());
            Assert.That(unit == null, Is.True, "the placement's GameObject is destroyed even though its cleanup threw");
        }

        [Test]
        public void Load_OverrideOnUnregisteredAttribute_ReportsAndLeavesNothing()
        {
            // §18.2 rule 4: the scene is invalid; it is reported on load and no Attribute is created.
            var cfg = Config("Unit", RpgSet());
            var scene = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(scene);
            scene.Populate("BadArena",
                new List<ScenePlacement>
                {
                    new ScenePlacement { Controller = cfg, InstanceId = "ok", Position = Vector3.zero },
                    new ScenePlacement
                    {
                        Controller = cfg, InstanceId = "bad", Position = Vector3.zero,
                        AttributeOverrides = new List<AttributeOverride> { new AttributeOverride { Attribute = "NotAnAttribute", BaseValue = 1f } },
                    },
                },
                new List<SceneRegionPlacement>(),
                new List<SceneSpawnPoint>());

            var world = new UgasSpatialWorld();
            UnityEngine.TestTools.LogAssert.Expect(LogType.Error, new System.Text.RegularExpressions.Regex("NotAnAttribute"));
            Assert.Throws<UgasException>(() => SceneLoader.Load(scene, world));
            Assert.That(Object.FindObjectsByType<UgasController>(FindObjectsSortMode.None), Is.Empty, "no instance left behind");
        }

        private RegionDefinition FireRegion()
        {
            var r = ScriptableObject.CreateInstance<RegionDefinition>();
            _spawned.Add(r);
            r.Populate("Fire", RegionShape.Sphere, 5f, new List<string> { "Zone.Hazard.Fire" });
            return r;
        }

        [Test]
        public void Load_WithGridProvider_IndexesEachPlacementWithoutRebuildingTheWorld_AndAStartupQuerySeesEarlierOnes()
        {
            // Review PR 124, P2: a full rebuild per placement is quadratic. Each anchor is indexed as it registers, so a
            // later placement's startup area effect still finds the placements created before it (§17.3 rule 8, §17.6).
            var nova = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(nova);
            nova.Populate("Nova", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-10f) },
                },
                null, null, null);
            nova.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(50f), Affiliation = Affiliation.Any });
            var set = RpgSet();
            var unit = Config("Unit", set);
            var bomb = Config("Bomb", set);
            bomb.SetStartupEffects(new List<StartupEffectConfig> { new StartupEffectConfig { Effect = nova, Level = 1 } });
            var hp = new List<AttributeOverride>
            {
                new AttributeOverride { Attribute = "MaxHealth", BaseValue = 100f },
                new AttributeOverride { Attribute = "Health", BaseValue = 100f },
            };
            var placements = new List<ScenePlacement>();
            for (int i = 0; i < 5; i++)
                placements.Add(new ScenePlacement { Controller = unit, InstanceId = "u" + i, Position = new Vector3(i * 15f, 0, 0), AttributeOverrides = hp });
            placements.Add(new ScenePlacement { Controller = bomb, InstanceId = "bomb", Position = Vector3.zero, AttributeOverrides = hp });
            var grid = new GridSpatialProvider();

            var loaded = SceneLoader.Load(Scene(placements), new UgasSpatialWorld(grid));
            foreach (var gc in loaded.Instances) _spawned.Add(gc.gameObject);

            Assert.That(grid.RebuildCount, Is.EqualTo(0), "no whole-index rebuild per placement");
            for (int i = 0; i < 4; i++) Assert.That(loaded.Instance("u" + i).GetBaseValue("Health"), Is.EqualTo(90f), "u" + i);
            Assert.That(loaded.Instance("u4").GetBaseValue("Health"), Is.EqualTo(100f), "u4 is out of range");
            Assert.That(loaded.Instance("bomb").GetBaseValue("Health"), Is.EqualTo(90f));
        }

        // A non-grid provider that only sees anchors after a Rebuild, like DotsSpatialProvider.
        private sealed class SnapshotProvider : ISpatialQueryProvider
        {
            private readonly List<UgasController> _registered = new List<UgasController>();
            private readonly SimpleSpatialProvider _index = new SimpleSpatialProvider();
            public int RebuildCount;
            public void Register(UgasController gc) { if (!_registered.Contains(gc)) _registered.Add(gc); }
            public void Unregister(UgasController gc) { _registered.Remove(gc); _index.Unregister(gc); }
            public void Rebuild() { RebuildCount++; foreach (var gc in _registered) _index.Register(gc); }
            public float Distance(Vector3 a, Vector3 b) => _index.Distance(a, b);
            public IReadOnlyList<UgasController> OverlapSphere(Vector3 c, float r, in SpatialFilter f) => _index.OverlapSphere(c, r, f);
            public IReadOnlyList<UgasController> OverlapCone(Vector3 o, Vector3 d, float r, float a, in SpatialFilter f) => _index.OverlapCone(o, d, r, a, f);
            public IReadOnlyList<UgasController> Nearest(Vector3 c, int n, in SpatialFilter f) => _index.Nearest(c, n, f);
        }

        [Test]
        public void Load_WithNonGridProvider_RebuildsOnlyWhenAStartupQueryNeedsIt_AndTheQuerySeesEarlierPlacements()
        {
            // Review PR 124, P2: a non-grid provider was rebuilt once per placement. It is now marked dirty and rebuilt
            // lazily before a load-time query, so a startup area effect still sees every placement created before it.
            var nova = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(nova);
            nova.Populate("Nova", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-10f) },
                },
                null, null, null);
            nova.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(50f), Affiliation = Affiliation.Any });
            var set = RpgSet();
            var unit = Config("Unit", set);
            var bomb = Config("Bomb", set);
            bomb.SetStartupEffects(new List<StartupEffectConfig> { new StartupEffectConfig { Effect = nova, Level = 1 } });
            var hp = new List<AttributeOverride>
            {
                new AttributeOverride { Attribute = "MaxHealth", BaseValue = 100f },
                new AttributeOverride { Attribute = "Health", BaseValue = 100f },
            };
            var placements = new List<ScenePlacement>();
            for (int i = 0; i < 20; i++)
                placements.Add(new ScenePlacement { Controller = unit, InstanceId = "u" + i, Position = new Vector3(i * 15f, 0, 0), AttributeOverrides = hp });
            placements.Add(new ScenePlacement { Controller = bomb, InstanceId = "bomb", Position = Vector3.zero, AttributeOverrides = hp });
            var provider = new SnapshotProvider();

            var loaded = SceneLoader.Load(Scene(placements), new UgasSpatialWorld(provider));
            foreach (var gc in loaded.Instances) _spawned.Add(gc.gameObject);

            Assert.That(provider.RebuildCount, Is.EqualTo(1), "one rebuild, for the bomb's startup query");
            for (int i = 0; i < 4; i++) Assert.That(loaded.Instance("u" + i).GetBaseValue("Health"), Is.EqualTo(90f), "u" + i);
            Assert.That(loaded.Instance("u4").GetBaseValue("Health"), Is.EqualTo(100f), "u4 is out of range");
            Assert.That(loaded.Instance("bomb").GetBaseValue("Health"), Is.EqualTo(90f));
            Assert.That(loaded.Instance("u0").SpatialProvider, Is.SameAs(provider), "controllers keep the world's provider");
        }

        [Test]
        public void Load_WhenOnCreatedBindsTheWorldsProvider_AStartupQueryStillSeesEarlierPlacements()
        {
            // Issue 127: a host binding world.Provider in onCreated skipped the lazy index, so the query saw a stale one.
            var nova = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(nova);
            nova.Populate("Nova", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-10f) },
                },
                null, null, null);
            nova.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(50f), Affiliation = Affiliation.Any });
            var set = RpgSet();
            var unit = Config("Unit", set);
            var bomb = Config("Bomb", set);
            bomb.SetStartupEffects(new List<StartupEffectConfig> { new StartupEffectConfig { Effect = nova, Level = 1 } });
            var hp = new List<AttributeOverride>
            {
                new AttributeOverride { Attribute = "MaxHealth", BaseValue = 100f },
                new AttributeOverride { Attribute = "Health", BaseValue = 100f },
            };
            var placements = new List<ScenePlacement>
            {
                new ScenePlacement { Controller = unit, InstanceId = "u0", Position = new Vector3(10f, 0, 0), AttributeOverrides = hp },
                new ScenePlacement { Controller = bomb, InstanceId = "bomb", Position = Vector3.zero, AttributeOverrides = hp },
            };
            var provider = new SnapshotProvider();
            var world = new UgasSpatialWorld(provider);

            var loaded = SceneLoader.Load(Scene(placements), world, null, (p, gc) => gc.SpatialProvider = world.Provider);
            foreach (var gc in loaded.Instances) _spawned.Add(gc.gameObject);

            Assert.That(loaded.Instance("u0").GetBaseValue("Health"), Is.EqualTo(90f));
            Assert.That(loaded.Instance("u0").SpatialProvider, Is.SameAs(provider));
        }

        private SceneDefinition Scene(List<ScenePlacement> placements, List<SceneRegionPlacement> regions = null)
        {
            var scene = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(scene);
            scene.Populate("Arena", placements, regions ?? new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());
            return scene;
        }

        [Test]
        public void Load_EvaluatesRegionsOnce_AndSkipsNonSpatialPlacements()
        {
            // §18.2 rule 2: no Position → non-spatial, never an occupant. §18.3: one evaluation at load.
            var cfg = Config("Unit", RpgSet());
            var scene = Scene(new List<ScenePlacement>
                {
                    new ScenePlacement { Controller = cfg, InstanceId = "anchored", Position = Vector3.zero },
                    new ScenePlacement { Controller = cfg, InstanceId = "logic", HasPosition = false },
                },
                new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = FireRegion(), Origin = Vector3.zero } });
            var loaded = SceneLoader.Load(scene, new UgasSpatialWorld());
            Assert.That(loaded.Instance("anchored").OwnedTags.HasTag("Zone.Hazard.Fire"), Is.True, "evaluated at load");
            Assert.That(loaded.Instance("logic").OwnedTags.HasTag("Zone.Hazard.Fire"), Is.False, "non-spatial");
            loaded.Unload();
        }

        [Test]
        public void Load_PlacementOnlyScene_EvaluatesExistingWorldRegions()
        {
            // §18.3 First evaluation: an instance placed inside a region already in the world has its tags at load.
            var world = new UgasSpatialWorld();
            world.AddRegion(FireRegion(), Vector3.zero);
            var cfg = Config("Unit", RpgSet());
            var scene = Scene(new List<ScenePlacement>
            {
                new ScenePlacement { Controller = cfg, InstanceId = "u1", Position = Vector3.zero },
            });
            var loaded = SceneLoader.Load(scene, world);
            Assert.That(loaded.Instance("u1").OwnedTags.HasTag("Zone.Hazard.Fire"), Is.True);
            loaded.Unload();
        }

        [Test]
        public void Load_CallsHookBeforeStartupState()
        {
            var cfg = Config("Unit", RpgSet());
            var scene = Scene(new List<ScenePlacement>
            {
                new ScenePlacement { Controller = cfg, InstanceId = "u1", StartupTags = new List<string> { "State.Ready" } },
            });
            bool hadTag = true; string id = null;
            var loaded = SceneLoader.Load(scene, new UgasSpatialWorld(), null, (p, gc) => { id = p.InstanceId; _ = gc.Effects; hadTag = gc.OwnedTags.HasTag("State.Ready"); });
            Assert.That(id, Is.EqualTo("u1"));
            Assert.That(hadTag, Is.False, "the hook runs before the startup tags are granted");
            loaded.Unload();
        }

        [Test]
        public void Load_AuthoringErrors_CreateNothing()
        {
            var cfg = Config("Unit", RpgSet());
            var zero = ScriptableObject.CreateInstance<RegionDefinition>();
            _spawned.Add(zero);
            zero.Populate("Box", RegionShape.Box, 0f, new List<string> { "Zone.A" });
            zero.SetBox(Vector3.one, new Quaternion(0, 0, 0, 0));
            var bad = new[]
            {
                Scene(new List<ScenePlacement> { new ScenePlacement { Controller = cfg, InstanceId = "a" }, new ScenePlacement { Controller = null, InstanceId = "b" } }),
                Scene(new List<ScenePlacement> { new ScenePlacement { Controller = cfg, InstanceId = "a" }, new ScenePlacement { Controller = cfg, InstanceId = "a", Enabled = false } }),
                Scene(new List<ScenePlacement> { new ScenePlacement { Controller = cfg, InstanceId = "a", StartupEffects = new List<GameplayEffectDefinition> { null } } }),
                Scene(new List<ScenePlacement> { new ScenePlacement { Controller = cfg, InstanceId = "a" } },
                    new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = zero } }),
                // §18.5: two regions of one Name in a scene.
                Scene(new List<ScenePlacement> { new ScenePlacement { Controller = cfg, InstanceId = "a" } },
                    new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = FireRegion() }, new SceneRegionPlacement { Region = FireRegion(), Origin = Vector3.one } }),
            };
            foreach (var scene in bad)
            {
                UnityEngine.TestTools.LogAssert.Expect(LogType.Error, new System.Text.RegularExpressions.Regex("is invalid"));
                Assert.Throws<UgasException>(() => SceneLoader.Load(scene, new UgasSpatialWorld()));
                Assert.That(Object.FindObjectsByType<UgasController>(FindObjectsSortMode.None), Is.Empty, "nothing created");
            }
        }

        [Test]
        public void RegionOrientation_IsNormalised()
        {
            var r = ScriptableObject.CreateInstance<RegionDefinition>();
            _spawned.Add(r);
            r.SetBox(Vector3.one, new Quaternion(0, 0, 0, 2));
            Assert.That(r.Orientation.w, Is.EqualTo(1f).Within(1e-6f));
        }
    }
}
