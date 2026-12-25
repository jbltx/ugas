using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using NUnit.Framework;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Conformance for the §9.6 execution-calculation seam: an effect's <c>ExecutionClass</c> runs a
    /// registered <see cref="IExecutionCalculation"/> with source + target attributes and a
    /// deterministic RNG (§9 context.RNG), applying stateful/branching math a static modifier can't.
    /// </summary>
    [TestFixture]
    public class ExecutionCalculationTests
    {
        private readonly List<Object> _spawned = new List<Object>();

        [TearDown]
        public void TearDown()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        // damage = max(source.WeaponDamage - target.WeaponDamage, 0) — mitigation, no RNG.
        private sealed class MitigationExecution : IExecutionCalculation
        {
            public void Execute(ExecutionContext ctx)
            {
                float dmg = Mathf.Max(ctx.SourceAttribute("WeaponDamage") - ctx.TargetAttribute("WeaponDamage"), 0f);
                ctx.AddToTarget("Health", -dmg);
            }
        }

        // damage = a deterministic roll in [10, 20] from context.RNG.
        private sealed class RandomDamageExecution : IExecutionCalculation
        {
            public void Execute(ExecutionContext ctx) => ctx.AddToTarget("Health", -ctx.Rng.NextInt(10, 21));
        }

        private AttributeSetDefinition RpgSet()
        {
            var so = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(so);
            SpecEntityMapper.PopulateAttributeSet(so,
                (Jbltx.Ugas.Editor.Yaml.YamlMapping)Jbltx.Ugas.Editor.Yaml.YamlParser.Parse(SpecData.Read("rpg_attribute_set.yaml.txt")));
            return so;
        }

        private UgasController Combatant(string name, float maxHealth = 100f)
        {
            var go = new GameObject(name);
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            gc.RegisterAttributeSet(new RuntimeAttributeSet(RpgSet()));
            gc.FindAttribute("MaxHealth").BaseValue = maxHealth;
            gc.FindAttribute("Health").BaseValue = maxHealth;
            gc.RecalculateAttributes();
            return gc;
        }

        private GameplayEffectDefinition ExecEffect(string executionClass)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("GE_Exec", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>(), null, null, null);
            e.SetExecutionClass(executionClass);
            return e;
        }

        [Test]
        public void Execution_ReadsSourceAndTarget_AppliesMitigatedDamage()
        {
            var attacker = Combatant("Attacker");
            attacker.FindAttribute("WeaponDamage").BaseValue = 18f;
            attacker.RecalculateAttributes();

            var target = Combatant("Target");
            target.FindAttribute("WeaponDamage").BaseValue = 5f;
            target.RecalculateAttributes();
            target.RegisterExecution("ExecCalc_Mitigation", new MitigationExecution());

            target.ApplyEffect(ExecEffect("ExecCalc_Mitigation"), 1, attacker);

            Assert.That(target.GetBaseValue("Health"), Is.EqualTo(87f).Within(1e-4f), "100 - max(18 - 5, 0)");
        }

        [Test]
        public void Execution_Rng_IsDeterministicGivenSeed()
        {
            var caster = Combatant("Caster");

            var a = Combatant("A");
            a.RandomSeed = 42;
            a.RegisterExecution("ExecCalc_Rand", new RandomDamageExecution());

            var b = Combatant("B");
            b.RandomSeed = 42;
            b.RegisterExecution("ExecCalc_Rand", new RandomDamageExecution());

            a.ApplyEffect(ExecEffect("ExecCalc_Rand"), 1, caster);
            b.ApplyEffect(ExecEffect("ExecCalc_Rand"), 1, caster);

            Assert.That(a.GetBaseValue("Health"), Is.EqualTo(b.GetBaseValue("Health")), "same seed → identical roll");
            Assert.That(a.GetBaseValue("Health"), Is.InRange(80f, 90f), "100 - roll in [10,20]");
        }
    
        // A Roll: Health -= NextInt(1, 7), as the corpus's `Roll` (conformance/core README).
        private sealed class RollExecution : IExecutionCalculation
        {
            public void Execute(ExecutionContext ctx) => ctx.AddToTarget("Health", -ctx.Rng.NextInt(1, 7));
        }

        private GameplayEffectDefinition Hail(string executionClass)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(e);
            e.Populate("Hail", DurationPolicy.HasDuration, MagnitudeDefinition.Scalable(4f), new PeriodDefinition { Period = 1f },
                ExecutionPolicy.RunInParallel, 0, new List<ModifierDefinition>(), null, null, null);
            e.SetExecutionClass(executionClass);
            return e;
        }

        [Test]
        public void Application_TakesADerivedSeedFromTheControllerStream_AndItsInstanceKeepsTheStream()
        {
            // D01: Seed 42's first derived seed rolls 1, 1, 1, 6 at 1 to 4.
            var gc = Combatant("Target");
            gc.RandomSeed = 42;
            gc.RegisterExecution("Roll", new RollExecution());
            var a = gc.ApplyEffect(Hail("Roll"), 1);
            Assert.That(gc.ControllerStream.Draws, Is.EqualTo(2UL), "a derived seed is two raw words");
            Assert.That(gc.ControllerStream.State, Is.EqualTo(11128187739024068158UL));
            Assert.That(a.Stream.HasValue, Is.True);
            Assert.That(a.Stream.Value.State, Is.EqualTo(new Jbltx.Ugas.Prediction.UgasRandom(2429506107436103504UL, 0).State));
            // Checked half-way between executions: 1.5, 2.5, 3.5, then past the expiry at 4.
            float[] expected = { 99, 98, 97, 91 };
            gc.Tick(0.5f);
            for (int i = 0; i < expected.Length; i++)
            {
                gc.Tick(1f);
                Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(expected[i]), $"after {i + 1.5} s");
            }
        }

        [Test]
        public void RejectedApplication_HasStillDrawnItsSeed()
        {
            // D03: the seed is drawn before the tests of §9.1.
            var gc = Combatant("Target");
            gc.RandomSeed = 42;
            gc.RegisterExecution("Roll", new RollExecution());
            var hail = Hail("Roll");
            hail.SetApplicationBlockedTags(new List<string> { "State.Warded" });
            gc.GrantTag("State.Warded");
            Assert.That(gc.ApplyEffect(hail, 1), Is.Null);
            Assert.That(gc.ControllerStream.Draws, Is.EqualTo(2UL));
        }

        [Test]
        public void EffectWithoutExecution_DrawsNothing()
        {
            var gc = Combatant("Target");
            gc.RandomSeed = 42;
            gc.ApplyEffect(ExecEffect(null), 1);
            Assert.That(gc.ControllerStream.Draws, Is.EqualTo(0UL));
        }

        // Surge (D07): Add Health 50, then a result of -60, in one write clamped once.
        private sealed class MinusSixty : IExecutionCalculation
        {
            public void Execute(ExecutionContext ctx) => ctx.AddToTarget("Health", -60f);
        }

        [Test]
        public void Execution_WritesModifiersThenResults_InOneClampedWrite()
        {
            var gc = Combatant("Target");
            gc.RegisterExecution("MinusSixty", new MinusSixty());
            var surge = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            _spawned.Add(surge);
            surge.Populate("Surge", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition> { new ModifierDefinition { Attribute = "Health", Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(50f) } },
                null, null, null);
            surge.SetExecutionClass("MinusSixty");
            gc.ApplyEffect(surge, 1);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(90f), "100 + 50 - 60, clamped once (§9.5)");
        }

        [Test]
        public void Snapshot_SavesBothStreams_AndARestoreContinuesThem()
        {
            // S69: the save at 2.5 holds the controller stream after one derived seed and Hail's after two rolls.
            var gc = Combatant("Target");
            gc.RandomSeed = 42;
            gc.RegisterExecution("Roll", new RollExecution());
            gc.ApplyEffect(Hail("Roll"), 1);
            gc.Tick(2.5f);
            var snap = gc.CaptureSnapshot();
            Assert.That(snap.Stream.HasValue, Is.True);
            Assert.That(snap.Stream.Value.State, Is.EqualTo(11128187739024068158UL));
            Assert.That(snap.Stream.Value.Draws, Is.EqualTo(2UL));
            Assert.That(snap.ActiveEffects[0].Stream.Value.State, Is.EqualTo(6594675440590357916UL));
            Assert.That(snap.ActiveEffects[0].Stream.Value.Draws, Is.EqualTo(2UL));
            gc.Tick(1f);
            gc.RestoreSnapshot(snap);
            Assert.That(gc.ControllerStream.Draws, Is.EqualTo(2UL), "a restore draws no seed");
            gc.Tick(0.75f);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(97f));
            gc.Tick(1f);
            Assert.That(gc.GetBaseValue("Health"), Is.EqualTo(91f));
        }

        [Test]
        public void Restore_RefusesARecordThatSaysItHasAStreamButHoldsNone()
        {
            // Review PR 129, P2: HasStream true with a null Stream is inconsistent and refused before anything changes.
            var gc = Combatant("Target");
            gc.RandomSeed = 42;
            gc.RegisterExecution("Roll", new RollExecution());
            gc.ApplyEffect(Hail("Roll"), 1);
            gc.Tick(1.5f);
            var snap = gc.CaptureSnapshot();
            var r = snap.ActiveEffects[0];
            r.Stream = null;
            r.HasStream = true;
            snap.ActiveEffects[0] = r;
            var draws = gc.ControllerStream.Draws;
            var e = Assert.Throws<SnapshotRefusedException>(() => gc.RestoreSnapshot(snap));
            Assert.That(e.Reason, Is.EqualTo("content-mismatch"));
            Assert.That(gc.ControllerStream.Draws, Is.EqualTo(draws));
        }

        [Test]
        public void Restore_RefusesARecordWithoutItsStream_AndAStreamOfAnUnknownProfile()
        {
            var gc = Combatant("Target");
            gc.RandomSeed = 42;
            gc.RegisterExecution("Roll", new RollExecution());
            gc.ApplyEffect(Hail("Roll"), 1);
            gc.Tick(1.5f);
            var missing = gc.CaptureSnapshot();
            var r = missing.ActiveEffects[0];
            r.Stream = null;
            r.HasStream = false;
            missing.ActiveEffects[0] = r;
            var e1 = Assert.Throws<SnapshotRefusedException>(() => gc.RestoreSnapshot(missing));
            Assert.That(e1.Reason, Is.EqualTo("content-mismatch"));
            var unknown = gc.CaptureSnapshot();
            r = unknown.ActiveEffects[0];
            r.Stream = new Jbltx.Ugas.Prediction.StreamState("other-v9", 1, 1, 0);
            unknown.ActiveEffects[0] = r;
            var e2 = Assert.Throws<SnapshotRefusedException>(() => gc.RestoreSnapshot(unknown));
            Assert.That(e2.Reason, Is.EqualTo("unknown-reference"));
        }

        [Test]
        public void Restore_OfALegacyRecordWithoutAStream_GivesItOne_SoTheNextCaptureLoads()
        {
            // Review PR 129, P2: a record with no Stream and no HasStream (older or code-built) takes its stream at the
            // restore, so a capture before its first execution writes one and loads again.
            var gc = Combatant("Target");
            gc.RandomSeed = 42;
            gc.RegisterExecution("Roll", new RollExecution());
            gc.ApplyEffect(Hail("Roll"), 1);
            gc.Tick(0.5f);
            var legacy = gc.CaptureSnapshot();
            var r = legacy.ActiveEffects[0];
            r.Stream = null;
            r.HasStream = null;
            legacy.ActiveEffects[0] = r;
            gc.RestoreSnapshot(legacy);
            var again = gc.CaptureSnapshot();
            Assert.That(again.ActiveEffects[0].Stream.HasValue, Is.True);
            Assert.DoesNotThrow(() => gc.RestoreSnapshot(again));
        }
    }
}
