using System;
using System.Collections.Generic;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Cues;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// SPEC §4.3 Destruction Cleanup: <see cref="UgasController.RequestDestroy"/> removes the queue first so no waiting
    /// instance starts, keeps a live Source read at the value it has once the attempts are cancelled, and leaves a GC
    /// that holds nothing and accepts nothing.
    /// </summary>
    [TestFixture]
    public class DestructionRequestTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController Controller(string attribute, float value)
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = attribute, DefaultBaseValue = value, Category = AttributeCategory.Statistic },
            });
            var go = new GameObject("gc");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            return gc;
        }

        private GameplayEffectDefinition Effect(string name, DurationPolicy policy, string attribute, MagnitudeDefinition magnitude,
            ExecutionPolicy execution = ExecutionPolicy.RunInParallel, float duration = 0f, string tag = null)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, policy == DurationPolicy.HasDuration ? MagnitudeDefinition.Scalable(duration) : default,
                default, execution, 0,
                attribute == null ? null : new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = magnitude },
                }, tag == null ? null : new List<string> { tag }, null, null);
            return e;
        }

        [Test]
        public void RequestDestroy_RemovesTheQueueFirst_AndNoWaitingInstanceStarts()
        {
            var gc = Controller("Health", 100f);
            var bleed = Effect("Bleed", DurationPolicy.HasDuration, "Health", MagnitudeDefinition.Scalable(-5f),
                ExecutionPolicy.RunInSequence, 2f, "State.Bleeding");
            gc.ApplyEffect(bleed);
            gc.ApplyEffect(bleed);
            gc.ApplyEffect(bleed);
            var log = new List<EffectEventKind>();
            gc.Effects.OnEffectEvent += e => log.Add(e.Kind);

            gc.RequestDestroy();

            Assert.That(gc.IsDestroyed, Is.True);
            Assert.That(log, Is.EqualTo(new[] { EffectEventKind.Removed, EffectEventKind.Removed, EffectEventKind.Removed }),
                "three ordinary removals, and no queued instance applied");
            Assert.That(gc.Effects.ActiveEffects.Count + gc.Effects.QueuedEffects.Count, Is.Zero);
            Assert.That(gc.OwnedTags.HasTag("State.Bleeding"), Is.False);
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(100f));
        }

        [Test]
        public void RequestDestroy_KeepsALiveSourceRead_AndRemovingTheSourceEffectsMovesNothing()
        {
            var mage = Controller("Power", 30f);
            var ally = Controller("Health", 50f);
            mage.ApplyEffect(Effect("Boost", DurationPolicy.Infinite, "Power", MagnitudeDefinition.Scalable(10f)));
            ally.ApplyEffect(Effect("Aura", DurationPolicy.Infinite, "Health", new MagnitudeDefinition
            {
                Type = MagnitudeType.AttributeBased, BackingAttribute = "Power", Source = MagnitudeSource.Source, Coefficient = 1f,
            }), 1, mage, null);
            Assert.That(ally.GetCurrentValue("Health"), Is.EqualTo(90f));

            mage.RequestDestroy();

            Assert.That(mage.GetCurrentValue("Power"), Is.EqualTo(30f), "the destroyed GC reads its Base Values");
            Assert.That(ally.GetCurrentValue("Health"), Is.EqualTo(90f), "Aura keeps 40, the value at the cut");
        }

        [Test]
        public void CallsOnADestroyedController_ChangeNothing()
        {
            var goblin = Controller("Health", 100f);
            var hero = Controller("Health", 100f);
            var hit = Effect("Hit", DurationPolicy.Instant, "Health", MagnitudeDefinition.Scalable(-10f));
            var ability = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(ability);
            ability.Populate("GA_Taunt", default, new List<AbilityTaskDefinition>(), null, null);
            goblin.RequestDestroy();

            var heroEvents = new List<EffectEventKind>();
            hero.Effects.OnEffectEvent += e => heroEvents.Add(e.Kind);
            Assert.That(goblin.ApplyEffect(hit), Is.Null);
            Assert.That(goblin.GetCurrentValue("Health"), Is.EqualTo(100f));
            hero.ApplyEffect(hit, 1, goblin, null);
            Assert.That(hero.GetCurrentValue("Health"), Is.EqualTo(100f), "no application in the name of a destroyed GC");
            Assert.That(heroEvents, Is.EqualTo(new[] { EffectEventKind.Rejected }));
            Assert.That(goblin.GrantAbility(ability).IsValid, Is.False);
            Assert.That(goblin.TryActivateAbilityByName("GA_Taunt"), Is.False);
            Assert.Throws<SnapshotRefusedException>(() => goblin.RestoreSnapshot(hero.CaptureSnapshot()));
            Assert.DoesNotThrow(() => goblin.RequestDestroy(), "a second request does nothing");
        }
        private GameplayAbility Grant(UgasController gc, string name, params AbilityTaskDefinition[] tasks)
        {
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate(name, default, new List<AbilityTaskDefinition>(tasks), null, null);
            return gc.GetAbility(gc.GrantAbility(so));
        }

        private static AbilityTaskDefinition Task(string type, string key, string value) =>
            new AbilityTaskDefinition { Type = type, Params = new List<TaskParam> { new TaskParam { Key = key, Value = value } } };

        private sealed class RequestDestroyCalc : IExecutionCalculation
        {
            public bool DestroyedInside = true;
            public void Execute(ExecutionContext ctx)
            {
                var gc = (UgasController)ctx.Target;
                gc.RequestDestroy();
                DestroyedInside = gc.IsDestroyed;
                ctx.AddToTarget("Health", -10f);
            }
        }

        private static void HostTeardown(UgasController gc) =>
            // EditMode does not call OnDestroy; invoke it as the engine would.
            typeof(UgasController).GetMethod("OnDestroy", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
                .Invoke(gc, null);

        [Test]
        public void ARequestFromInsideAnApplication_IsCarriedOutOnceTheApplicationSettles()
        {
            var gc = Controller("Health", 100f);
            gc.ApplyEffect(Effect("Buff", DurationPolicy.Infinite, "Health", MagnitudeDefinition.Scalable(10f), tag: "State.Buffed"));
            var calc = new RequestDestroyCalc();
            gc.RegisterExecution("RequestDestroy", calc);
            var hit = Effect("Hit", DurationPolicy.Instant, null, default);
            hit.SetExecutionClass("RequestDestroy");

            gc.ApplyEffect(hit);

            Assert.That(calc.DestroyedInside, Is.False, "the cleanup waits for the open application");
            Assert.That(gc.IsDestroyed, Is.True);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.Zero);
            Assert.That(gc.OwnedTags.HasTag("State.Buffed"), Is.False);
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(90f), "the application wrote before the cleanup");
        }

        [Test]
        public void APeriodicExecution_ReadsTheSourceValueKeptAtTheDestruction()
        {
            var mage = Controller("Power", 30f);
            var ally = Controller("Health", 0f);
            mage.ApplyEffect(Effect("Boost", DurationPolicy.Infinite, "Power", MagnitudeDefinition.Scalable(10f)));
            var regen = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(regen);
            regen.Populate("Regen", DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1.0 }, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition
                    {
                        Attribute = "Health", Operation = ModifierOp.Add,
                        Magnitude = new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "Power", Source = MagnitudeSource.Source, Coefficient = 1f },
                    },
                }, null, null, null);
            ally.ApplyEffect(regen, 1, mage, null);

            mage.RequestDestroy();
            ally.Tick(1.5f);

            Assert.That(ally.GetBaseValue("Health"), Is.EqualTo(40f), "the execution reads Power 40, the value at the cut");
        }

        [Test]
        public void TheEffectsSystemRefusesAnApplicationToADestroyedController()
        {
            var gc = Controller("Health", 100f);
            var buff = Effect("Buff", DurationPolicy.Infinite, "Health", MagnitudeDefinition.Scalable(10f), tag: "State.Buffed");
            gc.RequestDestroy();

            Assert.That(gc.Effects.ApplyEffect(buff), Is.Null);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.Zero);
            Assert.That(gc.OwnedTags.HasTag("State.Buffed"), Is.False);
        }

        [Test]
        public void AThrowingRemovalCallback_DoesNotStopTheCleanup()
        {
            var gc = Controller("Health", 100f);
            gc.ApplyEffect(Effect("Buff", DurationPolicy.Infinite, "Health", MagnitudeDefinition.Scalable(10f), tag: "State.Buffed"));
            var ability = Grant(gc, "GA_Idle");
            gc.GrantTag("State.Ready");
            gc.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Removed) throw new InvalidOperationException("boom"); };

            Assert.Throws<InvalidOperationException>(() => gc.RequestDestroy());

            Assert.That(gc.IsDestroyed, Is.True);
            Assert.That(gc.GetAbility(ability.Handle), Is.Null, "the grants are removed");
            Assert.That(gc.OwnedTags.IsEmpty, Is.True);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.Zero);
        }

        [Test]
        public void TheLooseTagsGo_AfterTheRegionInstancesAndBeforeTheOwnedTagsInstance()
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition> { new AttributeDefinition { Name = "Health", DefaultBaseValue = 1f } });
            var config = ScriptableObject.CreateInstance<GameplayControllerConfig>();
            _spawned.Add(config);
            config.SetAttributeSets(new List<AttributeSetDefinition> { set });
            config.Populate(new List<string> { "Unit" }, new List<GameplayControllerConfig.StartingAttribute>(), ControllerReplication.Mixed, "Soldier");
            var go = new GameObject("gc");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.Bootstrap(config);
            gc.GrantTag("Rank.Elite");
            var removed = new List<int>();
            gc.OwnedTags.OnTagChanged += (tag, present) => { if (!present) removed.Add(tag.Id); };

            gc.RequestDestroy();

            var registry = gc.OwnedTags.Registry;
            Assert.That(removed, Is.EqualTo(new[] { registry.Find("Rank.Elite").Id, registry.Find("Unit").Id }));
            Assert.That(gc.OwnedTags.IsEmpty, Is.True, "a destroyed GC holds no tag");
        }

        [Test]
        public void AHostTeardownOfALiveController_IsADestructionRequestWithItsEvents()
        {
            var gc = Controller("Health", 100f);
            gc.ApplyEffect(Effect("Buff", DurationPolicy.Infinite, "Health", MagnitudeDefinition.Scalable(10f), tag: "State.Buffed"));
            var log = new List<EffectEventKind>();
            gc.Effects.OnEffectEvent += e => log.Add(e.Kind);

            HostTeardown(gc);

            Assert.That(log, Is.EqualTo(new[] { EffectEventKind.Removed }));
            Assert.That(gc.IsDestroyed, Is.True);
        }

        [Test]
        public void EndAbilityPartwayThroughTheSequence_RunsTheRemainingCleanupTasks()
        {
            var gc = Controller("Health", 100f);
            var buff = Effect("GE_Buff", DurationPolicy.Infinite, "Health", MagnitudeDefinition.Scalable(10f), tag: "State.Buffed");
            gc.RegisterEffect(buff);
            var ability = Grant(gc, "GA_Stance",
                Task("ApplyEffectToOwner", "EffectClass", "GE_Buff"),
                Task("WaitDelay", "Duration", "10"),
                Task("RemoveEffectFromOwner", "EffectClass", "GE_Buff"));
            Assert.That(gc.TryActivateAbilityByName("GA_Stance"), Is.True);
            Assert.That(gc.OwnedTags.HasTag("State.Buffed"), Is.True);

            ability.EndAbility();

            Assert.That(gc.OwnedTags.HasTag("State.Buffed"), Is.False, "the cleanup task ran");
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted));
        }

        [Test]
        public void ACleanupTaskThatThrows_StillLetsTheCancelFinish()
        {
            var gc = Controller("Health", 100f);
            var buff = Effect("GE_Buff", DurationPolicy.Infinite, "Health", MagnitudeDefinition.Scalable(10f), tag: "State.Buffed");
            gc.RegisterEffect(buff);
            var ability = Grant(gc, "GA_Stance",
                Task("ApplyEffectToOwner", "EffectClass", "GE_Buff"),
                Task("WaitDelay", "Duration", "10"),
                Task("RemoveEffectFromOwner", "EffectClass", "GE_Buff"));
            Assert.That(gc.TryActivateAbilityByName("GA_Stance"), Is.True);
            gc.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Removed) throw new InvalidOperationException("boom"); };

            Assert.Throws<InvalidOperationException>(() => ability.CancelAbility());

            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted), "the end finished");
            Assert.That(gc.OwnedTags.HasTag("State.Buffed"), Is.False);
        }

        [Test]
        public void ARequestFromAPeriodicExecution_IsCarriedOut_EvenWhenTheFlushThrows()
        {
            var gc = Controller("Health", 100f);
            var calc = new RequestDestroyCalc();
            gc.RegisterExecution("RequestDestroy", calc);
            var tick = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(tick);
            tick.Populate("Tick", DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1.0 }, ExecutionPolicy.RunInParallel, 0,
                null, null, null, null);
            tick.SetExecutionClass("RequestDestroy");
            gc.ApplyEffect(tick);
            gc.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Executed) throw new InvalidOperationException("boom"); };

            Assert.Catch(() => gc.Tick(1.5f));

            Assert.That(gc.IsDestroyed, Is.True, "the request is drained though the flush threw");
            Assert.That(gc.Effects.ActiveEffects.Count, Is.Zero);
        }

        [Test]
        public void ACancellationSubscriber_CannotStartAnActivationDuringTheCleanup()
        {
            var gc = Controller("Health", 100f);
            Grant(gc, "GA_First");
            Grant(gc, "GA_Second");
            gc.BeginActivation("a", "GA_First");
            var second = new List<ActivationEvent>();
            gc.OnActivationAttempt += (attempt, e) =>
            {
                if (attempt.Id == "a" && e == ActivationEvent.Cancelled)
                {
                    gc.BeginActivation("b", "GA_Second");
                    gc.ResolveActivation("b", true);
                }
                else if (attempt.Id == "b") second.Add(e);
            };

            gc.RequestDestroy();

            Assert.That(second, Has.No.Member(ActivationEvent.Accepted), "no activation is accepted during the cleanup");
            Assert.That(gc.IsDestroyed, Is.True);
        }

        [Test]
        public void AnObserverDestroyedByRequest_GainsNoAwarenessTag()
        {
            var observer = Controller("Health", 1f);
            var target = Controller("Health", 1f);
            target.transform.position = new Vector3(0, 0, 50);
            var world = new Jbltx.Ugas.Spatial.UgasSpatialWorld();
            world.Register(observer);
            world.Register(target);
            var def = ScriptableObject.CreateInstance<PerceptionDefinition>();
            _spawned.Add(def);
            def.Populate(MagnitudeDefinition.Scalable(10f), 0f, false, null, null, new List<string> { "State.Perceiving" });
            world.AddObserver(observer, def);
            world.Tick();

            observer.RequestDestroy();
            target.transform.position = new Vector3(0, 0, 5);
            world.Tick();

            Assert.That(observer.OwnedTags.HasTag("State.Perceiving"), Is.False, "a destroyed GC holds no tag");
        }
    
        [Test]
        public void ADestroyedController_IsReleasedByItsPlayer_AndItsRouterHasNoOwner()
        {
            var gc = Controller("Health", 100f);
            var players = new Jbltx.Ugas.Input.UgasLocalPlayers();
            players.SetControlled(0, gc);
            var changes = new List<UgasController>();
            players.ControlChanged += (index, previous, current) => changes.Add(current);
            var router = new Jbltx.Ugas.Input.UgasInputRouter(players, 0);
            var direct = new Jbltx.Ugas.Input.UgasInputRouter(gc);

            gc.RequestDestroy();

            Assert.That(players.GetControlled(0), Is.Null, "a destroyed GC is released (§4.3)");
            Assert.That(changes, Is.EqualTo(new UgasController[] { null }), "the release is notified");
            Assert.That(router.Owner, Is.Null);
            Assert.That(direct.Owner, Is.Null);
        }

        [Test]
        public void ARequestFromAnApplication_IsCarriedOut_WhenASubscriberMovesTheControllerToAnotherWorld()
        {
            var gc = Controller("Health", 100f);
            var calc = new RequestDestroyCalc();
            gc.RegisterExecution("RequestDestroy", calc);
            var hit = Effect("Hit", DurationPolicy.Instant, null, default);
            hit.SetExecutionClass("RequestDestroy");
            var other = new UgasWorld();
            bool moved = false;
            gc.Effects.OnEffectEvent += e => { if (!moved) { moved = true; other.Add(gc); } };

            gc.ApplyEffect(hit);

            Assert.That(moved, Is.True);
            Assert.That(gc.IsDestroyed, Is.True, "the world that queued the request drains it");
        }

        [Test]
        public void CleanupTasks_RunAfterTheHostDestroyedTheGameObject()
        {
            var mage = Controller("Power", 30f);
            var ally = Controller("Health", 0f);
            var boost = Effect("GE_Boost", DurationPolicy.Infinite, "Power", MagnitudeDefinition.Scalable(10f));
            mage.RegisterEffect(boost);
            Grant(mage, "GA_Focus",
                Task("ApplyEffectToOwner", "EffectClass", "GE_Boost"),
                Task("WaitDelay", "Duration", "10"),
                Task("RemoveEffectFromOwner", "EffectClass", "GE_Boost"));
            Assert.That(mage.TryActivateAbilityByName("GA_Focus"), Is.True);
            var regen = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(regen);
            regen.Populate("Regen", DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1.0 }, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition
                    {
                        Attribute = "Health", Operation = ModifierOp.Add,
                        Magnitude = new MagnitudeDefinition { Type = MagnitudeType.AttributeBased, BackingAttribute = "Power", Source = MagnitudeSource.Source, Coefficient = 1f },
                    },
                }, null, null, null);
            ally.ApplyEffect(regen, 1, mage, null);

            Object.DestroyImmediate(mage.gameObject);
            HostTeardown(mage);
            ally.Tick(1.5f);

            Assert.That(ally.GetBaseValue("Health"), Is.EqualTo(30f), "the cleanup task removed the boost before the cut");
        }

        [Test]
        public void TheRestoreEntryPoints_AreRefusedOnADestroyedController()
        {
            var gc = Controller("Health", 100f);
            var buff = Effect("Buff", DurationPolicy.Infinite, "Health", MagnitudeDefinition.Scalable(10f), tag: "State.Buffed");
            var wait = Effect("Wait", DurationPolicy.HasDuration, "Health", MagnitudeDefinition.Scalable(10f), ExecutionPolicy.RunInSequence, 5f);
            gc.RequestDestroy();

            Assert.Catch(() => gc.Effects.RestoreActive(buff, 1, false, 0, 0, 0, 1));
            Assert.Catch(() => gc.Effects.RestoreQueued(wait, 1, 5));

            Assert.That(gc.Effects.ActiveEffects.Count + gc.Effects.QueuedEffects.Count, Is.Zero);
            Assert.That(gc.OwnedTags.HasTag("State.Buffed"), Is.False);
            Assert.That(gc.GetCurrentValue("Health"), Is.EqualTo(100f));
        }
    
        private static MagnitudeDefinition LivePower() => new MagnitudeDefinition
        {
            Type = MagnitudeType.AttributeBased, BackingAttribute = "Power", Source = MagnitudeSource.Source, Coefficient = 1f,
        };

        [Test]
        public void AQueuedSuccessor_ReadsTheSourceValueKeptAtTheDestruction_WhenItStarts()
        {
            var mage = Controller("Power", 30f);
            var ally = Controller("Health", 50f);
            mage.ApplyEffect(Effect("Boost", DurationPolicy.Infinite, "Power", MagnitudeDefinition.Scalable(10f)));
            var aura = Effect("Aura", DurationPolicy.HasDuration, "Health", LivePower(), ExecutionPolicy.RunInSequence, 2f);
            ally.ApplyEffect(aura, 1, mage, null);
            ally.ApplyEffect(aura, 1, mage, null);
            Assert.That(ally.Effects.QueuedEffects.Count, Is.EqualTo(1));

            mage.RequestDestroy();
            ally.Tick(2.5f);

            Assert.That(ally.Effects.QueuedEffects.Count, Is.Zero, "the successor started");
            Assert.That(ally.GetCurrentValue("Health"), Is.EqualTo(90f), "the successor reads Power 40, the value at the cut");
        }

        [Test]
        public void ARequestFromACleanupTaskOfADirectEnd_WaitsForTheRemainingCleanupTasks()
        {
            var mage = Controller("Power", 30f);
            var ally = Controller("Health", 50f);
            mage.RegisterEffect(Effect("GE_Mark", DurationPolicy.Infinite, null, default, tag: "State.Marked"));
            mage.RegisterEffect(Effect("GE_Boost", DurationPolicy.Infinite, "Power", MagnitudeDefinition.Scalable(10f)));
            var ability = Grant(mage, "GA_Focus",
                Task("ApplyEffectToOwner", "EffectClass", "GE_Mark"),
                Task("ApplyEffectToOwner", "EffectClass", "GE_Boost"),
                Task("WaitDelay", "Duration", "10"),
                Task("RemoveEffectFromOwner", "EffectClass", "GE_Mark"),
                Task("RemoveEffectFromOwner", "EffectClass", "GE_Boost"));
            Assert.That(mage.TryActivateAbilityByName("GA_Focus"), Is.True);
            ally.ApplyEffect(Effect("Aura", DurationPolicy.Infinite, "Health", LivePower()), 1, mage, null);
            Assert.That(ally.GetCurrentValue("Health"), Is.EqualTo(90f));
            mage.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Removed) mage.RequestDestroy(); };

            ability.EndAbility();

            Assert.That(mage.IsDestroyed, Is.True);
            Assert.That(ally.GetCurrentValue("Health"), Is.EqualTo(80f), "every cleanup task ran before the cut");
        }

        [Test]
        public void TheCachedEffectsSystem_RefusesAnApplication_AfterTheHostDestroyedTheGameObject()
        {
            var gc = Controller("Health", 100f);
            var effects = gc.Effects;
            var buff = Effect("Buff", DurationPolicy.Infinite, "Health", MagnitudeDefinition.Scalable(10f), tag: "State.Buffed");
            Object.DestroyImmediate(gc.gameObject);
            HostTeardown(gc);

            Assert.That(effects.ApplyEffect(buff), Is.Null);
            Assert.That(effects.ActiveEffects.Count, Is.Zero);
        }

        [Test]
        public void AStandaloneAbility_CannotActivateOnADestroyedController()
        {
            var gc = Controller("Health", 100f);
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate("GA_Wait", default, new List<AbilityTaskDefinition> { Task("WaitDelay", "Duration", "10") }, null, null);
            var ability = new GameplayAbility(so);
            ability.Grant(gc);
            gc.RequestDestroy();

            Assert.That(ability.TryActivate(gc), Is.False);
            Assert.That(ability.State, Is.Not.EqualTo(AbilityState.Active));
        }

        [Test]
        public void ARequestFromTheNotificationDrain_WaitsForTheCancellationHandlers()
        {
            var mage = Controller("Power", 30f);
            var ally = Controller("Health", 50f);
            var boost = mage.ApplyEffect(Effect("Boost", DurationPolicy.Infinite, "Power", MagnitudeDefinition.Scalable(10f)));
            ally.ApplyEffect(Effect("Aura", DurationPolicy.Infinite, "Health", LivePower()), 1, mage, null);
            Grant(mage, "GA_Focus", Task("WaitDelay", "Duration", "10"));
            mage.OnActivationAttempt += (attempt, e) =>
            {
                if (e == ActivationEvent.Accepted) mage.RequestDestroy();
                else if (e == ActivationEvent.Ended) mage.RemoveEffect(boost.Handle);
            };
            mage.BeginActivation("a", "GA_Focus");

            mage.ResolveActivation("a", true);

            Assert.That(mage.IsDestroyed, Is.True);
            Assert.That(ally.GetCurrentValue("Health"), Is.EqualTo(80f), "the Ended handler ran before the cut");
        }

        [Test]
        public void AStandaloneActiveAbility_IsCancelledByTheDestruction()
        {
            var mage = Controller("Power", 30f);
            var ally = Controller("Health", 50f);
            mage.RegisterEffect(Effect("GE_Boost", DurationPolicy.Infinite, "Power", MagnitudeDefinition.Scalable(10f)));
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate("GA_Focus", default, new List<AbilityTaskDefinition>
            {
                Task("ApplyEffectToOwner", "EffectClass", "GE_Boost"),
                Task("WaitDelay", "Duration", "10"),
                Task("RemoveEffectFromOwner", "EffectClass", "GE_Boost"),
            }, null, null);
            var ability = new GameplayAbility(so);
            ability.Grant(mage);
            Assert.That(ability.TryActivate(mage), Is.True);
            ally.ApplyEffect(Effect("Aura", DurationPolicy.Infinite, "Health", LivePower()), 1, mage, null);
            Assert.That(ally.GetCurrentValue("Health"), Is.EqualTo(90f));

            mage.RequestDestroy();

            Assert.That(ability.State, Is.Not.EqualTo(AbilityState.Active));
            Assert.That(ally.GetCurrentValue("Health"), Is.EqualTo(80f), "the cleanup task ran before the cut");
        }

        private sealed class RequestOnlyCalc : IExecutionCalculation
        {
            public void Execute(ExecutionContext ctx) => ((UgasController)ctx.Target).RequestDestroy();
        }

        private sealed class ThrowingCalc : IExecutionCalculation
        {
            public void Execute(ExecutionContext ctx) => throw new InvalidOperationException("boom");
        }

        [Test]
        public void ARequestFromAnAbilityTask_WaitsForTheCancellationHandlers()
        {
            var mage = Controller("Power", 30f);
            var ally = Controller("Health", 50f);
            var boost = mage.ApplyEffect(Effect("Boost", DurationPolicy.Infinite, "Power", MagnitudeDefinition.Scalable(10f)));
            ally.ApplyEffect(Effect("Aura", DurationPolicy.Infinite, "Health", LivePower()), 1, mage, null);
            mage.RegisterExecution("RequestOnly", new RequestOnlyCalc());
            var kill = Effect("GE_Kill", DurationPolicy.Instant, null, default);
            kill.SetExecutionClass("RequestOnly");
            mage.RegisterEffect(kill);
            Grant(mage, "GA_Focus", Task("ApplyEffectToOwner", "EffectClass", "GE_Kill"), Task("WaitDelay", "Duration", "10"));
            mage.OnActivationAttempt += (attempt, e) => { if (e == ActivationEvent.Ended) mage.RemoveEffect(boost.Handle); };
            mage.BeginActivation("a", "GA_Focus");

            mage.ResolveActivation("a", true);

            Assert.That(mage.IsDestroyed, Is.True);
            Assert.That(ally.GetCurrentValue("Health"), Is.EqualTo(80f), "the Ended handler ran before the cut");
        }

        [Test]
        public void AStandaloneAbilityWhoseStartupThrows_IsStillCancelledByTheDestruction()
        {
            var mage = Controller("Power", 30f);
            var ally = Controller("Health", 50f);
            mage.RegisterEffect(Effect("GE_Boost", DurationPolicy.Infinite, "Power", MagnitudeDefinition.Scalable(10f)));
            mage.RegisterExecution("Throwing", new ThrowingCalc());
            var bad = Effect("GE_Bad", DurationPolicy.Instant, null, default);
            bad.SetExecutionClass("Throwing");
            mage.RegisterEffect(bad);
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate("GA_Focus", default, new List<AbilityTaskDefinition>
            {
                Task("ApplyEffectToOwner", "EffectClass", "GE_Boost"),
                Task("ApplyEffectToOwner", "EffectClass", "GE_Bad"),
                Task("WaitDelay", "Duration", "10"),
                Task("RemoveEffectFromOwner", "EffectClass", "GE_Boost"),
            }, null, null);
            var ability = new GameplayAbility(so);
            ability.Grant(mage);
            Assert.Catch(() => ability.TryActivate(mage));
            Assert.That(ability.State, Is.EqualTo(AbilityState.Active));
            ally.ApplyEffect(Effect("Aura", DurationPolicy.Infinite, "Health", LivePower()), 1, mage, null);
            Assert.That(ally.GetCurrentValue("Health"), Is.EqualTo(90f));

            mage.RequestDestroy();

            Assert.That(ability.State, Is.Not.EqualTo(AbilityState.Active));
            Assert.That(ally.GetCurrentValue("Health"), Is.EqualTo(80f), "the cleanup task ran before the cut");
        }

        private sealed class NoOpCalc : IExecutionCalculation
        {
            public void Execute(ExecutionContext ctx) { }
        }

        [Test]
        public void AnApplicationRefusedForADestroyedSource_HasStillDrawnItsSeed([Values] bool throughEffectsSystem)
        {
            var target = Controller("Health", 100f);
            var source = Controller("Health", 100f);
            target.RandomSeed = 42;
            target.RegisterExecution("NoOp", new NoOpCalc());
            var hit = Effect("Hit", DurationPolicy.Instant, null, default);
            hit.SetExecutionClass("NoOp");
            source.RequestDestroy();

            var applied = throughEffectsSystem
                ? target.Effects.ApplyEffect(hit, 1, -1, source)
                : target.ApplyEffect(hit, 1, source, null);

            Assert.That(applied, Is.Null);
            Assert.That(target.ControllerStream.Draws, Is.EqualTo(2UL), "the seed is drawn before the tests of 9.1");
        }

        [Test]
        public void ARegionEntryCallback_ThatDestroysAnotherHit_DoesNotEnterIt()
        {
            var first = Controller("Health", 1f);
            var second = Controller("Health", 1f);
            var world = new Jbltx.Ugas.Spatial.UgasSpatialWorld();
            world.Register(first);
            world.Register(second);
            var def = ScriptableObject.CreateInstance<RegionDefinition>();
            _spawned.Add(def);
            def.Populate("Zone", RegionShape.Sphere, 5f, new List<string> { "Zone.In" });
            var region = world.AddRegion(def, Vector3.zero);
            first.Effects.OnEffectEvent += _ => second.RequestDestroy();

            world.Tick();

            Assert.That(second.IsDestroyed, Is.True);
            Assert.That(region.Occupants, Has.No.Member(second));
            Assert.That(second.OwnedTags.HasTag("Zone.In"), Is.False, "a destroyed GC holds no tag");
        }

        private sealed class CountingDestroyCalc : IExecutionCalculation
        {
            public int Runs;
            public void Execute(ExecutionContext ctx)
            {
                Runs++;
                ((UgasController)ctx.Target).RequestDestroy();
            }
        }

        [Test]
        public void ARequestFromAPeriodicExecution_IsCarriedOutBeforeTheNextTimedEvent()
        {
            var gc = Controller("Health", 100f);
            var calc = new CountingDestroyCalc();
            gc.RegisterExecution("CountingDestroy", calc);
            var tick = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(tick);
            tick.Populate("Tick", DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1.0 }, ExecutionPolicy.RunInParallel, 0,
                null, null, null, null);
            tick.SetExecutionClass("CountingDestroy");
            gc.ApplyEffect(tick);

            gc.Tick(3.5f);

            Assert.That(gc.IsDestroyed, Is.True);
            Assert.That(calc.Runs, Is.EqualTo(1), "the cleanup comes before the next execution, whatever the tick size");
        }

        private (UgasWorld world, UgasController[] gcs, List<string> order) SharedWorld(params string[] names)
        {
            var world = new UgasWorld();
            var gcs = new UgasController[names.Length];
            var order = new List<string>();
            var buff = Effect("Buff", DurationPolicy.Infinite, "Health", MagnitudeDefinition.Scalable(1f));
            for (int i = 0; i < names.Length; i++)
            {
                var gc = Controller("Health", 1f);
                world.Add(gc);
                gc.ApplyEffect(buff);
                string name = names[i];
                gc.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Removed) order.Add(name); };
                gcs[i] = gc;
            }
            return (world, gcs, order);
        }

        [Test]
        public void RequestsFromANotificationDrain_AreCarriedOutInTheOrderTheyWereMade()
        {
            var (_, gcs, order) = SharedWorld("a", "b");
            var a = gcs[0];
            var b = gcs[1];
            Grant(a, "GA_Focus", Task("WaitDelay", "Duration", "10"));
            a.OnActivationAttempt += (attempt, e) =>
            {
                if (e != ActivationEvent.Accepted) return;
                a.RequestDestroy();
                b.RequestDestroy();
            };
            a.BeginActivation("x", "GA_Focus");

            a.ResolveActivation("x", true);

            Assert.That(order, Is.EqualTo(new[] { "a", "b" }));
        }

        private sealed class DestroyBothCalc : IExecutionCalculation
        {
            public UgasController First, Second;
            public void Execute(ExecutionContext ctx)
            {
                First.RequestDestroy();
                Second.RequestDestroy();
            }
        }

        [Test]
        public void ARequestMadeDuringACleanup_FollowsTheRequestsAlreadyQueued()
        {
            var (_, gcs, order) = SharedWorld("x", "a", "b", "c");
            var x = gcs[0];
            gcs[1].Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Removed) gcs[3].RequestDestroy(); };
            x.RegisterExecution("DestroyBoth", new DestroyBothCalc { First = gcs[1], Second = gcs[2] });
            var hit = Effect("Hit", DurationPolicy.Instant, null, default);
            hit.SetExecutionClass("DestroyBoth");

            x.ApplyEffect(hit);

            Assert.That(order, Is.EqualTo(new[] { "a", "b", "c" }));
        }

        [Test]
        public void ACleanupTaskRemovingASequenceHead_DoesNotStartItsSuccessor()
        {
            var gc = Controller("Health", 100f);
            var seq = Effect("GE_Seq", DurationPolicy.HasDuration, "Health", MagnitudeDefinition.Scalable(-5f),
                ExecutionPolicy.RunInSequence, 10f, "State.Seq");
            gc.RegisterEffect(seq);
            gc.ApplyEffect(seq);
            gc.ApplyEffect(seq);
            Grant(gc, "GA_Hold", Task("WaitDelay", "Duration", "10"), Task("RemoveEffectFromOwner", "EffectClass", "GE_Seq"));
            Assert.That(gc.TryActivateAbilityByName("GA_Hold"), Is.True);
            var log = new List<EffectEventKind>();
            gc.Effects.OnEffectEvent += e => log.Add(e.Kind);

            gc.RequestDestroy();

            Assert.That(log, Has.No.Member(EffectEventKind.Applied), "a waiting instance never starts");
            Assert.That(log, Is.EqualTo(new[] { EffectEventKind.Removed, EffectEventKind.Removed }));
        }

        [Test]
        public void TheObservers_AreReleasedOnceTheCleanupNotificationsAreDelivered()
        {
            var gc = Controller("Health", 100f);
            gc.ApplyEffect(Effect("Buff", DurationPolicy.Infinite, "Health", MagnitudeDefinition.Scalable(10f), tag: "State.Buffed"));
            var effects = new List<EffectEventKind>();
            var attempts = new List<ActivationEvent>();
            var tags = 0;
            gc.Effects.OnEffectEvent += e => effects.Add(e.Kind);
            gc.OnActivationAttempt += (attempt, e) => attempts.Add(e);
            gc.OwnedTags.OnTagChanged += (tag, present) => tags++;

            gc.RequestDestroy();
            gc.BeginActivation("late", "Missing");
            gc.ApplyEffect(Effect("Late", DurationPolicy.Infinite, "Health", MagnitudeDefinition.Scalable(1f)));

            Assert.That(effects, Is.EqualTo(new[] { EffectEventKind.Removed }), "the cleanup's events, and none after");
            Assert.That(tags, Is.EqualTo(1));
            Assert.That(attempts, Is.Empty, "no event is dispatched for a destroyed GC");
        }

        [Test]
        public void GeneratedRegionInstances_AreRemovedInTheOrderTheRegionsAreDeclared()
        {
            var gc = Controller("Health", 1f);
            var world = new Jbltx.Ugas.Spatial.UgasSpatialWorld();
            world.Register(gc);
            var firstDef = ScriptableObject.CreateInstance<RegionDefinition>();
            var secondDef = ScriptableObject.CreateInstance<RegionDefinition>();
            _spawned.Add(firstDef);
            _spawned.Add(secondDef);
            firstDef.Populate("First", RegionShape.Sphere, 5f, new List<string> { "Zone.First" });
            secondDef.Populate("Second", RegionShape.Sphere, 5f, new List<string> { "Zone.Second" });
            var first = world.AddRegion(firstDef, new Vector3(0, 0, 100));
            world.AddRegion(secondDef, Vector3.zero);
            world.Tick();
            first.Origin = Vector3.zero;
            world.Tick();
            Assert.That(gc.OwnedTags.HasTag("Zone.First") && gc.OwnedTags.HasTag("Zone.Second"), Is.True);
            var removed = new List<int>();
            gc.OwnedTags.OnTagChanged += (tag, present) => { if (!present) removed.Add(tag.Id); };

            gc.RequestDestroy();

            var registry = gc.OwnedTags.Registry;
            Assert.That(removed, Is.EqualTo(new[] { registry.Find("Zone.First").Id, registry.Find("Zone.Second").Id }));
        }

        private sealed class CountingCalc : IExecutionCalculation
        {
            public int Runs;
            public void Execute(ExecutionContext ctx) => Runs++;
        }

        private GameplayEffectDefinition Periodic(string name, string execution)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1.0 }, ExecutionPolicy.RunInParallel, 0,
                null, null, null, null);
            e.SetExecutionClass(execution);
            return e;
        }

        [Test]
        public void ARequestFromACleanupTagNotification_IsCarriedOutBeforeTheNextTimedEvent()
        {
            var world = new UgasWorld();
            var a = Controller("Health", 1f);
            var b = Controller("Health", 1f);
            world.Add(a);
            world.Add(b);
            a.ApplyEffect(Effect("Mark", DurationPolicy.Infinite, null, default, tag: "State.Marked"));
            a.RegisterExecution("CountingDestroy", new CountingDestroyCalc());
            var counter = new CountingCalc();
            b.RegisterExecution("Counting", counter);
            a.OwnedTags.OnTagChanged += (tag, present) => { if (!present) b.RequestDestroy(); };
            a.ApplyEffect(Periodic("DestroyTick", "CountingDestroy"));
            a.Tick(0.5f);
            b.ApplyEffect(Periodic("Count", "Counting"));
            int before = counter.Runs;

            a.Tick(3f);

            Assert.That(a.IsDestroyed && b.IsDestroyed, Is.True);
            Assert.That(counter.Runs, Is.EqualTo(before), "B is destroyed before its next execution");
        }

        [Test]
        public void ATickFromACancellationHandler_RunsNoDueExecutionDuringTheCleanup([Values] bool closeInstant)
        {
            var gc = Controller("Health", 100f);
            Grant(gc, "GA_Hold", Task("WaitDelay", "Duration", "10"));
            gc.BeginActivation("x", "GA_Hold");
            var drain = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(drain);
            drain.Populate("Drain", DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1.0 }, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-5f) },
                }, null, null, null);
            gc.ApplyEffect(drain);
            gc.Tick(1f);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(100f), "the execution due at the new time is still pending");
            gc.OnActivationAttempt += (attempt, e) =>
            {
                if (e != ActivationEvent.Cancelled) return;
                if (closeInstant) gc.Effects.CloseInstant();
                else gc.Effects.Tick(0f);
            };

            gc.RequestDestroy();

            Assert.That(gc.IsDestroyed, Is.True);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(100f), "no execution runs during its owner's destruction");
        }

        [Test]
        public void AnApplicationInTheNameOfANativelyDestroyedController_IsRefused()
        {
            var hero = Controller("Health", 100f);
            var go = new GameObject("never-active");
            go.SetActive(false);
            _spawned.Add(go);
            var ghost = go.AddComponent<UgasController>();
            Object.DestroyImmediate(go);
            Assert.That(ghost.IsDestroyed, Is.True);
            var events = new List<EffectEventKind>();
            hero.Effects.OnEffectEvent += e => events.Add(e.Kind);

            hero.ApplyEffect(Effect("Hit", DurationPolicy.Instant, "Health", MagnitudeDefinition.Scalable(-10f)), 1, ghost, null);

            Assert.That(hero.GetCurrentValue("Health"), Is.EqualTo(100f));
            Assert.That(events, Is.EqualTo(new[] { EffectEventKind.Rejected }));
        }

        [Test]
        public void AnAreaApplicationInTheNameOfADestroyedController_IsNotMade_WithNoEvent()
        {
            var target = Controller("Health", 100f);
            var source = Controller("Health", 100f);
            var nova = Effect("Nova", DurationPolicy.Instant, "Health", MagnitudeDefinition.Scalable(-10f));
            nova.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(3f), Affiliation = Affiliation.Any });
            source.RequestDestroy();
            var events = new List<EffectEventKind>();
            target.Effects.OnEffectEvent += e => events.Add(e.Kind);

            Assert.That(target.ApplyEffect(nova, 1, source, null), Is.Null);
            Assert.That(target.ApplyEffectInArea(nova, 1, source).Made, Is.False);

            Assert.That(events, Is.Empty, "an area application that is not made raises no event (17.3 rule 1)");
        }

        [Test]
        public void TheCueSubscribers_AreReleasedOnceTheRemovalCuesAreDelivered()
        {
            var gc = Controller("Health", 100f);
            var aura = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(aura);
            aura.Populate("Aura", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0, null, null, null,
                new List<string> { "Cue.Aura" });
            gc.ApplyEffect(aura);
            var cues = new List<CueNotifyType>();
            gc.Effects.OnCue += (tag, type, handle) => cues.Add(type);

            gc.RequestDestroy();

            Assert.That(cues, Has.Member(CueNotifyType.Remove), "the removal cue is delivered first");
            var field = typeof(GameplayEffectsSystem).GetField("OnCue",
                System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
            Assert.That(field.GetValue(gc.Effects), Is.Null, "no subscriber is retained");
        }

        [Test]
        public void ACancellationHandler_RunsNoDueExecution_WhenTheControllerMovedWorldsWhileQueued()
        {
            var first = new UgasWorld();
            var second = new UgasWorld();
            var gc = Controller("Health", 100f);
            first.Add(gc);
            Grant(gc, "GA_Hold", Task("WaitDelay", "Duration", "10"));
            gc.BeginActivation("x", "GA_Hold");
            var drain = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(drain);
            drain.Populate("Drain", DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1.0 }, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-5f) },
                }, null, null, null);
            gc.ApplyEffect(drain);
            gc.Tick(1f);
            second.Tick(1f);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(100f), "the execution due at the new time is still pending");
            Grant(gc, "GA_Mover");
            bool queued = false;
            gc.OnActivationAttempt += (attempt, e) =>
            {
                if (attempt.Id == "y" && e == ActivationEvent.Pending)
                {
                    gc.RequestDestroy();
                    queued = !gc.IsDestroyed;
                    second.Add(gc);
                }
                else if (attempt.Id == "x" && e == ActivationEvent.Cancelled) gc.Effects.CloseInstant();
            };

            gc.BeginActivation("y", "GA_Mover");

            Assert.That(queued, Is.True, "the request waits for the notification drain");
            Assert.That(gc.IsDestroyed, Is.True);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(100f), "no execution runs during its owner's destruction");
        }

        [Test]
        public void TheDestructionCancelsEveryActivationInOrder_BeforeAConditionWaitIsResumed()
        {
            var gc = Controller("Health", 100f);
            gc.RegisterEffect(Effect("GE_Buff", DurationPolicy.Infinite, "Health", MagnitudeDefinition.Scalable(10f), tag: "State.Buffed"));
            Grant(gc, "GA_Stance",
                Task("ApplyEffectToOwner", "EffectClass", "GE_Buff"),
                Task("WaitDelay", "Duration", "10"),
                Task("RemoveEffectFromOwner", "EffectClass", "GE_Buff"));
            Grant(gc, "GA_Watch", Task("WaitTagRemoved", "Tag", "State.Buffed"));
            gc.BeginActivation("a", "GA_Stance");
            gc.ResolveActivation("a", true);
            gc.BeginActivation("b", "GA_Watch");
            gc.ResolveActivation("b", true);
            Assert.That(gc.OwnedTags.HasTag("State.Buffed"), Is.True);
            var ended = new List<string>();
            gc.OnActivationAttempt += (attempt, e) => { if (e == ActivationEvent.Ended) ended.Add(attempt.Id); };

            gc.RequestDestroy();

            Assert.That(ended, Is.EqualTo(new[] { "a", "b" }), "b is cancelled after a, not resumed by a's cleanup");
        }
}
}
