using System;
using System.Collections.Generic;
using System.Globalization;
using UnityEngine;

namespace Jbltx.Ugas.Definitions
{
    /// <summary>One point of a <see cref="CurveDefinition"/>: the curve's output <see cref="Out"/> at input <see cref="In"/>.</summary>
    [Serializable]
    public struct CurvePoint
    {
        public float In;
        public float Out;

        public CurvePoint(float input, float output) { In = input; Out = output; }
    }

    /// <summary>
    /// A named curve (SPEC §9.4.2, the <c>curve</c> entity): points in strictly ascending <c>In</c>, read by a
    /// ScalableFloat magnitude whose <c>Curve</c> names it. Imported from a spec <c>curve</c> file by the editor
    /// importer; registered on a controller as a data set with <c>UgasController.RegisterCurves</c>, which
    /// refuses a curve that <see cref="Validate"/> rejects and every curve of a repeated name.
    /// </summary>
    [CreateAssetMenu(menuName = "UGAS/Curve", fileName = "Curve")]
    public sealed class CurveDefinition : ScriptableObject
    {
        [SerializeField] private string _curveName;
        [SerializeField] private List<CurvePoint> _points = new List<CurvePoint>();
        [SerializeField] private string _displayName;
        [SerializeField, TextArea] private string _description;

        /// <summary>The curve's unique name within its data set.</summary>
        public string CurveName => _curveName;
        public IReadOnlyList<CurvePoint> Points => _points;
        public string DisplayName => _displayName;
        public string Description => _description;

        /// <summary>Replaces the curve's data (used by the editor importer and by code-built data sets).</summary>
        public void Populate(string curveName, IEnumerable<CurvePoint> points, string displayName = null, string description = null)
        {
            _curveName = curveName;
            _points = points != null ? new List<CurvePoint>(points) : new List<CurvePoint>();
            _displayName = displayName;
            _description = description;
        }

        /// <summary>
        /// Why the curve must be refused (§9.4.2), or null when it is well formed: a non-empty Name, at least one
        /// point, finite values, and points in strictly ascending <c>In</c>. A repeated Name is a property of the
        /// data set and is checked by <c>UgasController.RegisterCurves</c>.
        /// </summary>
        /// <summary>
        /// §9.4.2 refusal rules for a data set: one reason per curve of <paramref name="dataSet"/>, in order, or
        /// null where the curve is accepted. A curve is refused when <see cref="Validate"/> rejects it, and every
        /// curve of a Name repeated in the data set is refused, whether or not its points are valid.
        /// </summary>
        public static List<string> RefusalReasons(IReadOnlyList<CurveDefinition> dataSet)
        {
            var counts = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var c in dataSet)
                if (c != null && !string.IsNullOrEmpty(c.CurveName))
                    counts[c.CurveName] = counts.TryGetValue(c.CurveName, out int n) ? n + 1 : 1;
            var reasons = new List<string>(dataSet.Count);
            foreach (var c in dataSet)
            {
                string reason = c == null ? null : c.Validate();
                if (reason == null && c != null && !string.IsNullOrEmpty(c.CurveName) && counts[c.CurveName] > 1)
                    reason = $"curve name '{c.CurveName}' is repeated in the data set; every curve of that name is refused";
                reasons.Add(reason);
            }
            return reasons;
        }

        public string Validate()
        {
            if (string.IsNullOrEmpty(_curveName)) return "the curve has no Name";
            if (_points == null || _points.Count == 0) return $"curve '{_curveName}' has no Points";
            for (int i = 0; i < _points.Count; i++)
            {
                var p = _points[i];
                if (float.IsNaN(p.In) || float.IsInfinity(p.In) || float.IsNaN(p.Out) || float.IsInfinity(p.Out))
                    return $"curve '{_curveName}' point {i} is not a finite number";
                if (i > 0 && !(p.In > _points[i - 1].In))
                    return $"curve '{_curveName}' points are not in strictly ascending In (point {i} has In "
                        + $"{p.In.ToString(CultureInfo.InvariantCulture)} after {_points[i - 1].In.ToString(CultureInfo.InvariantCulture)})";
            }
            return null;
        }

        /// <summary>
        /// <c>Curve(x)</c> (§9.4.2): the first point's Out at or below the first In, the last point's Out at or above
        /// the last In, linear between neighbouring points. Assumes a curve <see cref="Validate"/> accepts.
        /// </summary>
        public float Evaluate(float x) => Evaluate(_points, x);

        internal static float Evaluate(IReadOnlyList<CurvePoint> pts, float x)
        {
            if (x <= pts[0].In) return pts[0].Out;
            for (int i = 1; i < pts.Count; i++)
                if (x <= pts[i].In)
                {
                    var a = pts[i - 1]; var b = pts[i];
                    // In double: with finite float points the differences cannot overflow, and the result lies
                    // between Out0 and Out1, so it converts back to a finite float (§9.4.2 rule 5).
                    // Exact at the knot, and interpolated from the nearer endpoint so neither endpoint's Out is
                    // lost to rounding when the two Outs differ greatly in magnitude.
                    if (x == b.In) return b.Out;
                    // Each endpoint's weight is computed from its own distance to x, so 1 - t never loses it.
                    double span = (double)b.In - a.In;
                    double dLow = (double)x - a.In, dHigh = (double)b.In - x;
                    double d = (double)b.Out - a.Out;
                    return dLow <= dHigh ? (float)(a.Out + d * (dLow / span)) : (float)(b.Out - d * (dHigh / span));
                }
            return pts[pts.Count - 1].Out;
        }
    }
}
