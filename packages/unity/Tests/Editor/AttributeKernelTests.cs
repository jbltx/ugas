using System;
using Jbltx.Ugas.Kernel;
using NUnit.Framework;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Conformance for the shared SPEC §5 aggregation kernel — the math both the managed runtime and
    /// the DOTS jobs call. Includes the worked Barbarian example (WeaponDamage = 10 × 1.50 × 1.20 = 18).
    /// </summary>
    [TestFixture]
    public class AttributeKernelTests
    {
        private static float Agg(float baseValue, ModifierSample[] mods, int channels,
            bool hasMin = false, float min = 0, bool hasMax = false, float max = 0)
        {
            Span<float> scratch = channels > 0 ? new float[channels] : Span<float>.Empty;
            return AttributeKernel.Aggregate(baseValue, mods, scratch, hasMin, min, hasMax, max);
        }

        [Test]
        public void WorkedExample_WeaponDamageIs18()
        {
            var mods = new[]
            {
                new ModifierSample(ModifierOp.Multiply, 1.50f, 0), // MainStat: 0.01*50 + 1
                new ModifierSample(ModifierOp.Multiply, 1.20f, 1), // DamageBonuses: +20%
            };
            Assert.That(Agg(10f, mods, 2), Is.EqualTo(18f).Within(1e-4f));
        }

        [Test]
        public void SameChannelMultipliesSum()
        {
            var mods = new[]
            {
                new ModifierSample(ModifierOp.Multiply, 1.20f, 0),
                new ModifierSample(ModifierOp.Multiply, 1.20f, 0),
            };
            Assert.That(Agg(100f, mods, 1), Is.EqualTo(140f).Within(1e-4f));
        }

        [Test]
        public void DifferentChannelsMultiply()
        {
            var mods = new[]
            {
                new ModifierSample(ModifierOp.Multiply, 1.40f, 0),
                new ModifierSample(ModifierOp.Multiply, 1.30f, 1),
            };
            Assert.That(Agg(100f, mods, 2), Is.EqualTo(182f).Within(1e-4f));
        }

        [Test]
        public void UnchanneledMultipliesAreIsolatedSingletons()
        {
            var mods = new[]
            {
                new ModifierSample(ModifierOp.Multiply, 1.20f, ModifierSample.NoChannel),
                new ModifierSample(ModifierOp.Multiply, 1.20f, ModifierSample.NoChannel),
            };
            Assert.That(Agg(100f, mods, 0), Is.EqualTo(144f).Within(1e-4f));
        }

        [Test]
        public void PipelineOrder_AddThenMultiplyThenAddPost()
        {
            var mods = new[]
            {
                new ModifierSample(ModifierOp.Add, 5f),
                new ModifierSample(ModifierOp.Multiply, 2.0f, 0),
                new ModifierSample(ModifierOp.AddPost, 3f),
            };
            Assert.That(Agg(10f, mods, 1), Is.EqualTo(33f).Within(1e-4f));
        }

        // §5.3 (draft.34): a channel's factor is 1 + Σ(f − 1); a channel of one modifier is f exactly. With f = 1e-8,
        // 1 + (f − 1) rounds to 0 in single precision, so only the exact rule gives 1e-6.
        [Test]
        public void SingleModifierChannel_IsItsFactorExactly()
        {
            var mods = new[] { new ModifierSample(ModifierOp.Multiply, 1e-8f, 0) };
            Assert.That(Agg(100f, mods, 1), Is.EqualTo(100f * 1e-8f));
        }

        // §5.3: modifiers in one channel add their bonuses (f − 1); channels multiply; no channel is f.
        [Test]
        public void ChannelRule_BonusesAddWithinAndFactorsMultiplyAcross()
        {
            var mods = new[]
            {
                new ModifierSample(ModifierOp.Multiply, 1.10f, 0),
                new ModifierSample(ModifierOp.Multiply, 1.15f, 0),
                new ModifierSample(ModifierOp.Multiply, 1.50f, 1),
                new ModifierSample(ModifierOp.Multiply, 2.00f, ModifierSample.NoChannel),
                new ModifierSample(ModifierOp.Add, 20f),
                new ModifierSample(ModifierOp.Add, 10f),
            };
            Assert.That(Agg(100f, mods, 2), Is.EqualTo(487.5f).Within(1e-3f)); // the §5.3 worked example
        }

        // §5.3: factors below 1 in one channel add their penalties: 0.75 and 0.5 give 1 − 0.25 − 0.5 = 0.25.
        [Test]
        public void ChannelRule_PenaltiesAdd()
        {
            var mods = new[]
            {
                new ModifierSample(ModifierOp.Multiply, 0.75f, 0),
                new ModifierSample(ModifierOp.Multiply, 0.5f, 0),
            };
            Assert.That(Agg(100f, mods, 1), Is.EqualTo(25f).Within(1e-4f));
        }

        // A Multiply of 1 changes nothing and one of 0 zeroes the value, in a channel or not.
        [TestCase(1f, ModifierSample.NoChannel, 100f)]
        [TestCase(1f, 0, 100f)]
        [TestCase(0f, ModifierSample.NoChannel, 0f)]
        [TestCase(0f, 0, 0f)]
        public void FactorOneIsIdentity_FactorZeroZeroes(float factor, int channel, float expected)
        {
            var mods = new[] { new ModifierSample(ModifierOp.Multiply, factor, channel) };
            Assert.That(Agg(100f, mods, 1), Is.EqualTo(expected));
        }

        // An unused scratch slot contributes nothing.
        [Test]
        public void UnusedChannelSlot_ContributesNothing()
        {
            var mods = new[] { new ModifierSample(ModifierOp.Multiply, 1.5f, 1) };
            Assert.That(Agg(100f, mods, 3), Is.EqualTo(150f).Within(1e-4f));
        }

        [Test]
        public void Override_HighestPriorityWins()
        {
            var mods = new[]
            {
                new ModifierSample(ModifierOp.Override, 10f, ModifierSample.NoChannel, 0, 1),
                new ModifierSample(ModifierOp.Override, 99f, ModifierSample.NoChannel, 100, 2),
                new ModifierSample(ModifierOp.Override, 5f, ModifierSample.NoChannel, -10, 3),
            };
            Assert.That(Agg(100f, mods, 0), Is.EqualTo(99f).Within(1e-4f));
        }

        [Test]
        public void Override_LastAppliedWinsOnTie()
        {
            var mods = new[]
            {
                new ModifierSample(ModifierOp.Override, 10f, ModifierSample.NoChannel, 5, 1),
                new ModifierSample(ModifierOp.Override, 20f, ModifierSample.NoChannel, 5, 2),
            };
            Assert.That(Agg(100f, mods, 0), Is.EqualTo(20f).Within(1e-4f));
        }

        [Test]
        public void ClampAppliedLast()
        {
            var mods = new[] { new ModifierSample(ModifierOp.Add, 1000f) };
            Assert.That(Agg(100f, mods, 0, hasMin: true, min: 0f, hasMax: true, max: 150f), Is.EqualTo(150f));
        }

        // §5.4: max(Min, min(Max, value)). A resolved Min above a resolved Max wins (scenario B05).
        [TestCase(30f, 60f, 50f, 60f)]
        [TestCase(70f, 60f, 50f, 60f)]
        [TestCase(40f, 10f, 50f, 40f)]
        [TestCase(-5f, 10f, 50f, 10f)]
        [TestCase(90f, 10f, 50f, 50f)]
        public void Clamp_MinWinsOverMax(float value, float min, float max, float expected)
        {
            Assert.That(AttributeKernel.Clamp(value, true, min, true, max), Is.EqualTo(expected));
            Assert.That(Agg(value, Array.Empty<ModifierSample>(), 0, hasMin: true, min: min, hasMax: true, max: max), Is.EqualTo(expected));
        }
    }
}
