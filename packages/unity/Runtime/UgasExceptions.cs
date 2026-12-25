using System;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>Base type for exceptions raised by the UGAS runtime.</summary>
    public class UgasException : Exception
    {
        public UgasException(string message) : base(message) { }
    }

    /// <summary>Thrown when an attribute set's declared dependencies are not satisfied (SPEC §6).</summary>
    public sealed class UgasDependencyException : UgasException
    {
        public UgasDependencyException(string message) : base(message) { }
    }

    /// <summary>
    /// Thrown when a load of a snapshot is refused (SPEC §14.4.1). <see cref="Reason"/> is the §14.4.1 reason
    /// (<c>malformed</c>, <c>content-mismatch</c>, ...). A refused load changes nothing.
    /// </summary>
    public sealed class SnapshotRefusedException : UgasException
    {
        public string Reason { get; }

        public SnapshotRefusedException(string reason, string message) : base(message) { Reason = reason; }
    }
}
