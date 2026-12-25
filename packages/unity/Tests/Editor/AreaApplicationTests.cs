using System.Collections.Generic;
using System.Linq;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Cues;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// SPEC §17.3 / §4.5: every application of an effect with an <c>Area</c> is an area application made to the GC it is
    /// applied to. Its origin is that GC's anchor (or a supplied WorldOrigin), its affiliation is relative to the
    /// instigator, and the GC applied to is a target only when the query returns it.
    /// </summary>
    [TestFixture]
    public class AreaApplicationTests
    {
        private readonly List<Object> _spawned = new List<Object>();
        // An area application is made only when its instigator and the GC it is made to share a clock (§9.1, §17.3).
        private UgasWorld _world;

        [SetUp]
        public void SetUp() => _world = new UgasWorld();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private AttributeSetDefinition RpgSet()
        {
            var so = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(so);
            SpecEntityMapper.PopulateAttributeSet(so,
                (Jbltx.Ugas.Editor.Yaml.YamlMapping)Jbltx.Ugas.Editor.Yaml.YamlParser.Parse(SpecData.Read("rpg_attribute_set.yaml.txt")));
            return so;
        }

        private UgasController Combatant(string name, Vector3 pos, ISpatialQueryProvider provider, bool anchored = true)
        {
            var go = new GameObject(name);
            _spawned.Add(go);
            go.transform.position = pos;
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(RpgSet()));
            gc.FindAttribute("MaxHealth").BaseValue = 100f;
            gc.FindAttribute("Health").BaseValue = 100f;
            gc.RecalculateAttributes();
            _world.Add(gc);
            gc.SpatialProvider = provider;
            // HasAnchor is set by the scene loader; a test sets it as a non-spatial placement would have it (§17.1).
            typeof(UgasController).GetProperty(nameof(UgasController.HasAnchor)).SetValue(gc, anchored);
            if (anchored) provider.Register(gc);
            return gc;
        }

        private GameplayEffectDefinition Blast(float radius, Affiliation affiliation = Affiliation.ExcludeSelf)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("Blast", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-10f) },
                },
                null, null, null);
            e.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(radius), Affiliation = affiliation });
            return e;
        }

        private static float Health(UgasController gc) => gc.GetBaseValue("Health");

        [Test]
        public void ApplyEffect_WithArea_QueriesAroundTheControllerAppliedTo()
        {
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var a = Combatant("a", new Vector3(10, 0, 0), provider);
            var b = Combatant("b", new Vector3(12, 0, 0), provider);
            var c = Combatant("c", new Vector3(3, 0, 0), provider);

            var returned = a.ApplyEffect(Blast(4f), 1, caster);

            Assert.That(returned, Is.Null, "an area application has no instance of its own");
            Assert.That(Health(a), Is.EqualTo(90f));
            Assert.That(Health(b), Is.EqualTo(90f));
            Assert.That(Health(c), Is.EqualTo(100f), "the instigator's anchor is not the origin");
            Assert.That(Health(caster), Is.EqualTo(100f));
        }

        [Test]
        public void ApplyEffectInArea_SuppliedOrigin_NeedsNoAnchor_AndReportsTargetsInOrder()
        {
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var ghost = Combatant("ghost", Vector3.zero, provider, anchored: false);
            var near = Combatant("near", new Vector3(2, 0, 0), provider);
            var far = Combatant("far", new Vector3(5, 0, 0), provider);

            var lost = ghost.ApplyEffectInArea(Blast(4f), 1, caster);
            Assert.That(lost.Made, Is.False, "no anchor and no WorldOrigin: not made");
            Assert.That(Health(near), Is.EqualTo(100f));

            var placed = ghost.ApplyEffectInArea(Blast(4f), 1, caster, new Vector3(3, 0, 0));
            Assert.That(placed.Made, Is.True);
            Assert.That(placed.Targets.Select(t => t.Target.name), Is.EqualTo(new[] { "near", "far" }));
            Assert.That(Health(near), Is.EqualTo(90f));
            Assert.That(Health(far), Is.EqualTo(90f));
        }

        [Test]
        public void ApplyEffectInArea_NoTarget_IsMade_ZeroRadius_IsNot()
        {
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);

            var empty = caster.ApplyEffectInArea(Blast(4f), 1, caster);
            Assert.That(empty.Made, Is.True);
            Assert.That(empty.Targets, Is.Empty);

            Assert.That(caster.ApplyEffectInArea(Blast(0f), 1, caster).Made, Is.False);
        }

        [Test]
        public void ApplyEffectInArea_InstanceRemovedByALaterTarget_IsNotReported()
        {
            // A later target's subscriber removes an earlier target's new instance and applies another effect there, so its
            // pooled record now describes that effect: the result must not report it as the area application's instance.
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var a = Combatant("a", new Vector3(1, 0, 0), provider);
            var b = Combatant("b", new Vector3(2, 0, 0), provider);
            var mark = Blast(4f);
            mark.Populate("Mark", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), null, null, null);
            var other = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(other);
            other.Populate("Other", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), null, null, null);
            int aHandle = 0;
            a.Effects.OnEffectEvent += e => { if (e.EffectName == "Mark") aHandle = e.Handle; };
            b.Effects.OnEffectEvent += e =>
            {
                if (e.EffectName != "Mark" || e.Kind != EffectEventKind.Applied) return;
                a.RemoveEffect(aHandle);
                a.ApplyEffect(other);
            };

            var result = caster.ApplyEffectInArea(mark, 1, caster);

            Assert.That(result.Made, Is.True);
            Assert.That(result.Targets.Select(t => t.Target.name), Is.EqualTo(new[] { "a", "b" }));
            Assert.That(result.Targets[0].Instance, Is.Null, "a's Mark instance is gone");
            Assert.That(result.Targets[1].Instance, Is.Not.Null);
        }

        [Test]
        public void AreaApplication_NotMade_RaisesNoEvent()
        {
            // §17.3 rule 1: an area application that is not made changes nothing and raises no event.
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var ghost = Combatant("ghost", Vector3.zero, provider, anchored: false);
            var events = new List<EffectEventKind>();
            ghost.Effects.OnEffectEvent += e => events.Add(e.Kind);
            caster.Effects.OnEffectEvent += e => events.Add(e.Kind);

            Assert.That(ghost.ApplyEffectInArea(Blast(4f), 1, caster).Made, Is.False);
            Assert.That(ghost.ApplyEffect(Blast(4f), 1, caster), Is.Null);
            Assert.That(caster.ApplyEffectInArea(Blast(0f), 1, caster).Made, Is.False);
            Assert.That(events, Is.Empty);
        }

        [Test]
        public void ApplyEffect_WithArea_DoesNotTestTheControllerAppliedTo()
        {
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var totem = Combatant("totem", new Vector3(10, 0, 0), provider);
            var r1 = Combatant("r1", new Vector3(12, 0, 0), provider);
            var blast = Blast(4f);
            blast.SetApplicationBlockedTags(new List<string> { "State.Shielded" });
            totem.GrantTag("State.Shielded");

            var result = totem.ApplyEffectInArea(blast, 1, caster);

            Assert.That(result.Made, Is.True);
            Assert.That(result.Targets.Select(t => t.Target), Is.EqualTo(new[] { totem, r1 }),
                "ExcludeSelf is relative to the instigator, so totem is a candidate");
            Assert.That(Health(totem), Is.EqualTo(100f), "totem refused its own application");
            Assert.That(Health(r1), Is.EqualTo(90f));
        }
    
        private sealed class ApplyCalc : IExecutionCalculation
        {
            public GameplayEffectDefinition Effect;
            public IUgasRuntime Source;
            public void Execute(ExecutionContext context) => ((UgasController)context.Target).ApplyEffect(Effect, 1, Source ?? context.Target);
        }

        [Test]
        public void AreaApplication_FromACostExecution_IsRefused_AndTheCommitRollsBack()
        {
            // Review PR 124, P1: a commit's rollback restores only its own GC (§8.4), so an area application made inside
            // it, which would change other GCs, is refused and the attempt is rejected with the other targets untouched.
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var other = Combatant("other", new Vector3(2, 0, 0), provider);
            var cost = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(cost);
            cost.Populate("Cost", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0, null, null, null, null);
            caster.RegisterExecution("ApplyBlast", new ApplyCalc { Effect = Blast(4f) });
            cost.SetExecutionClass("ApplyBlast");
            var ability = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(ability);
            ability.Populate("Spell", new AbilityTagSet(), null, null, null);
            ability.BindEffects(cost, null);
            caster.GrantAbility(ability);

            caster.BeginActivation("A", "Spell");
            try { caster.ResolveActivation("A", true); } catch (System.InvalidOperationException) { }

            Assert.That(caster.GetActivationAttempt("A").Outcome, Is.EqualTo(ActivationOutcome.Rejected));
            Assert.That(Health(other), Is.EqualTo(100f), "no target of a refused area application is hit");
        }

        private sealed class Ward : IExecutionCalculation
        {
            public GameplayEffectDefinition Effect;
            public UgasController Instigator;
            public void Execute(ExecutionContext context) => Instigator.ApplyEffectInArea(Effect, 1, Instigator);
        }

        [Test]
        public void AreaApplication_InsideAWorldInstant_DispatchesEachTargetsEventsBeforeTheNext()
        {
            // Review PR 124, P2: each target's application is complete with its events dispatched before the next begins
            // (§17.3 rule 6), also when the world holds every operation open while it processes an instant.
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var a = Combatant("a", new Vector3(1, 0, 0), provider);
            var b = Combatant("b", new Vector3(2, 0, 0), provider);
            var blast = Blast(4f);
            blast.SetApplicationBlockedTags(new List<string> { "State.Shielded" });
            a.Effects.OnEffectEvent += e =>
            {
                if (e.EffectName == "Blast" && e.Kind == EffectEventKind.Applied) b.GrantTag("State.Shielded");
            };
            caster.RegisterExecution("Ward", new Ward { Effect = blast, Instigator = caster });
            var pulse = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(pulse);
            pulse.Populate("Pulse", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(1.5f), new PeriodDefinition { Period = 1.0 },
                ExecutionPolicy.RunInParallel, 0, null, null, null, null);
            pulse.SetExecutionClass("Ward");
            caster.ApplyEffect(pulse);

            _world.AdvanceEffects(1.2f);

            Assert.That(Health(a), Is.EqualTo(90f));
            Assert.That(Health(b), Is.EqualTo(100f), "a's Applied handler shielded b before b's turn");
        }

        [Test]
        public void AreaApplication_FromACueCallback_KeepsTheEnclosingApplicationsEventsHeld()
        {
            // Review PR 124, P2: dispatching a target's events before the next must not also deliver the events of an
            // enclosing application that has not finished (an Add cue callback runs before its application completes).
            var provider = new SimpleSpatialProvider();
            var a = Combatant("a", Vector3.zero, provider);
            Combatant("b", new Vector3(2, 0, 0), provider);
            var blast = Blast(4f, Affiliation.Any);
            var aura = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(aura);
            aura.Populate("Aura", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(5f), default,
                ExecutionPolicy.RunInParallel, 0, null, null, null, new List<string> { "Cue.Aura" });
            bool areaDone = false;
            bool? appliedAfterArea = null;
            a.Effects.OnCue += (tag, type, handle) =>
            {
                if (tag != "Cue.Aura" || type != CueNotifyType.Add) return;
                a.ApplyEffectInArea(blast, 1, a);
                areaDone = true;
            };
            a.Effects.OnEffectEvent += e =>
            {
                if (e.EffectName == "Aura" && e.Kind == EffectEventKind.Applied) appliedAfterArea = areaDone;
            };

            a.ApplyEffect(aura);

            Assert.That(appliedAfterArea, Is.True, "Aura's Applied waits for its own application to finish");
            Assert.That(Health(a), Is.EqualTo(90f));
        }

        [Test]
        public void AreaApplication_FromAnEffectEventSubscriber_DispatchesEachTargetsEventsBeforeTheNext()
        {
            // Review PR 124, P2: an area application started while its instigator flushes its events still dispatches
            // the instigator's own events (it is the first target) before the next target's application begins.
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var b = Combatant("b", new Vector3(2, 0, 0), provider);
            var blast = Blast(4f, Affiliation.Any);
            blast.SetApplicationBlockedTags(new List<string> { "State.Shielded" });
            var trigger = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(trigger);
            trigger.Populate("Trigger", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0, null, null, null, null);
            caster.Effects.OnEffectEvent += e =>
            {
                if (e.Kind != EffectEventKind.Applied) return;
                if (e.EffectName == "Trigger") caster.ApplyEffectInArea(blast, 1, caster);
                else if (e.EffectName == "Blast") b.GrantTag("State.Shielded");
            };

            caster.ApplyEffect(trigger);

            Assert.That(Health(caster), Is.EqualTo(90f));
            Assert.That(Health(b), Is.EqualTo(100f), "caster's Applied handler shielded b before b's turn");
        }
            private GameplayEffectDefinition Effect(string name, DurationPolicy policy, float duration, List<string> granted, List<string> cues)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate(name, policy, MagnitudeDefinition.Scalable(duration), default, ExecutionPolicy.RunInParallel, 0, null, granted, null, cues);
            return e;
        }

        private static bool Has(UgasController gc, string tag) => gc.OwnedTags.HasTag(tag);

        [Test]
        public void AreaApplication_FromATransactionDrain_DispatchesTheOwnersTagChangesBeforeTheNextTarget()
        {
            // Review PR 124, P2: the owner's tag notifications held by its open transaction are part of its application.
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var b = Combatant("b", new Vector3(2, 0, 0), provider);
            var burn = Effect("Burn", DurationPolicy.Infinite, 0, new List<string> { "State.Burning" }, null);
            burn.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(4f), Affiliation = Affiliation.Any });
            burn.SetApplicationBlockedTags(new List<string> { "State.Shielded" });
            var def = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(def);
            def.Populate("Spell", new AbilityTagSet(), null, null, null);
            caster.GrantAbility(def);
            caster.OwnedTags.OnTagChanged += (tag, present) => { if (present && tag == caster.TagRegistry.Find("State.Burning")) b.GrantTag("State.Shielded"); };
            caster.OnActivationAttempt += (attempt, e) => { if (e == ActivationEvent.Pending) caster.ApplyEffectInArea(burn, 1, caster); };

            caster.BeginActivation("A", "Spell");

            Assert.That(Has(caster, "State.Burning"), Is.True);
            Assert.That(Has(b, "State.Burning"), Is.False, "caster's tag handler shielded b before b's turn");
        }

        [Test]
        public void AreaApplication_InAWorldInstant_DrainsSettledNotificationsTheirHandlersAdd()
        {
            // Review PR 124, P2: a settled notification raised by a handler of the first target runs before the next target.
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", new Vector3(-1, 0, 0), provider);
            var a = Combatant("a", Vector3.zero, provider);
            var b = Combatant("b", new Vector3(2, 0, 0), provider);
            var burn = Effect("Burn", DurationPolicy.Infinite, 0, new List<string> { "State.Burning" }, null);
            burn.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(2.5f), Affiliation = Affiliation.Any });
            burn.SetApplicationBlockedTags(new List<string> { "State.Shielded" });
            var fuse = Effect("Fuse", DurationPolicy.HasDuration, 1f, null, new List<string> { "Cue.Fuse" });
            a.OwnedTags.OnTagChanged += (tag, present) =>
            {
                if (!present) return;
                if (tag == a.TagRegistry.Find("State.Burning")) a.GrantTag("State.Alert");
                else if (tag == a.TagRegistry.Find("State.Alert")) b.GrantTag("State.Shielded");
            };
            caster.Effects.OnCue += (tag, type, handle) =>
            {
                if (tag == "Cue.Fuse" && type == CueNotifyType.Remove) a.ApplyEffectInArea(burn, 1, caster, Vector3.zero);
            };
            caster.ApplyEffect(fuse);

            _world.Tick(2f);

            Assert.That(Has(a, "State.Burning"), Is.True);
            Assert.That(Has(b, "State.Burning"), Is.False, "a's chained tag handler shielded b before b's turn");
        }

        [Test]
        public void AreaApplication_FromACueCallback_DeliversTheTargetsQueuedCuesBeforeTheNext()
        {
            // Review PR 124, P2: cues queued while a cue callback runs are part of the target's application.
            var provider = new SimpleSpatialProvider();
            var a = Combatant("a", Vector3.zero, provider);
            var b = Combatant("b", new Vector3(2, 0, 0), provider);
            var blast = Blast(4f, Affiliation.Any);
            blast.SetApplicationBlockedTags(new List<string> { "State.Shielded" });
            blast.Populate("Blast", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(-10f) },
                },
                null, null, new List<string> { "Cue.Hit" });
            var aura = Effect("Aura", DurationPolicy.Infinite, 0, null, new List<string> { "Cue.Aura" });
            a.Effects.OnCue += (tag, type, handle) =>
            {
                if (tag == "Cue.Aura" && type == CueNotifyType.Add) a.ApplyEffectInArea(blast, 1, a);
                else if (tag == "Cue.Hit") b.GrantTag("State.Shielded");
            };

            a.ApplyEffect(aura);

            Assert.That(Health(a), Is.EqualTo(90f));
            Assert.That(Health(b), Is.EqualTo(100f), "a's Hit cue handler shielded b before b's turn");
        }
    
        [Test]
        public void AreaApplication_FromATransactionDrain_DispatchesTheOwnersPublicCuesBeforeTheNextTarget()
        {
            // Review PR 124, P2: a public OnGameplayCue forward held by the owner's transaction is part of its application.
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var b = Combatant("b", new Vector3(2, 0, 0), provider);
            var burn = Effect("Burn", DurationPolicy.Infinite, 0, null, new List<string> { "Cue.Burn" });
            burn.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(4f), Affiliation = Affiliation.Any });
            burn.SetApplicationBlockedTags(new List<string> { "State.Shielded" });
            var def = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(def);
            def.Populate("Spell", new AbilityTagSet(), null, null, null);
            caster.GrantAbility(def);
            caster.OnGameplayCue += cue => { if (cue.CueTag == "Cue.Burn" && cue.Type == CueNotifyType.Add) b.GrantTag("State.Shielded"); };
            caster.OnActivationAttempt += (attempt, e) => { if (e == ActivationEvent.Pending) caster.ApplyEffectInArea(burn, 1, caster); };

            caster.BeginActivation("A", "Spell");

            Assert.That(caster.Effects.ActiveEffects.Any(x => x.Definition == burn), Is.True);
            Assert.That(b.Effects.ActiveEffects.Any(x => x.Definition == burn), Is.False, "caster's public cue handler shielded b before b's turn");
        }

        [Test]
        public void AreaApplication_FromABufferedAddCue_DoesNotLetItsRemoveOvertakeTheAdd()
        {
            // Review PR 124, P2: an Add delivered from the event buffer is in flight, so a nested Remove of its tag waits (§12.4).
            var provider = new SimpleSpatialProvider();
            var a = Combatant("a", Vector3.zero, provider);
            var trigger = Effect("Trigger", DurationPolicy.Infinite, 0, null, null);
            var aura = Effect("Aura", DurationPolicy.Infinite, 0, null, new List<string> { "Cue.Aura" });
            var zap = Effect("Zap", DurationPolicy.Infinite, 0, new List<string> { "State.Zapped" }, null);
            zap.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(1f), Affiliation = Affiliation.Any });
            ActiveGameplayEffect auraInstance = null;
            // Applied from an effect-event flush, the aura's Add joins the event buffer.
            a.Effects.OnEffectEvent += e => { if (e.Kind == EffectEventKind.Applied && e.EffectName == "Trigger") auraInstance = a.ApplyEffect(aura); };
            a.OwnedTags.OnTagChanged += (tag, present) => { if (present && tag == a.TagRegistry.Find("State.Zapped")) a.RemoveEffect(auraInstance.Handle); };
            var seen = new List<CueNotifyType>();
            a.Effects.OnCue += (tag, type, handle) => { if (tag == "Cue.Aura" && type == CueNotifyType.Add) a.ApplyEffectInArea(zap, 1, a); };
            a.Effects.OnCue += (tag, type, handle) => { if (tag == "Cue.Aura") seen.Add(type); };

            a.ApplyEffect(trigger);

            Assert.That(auraInstance, Is.Not.Null);
            Assert.That(seen, Is.EqualTo(new[] { CueNotifyType.Add, CueNotifyType.Remove }));
        }

        [Test]
        public void AreaApplication_FromAnAddCue_RemovingThatEffect_KeepsItsAppliedAndTagAddedFirst()
        {
            // Issue 126: per-target dispatch keeps the order of one effect's events and of one tag's changes, as for cues.
            var provider = new SimpleSpatialProvider();
            var a = Combatant("a", Vector3.zero, provider);
            var aura = Effect("Aura", DurationPolicy.Infinite, 0, new List<string> { "State.Aura" }, new List<string> { "Cue.Aura" });
            var purge = Effect("Purge", DurationPolicy.Instant, 0, null, null);
            purge.SetRemoveEffectsWithTags(new List<string> { "State.Aura" });
            purge.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(1f), Affiliation = Affiliation.Any });
            var log = new List<string>();
            a.Effects.OnEffectEvent += e => { if (e.EffectName == "Aura") log.Add(e.Kind.ToString()); };
            a.OwnedTags.OnTagChanged += (tag, present) => { if (tag == a.TagRegistry.Find("State.Aura")) log.Add(present ? "TagAdded" : "TagRemoved"); };
            a.Effects.OnCue += (tag, type, handle) => { if (tag == "Cue.Aura" && type == CueNotifyType.Add) a.ApplyEffectInArea(purge, 1, a); };

            a.ApplyEffect(aura);

            Assert.That(Has(a, "State.Aura"), Is.False);
            Assert.That(log.IndexOf("Applied"), Is.GreaterThanOrEqualTo(0));
            Assert.That(log.IndexOf("Applied"), Is.LessThan(log.IndexOf("Removed")), string.Join(",", log));
            Assert.That(log.IndexOf("TagAdded"), Is.GreaterThanOrEqualTo(0));
            Assert.That(log.IndexOf("TagAdded"), Is.LessThan(log.IndexOf("TagRemoved")), string.Join(",", log));
        }

        [Test]
        public void AreaApplication_FromAPublicAddCueInATransactionDrain_DoesNotLetItsRemoveOvertakeTheAdd()
        {
            // Review PR 124, P2: a public OnGameplayCue forward is in flight while its subscribers run (§12.4).
            var provider = new SimpleSpatialProvider();
            var a = Combatant("a", Vector3.zero, provider);
            var aura = Effect("Aura", DurationPolicy.Infinite, 0, null, new List<string> { "Cue.Aura" });
            var zap = Effect("Zap", DurationPolicy.Infinite, 0, new List<string> { "State.Zapped" }, null);
            zap.SetArea(new AreaDefinition { Enabled = true, Shape = AreaShape.Sphere, Radius = MagnitudeDefinition.Scalable(1f), Affiliation = Affiliation.Any });
            var def = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(def);
            def.Populate("Spell", new AbilityTagSet(), null, null, null);
            a.GrantAbility(def);
            ActiveGameplayEffect auraInstance = null;
            a.OnActivationAttempt += (attempt, e) => { if (e == ActivationEvent.Pending) auraInstance = a.ApplyEffect(aura); };
            a.OwnedTags.OnTagChanged += (tag, present) => { if (present && tag == a.TagRegistry.Find("State.Zapped")) a.RemoveEffect(auraInstance.Handle); };
            var seen = new List<CueNotifyType>();
            a.OnGameplayCue += cue => { if (cue.CueTag == "Cue.Aura" && cue.Type == CueNotifyType.Add) a.ApplyEffectInArea(zap, 1, a); };
            a.OnGameplayCue += cue => { if (cue.CueTag == "Cue.Aura") seen.Add(cue.Type); };

            a.BeginActivation("A", "Spell");

            Assert.That(auraInstance, Is.Not.Null);
            Assert.That(seen, Is.EqualTo(new[] { CueNotifyType.Add, CueNotifyType.Remove }));
        }

        [Test]
        public void AreaApplication_SkipsATargetWhoseAwakeNeverRanAndThatWasDestroyedDuringTheLoop()
        {
            // Review PR 124, P2: an uninitialized target destroyed by an earlier target's callback is skipped, not dereferenced.
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var a = Combatant("a", new Vector3(1, 0, 0), provider);
            var go = new GameObject("ghost");
            _spawned.Add(go);
            go.SetActive(false);
            go.transform.position = new Vector3(2, 0, 0);
            var ghost = go.AddComponent<UgasController>();
            provider.Register(ghost);
            var c = Combatant("c", new Vector3(3, 0, 0), provider);
            var blast = Blast(5f);
            a.Effects.OnEffectEvent += e => { if (go != null) Object.DestroyImmediate(go); };

            Assert.DoesNotThrow(() => caster.ApplyEffectInArea(blast, 1, caster));

            Assert.That(Health(a), Is.EqualTo(90f));
            Assert.That(Health(c), Is.EqualTo(90f));
        }

        [Test]
        public void AreaApplication_TopLevel_SubscriberThrows_RemainingTargetsAreStillApplied_ThenItRethrows()
        {
            // Review PR 124, P2: an inline dispatch failure is captured; every target is applied, then the first error is thrown.
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var a = Combatant("a", new Vector3(1, 0, 0), provider);
            var b = Combatant("b", new Vector3(2, 0, 0), provider);
            a.Effects.OnEffectEvent += e => throw new System.InvalidOperationException("boom");

            var ex = Assert.Throws<System.InvalidOperationException>(() => caster.ApplyEffectInArea(Blast(5f), 1, caster));

            Assert.That(ex.Message, Is.EqualTo("boom"));
            Assert.That(Health(a), Is.EqualTo(90f));
            Assert.That(Health(b), Is.EqualTo(90f), "the target after the failing one is still applied");
        }

        [Test]
        public void ApplyEffectInArea_TargetDestroyedByALaterTarget_IsNotReportedLive()
        {
            // Review PR 124, P2: a destroyed target keeps its records, so its instance must not be reported live.
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var a = Combatant("a", new Vector3(1, 0, 0), provider);
            var b = Combatant("b", new Vector3(2, 0, 0), provider);
            var mark = Blast(4f);
            mark.Populate("Mark", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), null, null, null);
            b.Effects.OnEffectEvent += e =>
            {
                if (e.EffectName == "Mark" && e.Kind == EffectEventKind.Applied && a != null) Object.DestroyImmediate(a.gameObject);
            };

            var result = caster.ApplyEffectInArea(mark, 1, caster);

            Assert.That(result.Targets.Count, Is.EqualTo(2));
            Assert.That(result.Targets[0].Instance, Is.Null, "a was destroyed");
            Assert.That(result.Targets[1].Instance, Is.Not.Null);
        }

        private sealed class NoOpExecution : IExecutionCalculation
        {
            public void Execute(ExecutionContext context) { }
        }

        // Runs GA_Nova: an area application of Nova (with an execution) to a and b, then Probe to the caster, both from
        // the activation's tasks. Returns the stream state Probe's instance holds: the activation stream's third seed.
        private ulong ProbeSeedAfterNova(bool destroySecondTarget)
        {
            _world = new UgasWorld();
            var provider = new SimpleSpatialProvider();
            var caster = Combatant("caster", Vector3.zero, provider);
            var a = Combatant("a", new Vector3(1, 0, 0), provider);
            var b = Combatant("b", new Vector3(2, 0, 0), provider);
            caster.RandomSeed = 7;
            foreach (var gc in new[] { caster, a, b }) gc.RegisterExecution("NoOp", new NoOpExecution());
            var nova = Blast(5f);
            nova.Populate("Nova", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), null, null, null);
            nova.SetExecutionClass("NoOp");
            var probe = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(probe);
            probe.Populate("Probe", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), null, null, null);
            probe.SetExecutionClass("NoOp");
            caster.RegisterEffect(nova);
            caster.RegisterEffect(probe);
            var ga = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            _spawned.Add(ga);
            ga.Populate("GA_Nova", default, new List<AbilityTaskDefinition>
            {
                new AbilityTaskDefinition { Type = "ApplyEffectToOwner", Params = new List<TaskParam> { new TaskParam { Key = "EffectClass", Value = "Nova" } } },
                new AbilityTaskDefinition { Type = "ApplyEffectToOwner", Params = new List<TaskParam> { new TaskParam { Key = "EffectClass", Value = "Probe" } } },
            }, null, null);
            caster.GrantAbility(ga);
            if (destroySecondTarget)
                a.Effects.OnEffectEvent += e => { if (e.EffectName == "Nova" && b != null) Object.DestroyImmediate(b.gameObject); };

            Assert.That(caster.TryActivateAbilityByName("GA_Nova"), Is.True);
            for (int i = 0; i < 3; i++) caster.Tick(0.016f);
            Assert.That(b == null, Is.EqualTo(destroySecondTarget));
            var applied = caster.Effects.ActiveEffects.Where(r => r.Definition.EffectName == "Probe").ToList();
            Assert.That(applied.Count, Is.EqualTo(1));
            Assert.That(applied[0].Stream.HasValue, Is.True);
            return applied[0].Stream.Value.State;
        }

        [Test]
        public void AreaApplicationFromAnActivation_TargetDestroyedBeforeItsTurn_StillDrawsItsSeed()
        {
            // Ruling PR 129 (2): a selected target destroyed before its turn still draws its seed from the activation stream
            // (§9.5, §4.3), so the activation's next application takes the same seed as if the target had lived.
            ulong kept = ProbeSeedAfterNova(false);
            ulong destroyed = ProbeSeedAfterNova(true);
            Assert.That(destroyed, Is.EqualTo(kept));
        }
}
}
