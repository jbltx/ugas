using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Effect handles across a save and a restore (§14.2-§14.4): each record keeps its Handle, a restore makes every
    /// instance under it again, new handles are issued above LastEffectHandle, handles issued after the capture may
    /// be issued again, the restored state owns its saved handles, a restore emits no effect event, and a repeated
    /// handle or a LastEffectHandle below a handle refuses the load (§14.4.1).
    /// </summary>
    [TestFixture]
    public class EffectHandleRestoreTests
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

        private UgasController Gc()
        {
            var go = new GameObject("EffectHandles");
            _spawned.Add(go);
            return go.AddComponent<UgasController>();
        }

        private GameplayEffectDefinition Effect(string name, DurationPolicy policy, float duration, ExecutionPolicy exec)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, MagnitudeDefinition.Scalable(duration), default, exec, 0,
                new List<ModifierDefinition>(), new List<string> { "Status." + name }, null, null);
            return e;
        }

        [Test]
        public void Restore_KeepsRunningAndQueuedHandles_AndIssuesAboveLastEffectHandle()
        {
            var burn = Effect("Burn", DurationPolicy.Infinite, 0f, ExecutionPolicy.RunInParallel);
            var song = Effect("Song", DurationPolicy.HasDuration, 5f, ExecutionPolicy.RunInSequence);
            var src = Gc();
            src.ApplyEffect(burn);                       // 1
            src.RemoveEffect(src.ApplyEffect(burn).Handle); // 2, gone
            int running = src.ApplyEffect(song).Handle;  // 3
            src.ApplyEffect(song);                       // 4, waits
            int queued = src.Effects.QueuedEffects[0].Handle;
            var snapshot = src.CaptureSnapshot();
            Assert.That(snapshot.LastEffectHandle, Is.EqualTo(4));

            var dst = Gc();
            dst.RestoreSnapshot(snapshot);

            var handles = new List<int>();
            foreach (var a in dst.Effects.ActiveEffects) handles.Add(a.Handle);
            Assert.That(handles, Is.EquivalentTo(new[] { 1, running }));
            Assert.That(dst.Effects.QueuedEffects[0].Handle, Is.EqualTo(queued));
            Assert.That(dst.ApplyEffect(burn).Handle, Is.EqualTo(5));
        }

        [Test]
        public void Restore_IntoSameController_MayIssueHandlesIssuedAfterTheCapture_AndEmitsNoEvent()
        {
            var burn = Effect("Burn", DurationPolicy.Infinite, 0f, ExecutionPolicy.RunInParallel);
            var gc = Gc();
            int kept = gc.ApplyEffect(burn).Handle;
            var snapshot = gc.CaptureSnapshot();
            int after = gc.ApplyEffect(burn).Handle; // dropped by the restore

            var events = new List<EffectEvent>();
            gc.Effects.OnEffectEvent += e => events.Add(e);
            gc.RestoreSnapshot(snapshot);

            Assert.That(events, Is.Empty, "a restore emits no effect event (§14.4)");
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].Handle, Is.EqualTo(kept));
            Assert.That(gc.ApplyEffect(burn).Handle, Is.EqualTo(after), "back on the save's timeline");
        }

        [Test]
        public void Restore_MovesRetainedGeneratedInstanceOffASavedHandle()
        {
            var burn = Effect("Burn", DurationPolicy.Infinite, 0f, ExecutionPolicy.RunInParallel);
            var src = Gc();
            src.ApplyEffect(burn);
            var snapshot = src.CaptureSnapshot();

            var dst = Gc();
            var generated = GameplayEffectDefinition.CreateGenerated("GE_Generated_Test", new List<string> { "State.Test" });
            _spawned.Add(generated);
            var retained = dst.ApplyEffect(generated);
            Assert.That(retained.Handle, Is.EqualTo(1));

            dst.RestoreSnapshot(snapshot);

            ActiveGameplayEffect restored = null, kept = null;
            foreach (var a in dst.Effects.ActiveEffects)
                if (a.Definition == burn) restored = a; else if (a.Definition == generated) kept = a;
            Assert.That(restored, Is.Not.Null);
            Assert.That(restored.Handle, Is.EqualTo(1), "the restored state owns its saved handle");
            Assert.That(kept, Is.Not.Null);
            Assert.That(kept.Handle, Is.EqualTo(2), "moved above the restored sequence");
            Assert.That(dst.ApplyEffect(burn).Handle, Is.EqualTo(3));
        }

        [Test]
        public void Restore_RefusesRepeatedHandleOrLowLastEffectHandle()
        {
            var burn = Effect("Burn", DurationPolicy.Infinite, 0f, ExecutionPolicy.RunInParallel);
            var src = Gc();
            src.ApplyEffect(burn);
            src.ApplyEffect(burn);

            var twice = src.CaptureSnapshot();
            var r = twice.ActiveEffects[1];
            r.Handle = twice.ActiveEffects[0].Handle;
            twice.ActiveEffects[1] = r;
            Assert.That(Assert.Throws<SnapshotRefusedException>(() => Gc().RestoreSnapshot(twice)).Reason, Is.EqualTo("malformed"));

            var low = src.CaptureSnapshot();
            low.LastEffectHandle = 1;
            Assert.That(Assert.Throws<SnapshotRefusedException>(() => Gc().RestoreSnapshot(low)).Reason, Is.EqualTo("malformed"));
        }

        [Test]
        public void RestoreActiveAndQueued_ExplicitHandle_AdvancesTheSequence_AndRefusesAHeldHandle()
        {
            var burn = Effect("Burn", DurationPolicy.Infinite, 0f, ExecutionPolicy.RunInParallel);
            var song = Effect("Song", DurationPolicy.HasDuration, 5f, ExecutionPolicy.RunInSequence);
            var gc = Gc();
            int held = gc.ApplyEffect(burn).Handle; // 1

            Assert.Throws<System.ArgumentException>(() => gc.Effects.RestoreActive(burn, 1, false, 0, 0, 0, 1, handle: held));
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1), "a refused restore changes nothing");

            gc.Effects.RestoreActive(burn, 1, false, 0, 0, 0, 1, handle: 7);
            Assert.That(gc.ApplyEffect(burn).Handle, Is.EqualTo(8), "issued above an explicit restored handle (§9.9)");

            gc.ApplyEffect(song); // 9, running
            Assert.Throws<System.ArgumentException>(() => gc.Effects.RestoreQueued(song, 1, 5, handle: 7));
            gc.Effects.RestoreQueued(song, 1, 5, handle: 20);
            Assert.That(gc.ApplyEffect(burn).Handle, Is.EqualTo(21));
        }

        [Test]
        public void Restore_RefusesHandleSequencesWithNoRoomLeft()
        {
            var burn = Effect("Burn", DurationPolicy.Infinite, 0f, ExecutionPolicy.RunInParallel);
            var src = Gc();
            src.ApplyEffect(burn);
            var dst = Gc();
            int before = dst.ApplyEffect(burn).Handle;

            var effects = src.CaptureSnapshot();
            effects.LastEffectHandle = int.MaxValue;
            Assert.That(Assert.Throws<SnapshotRefusedException>(() => dst.RestoreSnapshot(effects)).Reason, Is.EqualTo("malformed"));
            Assert.That(dst.Effects.ActiveEffects.Count, Is.EqualTo(1), "a refused load changes nothing");
            Assert.That(dst.Effects.ActiveEffects[0].Handle, Is.EqualTo(before));

            var grants = src.CaptureSnapshot();
            grants.LastGrantHandle = ulong.MaxValue;
            Assert.That(Assert.Throws<SnapshotRefusedException>(() => dst.RestoreSnapshot(grants)).Reason, Is.EqualTo("malformed"));
            Assert.That(dst.ApplyEffect(burn).Handle, Is.EqualTo(before + 1), "the sequence is untouched");
        }

        // §14.4 step 2: queued records without a Handle (older snapshots) take the handles PlanEffectHandles reserved.
        [Test]
        public void Restore_LegacyQueuedRecords_TakeTheirPlannedHandles()
        {
            var song = Effect("Song", DurationPolicy.HasDuration, 5f, ExecutionPolicy.RunInSequence);
            var src = Gc();
            for (int i = 0; i < 4; i++) src.ApplyEffect(song); // 1 running, 2-4 wait
            var snapshot = src.CaptureSnapshot();
            for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
            {
                var r = snapshot.ActiveEffects[i];
                r.Handle = 0;
                snapshot.ActiveEffects[i] = r;
            }
            snapshot.LastEffectHandle = 0;

            var dst = Gc();
            dst.RestoreSnapshot(snapshot);
            Assert.That(dst.Effects.ActiveEffects[0].Handle, Is.EqualTo(1));
            var queued = new List<int>();
            foreach (var q in dst.Effects.QueuedEffects) queued.Add(q.Handle);
            Assert.That(queued, Is.EqualTo(new[] { 2, 3, 4 }));
            Assert.That(dst.ApplyEffect(song).Handle, Is.EqualTo(5));
        }

        private GameplayEffectDefinition CueEffect(string name, ExecutionPolicy exec, double period = 0)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, DurationPolicy.Infinite, default, new PeriodDefinition { Period = period }, exec, 0, null,
                new List<string>(), null, new List<string> { "GameplayCue." + name });
            return e;
        }

        // A restore sends no cue notification (§14.4): the host brings its loops to the restored state from
        // GetActiveCues (§12.4).
        private static void Resync(HashSet<string> live, GameplayEffectsSystem effects)
        {
            live.Clear();
            foreach (var (tag, handle) in effects.GetActiveCues()) live.Add(tag + "@" + handle);
        }

        private static HashSet<string> TrackLoops(GameplayEffectsSystem effects)
        {
            var live = new HashSet<string>();
            effects.OnCue += (tag, type, handle) =>
            {
                string key = tag + "@" + handle;
                if (type == Jbltx.Ugas.Cues.CueNotifyType.Add) live.Add(key);
                else if (type == Jbltx.Ugas.Cues.CueNotifyType.Remove) live.Remove(key);
            };
            return live;
        }

        // Review PR 105 (round 3), finding 1: a restore run from OnEffectExecuted during a Tick starts the restored
        // instance's cue after the held teardown Remove of the replaced one, so the restored loop stays live.
        [Test]
        public void RestoreFromOnEffectExecuted_DuringTick_KeepsTheRestoredLoopLive()
        {
            var pulse = CueEffect("Pulse", ExecutionPolicy.RunInParallel, 1.0);
            var gc = Gc();
            gc.ApplyEffect(pulse);
            var snapshot = gc.CaptureSnapshot();
            var live = TrackLoops(gc.Effects);
            live.Add("GameplayCue.Pulse@1");
            bool done = false;
            gc.Effects.OnEffectExecuted += (e, l) => { if (!done) { done = true; gc.RestoreSnapshot(snapshot); } };
            gc.Tick(1.5f);
            Assert.That(done, Is.True);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(live, Is.EquivalentTo(new[] { "GameplayCue.Pulse@1" }));
        }

        // Review PR 105 (round 3), finding 2: after the public restore primitives a merged instance's loop is under its
        // restored handle; the restore sends no cue, so the host reads it from GetActiveCues (§14.4, §12.4).
        [Test]
        public void PublicRestoreActive_MergingIntoAnInstance_ListsItsLoopUnderTheRestoredHandle()
        {
            var anthem = CueEffect("Anthem", ExecutionPolicy.RunInMerge);
            var gc = Gc();
            var live = TrackLoops(gc.Effects);
            Assert.That(gc.ApplyEffect(anthem).Handle, Is.EqualTo(1));
            gc.Effects.RestoreActive(anthem, 1, false, 0, double.PositiveInfinity, 0, 1, handle: 7);
            gc.Effects.StartRestoredCues();
            Resync(live, gc.Effects);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].Handle, Is.EqualTo(7));
            Assert.That(live, Is.EquivalentTo(new[] { "GameplayCue.Anthem@7" }));
        }

        private GameplayEffectDefinition TimedCueEffect(string name, DurationPolicy policy, float duration, double period, bool onApplication = false, ExecutionPolicy exec = ExecutionPolicy.RunInParallel)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, MagnitudeDefinition.Scalable(duration),
                new PeriodDefinition { Period = period, ExecuteOnApplication = onApplication }, exec, 0, null,
                new List<string>(), null, new List<string> { "GameplayCue." + name });
            return e;
        }

        private RegionDefinition RegionOf(GameplayEffectDefinition fx)
        {
            var so = ScriptableObject.CreateInstance<RegionDefinition>();
            _spawned.Add(so);
            so.Populate("Zone", RegionShape.Sphere, 5f, new List<string>());
            so.SetAppliedEffects(new List<GameplayEffectDefinition> { fx });
            return so;
        }

        // Review PR 105 (round 4), finding 2: a restore from OnEffectExecuted during a long Tick holds the restored
        // loop's Add until the Tick commits; an instance that expired by then gets no Add after its Remove.
        [Test]
        public void RestoreFromOnEffectExecuted_RestoredInstanceExpiringInTheSameTick_LeavesNoLoop()
        {
            var pulse = TimedCueEffect("Pulse", DurationPolicy.HasDuration, 2f, 1.0);
            var gc = Gc();
            gc.ApplyEffect(pulse);
            var snapshot = gc.CaptureSnapshot();
            var live = TrackLoops(gc.Effects);
            live.Add("GameplayCue.Pulse@1");
            bool done = false;
            gc.Effects.OnEffectExecuted += (e, l) => { if (!done) { done = true; gc.RestoreSnapshot(snapshot); } };
            gc.Tick(4f);
            Assert.That(done, Is.True);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0));
            Assert.That(live, Is.Empty, "no orphaned loop");
        }

        // Review PR 105 (round 3), finding 3: a retained instance's high handle counts toward the room a restore needs.
        [Test]
        public void Restore_RefusesWhenARetainedHandleLeavesNoRoom()
        {
            var burn = Effect("Burn", DurationPolicy.Infinite, 0f, ExecutionPolicy.RunInParallel);
            var src = Gc();
            src.ApplyEffect(burn);
            src.ApplyEffect(burn);
            var snapshot = src.CaptureSnapshot();

            var dst = Gc();
            var generated = GameplayEffectDefinition.CreateGenerated("GE_Generated_Room", new List<string> { "State.Room" });
            _spawned.Add(generated);
            dst.ApplyEffect(generated); // 1
            dst.ApplyEffect(generated); // 2
            dst.Effects.RestoreActive(generated, 1, false, 0, double.PositiveInfinity, 0, 1, handle: int.MaxValue - 1);

            Assert.That(Assert.Throws<SnapshotRefusedException>(() => dst.RestoreSnapshot(snapshot)).Reason, Is.EqualTo("malformed"));
            foreach (var a in dst.Effects.ActiveEffects) Assert.That(a.Handle, Is.GreaterThan(0));
        }

        // Review PR 105 (round 5), finding 1: an application made after a restore from OnEffectExecuted may reuse
        // the handle of a discarded instance whose Remove is still held; its Add comes after that Remove.
        [Test]
        public void ApplyAfterRestoreFromOnEffectExecuted_OnAReusedHandle_KeepsTheNewLoopLive()
        {
            var pulse = CueEffect("Pulse", ExecutionPolicy.RunInParallel, 1.0);
            var glow = CueEffect("Glow", ExecutionPolicy.RunInParallel);
            var gc = Gc();
            gc.ApplyEffect(pulse); // 1
            var snapshot = gc.CaptureSnapshot(); // LastEffectHandle 1
            var live = TrackLoops(gc.Effects);
            live.Add("GameplayCue.Pulse@1");
            Assert.That(gc.ApplyEffect(glow).Handle, Is.EqualTo(2));
            int reused = 0;
            bool done = false;
            gc.Effects.OnEffectExecuted += (e, l) =>
            {
                if (done) return;
                done = true;
                gc.RestoreSnapshot(snapshot); // discards Glow@2
                reused = gc.ApplyEffect(glow).Handle;
            };
            gc.Tick(1.5f);
            Assert.That(reused, Is.EqualTo(2));
            Assert.That(live, Is.EquivalentTo(new[] { "GameplayCue.Pulse@1", "GameplayCue.Glow@2" }));
        }

        // Review PR 105 (round 5), finding 3: an instance moved by the public restore primitives and removed before
        // StartRestoredCues still has its loop under the old handle ended.
        [Test]
        public void PublicRestoreActive_MovedInstanceRemovedBeforeStartRestoredCues_LeavesNoLoop()
        {
            var anthem = CueEffect("Anthem", ExecutionPolicy.RunInMerge);
            var gc = Gc();
            var live = TrackLoops(gc.Effects);
            Assert.That(gc.ApplyEffect(anthem).Handle, Is.EqualTo(1));
            gc.Effects.RestoreActive(anthem, 1, false, 0, double.PositiveInfinity, 0, 1, handle: 7);
            Assert.That(gc.RemoveEffect(7), Is.True);
            gc.Effects.StartRestoredCues();
            Resync(live, gc.Effects);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(0));
            Assert.That(live, Is.Empty);
        }
    

        // Review PR 105 (round 6), finding 2: a staged move whose instance ended does not hide the move of a new
        // instance on its reused record.
        [Test]
        public void PublicRestoreActive_ReusedRecordMovedAgain_MovesItsLoop()
        {
            var anthem = CueEffect("Anthem", ExecutionPolicy.RunInMerge);
            var gc = Gc();
            var live = TrackLoops(gc.Effects);
            Assert.That(gc.ApplyEffect(anthem).Handle, Is.EqualTo(1));
            gc.Effects.RestoreActive(anthem, 1, false, 0, double.PositiveInfinity, 0, 1, handle: 7);
            Assert.That(gc.RemoveEffect(7), Is.True);
            Assert.That(gc.ApplyEffect(anthem).Handle, Is.EqualTo(8));
            gc.Effects.RestoreActive(anthem, 1, false, 0, double.PositiveInfinity, 0, 1, handle: 9);
            gc.Effects.StartRestoredCues();
            Resync(live, gc.Effects);
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].Handle, Is.EqualTo(9));
            Assert.That(live, Is.EquivalentTo(new[] { "GameplayCue.Anthem@9" }));
            Assert.That(gc.RemoveEffect(9), Is.True);
            Assert.That(live, Is.Empty);
        }

        private sealed class CallbackMMC : IMagnitudeCalculation
        {
            public System.Action OnCalculate;
            public float Calculate(MagnitudeCalculationContext c) { OnCalculate?.Invoke(); return 1f; }
        }

        private UgasController GcWithHealth()
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "MaxHealth", DefaultBaseValue = 100f, Category = AttributeCategory.Statistic },
            });
            var gc = Gc();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            return gc;
        }

        private GameplayEffectDefinition MmcBuff()
        {
            var buff = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(buff);
            buff.Populate("Buff", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "MaxHealth", Operation = Jbltx.Ugas.Kernel.ModifierOp.Add,
                        Magnitude = new MagnitudeDefinition { Type = MagnitudeType.ScalableFloat, Value = 1f, Curve = "MMC_Cb" } },
                }, null, null, null);
            return buff;
        }

        private sealed class TargetMMC : IMagnitudeCalculation
        {
            public System.Action<MagnitudeCalculationContext> OnCalculate;
            public float Calculate(MagnitudeCalculationContext c) { OnCalculate?.Invoke(c); return 1f; }
        }

        // Whether a restore on gc is in progress: a nested one is refused for it before the document is read.
        private static bool RestoreInProgress(UgasController gc)
        {
            try { gc.RestoreSnapshot(new GCSnapshot { Version = int.MaxValue }); }
            catch (SnapshotRefusedException) { return false; }
            catch (UgasException) { return true; }
            return false;
        }

        // #110: a magnitude calculation that throws while a region's instance is restored still leaves that instance
        // bound to its region, so the region's release removes it.
        [Test]
        public void Restore_ThrowingCalculation_StillBindsTheRegionsInstance()
        {
            var buff = MmcBuff();
            var world = new UgasSpatialWorld();
            var region = world.AddRegion(RegionOf(buff), Vector3.zero);
            var src = GcWithHealth();
            RegisterCallback(src, "MMC_Cb", new CallbackMMC());
            world.Register(src);
            world.Tick();
            Assume.That(src.Effects.ActiveEffects.Count, Is.EqualTo(1));
            var snapshot = src.CaptureSnapshot();
            // Without CurrentValue copies the load compares nothing (§14.2, §14.4 step 6), so the calculation first
            // runs in the restore itself. With them it would run on the value probe, and throw before anything changes.
            for (int i = 0; i < snapshot.Attributes.Count; i++)
            {
                var copy = snapshot.Attributes[i];
                copy.CurrentValue = null;
                snapshot.Attributes[i] = copy;
            }

            var gc = GcWithHealth(); // not registered in the world: no evaluation enters it
            gc.transform.position = new Vector3(100f, 0f, 0f);
            var mmc = new TargetMMC();
            RegisterCallback(gc, "MMC_Cb", mmc);
            bool armed = false;
            mmc.OnCalculate = c => { if (armed && ReferenceEquals(c.Target, gc)) throw new System.InvalidOperationException("mmc"); };
            armed = true;
            Assert.Throws<System.InvalidOperationException>(() => gc.RestoreSnapshot(snapshot));
            armed = false;
            Assume.That(gc.Effects.ActiveEffects.Count, Is.GreaterThan(0), "the region's instance was inserted");

            world.RemoveRegion(region);

            Assert.That(gc.Effects.ActiveEffects, Is.Empty, "the region's release removes its restored instance");
        }

        // #110: a restore-time callback that ticks the spatial world does not process an exit for the controller
        // whose saved membership was just restored; the exit happens at a later evaluation, like a deferred entry.
        [Test]
        public void Restore_CallbackTickingTheWorld_DefersTheRestoredMembersExit()
        {
            var buff = MmcBuff();
            var world = new UgasSpatialWorld();
            var region = world.AddRegion(RegionOf(buff), Vector3.zero);
            var gc = GcWithHealth();
            var mmc = new TargetMMC();
            RegisterCallback(gc, "MMC_Cb", mmc);
            world.Register(gc);
            world.Tick();
            Assume.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            var snapshot = gc.CaptureSnapshot();
            gc.transform.position = new Vector3(100f, 0f, 0f);
            world.Tick(); // the ordinary exit
            Assume.That(gc.Effects.ActiveEffects, Is.Empty);

            // A magnitude calculation run by the restore ticks the world, including the recalculation that follows
            // the restored memberships (§14.4 step 4).
            bool ticked = false;
            mmc.OnCalculate = c =>
            {
                if (!ReferenceEquals(c.Target, gc) || !RestoreInProgress(gc)) return;
                ticked = true;
                world.Tick();
            };
            gc.RestoreSnapshot(snapshot);
            mmc.OnCalculate = null;
            Assume.That(ticked, Is.True);

            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1), "the restored membership keeps the region's instance");
            world.Tick();
            Assert.That(gc.Effects.ActiveEffects, Is.Empty, "the next evaluation finds it outside: the ordinary exit");
        }

        // Review PR 105 (round 7), finding 1: a region released while a restore holds its instance off a saved
        // handle still removes that instance.
        [Test]
        public void Restore_ReleasingARegionWhileItsInstanceIsParked_RemovesTheInstance()
        {
            var buff = MmcBuff();
            var src = GcWithHealth();
            RegisterCallback(src, "MMC_Cb", new CallbackMMC());
            src.ApplyEffect(buff);
            var snapshot = src.CaptureSnapshot(); // saves handle 1

            var aura = CueEffect("Aura", ExecutionPolicy.RunInParallel);
            var gc = GcWithHealth();
            var mmc = new CallbackMMC();
            RegisterCallback(gc, "MMC_Cb", mmc);
            var live = TrackLoops(gc.Effects);
            var world = new UgasSpatialWorld();
            world.Register(gc);
            var region = world.AddRegion(RegionOf(aura), Vector3.zero);
            world.Tick();
            Assert.That(live, Is.EquivalentTo(new[] { "GameplayCue.Aura@1" }));
            bool released = false;
            mmc.OnCalculate = () => { if (!released) released = world.RemoveRegion(region); };
            gc.RestoreSnapshot(snapshot);
            Resync(live, gc.Effects);
            Assert.That(released, Is.True);
            foreach (var a in gc.Effects.ActiveEffects) Assert.That(a.Definition, Is.Not.EqualTo(aura));
            Assert.That(live, Is.Empty);
        }

        // Review PR 105 (round 7), finding 3: a restore started while another is in progress is refused before it
        // changes anything, and the outer restore still gives its parked instances valid handles.
        [Test]
        public void Restore_FromInsideAnotherRestore_IsRefused()
        {
            var buff = MmcBuff();
            var src = GcWithHealth();
            RegisterCallback(src, "MMC_Cb", new CallbackMMC());
            src.ApplyEffect(buff);
            var snapshot = src.CaptureSnapshot(); // saves handle 1

            var gc = GcWithHealth();
            var mmc = new CallbackMMC();
            RegisterCallback(gc, "MMC_Cb", mmc);
            UgasException refused = null;
            bool tried = false;
            mmc.OnCalculate = () =>
            {
                if (tried) return;
                tried = true;
                try { gc.RestoreSnapshot(snapshot); }
                catch (UgasException e) { refused = e; }
            };
            gc.RestoreSnapshot(snapshot); // the restored record's magnitude runs the callback
            Assert.That(refused, Is.Not.Null, "a restore from inside another is refused");
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].Handle, Is.EqualTo(1), "the outer restore completes");
        }
    
        // Review PR 105 (round 8), finding 3: once the sequence reaches int.MaxValue, an application is refused and
        // changes nothing, instead of wrapping to a negative handle.
        [Test]
        public void Apply_AtTheLastHandle_IsRefused()
        {
            var burn = Effect("Burn", DurationPolicy.Infinite, 0f, ExecutionPolicy.RunInParallel);
            var snapshot = Gc().CaptureSnapshot();
            snapshot.LastEffectHandle = int.MaxValue - 1;
            var gc = Gc();
            gc.RestoreSnapshot(snapshot);
            Assert.That(gc.ApplyEffect(burn).Handle, Is.EqualTo(int.MaxValue));
            Assert.Throws<UgasException>(() => gc.ApplyEffect(burn));
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1), "a refused application changes nothing");
            Assert.That(gc.Effects.LastHandle, Is.EqualTo(int.MaxValue));
            Assert.That(gc.CaptureSnapshot().LastEffectHandle, Is.EqualTo(int.MaxValue));
        }
}
}
