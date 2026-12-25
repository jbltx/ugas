using Jbltx.Ugas.Runtime;

namespace Jbltx.Ugas.Spatial
{
    /// <summary>
    /// The affiliation a <see cref="SpatialFilter"/> asks for, relative to the querying controller (SPEC §17.2).
    /// </summary>
    /// <remarks>
    /// <see cref="ExcludeSelf"/> is the zero value: it is the §10.8 and §17.3 default, and a filter with no
    /// <see cref="SpatialFilter.Querier"/> admits every candidate, so a default filter behaves as before.
    /// </remarks>
    public enum Affiliation
    {
        /// <summary>Every GC except the querier, whatever its team (§17.2 Self handling).</summary>
        ExcludeSelf = 0,
        /// <summary>Every GC, the querier included.</summary>
        Any,
        /// <summary>GCs the team model calls Allied, and the querier (a GC is allied with itself).</summary>
        Allied,
        /// <summary>GCs the team model calls Hostile. Never the querier.</summary>
        Hostile,
        /// <summary>GCs the team model calls Neutral. Never the querier.</summary>
        Neutral,
        /// <summary>The querier only.</summary>
        SelfOnly,
    }

    /// <summary>How two different controllers relate (SPEC §17.2 Relation).</summary>
    public enum TeamRelation
    {
        Neutral = 0,
        Allied,
        Hostile,
    }

    /// <summary>
    /// The team model that answers <c>Allied</c>, <c>Hostile</c> and <c>Neutral</c> (SPEC §17.2). This is the §15.5
    /// "Spatial queries and affiliation" seam: a title whose relations are not a partition into teams installs its
    /// own through <see cref="UgasController.TeamModel"/>. It is only asked about two <i>different</i> controllers;
    /// self handling stays with the filter and is not the model's to change.
    /// </summary>
    public interface ITeamModel
    {
        /// <summary>How <paramref name="other"/> relates to <paramref name="self"/>. Never called with the same controller twice.</summary>
        TeamRelation Relation(UgasController self, UgasController other);
    }

    /// <summary>
    /// The default team model every runtime provides (SPEC §17.2): two controllers are Allied when both have a
    /// <see cref="UgasController.Team"/> and the two are equal (compared exactly), Hostile when both have one and
    /// they differ, and Neutral when at least one has none.
    /// </summary>
    public sealed class DefaultTeamModel : ITeamModel
    {
        public static readonly DefaultTeamModel Instance = new DefaultTeamModel();

        public TeamRelation Relation(UgasController self, UgasController other)
        {
            string a = self != null ? self.Team : null;
            string b = other != null ? other.Team : null;
            if (string.IsNullOrEmpty(a) || string.IsNullOrEmpty(b)) return TeamRelation.Neutral;
            return string.Equals(a, b, System.StringComparison.Ordinal) ? TeamRelation.Allied : TeamRelation.Hostile;
        }
    }
}
