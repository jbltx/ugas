using System.Collections.Generic;
using System.Linq;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Editor.Yaml;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Scene;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// The default team model and Affiliation (SPEC §17.2), the §15.5 team-model seam, target data on
    /// TryActivateAbility (§4.5), the §8.3 range check and §10.8 ApplyEffectToTarget target selection.
    /// </summary>
    [TestFixture]
    public class TargetingTeamTests
    {
        private readonly List<Object> _spawned = new List<Object>();
        private SimpleSpatialProvider _provider;
        private GameplayEffectDefinition _damage;

        [SetUp]
        public void SetUp() => _provider = new SimpleSpatialProvider();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        // ---- helpers ----

        private GameplayControllerConfig Config(string team)
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Test", null, new List<AttributeDefinition> { new AttributeDefinition { Name = "Health", DefaultBaseValue = 100f } });
            var config = ScriptableObject.CreateInstance<GameplayControllerConfig>();
            _spawned.Add(config);
            config.SetAttributeSets(new List<AttributeSetDefinition> { set });
            config.SetTeam(team);
            return config;
        }

        // A controller at `x` on `team` (null: none), registered with the provider unless `spatial` is false.
        private UgasController Gc(string name, float x, string team, bool spatial = true)
        {
            var go = new GameObject(name);
            _spawned.Add(go);
            go.transform.position = new Vector3(x, 0, 0);
            var gc = go.AddComponent<UgasController>();
            gc.Bootstrap(Config(team));
            if (spatial) _provider.Register(gc);
            gc.SpatialProvider = _provider;
            if (_damage == null)
            {
                _damage = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
                _spawned.Add(_damage);
                _damage.Populate("GE_Hit", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                    new List<ModifierDefinition>
                    {
                        new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-10f) },
                    }, null, null, null);
            }
            gc.RegisterEffect(_damage);
            return gc;
        }

        private static float Health(UgasController gc) => gc.GetCurrentValue("Health");

        // Grants an ability whose only task is ApplyEffectToTarget with the given params.
        private GameplayAbility GrantHit(UgasController gc, float abilityMaxRange = 0f, params (string Key, string Value)[] taskParams)
        {
            var p = new List<TaskParam> { new TaskParam { Key = "EffectClass", Value = "GE_Hit" } };
            foreach (var (k, v) in taskParams) p.Add(new TaskParam { Key = k, Value = v });
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate("GA_Hit", default, new List<AbilityTaskDefinition> { new AbilityTaskDefinition { Type = "ApplyEffectToTarget", Params = p } }, null, null);
            so.SetMaxRange(abilityMaxRange);
            return gc.GetAbility(gc.GrantAbility(so));
        }

        // ---- §17.2 default team model ----

        [Test]
        public void DefaultTeamModel_SameTeamAllied_DifferentHostile_NoneNeutral()
        {
            var a = Gc("A", 0, "red");
            var b = Gc("B", 1, "red");
            var c = Gc("C", 2, "blue");
            var d = Gc("D", 3, null);
            var m = DefaultTeamModel.Instance;
            Assert.That(m.Relation(a, b), Is.EqualTo(TeamRelation.Allied));
            Assert.That(m.Relation(a, c), Is.EqualTo(TeamRelation.Hostile));
            Assert.That(m.Relation(a, d), Is.EqualTo(TeamRelation.Neutral));
            Assert.That(m.Relation(d, a), Is.EqualTo(TeamRelation.Neutral));
        }

        [Test]
        public void TeamComparison_IsExact()
        {
            var a = Gc("A", 0, "Red");
            var b = Gc("B", 1, "red");
            Assert.That(DefaultTeamModel.Instance.Relation(a, b), Is.EqualTo(TeamRelation.Hostile));
        }

        [TestCase(Affiliation.Any, true)]
        [TestCase(Affiliation.Allied, true)]
        [TestCase(Affiliation.SelfOnly, true)]
        [TestCase(Affiliation.Hostile, false)]
        [TestCase(Affiliation.Neutral, false)]
        [TestCase(Affiliation.ExcludeSelf, false)]
        public void SelfHandling_PerAffiliation(Affiliation affiliation, bool selfIncluded)
        {
            var self = Gc("Self", 0, null);
            var filter = new SpatialFilter { Querier = self, Affiliation = affiliation };
            Assert.That(filter.Admits(self), Is.EqualTo(selfIncluded));
            Assert.That(_provider.OverlapSphere(Vector3.zero, 1f, filter).Contains(self), Is.EqualTo(selfIncluded));
        }

        [Test]
        public void Affiliation_SelectsByRelation_InEveryQuery()
        {
            var me = Gc("Me", 0, "red");
            var friend = Gc("Friend", 1, "red");
            var foe = Gc("Foe", 2, "blue");
            var bystander = Gc("Bystander", 3, null);

            string[] Names(Affiliation a)
            {
                var hits = _provider.OverlapSphere(Vector3.zero, 10f, new SpatialFilter { Querier = me, Affiliation = a });
                var names = new List<string>();
                foreach (var h in hits) names.Add(h.name);
                return names.ToArray();
            }

            Assert.That(Names(Affiliation.Allied), Is.EqualTo(new[] { "Me", "Friend" }));
            Assert.That(Names(Affiliation.Hostile), Is.EqualTo(new[] { "Foe" }));
            Assert.That(Names(Affiliation.Neutral), Is.EqualTo(new[] { "Bystander" }));
            Assert.That(Names(Affiliation.ExcludeSelf), Is.EqualTo(new[] { "Friend", "Foe", "Bystander" }));
            Assert.That(Names(Affiliation.SelfOnly), Is.EqualTo(new[] { "Me" }));
            Assert.That(_provider.Nearest(Vector3.zero, 1, new SpatialFilter { Querier = me, Affiliation = Affiliation.Hostile })[0], Is.SameAs(foe));
            _ = friend; _ = bystander;
        }

        [Test]
        public void Grid_HonoursAffiliation()
        {
            var me = Gc("Me", 0, "red", spatial: false);
            var foe = Gc("Foe", 1, "blue", spatial: false);
            var grid = new GridSpatialProvider(4f);
            grid.Register(me);
            grid.Register(foe);
            grid.Rebuild();
            var hits = grid.OverlapSphere(Vector3.zero, 5f, new SpatialFilter { Querier = me, Affiliation = Affiliation.Hostile });
            Assert.That(hits, Is.EqualTo(new[] { foe }));
        }

        private sealed class EveryoneHostile : ITeamModel
        {
            public TeamRelation Relation(UgasController self, UgasController other) => TeamRelation.Hostile;
        }

        [Test]
        public void ReplacedTeamModel_AnswersRelations_SelfHandlingUnchanged()
        {
            var me = Gc("Me", 0, "red");
            var friend = Gc("Friend", 1, "red");
            me.TeamModel = new EveryoneHostile(); // §15.5 seam

            var hostile = new SpatialFilter { Querier = me, Affiliation = Affiliation.Hostile };
            Assert.That(hostile.Admits(friend), Is.True, "the replaced model ignores Team");
            Assert.That(hostile.Admits(me), Is.False, "Hostile never includes self");
            var allied = new SpatialFilter { Querier = me, Affiliation = Affiliation.Allied };
            Assert.That(allied.Admits(me), Is.True, "a GC is allied with itself whatever the model");
            Assert.That(allied.Admits(friend), Is.False);
        }

        // ---- Team source and lifetime ----

        [Test]
        public void Team_ComesFromConfig_CodeOverrideReplacesIt_AndIsFixed()
        {
            var fromConfig = Gc("A", 0, "red");
            Assert.That(fromConfig.Team, Is.EqualTo("red"));

            var go = new GameObject("B");
            _spawned.Add(go);
            var overridden = go.AddComponent<UgasController>();
            overridden.Bootstrap(Config("red"), "blue");
            Assert.That(overridden.Team, Is.EqualTo("blue"));
            Assert.Throws<System.InvalidOperationException>(() => overridden.AssignTeam("green"));
        }

        [Test]
        public void ScenePlacementTeam_ReplacesConfigTeam()
        {
            var config = Config("monsters");
            var scene = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(scene);
            scene.Populate("Arena", new List<ScenePlacement>
            {
                new ScenePlacement { Controller = config, InstanceId = "a", Position = Vector3.zero },
                new ScenePlacement { Controller = config, InstanceId = "b", Position = Vector3.right, Team = "heroes" },
            }, new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());
            var loaded = SceneLoader.Load(scene, new UgasSpatialWorld());
            try
            {
                Assert.That(loaded.Instance("a").Team, Is.EqualTo("monsters"));
                Assert.That(loaded.Instance("b").Team, Is.EqualTo("heroes"));
            }
            finally { loaded.Unload(); }
        }

        [Test]
        public void Importer_ReadsTeam_MaxRange_AndTaskFilter()
        {
            var config = ScriptableObject.CreateInstance<GameplayControllerConfig>();
            _spawned.Add(config);
            SpecEntityMapper.PopulateController(config, (YamlMapping)YamlParser.Parse("name: GC_X\nteam: heroes\n"));
            Assert.That(config.Team, Is.EqualTo("heroes"));

            var ability = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(ability);
            SpecEntityMapper.PopulateAbility(ability, (YamlMapping)YamlParser.Parse(
                "name: GA_X\nmaxRange: 4\ntasks:\n  - type: ApplyEffectToTarget\n    params:\n      effectClass: GE_Hit\n" +
                "      affiliation: Hostile\n      requireTags:\n        - State.Alive\n        - Unit\n"));
            Assert.That(ability.MaxRange, Is.EqualTo(4f));
            var param = ability.Tasks[0].Params.Find(p => p.Key == "RequireTags");
            Assert.That(param.Value, Is.EqualTo("State.Alive,Unit"));
        }

        // ---- §4.5 / §10.8 ApplyEffectToTarget ----

        [Test]
        public void SuppliedTarget_IsHit()
        {
            var hero = Gc("Hero", 0, "heroes");
            var rival = Gc("Rival", 2, "rivals");
            GrantHit(hero, 0f, ("MaxRange", "2.5"), ("Affiliation", "Hostile"));
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", rival), Is.True);
            Assert.That(Health(rival), Is.EqualTo(90f));
            Assert.That(Health(hero), Is.EqualTo(100f));
        }

        [Test]
        public void SuppliedTarget_FailingFilter_SelectsNothing_EvenWithAValidCandidateNearby()
        {
            var hero = Gc("Hero", 0, "heroes");
            var friend = Gc("Friend", 1, "heroes");
            var foe = Gc("Foe", 1.5f, "rivals");
            GrantHit(hero, 0f, ("Affiliation", "Hostile"));
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", friend), Is.True);
            Assert.That(Health(friend), Is.EqualTo(100f));
            Assert.That(Health(foe), Is.EqualTo(100f), "rule 2 does not apply when a target was supplied");
        }

        [Test]
        public void SuppliedTarget_OutOfTaskRange_SelectsNothing_EvenWithACandidateInRange()
        {
            var hero = Gc("Hero", 0, "heroes");
            var near = Gc("Near", 1, "rivals");
            var far = Gc("Far", 5, "rivals");
            GrantHit(hero, 0f, ("MaxRange", "2"), ("Affiliation", "Hostile"));
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", far), Is.True, "no ability maxRange: no §8.3 gate");
            Assert.That(Health(far), Is.EqualTo(100f));
            Assert.That(Health(near), Is.EqualTo(100f));
        }

        [Test]
        public void SuppliedTarget_AtExactlyMaxRange_IsInRange()
        {
            var hero = Gc("Hero", 0, "heroes");
            var rival = Gc("Rival", 2, "rivals");
            GrantHit(hero, 0f, ("MaxRange", "2"), ("Affiliation", "Hostile"));
            hero.TryActivateAbilityByName("GA_Hit", rival);
            Assert.That(Health(rival), Is.EqualTo(90f));
        }

        [Test]
        public void NoTargetData_HitsNearestCandidateInRange_NeverTheInstigatorByDefault()
        {
            var hero = Gc("Hero", 0, "heroes");
            var near = Gc("Near", 2, "rivals");
            var far = Gc("Far", 3, "rivals");
            GrantHit(hero, 0f, ("MaxRange", "5"));
            Assert.That(hero.TryActivateAbilityByName("GA_Hit"), Is.True);
            Assert.That(Health(hero), Is.EqualTo(100f), "ExcludeSelf by default");
            Assert.That(Health(near), Is.EqualTo(90f));
            Assert.That(Health(far), Is.EqualTo(100f));
        }

        [Test]
        public void NoTargetData_GridBetweenRebuilds_SelectsFromTheSameSnapshotItRangeChecks()
        {
            var hero = Gc("Hero", 0, "heroes");
            var mover = Gc("Mover", 100, "rivals");
            var still = Gc("Still", 2, "rivals");
            var grid = new GridSpatialProvider(4f);
            foreach (var gc in new[] { hero, mover, still }) { grid.Register(gc); gc.SpatialProvider = grid; }
            grid.Rebuild();
            mover.transform.position = new Vector3(1, 0, 0); // moves after the rebuild: its bucket is stale
            GrantHit(hero, 0f, ("MaxRange", "5"));
            Assert.That(hero.TryActivateAbilityByName("GA_Hit"), Is.True);
            Assert.That(Health(still), Is.EqualTo(90f), "the in-range candidate of the snapshot is hit");
            Assert.That(Health(mover), Is.EqualTo(100f));
        }

        [Test]
        public void NoTargetData_NearestOutOfRange_SelectsNothing()
        {
            var hero = Gc("Hero", 0, "heroes");
            var far = Gc("Far", 6, "rivals");
            GrantHit(hero, 0f, ("MaxRange", "5"));
            hero.TryActivateAbilityByName("GA_Hit");
            Assert.That(Health(far), Is.EqualTo(100f));
        }

        [Test]
        public void RangeZero_IsUnbounded()
        {
            var hero = Gc("Hero", 0, "heroes");
            var far = Gc("Far", 1000, "rivals");
            GrantHit(hero, 0f, ("Affiliation", "Hostile"));
            hero.TryActivateAbilityByName("GA_Hit");
            Assert.That(Health(far), Is.EqualTo(90f));
        }

        [Test]
        public void TaskRange_FallsBackToTheAbilitys()
        {
            var hero = Gc("Hero", 0, "heroes");
            var far = Gc("Far", 4, "rivals");
            GrantHit(hero, 3f, ("Affiliation", "Hostile"));
            hero.TryActivateAbilityByName("GA_Hit");
            Assert.That(Health(far), Is.EqualTo(100f), "ability MaxRange 3 bounds the task");
        }

        // ---- §8.3 check 8 ----

        [Test]
        public void RangeCheck_RejectsAnOutOfRangeTarget_AndGatesNothingWithoutOne()
        {
            var hero = Gc("Hero", 0, "heroes");
            var far = Gc("Far", 4, "rivals");
            var ability = GrantHit(hero, 3f, ("Affiliation", "Hostile"));
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", far), Is.False);
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted));
            Assert.That(hero.TryActivateAbilityByName("GA_Hit"), Is.True, "without a target there is no range to check");
        }

        [Test]
        public void RangeCheck_TargetWithoutAnchor_IsOutOfRange()
        {
            var hero = Gc("Hero", 0, "heroes");
            var ghost = Gc("Ghost", 1, "rivals", spatial: false);
            GrantHit(hero, 3f);
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", ghost), Is.False);
        }

        [Test]
        public void RangeCheck_DestroyedTarget_IsOutOfRange_AndCommitsNothing()
        {
            var hero = Gc("Hero", 0, "heroes");
            var rival = Gc("Rival", 1, "rivals");
            var ability = GrantHit(hero, 3f, ("Affiliation", "Hostile"));
            Object.DestroyImmediate(rival.gameObject);
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", rival), Is.False, "a destroyed target has no anchor");
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted));
        }

        [Test]
        public void ActivationTarget_IsClearedWhenTheAbilityEnds()
        {
            var hero = Gc("Hero", 0, "heroes");
            var rival = Gc("Rival", 1, "rivals");
            var ability = GrantHit(hero);
            hero.TryActivateAbilityByName("GA_Hit", rival);
            Assert.That(ability.ActivationTarget, Is.Null);
        }

        // ---- §17.2 determinism: tie-break by creation order ----

        [Test]
        public void Nearest_TieBreaksByCreationOrder_NotRegistrationOrder()
        {
            var first = Gc("First", 1, null, spatial: false);
            var second = Gc("Second", -1, null, spatial: false);
            _provider.Register(second);
            _provider.Register(first);
            Assert.That(_provider.Nearest(Vector3.zero, 1, default)[0], Is.SameAs(first));

            var grid = new GridSpatialProvider(4f);
            grid.Register(second);
            grid.Register(first);
            grid.Rebuild();
            Assert.That(grid.Nearest(Vector3.zero, 1, default)[0], Is.SameAs(first));
        }

        // ---- §17.3 area default ----

        [Test]
        public void AreaEffect_ExcludesTheInstigatorByDefault()
        {
            var caster = Gc("Caster", 0, "heroes");
            var other = Gc("Other", 1, "heroes");
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_Area", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-1f) },
                }, null, null, null);
            e.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(5f) });
            var hits = caster.ApplyAreaEffect(e, Vector3.zero, _provider);
            Assert.That(hits, Is.EqualTo(new[] { other }));
            Assert.That(Health(caster), Is.EqualTo(100f));
        }
            // ---- §8.3 check 9, §10.8 ability target fallback ----

        private GameplayAbility GrantWithTarget(UgasController gc, Affiliation? target, params (string Key, string Value)[] taskParams)
        {
            var ability = GrantHit(gc, 0f, taskParams);
            ability.Definition.SetTarget(target);
            return ability;
        }

        [Test]
        public void TaskAffiliation_FallsBackToTheAbilityTarget()
        {
            var hero = Gc("Hero", 0, "heroes");
            var friend = Gc("Friend", 1, "heroes");
            var foe = Gc("Foe", 2, "rivals");
            GrantWithTarget(hero, Affiliation.Hostile);
            Assert.That(hero.TryActivateAbilityByName("GA_Hit"), Is.True);
            Assert.That(Health(friend), Is.EqualTo(100f));
            Assert.That(Health(foe), Is.EqualTo(90f));
        }

        [Test]
        public void TaskAffiliation_WinsOverTheAbilityTarget()
        {
            var hero = Gc("Hero", 0, "heroes");
            var friend = Gc("Friend", 1, "heroes");
            var foe = Gc("Foe", 2, "rivals");
            GrantWithTarget(hero, Affiliation.Hostile, ("Affiliation", "Allied"));
            hero.TryActivateAbilityByName("GA_Hit");
            Assert.That(Health(hero), Is.EqualTo(90f), "Allied includes the owner, the nearest");
            Assert.That(Health(friend), Is.EqualTo(100f));
            Assert.That(Health(foe), Is.EqualTo(100f));
        }

        [Test]
        public void AlliedTarget_NamingTheOwner_HitsTheOwner()
        {
            var hero = Gc("Hero", 0, "heroes");
            GrantWithTarget(hero, Affiliation.Allied);
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", hero), Is.True);
            Assert.That(Health(hero), Is.EqualTo(90f));
        }

        [Test]
        public void TargetCheck_RejectsANamedTargetOfTheWrongSide_AndGatesNothingWithoutOne()
        {
            var hero = Gc("Hero", 0, "heroes");
            var friend = Gc("Friend", 1, "heroes");
            var foe = Gc("Foe", 2, "rivals");
            var ability = GrantWithTarget(hero, Affiliation.Hostile);
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", friend), Is.False);
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted));
            Assert.That(Health(friend), Is.EqualTo(100f));
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", foe), Is.True);
            Assert.That(hero.TryActivateAbilityByName("GA_Hit"), Is.True, "no named target: no Target check");
        }

        private sealed class ThrowingTeamModel : ITeamModel
        {
            public TeamRelation Relation(UgasController self, UgasController other)
                => throw new System.InvalidOperationException("the team model failed");
        }

        // #354: a team model that throws during the Target check leaves the grant Granted, not stuck in Activating.
        [Test]
        public void TargetCheck_ThrowingTeamModel_LeavesTheGrantGranted()
        {
            var hero = Gc("Hero", 0, "heroes");
            var foe = Gc("Foe", 1, "rivals");
            var ability = GrantWithTarget(hero, Affiliation.Hostile);
            var model = hero.TeamModel;
            hero.TeamModel = new ThrowingTeamModel();
            Assert.Throws<System.InvalidOperationException>(() => hero.TryActivateAbilityByName("GA_Hit", foe));
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted));
            hero.TeamModel = model;
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", foe), Is.True, "the grant activates again");
        }

        [Test]
        public void TargetCheck_SelfOnly_RefusesAnotherTarget_AcceptsTheOwner()
        {
            var hero = Gc("Hero", 0, "heroes");
            var friend = Gc("Friend", 1, "heroes");
            GrantWithTarget(hero, Affiliation.SelfOnly);
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", friend), Is.False);
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", hero), Is.True);
        }

        [Test]
        public void TargetCheck_DestroyedTarget_MatchesNothing()
        {
            var hero = Gc("Hero", 0, "heroes");
            var foe = Gc("Foe", 1, "rivals");
            GrantWithTarget(hero, Affiliation.Any);
            Object.DestroyImmediate(foe.gameObject);
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", foe), Is.False);
        }

        [Test]
        public void NoAbilityTarget_NamedTargetIsNotChecked_TaskExcludesSelf()
        {
            var hero = Gc("Hero", 0, "heroes");
            var friend = Gc("Friend", 1, "heroes");
            GrantWithTarget(hero, null);
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", hero), Is.True);
            Assert.That(Health(hero), Is.EqualTo(100f), "ExcludeSelf");
            Assert.That(hero.TryActivateAbilityByName("GA_Hit", friend), Is.True);
            Assert.That(Health(friend), Is.EqualTo(90f));
        }

        [Test]
        public void Importer_ReadsAbilityTarget_AndRefusesABadOne()
        {
            var ability = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(ability);
            SpecEntityMapper.ResetNumberErrors();
            SpecEntityMapper.PopulateAbility(ability, (YamlMapping)YamlParser.Parse("name: GA_X\ntarget: Allied\n"));
            Assert.That(ability.Target, Is.EqualTo(Affiliation.Allied));
            Assert.That(SpecEntityMapper.TakeNumberErrors(), Is.Empty);
            SpecEntityMapper.PopulateAbility(ability, (YamlMapping)YamlParser.Parse("name: GA_X\n"));
            Assert.That(ability.Target, Is.Null);
            SpecEntityMapper.PopulateAbility(ability, (YamlMapping)YamlParser.Parse("name: GA_X\ntarget: Hero\n"));
            Assert.That(SpecEntityMapper.TakeNumberErrors(), Has.Count.EqualTo(1));
        }
    }
}
