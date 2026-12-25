using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor.Yaml;
using Jbltx.Ugas.Input;
using UnityEngine;

namespace Jbltx.Ugas.Editor
{
    /// <summary>
    /// What an input mapping needs from the rest of its pack (§11.5, §11.6): the Input Modifiers its bindings
    /// reference by name, and the value type of each Action, which tells a chord from an axis binding. Built from
    /// the pack's other entity files (e.g. <c>input_modifiers.yaml</c>, <c>input_actions.yaml</c>).
    /// </summary>
    public sealed class InputPackContext
    {
        private readonly Dictionary<string, InputModifierDefinition> _modifiers = new Dictionary<string, InputModifierDefinition>();
        private readonly Dictionary<string, string> _invalidModifiers = new Dictionary<string, string>();
        private readonly Dictionary<string, InputValueType> _actions = new Dictionary<string, InputValueType>();

        /// <summary>An empty context: no modifier resolves and no action value type is known.</summary>
        public static readonly InputPackContext Empty = new InputPackContext();

        private static readonly string[] ModifierFields = { "$schema", "kind", "name", "type", "params", "userConfigurable", "metadata" };

        private static readonly string[] ParamFields =
        {
            "innerThreshold", "outerThreshold", "deadZoneShape", "multiplier", "multiplierX", "multiplierY", "curveType",
            "exponent", "curvePoints", "invertX", "invertY", "scaleX", "scaleY", "scaleZ", "swizzleOrder", "maxRadius",
            "pressThreshold", "min", "max", "calculatorClass"
        };

        /// <summary>
        /// The files the context depends on, for import dependencies. From <see cref="FromFiles"/>: those that
        /// contributed a modifier or an action, plus those that failed to parse. From <see cref="FromDirectory"/>:
        /// every candidate file of the folder, since any of them (even an empty one) may gain a modifier or action.
        /// </summary>
        public readonly List<string> SourceFiles = new List<string>();

        /// <summary>The pack files that failed to parse, with their parse error.</summary>
        public readonly List<(string path, string error)> UnreadableFiles = new List<(string, string)>();

        /// <summary>Builds the context from every <c>*.yaml</c> and <c>*.ugasentity</c> file in <paramref name="directory"/>.</summary>
        public static InputPackContext FromDirectory(string directory, string exceptPath = null)
        {
            var files = new List<(string, string)>();
            if (Directory.Exists(directory))
                foreach (var f in Directory.GetFiles(directory).OrderBy(f => f, StringComparer.Ordinal))
                {
                    if (!IsCandidateFile(f)) continue;
                    if (exceptPath != null && Path.GetFullPath(f) == Path.GetFullPath(exceptPath)) continue;
                    files.Add((f, File.ReadAllText(f)));
                }
            var ctx = FromFiles(files);
            ctx.SourceFiles.Clear();
            ctx.SourceFiles.AddRange(files.Select(f => f.Item1));
            return ctx;
        }

        /// <summary>Whether <paramref name="path"/> may hold pack entities: a <c>*.yaml</c> or <c>*.ugasentity</c> file.</summary>
        public static bool IsCandidateFile(string path)
            => path.EndsWith(".yaml", StringComparison.Ordinal) || path.EndsWith(".ugasentity", StringComparison.Ordinal);

        /// <summary>
        /// Builds the context from (path, text) pairs. Files that do not parse contribute nothing, but stay in
        /// <see cref="SourceFiles"/> and <see cref="UnreadableFiles"/>.
        /// </summary>
        public static InputPackContext FromFiles(IEnumerable<(string path, string text)> files)
        {
            var ctx = new InputPackContext();
            var duplicates = new HashSet<string>();
            foreach (var (path, text) in files)
            {
                List<YamlNode> docs;
                try { docs = YamlParser.ParseAll(text); }
                catch (YamlParseException e)
                {
                    ctx.SourceFiles.Add(path);
                    ctx.UnreadableFiles.Add((path, e.Message));
                    continue;
                }
                bool used = false;
                foreach (var d in docs)
                {
                    if (!(d is YamlMapping m)) continue;
                    // §1.3: the neighbouring documents are read in their long forms (a root `id` is the `name`).
                    if (SpecEntityMapper.ReadShortForms(m) != null) continue;
                    if (IsModifier(m))
                    {
                        used = true;
                        string name = Str(m.Get("name"));
                        if (name == null) continue;
                        if (ctx._modifiers.ContainsKey(name) || ctx._invalidModifiers.ContainsKey(name)) duplicates.Add(name);
                        var error = ParseModifier(m, out var def);
                        if (error != null) ctx._invalidModifiers[name] = error;
                        else ctx._modifiers[name] = def;
                    }
                    else if (IsAction(m) && Str(m.Get("name")) is string action &&
                             Enum.TryParse(Str(m.Get("valueType")), false, out InputValueType vt) &&
                             Enum.IsDefined(typeof(InputValueType), vt))
                    {
                        used = true;
                        ctx._actions[action] = vt;
                    }
                }
                if (used) ctx.SourceFiles.Add(path);
            }
            foreach (var name in duplicates)
            {
                ctx._modifiers.Remove(name);
                ctx._invalidModifiers[name] = "several Input Modifiers in the pack share this Name (§11.6)";
            }
            return ctx;
        }

        /// <summary>The value type of <paramref name="action"/>, if an action file of the pack declares it.</summary>
        public bool TryGetActionValueType(string action, out InputValueType valueType)
            => _actions.TryGetValue(action ?? "", out valueType);

        /// <summary>Resolves a modifier by name; on failure <paramref name="error"/> says why.</summary>
        public bool TryGetModifier(string name, out InputModifierDefinition modifier, out string error)
        {
            error = null;
            if (name != null && _modifiers.TryGetValue(name, out modifier)) return true;
            modifier = default;
            error = name != null && _invalidModifiers.TryGetValue(name, out var why)
                ? why
                : "no Input Modifier with this Name in the pack (§11.6); add it to the pack's input_modifiers file" +
                  UnreadableNote();
            return false;
        }

        private string UnreadableNote()
            => UnreadableFiles.Count == 0
                ? ""
                : "; these pack files did not parse: " +
                  string.Join("; ", UnreadableFiles.Select(u => $"{Path.GetFileName(u.path)} ({u.error})"));

        /// <summary>
        /// Whether a document is an Input Modifier (§11.6): its <c>kind</c> says so, or, without a kind, a type, a
        /// name and only modifier fields.
        /// </summary>
        public static bool IsModifier(YamlMapping m)
            => m.Has("kind")
                ? Str(m.Get("kind")) == "InputModifier"
                : m.Has("type") && m.Has("name") && m.Keys.All(k => Array.IndexOf(ModifierFields, k) >= 0);

        /// <summary>Whether a document is an Input Action (§11.2): its <c>kind</c> says so, or, without one, it has a valueType.</summary>
        public static bool IsAction(YamlMapping m)
            => m.Has("kind") ? Str(m.Get("kind")) == "InputAction" : m.Has("valueType");

        /// <summary>
        /// Maps a modifier document; returns an error when it is invalid. Params the document omits take the
        /// defaults of §11.6 Parameter Defaults (spec main / draft.19): PressThreshold 0.5, MultiplierX/Y the value
        /// of Multiplier, SwizzleOrder XYZ, and otherwise a value that changes nothing.
        /// </summary>
        public static string ParseModifier(YamlMapping m, out InputModifierDefinition def)
        {
            try { return ParseModifierUnchecked(m, out def); }
            catch (BadNumberException e) { def = default; return e.Message; }
        }

        private static string ParseModifierUnchecked(YamlMapping m, out InputModifierDefinition def)
        {
            def = new InputModifierDefinition
            {
                Name = Str(m.Get("name")),
                UserConfigurable = YamlParser.AsBool(m.Get("userConfigurable"), false),
                OuterThreshold = 1f,
                Multiplier = 1f,
                MultiplierX = 1f,
                MultiplierY = 1f,
                ScaleX = 1f,
                ScaleY = 1f,
                ScaleZ = 1f,
                Exponent = 1f,
                MaxRadius = 1f,
                PressThreshold = 0.5f,
                SwizzleOrder = "XYZ",
                Min = float.NegativeInfinity,
                Max = float.PositiveInfinity,
            };
            string type = Str(m.Get("type"));
            if (!Enum.TryParse(type, false, out InputModifierType t) || !Enum.IsDefined(typeof(InputModifierType), t))
                return $"unknown modifier Type '{type}' (§11.6)";
            def.Type = t;
            var p = m.Get("params") as YamlMapping;
            if (m.Has("params") && p == null) return "'params' must be a mapping (§11.6)";
            if (p != null)
            {
                foreach (var k in p.Keys)
                    if (Array.IndexOf(ParamFields, k) < 0) return $"unknown Params field '{k}' (§11.6)";
                if (Given(p, "innerThreshold")) def.InnerThreshold = F(p, "innerThreshold");
                if (Given(p, "outerThreshold")) def.OuterThreshold = F(p, "outerThreshold");
                if (Given(p, "deadZoneShape"))
                {
                    string s = Str(p.Get("deadZoneShape"));
                    if (!Enum.TryParse(s, false, out DeadZoneShape shape) || !Enum.IsDefined(typeof(DeadZoneShape), shape))
                        return $"unknown DeadZoneShape '{s}' (§11.6)";
                    def.DeadZoneShape = shape;
                }
                if (Given(p, "multiplier")) def.Multiplier = F(p, "multiplier");
                def.MultiplierX = def.MultiplierY = def.Multiplier; // spec main §11.6 Parameter Defaults
                if (Given(p, "multiplierX")) { def.MultiplierX = F(p, "multiplierX"); def.PerAxisMultiplier = true; }
                if (Given(p, "multiplierY")) { def.MultiplierY = F(p, "multiplierY"); def.PerAxisMultiplier = true; }
                if (Given(p, "curveType"))
                {
                    string s = Str(p.Get("curveType"));
                    if (!Enum.TryParse(s, false, out ResponseCurveType curve) || !Enum.IsDefined(typeof(ResponseCurveType), curve))
                        return $"unknown CurveType '{s}' (§11.6)";
                    def.CurveType = curve;
                }
                if (Given(p, "exponent")) def.Exponent = F(p, "exponent");
                if (p.Get("curvePoints") is YamlSequence pts)
                {
                    def.CurvePoints = new List<Vector2>();
                    foreach (var item in pts.Items)
                    {
                        if (!(item is YamlMapping pm)) return "each CurvePoints entry must be an {In, Out} mapping (§11.6)";
                        def.CurvePoints.Add(new Vector2(F(pm, "in"), F(pm, "out")));
                    }
                    def.CurvePoints.Sort((a, b) => a.x.CompareTo(b.x));
                }
                def.InvertX = YamlParser.AsBool(p.Get("invertX"), false);
                def.InvertY = YamlParser.AsBool(p.Get("invertY"), false);
                if (Given(p, "scaleX")) def.ScaleX = F(p, "scaleX");
                if (Given(p, "scaleY")) def.ScaleY = F(p, "scaleY");
                if (Given(p, "scaleZ")) def.ScaleZ = F(p, "scaleZ");
                def.SwizzleOrder = Str(p.Get("swizzleOrder")) ?? "XYZ";
                if (Given(p, "maxRadius")) def.MaxRadius = F(p, "maxRadius");
                if (Given(p, "pressThreshold")) def.PressThreshold = F(p, "pressThreshold");
                if (Given(p, "min")) def.Min = F(p, "min");
                if (Given(p, "max")) def.Max = F(p, "max");
                def.CalculatorClass = Str(p.Get("calculatorClass"));
            }
            if (t == InputModifierType.Custom && string.IsNullOrEmpty(def.CalculatorClass))
                return "a Custom modifier needs Params.CalculatorClass (§11.6)";
            if (t == InputModifierType.AxisSwizzle && !IsSwizzle(def.SwizzleOrder))
                return $"SwizzleOrder '{def.SwizzleOrder}' must name each of X, Y and Z at most once, e.g. YXZ (§11.6)";
            if (t == InputModifierType.DeadZone && def.InnerThreshold >= def.OuterThreshold)
                return "DeadZone InnerThreshold must be below OuterThreshold (§11.6)";
            return null;
        }

        private static bool IsSwizzle(string s)
            => !string.IsNullOrEmpty(s) && s.Length <= 3 && s.All(c => c == 'X' || c == 'Y' || c == 'Z') && s.Distinct().Count() == s.Length;

        private static string Str(YamlNode n) => YamlParser.AsString(n);

        // A Params number that is not a number (a word, a quoted string, .nan) is an error, never a silent 0.
        // Infinities are allowed: Min and Max default to them (§11.6).
        private sealed class BadNumberException : Exception
        {
            public BadNumberException(string message) : base(message) { }
        }

        // A Params field set to null, ~ or empty is omitted and keeps its default, as elsewhere in the importer.
        private static bool Given(YamlMapping m, string key) => !YamlParser.IsAbsent(m.Get(key));

        private static float F(YamlMapping m, string key)
        {
            var n = m.Get(key);
            if (YamlParser.TryParseNumber(n, out double v) && !double.IsNaN(v)) return (float)v;
            throw new BadNumberException($"Params field '{key}' is {(n is YamlScalar s ? $"'{s.Raw}'" : "not a scalar")}; it must be a number (§11.6)");
        }
    }
}
