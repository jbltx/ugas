using System.Collections.Generic;
using Jbltx.Ugas.Cues;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// What a restore sends (SPEC §14.4): no effect event and no cue notification, neither for the state it
    /// replaces nor for the state it restores; the host reads the looping cues from GetActiveCues (§12.4). A later
    /// removal sends its Remove as usual. ExecutionCount leaves the execution on application out (§14.3.3), and a
    /// refused load reports its §14.4.1 reason.
    /// </summary>
    [TestFixture]
    public class RestoreNotificationTests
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
            var go = new GameObject("UGAS Restore Notifications");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Pool", null, new List<AttributeDefinition> { new AttributeDefinition { Name = "Mana", DefaultBaseValue = 0f } });
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            gc.RecalculateAttributes();
            return gc;
        }

        private GameplayEffectDefinition Effect(string name, double period = 0, bool onApplication = false,
            ExecutionPolicy policy = ExecutionPolicy.RunInParallel)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, DurationPolicy.Infinite, default,
                new PeriodDefinition { Period = period, ExecuteOnApplication = onApplication }, policy, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Mana", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(10f) },
                },
                new List<string>(), null, new List<string> { "GameplayCue." + name });
            return e;
        }

        [Test]
        public void Restore_SendsNoEffectEventAndNoCue_ForTheReplacedOrTheRestoredState()
        {
            var saved = Effect("Saved");
            var replaced = Effect("Replaced");
            var src = Gc();
            src.ApplyEffect(saved);
            var snapshot = src.CaptureSnapshot();

            var gc = Gc();
            gc.ApplyEffect(replaced);
            var sent = new List<string>();
            gc.Effects.OnCue += (tag, type, handle) => sent.Add($"{type} {tag}@{handle}");
            gc.Effects.OnEffectEvent += e => sent.Add($"{e.Kind} {e.EffectName}");
            gc.RestoreSnapshot(snapshot);

            Assert.That(sent, Is.Empty, "a restore sends no notification (§14.4)");
            Assert.That(gc.Effects.ActiveEffects.Count, Is.EqualTo(1));
            Assert.That(gc.Effects.ActiveEffects[0].Definition, Is.EqualTo(saved));
        }

        [Test]
        public void GetActiveCues_ListsTheRestoredLoops_AndALaterRemovalSendsItsRemove()
        {
            var saved = Effect("Saved");
            var src = Gc();
            int handle = src.ApplyEffect(saved).Handle;
            var snapshot = src.CaptureSnapshot();

            var gc = Gc();
            gc.RestoreSnapshot(snapshot);
            Assert.That(gc.Effects.GetActiveCues(), Is.EqualTo(new List<(string, int)> { ("GameplayCue.Saved", handle) }));

            var sent = new List<string>();
            gc.Effects.OnCue += (tag, type, h) => sent.Add($"{type} {tag}@{h}");
            gc.RemoveEffect(handle);
            Assert.That(sent, Is.EqualTo(new[] { $"{CueNotifyType.Remove} GameplayCue.Saved@{handle}" }));
            Assert.That(gc.Effects.GetActiveCues(), Is.Empty);
        }

        // Core S02: the execution on application is not counted, and a restore does not make it again.
        [Test]
        public void ExecutionCount_LeavesOutTheExecutionOnApplication_AndARestoreResumesTheSchedule()
        {
            var regen = Effect("Regen", period: 2, onApplication: true);
            var gc = Gc();
            gc.ApplyEffect(regen);
            gc.Tick(1f);
            var snapshot = gc.CaptureSnapshot();
            Assert.That(snapshot.ActiveEffects[0].ExecutionCount, Is.EqualTo(0));
            Assert.That(snapshot.ActiveEffects[0].PeriodElapsed, Is.EqualTo(1.0));

            gc.RestoreSnapshot(snapshot);
            Assert.That(gc.GetBaseValue("Mana"), Is.EqualTo(10f));
            gc.Tick(1.5f); // the next execution is still due at 2
            Assert.That(gc.GetBaseValue("Mana"), Is.EqualTo(20f));
            Assert.That(gc.CaptureSnapshot().ActiveEffects[0].ExecutionCount, Is.EqualTo(1));
        }

        // §14.3.3: the public per-effect restore takes the saved ExecutionCount too, so it round-trips.
        [Test]
        public void RestoreActive_TakesTheSavedExecutionCount_ForAnEffectThatExecutesOnApplication()
        {
            var regen = Effect("Regen", period: 2, onApplication: true);
            var gc = Gc();
            gc.Effects.RestoreActive(regen, 1, false, -1.0, 1.0, 1, 1);
            Assert.That(gc.CaptureSnapshot().ActiveEffects[0].ExecutionCount, Is.EqualTo(1));
        }

        [Test]
        public void Restore_AQueuePositionOnAParallelEffect_IsRefusedAsContentMismatch()
        {
            var buff = Effect("Buff");
            var src = Gc();
            src.ApplyEffect(buff);
            var snapshot = src.CaptureSnapshot();
            var r = snapshot.ActiveEffects[0];
            r.ExecutionPolicyState = new ExecutionPolicyState { QueueIndex = 0 };
            snapshot.ActiveEffects[0] = r;

            var gc = Gc();
            var e = Assert.Throws<SnapshotRefusedException>(() => gc.RestoreSnapshot(snapshot));
            Assert.That(e.Reason, Is.EqualTo("content-mismatch"));
            Assert.That(gc.Effects.ActiveEffects, Is.Empty, "a refused load changes nothing");
        }
    }
}
