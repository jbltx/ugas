namespace Jbltx.Ugas.Abilities
{
    /// <summary>
    /// The gameplay-ability lifecycle states (SPEC §8). Legal transitions:
    /// <list type="number">
    /// <item><see cref="NotGranted"/> → <see cref="Granted"/> (GrantAbility)</item>
    /// <item><see cref="Granted"/> → <see cref="Activating"/> (TryActivate)</item>
    /// <item><see cref="Activating"/> → <see cref="Granted"/> (activation fails validation)</item>
    /// <item><see cref="Activating"/> → <see cref="Active"/> (Commit)</item>
    /// <item><see cref="Active"/> → <see cref="Ending"/> (End or Cancel)</item>
    /// <item><see cref="Ending"/> → <see cref="Granted"/> (ability ends; re-activatable)</item>
    /// <item><see cref="Granted"/> → <see cref="PendingConfirmation"/> (BeginActivation passes the synchronous checks, §8.8.1)</item>
    /// <item><see cref="PendingConfirmation"/> → <see cref="Active"/> (ResolveActivation succeeds, rechecks and commits)</item>
    /// <item><see cref="PendingConfirmation"/> → <see cref="Granted"/> (rejection, deadline, failed recheck or commit, cancel, §8.8.2)</item>
    /// <item>any → <see cref="NotGranted"/> (UngrantAbility; retires pending attempts and ends an active one)</item>
    /// </list>
    /// </summary>
    public enum AbilityState
    {
        /// <summary>Not granted to any controller.</summary>
        NotGranted,

        /// <summary>Granted and inactive; eligible for activation.</summary>
        Granted,

        /// <summary>Activation requested; validating requirements (point before commit).</summary>
        Activating,

        /// <summary>Committed and executing.</summary>
        Active,

        /// <summary>Ending or being cancelled; cleaning up before returning to Granted.</summary>
        Ending,

        /// <summary>
        /// Waiting for an asynchronous validation result (§8.8.1). Nothing is committed: no cost, no
        /// cooldown, no ActivationOwnedTags, no tasks. Not active, but it blocks another activation.
        /// </summary>
        PendingConfirmation
    }
}
