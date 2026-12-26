using System.Collections.Generic;
using System.Text.RegularExpressions;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor.Yaml;
using Jbltx.Ugas.Scene;
using UnityEngine;

namespace Jbltx.Ugas.Editor
{
    // Scene documents (SPEC §18, schemas/scene.yaml): short forms, refusals and the SceneDefinition they build.
    public static partial class SpecEntityMapper
    {
        private static readonly HashSet<string> SceneKeys = new HashSet<string>
            { "$schema", "kind", "name", "extends", "placements", "regions", "spawnPoints", "metadata" };
        private static readonly HashSet<string> PlacementKeys = new HashSet<string>
        {
            "controller", "instanceId", "playerIndex", "position", "rotation", "team", "startupTags", "startupEffects",
            "attributeOverrides", "enabled",
        };
        private static readonly HashSet<string> StartupEffectKeys = new HashSet<string> { "effectClass", "level" };
        private static readonly HashSet<string> RegionKeys = new HashSet<string>
            { "name", "shape", "origin", "radius", "halfExtents", "orientation", "p0", "p1", "filter", "appliedEffects", "grantedTags" };
        private static readonly HashSet<string> RegionFilterKeys = new HashSet<string> { "requireTags", "excludeTags" };
        private static readonly HashSet<string> SpawnPointKeys = new HashSet<string> { "name", "position", "rotation", "tags" };
        private static readonly Regex TagPattern = new Regex("^[A-Z][a-zA-Z0-9]*(\\.[A-Z][a-zA-Z0-9]*)*$");

        // §18.2: a plain name in a placement's startupEffects is {effectClass: name} (draft.31, §4.6), and an
        // attributeOverrides key written SetName.AttributeName is the attribute AttributeName (§6.5).
        private static string SceneShortForms(YamlMapping root)
        {
            if (!(root.Get("placements") is YamlSequence placements)) return null;
            foreach (var item in placements.Items)
            {
                if (!(item is YamlMapping p)) continue;
                PlainNameEntries(p.Get("startupEffects"), "effectClass");
                if (!(p.Get("attributeOverrides") is YamlMapping overrides)) continue;
                for (int i = 0; i < overrides.Keys.Count; i++)
                {
                    string written = overrides.Keys[i];
                    if (!written.Contains(".")) continue;
                    if (!SplitQualified(written, out _, out string attr))
                        return $"'{written}' is not an attribute reference; one is written AttributeName or SetName.AttributeName, with at most one dot (§6.5).";
                    if (overrides.Has(attr))
                        return $"attributeOverrides names '{attr}' twice, as '{written}' and '{attr}' (§6.5, §18.2).";
                    var value = overrides.Get(written);
                    overrides.Children.Remove(written);
                    overrides.Keys[i] = attr;
                    overrides.Children[attr] = value;
                }
            }
            return null;
        }

        /// <summary>
        /// Why a scene document (read in its long form) is refused, or null: a key or a value the scene schema refuses
        /// (§18, schemas/scene.yaml), or an <c>instanceId</c> or region <c>name</c> written twice (§18.5).
        /// </summary>
        public static string ValidateSceneDocument(YamlMapping m)
        {
            if (Unknown(m, SceneKeys, "the scene") is string badRoot) return badRoot;
            if (!IsString(m.Get("name"))) return "a scene needs a 'name' string (§18.3).";
            if (m.Has("extends") && StringList(m.Get("extends"), "'extends'", 0, false) is string badExtends) return badExtends;
            if (m.Has("metadata") && !(m.Get("metadata") is YamlMapping)) return "'metadata' must be a mapping.";
            if (!(m.Get("placements") is YamlSequence placements)) return "a scene needs a 'placements' list (§18.3).";

            var ids = new HashSet<string>();
            for (int i = 0; i < placements.Items.Count; i++)
            {
                string at = $"placement {i}";
                if (!(placements.Items[i] is YamlMapping p)) return $"{at} must be a mapping (§18.2).";
                if (Unknown(p, PlacementKeys, at) is string bad) return bad;
                if (!IsString(p.Get("controller"))) return $"{at} needs a 'controller' name (§18.2).";
                if (p.Has("instanceId"))
                {
                    if (!IsString(p.Get("instanceId"))) return $"{at}: 'instanceId' must be a string (§18.2).";
                    if (!ids.Add(Str(p.Get("instanceId"))))
                        return $"{at} uses instanceId '{Str(p.Get("instanceId"))}' again; an instanceId is unique in a scene (§18.5).";
                }
                if (p.Has("playerIndex") && !(Integer(p.Get("playerIndex"), out long index) && index >= 0))
                    return $"{at}: 'playerIndex' must be an integer from 0 (§11.9, §18.2).";
                if (Vector(p, "position", 3, at) is string badPos) return badPos;
                if (Vector(p, "rotation", 4, at) is string badRot) return badRot;
                if (p.Has("team") && !(IsString(p.Get("team")) && Str(p.Get("team")).Length > 0))
                    return $"{at}: 'team' must be a non-empty string (§17.2, §18.2).";
                if (p.Has("startupTags") && TagList(p.Get("startupTags"), $"{at} 'startupTags'", 0) is string badTags) return badTags;
                if (p.Has("enabled") && !IsBool(p.Get("enabled"))) return $"{at}: 'enabled' must be true or false (§18.2).";
                if (p.Has("startupEffects"))
                {
                    if (!(p.Get("startupEffects") is YamlSequence effects)) return $"{at}: 'startupEffects' must be a list (§18.2).";
                    for (int e = 0; e < effects.Items.Count; e++)
                    {
                        string eat = $"{at} startupEffects entry {e}";
                        if (!(effects.Items[e] is YamlMapping em)) return $"{eat} must be an effect name or {{effectClass, level}} (§4.6).";
                        if (Unknown(em, StartupEffectKeys, eat) is string badEntry) return badEntry;
                        if (!IsString(em.Get("effectClass"))) return $"{eat} needs an 'effectClass' name (§4.6).";
                        if (em.Has("level") && !(Integer(em.Get("level"), out long level) && level >= 1))
                            return $"{eat}: 'level' must be an integer from 1 (§4.6).";
                    }
                }
                if (p.Has("attributeOverrides"))
                {
                    if (!(p.Get("attributeOverrides") is YamlMapping overrides)) return $"{at}: 'attributeOverrides' must be a mapping (§18.2).";
                    foreach (var key in overrides.Keys)
                        if (!IsFinite(overrides.Get(key))) return $"{at}: attributeOverrides '{key}' must be a finite number (§18.2).";
                }
            }

            if (m.Has("regions"))
            {
                if (!(m.Get("regions") is YamlSequence regions)) return "'regions' must be a list (§18.3).";
                var names = new HashSet<string>();
                for (int i = 0; i < regions.Items.Count; i++)
                {
                    string at = $"region {i}";
                    if (!(regions.Items[i] is YamlMapping r)) return $"{at} must be a mapping (§17.4).";
                    if (Unknown(r, RegionKeys, at) is string bad) return bad;
                    if (!IsString(r.Get("name"))) return $"{at} needs a 'name' string (§17.4).";
                    if (!names.Add(Str(r.Get("name"))))
                        return $"{at} uses the name '{Str(r.Get("name"))}' again; the regions of a scene have distinct names (§18.5).";
                    string shape = r.Get("shape") is YamlScalar ? Str(r.Get("shape")) : null;
                    if (shape != "Sphere" && shape != "Box" && shape != "Capsule")
                        return $"{at}: 'shape' must be Sphere, Box or Capsule (§17.4).";
                    if (!r.Has("origin")) return $"{at} needs an 'origin' (§17.4).";
                    if (Vector(r, "origin", 3, at) is string badOrigin) return badOrigin;
                    if (r.Has("radius") && !(TryFinite(r.Get("radius"), out double radius) && radius > 0))
                        return $"{at}: 'radius' must be a number above 0 (§17.4).";
                    if (Vector(r, "halfExtents", 3, at, 0) is string badHalf) return badHalf;
                    if (Vector(r, "orientation", 4, at) is string badOr) return badOr;
                    if (Vector(r, "p0", 3, at) is string badP0) return badP0;
                    if (Vector(r, "p1", 3, at) is string badP1) return badP1;
                    if (shape == "Sphere" && !r.Has("radius")) return $"{at}: a Sphere needs a 'radius' (§17.4).";
                    if (shape == "Box" && !r.Has("halfExtents")) return $"{at}: a Box needs 'halfExtents' (§17.4).";
                    if (shape == "Capsule" && !(r.Has("p0") && r.Has("p1") && r.Has("radius")))
                        return $"{at}: a Capsule needs 'p0', 'p1' and 'radius' (§17.4).";
                    if (r.Has("filter"))
                    {
                        if (!(r.Get("filter") is YamlMapping f)) return $"{at}: 'filter' must be a mapping (§17.4).";
                        if (Unknown(f, RegionFilterKeys, $"{at} filter") is string badFilter)
                            return badFilter + " A region's filter takes only requireTags and excludeTags (§17.4).";
                        if (f.Has("requireTags") && TagList(f.Get("requireTags"), $"{at} 'requireTags'", 0) is string badReq) return badReq;
                        if (f.Has("excludeTags") && TagList(f.Get("excludeTags"), $"{at} 'excludeTags'", 0) is string badEx) return badEx;
                    }
                    if (!r.Has("appliedEffects") && !r.Has("grantedTags"))
                        return $"{at} declares neither 'appliedEffects' nor 'grantedTags' (§17.4).";
                    if (r.Has("appliedEffects") && StringList(r.Get("appliedEffects"), $"{at} 'appliedEffects'", 1, false) is string badApplied) return badApplied;
                    if (r.Has("grantedTags") && TagList(r.Get("grantedTags"), $"{at} 'grantedTags'", 1) is string badGranted) return badGranted;
                }
            }

            if (m.Has("spawnPoints"))
            {
                if (!(m.Get("spawnPoints") is YamlSequence spawns)) return "'spawnPoints' must be a list (§18.4).";
                for (int i = 0; i < spawns.Items.Count; i++)
                {
                    string at = $"spawn point {i}";
                    if (!(spawns.Items[i] is YamlMapping s)) return $"{at} must be a mapping (§18.4).";
                    if (Unknown(s, SpawnPointKeys, at) is string bad) return bad;
                    if (!IsString(s.Get("name"))) return $"{at} needs a 'name' string (§18.4).";
                    if (!s.Has("position")) return $"{at} needs a 'position' (§18.4).";
                    if (Vector(s, "position", 3, at) is string badPos) return badPos;
                    if (Vector(s, "rotation", 4, at) is string badRot) return badRot;
                    if (s.Has("tags") && TagList(s.Get("tags"), $"{at} 'tags'", 0) is string badTags) return badTags;
                }
            }
            return null;
        }

        /// <summary>
        /// Fills <paramref name="so"/> from a scene document already read in its long form and accepted by
        /// <see cref="ValidateSceneDocument"/>. Controllers and effects are names: the importer binds the ones defined in
        /// the same file, the others are bound with <see cref="SceneDefinition.BindNames"/>. Each region becomes a
        /// <see cref="RegionDefinition"/> owned by the scene; the <c>extends</c> names are recorded and bound, and <c>SceneLoader.Load</c> composes them (§18.5).
        /// </summary>
        public static void PopulateScene(SceneDefinition so, YamlMapping m)
        {
            string sceneName = Str(m.Get("name"));
            var placements = new List<ScenePlacement>();
            if (m.Get("placements") is YamlSequence ps)
                foreach (var item in ps.Items)
                {
                    if (!(item is YamlMapping p)) continue;
                    var placement = new ScenePlacement
                    {
                        ControllerName = Str(p.Get("controller")),
                        InstanceId = Str(p.Get("instanceId")),
                        PlayerIndex = p.Has("playerIndex") ? I(p, "playerIndex", -1) : -1,
                        HasPosition = p.Has("position"),
                        Position = p.Has("position") ? Vec3(p.Get("position")) : Vector3.zero,
                        Team = Str(p.Get("team")),
                        StartupTags = StrList(p.Get("startupTags")),
                        Enabled = B(p.Get("enabled"), true),
                    };
                    // Rotation is a quaternion [x, y, z, w] (§17.1); the placement stores it as Euler angles.
                    if (p.Has("rotation")) placement.EulerRotation = Quat(p.Get("rotation")).eulerAngles;
                    if (p.Get("startupEffects") is YamlSequence effects)
                        foreach (var e in effects.Items)
                        {
                            if (!(e is YamlMapping em)) continue;
                            placement.StartupEffectNames.Add(Str(em.Get("effectClass")));
                            placement.StartupEffects.Add(null);
                            placement.StartupEffectLevels.Add(Mathf.Max(1, I(em, "level", 1)));
                        }
                    if (p.Get("attributeOverrides") is YamlMapping overrides)
                        foreach (var key in overrides.Keys)
                            placement.AttributeOverrides.Add(new AttributeOverride { Attribute = key, BaseValue = F(overrides, key) });
                    placements.Add(placement);
                }

            var regions = new List<SceneRegionPlacement>();
            if (m.Get("regions") is YamlSequence rs)
                foreach (var item in rs.Items)
                {
                    if (!(item is YamlMapping r)) continue;
                    string shapeName = Str(r.Get("shape"));
                    var shape = shapeName == "Box" ? RegionShape.Box : shapeName == "Capsule" ? RegionShape.Capsule : RegionShape.Sphere;
                    var def = ScriptableObject.CreateInstance<RegionDefinition>();
                    string regionName = Str(r.Get("name"));
                    def.name = string.IsNullOrEmpty(regionName) ? "Region" : regionName;
                    def.Populate(regionName, shape, F(r, "radius", 0f), StrList(r.Get("grantedTags")));
                    if (shape == RegionShape.Box)
                        def.SetBox(Vec3(r.Get("halfExtents")), r.Has("orientation") ? Quat(r.Get("orientation")) : Quaternion.identity);
                    if (shape == RegionShape.Capsule) def.SetCapsule(Vec3(r.Get("p0")), Vec3(r.Get("p1")));
                    if (r.Get("filter") is YamlMapping f) def.SetFilter(StrList(f.Get("requireTags")), StrList(f.Get("excludeTags")));
                    def.SetAppliedEffectNames(StrList(r.Get("appliedEffects")));
                    regions.Add(new SceneRegionPlacement { Region = def, Origin = Vec3(r.Get("origin")) });
                }

            var spawnPoints = new List<SceneSpawnPoint>();
            if (m.Get("spawnPoints") is YamlSequence sps)
                foreach (var item in sps.Items)
                {
                    if (!(item is YamlMapping s)) continue;
                    spawnPoints.Add(new SceneSpawnPoint
                    {
                        Name = Str(s.Get("name")),
                        Position = Vec3(s.Get("position")),
                        EulerRotation = s.Has("rotation") ? Quat(s.Get("rotation")).eulerAngles : Vector3.zero,
                        Tags = StrList(s.Get("tags")),
                    });
                }

            so.Populate(sceneName, placements, regions, spawnPoints);
            so.SetExtends(StrList(m.Get("extends")));
        }

        // ---- scene helpers ----

        private static string Unknown(YamlMapping m, HashSet<string> allowed, string at)
        {
            foreach (var k in m.Keys)
                if (!allowed.Contains(k)) return $"{at} has the key '{k}', which the scene format does not define (§18).";
            return null;
        }

        private static bool IsString(YamlNode n) => n is YamlScalar && !YamlParser.IsAbsent(n) && Str(n) != null;

        private static bool IsBool(YamlNode n) => n is YamlScalar s && !s.WasQuoted && (s.Raw == "true" || s.Raw == "false");

        private static bool TryFinite(YamlNode n, out double v)
        {
            if (YamlParser.TryParseNumber(n, out v) && !double.IsNaN(v) && !double.IsInfinity((float)v)) return true;
            v = 0;
            return false;
        }

        private static bool IsFinite(YamlNode n) => TryFinite(n, out _);

        private static bool Integer(YamlNode n, out long value)
        {
            value = 0;
            if (!TryFinite(n, out double v) || v != System.Math.Floor(v) || v < int.MinValue || v > int.MaxValue) return false;
            value = (long)v;
            return true;
        }

        // An optional key of exactly `count` finite numbers, each at least `minimum` when given.
        private static string Vector(YamlMapping m, string key, int count, string at, double? minimum = null)
        {
            if (!m.Has(key)) return null;
            if (!(m.Get(key) is YamlSequence seq) || seq.Items.Count != count)
                return $"{at}: '{key}' must be a list of exactly {count} numbers.";
            foreach (var item in seq.Items)
                if (!TryFinite(item, out double v) || minimum.HasValue && v < minimum.Value)
                    return $"{at}: '{key}' must hold {count} finite numbers{(minimum.HasValue ? $" of at least {minimum.Value}" : "")}.";
            return null;
        }

        private static string StringList(YamlNode n, string what, int minItems, bool tags)
        {
            if (!(n is YamlSequence seq)) return $"{what} must be a list.";
            if (seq.Items.Count < minItems) return $"{what} must hold at least {minItems} entry.";
            foreach (var item in seq.Items)
            {
                if (!IsString(item)) return $"{what} must hold strings.";
                if (tags && !TagPattern.IsMatch(Str(item))) return $"{what} holds '{Str(item)}', which is not a tag (§7).";
            }
            return null;
        }

        private static string TagList(YamlNode n, string what, int minItems) => StringList(n, what, minItems, true);

        private static Vector3 Vec3(YamlNode n)
        {
            var seq = n as YamlSequence;
            float At(int i) => seq != null && i < seq.Items.Count && TryFinite(seq.Items[i], out double v) ? (float)v : 0f;
            return new Vector3(At(0), At(1), At(2));
        }

        private static Quaternion Quat(YamlNode n)
        {
            var seq = n as YamlSequence;
            float At(int i) => seq != null && i < seq.Items.Count && TryFinite(seq.Items[i], out double v) ? (float)v : 0f;
            return new Quaternion(At(0), At(1), At(2), At(3));
        }
    }
}
