using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// SPEC §17.2/§17.4 region rules: real Box and Capsule shapes (surface inside), every entry before
    /// any exit across regions, and a region filter that reads tags granted earlier in the same evaluation.
    /// </summary>
    [TestFixture]
    public class RegionRulesTests
    {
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

        private RegionDefinition Def(string name, RegionShape shape, float radius, params string[] tags)
        {
            var so = ScriptableObject.CreateInstance<RegionDefinition>();
            _spawned.Add(so);
            so.Populate(name, shape, radius, new List<string>(tags));
            return so;
        }

        private RegionDefinition Box(Vector3 half, Quaternion rot)
        {
            var d = Def("Box", RegionShape.Box, 0f, "Zone.Box");
            d.SetBox(half, rot);
            return d;
        }

        private RegionDefinition Capsule(Vector3 p0, Vector3 p1, float radius)
        {
            var d = Def("Capsule", RegionShape.Capsule, radius, "Zone.Capsule");
            d.SetCapsule(p0, p1);
            return d;
        }

        [Test]
        public void Box_ContainsSurfacePoints_AndExcludesCornerOfBoundingSphere()
        {
            var region = new SpatialRegion(Box(new Vector3(2, 1, 3), Quaternion.identity), new Vector3(10, 0, 0));
            Assert.That(region.ContainsPoint(new Vector3(12, 0, 0)), Is.True, "on +x face");
            Assert.That(region.ContainsPoint(new Vector3(8, -1, 3)), Is.True, "on a corner");
            Assert.That(region.ContainsPoint(new Vector3(12.01f, 0, 0)), Is.False, "just outside +x face");
            Assert.That(region.ContainsPoint(new Vector3(10, 2, 0)), Is.False, "inside bounding sphere, outside box");
        }

        [Test]
        public void Box_Orientation_IsApplied()
        {
            var rot = Quaternion.Euler(0, 90, 0); // local x maps to world -z
            var region = new SpatialRegion(Box(new Vector3(3, 1, 1), rot), Vector3.zero);
            Assert.That(region.ContainsPoint(new Vector3(0, 0, 3)), Is.True, "rotated long axis surface");
            Assert.That(region.ContainsPoint(new Vector3(3, 0, 0)), Is.False, "unrotated long axis is outside");
        }

        [Test]
        public void Capsule_UsesOffsetsFromOrigin_SurfaceInside()
        {
            var origin = new Vector3(0, 0, 5);
            var region = new SpatialRegion(Capsule(new Vector3(-2, 0, 0), new Vector3(2, 0, 0), 1f), origin);
            Assert.That(region.ContainsPoint(origin + new Vector3(0, 1, 0)), Is.True, "side surface");
            Assert.That(region.ContainsPoint(origin + new Vector3(3, 0, 0)), Is.True, "end cap surface");
            Assert.That(region.ContainsPoint(origin + new Vector3(3.01f, 0, 0)), Is.False, "beyond end cap");
            Assert.That(region.ContainsPoint(origin + new Vector3(2.9f, 0.9f, 0)), Is.False, "box corner, outside cap");
            Assert.That(region.ContainsPoint(new Vector3(0, 1, 0)), Is.False, "P0/P1 are offsets, not world positions");
        }

        [Test]
        public void Sphere_SurfacePointIsInside()
        {
            var region = new SpatialRegion(Def("S", RegionShape.Sphere, 2f, "Zone.S"), Vector3.zero);
            Assert.That(region.ContainsPoint(new Vector3(0, 2, 0)), Is.True);
        }

        [Test]
        public void Tick_BoxRegion_GrantsOnlyInsideTheBox()
        {
            var world = new UgasSpatialWorld();
            var inside = Actor("In", new Vector3(2, 0, 0));
            var corner = Actor("Corner", new Vector3(0, 0.9f, 2.9f)); // within bounding sphere, outside box
            world.Register(inside);
            world.Register(corner);
            world.AddRegion(Box(new Vector3(2, 1, 1), Quaternion.identity), Vector3.zero);

            world.Tick();

            Assert.That(inside.OwnedTags.HasTag("Zone.Box"), Is.True);
            Assert.That(corner.OwnedTags != null && corner.OwnedTags.HasTag("Zone.Box"), Is.False);
        }

        [Test]
        public void Tick_StepBetweenRegionsGrantingSameTag_NeverLosesTag()
        {
            var world = new UgasSpatialWorld();
            var gc = Actor("Runner", new Vector3(0, 0, 0));
            world.Register(gc);
            // A is declared first, so the old per-region order ran A's exit before B's entry.
            world.AddRegion(Def("A", RegionShape.Sphere, 1f, "Zone.Safe"), Vector3.zero);
            world.AddRegion(Def("B", RegionShape.Sphere, 1f, "Zone.Safe"), new Vector3(10, 0, 0));
            world.Tick();
            Assert.That(gc.OwnedTags.HasTag("Zone.Safe"), Is.True);

            var losses = 0;
            gc.OwnedTags.OnTagChanged += (tag, present) => { if (!present) losses++; };
            gc.transform.position = new Vector3(10, 0, 0);
            world.Tick();

            Assert.That(gc.OwnedTags.HasTag("Zone.Safe"), Is.True);
            Assert.That(losses, Is.EqualTo(0), "no 1→0 transition while stepping between regions");
        }

        [Test]
        public void Tick_NestedFromEntryHandler_IsCoalesced_AndNeverLosesSharedTag()
        {
            var world = new UgasSpatialWorld();
            var gc = Actor("Runner", Vector3.zero);
            world.Register(gc);
            world.AddRegion(Def("A", RegionShape.Sphere, 1f, "Zone.Safe"), Vector3.zero);
            // B applies a marker effect before its generated Zone.Safe effect; the marker's handler re-ticks
            // the world (as an additive scene load would) mid-entry.
            var marker = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(marker);
            marker.Populate("GE_Marker", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0, null,
                new List<string> { "Zone.B.Marker" }, null, null);
            var b = Def("B", RegionShape.Sphere, 1f, "Zone.Safe");
            b.SetAppliedEffects(new List<GameplayEffectDefinition> { marker });
            world.AddRegion(b, new Vector3(10, 0, 0));
            world.Tick();
            Assert.That(gc.OwnedTags.HasTag("Zone.Safe"), Is.True);

            var losses = 0;
            var nested = 0;
            gc.OwnedTags.OnTagChanged += (tag, present) =>
            {
                if (tag == gc.TagRegistry.Find("Zone.Safe") && !present) losses++;
                if (tag == gc.TagRegistry.Find("Zone.B.Marker") && present) { nested++; world.Tick(); }
            };
            gc.transform.position = new Vector3(10, 0, 0);
            world.Tick();

            Assert.That(nested, Is.EqualTo(1));
            Assert.That(gc.OwnedTags.HasTag("Zone.Safe"), Is.True);
            Assert.That(gc.OwnedTags.HasTag("Zone.B.Marker"), Is.True);
            Assert.That(losses, Is.EqualTo(0), "a nested tick must not run A's exit before B's entry finishes");
        }

        [Test]
        public void Tick_NestedTickQueuedThenHandlerThrows_StillRunsQueuedPass_ThenRethrows()
        {
            var world = new UgasSpatialWorld();
            var gc = Actor("Runner", Vector3.zero);
            world.Register(gc);
            var marker = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(marker);
            marker.Populate("GE_Marker", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0, null,
                new List<string> { "Zone.A.Marker" }, null, null);
            var a = Def("A", RegionShape.Sphere, 1f, "Zone.A");
            a.SetAppliedEffects(new List<GameplayEffectDefinition> { marker });
            world.AddRegion(a, Vector3.zero);
            var lateRegion = Def("Late", RegionShape.Sphere, 1f, "Zone.Late");
            _ = gc.Effects; // initialises the tag container before subscribing

            // The marker's handler adds a region (first evaluated next pass), queues a nested Tick, then throws.
            gc.OwnedTags.OnTagChanged += (tag, present) =>
            {
                if (tag != gc.TagRegistry.Find("Zone.A.Marker") || !present) return;
                world.AddRegion(lateRegion, Vector3.zero);
                world.Tick();
                throw new System.InvalidOperationException("handler failed");
            };

            Assert.Throws<System.InvalidOperationException>(() => world.Tick());
            Assert.That(gc.OwnedTags.HasTag("Zone.Late"), Is.True, "the queued pass must still apply the new region");
        }

        [Test]
        public void Tick_HandlerThrowsAndRequeuesEveryPass_Terminates()
        {
            var world = new UgasSpatialWorld();
            var gc = Actor("Runner", Vector3.zero);
            world.Register(gc);
            world.AddRegion(Def("A", RegionShape.Sphere, 1f, "Zone.A"), Vector3.zero);
            world.Tick(); // inside A: initialises the tag container before subscribing
            var calls = 0;
            gc.OwnedTags.OnTagChanged += (tag, present) =>
            {
                if (tag != gc.TagRegistry.Find("Zone.A")) return;
                calls++;
                // Move so every pass changes occupancy and fires this handler again.
                gc.transform.position = present ? new Vector3(10, 0, 0) : Vector3.zero;
                world.Tick();
                throw new System.InvalidOperationException("always");
            };

            gc.transform.position = new Vector3(10, 0, 0);
            Assert.Throws<System.InvalidOperationException>(() => world.Tick());
            Assert.That(calls, Is.LessThan(20), "a throwing, re-queuing handler must not loop forever");
        }

        [Test]
        public void Tick_FilterSeesTagGrantedEarlierInSameEvaluation()
        {
            var world = new UgasSpatialWorld();
            var gc = Actor("Diver", Vector3.zero);
            world.Register(gc);
            world.AddRegion(Def("Water", RegionShape.Sphere, 5f, "State.Wet"), Vector3.zero);
            var shock = Def("Shock", RegionShape.Sphere, 5f, "State.Shocked");
            shock.SetFilter(new List<string> { "State.Wet" }, null);
            world.AddRegion(shock, Vector3.zero);

            world.Tick();

            Assert.That(gc.OwnedTags.HasTag("State.Shocked"), Is.True, "Shock's filter sees Wet granted by Water this tick");
        }

        [Test]
        public void Tick_FilterSeesTagOfRegionBeingLeft_SinceExitsComeLast()
        {
            var world = new UgasSpatialWorld();
            var gc = Actor("Diver", Vector3.zero);
            world.Register(gc);
            world.AddRegion(Def("Water", RegionShape.Sphere, 1f, "State.Wet"), Vector3.zero);
            var shock = Def("Shock", RegionShape.Sphere, 1f, "State.Shocked");
            shock.SetFilter(new List<string> { "State.Wet" }, null);
            world.AddRegion(shock, new Vector3(10, 0, 0));
            world.Tick();

            gc.transform.position = new Vector3(10, 0, 0); // leave Water, enter Shock in one tick
            world.Tick();

            Assert.That(gc.OwnedTags.HasTag("State.Shocked"), Is.True);
            Assert.That(gc.OwnedTags.HasTag("State.Wet"), Is.False);
        }

        [Test]
        public void ExcludeTags_KeepsMatchingGcOut_AndLosingMatchIsAnExit()
        {
            var world = new UgasSpatialWorld();
            var gc = Actor("Ghost", Vector3.zero);
            world.Register(gc);
            var def = Def("Holy", RegionShape.Sphere, 5f, "Zone.Holy");
            def.SetFilter(null, new List<string> { "Creature.Undead" });
            world.AddRegion(def, Vector3.zero);

            world.Tick();
            Assert.That(gc.OwnedTags.HasTag("Zone.Holy"), Is.True);

            gc.GrantTag("Creature.Undead.Ghost"); // hierarchical match
            world.Tick();
            Assert.That(gc.OwnedTags.HasTag("Zone.Holy"), Is.False, "stops matching Filter while inside = left");
        }
    }
}
