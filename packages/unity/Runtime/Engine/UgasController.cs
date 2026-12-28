using System;
using System.Collections.Generic;
using Jbltx.Ugas.Abilities;
using Jbltx.Ugas.Cues;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Kernel;
using Jbltx.Ugas.Persistence;
using Jbltx.Ugas.Prediction;
using Jbltx.Ugas.Spatial;
using Jbltx.Ugas.Tags;
using UnityEngine;

namespace Jbltx.Ugas.Runtime
{
    /// <summary>
    /// The reference Gameplay Controller (SPEC §4) as a Unity <see cref="MonoBehaviour"/>: the
    /// authoritative container wiring the four pillars. It owns runtime attribute sets, the owned-tag
    /// container, granted abilities, and the effects system, and ticks them from <c>Update</c>.
    /// </summary>
    /// <remarks>
    /// <para>Aggregation uses the shared <see cref="AttributeKernel"/> over reusable buffers, so the
    /// per-frame recompute is allocation-free on the managed path. When the package is compiled with
    /// <c>com.unity.entities</c> present, a DOTS-accelerated provider can take over batched
    /// evaluation (see <c>Jbltx.Ugas.Dots</c>); behaviour is identical, the path is faster.</para>
    /// <para>Assign a <see cref="GameplayControllerConfig"/> in the inspector (authored or imported
    /// from a spec pack) and the controller bootstraps itself in <c>Awake</c>.</para>
    /// </remarks>
    [AddComponentMenu("UGAS/UGAS Controller")]
    [DisallowMultipleComponent]
    public sealed class UgasController : MonoBehaviour, IUgasRuntime
    {
        [Tooltip("Optional config asset; if set, the controller bootstraps from it in Awake.")]
        [SerializeField] private GameplayControllerConfig _config;

        [Tooltip("If true, the controller ticks itself from Update. Disable to drive Tick() manually.")]
        [SerializeField] private bool _tickFromUpdate = true;

        private readonly Dictionary<string, RuntimeAttributeSet> _sets = new Dictionary<string, RuntimeAttributeSet>();
        // Grants in ascending handle order (§4.5). Handles come from the grant sequence; a restored handle may be lower than the last one issued, so grants are inserted in handle order.
        private readonly List<GameplayAbility> _grants = new List<GameplayAbility>();
        private readonly Dictionary<AbilitySpecHandle, GameplayAbility> _grantsByHandle = new Dictionary<AbilitySpecHandle, GameplayAbility>();
        // The grant sequence (§8.1). It only grows, so a handle is never reissued, except that a restore sets it back to the
        // save's LastGrantHandle (§14.4 step 3): handles issued after that capture belong to the replaced state and may be issued again.
        private ulong _lastGrantHandle;
        private readonly ChannelTable _channels = new ChannelTable();

        private GameplayTagRegistryRuntime _tagRegistry;
        private GameplayTagContainer _ownedTags;
        private GameplayEffectsSystem _effects;
        // Unique per-controller source id for effect application (§9). A process-local counter, not
        // Object.GetInstanceID(): that API is deprecated in newer Unity (→ GetEntityId) and we only
        // need a stable unique id here, not Unity's actual instance id.
        private static int _nextInstanceId;
        private int _instanceId;
        private long _modifierSequence;

        // Reusable hot-path buffers (sized lazily; never freed) for kernel aggregation.
        private ModifierSample[] _modBuffer = new ModifierSample[16];
        private float[] _channelScratch = System.Array.Empty<float>();

        public GameplayTagContainer OwnedTags => _ownedTags;

        /// <summary>Fires for each GameplayCue notification this controller raises (SPEC §12); presentation subscribes.</summary>
        public event Action<GameplayCueEvent> OnGameplayCue;
        /// <summary>The effects system; created on first access, so EditMode callers can subscribe before Awake.</summary>
        public GameplayEffectsSystem Effects { get { EnsureInitialized(); return _effects; } }
        public IReadOnlyDictionary<string, RuntimeAttributeSet> AttributeSets => _sets;
        public GameplayTagRegistryRuntime TagRegistry => _tagRegistry;

        private void Awake()
        {
            EnsureInitialized();
            if (_config != null) Bootstrap(_config);
        }

        /// <summary>
        /// Idempotent setup of the controller's runtime systems. Called from Awake, and also from the
        /// public API so the controller is usable before Awake runs — e.g. in EditMode tests or editor
        /// tooling, where AddComponent does not invoke Awake.
        /// </summary>
        private void EnsureInitialized()
        {
            if (_effects != null) return;
            _instanceId = System.Threading.Interlocked.Increment(ref _nextInstanceId);
            // A value probe (§14.4 step 6) reads tags by the ids of the GC it probes for.
            _tagRegistry = _probeOf != null ? _probeOf._tagRegistry
                : _config != null && _config.TagRegistry != null
                ? _config.TagRegistry.BuildRuntime()
                : new GameplayTagRegistryRuntime();
            _ownedTags = new GameplayTagContainer(_tagRegistry);
            // Tag changes join the transaction's held notifications, and otherwise the effect events of the
            // operation that made them: a handler runs after the whole application or removal (§9.8 rules 1 and 4),
            // and during a Tick before the clock moves on.
            _ownedTags.Dispatch = (raw, tag) =>
            {
                // The changes of one tag keep their order across a nested area application (§17.3 rule 6).
                var c = _effects.Keyed("t" + tag.Id.ToString(System.Globalization.CultureInfo.InvariantCulture), raw);
                if (HoldNotifications) { _deferred.Add(c); _deferredPerTarget.Add(c); }
                else _effects.HoldUntilSettled(c);
            };
            _effects = new GameplayEffectsSystem(this);
            _effects.KeyHeldOutside = (key, before) =>
            {
                for (int i = 0; i < _deferred.Count; i++)
                    if (before.Contains(_deferred[i]) && _effects.TryGetOrderKey(_deferred[i], out var k) && k == key) return true;
                return false;
            };
            _effects.OnCue += (tag, type, handle) =>
            {
                var cue = new GameplayCueEvent(tag, type, this, handle);
                Action n = null;
                // In flight while its subscribers run, on every path: a later public cue of its tag waits behind it (§12.4).
                n = () =>
                {
                    _publicCueTags.Remove(n);
                    _deliveringPublicCues.Add(tag);
                    try { OnGameplayCue?.Invoke(cue); }
                    finally { _deliveringPublicCues.RemoveAt(_deliveringPublicCues.Count - 1); }
                };
                if (HoldNotifications) { _deferred.Add(n); _deferredPerTarget.Add(n); _publicCueTags[n] = tag; }
                else n();
            };
        }

        /// <summary>The regions this controller is a member of (§17.4), kept by the regions; a snapshot saves them (§14.2).</summary>
        internal readonly List<SpatialRegion> RegionMemberships = new List<SpatialRegion>();

        // Set once the GameObject is destroyed: no attempt can commit afterwards (§8.8.3).
        private bool _destroyed;

        // The world this controller was on before it was destroyed (its own world if it never left one).
        internal UgasWorld DepartedWorld => _effects == null ? null : _effects.LeftWorld ?? _effects.World;
        internal long DepartureOrder => _effects == null ? 0 : _effects.DepartureOrder;

        // A world load restores every instance before any takes the Snapshot captures its records did not carry.
        internal bool DeferRestoreCaptures;

        // The configuration this GC was bootstrapped from; a value probe (§14.4 step 6) is made from it.
        private GameplayControllerConfig _bootConfig;
        // Set on a value probe: the GC whose load it evaluates. A probe holds the generated effects of the regions its
        // document lists, touches no region and reads no other GC.
        private UgasController _probeOf;
        private Dictionary<string, float> _valuesAtDestroy;

        // The late Source reads of `effect` as this controller held them when destroyed; null when none.
        // An Attribute it never registered reads zero (§9.4.2), and that read is kept too.
        private IReadOnlyDictionary<string, float> ValuesAtDestroy(GameplayEffectDefinition effect, UgasController target)
        {
            // Unity can skip OnDestroy (Edit Mode, a never-active GameObject): take the values from the attribute
            // data this controller still holds.
            if (_valuesAtDestroy == null && this == null) _valuesAtDestroy = CurrentValues();
            if (_valuesAtDestroy == null) return null;
            var reads = LateSourceReads(effect, target);
            if (reads.Count == 0) return null;
            var kept = new Dictionary<string, float>(reads.Count, StringComparer.Ordinal);
            foreach (var attr in reads) kept[attr] = _valuesAtDestroy.TryGetValue(attr, out var v) ? v : 0f;
            return kept;
        }

        private Dictionary<string, float> CurrentValues()
        {
            var values = new Dictionary<string, float>(StringComparer.Ordinal);
            foreach (var set in _sets.Values)
                foreach (var attr in set.Attributes) values[attr.Name] = attr.CurrentValue;
            return values;
        }

        // Set once a destroyed controller released its live dependents (deferred past an in-flight commit).
        private bool _liveReleased;

        // Set from the start of a §4.3 cleanup: the GC accepts nothing (applications, grants, activations, restores).
        private bool _closed;
        // Set once a §4.3 destruction was requested (queued or under way): a later request does nothing.
        private bool _destroyRequested;

        /// <summary>
        /// Whether this GC was destroyed by a destruction request (§4.3) or its GameObject is gone. A destroyed GC holds
        /// nothing and accepts nothing.
        /// </summary>
        public bool IsDestroyed => _closed || _destroyed || this == null;

        /// <summary>
        /// Requests the destruction of this GC (§4.3). Made between operations, the cleanup is carried out inside the
        /// call; made while an operation of this GC is open, it is carried out when the outermost one completes. A
        /// request for a GC that is destroyed, or whose destruction is requested or under way, does nothing. The
        /// GameObject is left in place: the destroyed GC holds no effect, grant or tag, and reads its Base Values.
        /// </summary>
        public void RequestDestroy()
        {
            if (_destroyRequested || _destroyed || this == null) return;
            EnsureInitialized();
            ScheduleDestruction();
        }

        internal bool Closed => _closed;

        // Abilities activated through GameplayAbility.TryActivate on this GC: they hold no attempt record and may be
        // in no grant, so the destruction cancels them from here (§4.3 step 1).
        private readonly List<GameplayAbility> _directActivations = new List<GameplayAbility>();

        // Set by the host's teardown (OnDestroy), even while the cleanup it requested waits for an operation.
        private bool _tornDown;

        // The world whose destruction queue holds this GC's request, until the cleanup starts.
        private UgasWorld _destructionWorld;

        // §4.3: the request takes its place in the world's queue at once. It is carried out once no operation is open:
        // an ability commit, transaction or notification drain of this GC, or an effects operation of its world.
        private void ScheduleDestruction()
        {
            _destroyRequested = true;
            _destructionWorld = _effects.World;
            _destructionWorld.RequestDestruction(this);
        }

        // The cleanup waits for this GC's commit, transaction and notification drain, so a handler of an earlier event
        // (a cancellation's) finishes before the cut.
        internal bool ReadyForDestruction => !_committing && _txDepth == 0 && !_draining;

        // §4.3 Destruction Cleanup, steps 1 to 6. A throwing callback does not stop the cleanup: every step still runs,
        // and the first failure is rethrown once the GC is destroyed.
        internal void CarryOutDestruction()
        {
            if (_closed) return;
            _closed = true;
            _destructionWorld = null;
            _effects.SuppressPromotion = true;
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            void Step(Action step)
            {
                try { step(); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            // Step 1: every active attempt is cancelled and every pending one retired, in attempt order; cleanup
            // tasks and end handlers run (§8.6). The condition waits are held until every activation is cancelled:
            // an earlier one's cleanup cannot resume a later one, which is cancelled in its turn.
            _effects.HoldConditions();
            try
            {
                foreach (var attempt in _attemptsInStartOrder.ToArray())
                    if (attempt.Phase != ActivationPhase.Ended) Step(() => CancelActivation(attempt.Id));
                // An activation made with no attempt record (TryActivateAbility) is cancelled too, in grant order.
                foreach (var g in _grants.ToArray())
                    if (g.State == AbilityState.Active && _grantsByHandle.ContainsKey(g.Handle)) Step(g.CancelAbility);
                // And one made through GameplayAbility.TryActivate, in activation order.
                foreach (var a in _directActivations.ToArray())
                    if (a.State == AbilityState.Active) Step(a.CancelAbility);
                _directActivations.Clear();
            }
            finally { Step(() => _effects.ReleaseConditions(true)); }
            // Step 2: references other GCs hold end. A live Source read keeps the Current Value this GC has now (§9.4.2).
            _destroyed = true;
            _valuesAtDestroy = CurrentValues();
            Step(ReleaseLiveDependents);
            // Step 3: every instance is removed, waiting first, then running, then generated: a region's, then the
            // loose tags (StartupTags, GrantTag), then the OwnedTags one (§9.6, §9.7). A destroyed GC holds no tag.
            Step(() => _effects.RemoveAllForDestroy(ClearLooseTags, RegionEffectsInDeclarationOrder()));
            // Step 4: the grants that remain, in grant order (§8.1).
            foreach (var g in _grants.ToArray()) Step(() => RemoveAbility(g.Handle));
            // Step 5: the GC leaves its world and every region, with no exit (§17.2, §17.4).
            foreach (var region in RegionMemberships.ToArray()) Step(() => region.DetachEndingMember(this));
            RegionMemberships.Clear();
            HasAnchor = false;
            _effects.World.Depart(_effects);
            Step(RecalculateAttributes);
            // Step 6: the observers received the events of steps 1 to 4 (held ones go first), then they are released.
            Step(() => _effects.Hold(ReleaseObservers));
            first?.Throw();
        }

        // §4.3 step 6: no event is dispatched for the destroyed GC afterwards.
        private void ReleaseObservers()
        {
            OnGameplayCue = null;
            OnGrantRefused = null;
            OnActivationAttempt = null;
            _effects.ReleaseObservers();
            _ownedTags.ReleaseObservers();
        }

        // The GrantedTags effects of the regions this GC is a member of, in the order the regions are declared (§17.4).
        private List<GameplayEffectDefinition> RegionEffectsInDeclarationOrder()
        {
            var regions = new List<SpatialRegion>(RegionMemberships);
            regions.Sort((x, y) => x.PlacementOrder.CompareTo(y.PlacementOrder));
            var effects = new List<GameplayEffectDefinition>(regions.Count);
            foreach (var region in regions) if (region.GrantedTagsEffect != null) effects.Add(region.GrantedTagsEffect);
            return effects;
        }

        // The tag grants no instance holds (GrantTag, a placement's StartupTags): each is removed, with its event.
        private void ClearLooseTags()
        {
            var counts = _ownedTags.CaptureCounts();
            // A waiting instance grants no tag: only the running ones hold grants.
            var active = _effects.ActiveEffects;
            for (int i = 0; i < active.Count; i++)
            {
                var granted = active[i].Definition.GrantedTags;
                for (int t = 0; t < granted.Count; t++)
                {
                    var tag = _ownedTags.Registry.Find(granted[t]);
                    if (tag.IsValid && counts.TryGetValue(tag.Id, out int c)) counts[tag.Id] = c - 1;
                }
            }
            foreach (var kv in counts)
                for (int n = 0; n < kv.Value; n++) _ownedTags.RemoveTag(new GameplayTag(kv.Key));
        }

        // §14.6: an accepted world load ends this GC at the load call, silently: no event, no cleanup task, no end
        // handler, no cue notification; pending attempts are dropped with no outcome. A later teardown does nothing.
        internal void EndForWorldLoad()
        {
            if (_closed || _destroyed) return;
            _destroyRequested = true;
            _closed = true;
            if (_effects == null) { _destroyed = true; return; }
            EndActivationsForRestore();
            _destroyed = true;
            _valuesAtDestroy = CurrentValues();
            ReleaseLiveDependents();
            RegionMemberships.Clear();
        }

        // §4.3: a host teardown of a live GC is a destruction request, with the full cleanup and its events. A GC a
        // world load ended, or one already destroyed, is not torn down again.
        private void OnDestroy()
        {
            if (_closed || _destroyed) return;
            // A commit in progress fails its final gate at once (§8.8.3); the cleanup itself waits for it to settle.
            _tornDown = true;
            if (_destroyRequested) return;
            if (_effects == null) { _destroyed = true; return; }
            ScheduleDestruction();
        }

        private void Update()
        {
            EnsureInitialized();
            // In a shared world the first member's Update of a frame advances every member (§9.3 rule 4).
            if (_tickFromUpdate) _effects.World.TickFrame(Time.frameCount, Time.deltaTime);
            else ProcessActivationTimeouts();
        }

        // ---- Team (§17.2) ----

        private static long _nextCreationOrder;
        private string _team;
        private bool _teamFixed;

        /// <summary>
        /// Creation order of this controller in the process: a strictly increasing number taken when the component
        /// is constructed. Spatial queries break distance ties by it (nearest-first, earliest created first).
        /// </summary>
        public long CreationOrder { get; } = System.Threading.Interlocked.Increment(ref _nextCreationOrder);

        /// <summary>
        /// This controller's team (§17.2), or null for none. It comes from the configuration's <c>Team</c> (§4.6),
        /// replaced by a scene placement's <c>Team</c> (§18.2) or by the creating code through
        /// <see cref="Bootstrap(GameplayControllerConfig, string)"/>. Fixed for the controller's lifetime: no
        /// effect changes it and it is not part of a snapshot (§14.2).
        /// </summary>
        public string Team => _team;

        /// <summary>
        /// The team model that answers Allied, Hostile and Neutral for this controller's queries (§17.2). Null uses
        /// <see cref="Jbltx.Ugas.Spatial.DefaultTeamModel"/>. This is the §15.5 seam a title replaces when its
        /// relations are not a partition into teams; data that relies on a replaced model is not portable.
        /// </summary>
        public Jbltx.Ugas.Spatial.ITeamModel TeamModel { get; set; }

        /// <summary>
        /// Sets <see cref="Team"/> for a controller created outside a configuration or a scene (§17.2: "a team given
        /// by the code that creates a GC"). Allowed once, before <see cref="Bootstrap(GameplayControllerConfig)"/>;
        /// the team is fixed after that. An empty string means no team.
        /// </summary>
        /// <exception cref="InvalidOperationException">The team is already fixed.</exception>
        public void AssignTeam(string team)
        {
            if (_teamFixed) throw new InvalidOperationException($"UGAS: the team of '{name}' is fixed for its lifetime (§17.2).");
            _team = string.IsNullOrEmpty(team) ? null : team;
            _teamFixed = true;
        }

        /// <summary>Bootstraps attribute sets, starting values, granted abilities, and starting tags.</summary>
        public void Bootstrap(GameplayControllerConfig config) => Bootstrap(config, null);

        /// <summary>
        /// As <see cref="Bootstrap(GameplayControllerConfig)"/>, on <paramref name="team"/> in place of the
        /// configuration's <c>Team</c> when it is not null (a scene placement's or the creating code's, §17.2).
        /// A team already given with <see cref="AssignTeam"/> stays.
        /// </summary>
        public void Bootstrap(GameplayControllerConfig config, string team) => Bootstrap(config, team, null);

        /// <summary>
        /// As <see cref="Bootstrap(GameplayControllerConfig, string)"/>, with Base Value overrides (a scene
        /// placement's <c>AttributeOverrides</c>, §18.2 rule 3). They replace the configuration's Base Values
        /// once the attribute sets are registered, before any effect (the configuration's <c>OwnedTags</c>
        /// effect and startup effects included) is applied. An initial Base Value is not a write (§5.2).
        /// </summary>
        /// <exception cref="UgasException">An override names an Attribute this controller does not register
        /// (§18.2 rule 4); checked before anything is initialised, and no Attribute is created.</exception>
        public void Bootstrap(GameplayControllerConfig config, string team,
            IEnumerable<KeyValuePair<string, float>> baseValueOverrides)
            => Bootstrap(config, team, baseValueOverrides, true);

        // A world load creates its instances with no startup effect applied and no startup ability granted (§14.6
        // rule 2): the configuration's sets, starting values and OwnedTags effect only; the snapshot gives the rest.
        internal void BootstrapForWorldLoad(GameplayControllerConfig config, string team)
            => Bootstrap(config, team, null, false);

        /// <summary>A number unique to this controller in the process, which its own applications carry as their instigator.</summary>
        internal int InstanceNumber { get { EnsureInitialized(); return _instanceId; } }

        private void Bootstrap(GameplayControllerConfig config, string team,
            IEnumerable<KeyValuePair<string, float>> baseValueOverrides, bool startup)
        {
            _bootConfig = config;
            if (baseValueOverrides != null)
            {
                foreach (var o in baseValueOverrides)
                {
                    if (!ConfigRegisters(config, o.Key))
                        throw new UgasException(
                            $"UGAS: attribute override '{o.Key}' on '{name}' names an Attribute its controller '{config.name}' does not register (§18.2).");
                }
            }

            if (!_teamFixed) AssignTeam(team ?? config.Team);
            // §9.5 rules 3 and 5: the Seed the configuration gives starts the controller stream, before any startup
            // effect draws from it. A world load creates the instance with it too (§14.6), and a snapshot Stream then
            // replaces it.
            if (config.HasSeed) RandomSeed = config.Seed;
            EnsureInitialized();
            foreach (var setDef in config.AttributeSets)
            {
                if (setDef != null) RegisterAttributeSet(new RuntimeAttributeSet(setDef));
            }

            foreach (var sv in config.StartingAttributeValues)
            {
                if (_sets.TryGetValue(sv.SetName, out var set) && set.TryGet(sv.AttributeName, out var attr))
                {
                    attr.BaseValue = sv.BaseValue;
                }
            }

            // §18.2 rule 3: placement overrides are Base Values, set before any effect is applied.
            if (baseValueOverrides != null)
            {
                foreach (var o in baseValueOverrides) FindAttribute(o.Key).BaseValue = o.Value;
            }

            // §4.3: refusals are reported once initialisation completes, so a subscriber that throws never leaves
            // the controller with only part of its abilities, owned tags or startup effects.
            List<(string, string)> refused = null;
            if (startup)
            foreach (var grant in config.GrantedAbilities)
            {
                if (grant.Ability == null) continue;
                string why = GrantRefusal(grant.Ability);
                if (why != null)
                {
                    Debug.LogWarning($"UGAS: '{name}' does not grant '{grant.Ability.AbilityName}': {why} (§4.3).");
                    (refused ??= new List<(string, string)>()).Add((grant.Ability.AbilityName, why));
                    continue;
                }
                GrantAbility(grant.Ability, Mathf.Max(1, grant.Level), grant.InputID); // handles in declaration order
            }

            RecalculateAttributes();

            // §4.3 step 5 / §9.7: the configuration's OwnedTags are one grant from a runtime-generated
            // Infinite effect held for the controller's lifetime, so every owned tag is held by an effect.
            // The definition is shared per config, so no controller owns (or leaks) a copy.
            var ownedTagsEffect = config.GetOwnedTagsEffect();
            if (ownedTagsEffect != null)
            {
                // A world load regenerates it with no effect event (§14.6), before the load is even accepted.
                Effects.MuteEffectEvents = !startup;
                try { ApplyEffect(ownedTagsEffect); }
                finally { Effects.MuteEffectEvents = false; }
            }

            if (!startup) return;
            // §4.3 step 6: initial effects, in declared order.
            foreach (var initial in config.StartupEffects)
            {
                var effect = initial.Effect != null ? initial.Effect : ResolveEffect(initial.EffectClass);
                if (effect == null)
                {
                    Debug.LogWarning($"UGAS: startup effect '{initial.EffectClass}' of '{name}' is not assigned or registered; skipped.");
                    continue;
                }
                ApplyEffect(effect, Mathf.Max(1, initial.Level));
            }
            if (refused == null) return;
            // Every report runs even if one throws; the first failure is rethrown after.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            foreach (var (abilityName, why) in refused)
            {
                try { _effects.Hold(() => OnGrantRefused?.Invoke(abilityName, why)); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            first?.Throw();
        }

        private static bool ConfigRegisters(GameplayControllerConfig config, string attributeName)
        {
            if (string.IsNullOrEmpty(attributeName)) return false;
            foreach (var setDef in config.AttributeSets)
            {
                if (setDef == null) continue;
                foreach (var a in setDef.Attributes)
                    if (a.Name == attributeName) return true;
            }
            return false;
        }

        // ---- Attribute sets ----

        public void RegisterAttributeSet(RuntimeAttributeSet set)
        {
            EnsureInitialized();
            // The commit rollback restores values on the registered sets; it cannot restore a replaced set.
            ThrowIfCommitting(nameof(RegisterAttributeSet));
            foreach (var dep in set.Dependencies)
            {
                if (!_sets.ContainsKey(dep))
                    throw new UgasDependencyException($"AttributeSet '{set.Name}' requires '{dep}', which is not registered.");
            }
            bool replaced = _sets.TryGetValue(set.Name, out var previous);
            _sets[set.Name] = set;
            // §9.4.2: a CustomCalculation modifier skipped while its Attribute was unregistered is now evaluated, once.
            // A calculator that throws leaves the controller as it was before the call.
            try { _effects.CaptureMissingCustomMagnitudes(); }
            catch
            {
                if (replaced) _sets[set.Name] = previous;
                else _sets.Remove(set.Name);
                throw;
            }
            // Pre-intern channels referenced by no effects yet; sized on demand during recompute.
            // A new or replaced set changes values without a Current Value moving from what it held, so
            // the controllers that read this one live recalculate whatever the comparison finds (§9.4.2).
            Recalculate(forceNotify: true);
        }

        public RuntimeAttribute FindAttribute(string attributeName)
        {
            foreach (var set in _sets.Values)
                if (set.TryGet(attributeName, out var attr)) return attr;
            return null;
        }

        public float GetCurrentValue(string attributeName) => FindAttribute(attributeName)?.CurrentValue ?? 0f;
        public float GetBaseValue(string attributeName) => FindAttribute(attributeName)?.BaseValue ?? 0f;

        // ---- Abilities ----

        /// <summary>
        /// Grants <paramref name="ability"/> (§4.5) and returns the new grant's handle, the next in this controller's
        /// grant sequence. Granting the same ability again makes a second, independent grant with its own handle and
        /// activation state; cost and cooldown stay per ability definition, as they are effects (§8.5).
        /// <paramref name="inputId"/> binds the grant to an Input Action (§4.6, §11.9).
        /// </summary>
        public AbilitySpecHandle GrantAbility(GameplayAbilityDefinition ability, int level = 1, string inputId = null)
        {
            if (ability == null) throw new ArgumentNullException(nameof(ability));
            // §4.3: a destroyed GC refuses a grant; the handle is invalid.
            if (_closed) return AbilitySpecHandle.Invalid;
            EnsureInitialized();
            ThrowIfCommitting(nameof(GrantAbility));
            // §4.3, §8.3: an ability the runtime may not grant is refused: no grant, the ability and the reason are
            // reported, and the handle is invalid. The rest of the controller is unaffected.
            string why = GrantRefusal(ability);
            if (why != null)
            {
                Debug.LogWarning($"UGAS: '{name}' does not grant '{ability.AbilityName}': {why} (§4.3).");
                // Held until any enclosing operation commits, so a throwing subscriber cannot interrupt it.
                _effects.Hold(() => OnGrantRefused?.Invoke(ability.AbilityName, why));
                return AbilitySpecHandle.Invalid;
            }
            return GrantAbilityCore(ability, level, inputId, AbilitySpecHandle.Invalid);
        }

        // Grants under `handle` when valid (restore, §14.4 step 3), else the next in the grant sequence. The sequence
        // moves past a restored handle, so a later grant never takes it while it is live.
        private AbilitySpecHandle GrantAbilityCore(GameplayAbilityDefinition ability, int level, string inputId, AbilitySpecHandle handle)
        {
            // A fresh handle skips any still live (a grant an effect kept across a restore may sit above the restored
            // sequence); a handle is checked before anything changes, so a refused one leaves no partial grant.
            if (!handle.IsValid)
                do handle = new AbilitySpecHandle(++_lastGrantHandle); while (_grantsByHandle.ContainsKey(handle));
            else if (_grantsByHandle.ContainsKey(handle))
                throw new InvalidOperationException($"Grant handle {handle.Value} is already live.");
            else if (handle.Value > _lastGrantHandle) _lastGrantHandle = handle.Value;
            var instance = new GameplayAbility(ability, level);
            instance.Grant(this);
            instance.Ended = OnAbilityEnded;
            instance.Handle = handle;
            instance.InputID = string.IsNullOrEmpty(inputId) ? null : inputId;
            int at = _grants.Count; // keep _grants in ascending handle order (a restored handle may be lower)
            while (at > 0 && _grants[at - 1].Handle.CompareTo(handle) > 0) at--;
            _grants.Insert(at, instance);
            _grantsByHandle.Add(instance.Handle, instance);
            return instance.Handle;
        }

        /// <summary>
        /// Raised when the runtime refuses to grant an ability (§8.3): one an effect's <c>GrantedAbilities</c> entry
        /// names (§9.8 rule 7; the effect is applied without that grant), or one <see cref="GrantAbility"/> or the
        /// configuration grants (§4.3; no grant is made). Carries the ability's name and the reason.
        /// </summary>
        public event Action<string, string> OnGrantRefused;

        /// <summary>
        /// Why <paramref name="ability"/> may not be granted (§8.3: a Cost effect that is not Instant, or a Cooldown
        /// effect that is not durational or grants no <c>Cooldown.*</c> tag, or either one that lists <c>RemoveEffectsWithTags</c> or declares an Area), or null when it may.
        /// </summary>
        public static string GrantRefusal(GameplayAbilityDefinition ability)
        {
            if (ability == null) return "the ability is not known";
            var cost = ability.Cost;
            if (cost != null && cost.HasArea)
                return $"its Cost effect '{cost.EffectName}' declares an Area (§8.3, §17.3)";
            if (cost != null && cost.DurationPolicy != DurationPolicy.Instant)
                return $"its Cost effect '{cost.EffectName}' is not Instant (§8.3)";
            if (cost != null && cost.RemoveEffectsWithTags.Count > 0)
                return $"its Cost effect '{cost.EffectName}' lists RemoveEffectsWithTags (§8.3)";
            var cooldown = ability.Cooldown;
            if (cooldown != null && cooldown.HasArea)
                return $"its Cooldown effect '{cooldown.EffectName}' declares an Area (§8.3, §17.3)";
            if (cooldown != null && cooldown.RemoveEffectsWithTags.Count > 0)
                return $"its Cooldown effect '{cooldown.EffectName}' lists RemoveEffectsWithTags (§8.3)";
            if (cooldown != null)
            {
                if (cooldown.DurationPolicy == DurationPolicy.Instant)
                    return $"its Cooldown effect '{cooldown.EffectName}' is not durational (§8.3)";
                bool tagged = false;
                foreach (var t in cooldown.GrantedTags)
                    if (t != null && t.StartsWith("Cooldown.", StringComparison.Ordinal)) { tagged = true; break; }
                if (!tagged) return $"its Cooldown effect '{cooldown.EffectName}' grants no Cooldown.* tag (§8.3)";
            }
            return null;
        }

        // §9.8 rule 1: a running instance makes one grant per entry of its effect's GrantedAbilities, in declaration
        // order, each at the entry's level; the instance holds them. A refused entry makes no grant and takes no handle
        // (rule 7). `saved` gives the handles a restored instance held (§14.4 step 3), one per granted entry.
        // `handle` is the instance's handle, read before the tag callbacks that ran just before: a callback that removed
        // the instance (and pooled its record) leaves nothing to grant.
        internal void GrantForEffect(ActiveGameplayEffect instance, int handle, IReadOnlyList<AbilitySpecHandle> saved = null)
        {
            if (instance.Definition == null || instance.Handle != handle) return;
            var entries = instance.Definition.GrantedAbilities;
            int k = 0;
            // Refusals are reported once every grant is made, so a subscriber that throws or removes the instance
            // never leaves it running with only part of its grants (§9.8 rule 1).
            List<(string, string)> refused = null;
            for (int i = 0; i < entries.Count; i++)
            {
                var entry = entries[i];
                string why = GrantRefusal(entry.Ability);
                if (why != null)
                {
                    Debug.LogWarning($"UGAS: effect '{instance.Definition.EffectName}' does not grant '{entry.Name}': {why} (§9.8).");
                    (refused ??= new List<(string, string)>()).Add((entry.Name, why));
                    continue;
                }
                var grant = saved != null && k < saved.Count ? saved[k] : AbilitySpecHandle.Invalid;
                k++;
                if (grant.IsValid && _grantsByHandle.ContainsKey(grant)) grant = AbilitySpecHandle.Invalid;
                grant = GrantAbilityCore(entry.Ability, entry.GrantLevel, entry.InputID, grant);
                _grantsByHandle[grant].HeldByEffect = handle;
                instance.HeldGrants.Add(grant);
            }
            if (refused == null) return;
            // §9.8 rule 1: notifications are dispatched after the whole application. The report joins the effects
            // system's held events, so a subscriber that throws or removes the instance runs only once the
            // application (execution on application, cues) has settled.
            foreach (var (name, why) in refused) _effects.Hold(() => OnGrantRefused?.Invoke(name, why));
        }

        // §14.4 step 3: a retained instance a restored record folds into (§9.6, §17.4) holds the record's grants, so
        // its grants take the record's saved handles, in entry order.
        internal void TakeSavedEffectGrants(ActiveGameplayEffect instance, IReadOnlyList<AbilitySpecHandle> saved)
        {
            if (saved == null) return;
            for (int k = 0; k < saved.Count && k < instance.HeldGrants.Count; k++)
            {
                var to = saved[k];
                if (!to.IsValid || _grantsByHandle.ContainsKey(to)) continue;
                if (!_grantsByHandle.TryGetValue(instance.HeldGrants[k], out var a)) continue;
                _grantsByHandle.Remove(a.Handle);
                _grants.Remove(a);
                Rehandle(a, to);
            }
        }

        // §14.4 step 2: a retained instance moved to a new effect handle keeps its grants; they name their holder again.
        internal void MoveEffectGrants(ActiveGameplayEffect instance, int to)
        {
            foreach (var h in instance.HeldGrants)
                if (_grantsByHandle.TryGetValue(h, out var a)) a.HeldByEffect = to;
        }

        // Puts a detached grant back under `to`: in grant order, in its holder's grants, and in every attempt of it
        // still in progress, so the attempt follows its grant (§8.8.1) and no attempt names a handle another grant owns.
        private void Rehandle(GameplayAbility a, AbilitySpecHandle to)
        {
            var old = a.Handle;
            a.Handle = to;
            int at = _grants.Count;
            while (at > 0 && _grants[at - 1].Handle.CompareTo(to) > 0) at--;
            _grants.Insert(at, a);
            _grantsByHandle.Add(to, a);
            foreach (var ae in _effects.ActiveEffects)
                if (ae.Handle == a.HeldByEffect)
                {
                    int j = ae.HeldGrants.IndexOf(old);
                    if (j >= 0) ae.HeldGrants[j] = to;
                }
            foreach (var attempt in _attemptsInStartOrder)
                if (attempt.Ability == a && attempt.Handle == old) attempt.Handle = to;
        }

        // §9.8 rule 4: an instance that ends cancels the attempts of its grants and retires their pending attempts,
        // then removes the grants; its modifiers and tags go after (the caller). Nothing is refunded.
        internal void ReleaseEffectGrants(ActiveGameplayEffect instance)
        {
            if (instance.HeldGrants.Count == 0) return;
            var held = new List<GameplayAbility>(instance.HeldGrants.Count);
            foreach (var h in instance.HeldGrants)
                if (_grantsByHandle.TryGetValue(h, out var a)) held.Add(a);
            instance.HeldGrants.Clear();
            if (held.Count == 0) return;
            BeginTx();
            try
            {
                RetireAttempts(x => held.Contains(x.Ability));
                for (int i = 0; i < held.Count; i++) RemoveGrant(held[i]);
                for (int i = 0; i < held.Count; i++) held[i].Ungrant();
            }
            finally { EndTx(); }
        }

        // A rolled-back application (§8.4) leaves nothing: its instance's grants go with no callback.
        internal void DropEffectGrants(ActiveGameplayEffect instance)
        {
            foreach (var h in instance.HeldGrants)
                if (_grantsByHandle.TryGetValue(h, out var a)) { RemoveGrant(a); a.Ungrant(); }
            instance.HeldGrants.Clear();
        }

        /// <summary>Every grant on this controller, in grant order (ascending handle, §8.1).</summary>
        public IReadOnlyList<GameplayAbility> GrantedAbilities => _grants;

        /// <summary>A copy of this controller's grants, in grant order (§4.5). Reading them changes nothing.</summary>
        public List<GameplayAbility> GetGrantedAbilities() => new List<GameplayAbility>(_grants);

        /// <summary>The grant with this handle, or null when it was never issued or has been ungranted.</summary>
        public GameplayAbility GetAbility(AbilitySpecHandle handle) =>
            _grantsByHandle.TryGetValue(handle, out var a) ? a : null;

        /// <summary>The lowest-handle grant of the ability named <paramref name="abilityName"/>, or null.</summary>
        public GameplayAbility GetAbility(string abilityName)
        {
            for (int i = 0; i < _grants.Count; i++)
                if (string.Equals(_grants[i].Definition.AbilityName, abilityName, StringComparison.Ordinal)) return _grants[i];
            return null;
        }

        /// <summary>The handles of every grant of the ability named <paramref name="abilityName"/>, ascending.</summary>
        public List<AbilitySpecHandle> GetAbilityHandles(string abilityName)
        {
            var result = new List<AbilitySpecHandle>();
            for (int i = 0; i < _grants.Count; i++)
                if (string.Equals(_grants[i].Definition.AbilityName, abilityName, StringComparison.Ordinal)) result.Add(_grants[i].Handle);
            return result;
        }

        /// <summary>
        /// Attempts to activate the grant <paramref name="handle"/> (§4.5), carrying <paramref name="target"/> as its
        /// target data: the target of the §8.3 range check (check 8) and the supplied target of its tasks (§10.8
        /// target selection rule 1). Null carries no target data. An unknown or ungranted handle fails the Granted check.
        /// </summary>
        public bool TryActivateAbility(AbilitySpecHandle handle, UgasController target = null)
        {
            EnsureInitialized();
            ThrowIfCommitting(nameof(TryActivateAbility));
            return TryActivateGrant(GetAbility(handle), target);
        }

        /// <summary>
        /// As <see cref="TryActivateAbility(AbilitySpecHandle, UgasController)"/>, for an attempt that carries a
        /// <c>PredictionKey</c> seed (§13.8.1): its activation stream is the stream of (<c>Seed</c>, <c>Sub</c>), and every
        /// application its Commit and its tasks make takes its seed from it (§9.5 rule 3). Without one the attempt takes a
        /// derived seed from this controller's stream at the start of Commit.
        /// </summary>
        public bool TryActivateAbility(AbilitySpecHandle handle, UgasController target, ActivationSeed seed)
        {
            EnsureInitialized();
            ThrowIfCommitting(nameof(TryActivateAbility));
            return TryActivateGrant(GetAbility(handle), target, seed);
        }

        /// <summary>Obsolete: use <see cref="TryActivateAbilityByName"/>.</summary>
        [Obsolete("Use TryActivateAbilityByName (§8.3), or TryActivateAbility(handle) for one grant.")]
        public bool TryActivateAbility(string abilityName) => TryActivateAbilityByName(abilityName, null);

        /// <summary>Obsolete: use <see cref="TryActivateAbilityByName"/>.</summary>
        [Obsolete("Use TryActivateAbilityByName (§8.3), or TryActivateAbility(handle, target) for one grant.")]
        public bool TryActivateAbility(string abilityName, UgasController target) => TryActivateAbilityByName(abilityName, target);

        /// <summary>
        /// Activates by ability name (§8.3): attempts this controller's grants of that ability in ascending handle order and
        /// stops at the first that activates. Returns true when one did. Each grant tried is a separate attempt that
        /// fails on its own; with no grant of the ability, the call fails the Granted check once (§8.3 check 1).
        /// <paramref name="target"/> is carried as in <see cref="TryActivateAbility(AbilitySpecHandle, UgasController)"/>.
        /// </summary>
        public bool TryActivateAbilityByName(string abilityName, UgasController target = null)
        {
            EnsureInitialized();
            ThrowIfCommitting(nameof(TryActivateAbilityByName));
            var handles = GetAbilityHandles(abilityName);
            for (int i = 0; i < handles.Count; i++)
            {
                // An earlier attempt's callbacks may have ungranted a later grant: it is skipped, not activated.
                var grant = GetAbility(handles[i]);
                if (grant != null && TryActivateGrant(grant, target)) return true;
            }
            return false;
        }

        /// <summary>
        /// As <see cref="TryActivateAbilityByName(string, UgasController)"/>, every attempt carrying the <c>PredictionKey</c>
        /// seed <paramref name="seed"/> (§9.5 rule 3, §13.8.1). Only an attempt that commits holds an activation stream.
        /// </summary>
        public bool TryActivateAbilityByName(string abilityName, UgasController target, ActivationSeed seed)
        {
            EnsureInitialized();
            ThrowIfCommitting(nameof(TryActivateAbilityByName));
            var handles = GetAbilityHandles(abilityName);
            for (int i = 0; i < handles.Count; i++)
            {
                var grant = GetAbility(handles[i]);
                if (grant != null && TryActivateGrant(grant, target, seed)) return true;
            }
            return false;
        }

        /// <summary>
        /// Activates by input (§11.9): attempts every grant whose InputID names <paramref name="inputId"/>, in ascending
        /// handle order, whether or not an earlier one activated. Returns true when at least one activated.
        /// </summary>
        public bool TryActivateAbilitiesByInputID(string inputId, UgasController target = null)
        {
            EnsureInitialized();
            ThrowIfCommitting(nameof(TryActivateAbilitiesByInputID));
            if (string.IsNullOrEmpty(inputId)) return false;
            var handles = new List<AbilitySpecHandle>();
            for (int i = 0; i < _grants.Count; i++)
                if (string.Equals(_grants[i].InputID, inputId, StringComparison.Ordinal)) handles.Add(_grants[i].Handle);
            bool any = false;
            for (int i = 0; i < handles.Count; i++)
            {
                var grant = GetAbility(handles[i]);
                if (grant != null && TryActivateGrant(grant, target)) any = true;
            }
            return any;
        }

        private bool TryActivateGrant(GameplayAbility ability, UgasController target, ActivationSeed? seed = null)
        {
            // §4.3: a destroyed GC holds no grant; from the start of its cleanup an activation fails.
            if (ability == null || _closed) return false;

            // §8.7: refuse activation while a currently-active ability blocks this ability's identity tags.
            if (IsBlockedByActiveAbility(ability)) return false;

            // §8.4: the synchronous commit is a transaction too; callbacks (and ungrants they request) run after it.
            BeginTx();
            try
            {
                // §8.4 steps 4-5 / §8.6: a successful commit cancels every active ability whose identity tags it
                // names (the combo cancel / commitment lockout) before its own tasks start; a failed one cancels nothing.
                return ability.TryActivate(this, target, () => CancelActiveAbilitiesMatching(ability), seed);
            }
            finally { EndTx(); }
        }

        // A direct GameplayAbility.TryActivate(this): its Commit runs in a transaction, as TryActivateGrant's does, so
        // effect events wait for the commit to settle and refused costs and cooldowns are recorded.
        // §4.3: an ability end runs as one operation of this GC, so a destruction one of its cleanup tasks requests
        // is carried out once every cleanup task has run.
        internal void RunAbilityEnd(Action end)
        {
            BeginTx();
            try { end(); }
            finally { EndTx(); }
        }

        internal bool TryActivateDirect(GameplayAbility ability)
        {
            ThrowIfCommitting(nameof(GameplayAbility.TryActivate));
            // §4.3: from the start of its cleanup a destroyed GC refuses every activation.
            if (_closed) return false;
            BeginTx();
            try
            {
                return ability.TryActivate(this, null);
            }
            finally
            {
                // Registered even when the startup threw after the ability became Active, before EndTx can destroy.
                _directActivations.RemoveAll(a => a.State != AbilityState.Active);
                if (ability.State == AbilityState.Active && !_directActivations.Contains(ability)) _directActivations.Add(ability);
                EndTx();
            }
        }

        // ---- §8.8 asynchronous activation ----

        private readonly Dictionary<string, ActivationAttempt> _attempts = new Dictionary<string, ActivationAttempt>(StringComparer.Ordinal);
        private readonly List<ActivationAttempt> _attemptsInStartOrder = new List<ActivationAttempt>();
        private readonly List<ActivationAttempt> _dueScratch = new List<ActivationAttempt>();
        private System.Diagnostics.Stopwatch _monotonic;
        private Func<double> _clock;

        /// <summary>
        /// The monotonic clock (milliseconds) that activation deadlines are measured on (§8.8.1). Elapsed
        /// real time, unaffected by pause or time scale. Defaults to a stopwatch started on first use;
        /// assign one to drive deadlines from a server clock or a test.
        /// </summary>
        public Func<double> MonotonicClock
        {
            get => _clock ??= DefaultClock;
            set => _clock = value;
        }

        /// <summary>Milliseconds on <see cref="MonotonicClock"/>.</summary>
        public double MonotonicMillis => MonotonicClock();

        private double DefaultClock()
        {
            _monotonic ??= System.Diagnostics.Stopwatch.StartNew();
            return _monotonic.Elapsed.TotalMilliseconds;
        }

        /// <summary>The documented default for an omitted timeout (§8.8.1): 5000 ms. Must be finite and positive.</summary>
        public double DefaultActivationTimeoutMs
        {
            get => _defaultTimeoutMs;
            set
            {
                if (!IsValidTimeout(value)) throw new ArgumentOutOfRangeException(nameof(value), "invalid default timeout");
                _defaultTimeoutMs = value;
            }
        }
        private double _defaultTimeoutMs = 5000;

        /// <summary>
        /// How many attempt IDs this controller can know (default 64). Every new ID counts, whatever its outcome,
        /// until <see cref="ForgetEndedActivationAttempts"/>; a retransmission adds nothing.
        /// </summary>
        public int MaxActivationRequests { get; set; } = 64;

        /// <summary>
        /// The adapter's commit step (§8.8.3), for instance an idempotent remote reserve/commit keyed by the
        /// attempt ID. Called inside the commit transaction after the recheck and before any mutation; returning
        /// false fails the commit, which rejects the attempt with nothing spent.
        /// </summary>
        public Func<ActivationAttempt, bool> ActivationCommitHook { get; set; }

        /// <summary>Raised after an attempt changes phase: once at start, once at its terminal outcome, once when it ends.</summary>
        public event Action<ActivationAttempt, ActivationEvent> OnActivationAttempt;

        /// <summary>Every attempt ID this controller knows, in start order.</summary>
        public IReadOnlyList<ActivationAttempt> ActivationAttempts => _attemptsInStartOrder;

        /// <summary>The attempt with this ID, or null.</summary>
        public ActivationAttempt GetActivationAttempt(string attemptId) =>
            attemptId != null && _attempts.TryGetValue(attemptId, out var a) ? a : null;

        private static bool IsValidTimeout(double ms) => ms > 0 && !double.IsInfinity(ms) && !double.IsNaN(ms);

        /// <summary>
        /// Starts an asynchronous activation (§8.8.1, §8.8.3) under the immutable <paramref name="attemptId"/>.
        /// The synchronous checks (granted, tags, cost, cooldown, another pending or active attempt) run first:
        /// failing any rejects the attempt at once. Otherwise the ability enters PendingConfirmation with a
        /// deadline of now + timeout on <see cref="MonotonicClock"/>, and nothing is committed until
        /// <see cref="ResolveActivation"/>. Repeating a known ID with the same payload is a retransmission and
        /// returns the existing attempt unchanged; a different payload throws.
        /// <paramref name="setByCaller"/> is part of the payload and feeds the cost magnitudes (§9.4.2).
        /// </summary>
        /// <exception cref="UgasActivationException">Invalid timeout, identity reused, or request budget exhausted.</exception>
        public ActivationAttempt BeginActivation(string attemptId, AbilitySpecHandle handle, double? timeoutMs = null,
            IReadOnlyDictionary<string, float> setByCaller = null)
            => BeginActivationCore(attemptId, true, GetAbility(handle)?.Definition.AbilityName, handle, timeoutMs, setByCaller);

        /// <summary>
        /// As <see cref="BeginActivation(string, AbilitySpecHandle, double?, IReadOnlyDictionary{string, float})"/>, naming
        /// the ability instead of a grant: the attempt goes to the first of its grants, in ascending handle order, that
        /// passes the synchronous checks (<see cref="ActivationAttempt.Handle"/> tells which). It is Rejected when none does.
        /// </summary>
        public ActivationAttempt BeginActivation(string attemptId, string abilityName, double? timeoutMs = null,
            IReadOnlyDictionary<string, float> setByCaller = null)
            => BeginActivationCore(attemptId, false, abilityName, AbilitySpecHandle.Invalid, timeoutMs, setByCaller);

        private ActivationAttempt BeginActivationCore(string attemptId, bool byHandle, string abilityName, AbilitySpecHandle handle,
            double? timeoutMs, IReadOnlyDictionary<string, float> setByCaller)
        {
            EnsureInitialized();
            ThrowIfCommitting(nameof(BeginActivation));
            if (string.IsNullOrEmpty(attemptId)) throw new ArgumentException("attempt ID required", nameof(attemptId));
            double timeout = timeoutMs ?? _defaultTimeoutMs;
            if (!IsValidTimeout(timeout)) throw new UgasActivationException(ActivationError.InvalidTimeout);

            if (_attempts.TryGetValue(attemptId, out var known))
            {
                if (!known.SamePayload(byHandle, abilityName, handle, timeout, setByCaller))
                    throw new UgasActivationException(ActivationError.IdentityReused);
                return known; // retransmission: whatever became of the attempt
            }
            if (_attempts.Count >= MaxActivationRequests) throw new UgasActivationException(ActivationError.BudgetExhausted);

            double now = MonotonicMillis;
            var attempt = new ActivationAttempt(attemptId, abilityName, handle, byHandle, timeout, now + timeout,
                _attemptsInStartOrder.Count, setByCaller);
            _attempts.Add(attemptId, attempt);
            _attemptsInStartOrder.Add(attempt);

            List<GameplayAbility> candidates;
            if (byHandle)
            {
                candidates = new List<GameplayAbility>(1);
                var g = GetAbility(handle);
                if (g != null) candidates.Add(g);
            }
            else
            {
                candidates = new List<GameplayAbility>();
                for (int i = 0; i < _grants.Count; i++)
                    if (string.Equals(_grants[i].Definition.AbilityName, abilityName, StringComparison.Ordinal)) candidates.Add(_grants[i]);
            }

            // A transaction too: the Pending (or Rejected) notification goes through the same queue as every
            // later lifecycle event, so a subscriber that resolves or cancels at once cannot overtake it.
            BeginTx();
            try
            {
                GameplayAbility ability = null;
                try
                {
                    for (int i = 0; i < candidates.Count && ability == null && !_closed && !_destroyed && !_tornDown; i++)
                    {
                        var c = candidates[i];
                        if (c.State == AbilityState.Granted && !IsBlockedByActiveAbility(c)
                            && c.MeetsActivationRequirements(this, attempt.SetByCaller))
                            ability = c;
                    }
                }
                catch
                {
                    // A throwing cost calculation or curve is a failed validation: the attempt ends Rejected.
                    if (attempt.Phase == ActivationPhase.Pending) Terminalize(attempt, ActivationOutcome.Rejected);
                    throw;
                }
                if (ability == null)
                {
                    Terminalize(attempt, ActivationOutcome.Rejected);
                    return attempt;
                }
                attempt.Ability = ability;
                attempt.Handle = ability.Handle;
                ability.EnterPendingConfirmation();
                Notify(attempt, ActivationEvent.Pending);
                return attempt;
            }
            finally { EndTx(); }
        }

        /// <summary>
        /// Delivers the validation result for a pending attempt (§8.8.3). Ignored unless that attempt is pending.
        /// Commits only when <paramref name="ok"/>, before the deadline (compared against the clock itself, so a
        /// timeout callback that has not run yet does not matter), the requirements still hold, and the commit
        /// step succeeds; recheck and commit run in one step. Otherwise the attempt is rejected with nothing spent.
        /// </summary>
        public ActivationOutcome? ResolveActivation(string attemptId, bool ok)
        {
            EnsureInitialized();
            var attempt = GetActivationAttempt(attemptId);
            if (attempt == null || attempt.Phase != ActivationPhase.Pending) return attempt?.Outcome;
            if (InTx)
            {
                // §8.8.3: resolutions are serialized. One requested from inside another (e.g. from the commit
                // hook) runs after it settles, against the state it left; until then the attempt is pending.
                DeferRequest(() => ResolveActivation(attemptId, ok));
                return null;
            }
            BeginTx();
            try { ResolveCore(attempt, ok); }
            finally { EndTx(); }
            return attempt.Outcome;
        }

        private void ResolveCore(ActivationAttempt attempt, bool ok)
        {
            var ability = attempt.Ability;
            bool valid;
            try
            {
                valid = ok && CanStillCommit(attempt)
                    && (ActivationCommitHook == null || (ActivationCommitHook(attempt) && CanStillCommit(attempt)));
            }
            catch
            {
                // A throwing commit hook (e.g. a failed remote reservation) is a failed validation: the attempt
                // is rejected with nothing spent, so a later resolution sees a terminal outcome.
                if (attempt.Phase == ActivationPhase.Pending)
                {
                    ability?.LeavePendingConfirmation();
                    Terminalize(attempt, ActivationOutcome.Rejected);
                }
                throw;
            }
            if (attempt.Phase != ActivationPhase.Pending) return; // the commit hook ended it
            if (!valid)
            {
                ability?.LeavePendingConfirmation();
                Terminalize(attempt, ActivationOutcome.Rejected);
                return;
            }
            // §8.4: the commit is all-or-nothing. Foreign code inside it (an execution calculation) can still
            // refuse the cooldown after the cost is spent, so mark the state first and roll back on refusal.
            var mark = MarkCommit();
            // Condition waits (§10.7 rule 9) only see the commit's events once it is kept.
            _effects.HoldConditions();
            bool kept = false;
            try
            {
                // §9.5: an execution calculation only produces modifier results. Lifecycle calls it makes anyway
                // (remove an effect, cancel or resolve an attempt, ungrant, destroy) are queued until the commit
                // settles, so the rollback below never has to restore foreign state and never drops those requests.
                _committing = true;
                try { ability.CommitPending(this, attempt.SetByCaller); }
                catch
                {
                    _committing = false;
                    AbortCommit(attempt, ability, mark);
                    throw;
                }
                finally { _committing = false; }
                // The final gate (§8.8.3): accepted only if, after all foreign code ran, the attempt is still pending,
                // the controller is alive, the deadline has not passed, and both cost and cooldown applied.
                var def = ability.Definition;
                if (attempt.Phase != ActivationPhase.Pending || ability.State != AbilityState.PendingConfirmation
                    || _closed || _destroyed || _tornDown || MonotonicMillis >= attempt.Deadline
                    || (def.Cost != null && _effects.RejectedSince(mark.Rejections, def.Cost))
                    || (def.Cooldown != null && _effects.RejectedSince(mark.Rejections, def.Cooldown)))
                {
                    AbortCommit(attempt, ability, mark);
                    return;
                }
                kept = true;
            }
            finally { _effects.ReleaseConditions(false); }
            // Accepted only once the commit is durable, and queued before the ability's tasks start, so an
            // ability whose tasks all finish at once still reports Accepted before Ended.
            attempt.Outcome = ActivationOutcome.Accepted;
            attempt.Phase = ActivationPhase.Active;
            Notify(attempt, ActivationEvent.Accepted);
            // The commit is kept: the condition waits its events met complete now (§10.7 rule 9). One that
            // throws does not stop the activation from finishing; the first exception is rethrown at the end.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            try { _effects.CheckConditionWaits(); }
            catch (Exception e) { first = System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            // §8.4 step 4 before step 5: the abilities this one cancels end before its tasks start.
            try { CancelActiveAbilitiesMatching(ability); }
            catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            try { ability.EnterActive(this); }
            catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            try { FlushAfterCommit(); }
            catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            // A cancel that arrived while committing (from an ability task) runs now; callbacks are still held.
            if (attempt.CancelRequested && attempt.Phase == ActivationPhase.Active) CancelActivation(attempt.Id);
            first?.Throw();
        }

        // §8.4 on the synchronous path (TryActivateAbility): the mark taken before the Commit.
        internal CommitMark MarkSyncCommit() => MarkCommit();

        // §8.4: the Commit stands unless its Cost or its Cooldown was refused by the tests of §9.1.
        internal bool SyncCommitKept(GameplayAbility ability, CommitMark mark)
        {
            var def = ability.Definition;
            return !((def.Cost != null && _effects.RejectedSince(mark.Rejections, def.Cost))
                || (def.Cooldown != null && _effects.RejectedSince(mark.Rejections, def.Cooldown)));
        }

        // §8.4: a failed synchronous Commit is undone as a failed asynchronous one is.
        internal void RollBackSyncCommit(CommitMark mark) => RollBack(mark);

        // §8.8.3: a synchronous Commit runs under the commit gate, as ResolveCore's does, so lifecycle requests its foreign
        // code makes are queued (or refused) and never escape a rollback.
        internal void RunSyncCommit(Action commit)
        {
            if (_committing) { commit(); return; }
            _committing = true;
            try { commit(); }
            finally { _committing = false; }
        }

        // Once a synchronous Commit is kept or rolled back: the requests it queued join the queue, and run now when no
        // transaction is open to run them.
        internal void SettleSyncCommit()
        {
            if (_committing) return;
            FlushAfterCommit();
            if (!InTx) { BeginTx(); EndTx(); }
        }

        private bool CanStillCommit(ActivationAttempt attempt) =>
            !_closed && !_destroyed && !_tornDown && MonotonicMillis < attempt.Deadline && CanCommit(attempt);

        // Undoes a commit that did not pass the final gate (or threw) and rejects the attempt if still pending.
        private void AbortCommit(ActivationAttempt attempt, GameplayAbility ability, CommitMark mark)
        {
            RollBack(mark);
            FlushAfterCommit();
            ability.AbandonCommit();
            if (attempt.Phase == ActivationPhase.Pending) Terminalize(attempt, ActivationOutcome.Rejected);
        }

        internal sealed class CommitMark
        {
            public UgasRandom ControllerStream;
            public Dictionary<RuntimeAttribute, float> BaseValues;
            public HashSet<int> Handles;
            public Dictionary<int, RecordState> Records;
            public Dictionary<int, int> Tags;
            public int Events, Rejections, Deferred;
        }

        // The fields a RunInMerge application changes in place on an existing record (§9.6), including the
        // restore-time PendingCapture flag the merge clears.
        internal struct RecordState
        {
            public int InstanceCount, Level;
            public double Duration, ExpiresAt, ExpiresAtError;
            public IUgasRuntime Source;
            public IReadOnlyDictionary<string, float> SetByCaller;
            public float[] Captured, CapturedValues, CustomMagnitudes;
            public bool PendingCapture, PendingApplicationCaptures, NoInstigator;
            public string SourceAbility;
            // Replaced, never changed in place, so the references are kept as they are.
            public Dictionary<string, float> SourceApplicationCaptures, TargetApplicationCaptures;
            public IReadOnlyDictionary<string, float> KeptSourceValues;

            public static RecordState Of(ActiveGameplayEffect a) => new RecordState
            {
                InstanceCount = a.InstanceCount, Level = a.Level, Duration = a.Duration, ExpiresAt = a.ExpiresAt, ExpiresAtError = a.ExpiresAtError,
                Source = a.Source, SetByCaller = a.SetByCaller, Captured = (float[])a.Captured?.Clone(), CapturedValues = (float[])a.CapturedValues?.Clone(),
                CustomMagnitudes = (float[])a.CustomMagnitudes?.Clone(),
                PendingCapture = a.PendingCapture, KeptSourceValues = a.KeptSourceValues, NoInstigator = a.NoInstigator,
                SourceAbility = a.SourceAbility, PendingApplicationCaptures = a.PendingApplicationCaptures,
                SourceApplicationCaptures = a.SourceApplicationCaptures, TargetApplicationCaptures = a.TargetApplicationCaptures,
            };

            public void RestoreTo(ActiveGameplayEffect a, UgasController target)
            {
                a.InstanceCount = InstanceCount;
                a.Level = Level;
                a.Duration = Duration;
                a.ExpiresAt = ExpiresAt;
                a.ExpiresAtError = ExpiresAtError;
                a.SetByCaller = SetByCaller;
                a.Captured = (float[])Captured?.Clone();
                a.CapturedValues = (float[])CapturedValues?.Clone();
                a.CustomMagnitudes = (float[])CustomMagnitudes?.Clone();
                a.PendingCapture = PendingCapture;
                a.PendingApplicationCaptures = PendingApplicationCaptures;
                a.SourceApplicationCaptures = SourceApplicationCaptures;
                a.TargetApplicationCaptures = TargetApplicationCaptures;
                a.KeptSourceValues = KeptSourceValues;
                a.NoInstigator = NoInstigator;
                a.SourceAbility = SourceAbility;
                a.Source = Source;
                // A source destroyed during the commit stays destroyed: keep the values it had when destroyed
                // (§9.4.2, §14.3.2), whether or not the record was still subscribed to it then.
                if (a.KeptSourceValues == null && Source is UgasController c && !c.Exists)
                    a.KeptSourceValues = c.ValuesAtDestroy(a.Definition, target);
            }
        }

        private CommitMark MarkCommit()
        {
            var m = new CommitMark
            {
                ControllerStream = _controllerStream,
                BaseValues = new Dictionary<RuntimeAttribute, float>(),
                Handles = new HashSet<int>(),
                Records = new Dictionary<int, RecordState>(),
                Tags = _ownedTags.CaptureCounts(),
                Events = _effects.BatchMark,
                Rejections = _effects.RejectionMark,
                Deferred = _deferred.Count,
            };
            foreach (var set in _sets.Values)
                foreach (var attr in set.Attributes) m.BaseValues[attr] = attr.BaseValue;
            foreach (var a in _effects.ActiveEffects) { m.Handles.Add(a.Handle); m.Records[a.Handle] = RecordState.Of(a); }
            foreach (var a in _effects.QueuedEffects) { m.Handles.Add(a.Handle); m.Records[a.Handle] = RecordState.Of(a); }
            return m;
        }

        // Undoes a failed commit: effects it added go, base values and owned tags return to the mark, and what
        // it raised (still held by the transaction) is dropped, so no subscriber ever sees the failed commit.
        private void RollBack(CommitMark m)
        {
            // Queued additions go first, and the discard never promotes or executes a RunInSequence successor,
            // so no effect the rollback cannot see is started by the rollback itself.
            var added = new List<int>();
            foreach (var a in _effects.QueuedEffects) if (!m.Handles.Contains(a.Handle)) added.Add(a.Handle);
            foreach (var a in _effects.ActiveEffects) if (!m.Handles.Contains(a.Handle)) added.Add(a.Handle);
            for (int i = 0; i < added.Count; i++) _effects.DiscardForRollback(added[i]);
            // A merge folded into an existing record changes it in place; put it back as it was.
            foreach (var a in _effects.ActiveEffects) if (m.Records.TryGetValue(a.Handle, out var r)) r.RestoreTo(a, this);
            foreach (var a in _effects.QueuedEffects) if (m.Records.TryGetValue(a.Handle, out var r)) r.RestoreTo(a, this);
            foreach (var kv in m.BaseValues) kv.Key.BaseValue = kv.Value;
            // §9.5 rule 3: the draws of a failed Commit are rolled back with it: the derived seed the attempt took, and
            // the seeds its staged applications took, are given back.
            _controllerStream = m.ControllerStream;
            _ownedTags.RestoreCounts(m.Tags);
            _effects.DiscardHeldSince(m.Events);
            for (int i = m.Deferred; i < _deferred.Count; i++) _effects.ForgetOrderKey(_deferred[i]);
            if (_deferred.Count > m.Deferred) _deferred.RemoveRange(m.Deferred, _deferred.Count - m.Deferred);
            RecalculateAttributes();
        }

        // The §8.8.3 recheck: still granted and pending, not blocked, requirements met, and the cost
        // application would succeed. Run before the commit hook and again after it, since the hook is foreign
        // code that may change state. The cooldown is checked where it applies, after the cost: the cost may
        // establish its requirements, and a refusal there rolls the whole commit back.
        private bool CanCommit(ActivationAttempt attempt)
        {
            var ability = attempt.Ability;
            return ability != null && _grantsByHandle.TryGetValue(ability.Handle, out var current) && current == ability
                && ability.State == AbilityState.PendingConfirmation
                && !IsBlockedByActiveAbility(ability)
                && ability.MeetsActivationRequirements(this, attempt.SetByCaller)
                && CommitEffectsApply(ability);
        }

        // §8.4: a commit whose cost would be refused (application tags, §9.6 MaxInstances) is a failed commit.
        private bool CommitEffectsApply(GameplayAbility ability)
        {
            var cost = ability.Definition.Cost;
            return cost == null || (MeetsApplicationRequirements(cost) && !_effects.AtMaxInstances(cost));
        }

        /// <summary>
        /// Cancels a pending attempt (Cancelled, nothing to reverse), or ends an active one (§8.6: its cost and
        /// cooldown stay, and its outcome stays Accepted). Ignored for unknown or ended attempts.
        /// </summary>
        public void CancelActivation(string attemptId)
        {
            EnsureInitialized();
            if (_committing)
            {
                DeferRequest(() => CancelActivation(attemptId));
                return;
            }
            var attempt = GetActivationAttempt(attemptId);
            if (attempt == null || attempt.Phase == ActivationPhase.Ended) return;
            BeginTx();
            try { CancelCore(attempt); }
            finally { EndTx(); }
        }

        private void CancelCore(ActivationAttempt attempt)
        {
            if (attempt.Phase == ActivationPhase.Pending)
            {
                attempt.Ability?.LeavePendingConfirmation();
                Terminalize(attempt, ActivationOutcome.Cancelled);
            }
            else if (attempt.Phase == ActivationPhase.Active)
            {
                if (attempt.Ability != null && attempt.Ability.State == AbilityState.PendingConfirmation)
                    attempt.CancelRequested = true; // still committing: ResolveActivation cancels once Active
                else if (attempt.Ability != null && attempt.Ability.State == AbilityState.Active) attempt.Ability.CancelAbility();
                else EndAttempt(attempt);
            }
        }

        /// <summary>
        /// Rejects every pending attempt whose deadline is reached on <see cref="MonotonicClock"/>, in deadline
        /// order then start order. Runs from <see cref="Tick"/> and Update; call it after moving a custom clock.
        /// </summary>
        public void ProcessActivationTimeouts()
        {
            // A sweep mid-commit would terminalize attempts whose notifications a rollback then drops.
            if (_committing) { _afterCommit.Add(ProcessActivationTimeouts); return; }
            if (_attemptsInStartOrder.Count == 0) return;
            double now = MonotonicMillis;
            _dueScratch.Clear();
            for (int i = 0; i < _attemptsInStartOrder.Count; i++)
            {
                var a = _attemptsInStartOrder[i];
                if (a.Phase == ActivationPhase.Pending && now >= a.Deadline) _dueScratch.Add(a);
            }
            _dueScratch.Sort((x, y) => x.Deadline != y.Deadline ? x.Deadline.CompareTo(y.Deadline) : x.StartOrder.CompareTo(y.StartOrder));
            if (_dueScratch.Count == 0) return;
            BeginTx();
            try
            {
            for (int i = 0; i < _dueScratch.Count; i++)
            {
                var a = _dueScratch[i];
                if (a.Phase != ActivationPhase.Pending) continue;
                a.Ability?.LeavePendingConfirmation();
                Terminalize(a, ActivationOutcome.Rejected);
            }
            }
            finally
            {
                _dueScratch.Clear();
                EndTx();
            }
        }

        /// <summary>
        /// Ungrants the grant <paramref name="handle"/> (§8.6 case 5): retires its attempts in start order (pending ones
        /// are Cancelled, an active one is cancelled, keeping its cost and cooldown), then removes it. Its handle is
        /// never reissued, except after a restore of a save captured before it was issued (§14.4 step 3). Returns false
        /// when no such grant exists.
        /// </summary>
        public bool RemoveAbility(AbilitySpecHandle handle)
        {
            EnsureInitialized();
            if (!_grantsByHandle.TryGetValue(handle, out var ability)) return false;
            // §9.8 rule 5: a grant an effect instance holds goes only with its instance.
            if (ability.HeldByEffect != 0) return false;
            if (InTx)
            {
                // Ungranting mid-commit would tear the ability out from under the commit: it runs once that settles.
                DeferRequest(() => RemoveAbility(handle));
                return true;
            }
            BeginTx();
            try
            {
                // Unavailable first: a retirement callback (held until the end anyway) cannot start a new attempt on it.
                RemoveGrant(ability);
                RetireAttempts(a => a.Ability == ability);
                ability.Ungrant();
            }
            finally { EndTx(); }
            return true;
        }

        /// <summary>
        /// Ungrants every grant of the ability named <paramref name="abilityName"/>, in ascending handle order, as
        /// <see cref="RemoveAbility"/> does each. Returns false when it had no grant.
        /// </summary>
        [Obsolete("Use RemoveAbility(handle) for each grant (§4.5).")]
        public bool UngrantAbility(string abilityName)
        {
            EnsureInitialized();
            if (abilityName == null) return false;
            var handles = GetAbilityHandles(abilityName);
            for (int i = 0; i < handles.Count; i++) RemoveAbility(handles[i]);
            return handles.Count > 0;
        }

        private void RemoveGrant(GameplayAbility ability)
        {
            _grantsByHandle.Remove(ability.Handle);
            _grants.Remove(ability);
        }

        /// <summary>Ungrants every ability no effect instance holds (§9.8 rule 5), retiring their live attempts in start order.</summary>
        public void UngrantAllAbilities()
        {
            EnsureInitialized();
            if (InTx)
            {
                DeferRequest(UngrantAllAbilities);
                return;
            }
            BeginTx();
            try
            {
                // §9.8 rule 5: a grant an effect instance holds goes only with its instance, as in RemoveAbility.
                var abilities = new List<GameplayAbility>(_grants.Count);
                foreach (var a in _grants) if (a.HeldByEffect == 0) abilities.Add(a);
                for (int i = 0; i < abilities.Count; i++) RemoveGrant(abilities[i]); // unavailable before any retirement
                RetireAttempts(a => abilities.Contains(a.Ability));
                for (int i = 0; i < abilities.Count; i++) abilities[i].Ungrant();
            }
            finally { EndTx(); }
        }

        /// <summary>
        /// Drops the identities of ended attempts (a new epoch, §8.8.1), freeing request budget. Their IDs are
        /// then unknown: a late message for one is ignored, and a start with one is a new attempt.
        /// </summary>
        public void ForgetEndedActivationAttempts()
        {
            if (DeferWhileCommitting(ForgetEndedActivationAttempts)) return;
            _attemptsInStartOrder.RemoveAll(a => a.Phase == ActivationPhase.Ended);
            _attempts.Clear();
            for (int i = 0; i < _attemptsInStartOrder.Count; i++)
            {
                _attemptsInStartOrder[i].StartOrder = i;
                _attempts.Add(_attemptsInStartOrder[i].Id, _attemptsInStartOrder[i]);
            }
        }

        private void RetireAttempts(Predicate<ActivationAttempt> match)
        {
            // Snapshot: a callback may forget ended attempts and compact the list.
            var snapshot = _attemptsInStartOrder.ToArray();
            for (int i = 0; i < snapshot.Length; i++)
            {
                var a = snapshot[i];
                if (a.Phase != ActivationPhase.Ended && match(a)) CancelActivation(a.Id);
            }
        }

        // ---- §8.4/§8.8 transactions: a resolve, cancel, timeout sweep or ungrant runs to completion with no
        // callback in between. Activation, cue and effect notifications raised inside are held, and a resolve or
        // ungrant requested from inside one is queued; all of it runs, in order, once the outermost settles.
        private int _txDepth;
        private readonly List<Action> _deferred = new List<Action>();
        // The tag-change and public cue notifications among _deferred: an area application may dispatch these per target (§17.3 rule 6).
        private readonly HashSet<Action> _deferredPerTarget = new HashSet<Action>();
        private bool _draining;
        // The held public cue forwards and their tags, and the tags of those being delivered right now (§12.4).
        private readonly Dictionary<Action, string> _publicCueTags = new Dictionary<Action, string>();
        private readonly List<string> _deliveringPublicCues = new List<string>();

        // §12.4: a public cue of this tag is in flight or held before the mark; a later one cannot overtake it.
        private bool PublicCueHeldBefore(string tag, HashSet<Action> before)
        {
            if (_deliveringPublicCues.Contains(tag)) return true;
            for (int i = 0; i < _deferred.Count; i++)
                if (before.Contains(_deferred[i]) && _publicCueTags.TryGetValue(_deferred[i], out var t) && t == tag) return true;
            return false;
        }

        // §17.3 rule 6: every notification held for this controller before one target's application begins.
        private HashSet<Action> SnapshotHeld()
        {
            var before = new HashSet<Action>();
            _effects.SnapshotHeld(before);
            for (int i = 0; i < _deferred.Count; i++) before.Add(_deferred[i]);
            return before;
        }

        // §17.3 rule 6: dispatches everything this target's application held since `before`, and what those handlers
        // hold in turn, until nothing new is left, so it is complete before the next target begins. Entries held
        // before the mark stay held. Of the transaction's held list only tag changes and public cues run: lifecycle notifications and
        // requests keep their place in the transaction's order, and one queued behind them waits with them.
        private void DispatchHeldSince(HashSet<Action> before, ref System.Runtime.ExceptionServices.ExceptionDispatchInfo first)
        {
            while (_effects.DispatchOneHeldSince(before, ref first) || DispatchOneDeferredSince(before, ref first)) { }
        }

        private bool DispatchOneDeferredSince(HashSet<Action> before, ref System.Runtime.ExceptionServices.ExceptionDispatchInfo first)
        {
            if (_committing) return false;
            for (int i = 0; i < _deferred.Count; i++)
            {
                var n = _deferred[i];
                if (before.Contains(n)) continue;
                if (!_deferredPerTarget.Contains(n)) return false;
                if (_publicCueTags.TryGetValue(n, out var tag) && PublicCueHeldBefore(tag, before)) return false;
                if (_effects.TryGetOrderKey(n, out var key) && _effects.KeyHeldBefore(key, before)) return false;
                _deferredPerTarget.Remove(n);
                _deferred.RemoveAt(i);
                try { n(); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                return true;
            }
            return false;
        }

        private void BeginTx()
        {
            _txDepth++;
            _effects.BeginBatch();
        }

        private void EndTx()
        {
            _txDepth--;
            if (_txDepth > 0 || _draining)
            {
                _effects.EndBatch();
                return;
            }
            _draining = true;
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            try
            {
                // Effect events first (the cost was applied before the attempt was accepted), then the held
                // notifications and requests. Anything these callbacks start appends to the same queue.
                // A throwing subscriber must not lose the queued lifecycle requests: every one still runs,
                // and the first failure is rethrown once the queue is drained.
                try { _effects.EndBatch(); }
                catch (Exception e) { first = System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                for (int i = 0; i < _deferred.Count; i++)
                {
                    try { _deferred[i](); }
                    catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                }
            }
            finally
            {
                _deferred.Clear();
                _deferredPerTarget.Clear();
                _publicCueTags.Clear();
                _draining = false;
            }
            // §4.3: a destruction queued while this GC's transaction was open runs once every held notification was
            // delivered, in its place in the world's queue.
            if (_destructionWorld != null)
            {
                try { _destructionWorld.DrainDestructions(); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            first?.Throw();
        }

        private bool InTx => _txDepth > 0;

        // Set while an ability's cost and cooldown apply inside ResolveCore. Requests made then go to
        // _afterCommit, which the rollback leaves alone, and join the queue once the commit settles.
        private bool _committing;
        private readonly List<Action> _afterCommit = new List<Action>();

        // The commit gate (§8.8.3: commit is serialized and cannot yield). While _committing, foreign code
        // (an execution calculation) may only do what RollBack can undo: apply effects, write base values,
        // grant or remove loose tags. Every other public mutating entry point either:
        //  - defers (void, fire-and-forget): resolve, cancel, timeout sweep, ungrant, forget attempts, effect
        //    removal (controller and effects system), Tick / CloseInstant, ability End/Cancel, destroy; or
        //  - throws InvalidOperationException (the caller needs a result now, which a deferral cannot give):
        //    TryActivateAbility, BeginActivation, GrantAbility, GameplayAbility.TryActivate, RestoreSnapshot
        //    and the effects system's restore primitives.
        internal bool Committing => _committing;

        internal bool DeferWhileCommitting(Action request)
        {
            if (!_committing) return false;
            _afterCommit.Add(request);
            return true;
        }

        internal void ThrowIfCommitting(string operation)
        {
            if (_committing)
                throw new InvalidOperationException(operation + " cannot run while an ability commit is in progress (§8.8.3); call it after the commit settles.");
        }

        private void DeferRequest(Action request)
        {
            if (_committing) _afterCommit.Add(request);
            else _deferred.Add(request);
        }

        private void FlushAfterCommit()
        {
            _deferred.AddRange(_afterCommit);
            _afterCommit.Clear();
        }

        // While the outermost transaction drains, new notifications still queue behind the held ones, so a
        // callback cannot make a later lifecycle event overtake an earlier one.
        private bool HoldNotifications => _txDepth > 0 || _draining;

        private void Notify(Action callback)
        {
            if (HoldNotifications) _deferred.Add(callback);
            else callback();
        }

        private void Notify(ActivationAttempt attempt, ActivationEvent e)
        {
            if (HoldNotifications) _deferred.Add(() => OnActivationAttempt?.Invoke(attempt, e));
            else OnActivationAttempt?.Invoke(attempt, e);
        }

        // §14.4: a restore replaces the state of this GC: its activations in progress end with no event and run no task,
        // and its pending attempts are dropped with no outcome reported and no event.
        private void EndActivationsForRestore()
        {
            for (int i = 0; i < _grants.Count; i++) _grants[i].EndForRestore();
            for (int i = 0; i < _attemptsInStartOrder.Count; i++)
            {
                var a = _attemptsInStartOrder[i];
                if (a.Phase == ActivationPhase.Ended) continue;
                a.Phase = ActivationPhase.Ended;
                a.Ability = null;
            }
        }

        private void Terminalize(ActivationAttempt attempt, ActivationOutcome outcome)
        {
            attempt.Outcome = outcome;
            attempt.Phase = ActivationPhase.Ended;
            attempt.Ability = null;
            Notify(attempt, outcome == ActivationOutcome.Rejected ? ActivationEvent.Rejected : ActivationEvent.Cancelled);
        }

        private void EndAttempt(ActivationAttempt attempt)
        {
            attempt.Phase = ActivationPhase.Ended;
            attempt.Ability = null;
            Notify(attempt, ActivationEvent.Ended);
        }

        // An Active ability finished ending (cancel, ungrant, tasks done): its committed attempt ends with it.
        // Runs in a transaction even when the ability ended on its own (tasks done, a direct EndAbility), so a
        // subscriber that starts or resolves another attempt cannot make its events overtake this Ended.
        private void OnAbilityEnded(GameplayAbility ability)
        {
            BeginTx();
            try
            {
                var snapshot = _attemptsInStartOrder.ToArray();
                for (int i = 0; i < snapshot.Length; i++)
                {
                    var a = snapshot[i];
                    if (a.Phase == ActivationPhase.Active && a.Ability == ability) EndAttempt(a);
                }
            }
            finally { EndTx(); }
        }

        // §8.7 BlockAbilitiesWithTags: true when some other active ability names one of this ability's AbilityTags.
        private bool IsBlockedByActiveAbility(GameplayAbility ability)
        {
            var identity = ability.AbilityTags;
            if (identity.Count == 0) return false;
            foreach (var other in _grants)
            {
                if (other == ability || other.State != AbilityState.Active) continue;
                if (TagsIntersect(other.BlockAbilitiesWithTags, identity)) return true;
            }
            return false;
        }

        // §8.6 CancelAbilitiesWithTags: cancel every active ability whose AbilityTags the activator names.
        private void CancelActiveAbilitiesMatching(GameplayAbility activator)
        {
            if (activator.CancelAbilitiesWithTags.Count == 0) return;
            List<GameplayAbility> toCancel = null;
            foreach (var other in _grants)
            {
                if (other == activator || other.State != AbilityState.Active) continue;
                if (TagsIntersect(activator.CancelAbilitiesWithTags, other.AbilityTags))
                    (toCancel ??= new List<GameplayAbility>()).Add(other);
            }
            if (toCancel != null)
                for (int i = 0; i < toCancel.Count; i++) toCancel[i].CancelAbility();
        }

        // Exact-identity intersection of two resolved tag-handle lists. All of a controller's abilities
        // resolve against this controller's registry, so handle equality is sound here (no cross-registry
        // comparison — cf. §7 / finding F3).
        private static bool TagsIntersect(IReadOnlyList<GameplayTag> a, IReadOnlyList<GameplayTag> b)
        {
            if (a == null || b == null || a.Count == 0 || b.Count == 0) return false;
            for (int i = 0; i < a.Count; i++)
                for (int j = 0; j < b.Count; j++)
                    if (a[i] == b[j]) return true;
            return false;
        }

        // ---- Effects ----

        public ActiveGameplayEffect ApplyEffect(GameplayEffectDefinition effect, int level = 1)
            => ApplyEffect(effect, level, null);

        /// <summary>
        /// Applies an effect from a given <paramref name="source"/> (the instigator), so Source-scaled
        /// magnitudes (§9.4.2) resolve against it — e.g. damage scaled by the attacker's WeaponDamage.
        /// A null source resolves everything against this controller. <paramref name="setByCaller"/> supplies
        /// per-application SetByCaller magnitudes (§9.4.2), keyed by DataTag — e.g. one shared damage effect
        /// whose base value each caller passes in.
        /// </summary>
        public ActiveGameplayEffect ApplyEffect(GameplayEffectDefinition effect, int level, IUgasRuntime source,
            System.Collections.Generic.IReadOnlyDictionary<string, float> setByCaller = null)
        {
            return ApplyEffect(effect, level, source, setByCaller, out _);
        }

        // §4.3, §9.1: an application to a destroyed GC, or in the name of one, fails and changes nothing. Every
        // application path (the controller's, a region's, the effects system's own) asks this first.
        internal bool RefusesApplication(GameplayEffectDefinition effect, IUgasRuntime source,
            GameplayEffectsSystem.ApplyContext context = default)
        {
            // A GC whose GameObject is gone without its teardown having run (never active) is destroyed too.
            if (_closed || IsDestroyed) return true;
            if (source is UgasController instigator && !ReferenceEquals(instigator, this) && instigator.IsDestroyed)
            {
                // §17.3 rule 1: an area application with no live instigator is not made, and raises no event.
                if (effect != null && effect.HasArea) return true;
                EnsureInitialized();
                // §9.5 rule 3: the seed is drawn before the tests of §9.1, whatever their result. An area application
                // draws per target, and a refused one has none.
                if (effect != null && effect.HasExecution && !effect.HasArea && !context.Seeded)
                {
                    if (context.Applier != null) context.Applier.DrawSeed();
                    else DrawFromControllerStream();
                }
                _effects.NotifyRejected(effect);
                return true;
            }
            return false;
        }

        // As ApplyEffect, but `instance` gets the committed instance's Serial (0 for none) even when an
        // OnEffectEvent subscriber throws while the application's events are delivered.
        internal ActiveGameplayEffect ApplyEffect(GameplayEffectDefinition effect, int level, IUgasRuntime source,
            System.Collections.Generic.IReadOnlyDictionary<string, float> setByCaller, out long instance, List<long> regionApplied = null,
            GameplayEffectsSystem.ApplyContext context = default)
        {
            instance = 0;
            EnsureInitialized();
            if (RefusesApplication(effect, source, context)) return null;
            // §17.3: every application of an effect with an Area is an area application made to this GC. It has no
            // instance of its own (§4.5). A region applies nothing with an Area: such a region refuses its scene.
            if (effect != null && effect.HasArea && regionApplied == null)
            {
                MakeAreaApplication(effect, level, source, setByCaller, context, null);
                return null;
            }
            return ApplyToOne(effect, level, source, setByCaller, out instance, regionApplied, context);
        }

        // One application to this GC alone (§9.1): what ApplyEffect makes for an effect with no Area, and what an area
        // application makes for each of its targets, without reading Area again (§17.3 rule 6).
        private ActiveGameplayEffect ApplyToOne(GameplayEffectDefinition effect, int level, IUgasRuntime source,
            System.Collections.Generic.IReadOnlyDictionary<string, float> setByCaller, out long instance, List<long> regionApplied,
            GameplayEffectsSystem.ApplyContext context)
        {
            instance = 0;
            EnsureInitialized();
            // §9.5 rule 3: an application of an effect with an execution draws its seed before the tests of §9.1, whatever
            // their result: from the stream of the activation that makes it, else from this GC's controller stream.
            if (effect != null && effect.HasExecution && !context.Seeded && (!_destroyed || context.Applier != null))
            {
                ulong seed = context.Applier != null ? context.Applier.DrawSeed() : DrawFromControllerStream();
                context.Stream = new UgasRandom(seed, 0);
                context.Seeded = true;
            }
            if (!MeetsApplicationRequirements(effect)) // §9.1 ApplicationRequiredTags / ApplicationBlockedTags gate
            {
                _effects.NotifyRejected(effect);
                return null;
            }
            return _effects.ApplyEffect(effect, level, _instanceId, source, setByCaller, out instance, regionApplied, context);
        }

        // An application an ability's Commit or task makes: `sourceAbility` is the ability's Name (§8.4, §10.8, §9.9), and
        // `activation` the activation stream its seed is drawn from (§9.5 rule 3); null: this GC's controller stream.
        internal ActiveGameplayEffect ApplyEffect(GameplayEffectDefinition effect, int level, IUgasRuntime source,
            System.Collections.Generic.IReadOnlyDictionary<string, float> setByCaller, string sourceAbility, ActivationStream activation = null)
            => ApplyEffect(effect, level, source, setByCaller, out _, null,
                new GameplayEffectsSystem.ApplyContext { SourceAbility = sourceAbility, Applier = activation });

        /// <summary>
        /// Whether this GC has an anchor (§17.1): true unless it is an instance of a loaded world placed with no position
        /// and given none since (§14.6 rule 9). An area application made to a GC without one, with no supplied origin, is
        /// not made (§17.3 "Origin and direction").
        /// </summary>
        public bool HasAnchor { get; internal set; } = true;

        // §9.2 rule 8: the (effect, entry) pairs already reported, so a name that is gone is reported once per controller.
        private HashSet<(string, string)> _unknownExpirationEntries;

        /// <summary>
        /// §9.2: applies the <c>ExpirationEffects</c> of an instance of <paramref name="expired"/> that just expired on this
        /// controller, once its expiry is complete. Each listed name is applied in order as an ordinary application (§9.1),
        /// with the Level, SetByCaller magnitudes and instigator the instance held; with no instigator when it had none
        /// (a region's, §17.4) or when that instigator no longer exists (§4.3). One that fails stops no other. Returns the
        /// first failure of a notification, rethrown by the caller once every entry is done.
        /// </summary>
        /// <remarks>This runtime is the authority (§13.7): it makes these applications. A client's prediction does not.</remarks>
        internal System.Runtime.ExceptionServices.ExceptionDispatchInfo ApplyExpirationEffects(GameplayEffectDefinition expired, int level,
            IUgasRuntime source, bool noInstigator, IReadOnlyDictionary<string, float> setByCaller, string sourceAbility)
        {
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            var listed = expired.ExpirationEffects;
            for (int i = 0; i < listed.Count; i++)
            {
                if (!Exists || _effects.Departed) break;   // §4.3: a destroyed GC is applied nothing
                var effect = ResolveEffect(listed[i]);
                if (effect == null)
                {
                    // §9.2 rule 8: an authoring error; the entry applies nothing.
                    if ((_unknownExpirationEntries ??= new HashSet<(string, string)>()).Add((expired.EffectName, listed[i])))
                        Debug.LogWarning($"UGAS: effect '{expired.EffectName}' lists '{listed[i]}' in ExpirationEffects, which names no registered effect; the entry applies nothing (§9.2).");
                    continue;
                }
                // §9.2 rule 4: an instigator that no longer exists (destroyed, or only its kept values left, §14.3.2) is
                // none: a Source read then reads this controller (§9.4.2). Read again for each entry: an earlier entry's
                // callback may have destroyed it.
                bool none = noInstigator || source is KeptSourceValues || (source is UgasController src && !src.Exists);
                var context = new GameplayEffectsSystem.ApplyContext { SourceAbility = sourceAbility, ByExpiry = true, NoInstigator = none };
                try
                {
                    if (effect.HasArea)
                    {
                        // §9.2 rule 3: an area application made to this controller, by its instigator; none without one
                        // (§17.3 rule 1). It supplies no WorldOrigin, so the origin is this controller's anchor, and it is
                        // not made when this controller has none (§17.3 "Origin and direction").
                        if (none || !HasAnchor) continue;
                        MakeAreaApplication(effect, level, source, setByCaller, context, null);
                        continue;
                    }
                    ApplyEffect(effect, level, none ? null : source, setByCaller, out _, null, context);
                }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            return first;
        }

        // §14.3.2: a source an application reads late is told when it is destroyed, also when no recalculation
        // follows the application (e.g. a queued RunInSequence instance, or a periodic effect with only Add
        // modifiers); SyncLiveSources prunes it later. Called by GameplayEffectsSystem for every application API.
        internal void TrackLateSource(GameplayEffectDefinition effect, IUgasRuntime source)
        {
            if (!_destroyed && source is UgasController src && src != this && !src._liveReleased && HasLateSourceReads(effect, this)
                && _lateSources.Add(src))
                src._lateReaders.Add(this);
        }

        // §9: an effect applies only while the owner currently owns every ApplicationRequiredTag
        // (hierarchical, §7). Names resolve non-interning against the owner's registry — an unknown
        // required tag is, by definition, not owned, so the application is refused.
        private bool MeetsApplicationRequirements(GameplayEffectDefinition effect)
        {
            var required = effect.ApplicationRequiredTags;
            if (required == null || required.Count == 0) return !OwnsAnyBlockedTag(effect);
            for (int i = 0; i < required.Count; i++)
            {
                var tag = _tagRegistry.Find(required[i]);
                if (!tag.IsValid || !_ownedTags.HasTag(tag)) return false;
            }
            return !OwnsAnyBlockedTag(effect);
        }

        // §9.1: an effect is refused while the owner owns any ApplicationBlockedTag. The match is
        // hierarchical and on whole segments (§7): blocking `State.Stun` is hit by `State.Stun.Hard`,
        // never by `State.Stunned`. An unknown tag is not owned, so it blocks nothing.
        private bool OwnsAnyBlockedTag(GameplayEffectDefinition effect)
        {
            var blocked = effect.ApplicationBlockedTags;
            if (blocked == null) return false;
            for (int i = 0; i < blocked.Count; i++)
            {
                var tag = _tagRegistry.Find(blocked[i]);
                if (tag.IsValid && _ownedTags.HasTag(tag)) return true;
            }
            return false;
        }

        public bool RemoveEffect(int handle)
        {
            EnsureInitialized();
            // §9.5: mid-commit the effects system queues it until the commit settles (see DeferWhileCommitting).
            return _effects.RemoveEffect(handle);
        }

        // §10.8 RemoveEffectFromOwner: removes every active and queued instance of the named effect, whoever applied it,
        // together (§9.6 rule 5): the waiting ones first, so no successor is promoted, then the running ones.
        internal bool RemoveAllEffectsByName(string effectName)
        {
            EnsureInitialized();
            return _effects.RemoveAllByName(effectName);
        }

        /// <summary>
        /// Removes the first active effect whose definition name matches (§10.3 RemoveEffectFromOwner
        /// payload). Returns false if no such effect is active.
        /// </summary>
        public bool RemoveEffectByName(string effectName)
        {
            EnsureInitialized();
            if (string.IsNullOrEmpty(effectName)) return false;
            var active = _effects.ActiveEffects;
            if (_committing)
            {
                DeferRequest(() => RemoveEffectByName(effectName));
                for (int i = 0; i < active.Count; i++)
                    if (active[i].Definition != null && active[i].Definition.EffectName == effectName) return true;
                return false;
            }
            for (int i = 0; i < active.Count; i++)
                if (active[i].Definition != null && active[i].Definition.EffectName == effectName)
                    return _effects.RemoveEffect(active[i].Handle);
            return false;
        }

        /// <summary>
        /// Applies <paramref name="effect"/> over an area (SPEC §17.3): resolves the target set with a
        /// single §17.2 query about <paramref name="origin"/> at call time (a snapshot), then applies
        /// the effect to each matched controller — each honoring its own §9.6 execution policy exactly
        /// as a single-target application would. Returns the affected set, nearest-first.
        /// </summary>
        /// <remarks>
        /// The <paramref name="provider"/> is the spatial index the caller maintains — the engine
        /// binding owns it, keeping the controller free of global state. The radius resolves through
        /// <see cref="ResolveMagnitude"/> against THIS controller (the instigator), so an AttributeBased
        /// radius scales with the caster's stat (§17.3). Tag filters are matched by name against each
        /// candidate's own registry (§7), so they are sound across registries (see SpatialFilter). A Cone area is
        /// swept about this controller's facing (<c>transform.forward</c>) via <c>OverlapCone</c>.
        /// </remarks>
        public IReadOnlyList<UgasController> ApplyAreaEffect(
            GameplayEffectDefinition effect, Vector3 origin, ISpatialQueryProvider provider, int level = 1)
            => ApplyAreaEffect(effect, origin, provider, level, null, default);

        // As ApplyAreaEffect, with the application's SetByCaller magnitudes (for the radius and each target) and its
        // context, which each instance it makes takes as it is inserted (§9.2 rules 4 and 7).
        internal IReadOnlyList<UgasController> ApplyAreaEffect(GameplayEffectDefinition effect, Vector3 origin, ISpatialQueryProvider provider,
            int level, IReadOnlyDictionary<string, float> setByCaller, GameplayEffectsSystem.ApplyContext context)
        {
            EnsureInitialized();
            if (effect == null || provider == null || !effect.HasArea)
                return Array.Empty<UgasController>();
            ThrowIfAreaInCommit(this);
            // Made to this controller, by it, about the given point.
            var made = RunAreaApplication(this, effect, level, setByCaller, context, origin, provider);
            if (made == null) return Array.Empty<UgasController>();
            var targets = new List<UgasController>(made.Count);
            for (int i = 0; i < made.Count; i++) targets.Add(made[i].Item1);
            return targets;
        }

        /// <summary>
        /// SPEC §4.5 <c>ApplyGameplayEffectInArea</c>: makes the area application of <paramref name="effect"/> to this GC,
        /// in the name of <paramref name="source"/> (this GC when null), and returns its result (§17.3). The origin is
        /// <paramref name="worldOrigin"/> when supplied, else this GC's anchor; with neither it is not made. For an effect
        /// with no <c>Area</c> it makes one ordinary application to this GC: made, with this GC as its one target.
        /// </summary>
        /// <remarks><see cref="ApplyEffect(GameplayEffectDefinition, int)"/> makes the same area application for an effect
        /// with an <c>Area</c>, and returns null for it, made or not.</remarks>
        public AreaApplicationResult ApplyEffectInArea(GameplayEffectDefinition effect, int level = 1, IUgasRuntime source = null,
            Vector3? worldOrigin = null, IReadOnlyDictionary<string, float> setByCaller = null)
        {
            EnsureInitialized();
            if (effect == null) return AreaApplicationResult.NotMade;
            if (!effect.HasArea)
            {
                var one = ApplyEffect(effect, level, source, setByCaller);
                return new AreaApplicationResult(true, new[] { (this, one) });
            }
            return MakeAreaApplication(effect, level, source, setByCaller, default, worldOrigin);
        }

        // §17.3: the area application of an effect with an Area made to this GC. Rules 1 to 3 decide whether it is made:
        // an instigator (the source, or this GC when none is named; none for an application with no instigator), both
        // existing and on one clock, an origin (the supplied one, else this GC's anchor; never the instigator's otherwise),
        // the instigator's anchor for a Cone, then a radius greater than zero, read last. One that is not made changes
        // nothing and raises no event or cue (§17.3 rule 1); its result says so.
        internal AreaApplicationResult MakeAreaApplication(GameplayEffectDefinition effect, int level, IUgasRuntime source,
            IReadOnlyDictionary<string, float> setByCaller, GameplayEffectsSystem.ApplyContext context, Vector3? worldOrigin)
        {
            var instigator = context.NoInstigator ? null : source == null ? this : source as UgasController;
            ThrowIfAreaInCommit(instigator);
            List<(UgasController, ActiveGameplayEffect)> made = null;
            if (instigator != null && Exists && !_effects.Departed && instigator.Exists && instigator.World == World
                && (worldOrigin.HasValue || HasAnchor))
            {
                var provider = instigator.SpatialProvider ?? SpatialProvider;
                if (provider != null)
                    made = RunAreaApplication(instigator, effect, level, setByCaller, context,
                        worldOrigin ?? transform.position, provider);
            }
            return made == null ? AreaApplicationResult.NotMade : new AreaApplicationResult(true, made);
        }

        // §8.4/§8.8.3: a commit's rollback restores only its own GC, and an area application changes other GCs, so one
        // made while any ability commit is in progress (from a Cost or Cooldown execution) is refused, made or not.
        private void ThrowIfAreaInCommit(UgasController instigator)
        {
            const string op = "An area application";
            ThrowIfCommitting(op);
            instigator?.ThrowIfCommitting(op);
            if (World != null && World.AnyCommitting())
                throw new InvalidOperationException(op + " cannot run while an ability commit is in progress (§8.8.3); call it after the commit settles.");
        }

        // The query and the applications of an area application made to this GC by `instigator` about `origin`; null when
        // it is not made for its Cone or its radius (§17.3 rules 1 to 6). The radius is read by this GC: `Source: Target`
        // reads it, `Source: Source` the instigator. Affiliation is relative to the instigator (ExcludeSelf by default).
        private List<(UgasController, ActiveGameplayEffect)> RunAreaApplication(UgasController instigator, GameplayEffectDefinition effect,
            int level, IReadOnlyDictionary<string, float> setByCaller, GameplayEffectsSystem.ApplyContext context, Vector3 origin,
            ISpatialQueryProvider provider)
        {
            var area = effect.Area;
            if (area.Shape == AreaShape.Cone && !instigator.HasAnchor) return null;   // §17.3: a cone needs a facing
            // §9.4.2: a radius naming a curve this controller cannot resolve fails the application.
            if (!CanResolveCurve(area.Radius)) return null;
            float radius = ResolveMagnitude(area.Radius, level, instigator, setByCaller);
            if (float.IsNaN(radius) || float.IsInfinity(radius) || radius <= 0f) return null;
            var filter = new SpatialFilter
            {
                // Matched by name against each candidate's own registry (§7) — sound across registries; see SpatialFilter.
                RequireTags = area.RequireTags,
                ExcludeTags = area.ExcludeTags,
                MaxResults = area.MaxTargets,
                // §17.3: Affiliation relative to the instigator, ExcludeSelf by default (the enum's zero value).
                Affiliation = area.Affiliation,
                Querier = instigator,
            };

            var hits = area.Shape == AreaShape.Cone
                ? provider.OverlapCone(origin, instigator.transform.forward, radius, area.HalfAngleDeg, filter)
                : provider.OverlapSphere(origin, radius, filter);
            // §17.3 rule 2: snapshot the set before applying — the provider reuses its result buffer, and applying
            // effects must not observe a set mutated mid-iteration.
            var targets = new List<UgasController>(hits);
            var made = new List<(UgasController, ActiveGameplayEffect)>(targets.Count);
            var serials = new long[targets.Count];
            System.Runtime.ExceptionServices.ExceptionDispatchInfo dispatchFail = null;
            // Rule 6: one application per target, in order, each whole before the next, in the instigator's name.
            for (int i = 0; i < targets.Count; i++)
            {
                var t = targets[i];
                ActiveGameplayEffect one = null;
                // A target destroyed before its turn (one whose Awake never ran has no systems) is skipped. Its application
                // still fails after drawing its seed from the activation's stream (§9.5 rule 3, §4.3), so the stream
                // stays where it would be had the target lived.
                if (!t.Exists)
                {
                    if (effect.HasExecution && context.Applier != null && !context.Seeded) context.Applier.DrawSeed();
                    made.Add((t, null));
                    continue;
                }
                t.EnsureInitialized();
                var held = t.SnapshotHeld();
                // A subscriber failure in an inline dispatch is captured, so the remaining targets are still applied (rule 6).
                if (!t._effects.Departed)
                {
                    try { one = t.ApplyToOne(effect, level, instigator, setByCaller, out serials[i], null, context); }
                    catch (Exception e) { dispatchFail ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
                }
                else if (effect.HasExecution && context.Applier != null && !context.Seeded) context.Applier.DrawSeed();
                made.Add((t, one));
                // Its events are dispatched before the next begins, even inside an open operation (a tick, a task, a
                // flush); events an unfinished outer operation held before it stay held.
                t.DispatchHeldSince(held, ref dispatchFail);
            }
            // A later target's subscriber may have removed an earlier instance or destroyed its target; its pooled record may now be another effect's.
            for (int i = 0; i < made.Count; i++)
            {
                var (t, one) = made[i];
                // A target destroyed during the loop keeps its records, so its existence is checked too.
                if (one != null && (!t.Exists || t._effects.Departed || !t._effects.IsLive(one, serials[i]))) made[i] = (t, null);
            }
            dispatchFail?.Throw();
            return made;
        }

        // ---- Spatial binding + effect registry (for ability tasks, §10/§17) ----

        /// <summary>
        /// The spatial index this controller queries for area/perception gameplay (§17.2). Set by the
        /// engine binding (e.g. from a <see cref="Jbltx.Ugas.Spatial.UgasSpatialWorld"/>); ability tasks
        /// that resolve actors in a radius read it from their instigator.
        /// </summary>
        public ISpatialQueryProvider SpatialProvider { get; set; }

        /// <summary>
        /// The current input-action state for latent input tasks (§10.3 WaitInputRelease). Auto-wired by
        /// <see cref="Jbltx.Ugas.Input.UgasInputSystem"/> on construction (from the router's owner); may be
        /// set directly by the engine binding. Null when no input stack is attached — such tasks then
        /// complete immediately rather than hanging.
        /// </summary>
        public Jbltx.Ugas.Input.IInputStateSource InputState { get; set; }

        private Dictionary<string, GameplayEffectDefinition> _effectsByName;

        /// <summary>Registers an effect by its <see cref="GameplayEffectDefinition.EffectName"/> so tasks can resolve it by name (§10).</summary>
        public void RegisterEffect(GameplayEffectDefinition effect)
        {
            if (effect == null || string.IsNullOrEmpty(effect.EffectName)) return;
            (_effectsByName ??= new Dictionary<string, GameplayEffectDefinition>())[effect.EffectName] = effect;
        }

        /// <summary>Resolves an effect registered via <see cref="RegisterEffect"/>; null if unknown.</summary>
        public GameplayEffectDefinition ResolveEffect(string effectName)
            => _effectsByName != null && effectName != null && _effectsByName.TryGetValue(effectName, out var e) ? e : null;

        private Dictionary<string, IExecutionCalculation> _executions;

        // Named curve tables for ScalableFloat magnitudes (§9.4.2 seam); adopter-supplied, like _executions.
        private Dictionary<string, System.Func<float, float>> _curves;

        // Named Modifier Magnitude Calculators for CustomCalculation magnitudes (§9.4.2 seam); adopter-supplied.
        private Dictionary<string, IMagnitudeCalculation> _magnitudeCalcs;

        // §9.5 rule 3: the controller stream, the stream of the Seed this GC is given and Sub 0. It gives derived seeds
        // and nothing else. Without a Seed the runtime picks Seed 0 (§9.5 rule 5), as the reference does.
        private UgasRandom _controllerStream = new UgasRandom(0, 0);
        private ulong _seed;
        private bool _hasSeed;

        /// <summary>
        /// The Seed this controller is given (§9.5 rule 5). Setting it starts the controller stream again: the stream of
        /// that Seed and Sub 0, with no word drawn (§9.5 rule 3). Give it before anything draws, as the host does when it
        /// creates the controller (a configuration's <c>Seed</c> is given by <see cref="Bootstrap(GameplayControllerConfig)"/>).
        /// Without one the runtime picks Seed 0; from then on that stream is state like any other (§14.3.6).
        /// </summary>
        public ulong RandomSeed
        {
            get => _seed;
            set
            {
                _seed = value;
                _hasSeed = true;
                _controllerStream = new UgasRandom(value, 0);
            }
        }

        /// <summary>Whether a Seed was given (<see cref="RandomSeed"/>); false: the runtime picked Seed 0.</summary>
        public bool HasSeed => _hasSeed;

        /// <summary>
        /// The controller stream as it stands (§9.5 rule 3): a copy, so drawing from it changes nothing. A snapshot saves
        /// it (§14.3.6).
        /// </summary>
        public UgasRandom ControllerStream => _controllerStream;

        // A derived seed from the controller stream (§9.5.1): an application by the host, a region or a startup effect,
        // and an attempt with no PredictionKey at the start of its Commit (§9.5 rule 3).
        internal ulong DrawFromControllerStream() => _controllerStream.DeriveSeed();

        // §14.4 step 1, §14.3.6: a saved controller stream installed as is.
        internal void InstallControllerStream(UgasRandom stream) => _controllerStream = stream;

        /// <summary>Registers an execution calculation by the name effects reference via <c>ExecutionClass</c> (§9.6).</summary>
        public void RegisterExecution(string name, IExecutionCalculation calculation)
        {
            if (string.IsNullOrEmpty(name) || calculation == null) return;
            (_executions ??= new Dictionary<string, IExecutionCalculation>())[name] = calculation;
        }

        /// <summary>Resolves a registered execution calculation; null if unknown.</summary>
        public IExecutionCalculation ResolveExecution(string name)
            => _executions != null && name != null && _executions.TryGetValue(name, out var c) ? c : null;

        // ---- Tick ----

        public void Tick(float deltaSeconds)
        {
            EnsureInitialized();
            if (_committing && DeferTick(deltaSeconds)) return;
            // The world advances the effects of every controller in it, then ticks each one's tasks (TickTasks).
            _effects.World.Tick(deltaSeconds);
        }

        // In its own method so an idle Tick does not allocate the closure (see UgasWorld.DeferTick).
        private bool DeferTick(float deltaSeconds) => DeferWhileCommitting(() => Tick(deltaSeconds));

        /// <summary>
        /// The world whose clock this controller runs on (§9.3 rule 4). A controller starts in a world of its
        /// own; <see cref="UgasWorld.Add(UgasController)"/> puts controllers that can affect each other in one.
        /// </summary>
        public UgasWorld World
        {
            get { EnsureInitialized(); return _effects.World; }
        }

        // The per-controller part of a world Tick: ability tasks, then activation timeouts.
        private List<GameplayAbility> _tickScratch;

        internal void TickTasks(float deltaSeconds)
        {
            // Snapshot: an end callback may grant or ungrant abilities mid-tick.
            // Reused across ticks; a nested tick from a callback finds it taken and uses its own.
            var ticking = _tickScratch ?? new List<GameplayAbility>();
            _tickScratch = null;
            try
            {
                ticking.Clear();
                ticking.AddRange(_grants);
                for (int i = 0; i < ticking.Count; i++) ticking[i].TickTasks(deltaSeconds);
            }
            finally { ticking.Clear(); _tickScratch = ticking; }
            ProcessActivationTimeouts();
        }

        // ---- Persistence (§14) ----

        /// <summary>
        /// Captures this controller's persistable state (SPEC §14.2): attribute base values, active
        /// (non-Instant) effects with their resumable timers, and directly-granted abilities. Current
        /// values and owned tags are derived and are NOT captured as authoritative state.
        /// </summary>
        /// <remarks>
        /// A snapshot is a closed, settled instant (§14.3.1). Capture is refused while any effects operation is
        /// in progress (an application, removal, Tick or CloseInstant, including the subscribers, cue callbacks
        /// and wait continuations it runs before it commits), the same condition under which a positive Tick
        /// throws: mid-operation the state can be unsettled (e.g. a RunInSequence head removed before its
        /// successor starts). Callbacks run from the post-commit event flush may capture.
        /// </remarks>
        /// <exception cref="UgasException">Called while an effects operation is in progress; nothing is
        /// changed.</exception>
        public GCSnapshot CaptureSnapshot() => CaptureSnapshot(closeInstant: true);

        // closeInstant false: the caller has just closed the instant of this controller's world (a world capture).
        internal GCSnapshot CaptureSnapshot(bool closeInstant) => CaptureSnapshot(closeInstant, true, out _);

        // asIfValues false: the caller computes the derived copies of the state as if cancelled for a whole world
        // (§14.6) and gets in leftOut whether this snapshot leaves anything out for the active attempts (§14.2).
        internal GCSnapshot CaptureSnapshot(bool closeInstant, bool asIfValues, out bool leftOut)
        {
            EnsureInitialized();
            // Refuse before touching any state, so the caller can catch it and the enclosing operation carries on.
            if (_effects.OperationInProgress)
                throw new UgasException("CaptureSnapshot was called while an effects operation is in progress (from a subscriber, cue callback or wait continuation), where the current instant is not settled (§14.3.1). Capture after the outer call returns, or from a post-commit event callback.");
            // A region entry or exit is not settled: mid-entry the membership lists only the instances applied so far,
            // and a restore would skip the rest; mid-exit it is gone while instances remain (§14.4, §17.4). Refused.
            ThrowIfRegionTransition();
            ThrowIfOutsideClockWindow();
            // Close the capture instant first (§14.3.1): the snapshot is the state after every event due at
            // or before now, so each record has time left and is part-way through its current period.
            if (closeInstant) _effects.CloseInstant();
            RecalculateIfBaseChanged();
            var snapshot = new GCSnapshot { OwnerActorId = name };
            // §14.2: the state as if every active attempt were cancelled now, computed without cancelling anything:
            // every running and waiting instance of an effect a pending cleanup task would remove is left out.
            var cancelRemovals = CancelRemovals();
            bool Cancelled(ActiveGameplayEffect a) =>
                cancelRemovals != null && a.Definition != null && cancelRemovals.Contains(a.Definition.EffectName);
            leftOut = false;

            foreach (var set in _sets.Values)
                foreach (var attr in set.Attributes)
                    snapshot.Attributes.Add(new AttributeState { Set = set.Name, Name = attr.Name, BaseValue = attr.BaseValue, CurrentValue = attr.CurrentValue });

            var active = _effects.ActiveEffects;
            for (int i = 0; i < active.Count; i++)
            {
                var ae = active[i];
                // Generated effects (§9.7) are re-created from their source on load, so they are not serialized
                // (§14.2). An instance a region applied is a record like any other (§14.3).
                if (ae.IsDerived) continue;
                if (Cancelled(ae)) { leftOut = true; continue; }
                _effects.CaptureTiming(ae, out double remaining, out double periodElapsed);
                snapshot.ActiveEffects.Add(new ActiveEffectRecord
                {
                    Handle = ae.Handle,
                    Effect = ae.Definition,
                    Level = ae.Level,
                    HasDuration = ae.HasDuration,
                    RemainingDuration = ae.HasDuration ? remaining : 0.0,
                    PeriodElapsed = periodElapsed,
                    // §14.3.3: ExecutionCount is the scheduled executions only; the one on application is not counted.
                    ExecutionCount = Math.Max(0, ae.ExecutionCount - OnApplicationExecutions(ae.Definition)),
                    InstanceCount = ae.InstanceCount,
                    InstigatorId = ae.InstigatorId,
                    Source = ae.Source, // in-memory live source, for source-scaled magnitude re-resolution (§9.4.2 / §14.3.2)
                    InstigatorIsOther = CaptureProvenance(ae, out var aeLast),
                    NoInstigator = ae.NoInstigator,
                    SourceAbility = ae.SourceAbility,
                    SourceLastValues = aeLast,
                    SetByCaller = ae.SetByCaller,
                    CapturedMagnitudes = (float[])ae.Captured?.Clone(),
                    CustomMagnitudes = KeptCustomMagnitudes(ae),
                    CapturedValues = (float[])ae.CapturedValues?.Clone(),
                    SourceApplicationCaptures = ae.SourceApplicationCaptures != null ? new Dictionary<string, float>(ae.SourceApplicationCaptures) : null,
                    TargetApplicationCaptures = ae.TargetApplicationCaptures != null ? new Dictionary<string, float>(ae.TargetApplicationCaptures) : null,
                    ExecutionPolicyState = ae.Definition.ExecutionPolicy == ExecutionPolicy.RunInSequence
                        ? new ExecutionPolicyState { QueueIndex = 0 } : (ExecutionPolicyState?)null,
                    GrantHandles = ae.HeldGrants.Count > 0 ? new List<AbilitySpecHandle>(ae.HeldGrants) : null,
                    ActivationOrder = ae.ActivationOrder,
                    Stream = SavedStream(ae),
                    HasStream = SavedStream(ae).HasValue,
                });
            }

            // §14.3.4: waiting RunInSequence instances are serialized too, one record each, numbered after
            // their running instance (QueueIndex 0) in queue order. They have not started: full duration,
            // no period progress.
            var queued = _effects.QueuedEffects;
            var nextIndex = new Dictionary<GameplayEffectDefinition, int>();
            ulong nextGrant = _lastGrantHandle;
            for (int i = 0; i < active.Count; i++)
                if (!active[i].IsDerived && !Cancelled(active[i]) && active[i].Definition.ExecutionPolicy == ExecutionPolicy.RunInSequence)
                    nextIndex[active[i].Definition] = 0;
            for (int i = 0; i < queued.Count; i++)
            {
                var q = queued[i];
                if (q.IsDerived) continue;
                if (Cancelled(q)) { leftOut = true; continue; }
                int index = nextIndex.TryGetValue(q.Definition, out int last) ? last + 1 : 0;
                nextIndex[q.Definition] = index;
                // A waiting instance saved at QueueIndex 0 (its head is generated, so not saved) is a running record:
                // it makes its grants then, under handles above the sequence, as one that starts during an advance
                // gap does (§14.4.1, §14.5); the saved LastGrantHandle moves past them.
                List<AbilitySpecHandle> heldOnLoad = null;
                if (index == 0)
                    foreach (var e in q.Definition.GrantedAbilities)
                        if (GrantRefusal(e.Ability) == null)
                            (heldOnLoad ??= new List<AbilitySpecHandle>()).Add(new AbilitySpecHandle(++nextGrant));
                snapshot.ActiveEffects.Add(new ActiveEffectRecord
                {
                    Handle = q.Handle,
                    Effect = q.Definition,
                    Level = q.Level,
                    HasDuration = q.HasDuration,
                    RemainingDuration = q.HasDuration ? q.Duration : 0.0,
                    PeriodElapsed = 0.0,
                    ExecutionCount = 0,
                    InstanceCount = 1,
                    InstigatorId = q.InstigatorId,
                    Source = q.Source,
                    InstigatorIsOther = CaptureProvenance(q, out var qLast),
                    NoInstigator = q.NoInstigator,
                    SourceAbility = q.SourceAbility,
                    SourceLastValues = qLast,
                    SetByCaller = q.SetByCaller,
                    CapturedMagnitudes = (float[])q.Captured?.Clone(),
                    CustomMagnitudes = KeptCustomMagnitudes(q),
                    CapturedValues = (float[])q.CapturedValues?.Clone(),
                    SourceApplicationCaptures = q.SourceApplicationCaptures != null ? new Dictionary<string, float>(q.SourceApplicationCaptures) : null,
                    TargetApplicationCaptures = q.TargetApplicationCaptures != null ? new Dictionary<string, float>(q.TargetApplicationCaptures) : null,
                    ExecutionPolicyState = new ExecutionPolicyState { QueueIndex = index },
                    GrantHandles = heldOnLoad,
                    // A waiting record holds the stream it took when it was applied, with no word drawn (§14.3.6).
                    Stream = SavedStream(q),
                    HasStream = SavedStream(q).HasValue,
                });
            }

            // A grant an instance holds is saved in its record's GrantHandles, not here (§14.2, §14.3).
            foreach (var ability in _grants)
                if (ability.HeldByEffect == 0) snapshot.GrantedAbilities.Add(new AbilityGrant { Ability = ability.Definition, Level = ability.Level, InputID = ability.InputID, Handle = ability.Handle });
            snapshot.LastGrantHandle = nextGrant;
            snapshot.LastEffectHandle = _effects.LastHandle;
            // §14.3.6: the controller stream, whether or not anything has drawn from it.
            snapshot.Stream = StreamState.Of(_controllerStream);

            // §14.2 region memberships, in placement order, with the saved instances each region applied.
            var savedHandles = new HashSet<int>();
            foreach (var r in snapshot.ActiveEffects) savedHandles.Add(r.Handle);
            var memberOf = new List<SpatialRegion>(RegionMemberships);
            memberOf.Sort((x, y) => x.PlacementOrder.CompareTo(y.PlacementOrder));
            foreach (var region in memberOf)
            {
                if (region.IsReleased) continue;
                var applied = new List<int>();
                foreach (var serial in region.InstancesAppliedTo(this))
                {
                    int h = _effects.HandleOfInstance(serial);
                    if (h > 0 && savedHandles.Contains(h)) applied.Add(h);
                }
                snapshot.Regions.Add(new RegionMembership { Region = region, AppliedEffects = applied });
            }

            // Directly-granted (loose) tags: owned explicit tags NOT contributed by an active effect's
            // GrantedTags (§14.2 / §7) — lifecycle, class, faction, quest flags. Effect-granted tags are
            // re-derived from the re-applied effects on restore, so excluding them avoids double-counting a
            // ref-counted tag.
            var effectGranted = new HashSet<string>();
            for (int i = 0; i < active.Count; i++)
            {
                var g = active[i].Definition.GrantedTags;
                for (int j = 0; j < g.Count; j++) effectGranted.Add(g[j]);
            }
            // An active ability's ActivationOwnedTags are its generated effect's (§8.1, §9.7), not saved: the save holds
            // the state as if every activation in progress were cancelled (§14.2), and restore ends them (§14.4). A tag
            // is loose only when it has a reference beyond those the active abilities hold.
            var activationRefs = new Dictionary<GameplayTag, int>();
            for (int i = 0; i < _grants.Count; i++)
            {
                var held = _grants[i].HeldActivationOwnedTags;
                for (int j = 0; j < held.Count; j++)
                    activationRefs[held[j]] = activationRefs.TryGetValue(held[j], out var n) ? n + 1 : 1;
            }
            foreach (var tag in _ownedTags.ExplicitTags)
            {
                var tagName = _tagRegistry.GetName(tag);
                if (string.IsNullOrEmpty(tagName) || effectGranted.Contains(tagName)) continue;
                if (activationRefs.TryGetValue(tag, out var held) && _ownedTags.GetTagCount(tag) <= held) continue;
                snapshot.OwnedTags.Add(tagName);
            }

            // A lone snapshot computes the state as if cancelled for its own GC only (§14.2).
            if (leftOut && asIfValues) ComputeAsIfCancelled(new[] { this }, new[] { snapshot });
            return snapshot;
        }

        // §14.2: the effect classes a cancel of every active attempt of this GC would remove from it; null for none.
        private HashSet<string> CancelRemovals()
        {
            HashSet<string> names = null;
            foreach (var g in _grants)
            {
                if (g.State != AbilityState.Active) continue;
                names ??= new HashSet<string>(StringComparer.Ordinal);
                g.CollectCancelRemovals(names);
            }
            return names != null && names.Count > 0 ? names : null;
        }

        /// <summary>
        /// §14.2, §14.6: makes the derived copies of <paramref name="snapshots"/> (<c>CurrentValue</c>, and the
        /// <c>SourceLastValues</c> of a record whose instigator is one of <paramref name="gcs"/>) of the state their
        /// records hold, the state as if every active attempt had been cancelled. Each controller's values are those
        /// of a throwaway probe that restores its snapshot; a probe reads another controller through the kept values
        /// of its records, so the copies are recomputed until nothing changes. Nothing of the live world changes.
        /// </summary>
        internal static void ComputeAsIfCancelled(IReadOnlyList<UgasController> gcs, IReadOnlyList<GCSnapshot> snapshots)
        {
            var values = new Dictionary<UgasController, Dictionary<string, float>>();
            var dirty = new bool[gcs.Count];
            var changed = new HashSet<UgasController>();
            for (int i = 0; i < dirty.Length; i++) dirty[i] = true;
            // Each round settles at least one more link of a chain of reads, and a chain passes each attribute at most
            // once: the attribute count bounds it, a chain that comes back to a controller included. A read cycle
            // stops there.
            int bound = 1;
            for (int i = 0; i < snapshots.Count; i++) bound += snapshots[i].Attributes.Count;
            for (int round = 0; round <= bound; round++)
            {
                bool any = false;
                changed.Clear();
                for (int i = 0; i < gcs.Count; i++)
                {
                    if (!dirty[i]) continue;
                    dirty[i] = false;
                    any = true;
                    var next = gcs[i].ProbeCurrentValues(snapshots[i]);
                    if (!values.TryGetValue(gcs[i], out var prev) || !SameValues(prev, next)) changed.Add(gcs[i]);
                    values[gcs[i]] = next;
                }
                if (!any) return;
                for (int j = 0; j < snapshots.Count; j++)
                {
                    var records = snapshots[j].ActiveEffects;
                    for (int k = 0; k < records.Count; k++)
                    {
                        var r = records[k];
                        if (!r.InstigatorIsOther || !(r.Source is UgasController src) || !src.Exists
                            || !values.TryGetValue(src, out var of))
                            continue;
                        if (r.SourceLastValues == null) continue;
                        Dictionary<string, float> kept = null;
                        foreach (var kv in r.SourceLastValues)
                        {
                            if (!of.TryGetValue(kv.Key, out var v) || v == kv.Value) continue;
                            kept ??= new Dictionary<string, float>(r.SourceLastValues, StringComparer.Ordinal);
                            kept[kv.Key] = v;
                        }
                        if (kept == null) continue;
                        r.SourceLastValues = kept;
                        records[k] = r;
                        dirty[j] = true;
                    }
                }
            }
        }

        private static bool SameValues(Dictionary<string, float> a, Dictionary<string, float> b)
        {
            if (a.Count != b.Count) return false;
            foreach (var kv in a) if (!b.TryGetValue(kv.Key, out var v) || v != kv.Value) return false;
            return true;
        }

        // The Current Values `snapshot` restores to, by attribute name, from a value probe; each CurrentValue copy of
        // the snapshot is set to them, also when it lists regions: the probe holds their generated effects.
        private Dictionary<string, float> ProbeCurrentValues(GCSnapshot snapshot)
        {
            return WithProbe(snapshot, probe =>
            {
                var byName = new Dictionary<string, float>(StringComparer.Ordinal);
                var attrs = snapshot.Attributes;
                for (int i = 0; i < attrs.Count; i++)
                {
                    var a = attrs[i];
                    RuntimeAttribute attr = null;
                    if (a.Set != null) { if (probe._sets.TryGetValue(a.Set, out var set)) set.TryGet(a.Name, out attr); }
                    else attr = probe.FindAttribute(a.Name);
                    if (attr == null) continue;
                    if (!byName.ContainsKey(a.Name)) byName[a.Name] = probe.GetCurrentValue(a.Name);
                    a.CurrentValue = attr.CurrentValue;
                    attrs[i] = a;
                }
                return byName;
            });
        }

        // §14.3.6: an instance's effect stream, exactly when its effect has an execution.
        private static StreamState? SavedStream(ActiveGameplayEffect a) =>
            a.HasStreamValue && a.Definition != null && a.Definition.HasExecution ? StreamState.Of(a.StreamValue) : (StreamState?)null;

        // §14.3.4: a record carries an ExecutionPolicyState if and only if its effect is RunInSequence, and
        // within one effect the QueueIndex values are exactly 0 .. n−1. Returns each queue sorted by
        // QueueIndex. Throws before anything is changed, so an invalid snapshot leaves the controller as it was.
        // Each queued record carries the handle PlanEffectHandles gave it (`handles`, by record index).
        private static List<List<ActiveEffectRecord>> ValidateQueues(GCSnapshot snapshot, int[] handles)
        {
            var byEffect = new Dictionary<GameplayEffectDefinition, List<ActiveEffectRecord>>();
            var order = new List<GameplayEffectDefinition>();
            for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
            {
                var r = snapshot.ActiveEffects[i];
                if (r.Effect == null) continue;
                bool sequence = r.Effect.ExecutionPolicy == ExecutionPolicy.RunInSequence;
                if (!r.ExecutionPolicyState.HasValue)
                {
                    // Version 1 snapshots predate §14.3.4 and only held the running instance.
                    if (sequence && snapshot.Version >= 2)
                        throw new SnapshotRefusedException("content-mismatch", $"Snapshot record for RunInSequence effect '{r.Effect.name}' has no ExecutionPolicyState (§14.3.4, §14.4.1).");
                    continue;
                }
                if (!sequence)
                    throw new SnapshotRefusedException("content-mismatch", $"Snapshot record for effect '{r.Effect.name}' has an ExecutionPolicyState, but its policy is {r.Effect.ExecutionPolicy} (§14.3.4).");
                if (!byEffect.TryGetValue(r.Effect, out var list))
                {
                    list = new List<ActiveEffectRecord>();
                    byEffect[r.Effect] = list;
                    order.Add(r.Effect);
                }
                r.Handle = handles[i];
                list.Add(r);
            }

            var queues = new List<List<ActiveEffectRecord>>(order.Count);
            foreach (var effect in order)
            {
                var list = byEffect[effect];
                list.Sort((a, b) => a.ExecutionPolicyState.Value.QueueIndex.CompareTo(b.ExecutionPolicyState.Value.QueueIndex));
                for (int k = 0; k < list.Count; k++)
                {
                    int index = list[k].ExecutionPolicyState.Value.QueueIndex;
                    if (index != k)
                        throw new SnapshotRefusedException("malformed", $"Snapshot queue of effect '{effect.name}' has QueueIndex {index} where {k} was expected; "
                            + "values must be 0 .. n−1 without gaps or duplicates (§14.3.4).");
                }
                queues.Add(list);
            }
            return queues;
        }

        /// <summary>
        /// Restores state from a snapshot (SPEC §14.4): base values first, then active effects with
        /// resumed timers, then non-effect abilities, then a single recompute — so current values and
        /// owned tags are rederived. Restore onto a controller with the same attribute sets registered; its
        /// non-generated active and queued effects are replaced by the snapshot's.
        /// </summary>
        // The execution on application (§9.3) a running instance of this effect has made: 1 or 0.
        internal static int OnApplicationExecutions(GameplayEffectDefinition effect) =>
            effect != null && effect.IsPeriodic && effect.Period.ExecuteOnApplication ? 1 : 0;

        private static bool SameAbility(GameplayAbility grant, GameplayAbilityDefinition ability) =>
            string.Equals(grant.Definition.AbilityName, ability.AbilityName, StringComparison.Ordinal);

        // A kept grant takes the saved level and input binding (§14.4 step 3, §14.2 SerializedAbilityGrant).
        private static void TakeSavedGrant(GameplayAbility grant, AbilityGrant saved)
        {
            grant.Level = Mathf.Max(1, saved.Level);
            grant.InputID = string.IsNullOrEmpty(saved.InputID) ? null : saved.InputID;
        }

        // §14.4.1: a grant handle used twice (GrantedAbilities and records' GrantHandles together), or a LastGrantHandle
        // below a grant handle, refuses the load (malformed). A waiting record that lists grant handles is malformed
        // (§9.8 rule 2); a running record whose handles do not match its effect's grantable entries is a content mismatch.
        private static void ValidateGrantHandles(GCSnapshot snapshot)
        {
            var seen = new HashSet<AbilitySpecHandle>();
            ulong greatest = 0;
            void Take(AbilitySpecHandle h)
            {
                if (!h.IsValid) return;
                if (!seen.Add(h))
                    throw new SnapshotRefusedException("malformed", $"Snapshot grant handle {h.Value} is used twice (§14.4.1).");
                if (h.Value > greatest) greatest = h.Value;
            }
            foreach (var g in snapshot.GrantedAbilities) Take(g.Handle);
            foreach (var r in snapshot.ActiveEffects)
            {
                int held = r.GrantHandles?.Count ?? 0;
                if (held == 0) continue;
                if (r.ExecutionPolicyState.HasValue && r.ExecutionPolicyState.Value.QueueIndex > 0)
                    throw new SnapshotRefusedException("malformed", "Snapshot waiting record lists grant handles; a waiting instance holds no grant (§9.8, §14.4.1).");
                foreach (var h in r.GrantHandles)
                {
                    // Only a standalone grant of an older snapshot may lack a handle; an effect's grant always has one.
                    if (!h.IsValid)
                        throw new SnapshotRefusedException("malformed", "Snapshot record lists an invalid grant handle (§14.4.1).");
                    Take(h);
                }
            }
            if (snapshot.LastGrantHandle != 0 && snapshot.LastGrantHandle < greatest)
                throw new SnapshotRefusedException("malformed", $"Snapshot LastGrantHandle {snapshot.LastGrantHandle} is below its grant handle {greatest} (§14.4.1).");
            foreach (var r in snapshot.ActiveEffects)
            {
                if (r.Effect == null || (r.ExecutionPolicyState.HasValue && r.ExecutionPolicyState.Value.QueueIndex > 0)) continue;
                int held = r.GrantHandles?.Count ?? 0;
                int expected = 0;
                foreach (var e in r.Effect.GrantedAbilities) if (GrantRefusal(e.Ability) == null) expected++;
                // GrantHandles is present exactly when the running instance holds grants, one per grantable entry.
                if (held != expected)
                    throw new SnapshotRefusedException("content-mismatch",
                        $"Snapshot record of '{r.Effect.EffectName}' lists {held} grant handle(s); its effect grants {expected} (§14.4.1).");
            }
        }

        // §14.4.1: an effect handle used twice, or a LastEffectHandle below a record's Handle, refuses the load (malformed).
        private static void ValidateEffectHandles(GCSnapshot snapshot)
        {
            var seen = new HashSet<int>();
            int greatest = 0;
            foreach (var r in snapshot.ActiveEffects)
            {
                if (r.Handle < 0)
                    throw new SnapshotRefusedException("malformed", $"Snapshot effect handle {r.Handle} is not a positive integer (§14.4.1).");
                if (r.Handle == 0) continue;
                if (!seen.Add(r.Handle))
                    throw new SnapshotRefusedException("malformed", $"Snapshot effect handle {r.Handle} is used twice (§14.4.1).");
                if (r.Handle > greatest) greatest = r.Handle;
            }
            if (snapshot.LastEffectHandle < 0 || (snapshot.LastEffectHandle != 0 && snapshot.LastEffectHandle < greatest))
                throw new SnapshotRefusedException("malformed", $"Snapshot LastEffectHandle {snapshot.LastEffectHandle} is below its effect handle {greatest} (§14.4.1).");
        }

        // A restore issues handles above the saved sequences: to records without a saved handle and to live instances
        // and grants it moves off a saved handle. A sequence with no room left for them would wrap to invalid handles,
        // so the load is refused (malformed) before anything changes.
        // Set by a world load while it restores this controller: the memberships it binds after the restore (§14.6).
        internal int WorldLoadRegionCount;

        private void ValidateHandleCapacity(GCSnapshot snapshot) => ValidateHandleCapacity(snapshot, this);

        // `live` is the controller restored into, or null for the check of the document alone (CheckDocument): then
        // only the saved sequences, the records without a handle and the listed memberships need room.
        private static void ValidateHandleCapacity(GCSnapshot snapshot, UgasController live)
        {
            long effects = snapshot.LastEffectHandle;
            int unhandled = 0;
            foreach (var r in snapshot.ActiveEffects)
            {
                if (r.Handle > effects) effects = r.Handle;
                if (r.Handle == 0) unhandled++;
            }
            // A retained instance above the saved sequence raises it (BeginRestoreHandles), so its handle counts too.
            long liveEffects = 0;
            if (live != null)
            {
                foreach (var a in live._effects.ActiveEffects) if (a.IsDerived && a.Handle > effects) effects = a.Handle;
                foreach (var a in live._effects.QueuedEffects) if (a.IsDerived && a.Handle > effects) effects = a.Handle;
                liveEffects = live._effects.ActiveEffects.Count + live._effects.QueuedEffects.Count + live.WorldLoadRegionCount;
            }
            // Each listed membership may regenerate its region's GrantedTags effect (§14.4 step 4), under a new handle.
            if (effects + unhandled + liveEffects + snapshot.Regions.Count >= int.MaxValue)
                throw new SnapshotRefusedException("malformed", $"Snapshot effect handles reach {effects}; no effect handle is left above them (§14.4.1).");

            ulong grants = snapshot.LastGrantHandle;
            foreach (var g in snapshot.GrantedAbilities) if (g.Handle.Value > grants) grants = g.Handle.Value;
            foreach (var r in snapshot.ActiveEffects)
                if (r.GrantHandles != null) foreach (var h in r.GrantHandles) if (h.Value > grants) grants = h.Value;
            ulong room = (ulong)snapshot.GrantedAbilities.Count + (ulong)(live?._grants.Count ?? 0) + 1;
            if (grants > ulong.MaxValue - room)
                throw new SnapshotRefusedException("malformed", $"Snapshot grant handles reach {grants}; no grant handle is left above them (§14.4.1).");
        }

        // §14.4 step 2: the handle each record restores under. A record keeps its saved Handle; one without (older
        // snapshots) takes the next above the sequence. Returns the sequence after them: LastEffectHandle (absent: the
        // greatest saved handle), moved past the handles given to records without one.
        /// <summary>
        /// Reads a checked snapshot in place as a restore loads it (§14.4), so an offline advance and a restore cannot
        /// drift. Any version: each record without a handle takes the one PlanEffectHandles gives it, and each grant
        /// record without one the next above the grant sequence, as RestoreGrants grants it. Version 1 is then brought
        /// to the current version: float timings widen as
        /// every float timing input does; Stacks become the InstanceCount; the execution on application leaves the
        /// ExecutionCount; a running RunInSequence record without an ExecutionPolicyState heads its queue (§14.3.4).
        /// </summary>
        internal static void NormalizeForLoad(GCSnapshot snapshot)
        {
            // Every version: a record without a Handle takes the one PlanEffectHandles gives it, and the sequence
            // moves past them (§14.4 step 2).
            var handles = PlanEffectHandles(snapshot, out int last);
            for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
            {
                var r = snapshot.ActiveEffects[i];
                r.Handle = handles[i];
                snapshot.ActiveEffects[i] = r;
            }
            snapshot.LastEffectHandle = last;
            // Every version: a grant record without a handle is granted above the grant sequence, in record order,
            // before any effect is applied, as RestoreGrants grants it (§14.4 step 3).
            ulong greatest = 0;
            foreach (var g in snapshot.GrantedAbilities)
                if (g.Ability != null && g.Handle.IsValid && g.Handle.Value > greatest) greatest = g.Handle.Value;
            foreach (var r in snapshot.ActiveEffects)
                if (r.GrantHandles != null) foreach (var h in r.GrantHandles) if (h.Value > greatest) greatest = h.Value;
            ulong lastGrant = snapshot.LastGrantHandle != 0 ? snapshot.LastGrantHandle : greatest;
            for (int i = 0; i < snapshot.GrantedAbilities.Count; i++)
            {
                var g = snapshot.GrantedAbilities[i];
                if (g.Ability == null || g.Handle.IsValid) continue;
                g.Handle = new AbilitySpecHandle(++lastGrant);
                snapshot.GrantedAbilities[i] = g;
            }
            snapshot.LastGrantHandle = lastGrant;
            if (snapshot.Version != 1) return;
            for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
            {
                var r = snapshot.ActiveEffects[i];
                if (r.HasDuration) r.RemainingDuration = GameplayEffectsSystem.ToTime((float)r.RemainingDuration);
                r.PeriodElapsed = GameplayEffectsSystem.ToTime((float)r.PeriodElapsed);
                r.InstanceCount = r.Stacks;
                r.Stacks = 0;
                r.ExecutionCount = Math.Max(0, r.ExecutionCount - OnApplicationExecutions(r.Effect));
                if (r.Effect != null && r.Effect.ExecutionPolicy == ExecutionPolicy.RunInSequence && !r.ExecutionPolicyState.HasValue)
                    r.ExecutionPolicyState = new ExecutionPolicyState { QueueIndex = 0 };
                snapshot.ActiveEffects[i] = r;
            }
            snapshot.Version = GCSnapshot.CurrentVersion;
            // A v1 queue it heads must read as one: two running records of one sequence effect cannot.
            ValidateQueues(snapshot, handles);
        }

        private static int[] PlanEffectHandles(GCSnapshot snapshot, out int last)
        {
            var handles = new int[snapshot.ActiveEffects.Count];
            last = snapshot.LastEffectHandle;
            if (last == 0)
                foreach (var r in snapshot.ActiveEffects) if (r.Handle > last) last = r.Handle;
            for (int i = 0; i < handles.Length; i++)
                handles[i] = snapshot.ActiveEffects[i].Handle > 0 ? snapshot.ActiveEffects[i].Handle : ++last;
            return handles;
        }

        // §14.4 step 3. A restore replaces the grants (§14.4): each saved grant takes its Handle again. A live grant
        // is kept only when it already has a saved grant's handle and ability; every other live grant belongs to the
        // replaced state and goes, so no live grant holds a saved handle. The grant sequence is then set to
        // LastGrantHandle (absent: the greatest saved handle), also when that is lower than the last handle issued
        // here: handles issued after the capture may be issued again, as on a fresh controller loading the save.
        // Older records without a handle are granted last, above it.
        private void RestoreGrants(GCSnapshot snapshot)
        {
            var records = snapshot.GrantedAbilities;
            var keep = new HashSet<GameplayAbility>();
            ulong greatest = 0;
            for (int i = 0; i < records.Count; i++)
            {
                var g = records[i];
                if (g.Ability == null || !g.Handle.IsValid) continue;
                if (g.Handle.Value > greatest) greatest = g.Handle.Value;
                var here = GetAbility(g.Handle);
                if (here != null && here.HeldByEffect == 0 && SameAbility(here, g.Ability)) { keep.Add(here); TakeSavedGrant(here, g); }
            }
            // The handles the restored instances hold (§9.8) are saved grant handles too.
            var saved = new HashSet<AbilitySpecHandle>();
            foreach (var g in records) if (g.Handle.IsValid) saved.Add(g.Handle);
            foreach (var r in snapshot.ActiveEffects)
                if (r.GrantHandles != null)
                    foreach (var h in r.GrantHandles)
                    {
                        saved.Add(h);
                        if (h.Value > greatest) greatest = h.Value;
                    }
            // The restored state owns its saved handles (§14.4 step 2): a grant a kept runtime-generated instance
            // holds (§9.7, §17.4) on one of them is moved to a fresh handle above the restored sequence.
            var moved = new List<GameplayAbility>();
            foreach (var a in _grants) if (a.HeldByEffect != 0 && saved.Contains(a.Handle)) moved.Add(a);

            // One transaction: the cancel/end callbacks of the removed grants run only after every saved grant and the
            // grant sequence are restored, so a grant made from a callback takes a handle above them.
            var gone = new List<GameplayAbility>();
            foreach (var a in _grants) if (!keep.Contains(a) && a.HeldByEffect == 0) gone.Add(a);
            BeginTx();
            try
            {
                for (int i = 0; i < gone.Count; i++) RemoveGrant(gone[i]);
                if (gone.Count > 0) RetireAttempts(a => gone.Contains(a.Ability));
                for (int i = 0; i < gone.Count; i++) gone[i].Ungrant();
                foreach (var a in moved) { _grantsByHandle.Remove(a.Handle); _grants.Remove(a); }

                for (int i = 0; i < records.Count; i++)
                {
                    var g = records[i];
                    if (g.Ability == null || !g.Handle.IsValid || _grantsByHandle.ContainsKey(g.Handle)) continue;
                    GrantAbilityCore(g.Ability, Mathf.Max(1, g.Level), g.InputID, g.Handle);
                }
                _lastGrantHandle = snapshot.LastGrantHandle != 0 ? snapshot.LastGrantHandle : greatest;
                // A grant kept across the restore (one a runtime-generated instance holds, §9.7) keeps its handle
                // live: the sequence never falls below it, so no later grant can take it.
                foreach (var a in _grants) if (a.Handle.Value > _lastGrantHandle) _lastGrantHandle = a.Handle.Value;
                foreach (var a in moved) Rehandle(a, new AbilitySpecHandle(++_lastGrantHandle));

                for (int i = 0; i < records.Count; i++)
                {
                    var g = records[i];
                    if (g.Ability == null || g.Handle.IsValid) continue;
                    GrantAbilityCore(g.Ability, Mathf.Max(1, g.Level), g.InputID, AbilitySpecHandle.Invalid);
                }
            }
            finally { EndTx(); }
        }

        // The region entries and exits (§17.4) in progress on this controller; a capture or restore is refused while any is.
        internal int RegionTransitions;

        internal void ThrowIfRegionTransition()
        {
            if (RegionTransitions > 0)
                throw new UgasException("CaptureSnapshot cannot run while a region entry or exit on this controller is in progress. Capture after the region evaluation returns.");
        }

        // §14.2, §14.3.3: a capture writes no record outside the window of the capture clock, so the runtime never
        // writes a save its own load refuses. A running instance's activation time was in the window when it was
        // applied or restored, so only the clock is checked; a waiting one would start outside it. Refused before
        // the instant closes, it changes nothing.
        internal void ThrowIfOutsideClockWindow()
        {
            if (_effects == null) return;
            double resolution = GameplayEffectsSystem.TimeResolution(_effects.Now);
            foreach (var list in new[] { _effects.ActiveEffects, _effects.QueuedEffects })
                foreach (var ae in list)
                {
                    var def = ae.Definition;
                    if (def == null || !def.IsPeriodic || resolution < def.Period.Period) continue;
                    throw new UgasException($"CaptureSnapshot: '{def.EffectName}' is periodic with Period {def.Period.Period}, and the time resolution at the clock {_effects.Now} is not below it (§14.2, §14.3.3).");
                }
        }

        // True from the start of a restore's state changes until its handles are final (RestoreSnapshot).
        private bool _restoring;

        /// <summary>Whether a restore on this controller is in progress; a region does not enter it meanwhile (§14.4 step 4).</summary>
        internal bool IsRestoring => _restoring;

        public void RestoreSnapshot(GCSnapshot snapshot)
        {
            ThrowIfCommitting(nameof(RestoreSnapshot));
            if (snapshot == null) return;
            // §4.3, §14.4.1: a restore into a destroyed GC is refused and changes nothing.
            if (_closed) throw new SnapshotRefusedException("unknown-reference", "RestoreSnapshot into a destroyed controller (§4.3).");
            // A restore started from a callback of another (e.g. a magnitude calculation it runs) would discard the
            // outer restore's handle bookkeeping, so it is refused before anything changes.
            if (_restoring)
                throw new UgasException("RestoreSnapshot cannot run while another restore on this controller is in progress.");
            // A restore started from a callback of an instance's teardown (e.g. a cancel callback of its grants) would
            // reuse its handle before its cues stop, so it is refused too.
            if (_effects != null && _effects.TearingDown)
                throw new UgasException("RestoreSnapshot cannot run while an effect on this controller is being removed.");
            // A restore started from a handler of a region entry or exit would replace the membership the region
            // is applying or removing, so it is refused too.
            if (RegionTransitions > 0)
                throw new UgasException("RestoreSnapshot cannot run while a region entry or exit on this controller is in progress.");
            if (snapshot.Version > GCSnapshot.CurrentVersion || snapshot.Version < 1)
                throw new SnapshotRefusedException("unsupported-version", $"Snapshot version {snapshot.Version} is not supported (this runtime reads 1 to {GCSnapshot.CurrentVersion}).");
            EnsureInitialized();
            ValidateAgainstController(snapshot);
            var effectHandles = PlanEffectHandles(snapshot, out int lastEffect);
            ValidateRecordOrder(snapshot);
            var queues = ValidateQueues(snapshot, effectHandles);
            ValidateGrantRefusals(snapshot);
            ValidateGrantHandles(snapshot);
            ValidateEffectHandles(snapshot);
            ValidateHandleCapacity(snapshot);
            ValidateRecordContent(snapshot);
            ValidateCustomMagnitudes(snapshot, this);
            ValidateSourceLastValues(snapshot, this);
            ValidateClockWindow(snapshot, _effects.Now);
            ValidateRegions(snapshot, effectHandles);
            // The snapshot is read with its restore-time identities assigned and migrated to the current version, the
            // one way an offline advance reads it; the caller's document is left as it is.
            snapshot = OfflineAdvance.Clone(snapshot);
            NormalizeForLoad(snapshot);
            effectHandles = PlanEffectHandles(snapshot, out lastEffect);
            queues = ValidateQueues(snapshot, effectHandles);
            ValidateDependencyCycle(snapshot);
            // §14.4 step 6 belongs to the check of step 0: the restored Current Values are compared before anything
            // here changes, on a throwaway GC that restores the same document.
            if (_probeOf == null && !DeferRestoreCaptures) ValidateCurrentValues(snapshot);

            // A restore replaces the effect state (§14.4): the snapshot's records are the whole of it, so
            // drop the serializable instances already here (e.g. startup effects from Bootstrap) before
            // re-applying them. Generated effects are kept: they are regenerated from config, not saved (step 4).
            // One transaction across the whole restore: the cancel/end callbacks of everything it removes (effect
            // grants included), its refusal reports and the requests they make run only once the restored state and
            // grant sequence are in place, so a grant made from one takes a handle above them.
            bool restored = false;
            _restoring = true;
            BeginTx();
            try
            {
                // §14.4: activations in progress end with no event and run no task; pending attempts are dropped with no
                // outcome reported and no event.
                EndActivationsForRestore();
                _effects.ClearForRestore();
                // Leave the regions the snapshot does not list before the handle sequence is reset, so their
                // generated effects (kept by ClearForRestore) do not raise it (§14.4 step 4).
                if (_probeOf == null) DropUnlistedRegionMemberships(snapshot);
                // The restored state owns its saved handles (§14.4 step 2): retained instances step off them.
                _effects.BeginRestoreHandles(new HashSet<int>(effectHandles), lastEffect);

                // 1. Base values (raw — recomputed at step 4; §14.4 step 1).
                for (int i = 0; i < snapshot.Attributes.Count; i++)
                {
                    var a = snapshot.Attributes[i];
                    var attr = FindAttribute(a.Name);
                    if (attr != null) attr.BaseValue = a.BaseValue;
                }
                // §14.4 step 1, §14.3.6: the controller stream, when the snapshot has one; without it, left as it is.
                if (snapshot.Stream is StreamState savedControllerStream) _controllerStream = savedControllerStream.ToStream();

                // 3 (made first). Restore the grants no instance holds (§14.4 step 3): one grant per record, each under its
                // saved handle; the grant sequence goes back to the save's LastGrantHandle. They are made before the
                // effects, so the restored instances' grants (§9.8), under their saved handles, find those handles free.
                RestoreGrants(snapshot);

                // A callback that throws while the effects are restored (e.g. a magnitude calculation) still leaves the
                // instances already inserted bound to their regions, so an exit or a release removes them.
                try
                {
                    // 2. Re-apply active effects with resumed timers (§14.4 step 2), in record (application) order,
                    // on this controller's own clock: each expires RemainingDuration from now and next executes
                    // Period − PeriodElapsed from now (§14.3.1, §14.3.3). Instigator/source are rebound so
                    // source-scaled magnitudes (§9.4.2) re-derive against the original instigator (§14.3.2).
                    for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
                    {
                        var r = snapshot.ActiveEffects[i];
                        if (r.Effect == null) continue;
                        // Waiting RunInSequence instances are re-queued after every running instance, below.
                        if (r.ExecutionPolicyState.HasValue && r.ExecutionPolicyState.Value.QueueIndex > 0) continue;
                        double period = r.Effect.IsPeriodic ? r.Effect.Period.Period : 0.0;
                        double remaining = r.HasDuration ? r.RemainingDuration : -1.0;
                        double toNextExecution = period > 0 ? period - r.PeriodElapsed : double.PositiveInfinity;
                        _effects.RestoreActive(r.Effect, r.Level, r.HasDuration, remaining, toNextExecution, r.ExecutionCount,
                            r.InstanceCount, SourceForRestore(r), r.InstigatorId, r.SetByCaller, r.CapturedMagnitudes, r.GrantHandles, effectHandles[i],
                            r.Stream?.ToStream(), r.CapturedValues, (r.SourceApplicationCaptures, r.TargetApplicationCaptures),
                            r.CustomMagnitudes);
                    }

                    // 2b. Rebuild each RunInSequence queue in ascending QueueIndex, whatever the record order (§14.3.4).
                    // The document groups waiting records by queue (§14.3), but removals take them in the order they
                    // were applied (§9.1, §9.6 rule 5): handles are issued in application order, so the queues are
                    // merged by handle, each one still in QueueIndex order.
                    var next = new int[queues.Count];
                    for (int q = 0; q < queues.Count; q++) next[q] = 1;
                    while (true)
                    {
                        int pick = -1;
                        for (int q = 0; q < queues.Count; q++)
                            if (next[q] < queues[q].Count && (pick < 0 || queues[q][next[q]].Handle < queues[pick][next[pick]].Handle)) pick = q;
                        if (pick < 0) break;
                        var r = queues[pick][next[pick]++];
                        double duration = r.HasDuration ? r.RemainingDuration : 0.0;
                        // A record without a Handle (older snapshots) takes the one PlanEffectHandles reserved for it.
                        _effects.RestoreQueued(r.Effect, r.Level, duration, SourceForRestore(r), r.InstigatorId, r.SetByCaller, r.CapturedMagnitudes, r.Handle,
                            r.Stream?.ToStream(), r.CapturedValues, (r.SourceApplicationCaptures, r.TargetApplicationCaptures),
                            r.CustomMagnitudes);
                    }
                    // Retained instances taken off a saved handle take new ones above the restored sequence.
                    _effects.EndRestoreHandles();
                    // A restore-time callback (e.g. a tag-change subscriber) may have removed a running head before
                    // its successors were queued, or while its successor was off its saved handle, so nothing promoted
                    // them: give each such queue its head now, once every handle is final, so no event or cue sees a
                    // temporary handle.
                    _effects.PromoteHeadlessQueues();

                    // §14.3.2: a record with no instigator restores as one, so a later capture writes none.
                    // So does one whose instigator, another GC, no longer exists and left no kept values to read.
                    for (int i = 0; i < snapshot.ActiveEffects.Count; i++)
                    {
                        var r = snapshot.ActiveEffects[i];
                        if (r.Effect != null && (r.InstigatorIsOther ? IsGoneWithoutKeptValues(r) : r.NoInstigator)) _effects.MarkNoInstigator(effectHandles[i]);
                        // §14.3.2: the ability that applied it, as saved.
                        if (r.Effect != null && r.SourceAbility != null) _effects.SetSourceAbility(effectHandles[i], r.SourceAbility);
                    }
                }
                catch (Exception)
                {
                    _effects.EndRestoreHandles();
                    if (_probeOf == null)
                    {
                        try { RestoreRegionMemberships(snapshot); }
                        catch (Exception) { }
                    }
                    throw;
                }

                // 4 (memberships). The GC is a member of the regions the snapshot lists, and of no other (§14.4 step 4).
                // A value probe holds what those memberships generate and leaves the regions as they are.
                if (_probeOf == null) RestoreRegionMemberships(snapshot);
                else GenerateRegionEffectsOnProbe(snapshot);

                // 3b. Re-grant the directly-granted (loose) tags (§14.2 / §14.4) — lifecycle, class, faction,
                // quest flags. Effect-granted tags already returned via step 2; these are the disjoint remainder.
                for (int i = 0; i < snapshot.OwnedTags.Count; i++) _ownedTags.AddTag(snapshot.OwnedTags[i]);

                // 4. Recompute derived state (§14.4 step 4).
                RecalculateAttributes();
                restored = true;
            }
            finally
            {
                // A failed restore still gives every retained instance a valid handle again (no-op once done).
                _effects.EndRestoreHandles();
                _restoring = false;
                // Restore is done: start the looping cues of the restored effects (§14.4, §12.4), even when a
                // deferred callback drained by EndTx throws, so the restored effects never stay cue-less.
                try { EndTx(); }
                finally { if (restored && !DeferRestoreCaptures) _effects.StartRestoredCues(); }
            }
        }

        // §14.4.1, the checks that need the GC restored into (CheckDocument makes the rest). Before anything changes:
        // the document is of this GC (unknown-reference); each set and attribute it lists is one this GC registers
        // (unknown-reference); each attribute this GC registers has a Base Value (content-mismatch); and each running
        // record's magnitudes can be evaluated here, at its Level (content-mismatch, §9.4.2).
        private void ValidateAgainstController(GCSnapshot snapshot)
        {
            if (!string.IsNullOrEmpty(snapshot.OwnerActorId) && snapshot.OwnerActorId != name)
                throw new SnapshotRefusedException("unknown-reference", $"Snapshot is of '{snapshot.OwnerActorId}', not of '{name}' (§14.4.1).");
            if (snapshot.AttributeSets != null)
                foreach (var setName in snapshot.AttributeSets)
                    if (setName == null || !_sets.ContainsKey(setName))
                        throw new SnapshotRefusedException("unknown-reference", $"Snapshot has Attribute Set '{setName}', which '{name}' does not register (§14.4.1).");
            var given = new HashSet<RuntimeAttribute>();
            foreach (var a in snapshot.Attributes)
            {
                RuntimeAttribute attr;
                if (a.Set != null)
                {
                    if (!_sets.TryGetValue(a.Set, out var set))
                        throw new SnapshotRefusedException("unknown-reference", $"Snapshot has Attribute Set '{a.Set}', which '{name}' does not register (§14.4.1).");
                    attr = null;
                    foreach (var x in set.Attributes) if (x.Name == a.Name) { attr = x; break; }
                }
                else attr = FindAttribute(a.Name);
                if (attr == null)
                    throw new SnapshotRefusedException("unknown-reference", $"Snapshot has Attribute '{a.Set}.{a.Name}', which '{name}' does not register (§14.4.1).");
                given.Add(attr);
            }
            foreach (var set in _sets.Values)
                foreach (var attr in set.Attributes)
                    if (!given.Contains(attr))
                        throw new SnapshotRefusedException("content-mismatch", $"Snapshot has no Base Value for '{set.Name}.{attr.Name}', which '{name}' registers (§14.4.1).");
            foreach (var r in snapshot.ActiveEffects)
            {
                var e = r.Effect;
                if (e == null) continue;
                foreach (var mod in e.Modifiers)
                    if (FindAttribute(mod.Attribute) != null && !CanResolveCurve(mod.Magnitude))
                        throw new SnapshotRefusedException("content-mismatch", $"Snapshot record of '{e.EffectName}' has a magnitude that cannot be evaluated: curve '{mod.Magnitude.Curve}' (§9.4.2, §14.4.1).");
            }
        }

        // §14.4.1: a region listed twice, or an AppliedEffects handle no record has, is malformed; a region that is
        // not one of the world's (gone, or released) is an unknown reference. Checked before anything changes.
        private static void ValidateRegions(GCSnapshot snapshot, int[] effectHandles)
        {
            if (snapshot.Regions.Count == 0) return;
            var handles = new HashSet<int>(effectHandles);
            var seen = new HashSet<SpatialRegion>();
            foreach (var m in snapshot.Regions)
            {
                if (m.Region == null || m.Region.IsReleased)
                    throw new SnapshotRefusedException("unknown-reference", "Snapshot names a region that is not a region of the world (§14.4.1).");
                if (!seen.Add(m.Region))
                    throw new SnapshotRefusedException("malformed", $"Snapshot lists region '{m.Region.Definition.RegionName}' twice (§14.4.1).");
                if (m.AppliedEffects == null) continue;
                foreach (var h in m.AppliedEffects)
                    if (!handles.Contains(h))
                        throw new SnapshotRefusedException("malformed", $"Snapshot region '{m.Region.Definition.RegionName}' names effect handle {h}, which no record has (§14.4.1).");
            }
        }

        // §14.4 step 4: the GC is a member of the regions the snapshot lists and of no other. A region it is
        // listed in takes the restored instances it names as the instances it applied, and its GrantedTags effect is
        // generated again; no region is evaluated and nothing else is applied.
        private void DropUnlistedRegionMemberships(GCSnapshot snapshot)
        {
            var listed = new HashSet<SpatialRegion>();
            foreach (var m in snapshot.Regions) listed.Add(m.Region);
            foreach (var region in new List<SpatialRegion>(RegionMemberships))
                if (!listed.Contains(region)) region.DropMemberForRestore(this);
        }

        // §14.6: a world load checks the memberships of every snapshot before anything changes, and binds them once
        // every instance is restored and the world's regions hold no member of the world it replaces.
        internal static void ValidateRegionsForWorldLoad(GCSnapshot snapshot)
        {
            var handles = PlanEffectHandles(snapshot, out _);
            ValidateRegions(snapshot, handles);
        }

        internal void RestoreRegionMembershipsForWorldLoad(GCSnapshot snapshot) => RestoreRegionMemberships(snapshot);

        private void RestoreRegionMemberships(GCSnapshot snapshot)
        {
            // A region dropped before the handle reset may have been re-entered by a restore-time callback.
            DropUnlistedRegionMemberships(snapshot);
            // A callback that throws while one membership regenerates its tags does not leave the later ones unbound:
            // every restored instance keeps a region that removes it, then the first exception is rethrown.
            System.Runtime.ExceptionServices.ExceptionDispatchInfo first = null;
            foreach (var m in snapshot.Regions)
            {
                var serials = new List<long>();
                if (m.AppliedEffects != null)
                    foreach (var h in m.AppliedEffects)
                    {
                        long serial = _effects.SerialOfHandle(h);
                        if (serial != 0) serials.Add(serial);
                    }
                try { m.Region.RestoreMember(this, serials, _instanceId); }
                catch (Exception e) { first ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e); }
            }
            first?.Throw();
        }

        // §14.4 step 4 on a value probe: it holds the generated GrantedTags effect of each region its document lists,
        // as a member does, so its values are those of the restored member. The regions are not touched: they take no
        // occupant and track no instance of the probe, so nothing of it is left in them when it ends.
        private void GenerateRegionEffectsOnProbe(GCSnapshot snapshot)
        {
            foreach (var m in snapshot.Regions)
            {
                var effect = m.Region?.GrantedTagsEffect;
                if (effect != null) _effects.RestoreGenerated(effect, _instanceId, new List<long>());
            }
        }

        // ---- IUgasRuntime ----

        public float ResolveMagnitude(in MagnitudeDefinition magnitude, int level, IUgasRuntime source = null,
            System.Collections.Generic.IReadOnlyDictionary<string, float> setByCaller = null)
        {
            switch (magnitude.Type)
            {
                case MagnitudeType.ScalableFloat:
                {
                    // §9.4.2: Value × curve(CurveInput) when a Curve is named. A curve this controller cannot
                    // resolve (never registered, or refused by RegisterCurves) fails the application before any
                    // value is read (CanResolveCurves), so it never falls back to the flat Value; 0 is never used.
                    if (string.IsNullOrEmpty(magnitude.Curve)) return magnitude.Value;
                    if (!IsLevelCurveInput(magnitude.CurveInput) || !TryGetCurve(magnitude.Curve, out var curve)) return 0f;
                    // §9.4.2 / §9.9: x is always the EffectSpec.Level, never an Attribute that happens to be named Level.
                    return magnitude.Value * curve(level);
                }

                case MagnitudeType.AttributeBased:
                {
                    // Source-scaled magnitudes (§9.4.2) read the instigator; otherwise this controller.
                    float baseVal = (source != null && magnitude.Source == MagnitudeSource.Source)
                        ? source.GetCurrentValue(magnitude.BackingAttribute)
                        : (FindAttribute(magnitude.BackingAttribute)?.CurrentValue ?? 0f);
                    float coeff = magnitude.Coefficient == 0f ? 1f : magnitude.Coefficient;
                    return (baseVal + magnitude.PreMultiplyAdditive) * coeff + magnitude.PostMultiplyAdditive;
                }

                case MagnitudeType.SetByCaller:
                    // §9.4.2: a per-application value the caller passes at ApplyEffect time, keyed by DataTag.
                    // A missing key fails the application (§9.1 test 3) and the cost check (§8.3) before any
                    // value is read, so the 0 below is never used as a magnitude; Value is not a SetByCaller default.
                    return (setByCaller != null && !string.IsNullOrEmpty(magnitude.DataTag) &&
                            setByCaller.TryGetValue(magnitude.DataTag, out var byCaller))
                        ? byCaller
                        : 0f;

                case MagnitudeType.CustomCalculation:
                {
                    // §9.4.2: a named Modifier Magnitude Calculator (MMC) computes the value from source/target
                    // + level + SetByCaller. A modifier's is run once, at application, and the instance keeps the value
                    // (ActiveGameplayEffect.CustomMagnitudes). Unregistered → flat Value.
                    if (string.IsNullOrEmpty(magnitude.CalculatorClass) || _magnitudeCalcs == null ||
                        !_magnitudeCalcs.TryGetValue(magnitude.CalculatorClass, out var mmc) || mmc == null)
                        return magnitude.Value;
                    return mmc.Calculate(new MagnitudeCalculationContext { Source = source, Target = this, Level = level, SetByCaller = setByCaller });
                }

                default:
                    return magnitude.Value;
            }
        }

        /// <summary>
        /// Registers a named curve table (SPEC §9.4.2): a ScalableFloat magnitude whose <c>Curve</c> names
        /// this table resolves to <c>Value × curve(CurveInput)</c>. The curve data is content, so — like the
        /// §9.6 ExecutionCalculation — it is an adopter-supplied seam, not shipped by the runtime.
        /// </summary>
        public void RegisterCurve(string name, System.Func<float, float> curve)
        {
            if (string.IsNullOrEmpty(name) || curve == null) return;
            _curves ??= new Dictionary<string, System.Func<float, float>>();
            _curves[name] = curve;
        }

        /// <summary>
        /// Registers a curve data set (SPEC §9.4.2): every <see cref="CurveDefinition"/> that
        /// <see cref="CurveDefinition.Validate"/> accepts and whose Name is unique within <paramref name="dataSet"/>.
        /// A refused curve does not stop the rest from loading; it is reported (returned and logged as a warning)
        /// and its Name resolves nothing afterwards, so a magnitude that names it fails its application.
        /// </summary>
        /// <returns>One message per refused curve, empty when every curve was registered.</returns>
        public IReadOnlyList<string> RegisterCurves(IEnumerable<CurveDefinition> dataSet)
        {
            var refusals = new List<string>();
            if (dataSet == null) return refusals;
            var curves = new List<CurveDefinition>();
            foreach (var c in dataSet)
                if (c != null) curves.Add(c);
            var reasons = CurveDefinition.RefusalReasons(curves);
            _curves ??= new Dictionary<string, System.Func<float, float>>();
            for (int i = 0; i < curves.Count; i++)
            {
                var c = curves[i];
                string reason = reasons[i];
                if (reason != null)
                {
                    if (!string.IsNullOrEmpty(c.CurveName)) _curves.Remove(c.CurveName);
                    refusals.Add(reason);
                    Debug.LogWarning($"UGAS: refused a curve (§9.4.2): {reason}.");
                    continue;
                }
                var points = new List<CurvePoint>(c.Points);
                _curves[c.CurveName] = x => CurveDefinition.Evaluate(points, x);
            }
            return refusals;
        }

        private bool TryGetCurve(string name, out System.Func<float, float> curve)
        {
            curve = null;
            return _curves != null && _curves.TryGetValue(name, out curve) && curve != null;
        }

        /// <summary>
        /// §9.4.2: false when <paramref name="magnitude"/> names a curve this controller cannot resolve. A CurveInput
        /// other than Level (the only input §9.4.2 defines) is unresolved too, so the application fails.
        /// </summary>
        internal bool CanResolveCurve(in MagnitudeDefinition magnitude) =>
            magnitude.Type != MagnitudeType.ScalableFloat || string.IsNullOrEmpty(magnitude.Curve)
            || (IsLevelCurveInput(magnitude.CurveInput) && TryGetCurve(magnitude.Curve, out _));

        /// <summary>§9.4.2: <c>Level</c> (the default when empty) is the only curve input the spec defines.</summary>
        internal static bool IsLevelCurveInput(string curveInput) => string.IsNullOrEmpty(curveInput) || curveInput == "Level";

        /// <summary>
        /// Registers a Modifier Magnitude Calculator (MMC) by name (SPEC §9.4.2 CustomCalculation): a
        /// magnitude whose <c>CalculatorClass</c> names it resolves to <see cref="IMagnitudeCalculation.Calculate"/>.
        /// Like the §9.6 ExecutionCalculation, the MMC is adopter-supplied and not shipped by the runtime.
        /// </summary>
        public void RegisterMagnitudeCalculation(string name, IMagnitudeCalculation calculation)
        {
            if (string.IsNullOrEmpty(name) || calculation == null) return;
            _magnitudeCalcs ??= new Dictionary<string, IMagnitudeCalculation>();
            _magnitudeCalcs[name] = calculation;
        }

        public void AddToBaseValue(string attributeName, float delta)
        {
            var attr = FindAttribute(attributeName);
            if (attr != null) { ClampBase(attr); attr.BaseValue += delta; ClampBase(attr); BaseWritten(); }
        }

        public void SetBaseValue(string attributeName, float value)
        {
            var attr = FindAttribute(attributeName);
            if (attr != null) { attr.BaseValue = value; ClampBase(attr); BaseWritten(); }
        }

        public void MultiplyBaseValue(string attributeName, float magnitude)
        {
            var attr = FindAttribute(attributeName);
            if (attr != null) { ClampBase(attr); attr.BaseValue *= magnitude; ClampBase(attr); BaseWritten(); }
        }

        // §5.2, §9.5 rule 2: one execution's one Base Value write. Each attribute it writes is re-clamped to its current
        // bounds once before its first operation; the operations follow in order with no clamp between two of them; then
        // each written attribute is clamped once. An operation on an Attribute this GC does not register is skipped (§9.1).
        internal void WriteBaseValues(List<(string Attribute, ModifierOp Operation, float Magnitude)> ops)
        {
            if (ops == null || ops.Count == 0) return;
            var written = new List<RuntimeAttribute>(ops.Count);
            for (int i = 0; i < ops.Count; i++)
            {
                var attr = FindAttribute(ops[i].Attribute);
                if (attr == null) continue;
                if (!written.Contains(attr)) { ClampBase(attr); written.Add(attr); }
                float m = ops[i].Magnitude;
                switch (ops[i].Operation)
                {
                    case ModifierOp.Add:
                    case ModifierOp.AddPost: attr.BaseValue += m; break;
                    case ModifierOp.Override: attr.BaseValue = m; break;
                    case ModifierOp.Multiply: attr.BaseValue *= m; break;
                }
            }
            for (int i = 0; i < written.Count; i++) ClampBase(written[i]);
        }

        // A destroyed GC, or one whose cleanup is under way, holds no tag (§4.3).
        public void GrantTag(string tag) { EnsureInitialized(); if (_closed) return; _ownedTags.AddTag(tag); }
        public void RemoveGrantedTag(string tag) { EnsureInitialized(); _ownedTags.RemoveTag(tag); }

        /// <summary>
        /// Recomputes every attribute's current value through the §5 kernel from the active-effect
        /// modifiers. Allocation-free: modifiers for each attribute are gathered into a reused buffer
        /// and aggregated via <see cref="AttributeKernel"/>.
        /// </summary>
        public void RecalculateAttributes() => Recalculate(forceNotify: false);

        // Set by a direct Base Value write (SetBaseValue, AddToBaseValue, MultiplyBaseValue); cleared by every
        // recalculation. The rule (#387): a write made outside an effect execution and outside any recalculation
        // recalculates at once, so the host reads the new Current Value straight away. A write made inside one (a
        // calculator or a callback during an execution, a magnitude calculation during a recalculation) only sets the
        // flag and waits for the recalculation that execution or tick runs, as before, so nothing recalculates
        // re-entrantly and a calculator reads the values it always read.
        private bool _baseChanged;
        internal static int s_executionDepth;
        private static int s_recalcDepth;

        private void BaseWritten()
        {
            _baseChanged = true;
            if (s_executionDepth == 0 && s_recalcDepth == 0) Recalculate(forceNotify: false);
        }

        // Runs the recalculation a direct Base Value write left for later, so a capture records the Current Values the
        // next tick would show (#385). The same recalculation the tick would run: it fires no event or cue.
        internal void RecalculateIfBaseChanged()
        {
            if (_baseChanged) Recalculate(forceNotify: false);
        }

        private void Recalculate(bool forceNotify)
        {
            s_recalcDepth++;
            try { RecalculateCore(forceNotify); }
            finally { s_recalcDepth--; }
        }

        private void RecalculateCore(bool forceNotify)
        {
            EnsureInitialized();
            // Intern every channel referenced by active effects up front, so the scratch buffer is
            // sized to cover all channel ids before aggregation (a channel id >= scratch length would
            // otherwise be misread by the kernel as an implicit singleton channel).
            PreInternChannels();
            EnsureChannelScratch();
            _baseChanged = false;
            var resolveRef = (Func<string, float?>)ResolveAttributeRef;

            // AttributeBased magnitudes (§9.4.2) and attribute-reference clamp bounds (§5.4) read OTHER
            // attributes' current values, so a single forward pass is order-dependent: a value derived from
            // an attribute declared later would read a stale current. Iterate the whole recompute to a fixed
            // point — repeat until no current value changes — so derived attributes resolve regardless of
            // declaration order. Capped to bound cyclic dependencies (best-effort: the last pass wins).
            const int MaxPasses = 8;
            const float Eps = 1e-5f;
            bool changed = true;
            bool anyChanged = false; // any Current Value moved, by any amount
            for (int pass = 0; pass < MaxPasses && changed; pass++)
            {
                changed = false;
                foreach (var set in _sets.Values)
                {
                    foreach (var attr in set.Attributes)
                    {
                        int count = GatherModifiers(attr.Name);
                        RuntimeAttributeSet.ResolveClamp(attr.Definition, resolveRef,
                            out bool hasMin, out float min, out bool hasMax, out float max);

                        float next = AttributeKernel.Aggregate(
                            attr.BaseValue,
                            new ReadOnlySpan<ModifierSample>(_modBuffer, 0, count),
                            new Span<float>(_channelScratch),
                            hasMin, min, hasMax, max);

                        // Eps only decides when the passes have converged. Any change at all is reported
                        // to the controllers that read this one live, however small (§9.4.2).
                        if (Mathf.Abs(next - attr.CurrentValue) > Eps) changed = true;
                        if (next != attr.CurrentValue) anyChanged = true;
                        attr.CurrentValue = next;
                    }
                }
            }

            SyncLiveSources();
            if (anyChanged || forceNotify) NotifyLiveDependents();
        }

        // ---- Live AttributeBased magnitudes across controllers (§9.4.2) ----

        // Controllers whose active effects hold a live magnitude backed by one of this controller's attributes.
        private readonly HashSet<UgasController> _liveDependents = new HashSet<UgasController>();
        // Source controllers this controller is subscribed to, and a scratch set for the next subscription.
        private HashSet<UgasController> _liveSources = new HashSet<UgasController>();
        private HashSet<UgasController> _liveSourcesNext = new HashSet<UgasController>();
        // §14.3.2: controllers holding an instance (active or queued) with a late Source read of this one, whatever
        // its modifier operation, and the sources this controller holds such instances of. A destroyed source tells
        // each of them, so they keep the values they read for a later capture.
        private readonly HashSet<UgasController> _lateReaders = new HashSet<UgasController>();
        private HashSet<UgasController> _lateSources = new HashSet<UgasController>();
        private HashSet<UgasController> _lateSourcesNext = new HashSet<UgasController>();
        private readonly List<UgasController> _notifyScratch = new List<UgasController>();

        // Propagation of live changes across controllers (§9.4.2) runs as one worklist, not as nested
        // recalculations, so a long chain of controllers has no depth limit. One drain is a wave: every
        // controller a change reaches is queued once at a time and recalculated in FIFO order, and the ones
        // it changes queue their own dependents.
        //
        // Live dependencies MUST NOT form a cycle (§9.4.2). Without one, a wave settles within as many rounds
        // as the longest dependency path, which is at most the number of attributes the wave touches, so no
        // controller is recalculated more often than that. A controller that is, is on a cycle: the wave
        // stops there, logs an error naming it, and leaves every value at its last computed pass (the same
        // best-effort result the in-controller pass cap gives a cycle within one controller).
        private static readonly Queue<UgasController> s_liveQueue = new Queue<UgasController>();
        private static readonly HashSet<UgasController> s_liveQueued = new HashSet<UgasController>();
        private static readonly Dictionary<UgasController, int> s_liveVisits = new Dictionary<UgasController, int>();
        private static int s_liveWaveAttributes;
        private static bool s_liveDraining;

        // Subscribes to every source GC a live AttributeBased magnitude of a Current-Value modifier (any
        // modifier of a non-periodic effect, or a periodic effect's Multiply) reads from, and unsubscribes
        // from the ones no effect reads any more. Every change of the active
        // set ends in RecalculateAttributes, so this is the one place the subscriptions follow it.
        private void SyncLiveSources()
        {
            _liveSourcesNext.Clear();
            if (!_destroyed)
            {
                var active = _effects.ActiveEffects;
                for (int e = 0; e < active.Count; e++)
                {
                    var rec = active[e];
                    if (!(rec.Source is UgasController src) || src == this || src._liveReleased) continue;
                    bool periodic = rec.IsPeriodic;
                    var mods = rec.Definition.Modifiers;
                    for (int m = 0; m < mods.Count; m++)
                    {
                        if (!IsHeldAsCurrentValue(mods[m].Operation, periodic)) continue;
                        var mag = mods[m].Magnitude;
                        if (mag.Type == MagnitudeType.AttributeBased && mag.Source == MagnitudeSource.Source
                            && !rec.TryGetCaptured(m, out _) && !(rec.PendingCapture && mag.Snapshot))
                        {
                            _liveSourcesNext.Add(src);
                            break;
                        }
                    }
                }
            }
            foreach (var src in _liveSources) if (!_liveSourcesNext.Contains(src)) src._liveDependents.Remove(this);
            foreach (var src in _liveSourcesNext) src._liveDependents.Add(this);
            (_liveSources, _liveSourcesNext) = (_liveSourcesNext, _liveSources);
            _liveSourcesNext.Clear(); // drop references to former sources so they are not kept reachable

            _lateSourcesNext.Clear();
            if (!_destroyed)
            {
                AddLateSources(_effects.ActiveEffects);
                AddLateSources(_effects.QueuedEffects);
            }
            foreach (var src in _lateSources) if (!_lateSourcesNext.Contains(src)) src._lateReaders.Remove(this);
            foreach (var src in _lateSourcesNext) src._lateReaders.Add(this);
            (_lateSources, _lateSourcesNext) = (_lateSourcesNext, _lateSources);
            _lateSourcesNext.Clear();
        }

        private void AddLateSources(IReadOnlyList<ActiveGameplayEffect> instances)
        {
            for (int e = 0; e < instances.Count; e++)
            {
                var rec = instances[e];
                if (!(rec.Source is UgasController src) || src == this || src._liveReleased) continue;
                if (!_lateSourcesNext.Contains(src) && HasLateSourceReads(rec.Definition, this)) _lateSourcesNext.Add(src);
            }
        }

        // A Current Value of this controller changed: every controller whose live magnitudes read it recalculates.
        private void NotifyLiveDependents()
        {
            if (_liveDependents.Count == 0) return;
            foreach (var d in _liveDependents)
                if (d != null && !d._destroyed && s_liveQueued.Add(d)) s_liveQueue.Enqueue(d);
            if (s_liveDraining) return; // the running wave picks them up
            s_liveDraining = true;
            UgasController cycle = null;
            try
            {
                while (s_liveQueue.Count > 0)
                {
                    var d = s_liveQueue.Dequeue();
                    s_liveQueued.Remove(d);
                    if (d == null || d._destroyed) continue;
                    s_liveVisits.TryGetValue(d, out int visits);
                    if (visits == 0) s_liveWaveAttributes += d.AttributeCount() + 1;
                    if (visits >= s_liveWaveAttributes) { cycle = d; break; }
                    s_liveVisits[d] = visits + 1;
                    d.RecalculateAttributes();
                }
            }
            finally
            {
                s_liveQueue.Clear();
                s_liveQueued.Clear();
                s_liveVisits.Clear();
                s_liveWaveAttributes = 0;
                s_liveDraining = false;
            }
            if (cycle != null)
                Debug.LogError($"UGAS: live AttributeBased magnitudes form a cycle through '{cycle.name}' (§9.4.2 forbids it); "
                    + "propagation stopped and the values of the last pass are kept.", cycle);
        }

        // ---- Dependency-cycle check at application (§9.1 test 4, §9.4.2) ----

        // A live dependency: the modified Attribute of one GC reads the backing Attribute of another (or the same).
        private readonly struct DependencyEdge
        {
            public readonly UgasController From, To;
            public readonly string FromAttribute, ToAttribute;
            public DependencyEdge(UgasController from, string fromAttribute, UgasController to, string toAttribute)
            { From = from; FromAttribute = fromAttribute; To = to; ToAttribute = toAttribute; }
        }

        private static readonly List<DependencyEdge> s_cycleAdded = new List<DependencyEdge>();
        private static readonly Stack<(UgasController, string)> s_cycleStack = new Stack<(UgasController, string)>();
        private static readonly HashSet<(UgasController, string)> s_cycleVisited = new HashSet<(UgasController, string)>();

        // §9.2: "A durational effect that declares a Period (§9.3) is the exception to 'Base Value unchanged':
        // its Add, AddPost and Override modifiers are not held as Current-Value modifiers. Each periodic
        // execution writes them to the Base Value [...]. Its Multiply modifiers, if any, are never executed:
        // they stay ordinary Current-Value modifiers for as long as the effect is active (§5.2)."
        // §9.3 rule "Operations" says the same, and §9.4.2 makes a live magnitude on such a Multiply a
        // dependency like any other. So a periodic effect holds only its Multiply modifiers.
        internal static bool IsHeldAsCurrentValue(ModifierOp op, bool periodic) =>
            !periodic || op == ModifierOp.Multiply;

        // §9.4.2: a magnitude is live (a dependency) when it is AttributeBased, not Snapshot, and held as a
        // Current-Value modifier: any modifier of a durational, non-periodic effect, or a Multiply of a periodic
        // one. The Add, AddPost and Override modifiers a periodic execution writes read their backing once.
        private static bool IsLiveCandidate(in ModifierDefinition mod, bool periodic) =>
            mod.Magnitude.Type == MagnitudeType.AttributeBased && !mod.Magnitude.Snapshot
            && IsHeldAsCurrentValue(mod.Operation, periodic);

        // A curve reads only x, the EffectSpec.Level fixed per application, so it adds no edge. A CustomCalculation
        // (MMC) may read any Attribute; those reads are opaque to the runtime, so it adds none either (the recompute
        // pass cap still bounds it).

        // The GC a live magnitude held by `owner` reads: the instigator for Source (the target without one),
        // otherwise `owner`. Null when the value is frozen (a destroyed source) or cannot be followed.
        private static UgasController LiveBackingController(in MagnitudeDefinition mag, IUgasRuntime source, UgasController owner)
        {
            if (mag.Source != MagnitudeSource.Source || source == null) return owner;
            if (!(source is UgasController src) || src._destroyed || src._liveReleased) return null;
            return src;
        }

        /// <summary>
        /// §9.1 test 4 / §9.4.2: true when applying <paramref name="effect"/> from <paramref name="source"/> to this
        /// controller would close a dependency cycle through the live magnitudes and attribute-referenced bounds
        /// that stand already, on this and every GC they link to (queued RunInSequence instances included). For
        /// a RunInMerge re-application, <paramref name="replacing"/> is the instance it would merge into: its
        /// current dependencies are replaced by those it would have after the merge.
        /// </summary>
        internal bool WouldCloseDependencyCycle(GameplayEffectDefinition effect, IUgasRuntime source, ActiveGameplayEffect replacing)
        {
            if (effect == null || effect.DurationPolicy == DurationPolicy.Instant) return false;
            var added = s_cycleAdded;
            added.Clear();
            try
            {
                bool periodic = effect.IsPeriodic;
                var mods = effect.Modifiers;
                for (int m = 0; m < mods.Count; m++)
                {
                    var mod = mods[m];
                    if (FindAttribute(mod.Attribute) == null) continue;
                    if (!IsLiveCandidate(mod, periodic)) continue;
                    var to = LiveBackingController(mod.Magnitude, source, this);
                    if (to != null) added.Add(new DependencyEdge(this, mod.Attribute, to, mod.Magnitude.BackingAttribute));
                }
                for (int i = 0; i < added.Count; i++)
                    if (Reaches(added[i].To, added[i].ToAttribute, this, added[i].FromAttribute, replacing)) return true;
                return false;
            }
            finally { added.Clear(); }
        }

        // Depth-first search along live dependencies (and the candidate edges in s_cycleAdded) from one
        // Attribute to another. A cycle by itself (start == goal) is found at once.
        private static bool Reaches(UgasController start, string startAttribute, UgasController goal, string goalAttribute,
            ActiveGameplayEffect replacing)
        {
            var stack = s_cycleStack;
            var visited = s_cycleVisited;
            stack.Clear();
            visited.Clear();
            try
            {
                stack.Push((start, startAttribute));
                visited.Add((start, startAttribute));
                while (stack.Count > 0)
                {
                    var (c, a) = stack.Pop();
                    if (c == goal && a == goalAttribute) return true;

                    void Follow(UgasController to, string toAttribute)
                    {
                        if (to != null && !string.IsNullOrEmpty(toAttribute) && visited.Add((to, toAttribute)))
                            stack.Push((to, toAttribute));
                    }

                    var added = s_cycleAdded;
                    for (int i = 0; i < added.Count; i++)
                        if (added[i].From == c && added[i].FromAttribute == a) Follow(added[i].To, added[i].ToAttribute);

                    // An Attribute the GC does not register is never modified (§9.1: the Modifier is skipped).
                    var attr = c.FindAttribute(a);
                    if (attr == null) continue;
                    // §5.4: an attribute-referenced bound reads another Attribute of the same GC.
                    var def = attr.Definition;
                    if (def.Min.Enabled && def.Min.IsReference) Follow(c, def.Min.AttributeReference);
                    if (def.Max.Enabled && def.Max.IsReference) Follow(c, def.Max.AttributeReference);

                    if (c._destroyed || c._effects == null) continue;
                    // A restore replaces every record of the GC it restores into: only the candidate edges stand there.
                    if (c == s_cycleRestoring) continue;
                    FollowRecords(c, a, c._effects.ActiveEffects, replacing, Follow);
                    // §9.4.2: a queued instance's live magnitudes stand from the moment it is queued.
                    FollowRecords(c, a, c._effects.QueuedEffects, replacing, Follow);
                }
                return false;
            }
            finally
            {
                stack.Clear();
                visited.Clear();
            }
        }

        // The GC whose records a restore replaces while ValidateDependencyCycle runs; null otherwise.
        private static UgasController s_cycleRestoring;

        // §14.4, §14.4.1: the live magnitudes of the restored running and waiting instances, with the bounds and the
        // live dependencies of the rest of the world, must form no cycle (§9.4.2). The world is checked as it would be
        // after the restore: this GC's records replaced by the snapshot's, the other GCs as they stand, transitively.
        // In a world load each instance is restored in turn into the staged world, so the last restore of a cycle's
        // members finds it and the load is refused before it commits. Checked before anything changes.
        private void ValidateDependencyCycle(GCSnapshot snapshot)
        {
            var added = s_cycleAdded;
            added.Clear();
            try
            {
                foreach (var r in snapshot.ActiveEffects)
                {
                    var e = r.Effect;
                    if (e == null || e.DurationPolicy == DurationPolicy.Instant) continue;
                    bool periodic = e.IsPeriodic;
                    var source = RestoredSource(r);
                    var mods = e.Modifiers;
                    for (int m = 0; m < mods.Count; m++)
                    {
                        var mod = mods[m];
                        if (FindAttribute(mod.Attribute) == null || !IsLiveCandidate(mod, periodic)) continue;
                        // A magnitude frozen when its source was destroyed is no longer a dependency.
                        if (r.CapturedMagnitudes != null && m < r.CapturedMagnitudes.Length && !float.IsNaN(r.CapturedMagnitudes[m])) continue;
                        var to = LiveBackingController(mod.Magnitude, source, this);
                        if (to != null) added.Add(new DependencyEdge(this, mod.Attribute, to, mod.Magnitude.BackingAttribute));
                    }
                }
                s_cycleRestoring = this;
                for (int i = 0; i < added.Count; i++)
                    if (Reaches(added[i].To, added[i].ToAttribute, this, added[i].FromAttribute, null))
                        throw new SnapshotRefusedException("dependency-cycle",
                            $"Snapshot's live magnitudes form a dependency cycle through '{name}.{added[i].FromAttribute}' (§9.4.2, §14.4.1).");
            }
            finally
            {
                s_cycleRestoring = null;
                added.Clear();
            }
        }

        private static void FollowRecords(UgasController owner, string attribute, IReadOnlyList<ActiveGameplayEffect> records,
            ActiveGameplayEffect replacing, Action<UgasController, string> follow)
        {
            for (int e = 0; e < records.Count; e++)
            {
                var rec = records[e];
                if (rec == replacing || rec.Definition == null) continue;
                bool periodic = rec.IsPeriodic;
                var mods = rec.Definition.Modifiers;
                for (int m = 0; m < mods.Count; m++)
                {
                    var mod = mods[m];
                    if (mod.Attribute != attribute) continue;
                    if (!IsLiveCandidate(mod, periodic)) continue;
                    // A value frozen when its source was destroyed is no longer a dependency.
                    if (rec.TryGetCaptured(m, out _)) continue;
                    follow(LiveBackingController(mod.Magnitude, rec.Source, owner), mod.Magnitude.BackingAttribute);
                }
            }
        }

        private int AttributeCount()
        {
            int count = 0;
            foreach (var set in _sets.Values) foreach (var _ in set.Attributes) count++;
            return count;
        }

        // §9.4.2: "If the source GC is destroyed, the last value is kept." Each dependent captures the
        // current value of every live magnitude this controller backs, then drops its subscription.
        private void ReleaseLiveDependents()
        {
            _liveReleased = true;
            foreach (var src in _liveSources) src._liveDependents.Remove(this);
            _liveSources.Clear();
            foreach (var src in _lateSources) src._lateReaders.Remove(this);
            _lateSources.Clear();
            if (_liveDependents.Count == 0 && _lateReaders.Count == 0) return;
            _notifyScratch.Clear();
            _notifyScratch.AddRange(_liveDependents);
            foreach (var r in _lateReaders) if (!_liveDependents.Contains(r)) _notifyScratch.Add(r);
            for (int i = 0; i < _notifyScratch.Count; i++) _notifyScratch[i].FreezeLiveMagnitudesFrom(this);
            _notifyScratch.Clear();
            _liveDependents.Clear();
            _lateReaders.Clear();
        }

        private void FreezeLiveMagnitudesFrom(UgasController source)
        {
            if (_effects == null) return;
            var active = _effects.ActiveEffects;
            for (int e = 0; e < active.Count; e++)
            {
                var rec = active[e];
                if (!ReferenceEquals(rec.Source, source)) continue;
                bool periodic = rec.IsPeriodic;
                var mods = rec.Definition.Modifiers;
                for (int m = 0; m < mods.Count; m++)
                {
                    if (!IsHeldAsCurrentValue(mods[m].Operation, periodic)) continue;
                    var mag = mods[m].Magnitude;
                    if (mag.Type != MagnitudeType.AttributeBased || mag.Source != MagnitudeSource.Source
                        || rec.TryGetCaptured(m, out _)) continue;
                    rec.Capture(m, mods.Count, ResolveMagnitude(mag, rec.Level, rec.Source, rec.SetByCaller));
                }
            }
            // §14.3.2: keep the values the instances read of the source, so a later capture still writes them.
            for (int e = 0; e < active.Count; e++)
                if (ReferenceEquals(active[e].Source, source)) active[e].KeptSourceValues = ReadLateSourceValues(active[e].Definition, source);
            var queued = _effects.QueuedEffects;
            for (int e = 0; e < queued.Count; e++)
                if (ReferenceEquals(queued[e].Source, source)) queued[e].KeptSourceValues = ReadLateSourceValues(queued[e].Definition, source);
            _liveSources.Remove(source);
            _lateSources.Remove(source);
        }

        // ---- Kept source values (§14.3.2) ----

        /// <summary>
        /// §14.3.2: the Attributes <paramref name="effect"/> reads from its instigator by a late <c>Source</c> read
        /// (§9.4.2): a live (non-Snapshot) <c>Source</c> magnitude on a modifier held as a Current-Value modifier, any
        /// <c>Source</c> magnitude of a modifier a periodic execution writes, evaluated at each execution, and each
        /// <c>Source</c> capture with <c>CaptureTime: OnExecution</c> of its Execution Calculation (§9.5), as
        /// <paramref name="target"/> (the GC the effect is applied to) resolves it. Without a target, only the magnitudes.
        /// </summary>
        internal static List<string> LateSourceReads(GameplayEffectDefinition effect, UgasController target = null)
        {
            var reads = new List<string>();
            if (effect == null) return reads;
            bool periodic = effect.IsPeriodic;
            var mods = effect.Modifiers;
            for (int i = 0; i < mods.Count; i++)
            {
                var mag = mods[i].Magnitude;
                if (mag.Type != MagnitudeType.AttributeBased || mag.Source != MagnitudeSource.Source) continue;
                if (IsHeldAsCurrentValue(mods[i].Operation, periodic) && mag.Snapshot) continue;
                if (!string.IsNullOrEmpty(mag.BackingAttribute) && !reads.Contains(mag.BackingAttribute)) reads.Add(mag.BackingAttribute);
            }
            var captures = OnExecutionSourceCaptures(effect, target);
            if (captures != null)
                for (int i = 0; i < captures.Count; i++)
                    if (captures[i].CaptureTime == CaptureTime.OnExecution && !string.IsNullOrEmpty(captures[i].Attribute)
                        && !reads.Contains(captures[i].Attribute))
                        reads.Add(captures[i].Attribute);
            return reads;
        }

        // The source captures of the Execution Calculation `target` resolves for `effect`; null when there is none.
        private static IReadOnlyList<AttributeCapture> OnExecutionSourceCaptures(GameplayEffectDefinition effect, UgasController target)
        {
            if (target is null || effect == null || !effect.HasExecution) return null;
            return target.ResolveExecution(effect.ExecutionClass)?.SourceCaptureDefinitions;
        }

        // Whether LateSourceReads(effect) is non-empty, without allocating.
        private static bool HasLateSourceReads(GameplayEffectDefinition effect, UgasController target)
        {
            if (effect == null) return false;
            var captures = OnExecutionSourceCaptures(effect, target);
            if (captures != null)
                for (int i = 0; i < captures.Count; i++)
                    if (captures[i].CaptureTime == CaptureTime.OnExecution && !string.IsNullOrEmpty(captures[i].Attribute)) return true;
            bool periodic = effect.IsPeriodic;
            var mods = effect.Modifiers;
            for (int i = 0; i < mods.Count; i++)
            {
                var mag = mods[i].Magnitude;
                if (mag.Type != MagnitudeType.AttributeBased || mag.Source != MagnitudeSource.Source) continue;
                if (IsHeldAsCurrentValue(mods[i].Operation, periodic) && mag.Snapshot) continue;
                if (!string.IsNullOrEmpty(mag.BackingAttribute)) return true;
            }
            return false;
        }

        // The current values of the late Source reads of `effect` on `source`; null when the effect makes none.
        private Dictionary<string, float> ReadLateSourceValues(GameplayEffectDefinition effect, IUgasRuntime source)
        {
            var reads = LateSourceReads(effect, this);
            if (reads.Count == 0) return null;
            var values = new Dictionary<string, float>(reads.Count, StringComparer.Ordinal);
            foreach (var attr in reads) values[attr] = source.GetCurrentValue(attr);
            return values;
        }

        /// <summary>Whether this controller still exists: not destroyed (§4.3).</summary>
        internal bool Exists => this != null && !_destroyed;

        // §14.3.2 at capture: whether the instance's instigator is another GC, and the values it reads of it — live
        // from an instigator that exists, kept otherwise.
        private bool CaptureProvenance(ActiveGameplayEffect a, out IReadOnlyDictionary<string, float> lastValues)
        {
            lastValues = null;
            if (a.Source is KeptSourceValues kept)
            {
                lastValues = Restrict(a.Definition, kept.Values);
                return true;
            }
            if (!(a.Source is UgasController other) || ReferenceEquals(other, this)) return false;
            if (other.Exists) lastValues = ReadLateSourceValues(a.Definition, other);
            // An instigator already destroyed when it applied was never tracked: use the values it had then.
            else lastValues = a.KeptSourceValues != null ? Restrict(a.Definition, a.KeptSourceValues) : other.ValuesAtDestroy(a.Definition, this);
            return true;
        }

        private IReadOnlyDictionary<string, float> Restrict(GameplayEffectDefinition effect, IReadOnlyDictionary<string, float> values)
        {
            var reads = LateSourceReads(effect, this);
            if (reads.Count == 0) return null;
            var kept = new Dictionary<string, float>(reads.Count, StringComparer.Ordinal);
            foreach (var attr in reads) if (values.TryGetValue(attr, out var v)) kept[attr] = v;
            return kept;
        }

        /// <summary>
        /// The check of §14.4.1 that needs only the document and the game data, as an offline advance makes it (§14.5):
        /// every rule a load checks except those that need the GC restored into (its identity, the sets and attributes it
        /// registers, a Base Value for each of them, the regions of its world) and except <c>value-mismatch</c> and
        /// <c>dependency-cycle</c>, which need a restored world. A region that is not resolved is refused only when
        /// <paramref name="regionsResolved"/> is true (a world save, which names its scene). The window of §14.3.3 is
        /// checked on <paramref name="clock"/>, where the gap starts: 0 for a lone snapshot, Time for a world save.
        /// </summary>
        /// <exception cref="SnapshotRefusedException">The document is refused with its §14.4.1 reason.</exception>
        internal static void CheckDocument(GCSnapshot snapshot, bool regionsResolved, double clock = 0.0)
        {
            if (snapshot.Version > GCSnapshot.CurrentVersion || snapshot.Version < 1)
                throw new SnapshotRefusedException("unsupported-version", $"Snapshot version {snapshot.Version} is not supported (this runtime reads 1 to {GCSnapshot.CurrentVersion}).");
            var effectHandles = PlanEffectHandles(snapshot, out _);
            ValidateRecordOrder(snapshot);
            ValidateQueues(snapshot, effectHandles);
            ValidateGrantRefusals(snapshot);
            ValidateGrantHandles(snapshot);
            ValidateEffectHandles(snapshot);
            ValidateHandleCapacity(snapshot, null);
            foreach (var r in snapshot.ActiveEffects)
                if (r.Effect == null)
                    throw new SnapshotRefusedException("unknown-reference", "Snapshot record names an effect the data does not have (§14.4.1).");
            ValidateRecordContent(snapshot);
            ValidateCustomMagnitudes(snapshot, null);
            ValidateSourceLastValues(snapshot, null);
            ValidateClockWindow(snapshot, clock);
            if (snapshot.Regions.Count == 0) return;
            var handles = new HashSet<int>(effectHandles);
            var seen = new HashSet<string>();
            foreach (var m in snapshot.Regions)
            {
                if (m.Region == null)
                {
                    if (regionsResolved)
                        throw new SnapshotRefusedException("unknown-reference", "Snapshot names a region that is not a region of the scene (§14.4.1).");
                }
                else if (!seen.Add(m.Region.Name))
                    throw new SnapshotRefusedException("malformed", $"Snapshot lists region '{m.Region.Name}' twice (§14.4.1).");
                if (m.AppliedEffects == null) continue;
                foreach (var h in m.AppliedEffects)
                    if (!handles.Contains(h))
                        throw new SnapshotRefusedException("malformed", $"Snapshot region names effect handle {h}, which no record has (§14.4.1).");
            }
        }

        // §14.3, §14.3.5, §14.4.1 (malformed): the running records come before the waiting ones; a waiting record has no
        // period progress and no ActivationOrder; the running records carry an ActivationOrder all or none, ascending.
        private static void ValidateRecordOrder(GCSnapshot snapshot)
        {
            bool sawWaiting = false;
            int ranked = 0, running = 0;
            long? lastOrder = null;
            foreach (var r in snapshot.ActiveEffects)
            {
                bool waiting = r.ExecutionPolicyState.HasValue && r.ExecutionPolicyState.Value.QueueIndex > 0;
                if (waiting)
                {
                    sawWaiting = true;
                    if (r.ActivationOrder != null)
                        throw new SnapshotRefusedException("malformed", "Snapshot waiting record carries an ActivationOrder (§14.3.5, §14.4.1).");
                    if (r.PeriodElapsed != 0 || r.ExecutionCount != 0)
                        throw new SnapshotRefusedException("malformed", "Snapshot waiting record has period progress (§14.3.4, §14.4.1).");
                    continue;
                }
                if (sawWaiting)
                    throw new SnapshotRefusedException("malformed", "Snapshot lists a running record after a waiting one (§14.3, §14.4.1).");
                running++;
                if (r.ActivationOrder is long order)
                {
                    ranked++;
                    if (lastOrder.HasValue && order <= lastOrder.Value)
                        throw new SnapshotRefusedException("malformed", "Snapshot ActivationOrder values repeat or do not ascend along its running records (§14.3.5, §14.4.1).");
                    lastOrder = order;
                }
            }
            if (ranked != 0 && ranked != running)
                throw new SnapshotRefusedException("malformed", "Snapshot carries an ActivationOrder on some but not all of its running records (§14.3.5, §14.4.1).");
        }

        // §8.3, §14.4.1 (content-mismatch): a saved grant that GrantRefusal would refuse refuses the whole load,
        // whether a GrantedAbilities entry or the grant a running record's effect makes. Checked before anything changes.
        private static void ValidateGrantRefusals(GCSnapshot snapshot)
        {
            foreach (var g in snapshot.GrantedAbilities)
            {
                if (g.Ability == null) continue;
                string why = GrantRefusal(g.Ability);
                if (why != null)
                    throw new SnapshotRefusedException("content-mismatch",
                        $"Snapshot grants '{g.Ability.AbilityName}', which may not be granted: {why} (§8.3, §14.4.1).");
            }
            foreach (var r in snapshot.ActiveEffects)
            {
                if (r.Effect == null || (r.ExecutionPolicyState.HasValue && r.ExecutionPolicyState.Value.QueueIndex > 0)) continue;
                foreach (var e in r.Effect.GrantedAbilities)
                {
                    if (e.Ability == null) continue;
                    string why = GrantRefusal(e.Ability);
                    if (why != null)
                        throw new SnapshotRefusedException("content-mismatch",
                            $"Snapshot record of '{r.Effect.EffectName}' grants '{e.Ability.AbilityName}', which may not be granted: {why} (§8.3, §14.4.1).");
                }
            }
        }

        // §14.4.1 (content-mismatch): a record agrees with the definition it names.
        private static void ValidateRecordContent(GCSnapshot snapshot)
        {
            // §14.3.6, §14.4.1: the controller stream is of a profile this runtime implements, with an odd increment.
            if (snapshot.Stream is StreamState controllerStream) ValidateStream(controllerStream, "the snapshot's Stream");
            foreach (var r in snapshot.ActiveEffects)
            {
                var e = r.Effect;
                if (e == null) continue;
                // A record carries Stream exactly when its effect has an execution (§14.3.6).
                // Says it has one and holds none: refused, else a replacement seed would be drawn silently.
                if (r.HasStream == true && !r.Stream.HasValue)
                    throw new SnapshotRefusedException("content-mismatch", $"Snapshot record of '{e.EffectName}' says it has a Stream and holds none (§14.3.6, §14.4.1).");
                if (r.Stream.HasValue && !e.HasExecution)
                    throw new SnapshotRefusedException("content-mismatch", $"Snapshot record of '{e.EffectName}' has a Stream; its effect has no execution (§14.3.6, §14.4.1).");
                if (!r.Stream.HasValue && r.HasStream == false && e.HasExecution)
                    throw new SnapshotRefusedException("content-mismatch", $"Snapshot record of '{e.EffectName}' has no Stream; its effect has an execution (§14.3.6, §14.4.1).");
                if (r.Stream is StreamState recordStream) ValidateStream(recordStream, $"the Stream of the record of '{e.EffectName}'");
            }
            var merged = new HashSet<GameplayEffectDefinition>();
            foreach (var r in snapshot.ActiveEffects)
            {
                var e = r.Effect;
                if (e == null) continue;
                if (e.DurationPolicy == DurationPolicy.Instant || (e.DurationPolicy == DurationPolicy.HasDuration) != r.HasDuration)
                    throw new SnapshotRefusedException("content-mismatch", $"Snapshot record of '{e.EffectName}' has another DurationPolicy than its effect (§14.4.1).");
                // §14.3.3: a PeriodicState only on a record of a periodic effect, and on every running one (a waiting
                // record has no period progress). Null: a record built in code, which does not say.
                bool waiting = r.ExecutionPolicyState.HasValue && r.ExecutionPolicyState.Value.QueueIndex > 0;
                if (r.HasPeriodicState == true && !e.IsPeriodic)
                    throw new SnapshotRefusedException("content-mismatch", $"Snapshot record of '{e.EffectName}' has a PeriodicState; its effect has no Period (§14.3.3, §14.4.1).");
                if (r.HasPeriodicState == false && e.IsPeriodic && !waiting)
                    throw new SnapshotRefusedException("content-mismatch", $"Snapshot record of periodic effect '{e.EffectName}' has no PeriodicState (§14.3.3, §14.4.1).");
                if (e.IsPeriodic && !(r.PeriodElapsed >= 0 && r.PeriodElapsed < e.Period.Period))
                    throw new SnapshotRefusedException("content-mismatch", $"Snapshot record of '{e.EffectName}' has a PeriodElapsed that is not below its Period (§14.4.1).");
                if (e.ExecutionPolicy == ExecutionPolicy.RunInMerge && !merged.Add(e))
                    throw new SnapshotRefusedException("content-mismatch", $"Snapshot holds two records of RunInMerge effect '{e.EffectName}' (§14.4.1).");
            }
        }

        // §14.3.3 "The restoring clock's window", §14.4.1 (clock-mismatch): a running record of a periodic effect is
        // restored onto `clock` only when the time resolution at its activation time
        // (clock − PeriodElapsed − ExecutionCount × Period) and at the clock is below its Period. Outside it the due
        // times cannot be told apart from the clock, and the catch-up of §9.3 rule 3 has no bound.
        internal static void ValidateClockWindow(GCSnapshot snapshot, double clock)
        {
            foreach (var r in snapshot.ActiveEffects)
            {
                var e = r.Effect;
                if (e == null || !e.IsPeriodic) continue;
                if (r.ExecutionPolicyState.HasValue && r.ExecutionPolicyState.Value.QueueIndex > 0) continue;
                double period = e.Period.Period;
                double start = clock - r.PeriodElapsed - (double)r.ExecutionCount * period;
                if (!(GameplayEffectsSystem.TimeResolution(start) < period && GameplayEffectsSystem.TimeResolution(clock) < period))
                    throw new SnapshotRefusedException("clock-mismatch",
                        $"Snapshot record of '{e.EffectName}' puts its activation time at {start}, where the time resolution is not below its Period {period} (§14.3.3, §14.4.1).");
            }
        }

        // §9.5.1, §14.4.1: a saved stream names a profile this runtime implements (unknown-reference) and has an odd
        // increment (malformed). A State or Increment above 2^64 − 1 cannot be read into one: the reader refuses it.
        private static void ValidateStream(StreamState stream, string where)
        {
            if (!stream.IsKnownProfile)
                throw new SnapshotRefusedException("unknown-reference", $"{where} names the profile '{stream.Profile}'; this runtime implements {UgasRandom.Profile} (§9.5.1, §14.4.1).");
            if ((stream.Increment & 1UL) == 0)
                throw new SnapshotRefusedException("malformed", $"{where} has an even Increment (§9.5.1, §14.4.1).");
        }

        // §14.3.2, §14.4.1: a record holds the kept value of each CustomCalculation modifier of its effect, as the
        // restoring runtime defines it (content-mismatch), each a finite number (malformed). A modifier on an Attribute
        // `target` does not register is skipped (§9.1), so it has none; offline (`target` null) the Attributes the document lists
        // stand for the registered ones.
        // An index that names no such modifier is ignored. Checked before anything changes.
        private static void ValidateCustomMagnitudes(GCSnapshot snapshot, UgasController target)
        {
            // Offline, the snapshot's own Attributes stand for the registrations of the controller that captured it.
            HashSet<string> offlineAttrs = null;
            if (target == null)
            {
                offlineAttrs = new HashSet<string>(StringComparer.Ordinal);
                foreach (var a in snapshot.Attributes) if (a.Name != null) offlineAttrs.Add(a.Name);
            }
            foreach (var r in snapshot.ActiveEffects)
            {
                if (r.Effect == null) continue;
                if (r.CustomMagnitudes != null)
                    foreach (var kv in r.CustomMagnitudes)
                        if (float.IsNaN(kv.Value) || float.IsInfinity(kv.Value))
                            throw new SnapshotRefusedException("malformed",
                                $"Snapshot record of '{r.Effect.EffectName}' has CustomMagnitudes value {kv.Value} for modifier {kv.Key}, which is not a finite number (§14.3.2, §14.4.1).");
                var mods = r.Effect.Modifiers;
                for (int m = 0; m < mods.Count; m++)
                {
                    if (mods[m].Magnitude.Type != MagnitudeType.CustomCalculation) continue;
                    if (target != null ? target.FindAttribute(mods[m].Attribute) == null : !offlineAttrs.Contains(mods[m].Attribute)) continue;
                    if (r.CustomMagnitudes == null || !r.CustomMagnitudes.ContainsKey(m))
                        throw new SnapshotRefusedException("content-mismatch",
                            $"Snapshot record of '{r.Effect.EffectName}' has no CustomMagnitudes value for modifier {m}, whose magnitude is a CustomCalculation (§14.3.2, §14.4.1).");
                }
            }
        }

        // §14.3.2: the kept CustomCalculation magnitudes of an instance, by modifier index; null when it keeps none.
        private static IReadOnlyDictionary<int, float> KeptCustomMagnitudes(ActiveGameplayEffect a)
        {
            if (a.CustomMagnitudes == null) return null;
            Dictionary<int, float> kept = null;
            for (int i = 0; i < a.CustomMagnitudes.Length; i++)
                if (!float.IsNaN(a.CustomMagnitudes[i])) (kept ??= new Dictionary<int, float>())[i] = a.CustomMagnitudes[i];
            return kept;
        }

        // §14.4.1: a record whose instigator is another GC must keep every Attribute its effect reads by a late
        // Source read, whether that GC still exists or not (content-mismatch). Checked before anything changes.
        // `target`: the GC restored into, which resolves the effects' Execution Calculations; null offline (§14.5).
        private static void ValidateSourceLastValues(GCSnapshot snapshot, UgasController target)
        {
            foreach (var r in snapshot.ActiveEffects)
            {
                if (r.Effect == null || !r.InstigatorIsOther) continue;
                foreach (var attr in LateSourceReads(r.Effect, target))
                    if (r.SourceLastValues == null || !r.SourceLastValues.ContainsKey(attr))
                        throw new SnapshotRefusedException("content-mismatch",
                            $"Snapshot record of '{r.Effect.EffectName}' has another GC as its instigator and no SourceLastValues entry for '{attr}', which its effect reads (§14.3.2, §14.4.1).");
            }
        }

        // §14.3.2 at restore: an instigator that still exists is bound again and read live; one that no longer
        // exists leaves the instance with no instigator, its late Source reads reading the kept values.
        private static IUgasRuntime RestoredSource(in ActiveEffectRecord r)
        {
            if (!r.InstigatorIsOther) return r.Source;
            if (r.Source is UgasController c && c.Exists) return c;
            if (r.Source is KeptSourceValues) return r.Source;
            return r.SourceLastValues != null && r.SourceLastValues.Count > 0 ? new KeptSourceValues(r.SourceLastValues) : null;
        }

        // RestoredSource for this GC. A value probe stands for the GC it probes for, and reads no other GC: a record
        // it restores with another live GC as instigator makes no late Source read (ValidateCurrentValues).
        private IUgasRuntime SourceForRestore(in ActiveEffectRecord r)
        {
            var source = RestoredSource(r);
            if (_probeOf == null) return source;
            if (ReferenceEquals(source, _probeOf)) return this;
            if (source is UgasController other)
            {
                IReadOnlyDictionary<string, float> kept = r.SourceLastValues ?? (IReadOnlyDictionary<string, float>)new Dictionary<string, float>();
                return new KeptSourceValues(kept);
            }
            return source;
        }

        // §14.4 step 6: each restored Current Value is compared with the document's CurrentValue copy, where it has one;
        // a difference above the value tolerance refuses the load (value-mismatch) and nothing changes. The values are
        // those of a throwaway GC, inactive and in a world of its own, that restores the document and is then ended
        // silently: no event, cue or observer of this GC or its world runs. It holds the generated effects of the
        // regions the document lists, so a document that lists regions is checked like any other. No copy is compared
        // when a record makes a late Source read of another GC that exists or captures from one at the load (its
        // values now are not those of the capture), nor when a record takes a Snapshot capture at the load.
        private void ValidateCurrentValues(GCSnapshot snapshot)
        {
            if (!HasCopies(snapshot)) return;
            foreach (var r in snapshot.ActiveEffects)
            {
                if (r.Effect == null) continue;
                if (r.InstigatorIsOther && r.Source is UgasController c && c.Exists
                    && (HasLateSourceReads(r.Effect, this) || r.CapturedMagnitudes == null))
                    return;
                if (TakesACaptureAtLoad(r)) return;
            }

            WithProbe(snapshot, probe =>
            {
                CompareCopies(snapshot, probe, null);
                return true;
            });
        }

        private static bool HasCopies(GCSnapshot snapshot)
        {
            foreach (var a in snapshot.Attributes) if (a.CurrentValue.HasValue) return true;
            return false;
        }

        // A Snapshot magnitude whose captured value the record does not carry (an older document) is captured again
        // when the restore ends, from the values of the load, not those of its application: what the document
        // restores does not give the value its copies were written with, so they are not compared.
        private static bool TakesACaptureAtLoad(in ActiveEffectRecord r)
        {
            var e = r.Effect;
            if (e == null) return false;
            bool periodic = e.IsPeriodic;
            var mods = e.Modifiers;
            for (int m = 0; m < mods.Count; m++)
            {
                var mag = mods[m].Magnitude;
                if (mag.Type != MagnitudeType.AttributeBased || !mag.Snapshot || !IsHeldAsCurrentValue(mods[m].Operation, periodic)) continue;
                if (r.CapturedMagnitudes == null || m >= r.CapturedMagnitudes.Length || float.IsNaN(r.CapturedMagnitudes[m])) return true;
            }
            return false;
        }

        // §14.4 step 6: the CurrentValue copies of `snapshot` against the Current Values of `restored`, a GC that
        // restored it. `instance` names the snapshot in a world save; null for a lone snapshot.
        private static void CompareCopies(GCSnapshot snapshot, UgasController restored, string instance)
        {
            foreach (var a in snapshot.Attributes)
            {
                if (!a.CurrentValue.HasValue) continue;
                RuntimeAttribute attr = null;
                if (a.Set != null) { if (restored._sets.TryGetValue(a.Set, out var s)) s.TryGet(a.Name, out attr); }
                else attr = restored.FindAttribute(a.Name);
                if (attr == null) continue;
                float expected = a.CurrentValue.Value;
                if (Mathf.Abs(attr.CurrentValue - expected) > ValueTolerance * Mathf.Max(1f, Mathf.Abs(expected)))
                    throw new SnapshotRefusedException("value-mismatch", instance == null
                        ? $"Snapshot has Current Value {expected} for '{a.Name}'; its restored state gives {attr.CurrentValue} (§14.4 step 6, §14.4.1)."
                        : $"World save entry '{instance}' has Current Value {expected} for '{a.Name}'; the restored world gives {attr.CurrentValue} (§14.4 step 6, §14.4.1, §14.6).");
            }
        }

        /// <summary>
        /// §14.4 step 6 at a world load (§14.6): the <c>CurrentValue</c> copies of every snapshot of the save are compared
        /// with the whole restored world, not snapshot by snapshot: <paramref name="restored"/> are the instances the
        /// load created and restored apart from the world, every one of them, with their instigators bound to each
        /// other, so a copy that reads an instance listed later is checked against that instance as restored. A
        /// difference above the value tolerance refuses the load (<c>value-mismatch</c>). Nothing is changed and
        /// nothing is raised: the values are read as they stand.
        /// </summary>
        /// <remarks>
        /// No copy of the save is compared when a record's value reads something the save does not restore: a late
        /// <c>Source</c> read of a GC that exists and is not an instance of the save (§14.4 step 6, §14.6 rule 8) or of
        /// a source that is no GC, and a Snapshot capture the record does not carry, which is taken at the load.
        /// </remarks>
        /// <param name="restored">The instances of the save, restored, in the order of its <c>Instances</c>.</param>
        /// <param name="documents">The snapshot of each instance as the save holds it, with its copies.</param>
        /// <param name="loaded">The snapshot each instance was restored from: its instigators bound to <paramref name="restored"/>.</param>
        internal static void ValidateWorldCurrentValues(IReadOnlyList<UgasController> restored,
            IReadOnlyList<GCSnapshot> documents, IReadOnlyList<GCSnapshot> loaded)
        {
            bool anyCopy = false;
            for (int i = 0; i < documents.Count && !anyCopy; i++) anyCopy = HasCopies(documents[i]);
            if (!anyCopy) return;

            var inSave = new HashSet<UgasController>(restored);
            for (int i = 0; i < restored.Count; i++)
            {
                // A source that is no GC is not an instigator a save names: the load bound the record to its own
                // instance in its place, so what it read at the capture is not restored.
                foreach (var r in documents[i].ActiveEffects)
                    if (r.Effect != null && !r.NoInstigator && !r.InstigatorIsOther && r.Source != null && !(r.Source is UgasController)
                        && HasLateSourceReads(r.Effect, restored[i]))
                        return;
                foreach (var r in loaded[i].ActiveEffects)
                {
                    if (r.Effect == null) continue;
                    if (TakesACaptureAtLoad(r)) return;
                    // What the restore bound the record to: an instance of the save, a GC outside it that exists, the
                    // kept values of one that does not, or nothing.
                    var source = RestoredSource(r);
                    bool outside = source is UgasController c ? !inSave.Contains(c) : source != null && !(source is KeptSourceValues);
                    if (outside && HasLateSourceReads(r.Effect, restored[i])) return;
                }
            }
            for (int i = 0; i < restored.Count; i++)
                CompareCopies(documents[i], restored[i], documents[i].OwnerActorId ?? restored[i].name);
        }

        // Runs `read` on a value probe of this GC (§14.4 step 6): a throwaway GC, inactive and in a world of its own,
        // that restores `snapshot` and is then ended silently: no event, cue or observer of this GC or its world runs.
        private T WithProbe<T>(GCSnapshot snapshot, Func<UgasController, T> read)
        {
            // The probe is named after the controller the snapshot is of: a world save names it by its InstanceId,
            // which need not be its GameObject's name (AddSpawned, a renamed object).
            var probeName = string.IsNullOrEmpty(snapshot.OwnerActorId) ? name : snapshot.OwnerActorId;
            var go = new GameObject(probeName) { hideFlags = HideFlags.HideAndDontSave };
            go.SetActive(false);
            UgasController probe = null;
            try
            {
                probe = go.AddComponent<UgasController>();
                probe.name = probeName;
                probe._probeOf = this;
                probe._tickFromUpdate = false;
                if (_bootConfig != null) probe.BootstrapForWorldLoad(_bootConfig, null);
                else probe.EnsureInitialized();
                // The probe evaluates with this GC's registrations; it registers nothing of its own.
                probe._effectsByName = _effectsByName;
                probe._executions = _executions;
                probe._curves = _curves;
                probe._magnitudeCalcs = _magnitudeCalcs;
                // The sets this GC registers now, a set replaced since the configuration's included.
                // Registered in dependency order: a replaced set may depend on a set added after it.
                var pending = new List<RuntimeAttributeSet>();
                foreach (var set in _sets.Values)
                    if (!probe._sets.TryGetValue(set.Name, out var own) || !ReferenceEquals(own.Definition, set.Definition))
                        pending.Add(set);
                while (pending.Count > 0)
                {
                    int before = pending.Count;
                    for (int i = 0; i < pending.Count; i++)
                    {
                        bool ready = true;
                        foreach (var dep in pending[i].Dependencies)
                            if (!probe._sets.ContainsKey(dep) || pending.Exists(p => p.Name == dep && !ReferenceEquals(p, pending[i])))
                            { ready = false; break; }
                        if (!ready) continue;
                        probe.RegisterAttributeSet(new RuntimeAttributeSet(pending[i].Definition));
                        pending.RemoveAt(i--);
                    }
                    // Unreachable for sets this GC registered; registers the rest so the dependency error surfaces.
                    if (pending.Count == before)
                    {
                        foreach (var set in pending) probe.RegisterAttributeSet(new RuntimeAttributeSet(set.Definition));
                        break;
                    }
                }
                // A restore of this GC started from a callback the probe runs is refused, as one started from a
                // callback of the restore itself is.
                _restoring = true;
                try { probe.RestoreSnapshot(snapshot); }
                finally { _restoring = false; }
                return read(probe);
            }
            finally
            {
                if (probe != null) probe.EndForWorldLoad();
                DestroyImmediate(go);
            }
        }

        // The value tolerance of §14.4 step 6, relative to the magnitude of the value (absolute below 1).
        internal const float ValueTolerance = 1e-4f;

        // Whether RestoredSource(r) leaves another GC's record with no instigator and nothing kept.
        private static bool IsGoneWithoutKeptValues(in ActiveEffectRecord r)
            => r.InstigatorIsOther && !(r.Source is UgasController c && c.Exists) && !(r.Source is KeptSourceValues)
               && (r.SourceLastValues == null || r.SourceLastValues.Count == 0);

        private readonly Dictionary<string, float> _costScratch = new Dictionary<string, float>();

        /// <inheritdoc />
        public bool CanAfford(GameplayEffectDefinition cost, int level = 1) => CanAfford(cost, level, null);

        /// <summary>§8.3 cost check with SetByCaller values for the cost's magnitudes (§9.4.2).</summary>
        public bool CanAfford(GameplayEffectDefinition cost, int level, IReadOnlyDictionary<string, float> setByCaller)
            => CanAfford(cost, level, setByCaller, null);

        // §8.3: `activation` is the attempt's PredictionKey seed when it has one. The cost effect's execution runs after
        // its modifiers, as the Commit would run it: on a copy of the activation stream (else of the derived seed the
        // Commit would take from the controller stream), with the cost's own derived seed. The check draws nothing.
        internal bool CanAfford(GameplayEffectDefinition cost, int level, IReadOnlyDictionary<string, float> setByCaller,
            ActivationSeed? activation)
        {
            if (cost == null) return true;
            EnsureInitialized();
            _costScratch.Clear();
            var mods = cost.Modifiers;
            for (int i = 0; i < mods.Count; i++)
            {
                var m = mods[i];
                if (!_costScratch.TryGetValue(m.Attribute, out float value))
                {
                    var attr = FindAttribute(m.Attribute);
                    if (attr == null) return false; // §8.3: a resource the controller lacks cannot be paid from
                    value = attr.BaseValue;
                }
                // §8.3: a cost magnitude that cannot be evaluated is not affordable (false, no error).
                if (!CanEvaluateCostMagnitude(m.Magnitude, setByCaller)) return false;
                float magnitude = ResolveMagnitude(m.Magnitude, level, null, setByCaller);
                switch (m.Operation) // §5.2 operations, unclamped
                {
                    case ModifierOp.Add:
                    case ModifierOp.AddPost: value += magnitude; break;
                    case ModifierOp.Multiply: value *= magnitude; break;
                    case ModifierOp.Override: value = magnitude; break;
                }
                _costScratch[m.Attribute] = value;
            }
            if (!CostExecutionAffordable(cost, level, setByCaller, activation)) return false;
            foreach (var kv in _costScratch)
            {
                var attr = FindAttribute(kv.Key);
                RuntimeAttributeSet.ResolveClamp(attr.Definition, ResolveAttributeRef,
                    out bool hasMin, out float min, out _, out _);
                if (kv.Value < (hasMin ? min : 0f)) return false;
            }
            return true;
        }

        // §8.3, §9.5: runs the cost effect's execution on copies of the streams and applies its results to _costScratch
        // after the modifiers, unclamped. False when a capture or a result names an Attribute this controller lacks.
        private bool CostExecutionAffordable(GameplayEffectDefinition cost, int level, IReadOnlyDictionary<string, float> setByCaller,
            ActivationSeed? activation)
        {
            var calc = cost.HasExecution ? ResolveExecution(cost.ExecutionClass) : null;
            if (calc == null) return true; // the Commit runs nothing either
            // §9.1 test 3: a capture of an Attribute its side lacks fails the application; the cost's source side is this GC.
            if (!RegistersCaptures(calc.SourceCaptureDefinitions) || !RegistersCaptures(calc.TargetCaptureDefinitions)) return false;
            // §9.5 rule 3: the activation stream, then the cost effect's derived seed from it. UgasRandom is a value
            // type: copies, so no stream of this GC moves.
            UgasRandom stream;
            if (activation is ActivationSeed key) stream = new UgasRandom(key.Seed, key.Sub);
            else
            {
                var controller = _controllerStream;
                stream = new UgasRandom(controller.DeriveSeed(), 0);
            }
            var results = new List<(string Attribute, ModifierOp Operation, float Magnitude)>();
            // §8.3: the check changes nothing. The calculation sees a read-only view of this GC, and its results
            // reach only _costScratch. A calculation that throws here, for one that reaches for the GC beyond its
            // reads, is left to the Commit: it runs it on the GC itself, and a failure there rolls back (§8.4).
            var view = new CostCheckView(this);
            var context = new ExecutionContext
            {
                Source = view, Target = view, Level = level, Rng = new UgasRandom(stream.DeriveSeed(), 0),
                SetByCaller = setByCaller, Results = results,
            };
            try { calc.Execute(context); }
            catch (Exception) { return true; }
            for (int i = 0; i < results.Count; i++)
            {
                var r = results[i];
                if (!_costScratch.TryGetValue(r.Attribute, out float value))
                {
                    var attr = FindAttribute(r.Attribute);
                    if (attr == null) return false; // §8.3: a result on an Attribute the owner lacks is not affordable
                    value = attr.BaseValue;
                }
                switch (r.Operation) // §5.2 operations, unclamped
                {
                    case ModifierOp.Add:
                    case ModifierOp.AddPost: value += r.Magnitude; break;
                    case ModifierOp.Multiply: value *= r.Magnitude; break;
                    case ModifierOp.Override: value = r.Magnitude; break;
                }
                _costScratch[r.Attribute] = value;
            }
            return true;
        }

        // §8.3: what a cost check's calculation sees of the owner. It answers reads and changes nothing: its tags are
        // a copy, and every other write throws, so the check leaves the calculation to the Commit.
        private sealed class CostCheckView : IUgasRuntime
        {
            private readonly UgasController _owner;
            private GameplayTagContainer _tags;

            public CostCheckView(UgasController owner) => _owner = owner;

            public GameplayTagContainer OwnedTags
            {
                get
                {
                    if (_tags == null)
                    {
                        _tags = new GameplayTagContainer(_owner.OwnedTags.Registry);
                        _tags.RestoreCounts(_owner.OwnedTags.CaptureCounts());
                    }
                    return _tags;
                }
            }

            public float GetCurrentValue(string attributeName) => _owner.GetCurrentValue(attributeName);

            public float ResolveMagnitude(in MagnitudeDefinition magnitude, int level, IUgasRuntime source = null,
                IReadOnlyDictionary<string, float> setByCaller = null) =>
                _owner.ResolveMagnitude(magnitude, level, source == this ? _owner : source, setByCaller);

            private static InvalidOperationException Refused() =>
                new InvalidOperationException("The cost check changes nothing (§8.3).");

            public ActiveGameplayEffect ApplyEffect(GameplayEffectDefinition effect, int level) => throw Refused();
            public void AddToBaseValue(string attributeName, float delta) => throw Refused();
            public void SetBaseValue(string attributeName, float value) => throw Refused();
            public void MultiplyBaseValue(string attributeName, float magnitude) => throw Refused();
            public void GrantTag(string tag) => throw Refused();
            public void RemoveGrantedTag(string tag) => throw Refused();
            public void RecalculateAttributes() => throw Refused();
            public bool CanAfford(GameplayEffectDefinition cost, int level = 1) => throw Refused(); // the check is not re-entered
        }

        private bool RegistersCaptures(IReadOnlyList<AttributeCapture> captures)
        {
            if (captures == null) return true;
            for (int i = 0; i < captures.Count; i++)
                if (FindAttribute(captures[i].Attribute) == null) return false;
            return true;
        }

        // §8.3: a SetByCaller magnitude needs its key, and an AttributeBased one a registered backing
        // Attribute (the cost reads the owner, its own source).
        private bool CanEvaluateCostMagnitude(in MagnitudeDefinition magnitude, IReadOnlyDictionary<string, float> setByCaller)
        {
            switch (magnitude.Type)
            {
                case MagnitudeType.SetByCaller:
                    return !string.IsNullOrEmpty(magnitude.DataTag) && setByCaller != null
                        && setByCaller.ContainsKey(magnitude.DataTag);
                case MagnitudeType.AttributeBased:
                    return !string.IsNullOrEmpty(magnitude.BackingAttribute)
                        && FindAttribute(magnitude.BackingAttribute) != null;
                case MagnitudeType.ScalableFloat:
                    return CanResolveCurve(magnitude);
                default:
                    return true;
            }
        }

        private float? ResolveAttributeRef(string name)
        {
            var attr = FindAttribute(name);
            return attr != null ? attr.CurrentValue : (float?)null;
        }

        // Clamps an attribute's BASE value to its resolved [min,max] (incl. attribute-reference bounds
        // like Health -> MaxHealth). Instant/periodic modifiers mutate base directly (SPEC §9.2), so
        // without this an over-heal banks base above the max while only the derived current clamps.
        // §5.2/§5.4: a write re-clamps the stored Base Value to the current bounds first, then operates,
        // then clamps. A Base Value left above a bound that has since dropped is not written by the drop
        // itself (B07); the next write sees the clamped value (B06: 150 -> 100 -> 70).
        private void ClampBase(RuntimeAttribute attr)
        {
            RuntimeAttributeSet.ResolveClamp(attr.Definition, ResolveAttributeRef,
                out bool hasMin, out float min, out bool hasMax, out float max);
            attr.BaseValue = Jbltx.Ugas.Kernel.AttributeKernel.Clamp(attr.BaseValue, hasMin, min, hasMax, max);
        }

        // Fills _modBuffer with resolved modifiers for one attribute; returns the count.
        private int GatherModifiers(string attributeName)
        {
            // §9.8 rule 4: an ending instance's modifiers go after its grants. It keeps its place in application
            // order among the active instances, so equal-priority Override precedence does not change meanwhile.
            var active = _effects.ActiveEffects;
            var ending = _effects.EndingEffects;
            int count = 0, a = 0, n = 0;
            while (a < active.Count || n < ending.Count)
            {
                var rec = n < ending.Count && (a >= active.Count || ending[n].ActivationOrder < active[a].ActivationOrder)
                    ? ending[n++] : active[a++];
                count = GatherModifiers(attributeName, rec, count);
            }
            return count;
        }

        private int GatherModifiers(string attributeName, ActiveGameplayEffect rec, int count)
        {
            {
                bool periodic = rec.IsPeriodic;
                var mods = rec.Definition.Modifiers;
                for (int m = 0; m < mods.Count; m++)
                {
                    var mod = mods[m];
                    if (mod.Attribute != attributeName || !IsHeldAsCurrentValue(mod.Operation, periodic)) continue;
                    // §9.4.2 / §14.3: a Snapshot magnitude a restore has yet to capture is not live; it
                    // contributes nothing until it is captured from the restored inputs.
                    if (rec.PendingCapture && mod.Magnitude.Type == MagnitudeType.AttributeBased
                        && mod.Magnitude.Snapshot && !rec.TryGetCaptured(m, out _)) continue;

                    // §9.4.2: a Snapshot magnitude (or one frozen when its source was destroyed) keeps its
                    // captured value; any other is re-evaluated, so a live one follows its backing attribute.
                    // §4.3 step 2: a source destroyed since the application (a queued successor promoted after the cut)
                    // is read through the values it had at the cut.
                    // §9.4.2: a CustomCalculation magnitude keeps the value evaluated at application.
                    float magnitude = mod.Magnitude.Type == MagnitudeType.CustomCalculation && rec.TryGetCustom(m, out float custom)
                        ? custom
                        : rec.TryGetCaptured(m, out float captured)
                        ? captured
                        : ResolveMagnitude(mod.Magnitude, rec.Level, LiveSourceOf(rec), rec.SetByCaller);
                    int channelId = _channels.GetOrAdd(mod.Channel);

                    // §9.6: a merged instance's modifiers are present once, however many applications it holds.
                    if (count >= _modBuffer.Length) Array.Resize(ref _modBuffer, _modBuffer.Length * 2);
                    _modBuffer[count++] = new ModifierSample(
                        mod.Operation, magnitude, channelId, rec.Definition.Priority, _modifierSequence++);
                }
            }
            return count;
        }

        private static IUgasRuntime LiveSourceOf(ActiveGameplayEffect rec)
            => rec.KeptSourceValues != null && rec.Source is UgasController gone && !gone.Exists
                ? new KeptSourceValues(rec.KeptSourceValues) : rec.Source;

        private void PreInternChannels()
        {
            PreInternChannels(_effects.ActiveEffects);
            PreInternChannels(_effects.EndingEffects);
        }

        private void PreInternChannels(IReadOnlyList<ActiveGameplayEffect> active)
        {
            for (int e = 0; e < active.Count; e++)
            {
                var mods = active[e].Definition.Modifiers;
                for (int m = 0; m < mods.Count; m++)
                {
                    if (mods[m].Operation == ModifierOp.Multiply)
                        _channels.GetOrAdd(mods[m].Channel);
                }
            }
        }

        private void EnsureChannelScratch()
        {
            if (_channelScratch.Length < _channels.Count)
                _channelScratch = new float[Mathf.Max(_channels.Count, 4)];
        }
    }
}
