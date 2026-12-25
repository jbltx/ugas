using System;
using System.Collections.Generic;
using System.Globalization;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// SPEC §10.7 rules 2, 7, 8 and 9: ability tasks run on the effects timeline. Instantaneous tasks
    /// complete during their activation; a WaitDelay completes at its due time whatever the update step;
    /// at one instant, outside calls come first, then due waits (with what they lead to), then periodic
    /// executions, then expiries; tag waits complete right after the event that meets them.
    /// </summary>
    [TestFixture]
    public class AbilityTaskTimingTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        // ---- helpers ----

        private UgasController Owner()
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Test", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "MaxHealth", DefaultBaseValue = 100f },
                new AttributeDefinition { Name = "Health", DefaultBaseValue = 100f, Max = AttributeBound.FromReference("MaxHealth"), Min = AttributeBound.FromLiteral(0f) },
                new AttributeDefinition { Name = "Materials", DefaultBaseValue = 0f },
            });
            var go = new GameObject("Owner");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            return gc;
        }

        private GameplayEffectDefinition Effect(UgasController gc, string name, DurationPolicy policy, float duration = 0f,
            double period = 0, string attribute = null, float amount = 0f, string grants = null, string requires = null)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            var mods = new List<ModifierDefinition>();
            if (attribute != null)
                mods.Add(new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(amount) });
            e.Populate(name, policy, policy == DurationPolicy.HasDuration ? MagnitudeDefinition.Scalable(duration) : default,
                new PeriodDefinition { Period = period }, ExecutionPolicy.RunInParallel, 0, mods,
                grants != null ? new List<string> { grants } : null,
                requires != null ? new List<string> { requires } : null, null);
            gc.RegisterEffect(e);
            return e;
        }

        private static AbilityTaskDefinition Apply(string effect) => Task("ApplyEffectToOwner", "EffectClass", effect);
        private static AbilityTaskDefinition Remove(string effect) => Task("RemoveEffectFromOwner", "EffectClass", effect);
        private static AbilityTaskDefinition Wait(double d) => Task("WaitDelay", "Duration", d.ToString(CultureInfo.InvariantCulture));
        private static AbilityTaskDefinition TagAdded(string tag) => Task("WaitTagAdded", "Tag", tag);
        private static AbilityTaskDefinition TagRemoved(string tag) => Task("WaitTagRemoved", "Tag", tag);

        private static AbilityTaskDefinition Task(string type, string key, string value) =>
            new AbilityTaskDefinition { Type = type, Params = new List<TaskParam> { new TaskParam { Key = key, Value = value } } };

        private GameplayAbility Grant(UgasController gc, string name, params AbilityTaskDefinition[] tasks)
        {
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate(name, default, new List<AbilityTaskDefinition>(tasks), null, null);
            return gc.GetAbility(gc.GrantAbility(so));
        }

        private static List<string> Record(UgasController gc)
        {
            var log = new List<string>();
            gc.Effects.OnEffectEvent += e => log.Add($"{e.Kind} {e.EffectName} @{e.DueTime.ToString("0.######", CultureInfo.InvariantCulture)}");
            return log;
        }

        // Advances to `total` in the given steps, then closes the last instant.
        private static void Run(UgasController gc, double total, string mode)
        {
            switch (mode)
            {
                case "One":
                    gc.Tick((float)total);
                    break;
                case "Tenths":
                    for (int i = 0; i < (int)Math.Round(total * 10); i++) gc.Tick(0.1f);
                    break;
                case "Odd":
                    // Steps that never land on a due time until the last one.
                    double now = 0;
                    while (total - now > 1e-9)
                    {
                        double dt = Math.Min(0.37, total - now);
                        gc.Tick((float)dt);
                        now += dt;
                    }
                    break;
            }
            gc.Effects.CloseInstant();
        }

        private static readonly string[] Modes = { "One", "Tenths", "Odd" };

        // ---- rule 7: step independence ----

        [TestCaseSource(nameof(Modes))]
        public void WaitDelay_IsDueAtItsOwnTime_WhateverTheStep(string mode)
        {
            var gc = Owner();
            Effect(gc, "GE_Buff", DurationPolicy.HasDuration, 0.5f, grants: "State.Buff");
            Effect(gc, "GE_Hit", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            Effect(gc, "GE_Mark", DurationPolicy.HasDuration, 0.4f, grants: "State.Mark");
            var log = Record(gc);
            var ability = Grant(gc, "GA_Chain", Apply("GE_Buff"), Wait(0.3), Wait(0.7), Apply("GE_Hit"), Apply("GE_Mark"));

            Assert.That(gc.TryActivateAbilityByName("GA_Chain"), Is.True);
            Run(gc, 2.0, mode);

            CollectionAssert.AreEqual(new[]
            {
                "Applied GE_Buff @0", "Expired GE_Buff @0.5", "Applied GE_Hit @1", "Applied GE_Mark @1", "Expired GE_Mark @1.4",
            }, log, mode);
            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f));
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted), "the sequence ended at 1");
        }

        [Test]
        public void OneUpdateOfOne_EqualsTenOfOneTenth()
        {
            string Observe(bool tenths)
            {
                var gc = Owner();
                Effect(gc, "GE_Hit", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
                Effect(gc, "GE_Decay", DurationPolicy.Infinite, period: 0.25, attribute: "Health", amount: -1f);
                var log = Record(gc);
                gc.ApplyEffect(gc.ResolveEffect("GE_Decay"));
                var ability = Grant(gc, "GA", Wait(0.3), Apply("GE_Hit"), Wait(0.45), Apply("GE_Hit"));
                gc.TryActivateAbilityByName("GA");
                if (tenths) for (int i = 0; i < 10; i++) gc.Tick(0.1f);
                else gc.Tick(1.0f);
                gc.Effects.CloseInstant();
                return string.Join("|", log) + $"|H={gc.GetBaseValue("Health")}|M={gc.GetBaseValue("Materials")}|{ability.State}";
            }

            Assert.That(Observe(true), Is.EqualTo(Observe(false)));
            StringAssert.Contains("Applied GE_Hit @0.3", Observe(false));
            StringAssert.Contains("Applied GE_Hit @0.75", Observe(false));
        }

        // Review: 100 chained WaitDelay(0.1) end at 10 whatever the tick partition: each wait is due at its
        // predecessor's compensated deadline plus its duration, not at a rounded clock reading (§10.7 rule 7).
        [Test]
        public void ChainedWaits_CompleteAlikeForOneTickAndManyTicks()
        {
            string Observe(bool tenths)
            {
                var gc = Owner();
                Effect(gc, "GE_Hit", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
                var tasks = new List<AbilityTaskDefinition>();
                for (int i = 0; i < 100; i++) tasks.Add(Wait(0.1));
                tasks.Add(Apply("GE_Hit"));
                Grant(gc, "GA", tasks.ToArray());
                gc.TryActivateAbilityByName("GA");
                if (tenths) for (int i = 0; i < 100; i++) gc.Tick(0.1f);
                else gc.Tick(10f);
                string atEnd = $"M={gc.GetBaseValue("Materials")}";
                gc.Effects.CloseInstant();
                return atEnd + $"|closed M={gc.GetBaseValue("Materials")}";
            }

            Assert.That(Observe(false), Is.EqualTo(Observe(true)));
            Assert.That(Observe(false), Is.EqualTo("M=0|closed M=1"), "the last wait is due at 10, the end of the tick");
        }

        // ---- rule 8: order at one instant ----

        [TestCaseSource(nameof(Modes))]
        public void BuffLasting2_Wait2_HitLandsUnderTheBuff(string mode)
        {
            var gc = Owner();
            Effect(gc, "GE_Buff", DurationPolicy.HasDuration, 2f, grants: "State.Buff");
            Effect(gc, "GE_Hit", DurationPolicy.Instant, attribute: "Materials", amount: 1f, requires: "State.Buff");
            Grant(gc, "GA", Apply("GE_Buff"), Wait(2), Apply("GE_Hit"));

            gc.TryActivateAbilityByName("GA");
            Run(gc, 3.0, mode);

            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f), "the wait completes before the buff's expiry at 2");
        }

        [TestCaseSource(nameof(Modes))]
        public void Wait_CompletesBeforeThePeriodicExecutionOfItsInstant(string mode)
        {
            var gc = Owner();
            Effect(gc, "GE_Decay", DurationPolicy.Infinite, period: 1, attribute: "Health", amount: -10f);
            Effect(gc, "GE_Eat", DurationPolicy.Instant, attribute: "Health", amount: 40f);
            gc.ApplyEffect(gc.ResolveEffect("GE_Decay"));
            gc.Tick(0.5f);
            Grant(gc, "GA_Eat", Wait(1.5), Apply("GE_Eat"));
            gc.TryActivateAbilityByName("GA_Eat");

            Run(gc, 1.5, mode);

            // 90 at 1; at 2 the meal (90 + 40, clamped to 100) comes before the decay: 90. The other order gives 100.
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(90f));
        }

        [Test]
        public void OutsideCall_AtTheDueInstant_SeesTheStateBeforeTheWait()
        {
            var gc = Owner();
            Effect(gc, "GE_Done", DurationPolicy.Infinite, grants: "State.Done");
            Effect(gc, "GE_Probe", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            Grant(gc, "GA", Wait(1), Apply("GE_Done"));
            gc.TryActivateAbilityByName("GA");

            gc.Tick(1f);
            Assert.That(gc.OwnedTags.HasTag("State.Done"), Is.False, "the wait due at 1 is still pending");
            gc.ApplyEffect(gc.ResolveEffect("GE_Probe"));
            Assert.That(gc.OwnedTags.HasTag("State.Done"), Is.False, "an outside call at 1 comes before the wait");
            gc.Effects.CloseInstant();
            Assert.That(gc.OwnedTags.HasTag("State.Done"), Is.True);
        }

        [Test]
        public void CancelAtTheDueInstant_SkipsTheTasksAfterTheWait()
        {
            var gc = Owner();
            Effect(gc, "GE_Done", DurationPolicy.Infinite, grants: "State.Done");
            var ability = Grant(gc, "GA", Wait(1), Apply("GE_Done"));
            gc.TryActivateAbilityByName("GA");

            gc.Tick(1f);
            ability.CancelAbility();
            gc.Effects.CloseInstant();
            gc.Tick(1f);

            Assert.That(gc.OwnedTags.HasTag("State.Done"), Is.False);
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted));
        }

        [TestCaseSource(nameof(Modes))]
        public void RemoveEffectFromOwner_AtAPeriodicInstant_PreventsThatExecution(string mode)
        {
            var gc = Owner();
            Effect(gc, "GE_Decay", DurationPolicy.Infinite, period: 1, attribute: "Health", amount: -10f);
            Grant(gc, "GA", Apply("GE_Decay"), Wait(2), Remove("GE_Decay"));
            gc.TryActivateAbilityByName("GA");

            Run(gc, 3.0, mode);

            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(90f), "only the execution at 1 ran");
        }

        [TestCaseSource(nameof(Modes))]
        public void WaitsDueTogether_CompleteInTheOrderTheyBeganWaiting(string mode)
        {
            var gc = Owner();
            Effect(gc, "GE_A", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            Effect(gc, "GE_B", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            var log = Record(gc);
            Grant(gc, "GA_A", Wait(1), Apply("GE_A"));
            Grant(gc, "GA_B", Wait(0.6), Apply("GE_B"));

            gc.TryActivateAbilityByName("GA_A");
            gc.Tick(0.4f);
            gc.TryActivateAbilityByName("GA_B"); // due at 0.4 + 0.6 = 1, but began waiting after A
            Run(gc, 1.6, mode);

            CollectionAssert.AreEqual(new[] { "Applied GE_A @1", "Applied GE_B @1" }, log);
        }

        // ---- rule 9: waits on a condition ----

        [TestCaseSource(nameof(Modes))]
        public void WaitTagAdded_CompletesRightAfterTheEvent_BeforeTheNextExecution(string mode)
        {
            var gc = Owner();
            Effect(gc, "GE_Decay", DurationPolicy.Infinite, period: 1, attribute: "Health", amount: -10f);
            Effect(gc, "GE_Ready", DurationPolicy.Infinite, grants: "State.Ready");
            Effect(gc, "GE_Eat", DurationPolicy.Instant, attribute: "Health", amount: 40f);
            gc.ApplyEffect(gc.ResolveEffect("GE_Decay"));
            Grant(gc, "GA_Eat", TagAdded("State.Ready"), Apply("GE_Eat"));
            Grant(gc, "GA_Ready", Wait(2), Apply("GE_Ready"));
            gc.TryActivateAbilityByName("GA_Eat");
            gc.TryActivateAbilityByName("GA_Ready");

            Run(gc, 3.0, mode);

            // At 2: the wait applies GE_Ready, the tag wait eats at once (90 + 40 -> 100), then the decay: 90; at 3: 80.
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(80f));
        }

        [Test]
        public void WaitsMetByOneEvent_CompleteInTheOrderTheyBeganWaiting()
        {
            var gc = Owner();
            Effect(gc, "GE_Go", DurationPolicy.Infinite, grants: "State.Go");
            Effect(gc, "GE_P", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            Effect(gc, "GE_Q", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            var log = Record(gc);
            Grant(gc, "GA_P", TagAdded("State.Go"), Apply("GE_P"));
            Grant(gc, "GA_Q", TagAdded("State.Go"), Apply("GE_Q"));
            gc.TryActivateAbilityByName("GA_Q");
            gc.TryActivateAbilityByName("GA_P");

            gc.ApplyEffect(gc.ResolveEffect("GE_Go"));

            CollectionAssert.AreEqual(new[] { "Applied GE_Go @0", "Applied GE_Q @0", "Applied GE_P @0" }, log);
        }

        // Review PR 121: a ReplaceOldest application settles the waits it met before it removes the oldest (§9.6, §10.7 rule 9).
        [Test]
        public void ReplaceOldest_CompletesTheWaitsItsApplicationMet_BeforeRemovingTheOldest()
        {
            var gc = Owner();
            var rep = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(rep);
            rep.Populate("GE_Rep", DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1, ExecuteOnApplication = true },
                ExecutionPolicy.RunInParallel, 0, new List<ModifierDefinition>(), null, null, null);
            gc.RegisterEffect(rep);
            rep.SetMaxInstances(1);
            rep.SetOverflowPolicy(OverflowPolicy.ReplaceOldest);
            Effect(gc, "GE_P", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            gc.ApplyEffect(rep);
            Grant(gc, "GA", TagAdded("State.Hit"), Apply("GE_P"));
            gc.TryActivateAbilityByName("GA");
            gc.Effects.OnEffectExecuted += (def, _) => { if (def == rep) gc.GrantTag("State.Hit"); };
            var log = Record(gc);

            gc.ApplyEffect(rep);

            int applied = log.IndexOf("Applied GE_P @0");
            int removed = log.FindIndex(l => l.StartsWith("Removed GE_Rep"));
            Assert.That(applied, Is.GreaterThanOrEqualTo(0), string.Join(", ", log));
            Assert.That(removed, Is.GreaterThan(applied), string.Join(", ", log));
        }

        [Test]
        public void WaitTagAdded_ThatAlreadyHolds_CompletesDuringActivation()
        {
            var gc = Owner();
            Effect(gc, "GE_P", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            gc.GrantTag("State.Go");
            var ability = Grant(gc, "GA", TagAdded("State.Go"), Apply("GE_P"));

            Assert.That(gc.TryActivateAbilityByName("GA"), Is.True);

            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f));
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted));
        }

        [TestCaseSource(nameof(Modes))]
        public void WaitTagRemoved_CompletesAtTheExpiryThatRemovesTheTag(string mode)
        {
            var gc = Owner();
            Effect(gc, "GE_Stun", DurationPolicy.HasDuration, 1.25f, grants: "State.Stunned");
            Effect(gc, "GE_P", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            var log = Record(gc);
            var ability = Grant(gc, "GA", Apply("GE_Stun"), TagRemoved("State.Stunned"), Apply("GE_P"));

            gc.TryActivateAbilityByName("GA");
            Assert.That(ability.State, Is.EqualTo(AbilityState.Active));
            Run(gc, 2.0, mode);

            CollectionAssert.AreEqual(new[] { "Applied GE_Stun @0", "Expired GE_Stun @1.25", "Applied GE_P @1.25" }, log);
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted));
        }

        [Test]
        public void WaitTagRemoved_CompletesWhenAnotherSequenceRemovesThenReappliesTheTag()
        {
            var gc = Owner();
            Effect(gc, "GE_X", DurationPolicy.Infinite, grants: "State.X");
            Effect(gc, "GE_P", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            gc.ApplyEffect(gc.ResolveEffect("GE_X"));
            var waiter = Grant(gc, "GA_W", TagRemoved("State.X"), Apply("GE_P"));
            Grant(gc, "GA_S", Remove("GE_X"), Apply("GE_X"));
            gc.TryActivateAbilityByName("GA_W");

            gc.TryActivateAbilityByName("GA_S");

            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f), "the removal met the wait");
            Assert.That(waiter.State, Is.EqualTo(AbilityState.Granted));
            Assert.That(gc.OwnedTags.HasTag("State.X"), Is.True);
        }

        [Test]
        public void TwoWaitsMetByOneRemoval_BothComplete_EvenIfTheFirstReappliesTheTag()
        {
            var gc = Owner();
            Effect(gc, "GE_X", DurationPolicy.Infinite, grants: "State.X");
            Effect(gc, "GE_P", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            var log = Record(gc);
            gc.ApplyEffect(gc.ResolveEffect("GE_X"));
            Grant(gc, "GA_A", TagRemoved("State.X"), Apply("GE_X"));
            Grant(gc, "GA_B", TagRemoved("State.X"), Apply("GE_P"));
            Grant(gc, "GA_R", Remove("GE_X"));
            gc.TryActivateAbilityByName("GA_A");
            gc.TryActivateAbilityByName("GA_B");

            gc.TryActivateAbilityByName("GA_R");

            CollectionAssert.AreEqual(new[] { "Applied GE_X @0", "Removed GE_X @0", "Applied GE_X @0", "Applied GE_P @0" }, log);
        }

        private sealed class ThrowOnEnd : GameplayAbility
        {
            public ThrowOnEnd(GameplayAbilityDefinition d) : base(d) { }
            protected override void OnEnd(bool cancelled)
            {
                base.OnEnd(cancelled);
                if (!cancelled) throw new InvalidOperationException("boom");
            }
        }

        private sealed class TickOnEnd : GameplayAbility
        {
            private readonly UgasController _gc;
            public TickOnEnd(GameplayAbilityDefinition d, UgasController gc) : base(d) { _gc = gc; }
            protected override void OnEnd(bool cancelled)
            {
                base.OnEnd(cancelled);
                if (!cancelled) _gc.Tick(5f);
            }
        }

        // Review: a continuation run by a removal outside Tick cannot advance the clock before the RunInSequence
        // successor is promoted at the removal time.
        [Test]
        public void PositiveTick_FromAContinuationOfARemoval_ThrowsAndKeepsTheSuccessorAtTheRemovalTime()
        {
            var gc = Owner();
            var x = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(x);
            x.Populate("GE_X", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(1f), default,
                ExecutionPolicy.RunInSequence, 0, null, new List<string> { "State.X" }, null, null);
            gc.RegisterEffect(x);
            var head = gc.ApplyEffect(x);
            gc.ApplyEffect(x);
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate("GA_T", default, new List<AbilityTaskDefinition> { TagRemoved("State.X") }, null, null);
            var ticker = new TickOnEnd(so, gc);
            ticker.Grant(gc);
            Assert.That(ticker.TryActivate(gc), Is.True);

            Assert.Throws<InvalidOperationException>(() => gc.RemoveEffect(head.Handle));
            Assert.That(gc.Effects.Now, Is.EqualTo(0.0).Within(1e-9), "the clock did not move");
            Assert.That(gc.OwnedTags.HasTag("State.X"), Is.True, "the successor started");
            gc.Tick(0.5f);
            Assert.That(gc.OwnedTags.HasTag("State.X"), Is.True, "the successor runs its full second from t=0");
            gc.Tick(0.6f);
            Assert.That(gc.OwnedTags.HasTag("State.X"), Is.False, "the successor expired at t=1");
        }

        [Test]
        public void ThrowingConditionContinuation_DoesNotStopLaterEffectEvents()
        {
            var gc = Owner();
            Effect(gc, "GE_Go", DurationPolicy.Infinite, grants: "State.Go");
            Effect(gc, "GE_P", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            Grant(gc, "GA_Go", Apply("GE_Go"));
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate("GA_W", default, new List<AbilityTaskDefinition> { TagAdded("State.Go") }, null, null);
            var waiter = new ThrowOnEnd(so);
            waiter.Grant(gc);
            Assert.That(waiter.TryActivate(gc), Is.True);

            Assert.Throws<InvalidOperationException>(() => gc.TryActivateAbilityByName("GA_Go"));

            var log = Record(gc);
            gc.ApplyEffect(gc.ResolveEffect("GE_P"));
            CollectionAssert.AreEqual(new[] { "Applied GE_P @0" }, log, "effect events still flush after the throw");
        }

        // Review: a throwing continuation met by a synchronous cost application does not leave the ability in Activating.
        [Test]
        public void ThrowingConditionContinuation_DuringSyncCommit_StillActivates()
        {
            var gc = Owner();
            var cost = Effect(gc, "GE_Cost", DurationPolicy.Infinite, grants: "State.Paid");
            var wso = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(wso);
            wso.Populate("GA_W", default, new List<AbilityTaskDefinition> { TagAdded("State.Paid") }, null, null);
            var waiter = new ThrowOnEnd(wso);
            waiter.Grant(gc);
            Assert.That(waiter.TryActivate(gc), Is.True);

            var aso = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(aso);
            aso.Populate("GA_A", default, new List<AbilityTaskDefinition> { Wait(1) }, "GE_Cost", null);
            aso.BindEffects(cost, null);
            var ability = new GameplayAbility(aso);
            ability.Grant(gc);

            Assert.Throws<InvalidOperationException>(() => ability.TryActivate(gc));
            Assert.That(ability.State, Is.EqualTo(AbilityState.Active), "the activation finished");
            Run(gc, 1.0, "One");
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted), "its tasks ran");
        }

        // Review: a subscriber that throws after a direct TryActivate's cost applied does not strand the waits it met.
        [Test]
        public void ThrowingEffectSubscriber_DuringDirectCommit_StillCompletesMetConditionWaits()
        {
            var gc = Owner();
            var cost = Effect(gc, "GE_Cost", DurationPolicy.Infinite, grants: "State.Paid");
            Effect(gc, "GE_Mark", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            Grant(gc, "GA_W", TagAdded("State.Paid"), Apply("GE_Mark"));
            gc.TryActivateAbilityByName("GA_W");

            var aso = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(aso);
            aso.Populate("GA_A", default, new List<AbilityTaskDefinition> { Wait(1) }, "GE_Cost", null);
            aso.BindEffects(cost, null);
            var ability = new GameplayAbility(aso);
            ability.Grant(gc);
            gc.Effects.OnEffectEvent += e =>
            {
                if (e.EffectName == "GE_Cost") throw new InvalidOperationException("subscriber");
            };

            var ex = Assert.Throws<InvalidOperationException>(() => ability.TryActivate(gc));
            Assert.That(ex.Message, Is.EqualTo("subscriber"), "the original exception is preserved");
            Assert.That(gc.OwnedTags.HasTag("State.Paid"), Is.True, "the cost is kept");
            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f), "the wait the kept cost met completed");
        }

        // Review: an ApplyEffectToOwner task whose application meets a throwing continuation still completes.
        [Test]
        public void ThrowingConditionContinuation_DuringApplyTask_StillCompletesTheTask()
        {
            var gc = Owner();
            Effect(gc, "GE_Go", DurationPolicy.Infinite, grants: "State.Go");
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate("GA_W", default, new List<AbilityTaskDefinition> { TagAdded("State.Go") }, null, null);
            var waiter = new ThrowOnEnd(so);
            waiter.Grant(gc);
            Assert.That(waiter.TryActivate(gc), Is.True);
            var go = Grant(gc, "GA_Go", Apply("GE_Go"));

            Assert.Throws<InvalidOperationException>(() => gc.TryActivateAbilityByName("GA_Go"));
            Assert.That(go.State, Is.EqualTo(AbilityState.Granted), "the task completed and the ability ended");
        }

        // Review: a RunInSequence expiry meets a tag-removed wait before the queued successor re-grants the tag.
        [Test]
        public void WaitTagRemoved_CompletesAtTheExpiry_BeforeTheQueuedSuccessorStarts()
        {
            var gc = Owner();
            var x = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(x);
            x.Populate("GE_X", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(1f), default,
                ExecutionPolicy.RunInSequence, 0, null, new List<string> { "State.X" }, null, null);
            gc.RegisterEffect(x);
            Effect(gc, "GE_P", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            gc.ApplyEffect(x);
            gc.ApplyEffect(x);
            var log = Record(gc);
            Grant(gc, "GA_W", TagRemoved("State.X"), Apply("GE_P"));
            Assert.That(gc.TryActivateAbilityByName("GA_W"), Is.True);

            Run(gc, 1.5, "One");

            CollectionAssert.AreEqual(new[] { "Expired GE_X @1", "Applied GE_P @1", "Applied GE_X @1" }, log);
        }


        // Review: a continuation that throws at a RunInSequence expiry does not strand the waits the promoted successor meets.
        [Test]
        public void ThrowingContinuationAtSequenceExpiry_StillCompletesWaitsTheSuccessorMeets()
        {
            var gc = Owner();
            var x = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(x);
            x.Populate("GE_X", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(1f), default,
                ExecutionPolicy.RunInSequence, 0, null, new List<string> { "State.X" }, null, null);
            gc.RegisterEffect(x);
            Effect(gc, "GE_P", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            gc.ApplyEffect(x);
            gc.ApplyEffect(x);
            Grant(gc, "GA_A", TagRemoved("State.X"), TagAdded("State.X"), Apply("GE_P"));
            Assert.That(gc.TryActivateAbilityByName("GA_A"), Is.True);
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate("GA_T", default, new List<AbilityTaskDefinition> { TagRemoved("State.X") }, null, null);
            var thrower = new ThrowOnEnd(so);
            thrower.Grant(gc);
            Assert.That(thrower.TryActivate(gc), Is.True);

            var ex = Assert.Throws<InvalidOperationException>(() => gc.Tick(1.5f));
            Assert.That(ex.Message, Is.EqualTo("boom"));
            Assert.That(gc.OwnedTags.HasTag("State.X"), Is.True, "the successor started");
            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f), "the tag-added wait the successor met completed");
        }

        // Review: a CloseInstant from a callback inside one wait's chain does not run a later wait of the same instant first.
        [Test]
        public void CloseInstant_InsideAWaitChain_DoesNotLetALaterWaitOvertakeIt()
        {
            var gc = Owner();
            Effect(gc, "GE_Plus", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            var times = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(times);
            times.Populate("GE_Times", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Materials", Operation = ModifierOp.Multiply, Magnitude = MagnitudeDefinition.Scalable(10f) } },
                null, null, null);
            gc.RegisterEffect(times);
            Grant(gc, "GA_A", Wait(1), Apply("GE_Plus"), Apply("GE_Plus"));
            Grant(gc, "GA_B", Wait(1), Apply("GE_Times"));
            bool armed = true;
            gc.Effects.OnEffectExecuted += (e, l) =>
            {
                if (!armed || e.EffectName != "GE_Plus") return;
                armed = false;
                gc.Effects.CloseInstant();
            };
            Assert.That(gc.TryActivateAbilityByName("GA_A"), Is.True);
            Assert.That(gc.TryActivateAbilityByName("GA_B"), Is.True);

            Run(gc, 1.0, "One");

            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(20f), "(0 + 1 + 1) x 10");
        }

        // Review: CaptureSnapshot inside a wait continuation, with an expiry due at the same instant, refuses
        // with a clear error and changes nothing, instead of failing in CaptureTiming; the Tick goes on.
        [Test]
        public void CaptureSnapshot_InsideAWaitContinuation_RefusesAndTheTickGoesOn()
        {
            var gc = Owner();
            var log = Record(gc);
            Effect(gc, "GE_Plus", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            gc.ApplyEffect(Effect(gc, "GE_Buff", DurationPolicy.HasDuration, duration: 1f));
            Grant(gc, "GA_A", Wait(1), Apply("GE_Plus"));
            Exception caught = null;
            gc.Effects.OnEffectExecuted += (e, l) =>
            {
                if (e.EffectName != "GE_Plus") return;
                try { gc.CaptureSnapshot(); }
                catch (Exception ex) { caught = ex; }
            };
            Assert.That(gc.TryActivateAbilityByName("GA_A"), Is.True);

            Run(gc, 1.0, "One");

            Assert.That(caught, Is.TypeOf<UgasException>());
            Assert.That(caught.Message, Does.Contain("operation is in progress"));
            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f));
            Assert.That(log, Does.Contain("Expired GE_Buff @1"));
            Assert.DoesNotThrow(() => gc.CaptureSnapshot());
        }

        // Review: a WaitTagRemoved continuation runs after a RunInSequence head is removed but before its
        // successor starts. CaptureSnapshot there refuses (any effects operation in progress), instead of
        // yielding queued records without a running QueueIndex 0 that RestoreSnapshot rejects.
        [Test]
        public void CaptureSnapshot_InsideATagRemovedContinuationBetweenSequenceInstances_Refuses()
        {
            var gc = Owner();
            var x = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(x);
            x.Populate("GE_X", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(1f), default,
                ExecutionPolicy.RunInSequence, 0, null, new List<string> { "State.X" }, null, null);
            gc.RegisterEffect(x);
            Effect(gc, "GE_P", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            gc.ApplyEffect(x);
            gc.ApplyEffect(x);
            gc.ApplyEffect(x);
            Grant(gc, "GA_W", TagRemoved("State.X"), Apply("GE_P"));
            Exception caught = null;
            gc.Effects.OnEffectExecuted += (e, l) =>
            {
                if (e.EffectName != "GE_P") return;
                try { gc.CaptureSnapshot(); }
                catch (Exception ex) { caught = ex; }
            };
            Assert.That(gc.TryActivateAbilityByName("GA_W"), Is.True);

            Run(gc, 1.5, "One");

            Assert.That(caught, Is.TypeOf<UgasException>());
            Assert.That(caught.Message, Does.Contain("operation is in progress"));
            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f));
            Assert.That(gc.OwnedTags.HasTag("State.X"), Is.True, "the successor started");
            GCSnapshot snapshot = null;
            Assert.DoesNotThrow(() => snapshot = gc.CaptureSnapshot());
            var restored = Owner();
            restored.RegisterEffect(x);
            Assert.DoesNotThrow(() => restored.RestoreSnapshot(snapshot));
        }

        // A subscriber run from the post-commit event flush sees a settled instant and may capture.
        [Test]
        public void CaptureSnapshot_FromAPostCommitEventCallback_Succeeds()
        {
            var gc = Owner();
            var buff = Effect(gc, "GE_Buff", DurationPolicy.HasDuration, duration: 1f);
            Exception caught = null;
            GCSnapshot snapshot = null;
            gc.Effects.OnEffectEvent += e =>
            {
                if (e.Kind != EffectEventKind.Applied) return;
                try { snapshot = gc.CaptureSnapshot(); }
                catch (Exception ex) { caught = ex; }
            };
            gc.ApplyEffect(buff);

            Assert.That(caught, Is.Null);
            Assert.That(snapshot, Is.Not.Null);
            Assert.That(snapshot.ActiveEffects.Count, Is.EqualTo(1));
        }

        private GameplayAbility GrantCanceller(UgasController gc, string name, string cancels, string cooldown, params AbilityTaskDefinition[] tasks)
        {
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate(name, new AbilityTagSet { CancelAbilitiesWithTags = cancels != null ? new List<string> { cancels } : null },
                new List<AbilityTaskDefinition>(tasks), null, cooldown);
            if (cooldown != null) so.BindEffects(null, gc.ResolveEffect(cooldown));
            return gc.GetAbility(gc.GrantAbility(so));
        }

        private GameplayAbility GrantTagged(UgasController gc, string name, string abilityTag, params AbilityTaskDefinition[] tasks)
        {
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate(name, new AbilityTagSet { AbilityTags = new List<string> { abilityTag } }, new List<AbilityTaskDefinition>(tasks), null, null);
            return gc.GetAbility(gc.GrantAbility(so));
        }

        [Test]
        public void CancelledAbility_EndsBeforeTheCancellersTasksRun_Sync()
        {
            var gc = Owner();
            Effect(gc, "GE_Go", DurationPolicy.Infinite, grants: "State.Go");
            Effect(gc, "GE_P", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            var light = GrantTagged(gc, "GA_Light", "Ability.Light", TagAdded("State.Go"), Apply("GE_P"));
            GrantCanceller(gc, "GA_Heavy", "Ability.Light", null, Apply("GE_Go"));
            gc.TryActivateAbilityByName("GA_Light");

            Assert.That(gc.TryActivateAbilityByName("GA_Heavy"), Is.True);

            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(0f), "light was cancelled before heavy granted State.Go");
            Assert.That(light.State, Is.EqualTo(AbilityState.Granted));
        }

        [Test]
        public void CancelledAbility_EndsBeforeTheCancellersTasksRun_Async()
        {
            var gc = Owner();
            Effect(gc, "GE_Go", DurationPolicy.Infinite, grants: "State.Go");
            Effect(gc, "GE_P", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            var light = GrantTagged(gc, "GA_Light", "Ability.Light", TagAdded("State.Go"), Apply("GE_P"));
            GrantCanceller(gc, "GA_Heavy", "Ability.Light", null, Apply("GE_Go"));
            gc.TryActivateAbilityByName("GA_Light");

            gc.BeginActivation("H", "GA_Heavy");
            Assert.That(gc.ResolveActivation("H", true), Is.EqualTo(ActivationOutcome.Accepted));

            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(0f), "light was cancelled before heavy granted State.Go");
            Assert.That(light.State, Is.EqualTo(AbilityState.Granted));
        }

        [Test]
        public void WaitMetByAContinuationsEvent_CompletesBeforeThatContinuationGoesOn()
        {
            var gc = Owner();
            Effect(gc, "GE_Go", DurationPolicy.Infinite, grants: "State.Go");
            Effect(gc, "GE_Window", DurationPolicy.Infinite, grants: "State.Window");
            Effect(gc, "GE_Hit", DurationPolicy.Instant, attribute: "Materials", amount: 1f, requires: "State.Window");
            Grant(gc, "GA_A", TagAdded("State.Go"), Apply("GE_Window"), Remove("GE_Window"));
            Grant(gc, "GA_B", TagAdded("State.Window"), Apply("GE_Hit"));
            gc.TryActivateAbilityByName("GA_A");
            gc.TryActivateAbilityByName("GA_B");

            gc.ApplyEffect(gc.ResolveEffect("GE_Go"));

            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f), "B hit right after Window was applied, before A removed it");
            Assert.That(gc.OwnedTags.HasTag("State.Window"), Is.False);
        }

        [Test]
        public void ThrowingContinuationReleasedByTheCommit_StillFinishesTheActivation()
        {
            var gc = Owner();
            Effect(gc, "GE_CD", DurationPolicy.HasDuration, duration: 5f, grants: "Cooldown.CD");
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate("GA_W", default, new List<AbilityTaskDefinition> { TagAdded("Cooldown.CD") }, null, null);
            var waiter = new ThrowOnEnd(so);
            waiter.Grant(gc);
            Assert.That(waiter.TryActivate(gc), Is.True);
            var ability = GrantCanceller(gc, "GA_C", null, "GE_CD", Wait(1));

            var attempt = gc.BeginActivation("C", "GA_C");
            Assert.Throws<InvalidOperationException>(() => gc.ResolveActivation("C", true));

            Assert.That(attempt.Outcome, Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(attempt.Phase, Is.EqualTo(ActivationPhase.Active));
            Assert.That(ability.State, Is.EqualTo(AbilityState.Active));
            Assert.That(gc.OwnedTags.HasTag("Cooldown.CD"), Is.True);
        }

        // ---- rule 2: instantaneous tasks ----

        [Test]
        public void InstantTaskChain_RunsAndEndsWithinTheActivation()
        {
            var gc = Owner();
            Effect(gc, "GE_Hit", DurationPolicy.Instant, attribute: "Materials", amount: 1f);
            Effect(gc, "GE_Buff", DurationPolicy.Infinite, attribute: "MaxHealth", amount: 50f);
            var ability = Grant(gc, "GA", Apply("GE_Hit"), Apply("GE_Buff"), Apply("GE_Hit"), Remove("GE_Buff"), Wait(0), Apply("GE_Hit"));

            Assert.That(gc.TryActivateAbilityByName("GA"), Is.True);

            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(3f));
            Assert.That(gc.GetCurrentValue("MaxHealth"), Is.EqualTo(100f));
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted), "ended before TryActivateAbility returned");
            Assert.That(gc.TryActivateAbilityByName("GA"), Is.True, "re-activatable at once");
            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(6f));
        }
    }
}
