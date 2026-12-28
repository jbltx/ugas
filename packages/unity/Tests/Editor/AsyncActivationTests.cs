#pragma warning disable CS0618 // exercises the obsolete by-name UngrantAbility overload
using System.Collections.Generic;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Cues;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>§8.8 asynchronous activation on <see cref="UgasController"/>: one test per transition.</summary>
    [TestFixture]
    public class AsyncActivationTests
    {
        private readonly List<Object> _spawned = new List<Object>();
        private UgasController _gc;
        private double _now;
        private readonly List<string> _trace = new List<string>();

        [SetUp]
        public void SetUp()
        {
            _now = 0;
            _trace.Clear();
            var set = Make<AttributeSetDefinition>();
            set.Populate("Async", null, new List<AttributeDefinition> { new AttributeDefinition { Name = "Mana", DefaultBaseValue = 100 } });
            var go = new GameObject("Async");
            _spawned.Add(go);
            _gc = go.AddComponent<UgasController>();
            _gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            _gc.RecalculateAttributes();
            _gc.MonotonicClock = () => _now;
            _gc.OnActivationAttempt += (a, e) => _trace.Add(e + ":" + a.Id);
            _gc.GrantAbility(Ability("Spell", 10));
        }

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private T Make<T>() where T : ScriptableObject
        {
            var o = ScriptableObject.CreateInstance<T>();
            _spawned.Add(o);
            return o;
        }

        private GameplayAbilityDefinition Ability(string name, float cost, List<string> abilityTags = null, List<string> blockWith = null)
        {
            var costFx = Make<GameplayEffectDefinition>();
            costFx.Populate(name + ".Cost", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Mana", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-cost) } },
                null, null, null);
            var cooldown = Make<GameplayEffectDefinition>();
            cooldown.Populate(name + ".Cooldown", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                null, new List<string> { "Cooldown." + name }, null, null);
            var def = Make<GameplayAbilityDefinition>();
            def.Populate(name, new AbilityTagSet
            {
                ActivationBlockedTags = new List<string> { "State.Blocked" },
                ActivationOwnedTags = new List<string> { "Active." + name },
                AbilityTags = abilityTags ?? new List<string>(),
                BlockAbilitiesWithTags = blockWith ?? new List<string>(),
            }, null, null, null);
            def.BindEffects(costFx, cooldown);
            return def;
        }

        private float Mana => _gc.GetBaseValue("Mana");
        private bool OnCooldown => _gc.OwnedTags.HasTag("Cooldown.Spell");
        private bool HoldsOwnedTag => _gc.OwnedTags.HasTag("Active.Spell");
        private AbilityState State => _gc.GetAbility("Spell").State;

        private void AssertNothingCommitted()
        {
            Assert.That(Mana, Is.EqualTo(100f));
            Assert.That(OnCooldown, Is.False);
            Assert.That(HoldsOwnedTag, Is.False);
        }

        [Test]
        public void Start_PassingChecks_EntersPendingConfirmation_WithoutCommitting()
        {
            var a = _gc.BeginActivation("A", "Spell", 100);
            Assert.That(a.Phase, Is.EqualTo(ActivationPhase.Pending));
            Assert.That(a.Deadline, Is.EqualTo(100));
            Assert.That(State, Is.EqualTo(AbilityState.PendingConfirmation));
            AssertNothingCommitted();
            Assert.That(_trace, Is.EqualTo(new[] { "Pending:A" }));
        }

        [Test]
        public void Start_FailingChecks_IsRejectedAtOnce()
        {
            _gc.GrantTag("State.Blocked");
            var a = _gc.BeginActivation("A", "Spell");
            Assert.That(a.Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
            Assert.That(_gc.BeginActivation("B", "Unknown").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
        }

        [Test]
        public void Resolve_Ok_CommitsCostCooldownAndOwnedTags()
        {
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(Mana, Is.EqualTo(90f));
            Assert.That(OnCooldown && HoldsOwnedTag, Is.True);
            Assert.That(State, Is.EqualTo(AbilityState.Active));
            Assert.That(_gc.GetActivationAttempt("A").Phase, Is.EqualTo(ActivationPhase.Active));
        }

        [Test]
        public void Resolve_Failure_RejectsWithNothingSpent()
        {
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", false), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
        }

        [Test]
        public void Resolve_AtDeadline_BeforeTimerRuns_IsRejected()
        {
            _gc.BeginActivation("A", "Spell", 10);
            _now = 10; // clock moved, no ProcessActivationTimeouts yet
            Assert.That(_gc.GetActivationAttempt("A").Phase, Is.EqualTo(ActivationPhase.Pending));
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
        }

        [Test]
        public void Deadline_RejectsInDeadlineThenStartOrder()
        {
            _gc.GrantAbility(Ability("Other", 1));
            _gc.GrantAbility(Ability("Third", 1));
            _gc.BeginActivation("A", "Spell", 30);
            _gc.BeginActivation("B", "Other", 10);
            _gc.BeginActivation("C", "Third", 10);
            _now = 50;
            _gc.ProcessActivationTimeouts();
            Assert.That(_trace.GetRange(3, 3), Is.EqualTo(new[] { "Rejected:B", "Rejected:C", "Rejected:A" }));
        }

        [Test]
        public void Resolve_FailedRecheck_IsRejected()
        {
            _gc.BeginActivation("A", "Spell");
            _gc.SetBaseValue("Mana", 5);
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(Mana, Is.EqualTo(5f));
            Assert.That(OnCooldown, Is.False);
        }

        [Test]
        public void Resolve_FailedCommit_LeavesNoPartialMutation()
        {
            _gc.ActivationCommitHook = _ => false;
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
        }

        [Test]
        public void Cancel_Pending_IsCancelled()
        {
            _gc.BeginActivation("A", "Spell");
            _gc.CancelActivation("A");
            Assert.That(_gc.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Cancelled));
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
            AssertNothingCommitted();
        }

        [Test]
        public void Cancel_Active_EndsIt_KeepsCostCooldownAndAccepted()
        {
            _gc.BeginActivation("A", "Spell");
            _gc.ResolveActivation("A", true);
            _gc.CancelActivation("A");
            var a = _gc.GetActivationAttempt("A");
            Assert.That(a.Phase, Is.EqualTo(ActivationPhase.Ended));
            Assert.That(a.Outcome, Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(Mana, Is.EqualTo(90f));
            Assert.That(OnCooldown, Is.True);
            Assert.That(HoldsOwnedTag, Is.False);
            Assert.That(_trace[_trace.Count - 1], Is.EqualTo("Ended:A"));
        }

        [Test]
        public void Ungrant_RetiresPendingAttempt()
        {
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.UngrantAbility("Spell"), Is.True);
            Assert.That(_gc.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Cancelled));
            Assert.That(_gc.GetAbility("Spell"), Is.Null);
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Cancelled));
            AssertNothingCommitted();
        }

        [Test]
        public void StaleResult_DoesNotAffectALaterAttempt()
        {
            _gc.BeginActivation("A", "Spell");
            _gc.CancelActivation("A");
            _gc.BeginActivation("B", "Spell");
            _gc.ResolveActivation("A", true);
            Assert.That(_gc.GetActivationAttempt("B").Phase, Is.EqualTo(ActivationPhase.Pending));
            AssertNothingCommitted();
        }

        [Test]
        public void Retransmission_ChangesNothing_DifferentPayload_Throws()
        {
            var a = _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.BeginActivation("A", "Spell", 5000), Is.SameAs(a));
            var e = Assert.Throws<UgasActivationException>(() => _gc.BeginActivation("A", "Spell", 7));
            Assert.That(e.Error, Is.EqualTo(ActivationError.IdentityReused));
            Assert.That(_trace, Is.EqualTo(new[] { "Pending:A" }));
        }

        [Test]
        public void Budget_CountsEveryNewId()
        {
            _gc.MaxActivationRequests = 2;
            _gc.BeginActivation("A", "Spell");
            _gc.BeginActivation("B", "Spell"); // rejected at start (A pending), still counts
            var e = Assert.Throws<UgasActivationException>(() => _gc.BeginActivation("C", "Spell"));
            Assert.That(e.Error, Is.EqualTo(ActivationError.BudgetExhausted));
            Assert.That(_gc.BeginActivation("B", "Spell").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
        }

        [Test]
        public void InvalidTimeout_Throws()
        {
            var e = Assert.Throws<UgasActivationException>(() => _gc.BeginActivation("A", "Spell", 0));
            Assert.That(e.Error, Is.EqualTo(ActivationError.InvalidTimeout));
            Assert.That(_gc.ActivationAttempts, Is.Empty);
        }

        [Test]
        public void SyncActivation_IsRefusedWhilePending_AndStillWorksOtherwise()
        {
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.TryActivateAbilityByName("Spell"), Is.False);
            _gc.CancelActivation("A");
            Assert.That(_gc.TryActivateAbilityByName("Spell"), Is.True);
            Assert.That(Mana, Is.EqualTo(90f));
            Assert.That(_gc.ActivationAttempts.Count, Is.EqualTo(1));
        }

        [Test]
        public void Resolve_RefusedCooldownApplication_RejectsWithNothingSpent()
        {
            _gc.GetAbility("Spell").Definition.Cooldown.SetApplicationBlockedTags(new List<string> { "State.NoCooldown" });
            _gc.GrantTag("State.NoCooldown");
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
        }

        [Test]
        public void Cancel_FromCommitHook_StaysCancelled()
        {
            _gc.ActivationCommitHook = a => { _gc.CancelActivation(a.Id); return true; };
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Cancelled));
            Assert.That(_gc.GetActivationAttempt("A").Phase, Is.EqualTo(ActivationPhase.Ended));
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
            AssertNothingCommitted();
        }

        [Test]
        public void Cancel_DuringCommit_EndsTheAbilityOnceActive()
        {
            bool once = false;
            _gc.Effects.OnEffectEvent += _ => { if (!once) { once = true; _gc.CancelActivation("A"); } };
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(once, Is.True);
            Assert.That(_gc.GetActivationAttempt("A").Phase, Is.EqualTo(ActivationPhase.Ended));
            Assert.That(State, Is.Not.EqualTo(AbilityState.Active));
            Assert.That(Mana, Is.EqualTo(90f));
            Assert.That(HoldsOwnedTag, Is.False);
        }

        [Test]
        public void UngrantAll_RetiresEveryPendingAttempt_WhenACallbackForgetsEndedOnes()
        {
            _gc.GrantAbility(Ability("Other", 1));
            var a = _gc.BeginActivation("A", "Spell");
            var b = _gc.BeginActivation("B", "Other");
            _gc.OnActivationAttempt += (_, e) => { if (e == ActivationEvent.Cancelled) _gc.ForgetEndedActivationAttempts(); };
            _gc.UngrantAllAbilities();
            Assert.That(a.Outcome, Is.EqualTo(ActivationOutcome.Cancelled));
            Assert.That(b.Outcome, Is.EqualTo(ActivationOutcome.Cancelled));
        }

        [Test]
        public void Tick_SurvivesAnEndCallbackThatUngrants()
        {
            var def = Ability("Timed", 1);
            def.Populate("Timed", new AbilityTagSet(), new List<AbilityTaskDefinition>
            {
                new AbilityTaskDefinition { Type = "WaitDelay", Params = new List<TaskParam> { new TaskParam { Key = "Duration", Value = "0.5" } } },
            }, null, null);
            _gc.GrantAbility(def);
            _gc.BeginActivation("T", "Timed");
            Assert.That(_gc.ResolveActivation("T", true), Is.EqualTo(ActivationOutcome.Accepted));
            _gc.OnActivationAttempt += (_, e) => { if (e == ActivationEvent.Ended) _gc.UngrantAbility("Spell"); };
            Assert.DoesNotThrow(() => _gc.Tick(1f));
            Assert.That(_gc.GetActivationAttempt("T").Phase, Is.EqualTo(ActivationPhase.Ended));
            Assert.That(_gc.GetAbility("Spell"), Is.Null);
        }

        // Review PR 69, finding 1: a cost-event subscriber cannot slip a cooldown-blocking tag between the cost
        // and the cooldown; effect events are held until the commit settles, so both apply.
        [Test]
        public void Commit_CostEventSubscriber_CannotSplitCostFromCooldown()
        {
            _gc.GetAbility("Spell").Definition.Cooldown.SetApplicationBlockedTags(new List<string> { "State.NoCooldown" });
            bool cooldownSeen = false;
            _gc.Effects.OnEffectEvent += e =>
            {
                if (e.EffectName == "Spell.Cost") _gc.GrantTag("State.NoCooldown");
                if (e.EffectName == "Spell.Cooldown") cooldownSeen = true;
            };
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(Mana, Is.EqualTo(90f));
            Assert.That(OnCooldown, Is.True);
            Assert.That(cooldownSeen, Is.True);
        }

        // Review PR 129: a direct GameplayAbility.TryActivate(gc) commits in a transaction as the controller path
        // does, so a cost-event subscriber that activates another ability runs after the commit settles.
        [Test]
        public void DirectTryActivate_CostEventSubscriberActivatingAnother_RunsAfterTheCommit()
        {
            _gc.GrantAbility(Ability("Other", 1));
            bool? nested = null;
            _gc.Effects.OnEffectEvent += e =>
            {
                if (e.EffectName == "Spell.Cost" && nested == null) nested = _gc.TryActivateAbility(_gc.GetAbility("Other").Handle);
            };
            Assert.DoesNotThrow(() => Assert.That(_gc.GetAbility("Spell").TryActivate(_gc), Is.True));
            Assert.That(nested, Is.True);
            Assert.That(State, Is.EqualTo(AbilityState.Active));
        }

        // Review PR 129: a direct TryActivate records the refusal of its cooldown, and fails with nothing spent.
        [Test]
        public void DirectTryActivate_RefusedCooldownApplication_FailsWithNothingSpent()
        {
            _gc.GetAbility("Spell").Definition.Cooldown.SetApplicationBlockedTags(new List<string> { "State.NoCooldown" });
            _gc.GrantTag("State.NoCooldown");
            Assert.That(_gc.GetAbility("Spell").TryActivate(_gc), Is.False);
            Assert.That(Mana, Is.EqualTo(100f));
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
        }

        // Review PR 69, finding 1: a cooldown at its MaxInstances cap fails the commit up front, nothing spent.
        [Test]
        public void Grant_CooldownThatGrantsNoTag_IsRefused()
        {
            // §8.3, §4.3: a cooldown that grants no Cooldown.* tag is an authoring error, so the grant is refused
            // (its MaxInstances cap can no longer decide a commit: a tagged cooldown is rejected by its tag first).
            var def = Ability("Capped", 10);
            var cooldown = Make<GameplayEffectDefinition>();
            cooldown.Populate("Capped.Cooldown", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0, null, null, null, null);
            cooldown.SetMaxInstances(1);
            def.BindEffects(def.Cost, cooldown);
            LogAssert.Expect(LogType.Warning, new System.Text.RegularExpressions.Regex("does not grant 'Capped'"));
            Assert.That(_gc.GrantAbility(def).IsValid, Is.False);
            Assert.That(_gc.GetAbility("Capped"), Is.Null);
        }

        // §9.1: a cooldown whose Duration is not finite and > 0 fails its application, so the commit fails, nothing spent.
        [TestCase(0f)]
        [TestCase(float.NaN)]
        public void Resolve_CooldownWithInvalidDuration_RejectsWithNothingSpent(float duration)
        {
            var def = Ability("Timed", 10);
            var cooldown = Make<GameplayEffectDefinition>();
            cooldown.Populate("Timed.Cooldown", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(duration), default,
                ExecutionPolicy.RunInParallel, 0, null, new List<string> { "Cooldown.Timed" }, null, null);
            def.BindEffects(def.Cost, cooldown);
            _gc.GrantAbility(def);
            _gc.BeginActivation("A", "Timed");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(Mana, Is.EqualTo(100f));
            Assert.That(_gc.OwnedTags.HasTag("Cooldown.Timed"), Is.False);
            Assert.That(_gc.OwnedTags.HasTag("Active.Timed"), Is.False);
            Assert.That(_gc.GetAbility("Timed").State, Is.EqualTo(AbilityState.Granted));
        }

        // Review PR 69, finding 2: a resolve requested from the commit hook is serialized after the outer one and
        // rechecked against it, so two attempts cannot spend the same last resource.
        [Test]
        public void Resolve_FromCommitHook_IsSerialized_AndCannotOverspend()
        {
            _gc.GrantAbility(Ability("Big1", 80));
            _gc.GrantAbility(Ability("Big2", 80));
            _gc.BeginActivation("A", "Big1");
            _gc.BeginActivation("B", "Big2");
            ActivationOutcome? nested = ActivationOutcome.Accepted;
            _gc.ActivationCommitHook = a => { if (a.Id == "A") nested = _gc.ResolveActivation("B", true); return true; };
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(nested, Is.Null);
            Assert.That(_gc.GetActivationAttempt("B").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(Mana, Is.EqualTo(20f));
        }

        // Review PR 69, finding 3: ungrants requested by commit callbacks wait for the commit, then retire the
        // ability cleanly: nothing left Active, owned tags released, the attempt ended.
        [Test]
        public void UngrantAll_FromCommitCallbacks_RunsAfterCommit_AndCleansUp()
        {
            _gc.Effects.OnEffectEvent += _ => _gc.UngrantAllAbilities();
            var spell = _gc.GetAbility("Spell");
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(_gc.GetActivationAttempt("A").Phase, Is.EqualTo(ActivationPhase.Ended));
            Assert.That(spell.State, Is.EqualTo(AbilityState.NotGranted));
            Assert.That(_gc.GetAbility("Spell"), Is.Null);
            Assert.That(HoldsOwnedTag, Is.False);
            Assert.That(Mana, Is.EqualTo(90f));
        }

        // Review PR 69, finding 4: a retirement callback cannot start a new attempt on the ability being ungranted.
        [TestCase(false)]
        [TestCase(true)]
        public void Ungrant_RetirementCallback_CannotRestartTheAbility(bool all)
        {
            _gc.BeginActivation("A", "Spell");
            ActivationAttempt again = null;
            _gc.OnActivationAttempt += (a, e) => { if (e == ActivationEvent.Cancelled && a.Id == "A") again = _gc.BeginActivation("A2", "Spell"); };
            if (all) _gc.UngrantAllAbilities(); else _gc.UngrantAbility("Spell");
            Assert.That(again, Is.Not.Null);
            Assert.That(again.Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(_gc.GetAbility("Spell"), Is.Null);
        }

        // Review PR 69 (round 3), finding 1: execution and cue subscribers are held like effect events, so one
        // cannot invalidate the cooldown between the cost and the cooldown of a commit.
        [Test]
        public void Commit_CostExecutionSubscriber_CannotSplitCostFromCooldown()
        {
            _gc.GetAbility("Spell").Definition.Cooldown.SetApplicationBlockedTags(new List<string> { "State.NoCooldown" });
            _gc.Effects.OnEffectExecuted += (fx, _) => { if (fx.EffectName == "Spell.Cost") _gc.GrantTag("State.NoCooldown"); };
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(Mana, Is.EqualTo(90f));
            Assert.That(OnCooldown, Is.True);
        }

        // Review PR 69 (round 3), finding 2: the synchronous activation is a transaction; an ungrant from its
        // cost callback runs after it and retires the ability cleanly.
        [Test]
        public void SyncActivation_UngrantFromCostCallback_RunsAfterCommit_AndCleansUp()
        {
            var spell = _gc.GetAbility("Spell");
            _gc.Effects.OnEffectExecuted += (fx, _) => { if (fx.EffectName == "Spell.Cost") _gc.UngrantAbility("Spell"); };
            Assert.That(_gc.TryActivateAbilityByName("Spell"), Is.True);
            Assert.That(spell.State, Is.EqualTo(AbilityState.NotGranted));
            Assert.That(_gc.GetAbility("Spell"), Is.Null);
            Assert.That(HoldsOwnedTag, Is.False);
            Assert.That(Mana, Is.EqualTo(90f));
        }

        // Review PR 69 (round 3), finding 3: a notification raised while held ones drain queues behind them.
        [Test]
        public void EndFromDrainedCallback_DoesNotOvertakeAccepted()
        {
            _gc.Effects.OnEffectEvent += e => { if (e.EffectName == "Spell.Cost") _gc.GetAbility("Spell").EndAbility(); };
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(_trace, Is.EqualTo(new[] { "Pending:A", "Accepted:A", "Ended:A" }));
        }

        private sealed class GrantTagCalc : IExecutionCalculation
        {
            public void Execute(ExecutionContext context) => ((UgasController)context.Target).GrantTag("State.NoCooldown");
        }

        // Review PR 69 (round 4), finding 1: the cost's execution calculation refuses the cooldown after the
        // preflight; the commit rolls back entirely and is never Accepted.
        [Test]
        public void Commit_CooldownRefusedByCostExecution_RollsBackEverything()
        {
            var def = _gc.GetAbility("Spell").Definition;
            def.Cooldown.SetApplicationBlockedTags(new List<string> { "State.NoCooldown" });
            _gc.RegisterExecution("GrantNoCooldown", new GrantTagCalc());
            def.Cost.SetExecutionClass("GrantNoCooldown");
            var tagEvents = new List<string>();
            var effectEvents = new List<string>();
            _gc.OwnedTags.OnTagChanged += (t, present) => tagEvents.Add(t.Id + ":" + present);
            _gc.Effects.OnEffectEvent += e => effectEvents.Add(e.Kind + ":" + e.EffectName);
            _gc.BeginActivation("A", "Spell");
            // Review PR 415: the preflight cost check runs the execution on a read-only view; it grants nothing.
            Assert.That(_gc.OwnedTags.HasTag("State.NoCooldown"), Is.False);
            Assert.That(tagEvents, Is.Empty);
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
            Assert.That(_gc.OwnedTags.HasTag("State.NoCooldown"), Is.False);
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
            Assert.That(_trace, Is.EqualTo(new[] { "Pending:A", "Rejected:A" }));
            Assert.That(tagEvents, Is.Empty);
            Assert.That(effectEvents, Is.Empty);
        }

        private GameplayEffectDefinition Held(string name, string granted)
        {
            var e = Make<GameplayEffectDefinition>();
            e.Populate(name, DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0, null,
                new List<string> { granted }, null, null);
            return e;
        }

        // Review PR 121, finding 1: a commit cannot stage removals (§8.4), so an application made inside it that
        // would remove other instances (§9.1 RemoveEffectsWithTags) fails the commit, and the rollback leaves the
        // instances it would have removed in place.
        [Test]
        public void Commit_PurgeAppliedByCostExecution_RollsBackWithItsTargetsIntact()
        {
            var debuff = Held("Debuff", "Debuff");
            var debuffHandle = _gc.ApplyEffect(debuff).Handle;
            var purge = Make<GameplayEffectDefinition>();
            purge.Populate("Purge", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0, null, null, null, null);
            purge.SetRemoveEffectsWithTags(new List<string> { "Debuff" });
            _gc.RegisterExecution("ApplyPurge", new ApplyCalc { Effect = purge });
            _gc.GetAbility("Spell").Definition.Cost.SetExecutionClass("ApplyPurge");
            _gc.BeginActivation("A", "Spell");
            try { _gc.ResolveActivation("A", true); } catch (System.InvalidOperationException) { }
            Assert.That(_gc.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
            Assert.That(_gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(_gc.Effects.ActiveEffects[0].Handle, Is.EqualTo(debuffHandle));
            Assert.That(_gc.Effects.ActiveEffects[0].Definition, Is.EqualTo(debuff));
            Assert.That(_gc.OwnedTags.GetTagCount("Debuff"), Is.EqualTo(1));
        }

        // Review PR 121, finding 1: the same for a §9.6 ReplaceOldest application at MaxInstances.
        [Test]
        public void Commit_ReplaceOldestAppliedByCostExecution_RollsBackWithTheOldestIntact()
        {
            var stack = Held("Stack", "Status.Stack");
            stack.SetMaxInstances(1);
            stack.SetOverflowPolicy(OverflowPolicy.ReplaceOldest);
            var oldestHandle = _gc.ApplyEffect(stack).Handle;
            _gc.RegisterExecution("ApplyStack", new ApplyCalc { Effect = stack });
            _gc.GetAbility("Spell").Definition.Cost.SetExecutionClass("ApplyStack");
            _gc.BeginActivation("A", "Spell");
            try { _gc.ResolveActivation("A", true); } catch (System.InvalidOperationException) { }
            Assert.That(_gc.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
            Assert.That(_gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(_gc.Effects.ActiveEffects[0].Handle, Is.EqualTo(oldestHandle));
            Assert.That(_gc.Effects.ActiveEffects[0].Definition, Is.EqualTo(stack));
            Assert.That(_gc.OwnedTags.GetTagCount("Status.Stack"), Is.EqualTo(1));
        }

        private sealed class ThrowCalc : IExecutionCalculation
        {
            public void Execute(ExecutionContext context) => throw new System.InvalidOperationException("calc");
        }

        private sealed class DestroyCalc : IExecutionCalculation
        {
            public void Execute(ExecutionContext context) =>
                typeof(UgasController).GetMethod("OnDestroy", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
                    .Invoke(context.Target, null);
        }

        // Review PR 69 (round 6), finding 1: a throwing execution rolls the commit back and rejects the attempt.
        [Test]
        public void Commit_ThrowingExecution_RollsBackAndRejects()
        {
            _gc.RegisterExecution("Throw", new ThrowCalc());
            _gc.GetAbility("Spell").Definition.Cost.SetExecutionClass("Throw");
            _gc.BeginActivation("A", "Spell");
            Assert.Throws<System.InvalidOperationException>(() => _gc.ResolveActivation("A", true));
            Assert.That(_gc.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
            Assert.That(_trace, Is.EqualTo(new[] { "Pending:A", "Rejected:A" }));
        }

        // Review PR 69 (round 6), finding 2: destruction during the commit fails the final gate.
        [Test]
        public void Commit_DestroyedByExecution_IsRejected()
        {
            _gc.RegisterExecution("Destroy", new DestroyCalc());
            _gc.GetAbility("Spell").Definition.Cost.SetExecutionClass("Destroy");
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
        }

        // Review PR 69 (round 6), finding 3: a deadline that passes during the commit hook fails the attempt.
        [Test]
        public void CommitHook_PastDeadline_IsRejected()
        {
            _gc.ActivationCommitHook = _ => { _now = 10; return true; };
            _gc.BeginActivation("A", "Spell", 10);
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
        }

        // Review PR 69 (round 4), finding 2: a tag-change subscriber runs after the commit, so the committing
        // ability is Active and its BlockAbilitiesWithTags holds.
        [Test]
        public void Commit_TagChangeSubscriber_RunsAfterCommit_AndIsBlocked()
        {
            _gc.UngrantAbility("Spell");
            _gc.GrantAbility(Ability("Spell", 10, null, new List<string> { "Ability.Other" }));
            var other = _gc.GetAbility(_gc.GrantAbility(Ability("Other", 0, new List<string> { "Ability.Other" })));
            bool? activated = null;
            _gc.OwnedTags.OnTagChanged += (t, present) =>
            {
                if (present && t == _gc.TagRegistry.Find("Cooldown.Spell")) activated = _gc.TryActivateAbilityByName("Other");
            };
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(activated, Is.False);
            Assert.That(other.State, Is.EqualTo(AbilityState.Granted));
        }

        // Review PR 69 (round 4), finding 3: destroying the controller retires its attempts and refuses later resolutions.
        [Test]
        public void Destroy_RetiresPendingAttempts_AndRejectsLaterResolution()
        {
            _gc.BeginActivation("A", "Spell");
            typeof(UgasController).GetMethod("OnDestroy", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
                .Invoke(_gc, null);
            Assert.That(_gc.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Cancelled));
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Cancelled));
            Assert.That(_gc.BeginActivation("B", "Spell").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
        }

        // Review PR 69 (round 4), finding 4: a subscriber resolving on Pending cannot let Accepted overtake Pending.
        [Test]
        public void PendingNotification_IsSerialized_WithAnImmediateResolve()
        {
            _gc.GrantAbility(Ability("Other", 0));
            var later = new List<string>();
            _gc.OnActivationAttempt += (a, e) => { if (e == ActivationEvent.Pending) _gc.ResolveActivation(a.Id, true); };
            _gc.OnActivationAttempt += (a, e) => later.Add(e + ":" + a.Id);
            _gc.BeginActivation("A", "Spell");
            Assert.That(later, Is.EqualTo(new[] { "Pending:A", "Accepted:A" }));
        }

        // Review PR 69 (round 4), finding 5: an ungrant during the ability's own end leaves it NotGranted.
        [Test]
        public void UngrantDuringEnding_StaysNotGranted()
        {
            var spell = _gc.GetAbility("Spell");
            _gc.OwnedTags.OnTagChanged += (t, present) =>
            {
                if (!present && t == _gc.TagRegistry.Find("Active.Spell")) _gc.UngrantAbility("Spell");
            };
            Assert.That(_gc.TryActivateAbilityByName("Spell"), Is.True);
            spell.EndAbility();
            Assert.That(spell.State, Is.EqualTo(AbilityState.NotGranted));
            Assert.That(_gc.GetAbility("Spell"), Is.Null);
        }

        // Review PR 69 (round 5), finding 1: a cooldown removed from its own Applied event cues Add then Remove.
        [Test]
        public void CooldownRemovedOnApplied_CuesAddBeforeRemove()
        {
            var def = _gc.GetAbility("Spell").Definition;
            var cooldown = Make<GameplayEffectDefinition>();
            cooldown.Populate("Spell.Cooldown", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                null, new List<string> { "Cooldown.Spell" }, null, new List<string> { "GameplayCue.Cooldown" });
            def.BindEffects(def.Cost, cooldown);
            var cues = new List<CueNotifyType>();
            _gc.OnGameplayCue += e => cues.Add(e.Type);
            _gc.Effects.OnEffectEvent += e =>
            {
                if (e.Kind == EffectEventKind.Applied && e.EffectName == "Spell.Cooldown") _gc.RemoveEffect(e.Handle);
            };
            Assert.That(_gc.TryActivateAbilityByName("Spell"), Is.True);
            Assert.That(cues, Is.EqualTo(new[] { CueNotifyType.Add, CueNotifyType.Remove }));
            Assert.That(OnCooldown, Is.False);
        }

        private sealed class RemoveEffectCalc : IExecutionCalculation
        {
            public int Handle;
            public bool Returned;
            public void Execute(ExecutionContext context)
            {
                var gc = (UgasController)context.Target;
                Returned = gc.RemoveEffect(Handle);
                gc.GrantTag("State.NoCooldown");
            }
        }

        // Review PR 69 (round 5), finding 2: §9.5 executions only produce modifiers; an effect removal made from
        // one mid-commit is queued, so a rolled-back commit leaves the pre-existing effect and its tags intact.
        [Test]
        public void Commit_ExecutionRemovingForeignEffect_IsDeferred_AndSurvivesRollback()
        {
            var buff = Make<GameplayEffectDefinition>();
            buff.Populate("Buff", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                null, new List<string> { "State.Buffed" }, null, null);
            int handle = _gc.ApplyEffect(buff, 1).Handle;
            var def = _gc.GetAbility("Spell").Definition;
            def.Cooldown.SetApplicationBlockedTags(new List<string> { "State.NoCooldown" });
            var calc = new RemoveEffectCalc { Handle = handle };
            _gc.RegisterExecution("RemoveBuff", calc);
            def.Cost.SetExecutionClass("RemoveBuff");
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(calc.Returned, Is.True);
            AssertNothingCommitted();
            // The deferred removal ran after the rollback: the effect and its tag left together.
            Assert.That(_gc.OwnedTags.HasTag("State.Buffed"), Is.False);
            foreach (var a in _gc.Effects.ActiveEffects) Assert.That(a.Handle, Is.Not.EqualTo(handle));
        }

        private sealed class CancelCalc : IExecutionCalculation
        {
            public void Execute(ExecutionContext context)
            {
                var gc = (UgasController)context.Target;
                gc.CancelActivation("B");
                gc.UngrantAbility("Other");
                gc.GrantTag("State.NoCooldown");
            }
        }

        // Review PR 69 (round 5), finding 3: lifecycle requests made from an execution mid-commit survive rollback.
        [Test]
        public void Commit_ExecutionLifecycleRequests_SurviveRollback()
        {
            var other = _gc.GetAbility(_gc.GrantAbility(Ability("Other", 0)));
            var def = _gc.GetAbility("Spell").Definition;
            def.Cooldown.SetApplicationBlockedTags(new List<string> { "State.NoCooldown" });
            _gc.RegisterExecution("Cancel", new CancelCalc());
            def.Cost.SetExecutionClass("Cancel");
            _gc.BeginActivation("B", "Other");
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
            Assert.That(_gc.GetActivationAttempt("B").Outcome, Is.EqualTo(ActivationOutcome.Cancelled));
            Assert.That(_trace, Is.EqualTo(new[] { "Pending:B", "Pending:A", "Rejected:A", "Cancelled:B" }));
            Assert.That(_gc.GetAbility("Other"), Is.Null);
            Assert.That(other.State, Is.EqualTo(AbilityState.NotGranted));
        }

        // Review PR 69 (round 5), finding 4: a commit hook that destroys the controller rejects the attempt.
        [Test]
        public void CommitHook_DestroyingController_Rejects_WithNothingSpent()
        {
            _gc.ActivationCommitHook = a =>
            {
                typeof(UgasController).GetMethod("OnDestroy", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)
                    .Invoke(_gc, null);
                return true;
            };
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
        }
    
        private sealed class AdvanceClockCalc : IExecutionCalculation
        {
            public System.Action Run;
            public void Execute(ExecutionContext context) => Run();
        }

        // Review PR 69 (round 7), finding 1: a rejected commit restores an existing record that a RunInMerge
        // cooldown changed in place (expiry, InstanceCount, payload), not only removes records it added.
        [Test]
        public void Commit_RejectedAfterMerge_RestoresTheExistingRecord()
        {
            var def = _gc.GetAbility("Spell").Definition;
            def.Cooldown.Populate("Spell.Cooldown", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(10), default,
                ExecutionPolicy.RunInMerge, 0, null, null, null, null);
            var existing = _gc.ApplyEffect(def.Cooldown, 1);
            _gc.Tick(5f);
            double expires = existing.ExpiresAt;
            var payload = existing.SetByCaller;
            _gc.RegisterExecution("Advance", new AdvanceClockCalc { Run = () => _now = 10 });
            def.Cost.SetExecutionClass("Advance");
            _gc.BeginActivation("A", "Spell", 10, new Dictionary<string, float> { { "Data.X", 1f } });
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(Mana, Is.EqualTo(100f));
            Assert.That(existing.ExpiresAt, Is.EqualTo(expires));
            Assert.That(existing.InstanceCount, Is.EqualTo(1));
            Assert.That(existing.SetByCaller, Is.SameAs(payload));
        }

        // Review PR 69 (round 7), finding 2: a throwing commit hook rejects the attempt and releases the ability.
        [Test]
        public void CommitHook_Throwing_RejectsAndReleases()
        {
            _gc.ActivationCommitHook = _ => throw new System.InvalidOperationException("reservation");
            _gc.BeginActivation("A", "Spell");
            Assert.Throws<System.InvalidOperationException>(() => _gc.ResolveActivation("A", true));
            Assert.That(_gc.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
            _gc.ActivationCommitHook = null;
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
            Assert.That(_trace, Is.EqualTo(new[] { "Pending:A", "Rejected:A" }));
        }

        // Review PR 69 (round 7), finding 3: a natural end runs through the transaction, so an Ended subscriber
        // that starts and resolves another attempt cannot make its events overtake Ended for later subscribers.
        [Test]
        public void NaturalEnd_ReentrantActivation_DoesNotOvertakeEnded()
        {
            _gc.GrantAbility(Ability("Other", 0));
            var later = new List<string>();
            _gc.OnActivationAttempt += (a, e) =>
            {
                if (e == ActivationEvent.Ended && a.Id == "A")
                {
                    _gc.BeginActivation("B", "Other");
                    _gc.ResolveActivation("B", true);
                }
            };
            _gc.OnActivationAttempt += (a, e) => later.Add(e + ":" + a.Id);
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Accepted));
            _gc.GetAbility("Spell").EndAbility();
            Assert.That(string.Join(",", later), Is.EqualTo("Pending:A,Accepted:A,Ended:A,Pending:B,Accepted:B"));
        }

        // ---- Review PR 69 (round 8): the commit gate covers every public mutating entry point ----

        private sealed class RunThenRefuseCooldownCalc : IExecutionCalculation
        {
            public System.Action<UgasController> Run;
            public System.Exception Thrown;
            public bool Rethrow;
            public void Execute(ExecutionContext context)
            {
                var gc = (UgasController)context.Target;
                try { Run(gc); }
                catch (System.Exception e) { Thrown = e; if (Rethrow) throw; }
                gc.GrantTag("State.NoCooldown"); // the cooldown is then refused: the commit rolls back
            }
        }

        private RunThenRefuseCooldownCalc ArmRollback(System.Action<UgasController> run, bool rethrow = false)
        {
            var def = _gc.GetAbility("Spell").Definition;
            def.Cooldown.SetApplicationBlockedTags(new List<string> { "State.NoCooldown" });
            var calc = new RunThenRefuseCooldownCalc { Run = run, Rethrow = rethrow };
            _gc.RegisterExecution("Gate", calc);
            def.Cost.SetExecutionClass("Gate");
            return calc;
        }

        // Review PR 80: a commit made during a restore that merges into a restored record still waiting to
        // capture, then rolls back, leaves the record waiting; the end of the restore captures it.
        [Test]
        public void Commit_RejectedAfterMergeIntoUncapturedRestore_StillCapturesAtRestoreEnd()
        {
            var anthem = Make<GameplayEffectDefinition>();
            anthem.Populate("GE_Anthem", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInMerge, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition
                    {
                        Attribute = "Mana", Operation = ModifierOp.Add,
                        Magnitude = new MagnitudeDefinition
                        {
                            Type = MagnitudeType.AttributeBased, BackingAttribute = "Mana", Source = MagnitudeSource.Target,
                            Coefficient = 0.5f, Snapshot = true,
                        },
                    },
                }, new List<string> { "State.Anthem" }, null, null);
            _gc.ApplyEffect(anthem, 1);
            Assert.That(_gc.GetCurrentValue("Mana"), Is.EqualTo(150f).Within(1e-4f));
            var snapshot = _gc.CaptureSnapshot();
            for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
            {
                var r = snapshot.ActiveEffects[i];
                r.CapturedMagnitudes = null;
                snapshot.ActiveEffects[i] = r;
            }

            ArmRollback(gc => gc.ApplyEffect(anthem, 1));
            bool once = false;
            ActivationOutcome? outcome = null;
            _gc.OwnedTags.OnTagChanged += (tag, added) =>
            {
                if (once || !added) return; // State.Anthem is the first tag the restore adds
                once = true;
                _gc.BeginActivation("A", "Spell");
                outcome = _gc.ResolveActivation("A", true);
            };
            _gc.RestoreSnapshot(snapshot);

            Assert.That(once, Is.True, "the subscriber ran during the restore");
            Assert.That(outcome, Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(_gc.GetCurrentValue("Mana"), Is.EqualTo(150f).Within(1e-4f), "captured 0.5 x 100 at the restore end");
            _gc.SetBaseValue("Mana", 200f);
            _gc.RecalculateAttributes();
            Assert.That(_gc.GetCurrentValue("Mana"), Is.EqualTo(250f).Within(1e-4f), "the capture stays fixed");
        }

        // Finding 1: a synchronous activation from inside a commit is refused, so a rolled-back outer commit
        // cannot leave another ability Active without its committed resources.
        [Test]
        public void Commit_SynchronousActivationFromExecution_Throws_AndLeavesOtherGranted()
        {
            var other = _gc.GetAbility(_gc.GrantAbility(Ability("Other", 0)));
            ArmRollback(gc => gc.TryActivateAbilityByName("Other"), rethrow: true);
            _gc.BeginActivation("A", "Spell");
            Assert.Throws<System.InvalidOperationException>(() => _gc.ResolveActivation("A", true));
            Assert.That(_gc.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(other.State, Is.EqualTo(AbilityState.Granted));
            Assert.That(_gc.OwnedTags.HasTag("Active.Other"), Is.False);
            AssertNothingCommitted();
        }

        // Review PR 129, P1: a synchronous Commit runs under the commit gate too, so an activation its Cost starts cannot
        // stay Active once the refused Cooldown rolls the Commit back.
        [Test]
        public void SyncCommit_ActivationFromExecution_IsRefused_AndRollbackLeavesOtherGranted()
        {
            var other = _gc.GetAbility(_gc.GrantAbility(Ability("Other", 0)));
            var calc = ArmRollback(gc => gc.TryActivateAbilityByName("Other"));
            Assert.That(_gc.TryActivateAbilityByName("Spell"), Is.False);
            Assert.That(calc.Thrown, Is.InstanceOf<System.InvalidOperationException>());
            Assert.That(other.State, Is.EqualTo(AbilityState.Granted));
            Assert.That(_gc.OwnedTags.HasTag("Active.Other"), Is.False);
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
            AssertNothingCommitted();
        }

        // Finding 2: a removal through the public effects system is queued too, so rollback never strands the
        // removed effect's tags; the removal runs once the commit settles.
        [Test]
        public void Commit_EffectsSystemRemovalFromExecution_IsDeferred_AndSurvivesRollback()
        {
            var buff = Make<GameplayEffectDefinition>();
            buff.Populate("Buff", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                null, new List<string> { "State.Buffed" }, null, null);
            int handle = _gc.ApplyEffect(buff, 1).Handle;
            bool returned = false;
            ArmRollback(gc => returned = gc.Effects.RemoveEffect(handle));
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(returned, Is.True);
            AssertNothingCommitted();
            Assert.That(_gc.OwnedTags.HasTag("State.Buffed"), Is.False);
            foreach (var a in _gc.Effects.ActiveEffects) Assert.That(a.Handle, Is.Not.EqualTo(handle));
        }

        // Finding 3: a timeout sweep from inside a commit is queued, so the attempts it rejects keep their
        // terminal notifications through a rollback.
        [Test]
        public void Commit_TimeoutSweepFromExecution_IsDeferred_AndNotifies()
        {
            _gc.GrantAbility(Ability("Other", 0));
            _gc.BeginActivation("B", "Other", 10);
            _gc.BeginActivation("A", "Spell", 1000);
            ArmRollback(gc => { _now = 20; gc.ProcessActivationTimeouts(); });
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
            Assert.That(_gc.GetActivationAttempt("B").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(_trace, Is.EqualTo(new[] { "Pending:B", "Pending:A", "Rejected:A", "Rejected:B" }));
        }

        // The audited set: each public mutating entry point called from an execution mid-commit either throws
        // (it must answer now) or is deferred; either way the rolled-back commit leaves nothing behind.
        [TestCase("TryActivateAbility", true)]
        [TestCase("BeginActivation", true)]
        [TestCase("GrantAbility", true)]
        [TestCase("AbilityTryActivate", true)]
        [TestCase("RestoreSnapshot", true)]
        [TestCase("EffectsClearForRestore", true)]
        [TestCase("ResolveActivation", false)]
        [TestCase("CancelActivation", false)]
        [TestCase("ProcessActivationTimeouts", false)]
        [TestCase("UngrantAbility", false)]
        [TestCase("UngrantAllAbilities", false)]
        [TestCase("ForgetEndedActivationAttempts", false)]
        [TestCase("RemoveEffect", false)]
        [TestCase("RemoveEffectByName", false)]
        [TestCase("EffectsRemoveEffect", false)]
        [TestCase("Tick", false)]
        [TestCase("EffectsTick", false)]
        [TestCase("EffectsCloseInstant", false)]
        [TestCase("AbilityEnd", false)]
        [TestCase("AbilityCancel", false)]
        public void Commit_EveryMutatingEntryPoint_IsGated(string entry, bool throws)
        {
            var other = _gc.GetAbility(_gc.GrantAbility(Ability("Other", 0)));
            var buff = Make<GameplayEffectDefinition>();
            buff.Populate("Buff", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                null, new List<string> { "State.Buffed" }, null, null);
            int handle = _gc.ApplyEffect(buff, 1).Handle;
            var snapshot = _gc.CaptureSnapshot();
            var otherDef = Ability("Third", 0);
            System.Action<UgasController> run = entry switch
            {
                "TryActivateAbility" => gc => gc.TryActivateAbilityByName("Other"),
                "BeginActivation" => gc => gc.BeginActivation("C", "Other"),
                "GrantAbility" => gc => gc.GrantAbility(otherDef),
                "AbilityTryActivate" => gc => other.TryActivate(gc),
                "RestoreSnapshot" => gc => gc.RestoreSnapshot(snapshot),
                "EffectsClearForRestore" => gc => gc.Effects.ClearForRestore(),
                "ResolveActivation" => gc => gc.ResolveActivation("A", true),
                "CancelActivation" => gc => gc.CancelActivation("A"),
                "ProcessActivationTimeouts" => gc => gc.ProcessActivationTimeouts(),
                "UngrantAbility" => gc => gc.UngrantAbility("Other"),
                "UngrantAllAbilities" => gc => gc.UngrantAllAbilities(),
                "ForgetEndedActivationAttempts" => gc => gc.ForgetEndedActivationAttempts(),
                "RemoveEffect" => gc => gc.RemoveEffect(handle),
                "RemoveEffectByName" => gc => gc.RemoveEffectByName("Buff"),
                "EffectsRemoveEffect" => gc => gc.Effects.RemoveEffect(handle),
                "Tick" => gc => gc.Tick(1f),
                "EffectsTick" => gc => gc.Effects.Tick(1f),
                "EffectsCloseInstant" => gc => gc.Effects.CloseInstant(),
                "AbilityEnd" => gc => other.EndAbility(),
                "AbilityCancel" => gc => other.CancelAbility(),
                _ => throw new System.ArgumentException(entry),
            };
            var calc = ArmRollback(run);
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(calc.Thrown is System.InvalidOperationException, Is.EqualTo(throws), calc.Thrown?.ToString());
            AssertNothingCommitted();
            Assert.That(_gc.GetActivationAttempt("C"), Is.Null);
            Assert.That(other.State, Is.Not.EqualTo(AbilityState.Active));
            Assert.That(_gc.OwnedTags.HasTag("Active.Other"), Is.False);
            // Every effect still live owns its tag, and every owned buff tag has a live effect.
            bool live = false;
            foreach (var a in _gc.Effects.ActiveEffects) if (a.Handle == handle) live = true;
            Assert.That(_gc.OwnedTags.HasTag("State.Buffed"), Is.EqualTo(live));
        }
            // ---- Review PR 69 (round 9) ----

        private sealed class ApplyCalc : IExecutionCalculation
        {
            public GameplayEffectDefinition Effect;
            public int Count = 1;
            public bool RefuseCooldown;
            public void Execute(ExecutionContext context)
            {
                var gc = (UgasController)context.Target;
                for (int i = 0; i < Count; i++) gc.ApplyEffect(Effect);
                if (RefuseCooldown) gc.GrantTag("State.NoCooldown");
            }
        }

        // Finding 1: rolling back two queued RunInSequence instances never promotes the successor, so its
        // execution cannot leave an effect behind that the rollback does not know about.
        [Test]
        public void Rollback_QueuedSequence_IsNotPromoted()
        {
            var buff = Make<GameplayEffectDefinition>();
            buff.Populate("Buff", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                null, new List<string> { "State.Buffed" }, null, null);
            var seq = Make<GameplayEffectDefinition>();
            seq.Populate("Seq", DurationPolicy.Infinite, default,
                new PeriodDefinition { Period = 1f, ExecuteOnApplication = true }, ExecutionPolicy.RunInSequence, 0,
                null, new List<string> { "State.Seq" }, null, null);
            _gc.RegisterExecution("ApplyBuff", new ApplyCalc { Effect = buff });
            seq.SetExecutionClass("ApplyBuff");
            var def = _gc.GetAbility("Spell").Definition;
            def.Cooldown.SetApplicationBlockedTags(new List<string> { "State.NoCooldown" });
            _gc.RegisterExecution("ApplySeq", new ApplyCalc { Effect = seq, Count = 2, RefuseCooldown = true });
            def.Cost.SetExecutionClass("ApplySeq");
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
            Assert.That(_gc.Effects.ActiveEffects, Is.Empty);
            Assert.That(_gc.Effects.QueuedEffects, Is.Empty);
            Assert.That(_gc.OwnedTags.HasTag("State.Buffed") || _gc.OwnedTags.HasTag("State.Seq"), Is.False);
        }

        // Finding 2: a throwing effect subscriber does not drop the held Accepted notification.
        [Test]
        public void ThrowingEffectSubscriber_StillDeliversHeldNotifications()
        {
            _gc.Effects.OnEffectEvent += e => { if (e.EffectName == "Spell.Cost") throw new System.InvalidOperationException("sub"); };
            _gc.BeginActivation("A", "Spell");
            Assert.Throws<System.InvalidOperationException>(() => _gc.ResolveActivation("A", true));
            Assert.That(_gc.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(_trace, Is.EqualTo(new[] { "Pending:A", "Accepted:A" }));
        }

        // Finding 3: a cooldown whose application requirement the cost establishes commits, as TryActivateAbility does.
        [Test]
        public void Commit_CooldownRequirementGrantedByCost_IsAccepted()
        {
            var def = _gc.GetAbility("Spell").Definition;
            var cooldown = Make<GameplayEffectDefinition>();
            cooldown.Populate("Spell.Cooldown", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                null, new List<string> { "Cooldown.Spell" }, new List<string> { "State.Ready" }, null);
            def.BindEffects(def.Cost, cooldown);
            _gc.RegisterExecution("Ready", new GrantReadyCalc());
            def.Cost.SetExecutionClass("Ready");
            _gc.BeginActivation("A", "Spell");
            Assert.That(_gc.ResolveActivation("A", true), Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(OnCooldown, Is.True);
        }

        private sealed class GrantReadyCalc : IExecutionCalculation
        {
            public void Execute(ExecutionContext context) => ((UgasController)context.Target).GrantTag("State.Ready");
        }
    
        private sealed class RegisterSetCalc : IExecutionCalculation
        {
            public RuntimeAttributeSet Set;
            public void Execute(ExecutionContext context) => ((UgasController)context.Target).RegisterAttributeSet(Set);
        }

        // Review PR 69 (round 10), finding 1: registering an attribute set mid-commit is refused and rolled back.
        [Test]
        public void Commit_RegisterAttributeSet_IsRefused_AndRollsBack()
        {
            var set = Make<AttributeSetDefinition>();
            set.Populate("Async", null, new List<AttributeDefinition> { new AttributeDefinition { Name = "Mana", DefaultBaseValue = 20 } });
            _gc.RegisterExecution("Register", new RegisterSetCalc { Set = new RuntimeAttributeSet(set) });
            _gc.GetAbility("Spell").Definition.Cost.SetExecutionClass("Register");
            _gc.BeginActivation("A", "Spell");
            Assert.Catch(() => _gc.ResolveActivation("A", true));
            Assert.That(_gc.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            AssertNothingCommitted();
        }

        // Review PR 69 (round 10), finding 2: a throwing effect subscriber does not drop the cooldown's Add cue.
        [Test]
        public void ThrowingEffectSubscriber_KeepsHeldCues()
        {
            var def = _gc.GetAbility("Spell").Definition;
            var cooldown = Make<GameplayEffectDefinition>();
            cooldown.Populate("Spell.Cooldown", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                null, new List<string> { "Cooldown.Spell" }, null, new List<string> { "GameplayCue.Cooldown" });
            def.BindEffects(def.Cost, cooldown);
            var cues = new List<CueNotifyType>();
            _gc.OnGameplayCue += e => cues.Add(e.Type);
            _gc.Effects.OnEffectEvent += e =>
            {
                if (e.EffectName == "Spell.Cost") throw new System.InvalidOperationException("subscriber");
            };
            _gc.BeginActivation("A", "Spell");
            Assert.Throws<System.InvalidOperationException>(() => _gc.ResolveActivation("A", true));
            Assert.That(OnCooldown, Is.True);
            Assert.That(cues, Is.EqualTo(new[] { CueNotifyType.Add }));
        }

        private sealed class ThrowMagnitude : IMagnitudeCalculation
        {
            public float Calculate(MagnitudeCalculationContext c) => throw new System.InvalidOperationException("mmc");
        }

        // Review PR 69 (round 10), finding 3: a throwing requirement check rejects the attempt at once.
        [Test]
        public void BeginActivation_ThrowingValidation_RejectsAttempt()
        {
            _gc.RegisterMagnitudeCalculation("Throw", new ThrowMagnitude());
            var cost = _gc.GetAbility("Spell").Definition.Cost;
            cost.Populate("Spell.Cost", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Mana", Operation = ModifierOp.Add,
                    Magnitude = new MagnitudeDefinition { Type = MagnitudeType.CustomCalculation, CalculatorClass = "Throw" } } },
                null, null, null);
            Assert.Throws<System.InvalidOperationException>(() => _gc.BeginActivation("A", "Spell"));
            Assert.That(_gc.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
            Assert.That(_trace, Is.EqualTo(new[] { "Rejected:A" }));
            AssertNothingCommitted();
        }

        // Review PR 69 (round 10), finding 4: observation strings sort by code point, not UTF-16 unit.
        [Test]
        public void Adapter_SortsByCodePoint()
        {
            Assert.That(Conformance.Behavior.AsyncAdapter.CompareCodePoints("\uE000", "\U00010000"), Is.LessThan(0));
            Assert.That(Conformance.Behavior.AsyncAdapter.CompareCodePoints("a", "b"), Is.LessThan(0));
            Assert.That(Conformance.Behavior.AsyncAdapter.CompareCodePoints("ab", "a"), Is.GreaterThan(0));
        }

        [Test]
        public void Resolve_AbilityWithOnlyInstantTasks_ReportsAcceptedBeforeEnded()
        {
            var fx = Make<GameplayEffectDefinition>();
            fx.Populate("Instant.Hit", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Mana", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(1) } },
                null, null, null);
            _gc.RegisterEffect(fx);
            var def = Make<GameplayAbilityDefinition>();
            def.Populate("Quick", default, new List<AbilityTaskDefinition>
            {
                new AbilityTaskDefinition { Type = "ApplyEffectToOwner", Params = new List<TaskParam> { new TaskParam { Key = "EffectClass", Value = "Instant.Hit" } } },
            }, null, null);
            _gc.GrantAbility(def);

            _gc.BeginActivation("Q", "Quick");
            Assert.That(_gc.ResolveActivation("Q", true), Is.EqualTo(ActivationOutcome.Accepted));

            Assert.That(_trace, Is.EqualTo(new[] { "Pending:Q", "Accepted:Q", "Ended:Q" }));
        }

        // Review PR 129, P1: a synchronous Commit that throws through the commit gate is undone as the asynchronous
        // path undoes it: the cost, the cooldown and the stream draws roll back, and the ability returns to Granted.
        [Test]
        public void SyncCommit_PurgeAppliedByCostExecution_Throws_RollsBackAndResetsTheAbility()
        {
            var debuff = Held("Debuff", "Debuff");
            var debuffHandle = _gc.ApplyEffect(debuff).Handle;
            var purge = Make<GameplayEffectDefinition>();
            purge.Populate("Purge", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0, null, null, null, null);
            purge.SetRemoveEffectsWithTags(new List<string> { "Debuff" });
            _gc.RegisterExecution("ApplyPurge", new ApplyCalc { Effect = purge });
            _gc.GetAbility("Spell").Definition.Cost.SetExecutionClass("ApplyPurge");
            var draws = _gc.ControllerStream.Draws;
            Assert.Throws<System.InvalidOperationException>(() => _gc.TryActivateAbilityByName("Spell"));
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
            Assert.That(_gc.GetAbility("Spell").ActivationStream, Is.Null);
            Assert.That(_gc.ControllerStream.Draws, Is.EqualTo(draws));
            AssertNothingCommitted();
            Assert.That(_gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(_gc.Effects.ActiveEffects[0].Handle, Is.EqualTo(debuffHandle));
        }

        // Review PR 129, P2: a restore ends an activation silently (§14.4): releasing its ActivationOwnedTags
        // publishes no tag change.
        [Test]
        public void Restore_EndingAnActivation_ReleasesItsOwnedTagsSilently()
        {
            var snapshot = _gc.CaptureSnapshot();
            Assert.That(_gc.TryActivateAbilityByName("Spell"), Is.True);
            Assert.That(HoldsOwnedTag, Is.True);
            var owned = _gc.OwnedTags.Registry.Find("Active.Spell");
            var changes = new List<bool>();
            _gc.OwnedTags.OnTagChanged += (tag, added) => { if (tag.Equals(owned)) changes.Add(added); };
            _gc.RestoreSnapshot(snapshot);
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
            Assert.That(HoldsOwnedTag, Is.False);
            Assert.That(changes, Is.Empty);
        }

        // Review PR 129, P2: a snapshot captured during an activation holds no ActivationOwnedTags (§14.2: as if the
        // activation were cancelled), so the restore that ends the activation does not grant them back as loose tags.
        [Test]
        public void CaptureDuringActivation_ExcludesActivationOwnedTags_RestoreLeavesNoneStranded()
        {
            Assert.That(_gc.TryActivateAbilityByName("Spell"), Is.True);
            Assert.That(HoldsOwnedTag, Is.True);
            var snapshot = _gc.CaptureSnapshot();
            Assert.That(snapshot.OwnedTags, Does.Not.Contain("Active.Spell"));
            _gc.RestoreSnapshot(snapshot);
            Assert.That(State, Is.EqualTo(AbilityState.Granted));
            Assert.That(_gc.OwnedTags.GetTagCount("Active.Spell"), Is.EqualTo(0));
        }
    }
}
