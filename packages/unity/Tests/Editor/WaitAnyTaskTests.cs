using System.Collections.Generic;
using System.Globalization;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Editor.Yaml;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// SPEC §10.7 Concurrency and §10.8 <c>WaitAny</c>: every child is activated in declaration order, the first to
    /// complete completes the task and the others are cancelled; a child that completes during its own activation
    /// leaves the later children unactivated. Cancelling the ability cancels every child.
    /// </summary>
    [TestFixture]
    public class WaitAnyTaskTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private UgasController Owner()
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Test", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Materials", DefaultBaseValue = 0f },
            });
            var go = new GameObject("Owner");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            return gc;
        }

        private GameplayEffectDefinition Effect(UgasController gc, string name, DurationPolicy policy, float amount = 0f, string grants = null)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            var mods = new List<ModifierDefinition>();
            if (policy == DurationPolicy.Instant)
                mods.Add(new ModifierDefinition { Attribute = "Materials", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(amount) });
            e.Populate(name, policy, default, default, ExecutionPolicy.RunInParallel, 0, mods,
                grants != null ? new List<string> { grants } : null, null, null);
            gc.RegisterEffect(e);
            return e;
        }

        private static AbilityTaskDefinition Task(string type, string key, string value) =>
            new AbilityTaskDefinition { Type = type, Params = new List<TaskParam> { new TaskParam { Key = key, Value = value } } };

        private static AbilityTaskDefinition Apply(string effect) => Task("ApplyEffectToOwner", "EffectClass", effect);
        private static AbilityTaskDefinition Wait(double d) => Task("WaitDelay", "Duration", d.ToString(CultureInfo.InvariantCulture));
        private static AbilityTaskDefinition TagRemoved(string tag) => Task("WaitTagRemoved", "Tag", tag);
        private static AbilityTaskDefinition Any(params AbilityTaskDefinition[] children) =>
            Task("WaitAny", "Tasks", AbilityTaskDefinition.EncodeTasks(children));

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

        private static void Run(UgasController gc, double total)
        {
            for (int i = 0; i < (int)System.Math.Round(total * 10); i++) gc.Tick(0.1f);
            gc.Effects.CloseInstant();
        }

        [Test]
        public void TheDelayCompletesFirst_TheTagWaitIsCancelled()
        {
            var gc = Owner();
            Effect(gc, "GE_Guard", DurationPolicy.Infinite, grants: "State.Guard");
            Effect(gc, "GE_P", DurationPolicy.Instant, 1f);
            gc.ApplyEffect(gc.ResolveEffect("GE_Guard"));
            var log = Record(gc);
            var ability = Grant(gc, "GA", Any(Wait(1), TagRemoved("State.Guard")), Apply("GE_P"));

            Assert.That(gc.TryActivateAbilityByName("GA"), Is.True);
            Run(gc, 2);
            gc.RemoveEffectByName("GE_Guard");

            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f), "the cancelled tag wait never completes");
            CollectionAssert.AreEqual(new[] { "Applied GE_P @1" }, log.FindAll(l => l.Contains("GE_P")));
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted));
        }

        [Test]
        public void TheTagWaitCompletesFirst_TheDelayIsCancelled()
        {
            var gc = Owner();
            Effect(gc, "GE_Guard", DurationPolicy.Infinite, grants: "State.Guard");
            Effect(gc, "GE_P", DurationPolicy.Instant, 1f);
            gc.ApplyEffect(gc.ResolveEffect("GE_Guard"));
            var log = Record(gc);
            var ability = Grant(gc, "GA", Any(Wait(5), TagRemoved("State.Guard")), Apply("GE_P"), Wait(10));

            gc.TryActivateAbilityByName("GA");
            Run(gc, 1);
            gc.RemoveEffectByName("GE_Guard");
            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f));
            Run(gc, 6);

            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f), "the delay was cancelled");
            CollectionAssert.AreEqual(new[] { "Applied GE_P @1" }, log.FindAll(l => l.Contains("GE_P")));
            Assert.That(ability.State, Is.EqualTo(AbilityState.Active), "the sequence waits on its last delay");
        }

        [Test]
        public void AChildThatCompletesDuringItsActivation_LeavesTheLaterOnesUnactivated()
        {
            var gc = Owner();
            Effect(gc, "GE_P", DurationPolicy.Instant, 1f);
            var ability = Grant(gc, "GA", Any(TagRemoved("State.Absent"), Wait(1)), Apply("GE_P"));

            Assert.That(gc.TryActivateAbilityByName("GA"), Is.True);

            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f));
            Assert.That(ability.State, Is.EqualTo(AbilityState.Granted));
            Run(gc, 2);
            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(1f));
        }

        [Test]
        public void TheTaskCompletesOnceThroughItsFirstChild()
        {
            var child = new WaitDelayTask(1f);
            var other = new WaitDelayTask(1f);
            var any = new WaitAnyTask(new IAbilityTask[] { child, other });
            int completions = 0;
            any.Completed += _ => completions++;

            any.Activate();
            any.Tick(1f);

            Assert.That(completions, Is.EqualTo(1));
            Assert.That(any.State, Is.EqualTo(AbilityTaskState.Completed));
            Assert.That(child.State, Is.EqualTo(AbilityTaskState.Completed), "the first in declaration order is the one complete");
            Assert.That(other.State, Is.EqualTo(AbilityTaskState.Cancelled));
        }

        [Test]
        public void CancellingTheAbility_CancelsEveryChild()
        {
            var gc = Owner();
            Effect(gc, "GE_P", DurationPolicy.Instant, 1f);
            var ability = Grant(gc, "GA", Any(Wait(1), Any(Wait(2))), Apply("GE_P"));

            gc.TryActivateAbilityByName("GA");
            ability.CancelAbility();
            Run(gc, 3);

            Assert.That(gc.GetBaseValue("Materials"), Is.EqualTo(0f));
        }

        [Test]
        public void NestedWaitAny_CompletesThroughItsInnerChild()
        {
            var gc = Owner();
            Effect(gc, "GE_P", DurationPolicy.Instant, 1f);
            var log = Record(gc);
            Grant(gc, "GA", Any(Wait(3), Any(Wait(2))), Apply("GE_P"));

            gc.TryActivateAbilityByName("GA");
            Run(gc, 4);

            CollectionAssert.AreEqual(new[] { "Applied GE_P @2" }, log);
        }

        [Test]
        public void TheImporter_ReadsTheChildrenOfAWaitAny()
        {
            var so = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(so);
            SpecEntityMapper.PopulateAbility(so, (YamlMapping)YamlParser.Parse(
                "name: GA_X\ntasks:\n  - type: WaitAny\n    params:\n      tasks:\n" +
                "        - type: WaitDelay\n          params:\n            duration: 2\n" +
                "        - type: WaitAny\n          params:\n            tasks:\n" +
                "              - type: WaitTagRemoved\n                params:\n                  tag: Item.Sword\n"));

            var p = so.Tasks[0].Params.Find(x => x.Key == "Tasks");
            var children = AbilityTaskDefinition.DecodeTasks(p.Value);
            Assert.That(children.Count, Is.EqualTo(2));
            Assert.That(children[0].Type, Is.EqualTo("WaitDelay"));
            Assert.That(children[0].Params[0].Value, Is.EqualTo("2"));
            var inner = AbilityTaskDefinition.DecodeTasks(children[1].Params.Find(x => x.Key == "Tasks").Value);
            Assert.That(inner[0].Type, Is.EqualTo("WaitTagRemoved"));
            Assert.That(inner[0].Params[0].Value, Is.EqualTo("Item.Sword"));
        }
    
        // A custom child with no completion event; the host completes it between ticks.
        private sealed class ManualTask : IAbilityTask
        {
            public string Type => "Manual";
            public AbilityTaskState State { get; set; } = AbilityTaskState.Ready;
            public float TickInterval => 0f;
            public int Priority => 0;
            public void Activate() { if (State == AbilityTaskState.Ready) State = AbilityTaskState.Active; }
            public void Tick(float deltaSeconds) { }
            public void Cancel() { if (State == AbilityTaskState.Active) State = AbilityTaskState.Cancelled; }
        }

        [Test]
        public void WaitAny_CustomChildCompletedBetweenTicks_CompletesTheTask()
        {
            // Issue 133: a child that is no longer Active was skipped, so its completion went unnoticed.
            var first = new ManualTask();
            var second = new ManualTask();
            var any = new WaitAnyTask(new IAbilityTask[] { first, second });
            any.Activate();
            second.State = AbilityTaskState.Completed;
            any.Tick(0.1f);
            Assert.That(any.State, Is.EqualTo(AbilityTaskState.Completed));
            Assert.That(first.State, Is.EqualTo(AbilityTaskState.Cancelled));
            Assert.That(second.State, Is.EqualTo(AbilityTaskState.Completed));
        }
    }
}
