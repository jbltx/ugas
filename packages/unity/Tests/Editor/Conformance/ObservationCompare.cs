using System;
using System.Collections.Generic;
using System.Globalization;

namespace Jbltx.Ugas.Tests.Editor.Conformance
{
    /// <summary>
    /// Compares observations with expectations, and runs at different step sizes with each other.
    /// Numbers (attribute values, event times) are equal within an absolute or relative tolerance,
    /// whichever is larger; counts, outcomes, event names and booleans are exact.
    /// </summary>
    internal static class ObservationCompare
    {
        /// <summary>
        /// Tolerance for this float runtime against the corpus (the corpus's own is 1e-9, for doubles).
        /// Pass the same value to <c>run_core_conformance.py --rel-tol/--abs-tol</c>.
        /// </summary>
        public const double Tolerance = 1e-6;

        public static void Expectation(Dictionary<string, object> x, object observed, string where, List<string> failures)
        {
            var o = observed as Dictionary<string, object>;
            if (o == null) { failures.Add($"{where}: no observation"); return; }
            switch ((string)x["check"])
            {
                case "state":
                    foreach (var key in new[] { "current", "base", "tags", "all_tags" })
                    {
                        if (!x.TryGetValue(key, out var expected)) continue;
                        var got = o.TryGetValue(key, out var g) ? g as Dictionary<string, object> : null;
                        foreach (var kv in (Dictionary<string, object>)expected)
                        {
                            object value = got != null && got.TryGetValue(kv.Key, out var v) ? v : null;
                            bool exact = key == "tags" || key == "all_tags";
                            if (!NumberEquals(kv.Value, value, exact ? 0 : Tolerance))
                                failures.Add($"{where} {key}.{kv.Key}: expected {Show(kv.Value)}, got {Show(value)}");
                        }
                    }
                    // `has_tags`: each tag held whatever its count (AllTagCounts at least 1, §7.3).
                    if (x.TryGetValue("has_tags", out var has))
                    {
                        var all = o.TryGetValue("all_tags", out var ag) ? ag as Dictionary<string, object> : null;
                        foreach (var t in (List<object>)has)
                        {
                            object value = all != null && all.TryGetValue((string)t, out var v) ? v : null;
                            if (!(value is IConvertible c) || c.ToDouble(null) < 1)
                                failures.Add($"{where} has_tags.{t}: expected the tag held, got {Show(value)}");
                        }
                    }
                    break;
                case "executions":
                    Exact(x["count"], o, "count", where, failures);
                    break;
                case "application":
                case "activation":
                    Exact(x["outcome"], o, "outcome", where, failures);
                    // An area application's targets, in order, each with its outcome (§17.3); each entry's fields
                    // compare whatever their order in the object.
                    if (x.TryGetValue("targets", out var targets))
                    {
                        var gotTargets = o.TryGetValue("targets", out var gt) ? gt : null;
                        if (!(targets is List<object>) || !(gotTargets is List<object>) || Diff(targets, gotTargets) != null)
                            failures.Add($"{where} targets: expected {MiniJson.Write(targets)}, got {Show(gotTargets)}");
                    }
                    break;
                case "active":
                    Exact(x["active"], o, "active", where, failures);
                    break;
                case "scene":
                    Exact(x["loaded"], o, "loaded", where, failures);
                    break;
                case "affordable":
                    Exact(x["affordable"], o, "affordable", where, failures);
                    break;
                case "saved":
                    SnapshotDocument.Compare(x, o.TryGetValue("document", out var doc) ? doc as Dictionary<string, object> : null, where, failures);
                    break;
                case "load":
                    Exact(x["outcome"], o, "outcome", where, failures);
                    if (x.TryGetValue("reason", out var reason)) Exact(reason, o, "reason", where, failures);
                    break;
                case "advance":
                    Exact(x["outcome"], o, "outcome", where, failures);
                    if (x.TryGetValue("reason", out var why)) Exact(why, o, "reason", where, failures);
                    else if ((string)x["outcome"] == "refused" && o.ContainsKey("reason"))
                        failures.Add($"{where} reason: expected none, got {Show(o["reason"])}");
                    if (x.TryGetValue("issues_grant_handles", out var issues)) Exact(issues, o, "issues_grant_handles", where, failures);
                    break;
                case "missed":
                {
                    // One entry per instance, in order; first_at and period within the tolerance, the rest exactly.
                    var expected = (List<object>)x["list"];
                    var got = o.TryGetValue("list", out var g) ? g as List<object> : null;
                    bool same = got != null && got.Count == expected.Count;
                    for (int i = 0; same && i < expected.Count; i++)
                    {
                        var e = (Dictionary<string, object>)expected[i];
                        var h = (Dictionary<string, object>)got[i];
                        foreach (var kv in e)
                        {
                            h.TryGetValue(kv.Key, out var v);
                            bool loose = kv.Key == "first_at" || kv.Key == "period";
                            if (!NumberEquals(kv.Value, v, loose ? Tolerance : 0)) same = false;
                        }
                    }
                    if (!same) failures.Add($"{where} missed: expected {MiniJson.Write(expected)}, got {MiniJson.Write(got)}");
                    // draft.28 (§14.5): the missed expirations, in order; `at` within the tolerance, the rest exactly.
                    if (x.TryGetValue("expirations", out var exp))
                    {
                        var expectedExp = (List<object>)exp;
                        var gotExp = o.TryGetValue("expirations", out var ge) ? ge as List<object> : null;
                        bool sameExp = gotExp != null && gotExp.Count == expectedExp.Count;
                        for (int i = 0; sameExp && i < expectedExp.Count; i++)
                        {
                            var e = (Dictionary<string, object>)expectedExp[i];
                            var h = (Dictionary<string, object>)gotExp[i];
                            foreach (var kv in e)
                            {
                                h.TryGetValue(kv.Key, out var v);
                                if (kv.Key == "effects")
                                {
                                    if (MiniJson.Write(kv.Value) != MiniJson.Write(v)) sameExp = false;
                                }
                                else if (!NumberEquals(kv.Value, v, kv.Key == "at" ? Tolerance : 0)) sameExp = false;
                            }
                        }
                        if (!sameExp) failures.Add($"{where} missed: expected the expirations {MiniJson.Write(expectedExp)}, got {MiniJson.Write(gotExp)}");
                    }
                    break;
                }
                case "ungrant":
                    Exact(x["removed"], o, "removed", where, failures);
                    break;
                case "grants":
                {
                    // Every grant in grant order; `input` and `held_by` must be there exactly when expected (a null
                    // `held_by` is a grant held by an instance no entry applied, a missing one a grant no instance holds).
                    var expected = (List<object>)x["grants"];
                    var got = o.TryGetValue("grants", out var g) ? g as List<object> : null;
                    if (got == null || !GrantsEqual(expected, got))
                        failures.Add($"{where} grants: expected {MiniJson.Write(expected)}, got {MiniJson.Write(got)}");
                    break;
                }
                case "events":
                {
                    var expected = (List<object>)x["sequence"];
                    var got = o.TryGetValue("sequence", out var g) ? g as List<object> : null;
                    if (got == null || !SequenceEquals(expected, got))
                        failures.Add($"{where} events: expected {MiniJson.Write(expected)}, got {MiniJson.Write(got)}");
                    break;
                }
                case "cues":
                case "active_cues":
                {
                    // Cue notifications {at, cue, type, effect} and GetActiveCues entries {cue, effect, level}, the keys the expectation has,
                    // and in order (times within the tolerance).
                    string key = (string)x["check"] == "cues" ? "sequence" : "cues";
                    var expected = (List<object>)x[key];
                    var got = o.TryGetValue(key, out var g) ? g as List<object> : null;
                    if (got == null || !RecordsEqual(expected, got))
                        failures.Add($"{where} {x["check"]}: expected {MiniJson.Write(expected)}, got {MiniJson.Write(got)}");
                    break;
                }
            }
        }

        private static bool RecordsEqual(List<object> expected, List<object> got)
        {
            if (expected.Count != got.Count) return false;
            for (int i = 0; i < expected.Count; i++)
            {
                var e = (Dictionary<string, object>)expected[i];
                var g = (Dictionary<string, object>)got[i];
                // Only the keys the expectation has: `effect` (cues, active_cues) and `level` (active_cues) are optional.
                foreach (var kv in e)
                    if (!g.TryGetValue(kv.Key, out var v) || !NumberEquals(kv.Value, v, kv.Key == "at" ? Tolerance : 0)) return false;
            }
            return true;
        }

        private static bool GrantsEqual(List<object> expected, List<object> got)
        {
            if (expected.Count != got.Count) return false;
            for (int i = 0; i < expected.Count; i++)
            {
                var e = (Dictionary<string, object>)expected[i];
                var g = (Dictionary<string, object>)got[i];
                if (e.Count != g.Count) return false;
                foreach (var kv in e)
                    if (!g.TryGetValue(kv.Key, out var v) || !NumberEquals(kv.Value, v, 0)) return false;
            }
            return true;
        }

        private static bool SequenceEquals(List<object> expected, List<object> got)
        {
            if (expected.Count != got.Count) return false;
            for (int i = 0; i < expected.Count; i++)
            {
                var e = (Dictionary<string, object>)expected[i];
                var g = (Dictionary<string, object>)got[i];
                if ((string)e["event"] != (string)g["event"] || !NumberEquals(e["at"], g["at"], Tolerance)) return false;
            }
            return true;
        }

        private static void Exact(object expected, Dictionary<string, object> o, string key, string where, List<string> failures)
        {
            object got = o.TryGetValue(key, out var g) ? g : null;
            bool same = expected is bool b ? got is bool gb && gb == b
                : expected is string s ? got as string == s
                : NumberEquals(expected, got, 0);
            if (!same) failures.Add($"{where} {key}: expected {Show(expected)}, got {Show(got)}");
        }

        public static bool NumberEquals(object expected, object got, double tol)
        {
            if (expected == null || got == null || expected is bool || got is bool || expected is string || got is string)
                return Equals(expected, got);
            double a = Convert.ToDouble(expected, CultureInfo.InvariantCulture);
            double b = Convert.ToDouble(got, CultureInfo.InvariantCulture);
            return Math.Abs(a - b) <= Math.Max(tol, tol * Math.Abs(a));
        }

        /// <summary>Structural difference between two runs' observations, or null when they agree.</summary>
        public static string Diff(object a, object b, string path = "", ISet<string> exactKeys = null)
        {
            if (a is Dictionary<string, object> da && b is Dictionary<string, object> db)
            {
                var keys = new SortedSet<string>(da.Keys);
                keys.UnionWith(db.Keys);
                foreach (var k in keys)
                {
                    string d = Diff(da.TryGetValue(k, out var va) ? va : null, db.TryGetValue(k, out var vb) ? vb : null, path + "." + k, exactKeys);
                    if (d != null) return d;
                }
                return null;
            }
            if (a is List<object> la && b is List<object> lb)
            {
                if (la.Count != lb.Count) return $"{path}: {la.Count} vs {lb.Count} items ({MiniJson.Write(la)} vs {MiniJson.Write(lb)})";
                for (int i = 0; i < la.Count; i++)
                {
                    string d = Diff(la[i], lb[i], $"{path}[{i}]", exactKeys);
                    if (d != null) return d;
                }
                return null;
            }
            // A field named in exactKeys (an integer) compares exactly; other numbers within the tolerance.
            string key = path.Substring(path.LastIndexOf('.') + 1);
            double tol = exactKeys != null && exactKeys.Contains(key) ? 0 : Tolerance;
            return NumberEquals(a, b, tol) ? null : $"{path}: {Show(a)} vs {Show(b)}";
        }

        private static string Show(object v) => v == null ? "null" : MiniJson.Write(v);
    }
}
