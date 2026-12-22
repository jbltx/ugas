#!/usr/bin/env python3
"""Generate the schema reference bundled with the ugas-schema-author skill.

`.claude/skills/ugas-schema-author/references/schemas.md` is what the skill reads
instead of the schemas themselves, so it has to say exactly what `schemas/` says.
This script builds it from `schemas/*.yaml` (and one worked example per schema
from `schemas/examples/`), verbatim: nothing in the reference is written by hand.

The sources name the published site through the `%%UGAS_VERSION%%` placeholder;
it is copied through unchanged, so the reference never carries a concrete version.

Usage:
    build_skill_schema_reference.py            # rewrite the reference
    build_skill_schema_reference.py --check    # exit 1 when the committed file differs
    build_skill_schema_reference.py [--check] [repo-root]
"""
from __future__ import annotations

import difflib
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

OUTPUT = Path(".claude/skills/ugas-schema-author/references/schemas.md")

# Reading order: the four pillars (a curve follows the effect that reads it), the
# controller that ties them together, input, scene composition, then the two save
# documents. A schema that is not listed here is appended in name
# order, so a new schema appears in the reference without touching this script.
#
# Each entry: schema stem -> (title, the spec section that defines it, one line on
# what a document of this type is, example file under schemas/examples/ or None).
SCHEMAS: dict[str, tuple[str, str, str, str | None]] = {
    "attribute_set": (
        "Attribute Set", "§5, §6",
        "A named group of Attributes that a Gameplay Controller registers together. An "
        "Attribute (one numeric gameplay value with a Base Value and a Current Value, §5) is "
        "written here, as a member of a set, and nowhere else: there is no attribute document.",
        "combat_stats_attribute_set.yaml",
    ),
    "gameplay_tag": (
        "Gameplay Tag (tag registry)", "§7",
        "The registry of hierarchical tags every other entity refers to.",
        "tag_registry.yaml",
    ),
    "gameplay_effect": (
        "Gameplay Effect", "§9",
        "The only way to change Attributes and Tags: modifiers, duration, period, tag and ability grants.",
        "lava_burn_effect.yaml",
    ),
    "curve": (
        "Curve", "§9.4.2",
        "A named table of points that a ScalableFloat magnitude reads at the effect's level.",
        "damage_by_level_curve.yaml",
    ),
    "gameplay_ability": (
        "Gameplay Ability", "§8, §10.7–10.8",
        "An activatable action: activation tags, cost, cooldown and a task sequence.",
        "fireball_ability.yaml",
    ),
    "gameplay_controller": (
        "Gameplay Controller", "§4",
        "An actor's configuration: what a GC is created from (§4.6). A save is a gc_snapshot.",
        "arena_controllers.yaml",
    ),
    "input_action": (
        "Input Action", "§11",
        "A device-independent input verb.",
        "fire_action.yaml",
    ),
    "input_modifier": (
        "Input Modifier", "§11",
        "A reusable transformation of an input value (dead zone, scale, curve).",
        "stick_deadzone_modifier.yaml",
    ),
    "input_mapping": (
        "Input Mapping", "§11",
        "Bindings from physical inputs to Input Actions for one device family.",
        "onfoot_pc_mapping.yaml",
    ),
    "input_action_set": (
        "Input Action Set", "§11",
        "A group of Input Actions enabled together, gated by tags.",
        "onfoot_action_set.yaml",
    ),
    "scene": (
        "Scene", "§18",
        "Controller placements, regions and spawn points composed into a world.",
        "arena_scene.yaml",
    ),
    "gc_snapshot": (
        "GC Snapshot (save)", "§14.2, §14.3",
        "A state document, not an entity: the saved state of one Gameplay Controller. A "
        "runtime writes it when it saves and reads it when it loads; an author never writes one.",
        None,
    ),
    "world_save": (
        "World Save (save)", "§14.6",
        "A state document, not an entity: the saved state of a whole world, one GC snapshot "
        "per instance. A runtime writes it; an author never writes one.",
        None,
    ),
}

HEADER = """\
# UGAS Schema Reference

<!-- GENERATED FILE. Do not edit.
     Source: schemas/*.yaml and schemas/examples/ in the UGAS repository.
     Regenerate: python3 scripts/build_skill_schema_reference.py
     Verify:     python3 scripts/build_skill_schema_reference.py --check -->

Every UGAS entity schema, verbatim, with one worked example each. When authoring an
entity, take field names, enums and constraints from here and nowhere else.

How to read it:

- **The schemas are closed.** Objects set `additionalProperties: false`, so a field
  that is not listed below is a validation error, not an extension point. The only
  open objects are the ones that say otherwise: maps keyed by a name (their
  `additionalProperties` gives the value type) and the scene's `metadata`.
- **Keys are camelCase** (`durationPolicy`, `grantedTags`) and enum values are
  case-sensitive PascalCase (`HasDuration`).
- **Every document names its type**, by `kind` (`kind: GameplayEffect`) or by
  `$schema`, the URL of its schema. With both, `kind` decides. A document with
  neither is invalid.
- **`%%UGAS_VERSION%%`** is the repository's version placeholder, copied through from
  the sources. Inside the UGAS repository it is what a `$schema` URL must contain; in
  any other project replace it with the concrete version being targeted: `latest` in
  `https://ugas.jbltx.com/versions.json`, exactly as spelled there, leading `v` included.
- **`description` fields cite the spec** (`§9.6`, `§10.8`). The schema says what is
  valid; the cited section says what it means at runtime.
- **The entities form one set.** A schema constrains one document; a name used in
  one document must also be declared in another: a tag in a tag registry (a
  `gameplay_tag` document), an attribute in an attribute set, an effect, an ability,
  an input action. That is checked across the whole set, not by a schema.
- **Validate what you write.** Outside the UGAS repository, run
  `python3 <this skill's directory>/scripts/validate_dir.py <directory of the entity files>`.
  It checks every document against these schemas and every name against the set, and
  the set is done when it reports `all_valid: true`. A field that reads as natural can
  still be missing from a schema (a tag registry has no `metadata`; each tag carries
  its own `description`): the validator tells.
"""


def anchor(title: str) -> str:
    """The GitHub-style heading anchor for a `## title` heading."""
    kept = [c for c in title.lower() if c.isalnum() or c in " -"]
    return "".join(kept).replace(" ", "-")


def fenced(text: str) -> str:
    return "```yaml\n" + text.rstrip("\n") + "\n```\n"


def build(root: Path) -> str:
    schema_dir = root / "schemas"
    stems = sorted(p.stem for p in schema_dir.glob("*.yaml"))
    if not stems:
        raise SystemExit(f"error: no schemas found in {schema_dir}")
    missing = [s for s in SCHEMAS if s not in stems]
    if missing:
        raise SystemExit(
            "error: listed in SCHEMAS but absent from schemas/: " + ", ".join(missing)
        )
    ordered = [s for s in SCHEMAS if s in stems] + [s for s in stems if s not in SCHEMAS]

    entries = []
    for stem in ordered:
        title, section, summary, example = SCHEMAS.get(
            stem, (stem.replace("_", " ").title(), "", "", None)
        )
        entries.append((stem, title, section, summary, example))

    out = [HEADER, "\n## Contents\n\n"]
    out.append(f"{len(entries)} schemas:\n\n")
    for n, (stem, title, section, _summary, _example) in enumerate(entries, 1):
        where = f" — {section}" if section else ""
        out.append(f"{n}. [{title}](#{anchor(title)}) — `schemas/{stem}.yaml`{where}\n")

    for stem, title, section, summary, example in entries:
        out.append(f"\n---\n\n## {title}\n\n")
        if summary:
            out.append(f"{summary}\n\n")
        spec = f" Spec: {section}." if section else ""
        out.append(
            f"Schema id: `https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/{stem}.json`.{spec}\n\n"
        )
        out.append(f"### Schema (`schemas/{stem}.yaml`)\n\n")
        out.append(fenced((schema_dir / f"{stem}.yaml").read_text(encoding="utf-8")))
        if example:
            example_path = schema_dir / "examples" / example
            if not example_path.is_file():
                raise SystemExit(f"error: example not found: {example_path}")
            out.append(f"\n### Example (`schemas/examples/{example}`)\n\n")
            out.append(fenced(example_path.read_text(encoding="utf-8")))
    return "".join(out)


def main(argv: list[str]) -> int:
    args = [a for a in argv if a != "--check"]
    check = len(args) != len(argv)
    if len(args) > 1 or any(a.startswith("-") for a in args):
        print(__doc__.strip().split("Usage:")[1].strip(), file=sys.stderr)
        return 2
    root = Path(args[0]).resolve() if args else ROOT
    target = root / OUTPUT
    expected = build(root)

    if not check:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(expected, encoding="utf-8")
        print(f"wrote {OUTPUT}")
        return 0

    actual = target.read_text(encoding="utf-8") if target.is_file() else ""
    if actual == expected:
        print(f"{OUTPUT} is up to date")
        return 0
    diff = difflib.unified_diff(
        actual.splitlines(), expected.splitlines(),
        f"{OUTPUT} (committed)", f"{OUTPUT} (generated)", lineterm="", n=2,
    )
    for line in list(diff)[:60]:
        print(line, file=sys.stderr)
    print(
        f"error: {OUTPUT} is out of date with schemas/. "
        "Run: python3 scripts/build_skill_schema_reference.py",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
