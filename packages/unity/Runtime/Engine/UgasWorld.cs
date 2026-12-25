using System;
using System.Collections.Generic;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>
    /// The tick-time clock shared by controllers that can affect one another (SPEC §9.3 rule 4, §10.7 rule 8).
    /// At one instant it processes the events of every member together: the calls made from outside first,
    /// then the waits due at it in the order they began waiting, each followed by its tasks, then the periodic
    /// executions of every member in the order their instances became active, then the expiries in that order.
    /// The order in which the controllers were created or added plays no part.
    /// </summary>
    /// <remarks>
    /// Every controller starts in a world of its own, so a lone controller behaves as it always did. Put
    /// controllers that read or apply to one another in one world with <see cref="Add(UgasController)"/>, and
    /// advance it once per step: <see cref="Tick"/> on the world, or <see cref="UgasController.Tick"/> on any one
    /// member (it advances the whole world). Members that tick from Update advance the world on the first
    /// Update of a frame; the others' Updates that frame do nothing.
    /// <para>
    /// The activation and wait orders are not part of a snapshot (§14.2): a snapshot captures one controller at
    /// a closed instant, its records in the order their instances were applied (§14.3), and a restore re-applies
    /// them in that order, so they take new places in the world's activation order, after every instance active
    /// in the world at the time. In-progress ability activations, and so their waits, are not captured (§14.2).
    /// </para>
    /// </remarks>
    public sealed class UgasWorld
    {
        // A due execution or expiry, keyed by its instance's place in the world's activation order.
        internal readonly struct DueEvent
        {
            public readonly long Order;
            public readonly GameplayEffectsSystem System;
            // The instance's Serial: unlike its handle, a restore during the instant does not change it.
            public readonly long Serial;

            public DueEvent(long order, GameplayEffectsSystem system, long serial)
            {
                Order = order;
                System = system;
                Serial = serial;
            }
        }

        private static readonly Comparison<DueEvent> ByOrder = (a, b) => a.Order.CompareTo(b.Order);

        private readonly List<GameplayEffectsSystem> _members = new List<GameplayEffectsSystem>();
        // Due-event lists collected per instant, pooled to stay allocation-free. Each ProcessInstant call
        // rents its own list, so a subscriber that re-enters (CloseInstant / Tick) cannot clobber it.
        private readonly Stack<List<DueEvent>> _scratchPool = new Stack<List<DueEvent>>();
        // _members as an array, rebuilt when membership changes, so a tick does not allocate.
        private GameplayEffectsSystem[] _memberArray = Array.Empty<GameplayEffectsSystem>();

        // The clock is a Neumaier compensated sum of the widened Tick deltas, so many small ticks land on
        // the same time as one large tick (50,000 x 0.02 is 1000, not 999.99999999938). Plain summation
        // drifts by more than the same-instant tolerance over long runs. Now is _clockSum + _clockComp.
        private double _clockSum;
        private double _clockComp;
        // True while a positive-delta Tick is advancing the clock; a nested positive-delta Tick throws.
        private bool _advancing;
        internal bool Advancing => _advancing;

        // Depth of ProcessInstant: while positive, tag-change notifications wait for their mutation to settle.
        private int _instantDepth;
        internal bool ProcessingInstant => _instantDepth > 0;
        private long _nextActivation = 1;
        private long _nextWaitOrder = 1;
        private int _lastFrame = -1;

        /// <summary>The world's clock: the sum of every Tick delta, in tick-time units (§9.2).</summary>
        public double Now { get; private set; }

        /// <summary>The effects systems of the controllers in this world, in the order they were added.</summary>
        public IReadOnlyList<GameplayEffectsSystem> Members => _members;

        // Set while a timed wait's continuation runs: a nested CloseInstant / Tick(0) leaves the instant to it.
        internal int WaitDepth;
        // The compensated deadline of the timed wait whose continuation is running; null outside one.
        internal Deadline? RunningWaitDue;
        internal bool InWaitContinuation => WaitDepth > 0;

        internal long NextActivationOrder() => _nextActivation++;
        internal long NextWaitOrder() => _nextWaitOrder++;

        /// <summary>True while an effects operation of any member is in progress, or the clock is advancing.</summary>
        public bool OperationInProgress
        {
            get
            {
                if (_advancing) return true;
                for (int i = 0; i < _members.Count; i++) if (_members[i].OwnOperationOpen) return true;
                return false;
            }
        }

        internal void Attach(GameplayEffectsSystem system)
        {
            system.World = this;
            _members.Add(system);
            _memberArray = _members.ToArray();
        }

        /// <summary>
        /// Moves <paramref name="controller"/> into this world. Running effects are never re-timed, so the move is
        /// allowed only when the controller has no active effects, no queued RunInSequence instances and no
        /// pending waits, or when its clock reads exactly this world's <see cref="Now"/>. Add controllers before
        /// their effects start. Its active instances and waits take places after this world's in the activation
        /// and wait orders, keeping their own order.
        /// </summary>
        /// <exception cref="InvalidOperationException">Either world has an operation in progress, or the
        /// controller has running effects, queued instances or waits and its clock differs from this world's.</exception>
        public void Add(UgasController controller)
        {
            if (controller == null) throw new ArgumentNullException(nameof(controller));
            Add(controller.Effects);
        }

        /// <inheritdoc cref="Add(UgasController)"/>
        public void Add(GameplayEffectsSystem system)
        {
            if (system == null) throw new ArgumentNullException(nameof(system));
            var from = system.World;
            if (from == this) return;
            if (system.Departed) throw new InvalidOperationException("A destroyed controller cannot join a world.");
            if (OperationInProgress || InWaitContinuation || from.OperationInProgress || from.InWaitContinuation)
                throw new InvalidOperationException("A controller cannot change worlds while an effects operation is in progress.");
            if (!system.CanMoveTo(Now))
                throw new InvalidOperationException($"A controller with active effects, queued effects or pending waits can only join a world whose clock reads the same time (its clock {from.Now}, this world's {Now}). Add controllers to the world before their effects start.");
            from._members.Remove(system);
            from._memberArray = from._members.ToArray();
            system.Reorder(this);
            Attach(system);
        }

        /// <summary>
        /// Takes <paramref name="system"/> out of this world into one of its own, on a clock that reads the
        /// same time, so nothing it has scheduled moves. A destroyed controller leaves its world this way.
        /// </summary>
        public void Remove(GameplayEffectsSystem system)
        {
            if (system == null || system.World != this) return;
            // Even a lone member moves to a fresh world: the one it leaves may still be shared later
            // (Add on it), and a removed system must never be advanced by that world again.
            if (OperationInProgress || InWaitContinuation)
                throw new InvalidOperationException("A controller cannot leave its world while an effects operation is in progress.");
            _members.Remove(system);
            _memberArray = _members.ToArray();
            var alone = new UgasWorld();
            alone.SetClock(Now);
            system.Reorder(alone);
            alone.Attach(system);
        }

        private static long s_departures;

        // Destroyed members whose removal waits for the operation in progress to settle.
        private readonly List<GameplayEffectsSystem> _departing = new List<GameplayEffectsSystem>();

        // A destroyed controller leaves its world: now if no operation is in progress, else once it settles.
        // Until then the world skips it, so none of its effects, waits or tasks run again.
        internal void Depart(GameplayEffectsSystem system)
        {
            system.Departed = true;
            system.DepartureOrder = ++s_departures;
            if (system.World != this) return;
            system.LeftWorld = this;
            if (OperationInProgress || InWaitContinuation) { if (!_departing.Contains(system)) _departing.Add(system); }
            else Remove(system);
        }

        /// <summary>
        /// Raised once an accepted world load has completed (§14.6), before any later operation, with the scene that
        /// now holds the world's instances. Every GC the world held before has ended: code that observes GCs registers
        /// again from here. Not a GC event and not a cue notification; a refused load raises nothing.
        /// </summary>
        public event Action<Jbltx.Ugas.Scene.LoadedScene> WorldLoaded;

        // The load has committed: a throwing listener is logged, and every other listener is still told.
        internal void RaiseWorldLoaded(Jbltx.Ugas.Scene.LoadedScene scene)
        {
            var handlers = WorldLoaded;
            if (handlers == null) return;
            foreach (Action<Jbltx.Ugas.Scene.LoadedScene> h in handlers.GetInvocationList())
            {
                try { h(scene); }
                catch (Exception e) { UnityEngine.Debug.LogException(e); }
            }
        }

        /// <summary>Whether a world load can replace this world's members now: no operation is in progress.</summary>
        // Counts CloseInstant calls (tests read it: a world capture closes the instant once).
        internal int CloseInstantCalls;

        internal bool CanReplaceMembers => !OperationInProgress && !InWaitContinuation && _instantDepth == 0;

        // §14.6 "Load": every member of this world ends, the clock is set to `time` (no time passes, nothing is
        // processed), and the members of `staged`, created and restored on a clock that reads `time`, join it keeping
        // the activation and wait orders they were given there, so the order across controllers a load rebuilt stands.
        internal void ReplaceMembersForWorldLoad(UgasWorld staged, double time)
        {
            // Each ending member leaves on a clock of its own that reads the same time, so nothing it scheduled moves
            // and this world never advances it again; the caller then destroys it.
            foreach (var system in _members.ToArray()) { system.Departed = true; Remove(system); }
            _departing.Clear();
            SetClock(time);
            foreach (var system in staged._members)
            {
                system.World = this;
                _members.Add(system);
            }
            staged._members.Clear();
            staged._memberArray = Array.Empty<GameplayEffectsSystem>();
            _memberArray = _members.ToArray();
            if (staged._nextActivation > _nextActivation) _nextActivation = staged._nextActivation;
            if (staged._nextWaitOrder > _nextWaitOrder) _nextWaitOrder = staged._nextWaitOrder;
        }

        // §4.3: the destruction requests of this world, in the order they were made. Each takes its place when it is
        // made, even while its GC's own transaction or notification drain must finish first; a request made while the
        // queue is being carried out goes after the ones already in it.
        private readonly List<UgasController> _destructions = new List<UgasController>();
        // Set while a cleanup runs: a request made then is queued, never carried out inside it.
        private bool _destroying;
        // Set while an outermost AdvanceEffects or CloseInstant processes instants: each event's settle point drains.
        private bool _outermostInstants;

        internal bool Busy => OperationInProgress || InWaitContinuation;

        internal void RequestDestruction(UgasController gc)
        {
            _destructions.Add(gc);
            DrainDestructions();
        }

        // Carries out the queued destructions, in order, when no operation is open; stops at one whose GC has not
        // settled yet (its transaction drains this queue once it has). Throws the first failure once the queue ran.
        internal void DrainDestructions()
        {
            if (Busy) return;
            DrainDestructionsCore();
        }

        private void DrainDestructionsCore()
        {
            if (_destroying || _destructions.Count == 0) return;
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            _destroying = true;
            try
            {
                while (_destructions.Count > 0 && _destructions[0].ReadyForDestruction)
                {
                    var gc = _destructions[0];
                    _destructions.RemoveAt(0);
                    // A GC that moved to another world while its request was queued is guarded there too: a clock
                    // call a cleanup callback makes on that world waits for the cleanup as well.
                    var current = gc.World;
                    bool guardCurrent = current != this && !current._destroying;
                    if (guardCurrent) current._destroying = true;
                    try { gc.CarryOutDestruction(); }
                    catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                    finally { if (guardCurrent) current._destroying = false; }
                    if (guardCurrent) current.RunDeferredPastCleanup(ref first);
                }
            }
            finally { _destroying = false; }
            RunDeferredPastCleanup(ref first);
            first?.Throw();
        }

        // The clock calls a cleanup callback made run now that the cleanup is done, never inside it.
        private void RunDeferredPastCleanup(ref System.Runtime.ExceptionServices.ExceptionDispatchInfo first)
        {
            if (_afterCleanup == null || _afterCleanup.Count == 0) return;
            var deferred = _afterCleanup.ToArray();
            _afterCleanup.Clear();
            foreach (var call in deferred)
            {
                try { call(); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
        }

        // Tick, AdvanceEffects and CloseInstant called from a cleanup callback (§4.3): processing an instant then could
        // run an execution of the GC being destroyed, so the call waits for the cleanup to finish.
        private List<Action> _afterCleanup;

        private bool DeferPastCleanup(Action call)
        {
            (_afterCleanup ??= new List<Action>()).Add(call);
            return true;
        }

        private bool DeferTickPastCleanup(float deltaSeconds) => DeferPastCleanup(() => Tick(deltaSeconds));
        private bool DeferAdvancePastCleanup(float deltaSeconds) => DeferPastCleanup(() => AdvanceEffects(deltaSeconds));

        // The settle point of a due event of the outermost instant processing (§4.3: the periodic execution, the expiry
        // or the wait being processed is the outermost operation). The cleanup's own settled events flush after it.
        private void DrainDestructionsAtSettle()
        {
            if (!_outermostInstants || _instantDepth != 1) return;
            // A cleanup's settled notifications may request more destructions: they are carried out here too, before
            // the instant goes on. Each pass carries out at least the ready head, so the loop ends.
            while (!_destroying && _destructions.Count > 0 && _destructions[0].ReadyForDestruction)
            {
                try { DrainDestructionsCore(); }
                finally { FlushSettled(); }
            }
        }

        private void DrainDeparting()
        {
            try { DrainDepartingCore(); }
            finally { DrainDestructions(); }
        }

        private void DrainDepartingCore()
        {
            if (_departing.Count == 0 || OperationInProgress || InWaitContinuation) return;
            var pending = _departing.ToArray();
            _departing.Clear();
            foreach (var system in pending) Remove(system);
        }

        internal void SetClock(double now)
        {
            _clockSum = now;
            _clockComp = 0.0;
            Now = now;
        }

        private double AdvanceClock(double delta)
        {
            double t = _clockSum + delta;
            if (Math.Abs(_clockSum) >= Math.Abs(delta)) _clockComp += (_clockSum - t) + delta;
            else _clockComp += (delta - t) + _clockSum;
            _clockSum = t;
            return t + _clockComp;
        }

        // Checked before building a deferral delegate, so the common (not committing) path allocates nothing.
        internal bool AnyCommitting()
        {
            for (int i = 0; i < _members.Count; i++)
            {
                var gate = _members[i].Gate;
                if (gate != null && gate.Committing) return true;
            }
            return false;
        }

        // The retry closures live in their own methods: a lambda capturing a parameter makes the compiler
        // allocate its closure at the entry of the enclosing method, so an idle Tick would allocate.
        private bool DeferTick(float deltaSeconds) => DeferWhileCommitting(() => Tick(deltaSeconds));
        private bool DeferAdvanceEffects(float deltaSeconds) => DeferWhileCommitting(() => AdvanceEffects(deltaSeconds));

        // Defers `retry` past a member controller's in-flight commit (see UgasController.DeferWhileCommitting).
        private bool DeferWhileCommitting(Action retry)
        {
            for (int i = 0; i < _members.Count; i++)
            {
                var gate = _members[i].Gate;
                if (gate != null && gate.DeferWhileCommitting(retry)) return true;
            }
            return false;
        }

        /// <summary>
        /// Advances the world by <paramref name="deltaSeconds"/>: the effects of every member (see
        /// <see cref="AdvanceEffects"/>), then each member controller's ability tasks and activation timeouts,
        /// in the order the members were added.
        /// </summary>
        public void Tick(float deltaSeconds)
        {
            if (AnyCommitting() && DeferTick(deltaSeconds)) return;
            if (_destroying && DeferTickPastCleanup(deltaSeconds)) return;
            AdvanceEffects(deltaSeconds);
            var members = _memberArray;
            for (int i = 0; i < members.Length; i++)
                if (members[i].World == this && !members[i].Departed) members[i].Gate?.TickTasks(deltaSeconds);
            DrainDeparting();
        }

        // Update of a member: the first one of a frame advances the world, the others that frame do nothing.
        internal void TickFrame(int frame, float deltaSeconds)
        {
            if (frame == _lastFrame) return;
            _lastFrame = frame;
            Tick(deltaSeconds);
        }

        /// <summary>
        /// Advances the effects clock by <paramref name="deltaSeconds"/> (§9.3). First closes the current
        /// instant, then processes every instant due strictly before the new time, earliest first, across all
        /// members. Events due exactly at the new time stay pending until the next Tick or
        /// <see cref="CloseInstant"/>, so applications and removals made at that instant come first. The result
        /// does not depend on how time is split into ticks (§9.3 rules 3 and 4, §10.7 rule 7).
        /// </summary>
        /// <exception cref="InvalidOperationException">A positive delta while an effects operation of any member
        /// is in progress (see <see cref="GameplayEffectsSystem.Tick"/>).</exception>
        public void AdvanceEffects(float deltaSeconds)
        {
            if (AnyCommitting() && DeferAdvanceEffects(deltaSeconds)) return;
            if (_destroying && DeferAdvancePastCleanup(deltaSeconds)) return;
            DrainDeparting();
            if (deltaSeconds > 0f && OperationInProgress)
                throw new InvalidOperationException("Tick with a positive delta was called while an effects operation is in progress (from a subscriber, cue callback or wait continuation). Use Tick(0) or CloseInstant inside callbacks, or advance time after the outer call returns.");
            bool outermost = !Busy && !_outermostInstants;
            var members = BeginAll();
            if (outermost) _outermostInstants = true;
            try
            {
                if (WaitDepth > 0 && deltaSeconds <= 0f) return; // see CloseInstant
                ProcessInstant(Now, double.PositiveInfinity);
                if (deltaSeconds <= 0f) return;
                _advancing = true;
                bool completed = false;
                try
                {
                    double target = AdvanceClock(GameplayEffectsSystem.ToTime(deltaSeconds));
                    // One instant at a time, earliest first. Events within tolerance of target belong to
                    // the target instant and stay pending, however close an earlier instant is.
                    while (EarliestDue(target, out double due))
                    {
                        if (due > Now) Now = due;
                        ProcessInstant(due, target);
                    }
                    Now = target;
                    completed = true;
                }
                finally
                {
                    _advancing = false;
                    // A callback threw before the target was reached: pull the accumulator back to the
                    // last processed instant so it never runs ahead of Now.
                    if (!completed) { _clockSum = Now; _clockComp = 0.0; }
                }
            }
            finally
            {
                if (outermost) _outermostInstants = false;
                try { EndAll(members); } finally { DrainDeparting(); }
            }
        }

        /// <summary>
        /// Processes every wait, execution and expiry due at <see cref="Now"/> on every member, without
        /// advancing time (see <see cref="GameplayEffectsSystem.CloseInstant"/>).
        /// </summary>
        public void CloseInstant()
        {
            CloseInstantCalls++;
            if (AnyCommitting() && DeferWhileCommitting(CloseInstant)) return;
            if (_destroying && DeferPastCleanup(CloseInstant)) return;
            // Inside a wait continuation the running instant goes on after it (§10.7 rule 8): processing it
            // here would let later waits and executions overtake the rest of this wait's task chain.
            if (WaitDepth > 0) return;
            DrainDeparting();
            // Event subscribers and RunInSequence promotions can add work due at Now (e.g. a zero-duration
            // effect), so repeat, flushing each pass, until nothing is due at Now.
            for (int pass = 0; ; pass++)
            {
                if (pass >= MaxCloseInstantPasses)
                    throw new UgasException($"CloseInstant did not settle after {MaxCloseInstantPasses} passes; event subscribers keep adding work due at the same instant.");
                bool outermost = !Busy && !_outermostInstants;
                var members = BeginAll();
                if (outermost) _outermostInstants = true;
                try { ProcessInstant(Now, double.PositiveInfinity); }
                finally
                {
                    if (outermost) _outermostInstants = false;
                    try { EndAll(members); } finally { DrainDeparting(); }
                }
                // Inside an outer operation or flush, the outer one drains the rest.
                if (_advancing || AnyOpenOrFlushing() || !AnyDueAt(Now)) return;
            }
        }

        private const int MaxCloseInstantPasses = 1000;

        private bool AnyOpenOrFlushing()
        {
            for (int i = 0; i < _members.Count; i++)
                if (_members[i].OwnOperationOpen || _members[i].Flushing) return true;
            return false;
        }

        // Opens an operation on every member, so each one's events flush once the whole instant has committed.
        private GameplayEffectsSystem[] BeginAll()
        {
            var members = _memberArray;
            for (int i = 0; i < members.Length; i++) members[i].BeginOp();
            return members;
        }

        // Closes every member's operation first, then flushes their held events in member order, so a post-commit
        // subscriber sees the same committed world whichever member it listens on. A throwing subscriber does not
        // stop the other members' flushes; the first failure is rethrown once all ran.
        private void EndAll(GameplayEffectsSystem[] members)
        {
            if (members.Length == 1)
            {
                if (members[0].CloseOp()) members[0].FlushHeld();
                return;
            }
            // Reused across passes; a nested pass from a flush callback finds it taken and uses its own.
            var flush = _flushScratch != null && _flushScratch.Length >= members.Length ? _flushScratch : new bool[members.Length];
            _flushScratch = null;
            try
            {
                for (int i = 0; i < members.Length; i++) flush[i] = members[i].CloseOp();
                System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
                for (int i = 0; i < members.Length; i++)
                {
                    if (!flush[i]) continue;
                    try { members[i].FlushHeld(); }
                    catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                }
                first?.Throw();
            }
            finally { _flushScratch = flush; }
        }

        private bool[] _flushScratch;

        private bool AnyDueAt(double t)
        {
            for (int i = 0; i < _members.Count; i++) if (!_members[i].Departed && _members[i].AnyDueAt(t)) return true;
            return false;
        }

        // The earliest due time among the members' events that are not in the target instant.
        private bool EarliestDue(double target, out double due)
        {
            due = double.PositiveInfinity;
            for (int i = 0; i < _members.Count; i++) if (!_members[i].Departed) _members[i].EarliestDue(target, ref due);
            return !double.IsInfinity(due);
        }

        // One instant (§9.3 rule 4, §10.7 rule 8), for every member together: the waits due at t in the order they
        // began waiting, each followed by its tasks; then every execution, in activation order; then every expiry,
        // in activation order. Events that belong to `target` (within tolerance of it) are left pending.
        private void ProcessInstant(double t, double target)
        {
            _instantDepth++;
            var due = _scratchPool.Count > 0 ? _scratchPool.Pop() : new List<DueEvent>();
            try
            {
                RunDueWaits(t, target);
                due.Clear();
                for (int i = 0; i < _members.Count; i++) if (!_members[i].Departed) _members[i].CollectDueExecutions(t, target, due);
                due.Sort(ByOrder);
                for (int k = 0; k < due.Count; k++)
                {
                    try { if (!due[k].System.Departed) due[k].System.RunExecution(due[k].Serial, t, target); }
                    catch { FlushSettledAfterFailure(); throw; }
                    FlushSettled();
                    DrainDestructionsAtSettle();
                }

                due.Clear();
                for (int i = 0; i < _members.Count; i++) if (!_members[i].Departed) _members[i].CollectDueExpiries(t, target, due);
                due.Sort(ByOrder);
                for (int k = 0; k < due.Count; k++)
                {
                    try { if (!due[k].System.Departed) due[k].System.RunExpiry(due[k].Serial, t, target); }
                    catch { FlushSettledAfterFailure(); throw; }
                    FlushSettled();
                    DrainDestructionsAtSettle();
                }
            }
            finally { due.Clear(); _scratchPool.Push(due); _instantDepth--; }
        }

        // The settle point: runs every member's notifications held until the mutation just processed settled (see
        // HoldUntilSettled). Every member flushes even if one throws; the first failure is rethrown after. A handler
        // may queue a notification on a member already drained, so the drain repeats until every queue is empty.
        internal void FlushSettled()
        {
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            bool again = true;
            while (again)
            {
                again = false;
                for (int i = 0; i < _members.Count; i++)
                {
                    if (!_members[i].HasSettled) continue;
                    again = true;
                    try { _members[i].FlushSettled(); }
                    catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                }
            }
            first?.Throw();
        }

        // The mutation threw: still deliver what it settled, but let the original failure propagate (the caller rethrows).
        private void FlushSettledAfterFailure()
        {
            try { FlushSettled(); }
            catch (Exception) { /* the mutation's own failure wins */ }
        }

        private void RunDueWaits(double t, double target)
        {
            while (true)
            {
                GameplayEffectsSystem first = null;
                long firstOrder = long.MaxValue;
                for (int i = 0; i < _members.Count; i++)
                    if (!_members[i].Departed && _members[i].FirstDueWait(t, target, out long order) && order < firstOrder) { first = _members[i]; firstOrder = order; }
                if (first == null) return;
                try { first.RunFirstDueWait(t, target); }
                catch { FlushSettledAfterFailure(); throw; }
                FlushSettled();
                DrainDestructionsAtSettle();
            }
        }
    }
}
