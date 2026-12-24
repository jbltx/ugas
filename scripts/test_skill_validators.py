#!/usr/bin/env python3
"""Regression tests for the validator each authoring skill ships.

A skill is used in a project that has nothing of UGAS, so its validator must need
only Python with PyYAML and jsonschema: no Node, no npm package, no repository
script. This suite runs each skill's own copy the way an agent does, as a
subprocess with an empty PATH, on the authoring eval reference solutions and on
the same sets broken one way at a time.
"""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_schema_bundle import build  # noqa: E402
import sync_skill_scripts  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SKILLS = ("gameplay-creator-assistant", "ugas-schema-author")
PLACEHOLDER = "%%UGAS_VERSION%%"
VERSION = "v0.0.0-test"
REFERENCES = sorted((ROOT / "evals" / "authoring" / "tasks").glob("*/reference/ugas/*/entities"))


def validator(skill: str) -> Path:
    return ROOT / ".claude" / "skills" / skill / "scripts" / "validate_dir.py"


class Workspace(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        self.bundle = self.tmp / "bundle.json"
        self.bundle.write_text(json.dumps(build(ROOT / "schemas", VERSION)), encoding="utf-8")

    def entities(self, task: str, version: str = VERSION) -> Path:
        """A copy of one task's reference solution, as a consumer project holds it."""
        source = next(p for p in REFERENCES if p.parents[3].name == task)
        target = self.tmp / task / "entities"
        shutil.copytree(source, target)
        for path in target.iterdir():
            path.write_text(path.read_text(encoding="utf-8").replace(PLACEHOLDER, version), encoding="utf-8")
        return target

    def edit(self, path: Path, old: str, new: str) -> None:
        text = path.read_text(encoding="utf-8")
        self.assertIn(old, text, path.name)
        path.write_text(text.replace(old, new), encoding="utf-8")

    def validate(self, skill: str, directory: Path, *args: str, script: Path | None = None):
        """Run the skill's validator with nothing on PATH; return (exit status, report)."""
        result = subprocess.run(
            [sys.executable, str(script or validator(skill)), str(directory), "--json", *args],
            capture_output=True, text=True, cwd=self.tmp, env={**os.environ, "PATH": ""}, check=False,
        )
        report = json.loads(result.stdout) if result.stdout.strip() else {"error": result.stderr}
        return result.returncode, report

    def messages(self, report: dict) -> str:
        return "\n".join(f"{f['path']}: {f['message']}" for f in report["failures"])


class ValidatorTests(Workspace):
    def test_every_reference_solution_is_valid_and_its_references_are_checked(self):
        self.assertGreaterEqual(len(REFERENCES), 13)
        for skill in SKILLS:
            for source in REFERENCES:
                task = source.parents[3].name
                with self.subTest(skill=skill, task=task):
                    status, report = self.validate(skill, self.entities(task), "--bundle", str(self.bundle))
                    self.assertEqual((status, report.get("failures")), (0, []), report)
                    self.assertEqual(report["references"], "checked")
                    self.assertEqual(report["version"], VERSION)
                shutil.rmtree(self.tmp / task)

    def test_a_name_that_is_not_declared_fails_without_node(self):
        cases = [
            ("burn", "tag_registry.yaml", None, None, "no tag registry"),
            ("stun-immunity", "tag_registry.yaml", "Status.Immune.Stun", "Status.Immune.Root",
             "tag 'Status.Immune.Stun' is not in the tag registry"),
            ("fireball", "ability_fireball.yaml", "cost: GE_FireballCost", "cost: GE_Missing",
             "cost 'GE_Missing' names no effect"),
            ("knight-loadout", "gameplay_controller.yaml", "effectClass: GE_PlateArmor", "effectClass: GE_Missing",
             "startupEffects.effectClass 'GE_Missing' names no effect"),
            ("poison-dot", "effect_poison.yaml", "attribute: Health", "attribute: Vitality",
             "modifiers.attribute 'Vitality' names no attribute"),
        ]
        for skill in SKILLS:
            for task, name, old, new, expected in cases:
                with self.subTest(skill=skill, task=task, file=name):
                    directory = self.entities(task)
                    if old is None:
                        (directory / name).unlink()
                    else:
                        self.edit(directory / name, old, new)
                    status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                    self.assertEqual(status, 1, report)
                    self.assertEqual(report["references"], "checked")
                    self.assertIn(expected, self.messages(report))
                shutil.rmtree(self.tmp / task)

    def test_the_short_forms_are_valid_and_their_names_are_checked(self):
        for skill in SKILLS:
            with self.subTest(skill=skill):
                directory = self.entities("knight-loadout")
                controller = directory / "gameplay_controller.yaml"
                self.edit(controller, "ownerActor:\n  actorId: Knight_01\n  actorType: Knight\n", "")
                self.edit(controller, "  - effectClass: GE_PlateArmor", "  - GE_PlateArmor")
                self.edit(directory / "tag_registry.yaml", "  - tag: Class.Knight\n    description: Owned by every knight",
                          "  - Class.Knight")
                self.edit(directory / "effect_plate_armor.yaml",
                          "magnitude:\n      type: ScalableFloat\n      value: 20.0", "magnitude: 20")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual((status, report.get("failures")), (0, []), report)
                self.assertEqual(report["references"], "checked")

                self.edit(controller, "  - GE_PlateArmor", "  - GE_Missing")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual(status, 1, report)
                self.assertIn("startupEffects.effectClass 'GE_Missing' names no effect", self.messages(report))
            shutil.rmtree(self.tmp / "knight-loadout")

    def test_the_step_three_short_forms_are_valid_and_their_names_are_checked(self):
        for skill in SKILLS:
            with self.subTest(skill=skill):
                directory = self.entities("fireball")
                ability = directory / "ability_fireball.yaml"
                self.edit(ability, "tasks:\n  - type: ApplyEffectToTarget\n    params:\n      effectClass: GE_FireballDamage",
                          "effects:\n  - {effect: GE_FireballDamage, target: Target}")
                self.edit(ability, f"$schema: https://ugas.jbltx.com/{VERSION}/schemas/gameplay_ability.json",
                          "kind: Ability")
                cost = directory / "effect_fireball_cost.yaml"
                self.edit(cost, "durationPolicy: Instant\n", "")
                self.edit(cost, f"$schema: https://ugas.jbltx.com/{VERSION}/schemas/gameplay_effect.json",
                          "kind: Effect")
                self.edit(directory / "effect_fireball_cooldown.yaml", "durationPolicy: HasDuration\n", "")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual((status, report.get("failures")), (0, []), report)
                self.assertEqual(report["references"], "checked")

                self.edit(ability, "effect: GE_FireballDamage", "effect: GE_Missing")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual(status, 1, report)
                self.assertIn("effects.effect 'GE_Missing' names no effect", self.messages(report))
            shutil.rmtree(self.tmp / "fireball")

    def test_effects_beside_tasks_and_a_lone_period_get_hints(self):
        for skill in SKILLS:
            with self.subTest(skill=skill):
                directory = self.entities("fireball")
                self.edit(directory / "ability_fireball.yaml", "tasks:\n", "effects: [GE_FireballDamage]\ntasks:\n")
                self.edit(directory / "effect_fireball_cost.yaml", "durationPolicy: Instant\n", "period: 1\n")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual(status, 1, report)
                messages = self.messages(report)
                self.assertIn("(write effects or tasks, not both)", messages)
                self.assertIn("(an effect with a period writes a duration or durationPolicy: Infinite)", messages)
            shutil.rmtree(self.tmp / "fireball")

    def test_the_step_five_short_forms_are_valid_and_their_names_are_checked(self):
        for skill in SKILLS:
            with self.subTest(skill=skill):
                directory = self.entities("fireball")
                cooldown = directory / "effect_fireball_cooldown.yaml"
                self.edit(cooldown, "durationPolicy: HasDuration\nduration:\n  type: ScalableFloat\n  value: 4.0\n",
                          "description: The wait before the next cast\nduration: 4\n")
                cost = directory / "effect_fireball_cost.yaml"
                self.edit(cost, "attribute: Mana", "attribute: MageAttributes.Mana")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual((status, report.get("failures")), (0, []), report)
                self.assertEqual(report["references"], "checked")

                self.edit(cost, "attribute: MageAttributes.Mana", "attribute: Wallet.Mana")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual(status, 1, report)
                self.assertIn("modifiers.attribute 'Wallet.Mana' names set 'Wallet', which is not defined",
                              self.messages(report))
            shutil.rmtree(self.tmp / "fireball")

    def test_the_three_shapes_are_read_with_notes_and_their_near_misses_get_hints(self):
        # Tolerated spellings: the schemas refuse them, the validator rewrites them and notes them.
        for skill in SKILLS:
            with self.subTest(skill=skill):
                directory = self.entities("fireball")
                attribute_set = directory / "attribute_set.yaml"
                controller = directory / "gameplay_controller.yaml"
                self.edit(attribute_set, "attributes:\n  - name: MaxHealth\n    defaultBaseValue: 100.0\n",
                          "attributes:\n  MaxHealth:\n    default: 100.0\n")
                for name in ("Health", "MaxMana", "Mana"):
                    self.edit(attribute_set, f"  - name: {name}\n    defaultBaseValue: 100.0\n",
                              f"  {name}:\n    default: 100.0\n")
                self.edit(controller, "  - name: MageAttributes\n    attributes:\n", "  - set: MageAttributes\n    initial:\n")
                for name in ("MaxHealth", "Health", "MaxMana", "Mana"):
                    self.edit(controller, f"      - name: {name}\n        baseValue: 100.0\n",
                              f"      MageAttributes.{name}: 100.0\n")
                self.edit(directory / "tag_registry.yaml", "  - tag: Ability.Type.Spell", "  - name: Ability.Type.Spell")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual((status, report.get("failures")), (0, []), report)
                self.assertEqual(report["references"], "checked")

                self.edit(attribute_set, "  MaxHealth:\n    default: 100.0\n    category: Statistic\n", "  MaxHealth: 100\n")
                self.edit(controller, "  - set: MageAttributes\n", "  - set: MageAttributes\n    name: MageAttributes\n")
                self.edit(directory / "tag_registry.yaml", "  - name: Ability.Type.Spell", "  - name: Ability.Type.Spell\n    tag: Ability.Type.Spell")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual(status, 1, report)
                messages = self.messages(report)
                self.assertIn("(write attributes as a list: - {name: Health, defaultBaseValue: 100})", messages)
                self.assertIn("(write name, not set)", messages)
                self.assertIn("(write tag, not name)", messages)
            shutil.rmtree(self.tmp / "fireball")

    def test_a_period_written_twice_and_a_policy_as_duration_get_hints(self):
        for skill in SKILLS:
            with self.subTest(skill=skill):
                directory = self.entities("fireball")
                self.edit(directory / "effect_fireball_cooldown.yaml",
                          "durationPolicy: HasDuration\nduration:\n  type: ScalableFloat\n  value: 4.0\n",
                          "duration: 4\nperiod: {period: 1, seconds: 1}\n")
                self.edit(directory / "effect_fireball_cost.yaml", "durationPolicy: Instant\n", "duration: instant\n")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual(status, 1, report)
                messages = self.messages(report)
                self.assertIn("(write period, not seconds)", messages)
                self.assertIn("(write durationPolicy: Instant)", messages)
            shutil.rmtree(self.tmp / "fireball")

    def test_an_unknown_kind_still_gets_its_body_checked_against_its_schema(self):
        for skill in SKILLS:
            with self.subTest(skill=skill):
                directory = self.entities("fireball")
                cost = directory / "effect_fireball_cost.yaml"
                self.edit(cost, "name: GE_FireballCost", "kind: Cue\nname: GE_FireballCost")
                self.edit(cost, "operation: Add", "operation: Plus")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual(status, 1, report)
                messages = self.messages(report)
                self.assertIn("kind 'Cue' is not a UGAS document type", messages)
                self.assertIn("'Plus' is not one of", messages)
            shutil.rmtree(self.tmp / "fireball")

    def test_a_document_must_name_its_schema_with_a_concrete_version(self):
        skill = SKILLS[1]
        # No `kind` and no `$schema` anywhere: there is no version to fetch a bundle for,
        # and the report says what to fix instead of only failing to run.
        directory = self.entities("stun-immunity")
        for path in directory.iterdir():
            lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
            path.write_text("".join(line for line in lines if not line.startswith("$schema:")), encoding="utf-8")
        status, report = self.validate(skill, directory)
        self.assertEqual(status, 1, report)
        self.assertIn("no kind and no $schema", self.messages(report))
        self.assertIn("schema validation did not run", self.messages(report))
        self.assertEqual(report["bundle"], "none")
        shutil.rmtree(self.tmp / "stun-immunity")

        directory = self.entities("stun-immunity", PLACEHOLDER)
        status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
        self.assertEqual(status, 1, report)
        self.assertIn("placeholder", self.messages(report))
        self.assertEqual(self.validate(skill, directory, "--bundle", str(self.bundle), "--allow-placeholder")[0], 0)
        shutil.rmtree(self.tmp / "stun-immunity")

        directory = self.entities("stun-immunity")
        self.edit(directory / "effect_stun.yaml", VERSION, "v0.0.0-other")
        status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
        self.assertEqual(status, 1, report)
        self.assertIn("different versions", self.messages(report))
        shutil.rmtree(self.tmp / "stun-immunity")

        directory = self.entities("stun-immunity", "latest")
        status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
        self.assertEqual(status, 1, report)
        self.assertIn(f"documents target latest but the bundle is {VERSION}", self.messages(report))
        # No Multiply in this set: the mismatch says nothing about it.
        self.assertNotIn("ugas-migrate multiply", self.messages(report))

    def test_a_version_mismatch_with_a_multiply_says_how_to_convert(self):
        # A Multiply magnitude changed meaning (§5.3): a set from an earlier draft that holds one
        # is told to convert, not to edit the version.
        directory = self.entities("freeze-beats-slow", "v0.0.0-older")
        status, report = self.validate(SKILLS[1], directory, "--bundle", str(self.bundle))
        self.assertEqual(status, 1, report)
        self.assertIn(f"documents target v0.0.0-older but the bundle is {VERSION}", self.messages(report))
        messages = self.messages(report)
        self.assertIn("In earlier drafts a `Multiply` magnitude was a bonus: `0.5` meant +50%; it is now a factor: `1.5`", messages)
        self.assertIn(f"`ugas-migrate multiply --from v0.0.0-older {directory}`", messages)

    def test_a_static_multiply_factor_below_0_of_0_or_of_1_gets_a_note(self):
        # The reference checker's three notes come out of validate_dir.py too, in its words,
        # and never fail the set.
        for skill in SKILLS:
            for value, words in (("-0.5", "has a negative factor"), ("0", "has factor 0"), ("1", "has factor 1"), ("1.5", None)):
                directory = self.entities("freeze-beats-slow")
                self.edit(directory / "effect_sprint.yaml", "value: 1.5", f"value: {value}")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual(status, 0, report)
                notes = [n["message"] for n in report["notes"] if ": Multiply on" in n["message"]]
                if words is None:
                    self.assertEqual(notes, [], value)
                else:
                    self.assertEqual(len(notes), 1, report)
                    self.assertIn(f": Multiply on MoveSpeed {words}", notes[0])
                    self.assertTrue(notes[0].startswith("GE_"), notes[0])
                shutil.rmtree(self.tmp / "freeze-beats-slow")
            directory = self.entities("freeze-beats-slow")
            self.edit(directory / "effect_sprint.yaml", "value: 1.5", "value: 1")
            out = subprocess.run(
                [sys.executable, str(validator(skill)), str(directory), "--bundle", str(self.bundle)],
                capture_output=True, text=True, cwd=self.tmp, env={**os.environ, "PATH": ""}, check=False,
            ).stdout
            self.assertRegex(out, r"NOTE .*effect_sprint\.yaml: \S+: Multiply on MoveSpeed has factor 1: it changes nothing\. \+100% is 2")
            shutil.rmtree(self.tmp / "freeze-beats-slow")

    def test_a_tolerated_spelling_gets_a_note_and_never_fails(self):
        # A root id, op and a lower-case operation are valid; each gets a note naming the
        # format's spelling. A form the format teaches (a number magnitude) gets none.
        for skill in SKILLS:
            with self.subTest(skill=skill):
                directory = self.entities("poison-dot")
                effect = directory / "effect_poison.yaml"
                self.edit(effect, "name: GE_Poison", "id: GE_Poison")
                self.edit(effect, "operation: Add", "op: add")
                self.edit(effect, "magnitude:\n      type: ScalableFloat\n      value: -8.0", "magnitude: -8")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual((status, report["failures"], report["all_valid"]), (0, [], True), report)
                notes = [n["message"] for n in report["notes"] if "tolerated" in n["message"]]
                self.assertEqual(notes, [
                    "gameplay_effect GE_Poison: 'id' is a tolerated spelling; the format's key is 'name'",
                    "gameplay_effect GE_Poison: 'op' at modifiers[0] is a tolerated spelling; the format's key is 'operation'",
                    "gameplay_effect GE_Poison: 'add' at modifiers[0].op is a tolerated spelling; the format's value is 'Add'",
                ])
                out = subprocess.run(
                    [sys.executable, str(validator(skill)), str(directory), "--bundle", str(self.bundle)],
                    capture_output=True, text=True, cwd=self.tmp, env={**os.environ, "PATH": ""}, check=False,
                )
                self.assertEqual(out.returncode, 0, out.stdout)
                self.assertRegex(out.stdout, r"NOTE .*effect_poison\.yaml: gameplay_effect GE_Poison: 'op' at modifiers\[0\] is a tolerated spelling")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle), "--strict")
                self.assertEqual(status, 1, report)
                self.assertIn("'id' is a tolerated spelling; the format's key is 'name' (--strict)", self.messages(report))
                shutil.rmtree(self.tmp / "poison-dot")

    def test_strict_fails_only_on_a_tolerated_spelling(self):
        # A Multiply note is not a tolerated spelling: --strict lets the set pass.
        for skill in SKILLS:
            with self.subTest(skill=skill):
                directory = self.entities("freeze-beats-slow")
                self.edit(directory / "effect_sprint.yaml", "value: 1.5", "value: 1")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle), "--strict")
                self.assertTrue(any(": Multiply on" in n["message"] for n in report["notes"]), report)
                self.assertEqual((status, report["failures"]), (0, []), report)
                self.edit(directory / "effect_sprint.yaml", "operation: Multiply", "op: Multiply")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle), "--strict")
                self.assertEqual(status, 1, report)
                self.assertEqual([f["message"] for f in report["failures"] if "(--strict)" in f["message"]],
                                 [f["message"] for f in report["failures"]], report)
                self.assertIn("'op' at modifiers[0] is a tolerated spelling", self.messages(report))
                shutil.rmtree(self.tmp / "freeze-beats-slow")

    def test_every_tolerated_spelling_of_the_checker_gets_its_note(self):
        sys.path.insert(0, str(ROOT / "scripts"))
        import check_example_references as checker
        entities = {
            "attribute_set": [("a.yaml", {"id": "Vitals", "attributes": {"Health": {"default": 1}, "Mana": {"base": 1}}}),
                              ("b.yaml", {"name": "Stats", "attributes": [{"name": "Stamina", "initial": 1}]})],
            "gameplay_controller": [("c.yaml", {"name": "GC_Hero", "attributeSets": ["Movement", {"set": "Vitals", "initial": {"Health": 1}}]})],
            "gameplay_tag": [("d.yaml", {"tags": ["State.Alive", {"name": "State.Stunned"}]})],
            "gameplay_effect": [("e.yaml", {"name": "GE_Burn", "duration": {"policy": "HasDuration", "seconds": 5},
                                            "period": {"seconds": 1}, "modifiers": [
                                                {"attribute": "Health", "operation": "multiply", "magnitude": 2},
                                                {"attribute": "Health", "operation": "Add", "magnitude": 2}]})],
        }
        tail = "is a tolerated spelling; the format's"
        self.assertEqual(checker.form_notes(entities), [
            f"a.yaml: attribute_set Vitals: 'id' {tail} key is 'name'",
            f"a.yaml: attribute_set Vitals: 'attributes' {tail} form is a list of attributes, each with its 'name'",
            f"a.yaml: attribute_set Vitals: 'default' at attributes.Health {tail} key is 'defaultBaseValue'",
            f"a.yaml: attribute_set Vitals: 'base' at attributes.Mana {tail} key is 'defaultBaseValue'",
            f"b.yaml: attribute_set Stats: 'initial' at attributes[0] {tail} key is 'defaultBaseValue'",
            f"c.yaml: gameplay_controller GC_Hero: 'set' at attributeSets[1] {tail} key is 'name'",
            f"c.yaml: gameplay_controller GC_Hero: 'initial' at attributeSets[1] {tail} key is 'attributes'",
            f"d.yaml: gameplay_tag (unnamed): 'name' at tags[1] {tail} key is 'tag'",
            f"e.yaml: gameplay_effect GE_Burn: 'duration' {tail} keys are 'durationPolicy' and 'duration'",
            f"e.yaml: gameplay_effect GE_Burn: 'seconds' at period {tail} key is 'period'",
            f"e.yaml: gameplay_effect GE_Burn: 'multiply' at modifiers[0].operation {tail} value is 'Multiply'",
        ])

    def test_a_schema_error_is_still_reported(self):
        directory = self.entities("poison-dot")
        self.edit(directory / "effect_poison.yaml", "durationPolicy: HasDuration", "durationPolicy: Sometimes")
        status, report = self.validate(SKILLS[1], directory, "--bundle", str(self.bundle))
        self.assertEqual(status, 1, report)
        self.assertIn("durationPolicy", self.messages(report))

    def test_an_effect_may_carry_display_metadata_and_nothing_else_under_it(self):
        directory = self.entities("poison-dot")
        effect = directory / "effect_poison.yaml"
        effect.write_text(effect.read_text() + "metadata:\n  displayName: Poisoned\n  description: Loses Health every second\n")
        status, report = self.validate(SKILLS[1], directory, "--bundle", str(self.bundle))
        self.assertEqual(status, 0, report)
        effect.write_text(effect.read_text() + "  rarity: Common\n")
        status, report = self.validate(SKILLS[1], directory, "--bundle", str(self.bundle))
        self.assertEqual(status, 1, report)
        self.assertIn("rarity", self.messages(report))

    def test_op_and_a_lower_case_operation_are_read_and_their_near_misses_get_hints(self):
        # Tolerated spellings of a modifier's operation (§9.4): op, and a lower-case first letter.
        # An op whose value is no operation is left as written, so the schema refuses it.
        for skill in SKILLS:
            with self.subTest(skill=skill):
                directory = self.entities("poison-dot")
                effect = directory / "effect_poison.yaml"
                self.edit(effect, "operation: Add", "op: add")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual(status, 0, report)
                for written, expected in (("op: set", "(write operation for 'op')"), ("operation: mul", "(write Multiply)"),
                                          ("operation: addpost", "(write AddPost)"), ("operation: ADD", "(write Add)"),
                                          ("op: Add\n    operation: Add", "(write operation, not op)")):
                    effect.write_text(effect.read_text(encoding="utf-8").replace("op: add", written), encoding="utf-8")
                    status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                    self.assertEqual(status, 1, report)
                    self.assertIn(expected, self.messages(report))
                    effect.write_text(effect.read_text(encoding="utf-8").replace(written, "op: add"), encoding="utf-8")
                shutil.rmtree(self.tmp / "poison-dot")

    def test_a_lower_case_multiply_gets_the_notes_and_the_version_hint(self):
        directory = self.entities("freeze-beats-slow", "v0.0.0-older")
        self.edit(directory / "effect_sprint.yaml", "operation: Multiply", "op: multiply")
        status, report = self.validate(SKILLS[1], directory, "--bundle", str(self.bundle))
        self.assertEqual(status, 1, report)
        self.assertIn("In earlier drafts a `Multiply` magnitude was a bonus", self.messages(report))
        shutil.rmtree(self.tmp / "freeze-beats-slow")
        directory = self.entities("freeze-beats-slow")
        self.edit(directory / "effect_sprint.yaml", "operation: Multiply", "op: multiply")
        self.edit(directory / "effect_sprint.yaml", "value: 1.5", "value: 0")
        status, report = self.validate(SKILLS[1], directory, "--bundle", str(self.bundle))
        self.assertEqual(status, 0, report)
        notes = [n["message"] for n in report["notes"] if ": Multiply on" in n["message"]]
        self.assertEqual(len(notes), 1, report)
        self.assertIn(": Multiply on MoveSpeed has factor 0", notes[0])
        shutil.rmtree(self.tmp / "freeze-beats-slow")

    def test_a_wrong_key_gets_a_did_you_mean_hint(self):
        directory = self.entities("poison-dot")
        effect = directory / "effect_poison.yaml"
        self.edit(effect, "name: GE_Poison", "Name: GE_Poison\ncues: [A.B]")
        attributes = directory / "attribute_set.yaml"
        self.edit(attributes, "    defaultBaseValue: 100.0\n", "    initialValue: 100.0\n    Clamping: {Min: 0, Max: 100}\n")
        status, report = self.validate(SKILLS[1], directory, "--bundle", str(self.bundle))
        self.assertEqual(status, 1, report)
        self.assertEqual(set(report), {"directory", "bundle", "version", "documents", "references",
                                       "failures", "notes", "all_valid"})
        messages = self.messages(report)
        for expected in ("did you mean name for 'Name'",
                         "did you mean gameplayCues for 'cues'",
                         "write defaultBaseValue for 'initialValue'",
                         "did you mean min and max for 'Clamping' directly on the attribute; there is no clamping block"):
            self.assertIn(expected, messages)

    def test_an_old_pascal_case_document_gets_the_new_names_as_hints(self):
        directory = self.entities("stun-immunity")
        controller = directory / "gameplay_controller.yaml"
        text = controller.read_text(encoding="utf-8")
        self.assertIn("\nname: ", text)
        controller.write_text(text.replace("\nname: ", "\nName: ", 1) + "GrantedAbilities: []\n", encoding="utf-8")
        ability = directory / "ability_strike.yaml"
        ability.write_text(
            f"$schema: https://ugas.jbltx.com/{VERSION}/schemas/gameplay_ability.json\n"
            "name: GA_Strike\nTags:\n  AbilityTags: [Status.Stunned]\nbIsRebindable: true\n",
            encoding="utf-8",
        )
        status, report = self.validate(SKILLS[0], directory, "--bundle", str(self.bundle))
        self.assertEqual(status, 1, report)
        messages = self.messages(report)
        for expected in ("did you mean name for 'Name'",
                         "did you mean abilities for 'GrantedAbilities', a list of {abilityClass: <ability>}",
                         "did you mean abilityTags, cancelAbilitiesWithTags, blockAbilitiesWithTags, "
                         "activationRequiredTags, activationBlockedTags and activationOwnedTags for 'Tags'"):
            self.assertIn(expected, messages)

    def test_a_document_may_name_its_type_by_kind(self):
        kinds = {"attribute_set": "AttributeSet", "gameplay_effect": "GameplayEffect",
                 "gameplay_controller": "GameplayController", "gameplay_tag": "TagRegistry"}
        for skill in SKILLS:
            with self.subTest(skill=skill):
                directory = self.entities("stun-immunity")
                for path in directory.iterdir():
                    lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
                    out = []
                    for line in lines:
                        if line.startswith("$schema:"):
                            line = f"kind: {kinds[line.rsplit('/', 1)[1].strip().removesuffix('.json')]}\n"
                        out.append(line)
                    path.write_text("".join(out), encoding="utf-8")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual((status, report.get("failures"), report.get("notes")), (0, [], []), report)
                self.assertEqual(report["references"], "checked")
                self.assertIsNone(report["version"])

                # With kind, a $schema that names another type is a note: kind decides.
                stun = directory / "effect_stun.yaml"
                stun.write_text(f"$schema: https://ugas.jbltx.com/{VERSION}/schemas/curve.json\n"
                                + stun.read_text(encoding="utf-8"), encoding="utf-8")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual((status, report.get("failures")), (0, []), report)
                self.assertEqual(len(report["notes"]), 1, report)
                self.assertIn("is not the canonical URL of kind GameplayEffect", report["notes"][0]["message"])

                # A kind that names no type fails, whatever $schema says.
                self.edit(stun, "kind: GameplayEffect", "kind: GameplayEfect")
                status, report = self.validate(skill, directory, "--bundle", str(self.bundle))
                self.assertEqual(status, 1, report)
                self.assertIn("kind 'GameplayEfect' is not a UGAS document type", self.messages(report))
                shutil.rmtree(self.tmp / "stun-immunity")

    def test_a_hint_never_turns_a_failure_into_a_pass(self):
        directory = self.entities("vigor")
        path = next(p for p in directory.iterdir() if "defaultBaseValue" in p.read_text())
        path.write_text(path.read_text().replace("defaultBaseValue:", "default_base_value:"))
        status, report = self.validate(SKILLS[0], directory, "--bundle", str(self.bundle))
        self.assertEqual(status, 1, report)
        self.assertFalse(report["all_valid"])
        self.assertIn("did you mean defaultBaseValue for 'default_base_value'", self.messages(report))

    def test_every_alias_target_exists_in_the_bundle_where_it_is_suggested(self):
        spec = importlib.util.spec_from_file_location("validate_dir", validator(SKILLS[0]))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        bundle = json.loads(self.bundle.read_text())

        def child(schema, key):
            schema = deref(schema)
            if key == "*":
                return deref(schema["items"])
            props = dict(schema.get("properties", {}))
            for part in schema.get("allOf", []):
                props.update(deref(part).get("properties", {}))
            self.assertIn(key, props)
            return props[key]

        def deref(schema):
            while "$ref" in schema:
                target = bundle
                for part in schema["$ref"].lstrip("#/").split("/"):
                    target = target[part]
                schema = target
            return schema

        for kind, places in module.ALIASES.items():
            for where, aliases in places.items():
                base = bundle["$defs"][kind]
                for part in filter(None, where.split("/")):
                    base = child(base, part)
                for key, targets in aliases.items():
                    for target in targets:
                        with self.subTest(kind=kind, where=where, key=key, target=target):
                            node = base
                            for part in target.split("."):
                                node = child(node, part)

    def test_the_reference_check_is_never_reported_as_passed_when_it_did_not_run(self):
        alone = self.tmp / "alone" / "validate_dir.py"
        alone.parent.mkdir()
        shutil.copy(validator(SKILLS[0]), alone)
        status, report = self.validate(SKILLS[0], self.entities("vigor"), "--bundle", str(self.bundle), script=alone)
        self.assertEqual(status, 0, report)
        self.assertTrue(report["references"].startswith("skipped:"), report["references"])

    def test_the_bundle_is_fetched_as_a_named_client(self):
        # The published site answers urllib's default User-Agent with HTTP 403.
        spec = importlib.util.spec_from_file_location("validate_dir", validator(SKILLS[0]))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        seen = []

        class Response:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def read(self, *args):
                return json.dumps({"$id": f"https://ugas.jbltx.com/{VERSION}/schemas/bundle.json"}).encode()

        def urlopen(request, timeout=None):
            seen.append(request)
            return Response()

        original = module.urllib.request.urlopen
        module.urllib.request.urlopen = urlopen
        try:
            bundle, source = module.find_bundle(self.tmp, None, VERSION)
        finally:
            module.urllib.request.urlopen = original
        self.assertEqual(source, f"https://ugas.jbltx.com/{VERSION}/schemas/bundle.json")
        self.assertEqual(seen[0].full_url, source)
        agent = seen[0].get_header("User-agent")
        self.assertTrue(agent and not agent.lower().startswith("python"), agent)


class SyncTests(Workspace):
    def copy_repo(self) -> Path:
        root = self.tmp / "repo"
        for source, copies in sync_skill_scripts.COPIES.items():
            for path in (source, *copies):
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy(ROOT / path, root / path)
        return root

    def sync(self, *args: str) -> int:
        import contextlib
        import io

        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return sync_skill_scripts.main(list(args))

    def test_the_committed_copies_match_their_sources(self):
        self.assertEqual(self.sync("--check"), 0)

    def test_an_edited_copy_or_source_is_reported_and_rewritten(self):
        root = self.copy_repo()
        self.assertEqual(self.sync("--check", str(root)), 0)
        for source, copies in sync_skill_scripts.COPIES.items():
            for edited in (source, copies[0]):
                with self.subTest(edited=edited.as_posix()):
                    with (root / edited).open("a", encoding="utf-8") as handle:
                        handle.write("# drift\n")
                    self.assertEqual(self.sync("--check", str(root)), 1)
                    self.assertEqual(self.sync(str(root)), 0)
                    self.assertEqual(self.sync("--check", str(root)), 0)

    def test_a_copy_says_where_it_comes_from(self):
        for source, copies in sync_skill_scripts.COPIES.items():
            for copy in copies:
                text = (ROOT / copy).read_text(encoding="utf-8")
                self.assertIn(f"GENERATED COPY of {source.as_posix()}", text)

    def test_a_missing_source_cannot_run(self):
        root = self.copy_repo()
        (root / next(iter(sync_skill_scripts.COPIES))).unlink()
        self.assertEqual(self.sync("--check", str(root)), 2)


class SkillTextTest(unittest.TestCase):
    """Both authoring skills carry the same core and stay short."""

    LIMITS = {"ugas-schema-author": 160, "gameplay-creator-assistant": 220}

    @staticmethod
    def core(skill: str) -> str:
        text = (ROOT / ".claude" / "skills" / skill / "SKILL.md").read_text(encoding="utf-8")
        start, end = "<!-- core:start -->", "<!-- core:end -->"
        if text.count(start) != 1 or text.count(end) != 1:
            raise AssertionError(f"{skill}/SKILL.md needs one {start} and one {end}")
        if text.index(end) < text.index(start):
            raise AssertionError(f"{skill}/SKILL.md has {end} before {start}")
        return text[text.index(start):text.index(end)]

    def test_each_core_block_is_marked_in_order(self):
        for skill in self.LIMITS:
            text = (ROOT / ".claude" / "skills" / skill / "SKILL.md").read_text(encoding="utf-8")
            start, end = text.find("<!-- core:start -->"), text.find("<!-- core:end -->")
            self.assertNotEqual(start, -1, f"{skill}/SKILL.md has no core start marker")
            self.assertNotEqual(end, -1, f"{skill}/SKILL.md has no core end marker")
            self.assertLess(start, end, f"{skill}/SKILL.md has its core markers swapped")

    def test_the_core_blocks_are_identical(self):
        self.assertEqual(self.core("ugas-schema-author"), self.core("gameplay-creator-assistant"))

    def test_each_skill_stays_within_its_line_limit(self):
        for skill, limit in self.LIMITS.items():
            lines = (ROOT / ".claude" / "skills" / skill / "SKILL.md").read_text(encoding="utf-8").splitlines()
            self.assertLessEqual(len(lines), limit, f"{skill}/SKILL.md has {len(lines)} lines")


if __name__ == "__main__":
    unittest.main()
