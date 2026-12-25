using System;
using System.Collections.Generic;
using System.Runtime.ExceptionServices;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;
using UnityEngine;

namespace Jbltx.Ugas.Spatial
{
    /// <summary>
    /// A placed region (SPEC §17.4): binds a <see cref="RegionDefinition"/> to a world origin and
    /// tracks occupancy. Occupancy is a standing §17.2 query: the anchors inside the shape (surface
    /// included) that match the region's <c>RequireTags</c>/<c>ExcludeTags</c> filter. A GC that entered
    /// gets each of the region's <c>AppliedEffects</c>, in listed order, then the region's own generated
    /// Infinite effect for <c>GrantedTags</c> (§9.7). A GC that left loses exactly the instances this
    /// region applied to it, not other instances of the same effects. Tags follow the §7.2
    /// reference-counted container, so a GC inside two overlapping regions granting the same tag holds
    /// it once per region and keeps it until it leaves both.
    /// </summary>
    /// <remarks>
    /// Shapes: <c>Sphere</c> is <c>OverlapSphere(Origin, Radius)</c>; <c>Box</c> is an oriented box of
    /// <c>HalfExtents</c> centred on <c>Origin</c>; <c>Capsule</c> is the anchors within <c>Radius</c> of the
    /// segment <c>Origin + P0</c> to <c>Origin + P1</c>. A point exactly on the surface is inside.
    /// <para>
    /// <see cref="UgasSpatialWorld.Tick"/> evaluates all regions together so that every entry, across all
    /// regions, is processed before any exit (§17.4). <see cref="Evaluate"/> runs both phases for this
    /// region alone. A snapshot saves the instances a region applied and the GC's membership (§14.2); a restore
    /// makes the GC a member again with no evaluation (§14.4 step 4).
    /// </para>
    /// <para>
    /// Applications are made at level 1 with no instigator (§17.4). One that fails (§9.1) is not retried
    /// while the GC stays inside. <see cref="Release"/> removes every instance from the GCs inside, for a
    /// region that is removed or unloaded.
    /// </para>
    /// </remarks>
    public sealed class SpatialRegion
    {
        // Slack on the surface test so a point exactly on a rotated/offset surface survives float rounding.
        private const float SurfaceEpsilon = 1e-4f;

        private readonly RegionDefinition _definition;
        private readonly HashSet<UgasController> _occupants = new HashSet<UgasController>();
        // The instances this region applied to each occupant, in application order, by instance identity
        // (ActiveGameplayEffect.Serial): a restore may move an instance to another handle and issue its old handle
        // to another instance (§14.4 step 2), and an ended instance's identity is never reused, so exit removes
        // exactly the instances still live, under whatever handle they hold then.
        private readonly Dictionary<UgasController, List<long>> _applied = new Dictionary<UgasController, List<long>>();
        private GameplayEffectDefinition _grantedTagsEffect;
        // Set by Release. An effect-event handler may remove the region (or unload its scene) while
        // Enter/Exit is inside ApplyEffect/RemoveEffect; the in-progress loops check this and stop.
        private bool _released;
        private readonly List<UgasController> _hits = new List<UgasController>();
        private readonly List<UgasController> _exited = new List<UgasController>();

        private static long s_nextPlacement;

        /// <summary>The order this region was placed in, among all regions: a snapshot lists memberships in it (§14.2, §18.3).</summary>
        internal long PlacementOrder { get; } = System.Threading.Interlocked.Increment(ref s_nextPlacement);

        public SpatialRegion(RegionDefinition definition, Vector3 origin)
        {
            _definition = definition ? definition : throw new ArgumentNullException(nameof(definition));
            if (!definition.IsValid)
                throw new UgasException(
                    $"region '{RegionLabel(definition)}' declares neither AppliedEffects nor GrantedTags (§17.4)");
            if (definition.Shape == RegionShape.Box && definition.HasZeroOrientation)
                throw new UgasException(
                    $"region '{RegionLabel(definition)}' has the zero quaternion as its Orientation (§17.4)");
            Origin = origin;
            if (definition.GrantedTags.Count > 0)
                _grantedTagsEffect = GameplayEffectDefinition.CreateGenerated(
                    Jbltx.Ugas.Runtime.GameplayEffectsSystem.RegionGeneratedName, new List<string>(definition.GrantedTags));
        }

        // The generated GrantedTags effect this region applies to its members, or null when it grants no tag.
        internal Jbltx.Ugas.Definitions.GameplayEffectDefinition GrantedTagsEffect => _grantedTagsEffect;

        /// <summary>The definition this region was placed from.</summary>
        public RegionDefinition Definition => _definition;

        /// <summary>The region's world placement (§17.4 <c>Origin</c>); may be moved between evaluations.</summary>
        public Vector3 Origin { get; set; }

        /// <summary>The GCs currently inside the region, as of the last evaluation.</summary>
        public IReadOnlyCollection<UgasController> Occupants => _occupants;

        /// <summary>Re-computes occupancy for this region alone: entries, then exits.</summary>
        /// <summary>Whether <see cref="Release"/> has run; a released region no longer evaluates.</summary>
        public bool IsReleased => _released;

        public void Evaluate(ISpatialQueryProvider provider)
        {
            if (provider == null || _released) return;
            ProcessEntries(provider);
            ProcessExits();
        }

        /// <summary>
        /// Phase 1 of a §17.4 evaluation: computes occupancy (the filter reads the tags GCs hold right now,
        /// including tags granted earlier in the same evaluation), grants this region's tags to GCs that
        /// entered, in GC creation order, and records the GCs that left for <see cref="ProcessExits"/>.
        /// </summary>
        internal void ProcessEntries(ISpatialQueryProvider provider)
        {
            if (_released) return;
            var filter = new SpatialFilter
            {
                RequireTags = _definition.RequireTags,
                ExcludeTags = _definition.ExcludeTags,
            };

            // Broad phase: the shape's bounding sphere through the provider (filter applied there), copied
            // because providers reuse their result list. Narrow phase: the exact shape test.
            var candidates = provider.OverlapSphere(Origin, BoundingRadius(), filter);
            _hits.Clear();
            for (int i = 0; i < candidates.Count; i++)
                if (candidates[i] != null && ContainsPoint(candidates[i].transform.position)) _hits.Add(candidates[i]);
            _hits.Sort(ByCreationOrder);

            _exited.Clear();
            // A GC a restore is in progress on keeps the membership the restore gives it (§14.4 step 4): like an
            // entry, its exit waits for a later evaluation.
            foreach (var occ in _occupants)
                if (!_hits.Contains(occ) && !(occ != null && occ.IsRestoring)) _exited.Add(occ);
            _exited.Sort(ByCreationOrder);

            // A throwing effect-event handler does not stop the other entries: drain, then rethrow the first.
            ExceptionDispatchInfo first = null;
            for (int i = 0; i < _hits.Count && !_released; i++)
            {
                var gc = _hits[i];
                if (gc == null || gc.IsDestroyed) continue; // destroyed by a handler earlier this tick (§4.3)
                // A tick from a callback of a restore on this GC would apply effects the restore then discards with the
                // membership it replaces (§14.4 step 4): the GC is not entered now, and enters at a later evaluation.
                if (gc.IsRestoring || !_occupants.Add(gc)) continue;
                try { Enter(gc); }
                catch (Exception e) { first ??= ExceptionDispatchInfo.Capture(e); }
            }
            first?.Throw();
        }

        // §17.4 rule 1: AppliedEffects in listed order, then the generated GrantedTags effect.
        private void Enter(UgasController gc)
        {
            // A restore from a handler of this entry would replace the membership mid-application (§14.4): refused.
            gc.RegionTransitions++;
            try { EnterCore(gc); }
            finally { if ((object)gc != null) gc.RegionTransitions--; }
        }

        private void EnterCore(UgasController gc)
        {
            var handles = new List<long>();
            _applied[gc] = handles;
            Join(gc);
            var effects = _definition.AppliedEffects;
            var generated = _grantedTagsEffect; // Release may destroy and null it mid-loop
            ExceptionDispatchInfo first = null;
            for (int i = 0; i <= effects.Count; i++)
            {
                bool more;
                try { more = Apply(gc, i < effects.Count ? effects[i] : generated, handles); }
                catch (Exception e)
                {
                    // A handler threw: keep applying the rest so the GC still gets every effect; the
                    // throwing application's instance was already tracked by Apply.
                    first ??= ExceptionDispatchInfo.Capture(e);
                    more = !_released && _applied.TryGetValue(gc, out var cur) && ReferenceEquals(cur, handles);
                }
                if (!more) break;
            }
            first?.Throw();
        }

        // Returns false when the region was released (or the GC left) during the application: an effect-event
        // handler removed the region, unloaded its scene, or the GC exited. What this call applied after the
        // region's cleanup ran is removed here, and the caller stops applying the rest.
        private bool Apply(UgasController gc, GameplayEffectDefinition effect, List<long> handles)
        {
            if (effect == null) return true;
            // The instance is reported before effect events are delivered, so an instance whose Applied handler
            // throws (or restores a snapshot that moves it to another handle) is still tracked and removed on exit.
            // An Instant effect has nothing to remove on exit; a failed application is not retried (§17.4 rule 3).
            long instance = 0;
            ExceptionDispatchInfo thrown = null;
            // Region ownership is counted as the instance is inserted or merged (§17.4), before any effect-event
            // handler can run, so a snapshot taken from a handler already leaves the region's instance out.
            try { gc.ApplyEffect(effect, 1, null, null, out instance, handles); }
            catch (Exception e) { thrown = ExceptionDispatchInfo.Capture(e); }
            if (effect.DurationPolicy == DurationPolicy.Instant) instance = 0;
            bool more = Track(gc, instance, handles);
            thrown?.Throw();
            return more;
        }

        private bool Track(UgasController gc, long instance, List<long> handles)
        {
            bool tracked = !_released && _applied.TryGetValue(gc, out var current) && ReferenceEquals(current, handles);
            if (!tracked)
            {
                // Cleanup already ran for this list: undo this application and stop.
                if (instance != 0 && gc != null) RemoveInstance(gc, instance);
                return false;
            }
            // The instance joined `handles` as it was inserted, queued or merged (§17.4), before any handler ran.
            return true;
        }

        // Removes the instance if it is still live; one that already ended has nothing left to remove. A live
        // instance a restore holds off its saved handle has a temporary negative handle, and is removed under it.
        private static void RemoveInstance(UgasController gc, long instance)
        {
            int handle = gc.Effects.HandleOfInstance(instance);
            if (handle != 0) gc.RemoveEffect(handle);
        }

        // Removes exactly the instances this region applied to gc, in application order. Every removal is
        // attempted even when a handler throws; the first exception is kept in `first` for the caller.
        private void Leave(UgasController gc, ref ExceptionDispatchInfo first)
        {
            if (!_applied.TryGetValue(gc, out var handles)) return;
            _applied.Remove(gc);
            Part(gc);
            if (gc == null) return; // destroyed while inside: its effects went with it
            gc.RegionTransitions++;
            try { RemoveApplied(gc, handles, ref first); }
            finally { if ((object)gc != null) gc.RegionTransitions--; }
        }

        private static void RemoveApplied(UgasController gc, List<long> handles, ref ExceptionDispatchInfo first)
        {
            // Copy: a removal's event handler cannot add to this list (it is untracked now), but be safe.
            var toRemove = handles.ToArray();
            for (int i = 0; i < toRemove.Length; i++)
            {
                if (gc == null) return; // destroyed by a handler: its effects went with it
                try { RemoveInstance(gc, toRemove[i]); }
                catch (Exception e) { first ??= ExceptionDispatchInfo.Capture(e); }
            }
        }

        /// <summary>Phase 2 of a §17.4 evaluation: removes this region's tags from the GCs that left, in GC creation order.</summary>
        internal void ProcessExits()
        {
            if (_released) return;
            // Snapshot: a handler run by a removal may release the region, which rewrites _exited.
            var exited = _exited.ToArray();
            _exited.Clear();
            ExceptionDispatchInfo first = null;
            for (int i = 0; i < exited.Length && !_released; i++)
            {
                var gc = exited[i];
                if (gc != null && gc.IsRestoring) continue; // a restore began since the entries phase: a later evaluation
                _occupants.Remove(gc);
                Leave(gc, ref first);
            }
            first?.Throw();
        }

        /// <summary>
        /// Removes every instance this region applied from the GCs still inside, in GC creation order, and
        /// empties the occupancy. Called when the region is removed from its world or its scene unloads.
        /// </summary>
        public void Release()
        {
            if (_released) return;
            _released = true;
            _exited.Clear();
            var inside = new List<UgasController>(_occupants);
            inside.Sort(ByCreationOrder);
            _occupants.Clear();
            // Every GC with a tracked list, including one whose Enter is still in progress (it is in
            // _occupants already). Entries are removed before their effects, so re-entrant calls see none.
            // A throwing handler does not stop the cleanup: every occupant is drained, then the first rethrown.
            ExceptionDispatchInfo first = null;
            for (int i = 0; i < inside.Count; i++) Leave(inside[i], ref first);
            _applied.Clear();
            if (_grantedTagsEffect != null)
            {
                if (Application.isPlaying) UnityEngine.Object.Destroy(_grantedTagsEffect);
                else UnityEngine.Object.DestroyImmediate(_grantedTagsEffect);
                _grantedTagsEffect = null;
            }
            first?.Throw();
        }

        // ---- Memberships across a save (§14.2, §14.4 step 4) ----

        private void Join(UgasController gc)
        {
            if ((object)gc != null && !gc.RegionMemberships.Contains(this)) gc.RegionMemberships.Add(this);
        }

        private void Part(UgasController gc)
        {
            if ((object)gc != null) gc.RegionMemberships.Remove(this);
        }

        /// <summary>The identities (<see cref="ActiveGameplayEffect.Serial"/>) of the instances this region applied to <paramref name="gc"/>, in order.</summary>
        internal IReadOnlyList<long> InstancesAppliedTo(UgasController gc) =>
            _applied.TryGetValue(gc, out var list) ? list : (IReadOnlyList<long>)Array.Empty<long>();

        /// <summary>
        /// §14.6 "Load": a GC the load ends stops being a member with no evaluation, no event and no tag change; what
        /// the region applied to it goes with it.
        /// </summary>
        internal void DetachEndingMember(UgasController gc)
        {
            _occupants.Remove(gc);
            _exited.Remove(gc);
            _applied.Remove(gc);
            Part(gc);
        }

        /// <summary>The region's Name (§14.2 RegionMembership.Region).</summary>
        internal string Name => RegionLabel(_definition);

        /// <summary>
        /// §14.4 step 4, for a GC a restore does not list as a member: it stops being one with no evaluation and no
        /// event. The instances the region applied went with the replaced state; its generated GrantedTags instance
        /// is removed as a restore removes the replaced state.
        /// </summary>
        internal void DropMemberForRestore(UgasController gc)
        {
            _occupants.Remove(gc);
            _exited.Remove(gc);
            if (!_applied.TryGetValue(gc, out var list)) { Part(gc); return; }
            _applied.Remove(gc);
            Part(gc);
            if (gc == null || _grantedTagsEffect == null) return;
            foreach (var serial in list)
            {
                var instance = FindInstance(gc, serial);
                if (instance != null && instance.Definition == _grantedTagsEffect) gc.Effects.DropGeneratedForRestore(serial);
            }
        }

        /// <summary>
        /// §14.4 step 4: makes <paramref name="gc"/> a member again, with no evaluation and no event. The instances in
        /// <paramref name="restored"/> (identities, in application order) are the instances this region applied, and
        /// the region's generated GrantedTags effect is generated again; a GC that was already a member keeps it.
        /// </summary>
        internal void RestoreMember(UgasController gc, IReadOnlyList<long> restored, int instigatorId)
        {
            if (gc == null) return;
            if (_released)
            {
                // Released by a callback during the restore (before its instances were bound): its instances go, as
                // Release removes them from every member.
                ExceptionDispatchInfo first = null;
                gc.RegionTransitions++;
                try { RemoveApplied(gc, new List<long>(restored), ref first); }
                finally { if ((object)gc != null) gc.RegionTransitions--; }
                first?.Throw();
                return;
            }
            long tags = 0;
            if (_applied.TryGetValue(gc, out var old) && _grantedTagsEffect != null)
                foreach (var serial in old)
                {
                    var instance = FindInstance(gc, serial);
                    if (instance != null && instance.Definition == _grantedTagsEffect) { tags = serial; break; }
                }
            var list = new List<long>(restored);
            _applied[gc] = list;
            _occupants.Add(gc);
            _exited.Remove(gc);
            Join(gc);
            if (tags != 0) list.Add(tags);
            // Tracked as it is inserted, so a recalculation that throws still leaves it removable on exit.
            else if (_grantedTagsEffect != null) gc.Effects.RestoreGenerated(_grantedTagsEffect, instigatorId, list);
        }

        private static ActiveGameplayEffect FindInstance(UgasController gc, long serial)
        {
            foreach (var a in gc.Effects.ActiveEffects) if (a.Serial == serial) return a;
            foreach (var a in gc.Effects.QueuedEffects) if (a.Serial == serial) return a;
            return null;
        }

        private static string RegionLabel(RegionDefinition d)
            => string.IsNullOrEmpty(d.RegionName) ? d.name : d.RegionName;

        /// <summary>Whether a world point is inside the region's shape; a point on the surface is inside (§17.2).</summary>
        public bool ContainsPoint(Vector3 point)
        {
            var d = _definition;
            switch (d.Shape)
            {
                case RegionShape.Box:
                {
                    var local = Quaternion.Inverse(d.Orientation) * (point - Origin);
                    var h = d.HalfExtents;
                    return Mathf.Abs(local.x) <= Mathf.Abs(h.x) + SurfaceEpsilon
                        && Mathf.Abs(local.y) <= Mathf.Abs(h.y) + SurfaceEpsilon
                        && Mathf.Abs(local.z) <= Mathf.Abs(h.z) + SurfaceEpsilon;
                }
                case RegionShape.Capsule:
                {
                    var a = Origin + d.P0;
                    var ab = (Origin + d.P1) - a;
                    float lenSq = ab.sqrMagnitude;
                    float t = lenSq > 0f ? Mathf.Clamp01(Vector3.Dot(point - a, ab) / lenSq) : 0f;
                    return Vector3.Distance(point, a + ab * t) <= d.Radius + SurfaceEpsilon;
                }
                default:
                    return Vector3.Distance(point, Origin) <= d.Radius + SurfaceEpsilon;
            }
        }

        private float BoundingRadius()
        {
            var d = _definition;
            switch (d.Shape)
            {
                case RegionShape.Box:
                {
                    var h = d.HalfExtents;
                    return new Vector3(Mathf.Abs(h.x), Mathf.Abs(h.y), Mathf.Abs(h.z)).magnitude + 2f * SurfaceEpsilon;
                }
                case RegionShape.Capsule:
                    return Mathf.Max(d.P0.magnitude, d.P1.magnitude) + d.Radius + 2f * SurfaceEpsilon;
                default:
                    return d.Radius + 2f * SurfaceEpsilon;
            }
        }

        private static int ByCreationOrder(UgasController a, UgasController b)
        {
            // A destroyed GC still answers CreationOrder (managed property), so sorting is safe.
            return a.CreationOrder.CompareTo(b.CreationOrder);
        }
    }
}
