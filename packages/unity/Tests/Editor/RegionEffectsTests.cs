using System.Linq;
using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Scene;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §17.4 region effects: AppliedEffects then the generated GrantedTags effect (§9.7) on entry, exactly
    /// those instances removed on exit, removal on region removal / scene unload, and the
    /// declare-at-least-one rule.
    /// </summary>
    [TestFixture]
    public class RegionEffectsTests
    {
        // §9.4.2: a CustomCalculation runs only at application now, so a curve stands in for a callback the
        // recalculation runs (a restore's included): the calculation is run each time the curve is evaluated.
        private static void RegisterCallback(UgasController gc, string name, IMagnitudeCalculation calc) =>
            gc.RegisterCurve(name, level => calc.Calculate(new MagnitudeCalculationContext { Target = gc, Level = (int)level }));

        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController Actor(string name, Vector3 pos)
        {
            var go = new GameObject(name);
            _spawned.Add(go);
            go.transform.position = pos;
            return go.AddComponent<UgasController>();
        }

        private GameplayEffectDefinition Effect(string name, DurationPolicy policy, params string[] grantedTags)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, default, default, ExecutionPolicy.RunInParallel, 0, null,
                policy == DurationPolicy.Instant ? null : new List<string>(grantedTags), null, null);
            return e;
        }

        private RegionDefinition Region(string name, float radius, List<GameplayEffectDefinition> effects, params string[] tags)
        {
            var so = ScriptableObject.CreateInstance<RegionDefinition>();
            _spawned.Add(so);
            so.Populate(name, RegionShape.Sphere, radius, new List<string>(tags));
            so.SetAppliedEffects(effects);
            return so;
        }

        private static List<string> ActiveNames(UgasController gc)
        {
            var names = new List<string>();
            foreach (var a in gc.Effects.ActiveEffects) names.Add(a.Definition.EffectName);
            return names;
        }

        [Test]
        public void Entry_AppliesEffectsInOrder_ThenGeneratedTagEffect()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var a = Effect("GE_A", DurationPolicy.Infinite, "Zone.A");
            var b = Effect("GE_B", DurationPolicy.Infinite);
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { a, b }, "Zone.Mud"), Vector3.zero);

            world.Tick();

            Assert.That(ActiveNames(gc), Is.EqualTo(new[] { "GE_A", "GE_B", "GE_Generated_RegionGrantedTags" }));
            Assert.That(gc.OwnedTags.HasTag("Zone.Mud"), Is.True, "GrantedTags held by an active effect (§9.7)");
            Assert.That(gc.OwnedTags.HasTag("Zone.A"), Is.True);
        }

        [Test]
        public void Exit_RemovesOnlyTheRegionsInstances()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var mud = Effect("GE_Mud", DurationPolicy.Infinite, "State.Muddy");
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }), Vector3.zero);

            var own = gc.ApplyEffect(mud); // an instance the region did not apply
            world.Tick();
            Assert.That(ActiveNames(gc).FindAll(n => n == "GE_Mud").Count, Is.EqualTo(2));

            gc.transform.position = new Vector3(20, 0, 0);
            world.Tick();

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].Handle, Is.EqualTo(own.Handle), "the GC's own instance stays");
            Assert.That(gc.OwnedTags.HasTag("State.Muddy"), Is.True);
        }

        [Test]
        public void Snapshot_SavesRegionAppliedInstances_RestoreKeepsThemRemovableOnExit()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var mud = Effect("GE_Mud", DurationPolicy.Infinite, "State.Muddy");
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }), Vector3.zero);

            var own = gc.ApplyEffect(mud); // applied independently
            world.Tick();

            var snapshot = gc.CaptureSnapshot();
            var saved = snapshot.ActiveEffects.FindAll(r => r.Effect == mud);
            Assert.That(saved.Count, Is.EqualTo(2), "the independent instance and the region's are both records (§14.2, §14.3)");

            gc.RestoreSnapshot(snapshot);
            Assert.That(ActiveNames(gc).FindAll(n => n == "GE_Mud").Count, Is.EqualTo(2),
                "both instances are restored, the region's once");

            gc.transform.position = new Vector3(20, 0, 0);
            world.Tick();

            Assert.That(ActiveNames(gc).FindAll(n => n == "GE_Mud").Count, Is.EqualTo(1),
                "exit removes the region's instance; nothing region-applied is left behind");
            Assert.That(gc.Effects.ActiveEffects[0].Handle, Is.EqualTo(own.Handle), "the GC's own instance stays");
            Assert.That(gc.OwnedTags.HasTag("State.Muddy"), Is.True);
        }

        [Test]
        public void Snapshot_ListsTheMembershipWithTheInstancesTheRegionApplied()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var mud = Effect("GE_Mud", DurationPolicy.Infinite, "State.Muddy");
            var region = world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }, "Zone.Mud"), Vector3.zero);
            world.Tick();

            var snapshot = gc.CaptureSnapshot();

            Assert.That(snapshot.ActiveEffects.Count, Is.EqualTo(1), "the region's instance is saved; its generated GrantedTags effect is not (§14.2)");
            Assert.That(snapshot.Regions.Count, Is.EqualTo(1), "one membership");
            Assert.That(snapshot.Regions[0].Region, Is.SameAs(region));
            Assert.That(snapshot.Regions[0].AppliedEffects, Is.EqualTo(new[] { snapshot.ActiveEffects[0].Handle }),
                "AppliedEffects names the saved instance the region applied");
        }

        [Test]
        public void Restore_MakesTheControllerAMemberAgain_WithNoEvaluation()
        {
            var world = new UgasSpatialWorld();
            var mud = Effect("GE_Mud", DurationPolicy.Infinite, "State.Muddy");
            var region = world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }, "Zone.Mud"), Vector3.zero);
            var saved = Actor("A", Vector3.zero);
            world.Register(saved);
            world.Tick();
            var snapshot = saved.CaptureSnapshot();

            var loaded = Actor("B", new Vector3(20, 0, 0)); // outside, and never evaluated
            world.Register(loaded);
            snapshot.OwnerActorId = loaded.name; // the save is loaded into another controller, so it names that one (§14.4.1)
            loaded.RestoreSnapshot(snapshot);

            Assert.That(ActiveNames(loaded), Is.EqualTo(new[] { "GE_Mud", "GE_Generated_RegionGrantedTags" }),
                "the region's instance is restored and its GrantedTags effect regenerated (§14.4 step 4)");
            Assert.That(loaded.OwnedTags.HasTag("Zone.Mud"), Is.True);
            Assert.That(region.Occupants, Has.Member(loaded), "a member again, with no evaluation");

            world.Tick(); // the next evaluation finds it outside: the ordinary exit
            Assert.That(loaded.Effects.ActiveEffects.Count, Is.EqualTo(0), "exit removes the restored instance and the tag effect");
            Assert.That(loaded.OwnedTags.HasTag("State.Muddy"), Is.False);
            Assert.That(loaded.OwnedTags.HasTag("Zone.Mud"), Is.False);
        }

        [Test]
        public void Restore_WithoutTheMembership_LeavesTheRegion()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var mud = Effect("GE_Mud", DurationPolicy.Infinite, "State.Muddy");
            var region = world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }, "Zone.Mud"), Vector3.zero);
            var before = gc.CaptureSnapshot(); // a member of no region
            world.Tick();

            gc.RestoreSnapshot(before);

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0), "the region's instance and its GrantedTags effect are gone");
            Assert.That(gc.OwnedTags.HasTag("Zone.Mud"), Is.False);
            Assert.That(region.Occupants, Has.No.Member(gc), "the restore replaced the membership (§14.4)");
        }

        // The omitted region's generated effect is gone before the handle sequence resets, so the next application
        // takes the handle a fresh controller restoring the same snapshot would (§14.4).
        [Test]
        public void Restore_WithoutATagsOnlyMembership_NextHandleMatchesAFreshController()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var before = gc.CaptureSnapshot();
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition>(), "Zone.Mud"), Vector3.zero);
            world.Tick();
            Assert.That(ActiveNames(gc), Is.EqualTo(new[] { "GE_Generated_RegionGrantedTags" }));

            gc.RestoreSnapshot(before);
            var fresh = Actor("B", new Vector3(50, 0, 0));
            before.OwnerActorId = fresh.name; // the save is loaded into another controller, so it names that one (§14.4.1)
            fresh.RestoreSnapshot(before);

            var fx = Effect("GE_Buff", DurationPolicy.Infinite);
            Assert.That(gc.ApplyEffect(fx).Handle, Is.EqualTo(fresh.ApplyEffect(fx).Handle));
        }

        // A capture from an effect-event handler during a region entry is refused: the membership would list only
        // the instances applied so far, and a restore would never apply the rest (§14.4, §17.4).
        [TestCase(ExecutionPolicy.RunInParallel, EffectEventKind.Applied)]
        [TestCase(ExecutionPolicy.RunInSequence, EffectEventKind.Queued)]
        [TestCase(ExecutionPolicy.RunInMerge, EffectEventKind.Merged)]
        public void CaptureFromRegionEntryHandler_IsRefused(ExecutionPolicy policy, EffectEventKind kind)
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var fx = Policy("GE_Zone", policy, 30f);
            // Two regions apply the same effect: the second one's application is new, queued or merged.
            world.AddRegion(Region("Z1", 5f, new List<GameplayEffectDefinition> { fx }), Vector3.zero);
            world.AddRegion(Region("Z2", 5f, new List<GameplayEffectDefinition> { fx }), Vector3.zero);

            int captures = 0, refused = 0;
            gc.Effects.OnEffectEvent += e =>
            {
                if (e.EffectName != "GE_Zone" || e.Kind != kind) return;
                captures++;
                try { gc.CaptureSnapshot(); }
                catch (UgasException) { refused++; }
            };
            world.Tick();

            Assert.That(captures, Is.GreaterThan(0), $"a {kind} event was delivered");
            Assert.That(refused, Is.EqualTo(captures), "every capture during a region entry is refused");
        }

        // A capture from the first instance's Applied handler, before the region applies the second, would restore a
        // membership missing the second instance for good.
        [Test]
        public void CaptureBetweenARegionsApplications_IsRefused()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var a = Effect("GE_A", DurationPolicy.Infinite);
            var b = Effect("GE_B", DurationPolicy.Infinite);
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { a, b }), Vector3.zero);
            UgasException refused = null;
            gc.Effects.OnEffectEvent += e =>
            {
                if (e.EffectName != "GE_A" || e.Kind != EffectEventKind.Applied) return;
                try { gc.CaptureSnapshot(); }
                catch (UgasException x) { refused = x; }
            };

            world.Tick();

            Assert.That(refused, Is.Not.Null, "a capture mid-entry is refused");
            Assert.That(ActiveNames(gc), Is.EqualTo(new[] { "GE_A", "GE_B" }), "the entry still applies every effect");
        }

        private GameplayEffectDefinition Policy(string name, ExecutionPolicy policy, float duration)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(duration), default, policy, 0, null,
                new List<string>(), null, null);
            return e;
        }

        private static int Count(UgasController gc, string name) => ActiveNames(gc).FindAll(n => n == name).Count;

        [Test]
        public void RegionMergingIntoIndependentRunInMerge_StaysPersisted_RestoreKeepsOneInstance()
        {
            var gc = Actor("A", new Vector3(20, 0, 0));
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var haste = Policy("GE_Haste", ExecutionPolicy.RunInMerge, 30f);
            world.AddRegion(Region("Haste", 5f, new List<GameplayEffectDefinition> { haste }), Vector3.zero);

            gc.ApplyEffect(haste); // independent application
            world.Tick();
            var before = gc.CaptureSnapshot();

            gc.transform.position = Vector3.zero;
            world.Tick(); // the region merges into the independent instance (§9.6)
            Assert.That(Count(gc, "GE_Haste"), Is.EqualTo(1));
            Assert.That(gc.CaptureSnapshot().ActiveEffects.FindAll(r => r.Effect == haste).Count, Is.EqualTo(1),
                "a shared merged instance is still persisted (§14.3.4)");

            gc.RestoreSnapshot(before);
            Assert.That(Count(gc, "GE_Haste"), Is.EqualTo(1), "a RunInMerge key never holds two instances (§9.6)");

            gc.transform.position = new Vector3(20, 0, 0);
            world.Tick();
            Assert.That(Count(gc, "GE_Haste"), Is.LessThanOrEqualTo(1));
        }

        [Test]
        public void RegionOwnedRunInMerge_RestoreReplacesItWithTheRecord()
        {
            var gc = Actor("A", new Vector3(20, 0, 0));
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var haste = Policy("GE_Haste", ExecutionPolicy.RunInMerge, 30f);
            var region = world.AddRegion(Region("Haste", 5f, new List<GameplayEffectDefinition> { haste }), Vector3.zero);

            gc.ApplyEffect(haste);
            var before = gc.CaptureSnapshot();
            gc.RemoveEffect(gc.Effects.ActiveEffects[0].Handle);

            gc.transform.position = Vector3.zero;
            world.Tick(); // the region creates its own instance
            Assert.That(gc.CaptureSnapshot().ActiveEffects.FindAll(r => r.Effect == haste).Count, Is.EqualTo(1), "the region's instance is a record (§14.2)");

            gc.RestoreSnapshot(before); // replaces the region's instance and the membership (§14.4)
            Assert.That(Count(gc, "GE_Haste"), Is.EqualTo(1), "a RunInMerge key never holds two instances (§9.6)");
            Assert.That(region.Occupants, Has.No.Member(gc), "the snapshot lists no membership");
            Assert.That(gc.CaptureSnapshot().ActiveEffects.FindAll(r => r.Effect == haste).Count, Is.EqualTo(1));
        }

        [Test]
        public void RunInSequence_RegionRunningIndependentQueued_CaptureIsRestorable()
        {
            var gc = Actor("A", new Vector3(20, 0, 0));
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var stun = Policy("GE_Stun", ExecutionPolicy.RunInSequence, 10f);
            world.AddRegion(Region("Stun", 5f, new List<GameplayEffectDefinition> { stun }), Vector3.zero);

            gc.transform.position = Vector3.zero;
            world.Tick(); // the region's instance runs
            gc.ApplyEffect(stun); // an independent one waits behind it

            var snapshot = gc.CaptureSnapshot();
            var saved = snapshot.ActiveEffects.FindAll(r => r.Effect == stun);
            Assert.That(saved.Count, Is.EqualTo(2), "the region's running instance and the waiting one (§14.2)");
            Assert.That(saved[0].ExecutionPolicyState?.QueueIndex, Is.EqualTo(0), "QueueIndex starts at 0 (§14.3.4)");
            Assert.That(saved[1].ExecutionPolicyState?.QueueIndex, Is.EqualTo(1));

            Assert.DoesNotThrow(() => gc.RestoreSnapshot(snapshot));
            Assert.That(Count(gc, "GE_Stun"), Is.EqualTo(1), "one running instance per RunInSequence key");
            Assert.That(gc.Effects.QueuedEffects.Count, Is.EqualTo(1), "the independent one waits behind the region's");

            gc.transform.position = new Vector3(20, 0, 0);
            world.Tick(); // exit removes the region's instance; the independent one is promoted
            Assert.That(Count(gc, "GE_Stun"), Is.EqualTo(1));
            Assert.That(gc.Effects.QueuedEffects, Is.Empty);
        }

        [Test]
        public void InstantEffect_AppliedOncePerEntry_NothingRemovedOnExit()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            int executed = 0;
            gc.Effects.OnEffectExecuted += (_, __) => executed++;
            var ping = Effect("GE_Ping", DurationPolicy.Instant);
            world.AddRegion(Region("Ping", 5f, new List<GameplayEffectDefinition> { ping }), Vector3.zero);

            world.Tick();
            world.Tick();
            Assert.That(executed, Is.EqualTo(1), "once per entry, not per evaluation");

            gc.transform.position = new Vector3(20, 0, 0);
            Assert.DoesNotThrow(() => world.Tick());
            gc.transform.position = Vector3.zero;
            world.Tick();
            Assert.That(executed, Is.EqualTo(2), "applied again on re-entry");
        }

        [Test]
        public void FailedApplication_NotRetriedWhileInside()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var gated = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(gated);
            gated.Populate("GE_Gated", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0, null,
                null, new List<string> { "State.Wet" }, null);
            world.AddRegion(Region("Gate", 5f, new List<GameplayEffectDefinition> { gated }), Vector3.zero);

            world.Tick();
            Assert.That(gc.Effects.ActiveEffects, Is.Empty);
            gc.GrantTag("State.Wet");
            world.Tick();
            Assert.That(gc.Effects.ActiveEffects, Is.Empty, "not retried while the GC stays inside");
        }

        [Test]
        public void RemoveRegion_RemovesItsInstancesFromGcsInside()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var fx = Effect("GE_Fx", DurationPolicy.Infinite);
            var region = world.AddRegion(Region("R", 5f, new List<GameplayEffectDefinition> { fx }, "Zone.R"), Vector3.zero);
            world.Tick();
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(2));

            Assert.That(world.RemoveRegion(region), Is.True);

            Assert.That(gc.Effects.ActiveEffects, Is.Empty);
            Assert.That(gc.OwnedTags.HasTag("Zone.R"), Is.False);
            Assert.That(region.Occupants, Is.Empty);
        }

        [Test]
        public void GcDestroyedInside_LaterTicksAndRemovalDoNotThrow()
        {
            var gc = Actor("A", Vector3.zero);
            var other = Actor("B", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            world.Register(other);
            var region = world.AddRegion(Region("R", 5f, null, "Zone.R"), Vector3.zero);
            world.Tick();

            Object.DestroyImmediate(gc.gameObject);
            Assert.DoesNotThrow(() => world.Tick());
            Assert.That(region.Occupants, Has.Count.EqualTo(1));
            Assert.DoesNotThrow(() => world.RemoveRegion(region));
            Assert.That(other.OwnedTags.HasTag("Zone.R"), Is.False);
        }

        [Test]
        public void RegionDeclaringNeither_IsRejected()
        {
            var def = Region("Empty", 5f, new List<GameplayEffectDefinition> { null });
            Assert.That(def.IsValid, Is.False);
            Assert.Throws<UgasException>(() => new SpatialRegion(def, Vector3.zero));
            Assert.That(Region("Tags", 5f, null, "Zone.X").IsValid, Is.True);
            Assert.That(Region("Fx", 5f, new List<GameplayEffectDefinition> { Effect("GE_X", DurationPolicy.Infinite) }).IsValid, Is.True);
        }

        [Test]
        public void SceneWithRegionDeclaringNeither_FailsToLoad()
        {
            var scene = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(scene);
            scene.Populate("BadRegions", new List<ScenePlacement>(),
                new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Region("Empty", 5f, null), Origin = Vector3.zero } },
                new List<SceneSpawnPoint>());
            var world = new UgasSpatialWorld();

            UnityEngine.TestTools.LogAssert.Expect(LogType.Error, new System.Text.RegularExpressions.Regex("neither AppliedEffects nor GrantedTags"));
            Assert.Throws<UgasException>(() => SceneLoader.Load(scene, world));
            Assert.That(world.Regions, Is.Empty);
        }

        [Test]
        public void SceneUnload_RemovesRegionInstancesFromOtherScenesGcs()
        {
            var gc = Actor("Outsider", Vector3.zero); // not part of the scene
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var scene = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(scene);
            scene.Populate("Zone", new List<ScenePlacement>(),
                new List<SceneRegionPlacement> { new SceneRegionPlacement { Region = Region("Z", 5f, null, "Zone.Z"), Origin = Vector3.zero } },
                new List<SceneSpawnPoint>());

            var loaded = SceneLoader.Load(scene, world);
            world.Tick();
            Assert.That(gc.OwnedTags.HasTag("Zone.Z"), Is.True);

            loaded.Unload();
            Assert.That(gc.OwnedTags.HasTag("Zone.Z"), Is.False);
            Assert.That(gc.Effects.ActiveEffects, Is.Empty);
        }

        [Test]
        public void SceneUnload_RemovalListenerThrows_DrainsEveryRegionThenRethrows()
        {
            var gc = Actor("Outsider", Vector3.zero); // not part of the scene
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var scene = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(scene);
            scene.Populate("Zones", new List<ScenePlacement>(),
                new List<SceneRegionPlacement>
                {
                    new SceneRegionPlacement { Region = Region("Mud", 5f, null, "Zone.Mud"), Origin = Vector3.zero },
                    new SceneRegionPlacement { Region = Region("Ice", 5f, null, "Zone.Ice"), Origin = Vector3.zero },
                },
                new List<SceneSpawnPoint>());
            var loaded = SceneLoader.Load(scene, world);
            world.Tick();
            gc.Effects.OnEffectEvent += e =>
            {
                if (e.Kind == EffectEventKind.Removed) throw new System.InvalidOperationException("boom");
            };

            Assert.Throws<System.InvalidOperationException>(() => loaded.Unload());

            Assert.That(world.Regions, Is.Empty, "every region of the scene is removed");
            Assert.That(gc.OwnedTags.HasTag("Zone.Ice"), Is.False, "later regions are still released");
            Assert.That(gc.Effects.ActiveEffects, Is.Empty);
            Assert.DoesNotThrow(() => loaded.Unload(), "nothing is left to unload");
        }

        [Test]
        public void RegionRemovedByHandlerDuringEntry_LeavesNoEffects()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var a = Effect("GE_A", DurationPolicy.Infinite, "Zone.A");
            var b = Effect("GE_B", DurationPolicy.Infinite);
            var region = world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { a, b }, "Zone.Mud"), Vector3.zero);
            bool removed = false;
            gc.Effects.OnEffectEvent += e =>
            {
                if (!removed && e.Kind == EffectEventKind.Applied && e.EffectName == "GE_A")
                {
                    removed = true;
                    world.RemoveRegion(region);
                }
            };

            world.Tick();

            Assert.That(removed, Is.True);
            Assert.That(gc.Effects.ActiveEffects, Is.Empty, "nothing the region applied outlives its removal");
            Assert.That(gc.OwnedTags.HasTag("Zone.Mud"), Is.False);
            Assert.That(gc.OwnedTags.HasTag("Zone.A"), Is.False);
            Assert.That(region.Occupants, Is.Empty);
        }

        [Test]
        public void RegionRemovedByHandlerMidTick_LaterRegionsStillEvaluate()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var a = Effect("GE_A", DurationPolicy.Infinite);
            var first = world.AddRegion(Region("First", 5f, new List<GameplayEffectDefinition> { a }), Vector3.zero);
            world.AddRegion(Region("Second", 5f, null, "Zone.Second"), Vector3.zero);
            gc.Effects.OnEffectEvent += e =>
            {
                if (e.Kind == EffectEventKind.Applied && e.EffectName == "GE_A") world.RemoveRegion(first);
            };

            world.Tick();

            Assert.That(ActiveNames(gc), Is.EqualTo(new[] { "GE_Generated_RegionGrantedTags" }));
            Assert.That(gc.OwnedTags.HasTag("Zone.Second"), Is.True, "the region after the removed one is not skipped");
        }

        [Test]
        public void RegionRemovedByHandlerDuringExit_RemovesEverythingOnce()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var a = Effect("GE_A", DurationPolicy.Infinite);
            var b = Effect("GE_B", DurationPolicy.Infinite);
            var region = world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { a, b }, "Zone.Mud"), Vector3.zero);
            world.Tick();
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(3));
            gc.Effects.OnEffectEvent += e =>
            {
                if (e.Kind == EffectEventKind.Removed) world.RemoveRegion(region);
            };

            gc.transform.position = new Vector3(100f, 0f, 0f);
            world.Tick();

            Assert.That(gc.Effects.ActiveEffects, Is.Empty);
            Assert.That(gc.OwnedTags.HasTag("Zone.Mud"), Is.False);
        }

        [Test]
        public void Enter_AppliedHandlerThrows_InstanceStillTrackedAndRemovedOnExit()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var a = Effect("GE_A", DurationPolicy.Infinite);
            var b = Effect("GE_B", DurationPolicy.Infinite);
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { a, b }, "Zone.Mud"), Vector3.zero);
            bool throwing = true;
            gc.Effects.OnEffectEvent += e =>
            {
                if (throwing && e.Kind == EffectEventKind.Applied) throw new System.InvalidOperationException("boom");
            };

            Assert.Throws<System.InvalidOperationException>(() => world.Tick());
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(3), "every entry effect applied despite the throws");
            Assert.That(gc.OwnedTags.HasTag("Zone.Mud"), Is.True);

            throwing = false;
            gc.transform.position = new Vector3(100f, 0f, 0f);
            world.Tick();

            Assert.That(gc.Effects.ActiveEffects, Is.Empty, "every instance applied on entry is removed on exit");
            Assert.That(gc.OwnedTags.HasTag("Zone.Mud"), Is.False);
        }

        [Test]
        public void Enter_TagChangedHandlerThrows_GrantedTagsInstanceStillTrackedAndRemovedOnExit()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition>(), "Zone.Mud"), Vector3.zero);
            _ = gc.Effects; // initializes OwnedTags
            bool throwing = true;
            gc.OwnedTags.OnTagChanged += (tag, added) =>
            {
                if (throwing && added) throw new System.InvalidOperationException("boom");
            };

            Assert.Throws<System.InvalidOperationException>(() => world.Tick());
            Assert.That(ActiveNames(gc), Is.EqualTo(new[] { "GE_Generated_RegionGrantedTags" }));

            throwing = false;
            gc.transform.position = new Vector3(100f, 0f, 0f);
            world.Tick();

            Assert.That(gc.Effects.ActiveEffects, Is.Empty, "the instance inserted before the throw is removed on exit");
            Assert.That(gc.OwnedTags.HasTag("Zone.Mud"), Is.False);
        }

        [Test]
        public void Exit_HandlerThrows_RemovesEveryInstanceThenRethrows()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var a = Effect("GE_A", DurationPolicy.Infinite);
            var b = Effect("GE_B", DurationPolicy.Infinite);
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { a, b }, "Zone.Mud"), Vector3.zero);
            world.Tick();
            gc.Effects.OnEffectEvent += e =>
            {
                if (e.Kind == EffectEventKind.Removed) throw new System.InvalidOperationException("boom");
            };

            gc.transform.position = new Vector3(100f, 0f, 0f);
            Assert.Throws<System.InvalidOperationException>(() => world.Tick());

            Assert.That(gc.Effects.ActiveEffects, Is.Empty);
            Assert.That(gc.OwnedTags.HasTag("Zone.Mud"), Is.False);
        }

        [Test]
        public void Release_HandlerThrows_CleansEveryOccupantThenRethrows()
        {
            var first = Actor("A", Vector3.zero);
            var second = Actor("B", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(first);
            world.Register(second);
            var region = world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition>(), "Zone.Mud"), Vector3.zero);
            world.Tick();
            first.Effects.OnEffectEvent += e =>
            {
                if (e.Kind == EffectEventKind.Removed) throw new System.InvalidOperationException("boom");
            };

            Assert.Throws<System.InvalidOperationException>(() => world.RemoveRegion(region));

            Assert.That(first.OwnedTags.HasTag("Zone.Mud"), Is.False);
            Assert.That(second.OwnedTags.HasTag("Zone.Mud"), Is.False, "later occupants are still cleaned up");
        }

        [Test]
        public void Tick_RegionThrows_OtherRegionsStillProcessedThenRethrows()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var a = Effect("GE_A", DurationPolicy.Infinite);
            var b = Effect("GE_B", DurationPolicy.Infinite);
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { a }, "Zone.Mud"), Vector3.zero);
            world.AddRegion(Region("Ice", 5f, new List<GameplayEffectDefinition> { b }, "Zone.Ice"), Vector3.zero);
            gc.Effects.OnEffectEvent += e =>
            {
                if (e.Kind == EffectEventKind.Applied && e.EffectName == "GE_A") throw new System.InvalidOperationException("boom");
            };

            Assert.Throws<System.InvalidOperationException>(() => world.Tick());

            Assert.That(gc.OwnedTags.HasTag("Zone.Mud"), Is.True, "the rest of the throwing region's entry still applies");
            Assert.That(gc.OwnedTags.HasTag("Zone.Ice"), Is.True, "later regions are still processed");
        }

        [Test]
        public void ExitAfterTheRegionsInstanceEnded_LeavesAnInstanceReissuedItsHandle()
        {
            var mud = Effect("GE_Mud", DurationPolicy.Infinite);
            var burn = Effect("GE_Burn", DurationPolicy.Infinite);
            var gc = Actor("A", Vector3.zero);
            var empty = gc.CaptureSnapshot();
            var world = new UgasSpatialWorld();
            world.Register(gc);
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }), Vector3.zero);
            world.Tick();
            int regionHandle = gc.Effects.ActiveEffects[0].Handle;
            gc.RemoveEffect(regionHandle); // the region's instance ends while the GC is inside

            gc.RestoreSnapshot(empty); // back before the region's handle was issued
            var own = gc.ApplyEffect(burn);
            Assert.That(own.Handle, Is.EqualTo(regionHandle), "the restored sequence issues the handle again");

            gc.transform.position = new Vector3(20, 0, 0);
            world.Tick();
            Assert.That(Count(gc, "GE_Burn"), Is.EqualTo(1), "exit removes nothing that is not the region's");
        }

        // §12: a looping cue is named by its instance's handle; after a restore that moves the instance it is listed
        // under the new handle, and later Removes name that handle.
        [TestCase(ExecutionPolicy.RunInParallel)]
        [TestCase(ExecutionPolicy.RunInMerge)]
        public void RestoreMovingARegionInstance_ListsItsLoopingCueUnderTheNewHandle(ExecutionPolicy policy)
        {
            var glow = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(glow);
            glow.Populate("GE_Glow", DurationPolicy.Infinite, default, default, policy, 0, null,
                new List<string>(), null, new List<string> { "GameplayCue.Glow" });
            var burn = Effect("GE_Burn", DurationPolicy.Infinite);
            var src = Actor("Src", new Vector3(100, 0, 0));
            // RunInParallel: the record takes the region's handle, moving it up. RunInMerge: the region's instance
            // folds the record in and takes its handle, 2.
            src.ApplyEffect(policy == ExecutionPolicy.RunInMerge ? burn : glow);
            src.ApplyEffect(policy == ExecutionPolicy.RunInMerge ? glow : burn);
            var snapshot = src.CaptureSnapshot();

            var gc = Actor("A", Vector3.zero);
            var live = new HashSet<int>();
            gc.Effects.OnCue += (tag, type, handle) =>
            {
                if (tag != "GameplayCue.Glow") return;
                if (type == Jbltx.Ugas.Cues.CueNotifyType.Add) Assert.That(live.Add(handle), Is.True, $"Add({handle}) twice");
                else if (type == Jbltx.Ugas.Cues.CueNotifyType.Remove) Assert.That(live.Remove(handle), Is.True, $"Remove({handle}) never added");
            };
            var world = new UgasSpatialWorld();
            world.Register(gc);
            world.AddRegion(Region("Glow", 5f, new List<GameplayEffectDefinition> { glow }), Vector3.zero);
            world.Tick();

            snapshot.OwnerActorId = gc.name; // the save is loaded into another controller, so it names that one (§14.4.1)
            gc.RestoreSnapshot(snapshot);
            // A restore sends no cue (§14.4): the host takes the loops from GetActiveCues (§12.4).
            live.Clear();
            foreach (var (tag, h) in gc.Effects.GetActiveCues()) if (tag == "GameplayCue.Glow") live.Add(h);
            var handles = new HashSet<int>();
            foreach (var a in gc.Effects.ActiveEffects) if (a.Definition == glow) handles.Add(a.Handle);
            Assert.That(live, Is.EquivalentTo(handles), "each running Glow has its cue under its own handle");

            gc.transform.position = new Vector3(20, 0, 0);
            world.Tick();
            while (gc.Effects.ActiveEffects.Count > 0) gc.RemoveEffect(gc.Effects.ActiveEffects[0].Handle);
            Assert.That(live, Is.Empty, "no looping cue is left behind");
        }

        // §12.4 / §14.4 step 2: two retained instances that carry one cue tag share one loop, keyed by (GC, tag). A
        // restore that swaps their handles sends nothing, and the tag stays listed once.
        [Test]
        public void RestoreSwappingRetainedHandles_SharedLoopingCue_StaysOneLoop()
        {
            GameplayEffectDefinition Glowing(string name)
            {
                var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
                _spawned.Add(e);
                e.Populate(name, DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInMerge, 0, null,
                    new List<string>(), null, new List<string> { "GameplayCue.Glow" });
                return e;
            }
            var a = Glowing("GE_A");
            var b = Glowing("GE_B");
            var src = Actor("Src", new Vector3(100, 0, 0));
            src.ApplyEffect(b); // 1
            src.ApplyEffect(a); // 2
            var snapshot = src.CaptureSnapshot();

            var gc = Actor("A", new Vector3(3, 0, 0));
            var sent = new List<string>();
            gc.Effects.OnCue += (tag, type, handle) => sent.Add($"{type} {tag}");
            var world = new UgasSpatialWorld();
            world.Register(gc);
            world.AddRegion(Region("RA", 5f, new List<GameplayEffectDefinition> { a }), Vector3.zero);
            world.AddRegion(Region("RB", 5f, new List<GameplayEffectDefinition> { b }), new Vector3(6, 0, 0));
            world.Tick(); // A on 1, B on 2
            Assert.That(sent, Is.EqualTo(new[] { "Add GameplayCue.Glow" }), "the second carrier sends no Add");

            snapshot.OwnerActorId = gc.name; // the save is loaded into another controller, so it names that one (§14.4.1)
            gc.RestoreSnapshot(snapshot); // A folds into 2, B into 1
            Assert.That(sent, Is.EqualTo(new[] { "Add GameplayCue.Glow" }), "a restore sends no cue (§14.4)");
            Assert.That(gc.Effects.GetActiveCues().Select(c => c.Tag), Is.EqualTo(new[] { "GameplayCue.Glow" }),
                "one loop for the tag");
        }

        // A restore from a handler of a region entry would replace the membership mid-application: refused, and the
        // entry completes with the region's tags.
        [Test]
        public void RestoreFromRegionEntryHandler_IsRefused_AndTheEntryKeepsItsTags()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var mud = Effect("GE_Mud", DurationPolicy.Infinite, "State.Muddy");
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }, "Zone.Mud"), Vector3.zero);
            UgasException refused = null;
            bool tried = false;
            gc.Effects.OnEffectEvent += e =>
            {
                if (tried || e.EffectName != "GE_Generated_RegionGrantedTags" || e.Kind != EffectEventKind.Applied) return;
                tried = true;
                try { gc.RestoreSnapshot(gc.CaptureSnapshot()); }
                catch (UgasException x) { refused = x; }
            };

            world.Tick();

            Assert.That(tried, Is.True);
            Assert.That(refused, Is.Not.Null, "a restore during a region entry is refused");
            Assert.That(gc.OwnedTags.HasTag("Zone.Mud"), Is.True, "the entry keeps the region's tags");
            Assert.That(gc.OwnedTags.HasTag("State.Muddy"), Is.True);
        }

        // Each listed membership regenerates its GrantedTags effect under a new handle: a sequence with no room for
        // them is refused before anything changes (§14.4.1).
        [Test]
        public void Restore_RefusesMembershipsWhoseRegeneratedEffectsHaveNoHandleLeft()
        {
            var world = new UgasSpatialWorld();
            var a = world.AddRegion(Region("A", 5f, new List<GameplayEffectDefinition>(), "Zone.A"), Vector3.zero);
            var b = world.AddRegion(Region("B", 5f, new List<GameplayEffectDefinition>(), "Zone.B"), Vector3.zero);
            var gc = Actor("G", new Vector3(50, 0, 0));
            world.Register(gc);
            var snap = gc.CaptureSnapshot();
            snap.LastEffectHandle = int.MaxValue - 1;
            snap.Regions.Add(new Jbltx.Ugas.Persistence.RegionMembership { Region = a, AppliedEffects = new List<int>() });
            snap.Regions.Add(new Jbltx.Ugas.Persistence.RegionMembership { Region = b, AppliedEffects = new List<int>() });

            var refused = Assert.Throws<SnapshotRefusedException>(() => gc.RestoreSnapshot(snap));
            Assert.That(refused.Reason, Is.EqualTo("malformed"));
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0), "a refused load changes nothing");
            Assert.That(a.Occupants, Has.No.Member(gc));
            Assert.That(b.Occupants, Has.No.Member(gc));
        }
    
        // A document's region memberships are read back: the restored instance stays the region's and leaves on exit.
        [Test]
        public void SnapshotDocument_RoundTripsRegionMemberships()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var mud = Effect("GE_Mud", DurationPolicy.Infinite, "State.Muddy");
            var region = world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }, "Zone.Mud"), Vector3.zero);
            world.Tick();
            var doc = Conformance.SnapshotDocument.Write(gc, gc.CaptureSnapshot());

            using (var defs = new Conformance.World())
            {
                defs.Effects[mud.EffectName] = mud;
                var snap = Conformance.SnapshotDocument.Read(doc, defs, gc, null, n => n == "Mud" ? region : null);
                Assert.That(snap.Regions.Count, Is.EqualTo(1), "the membership is read");
                gc.RestoreSnapshot(snap);
            }

            Assert.That(region.Occupants, Has.Member(gc));
            Assert.That(gc.OwnedTags.HasTag("Zone.Mud"), Is.True);
            gc.transform.position = new Vector3(20, 0, 0);
            world.Tick();
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0), "exit removes the restored region instance");
        }

        // A region's RunInMerge instance that another controller merged into names that controller as its instigator.
        [Test]
        public void SnapshotDocument_NamesTheInstigatorThatMergedIntoARegionInstance()
        {
            var gc = Actor("A", Vector3.zero);
            var other = Actor("B", new Vector3(50, 0, 0));
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var mud = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(mud);
            mud.Populate("GE_Mud", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInMerge, 0, null, new List<string> { "State.Muddy" }, null, null);
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }), Vector3.zero);
            world.Tick();
            gc.ApplyEffect(mud, 1, other);

            var snap = gc.CaptureSnapshot();
            var record = snap.ActiveEffects.Find(r => r.Effect == mud);
            Assert.That(record.InstigatorIsOther, Is.True, "precondition: the merge made B the instigator");
            var doc = Conformance.SnapshotDocument.Write(gc, snap, c => c == gc ? "A" : "B");
            var written = (Dictionary<string, object>)((List<object>)doc["activeEffects"]).Find(o => (string)((Dictionary<string, object>)o)["effectClass"] == "GE_Mud");
            Assert.That(written.TryGetValue("instigatorGC", out var ig) ? ig : null, Is.EqualTo("B"));
        }

        // A capture from a removal handler during a region exit would save the region's other instances without
        // their membership, so it is refused.
        [Test]
        public void CaptureFromRegionExitHandler_IsRefused()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var a = Effect("GE_A", DurationPolicy.Infinite);
            var b = Effect("GE_B", DurationPolicy.Infinite);
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { a, b }, "Zone.Mud"), Vector3.zero);
            world.Tick();
            UgasException refused = null;
            bool tried = false;
            gc.Effects.OnEffectEvent += e =>
            {
                if (tried || e.Kind != EffectEventKind.Removed) return;
                tried = true;
                try { gc.CaptureSnapshot(); }
                catch (UgasException x) { refused = x; }
            };

            gc.transform.position = new Vector3(100f, 0f, 0f);
            world.Tick();

            Assert.That(tried, Is.True);
            Assert.That(refused, Is.Not.Null, "a capture during a region exit is refused");
            Assert.That(gc.Effects.ActiveEffects, Is.Empty, "the exit still removes every instance");
        }

        // The owner merging into a region's instance is its instigator, and the document names it.
        [Test]
        public void SnapshotDocument_NamesTheOwnerThatMergedIntoARegionInstance()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var mud = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(mud);
            mud.Populate("GE_Mud", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInMerge, 0, null, new List<string> { "State.Muddy" }, null, null);
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }), Vector3.zero);
            world.Tick();
            gc.ApplyEffect(mud, 1, gc);

            var doc = Conformance.SnapshotDocument.Write(gc, gc.CaptureSnapshot(), c => c == gc ? "A" : "B");
            var written = (Dictionary<string, object>)((List<object>)doc["activeEffects"]).Find(o => (string)((Dictionary<string, object>)o)["effectClass"] == "GE_Mud");
            Assert.That(written.TryGetValue("instigatorGC", out var ig) ? ig : null, Is.EqualTo("A"));
        }

        private sealed class ThrowOnTagMagnitude : IMagnitudeCalculation
        {
            public UgasController Gc;
            public bool Armed = true;

            public float Calculate(MagnitudeCalculationContext c)
            {
                if (Armed && Gc.OwnedTags.HasTag("Zone.Mud")) { Armed = false; throw new System.InvalidOperationException("recalculation failed"); }
                return 1f;
            }
        }

        // A restored membership tracks its regenerated GrantedTags instance even when the recalculation after it throws.
        [Test]
        public void RestoredMembership_TracksTheGeneratedInstance_WhenRecalculationThrows()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition>(), "Zone.Mud"), Vector3.zero);
            world.Tick();
            var snap = gc.CaptureSnapshot();

            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Stats", null, new List<AttributeDefinition> { new AttributeDefinition { Name = "Attack", DefaultBaseValue = 1f, Category = AttributeCategory.Statistic } });
            var fresh = Actor("B", new Vector3(50f, 0f, 0f));
            fresh.RegisterAttributeSet(new RuntimeAttributeSet(set));
            world.Register(fresh);
            var mmc = new ThrowOnTagMagnitude { Gc = fresh };
            RegisterCallback(fresh, "ThrowOnTag", mmc);
            var custom = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(custom);
            custom.Populate("GE_Custom", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Attack", Operation = ModifierOp.Add,
                    Magnitude = new MagnitudeDefinition { Type = MagnitudeType.ScalableFloat, Value = 1f, Curve = "ThrowOnTag" } } },
                null, null, null);
            fresh.ApplyEffect(custom);
            var snap2 = fresh.CaptureSnapshot();
            snap2.Regions.AddRange(snap.Regions);
            try { fresh.RestoreSnapshot(snap2); } catch (System.InvalidOperationException) { }
            Assert.That(mmc.Armed, Is.False, "precondition: the recalculation threw");
            Assert.That(fresh.OwnedTags.HasTag("Zone.Mud"), Is.True, "precondition: the tags instance was generated");

            world.Tick();

            Assert.That(fresh.OwnedTags.HasTag("Zone.Mud"), Is.False, "exit removes the regenerated tags instance");
        }

        // A callback that throws while the first restored membership regenerates its tags still leaves every later
        // membership bound, so exiting removes the later region's restored instance too.
        [Test]
        public void RestoreThrowingInAMembership_StillBindsTheLaterMemberships()
        {
            var gc = Actor("A", Vector3.zero);
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Stats", null, new List<AttributeDefinition> { new AttributeDefinition { Name = "Attack", DefaultBaseValue = 1f, Category = AttributeCategory.Statistic } });
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            var mmc = new ThrowOnTagMagnitude { Gc = gc, Armed = false };
            RegisterCallback(gc, "ThrowOnTag", mmc);
            var custom = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(custom);
            custom.Populate("GE_Custom", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Attack", Operation = ModifierOp.Add,
                    Magnitude = new MagnitudeDefinition { Type = MagnitudeType.ScalableFloat, Value = 1f, Curve = "ThrowOnTag" } } },
                null, null, null);
            gc.ApplyEffect(custom);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var mud = world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition>(), "Zone.Mud"), Vector3.zero);
            var bog = Effect("GE_Bog", DurationPolicy.Infinite, "State.Boggy");
            var bogRegion = world.AddRegion(Region("Bog", 5f, new List<GameplayEffectDefinition> { bog }), Vector3.zero);
            world.Tick();
            var snap = gc.CaptureSnapshot();
            snap.Regions.Sort((a, b) => a.Region == mud ? -1 : b.Region == mud ? 1 : 0); // Mud's membership first
            gc.transform.position = new Vector3(50f, 0f, 0f);
            world.Tick();
            Assert.That(gc.OwnedTags.HasTag("State.Boggy"), Is.False, "precondition: exited");

            mmc.Armed = true;
            Assert.Throws<System.InvalidOperationException>(() => gc.RestoreSnapshot(snap));
            Assert.That(gc.OwnedTags.HasTag("State.Boggy"), Is.True, "precondition: Bog's instance was restored");

            world.Tick();

            Assert.That(gc.OwnedTags.HasTag("State.Boggy"), Is.False, "exiting Bog removes its restored instance");
            Assert.That(gc.OwnedTags.HasTag("Zone.Mud"), Is.False);
        }

        private sealed class ApplyOnTagMagnitude : IMagnitudeCalculation
        {
            public UgasController Gc;
            public GameplayEffectDefinition Other;
            public bool Applied;

            public float Calculate(MagnitudeCalculationContext c)
            {
                if (!Applied && Gc.OwnedTags.HasTag("Zone.Mud")) { Applied = true; Gc.ApplyEffect(Other); }
                return 1f;
            }
        }

        private sealed class ReleaseOnTagMagnitude : IMagnitudeCalculation
        {
            public UgasController Gc;
            public UgasSpatialWorld World;
            public SpatialRegion Region;
            public bool Armed, Released;

            public float Calculate(MagnitudeCalculationContext c)
            {
                if (Armed && !Released && Gc.OwnedTags.HasTag("State.Muddy")) { Released = true; World.RemoveRegion(Region); }
                return 1f;
            }
        }

        // A region released by a callback during a restore, before its restored instances are bound, still takes
        // them away: no restored region effect stays without its membership.
        [Test]
        public void RegionReleasedDuringRestore_RemovesItsRestoredInstances()
        {
            var gc = Actor("A", new Vector3(50f, 0f, 0f));
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Stats", null, new List<AttributeDefinition> { new AttributeDefinition { Name = "Attack", DefaultBaseValue = 1f, Category = AttributeCategory.Statistic } });
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var mud = Effect("GE_Mud", DurationPolicy.Infinite, "State.Muddy");
            var region = world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }), Vector3.zero);
            var mmc = new ReleaseOnTagMagnitude { Gc = gc, World = world, Region = region };
            RegisterCallback(gc, "ReleaseOnTag", mmc);
            var custom = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(custom);
            custom.Populate("GE_Custom", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Attack", Operation = ModifierOp.Add,
                    Magnitude = new MagnitudeDefinition { Type = MagnitudeType.ScalableFloat, Value = 1f, Curve = "ReleaseOnTag" } } },
                null, null, null);
            gc.ApplyEffect(custom);
            gc.transform.position = Vector3.zero;
            world.Tick();
            var snap = gc.CaptureSnapshot();
            gc.transform.position = new Vector3(50f, 0f, 0f);
            world.Tick();
            Assert.That(gc.OwnedTags.HasTag("State.Muddy"), Is.False, "precondition: exited");

            mmc.Armed = true;
            gc.RestoreSnapshot(snap);

            Assert.That(mmc.Released, Is.True, "precondition: the recalculation released the region");
            Assert.That(ActiveNames(gc), Has.No.Member("GE_Mud"), "the released region's restored instance is removed");
            Assert.That(gc.OwnedTags.HasTag("State.Muddy"), Is.False);
        }

        private sealed class TickOnceMagnitude : IMagnitudeCalculation
        {
            public UgasSpatialWorld World;
            public bool Armed, Ticked;

            public float Calculate(MagnitudeCalculationContext c)
            {
                if (Armed && !Ticked) { Ticked = true; World.Tick(); }
                return 1f;
            }
        }

        // A world tick from a callback during a restore does not enter a region the snapshot does not list: no
        // region effect is applied without its membership, and the GC enters on the next tick instead.
        [Test]
        public void WorldTickDuringRestore_DoesNotEnterAnUnlistedRegion()
        {
            var gc = Actor("A", new Vector3(50f, 0f, 0f));
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Stats", null, new List<AttributeDefinition> { new AttributeDefinition { Name = "Attack", DefaultBaseValue = 1f, Category = AttributeCategory.Statistic } });
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var mud = Effect("GE_Mud", DurationPolicy.Infinite, "State.Muddy");
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }), Vector3.zero);
            var mmc = new TickOnceMagnitude { World = world };
            RegisterCallback(gc, "TickOnce", mmc);
            var custom = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(custom);
            custom.Populate("GE_Custom", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Attack", Operation = ModifierOp.Add,
                    Magnitude = new MagnitudeDefinition { Type = MagnitudeType.ScalableFloat, Value = 1f, Curve = "TickOnce" } } },
                null, null, null);
            gc.ApplyEffect(custom);
            var snap = gc.CaptureSnapshot();
            gc.transform.position = Vector3.zero;
            world.Tick();
            Assert.That(gc.OwnedTags.HasTag("State.Muddy"), Is.True, "precondition: entered");

            mmc.Armed = true;
            gc.RestoreSnapshot(snap);

            Assert.That(mmc.Ticked, Is.True, "precondition: the recalculation ticked the world");
            Assert.That(ActiveNames(gc), Has.No.Member("GE_Mud"), "no region effect without its membership");
            world.Tick();
            Assert.That(ActiveNames(gc), Has.Member("GE_Mud"), "the GC enters on the next tick");
            gc.transform.position = new Vector3(50f, 0f, 0f);
            world.Tick();
            Assert.That(ActiveNames(gc), Has.No.Member("GE_Mud"), "leaving removes it");
        }

        // Self-application into a region's RunInMerge instance names the owner; the region's own instance names no
        // instigator; both survive a document round trip.
        [Test]
        public void SnapshotDocument_KeepsSelfVersusNoInstigator_OfARegionMergeInstance()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var mud = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(mud);
            mud.Populate("GE_Mud", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInMerge, 0, null, new List<string> { "State.Muddy" }, null, null);
            var region = world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition> { mud }), Vector3.zero);
            world.Tick();
            System.Func<UgasController, string> id = c => "A";
            object InstigatorOf(Dictionary<string, object> doc) =>
                ((Dictionary<string, object>)((List<object>)doc["activeEffects"]).Find(o => (string)((Dictionary<string, object>)o)["effectClass"] == "GE_Mud"))
                    .TryGetValue("instigatorGC", out var ig) ? ig : null;

            Assert.That(InstigatorOf(Conformance.SnapshotDocument.Write(gc, gc.CaptureSnapshot(), id)), Is.Null, "a region's instance has no instigator");
            var none = Conformance.SnapshotDocument.Write(gc, gc.CaptureSnapshot(), id);

            gc.ApplyEffect(mud);
            var doc = Conformance.SnapshotDocument.Write(gc, gc.CaptureSnapshot(), id);
            Assert.That(InstigatorOf(doc), Is.EqualTo("A"), "the owner merged into it: self-applied");

            using (var defs = new Conformance.World())
            {
                defs.Effects[mud.EffectName] = mud;
                gc.RestoreSnapshot(Conformance.SnapshotDocument.Read(doc, defs, gc, null, n => n == "Mud" ? region : null));
                Assert.That(InstigatorOf(Conformance.SnapshotDocument.Write(gc, gc.CaptureSnapshot(), id)), Is.EqualTo("A"), "self survives a round trip");
                gc.RestoreSnapshot(Conformance.SnapshotDocument.Read(none, defs, gc, null, n => n == "Mud" ? region : null));
                Assert.That(InstigatorOf(Conformance.SnapshotDocument.Write(gc, gc.CaptureSnapshot(), id)), Is.Null, "no instigator survives a round trip");
            }
        }

        // A restored membership tracks its regenerated GrantedTags instance, even when the recalculation that
        // follows applies another effect.
        [Test]
        public void RestoredMembership_TracksTheGeneratedInstance_WhenRecalculationAppliesAnother()
        {
            var gc = Actor("A", Vector3.zero);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            world.AddRegion(Region("Mud", 5f, new List<GameplayEffectDefinition>(), "Zone.Mud"), Vector3.zero);
            world.Tick();
            var snap = gc.CaptureSnapshot();

            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Stats", null, new List<AttributeDefinition> { new AttributeDefinition { Name = "Attack", DefaultBaseValue = 1f, Category = AttributeCategory.Statistic } });
            var fresh = Actor("B", new Vector3(50f, 0f, 0f));
            fresh.RegisterAttributeSet(new RuntimeAttributeSet(set));
            world.Register(fresh);
            var other = Effect("GE_Other", DurationPolicy.Infinite, "State.Other");
            var mmc = new ApplyOnTagMagnitude { Gc = fresh, Other = other };
            RegisterCallback(fresh, "ApplyOnTag", mmc);
            var custom = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(custom);
            custom.Populate("GE_Custom", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Attack", Operation = ModifierOp.Add,
                    Magnitude = new MagnitudeDefinition { Type = MagnitudeType.ScalableFloat, Value = 1f, Curve = "ApplyOnTag" } } },
                null, null, null);
            fresh.ApplyEffect(custom);
            Assert.That(mmc.Applied, Is.False, "precondition: outside the region nothing is applied");
            var snap2 = fresh.CaptureSnapshot();
            snap2.Regions.AddRange(snap.Regions);
            fresh.RestoreSnapshot(snap2);
            Assert.That(mmc.Applied, Is.True, "precondition: the recalculation applied another effect");

            world.Tick();

            Assert.That(fresh.OwnedTags.HasTag("Zone.Mud"), Is.False, "exit removes the regenerated tags instance");
            Assert.That(fresh.OwnedTags.HasTag("State.Other"), Is.True, "the unrelated effect stays");
        }
}
}
