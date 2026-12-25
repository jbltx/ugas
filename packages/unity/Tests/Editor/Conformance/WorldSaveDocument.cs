using System;
using System.Collections.Generic;
using System.Globalization;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Spatial;
using UnityEngine;

namespace Jbltx.Ugas.Tests.Editor.Conformance
{
    /// <summary>
    /// Maps the runtime's <see cref="WorldSave"/> to and from a <c>WorldSave</c> document of
    /// <c>schemas/world_save.json</c> (§14.6), each snapshot through <see cref="SnapshotDocument"/>, and compares a
    /// <c>saved</c> check of a scene scenario (core README "World saves").
    /// </summary>
    internal static class WorldSaveDocument
    {
        public static Dictionary<string, object> Write(WorldSave save)
        {
            var instances = new List<object>();
            foreach (var e in save.Instances)
            {
                var d = new Dictionary<string, object> { ["instanceId"] = e.InstanceId };
                if (e.Controller != null) d["controller"] = e.Controller;
                if (e.Controller != null && !string.IsNullOrEmpty(e.Team)) d["team"] = e.Team;
                if (e.Position is Vector3 p) d["position"] = new List<object> { (double)p.x, (double)p.y, (double)p.z };
                if (e.Position.HasValue && e.Rotation is Quaternion q) d["rotation"] = new List<object> { (double)q.x, (double)q.y, (double)q.z, (double)q.w };
                d["snapshot"] = SnapshotDocument.Write(null, e.Snapshot, null, inWorldSave: true);
                instances.Add(d);
            }
            var doc = new Dictionary<string, object>
            {
                ["version"] = save.Version,
                ["scene"] = save.Scene,
                ["time"] = save.Time,
                ["instances"] = instances,
            };
            if (save.CaptureTimestamp is double ts) doc["captureTimestamp"] = ts;
            return doc;
        }

        /// <summary>A document as the runtime's world save; a document the harness cannot map throws <see cref="SnapshotDocument.Unmappable"/>.</summary>
        public static WorldSave Read(Dictionary<string, object> doc, World world, Func<string, SpatialRegion> regionByName)
        {
            var save = new WorldSave
            {
                Version = (int)Scenario.Num(Required(doc, "version")),
                Scene = Required(doc, "scene") as string,
                Time = Scenario.Num(Required(doc, "time")),
                ContentVersion = doc.TryGetValue("contentVersion", out var cv) ? cv as string : null,
                CaptureTimestamp = doc.TryGetValue("captureTimestamp", out var ct) && ct != null ? Scenario.Num(ct) : (double?)null,
            };
            foreach (var o in Required(doc, "instances") as List<object> ?? throw new SnapshotDocument.Unmappable("Instances is not an array"))
            {
                var e = (Dictionary<string, object>)o;
                var saved = new SavedInstance
                {
                    InstanceId = Required(e, "instanceId") as string,
                    Controller = e.TryGetValue("controller", out var c) ? c as string : null,
                    Team = e.TryGetValue("team", out var t) ? t as string : null,
                    Snapshot = SnapshotDocument.Read((Dictionary<string, object>)Required(e, "snapshot"), world, null, null, regionByName, inWorldSave: true),
                };
                if (e.TryGetValue("position", out var p) && p is List<object> pos)
                    saved.Position = new Vector3((float)Scenario.Num(pos[0]), (float)Scenario.Num(pos[1]), (float)Scenario.Num(pos[2]));
                if (e.TryGetValue("rotation", out var r) && r is List<object> rot)
                    saved.Rotation = new Quaternion((float)Scenario.Num(rot[0]), (float)Scenario.Num(rot[1]), (float)Scenario.Num(rot[2]), (float)Scenario.Num(rot[3]));
                save.Instances.Add(saved);
            }
            return save;
        }

        private static object Required(Dictionary<string, object> d, string key) =>
            d.TryGetValue(key, out var v) && v != null ? v : throw new SnapshotDocument.Unmappable($"the world save has no {key}");

        /// <summary>A <c>saved</c> check of a world save: with <c>controller</c> one instance's snapshot, else the save.</summary>
        public static void Compare(Dictionary<string, object> x, Dictionary<string, object> doc, string where, List<string> failures)
        {
            var instances = (List<object>)doc["instances"];
            if (x.TryGetValue("controller", out var cid))
            {
                Dictionary<string, object> snap = null;
                foreach (Dictionary<string, object> e in instances)
                    if ((string)e["instanceId"] == (string)cid) snap = (Dictionary<string, object>)e["snapshot"];
                if (snap == null) { failures.Add($"{where}: the world save lists no instance '{cid}'"); return; }
                SnapshotDocument.Compare(x, snap, where, failures);
                if (x.TryGetValue("regions", out var rg)) CompareRegions((List<object>)rg, snap, where, failures);
                return;
            }
            if (x.TryGetValue("time", out var time) && !ObservationCompare.NumberEquals(time, doc["time"], ObservationCompare.Tolerance))
                failures.Add($"{where} time: expected {MiniJson.Write(time)}, got {MiniJson.Write(doc["time"])}");
            if (x.TryGetValue("instances", out var wi)) CompareInstances((List<object>)wi, instances, where, failures);
            if (x.TryGetValue("order", out var wo))
            {
                var running = new List<KeyValuePair<double, object>>();
                foreach (Dictionary<string, object> e in instances)
                    foreach (Dictionary<string, object> r in (List<object>)((Dictionary<string, object>)e["snapshot"])["activeEffects"])
                        if (r.TryGetValue("activationOrder", out var ao))
                            running.Add(new KeyValuePair<double, object>(Convert.ToDouble(ao, CultureInfo.InvariantCulture),
                                new Dictionary<string, object> { ["controller"] = e["instanceId"], ["effect"] = r["effectClass"] }));
                running.Sort((a, b) => a.Key.CompareTo(b.Key));
                var got = running.ConvertAll(kv => kv.Value);
                if (ObservationCompare.Diff(wo, got, ".order") != null)
                    failures.Add($"{where} order: expected {MiniJson.Write(wo)}, got {MiniJson.Write(got)}");
            }
            if (x.TryGetValue("copies", out var cp))
            {
                bool copies = false;
                foreach (Dictionary<string, object> e in instances)
                    foreach (var s in (List<object>)((Dictionary<string, object>)e["snapshot"])["attributeSets"])
                        foreach (var a in (List<object>)((Dictionary<string, object>)s)["attributes"])
                            copies |= ((Dictionary<string, object>)a).ContainsKey("currentValue");
                if (!(cp is bool wc) || wc != copies) failures.Add($"{where} copies: expected {MiniJson.Write(cp)}, got {copies}");
            }
            if (x.TryGetValue("capture_timestamp", out var ct))
            {
                doc.TryGetValue("captureTimestamp", out var hc);
                if ((ct == null) != (hc == null) || (ct != null && !ObservationCompare.NumberEquals(ct, hc, ObservationCompare.Tolerance)))
                    failures.Add($"{where} capture_timestamp: expected {MiniJson.Write(ct)}, got {(hc == null ? "none" : MiniJson.Write(hc))}");
            }
        }

        private static void CompareInstances(List<object> want, List<object> got, string where, List<string> failures)
        {
            bool same = want.Count == got.Count;
            for (int i = 0; same && i < want.Count; i++)
            {
                var w = (Dictionary<string, object>)want[i];
                var g = (Dictionary<string, object>)got[i];
                if ((string)w["id"] != (string)g["instanceId"]) same = false;
                if (w.TryGetValue("position", out var wp))
                {
                    g.TryGetValue("position", out var gp);
                    if (wp == null ? gp != null : gp == null || ObservationCompare.Diff(wp, gp, ".position") != null) same = false;
                }
                foreach (var (key, member) in new[] { ("controller", "controller"), ("team", "team") })
                {
                    bool hw = w.TryGetValue(key, out var wv), hg = g.TryGetValue(member, out var gv);
                    if (hw != hg || (hw && !Equals(wv as string, gv as string))) same = false;
                }
            }
            if (!same) failures.Add($"{where} instances: expected {MiniJson.Write(want)}, got {MiniJson.Write(got)}");
        }

        // Each membership's AppliedEffects as positions in the snapshot's ActiveEffects.
        private static void CompareRegions(List<object> want, Dictionary<string, object> snap, string where, List<string> failures)
        {
            var records = (List<object>)snap["activeEffects"];
            var got = new List<object>();
            if (snap.TryGetValue("regions", out var rg) && rg is List<object> regions)
                foreach (Dictionary<string, object> m in regions)
                {
                    var positions = new List<object>();
                    foreach (var h in (List<object>)m["appliedEffects"])
                    {
                        int at = records.FindIndex(r => Equals(((Dictionary<string, object>)r)["handle"] as string, h as string));
                        positions.Add((double)at);
                    }
                    got.Add(new Dictionary<string, object> { ["region"] = m["region"], ["appliedEffects"] = positions });
                }
            if (ObservationCompare.Diff(want, got, ".regions") != null)
                failures.Add($"{where} regions: expected {MiniJson.Write(want)}, got {MiniJson.Write(got)}");
        }
    }
}
