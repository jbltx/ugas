## 7. Gameplay Tags

### 7.1 Hierarchical Naming Convention

Gameplay Tags use hierarchical dot-notation to represent semantic categories:

    Category.Subcategory.Leaf

Examples: - `State.Debuff.Stunned.Magic` - `Ability.Type.Melee.Slash` - `DamageType.Physical.Blunt` - `Cooldown.Ability.Fireball` - `GameplayCue.Impact.Fire`

#### Naming Rules

1.  Each segment MUST use PascalCase

2.  Hierarchies SHOULD NOT exceed 5 levels

3.  Leaf tags SHOULD be specific; parent tags SHOULD be categorical

4.  Reserved prefixes:

    - `GameplayCue.*` - Cue trigger tags

    - `Cooldown.*` - Cooldown tracking tags

    - `State.*` - Actor state tags

    - `Ability.*` - Ability classification tags

    - `DamageType.*` - Damage classification tags

### 7.2 Tag Container

A Tag Container is a collection of tags associated with an entity.

#### Internal Representation

A `TagContainer` MUST maintain *reference counts* per tag, not a simple set. Multiple concurrent Effects can grant the same tag; each grant increments the count; each removal decrements it. The tag is considered present only while its count is greater than zero.

There is exactly one rule for `OnTagChanged`, used everywhere in this specification (§9.7, §12.4): it fires once for each tag whose `AllTagCounts` entry crosses between `0` and `1`. Because `AllTagCounts` includes ancestors, granting `State.Debuff.Stunned.Magic` to a GC with no other `State` tag dispatches four events (the leaf and its three ancestors), and granting a second, different `State.Debuff.*` tag afterwards dispatches only for the tags that were not yet matched. `ExplicitTagCounts` never drives events on its own: it answers `MatchesTagExact` and `GetTagCount`.

``` typescript
struct TagContainer {
  /**
   * Grant counts for every explicitly-held tag.
   * A tag is "explicitly present" when its count > 0.
   * Managed exclusively by the GC Effect application pipeline.
   */
  ExplicitTagCounts: Map<Tag, number>;

  /**
   * Cumulative grant counts for all explicit tags AND their ancestor tags.
   * Automatically maintained by AddTag/RemoveTag: adding tag T also
   * increments the count of every ancestor of T; removing T decrements them.
   * Used to answer MatchesTag queries in O(1).
   */
  AllTagCounts: Map<Tag, number>;
}
```

#### Operations

``` typescript
interface TagContainer {
  /**
   * @internal Reserved for the GC Effect application pipeline.
   * Ability implementations MUST NOT call this directly.
   * Grant tags via a GameplayEffect with GrantedTags instead.
   *
   * Increments the grant count of `tag` in ExplicitTagCounts, and the count
   * of `tag` and of every ancestor of `tag` in AllTagCounts.
   * Dispatches OnTagChanged(T, added = true) once for EACH tag T — `tag`
   * itself or an ancestor — whose AllTagCounts entry transitions 0 → 1.
   * A tag whose AllTagCounts entry was already > 0 produces no event, so
   * further grants by additional Effects increment the counts silently.
   */
  AddTag(tag: Tag): void;

  /**
   * @internal Reserved for the GC Effect application pipeline.
   * Ability implementations MUST NOT call this directly.
   * Remove tags by removing the GameplayEffect that granted them.
   *
   * Decrements the grant count of `tag` in ExplicitTagCounts and the grant
   * count of every ancestor of `tag` in AllTagCounts.
   * MUST NOT decrement below 0; implementations MUST treat an underflow as
   * a logic error (assert / log error and skip).
   * Dispatches OnTagChanged(T, added = false) once for EACH tag T — `tag`
   * itself or an ancestor — whose AllTagCounts entry transitions 1 → 0.
   * While an entry remains > 0, no event is dispatched for that tag.
   */
  RemoveTag(tag: Tag): void;

  /**
   * Returns the current grant count for `tag` in ExplicitTagCounts.
   * Useful for "how many stacks of Burning are active?" queries.
   * Returns 0 if the tag is not present.
   */
  GetTagCount(tag: Tag): number;

  /** Returns true if no explicit tags have a count > 0. */
  IsEmpty(): boolean;

  /** Returns the number of distinct explicit tags with count > 0. */
  Count(): number;

  /**
   * @internal Reserved for the GC Effect application pipeline.
   * Sets all counts to 0 and dispatches no event. Releases the container of
   * a GC that no longer exists, after the destruction cleanup of §4.3. It is
   * not a step of that cleanup: tags leave through the removals of the
   * effects that granted them, each with its tag changes and events.
   */
  Clear(): void;
}
```

### 7.3 Query Operations

| Operation | Map queried | Semantics | Example |
|----|----|----|----|
| `MatchesTag(T)` | `AllTagCounts` | True if `AllTagCounts[T] > 0` — matches T itself or any descendant of T that is present | Checking for any type of "Stunned" status |
| `MatchesTagExact(T)` | `ExplicitTagCounts` | True if `ExplicitTagCounts[T] > 0` — exact tag only, no hierarchy | Immunity to "Stunned.Magic" but not "Stunned.Physical" |
| `GetTagCount(T)` | `ExplicitTagCounts` | Returns `ExplicitTagCounts[T]` (0 if absent) | "How many stacks of Burning?" |
| `HasAny(Container)` | `AllTagCounts` | True if any tag in Container has `AllTagCounts > 0` | Spell that affects "Undead" OR "Demon" |
| `HasAll(Container)` | `AllTagCounts` | True if every tag in Container has `AllTagCounts > 0` | Combo requiring "Chilled" AND "Vulnerable" |
| `HasNone(Container)` | `AllTagCounts` | True if no tag in Container has `AllTagCounts > 0` | Ability blocked by any "Immunity" tag |

#### Query Examples

``` typescript
// Container has: State.Debuff.Stunned.Magic, Status.Burning

container.MatchesTag("State.Debuff.Stunned")     // true (parent match)
container.MatchesTag("State.Debuff.Stunned.Magic") // true (exact match)
container.MatchesTag("State.Debuff.Stunned.Physical") // false

container.MatchesTagExact("State.Debuff.Stunned") // false (not exact)
container.MatchesTagExact("State.Debuff.Stunned.Magic") // true

container.HasAny(["Status.Frozen", "Status.Burning"]) // true
container.HasAll(["State.Debuff.Stunned.Magic", "Status.Burning"]) // true
container.HasAll(["Status.Burning", "Status.Frozen"]) // false
```

### 7.4 Tag Inheritance and Implicit Tags

When a tag is added to a container, the grant counts of all ancestor tags in `AllTagCounts` are incremented by the same amount. When a tag is removed, ancestor counts are decremented symmetrically. This means `MatchesTag` on a parent tag is always consistent with the sum of grants on its descendants:

    AddTag("State.Debuff.Stunned.Magic")
      ExplicitTagCounts["State.Debuff.Stunned.Magic"] = 1
      AllTagCounts["State.Debuff.Stunned.Magic"]      = 1
      AllTagCounts["State.Debuff.Stunned"]             = 1  ← propagated
      AllTagCounts["State.Debuff"]                     = 1  ← propagated
      AllTagCounts["State"]                            = 1  ← propagated

    AddTag("State.Debuff.Stunned.Magic")  # second effect grants same tag
      ExplicitTagCounts["State.Debuff.Stunned.Magic"] = 2
      AllTagCounts["State.Debuff.Stunned.Magic"]      = 2
      AllTagCounts["State.Debuff.Stunned"]             = 2
      AllTagCounts["State.Debuff"]                     = 2
      AllTagCounts["State"]                            = 2

    RemoveTag("State.Debuff.Stunned.Magic")  # first effect expires
      ExplicitTagCounts["State.Debuff.Stunned.Magic"] = 1  # still present!
      AllTagCounts["State.Debuff.Stunned.Magic"]      = 1
      AllTagCounts["State.Debuff.Stunned"]             = 1
      ...
      # MatchesTag("State.Debuff.Stunned") → still true, no event dispatched

    RemoveTag("State.Debuff.Stunned.Magic")  # second effect expires
      ExplicitTagCounts["State.Debuff.Stunned.Magic"] = 0  # now absent
      AllTagCounts["State.Debuff.Stunned.Magic"]      = 0
      AllTagCounts["State.Debuff.Stunned"]             = 0
      ...
      # OnTagChanged dispatched for the leaf and each ancestor whose
      # AllTagCounts entry hit 0 (here all four; an ancestor still held up by
      # another descendant would stay > 0 and dispatch nothing)

This enables hierarchical queries where `MatchesTag("State.Debuff")` matches any active debuff, and the match remains valid as long as any descendant tag has a count \> 0.

### 7.5 State Representation via Tags

Tags are the primary method for representing Actor states. Instead of boolean flags:

``` typescript
// Avoid this pattern
if (actor.isStunned && !actor.isImmune) { ... }

// Use tag queries
if (actor.Tags.MatchesTag("State.Debuff.Stunned") &&
    !actor.Tags.MatchesTag("Status.Immune.Stun")) { ... }
```

This decouples the "How" of a state (animation, logic freeze) from the "What" of the state (the Tag).

### 7.6 Schema Definition

``` yaml
TagDefinition:
  tag: string                     # Full hierarchical tag name (or name; not both, §7)
  description: string             # Human-readable description
  allowMultiple: boolean          # Authoring hint only, see below (default: false)
  devComment: string              # Developer notes
```

`allowMultiple` is an **authoring hint**: it documents that designers expect several concurrent grants of the tag (a stacking debuff counted with `GetTagCount`, say), so that tooling can flag an unexpected second source of a tag declared `false`. It MUST NOT change runtime behaviour. Every tag is reference-counted as described in §7.2 whatever the value, and a runtime MUST NOT reject, coalesce or cap grants because of it.

Tag definitions MAY be collected in a tag registry:

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_tag.json
tags:
  - tag: "State.Debuff.Stunned"
    description: "Actor is unable to perform actions"

  - tag: "State.Debuff.Stunned.Magic"
    description: "Stun caused by magical effect"

  - tag: "State.Debuff.Stunned.Physical"
    description: "Stun caused by physical impact"

  - tag: "Status.Immune.Stun"
    description: "Actor is immune to stun effects"
```

A registry MAY also write a `name` and a `description` at its root, for tools and people: `name: BoardTags`. Nothing refers to a registry by its name, the name need not be unique, and neither key changes a tag.

A `tags` entry MAY be written as a string that follows the naming rules (§7.1): `- "State.Debuff.Stunned"` is the short form of `- tag: "State.Debuff.Stunned"`. It is the same document as that long form, so a runtime MUST read them alike.

A `tags` entry written as an object MAY write `name` in place of `tag`: it is another spelling of `tag`, with the same rules, and an entry writes exactly one of the two.
