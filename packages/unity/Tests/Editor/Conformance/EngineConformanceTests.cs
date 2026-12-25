using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using NUnit.Framework;

namespace Jbltx.Ugas.Tests.Editor.Conformance
{
    /// <summary>
    /// The engine conformance scenarios (series E: several controllers, AttributeBased magnitudes read
    /// from another controller, ability activation), replayed from the vendored corpus
    /// (<c>conformance/engine</c> at the spec root) or from <c>UGAS_ENGINE_CORPUS</c>. Each scenario runs with
    /// landing steps, then with small fixed steps and one large jump, which must observe the same.
    /// Observations go to <c>engine-observed.json</c> for the spec's <c>run_core_conformance.py --results</c>.
    /// </summary>
    [TestFixture]
    [RequiresSpecCorpus]
    [Category("EngineConformance")]
    public class EngineConformanceTests
    {
        private static readonly SortedDictionary<string, object> Observed = new SortedDictionary<string, object>(StringComparer.Ordinal);

        /// <summary>Scenario id → why it fails today. Remove an entry when its fix lands.</summary>
        internal static readonly Dictionary<string, string> KnownFailures = new Dictionary<string, string>
        {
            // Effect grants (draft.21, §9.8): grant handles, InputID fan-out and RemoveAbility(handle) are in; effects grant nothing yet

            // Controller destruction (draft.22)

            // Kept source values (draft.22)

            // Random streams of several controllers and of activations, world saves (draft.24)

            // Area applications, scene unload (draft.25)
        };

        public static IEnumerable<string> ScenarioIds() => CorpusPaths.ManifestIds(CorpusPaths.EngineDir);

        [OneTimeSetUp]
        public void ClearObserved() => Observed.Clear();

        [OneTimeTearDown]
        public void WriteObserved()
        {
            if (Observed.Count == 0) return;
            string file = CorpusPaths.EngineObservedOut;
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllText(file, MiniJson.Write(Observed.ToDictionary(kv => kv.Key, kv => kv.Value)));
            UnityEngine.Debug.Log($"[UGAS engine conformance] wrote {Observed.Count} scenarios to {file}");
        }

        [TestCaseSource(nameof(ScenarioIds))]
        public void Scenario(string id)
        {
            var s = Conformance.Scenario.LoadEngine(id);
            var failures = new List<string>();
            var notes = new List<string>();
            List<object> landing;
            try
            {
                using (var world = WorldBuilder.Build(s, CorpusPaths.EnginePackRoot))
                {
                    landing = ScenarioDriver.Run(s, world, StepMode.Landing);
                    Observed[id] = landing;
                    foreach (var mode in new[] { StepMode.Fixed, StepMode.Jump })
                    {
                        var other = ScenarioDriver.Run(s, world, mode);
                        for (int i = 0; i < s.Expect.Count; i++)
                        {
                            string diff = ObservationCompare.Diff(landing[i], other[i]);
                            if (diff != null) failures.Add($"expect[{i}] {mode} run differs from Landing{diff}");
                        }
                    }
                    foreach (var u in world.Unsupported) notes.Add($"not expressible in this runtime: {u}");
                }
            }
            catch (Exception e) when (KnownFailures.TryGetValue(id, out var thrown))
            {
                // The driver cannot run a scenario that needs a missing feature to the end (e.g. a world load that
                // creates a controller a later entry names). The runner still reads one observation per expectation.
                Observed[id] = new List<object>(new object[s.Expect.Count]);
                Assert.Ignore($"Known failure: {thrown}\n{e.Message}");
                return;
            }

            for (int i = 0; i < s.Expect.Count; i++)
                ObservationCompare.Expectation(s.Expect[i], landing[i], $"expect[{i}] {s.Expect[i]["check"]}", failures);

            if (failures.Count > 0) failures.AddRange(notes);
            string report = string.Join("\n", failures);
            if (KnownFailures.TryGetValue(id, out var reason))
            {
                if (failures.Count == 0) Assert.Fail($"{id} passes now: remove it from KnownFailures ({reason})");
                Assert.Ignore($"Known failure: {reason}\n{report}");
            }
            if (failures.Count > 0) Assert.Fail(report);
        }

        /// <summary>
        /// <c>cancel_at</c> cancels the attempt its entry started (README "Engine parts"): an attempt that ended
        /// and was followed by another activation is not cancelled through the later one.
        /// </summary>
        [Test]
        public void CancelAtIgnoresALaterAttempt()
        {
            string file = Path.Combine(Path.GetTempPath(), "ugas-cancel-at-later-attempt.json");
            File.WriteAllText(file, @"{
  ""id"": ""driver-cancel-at-later-attempt"",
  ""series"": ""E"",
  ""pack"": { ""name"": ""combat"", ""controller"": ""GC_PlayerCharacter"" },
  ""timeline"": [
    { ""id"": ""first"", ""at"": 1, ""activate"": ""GA_HeavyAttack"", ""cancel_at"": 3.1 },
    { ""id"": ""second"", ""at"": 3, ""activate"": ""GA_HeavyAttack"" }
  ],
  ""duration"": 4,
  ""expect"": [
    { ""check"": ""activation"", ""id"": ""second"", ""outcome"": ""activated"" },
    { ""check"": ""active"", ""at"": 3.2, ""ability"": ""GA_HeavyAttack"", ""active"": true }
  ]
}");
            try
            {
                var s = Conformance.Scenario.LoadFile(file);
                using (var world = WorldBuilder.Build(s, CorpusPaths.EnginePackRoot))
                {
                    var observed = ScenarioDriver.Run(s, world, StepMode.Landing);
                    var failures = new List<string>();
                    for (int i = 0; i < s.Expect.Count; i++)
                        ObservationCompare.Expectation(s.Expect[i], observed[i], $"expect[{i}]", failures);
                    Assert.IsEmpty(failures, string.Join("\n", failures));
                }
            }
            finally { File.Delete(file); }
        }

        /// <summary>
        /// A pack entry's <c>attributes</c> does not reach another controller: an unrestricted controller after a
        /// restricted one keeps its WeaponDamage startup modifiers (10 x 1.5 x 1.2 = 18), whatever the order.
        /// </summary>
        [TestCase("restricted-first")]
        [TestCase("unrestricted-first")]
        public void PackAttributesRestrictionDoesNotStripOtherControllers(string order)
        {
            string restricted = @"{ ""id"": ""small"", ""controller"": ""GC_PlayerCharacter"", ""attributes"": [""Health"", ""MaxHealth""] }";
            string full = @"{ ""id"": ""hero"", ""controller"": ""GC_PlayerCharacter"" }";
            string controllers = order == "restricted-first" ? restricted + ", " + full : full + ", " + restricted;
            string file = Path.Combine(Path.GetTempPath(), "ugas-pack-scope-" + order + ".json");
            File.WriteAllText(file, @"{
  ""id"": ""driver-pack-scope-" + order + @""",
  ""series"": ""E"",
  ""pack"": { ""name"": ""rpg"", ""controllers"": [ " + controllers + @" ] },
  ""timeline"": [],
  ""duration"": 1,
  ""expect"": [
    { ""check"": ""state"", ""at"": 0, ""controller"": ""hero"", ""current"": { ""WeaponDamage"": 18 } },
    { ""check"": ""state"", ""at"": 0, ""controller"": ""small"", ""current"": { ""Health"": 200 } }
  ]
}");
            try
            {
                var s = Conformance.Scenario.LoadFile(file);
                using (var world = WorldBuilder.Build(s, CorpusPaths.EnginePackRoot))
                {
                    var observed = ScenarioDriver.Run(s, world, StepMode.Landing);
                    var failures = new List<string>();
                    for (int i = 0; i < s.Expect.Count; i++)
                        ObservationCompare.Expectation(s.Expect[i], observed[i], $"expect[{i}]", failures);
                    Assert.IsEmpty(failures, string.Join("\n", failures));
                }
            }
            finally { File.Delete(file); }
        }
    }
}
