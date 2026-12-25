using System;
using System.Collections.Generic;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>Where an activation attempt is in its §8.8 life.</summary>
    public enum ActivationPhase
    {
        /// <summary>PendingConfirmation: waiting for the validation result; nothing committed.</summary>
        Pending,
        /// <summary>Committed; the activation has not ended.</summary>
        Active,
        /// <summary>No longer live: rejected, cancelled, or an accepted activation that ended.</summary>
        Ended
    }

    /// <summary>The terminal outcome of an activation request (§8.8.2). Set exactly once.</summary>
    public enum ActivationOutcome
    {
        Accepted,
        Rejected,
        Cancelled
    }

    /// <summary>What <see cref="UgasController.OnActivationAttempt"/> reports.</summary>
    public enum ActivationEvent
    {
        /// <summary>Entered PendingConfirmation.</summary>
        Pending,
        /// <summary>Failed at start, by result, by recheck, by commit failure, or by deadline.</summary>
        Rejected,
        /// <summary>Committed.</summary>
        Accepted,
        /// <summary>Cancelled or retired while pending.</summary>
        Cancelled,
        /// <summary>An accepted activation ended (cancellation, ungrant, or its tasks completed).</summary>
        Ended
    }

    /// <summary>Why <see cref="UgasController.BeginActivation"/> refused a request.</summary>
    public enum ActivationError
    {
        InvalidTimeout,
        IdentityReused,
        BudgetExhausted
    }

    /// <summary>Thrown by <see cref="UgasController.BeginActivation"/>; the controller is left unchanged.</summary>
    public sealed class UgasActivationException : UgasException
    {
        public ActivationError Error { get; }

        public UgasActivationException(ActivationError error) : base(Describe(error)) { Error = error; }

        private static string Describe(ActivationError error)
        {
            switch (error)
            {
                case ActivationError.InvalidTimeout: return "invalid timeout";
                case ActivationError.IdentityReused: return "request identity reused with different payload";
                default: return "request budget exhausted";
            }
        }
    }

    /// <summary>
    /// One activation request under an immutable attempt ID (§8.8.1), distinct from the ability's grant.
    /// The controller owns it; callers only read it.
    /// </summary>
    public sealed class ActivationAttempt
    {
        private readonly Dictionary<string, float> _setByCaller;
        // The handle the request named: payload identity, kept when a restore moves the grant to a new handle (Handle).
        private readonly AbilitySpecHandle _requestedHandle;

        internal ActivationAttempt(string id, string abilityName, AbilitySpecHandle handle, bool byHandle, double timeoutMs,
            double deadline, int startOrder, IReadOnlyDictionary<string, float> setByCaller)
        {
            Id = id;
            AbilityName = abilityName;
            Handle = handle;
            _requestedHandle = handle;
            RequestedByHandle = byHandle;
            TimeoutMs = timeoutMs;
            Deadline = deadline;
            StartOrder = startOrder;
            if (setByCaller != null && setByCaller.Count > 0)
            {
                _setByCaller = new Dictionary<string, float>(StringComparer.Ordinal);
                foreach (var kv in setByCaller) _setByCaller[kv.Key] = kv.Value;
            }
        }

        public string Id { get; }
        /// <summary>The ability the request named, or the name of the grant it named by handle (null if unknown).</summary>
        public string AbilityName { get; }

        /// <summary>
        /// The grant this attempt is for (§8.8.1: a request names the grant by its handle). For a request by ability
        /// name, the grant that admitted it; invalid when none did.
        /// </summary>
        public AbilitySpecHandle Handle { get; internal set; }

        /// <summary>True when the request named a grant handle rather than an ability name.</summary>
        public bool RequestedByHandle { get; }
        /// <summary>The resolved timeout (default applied); part of the payload.</summary>
        public double TimeoutMs { get; }
        /// <summary>Monotonic milliseconds at which the attempt fails if still pending.</summary>
        public double Deadline { get; }
        /// <summary>Position among the controller's known attempts.</summary>
        public int StartOrder { get; internal set; }
        public ActivationPhase Phase { get; internal set; } = ActivationPhase.Pending;
        /// <summary>Null while pending.</summary>
        public ActivationOutcome? Outcome { get; internal set; }
        /// <summary>The SetByCaller values the request carries (null when none).</summary>
        public IReadOnlyDictionary<string, float> SetByCaller => _setByCaller;

        /// <summary>The granted ability this attempt drives while pending or active.</summary>
        internal GameplayAbility Ability { get; set; }

        /// <summary>Set when a cancel arrives while the attempt is still committing; honoured once it is Active.</summary>
        internal bool CancelRequested { get; set; }

        /// <summary>Payload identity after defaults are applied: grant handle or ability name, resolved timeout, SetByCaller values.</summary>
        internal bool SamePayload(bool byHandle, string abilityName, AbilitySpecHandle handle, double timeoutMs,
            IReadOnlyDictionary<string, float> setByCaller)
        {
            if (byHandle != RequestedByHandle || TimeoutMs != timeoutMs) return false;
            if (byHandle ? handle != _requestedHandle : !string.Equals(AbilityName, abilityName, StringComparison.Ordinal)) return false;
            int count = setByCaller?.Count ?? 0;
            if ((_setByCaller?.Count ?? 0) != count) return false;
            if (count == 0) return true;
            foreach (var kv in setByCaller)
                if (!_setByCaller.TryGetValue(kv.Key, out var v) || v != kv.Value) return false;
            return true;
        }
    }
}
