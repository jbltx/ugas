using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using NUnit.Framework;

namespace Jbltx.Ugas.Tests.Editor.Conformance.Behavior
{
    /// <summary>
    /// The UGAS behaviour corpus (spec <c>conformance/behavior</c>), one case per <c>scenarios.txt</c> id.
    /// Each step runs through the model's <see cref="IBehaviorAdapter"/>, its observation (plus
    /// <c>error</c>) is compared strictly with the step's <c>expect</c>, and every scenario's observations
    /// are written to <c>behavior-observed.json</c> for the spec's <c>run_behavior_conformance.py --results</c>.
    /// </summary>
    [TestFixture]
    [RequiresSpecCorpus]
    [Category("Conformance")]
    public class BehaviorConformanceTests
    {
        private static readonly SortedDictionary<string, object> Observed = new SortedDictionary<string, object>(StringComparer.Ordinal);

        /// <summary>Scenario id → why it fails today. Remove an entry when its fix lands.</summary>
        internal static readonly Dictionary<string, string> KnownFailures = new Dictionary<string, string>
        {
        };

        public static IEnumerable<string> ScenarioIds() => BehaviorScenario.ManifestIds();

        [OneTimeSetUp]
        public void ClearObserved() => Observed.Clear();

        [OneTimeTearDown]
        public void WriteObserved()
        {
            if (Observed.Count == 0) return;
            string file = BehaviorScenario.ObservedOut;
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllText(file, MiniJson.Write(Observed.ToDictionary(kv => kv.Key, kv => kv.Value)));
            UnityEngine.Debug.Log($"[UGAS conformance] wrote {Observed.Count} behaviour scenarios to {file}");
        }

        [Test]
        public void Manifest_IsNotEmpty()
        {
            Assert.That(ScenarioIds(), Is.Not.Empty, $"no scenarios found under {BehaviorScenario.Dir}");
        }

        [TestCaseSource(nameof(ScenarioIds))]
        public void Scenario(string id)
        {
            var s = BehaviorScenario.Load(id);
            var observations = new List<object>();
            var failures = new List<string>();
            var adapter = BehaviorAdapters.For(s.Model);
            string unsupported = null;
            try { adapter.Init(s.Initial); }
            catch (BehaviorUnsupported e) { unsupported = e.Message; }

            for (int i = 0; i < s.Steps.Count; i++)
            {
                var step = s.Steps[i];
                Dictionary<string, object> obs;
                if (unsupported != null)
                {
                    // One observation per step keeps the runner's count check; it fails on the first assertion.
                    obs = new Dictionary<string, object> { ["error"] = "unsupported: " + unsupported };
                }
                else
                {
                    string error = null;
                    try { adapter.Do(step.Op, step.Args); }
                    catch (BehaviorError e) { error = e.Message; }
                    // An op or argument the adapter cannot express (a new fixture op, a seed that is not a 64-bit
                    // number) is observed as an error, so the step still has its observation and KnownFailures applies.
                    catch (Exception e) when (!(e is BehaviorUnsupported)) { error = $"unsupported: {e.GetType().Name}: {e.Message}"; }
                    obs = adapter.Observe();
                    obs["error"] = error;
                }
                observations.Add(obs);

                var expected = new Dictionary<string, object> { ["error"] = step.Error };
                if (step.Expect != null) foreach (var kv in step.Expect) expected[kv.Key] = kv.Value;
                foreach (var kv in expected)
                    if (!obs.TryGetValue(kv.Key, out var actual) || !BehaviorScenario.JsonEqual(actual, kv.Value))
                        failures.Add($"step {i + 1} ({step.Op}), {kv.Key}: expected {MiniJson.Write(kv.Value)}, got {(obs.ContainsKey(kv.Key) ? MiniJson.Write(actual) : "<missing>")}");
            }
            (adapter as IDisposable)?.Dispose();
            Observed[id] = observations;
            Assert.That(observations.Count, Is.EqualTo(s.Steps.Count));

            string report = string.Join("\n", failures);
            if (KnownFailures.TryGetValue(id, out var reason))
            {
                if (failures.Count == 0) Assert.Fail($"{id} passes now: remove it from KnownFailures ({reason})");
                Assert.Ignore($"Known failure: {reason}\n{report}");
            }
            if (failures.Count > 0) Assert.Fail(report);
        }
    }
}
