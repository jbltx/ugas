using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace Jbltx.Ugas.Tests.Editor.Conformance.Behavior
{
    /// <summary>One step of a behaviour scenario: an operation, its arguments and what it asserts.</summary>
    internal sealed class BehaviorStep
    {
        public string Op;
        public Dictionary<string, object> Args;
        /// <summary>Asserted observation fields, or null when the step asserts none.</summary>
        public Dictionary<string, object> Expect;
        /// <summary>The asserted error string; null means the step must succeed.</summary>
        public string Error;
    }

    /// <summary>A parsed scenario from the spec's <c>conformance/behavior</c> corpus; see its README.</summary>
    internal sealed class BehaviorScenario
    {
        public string Id;
        public string Model;
        public Dictionary<string, object> Initial;
        public List<BehaviorStep> Steps;

        public static string Dir => Path.Combine(CorpusPaths.SpecRoot, "conformance", "behavior");

        public static string ObservedOut
        {
            get
            {
                string env = Environment.GetEnvironmentVariable("UGAS_BEHAVIOR_OUT");
                if (!string.IsNullOrEmpty(env)) return Path.GetFullPath(env);
                return Path.Combine(Path.GetDirectoryName(CorpusPaths.ObservedOut), "behavior-observed.json");
            }
        }

        /// <summary>Scenario ids from <c>scenarios.txt</c> (file names without <c>.json</c>).</summary>
        public static List<string> ManifestIds()
        {
            string file = Path.Combine(Dir, "scenarios.txt");
            if (!File.Exists(file)) return new List<string>();
            return File.ReadAllLines(file).Select(l => l.Trim())
                .Where(l => l.Length > 0 && !l.StartsWith("#"))
                .Select(l => Path.GetFileNameWithoutExtension(l)).ToList();
        }

        public static BehaviorScenario Load(string id)
        {
            var root = (Dictionary<string, object>)MiniJson.Parse(File.ReadAllText(Path.Combine(Dir, id + ".json")));
            var s = new BehaviorScenario
            {
                Id = (string)root["id"],
                Model = (string)root["model"],
                Initial = root.TryGetValue("initial", out var init) ? (Dictionary<string, object>)Normalize(init) : new Dictionary<string, object>(),
                Steps = new List<BehaviorStep>(),
            };
            foreach (Dictionary<string, object> st in (List<object>)root["steps"])
            {
                s.Steps.Add(new BehaviorStep
                {
                    Op = (string)st["op"],
                    Args = st.TryGetValue("args", out var a) ? (Dictionary<string, object>)Normalize(a) : new Dictionary<string, object>(),
                    Expect = st.TryGetValue("expect", out var e) ? (Dictionary<string, object>)e : null,
                    Error = st.TryGetValue("error", out var err) ? (string)err : null,
                });
            }
            return s;
        }

        /// <summary>Integer-valued JSON inputs become <c>long</c> (README "Integer inputs"); others keep their type.</summary>
        internal static object Normalize(object v)
        {
            switch (v)
            {
                case double d when Math.Floor(d) == d && Math.Abs(d) < 9.2e18: return (long)d;
                case List<object> list: return list.Select(Normalize).ToList();
                case Dictionary<string, object> obj: return obj.ToDictionary(kv => kv.Key, kv => Normalize(kv.Value));
                default: return v;
            }
        }

        /// <summary>
        /// Strict JSON equality as the spec runner defines it: numbers compare by value whatever their
        /// C# type, booleans never equal numbers, objects need the same keys, arrays the same order.
        /// </summary>
        internal static bool JsonEqual(object actual, object expected)
        {
            if (IsNumber(expected)) return IsNumber(actual) && Convert.ToDouble(actual) == Convert.ToDouble(expected);
            if (expected == null || actual == null) return expected == null && actual == null;
            if (expected is IList<object> el)
            {
                if (!(actual is IList<object> al) || al.Count != el.Count) return false;
                for (int i = 0; i < el.Count; i++) if (!JsonEqual(al[i], el[i])) return false;
                return true;
            }
            if (expected is IDictionary<string, object> ed)
            {
                if (!(actual is IDictionary<string, object> ad) || ad.Count != ed.Count) return false;
                foreach (var kv in ed)
                    if (!ad.TryGetValue(kv.Key, out var av) || !JsonEqual(av, kv.Value)) return false;
                return true;
            }
            return expected.GetType() == actual.GetType() && expected.Equals(actual);
        }

        private static bool IsNumber(object v) => v is double || v is long || v is int || v is float;
    }
}
