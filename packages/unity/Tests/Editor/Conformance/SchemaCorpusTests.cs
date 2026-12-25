using System.Collections.Generic;
using System.IO;
using System.Linq;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Editor.Yaml;
using NUnit.Framework;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor.Conformance
{
    /// <summary>
    /// The spec's schema corpus (<c>conformance/valid</c> and <c>conformance/invalid</c>), run through the importer:
    /// every valid document must import, every invalid one must be refused. A document of a kind the importer does not
    /// build (a scene, a snapshot, a world save, an input action, ...) cannot be judged and is ignored with that reason.
    /// </summary>
    [TestFixture]
    [RequiresSpecCorpus]
    [Category("Conformance")]
    public class SchemaCorpusTests
    {
        /// <summary>Invalid documents the importer accepts today → why. Remove an entry when the importer refuses it.</summary>
        internal static readonly Dictionary<string, string> KnownGaps = new Dictionary<string, string>
        {
            // The importer is not a schema validator: it does not refuse unknown keys, enum values, tag patterns, or
            // most bounds and required keys the schema checks. Each entry names the schema check it does not make.
            ["ability_async_negative_timeout.json"] = "exclusiveMinimum at asyncValidation/timeoutMs is not checked",
            ["ability_async_prediction_disabled_required.json"] = "const at asyncValidation/required is not checked",
            ["ability_async_prediction_without_required.json"] = "required at asyncValidation is not checked",
            ["ability_async_zero_timeout.json"] = "exclusiveMinimum at asyncValidation/timeoutMs is not checked",
            ["ability_bad_instancing.yaml"] = "enum at instancing is not checked",
            ["ability_blocked_by_tags.yaml"] = "additionalProperties at (root) is not checked",
            ["ability_core_task_unknown_param.yaml"] = "additionalProperties at tasks/0/params is not checked",
            ["ability_wait_any_child_invalid.yaml"] = "minimum at tasks/0/params/tasks/0/params/duration is not checked",
            ["ability_wait_any_instant_child.yaml"] = "not at tasks/0/params/tasks/0 is not checked",
            ["ability_wait_input_release_missing_input.yaml"] = "required at tasks/0 is not checked",
            ["attribute_clamping_block.yaml"] = "additionalProperties at attributes/0 is not checked",
            ["attribute_set_attribute_description.yaml"] = "additionalProperties at attributes/0 is not checked",
            ["attribute_set_derived_from.yaml"] = "additionalProperties at attributes/0 is not checked",
            ["attribute_set_member_bad_category_enum.yaml"] = "enum at attributes/0/category is not checked",
            ["attribute_set_member_missing_default.yaml"] = "required at attributes/0 is not checked",
            ["bundle_missing_schema.yaml"] = "required at (root) is not checked",
            ["bundle_unknown_schema.yaml"] = "pattern at $schema is not checked",
            ["controller_active_effects_key.yaml"] = "additionalProperties at (root) is not checked",
            ["controller_current_value.yaml"] = "additionalProperties at attributeSets/0/attributes/0 is not checked",
            ["controller_missing_name.yaml"] = "required at (root) is not checked",
            ["controller_stacks.yaml"] = "additionalProperties at startupEffects/0 is not checked",
            ["controller_startup_effect_duration.yaml"] = "additionalProperties at startupEffects/0 is not checked",
            ["effect_bad_modifier_operation.yaml"] = "enum at modifiers/0/operation is not checked",
            ["effect_bad_overflow_policy.yaml"] = "enum at overflowPolicy is not checked",
            ["effect_bad_tag_pattern.yaml"] = "pattern at grantedTags/0 is not checked",
            ["effect_expiration_effects_infinite.yaml"] = "const at durationPolicy is not checked",
            ["effect_expiration_effects_instant.yaml"] = "const at durationPolicy is not checked",
            ["effect_granted_ability_level_zero.yaml"] = "minimum at grantedAbilities/0/level is not checked",
            ["effect_granted_ability_missing_class.yaml"] = "required at grantedAbilities/0 is not checked",
            ["effect_granted_ability_remove_on_effect_removal.yaml"] = "additionalProperties at grantedAbilities/0 is not checked",
            ["effect_instant_granted_tags.yaml"] = "not at (root) is not checked",
            ["effect_modifier_unknown_property.yaml"] = "additionalProperties at modifiers/0 is not checked",
            ["effect_number_period_zero.yaml"] = "exclusiveMinimum at period is not checked",
            ["effect_overflow_policy_without_max_instances.yaml"] = "required at (root) is not checked",
            ["effect_remove_effects_bad_tag.yaml"] = "pattern at removeEffectsWithTags/0 is not checked",
            ["effect_scalable_float_missing_value_and_curve.yaml"] = "required at modifiers/0/magnitude is not checked",
            ["effect_unknown_property.yaml"] = "additionalProperties at (root) is not checked",
            ["effect_zero_max_instances.yaml"] = "minimum at maxInstances is not checked",
            ["effect_zero_period.yaml"] = "exclusiveMinimum at period/period is not checked",
            ["envelope_kind_mismatch.yaml"] = "additionalProperties at (root) is not checked",
            ["old_format_ability_tags_block.yaml"] = "additionalProperties at (root) is not checked",
            ["old_format_clamping.yaml"] = "additionalProperties at attributes/0 is not checked",
            ["old_format_name.yaml"] = "additionalProperties at (root) is not checked",
            ["tag_registry_string_bad_pattern.yaml"] = "pattern at tags/0 is not checked",
        };

        /// <summary>
        /// Whether invalid/expected.json marks the document <c>"tolerated": true</c>: it uses only a tolerated
        /// spelling, which the schema refuses but the spec lets a tool accept and rewrite. This importer does, so it
        /// must import.
        /// </summary>
        private static bool IsToleratedSpelling(string file) =>
            ExpectedEntry(file) is Dictionary<string, object> m && m.TryGetValue("tolerated", out var t) && t is bool b && b;

        /// <summary>Valid documents the importer refuses today → why.</summary>
        internal static readonly Dictionary<string, string> ValidGaps = new Dictionary<string, string>
        {
            ["input_mapping_device_inputs.yaml"] = "customDeviceName (§11.5) is not supported yet by the Unity runtime",
        };

        // The types the spec defines that the importer does not build, by kind and by $schema file.
        private static readonly HashSet<string> NotBuiltKinds = new HashSet<string>
            { "Scene", "InputAction", "InputActionSet", "InputModifier", "GCSnapshot", "WorldSave" };
        private static readonly HashSet<string> NotBuiltSchemas = new HashSet<string>
            { "scene.json", "input_action.json", "input_action_set.json", "input_modifier.json", "gc_snapshot.json", "world_save.json" };

        private static string Dir(string which) => Path.Combine(CorpusPaths.SpecRoot, "conformance", which);

        private static IEnumerable<string> Files(string which)
        {
            var dir = Dir(which);
            if (!Directory.Exists(dir)) return Enumerable.Empty<string>();
            return Directory.GetFiles(dir)
                .Select(Path.GetFileName)
                .Where(f => (f.EndsWith(".yaml") || f.EndsWith(".json")) && f != "expected.json")
                .OrderBy(f => f, System.StringComparer.Ordinal);
        }

        public static IEnumerable<string> ValidFiles() => Files("valid");
        public static IEnumerable<string> InvalidFiles() => Files("invalid");

        // The importer's verdict on one file: whether it built every document, the errors it reported, and, when a
        // document is of a kind it does not build, why it cannot judge the file.
        private static (bool imported, List<string> errors, string notJudged) Judge(string path)
        {
            string text = File.ReadAllText(path);
            // The importer reads YAML in block style; a JSON document is read as the same data written that way.
            if (path.EndsWith(".json")) text = ToBlockYaml(MiniJson.Parse(text));
            List<YamlNode> docs;
            try { docs = YamlParser.ParseAll(text); }
            catch (YamlParseException e) { return (false, new List<string> { e.Message }, null); }
            foreach (var doc in docs)
            {
                if (!(doc is YamlMapping m)) continue;
                // A type the spec defines and the importer does not build: nothing to judge. The kind decides over $schema.
                string kind = m.Has("kind") ? YamlParser.AsString(m.Get("kind")) : null;
                string schema = m.Has("$schema") ? Path.GetFileName(YamlParser.AsString(m.Get("$schema")) ?? "") : null;
                if (kind != null ? NotBuiltKinds.Contains(kind) : schema != null && NotBuiltSchemas.Contains(schema))
                    return (false, null, $"the importer does not build {kind ?? schema}");
            }
            var built = UgasSpecImporter.BuildAll(text, Path.GetFileName(path), out var errors);
            try { return (errors.Count == 0 && built.Count == docs.Count, errors, null); }
            finally { foreach (var o in built) if (o != null) Object.DestroyImmediate(o); }
        }

        [TestCaseSource(nameof(ValidFiles))]
        public void Valid_Imports(string file)
        {
            var (imported, errors, notJudged) = Judge(Path.Combine(Dir("valid"), file));
            if (notJudged != null) Assert.Ignore($"Skipped: {notJudged}.");
            if (ValidGaps.TryGetValue(file, out var gap))
            {
                if (imported) Assert.Fail($"valid/{file} imports now: remove it from ValidGaps.");
                Assert.Ignore($"Known gap: {gap}");
            }
            Assert.That(imported, Is.True, $"valid/{file} is refused: {string.Join(" | ", errors)}");
        }

        [TestCaseSource(nameof(InvalidFiles))]
        public void Invalid_IsRefused(string file)
        {
            var (imported, errors, notJudged) = Judge(Path.Combine(Dir("invalid"), file));
            if (notJudged != null) Assert.Ignore($"Skipped: {notJudged}.");
            if (IsToleratedSpelling(file))
            {
                Assert.That(imported, Is.True,
                    $"invalid/{file} uses only a tolerated spelling, which the importer accepts and rewrites, but it is refused: {string.Join(" | ", errors)}");
                return;
            }
            if (KnownGaps.TryGetValue(file, out var gap))
            {
                if (!imported) Assert.Fail($"invalid/{file} is refused now: remove it from KnownGaps.");
                Assert.Ignore($"Known gap: {gap}");
            }
            Assert.That(imported, Is.False, $"invalid/{file} is imported; the schema refuses it ({Expected(file)}).");
        }

        // Block-style YAML of parsed JSON: strings double-quoted (JSON escapes are YAML escapes), empty collections in flow.
        internal static string ToBlockYaml(object v)
        {
            var sb = new System.Text.StringBuilder();
            Write(sb, v, 0, false);
            return sb.ToString();
        }

        private static void Write(System.Text.StringBuilder sb, object v, int indent, bool inline)
        {
            string pad = new string(' ', indent);
            switch (v)
            {
                case Dictionary<string, object> map when map.Count > 0:
                    if (inline) sb.Append('\n');
                    foreach (var kv in map)
                    {
                        sb.Append(pad).Append(Key(kv.Key)).Append(':');
                        Write(sb, kv.Value, indent + 2, true);
                    }
                    break;
                case List<object> list when list.Count > 0:
                    if (inline) sb.Append('\n');
                    foreach (var item in list)
                    {
                        sb.Append(pad).Append("-");
                        if (item is Dictionary<string, object> im && im.Count > 0)
                        {
                            // The first key on the dash line, the others under it.
                            bool first = true;
                            foreach (var kv in im)
                            {
                                sb.Append(first ? " " : pad + "  ").Append(Key(kv.Key)).Append(':');
                                Write(sb, kv.Value, indent + 4, true);
                                first = false;
                            }
                        }
                        else Write(sb, item, indent + 2, true);
                    }
                    break;
                default:
                    sb.Append(' ').Append(Scalar(v)).Append('\n');
                    break;
            }
        }

        private static string Scalar(object v) => v switch
        {
            null => "null",
            bool b => b ? "true" : "false",
            string str => Quote(str),
            Dictionary<string, object> _ => "{}",
            List<object> _ => "[]",
            System.IFormattable f => f.ToString("R", System.Globalization.CultureInfo.InvariantCulture),
            _ => v.ToString(),
        };

        private static string Quote(string s) => MiniJson.Write(s);

        private static string Key(string k) => System.Text.RegularExpressions.Regex.IsMatch(k, @"^[$A-Za-z_][A-Za-z0-9_.]*$") ? k : Quote(k);

        // The schema keyword and path the spec expects an invalid document to fail on (invalid/expected.json).
        private static string Expected(string file)
        {
            return ExpectedEntry(file) is Dictionary<string, object> m
                ? $"{m["keyword"]} at '{m["path"]}'" : "no expectation";
        }

        private static Dictionary<string, object> expectedAll;

        // This file's entry in invalid/expected.json, or null.
        private static Dictionary<string, object> ExpectedEntry(string file)
        {
            if (expectedAll == null)
            {
                var path = Path.Combine(Dir("invalid"), "expected.json");
                expectedAll = File.Exists(path)
                    ? (Dictionary<string, object>)MiniJson.Parse(File.ReadAllText(path))
                    : new Dictionary<string, object>();
            }
            return expectedAll.TryGetValue(file, out var e) ? e as Dictionary<string, object> : null;
        }
    }
}
