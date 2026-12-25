using System;
using Jbltx.Ugas.Prediction;
using NUnit.Framework;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// <c>ugas-pcg32-v1</c> (SPEC §9.5.1). Expected values come from the spec text and the behaviour
    /// corpus (<c>conformance/behavior/R*.json</c>), not from this implementation.
    /// </summary>
    [TestFixture]
    public class UgasRandomTests
    {
        [Test]
        public void Seed42Sub54_FirstSixWords_MatchSpec()
        {
            var r = new UgasRandom(42, 54);
            uint[] expected = { 0xa15c02b7, 0x7b47f409, 0xba1d3330, 0x83d2f293, 0xbfa4784b, 0xcbed606e };
            foreach (uint w in expected) Assert.That(r.NextUInt32(), Is.EqualTo(w));
            Assert.That(r.Draws, Is.EqualTo(6UL));
        }

        [Test]
        public void MaxSeedMaxSub_StateAndIncrement_MatchCorpus()
        {
            // R6-state-encoding
            var r = new UgasRandom(ulong.MaxValue, 65534);
            Assert.That(r.State, Is.EqualTo(9733062152960738121UL));
            Assert.That(r.Increment, Is.EqualTo(131069UL));
            Assert.That(r.Draws, Is.EqualTo(0UL));
            Assert.That(r.NextUInt32(), Is.EqualTo(909107805u));
            Assert.That(r.State, Is.EqualTo(8010317392769895122UL));
            Assert.That(r.NextFloat(), Is.EqualTo(0.9413934946060181f));
            Assert.That(r.State, Is.EqualTo(9108024793014457575UL));
        }

        [Test]
        public void ZeroSeedZeroSub_IsAValidStream()
        {
            // R6-zero-seed-state
            var r = new UgasRandom(0, 0);
            Assert.That(r.Increment, Is.EqualTo(1UL));
            Assert.That(r.State, Is.EqualTo(6364136223846793006UL));
            Assert.That(r.NextUInt32(), Is.EqualTo(3837872008u));
            Assert.That(r.NextFloat(), Is.EqualTo(0.21723014116287231f));
            Assert.That(r.State, Is.EqualTo(14678909342070756876UL));
        }

        [Test]
        public void FloatAndInt_ShareOneCursor()
        {
            // R1-float-and-integer
            var r = new UgasRandom(42, 54);
            Assert.That(r.NextFloat(), Is.EqualTo(0.6303101778030396f));
            Assert.That(r.NextFloat(), Is.EqualTo(0.4815666675567627f));
            Assert.That(r.NextInt(0, 10), Is.EqualTo(4));
            Assert.That(r.Draws, Is.EqualTo(3UL));
        }

        [Test]
        public void NextInt_RejectsBelowThreshold_AndCountsTheRejectedWord()
        {
            // R5-integer-rejection: span 2^31 + 1, the second word is below 2^32 mod span.
            var r = new UgasRandom(42, 54);
            r.NextUInt32();
            Assert.That(r.NextInt(-1, 1L << 31), Is.EqualTo(974992174));
            Assert.That(r.Draws, Is.EqualTo(3UL));
        }

        [Test]
        public void NextInt_AcceptsWordEqualToThreshold()
        {
            // R5-threshold-equality
            var r = new UgasRandom(42, 54);
            Assert.That(r.NextInt(int.MinValue, 747483648), Is.EqualTo(559678135));
            Assert.That(r.NextInt(int.MinValue, 79170551), Is.EqualTo(-79170551));
            Assert.That(r.Draws, Is.EqualTo(2UL));
        }

        [TestCase(-2147483649L, 0L)]
        [TestCase(0L, 2147483649L)]
        [TestCase(6L, 5L)]
        [TestCase(0L, 0L)]
        public void NextInt_InvalidRange_ThrowsWithoutDrawing(long min, long max)
        {
            var r = new UgasRandom(42, 54);
            ulong state = r.State;
            Assert.Throws<ArgumentOutOfRangeException>(() => r.NextInt(min, max));
            Assert.That(r.Draws, Is.EqualTo(0UL));
            Assert.That(r.State, Is.EqualTo(state));
        }

        [Test]
        public void NextInt_FullSignedSpan_IsValid()
        {
            var r = new UgasRandom(42, 54);
            Assert.That(r.NextInt(int.MinValue, 1L << 31), Is.EqualTo(559678135), "min + word: 0xa15c02b7 - 2^31");
        }

        [Test]
        public void TryNextInt_BudgetExhausted_FailsInsteadOfBiasing()
        {
            var r = new UgasRandom(42, 54);
            r.NextUInt32();
            // The next word is rejected for this span; with a budget of one there is no second try.
            Assert.That(r.TryNextInt(-1, 1L << 31, out _, workBudget: 1), Is.False);
            Assert.That(r.Draws, Is.EqualTo(2UL));
        }

        [Test]
        public void FromState_RestoresTheCursor()
        {
            var r = new UgasRandom(42, 54);
            r.NextUInt32();
            var saved = UgasRandom.FromState(r.State, r.Increment, r.Draws);
            uint next = r.NextUInt32();
            Assert.That(saved.NextUInt32(), Is.EqualTo(next));
            Assert.That(saved.Draws, Is.EqualTo(2UL));
            Assert.Throws<ArgumentException>(() => UgasRandom.FromState(1, 2, 0));
        }

        [Test]
        public void DerivedSeed_MatchesSpecVectors()
        {
            // §9.5.1: two raw words, high then low; both count as draws of the parent.
            var parent = new UgasRandom(42, 54);
            Assert.That(parent.DeriveSeed(), Is.EqualTo(11627171325034361865UL));
            Assert.That(parent.Draws, Is.EqualTo(2UL));
            var child = new UgasRandom(11627171325034361865UL, 0);
            Assert.That(child.State, Is.EqualTo(17821600792126741443UL));
            Assert.That(child.NextUInt32(), Is.EqualTo(0xa99b55cfu));
            Assert.That(child.NextUInt32(), Is.EqualTo(0xc0f40d60u));
        }

        [Test]
        public void DerivedSeeds_OfSeed42Sub0_MatchCorpus()
        {
            // conformance/core D01: the controller stream of Seed 42 gives these derived seeds in order.
            var controller = new UgasRandom(42, 0);
            Assert.That(controller.DeriveSeed(), Is.EqualTo(2429506107436103504UL));
            Assert.That(controller.DeriveSeed(), Is.EqualTo(10757034340091904653UL));
            Assert.That(controller.DeriveSeed(), Is.EqualTo(17295817399450435711UL));
            Assert.That(controller.DeriveSeed(), Is.EqualTo(13026026207152220626UL));
            Assert.That(controller.Draws, Is.EqualTo(8UL));
        }

        [Test]
        public void StreamState_RoundTripsAndRefusesBadInput()
        {
            var r = new UgasRandom(42, 0);
            r.DeriveSeed();
            var saved = StreamState.Of(r);
            Assert.That(saved.Profile, Is.EqualTo(UgasRandom.Profile));
            Assert.That(saved.State, Is.EqualTo(11128187739024068158UL));
            Assert.That(saved.Increment, Is.EqualTo(1UL));
            Assert.That(saved.Draws, Is.EqualTo(2UL));
            var back = saved.ToStream();
            Assert.That(back.NextUInt32(), Is.EqualTo(r.NextUInt32()));
            Assert.That(new StreamState("other-v9", 1, 1, 0).IsKnownProfile, Is.False);
            Assert.Throws<ArgumentException>(() => new StreamState(UgasRandom.Profile, 1, 2, 0).ToStream());
        }

        [Test]
        public void ControllerStream_IsTheStreamOfItsSeedAndSub0()
        {
            // §9.5 rule 3: each GC holds the stream of its Seed and Sub 0; giving a Seed starts it again.
            var go = new UnityEngine.GameObject("rng");
            try
            {
                var gc = go.AddComponent<Jbltx.Ugas.Runtime.UgasController>();
                Assert.That(gc.HasSeed, Is.False);
                Assert.That(gc.ControllerStream.State, Is.EqualTo(new UgasRandom(0, 0).State), "the runtime picks Seed 0");
                gc.RandomSeed = 42;
                Assert.That(gc.HasSeed, Is.True);
                Assert.That(gc.ControllerStream.State, Is.EqualTo(new UgasRandom(42, 0).State));
                Assert.That(gc.ControllerStream.Draws, Is.EqualTo(0UL));
            }
            finally { UnityEngine.Object.DestroyImmediate(go); }
        }

        [Test]
        public void SubAboveMax_Throws()
        {
            Assert.Throws<ArgumentOutOfRangeException>(() => new UgasRandom(42, 65535));
        }

        [Test]
        public void ChildStream_Sub55_MatchesCorpus()
        {
            // R3-child-stream
            var r = new UgasRandom(42, 55);
            Assert.That(r.NextUInt32(), Is.EqualTo(2916272015u));
            Assert.That(r.NextUInt32(), Is.EqualTo(861791403u));
        }

        [Test]
        public void Chance_BoundsDrawNothing()
        {
            var r = new UgasRandom(1);
            Assert.That(r.Chance(0f), Is.False);
            Assert.That(r.Chance(1f), Is.True);
            Assert.That(r.Draws, Is.EqualTo(0UL));
        }
    }
}
