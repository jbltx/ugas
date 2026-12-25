using System.Collections.Generic;
using System.Linq;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Cues;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Conformance for gameplay cues (SPEC §12): an effect's <c>GameplayCue.*</c> tags surface as
    /// Execute (instant/periodic) / Add (durational apply) / Remove (durational expiry) notifications
    /// on the controller, and the <see cref="UgasCueManager"/> dispatches them to per-tag handlers. The
    /// runtime raises tags only — it never touches presentation assets (§12.5).
    /// </summary>
    [TestFixture]
    public class CueTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController Actor()
        {
            var go = new GameObject("Actor");
            _spawned.Add(go);
            return go.AddComponent<UgasController>();
        }

        private GameplayEffectDefinition CueEffect(string cueTag, DurationPolicy policy, float duration = 0f)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            var dur = policy == DurationPolicy.HasDuration ? MagnitudeDefinition.Scalable(duration) : default;
            e.Populate("GE_Cue", policy, dur, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), null, null, new List<string> { cueTag });
            return e;
        }

        [Test]
        public void InstantEffect_FiresBurstCue()
        {
            var gc = Actor();
            var events = new List<GameplayCueEvent>();
            gc.OnGameplayCue += e => events.Add(e);

            gc.ApplyEffect(CueEffect("GameplayCue.Impact.Fire", DurationPolicy.Instant));

            Assert.That(events, Has.Count.EqualTo(1));
            Assert.That(events[0].CueTag, Is.EqualTo("GameplayCue.Impact.Fire"));
            Assert.That(events[0].Type, Is.EqualTo(CueNotifyType.Execute));
            Assert.That(events[0].Target, Is.SameAs(gc));
        }

        [Test]
        public void DurationalEffect_FiresAddOnApply_RemoveOnExpiry()
        {
            var gc = Actor();
            var events = new List<GameplayCueEvent>();
            gc.OnGameplayCue += e => events.Add(e);

            gc.ApplyEffect(CueEffect("GameplayCue.Status.Burning", DurationPolicy.HasDuration, 1f));
            Assert.That(events.Select(e => e.Type), Does.Contain(CueNotifyType.Add), "looping cue starts on apply");

            gc.Tick(1.1f); // past the 1s duration → the effect ends
            var last = events[events.Count - 1];
            Assert.That(last.Type, Is.EqualTo(CueNotifyType.Remove), "looping cue stops on expiry");
            Assert.That(last.CueTag, Is.EqualTo("GameplayCue.Status.Burning"));
        }

        [Test]
        public void CueManager_DispatchesOnlyRegisteredTags()
        {
            var gc = Actor();
            var manager = new UgasCueManager();
            int fireHits = 0;
            manager.Register("GameplayCue.Impact.Fire", _ => fireHits++);
            manager.Attach(gc);

            gc.ApplyEffect(CueEffect("GameplayCue.Impact.Fire", DurationPolicy.Instant));
            Assert.That(fireHits, Is.EqualTo(1), "registered tag dispatched");

            gc.ApplyEffect(CueEffect("GameplayCue.Impact.Ice", DurationPolicy.Instant));
            Assert.That(fireHits, Is.EqualTo(1), "unregistered tag ignored");
        }

        // §10.8 RemoveEffectFromOwner removes every active and queued instance of the effect, whoever applied it, together
        // (§9.6 rule 5): the queued successor goes first and never starts (no cue, no grant), then the running ones in the
        // order they became active.
        [Test]
        public void RemoveEffectFromOwner_RemovesEveryInstanceTogether_WithoutPromotingTheQueuedOne()
        {
            var gc = Actor();
            var other = Actor();
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_SeqCue", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInSequence, 0,
                new List<ModifierDefinition>(), new List<string> { "Status.Seq" }, null, new List<string> { "GameplayCue.Seq" });
            // A second definition of the same effect class that runs in parallel.
            var p = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(p);
            p.Populate("GE_SeqCue", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), new List<string> { "Status.Seq" }, null, new List<string> { "GameplayCue.Par" });
            int a = gc.ApplyEffect(e).Handle;              // running
            int b = gc.ApplyEffect(p, 1, other).Handle;    // running in parallel, applied by another GC
            gc.ApplyEffect(e);                             // queued behind a
            Assert.That(gc.Effects.ActiveEffects, Has.Count.EqualTo(2));
            Assert.That(gc.Effects.QueuedEffects, Has.Count.EqualTo(1));

            var dispel = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(dispel);
            dispel.Populate("GA_Dispel", default, new List<AbilityTaskDefinition>
            {
                new AbilityTaskDefinition { Type = "RemoveEffectFromOwner", Params = new List<TaskParam> { new TaskParam { Key = "EffectClass", Value = "GE_SeqCue" } } },
            }, null, null);
            gc.GrantAbility(dispel);
            var events = new List<GameplayCueEvent>();
            gc.OnGameplayCue += ev => events.Add(ev);

            Assert.That(gc.TryActivateAbilityByName("GA_Dispel"), Is.True);
            gc.Tick(0.016f);

            Assert.That(gc.Effects.ActiveEffects, Is.Empty);
            Assert.That(gc.Effects.QueuedEffects, Is.Empty);
            Assert.That(gc.OwnedTags.HasTag("Status.Seq"), Is.False);
            // The queued instance never starts (no Add); the running ones stop in the order they became active.
            Assert.That(events.Select(ev => (ev.Type, ev.CueTag, ev.EffectHandle)), Is.EqualTo(new[]
            {
                (CueNotifyType.Remove, "GameplayCue.Seq", a),
                (CueNotifyType.Remove, "GameplayCue.Par", b),
            }));
        }

        private GameplayEffectDefinition SequenceCueEffect(float duration)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_SeqCue", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(duration), default,
                ExecutionPolicy.RunInSequence, 0, new List<ModifierDefinition>(), null, null,
                new List<string> { "GameplayCue.Seq" });
            return e;
        }

        // §12: a RunInSequence successor promoted when its predecessor expires starts its own looping
        // cue under its own handle, and stops it when it ends.
        [Test]
        public void SequenceSuccessor_OnPromotion_FiresAdd_AndRemoveOnItsExpiry()
        {
            var gc = Actor();
            var e = SequenceCueEffect(1f);
            var events = new List<GameplayCueEvent>();
            gc.OnGameplayCue += ev => events.Add(ev);

            gc.ApplyEffect(e);
            gc.ApplyEffect(e); // queued behind the first
            Assert.That(events.Select(ev => ev.Type), Is.EqualTo(new[] { CueNotifyType.Add }));
            int first = events[0].EffectHandle;

            gc.Tick(1.1f); // first expires, second promoted
            Assert.That(events.Select(ev => ev.Type),
                Is.EqualTo(new[] { CueNotifyType.Add, CueNotifyType.Remove, CueNotifyType.Add }));
            Assert.That(events[1].EffectHandle, Is.EqualTo(first));
            int second = events[2].EffectHandle;
            Assert.That(second, Is.Not.EqualTo(first));

            gc.Tick(1.1f); // successor expires
            Assert.That(events, Has.Count.EqualTo(4));
            Assert.That(events[3].Type, Is.EqualTo(CueNotifyType.Remove));
            Assert.That(events[3].EffectHandle, Is.EqualTo(second));
        }

        [Test]
        public void SequenceSuccessor_RemovedByHandle_FiresRemove()
        {
            var gc = Actor();
            var e = SequenceCueEffect(1f);
            var events = new List<GameplayCueEvent>();
            gc.OnGameplayCue += ev => events.Add(ev);
            gc.ApplyEffect(e);
            gc.ApplyEffect(e);
            gc.Tick(1.1f);
            int second = events[events.Count - 1].EffectHandle;

            Assert.That(gc.RemoveEffect(second), Is.True);
            var last = events[events.Count - 1];
            Assert.That(last.Type, Is.EqualTo(CueNotifyType.Remove));
            Assert.That(last.EffectHandle, Is.EqualTo(second));
        }

        // A tag-change callback that removes the promoted successor and applies another effect may reuse
        // the successor's pooled record: the sequence's Add cue must not fire under the replacement's handle.
        [Test]
        public void SequenceSuccessor_RemovedAndRecycledByTagCallback_FiresNoAddForTheReplacement()
        {
            var gc = Actor();
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_SeqCue", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(1f), default,
                ExecutionPolicy.RunInSequence, 0, new List<ModifierDefinition>(), new List<string> { "Status.Seq" },
                null, new List<string> { "GameplayCue.Seq" });
            var other = CueEffect("GameplayCue.Other", DurationPolicy.Infinite);
            gc.ApplyEffect(e);
            gc.ApplyEffect(e);

            var events = new List<GameplayCueEvent>();
            gc.OnGameplayCue += ev => events.Add(ev);
            bool done = false;
            int successorHandle = -1;
            gc.OwnedTags.OnTagChanged += (tag, added) =>
            {
                if (!added || done) return;
                done = true;
                var successor = gc.Effects.ActiveEffects.First(a => a.Definition == e);
                successorHandle = successor.Handle;
                gc.RemoveEffect(successor.Handle);
                gc.ApplyEffect(other);
            };

            gc.Tick(1.1f); // first expires, successor promoted, then removed and replaced by the callback

            Assert.That(done, Is.True);
            int replacement = gc.Effects.ActiveEffects.Single().Handle;
            // The tag handler runs after the whole promotion (§9.8 rule 1): the successor's cue started, then stopped.
            Assert.That(events.Where(ev => ev.CueTag == "GameplayCue.Seq" && ev.EffectHandle == successorHandle).Select(ev => (ev.Type, ev.EffectHandle)),
                Is.EqualTo(new[] { (CueNotifyType.Add, successorHandle), (CueNotifyType.Remove, successorHandle) }));
            Assert.That(events.Where(ev => ev.EffectHandle == replacement).Select(ev => ev.CueTag),
                Is.EqualTo(new[] { "GameplayCue.Other" }));
        }

        // Restoring a running sequence with a queued successor sends no cue; the head's loop is listed, and the
        // successor's starts on promotion.
        [Test]
        public void SequenceRestore_SendsNoCue_AndTheSuccessorStartsOnPromotion()
        {
            var e = SequenceCueEffect(1f);
            var a = Actor();
            a.ApplyEffect(e);
            a.ApplyEffect(e);
            var snapshot = a.CaptureSnapshot();

            var b = Actor();
            var events = new List<GameplayCueEvent>();
            b.OnGameplayCue += ev => events.Add(ev);
            b.RestoreSnapshot(snapshot);
            Assert.That(events, Is.Empty, "a restore sends no cue notification (§14.4)");
            Assert.That(b.Effects.GetActiveCues().Count, Is.EqualTo(1), "only the head's loop is listed");

            b.Tick(1.1f);
            Assert.That(events.Select(ev => ev.Type),
                Is.EqualTo(new[] { CueNotifyType.Remove, CueNotifyType.Add }));
        }

        // §12.4 counting: helpers for the per-tag tests below.
        private GameplayEffectDefinition Cues(string name, DurationPolicy policy, PeriodDefinition period, params string[] cues)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, default, period, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), null, null, new List<string>(cues));
            return e;
        }

        private static List<string> Record(UgasController gc)
        {
            var sent = new List<string>();
            gc.OnGameplayCue += ev => sent.Add($"{ev.Type} {ev.CueTag}");
            return sent;
        }

        // §12.4: two effects carrying one cue tag share one loop: Add on 0 -> 1, Remove on 1 -> 0.
        [Test]
        public void TwoEffectsOneCueTag_SendAddOnce_AndRemoveWhenTheLastEnds()
        {
            var gc = Actor();
            var sent = Record(gc);
            int a = gc.ApplyEffect(Cues("GE_A", DurationPolicy.Infinite, default, "GameplayCue.Glow")).Handle;
            int b = gc.ApplyEffect(Cues("GE_B", DurationPolicy.Infinite, default, "GameplayCue.Glow")).Handle;
            Assert.That(sent, Is.EqualTo(new[] { "Add GameplayCue.Glow" }));

            gc.RemoveEffect(a);
            Assert.That(sent, Is.EqualTo(new[] { "Add GameplayCue.Glow" }), "the count is still 1");
            gc.RemoveEffect(b);
            Assert.That(sent, Is.EqualTo(new[] { "Add GameplayCue.Glow", "Remove GameplayCue.Glow" }));
        }

        // §12.4: parallel instances of one effect count like distinct effects; the Remove names the last instance.
        [Test]
        public void ParallelInstances_SendAddOnce_AndRemoveNamesTheLastInstance()
        {
            var gc = Actor();
            var e = Cues("GE_P", DurationPolicy.Infinite, default, "GameplayCue.Glow");
            var events = new List<GameplayCueEvent>();
            gc.OnGameplayCue += ev => events.Add(ev);
            int first = gc.ApplyEffect(e).Handle;
            int second = gc.ApplyEffect(e).Handle;
            gc.RemoveEffect(first);
            gc.RemoveEffect(second);
            Assert.That(events.Select(ev => (ev.Type, ev.EffectHandle)),
                Is.EqualTo(new[] { (CueNotifyType.Add, first), (CueNotifyType.Remove, second) }));
        }

        // §12.4: the Execute of an execution on application comes after the instance's Add.
        [Test]
        public void PeriodicExecuteOnApplication_SendsAddBeforeExecute()
        {
            var gc = Actor();
            var sent = Record(gc);
            gc.ApplyEffect(Cues("GE_Tick", DurationPolicy.Infinite,
                new PeriodDefinition { Period = 1f, ExecuteOnApplication = true }, "GameplayCue.Tick"));
            Assert.That(sent, Is.EqualTo(new[] { "Add GameplayCue.Tick", "Execute GameplayCue.Tick" }));
        }

        // §12.4: a tag listed twice in one effect counts once and is notified once.
        [Test]
        public void TagListedTwice_IsNotifiedOnce_AndListedOnce()
        {
            var gc = Actor();
            var sent = Record(gc);
            gc.ApplyEffect(Cues("GE_I", DurationPolicy.Instant, default, "GameplayCue.Hit", "GameplayCue.Hit"));
            int h = gc.ApplyEffect(Cues("GE_D", DurationPolicy.Infinite, default, "GameplayCue.Glow", "GameplayCue.Glow")).Handle;
            Assert.That(gc.Effects.GetActiveCues(), Is.EqualTo(new List<(string, int)> { ("GameplayCue.Glow", h) }));
            gc.RemoveEffect(h);
            Assert.That(sent, Is.EqualTo(new[] { "Execute GameplayCue.Hit", "Add GameplayCue.Glow", "Remove GameplayCue.Glow" }));
        }

        // §12.4 State: one entry per cue tag, naming the running instance that became active first, in that order.
        [Test]
        public void GetActiveCues_ListsEachTagOnce_FromTheFirstActiveInstance()
        {
            var gc = Actor();
            int a = gc.ApplyEffect(Cues("GE_A", DurationPolicy.Infinite, default, "GameplayCue.X")).Handle;
            int b = gc.ApplyEffect(Cues("GE_B", DurationPolicy.Infinite, default, "GameplayCue.Y", "GameplayCue.X")).Handle;
            Assert.That(gc.Effects.GetActiveCues(),
                Is.EqualTo(new List<(string, int)> { ("GameplayCue.X", a), ("GameplayCue.Y", b) }));
            gc.RemoveEffect(a);
            Assert.That(gc.Effects.GetActiveCues(),
                Is.EqualTo(new List<(string, int)> { ("GameplayCue.Y", b), ("GameplayCue.X", b) }));
        }

        // §14.4 / §12.4: a restore sends no cue, and the per-tag count is the restored state's: removing one of two
        // restored carriers sends nothing, removing the last sends Remove.
        [Test]
        public void AfterARestore_TheCountIsTheRestoredStates()
        {
            var e = Cues("GE_R", DurationPolicy.Infinite, default, "GameplayCue.Glow");
            var src = Actor();
            src.ApplyEffect(e);
            src.ApplyEffect(e);
            var snapshot = src.CaptureSnapshot();

            var gc = Actor();
            gc.ApplyEffect(Cues("GE_Other", DurationPolicy.Infinite, default, "GameplayCue.Glow"));
            var sent = Record(gc);
            gc.RestoreSnapshot(snapshot);
            Assert.That(sent, Is.Empty, "a restore sends no cue notification");
            var handles = gc.Effects.ActiveEffects.Select(x => x.Handle).ToList();
            Assert.That(handles, Has.Count.EqualTo(2));
            gc.RemoveEffect(handles[0]);
            Assert.That(sent, Is.Empty, "one restored carrier still runs");
            gc.RemoveEffect(handles[1]);
            Assert.That(sent, Is.EqualTo(new[] { "Remove GameplayCue.Glow" }));
        }

        // #106: a restore from a Remove cue handler would reuse the ending instance's handle and restart its loops,
        // then the teardown's remaining Remove would stop the reapplied effect's loop. It is refused until every
        // removal of the teardown is emitted, and the loops it left are the ones the host saw.
        [Test]
        public void RestoreFromARemoveCueHandler_IsRefused_UntilTheTeardownsRemovesAreSent()
        {
            var gc = Actor();
            var e = Cues("GE_XY", DurationPolicy.Infinite, default, "GameplayCue.X", "GameplayCue.Y");
            var handle = gc.ApplyEffect(e).Handle;
            var snapshot = gc.CaptureSnapshot();
            var sent = Record(gc);
            System.Exception refused = null;
            gc.OnGameplayCue += ev =>
            {
                if (ev.Type != CueNotifyType.Remove || ev.CueTag != "GameplayCue.X") return;
                try { gc.RestoreSnapshot(snapshot); }
                catch (System.Exception ex) { refused = ex; }
            };

            gc.RemoveEffect(handle);

            Assert.That(refused, Is.InstanceOf<UgasException>(), "a restore from the teardown's Remove handler is refused");
            Assert.That(gc.Effects.ActiveEffects, Is.Empty);
            Assert.That(sent, Is.EqualTo(new[] { "Remove GameplayCue.X", "Remove GameplayCue.Y" }));
        }

        // §12.4: an instance's transitions are decided before any callback runs. A's X/Add callback applies B,
        // which also carries Y: Y still gets exactly one Add.
        [Test]
        public void AddCallbackApplyingAnotherCarrier_StillSendsOneAdd()
        {
            var gc = Actor();
            var sent = Record(gc);
            var b = Cues("GE_B", DurationPolicy.Infinite, default, "GameplayCue.Y");
            bool done = false;
            gc.OnGameplayCue += ev =>
            {
                if (done || ev.Type != CueNotifyType.Add || ev.CueTag != "GameplayCue.X") return;
                done = true;
                gc.ApplyEffect(b);
            };
            gc.ApplyEffect(Cues("GE_A", DurationPolicy.Infinite, default, "GameplayCue.X", "GameplayCue.Y"));
            Assert.That(sent.Count(x => x == "Add GameplayCue.Y"), Is.EqualTo(1), string.Join(", ", sent));
        }

        // §12.4: A carries X and Y, B carries Y. Removing A, whose X/Remove callback removes B: one Remove of Y.
        [Test]
        public void RemoveCallbackRemovingAnotherCarrier_SendsOneRemove()
        {
            var gc = Actor();
            int a = gc.ApplyEffect(Cues("GE_A", DurationPolicy.Infinite, default, "GameplayCue.X", "GameplayCue.Y")).Handle;
            int b = gc.ApplyEffect(Cues("GE_B", DurationPolicy.Infinite, default, "GameplayCue.Y")).Handle;
            var sent = Record(gc);
            gc.OnGameplayCue += ev => { if (ev.Type == CueNotifyType.Remove && ev.CueTag == "GameplayCue.X") gc.RemoveEffect(b); };
            gc.RemoveEffect(a);
            Assert.That(sent, Is.EqualTo(new[] { "Remove GameplayCue.X", "Remove GameplayCue.Y" }));
        }

        // §12.4: held notifications follow the count, all of them. In an effect-event callback: remove A, apply B and
        // C (same tag), remove B. The count went 1 -> 0 -> 1 -> 2 -> 1: Remove then Add, and the Add is kept though B
        // ended before delivery.
        [Test]
        public void HeldAdd_IsKept_WhenItsInstanceEndsBeforeDelivery()
        {
            var gc = Actor();
            var glow = "GameplayCue.Glow";
            int a = gc.ApplyEffect(Cues("GE_A", DurationPolicy.Infinite, default, glow)).Handle;
            var bDef = Cues("GE_B", DurationPolicy.Infinite, default, glow);
            var cDef = Cues("GE_C", DurationPolicy.Infinite, default, glow);
            var sent = Record(gc);
            bool done = false;
            gc.Effects.OnEffectEvent += e =>
            {
                if (done) return;
                done = true;
                gc.RemoveEffect(a);
                int b = gc.ApplyEffect(bDef).Handle;
                gc.ApplyEffect(cDef);
                gc.RemoveEffect(b);
            };
            gc.ApplyEffect(Cues("GE_Trigger", DurationPolicy.Instant, default));
            Assert.That(sent, Is.EqualTo(new[] { "Remove " + glow, "Add " + glow }));
            Assert.That(gc.Effects.GetActiveCues().Count, Is.EqualTo(1));
        }

        // §12.4 (core Q06): an instance that starts and ends inside one held operation sends Add then Remove.
        [Test]
        public void InstanceStartingAndEndingWhileHeld_SendsAddThenRemove()
        {
            var gc = Actor();
            var glow = "GameplayCue.Glow";
            var bDef = Cues("GE_B", DurationPolicy.Infinite, default, glow);
            int a = gc.ApplyEffect(Cues("GE_A", DurationPolicy.Infinite, default, glow)).Handle;
            var sent = Record(gc);
            bool done = false;
            gc.Effects.OnEffectEvent += e =>
            {
                if (done) return;
                done = true;
                gc.RemoveEffect(a);
                gc.RemoveEffect(gc.ApplyEffect(bDef).Handle);
            };
            gc.ApplyEffect(Cues("GE_Trigger", DurationPolicy.Instant, default));
            Assert.That(sent, Is.EqualTo(new[] { "Remove " + glow, "Add " + glow, "Remove " + glow }));
        }

        // A Glow carrier that grants an ability with a pending attempt: removing it cancels the attempt, so a
        // cancel callback runs during its teardown.
        private GameplayEffectDefinition GrantingCarrier(UgasController gc, string cue)
        {
            var strike = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(strike);
            strike.Populate("Strike", default, new List<AbilityTaskDefinition>
            {
                new AbilityTaskDefinition { Type = "WaitDelay", Params = new List<TaskParam> { new TaskParam { Key = "Duration", Value = "10" } } },
            }, null, null);
            var e = Cues("GE_Granting", DurationPolicy.Infinite, default, cue);
            e.SetGrantedAbilities(new List<EffectAbilityGrant> { new EffectAbilityGrant { Ability = strike } });
            return e;
        }

        // §12.4: the 1 -> 0 is decided as the instance leaves the counted set, before its grant teardown callbacks.
        // A cancel callback removing the other carrier sends no second Remove.
        [Test]
        public void GrantCancelCallbackRemovingAnotherCarrier_SendsOneRemove()
        {
            var gc = Actor();
            var glow = "GameplayCue.Glow";
            int a = gc.ApplyEffect(GrantingCarrier(gc, glow)).Handle;
            int b = gc.ApplyEffect(Cues("GE_B", DurationPolicy.Infinite, default, glow)).Handle;
            gc.BeginActivation("A", gc.GetGrantedAbilities()[0].Handle);
            var sent = Record(gc);
            bool done = false;
            gc.OnActivationAttempt += (attempt, e) =>
            {
                if (done || (e != ActivationEvent.Cancelled && e != ActivationEvent.Ended)) return;
                done = true;
                gc.RemoveEffect(b);
            };
            gc.RemoveEffect(a);
            Assert.That(done, Is.True);
            Assert.That(sent, Is.EqualTo(new[] { "Remove " + glow }));
        }

        // §12.4: a cancel callback applying a new carrier as the last one ends: Remove (1 -> 0) then Add (0 -> 1).
        [Test]
        public void GrantCancelCallbackApplyingACarrier_SendsRemoveThenAdd()
        {
            var gc = Actor();
            var glow = "GameplayCue.Glow";
            var cDef = Cues("GE_C", DurationPolicy.Infinite, default, glow);
            int a = gc.ApplyEffect(GrantingCarrier(gc, glow)).Handle;
            gc.BeginActivation("A", gc.GetGrantedAbilities()[0].Handle);
            var sent = Record(gc);
            bool done = false;
            gc.OnActivationAttempt += (attempt, e) =>
            {
                if (done || (e != ActivationEvent.Cancelled && e != ActivationEvent.Ended)) return;
                done = true;
                gc.ApplyEffect(cDef);
            };
            gc.RemoveEffect(a);
            Assert.That(done, Is.True);
            Assert.That(sent, Is.EqualTo(new[] { "Remove " + glow, "Add " + glow }));
        }

        // §12.4: Execute goes through the same ordered queue: an Add callback applying a periodic effect with
        // ExecuteOnApplication sends its Add before its Execute.
        [Test]
        public void AddCallbackApplyingPeriodicExecuteOnApplication_SendsAddBeforeExecute()
        {
            var gc = Actor();
            var sent = Record(gc);
            var tick = Cues("GE_Tick", DurationPolicy.Infinite,
                new PeriodDefinition { Period = 1f, ExecuteOnApplication = true }, "GameplayCue.Y");
            bool done = false;
            gc.OnGameplayCue += ev =>
            {
                if (done || ev.Type != CueNotifyType.Add || ev.CueTag != "GameplayCue.X") return;
                done = true;
                gc.ApplyEffect(tick);
            };
            gc.ApplyEffect(Cues("GE_A", DurationPolicy.Infinite, default, "GameplayCue.X"));
            Assert.That(sent, Is.EqualTo(new[] { "Add GameplayCue.X", "Add GameplayCue.Y", "Execute GameplayCue.Y" }));
        }

        // §12.4: a cue handler observes the committed application. A periodic effect with ExecuteOnApplication holds
        // a +100% Multiply: its Add sees Health already doubled.
        [Test]
        public void PeriodicAdd_SeesHeldModifiersRecalculated()
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Test", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Health", DefaultBaseValue = 100f, Category = AttributeCategory.Statistic },
            });
            var gc = Actor();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_Mul", DurationPolicy.Infinite, default,
                new PeriodDefinition { Period = 1f, ExecuteOnApplication = true }, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Multiply, Magnitude = MagnitudeDefinition.Scalable(2f) },
                }, null, null, new List<string> { "GameplayCue.Mul" });
            float seen = float.NaN;
            gc.OnGameplayCue += ev => { if (ev.Type == CueNotifyType.Add) seen = gc.GetCurrentValue("Health"); };
            gc.ApplyEffect(e);
            Assert.That(seen, Is.EqualTo(200f).Within(1e-4f));
        }

        // §12.4: a Remove is delivered once the removal has released the instance's tags, even when a grant cancel
        // callback runs a nested application (whose own drain must not deliver it early).
        [Test]
        public void GrantCancelCallbackApplying_DoesNotDeliverRemoveBeforeTagsAreReleased()
        {
            var gc = Actor();
            var glow = "GameplayCue.Glow";
            var strike = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(strike);
            strike.Populate("Strike", default, new List<AbilityTaskDefinition>
            {
                new AbilityTaskDefinition { Type = "WaitDelay", Params = new List<TaskParam> { new TaskParam { Key = "Duration", Value = "10" } } },
            }, null, null);
            var aDef = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(aDef);
            aDef.Populate("GE_A", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), new List<string> { "State.Glowing" }, null, new List<string> { glow });
            aDef.SetGrantedAbilities(new List<EffectAbilityGrant> { new EffectAbilityGrant { Ability = strike } });
            var other = Cues("GE_O", DurationPolicy.Infinite, default, "GameplayCue.Other");
            int a = gc.ApplyEffect(aDef).Handle;
            gc.BeginActivation("A", gc.GetGrantedAbilities()[0].Handle);
            bool? tagAtRemove = null;
            gc.OnGameplayCue += ev => { if (ev.Type == CueNotifyType.Remove && ev.CueTag == glow) tagAtRemove = gc.OwnedTags.HasTag("State.Glowing"); };
            bool done = false;
            gc.OnActivationAttempt += (attempt, ev) =>
            {
                if (done || (ev != ActivationEvent.Cancelled && ev != ActivationEvent.Ended)) return;
                done = true;
                gc.ApplyEffect(other);
            };
            gc.RemoveEffect(a);
            Assert.That(done, Is.True);
            Assert.That(tagAtRemove, Is.False);
        }

        // A throwing Add subscriber does not skip the execution on application: it completes, then the failure is rethrown.
        [Test]
        public void ThrowingAddSubscriber_DoesNotSkipExecutionOnApplication()
        {
            var gc = Actor();
            gc.OnGameplayCue += ev => { if (ev.Type == CueNotifyType.Add) throw new System.InvalidOperationException("boom"); };
            Assert.Throws<System.InvalidOperationException>(() => gc.ApplyEffect(Cues("GE_Tick", DurationPolicy.Infinite,
                new PeriodDefinition { Period = 1f, ExecuteOnApplication = true }, "GameplayCue.Tick")));
            Assert.That(gc.Effects.ActiveEffects, Has.Count.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].ExecutionCount, Is.EqualTo(1));
        }

        // A throwing Add subscriber reached from a grant cancel callback does not cut the removal short: the
        // removed instance's RunInSequence successor is still promoted, then the failure is rethrown.
        [Test]
        public void ThrowingAddFromGrantCancelCallback_StillPromotesTheSequenceSuccessor()
        {
            var gc = Actor();
            var strike = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(strike);
            strike.Populate("Strike", default, new List<AbilityTaskDefinition>
            {
                new AbilityTaskDefinition { Type = "WaitDelay", Params = new List<TaskParam> { new TaskParam { Key = "Duration", Value = "10" } } },
            }, null, null);
            var seq = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(seq);
            seq.Populate("GE_Seq", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInSequence, 0,
                new List<ModifierDefinition>(), null, null, new List<string>());
            seq.SetGrantedAbilities(new List<EffectAbilityGrant> { new EffectAbilityGrant { Ability = strike } });
            var other = Cues("GE_O", DurationPolicy.Infinite, default, "GameplayCue.Other");
            int a = gc.ApplyEffect(seq).Handle;
            gc.ApplyEffect(seq); // queued behind the first
            gc.BeginActivation("A", gc.GetGrantedAbilities()[0].Handle);
            gc.OnGameplayCue += ev => { if (ev.Type == CueNotifyType.Add) throw new System.InvalidOperationException("boom"); };
            bool done = false;
            gc.OnActivationAttempt += (attempt, ev) =>
            {
                if (done || (ev != ActivationEvent.Cancelled && ev != ActivationEvent.Ended)) return;
                done = true;
                gc.ApplyEffect(other);
            };
            Assert.Throws<System.InvalidOperationException>(() => gc.RemoveEffect(a));
            Assert.That(done, Is.True);
            Assert.That(gc.Effects.ActiveEffects.Count(x => x.Definition == seq), Is.EqualTo(1), "successor promoted");
        }

        // A throwing Execute subscriber drops no later Execute and does not skip the execution's bookkeeping.
        [Test]
        public void ThrowingExecuteSubscriber_DropsNoExecute_AndCountsTheExecution()
        {
            var gc = Actor();
            var sent = Record(gc);
            gc.OnGameplayCue += ev => { if (ev.Type == CueNotifyType.Execute) throw new System.InvalidOperationException("boom"); };
            Assert.Throws<System.InvalidOperationException>(() => gc.ApplyEffect(Cues("GE_Tick", DurationPolicy.Infinite,
                new PeriodDefinition { Period = 1f, ExecuteOnApplication = true }, "GameplayCue.A", "GameplayCue.B")));
            Assert.That(sent, Is.EqualTo(new[] { "Add GameplayCue.A", "Add GameplayCue.B", "Execute GameplayCue.A", "Execute GameplayCue.B" }));
            Assert.That(gc.Effects.ActiveEffects[0].ExecutionCount, Is.EqualTo(1));
        }
    }
}
