using System;
using System.Collections.Generic;
using Jbltx.Ugas.Definitions;
using Jbltx.Ugas.Runtime;

namespace Jbltx.Ugas.Input
{
    /// <summary>
    /// Routes semantic input actions to ability activation through tag-driven action sets (SPEC §11).
    /// Register the action sets, bind each action's InputID to an ability, then feed input events with
    /// <see cref="SendInput"/>: an action fires only while a set that contains it is active per the
    /// owner's tags (§11.3), and the highest-priority active set wins for a shared action. This is the
    /// Command-pattern seam that lets input schemes switch by context (OnFoot vs InVehicle) without
    /// touching gameplay.
    /// </summary>
    /// <remarks>
    /// This is the semantic layer — actions → ability activation, gated by tag-driven contexts. The
    /// hardware layer (device mappings, the modifier pipeline, buffering, remapping — §11.4–§11.8) is
    /// the engine binding's job and a follow-up; feed this router the already-resolved action names.
    /// <para>
    /// Routing (§11.9): build the router for a local player with
    /// <see cref="UgasInputRouter(UgasLocalPlayers, int)"/> and it sends input to whatever GC that player
    /// controls now (the scene placement carrying its <c>PlayerIndex</c>, or a GC title code gave it). While
    /// the player controls nothing, no input is routed. <see cref="UgasInputRouter(UgasController)"/> binds
    /// a fixed GC directly: the title's own control decision, which §11.9 allows ("title code MAY give a
    /// player another GC"); it is kept for existing code and single-GC setups.
    /// </para>
    /// </remarks>
    public sealed class UgasInputRouter
    {
        private readonly UgasController _owner;
        private readonly UgasLocalPlayers _players;
        private readonly int _playerIndex = -1;
        private readonly List<ActionSetDefinition> _sets = new List<ActionSetDefinition>();
        private readonly Dictionary<string, string> _actionToAbility = new Dictionary<string, string>();

        public UgasInputRouter(UgasController owner)
        {
            _owner = owner ? owner : throw new ArgumentNullException(nameof(owner));
        }

        /// <summary>
        /// Routes the input of local player <paramref name="playerIndex"/> (§11.9): the owner is the GC that
        /// player controls in <paramref name="players"/> at the time of each call, and nothing while it
        /// controls none.
        /// </summary>
        public UgasInputRouter(UgasLocalPlayers players, int playerIndex)
        {
            _players = players ?? throw new ArgumentNullException(nameof(players));
            if (playerIndex < 0) throw new ArgumentOutOfRangeException(nameof(playerIndex), "A PlayerIndex is numbered from 0 (§11.9).");
            _playerIndex = playerIndex;
        }

        /// <summary>The local player this router serves, or -1 for a router bound directly to a GC.</summary>
        public int PlayerIndex => _playerIndex;

        /// <summary>The controller this router activates abilities on now (§11.3, §11.9); null while its player
        /// controls no GC. Lets the input system wire itself as the owner's input-state source for latent
        /// input tasks like WaitInputRelease (§10.3).</summary>
        public UgasController Owner
        {
            get
            {
                if (_players != null) return _players.GetControlled(_playerIndex);
                return !(_owner is null) && !_owner.IsDestroyed ? _owner : null;
            }
        }

        public void RegisterActionSet(ActionSetDefinition set)
        {
            if (set != null && !_sets.Contains(set)) _sets.Add(set);
        }

        /// <summary>
        /// Binds an action to an ability by name, on the router side. Grants that carry the action as their own
        /// <c>InputID</c> (§4.6) need no binding. A router binding activates by ability name: the owner's grants
        /// of that ability are tried in ascending handle order until one activates.
        /// </summary>
        public void BindAction(string actionName, string abilityName)
        {
            if (!string.IsNullOrEmpty(actionName) && !string.IsNullOrEmpty(abilityName))
                _actionToAbility[actionName] = abilityName;
        }

        /// <summary>The names of the action sets currently active on the owner (§11.3 ActiveActionSets).</summary>
        public IEnumerable<string> ActiveActionSets
        {
            get { for (int i = 0; i < _sets.Count; i++) if (IsActive(_sets[i])) yield return _sets[i].SetName; }
        }

        /// <summary>
        /// True while a set is active: its tag gate passes AND it is not suppressed by an exclusive set
        /// (§11.3 rule 4). The tag gate is all <c>RequiredTags</c> present and no <c>BlockedTags</c> present.
        /// </summary>
        public bool IsActive(ActionSetDefinition set)
        {
            if (!PassesTags(set)) return false;
            if (set.Exclusive) return true;
            // A non-exclusive set is suppressed by any tag-passing exclusive set at or above its priority.
            for (int i = 0; i < _sets.Count; i++)
            {
                var other = _sets[i];
                if (other != set && other.Exclusive && other.Priority >= set.Priority && PassesTags(other)) return false;
            }
            return true;
        }

        /// <summary>True if the action is contained in at least one currently-active set.</summary>
        public bool IsActionActive(string actionName) => ResolveActiveSet(actionName) != null;

        /// <summary>
        /// Feeds an input event for <paramref name="actionName"/> when the action is in an active set (§11.3):
        /// every owner grant whose InputID names the action is attempted, in ascending handle order, whether or
        /// not an earlier one activated (§11.9); then a router binding from <see cref="BindAction"/>, if any,
        /// activates by ability name. Returns whether anything activated.
        /// </summary>
        public bool SendInput(string actionName)
        {
            var owner = Owner;
            if (owner == null || !IsActionActive(actionName)) return false;
            bool activated = owner.TryActivateAbilitiesByInputID(actionName);
            if (_actionToAbility.TryGetValue(actionName, out var ability) && owner.TryActivateAbilityByName(ability)) activated = true;
            return activated;
        }

        // The highest-priority active set that contains the action, or null (§11.3 rule 3).
        private ActionSetDefinition ResolveActiveSet(string actionName)
        {
            ActionSetDefinition best = null;
            for (int i = 0; i < _sets.Count; i++)
            {
                var s = _sets[i];
                if (!Contains(s.Actions, actionName) || !IsActive(s)) continue;
                if (best == null || s.Priority > best.Priority) best = s;
            }
            return best;
        }

        /// <summary>
        /// True when the current owner has every tag in <paramref name="tags"/>: a binding's
        /// <c>Tags.RequiredTags</c> (§11.5). An empty list passes; no owner, or a tag the owner's registry
        /// does not know, fails.
        /// </summary>
        public bool OwnerHasAllTags(IReadOnlyList<string> tags)
        {
            if (tags == null || tags.Count == 0) return true;
            var owner = Owner;
            if (owner == null || owner.OwnedTags == null || owner.TagRegistry == null) return false;
            for (int i = 0; i < tags.Count; i++)
            {
                var t = owner.TagRegistry.Find(tags[i]);
                if (!t.IsValid || !owner.OwnedTags.HasTag(t)) return false;
            }
            return true;
        }

        // Tag gate only (no exclusivity): all RequiredTags present and no BlockedTags present.
        private bool PassesTags(ActionSetDefinition set)
        {
            var owner = Owner;
            if (set == null || owner == null) return false; // §11.9: no controlled GC, no active set
            var tags = owner.OwnedTags;
            var registry = owner.TagRegistry;
            if (tags == null || registry == null) return set.RequiredTags.Count == 0;

            for (int i = 0; i < set.RequiredTags.Count; i++)
            {
                var t = registry.Find(set.RequiredTags[i]);
                if (!t.IsValid || !tags.HasTag(t)) return false;
            }
            for (int i = 0; i < set.BlockedTags.Count; i++)
            {
                var t = registry.Find(set.BlockedTags[i]);
                if (t.IsValid && tags.HasTag(t)) return false;
            }
            return true;
        }

        private static bool Contains(IReadOnlyList<string> list, string value)
        {
            for (int i = 0; i < list.Count; i++) if (list[i] == value) return true;
            return false;
        }
    }
}
