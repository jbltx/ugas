using System.Collections.Generic;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Input;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Grants and their handles (§4.5, §8): each grant has its own handle from the controller's grant sequence,
    /// two grants of one ability are two grants, activation by name stops at the first grant that activates,
    /// activation by input attempts every bound grant (§11.9), and ungranting cancels the grant's attempt (§8.6).
    /// </summary>
    [TestFixture]
    public class GrantHandleTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController Gc()
        {
            var go = new GameObject("Grants");
            _spawned.Add(go);
            return go.AddComponent<UgasController>();
        }

        // Stays Active for 10 s, so a second activation of the same grant fails check 2.
        private GameplayAbilityDefinition Waiting(string name)
        {
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            so.Populate(name, default, new List<AbilityTaskDefinition>
            {
                new AbilityTaskDefinition { Type = "WaitDelay", Params = new List<TaskParam> { new TaskParam { Key = "Duration", Value = "10" } } },
            }, null, null);
            return so;
        }

        [Test]
        public void GrantingTwice_MakesTwoGrantsWithAscendingHandles()
        {
            var gc = Gc();
            var def = Waiting("GA_Slash");
            var a = gc.GrantAbility(def);
            var b = gc.GrantAbility(def);

            Assert.That(a.IsValid && b.IsValid, Is.True);
            Assert.That(b.Value, Is.GreaterThan(a.Value));
            Assert.That(gc.GrantedAbilities.Count, Is.EqualTo(2));
            Assert.That(gc.GetAbility(a), Is.Not.SameAs(gc.GetAbility(b)));
            Assert.That(gc.GetAbility(a).Handle, Is.EqualTo(a));

            Assert.That(gc.TryActivateAbility(b), Is.True);
            Assert.That(gc.GetAbility(b).State, Is.EqualTo(AbilityState.Active));
            Assert.That(gc.GetAbility(a).State, Is.EqualTo(AbilityState.Granted), "activation state is per grant");
            Assert.That(gc.TryActivateAbility(b), Is.False, "Single: the grant is already active");
            Assert.That(gc.TryActivateAbility(a), Is.True);
        }

        [Test]
        public void Handles_AreNeverReissued()
        {
            var gc = Gc();
            var def = Waiting("GA_Slash");
            var a = gc.GrantAbility(def);
            Assert.That(gc.RemoveAbility(a), Is.True);
            var b = gc.GrantAbility(def);

            Assert.That(b, Is.Not.EqualTo(a));
            Assert.That(b.Value, Is.GreaterThan(a.Value));
            Assert.That(gc.GetAbility(a), Is.Null);
            Assert.That(gc.TryActivateAbility(a), Is.False, "a stale handle fails the Granted check");
            Assert.That(gc.RemoveAbility(a), Is.False);
            Assert.That(gc.GetAbility(b).State, Is.EqualTo(AbilityState.Granted));
        }

        [Test]
        public void ActivateByName_TriesGrantsInHandleOrder_AndStopsAtFirstSuccess()
        {
            var gc = Gc();
            var def = Waiting("GA_Slash");
            var a = gc.GrantAbility(def);
            var b = gc.GrantAbility(def);

            Assert.That(gc.TryActivateAbilityByName("GA_Slash"), Is.True);
            Assert.That(gc.GetAbility(a).State, Is.EqualTo(AbilityState.Active), "lowest handle first");
            Assert.That(gc.GetAbility(b).State, Is.EqualTo(AbilityState.Granted), "stops at the first success");

            Assert.That(gc.TryActivateAbilityByName("GA_Slash"), Is.True, "the first grant fails, the second activates");
            Assert.That(gc.GetAbility(b).State, Is.EqualTo(AbilityState.Active));

            Assert.That(gc.TryActivateAbilityByName("GA_Slash"), Is.False, "every grant failed");
            Assert.That(gc.TryActivateAbilityByName("GA_Missing"), Is.False, "no grant: fails the Granted check");
        }

        [Test]
        public void ActivateByInputID_AttemptsEveryBoundGrant_InHandleOrder()
        {
            var gc = Gc();
            var slash = Waiting("GA_Slash");
            var a = gc.GrantAbility(slash, 1, "Attack");
            var other = gc.GrantAbility(Waiting("GA_Kick"), 1, "Kick");
            var b = gc.GrantAbility(slash, 1, "Attack");

            Assert.That(gc.TryActivateAbilitiesByInputID("Attack"), Is.True);
            Assert.That(gc.GetAbility(a).State, Is.EqualTo(AbilityState.Active));
            Assert.That(gc.GetAbility(b).State, Is.EqualTo(AbilityState.Active), "does not stop at the first success");
            Assert.That(gc.GetAbility(other).State, Is.EqualTo(AbilityState.Granted), "not bound to the action");
        }

        [Test]
        public void Restore_KeepsEveryGrant_WithLevelsAndHandles()
        {
            var src = Gc();
            var def = Waiting("GA_Slash");
            var a = src.GrantAbility(def, 2);
            var removed = src.GrantAbility(Waiting("GA_Kick"));
            var b = src.GrantAbility(def, 5);
            src.RemoveAbility(removed);
            var snapshot = src.CaptureSnapshot();

            var dst = Gc();
            dst.RestoreSnapshot(snapshot);

            Assert.That(dst.GrantedAbilities.Count, Is.EqualTo(2), "both grants of one ability come back");
            Assert.That(dst.GetAbility(a).Level, Is.EqualTo(2));
            Assert.That(dst.GetAbility(b).Level, Is.EqualTo(5));
            Assert.That(dst.GrantAbility(def).Value, Is.GreaterThan(b.Value), "issued above the save's LastGrantHandle");
        }

        [Test]
        public void Restore_KeepsInputBindings()
        {
            var src = Gc();
            var def = Waiting("GA_Slash");
            src.GrantAbility(def, 1, "Attack");
            src.GrantAbility(def, 1, "Attack");
            var snapshot = src.CaptureSnapshot();

            var dst = Gc();
            dst.RestoreSnapshot(snapshot);

            Assert.That(dst.TryActivateAbilitiesByInputID("Attack"), Is.True);
            Assert.That(dst.GrantedAbilities[0].InputID, Is.EqualTo("Attack"));
            Assert.That(dst.GrantedAbilities[0].State, Is.EqualTo(AbilityState.Active));
            Assert.That(dst.GrantedAbilities[1].State, Is.EqualTo(AbilityState.Active));
        }

        [Test]
        public void Restore_OverExistingGrant_TakesSavedInputAndLevel()
        {
            var def = Waiting("GA_Slash");
            var src = Gc();
            src.GrantAbility(def, 4, "Attack");
            var snapshot = src.CaptureSnapshot();

            var dst = Gc();
            var startup = dst.GrantAbility(def); // unbound, level 1
            dst.RestoreSnapshot(snapshot);

            Assert.That(dst.GrantedAbilities.Count, Is.EqualTo(1));
            Assert.That(dst.GetAbility(startup).InputID, Is.EqualTo("Attack"));
            Assert.That(dst.GetAbility(startup).Level, Is.EqualTo(4));
            Assert.That(dst.TryActivateAbilitiesByInputID("Attack"), Is.True);
        }

        [Test]
        public void Restore_OverStartupGrant_TakesTheSavedHandle()
        {
            var def = Waiting("GA_Slash");
            var src = Gc();
            src.RemoveAbility(src.GrantAbility(Waiting("GA_Kick")));
            var saved = src.GrantAbility(def, 3); // handle 2
            var snapshot = src.CaptureSnapshot();

            var dst = Gc();
            var startup = dst.GrantAbility(def); // handle 1, not in the save
            dst.RestoreSnapshot(snapshot);

            Assert.That(dst.GrantedAbilities.Count, Is.EqualTo(1));
            Assert.That(dst.GetAbility(saved), Is.Not.Null, "each grant takes its Handle again (§14.4 step 3)");
            Assert.That(dst.GetAbility(saved).Level, Is.EqualTo(3));
            Assert.That(dst.GetAbility(startup), Is.Null, "the startup grant belongs to the replaced state");
        }

        [Test]
        public void Restore_TakesSavedHandle_HeldByAnotherLiveGrant()
        {
            var slash = Waiting("GA_Slash");
            var kick = Waiting("GA_Kick");
            var src = Gc();
            var saved = src.GrantAbility(slash);
            var snapshot = src.CaptureSnapshot();

            var dst = Gc();
            Assert.That(dst.GrantAbility(kick), Is.EqualTo(saved), "a live grant of another ability holds the saved number");
            dst.RestoreSnapshot(snapshot);

            Assert.That(dst.GrantedAbilities.Count, Is.EqualTo(1));
            Assert.That(dst.GetAbility(saved).Definition, Is.SameAs(slash));
        }

        [Test]
        public void Restore_IssuesNewHandlesAboveLastGrantHandle()
        {
            var def = Waiting("GA_Slash");
            var src = Gc();
            src.GrantAbility(def);
            src.GrantAbility(def);
            src.RemoveAbility(src.GrantAbility(def)); // 3 issued, then gone
            var snapshot = src.CaptureSnapshot();
            Assert.That(snapshot.LastGrantHandle, Is.EqualTo(3UL));

            var dst = Gc();
            dst.RestoreSnapshot(snapshot);

            Assert.That(dst.GrantAbility(def).Value, Is.EqualTo(4UL));
        }

        [Test]
        public void Restore_IntoSameController_MayIssueHandlesIssuedAfterTheCapture()
        {
            var def = Waiting("GA_Slash");
            var gc = Gc();
            gc.GrantAbility(def);
            gc.GrantAbility(def);
            var snapshot = gc.CaptureSnapshot();
            var after = gc.GrantAbility(def); // 3, after the capture
            gc.GrantAbility(def);

            gc.RestoreSnapshot(snapshot);
            Assert.That(gc.GetAbility(after), Is.Null, "dropped with the replaced state");

            var fresh = Gc();
            fresh.RestoreSnapshot(snapshot);
            var next = gc.GrantAbility(def);
            Assert.That(next, Is.EqualTo(after), "the GC is back on the save's timeline (§14.4 steps 2-3)");
            Assert.That(next, Is.EqualTo(fresh.GrantAbility(def)), "as a fresh controller loading the save");
        }

        // §14.4: a restore drops the pending attempts of the GC with no outcome reported and no event, so no callback
        // grants during it; the next grant takes the handle above the restored sequence.
        [Test]
        public void Restore_DropsPendingAttemptsWithNoEvent_AndTheNextGrantIsAboveTheRestoredSequence()
        {
            var def = Waiting("GA_Slash");
            var gc = Gc();
            gc.GrantAbility(def);
            gc.GrantAbility(def);
            var snapshot = gc.CaptureSnapshot();
            gc.GrantAbility(Waiting("GA_Other")); // 3, dropped by the restore
            var attempt = gc.BeginActivation("A", "GA_Other");
            Assert.That(attempt, Is.Not.Null);

            bool notified = false;
            gc.OnActivationAttempt += (a, e) => notified = true;
            gc.RestoreSnapshot(snapshot);

            Assert.That(notified, Is.False, "no event (§14.4)");
            Assert.That(attempt.Phase, Is.EqualTo(ActivationPhase.Ended));
            var next = gc.GrantAbility(def);
            Assert.That(next.Value, Is.EqualTo(3UL));
            Assert.That(gc.GrantedAbilities.Count, Is.EqualTo(3));
        }

        [Test]
        public void Restore_RefusesRepeatedGrantHandleOrLowLastGrantHandle()
        {
            var def = Waiting("GA_Slash");
            var src = Gc();
            src.GrantAbility(def);
            src.GrantAbility(def);
            var twice = src.CaptureSnapshot();
            twice.GrantedAbilities[1] = twice.GrantedAbilities[0];
            Assert.That(Assert.Throws<SnapshotRefusedException>(() => Gc().RestoreSnapshot(twice)).Reason, Is.EqualTo("malformed"));

            var low = src.CaptureSnapshot();
            low.LastGrantHandle = 1;
            Assert.That(Assert.Throws<SnapshotRefusedException>(() => Gc().RestoreSnapshot(low)).Reason, Is.EqualTo("malformed"));
        }

        [Test]
        public void Restore_OverSameHandle_ClearsInputTheSaveDidNotHave()
        {
            var def = Waiting("GA_Slash");
            var src = Gc();
            var h = src.GrantAbility(def);
            var snapshot = src.CaptureSnapshot();
            var dst = Gc();
            Assert.That(dst.GrantAbility(def, 1, "Attack"), Is.EqualTo(h));

            dst.RestoreSnapshot(snapshot);

            Assert.That(dst.GetAbility(h).InputID, Is.Null);
        }

        [Test]
        public void Restore_OlderRecordsWithoutHandleOrInput_StillLoad()
        {
            var def = Waiting("GA_Slash");
            var snapshot = new Jbltx.Ugas.Persistence.GCSnapshot();
            snapshot.GrantedAbilities.Add(new Jbltx.Ugas.Persistence.AbilityGrant { Ability = def, Level = 3 });
            snapshot.GrantedAbilities.Add(new Jbltx.Ugas.Persistence.AbilityGrant { Ability = def, Level = 1 });

            var dst = Gc();
            dst.RestoreSnapshot(snapshot);

            Assert.That(dst.GrantedAbilities.Count, Is.EqualTo(2));
            Assert.That(dst.GrantedAbilities[0].Level, Is.EqualTo(3));
            Assert.That(dst.GrantedAbilities[0].Handle.IsValid, Is.True);
            Assert.That(dst.GrantedAbilities[0].InputID, Is.Null);
        }

        [Test]
        public void ActivateByInputID_EarlierFailureDoesNotStopLaterGrants()
        {
            var gc = Gc();
            var slash = Waiting("GA_Slash");
            var a = gc.GrantAbility(slash, 1, "Attack");
            var b = gc.GrantAbility(slash, 1, "Attack");
            Assert.That(gc.TryActivateAbility(a), Is.True);

            Assert.That(gc.TryActivateAbilitiesByInputID("Attack"), Is.True);
            Assert.That(gc.GetAbility(b).State, Is.EqualTo(AbilityState.Active));
            Assert.That(gc.TryActivateAbilitiesByInputID("Attack"), Is.False, "every bound grant failed");
            Assert.That(gc.TryActivateAbilitiesByInputID("Unbound"), Is.False);
        }

        [Test]
        public void Router_SendInput_TriggersEveryGrantBoundByInputID()
        {
            var gc = Gc();
            var slash = Waiting("GA_Slash");
            var a = gc.GrantAbility(slash, 1, "Attack");
            var b = gc.GrantAbility(slash, 1, "Attack");
            var set = ScriptableObject.CreateInstance<ActionSetDefinition>();
            _spawned.Add(set);
            set.Populate("Combat", new List<string> { "Attack" }, 0, null, null, false);
            var router = new UgasInputRouter(gc);
            router.RegisterActionSet(set);

            Assert.That(router.SendInput("Attack"), Is.True);
            Assert.That(gc.GetAbility(a).State, Is.EqualTo(AbilityState.Active));
            Assert.That(gc.GetAbility(b).State, Is.EqualTo(AbilityState.Active));
        }

        [Test]
        public void Ungrant_CancelsTheGrantsActiveAttempt_AndLeavesOtherGrants()
        {
            var gc = Gc();
            var def = Waiting("GA_Slash");
            var a = gc.GrantAbility(def);
            var b = gc.GrantAbility(def);
            Assert.That(gc.TryActivateAbility(a), Is.True);
            Assert.That(gc.TryActivateAbility(b), Is.True);
            var grantA = gc.GetAbility(a);

            Assert.That(gc.RemoveAbility(a), Is.True);
            Assert.That(grantA.State, Is.EqualTo(AbilityState.NotGranted));
            Assert.That(grantA.RunningTasks.Count, Is.EqualTo(0), "its waiting task was cancelled");
            Assert.That(gc.GetAbility(b).State, Is.EqualTo(AbilityState.Active), "the other grant runs on");
            Assert.That(gc.GrantedAbilities, Is.EqualTo(new[] { gc.GetAbility(b) }));
        }

        [Test]
        public void Ungrant_CancelsAPendingAttemptOnThatGrant()
        {
            var gc = Gc();
            double now = 0;
            gc.MonotonicClock = () => now;
            var def = Waiting("GA_Slash");
            var a = gc.GrantAbility(def);
            var b = gc.GrantAbility(def);

            var first = gc.BeginActivation("1", a);
            var second = gc.BeginActivation("2", "GA_Slash");
            Assert.That(first.Handle, Is.EqualTo(a));
            Assert.That(second.Handle, Is.EqualTo(b), "by name: the first grant is pending, so the second takes it");

            gc.RemoveAbility(a);
            Assert.That(first.Outcome, Is.EqualTo(ActivationOutcome.Cancelled));
            Assert.That(second.Phase, Is.EqualTo(ActivationPhase.Pending));
            Assert.That(gc.ResolveActivation("2", true), Is.EqualTo(ActivationOutcome.Accepted));
            Assert.That(gc.GetAbility(b).State, Is.EqualTo(AbilityState.Active));
        }

        [Test]
        public void StartupGrants_GetHandlesInDeclarationOrder_WithTheirInputID()
        {
            var config = ScriptableObject.CreateInstance<GameplayControllerConfig>();
            _spawned.Add(config);
            config.Populate(null, null, ControllerReplication.Mixed, "Test");
            var slash = Waiting("GA_Slash");
            var kick = Waiting("GA_Kick");
            config.SetGrantedAbilities(new List<GrantedAbilityConfig>
            {
                new GrantedAbilityConfig { Ability = kick, Level = 1, InputID = "Kick" },
                new GrantedAbilityConfig { Ability = slash, Level = 1, InputID = "Attack" },
                new GrantedAbilityConfig { Ability = slash, Level = 2, InputID = "Attack" },
            });
            var gc = Gc();
            gc.Bootstrap(config);

            var grants = gc.GrantedAbilities;
            Assert.That(grants.Count, Is.EqualTo(3));
            Assert.That(grants[0].Definition, Is.SameAs(kick));
            Assert.That(grants[1].Level, Is.EqualTo(1));
            Assert.That(grants[2].Level, Is.EqualTo(2));
            Assert.That(grants[0].Handle.Value < grants[1].Handle.Value && grants[1].Handle.Value < grants[2].Handle.Value, Is.True);
            Assert.That(grants[1].InputID, Is.EqualTo("Attack"));
            Assert.That(gc.TryActivateAbilitiesByInputID("Attack"), Is.True);
            Assert.That(grants[1].State == AbilityState.Active && grants[2].State == AbilityState.Active, Is.True);
        }
    }
}
