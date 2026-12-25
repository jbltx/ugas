using System;
using System.Collections.Generic;
using System.IO;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Editor;
using Jbltx.Ugas.Editor.Yaml;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Scene;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor.Conformance
{
    /// <summary>
    /// The definitions a scenario runs on: a controller config plus effect definitions. Built only
    /// from what the scenario and the pack files say; it never sets runtime state.
    /// </summary>
    internal sealed class World : IDisposable
    {
        /// <summary>One controller of the scenario. A single-controller scenario has one, with a null id.</summary>
        internal sealed class ControllerSpec
        {
            public string Id;
            public GameplayControllerConfig Config;
            /// <summary>The §17.1 spatial anchor, or null for none.</summary>
            public Vector3? Position;
            /// <summary>Where the scenario's team model (§17.2) puts the controller; null is Neutral to everyone.</summary>
            public string Team;
        }

        public readonly List<ControllerSpec> Controllers = new List<ControllerSpec>();
        /// <summary>The first (with one controller, the only) controller's configuration.</summary>
        public GameplayControllerConfig Config => Controllers.Count > 0 ? Controllers[0].Config : null;
        public readonly Dictionary<string, GameplayEffectDefinition> Effects = new Dictionary<string, GameplayEffectDefinition>();
        public readonly Dictionary<string, GameplayAbilityDefinition> Abilities = new Dictionary<string, GameplayAbilityDefinition>();
        /// <summary>Pack <c>base_values</c>: Base Values that differ from the shipped configuration.</summary>
        /// <summary>Scenario fields this runtime's definitions cannot express (they are dropped).</summary>
        public readonly List<string> Unsupported = new List<string>();
        public readonly List<Object> Spawned = new List<Object>();

        /// <summary>Scene part: the scene the placements are loaded from (SceneLoader), or null.</summary>
        public SceneDefinition Scene;
        /// <summary>Scene part: the controller configuration of a <c>name</c>, or null when the data has none (§14.6).</summary>
        public Func<string, GameplayControllerConfig> Configuration = _ => null;
        /// <summary>Scene part: the placements' InstanceIds, in declared order.</summary>
        public readonly List<string> SceneIds = new List<string>();
        /// <summary>`world.curves` as written (§9.4.2): the data set each controller registers, which validates it.</summary>
        public readonly List<CurveDefinition> Curves = new List<CurveDefinition>();
        /// <summary>`world.seed` (§9.5 rule 5): the Seed the controller is given, or null for the runtime's choice.</summary>
        public ulong? Seed;
        /// <summary>The `Roll` calculations of the effects' `Executions` (§9.5), by the ExecutionClass each effect names.</summary>
        public readonly Dictionary<string, Jbltx.Ugas.Runtime.IExecutionCalculation> Executions = new Dictionary<string, Jbltx.Ugas.Runtime.IExecutionCalculation>();

        /// <summary>Registers the scenario's execution calculations on a controller and gives it the scenario's Seed.</summary>
        public void Prepare(Jbltx.Ugas.Runtime.UgasController gc)
        {
            foreach (var kv in Executions) gc.RegisterExecution(kv.Key, kv.Value);
            if (Seed is ulong seed) gc.RandomSeed = seed;
        }

        public T New<T>() where T : ScriptableObject
        {
            var so = ScriptableObject.CreateInstance<T>();
            Spawned.Add(so);
            return so;
        }

        public void Dispose()
        {
            foreach (var o in Spawned) if (o != null) Object.DestroyImmediate(o);
            Spawned.Clear();
        }
    }

    internal static class WorldBuilder
    {
        /// <param name="packRoot">Directory holding <c>&lt;pack&gt;/entities</c>; null reads the vendored genres.</param>
        public static World Build(Scenario s, string packRoot = null) => s.World != null ? BuildInline(s) : BuildPack(s, packRoot);

        // ---- Inline world ----

        private static World BuildInline(Scenario s)
        {
            var world = new World();
            if (s.World.TryGetValue("seed", out var seed))
            {
                // §9.5 rule 3: the Seed starts the controller stream (Sub 0), from which each application of an effect with
                // an execution takes a derived seed. The configuration gives it (InlineConfig), as a host would.
                world.Seed = ParseSeed(seed);
            }
            if (s.World.TryGetValue("curves", out var curves))
                foreach (var o in (List<object>)curves) AddCurve(world, (Dictionary<string, object>)o);
            if (s.World.TryGetValue("scene", out var inlineScene))
            {
                // Scene part: effects first (configurations and placements name them), then the configurations.
                if (s.World.TryGetValue("effects", out var sceneEffects))
                    foreach (var o in (List<object>)sceneEffects) AddInlineEffect(world, (Dictionary<string, object>)o);
                AddInlineAbilities(s, world);
                var configs = new Dictionary<string, GameplayControllerConfig>();
                foreach (var o in (List<object>)s.World["configurations"])
                {
                    var c = (Dictionary<string, object>)o;
                    string cname = (string)c["name"];
                    var config = InlineConfig(world, c, s.Id + "/" + cname);
                    var startup = new List<StartupEffectConfig>();
                    foreach (var en in Strings(c, "startup_effects"))
                        startup.Add(new StartupEffectConfig { Effect = Effect(world, s, en), EffectClass = en, Level = 1 });
                    config.SetStartupEffects(startup);
                    if (c.TryGetValue("team", out var team)) config.SetTeam((string)team);
                    configs[cname] = config;
                }
                world.Configuration = name => configs.TryGetValue(name, out var known) ? known : null;
                BuildScene(s, world, (Dictionary<string, object>)inlineScene, name =>
                    configs.TryGetValue(name, out var cfg) ? cfg : throw new InvalidOperationException($"{s.Id}: no configuration '{name}'"));
                return world;
            }
            if (s.World.TryGetValue("controllers", out var cs))
            {
                // Engine part: several controllers, each with its own attributes and owned tags.
                foreach (var o in (List<object>)cs)
                {
                    var c = (Dictionary<string, object>)o;
                    string id = (string)c["id"];
                    world.Controllers.Add(new World.ControllerSpec { Id = id, Config = InlineConfig(world, c, s.Id + "/" + id) });
                }
            }
            else
            {
                world.Controllers.Add(new World.ControllerSpec { Config = InlineConfig(world, s.World, s.Id) });
            }

            if (s.World.TryGetValue("effects", out var effects))
                foreach (var o in (List<object>)effects) AddInlineEffect(world, (Dictionary<string, object>)o);
            AddInlineAbilities(s, world);
            // `grants` is the configuration's GrantedAbilities (§4.6): the runtime makes them at creation (§4.3 step 4).
            if (s.World.TryGetValue("grants", out var grants))
            {
                var list = new List<GrantedAbilityConfig>();
                foreach (var o in (List<object>)grants)
                {
                    var g = (Dictionary<string, object>)o;
                    list.Add(new GrantedAbilityConfig
                    {
                        Ability = Ability(world, s, (string)g["abilityClass"]),
                        Level = g.TryGetValue("level", out var lv) ? (int)Scenario.Num(lv) : 1,
                        InputID = g.TryGetValue("inputId", out var input) ? (string)input : null,
                    });
                }
                SetGrants(world.Controllers[0].Config, list);
            }
            return world;
        }

        // The abilities of an inline world: `world.abilities` as written (engine part), read as an ability entity file is,
        // else one bare ability per name the world grants (no cost, no cooldown, no task; a core world never activates one).
        private static void AddInlineAbilities(Scenario s, World world)
        {
            if (s.World.TryGetValue("abilities", out var abilities))
            {
                foreach (var o in (List<object>)abilities)
                {
                    var ability = world.New<GameplayAbilityDefinition>();
                    var m = (YamlMapping)Yaml(o);
                    // Read the short forms (an effects list) as their long forms, as the importer does.
                    if (SpecEntityMapper.ReadShortForms(m, SpecEntityKind.GameplayAbility) is string badShort)
                        throw new InvalidOperationException($"{s.Id}: world ability: {badShort}");
                    SpecEntityMapper.PopulateAbility(ability, m);
                    world.Abilities[ability.AbilityName] = ability;
                }
                foreach (var ability in world.Abilities.Values)
                    ability.BindEffects(EffectOrNull(world, ability.CostRef), EffectOrNull(world, ability.CooldownRef));
                BindEffectGrants(world);
                return;
            }
            var names = new List<string>();
            if (s.World.TryGetValue("grants", out var grants))
                foreach (var o in (List<object>)grants) names.Add((string)((Dictionary<string, object>)o)["abilityClass"]);
            if (s.World.TryGetValue("effects", out var effects))
                foreach (var o in (List<object>)effects)
                    if (((Dictionary<string, object>)o).TryGetValue("grantedAbilities", out var ga))
                        foreach (var g in (List<object>)ga) names.Add((string)((Dictionary<string, object>)g)["abilityClass"]);
            foreach (var e in s.Timeline) if (e.Grant != null) names.Add(e.Grant);
            foreach (string name in names)
            {
                if (world.Abilities.ContainsKey(name)) continue;
                var ability = world.New<GameplayAbilityDefinition>();
                var m = new YamlMapping();
                m.Add("name", new YamlScalar(name, true));
                SpecEntityMapper.PopulateAbility(ability, m);
                world.Abilities[name] = ability;
            }
            BindEffectGrants(world);
        }

        // The JSON reader's objects as a YAML node, so an inline entity is read by the same mapper as an entity file.
        private static YamlNode Yaml(object o)
        {
            switch (o)
            {
                case Dictionary<string, object> d:
                {
                    var m = new YamlMapping();
                    foreach (var kv in d) m.Add(kv.Key, Yaml(kv.Value));
                    return m;
                }
                case List<object> l:
                {
                    var q = new YamlSequence();
                    foreach (var i in l) q.Items.Add(Yaml(i));
                    return q;
                }
                case string str: return new YamlScalar(str, true);
                case bool b: return new YamlScalar(b ? "true" : "false", false);
                case null: return new YamlScalar("null", false);
                default: return new YamlScalar(Convert.ToString(o, System.Globalization.CultureInfo.InvariantCulture), false);
            }
        }

        private static GameplayAbilityDefinition Ability(World world, Scenario s, string name) =>
            world.Abilities.TryGetValue(name, out var a) ? a : throw new InvalidOperationException($"{s.Id}: no ability named '{name}'");

        // The configuration's GrantedAbilities (§4.6). The config has no setter: write the serialized field, as an
        // inspector edit of the asset would.
        internal static void SetGrants(GameplayControllerConfig config, List<GrantedAbilityConfig> grants)
        {
            var so = new UnityEditor.SerializedObject(config);
            var list = so.FindProperty("_grantedAbilities");
            list.arraySize = grants.Count;
            for (int i = 0; i < grants.Count; i++)
            {
                var item = list.GetArrayElementAtIndex(i);
                item.FindPropertyRelative("Ability").objectReferenceValue = grants[i].Ability;
                item.FindPropertyRelative("Level").intValue = Mathf.Max(1, grants[i].Level);
                item.FindPropertyRelative("InputID").stringValue = grants[i].InputID ?? "";
            }
            so.ApplyModifiedPropertiesWithoutUndo();
        }

        // An inline controller: `attributes` and `owned_tags`, from the world itself or one `controllers` entry.
        private static GameplayControllerConfig InlineConfig(World world, Dictionary<string, object> c, string displayName)
        {
            var attrs = new List<AttributeDefinition>();
            foreach (var o in (List<object>)c["attributes"])
            {
                var a = (Dictionary<string, object>)o;
                var def = new AttributeDefinition
                {
                    Name = (string)a["name"],
                    DefaultBaseValue = (float)Scenario.Num(a["baseValue"]),
                    Min = AttributeBound.Off,
                    Max = AttributeBound.Off,
                };
                if (a.TryGetValue("min", out var min)) def.Min = Bound(min);
                if (a.TryGetValue("max", out var max)) def.Max = Bound(max);
                attrs.Add(def);
            }
            var set = world.New<AttributeSetDefinition>();
            set.Populate("attributes", null, attrs);

            var owned = new List<string>();
            if (c.TryGetValue("owned_tags", out var ot))
                foreach (var t in (List<object>)ot) owned.Add((string)t);

            var config = world.New<GameplayControllerConfig>();
            config.Populate(owned, null, ControllerReplication.Mixed, displayName);
            config.SetAttributeSets(new List<AttributeSetDefinition> { set });
            // §9.5 rule 5: `seed` on the world, a `controllers` entry or a configuration is the Seed its controllers are given.
            if (c.TryGetValue("seed", out var seed)) config.SetSeed(ParseSeed(seed));
            return config;
        }

        /// <summary>A `seed` (unsigned 64-bit decimal text, §9.5.1).</summary>
        internal static ulong ParseSeed(object text) =>
            ulong.Parse((string)text, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture);

        private static AttributeBound Bound(object v) =>
            v is string name ? AttributeBound.FromReference(name) : AttributeBound.FromLiteral((float)Scenario.Num(v));

        // §9.5 Executions: the format's one calculation, `Roll`. The runtime runs one ExecutionClass per effect, so an
        // effect with one Roll gets it; a list of several is dropped (and reported).
        private static void AddExecutions(World world, GameplayEffectDefinition so, string name, List<object> execs)
        {
            if (execs.Count != 1)
            {
                world.Unsupported.Add($"{name}.Executions with {execs.Count} calculations (one ExecutionClass per effect, §9.5)");
                return;
            }
            var roll = (Dictionary<string, object>)((Dictionary<string, object>)execs[0])["roll"];
            string cls = "Roll:" + name;
            world.Executions[cls] = new RollExecution((string)roll["attribute"], (long)Scenario.Num(roll["min"]),
                (long)Scenario.Num(roll["max"]), Scenario.Num(roll["scale"]));
            so.SetExecutionClass(cls);
        }

        /// <summary>The corpus's `Roll` (§9.5): adds Scale × NextInt(Min, Max) from context.RNG to the Base Value of Attribute.</summary>
        private sealed class RollExecution : Jbltx.Ugas.Runtime.IExecutionCalculation
        {
            private readonly string _attribute;
            private readonly long _min, _max;
            private readonly double _scale;

            public RollExecution(string attribute, long min, long max, double scale)
            {
                _attribute = attribute; _min = min; _max = max; _scale = scale;
            }

            public void Execute(Jbltx.Ugas.Runtime.ExecutionContext context) =>
                context.AddToTarget(_attribute, (float)(_scale * context.Rng.NextInt(_min, _max)));
        }

        // draft.35 (§6.5): SetName.AttributeName names the attribute AttributeName.
        private static string BareAttribute(string written) =>
            SpecEntityMapper.SplitQualified(written, out _, out var attr) ? attr : written;

        private static void AddInlineEffect(World world, Dictionary<string, object> e)
        {
            // draft.36 (§1.3): id is another spelling of name.
            string name = (string)(e.TryGetValue("name", out var en) ? en : e["id"]);
            // draft.35 (§9.2): a duration group {policy, seconds} (an object without type) is durationPolicy with duration.
            if (e.TryGetValue("duration", out var dg) && dg is Dictionary<string, object> group && !group.ContainsKey("type"))
            {
                e = new Dictionary<string, object>(e);
                e.Remove("duration");
                if (group.TryGetValue("policy", out var gp)) e["durationPolicy"] = gp;
                if (group.TryGetValue("seconds", out var gs)) e["duration"] = gs;
            }
            // draft.33 (§9.2): durationPolicy may be left out: HasDuration with a duration, else Instant.
            var policy = (e.TryGetValue("durationPolicy", out var dp) ? (string)dp
                    : e.ContainsKey("duration") ? "HasDuration" : "Instant") switch
            {
                "Instant" => DurationPolicy.Instant,
                "Infinite" => DurationPolicy.Infinite,
                _ => DurationPolicy.HasDuration,
            };
            var duration = e.TryGetValue("duration", out var d) ? InlineMagnitude(world, name, d) : default;
            var period = default(PeriodDefinition);
            if (e.TryGetValue("period", out var p))
            {
                // draft.33 (§9.3): a number period n is {period: n}.
                if (p is Dictionary<string, object> pm)
                {
                    // draft.35 (§9.3): seconds is another spelling of period.
                    period.Period = Scenario.Num(pm.TryGetValue("period", out var pp) ? pp : pm["seconds"]);
                    period.ExecuteOnApplication = pm.TryGetValue("executeOnApplication", out var eoa) && (bool)eoa;
                }
                else
                    period.Period = Scenario.Num(p);
            }
            var exec = e.TryGetValue("executionPolicy", out var x) ? (string)x switch
            {
                "RunInSequence" => ExecutionPolicy.RunInSequence,
                "RunInMerge" => ExecutionPolicy.RunInMerge,
                _ => ExecutionPolicy.RunInParallel,
            } : ExecutionPolicy.RunInParallel;
            int priority = e.TryGetValue("priority", out var pr) ? (int)Scenario.Num(pr) : 0;

            var mods = new List<ModifierDefinition>();
            if (e.TryGetValue("modifiers", out var ms))
            {
                foreach (var o in (List<object>)ms)
                {
                    var m = (Dictionary<string, object>)o;
                    mods.Add(new ModifierDefinition
                    {
                        Attribute = BareAttribute((string)m["attribute"]),
                        // draft.36 (§9.4): op is another spelling of operation.
                        Operation = ParseOp((string)(m.TryGetValue("operation", out var mo) ? mo : m["op"])),
                        Magnitude = InlineMagnitude(world, name, m["magnitude"]),
                        Channel = m.TryGetValue("channel", out var ch) ? (string)ch : null,
                    });
                }
            }

            var so = world.New<GameplayEffectDefinition>();
            so.Populate(name, policy, duration, period, exec, priority, mods,
                Strings(e, "grantedTags"), Strings(e, "applicationRequiredTags"), Strings(e, "gameplayCues"));
            // §9.8: the abilities by name, bound once the world's abilities exist (BindEffectGrants).
            if (e.TryGetValue("grantedAbilities", out var ga))
            {
                var grants = new List<EffectAbilityGrant>();
                foreach (var o in (List<object>)ga)
                {
                    var g = (Dictionary<string, object>)o;
                    grants.Add(new EffectAbilityGrant
                    {
                        AbilityClass = (string)g["abilityClass"],
                        Level = g.TryGetValue("level", out var lv) ? (int)Scenario.Num(lv) : 1,
                        InputID = g.TryGetValue("inputId", out var input) ? (string)input : null,
                    });
                }
                so.SetGrantedAbilities(grants);
            }
            // §17.3: an Area makes every application of the effect an area application.
            if (e.TryGetValue("area", out var areaObj) && areaObj is Dictionary<string, object> area)
            {
                so.SetArea(new AreaDefinition
                {
                    Enabled = true,
                    Shape = area.TryGetValue("shape", out var shape) ? (AreaShape)Enum.Parse(typeof(AreaShape), (string)shape) : AreaShape.Sphere,
                    Radius = InlineMagnitude(world, name, area["radius"]),
                    HalfAngleDeg = area.TryGetValue("halfAngleDeg", out var half) ? (float)Scenario.Num(half) : 0f,
                    MaxTargets = area.TryGetValue("maxTargets", out var cap) ? (int)Scenario.Num(cap) : 0,
                    Affiliation = area.TryGetValue("affiliation", out var aff)
                        ? (Jbltx.Ugas.Spatial.Affiliation)Enum.Parse(typeof(Jbltx.Ugas.Spatial.Affiliation), (string)aff)
                        : Jbltx.Ugas.Spatial.Affiliation.ExcludeSelf,
                });
            }
            if (e.TryGetValue("maxInstances", out var max)) so.SetMaxInstances((int)Scenario.Num(max));
            if (e.TryGetValue("overflowPolicy", out var overflow))
                so.SetOverflowPolicy((OverflowPolicy)Enum.Parse(typeof(OverflowPolicy), (string)overflow));
            so.SetEffectTags(Strings(e, "effectTags"));
            so.SetRemoveEffectsWithTags(Strings(e, "removeEffectsWithTags"));
            so.SetExpirationEffects(Strings(e, "expirationEffects"));
            so.SetApplicationBlockedTags(Strings(e, "applicationBlockedTags"));
            if (e.TryGetValue("executions", out var execs)) AddExecutions(world, so, name, (List<object>)execs);
            world.Effects[name] = so;
        }

        // A number, or (engine part) an AttributeBased object with the entity schema's names and defaults (§9.4.2).
        private static MagnitudeDefinition InlineMagnitude(World world, string effect, object v)
        {
            if (!(v is Dictionary<string, object> m)) return MagnitudeDefinition.Scalable((float)Scenario.Num(v));
            if ((string)m["type"] == "ScalableFloat")
            {
                // Engine part: a ScalableFloat that reads a curve of `world.curves`; Value defaults to 1 with a Curve.
                string curve = m.TryGetValue("curve", out var cv) ? (string)cv : null;
                float value = m.TryGetValue("value", out var val) ? (float)Scenario.Num(val) : curve != null ? 1f : 0f;
                return curve != null ? MagnitudeDefinition.ScalableCurved(value, curve, null) : MagnitudeDefinition.Scalable(value);
            }
            if ((string)m["type"] != "AttributeBased")
                throw new InvalidOperationException($"{effect}: inline magnitude type '{m["type"]}' is not in the format");
            float F(string key, float fallback) => m.TryGetValue(key, out var x) ? (float)Scenario.Num(x) : fallback;
            return new MagnitudeDefinition
            {
                Type = MagnitudeType.AttributeBased,
                BackingAttribute = BareAttribute((string)m["backingAttribute"]),
                Source = m.TryGetValue("source", out var src) && (string)src == "Target" ? MagnitudeSource.Target : MagnitudeSource.Source,
                Coefficient = F("coefficient", 1f),
                PreMultiplyAdditive = F("preMultiplyAdditive", 0f),
                PostMultiplyAdditive = F("postMultiplyAdditive", 0f),
                Snapshot = m.TryGetValue("snapshot", out var snap) && (bool)snap,
            };
        }

        // As written, unsorted and with repeated names: the runtime's RegisterCurves refuses bad data (§9.4.2).
        private static void AddCurve(World world, Dictionary<string, object> c)
        {
            var pts = new List<CurvePoint>();
            foreach (var o in (List<object>)c["points"])
            {
                var p = (Dictionary<string, object>)o;
                pts.Add(new CurvePoint((float)Scenario.Num(p["in"]), (float)Scenario.Num(p["out"])));
            }
            var curve = world.New<CurveDefinition>();
            curve.Populate((string)c["name"], pts);
            world.Curves.Add(curve);
        }

        private static GameplayEffectDefinition Effect(World world, Scenario s, string name) =>
            world.Effects.TryGetValue(name, out var e) ? e : throw new InvalidOperationException($"{s.Id}: no effect named '{name}'");

        private static Vector3 Vec(object v)
        {
            var l = (List<object>)v;
            return new Vector3((float)Scenario.Num(l[0]), (float)Scenario.Num(l[1]), (float)Scenario.Num(l[2]));
        }

        // Scene part: the `scene` entity's field names → SceneDefinition / ScenePlacement / RegionDefinition.
        private static void BuildScene(Scenario s, World world, Dictionary<string, object> scene,
            Func<string, GameplayControllerConfig> configOf)
        {
            var placements = new List<ScenePlacement>();
            foreach (var o in (List<object>)scene["placements"])
            {
                var p = (Dictionary<string, object>)o;
                string controller = (string)p["controller"];
                var placement = new ScenePlacement
                {
                    Controller = configOf(controller),
                    InstanceId = (string)p["instanceId"],
                    // No Position: a non-spatial controller (§17.1, §18.2 rule 2).
                    HasPosition = p.ContainsKey("position"),
                    Position = p.TryGetValue("position", out var pos) ? Vec(pos) : Vector3.zero,
                    Team = p.TryGetValue("team", out var team) ? (string)team : null,
                    StartupTags = Strings(p, "startupTags"),
                };
                // Rotation is a quaternion [x, y, z, w] (§17.1); the placement stores it as Euler angles.
                if (p.TryGetValue("rotation", out var rot) && rot is List<object> q)
                    placement.EulerRotation = new Quaternion((float)Scenario.Num(q[0]), (float)Scenario.Num(q[1]),
                        (float)Scenario.Num(q[2]), (float)Scenario.Num(q[3])).eulerAngles;
                // Each entry is {EffectClass, Level?} or its string short form (§18.2), applied at its Level (1 when absent).
                if (p.TryGetValue("startupEffects", out var startupEffects))
                    foreach (var o2 in (List<object>)startupEffects)
                    {
                        // draft.31: a string entry "GE_X" is {effectClass: GE_X}.
                        var se = o2 is string name2 ? new Dictionary<string, object> { ["effectClass"] = name2 } : (Dictionary<string, object>)o2;
                        placement.StartupEffects.Add(Effect(world, s, (string)se["effectClass"]));
                        placement.StartupEffectLevels.Add(se.TryGetValue("level", out var lv) ? (int)Scenario.Num(lv) : 1);
                    }
                if (p.TryGetValue("attributeOverrides", out var ov))
                    foreach (var kv in (Dictionary<string, object>)ov)
                        placement.AttributeOverrides.Add(new AttributeOverride { Attribute = BareAttribute(kv.Key), BaseValue = (float)Scenario.Num(kv.Value) });
                placements.Add(placement);
                world.SceneIds.Add(placement.InstanceId);
            }

            var regions = new List<SceneRegionPlacement>();
            if (scene.TryGetValue("regions", out var rs))
            {
                foreach (var o in (List<object>)rs)
                {
                    var r = (Dictionary<string, object>)o;
                    var shape = (string)r["shape"] switch
                    {
                        "Box" => RegionShape.Box,
                        "Capsule" => RegionShape.Capsule,
                        _ => RegionShape.Sphere,
                    };
                    var def = world.New<RegionDefinition>();
                    def.Populate((string)r["name"], shape, r.TryGetValue("radius", out var rad) ? (float)Scenario.Num(rad) : 0f,
                        Strings(r, "grantedTags"));
                    if (shape == RegionShape.Box)
                    {
                        var q = Quaternion.identity;
                        if (r.TryGetValue("orientation", out var or))
                        {
                            var l = (List<object>)or;
                            q = new Quaternion((float)Scenario.Num(l[0]), (float)Scenario.Num(l[1]), (float)Scenario.Num(l[2]), (float)Scenario.Num(l[3]));
                        }
                        def.SetBox(Vec(r["halfExtents"]), q);
                    }
                    if (shape == RegionShape.Capsule) def.SetCapsule(Vec(r["p0"]), Vec(r["p1"]));
                    if (r.TryGetValue("filter", out var f))
                    {
                        var fm = (Dictionary<string, object>)f;
                        def.SetFilter(Strings(fm, "requireTags"), Strings(fm, "excludeTags"));
                    }
                    var applied = new List<GameplayEffectDefinition>();
                    foreach (var en in Strings(r, "appliedEffects")) applied.Add(Effect(world, s, en));
                    def.SetAppliedEffects(applied);
                    regions.Add(new SceneRegionPlacement { Region = def, Origin = r.TryGetValue("origin", out var origin) ? Vec(origin) : Vector3.zero });
                }
            }

            world.Scene = world.New<SceneDefinition>();
            world.Scene.name = (string)scene["name"];
            world.Scene.Populate((string)scene["name"], placements, regions, null);
        }

        // A YAML node as the JSON reader's objects (mapping, list, string or double).
        private static object Plain(YamlNode n)
        {
            switch (n)
            {
                case YamlMapping m:
                {
                    var d = new Dictionary<string, object>();
                    foreach (var k in m.Keys) d[k] = Plain(m.Get(k));
                    return d;
                }
                case YamlSequence q:
                {
                    var l = new List<object>();
                    foreach (var i in q.Items) l.Add(Plain(i));
                    return l;
                }
                default:
                {
                    string raw = YamlParser.AsString(n);
                    if (n is YamlScalar sc && !sc.WasQuoted && double.TryParse(raw, System.Globalization.NumberStyles.Float,
                            System.Globalization.CultureInfo.InvariantCulture, out var num)) return num;
                    return raw;
                }
            }
        }

        private static ModifierOp ParseOp(string op) => op switch
        {
            // draft.36 (§9.4): the first letter may be lower case.
            "Add" or "add" => ModifierOp.Add,
            "Multiply" or "multiply" => ModifierOp.Multiply,
            "AddPost" or "addPost" => ModifierOp.AddPost,
            "Override" or "override" => ModifierOp.Override,
            _ => throw new InvalidOperationException($"Unknown modifier operation '{op}'"),
        };

        private static List<string> Strings(Dictionary<string, object> d, string key)
        {
            var l = new List<string>();
            if (d.TryGetValue(key, out var v)) foreach (var o in (List<object>)v) l.Add((string)o);
            return l;
        }

        // ---- Pack world ----

        private static World BuildPack(Scenario s, string packRoot)
        {
            var world = new World();
            string pack = (string)s.Pack["name"];
            // Engine part: `pack.controllers` lists several; otherwise the pack object is the one entry.
            var entries = new List<Dictionary<string, object>>();
            object packScene = s.Pack.TryGetValue("scene", out var ps) ? ps : null;
            var sceneDocs = new List<YamlMapping>();
            if (packScene != null) { }
            else if (s.Pack.TryGetValue("controllers", out var pcs))
                foreach (var o in (List<object>)pcs) entries.Add((Dictionary<string, object>)o);
            else
                entries.Add(s.Pack);

            var sets = new Dictionary<string, AttributeSetDefinition>();
            var controllers = new Dictionary<string, YamlMapping>();
            foreach (var file in Directory.GetFiles(
                         packRoot != null ? Path.Combine(packRoot, pack, "entities") : CorpusPaths.PackEntitiesDir(pack), "*.yaml"))
            foreach (var document in YamlParser.ParseAll(File.ReadAllText(file)))
            {
                if (!(document is YamlMapping m)) continue;
                // Read the short forms (draft.35, draft.36) as their long forms, as the importer does.
                if (SpecEntityMapper.ReadShortForms(m) is string badShort)
                    throw new InvalidOperationException($"{s.Id}: {Path.GetFileName(file)} in pack '{pack}': {badShort}");
                switch (SpecEntityMapper.Detect(m))
                {
                    case SpecEntityKind.AttributeSet:
                    {
                        var set = world.New<AttributeSetDefinition>();
                        SpecEntityMapper.PopulateAttributeSet(set, m);
                        sets[set.SetName] = set;
                        break;
                    }
                    case SpecEntityKind.GameplayEffect:
                    {
                        var effect = world.New<GameplayEffectDefinition>();
                        SpecEntityMapper.PopulateEffect(effect, m);
                        world.Effects[effect.EffectName] = effect;
                        break;
                    }
                    case SpecEntityKind.GameplayAbility:
                    {
                        var ability = world.New<GameplayAbilityDefinition>();
                        SpecEntityMapper.PopulateAbility(ability, m);
                        world.Abilities[ability.AbilityName] = ability;
                        break;
                    }
                    case SpecEntityKind.GameplayController:
                        controllers[YamlParser.AsString(m.Get("name"))] = m;
                        break;
                    default:
                        if (m.Has("placements")) sceneDocs.Add(m);
                        break;
                }
            }

            // Cost and Cooldown are effect names; bind them as the importer does.
            foreach (var ability in world.Abilities.Values)
                ability.BindEffects(EffectOrNull(world, ability.CostRef), EffectOrNull(world, ability.CooldownRef));
            BindEffectGrants(world);

            // `attributes` restricts the world: a modifier is dropped only when no controller of the world
            // holds its attribute (the union of the entries' scopes; an unrestricted entry keeps them all).
            // Shared definitions are filtered once, so entry order does not matter. A modifier on an
            // attribute one controller lacks but another holds stays, and the runtime skips it on the
            // controller that lacks it (draft.17, #165).
            var worldScope = packScene != null ? null : WorldScope(entries);
            if (worldScope != null)
                foreach (var effect in world.Effects.Values) DropOutOfScopeModifiers(effect, worldScope);

            if (packScene != null)
            {
                // Scene part: a scene entity of the pack by Name, or one written inline naming the pack's entities.
                Dictionary<string, object> sceneMap = packScene as Dictionary<string, object>;
                if (sceneMap == null)
                {
                    foreach (var doc in sceneDocs)
                        if (YamlParser.AsString(doc.Get("name")) == (string)packScene) sceneMap = (Dictionary<string, object>)Plain(doc);
                    if (sceneMap == null) throw new InvalidOperationException($"{s.Id}: no scene '{packScene}' in pack '{pack}'");
                }
                var configs = new Dictionary<string, GameplayControllerConfig>();
                GameplayControllerConfig ConfigOf(string name)
                {
                    if (configs.TryGetValue(name, out var cfg)) return cfg;
                    if (!controllers.TryGetValue(name, out var cm))
                        throw new InvalidOperationException($"{s.Id}: no controller '{name}' in pack '{pack}'");
                    var config = PackConfig(s, world, pack, new Dictionary<string, object>(), cm, sets);
                    // StartupEffects are effect names; bind them as the importer does, since SceneLoader bootstraps each
                    // placement before the driver could register the pack's effects on it.
                    var startup = new List<StartupEffectConfig>();
                    foreach (var se in config.StartupEffects)
                    {
                        var bound = se;
                        if (bound.Effect == null) bound.Effect = EffectOrNull(world, bound.EffectClass);
                        startup.Add(bound);
                    }
                    config.SetStartupEffects(startup);
                    return configs[name] = config;
                }
                world.Configuration = name => controllers.ContainsKey(name) ? ConfigOf(name) : null;
                BuildScene(s, world, sceneMap, ConfigOf);
                return world;
            }

            foreach (var entry in entries)
            {
                string controllerName = (string)entry["controller"];
                if (!controllers.TryGetValue(controllerName, out var controller))
                    throw new InvalidOperationException($"{s.Id}: no controller '{controllerName}' in pack '{pack}'");
                var spec = new World.ControllerSpec
                {
                    Id = entry.TryGetValue("id", out var id) ? (string)id : null,
                    Config = PackConfig(s, world, pack, entry, controller, sets),
                    Team = entry.TryGetValue("team", out var team) ? (string)team : null,
                };
                if (entry.TryGetValue("position", out var pos))
                {
                    var p = (List<object>)pos;
                    spec.Position = new Vector3((float)Scenario.Num(p[0]), (float)Scenario.Num(p[1]), (float)Scenario.Num(p[2]));
                }
                world.Controllers.Add(spec);
            }
            return world;
        }

        // The union of the entries' `attributes`, or null when an entry is unrestricted.
        internal static HashSet<string> WorldScope(IEnumerable<Dictionary<string, object>> entries)
        {
            var scope = new HashSet<string>();
            foreach (var entry in entries)
            {
                if (!entry.TryGetValue("attributes", out var attrs)) return null;
                foreach (var a in (List<object>)attrs) scope.Add((string)a);
            }
            return scope;
        }

        // An effect's GrantedAbilities name abilities (§9.8): bind them to the world's definitions.
        private static void BindEffectGrants(World world)
        {
            foreach (var effect in world.Effects.Values)
                effect.BindGrantedAbilities(n => world.Abilities.TryGetValue(n, out var a) ? a : null);
        }

        private static GameplayEffectDefinition EffectOrNull(World world, string name) =>
            !string.IsNullOrEmpty(name) && world.Effects.TryGetValue(name, out var e) ? e : null;

        // One pack controller: its configuration with the entry's `attributes`, `base_values` and `startup_effects`.
        private static GameplayControllerConfig PackConfig(Scenario s, World world, string pack, Dictionary<string, object> entry,
            YamlMapping controller, Dictionary<string, AttributeSetDefinition> sets)
        {
            HashSet<string> scope = null;
            if (entry.TryGetValue("attributes", out var attrs))
            {
                scope = new HashSet<string>();
                foreach (var a in (List<object>)attrs) scope.Add((string)a);
            }
            bool startup = !entry.TryGetValue("startup_effects", out var su) || (bool)su;

            var config = world.New<GameplayControllerConfig>();
            SpecEntityMapper.PopulateController(config, controller);

            // The controller registers its sets by name; the config asset holds references, as the importer does.
            var registered = new List<AttributeSetDefinition>();
            if (controller.Get("attributeSets") is YamlSequence setRefs)
            {
                foreach (var item in setRefs.Items)
                {
                    string setName = YamlParser.AsString(SpecEntityMapper.EntryMapping(item, "name")?.Get("name"));
                    if (setName == null || !sets.TryGetValue(setName, out var set))
                        throw new InvalidOperationException($"{s.Id}: controller set '{setName}' not found in pack '{pack}'");
                    registered.Add(scope == null ? set : Restrict(world, set, scope));
                }
            }
            config.SetAttributeSets(OrderByDependencies(registered));

            // The scenario's base_values are Base Values the controller starts with: write them into the
            // config's starting values, as a differently-authored configuration would.
            if (entry.TryGetValue("base_values", out var bv))
            {
                var values = new List<GameplayControllerConfig.StartingAttribute>(config.StartingAttributeValues);
                foreach (var kv in (Dictionary<string, object>)bv)
                {
                    string setName = null;
                    foreach (var set in config.AttributeSets)
                        foreach (var a in set.Attributes)
                            if (a.Name == kv.Key) setName = set.SetName;
                    if (setName == null) throw new InvalidOperationException($"{s.Id}: base_values names '{kv.Key}', which no registered set holds");
                    values.RemoveAll(v => v.AttributeName == kv.Key);
                    values.Add(new GameplayControllerConfig.StartingAttribute
                        { SetName = setName, AttributeName = kv.Key, BaseValue = (float)Scenario.Num(kv.Value) });
                }
                config.SetStartingAttributeValues(values);
            }

            // abilities (§4.6, formerly GrantedAbilities): the pack's abilities by name; the runtime makes them at creation (§4.3 step 4).
            if (controller.Get("abilities") is YamlSequence grants)
            {
                var list = new List<GrantedAbilityConfig>();
                foreach (var item in grants.Items)
                {
                    if (!(SpecEntityMapper.EntryMapping(item, "abilityClass") is YamlMapping g)) continue;
                    string abilityName = YamlParser.AsString(g.Get("abilityClass"));
                    if (string.IsNullOrEmpty(abilityName)) continue;
                    if (!world.Abilities.TryGetValue(abilityName, out var ability))
                        throw new InvalidOperationException($"{s.Id}: no ability named '{abilityName}' in pack '{pack}'");
                    list.Add(new GrantedAbilityConfig
                    {
                        Ability = ability,
                        Level = Mathf.Max(1, YamlParser.AsInt(g.Get("level"), 1)),
                        InputID = YamlParser.AsString(g.Get("inputId")),
                    });
                }
                SetGrants(config, list);
            }

            // startup_effects: false is a configuration without StartupEffects.
            if (!startup) config.SetStartupEffects(null);
            return config;
        }

        // The corpus's `attributes` restriction: keep only in-scope attributes. A restricted set no
        // longer needs the sets it depended on, so its dependencies are dropped with them.
        private static AttributeSetDefinition Restrict(World world, AttributeSetDefinition set, HashSet<string> scope)
        {
            var kept = new List<AttributeDefinition>();
            foreach (var a in set.Attributes) if (scope.Contains(a.Name)) kept.Add(a);
            var restricted = world.New<AttributeSetDefinition>();
            restricted.Populate(set.SetName, null, kept);
            return restricted;
        }

        private static void DropOutOfScopeModifiers(GameplayEffectDefinition effect, HashSet<string> scope)
        {
            var kept = new List<ModifierDefinition>();
            foreach (var m in effect.Modifiers) if (scope.Contains(m.Attribute)) kept.Add(m);
            if (kept.Count == effect.Modifiers.Count) return;
            effect.Populate(effect.EffectName, effect.DurationPolicy, effect.Duration, effect.Period,
                effect.ExecutionPolicy, effect.Priority, kept, new List<string>(effect.GrantedTags),
                new List<string>(effect.ApplicationRequiredTags), new List<string>(effect.GameplayCues));
        }

        private static List<AttributeSetDefinition> OrderByDependencies(List<AttributeSetDefinition> sets)
        {
            var ordered = new List<AttributeSetDefinition>();
            var names = new HashSet<string>();
            var remaining = new List<AttributeSetDefinition>(sets);
            while (remaining.Count > 0)
            {
                int before = remaining.Count;
                for (int i = 0; i < remaining.Count; i++)
                {
                    bool ready = true;
                    foreach (var dep in remaining[i].Dependencies) if (!names.Contains(dep)) ready = false;
                    if (!ready) continue;
                    ordered.Add(remaining[i]);
                    names.Add(remaining[i].SetName);
                    remaining.RemoveAt(i--);
                }
                if (remaining.Count == before) { ordered.AddRange(remaining); break; }
            }
            return ordered;
        }
    }
}
