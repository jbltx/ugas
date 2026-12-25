using System.Collections.Generic;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>
    /// The result of an area application (SPEC §4.5 <c>ApplyGameplayEffectInArea</c>, §17.3): whether it was made and,
    /// when it was, its targets in order, each with the instance its application returned (null when that application
    /// failed or left no instance, as an Instant one does).
    /// </summary>
    public readonly struct AreaApplicationResult
    {
        /// <summary>False when the area application was not made: it changed nothing, and <see cref="Targets"/> is empty.</summary>
        public bool Made { get; }

        /// <summary>The targets in the order of §17.3 rule 5, each with what its application returned.</summary>
        public IReadOnlyList<(UgasController Target, ActiveGameplayEffect Instance)> Targets { get; }

        internal AreaApplicationResult(bool made, IReadOnlyList<(UgasController, ActiveGameplayEffect)> targets)
        {
            Made = made;
            Targets = targets ?? System.Array.Empty<(UgasController, ActiveGameplayEffect)>();
        }

        /// <summary>An area application that was not made.</summary>
        public static AreaApplicationResult NotMade => new AreaApplicationResult(false, null);
    }
}
