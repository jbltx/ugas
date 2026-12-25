using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// §9.1 ApplicationBlockedTags: an application fails, changes nothing and is reported Rejected while
    /// the target owns any blocked tag. The match is hierarchical on whole segments (§7).
    /// </summary>
    [TestFixture]
    public class ApplicationBlockedTagsTests
    {
        private readonly List<Object> _spawned = new List<Object>();
        private readonly List<EffectEvent> _events = new List<EffectEvent>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
            _events.Clear();
        }

        private UgasController NewController()
        {
            var go = new GameObject("UGAS Blocked Tags Test");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.Effects.OnEffectEvent += e => _events.Add(e);
            return gc;
        }

        private GameplayEffectDefinition Effect(string name, List<string> granted = null, List<string> blocked = null)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), granted, null, null);
            e.SetApplicationBlockedTags(blocked);
            return e;
        }

        [Test]
        public void OwnedBlockedTag_RejectsTheApplication_AndChangesNothing()
        {
            var gc = NewController();
            gc.ApplyEffect(Effect("Stun", granted: new List<string> { "State.Stun" }));
            var poison = Effect("Poison", granted: new List<string> { "Status.Poison" },
                blocked: new List<string> { "State.Stun" });

            Assert.That(gc.ApplyEffect(poison), Is.Null);
            Assert.That(gc.OwnedTags.GetTagCount("Status.Poison"), Is.EqualTo(0));
            Assert.That(_events[_events.Count - 1].Kind, Is.EqualTo(EffectEventKind.Rejected));
            Assert.That(_events[_events.Count - 1].EffectName, Is.EqualTo("Poison"));
        }

        [Test]
        public void DescendantOfABlockedTag_Blocks()
        {
            var gc = NewController();
            gc.ApplyEffect(Effect("HardStun", granted: new List<string> { "State.Stun.Hard" }));
            Assert.That(gc.ApplyEffect(Effect("Poison", blocked: new List<string> { "State.Stun" })), Is.Null);
        }

        [Test]
        public void TagSharingOnlyAPrefix_DoesNotBlock()
        {
            var gc = NewController();
            gc.ApplyEffect(Effect("Stunned", granted: new List<string> { "State.Stunned" }));
            Assert.That(gc.ApplyEffect(Effect("Poison", blocked: new List<string> { "State.Stun" })), Is.Not.Null);
        }

        [Test]
        public void BlockedTagNotOwned_Applies()
        {
            var gc = NewController();
            Assert.That(gc.ApplyEffect(Effect("Poison", blocked: new List<string> { "State.Stun" })), Is.Not.Null);
            Assert.That(_events[_events.Count - 1].Kind, Is.EqualTo(EffectEventKind.Applied));
        }
    }
}
