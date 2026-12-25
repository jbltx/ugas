using System.Collections.Generic;
using Jbltx.Ugas.Runtime;

namespace Jbltx.Ugas.Spatial
{
    /// <summary>
    /// Restricts a spatial query's candidate set before distance tests are applied (SPEC §17.2). Tag
    /// tests use the hierarchical semantics of §7 via <see cref="Jbltx.Ugas.Tags.GameplayTagContainer"/>.
    /// </summary>
    /// <remarks>
    /// Tags are matched by <b>name</b>, not by interned handle, and are resolved against each
    /// <i>candidate's own</i> registry at match time. This is deliberate: a <c>GameplayTag</c> handle is a
    /// per-registry index (id N means the Nth tag interned into <i>that</i> registry), so a handle minted
    /// in the querier's registry is meaningless against a candidate that owns a different registry — the
    /// bug the shooter eval surfaced. Matching by name is sound across registries with no shared-registry
    /// requirement.
    /// <para>
    /// <see cref="Affiliation"/> is resolved relative to <see cref="Querier"/> by the querier's team model
    /// (§17.2, <see cref="UgasController.TeamModel"/>). Without a querier there is no one to be relative to, and
    /// every candidate passes the affiliation test.
    /// </para>
    /// </remarks>
    public struct SpatialFilter
    {
        /// <summary>Candidate must own ALL of these tags, by name (§7, hierarchical). Null/empty = no requirement.</summary>
        public IReadOnlyList<string> RequireTags;

        /// <summary>Candidate must own NONE of these tags, by name.</summary>
        public IReadOnlyList<string> ExcludeTags;

        /// <summary>Hard cap on results (0 = unbounded), applied after nearest-first ordering.</summary>
        public int MaxResults;

        /// <summary>The candidate's affiliation relative to <see cref="Querier"/> (§17.2). Default <see cref="Spatial.Affiliation.ExcludeSelf"/>.</summary>
        public Affiliation Affiliation;

        /// <summary>The querying controller <see cref="Affiliation"/> is relative to. Null: affiliation admits everyone.</summary>
        public UgasController Querier;

        /// <summary>An empty filter that matches every spatial candidate.</summary>
        public static SpatialFilter None => default;

        public static SpatialFilter Require(params string[] tags) => new SpatialFilter { RequireTags = tags };

        /// <summary>
        /// Whether <paramref name="candidate"/> passes the tag and affiliation tests (not the shape or distance).
        /// Every provider calls this, so the rules are the same whatever the index.
        /// </summary>
        public bool Admits(UgasController candidate)
        {
            // §4.3: a destroyed GC is selected by no task and returned by no query.
            if (candidate == null || candidate.IsDestroyed) return false;
            return AdmitsTags(candidate) && AdmitsAffiliation(candidate);
        }

        private bool AdmitsTags(UgasController gc)
        {
            bool needRequire = RequireTags != null && RequireTags.Count > 0;
            bool needExclude = ExcludeTags != null && ExcludeTags.Count > 0;
            if (!needRequire && !needExclude) return true;

            var tags = gc.OwnedTags;
            if (tags == null) return !needRequire; // no tags: fails RequireTags; passes exclude-only

            if (needRequire && !tags.HasAllNamed(RequireTags)) return false;
            if (needExclude && tags.HasAnyNamed(ExcludeTags)) return false;
            return true;
        }

        private bool AdmitsAffiliation(UgasController gc)
        {
            if (Querier == null) return true;
            // §17.2 Self handling: Any, Allied and SelfOnly include the querier (a GC is allied with itself);
            // Hostile, Neutral and ExcludeSelf do not. A replaced team model does not change this.
            if (ReferenceEquals(gc, Querier))
                return Affiliation == Affiliation.Any || Affiliation == Affiliation.Allied || Affiliation == Affiliation.SelfOnly;
            switch (Affiliation)
            {
                case Affiliation.Any:
                case Affiliation.ExcludeSelf: return true; // every other GC regardless of team
                case Affiliation.SelfOnly: return false;
            }
            var model = Querier.TeamModel ?? DefaultTeamModel.Instance;
            var relation = model.Relation(Querier, gc);
            switch (Affiliation)
            {
                case Affiliation.Allied: return relation == TeamRelation.Allied;
                case Affiliation.Hostile: return relation == TeamRelation.Hostile;
                case Affiliation.Neutral: return relation == TeamRelation.Neutral;
                default: return false;
            }
        }

        /// <summary>Parses a §17.2 affiliation name; unknown or empty gives <paramref name="fallback"/>.</summary>
        public static Affiliation ParseAffiliation(string name, Affiliation fallback = Affiliation.ExcludeSelf)
            => !string.IsNullOrEmpty(name) && System.Enum.TryParse(name, false, out Affiliation a) ? a : fallback;
    }
}
