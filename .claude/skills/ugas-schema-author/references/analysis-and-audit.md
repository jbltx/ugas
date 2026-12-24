# Analysis and audit

Read this only when asked to review existing gameplay data, or to audit the UGAS spec and
schemas for inconsistencies.

## Reviewing gameplay data

1. **Scan the set.** Read every file of the set (inside the UGAS repository, `schemas/examples/`)
   and list what is defined.
2. **Check completeness.** Run the validator (see SKILL.md). It reports names used but not
   declared: effects, attributes, abilities, tags, input actions.
3. **Design review.** Look for:
   - effects with no `gameplayCues` (no feedback);
   - abilities with neither a `cooldown` nor `activationBlockedTags` (can be spammed);
   - a lasting effect that changes a resource without a `period` (undone at expiry);
   - attributes without `min` or `max` (can go negative or grow without bound);
   - missing `metadata` (no `displayName`, no `description`).
4. **Suggest improvements.** If there is a `Health` but no `MaxHealth`, suggest it. If there is
   damage but no death handling, say so, and say that reacting to `Health` reaching 0 is an
   engine seam (§15.5), not something a data file can declare.

## Auditing the spec and schemas

Write findings as you go; do not read every file before producing output. Work through the
categories in order. For each, check the relevant files, note findings, then move on.

1. **Modifier operations.** Compare the operations in the spec (§5.3, §9.4.1) with the schema
   `enum`. There are exactly four: `Add`, `Multiply`, `AddPost`, `Override`. A reduction is
   `Multiply` with a factor below 1 (`0.5` for -50%). Flag any text or example that writes a
   `Multiply` magnitude as the change instead of the factor (`-0.5` for -50%, `0.25` for +25%).
2. **YAML and JSON twins.** Every `schemas/<type>.yaml` has a `schemas/<type>.json` twin. Run
   `python3 scripts/compare_schema_definitions.py` and report what it reports; do not compare
   the pairs by eye.
3. **Tag pattern.** Every tag-typed field in every schema carries the tag pattern
   (`^[A-Z][a-zA-Z0-9]*(\.[A-Z][a-zA-Z0-9]*)*$`): `abilityTags`, `activationBlockedTags`,
   `grantedTags`, `effectTags`, `applicationBlockedTags`, `ownedTags`, and so on. Flag a tag
   field without it.
4. **Execution policy.** Repeated applications follow an execution policy (§9.6). Check that
   `executionPolicy` and `maxInstances` in the `gameplay_effect` schema, and
   `executionPolicyState` in the `gc_snapshot` schema, match §9.6 and §14.3. Flag any spec text,
   example or pack that still describes repeated applications in other terms.
5. **Closed schemas.** Every object sets `additionalProperties: false` unless it is a name-keyed
   map or free-form metadata. Flag an object that accepts unknown fields, and any example that
   only validates because of one.
6. **Rules in the schema.** Rules the spec states as invalid are rejected by the schema rather
   than left to prose: `HasDuration` requires `duration`; `grantedTags` on an `Instant` effect is
   invalid (§9.7); a controller requires a name (§4.6).
7. **Examples.** Run the validators and report their output:
   ```bash
   python3 scripts/validate_schema_examples.py
   python3 scripts/check_example_references.py
   python3 scripts/run_conformance.py
   ```
   Then read the examples for what a validator cannot see: a comment that describes behaviour
   the entity does not have under the spec.
8. **Spec and schema field names.** For each schema, every field the spec's prose and examples
   use exists in the schema, and every schema field is described in the cited section.

**Report only what you can show.** Every finding quotes the file and line it comes from, or the
validator output that demonstrates it. If a category turns up nothing, say "no finding" for it:
a clean result is a valid outcome, and an invented finding is worse than none.

### Report format

- Severity levels: CRITICAL (breaks validation), HIGH (semantic inconsistency), MEDIUM (missing
  feature), LOW (style or documentation).
- For each finding: the issue, the files affected, and a concrete fix.
- A summary table at the top with counts by severity.
- Recommendations ordered by priority: immediate, short-term, medium-term.
