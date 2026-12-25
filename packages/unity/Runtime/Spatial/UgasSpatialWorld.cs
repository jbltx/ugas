using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;
using UnityEngine;

namespace Jbltx.Ugas.Spatial
{
    /// <summary>
    /// The engine binding for the World &amp; Spatial pillar (SPEC §17): a single turnkey object that
    /// owns a query provider, tracks the spatially-present controllers, and drives the standing spatial
    /// systems (zones §17.4 and perception §17.5). Register controllers as they spawn, add regions and
    /// observers as authored, then call <see cref="Tick"/> on the ambient §10.6 cadence to reconcile
    /// occupancy and awareness; query the <see cref="Provider"/> (or the AoE helper) for point-in-time
    /// spatial gameplay (§17.2/§17.3).
    /// </summary>
    /// <remarks>
    /// A plain driver, not a MonoBehaviour, so it is deterministic and testable (an engine binding may
    /// wrap it to tick from <c>Update</c>). The default provider is the managed
    /// <see cref="SimpleSpatialProvider"/>; pass a grid/DOTS-accelerated provider to the constructor to
    /// swap it behind the §17.2 interface without touching regions, perception, or gameplay code.
    /// </remarks>
    public sealed class UgasSpatialWorld
    {
        private readonly ISpatialQueryProvider _provider;
        private readonly List<SpatialRegion> _regions = new List<SpatialRegion>();
        private readonly List<Perception> _perceptions = new List<Perception>();
        private bool _ticking;
        private bool _tickAgain;

        public UgasSpatialWorld(ISpatialQueryProvider provider = null)
        {
            _provider = provider ?? new SimpleSpatialProvider();
        }

        /// <summary>The query index backing this world (§17.2).</summary>
        public ISpatialQueryProvider Provider => _provider;

        /// <summary>The regions this world evaluates each <see cref="Tick"/>.</summary>
        public IReadOnlyList<SpatialRegion> Regions => _regions;

        /// <summary>The observers this world evaluates each <see cref="Tick"/>.</summary>
        public IReadOnlyList<Perception> Perceptions => _perceptions;

        /// <summary>Marks a controller as spatially present (a §17.1 anchor).</summary>
        public void Register(UgasController gc) => _provider.Register(gc);

        /// <summary>Removes a controller from the spatial index.</summary>
        public void Unregister(UgasController gc) => _provider.Unregister(gc);

        /// <summary>Places a region from a definition at <paramref name="origin"/> and starts evaluating it.</summary>
        public SpatialRegion AddRegion(RegionDefinition definition, Vector3 origin)
        {
            var region = new SpatialRegion(definition, origin);
            _regions.Add(region);
            return region;
        }

        /// <summary>
        /// Stops evaluating a region and removes the effects (and generated tag effect) it applied from
        /// every GC still inside it (§17.4).
        /// </summary>
        public bool RemoveRegion(SpatialRegion region)
        {
            if (!_regions.Remove(region)) return false;
            region.Release();
            return true;
        }

        /// <summary>
        /// Upper bound on the queued passes a <see cref="Tick"/> still runs once a pass has thrown; the first
        /// exception is rethrown after them.
        /// </summary>
        private const int MaxPassesAfterException = 8;

        /// <summary>Registers an observer with a perception definition and starts evaluating it.</summary>
        public Perception AddObserver(UgasController observer, PerceptionDefinition definition)
        {
            var perception = new Perception(observer, definition);
            _perceptions.Add(perception);
            return perception;
        }

        /// <summary>Stops evaluating an observer's perception.</summary>
        public bool RemoveObserver(Perception perception) => _perceptions.Remove(perception);

        /// <summary>
        /// Re-evaluates every region (occupancy → effect applications) and every observer's perception
        /// (awareness) against the current world state. Call on the ambient §10.6 spatial cadence.
        /// </summary>
        /// <remarks>
        /// §17.4: every region entry is processed before any exit. Entries go region by region in the
        /// order regions were added (scene declaration order), and within a region GC by GC in creation
        /// order; exits follow in the same order. A region's filter therefore sees tags another region
        /// granted earlier in this tick, and a GC stepping between two regions that grant the same tag
        /// keeps it throughout.
        /// <para>
        /// Reentrancy: a <see cref="Tick"/> called while one is in progress (from an effect-event or tag
        /// handler, or a <c>SceneLoader</c> load run from one) does not evaluate
        /// inline. It is coalesced: the outer tick finishes its pass, then runs one more full pass (entries
        /// before exits again), repeating while nested calls keep arriving. So a nested call can never run
        /// exits in the middle of the outer pass's entries.
        /// </para>
        /// <para>
        /// If a pass throws, queued passes still run (at most a few more, in case every pass throws and
        /// re-queues), then the first exception is rethrown.
        /// </para>
        /// </remarks>
        public void Tick()
        {
            if (_ticking) { _tickAgain = true; return; }
            _ticking = true;
            try
            {
                System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
                var passes = 0;
                do
                {
                    _tickAgain = false;
                    try { EvaluatePass(); }
                    catch (System.Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                    // A pass that threw still honours a queued nested Tick, so a region added by a handler gets
                    // its entries applied. Once a pass has thrown, cap the extra passes: a handler that throws and
                    // re-queues on every pass would otherwise loop forever.
                } while (_tickAgain && (first == null || ++passes < MaxPassesAfterException));
                first?.Throw();
            }
            finally
            {
                _ticking = false;
                _tickAgain = false;
            }
        }

        private void EvaluatePass()
        {
            _provider.Rebuild(); // refresh the spatial index from current positions (§17.6); no-op for live providers
            // Snapshots: an effect-event handler may add or remove regions/observers mid-tick. A region removed
            // mid-tick is released and skips the rest; one added mid-tick is first evaluated next tick.
            // A throwing effect-event handler does not stop the other regions or observers: every one is
            // processed, then the first exception is rethrown.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            var regions = _regions.ToArray();
            for (int i = 0; i < regions.Length; i++)
            {
                try { regions[i].ProcessEntries(_provider); }
                catch (System.Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            for (int i = 0; i < regions.Length; i++)
            {
                try { regions[i].ProcessExits(); }
                catch (System.Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            var perceptions = _perceptions.ToArray();
            for (int i = 0; i < perceptions.Length; i++)
            {
                // Skip a perception removed mid-tick (by an earlier observer's tag callback) or whose
                // observer was destroyed (by Unity or by a §4.3 request): it must not grant awareness tags after removal.
                var perception = perceptions[i];
                if (!perception.Observer || perception.Observer.IsDestroyed || !_perceptions.Contains(perception)) continue;
                try { perception.Evaluate(_provider); }
                catch (System.Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            first?.Throw();
        }

        /// <summary>
        /// Convenience for §17.3 area application through this world's provider: applies
        /// <paramref name="effect"/> around <paramref name="origin"/> to the matching anchors.
        /// </summary>
        public IReadOnlyList<UgasController> ApplyAreaEffect(
            UgasController instigator, GameplayEffectDefinition effect, Vector3 origin, int level = 1)
            => instigator.ApplyAreaEffect(effect, origin, _provider, level);
    }
}
