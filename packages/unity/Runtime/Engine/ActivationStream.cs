using Jbltx.Ugas.Prediction;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>
    /// The activation stream of one attempt that commits (§9.5 rule 3): the stream of its <c>PredictionKey</c>
    /// (<c>Seed</c>, <c>Sub</c>), or, for an attempt with none, of a derived seed its controller stream gave at the start
    /// of Commit, with Sub 0. Every application its Commit or its tasks make takes its seed from this stream, in the
    /// order they are made. It gives derived seeds and nothing else, and it ends with the attempt.
    /// </summary>
    public sealed class ActivationStream
    {
        private UgasRandom _stream;

        internal ActivationStream(UgasRandom stream) { _stream = stream; }

        /// <summary>The stream as it stands: a copy, so drawing from it changes nothing.</summary>
        public UgasRandom Stream => _stream;

        // A derived seed for one application (§9.5.1).
        internal ulong DrawSeed() => _stream.DeriveSeed();
    }

    /// <summary>
    /// A <c>PredictionKey</c>'s seed and stream selector (§9.5.1, §13.8.1) given to an activation: its activation stream
    /// is the stream of (<see cref="Seed"/>, <see cref="Sub"/>).
    /// </summary>
    public readonly struct ActivationSeed
    {
        /// <summary>The server-coordinated Seed.</summary>
        public readonly ulong Seed;

        /// <summary>The stream selector, 0 through <see cref="UgasRandom.MaxSub"/>.</summary>
        public readonly uint Sub;

        /// <exception cref="System.ArgumentOutOfRangeException"><paramref name="sub"/> is above <see cref="UgasRandom.MaxSub"/>.</exception>
        public ActivationSeed(ulong seed, uint sub = 0)
        {
            if (sub > UgasRandom.MaxSub) throw new System.ArgumentOutOfRangeException(nameof(sub), sub, "Sub ranges from 0 through 65534");
            Seed = seed;
            Sub = sub;
        }
    }
}
