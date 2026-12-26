using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor.Yaml;
using Jbltx.Ugas.Input;
using Jbltx.Ugas.Kernel;
using UnityEngine;

namespace Jbltx.Ugas.Editor
{
    /// <summary>
    /// Editor-only conversion of parsed UGAS spec YAML into the runtime ScriptableObject definitions.
    /// This is the re-homed deserialization logic (formerly a runtime layer): the runtime never parses
    /// YAML; it consumes the <c>.asset</c> definitions this mapper produces at import time.
    /// </summary>
    /// <remarks>Public so editor tooling and tests can convert spec text to SOs without the AssetDatabase.</remarks>
    public static partial class SpecEntityMapper
    {
        /// <summary>
        /// The spec type names a document's root <c>kind</c> takes (draft.32), mapped to the entity this importer
        /// builds from it. Kinds the spec defines that the importer does not build (input actions, snapshots,
        /// ...) map to <see cref="SpecEntityKind.Unknown"/>.
        /// </summary>
        private static readonly Dictionary<string, SpecEntityKind> Kinds = new Dictionary<string, SpecEntityKind>
        {
            ["AttributeSet"] = SpecEntityKind.AttributeSet,
            ["TagRegistry"] = SpecEntityKind.GameplayTagRegistry,
            ["GameplayEffect"] = SpecEntityKind.GameplayEffect,
            ["GameplayAbility"] = SpecEntityKind.GameplayAbility,
            ["GameplayController"] = SpecEntityKind.GameplayController,
            ["Curve"] = SpecEntityKind.Curve,
            ["InputMapping"] = SpecEntityKind.InputMapping,
            ["Scene"] = SpecEntityKind.Scene,
            ["InputAction"] = SpecEntityKind.Unknown,
            ["InputActionSet"] = SpecEntityKind.Unknown,
            ["InputModifier"] = SpecEntityKind.Unknown,
            ["GCSnapshot"] = SpecEntityKind.Unknown,
            ["WorldSave"] = SpecEntityKind.Unknown,
            // draft.33 (§1.3): three types also take a short value, read like the long one.
            ["Effect"] = SpecEntityKind.GameplayEffect,
            ["Ability"] = SpecEntityKind.GameplayAbility,
            ["Controller"] = SpecEntityKind.GameplayController,
        };

        /// <summary>
        /// Keys only an effect carries at its root (draft.33: <c>durationPolicy</c> may be left out, so an effect is
        /// also known by these). Checked after the controller and the ability, whose own keys decide first.
        /// </summary>
        private static readonly string[] EffectKeys =
        {
            "duration", "period", "modifiers", "executions", "executionPolicy", "maxInstances", "overflowPolicy",
            "grantedTags", "effectTags", "applicationRequiredTags", "applicationBlockedTags", "removeEffectsWithTags",
            "expirationEffects", "gameplayCues", "grantedAbilities",
        };

        /// <summary>
        /// Why a document's root <c>kind</c> is refused, or null when it has none or names a spec type. draft.32: an
        /// unknown <c>kind</c> is refused (a <c>kind</c> decides over <c>$schema</c> and the keys).
        /// </summary>
        public static string ValidateKind(YamlMapping root)
        {
            if (root == null || !root.Has("kind")) return null;
            var kind = Str(root.Get("kind"));
            if (kind != null && Kinds.ContainsKey(kind)) return null;
            return $"unknown kind '{kind ?? Describe(root.Get("kind"))}'; a kind is one of {string.Join(", ", Kinds.Keys)}.";
        }

        /// <summary>
        /// Detects the entity kind: from the root <c>kind</c> when present (an unknown one is
        /// <see cref="SpecEntityKind.Unknown"/>), else from the root mapping's keys.
        /// </summary>
        public static SpecEntityKind Detect(YamlMapping root)
        {
            if (root == null) return SpecEntityKind.Unknown;
            if (root.Has("kind"))
                return Str(root.Get("kind")) is string kind && Kinds.TryGetValue(kind, out var named) ? named : SpecEntityKind.Unknown;
            // §18: only a scene has root placements.
            if (root.Has("placements") || IsSchema(root, "scene.json")) return SpecEntityKind.Scene;
            if (root.Has("actionSet") && root.Get("bindings") is YamlSequence) return SpecEntityKind.InputMapping;
            if (root.Has("durationPolicy")) return SpecEntityKind.GameplayEffect;
            // §4.6: ownerActor is optional, so a controller is also known by its other lists. Effects (which may carry
            // grantedAbilities) were matched above by durationPolicy.
            if (root.Has("ownerActor") || root.Has("attributeSets") || root.Has("abilities") ||
                root.Has("startupEffects") || IsSchema(root, "gameplay_controller.json"))
                return SpecEntityKind.GameplayController;
            if (root.Has("attributes")) return SpecEntityKind.AttributeSet;
            // Any points key (null, scalar, mapping, empty) marks a curve: only curves carry top-level points, and a
            // malformed one must still reach the whole-file refusal so a valid namesake is refused too (§9.4.2).
            if (root.Has("name") && root.Has("points")) return SpecEntityKind.Curve;
            if (root.Has("tags") && root.Get("tags") is YamlSequence) return SpecEntityKind.GameplayTagRegistry;
            if (root.Has("name") && (root.Has("cost") || root.Has("cooldown") || root.Has("tasks") ||
                                     root.Has("effects") || root.Has("target") || AbilityTagLists.Any(root.Has)) ||
                IsSchema(root, "gameplay_ability.json"))
                return SpecEntityKind.GameplayAbility;
            if (root.Has("name") && EffectKeys.Any(root.Has) || IsSchema(root, "gameplay_effect.json"))
                return SpecEntityKind.GameplayEffect;
            return SpecEntityKind.Unknown;
        }

        // ---- draft.35 short forms ----

        /// <summary>
        /// Rewrites the draft.35 short forms of a document into their long forms, in place, or returns why the document
        /// is refused. A root <c>description</c> of an attribute set, effect, ability or controller is
        /// <c>metadata.description</c> (§1.3; not both). An effect's <c>duration</c> group <c>{policy, seconds}</c> is
        /// <c>durationPolicy</c> with <c>duration</c> (§9.2), and a period's <c>seconds</c> is its <c>period</c> (§9.3;
        /// not both). A reference <c>SetName.AttributeName</c> is the attribute <c>AttributeName</c> (§6.5); set and
        /// attribute names hold no dot. A tag registry's root <c>name</c> and <c>description</c> (§7.6) change nothing.
        /// </summary>
        /// <param name="root">The document, rewritten in place.</param>
        /// <param name="hint">The document's type when the caller knows it; otherwise it is detected (<see cref="Detect"/>).</param>
        public static string ReadShortForms(YamlMapping root, SpecEntityKind? hint = null)
        {
            if (root == null) return null;
            // draft.33 (§1.3): a short kind (Effect, Ability, Controller) is the long one.
            if (root.Get("kind") is YamlScalar shortKind && ShortKinds.TryGetValue(Str(shortKind) ?? "", out var longKind))
                root.Add("kind", new YamlScalar(longKind, shortKind.WasQuoted));
            if (ReadDraft36Spellings(root, hint) is string bad36) return bad36;
            var kind = hint ?? Detect(root);
            string name = Str(root.Get("name"));
            if ((kind == SpecEntityKind.AttributeSet || kind == SpecEntityKind.GameplayEffect ||
                 kind == SpecEntityKind.GameplayAbility || kind == SpecEntityKind.GameplayController) &&
                root.Has("description"))
            {
                var meta = root.Get("metadata");
                if (meta is YamlMapping mm)
                {
                    if (mm.Has("description"))
                        return $"'{name}' writes both description and metadata.description; the root description is the short form of metadata.description, so write one (§1.3).";
                    mm.Add("description", root.Get("description"));
                    Remove(root, "description");
                }
                else if (YamlParser.IsAbsent(meta))
                {
                    var created = new YamlMapping();
                    created.Add("description", root.Get("description"));
                    Remove(root, "description");
                    Remove(root, "metadata");
                    root.Add("metadata", created);
                }
            }

            switch (kind)
            {
                case SpecEntityKind.GameplayEffect: return EffectShortForms(root, name);
                case SpecEntityKind.AttributeSet: return AttributeSetShortForms(root, name);
                case SpecEntityKind.GameplayController: return ControllerShortForms(root);
                case SpecEntityKind.GameplayAbility: return AbilityShortForms(root, name);
                case SpecEntityKind.Scene: return SceneShortForms(root);
                case SpecEntityKind.GameplayTagRegistry:
                    // draft.31 (§7.6): a plain name "X" in tags is {tag: X}.
                    PlainNameEntries(root.Get("tags"), "tag");
                    return null;
                default: return null;
            }
        }

        /// <summary>The short kind values (draft.33, §1.3) and the kind each stands for.</summary>
        private static readonly Dictionary<string, string> ShortKinds = new Dictionary<string, string>
        {
            ["Effect"] = "GameplayEffect", ["Ability"] = "GameplayAbility", ["Controller"] = "GameplayController",
        };

        /// <summary>draft.31 (§4.6, §7.6, §18.2): each plain name "X" of a list is rewritten to {key: X}.</summary>
        private static void PlainNameEntries(YamlNode list, string key)
        {
            if (!(list is YamlSequence seq)) return;
            for (int i = 0; i < seq.Items.Count; i++)
                if (seq.Items[i] is YamlScalar && EntryMapping(seq.Items[i], key) is YamlMapping entry)
                    seq.Items[i] = entry;
        }

        /// <summary>§9.4.2 (draft.31): a number n where a magnitude is taken is {type: ScalableFloat, value: n}.</summary>
        private static void NumberAsScalableFloat(YamlMapping m, string key)
        {
            if (!(m.Get(key) is YamlScalar n) || YamlParser.IsAbsent(n)) return;
            var longForm = new YamlMapping();
            longForm.Add("type", new YamlScalar("ScalableFloat", false));
            longForm.Add("value", n);
            m.Add(key, longForm);
        }

        /// <summary>
        /// draft.33 (§8.7): <c>effects</c> is the short form of <c>tasks</c>, so a document does not write both; it
        /// lists at least one entry, each an effect name or <c>{effect, target?}</c> with <c>target</c> <c>Self</c> or
        /// <c>Target</c>. It is rewritten to one ApplyEffectToOwner (Self, the default) or ApplyEffectToTarget (Target)
        /// task per entry, in listed order, each with only its effectClass (§10.8).
        /// </summary>
        private static string AbilityShortForms(YamlMapping m, string name)
        {
            if (!m.Has("effects")) return null;
            if (m.Has("tasks"))
                return $"ability '{name}' writes both effects and tasks; effects is the short form of tasks (§8.7).";
            if (!(m.Get("effects") is YamlSequence seq) || seq.Items.Count == 0)
                return $"ability '{name}' has an effects that is not a list of at least one entry (§8.7).";
            foreach (var item in seq.Items)
            {
                if (item is YamlScalar && !string.IsNullOrEmpty(Str(item))) continue;
                if (item is YamlMapping em && !string.IsNullOrEmpty(Str(em.Get("effect"))) &&
                    em.Keys.All(k => k == "effect" || k == "target") &&
                    (!em.Has("target") || Str(em.Get("target")) == "Self" || Str(em.Get("target")) == "Target"))
                    continue;
                return $"ability '{name}' has an effects entry that is neither an effect name nor {{effect, target?}} with target Self or Target (§8.7).";
            }
            var tasks = new YamlSequence();
            foreach (var item in seq.Items)
            {
                var entry = item as YamlMapping;
                var effect = entry != null ? entry.Get("effect") : item;
                var task = new YamlMapping();
                task.Add("type", new YamlScalar(
                    entry != null && Str(entry.Get("target")) == "Target" ? "ApplyEffectToTarget" : "ApplyEffectToOwner", false));
                var param = new YamlMapping();
                param.Add("effectClass", effect);
                task.Add("params", param);
                tasks.Items.Add(task);
            }
            Rename(m, "effects", "tasks");
            m.Add("tasks", tasks);
            return null;
        }

        // ---- draft.36 spellings ----

        private static readonly string[] BaseValueSpellings = { "defaultBaseValue", "default", "base", "initial" };

        /// <summary>
        /// Rewrites the draft.36 spellings into their long forms, in place, or returns why the document is refused.
        /// A root <c>id</c> is the root <c>name</c> (§1.3; not both). An Attribute's <c>default</c>, <c>base</c> and
        /// <c>initial</c> are <c>defaultBaseValue</c> (§5.7; exactly one of the four), and a set's <c>attributes</c>
        /// may be a mapping by name (§6.5). A controller <c>attributeSets</c> entry's <c>set</c> is its <c>name</c>,
        /// and <c>initial: {A: n}</c> is <c>attributes: [{name: A, baseValue: n}]</c> (§4.6). A tag entry's
        /// <c>name</c> is its <c>tag</c> (§7). A modifier's <c>op</c> is its <c>operation</c>, whose first letter may
        /// be lower case (§9.4).
        /// </summary>
        private static string ReadDraft36Spellings(YamlMapping root, SpecEntityKind? hint)
        {
            if (root.Has("id"))
            {
                if (root.Has("name"))
                    return $"'{Str(root.Get("name"))}' writes both name and id; id is another spelling of the root name, so write one (§1.3).";
                Rename(root, "id", "name");
            }
            string name = Str(root.Get("name"));

            // An Attribute Set: attributes as a mapping, and the start-value spellings.
            if (root.Get("attributes") is YamlMapping byName && !root.Has("attributeSets"))
            {
                var list = new YamlSequence();
                foreach (var key in byName.Keys)
                {
                    if (key.Contains("."))
                        return $"attribute '{key}' of set '{name}' has a dot in its name; an attribute name holds no dot (§5.7, §6.5).";
                    if (!(byName.Get(key) is YamlMapping am))
                        return $"attribute '{key}' of set '{name}' is not an object; a mapping value is the Attribute without name, e.g. {key}: {{default: 100}} (§6.5).";
                    if (am.Has("name"))
                        return $"attribute '{key}' of set '{name}' writes name; in a mapping the key is the name (§6.5).";
                    var entry = new YamlMapping();
                    entry.Add("name", new YamlScalar(key, true));
                    foreach (var k in am.Keys) entry.Add(k, am.Get(k));
                    list.Items.Add(entry);
                }
                Remove(root, "attributes");
                root.Add("attributes", list);
            }
            if (root.Get("attributes") is YamlSequence attrs && !root.Has("attributeSets"))
                foreach (var item in attrs.Items)
                {
                    if (!(item is YamlMapping am)) continue;
                    string attr = Str(am.Get("name")) ?? Str(am.Get("id"));
                    if (am.Has("id"))
                        return $"attribute '{attr}' of set '{name}' writes id; only a document's root takes id, an Attribute writes name (§1.3, §5.7).";
                    var written = BaseValueSpellings.Where(am.Has).ToList();
                    if (written.Count > 1)
                        return $"attribute '{attr}' of set '{name}' writes {string.Join(" and ", written)}; an Attribute writes one of defaultBaseValue, default, base and initial (§5.7).";
                    if (written.Count == 1 && written[0] != "defaultBaseValue") Rename(am, written[0], "defaultBaseValue");
                }

            // A controller's attributeSets entries: set and initial.
            if (root.Get("attributeSets") is YamlSequence sets)
                foreach (var item in sets.Items)
                {
                    if (!(item is YamlMapping sm)) continue;
                    if (sm.Has("set"))
                    {
                        if (sm.Has("name"))
                            return $"controller '{name}' has an attributeSets entry that writes both name and set; set is another spelling of name, so write one (§4.6).";
                        Rename(sm, "set", "name");
                    }
                    if (!sm.Has("initial")) continue;
                    string setName = Str(sm.Get("name"));
                    if (sm.Has("attributes"))
                        return $"controller '{name}' has an attributeSets entry '{setName}' that writes both initial and attributes; initial is the short form of attributes, so write one (§4.6).";
                    if (!(sm.Get("initial") is YamlMapping initial))
                        return $"controller '{name}' has an attributeSets entry '{setName}' whose initial is not a mapping from an Attribute name to a number (§4.6).";
                    var list = new YamlSequence();
                    foreach (var key in initial.Keys)
                    {
                        if (!(initial.Get(key) is YamlScalar v && !v.WasQuoted && YamlParser.TryParseNumber(v, out double n) &&
                              !double.IsNaN(n) && !double.IsInfinity(n)))
                            return $"controller '{name}' has an attributeSets entry '{setName}' whose initial value for '{key}' is not a number (§4.6).";
                        var entry = new YamlMapping();
                        entry.Add("name", new YamlScalar(key, true));
                        entry.Add("baseValue", v);
                        list.Items.Add(entry);
                    }
                    Rename(sm, "initial", "attributes");
                    sm.Add("attributes", list);
                }

            // A tag registry's entries: name for tag.
            if ((hint ?? Detect(root)) == SpecEntityKind.GameplayTagRegistry && root.Get("tags") is YamlSequence tags)
                foreach (var item in tags.Items)
                {
                    if (!(item is YamlMapping tm) || !tm.Has("name")) continue;
                    if (tm.Has("tag"))
                        return $"tag entry '{Str(tm.Get("tag"))}' writes both tag and name; name is another spelling of tag, so write one (§7).";
                    Rename(tm, "name", "tag");
                }

            // An effect's modifiers: op, and an operation with a lower-case first letter.
            if (root.Get("modifiers") is YamlSequence mods)
                foreach (var item in mods.Items)
                {
                    if (!(item is YamlMapping mm)) continue;
                    bool hasOp = mm.Has("op"), hasOperation = mm.Has("operation");
                    if (hasOp && hasOperation)
                        return $"effect '{name}' has a modifier that writes both op and operation; op is another spelling of operation, so write one (§9.4).";
                    if (!hasOp && !hasOperation)
                        return $"effect '{name}' has a modifier with no operation; a modifier writes operation or op (§9.4).";
                    if (hasOp) Rename(mm, "op", "operation");
                    var op = mm.Get("operation");
                    string value = Str(op);
                    string upper = value switch
                    {
                        "add" => "Add", "addPost" => "AddPost", "multiply" => "Multiply", "override" => "Override",
                        _ => null,
                    };
                    if (upper != null) mm.Add("operation", new YamlScalar(upper, op is YamlScalar q && q.WasQuoted));
                    else if (hasOp && value != "Add" && value != "AddPost" && value != "Multiply" && value != "Override")
                        return $"effect '{name}' has a modifier whose op '{value}' is not an operation; it is Add, AddPost, Multiply or Override, the first letter in either case (§9.4).";
                }
            return null;
        }

        /// <summary>Renames <paramref name="from"/> to <paramref name="to"/>, keeping its place among the keys.</summary>
        private static void Rename(YamlMapping m, string from, string to)
        {
            var value = m.Get(from);
            int at = m.Keys.IndexOf(from);
            m.Children.Remove(from);
            m.Keys[at] = to;
            m.Children[to] = value;
        }

        private static string EffectShortForms(YamlMapping root, string name)
        {
            if (root.Get("duration") is YamlMapping g && (!g.Has("type") || g.Has("policy") || g.Has("seconds")))
            {
                if (g.Has("type"))
                    return $"effect '{name}' has a duration group with type; a group writes policy and/or seconds, and type is the key of a magnitude (§9.2).";
                if (root.Has("durationPolicy"))
                    return $"effect '{name}' writes a duration group beside durationPolicy; the group holds the policy, so write one (§9.2).";
                if (g.Keys.Count == 0)
                    return $"effect '{name}' has an empty duration group; a group writes policy, seconds or both (§9.2).";
                foreach (var key in g.Keys)
                    if (key != "policy" && key != "seconds")
                        return $"effect '{name}' has '{key}' in its duration group; a group holds only policy and seconds (§9.2).";
                string policy = g.Has("policy") ? Str(g.Get("policy")) : null;
                if (g.Has("policy") && policy != "Instant" && policy != "HasDuration" && policy != "Infinite")
                    return $"effect '{name}' has the duration group policy '{policy}'; it is Instant, HasDuration or Infinite (§9.2).";
                if (g.Has("seconds") && !(g.Get("seconds") is YamlScalar sec && !sec.WasQuoted &&
                                          YamlParser.TryParseNumber(sec, out double secs) &&
                                          !double.IsNaN(secs) && !double.IsInfinity(secs) && secs > 0))
                    return $"effect '{name}' has a duration group whose seconds is not a number above 0 (§9.2).";
                if (policy == "HasDuration" && !g.Has("seconds"))
                    return $"effect '{name}' has the duration group policy HasDuration without seconds; HasDuration needs a duration (§9.2).";
                Remove(root, "duration");
                if (policy != null) root.Add("durationPolicy", g.Get("policy"));
                if (g.Has("seconds")) root.Add("duration", g.Get("seconds"));
            }

            if (root.Get("period") is YamlMapping pm && pm.Has("seconds"))
            {
                if (pm.Has("period"))
                    return $"effect '{name}' writes both period and seconds in its period; seconds is another spelling of period, so write one (§9.3).";
                var seconds = pm.Get("seconds");
                Remove(pm, "seconds");
                pm.Add("period", seconds);
            }

            if (BareBacking(root.Get("duration")) is string badDuration) return badDuration;
            if (root.Get("modifiers") is YamlSequence mods)
                foreach (var item in mods.Items)
                {
                    if (!(item is YamlMapping mod)) continue;
                    if (BareIn(mod, "attribute") is string bad) return bad;
                    if (BareBacking(mod.Get("magnitude")) is string badMagnitude) return badMagnitude;
                }
            if (root.Get("area") is YamlMapping area && BareBacking(area.Get("radius")) is string badRadius) return badRadius;

            // draft.33 (§9.2): a period needs a duration or a written policy to infer from.
            if (root.Has("period") && !root.Has("duration") && !root.Has("durationPolicy"))
                return $"effect '{name}' has a period and neither a duration nor a durationPolicy; write a duration or durationPolicy: Infinite (§9.2).";
            // draft.33 (§9.2): an effect without durationPolicy is HasDuration when it has a duration, else Instant.
            if (!root.Has("durationPolicy"))
                root.Add("durationPolicy", new YamlScalar(root.Has("duration") ? "HasDuration" : "Instant", false));
            // §9.4.2 (draft.31): a number for a duration, a modifier magnitude or an area radius is a ScalableFloat.
            NumberAsScalableFloat(root, "duration");
            if (root.Get("modifiers") is YamlSequence numberMods)
                foreach (var item in numberMods.Items)
                    if (item is YamlMapping mod) NumberAsScalableFloat(mod, "magnitude");
            if (root.Get("area") is YamlMapping numberArea) NumberAsScalableFloat(numberArea, "radius");
            // draft.33 (§9.3): a number period n is {period: n}.
            if (root.Get("period") is YamlScalar p && !YamlParser.IsAbsent(p))
            {
                var pm2 = new YamlMapping();
                pm2.Add("period", p);
                root.Add("period", pm2);
            }
            return null;
        }

        private static string AttributeSetShortForms(YamlMapping root, string name)
        {
            if (name != null && name.Contains("."))
                return $"attribute set '{name}' has a dot in its name; a set name holds no dot (§6.5).";
            if (!(root.Get("attributes") is YamlSequence attrs)) return null;
            foreach (var item in attrs.Items)
            {
                if (!(item is YamlMapping am)) continue;
                string attr = Str(am.Get("name"));
                if (attr != null && attr.Contains("."))
                    return $"attribute '{attr}' of set '{name}' has a dot in its name; an attribute name holds no dot (§5.7, §6.5).";
                foreach (var bound in new[] { "min", "max" })
                {
                    // A bound written as a number is a literal; only a name is a reference.
                    if (am.Get(bound) is YamlScalar s && (s.WasQuoted || !YamlParser.TryParseNumber(s, out _)) &&
                        BareIn(am, bound) is string bad)
                        return bad;
                }
            }
            return null;
        }

        private static string ControllerShortForms(YamlMapping root)
        {
            // draft.31 (§4.6): a plain name in attributeSets, abilities or startupEffects is the entry with that name.
            PlainNameEntries(root.Get("attributeSets"), "name");
            PlainNameEntries(root.Get("abilities"), "abilityClass");
            PlainNameEntries(root.Get("startupEffects"), "effectClass");
            if (ControllerAbilitiesRefusal(root) is string badAbility) return badAbility;
            if (!(root.Get("attributeSets") is YamlSequence sets)) return null;
            foreach (var item in sets.Items)
            {
                if (!(item is YamlMapping sm) || !(sm.Get("attributes") is YamlSequence attrs)) continue;
                string setName = Str(sm.Get("name"));
                foreach (var a in attrs.Items)
                {
                    if (!(a is YamlMapping am)) continue;
                    if (BareIn(am, "name", setName) is string bad) return bad;
                }
            }
            return null;
        }

        private static readonly string[] ControllerAbilityFields = { "abilityClass", "level", "inputId" };

        // §4.6 / gameplay_controller.yaml: each abilities entry (in its long form) is {abilityClass, level?, inputId?},
        // abilityClass a non-empty name, level an integer >= 1, inputId a name.
        private static string ControllerAbilitiesRefusal(YamlMapping root)
        {
            var list = root.Get("abilities");
            if (YamlParser.IsAbsent(list)) return null;
            if (!(list is YamlSequence seq)) return "'abilities' must be a list of ability names or {abilityClass, level?, inputId?} entries (§4.6).";
            for (int i = 0; i < seq.Items.Count; i++)
            {
                string at = $"abilities entry #{i + 1}";
                if (!(seq.Items[i] is YamlMapping g))
                    return $"{at} is neither an ability name nor {{abilityClass, level?, inputId?}} (§4.6).";
                foreach (var key in g.Keys)
                    if (Array.IndexOf(ControllerAbilityFields, key) < 0)
                        return $"{at}: unknown field '{key}' (§4.6). Allowed fields: {string.Join(", ", ControllerAbilityFields)}.";
                if (!(g.Get("abilityClass") is YamlScalar cls) || string.IsNullOrEmpty(Str(cls)))
                    return $"{at}: missing 'abilityClass' (§4.6).";
                if (g.Has("level") && !YamlParser.IsAbsent(g.Get("level")) &&
                    (!(g.Get("level") is YamlScalar lv) || lv.WasQuoted || !YamlParser.TryParseNumber(lv, out double level) ||
                     level != Math.Floor(level) || level < 1 || level > int.MaxValue))
                    return $"{at} ('{Str(cls)}'): 'level' must be an integer >= 1 (§4.6).";
                if (g.Has("inputId") && !YamlParser.IsAbsent(g.Get("inputId")) &&
                    (!(g.Get("inputId") is YamlScalar input) || string.IsNullOrEmpty(Str(input))))
                    return $"{at} ('{Str(cls)}'): 'inputId' must be an Action Name (§4.6).";
            }
            return null;
        }

        private static string BareBacking(YamlNode magnitude) =>
            magnitude is YamlMapping m ? BareIn(m, "backingAttribute") : null;

        /// <summary>
        /// Rewrites <c>m[key]</c> from <c>SetName.AttributeName</c> to <c>AttributeName</c> (§6.5), or returns why it is
        /// refused: more than one dot, an empty part, or (when <paramref name="expectedSet"/> is given) another set.
        /// </summary>
        private static string BareIn(YamlMapping m, string key, string expectedSet = null)
        {
            if (!(m.Get(key) is YamlScalar s) || YamlParser.IsAbsent(s)) return null;
            string written = Str(s);
            if (written == null || !written.Contains(".")) return null;
            if (!SplitQualified(written, out string set, out string attr))
                return $"'{written}' is not an attribute reference; one is written AttributeName or SetName.AttributeName, with at most one dot (§6.5).";
            if (expectedSet != null && set != expectedSet)
                return $"'{written}' is listed under the set '{expectedSet}' but names the set '{set}' (§6.5).";
            // The bare name is a name: mark it quoted so `Vitals.100` or `Vitals.null` stays a string.
            m.Add(key, new YamlScalar(attr, true));
            return null;
        }

        /// <summary>Splits <c>SetName.AttributeName</c> (exactly one dot, both parts non-empty).</summary>
        public static bool SplitQualified(string written, out string set, out string attr)
        {
            set = attr = null;
            int dot = written.IndexOf('.');
            if (dot <= 0 || dot == written.Length - 1 || written.IndexOf('.', dot + 1) >= 0) return false;
            set = written.Substring(0, dot);
            attr = written.Substring(dot + 1);
            return true;
        }

        private static void Remove(YamlMapping m, string key)
        {
            m.Keys.Remove(key);
            m.Children.Remove(key);
        }

        // ---- Attribute set ----

        public static void PopulateAttributeSet(AttributeSetDefinition so, YamlMapping m)
        {
            var attrs = new List<AttributeDefinition>();
            if (m.Get("attributes") is YamlSequence seq)
            {
                foreach (var item in seq.Items)
                    if (item is YamlMapping am) attrs.Add(MapAttribute(am));
            }

            string display = null, desc = null;
            if (m.Get("metadata") is YamlMapping meta)
            {
                display = Str(meta.Get("displayName"));
                desc = Str(meta.Get("description"));
            }

            so.Populate(Str(m.Get("name")), StrList(m.Get("dependencies")), attrs, display, desc);
        }

        private static AttributeDefinition MapAttribute(YamlMapping m)
        {
            var a = new AttributeDefinition
            {
                Name = Str(m.Get("name")),
                DefaultBaseValue = F(m, "defaultBaseValue"),
                Category = ParseCategory(Str(m.Get("category"))),
                Replication = ParseReplication(Str(m.Get("replicationMode"))),
                Min = AttributeBound.Off,
                Max = AttributeBound.Off
            };

            // draft.32: the bounds are the attribute's own min and max (formerly Clamping {Min, Max}).
            a.Min = MapBound(m.Get("min"));
            a.Max = MapBound(m.Get("max"));

            if (m.Get("metadata") is YamlMapping meta)
            {
                a.DisplayName = Str(meta.Get("displayName"));
                a.Description = Str(meta.Get("description"));
                a.UICategory = Str(meta.Get("uiCategory"));
            }
            return a;
        }

        private static AttributeBound MapBound(YamlNode node)
        {
            if (!(node is YamlScalar s)) return AttributeBound.Off;
            if (!s.WasQuoted && float.TryParse(s.Raw, NumberStyles.Float, CultureInfo.InvariantCulture, out float v))
                return AttributeBound.FromLiteral(v);
            var str = Str(s);
            return str == null ? AttributeBound.Off : AttributeBound.FromReference(str);
        }

        // ---- Gameplay effect ----

        public static void PopulateEffect(GameplayEffectDefinition so, YamlMapping m)
        {
            var duration = MapMagnitude(m.Get("duration"));

            var period = default(PeriodDefinition);
            if (m.Get("period") is YamlMapping pm)
            {
                period.Period = D(pm, "period");
                period.ExecuteOnApplication = B(pm.Get("executeOnApplication"));
            }

            var mods = new List<ModifierDefinition>();
            if (m.Get("modifiers") is YamlSequence ms)
            {
                foreach (var item in ms.Items)
                {
                    if (item is YamlMapping mm)
                    {
                        mods.Add(new ModifierDefinition
                        {
                            Attribute = Str(mm.Get("attribute")),
                            Operation = ParseOp(Str(mm.Get("operation"))),
                            Magnitude = MapMagnitude(mm.Get("magnitude")),
                            Channel = Str(mm.Get("channel"))
                        });
                    }
                }
            }

            so.Populate(
                Str(m.Get("name")),
                ParseDuration(Str(m.Get("durationPolicy"))),
                duration, period,
                ParseExecution(Str(m.Get("executionPolicy"))),
                I(m, "priority"),
                mods,
                StrList(m.Get("grantedTags")),
                StrList(m.Get("applicationRequiredTags")),
                StrList(m.Get("gameplayCues")));
            so.SetMaxInstances(I(m, "maxInstances"));
            var overflow = Str(m.Get("overflowPolicy"));
            so.SetOverflowPolicy(overflow == "RefreshDuration" ? OverflowPolicy.RefreshDuration
                : overflow == "ReplaceOldest" ? OverflowPolicy.ReplaceOldest : OverflowPolicy.Reject);
            so.SetEffectTags(StrList(m.Get("effectTags")));
            so.SetRemoveEffectsWithTags(StrList(m.Get("removeEffectsWithTags")));
            so.SetExpirationEffects(StrList(m.Get("expirationEffects")));
            so.SetApplicationBlockedTags(StrList(m.Get("applicationBlockedTags")));

            // §9.8 GrantedAbilities: abilities by name, bound to definitions with BindGrantedAbilities.
            var grants = new List<EffectAbilityGrant>();
            if (m.Get("grantedAbilities") is YamlSequence gs)
                foreach (var item in gs.Items)
                    if (item is YamlMapping gm)
                        grants.Add(new EffectAbilityGrant
                        {
                            AbilityClass = Str(gm.Get("abilityClass")),
                            Level = gm.Has("level") ? I(gm, "level") : 1,
                            InputID = Str(gm.Get("inputId")),
                        });
            so.SetGrantedAbilities(grants);

            // §17.3 Area: every application of the effect is an area application.
            if (m.Get("area") is YamlMapping am)
            {
                so.SetArea(new AreaDefinition
                {
                    Enabled = true,
                    Shape = Str(am.Get("shape")) == "Cone" ? AreaShape.Cone : AreaShape.Sphere,
                    Radius = MapMagnitude(am.Get("radius")),
                    HalfAngleDeg = F(am, "halfAngleDeg"),
                    RequireTags = StrList(am.Get("requireTags")),
                    ExcludeTags = StrList(am.Get("excludeTags")),
                    MaxTargets = I(am, "maxTargets"),
                    Affiliation = ParseAffiliation(Str(am.Get("affiliation"))),
                });
            }

            // §9.1 Metadata (draft.16): presentation only, imported like an ability's.
            string display = null, desc = null;
            if (m.Get("metadata") is YamlMapping meta)
            {
                display = Str(meta.Get("displayName"));
                desc = Str(meta.Get("description"));
            }
            so.SetMetadata(display, desc);

            // §9.6 custom execution: the schema's `Executions` is a list of { CalculatorClass }. The
            // reference effect runs a single ExecCalc, so map the first CalculatorClass. Previously dropped,
            // which left HasExecution=false — imported execution-driven combat effects silently did nothing.
            if (m.Get("executions") is YamlSequence execs)
            {
                foreach (var item in execs.Items)
                {
                    if (item is YamlMapping em)
                    {
                        var cls = Str(em.Get("calculatorClass"));
                        if (!string.IsNullOrEmpty(cls)) { so.SetExecutionClass(cls); break; }
                    }
                }
            }
        }

        /// <summary>
        /// Returns why an effect document is invalid before it is mapped, or null. §9.8 / schema (draft.20): an
        /// Instant effect has no instance to hold a grant, so <c>GrantedAbilities</c> on it is refused.
        /// </summary>
        public static string ValidateEffectDocument(YamlMapping m)
        {
            if (Str(m.Get("durationPolicy")) == "Instant" && m.Has("grantedAbilities"))
                return $"effect '{Str(m.Get("name"))}' is Instant and has GrantedAbilities; an Instant effect cannot grant abilities (§9.8).";
            // §17.3 / schema: an area has a shape, a radius, and a half-angle for a Cone; a static radius (a number or
            // a ScalableFloat without a curve) must be greater than zero.
            if (m.Get("area") is YamlMapping area)
            {
                string shape = Str(area.Get("shape"));
                if (shape != "Sphere" && shape != "Cone")
                    return $"effect '{Str(m.Get("name"))}' has an area whose shape is not Sphere or Cone (§17.3).";
                if (!area.Has("radius"))
                    return $"effect '{Str(m.Get("name"))}' has an area with no radius (§17.3).";
                if (shape == "Cone" && !area.Has("halfAngleDeg"))
                    return $"effect '{Str(m.Get("name"))}' has a Cone area with no halfAngleDeg (§17.3).";
                if (StaticRadius(area.Get("radius")) is double r && !(r > 0))
                    return $"effect '{Str(m.Get("name"))}' has an area radius of {r.ToString(CultureInfo.InvariantCulture)}; a static radius must be greater than zero (§17.3).";
            }
            // draft.31: only the controller's lists take a string short form; an effect's grant is always a mapping.
            if (m.Get("grantedAbilities") is YamlSequence gs)
                foreach (var item in gs.Items)
                    if (!(item is YamlMapping))
                        return $"effect '{Str(m.Get("name"))}' has a GrantedAbilities entry that is not a mapping; an effect's grant is {{AbilityClass, Level?, InputID?}} (§9.8).";
            return null;
        }

        /// <summary>
        /// Returns why an imported effect is invalid, or null. SPEC §9.1 / §9.4.2: a HasDuration effect whose
        /// Duration is a flat ScalableFloat (no Curve) needs a finite Value greater than zero. A curve-backed or
        /// otherwise evaluated Duration resolves at apply time (Value × Curve(x) can be positive even when Value
        /// is not), so it is checked by the runtime on the resolved Duration instead.
        /// </summary>
        public static string ValidateEffect(GameplayEffectDefinition effect)
        {
            // §9.4.2: Level is the only CurveInput the specification defines (schema enum [Level]).
            if (!IsLevelCurveInput(effect.Duration.CurveInput))
                return BadCurveInput(effect, effect.Duration.CurveInput);
            foreach (var mod in effect.Modifiers)
                if (!IsLevelCurveInput(mod.Magnitude.CurveInput))
                    return BadCurveInput(effect, mod.Magnitude.CurveInput);
            if (effect.DurationPolicy != DurationPolicy.HasDuration) return null;
            var d = effect.Duration;
            if (d.Type != MagnitudeType.ScalableFloat) return null;
            if (!string.IsNullOrEmpty(d.Curve)) return null;
            if (d.Value > 0f && !float.IsInfinity(d.Value)) return null;
            return $"effect '{effect.EffectName}' is HasDuration but its Duration Value is {d.Value.ToString(CultureInfo.InvariantCulture)}; "
                + "it must be finite and greater than zero (SPEC §9.1).";
        }

        // The value the runtime uses for a radius that is a ScalableFloat with no curve, read from the mapped
        // magnitude (a null curve is no curve; a missing value is 0); null for an evaluated one (curve, attribute, ...).
        private static double? StaticRadius(YamlNode n)
        {
            if (!(n is YamlMapping)) return null;
            var mag = MapMagnitude(n);
            if (mag.Type != MagnitudeType.ScalableFloat || !string.IsNullOrEmpty(mag.Curve)) return null;
            return mag.Value;
        }

        private static Jbltx.Ugas.Spatial.Affiliation ParseAffiliation(string s)
            => !string.IsNullOrEmpty(s) && Enum.TryParse<Jbltx.Ugas.Spatial.Affiliation>(s, out var a) ? a : Jbltx.Ugas.Spatial.Affiliation.ExcludeSelf;

        private static bool IsLevelCurveInput(string curveInput) => string.IsNullOrEmpty(curveInput) || curveInput == "Level";

        private static string BadCurveInput(GameplayEffectDefinition effect, string curveInput) =>
            $"effect '{effect.EffectName}' has CurveInput '{curveInput}'; Level is the only curve input (SPEC §9.4.2).";

        // Anything but a mapping (absent) reads as the default definition; ReadShortForms has rewritten a number.
        private static MagnitudeDefinition MapMagnitude(YamlNode n) => n is YamlMapping m ? MapMagnitude(m) : default;

        /// <summary>
        /// draft.31 short form of a list entry: a string <c>"X"</c> reads as <c>{key: X}</c> (§4.6, §7.6, §18.2). A
        /// mapping is returned as is; anything else is null.
        /// </summary>
        public static YamlMapping EntryMapping(YamlNode item, string key)
        {
            if (item is YamlMapping m) return m;
            if (!(item is YamlScalar s) || YamlParser.IsAbsent(s)) return null;
            var entry = new YamlMapping();
            entry.Add(key, s);
            return entry;
        }

        private static bool IsSchema(YamlMapping root, string file)
        {
            var schema = Str(root.Get("$schema"));
            return schema != null && schema.EndsWith("/" + file, StringComparison.Ordinal);
        }

        private static MagnitudeDefinition MapMagnitude(YamlMapping m)
        {
            // §9.4.2: a ScalableFloat with only a Curve is Curve(x); the runtime computes Value × Curve(x).
            string curve = Str(m.Get("curve"));
            return new MagnitudeDefinition
            {
                Type = ParseMagnitudeType(Str(m.Get("type"))),
                Value = F(m, "value", string.IsNullOrEmpty(curve) ? 0f : 1f),
                Curve = curve,
                CurveInput = Str(m.Get("curveInput")),
                BackingAttribute = Str(m.Get("backingAttribute")),
                Source = ParseSource(Str(m.Get("source"))),
                Coefficient = F(m, "coefficient", 1f),
                PreMultiplyAdditive = F(m, "preMultiplyAdditive"),
                PostMultiplyAdditive = F(m, "postMultiplyAdditive"),
                Snapshot = B(m.Get("snapshot")),
                CalculatorClass = Str(m.Get("calculatorClass")),
                DataTag = Str(m.Get("dataTag"))
            };
        }

        // ---- Curve (§9.4.2) ----

        public static void PopulateCurve(CurveDefinition so, YamlMapping m)
        {
            var points = new List<CurvePoint>();
            if (m.Get("points") is YamlSequence seq)
                foreach (var item in seq.Items)
                    points.Add(item is YamlMapping pm
                        ? new CurvePoint(PointValue(pm.Get("in")), PointValue(pm.Get("out")))
                        : new CurvePoint(float.NaN, float.NaN)); // a non-mapping point is refused, not skipped
            string display = null, desc = null;
            if (m.Get("metadata") is YamlMapping meta)
            {
                display = Str(meta.Get("displayName"));
                desc = Str(meta.Get("description"));
            }
            so.Populate(Str(m.Get("name")), points, display, desc);
        }

        // ---- Gameplay ability ----

        // An ability's Tasks, or the children of a WaitAny (§10.8), whose Params.Tasks is kept encoded
        // (AbilityTaskDefinition.EncodeTasks) so a nested WaitAny keeps its own children.
        private static List<AbilityTaskDefinition> Tasks(YamlSequence ts)
        {
            var tasks = new List<AbilityTaskDefinition>();
            if (ts == null) return tasks;
            foreach (var item in ts.Items)
            {
                if (!(item is YamlMapping tm)) continue;
                var task = new AbilityTaskDefinition
                {
                    Type = Str(tm.Get("type")),
                    TickInterval = F(tm, "tickInterval"),
                    Priority = I(tm, "priority"),
                    Params = new List<TaskParam>()
                };
                if (tm.Get("params") is YamlMapping pm)
                {
                    foreach (var specKey in pm.Keys)
                    {
                        var v = pm.Children[specKey];
                        string key = TaskParamKey(task.Type, specKey);
                        string value;
                        if (key == "Tasks" && v is YamlSequence children)
                            value = AbilityTaskDefinition.EncodeTasks(Tasks(children));
                        else
                            // A list param (RequireTags, ExcludeTags) is kept as its items joined by ','.
                            value = v is YamlScalar sc ? sc.Raw
                                : v is YamlSequence seq ? string.Join(",", seq.Items.ConvertAll(i => (i as YamlScalar)?.Raw))
                                : v?.ToString();
                        task.Params.Add(new TaskParam { Key = key, Value = value });
                    }
                }
                tasks.Add(task);
            }
            return tasks;
        }

        // draft.32: the core task types' params are lowerCamelCase in the format; the runtime keeps its own names
        // (AbilityTaskFactory reads Duration, EffectClass, ...), so the importer maps them. Other params (custom
        // task types, or keys a core type does not define) are kept as authored.
        private static readonly Dictionary<string, Dictionary<string, string>> CoreTaskParams =
            new Dictionary<string, Dictionary<string, string>>
            {
                ["WaitDelay"] = new Dictionary<string, string> { ["duration"] = "Duration" },
                ["WaitInputRelease"] = new Dictionary<string, string> { ["inputId"] = "InputID" },
                ["WaitGameplayEvent"] = new Dictionary<string, string> { ["eventTag"] = "EventTag" },
                ["WaitTagAdded"] = new Dictionary<string, string> { ["tag"] = "Tag" },
                ["WaitTagRemoved"] = new Dictionary<string, string> { ["tag"] = "Tag" },
                ["ApplyEffectToOwner"] = new Dictionary<string, string> { ["effectClass"] = "EffectClass" },
                ["RemoveEffectFromOwner"] = new Dictionary<string, string> { ["effectClass"] = "EffectClass" },
                ["ApplyEffectToTarget"] = new Dictionary<string, string>
                {
                    ["effectClass"] = "EffectClass", ["maxRange"] = "MaxRange", ["affiliation"] = "Affiliation",
                    ["requireTags"] = "RequireTags", ["excludeTags"] = "ExcludeTags"
                },
                ["ApplyEffectToActorsInRadius"] = new Dictionary<string, string>
                {
                    ["effectClass"] = "EffectClass", ["radius"] = "Radius", ["affiliation"] = "Affiliation",
                    ["requireTags"] = "RequireTags", ["excludeTags"] = "ExcludeTags", ["maxTargets"] = "MaxTargets"
                },
                ["WaitAny"] = new Dictionary<string, string> { ["tasks"] = "Tasks" },
            };

        private static string TaskParamKey(string type, string key)
            => type != null && CoreTaskParams.TryGetValue(type, out var keys) && keys.TryGetValue(key, out var runtime) ? runtime : key;

        /// <summary>The six tag lists of an ability (§10.2), top-level keys since draft.32.</summary>
        public static readonly string[] AbilityTagLists =
        {
            "abilityTags", "blockAbilitiesWithTags", "cancelAbilitiesWithTags",
            "activationRequiredTags", "activationBlockedTags", "activationOwnedTags"
        };

        public static void PopulateAbility(GameplayAbilityDefinition so, YamlMapping m)
        {
            var tagSet = new AbilityTagSet
            {
                AbilityTags = new List<string>(),
                BlockedByTags = new List<string>(),
                BlockAbilitiesWithTags = new List<string>(),
                CancelAbilitiesWithTags = new List<string>(),
                ActivationRequiredTags = new List<string>(),
                ActivationBlockedTags = new List<string>(),
                ActivationOwnedTags = new List<string>()
            };
            // draft.32: the six tag lists are top-level keys of the ability (formerly a Tags block).
            tagSet.AbilityTags = StrList(m.Get("abilityTags"));
            tagSet.BlockAbilitiesWithTags = StrList(m.Get("blockAbilitiesWithTags"));
            tagSet.CancelAbilitiesWithTags = StrList(m.Get("cancelAbilitiesWithTags"));
            tagSet.ActivationRequiredTags = StrList(m.Get("activationRequiredTags"));
            tagSet.ActivationBlockedTags = StrList(m.Get("activationBlockedTags"));
            tagSet.ActivationOwnedTags = StrList(m.Get("activationOwnedTags"));

            var tasks = Tasks(m.Get("tasks") as YamlSequence);

            string display = null, desc = null;
            if (m.Get("metadata") is YamlMapping meta)
            {
                display = Str(meta.Get("displayName"));
                desc = Str(meta.Get("description"));
            }

            so.Populate(Str(m.Get("name")), tagSet, tasks, Str(m.Get("cost")), Str(m.Get("cooldown")), display, desc);
            so.SetMaxRange(F(m, "maxRange"));
            so.SetTarget(AbilityTarget(m));
        }

        // ---- Gameplay tag registry ----

        public static void PopulateTagRegistry(GameplayTagRegistry so, YamlMapping m)
        {
            var entries = new List<GameplayTagRegistry.Entry>();
            if (m.Get("tags") is YamlSequence seq)
            {
                foreach (var item in seq.Items)
                {
                    if (item is YamlMapping tm)
                    {
                        entries.Add(new GameplayTagRegistry.Entry
                        {
                            Tag = Str(tm.Get("tag")),
                            Description = Str(tm.Get("description")),
                            AllowMultiple = B(tm.Get("allowMultiple"))
                        });
                    }
                }
            }
            so.SetEntries(entries);
        }

        // ---- Input mapping ----

        /// <summary>
        /// Fills an input mapping (§11.5). Binding <c>Modifiers</c> are resolved by name, and the binding kind
        /// (chord or axis) is chosen from the Action's value type, through <paramref name="pack"/>; validate first
        /// with <see cref="ValidateInputMapping(YamlMapping, InputPackContext)"/>.
        /// </summary>
        public static void PopulateInputMapping(InputMappingDefinition so, YamlMapping m, InputPackContext pack = null)
        {
            pack ??= InputPackContext.Empty;
            var bindings = new List<InputBinding>();
            if (m.Get("bindings") is YamlSequence seq)
            {
                foreach (var item in seq.Items)
                {
                    if (!(item is YamlMapping bm)) continue;
                    var b = new InputBinding
                    {
                        Action = Str(bm.Get("action")),
                        Priority = I(bm, "priority"),
                        Rebindable = B(bm.Get("isRebindable"), true),
                        HoldThreshold = F(bm, "holdThreshold"),
                        RequiredTags = bm.Get("tags") is YamlMapping tm ? StrList(tm.Get("requiredTags")) : new List<string>()
                    };
                    if (bm.Get("compositeInputs") is YamlMapping cm)
                    {
                        b.Kind = BindingKind.Composite;
                        b.Up = MapDeviceInput(cm.Get("up"));
                        b.Down = MapDeviceInput(cm.Get("down"));
                        b.Left = MapDeviceInput(cm.Get("left"));
                        b.Right = MapDeviceInput(cm.Get("right"));
                        b.Forward = MapDeviceInput(cm.Get("forward"));
                        b.Backward = MapDeviceInput(cm.Get("backward"));
                    }
                    else if (bm.Get("inputs") is YamlSequence inputs)
                    {
                        foreach (var i in inputs.Items) b.Inputs.Add(MapDeviceInput(i));
                        b.Kind = KindOf(b.Action, inputs, pack);
                    }
                    foreach (var name in StrList(bm.Get("modifiers")))
                        if (pack.TryGetModifier(name, out var mod, out _)) b.Modifiers.Add(mod);
                    bindings.Add(b);
                }
            }
            so.Populate(Str(m.Get("actionSet")), Str(m.Get("platform")), bindings);
        }

        private static DeviceInput MapDeviceInput(YamlNode n)
            => n is YamlMapping m ? new DeviceInput(Str(m.Get("device")), Str(m.Get("input"))) : default;

        // §11.5 binding types. A Digital action makes several Inputs a chord; an Axis2D/Axis3D action makes them
        // the X, Y, Z components. When the pack does not declare the action, the inputs decide: catalogued analog
        // inputs form an axis binding, buttons a chord. A lone catalogued 2D input (whole stick, Mouse.Axis), or a lone
        // uncatalogued input of a declared Axis2D/Axis3D action, is read as a vector.
        private static BindingKind KindOf(string action, YamlSequence inputs, InputPackContext pack)
        {
            bool declared = pack.TryGetActionValueType(action, out var vt);
            if (inputs.Items.Count == 1)
                return SingleInputKind(declared, vt, Classify(inputs.Items[0]), out _) ?? BindingKind.Simple;
            if (declared)
                return vt == InputValueType.Digital ? BindingKind.Chord : BindingKind.Axis;
            return inputs.Items.All(IsAnalog) ? BindingKind.Axis : BindingKind.Chord;
        }

        // §11.5, one entry of 'Inputs': declared ValueType x input class -> binding kind, or null with the error.
        // Digital / Axis1D / undeclared: a scalar (key, button, analog axis) or uncatalogued input is Simple, a 2D input
        // a vector. Axis2D: a 2D input or an uncatalogued input (assumed to report a vector). Axis3D: only an
        // uncatalogued input; a catalogued 2D input lacks Z. A scalar never feeds an Axis2D/Axis3D action alone.
        private static BindingKind? SingleInputKind(bool declared, InputValueType vt, InputClass? c, out string error)
        {
            error = null;
            bool vector = declared && (vt == InputValueType.Axis2D || vt == InputValueType.Axis3D);
            if (c == null) return vector ? BindingKind.Axis : BindingKind.Simple;
            if (c == InputClass.Axis2D)
            {
                if (declared && vt == InputValueType.Axis3D)
                {
                    error = "an Axis3D action needs three single-axis inputs or one 3D input; a 2D input supplies only X and Y (§11.5).";
                    return null;
                }
                return BindingKind.Axis;
            }
            if (vector)
            {
                error = vt == InputValueType.Axis2D
                    ? "an Axis2D action needs two single-axis inputs (X, Y) or one 2D input (e.g. a whole stick or Mouse.Axis); " +
                      $"a single {(c == InputClass.Button ? "digital" : "single-axis")} input supplies only one component (§11.5)."
                    : "an Axis3D action needs three single-axis inputs (X, Y, Z) or one 3D input; " +
                      $"a single {(c == InputClass.Button ? "digital" : "single-axis")} input supplies only one component (§11.5).";
                return null;
            }
            return BindingKind.Simple;
        }

        /// <summary>
        /// The errors of an input mapping: a <c>Keyboard</c>, <c>Mouse</c>, <c>Gamepad</c> or <c>Gyro</c> input
        /// must be a name of the closed catalogue (<see cref="DeviceInputCatalogue"/>), an axis binding must have one
        /// entry per component or a single vector input (§11.5), and every <c>Modifiers</c> name must resolve to a
        /// valid Input Modifier of <paramref name="pack"/> (§11.6). Empty when every binding is valid.
        /// </summary>
        public static List<string> ValidateInputMapping(YamlMapping m, InputPackContext pack = null)
        {
            pack ??= InputPackContext.Empty;
            var errors = new List<string>();
            if (!(m.Get("bindings") is YamlSequence seq) || seq.Items.Count == 0)
            {
                errors.Add("'bindings' (§11.5) must be a non-empty sequence of bindings.");
                return errors;
            }
            for (int index = 0; index < seq.Items.Count; index++)
            {
                if (!(seq.Items[index] is YamlMapping bm))
                {
                    errors.Add($"binding #{index}: expected a mapping with 'action' and 'inputs' or 'compositeInputs' (§11.5).");
                    continue;
                }
                string action = Str(bm.Get("action"));
                if (action == null)
                {
                    errors.Add($"binding #{index}: missing 'action' (§11.5).");
                    action = "#" + index;
                }
                foreach (var key in bm.Keys)
                    if (Array.IndexOf(BindingFields, key) < 0)
                        errors.Add($"binding '{action}': unknown field '{key}' (§11.5). Allowed fields: {string.Join(", ", BindingFields)}.");
                bool hasInputs = bm.Has("inputs"), hasComposite = bm.Has("compositeInputs");
                if (hasInputs == hasComposite)
                    errors.Add($"binding '{action}': exactly one of 'inputs' or 'compositeInputs' is required (§11.5).");
                if (hasInputs && !(bm.Get("inputs") is YamlSequence s0 && s0.Items.Count > 0))
                    errors.Add($"binding '{action}': 'inputs' must be a non-empty sequence of {{device, input}} mappings (§11.5).");
                if (hasComposite && !(bm.Get("compositeInputs") is YamlMapping))
                    errors.Add($"binding '{action}': 'compositeInputs' must be a mapping of slots ({string.Join(", ", CompositeSlots)}) " +
                               "to {device, input} mappings (§11.5).");
                CheckHoldAndTags(bm, action, errors);
                CheckModifiers(bm, action, pack, errors);
                if (bm.Get("inputs") is YamlSequence inputs && inputs.Items.Count > 0)
                {
                    for (int k = 0; k < inputs.Items.Count; k++) CheckDeviceInput(inputs.Items[k], action, $"inputs[{k}]", errors);
                    CheckInputsShape(inputs, action, pack, errors);
                }
                if (bm.Get("compositeInputs") is YamlMapping cm)
                    foreach (var key in cm.Keys)
                    {
                        if (Array.IndexOf(CompositeSlots, key) < 0)
                            errors.Add($"binding '{action}': unknown compositeInputs slot '{key}' (§11.5). " +
                                       $"Allowed slots: {string.Join(", ", CompositeSlots)}.");
                        else
                        {
                            CheckDeviceInput(cm.Get(key), action, $"compositeInputs.{key}", errors);
                            if (Classify(cm.Get(key)) is InputClass c && c != InputClass.Button)
                                errors.Add($"binding '{action}': 'compositeInputs.{key}' is an analog input (§11.4 Axis); a compositeInputs slot takes " +
                                           "a digital input (§11.5). Bind a key or button, or bind the analog input under 'inputs'.");
                        }
                    }
            }
            return errors;
        }

        private static void CheckHoldAndTags(YamlMapping bm, string action, List<string> errors)
        {
            if (bm.Has("holdThreshold") &&
                !(float.TryParse(Str(bm.Get("holdThreshold")), NumberStyles.Float, CultureInfo.InvariantCulture, out var hold) &&
                  hold >= 0f && !float.IsInfinity(hold)))
                errors.Add($"binding '{action}': 'holdThreshold' must be a number of seconds >= 0 (§11.5).");
            if (!bm.Has("tags")) return;
            if (!(bm.Get("tags") is YamlMapping tm))
            {
                errors.Add($"binding '{action}': 'tags' must be a mapping with 'requiredTags' (§11.5).");
                return;
            }
            foreach (var key in tm.Keys)
                if (key != "requiredTags")
                    errors.Add($"binding '{action}': unknown tags field '{key}' (§11.5). Allowed fields: requiredTags.");
            if (tm.Has("requiredTags") && !(tm.Get("requiredTags") is YamlSequence))
                errors.Add($"binding '{action}': 'tags.requiredTags' must be a sequence of tag names (§11.5).");
        }

        private static void CheckModifiers(YamlMapping bm, string action, InputPackContext pack, List<string> errors)
        {
            if (!bm.Has("modifiers")) return;
            if (!(bm.Get("modifiers") is YamlSequence ms))
            {
                errors.Add($"binding '{action}': 'modifiers' must be a sequence of Input Modifier names (§11.6).");
                return;
            }
            foreach (var n in ms.Items)
            {
                string name = Str(n);
                if (!pack.TryGetModifier(name, out _, out var why))
                    errors.Add($"binding '{action}': modifier '{name}': {why}.");
            }
        }

        // §11.5: several Inputs are a chord (Digital action) or an axis binding (Axis2D/Axis3D: one entry per
        // component, each a single-axis input, or exactly one entry reporting a vector of that size).
        private static void CheckInputsShape(YamlSequence inputs, string action, InputPackContext pack, List<string> errors)
        {
            int count = inputs.Items.Count;
            bool known = pack.TryGetActionValueType(action, out var vt);
            var classes = inputs.Items.Select(Classify).ToList();
            if (count == 1)
            {
                if (SingleInputKind(known, vt, classes[0], out var why) == null)
                    errors.Add($"binding '{action}': {why}");
                return;
            }
            if (known && vt == InputValueType.Axis1D)
            {
                errors.Add($"binding '{action}': an Axis1D action takes its value from a single entry of 'inputs' (§11.5); got {count}.");
                return;
            }
            if (known && vt == InputValueType.Digital) return; // chord: every input must be active (non-zero)
            if (classes.Any(c => c == InputClass.Axis2D))
            {
                errors.Add($"binding '{action}': a 2D input (§11.4, e.g. a whole stick or Mouse.Axis) must be the only entry of " +
                           "an axis binding's 'inputs' (§11.5); bind its X/Y components instead to list several.");
                return;
            }
            if (known)
            {
                int want = vt == InputValueType.Axis2D ? 2 : 3;
                if (count != want)
                    errors.Add($"binding '{action}': an {vt} action's axis binding needs {want} 'inputs' (X, Y{(want == 3 ? ", Z" : "")}) " +
                               $"or one input reporting a vector (§11.5); got {count}.");
                return;
            }
            // Action not declared in the pack: the inputs must say whether this is a chord or an axis binding.
            int unknown = classes.IndexOf(null);
            if (unknown >= 0)
                errors.Add($"binding '{action}': several 'inputs' including '{Str((inputs.Items[unknown] as YamlMapping)?.Get("input"))}', " +
                           "outside the closed catalogue (e.g. Touch or Custom), " +
                           "and the pack does not declare the action's ValueType (§11.2), so a chord cannot be told from an " +
                           "axis binding (§11.5). Add the action to the pack's input_actions file.");
            else if (classes.Any(c => c == InputClass.Button) && classes.Any(c => c == InputClass.Axis))
                errors.Add($"binding '{action}': 'inputs' mixes buttons and analog (§11.4 Axis) inputs, and the pack does not declare " +
                           "the action's ValueType (§11.2), so a chord cannot be told from an axis binding (§11.5).");
            else if (classes.All(c => c == InputClass.Axis) && count > 3)
                errors.Add($"binding '{action}': an axis binding has at most 3 'inputs' (X, Y, Z) (§11.5); got {count}.");
        }

        private static readonly string[] BindingFields =
            { "action", "inputs", "compositeInputs", "modifiers", "priority", "holdThreshold", "isRebindable", "tags" };

        private static readonly string[] CompositeSlots = { "up", "down", "left", "right", "forward", "backward" };

        private static readonly string[] DeviceInputFields = { "device", "input", "customDeviceName" };

        private static bool IsAnalog(YamlNode n)
            => Classify(n) is InputClass c && (c == InputClass.Axis || c == InputClass.Axis2D);

        private static InputClass? Classify(YamlNode n)
            => n is YamlMapping m ? DeviceInputCatalogue.Classify(Str(m.Get("device")), Str(m.Get("input"))) : null;

        private static void CheckDeviceInput(YamlNode n, string action, string slot, List<string> errors)
        {
            if (!(n is YamlMapping m))
            {
                errors.Add($"binding '{action}': '{slot}' must be a mapping of shape {{device, input}} (§11.5), " +
                           $"e.g. {{device: Keyboard, input: Key.W}}; got {Describe(n)}.");
                return;
            }
            foreach (var key in m.Keys)
                if (Array.IndexOf(DeviceInputFields, key) < 0)
                    errors.Add($"binding '{action}': '{slot}' has unknown field '{key}' (§11.5). " +
                               $"Allowed fields: {string.Join(", ", DeviceInputFields)}.");
            if (m.Has("customDeviceName"))
                errors.Add($"binding '{action}': 'customDeviceName' (§11.5) is not supported yet by the Unity runtime.");
            string device = Str(m.Get("device"));
            string input = Str(m.Get("input"));
            if (!DeviceInputCatalogue.IsKnownDevice(device))
            {
                errors.Add($"binding '{action}': '{slot}' " + (device == null ? "missing 'device'" : $"unknown Device '{device}'") +
                           " (§11.5). Allowed devices (case-sensitive): " + string.Join(", ", DeviceInputCatalogue.Devices) + ".");
                return;
            }
            if (input == null)
            {
                errors.Add($"binding '{action}': '{slot}' missing 'input' for Device '{device}' (§11.5).");
                return;
            }
            if (DeviceInputCatalogue.IsAllowed(device, input)) return;
            errors.Add($"binding '{action}': '{input}' is not a {device} input in the closed catalogue of " +
                       $"{DeviceInputCatalogue.Source}. Allowed {device} inputs: " +
                       string.Join(", ", DeviceInputCatalogue.NamesOf(device)) +
                       ". Use Device: Custom for other hardware or keys.");
        }

        private static string Describe(YamlNode n)
            => n == null ? "nothing" : n is YamlSequence ? "a sequence" : $"the scalar '{Str(n)}'";

        // ---- Gameplay controller config ----

        public static void PopulateController(GameplayControllerConfig so, YamlMapping m)
        {
            var startingValues = new List<GameplayControllerConfig.StartingAttribute>();
            // §4.6 attributeSets: by name; bound to definitions with GameplayControllerConfig.BindAttributeSets
            // (the importer binds the ones defined in the same file).
            var setNames = new List<string>();
            if (m.Get("attributeSets") is YamlSequence sets)
            {
                foreach (var item in sets.Items)
                {
                    if (item is YamlMapping sm)
                    {
                        string setName = Str(sm.Get("name"));
                        if (!string.IsNullOrEmpty(setName)) setNames.Add(setName);
                        if (sm.Get("attributes") is YamlSequence attrs)
                        {
                            foreach (var a in attrs.Items)
                            {
                                // BaseValue overrides the attribute's DefaultBaseValue; when absent the
                                // set's default applies, so no starting value is recorded.
                                if (a is YamlMapping am && am.Has("baseValue"))
                                {
                                    startingValues.Add(new GameplayControllerConfig.StartingAttribute
                                    {
                                        SetName = setName,
                                        AttributeName = Str(am.Get("name")),
                                        BaseValue = F(am, "baseValue")
                                    });
                                }
                            }
                        }
                    }
                }
            }

            string display = null;
            if (m.Get("metadata") is YamlMapping meta) display = Str(meta.Get("displayName"));

            so.Populate(StrList(m.Get("ownedTags")), startingValues,
                ParseControllerReplication(Str(m.Get("replicationMode"))), display);
            so.SetAttributeSetNames(setNames);
            so.SetTeam(Str(m.Get("team"))); // §4.6 / §17.2: the team every GC created from this configuration is on

            // §4.3 step 6 / §4.6: StartupEffects, by name and Level; bound with GameplayControllerConfig.BindStartupEffects
            // (the importer binds the ones defined in the same file), else the runtime resolves them through RegisterEffect.
            // A controller definition is configuration only (draft.20): saved state such as CurrentValue, grant
            // handles or active flags is not read from it.
            var startup = new List<StartupEffectConfig>();
            if (m.Get("startupEffects") is YamlSequence active)
            {
                foreach (var item in active.Items)
                {
                    if (!(item is YamlMapping em)) continue;
                    string effectClass = Str(em.Get("effectClass"));
                    if (string.IsNullOrEmpty(effectClass)) continue;
                    startup.Add(new StartupEffectConfig { EffectClass = effectClass, Level = Mathf.Max(1, I(em, "level", 1)) });
                }
            }
            so.SetStartupEffects(startup);

            // §4.6 abilities: granted at initialisation (§4.3 step 4) by name; bound to definitions with
            // GameplayControllerConfig.BindGrantedAbilities (the importer binds the ones defined in the same file).
            var grants = new List<GrantedAbilityConfig>();
            if (m.Get("abilities") is YamlSequence abilities)
            {
                foreach (var item in abilities.Items)
                {
                    if (!(item is YamlMapping gm)) continue;
                    string abilityClass = Str(gm.Get("abilityClass"));
                    if (string.IsNullOrEmpty(abilityClass)) continue;
                    grants.Add(new GrantedAbilityConfig
                    {
                        AbilityClass = abilityClass,
                        Level = Mathf.Max(1, I(gm, "level", 1)),
                        InputID = Str(gm.Get("inputId")),
                    });
                }
            }
            so.SetGrantedAbilities(grants);
        }

        // ---- Scalar helpers ----

        private static string Str(YamlNode n) => YamlParser.AsString(n);
        // Numeric fields are read strictly: an omitted (or null) field takes its schema default, and any other value
        // that is not a finite number (a word, a quoted string, .nan, .inf) is recorded as an import error instead
        // of silently becoming a default. UgasSpecImporter.Build collects them with TakeNumberErrors.
        [ThreadStatic] private static List<string> _numberErrors;

        /// <summary>Clears the numeric field errors recorded on this thread.</summary>
        public static void ResetNumberErrors() => _numberErrors?.Clear();

        /// <summary>Returns and clears the numeric field errors recorded on this thread since the last reset.</summary>
        public static List<string> TakeNumberErrors()
        {
            var taken = _numberErrors ?? new List<string>();
            _numberErrors = null;
            return taken;
        }

        private static void NumberError(string key, YamlNode n, string what)
            => (_numberErrors ??= new List<string>()).Add($"'{key}' is {DescribeNode(n)}; it must be {what}");

        private static string DescribeNode(YamlNode n)
            => n is YamlScalar s ? $"'{s.Raw}'" : n is YamlMapping ? "a mapping" : "a sequence";

        // §8.7: an ability's root target is one of the six §17.2 affiliations; absent or null = none. Anything else is an
        // import error, recorded like a bad number.
        private static Jbltx.Ugas.Spatial.Affiliation? AbilityTarget(YamlMapping m)
        {
            var n = m.Get("target");
            if (YamlParser.IsAbsent(n)) return null;
            string name = n is YamlScalar ? Str(n) : null;
            // Exact names only: Enum.TryParse also takes "Allied, Any" (a combined value) and numbers.
            if (name != null && Array.IndexOf(Enum.GetNames(typeof(Jbltx.Ugas.Spatial.Affiliation)), name) >= 0)
                return (Jbltx.Ugas.Spatial.Affiliation)Enum.Parse(typeof(Jbltx.Ugas.Spatial.Affiliation), name);
            NumberError("target", n, "one of Any, Allied, Hostile, Neutral, SelfOnly, ExcludeSelf");
            return null;
        }

        private static double D(YamlMapping m, string key, double fb = 0.0)
        {
            var n = m.Get(key);
            if (YamlParser.IsAbsent(n)) return fb;
            if (YamlParser.TryParseNumber(n, out double v) && !double.IsNaN(v) && !double.IsInfinity(v)) return v;
            NumberError(key, n, "a finite number");
            return fb;
        }

        private static float F(YamlMapping m, string key, float fb = 0f)
        {
            var n = m.Get(key);
            if (YamlParser.IsAbsent(n)) return fb;
            if (YamlParser.TryParseNumber(n, out double v) && !double.IsNaN(v) && !double.IsInfinity((float)v)) return (float)v;
            NumberError(key, n, "a finite number");
            return fb;
        }

        private static int I(YamlMapping m, string key, int fb = 0)
        {
            var n = m.Get(key);
            if (YamlParser.IsAbsent(n)) return fb;
            if (YamlParser.TryParseNumber(n, out double v) && v == Math.Floor(v) && v >= int.MinValue && v <= int.MaxValue) return (int)v;
            NumberError(key, n, "an integer");
            return fb;
        }

        // §9.4.2: a curve point value that is absent or not a number reads as NaN, so the curve is refused (with
        // its point named) by CurveDefinition.Validate like any other non-finite point, and is never imported as 0.
        private static float PointValue(YamlNode n)
            => YamlParser.TryParseNumber(n, out double v) ? (float)v : float.NaN;
        private static bool B(YamlNode n, bool fb = false) => YamlParser.AsBool(n, fb);
        private static List<string> StrList(YamlNode n) => YamlParser.AsStringList(n);

        // ---- Enum parsers (verbatim spec strings) ----

        private static AttributeCategory ParseCategory(string s) => s switch
        {
            "Resource" => AttributeCategory.Resource,
            "Meta" => AttributeCategory.Meta,
            _ => AttributeCategory.Statistic
        };

        private static AttributeReplication ParseReplication(string s) => s switch
        {
            "None" => AttributeReplication.None,
            "OwnerOnly" => AttributeReplication.OwnerOnly,
            _ => AttributeReplication.All
        };

        private static DurationPolicy ParseDuration(string s) => s switch
        {
            "Instant" => DurationPolicy.Instant,
            "Infinite" => DurationPolicy.Infinite,
            _ => DurationPolicy.HasDuration
        };

        private static ExecutionPolicy ParseExecution(string s) => s switch
        {
            "RunInSequence" => ExecutionPolicy.RunInSequence,
            "RunInMerge" => ExecutionPolicy.RunInMerge,
            _ => ExecutionPolicy.RunInParallel
        };

        private static MagnitudeType ParseMagnitudeType(string s) => s switch
        {
            "AttributeBased" => MagnitudeType.AttributeBased,
            "CustomCalculation" => MagnitudeType.CustomCalculation,
            "SetByCaller" => MagnitudeType.SetByCaller,
            _ => MagnitudeType.ScalableFloat
        };

        private static MagnitudeSource ParseSource(string s) => s == "Target" ? MagnitudeSource.Target : MagnitudeSource.Source;

        private static ModifierOp ParseOp(string s) => s switch
        {
            "AddPost" => ModifierOp.AddPost,
            "Multiply" => ModifierOp.Multiply,
            "Override" => ModifierOp.Override,
            _ => ModifierOp.Add
        };

        private static ControllerReplication ParseControllerReplication(string s) => s switch
        {
            "Minimal" => ControllerReplication.Minimal,
            "Full" => ControllerReplication.Full,
            "None" => ControllerReplication.None,
            _ => ControllerReplication.Mixed
        };
    }
}
