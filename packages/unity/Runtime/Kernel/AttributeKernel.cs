using System;

namespace Jbltx.Ugas.Kernel
{
    /// <summary>
    /// The shared, hot-path aggregation kernel implementing the SPEC §5 modifier pipeline. These are
    /// pure, allocation-free, UnityEngine-free static methods over blittable
    /// <see cref="ModifierSample"/> values, so the <i>same</i> code is called by both the managed
    /// MonoBehaviour runtime and the Burst-compiled DOTS jobs. This is a shared kernel, not a
    /// portability layer.
    /// </summary>
    /// <remarks>
    /// Pipeline (identical to the value that yields the spec's worked example WeaponDamage = 18.0):
    /// <code>
    /// V = clamp( ( base + Σ Add ) × Π_channels( 1 + Σ (f − 1) ) + Σ AddPost , min, max )
    /// </code>
    /// Each <c>Multiply</c> magnitude f is a factor (1.25 = +25%, 1 = no change, 0 = zero); a channel of one
    /// modifier, and a modifier with no channel, contributes f.
    /// <code>
    /// </code>
    /// with an Override (highest Priority, then highest Sequence) replacing the result before
    /// clamping. The method is Burst-compatible: it takes <see cref="ReadOnlySpan{T}"/> inputs and a
    /// caller-provided <see cref="Span{T}"/> scratch buffer for per-channel sums, so it never
    /// allocates.
    /// </remarks>
    public static class AttributeKernel
    {
        /// <summary>
        /// Aggregates <paramref name="modifiers"/> over <paramref name="baseValue"/>.
        /// </summary>
        /// <param name="baseValue">The attribute's permanent base value.</param>
        /// <param name="modifiers">Resolved modifiers targeting this attribute (already filtered).</param>
        /// <param name="channelScratch">
        /// Scratch buffer for per-channel multiply factors. Its length defines how many distinct named
        /// channels are addressable; a modifier's <see cref="ModifierSample.ChannelId"/> indexes into
        /// it. Pass <c>default</c> (empty) if no named channels are used. The buffer is fully
        /// overwritten; callers may reuse one buffer across attributes.
        /// </param>
        /// <param name="hasMin">Whether <paramref name="min"/> applies.</param>
        /// <param name="min">Lower clamp bound.</param>
        /// <param name="hasMax">Whether <paramref name="max"/> applies.</param>
        /// <param name="max">Upper clamp bound.</param>
        public static float Aggregate(
            float baseValue,
            ReadOnlySpan<ModifierSample> modifiers,
            Span<float> channelScratch,
            bool hasMin = false, float min = 0f,
            bool hasMax = false, float max = 0f)
        {
            float flatAdd = 0f;
            float flatAddPost = 0f;

            // Each slot holds its channel's factor, NaN while no modifier is in the channel. The first modifier
            // sets the factor to its magnitude, so a channel of one modifier is that modifier's factor exactly
            // (§5.3); each further one adds its bonus (magnitude − 1), which gives 1 + Σ(f − 1).
            for (int i = 0; i < channelScratch.Length; i++) channelScratch[i] = float.NaN;

            // Product of implicit singleton multiply factors (unchanneled multiplies).
            float standaloneProduct = 1f;
            bool anyChannelUsed = false;

            bool hasOverride = false;
            float overrideValue = 0f;
            int overridePriority = int.MinValue;
            long overrideSequence = long.MinValue;

            for (int i = 0; i < modifiers.Length; i++)
            {
                ModifierSample m = modifiers[i];
                switch (m.Op)
                {
                    case ModifierOp.Add:
                        flatAdd += m.Magnitude;
                        break;

                    case ModifierOp.AddPost:
                        flatAddPost += m.Magnitude;
                        break;

                    case ModifierOp.Multiply:
                        if (m.ChannelId < 0 || m.ChannelId >= channelScratch.Length)
                        {
                            // Implicit singleton channel: its factor is its magnitude (§5.3).
                            standaloneProduct *= m.Magnitude;
                        }
                        else
                        {
                            float factor = channelScratch[m.ChannelId];
                            channelScratch[m.ChannelId] = float.IsNaN(factor) ? m.Magnitude : factor + (m.Magnitude - 1f);
                            anyChannelUsed = true;
                        }
                        break;

                    case ModifierOp.Override:
                        if (!hasOverride
                            || m.Priority > overridePriority
                            || (m.Priority == overridePriority && m.Sequence >= overrideSequence))
                        {
                            hasOverride = true;
                            overrideValue = m.Magnitude;
                            overridePriority = m.Priority;
                            overrideSequence = m.Sequence;
                        }
                        break;
                }
            }

            float value = baseValue + flatAdd;

            if (anyChannelUsed)
            {
                for (int c = 0; c < channelScratch.Length; c++)
                {
                    float factor = channelScratch[c];
                    if (!float.IsNaN(factor)) value *= factor;
                }
            }

            value *= standaloneProduct;
            value += flatAddPost;

            if (hasOverride) value = overrideValue;

            return Clamp(value, hasMin, min, hasMax, max);
        }

        /// <summary>
        /// Clamps <paramref name="value"/> to its resolved bounds (SPEC §5.4): <c>max(Min, min(Max, value))</c>.
        /// Max applies first, so when a resolved Min exceeds a resolved Max, Min wins.
        /// </summary>
        public static float Clamp(float value, bool hasMin, float min, bool hasMax, float max)
        {
            if (hasMax && value > max) value = max;
            if (hasMin && value < min) value = min;
            return value;
        }
    }
}
