#!/usr/bin/env python3
"""Regression tests for the authoring eval grader and its task set.

The task set is only useful if a wrong answer fails. For every task this suite
re-authors the reference solution the way the task is easy to get wrong, and
requires the grader to reject it at the stage that should catch it.
"""
import contextlib
import io
import json
from pathlib import Path
import shutil
import tempfile
import unittest

from run_authoring_evals import (DEFAULT_TASKS, PLACEHOLDER, STAGES, TaskError, checkout_version,
                                 grade_entities, load_tasks, main, run)

VERSION = checkout_version()

# (task, reference file, text to replace, replacement, stages that must fail)
WRONG_ANSWERS = [
    ("poison-dot", "effect_poison.yaml", "executeOnApplication: false", "executeOnApplication: true", {"behaviour"}),
    ("poison-dot", "effect_poison.yaml", "RunInParallel", "RunInMerge", {"behaviour"}),
    ("poison-dot", "attribute_set.yaml", "    min: 0\n", "    min: -100\n", {"behaviour"}),
    ("regen-and-cap", "gameplay_controller.yaml", "startupEffects:\n  - effectClass: GE_HealthRegen\n", "", {"behaviour"}),
    ("regen-and-cap", "gameplay_controller.yaml", "baseValue: 80.0", "baseValue: 100.0", {"behaviour"}),
    ("regen-and-cap", "effect_health_regen.yaml", "executeOnApplication: false", "executeOnApplication: true", {"behaviour"}),
    ("haste-and-chill", "effect_haste.yaml", "    channel: Haste\n", "", {"behaviour"}),
    ("haste-and-chill", "effect_chill.yaml", "channel: Chill", "channel: Haste", {"behaviour"}),
    ("haste-and-chill", "effect_haste.yaml", "operation: Multiply", "operation: Add", {"behaviour"}),
    ("petrify", "effect_petrify.yaml", "operation: Override\n", "operation: Add\n", {"behaviour"}),
    ("petrify", "effect_petrify.yaml", "durationPolicy: HasDuration\nduration:\n  type: ScalableFloat\n  value: 3.0\n",
     "durationPolicy: Infinite\n", {"behaviour"}),
    ("vigor", "attribute_set.yaml", "max: MaxHealth", "max: 100", {"behaviour"}),
    ("vigor", "effect_vigor.yaml", "attribute: MaxHealth", "attribute: Health", {"behaviour"}),
    ("bleed", "effect_bleed.yaml", "maxInstances: 3\n", "", {"behaviour"}),
    ("bleed", "effect_bleed.yaml", "RunInParallel", "RunInSequence", {"behaviour"}),
    ("burn", "effect_burn.yaml", "RunInMerge", "RunInParallel", {"behaviour"}),
    ("burn", "effect_burn.yaml", "RunInMerge", "RunInSequence", {"behaviour"}),
    ("potion-queue", "effect_healing_potion.yaml", "RunInSequence", "RunInParallel", {"behaviour"}),
    ("potion-queue", "effect_healing_potion.yaml", "maxInstances: 2", "maxInstances: 3", {"behaviour"}),
    ("potion-queue", "effect_healing_potion.yaml", "maxInstances: 2", "maxInstances: 1", {"behaviour"}),
    ("stun-immunity", "effect_stun.yaml", "applicationBlockedTags:\n  - Status.Immune.Stun\n", "", {"entities", "behaviour"}),
    ("stun-immunity", "gameplay_controller.yaml", "ownedTags:\n  - State.Alive\n", "", {"behaviour"}),
    ("fireball", "effect_fireball_cost.yaml", "value: -30.0", "value: -20.0", {"behaviour"}),
    ("fireball", "effect_fireball_cost.yaml", "attribute: Mana", "attribute: Health", {"behaviour"}),
    ("fireball", "gameplay_controller.yaml", "abilities:\n  - abilityClass: GA_Fireball\n    level: 1\n", "", {"entities"}),
    ("fireball", "ability_fireball.yaml", "cost: GE_FireballCost\n", "", {"entities"}),
    ("knight-loadout", "gameplay_controller.yaml", "startupEffects:\n  - effectClass: GE_PlateArmor\n", "", {"entities", "behaviour"}),
    ("knight-loadout", "gameplay_controller.yaml", "baseValue: 10.0", "baseValue: 30.0", {"behaviour"}),
    ("permanent-upgrade", "effect_toughness.yaml", "durationPolicy: Instant", "durationPolicy: Infinite", {"entities", "behaviour"}),
    ("permanent-upgrade", "effect_toughness.yaml", "operation: Multiply", "operation: Add", {"behaviour"}),
    ("arena-brawler", "effects_combat.yaml", "applicationBlockedTags:\n  - State.Guarding\n", "", {"behaviour"}),
    ("arena-brawler", "gameplay_controller.yaml", "startupEffects:\n  - effectClass: GE_StaminaRegen\n", "", {"behaviour"}),
    ("arena-brawler", "effects_dash.yaml", "value: 0.5\n", "value: 5.0\n", {"behaviour"}),
    ("arena-brawler", "abilities.yaml", "cooldown: GE_GuardCooldown", "cooldown: GE_DashCooldown", {"entities"}),
    ("gear-and-blessing", "effect_blessing.yaml", "operation: AddPost", "operation: Add", {"behaviour"}),
    ("gear-and-blessing", "effect_rage.yaml", "operation: Multiply", "operation: Add", {"behaviour"}),
    ("gear-and-blessing", "effect_sword.yaml", "durationPolicy: Infinite", "durationPolicy: Instant", {"behaviour"}),
    ("freeze-beats-slow", "effect_frozen.yaml", "priority: 10\n", "", {"behaviour"}),
    ("freeze-beats-slow", "effect_frozen.yaml", "priority: 10", "priority: -1", {"behaviour"}),
    ("freeze-beats-slow", "effect_slowed.yaml", "operation: Override", "operation: Multiply", {"behaviour"}),
    ("renew", "effect_renew.yaml", "executeOnApplication: true", "executeOnApplication: false", {"behaviour"}),
    ("renew", "effect_renew.yaml", "value: 4.0", "value: 5.0", {"behaviour"}),
    ("renew", "effect_renew.yaml", "RunInParallel", "RunInMerge", {"behaviour"}),
    ("renew", "gameplay_controller.yaml", "baseValue: 40.0", "baseValue: 100.0", {"behaviour"}),
    ("ward", "effect_exploit_weakness.yaml", "  - State.Debuff\n",
     "  - State.Debuff.Poisoned\n  - State.Debuff.Weakened\n", {"entities", "behaviour"}),
    ("ward", "effect_exploit_weakness.yaml", "  - State.Debuff\n", "  - State.Debuff.Poisoned\n", {"entities", "behaviour"}),
    ("ward", "effect_weakened.yaml", "applicationBlockedTags:\n  - State.Buff.Warded\n", "", {"behaviour"}),
    ("ward", "effect_ward.yaml", "value: 5.0", "value: 50.0", {"behaviour"}),
    ("undying", "attribute_set.yaml", "min: HealthFloor", "min: 0", {"behaviour"}),
    ("undying", "attribute_set.yaml", "min: HealthFloor", "min: 1", {"behaviour"}),
    ("undying", "effect_undying.yaml", "attribute: HealthFloor", "attribute: Health", {"behaviour"}),
    ("undying", "effect_undying.yaml", "durationPolicy: HasDuration\nduration:\n  type: ScalableFloat\n  value: 5.0\n",
     "durationPolicy: Infinite\n", {"behaviour"}),
    ("mage-duel", "effects_mend.yaml", "executeOnApplication: true", "executeOnApplication: false", {"behaviour"}),
    ("mage-duel", "effects_debuffs.yaml", "priority: 10\n", "", {"behaviour"}),
    ("mage-duel", "effects_resources.yaml", "operation: AddPost", "operation: Add", {"behaviour"}),
    ("mage-duel", "effects_debuffs.yaml", "RunInMerge", "RunInParallel", {"behaviour"}),
    ("mage-duel", "effects_barrier.yaml", "  - State.Debuff\n", "  - State.Debuff.Burning\n", {"entities", "behaviour"}),
    ("mage-duel", "gameplay_controller.yaml", "startupEffects:\n  - effectClass: GE_ManaRegen\n", "", {"behaviour"}),
    ("mage-duel", "gameplay_controller.yaml", "ownedTags:\n  - Class.Mage\n", "", {"behaviour"}),
    ("mage-duel", "abilities.yaml", "cooldown: GE_MendCooldown", "cooldown: GE_FireballCooldown", {"entities"}),
]


def failed_stages(result):
    return {stage for stage in STAGES if result["stages"][stage]}


class AuthoringEvalTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.tmp = Path(self.directory.name)

    def outputs(self, concrete=True):
        """Every reference solution laid out the way agent outputs are."""
        root = self.tmp / "outputs"
        for task in load_tasks(DEFAULT_TASKS):
            shutil.copytree(task["directory"] / "reference", root / task["id"])
        if concrete:
            for path in root.rglob("*.yaml"):
                path.write_text(path.read_text().replace(PLACEHOLDER, VERSION))
        return root

    def entity_file(self, outputs, task, name):
        return next((outputs / task / "ugas").glob(f"*/entities/{name}"))

    def test_every_reference_solution_passes(self):
        report = run()
        self.assertEqual(report["mode"], "reference")
        self.assertGreaterEqual(report["total"], 12)
        for result in report["tasks"]:
            with self.subTest(task=result["id"]):
                self.assertTrue(result["passed"], result["stages"])
                self.assertEqual(result["checks_passed"], result["checks_total"])
                self.assertGreater(result["checks_total"], 0)

    def test_outputs_need_a_concrete_version(self):
        report = run(outputs=self.outputs(concrete=False))
        for result in report["tasks"]:
            with self.subTest(task=result["id"]):
                self.assertEqual(failed_stages(result), {"schema"})
                self.assertIn("placeholder", result["stages"]["schema"][0])
        shutil.rmtree(self.tmp / "outputs")
        report = run(outputs=self.outputs())
        self.assertEqual(report["mode"], "outputs")
        self.assertEqual(report["passed"], report["total"])

    def test_outputs_must_name_the_version_being_graded(self):
        """Seen in the first agent runs: `latest`, `<UGAS_VERSION>` and invented releases."""
        outputs = self.outputs()
        files = sorted((outputs / "burn" / "ugas" / "burn" / "entities").glob("*.yaml"))
        originals = {path: path.read_text() for path in files}
        self.assertRegex(VERSION, r"^v\d+\.\d+\.\d+")  # as versions.json and the published URLs spell it
        for written in ("latest", "<UGAS_VERSION>", "1.0.0", "v1.0.0-draft.4", VERSION[1:]):
            with self.subTest(version=written):
                for path, text in originals.items():
                    path.write_text(text.replace(VERSION, written))
                result = run(outputs=outputs, only=["burn"])["tasks"][0]
                self.assertEqual(failed_stages(result), {"schema"})
                self.assertEqual(len(result["stages"]["schema"]), len(files))
                self.assertIn(f"expected {VERSION!r}", result["stages"]["schema"][0])
                self.assertEqual(result["checks_passed"], result["checks_total"])
        # Outputs written against another release are graded by naming it.
        for path, text in originals.items():
            path.write_text(text.replace(VERSION, "v1.0.0-draft.4"))
        report = run(outputs=outputs, only=["burn"], version="v1.0.0-draft.4")
        self.assertEqual((report["version"], report["passed"]), ("v1.0.0-draft.4", 1))
        self.assertEqual(run(outputs=outputs, only=["vigor"], version="v1.0.0-draft.4")["passed"], 0)
        self.assertEqual(run()["version"], PLACEHOLDER)

    def test_a_startup_effect_entry_is_read_for_its_effect_class_only(self):
        """Seen in agent runs: `level: 1`, and `durationPolicy: Infinite`, on a startup effect.

        §4.6: a startup effect entry is effectClass and optionally level. `level: 1` changes
        nothing. A configuration holds no saved state (a save is a gc_snapshot, §14), so a
        saved-state field such as `durationPolicy` or `handle` fails the schema stage only.
        """
        outputs = self.outputs()
        path = self.entity_file(outputs, "knight-loadout", "gameplay_controller.yaml")
        entry = "  - effectClass: GE_PlateArmor\n"
        original = path.read_text()
        self.assertEqual(original.count(entry), 1)
        path.write_text(original.replace(entry, entry + "    level: 1\n"))
        result = run(outputs=outputs, only=["knight-loadout"])["tasks"][0]
        self.assertTrue(result["passed"], result["stages"])
        for extra in ("    durationPolicy: Infinite\n    level: 1\n", "    handle: h1\n"):
            with self.subTest(extra=extra.strip()):
                path.write_text(original.replace(entry, entry + extra))
                result = run(outputs=outputs, only=["knight-loadout"])["tasks"][0]
                self.assertEqual(failed_stages(result), {"schema"})
        # An entry that names another effect is still a different answer.
        path.write_text(original.replace(entry, "  - effectClass: GE_Missing\n"))
        result = run(outputs=outputs, only=["knight-loadout"])["tasks"][0]
        self.assertEqual(failed_stages(result), {"references", "entities", "behaviour"})

    def test_a_tag_the_controller_always_has_may_come_from_a_startup_effect(self):
        """Seen in an agent run: `State.Alive` granted by an Infinite startup effect.

        The prompt asks for a controller that always has the tag, not for `ownedTags`.
        The behaviour checks read the tag at time 0, so either way of having it passes
        and having it in neither fails.
        """
        outputs = self.outputs()
        path = self.entity_file(outputs, "stun-immunity", "gameplay_controller.yaml")
        owned = "ownedTags:\n  - State.Alive\n"
        original = path.read_text()
        self.assertEqual(original.count(owned), 1)
        path.write_text(original.replace(owned, "startupEffects:\n  - effectClass: GE_Alive\n"))
        result = run(outputs=outputs, only=["stun-immunity"])["tasks"][0]
        self.assertEqual(failed_stages(result), {"references", "behaviour"})
        schema = original.splitlines()[0].replace("gameplay_controller", "gameplay_effect")
        path.with_name("effect_alive.yaml").write_text(
            f"{schema}\nname: GE_Alive\ndurationPolicy: Infinite\ngrantedTags:\n  - State.Alive\n")
        result = run(outputs=outputs, only=["stun-immunity"])["tasks"][0]
        self.assertTrue(result["passed"], result["stages"])

    def test_a_solution_typed_by_kind_alone_passes(self):
        kinds = {"attribute_set": "AttributeSet", "gameplay_effect": "GameplayEffect",
                 "gameplay_controller": "GameplayController", "gameplay_tag": "TagRegistry"}
        outputs = self.outputs()
        directory = self.entity_file(outputs, "poison-dot", "effect_poison.yaml").parent
        for path in directory.iterdir():
            lines = path.read_text().splitlines(keepends=True)
            self.assertTrue(lines[0].startswith("$schema:"), path.name)
            lines[0] = f"kind: {kinds[lines[0].rsplit('/', 1)[1].strip().removesuffix('.json')]}\n"
            path.write_text("".join(lines))
        result = run(outputs=outputs, only=["poison-dot"])["tasks"][0]
        self.assertTrue(result["passed"], result["stages"])
        # A kind that does not match the content fails the schema stage.
        effect = directory / "effect_poison.yaml"
        effect.write_text(effect.read_text().replace("kind: GameplayEffect", "kind: AttributeSet"))
        result = run(outputs=outputs, only=["poison-dot"])["tasks"][0]
        self.assertIn("schema", failed_stages(result))

    def test_every_wrong_answer_fails_where_it_should(self):
        outputs = self.outputs()
        for task, name, old, new, stages in WRONG_ANSWERS:
            path = self.entity_file(outputs, task, name)
            original = path.read_text()
            with self.subTest(task=task, file=name, new=new.strip()):
                self.assertEqual(original.count(old), 1, "the replaced text must occur exactly once")
                path.write_text(original.replace(old, new))
                try:
                    result = run(outputs=outputs, only=[task])["tasks"][0]
                finally:
                    path.write_text(original)
                self.assertFalse(result["passed"])
                self.assertEqual(failed_stages(result), stages, result["stages"])
        covered = {task for task, *_ in WRONG_ANSWERS}
        self.assertEqual(covered, {task["id"] for task in load_tasks(DEFAULT_TASKS)},
                         "every task needs at least one wrong answer here")
        self.assertEqual(run(outputs=outputs)["passed"], len(covered))

    def test_missing_and_unreadable_output_fails_without_crashing(self):
        empty = self.tmp / "empty"
        empty.mkdir()
        for result in run(outputs=empty)["tasks"]:
            self.assertEqual(result["stages"]["files"], [f"no directory ugas/{next(t['pack'] for t in load_tasks(DEFAULT_TASKS) if t['id'] == result['id'])}/entities/"])
            # A stage that did not run is never reported as passed.
            self.assertEqual([result["stages"][s] for s in STAGES[1:]], [None] * 4)
            self.assertFalse(result["passed"])
            self.assertEqual(result["checks_passed"], 0)

        outputs = self.outputs()
        cases = {
            "not yaml": ("effect_poison.yaml", "name: [unclosed\n", {"files", "entities", "behaviour"}),
            "a list": ("effect_poison.yaml", "- one\n- two\n", {"files", "entities", "behaviour"}),
            "no schema": ("effect_poison.yaml", "name: GE_Poison\ndurationPolicy: Instant\n", {"schema", "entities", "behaviour"}),
            "wrong shapes": ("gameplay_controller.yaml",
                             f"$schema: https://ugas.jbltx.com/{VERSION}/schemas/gameplay_controller.json\n"
                             "name: GC_Hero\nownerActor: 3\nattributeSets: HeroAttributes\n",
                             {"schema", "behaviour"}),
            "unknown field": ("effect_poison.yaml",
                              self.entity_file(outputs, "poison-dot", "effect_poison.yaml").read_text() + "stacks: 3\n",
                              {"schema"}),
            "mixed versions": ("tag_registry.yaml",
                               self.entity_file(outputs, "poison-dot", "tag_registry.yaml").read_text().replace(VERSION, "0.9.0"),
                               {"schema"}),
        }
        for label, (name, text, stages) in cases.items():
            path = self.entity_file(outputs, "poison-dot", name)
            original = path.read_text()
            with self.subTest(case=label):
                path.write_text(text)
                try:
                    result = run(outputs=outputs, only=["poison-dot"])["tasks"][0]
                finally:
                    path.write_text(original)
                self.assertFalse(result["passed"])
                self.assertTrue(stages <= failed_stages(result), result["stages"])
        # Files the pack loader would not read are reported, not skipped.
        path = self.entity_file(outputs, "burn", "effect_burn.yaml")
        for renamed in (path.with_suffix(".yml"), path.parent / "effects" / path.name):
            with self.subTest(renamed=renamed.name):
                renamed.parent.mkdir(exist_ok=True)
                path.rename(renamed)
                try:
                    result = run(outputs=outputs, only=["burn"])["tasks"][0]
                finally:
                    renamed.rename(path)
                self.assertTrue({"files", "entities", "behaviour"} <= failed_stages(result), result["stages"])
                self.assertRegex(result["stages"]["files"][0], "must be named|sub-directory")
        (path.parent / "effects").rmdir()
        self.assertTrue(run(outputs=outputs, only=["burn"])["tasks"][0]["passed"])
        # A dangling reference is caught even though every file is schema-valid.
        path = self.entity_file(outputs, "fireball", "ability_fireball.yaml")
        path.write_text(path.read_text().replace("effectClass: GE_FireballDamage", "effectClass: GE_Missing"))
        result = run(outputs=outputs, only=["fireball"])["tasks"][0]
        self.assertEqual(failed_stages(result), {"references"})

    def test_malformed_task_sets_are_rejected(self):
        def broken(mutate):
            root = self.tmp / "tasks"
            if root.exists():
                shutil.rmtree(root)
            shutil.copytree(DEFAULT_TASKS / "poison-dot", root / "poison-dot")
            mutate(root / "poison-dot")
            return root

        def edit_task(**changes):
            def mutate(directory):
                task = json.loads((directory / "task.json").read_text())
                task.update(changes)
                (directory / "task.json").write_text(json.dumps(task))
            return mutate

        def edit_check(**changes):
            def mutate(directory):
                path = directory / "checks" / "G01-one-poison.json"
                check = json.loads(path.read_text())
                check.update(changes)
                path.write_text(json.dumps(check))
            return mutate

        cases = [
            (edit_task(id="other"), "must equal the directory name"),
            (edit_task(skill="some-skill"), "skill must be one of"),
            (edit_task(entities=[]), "at least one required entity"),
            (edit_task(entities=[{"kind": "gameplay_effect"}]), r"entities\[1\]"),
            (edit_task(extra=1), "must hold exactly"),
            (lambda d: (d / "prompt.md").write_text(""), "prompt.md is missing or empty"),
            (lambda d: (d / "prompt.md").write_text("Write it somewhere."), "must name the output directory"),
            (lambda d: shutil.rmtree(d / "checks"), "checks/ holds no scenario"),
            (lambda d: shutil.rmtree(d / "reference"), "reference/ is missing"),
            (lambda d: (d / "notes.txt").write_text("x"), "unexpected entry notes.txt"),
            (edit_check(id="G09-renamed"), "id does not match the file name"),
            (edit_check(pack={"name": "elsewhere", "controller": "GC_Hero"}), "must load pack 'poison'"),
            (edit_check(expect=[]), r"checks/G01-one-poison.json: expect"),
            (edit_check(surprise=True), "checks/G01-one-poison.json"),
        ]
        for mutate, message in cases:
            with self.subTest(message=message), self.assertRaisesRegex(TaskError, message):
                load_tasks(broken(mutate))
        with self.assertRaisesRegex(TaskError, "does not exist"):
            load_tasks(self.tmp / "nowhere")
        with self.assertRaisesRegex(TaskError, "unknown task"):
            run(only=["no-such-task"])

    def test_command_line(self):
        def call(*argv):
            out = io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
                try:
                    code = main(list(argv))
                except SystemExit as exc:  # argparse usage error
                    code = exc.code
            return code, out.getvalue().splitlines()

        total = len(load_tasks(DEFAULT_TASKS))
        code, lines = call()
        self.assertEqual(code, 0)
        self.assertEqual(lines[-1], f"authoring evals (reference): ok — {total} of {total} tasks passed")
        self.assertTrue(all(line.startswith("PASS ") for line in lines[:-1]))

        outputs = self.outputs()
        path = self.entity_file(outputs, "burn", "effect_burn.yaml")
        path.write_text(path.read_text().replace("RunInMerge", "RunInParallel"))
        report_path = self.tmp / "report.json"
        code, lines = call("--outputs", str(outputs), "--json", str(report_path))
        self.assertEqual(code, 1)
        self.assertEqual(lines[-1], f"authoring evals (outputs): FAILED — {total - 1} of {total} tasks passed")
        self.assertIn("FAIL burn — files ok, schema ok, references ok, entities ok, behaviour FAILED", "\n".join(lines))
        report = json.loads(report_path.read_text())
        self.assertEqual((report["passed"], report["total"]), (total - 1, total))
        self.assertEqual([r["id"] for r in report["tasks"] if not r["passed"]], ["burn"])

        code, lines = call("--outputs", str(outputs), "--task", "vigor", "--task", "bleed")
        self.assertEqual((code, lines[-1]), (0, "authoring evals (outputs): ok — 2 of 2 tasks passed"))
        self.assertEqual(call("--outputs", str(self.tmp / "nowhere"))[0], 2)
        self.assertEqual(call("--ugas-version", VERSION)[0], 2)
        code, lines = call("--outputs", str(outputs), "--task", "vigor", "--ugas-version", "0.0.1")
        self.assertEqual((code, lines[-1]), (1, "authoring evals (outputs): FAILED — 0 of 1 tasks passed"))
        code, lines = call("--task", "no-such-task")
        self.assertEqual((code, lines[-1]), (2, "authoring evals: FAILED — the task set could not be loaded"))


class ShortFormEntities(unittest.TestCase):
    """The entities stage grades the long form a short form stands for."""

    @staticmethod
    def grade(required, document):
        return grade_entities({"entities": [required]}, [("doc.yaml", document)])

    def test_effect_duration_policy(self):
        required = {"kind": "gameplay_effect", "name": "GE_Up", "fields": {"durationPolicy": "Instant"}}
        effect = {"kind": "Effect", "name": "GE_Up"}
        self.assertEqual(self.grade(required, {**effect, "duration": {"policy": "Instant"}}), [])
        self.assertEqual(self.grade(required, effect), [])
        self.assertNotEqual(self.grade(required, {**effect, "duration": {"policy": "Infinite"}}), [])
        self.assertNotEqual(self.grade(required, {**effect, "duration": 5}), [])

    def test_effect_period(self):
        required = {"kind": "gameplay_effect", "name": "GE_Dot", "fields": {"period": {"period": 1}}}
        effect = {"kind": "Effect", "name": "GE_Dot", "duration": {"policy": "HasDuration", "seconds": 5}}
        self.assertEqual(self.grade(required, {**effect, "period": 1}), [])
        self.assertEqual(self.grade(required, {**effect, "period": {"seconds": 1}}), [])

    def test_qualified_attribute_name(self):
        required = {"kind": "gameplay_effect", "name": "GE_Hit",
                    "contains": {"modifiers": {"attribute": "Health", "operation": "Add"}}}
        effect = {"kind": "Effect", "name": "GE_Hit",
                  "modifiers": [{"attribute": "Vitals.Health", "operation": "Add", "magnitude": -5}]}
        self.assertEqual(self.grade(required, effect), [])
        required = {"kind": "attribute_set", "name": "Vitals",
                    "contains": {"attributes": {"name": "Health", "max": "MaxHealth"}}}
        attribute_set = {"kind": "AttributeSet", "name": "Vitals",
                         "attributes": [{"name": "Health", "max": "Vitals.MaxHealth"}]}
        self.assertEqual(self.grade(required, attribute_set), [])

    def test_modifier_op_and_lower_case_operation(self):
        required = {"kind": "gameplay_effect", "name": "GE_Haste",
                    "contains": {"modifiers": {"attribute": "Speed", "operation": "Multiply"}}}
        effect = {"kind": "Effect", "name": "GE_Haste",
                  "modifiers": [{"attribute": "Speed", "op": "multiply", "magnitude": 1.5}]}
        self.assertEqual(self.grade(required, effect), [])

    def test_controller_string_entries(self):
        required = {"kind": "gameplay_controller", "name": "Hero",
                    "contains": {"abilities": {"abilityClass": "GA_Fireball"}}}
        self.assertEqual(self.grade(required, {"kind": "Controller", "name": "Hero", "abilities": ["GA_Fireball"]}), [])


    def test_root_id_and_base_value_spellings(self):
        required = {"kind": "gameplay_effect", "name": "GE_Up", "fields": {"durationPolicy": "Instant"}}
        self.assertEqual(self.grade(required, {"kind": "Effect", "id": "GE_Up"}), [])
        required = {"kind": "attribute_set", "name": "Vitals",
                    "contains": {"attributes": {"name": "Health", "defaultBaseValue": 100}}}
        for key in ("default", "base", "initial"):
            attribute_set = {"kind": "AttributeSet", "id": "Vitals", "attributes": [{"name": "Health", key: 100}]}
            self.assertEqual(self.grade(required, attribute_set), [], key)


if __name__ == "__main__":
    unittest.main()
