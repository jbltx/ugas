using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Jbltx.Ugas.Prediction;
using Jbltx.Ugas.Runtime;

namespace Jbltx.Ugas.Tests.Editor.Conformance.Behavior
{
    /// <summary>
    /// Model <c>prediction</c> (§13.4, §13.5, §13.8) on <see cref="PredictionClient{TState,TPayload}"/>. The
    /// model's abstract GC state (mana, <c>Base:Sub</c> cooldowns and tags, an optional periodic effect) is
    /// the small <see cref="ModelState"/> below; identities, journal, replay and the trace come from the client.
    /// </summary>
    internal sealed class PredictionAdapter : IBehaviorAdapter
    {
        private readonly List<string> _trace = new List<string>();
        private PredictionClient<ModelState, NodePayload> _client;
        private long _periodMs;
        private double _tickMana;
        private int _tickDraws;

        /// <summary>
        /// A node's payload: its cost, its <c>blocked_by</c> labels (the §8.3 checks other than cost), and the raw
        /// words it draws from the stream of (<c>seed</c>, its Sub) each time it is applied (§9.5 rule 3).
        /// </summary>
        internal sealed class NodePayload : IEquatable<NodePayload>
        {
            public double Cost;
            public IReadOnlyList<string> BlockedBy = Array.Empty<string>();
            public int Draws;
            /// <summary>The Base's Seed; null when the request's seed is invalid (§13.4), so it is not predicted.</summary>
            public ulong? Seed = 42;
            /// <summary>The request's seed as sent and its predictable flag: two different invalid seeds are different requests.</summary>
            public string RawSeed = "42";
            public bool Predictable = true;

            public bool Equals(NodePayload o) => o != null && Cost.Equals(o.Cost) && Draws == o.Draws && Seed == o.Seed
                && string.Equals(RawSeed, o.RawSeed, StringComparison.Ordinal) && Predictable == o.Predictable
                && BlockedBy.SequenceEqual(o.BlockedBy, StringComparer.Ordinal);
            public override bool Equals(object obj) => Equals(obj as NodePayload);
            public override int GetHashCode() => Cost.GetHashCode() ^ Draws ^ Seed.GetHashCode();
        }

        internal sealed class ModelState : IPredictedState<ModelState, NodePayload>
        {
            public double Mana;
            public List<object> Cooldowns = new List<object>(), Tags = new List<object>(), Effects = new List<object>();
            public bool HasPeriod;
            public long Elapsed, Count, PeriodMs;
            public double TickMana;
            public int TickDraws;
            /// <summary>The periodic instance's own effect stream (§9.5 rule 3), on its holder; null when State left it out (§13.8.6).</summary>
            public UgasRandom? Stream;
            /// <summary>Raw words drawn by each applied speculative node, by <c>Base:Sub</c>.</summary>
            public Dictionary<string, object> Rolls = new Dictionary<string, object>();

            public ModelState Clone() => new ModelState
            {
                Mana = Mana, Cooldowns = new List<object>(Cooldowns), Tags = new List<object>(Tags), Effects = new List<object>(Effects),
                HasPeriod = HasPeriod, Elapsed = Elapsed, Count = Count, PeriodMs = PeriodMs, TickMana = TickMana,
                TickDraws = TickDraws, Stream = Stream,
                Rolls = new Dictionary<string, object>(Rolls),
            };

            public bool TryApply(PredictionKey key, NodePayload node)
            {
                if (Mana < node.Cost) return false;
                foreach (var label in node.BlockedBy)
                    if (Tags.Contains(label) || Cooldowns.Contains(label) || Effects.Contains(label)) return false;
                Mana -= node.Cost;
                if (node.Draws > 0)
                {
                    // The stream starts again from (Seed, Sub) each time the node is applied, so a replay draws the same words.
                    var rng = new UgasRandom(node.Seed ?? 0, (uint)key.Sub);
                    var words = new List<object>();
                    for (int i = 0; i < node.Draws; i++) words.Add((long)rng.NextUInt32());
                    Rolls[key.ToString()] = words;
                }
                Cooldowns.Add(key.ToString());
                Tags.Add(key.ToString());
                return true;
            }

            public void EndActivation(PredictionKey key) { var label = key.ToString(); Tags.RemoveAll(t => Equals(t, label)); }

            public bool HoldsActivation(PredictionKey key) => Tags.Contains(key.ToString());

            public void Tick(long milliseconds)
            {
                if (PeriodMs <= 0) return;
                long total = Elapsed + milliseconds;
                long count = total / PeriodMs;
                Elapsed = total % PeriodMs;
                Count += count;
                Mana += count * TickMana;
                // Each execution draws from the instance's stream at the position the shown state holds; a stream
                // State left out is not drawn.
                if (Stream.HasValue && TickDraws > 0)
                {
                    var stream = Stream.Value;
                    for (long i = 0; i < count * TickDraws; i++) stream.NextUInt32();
                    Stream = stream;
                }
            }

            public Dictionary<string, object> ToJson()
            {
                var d = new Dictionary<string, object>
                {
                    ["mana"] = Mana, ["cooldowns"] = new List<object>(Cooldowns), ["tags"] = new List<object>(Tags), ["effects"] = new List<object>(Effects),
                };
                if (HasPeriod)
                {
                    var period = new Dictionary<string, object> { ["elapsed"] = Elapsed, ["count"] = Count };
                    if (Stream.HasValue) period["stream"] = StreamJson(Stream.Value);
                    d["period"] = period;
                }
                return d;
            }

            private static Dictionary<string, object> StreamJson(UgasRandom r) => new Dictionary<string, object>
            {
                ["state"] = r.State.ToString(CultureInfo.InvariantCulture),
                ["increment"] = r.Increment.ToString(CultureInfo.InvariantCulture),
                ["draws"] = (long)r.Draws,
            };
        }

        public void Init(Dictionary<string, object> initial)
        {
            initial = initial ?? new Dictionary<string, object>();
            _periodMs = Long(initial, "period_ms", 0);
            _tickMana = Num(initial, "tick_mana", 0);
            _tickDraws = (int)Long(initial, "tick_draws", 0);
            var state = new ModelState
            {
                Mana = Num(initial, "mana", 100), HasPeriod = _periodMs != 0, PeriodMs = _periodMs, TickMana = _tickMana, TickDraws = _tickDraws,
            };
            if (_tickDraws > 0) state.Stream = new UgasRandom(ParseSeed(Str(initial, "tick_seed", "42")).Value, 0);
            var limits = new PredictionLimits
            {
                MaxMillis = Long(initial, "max_millis", 250), MaxFrames = Long(initial, "max_frames", 16),
                MaxActions = (int)Long(initial, "max_actions", 8), MaxRequests = (int)Long(initial, "max_requests", 64),
            };
            _client = new PredictionClient<ModelState, NodePayload>(state, limits, Long(initial, "epoch", 1), Str(initial, "owner", "player"));
            _client.Event += e => _trace.Add(Format(e));
        }

        public void Do(string op, Dictionary<string, object> args)
        {
            args = args ?? new Dictionary<string, object>();
            try
            {
                switch (op)
                {
                    case "submit": _client.Submit(Request(args)); break;
                    case "advance":
                        _client.Advance(Long(args, "milliseconds", 0), Long(args, "frames", 1),
                            args.TryGetValue("simulation_ms", out var s) && s != null ? Convert.ToInt64(s) : (long?)null);
                        break;
                    case "update": if (!IgnoresUpdate(args)) _client.ApplyUpdate(Update(args)); break;
                    case "receipt": _client.Receipt(Long(args, "base", 0)); break;
                    case "cancel": _client.Cancel(Long(args, "base", 0)); break;
                    case "reconnect": _client.Reconnect(Long(args, "epoch", 0), Str(args, "owner", null)); break;
                    case "observe": break;
                    default: throw new BehaviorError("unsupported: " + op);
                }
            }
            catch (PredictionException e) { throw new BehaviorError(Message(e.Error)); }
        }

        public Dictionary<string, object> Observe() => new Dictionary<string, object>
        {
            ["state"] = _client.State.ToJson(),
            ["overlays"] = _client.Overlays.Select(k => (object)k.ToString()).ToList(),
            ["pending"] = _client.Pending.Select(b => (object)b).ToList(),
            ["journal"] = _client.JournalBases.Select(b => (object)b).ToList(),
            ["history_frames"] = (long)_client.HistoryFrames,
            ["ready"] = _client.Ready,
            ["revision"] = _client.Revision,
            ["watermark"] = _client.Watermark,
            ["epoch"] = _client.Epoch,
            ["trace"] = _trace.Select(t => (object)t).ToList(),
            ["rolls"] = new Dictionary<string, object>(_client.State.Rolls),
        };

        private static string Message(PredictionError e)
        {
            switch (e)
            {
                case PredictionError.RequestIdentityReused: return "request identity reused with different payload";
                case PredictionError.InvalidBase: return "invalid or exhausted Base";
                case PredictionError.RequestBudgetExhausted: return "request budget exhausted";
                case PredictionError.InvalidSubAllocation: return "invalid Sub allocation";
                case PredictionError.InvalidParent: return "invalid parent";
                case PredictionError.TimeBackwards: return "time cannot move backwards";
                case PredictionError.SimulationRequiresFrames: return "simulation time requires frame progress";
                case PredictionError.UnknownRequest: return "unknown request";
                case PredictionError.DecreasingWatermark: return "decreasing resolution watermark";
                case PredictionError.WatermarkExceedsAllocated: return "resolution watermark exceeds allocated inputs";
                case PredictionError.UnknownOrDuplicateOutcome: return "unknown or duplicate outcome group";
                case PredictionError.PartialOutcome: return "partial group outcome";
                case PredictionError.AcceptedDescendantOfRejectedParent: return "accepted descendant of rejected parent";
                case PredictionError.TerminalOutcomeChanged: return "terminal outcome changed";
                case PredictionError.WatermarkCrossedPending: return "watermark crossed pending input";
                case PredictionError.CheckpointBeyondClientFrame: return "checkpoint frame beyond client frame";
                case PredictionError.EpochUnchanged: return "epoch must change";
                case PredictionError.EpochRetired: return "epoch already retired";
                default: return e.ToString();
            }
        }

        private static string Format(PredictionEvent e)
        {
            switch (e.Kind)
            {
                case PredictionEventKind.Predict: return "predict:" + e.Value;
                case PredictionEventKind.Replay: return "replay:" + e.Value;
                case PredictionEventKind.Ineligible: return "ineligible:" + e.Key;
                case PredictionEventKind.Unwind: return "unwind:" + e.Value;
                case PredictionEventKind.Authority: return "authority:" + e.Value;
                case PredictionEventKind.Send: return "send:" + e.Value;
                case PredictionEventKind.ReplayStep: return "replay-step:" + e.Value;
                case PredictionEventKind.Update: return "update:" + e.Value;
                case PredictionEventKind.Expired: return "expired";
                case PredictionEventKind.Resync: return "resync";
                case PredictionEventKind.Cancel: return "cancel:" + e.Value;
                case PredictionEventKind.Reconnect: return "reconnect";
                default: return e.Kind.ToString();
            }
        }

        private static PredictionRequest<NodePayload> Request(Dictionary<string, object> args)
        {
            // A seed that is not unsigned decimal text, or is above 2^64-1, is a missing seed (§13.4): not predicted.
            string rawSeed = Str(args, "seed", "42");
            ulong? seed = ParseSeed(rawSeed);
            bool predictable = Bool(args, "predictable", true);
            var nodes = new List<PredictionNode<NodePayload>>();
            if (args.TryGetValue("nodes", out var raw) && raw is List<object> list)
                foreach (var o in list)
                {
                    var n = (Dictionary<string, object>)o;
                    nodes.Add(new PredictionNode<NodePayload>
                    {
                        Sub = (int)Long(n, "sub", -1),
                        Parent = n.TryGetValue("parent", out var p) && p != null ? (int?)Convert.ToInt64(p) : null,
                        Payload = new NodePayload
                        {
                            Cost = Num(n, "cost", 0), Draws = (int)Long(n, "draws", 0), Seed = seed,
                            RawSeed = rawSeed, Predictable = predictable,
                            BlockedBy = List(n, "blocked_by").Select(x => (string)x).ToList(),
                        },
                        Target = Str(n, "target", null),
                        AuthorityOnly = Bool(n, "authority_only", false),
                    });
                }
            return new PredictionRequest<NodePayload>
            {
                Base = Long(args, "base", 0), Nodes = nodes, Predictable = seed.HasValue && predictable,
                LocalFailure = Bool(args, "local_failure", false), LateNonPredictable = Bool(args, "late_nonpredictable", false),
            };
        }

        // The client's ignore check (§13.8.6), run before the state is parsed: an ignored update is never read.
        private bool IgnoresUpdate(Dictionary<string, object> args)
        {
            long? epoch = args.TryGetValue("epoch", out var ep) && ep != null ? Convert.ToInt64(ep) : (long?)null;
            string owner = Str(args, "owner", null);
            return (epoch.HasValue && epoch.Value != _client.Epoch) || (owner != null && owner != _client.Owner)
                || Long(args, "revision", 0) <= _client.Revision;
        }

        private PredictionUpdate<ModelState> Update(Dictionary<string, object> args)
        {
            var s = (Dictionary<string, object>)args["state"];
            var state = new ModelState
            {
                Mana = Num(s, "mana", 0), Cooldowns = List(s, "cooldowns"), Tags = List(s, "tags"), Effects = List(s, "effects"),
                PeriodMs = _periodMs, TickMana = _tickMana, TickDraws = _tickDraws,
            };
            if (s.TryGetValue("period", out var per) && per is Dictionary<string, object> pd)
            {
                state.HasPeriod = true;
                state.Elapsed = Long(pd, "elapsed", 0);
                state.Count = Long(pd, "count", 0);
                if (pd.TryGetValue("stream", out var st) && st is Dictionary<string, object> sd)
                    state.Stream = UgasRandom.FromState(ParseSeed(Str(sd, "state", null)).Value,
                        ParseSeed(Str(sd, "increment", null)).Value, (ulong)Long(sd, "draws", 0));
            }
            var outcomes = new List<PredictionOutcome>();
            if (args.TryGetValue("outcomes", out var o) && o is List<object> ol)
                foreach (Dictionary<string, object> g in ol)
                    outcomes.Add(new PredictionOutcome(Long(g, "base", 0), ((List<object>)g["accepted"]).Select(x => (bool)x).ToList()));
            return new PredictionUpdate<ModelState>
            {
                Revision = Long(args, "revision", 0), State = state, Outcomes = outcomes,
                ResolvedThrough = Long(args, "resolved_through", 0),
                Included = args.TryGetValue("included", out var inc) && inc is List<object> il ? il.Select(Convert.ToInt64).ToList() : new List<long>(),
                CheckpointFrame = Long(args, "checkpoint_frame", 0),
                CompleteHistory = Bool(args, "complete_history", true),
                Epoch = args.TryGetValue("epoch", out var ep) && ep != null ? Convert.ToInt64(ep) : (long?)null,
                Owner = Str(args, "owner", null),
            };
        }

        private static ulong? ParseSeed(string text)
            => text != null && ulong.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var v) ? v : (ulong?)null;

        private static List<object> List(Dictionary<string, object> d, string key)
            => d.TryGetValue(key, out var v) && v is List<object> l ? new List<object>(l) : new List<object>();

        private static long Long(Dictionary<string, object> d, string key, long fallback)
            => d != null && d.TryGetValue(key, out var v) && v != null ? Convert.ToInt64(v) : fallback;

        private static double Num(Dictionary<string, object> d, string key, double fallback)
            => d != null && d.TryGetValue(key, out var v) && v != null ? Convert.ToDouble(v) : fallback;

        private static bool Bool(Dictionary<string, object> d, string key, bool fallback)
            => d != null && d.TryGetValue(key, out var v) && v is bool b ? b : fallback;

        private static string Str(Dictionary<string, object> d, string key, string fallback)
            => d != null && d.TryGetValue(key, out var v) && v is string s ? s : fallback;
    }
}
