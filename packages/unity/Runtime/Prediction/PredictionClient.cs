using System;
using System.Collections.Generic;

namespace Jbltx.Ugas.Prediction
{
    /// <summary>
    /// The predicted gameplay state of one owning GC, as a <see cref="PredictionClient{TState,TPayload}"/>
    /// sees it: something it can copy, apply nodes to, and advance in simulated time.
    /// </summary>
    public interface IPredictedState<TState, in TPayload> where TState : class
    {
        /// <summary>An independent copy (checkpoint, unwind, authoritative baseline).</summary>
        TState Clone();

        /// <summary>
        /// Applies one node under <paramref name="key"/> when the state can afford it; returns false and
        /// changes nothing otherwise.
        /// </summary>
        bool TryApply(PredictionKey key, TPayload payload);

        /// <summary>Advances simulated time (periodic effects) by <paramref name="milliseconds"/>.</summary>
        void Tick(long milliseconds);

        /// <summary>
        /// Ends the activation of the node applied under <paramref name="key"/> after a local cancel (§13.4, §8.6):
        /// removes the tag that node owns and keeps its cost and cooldown. No-op when the state holds none.
        /// </summary>
        void EndActivation(PredictionKey key) { }

        /// <summary>True while this state still holds the node under <paramref name="key"/> active (owns its tag).</summary>
        bool HoldsActivation(PredictionKey key) => false;
    }

    /// <summary>Limits of one <see cref="PredictionClient{TState,TPayload}"/> (§13.8.1, §13.8.2). All must be positive.</summary>
    public sealed class PredictionLimits
    {
        /// <summary>Prediction window in local monotonic milliseconds.</summary>
        public long MaxMillis = 250;
        /// <summary>Prediction window in simulated frames.</summary>
        public long MaxFrames = 16;
        /// <summary>Speculative nodes per simulated frame.</summary>
        public int MaxActions = 8;
        /// <summary>Identities held from submit until the watermark passes their Base.</summary>
        public int MaxRequests = 64;
    }

    /// <summary>
    /// The owning client of one GC in one connection epoch (SPEC §13.4, §13.5, §13.8): allocates and checks
    /// prediction identities, predicts what it can and submits every input to authority exactly once,
    /// journals speculative work per simulated frame, and replays it on each accepted authoritative update.
    /// </summary>
    /// <remarks>
    /// Transport-agnostic and single-threaded: <see cref="Sent"/> hands inputs to the caller, and time is
    /// injected through <see cref="Advance"/>. Every rejected operation throws
    /// <see cref="PredictionException"/> and leaves the client unchanged, except an invalid authoritative
    /// update, which also forces resynchronisation (§13.8.6).
    /// </remarks>
    public sealed class PredictionClient<TState, TPayload> where TState : class, IPredictedState<TState, TPayload>
    {
        private sealed class PendingRequest
        {
            public PredictionRequest<TPayload> Request;
            public long Time, Frame;
        }

        private sealed class JournalAction
        {
            public PredictionRequest<TPayload> Request; // null for a simulation step
            public List<int> Subs;
            public long Milliseconds;
            public long SinceTime, SinceFrame;
        }

        private sealed class JournalRecord
        {
            public long Time, Frame;
            public readonly List<JournalAction> Actions = new List<JournalAction>();
        }

        private readonly PredictionLimits _limits;
        private readonly SortedDictionary<long, PendingRequest> _requests = new SortedDictionary<long, PendingRequest>();
        private readonly Dictionary<long, bool[]> _terminal = new Dictionary<long, bool[]>();
        private List<JournalRecord> _journal = new List<JournalRecord>();
        private readonly SortedSet<PredictionKey> _overlays = new SortedSet<PredictionKey>();
        private readonly HashSet<long> _retiredEpochs = new HashSet<long>();
        private readonly HashSet<PredictionKey> _cancelled = new HashSet<PredictionKey>(); // locally cancelled nodes
        private TState _baseline;
        private int _frameActions;

        public PredictionClient(TState initial, PredictionLimits limits = null, long epoch = 1, string owner = null)
        {
            if (initial == null) throw new ArgumentNullException(nameof(initial));
            _limits = limits ?? new PredictionLimits();
            if (_limits.MaxMillis <= 0 || _limits.MaxFrames <= 0 || _limits.MaxActions <= 0 || _limits.MaxRequests <= 0)
                throw new PredictionException(PredictionError.InvalidLimits);
            _baseline = initial.Clone();
            State = initial.Clone();
            Epoch = epoch;
            Owner = owner;
        }

        /// <summary>Every client step in order: predictions, replays, sends, updates, discards.</summary>
        public event Action<PredictionEvent> Event;

        /// <summary>Raised once per newly allocated input, after any prediction. Retransmissions are the caller's.</summary>
        public event Action<PredictionRequest<TPayload>> Sent;

        /// <summary>The predicted state: the last authoritative baseline plus replayed speculation.</summary>
        public TState State { get; private set; }

        public long Now { get; private set; }
        public long Frame { get; private set; }
        public long Epoch { get; private set; }
        public string Owner { get; private set; }
        public long Revision { get; private set; }
        /// <summary>Contiguous terminal watermark: Bases at or below it are retired.</summary>
        public long Watermark { get; private set; }
        /// <summary>False while awaiting authority after a discard: nothing is predicted.</summary>
        public bool Ready { get; private set; } = true;
        /// <summary>The next Base <see cref="Submit"/> accepts.</summary>
        public long NextBase { get; private set; } = 1;

        /// <summary>Presentation overlays on other GCs, in Base then Sub order.</summary>
        public IEnumerable<PredictionKey> Overlays => _overlays;

        /// <summary>Held identities without a terminal outcome, ascending.</summary>
        public IEnumerable<long> Pending
        {
            get { foreach (var b in _requests.Keys) if (!_terminal.ContainsKey(b)) yield return b; }
        }

        /// <summary>Bases of journalled speculative inputs, in record order.</summary>
        public IEnumerable<long> JournalBases
        {
            get
            {
                foreach (var r in _journal)
                    foreach (var a in r.Actions)
                        if (a.Request != null) yield return a.Request.Base;
            }
        }

        /// <summary>Simulated frames held for replay.</summary>
        public int HistoryFrames => _journal.Count;

        /// <summary>
        /// Submits one independent input (§13.4). A Base at or below the watermark is retired and ignored;
        /// a known Base with the same identity is a retransmission and changes nothing. Otherwise the Base
        /// must be <see cref="NextBase"/>, the request budget must have room, and the group must be shaped as
        /// a root at Sub 0 followed by dependents in increasing Sub order whose parents come before them.
        /// </summary>
        public void Submit(PredictionRequest<TPayload> request)
        {
            if (request == null) throw new ArgumentNullException(nameof(request));
            long b = request.Base;
            if (b <= Watermark) return;
            if (_requests.TryGetValue(b, out var known))
            {
                if (!known.Request.SameIdentity(request)) throw new PredictionException(PredictionError.RequestIdentityReused);
                return;
            }
            if (b != NextBase || b > PredictionKey.MaxBase) throw new PredictionException(PredictionError.InvalidBase);
            if (_requests.Count >= _limits.MaxRequests) throw new PredictionException(PredictionError.RequestBudgetExhausted);
            CheckShape(request.Nodes);

            NextBase++;
            var copy = Copy(request);
            _requests[b] = new PendingRequest { Request = copy, Time = Now, Frame = Frame };
            Predict(copy);
            Emit(PredictionEventKind.Send, b);
            Sent?.Invoke(Copy(copy)); // subscribers get their own copy, never the retained request
        }

        /// <summary>
        /// Advances local monotonic time by <paramref name="milliseconds"/> over <paramref name="frames"/>
        /// simulated steps that simulate <paramref name="simulationMs"/> of game time (defaults to the wall
        /// time). Totals split so step i ends at floor(total * i / frames). With no frames only the clock moves
        /// and expiry is checked; per-frame action capacity is not reset.
        /// </summary>
        public void Advance(long milliseconds, long frames = 1, long? simulationMs = null)
        {
            if (milliseconds < 0 || frames < 0) throw new PredictionException(PredictionError.TimeBackwards);
            if (frames == 0 && simulationMs.HasValue && simulationMs.Value != 0)
                throw new PredictionException(PredictionError.SimulationRequiresFrames);
            if (simulationMs.HasValue && simulationMs.Value < 0) throw new PredictionException(PredictionError.TimeBackwards);
            if (frames == 0)
            {
                Now += milliseconds;
                if (_journal.Count > 0 && Expired(0, 0)) Discard(PredictionEventKind.Expired);
                return;
            }
            long simulation = simulationMs ?? milliseconds;
            for (long i = 0; i < frames; i++)
            {
                long wall = Share(milliseconds, frames, i), delta = Share(simulation, frames, i);
                long sinceTime = Now, sinceFrame = Frame;
                Now += wall;
                Frame++;
                _frameActions = 0;
                if (!Ready) continue; // awaiting authority: nothing is simulated ahead of the baseline
                if (Expired(sinceTime, sinceFrame)) { Discard(PredictionEventKind.Expired); continue; }
                State.Tick(delta);
                Record(new JournalAction { Milliseconds = delta, SinceTime = sinceTime, SinceFrame = sinceFrame });
            }
        }

        /// <summary>Authority received <paramref name="base"/>. Resolves nothing and frees nothing.</summary>
        public void Receipt(long @base)
        {
            if (!_requests.ContainsKey(@base)) throw new PredictionException(PredictionError.UnknownRequest);
        }

        /// <summary>
        /// Local cancellation (§13.4): ends the group's local activation. Its nodes lose their owned tags and
        /// presentation now, on every replay, and in later authoritative states, until the request is past the
        /// watermark and a state no longer holds it active. Cost and cooldown stay; authority still decides the outcome.
        /// </summary>
        public void Cancel(long @base)
        {
            if (!_requests.TryGetValue(@base, out var pending)) return;
            foreach (var n in pending.Request.Nodes)
            {
                var key = new PredictionKey(@base, n.Sub);
                _cancelled.Add(key);
                _overlays.Remove(key);
                State.EndActivation(key);
            }
            Emit(PredictionEventKind.Cancel, @base);
        }

        /// <summary>
        /// Applies an authoritative update (§13.8.6): ignored, unvalidated, when the epoch or owner differs or the
        /// revision is not newer. An invalid update discards speculation (resync) and throws. Otherwise the state becomes the new baseline, outcomes are recorded, identities at or below
        /// the watermark retire, and the journal suffix after the checkpoint replays on top, minus inputs the state
        /// already incorporates.
        /// </summary>
        public void ApplyUpdate(PredictionUpdate<TState> update)
        {
            if (update == null) throw new ArgumentNullException(nameof(update));
            if ((update.Epoch.HasValue && update.Epoch.Value != Epoch)
                || (update.Owner != null && update.Owner != Owner)
                || update.Revision <= Revision) return;

            var resolved = Validate(update);
            Revision = update.Revision;
            Watermark = update.ResolvedThrough;
            _baseline = update.State.Clone();
            var incorporated = new HashSet<long>(update.Included ?? Array.Empty<long>());
            foreach (var kv in resolved)
            {
                incorporated.Add(kv.Key);
                _terminal[kv.Key] = kv.Value;
            }
            var retire = new List<long>();
            foreach (var b in _requests.Keys) if (b <= Watermark) retire.Add(b);
            foreach (var b in retire)
            {
                _requests.Remove(b);
                _terminal.Remove(b);
            }
            // A cancel record is kept until its request is past the watermark and the state no longer holds the
            // attempt active; until then the attempt is ended again locally.
            _cancelled.RemoveWhere(k => k.Base <= Watermark && !update.State.HoldsActivation(k));
            ShowBaseline();
            if (!update.CompleteHistory)
            {
                Discard(PredictionEventKind.Resync);
                return;
            }
            Ready = true;

            var replayed = new List<JournalRecord>();
            foreach (var record in _journal)
            {
                var kept = new JournalRecord { Time = record.Time, Frame = record.Frame };
                foreach (var action in record.Actions)
                {
                    if (action.Request != null)
                    {
                        if (incorporated.Contains(action.Request.Base)) continue;
                        var subs = Apply(action.Request, true, action.Subs);
                        if (subs.Count > 0)
                            kept.Actions.Add(new JournalAction { Request = action.Request, Subs = subs, SinceTime = action.SinceTime, SinceFrame = action.SinceFrame });
                    }
                    else if (record.Frame > update.CheckpointFrame)
                    {
                        State.Tick(action.Milliseconds);
                        Emit(PredictionEventKind.ReplayStep, record.Frame);
                        kept.Actions.Add(action);
                    }
                }
                if (kept.Actions.Count > 0) replayed.Add(kept);
            }
            _journal = replayed;
            Emit(PredictionEventKind.Update, Revision);
        }

        /// <summary>
        /// Starts connection epoch <paramref name="epoch"/> (§13.8.4): every held identity, outcome and
        /// presentation retirement is freed, revision, watermark and Base allocation restart, and speculation is
        /// discarded until the first update of the new epoch. The owner is kept unless <paramref name="owner"/> is given.
        /// </summary>
        public void Reconnect(long epoch, string owner = null)
        {
            if (epoch == Epoch) throw new PredictionException(PredictionError.EpochUnchanged);
            if (_retiredEpochs.Contains(epoch)) throw new PredictionException(PredictionError.EpochRetired);
            _retiredEpochs.Add(Epoch);
            Epoch = epoch;
            if (owner != null) Owner = owner;
            _requests.Clear();
            _terminal.Clear();
            _cancelled.Clear();
            Revision = Watermark = 0;
            NextBase = 1;
            Discard(PredictionEventKind.Reconnect);
        }

        private Dictionary<long, bool[]> Validate(PredictionUpdate<TState> update)
        {
            try
            {
                if (update.ResolvedThrough < Watermark) throw new PredictionException(PredictionError.DecreasingWatermark);
                if (update.ResolvedThrough >= NextBase) throw new PredictionException(PredictionError.WatermarkExceedsAllocated);
                var resolved = new Dictionary<long, bool[]>();
                foreach (var group in update.Outcomes)
                {
                    if (group.Base <= Watermark) continue; // retired: ignored whatever its result (§13.8.6)
                    if (resolved.ContainsKey(group.Base) || !_requests.TryGetValue(group.Base, out var pending))
                        throw new PredictionException(PredictionError.UnknownOrDuplicateOutcome);
                    var nodes = pending.Request.Nodes;
                    var flags = group.Accepted ?? Array.Empty<bool>();
                    if (flags.Count != nodes.Count) throw new PredictionException(PredictionError.PartialOutcome);
                    var accepted = new bool[flags.Count];
                    for (int i = 0; i < accepted.Length; i++)
                    {
                        accepted[i] = flags[i];
                        var parent = nodes[i].Parent;
                        if (accepted[i] && parent.HasValue && !flags[parent.Value])
                            throw new PredictionException(PredictionError.AcceptedDescendantOfRejectedParent);
                    }
                    if (_terminal.TryGetValue(group.Base, out var known) && !SameFlags(known, accepted))
                        throw new PredictionException(PredictionError.TerminalOutcomeChanged);
                    resolved[group.Base] = accepted;
                }
                foreach (var b in _requests.Keys)
                    if (b <= update.ResolvedThrough && !resolved.ContainsKey(b) && !_terminal.ContainsKey(b))
                        throw new PredictionException(PredictionError.WatermarkCrossedPending);
                // §13.8.6: an included Base the client never allocated names no request; one at or below the
                // watermark is retired and ignored, as a repeated outcome for it is.
                foreach (var b in update.Included ?? Array.Empty<long>())
                    if (b < 1 || (b > Watermark && !_requests.ContainsKey(b)))
                        throw new PredictionException(PredictionError.UnknownRequest);
                // §13.8.6: the state cannot represent a step the client has not taken.
                if (update.CheckpointFrame > Frame) throw new PredictionException(PredictionError.CheckpointBeyondClientFrame);
                return resolved;
            }
            catch (PredictionException)
            {
                Discard(PredictionEventKind.Resync);
                throw;
            }
        }

        private static bool SameFlags(bool[] a, bool[] b)
        {
            if (a.Length != b.Length) return false;
            for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false;
            return true;
        }

        private void CheckShape(IReadOnlyList<PredictionNode<TPayload>> nodes)
        {
            if (nodes == null || nodes.Count == 0) throw new PredictionException(PredictionError.InvalidSubAllocation);
            for (int i = 0; i < nodes.Count; i++)
            {
                var n = nodes[i];
                if (n == null || n.Sub != i || n.Sub >= PredictionKey.NoneSub) throw new PredictionException(PredictionError.InvalidSubAllocation);
                // Subs are dense from 0, so "parent seen" means a lower Sub.
                bool parentOk = i == 0 ? !n.Parent.HasValue : n.Parent.HasValue && n.Parent.Value >= 0 && n.Parent.Value < i;
                if (!parentOk) throw new PredictionException(PredictionError.InvalidParent);
            }
        }

        private void Predict(PredictionRequest<TPayload> request)
        {
            long b = request.Base;
            if (!Ready || !request.Predictable || _frameActions + request.Nodes.Count > _limits.MaxActions)
            {
                Emit(PredictionEventKind.Authority, b);
                return;
            }
            _frameActions += request.Nodes.Count;
            var before = State.Clone();
            var overlays = new List<PredictionKey>(_overlays);
            var subs = Apply(request, false, null);
            if (request.LocalFailure || request.LateNonPredictable)
            {
                State = before;
                _overlays.Clear();
                _overlays.UnionWith(overlays);
                Emit(PredictionEventKind.Unwind, b);
                return;
            }
            if (subs.Count == 0) return; // the authoritative request remains outstanding
            Record(new JournalAction { Request = request, Subs = subs, SinceTime = Now, SinceFrame = Frame });
        }

        private List<int> Apply(PredictionRequest<TPayload> request, bool replay, List<int> allowed)
        {
            var applied = new List<int>();
            foreach (var node in request.Nodes)
            {
                if (allowed != null && !allowed.Contains(node.Sub)) continue;
                var key = new PredictionKey(request.Base, node.Sub);
                if ((node.Parent.HasValue && !applied.Contains(node.Parent.Value)) || !State.TryApply(key, node.Payload))
                {
                    Emit(PredictionEventKind.Ineligible, request.Base, key);
                    continue;
                }
                applied.Add(node.Sub);
                if (_cancelled.Contains(key))
                {
                    State.EndActivation(key); // ended locally: cost and cooldown stay, no owned tag, no presentation
                    continue;
                }
                if (!string.IsNullOrEmpty(node.Target) && !node.AuthorityOnly)
                    _overlays.Add(key);
            }
            if (applied.Count > 0) Emit(replay ? PredictionEventKind.Replay : PredictionEventKind.Predict, request.Base);
            return applied;
        }

        private void Record(JournalAction action)
        {
            if (_journal.Count == 0 || _journal[_journal.Count - 1].Frame != Frame)
                _journal.Add(new JournalRecord { Time = Now, Frame = Frame });
            _journal[_journal.Count - 1].Actions.Add(action);
        }

        /// <summary>§13.8.2: speculation stops at equality with either limit, measured from the oldest retained record.</summary>
        private bool Expired(long sinceTime, long sinceFrame)
        {
            if (_journal.Count > 0)
            {
                var first = _journal[0].Actions[0];
                sinceTime = first.SinceTime;
                sinceFrame = first.SinceFrame;
            }
            return Now - sinceTime >= _limits.MaxMillis || Frame - sinceFrame >= _limits.MaxFrames;
        }

        /// <summary>The baseline as shown locally: an attempt cancelled here is not shown active.</summary>
        private void ShowBaseline()
        {
            State = _baseline.Clone();
            foreach (var key in _cancelled) State.EndActivation(key);
            _overlays.Clear();
        }

        private void Discard(PredictionEventKind reason)
        {
            ShowBaseline();
            _journal.Clear();
            Ready = false;
            Emit(reason, 0);
        }

        private static long Share(long total, long frames, long i)
            => (i + 1 == frames ? total : total * (i + 1) / frames) - total * i / frames;

        private static PredictionRequest<TPayload> Copy(PredictionRequest<TPayload> r)
        {
            var nodes = new PredictionNode<TPayload>[r.Nodes.Count];
            for (int i = 0; i < nodes.Length; i++)
            {
                var n = r.Nodes[i];
                nodes[i] = new PredictionNode<TPayload> { Sub = n.Sub, Parent = n.Parent, Payload = n.Payload, Target = n.Target, AuthorityOnly = n.AuthorityOnly };
            }
            return new PredictionRequest<TPayload>
            {
                Base = r.Base, Nodes = nodes, Predictable = r.Predictable, LocalFailure = r.LocalFailure, LateNonPredictable = r.LateNonPredictable,
            };
        }

        private void Emit(PredictionEventKind kind, long value, PredictionKey key = default)
            => Event?.Invoke(new PredictionEvent(kind, value, key));
    }
}
