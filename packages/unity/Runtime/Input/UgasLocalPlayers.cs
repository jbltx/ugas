using System;
using System.Collections.Generic;
using System.Runtime.ExceptionServices;
using Jbltx.Ugas.Runtime;

namespace Jbltx.Ugas.Input
{
    /// <summary>
    /// The local players of one machine and the GC each controls (SPEC §11.9). A player is numbered from 0
    /// (its <c>PlayerIndex</c>); it controls at most one GC, and a GC is controlled by at most one player.
    /// A GC that no player controls receives no input. Which GC a player controls is not GC state: it is not
    /// saved (§14) and says nothing about affiliation (§17.2).
    /// </summary>
    /// <remarks>
    /// <see cref="Jbltx.Ugas.Scene.SceneLoader"/> assigns the placements that carry a <c>PlayerIndex</c>
    /// (§18.2); title code may give a player another GC at any time with <see cref="SetControlled"/>
    /// (a respawn, a vehicle, a possessed creature). A <see cref="UgasInputRouter"/> built for a player index
    /// routes to whatever GC that player controls now.
    /// </remarks>
    public sealed class UgasLocalPlayers
    {
        private readonly Dictionary<int, UgasController> _controlled = new Dictionary<int, UgasController>();

        /// <summary>Raised after a player's controlled GC changes: (playerIndex, previous, current).</summary>
        public event Action<int, UgasController, UgasController> ControlChanged;

        /// <summary>The GC player <paramref name="playerIndex"/> controls, or null.</summary>
        public UgasController GetControlled(int playerIndex)
        {
            if (!_controlled.TryGetValue(playerIndex, out var gc)) return null;
            if (!(gc is null) && !gc.IsDestroyed) return gc;
            // Destroyed GC (§4.3, a destruction request or a host teardown): the player controls nothing, and handlers learn it like any release.
            Commit(playerIndex, null);
            Dispatch();
            // A handler may have given the player a replacement; read the mapping once more. A replacement
            // that is itself destroyed is not chased here (no loop): the next lookup releases it.
            return _controlled.TryGetValue(playerIndex, out var replacement) && !(replacement is null) && !replacement.IsDestroyed ? replacement : null;
        }

        /// <summary>The index of the player controlling <paramref name="gc"/>, or -1 when none does.</summary>
        public int PlayerIndexOf(UgasController gc)
        {
            // Reference match, so a destroyed (Unity-null) GC still finds the player it was mapped to.
            if (gc is null) return -1;
            foreach (var pair in _controlled) if (ReferenceEquals(pair.Value, gc)) return pair.Key;
            return -1;
        }

        /// <summary>
        /// Gives player <paramref name="playerIndex"/> control of <paramref name="gc"/> (null releases it).
        /// A GC is controlled by at most one player, so a player that controlled <paramref name="gc"/> before
        /// is released.
        /// </summary>
        /// <remarks>
        /// Every mapping change of one call is committed before any <see cref="ControlChanged"/> is raised;
        /// notifications are queued and raised in order (the released player first, then the assigned one).
        /// A change a handler makes runs after the outer call's mappings are committed, and its notifications
        /// are raised after the ones already queued.
        /// </remarks>
        public void SetControlled(int playerIndex, UgasController gc)
        {
            if (playerIndex < 0) throw new ArgumentOutOfRangeException(nameof(playerIndex), "A PlayerIndex is numbered from 0 (§11.9).");
            if (!(gc is null))
            {
                int other = PlayerIndexOf(gc);
                if (other == playerIndex) return;
                if (other >= 0) Commit(other, null);
            }
            Commit(playerIndex, gc);
            Dispatch();
        }

        // Scene load (§18.2): commits every mapping, then raises every notification. Same rules as SetControlled.
        internal void SetControlledAll(IEnumerable<KeyValuePair<int, UgasController>> mappings)
        {
            foreach (var kv in mappings)
            {
                if (kv.Key < 0) throw new ArgumentOutOfRangeException(nameof(mappings), "A PlayerIndex is numbered from 0 (§11.9).");
                var gc = kv.Value;
                if (!(gc is null))
                {
                    int other = PlayerIndexOf(gc);
                    if (other == kv.Key) continue;
                    if (other >= 0) Commit(other, null);
                }
                Commit(kv.Key, gc);
            }
            Dispatch();
        }

        /// <summary>Releases <paramref name="gc"/> from the player controlling it, if any.</summary>
        public void Release(UgasController gc)
        {
            int index = PlayerIndexOf(gc);
            if (index < 0) return;
            Commit(index, null);
            Dispatch();
        }

        private struct Change
        {
            public int PlayerIndex;
            public UgasController Previous;
            public UgasController Current;
        }

        private readonly Queue<Change> _pending = new Queue<Change>();
        private bool _dispatching;

        private void Commit(int playerIndex, UgasController gc)
        {
            _controlled.TryGetValue(playerIndex, out var previous);
            if (gc is null) _controlled.Remove(playerIndex);
            else _controlled[playerIndex] = gc;
            // Reference compare: a destroyed previous GC is Unity-null but is still a change to report.
            if (!ReferenceEquals(previous, gc)) _pending.Enqueue(new Change { PlayerIndex = playerIndex, Previous = previous, Current = gc });
        }

        private void Dispatch()
        {
            if (_dispatching) return; // the outer dispatch raises it after the ones already queued
            _dispatching = true;
            // A throwing handler does not drop the remaining notifications: every queued change is raised to
            // every handler, then the first exception is rethrown. The mappings are already committed.
            ExceptionDispatchInfo first = null;
            try
            {
                while (_pending.Count > 0)
                {
                    var c = _pending.Dequeue();
                    var handlers = ControlChanged;
                    if (handlers == null) continue;
                    foreach (var d in handlers.GetInvocationList())
                    {
                        try { ((Action<int, UgasController, UgasController>)d)(c.PlayerIndex, c.Previous, c.Current); }
                        catch (Exception e) { if (first == null) first = ExceptionDispatchInfo.Capture(e); }
                    }
                }
            }
            finally
            {
                _dispatching = false;
                _pending.Clear();
            }
            first?.Throw();
        }
    }
}
