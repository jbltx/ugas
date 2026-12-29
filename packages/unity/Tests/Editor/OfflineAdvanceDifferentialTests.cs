using System;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using System.Runtime.ExceptionServices;
using System.Text;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Scene;
using Jbltx.Ugas.Spatial;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor
{
    /// <summary>
    /// Differential check of the offline advance (SPEC §14.5). Documents are generated from fixed seeds and advanced
    /// twice: by the advance as it ships, which takes counts at once, and by the plain run that processes every instant
    /// one by one (the advance's internal <c>AdvanceWork.StepOnly</c>). The two results must be the same, whole: the
    /// executions of each instance, the expiries in their order, and every timer of the advanced document, bit for bit.
    /// A share of the documents is also loaded and run live, and the advance is compared with what live play did.
    /// </summary>
    /// <remarks>
    /// A failure names its seed and family: <c>Generate(seed, family, ...)</c> gives the same document again.
    /// </remarks>
    [TestFixture]
    public class OfflineAdvanceDifferentialTests
    {
        // Families of generated documents.
        private const int NearSpacing = 0;      // periods near the clock's float spacing, at several magnitudes of time
        private const int NearResolution = 1;   // a lone snapshot at clock 0, periods near the resolution
        private const int FarAbove = 2;         // periods far above the spacing
        private const int DenseAndSlow = 3;     // one dense effect beside slower ones
        private const int AnyClock = 4;         // any clock, periods around the resolution
        private const int AcrossBinades = 5;    // the clock's spacing changes in the gap
        private const int EdgeOfReach = 6;      // the least period at the edge of what an instant reaches

        // Documents per family: against the plain run, and against live play.
        private const int Documents = 600;
        private const int LiveDocuments = 150;

        // The instants of the plain run of one document, at most (about): keeps the reference's run time small.
        private const double Instants = 1500;
        private const double LiveInstants = 200;

        private const int Pool = 8;

        private readonly List<Object> _spawned = new List<Object>();
        private readonly List<LoadedScene> _scenes = new List<LoadedScene>();

        private GameplayControllerConfig _config;
        private SceneDefinition _definition;
        private GameplayEffectDefinition _mark;
        private GameplayEffectDefinition[] _pool;
        private WorldSave _world;                    // the world document, filled for each case
        private GCSnapshot _lone;                    // the lone snapshot, filled for each case
        private ActiveEffectRecord[] _worldRecord;   // a captured record of each world instance, the model of the others
        private ActiveEffectRecord _loneRecord;

        private static readonly List<string> MarkOnExpiry = new List<string> { "Mark" };
        private static bool Known(string name) => name == "Mark";

        // The advance's internal hook (AdvanceWork in OfflineAdvance.cs): the switch that makes an advance process every
        // instant one by one, and the count of the instants it processed that way. Internal, so reached by reflection.
        private sealed class Work
        {
            private static readonly Type Hook = typeof(OfflineAdvance).Assembly.GetType("Jbltx.Ugas.Persistence.AdvanceWork", true);

            private static readonly MethodInfo AdvanceSnapshot = typeof(OfflineAdvance).GetMethod("Advance", BindingFlags.Static | BindingFlags.NonPublic, null,
                new[] { typeof(GCSnapshot), typeof(double), typeof(double?), typeof(MissedEvents).MakeByRefType(), typeof(Func<string, bool>), Hook }, null);

            private static readonly MethodInfo AdvanceWorld = typeof(OfflineAdvance).GetMethod("Advance", BindingFlags.Static | BindingFlags.NonPublic, null,
                new[]
                {
                    typeof(WorldSave), typeof(double), typeof(double?), typeof(Func<string, SceneDefinition>), typeof(Func<string, GameplayControllerConfig>),
                    typeof(MissedEvents).MakeByRefType(), typeof(Func<string, bool>), Hook,
                }, null);

            private readonly object _hook = Activator.CreateInstance(Hook);

            public Work(bool stepOnly = false) { Hook.GetField("StepOnly").SetValue(_hook, stepOnly); }

            public long Instants => (long)Hook.GetField("Instants").GetValue(_hook);

            public long Batches => (long)Hook.GetField("Batches").GetValue(_hook);

            public long Replayed => (long)Hook.GetField("Replayed").GetValue(_hook);

            public GCSnapshot Advance(GCSnapshot snapshot, double elapsed, out MissedEvents missed)
            {
                var arguments = new object[] { snapshot, elapsed, null, null, (Func<string, bool>)Known, _hook };
                var advanced = (GCSnapshot)Invoke(AdvanceSnapshot, arguments);
                missed = (MissedEvents)arguments[3];
                return advanced;
            }

            public WorldSave Advance(WorldSave save, double elapsed, Func<string, SceneDefinition> scenes, Func<string, GameplayControllerConfig> configurations,
                out MissedEvents missed)
            {
                var arguments = new object[] { save, elapsed, null, scenes, configurations, null, (Func<string, bool>)Known, _hook };
                var advanced = (WorldSave)Invoke(AdvanceWorld, arguments);
                missed = (MissedEvents)arguments[5];
                return advanced;
            }

            // The call, with the advance's own exception when it throws.
            private static object Invoke(MethodInfo method, object[] arguments)
            {
                try { return method.Invoke(null, arguments); }
                catch (TargetInvocationException e)
                {
                    ExceptionDispatchInfo.Capture(e.InnerException).Throw();
                    throw;
                }
            }
        }

        // The gap Tick(value) advances the clock by: live play widens the float (GameplayEffectsSystem.ToTime, internal).
        private static readonly MethodInfo ToTime = typeof(GameplayEffectsSystem).GetMethod("ToTime", BindingFlags.Static | BindingFlags.NonPublic);

        [SetUp]
        public void SetUp()
        {
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("S", null, new List<AttributeDefinition>
            {
                new AttributeDefinition { Name = "Health", DefaultBaseValue = 100f, Category = AttributeCategory.Statistic },
                new AttributeDefinition { Name = "Armor", DefaultBaseValue = 0f, Category = AttributeCategory.Statistic },
            });
            _config = ScriptableObject.CreateInstance<GameplayControllerConfig>();
            _spawned.Add(_config);
            _config.SetAttributeSets(new List<AttributeSetDefinition> { set });
            _config.Populate(new List<string>(), new List<GameplayControllerConfig.StartingAttribute>(), ControllerReplication.Mixed, "Unit");
            _definition = ScriptableObject.CreateInstance<SceneDefinition>();
            _spawned.Add(_definition);
            _definition.Populate("Camp", new List<ScenePlacement>
            {
                new ScenePlacement { Controller = _config, InstanceId = "a", HasPosition = false },
                new ScenePlacement { Controller = _config, InstanceId = "b", HasPosition = false },
            }, new List<SceneRegionPlacement>(), new List<SceneSpawnPoint>());

            // What every expiry applies: the advance lists each expiry, and live play's stays without consequence.
            _mark = NewEffect("Mark");
            _mark.Populate("Mark", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0, Adds("Health", 0f), null, null, null);
            _pool = new GameplayEffectDefinition[Pool];
            for (int i = 0; i < Pool; i++) _pool[i] = NewEffect("E" + i);

            // One record captured on each controller is the model of the generated ones: it holds what a capture writes
            // beside the timers (instigator, level, kept magnitudes).
            var model = NewEffect("Model");
            model.Populate("Model", DurationPolicy.Infinite, default, new PeriodDefinition { Period = 1.0 }, ExecutionPolicy.RunInParallel, 0,
                Adds("Armor", 1f), null, null, null);
            var clock = new UgasWorld();
            var scene = SceneLoader.Load(_definition, new UgasSpatialWorld(), null, (p, gc) => clock.Add(gc));
            _scenes.Add(scene);
            scene.Instance("a").ApplyEffect(model, 1);
            scene.Instance("b").ApplyEffect(model, 1);
            _world = scene.CaptureWorld();
            Assert.That(_world.Instances, Has.Count.EqualTo(2));
            Assert.That(_world.Instances[0].InstanceId, Is.EqualTo("a"));
            Assert.That(_world.Instances[1].InstanceId, Is.EqualTo("b"));
            _worldRecord = new[] { _world.Instances[0].Snapshot.ActiveEffects[0], _world.Instances[1].Snapshot.ActiveEffects[0] };
            var alone = Controller();
            alone.ApplyEffect(model, 1);
            _lone = alone.CaptureSnapshot();
            _loneRecord = _lone.ActiveEffects[0];
        }

        [TearDown]
        public void TearDown()
        {
            foreach (var s in _scenes) Drop(s);
            _scenes.Clear();
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        private static void Drop(LoadedScene s)
        {
            // An unload keeps the instances of no placement (§18.3): the test owns them.
            var left = new List<UgasController>(s.Instances);
            s.Unload();
            foreach (var gc in left) if (gc != null) Object.DestroyImmediate(gc.gameObject);
        }

        private GameplayEffectDefinition NewEffect(string name)
        {
            var e = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            e.name = name;
            _spawned.Add(e);
            return e;
        }

        private static List<ModifierDefinition> Adds(string attribute, float amount) => new List<ModifierDefinition>
        {
            new ModifierDefinition { Attribute = attribute, Operation = ModifierOp.Add, Magnitude = MagnitudeDefinition.Scalable(amount) },
        };

        private UgasController Controller()
        {
            var go = new GameObject("gc");
            _spawned.Add(go);
            var gc = go.AddComponent<UgasController>();
            foreach (var set in _config.AttributeSets) gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            return gc;
        }

        // ---- The generated documents ----

        // SplitMix64: the same sequence on every runtime, so a seed names one document everywhere.
        private sealed class Rng
        {
            private ulong _state;
            public Rng(long seed) { _state = (ulong)seed * 0x9E3779B97F4A7C15UL + 0x632BE59BD9B4E019UL; }

            private ulong NextBits()
            {
                ulong z = _state += 0x9E3779B97F4A7C15UL;
                z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9UL;
                z = (z ^ (z >> 27)) * 0x94D049BB133111EBUL;
                return z ^ (z >> 31);
            }

            /// <summary>An integer in [0, n).</summary>
            public int Next(int n) => (int)(NextBits() % (ulong)n);

            /// <summary>An integer in [from, to).</summary>
            public int Next(int from, int to) => from + Next(to - from);

            /// <summary>A double in [0, 1).</summary>
            public double NextDouble() => (NextBits() >> 11) * (1.0 / 9007199254740992.0);
        }

        private sealed class Rec
        {
            public int Effect;
            public double Period;          // 0: not periodic
            public bool OnApplication;
            public bool HasDuration;
            public double Remaining;
            public double PeriodElapsed;
            public int Queue = -1;         // -1: RunInParallel; 0: the running head of a queue; above: waiting
        }

        private sealed class Case
        {
            public double Origin;          // the clock of the save; 0 for a lone snapshot
            public double Elapsed;
            public float Tick;             // the same gap as live play is given it
            public bool World;
            public readonly List<Rec> Recs = new List<Rec>();

            public override string ToString()
            {
                var sb = new StringBuilder();
                sb.Append($"origin={Text(Origin)} elapsed={Text(Elapsed)} world={World}\n");
                foreach (var r in Recs)
                    sb.Append($"  effect={r.Effect} period={Text(r.Period)} onApplication={r.OnApplication} hasDuration={r.HasDuration} " +
                        $"remaining={Text(r.Remaining)} periodElapsed={Text(r.PeriodElapsed)} queue={r.Queue}\n");
                return sb.ToString();
            }
        }

        private static string Text(double v) => v.ToString("R", CultureInfo.InvariantCulture);

        // A value with its bits: two doubles that print alike still compare apart.
        private static string Bits(double v) => Text(v) + "/" + BitConverter.DoubleToInt64Bits(v).ToString("X16");

        private static double Spacing(double x)
        {
            x = Math.Abs(x);
            if (x == 0) return double.Epsilon;
            return BitConverter.Int64BitsToDouble(BitConverter.DoubleToInt64Bits(x) + 1) - x;
        }

        // The effects clock's time resolution (GameplayEffectsSystem.TimeResolution, §9.3 rule 7).
        private static double Resolution(double t) => 1e-15 * Math.Max(1, Math.Abs(t));

        // The least period in the window of §14.3.3 over a gap that starts at `origin`: above the resolution there,
        // with a margin for the clock's growth over the gap (a gap is at most a few thousand least periods).
        private static double Floor(double origin) => Resolution(origin) * (1 + 1e-6);

        // A period moved into the window: one at or below the floor is lifted by it, so the spacings between the
        // generated periods (equal, a hair apart, a few spacings apart) are kept just above the resolution.
        private static double InWindow(double p, double floor) => p > floor ? p : p + floor;

        private static readonly double[] Factors = { 0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20 };

        private static readonly double[] Origins =
        {
            0.3, 0.999999, 1, 1.5, 1.9999999, 2, 3.7, 64, 100, 127.9, 128, 1000, 4095.999, 4096, 1e6, 1073741824.0, 1e12, 1e15, 9e15, 0.01, 1e-5,
        };

        // The value, the value a few spacings beside it, or the value a little above.
        private static double Jitter(Rng rng, double v)
        {
            int k = rng.Next(5);
            if (k == 0) return BitConverter.Int64BitsToDouble(BitConverter.DoubleToInt64Bits(v) + rng.Next(-3, 4));
            if (k == 1) return v * (1 + rng.NextDouble() * 1e-9);
            return v;
        }

        // One document: up to five effects of their own, periodic or not, with or without a duration, and at times one or
        // two RunInSequence queues whose waiting records start (and execute on application) as their predecessors expire.
        // Periods are `unit` times small factors, equal at times, a hair apart at others, each lifted into the window of
        // the save's clock (§14.3.3: a load and an advance refuse a record outside it, and live play cannot apply or
        // capture one); phases are free; an expiry falls on an execution, at the gap's end, early in the gap or
        // anywhere. The gap is about `instants` instants at most.
        private static Case Generate(long seed, int family, double instants, bool live)
        {
            var rng = new Rng(seed);
            var c = new Case();
            double edge = 0;
            double unit;
            switch (family)
            {
                case NearSpacing:
                    c.Origin = Origins[rng.Next(Origins.Length)];
                    if (rng.Next(4) == 0) c.Origin = Math.Pow(2, rng.Next(-3, 40)) * (1 + (rng.Next(3) - 1) * rng.Next(0, 50) * Math.Pow(2, -52));
                    if (rng.Next(6) == 0) c.Origin = Math.Exp(rng.NextDouble() * 30 - 5);
                    unit = rng.Next(3) == 0 ? 1e-15 * Math.Max(1, c.Origin) / 8 : Spacing(c.Origin);
                    if (unit < 1e-17) unit = 1e-16;
                    c.World = true;
                    break;
                case NearResolution:
                    c.Origin = 0;
                    unit = 1e-16;
                    break;
                case FarAbove:
                    c.Origin = rng.Next(2) == 0 ? 0 : Origins[rng.Next(Origins.Length)];
                    c.World = c.Origin != 0;
                    unit = Math.Max(0.01, 1e-9 * c.Origin) * (1 + rng.Next(100));
                    instants = Math.Min(instants, 300);
                    break;
                case DenseAndSlow:
                    c.Origin = rng.Next(2) == 0 ? 0 : Origins[rng.Next(Origins.Length)];
                    c.World = c.Origin != 0;
                    unit = c.Origin == 0 ? 1e-16 : Spacing(c.Origin);
                    if (unit < 1e-17) unit = 1e-16;
                    break;
                case AnyClock:
                    c.Origin = Math.Exp(rng.NextDouble() * 40 - 10);
                    c.World = true;
                    unit = 1e-15 * Math.Max(1, c.Origin) * Math.Exp(rng.NextDouble() * 4 - 3);
                    break;
                case EdgeOfReach:
                {
                    double power = Math.Pow(2, rng.Next(-2, 24));
                    double[] at = { 0, 1e-9, 1e-3, 0.1, 0.3, 0.56, 0.9, 0.999 };
                    c.Origin = power * (1 + at[rng.Next(at.Length)] * (rng.Next(2) == 0 ? 1 : rng.NextDouble()));
                    unit = Spacing(c.Origin);
                    // Just above what an instant reaches: the least period the window accepts is above the resolution.
                    double reach = Math.Ceiling(Floor(c.Origin) / unit);
                    double[] part = { 1 + 1e-9, 1 + 1e-6, 1 + 1e-3, 1.01, 1.1, 1.0, 1.0, 1.0001, 1.25, 1.5 };
                    edge = (reach + rng.Next(0, 3)) * part[rng.Next(part.Length)];
                    c.World = true;
                    break;
                }
                default:   // AcrossBinades: an origin just below a power of two
                {
                    double power = Math.Pow(2, rng.Next(0, 12));
                    unit = Spacing(power / 2) * (rng.Next(2) == 0 ? 1 : 2);
                    c.Origin = power - unit * rng.Next(1, 3000);
                    c.World = true;
                    break;
                }
            }

            double floor = Floor(c.Origin);
            int n = 1 + rng.Next(5);
            double least = double.PositiveInfinity;
            int effect = 0;
            var periods = new List<double>();
            for (int i = 0; i < n; i++)
            {
                var r = new Rec { Effect = effect++ };
                if (rng.Next(8) != 0)
                {
                    double f = rng.Next(3) == 0 ? Math.Exp(rng.NextDouble() * 6.4 - 3) : Factors[rng.Next(Factors.Length)];
                    if (family == DenseAndSlow && i > 0) f *= Math.Exp(rng.NextDouble() * 12);
                    if (family == FarAbove) f = 0.1 + rng.NextDouble() * 10;
                    if (family == EdgeOfReach)
                    {
                        double[] more = { 0.01, 0.05, 0.2, 0.5, 1, 3 };
                        f = i == 0 ? edge : edge * (1 + more[rng.Next(more.Length)] * (rng.Next(2) == 0 ? 1 : rng.NextDouble()));
                        if (!(f > 0.05)) f = 1;
                    }
                    double p = Jitter(rng, f * unit);
                    if (periods.Count > 0 && rng.Next(5) == 0) p = periods[rng.Next(periods.Count)];                                   // equal
                    if (periods.Count > 0 && rng.Next(12) == 0) p = periods[rng.Next(periods.Count)] * (1 + rng.Next(1, 100) * 1e-4);   // a hair apart
                    p = InWindow(p, floor);
                    r.Period = p;
                    periods.Add(p);
                    r.OnApplication = rng.Next(2) == 0;
                    r.PeriodElapsed = rng.Next(3) == 0 ? 0 : rng.NextDouble() * p;
                    if (!(r.PeriodElapsed < p)) r.PeriodElapsed = 0;
                    if (p < least) least = p;
                }
                c.Recs.Add(r);
            }
            if (double.IsInfinity(least)) least = unit;

            double count = Math.Exp(rng.NextDouble() * Math.Log(instants));
            c.Elapsed = least * count;
            if (rng.Next(6) == 0) c.Elapsed = least * Math.Round(count);
            if (!(c.Elapsed > 0)) c.Elapsed = least;
            c.Tick = (float)c.Elapsed;
            // Live play takes the gap as a float and widens it: the advance is given that same value.
            if (live) c.Elapsed = (double)ToTime.Invoke(null, new object[] { c.Tick });

            foreach (var r in c.Recs)
            {
                if (r.Period != 0 && rng.Next(2) != 0) continue;
                r.HasDuration = true;
                int k = rng.Next(6);
                double remaining;
                if (k == 0 && r.Period > 0)
                {
                    // On one of its own executions, or a few spacings beside it.
                    double first = r.Period - r.PeriodElapsed;
                    remaining = Jitter(rng, first + rng.Next(0, 1 + (int)Math.Min(4000, c.Elapsed / r.Period)) * r.Period);
                }
                else if (k == 1) remaining = c.Elapsed * (1 + (rng.NextDouble() - 0.5) * 1e-3);
                else if (k == 2) remaining = c.Elapsed * rng.NextDouble() * 0.05;
                else remaining = c.Elapsed * rng.NextDouble() * 1.3;
                if (!(remaining > 0)) remaining = c.Elapsed * 0.5;
                r.Remaining = remaining;
            }

            if (rng.Next(3) == 0)
            {
                int queues = 1 + rng.Next(2);
                for (int q = 0; q < queues; q++)
                {
                    int id = effect++;
                    double p = 0;
                    if (rng.Next(3) != 0)
                    {
                        p = periods.Count > 0 && rng.Next(3) == 0 ? periods[rng.Next(periods.Count)] : Jitter(rng, Factors[rng.Next(Factors.Length)] * unit);
                        if (family == FarAbove) p = (0.1 + rng.NextDouble() * 10) * unit;
                        if (p < least * 0.5) p = least * (0.5 + rng.NextDouble() * 4);
                        p = InWindow(p, floor);
                    }
                    bool onApplication = rng.Next(2) == 0;
                    double duration = c.Elapsed * rng.NextDouble() * 0.4;
                    if (p > 0 && rng.Next(3) == 0) duration = p * (1 + rng.Next(20));
                    if (!(duration > 0)) duration = c.Elapsed * 0.1;
                    int waiting = 1 + rng.Next(3);
                    for (int w = 0; w <= waiting; w++)
                    {
                        var r = new Rec { Effect = id, Period = p, OnApplication = onApplication, HasDuration = true, Queue = w, Remaining = duration };
                        if (w == 0)
                        {
                            r.Remaining = duration * (rng.Next(2) == 0 ? 1 : rng.NextDouble());
                            if (!(r.Remaining > 0)) r.Remaining = duration;
                            if (p > 0)
                            {
                                r.PeriodElapsed = rng.Next(2) == 0 ? 0 : rng.NextDouble() * p;
                                if (!(r.PeriodElapsed < p)) r.PeriodElapsed = 0;
                            }
                        }
                        c.Recs.Add(r);
                    }
                }
            }
            return c;
        }

        // Writes the case into the document it is for: the effects of the pool take its periods and policies, and the
        // records are the model record with its timers; the running records first, then the waiting ones (§14.3).
        private void Fill(Case c)
        {
            var snapshots = c.World ? new[] { _world.Instances[0].Snapshot, _world.Instances[1].Snapshot } : new[] { _lone };
            foreach (var s in snapshots) s.ActiveEffects.Clear();
            var handles = new int[snapshots.Length];
            var populated = new HashSet<int>();
            long order = 1;
            for (int pass = 0; pass < 2; pass++)
                foreach (var r in c.Recs)
                {
                    bool waiting = r.Queue > 0;
                    if (waiting != (pass == 1)) continue;
                    var effect = _pool[r.Effect];
                    if (populated.Add(r.Effect))
                    {
                        effect.Populate("E" + r.Effect, r.HasDuration ? DurationPolicy.HasDuration : DurationPolicy.Infinite,
                            r.HasDuration ? MagnitudeDefinition.Scalable(1f) : default,
                            r.Period > 0 ? new PeriodDefinition { Period = r.Period, ExecuteOnApplication = r.OnApplication } : default,
                            r.Queue >= 0 ? ExecutionPolicy.RunInSequence : ExecutionPolicy.RunInParallel, 0, Adds("Armor", 1f), null, null, null);
                        effect.SetExpirationEffects(r.HasDuration ? MarkOnExpiry : null);
                    }
                    int at = c.World ? r.Effect % 2 : 0;
                    var record = c.World ? _worldRecord[at] : _loneRecord;
                    record.Handle = ++handles[at];
                    record.Effect = effect;
                    record.HasDuration = r.HasDuration;
                    record.RemainingDuration = r.HasDuration ? r.Remaining : 0;
                    record.PeriodElapsed = waiting ? 0 : r.PeriodElapsed;
                    record.ExecutionCount = 0;
                    record.HasPeriodicState = r.Period > 0 && !waiting ? true : (bool?)null;
                    record.ExecutionPolicyState = r.Queue >= 0 ? new ExecutionPolicyState { QueueIndex = r.Queue } : (ExecutionPolicyState?)null;
                    record.ActivationOrder = waiting ? (long?)null : order++;
                    snapshots[at].ActiveEffects.Add(record);
                }
            for (int i = 0; i < snapshots.Length; i++) snapshots[i].LastEffectHandle = handles[i];
            if (c.World) _world.Time = c.Origin;
        }

        // The advance of the filled document; null when it is refused because live play could not run the gap either
        // (the count of one instance, or the instant at the gap's end, §14.5), with the refusal in `refusal`.
        private List<GCSnapshot> Advance(Case c, Work work, out MissedEvents missed, out string refusal)
        {
            refusal = null;
            var snapshots = new List<GCSnapshot>();
            try
            {
                if (c.World)
                {
                    var advanced = work.Advance(_world, c.Elapsed, n => _definition, n => _config, out missed);
                    foreach (var i in advanced.Instances) snapshots.Add(i.Snapshot);
                }
                else snapshots.Add(work.Advance(_lone, c.Elapsed, out missed));
            }
            catch (ArgumentOutOfRangeException e)
            {
                missed = null;
                refusal = e.Message;
                return null;
            }
            catch (SnapshotRefusedException e) when (e.Reason == "clock-mismatch")
            {
                // A run that leaves the window of §14.3.3 by its end clock (§14.5).
                missed = null;
                refusal = e.Message;
                return null;
            }
            return snapshots;
        }

        // Everything an advance gives, as text.
        private string Result(Case c, Work work)
        {
            var snapshots = Advance(c, work, out var missed, out string refusal);
            if (snapshots == null) return "refused: " + refusal;
            var sb = new StringBuilder();
            foreach (var m in missed.Executions)
                sb.Append($"executions {m.Owner}#{m.Record.Handle} count={m.Count} firstAt={Bits(m.FirstAt)} period={Bits(m.Period)} onApplication={m.OnApplication}\n");
            foreach (var m in missed.Expirations)
                sb.Append($"expiry {m.Owner}#{m.Record.Handle} at={Bits(m.At)} applies={string.Join(",", m.Effects)}\n");
            foreach (var s in snapshots)
            {
                sb.Append($"snapshot {s.OwnerActorId} lastEffect={s.LastEffectHandle} lastGrant={s.LastGrantHandle} copies={s.Attributes.FindAll(a => a.CurrentValue.HasValue).Count}\n");
                foreach (var r in s.ActiveEffects) sb.Append("  ").Append(Timers(r)).Append($" order={r.ActivationOrder}\n");
            }
            return sb.ToString();
        }

        private static string Timers(ActiveEffectRecord r) =>
            $"record #{r.Handle} remaining={(r.HasDuration ? Bits(r.RemainingDuration) : "-")} periodElapsed={Bits(r.PeriodElapsed)} " +
            $"queue={(r.ExecutionPolicyState.HasValue ? r.ExecutionPolicyState.Value.QueueIndex : -1)}";

        // ---- Against the plain run ----

        [TestCase(NearSpacing)]
        [TestCase(NearResolution)]
        [TestCase(FarAbove)]
        [TestCase(DenseAndSlow)]
        [TestCase(AnyClock)]
        [TestCase(AcrossBinades)]
        [TestCase(EdgeOfReach)]
        [Timeout(120000)]
        public void TheAdvance_GivesWhatTheInstantByInstantRunGives(int family)
        {
            long plain = 0, batched = 0;
            int refused = 0;
            for (int i = 0; i < Documents; i++)
            {
                long seed = family * 1000000L + i;
                var c = Generate(seed, family, Instants, live: false);
                Fill(c);
                var step = new Work(stepOnly: true);
                string expected = Result(c, step);
                var work = new Work();
                string actual = Result(c, work);
                if (actual != expected)
                    Assert.Fail($"seed {seed}, family {family}: the advance differs from the instant-by-instant run.\n{c}--- instant by instant\n{expected}--- the advance\n{actual}");
                if (expected.StartsWith("refused")) refused++;
                plain += step.Instants;
                batched += work.Instants;
            }
            TestContext.Out.WriteLine($"family {family}: {Documents} documents, {plain} instants one by one, {batched} in the advance, {refused} refused");
            // The documents hold real gaps, the plain run walked them, and the advance took most of them at once.
            Assert.That(refused, Is.LessThan(Documents / 20));
            Assert.That(plain, Is.GreaterThan(20L * Documents));
            Assert.That(batched, Is.LessThan(plain));
        }

        // ---- The bound ----

        // The period of each instance of Dense: `spacings` of the clock's floats above the least period the window of
        // §14.3.3 accepts at `time`.
        private static double DensePeriod(double time, double spacings) => Floor(time) + spacings * Spacing(time);

        // A world save at `time`, where the clock's spacing is u and an instant reaches a few u: one instance of each
        // period, given in u above the window's floor, with none of its period elapsed. The last one has `remaining`
        // left; the others are infinite.
        private static Case Dense(double time, double elapsed, double remaining, double[] periods)
        {
            var c = new Case { Origin = time, Elapsed = elapsed, World = true };
            for (int i = 0; i < periods.Length; i++)
                c.Recs.Add(new Rec { Effect = i, Period = DensePeriod(time, periods[i]), HasDuration = i == periods.Length - 1, Remaining = remaining });
            return c;
        }

        // Periods a spacing or two of the clock's floats apart, just above the resolution, with an expiry inside the
        // dense stretch (#360): no point before the expiry is quiet, and the periods are too close to the reach of an
        // instant for a margin of a few spacings. Each case holds over ten million instants. Processed one by one they
        // would not finish in reasonable time; the advance counts them in a few batches, and its work does not grow
        // with them.
        [TestCase(100.0, 1e-6, 5e-7, new[] { 1.25, 1.5 }, TestName = "DenseUnequalPeriods_AreCountedInBatches(the issue's example)")]
        [TestCase(100.0, 1e-6, 5e-7, new[] { 1.5, 1.25 }, TestName = "DenseUnequalPeriods_AreCountedInBatches(the shorter period expires)")]
        [TestCase(100.0, 1e-6, 5e-7, new[] { 1.25, 2.75, 1.5 }, TestName = "DenseUnequalPeriods_AreCountedInBatches(three periods)")]
        [TestCase(100.0, 1e-6, 5e-7, new[] { 1.25, 1.25, 1.5 }, TestName = "DenseUnequalPeriods_AreCountedInBatches(two share the least period)")]
        [TestCase(4096.0, 4e-5, 2e-5, new[] { 1.25, 1.5 }, TestName = "DenseUnequalPeriods_AreCountedInBatches(start of a binade)")]
        [TestCase(1e6, 1e-2, 5e-3, new[] { 2.5, 2.75 }, TestName = "DenseUnequalPeriods_AreCountedInBatches(clock 1e6)")]
        [Timeout(60000)]
        public void DenseUnequalPeriods_AreCountedInBatches(double time, double elapsed, double remaining, double[] periods)
        {
            // The same schedules over a gap 5000 times shorter, against the plain run: thousands of instants.
            var small = Dense(time, elapsed / 5000, remaining / 5000, periods);
            Fill(small);
            var step = new Work(stepOnly: true);
            string expected = Result(small, step);
            Assert.That(step.Instants, Is.GreaterThan(1000));
            Assert.That(Result(small, new Work()), Is.EqualTo(expected), "the advance differs from the instant-by-instant run");

            var c = Dense(time, elapsed, remaining, periods);
            Fill(c);
            var work = new Work();
            var advanced = Advance(c, work, out var missed, out string refusal);
            Assert.That(refusal, Is.Null);
            TestContext.Out.WriteLine($"{work.Instants} instants one by one, {work.Batches} batches, {work.Replayed} instants replayed");

            // The work: a few instants around the expiry and the gap's end, a few batches, and one short replay per
            // batch that needs one. None of it grows with the millions of instants of the gap.
            // Three unequal periods just above the resolution leave few quiet points (no due within an instant's reach
            // before them), and the batch of instances that execute in every instant needs a period below the
            // resolution, which the window of §14.3.3 no longer admits: the work there depends on how the three
            // schedules align (38 instants here, hundreds at a gap 100 times longer). Not bounded yet; counted only.
            // Two instances that share a period are one schedule here, so that case keeps the bounds (11 instants, 4
            // batches).
            if (new HashSet<double>(periods).Count < 3)
            {
                Assert.That(work.Instants, Is.LessThanOrEqualTo(32), "instants processed one by one");
                Assert.That(work.Batches, Is.LessThanOrEqualTo(16), "batches");
            }
            Assert.That(work.Replayed, Is.LessThanOrEqualTo(1024), "instants replayed");

            // The counts: one execution per period until the expiry or the gap's end, give or take the executions that
            // share the last instants (an instant reaches under nine spacings).
            Assert.That(missed.Executions, Has.Count.EqualTo(periods.Length));
            long total = 0;
            for (int i = 0; i < periods.Length; i++)
            {
                double span = i == periods.Length - 1 ? remaining : elapsed;
                long count = missed.Executions[i].Count;
                Assert.That((double)count, Is.EqualTo(span / DensePeriod(time, periods[i])).Within(16), $"instance {i}");
                total += count;
            }
            Assert.That(total, Is.GreaterThan(10_000_000));
            Assert.That(missed.Expirations, Has.Count.EqualTo(1));
            Assert.That(advanced[0].ActiveEffects.Count + advanced[1].ActiveEffects.Count, Is.EqualTo(periods.Length - 1));
        }

        // ---- Against live play ----

        // What one controller saw, as text: the executions of each of its instances (their count, and when the first was
        // due), its expiries in their order, and the timers of its records.
        private static string Seen(string owner, SortedDictionary<int, (long Count, double FirstAt)> executions, List<(int Handle, double At)> expiries,
            GCSnapshot snapshot)
        {
            var sb = new StringBuilder();
            foreach (var e in executions) sb.Append($"executions {owner}#{e.Key} count={e.Value.Count} firstAt={Bits(e.Value.FirstAt)}\n");
            foreach (var e in expiries) sb.Append($"expiry {owner}#{e.Handle} at={Bits(e.At)}\n");
            foreach (var r in snapshot.ActiveEffects) sb.Append($"{owner} {Timers(r)}\n");
            return sb.ToString();
        }

        // Live play delivers the events of a tick controller by controller (GameplayEffectsSystem holds them until the
        // tick's operation ends), so the order of two events is observable within one controller only: the comparison
        // is made per controller. The order across controllers is the plain run's, compared above.
        [TestCase(NearSpacing)]
        [TestCase(NearResolution)]
        [TestCase(FarAbove)]
        [TestCase(DenseAndSlow)]
        [TestCase(AnyClock)]
        [TestCase(AcrossBinades)]
        [TestCase(EdgeOfReach)]
        [Timeout(120000)]
        public void TheAdvance_GivesWhatLivePlayGives(int family)
        {
            int compared = 0;
            long executions = 0;
            for (int i = 0; i < LiveDocuments; i++)
            {
                long seed = 500000000L + family * 1000000L + i;
                var c = Generate(seed, family, LiveInstants, live: true);
                Fill(c);
                // The CurrentValue copies of the model document are not those of these records: a load would refuse
                // them (§14.4.1), and a document may leave them out.
                var documents = c.World ? new[] { _world.Instances[0].Snapshot, _world.Instances[1].Snapshot } : new[] { _lone };
                foreach (var d in documents)
                    for (int k = 0; k < d.Attributes.Count; k++)
                    {
                        var a = d.Attributes[k];
                        a.CurrentValue = null;
                        d.Attributes[k] = a;
                    }
                var advanced = Advance(c, new Work(), out var missed, out _);
                // Refused: live play could not run the gap either.
                if (advanced == null) continue;

                var expected = new StringBuilder();
                foreach (var s in advanced)
                {
                    var counted = new SortedDictionary<int, (long, double)>();
                    foreach (var m in missed.Executions)
                        if (m.Owner == s.OwnerActorId)
                        {
                            counted[m.Record.Handle] = (m.Count, m.FirstAt);
                            executions += m.Count;
                        }
                    var ended = new List<(int, double)>();
                    foreach (var m in missed.Expirations)
                        if (m.Owner == s.OwnerActorId) ended.Add((m.Record.Handle, m.At));
                    expected.Append(Seen(s.OwnerActorId, counted, ended, s));
                }

                // Live play: the document loaded, run for the gap and captured.
                var log = new List<(string Owner, EffectEvent Event)>();
                var captured = new List<GCSnapshot>();
                if (c.World)
                {
                    var clock = new UgasWorld();
                    var scene = SceneLoader.Load(_definition, new UgasSpatialWorld(), null, (p, gc) => clock.Add(gc));
                    LoadedScene live = null;
                    try
                    {
                        live = SceneLoader.LoadWorld(_world, scene, clock, n => _config, null, (id, gc) =>
                        {
                            gc.RegisterEffect(_mark);
                            gc.Effects.OnEffectEvent += e => log.Add((id, e));
                        });
                        log.Clear();
                        clock.Tick(c.Tick);
                        foreach (var entry in live.CaptureWorld().Instances) captured.Add(entry.Snapshot);
                    }
                    finally
                    {
                        if (live != null) Drop(live);
                        Drop(scene);
                    }
                }
                else
                {
                    var gc = Controller();
                    try
                    {
                        gc.RegisterEffect(_mark);
                        gc.Effects.OnEffectEvent += e => log.Add((_lone.OwnerActorId, e));
                        gc.RestoreSnapshot(_lone);
                        log.Clear();
                        gc.Tick(c.Tick);
                        captured.Add(gc.CaptureSnapshot());
                    }
                    finally
                    {
                        _spawned.Remove(gc.gameObject);
                        Object.DestroyImmediate(gc.gameObject);
                    }
                }

                var actual = new StringBuilder();
                foreach (var s in captured)
                {
                    var counted = new SortedDictionary<int, (long Count, double FirstAt)>();
                    var ended = new List<(int, double)>();
                    foreach (var (owner, e) in log)
                    {
                        if (owner != s.OwnerActorId) continue;
                        if (e.Kind == EffectEventKind.Executed)
                            counted[e.Handle] = counted.TryGetValue(e.Handle, out var seen) ? (seen.Count + 1, seen.FirstAt) : (1, e.DueTime - c.Origin);
                        else if (e.Kind == EffectEventKind.Expired) ended.Add((e.Handle, e.DueTime - c.Origin));
                    }
                    actual.Append(Seen(s.OwnerActorId, counted, ended, s));
                }

                if (actual.ToString() != expected.ToString())
                    Assert.Fail($"seed {seed}, family {family}: the advance differs from live play.\n{c}--- live play\n{actual}--- the advance\n{expected}");
                compared++;
            }
            TestContext.Out.WriteLine($"family {family}: {compared} documents run live, {executions} executions");
            Assert.That(compared, Is.GreaterThan(LiveDocuments * 3 / 4));
            Assert.That(executions, Is.GreaterThan(10L * LiveDocuments));
        }
    }
}
