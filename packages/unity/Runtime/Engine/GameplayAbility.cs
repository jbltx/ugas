using System;
using Jbltx.Ugas.Spatial;
using System.Collections.Generic;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Tags;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>
    /// A live gameplay ability and its §8 lifecycle state machine, re-homed onto the Unity-native
    /// runtime. Drives NotGranted → Granted → Activating → Active → Ending → Granted, with
    /// Activating → Granted on validation failure. Activation-tag checks use interned handles
    /// resolved once at grant time. Cost and cooldown are applied as GameplayEffects; the ability's
    /// tasks run as a §10.7 sequence on the effects timeline.
    /// </summary>
    public class GameplayAbility
    {
        public GameplayAbilityDefinition Definition { get; }
        public AbilityState State { get; private set; } = AbilityState.NotGranted;
        public int Level { get; internal set; } = 1;

        /// <summary>The grant this instance is (§4.5, §8.1): set by the controller when it grants it; invalid until then.</summary>
        public AbilitySpecHandle Handle { get; internal set; }

        /// <summary>The Input Action this grant is bound to (§4.6 <c>InputID</c>, §11.9), or null.</summary>
        public string InputID { get; internal set; }

        /// <summary>
        /// The handle of the effect instance that holds this grant (§9.8), or 0 for a grant no instance holds
        /// (configuration or title code). A held grant goes only with its instance: RemoveAbility refuses it.
        /// </summary>
        public int HeldByEffect { get; internal set; }

        protected IUgasRuntime Runtime { get; private set; }

        // Activation-tag handles, resolved once when granted.
        private readonly List<GameplayTag> _activationRequired = new List<GameplayTag>();
        private readonly List<GameplayTag> _activationBlocked = new List<GameplayTag>();
        private readonly List<GameplayTag> _blockedBy = new List<GameplayTag>();
        private readonly List<GameplayTag> _activationOwned = new List<GameplayTag>();
        // §8 inter-ability relationship handles (resolved once when granted). These describe THIS ability
        // and are coordinated across the owner's abilities by the controller (§8.6/§8.7): AbilityTags is
        // this ability's identity; CancelAbilitiesWith names ability-identity tags this cancels on activation;
        // BlockAbilitiesWith names ability-identity tags this blocks from activating while it is active.
        private readonly List<GameplayTag> _abilityTags = new List<GameplayTag>();
        private readonly List<GameplayTag> _cancelAbilitiesWith = new List<GameplayTag>();
        private readonly List<GameplayTag> _blockAbilitiesWith = new List<GameplayTag>();
        // Tags the cooldown effect grants for its duration; their presence means "on cooldown".
        private readonly List<GameplayTag> _cooldownTags = new List<GameplayTag>();
        private readonly List<IAbilityTask> _runningTasks = new List<IAbilityTask>();
        // Index of the task currently pausing the ability; -1 when no sequence is running (§10.2).
        private int _currentTaskIndex = -1;

        /// <summary>
        /// The target data the running activation carries (§4.5 <c>TryActivateAbility(handle, target)</c>), or null.
        /// Its tasks read it as their supplied target (§10.8 target selection rule 1). Cleared when the ability ends.
        /// </summary>
        public UgasController ActivationTarget { get; private set; }

        /// <summary>The ability's currently-instantiated tasks (§10), in declaration order.</summary>
        public IReadOnlyList<IAbilityTask> RunningTasks => _runningTasks;

        /// <summary>This ability's identity tags (§8.7 AbilityTags), resolved at grant time.</summary>
        public IReadOnlyList<GameplayTag> AbilityTags => _abilityTags;

        /// <summary>Ability-identity tags this ability cancels on activation (§8.6/§8.7 CancelAbilitiesWithTags).</summary>
        public IReadOnlyList<GameplayTag> CancelAbilitiesWithTags => _cancelAbilitiesWith;

        /// <summary>Ability-identity tags this ability blocks from activating while it is active (§8.7 BlockAbilitiesWithTags).</summary>
        public IReadOnlyList<GameplayTag> BlockAbilitiesWithTags => _blockAbilitiesWith;

        public GameplayAbility(GameplayAbilityDefinition definition, int level = 1)
        {
            Definition = definition;
            Level = level;
        }

        /// <summary>NotGranted → Granted. Resolves activation-tag handles against the runtime registry.</summary>
        public void Grant(IUgasRuntime runtime)
        {
            if (State != AbilityState.NotGranted) return;
            var registry = runtime.OwnedTags.Registry;
            Resolve(registry, Definition.Tags.ActivationRequiredTags, _activationRequired);
            Resolve(registry, Definition.Tags.ActivationBlockedTags, _activationBlocked);
            Resolve(registry, Definition.Tags.BlockedByTags, _blockedBy);
            Resolve(registry, Definition.Tags.ActivationOwnedTags, _activationOwned);
            Resolve(registry, Definition.Tags.AbilityTags, _abilityTags);
            Resolve(registry, Definition.Tags.CancelAbilitiesWithTags, _cancelAbilitiesWith);
            Resolve(registry, Definition.Tags.BlockAbilitiesWithTags, _blockAbilitiesWith);
            _cooldownTags.Clear();
            if (Definition.Cooldown != null) Resolve(registry, Definition.Cooldown.GrantedTags, _cooldownTags);
            State = AbilityState.Granted;
        }

        /// <summary>True if currently Granted and all §8 requirements are met.</summary>
        public bool CanActivate(IUgasRuntime runtime)
        {
            if (runtime == null || State != AbilityState.Granted) return false;
            return MeetsActivationRequirements(runtime);
        }

        /// <summary>State-independent §8 requirement checks (tags, cost, cooldown).</summary>
        protected bool MeetsActivationRequirements(IUgasRuntime runtime) => MeetsActivationRequirements(runtime, null);

        /// <summary>
        /// §8 requirement checks with per-attempt SetByCaller values for the cost (§8.8 attempts carry their payload).
        /// </summary>
        protected internal bool MeetsActivationRequirements(IUgasRuntime runtime, IReadOnlyDictionary<string, float> setByCaller)
        {
            var tags = runtime.OwnedTags;
            if (_activationRequired.Count > 0 && !tags.HasAll(_activationRequired)) return false;
            if (_activationBlocked.Count > 0 && tags.HasAny(_activationBlocked)) return false;
            if (_blockedBy.Count > 0 && tags.HasAny(_blockedBy)) return false;
            if (!(setByCaller == null ? CheckCost(runtime) : CheckCost(runtime, setByCaller))) return false;
            if (!CheckCooldown(runtime)) return false;
            return true;
        }

        // ---- §8.8 asynchronous activation (driven by UgasController.BeginActivation / ResolveActivation) ----

        /// <summary>Invoked once whenever an Active ability finishes ending (normally or by cancellation).</summary>
        internal System.Action<GameplayAbility> Ended;

        /// <summary>
        /// The activation stream of the attempt this ability is running (§9.5 rule 3), from the start of its Commit until
        /// it ends; null otherwise. Its Commit's and its tasks' applications take their seeds from it.
        /// </summary>
        public ActivationStream ActivationStream { get; private set; }

        // §9.5 rule 3: the stream of the attempt's PredictionKey (Seed, Sub), or of a derived seed its controller stream
        // gives at the start of Commit.
        internal void BeginActivationStream(UgasController gc, ActivationSeed? seed)
        {
            if (seed is ActivationSeed key) ActivationStream = new ActivationStream(new Jbltx.Ugas.Prediction.UgasRandom(key.Seed, key.Sub));
            else if (gc != null) ActivationStream = new ActivationStream(new Jbltx.Ugas.Prediction.UgasRandom(gc.DrawFromControllerStream(), 0));
            else ActivationStream = null;
        }

        // The activation stream ends with its attempt (§9.5 rule 3).
        internal void EndActivationStream() => ActivationStream = null;

        /// <summary>Granted → PendingConfirmation. Commits nothing (§8.8.1).</summary>
        internal void EnterPendingConfirmation()
        {
            if (State == AbilityState.Granted) State = AbilityState.PendingConfirmation;
        }

        /// <summary>PendingConfirmation → Granted (failure, timeout, cancel): nothing to undo.</summary>
        internal void LeavePendingConfirmation()
        {
            if (State == AbilityState.PendingConfirmation) State = AbilityState.Granted;
        }

        /// <summary>
        /// The commit step of PendingConfirmation → Active (cost, cooldown, owned tags). The ability stays
        /// PendingConfirmation, so the controller can roll the commit back before <see cref="EnterActive"/>.
        /// </summary>
        internal void CommitPending(IUgasRuntime runtime, IReadOnlyDictionary<string, float> setByCaller)
        {
            if (State != AbilityState.PendingConfirmation) return;
            Runtime = runtime;
            // §9.5 rule 3: an attempt with no PredictionKey takes a derived seed at the start of Commit; a failed Commit
            // gives it back (the controller's rollback restores its stream).
            BeginActivationStream(runtime as UgasController, null);
            if (setByCaller == null) Commit(runtime);
            else Commit(runtime, setByCaller);
        }

        /// <summary>PendingConfirmation → Active after a successful commit: the tasks start.</summary>
        internal void EnterActive(IUgasRuntime runtime)
        {
            if (State != AbilityState.PendingConfirmation) return; // ungranted mid-commit: never resurrect it
            State = AbilityState.Active;
            OnActivate(runtime);
        }

        /// <summary>A rolled-back commit: back to Granted with nothing held.</summary>
        internal void AbandonCommit()
        {
            Runtime = null;
            ActivationStream = null;
            LeavePendingConfirmation();
        }

        /// <summary>
        /// §14.4: a restore ends the activation in progress with no event and runs no task: its tasks are dropped, its
        /// ActivationOwnedTags are released with no tag-change notification and its activation stream ends (§9.5 rule 3). <see cref="Ended"/> is not
        /// invoked. A pending attempt goes back to Granted. Returns whether the ability was active.
        /// </summary>
        internal bool EndForRestore()
        {
            if (State == AbilityState.PendingConfirmation) { AbandonCommit(); return false; }
            if (State != AbilityState.Active) return false;
            for (int i = 0; i < _runningTasks.Count; i++)
            {
                var task = _runningTasks[i];
                if (task is AbilityTaskBase b) b.Completed -= OnTaskCompleted;
                if (task.State == AbilityTaskState.Active) task.Cancel();
            }
            _runningTasks.Clear();
            _currentTaskIndex = -1;
            _run++;
            if (Runtime != null)
                for (int i = 0; i < _activationOwned.Count; i++) Runtime.OwnedTags.RemoveTagSilently(_activationOwned[i]);
            Runtime = null;
            ActivationTarget = null;
            ActivationStream = null;
            State = AbilityState.Granted;
            return true;
        }

        // Set when ungranted while Ending: the end in progress then finishes at NotGranted, not Granted.
        private bool _ungrantedWhileEnding;

        /// <summary>Any → NotGranted. An Active ability is cancelled first (its cost and cooldown stay).</summary>
        internal void Ungrant()
        {
            if (State == AbilityState.Active) CancelAbility();
            if (State == AbilityState.Ending) _ungrantedWhileEnding = true;
            State = AbilityState.NotGranted;
        }

        /// <summary>Granted → Activating → Active on success; back to Granted on failure.</summary>
        public bool TryActivate(IUgasRuntime runtime) =>
            runtime is UgasController gc ? gc.TryActivateDirect(this) : TryActivate(runtime, null);

        /// <summary>
        /// As <see cref="TryActivate(IUgasRuntime)"/>; <paramref name="afterCommit"/> runs once the commit is done
        /// and before the tasks start (§8.4 step 4 before step 5: the abilities this one cancels end first).
        /// </summary>
        internal bool TryActivate(IUgasRuntime runtime, Action afterCommit) => TryActivate(runtime, null, afterCommit);

        /// <summary>
        /// As <see cref="TryActivate(IUgasRuntime, Action)"/>, carrying <paramref name="target"/> as the activation's
        /// target data (§4.5): §8.3 check 8 tests its range, and the tasks receive it as their supplied target (§10.8).
        /// </summary>
        internal bool TryActivate(IUgasRuntime runtime, UgasController target, Action afterCommit)
            => TryActivate(runtime, target, afterCommit, null);

        /// <summary>
        /// As <see cref="TryActivate(IUgasRuntime, UgasController, Action)"/>, with the attempt's <c>PredictionKey</c>
        /// seed: its activation stream is the stream of (<c>Seed</c>, <c>Sub</c>). Null: it has none, and takes a derived
        /// seed from its controller stream at the start of Commit (§9.5 rule 3).
        /// </summary>
        internal bool TryActivate(IUgasRuntime runtime, UgasController target, Action afterCommit, ActivationSeed? seed)
        {
            (runtime as UgasController)?.ThrowIfCommitting(nameof(TryActivate));
            if (runtime == null || State != AbilityState.Granted) return false;

            State = AbilityState.Activating;
            // §8.3: checks 3-7, then check 8 (range), then check 9 (target) last.
            bool admitted;
            // A check that throws (a team model's Relation, for one) leaves the grant Granted, as a failed check does.
            // §8.3: the cost check runs the cost's execution on a copy of the stream this attempt's Commit would draw from.
            _checkSeed = seed;
            try { admitted = MeetsActivationRequirements(runtime) && CheckRange(runtime, target) && CheckTarget(runtime, target); }
            catch
            {
                State = AbilityState.Granted;
                throw;
            }
            finally { _checkSeed = null; }
            if (!admitted)
            {
                State = AbilityState.Granted;
                return false;
            }

            Runtime = runtime;
            ActivationTarget = target;
            var gc = runtime as UgasController;
            // §8.4, §9.5 rule 3: the Commit is a transaction. Its draws belong to it: a Commit whose Cost or Cooldown
            // is refused rolls back, and the controller stream returns to where it was.
            var mark = gc?.MarkSyncCommit();
            BeginActivationStream(gc, seed);
            // §10.7 rule 9: condition waits the commit meets complete once the commit is done, as on the
            // controller's path. One that throws does not leave this ability in Activating or skip its tasks:
            // the activation finishes and the first exception is rethrown at the end.
            var effects = gc?.Effects;
            effects?.HoldConditions();
            try
            {
                if (gc != null) gc.RunSyncCommit(() => Commit(runtime));
                else Commit(runtime);
            }
            catch
            {
                // §8.4: a Commit that throws (a refusal of the commit gate, §8.8.3) is undone as on the asynchronous
                // path: everything it did rolls back, its draws included (§9.5 rule 3), and the ability is Granted again.
                // The commit's exception wins over one from the settle.
                try { if (gc != null && mark != null) gc.RollBackSyncCommit(mark); }
                finally
                {
                    effects?.ReleaseConditions(false);
                    try { gc?.SettleSyncCommit(); }
                    catch (Exception) { }
                    EndActivationStream();
                    Runtime = null;
                    ActivationTarget = null;
                    if (State == AbilityState.Activating) State = AbilityState.Granted;
                }
                throw;
            }
            if (gc != null && mark != null && !gc.SyncCommitKept(this, mark))
            {
                // §8.4: a Cost or Cooldown its tests refused fails the Commit: everything it did is undone, its draws
                // included (§9.5 rule 3), and the attempt has not committed.
                gc.RollBackSyncCommit(mark);
                effects?.ReleaseConditions(false);
                gc.SettleSyncCommit();
                EndActivationStream();
                Runtime = null;
                ActivationTarget = null;
                if (State == AbilityState.Activating) State = AbilityState.Granted;
                return false;
            }
            effects?.ReleaseConditions(false);
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            try { effects?.CheckConditionWaits(); }
            catch (Exception e) { first = System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            try { afterCommit?.Invoke(); }
            catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            if (State == AbilityState.Activating) // else ungranted by a cancelled ability: never resurrect it
            {
                State = AbilityState.Active;
                try { OnActivate(runtime); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            // As on the controller's path, the requests the Commit queued run once the ability is Active.
            try { gc?.SettleSyncCommit(); }
            catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            first?.Throw();
            return true;
        }

        /// <summary>Active → Ending → Granted.</summary>
        public void EndAbility() => End(false);

        /// <summary>Active → Ending → Granted (cancellation).</summary>
        public void CancelAbility() => End(true);

        private void End(bool cancelled)
        {
            var gc = Runtime as UgasController;
            // Mid-commit (§8.8.3) an end is queued until the commit settles, like every lifecycle request.
            if (gc is not null && gc.DeferWhileCommitting(cancelled ? CancelAbility : EndAbility)) return;
            if (State != AbilityState.Active) return;
            // §4.3: the whole end is one operation of the controller, so a destruction a cleanup task's callback
            // requests is carried out once every cleanup task has run.
            if (gc is not null) gc.RunAbilityEnd(() => RunEnd(cancelled));
            else RunEnd(cancelled);
        }

        private void RunEnd(bool cancelled)
        {
            State = AbilityState.Ending;
            // A throwing cleanup task or callback does not leave the ability Ending: the end finishes, then it is rethrown.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo fail = null;
            try { OnEnd(cancelled); }
            catch (Exception e) { fail = System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            try { FinishEnding(); }
            catch (Exception e) { fail ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            fail?.Throw();
        }

        private void FinishEnding()
        {
            if (Runtime != null)
            {
                for (int i = 0; i < _activationOwned.Count; i++) Runtime.OwnedTags.RemoveTag(_activationOwned[i]);
            }
            Runtime = null;
            ActivationTarget = null;
            ActivationStream = null;
            // Ungranted by a callback during this end (e.g. a tag-change subscriber): stay NotGranted.
            State = _ungrantedWhileEnding || State == AbilityState.NotGranted ? AbilityState.NotGranted : AbilityState.Granted;
            _ungrantedWhileEnding = false;
            Ended?.Invoke(this);
        }

        // ---- Hooks (overridable; default behaviour intentionally minimal) ----

        // The PredictionKey seed of the attempt being checked, while TryActivate checks it; null otherwise (§8.3, §9.5 rule 3).
        private ActivationSeed? _checkSeed;

        /// <summary>Validates the cost can be paid (§8.3): see <see cref="IUgasRuntime.CanAfford"/>.</summary>
        protected virtual bool CheckCost(IUgasRuntime runtime)
            => runtime is UgasController gc ? gc.CanAfford(Definition.Cost, Level, null, _checkSeed) : runtime.CanAfford(Definition.Cost, Level);

        /// <summary>
        /// Cost check with per-attempt SetByCaller values (§8.8). The default reads them through
        /// <see cref="UgasController.CanAfford(GameplayEffectDefinition, int, IReadOnlyDictionary{string, float})"/>;
        /// other runtimes fall back to <see cref="CheckCost(IUgasRuntime)"/>.
        /// </summary>
        protected virtual bool CheckCost(IUgasRuntime runtime, IReadOnlyDictionary<string, float> setByCaller)
            => runtime is UgasController gc ? gc.CanAfford(Definition.Cost, Level, setByCaller, _checkSeed) : CheckCost(runtime);

        /// <summary>
        /// §8.3 check 8 (§17.3 Targeting range): when the ability declares a <c>MaxRange</c> and the activation names
        /// a target, the target's anchor must be within <c>MaxRange</c> of the owner's. An owner or target without an
        /// anchor is out of range. Without a <c>MaxRange</c> or without a target there is nothing to check. A supplied
        /// reference to a destroyed controller is still a target (Unity's <c>==</c> calls it null): it has no anchor,
        /// so it is out of range.
        /// </summary>
        protected virtual bool CheckRange(IUgasRuntime runtime, UgasController target)
        {
            float range = Definition.MaxRange;
            if (range <= 0f || target is null) return true;
            var owner = runtime as UgasController;
            return owner != null && TargetSelection.WithinRange(owner.SpatialProvider, owner, target, range);
        }

        /// <summary>
        /// §8.3 check 9 (§17.2 Target): when the ability declares a <c>Target</c> and the activation names a target, the
        /// target must match that affiliation relative to the owner. Without a <c>Target</c> or without a target there is
        /// nothing to check. With <c>SelfOnly</c> a target other than the owner fails. A supplied reference to a
        /// destroyed controller matches no affiliation. Only affiliation is read, never tags. A failure here is a Target
        /// failure, distinct from the Range failure of <see cref="CheckRange"/>.
        /// </summary>
        protected virtual bool CheckTarget(IUgasRuntime runtime, UgasController target)
        {
            var affiliation = Definition.Target;
            if (!affiliation.HasValue || target is null) return true;
            var owner = runtime as UgasController;
            if (owner == null) return false;
            return new SpatialFilter { Querier = owner, Affiliation = affiliation.Value }.Admits(target);
        }

        /// <summary>Validates the ability is not on cooldown (no cooldown-granted tag present, §8.5).</summary>
        protected virtual bool CheckCooldown(IUgasRuntime runtime)
            => _cooldownTags.Count == 0 || !runtime.OwnedTags.HasAny(_cooldownTags);

        /// <summary>Commit phase (§8): apply Cost (Instant) + Cooldown (durational) effects, grant owned tags.</summary>
        protected virtual void Commit(IUgasRuntime runtime)
        {
            if (Definition.Cost != null) ApplyCommitEffect(runtime, Definition.Cost, null);
            if (Definition.Cooldown != null) ApplyCommitEffect(runtime, Definition.Cooldown, null);
            for (int i = 0; i < _activationOwned.Count; i++) runtime.OwnedTags.AddTag(_activationOwned[i]);
        }

        /// <summary>Commit with per-attempt SetByCaller values (§8.8): the cost resolves against them.</summary>
        protected virtual void Commit(IUgasRuntime runtime, IReadOnlyDictionary<string, float> setByCaller)
        {
            if (!(runtime is UgasController gc)) { Commit(runtime); return; }
            if (Definition.Cost != null) ApplyCommitEffect(gc, Definition.Cost, setByCaller);
            if (Definition.Cooldown != null) ApplyCommitEffect(gc, Definition.Cooldown, setByCaller);
            for (int i = 0; i < _activationOwned.Count; i++) runtime.OwnedTags.AddTag(_activationOwned[i]);
        }

        // §8.4, §9.9: a Commit's application carries this ability as its SourceAbility.
        private void ApplyCommitEffect(IUgasRuntime runtime, GameplayEffectDefinition effect, IReadOnlyDictionary<string, float> setByCaller)
        {
            if (runtime is UgasController gc) gc.ApplyEffect(effect, Level, null, setByCaller, Definition.AbilityName, ActivationStream);
            else runtime.ApplyEffect(effect, Level);
        }

        /// <summary>The ActivationOwnedTags this ability holds on its owner right now: all of them while Active, none otherwise.</summary>
        internal IReadOnlyList<GameplayTag> HeldActivationOwnedTags
            => State == AbilityState.Active && Runtime != null ? _activationOwned : (IReadOnlyList<GameplayTag>)System.Array.Empty<GameplayTag>();

        /// <summary>True while this ability holds every one of its ActivationOwnedTags (false when it has none).</summary>
        public bool HoldsActivationOwnedTags(IUgasRuntime runtime)
            => runtime != null && _activationOwned.Count > 0 && runtime.OwnedTags.HasAll(_activationOwned);

        /// <summary>
        /// Called on entering Active: instantiates the ability's tasks (§10) and runs the sequence (§10.7).
        /// Tasks run one at a time in declaration order; each activates when its predecessor completes, at
        /// that time. An instantaneous task completes during its activation, so the next one activates in
        /// the same step (rule 2); a wait resumes the sequence from the moment it completes: a WaitDelay
        /// at its due time on the effects timeline, a tag wait right after the event that meets it.
        /// </summary>
        protected virtual void OnActivate(IUgasRuntime runtime)
        {
            // Spatial/targeted tasks (§10.3/§17.3) need the instigator + its spatial provider; others ignore it.
            var instigator = runtime as UgasController;
            var ctx = new AbilityTaskContext(instigator, instigator != null ? instigator.SpatialProvider : null, Level,
                ActivationTarget, Definition.MaxRange, Definition.AbilityName, ActivationStream, Definition.Target);

            var tasks = Definition.Tasks;
            for (int i = 0; i < tasks.Count; i++)
            {
                var task = AbilityTaskFactory.Create(tasks[i], ctx);
                if (task is AbilityTaskBase b) b.Completed += OnTaskCompleted;
                _runningTasks.Add(task);
            }

            _currentTaskIndex = 0;
            _run++;
            AdvanceTasks();
        }

        /// <summary>
        /// Ticks the current task when it is polled (§10.2): a task whose trigger has no event, such as
        /// <c>WaitInputRelease</c> or a custom task. Waits on the effects timeline complete on their own.
        /// A cancelled task cancels the ability.
        /// </summary>
        public void TickTasks(float deltaSeconds)
        {
            if (State != AbilityState.Active) return;
            if (_currentTaskIndex < 0 || _currentTaskIndex >= _runningTasks.Count) return;

            int index = _currentTaskIndex;
            var task = _runningTasks[index];
            if (task.State == AbilityTaskState.Active) task.Tick(deltaSeconds);

            // A task that reports completion has already advanced the sequence; others are advanced here.
            if (State != AbilityState.Active || _currentTaskIndex != index || index >= _runningTasks.Count || _runningTasks[index] != task) return;
            if (task.State == AbilityTaskState.Completed) { _currentTaskIndex++; AdvanceTasks(); }
            else if (task.State == AbilityTaskState.Cancelled) CancelAbility();
        }

        // True while AdvanceTasks runs: a completion it causes is handled by its own loop.
        private bool _advancingTasks;
        // Counts sequence runs: a task's effect may end this run and start another.
        private int _run;

        private void OnTaskCompleted(IAbilityTask task)
        {
            if (_advancingTasks || State != AbilityState.Active) return;
            if (_currentTaskIndex < 0 || _currentTaskIndex >= _runningTasks.Count || _runningTasks[_currentTaskIndex] != task) return;
            _currentTaskIndex++;
            AdvanceTasks();
        }

        /// <summary>
        /// Activates tasks from the cursor until one waits (§10.7 AdvanceTasks); ends the ability when the
        /// sequence is exhausted. A task's effect may end or cancel the ability: the loop then stops.
        /// </summary>
        private void AdvanceTasks()
        {
            var tasks = _runningTasks;
            int run = _run;
            // A task that completes and then throws (a condition continuation its effect met) does not stall
            // the sequence: it goes on, and the first exception is rethrown once it stops.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            _advancingTasks = true;
            try
            {
                while (State == AbilityState.Active && _run == run && _currentTaskIndex < tasks.Count)
                {
                    var task = tasks[_currentTaskIndex];
                    try { task.Activate(); }
                    catch (Exception e)
                    {
                        if (task.State != AbilityTaskState.Completed) throw;
                        first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e);
                    }
                    if (State != AbilityState.Active || _run != run || _currentTaskIndex >= tasks.Count || tasks[_currentTaskIndex] != task) break;
                    if (task.State == AbilityTaskState.Completed) { _currentTaskIndex++; continue; }
                    if (task.State == AbilityTaskState.Cancelled)
                    {
                        _advancingTasks = false;
                        try { CancelAbility(); }
                        catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                    }
                    first?.Throw();
                    return; // waiting: resumed by its completion
                }
            }
            finally { _advancingTasks = false; }
            if (State == AbilityState.Active && _run == run && tasks.Count > 0 && _currentTaskIndex >= tasks.Count)
            {
                try { EndAbility(); } // all authored tasks done → the ability's latent work is complete (§10.7 rule 3)
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            first?.Throw();
        }

        // The cleanup tasks a cancel of the running attempt would run (§10.7 rule 5): every RemoveEffectFromOwner after
        // the waiting task that has not run, in declaration order; null when there is none.
        private List<RemoveEffectFromOwnerTask> PendingCleanupTasks()
        {
            List<RemoveEffectFromOwnerTask> cleanup = null;
            if (_currentTaskIndex >= 0)
                for (int i = _currentTaskIndex + 1; i < _runningTasks.Count; i++)
                    if (_runningTasks[i] is RemoveEffectFromOwnerTask remove && remove.State != AbilityTaskState.Active
                        && remove.State != AbilityTaskState.Completed)
                        (cleanup ??= new List<RemoveEffectFromOwnerTask>()).Add(remove);
            return cleanup;
        }

        // §14.2: adds the effect classes a cancel of the running attempt would remove from its owner, its cleanup tasks'.
        // An attempt that has not committed has run no task and adds nothing.
        internal void CollectCancelRemovals(HashSet<string> into)
        {
            if (State != AbilityState.Active) return;
            var cleanup = PendingCleanupTasks();
            if (cleanup == null) return;
            foreach (var task in cleanup)
                if (!string.IsNullOrEmpty(task.EffectName)) into.Add(task.EffectName);
        }

        /// <summary>Called when ending: cancels any in-flight tasks. <paramref name="cancelled"/> distinguishes cancel from normal end.</summary>
        protected virtual void OnEnd(bool cancelled)
        {
            // §10.5, §10.7: an end before the sequence is done (a cancel, or EndAbility partway) skips every task after the
            // waiting one except cleanup tasks (RemoveEffectFromOwner), which still run in declaration order before the
            // owned tags are removed and the end handler runs.
            var cleanup = PendingCleanupTasks();
            for (int i = 0; i < _runningTasks.Count; i++)
            {
                var task = _runningTasks[i];
                if (task is AbilityTaskBase b) b.Completed -= OnTaskCompleted;
                if (task.State == AbilityTaskState.Active) task.Cancel();
            }
            _runningTasks.Clear();
            _currentTaskIndex = -1;
            if (cleanup == null) return;
            // Every cleanup task runs even when one throws: the first failure is rethrown once all are done.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            foreach (var task in cleanup)
            {
                try { task.Activate(); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            first?.Throw();
        }

        private static void Resolve(GameplayTagRegistryRuntime registry, IReadOnlyList<string> names, List<GameplayTag> into)
        {
            into.Clear();
            if (names == null) return;
            for (int i = 0; i < names.Count; i++)
            {
                var tag = registry.Resolve(names[i]);
                if (tag.IsValid) into.Add(tag);
            }
        }
    }
}
