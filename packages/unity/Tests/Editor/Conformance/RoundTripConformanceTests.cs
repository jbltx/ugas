using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using NUnit.Framework;

namespace Jbltx.Ugas.Tests.Editor.Conformance
{
    /// <summary>
    /// The core corpus's round-trip pass (§14.1, core README "The round-trip pass"): the scenarios
    /// <c>run_core_conformance.py --round-trip-corpus DIR</c> rewrote with a save and an immediate restore at
    /// each checked instant, replayed from <c>UGAS_ROUNDTRIP_CORPUS</c>. Observations go to
    /// <c>UGAS_ROUNDTRIP_OUT</c> for <c>run_core_conformance.py --results ... --round-trip</c>. With no corpus
    /// set there is no case: <c>ci/conformance~/run.sh</c> sets both when <c>UGAS_ROUNDTRIP=1</c>.
    /// </summary>
    [TestFixture]
    [Category("RoundTrip")]
    public class RoundTripConformanceTests
    {
        private static readonly SortedDictionary<string, object> Observed = new SortedDictionary<string, object>(StringComparer.Ordinal);

        /// <summary>
        /// Scenario id → why its round trip fails today, on top of <see cref="CoreConformanceTests.KnownFailures"/>
        /// (a scenario that fails plainly fails here too). Measured on a Unity run with spec 1.0.0-draft.24.
        /// </summary>
        internal static readonly Dictionary<string, string> KnownFailures = new Dictionary<string, string>
        {
        };

        private const string NoCorpus = "no-round-trip-corpus";

        private static string Corpus => Environment.GetEnvironmentVariable("UGAS_ROUNDTRIP_CORPUS");

        public static IEnumerable<string> ScenarioIds()
        {
            string dir = Corpus;
            // NUnit fails a source with no case, so an unset corpus yields one case that is ignored.
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return new[] { NoCorpus };
            return Directory.GetFiles(dir, "*.json").Select(Path.GetFileNameWithoutExtension).OrderBy(x => x, StringComparer.Ordinal).ToList();
        }

        [OneTimeSetUp]
        public void ClearObserved() => Observed.Clear();

        [OneTimeTearDown]
        public void WriteObserved()
        {
            if (Observed.Count == 0) return;
            string env = Environment.GetEnvironmentVariable("UGAS_ROUNDTRIP_OUT");
            string file = !string.IsNullOrEmpty(env) ? Path.GetFullPath(env)
                : Path.Combine(Path.GetDirectoryName(CorpusPaths.ObservedOut), "roundtrip-observed.json");
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllText(file, MiniJson.Write(Observed.ToDictionary(kv => kv.Key, kv => kv.Value)));
            UnityEngine.Debug.Log($"[UGAS conformance] wrote {Observed.Count} round-trip scenarios to {file}");
        }

        [TestCaseSource(nameof(ScenarioIds))]
        public void Scenario(string id)
        {
            if (id == NoCorpus) Assert.Ignore("UGAS_ROUNDTRIP_CORPUS is not set; ci/conformance~/run.sh sets it when UGAS_ROUNDTRIP=1");
            var s = Conformance.Scenario.LoadFile(Path.Combine(Path.GetFullPath(Corpus), id + ".json"));
            var failures = new List<string>();
            List<object> observed;
            using (var world = WorldBuilder.Build(s))
            {
                observed = ScenarioDriver.Run(s, world, StepMode.Landing);
                Observed[id] = observed;
            }
            for (int i = 0; i < s.Expect.Count; i++)
                ObservationCompare.Expectation(s.Expect[i], observed[i], $"expect[{i}] {s.Expect[i]["check"]}", failures);

            string report = string.Join("\n", failures);
            string reason = KnownFailures.TryGetValue(id, out var r) ? r
                : CoreConformanceTests.KnownFailures.TryGetValue(id, out var c) ? c : null;
            if (reason != null)
            {
                if (failures.Count == 0 && KnownFailures.ContainsKey(id)) Assert.Fail($"{id} round trip passes now: remove it from KnownFailures ({reason})");
                if (failures.Count > 0) Assert.Ignore($"Known failure: {reason}\n{report}");
                return;
            }
            if (failures.Count > 0) Assert.Fail(report);
        }
    }
}
