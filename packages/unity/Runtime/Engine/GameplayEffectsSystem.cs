using System;
using System.Collections.Generic;
using Jbltx.Ugas.Cues;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>
    /// Manages a controller's gameplay effects (SPEC §9). Instant effects mutate base values
    /// immediately; HasDuration / Infinite effects are tracked as pooled
    /// <see cref="ActiveGameplayEffect"/> records and advanced over time. Re-homes the validated
    /// Instant/periodic/expiry logic onto Unity-native types.
    /// </summary>
    /// <remarks>
    /// Active-effect records are pooled to avoid per-application allocations. All three execution
    /// policies are wired: <see cref="ExecutionPolicy.RunInParallel"/> (independent instances),
    /// <see cref="ExecutionPolicy.RunInMerge"/> (fold into the existing instance: modifiers once, end at the later end),
    /// and <see cref="ExecutionPolicy.RunInSequence"/> (queue behind the active instance, promoted on
    /// expiry). Custom Executions (calculation classes) remain stubbed (see TODO in Execute).
    /// </remarks>
    public sealed partial class GameplayEffectsSystem
    {
        private readonly IUgasRuntime _runtime;
        private readonly List<ActiveGameplayEffect> _active = new List<ActiveGameplayEffect>();
        private readonly Stack<ActiveGameplayEffect> _pool = new Stack<ActiveGameplayEffect>();
        // RunInSequence: instances queued behind the active one, promoted to active on its expiry.
        private readonly List<ActiveGameplayEffect> _pending = new List<ActiveGameplayEffect>();
        // Held as a long so the sequence can reach int.MaxValue without wrapping; NextHandle refuses past it.
        private long _nextHandle = 1;

        /// <summary>The greatest effect handle this system has issued (§9.9, §14.2 <c>LastEffectHandle</c>); 0 before any.</summary>
        public int LastHandle => (int)(_nextHandle - 1);

        // §9.9: handles are positive ints and never wrap. Checked before an application changes anything.
        private void EnsureHandleLeft()
        {
            if (_nextHandle > int.MaxValue) throw new UgasException("No effect handle is left: the handle sequence is at int.MaxValue (§9.9).");
        }

        private int NextHandle()
        {
            EnsureHandleLeft();
            return (int)_nextHandle++;
        }

        // The last ActiveGameplayEffect.Serial issued; serials are never reused.
        private long _lastSerial;

        /// <summary>The handle of the live (running or waiting) instance with this serial, or 0 when it has ended.</summary>
        // The identity of the running or waiting instance under `handle`, or 0 when there is none.
        internal long SerialOfHandle(int handle)
        {
            if (handle == 0) return 0;
            for (int i = 0; i < _active.Count; i++) if (_active[i].Handle == handle) return _active[i].Serial;
            for (int i = 0; i < _pending.Count; i++) if (_pending[i].Handle == handle) return _pending[i].Serial;
            return 0;
        }

        internal int HandleOfInstance(long serial)
        {
            if (serial == 0) return 0;
            for (int i = 0; i < _active.Count; i++) if (_active[i].Serial == serial) return _active[i].Handle;
            for (int i = 0; i < _pending.Count; i++) if (_pending[i].Serial == serial) return _pending[i].Handle;
            return 0;
        }

        // §14.4 step 2 / §12.4: a running instance moved to another handle keeps its looping cues, and the restore
        // sends no notification for the move: the host brings its loops to the restored state from GetActiveCues.
        // Retained instances moved off a saved handle by BeginRestoreHandles, with their old handle; they take
        // new handles in EndRestoreHandles.
        private readonly List<(ActiveGameplayEffect record, int from)> _movedOnRestore = new List<(ActiveGameplayEffect, int)>();

        /// <summary>
        /// Starts the handle part of a restore (SPEC §14.4 step 2), after <see cref="ClearForRestore"/>. The restored
        /// state owns its saved handles: a retained instance (runtime-generated, §9.7, or region-applied, §17.4) on one
        /// of them is taken off it until <see cref="EndRestoreHandles"/>. The handle sequence goes to
        /// <paramref name="last"/>, also when that is lower than the last handle issued here (handles issued after the
        /// capture belong to the replaced state and may be issued again), but never below a retained instance's handle.
        /// </summary>
        internal void BeginRestoreHandles(ICollection<int> saved, int last)
        {
            _movedOnRestore.Clear();
            int temp = 0;
            void Take(ActiveGameplayEffect a)
            {
                if (saved.Contains(a.Handle))
                {
                    _movedOnRestore.Add((a, a.Handle));
                    a.Handle = --temp; // never a valid handle, so no restored record or lookup meets it
                    Gate?.MoveEffectGrants(a, a.Handle);
                }
                else if (a.Handle > last) last = a.Handle;
            }
            for (int i = 0; i < _active.Count; i++) Take(_active[i]);
            for (int i = 0; i < _pending.Count; i++) Take(_pending[i]);
            _nextHandle = (long)last + 1;
        }

        // §14.4 step 2: a retained instance a saved record folds into (RunInMerge) is that record's instance, so it
        // takes the record's saved handle; its handle holders follow it.
        private void AdoptSavedHandle(ActiveGameplayEffect a, int handle)
        {
            if (handle <= 0 || a.Handle == handle) return;
            int moved = _movedOnRestore.FindIndex(m => m.record == a);
            if (moved >= 0) _movedOnRestore.RemoveAt(moved);
            a.Handle = handle;
            Gate?.MoveEffectGrants(a, handle);
        }

        /// <summary>
        /// Ends the handle part of a restore (SPEC §14.4 step 2): the instances taken off a saved handle take new
        /// handles above the restored sequence, and their grants and handle holders follow them.
        /// </summary>
        internal void EndRestoreHandles()
        {
            var moved = new List<(ActiveGameplayEffect record, int from)>(_movedOnRestore);
            _movedOnRestore.Clear();
            foreach (var (a, from) in moved)
            {
                if (a.Handle >= 0) continue; // removed during the restore: its record is gone or reused
                int to = NextHandle();
                a.Handle = to;
                Gate?.MoveEffectGrants(a, to);
            }
        }

        // Every float timing input (durations, tick deltas, v1 snapshot accumulators) widens through
        // this one conversion, so the same float always maps to the same double: a Tick of exactly a
        // duration lands on its expiry. It goes through decimal, which keeps the float's shortest
        // decimal of up to 7 significant digits (0.1f -> 0.1, not 0.100000001490116) and does not
        // allocate, so it is safe per frame. Values decimal cannot hold with that precision (non-finite,
        // beyond 1e15, below 1e-20) widen directly. Periods are authored as doubles and need no widening.
        internal static double ToTime(float value)
        {
            if (float.IsNaN(value) || float.IsInfinity(value)) return value;
            float abs = Math.Abs(value);
            if (abs > 1e15f || abs < 1e-20f) return value;
            return (double)(decimal)value;
        }

        // The effects clock's time resolution (§9.3 rule 7): two due times are the same instant when they differ by at
        // most 1e-15 of the clock (at least 1e-15), a few ulps of double rounding at any magnitude. It scales only with
        // the clock: never with an effect's interval, how long it has been active or its execution count. Live play
        // and OfflineAdvance both use this one function, so they decide every near-coincidence alike. The clock itself
        // belongs to the UgasWorld (§9.3 rule 4).
        internal static double TimeResolution(double clock) => 1e-15 * Math.Max(1.0, Math.Abs(clock));

        internal static double InstantTolerance(ActiveGameplayEffect a, double t) => TimeResolution(t);

        // An event is in the instant at `at` when due <= at + tol; it belongs to `target` instead (and
        // stays pending) when due + tol >= target. Pass +Infinity as target when nothing is deferred.
        // OfflineAdvance groups its events into instants with this same rule.
        internal static bool InInstant(double due, double at, double target)
        {
            if (double.IsInfinity(due)) return false;
            return due <= at + TimeResolution(at) && (double.IsPositiveInfinity(target) || due + TimeResolution(target) < target);
        }

        // An event that opens an instant before `target`: it is not in the target instant (§9.3 rule 4).
        internal static bool BeforeTarget(double due, double target) => due + TimeResolution(target) < target;

        private static bool InInstant(ActiveGameplayEffect a, double due, double at, double target) => InInstant(due, at, target);

        private static bool ExecutionDue(ActiveGameplayEffect a, double at, double target) => InInstant(a, a.NextExecutionAt, at, target);
        private static bool ExpiryDue(ActiveGameplayEffect a, double at, double target) => a.HasDuration && InInstant(a, a.ExpiresAt, at, target);

        /// <summary>Raised when an Instant effect executes or a periodic tick fires (effect, level).</summary>
        public event Action<GameplayEffectDefinition, int> OnEffectExecuted;

        /// <summary>
        /// Raised for each distinct <c>GameplayCue.*</c> tag of an effect (SPEC §12.4): Execute on an instant /
        /// periodic execution (handle -1). Add and Remove follow the count of the running instances on this GC that
        /// carry the tag: Add when it goes 0 → 1 (handle = the instance that started), Remove when it goes 1 → 0
        /// (handle = the instance whose end took it to 0). Carries tags only — never presentation assets.
        /// </summary>
        public event Action<string, CueNotifyType, int> OnCue;

        /// <summary>
        /// Raised for every effect event: applied, executed, expired, removed, merged, queued, rejected.
        /// Each carries its due time on <see cref="Now"/>'s clock.
        /// </summary>
        public event Action<EffectEvent> OnEffectEvent;

        /// <summary>
        /// The effects clock: the sum of every <see cref="Tick"/> delta, in tick-time units (§9.2).
        /// Every instance is scheduled on it in absolute time (activation, next execution, expiry).
        /// </summary>
        /// <remarks>
        /// Executions, expiries and ability-task waits (§10.7) due exactly at <see cref="Now"/> are still pending after a Tick ends:
        /// they run at the start of the next Tick, or on <see cref="CloseInstant"/>. This is what lets an
        /// application or removal made at an instant come before that instant's executions and expiries
        /// (§9.3 rules 4 and 6). A read between two ticks can therefore show at most one instant pending.
        /// </remarks>
        public double Now => World.Now;

        /// <summary>
        /// The world whose clock this system runs on (§9.3 rule 4). A new system has a world of its own;
        /// <see cref="UgasWorld.Add(UgasController)"/> moves it into a shared one.
        /// </summary>
        public UgasWorld World { get; internal set; }

        // Events are buffered while a public operation mutates state and flushed once the outermost
        // operation has committed, so a subscriber that applies/removes effects never sees (or breaks)
        // a half-done mutation. Operations a subscriber starts during a flush append to the same buffer.
        private readonly List<Action> _eventBuffer = new List<Action>();
        private int _opDepth;
        private bool _flushing;

        internal bool MuteEffectEvents;

        private void Emit(EffectEventKind kind, GameplayEffectDefinition effect, int handle, double dueTime)
        {
            // A world load regenerates configuration effects silently (§14.6: no effect event).
            if (MuteEffectEvents) return;
            var e = new EffectEvent(kind, effect != null ? effect.EffectName : null, handle, dueTime);
            if (kind == EffectEventKind.Rejected && _batchDepth > 0) _batchRejections.Add(effect);
            Action n = () => OnEffectEvent?.Invoke(e);
            // The events of one instance keep their order across a nested area application (§17.3 rule 6).
            if (handle != 0) n = Keyed("e" + handle.ToString(System.Globalization.CultureInfo.InvariantCulture), n);
            _eventBuffer.Add(n);
        }

        // §17.3 rule 6: the instance or tag a held lifecycle or tag notification is about. Per-target dispatch runs one
        // only when no notification of the same key is held before the mark or being delivered, as it does for cues.
        private readonly Dictionary<Action, string> _orderKeys = new Dictionary<Action, string>();
        private readonly List<string> _deliveringKeys = new List<string>();

        // The controller's own held notifications (its transaction's), checked with the system's.
        internal Func<string, HashSet<Action>, bool> KeyHeldOutside;

        internal Action Keyed(string key, Action body)
        {
            Action n = null;
            n = () =>
            {
                _orderKeys.Remove(n);
                _deliveringKeys.Add(key);
                try { body(); }
                finally { _deliveringKeys.RemoveAt(_deliveringKeys.Count - 1); }
            };
            _orderKeys[n] = key;
            return n;
        }

        internal void ForgetOrderKey(Action n) => _orderKeys.Remove(n);

        internal bool TryGetOrderKey(Action n, out string key) => _orderKeys.TryGetValue(n, out key);

        internal bool KeyHeldBefore(string key, HashSet<Action> before)
        {
            if (_deliveringKeys.Contains(key)) return true;
            foreach (var n in _settleBuffer)
                if (before.Contains(n) && _orderKeys.TryGetValue(n, out var k) && k == key) return true;
            for (int i = 0; i < _eventBuffer.Count; i++)
                if (before.Contains(_eventBuffer[i]) && _orderKeys.TryGetValue(_eventBuffer[i], out var k) && k == key) return true;
            return KeyHeldOutside != null && KeyHeldOutside(key, before);
        }

        // Execution and cue notifications run inline (subscribers see each periodic step as it happens), except
        // inside a caller-level batch or while held events are flushing: there they join the event buffer, so no
        // subscriber runs mid-commit and a cue raised by a subscriber cannot overtake one still held (Add before Remove).
        private void Raise(Action notification)
        {
            if (_batchDepth > 0 || _flushing) _eventBuffer.Add(notification);
            else notification();
        }

        // Holds a notification until the current operation commits (inline when none is open).
        internal void Hold(Action notification)
        {
            if (_opDepth > 0 || _flushing) _eventBuffer.Add(notification);
            else notification();
        }

        // Notifications that wait only for the effect mutation that raised them (a tag change, §9.8 rules 1 and 4).
        // While the world processes an instant (UgasWorld.ProcessInstant, the only settle point) they run once each
        // due wait, execution or expiry settles, before the instant goes on, so a handler sees (and applies at) the
        // instant it happened whatever the tick size (§9.3); otherwise they join the operation's held events.
        private readonly Queue<Action> _settleBuffer = new Queue<Action>();

        internal void HoldUntilSettled(Action notification)
        {
            if (World.ProcessingInstant && _opDepth > 0 && _batchDepth == 0 && !_flushing) _settleBuffer.Enqueue(notification);
            else Hold(notification);
        }

        // Runs the notifications held until the last mutation settled (handlers may add more; they run too). Each
        // one is dequeued before it runs, so a drain re-entered from a handler never runs an entry twice. Every
        // entry runs even if one throws; the first failure is rethrown once the buffer is empty.
        internal bool HasSettled => _settleBuffer.Count > 0;

        internal void FlushSettled()
        {
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            while (_settleBuffer.Count > 0)
            {
                var notification = _settleBuffer.Dequeue();
                try { notification(); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            first?.Throw();
        }

        // §12.4: a loop Add or Remove is decided at the moment its tag's count changes and queued then, so the host
        // sees each tag's notifications in the order the count produced them, whatever a callback does meanwhile.
        // Inline, the queue drains once the change that queued it is complete (a callback's own changes queue
        // behind it); inside a batch, during a flush, or behind a held notification of the same tag, it joins the
        // event buffer instead, after anything still queued.
        private void QueueCue(string tag, CueNotifyType type, int handle)
        {
            Action n = null;
            // In flight from the moment it starts, on every delivery path: a nested cue of its tag waits behind it.
            n = () =>
            {
                _heldCues.Remove(n);
                _deliveringCues.Add(tag);
                try { OnCue?.Invoke(tag, type, handle); }
                finally { _deliveringCues.RemoveAt(_deliveringCues.Count - 1); }
            };
            if (_batchDepth > 0 || _flushing || HasHeldCue(tag))
            {
                MoveQueuedCuesToBuffer();
                _eventBuffer.Add(n);
                _heldCues[n] = tag;
            }
            else _cueQueue.Add((n, tag));
        }

        private readonly List<(Action n, string tag)> _cueQueue = new List<(Action, string)>();
        private bool _drainingCues;

        // Already decided: a batch rollback after this point does not take them back.
        private readonly HashSet<Action> _keptCues = new HashSet<Action>();

        private void MoveQueuedCuesToBuffer()
        {
            for (int i = 0; i < _cueQueue.Count; i++)
            {
                _eventBuffer.Add(_cueQueue[i].n);
                _heldCues[_cueQueue[i].n] = _cueQueue[i].tag;
                _keptCues.Add(_cueQueue[i].n);
            }
            _cueQueue.Clear();
        }

        // While > 0 a removal is tearing an instance down: its Remove stays queued until its tags and grants are
        // released, so a nested operation's drain cannot deliver it early.
        private int _cueHold;

        // Runs the queued cue notifications in order. Every one runs even if one throws; the first failure is
        // returned, not thrown, so the caller finishes its operation's gameplay steps before rethrowing it.
        private System.Runtime.ExceptionServices.ExceptionDispatchInfo DrainCuesCaptured()
        {
            if (_drainingCues || _cueHold > 0) return null;
            _drainingCues = true;
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            try
            {
                while (_cueQueue.Count > 0)
                {
                    var (n, tag) = _cueQueue[0];
                    _cueQueue.RemoveAt(0);
                    try { n(); }
                    catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                }
            }
            finally { _drainingCues = false; }
            return first;
        }

        // Loop notifications waiting in the event buffer, with their cue tag: a later one of the same tag waits
        // behind them, so it cannot overtake them.
        private readonly Dictionary<Action, string> _heldCues = new Dictionary<Action, string>();

        private bool HasHeldCue(string tag)
        {
            foreach (var t in _heldCues.Values) if (t == tag) return true;
            return false;
        }

        // §12.4: the effect's distinct cue tags, in GameplayCues order (a tag listed twice counts once).
        private static List<string> DistinctCues(GameplayEffectDefinition effect)
        {
            var cues = effect.GameplayCues;
            var distinct = new List<string>(cues.Count);
            for (int i = 0; i < cues.Count; i++) if (!distinct.Contains(cues[i])) distinct.Add(cues[i]);
            return distinct;
        }

        // §12.4: true when a counted running instance other than `except` carries the cue tag (the count is at least
        // 1 without it). The count is read from the running set itself, so a restore, which replaces that set without
        // a notification (§14.4), leaves it rebuilt from the restored state.
        private bool OtherInstanceCarries(string tag, ActiveGameplayEffect except)
        {
            for (int i = 0; i < _active.Count; i++)
            {
                var a = _active[i];
                if (a == except || a.CuesPending) continue;
                var cues = a.Definition.GameplayCues;
                for (int c = 0; c < cues.Count; c++) if (cues[c] == tag) return true;
            }
            return false;
        }

        // §12.4: an instance that started running counts its cue tags now and queues an Add for each it took 0 → 1,
        // all decided before any callback runs. If a callback ended it first, it never counted and sends nothing.
        // A subscriber failure is returned, not thrown, so the caller finishes the application first.
        private System.Runtime.ExceptionServices.ExceptionDispatchInfo StartLoopCues(ActiveGameplayEffect record, long serial, int handle)
        {
            if (record.Serial != serial || record.Handle != handle || !record.CuesPending || !_active.Contains(record)) return null;
            record.CuesPending = false;
            var cues = DistinctCues(record.Definition);
            for (int i = 0; i < cues.Count; i++)
                if (!OtherInstanceCarries(cues[i], record)) QueueCue(cues[i], CueNotifyType.Add, handle);
            return DrainCuesCaptured();
        }

        /// <summary>
        /// True while an effects operation (an application, removal, Tick or CloseInstant, including the event
        /// subscribers, cue callbacks and wait continuations it runs before it commits) is in progress. False
        /// during the post-commit event flush.
        /// </summary>
        public bool OperationInProgress => World.OperationInProgress;

        // This system's own share of OperationInProgress: an operation of its own is open or flushing.
        // Whether a record is still the live instance it was when it carried `serial` (records are pooled and reused).
        internal bool IsLive(ActiveGameplayEffect a, long serial) =>
            a != null && a.Serial == serial && (_active.Contains(a) || _pending.Contains(a));

        internal bool OwnOperationOpen => _opDepth > 0;
        internal bool Flushing => _flushing;

        // Set when the owning controller is destroyed: the world no longer advances this system, even
        // while its removal from the world waits for an in-flight operation to settle.
        internal bool Departed;
        // The shared world a destroyed controller left, so a scene with no instance left still knows its clock.
        internal UgasWorld LeftWorld;
        // When it departed, in the order of every departure: the last one of a scene tells the scene's clock.
        internal long DepartureOrder;

        internal void BeginOp() => _opDepth++;

        internal void EndOp()
        {
            if (!CloseOp()) return;
            // A subscriber may move the controller to another world during the flush: the requests stay in this one.
            var world = World;
            try { FlushHeld(); }
            finally { world?.DrainDestructions(); }
        }

        // Closes one level of the operation. True when this closed the last level and the held events are now
        // this system's to flush (marked flushing, so events raised meanwhile queue behind them).
        internal bool CloseOp()
        {
            if (--_opDepth > 0 || _flushing) return false;
            _flushing = true;
            return true;
        }

        // Runs the held events after CloseOp returned true.
        internal void FlushHeld()
        {
            try
            {
                // A throwing subscriber must not drop the notifications still held behind it: every one runs,
                // and the first failure is rethrown once the buffer is drained.
                System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
                for (int i = 0; i < _eventBuffer.Count; i++)
                {
                    try { _eventBuffer[i](); }
                    catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                }
                first?.Throw();
            }
            finally
            {
                _eventBuffer.Clear();
                _heldCues.Clear();
                _keptCues.Clear();
                _flushing = false;
            }
        }

        // §17.3 rule 6: every notification this system holds before one target's application of an area application
        // begins (effect events, settled notifications, queued cues). They belong to an outer operation that may not
        // be finished (an Add cue callback runs before its application completes), so they stay held.
        internal void SnapshotHeld(HashSet<Action> into)
        {
            for (int i = 0; i < _eventBuffer.Count; i++) into.Add(_eventBuffer[i]);
            foreach (var n in _settleBuffer) into.Add(n);
            for (int i = 0; i < _cueQueue.Count; i++) into.Add(_cueQueue[i].n);
        }

        // The tags of the cues being delivered right now, nested in order (§12.4): a later cue of one of them waits behind it.
        private readonly List<string> _deliveringCues = new List<string>();

        // §12.4: a loop notification held before the mark with this tag; a later one of the same tag cannot overtake it.
        private bool HeldBefore(string tag, HashSet<Action> before)
        {
            if (_deliveringCues.Contains(tag)) return true;
            for (int i = 0; i < _eventBuffer.Count; i++)
                if (before.Contains(_eventBuffer[i]) && _heldCues.TryGetValue(_eventBuffer[i], out var t) && t == tag) return true;
            for (int i = 0; i < _cueQueue.Count; i++)
                if (before.Contains(_cueQueue[i].n) && _cueQueue[i].tag == tag) return true;
            return false;
        }

        // §17.3 rule 6: runs one notification one target's application held since the mark (`before`), so it is told
        // of its application before the next target's begins, even while an outer operation (a world instant, a task,
        // an effect-event flush, a cue drain) stays open. False when none is left. Settled notifications first, then
        // effect events, then queued cues, each in its own order; a loop notification whose tag has one held before the
        // mark stays held with everything behind it (§12.4). An area application is refused while any commit is in
        // progress (§8.8.3), so what it held cannot be rolled back; the check only keeps that true if one were open.
        internal bool DispatchOneHeldSince(HashSet<Action> before, ref System.Runtime.ExceptionServices.ExceptionDispatchInfo first)
        {
            if (World != null && World.AnyCommitting()) return false;
            foreach (var n in _settleBuffer)
            {
                if (before.Contains(n)) continue;
                if (_orderKeys.TryGetValue(n, out var key) && KeyHeldBefore(key, before)) break;
                var all = _settleBuffer.ToArray();
                _settleBuffer.Clear();
                for (int i = 0; i < all.Length; i++) if (all[i] != n) _settleBuffer.Enqueue(all[i]);
                Run(n, ref first);
                return true;
            }
            for (int i = 0; i < _eventBuffer.Count; i++)
            {
                var n = _eventBuffer[i];
                if (before.Contains(n)) continue;
                if (_heldCues.TryGetValue(n, out var tag) && HeldBefore(tag, before)) break;
                if (_orderKeys.TryGetValue(n, out var key) && KeyHeldBefore(key, before)) break;
                _eventBuffer.RemoveAt(i);
                _keptCues.Remove(n);
                // As in a flush: loop notifications its subscribers raise queue behind it.
                bool wasFlushing = _flushing;
                _flushing = true;
                try { Run(n, ref first); }
                finally { _flushing = wasFlushing; _heldCues.Remove(n); }
                return true;
            }
            // A removal tearing an instance down keeps its queued cues until its tags and grants are released.
            if (_cueHold > 0) return false;
            for (int i = 0; i < _cueQueue.Count; i++)
            {
                var (n, tag) = _cueQueue[i];
                if (before.Contains(n)) continue;
                if (HeldBefore(tag, before)) break;
                _cueQueue.RemoveAt(i);
                Run(n, ref first);
                return true;
            }
            return false;
        }

        private static void Run(Action n, ref System.Runtime.ExceptionServices.ExceptionDispatchInfo first)
        {
            try { n(); }
            catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
        }

        // A caller-level transaction (the §8.4 commit): events raised inside it are held until it ends.
        private int _batchDepth;
        internal void BeginBatch() { _batchDepth++; BeginOp(); }
        internal void EndBatch()
        {
            // A throwing condition continuation must not leave the op open: the held events still flush,
            // and the first failure is rethrown once both ran.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            if (--_batchDepth == 0)
            {
                _batchRejections.Clear();
                try { AfterEvent(); }
                catch (Exception e) { first = System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            try { EndOp(); }
            catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            first?.Throw();
        }

        // Definitions refused inside the current batch, in order: a commit reads them to tell whether its
        // cost or cooldown application was refused (§8.4 failed commit).
        private readonly List<GameplayEffectDefinition> _batchRejections = new List<GameplayEffectDefinition>();
        internal int BatchMark => _eventBuffer.Count;
        internal int RejectionMark => _batchRejections.Count;
        internal bool RejectedSince(int mark, GameplayEffectDefinition effect)
        {
            for (int i = mark; i < _batchRejections.Count; i++) if (_batchRejections[i] == effect) return true;
            return false;
        }

        /// <summary>Drops the events held since <paramref name="mark"/>: the batch's work there was rolled back.</summary>
        internal void DiscardHeldSince(int mark)
        {
            if (_batchDepth > 0 && mark < _eventBuffer.Count)
            {
                // Loop notifications already decided before the batch's work stay (see _keptCues).
                int keep = mark;
                for (int i = mark; i < _eventBuffer.Count; i++)
                {
                    var n = _eventBuffer[i];
                    if (_keptCues.Contains(n)) _eventBuffer[keep++] = n;
                    else { _heldCues.Remove(n); _orderKeys.Remove(n); }
                }
                _eventBuffer.RemoveRange(keep, _eventBuffer.Count - keep);
            }
        }

        /// <summary>True when applying <paramref name="effect"/> now would hit its §9.6 MaxInstances cap.</summary>
        internal bool AtMaxInstances(GameplayEffectDefinition effect) =>
            effect.DurationPolicy != DurationPolicy.Instant && effect.MaxInstances > 0 && effect.OverflowPolicy == OverflowPolicy.Reject
            && effect.ExecutionPolicy != ExecutionPolicy.RunInMerge && CountInstances(effect) >= effect.MaxInstances;

        /// <summary>Records an application that failed before reaching the system (e.g. a tag gate).</summary>
        public void NotifyRejected(GameplayEffectDefinition effect)
        {
            BeginOp();
            try { Emit(EffectEventKind.Rejected, effect, 0, Now); }
            finally { EndOp(); }
        }

        public GameplayEffectsSystem(IUgasRuntime runtime)
        {
            _runtime = runtime ?? throw new ArgumentNullException(nameof(runtime));
            new UgasWorld().Attach(this);
        }

        internal IUgasRuntime Runtime => _runtime;

        public IReadOnlyList<ActiveGameplayEffect> ActiveEffects => _active;

        /// <summary>
        /// The looping cue state of this GC, read without a notification (SPEC §12.4): one (tag, handle) pair for
        /// each cue tag whose count is at least 1, naming the running instance that carries it and became active
        /// first, in the order those instances became active (two tags of one instance in GameplayCues order).
        /// Reading it sends nothing.
        /// A restore sends no cue notification (§14.4): a host brings its looping cues to the restored state from
        /// this list, once it has handled every notification sent before the restore.
        /// </summary>
        public List<(string Tag, int Handle)> GetActiveCues()
        {
            var running = new List<ActiveGameplayEffect>(_active);
            running.Sort((x, y) => x.ActivationOrder.CompareTo(y.ActivationOrder));
            var cues = new List<(string, int)>();
            var seen = new HashSet<string>();
            foreach (var a in running)
                foreach (var tag in a.Definition.GameplayCues)
                    if (seen.Add(tag)) cues.Add((tag, a.Handle));
            return cues;
        }

        // §9.8 rule 4: instances whose removal has begun. They are no longer instances of their effect (not in
        // ActiveEffects), but their modifiers still count until their grants are gone (step 3), so an attribute
        // recalculated by a callback the grant teardown runs reads them.
        private readonly List<ActiveGameplayEffect> _ending = new List<ActiveGameplayEffect>();
        internal IReadOnlyList<ActiveGameplayEffect> EndingEffects => _ending;

        // While > 0 an instance's teardown has yet to emit its cue removals: a restore from one of its callbacks,
        // including a Remove cue handler, would reuse its handle and have the rest of those removals stop the
        // reapplied effect's loops (#106).
        private int _teardowns;
        internal bool TearingDown => _ending.Count > 0 || _teardowns > 0;

        // The owning controller's commit gate (see UgasController.DeferWhileCommitting), or null.
        internal UgasController Gate => _runtime as UgasController;

        // §4.3, §14.4.1: a restore into a destroyed GC is refused and changes nothing.
        private void ThrowIfDestroyed(string operation)
        {
            var gc = Gate;
            if (!(gc is null) && gc.IsDestroyed)
                throw new SnapshotRefusedException("unknown-reference", operation + " into a destroyed controller (§4.3).");
        }

        // §14.3.2: every path that makes an instance active or queued (apply, merge, RestoreActive, RestoreQueued;
        // promotion moves an instance already tracked) registers its source here, so the source keeps its values
        // for this owner when destroyed even if no recalculation reads it first.
        private void TrackLateSource(GameplayEffectDefinition effect, IUgasRuntime source) => Gate?.TrackLateSource(effect, source);

        // A restored record's saved handle (§14.4 step 2): never one a live instance holds, and the sequence moves past
        // it so no later application is issued it again (§9.9). Checked before anything changes.
        private void ClaimRestoredHandle(int handle)
        {
            if (handle < 0) throw new ArgumentOutOfRangeException(nameof(handle), "An effect handle is a positive integer.");
            if (handle == 0) return;
            if (IsLive(handle)) throw new ArgumentException($"Effect handle {handle} is already held by a live instance.", nameof(handle));
            if (handle == int.MaxValue) throw new ArgumentOutOfRangeException(nameof(handle), "No effect handle is left above it.");
            if (handle >= _nextHandle) _nextHandle = (long)handle + 1;
        }

        private bool IsLive(int handle)
        {
            for (int i = 0; i < _active.Count; i++) if (_active[i].Handle == handle) return true;
            for (int i = 0; i < _pending.Count; i++) if (_pending[i].Handle == handle) return true;
            return false;
        }

        /// <summary>RunInSequence instances waiting behind a running one, in queue order (§9.6).</summary>
        public IReadOnlyList<ActiveGameplayEffect> QueuedEffects => _pending;

        /// <summary>
        /// Applies an effect. Instant effects mutate base values and return null; HasDuration /
        /// Infinite effects are tracked and the live (pooled) record is returned. Returns null when an
        /// <see cref="OnEffectEvent"/> subscriber removed the new instance before this call returned.
        /// </summary>
        public ActiveGameplayEffect ApplyEffect(GameplayEffectDefinition effect, int level = 1, int instigatorId = -1, IUgasRuntime source = null,
            IReadOnlyDictionary<string, float> setByCaller = null)
            => ApplyEffect(effect, level, instigatorId, source, setByCaller, out _);

        // As ApplyEffect, but `instance` is the committed instance's Serial (0 for none): a new or queued
        // instance's own, or for a RunInMerge the existing instance it folded into. It is assigned as
        // soon as the instance is inserted (or merged), before any tag, cue, attribute or effect-event callback
        // runs, so a caller that must track the instance still gets it when one of those callbacks throws.
        internal ActiveGameplayEffect ApplyEffect(GameplayEffectDefinition effect, int level, int instigatorId, IUgasRuntime source,
            IReadOnlyDictionary<string, float> setByCaller, out long instance, List<long> regionApplied = null, ApplyContext context = default)
        {
            if (effect == null) throw new ArgumentNullException(nameof(effect));
            instance = 0;
            if (Gate is not null && Gate.RefusesApplication(effect, source, context)) return null;
            // The context is this application's: a nested application a callback makes has its own, and this one's is
            // back once that returns.
            var outer = _context;
            // §9.5 rule 3: an application of an effect with an execution holds a stream. The controller draws it before
            // the tests of §9.1; an application made on this system directly draws it here, from the target's
            // controller stream.
            if (effect.HasExecution && !context.Seeded && Gate is not null)
            {
                context.Stream = new Jbltx.Ugas.Prediction.UgasRandom(Gate.DrawFromControllerStream(), 0);
                context.Seeded = true;
            }
            _context = context;
            try { return ApplyEffectScoped(effect, level, instigatorId, source, setByCaller, out instance, regionApplied); }
            finally { _context = outer; }
        }

        /// <summary>
        /// What an application carries beyond its arguments, set on the record it makes as that record is inserted,
        /// before any event or callback can see it: the source ability (§9.9), and for an application an expiry makes
        /// (§9.2) its instant (rule 7) and whether it has no instigator (rule 4).
        /// </summary>
        internal struct ApplyContext
        {
            public string SourceAbility;
            public bool ByExpiry;
            public bool NoInstigator;
            /// <summary>The activation whose Commit or task makes the application (§9.5 rule 3); null: none.</summary>
            public ActivationStream Applier;
            /// <summary>Whether <see cref="Stream"/> holds the effect stream the application already drew (§9.5 rule 3).</summary>
            public bool Seeded;
            /// <summary>The application's effect stream: the stream of its derived seed and Sub 0.</summary>
            public Jbltx.Ugas.Prediction.UgasRandom Stream;
        }

        private ApplyContext _context;

        // Sets the context of the application in progress on a record it inserts.
        private void TakeContext(ActiveGameplayEffect a, bool regionApplied)
        {
            // §9.5 rule 3: a new instance (running or waiting) holds the stream its application drew.
            if (_context.Seeded) { a.StreamValue = _context.Stream; a.HasStreamValue = true; }
            a.NoInstigator = regionApplied || _context.NoInstigator;
            a.SourceAbility = _context.SourceAbility;
            if (_context.ByExpiry) a.ExpiryAppliedAt = Now;
        }

        private ActiveGameplayEffect ApplyEffectScoped(GameplayEffectDefinition effect, int level, int instigatorId, IUgasRuntime source,
            IReadOnlyDictionary<string, float> setByCaller, out long instance, List<long> regionApplied)
        {
            ActiveGameplayEffect result;
            instance = 0;
            // §8.4/§8.8.3: a commit cannot stage removals, and its rollback cannot restore a removed record, so an
            // application that removes other instances (§9.1) is refused while an ability commit is in progress.
            if (effect.RemoveEffectsWithTags.Count > 0) Gate?.ThrowIfCommitting("An application with RemoveEffectsWithTags");
            if (effect.DurationPolicy != DurationPolicy.Instant) TrackLateSource(effect, source);
            BeginOp();
            try
            {
                // Success is this application's own: a nested application a callback rejects does not fail it.
                bool applied = false;
                System.Runtime.ExceptionServices.ExceptionDispatchInfo fail = null;
                // A notification failure after the application committed must not skip its removals: it is
                // rethrown once they are done.
                try { result = ApplyEffectCore(effect, level, instigatorId, source, setByCaller, ref instance, regionApplied, ref applied); }
                catch (Exception e) when (applied || instance != 0)
                {
                    fail = System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e);
                    result = null;
                }
                try { AfterEvent(); }
                catch (Exception e) { fail ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                // §9.1: a successful application (applied, merged, queued or refreshed) then removes the matching
                // instances, in the same operation; a failed one removes nothing.
                if ((applied || instance != 0) && effect.RemoveEffectsWithTags.Count > 0)
                {
                    var removeFail = RemoveWithTags(effect);
                    fail ??= removeFail;
                }
                fail?.Throw();
            }
            finally { EndOp(); }
            // A subscriber may have removed the instance during the flush; its pooled record may now be another effect's.
            if (result != null && (result.Serial != instance || (!_active.Contains(result) && !_pending.Contains(result)))) return null;
            return result;
        }

        // §9.1 removal on application: the instances of other effects whose GrantedTags or EffectTags match a listed
        // tag (or a descendant of one, whole segments, §7.3), never a generated effect (§9.7). Removed together
        // (§9.6 rule 5): the waiting ones in the order they were applied, then the running ones in the order they
        // became active. One that has ended when its turn comes is skipped. A throwing callback does not stop the
        // removals: the first failure is returned once every target is done.
        private System.Runtime.ExceptionServices.ExceptionDispatchInfo RemoveWithTags(GameplayEffectDefinition applying)
        {
            var listed = applying.RemoveEffectsWithTags;
            return RemoveTogether(d => MatchesRemoval(d, applying, listed));
        }

        /// <summary>
        /// Removes every active and queued instance of the named effect, whoever applied it (§10.8 RemoveEffectFromOwner,
        /// the §9.6 instance key), as instances removed together (§9.6 rule 5): no waiting instance starts. Generated
        /// instances (§9.7) are never matched. Returns true when at least one was removed.
        /// </summary>
        internal bool RemoveAllByName(string effectName)
        {
            if (string.IsNullOrEmpty(effectName)) return false;
            bool any = false;
            for (int i = 0; i < _pending.Count && !any; i++) any = Named(_pending[i], effectName);
            for (int i = 0; i < _active.Count && !any; i++) any = Named(_active[i], effectName);
            if (Gate is not null && Gate.DeferWhileCommitting(() => RemoveAllByName(effectName))) return any;
            if (!any) return false;
            BeginOp();
            try { RemoveTogether(d => d != null && d.EffectName == effectName, derivedToo: false)?.Throw(); }
            finally { EndOp(); }
            return true;
        }

        private static bool Named(ActiveGameplayEffect a, string effectName)
            => !a.IsDerived && a.Definition != null && a.Definition.EffectName == effectName;

        // §9.6 rule 5: removes the matching instances together: the waiting ones in the order they were applied (so
        // none is promoted), then the running ones in the order they became active. One that has ended when its turn
        // comes is skipped. A throwing callback does not stop the removals: the first failure is returned at the end.
        private System.Runtime.ExceptionServices.ExceptionDispatchInfo RemoveTogether(Func<GameplayEffectDefinition, bool> match, bool derivedToo = true)
        {
            var set = new List<ActiveGameplayEffect>();
            for (int i = 0; i < _pending.Count; i++)
                if ((derivedToo || !_pending[i].IsDerived) && match(_pending[i].Definition)) set.Add(_pending[i]);
            var running = new List<ActiveGameplayEffect>();
            for (int i = 0; i < _active.Count; i++)
                if ((derivedToo || !_active[i].IsDerived) && match(_active[i].Definition)) running.Add(_active[i]);
            running.Sort((a, b) => a.ActivationOrder.CompareTo(b.ActivationOrder));
            set.AddRange(running);
            var serials = new long[set.Count];
            for (int i = 0; i < set.Count; i++) serials[i] = set[i].Serial;
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            for (int i = 0; i < set.Count; i++)
            {
                var a = set[i];
                // Pooled records are reused: the record must still be the same live instance.
                if (a.Serial != serials[i] || (!_active.Contains(a) && !_pending.Contains(a))) continue;
                bool removed = false;
                try { removed = RemoveEffectCore(a.Handle); }
                catch (Exception e) { removed = true; first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                if (!removed) continue;
                try { AfterEvent(); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            return first;
        }

        /// <summary>
        /// §4.3 step 3: removes every instance on this GC as instances removed together (§9.6 rule 5): the waiting ones
        /// in the order they were applied, so none starts, then the running ones in the order they became active, then
        /// the generated ones (§9.7) in a fixed order: a region's GrantedTags instances, then <paramref name="betweenGenerated"/>
        /// (the loose tags), then the rest (the OwnedTags instance). Each is an ordinary removal with its events. A
        /// throwing callback does not stop the removals: the first failure is rethrown once every instance is done.
        /// </summary>
        // Set from the start of the owning GC's destruction (§4.3): a queued RunInSequence instance is never promoted.
        internal bool SuppressPromotion;

        // §4.3 step 6: the observers have received the cleanup's events; nothing is dispatched to them afterwards.
        internal void ReleaseObservers()
        {
            OnEffectExecuted = null;
            OnEffectEvent = null;
            OnCue = null;
        }

        internal void RemoveAllForDestroy(Action betweenGenerated, IReadOnlyList<GameplayEffectDefinition> regionOrder = null)
        {
            BeginOp();
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            try
            {
                var set = new List<ActiveGameplayEffect>(_pending);
                var running = new List<ActiveGameplayEffect>();
                var region = new List<ActiveGameplayEffect>();
                var generated = new List<ActiveGameplayEffect>();
                for (int i = 0; i < _active.Count; i++)
                {
                    var a = _active[i];
                    if (!a.IsDerived) running.Add(a);
                    else if (a.Definition.name == RegionGeneratedName) region.Add(a);
                    else generated.Add(a);
                }
                running.Sort((a, b) => a.ActivationOrder.CompareTo(b.ActivationOrder));
                // A region's instance goes in the order the regions are declared (§17.4), not the order they were entered.
                int RegionRank(ActiveGameplayEffect a)
                {
                    int r = -1;
                    if (regionOrder != null) for (int i = 0; i < regionOrder.Count && r < 0; i++) if (regionOrder[i] == a.Definition) r = i;
                    return r < 0 ? int.MaxValue : r;
                }
                region.Sort((a, b) =>
                {
                    int c = RegionRank(a).CompareTo(RegionRank(b));
                    return c != 0 ? c : a.ActivationOrder.CompareTo(b.ActivationOrder);
                });
                generated.Sort((a, b) => a.ActivationOrder.CompareTo(b.ActivationOrder));
                set.AddRange(running);
                set.AddRange(region);
                RemoveForDestroy(set, ref first);
                try { betweenGenerated?.Invoke(); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                RemoveForDestroy(generated, ref first);
            }
            finally
            {
                try { EndOp(); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            first?.Throw();
        }

        internal const string RegionGeneratedName = "GE_Generated_RegionGrantedTags";

        private void RemoveForDestroy(List<ActiveGameplayEffect> set, ref System.Runtime.ExceptionServices.ExceptionDispatchInfo first)
        {
            var serials = new long[set.Count];
            for (int i = 0; i < set.Count; i++) serials[i] = set[i].Serial;
            for (int i = 0; i < set.Count; i++)
            {
                var a = set[i];
                if (a.Serial != serials[i] || (!_active.Contains(a) && !_pending.Contains(a))) continue;
                bool removed = false;
                try { removed = RemoveEffectCore(a.Handle); }
                catch (Exception e) { removed = true; first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                if (!removed) continue;
                try { AfterEvent(); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
        }

        private static bool MatchesRemoval(GameplayEffectDefinition effect, GameplayEffectDefinition applying, IReadOnlyList<string> listed)
        {
            if (effect == null || effect == applying || effect.IsGenerated) return false;
            return AnyMatches(effect.GrantedTags, listed) || AnyMatches(effect.EffectTags, listed);
        }

        private static bool AnyMatches(IReadOnlyList<string> tags, IReadOnlyList<string> listed)
        {
            for (int i = 0; i < tags.Count; i++)
                for (int j = 0; j < listed.Count; j++)
                {
                    string t = tags[i], l = listed[j];
                    if (string.IsNullOrEmpty(t) || string.IsNullOrEmpty(l)) continue;
                    if (t == l || (t.Length > l.Length && t.StartsWith(l, StringComparison.Ordinal) && t[l.Length] == '.')) return true;
                }
            return false;
        }

        // Live instances of a definition on this target: active plus queued (§9.6 InstanceCount).
        private int CountInstances(GameplayEffectDefinition effect)
        {
            int n = 0;
            for (int i = 0; i < _active.Count; i++) if (_active[i].Definition == effect) n++;
            for (int i = 0; i < _pending.Count; i++) if (_pending[i].Definition == effect) n++;
            return n;
        }

        private ActiveGameplayEffect ApplyEffectCore(GameplayEffectDefinition effect, int level, int instigatorId,
            IUgasRuntime source, IReadOnlyDictionary<string, float> setByCaller, ref long instance, List<long> regionApplied,
            ref bool applied)
        {
            // §9.1 test 3 / §9.4.2: a SetByCaller magnitude whose DataTag the spec does not carry cannot be
            // evaluated, so the application fails and changes nothing; a missing key is never read as 0.
            if (!HasSetByCallerKeys(effect, setByCaller) || !CanResolveCurves(effect) || !CanCapture(effect, source))
            {
                Emit(EffectEventKind.Rejected, effect, 0, Now);
                return null;
            }

            if (effect.DurationPolicy == DurationPolicy.Instant)
            {
                // Execute throws on a calculation failure before it commits; only a notification failure after
                // the commit comes back as execFail, and then the application counts as applied (§9.1 removals).
                var execFail = Execute(effect, level, source, setByCaller, null);
                applied = true;
                Emit(EffectEventKind.Applied, effect, 0, Now);
                execFail?.Throw();
                return null;
            }

            // §9.1 test 3 (ahead of the MaxInstances test): a HasDuration effect's Duration is evaluated once,
            // when the application is made (also for an instance that then waits in a RunInSequence queue or
            // merges), and must come out finite and greater than zero, or the application fails.
            double duration = 0.0;
            if (effect.DurationPolicy == DurationPolicy.HasDuration)
            {
                duration = ToTime(_runtime.ResolveMagnitude(effect.Duration, level, source, setByCaller));
                if (!IsValidDuration(duration))
                {
                    Emit(EffectEventKind.Rejected, effect, 0, Now);
                    return null;
                }
            }

            // §9.1 test 6 / §9.3 rule 7: a Period the time resolution at this instant does not exceed is not
            // accepted. Tested here, before anything changes; every failing test has the same outcome.
            if (effect.IsPeriodic && !(TimeResolution(Now) < effect.Period.Period))
            {
                Emit(EffectEventKind.Rejected, effect, 0, Now);
                return null;
            }

            // Execution policy (§9.6) governs how re-applying an already-active effect combines.
            var existing = FindActive(effect);

            // §9.1 test 4 / §9.4.2: an application whose live magnitudes would close a dependency cycle fails and
            // changes nothing. A RunInMerge re-application is checked against the dependencies the instance would
            // have after the merge, and a failed merge leaves the instance exactly as it was. A RunInSequence
            // instance is checked when it is queued, so nothing fails when it starts running.
            var merging = existing != null && effect.ExecutionPolicy == ExecutionPolicy.RunInMerge ? existing : null;
            if (_runtime is UgasController target && target.WouldCloseDependencyCycle(effect, source, merging))
            {
                Emit(EffectEventKind.Rejected, effect, 0, Now);
                return null;
            }

            // §9.1 test 5 / §9.6 cap: at MaxInstances (active + queued), a further application fails and changes
            // nothing (§9.1). RunInMerge never holds more than one instance, so the cap does not apply.
            // Under RefreshDuration and ReplaceOldest (§9.6 "At the cap") the application is made instead.
            ActiveGameplayEffect replaced = null;
            if (effect.MaxInstances > 0 && effect.ExecutionPolicy != ExecutionPolicy.RunInMerge
                && CountInstances(effect) >= effect.MaxInstances)
            {
                switch (effect.OverflowPolicy)
                {
                    case OverflowPolicy.RefreshDuration:
                        return Refresh(effect, duration, ref instance, regionApplied);
                    case OverflowPolicy.ReplaceOldest:
                        // §8.4/§8.8.3: the replacement is a removal a rollback cannot restore.
                        Gate?.ThrowIfCommitting("A ReplaceOldest application at MaxInstances");
                        replaced = Oldest(effect);
                        // §9.6: an instance an outer application is already replacing is not chosen again; with
                        // none left to replace, the application fails as at the cap.
                        if (replaced == null)
                        {
                            Emit(EffectEventKind.Rejected, effect, 0, Now);
                            return null;
                        }
                        break;
                    default:
                        Emit(EffectEventKind.Rejected, effect, 0, Now);
                        return null;
                }
            }

            // Pooled records are reused: a callback may end the oldest and give its record to another instance.
            long replacedSerial = replaced != null ? replaced.Serial : 0;
            if (replaced != null) _replacing.Add(replacedSerial);
            ActiveGameplayEffect made = null;
            System.Runtime.ExceptionServices.ExceptionDispatchInfo fail = null;
            // A notification failure once the new instance is in must not skip the replacement: rethrown after it.
            try { made = ApplyBelowCap(effect, level, instigatorId, source, setByCaller, duration, existing, ref instance, regionApplied); }
            catch (Exception e) when (instance != 0) { fail = System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            catch { if (replaced != null) _replacing.Remove(replacedSerial); throw; }
            // §9.6 ReplaceOldest: the new instance is made first, then the instance that was the oldest before the
            // application is removed as RemoveActiveGameplayEffect removes it, in the same operation.
            if (replaced != null)
            {
                // §10.7 rule 9: the waits the application met complete before the removal, as before the §9.1
                // removals; the oldest stays reserved meanwhile so a nested application does not pick it again.
                if (instance != 0)
                {
                    try { AfterEvent(); }
                    catch (Exception e) { fail ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                    finally { _replacing.Remove(replacedSerial); }
                }
                else _replacing.Remove(replacedSerial);
                if (replaced.Serial == replacedSerial && (_active.Contains(replaced) || _pending.Contains(replaced)))
                {
                    try { RemoveEffectCore(replaced.Handle); }
                    catch (Exception e) { fail ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                }
            }
            fail?.Throw();
            return made;
        }

        // §9.6: the oldest instance of a key: the running ones in the order they became active, then the waiting ones
        // in the order they were applied.
        // Instances being replaced by an application still in progress are skipped (`skipReplacing`).
        private ActiveGameplayEffect Oldest(GameplayEffectDefinition effect, bool skipReplacing = true)
        {
            ActiveGameplayEffect oldest = null;
            for (int i = 0; i < _active.Count; i++)
                if (_active[i].Definition == effect && (!skipReplacing || !_replacing.Contains(_active[i].Serial))
                    && (oldest == null || _active[i].ActivationOrder < oldest.ActivationOrder))
                    oldest = _active[i];
            if (oldest != null) return oldest;
            for (int i = 0; i < _pending.Count; i++)
                if (_pending[i].Definition == effect && (!skipReplacing || !_replacing.Contains(_pending[i].Serial))) return _pending[i];
            return null;
        }

        // §9.6 ReplaceOldest: serials of the instances an in-progress application will remove once its new one is in.
        private readonly HashSet<long> _replacing = new HashSet<long>();

        // §9.6 RefreshDuration: no instance is made; each running instance ends at max(its end, now + Duration), an
        // Infinite one stays infinite, a waiting one is unchanged. Nothing else changes, no tag event or cue is sent,
        // and the application refers to the oldest instance.
        private ActiveGameplayEffect Refresh(GameplayEffectDefinition effect, double duration, ref long instance, List<long> regionApplied)
        {
            for (int i = 0; i < _active.Count; i++)
            {
                var a = _active[i];
                if (a.Definition != effect || !a.HasDuration) continue;
                var end = Deadline.At(Now).Plus(duration);
                if (end.Value > a.ExpiresAt) SetExpiry(a, end);
            }
            var oldest = Oldest(effect, false);
            instance = oldest.Serial;
            regionApplied?.Add(oldest.Serial);
            Emit(EffectEventKind.Refreshed, effect, oldest.Handle, Now);
            return oldest;
        }

        private ActiveGameplayEffect ApplyBelowCap(GameplayEffectDefinition effect, int level, int instigatorId, IUgasRuntime source,
            IReadOnlyDictionary<string, float> setByCaller, double duration, ActiveGameplayEffect existing, ref long instance,
            List<long> regionApplied)
        {

            if (existing != null)
            {
                switch (effect.ExecutionPolicy)
                {
                    case ExecutionPolicy.RunInMerge:
                        // §9.6: fold into the existing instance. Its modifiers and granted tags stay present
                        // once (no stacks, only InstanceCount); it ends at the later of its current end and
                        // this application's end; its period schedule is kept, so a merge neither restarts the
                        // period nor fires ExecuteOnApplication again. The existing handle is the result.
                        instance = existing.Serial;
                        existing.InstanceCount++;
                        regionApplied?.Add(existing.Serial);
                        Emit(EffectEventKind.Merged, effect, existing.Handle, Now);
                        existing.Source = source;
                        // §14.3.2: values kept from a destroyed previous source belong to it, not to this one.
                        existing.KeptSourceValues = null;
                        // §9.6, §14.3.2: the latest application's context; a merge is not marked as made by an
                        // expiry (§9.2 rule 7 bounds the instances an expiry makes).
                        existing.NoInstigator = regionApplied != null || _context.NoInstigator;
                        existing.SourceAbility = _context.SourceAbility;
                        existing.SetByCaller = setByCaller;
                        // §9.6: the instance takes this application's Level, which its curve magnitudes (and
                        // later periodic executions) then read.
                        existing.Level = level;
                        // §9.6: magnitudes are re-evaluated from the latest application. A value frozen when
                        // the previous source was destroyed belongs to that source, and a Snapshot is taken
                        // when an application is made, so every capture is taken again from this one.
                        existing.Captured = null;
                        existing.CapturedValues = null;
                        existing.CustomMagnitudes = null;
                        CaptureSnapshots(existing);
                        CaptureCustomMagnitudes(existing);
                        CaptureApplicationValues(existing);
                        // A restore still waiting to capture must not overwrite this application's capture.
                        existing.PendingCapture = false;
                        existing.PendingApplicationCaptures = false;
                        if (existing.HasDuration)
                        {
                            double end = Now + duration;
                            if (end > existing.ExpiresAt)
                            {
                                existing.Duration = duration;
                                existing.ExpiresAt = end;
                                existing.ExpiresAtError = 0.0;
                            }
                        }
                        _runtime.RecalculateAttributes();
                        return existing;

                    case ExecutionPolicy.RunInSequence:
                        // Queue behind the active instance; promoted when it ends (see RemoveAt).
                        // The record waits, and a waiting record makes no grant (§14.4 step 2): its saved handles are dropped,
            // and it makes new grants when it starts (§9.8 rule 2).
            var queued = NewRecord(effect, level, instigatorId, source, setByCaller, duration);
                        TakeContext(queued, regionApplied != null);
                        _pending.Add(queued);
                        instance = queued.Serial;
                        regionApplied?.Add(queued.Serial);
                        Emit(EffectEventKind.Queued, effect, queued.Handle, Now);
                        return queued;

                    // RunInParallel: fall through and add an independent instance.
                }
            }

            return ActivateNew(effect, level, instigatorId, source, setByCaller, duration, ref instance, regionApplied);
        }

        private ActiveGameplayEffect FindActive(GameplayEffectDefinition effect)
        {
            for (int i = 0; i < _active.Count; i++)
                if (_active[i].Definition == effect) return _active[i];
            return null;
        }

        // §9.1 test 3: every SetByCaller magnitude the application evaluates has its key. A Modifier on an
        // Attribute the target does not register is skipped, so its magnitude is not evaluated and cannot fail.
        private bool HasSetByCallerKeys(GameplayEffectDefinition effect, IReadOnlyDictionary<string, float> setByCaller)
        {
            var target = _runtime as UgasController;
            var mods = effect.Modifiers;
            for (int i = 0; i < mods.Count; i++)
            {
                if (target != null && target.FindAttribute(mods[i].Attribute) == null) continue;
                if (!HasSetByCallerKey(mods[i].Magnitude, setByCaller)) return false;
            }
            return effect.DurationPolicy != DurationPolicy.HasDuration || HasSetByCallerKey(effect.Duration, setByCaller);
        }

        // §9.4.2: a magnitude naming a curve the target cannot resolve fails the application (§9.1), with the
        // same reach as HasSetByCallerKeys: every evaluated Modifier magnitude and a HasDuration Duration.
        private bool CanResolveCurves(GameplayEffectDefinition effect)
        {
            if (!(_runtime is UgasController target)) return true;
            var mods = effect.Modifiers;
            for (int i = 0; i < mods.Count; i++)
            {
                if (target.FindAttribute(mods[i].Attribute) == null) continue;
                if (!target.CanResolveCurve(mods[i].Magnitude)) return false;
            }
            return effect.DurationPolicy != DurationPolicy.HasDuration || target.CanResolveCurve(effect.Duration);
        }

        private static bool HasSetByCallerKey(in MagnitudeDefinition magnitude, IReadOnlyDictionary<string, float> setByCaller) =>
            magnitude.Type != MagnitudeType.SetByCaller
            || (!string.IsNullOrEmpty(magnitude.DataTag) && setByCaller != null && setByCaller.ContainsKey(magnitude.DataTag));

        // §9.1: a usable Duration is finite and greater than zero.
        internal static bool IsValidDuration(double duration) => duration > 0.0 && !double.IsInfinity(duration);

        // Builds a pooled record without adding it to the active set. `duration` is the already-resolved
        // Duration of a HasDuration effect (ignored otherwise).
        private ActiveGameplayEffect NewRecord(GameplayEffectDefinition effect, int level, int instigatorId, IUgasRuntime source,
            IReadOnlyDictionary<string, float> setByCaller, double duration, bool capture = true, int handle = 0)
        {
            if (handle <= 0) EnsureHandleLeft();
            var a = Rent();
            // A restored record takes its saved handle (§14.4 step 2); anything else takes the next one (§9.9).
            a.Handle = handle > 0 ? handle : NextHandle();
            a.Definition = effect;
            a.Level = level;
            a.InstigatorId = instigatorId;
            a.Source = source;
            a.SetByCaller = setByCaller;
            a.HasDuration = effect.DurationPolicy == DurationPolicy.HasDuration;
            a.Duration = a.HasDuration ? duration : 0.0;
            a.Period = effect.IsPeriodic ? effect.Period.Period : 0.0;
            if (capture) { CaptureSnapshots(a); CaptureCustomMagnitudes(a); CaptureApplicationValues(a); }
            return a;
        }

        // §9.4.2: a CustomCalculation magnitude is evaluated once, when the application is made (when it is queued, for
        // an instance that waits in a RunInSequence queue; again on a RunInMerge merge), before any execution made on
        // application, and the instance keeps the value for its life: its executions and recalculations use it. A
        // Modifier on an Attribute the target does not register is skipped, so its magnitude is not evaluated.
        private void CaptureCustomMagnitudes(ActiveGameplayEffect a)
        {
            var target = _runtime as UgasController;
            var mods = a.Definition.Modifiers;
            for (int i = 0; i < mods.Count; i++)
            {
                var mag = mods[i].Magnitude;
                if (mag.Type != MagnitudeType.CustomCalculation) continue;
                if (target != null && target.FindAttribute(mods[i].Attribute) == null) continue;
                a.KeepCustom(i, mods.Count, _runtime.ResolveMagnitude(mag, a.Level, a.Source, a.SetByCaller));
            }
        }

        // §9.4.2: a CustomCalculation modifier skipped because its Attribute was not registered is evaluated once
        // when the Attribute becomes registered, and the instance keeps that value from then on (§14.3.2).
        internal void CaptureMissingCustomMagnitudes()
        {
            // Every newly eligible calculator runs before any value is kept: one that throws leaves nothing written.
            var staged = new List<(ActiveGameplayEffect Instance, int Index, float Value)>();
            for (int i = 0; i < _active.Count; i++) StageMissingCustom(_active[i], staged);
            for (int i = 0; i < _pending.Count; i++) StageMissingCustom(_pending[i], staged);
            foreach (var (instance, index, value) in staged) instance.KeepCustom(index, instance.Definition.Modifiers.Count, value);
        }

        private void StageMissingCustom(ActiveGameplayEffect a, List<(ActiveGameplayEffect, int, float)> staged)
        {
            var target = _runtime as UgasController;
            var mods = a.Definition.Modifiers;
            // §9.4.2, §4.3 step 2: an instigator destroyed since the application is read through the values it had then.
            IUgasRuntime source = a.KeptSourceValues != null && a.Source is UgasController gone && !gone.Exists
                ? new KeptSourceValues(a.KeptSourceValues) : a.Source;
            for (int i = 0; i < mods.Count; i++)
            {
                var mag = mods[i].Magnitude;
                if (mag.Type != MagnitudeType.CustomCalculation || a.TryGetCustom(i, out _)) continue;
                if (target != null && target.FindAttribute(mods[i].Attribute) == null) continue;
                staged.Add((a, i, _runtime.ResolveMagnitude(mag, a.Level, source, a.SetByCaller)));
            }
        }

        // §9.4.2: a Snapshot AttributeBased magnitude is evaluated once, when the application is made (also
        // when the instance then waits in a RunInSequence queue), and kept for the instance's lifetime.
        // The Add/AddPost/Override modifiers a periodic execution writes are evaluated at each execution, so
        // Snapshot changes nothing on them; a periodic Multiply is held as a Current-Value modifier (§9.2) and
        // captures like any other.
        private void CaptureSnapshots(ActiveGameplayEffect a)
        {
            bool periodic = a.IsPeriodic;
            var mods = a.Definition.Modifiers;
            for (int i = 0; i < mods.Count; i++)
            {
                if (!UgasController.IsHeldAsCurrentValue(mods[i].Operation, periodic)) continue;
                var mag = mods[i].Magnitude;
                if (mag.Type != MagnitudeType.AttributeBased || !mag.Snapshot) continue;
                a.Capture(i, mods.Count, _runtime.ResolveMagnitude(mag, a.Level, a.Source, a.SetByCaller));
                // §14.3.2: the Current Value the magnitude read, as ResolveMagnitude reads it.
                var side = a.Source != null && mag.Source == MagnitudeSource.Source ? a.Source : _runtime;
                a.CaptureValue(i, mods.Count, side.GetCurrentValue(mag.BackingAttribute));
            }
        }

        // §9.5: an OnApplication capture of the effect's Execution Calculation reads its attribute when the application
        // is made (also for an instance that then waits in a RunInSequence queue, and again on a RunInMerge merge), and
        // the instance keeps the value for every execution and for a save (§14.3.2). A Source capture of an instance
        // with no instigator reads the target, as a Source magnitude does (§9.4.2).
        private void CaptureApplicationValues(ActiveGameplayEffect a)
        {
            a.SourceApplicationCaptures = null;
            a.TargetApplicationCaptures = null;
            var calc = ResolveCalculation(a.Definition);
            if (calc == null) return;
            var sourceSide = a.Source ?? _runtime;
            a.SourceApplicationCaptures = ReadApplicationCaptures(calc.SourceCaptureDefinitions, sourceSide);
            a.TargetApplicationCaptures = ReadApplicationCaptures(calc.TargetCaptureDefinitions, _runtime);
        }

        private static Dictionary<string, float> ReadApplicationCaptures(IReadOnlyList<AttributeCapture> captures, IUgasRuntime side)
        {
            Dictionary<string, float> values = null;
            if (captures == null) return null;
            for (int i = 0; i < captures.Count; i++)
            {
                if (captures[i].CaptureTime != CaptureTime.OnApplication || string.IsNullOrEmpty(captures[i].Attribute)) continue;
                (values ??= new Dictionary<string, float>())[captures[i].Attribute] = side.GetCurrentValue(captures[i].Attribute);
            }
            return values;
        }

        private IExecutionCalculation ResolveCalculation(GameplayEffectDefinition effect) =>
            effect != null && effect.HasExecution && _runtime is UgasController target ? target.ResolveExecution(effect.ExecutionClass) : null;

        // The saved values of the OnApplication captures in `captures`. False when one of them has no saved value.
        private static bool TakeSaved(IReadOnlyList<AttributeCapture> captures, Dictionary<string, float> saved, out Dictionary<string, float> values)
        {
            values = null;
            if (captures == null) return true;
            for (int i = 0; i < captures.Count; i++)
            {
                if (captures[i].CaptureTime != CaptureTime.OnApplication || string.IsNullOrEmpty(captures[i].Attribute)) continue;
                if (saved == null || !saved.TryGetValue(captures[i].Attribute, out var v)) { values = null; return false; }
                (values ??= new Dictionary<string, float>())[captures[i].Attribute] = v;
            }
            return true;
        }

        // §9.5, §9.1 test 3: whatever its CaptureTime, a capture of an Attribute its side does not register fails the
        // application. The source side of an application with no instigator is the target (§9.4.2).
        private bool CanCapture(GameplayEffectDefinition effect, IUgasRuntime source)
        {
            var calc = ResolveCalculation(effect);
            if (calc == null) return true;
            var target = (UgasController)_runtime;
            var sourceSide = source == null || _context.NoInstigator ? target : source as UgasController;
            if (sourceSide != null && !Registers(sourceSide, calc.SourceCaptureDefinitions)) return false;
            return Registers(target, calc.TargetCaptureDefinitions);
        }

        private static bool Registers(UgasController side, IReadOnlyList<AttributeCapture> captures)
        {
            if (captures == null) return true;
            for (int i = 0; i < captures.Count; i++)
                if (side.FindAttribute(captures[i].Attribute) == null) return false;
            return true;
        }

        // Starts a record's absolute schedule at `start`: periodic executions at start + k * Period, expiry at
        // start + Duration, each summed from the compensated start (a RunInSequence predecessor's exact end), so a
        // chain of n intervals ends where their exact sum rounds, whatever n (§9.3 rule 7).
        private static void StartSchedule(ActiveGameplayEffect a, Deadline start)
        {
            a.ActivatedAt = start.Value;
            a.ActivatedAtError = start.Error;
            a.ScheduledExecutions = 0;
            a.FirstExecutionAt = double.NaN;
            SetExpiry(a, a.HasDuration ? start.Plus(a.Duration) : Deadline.At(double.PositiveInfinity));
        }

        private static void SetExpiry(ActiveGameplayEffect a, Deadline end)
        {
            a.ExpiresAt = end.Value;
            a.ExpiresAtError = end.Error;
        }

        // Adds a record to the active set: grants tags, fires an apply-time periodic tick, recalculates.
        private ActiveGameplayEffect ActivateNew(GameplayEffectDefinition effect, int level, int instigatorId, IUgasRuntime source,
            IReadOnlyDictionary<string, float> setByCaller, double duration, ref long instance, List<long> regionApplied = null)
        {
            var active = NewRecord(effect, level, instigatorId, source, setByCaller, duration);
            StartSchedule(active, Deadline.At(Now));
            TakeContext(active, regionApplied != null);
            active.ActivationOrder = World.NextActivationOrder();
            active.CuesPending = true;
            _active.Add(active);
            // Report the instance now: the tag, execution and cue callbacks below may throw or pool the record.
            instance = active.Serial;
            int handle = active.Handle;
            regionApplied?.Add(active.Serial);
            Emit(EffectEventKind.Applied, effect, active.Handle, Now);

            var granted = effect.GrantedTags;
            for (int i = 0; i < granted.Count; i++) _runtime.GrantTag(granted[i]);
            // §9.8 rule 1: its grants after its modifiers and tags, before its execution on application.
            Gate?.GrantForEffect(active, handle);

            // §12.4: the instance's Add comes right after its application, before its execution on application.
            long serial = instance;
            // Its held modifiers are in the Current Values an Add handler reads.
            _runtime.RecalculateAttributes();
            var cueFail = StartLoopCues(active, serial, active.Handle);

            if (active.IsPeriodic && effect.Period.ExecuteOnApplication && active.Serial == serial && _active.Contains(active))
            {
                // §9.2/§9.3: the instance is active at t0, so its held Multiply modifiers are in the Current
                // Values the execution on application reads.
                _runtime.RecalculateAttributes();
                Emit(EffectEventKind.Executed, effect, active.Handle, Now);
                var execFail = Execute(effect, level, source, setByCaller, active);
                active.ExecutionCount++;
                cueFail ??= execFail;
            }

            _runtime.RecalculateAttributes();
            // A throwing Add subscriber does not skip the execution on application: rethrown once it is done.
            cueFail?.Throw();
            return active;
        }

        /// <summary>Removes an active effect by handle. Returns true if one was removed.</summary>
        public bool RemoveEffect(int handle)
        {
            // §8.8.3/§9.5: mid-commit a removal is queued until the commit settles (a rollback cannot restore a
            // returned record); true when the handle is live now.
            if (Gate is not null && Gate.DeferWhileCommitting(() => RemoveEffect(handle))) return IsLive(handle);
            BeginOp();
            try
            {
                bool removed = RemoveEffectCore(handle);
                if (removed) AfterEvent();
                return removed;
            }
            finally { EndOp(); }
        }

        /// <summary>
        /// Drops a record a rolled-back commit added (§8.4): it is detached and pooled with no event, cue or
        /// tag callback, and no RunInSequence successor is promoted or executed. The caller restores tag
        /// counts and discards the held notifications. Returns true if the handle was found.
        /// </summary>
        internal bool DiscardForRollback(int handle)
        {
            int p = _pending.FindIndex(a => a.Handle == handle);
            if (p >= 0)
            {
                Return(_pending[p]);
                _pending.RemoveAt(p);
                return true;
            }
            int idx = _active.FindIndex(a => a.Handle == handle);
            if (idx < 0) return false;
            var active = _active[idx];
            _active.RemoveAt(idx);
            Gate?.DropEffectGrants(active);
            Return(active);
            return true;
        }

        // The handle an instance is known by: while a restore holds it off a saved handle (BeginRestoreHandles), the
        // one it was applied under, not the temporary one.
        private int PublicHandle(ActiveGameplayEffect a)
        {
            if (a.Handle >= 0) return a.Handle;
            int moved = _movedOnRestore.FindIndex(m => m.record == a);
            return moved >= 0 ? _movedOnRestore[moved].from : a.Handle;
        }

        private bool RemoveEffectCore(int handle)
        {
            int idx = _active.FindIndex(a => a.Handle == handle);
            if (idx >= 0)
            {
                Emit(EffectEventKind.Removed, _active[idx].Definition, PublicHandle(_active[idx]), Now);
                RemoveAt(idx, Now);
                return true;
            }

            // May be a queued (RunInSequence) instance that has not activated yet.
            int p = _pending.FindIndex(a => a.Handle == handle);
            if (p >= 0)
            {
                var queued = _pending[p];
                Emit(EffectEventKind.Removed, queued.Definition, PublicHandle(queued), Now);
                int moved = _movedOnRestore.FindIndex(m => m.record == queued);
                if (moved >= 0) _movedOnRestore.RemoveAt(moved);
                Return(queued);
                _pending.RemoveAt(p);
                return true;
            }
            return false;
        }

        /// <summary>
        /// Clears the effect state a restore replaces (SPEC §14.4): every queued instance and every
        /// active instance that is not runtime-generated (§9.7). Their tags are released and looping cues
        /// stopped; nothing is promoted from a queue. The caller recomputes attributes afterwards.
        /// </summary>
        public void ClearForRestore()
        {
            Gate?.ThrowIfCommitting(nameof(ClearForRestore));
            BeginOp();
            try
            {
                // Detach every record first: tag and cue callbacks fire synchronously and may remove
                // other effects, so nothing is released while the lists are still being walked.
                var pending = new List<ActiveGameplayEffect>(_pending.Count);
                for (int p = _pending.Count - 1; p >= 0; p--)
                {
                    if (_pending[p].IsDerived) continue;
                    pending.Insert(0, _pending[p]);
                    _pending.RemoveAt(p);
                }
                var cleared = new List<ActiveGameplayEffect>(_active.Count);
                for (int i = _active.Count - 1; i >= 0; i--)
                {
                    if (_active[i].IsDerived) continue;
                    cleared.Add(_active[i]);
                    _active.RemoveAt(i);
                }
                _restoredSerials.Clear();
                _uncapturedRestores.Clear();

                // §14.4: a restore emits no effect event, so the replaced instances end without `removed`.
                for (int p = pending.Count - 1; p >= 0; p--) Return(pending[p]);
                System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
                for (int i = 0; i < cleared.Count; i++)
                {
                    var a = cleared[i];
                    // A throwing cancel callback must not leave the rest uncleared: the first failure is rethrown last.
                    try { Gate?.ReleaseEffectGrants(a); }
                    catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                    var granted = a.Definition.GrantedTags;
                    for (int g = 0; g < granted.Count; g++) _runtime.RemoveGrantedTag(granted[g]);
                    // §14.4: no cue notification either; the host stops the loops GetActiveCues no longer lists.
                    Return(a);
                }
                first?.Throw();
            }
            finally { EndOp(); }
        }

        // Serials of the instances restored (or promoted by a restore) since ClearForRestore, in restore order. A
        // Serial, not a handle: a retained instance's handle changes while a restore holds it off a saved one.
        private readonly List<long> _restoredSerials = new List<long>();

        // Serials of the restored instances whose snapshot carried no captured magnitudes (§14.3).
        private readonly List<long> _uncapturedRestores = new List<long>();

        // §9.4.2 / §14.3: an older snapshot without captured magnitudes takes its Snapshot captures once the
        // restore has recomputed every Current Value. Until then those modifiers contribute nothing, so the
        // captures read the restored inputs (Base Values plus every other restored modifier), exactly as an
        // application reads the target before its own modifiers are added, and never the pre-restore values.
        // Every capture is taken before any is released, so they do not depend on restore order.
        private void CaptureUncapturedRestores() => CommitRestoreCaptures(TakeRestoreCaptures());

        // A world load takes the captures of every staged controller first, while every missing capture is still
        // held back, then commits them all: no controller reads another's newly captured modifiers (§9.4.2, §14.6).
        internal List<ActiveGameplayEffect> TakeRestoreCaptures()
        {
            if (_uncapturedRestores.Count == 0) return null;
            var records = new List<ActiveGameplayEffect>(_uncapturedRestores.Count);
            for (int i = 0; i < _uncapturedRestores.Count; i++)
            {
                var a = FindBySerial(_uncapturedRestores[i]);
                if (a == null || !(a.PendingCapture || a.PendingApplicationCaptures)) continue;
                if (a.PendingCapture) CaptureSnapshots(a);
                if (a.PendingApplicationCaptures) CaptureApplicationValues(a);
                records.Add(a);
            }
            _uncapturedRestores.Clear();
            return records;
        }

        internal void CommitRestoreCaptures(List<ActiveGameplayEffect> records)
        {
            if (records == null) return;
            for (int i = 0; i < records.Count; i++) { records[i].PendingCapture = false; records[i].PendingApplicationCaptures = false; }
            if (records.Count > 0) _runtime.RecalculateAttributes();
        }

        private ActiveGameplayEffect FindBySerial(long serial)
        {
            for (int i = 0; i < _active.Count; i++) if (_active[i].Serial == serial) return _active[i];
            for (int i = 0; i < _pending.Count; i++) if (_pending[i].Serial == serial) return _pending[i];
            return null;
        }

        /// <summary>
        /// Ends a restore (SPEC §14.4, §12.4): takes the Snapshot captures a snapshot did not carry (§9.4.2),
        /// against the restored Current Values, then marks the cues of every instance restored since
        /// <see cref="ClearForRestore"/> as held. Nothing executes and no cue notification is sent (§14.4).
        /// </summary>
        public void StartRestoredCues()
        {
            Gate?.ThrowIfCommitting(nameof(StartRestoredCues));
            CaptureUncapturedRestores();
            // §14.4: the restored instances hold their cues (a later 1 → 0 sends Remove as usual), but the restore
            // sends no notification for them: the host starts its loops from GetActiveCues (§12.4).
            _restoredSerials.Clear();
        }

        /// <summary>
        /// Re-applies a persisted active effect (SPEC §14.4 step 2) on this system's own clock, from the
        /// §14.3 record fields: it expires <paramref name="remainingDuration"/> after <see cref="Now"/>, and
        /// its scheduled execution j (j = 1, 2, …) is due at Now + <paramref name="timeToNextExecution"/>
        /// + (j − 1) × Period, computed from that anchor and never accumulated. Pass Period − PeriodElapsed
        /// as <paramref name="timeToNextExecution"/>. <paramref name="executionCount"/> is the saved
        /// ExecutionCount, which leaves the execution on application out (§14.3.3). Tags are re-granted, then
        /// attributes recompute. It does NOT fire ExecuteOnApplication or re-execute the current period (§14.3.3 rule 2).
        /// </summary>
        public void RestoreActive(GameplayEffectDefinition effect, int level, bool hasDuration,
            double remainingDuration, double timeToNextExecution, int executionCount, int instanceCount,
            IUgasRuntime source = null, int instigatorId = -1, IReadOnlyDictionary<string, float> setByCaller = null,
            float[] captured = null, IReadOnlyList<AbilitySpecHandle> grantHandles = null, int handle = 0,
            Jbltx.Ugas.Prediction.UgasRandom? stream = null, float[] capturedValues = null,
            (Dictionary<string, float> Source, Dictionary<string, float> Target) applicationCaptures = default,
            IReadOnlyDictionary<int, float> customMagnitudes = null)
        {
            Gate?.ThrowIfCommitting(nameof(RestoreActive));
            ThrowIfDestroyed(nameof(RestoreActive));
            if (effect == null) return;
            TrackLateSource(effect, source);
            ClaimRestoredHandle(handle);
            BeginOp();
            try
            {
                if (ReconcileWithRetained(effect, hasDuration, remainingDuration, level, instanceCount, source, instigatorId, setByCaller, captured, grantHandles, handle, stream, capturedValues, applicationCaptures, customMagnitudes)) return;
                // A running instance of an effect that executes on application has made that execution (§14.3.3).
                if (effect.IsPeriodic && effect.Period.ExecuteOnApplication) executionCount = Math.Max(0, executionCount) + 1;
                var a = RestoreRecord(effect, level, hasDuration, executionCount, instanceCount, source, instigatorId, setByCaller, captured, handle, capturedValues, applicationCaptures);
                RestoreCustomMagnitudes(a, customMagnitudes);
                a.ActivatedAt = Now;
                a.ActivatedAtError = 0.0;
                a.ScheduledExecutions = 0;
                a.FirstExecutionAt = a.Period > 0 ? Now + Math.Max(0.0, timeToNextExecution) : double.NaN;
                a.ExpiresAt = hasDuration ? Now + Math.Max(0.0, remainingDuration) : double.PositiveInfinity;
                a.ExpiresAtError = 0.0;
                // The resolved duration sets the instance's same-instant resolution when it is not periodic;
                // re-resolve it like an application does, so the restored instance keeps the same resolution.
                // A Duration that no longer resolves to a valid value (§9.1) falls back to 0, the resolution an
                // Infinite instance uses, instead of a NaN or negative scale.
                double resolved = hasDuration ? ToTime(_runtime.ResolveMagnitude(effect.Duration, level, source, setByCaller)) : 0.0;
                a.Duration = IsValidDuration(resolved) ? resolved : 0.0;
                // §14.4 step 2: the record's stream, installed as is; no seed is drawn (§9.5 rule 3).
                SetRestoredStream(a, stream);
                FinishRestore(a, grantHandles);
            }
            finally { EndOp(); }
        }

        // §9.6 single-instance keys across a restore: ClearForRestore keeps region-applied instances (§17.4),
        // so a restored record of the same key must not add a second one.
        //  - RunInMerge: the record folds into the retained instance as a merge does (end at the later end,
        //    schedule kept, no event or cue). It now carries an independent application, so it is persisted.
        //  - RunInSequence: the retained instance keeps running; the record's instance waits behind it with
        //    the time it had left, like any queued instance (§14.3.4: queued instances have no period progress).
        // Returns true when the record was absorbed this way.
        private bool ReconcileWithRetained(GameplayEffectDefinition effect, bool hasDuration, double remainingDuration,
            int level, int instanceCount, IUgasRuntime source, int instigatorId,
            IReadOnlyDictionary<string, float> setByCaller, float[] captured, IReadOnlyList<AbilitySpecHandle> grantHandles, int handle,
            Jbltx.Ugas.Prediction.UgasRandom? stream, float[] capturedValues,
            (Dictionary<string, float> Source, Dictionary<string, float> Target) applicationCaptures,
            IReadOnlyDictionary<int, float> customMagnitudes)
        {
            if (effect.ExecutionPolicy != ExecutionPolicy.RunInMerge && effect.ExecutionPolicy != ExecutionPolicy.RunInSequence)
                return false;
            var retained = FindActive(effect);
            if (retained == null) return false;
            if (effect.ExecutionPolicy == ExecutionPolicy.RunInMerge)
            {
                // The retained instance is the running one the record describes: it takes the record's handle (§14.4
                // step 2) and holds the record's grants (§14.4 step 3).
                AdoptSavedHandle(retained, handle);
                Gate?.TakeSavedEffectGrants(retained, grantHandles);
                retained.InstanceCount += instanceCount < 1 ? 1 : instanceCount;
                if (retained.HasDuration && hasDuration)
                {
                    double end = Now + Math.Max(0.0, remainingDuration);
                    if (end > retained.ExpiresAt) { retained.ExpiresAt = end; retained.ExpiresAtError = 0.0; }
                }
                return true;
            }
            // The record waits, and a waiting record makes no grant (§14.4 step 2): its saved handles are dropped,
            // and it makes new grants when it starts (§9.8 rule 2).
            var queued = NewRecord(effect, level, instigatorId, source, setByCaller,
                hasDuration ? Math.Max(0.0, remainingDuration) : 0.0, capture: false, handle: handle);
            RestoreCaptured(queued, captured, capturedValues, applicationCaptures);
            RestoreCustomMagnitudes(queued, customMagnitudes);
            SetRestoredStream(queued, stream);
            // Ahead of the records' own waiting instances, which RestoreQueued appends afterwards.
            _pending.Add(queued);
            return true;
        }

        // §14.4 step 2: a restored instance holds the stream of its record, as is. An effect without an execution holds none.
        // A record of an effect with an execution that has no stream (an older or code-built record, or the RestoreActive
        // overload without one) takes it now, the derived seed its first execution would have drawn (§9.5 rule 3), in
        // record order, so a capture made before that execution writes a stream and loads again (§14.3.6).
        private void SetRestoredStream(ActiveGameplayEffect a, Jbltx.Ugas.Prediction.UgasRandom? stream)
        {
            if (a.Definition == null || !a.Definition.HasExecution) return;
            if (stream is Jbltx.Ugas.Prediction.UgasRandom st)
            {
                a.StreamValue = st;
                a.HasStreamValue = true;
            }
            else if (Gate is not null)
            {
                a.StreamValue = new Jbltx.Ugas.Prediction.UgasRandom(Gate.DrawFromControllerStream(), 0);
                a.HasStreamValue = true;
            }
        }

        /// <summary>
        /// Re-queues a persisted waiting RunInSequence instance (SPEC §14.3.4) behind the running one. It
        /// has not started: it keeps <paramref name="duration"/> in full, holds no period progress, and
        /// grants nothing until it is promoted. Call it in ascending QueueIndex after the running instance.
        /// </summary>
        public void RestoreQueued(GameplayEffectDefinition effect, int level, double duration,
            IUgasRuntime source = null, int instigatorId = -1, IReadOnlyDictionary<string, float> setByCaller = null,
            float[] captured = null, int handle = 0, Jbltx.Ugas.Prediction.UgasRandom? stream = null, float[] capturedValues = null,
            (Dictionary<string, float> Source, Dictionary<string, float> Target) applicationCaptures = default,
            IReadOnlyDictionary<int, float> customMagnitudes = null)
        {
            Gate?.ThrowIfCommitting(nameof(RestoreQueued));
            ThrowIfDestroyed(nameof(RestoreQueued));
            if (effect == null) return;
            TrackLateSource(effect, source);
            ClaimRestoredHandle(handle);
            var a = NewRecord(effect, level, instigatorId, source, setByCaller, Math.Max(0.0, duration), capture: false, handle: handle);
            RestoreCaptured(a, captured, capturedValues, applicationCaptures);
            RestoreCustomMagnitudes(a, customMagnitudes);
            // A waiting record keeps the stream it took when it was applied (§14.3.6).
            SetRestoredStream(a, stream);
            _pending.Add(a);
        }

        /// <summary>
        /// The §14.3 timing of an active instance at <see cref="Now"/>: time left (HasDuration, else -1),
        /// time since the last scheduled execution (periodic, else 0). Call it after
        /// <see cref="CloseInstant"/>, so nothing is due at Now: then 0 &lt; remaining and
        /// 0 &lt;= periodElapsed &lt; Period. An expiry in the same instant as one of the instance's
        /// executions is written as exactly that execution's offset, so a restore keeps them together.
        /// </summary>
        public void CaptureTiming(ActiveGameplayEffect a, out double remainingDuration, out double periodElapsed) =>
            CaptureTiming(Now, a.Period, a.NextExecutionAt, a.HasDuration, a.ExpiresAt, a.Definition.name, out remainingDuration, out periodElapsed);

        // The §14.3 timing of an instance at `now` from its deadlines; OfflineAdvance writes its records with it too.
        internal static void CaptureTiming(double now, double period, double nextExecutionAt, bool hasDuration, double expiresAt,
            string name, out double remainingDuration, out double periodElapsed)
        {
            remainingDuration = -1.0;
            periodElapsed = 0.0;
            double toNext = double.PositiveInfinity;
            if (period > 0)
            {
                toNext = nextExecutionAt - now;
                if (!(toNext > 0)) throw new UgasException($"Effect '{name}' has an execution due at capture; close the instant first.");
                periodElapsed = Math.Max(0.0, period - toNext);
                toNext = period - periodElapsed; // what restore will add to its clock
            }
            if (!hasDuration) return;
            double remaining = expiresAt - now;
            if (!(remaining > 0)) throw new UgasException($"Effect '{name}' has its expiry due at capture; close the instant first.");
            // An expiry in the same instant as one of the executions is written as exactly that execution's
            // offset, so a restore keeps them in one instant. Only RemainingDuration moves; PeriodElapsed, and
            // so every execution's deadline, stays as captured.
            double executions = ExpiryExecutionOffset(period, nextExecutionAt, expiresAt);
            if (!double.IsNaN(executions)) remaining = toNext + executions;
            remainingDuration = remaining;
        }

        // When an expiry is in the same instant, on this clock, as one of the instance's executions: that execution's
        // offset from nextExecutionAt (n * Period, n >= 0). NaN otherwise. Moving the instance to another clock
        // (snapshot restore) places the expiry at exactly that offset, so the two stay one
        // instant whatever the new clock's tolerance. The instant may move by up to its tolerance relative to
        // other effects' events.
        private static double ExpiryExecutionOffset(double period, double next, double expiresAt)
        {
            if (!(period > 0) || double.IsInfinity(expiresAt)) return double.NaN;
            double n = Math.Round((expiresAt - next) / period);
            if (n < 0) return double.NaN;
            double execAt = next + n * period;
            return Math.Abs(execAt - expiresAt) <= TimeResolution(expiresAt) ? n * period : double.NaN;
        }

        private ActiveGameplayEffect RestoreRecord(GameplayEffectDefinition effect, int level, bool hasDuration,
            int executionCount, int instanceCount, IUgasRuntime source, int instigatorId, IReadOnlyDictionary<string, float> setByCaller,
            float[] captured, int handle, float[] capturedValues,
            (Dictionary<string, float> Source, Dictionary<string, float> Target) applicationCaptures)
        {
            if (handle <= 0) EnsureHandleLeft();
            var a = Rent();
            a.Handle = handle > 0 ? handle : NextHandle();
            a.Definition = effect;
            a.Level = level;
            a.HasDuration = hasDuration;
            a.Period = effect.IsPeriodic ? effect.Period.Period : 0.0;
            a.ExecutionCount = executionCount;
            a.InstanceCount = instanceCount < 1 ? 1 : instanceCount;
            a.Source = source;          // rebind instigator/source so §9.4.2 source-scaled magnitudes re-derive correctly (§14.3.2)
            a.InstigatorId = instigatorId;
            a.SetByCaller = setByCaller; // rebind per-application SetByCaller magnitudes (§9.4.2)
            RestoreCaptured(a, captured, capturedValues, applicationCaptures);
            return a;
        }

        // §9.4.2, §14.3.2: the CustomCalculation magnitudes come back as kept; a restore does not run the calculator. A
        // snapshot load refuses a record that lacks one, so null is a record built in code that does not carry them:
        // its instance evaluates them once, here, and keeps them from then on.
        private void RestoreCustomMagnitudes(ActiveGameplayEffect a, IReadOnlyDictionary<int, float> customMagnitudes)
        {
            if (customMagnitudes == null) { CaptureCustomMagnitudes(a); return; }
            var mods = a.Definition.Modifiers;
            foreach (var kv in customMagnitudes)
                if (kv.Key >= 0 && kv.Key < mods.Count && mods[kv.Key].Magnitude.Type == MagnitudeType.CustomCalculation)
                    a.KeepCustom(kv.Key, mods.Count, kv.Value);
        }

        // §14.3: the magnitudes captured at application come back as they were saved, not re-evaluated.
        // A snapshot without them (written before they were persisted) keeps the re-evaluated captures.
        // Without them, the captures are taken when the restore ends (StartRestoredCues), once the restored
        // attributes and effects have produced their Current Values.
        private void RestoreCaptured(ActiveGameplayEffect a, float[] captured, float[] capturedValues,
            (Dictionary<string, float> Source, Dictionary<string, float> Target) applicationCaptures)
        {
            RestoreApplicationCaptures(a, applicationCaptures.Source, applicationCaptures.Target);
            if (captured == null) { a.PendingCapture = true; if (!_uncapturedRestores.Contains(a.Serial)) _uncapturedRestores.Add(a.Serial); return; }
            var mods = a.Definition.Modifiers;
            int count = mods.Count;
            for (int i = 0; i < count && i < captured.Length; i++)
            {
                if (float.IsNaN(captured[i])) continue;
                float magnitude = captured[i];
                // A Multiply magnitude is a factor since spec 1.0.0-draft.34 (§5.3, §9.4.1): a save written before kept
                // the old bonus (one less). When the value the capture read is kept, the magnitude is taken again from it
                // with the effect as it is now, so converted data (postMultiplyAdditive + 1) restores the same factor.
                if (mods[i].Operation == Jbltx.Ugas.Kernel.ModifierOp.Multiply
                    && capturedValues != null && i < capturedValues.Length && !float.IsNaN(capturedValues[i])
                    && mods[i].Magnitude.Type == MagnitudeType.AttributeBased && mods[i].Magnitude.Snapshot)
                {
                    var mag = mods[i].Magnitude;
                    float coeff = mag.Coefficient == 0f ? 1f : mag.Coefficient;
                    magnitude = (capturedValues[i] + mag.PreMultiplyAdditive) * coeff + mag.PostMultiplyAdditive;
                }
                a.Capture(i, count, magnitude);
            }
            // §14.3.2: the values the captures read come back as saved, so the next save writes them again.
            if (capturedValues != null)
                for (int i = 0; i < count && i < capturedValues.Length; i++)
                    if (!float.IsNaN(capturedValues[i])) a.CaptureValue(i, count, capturedValues[i]);
        }

        // §9.5, §14.3.2: the OnApplication captures come back as saved. A record that has none for a calculation that
        // declares some (a save written before they were kept) takes them when the restore ends, as a Snapshot does.
        private void RestoreApplicationCaptures(ActiveGameplayEffect a, Dictionary<string, float> source, Dictionary<string, float> target)
        {
            var calc = ResolveCalculation(a.Definition);
            if (calc == null) return;
            // A saved side map may also hold the values of Snapshot magnitudes (§14.3.2): only the declared captures are taken.
            bool complete = TakeSaved(calc.SourceCaptureDefinitions, source, out a.SourceApplicationCaptures)
                & TakeSaved(calc.TargetCaptureDefinitions, target, out a.TargetApplicationCaptures);
            if (complete) return;
            a.PendingApplicationCaptures = true;
            if (!_uncapturedRestores.Contains(a.Serial)) _uncapturedRestores.Add(a.Serial);
        }

        // Where RestoreGenerated tracks the instance it inserts, before anything else can be applied.
        private List<long> _trackGenerated;

        /// <summary>
        /// §14.4 step 4: generates a region's <c>GrantedTags</c> effect again for a restored membership, as a restore
        /// does (no event). The instance's identity is added to <paramref name="track"/> as it is inserted, before the
        /// recalculation that follows (which may apply other effects, or throw).
        /// </summary>
        internal void RestoreGenerated(GameplayEffectDefinition effect, int instigatorId, List<long> track)
        {
            if (effect == null) return;
            _trackGenerated = track;
            try { RestoreActive(effect, 1, false, -1.0, double.PositiveInfinity, 0, 1, null, instigatorId, null, Array.Empty<float>()); }
            finally { _trackGenerated = null; }
        }

        /// <summary>
        /// §14.4: removes a runtime-generated instance a restore no longer holds (a region's <c>GrantedTags</c> effect
        /// of a membership the snapshot does not list), as <see cref="ClearForRestore"/> removes the replaced state:
        /// no effect event.
        /// </summary>
        /// <summary>§14.3.2: marks the restored instance under <paramref name="handle"/> as having no instigator.</summary>
        internal void MarkNoInstigator(int handle)
        {
            foreach (var a in _active) if (a.Handle == handle) { a.NoInstigator = true; return; }
            foreach (var a in _pending) if (a.Handle == handle) { a.NoInstigator = true; return; }
        }

        /// <summary>§14.3.2: sets the <c>SourceAbility</c> of the restored instance under <paramref name="handle"/>.</summary>
        internal void SetSourceAbility(int handle, string sourceAbility)
        {
            foreach (var a in _active) if (a.Handle == handle) { a.SourceAbility = sourceAbility; return; }
            foreach (var a in _pending) if (a.Handle == handle) { a.SourceAbility = sourceAbility; return; }
        }

        internal void DropGeneratedForRestore(long serial)
        {
            int i = _active.FindIndex(x => x.Serial == serial);
            if (i < 0 || !_active[i].IsDerived) return;
            var a = _active[i];
            _active.RemoveAt(i);
            var granted = a.Definition.GrantedTags;
            for (int g = 0; g < granted.Count; g++) _runtime.RemoveGrantedTag(granted[g]);
            // §14.4: a restore sends no cue notification.
            Return(a);
        }

        private void FinishRestore(ActiveGameplayEffect a, IReadOnlyList<AbilitySpecHandle> grantHandles)
        {
            int h = a.Handle;
            a.ActivationOrder = World.NextActivationOrder();
            _active.Add(a);
            _restoredSerials.Add(a.Serial);
            if (_trackGenerated != null) { _trackGenerated.Add(a.Serial); _trackGenerated = null; }
            var granted = a.Definition.GrantedTags;
            for (int i = 0; i < granted.Count; i++) _runtime.GrantTag(granted[i]);
            // §14.4 step 3: a restored running instance holds its grants again, each under its saved handle.
            Gate?.GrantForEffect(a, h, grantHandles);
            _runtime.RecalculateAttributes();
        }

        /// <summary>
        /// Advances the effects clock by <paramref name="deltaSeconds"/> (§9.3). First closes the current
        /// instant (anything still due at <see cref="Now"/>), then processes every instant due strictly
        /// before the new time, in time order: at each instant, periodic executions in activation order,
        /// then expiries in activation order. Events due exactly at the new time stay pending until the
        /// next Tick or <see cref="CloseInstant"/>, so applications and removals made at that instant come
        /// first. The result does not depend on how time is split into ticks (§9.3 rules 3 and 4).
        /// </summary>
        /// <remarks>
        /// Reentrancy rule: time advances only from outside the effect system. A positive delta requested
        /// while any effects operation is in progress (an application, removal, Tick or CloseInstant, including
        /// the event subscribers, cue callbacks and wait continuations it runs before it commits) throws
        /// <see cref="InvalidOperationException"/>: advancing there would move the clock under a mutation that
        /// still schedules from the old time (e.g. a RunInSequence successor promoted by a removal). Use Tick(0)
        /// or CloseInstant inside callbacks, or advance time once the outer call returns. Mid-commit calls are
        /// deferred by the controller (see UgasController.DeferWhileCommitting) and run after it settles.
        /// Callbacks run from the post-commit event flush may advance time.
        /// </remarks>
        public void Tick(float deltaSeconds) => World.AdvanceEffects(deltaSeconds);

        /// <summary>
        /// Processes every execution and expiry due at <see cref="Now"/> without advancing time. Call it
        /// once every application and removal of the current instant has been made, before reading state
        /// that must include that instant's executions and expiries. The controller's frame update does
        /// not call it; the next Tick does. In a shared <see cref="UgasWorld"/> it closes the instant of every
        /// controller in it, in the one order of §9.3 rule 4.
        /// </summary>
        public void CloseInstant() => World.CloseInstant();

        internal bool AnyDueAt(double t)
        {
            for (int i = 0; i < _active.Count; i++)
            {
                var a = _active[i];
                if (ExecutionDue(a, t, double.PositiveInfinity) || ExpiryDue(a, t, double.PositiveInfinity)) return true;
            }
            return AnyWaitDueAt(t);
        }

        // Lowers `due` to the earliest due time among this system's executions, expiries and waits that are not
        // in the target instant (due + tol < target).
        internal void EarliestDue(double target, ref double due)
        {
            for (int i = 0; i < _active.Count; i++)
            {
                var a = _active[i];
                double next = a.NextExecutionAt;
                if (next < due && BeforeTarget(next, target)) due = next;
                if (a.HasDuration && a.ExpiresAt < due && BeforeTarget(a.ExpiresAt, target)) due = a.ExpiresAt;
            }
            EarliestWait(target, ref due);
        }

        private int IndexOfHandle(int handle)
        {
            for (int i = 0; i < _active.Count; i++) if (_active[i].Handle == handle) return i;
            return -1;
        }

        // §9.3 rule 4, one system's share of an instant: the world collects the due executions (then expiries)
        // of every member, sorts them by activation order, and runs each through RunExecution / RunExpiry.
        internal void CollectDueExecutions(double t, double target, List<UgasWorld.DueEvent> due)
        {
            for (int i = 0; i < _active.Count; i++)
                if (ExecutionDue(_active[i], t, target)) due.Add(new UgasWorld.DueEvent(_active[i].ActivationOrder, this, _active[i].Serial));
        }

        internal void CollectDueExpiries(double t, double target, List<UgasWorld.DueEvent> due)
        {
            for (int i = 0; i < _active.Count; i++)
                if (ExpiryDue(_active[i], t, target)) due.Add(new UgasWorld.DueEvent(_active[i].ActivationOrder, this, _active[i].Serial));
        }

        // Collected events name their instance by Serial: a restore run from an earlier event of the instant may move
        // a retained instance to another handle (§14.4 step 2) and put a restored one under its old handle.
        private int IndexOfSerial(long serial)
        {
            for (int i = 0; i < _active.Count; i++) if (_active[i].Serial == serial) return i;
            return -1;
        }

        internal void RunExecution(long serial, double t, double target)
        {
            // A subscriber or execution may have removed it since it was collected.
            int idx = IndexOfSerial(serial);
            if (idx < 0) return;
            var active = _active[idx];
            double dueAt = active.NextExecutionAt;
            if (!ExecutionDue(active, t, target)) return;
            active.ScheduledExecutions++;
            active.ExecutionCount++;
            // Buffer the event first: an OnEffectExecuted subscriber may remove (and pool) this record.
            Emit(EffectEventKind.Executed, active.Definition, active.Handle, dueAt);
            var execFail = Execute(active.Definition, active.Level, active.Source, active.SetByCaller, active);
            if (execFail == null) { AfterEvent(); return; }
            // The failure wins over one from the continuations this execution met.
            try { AfterEvent(); }
            catch (Exception) { }
            execFail.Throw();
        }

        internal void RunExpiry(long serial, double t, double target)
        {
            int idx = IndexOfSerial(serial);
            if (idx < 0) return;
            var active = _active[idx];
            if (!ExpiryDue(active, t, target)) return;
            // §9.2: what the expired instance holds, read before RemoveAt pools its record. An instance an expiry made
            // that expires at that same instant applies none of its list (rule 7).
            var expired = active.Definition;
            bool lists = expired.ExpirationEffects.Count > 0
                && !(!double.IsNaN(active.ExpiryAppliedAt) && SameInstant(active.ExpiryAppliedAt, active.ExpiresAt));
            int level = active.Level;
            var source = active.Source;
            var setByCaller = active.SetByCaller;
            bool noInstigator = active.NoInstigator;
            var sourceAbility = active.SourceAbility;
            Emit(EffectEventKind.Expired, expired, active.Handle, active.ExpiresAt);
            if (!lists)
            {
                RemoveAt(idx, t, expired: true);
                AfterEvent();
                return;
            }
            // §9.2 rule 2: the expiry is complete first (its removal, events and cues, a RunInSequence successor's start),
            // then the listed effects are applied. A failure of the expiry's notifications skips none of them.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo fail = null;
            try { RemoveAt(idx, t, expired: true); AfterEvent(); }
            catch (Exception e) { fail = System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            // The expiry's notifications held until it settled (its tag changes, §9.8 rule 4) are dispatched before the
            // list is applied, so a handler of them runs before the first listed application.
            try { World.FlushSettled(); }
            catch (Exception e) { fail ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            if (!Departed && _runtime is UgasController gc)
            {
                var applyFail = gc.ApplyExpirationEffects(expired, level, source, noInstigator, setByCaller, sourceAbility);
                fail ??= applyFail;
            }
            fail?.Throw();
        }

        // Two clock readings are one instant when they differ by at most the time resolution (§9.3 rule 7).
        internal static bool SameInstant(double a, double b) =>
            Math.Abs(a - b) <= TimeResolution(Math.Max(Math.Abs(a), Math.Abs(b)));

        // True when this system can move to a world whose clock reads `now` without re-timing anything: it has
        // no active instance, queued RunInSequence instance or pending wait, or its clock reads exactly `now`.
        internal bool CanMoveTo(double now) =>
            World.Now == now || (_active.Count == 0 && _pending.Count == 0 && !HasWaits);

        // Joining another world (UgasWorld.Add) changes no deadline (see CanMoveTo); the active instances and
        // waits only take places after that world's in its activation and wait orders, keeping their own order.
        internal void Reorder(UgasWorld world)
        {
            for (int i = 0; i < _active.Count; i++) _active[i].ActivationOrder = world.NextActivationOrder();
            ReorderWaits(world);
        }

        private void RemoveAt(int idx, double at, bool expired = false)
        {
            var active = _active[idx];
            _active.RemoveAt(idx);

            var endedDef = active.Definition;
            int endedHandle = active.Handle;
            // A successor promoted at this instance's natural expiry starts from its exact (compensated) end, even
            // when the instant is processed at an execution's due time an ulp away from it.
            var successorStart = expired ? new Deadline(active.ExpiresAt, active.ExpiresAtError) : Deadline.At(at);
            // §12: stop the effect's looping cues as it ends (handle captured before the record is pooled).
            // An instance a restore holds off its saved handle (BeginRestoreHandles) ends its loops under that handle.
            int cueHandle = endedHandle;
            if (endedHandle < 0)
            {
                int moved = _movedOnRestore.FindIndex(m => m.record == active);
                if (moved >= 0) { cueHandle = _movedOnRestore[moved].from; _movedOnRestore.RemoveAt(moved); }
            }
            // §12.4: Remove only for the tags whose count this end takes 1 → 0.
            // Decided as it leaves the counted set, before its teardown callbacks run (queued now, drained after
            // them), so a callback's own count changes queue behind it. An instance that never counted sends none.
            if (!active.CuesPending)
            {
                var removeCues = DistinctCues(endedDef);
                for (int i = 0; i < removeCues.Count; i++)
                    if (!OtherInstanceCarries(removeCues[i], active)) QueueCue(removeCues[i], CueNotifyType.Remove, cueHandle);
            }

            // §9.8 rule 4: its grants' attempts are cancelled and its grants removed before its modifiers and tags.
            // A throwing cancel callback must not skip the rest of the teardown: it is rethrown once that is done.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo grantFail = null;
            System.Runtime.ExceptionServices.ExceptionDispatchInfo drainFail;
            _teardowns++;
            try
            {
                _ending.Add(active);
                _cueHold++;
                try { Gate?.ReleaseEffectGrants(active); }
                catch (Exception e) { grantFail = System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                _ending.Remove(active);
                var granted = endedDef.GrantedTags;
                try { for (int i = 0; i < granted.Count; i++) _runtime.RemoveGrantedTag(granted[i]); }
                finally { _cueHold--; }
                // A subscriber failure here (including one a cancel callback's nested application held back) must not
                // skip the pooling, recalculation or successor promotion below: it is rethrown once they are done.
                drainFail = DrainCuesCaptured();
            }
            finally { _teardowns--; }
            grantFail ??= drainFail;

            Return(active);

            // RunInSequence: promote the next queued instance of this definition, if any. The removal is an
            // event of its own (§10.7 rule 9): the condition waits it meets complete before the successor's
            // application can undo the condition. A continuation that started another instance keeps the queue.
            if (endedDef.ExecutionPolicy == ExecutionPolicy.RunInSequence && HasQueued(endedDef))
            {
                var first = grantFail;
                _runtime.RecalculateAttributes();
                try { AfterEvent(); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                // A successor a restore holds off its saved handle (BeginRestoreHandles) waits for its new handle:
                // the restore promotes it after EndRestoreHandles (PromoteHeadlessQueues).
                if (FindActive(endedDef) == null && !NextIsParked(endedDef)) PromoteNext(endedDef, successorStart, true, out _);
                _runtime.RecalculateAttributes();
                if (first != null)
                {
                    // The rethrow skips the caller's AfterEvent: the waits the promotion met complete here.
                    // The first failure wins over one from these continuations.
                    try { AfterEvent(); }
                    catch (Exception) { }
                    first.Throw();
                }
                return;
            }

            _runtime.RecalculateAttributes();
            if (grantFail != null)
            {
                // The rethrow skips the caller's AfterEvent: the waits this removal met complete here.
                try { AfterEvent(); }
                catch (Exception) { }
                grantFail.Throw();
            }
        }

        private bool HasQueued(GameplayEffectDefinition def)
        {
            for (int i = 0; i < _pending.Count; i++) if (_pending[i].Definition == def) return true;
            return false;
        }

        // Moves the first queued instance of a RunInSequence definition to active, starting at `at`.
        private bool PromoteNext(GameplayEffectDefinition def, double at) => PromoteNext(def, Deadline.At(at), true, out _);

        private bool NextIsParked(GameplayEffectDefinition def)
        {
            int p = _pending.FindIndex(e => e.Definition == def);
            return p >= 0 && _pending[p].Handle < 0;
        }

        // `startCues` is false during a restore, where StartRestoredCues starts them with the other restored effects.
        private bool PromoteNext(GameplayEffectDefinition def, Deadline start, bool startCues, out int handle)
        {
            double at = start.Value;
            handle = 0;
            // §4.3: from the start of a destruction no waiting instance starts; step 3 removes the queue.
            if (SuppressPromotion) return false;
            int p = _pending.FindIndex(e => e.Definition == def);
            if (p < 0) return false;
            var next = _pending[p];
            _pending.RemoveAt(p);
            // It starts running when its predecessor ends: its schedule is anchored there.
            StartSchedule(next, start);
            next.ActivationOrder = World.NextActivationOrder();
            next.CuesPending = startCues;
            _active.Add(next);
            handle = next.Handle;
            long serial = next.Serial;
            Emit(EffectEventKind.Applied, def, next.Handle, at);
            var granted = def.GrantedTags;
            for (int i = 0; i < granted.Count; i++) _runtime.GrantTag(granted[i]);
            // §9.8 rule 2: a waiting instance makes its grants when it starts, after its predecessor's are gone.
            Gate?.GrantForEffect(next, handle);
            // The successor is named by its serial: a callback may remove it (its record pooled and reused) or move
            // it to another handle (a restore).
            bool Live() => next.Serial == serial && _active.Contains(next);
            // §12.4: the promoted successor sends its Add as it starts, before its execution on application.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo cueFail = null;
            if (startCues && Live())
            {
                _runtime.RecalculateAttributes();
                cueFail = StartLoopCues(next, serial, next.Handle);
            }
            if (next.IsPeriodic && def.Period.ExecuteOnApplication && Live())
            {
                // §9.2/§9.3: as in ActivateNew, its held Multiply modifiers are in effect for this execution.
                _runtime.RecalculateAttributes();
                Emit(EffectEventKind.Executed, def, next.Handle, at);
                var execFail = Execute(def, next.Level, next.Source, next.SetByCaller, next);
                next.ExecutionCount++;
                cueFail ??= execFail;
            }
            if (cueFail != null) { _runtime.RecalculateAttributes(); cueFail.Throw(); }
            return true;
        }

        /// <summary>
        /// Ends the queue staging of a restore (SPEC §14.3.4): a queue whose running instance a callback
        /// removed before its successors were re-queued has no head, so its first waiting instance is
        /// promoted now, as if its predecessor had just ended.
        /// </summary>
        public void PromoteHeadlessQueues()
        {
            Gate?.ThrowIfCommitting(nameof(PromoteHeadlessQueues));
            BeginOp();
            try
            {
                for (int p = 0; p < _pending.Count; p++)
                {
                    var def = _pending[p].Definition;
                    bool running = false;
                    for (int i = 0; i < _active.Count; i++)
                        if (_active[i].Definition == def) { running = true; break; }
                    if (running) continue;
                    var next = _pending[p];
                    long serial = next.Serial;
                    if (!PromoteNext(def, Deadline.At(Now), false, out _)) continue;
                    // Its looping cues start with the other restored effects in StartRestoredCues.
                    _restoredSerials.Add(serial);
                    // As after a normal promotion, refresh current values before anything else reads them.
                    _runtime.RecalculateAttributes();
                    p = -1; // callbacks may reshape the lists
                }
            }
            finally { EndOp(); }
        }

        // Applies an Instant effect's modifiers to base values, then fires side effects. Source-scaled
        // magnitudes (§9.4.2) resolve against the source/instigator when one is supplied.
        // Returns an Execute cue subscriber's failure instead of throwing it: the caller rethrows it once its own
        // steps are done.
        // `holder` is the instance whose execution this is, null for an Instant application: its effect stream is
        // context.RNG (§9.5 rule 3), the application's own for an Instant one.
        private System.Runtime.ExceptionServices.ExceptionDispatchInfo Execute(GameplayEffectDefinition effect, int level, IUgasRuntime source,
            IReadOnlyDictionary<string, float> setByCaller, ActiveGameplayEffect holder)
        {
            // A direct Base Value write made inside this window keeps waiting for the recalculation below.
            UgasController.s_executionDepth++;
            try
            {
                // §9.5 rule 1: every magnitude is evaluated and every calculation runs before anything of this execution is
                // written, so a calculation sees the values from before it.
                var mods = effect.Modifiers;
                // §9.4.2, §4.3 step 2: an instigator destroyed since the application is read through the values it had then.
                IUgasRuntime magnitudeSource = holder != null && holder.KeptSourceValues != null && source is UgasController gone && !gone.Exists
                    ? new KeptSourceValues(holder.KeptSourceValues) : source;
                var ops = new List<(string Attribute, ModifierOp Operation, float Magnitude)>(mods.Count + 1);
                for (int i = 0; i < mods.Count; i++)
                {
                    var mod = mods[i];
                    // §5.2/§5.3: an *Instant* Multiply multiplies the Base Value by its magnitude, a factor as in
                    // the Current-Value pipeline. A DURATIONAL effect's Multiply is a Current-Value modifier
                    // (aggregated in RecalculateAttributes): it is NOT written to the base, including on the periodic
                    // ticks of a periodic durational effect, or it would count twice and compound each tick.
                    if (mod.Operation == ModifierOp.Multiply && effect.DurationPolicy != DurationPolicy.Instant) continue;
                    // §9.4.2: a CustomCalculation magnitude uses the value the instance kept at application.
                    if (holder != null && mod.Magnitude.Type == MagnitudeType.CustomCalculation && holder.TryGetCustom(i, out float kept))
                    {
                        ops.Add((mod.Attribute, mod.Operation, kept));
                        continue;
                    }
                    ops.Add((mod.Attribute, mod.Operation, _runtime.ResolveMagnitude(mod.Magnitude, level, magnitudeSource, setByCaller)));
                }

                // §9.6: run the effect's custom execution calculation, if any, with source/target and the effect stream
                // (context.RNG, §9.5 rule 3). Its results are written after the Modifiers (§9.5 rule 2).
                if (effect.HasExecution && _runtime is UgasController target)
                {
                    var calc = target.ResolveExecution(effect.ExecutionClass);
                    if (calc != null)
                    {
                        long serial = holder != null ? holder.Serial : 0;
                        var rng = TakeStream(effect, holder);
                        // §9.5: a Source capture reads the instigator; one that no longer exists through its last values (an
                        // OnExecution capture is a late Source read, §9.4.2), and the target when the effect never had one.
                        var context = new ExecutionContext { Source = magnitudeSource ?? target, Target = target, Level = level, Rng = rng, SetByCaller = setByCaller, Results = ops };
                        // §9.5: an OnApplication capture returns the value taken at application; an Instant application is
                        // executed as it is made, so its captures read now.
                        if (holder != null)
                        {
                            context.SourceApplicationCaptures = holder.SourceApplicationCaptures;
                            context.TargetApplicationCaptures = holder.TargetApplicationCaptures;
                        }
                        try { calc.Execute(context); }
                        finally
                        {
                            // Every execution continues the instance's own stream (§9.5 rule 3).
                            if (holder != null && holder.Serial == serial) { holder.StreamValue = context.Rng; holder.HasStreamValue = true; }
                            else if (holder == null) _context.Stream = context.Rng;
                            context.Results = null;
                        }
                    }
                }

                // §5.2, §9.5 rule 2: one Base Value write: the Modifiers in authored order, then the results.
                if (_runtime is UgasController writer) writer.WriteBaseValues(ops);
                else
                    for (int i = 0; i < ops.Count; i++)
                    {
                        var op = ops[i];
                        switch (op.Operation)
                        {
                            case ModifierOp.Add:
                            case ModifierOp.AddPost: _runtime.AddToBaseValue(op.Attribute, op.Magnitude); break;
                            case ModifierOp.Override: _runtime.SetBaseValue(op.Attribute, op.Magnitude); break;
                            case ModifierOp.Multiply: _runtime.MultiplyBaseValue(op.Attribute, op.Magnitude); break;
                        }
                    }

                _runtime.RecalculateAttributes();
            }
            finally { UgasController.s_executionDepth--; }
            // The writes have committed: a throwing subscriber is returned like a cue failure, not thrown, so the
            // caller still finishes the application (its cues, its §9.1 removals) before rethrowing it.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo notifyFail = null;
            try { Raise(() => OnEffectExecuted?.Invoke(effect, level)); }
            catch (Exception e) { notifyFail = System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }

            // §12: an instant execution or a periodic tick fires burst cues.
            var cues = DistinctCues(effect);
            // Add, Remove and Execute share one ordered queue, so an Execute cannot overtake an Add still queued.
            // All are queued before any is delivered, so a throwing subscriber drops none.
            for (int i = 0; i < cues.Count; i++) QueueCue(cues[i], CueNotifyType.Execute, -1);
            var cueFail = DrainCuesCaptured();
            return notifyFail ?? cueFail;
        }

        // The effect stream an execution draws from (§9.5 rule 3): the instance's, or the Instant application's. One that
        // has none (an instance restored from a snapshot written before streams were saved, or an Instant execution not
        // reached through an application) takes one now, from a derived seed of the controller stream.
        private Jbltx.Ugas.Prediction.UgasRandom TakeStream(GameplayEffectDefinition effect, ActiveGameplayEffect holder)
        {
            if (holder != null)
            {
                if (!holder.HasStreamValue && Gate is not null)
                {
                    holder.StreamValue = new Jbltx.Ugas.Prediction.UgasRandom(Gate.DrawFromControllerStream(), 0);
                    holder.HasStreamValue = true;
                }
                return holder.StreamValue;
            }
            if (!_context.Seeded && Gate is not null)
            {
                _context.Stream = new Jbltx.Ugas.Prediction.UgasRandom(Gate.DrawFromControllerStream(), 0);
                _context.Seeded = true;
            }
            return _context.Stream;
        }

        private ActiveGameplayEffect Rent()
        {
            var e = _pool.Count > 0 ? _pool.Pop() : new ActiveGameplayEffect();
            e.Reset();
            e.Serial = ++_lastSerial;
            return e;
        }

        private void Return(ActiveGameplayEffect e)
        {
            e.Reset();
            _pool.Push(e);
        }
    }
}
