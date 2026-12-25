using System;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>
    /// Identifies one grant of an ability on a controller (SPEC §4.5, §8.1 <c>AbilitySpec.Handle</c>).
    /// Handles come from the controller's grant sequence: they increase in grant order and are never
    /// reissued, so a stale handle never names a later grant. The exception is a restore (§14.4): it puts
    /// the controller back on its save's timeline, so handles issued after the capture are dropped and may
    /// be issued again. Two grants of the same ability are two
    /// grants with two handles. The default value is invalid.
    /// </summary>
    [Serializable]
    public readonly struct AbilitySpecHandle : IEquatable<AbilitySpecHandle>, IComparable<AbilitySpecHandle>
    {
        /// <summary>The handle that names no grant.</summary>
        public static readonly AbilitySpecHandle Invalid = default;

        /// <summary>Position in the controller's grant sequence, from 1; 0 is invalid.</summary>
        public ulong Value { get; }

        internal AbilitySpecHandle(ulong value) { Value = value; }

        public bool IsValid => Value != 0;

        public bool Equals(AbilitySpecHandle other) => Value == other.Value;
        public override bool Equals(object obj) => obj is AbilitySpecHandle h && Equals(h);
        public override int GetHashCode() => Value.GetHashCode();
        public int CompareTo(AbilitySpecHandle other) => Value.CompareTo(other.Value);
        public static bool operator ==(AbilitySpecHandle a, AbilitySpecHandle b) => a.Value == b.Value;
        public static bool operator !=(AbilitySpecHandle a, AbilitySpecHandle b) => a.Value != b.Value;
        public override string ToString() => IsValid ? $"AbilitySpecHandle({Value})" : "AbilitySpecHandle(Invalid)";
    }
}
