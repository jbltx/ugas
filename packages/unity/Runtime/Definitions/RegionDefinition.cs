using System.Collections.Generic;
using UnityEngine;

namespace Jbltx.Ugas.Definitions
{
    /// <summary>The volume shape of a region (SPEC §17.4).</summary>
    public enum RegionShape
    {
        Sphere = 0,
        Box = 1,
        Capsule = 2,
    }

    /// <summary>
    /// Authored data for a zone/region (SPEC §17.4): a standing volume that applies Gameplay Effects to
    /// the GCs whose anchor is inside it and removes them on exit. On entry it applies each of its
    /// <see cref="AppliedEffects"/> in listed order, then one runtime-generated Infinite effect granting
    /// <see cref="GrantedTags"/> (§9.7). A region MUST declare at least one of the two
    /// (<see cref="IsValid"/>). The world placement (origin) is supplied at runtime by
    /// <see cref="Jbltx.Ugas.Spatial.SpatialRegion"/>.
    /// </summary>
    [CreateAssetMenu(menuName = "UGAS/Region", fileName = "RegionDefinition")]
    public sealed class RegionDefinition : ScriptableObject
    {
        [SerializeField] private string _regionName;
        [SerializeField] private RegionShape _shape = RegionShape.Sphere;

        [Tooltip("Sphere / Capsule radius.")]
        [SerializeField] private float _radius = 1f;

        [Tooltip("Box half-extents (§17.4).")]
        [SerializeField] private Vector3 _halfExtents = Vector3.one;

        [Tooltip("Box orientation (§17.4); identity if unset.")]
        [SerializeField] private Quaternion _orientation = Quaternion.identity;

        [Tooltip("Capsule segment end points, as offsets from the region's Origin (§17.4).")]
        [SerializeField] private Vector3 _p0;
        [SerializeField] private Vector3 _p1;

        [Tooltip("Filter.RequireTags (§17.2/§17.4): a GC must hold all of these to be an occupant.")]
        [SerializeField] private List<string> _requireTags = new List<string>();

        [Tooltip("Filter.ExcludeTags (§17.2/§17.4): a GC holding any of these is not an occupant.")]
        [SerializeField] private List<string> _excludeTags = new List<string>();

        [Tooltip("Effects applied to a GC when its anchor enters the region, in listed order; removed on exit (§17.4).")]
        [SerializeField] private List<GameplayEffectDefinition> _appliedEffects = new List<GameplayEffectDefinition>();

        [Tooltip("The effect name of each AppliedEffects entry, by index, used when the entry is not assigned (bound with BindAppliedEffects).")]
        [SerializeField] private List<string> _appliedEffectNames = new List<string>();

        [Tooltip("Tags held by a GC while its anchor is inside the region: one generated Infinite effect (§9.7).")]
        [SerializeField] private List<string> _grantedTags = new List<string>();

        public string RegionName => _regionName;
        public RegionShape Shape => _shape;
        public float Radius => _radius;
        public IReadOnlyList<string> GrantedTags => _grantedTags;

        /// <summary>Effects applied to a GC on entry, in listed order, and removed on exit (§17.4).</summary>
        public IReadOnlyList<GameplayEffectDefinition> AppliedEffects => _appliedEffects;

        /// <summary>§17.4: a region MUST declare at least one of <c>AppliedEffects</c> and <c>GrantedTags</c>.</summary>
        public bool IsValid
        {
            get
            {
                if (_grantedTags != null && _grantedTags.Count > 0) return true;
                // A named effect still unbound counts: the scene load reports it as an unavailable effect.
                if (_appliedEffectNames != null)
                    for (int i = 0; i < _appliedEffectNames.Count; i++) if (!string.IsNullOrEmpty(_appliedEffectNames[i])) return true;
                if (_appliedEffects != null)
                    for (int i = 0; i < _appliedEffects.Count; i++) if (_appliedEffects[i] != null) return true;
                return false;
            }
        }
        public Vector3 HalfExtents => _halfExtents;

        /// <summary>
        /// The box orientation, normalised to unit length (§17.4). The zero quaternion reads as identity here;
        /// on a Box it is an authoring error (see <see cref="HasZeroOrientation"/>), refused when the region is placed.
        /// </summary>
        public Quaternion Orientation
        {
            get
            {
                if (HasZeroOrientation) return Quaternion.identity;
                var q = _orientation;
                float n = Mathf.Sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
                return new Quaternion(q.x / n, q.y / n, q.z / n, q.w / n);
            }
        }

        /// <summary>True when the authored orientation is the zero quaternion: an authoring error on a Box (§17.4).</summary>
        public bool HasZeroOrientation =>
            _orientation.x == 0f && _orientation.y == 0f && _orientation.z == 0f && _orientation.w == 0f;

        public Vector3 P0 => _p0;
        public Vector3 P1 => _p1;
        public IReadOnlyList<string> RequireTags => _requireTags;
        public IReadOnlyList<string> ExcludeTags => _excludeTags;

        /// <summary>Populates the asset (editor importer / authoring / tests).</summary>
        public void Populate(string regionName, RegionShape shape, float radius, List<string> grantedTags)
        {
            _regionName = regionName;
            _shape = shape;
            _radius = radius;
            _grantedTags = grantedTags ?? new List<string>();
        }

        /// <summary>Sets the effects applied on entry, in order (§17.4).</summary>
        public void SetAppliedEffects(List<GameplayEffectDefinition> appliedEffects)
            => _appliedEffects = appliedEffects ?? new List<GameplayEffectDefinition>();

        /// <summary>The effect name of each <see cref="AppliedEffects"/> entry, by index, as authored (§17.4).</summary>
        public IReadOnlyList<string> AppliedEffectNames => _appliedEffectNames;

        /// <summary>Sets the applied effects by name (§17.4); each entry stays unassigned until <see cref="BindAppliedEffects"/>.</summary>
        public void SetAppliedEffectNames(List<string> names)
        {
            _appliedEffectNames = names ?? new List<string>();
            _appliedEffects = new List<GameplayEffectDefinition>();
            for (int i = 0; i < _appliedEffectNames.Count; i++) _appliedEffects.Add(null);
        }

        /// <summary>
        /// Binds every applied effect that is named but not assigned through <paramref name="lookup"/>. Returns the
        /// names it could not resolve, in order; such an entry stays unassigned.
        /// </summary>
        public List<string> BindAppliedEffects(System.Func<string, GameplayEffectDefinition> lookup)
        {
            var unresolved = new List<string>();
            for (int i = 0; i < _appliedEffectNames.Count; i++)
            {
                string name = _appliedEffectNames[i];
                if (string.IsNullOrEmpty(name)) continue;
                while (_appliedEffects.Count <= i) _appliedEffects.Add(null);
                if (_appliedEffects[i] != null) continue;
                _appliedEffects[i] = lookup?.Invoke(name);
                if (_appliedEffects[i] == null) unresolved.Add(name);
            }
            return unresolved;
        }

        /// <summary>Sets the Box shape fields (§17.4).</summary>
        public void SetBox(Vector3 halfExtents, Quaternion orientation)
        {
            _halfExtents = halfExtents;
            _orientation = orientation;
        }

        /// <summary>Sets the Capsule end points, as offsets from the region's Origin (§17.4).</summary>
        public void SetCapsule(Vector3 p0, Vector3 p1)
        {
            _p0 = p0;
            _p1 = p1;
        }

        /// <summary>Sets the region's §17.2 filter; only RequireTags and ExcludeTags apply to a region (§17.4).</summary>
        public void SetFilter(List<string> requireTags, List<string> excludeTags)
        {
            _requireTags = requireTags ?? new List<string>();
            _excludeTags = excludeTags ?? new List<string>();
        }
    }
}
