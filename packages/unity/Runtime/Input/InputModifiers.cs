using System;
using System.Collections.Generic;
using UnityEngine;

namespace Jbltx.Ugas.Input
{
    /// <summary>The processing step a modifier performs on an input value (SPEC §11.6).</summary>
    public enum InputModifierType
    {
        DeadZone = 0,
        Sensitivity = 1,
        AxisInvert = 2,
        ResponseCurve = 3,
        Clamp = 4,
        Normalize = 5,
        TriggerThreshold = 6,
        AxisScale = 7,
        AxisSwizzle = 8,
        RadialScaling = 9,

        /// <summary>Engine-specific step, run by the calculator registered for <see cref="InputModifierDefinition.CalculatorClass"/>.</summary>
        Custom = 10,
    }

    /// <summary>DeadZone shape: per-axis, or on the vector's magnitude (SPEC §11.6).</summary>
    public enum DeadZoneShape
    {
        Axial = 0,
        Radial = 1,
    }

    /// <summary>Response-curve shape (SPEC §11.6).</summary>
    public enum ResponseCurveType
    {
        Linear = 0,
        Exponential = 1,
        SCurve = 2,

        /// <summary>Piecewise-linear through <see cref="InputModifierDefinition.CurvePoints"/>.</summary>
        Custom = 3,
    }

    /// <summary>
    /// A single reusable input-processing step (SPEC §11.6), authored as data. Only the fields relevant
    /// to <see cref="Type"/> are read. Applied to an input value (Axis1D uses X; Axis2D uses X,Y; Axis3D
    /// uses X,Y,Z; a digital value is 0/1 on X) by <see cref="InputModifiers"/>.
    /// </summary>
    [Serializable]
    public struct InputModifierDefinition
    {
        [Tooltip("The modifier's Name, by which mappings reference it (§11.6).")]
        public string Name;

        public InputModifierType Type;

        [Tooltip("Whether the player's settings screen should expose this modifier's params (§11.6).")]
        public bool UserConfigurable;

        [Header("DeadZone")]
        public float InnerThreshold;
        public float OuterThreshold;
        public DeadZoneShape DeadZoneShape;

        [Header("Sensitivity")]
        public float Multiplier;
        [Tooltip("When set, X and Y are scaled by MultiplierX and MultiplierY instead of Multiplier.")]
        public bool PerAxisMultiplier;
        public float MultiplierX;
        public float MultiplierY;

        [Header("AxisScale")]
        public float ScaleX;
        public float ScaleY;
        public float ScaleZ;

        [Header("AxisSwizzle")]
        [Tooltip("Axis order of the output, e.g. YXZ swaps X and Y.")]
        public string SwizzleOrder;

        [Header("RadialScaling")]
        public float MaxRadius;

        [Header("Custom")]
        public string CalculatorClass;

        [Header("AxisInvert")]
        public bool InvertX;
        public bool InvertY;
        public bool InvertZ;

        [Header("ResponseCurve")]
        public ResponseCurveType CurveType;
        public float Exponent;
        [Tooltip("Custom curve: (In, Out) points on |value|, in increasing In order.")]
        public List<Vector2> CurvePoints;

        [Header("Clamp")]
        public float Min;
        public float Max;

        [Header("TriggerThreshold")]
        public float PressThreshold;
    }

    /// <summary>
    /// The §11.6 modifier pipeline: pure, deterministic transforms applied to raw input values as they
    /// flow toward an action. <see cref="Process"/> runs a list of modifiers in order — the output of
    /// each feeds the next — matching the spec's ordered pipeline (e.g. DeadZone → RadialScaling for a
    /// stick, or Sensitivity for mouse look).
    /// </summary>
    public static class InputModifiers
    {
        private static readonly Dictionary<string, Func<Vector3, Vector3>> _custom = new Dictionary<string, Func<Vector3, Vector3>>();

        /// <summary>
        /// Registers the engine code that runs a <see cref="InputModifierType.Custom"/> modifier whose
        /// <c>CalculatorClass</c> is <paramref name="calculatorClass"/> (§11.6). Null unregisters it.
        /// A Custom modifier with no registered calculator passes its value through unchanged.
        /// </summary>
        public static void RegisterCustom(string calculatorClass, Func<Vector3, Vector3> calculator)
        {
            if (string.IsNullOrEmpty(calculatorClass)) return;
            if (calculator == null) _custom.Remove(calculatorClass);
            else _custom[calculatorClass] = calculator;
        }

        /// <summary>Applies each modifier in order to <paramref name="value"/> and returns the result.</summary>
        public static Vector3 Process(IReadOnlyList<InputModifierDefinition> pipeline, Vector3 value)
            => Process(pipeline, value, false);

        /// <summary>
        /// Applies each modifier in order. With <paramref name="oneComponent"/> (a Digital or Axis1D binding), the
        /// value lives on X and Y/Z stay zero after every step (spec main §11.6 One-Component Values: e.g. an
        /// AxisSwizzle not starting with X gives 0).
        /// </summary>
        public static Vector3 Process(IReadOnlyList<InputModifierDefinition> pipeline, Vector3 value, bool oneComponent)
        {
            if (pipeline == null) return value;
            if (oneComponent) value = new Vector3(value.x, 0f, 0f);
            for (int i = 0; i < pipeline.Count; i++)
            {
                // One-component Sensitivity uses Multiplier, never MultiplierX (§11.6 One-Component Values).
                value = oneComponent && pipeline[i].Type == InputModifierType.Sensitivity
                    ? new Vector3(value.x * pipeline[i].Multiplier, 0f, 0f)
                    : Apply(pipeline[i], value);
                if (oneComponent) value = new Vector3(value.x, 0f, 0f);
            }
            return value;
        }

        /// <summary>Applies one modifier to a value.</summary>
        public static Vector3 Apply(in InputModifierDefinition m, Vector3 value)
        {
            switch (m.Type)
            {
                case InputModifierType.DeadZone:
                    return m.DeadZoneShape == DeadZoneShape.Radial ? RadialDeadZone(value, m.InnerThreshold, m.OuterThreshold)
                                                                   : AxialDeadZone(value, m.InnerThreshold, m.OuterThreshold);

                case InputModifierType.Sensitivity:
                    // MultiplierX/Y replace Multiplier on X/Y when set (their default is Multiplier).
                    return m.PerAxisMultiplier
                        ? new Vector3(value.x * m.MultiplierX, value.y * m.MultiplierY, value.z * m.Multiplier)
                        : value * m.Multiplier;

                case InputModifierType.AxisScale:
                    return new Vector3(value.x * m.ScaleX, value.y * m.ScaleY, value.z * m.ScaleZ);

                case InputModifierType.AxisSwizzle:
                    return Swizzle(value, m.SwizzleOrder);

                case InputModifierType.RadialScaling:
                {
                    // The schema puts no lower bound on MaxRadius: an authored 0 caps to zero, negatives clamp to 0.
                    float max = Mathf.Max(0f, m.MaxRadius);
                    float mag = value.magnitude;
                    return mag > max ? (max > 0f ? value * (max / mag) : Vector3.zero) : value;
                }

                case InputModifierType.Custom:
                    return m.CalculatorClass != null && _custom.TryGetValue(m.CalculatorClass, out var calc) ? calc(value) : value;

                case InputModifierType.AxisInvert:
                    return new Vector3(m.InvertX ? -value.x : value.x, m.InvertY ? -value.y : value.y, m.InvertZ ? -value.z : value.z);

                case InputModifierType.ResponseCurve:
                    return new Vector3(Curve(value.x, m), Curve(value.y, m), Curve(value.z, m));

                case InputModifierType.Clamp:
                    return new Vector3(Mathf.Clamp(value.x, m.Min, m.Max), Mathf.Clamp(value.y, m.Min, m.Max), Mathf.Clamp(value.z, m.Min, m.Max));

                case InputModifierType.Normalize:
                    return value.sqrMagnitude > 1e-8f ? value.normalized : value;

                case InputModifierType.TriggerThreshold:
                    return value.magnitude > m.PressThreshold ? new Vector3(1f, 0f, 0f) : Vector3.zero;

                default:
                    return value;
            }
        }

        // Per-axis dead zone: |a| below inner → 0, above outer → ±1, remapped linearly between.
        private static Vector3 AxialDeadZone(Vector3 v, float inner, float outer)
            => new Vector3(DeadZone1D(v.x, inner, outer), DeadZone1D(v.y, inner, outer), DeadZone1D(v.z, inner, outer));

        // Radial dead zone on the vector's magnitude, preserving direction.
        private static Vector3 RadialDeadZone(Vector3 v, float inner, float outer)
        {
            float mag = v.magnitude;
            if (mag <= 1e-8f) return Vector3.zero;
            float scaled = DeadZone1D(mag, inner, outer);
            return v * (scaled / mag);
        }

        private static float DeadZone1D(float value, float inner, float outer)
        {
            float sign = Mathf.Sign(value);
            float a = Mathf.Abs(value);
            if (a <= inner) return 0f;
            if (a >= outer) return sign;
            float range = Mathf.Max(outer - inner, 1e-6f);
            return sign * ((a - inner) / range);
        }

        // Output axis i takes the input axis named by order[i] (e.g. "YXZ" swaps X and Y); axes not named are zero.
        private static Vector3 Swizzle(Vector3 v, string order)
        {
            if (string.IsNullOrEmpty(order)) return v;
            var r = Vector3.zero;
            for (int i = 0; i < 3 && i < order.Length; i++)
            {
                int src = order[i] - 'X';
                if (src >= 0 && src < 3) r[i] = v[src];
            }
            return r;
        }

        private static float Curve(float x, in InputModifierDefinition m)
        {
            float sign = Mathf.Sign(x);
            float a = Mathf.Abs(x);
            switch (m.CurveType)
            {
                case ResponseCurveType.Exponential:
                    // The schema puts no bound on Exponent: honour it as authored; zero input stays zero.
                    return a > 0f ? sign * Mathf.Pow(a, m.Exponent) : 0f;
                case ResponseCurveType.Custom:
                    return sign * Piecewise(a, m.CurvePoints);
                case ResponseCurveType.SCurve:
                    return sign * (a * a * (3f - 2f * a)); // smoothstep on |x|
                default:
                    return x; // Linear
            }
        }

        // Linear interpolation through the points; flat beyond the first and last; identity without points.
        private static float Piecewise(float a, List<Vector2> pts)
        {
            if (pts == null || pts.Count == 0) return a;
            if (a <= pts[0].x) return pts[0].y;
            for (int i = 1; i < pts.Count; i++)
            {
                if (a > pts[i].x) continue;
                var p0 = pts[i - 1];
                var p1 = pts[i];
                float span = p1.x - p0.x;
                return span <= 1e-6f ? p1.y : Mathf.Lerp(p0.y, p1.y, (a - p0.x) / span);
            }
            return pts[pts.Count - 1].y;
        }
    }
}
