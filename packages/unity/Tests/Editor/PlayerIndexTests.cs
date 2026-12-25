using System.Collections.Generic;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Input;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Scene;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Conformance for input routing (SPEC §11.9) and a placement's <c>PlayerIndex</c> (§18.2): a player's
    /// input reaches the GC it controls, a GC nobody controls receives none, and two enabled placements
    /// cannot name one player.
    /// </summary>
    [TestFixture]
    public class PlayerIndexTests
    {
        private readonly List<Object> _spawned = new List<Object>();
        private LoadedScene _loaded;

        [TearDown]
        public void TearDown()
        {
            _loaded?.Unload();
            _loaded = null;
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private GameplayControllerConfig Config()
        {
            var cfg = ScriptableObject.CreateInstance<GameplayControllerConfig>();
            _spawned.Add(cfg);
            cfg.Populate(new List<string>(), new List<GameplayControllerConfig.StartingAttribute>(), ControllerReplication.Mixed, "Unit");
            return cfg;
        }

        // Loads the scene and grants every instance GA_Fire (no tags/cost/cooldown, so it activates freely).
        private LoadedScene Load(SceneDefinition scene, UgasLocalPlayers players)
        {
            var ability = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(ability);
            ability.Populate("GA_Fire", default, new List<AbilityTaskDefinition>(), null, null);
            var loaded = SceneLoader.Load(scene, new UgasSpatialWorld(), players);
            foreach (var gc in loaded.Instances) gc.GrantAbility(ability);
            return loaded;
        }

        private SceneDefinition Scene(params ScenePlacement[] placements)
        {
            var scene = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(scene);
            scene.Populate("Arena", new List<ScenePlacement>(placements), new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());
            return scene;
        }

        private UgasInputRouter Router(UgasLocalPlayers players, int playerIndex)
        {
            var set = ScriptableObject.CreateInstance<ActionSetDefinition>();
            _spawned.Add(set);
            set.Populate("Default", new List<string> { "Fire" }, 0, null, null, false);
            var router = new UgasInputRouter(players, playerIndex);
            router.RegisterActionSet(set);
            router.BindAction("Fire", "GA_Fire");
            return router;
        }

        private static bool Firing(UgasController gc) => gc.GetAbility("GA_Fire").State == AbilityState.Active;

        [Test]
        public void EachPlayersInput_ReachesThePlacementNamingIt()
        {
            var cfg = Config();
            var players = new UgasLocalPlayers();
            _loaded = Load(Scene(
                new ScenePlacement { Controller = cfg, InstanceId = "p0", PlayerIndex = 0 },
                new ScenePlacement { Controller = cfg, InstanceId = "p1", PlayerIndex = 1 }), players);

            var p0 = _loaded.Instance("p0");
            var p1 = _loaded.Instance("p1");
            Assert.That(players.GetControlled(0), Is.SameAs(p0));
            Assert.That(_loaded.PlacedFor(1), Is.SameAs(p1));

            Assert.That(Router(players, 1).SendInput("Fire"), Is.True);
            Assert.That(Firing(p1), Is.True, "player 1's input reaches p1");
            Assert.That(Firing(p0), Is.False, "and not p0");
        }

        [Test]
        public void PlacementWithoutPlayerIndex_ReceivesNoInput()
        {
            var cfg = Config();
            var players = new UgasLocalPlayers();
            _loaded = Load(Scene(new ScenePlacement { Controller = cfg, InstanceId = "bot" }), players);

            var bot = _loaded.Instance("bot");
            Assert.That(players.PlayerIndexOf(bot), Is.EqualTo(-1));
            var router = Router(players, 0);
            Assert.That(router.Owner, Is.Null);
            Assert.That(router.IsActionActive("Fire"), Is.False);
            Assert.That(router.SendInput("Fire"), Is.False, "no player controls the bot");
            Assert.That(Firing(bot), Is.False);
            Assert.That(bot.TryActivateAbilityByName("GA_Fire"), Is.True, "code (AI) still activates its abilities");
        }

        [Test]
        public void Unload_ReleasesPlayerOfAlreadyDestroyedInstance()
        {
            var cfg = Config();
            var players = new UgasLocalPlayers();
            _loaded = Load(Scene(new ScenePlacement { Controller = cfg, InstanceId = "hero", PlayerIndex = 0 }), players);
            var hero = _loaded.Instance("hero");
            var log = new List<(int, UgasController, UgasController)>();
            players.ControlChanged += (i, prev, cur) => log.Add((i, prev, cur));
            Object.DestroyImmediate(hero.gameObject);

            _loaded.Unload();

            Assert.That(log.Count, Is.EqualTo(1), "Unload releases the destroyed GC's player");
            Assert.That(ReferenceEquals(log[0].Item2, hero), Is.True);
            Assert.That(log[0].Item3 is null, Is.True);
            Assert.That(players.PlayerIndexOf(hero), Is.EqualTo(-1), "no stale mapping");
        }

        private UgasController DestroyedGc(UgasLocalPlayers players, List<(int, UgasController, UgasController)> log)
        {
            var go = new GameObject("gc");
            var gc = go.AddComponent<UgasController>();
            players.SetControlled(0, gc);
            players.ControlChanged += (i, prev, cur) => log.Add((i, prev, cur));
            Object.DestroyImmediate(go);
            return gc;
        }

        [Test]
        public void DestroyedControlledGc_LookupRaisesControlChanged()
        {
            var players = new UgasLocalPlayers();
            var log = new List<(int, UgasController, UgasController)>();
            var gc = DestroyedGc(players, log);

            Assert.That(players.GetControlled(0), Is.Null);
            Assert.That(log.Count, Is.EqualTo(1));
            Assert.That(log[0].Item1, Is.EqualTo(0));
            Assert.That(ReferenceEquals(log[0].Item2, gc), Is.True, "previous is the destroyed GC");
            Assert.That(log[0].Item3 is null, Is.True);
            Assert.That(players.GetControlled(0), Is.Null);
            Assert.That(log.Count, Is.EqualTo(1), "reported once");
        }

        [Test]
        public void DestroyedControlledGc_LookupReturnsReplacementAssignedByHandler()
        {
            var players = new UgasLocalPlayers();
            var log = new List<(int, UgasController, UgasController)>();
            DestroyedGc(players, log);
            var spare = new GameObject("spare").AddComponent<UgasController>();
            _spawned.Add(spare.gameObject);
            players.ControlChanged += (i, prev, cur) => { if (i == 0 && cur is null) players.SetControlled(0, spare); };

            Assert.That(players.GetControlled(0), Is.SameAs(spare), "the respawned GC is returned to this lookup");
        }

        [Test]
        public void DestroyedControlledGc_DestroyedReplacementReturnsNullWithoutLooping()
        {
            var players = new UgasLocalPlayers();
            var log = new List<(int, UgasController, UgasController)>();
            DestroyedGc(players, log);
            var dead = new GameObject("dead").AddComponent<UgasController>();
            Object.DestroyImmediate(dead.gameObject);
            players.ControlChanged += (i, prev, cur) => { if (i == 0 && cur is null && !ReferenceEquals(prev, dead)) players.SetControlled(0, dead); };

            Assert.That(players.GetControlled(0), Is.Null);
        }

        [Test]
        public void DestroyedControlledGc_ReleaseRaisesControlChanged()
        {
            var players = new UgasLocalPlayers();
            var log = new List<(int, UgasController, UgasController)>();
            var gc = DestroyedGc(players, log);

            Assert.That(players.PlayerIndexOf(gc), Is.EqualTo(0), "a destroyed GC still finds its player");
            players.Release(gc);
            Assert.That(log.Count, Is.EqualTo(1));
            Assert.That(ReferenceEquals(log[0].Item2, gc), Is.True);
            Assert.That(players.PlayerIndexOf(gc), Is.EqualTo(-1));
        }

        [Test]
        public void TwoEnabledPlacementsWithOnePlayerIndex_SceneIsInvalid()
        {
            var cfg = Config();
            var scene = Scene(
                new ScenePlacement { Controller = cfg, InstanceId = "a", PlayerIndex = 0 },
                new ScenePlacement { Controller = cfg, InstanceId = "b", PlayerIndex = 0 });
            var players = new UgasLocalPlayers();

            UnityEngine.TestTools.LogAssert.Expect(LogType.Error, new System.Text.RegularExpressions.Regex("PlayerIndex 0"));
            Assert.Throws<UgasException>(() => SceneLoader.Load(scene, new UgasSpatialWorld(), players));
            Assert.That(Object.FindObjectsByType<UgasController>(FindObjectsSortMode.None), Is.Empty, "no instance left behind");
            Assert.That(players.GetControlled(0), Is.Null);
        }

        [Test]
        public void TwoScenesInOneWorld_SamePlayerIndex_SecondIsInvalid_UntilFirstUnloads()
        {
            var cfg = Config();
            var players = new UgasLocalPlayers();
            var world = new UgasSpatialWorld();
            var first = SceneLoader.Load(Scene(new ScenePlacement { Controller = cfg, InstanceId = "a", PlayerIndex = 0 }), world, players);
            _loaded = first;
            var a = first.Instance("a");
            var second = Scene(new ScenePlacement { Controller = cfg, InstanceId = "b", PlayerIndex = 0 });

            UnityEngine.TestTools.LogAssert.Expect(LogType.Error, new System.Text.RegularExpressions.Regex("PlayerIndex 0"));
            Assert.Throws<UgasException>(() => SceneLoader.Load(second, world, players));
            Assert.That(Object.FindObjectsByType<UgasController>(FindObjectsSortMode.None), Has.Length.EqualTo(1), "nothing of the second scene left behind");
            Assert.That(players.GetControlled(0), Is.SameAs(a), "control stays with the first scene");

            first.Unload();
            _loaded = SceneLoader.Load(second, world, players); // released on Unload
            Assert.That(players.GetControlled(0), Is.SameAs(_loaded.Instance("b")));

            // Another world is its own scope.
            var other = SceneLoader.Load(Scene(new ScenePlacement { Controller = cfg, InstanceId = "c", PlayerIndex = 0 }), new UgasSpatialWorld(), null);
            other.Unload();
        }

        [Test]
        public void FailedLoad_ReleasesItsPlayerIndexReservations()
        {
            var cfg = Config();
            var world = new UgasSpatialWorld();
            var bad = Scene(new ScenePlacement { Controller = cfg, InstanceId = "x", PlayerIndex = 0 });
            bad.Placements[0].AttributeOverrides.Add(new AttributeOverride { Attribute = "Nope.Missing", BaseValue = 1 });

            UnityEngine.TestTools.LogAssert.Expect(LogType.Error, new System.Text.RegularExpressions.Regex("invalid"));
            Assert.Throws<UgasException>(() => SceneLoader.Load(bad, world, null));
            _loaded = SceneLoader.Load(Scene(new ScenePlacement { Controller = cfg, InstanceId = "y", PlayerIndex = 0 }), world, null);
            Assert.That(_loaded.Instance("y"), Is.Not.Null);
        }

        [Test]
        public void ThrowingControlChangedHandler_DoesNotFailTheLoad_AndEveryPlayerIsAssigned()
        {
            var cfg = Config();
            var players = new UgasLocalPlayers();
            var world = new UgasSpatialWorld();
            var log = new List<int>();
            players.ControlChanged += (i, _, __) => { log.Add(i); throw new System.InvalidOperationException("listener boom"); };
            players.ControlChanged += (i, _, __) => log.Add(100 + i);

            UnityEngine.TestTools.LogAssert.Expect(LogType.Exception, new System.Text.RegularExpressions.Regex("listener boom"));
            var scene = Scene(
                new ScenePlacement { Controller = cfg, InstanceId = "p0", PlayerIndex = 0 },
                new ScenePlacement { Controller = cfg, InstanceId = "p1", PlayerIndex = 1 });
            LoadedScene loaded = null;
            Assert.DoesNotThrow(() => loaded = SceneLoader.Load(scene, world, players));
            _loaded = loaded;

            Assert.That(loaded.Instances, Has.Count.EqualTo(2));
            Assert.That(players.GetControlled(0), Is.SameAs(loaded.Instance("p0")));
            Assert.That(players.GetControlled(1), Is.SameAs(loaded.Instance("p1")));
            Assert.That(log, Is.EquivalentTo(new[] { 0, 100, 1, 101 }), "every notification reaches every handler");

            // Reservations are held by the returned scene and released by its Unload, so a retry succeeds.
            // Unload also survives the throwing handler (one logged exception per released player).
            UnityEngine.TestTools.LogAssert.Expect(LogType.Exception, new System.Text.RegularExpressions.Regex("listener boom"));
            UnityEngine.TestTools.LogAssert.Expect(LogType.Exception, new System.Text.RegularExpressions.Regex("listener boom"));
            loaded.Unload();
            _loaded = null;
            Assert.That(players.GetControlled(0), Is.Null);
            Assert.That(Object.FindObjectsByType<UgasController>(FindObjectsSortMode.None), Is.Empty);
            var quiet = new UgasLocalPlayers();
            _loaded = SceneLoader.Load(scene, world, quiet);
            Assert.That(quiet.GetControlled(0), Is.SameAs(_loaded.Instance("p0")));
        }

        [Test]
        public void DisabledPlacement_MayShareAPlayerIndex_AndControlsNothing()
        {
            var cfg = Config();
            var players = new UgasLocalPlayers();
            _loaded = Load(Scene(
                new ScenePlacement { Controller = cfg, InstanceId = "dormant", PlayerIndex = 0, Enabled = false },
                new ScenePlacement { Controller = cfg, InstanceId = "live", PlayerIndex = 0 }), players);

            Assert.That(_loaded.Instance("dormant"), Is.Null);
            Assert.That(players.GetControlled(0), Is.SameAs(_loaded.Instance("live")));
        }

        [Test]
        public void TitleCodeReassignsControl_RouterFollows_AndUnloadReleases()
        {
            var cfg = Config();
            var players = new UgasLocalPlayers();
            _loaded = Load(Scene(
                new ScenePlacement { Controller = cfg, InstanceId = "hero", PlayerIndex = 0 },
                new ScenePlacement { Controller = cfg, InstanceId = "car" }), players);
            var router = Router(players, 0);
            var car = _loaded.Instance("car");

            players.SetControlled(0, car); // §11.9: title code gives the player another GC
            Assert.That(router.SendInput("Fire"), Is.True);
            Assert.That(Firing(car), Is.True);
            Assert.That(Firing(_loaded.Instance("hero")), Is.False);

            players.SetControlled(1, car); // a GC is controlled by at most one player
            Assert.That(players.GetControlled(0), Is.Null);
            Assert.That(players.PlayerIndexOf(car), Is.EqualTo(1));

            _loaded.Unload();
            Assert.That(players.GetControlled(1), Is.Null, "a despawned GC is controlled by nobody");
        }

        [Test]
        public void SceneWithoutPlayerIndex_UnloadReleasesPlayerTitleCodeAssigned()
        {
            var cfg = Config();
            var players = new UgasLocalPlayers();
            _loaded = Load(Scene(new ScenePlacement { Controller = cfg, InstanceId = "car" }), players);
            var car = _loaded.Instance("car");
            players.SetControlled(0, car);

            int released = 0;
            players.ControlChanged += (index, previous, next) => { if (index == 0 && previous == car && next == null) released++; };
            _loaded.Unload();
            Assert.That(players.GetControlled(0), Is.Null, "a despawned GC is controlled by nobody");
            Assert.That(released, Is.EqualTo(1), "the release is notified");
        }

        [Test]
        public void FailedLoad_LeavesExistingPlayerControlUntouched()
        {
            var cfg = Config();
            var players = new UgasLocalPlayers();
            _loaded = Load(Scene(new ScenePlacement { Controller = cfg, InstanceId = "car" }), players);
            var car = _loaded.Instance("car");
            players.SetControlled(0, car); // title code assigned player 0

            int changes = 0;
            players.ControlChanged += (index, previous, next) => changes++;
            var bad = Scene(
                new ScenePlacement { Controller = cfg, InstanceId = "hero", PlayerIndex = 0 },
                new ScenePlacement
                {
                    Controller = cfg, InstanceId = "broken",
                    AttributeOverrides = new List<AttributeOverride> { new AttributeOverride { Attribute = "NotAnAttribute", BaseValue = 1f } },
                });

            UnityEngine.TestTools.LogAssert.Expect(LogType.Error, new System.Text.RegularExpressions.Regex("NotAnAttribute"));
            Assert.Throws<UgasException>(() => SceneLoader.Load(bad, new UgasSpatialWorld(), players));
            Assert.That(players.GetControlled(0), Is.SameAs(car), "a failed load changes no player mapping");
            Assert.That(changes, Is.EqualTo(0), "and emits no ControlChanged");
        }

        [Test]
        public void HandlerReassigningDuringATransfer_RunsAfterTheTransferCommits()
        {
            var cfg = Config();
            var players = new UgasLocalPlayers();
            _loaded = Load(Scene(new ScenePlacement { Controller = cfg, InstanceId = "car", PlayerIndex = 0 }), players);
            var car = _loaded.Instance("car");
            var seen = new List<string>();
            bool reassigned = false;
            players.ControlChanged += (index, previous, current) =>
            {
                seen.Add($"{index}:{(current == null ? "-" : "car")}:{players.PlayerIndexOf(car)}");
                if (!reassigned && index == 0 && current == null)
                {
                    reassigned = true;
                    players.SetControlled(2, car); // reentrant: must run after the outer transfer commits
                }
            };

            players.SetControlled(1, car); // transfer from player 0 to player 1

            Assert.That(players.GetControlled(1), Is.Null, "the handler's later assignment wins");
            Assert.That(players.GetControlled(0), Is.Null);
            Assert.That(players.GetControlled(2), Is.SameAs(car));
            Assert.That(players.PlayerIndexOf(car), Is.EqualTo(2));
            Assert.That(seen, Is.EqualTo(new[] { "0:-:1", "1:car:2", "1:-:2", "2:car:2" }),
                "notifications follow commit order, each after the whole outer operation committed");
        }
    }
}
