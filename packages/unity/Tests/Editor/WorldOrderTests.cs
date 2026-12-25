using System;
using System.Collections.Generic;
using System.Globalization;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// SPEC §9.3 rule 4 and §10.7 rule 8 across controllers: controllers in one <see cref="UgasWorld"/> share a
    /// clock, and at one instant every wait (in the order it began waiting), then every periodic execution, then
    /// every expiry is processed, each group in world-wide order, whatever controller owns it and whichever
    /// controller was created first.
    /// </summary>
    [TestFixture]
    public class WorldOrderTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController Controller(string name, float charisma = 10f, float health = 100f)
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Charisma", DefaultBaseValue = charisma, Category = AttributeCategory.Statistic },
                new AttributeDefinition { Name = "Health", DefaultBaseValue = health, Category = AttributeCategory.Statistic },
            });
            var go = new GameObject(name);
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            return gc;
        }

        private GameplayEffectDefinition Effect(string name, float duration, double period, string attribute, MagnitudeDefinition magnitude)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(duration),
                new PeriodDefinition { Period = period }, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = magnitude } },
                null, null, null);
            return e;
        }

        private GameplayEffectDefinition Instant(string name)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(1f) } },
                null, null, null);
            return e;
        }

        private static AbilityTaskDefinition Task(string type, string key, string value) =>
            new AbilityTaskDefinition { Type = type, Params = new List<TaskParam> { new TaskParam { Key = key, Value = value } } };

        private void Grant(UgasController gc, string name, params AbilityTaskDefinition[] tasks)
        {
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate(name, default, new List<AbilityTaskDefinition>(tasks), null, null);
            gc.GrantAbility(so);
        }

        private static readonly MagnitudeDefinition SourceCharisma = new MagnitudeDefinition
        {
            Type = MagnitudeType.AttributeBased, BackingAttribute = "Charisma", Source = MagnitudeSource.Source, Coefficient = 1f,
        };

        // E07: Fanfare (+10 Charisma for 2) on the bard; Song (bard's Charisma to the ally's Health, every 1 for 3).
        private (UgasController bard, UgasController ally, UgasWorld world) Song(bool allyFirst, bool share = true)
        {
            UgasController bard, ally;
            if (allyFirst) { ally = Controller("ally"); bard = Controller("bard"); }
            else { bard = Controller("bard"); ally = Controller("ally"); }
            var world = new UgasWorld();
            if (share) { world.Add(bard); world.Add(ally); }
            var fanfare = Effect("Fanfare", 2f, 0, "Charisma", MagnitudeDefinition.Scalable(10f));
            var song = Effect("Song", 3f, 1.0, "Health", SourceCharisma);
            bard.ApplyEffect(fanfare);
            ally.ApplyEffect(song, 1, bard, null);
            return (bard, ally, world);
        }

        private static void Run(UgasWorld world, double total, string mode)
        {
            switch (mode)
            {
                case "One":
                    world.Tick((float)total);
                    break;
                case "Tenths":
                    for (int i = 0; i < (int)Math.Round(total * 10); i++) world.Tick(0.1f);
                    break;
                case "Landing":
                    for (int i = 0; i < (int)Math.Round(total); i++) world.Tick(1f);
                    break;
            }
            world.CloseInstant();
        }

        private static readonly string[] Modes = { "One", "Tenths", "Landing" };

        [Test]
        public void ExecutionOnOneController_PrecedesExpiryOnAnother_WhicheverWasCreatedFirst(
            [ValueSource(nameof(Modes))] string mode, [Values(false, true)] bool allyFirst)
        {
            var (bard, ally, world) = Song(allyFirst);
            Run(world, 2.5, mode);
            Assert.That(ally.GetBaseValue("Health"), Is.EqualTo(140f), "the execution at 2 reads Fanfare, expiring at 2");
            Assert.That(bard.GetCurrentValue("Charisma"), Is.EqualTo(10f));
            Run(world, 1.0, mode);
            Assert.That(ally.GetBaseValue("Health"), Is.EqualTo(150f));
        }

        [Test]
        public void Add_Throws_WhenActiveEffectsWouldBeRetimed([Values(0f, 1_000_000f)] float worldClock)
        {
            // Running effects are never moved onto another clock: the join is refused and nothing changes.
            var gc = Controller("old");
            gc.World.Tick(0.5f);
            gc.ApplyEffect(Effect("Buff", 1f, 0.25, "Charisma", MagnitudeDefinition.Scalable(10f)));
            var old = gc.World;
            var world = new UgasWorld();
            if (worldClock > 0f) { world.Tick(worldClock); world.CloseInstant(); }
            Assert.Throws<InvalidOperationException>(() => world.Add(gc));
            Assert.That(gc.World, Is.SameAs(old));
            CollectionAssert.AreEqual(new[] { gc.Effects }, old.Members);
            Assert.That(world.Members, Is.Empty);
        }

        [Test]
        public void Add_Throws_WhenAWaitIsPendingOnAnotherClock()
        {
            var gc = Controller("old");
            Grant(gc, "GA_Wait", Task("WaitDelay", "Duration", "2"));
            gc.World.Tick(0.5f);
            Assert.That(gc.TryActivateAbilityByName("GA_Wait"), Is.True);
            Assert.Throws<InvalidOperationException>(() => new UgasWorld().Add(gc));
        }

        [Test]
        public void Add_AnEmptyController_FromAnotherClock_IsAllowed()
        {
            var gc = Controller("idle");
            gc.World.Tick(3f);
            var world = new UgasWorld();
            world.Add(gc);
            Assert.That(gc.World, Is.SameAs(world));
            Assert.That(gc.Effects.Now, Is.EqualTo(0.0));
        }

        [Test]
        public void RemovingTheLoneMember_MovesItOut_SoALaterJoinerDoesNotAdvanceIt()
        {
            var a = Controller("a");
            var b = Controller("b");
            var old = a.World;
            old.Remove(a.Effects);
            Assert.That(a.World, Is.Not.SameAs(old));
            Assert.That(old.Members, Is.Empty);
            CollectionAssert.AreEqual(new[] { a.Effects }, a.World.Members);
            old.Add(b);
            b.Tick(1f);
            Assert.That(a.Effects.Now, Is.EqualTo(0.0));
            Assert.That(b.Effects.Now, Is.EqualTo(1.0).Within(1e-12));
        }

        [Test]
        public void EveryLiveSystem_BelongsToExactlyOneWorld()
        {
            var a = Controller("a");
            var b = Controller("b");
            var c = Controller("c");
            var world = new UgasWorld();
            world.Add(a);
            world.Add(b);
            world.Add(c);
            world.Remove(b.Effects);
            world.Remove(a.Effects);
            world.Remove(c.Effects);
            foreach (var g in new[] { a, b, c })
            {
                CollectionAssert.Contains(g.World.Members, g.Effects);
                foreach (var other in new[] { a, b, c })
                    if (other != g) CollectionAssert.DoesNotContain(other.World.Members, g.Effects);
                CollectionAssert.DoesNotContain(world.Members, g.Effects);
            }
            Assert.That(world.Members, Is.Empty);
        }

        [Test]
        public void SeparateWorlds_KeepTheirOwnOrder()
        {
            // Without a shared world the bard, ticked first, expires Fanfare before the ally executes: the gap
            // the shared world closes. Kept to pin that a lone controller is unchanged.
            var (bard, ally, _) = Song(allyFirst: false, share: false);
            bard.Tick(2f);
            ally.Tick(2f);
            bard.Effects.CloseInstant();
            ally.Effects.CloseInstant();
            Assert.That(ally.GetBaseValue("Health"), Is.EqualTo(130f));
        }

        [Test]
        public void ControllerTick_AdvancesTheWholeWorld()
        {
            var (bard, ally, world) = Song(allyFirst: false);
            ally.Tick(2.5f);
            Assert.That(world.Now, Is.EqualTo(2.5).Within(1e-12));
            Assert.That(bard.Effects.Now, Is.EqualTo(2.5).Within(1e-12));
            Assert.That(ally.GetBaseValue("Health"), Is.EqualTo(140f));
        }

        [Test]
        public void Executions_RunInWorldActivationOrder_AcrossControllers()
        {
            var a = Controller("a");
            var b = Controller("b");
            var world = new UgasWorld();
            world.Add(a);
            world.Add(b);
            var log = new List<string>();
            // OnEffectExecuted runs as each execution happens; OnEffectEvent is held until the instant commits.
            a.Effects.OnEffectExecuted += (def, _) => log.Add("a:" + def.EffectName);
            b.Effects.OnEffectExecuted += (def, _) => log.Add("b:" + def.EffectName);
            var tick = Effect("Tick", 5f, 1.0, "Health", MagnitudeDefinition.Scalable(1f));
            var tock = Effect("Tock", 5f, 1.0, "Health", MagnitudeDefinition.Scalable(1f));
            b.ApplyEffect(tick);
            a.ApplyEffect(tock);
            b.ApplyEffect(tock);
            world.Tick(1f);
            world.CloseInstant();
            CollectionAssert.AreEqual(new[] { "b:Tick", "a:Tock", "b:Tock" }, log);
        }

        [Test]
        public void ControllerDestroyedDuringAnOperation_LeavesTheWorld_AndRunsNoMoreEffects()
        {
            var a = Controller("a");
            var b = Controller("b");
            var world = new UgasWorld();
            world.Add(a);
            world.Add(b);
            var log = new List<string>();
            var aEffects = a.Effects;
            var onDestroy = typeof(UgasController).GetMethod("OnDestroy", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
            aEffects.OnEffectExecuted += (def, _) =>
            {
                log.Add("a:" + def.EffectName);
                // Destroyed mid-operation. EditMode does not call OnDestroy; invoke it as the engine would.
                onDestroy.Invoke(a, null);
            };
            b.Effects.OnEffectExecuted += (def, _) => log.Add("b:" + def.EffectName);
            var pulse = Effect("Pulse", 10f, 1.0, "Health", MagnitudeDefinition.Scalable(1f));
            a.ApplyEffect(pulse);
            b.ApplyEffect(pulse);
            world.Tick(1f);
            world.CloseInstant();
            world.Tick(1f);
            world.CloseInstant();
            world.Tick(1f);
            world.CloseInstant();
            CollectionAssert.AreEqual(new[] { "a:Pulse", "b:Pulse", "b:Pulse", "b:Pulse" }, log);
            CollectionAssert.DoesNotContain(world.Members, aEffects);
        }

        [Test]
        public void Waits_CompleteInTheOrderTheyBeganWaiting_AcrossControllers([ValueSource(nameof(Modes))] string mode)
        {
            var first = Controller("first");
            var second = Controller("second");
            var world = new UgasWorld();
            world.Add(first);
            world.Add(second);
            var log = new List<string>();
            foreach (var gc in new[] { first, second })
            {
                var who = gc.name;
                var hit = Instant("Hit");
                gc.RegisterEffect(hit);
                // OnEffectExecuted runs as each execution happens; OnEffectEvent is held until the instant commits.
                gc.Effects.OnEffectExecuted += (def, _) =>
                {
                    if (def.EffectName == "Hit") log.Add(who);
                    if (def.EffectName == "Tick" && gc.Effects.Now > 1.5) log.Add("execution");
                };
                Grant(gc, "GA_Wait", Task("WaitDelay", "Duration", "2"), Task("ApplyEffectToOwner", "EffectClass", "Hit"));
            }
            // A periodic execution due at the same instant comes after both waits.
            first.ApplyEffect(Effect("Tick", 5f, 1.0, "Health", MagnitudeDefinition.Scalable(1f)));
            // The later-created controller begins waiting first.
            Assert.That(second.TryActivateAbilityByName("GA_Wait"), Is.True);
            Assert.That(first.TryActivateAbilityByName("GA_Wait"), Is.True);
            Run(world, 2.0, mode);
            CollectionAssert.AreEqual(new[] { "second", "first", "execution" }, log);
        }

        [Test]
        public void Add_OnTheSameClock_KeepsDeadlines_AndOrdersAfterTheWorld()
        {
            var a = Controller("a");
            var b = Controller("b");
            var world = new UgasWorld();
            world.Add(a);
            world.Tick(1f); // the world's clock reads 1
            b.Tick(1f);     // and so does b's own
            var log = new List<string>();
            a.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Expired) log.Add("a @" + e.DueTime.ToString(CultureInfo.InvariantCulture)); };
            b.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Expired) log.Add("b @" + e.DueTime.ToString(CultureInfo.InvariantCulture)); };
            var buff = Effect("Buff", 2f, 0, "Charisma", MagnitudeDefinition.Scalable(1f));
            b.ApplyEffect(buff); // expires at 3 on b's clock
            a.ApplyEffect(buff); // expires at 3 on the world's clock
            world.Add(b);        // same reading, so nothing moves; b's instance orders after a's
            world.Tick(2f);
            world.CloseInstant();
            CollectionAssert.AreEqual(new[] { "a @3", "b @3" }, log);
        }

        [Test]
        public void Snapshot_CapturedInASharedWorld_ClosesTheWorldInstant_AndRestores()
        {
            var (bard, ally, world) = Song(allyFirst: false);
            world.Tick(2f);
            // Capturing the bard closes the instant of the whole world: the ally's execution at 2 still reads Fanfare.
            bard.CaptureSnapshot();
            var snap = ally.CaptureSnapshot();
            Assert.That(ally.GetBaseValue("Health"), Is.EqualTo(140f));
            Assert.That(snap.ActiveEffects.Count, Is.EqualTo(1));

            // Restore into a fresh ally in the same world: Song resumes with 1 left and reads the bard at 3.
            var restored = Controller("restored");
            world.Add(restored);
            restored.RegisterEffect(ally.Effects.ActiveEffects[0].Definition);
            ally.RemoveEffect(ally.Effects.ActiveEffects[0].Handle);
            snap.OwnerActorId = restored.name; // the save is loaded into another controller, so it names that one (§14.4.1)
            restored.RestoreSnapshot(snap);
            Assert.That(restored.GetBaseValue("Health"), Is.EqualTo(140f));
            world.Tick(1f);
            world.CloseInstant();
            Assert.That(restored.GetBaseValue("Health"), Is.EqualTo(150f), "the last execution, at Song's expiry, reads Charisma 10");
            Assert.That(restored.Effects.ActiveEffects.Count, Is.EqualTo(0));
        }

        [Test]
        public void PostCommitSubscribers_OnEveryMember_SeeNoOperationInProgress([Values(false, true)] bool bFirst)
        {
            var a = Controller("a");
            var b = Controller("b");
            var world = new UgasWorld();
            if (bFirst) { world.Add(b); world.Add(a); } else { world.Add(a); world.Add(b); }
            var buff = Effect("Buff", 1f, 0, "Charisma", MagnitudeDefinition.Scalable(1f));
            a.ApplyEffect(buff);
            b.ApplyEffect(buff);
            var seen = new List<string>();
            a.Effects.OnEffectEvent += e =>
            {
                if (e.Kind != EffectEventKind.Expired) return;
                seen.Add("a " + world.OperationInProgress);
                a.CaptureSnapshot();
            };
            b.Effects.OnEffectEvent += e =>
            {
                if (e.Kind != EffectEventKind.Expired) return;
                seen.Add("b " + world.OperationInProgress);
                b.CaptureSnapshot();
            };
            world.Tick(1f);
            world.CloseInstant();
            CollectionAssert.AreEquivalent(new[] { "a False", "b False" }, seen);
        }

        // Unity's Mono does not count allocations in GC.GetAllocatedBytesForCurrentThread (it reports 0), so
        // the check uses the test framework's GC.Alloc recorder instead.
        private static NUnit.Framework.Constraints.IResolveConstraint NotAllocating =>
            new NUnit.Framework.Constraints.NotConstraint(new UnityEngine.TestTools.Constraints.AllocatingGCMemoryConstraint());

        [Test]
        public void IdleTick_DoesNotAllocate()
        {
            var solo = Controller("Solo");
            var a = Controller("A");
            var b = Controller("B");
            var world = new UgasWorld();
            world.Add(a);
            world.Add(b);
            for (int i = 0; i < 100; i++) { solo.Tick(0.016f); solo.World.Tick(0.016f); world.Tick(0.016f); world.CloseInstant(); }

            Assert.That(() => { for (int i = 0; i < 1000; i++) solo.Tick(0.016f); },
                NotAllocating, "controller Tick");
            Assert.That(() => { for (int i = 0; i < 1000; i++) solo.World.Tick(0.016f); },
                NotAllocating, "singleton world");
            Assert.That(() => { for (int i = 0; i < 1000; i++) { world.Tick(0.016f); world.CloseInstant(); } },
                NotAllocating, "two-member world");
        }
    }
}
