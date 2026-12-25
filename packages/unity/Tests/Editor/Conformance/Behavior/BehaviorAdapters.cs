using System;
using System.Collections.Generic;
using System.Globalization;
using Jbltx.Ugas.Prediction;

namespace Jbltx.Ugas.Tests.Editor.Conformance.Behavior
{
    /// <summary>A step failed with one of the README's exact error strings.</summary>
    internal sealed class BehaviorError : Exception
    {
        public BehaviorError(string code) : base(code) { }
    }

    /// <summary>The model is not implemented by this runtime yet; the whole scenario cannot run.</summary>
    internal sealed class BehaviorUnsupported : Exception
    {
        public BehaviorUnsupported(string message) : base(message) { }
    }

    /// <summary>Binds one behaviour model (<c>rng</c>, <c>async</c>, <c>prediction</c>) to the runtime.</summary>
    internal interface IBehaviorAdapter
    {
        void Init(Dictionary<string, object> initial);
        /// <summary>Runs one operation; throws <see cref="BehaviorError"/> with the README's error string.</summary>
        void Do(string op, Dictionary<string, object> args);
        /// <summary>Every observation field of the model, emitted after each step.</summary>
        Dictionary<string, object> Observe();
    }

    internal static class BehaviorAdapters
    {
        public static IBehaviorAdapter For(string model)
        {
            switch (model)
            {
                case "rng": return new RngAdapter();
                case "async": return new AsyncAdapter();
                case "prediction": return new PredictionAdapter();
                default: throw new ArgumentException($"unknown behaviour model {model}");
            }
        }

        /// <summary>Model <c>rng</c> (§9.5.1) on <see cref="UgasRandom"/>.</summary>
        private sealed class RngAdapter : IBehaviorAdapter
        {
            private UgasRandom _rng;
            private readonly List<object> _output = new List<object>();
            private readonly List<object> _derived = new List<object>();
            private readonly Dictionary<string, UgasRandom> _saved = new Dictionary<string, UgasRandom>();

            public void Init(Dictionary<string, object> initial)
            {
                string seed = initial != null && initial.TryGetValue("seed", out var s) ? (string)s : "42";
                uint sub = initial != null && initial.TryGetValue("sub", out var b) ? (uint)Convert.ToDouble(b) : 54u;
                _rng = new UgasRandom(ulong.Parse(seed, NumberStyles.None, CultureInfo.InvariantCulture), sub);
            }

            public void Do(string op, Dictionary<string, object> args)
            {
                switch (op)
                {
                    case "next":
                        string kind = Arg(args, "kind", "raw");
                        if (kind == "raw") _output.Add((long)_rng.NextUInt32());
                        else if (kind == "float") _output.Add((double)_rng.NextFloat());
                        else if (kind == "int")
                        {
                            long min = (long)Convert.ToDouble(Arg<object>(args, "minimum", 0.0));
                            long max = (long)Convert.ToDouble(Arg<object>(args, "maximum", 1.0));
                            int value;
                            try
                            {
                                if (!_rng.TryNextInt(min, max, out value)) throw new BehaviorError("RNG work budget exhausted");
                            }
                            catch (ArgumentOutOfRangeException) { throw new BehaviorError("invalid integer range"); }
                            _output.Add((long)value);
                        }
                        else throw new BehaviorError("unknown RNG operation");
                        break;
                    case "derive": _derived.Add(_rng.DeriveSeed().ToString(CultureInfo.InvariantCulture)); break;
                    case "save": _saved[Arg<string>(args, "name", null)] = _rng; break;
                    case "restore":
                        if (!_saved.TryGetValue(Arg<string>(args, "name", null) ?? "", out var saved)) throw new BehaviorError("unknown RNG checkpoint");
                        _rng = UgasRandom.FromState(saved.State, saved.Increment, saved.Draws);
                        break;
                    case "observe": break;
                    default: throw new ArgumentException($"unknown rng op {op}");
                }
            }

            public Dictionary<string, object> Observe() => new Dictionary<string, object>
            {
                ["output"] = new List<object>(_output),
                ["derived"] = new List<object>(_derived),
                ["draws"] = (long)_rng.Draws,
                ["state"] = _rng.State.ToString(CultureInfo.InvariantCulture),
                ["increment"] = _rng.Increment.ToString(CultureInfo.InvariantCulture),
            };

            private static string Arg(Dictionary<string, object> args, string key, string fallback) => Arg<string>(args, key, fallback);

            private static T Arg<T>(Dictionary<string, object> args, string key, T fallback)
                => args != null && args.TryGetValue(key, out var v) && v != null ? (T)v : fallback;
        }

        private sealed class UnsupportedAdapter : IBehaviorAdapter
        {
            private readonly string _reason;
            public UnsupportedAdapter(string reason) { _reason = reason; }
            public void Init(Dictionary<string, object> initial) => throw new BehaviorUnsupported(_reason);
            public void Do(string op, Dictionary<string, object> args) => throw new BehaviorUnsupported(_reason);
            public Dictionary<string, object> Observe() => throw new BehaviorUnsupported(_reason);
        }
    }
}
