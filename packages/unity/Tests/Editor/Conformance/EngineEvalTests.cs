using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using NUnit.Framework;
using Jbltx.Ugas.Runtime;
using Jbltx.Ugas.Editor;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor.Conformance
{
    /// <summary>
    /// The engine layer of the spec's authoring evals (<c>evals/authoring</c>): each task's pack goes
    /// through the real importer, then its <c>checks/</c> scenarios are replayed on this runtime with the
    /// pack as pack root. Passing in the spec's Python runner and failing here points at the engine.
    /// </summary>
    /// <remarks>
    /// Input is each task's <c>reference/</c> (under <c>evals/authoring/tasks</c> at the spec root), or,
    /// with <c>UGAS_EVAL_RUNS=&lt;dir&gt;</c>, an agent run laid out as <c>&lt;dir&gt;/&lt;task id&gt;/ugas/&lt;pack&gt;/entities</c>.
    /// <c>UGAS_EVAL_OUT</c> receives a report with the keys of <c>run_authoring_evals.py --json</c>; its
    /// stages are <c>import</c> (the importer rejected a file) and <c>behaviour</c> (a check mismatched).
    /// </remarks>
    [TestFixture]
    [RequiresSpecCorpus]
    [Category("EngineEvals")]
    public class EngineEvalTests
    {
        private static readonly SortedDictionary<string, Dictionary<string, object>> Results =
            new SortedDictionary<string, Dictionary<string, object>>(StringComparer.Ordinal);

        // The spec keeps the tasks under evals/authoring/tasks.
        private static string TasksDir => Path.Combine(CorpusPaths.SpecRoot, "evals", "authoring", "tasks");
        private static string RunsDir
        {
            get
            {
                string env = Environment.GetEnvironmentVariable("UGAS_EVAL_RUNS");
                return string.IsNullOrEmpty(env) ? null : Path.GetFullPath(env);
            }
        }

        public static IEnumerable<string> TaskIds() =>
            Directory.Exists(TasksDir)
                ? Directory.GetDirectories(TasksDir).Select(Path.GetFileName).OrderBy(n => n, StringComparer.Ordinal)
                : Enumerable.Empty<string>();

        [OneTimeSetUp]
        public void ClearResults() => Results.Clear();

        [OneTimeTearDown]
        public void WriteReport()
        {
            string file = Environment.GetEnvironmentVariable("UGAS_EVAL_OUT");
            if (string.IsNullOrEmpty(file) || Results.Count == 0) return;
            var tasks = Results.Values.Cast<object>().ToList();
            var report = new Dictionary<string, object>
            {
                ["mode"] = RunsDir == null ? "reference" : "outputs",
                ["version"] = UgasSpec.Version,
                ["tasks"] = tasks,
                ["passed"] = Results.Values.Count(r => (bool)r["passed"]),
                ["total"] = Results.Count,
            };
            file = Path.GetFullPath(file);
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllText(file, MiniJson.Write(report));
            Debug.Log($"[UGAS engine evals] wrote {Results.Count} tasks to {file}");
        }

        [Test]
        public void Tasks_AreVendored()
        {
            Assert.That(TaskIds(), Is.Not.Empty, $"no tasks under {TasksDir}; run ci/conformance~/sync.sh");
        }

        /// <summary>A run may hold a subset of the tasks, but not none: a wrong path would otherwise skip every task.</summary>
        [Test]
        public void Run_HoldsAtLeastOneTask()
        {
            if (RunsDir == null) Assert.Ignore("UGAS_EVAL_RUNS is not set");
            Assert.That(Directory.Exists(RunsDir), $"UGAS_EVAL_RUNS: {RunsDir} does not exist");
            Assert.That(TaskIds().Any(id => Directory.Exists(Path.Combine(RunsDir, id))),
                $"UGAS_EVAL_RUNS: {RunsDir} holds none of the tasks under {TasksDir}");
        }

        /// <summary>Agent outputs name the spec release they were written against; the import does not grade it.</summary>
        [Test]
        public void Import_AcceptsAnOlderSchemaVersion()
        {
            const string effect = "$schema: https://ugas.jbltx.com/v1.0.0-draft.15/schemas/gameplay_effect.json\n" +
                                  "name: GE_Old\ndurationPolicy: Instant\nmodifiers:\n  - attribute: Health\n    operation: Add\n" +
                                  "    magnitude:\n      type: ScalableFloat\n      value: -5\n";
            var built = UgasSpecImporter.BuildAll(effect, "effect_old.yaml", out var errors);
            try
            {
                Assert.That(errors, Is.Empty);
                Assert.That(built, Has.Count.EqualTo(1));
            }
            finally
            {
                foreach (var o in built) UnityEngine.Object.DestroyImmediate(o);
            }
        }

        [TestCaseSource(nameof(TaskIds))]
        public void Task(string id)
        {
            string taskDir = Path.Combine(TasksDir, id);
            var task = (Dictionary<string, object>)MiniJson.Parse(File.ReadAllText(Path.Combine(taskDir, "task.json")));
            string pack = (string)task["pack"];
            string packRoot = RunsDir == null
                ? Path.Combine(taskDir, "reference", "ugas")
                : Path.Combine(RunsDir, id, "ugas");
            string entities = Path.Combine(packRoot, pack, "entities");
            // A run holds the tasks its agent was given; tasks added to the set since are not part of it.
            if (RunsDir != null && !Directory.Exists(Path.Combine(RunsDir, id)))
                Assert.Ignore($"{id}: not in {RunsDir}");

            var importFailures = Import(entities, pack);
            List<object> behaviourFailures = null;
            int passed = 0, total = 0;
            if (Directory.Exists(entities))
                behaviourFailures = Replay(Path.Combine(taskDir, "checks"), packRoot, ref passed, ref total);
            else
                foreach (var check in CheckFiles(Path.Combine(taskDir, "checks")))
                    total += Conformance.Scenario.LoadFile(check).Expect.Count;

            bool ok = importFailures.Count == 0 && behaviourFailures != null && behaviourFailures.Count == 0;
            Results[id] = new Dictionary<string, object>
            {
                ["id"] = id,
                ["passed"] = ok,
                ["stages"] = new Dictionary<string, object> { ["import"] = importFailures, ["behaviour"] = behaviourFailures },
                ["checks_passed"] = passed,
                ["checks_total"] = total,
            };

            if (ok) return;
            var lines = importFailures.Select(f => $"import: {f}").ToList();
            lines.AddRange(behaviourFailures == null
                ? new[] { "behaviour: not run" }
                : behaviourFailures.Select(f => $"behaviour: {f}"));
            Assert.Fail($"{id} ({passed}/{total} checks)\n" + string.Join("\n", lines));
        }

        private static IEnumerable<string> CheckFiles(string dir) =>
            Directory.GetFiles(dir, "*.json").OrderBy(f => f, StringComparer.Ordinal);

        /// <summary>
        /// Runs every entity file of the pack through <see cref="Jbltx.Ugas.Editor.UgasSpecImporter.BuildAll"/>,
        /// the conversion its <c>OnImportAsset</c> performs. Every error it reports, every exception and every
        /// file that yields no entity is a failure. The AssetDatabase is not used: the CI project sits inside
        /// the package it tests, so an asset import there loops on the project's own files.
        /// </summary>
        private static List<object> Import(string entities, string pack)
        {
            var failures = new List<object>();
            if (!Directory.Exists(entities))
            {
                failures.Add($"no directory ugas/{pack}/entities/");
                return failures;
            }
            var files = Directory.GetFiles(entities, "*.yaml").OrderBy(f => f, StringComparer.Ordinal).ToList();
            if (files.Count == 0) failures.Add($"no .yaml entity file in ugas/{pack}/entities/");
            foreach (string file in files)
            {
                string name = Path.GetFileName(file);
                try
                {
                    var built = UgasSpecImporter.BuildAll(File.ReadAllText(file), name, out var errors);
                    foreach (var e in errors) failures.Add($"{name}: {e}");
                    if (built.Count == 0 && errors.Count == 0) failures.Add($"{name}: imported to no entity");
                    foreach (var o in built) if (o != null) UnityEngine.Object.DestroyImmediate(o);
                }
                catch (Exception e)
                {
                    failures.Add($"{name}: import threw {e.GetType().Name}: {e.Message}");
                }
            }
            return failures;
        }

        /// <summary>Replays every check on the pack, counting expectations as the Python runner does.</summary>
        private static List<object> Replay(string checksDir, string packRoot, ref int passed, ref int total)
        {
            var failures = new List<object>();
            var notes = new List<object>();
            foreach (string path in CheckFiles(checksDir))
            {
                var s = Conformance.Scenario.LoadFile(path);
                total += s.Expect.Count;
                List<object> observed;
                try
                {
                    using (var world = WorldBuilder.Build(s, packRoot))
                    {
                        observed = ScenarioDriver.Run(s, world, StepMode.Landing);
                        foreach (var u in world.Unsupported) notes.Add($"{s.Id}: dropped, not expressible in this runtime: {u}");
                    }
                }
                catch (Exception e)
                {
                    failures.Add($"{s.Id}: could not be evaluated ({e.GetType().Name}: {e.Message})");
                    continue;
                }
                for (int i = 0; i < s.Expect.Count; i++)
                {
                    var problems = new List<string>();
                    ObservationCompare.Expectation(s.Expect[i], observed[i], $"{s.Id}: expect[{i + 1}] {s.Expect[i]["check"]}", problems);
                    if (problems.Count == 0) passed++;
                    failures.AddRange(problems);
                }
            }
            // Dropped fields explain a mismatch; on their own they are not one.
            if (failures.Count > 0) failures.AddRange(notes);
            return failures;
        }
    }
}
