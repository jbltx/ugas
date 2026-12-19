#!/usr/bin/env python3
"""Regression tests for the behavioral runner and adversarial event orderings."""
from copy import deepcopy
import contextlib
import io
from itertools import permutations
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from jsonschema import ValidationError
import behavior_model
from behavior_model import AsyncActivation, Prediction, RNG
from run_behavior_conformance import MANIFEST, ROOT, json_equal, load, main, run, run_case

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

    def test_collected_failures_do_not_stop_the_run(self):
        observations = run(CORPUS)
        broken = deepcopy(observations)
        broken["A1-success-duplicate"][1]["mana"] = 100
        broken["N9-future-watermark"] = None
        del broken["R1-raw-known-answer"]
        broken["Z9-not-in-the-corpus"] = []
        failures = []
        passed = run(CORPUS, broken, failures)
        self.assertEqual([id for id, _ in failures],
                         ["A1-success-duplicate", "N9-future-watermark", "R1-raw-known-answer",
                          "Z9-not-in-the-corpus"])
        for (_, message), text in zip(failures, (r"step 2 \(resolve\), mana", "observations must be a list",
                                                 "missing adapter result", "not a corpus scenario")):
            self.assertRegex(message, text)
        # Everything else is still verified and returned, so a caller can count it.
        self.assertEqual(set(passed), set(observations) - {id for id, _ in failures})
        failures = []
        self.assertEqual(run(CORPUS, observations, failures), observations)
        self.assertEqual(failures, [])
        # An unreadable corpus still stops the run, with or without a collector.
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, "empty behavior corpus"):
                run(write_corpus(directory, {}), failures=[])
        with self.assertRaisesRegex(ValueError, "results must be an object"):
            run(CORPUS, [], [])

    def test_command_line_reports_every_failing_scenario(self):
        observations = run(CORPUS)
        broken = deepcopy(observations)
        broken["A1-success-duplicate"][1]["mana"] = 100
        broken["R1-raw-known-answer"][5]["output"] = []
        with tempfile.TemporaryDirectory() as directory:
            for name, results, code in (("ok.json", observations, 0), ("broken.json", broken, 1)):
                path = Path(directory) / name
                path.write_text(json.dumps(results))
                out, err = io.StringIO(), io.StringIO()
                with patch("sys.argv", ["run_behavior_conformance.py", "--results", str(path)]), \
                        contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                    self.assertEqual(main(), code)
                if code:
                    lines = err.getvalue().splitlines()
                    self.assertEqual(len(lines), 3)
                    self.assertRegex(lines[0], r"^FAIL A1-success-duplicate\.json: step 2 \(resolve\), mana")
                    self.assertRegex(lines[1], r"^FAIL R1-raw-known-answer\.json: step 6 \(next\), output")
                    self.assertEqual(lines[2], f"Behavior conformance failed: {len(observations) - 2} of "
                                               f"{len(observations)} scenarios passed, 2 failure(s)")
                    self.assertEqual(out.getvalue(), "")
                else:
                    self.assertRegex(out.getvalue(), rf"^Behavior conformance OK \({len(observations)} scenarios, \d+ steps\)\n$")
                    self.assertEqual(err.getvalue(), "")

    def test_no_async_fixture_needs_a_pending_conflict_between_two_costs(self):
        """README, model `async`: an adapter may map each (ability, cost) pair to its own
        ability. That holds while no fixture starts an ability at one cost when an attempt
        of that name at another cost is pending."""
        seen = []
        start = AsyncActivation.start
        def watching(model, id, ability="Spell", cost=10, timeout=None):
            holder = model.current.get(ability)
            if id not in model.attempts and holder is not None:
                held = model.attempts[holder]
                if held["phase"] == "pending" and held["cost"] != cost:
                    seen.append((id, ability))
            return start(model, id, ability=ability, cost=cost, timeout=timeout)
        with patch.object(AsyncActivation, "start", watching):
            run(CORPUS, failures=[])
        self.assertEqual(seen, [])

    def test_prediction_failure_flags_sit_on_requests_whose_nodes_all_apply(self):
        """README, model `prediction`: an adapter may attach `local_failure` or
        `late_nonpredictable` to the execution of the last node. That holds while every
        flagged request that is predicted applies all its nodes."""
        seen = []
        predict = Prediction._predict
        def watching(model, request):
            flagged = request["local_failure"] or request["late_nonpredictable"]
            before = len(model.trace)
            predict(model, request)
            added = model.trace[before:]
            if flagged and model.ready and request["predictable"] and (
                    any(entry.startswith("ineligible:") for entry in added)
                    or f"authority:{request['base']}" in added):
                seen.append((request["base"], added))
        with patch.object(Prediction, "_predict", watching):
            run(CORPUS, failures=[])
        self.assertEqual(seen, [])

    def test_late_nonpredictable_requests_have_one_node(self):
        """README, model `prediction`: `late_nonpredictable` unwinds the whole request. That
        matches a runtime that unwinds only the activation and its descendants while every
        flagged request has a single node."""
        seen = []
        submit = Prediction.submit
        def watching(model, base, nodes, *args, **kwargs):
            if kwargs.get("late_nonpredictable") and len(nodes) != 1:
                seen.append(base)
            return submit(model, base, nodes, *args, **kwargs)
        with patch.object(Prediction, "submit", watching):
            run(CORPUS, failures=[])
        self.assertEqual(seen, [])

    def test_corpus_pins_the_late_nonpredictable_rules(self):
        """§13.4: each rule on a late non-predictable dependency undone in the model must fail
        exactly the scenarios listed."""
        def failing(**patches):
            failures = []
            with contextlib.ExitStack() as stack:
                for method, replacement in patches.items():
                    stack.enter_context(patch.object(Prediction, method, replacement))
                run(CORPUS, failures=failures)
            return [id for id, _ in failures]

        predict, update = Prediction._predict, Prediction.update
        def unwound(model, request):
            return request["late_nonpredictable"] and f'unwind:{request["base"]}' in model.trace

        # The unwind discards the speculation of every request.
        def discarding_predict(model, request):
            predict(model, request)
            if unwound(model, request):
                model._show_baseline()
                model.journal.clear()
        # The unwound request stays in the replay journal.
        def journaling_predict(model, request):
            predict(model, request)
            if unwound(model, request):
                model._record({"kind": "request", "request": request,
                               "subs": [node["sub"] for node in request["nodes"]]},
                              (model.now, model.frame))
        # The unwound request is sent again at an update.
        def resending_update(model, *args, **kwargs):
            update(model, *args, **kwargs)
            for base, request in model.requests.items():
                if request["late_nonpredictable"] and base not in model.terminal:
                    model.trace.append(f"send:{base}")

        self.assertEqual(failing(), [])
        self.assertEqual(failing(_predict=discarding_predict),
                         ["R4-late-nonpredictable-keeps-other-speculation"])
        self.assertEqual(failing(_predict=journaling_predict),
                         ["R4-late-nonpredictable-keeps-other-speculation", "R4-late-nonpredictable"])
        self.assertEqual(failing(update=resending_update),
                         ["R4-late-nonpredictable-keeps-other-speculation"])

    def test_elapsed_time_is_the_only_tolerant_number(self):
        """README, comparison rules: state.period.elapsed is equal within 1e-9 absolutely or
        relatively; period.count, Mana and every other number stay exact."""
        id = "N7-checkpoint-timer-suffix"
        observations = run(CORPUS)
        index = next(i for i, observation in enumerate(observations[id])
                     if observation["state"].get("period", {}).get("elapsed") == 5)
        zero = next(i for i, observation in enumerate(observations[id])
                    if observation["state"].get("period", {}).get("elapsed") == 0)
        def results(at, field, value):
            broken = deepcopy(observations)
            target = broken[id][at]["state"]
            if field == "mana":
                target["mana"] = value(target["mana"])
            else:
                target["period"][field] = value(target["period"][field])
            return broken
        cases = [
            (index, "elapsed", lambda v: 5.000000000000001, True),
            (index, "elapsed", lambda v: 4.999999999, True),
            (index, "elapsed", lambda v: 5.0000001, False),
            (zero, "elapsed", lambda v: 8.7e-16, True),
            (zero, "elapsed", lambda v: False, False),
            (index, "count", lambda v: v + 1e-12, False),
            (index, "mana", lambda v: v + 1e-12, False),
        ]
        for at, field, value, passes in cases:
            with self.subTest(field=field, value=value(0)):
                broken = results(at, field, value)
                if passes:
                    run(CORPUS, broken)
                else:
                    with self.assertRaisesRegex(ValueError, "state"):
                        run(CORPUS, broken)
        # The flags only loosen, and only for --results.
        loose = results(index, "elapsed", lambda v: 5.0000001)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "results.json"
            path.write_text(json.dumps(loose))
            for argv, code in ((["--results", str(path)], 1),
                               (["--results", str(path), "--rel-tol", "1e-6"], 0),
                               (["--results", str(path), "--abs-tol", "1e-6"], 0)):
                with self.subTest(argv=argv), contextlib.redirect_stdout(io.StringIO()), \
                        contextlib.redirect_stderr(io.StringIO()):
                    self.assertEqual(main(argv), code)
            for argv in (["--rel-tol", "1e-6"], ["--results", str(path), "--abs-tol", "1e-12"],
                         ["--results", str(path), "--rel-tol", "nan"]):
                with self.subTest(argv=argv), contextlib.redirect_stderr(io.StringIO()), \
                        self.assertRaises(SystemExit) as raised:
                    main(argv)
                self.assertEqual(raised.exception.code, 2)
        broken = deepcopy(observations)
        broken[id][index]["state"]["mana"] += 1e-6
        with self.assertRaisesRegex(ValueError, "state"):
            run(CORPUS, broken, rel_tol=1e-3, abs_tol=1e-3)

    def test_corpus_pins_the_orders_and_identity_rules_it_documents(self):
        """Each rule below is undone in the model; exactly its own scenario must then fail."""
        def failing(**patches):
            failures = []
            with contextlib.ExitStack() as stack:
                for name, replacement in patches.items():
                    cls, _, method = name.partition("__")
                    stack.enter_context(patch.object({"A": AsyncActivation, "P": Prediction}[cls], method, replacement))
                run(CORPUS, failures=failures)
            return [id for id, _ in failures]

        def advance_in_start_order(model, milliseconds, fire_timers=True):
            model.now += milliseconds
            for id, attempt in list(model.attempts.items()):
                if fire_timers and attempt["phase"] == "pending" and model.now >= attempt["deadline"]:
                    model.resolve(id, False)

        change = AsyncActivation.change
        def ungrant_in_reverse_order(model, **args):
            if args.get("granted") is False:
                model.attempts = dict(reversed(list(model.attempts.items())))
            change(model, **args)

        def ungrant_in_commit_order(model, **args):
            if args.get("granted") is False:
                # The committed attempts take each other's places in commit order;
                # a pending one keeps its place.
                committed = iter(id for id in model.commits if id in model.attempts)
                order = [next(committed) if id in model.commits else id for id in model.attempts]
                model.attempts = {id: model.attempts[id] for id in order}
            change(model, **args)

        observe_async, observe_prediction = AsyncActivation.observe, Prediction.observe
        def fold_case(model):
            observation = observe_async(model)
            for field in ("pending", "active", "cooldowns", "tags"):
                observation[field] = sorted(observation[field], key=lambda text: (text.lower(), text))
            return observation

        def numeric_ids(model):
            observation = observe_async(model)
            key = lambda text: (0, int(text), "") if text.isdecimal() else (1, 0, text)
            observation["pending"] = sorted(observation["pending"], key=key)
            return observation

        def overlays_as_text(model):
            observation = observe_prediction(model)
            observation["overlays"] = sorted(observation["overlays"])
            return observation

        start = AsyncActivation.start
        def budget_of_live_attempts(model, id, **args):
            ended = sum(attempt["phase"] == "ended" for attempt in model.attempts.values())
            model.max_requests += ended
            try:
                start(model, id, **args)
            finally:
                model.max_requests -= ended

        submit = Prediction.submit
        def identity_as_written(model, base, nodes, **args):
            # Compare the request as spelled: an explicit default no longer equals an omitted one.
            if base in model.requests and base > model.watermark:
                written = model.requests[base].setdefault("written", None)
                if written is not None and written != (nodes, args):
                    raise ValueError("request identity reused with different payload")
                return
            submit(model, base, nodes, **args)
            if base in model.requests:
                model.requests[base]["written"] = (deepcopy(nodes), dict(args))

        update = Prediction.update
        def validate_before_filtering(model, revision, state, outcomes, **args):
            if args.get("resolved_through", 0) < model.watermark:
                model._discard("resync")
                raise ValueError("decreasing resolution watermark")
            update(model, revision, state, outcomes, **args)

        def watermark_may_reach_next_base(model, revision, state, outcomes, **args):
            # Accept resolved_through == next_base: one past the highest allocated Base.
            model.next_base += 1
            try:
                update(model, revision, state, outcomes, **args)
            finally:
                model.next_base -= 1

        self.assertEqual(failing(), [])
        self.assertEqual(failing(A__advance=advance_in_start_order), ["A3-timeouts-in-deadline-order"])
        self.assertEqual(failing(A__change=ungrant_in_reverse_order),
                         ["A4-ungrant-retires-in-start-order-not-commit-order", "A4-ungrant-retires-in-start-order"])
        self.assertEqual(failing(A__change=ungrant_in_commit_order),
                         ["A4-ungrant-retires-in-start-order-not-commit-order"])
        self.assertEqual(failing(A__observe=fold_case), ["A6-ids-in-code-point-order"])
        self.assertEqual(failing(A__observe=numeric_ids), ["A6-ids-in-code-point-order"])
        self.assertEqual(failing(A__start=budget_of_live_attempts), ["A6-request-budget-counts-every-attempt"])
        self.assertEqual(failing(P__observe=overlays_as_text), ["N6-overlays-in-numeric-order"])
        self.assertEqual(failing(P__submit=identity_as_written), ["N1-retransmit-with-explicit-defaults"])
        # Two older scenarios also send a stale update that would not validate.
        self.assertEqual(failing(P__update=validate_before_filtering),
                         ["N2-overlap-server-effect", "N5-late-duplicate-and-reconnect",
                          "N9-stale-update-is-not-validated"])
        self.assertEqual(failing(P__update=watermark_may_reach_next_base), ["N9-watermark-allocation-boundary"])

    def test_corpus_pins_the_cancel_and_blocking_rules(self):
        """§8.8.5 cancel and §13.8.5 replay recheck: each rule undone in the model must fail
        exactly the scenarios listed."""
        def failing(**patches):
            failures = []
            with contextlib.ExitStack() as stack:
                for method, replacement in patches.items():
                    stack.enter_context(patch.object(Prediction, method, replacement))
                run(CORPUS, failures=failures)
            return [id for id, _ in failures]

        apply, cancel, update, show = (Prediction._apply, Prediction.cancel,
                                       Prediction.update, Prediction._show_baseline)

        # A cancel that also gives back the speculative cost and cooldown.
        def refunding_cancel(model, base):
            for node in model.requests.get(base, {}).get("nodes", ()):
                label = f'{base}:{node["sub"]}'
                if label in model.state["cooldowns"] and label not in model.cancelled:
                    model.state["mana"] += node["cost"]
                    model.state["cooldowns"].remove(label)
            cancel(model, base)
        def refunding_apply(model, request, replay=False, subs=None):
            applied = apply(model, request, replay=replay, subs=subs)
            for node in request["nodes"]:
                label = f'{request["base"]}:{node["sub"]}'
                if node["sub"] in applied and label in model.cancelled:
                    model.state["mana"] += node["cost"]
                    model.state["cooldowns"].remove(label)
            return applied

        # The old reading: a cancel stops presentation only and keeps the owned tag.
        def tag_keeping_cancel(model, base):
            tags = model.state["tags"][:]
            cancel(model, base)
            model.state["tags"] = tags
        def tag_keeping_apply(model, request, replay=False, subs=None):
            applied = apply(model, request, replay=replay, subs=subs)
            model.state["tags"] += [f'{request["base"]}:{sub}' for sub in applied
                                    if f'{request["base"]}:{sub}' in model.cancelled]
            return applied
        def unfiltered_baseline(model):
            cancelled, model.cancelled = model.cancelled, set()
            try:
                show(model)
            finally:
                model.cancelled = cancelled

        # The cancel record does not survive rollback, so replay does not re-apply it.
        def forgetting_update(model, revision, state, outcomes, **args):
            model.cancelled.clear()
            update(model, revision, state, outcomes, **args)

        # The cancel record is retired at the watermark even while State still lists it.
        def retired_at_watermark(model, revision, state, outcomes, **args):
            through = args.get("resolved_through", 0)
            if model.watermark <= through < model.next_base:
                model.cancelled = {label for label in model.cancelled
                                   if int(label.split(":")[0]) > through}
            update(model, revision, state, outcomes, **args)

        def ignoring_blockers(on_replay):
            def mutated(model, request, replay=False, subs=None):
                if replay == on_replay:
                    request = {**request, "nodes": [{**node, "blocked_by": []}
                                                    for node in request["nodes"]]}
                return apply(model, request, replay=replay, subs=subs)
            return mutated

        cancel_scenarios = ["N5-reconnect-clears-identities", "N6-cancel-ends-local-activation",
                            "N6-cancel-wins"]
        self.assertEqual(failing(), [])
        self.assertEqual(failing(cancel=refunding_cancel, _apply=refunding_apply), cancel_scenarios)
        self.assertEqual(failing(cancel=tag_keeping_cancel, _apply=tag_keeping_apply,
                                 _show_baseline=unfiltered_baseline), cancel_scenarios)
        self.assertEqual(failing(update=forgetting_update),
                         ["N5-reconnect-clears-identities", "N6-cancel-ends-local-activation",
                          "N6-cross-gc-overlay"])
        self.assertEqual(failing(update=retired_at_watermark), ["N6-cancel-ends-local-activation"])
        self.assertEqual(failing(_apply=ignoring_blockers(True)), ["N2-replay-rechecks-blocking-state"])
        self.assertEqual(failing(_apply=ignoring_blockers(False)), ["N1-blocked-at-prediction"])

    def test_corpus_pins_the_prediction_stream_rules(self):
        """§9.5 under prediction: each rule undone in the model must fail exactly the scenarios
        listed."""
        def failing(stream=RNG, **patches):
            failures = []
            with contextlib.ExitStack() as stack:
                stack.enter_context(patch("behavior_model.RNG", stream))
                for method, replacement in patches.items():
                    stack.enter_context(patch.object(Prediction, method, replacement))
                run(CORPUS, failures=failures)
            return [id for id, _ in failures]

        apply = Prediction._apply

        # Replay continues each node's stream instead of starting it again.
        def continuing_apply(model, request, replay=False, subs=None):
            applied = apply(model, request, replay=replay, subs=subs)
            streams = model.__dict__.setdefault("streams", {})
            for node in request["nodes"]:
                label = f'{request["base"]}:{node["sub"]}'
                if node["sub"] in applied and node.get("draws"):
                    stream = streams.setdefault(label, RNG(request["seed"], node["sub"]))
                    model.rolls[label] = [stream.raw() for _ in range(node["draws"])]
            return applied

        stream_scenarios = ["R4-replay-restores-stream", "R4-streams-per-seed-and-sub"]
        self.assertEqual(failing(), [])
        self.assertEqual(failing(_apply=continuing_apply),
                         stream_scenarios + ["R8-holders-do-not-share-a-cursor",
                                             "R8-state-names-no-controller-stream"])
        # One stream per Base: the Sub is ignored.
        self.assertEqual(failing(stream=lambda seed, sub: RNG(seed, 0)), ["R4-streams-per-seed-and-sub"])
        # One stream per Sub: the Seed is ignored (the instance's tick_seed included).
        self.assertEqual(failing(stream=lambda seed, sub: RNG("42", sub)),
                         ["R4-streams-per-seed-and-sub", "R8-state-names-no-controller-stream"])
        # A declined or unwound prediction still leaves its draws (§9.5 rule 4).
        predict = Prediction._predict
        def leaky_predict(model, request):
            predict(model, request)
            if (not request["predictable"] or request["local_failure"]
                    or request["late_nonpredictable"]):
                for node in request["nodes"]:
                    if node.get("draws"):
                        stream = RNG(request["seed"], node["sub"])
                        model.rolls[f'{request["base"]}:{node["sub"]}'] = [
                            stream.raw() for _ in range(node["draws"])]
        self.assertEqual(failing(_predict=leaky_predict),
                         ["R4-authority-fallback", "R4-invalid-seed-text",
                          "R4-late-nonpredictable-keeps-other-speculation", "R4-late-nonpredictable"])
        # §13.4: an invalid seed is a missing seed. A model that checks the seed's range only when
        # a node draws predicts a request whose seed is out of range and that draws nothing.
        with patch("behavior_model.valid_seed", lambda seed: seed.isdecimal()):
            self.assertEqual(failing(), ["R4-invalid-seed-range"])
        # A model that predicts with any seed and fails only when the stream is first read.
        with patch("behavior_model.valid_seed", lambda seed: True):
            self.assertEqual(failing(), ["R4-invalid-seed-range", "R4-invalid-seed-text"])

    def test_corpus_pins_the_stream_holder_rules(self):
        """§9.5 rule 3, §9.5.1 and §13.8.6: each rule undone in the model must fail exactly the
        scenarios listed."""
        def failing(patches=()):
            failures = []
            with contextlib.ExitStack() as stack:
                for (owner, method), replacement in dict(patches).items():
                    stack.enter_context(patch.object(owner, method, replacement))
                run(CORPUS, failures=failures)
            return [id for id, _ in failures]

        def shown(stream):
            return {"state": str(stream.state), "increment": str(stream.increment), "draws": stream.draws}

        # §9.5.1: the low word first.
        def low_then_high(rng):
            high, low = rng.raw(), rng.raw()
            rng.derived.append(str((low << 32) | high))
        # §9.5.1: the two words of a derived seed do not count as draws of the parent.
        def uncounted(rng):
            high, low = rng.raw(), rng.raw()
            rng.draws -= 2
            rng.derived.append(str((high << 32) | low))
        seed_scenarios = ["R7-derived-seed", "R7-seeds-in-draw-order"]
        self.assertEqual(failing(), [])
        self.assertEqual(failing({(RNG, "derive"): low_then_high}), seed_scenarios)
        self.assertEqual(failing({(RNG, "derive"): uncounted}), seed_scenarios)

        tick = Prediction._tick
        # §13.8.6: the client keeps its own count. Every execution draws from the stream it
        # started, at the executions it has counted, whatever position State installed.
        def own_count(model, milliseconds):
            tick(model, milliseconds)
            period = model.state.get("period", {})
            if model.tick_draws and "stream" in period:
                stream = RNG(model.tick_seed, 0)
                for _ in range(period["count"] * model.tick_draws):
                    stream.raw()
                period["stream"] = shown(stream)
        self.assertEqual(failing({(Prediction, "_tick"): own_count}),
                         ["R8-state-names-no-controller-stream", "R8-update-rebases-a-stream"])

        # §9.5 rule 3: the activation and the instance share one cursor, so a node's draws move
        # the instance's stream.
        apply = Prediction._apply
        def shared_cursor(model, request, replay=False, subs=None):
            applied = apply(model, request, replay=replay, subs=subs)
            period = model.state.get("period", {})
            if "stream" in period:
                stream = behavior_model.resume(**period["stream"])
                for node in request["nodes"]:
                    if node["sub"] in applied:
                        for _ in range(node.get("draws", 0)):
                            stream.raw()
                period["stream"] = shown(stream)
            return applied
        self.assertEqual(failing({(Prediction, "_apply"): shared_cursor}),
                         ["R8-holders-do-not-share-a-cursor", "R8-state-names-no-controller-stream"])

        # §13.8.6: a stream State leaves out is started again from its seed instead of not drawn.
        def restarted(model, milliseconds):
            period = model.state.get("period", {})
            if model.tick_draws and "stream" not in period:
                period["stream"] = shown(RNG(model.tick_seed, 0))
            tick(model, milliseconds)
        self.assertEqual(failing({(Prediction, "_tick"): restarted}),
                         ["R8-a-withheld-stream-is-not-drawn"])

        # §13.8.6 (State carries no controller stream): a model that takes the stream in State
        # as the GC's own and lets the activations it replays draw from it, instead of from the
        # stream of their (Seed, Sub).
        update = Prediction.update
        def installs_controller(model, revision, state, outcomes, **kwargs):
            if "stream" in state.get("period", {}):
                model.controller = behavior_model.resume(**state["period"]["stream"])
            update(model, revision, state, outcomes, **kwargs)
        def draws_from_controller(model, request, replay=False, subs=None):
            applied = apply(model, request, replay=replay, subs=subs)
            controller = getattr(model, "controller", None)
            if replay and controller is not None:
                for node in request["nodes"]:
                    if node["sub"] in applied and node.get("draws"):
                        model.rolls[f'{request["base"]}:{node["sub"]}'] = [
                            controller.raw() for _ in range(node["draws"])]
            return applied
        self.assertEqual(failing({(Prediction, "update"): installs_controller,
                                    (Prediction, "_apply"): draws_from_controller}),
                         ["R8-state-names-no-controller-stream"])

    def test_state_carries_no_controller_stream(self):
        """§13.8.6: State has no place for a stream of the GC itself, only for the instance's."""
        original = load(CORPUS / "R8-update-rebases-a-stream.json")
        case = deepcopy(original)
        case["steps"][1]["args"]["state"]["stream"] = deepcopy(
            original["steps"][1]["args"]["state"]["period"]["stream"])
        with tempfile.TemporaryDirectory() as directory:
            root = write_corpus(directory, {"R8-update-rebases-a-stream.json": case})
            with self.assertRaises(ValidationError):
                run(root)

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
            self.assertEqual(model.cancelled, {f"{base}:0"})
            # A terminal outcome alone is not yet a safe retirement watermark.
            model.update(2 * base - 1, baseline, [{"base": base, "accepted": [False]}],
                         resolved_through=base - 1)
            self.assertEqual(model.cancelled, {f"{base}:0"})
            model.update(2 * base, baseline, [], resolved_through=base)
            self.assertEqual(model.cancelled, set())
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
