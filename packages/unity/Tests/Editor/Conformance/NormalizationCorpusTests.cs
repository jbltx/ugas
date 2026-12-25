using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Editor.Yaml;
using NUnit.Framework;

namespace Jbltx.Ugas.Tests.Editor.Conformance
{
    /// <summary>
    /// The spec's normalization corpus (<c>conformance/normalization</c>): each case's <c>input</c> is run through
    /// <see cref="SpecEntityMapper.ReadShortForms"/>, given the case's <c>type</c>, and compared to <c>expected</c> as JSON values (numbers by value,
    /// key order ignored, list order kept); <c>expected</c> must also be a fixed point.
    /// </summary>
    [TestFixture]
    [RequiresSpecCorpus]
    [Category("Conformance")]
    public class NormalizationCorpusTests
    {
        /// <summary>
        /// Case types the importer does not build at all → why. A case of such a type that uses a form is skipped; a
        /// long one (no forms) still runs, since the rewrite must leave it as it is.
        /// </summary>
        internal static readonly Dictionary<string, string> UnsupportedTypes = new Dictionary<string, string>
        {
            ["scene"] = "the importer does not build scenes, so it does not rewrite their forms",
        };

        /// <summary>The importer's kind for each case <c>type</c> (the schema name).</summary>
        private static readonly Dictionary<string, SpecEntityKind> KindOfType = new Dictionary<string, SpecEntityKind>
        {
            ["attribute_set"] = SpecEntityKind.AttributeSet,
            ["gameplay_tag"] = SpecEntityKind.GameplayTagRegistry,
            ["gameplay_effect"] = SpecEntityKind.GameplayEffect,
            ["gameplay_ability"] = SpecEntityKind.GameplayAbility,
            ["gameplay_controller"] = SpecEntityKind.GameplayController,
            ["curve"] = SpecEntityKind.Curve,
        };

        private static string Dir => Path.Combine(CorpusPaths.SpecRoot, "conformance", "normalization");

        private static IEnumerable<string> Cases()
        {
            string manifest = Path.Combine(Dir, "manifest.json");
            if (!File.Exists(manifest)) return Enumerable.Empty<string>();
            var m = (Dictionary<string, object>)MiniJson.Parse(File.ReadAllText(manifest));
            return ((List<object>)m["cases"]).Cast<string>();
        }

        [TestCaseSource(nameof(Cases))]
        public void Case(string id)
        {
            var c = (Dictionary<string, object>)MiniJson.Parse(File.ReadAllText(Path.Combine(Dir, id + ".json")));
            string type = (string)c["type"];
            var forms = (List<object>)c["forms"];
            if (forms.Count > 0 && UnsupportedTypes.TryGetValue(type, out var why))
                Assert.Ignore($"forms {string.Join(", ", forms)} of a {type}: {why}");
            // The README: a normalizer is given the case's type and does not guess it from the keys.
            SpecEntityKind kind = KindOfType.TryGetValue(type, out var k) ? k : SpecEntityKind.Unknown;
            // A refused case writes the format's key beside a tolerated spelling of it: the normalizer must refuse it.
            if (c.TryGetValue("refused", out var refused) && refused is bool r && r)
            {
                Normalize(c["input"], kind, out var why2);
                Assert.That(why2, Is.Not.Null, $"{id}: input must be refused, but it was rewritten.");
                return;
            }
            var expected = c["expected"];

            string diff = Diff(Normalize(c["input"], kind, out var err), expected, "");
            Assert.That(err, Is.Null, $"{id}: input refused: {err}");
            Assert.That(diff, Is.Null, $"{id}: input → {diff}");

            string fixedDiff = Diff(Normalize(expected, kind, out var err2), expected, "");
            Assert.That(err2, Is.Null, $"{id}: expected refused: {err2}");
            Assert.That(fixedDiff, Is.Null, $"{id}: expected is not a fixed point → {fixedDiff}");
        }

        private static object Normalize(object doc, SpecEntityKind kind, out string error)
        {
            var node = YamlParser.Parse(SchemaCorpusTests.ToBlockYaml(doc));
            error = node is YamlMapping m ? SpecEntityMapper.ReadShortForms(m, kind) : null;
            return ToJson(node);
        }

        private static object ToJson(YamlNode n)
        {
            switch (n)
            {
                case YamlMapping m:
                    var d = new Dictionary<string, object>();
                    foreach (var k in m.Keys) d[k] = ToJson(m.Get(k));
                    return d;
                case YamlSequence s: return s.Items.Select(ToJson).ToList();
                case YamlScalar sc:
                    if (sc.WasQuoted) return sc.Raw;
                    if (sc.Raw == "null" || sc.Raw == "~" || sc.Raw == "") return null;
                    if (sc.Raw == "true") return true;
                    if (sc.Raw == "false") return false;
                    if (double.TryParse(sc.Raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var v)) return v;
                    return sc.Raw;
                default: return null;
            }
        }

        private static string Show(object v) => v == null ? "null" : MiniJson.Write(v);

        /// <summary>The first difference as <c>path: got X, expected Y</c>, or null when equal.</summary>
        private static string Diff(object got, object exp, string path)
        {
            string at = path.Length == 0 ? "(root)" : path;
            if (got is Dictionary<string, object> gm && exp is Dictionary<string, object> em)
            {
                foreach (var k in em.Keys)
                    if (!gm.ContainsKey(k)) return $"{at}: missing {k} (expected {Show(em[k])})";
                foreach (var k in gm.Keys)
                    if (!em.ContainsKey(k)) return $"{at}: extra {k} = {Show(gm[k])}";
                foreach (var k in em.Keys)
                    if (Diff(gm[k], em[k], path + "/" + k) is string d) return d;
                return null;
            }
            if (got is List<object> gl && exp is List<object> el)
            {
                if (gl.Count != el.Count) return $"{at}: got {Show(got)}, expected {Show(exp)}";
                for (int i = 0; i < gl.Count; i++)
                    if (Diff(gl[i], el[i], path + "/" + i) is string d) return d;
                return null;
            }
            if (got is double gd && exp is double ed) return gd == ed ? null : $"{at}: got {gd}, expected {ed}";
            return Equals(got, exp) ? null : $"{at}: got {Show(got)}, expected {Show(exp)}";
        }
    }
}
