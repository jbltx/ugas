using System;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Runtime;

namespace Jbltx.Ugas.Tests.Editor.Conformance
{
    /// <summary>
    /// Maps the runtime's in-memory <see cref="GCSnapshot"/> to and from a <c>GCSnapshot</c> document of
    /// <c>schemas/gc_snapshot.json</c> (§14.2) for the core series S. The runtime has no document format of its
    /// own yet, so this is the harness's serializer: it writes what the runtime captured and reads what the runtime
    /// can restore. An effect or ability name the data does not have is refused as <c>unknown-reference</c> (§14.4.1),
    /// since the in-memory snapshot holds definitions, not names; the runtime makes every other check. A document it
    /// cannot otherwise express in the runtime's snapshot (a missing field) is reported as refused with no reason.
    /// </summary>
    internal static class SnapshotDocument
    {
        /// <summary>The document <c>Version</c> of this specification's <c>GCSnapshot</c>.</summary>
        public const int DocumentVersion = 1;

        /// <summary>Every application of a scenario is self-applied, so this is also each record's InstigatorGC.</summary>
        public const string Owner = "controller";

        /// <summary>A document the harness cannot turn into a runtime snapshot.</summary>
        public sealed class Unmappable : Exception
        {
            public Unmappable(string message) : base(message) { }
        }

        /// <param name="idOf">The scenario id of a controller, in a scenario with several (README "World saves");
        /// null for one controller, which is <see cref="Owner"/>.</param>
        /// <param name="inWorldSave">The snapshot of a world save (§14.6): its owner and instigators are the InstanceIds
        /// the runtime wrote, and every running record carries its ActivationOrder (§14.3.5).</param>
        /// <param name="activationOrder">A lone snapshot whose running records carry their ActivationOrder: a document
        /// written in the scenario with them, or advanced from one (§14.3.5, §14.5). A lone capture writes none.</param>
        public static Dictionary<string, object> Write(UgasController gc, GCSnapshot snap, Func<UgasController, string> idOf = null, bool inWorldSave = false,
            bool activationOrder = false)
        {
            var doc = new Dictionary<string, object>
            {
                ["version"] = DocumentVersion,
                ["ownerActorId"] = inWorldSave ? snap.OwnerActorId : idOf?.Invoke(gc) ?? Owner,
            };

            // One entry per registered set, in the order the runtime captured them.
            var sets = new List<object>();
            var bySet = new Dictionary<string, List<object>>();
            foreach (var a in snap.Attributes)
            {
                if (!bySet.TryGetValue(a.Set, out var attrs))
                {
                    attrs = new List<object>();
                    bySet[a.Set] = attrs;
                    sets.Add(new Dictionary<string, object> { ["name"] = a.Set, ["attributes"] = attrs });
                }
                var attr = new Dictionary<string, object> { ["name"] = a.Name, ["baseValue"] = (double)a.BaseValue };
                // The CurrentValue copy a capture writes (§14.2), unless an advance removed it (§14.5).
                if (a.CurrentValue is float current) attr["currentValue"] = (double)current;
                attrs.Add(attr);
            }
            doc["attributeSets"] = sets;

            var records = new List<object>();
            for (int i = 0; i < snap.ActiveEffects.Count; i++)
            {
                var r = snap.ActiveEffects[i];
                var d = new Dictionary<string, object>
                {
                    ["handle"] = r.Handle.ToString(CultureInfo.InvariantCulture),
                    ["effectClass"] = r.Effect.EffectName,
                    ["durationPolicy"] = r.HasDuration ? "HasDuration" : "Infinite",
                    ["level"] = Math.Max(1, r.Level),
                };
                // §14.3.2: another GC is named while it exists; one that no longer exists is not named. A region's
                // instance has no instigator unless another application (the owner's or another GC's) has since merged into it.
                if (inWorldSave)
                {
                    // The runtime names the instigator by its InstanceId; one that no longer exists is not named.
                    if (!r.NoInstigator && r.InstigatorInstanceId != null) d["instigatorGC"] = r.InstigatorInstanceId;
                }
                else if (r.InstigatorIsOther)
                {
                    if (r.Source is UgasController other && other != null) d["instigatorGC"] = idOf?.Invoke(other) ?? other.name;
                }
                else if (r.NoInstigator) { }
                else if (r.Source == null || ReferenceEquals(r.Source, gc)) d["instigatorGC"] = idOf?.Invoke(gc) ?? Owner;
                else if (r.Source is UgasController other) d["instigatorGC"] = idOf?.Invoke(other) ?? other.name;
                // §14.3.2: the ability that applied the instance, whenever one did.
                if (r.SourceAbility != null) d["sourceAbility"] = r.SourceAbility;
                if (r.SourceLastValues != null && r.SourceLastValues.Count > 0)
                {
                    var kept = new Dictionary<string, object>();
                    foreach (var kv in r.SourceLastValues) kept[kv.Key] = (double)kv.Value;
                    d["sourceLastValues"] = kept;
                }
                if ((inWorldSave || activationOrder) && r.ActivationOrder is long order && (!r.ExecutionPolicyState.HasValue || r.ExecutionPolicyState.Value.QueueIndex == 0))
                    d["activationOrder"] = order;
                if (r.HasDuration) d["remainingDuration"] = r.RemainingDuration;
                if (r.Effect.IsPeriodic)
                    d["periodicState"] = new Dictionary<string, object>
                    {
                        ["periodElapsed"] = r.PeriodElapsed,
                        ["executionCount"] = r.ExecutionCount,
                    };
                if (r.ExecutionPolicyState.HasValue)
                    d["executionPolicyState"] = new Dictionary<string, object> { ["queueIndex"] = r.ExecutionPolicyState.Value.QueueIndex };
                // §14.3.2: the kept CustomCalculation magnitudes, keyed by modifier index in decimal digits.
                if (r.CustomMagnitudes != null && r.CustomMagnitudes.Count > 0)
                {
                    var kept = new Dictionary<string, object>();
                    foreach (var kv in r.CustomMagnitudes) kept[kv.Key.ToString(CultureInfo.InvariantCulture)] = (double)kv.Value;
                    d["customMagnitudes"] = kept;
                }
                if (r.SetByCaller != null && r.SetByCaller.Count > 0)
                {
                    var sbc = new Dictionary<string, object>();
                    foreach (var kv in r.SetByCaller) sbc[kv.Key] = (double)kv.Value;
                    d["setByCallerMagnitudes"] = sbc;
                }
                // §9.8 / §14.3: the handles of the grants a running instance holds.
                if (r.GrantHandles != null && r.GrantHandles.Count > 0)
                {
                    var held = new List<object>();
                    foreach (var h in r.GrantHandles) held.Add(h.Value.ToString(CultureInfo.InvariantCulture));
                    d["grantHandles"] = held;
                }
                // §14.3.6: the instance's effect stream, exactly when its effect has an execution.
                if (r.Stream is Jbltx.Ugas.Prediction.StreamState recordStream) d["stream"] = WriteStream(recordStream);
                // §14.3 CapturedAttributes: the value each Snapshot AttributeBased magnitude read, by side then name.
                var captured = WriteCaptured(r);
                if (captured != null) d["capturedAttributes"] = captured;
                records.Add(d);
            }
            doc["activeEffects"] = records;

            // The grants no instance holds, in grant order, with the handles the runtime issued (§8.1, §14.2).
            var grants = new List<object>();
            for (int i = 0; i < snap.GrantedAbilities.Count; i++)
            {
                var g = snap.GrantedAbilities[i];
                if (g.Ability == null) continue;
                var gd = new Dictionary<string, object>
                {
                    ["abilityClass"] = g.Ability.AbilityName,
                    ["level"] = Math.Max(1, g.Level),
                    ["handle"] = g.Handle.Value.ToString(CultureInfo.InvariantCulture),
                };
                if (!string.IsNullOrEmpty(g.InputID)) gd["inputId"] = g.InputID;
                grants.Add(gd);
            }
            doc["grantedAbilities"] = grants;
            // §14.2 region memberships, by region Name (§17.4).
            if (snap.Regions.Count > 0)
            {
                var regions = new List<object>();
                foreach (var m in snap.Regions)
                {
                    var applied = new List<object>();
                    if (m.AppliedEffects != null) foreach (var h in m.AppliedEffects) applied.Add(h.ToString(CultureInfo.InvariantCulture));
                    regions.Add(new Dictionary<string, object> { ["region"] = m.Region.Definition.RegionName, ["appliedEffects"] = applied });
                }
                doc["regions"] = regions;
            }
            // §14.3.6: the controller stream.
            if (snap.Stream is Jbltx.Ugas.Prediction.StreamState controllerStream) doc["stream"] = WriteStream(controllerStream);
            if (snap.CaptureTimestamp is double timestamp) doc["captureTimestamp"] = timestamp;
            if (snap.LastEffectHandle != 0) doc["lastEffectHandle"] = snap.LastEffectHandle.ToString(CultureInfo.InvariantCulture);
            if (snap.LastGrantHandle != 0) doc["lastGrantHandle"] = snap.LastGrantHandle.ToString(CultureInfo.InvariantCulture);
            return doc;
        }

        // §14.3 CapturedAttributes: the Current Value each Snapshot AttributeBased magnitude read, as the record kept it
        // (§14.3.2). A record that kept none (built in code) falls back to inverting its captured magnitude,
        // (value + PreMultiplyAdditive) × Coefficient + PostMultiplyAdditive (§9.4.2). A capture frozen from a live
        // magnitude is not one (its values are SourceLastValues, §14.3.2).
        private static Dictionary<string, object> WriteCaptured(ActiveEffectRecord r)
        {
            if (r.CapturedMagnitudes == null && r.CapturedValues == null
                && r.SourceApplicationCaptures == null && r.TargetApplicationCaptures == null) return null;
            var mods = r.Effect.Modifiers;
            Dictionary<string, object> source = null, target = null;
            // §9.5: the OnApplication captures of the effect's Execution Calculation, by the side each names.
            if (r.SourceApplicationCaptures != null)
                foreach (var kv in r.SourceApplicationCaptures) (source ??= new Dictionary<string, object>())[kv.Key] = (double)kv.Value;
            if (r.TargetApplicationCaptures != null)
                foreach (var kv in r.TargetApplicationCaptures) (target ??= new Dictionary<string, object>())[kv.Key] = (double)kv.Value;
            for (int m = 0; m < mods.Count; m++)
            {
                var mag = mods[m].Magnitude;
                if (mag.Type != MagnitudeType.AttributeBased || !mag.Snapshot) continue;
                double value;
                if (r.CapturedValues != null && m < r.CapturedValues.Length && !float.IsNaN(r.CapturedValues[m]))
                    value = r.CapturedValues[m];
                else if (r.CapturedMagnitudes != null && m < r.CapturedMagnitudes.Length && !float.IsNaN(r.CapturedMagnitudes[m]))
                {
                    float coeff = mag.Coefficient == 0f ? 1f : mag.Coefficient;
                    value = (r.CapturedMagnitudes[m] - mag.PostMultiplyAdditive) / (double)coeff - mag.PreMultiplyAdditive;
                }
                else continue;
                var side = mag.Source == MagnitudeSource.Source ? (source ??= new Dictionary<string, object>()) : (target ??= new Dictionary<string, object>());
                side[mag.BackingAttribute] = value;
            }
            if (source == null && target == null) return null;
            var d = new Dictionary<string, object>();
            if (source != null) d["source"] = source;
            if (target != null) d["target"] = target;
            return d;
        }

        // The captured magnitudes a record's CapturedAttributes give: each Snapshot AttributeBased magnitude the
        // instance holds is evaluated on the saved value of its side (§9.4.2, §14.4).
        private static float[] ReadCaptured(GameplayEffectDefinition effect, Dictionary<string, object> captured, string where, out float[] values)
        {
            var mods = effect.Modifiers;
            var magnitudes = new float[mods.Count];
            values = new float[mods.Count];
            bool any = false;
            for (int m = 0; m < mods.Count; m++)
            {
                magnitudes[m] = float.NaN;
                values[m] = float.NaN;
                var mag = mods[m].Magnitude;
                if (mag.Type != MagnitudeType.AttributeBased || !mag.Snapshot
                    || (effect.IsPeriodic && mods[m].Operation != Jbltx.Ugas.Kernel.ModifierOp.Multiply)) continue; // held as a Current-Value modifier
                if (!(captured.TryGetValue(mag.Source == MagnitudeSource.Source ? "source" : "target", out var so) && so is Dictionary<string, object> side)
                    || !side.TryGetValue(mag.BackingAttribute, out var v) || v == null) continue;
                float coeff = mag.Coefficient == 0f ? 1f : mag.Coefficient;
                values[m] = (float)Scenario.Num(v);
                magnitudes[m] = (values[m] + mag.PreMultiplyAdditive) * coeff + mag.PostMultiplyAdditive;
                any = true;
            }
            if (!any) values = null;
            return any ? magnitudes : null;
        }

        private static Dictionary<string, float> ReadSide(Dictionary<string, object> captured, string side)
        {
            if (!(captured.TryGetValue(side, out var so) && so is Dictionary<string, object> values)) return null;
            var d = new Dictionary<string, float>();
            foreach (var kv in values) if (kv.Value != null) d[kv.Key] = (float)Scenario.Num(kv.Value);
            return d;
        }

        // §9.5.1 StreamState: State and Increment as unsigned decimal text, never JSON numbers.
        private static Dictionary<string, object> WriteStream(Jbltx.Ugas.Prediction.StreamState stream) => new Dictionary<string, object>
        {
            ["profile"] = stream.Profile,
            ["state"] = stream.State.ToString(CultureInfo.InvariantCulture),
            ["increment"] = stream.Increment.ToString(CultureInfo.InvariantCulture),
            ["draws"] = (long)stream.Draws,
        };

        // A document's StreamState. A State or Increment that is not unsigned 64-bit decimal text (above 2^64 − 1, say) is
        // malformed (§14.4.1); the runtime checks the profile and the increment's parity.
        private static Jbltx.Ugas.Prediction.StreamState ReadStream(object o, string where)
        {
            var d = o as Dictionary<string, object> ?? throw new SnapshotRefusedException("malformed", $"{where} is not an object (§9.5.1)");
            ulong U64(string key)
            {
                var text = Required(d, key, where) as string;
                if (text == null || !ulong.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var v))
                    throw new SnapshotRefusedException("malformed", $"{where} {key} is not an unsigned 64-bit decimal (§9.5.1, §14.4.1)");
                return v;
            }
            string profile = Required(d, "profile", where) as string ?? throw new SnapshotRefusedException("malformed", $"{where} Profile is not text");
            ulong state = U64("state");
            ulong increment = U64("increment");
            double draws = Scenario.Num(Required(d, "draws", where));
            if (draws < 0 || draws != Math.Floor(draws)) throw new SnapshotRefusedException("malformed", $"{where} Draws is not a count");
            return new Jbltx.Ugas.Prediction.StreamState(profile, state, increment, (ulong)draws);
        }

        // A document's grant handle (decimal text, §14.2) as the runtime's handle; its constructor is internal.
        private static readonly ConstructorInfo GrantHandleCtor = typeof(AbilitySpecHandle).GetConstructor(
            BindingFlags.Instance | BindingFlags.NonPublic, null, new[] { typeof(ulong) }, null);

        private static ulong HandleNumber(object text) =>
            text is string str ? ulong.Parse(str, CultureInfo.InvariantCulture) : (ulong)Scenario.Num(text);

        private static AbilitySpecHandle GrantHandle(object text) =>
            (AbilitySpecHandle)GrantHandleCtor.Invoke(new object[] { HandleNumber(text) });

        /// <param name="controllerById">The live controller a document's <c>InstigatorGC</c> names, or null when it names
        /// none (§14.3.2); null for a world of one controller.</param>
        /// <param name="regionByName">The live region a document's <c>Regions</c> entry names (§17.4); a document with
        /// memberships and no resolver is unmappable rather than read without them.</param>
        /// <param name="inWorldSave">A snapshot of a world save (§14.6): <paramref name="gc"/> is null, instigators are kept
        /// as InstanceIds for the runtime to resolve, ActivationOrder is read, and a region the resolver does not know is
        /// passed on as none for the runtime to refuse (unknown-reference).</param>
        public static GCSnapshot Read(Dictionary<string, object> doc, World world, UgasController gc,
            Func<string, UgasController> controllerById = null, Func<string, Jbltx.Ugas.Spatial.SpatialRegion> regionByName = null,
            bool inWorldSave = false)
        {
            // §14.2: a document without a field the schema gc_snapshot requires is refused as malformed (§14.4.1).
            foreach (var field in RequiredFields)
                if (!doc.TryGetValue(field, out var v) || v == null)
                    throw new SnapshotRefusedException("malformed", $"the document has no {field} (§14.2)");
            int version = (int)Scenario.Num(Required(doc, "version", "the document"));
            string owner = Required(doc, "ownerActorId", "the document") as string;
            // The document names the controller by its scenario id; the runtime knows it by its own identity.
            var ownerGc = gc != null ? controllerById?.Invoke(owner) : null;
            bool ofGc = gc != null && (ownerGc != null ? ownerGc == gc : owner == Owner);
            var snap = new GCSnapshot
            {
                // The runtime numbers its own in-memory format: this specification's Version 1 is the one it reads
                // now; any other is passed on, and the runtime refuses what it does not read.
                Version = version == DocumentVersion ? GCSnapshot.CurrentVersion : version,
                OwnerActorId = ofGc ? gc.name : owner,
                AttributeSets = new List<string>(),
            };

            foreach (var o in List(Required(doc, "attributeSets", "the document")))
            {
                var set = (Dictionary<string, object>)o;
                string setName = (string)Required(set, "name", "an AttributeSets entry");
                snap.AttributeSets.Add(setName);
                foreach (var a in List(Required(set, "attributes", $"set '{setName}'")))
                {
                    var am = (Dictionary<string, object>)a;
                    snap.Attributes.Add(new AttributeState
                    {
                        Set = setName,
                        Name = (string)Required(am, "name", $"an attribute of set '{setName}'"),
                        BaseValue = (float)Scenario.Num(Required(am, "baseValue", $"an attribute of set '{setName}'")),
                        CurrentValue = am.TryGetValue("currentValue", out var cv) && cv != null ? (float)Scenario.Num(cv) : (float?)null,
                    });
                }
            }

            int instigator = gc != null ? InstanceId(gc) : 0;
            foreach (var o in List(Required(doc, "activeEffects", "the document")))
            {
                var r = (Dictionary<string, object>)o;
                string name = (string)Required(r, "effectClass", "a record");
                var effect = world.Effects.TryGetValue(name, out var def) ? def : gc?.ResolveEffect(name);
                // The document names an effect the data does not have (§14.4.1).
                if (effect == null) throw new SnapshotRefusedException("unknown-reference", $"no effect named '{name}'");
                var record = new ActiveEffectRecord
                {
                    Handle = (int)HandleNumber(Required(r, "handle", $"record '{name}'")),
                    Effect = effect,
                    Level = (int)Scenario.Num(Required(r, "level", $"record '{name}'")),
                    HasDuration = (string)Required(r, "durationPolicy", $"record '{name}'") == "HasDuration",
                    RemainingDuration = r.TryGetValue("remainingDuration", out var rd) ? Scenario.Num(rd) : 0.0,
                    InstanceCount = 1,
                    InstigatorId = instigator,
                };
                if (inWorldSave && r.TryGetValue("instigatorGC", out var named) && named is string namedGc) record.InstigatorInstanceId = namedGc;
                // §14.3.5: optional in a lone snapshot, for all its running records or none; a restore of one does not read it.
                if (r.TryGetValue("activationOrder", out var ao) && ao != null) record.ActivationOrder = (long)Scenario.Num(ao);
                // §14.3.2: InstigatorGC names the owner (self-applied) or another GC, which is bound when it exists.
                if (r.TryGetValue("instigatorGC", out var ig) && ig is string instigatorGc && instigatorGc != owner)
                {
                    record.InstigatorIsOther = true;
                    var other = controllerById?.Invoke(instigatorGc);
                    if (other != null && other != gc) record.Source = other;
                }
                if (r.TryGetValue("sourceAbility", out var sa) && sa is string sourceAbility) record.SourceAbility = sourceAbility;
                if (r.TryGetValue("sourceLastValues", out var sl) && sl is Dictionary<string, object> lastValues && lastValues.Count > 0)
                {
                    var values = new Dictionary<string, float>();
                    foreach (var kv in lastValues) values[kv.Key] = (float)Scenario.Num(kv.Value);
                    record.SourceLastValues = values;
                    // An instigator that no longer exists is not named (Write): kept values still mark another GC.
                    if (!r.ContainsKey("instigatorGC")) record.InstigatorIsOther = true;
                }
                // §14.3.2: absent InstigatorGC with no kept values: the instance has none, never read as self-applied.
                else if (!r.ContainsKey("instigatorGC")) record.NoInstigator = true;
                record.HasPeriodicState = r.ContainsKey("periodicState");
                if (r.TryGetValue("periodicState", out var ps))
                {
                    var p = (Dictionary<string, object>)ps;
                    record.PeriodElapsed = Scenario.Num(Required(p, "periodElapsed", $"record '{name}' PeriodicState"));
                    record.ExecutionCount = (int)Scenario.Num(Required(p, "executionCount", $"record '{name}' PeriodicState"));
                }
                if (r.TryGetValue("executionPolicyState", out var es))
                    record.ExecutionPolicyState = new ExecutionPolicyState
                        { QueueIndex = (int)Scenario.Num(Required((Dictionary<string, object>)es, "queueIndex", $"record '{name}'")) };
                if (r.TryGetValue("customMagnitudes", out var cm))
                    record.CustomMagnitudes = ReadCustomMagnitudes(cm, $"record '{name}'");
                if (r.TryGetValue("setByCallerMagnitudes", out var sb))
                {
                    var values = new Dictionary<string, float>();
                    foreach (var kv in (Dictionary<string, object>)sb) values[kv.Key] = (float)Scenario.Num(kv.Value);
                    record.SetByCaller = values;
                }
                if (r.TryGetValue("capturedAttributes", out var ca) && ca is Dictionary<string, object> capturedAttributes)
                {
                    record.CapturedMagnitudes = ReadCaptured(effect, capturedAttributes, $"record '{name}'", out var capturedValues);
                    record.CapturedValues = capturedValues;
                    // §9.5: an effect with an Execution Calculation keeps every value of each side; the runtime takes
                    // those its calculation captures OnApplication.
                    if (effect.HasExecution)
                    {
                        record.SourceApplicationCaptures = ReadSide(capturedAttributes, "source");
                        record.TargetApplicationCaptures = ReadSide(capturedAttributes, "target");
                    }
                }
                // §14.3.6: the record's stream; the runtime refuses a record of an effect with an execution without one.
                record.HasStream = r.ContainsKey("stream");
                if (r.TryGetValue("stream", out var st) && st != null) record.Stream = ReadStream(st, $"record '{name}' Stream");
                if (r.TryGetValue("grantHandles", out var gh) && gh is List<object> held)
                {
                    record.GrantHandles = new List<AbilitySpecHandle>();
                    foreach (var h in held) record.GrantHandles.Add(GrantHandle(h));
                }
                snap.ActiveEffects.Add(record);
            }

            foreach (var o in List(Required(doc, "grantedAbilities", "the document")))
            {
                var g = (Dictionary<string, object>)o;
                string name = (string)Required(g, "abilityClass", "a grant");
                if (!world.Abilities.TryGetValue(name, out var ability)) throw new SnapshotRefusedException("unknown-reference", $"no ability named '{name}'");
                snap.GrantedAbilities.Add(new AbilityGrant
                {
                    Ability = ability,
                    Level = (int)Scenario.Num(Required(g, "level", $"grant '{name}'")),
                    InputID = g.TryGetValue("inputId", out var input) ? (string)input : null,
                    Handle = g.TryGetValue("handle", out var gh) ? GrantHandle(gh) : AbilitySpecHandle.Invalid,
                });
            }
            // §14.2 region memberships, by region Name (§17.4).
            if (doc.TryGetValue("regions", out var rg) && rg is List<object> memberships && memberships.Count > 0)
            {
                if (regionByName == null) throw new Unmappable("the document lists region memberships and no region resolver was given");
                foreach (var o in memberships)
                {
                    var m = (Dictionary<string, object>)o;
                    string regionName = (string)Required(m, "region", "a Regions entry");
                    var region = regionByName(regionName);
                    if (region == null && !inWorldSave) throw new Unmappable($"no region named '{regionName}'");
                    var applied = new List<int>();
                    foreach (var h in List(Required(m, "appliedEffects", $"region '{regionName}'"))) applied.Add((int)HandleNumber(h));
                    snap.Regions.Add(new RegionMembership { Region = region, AppliedEffects = applied });
                }
            }
            if (doc.TryGetValue("stream", out var cs) && cs != null) snap.Stream = ReadStream(cs, "the document's Stream");
            if (doc.TryGetValue("captureTimestamp", out var ts) && ts != null) snap.CaptureTimestamp = Scenario.Num(ts);
            if (doc.TryGetValue("lastGrantHandle", out var last) && last != null) snap.LastGrantHandle = HandleNumber(last);
            if (doc.TryGetValue("lastEffectHandle", out var lastEffect) && lastEffect != null) snap.LastEffectHandle = (int)HandleNumber(lastEffect);
            return snap;
        }

        private static readonly string[] RequiredFields = { "version", "ownerActorId", "attributeSets", "activeEffects", "grantedAbilities" };

        private static object Required(Dictionary<string, object> d, string key, string where) =>
            d.TryGetValue(key, out var v) && v != null ? v : throw new Unmappable($"{where} has no {key}");

        private static List<object> List(object o) => o as List<object> ?? throw new Unmappable("expected an array");

        // Every application of a scenario is self-applied: a loaded record's instigator is the controller itself,
        // under the id its own applications carry (not public, so read as a test).
        private static int InstanceId(UgasController gc)
        {
            var field = typeof(UgasController).GetField("_instanceId", BindingFlags.Instance | BindingFlags.NonPublic);
            return field != null ? (int)field.GetValue(gc) : -1;
        }

        /// <summary>Differences between a <c>saved</c> expectation and the document (the runner checks the schema).</summary>
        public static void Compare(Dictionary<string, object> x, Dictionary<string, object> doc, string where, List<string> failures)
        {
            if (doc == null) { failures.Add($"{where}: no document"); return; }
            // A scene scenario's save is a world save (§14.6): a check reads it whole, or one instance's snapshot.
            if (doc.ContainsKey("instances")) { WorldSaveDocument.Compare(x, doc, where, failures); return; }
            if (x.TryGetValue("base", out var b))
            {
                var bases = new Dictionary<string, object>();
                foreach (var s in (List<object>)doc["attributeSets"])
                    foreach (var a in (List<object>)((Dictionary<string, object>)s)["attributes"])
                        bases[(string)((Dictionary<string, object>)a)["name"]] = ((Dictionary<string, object>)a)["baseValue"];
                foreach (var kv in (Dictionary<string, object>)b)
                    if (!ObservationCompare.NumberEquals(kv.Value, bases.TryGetValue(kv.Key, out var v) ? v : null, ObservationCompare.Tolerance))
                        failures.Add($"{where} base.{kv.Key}: expected {MiniJson.Write(kv.Value)}, got {(v == null ? "null" : MiniJson.Write(v))}");
            }
            if (x.TryGetValue("grants", out var gr))
            {
                // The whole GrantedAbilities list, in order, on AbilityClass, Level and InputID (absent means absent).
                var wantGrants = (List<object>)gr;
                var gotGrants = doc.TryGetValue("grantedAbilities", out var ga) ? (List<object>)ga : new List<object>();
                bool same = wantGrants.Count == gotGrants.Count;
                for (int i = 0; same && i < wantGrants.Count; i++)
                {
                    var w = (Dictionary<string, object>)wantGrants[i];
                    var g = (Dictionary<string, object>)gotGrants[i];
                    foreach (var key in new[] { "abilityClass", "level", "inputId" })
                    {
                        bool hw = w.TryGetValue(key, out var wv), hg = g.TryGetValue(key, out var gv);
                        if (hw != hg || (hw && !ObservationCompare.NumberEquals(wv, gv, 0))) same = false;
                    }
                }
                if (!same) failures.Add($"{where} grants: expected {MiniJson.Write(wantGrants)}, got {MiniJson.Write(gotGrants)}");
            }
            if (x.TryGetValue("copies", out var cp))
            {
                // Whether the document holds CurrentValue copies (14.2, 14.5).
                bool copies = false;
                foreach (var s in (List<object>)doc["attributeSets"])
                    foreach (var a in (List<object>)((Dictionary<string, object>)s)["attributes"])
                        copies |= ((Dictionary<string, object>)a).ContainsKey("currentValue");
                if (!(cp is bool wc) || wc != copies) failures.Add($"{where} copies: expected {MiniJson.Write(cp)}, got {copies}");
            }
            if (x.TryGetValue("activation_order", out var ao))
            {
                // Every running record carries an ActivationOrder, or none does (14.3.5).
                bool any = false, all = true;
                foreach (Dictionary<string, object> r in (List<object>)doc["activeEffects"])
                {
                    if (QueueIndex(r) != 0) continue;
                    any = true;
                    all &= r.ContainsKey("activationOrder");
                }
                bool given = any && all;
                if (!(ao is bool wa) || wa != given) failures.Add($"{where} activation_order: expected {MiniJson.Write(ao)}, got {given}");
            }
            if (x.TryGetValue("last_handles", out var lh))
            {
                // LastEffectHandle and LastGrantHandle; null means absent (14.5).
                var wantHandles = (Dictionary<string, object>)lh;
                foreach (var (key, member) in new[] { ("effect", "lastEffectHandle"), ("grant", "lastGrantHandle") })
                {
                    if (!wantHandles.TryGetValue(key, out var wv)) continue;
                    doc.TryGetValue(member, out var hv);
                    bool ok = wv == null ? hv == null
                        : hv != null && decimal.TryParse(Convert.ToString(hv, CultureInfo.InvariantCulture), NumberStyles.Any, CultureInfo.InvariantCulture, out var hd)
                          && hd == Convert.ToDecimal(wv, CultureInfo.InvariantCulture);
                    if (!ok) failures.Add($"{where} last_handles: expected {member} {MiniJson.Write(wv)}, got {(hv == null ? "none" : MiniJson.Write(hv))}");
                }
            }
            if (x.TryGetValue("capture_timestamp", out var ct))
            {
                doc.TryGetValue("captureTimestamp", out var hc);
                if ((ct == null) != (hc == null) || (ct != null && !ObservationCompare.NumberEquals(ct, hc, ObservationCompare.Tolerance)))
                    failures.Add($"{where} capture_timestamp: expected {MiniJson.Write(ct)}, got {(hc == null ? "none" : MiniJson.Write(hc))}");
            }
            if (x.TryGetValue("stream", out var st))
            {
                doc.TryGetValue("stream", out var hs);
                StreamCheck(st, hs, $"{where} stream", failures);
            }
            if (!x.TryGetValue("effects", out var e)) return;
            var want = (List<object>)e;
            var got = (List<object>)doc["activeEffects"];
            if (want.Count != got.Count)
            {
                failures.Add($"{where} effects: expected {want.Count} record(s), got {got.Count}: {MiniJson.Write(got)}");
                return;
            }
            string[] fields = { "effectClass", "durationPolicy", "level", "instigatorGC", "sourceAbility", "remainingDuration",
                "periodicState", "executionPolicyState", "capturedAttributes", "setByCallerMagnitudes", "stream", "grantHandles", "sourceLastValues" };
            for (int i = 0; i < want.Count; i++)
            {
                var w = new Dictionary<string, object>((Dictionary<string, object>)want[i]);
                if (w.TryGetValue("queueIndex", out var qi))
                {
                    w.Remove("queueIndex");
                    w["executionPolicyState"] = new Dictionary<string, object> { ["queueIndex"] = qi };
                }
                var g = (Dictionary<string, object>)got[i];
                foreach (var f in fields)
                {
                    bool hasW = w.TryGetValue(f, out var wv), hasG = g.TryGetValue(f, out var gv);
                    if (f == "stream")
                    {
                        // Left out asserts nothing; null asserts the record has none.
                        if (hasW) StreamCheck(wv, gv, $"{where} effects[{i}].Stream", failures);
                        continue;
                    }
                    // SourceLastValues left out asserts nothing (core README `saved`).
                    if (f == "sourceLastValues" && !hasW) continue;
                    if (!hasW && !hasG) continue;
                    bool differs = hasW != hasG;
                    if (!differs && f == "grantHandles")
                        // A count: the handle numbers are the runtime's.
                        differs = !(gv is List<object> held) || !ObservationCompare.NumberEquals(wv, held.Count, 0);
                    else if (!differs)
                        differs = ObservationCompare.Diff(wv, gv, "." + f, IntegerFields) != null;
                    if (differs)
                        failures.Add($"{where} effects[{i}].{f}: expected {(hasW ? MiniJson.Write(wv) : "none")}, got {(hasG ? MiniJson.Write(gv) : "none")}");
                }
            }
        }

        // §14.3.2: customMagnitudes maps a modifier index, written as decimal digits with no leading zero, to a number;
        // anything else is malformed (§14.4.1). An empty map is absent.
        internal static Dictionary<int, float> ReadCustomMagnitudes(object o, string where)
        {
            if (!(o is Dictionary<string, object> map))
                throw new SnapshotRefusedException("malformed", $"{where} CustomMagnitudes is not an object (§14.3.2)");
            if (map.Count == 0) return null;
            var kept = new Dictionary<int, float>();
            foreach (var kv in map)
            {
                if (!System.Text.RegularExpressions.Regex.IsMatch(kv.Key, "^(0|[1-9][0-9]{0,8})$"))
                    throw new SnapshotRefusedException("malformed", $"{where} CustomMagnitudes key '{kv.Key}' is not a modifier index (§14.3.2)");
                if (!(kv.Value is double || kv.Value is long || kv.Value is int || kv.Value is float))
                    throw new SnapshotRefusedException("malformed", $"{where} CustomMagnitudes value for '{kv.Key}' is not a number (§14.3.2)");
                double v = Scenario.Num(kv.Value);
                if (double.IsNaN(v) || double.IsInfinity(v) || float.IsInfinity((float)v))
                    throw new SnapshotRefusedException("malformed", $"{where} CustomMagnitudes value for '{kv.Key}' is not a finite number (§14.3.2)");
                kept[int.Parse(kv.Key, CultureInfo.InvariantCulture)] = (float)v;
            }
            return kept;
        }

        // Record fields that are integers, compared exactly as the spec's runner does; every other number within the tolerance.
        private static readonly HashSet<string> IntegerFields = new HashSet<string> { "level", "executionCount", "queueIndex" };

        // A Stream check: null asserts there is none; an object its State (decimal text) and Draws, exactly.
        private static void StreamCheck(object want, object have, string where, List<string> failures)
        {
            if (want == null)
            {
                if (have != null) failures.Add($"{where}: expected none, got {MiniJson.Write(have)}");
                return;
            }
            var w = (Dictionary<string, object>)want;
            if (!(have is Dictionary<string, object> h)) { failures.Add($"{where}: missing, expected {MiniJson.Write(want)}"); return; }
            h.TryGetValue("state", out var hs);
            if (!Equals(hs as string, w["state"] as string))
                failures.Add($"{where}.State: expected {MiniJson.Write(w["state"])}, got {(hs == null ? "none" : MiniJson.Write(hs))}");
            h.TryGetValue("draws", out var hd);
            if (hd == null || !ObservationCompare.NumberEquals(w["draws"], hd, 0))
                failures.Add($"{where}.Draws: expected {MiniJson.Write(w["draws"])}, got {(hd == null ? "none" : MiniJson.Write(hd))}");
        }

        private static double QueueIndex(Dictionary<string, object> record) =>
            record.TryGetValue("executionPolicyState", out var p) && p is Dictionary<string, object> d && d.TryGetValue("queueIndex", out var q) && q != null
                ? Convert.ToDouble(q, CultureInfo.InvariantCulture) : 0;
    }
}
