using System;
using System.Collections.Generic;
using System.Globalization;

namespace Jbltx.Ugas.Prediction
{
    /// <summary>
    /// A prediction identity (SPEC §13.4): the <c>Base</c> of one independent input and the <c>Sub</c> of one
    /// node in its same-frame group. Keys order numerically by Base, then Sub, so <c>2:0</c> precedes <c>10:0</c>.
    /// </summary>
    public readonly struct PredictionKey : IEquatable<PredictionKey>, IComparable<PredictionKey>
    {
        /// <summary>The largest Base a client may allocate (32-bit, starting at 1).</summary>
        public const long MaxBase = uint.MaxValue;

        /// <summary>The reserved NONE Sub; valid Subs are below it.</summary>
        public const int NoneSub = 65535;

        public readonly long Base;
        public readonly int Sub;

        public PredictionKey(long @base, int sub) { Base = @base; Sub = sub; }

        public bool Equals(PredictionKey other) => Base == other.Base && Sub == other.Sub;
        public override bool Equals(object obj) => obj is PredictionKey k && Equals(k);
        public override int GetHashCode() => (Base.GetHashCode() * 397) ^ Sub;

        public int CompareTo(PredictionKey other)
        {
            int c = Base.CompareTo(other.Base);
            return c != 0 ? c : Sub.CompareTo(other.Sub);
        }

        /// <summary>The <c>Base:Sub</c> label.</summary>
        public override string ToString()
            => Base.ToString(CultureInfo.InvariantCulture) + ":" + Sub.ToString(CultureInfo.InvariantCulture);
    }

    /// <summary>
    /// One node of a prediction group: the root (Sub 0, no parent) or a same-frame dependent whose parent
    /// has a lower Sub. <typeparamref name="TPayload"/> is what <see cref="IPredictedState{TState,TPayload}"/>
    /// applies; it takes part in request identity through <see cref="EqualityComparer{T}.Default"/>.
    /// </summary>
    public sealed class PredictionNode<TPayload>
    {
        public int Sub;
        /// <summary>The parent's Sub, or <c>null</c> for the root.</summary>
        public int? Parent;
        /// <summary>
        /// Treat as immutable once submitted: the client copies the request and its nodes but keeps the payload
        /// by reference, and replays it after authoritative updates. Use a value type or an immutable class;
        /// mutating a submitted reference payload makes replay diverge from what was predicted and sent.
        /// </summary>
        public TPayload Payload;
        /// <summary>Another GC this node presents on. Creates a presentation overlay only, never a mutation of it.</summary>
        public string Target;
        /// <summary>Suppresses the presentation overlay too.</summary>
        public bool AuthorityOnly;

        internal bool SameIdentity(PredictionNode<TPayload> other)
            => Sub == other.Sub && Parent == other.Parent
               && EqualityComparer<TPayload>.Default.Equals(Payload, other.Payload)
               && string.Equals(Target, other.Target, StringComparison.Ordinal)
               && AuthorityOnly == other.AuthorityOnly;
    }

    /// <summary>
    /// One independent input submitted to authority (§13.4). <see cref="Predictable"/> false stands for any
    /// failed eligibility check; <see cref="LocalFailure"/> and <see cref="LateNonPredictable"/> make prediction
    /// fail after partial work, which is unwound.
    /// </summary>
    public sealed class PredictionRequest<TPayload>
    {
        public long Base;
        public IReadOnlyList<PredictionNode<TPayload>> Nodes = Array.Empty<PredictionNode<TPayload>>();
        public bool Predictable = true;
        public bool LocalFailure;
        public bool LateNonPredictable;

        /// <summary>Retransmission test: same payload after defaults (an absent field equals its default).</summary>
        public bool SameIdentity(PredictionRequest<TPayload> other)
        {
            if (other == null || Base != other.Base || Predictable != other.Predictable || LocalFailure != other.LocalFailure
                || LateNonPredictable != other.LateNonPredictable || Nodes.Count != other.Nodes.Count) return false;
            for (int i = 0; i < Nodes.Count; i++)
                if (!Nodes[i].SameIdentity(other.Nodes[i])) return false;
            return true;
        }
    }

    /// <summary>The server's complete result for one Base: one flag per node, in Sub order.</summary>
    public readonly struct PredictionOutcome
    {
        public readonly long Base;
        public readonly IReadOnlyList<bool> Accepted;
        public PredictionOutcome(long @base, IReadOnlyList<bool> accepted) { Base = @base; Accepted = accepted; }
    }

    /// <summary>An authoritative update for the owning GC (§13.8.6).</summary>
    public sealed class PredictionUpdate<TState>
    {
        public long Revision;
        public TState State;
        public IReadOnlyList<PredictionOutcome> Outcomes = Array.Empty<PredictionOutcome>();
        /// <summary>The contiguous terminal watermark: every Base at or below it is resolved.</summary>
        public long ResolvedThrough;
        /// <summary>Bases whose execution <see cref="State"/> already represents. A Base never allocated is an unknown request; one at or below the watermark is ignored (§13.8.6).</summary>
        public IReadOnlyCollection<long> Included = Array.Empty<long>();
        /// <summary>The client frame <see cref="State"/> represents: recorded steps at or before it are not replayed. At most the client's frame (§13.8.6).</summary>
        public long CheckpointFrame;
        /// <summary>False when the replay suffix is unavailable.</summary>
        public bool CompleteHistory = true;
        /// <summary>Connection epoch, or <c>null</c> for the current one.</summary>
        public long? Epoch;
        /// <summary>Owning GC, or <c>null</c> for the current one.</summary>
        public string Owner;
    }

    /// <summary>What a <see cref="PredictionClient{TState,TPayload}"/> did, in order.</summary>
    public enum PredictionEventKind
    {
        /// <summary>An input applied speculatively (<see cref="PredictionEvent.Base"/>).</summary>
        Predict,
        /// <summary>A journalled input re-applied on an authoritative baseline.</summary>
        Replay,
        /// <summary>A node was skipped: parent not applied or state refused it (<see cref="PredictionEvent.Key"/>).</summary>
        Ineligible,
        /// <summary>Prediction failed after partial work and was rolled back.</summary>
        Unwind,
        /// <summary>The input was not predicted; authority decides alone.</summary>
        Authority,
        /// <summary>The input was handed to transport (exactly once per Base).</summary>
        Send,
        /// <summary>A recorded simulation step replayed (<see cref="PredictionEvent.Value"/> is its frame).</summary>
        ReplayStep,
        /// <summary>An authoritative update was accepted (<see cref="PredictionEvent.Value"/> is its revision).</summary>
        Update,
        /// <summary>The prediction window ran out; speculation was discarded.</summary>
        Expired,
        /// <summary>The replay suffix was unavailable; speculation was discarded until the next update.</summary>
        Resync,
        /// <summary>Local cancellation retired a group's presentation.</summary>
        Cancel,
        /// <summary>A new connection epoch freed every identity; speculation was discarded.</summary>
        Reconnect,
    }

    public readonly struct PredictionEvent
    {
        public readonly PredictionEventKind Kind;
        /// <summary>Base, frame or revision, depending on <see cref="Kind"/>.</summary>
        public readonly long Value;
        public readonly PredictionKey Key;

        public PredictionEvent(PredictionEventKind kind, long value, PredictionKey key = default)
        {
            Kind = kind; Value = value; Key = key;
        }

        public long Base => Value;
    }

    public enum PredictionError
    {
        RequestIdentityReused,
        InvalidBase,
        RequestBudgetExhausted,
        InvalidSubAllocation,
        InvalidParent,
        TimeBackwards,
        SimulationRequiresFrames,
        UnknownRequest,
        InvalidLimits,
        DecreasingWatermark,
        WatermarkExceedsAllocated,
        UnknownOrDuplicateOutcome,
        PartialOutcome,
        AcceptedDescendantOfRejectedParent,
        TerminalOutcomeChanged,
        WatermarkCrossedPending,
        /// <summary>The update's <c>CheckpointFrame</c> is above the client's frame (§13.8.6).</summary>
        CheckpointBeyondClientFrame,
        EpochUnchanged,
        EpochRetired,
    }

    /// <summary>A rejected prediction operation. The client is left unchanged, except that a rejected update forces resync.</summary>
    public sealed class PredictionException : Exception
    {
        public PredictionError Error { get; }
        public PredictionException(PredictionError error) : base(error.ToString()) { Error = error; }
    }
}
