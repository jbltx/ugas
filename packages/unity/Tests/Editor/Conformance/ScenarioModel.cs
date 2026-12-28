using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.CompilerServices;
using NUnit.Framework;
using NUnit.Framework.Interfaces;
using NUnit.Framework.Internal;

namespace Jbltx.Ugas.Tests.Editor.Conformance
{
    /// <summary>
    /// Ignores a test or fixture when the spec corpus is missing, as in a UPM install of the package alone.
    /// </summary>
    [AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, Inherited = true)]
    internal sealed class RequiresSpecCorpusAttribute : NUnitAttribute, IApplyToTest
    {
        public void ApplyToTest(Test test)
        {
            if (test.RunState == RunState.NotRunnable || CorpusPaths.Available) return;
            test.RunState = RunState.Ignored;
            test.Properties.Set(PropertyNames.SkipReason, CorpusPaths.MissingReason);
        }
    }

    /// <summary>
    /// Where the corpus is read from: <c>UGAS_SPEC_DIR</c>, else the root of the monorepo this package lives in
    /// (<c>&lt;package&gt;/../..</c>).
    /// </summary>
    internal static class CorpusPaths
    {
        public static string SpecRoot
        {
            get
            {
                string env = Environment.GetEnvironmentVariable("UGAS_SPEC_DIR");
                if (!string.IsNullOrEmpty(env)) return Path.GetFullPath(env);
                return Path.GetFullPath(Path.Combine(RepoRoot(), "..", ".."));
            }
        }

        /// <summary>Whether the spec corpus is there: false when the package is installed on its own.</summary>
        public static bool Available => Directory.Exists(CoreDir);

        public static string MissingReason => $"UGAS spec corpus not found at {SpecRoot}; set UGAS_SPEC_DIR or run from the jbltx/ugas checkout";

        /// <summary>Ignores the calling test when the spec corpus is missing.</summary>
        public static void RequireCorpus()
        {
            if (!Available) Assert.Ignore(MissingReason);
        }

        public static string CoreDir => Path.Combine(SpecRoot, "conformance", "core");

        public static string PackEntitiesDir(string pack) => Path.Combine(SpecRoot, "genres", pack, "entities");

        public static string ObservedOut
        {
            get
            {
                string env = Environment.GetEnvironmentVariable("UGAS_OBSERVED_OUT");
                if (!string.IsNullOrEmpty(env)) return Path.GetFullPath(env);
                return Path.Combine(RepoRoot(), "ci", "conformance~", "out", "observed.json");
            }
        }

        public static string RepoRoot([CallerFilePath] string thisFile = "") =>
            Path.GetFullPath(Path.Combine(Path.GetDirectoryName(thisFile), "..", "..", ".."));

        /// <summary>
        /// The engine corpus (series E: several controllers, activation): <c>UGAS_ENGINE_CORPUS</c>, else the
        /// vendored <c>conformance/engine</c> of <see cref="SpecRoot"/>.
        /// </summary>
        public static string EngineDir
        {
            get
            {
                string env = Environment.GetEnvironmentVariable("UGAS_ENGINE_CORPUS");
                if (!string.IsNullOrEmpty(env)) return Path.GetFullPath(env);
                string dir = Path.Combine(SpecRoot, "conformance", "engine");
                return Directory.Exists(dir) ? dir : null;
            }
        }

        /// <summary>The genres next to the engine corpus (<c>&lt;spec&gt;/conformance/engine</c> → <c>&lt;spec&gt;/genres</c>), else the vendored ones.</summary>
        public static string EnginePackRoot
        {
            get
            {
                if (EngineDir == null) return null;
                string genres = Path.GetFullPath(Path.Combine(EngineDir, "..", "..", "genres"));
                return Directory.Exists(genres) ? genres : Path.Combine(SpecRoot, "genres");
            }
        }

        public static string EngineObservedOut
        {
            get
            {
                string env = Environment.GetEnvironmentVariable("UGAS_ENGINE_OUT");
                if (!string.IsNullOrEmpty(env)) return Path.GetFullPath(env);
                return Path.Combine(Path.GetDirectoryName(ObservedOut), "engine-observed.json");
            }
        }

        public static List<string> ManifestIds() => ManifestIds(CoreDir);

        public static List<string> ManifestIds(string dir)
        {
            var ids = new List<string>();
            if (dir == null) return ids;
            string file = Path.Combine(dir, "manifest.json");
            if (!File.Exists(file)) return ids;
            var root = (Dictionary<string, object>)MiniJson.Parse(File.ReadAllText(file));
            foreach (var id in (List<object>)root["scenarios"]) ids.Add((string)id);
            return ids;
        }
    }

    /// <summary>A parsed scenario. Fields keep the corpus's JSON names; see the corpus README.</summary>
    internal sealed class Scenario
    {
        public string Id;
        public Dictionary<string, object> World;  // inline world, or null
        public Dictionary<string, object> Pack;   // pack world, or null
        public List<TimelineEntry> Timeline = new List<TimelineEntry>();
        public double Duration;
        public List<Dictionary<string, object>> Expect = new List<Dictionary<string, object>>();

        public static Scenario Load(string id) => LoadFile(Path.Combine(CorpusPaths.CoreDir, id + ".json"));

        public static Scenario LoadEngine(string id) => LoadFile(Path.Combine(CorpusPaths.EngineDir, id + ".json"));

        /// <summary>Loads a scenario from any file in the corpus format (the authoring evals' <c>checks/</c> use it too).</summary>
        public static Scenario LoadFile(string path)
        {
            var d = (Dictionary<string, object>)MiniJson.Parse(File.ReadAllText(path));
            var s = new Scenario
            {
                Id = (string)d["id"],
                World = d.TryGetValue("world", out var w) ? (Dictionary<string, object>)w : null,
                Pack = d.TryGetValue("pack", out var p) ? (Dictionary<string, object>)p : null,
                Duration = Num(d["duration"]),
            };
            int index = 0;
            foreach (var o in (List<object>)d["timeline"])
            {
                var e = (Dictionary<string, object>)o;
                s.Timeline.Add(new TimelineEntry
                {
                    Index = index++,
                    At = Num(e["at"]),
                    Apply = e.TryGetValue("apply", out var ap) ? (string)ap : null,
                    Level = e.TryGetValue("level", out var lv) ? (int)Num(lv) : 1,
                    Activate = e.TryGetValue("activate", out var ac) ? (string)ac : null,
                    Seed = e.TryGetValue("seed", out var sd) ? WorldBuilder.ParseSeed(sd) : (ulong?)null,
                    Id = e.TryGetValue("id", out var tid) ? (string)tid : null,
                    RemoveAt = e.TryGetValue("remove_at", out var r) ? Num(r) : (double?)null,
                    CancelAt = e.TryGetValue("cancel_at", out var c) ? Num(c) : (double?)null,
                    Target = e.TryGetValue("target", out var tg) ? (string)tg : null,
                    Source = e.TryGetValue("source", out var src) ? (string)src : null,
                    Controller = e.TryGetValue("controller", out var ct) ? (string)ct : null,
                    Move = e.TryGetValue("move", out var mv) ? (string)mv : null,
                    To = e.TryGetValue("to", out var to) ? (List<object>)to : null,
                    Origin = e.TryGetValue("origin", out var origin) ? (List<object>)origin : null,
                    Evaluate = e.TryGetValue("evaluate", out var ev) ? (string)ev : null,
                    Save = e.TryGetValue("save", out var sv) ? (string)sv : null,
                    Restore = e.TryGetValue("restore", out var rs) ? (string)rs : null,
                    Load = e.TryGetValue("load", out var ld) ? (Dictionary<string, object>)ld : null,
                    Grant = e.TryGetValue("grant", out var gr) ? (string)gr : null,
                    Input = e.TryGetValue("input", out var inp) ? (string)inp : null,
                    UngrantAt = e.TryGetValue("ungrant_at", out var ua) ? Num(ua) : (double?)null,
                    Trigger = e.TryGetValue("trigger", out var tr) ? (string)tr : null,
                    Ungrant = e.TryGetValue("ungrant", out var ug) ? (string)ug : null,
                    Handle = e.TryGetValue("handle", out var hd) ? (Dictionary<string, object>)hd : null,
                    Destroy = e.TryGetValue("destroy", out var ds) ? (string)ds : null,
                    Unload = e.TryGetValue("unload", out var ul) ? (string)ul : null,
                    Advance = e.TryGetValue("advance", out var adv) ? adv : null,
                    By = e.TryGetValue("by", out var by) ? Num(by) : (double?)null,
                    As = e.TryGetValue("as", out var asName) ? (string)asName : null,
                    Timestamp = e.TryGetValue("timestamp", out var ts) ? Num(ts) : (double?)null,
                    ExpectedTime = e.TryGetValue("expected_time", out var et) ? Num(et) : (double?)null,
                });
            }
            foreach (var o in (List<object>)d["expect"]) s.Expect.Add((Dictionary<string, object>)o);
            return s;
        }

        public static double Num(object o) => Convert.ToDouble(o, CultureInfo.InvariantCulture);

        public TimelineEntry Entry(string id)
        {
            foreach (var e in Timeline) if (e.Id == id) return e;
            throw new InvalidOperationException($"{Id}: no timeline entry with id '{id}'");
        }
    }

    internal sealed class TimelineEntry
    {
        public int Index;
        public double At;
        /// <summary>The effect applied, or null for an activation.</summary>
        public string Apply;
        /// <summary>With `apply`: the Level the application is made at (§9.9). Omitted: 1.</summary>
        public int Level = 1;
        /// <summary>The ability activated (engine part), or null for an application.</summary>
        public string Activate;
        /// <summary>`seed` on an `activate` entry: the attempt's PredictionKey.Seed, Sub 0 (§9.5 rule 3); null: none.</summary>
        public ulong? Seed;
        public string Id;
        public double? RemoveAt;
        public double? CancelAt;
        /// <summary>Several controllers: the controller an effect goes to, or the target an activation carries.</summary>
        public string Target;
        /// <summary>Several controllers: the instigator of an application (null: the target itself).</summary>
        public string Source;
        /// <summary>Several controllers: the controller that activates.</summary>
        public string Controller;

        /// <summary>Scene part: the controller a `move` entry sets the anchor of, and where (`to`).</summary>
        public string Move;
        public List<object> To;
        /// <summary>With `apply`: the WorldOrigin the application supplies (§9.9, §17.3), or null.</summary>
        public List<object> Origin;
        /// <summary>Scene part: `evaluate: "regions"`, one §17.4 evaluation.</summary>
        public string Evaluate;

        /// <summary>Series S: capture the controller as the snapshot of this name (§14.2).</summary>
        public string Save;
        /// <summary>Series S: restore the snapshot of this name in place (§14.4).</summary>
        public string Restore;
        /// <summary>Series S: load this GCSnapshot document in place (§14.4, §14.4.1).</summary>
        public Dictionary<string, object> Load;

        /// <summary>A grant made by title code (`GrantAbility`, §4.5): the ability's name, at <see cref="Level"/>.</summary>
        public string Grant;
        /// <summary>With `grant`: the Input Action bound to the grant (InputID), or null.</summary>
        public string Input;
        /// <summary>With `grant`: when `RemoveAbility` removes the grant it made, with the explicit removals.</summary>
        public double? UngrantAt;
        /// <summary>Engine part: an Input Action that triggers on the controller (§11.9 rule 4).</summary>
        public string Trigger;
        /// <summary>Engine part: `RemoveAbility` on the grant of this ability that <see cref="Handle"/> names.</summary>
        public string Ungrant;
        /// <summary>With `activate` or `ungrant`: one grant, as {held_by, entry?}, {grant} or {position}.</summary>
        public Dictionary<string, object> Handle;

        /// <summary>Engine part: the controller the title destroys at this time (§4.3).</summary>
        public string Destroy;
        /// <summary>`unload`: the Name of the scene to unload (§18.3).</summary>
        public string Unload;

        /// <summary>Series S: the document to advance offline (§14.5): a save's or an earlier advance's name, or an inline GCSnapshot.</summary>
        public object Advance;
        /// <summary>With `advance`: the elapsed time.</summary>
        public double? By;
        /// <summary>With `advance`: the name of the advanced document.</summary>
        public string As;
        /// <summary>With `advance`: the clock reading written as CaptureTimestamp, or null to remove it.</summary>
        public double? Timestamp;
        /// <summary>With `load` of a world save: the expected time the host gives the load (§14.6 rule 10), or null for none.</summary>
        public double? ExpectedTime;

        /// <summary>A save, a restore, a load or an advance: processed after everything else of its instant (step 5).</summary>
        public bool IsPersistence => Save != null || Restore != null || Load != null || Advance != null;

        /// <summary>The controller this entry acts on (null with a single controller).</summary>
        public string Actor => Activate != null || Trigger != null || Ungrant != null ? Controller : Move ?? Destroy ?? Target;
    }
}
