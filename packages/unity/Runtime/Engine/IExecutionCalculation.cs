using Jbltx.Ugas.Prediction;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>
    /// The stateful/branching math seam for effects (SPEC §9.6): an <c>ExecCalc_*</c> that reads source
    /// and target attributes and applies a computed result, for logic a static modifier can't express —
    /// damage mitigation, conditional bonuses, random rolls. Registered by name on a controller and
    /// invoked when an effect that names it executes.
    /// </summary>
    public interface IExecutionCalculation
    {
        /// <summary>§9.5 <c>SourceCaptureDefinitions</c>: the attributes this calculation captures from the source.</summary>
        System.Collections.Generic.IReadOnlyList<AttributeCapture> SourceCaptureDefinitions => System.Array.Empty<AttributeCapture>();

        /// <summary>§9.5 <c>TargetCaptureDefinitions</c>: the attributes this calculation captures from the target.</summary>
        System.Collections.Generic.IReadOnlyList<AttributeCapture> TargetCaptureDefinitions => System.Array.Empty<AttributeCapture>();

        /// <summary>Runs the calculation against <paramref name="context"/>, applying its result to the target.</summary>
        void Execute(ExecutionContext context);
    }

    /// <summary>§9.5 <c>CaptureTime</c>: when a capture reads its attribute.</summary>
    public enum CaptureTime
    {
        /// <summary>Read once, when the effect is applied (again on a <c>RunInMerge</c> merge), and kept with the instance.</summary>
        OnApplication,
        /// <summary>Read each time the effect executes.</summary>
        OnExecution,
    }

    /// <summary>§9.5 <c>AttributeCapture</c>: one attribute an Execution Calculation captures, and when.</summary>
    [System.Serializable]
    public struct AttributeCapture
    {
        /// <summary>The captured attribute's name.</summary>
        public string Attribute;

        /// <summary>When the attribute is read.</summary>
        public CaptureTime CaptureTime;

        public AttributeCapture(string attribute, CaptureTime captureTime)
        {
            Attribute = attribute;
            CaptureTime = captureTime;
        }
    }

    /// <summary>
    /// The inputs an <see cref="IExecutionCalculation"/> reads and the surface it writes through (SPEC
    /// §9.6/§9.9). Carries the source (instigator) and target runtimes, the effect level, and the
    /// deterministic <see cref="Rng"/> (§9/§13.8.1) — draws advance its monotonic index within this
    /// execution, so a predicted calc and its server replay agree.
    /// </summary>
    public sealed class ExecutionContext
    {
        /// <summary>The effect's source/instigator (may be null for a self-applied effect).</summary>
        public IUgasRuntime Source;

        /// <summary>The controller the effect is applied to.</summary>
        public IUgasRuntime Target;

        /// <summary>The effect level.</summary>
        public int Level = 1;

        /// <summary>
        /// <c>context.RNG</c> (§9.5): the effect stream of the application being executed. An Instant application's
        /// stream lives for its one execution; a durational instance's stream is continued by each of its executions,
        /// so the words drawn here are taken back onto the instance when <c>Execute</c> returns.
        /// </summary>
        public UgasRandom Rng;

        // §9.5 "Order of the writes": while the runtime executes an effect, the results are collected here and written
        // after the effect's Modifiers, in one Base Value write. Null: written at once (a context built by other code).
        internal System.Collections.Generic.List<(string Attribute, Jbltx.Ugas.Kernel.ModifierOp Operation, float Magnitude)> Results;

        /// <summary>Per-application SetByCaller magnitudes (§9.4.2), keyed by DataTag; null = none supplied.</summary>
        public System.Collections.Generic.IReadOnlyDictionary<string, float> SetByCaller;

        /// <summary>Reads a SetByCaller value by <paramref name="tag"/>, or <paramref name="fallback"/> if not supplied.</summary>
        public float GetSetByCaller(string tag, float fallback = 0f) =>
            SetByCaller != null && tag != null && SetByCaller.TryGetValue(tag, out var v) ? v : fallback;

        // §9.5: the values of the calculation's OnApplication captures, taken when the effect was applied. Null: none.
        internal System.Collections.Generic.IReadOnlyDictionary<string, float> SourceApplicationCaptures, TargetApplicationCaptures;

        /// <summary>
        /// A source attribute: the value captured at application for an <c>OnApplication</c> source capture (§9.5),
        /// otherwise its Current Value now (0 if no source / absent).
        /// </summary>
        public float SourceAttribute(string name) =>
            SourceApplicationCaptures != null && name != null && SourceApplicationCaptures.TryGetValue(name, out var v) ? v
            : Source != null ? Source.GetCurrentValue(name) : 0f;

        /// <summary>
        /// A target attribute: the value captured at application for an <c>OnApplication</c> target capture (§9.5),
        /// otherwise its Current Value now (0 if absent).
        /// </summary>
        public float TargetAttribute(string name) =>
            TargetApplicationCaptures != null && name != null && TargetApplicationCaptures.TryGetValue(name, out var v) ? v
            : Target != null ? Target.GetCurrentValue(name) : 0f;

        /// <summary>
        /// Returns an <c>Add</c> result: <paramref name="delta"/> is added to a target attribute's Base Value. In an
        /// execution the runtime makes, the results are written after the effect's Modifiers, in the order returned, in
        /// the execution's one Base Value write (§9.5).
        /// </summary>
        public void AddToTarget(string attribute, float delta)
        {
            if (Results != null) Results.Add((attribute, Jbltx.Ugas.Kernel.ModifierOp.Add, delta));
            else Target?.AddToBaseValue(attribute, delta);
        }

        /// <summary>Returns an <c>Override</c> result: a target attribute's Base Value is set (§9.5), as <see cref="AddToTarget"/>.</summary>
        public void SetTarget(string attribute, float value)
        {
            if (Results != null) Results.Add((attribute, Jbltx.Ugas.Kernel.ModifierOp.Override, value));
            else Target?.SetBaseValue(attribute, value);
        }

        /// <summary>Returns a <c>Multiply</c> result: a target attribute's Base Value is multiplied by <c>magnitude</c>, a factor (§9.5).</summary>
        public void MultiplyTarget(string attribute, float magnitude)
        {
            if (Results != null) Results.Add((attribute, Jbltx.Ugas.Kernel.ModifierOp.Multiply, magnitude));
            else Target?.MultiplyBaseValue(attribute, magnitude);
        }
    }
}
