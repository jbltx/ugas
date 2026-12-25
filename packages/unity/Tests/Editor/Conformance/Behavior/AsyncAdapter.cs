using System;
using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Runtime;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Jbltx.Ugas.Tests.Editor.Conformance.Behavior
{
    /// <summary>
    /// Model <c>async</c> (§8.8) on the real <see cref="UgasController"/>: a Mana attribute, one granted
    /// ability per name with a SetByCaller cost and a cooldown with no duration, <c>blocked</c> as an
    /// ActivationBlockedTag on the owner, <c>granted</c> as grant/ungrant, <c>commit_fails</c> as the
    /// controller's commit hook, and the model's clock as the controller's monotonic clock. Every
    /// observation is read back from the runtime.
    /// </summary>
    internal sealed class AsyncAdapter : IBehaviorAdapter, IDisposable
    {
        private const string CostTag = "Data.Cost";
        private const string BlockedTag = "State.Blocked";

        private readonly List<Object> _spawned = new List<Object>();
        private readonly Dictionary<string, GameplayAbilityDefinition> _defs = new Dictionary<string, GameplayAbilityDefinition>(StringComparer.Ordinal);
        private readonly List<string> _trace = new List<string>();
        private readonly List<object> _commits = new List<object>();
        private UgasController _gc;
        private double _now;
        private bool _granted = true, _blocked, _commitFails;

        public void Init(Dictionary<string, object> initial)
        {
            double mana = Num(initial, "mana", 100);
            var set = ScriptableObject.CreateInstance<AttributeSetDefinition>();
            _spawned.Add(set);
            set.Populate("Async", null, new List<AttributeDefinition> { new AttributeDefinition { Name = "Mana", DefaultBaseValue = (float)mana } });
            var go = new GameObject("AsyncActivation");
            _spawned.Add(go);
            _gc = go.AddComponent<UgasController>();
            _gc.RegisterAttributeSet(new RuntimeAttributeSet(set));
            _gc.RecalculateAttributes();
            _gc.MonotonicClock = () => _now;
            _gc.DefaultActivationTimeoutMs = Num(initial, "default_timeout", 5000);
            _gc.MaxActivationRequests = (int)Num(initial, "max_requests", 64);
            _gc.ActivationCommitHook = _ => !_commitFails;
            _gc.OnActivationAttempt += (attempt, e) =>
            {
                _trace.Add(e.ToString().ToLowerInvariant() + ":" + attempt.Id);
                if (e == ActivationEvent.Accepted) _commits.Add(attempt.Id);
            };
        }

        public void Do(string op, Dictionary<string, object> args)
        {
            switch (op)
            {
                case "start":
                {
                    string ability = Str(args, "ability", "Spell");
                    Ensure(ability);
                    double? timeout = args.TryGetValue("timeout", out var t) ? Convert.ToDouble(t) : (double?)null;
                    var payload = new Dictionary<string, float> { [CostTag] = -(float)Num(args, "cost", 10) };
                    try { _gc.BeginActivation(Str(args, "id", null), ability, timeout, payload); }
                    catch (UgasActivationException e) { throw new BehaviorError(e.Message); }
                    break;
                }
                case "resolve": _gc.ResolveActivation(Str(args, "id", null), Bool(args, "ok", true)); break;
                case "cancel": _gc.CancelActivation(Str(args, "id", null)); break;
                case "advance":
                {
                    double ms = Num(args, "milliseconds", 0);
                    if (ms < 0) throw new BehaviorError("time cannot move backwards");
                    _now += ms;
                    if (Bool(args, "fire_timers", true)) _gc.ProcessActivationTimeouts();
                    break;
                }
                case "change":
                    if (args.TryGetValue("mana", out var m)) _gc.SetBaseValue("Mana", (float)Convert.ToDouble(m));
                    if (args.TryGetValue("blocked", out var b) && (bool)b != _blocked)
                    {
                        _blocked = (bool)b;
                        if (_blocked) _gc.GrantTag(BlockedTag); else _gc.RemoveGrantedTag(BlockedTag);
                    }
                    if (args.TryGetValue("commit_fails", out var c)) _commitFails = (bool)c;
                    if (args.TryGetValue("granted", out var g) && (bool)g != _granted)
                    {
                        _granted = (bool)g;
                        if (_granted) foreach (var def in _defs.Values) _gc.GrantAbility(def);
                        else _gc.UngrantAllAbilities();
                    }
                    break;
                case "observe": break;
                default: throw new ArgumentException($"unknown async op {op}");
            }
        }

        public Dictionary<string, object> Observe()
        {
            var pending = new List<string>();
            var active = new List<string>();
            var tags = new List<string>();
            var terminal = new Dictionary<string, object>();
            foreach (var a in _gc.ActivationAttempts)
            {
                if (a.Phase == ActivationPhase.Pending) pending.Add(a.Id);
                if (a.Phase == ActivationPhase.Active)
                {
                    active.Add(a.Id);
                    var ability = _gc.GetAbility(a.Handle);
                    if (ability != null && ability.HoldsActivationOwnedTags(_gc)) tags.Add(a.Id);
                }
                if (a.Outcome.HasValue) terminal[a.Id] = a.Outcome.Value.ToString();
            }
            var cooldowns = new List<string>();
            foreach (var name in _defs.Keys)
                if (_gc.OwnedTags.HasAllNamed(new[] { "Cooldown." + name })) cooldowns.Add(name);
            return new Dictionary<string, object>
            {
                ["mana"] = (double)_gc.GetBaseValue("Mana"),
                ["now"] = _gc.MonotonicMillis,
                ["commits"] = new List<object>(_commits),
                ["pending"] = Sorted(pending),
                ["active"] = Sorted(active),
                ["terminal"] = terminal,
                ["cooldowns"] = Sorted(cooldowns),
                ["tags"] = Sorted(tags),
                ["trace"] = new List<object>(_trace),
            };
        }

        public void Dispose()
        {
            foreach (var o in _spawned) if (o != null) Object.DestroyImmediate(o);
            _spawned.Clear();
        }

        // One definition per ability name: a SetByCaller Mana cost, a cooldown with no duration, an owned tag.
        private void Ensure(string name)
        {
            if (_defs.ContainsKey(name)) return;
            var cost = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            cost.Populate(name + ".Cost", DurationPolicy.Instant, default, default, ExecutionPolicy.RunInParallel, 0,
                new List<ModifierDefinition>
                {
                    new ModifierDefinition
                    {
                        Attribute = "Mana", Operation = ModifierOp.Add,
                        Magnitude = new MagnitudeDefinition { Type = MagnitudeType.SetByCaller, DataTag = CostTag },
                    },
                }, null, null, null);
            var cooldown = ScriptableObject.CreateInstance<GameplayEffectDefinition>();
            cooldown.Populate(name + ".Cooldown", DurationPolicy.Infinite, default, default, ExecutionPolicy.RunInParallel, 0,
                null, new List<string> { "Cooldown." + name }, null, null);
            var def = ScriptableObject.CreateInstance<GameplayAbilityDefinition>();
            def.Populate(name, new AbilityTagSet
            {
                ActivationBlockedTags = new List<string> { BlockedTag },
                ActivationOwnedTags = new List<string> { "Active." + name },
            }, null, null, null);
            def.BindEffects(cost, cooldown);
            _spawned.Add(cost);
            _spawned.Add(cooldown);
            _spawned.Add(def);
            _defs[name] = def;
            if (_granted) _gc.GrantAbility(def);
        }

        private static List<object> Sorted(List<string> items)
        {
            items.Sort(CompareCodePoints);
            return items.ConvertAll(s => (object)s);
        }

        // Unicode code point order (behavior README): UTF-16 ordinal order differs only where a surrogate meets
        // a unit at or above U+E000, so lift surrogates above the rest of the BMP at the first difference.
        internal static int CompareCodePoints(string a, string b)
        {
            int n = Math.Min(a.Length, b.Length);
            for (int i = 0; i < n; i++)
            {
                if (a[i] == b[i]) continue;
                return Fix(a[i]).CompareTo(Fix(b[i]));
            }
            return a.Length.CompareTo(b.Length);
        }

        private static int Fix(char c) => c >= 0xD800 && c <= 0xDFFF ? c + 0x2000 : c >= 0xE000 ? c - 0x800 : c;

        private static double Num(Dictionary<string, object> args, string key, double fallback)
            => args != null && args.TryGetValue(key, out var v) && v != null ? Convert.ToDouble(v) : fallback;

        private static bool Bool(Dictionary<string, object> args, string key, bool fallback)
            => args != null && args.TryGetValue(key, out var v) && v != null ? (bool)v : fallback;

        private static string Str(Dictionary<string, object> args, string key, string fallback)
            => args != null && args.TryGetValue(key, out var v) && v != null ? (string)v : fallback;
    }
}
