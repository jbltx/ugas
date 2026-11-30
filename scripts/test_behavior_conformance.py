#!/usr/bin/env python3
"""Regression tests for the behavioral runner and adversarial event orderings."""
from copy import deepcopy
from itertools import permutations
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from jsonschema import ValidationError
from behavior_model import AsyncActivation, Prediction, RNG
from run_behavior_conformance import MANIFEST, ROOT, json_equal, load, run, run_case

CORPUS = ROOT / "conformance/behavior"
SCHEMA = "format.schema.json"
BASELINE = {"mana": 100, "tags": [], "cooldowns": [], "effects": []}
ROOT_NODE = [{"sub": 0, "parent": None, "cost": 10}]


def write_corpus(directory, cases, manifest=None):
    """Write a throwaway corpus: {file name: fixture object or raw text}."""
    root = Path(directory)
    (root / SCHEMA).write_text((CORPUS / SCHEMA).read_text())
    for name, case in cases.items():
        (root / name).write_text(case if isinstance(case, str) else json.dumps(case))
    listed = sorted(cases) if manifest is None else manifest
    (root / MANIFEST).write_text("".join(name + "\n" for name in listed))
    return root


class BehaviorConformanceTests(unittest.TestCase):
    def test_fixture_integer_inputs_accept_equivalent_numeric_forms(self):
        observations = run(CORPUS)
        with tempfile.TemporaryDirectory() as directory:
            corpus = Path(directory)
            for name in (SCHEMA, MANIFEST):
                (corpus / name).write_text((CORPUS / name).read_text())
            for path in sorted(CORPUS.glob("*.json")):
                if path.name == SCHEMA:
                    continue
                case = load(path)
                # Change input representation only; keep golden observations fixed.
                if "initial" in case:
                    case["initial"] = json.loads(json.dumps(case["initial"]), parse_int=float)
                for step in case["steps"]:
                    if "args" in step:
                        step["args"] = json.loads(json.dumps(step["args"]), parse_int=float)
                encoded = json.dumps(case)
                with self.subTest(id=case["id"]):
                    self.assertTrue(json_equal(run_case(case), observations[case["id"]]))
                    self.assertEqual(json.dumps(case), encoded)
                (corpus / path.name).write_text(encoded)
            self.assertTrue(json_equal(run(corpus), observations))
            self.assertEqual(run(corpus, observations), observations)

    def test_integer_input_normalization_does_not_admit_invalid_types(self):
        with tempfile.TemporaryDirectory() as directory:
            for value in (True, 55.5, "55", 65535):
                case = load(CORPUS / "R3-child-stream.json")
                case["initial"]["sub"] = value
                corpus = write_corpus(directory, {"R3-child-stream.json": case})
                with self.subTest(value=value), self.assertRaises(ValidationError):
                    run(corpus)

    def test_corpus_rejects_ignoring_included_attempts(self):
        case = load(CORPUS / "N2-included-before-outcome.json")
        run_case(case)
        update = Prediction.update

        def ignore_included(model, **args):
            return update(model, **{**args, "included": []})

        with patch.object(Prediction, "update", ignore_included):
            with self.assertRaisesRegex(ValueError, r"step 3 \(update\), state"):
                run_case(case)

    def test_corpus_rejects_replaying_the_wrong_timer_suffix(self):
        case = load(CORPUS / "N7-checkpoint-timer-suffix.json")
        run_case(case)
        update = Prediction.update
        # Both replaying every tick and suppressing every tick must fail.
        for checkpoint_frame in (0, 2):
            def wrong_boundary(model, **args):
                return update(model, **{**args, "checkpoint_frame": checkpoint_frame})

            with self.subTest(checkpoint_frame=checkpoint_frame):
                with patch.object(Prediction, "update", wrong_boundary):
                    with self.assertRaisesRegex(ValueError, r"step 4 \(update\), state"):
                        run_case(case)

    def test_clock_only_checks_cannot_grow_replay_work(self):
        model = Prediction(max_actions=1, max_frames=2)
        model.submit(1, [{"sub": 0, "parent": None, "cost": 10}])
        model.advance(0, frames=1, simulation_ms=0)
        journal = deepcopy(model.journal)
        for _ in range(10000):
            model.advance(0, frames=0, simulation_ms=0)
        self.assertEqual(model.journal, journal)
        self.assertEqual(sum(len(record["actions"]) for record in model.journal), 2)
        model.update(1, deepcopy(model.baseline), [], checkpoint_frame=0)
        self.assertEqual(model.trace.count("replay-step:1"), 1)
        self.assertTrue(model.ready)

    def test_clock_only_checks_expire_without_ticking_gameplay(self):
        model = Prediction(period_ms=10, tick_mana=5)
        model.submit(1, [{"sub": 0, "parent": None, "cost": 10}])
        state = deepcopy(model.state)
        journal = deepcopy(model.journal)
        model.advance(249, frames=0)
        self.assertEqual(model.state, state)
        self.assertEqual(model.journal, journal)
        self.assertEqual(model.frame, 0)
        self.assertEqual(model.now, 249)
        model.advance(1, frames=0)
        self.assertFalse(model.ready)
        self.assertEqual(model.state, model.baseline)
        self.assertEqual(model.journal, [])

    def test_clock_only_checks_do_not_reset_action_capacity(self):
        model = Prediction(max_actions=1)
        nodes = [{"sub": 0, "parent": None, "cost": 10}]
        model.submit(1, nodes)
        model.advance(1, frames=0)
        model.submit(2, nodes)
        self.assertEqual(model.state["mana"], 90)
        self.assertEqual(model.observe()["journal"], [1])
        self.assertIn("authority:2", model.trace)

    def test_simulation_delta_requires_frame_progress_before_mutation(self):
        model = Prediction(period_ms=10, tick_mana=5)
        model.submit(1, [{"sub": 0, "parent": None, "cost": 10}])
        before = deepcopy(vars(model))
        with self.assertRaisesRegex(ValueError, "simulation time requires frame progress"):
            model.advance(1, frames=0, simulation_ms=10)
        self.assertEqual(vars(model), before)

    def test_adapter_comparison_distinguishes_booleans_recursively(self):
        observations = run(CORPUS)
        cases = [
            ("R1-float-and-integer", 0, "draws", True),
            ("N2-replay-unaffordable-root", 1, "pending", [True]),
            ("N9-future-watermark", 1, "ready", 0),
            ("N9-future-watermark", 3, "ready", 1),
            ("N9-future-watermark", 1, "watermark", False),
            ("N7-idle-periodic-replay", 1, "state", {
                **observations["N7-idle-periodic-replay"][1]["state"],
                "period": {"elapsed": False, "count": True},
            }),
        ]
        for id, index, field, value in cases:
            with self.subTest(id=id, field=field):
                broken = deepcopy(observations)
                broken[id][index][field] = value
                with self.assertRaisesRegex(ValueError, field):
                    run(CORPUS, broken)

    def test_adapter_number_representation_and_object_order_are_equivalent(self):
        def numeric_json(value):
            if type(value) is int:
                return float(value)
            if isinstance(value, list):
                return [numeric_json(item) for item in value]
            if isinstance(value, dict):
                return {key: numeric_json(item) for key, item in reversed(list(value.items()))}
            return value
        converted = numeric_json(run(CORPUS))
        self.assertEqual(run(CORPUS, converted), converted)

    def test_null_adapter_observations_never_run_reference_models(self):
        observations = run(CORPUS)
        one_null = deepcopy(observations)
        one_null["A1-success-duplicate"] = None
        all_null = dict.fromkeys(observations)
        case = load(CORPUS / "A1-success-duplicate.json")
        # Removing the models makes an accidental reference execution fail this test.
        with patch("run_behavior_conformance.MODELS", {}):
            for name, results in (("one null", one_null), ("all null", all_null)):
                with self.subTest(name=name), self.assertRaisesRegex(ValueError, "observations must be a list"):
                    run(CORPUS, results)
            with self.assertRaisesRegex(ValueError, "observations must be a list"):
                run_case(case, None)
            with self.assertRaisesRegex(ValueError, "results must be an object"):
                run(CORPUS, None)

    def test_external_results_are_checked_not_reexecuted(self):
        observations = run(CORPUS)
        self.assertEqual(run(CORPUS, observations), observations)
        broken = deepcopy(observations)
        broken["A1-success-duplicate"][1]["mana"] = 100
        with self.assertRaisesRegex(ValueError, "mana"):
            run(CORPUS, broken)
        broken = deepcopy(observations)
        del broken["A1-success-duplicate"]
        with self.assertRaisesRegex(ValueError, "missing adapter result"):
            run(CORPUS, broken)

    def test_bad_fixture_cannot_silently_pass(self):
        original = load(CORPUS / "A1-success-duplicate.json")
        for mutation in (lambda c: c.update(version=2),
                         lambda c: c["steps"][0].update(op="strat"),
                         lambda c: c["steps"][0]["args"].update(typo=1)):
            with self.subTest(mutation=mutation), tempfile.TemporaryDirectory() as directory:
                case = deepcopy(original)
                mutation(case)
                root = write_corpus(directory, {"A1-success-duplicate.json": case})
                with self.assertRaises(ValidationError):
                    run(root)
        bad_expectation = deepcopy(original)
        bad_expectation["steps"][0]["expect"]["misspelled"] = 100
        with self.assertRaisesRegex(ValueError, "misspelled"):
            run_case(bad_expectation)

    def test_schema_rejects_zero_limits_and_unknown_expectations(self):
        def edit(name, change):
            case = load(CORPUS / name)
            change(case)
            return name, case
        cases = [
            edit("A1-success-duplicate.json", lambda c: c.update(initial={"default_timeout": 0})),
            edit("A1-success-duplicate.json", lambda c: c["steps"][0]["args"].update(timeout=0)),
            edit("A1-success-duplicate.json", lambda c: c["steps"][0]["expect"].update(misspelled=1)),
            edit("A1-success-duplicate.json", lambda c: c["steps"][0]["expect"].update(error="x")),
            edit("A1-success-duplicate.json", lambda c: c["steps"][0]["expect"].update(pending="A")),
            edit("A1-success-duplicate.json", lambda c: c["steps"][0].update(expect={})),
            edit("A1-success-duplicate.json", lambda c: c["steps"][0].update(error="")),
            edit("R1-raw-known-answer.json", lambda c: c["steps"][-1]["expect"].update(state=17)),
            edit("R1-raw-known-answer.json", lambda c: c["steps"][-1]["expect"].update(mana=1)),
            edit("N1-rejected-cost.json", lambda c: c["steps"][-1]["expect"].update(trace=["sent:1"])),
            edit("N1-rejected-cost.json", lambda c: c["steps"][-1]["expect"]["state"].pop("mana")),
        ] + [edit("N1-rejected-cost.json", lambda c, key=key: c.update(initial={key: 0}))
             for key in ("max_millis", "max_frames", "max_actions", "max_requests")]
        for name, case in cases:
            with self.subTest(case=case), tempfile.TemporaryDirectory() as directory:
                with self.assertRaises(ValidationError):
                    run(write_corpus(directory, {name: case}))

    def test_fixture_id_and_empty_corpus_fail(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, "empty behavior corpus"):
                run(write_corpus(directory, {}))
            text = (CORPUS / "A1-success-duplicate.json").read_text()
            with self.assertRaisesRegex(ValueError, "differs from its file name"):
                run(write_corpus(directory, {"one.json": text}))

    def test_manifest_pins_the_scenario_set(self):
        name = "A1-success-duplicate.json"
        text = (CORPUS / name).read_text()
        other = (CORPUS / "A3-cancel-wins.json").read_text()
        with tempfile.TemporaryDirectory() as directory:
            root = write_corpus(directory, {name: text})
            (root / "README.md").write_text("support files need no listing")
            self.assertEqual(list(run(root)), ["A1-success-duplicate"])
            # A deleted scenario fails even though every remaining file passes.
            (root / MANIFEST).write_text("A1-success-duplicate.json\nA3-cancel-wins.json\n")
            with self.assertRaisesRegex(ValueError, "is missing: A3-cancel-wins.json"):
                run(root)
            # A scenario saved under another extension is not silently skipped.
            for stray in ("A3-cancel-wins.jsn", "A3-cancel-wins.json.bak", "A3-cancel-wins.JSON", "nested"):
                (root / MANIFEST).write_text(name + "\n")
                path = root / stray
                path.mkdir() if stray == "nested" else path.write_text(other)
                with self.subTest(stray=stray), self.assertRaisesRegex(ValueError, "not listed in scenarios.txt: " + stray):
                    run(root)
                path.rmdir() if stray == "nested" else path.unlink()
            # An unlisted .json fixture is not silently run either.
            (root / "A3-cancel-wins.json").write_text(other)
            with self.assertRaisesRegex(ValueError, "not listed in scenarios.txt"):
                run(root)
            for listing, message in (("A3-cancel-wins.json\nA1-success-duplicate.json\n", "sorted order"),
                                     (name + "\n" + name + "\n", "sorted order"),
                                     ("A3-cancel-wins.jsn\n", "not a scenario file name"),
                                     ("sub/A3-cancel-wins.json\n", "not a scenario file name"),
                                     (SCHEMA + "\n", "not a scenario file name")):
                (root / MANIFEST).write_text(listing)
                with self.subTest(listing=listing), self.assertRaisesRegex(ValueError, message):
                    run(root)
            (root / MANIFEST).write_text("# comment\n\n" + "A1-success-duplicate.json\nA3-cancel-wins.json\n")
            self.assertEqual(len(run(root)), 2)
            (root / MANIFEST).unlink()
            with self.assertRaisesRegex(ValueError, "missing scenario manifest"):
                run(root)

    def test_checked_in_manifest_matches_the_directory(self):
        listed = [line for line in (CORPUS / MANIFEST).read_text().splitlines()
                  if line and not line.startswith("#")]
        on_disk = sorted(path.name for path in CORPUS.glob("*.json") if path.name != SCHEMA)
        self.assertEqual(listed, on_disk)
        self.assertEqual(len(run(CORPUS)), len(listed))

    def test_duplicate_json_keys_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "case.json"
            for text in ('{"a": 1, "a": 2}', '{"x": [{"expect": {"mana": 1}, "expect": {"mana": 2}}]}',
                         '{"a": {"b": 1, "c": 2, "b": 1}}'):
                path.write_text(text)
                with self.subTest(text=text), self.assertRaisesRegex(ValueError, "duplicate JSON key"):
                    load(path)
            path.write_text('{"a": {"b": 1}, "c": {"b": 1}}')
            self.assertEqual(load(path), {"a": {"b": 1}, "c": {"b": 1}})
            path.unlink()
            # A second `expect` must not quietly replace the first in a real fixture.
            name = "A1-success-duplicate.json"
            text = (CORPUS / name).read_text().replace('"expect": {', '"expect": {"mana": 100}, "expect": {', 1)
            with self.assertRaisesRegex(ValueError, name + ": duplicate JSON key: expect"):
                run(write_corpus(directory, {name: text}))
            results = Path(directory) / "results.json"
            results.write_text('{"A": [], "A": []}')
            with self.assertRaisesRegex(ValueError, "duplicate JSON key"):
                load(results)

    def test_conflicting_error_expectations_fail(self):
        case = load(CORPUS / "A6-request-budget.json")
        observations = run_case(case)
        for error in ("request budget exhausted", "something else", None):
            conflicted = deepcopy(case)
            conflicted["steps"][1]["expect"]["error"] = error
            for external in (None, observations):
                with self.subTest(error=error, external=external is not None):
                    with self.assertRaisesRegex(ValueError, r"step 2 \(start\): expect.error conflicts"):
                        run_case(conflicted) if external is None else run_case(conflicted, external)
        # The step's own error member is what is compared, in both modes.
        wrong = deepcopy(case)
        wrong["steps"][1]["error"] = "another error"
        with self.assertRaisesRegex(ValueError, "error: expected 'another error'"):
            run_case(wrong)
        missing = deepcopy(case)
        del missing["steps"][1]["error"]
        with self.assertRaisesRegex(ValueError, "error: expected None"):
            run_case(missing)
        with self.assertRaisesRegex(ValueError, "error: expected None"):
            run_case(missing, observations)
        unexpected = deepcopy(observations)
        unexpected[0]["error"] = "boom"
        with self.assertRaisesRegex(ValueError, r"step 1 \(start\), error"):
            run_case(case, unexpected)
        del unexpected[0]["error"]
        with self.assertRaisesRegex(ValueError, r"step 1 \(start\), error"):
            run_case(case, unexpected)

    def test_every_step_assertion_is_guarded(self):
        case = load(CORPUS / "A1-success-duplicate.json")
        observations = run_case(case)
        for change, message in (
                (lambda c: c["steps"][1].update(expect={}), r"step 2 \(resolve\): expect must name"),
                (lambda c: c["steps"][1].update(expect=[]), r"step 2 \(resolve\): expect must name"),
                (lambda c: c["steps"][1].update(expect=None), r"step 2 \(resolve\): expect must name"),
                (lambda c: c["steps"][1]["expect"].update(state={}), r"step 2 \(resolve\): unknown observation field state"),
                (lambda c: c["steps"][-1].pop("expect"), "final step has no behavioral assertions")):
            broken = deepcopy(case)
            change(broken)
            for external in (None, observations):
                with self.subTest(message=message, external=external is not None):
                    with self.assertRaisesRegex(ValueError, message):
                        run_case(broken) if external is None else run_case(broken, external)
        # An adapter cannot satisfy an unknown field by echoing it back.
        echoed = deepcopy(case)
        echoed["steps"][0]["expect"]["extra"] = 1
        adapter = deepcopy(observations)
        adapter[0]["extra"] = 1
        with self.assertRaisesRegex(ValueError, "unknown observation field extra"):
            run_case(echoed, adapter)
        # Additional adapter fields that no fixture checks stay allowed.
        self.assertEqual(run_case(case, adapter), adapter)
        # Every checked field must be present on that step, not merely on a later one.
        partial = deepcopy(observations)
        del partial[0]["cooldowns"]
        with self.assertRaisesRegex(ValueError, r"step 1 \(start\), cooldowns"):
            run_case(case, partial)

    def test_nonfinite_json_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "case.json"
            for value in ("NaN", "Infinity", "-Infinity", "1e999"):
                path.write_text('{"x":' + value + '}')
                with self.assertRaisesRegex(ValueError, "non-finite"):
                    load(path)

    def test_all_terminal_event_orders(self):
        for order in permutations(("success", "cancel", "timeout")):
            with self.subTest(order=order):
                model = AsyncActivation()
                model.start("A", timeout=10)
                for event in order:
                    if event == "success":
                        model.resolve("A")
                    elif event == "cancel":
                        model.cancel("A")
                    else:
                        model.advance(10)
                expected = {"success": "Accepted", "cancel": "Cancelled", "timeout": "Rejected"}[order[0]]
                self.assertEqual(model.observe()["terminal"], {"A": expected})
                self.assertEqual(len(model.commits), int(order[0] == "success"))

    def test_resolving_root_does_not_extend_idle_replay_window(self):
        # The checkpoint is frame 0, so the idle step of frame 1 stays speculative after the
        # root resolves: the window still counts from that checkpoint, in frames and in time.
        for advance, survives in (((0, 14), True), ((0, 15), False), ((248, 1), True), ((249, 1), False)):
            with self.subTest(advance=advance):
                model = Prediction()
                model.submit(1, ROOT_NODE)
                model.advance(1)
                model.update(1, BASELINE, [{"base": 1, "accepted": [False]}], resolved_through=1)
                self.assertEqual(model.observe()["history_frames"], 1)
                model.advance(advance[0], frames=advance[1])
                self.assertEqual(model.ready, survives)
                self.assertEqual(model.state, BASELINE)
                self.assertEqual(model.trace.count("expired"), int(not survives))

    def test_window_slides_to_the_oldest_remaining_record(self):
        # §13.8.2: both limits are measured from the oldest speculative frame still retained.
        model = Prediction()
        model.submit(1, ROOT_NODE)
        model.advance(100)
        model.submit(2, ROOT_NODE)
        model.advance(100)
        confirmed = {**BASELINE, "mana": 90}
        model.update(1, confirmed, [{"base": 1, "accepted": [True]}], resolved_through=1, checkpoint_frame=1)
        self.assertEqual(model.journal[0]["actions"][0]["since"], (100, 1))
        model.advance(149, frames=0)  # 349 ms after the first prediction, 249 after the oldest record
        self.assertTrue(model.ready)
        self.assertEqual(model.state["mana"], 80)
        model.advance(1, frames=0)
        self.assertFalse(model.ready)
        self.assertEqual(model.state, confirmed)
        # A checkpoint that retires every record leaves no window to expire.
        model = Prediction()
        model.submit(1, ROOT_NODE)
        model.advance(100)
        model.update(1, confirmed, [{"base": 1, "accepted": [True]}], resolved_through=1, checkpoint_frame=1)
        self.assertEqual(model.journal, [])
        model.advance(1000, frames=0)
        self.assertTrue(model.ready)
        model.advance(249, frames=15)
        self.assertTrue(model.ready)
        self.assertEqual(model.observe()["history_frames"], 15)

    def test_multi_frame_advance_records_one_step_per_frame(self):
        model = Prediction(period_ms=10, tick_mana=5)
        model.submit(1, ROOT_NODE)
        model.advance(10, frames=4, simulation_ms=40)
        self.assertEqual([record["frame"] for record in model.journal], [0, 1, 2, 3, 4])
        self.assertEqual([record["time"] for record in model.journal], [0, 2, 5, 7, 10])
        ticks = [action for record in model.journal for action in record["actions"] if action["kind"] == "tick"]
        self.assertEqual([tick["milliseconds"] for tick in ticks], [10, 10, 10, 10])
        self.assertEqual([tick["since"] for tick in ticks], [(0, 0), (2, 1), (5, 2), (7, 3)])
        self.assertEqual((model.now, model.frame), (10, 4))
        self.assertEqual(model.state["period"], {"elapsed": 0, "count": 4})
        # Fractional totals still sum exactly, and action capacity reopens every frame.
        model = Prediction(max_actions=1)
        model.submit(1, ROOT_NODE)
        model.advance(2.5, frames=2)
        self.assertEqual(model.now, 2.5)
        self.assertEqual([record["time"] for record in model.journal], [0, 1.0, 2.5])
        model.submit(2, ROOT_NODE)
        self.assertEqual(model.observe()["journal"], [1, 2])
        # Expiry inside the call stops simulation there; the clock and frame still advance.
        model = Prediction(period_ms=10, tick_mana=5)
        model.submit(1, ROOT_NODE)
        model.advance(200, frames=20, simulation_ms=200)
        self.assertEqual((model.now, model.frame, model.ready), (200, 20, False))
        self.assertEqual(model.trace, ["predict:1", "send:1", "expired"])
        self.assertEqual(model.state, model.baseline)

    def test_negative_time_is_rejected_before_mutation(self):
        model = Prediction(period_ms=10, tick_mana=5)
        model.submit(1, ROOT_NODE)
        before = deepcopy(vars(model))
        for args in ((-1,), (1, -1), (1, 1, -1), (1, 1, -5)):
            with self.subTest(args=args), self.assertRaisesRegex(ValueError, "time cannot move backwards"):
                model.advance(*args)
            self.assertEqual(vars(model), before)
        clock = AsyncActivation()
        with self.assertRaisesRegex(ValueError, "time cannot move backwards"):
            clock.advance(-1)
        self.assertEqual(clock.now, 0)

    def test_reconnect_keeps_owner_and_rejects_retired_epochs(self):
        model = Prediction(owner="hero", epoch=3)
        model.reconnect(4)
        self.assertEqual((model.owner, model.epoch, model.ready), ("hero", 4, False))
        model.update(1, BASELINE, [], owner="player")
        self.assertEqual(model.revision, 0)
        model.update(1, BASELINE, [], owner="hero", epoch=4)
        self.assertEqual((model.revision, model.ready), (1, True))
        for epoch, message in ((3, "epoch already retired"), (4, "epoch must change")):
            before = deepcopy(vars(model))
            with self.subTest(epoch=epoch), self.assertRaisesRegex(ValueError, message):
                model.reconnect(epoch)
            self.assertEqual(vars(model), before)
        model.reconnect(5, owner="other")
        self.assertEqual((model.owner, model.epoch), ("other", 5))
        for epoch in (3, 4):
            with self.assertRaisesRegex(ValueError, "epoch already retired"):
                model.reconnect(epoch)

    def test_invalid_model_limits_are_rejected(self):
        for limits in ({"max_millis": 0}, {"max_frames": 0}, {"max_actions": 0}, {"max_requests": 0},
                       {"max_frames": -1}):
            with self.subTest(limits=limits), self.assertRaisesRegex(ValueError, "invalid prediction limits"):
                Prediction(**limits)
        self.assertEqual(Prediction(max_millis=1, max_frames=1, max_actions=1, max_requests=1).max_frames, 1)
        for timeout in (0, -1, float("inf"), float("nan")):
            with self.subTest(timeout=timeout):
                with self.assertRaisesRegex(ValueError, "invalid default timeout"):
                    AsyncActivation(default_timeout=timeout)
                model = AsyncActivation()
                with self.assertRaisesRegex(ValueError, "invalid timeout"):
                    model.start("A", timeout=timeout)
                self.assertEqual(model.attempts, {})
        self.assertEqual(AsyncActivation(default_timeout=1).default_timeout, 1)

    def test_documented_defaults(self):
        prediction = Prediction()
        self.assertEqual((prediction.max_millis, prediction.max_frames, prediction.max_actions,
                          prediction.max_requests, prediction.epoch, prediction.owner),
                         (250, 16, 8, 64, 1, "player"))
        self.assertEqual(prediction.state, BASELINE)
        self.assertEqual((prediction.period_ms, prediction.tick_mana), (0, 0))
        activation = AsyncActivation()
        self.assertEqual((activation.mana, activation.default_timeout, activation.max_requests), (100, 5000, 64))
        rng = RNG()
        self.assertEqual((rng.increment, rng.draws), (109, 0))
        # One millisecond is a valid deadline; a stale outcome for a retired Base stores nothing.
        activation.start("A", timeout=1)
        self.assertEqual(activation.attempts["A"]["deadline"], 1)
        prediction.submit(1, ROOT_NODE)
        prediction.update(1, BASELINE, [{"base": 1, "accepted": [False]}], resolved_through=1)
        prediction.update(2, BASELINE, [{"base": 1, "accepted": [True]}], resolved_through=1)
        self.assertEqual((prediction.terminal, prediction.requests, prediction.revision), ({}, {}, 2))

    def test_base_and_sub_limits(self):
        model = Prediction(max_requests=1)
        model.next_base = (1 << 32) - 1
        model.submit((1 << 32) - 1, ROOT_NODE)
        self.assertEqual(model.observe()["pending"], [(1 << 32) - 1])
        model = Prediction()
        model.next_base = 1 << 32
        with self.assertRaisesRegex(ValueError, "invalid or exhausted Base"):
            model.submit(1 << 32, ROOT_NODE)
        # Sub 65535 is the reserved NONE value; 65534 is the last usable one.
        group = [{"sub": i, "parent": None if i == 0 else 0, "cost": 0} for i in range(65535)]
        model = Prediction(max_actions=1 << 16)
        model.submit(1, group)
        self.assertEqual(len(model.state["tags"]), 65535)
        model = Prediction(max_actions=1 << 17)
        with self.assertRaisesRegex(ValueError, "invalid Sub allocation"):
            model.submit(1, group + [{"sub": 65535, "parent": 0, "cost": 0}])
        self.assertEqual(model.requests, {})

    def test_retransmission_cannot_change_terminal_outcome(self):
        model = Prediction()
        nodes = [{"sub": 0, "parent": None, "cost": 10}]
        model.submit(1, nodes)
        baseline = BASELINE
        model.update(1, baseline, [{"base": 1, "accepted": [False]}])
        model.update(2, baseline, [{"base": 1, "accepted": [False]}])
        model.submit(1, nodes)
        self.assertEqual(model.trace.count("send:1"), 1)
        with self.assertRaisesRegex(ValueError, "terminal outcome changed"):
            model.update(3, baseline, [{"base": 1, "accepted": [True]}])
        self.assertEqual(model.revision, 2)
        self.assertFalse(model.ready)

    def test_replay_drops_unaffordable_root_without_losing_request(self):
        model = Prediction()
        nodes = [{"sub": 0, "parent": None, "cost": 10, "target": "enemy"}]
        model.submit(1, nodes)
        baseline = {"mana": 5, "tags": [], "cooldowns": [], "effects": []}
        model.update(1, baseline, [])
        self.assertEqual(model.state, baseline)
        self.assertEqual(model.overlays, set())
        self.assertEqual(model.observe()["journal"], [])
        self.assertEqual(model.observe()["pending"], [1])
        model.submit(1, nodes)
        self.assertEqual(model.trace.count("send:1"), 1)
        model.update(2, {**baseline, "mana": 100}, [])
        self.assertEqual(model.state["mana"], 100)

    def test_replay_drops_ineligible_descendants_but_keeps_siblings(self):
        model = Prediction()
        nodes = [
            {"sub": 0, "parent": None, "cost": 10},
            {"sub": 1, "parent": 0, "cost": 20, "target": "enemy"},
            {"sub": 2, "parent": 1, "cost": 0, "target": "enemy"},
            {"sub": 3, "parent": 0, "cost": 5},
        ]
        model.submit(1, nodes)
        baseline = {"mana": 20, "tags": [], "cooldowns": [], "effects": []}
        model.update(1, baseline, [])
        self.assertEqual(model.state, {**baseline, "mana": 5, "tags": ["1:0", "1:3"], "cooldowns": ["1:0", "1:3"]})
        self.assertEqual(model.overlays, set())
        self.assertEqual(model.requests[1]["nodes"], nodes)
        model.update(2, {**baseline, "mana": 100}, [])
        self.assertEqual(model.state["mana"], 85)
        self.assertEqual(model.state["tags"], ["1:0", "1:3"])

    def test_initial_prediction_also_checks_affordability(self):
        model = Prediction(mana=5)
        model.submit(1, [{"sub": 0, "parent": None, "cost": 10}])
        self.assertEqual(model.state["mana"], 5)
        self.assertEqual(model.state["tags"], [])
        self.assertEqual(model.observe()["journal"], [])
        self.assertEqual(model.observe()["pending"], [1])

    def test_presentation_retirement_is_bounded_across_resolved_cycles(self):
        model = Prediction(max_requests=1)
        baseline = deepcopy(model.baseline)
        for base in range(1, 101):
            model.submit(base, [{"sub": 0, "parent": None, "cost": 10, "target": "enemy"}])
            model.cancel(base)
            self.assertEqual(model.presentation_retired, {f"{base}:0"})
            # A terminal outcome alone is not yet a safe retirement watermark.
            model.update(2 * base - 1, baseline, [{"base": base, "accepted": [False]}],
                         resolved_through=base - 1)
            self.assertEqual(model.presentation_retired, {f"{base}:0"})
            model.update(2 * base, baseline, [], resolved_through=base)
            self.assertEqual(model.presentation_retired, set())
            self.assertEqual(model.terminal, {})
            self.assertEqual(model.requests, {})
            self.assertEqual(model.journal, [])
            # A retransmission below the watermark must not revive presentation.
            model.submit(base, [{"sub": 0, "parent": None, "cost": 10, "target": "enemy"}])
            self.assertEqual(model.overlays, set())
        self.assertEqual(sum(item.startswith("send:") for item in model.trace), 100)

    def test_future_watermark_resyncs_without_losing_next_input(self):
        model = Prediction()
        nodes = [{"sub": 0, "parent": None, "cost": 10}]
        model.submit(1, nodes)
        with self.assertRaisesRegex(ValueError, "watermark exceeds allocated inputs"):
            model.update(1, deepcopy(model.baseline), [{"base": 1, "accepted": [False]}],
                         resolved_through=99)
        self.assertEqual((model.revision, model.watermark, model.next_base), (0, 0, 2))
        self.assertFalse(model.ready)
        model.submit(2, nodes)
        self.assertEqual(model.observe()["pending"], [1, 2])
        self.assertIn("send:2", model.trace)
        self.assertIn("authority:2", model.trace)
        model.update(1, deepcopy(model.baseline), [
            {"base": 1, "accepted": [False]}, {"base": 2, "accepted": [False]},
        ], resolved_through=2)
        self.assertEqual(model.watermark, 2)
        with self.assertRaisesRegex(ValueError, "watermark exceeds allocated inputs"):
            model.update(2, deepcopy(model.baseline), [], resolved_through=3)

    def test_invalid_rng_inputs_and_extreme_ranges(self):
        for seed in (str(1 << 64), "-1", "4.2", "", 42, "0x2a"):
            with self.subTest(seed=seed), self.assertRaisesRegex(ValueError, "seed"):
                RNG(seed=seed)
        for sub in (65535, -1):
            with self.subTest(sub=sub), self.assertRaisesRegex(ValueError, "out of range"):
                RNG(sub=sub)
        self.assertEqual(RNG(seed=str((1 << 64) - 1), sub=65534).increment, 131069)
        self.assertEqual(RNG(seed="0", sub=0).increment, 1)
        with self.assertRaisesRegex(ValueError, "unknown RNG operation"):
            RNG().next("double")
        rng = RNG()
        rng.next("int", -(1 << 31), 1 << 31)
        self.assertEqual(rng.output, [2707161783 - (1 << 31)])
        self.assertEqual(rng.draws, 1)
        for _ in range(1000):
            rng.next("float")
        self.assertTrue(all(0 <= value < 1 for value in rng.output[1:]))


if __name__ == "__main__":
    unittest.main()
