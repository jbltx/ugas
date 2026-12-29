#!/usr/bin/env python3
"""Regression tests for `run_core_conformance.py`: the runner must FAIL when it should.

A corpus runner that prints "ok" proves nothing unless a broken corpus makes it
print something else. Each case here copies the real corpus to a temporary
directory, breaks one thing, and checks that the runner reports that thing.

Standalone, like the other suites in `scripts/` (no pytest):

    python scripts/test_core_conformance.py

Exits 0 when every case passes, 1 otherwise.
"""
from __future__ import annotations

import copy
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_core_conformance as R  # noqa: E402

ROOT = R.ROOT
CORPUS = R.DEFAULT_CORPUS
GENRES = ROOT / "genres"
PACKS = ("action", "casual", "combat", "puzzle", "racing", "rpg", "shooter", "sports",
         "strategy", "survival-crafting")

PASS = FAIL = 0


def check(label, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  PASS {label}")
    else:
        FAIL += 1
        print(f"  FAIL {label} {detail}")


def read(corpus, scenario_id):
    return json.loads((corpus / f"{scenario_id}.json").read_text(encoding="utf-8"))


def write(corpus, scenario):
    (corpus / f"{scenario['id']}.json").write_text(json.dumps(scenario, indent=2),
                                                   encoding="utf-8")


def broken(mutate):
    """Run the runner on a copy of the corpus after `mutate(copy_dir)`.

    Returns the list of reported problems: the failures of a completed run, or
    the lines of the CorpusError that stopped it from loading.
    """
    with tempfile.TemporaryDirectory(prefix="ugas-core-") as tmp:
        corpus = Path(tmp) / "conformance" / "core"
        shutil.copytree(CORPUS, corpus)
        mutate(corpus)
        try:
            return R.run(corpus, GENRES)["failures"]
        except R.CorpusError as exc:
            return str(exc).splitlines()


def expect_failure(label, mutate, *needles):
    problems = broken(mutate)
    text = "\n".join(problems)
    check(label, bool(problems) and all(n in text for n in needles),
          f"got {problems[:3]!r}")


def edit(scenario_id, change):
    """A mutation that rewrites one scenario through `change(scenario)`."""
    def mutate(corpus):
        scenario = read(corpus, scenario_id)
        change(scenario)
        write(corpus, scenario)
    return mutate


print("== 1. The checked-in corpus ==")
baseline = R.run()
check("the corpus passes against the reference implementation",
      not baseline["failures"], f"got {baseline['failures'][:3]!r}")
check("an untouched copy passes too (the harness below starts from green)",
      broken(lambda corpus: None) == [])
scenarios = R.load_corpus(CORPUS)
by_series = {}
for scenario in scenarios:
    by_series.setdefault(scenario["series"], []).append(scenario)
check("every series has scenarios", sorted(by_series) == sorted(R.SERIES),
      f"got {sorted(by_series)}")
covered = {s["pack"]["name"] for s in by_series.get("G", [])}
check("every genre pack has a G scenario built from its real entity files",
      covered == set(PACKS), f"missing {sorted(set(PACKS) - covered)}")
PACK_SAVE = "S44-a-pack-world-saves-the-attributes-it-keeps"
check("G scenarios load a pack; the other series are self-contained, but for one save of a "
      "pack world (S44)",
      all("pack" in s for s in by_series.get("G", []))
      and [s["id"] for s in scenarios if s["series"] != "G" and "world" not in s] == [PACK_SAVE])
check("every expectation is checked (the count is not zero or truncated)",
      baseline["checks"] == sum(len(s["expect"]) for s in scenarios)
      and baseline["checks"] > len(scenarios))

print("== 2. A wrong expectation fails ==")
def wrong_value(scenario):
    scenario["expect"][0]["current"]["Damage"] = 487.0
expect_failure("a wrong Current Value", edit("C01-spec-worked-example", wrong_value),
               "C01-spec-worked-example", "current.Damage", "expected 487.0", "got 487.5")
def wrong_base(scenario):
    scenario["expect"][-1]["base"]["Health"] = 120
expect_failure("a wrong Base Value (the pre-re-clamp answer)",
               edit("B06-over-cap-hit-is-visible", wrong_base), "base.Health",
               "expected 120", "got 70.0")
def wrong_count(scenario):
    next(e for e in scenario["expect"] if e["check"] == "executions")["count"] = 59
expect_failure("a wrong execution count", edit("P04-sixty-executions-in-one-second", wrong_count),
               "count: expected 59, got 30")
def wrong_tag(scenario):
    scenario["expect"][1]["tags"]["State.Debuff.Burning"] = 1
expect_failure("a wrong tag count", edit("T01-two-effects-one-tag", wrong_tag),
               "tags.State.Debuff.Burning: expected 1, got 2")
def wrong_parent(scenario):
    scenario["expect"][1]["all_tags"]["State"] = 1
expect_failure("a wrong parent (AllTagCounts) count", edit("T03-parent-counts", wrong_parent),
               "all_tags.State: expected 1, got 2")
def wrong_outcome(scenario):
    next(e for e in scenario["expect"] if e.get("id") == "c")["outcome"] = "applied"
expect_failure("a wrong application outcome",
               edit("X08-max-instances-rejects-in-parallel", wrong_outcome),
               "outcome: expected 'applied', got 'rejected'")
def wrong_sequence(scenario):
    events = next(e for e in scenario["expect"] if e["check"] == "events")
    events["sequence"][-1]["at"] = 6.5
expect_failure("a wrong event time", edit("X07-merge-keeps-the-period-schedule", wrong_sequence),
               "sequence: expected")
def wrong_order(scenario):
    events = next(e for e in scenario["expect"] if e["check"] == "events")
    seq = events["sequence"]
    seq[-2], seq[-1] = seq[-1], seq[-2]
expect_failure("events in the wrong order (expiry before the execution at expiry)",
               edit("P03-execution-at-expiry-precedes-removal", wrong_order),
               "sequence: expected")
def wrong_affordable(scenario):
    next(e for e in scenario["expect"]
         if e["check"] == "affordable" and e["at"] == 8)["affordable"] = True
expect_failure("a wrong cost check", edit("G01-strategy-unit-energy", wrong_affordable),
               "affordable: expected True, got False")
def level_one_cost(scenario):
    next(e for e in scenario["expect"]
         if e["check"] == "affordable" and e.get("level") == 5).pop("level")
expect_failure("a cost check that ignores the grant's level",
               edit("M15-the-cost-check-reads-the-grants-level", level_one_cost),
               "affordable: expected False, got True")
def cost_level_three(scenario):
    next(e for e in scenario["expect"]
         if e["check"] == "affordable" and e.get("level") == 5)["level"] = 3
expect_failure("a cost check at a level between the curve's points",
               edit("M15-the-cost-check-reads-the-grants-level", cost_level_three),
               "affordable: expected False, got True")
def wrong_pack_value(scenario):
    scenario["expect"][0]["current"]["WeaponDamage"] = 15.0
expect_failure("a wrong value in a genre-pack scenario",
               edit("G10-rpg-weapon-damage", wrong_pack_value),
               "current.WeaponDamage: expected 15.0, got 18.0")

print("== 3. Float tolerance ==")
def nudge(delta):
    def change(scenario):
        mud = next(e for e in scenario["expect"] if e.get("at") == 3)
        mud["current"]["TireGripMultiplier"] = 0.44 + delta
    return edit("G05-racing-surface-grip", change)
check("0.44 matches 1.0 x 0.4 x 1.1 (binary residue is tolerated)",
      abs(1.0 * (1 - 0.6) * 1.1 - 0.44) > 0 and broken(nudge(0.0)) == [])
check("a difference of 1e-12 is tolerated", broken(nudge(1e-12)) == [])
expect_failure("a difference of 1e-6 is not", nudge(1e-6), "current.TireGripMultiplier")
check("numbers_equal rejects a boolean and a string",
      not R.numbers_equal(True, 1) and not R.numbers_equal("1", 1) and R.numbers_equal(1, 1.0))
check("numbers_equal takes a looser tolerance, and still rejects a boolean under it",
      not R.numbers_equal(0.44000002, 0.44) and R.numbers_equal(0.44000002, 0.44, 1e-5, 1e-5)
      and not R.numbers_equal(True, 1, 1e-5, 1e-5))

print("== 4. Strict JSON ==")
def duplicate_key(corpus):
    path = corpus / "C01-spec-worked-example.json"
    text = path.read_text(encoding="utf-8")
    # A second "duration" after the first: json.loads would silently keep the last.
    path.write_text(text.replace('"duration": 1,', '"duration": 99,\n  "duration": 1,', 1),
                    encoding="utf-8")
expect_failure("a duplicate key", duplicate_key, "C01-spec-worked-example.json",
               "duplicate key 'duration'")
def nested_duplicate(corpus):
    path = corpus / "C01-spec-worked-example.json"
    text = path.read_text(encoding="utf-8")
    assert '"Damage": 487.5' in text
    path.write_text(text.replace('"Damage": 487.5', '"Damage": 1,\n "Damage": 487.5', 1),
                    encoding="utf-8")
expect_failure("a duplicate key inside an expectation", nested_duplicate,
               "duplicate key 'Damage'")
def nan_constant(corpus):
    path = corpus / "C01-spec-worked-example.json"
    path.write_text(path.read_text(encoding="utf-8").replace('"Damage": 487.5', '"Damage": NaN', 1),
                    encoding="utf-8")
expect_failure("a NaN constant", nan_constant, "non-finite number NaN")
def overflow(corpus):
    path = corpus / "C01-spec-worked-example.json"
    path.write_text(path.read_text(encoding="utf-8").replace('"Damage": 487.5', '"Damage": 1e999', 1),
                    encoding="utf-8")
expect_failure("a number that overflows to infinity", overflow, "non-finite number")
def truncated(corpus):
    path = corpus / "C01-spec-worked-example.json"
    path.write_text(path.read_text(encoding="utf-8")[:-20], encoding="utf-8")
expect_failure("truncated JSON", truncated, "not valid JSON")

print("== 5. The file set must equal the manifest ==")
def drop_manifest_entry(corpus):
    manifest = json.loads((corpus / "manifest.json").read_text(encoding="utf-8"))
    manifest["scenarios"].remove("T01-two-effects-one-tag")
    (corpus / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
expect_failure("a scenario file missing from the manifest", drop_manifest_entry,
               "T01-two-effects-one-tag.json: unexpected file")
expect_failure("a deleted scenario",
               lambda corpus: (corpus / "T01-two-effects-one-tag.json").unlink(),
               "T01-two-effects-one-tag.json", "missing")
def wrong_extension(corpus):
    (corpus / "T01-two-effects-one-tag.json").rename(corpus / "T01-two-effects-one-tag.JSON")
expect_failure("a mis-extensioned scenario (.JSON) is both missing and unexpected",
               wrong_extension, "T01-two-effects-one-tag.json: listed in manifest.json",
               "T01-two-effects-one-tag.JSON: unexpected file")
def stray_yaml(corpus):
    (corpus / "T09-extra.yaml").write_text("id: T09-extra\n", encoding="utf-8")
expect_failure("a stray non-JSON file", stray_yaml, "T09-extra.yaml: unexpected file")
expect_failure("a nested directory", lambda corpus: (corpus / "more").mkdir(),
               "more: unexpected directory")
expect_failure("a deleted manifest", lambda corpus: (corpus / "manifest.json").unlink(),
               "manifest.json", "cannot read")
def empty_manifest(corpus):
    (corpus / "manifest.json").write_text('{"scenarios": []}', encoding="utf-8")
expect_failure("an empty manifest does not pass as zero scenarios", empty_manifest,
               "no scenarios listed")
def duplicated_entry(corpus):
    manifest = json.loads((corpus / "manifest.json").read_text(encoding="utf-8"))
    manifest["scenarios"].append(manifest["scenarios"][0])
    (corpus / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
expect_failure("a duplicated manifest entry", duplicated_entry, "sorted and unique")
def extra_manifest_key(corpus):
    manifest = json.loads((corpus / "manifest.json").read_text(encoding="utf-8"))
    manifest["skip"] = ["C01-spec-worked-example"]
    (corpus / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
expect_failure("an unknown manifest key", extra_manifest_key, "manifest.json: expected")
def renamed(corpus):
    scenario = read(corpus, "C01-spec-worked-example")
    scenario["id"] = "C02-same-channel-adds"
    (corpus / "C01-spec-worked-example.json").write_text(json.dumps(scenario),
                                                         encoding="utf-8")
expect_failure("an id that does not match its file name", renamed,
               "does not match the file name")
def wrong_series(scenario):
    scenario["series"] = "B"
expect_failure("a series that does not match the id",
               edit("C01-spec-worked-example", wrong_series), "does not match the id prefix")

print("== 6. The format is closed: unknown fields fail ==")
def unknown(path_fn, key="note"):
    def change(scenario):
        path_fn(scenario)[key] = "x"
    return edit("C08-override-priority", change)
expect_failure("an unknown top-level field", unknown(lambda s: s),
               "C08-override-priority.json", "'note' was unexpected")
expect_failure("an unknown world field", unknown(lambda s: s["world"]), "world")
expect_failure("an unknown attribute field", unknown(lambda s: s["world"]["attributes"][0]),
               "world/attributes/0")
expect_failure("an unknown effect field (a typo of Priority is not a default)",
               unknown(lambda s: s["world"]["effects"][0], "Priorty"), "world/effects/0")
expect_failure("an unknown modifier field",
               unknown(lambda s: s["world"]["effects"][0]["modifiers"][0]),
               "world/effects/0/modifiers/0")
expect_failure("an unknown timeline field", unknown(lambda s: s["timeline"][0]), "timeline/0")
expect_failure("an unknown expectation field", unknown(lambda s: s["expect"][0]), "expect/0")
expect_failure("a clamping block, which the format does not have (min and max sit on the attribute)",
               edit("B01-static-bounds-on-write",
                    lambda s: s["world"]["attributes"][0].update({"clamping": {"min": 0}})),
               "'clamping' was unexpected")
expect_failure("an unknown pack field",
               edit("G16-combat-block-slows-movement", lambda s: s["pack"].update({"x": 1})),
               "pack")
expect_failure("an unknown check kind",
               edit("C08-override-priority", lambda s: s["expect"][0].update({"check": "value"})),
               "expect/0")
expect_failure("an expectation with no moment",
               edit("C08-override-priority", lambda s: s["expect"][0].pop("at")), "expect/0")
expect_failure("an expectation that asserts nothing",
               edit("C08-override-priority", lambda s: s["expect"][0].pop("current")),
               "expect/0")
expect_failure("a scenario with no expectations",
               edit("C08-override-priority", lambda s: s.update({"expect": []})), "expect")
expect_failure("a scenario citing no spec section",
               edit("C08-override-priority", lambda s: s.update({"spec": []})), "spec")
expect_failure("both a world and a pack",
               edit("C08-override-priority",
                    lambda s: s.update({"pack": {"name": "rpg", "controller": "GC_PlayerCharacter"}})),
               "C08-override-priority.json")
expect_failure("an Instant effect that grants tags (9.7)",
               edit("C10-instant-add-writes-base",
                    lambda s: s["world"]["effects"][0].update({"grantedTags": ["State.Hit"]})),
               "world/effects/0")
expect_failure("a HasDuration effect without a Duration",
               edit("C10-instant-add-writes-base",
                    lambda s: s["world"]["effects"][1].pop("duration")),
               "world/effects/1")

print("== 7. References inside a scenario ==")
expect_failure("a timeline entry naming an unknown effect",
               edit("C08-override-priority", lambda s: s["timeline"][0].update({"apply": "Frieze"})),
               "unknown effect 'Frieze'")
expect_failure("an expectation naming an unknown attribute",
               edit("C08-override-priority",
                    lambda s: s["expect"][0].update({"current": {"MoveSped": 0}})),
               "unknown attribute 'MoveSped'")
expect_failure("an expectation naming an unknown timeline id",
               edit("X08-max-instances-rejects-in-parallel",
                    lambda s: s["expect"][0].update({"id": "z"})),
               "unknown timeline id 'z'")
expect_failure("a timeline out of time order",
               edit("C08-override-priority", lambda s: s["timeline"].reverse()),
               "not in time order")
expect_failure("a duplicate timeline id",
               edit("X08-max-instances-rejects-in-parallel",
                    lambda s: s["timeline"][1].update({"id": "a"})),
               "duplicate timeline id 'a'")
expect_failure("an expectation past the scenario's duration",
               edit("C08-override-priority", lambda s: s["expect"][0].update({"at": 50})),
               "past the scenario's duration")
# §9.1: a Modifier on an attribute the controller does not register is skipped, so a
# typo'd attribute is not a corpus error; the expectations it no longer meets catch it.
expect_failure("a modifier on an attribute the world does not declare is skipped",
               edit("C08-override-priority",
                    lambda s: s["world"]["effects"][0]["modifiers"][0].update({"attribute": "Speed"})),
               "current.MoveSpeed: expected 0, got 300")
expect_failure("two effects with one name",
               edit("C08-override-priority",
                    lambda s: s["world"]["effects"][1].update({"name": "Freeze"})),
               "duplicate effect name 'Freeze'")

print("== 8. The genre-pack adapter refuses what it cannot model ==")
expect_failure("an unknown pack",
               edit("G16-combat-block-slows-movement", lambda s: s["pack"].update({"name": "combatt"})),
               "genre pack 'combatt'")
expect_failure("an unknown controller",
               edit("G16-combat-block-slows-movement",
                    lambda s: s["pack"].update({"controller": "GC_Nobody"})),
               "no controller named 'GC_Nobody'")
expect_failure("an effect that scores through an Execution Calculation (engine seam)",
               edit("G08-puzzle-combo-and-cascade",
                    lambda s: s["timeline"].insert(0, {"at": 0, "apply": "GE_MatchClear"})),
               "GE_MatchClear", "['executions']", "cannot model")
expect_failure("a live AttributeBased magnitude whose backing attribute changes",
               edit("G09-casual-income-rate",
                    lambda s: s["pack"].update({"attributes": ["CurrencyPerSecond", "Currency"]})),
               "GE_PassiveIncome", "backing attribute 'CurrencyPerSecond' is modified")
expect_failure("a scope that cuts an attribute from its bound",
               edit("G13-shooter-shield-regeneration",
                    lambda s: s["pack"].update({"attributes": ["Shield"]})),
               "Shield is bounded by 'MaxShield'")
expect_failure("a base_values entry for an unknown attribute",
               edit("G13-shooter-shield-regeneration",
                    lambda s: s["pack"].update({"base_values": {"Sheild": 20}})),
               "unknown attribute 'Sheild'")
check("the scope really drops other modifiers: the survival world has three attributes",
      [a["name"] for a in R.pack_world(read(CORPUS, "G03-survival-sprint-drains-stamina"),
                                       GENRES)["attributes"]]
      == ["MaxStamina", "Stamina", "MoveSpeed"],
      str([a["name"] for a in R.pack_world(read(CORPUS, "G03-survival-sprint-drains-stamina"),
                                           GENRES)["attributes"]]))
rpg = R.pack_world(read(CORPUS, "G10-rpg-weapon-damage"), GENRES)
strength = next(e for e in rpg["effects"] if e["name"] == "GE_MainStat_Strength")
check("a constant AttributeBased magnitude is evaluated from the pack's numbers",
      strength["modifiers"] == [{"attribute": "WeaponDamage", "operation": "Multiply",
                                 "magnitude": 1.5, "channel": "MainStat"}],
      str(strength["modifiers"]))
check("startup effects come from the controller file, in declared order",
      rpg["startup"] == ["GE_MainStat_Strength", "GE_Weapon_FireSword"]
      and rpg["owned_tags"] == ["State.Alive", "Class.Barbarian"], str(rpg["startup"]))
def edit_pack_file(corpus):
    """A pack edit must change the outcome: the scenario reads the real files."""
    genres = corpus.parent.parent / "genres"
    shutil.copytree(GENRES / "combat", genres / "combat")
    path = genres / "combat" / "entities" / "effect_blocking.yaml"
    text = path.read_text(encoding="utf-8")
    assert text.count("value: 0.5\n") == 1
    path.write_text(text.replace("value: 0.5\n", "value: 0.75\n"), encoding="utf-8")
with tempfile.TemporaryDirectory(prefix="ugas-core-") as tmp:
    corpus = Path(tmp) / "conformance" / "core"
    shutil.copytree(CORPUS, corpus)
    for name in list(json.loads((corpus / "manifest.json").read_text())["scenarios"]):
        if name != "G16-combat-block-slows-movement":
            (corpus / f"{name}.json").unlink()
    (corpus / "manifest.json").write_text(
        json.dumps({"scenarios": ["G16-combat-block-slows-movement"]}), encoding="utf-8")
    edit_pack_file(corpus)
    failures = R.run(corpus)["failures"]  # default genres: beside conformance/
check("editing a pack's entity file changes a G scenario's result (it is really loaded)",
      any("current.MoveSpeed: expected 250, got 375.0" in f for f in failures),
      f"got {failures[:2]!r}")
def qualify_pack_file(corpus):
    """The same pack effect with its attributes written Set.Attribute (§6.5)."""
    genres = corpus.parent.parent / "genres"
    shutil.copytree(GENRES / "combat", genres / "combat")
    path = genres / "combat" / "entities" / "effect_blocking.yaml"
    text = path.read_text(encoding="utf-8")
    assert text.count("  - attribute: ") == 2
    path.write_text(text.replace("  - attribute: ", "  - attribute: FighterCombatSet."), encoding="utf-8")
with tempfile.TemporaryDirectory(prefix="ugas-core-") as tmp:
    corpus = Path(tmp) / "conformance" / "core"
    shutil.copytree(CORPUS, corpus)
    for name in list(json.loads((corpus / "manifest.json").read_text())["scenarios"]):
        if name != "G16-combat-block-slows-movement":
            (corpus / f"{name}.json").unlink()
    (corpus / "manifest.json").write_text(
        json.dumps({"scenarios": ["G16-combat-block-slows-movement"]}), encoding="utf-8")
    qualify_pack_file(corpus)
    qualified = R.run(corpus)
check("a pack effect whose attributes are written Set.Attribute gives the bare names' result (§6.5)",
      qualified["failures"] == [] and qualified["scenarios"] == 1 and qualified["checks"] > 0, f"got {qualified!r}"[:300])

print("== 9. Checking another runtime's observations (--results) ==")
def reference_observations():
    observed = {}
    for scenario in scenarios:
        reference = R.Reference(scenario, GENRES)
        observed[scenario["id"]] = [reference.observe(e) for e in scenario["expect"]]
    return json.loads(json.dumps(observed))  # what an adapter's JSON file would hold

good = reference_observations()
check("the reference's own observations pass",
      R.run(CORPUS, GENRES, good)["failures"] == [])
def with_results(change):
    results = copy.deepcopy(good)
    change(results)
    return R.run(CORPUS, GENRES, results)["failures"]
def perturb(results):
    results["B06-over-cap-hit-is-visible"][-1]["current"]["Health"] = 100.0
failures = with_results(perturb)
check("an observation that disagrees fails, and only that one",
      len(failures) == 1 and "B06-over-cap-hit-is-visible" in failures[0]
      and "expected 70, got 100.0" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: r.pop("T01-two-effects-one-tag"))
check("a scenario missing from the results fails",
      len(failures) == 1 and "T01-two-effects-one-tag" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: r["T01-two-effects-one-tag"].pop())
check("too few observations fail", len(failures) == 1 and "one observation per" in failures[0])
failures = with_results(lambda r: r.update({"Z99-made-up": []}))
check("an unknown scenario id in the results fails",
      len(failures) == 1 and "Z99-made-up" in failures[0], f"got {failures!r}")
def boolean_count(results):
    results["T01-two-effects-one-tag"][0]["tags"]["State.Debuff.Burning"] = True
check("a boolean is not a tag count of 1", len(with_results(boolean_count)) == 1)
def float_count(results):
    results["P04-sixty-executions-in-one-second"][1]["count"] = 60.0
check("an execution count must be an integer", len(with_results(float_count)) == 1)
def missing_key(results):
    del results["C01-spec-worked-example"][0]["base"]
failures = with_results(missing_key)
check("an observation missing an asserted key fails",
      len(failures) == 1 and "base: missing" in failures[0], f"got {failures!r}")
def string_affordable(results):
    results["G01-strategy-unit-energy"][1]["affordable"] = "false"
check("an affordability must be a boolean", len(with_results(string_affordable)) == 1)
check("a non-object observation fails",
      len(with_results(lambda r: r["C01-spec-worked-example"].__setitem__(0, 487.5))) == 1)
def single_precision(results):
    # What a float32 runtime reports for 0.44 and for an event due at t = 7.
    results["G05-racing-surface-grip"][3]["current"]["TireGripMultiplier"] = 0.4399999976158142
    results["X07-merge-keeps-the-period-schedule"][3]["sequence"][-1]["at"] = 7.000000476837158
failures = with_results(single_precision)
check("single-precision residue fails at the corpus's own tolerance",
      len(failures) == 2 and "current.TireGripMultiplier" in failures[0]
      and "sequence" in failures[1], f"got {failures!r}")
def with_tolerance(change, rel_tol, abs_tol):
    results = copy.deepcopy(good)
    change(results)
    return R.run(CORPUS, GENRES, results, rel_tol, abs_tol)["failures"]
check("and passes at a looser one, for values and for event times",
      with_tolerance(single_precision, 1e-5, 1e-5) == [])
failures = with_tolerance(perturb, 1e-5, 1e-5)
check("a looser tolerance still fails a wrong value",
      len(failures) == 1 and "B06-over-cap-hit-is-visible" in failures[0], f"got {failures!r}")
check("a looser tolerance does not loosen counts, outcomes or booleans",
      len(with_tolerance(float_count, 1e-5, 1e-5)) == 1
      and len(with_tolerance(boolean_count, 1e-5, 1e-5)) == 1
      and len(with_tolerance(string_affordable, 1e-5, 1e-5)) == 1)
try:
    R.run(CORPUS, GENRES, None, 1e-5, 1e-5)
    refused = False
except ValueError:
    refused = True
check("the reference implementation cannot be run at a looser tolerance", refused)

print("== 10. Command line ==")
def cli(*args):
    proc = subprocess.run([sys.executable, str(ROOT / "scripts" / "run_core_conformance.py"),
                           *args], capture_output=True, text=True, timeout=120)
    return proc.returncode, proc.stdout.strip().splitlines(), proc.stderr
code, out, err = cli()
check("exit 0 and a one-line summary naming the counts",
      code == 0 and len(out) == 1 and err == ""
      and out[0].startswith("core conformance (reference): ok")
      and f"{len(scenarios)} scenarios" in out[0] and "0 failure(s)" in out[0], f"got {out!r}")
with tempfile.TemporaryDirectory(prefix="ugas-core-") as tmp:
    corpus = Path(tmp) / "conformance" / "core"
    shutil.copytree(CORPUS, corpus)
    edit("C01-spec-worked-example", wrong_value)(corpus)
    code, out, err = cli("--corpus", str(corpus), "--genres", str(GENRES))
    check("a failing corpus exits 1, lists the failure and ends with the summary",
          code == 1 and out[0].startswith("FAIL C01-spec-worked-example")
          and "FAILED" in out[-1] and "1 failure(s)" in out[-1] and "Traceback" not in err,
          f"exit {code}, got {out!r} {err!r}")
    duplicate_key(corpus)
    code, out, err = cli("--corpus", str(corpus), "--genres", str(GENRES))
    check("an unloadable corpus exits 1 without a traceback",
          code == 1 and any("duplicate key" in line for line in out)
          and "could not be loaded" in out[-1] and "Traceback" not in err,
          f"exit {code}, got {out!r} {err!r}")
    results_path = Path(tmp) / "observed.json"
    results_path.write_text(json.dumps(good), encoding="utf-8")
    code, out, err = cli("--results", str(results_path))
    check("--results with matching observations exits 0",
          code == 0 and out[-1].startswith("core conformance (results): ok"), f"got {out!r}")
    bad = copy.deepcopy(good)
    perturb(bad)
    results_path.write_text(json.dumps(bad), encoding="utf-8")
    code, out, err = cli("--results", str(results_path))
    check("--results with a wrong observation exits 1",
          code == 1 and "1 failure(s)" in out[-1], f"got {out!r}")
    floats = copy.deepcopy(good)
    single_precision(floats)
    results_path.write_text(json.dumps(floats), encoding="utf-8")
    code, out, err = cli("--results", str(results_path))
    check("--results with single-precision residue exits 1 by default",
          code == 1 and "2 failure(s)" in out[-1], f"got {out!r}")
    code, out, err = cli("--results", str(results_path), "--rel-tol", "1e-5",
                         "--abs-tol", "1e-5")
    check("--rel-tol and --abs-tol pass it, and the summary states the tolerance",
          code == 0
          and out[-1].startswith("core conformance (results, rel-tol 1e-05, abs-tol 1e-05): ok"),
          f"got {out!r}")
    code, out, err = cli("--results", str(results_path), "--rel-tol", "1e-12")
    check("a tolerance tighter than the corpus's own is a usage error",
          code == 2 and out == [] and "at least 1e-09" in err, f"exit {code}, got {out!r} {err!r}")
    code, out, err = cli("--results", str(results_path), "--abs-tol", "nan")
    check("a tolerance that is not finite is a usage error",
          code == 2 and out == [] and "at least 1e-09" in err, f"exit {code}, got {out!r} {err!r}")
code, out, err = cli("--rel-tol", "1e-5")
check("a tolerance without --results is a usage error: the reference is not loosened",
      code == 2 and out == [] and "--results and --traces only" in err, f"exit {code}, got {out!r} {err!r}")
code, out, err = cli("--corpus", str(ROOT / "conformance" / "nowhere"))
check("a corpus directory that does not exist exits 1, not 0",
      code == 1 and "does not exist" in out[0] and "Traceback" not in err, f"got {out!r} {err!r}")

print("== 11. The corpus pins the order of an explicit removal (9.3 rule 6) ==")
def failing_with_removal_phase(phase):
    """Scenario ids that fail when the reference processes removals at `phase`."""
    correct = R.S.PHASE_REMOVE
    R.S.PHASE_REMOVE = phase
    try:
        return {f.split(":")[0] for f in R.run(CORPUS, GENRES)["failures"]}
    finally:
        R.S.PHASE_REMOVE = correct
check("the reference orders removals between applications and executions",
      R.S.PHASE_APPLY < R.S.PHASE_REMOVE < R.S.PHASE_TICK < R.S.PHASE_EXPIRE)
failing = failing_with_removal_phase(R.S.PHASE_APPLY - 0.5)
check("a removal processed before the applications of its instant fails B14 and X19",
      {"B14-instant-at-the-instant-of-removal",
       "X19-application-and-removal-at-one-instant"} <= failing, f"got {sorted(failing)}")
failing = failing_with_removal_phase(R.S.PHASE_TICK + 0.5)
check("a removal processed after the executions of its instant fails P14 and P15",
      {"P14-removal-at-an-execution-instant-prevents-it",
       "P15-removal-at-the-expiry-instant-ends-by-removal"} <= failing, f"got {sorted(failing)}")
check("and the reference is left as it was", R.run(CORPUS, GENRES)["failures"] == [])

print("== 12. No scenario depends on a runtime's time resolution (9.3 rule 7) ==")
closest = []
for scenario in scenarios:
    times = sorted({event.time for event in R.Reference(scenario, GENRES).trace.events})
    closest += [(later - earlier, scenario["id"]) for earlier, later in zip(times, times[1:])]
gap, where = min(closest)
check("two different instants of a scenario are at least 0.01 apart",
      gap >= 0.01, f"{where}: {gap!r}")

print("== 13. Engine parts: written by the format, refused by the reference ==")
ENGINE = ROOT / "conformance" / "engine"
engine = R.load_corpus(ENGINE)
check("the core corpus holds no scenario with an engine part",
      not any(R.engine_parts(s) for s in scenarios))
check("every engine scenario is of series E and uses an engine part",
      bool(engine) and all(s["series"] == "E" and R.engine_parts(s) for s in engine))
parts_seen = {part for s in engine for part in R.engine_parts(s)}
check("the engine scenarios cover every engine part",
      parts_seen == {"several controllers", "an AttributeBased magnitude written inline",
                     "ability activation", "an `active` check",
                     "an AttributeBased Duration written inline", "a scene", "a `move` entry",
                     "a region evaluation", "abilities written inline", "an input trigger",
                     "an `ungrant` entry", "an `ungrant` check", "a `destroy` entry",
                     "a controller `seed`", "a `seed` on an `activate` entry",
                     "a world save", "a snapshot of one controller among several",
                     "an Area written inline", "a supplied `origin`", "a placement `Rotation`",
                     "an `unload` entry"},
      f"got {sorted(parts_seen)}")
by_id_engine = {s["id"]: s for s in engine}
by_id_all = {**{s["id"]: s for s in scenarios}, **by_id_engine}
check("an AttributeBased Duration written inline is an engine part, a curve Duration is not",
      R.engine_parts({"world": {"effects": [{"duration": {"type": "AttributeBased",
                                                          "backingAttribute": "Focus"}}]},
                      "timeline": [], "expect": []}) == ["an AttributeBased Duration written inline"]
      and R.engine_parts({"world": {"effects": [{"duration": {"type": "ScalableFloat",
                                                              "curve": "C"}}]},
                          "timeline": [], "expect": []}) == [])
check("the reference refuses an AttributeBased Duration by name",
      any("E13" in f and "an AttributeBased Duration written inline" in f
          for f in R.run(ENGINE, GENRES)["failures"]))
refused = R.run(ENGINE, GENRES)
check("the reference refuses every engine scenario, by the parts it uses",
      refused["checks"] == 0 and len(refused["failures"]) == len(engine)
      and all("does not run" in f and "--results" in f for f in refused["failures"])
      and any("several controllers" in f for f in refused["failures"])
      and any("ability activation" in f for f in refused["failures"]),
      f"got {refused['failures'][:2]!r}")
code, out, err = cli("--corpus", str(ENGINE))
check("so the engine corpus without --results exits 1, with a summary that counts series E",
      code == 1 and "FAILED" in out[-1] and f"E:{len(engine)}" in out[-1], f"got {out[-1:]!r}")

def echo(scenario):
    """The observations of a runtime that agrees with every expectation."""
    keys = ("current", "base", "tags", "all_tags", "count", "outcome", "targets", "sequence",
            "affordable", "active", "loaded", "grants", "removed", "reason")
    return [{k: e[k] for k in keys if k in e} for e in scenario["expect"]]
# A world save or a snapshot is a document a runtime writes, which `echo` cannot make
# from the expectations: those scenarios (E70 to E101, E117, E118, E134, E135) are left out of the echoed
# results, and out of what the copies of the engine corpus below report. The
# observations of a world save are tested on their own (`GOOD_WORLD`).
SAVING = {s["id"] for s in engine
          if {"a world save", "a snapshot of one controller among several"} & set(R.engine_parts(s))}
check("the scenarios that write a world save or one controller's snapshot are E70 to E101, E117, E118, "
      "E134 and E135",
      sorted(i[:4].rstrip("-") for i in SAVING)
      == sorted([f"E{n}" for n in range(70, 102)] + ["E117", "E118", "E134", "E135"]),
      f"got {sorted(SAVING)}")
echoed = [s for s in engine if s["id"] not in SAVING]
agreeing = json.loads(json.dumps({s["id"]: echo(s) for s in echoed}))
agreed = R.run(ENGINE, GENRES, agreeing)
agreed_failures = [f for f in agreed["failures"] if f.split(":")[0] not in SAVING]
check("a runtime's observations of the engine corpus are compared without the reference",
      agreed_failures == [] and agreed["checks"] == sum(len(s["expect"]) for s in echoed),
      f"got {agreed_failures[:2]!r}")
def engine_results(change):
    results = copy.deepcopy(agreeing)
    change(results)
    return "\n".join(R.run(ENGINE, GENRES, results)["failures"])
def observation(results, scenario_id, kind):
    scenario = next(s for s in engine if s["id"] == scenario_id)
    return next(o for e, o in zip(scenario["expect"], results[scenario_id]) if e["check"] == kind)
NITRO = "E03-activation-pays-the-cost-and-starts-the-cooldown"
DUEL = "E04-ability-hits-the-target-it-was-given"
check("a wrong activation outcome fails",
      "outcome: expected" in engine_results(
          lambda r: observation(r, NITRO, "activation").update({"outcome": "activated"})))
check("a wrong `active` answer fails",
      "active: expected" in engine_results(
          lambda r: observation(r, NITRO, "active").update({"active": True})))
check("an `active` answer that is a number, not a boolean, fails",
      "active: expected" in engine_results(
          lambda r: observation(r, NITRO, "active").update({"active": 0})))
check("a wrong value on a named controller fails",
      "current.WeaponDamage: expected 18" in engine_results(
          lambda r: observation(r, DUEL, "state")["current"].update({"WeaponDamage": 10.0})))

def engine_broken(mutate):
    """As `broken`, on a copy of the engine corpus beside a copy of the core one."""
    with tempfile.TemporaryDirectory(prefix="ugas-engine-") as tmp:
        corpus = Path(tmp) / "conformance" / "engine"
        shutil.copytree(ENGINE, corpus)
        mutate(corpus)
        try:
            return [f for f in R.run(corpus, GENRES, copy.deepcopy(agreeing))["failures"]
                    if f.split(":")[0] not in SAVING]
        except R.CorpusError as exc:
            return str(exc).splitlines()
def expect_engine_failure(label, scenario_id, change, *needles):
    problems = engine_broken(edit(scenario_id, change))
    text = "\n".join(problems)
    check(label, bool(problems) and all(n in text for n in needles), f"got {problems[:3]!r}")
check("an untouched copy of the engine corpus loads", engine_broken(lambda corpus: None) == [])
# Ids are in numeric order: by series letter, then by number, so `E100` follows `E99`.
def three_digit_id(first):
    def mutate(corpus):
        source = "E69-a-saved-state-with-a-cycle-is-refused"
        scenario = json.loads((corpus / f"{source}.json").read_text(encoding="utf-8"))
        scenario["id"] = "E900-a-three-digit-id"
        (corpus / "E900-a-three-digit-id.json").write_text(json.dumps(scenario), encoding="utf-8")
        manifest = json.loads((corpus / "manifest.json").read_text(encoding="utf-8"))
        if first:
            manifest["scenarios"].insert(manifest["scenarios"].index(source), scenario["id"])
        else:
            manifest["scenarios"].append(scenario["id"])
        (corpus / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return mutate
after = engine_broken(three_digit_id(False))
check("a three-digit id after a two-digit one is in order: the corpus loads, and only "
      "its missing results fail", bool(after) and all(p.startswith("E900-") for p in after),
      f"got {after[:3]!r}")
check("a three-digit id before a two-digit one is not",
      any("sorted and unique" in p for p in engine_broken(three_digit_id(True))))
BOLT = "E01-source-attribute-scales-an-instant"
expect_engine_failure("with several controllers an application must name its target",
                      BOLT, lambda s: s["timeline"][1].pop("target"), "timeline/1")
expect_engine_failure("and a state check must name its controller",
                      BOLT, lambda s: s["expect"][1].pop("controller"), "expect/1")
expect_engine_failure("a controller entry needs an id",
                      BOLT, lambda s: s["world"]["controllers"][0].pop("id"),
                      "world/controllers/0", "'id' is a required property")
expect_engine_failure("one controller is not several",
                      BOLT, lambda s: s["world"]["controllers"].pop(), "world/controllers")
expect_engine_failure("`controllers` and `attributes` do not go together",
                      BOLT, lambda s: s["world"].update({"attributes": [{"name": "A", "baseValue": 1}]}),
                      "world")
expect_engine_failure("an inline scenario cannot activate an ability",
                      BOLT, lambda s: s["timeline"].append({"at": 3.5, "activate": "GA_X", "controller": "mage"}),
                      "timeline/3")
expect_engine_failure("an inline AttributeBased magnitude is closed",
                      BOLT, lambda s: s["world"]["effects"][0]["modifiers"][0]["magnitude"].update({"curve": "C"}),
                      "world/effects/0/modifiers/0/magnitude")
expect_engine_failure("and it is AttributeBased, not another type",
                      BOLT, lambda s: s["world"]["effects"][0]["modifiers"][0]["magnitude"].update({"type": "SetByCaller"}),
                      "world/effects/0/modifiers/0/magnitude")
expect_engine_failure("a source that is not a declared controller",
                      BOLT, lambda s: s["timeline"][0].update({"source": "wizard"}),
                      "source names unknown controller 'wizard'")
expect_engine_failure("a check on a controller that is not declared",
                      BOLT, lambda s: s["expect"][1].update({"controller": "wizard"}),
                      "controller names unknown controller 'wizard'")
expect_engine_failure("two controllers with one id",
                      BOLT, lambda s: s["world"]["controllers"][1].update({"id": "mage"}),
                      "duplicate controller id 'mage'")
expect_engine_failure("an entry is an application or an activation, not both",
                      NITRO, lambda s: s["timeline"][0].update({"apply": "GE_NitroCost"}), "timeline/0")
expect_engine_failure("an activation has no remove_at",
                      NITRO, lambda s: s["timeline"][0].update({"remove_at": 1}), "timeline/0")
expect_engine_failure("an application has no cancel_at",
                      NITRO, lambda s: s["timeline"][1].update({"cancel_at": 2}), "timeline/1")
expect_engine_failure("a cancellation before its own activation",
                      NITRO, lambda s: s["timeline"][2].update({"cancel_at": 1}),
                      "cancel_at is before the entry's own time")
expect_engine_failure("with one controller nothing names a controller",
                      NITRO, lambda s: s["timeline"][0].update({"controller": "car"}), "timeline/0")
expect_engine_failure("an activation outcome is activated or rejected",
                      NITRO, lambda s: s["expect"][1].update({"outcome": "blocked"}), "expect/1")
expect_engine_failure("an activation check must point at an activation",
                      NITRO, lambda s: s["timeline"][1].update({"id": "phase"})
                      or s["expect"][1].update({"id": "phase"}),
                      "is not the id of an `activate` entry")
expect_engine_failure("a moment that names no timeline entry",
                      NITRO, lambda s: s["expect"][2].update({"after": "nowhere"}),
                      "after names unknown timeline id 'nowhere'")
expect_engine_failure("pack controllers replace the single controller",
                      DUEL, lambda s: s["pack"].update({"controller": "GC_PlayerCharacter"}), "pack")
expect_engine_failure("a position is x, y, z",
                      DUEL, lambda s: s["pack"]["controllers"][0].update({"position": [0, 0]}),
                      "pack/controllers/0/position")
# Seeds of several controllers and of an activation (9.5 rules 3 and 5).
BARRAGE = "E62-an-activation-seeds-its-effects"
HAILSTORM = "E64-an-effect-on-another-controller-takes-its-seed-from-the-activation"
MOOR = "E66-a-region-effect-takes-its-seed-from-the-controller-it-lands-on"
check("a controller `seed` and a `seed` on an `activate` entry are engine parts, named",
      "a controller `seed`" in R.engine_parts(by_id_engine[HAILSTORM])
      and "a `seed` on an `activate` entry" in R.engine_parts(by_id_engine[HAILSTORM])
      and "a controller `seed`" in R.engine_parts(by_id_engine[MOOR])
      and "a `seed` on an `activate` entry" in R.engine_parts(by_id_engine[BARRAGE]))
check("the reference refuses them by name",
      any(HAILSTORM in f and "a controller `seed`" in f and "a `seed` on an `activate` entry" in f
          for f in refused["failures"])
      and any(MOOR in f and "a controller `seed`" in f for f in refused["failures"]))
expect_engine_failure("a pack controller has no seed",
                      DUEL, lambda s: s["pack"]["controllers"][0].update(seed="1"),
                      "pack/controllers/0")
expect_engine_failure("a world with a scene has no world seed",
                      MOOR, lambda s: s["world"].update(seed="1"), "world")


def seeded_grant_sources(scenario, step):
    """How many grants of the ability a seeded `activate` entry names its
    controller may come to hold over the whole scenario, counted conservatively:
    configuration grants, `grant` entries, and each `apply` of an effect that
    grants it to that controller. A source this cannot count (a pack, a startup
    effect, a region, an ability task applying such an effect) counts as two."""
    if "pack" in scenario:
        return 2
    world, ability = scenario["world"], step["activate"]
    single = "controllers" not in world and "scene" not in world
    who = step.get("controller")
    count = sum(g["abilityClass"] == ability for g in world.get("grants", []))
    count += sum(e.get("grant") == ability for e in scenario["timeline"])
    granting = {e["name"]: sum(g["abilityClass"] == ability for g in e.get("grantedAbilities", []))
                for e in world.get("effects", [])}
    granting = {name: n for name, n in granting.items() if n}
    for entry in scenario["timeline"]:
        if entry.get("apply") in granting and (single or entry.get("target") == who):
            count += granting[entry["apply"]]
    text = json.dumps({k: v for k, v in world.items() if k in ("configurations", "scene", "abilities")})
    if any(f'"{name}"' in text for name in granting):
        count += 2
    return count


seeded = [(s["id"], n, step) for corpus in (scenarios, engine) for s in corpus
          for n, step in enumerate(s["timeline"]) if "activate" in step and "seed" in step]
check("the corpora have seeded activations", bool(seeded))
check("a seeded `activate` has a `handle` or names an ability granted to its controller at most once",
      all("handle" in step or seeded_grant_sources(by_id_all[sid], step) <= 1
          for sid, _, step in seeded),
      str([f"{sid} timeline[{n}]" for sid, n, step in seeded
           if "handle" not in step and seeded_grant_sources(by_id_all[sid], step) > 1]))
check("and a second grant source fails it",
      seeded_grant_sources({"world": {"grants": [{"abilityClass": "A"}]},
                            "timeline": [{"at": 0, "grant": "A"}]},
                           {"activate": "A", "seed": "1"}) == 2)
expect_engine_failure("with Executions every controller entry has a seed",
                      HAILSTORM, lambda s: s["world"]["controllers"][1].pop("seed"),
                      "world", "'seed' is a required property")
expect_engine_failure("and every configuration of a scene",
                      MOOR, lambda s: s["world"]["configurations"][0].pop("seed"),
                      "world", "'seed' is a required property")
expect_engine_failure("a controller seed is decimal text",
                      HAILSTORM, lambda s: s["world"]["controllers"][0].update(seed="0x2a"),
                      "world/controllers/0/seed")
expect_engine_failure("a world with controllers has no world seed",
                      HAILSTORM, lambda s: s["world"].update(seed="1"), "world")
expect_engine_failure("an activation seed is decimal text",
                      BARRAGE, lambda s: s["timeline"][0].update(seed=42), "timeline/0")
expect_engine_failure("a seed belongs to an activation, not to an application",
                      HAILSTORM, lambda s: s["timeline"][2].update(seed="1"), "timeline/2")
expect_engine_failure("a controller seed above 2^64 - 1 is refused",
                      HAILSTORM, lambda s: s["world"]["controllers"][0].update(seed="18446744073709551616"),
                      "controller 'hero': seed 18446744073709551616 is above 2^64 - 1")
expect_engine_failure("and so is an activation seed",
                      BARRAGE, lambda s: s["timeline"][0].update(seed="99999999999999999999"),
                      "timeline[0]: seed 99999999999999999999 is above 2^64 - 1")
def not_engine(scenario):
    scenario["timeline"] = [e for e in scenario["timeline"] if "apply" in e]
    scenario["expect"] = [e for e in scenario["expect"] if e["check"] in ("affordable", "events")]
expect_engine_failure("series E is only for what the reference does not run",
                      NITRO, not_engine, "the reference implementation does not run, and it runs this one")
def two_controllers(scenario):
    scenario["world"] = {"controllers": [
        {"id": "a", "attributes": scenario["world"]["attributes"]},
        {"id": "b", "attributes": scenario["world"]["attributes"]}],
        "effects": scenario["world"]["effects"]}
    for entry in scenario["timeline"]:
        entry["target"] = "a"
    for entry in scenario["expect"]:
        entry["controller"] = "a"
expect_failure("and no other series may use an engine part",
               edit("C01-spec-worked-example", two_controllers),
               "several controllers", "only series E may")
expect_failure("a core scenario with one controller cannot name a target",
               edit("C01-spec-worked-example", lambda s: s["timeline"][0].update({"target": "a"})),
               "timeline/0")
try:
    R.Reference(engine[0], GENRES)
    refused_directly = ""
except R.CorpusError as exc:
    refused_directly = str(exc)
check("the reference refuses an engine scenario handed to it directly (the authoring grader's path)",
      "does not run several controllers" in refused_directly, f"got {refused_directly!r}")


print("\n== 14. run traces ==")
import copy  # noqa: E402

traces = R.reference_traces(CORPUS, GENRES)
validator = R.trace_validator()
check("the reference writes a trace for every scenario it runs",
      len(traces) == len([s for s in R.load_corpus(CORPUS)]) and len(traces) > 0)
check("every reference trace matches trace.schema.json",
      all(not list(validator.iter_errors(t)) for t in traces.values()))
check("a reference trace is the same run as itself",
      all(not R.compare_traces(t, copy.deepcopy(t)) for t in traces.values()))
P01 = traces["P01-duration-over-period-executions"]
check("a trace holds the events in order with the state after each",
      [(e["at"], e["event"]) for e in P01["events"][:3]]
      == [(0, "applied"), (1, "executed"), (2, "executed")]
      and P01["events"][1]["state"]["base"]["Health"] == 95
      and P01["initial"]["base"]["Health"] == 100)
check("only the event a timeline entry caused directly names it",
      P01["events"][0].get("timeline") == 0 and "timeline" not in P01["events"][1])
OWNED = next((t for t in traces.values() if t["initial"]["tags"]), None)
check("owned tags are in the initial state, without an event of their own",
      OWNED is not None and all(e.get("effect") != R.OWNED_TAGS_EFFECT
                                for t in traces.values() for e in t["events"]))


def trace_problems(mutate, source=P01):
    changed = copy.deepcopy(source)
    mutate(changed)
    errors = list(validator.iter_errors(changed))
    # Traces are compared only once they match the schema, as `check_traces` does.
    return errors, ([] if errors else R.compare_traces(source, changed))


def expect_trace_difference(label, mutate, needle):
    _, problems = trace_problems(mutate)
    check(f"a trace differs when {label}", any(needle in p for p in problems),
          f"got {problems}")


expect_trace_difference("a value is off",
                        lambda t: t["events"][1]["state"]["base"].update({"Health": 94.9}),
                        "base Health is 94.9")
_, tiny = trace_problems(lambda t: t["events"][1]["state"]["base"].update({"Health": 95 + 1e-12}))
check("a difference within the tolerance is the same run", tiny == [], f"got {tiny}")
expect_trace_difference("an event is missing",
                        lambda t: t["events"].pop(), "event(s), expected")
expect_trace_difference("two events are in another order",
                        lambda t: t["events"].__setitem__(slice(0, 2), t["events"][1::-1]),
                        "events[0]")
expect_trace_difference("an event is late",
                        lambda t: t["events"][1].update({"at": 1.5}), "at 1.5")
expect_trace_difference("a tag count is off",
                        lambda t: t["events"][1]["state"]["tags"].update({"State.X": 1}),
                        "tags are")
expect_trace_difference("an attribute is missing from a state",
                        lambda t: t["events"][1]["state"]["current"].pop("Health"),
                        "current holds []")
expect_trace_difference("the initial state differs",
                        lambda t: t["initial"]["base"].update({"Health": 1}), "initial:")
expect_trace_difference("the timeline entry is not named",
                        lambda t: t["events"][0].pop("timeline"), "timeline is None")
G18_TRACE = traces["G18-rpg-the-sword-lends-its-skill"]
check("a trace writes held_by null for the grant a startup effect holds",
      [g["ability"] for g in G18_TRACE["initial"]["grants"]] == ["GA_BasicAttack", "GA_Whirlwind"]
      and any(
          g == {"ability": "GA_FlameStrike", "level": 2, "input": "Ability2", "held_by": None}
          for e in G18_TRACE["events"] for g in e["state"]["grants"]),
      f"got {G18_TRACE['events'][:2]!r}")


def startup_grant(trace):
    return next(g for e in trace["events"] for g in e["state"]["grants"]
                if g["ability"] == "GA_FlameStrike" and g.get("held_by", 0) is None)


for label, mutate in (("free", lambda g: g.pop("held_by")),
                      ("at a timeline position", lambda g: g.update({"held_by": 0}))):
    errors, problems = trace_problems(lambda t: mutate(startup_grant(t)), G18_TRACE)
    check(f"a trace differs when a startup effect's grant is {label}",
          not errors and problems != [], f"got {errors} {problems}")


def expect_invalid_trace(label, mutate):
    errors, _ = trace_problems(mutate)
    check(f"the trace schema rejects {label}", bool(errors))


expect_invalid_trace("an event without a state", lambda t: t["events"][0].pop("state"))
expect_invalid_trace("an unknown event name", lambda t: t["events"][0].update({"event": "ticked"}))
expect_invalid_trace("an ability event name on an effect",
                     lambda t: t["events"][0].update({"event": "activated"}))
expect_invalid_trace("an event with both an effect and an ability",
                     lambda t: t["events"][0].update({"ability": "GA_X"}))
expect_invalid_trace("a tag held zero times",
                     lambda t: t["events"][0]["state"]["tags"].update({"State.X": 0}))
expect_invalid_trace("a controller named in a one-controller trace",
                     lambda t: t["events"][0].update({"controller": "hero"}))
SEVERAL = {
    "scenario": "E00-example", "duration": 1,
    "initial_states": {"a": P01["initial"], "b": P01["initial"]},
    "events": [
        {"at": 0, "event": "applied", "effect": "GE_Cost", "timeline": 0, "controller": "a",
         "states": {"a": P01["initial"], "b": P01["initial"]}},
        {"at": 0, "event": "activated", "ability": "GA_X", "timeline": 0, "controller": "a",
         "states": {"a": P01["initial"], "b": P01["initial"]}},
        {"at": 1, "event": "ended", "ability": "GA_X", "controller": "a",
         "states": {"a": P01["initial"], "b": P01["initial"]}}]}
check("the trace schema accepts several controllers and ability events",
      not list(validator.iter_errors(SEVERAL)),
      f"got {[e.message for e in validator.iter_errors(SEVERAL)][:2]}")
no_controller = copy.deepcopy(SEVERAL)
del no_controller["events"][0]["controller"]
check("with several controllers every event names one",
      bool(list(validator.iter_errors(no_controller))))

with tempfile.TemporaryDirectory() as tmp:
    out = Path(tmp) / "traces"
    written = R.write_traces(out, CORPUS, GENRES)
    outcome = R.check_traces(out, CORPUS, GENRES)
    check("written reference traces compare clean",
          written == len(traces) and outcome["failures"] == []
          and outcome["traces"] == written, f"got {outcome['failures'][:2]}")
    victim = out / "P01-duration-over-period-executions.trace.json"
    doc = json.loads(victim.read_text(encoding="utf-8"))
    doc["events"][2]["state"]["current"]["Health"] = 0
    victim.write_text(json.dumps(doc), encoding="utf-8")
    (out / "C01-spec-worked-example.trace.json").unlink()
    (out / "notes.txt").write_text("x", encoding="utf-8")
    failures = R.check_traces(out, CORPUS, GENRES)["failures"]
    check("a wrong trace is reported by scenario and event",
          any(f.startswith("P01-duration-over-period-executions: trace: events[2]")
              for f in failures), f"got {failures[:3]}")
    check("a missing trace is reported",
          any("C01-spec-worked-example: no trace" in f for f in failures))
    check("a stray file in the trace directory is reported",
          any(f.startswith("notes.txt") for f in failures))

print("== 15. Levels and curves (series M) ==")
DAMAGE = [{"in": 1, "out": 25}, {"in": 5, "out": 60}, {"in": 10, "out": 90}]
check("a curve is linear between two points and flat outside them",
      [R.curve_value(DAMAGE, x) for x in (0, 1, 3, 5, 7, 10, 40)]
      == [25.0, 25.0, 42.5, 60.0, 72.0, 90.0, 90.0],
      str([R.curve_value(DAMAGE, x) for x in (0, 1, 3, 5, 7, 10, 40)]))
check("a curve with one point is a constant",
      [R.curve_value([{"in": 4, "out": 7}], x) for x in (1, 4, 20)] == [7.0, 7.0, 7.0])
check("a curve out of order, and every curve of a repeated name, resolves nothing",
      sorted(R.usable_curves([
          {"name": "Good", "points": DAMAGE},
          {"name": "Falling", "points": [{"in": 5, "out": 1}, {"in": 1, "out": 2}]},
          {"name": "Level", "points": [{"in": 1, "out": 1}, {"in": 1, "out": 2}]},
          {"name": "Twice", "points": [{"in": 1, "out": 3}]},
          {"name": "Twice", "points": [{"in": 1, "out": 4}]}])) == ["Good"])
check("a pack magnitude that reads a curve is kept, with its Value",
      R.scalar_magnitude({"type": "ScalableFloat", "value": 2, "curve": "C",
                          "curveInput": "Level"}, "x")
      == {"type": "ScalableFloat", "value": 2, "curve": "C"}
      and R.scalar_magnitude({"type": "ScalableFloat", "value": 2}, "x") == 2.0)
check("a number magnitude is its long form, a static Value",
      R.scalar_magnitude(2, "x") == R.scalar_magnitude({"type": "ScalableFloat", "value": 2}, "x"))
check("a string entry of a controller list is its long form",
      R.long_form_controller({"name": "GC", "attributeSets": ["S", {"name": "T"}],
                              "abilities": ["GA"], "startupEffects": ["GE"]})
      == {"name": "GC", "attributeSets": [{"name": "S"}, {"name": "T"}],
          "abilities": [{"abilityClass": "GA"}], "startupEffects": [{"effectClass": "GE"}]})
check("an effect without durationPolicy is HasDuration with a duration, else Instant; a number period is {period: n}",
      R.long_form_effect({"name": "A", "duration": 3, "period": 1})
      == {"name": "A", "duration": 3, "period": {"period": 1}, "durationPolicy": "HasDuration"}
      and R.long_form_effect({"name": "B"})["durationPolicy"] == "Instant"
      and R.long_form_effect({"name": "C", "durationPolicy": "Infinite"}) == {"name": "C", "durationPolicy": "Infinite"})
check("an ability's effects list is its ApplyEffectTo* tasks, in listed order",
      R.long_form_ability({"name": "GA", "effects": ["GE_A", {"effect": "GE_B", "target": "Target"},
                                                       {"effect": "GE_C", "target": "Self"}]})
      == {"name": "GA", "tasks": [{"type": "ApplyEffectToOwner", "params": {"effectClass": "GE_A"}},
                                  {"type": "ApplyEffectToTarget", "params": {"effectClass": "GE_B"}},
                                  {"type": "ApplyEffectToOwner", "params": {"effectClass": "GE_C"}}]})
check("a duration group is durationPolicy and duration; a period's seconds is its period",
      R.long_form_effect({"name": "A", "duration": {"policy": "HasDuration", "seconds": 3},
                          "period": {"seconds": 1, "executeOnApplication": True}})
      == {"name": "A", "durationPolicy": "HasDuration", "duration": 3,
          "period": {"period": 1, "executeOnApplication": True}}
      and R.long_form_effect({"name": "B", "duration": {"policy": "Infinite"}})
      == {"name": "B", "durationPolicy": "Infinite"}
      and R.long_form_effect({"name": "C", "duration": {"seconds": 2}})
      == {"name": "C", "duration": 2, "durationPolicy": "HasDuration"})
check("a root id is the name; written beside name, both are left as written (§1.3)",
      R.long_form_effect({"id": "A", "durationPolicy": "Instant"}) == {"name": "A", "durationPolicy": "Instant"}
      and list(R.long_form_ability({"kind": "Ability", "id": "GA", "cost": "GE"})) == ["kind", "name", "cost"]
      and R.long_form_controller({"id": "GC", "attributeSets": ["S"]})
      == {"name": "GC", "attributeSets": [{"name": "S"}]}
      and R.named({"name": "A", "id": "B"}) == {"name": "A", "id": "B"}
      and R.named(R.named({"id": "A"})) == {"name": "A"})
check("a modifier's op is its operation, and add is Add; both keys or another value are left as written (§9.4)",
      R.long_form_effect({"name": "A", "durationPolicy": "Infinite", "modifiers": [
          {"attribute": "H", "op": "add", "magnitude": 1}, {"attribute": "H", "operation": "multiply", "magnitude": 2},
          {"attribute": "H", "op": "AddPost", "magnitude": 3}, {"attribute": "H", "op": "override", "magnitude": 4}]})
      ["modifiers"] == [{"attribute": "H", "operation": "Add", "magnitude": 1},
                        {"attribute": "H", "operation": "Multiply", "magnitude": 2},
                        {"attribute": "H", "operation": "AddPost", "magnitude": 3},
                        {"attribute": "H", "operation": "Override", "magnitude": 4}]
      and R.long_form_modifier({"op": "add", "operation": "Add"}) == {"op": "add", "operation": "Add"}
      and R.long_form_modifier({"op": "ADD"}) == {"op": "ADD"}
      and R.long_form_modifier({"operation": "set"}) == {"operation": "set"})
check("an attribute's default, base or initial is its defaultBaseValue; two spellings are left as written (§5.7)",
      R.long_form_attribute_set({"id": "S", "attributes": [
          {"name": "A", "default": 1}, {"name": "B", "base": 2, "max": 9}, {"name": "C", "initial": 3},
          {"name": "D", "defaultBaseValue": 4}, {"name": "E", "base": 5, "initial": 5}]})
      == {"name": "S", "attributes": [
          {"name": "A", "defaultBaseValue": 1}, {"name": "B", "defaultBaseValue": 2, "max": 9},
          {"name": "C", "defaultBaseValue": 3}, {"name": "D", "defaultBaseValue": 4},
          {"name": "E", "base": 5, "initial": 5}]})
check("attributes as a mapping are the list, in written order; an invalid mapping is left as written (§6.5)",
      R.long_form_attribute_set({"id": "S", "attributes": {"B": {"default": 2, "max": 9}, "A": {"base": 1}}})
      == {"name": "S", "attributes": [{"name": "B", "defaultBaseValue": 2, "max": 9},
                                      {"name": "A", "defaultBaseValue": 1}]}
      and R.long_form_attribute_set({"name": "S", "attributes": {"A": 1}}) == {"name": "S", "attributes": {"A": 1}}
      and R.long_form_attribute_set({"name": "S", "attributes": {"A": {"name": "A", "default": 1}}})
      == {"name": "S", "attributes": {"A": {"name": "A", "default": 1}}})
check("a controller entry's set is its name and initial its attributes; both spellings are left as written (§4.6)",
      R.long_form_controller({"name": "GC", "attributeSets": [
          "A", {"set": "B", "initial": {"X": 1, "B.Y": 2}}, {"name": "C", "initial": {"Z": 3}},
          {"name": "D", "set": "D"}, {"set": "E", "initial": {"X": 1}, "attributes": []}]})
      == {"name": "GC", "attributeSets": [
          {"name": "A"}, {"name": "B", "attributes": [{"name": "X", "baseValue": 1}, {"name": "B.Y", "baseValue": 2}]},
          {"name": "C", "attributes": [{"name": "Z", "baseValue": 3}]},
          {"name": "D", "set": "D"}, {"name": "E", "initial": {"X": 1}, "attributes": []}]})
check("a pack effect's Set.Attribute references are its attributes' names (§6.5)",
      R.bare_attributes({"name": "D", "modifiers": [
          {"attribute": "Vitals.Health", "operation": "Add",
           "magnitude": {"type": "AttributeBased", "backingAttribute": "Wallet.Cash"}}]})
      == {"name": "D", "modifiers": [
          {"attribute": "Health", "operation": "Add",
           "magnitude": {"type": "AttributeBased", "backingAttribute": "Cash"}}]}
      and R.bounds_of({"min": 0, "max": "Vitals.MaxHealth"}) == {"min": 0, "max": "MaxHealth"})
check("the short kind values type a pack document",
      [R.schema_kind({"kind": k}) for k in ("Effect", "Ability", "Controller")]
      == ["gameplay_effect", "gameplay_ability", "gameplay_controller"])
try:
    R.scalar_magnitude({"type": "SetByCaller", "dataTag": "Data.X"}, "x")
    refused = False
except R.CorpusError:
    refused = True
check("a pack magnitude of another type is still refused", refused)

M01, M09, M11, M12 = ("M01-curve-at-a-point", "M09-merge-takes-the-latest-level",
                      "M11-unresolved-curve-fails-the-application",
                      "M12-a-refused-curve-resolves-nothing")
expect_failure("the level of an application decides the magnitude",
               edit(M01, lambda s: s["timeline"][1].pop("level")),
               "base.Health: expected 115, got 150.0")
expect_failure("a merge at another level changes the magnitude",
               edit(M09, lambda s: s["timeline"][2].update({"level": 3})),
               "current.Power: expected 120, got 130.0")
expect_failure("a curve the world holds is resolved (the failure in M11 is the missing curve)",
               edit(M11, lambda s: s["world"]["curves"].append(
                   {"name": "NoSuchCurve", "points": [{"in": 1, "out": 1}]})),
               "outcome: expected 'rejected', got 'applied'")
expect_failure("points in ascending order are accepted (the failure in M12 is their order)",
               edit(M12, lambda s: s["world"]["curves"][0]["points"].reverse()),
               "outcome: expected 'rejected', got 'applied'")
expect_failure("a level is a whole number",
               edit(M01, lambda s: s["timeline"][1].update({"level": 2.5})), "timeline/1/level")
expect_failure("a level is at least 1",
               edit(M01, lambda s: s["timeline"][1].update({"level": 0})), "timeline/1/level")
expect_failure("a curve magnitude is closed",
               edit(M01, lambda s: s["world"]["effects"][0]["modifiers"][0]["magnitude"]
                    .update({"curveInput": "Level"})),
               "world/effects/0/modifiers/0/magnitude")
expect_failure("a curve magnitude names a curve",
               edit(M01, lambda s: s["world"]["effects"][0]["modifiers"][0]["magnitude"]
                    .pop("curve")),
               "world/effects/0/modifiers/0/magnitude")
expect_failure("a curve point is written In and Out",
               edit(M01, lambda s: s["world"]["curves"][0]["points"][0].update({"X": 1})),
               "world/curves/0/points/0")
expect_failure("a static Duration is still greater than zero",
               edit("X05-merge-end-is-the-latest",
                    lambda s: s["world"]["effects"][0].update({"duration": 0})),
               "world/effects/0/duration")
expect_engine_failure("an activation has no level",
                      NITRO, lambda s: s["timeline"][0].update({"level": 2}), "timeline/0")

def curve_in_a_pack(level):
    """G16 on a copy of the combat pack whose block reads a curve: a factor of 0.5 at
    level 1, 0.75 at level 3. Returns the run's failures."""
    with tempfile.TemporaryDirectory(prefix="ugas-core-") as tmp:
        corpus = Path(tmp) / "conformance" / "core"
        shutil.copytree(CORPUS, corpus)
        for name in list(json.loads((corpus / "manifest.json").read_text())["scenarios"]):
            if name != "G16-combat-block-slows-movement":
                (corpus / f"{name}.json").unlink()
        (corpus / "manifest.json").write_text(
            json.dumps({"scenarios": ["G16-combat-block-slows-movement"]}), encoding="utf-8")
        entities = Path(tmp) / "genres" / "combat" / "entities"
        shutil.copytree(GENRES / "combat", entities.parent)
        path = entities / "effect_blocking.yaml"
        text = path.read_text(encoding="utf-8")
        line = next(l for l in text.splitlines() if l.strip() == "value: 0.5")
        indent = line[:len(line) - len(line.lstrip())]
        path.write_text(text.replace(line, f"{indent}value: 1.0\n{indent}curve: BlockByLevel"),
                        encoding="utf-8")
        (entities / "curves.yaml").write_text(
            "$schema: https://ugas.jbltx.com/0/schemas/curve.json\nname: BlockByLevel\n"
            "points:\n  - {in: 1, out: 0.5}\n  - {in: 3, out: 0.75}\n", encoding="utf-8")
        scenario = read(corpus, "G16-combat-block-slows-movement")
        for step in scenario["timeline"]:
            if level is not None:
                step["level"] = level
        write(corpus, scenario)
        return R.run(corpus)["failures"]
check("a pack's curve entities are the world's curves (level 1 gives the shipped numbers)",
      curve_in_a_pack(None) == [], f"got {curve_in_a_pack(None)[:2]!r}")
check("and a pack application at another level reads the curve there",
      any("current.MoveSpeed: expected 250, got 375.0" in f for f in curve_in_a_pack(3)),
      f"got {curve_in_a_pack(3)[:2]!r}")

print("== 16. Scenes, regions and movement ==")
SWAMP = "E23-a-region-applies-on-entry-and-removes-its-own-instance-on-exit"
FILTER = "E25-a-filter-reads-tags-granted-earlier-in-the-evaluation"
REFUSED = "E22-an-override-on-an-unregistered-attribute-refuses-the-scene"
LANES = "E32-a-region-filter-requires-and-excludes-tags"
DUELSCENE = "E17-placements-are-the-controllers"
TRACK = "E36-racing-test-track"
by_id = {s["id"]: s for s in engine}
check("the reference refuses a scene, a move and a region evaluation by name",
      R.engine_parts(by_id[SWAMP]) == ["a scene", "a `move` entry", "a region evaluation"]
      and any("a scene" in f for f in R.run(ENGINE, GENRES)["failures"]))
check("a scene check is compared: loaded false passes",
      R.compare({"check": "scene", "loaded": False}, {"loaded": False}) == [])
check("and a scene the runtime loaded fails it",
      "loaded: expected False" in engine_results(
          lambda r: observation(r, REFUSED, "scene").update({"loaded": True})))
check("as does an answer that is not a boolean",
      R.compare({"check": "scene", "loaded": False}, {"loaded": 0}) != [])

# The schema: what the format's scene leaves out, and where a scene may be.
expect_engine_failure("a scene in the format has no Extends",
                      SWAMP, lambda s: s["world"]["scene"].update({"extends": ["Base"]}), "world/scene")
expect_engine_failure("no spawnPoints",
                      SWAMP, lambda s: s["world"]["scene"].update({"spawnPoints": []}), "world/scene")
expect_engine_failure("a placement has no playerIndex",
                      SWAMP, lambda s: s["world"]["scene"]["placements"][0].update({"playerIndex": 0}),
                      "world/scene/placements/0")
expect_engine_failure("nor Enabled",
                      SWAMP, lambda s: s["world"]["scene"]["placements"][0].update({"enabled": True}),
                      "world/scene/placements/0")
expect_engine_failure("a placement needs an instanceId",
                      SWAMP, lambda s: s["world"]["scene"]["placements"][0].pop("instanceId"),
                      "world/scene/placements/0")
expect_engine_failure("that is a handle",
                      SWAMP, lambda s: s["world"]["scene"]["placements"][0].update({"instanceId": "Inside"}),
                      "world/scene/placements/0/instanceId")
expect_engine_failure("a scene has at least one placement",
                      SWAMP, lambda s: s["world"]["scene"].update({"placements": []}),
                      "world/scene/placements")
expect_engine_failure("a region filter has no Affiliation",
                      LANES, lambda s: s["world"]["scene"]["regions"][0]["filter"].update({"affiliation": "Hostile"}),
                      "world/scene/regions/0/filter")
expect_engine_failure("a region applies an effect or grants a tag",
                      SWAMP, lambda s: [s["world"]["scene"]["regions"][0].pop(k)
                                        for k in ("appliedEffects", "grantedTags")],
                      "world/scene/regions/0")
expect_engine_failure("a sphere has a radius",
                      SWAMP, lambda s: s["world"]["scene"]["regions"][0].pop("radius"),
                      "world/scene/regions/0")
expect_engine_failure("a box has no negative half extent",
                      "E35-a-box-follows-its-orientation",
                      lambda s: s["world"]["scene"]["regions"][0].update({"halfExtents": [10, -1, 1]}),
                      "world/scene/regions/0/halfExtents/1")
expect_engine_failure("a scene needs configurations",
                      SWAMP, lambda s: s["world"].pop("configurations"), "world")
expect_engine_failure("a scene does not go with controllers",
                      SWAMP, lambda s: s["world"].update({"controllers": [
                          {"id": "x", "attributes": [{"name": "A", "baseValue": 1}]},
                          {"id": "y", "attributes": [{"name": "A", "baseValue": 1}]}]}), "world")
expect_engine_failure("configurations need a scene",
                      "E01-source-attribute-scales-an-instant",
                      lambda s: s["world"].update({"configurations": [
                          {"name": "C", "attributes": [{"name": "A", "baseValue": 1}]}]}), "world")
expect_engine_failure("a pack scene does not go with pack controllers",
                      TRACK, lambda s: s["pack"].update({"controllers": [
                          {"id": "a", "controller": "GC_PlayerVehicle"},
                          {"id": "b", "controller": "GC_PlayerVehicle"}]}), "pack")
expect_engine_failure("with a scene an application names its target",
                      SWAMP, lambda s: s["timeline"][2].pop("target"), "timeline/2")
expect_engine_failure("a move is a move and nothing else",
                      SWAMP, lambda s: s["timeline"][0].update({"apply": "Slow"}), "timeline/0")
expect_engine_failure("a move goes to x, y, z",
                      SWAMP, lambda s: s["timeline"][0].update({"to": [1, 2]}), "timeline/0")
expect_engine_failure("an evaluation evaluates regions",
                      SWAMP, lambda s: s["timeline"][1].update({"evaluate": "anchors"}), "timeline/1")
expect_engine_failure("an evaluation has no target",
                      SWAMP, lambda s: s["timeline"][1].update({"target": "walker"}), "timeline/1")
expect_engine_failure("a scenario without a scene evaluates no regions",
                      DUEL, lambda s: s["timeline"].append({"at": 2, "evaluate": "regions"}), "timeline/3")
expect_engine_failure("and has no scene check",
                      DUEL, lambda s: s["expect"].append({"check": "scene", "loaded": False}), "expect/11")
expect_engine_failure("a single-controller scenario moves nothing",
                      NITRO, lambda s: s["timeline"].append({"at": 2, "move": "car", "to": [1, 0, 0]}),
                      "timeline/")
check("several controllers with positions may move without a scene",
      not R.engine_problems({**by_id[DUEL], "timeline": by_id[DUEL]["timeline"] + [
          {"at": 2, "move": "rival", "to": [3, 0, 0]}]}))

# The runner: names, handles and the writing rules.
expect_engine_failure("a placement names a configuration of the world",
                      SWAMP, lambda s: s["world"]["scene"]["placements"][0].update({"controller": "Runner"}),
                      "placement 'inside' names unknown configuration 'Runner'")
expect_engine_failure("a startup effect names an effect of the world",
                      SWAMP, lambda s: s["world"]["scene"]["placements"][0].update({"startupEffects": [{"effectClass": "Haste"}]}),
                      "placement 'inside' names unknown effect 'Haste'")
expect_engine_failure("a region names effects of the world",
                      SWAMP, lambda s: s["world"]["scene"]["regions"][0].update({"appliedEffects": ["Mire"]}),
                      "region 'Swamp' names unknown effect 'Mire'")
expect_engine_failure("a configuration names effects of the world",
                      SWAMP, lambda s: s["world"]["configurations"][0].update({"startup_effects": ["Mire"]}),
                      "configuration 'Walker' names unknown effect 'Mire'")
expect_engine_failure("a pack scene's placement names a configuration of the pack",
                      DUELSCENE, lambda s: s["pack"]["scene"]["placements"][0].update({"controller": "GC_Nobody"}),
                      "placement 'hero' names unknown configuration 'GC_Nobody'")
expect_engine_failure("two placements with one instanceId",
                      SWAMP, lambda s: s["world"]["scene"]["placements"][1].update({"instanceId": "inside"}),
                      "duplicate controller id 'inside'")
expect_engine_failure("a check names a placement",
                      SWAMP, lambda s: s["expect"][0].update({"controller": "outside"}),
                      "controller names unknown controller 'outside'")
expect_engine_failure("a move names a placement",
                      SWAMP, lambda s: s["timeline"][0].update({"move": "runner"}),
                      "move names unknown controller 'runner'")
expect_engine_failure("a move names a placement that has a position",
                      SWAMP, lambda s: s["world"]["scene"]["placements"][1].pop("position"),
                      "moves 'walker', which has no position")
expect_engine_failure("the last move of an instant is followed by an evaluation",
                      SWAMP, lambda s: s["timeline"].pop(1),
                      "the last `move` at t=1 is not followed by an `evaluate` at that instant")
expect_engine_failure("an evaluation before the move does not count",
                      SWAMP, lambda s: s["timeline"].__setitem__(slice(0, 2), s["timeline"][1::-1]),
                      "the last `move` at t=1 is not followed")
expect_engine_failure("an evaluation at another instant does not count",
                      SWAMP, lambda s: s["timeline"][1].update({"at": 1.5}),
                      "the last `move` at t=1 is not followed")
expect_engine_failure("a scene check stands alone",
                      REFUSED, lambda s: s["expect"].append(
                          {"check": "state", "controller": "first", "at": 0, "current": {"Health": 100}}),
                      "a `scene` check stands alone")
expect_engine_failure("with an empty timeline",
                      REFUSED, lambda s: s["timeline"].append({"at": 0, "apply": "X", "target": "first"}),
                      "a `scene` check stands alone")
expect_engine_failure("and duration 0",
                      REFUSED, lambda s: s.update({"duration": 1}), "a `scene` check stands alone")
expect_engine_failure("an after on an evaluation names an entry",
                      FILTER, lambda s: s["expect"][0].update({"at": None}) or s["expect"][0].pop("at")
                      or s["expect"][0].update({"after": "nothing"}),
                      "after names unknown timeline id 'nothing'")


def scene_problems(change):
    """`engine_problems` of the racing track scenario on a copy of the racing pack
    whose shipped scene is rewritten by `change(document)`."""
    with tempfile.TemporaryDirectory(prefix="ugas-scene-") as tmp:
        genres = Path(tmp) / "genres"
        shutil.copytree(GENRES / "racing", genres / "racing")
        path = genres / "racing" / "entities" / "scene_test_track.yaml"
        import yaml
        document = yaml.safe_load(path.read_text(encoding="utf-8"))
        change(document)
        path.write_text(yaml.safe_dump(document, sort_keys=False), encoding="utf-8")
        return R.engine_problems(by_id[TRACK], genres)


check("the shipped scene a pack scenario names is read and accepted",
      R.engine_problems(by_id[TRACK], GENRES) == [] and scene_problems(lambda d: None) == [])
check("a pack scene that extends another is refused",
      any("extends another scene" in p for p in scene_problems(lambda d: d.update({"extends": ["Base"]}))))
check("a disabled placement in a pack scene is refused",
      any("is disabled" in p for p in scene_problems(
          lambda d: d["placements"][0].update({"enabled": False}))))
check("an enabled one is accepted",
      scene_problems(lambda d: d["placements"][0].update({"enabled": True})) == [])
check("a pack scene placement without an instanceId is refused",
      any("has no instanceId that is a handle" in p for p in scene_problems(
          lambda d: d["placements"][0].pop("instanceId"))))
check("as is one whose instanceId is not a handle",
      any("has no instanceId that is a handle" in p for p in scene_problems(
          lambda d: d["placements"][0].update({"instanceId": "Player Car"}))))
check("a pack scene's region names an effect of the pack",
      any("region 'MudPatch' names unknown effect 'GE_Biome_Tar'" in p for p in scene_problems(
          lambda d: d["regions"][1].update({"appliedEffects": ["GE_Biome_Tar"]}))))
expect_engine_failure("a pack scenario names a scene of the pack",
                      TRACK, lambda s: s["pack"].update({"scene": "NoTrack"}),
                      "pack 'racing' has no scene named 'NoTrack'")

# Parity: an inline scene of the format is a valid scene entity.
import yaml  # noqa: E402
from jsonschema import Draft7Validator  # noqa: E402
SCENE_SCHEMA = Draft7Validator(yaml.safe_load((ROOT / "schemas" / "scene.yaml").read_text(encoding="utf-8")))
inline = [(s["id"], s.get("world", s.get("pack", {})).get("scene")) for s in engine]
inline = [(i, scene) for i, scene in inline if isinstance(scene, dict)]
problems = [f"{i}: {e.message}" for i, scene in inline for e in SCENE_SCHEMA.iter_errors(scene)]
check("every inline scene of the corpus is a valid scene entity (schemas/scene.yaml)",
      len(inline) >= 19 and problems == [], f"got {len(inline)} scenes, {problems[:3]}")
check("and the parity test bites: a scene without Placements is not one",
      bool(list(SCENE_SCHEMA.iter_errors({"name": "S"}))))

# Traces of a scene scenario.
STATE = {"current": {"Armor": 10}, "base": {"Armor": 10}, "tags": {"Unit": 1},
         "position": [0, 0, 0], "regions": []}
INSIDE = {**STATE, "position": [10, 0, 0], "tags": {"Unit": 1, "Zone.Swamp": 1}, "regions": ["Swamp"]}
SCENE_TRACE = {
    "scenario": "E00-example", "duration": 1,
    "initial_states": {"walker": STATE},
    "events": [
        {"at": 1, "event": "moved", "timeline": 0, "controller": "walker",
         "states": {"walker": {**STATE, "position": [10, 0, 0]}}},
        {"at": 1, "event": "applied", "effect": "Slow", "timeline": 1, "controller": "walker",
         "states": {"walker": {**STATE, "position": [10, 0, 0]}}},
        {"at": 1, "event": "entered", "region": "Swamp", "timeline": 1, "controller": "walker",
         "states": {"walker": INSIDE}},
        {"at": 1, "event": "left", "region": "Swamp", "timeline": 1, "controller": "walker",
         "states": {"walker": STATE}}]}
check("the trace schema accepts one placement, positions, regions and region events",
      not list(validator.iter_errors(SCENE_TRACE)),
      f"got {[e.message for e in validator.iter_errors(SCENE_TRACE)][:2]}")


def scene_trace_invalid(change):
    changed = copy.deepcopy(SCENE_TRACE)
    change(changed)
    return bool(list(validator.iter_errors(changed)))


check("the trace schema rejects an entry without its region",
      scene_trace_invalid(lambda t: t["events"][2].pop("region")))
check("a region on an effect event",
      scene_trace_invalid(lambda t: t["events"][1].update({"region": "Swamp"})))
check("an effect on a move",
      scene_trace_invalid(lambda t: t["events"][0].update({"effect": "Slow"})))
check("a region event named like an effect event",
      scene_trace_invalid(lambda t: t["events"][2].update({"event": "applied"})))
check("a position that is not x, y, z",
      scene_trace_invalid(lambda t: t["events"][0]["states"]["walker"].update({"position": [1, 2]})))
check("a region listed twice",
      scene_trace_invalid(lambda t: t["events"][2]["states"]["walker"].update({"regions": ["Swamp", "Swamp"]})))

print("== 17. Saves and restores (14), series S ==")
S01 = "S01-a-round-trip-mid-period"
S02 = "S02-the-execution-on-application-is-neither-counted-nor-repeated"
S03 = "S03-a-capture-closes-its-instant"
S04 = "S04-an-expiry-on-its-own-execution-survives"
S05 = "S05-a-snapshot-restores-onto-a-later-clock"
S06 = "S06-a-queue-comes-back-in-order-with-its-handles"
S07 = "S07-records-are-in-activation-order"
S08 = "S08-a-merge-is-one-record-at-its-latest-level"
S09 = "S09-the-last-applied-override-still-wins"
S10 = "S10-base-values-are-restored-unclamped"
S11 = "S11-tags-come-from-the-records-and-the-configuration"
S12 = "S12-a-stale-handle-removes-nothing"
# The scenarios that advance a document (S54 on) are section 22's.
advancing = [s for s in scenarios if any("advance" in step for step in s["timeline"])]
saving = [s for s in scenarios if any("save" in step for step in s["timeline"])
          and s not in advancing]
loading = [s for s in scenarios if any("load" in step for step in s["timeline"])]
check("only series S saves, loads or advances, and every S scenario saves and restores, "
      "loads, or advances",
      {s["series"] for s in saving + loading + advancing} == {"S"}
      # A scenario may both load and advance (S68): each is counted once.
      and len({s["id"] for s in saving + loading + advancing}) == len(by_series["S"])
      and all(any("restore" in step for step in s["timeline"]) for s in saving))
check("every S scenario checks a snapshot",
      all(any(e["check"] == "saved" for e in s["expect"]) for s in saving))

# Every document the reference writes is a snapshot.
SNAPSHOT_SCHEMA = R.snapshot_validator()
documents = {}
for scenario in saving:
    reference = R.Reference(scenario, GENRES)
    for name, document in reference.saves.items():
        documents[(scenario["id"], name)] = document
errors = [(key, e.message) for key, d in documents.items() for e in SNAPSHOT_SCHEMA.iter_errors(d)]
check("every snapshot the reference writes validates against schemas/gc_snapshot.json",
      len(documents) == len(saving) and errors == [], f"got {errors[:2]}")
check("and breaks no rule of 14.3 that needs no game data",
      all(R.document_problems(d) == [] for d in documents.values()))
check("the schema check bites: a snapshot without Version is not one",
      bool(list(SNAPSHOT_SCHEMA.iter_errors({k: v for k, v in documents[(S01, "mid")].items()
                                             if k != "version"}))))
check("the generated owned-tags effect is not a record and takes no handle (S11)",
      [r["handle"] for r in documents[(S11, "mid")]["activeEffects"]] == ["1", "2"]
      and documents[(S11, "mid")]["lastEffectHandle"] == "2")
check("lastEffectHandle names the handle of an instance that has ended (S12)",
      documents[(S12, "empty")]["activeEffects"] == []
      and documents[(S12, "empty")]["lastEffectHandle"] == "1")
check("a waiting record keeps the handle its application returned (S06)",
      [(r["handle"], r["executionPolicyState"]["queueIndex"])
       for r in documents[(S06, "mid")]["activeEffects"]] == [("2", 0), ("3", 1)])


def exact_coincidence(record, period):
    """14.3.3: remainingDuration is (Period - periodElapsed) + n x Period, exactly."""
    elapsed = record["periodicState"]["periodElapsed"]
    return any(record["remainingDuration"] == (period - elapsed) + n * period for n in range(100))


burn = documents[(S04, "mid")]["activeEffects"][0]
check("an expiry on the instance's own execution is written so the two agree exactly (S04)",
      exact_coincidence(burn, 0.1), f"got {burn}")

# The trace: one `saved` and one `restored` event, nothing else, and a restore at
# the instant of its save changes nothing.
for scenario in saving:
    trace = traces[scenario["id"]]
    calls = [e for e in trace["events"] if "save" in e]
    check(f"{scenario['id'].split('-')[0]}: the trace has one saved and one restored event, each naming "
          f"its save and its timeline entry",
          [e["event"] for e in calls] == ["saved", "restored"]
          and [e["timeline"] for e in calls] == [i for i, step in enumerate(scenario["timeline"])
                                                 if "save" in step or "restore" in step])
same = [s for s in saving if next(st for st in s["timeline"] if "save" in st)["at"]
        == next(st for st in s["timeline"] if "restore" in st)["at"]]
check("a restore at the instant of its save leaves the state as it was",
      len(same) == 20 and all(
          [e["state"] for e in traces[s["id"]]["events"] if "save" in e][0]
          == [e["state"] for e in traces[s["id"]]["events"] if "save" in e][1] for s in same))
check("a timeline entry after a save is named by its own position (S12: b is entry 3)",
      [e.get("timeline") for e in traces[S12]["events"] if e.get("effect") == "Shield"
       and e["event"] == "applied"] == [0, 3])
check("the trace schema accepts saved and restored events",
      not list(validator.iter_errors(traces[S01])))
check("the trace schema rejects a saved event that names an effect",
      bool(list(validator.iter_errors(json.loads(json.dumps(traces[S01]).replace(
          '"save": "mid"', '"save": "mid", "effect": "Poison"', 1))))))
check("and a restored event without its save",
      bool(list(validator.iter_errors(json.loads(json.dumps(traces[S01]).replace(
          '"event": "restored", "save": "mid"', '"event": "restored"', 1))))))
check("and an effect event named saved",
      bool(list(validator.iter_errors(json.loads(json.dumps(traces[S01]).replace(
          '"event": "applied"', '"event": "saved"', 1))))))
_, moved = trace_problems(lambda t: t["events"].__setitem__(
    slice(3, 5), t["events"][4:2:-1]), traces[S01])
check("a trace whose restore comes before its save differs", any("events[3]" in p for p in moved),
      f"got {moved}")


def failing_with(target, name, replacement):
    """Scenario ids that fail when `target.name` is replaced by `replacement(original)`."""
    stored = vars(target)[name]  # a staticmethod stays one when it is put back
    setattr(target, name, replacement(getattr(target, name)))
    try:
        return {f.split(":")[0] for f in R.run(CORPUS, GENRES)["failures"]}
    finally:
        setattr(target, name, stored)


def with_record(change):
    """A mutation of `Engine._restore_record` that restores `change(record)` instead."""
    def wrap(original):
        def restore_record(self, record, now, definition):
            record = copy.deepcopy(record)
            change(record)
            return original(self, record, now, definition)
        return restore_record
    return wrap


def mutation(label, target, name, replacement, *expected):
    failing = failing_with(target, name, replacement)
    check(label, set(expected) <= failing, f"got {sorted(failing)}")


E = R.S.Engine
mutation("a restore that restarts the period, ignoring periodElapsed, fails S01",
         E, "_restore_record",
         with_record(lambda r: r.get("periodicState", {}).update({"periodElapsed": 0})), S01)


def execute_again(original):
    def restore_record(self, record, now, definition):
        original(self, record, now, definition)
        inst = self.instances[-1] if self.instances else None
        if inst is not None and inst.definition.execute_on_application:
            self._execute(inst, now)
    return restore_record


mutation("a restore that executes on application again fails S02", E, "_restore_record",
         execute_again, S02)


def count_on_application(original):
    def start(self, effect, now, handle, *rest):
        original(self, effect, now, handle, *rest)
        if effect.period is not None and effect.execute_on_application:
            self.instances[-1].executions += 1
    return start


mutation("an executionCount that counts the execution on application fails S02", E, "_start",
         count_on_application, S02)
mutation("a capture made before the executions and expiries of its instant fails S03",
         R.S, "PHASE_CALL", lambda original: R.S.PHASE_REMOVE + 0.25, S03)


def deadline(original):
    def restore_record(self, record, now, definition):
        return original(self, record, 0.0, definition)
    return restore_record


correct_remaining = E._remaining
E._remaining = lambda self, inst, now, elapsed: inst.expire_at
try:
    mutation("a snapshot that holds a deadline instead of a remaining duration fails S05",
             E, "_restore_record", deadline, S05)
finally:
    E._remaining = correct_remaining

renumbered = iter(range(1, 10 ** 6))
mutation("a restore that gives the records new handles fails S06 (the waiting instance)",
         E, "_restore_record", with_record(lambda r: r.update({"handle": str(next(renumbered))})),
         S06)
mutation("a capture in application (handle) order fails S07",
         E, "_record_order",
         lambda original: lambda self: sorted(original(self), key=lambda i: i.handle), S07)
mutation("a restore at the level of the first application fails S08",
         E, "_restore_record", with_record(lambda r: r.update({"level": 1})), S08)
mutation("a restore that installs the running records in reverse fails S09",
         E, "_in_queue_order",
         lambda original: staticmethod(lambda records: list(reversed(original(records)))), S09)


def clamp_on_load(original):
    def restore_base_values(self, document):
        original(self, document)
        R.S.clamp_base_values(list(self.attributes), self.attributes, self.clamp_rules)
    return restore_base_values


mutation("a restore that clamps the Base Values it loads fails S10",
         E, "_restore_base_values", clamp_on_load, S10)
mutation("a restore that does not generate the owned tags again fails S11",
         E, "_regenerate", lambda original: lambda self, effect, now: None, S11)
mutation("a capture that saves the generated owned-tags effect fails S11",
         E, "_record_order", lambda original: lambda self: list(self.instances), S11)
mutation("a restore that issues handles above the records only, not lastEffectHandle, fails S12",
         E, "_restored_last_handle",
         lambda original: staticmethod(lambda document, handles: max(handles, default=0)), S12)
E._remaining = lambda self, inst, now, elapsed: inst.expire_at - now
try:
    unadjusted = R.Reference(next(s for s in saving if s["id"] == S04), GENRES).saves["mid"]
finally:
    E._remaining = correct_remaining
check("a capture that does not make the coincidence exact breaks the S04 property above "
      "(the scenario's own values cannot see a one-ulp difference)",
      not exact_coincidence(unadjusted["activeEffects"][0], 0.1),
      f"got {unadjusted['activeEffects'][0]}")
check("and the reference is left as it was", R.run(CORPUS, GENRES)["failures"] == [])

# The `saved` check, against the reference and against a runtime's documents.
expect_failure("a wrong remaining duration in a snapshot fails",
               edit(S01, lambda s: s["expect"][0]["effects"][0].update({"remainingDuration": 7})),
               "remainingDuration is 7.5, expected 7")
expect_failure("a record field the expectation leaves out must be absent",
               edit(S01, lambda s: s["expect"][0]["effects"][0].pop("periodicState")),
               "periodicState is", "expected none")
expect_failure("a record the expectation lists must be there",
               edit(S03, lambda s: s["expect"][0]["effects"].append(
                   {"effectClass": "Poison", "durationPolicy": "HasDuration", "level": 1,
                    "instigatorGC": "controller", "remainingDuration": 1})),
               "effects: expected 1 record(s), got 0")
expect_failure("records are compared in order",
               edit(S07, lambda s: s["expect"][0]["effects"].reverse()),
               "effects[0] (Chain): effectClass is 'Regen'")
expect_failure("a queueIndex is compared exactly",
               edit(S06, lambda s: s["expect"][0]["effects"][1].update({"queueIndex": 2})),
               "executionPolicyState is")
expect_failure("a Base Value in a snapshot is compared",
               edit(S10, lambda s: s["expect"][0]["base"].update({"Health": 100})),
               "base.Health: expected 100, got 150.0")
expect_failure("an expected record has no Handle: handle numbers are the runtime's",
               edit(S01, lambda s: s["expect"][0]["effects"][0].update({"handle": "1"})),
               "expect/0")
expect_failure("an expected record is self-applied",
               edit(S01, lambda s: s["expect"][0]["effects"][0].update({"instigatorGC": "other"})),
               "expect/0")
expect_failure("a saved check names a save of the timeline",
               edit(S01, lambda s: s["expect"][0].update({"save": "nope"})),
               "names save 'nope', which no timeline entry writes")
expect_failure("a saved check needs a save",
               edit("P01-duration-over-period-executions", lambda s: s["expect"].append(
                   {"check": "saved", "save": "x", "base": {"Health": 1}})),
               "a `saved` check names a save, and the timeline has none")

# The timeline rules.
expect_failure("a save is one entry, not an application too",
               edit(S01, lambda s: s["timeline"][1].update({"apply": "Poison"})), "timeline/1")
expect_failure("a save is the last entry of its instant, but for its restore",
               edit(S01, lambda s: s["timeline"].insert(2, {"at": 2.5, "apply": "Poison"})),
               "a save is the last entry of its instant")
expect_failure("a restore is the last entry of its instant",
               edit(S01, lambda s: s["timeline"].append({"at": 2.5, "apply": "Poison"})),
               "a restore is the last entry of its instant")
expect_failure("a restore names an earlier save",
               edit(S01, lambda s: s["timeline"][2].update({"restore": "other"})),
               "restores 'other', which no earlier entry saves")
expect_failure("two saves do not share a name",
               edit(S05, lambda s: s["timeline"].insert(2, {"at": 3, "save": "early"})),
               "a second save named 'early'")
expect_failure("no application between a save and its later restore",
               edit(S05, lambda s: s["timeline"].insert(2, {"at": 3, "apply": "Shield"})),
               "an application between a save and its later restore")
expect_failure("an application check does not name a save",
               edit(S05, lambda s: s["expect"].append(
                   {"check": "application", "id": "load", "outcome": "applied"})),
               "is a save, a restore or a load, not an application")
expect_engine_failure("several controllers and no scene save one controller, named with `controller`",
                      DUEL, lambda s: s["timeline"].append({"at": 2, "save": "x"}),
                      "names the controller it captures with `controller`")
expect_engine_failure("and a `saved` check there names no controller: the snapshot is of one",
                      DUEL, lambda s: s["expect"].append({"check": "saved", "save": "x", "controller": "hero",
                                                          "base": {"A": 1}}),
                      "expect/")

# A runtime's documents (--results).
def document(results, scenario_id):
    scenario = next(s for s in scenarios if s["id"] == scenario_id)
    return next(o for e, o in zip(scenario["expect"], results[scenario_id])
                if e["check"] == "saved")["document"]
failures = with_results(lambda r: document(r, S01).pop("version"))
check("a runtime's document that does not validate against gc_snapshot fails",
      len(failures) == 1 and "does not validate against schemas/gc_snapshot.json" in failures[0],
      f"got {failures!r}")
failures = with_results(lambda r: document(r, S11)["activeEffects"][1].update({"handle": "1"}))
check("a handle used twice fails", len(failures) == 1 and "a Handle is used twice" in failures[0],
      f"got {failures!r}")
failures = with_results(lambda r: document(r, S06).update({"lastEffectHandle": "2"}))
check("a lastEffectHandle below a handle fails",
      len(failures) == 1 and "lastEffectHandle is below a Handle" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: document(r, S06)["activeEffects"].reverse())
check("a waiting record before a running one fails",
      any("a running record is listed after a waiting record" in f for f in failures),
      f"got {failures!r}")
failures = with_results(lambda r: document(r, S06)["activeEffects"][1].update(
    {"executionPolicyState": {"queueIndex": 2}}))
check("a gap in a queue fails", any("are not 0 .. n-1" in f for f in failures), f"got {failures!r}")
failures = with_results(lambda r: document(r, S01).update({"ownerActorId": "hero"}))
check("a snapshot of another controller fails",
      len(failures) == 1 and "ownerActorId is 'hero'" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: document(r, S01)["attributeSets"][0].update({"name": "Default"}))
check("an inline world's one Attribute Set is named attributes",
      len(failures) == 1 and "attributeSets are ['Default'], expected ['attributes']" in failures[0],
      f"got {failures!r}")
# Without a Reference (an engine scenario of one controller), the inline world still names it.
ONE_SAVED = next(s for s in scenarios if s["id"] == S01)
renamed = copy.deepcopy(document(good, S01))
renamed["attributeSets"][0]["name"] = "Default"
failures = R.saved_problems(check_of_saved := next(e for e in ONE_SAVED["expect"] if e["check"] == "saved"),
                            renamed, R.REL_TOL, R.ABS_TOL, None, ONE_SAVED)
check("with one controller and no Reference, the inline world's set is still named attributes",
      "attributeSets are ['Default'], expected ['attributes']" in failures
      and R.saved_problems(check_of_saved, document(good, S01), R.REL_TOL, R.ABS_TOL, None, ONE_SAVED) == [],
      f"got {failures!r}")
failures = with_results(lambda r: document(r, S01)["activeEffects"][0]["periodicState"].update(
    {"executionCount": 2.0}))
check("an executionCount must be an integer",
      len(failures) == 1 and "S01" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: document(r, S01)["activeEffects"][0].update(
    {"sourceAbility": "GA_Poison"}))
check("a field the core corpus never writes must be absent",
      len(failures) == 1 and "sourceAbility is 'GA_Poison', expected none" in failures[0],
      f"got {failures!r}")
check("the handle numbers are not compared: another runtime's numbering passes",
      with_results(lambda r: [rec.update({"handle": str(int(rec["handle"]) + 40)})
                              for rec in document(r, S07)["activeEffects"]]
                   and document(r, S07).update({"lastEffectHandle": "99"})) == [])

print("== 18. Loading a document (14.4 step 0, 14.4.1), series S ==")
S13 = "S13-a-written-snapshot-loads"
S30 = "S30-a-current-value-that-does-not-come-back-is-refused"
S71 = "S71-a-written-snapshot-with-streams-loads"
S79 = "S79-a-record-a-billion-periods-old-loads-and-executes-once-a-period"
LOADS = {s["id"]: s for s in loading}
LOADED = (S13, S71, S79)
REFUSED = {sid: next(e["reason"] for e in s["expect"] if e["check"] == "load")
           for sid, s in LOADS.items() if sid not in LOADED}
check("every load scenario checks its outcome, and three load",
      all(any(e["check"] == "load" for e in s["expect"]) for s in loading)
      and all(sid in LOADS for sid in LOADED) and len(REFUSED) == len(loading) - len(LOADED))
check("every reason that one controller can show has a scenario (dependency-cycle needs live "
      "magnitudes, an engine part)",
      set(REFUSED.values()) == set(R.REASONS) - {"dependency-cycle"}, f"got {set(REFUSED.values())}")

# Each refused document holds exactly one fault: with that check left out, the
# reference finds no other one and loads it.
def faults(document, scenario, clock=0.0):
    """Every reason that applies to `document` loaded at `clock`, each check made on its own."""
    reference = R.Reference(scenario, GENRES)
    definitions = R.effect_definitions(scenario, reference.world)
    found = set()
    version = document.get("version")
    if type(version) is int and version != R.S.SNAPSHOT_VERSION:
        found.add("unsupported-version")
        document = {**document, "version": R.S.SNAPSHOT_VERSION}
    if R.form_problems(document):
        found.add("malformed")
        return found  # nothing else can be read from it
    first = R.load_refusal(document, reference.world["sets"], definitions, reference.world["curves"],
                           reference.world["abilities"], clock=clock)
    if first is not None:
        found.add(first[0])
    return found


def load_step(sid):
    return next(st for st in LOADS[sid]["timeline"] if "load" in st)


single = {sid: faults(load_step(sid)["load"], LOADS[sid], load_step(sid)["at"]) for sid in REFUSED}
check("every refused document fails one check, the one its scenario names (14.4.1: when several "
      "fail any reason is correct, so a scenario holds one fault)",
      all(single[sid] <= {REFUSED[sid]} and (single[sid] or REFUSED[sid] == "value-mismatch")
          for sid in REFUSED), f"got {single}")

# The trace: one `loaded` or `refused` event, naming the entry; a refused load
# leaves the state as it was.
for sid, scenario in sorted(LOADS.items(), key=lambda item: R.id_order(item[0])):
    # S71 loads twice: the first load is checked here, the second by its scenario.
    events = [e for e in traces[sid]["events"] if "load" in e][:1]
    position = next(i for i, st in enumerate(scenario["timeline"]) if "load" in st)
    want = "loaded" if sid in LOADED else "refused"
    ok = len(events) == 1 and events[0]["event"] == want \
        and events[0]["load"] == scenario["timeline"][position]["id"] and events[0]["timeline"] == position and events[0].get("reason") == REFUSED.get(sid)
    if want == "refused":
        index = traces[sid]["events"].index(events[0])
        ok = ok and events[0]["state"] == traces[sid]["events"][index - 1]["state"]
    check(f"{sid.split('-')[0]}: the trace has one {want} event naming the load"
          + (", and the state after it is the state before" if want == "refused" else ""), ok,
          f"got {events}")
check("a load emits no applied and no execution on application (S13)",
      [e["event"] for e in traces[S13]["events"] if e.get("at") == 5] == ["executed", "loaded"])
def edited_trace(scenario_id, change):
    trace = copy.deepcopy(traces[scenario_id])
    for event in trace["events"]:
        if "load" in event:
            change(event)
    return trace


check("the trace schema rejects a refused event without its reason",
      bool(list(validator.iter_errors(edited_trace(S30, lambda e: e.pop("reason"))))))
check("and a loaded event with a reason",
      bool(list(validator.iter_errors(edited_trace(S13, lambda e: e.update({"reason": "malformed"}))))))
check("and a load event that names an effect",
      bool(list(validator.iter_errors(edited_trace(S13, lambda e: e.update({"effect": "Poison"}))))))
_, wrong = trace_problems(lambda t: [e.update({"reason": "malformed"}) for e in t["events"]
                                     if "reason" in e], traces[S30])
check("a trace with another reason differs", any("is refused" in p for p in wrong), f"got {wrong}")


def skipping(needle):
    """A mutation of a check function: a problem whose text holds `needle` is not found."""
    def wrap(original):
        def checked(*args):
            found = original(*args)
            if isinstance(found, list):
                return [p for p in found if needle not in p]
            return None if found is not None and needle in found[1] else found
        return checked
    return wrap


def sid(prefix):
    return next(s for s in LOADS if s.startswith(prefix))


def load_mutation(label, target, name, replacement, scenario_id):
    """`mutation` for one load scenario. A check left out lets a broken document
    through, and the restore of it may stop the reference outright: that fails
    the scenario too."""
    stored = vars(target)[name]
    setattr(target, name, replacement(getattr(target, name)))
    try:
        reference = R.Reference(LOADS[scenario_id], GENRES)
        failed = any(R.compare(e, reference.observe(e), sets=reference.world["sets"])
                     for e in LOADS[scenario_id]["expect"])
        detail = "it still passes"
    except Exception as exc:  # noqa: BLE001 - any stop is a failure of the scenario
        failed, detail = True, ""
    finally:
        setattr(target, name, stored)
    check(label, failed, detail)


for label, target, needle, prefix in [
        ("a load that reads any Version", "load_refusal", "Version", "S20"),
        ("no check of queueIndex values", "form_problems", "are not 0 .. n-1", "S21"),
        ("no check of a repeated Handle", "form_problems", "a Handle is used twice", "S22"),
        ("no check of the schema", "form_problems", "does not validate against", "S23"),
        ("no check of the effects a record names", "load_refusal", "effect ", "S24"),
        ("no check of the attributes a set names", "load_refusal", "Attribute ", "S25"),
        ("no check of a record's durationPolicy", "load_refusal", "durationPolicy", "S26"),
        ("no check of periodicState against Period", "load_refusal", "periodicState and Period", "S27"),
        ("no check of periodElapsed against Period", "load_refusal", "below the Period", "S28"),
        ("no check of a missing Base Value", "load_refusal", "no Base Value", "S29"),
        ("no check of lastEffectHandle", "form_problems", "lastEffectHandle is below", "S31"),
        ("no check of record order", "form_problems", "running record is listed after", "S32"),
        ("no check of activationOrder on some records", "form_problems", "some but not all", "S33"),
        ("no check of activationOrder order", "form_problems", "do not ascend", "S34"),
        ("no check of the schema's required fields", "form_problems", "does not validate against", "S35"),
        ("no check of ownerActorId", "load_refusal", "ownerActorId", "S36"),
        ("no check of the Attribute Sets a document names", "load_refusal", "Attribute Set", "S37"),
        ("no check of the abilities a document grants", "load_refusal", "ability", "S38"),
        ("no check of executionPolicyState against the policy", "load_refusal", "executionPolicyState", "S40"),
        ("no check of two RunInMerge records", "load_refusal", "RunInMerge", "S42"),
        ("no check that a magnitude can be evaluated", "load_refusal", "cannot be evaluated", "S43")]:
    load_mutation(f"{label} fails {prefix}", R, target, skipping(needle), sid(prefix))
load_mutation("no check of periodicState against Period fails S39 too", R, "load_refusal",
         skipping("periodicState and Period"), sid("S39"))
load_mutation("no check of executionPolicyState against the policy fails S41 too", R, "load_refusal",
         skipping("executionPolicyState"), sid("S41"))
load_mutation("no step 6 (value-mismatch) fails S30", R.Reference, "refusal",
         skipping("recomputes to"), S30)


def restore_anyway(original):
    def refusal(self, document, engine, now):
        found = original(self, document, engine, now)
        if found is not None and found[0] == "value-mismatch":
            engine.restore(document, now, self.definition)
        return found
    return refusal


load_mutation("a refused load that changes the state anyway fails S30", R.Reference, "refusal",
         restore_anyway, S30)
load_mutation("a load that executes on application fails S13", E, "_restore_record",
         lambda original: lambda self, record, now, definition: (
             original(self, record, now, definition), self._execute(self.instances[-1], now)),
         S13)
check("and the reference is left as it was after the load mutations",
      R.run(CORPUS, GENRES)["failures"] == [])

# The format and the runner's writing rules.
expect_failure("a load needs an id",
               edit(S13, lambda s: s["timeline"][1].pop("id")), "timeline/1")
expect_failure("a load is the last entry of its instant",
               edit(S13, lambda s: s["timeline"].append({"at": 5, "apply": "Poison"})),
               "a load is the last entry of its instant")
expect_failure("a removal after a load names a handle of the replaced state",
               edit(S13, lambda s: s["timeline"][0].update({"remove_at": 6})),
               "a removal after a load names a handle of the state the load replaced")
expect_failure("a load check names a load entry",
               edit(S13, lambda s: s["expect"][0].update({"id": "nope"})),
               "names load 'nope', which is not the id of a `load` entry")
expect_failure("a load check needs a load",
               edit("P01-duration-over-period-executions", lambda s: s["expect"].append(
                   {"check": "load", "id": "x", "outcome": "loaded"})),
               "a `load` check names a load, and the timeline has none")
expect_failure("a refused load check gives its reason",
               edit(S30, lambda s: s["expect"][0].pop("reason")), "expect/0")
expect_failure("a loaded load check gives none",
               edit(S13, lambda s: s["expect"][0].update({"reason": "malformed"})), "expect/0")
expect_failure("a wrong reason fails",
               edit(S30, lambda s: s["expect"][0].update({"reason": "malformed"})),
               "reason: expected 'malformed', got 'value-mismatch'")
expect_engine_failure("several controllers do not load",
                      DUEL, lambda s: s["timeline"].append({"at": 2, "id": "x", "load": {}}),
                      "several controllers and no scene has no `load`")
expect_engine_failure("nor check a load",
                      DUEL, lambda s: s["expect"].append({"check": "load", "id": "x", "outcome": "loaded"}),
                      "several controllers and no scene has no `load` check")

# A runtime's observations (--results).
def load_observation(results, scenario_id):
    scenario = next(s for s in scenarios if s["id"] == scenario_id)
    return next(o for e, o in zip(scenario["expect"], results[scenario_id]) if e["check"] == "load")


failures = with_results(lambda r: load_observation(r, S30).update({"reason": "content-mismatch"}))
check("a runtime that reports another reason fails",
      len(failures) == 1 and "reason: expected 'value-mismatch'" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: load_observation(r, S13).update({"outcome": "refused",
                                                                   "reason": "malformed"}))
check("a runtime that refuses a valid document fails",
      any("outcome: expected 'loaded'" in f for f in failures)
      and all(f.startswith(S13) for f in failures), f"got {failures!r}")

# A pack world's snapshot holds the attributes the world keeps, in the set the
# controller registers.
failures = with_results(lambda r: document(r, PACK_SAVE)["attributeSets"][0]["attributes"].append(
    {"name": "Health", "baseValue": 100}))
check("a pack world's snapshot that holds the whole set fails (S44)",
      len(failures) == 1 and "AttributeSet 'ShooterCombatSet' holds" in failures[0], f"got {failures!r}")

print("== 19. Abilities granted by an effect (9.8), series H and the grant saves of series S ==")
H = {s["id"][:3]: s["id"] for s in by_series["H"]}
SG = {s["id"][:3]: s["id"] for s in scenarios if s["id"][:3] in ("S45", "S46", "S47", "S48", "S49",
                                                                "S50", "S51", "S52", "S53")}
check("series H has the sixteen scenarios H01 to H16, and the grant saves are S45 to S53",
      sorted(H) == [f"H{n:02}" for n in range(1, 17)] and len(SG) == 9, f"got {sorted(H)} {sorted(SG)}")
check("every H scenario checks the grants",
      all(any(e["check"] == "grants" for e in s["expect"]) for s in by_series["H"]))
granting = [s for s in scenarios if R.has_grants(s)]
check("a trace state lists the grants exactly where the world can hold one",
      all(("grants" in traces[s["id"]]["initial"]) == R.has_grants(s) for s in scenarios)
      and all(("grants" in e["state"]) == R.has_grants(s) for s in scenarios
              for e in traces[s["id"]]["events"])
      and {s["series"] for s in granting} == {"G", "H", "S"})
check("every pack scenario's world can hold a grant: each controller's configuration grants",
      all(R.has_grants(s) for s in scenarios if "pack" in s))
check("the trace of H15 shows the grant in the state of the applied event, before the execution",
      [(e["event"], e["state"]["current"]["Mana"], len(e["state"]["grants"]))
       for e in traces[H["H15"]]["events"][:2]] == [("applied", 100.0, 1), ("executed", 110.0, 1)])

# Each rule a scenario pins: a reference that gets it wrong fails that scenario.
mutation("a running instance that makes no grant fails H01 and H02",
         E, "_make_grants", lambda original: lambda self, inst: None, H["H01"], H["H02"])
mutation("an instance whose grants outlive it fails H01, H02 and H04",
         E, "_drop_grants", lambda original: lambda self, inst: None, H["H01"], H["H02"], H["H04"])


def at_the_instance_level(original):
    def make_grants(self, inst):
        for ability, _, bound in inst.definition.granted_abilities:
            self._make_grant(ability, inst.definition.level, bound, inst.handle)
    return make_grants


mutation("a grant at the instance's level, not its entry's, fails H03 and H05",
         E, "_make_grants", at_the_instance_level, H["H03"], H["H05"])


def one_grant_per_ability(original):
    def make_grants(self, inst):
        held = {g.ability for g in self.grants}
        for ability, level, bound in inst.definition.granted_abilities:
            if ability not in held:
                held.add(ability)
                self._make_grant(ability, level, bound, inst.handle)
    return make_grants


mutation("a grant of an ability already held that is merged into the first fails H04 and H10",
         E, "_make_grants", one_grant_per_ability, H["H04"], H["H10"])
mutation("entries granted in reverse declaration order fail H10",
         E, "_make_grants", lambda original: lambda self, inst: [
             self._make_grant(a, lv, b, inst.handle)
             for a, lv, b in reversed(inst.definition.granted_abilities)], H["H10"])


def granting_at(kind, holder):
    """A mutation of `_emit`: an application whose event is `kind` also makes the
    effect's grants, held by the handle `holder(self, name)`, before its event."""
    def wrap(original):
        def emit(self, time, event, effect, save=None):
            if event == kind:
                # An effect an expiry applies is no config entry: it grants nothing here.
                definition = next((e for e in self.effects if e.name == effect), None)
                for ability, level, bound in definition.granted_abilities if definition else ():
                    self._make_grant(ability, level, bound, holder(self, effect))
            return original(self, time, event, effect, save)
        return emit
    return wrap


mutation("a merge that makes another grant fails H05 and H12",
         E, "_emit", granting_at("merge", lambda self, name: next(
             i.handle for i in self.instances if i.definition.name == name)), H["H05"], H["H12"])
mutation("a waiting instance that grants when it is queued fails H06 and H07",
         E, "_emit", granting_at("queued", lambda self, name: self.queues[name][-1].handle),
         H["H06"], H["H07"])
mutation("a failed application that still grants fails H08 and H13",
         E, "_emit", granting_at("rejected", lambda self, name: 0), H["H08"], H["H13"])
mutation("grants ordered direct grants first, not by when they were made, fails H09 and S46",
         E, "_order_grants",
         lambda original: lambda self: self.grants.sort(key=lambda g: (g.holder != 0, g.handle)),
         H["H09"], SG["S46"])
mutation("an expiry processed before the applications of its instant fails H11 and H12",
         R.S, "PHASE_EXPIRE", lambda original: -1, H["H11"], H["H12"])


def remove_the_newest(original):
    def ungrant(self, grant, now):
        if self.grants:
            self.grants.pop()
            self._emit(now, "ungrant", "")
            self._out[-1].title = grant.key
    return ungrant


mutation("a RemoveAbility that removes another grant than the one its handle names fails H14",
         E, "_title_ungrant", remove_the_newest, H["H14"])


def effect_grants_listed_too(original):
    def capture(self, now, owner, sets=None):
        document = original(self, now, owner, sets)
        document["grantedAbilities"] = [
            {"abilityClass": g.ability, "level": g.level, "handle": str(g.handle)} for g in self.grants]
        return document
    return capture


mutation("a snapshot that writes an instance's grants in grantedAbilities fails S45",
         E, "capture", effect_grants_listed_too, SG["S45"])
mutation("a record without its grantHandles fails S45, S46 and S47",
         E, "_running_record", lambda original: lambda self, inst, now, owner: {
             k: v for k, v in original(self, inst, now, owner).items() if k != "grantHandles"},
         SG["S45"], SG["S46"], SG["S47"])
mutation("a restore that does not order the grants by handle fails S46",
         E, "_order_grants", lambda original: lambda self: None, SG["S46"])


def waiting_grants_too(original):
    def restore_record(self, record, now, definition):
        original(self, record, now, definition)
        if R.queue_index(record) > 0:
            for ability, level, bound in definition(record["effectClass"], record["level"]).granted_abilities:
                self._make_grant(ability, level, bound, int(record["handle"]))
    return restore_record


mutation("a restore in which a waiting record grants fails S47",
         E, "_restore_record", waiting_grants_too, SG["S47"])


def renumbered_grants(original):
    def restore(self, document, now, definition):
        document = copy.deepcopy(document)
        for number, grant in enumerate(document["grantedAbilities"]):
            grant["handle"] = str(100 + number)
        document.pop("lastGrantHandle", None)
        return original(self, document, now, definition)
    return restore


mutation("a restore that gives the grants new handles fails S48",
         E, "restore", renumbered_grants, SG["S48"])
mutation("a restore that issues grant handles from the start again fails S49",
         E, "_restored_last_grant_handle", lambda original: staticmethod(lambda document: 0), SG["S49"])
for label, needle, prefix in [
        ("no check of the schema (a waiting record with grantHandles)", "does not validate against", "S50"),
        ("no check of grantHandles against the effect", "grantHandles are not as many", "S51"),
        ("no check of a repeated grant handle", "a grant handle is used twice", "S52"),
        ("no check of lastGrantHandle", "lastGrantHandle is below", "S53")]:
    target = "load_refusal" if prefix == "S51" else "form_problems"
    load_mutation(f"{label} fails {prefix}", R, target, skipping(needle), sid(prefix))
check("and the reference is left as it was after the grant mutations",
      R.run(CORPUS, GENRES)["failures"] == [])

# The checks and the format.
expect_failure("a grants check compares the order",
               edit(H["H09"], lambda s: s["expect"][1]["grants"].reverse()), "grants: expected")
expect_failure("a grants check compares held_by",
               edit(H["H04"], lambda s: s["expect"][0]["grants"][0].update({"held_by": "b"})),
               "grants: expected")
expect_failure("a grants check compares the input",
               edit(H["H01"], lambda s: s["expect"][2]["grants"][0].pop("input")), "grants: expected")
expect_failure("a grants check gives no handle",
               edit(H["H01"], lambda s: s["expect"][2]["grants"][0].update({"handle": 1})), "expect/2")
expect_failure("a grant held by an application without an id cannot be listed",
               edit(H["H01"], lambda s: (s["timeline"][0].pop("id"), s.update(
                   {"expect": [{"check": "grants", "at": 2, "grants": []}]}))),
               "has no id to name it by")
expect_failure("an Instant effect has no grantedAbilities",
               edit(H["H01"], lambda s: s["world"]["effects"][0].update({"durationPolicy": "Instant"})),
               "world/effects/0")
expect_failure("a grant entry is not an application too",
               edit(H["H14"], lambda s: s["timeline"][0].update({"apply": "Sword"})), "timeline/0")
expect_failure("only a grant entry has ungrant_at",
               edit(H["H01"], lambda s: s["timeline"][0].update({"ungrant_at": 4})), "timeline/0")
expect_failure("an ungrant_at before its grant",
               edit(H["H14"], lambda s: s["timeline"][0].update({"at": 2.5})),
               "ungrant_at is before the grant's own time")
expect_failure("a grant between a save and its later restore",
               edit(SG["S49"], lambda s: (s["timeline"].__setitem__(3, {**s["timeline"][3], "at": 3.5}),
                                          s["timeline"].insert(3, {"at": 3.2, "grant": "Kick"}))),
               "a grant between a save and its later restore")
expect_failure("a pack scenario writes no ungrant entry",
               edit("G16-combat-block-slows-movement", lambda s: s["timeline"].append(
                   {"at": 1, "ungrant": "GA_Block", "handle": {"held_by": "x"}})), "timeline/")
expect_failure("a pack scenario's grants check lists the configuration's grants",
               edit("G16-combat-block-slows-movement", lambda s: s["expect"].append(
                   {"check": "grants", "at": 0, "grants": []})), "grants")
expect_failure("a grant entry of a pack world names an ability of the pack",
               edit("G17-rpg-the-configuration-grants-come-first",
                    lambda s: s["timeline"][0].update({"grant": "GA_Nope"})),
               "'GA_Nope', which is no ability of the pack")
G17 = "G17-rpg-the-configuration-grants-come-first"
failures = with_results(lambda r: r[G17][0]["grants"].pop(0))
check("a runtime that drops a pack configuration's grant from a grants check fails (G17)",
      len(failures) == 1 and G17 in failures[0], f"got {failures!r}")
# A grant a startup effect's instance holds: `held_by` is null, neither absent nor a position.
G18 = "G18-rpg-the-sword-lends-its-skill"
failures = with_results(lambda r: r[G18][0]["grants"][2].pop("held_by"))
check("a runtime that reports a startup effect's grant as free fails (G18)",
      len(failures) == 1 and G18 in failures[0], f"got {failures!r}")
failures = with_results(lambda r: r[G18][0]["grants"][2].update({"held_by": 0}))
check("a runtime that gives a startup effect's grant a timeline position fails (G18)",
      len(failures) == 1 and G18 in failures[0], f"got {failures!r}")
failures = with_results(lambda r: r[G18][2]["grants"][3].update({"held_by": None}))
check("a runtime that reports a timeline application's grant as held by no entry fails (G18)",
      len(failures) == 1 and G18 in failures[0], f"got {failures!r}")
failures = with_results(lambda r: document(r, PACK_SAVE)["grantedAbilities"].pop(0))
check("a runtime whose pack snapshot drops a configuration grant fails (S44)",
      len(failures) == 1 and PACK_SAVE in failures[0], f"got {failures!r}")
expect_failure("a saved check compares the grants no instance holds",
               edit(SG["S46"], lambda s: s["expect"][0]["grants"].reverse()), "grants: expected")
expect_failure("a saved check compares how many grants a record holds",
               edit(SG["S45"], lambda s: s["expect"][0]["effects"][0].update({"grantHandles": 1})),
               "grantHandles holds 2 handle(s), expected 1")
expect_failure("and that a record holds none",
               edit(SG["S47"], lambda s: s["expect"][0]["effects"][0].pop("grantHandles")),
               "grantHandles is ['1'], expected none")
expect_failure("a load names only the abilities the world knows",
               edit(SG["S52"], lambda s: s["timeline"][1]["load"]["grantedAbilities"][0].update(
                   {"abilityClass": "Nope", "handle": "3"}) or s["expect"][0].update(
                   {"reason": "malformed"})), "reason: expected 'malformed', got 'unknown-reference'")
check("the pack adapter keeps an effect's grantedAbilities",
      R.neutral_effect({"name": "GE_Equip", "durationPolicy": "Infinite",
                        "grantedAbilities": [{"abilityClass": "GA_Strike", "level": 2,
                                              "inputId": "Strike", "Comment": "x"}]},
                       "rpg")["grantedAbilities"]
      == [{"abilityClass": "GA_Strike", "level": 2, "inputId": "Strike"}])
with tempfile.TemporaryDirectory(prefix="ugas-pack-grant-") as tmp:
    genres = Path(tmp) / "genres"
    shutil.copytree(GENRES / "rpg", genres / "rpg")
    (genres / "rpg" / "entities" / "effect_test_grant.yaml").write_text(
        "$schema: https://ugas.jbltx.com/x/schemas/gameplay_effect.json\n"
        "name: GE_TestGrant\ndurationPolicy: Infinite\n"
        "grantedAbilities:\n  - abilityClass: GA_Whirlwind\n", encoding="utf-8")
    pack_scenario = copy.deepcopy(next(s for s in scenarios if s["id"] == G17))
    pack_scenario["timeline"] = [{"at": 1, "id": "w", "apply": "GE_TestGrant"}]
    pack_scenario["expect"] = [{"check": "grants", "at": 1, "grants": []}]
    reference = R.Reference(pack_scenario, genres)
    observed = reference.observe(pack_scenario["expect"][0])["grants"]
check("a pack effect with grantedAbilities grants after the configuration's grants",
      [(g["ability"], g.get("held_by", "free")) for g in observed]
      == [("GA_BasicAttack", "free"), ("GA_Whirlwind", "free"), ("GA_FlameStrike", None),
          ("GA_Whirlwind", "w")],
      f"got {observed!r}")
try:
    R.S.parse_effects([{"name": "Scroll", "duration_policy": "Instant",
                        "granted_abilities": [{"ability": "Blast"}]}])
    refused = False
except R.S.ConfigError as exc:
    refused = "Instant" in str(exc)
check("the simulator refuses granted_abilities on an Instant effect", refused)

# An activation that names one grant among several (engine scenarios).
E03 = next(s["id"] for s in engine if s["id"].startswith("E03"))


def targeted(handle):
    def change(scenario):
        step = next(st for st in scenario["timeline"] if "activate" in st)
        step["handle"] = handle
    return change


check("an activation may name one grant by its position in grant order",
      engine_broken(edit(E03, targeted({"position": 0}))) == [])
check("or by the application whose instance holds it",
      engine_broken(edit(E03, lambda s: (targeted({"held_by": "x", "entry": 1})(s), next(
          st for st in s["timeline"] if "apply" in st).update({"id": "x"})))) == [])
expect_engine_failure("a handle that names an unknown entry", E03, targeted({"held_by": "nope"}),
                      "handle held_by 'nope' is not the id of an `apply` entry")
expect_engine_failure("a handle names one grant one way", E03,
                      targeted({"position": 0, "held_by": "x"}), "timeline/")
expect_failure("only an activation names a handle",
               edit(H["H01"], lambda s: s["timeline"][0].update({"handle": {"position": 0}})),
               "timeline/0")

# A runtime's observations and documents (--results).
failures = with_results(lambda r: r[H["H09"]][1]["grants"].reverse())
check("a runtime that lists the grants in another order fails",
      len(failures) == 1 and H["H09"] in failures[0], f"got {failures!r}")
failures = with_results(lambda r: r[H["H03"]][0]["grants"][0].update({"level": 3.0}))
check("a level must be an integer", len(failures) == 1, f"got {failures!r}")
check("grant handle numbers are not compared: another runtime's numbering passes",
      with_results(lambda r: [
          [g.update({"handle": str(int(g["handle"]) + 50)}) for g in document(r, SG["S46"])["grantedAbilities"]],
          [rec.update({"grantHandles": [str(int(h) + 50) for h in rec["grantHandles"]]})
           for rec in document(r, SG["S46"])["activeEffects"]],
          document(r, SG["S46"]).update({"lastGrantHandle": "99"})]) == [])
failures = with_results(lambda r: document(r, SG["S46"])["grantedAbilities"].reverse())
check("a runtime's snapshot whose grantedAbilities is not in grant order fails",
      any("not in grant order" in f for f in failures), f"got {failures!r}")
failures = with_results(lambda r: document(r, SG["S45"])["activeEffects"][0]["grantHandles"].reverse())
check("a runtime's record whose grantHandles do not ascend fails (declaration order is grant order)",
      any("do not ascend" in f for f in failures), f"got {failures!r}")
failures = with_results(lambda r: document(r, SG["S46"]).update({"lastGrantHandle": "1"}))
check("a runtime's snapshot whose lastGrantHandle is below a grant handle fails",
      any("lastGrantHandle is below a grant handle" in f for f in failures), f"got {failures!r}")

# Traces.
H06 = traces[H["H06"]]
check("a title grant has a granted event naming its entry, and an effect's grant none (9.8)",
      [(e["event"], e.get("ability"), e.get("timeline")) for e in H06["events"] if "ability" in e]
      == [("granted", "Kick", 2)]
      and H06["events"][-2]["state"]["grants"] == [{"ability": "Kick", "level": 1},
                                                   {"ability": "Parry", "level": 1, "held_by": 1}])
H14 = traces[H["H14"]]
check("its removal has an ungranted event, which no timeline entry caused directly",
      [(e["event"], "timeline" in e) for e in H14["events"] if "ability" in e]
      == [("granted", True), ("ungranted", False)])
_, moved = trace_problems(lambda t: t["events"][-2]["state"]["grants"].reverse(), H06)
check("a trace whose grants are in another order differs", any("grants are" in p for p in moved),
      f"got {moved}")
_, dropped = trace_problems(lambda t: [e["state"].pop("grants") for e in t["events"]]
                            and t["initial"].pop("grants"), H06)
check("a trace without the grants of a world that holds some differs",
      any("grants are" in p for p in dropped), f"got {dropped}")
_, renamed = trace_problems(lambda t: t["events"][2].update({"ability": "Punch"}), H06)
check("a trace whose title grant names another ability differs", any("is granted" in p for p in renamed),
      f"got {renamed}")
errors, _ = trace_problems(lambda t: t["events"][2].update({"effect": "Stance"}), H06)
check("the trace schema rejects a granted event that names an effect", bool(errors))
errors, _ = trace_problems(lambda t: t["events"][-1]["state"]["grants"][0].update({"handle": 3}), H06)
check("and a listed grant with a handle", bool(errors))

print("== 20. The round-trip pass (14.1): a save and a restore change nothing ==")
plan = R.round_trip_corpus(scenarios)
RT = "P01-duration-over-period-executions"
ran = {original["id"]: (rewritten, instants, inserted)
       for original, rewritten, instants, inserted in plan["runs"]}
check("no scenario that saves, restores or loads takes part, every scenario of series D "
      "does, and every other one with a state or grants check before its duration does",
      all(not any(k in step for k in ("save", "restore", "load")) for s in scenarios
          if s["id"] in ran for step in s["timeline"])
      and all(s["id"] in ran for s in by_series["D"] if R.round_trip_plan(s)[0])
      and sum(s["id"] in ran for s in by_series["D"]) >= 6
      and plan["skipped"].get(R.SKIP_PERSISTENCE) == len(by_series["S"])
      and set(plan["skipped"]) <= {R.SKIP_PERSISTENCE, R.SKIP_NO_INSTANT},
      f"got {plan['skipped']!r}")
P01_RT, P01_INSTANTS, P01_INSERTED = ran[RT]
check("an insertion is a save and its restore after the last entry of its instant",
      all(P01_RT["timeline"][i]["at"] == t and "save" in P01_RT["timeline"][i]
          and P01_RT["timeline"][i + 1].get("restore") == P01_RT["timeline"][i]["save"]
          for i, t in zip(P01_INSERTED[::2], P01_INSTANTS))
      and all(step["at"] <= P01_RT["timeline"][i]["at"] for i in P01_INSERTED[::2]
              for step in P01_RT["timeline"][:i])
      and R.persistence_problems(P01_RT) == [], f"got {P01_RT['timeline']!r}")
check("the instants are the state checks' below the duration",
      P01_INSTANTS == sorted({e["at"] for e in read(CORPUS, RT)["expect"]
                              if e["check"] == "state" and "at" in e
                              and e["at"] < read(CORPUS, RT)["duration"]}))
outcome = R.run_round_trip(CORPUS, GENRES)
check("the reference passes the round-trip pass", outcome["failures"] == [],
      f"got {outcome['failures'][:3]!r}")
code, out, err = cli("--round-trip")
check("--round-trip prints the skips by reason and a summary with the counts",
      code == 0 and out[-1].startswith("core conformance (round-trip, reference): ok")
      and f"{outcome['scenarios']} scenarios, {outcome['insertions']} insertions" in out[-1]
      and any(R.SKIP_PERSISTENCE in line for line in out[:-1]), f"got {out!r} {err!r}")

# An ability: no insertion at or after the first activation (engine scenarios).
activating = {"id": "E99-x", "world": {}, "timeline": [{"at": 0, "apply": "A"},
              {"at": 2, "activate": "Fire", "controller": "c"}], "duration": 5,
              "expect": [{"check": "state", "at": t} for t in (1, 2, 3)]}
instants, lost, reason = R.round_trip_plan(activating)
check("no insertion at an instant at or after an activation",
      instants == [1] and lost == {R.SKIP_ABILITY: 2} and reason is None, f"got {instants} {lost}")
check("a scenario with several controllers and no scene is skipped: no world save",
      R.round_trip_plan(dict(activating, world={"controllers": []}))[2] == R.SKIP_WORLD
      and R.round_trip_plan(dict(activating, pack={"controllers": []}))[2] == R.SKIP_WORLD
      and R.SKIP_WORLD == "several controllers and no scene: no world save")
check("a scenario with a scene takes part, with the rule on abilities",
      R.round_trip_plan(dict(activating, world={"scene": {}, "controllers": []}))
      == ([1], {R.SKIP_ABILITY: 2}, None)
      and R.round_trip_plan(dict(activating, pack={"scene": "s"}))
      == ([1], {R.SKIP_ABILITY: 2}, None))
triggering = dict(activating, timeline=[{"at": 0, "apply": "A"},
                  {"at": 2, "trigger": "Special", "controller": "c"}])
instants, lost, reason = R.round_trip_plan(triggering)
check("an input trigger counts as an activation: no insertion at or after it",
      instants == [1] and lost == {R.SKIP_ABILITY: 2} and reason is None, f"got {instants} {lost}")


# Scene scenarios (engine): the inserted save is a world save, its restore a world load.
ENGINE_RT = R.round_trip_corpus(engine)
ENGINE_RAN = {o["id"]: (rw, ins) for o, rw, _, ins in ENGINE_RT["runs"]}
scene_ids = {s["id"] for s in engine if R.has_scene(s)}
check("every scene scenario with a state check before its first activation and no save "
      "of its own takes part",
      {i for i in ENGINE_RAN if i in scene_ids}
      == {s["id"] for s in engine if R.has_scene(s) and R.round_trip_plan(s)[2] is None}
      and len(ENGINE_RAN.keys() & scene_ids) == 21, f"got {sorted(ENGINE_RAN)!r}")
check("in a scene scenario the inserted save names no controller and closes its instant",
      all("controller" not in rw["timeline"][i] for i_d, (rw, ins) in ENGINE_RAN.items()
          if i_d in scene_ids for i in ins)
      and all(R.persistence_problems(rw) == [] for rw, _ in ENGINE_RAN.values()))
several = [s for s in engine if R.engine_parts(s) and not R.has_scene(s)
           and ("controllers" in s.get("world", {}) or "controllers" in s.get("pack", {}))]
check("every engine scenario with several controllers and no scene is skipped, and no "
      "scene scenario is",
      ENGINE_RT["skipped"].get(R.SKIP_WORLD) == len(several) > 0
      and not any(R.round_trip_plan(s)[2] == R.SKIP_WORLD for s in engine if R.has_scene(s)),
      f"got {ENGINE_RT['skipped']!r}")
check("a scene scenario that saves, restores, loads or advances already is skipped",
      all(R.round_trip_plan(s)[2] == R.SKIP_PERSISTENCE for s in engine
          if R.has_scene(s) and any(k in step for step in s["timeline"]
                                    for k in ("save", "restore", "load", "advance"))))
check("the round-trip pass over the engine corpus: counts",
      (len(ENGINE_RT["runs"]), sum(len(i) for _, _, i, _ in ENGINE_RT["runs"]),
       ENGINE_RT["skipped"], ENGINE_RT["skipped_instants"])
      == (28, 80, {R.SKIP_WORLD: 19, R.SKIP_NO_INSTANT: 48, R.SKIP_PERSISTENCE: 39,
                   R.SKIP_ROTATION: 1},
          {R.SKIP_ABILITY: 50}),
      f"got {len(ENGINE_RT['runs'])} {ENGINE_RT['skipped']!r} {ENGINE_RT['skipped_instants']!r}")
with tempfile.TemporaryDirectory(prefix="ugas-core-") as tmp:
    derived = Path(tmp)
    written = R.write_round_trip(derived, ENGINE, GENRES)
    names = sorted((p.stem for p in derived.glob("*.json")),
                   key=lambda n: (n[0], int(n[1:].split("-")[0])))
    shutil.copy(ENGINE / "README.md", derived / "README.md")
    (derived / "manifest.json").write_text(json.dumps({"scenarios": names}), encoding="utf-8")
    try:
        loaded = R.load_corpus(derived, GENRES)
        problem = None
    except R.CorpusError as exc:
        loaded, problem = [], str(exc)
    check("the derived scenarios of the engine corpus load: schema and static checks",
          written == len(ENGINE_RT["runs"]) == len(loaded)
          and sum(R.has_scene(s) for s in loaded) == len(ENGINE_RAN.keys() & scene_ids),
          f"got {written} {len(loaded)} {problem!r}")


def round_trip_failing(name, replacement, target=None):
    """Scenario ids the round-trip pass fails when `Engine.name` is replaced."""
    target = target or E
    stored = vars(target)[name]
    setattr(target, name, replacement(getattr(target, name)))
    try:
        return {f.split(":")[0] for f in R.run_round_trip(CORPUS, GENRES)["failures"]}
    finally:
        setattr(target, name, stored)


def restored_as(change):
    """A mutation of `Engine.restore` that restores `change(document)` instead."""
    def wrap(original):
        def restore(self, document, now, definition):
            document = copy.deepcopy(document)
            change(document)
            return original(self, document, now, definition)
        return restore
    return wrap


def no_phase(document):
    for record in document["activeEffects"]:
        if "periodicState" in record:
            record["periodicState"]["periodElapsed"] = 0


def reversed_records(document):
    running = [r for r in document["activeEffects"]
               if r.get("executionPolicyState", {}).get("queueIndex", 0) == 0]
    document["activeEffects"] = running[::-1] + [r for r in document["activeEffects"]
                                                 if r not in running]


def renumbered(document):
    for record in document["activeEffects"]:
        record["handle"] = str(int(record["handle"]) + 100)
    document.pop("lastEffectHandle", None)


def no_grant_handles(document):
    for record in document["activeEffects"]:
        record.pop("grantHandles", None)


by_prefix = {s["id"][:3]: s["id"] for s in scenarios}
for label, change, expected in [
        ("a restore that loses the period phase", no_phase, ("P01", "G12")),
        ("a restore that reorders the records", reversed_records, ("C09", "P06", "X20")),
        ("a restore that renumbers the handles", renumbered, ("C06", "G11")),
        ("a restore that drops an instance's grants", no_grant_handles, ("H01", "H04"))]:
    failing = round_trip_failing("restore", restored_as(change))
    wanted = {by_prefix[prefix] for prefix in expected}
    check(f"{label} fails the pass on scenarios with no save of their own ({', '.join(expected)})",
          wanted <= failing and not any(f.startswith("S") for f in failing),
          f"got {sorted(failing)}")
check("and the reference is left as it was after the round-trip mutations",
      R.run_round_trip(CORPUS, GENRES)["failures"] == [])

# A runtime's observations and traces of the rewritten scenarios.
rt_good = {o["id"]: [R.Reference(rw, GENRES).observe(e) for e in rw["expect"]]
           for o, rw, _, _ in plan["runs"]}
check("a runtime that observes what the reference does passes (--results --round-trip)",
      R.run_round_trip(CORPUS, GENRES, rt_good)["failures"] == [])
bad = copy.deepcopy(rt_good)
bad[RT][0]["current"]["Health"] = 1.0
failures = R.run_round_trip(CORPUS, GENRES, bad)["failures"]
check("one wrong observation of a rewritten scenario fails, and only that one",
      len(failures) == 1 and failures[0].startswith(f"{RT}: round trip"), f"got {failures!r}")
bad = dict(rt_good, **{S01: []})
failures = R.run_round_trip(CORPUS, GENRES, bad)["failures"]
check("results for a scenario that is not in the pass fail",
      any("not in the round-trip pass" in f for f in failures), f"got {failures!r}")
with tempfile.TemporaryDirectory(prefix="ugas-rt-") as tmp:
    code, out, _ = cli("--round-trip-corpus", tmp)
    written = sorted(p.name for p in Path(tmp).iterdir())
    check("--round-trip-corpus writes every rewritten scenario for an adapter",
          code == 0 and len(written) == len(ran)
          and json.loads((Path(tmp) / f"{RT}.json").read_text()) == P01_RT, f"got {out!r}")
with tempfile.TemporaryDirectory(prefix="ugas-rt-traces-") as tmp:
    for o, rw, _, _ in plan["runs"]:
        (Path(tmp) / f"{o['id']}.trace.json").write_text(
            json.dumps(R.Reference(rw, GENRES).trace_document()), encoding="utf-8")
    code, out, _ = cli("--traces", tmp, "--round-trip")
    check("the reference's traces of the rewritten scenarios pass --traces --round-trip",
          code == 0 and out[-1].startswith("core conformance (round-trip, traces): ok")
          and f"{len(ran)} trace(s) compared" in out[-1], f"got {out!r}")
    path = Path(tmp) / f"{RT}.trace.json"
    trace = json.loads(path.read_text())
    saved = next(i for i, e in enumerate(trace["events"]) if e["event"] == "saved")
    trace["events"][saved + 1]["state"]["current"]["Health"] += 1
    path.write_text(json.dumps(trace))
    code, out, _ = cli("--traces", tmp, "--round-trip")
    check("a restore that changes the state fails the traces",
          code == 1 and any("the restore changed the state" in line for line in out), f"got {out!r}")
    del trace["events"][saved:saved + 2]
    path.write_text(json.dumps(trace))
    code, out, _ = cli("--traces", tmp, "--round-trip")
    check("a trace without its saved and restored events fails",
          code == 1 and any("expected a saved event and then a restored event" in line
                            for line in out), f"got {out!r}")

# A pack world's snapshot writes every Attribute Set its controller registers, a set
# with no kept attribute included, written with no attributes.
with tempfile.TemporaryDirectory(prefix="ugas-genres-") as tmp:
    genres = Path(tmp) / "genres"
    shutil.copytree(GENRES, genres)
    entities = genres / "shooter" / "entities"
    sets_file = entities / "attribute_set.yaml"
    sets_file.write_text(sets_file.read_text(encoding="utf-8") + (
        "\n---\n$schema: https://ugas.jbltx.com/%%UGAS_VERSION%%/schemas/attribute_set.json\n"
        "name: ShooterExtraSet\nattributes:\n  - name: Stamina\n    defaultBaseValue: 50.0\n"),
        encoding="utf-8")
    controller_file = entities / "gameplay_controller.yaml"
    controller_file.write_text(controller_file.read_text(encoding="utf-8").replace(
        "  - name: ShooterCombatSet\n", "  - name: ShooterCombatSet\n  - name: ShooterExtraSet\n", 1),
        encoding="utf-8")
    two = R.run(CORPUS, genres)
    saved_doc = R.Reference(next(s for s in scenarios if s["id"] == PACK_SAVE),
                            genres).saves["mid"]
    check("a pack world's snapshot writes a registered set with no kept attribute, empty",
          two["failures"] == [] and [(s["name"], s["attributes"]) for s in
                                     saved_doc["attributeSets"]][1:] == [("ShooterExtraSet", [])],
          f"got {two['failures'][:2]!r} {saved_doc['attributeSets']!r}")
    results = {s["id"]: [R.Reference(s, genres).observe(e) for e in s["expect"]]
               for s in scenarios if not R.engine_parts(s)}
    observed = next(o for e, o in zip(read(CORPUS, PACK_SAVE)["expect"], results[PACK_SAVE])
                    if e["check"] == "saved")["document"]
    observed["attributeSets"].pop()
    failures = R.run(CORPUS, genres, results)["failures"]
    check("a runtime's snapshot that drops the empty set fails",
          len(failures) == 1 and "attributeSets are ['ShooterCombatSet']" in failures[0],
          f"got {failures!r}")

# A pack written with root `id` (§1.3) and `default` (§5.7) runs like the pack written
# with `name` and `defaultBaseValue`: every pack scenario gives the same result.
with tempfile.TemporaryDirectory(prefix="ugas-genres-") as tmp:
    genres = Path(tmp) / "genres"
    shutil.copytree(GENRES, genres)
    rewritten = 0
    for path in genres.glob("*/entities/*.yaml"):
        text = path.read_text(encoding="utf-8")
        new = re.sub(r"^name:", "id:", text, flags=re.M).replace("defaultBaseValue:", "default:")
        rewritten += new != text
        path.write_text(new, encoding="utf-8")
    failures = R.run(CORPUS, genres)["failures"]
    check("a pack written with id and default runs like its long form",
          rewritten > 0 and failures == [], f"got {failures[:2]!r}")


def three_shapes(document):
    """A pack document rewritten in the three shapes: attributes as a mapping (§6.5), a
    controller's attributeSets entries as {set, initial} (§4.6), tag entries as {name} (§7)."""
    if not isinstance(document, dict):
        return document, set()
    kind, used = R.schema_kind(document), set()
    if kind == "attribute_set" and isinstance(document.get("attributes"), list):
        document = {**document, "attributes": {
            a["name"]: {k: v for k, v in a.items() if k != "name"} for a in document["attributes"]}}
        used.add("mapping")
    if kind == "gameplay_controller" and isinstance(document.get("attributeSets"), list):
        entries = []
        for entry in document["attributeSets"]:
            entry = {"name": entry} if isinstance(entry, str) else entry
            entry = {("set" if k == "name" else k): v for k, v in entry.items()}
            if isinstance(entry.get("attributes"), list) and all(
                    set(a) == {"name", "baseValue"} for a in entry["attributes"]):
                entry = {("initial" if k == "attributes" else k):
                         ({a["name"]: a["baseValue"] for a in v} if k == "attributes" else v)
                         for k, v in entry.items()}
                used.add("initial")
            entries.append(entry)
        document = {**document, "attributeSets": entries}
        used.add("set")
    if kind == "gameplay_tag" and isinstance(document.get("tags"), list):
        document = {**document, "tags": [
            {("name" if k == "tag" else k): v for k, v in t.items()} if isinstance(t, dict) else {"name": t}
            for t in document["tags"]]}
        used.add("name")
    return document, used


# A pack whose attribute sets are mappings, whose controller entries are {set, initial} and
# whose tag entries are {name} runs like the pack written the long way: every pack scenario
# gives the same result, and the reference check finds nothing new.
import check_example_references as REFS  # noqa: E402

with tempfile.TemporaryDirectory(prefix="ugas-genres-") as tmp:
    genres = Path(tmp) / "genres"
    shutil.copytree(GENRES, genres)
    shapes: set = set()
    for path in genres.glob("*/entities/*.yaml"):
        documents = []
        for document in yaml.safe_load_all(path.read_text(encoding="utf-8")):
            document, used = three_shapes(document)
            shapes |= used
            documents.append(document)
        path.write_text(yaml.safe_dump_all(documents, sort_keys=False), encoding="utf-8")
    failures = R.run(CORPUS, genres)["failures"]
    check("a pack written in the three shapes runs like its long form",
          shapes == {"mapping", "set", "initial", "name"} and failures == [],
          f"shapes {sorted(shapes)}, got {failures[:2]!r}")
    problems = [e for pack in sorted(genres.glob("*/entities")) for e in REFS.check(pack)]
    check("a pack written in the three shapes resolves as a set", problems == [], f"got {problems[:2]!r}")

# Engine scenarios of abilities granted by an effect (E37 to E52): abilities written
# inline, an input trigger, and RemoveAbility on a grant an instance holds.
print("\n== 21. Engine scenarios of abilities granted by an effect (E37 to E52) ==")
GRANT_IDS = {s["id"][:3]: s["id"] for s in engine if "E37" <= s["id"][:3] <= "E52"}
check("the effect-grant engine scenarios are E37 to E52, all listed",
      sorted(GRANT_IDS) == [f"E{n}" for n in range(37, 53)], f"got {sorted(GRANT_IDS)}")
check("each of them writes its abilities inline",
      all("abilities written inline" in R.engine_parts(by_id[i]) for i in GRANT_IDS.values()))
ABILITY_SCHEMA = Draft7Validator(json.loads((ROOT / "schemas" / "gameplay_ability.json").read_text(encoding="utf-8")))
inline_abilities = [(s["id"], a) for s in engine for a in s.get("world", {}).get("abilities", [])]
problems = [f"{i}: {a['name']}: {e.message}" for i, a in inline_abilities
            for e in ABILITY_SCHEMA.iter_errors(a)]
check("every inline ability of the corpus is a valid ability entity (schemas/gameplay_ability.json)",
      len(inline_abilities) >= 14 and problems == [], f"got {len(inline_abilities)}, {problems[:3]}")
check("and the parity test bites: a WaitDelay without a Duration is not one",
      bool(list(ABILITY_SCHEMA.iter_errors({"name": "A", "tasks": [{"type": "WaitDelay", "params": {}}]}))))
check("an inline world with abilities is an engine part, and the reference refuses it by name",
      any(GRANT_IDS["E37"] in f and "abilities written inline" in f
          for f in R.run(ENGINE, GENRES)["failures"]))
check("a runtime that lists an engine scenario's grants in another order fails",
      "grants: expected" in engine_results(
          lambda r: observation(r, GRANT_IDS["E49"], "grants")["grants"].reverse()))
LEVEL, CLEANUP = GRANT_IDS["E37"], GRANT_IDS["E38"]
FIRE, PARALLEL, DROP = GRANT_IDS["E42"], GRANT_IDS["E44"], GRANT_IDS["E50"]
REFUSED, FORGE = GRANT_IDS["E47"], GRANT_IDS["E48"]
expect_engine_failure("an inline ability is closed", LEVEL,
                      lambda s: s["world"]["abilities"][0].update({"asyncValidation": {"required": True}}),
                      "world/abilities/0")
expect_engine_failure("an inline ability has a Name", LEVEL,
                      lambda s: s["world"]["abilities"][0].pop("name"), "world/abilities/0")
expect_engine_failure("a task has a Type", LEVEL,
                      lambda s: s["world"]["abilities"][0]["tasks"][0].pop("type"), "world/abilities/0/tasks/0")
expect_engine_failure("an inline world without abilities activates nothing", LEVEL,
                      lambda s: s["world"].pop("abilities"), "timeline/1")
expect_engine_failure("two abilities with one name", LEVEL,
                      lambda s: s["world"]["abilities"].append(dict(s["world"]["abilities"][0])),
                      "duplicate ability name 'Strike'")
expect_engine_failure("a Cost names an effect of the world", LEVEL,
                      lambda s: s["world"]["abilities"][0].update({"cost": "Nothing"}),
                      "cost names unknown effect 'Nothing'")
expect_engine_failure("a task names an effect of the world, inside a WaitAny too", CLEANUP,
                      lambda s: s["world"]["abilities"][0]["tasks"][1]["params"]["tasks"].append(
                          {"type": "WaitAny", "params": {"tasks": [
                              {"type": "ApplyEffectToOwner", "params": {"effectClass": "Nothing"}}]}}),
                      "task ApplyEffectToOwner names unknown effect 'Nothing'")
expect_engine_failure("an effect grants an ability of the world", LEVEL,
                      lambda s: s["world"]["effects"][0]["grantedAbilities"][0].update({"abilityClass": "Slash"}),
                      "a grant names unknown ability 'Slash'")
expect_engine_failure("so does the configuration", CLEANUP,
                      lambda s: s["world"]["grants"][0].update({"abilityClass": "Peek"}),
                      "a grant names unknown ability 'Peek'")
expect_engine_failure("an activation names an ability of the world", LEVEL,
                      lambda s: s["timeline"][1].update({"activate": "Slash"}),
                      "activate names unknown ability 'Slash'")
expect_engine_failure("a grants check lists abilities of the world", LEVEL,
                      lambda s: s["expect"][0]["grants"][0].update({"ability": "Slash"}),
                      "lists unknown ability 'Slash'")
expect_engine_failure("and its held_by names an application", LEVEL,
                      lambda s: s["expect"][0]["grants"][0].update({"held_by": "strike"}),
                      "held_by 'strike' is not the id of an `apply` entry")
check("a Cost that is not Instant is the runtime's to refuse, not the corpus's",
      R.engine_problems(by_id[REFUSED]) == [])
expect_engine_failure("a trigger names an Input Action some grant binds", FIRE,
                      lambda s: s["timeline"][2].update({"trigger": "Jump"}),
                      "trigger 'Jump' is the inputId of no grant")
expect_engine_failure("a trigger is a trigger and nothing else", PARALLEL,
                      lambda s: s["timeline"][2].update({"activate": "Zap"}), "timeline/2")
expect_engine_failure("a trigger has no target", PARALLEL,
                      lambda s: s["timeline"][2].update({"target": "a"}), "timeline/2")
expect_engine_failure("with a scene a trigger names its controller", FORGE,
                      lambda s: s["world"]["effects"][0]["grantedAbilities"][0].update({"inputId": "Use"})
                      or s["timeline"].append({"at": 4.5, "trigger": "Use"}), "timeline/6")
check("and it may name one", engine_broken(edit(FORGE, lambda s: (
    s["world"]["effects"][0]["grantedAbilities"][0].update({"inputId": "Use"}),
    s["timeline"].append({"at": 4.5, "trigger": "Use", "controller": "smith"})))) == [])
expect_engine_failure("an ungrant names its grant with a handle", DROP,
                      lambda s: s["timeline"][2].pop("handle"), "timeline/2")
expect_engine_failure("an ungrant names a grant an instance holds, never by position", DROP,
                      lambda s: s["timeline"][2].update({"handle": {"position": 0}}), "timeline/2")
expect_engine_failure("an ungrant's handle names an application", DROP,
                      lambda s: s["timeline"][2]["handle"].update({"held_by": "strike"}),
                      "handle held_by 'strike' is not the id of an `apply` entry")
expect_engine_failure("an ungrant names an ability of the world", DROP,
                      lambda s: s["timeline"][2].update({"ungrant": "Slash"}),
                      "ungrant names unknown ability 'Slash'")
expect_engine_failure("a scene does not ungrant (one controller only)", FORGE,
                      lambda s: s["timeline"].append({"at": 4.5, "ungrant": "Temper", "handle": {"position": 0}}),
                      "timeline/6")
check("a runtime whose RemoveAbility removes a grant an instance holds fails E50",
      "removed: expected False" in engine_results(
          lambda r: observation(r, DROP, "ungrant").update({"removed": True})))
expect_engine_failure("an ungrant check names an `ungrant` entry", DROP,
                      lambda s: next(e for e in s["expect"] if e["check"] == "ungrant").update({"id": "strike"}),
                      "id 'strike' is not the id of an `ungrant` entry")
expect_engine_failure("an ungrant check says whether the grant was removed", DROP,
                      lambda s: next(e for e in s["expect"] if e["check"] == "ungrant").pop("removed"),
                      "expect/")
expect_engine_failure("an inline world without abilities has no ungrant check", LEVEL,
                      lambda s: (s["world"].pop("abilities"), s["timeline"].clear(),
                                 s["expect"].clear(),
                                 s["expect"].append({"check": "ungrant", "id": "x", "removed": False})),
                      "expect/0")
expect_failure("no core scenario triggers an input",
               edit(H["H01"], lambda s: s["timeline"].append({"at": 4.5, "trigger": "Special"})),
               "timeline/")

# The destruction of a controller (E53 to E58): the `destroy` entry.
print("\n== 22. The destruction of a controller: the `destroy` entry (E53 to E58) ==")
DESTROY_IDS = {s["id"][:3]: s["id"] for s in engine if "E53" <= s["id"][:3] <= "E58"}
check("the destruction scenarios are E53 to E58, each with a `destroy` entry",
      sorted(DESTROY_IDS) == [f"E{n}" for n in range(53, 59)]
      and all("a `destroy` entry" in R.engine_parts(by_id[i]) for i in DESTROY_IDS.values()),
      f"got {sorted(DESTROY_IDS)}")
check("they are the only scenarios that destroy, with E80, which destroys before a world restore, "
      "E124, whose expiry outlives its instigator, and E133, a named target that no longer exists",
      [s["id"] for s in engine if "a `destroy` entry" in R.engine_parts(s)]
      == sorted(DESTROY_IDS.values()) + [next(s["id"] for s in engine if s["id"].startswith(p))
                                         for p in ("E80-", "E124-", "E133-")])
ENGINE_MANIFEST = json.loads((ENGINE / "manifest.json").read_text(encoding="utf-8"))["scenarios"]
ENGINE_README = (ENGINE / "README.md").read_text(encoding="utf-8")
CORE_README = (CORPUS / "README.md").read_text(encoding="utf-8")
check("the manifest lists each of them, and the engine README has a row for each",
      all(i in ENGINE_MANIFEST and f"| `{i[:3]}` |" in ENGINE_README for i in DESTROY_IDS.values()))
check("the core README describes the entry and puts it in the order of one instant",
      "### Destroying a controller" in CORE_README
      and "region evaluations, destructions and unloads alike" in CORE_README
      and "`E53` to `E58`" in CORE_README)
QUEUE, KEPT, GONE = DESTROY_IDS["E53"], DESTROY_IDS["E54"], DESTROY_IDS["E55"]
CALLS, ORDER = DESTROY_IDS["E56"], DESTROY_IDS["E57"]
check("the reference refuses a `destroy` entry by name",
      any(QUEUE in f and "a `destroy` entry" in f for f in R.run(ENGINE, GENRES)["failures"]))
expect_engine_failure("a destroy names a controller of the scenario", QUEUE,
                      lambda s: s["timeline"][-1].update({"destroy": "nobody"}),
                      "destroy names unknown controller 'nobody'")
expect_engine_failure("so does one in a scene", GONE,
                      lambda s: s["timeline"][1].update({"destroy": "troll"}),
                      "destroy names unknown controller 'troll'")
expect_engine_failure("a destroy is the destruction and nothing else", QUEUE,
                      lambda s: s["timeline"][-1].update({"target": "bystander"}), "timeline/5")
expect_engine_failure("a destroy is not an application", QUEUE,
                      lambda s: s["timeline"][-1].update({"apply": "Ward"}), "timeline/5")
expect_engine_failure("a destroy names its controller as a handle", QUEUE,
                      lambda s: s["timeline"][-1].update({"destroy": "Victim"}), "timeline/5")
expect_engine_failure("one controller does not destroy (an engine scenario with one)", CLEANUP,
                      lambda s: s["timeline"].append({"at": 14, "destroy": "controller"}), "timeline/6")
expect_failure("a core scenario does not destroy",
               edit(H["H01"], lambda s: s["timeline"].append({"at": 4.5, "destroy": "controller"})),
               "timeline/")
expect_engine_failure("a destroyed controller is not moved afterwards", ORDER,
                      lambda s: s["timeline"].append({"at": 1.8, "move": "r1", "to": [5, 0, 0]}),
                      "a `move` names 'r1', which a `destroy` entry before it destroyed")
check("but an entry before its destroy at the same instant may name it, and so may a later "
      "`apply` or `activate`",
      engine_broken(edit(ORDER, lambda s: s["timeline"].insert(
          0, {"at": 0.5, "move": "r1", "to": [5, 0, 0]}))) == []
      and R.engine_problems(by_id[CALLS]) == [])
expect_engine_failure("a destroy's id is a timeline id that `after` can name", QUEUE,
                      lambda s: s["expect"][3].update({"after": "gone"}),
                      "after names unknown timeline id 'gone'")
check("a runtime that lets a waiting instance start when its controller is destroyed fails E53",
      "count: expected 2" in engine_results(
          lambda r: observation(r, QUEUE, "executions").update({"count": 3}))
      and "sequence" in engine_results(lambda r: observation(r, QUEUE, "events")["sequence"].insert(
          5, {"event": "applied", "at": 2})))
check("and so does one that processes the expiry due at that instant first",
      "events" in engine_results(lambda r: observation(r, QUEUE, "events")["sequence"].__setitem__(
          slice(5, 8), [{"event": "executed", "at": 2}, {"event": "expired", "at": 2},
                        {"event": "removed", "at": 2}, {"event": "removed", "at": 2}])))
def kept(value):
    def change(results):
        scenario = by_id[KEPT]
        index = next(n for n, e in enumerate(scenario["expect"])
                     if e["check"] == "state" and e.get("after") == "d" and e["controller"] == "ally")
        results[KEPT][index]["current"]["Health"] = value
    return change
check("a runtime that keeps the value at the call (95) fails E54",
      "current.Health: expected 90" in engine_results(kept(95.0)))
check("and one that keeps the value after the effects are removed (80)",
      "current.Health: expected 90" in engine_results(kept(80.0)))
check("a runtime that refuses an activation naming a destroyed target without a maxRange fails E55",
      "outcome: expected 'activated'" in engine_results(
          lambda r: next(o for e, o in zip(by_id[GONE]["expect"], r[GONE])
                         if e.get("id") == "strike").update({"outcome": "rejected"})))
check("a runtime that applies in the name of a destroyed instigator fails E56",
      "outcome: expected 'rejected'" in engine_results(
          lambda r: next(o for e, o in zip(by_id[CALLS]["expect"], r[CALLS])
                         if e.get("id") == "from-goblin").update({"outcome": "applied"})))
TRACE_SCHEMA_V = R.trace_validator()
def destroy_trace(event):
    state = {"current": {"Health": 90}, "base": {"Health": 90}, "tags": {}}
    return {"scenario": QUEUE, "duration": 3,
            "initial_states": {"victim": state, "bystander": state},
            "events": [dict({"at": 2, "controller": "victim", "timeline": 5,
                             "states": {"victim": state, "bystander": state}}, **event)]}
check("a trace has a `destroyed` event on the controller",
      not list(TRACE_SCHEMA_V.iter_errors(destroy_trace({"event": "destroyed"}))))
check("and it names no effect",
      bool(list(TRACE_SCHEMA_V.iter_errors(destroy_trace({"event": "destroyed", "effect": "Bleed"})))))

print("\n== 23. The offline advance of a save (14.5), series S from S54, and the advance pass ==")
S54 = "S54-an-advance-by-zero-changes-nothing"
S55 = "S55-an-advance-is-refused"
S56 = "S56-an-advance-past-an-expiry-removes-the-copies"
S57 = "S57-starts-at-one-instant-follow-their-predecessors"
S58 = "S58-a-starter-executes-on-application"
S59 = "S59-a-record-that-starts-and-expires-in-the-gap"
S60 = "S60-executions-due-at-the-expiry-and-at-the-end-of-the-gap"
S61 = "S61-an-infinite-periodic-effect-over-thirty-days"
S62 = "S62-the-list-is-in-activation-order"
S63 = "S63-a-starter-ranks-when-its-predecessor-did"
S64 = "S64-the-advance-writes-the-clock-reading-it-is-given"
S65 = "S65-an-advanced-save-goes-on-as-live-play"
S66 = "S66-an-advance-writes-the-last-handles"
S67 = "S67-an-advance-writes-no-last-grant-handle-of-0"
S68 = "S68-the-advance-of-a-snapshot-of-another-controller"


def by_first_time(original):
    def ordered(missed):
        return sorted(original(missed), key=lambda m: m["FirstAt"])
    return ordered


def one_per_execution(original):
    def entries(owner, run, first_at, period, count, on_application):
        return [{"Owner": owner, "Record": run.saved, "FirstAt": first_at + k * period,
                 "period": period, "Count": 1, "OnApplication": on_application and k == 0}
                for k in range(count)]
    return entries


def by_place_in_snapshot(original):
    def ordered(pairs, document):
        place = {r["handle"]: n for n, r in enumerate(document["activeEffects"])}
        return sorted(original(pairs, document), key=lambda p: place[p[1].record["handle"]])
    return ordered


def a_whole_period(original):
    def after(last, elapsed, period):
        found = original(last, elapsed, period)
        return period if found == 0 and last > 0 else found
    return after


mutation("a list sorted by first execution, not by activation, fails S62",
         R, "ordered_missed", by_first_time, S62)
mutation("one entry per execution, not per instance, fails S58, S60, S62 and S65",
         R, "missed_entries", one_per_execution, S58, S60, S62, S65)
mutation("an advance that keeps the currentValue copies fails S56 and S65",
         R, "drop_copies", lambda original: lambda document: None, S56, S65)
mutation("a periodElapsed of a whole period at a due end of the gap fails S58 and S60",
         R, "period_elapsed_after", a_whole_period, S58, S60)
mutation("starters ordered by their place in the snapshot, not their predecessors', fail S57",
         R, "order_starters", by_place_in_snapshot, S57)
mutation("an execution on application of a starter left out of the list fails S58",
         R, "executes_on_application", lambda original: lambda definition: False, S58)
mutation("an advance that does not move lastGrantHandle past its starters' handles fails S59 and S65",
         R, "write_last_handles", lambda original: lambda document, last_effect, last_grant: None,
         S59, S65)


def only_issued_grant_handles(original):
    # The rule switched off: no lastEffectHandle, and lastGrantHandle only when the
    # advance issued a grant handle the advanced document's default does not cover.
    def write(document, last_effect, last_grant):
        original(document, 0, last_grant if last_grant > R.greatest_grant_handle(document) else 0)
    return write


mutation("an advance that writes the last handles only when it issued one fails S66",
         R, "write_last_handles", only_issued_grant_handles, S66)

# The advance itself.
doc = R.Reference(next(s for s in scenarios if s["id"] == S54), GENRES).saves["mid"]
for bad in (-1, float("nan"), float("inf"), True, "1"):
    try:
        R.advance_document(doc, bad, {})
        refused = None
    except R.AdvanceRefused as exc:
        refused = exc.reason
    check(f"an advance by {bad!r} is refused with no reason", refused is None and
          not isinstance(refused, str), f"got {refused!r}")
same, listed, expired = R.advance_document(doc, 0, {})
check("an advance by 0 returns the document as it was and two empty lists",
      same == doc and same is not doc and listed == [] and expired == [])
long_doc, long_list, _ = R.advance_document(
    R.Reference(next(s for s in scenarios if s["id"] == S61), GENRES).saves["mid"], 2592000,
    {"Regen": {"name": "Regen", "durationPolicy": "Infinite", "period": {"period": 1}}})
check("thirty days of a period of 1 are one entry", len(long_list) == 1
      and long_list[0]["Count"] == 2592000, f"got {[m['Count'] for m in long_list]}")
check("the entry's Record is the record as it was before the advance",
      long_list[0]["Record"] == doc_record if (doc_record := R.Reference(
          next(s for s in scenarios if s["id"] == S61), GENRES).saves["mid"]["activeEffects"][0])
      else False)

# The entry and the checks: the format and the writing rules.
def add_step(scenario_id, step, at=None):
    def change(s):
        position = at if at is not None else len(s["timeline"])
        s["timeline"].insert(position, step)
    return edit(scenario_id, change)


expect_failure("an advance names its result with `as`",
               edit(S56, lambda s: s["timeline"][2].pop("as")), "timeline/2")
expect_failure("an advance has `by`",
               edit(S56, lambda s: s["timeline"][2].pop("by")), "timeline/2")
expect_failure("an advance is not also an application",
               edit(S56, lambda s: s["timeline"][2].update({"apply": "Shield"})), "timeline/2")
expect_failure("`by` belongs to an advance",
               edit(S56, lambda s: s["timeline"][1].update({"by": 1})), "timeline/1")
expect_failure("an advance names an earlier save",
               edit(S56, lambda s: s["timeline"][2].update({"advance": "later"})),
               "advances 'later', which no earlier entry saves or advances")
expect_failure("an advance names a document no other entry names",
               edit(S56, lambda s: s["timeline"][3].update({"as": "early"})),
               "a second document named 'early'")
expect_failure("an advance is the last entry of its instant, but for advances and restores",
               edit(S59, lambda s: s["timeline"].append({"at": 0.5, "apply": "Charm"})),
               "an advance is the last entry of its instant")
expect_failure("a document advanced from a written one is not restored",
               edit(S63, lambda s: s["timeline"].append({"at": 0, "restore": "ranked"})),
               "advanced from a document written in the scenario")
expect_failure("a `missed` check names an advance",
               edit(S58, lambda s: s["expect"][0].update({"as": "mid"})),
               "names 'mid', which no `advance` entry names with `as`")
expect_failure("a `saved` check may name an advance's document, and no other unknown one",
               edit(S56, lambda s: s["expect"][2].update({"save": "nowhere"})),
               "names save 'nowhere'")
expect_failure("an `advance` check that says `advanced` gives no reason",
               edit(S54, lambda s: s["expect"][0].update({"reason": "malformed"})), "expect/0")
expect_failure("a `missed` entry names its instance, by an application id or null",
               edit(S58, lambda s: s["expect"][0]["list"][0].pop("apply")), "expect/0")
expect_failure("a restore of an advanced save follows the rule of its save: no application between",
               edit(S65, lambda s: s["timeline"].insert(5, {"at": 3, "apply": "Poison"})),
               "an application between a save and its later restore")

# A runtime's observations (--results).
def observed(results, scenario_id, kind, number=0):
    scenario = next(s for s in scenarios if s["id"] == scenario_id)
    return [o for e, o in zip(scenario["expect"], results[scenario_id])
            if e["check"] == kind][number]


failures = with_results(lambda r: observed(r, S58, "missed")["list"][1].update({"count": 1}))
check("a list without the execution on application fails S58",
      len(failures) == 1 and "count is 1, expected 2" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: observed(r, S62, "missed")["list"].reverse())
check("a list in the order of the first executions fails S62",
      bool(failures) and all(f.startswith(S62) for f in failures), f"got {failures!r}")
failures = with_results(lambda r: observed(r, S61, "missed")["list"][0].update({"count": 2592000.0}))
check("a count is an integer", len(failures) == 1 and S61 in failures[0], f"got {failures!r}")
failures = with_results(lambda r: observed(r, S59, "advance").update({"issues_grant_handles": False}))
check("an advance that issued no grant handle for a starter fails S59",
      len(failures) == 1 and "issues_grant_handles" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: observed(r, S55, "advance").update({"outcome": "advanced"}))
check("an advance by a negative time that is not refused fails S55",
      len(failures) == 1 and "outcome: expected 'refused'" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: observed(r, S56, "saved", 2)["document"]["attributeSets"][0][
    "attributes"][0].update({"currentValue": 120}))
check("an advanced document that keeps a stale copy fails S56",
      len(failures) == 1 and "copies: expected False" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: observed(r, S64, "saved", 1)["document"].update(
    {"captureTimestamp": 1000}))
check("an advance that leaves the old clock reading fails S64",
      len(failures) == 1 and "capture_timestamp: expected None" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: observed(r, S66, "saved", 0)["document"].update(
    {"lastGrantHandle": "1"}))
check("a lastGrantHandle below the value the source defaults to fails S66",
      len(failures) == 1 and "expected lastGrantHandle 2" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: observed(r, S67, "saved", 0)["document"].update(
    {"lastGrantHandle": "1"}))
check("a lastGrantHandle written where the value is 0 fails S67",
      len(failures) == 1 and "expected no lastGrantHandle" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: observed(r, S67, "saved", 0)["document"].pop("lastEffectHandle"))
check("an advance that leaves lastEffectHandle out fails S67",
      len(failures) == 1 and "expected lastEffectHandle 2, got None" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: observed(r, S67, "saved", 1)["document"].update(
    {"lastEffectHandle": "2"}))
check("an advance by 0 that writes lastEffectHandle fails S67",
      len(failures) == 1 and "expected no lastEffectHandle" in failures[0], f"got {failures!r}")


# The advance of a lone snapshot checks against the document and the game data only
# (14.5): not its owner, not the sets the controller registers, not its regions.
def full_load_check(original):
    def refusal(*args, advance=False, **kwargs):
        return original(*args, **kwargs)
    return refusal


mutation("an advance that checks the owner as a load does fails S68",
         R, "load_refusal", full_load_check, S68)
S44_SCENARIO = next(s for s in R.load_corpus(CORPUS, GENRES)
                    if s["id"] == "S44-a-pack-world-saves-the-attributes-it-keeps")
S44_WORLD = R.Reference(S44_SCENARIO, GENRES).world


def pack_document(attributes, set_name="ShooterCombatSet"):
    return {"version": 1, "ownerActorId": "controller",
            "attributeSets": [{"name": set_name, "attributes": [
                {"name": name, "baseValue": 1} for name in attributes]}],
            "activeEffects": [], "grantedAbilities": []}


def pack_check(document, advance):
    sets = S44_WORLD["data_sets" if advance else "sets"]
    found = R.load_refusal(document, sets, R.effect_definitions(S44_SCENARIO, S44_WORLD),
                           S44_WORLD["curves"], S44_WORLD["abilities"],
                           S44_WORLD.get("late_source"), advance=advance)
    return found and found[0]


unregistered = pack_document(["MaxShield", "Shield", "Health"])
check("in a pack world, an Attribute of the data the controller does not register passes "
      "an advance and is refused by a load",
      pack_check(unregistered, True) is None
      and pack_check(unregistered, False) == "unknown-reference")
check("in a pack world, an Attribute the data does not have is refused by an advance",
      pack_check(pack_document(["Shield", "Nope"]), True) == "unknown-reference")
check("in a pack world, an Attribute Set the data does not have is refused by an advance",
      pack_check(pack_document(["Shield"], "NopeSet"), True) == "unknown-reference")
def effect_only(scenario):
    next(e for e in scenario["expect"] if e["check"] == "saved")["last_handles"] = {"effect": 2}
check("a last_handles with one key asserts that key only",
      broken(edit(S66, effect_only)) == [])
def wrong_effect(scenario):
    next(e for e in scenario["expect"] if e["check"] == "saved")["last_handles"] = {"effect": 1}
expect_failure("a wrong expected lastEffectHandle fails", edit(S66, wrong_effect),
               "expected lastEffectHandle 1, got '2'")
failures = with_results(lambda r: observed(r, S63, "saved", 0)["document"]["activeEffects"][1].pop(
    "activationOrder"))
check("a starter without the activationOrder its predecessor had fails S63",
      len(failures) == 1 and "some but not all running records" in failures[0], f"got {failures!r}")

# The trace: one `advanced` or `refused` event, named by `advance`.
trace = R.Reference(next(s for s in scenarios if s["id"] == S55), GENRES).trace_document()
refusals = [e for e in trace["events"] if "advance" in e]
check("a refused advance has one `refused` event, with a reason only for a refused document",
      [(e["event"], e.get("reason")) for e in refusals]
      == [("refused", None), ("refused", "unknown-reference")], f"got {refusals}")
check("the reference trace of an advance validates against the trace schema",
      not list(R.trace_validator().iter_errors(trace)))
bad = copy.deepcopy(trace)
bad["events"][refusals and trace["events"].index(refusals[0])]["save"] = "mid"
check("an advance event names no save", bool(list(R.trace_validator().iter_errors(bad))))
other = copy.deepcopy(trace)
other["events"][trace["events"].index(refusals[1])]["advance"] = "back"
check("a trace whose refusal names another advance differs",
      any("is refused" in p for p in R.compare_traces(trace, other)), f"got {R.compare_traces(trace, other)}")

# The round-trip pass leaves the advance scenarios to themselves.
check("the round-trip pass skips a scenario that advances",
      R.round_trip_plan(next(s for s in scenarios if s["id"] == S63))[2] == R.SKIP_PERSISTENCE)

# The advance pass.
plan = R.advance_plan({"world": {}, "timeline": [{"at": 0, "apply": "A", "remove_at": 3},
                                                 {"at": 1, "apply": "B"}],
                       "duration": 10, "expect": [{"check": "state", "at": t} for t in (0, 1, 2, 4, 5)]})
check("the advance pass pairs each check with the last call before it, and skips a call's instant",
      plan == ([(1, 2), (3, 4), (3, 5)], {R.SKIP_CALL_AT: 2}, None), f"got {plan}")
check("a check at 0 with no call at 0 has no earlier instant",
      R.advance_plan({"world": {}, "timeline": [{"at": 1, "apply": "A"}], "duration": 3,
                      "expect": [{"check": "state", "at": 0}, {"check": "state", "at": 2}]})
      == ([(1, 2)], {R.SKIP_NO_GAP: 1}, None))
outcome = R.run_advance_pass(CORPUS, GENRES)
check("the advance pass agrees with live play over the corpus",
      outcome["failures"] == [] and outcome["comparisons"] > 100, f"got {outcome['failures'][:3]}")


def pass_failing(name, replacement):
    stored = vars(R)[name]
    setattr(R, name, replacement(stored))
    try:
        return R.run_advance_pass(CORPUS, GENRES)["failures"]
    finally:
        setattr(R, name, stored)


found = pass_failing("period_elapsed_after", lambda original: lambda last, elapsed, period: 0.0)
check("an advance that restarts the period fails the advance pass",
      any("periodElapsed" in f for f in found), f"got {found[:3]}")
found = pass_failing("scheduled_count",
                     lambda original: lambda *a: max(0, original(*a) - 1))
check("an advance that lists one execution too few fails the advance pass",
      any("live play made" in f for f in found), f"got {found[:3]}")
found = pass_failing("drop_copies",
                     lambda original: lambda document: document["activeEffects"].clear())
check("an advance that drops records fails the advance pass",
      any("activeEffects" in f for f in found), f"got {found[:3]}")

# The advance pass through an adapter: the rewritten scenarios, a run of them, and
# the check of that run's observations.
advance_plan = R.advance_corpus(scenarios, GENRES)
with tempfile.TemporaryDirectory() as tmp:
    written = R.write_advance(Path(tmp), CORPUS, GENRES)
    rewritten = {p.stem: json.loads(p.read_text(encoding="utf-8"))
                 for p in Path(tmp).glob("*.json")}
eligible = {s["id"] for s in scenarios if R.advance_plan(s)[2] is None}
check("--advance-corpus writes a scenario for exactly the scenarios of the advance pass",
      written == len(eligible) == outcome["scenarios"] and set(rewritten) == eligible,
      f"got {written} for {len(eligible)}")
format_validator = Draft7Validator(R.load_json(CORPUS / "format.schema.json"))
invalid = {sid: next(iter(format_validator.iter_errors(s))).message
           for sid, s in rewritten.items() if any(format_validator.iter_errors(s))}
check("every advance-pass scenario validates against the format schema", not invalid,
      f"got {dict(list(invalid.items())[:2])}")
check("an advance-pass scenario keeps its ids, expectations and duration",
      all(s["expect"][:len(o["expect"])] == o["expect"] and s["duration"] == o["duration"]
          and s["id"] == o["id"] for o, s, _ in advance_plan["runs"]))
first = advance_plan["runs"][0][1]
check("an advance-pass scenario advances its save at t1 and reports what the pass compares",
      any("advance" in step for step in first["timeline"])
      and {e["check"] for e in first["expect"] if e.get("report")}
      == {"saved", "missed", "executions"})
advance_observed = {original["id"]: [R.Reference(s, GENRES).observe(e) for e in s["expect"]]
                    for original, s, _ in advance_plan["runs"]}
outcome_results = R.check_advance_results(advance_observed, CORPUS, GENRES)
check("the reference's run of the advance-pass scenarios passes, with the plain pass's numbers",
      outcome_results["failures"] == []
      and (outcome_results["scenarios"], outcome_results["comparisons"])
      == (outcome["scenarios"], outcome["comparisons"]), f"got {outcome_results['failures'][:3]}")


def advance_mutated(mutate):
    """Failures of the advance pass on the reference's observations after
    `mutate(scenario, observations)` returns True for one scenario."""
    bad = copy.deepcopy(advance_observed)
    for _, s, _ in advance_plan["runs"]:
        if mutate(s, bad[s["id"]]):
            return R.check_advance_results(bad, CORPUS, GENRES)["failures"]
    return None


def advanced_documents(s, observations):
    return [o["document"] for e, o in zip(s["expect"], observations)
            if e["check"] == "saved" and e["save"].endswith("-advanced")]


def wrong_remaining(s, observations):
    for document in advanced_documents(s, observations):
        for record in document["activeEffects"]:
            if "remainingDuration" in record:
                record["remainingDuration"] += 1
                return True
    return False


def missing_record(s, observations):
    for document in advanced_documents(s, observations):
        if document["activeEffects"]:
            document["activeEffects"].pop()
            return True
    return False


def short_list(s, observations):
    for e, o in zip(s["expect"], observations):
        if e["check"] == "missed" and o["list"]:
            o["list"][0]["count"] -= 1
            if o["list"][0]["count"] == 0:
                o["list"].pop(0)
            return True
    return False


found = advance_mutated(wrong_remaining)
check("an advanced document with a wrong remainingDuration fails --results --advance",
      found and any("remainingDuration" in f and "live play has" in f for f in found),
      f"got {(found or [])[:3]}")
found = advance_mutated(missing_record)
check("an advanced document missing a record fails --results --advance",
      found and any("activeEffects: " in f and "live play has" in f for f in found),
      f"got {(found or [])[:3]}")
found = advance_mutated(short_list)
check("a list with one execution too few fails --results --advance",
      found and any("live play made" in f for f in found), f"got {(found or [])[:3]}")
found = R.check_advance_results({**advance_observed, "Z99": []}, CORPUS, GENRES)["failures"]
check("results naming a scenario outside the advance pass fail",
      any("not in the advance pass" in f for f in found), f"got {found[:3]}")

found = advance_mutated(wrong_remaining)
check("a pair line of the advance pass names its two documents",
      any(re.search(r"advance pass \S+ -> \S+ \(advance-pass-\d+-advanced against "
                    r"advance-pass-\d+\): ", f) for f in found), f"got {found[:3]}")


def broken_saved(s, observations):
    for e, o in zip(s["expect"], observations):
        if e["check"] == "saved":
            o.pop("document", None)
            return True
    return False


found = advance_mutated(broken_saved)
check("a failing saved check names its save",
      found and any("(saved save='advance-pass-" in f for f in found), f"got {(found or [])[:3]}")


def refused_advanced(s, observations):
    for document in advanced_documents(s, observations):
        document["version"] = 9
        return True
    return False


found = advance_mutated(refused_advanced)
check("a refused advanced document prints its reason as text",
      found and any("is refused: unsupported-version (" in f for f in found),
      f"got {(found or [])[:3]}")

# A runtime's saved documents carry the controller stream (§14.3.6): the pass reads
# them, checks their form, and compares the snapshot's Stream as a kept field.
def a_stream(state="42"):
    return {"profile": "ugas-pcg32-v1", "state": state, "increment": "55", "draws": 0}


streamed = copy.deepcopy(advance_observed)
for _, s, _ in advance_plan["runs"]:
    for e, o in zip(s["expect"], streamed[s["id"]]):
        if e["check"] == "saved":
            o["document"]["stream"] = a_stream()
try:
    with_streams = R.check_advance_results(streamed, CORPUS, GENRES)
except R.CorpusError as exc:
    with_streams = {"failures": [f"CorpusError: {exc}"], "scenarios": 0, "comparisons": 0}
check("saved documents that carry a snapshot Stream pass --results --advance, with the same numbers",
      with_streams["failures"] == []
      and (with_streams["scenarios"], with_streams["comparisons"])
      == (outcome["scenarios"], outcome["comparisons"]), f"got {with_streams['failures'][:3]}")


def stream_mutated(mutate):
    bad = copy.deepcopy(streamed)
    for _, s, _ in advance_plan["runs"]:
        if mutate(s, bad[s["id"]]):
            try:
                return R.check_advance_results(bad, CORPUS, GENRES)["failures"]
            except R.CorpusError as exc:
                return [f"CorpusError: {exc}"]
    return None


def other_state(s, observations):
    for document in advanced_documents(s, observations):
        document["stream"]["state"] = "43"
        return True
    return False


found = stream_mutated(other_state)
check("an advanced document whose Stream differs from the live save's fails that pair, naming Stream",
      found and len(found) == 1 and "advance pass" in found[0]
      and "/stream/state: is '43', live play has '42'" in found[0], f"got {(found or [])[:3]}")
for label, change, needle in (
        ("an even Increment", {"increment": "54"}, "increment"),
        ("a State above 2^64 - 1", {"state": str(1 << 64)}, "state 18446744073709551616 is "
                                                              "above 2^64 - 1")):
    found = stream_mutated(lambda s, observations: advanced_documents(s, observations)[0]["stream"]
                           .update(change) is None)
    check(f"a reported Stream with {label} fails that document's check, with no CorpusError",
          found and not any("CorpusError" in f for f in found)
          and any("saved save='advance-pass-" in f and needle in f for f in found),
          f"got {(found or [])[:3]}")
check("a waiting record's Stream with Draws is malformed",
      R.stream_problems({"activeEffects": [
          {"handle": "1", "executionPolicyState": {"queueIndex": 1},
           "stream": {**a_stream(), "draws": 2}}]})
      == ["waiting record 1 has Stream.Draws 2, not 0"])
# A document written in a scenario of the corpus is the reference's to load: it
# installs the snapshot's Stream (14.4 step 1) and observes the scenario as before.
written = copy.deepcopy(LOADS[S13])
next(st for st in written["timeline"] if "load" in st)["load"]["stream"] = a_stream()
reference = R.Reference(written, GENRES)
check("a corpus document with a snapshot Stream loads, and the scenario passes",
      all(R.compare(e, reference.observe(e), sets=reference.world["sets"]) == []
          for e in written["expect"]))
hinted = R.run(CORPUS, GENRES, advance_observed)
check("observations of the rewritten corpus without --advance give one hint",
      hinted["hint"] and "--advance" in hinted["hint"], f"got {hinted.get('hint')}")
check("no scenario of the core or engine corpus uses the advance pass's prefix",
      not [s["id"] for s in scenarios + engine for step in s["timeline"] + s["expect"]
           for key in ("id", "save", "as")
           if str(step.get(key, "")).startswith(R.ADVANCE_PREFIX)])
check("no scenario of the core or engine corpus holds `report`: only the advance pass writes it",
      not [s["id"] for s in scenarios + engine for e in s["expect"] if "report" in e])
taken = copy.deepcopy(next(o for o, *_ in advance_plan["runs"]))
taken["timeline"][0]["id"] = "advance-pass-mine"
try:
    R.advance_scenario(taken, R.advance_plan(taken)[0])
    reserved = None
except R.CorpusError as exc:
    reserved = str(exc)
check("a scenario that uses the advance pass's prefix is refused by the pass",
      reserved and "reserved for the advance pass" in reserved, f"got {reserved}")
saved_check = {"check": "saved", "save": "s", "effects": [], "report": True}
schema_errors = lambda e: list(format_validator.iter_errors(
    {**first, "expect": first["expect"] + [e]}))
check("the format schema refuses a saved check with both report and effects",
      bool(schema_errors(saved_check)))
for kind, extra in (("saved", {"save": "s", "effects": []}),
                    ("executions", {"effect": "x", "until": 1, "count": 0}),
                    ("missed", {"as": "a", "list": []})):
    check(f"the format schema refuses report: false on a {kind} check",
          not schema_errors({"check": kind, **extra}) and
          bool(schema_errors({"check": kind, **extra, "report": False})))

# §14.3.2: a record whose instigator is another GC holds the kept value of every
# Attribute its late Source reads read. The scenarios that pin it (E59 to E61) need
# an inline AttributeBased magnitude, so the check is tested here on its own.
anthem = {"name": "Anthem", "durationPolicy": "HasDuration", "duration": 10,
          "modifiers": [{"attribute": "Attack", "operation": "Add",
                         "magnitude": {"type": "AttributeBased", "backingAttribute": "Charisma",
                                       "coefficient": 2}}]}
late_sets = [(R.ATTRIBUTE_SET, ["Attack", "Charisma"])]


def late_document(instigator, kept=None):
    record = {"handle": "1", "effectClass": "Anthem", "durationPolicy": "HasDuration",
              "level": 1, "remainingDuration": 6}
    if instigator is not None:
        record["instigatorGC"] = instigator
    if kept is not None:
        record["sourceLastValues"] = kept
    return {"version": 1, "ownerActorId": R.OWNER, "grantedAbilities": [],
            "attributeSets": [{"name": R.ATTRIBUTE_SET,
                               "attributes": [{"name": "Attack", "baseValue": 50},
                                              {"name": "Charisma", "baseValue": 10}]}],
            "activeEffects": [record]}


def late_refusal(document, definitions=None, late_source=None):
    return R.load_refusal(document, late_sets, definitions or {"Anthem": anthem}, {},
                          late_source=late_source)


found = late_refusal(late_document("bard"))
check("a record of another instigator without the kept Source value is refused (14.3.2)",
      found is not None and found[0] == "content-mismatch" and "Charisma" in found[1],
      f"got {found}")
check("a record of another instigator with the kept value loads; a key its effect does not "
      "read is ignored", late_refusal(late_document("bard", {"Charisma": 25, "Luck": 3})) is None)
check("a self-applied record needs no kept Source value",
      late_refusal(late_document(R.OWNER)) is None)
check("a record with no instigator needs no kept Source value",
      late_refusal(late_document(None)) is None)
for label, magnitude in (("a Snapshot", {"snapshot": True}), ("a Target", {"source": "Target"})):
    other = copy.deepcopy(anthem)
    other["modifiers"][0]["magnitude"].update(magnitude)
    check(f"{label} magnitude makes no late Source read",
          late_refusal(late_document("bard"), {"Anthem": other}) is None)
instant = {**copy.deepcopy(anthem), "durationPolicy": "Instant"}
del instant["duration"]
check("an Instant effect makes no late Source read", R.late_source_attributes(instant) == set())
check("a pack world's late Source reads are given, not read from resolved magnitudes",
      late_refusal(late_document("bard"), {"Anthem": {**anthem, "modifiers": []}},
                   {"Anthem": {"Charisma"}}) is not None)
try:
    R.advance_document(late_document("bard"), 5, {"Anthem": anthem}, None, late_refusal)
    advanced = None
except R.AdvanceRefused as refused:
    advanced = refused.reason
check("an advance refuses a record without the kept Source value (14.5)",
      advanced == "content-mismatch", f"got {advanced}")

print("== Draws (9.5), series D ==")
Stream = R.S.Stream


def words(stream, n):
    return [stream.raw() for _ in range(n)]


def rolls(stream, n):
    return [stream.next_int(1, 7) for _ in range(n)]


known = Stream(42, 54)
check("the stream of Seed 42 and Sub 54 starts a15c02b7, 7b47f409 (9.5.1)",
      words(known, 2) == [0xa15c02b7, 0x7b47f409])
known = Stream(42, 54)
check("its derived seed is 11627171325034361865, high word then low word",
      known.derive() == 11627171325034361865 and known.draws == 2)
check("the parent then has state 10030406343644371790 and draws 3122475824",
      known.state == 10030406343644371790 and known.raw() == 3122475824)
derived = Stream(11627171325034361865)
check("the stream of that seed and Sub 0 has state 17821600792126741443 and words "
      "2845529551, 3237219680, 1769999794",
      derived.state == 17821600792126741443
      and words(derived, 3) == [2845529551, 3237219680, 1769999794])
controller = Stream(42)
states = [controller.state]
for _ in range(8):
    controller.raw()
    states.append(controller.state)
check("the controller stream of Seed 42 passes through the known states",
      [states[i] for i in (0, 1, 2, 3, 4, 5, 6, 8)]
      == [15403440593478376592, 16168089116128818513, 11128187739024068158,
          121274482631394023, 8960255426813713308, 10961707166316199533,
          10078222240308808746, 12197555538857636712], f"got {states}")
controller = Stream(42)
seeds = [controller.derive() for _ in range(4)]
check("its derived seeds 1 to 4 are the known ones",
      seeds == [2429506107436103504, 10757034340091904653, 17295817399450435711,
                13026026207152220626], f"got {seeds}")
for seed, state, table in zip(seeds, (17709601607362521150, 10592518344793203959,
                                      1093394360837150337, 12127349145802934040),
                              ([1, 1, 1, 6, 3, 1, 5, 2], [1, 6, 4, 4, 6, 2, 4, 5],
                               [5, 4, 3, 3, 1, 2, 3, 4], [1, 3, 2, 6, 6, 4, 5, 6])):
    stream = Stream(seed)
    check(f"the effect stream of {seed} starts at {state} and rolls {table}",
          stream.state == state and rolls(stream, 8) == table)
first = Stream(seeds[0])
after = []
for _ in range(4):
    first.next_int(1, 7)
    after.append(first.state)
check("the first effect stream passes through the known states roll by roll",
      after == [15856726159411991783, 6594675440590357916, 14239497803527676013,
                4545282078144890410], f"got {after}")
parent = Stream(seeds[0])
children = [parent.derive(), parent.derive()]
check("an effect stream used as a parent gives the known seeds and rolls",
      children == [16324653828106205616, 18081411143084358323]
      and rolls(Stream(children[0]), 4) == [5, 5, 5, 1]
      and rolls(Stream(children[1]), 4) == [2, 3, 5, 6])
seven = Stream(7).derive()
check("the first derived seed of Seed 7 is 17454036056956194106 and rolls 1, 6, 5, 5",
      seven == 17454036056956194106 and rolls(Stream(seven), 4) == [1, 6, 5, 5])

D01, D02, D03, D04, D05, D06 = (
    "D01-an-instance-draws-from-its-own-stream", "D02-two-instances-do-not-share-a-cursor",
    "D03-a-failed-application-still-takes-its-seed",
    "D04-an-instant-effect-takes-a-seed-each-time", "D05-a-waiting-instance-keeps-its-seed",
    "D06-a-merge-keeps-the-first-stream")
expect_failure("a world with Executions and no seed is invalid",
               edit(D01, lambda s: s["world"].pop("seed")), "'seed' is a required property")
expect_failure("a seed that is not decimal text is invalid",
               edit(D01, lambda s: s["world"].update(seed="0x2a")), "seed")
expect_failure("Executions on a non-periodic durational effect are invalid",
               edit(D01, lambda s: s["world"]["effects"][0].pop("period")), "executions")
expect_failure("a Roll whose Min is not below its Max is refused",
               edit(D01, lambda s: s["world"]["effects"][0]["executions"][0]["roll"].update(max=1)),
               "is not below")
seeded_scenario = read(CORPUS, "P01-duration-over-period-executions")
plain = R.Reference(seeded_scenario, GENRES)
seeded_scenario["world"]["seed"] = "42"
seeded = R.Reference(seeded_scenario, GENRES)
check("a seed on a world without Executions changes no observation and no trace",
      [seeded.observe(e) for e in seeded_scenario["expect"]]
      == [plain.observe(e) for e in seeded_scenario["expect"]]
      and seeded.trace_document() == plain.trace_document())
check("the round-trip and advance passes take series D",
      all(R.round_trip_plan(read(CORPUS, i))[2] is None
          and R.advance_plan(read(CORPUS, i))[2] is None
          for i in (D01, D02, D03, D04, D05, D06)))


def undraw_when(kind):
    """A mutation of `_apply`: an application whose event is `kind` gives its seed back."""
    def wrap(original):
        def apply(self, effect, now):
            before = (self.stream.state, self.stream.draws) if self.stream else None
            count = len(self._out)
            original(self, effect, now)
            if before and len(self._out) > count and self._out[count].kind == kind:
                self.stream.state, self.stream.draws = before
        return apply
    return wrap


mutation("a seed drawn after the application tests fails D03", E, "_apply",
         undraw_when("rejected"), D03)
mutation("a merged application that draws no seed fails D06", E, "_apply",
         undraw_when("merge"), D06)
mutation("one cursor shared by every holder fails D01, D02 and D05", E, "_write_execution",
         lambda original: lambda self, effect, stream, periodic=False:
         original(self, effect, self.stream, periodic),
         D01, D02, D05)
mutation("a derived seed of the low word then the high fails every D scenario", Stream,
         "derive", lambda original: lambda self: (lambda h, l: (l << 32) | h)(self.raw(), self.raw()),
         D01, D02, D03, D04, D05, D06)
def seeded_at_start(original):
    """A mutation of `_end`: the next waiting instance takes a new seed as it starts."""
    def end(self, inst, end_time, now, kind):
        queue = self.queues.get(inst.definition.name)
        if queue and queue[0].stream is not None:
            queue[0].stream = Stream(self.stream.derive())
        return original(self, inst, end_time, now, kind)
    return end


mutation("a waiting instance seeded when it starts fails D05", E, "_end", seeded_at_start, D05)


D07, D08 = ("D07-an-instant-execution-writes-modifiers-then-results",
            "D08-a-periodic-execution-writes-modifiers-then-results")


def execution_writes(order):
    """A mutation of `_write_execution`: the calculations run first, then
    `order(self, modifiers, results)` does the Base Value writes."""
    def wrap(original):
        def write_execution(self, effect, stream, periodic=False):
            results = [m for c in effect.executions for m in self._execute_calculation(c, stream)]
            modifiers = [m for m in effect.modifiers
                         if not (periodic and m.operation == "Multiply")]
            order(self, modifiers, results)
        return write_execution
    return wrap


def one_write(self, operations):
    R.S.write_base_values(operations, self.attributes, self.clamp_rules)


def clamp_each(self, modifiers, results):
    for operation in modifiers + results:
        one_write(self, [operation])


mutation("results written before the Modifiers fail D07", E, "_write_execution",
         execution_writes(lambda self, modifiers, results: one_write(self, results + modifiers)),
         D07)
mutation("a clamp between two operations of one execution fails D07 and D08", E,
         "_write_execution", execution_writes(clamp_each), D07, D08)
mutation("the results in a second Base Value write fail D07 and D08", E, "_write_execution",
         execution_writes(lambda self, modifiers, results: (one_write(self, modifiers),
                                                            one_write(self, results))),
         D07, D08)
before = R.reference_traces(CORPUS, GENRES)
stored = vars(E)["_write_execution"]
E._write_execution = execution_writes(
    lambda self, modifiers, results: (one_write(self, modifiers), results and one_write(self, results)))(stored)
try:
    two_writes = R.reference_traces(CORPUS, GENRES)
finally:
    E._write_execution = stored
check("a world without Executions writes as it did before one execution became one write",
      all(two_writes[i] == trace for i, trace in before.items()
          if not R.has_executions(read(CORPUS, i))))

print("== Saves with streams (14.3.6), S69 to S76 ==")
S69, S70, S71, S76 = ("S69-a-roll-continues-after-a-load", "S70-a-waiting-record-holds-its-seed",
                      "S71-a-written-snapshot-with-streams-loads",
                      "S76-an-advance-leaves-every-stream-as-saved")
STREAM_SAVES = (S69, S70, S71, S76)


def saved_stream(change, index=0):
    """A mutation of the first `saved` check of a scenario that has `stream`."""
    def mutate(scenario):
        change([e for e in scenario["expect"] if e["check"] == "saved" and "stream" in e][index])
    return mutate


expect_failure("a saved check with a wrong stream State fails",
               edit(S69, saved_stream(lambda e: e["stream"].update(state="15403440593478376592"))),
               "stream.State is '11128187739024068158', expected '15403440593478376592'")
expect_failure("a saved check with a wrong stream Draws fails",
               edit(S69, saved_stream(lambda e: e["stream"].update(draws=4))),
               "stream.Draws is 2, expected 4")
expect_failure("a saved stream of null is invalid: every snapshot has a Stream",
               edit(S69, saved_stream(lambda e: e.update(stream=None))), "stream")
expect_failure("a record Stream of null fails when the record has one",
               edit(S69, saved_stream(lambda e: e["effects"][0].update(stream=None))),
               "stream is {")
expect_failure("a record Stream with a wrong Draws fails",
               edit(S70, saved_stream(lambda e: e["effects"][2]["stream"].update(draws=1))),
               "stream.Draws is 0, expected 1")
check("no scenario asserts the controller stream of a world without seed (its Seed is the "
      "runtime's choice, 9.5 rule 5)",
      not [s["id"] for s in scenarios if "seed" not in s.get("world", {})
           and any(e["check"] == "saved" and "stream" in e for e in s["expect"])])
null_on_drawing = [s["id"] for s in scenarios for e in s["expect"] if e["check"] == "saved"
                   for r in e.get("effects", []) if "stream" in r and r["stream"] is None
                   and any(w["name"] == r["effectClass"] and "executions" in w
                           for w in s.get("world", {}).get("effects", []))]
check("a record Stream of null is used only for an effect without Executions",
      not null_on_drawing, f"got {null_on_drawing}")


def rewound(saved):
    """A saved stream stepped back to its seed: Draws 0 (PCG32 steps are invertible)."""
    state, increment = int(saved["state"]), int(saved["increment"])
    inverse = pow(6364136223846793005, -1, 1 << 64)
    for _ in range(saved["draws"]):
        state = ((state - increment) * inverse) % (1 << 64)
    return {**saved, "state": str(state), "draws": 0}


def new_seed_on_restore(original):
    """A restore that draws a new seed for each restored instance with a stream."""
    def restore_record(self, record, now, definition):
        original(self, record, now, definition)
        if "stream" in record:
            fresh = Stream(self.stream.derive())
            held = self.instances[-1] if self.instances and self.instances[-1].handle == int(
                record["handle"]) else self.queues[record["effectClass"]][-1]
            held.stream = fresh
    return restore_record


def keep_controller_stream(original):
    """A restore that leaves the controller stream as it was, `Stream` or not."""
    def restore(self, document, now, definition):
        kept = self.stream
        original(self, document, now, definition)
        self.stream = kept
    return restore


def no_waiting_stream(original):
    def waiting_record(self, queued, index, owner):
        record = original(self, queued, index, owner)
        record.pop("stream", None)
        return record
    return waiting_record


def round_trip_failures(target, name, replacement):
    stored = vars(target)[name]
    setattr(target, name, replacement(getattr(target, name)))
    try:
        return {f.split(":")[0] for f in R.run_round_trip(CORPUS, GENRES)["failures"]}
    finally:
        setattr(target, name, stored)


mutation("a restore that draws a new seed for a restored instance fails S69 and S70", E,
         "_restore_record", new_seed_on_restore, S69, S70)
failing = round_trip_failures(E, "_restore_record", new_seed_on_restore)
check("and the round-trip pass on series D", {D01, D02, D05} <= failing, f"got {sorted(failing)}")
mutation("a restore that resets a record's stream to its seed fails S69 and S71", E,
         "_restore_record",
         with_record(lambda r: "stream" in r and r.update(stream=rewound(r["stream"]))),
         S69, S71)
failing = round_trip_failures(E, "_restore_record",
                              with_record(lambda r: "stream" in r
                                          and r.update(stream=rewound(r["stream"]))))
check("and the round-trip pass on series D", {D01, D02} <= failing, f"got {sorted(failing)}")
mutation("a capture that omits a waiting record's Stream fails S70", E, "_waiting_record",
         no_waiting_stream, S70)
failing = round_trip_failures(E, "_waiting_record", no_waiting_stream)
check("and the round-trip pass on D05", D05 in failing, f"got {sorted(failing)}")
mutation("a controller stream not restored fails S71 (the next application takes the wrong seed)",
         E, "restore", keep_controller_stream, S71)
check("the reference is left as it was", R.run(CORPUS, GENRES)["failures"] == [])

print("== World saves (14.6) and one controller's snapshot among several ==")
# The format writes a world save in a scenario with a scene, and a snapshot of one
# controller with several controllers and no scene. The engine corpus has none yet:
# these cases write them into copies of E01 and E23.
STARTER = "S58-a-starter-executes-on-application"
SAVED_ONE = "S01-a-round-trip-mid-period"
def check_of(scenario, kind):
    return next(e for e in scenario["expect"] if e["check"] == kind)
expect_engine_failure("a `save` without `controller` needs a scene",
                      BOLT, lambda s: s["timeline"].append({"at": 4, "save": "s"}),
                      "timeline[4]: a `save` in a scenario with several controllers and no scene "
                      "names the controller it captures with `controller`")
expect_engine_failure("a `save` with `controller` is not written in a scene: a scene saves its world",
                      SWAMP, lambda s: s["timeline"].append({"at": 5, "save": "w", "controller": "walker"}),
                      "a `save` in a scenario with a scene saves the world and names no `controller`")
expect_engine_failure("several controllers and no scene have no `load`",
                      BOLT, lambda s: s["timeline"].append({"at": 4, "id": "l", "load": {}}),
                      "timeline[4]: a scenario with several controllers and no scene has no `load`")
expect_engine_failure("nor an `advance`",
                      BOLT, lambda s: s["timeline"].append({"at": 4, "advance": {}, "by": 1, "as": "late"}),
                      "timeline[4]: a scenario with several controllers and no scene has no `advance`")
expect_engine_failure("nor an `advance` check",
                      BOLT, lambda s: s["expect"].append({"check": "advance", "as": "late", "outcome": "advanced"}),
                      "expect[6]: a scenario with several controllers and no scene has no `advance` check")
expect_engine_failure("nor a `missed` check",
                      BOLT, lambda s: s["expect"].append({"check": "missed", "as": "late", "list": []}),
                      "expect[6]: a scenario with several controllers and no scene has no `missed` check")
# The schema alone states these four rules too: a scenario validated without the
# runner is refused for each of them.
def schema_refuses(scenario_id, change):
    scenario = json.loads((ENGINE / f"{scenario_id}.json").read_text(encoding="utf-8"))
    change(scenario)
    return bool(list(format_validator.iter_errors(scenario)))
check("the schema alone refuses a `save` without `controller` among several controllers",
      schema_refuses(BOLT, lambda s: s["timeline"].append({"at": 4, "save": "s"})))
check("the schema alone refuses a `save` with `controller` in a scene",
      schema_refuses(SWAMP, lambda s: s["timeline"].append({"at": 5, "save": "w", "controller": "walker"})))
check("the schema alone refuses a `load` or an `advance` among several controllers",
      schema_refuses(BOLT, lambda s: s["timeline"].append({"at": 4, "id": "l", "load": {}}))
      and schema_refuses(BOLT, lambda s: s["timeline"].append({"at": 4, "advance": {}, "by": 1, "as": "late"})))
check("the schema alone refuses a `load`, `advance` or `missed` check among several controllers",
      all(schema_refuses(BOLT, lambda s, c=c: s["expect"].append(c)) for c in (
          {"check": "load", "id": "x", "outcome": "loaded"},
          {"check": "advance", "as": "late", "outcome": "advanced"},
          {"check": "missed", "as": "late", "list": []})))
check("and the untouched scenarios pass it", not schema_refuses(BOLT, lambda s: None)
      and not schema_refuses(SWAMP, lambda s: None))
expect_engine_failure("a `saved` check with `controller` reads a world save, not a snapshot of one controller",
                      BOLT, lambda s: s["timeline"].append({"at": 4, "save": "s", "controller": "mage"})
                      or s["expect"].append({"check": "saved", "save": "s", "controller": "mage",
                                             "base": {"SpellPower": 30}}), "expect/5")
expect_engine_failure("a world key and `controller` do not go together",
                      SWAMP, lambda s: s["timeline"].append({"at": 5, "save": "w"})
                      or s["expect"].append({"check": "saved", "save": "w", "controller": "walker", "time": 5}),
                      "expect/")
expect_engine_failure("`regions` needs `controller`",
                      SWAMP, lambda s: s["timeline"].append({"at": 5, "save": "w"})
                      or s["expect"].append({"check": "saved", "save": "w", "regions": []}), "expect/")
expect_engine_failure("a world save's check without `controller` reads no snapshot key",
                      SWAMP, lambda s: s["timeline"].append({"at": 5, "save": "w"})
                      or s["expect"].append({"check": "saved", "save": "w", "base": {"Speed": 10}}), "expect/")
expect_engine_failure("a `missed` entry names its owner in a scene",
                      SWAMP, lambda s: s["timeline"].append({"at": 5, "save": "w"})
                      or s["timeline"].append({"at": 5, "advance": "w", "by": 1, "as": "late"})
                      or s["expect"].append({"check": "missed", "as": "late", "list": [
                          {"effect": "Slow", "apply": None, "first_at": 1, "period": 1, "count": 1,
                           "on_application": False}]}), "expect/")
expect_engine_failure("an owner the scenario does not have",
                      SWAMP, lambda s: s["timeline"].append({"at": 5, "save": "w"})
                      or s["timeline"].append({"at": 5, "advance": "w", "by": 1, "as": "late"})
                      or s["expect"].append({"check": "missed", "as": "late", "list": [
                          {"owner": "ghost", "effect": "Slow", "apply": None, "first_at": 1, "period": 1,
                           "count": 1, "on_application": False}]}),
                      "owner names unknown controller 'ghost'")
expect_engine_failure("a written `load` in a scene is a world save",
                      SWAMP, lambda s: s["timeline"].append({"at": 5, "id": "l", "load": {"version": 1}}),
                      "takes a world save")
expect_engine_failure("a restore names an earlier world save",
                      SWAMP, lambda s: s["timeline"].append({"at": 5, "restore": "w"}),
                      "restores 'w', which no earlier entry saves")
expect_engine_failure("an `advance` check in a scene has no `issues_grant_handles`",
                      SWAMP, lambda s: s["timeline"].append({"at": 5, "save": "w"})
                      or s["timeline"].append({"at": 5, "advance": "w", "by": 1, "as": "late"})
                      or s["expect"].append({"check": "advance", "as": "late", "outcome": "advanced",
                                             "issues_grant_handles": False}), "expect/")
expect_failure("with one controller a `missed` entry has no owner",
               edit(STARTER, lambda s: check_of(s, "missed")["list"][0].update({"owner": "controller"})),
               STARTER)
expect_failure("with one controller an expected record still names `controller` as its instigator",
               edit(SAVED_ONE, lambda s: check_of(s, "saved")["effects"][0].pop("instigatorGC")),
               SAVED_ONE)
expect_failure("and a `saved` check reads no world key",
               edit(SAVED_ONE, lambda s: check_of(s, "saved").update({"time": 1})), SAVED_ONE)

WORLD = copy.deepcopy(by_id[SWAMP])
WORLD["timeline"].append({"at": 5, "save": "w"})
WORLD["expect"] += [
    {"check": "saved", "save": "w", "time": 5,
     "instances": [{"id": "inside", "position": [10, 0, 0]}, {"id": "walker", "position": [10, 0, 0]}],
     "order": [{"controller": "inside", "effect": "Slow"}, {"controller": "walker", "effect": "Slow"},
               {"controller": "walker", "effect": "Slow"}],
     "copies": False, "capture_timestamp": None},
    {"check": "saved", "save": "w", "controller": "walker", "base": {"Speed": 10},
     "effects": [{"effectClass": "Slow", "durationPolicy": "Infinite", "level": 1, "instigatorGC": "walker"},
                 {"effectClass": "Slow", "durationPolicy": "Infinite", "level": 1}],
     "regions": [{"region": "Swamp", "appliedEffects": [1]}]}]
WORLD_CHECK, INSTANCE_CHECK = WORLD["expect"][-2:]
check("a scene scenario that saves its world is valid and names a world save",
      not list(R.Draft7Validator(R.load_json(R.DEFAULT_CORPUS / R.FORMAT_SCHEMA)).iter_errors(WORLD))
      and R.engine_problems(WORLD) == [] and R.persistence_problems(WORLD) == []
      and "a world save" in R.engine_parts(WORLD))
def snapshot_of(owner, records, regions=None):
    snapshot = {"version": 1, "ownerActorId": owner, "grantedAbilities": [],
                "attributeSets": [{"name": "attributes", "attributes": [
                    {"name": n, "baseValue": v} for n, v in
                    (("Health", 100), ("Armor", 10), ("Speed", 10), ("Vigor", 12))]}],
                "activeEffects": records}
    if regions is not None:
        snapshot["regions"] = regions
    return snapshot
def slow(handle, rank, instigator=None):
    record = {"handle": handle, "effectClass": "Slow", "durationPolicy": "Infinite", "level": 1,
              "activationOrder": rank}
    if instigator:
        record["instigatorGC"] = instigator
    return record
GOOD_WORLD = {"version": 1, "scene": "Marsh", "time": 5, "instances": [
    {"instanceId": "inside", "position": [10, 0, 0],
     "snapshot": snapshot_of("inside", [slow("1", 1)], [{"region": "Swamp", "appliedEffects": ["1"]}])},
    {"instanceId": "walker", "position": [10, 0, 0],
     "snapshot": snapshot_of("walker", [slow("1", 3, "walker"), slow("2", 4)],
                             [{"region": "Swamp", "appliedEffects": ["2"]}])}]}
def world_problems(change, expectation=None):
    document = copy.deepcopy(GOOD_WORLD)
    change(document)
    return "\n".join(R.compare(expectation or WORLD_CHECK, {"document": document}, scenario=WORLD))
check("a world save that agrees passes, read whole and on one instance",
      world_problems(lambda d: None) == ""
      and world_problems(lambda d: None, INSTANCE_CHECK) == "", world_problems(lambda d: None))
check("a world save that does not validate against schemas/world_save.json fails",
      "does not validate against schemas/world_save.json" in world_problems(lambda d: d.update({"time": -1})))
check("a world save of another scene fails",
      "Scene is 'Elsewhere', expected 'Marsh'" in world_problems(lambda d: d.update({"scene": "Elsewhere"})))
check("an instanceId listed twice fails",
      "instanceId 'inside' is listed twice" in world_problems(
          lambda d: d["instances"].append(copy.deepcopy(d["instances"][0]))))
check("a snapshot whose ownerActorId is not its instanceId fails",
      "ownerActorId is 'walker', expected 'inside'" in world_problems(
          lambda d: d["instances"][0]["snapshot"].update({"ownerActorId": "walker"})))
check("a running record without activationOrder fails",
      "activationOrder" in world_problems(
          lambda d: d["instances"][0]["snapshot"]["activeEffects"][0].pop("activationOrder")))
check("two running records of two snapshots that share an activationOrder fail",
      "two running records share an activationOrder" in world_problems(
          lambda d: d["instances"][1]["snapshot"]["activeEffects"][0].update({"activationOrder": 1})))
check("a placement's entry with a Controller fails",
      "instance 'inside' is a placement and has controller" in world_problems(
          lambda d: d["instances"][0].update({"controller": "Walker"})))
check("an entry that is no placement and names no configuration fails",
      "instance 'summon' is no placement and names no configuration" in world_problems(
          lambda d: d["instances"].append({"instanceId": "summon", "controller": "Golem",
                                           "snapshot": snapshot_of("summon", [])})))
check("an entry that is no placement with a configuration is a member of the world",
      "is no placement" not in world_problems(
          lambda d: d["instances"].append({"instanceId": "summon", "controller": "Walker",
                                           "snapshot": snapshot_of("summon", [])})))
check("a wrong Time fails", "time: expected 5" in world_problems(lambda d: d.update({"time": 4})))
check("an instance list in another order fails",
      "instances: expected ['inside', 'walker']" in world_problems(lambda d: d["instances"].reverse()))
check("a wrong anchor fails, and so does an anchor where none is expected",
      "Position is [9, 0, 0]" in world_problems(lambda d: d["instances"][1].update({"position": [9, 0, 0]}))
      and "Position is missing" not in world_problems(lambda d: None)
      and "Position is None" in world_problems(lambda d: d["instances"][1].pop("position")))
SPAWNED = {**WORLD_CHECK, "instances": WORLD_CHECK["instances"] + [{"id": "summon", "controller": "Walker"}]}
def spawned(entry):
    return world_problems(lambda d: d["instances"].append(
        {"instanceId": "summon", "snapshot": snapshot_of("summon", []), **entry}), SPAWNED)
check("an entry that is no placement is compared on its Controller and its Team, exactly",
      spawned({"controller": "Walker"}) == ""
      and "team is 'blue', expected None" in spawned({"controller": "Walker", "team": "blue"}))
check("running records in another order across controllers fail",
      "order: expected" in world_problems(
          lambda d: d["instances"][0]["snapshot"]["activeEffects"][0].update({"activationOrder": 9})))
check("a currentValue copy in any snapshot is a copy",
      "copies: expected False, got True" in world_problems(
          lambda d: d["instances"][1]["snapshot"]["attributeSets"][0]["attributes"][0].update({"currentValue": 1})))
check("a captureTimestamp on a snapshot where the check expects none fails",
      "capture_timestamp: expected None on instance 'inside'" in world_problems(
          lambda d: d["instances"][0]["snapshot"].update({"captureTimestamp": 1000})))
STAMPED = {**WORLD_CHECK, "capture_timestamp": 1000}
check("a captureTimestamp is on the world save and on every snapshot, the same",
      world_problems(lambda d: [x.update({"captureTimestamp": 1000}) for x in
                                [d] + [e["snapshot"] for e in d["instances"]]], STAMPED) == ""
      and "on instance 'walker', got 999" in world_problems(
          lambda d: [x.update({"captureTimestamp": 1000 if x is not d["instances"][1]["snapshot"] else 999})
                     for x in [d] + [e["snapshot"] for e in d["instances"]]], STAMPED))
check("a check on an instance the world save does not list fails",
      "the world save lists no instance 'walker'" in world_problems(lambda d: d["instances"].pop(), INSTANCE_CHECK))
check("an instance's one Attribute Set is named `attributes`",
      "attributeSets are ['Walker']" in world_problems(
          lambda d: d["instances"][1]["snapshot"]["attributeSets"][0].update({"name": "Walker"}), INSTANCE_CHECK))
check("a membership that names another record fails, read by position",
      "regions: expected [{'region': 'Swamp', 'appliedEffects': [1]}]" in world_problems(
          lambda d: d["instances"][1]["snapshot"].update({"regions": [{"region": "Swamp", "appliedEffects": ["1"]}]}),
          INSTANCE_CHECK))
check("a membership that names a handle no record has fails",
      "names handle(s) ['7'] that no record has" in world_problems(
          lambda d: d["instances"][1]["snapshot"].update({"regions": [{"region": "Swamp", "appliedEffects": ["7"]}]}),
          INSTANCE_CHECK))
check("an instigatorGC on a record the check writes without one fails",
      "instigatorGC is 'inside', expected none" in world_problems(
          lambda d: d["instances"][1]["snapshot"]["activeEffects"][1].update({"instigatorGC": "inside"}),
          INSTANCE_CHECK))
KEPT = copy.deepcopy(INSTANCE_CHECK)
KEPT["effects"][0]["sourceLastValues"] = {"Vigor": 12}
KEPT["effects"][0]["capturedAttributes"] = {"source": {"Vigor": 12}, "target": {"Vigor": 5}}
def kept(values, captured):
    def change(d):
        record = d["instances"][1]["snapshot"]["activeEffects"][0]
        record.update({"sourceLastValues": values, "capturedAttributes": captured})
    return world_problems(change, KEPT)
check("sourceLastValues and capturedAttributes are compared by side and key, within the tolerance",
      kept({"Vigor": 12}, {"source": {"Vigor": 12}, "target": {"Vigor": 5}}) == ""
      and "sourceLastValues is" in kept({"Vigor": 11}, {"source": {"Vigor": 12}, "target": {"Vigor": 5}})
      and "capturedAttributes is" in kept({"Vigor": 12}, {"source": {"Vigor": 5}, "target": {"Vigor": 12}}))
check("sourceLastValues left out asserts nothing",
      world_problems(lambda d: d["instances"][1]["snapshot"]["activeEffects"][0].update(
          {"sourceLastValues": {"Vigor": 12}}), INSTANCE_CHECK) == "")
# A world save of a scene from a pack found only under the genres root the run was
# given is checked against that root, not this repository's genres.
with tempfile.TemporaryDirectory(prefix="ugas-kart-") as tmp:
    corpus = Path(tmp) / "conformance" / "engine"
    corpus.mkdir(parents=True)
    (corpus / "README.md").write_text("A corpus of one scenario.\n", encoding="utf-8")
    packs = Path(tmp) / "packs"
    shutil.copytree(GENRES / "racing", packs / "kart")
    kart = copy.deepcopy(by_id_engine[TRACK])
    kart["pack"]["name"] = "kart"
    kart["timeline"].insert(2, {"at": 1, "save": "w"})
    kart["expect"] = [{"check": "saved", "save": "w", "time": 1,
                       "instances": [{"id": "player-car", "position": [40, 0, 0]}]}]
    (corpus / f"{TRACK}.json").write_text(json.dumps(kart), encoding="utf-8")
    (corpus / "manifest.json").write_text(json.dumps({"scenarios": [TRACK]}), encoding="utf-8")
    car = {"version": 1, "ownerActorId": "player-car", "grantedAbilities": [],
           "attributeSets": [], "activeEffects": []}
    save = {"version": 1, "scene": "TestTrack", "time": 1, "instances": [
        {"instanceId": "player-car", "position": [40, 0, 0], "snapshot": car}]}
    kart_failures = R.run(corpus, packs, {TRACK: [{"document": save}]})["failures"]
check("a world save of a pack scene is checked against the genres root the run was given",
      kart_failures == [], f"got {kart_failures!r}")
MISSED = {"check": "missed", "as": "late", "list": [
    {"owner": "walker", "effect": "Slow", "apply": None, "first_at": 1, "period": 1, "count": 1,
     "on_application": False}]}
check("a `missed` entry's owner is compared exactly",
      R.compare(MISSED, {"list": copy.deepcopy(MISSED["list"])}) == []
      and R.compare(MISSED, {"list": [{**MISSED["list"][0], "owner": "inside"}]}) != [])

ONE_OF_TWO = copy.deepcopy(by_id_engine[BOLT])
ONE_OF_TWO["timeline"] += [{"at": 4, "save": "s", "controller": "dummy"}]
ONE_OF_TWO["expect"].append({"check": "saved", "save": "s", "base": {"Health": 100}})
check("a scenario with several controllers saves one of them, a snapshot of one controller among several",
      not list(R.Draft7Validator(R.load_json(R.DEFAULT_CORPUS / R.FORMAT_SCHEMA)).iter_errors(ONE_OF_TWO))
      and R.engine_problems(ONE_OF_TWO) == [] and R.persistence_problems(ONE_OF_TWO) == []
      and "a snapshot of one controller among several" in R.engine_parts(ONE_OF_TWO)
      and "a world save" not in R.engine_parts(ONE_OF_TWO))
DUMMY = {"version": 1, "ownerActorId": "dummy", "grantedAbilities": [], "activeEffects": [],
         "attributeSets": [{"name": "attributes", "attributes": [{"name": "Health", "baseValue": 100}]}]}
check("its `saved` check reads the snapshot of the controller the save names",
      R.compare(ONE_OF_TWO["expect"][-1], {"document": DUMMY}, scenario=ONE_OF_TWO) == []
      and "ownerActorId is 'mage', expected 'dummy'" in "\n".join(R.compare(
          ONE_OF_TWO["expect"][-1], {"document": {**DUMMY, "ownerActorId": "mage"}}, scenario=ONE_OF_TWO)))

SPAWN = copy.deepcopy(by_id[SWAMP])
SPAWN["timeline"].append({"at": 5, "id": "game", "load": {"version": 1, "scene": "Marsh", "time": 0, "instances": [
    {"instanceId": "summon", "controller": "Walker", "position": [0, 0, 0], "snapshot": {}}]}})
SPAWN["expect"].append({"check": "state", "controller": "summon", "after": "game", "current": {"Speed": 10}})
check("an instance a written world save creates is a controller id of the scenario",
      R.engine_problems(SPAWN) == [] and R.persistence_problems(SPAWN) == [])
TRACED = {"scenario": "x", "duration": 1, "initial_states": {"a": {"current": {}, "base": {}, "tags": {}}},
          "events": [{"at": 1, "event": "restored", "save": "w", "timeline": 0,
                      "states": {"a": {"current": {}, "base": {}, "tags": {}}}}]}
check("a trace event of a world save has no controller; an effect event still needs one",
      not list(R.trace_validator().iter_errors(TRACED))
      and list(R.trace_validator().iter_errors(
          {**TRACED, "events": [{**TRACED["events"][0], "event": "applied", "effect": "E"}]})))
EMPTY_WORLD = {"version": 1, "scene": "Marsh", "time": 5, "instances": []}
check("a world save that lists no instance is well formed",
      R.world_document_problems(EMPTY_WORLD, WORLD) == [])
check("after a world restore that lists no instance, a trace's states are empty",
      not list(R.trace_validator().iter_errors(
          {**TRACED, "events": [{**TRACED["events"][0], "states": {}}]})))
check("a one-controller trace still has a state on each event, never empty states",
      list(R.trace_validator().iter_errors(
          {"scenario": "x", "duration": 1, "initial": {"current": {}, "base": {}, "tags": {}},
           "events": [{"at": 1, "event": "applied", "effect": "E", "timeline": 0, "states": {}}]})))
check("an id has three digits past 99",
      not list(R.Draft7Validator(R.load_json(R.DEFAULT_CORPUS / R.FORMAT_SCHEMA)).iter_errors(
          {**ONE_OF_TWO, "id": "E100-one-of-two"})))

# A pack world knows the effects a document written in an `advance` names, as it does
# for one written in a `load`: nothing else here names GE_FlameStrikeCooldown.
COOLING = {"version": 1, "ownerActorId": "controller", "grantedAbilities": [],
           "attributeSets": [{"name": "RPGCoreAttributes",
                              "attributes": [{"name": "Strength", "baseValue": 50}]}],
           "activeEffects": [{"handle": "1", "effectClass": "GE_FlameStrikeCooldown",
                              "durationPolicy": "HasDuration", "level": 1,
                              "instigatorGC": "controller", "remainingDuration": 4}]}


def cooling(load):
    def change(scenario):
        scenario["pack"].update({"startup_effects": False, "attributes": ["Strength"]})
        scenario["timeline"] = [{"at": 1, "advance": copy.deepcopy(COOLING), "by": 1, "as": "a"}]
        scenario["expect"] = [{"check": "advance", "as": "a", "outcome": "advanced"}]
        if load:
            scenario["timeline"].insert(0, {"at": 0, "id": "l", "load": copy.deepcopy(COOLING)})
            scenario["expect"].append({"check": "load", "id": "l", "outcome": "loaded"})
    return edit("G10-rpg-weapon-damage", change)


check("a pack world knows the effect a document written in an advance names",
      broken(cooling(False)) == [], f"got {broken(cooling(False))[:2]!r}")
check("and still does when a load names it too",
      broken(cooling(True)) == [], f"got {broken(cooling(True))[:2]!r}")

print("== An area application, a supplied origin, a placement's Rotation and an unload ==")
# The format writes them in engine scenarios only; the reference refuses them by
# name. These cases write them into copies of E23 (a scene with one region), E01
# (several controllers and no scene) and E37 (an ability with a Cost), and check
# that the corpus loader accepts or refuses each.
def engine_load_problems(mutate):
    """The problems `load_corpus` finds in a mutated copy of the engine corpus."""
    with tempfile.TemporaryDirectory(prefix="ugas-engine-") as tmp:
        corpus = Path(tmp) / "conformance" / "engine"
        shutil.copytree(ENGINE, corpus)
        mutate(corpus)
        try:
            R.load_corpus(corpus, GENRES)
            return []
        except R.CorpusError as exc:
            return str(exc).splitlines()
def loads(label, scenario_id, change):
    problems = engine_load_problems(edit(scenario_id, change))
    check(label, problems == [], f"got {problems[:3]!r}")
def refused(label, scenario_id, change, *needles):
    problems = engine_load_problems(edit(scenario_id, change))
    text = "\n".join(problems)
    check(label, bool(problems) and all(n in text for n in needles), f"got {problems[:3]!r}")
BLAST = {"name": "Blast", "durationPolicy": "Instant",
         "modifiers": [{"attribute": "Health", "operation": "Add", "magnitude": -10}],
         "area": {"shape": "Sphere", "radius": 10, "affiliation": "Any", "maxTargets": 2}}
def with_area(area=None, entry=None, expect=None):
    """E23 with the effect Blast, one `apply` of it at 4 and a check of that entry."""
    def change(s):
        s["world"]["effects"].append({**copy.deepcopy(BLAST), **({"area": area} if area else {})})
        s["timeline"].append(entry or {"at": 4, "id": "blast", "apply": "Blast", "source": "walker",
                                       "target": "walker"})
        s["expect"].append(expect or {"check": "application", "id": "blast", "outcome": "made",
                                      "targets": [{"controller": "inside", "outcome": "applied"},
                                                  {"controller": "walker", "outcome": "applied"}]})
    return change
loads("an inline effect declares `Area`, and the check of its entry is `made` with its targets",
      SWAMP, with_area())
loads("a cone declares halfAngleDeg, and a Radius may read an attribute",
      SWAMP, with_area({"shape": "Cone", "halfAngleDeg": 45, "radius": {
          "type": "AttributeBased", "backingAttribute": "Vigor", "source": "Target"}}))
loads("an area entry that is not made is `rejected`",
      SWAMP, with_area(expect={"check": "application", "id": "blast", "outcome": "rejected"}))
loads("an `apply` of an effect with `Area` supplies an `origin`",
      SWAMP, with_area(entry={"at": 4, "id": "blast", "apply": "Blast", "source": "walker",
                              "target": "walker", "origin": [10, 0, 0]}))
AREA_SCENE = copy.deepcopy(next(s for s in engine if s["id"] == SWAMP))
with_area(entry={"at": 4, "id": "blast", "apply": "Blast", "target": "walker", "origin": [0, 0, 0]})(AREA_SCENE)
check("an inline Area and a supplied origin are engine parts, named",
      {"an Area written inline", "a supplied `origin`"} <= set(R.engine_parts(AREA_SCENE)),
      f"got {R.engine_parts(AREA_SCENE)!r}")
refused("an Area has a Radius", SWAMP, with_area({"shape": "Sphere"}), "radius")
refused("a cone has a halfAngleDeg", SWAMP, with_area({"shape": "Cone", "radius": 5}), "halfAngleDeg")
refused("a sphere has none", SWAMP, with_area({"shape": "Sphere", "radius": 5, "halfAngleDeg": 30}),
        "world/effects/1/area")
refused("a Radius written as a number is greater than 0", SWAMP, with_area({"shape": "Sphere", "radius": 0}),
        "world/effects/1/area/radius")
refused("an area entry has no `remove_at`", SWAMP,
        with_area(entry={"at": 4, "id": "blast", "apply": "Blast", "target": "walker", "remove_at": 5}),
        "has no `remove_at`: an area application leaves no one instance to remove")
refused("`origin` is written only on an `apply` of an effect with `Area`", SWAMP,
        lambda s: s["timeline"][2].update({"origin": [0, 0, 0]}),
        "`origin` is written on an `apply` of an effect that declares `Area`")
refused("and on no other entry", SWAMP, lambda s: s["timeline"][1].update({"origin": [0, 0, 0]}),
        "timeline/1")
refused("`made` names an entry whose effect has `Area`", SWAMP,
        lambda s: (s["timeline"][2].update({"id": "slow"}), s["expect"].append(
            {"check": "application", "id": "slow", "outcome": "made", "targets": []})),
        "`made` names an `apply` of 'Slow', which declares no `Area`")
refused("an area entry is not `applied`", SWAMP,
        with_area(expect={"check": "application", "id": "blast", "outcome": "applied"}),
        "is `made` or `rejected`, not `applied`")
refused("`made` lists its targets", SWAMP,
        with_area(expect={"check": "application", "id": "blast", "outcome": "made"}), "expect/8")
refused("and no other outcome does", SWAMP,
        with_area(expect={"check": "application", "id": "blast", "outcome": "rejected", "targets": []}),
        "expect/8")
refused("a region that applies an effect with `Area` is a scene a runtime refuses", SWAMP,
        lambda s: (with_area()(s), s["world"]["scene"]["regions"][0].update({"appliedEffects": ["Blast"]})),
        "region 'Swamp' applies 'Blast', which declares `Area`")
loads("which a lone `scene` check with `loaded: false` states", SWAMP,
      lambda s: (s["world"]["effects"].append(copy.deepcopy(BLAST)),
                 s["world"]["scene"]["regions"][0].update({"appliedEffects": ["Blast"]}),
                 s.update({"timeline": [], "duration": 0, "expect": [{"check": "scene", "loaded": False}]})))
GRANTED = "E37-a-granted-ability-acts-at-the-level-of-its-grant"
def area_cost(outcome):
    def change(s):
        s["world"]["effects"][1]["area"] = {"shape": "Sphere", "radius": 5}
        s["expect"] = [e for e in s["expect"] if e["check"] in ("grants", "activation")]
        s["expect"][1]["outcome"] = outcome
    return change
refused("a Cost with `Area` is a grant a runtime refuses", GRANTED, area_cost("activated"),
        "its cost 'StrikeCost' declares `Area`")
loads("which an activation of it expected `rejected` states", GRANTED, area_cost("rejected"))

def rotated(**keys):
    def change(s):
        s["world"]["scene"]["placements"][0].update({"rotation": [0, 1, 0, 0], **keys})
    return change
loads("a placement has a `Rotation`", SWAMP, rotated())
ROTATED = copy.deepcopy(next(s for s in engine if s["id"] == SWAMP))
rotated()(ROTATED)
check("a placement `Rotation` is an engine part, and keeps its scenario out of the round-trip pass",
      "a placement `Rotation`" in R.engine_parts(ROTATED)
      and R.round_trip_plan(ROTATED)[2] == R.SKIP_ROTATION, f"got {R.round_trip_plan(ROTATED)!r}")
refused("a `Rotation` is a quaternion", SWAMP, rotated(rotation=[0, 1, 0]), "placements/0/rotation")
refused("a `Rotation` needs a `Position`", SWAMP,
        lambda s: (rotated()(s), s["world"]["scene"]["placements"][0].pop("position"),
                   s["expect"].pop(0)),
        "placement 'inside' has a `Rotation` and no `Position`")
refused("a scenario with a `Rotation` has no `save`", SWAMP,
        lambda s: (rotated()(s), s["timeline"].append({"at": 5, "save": "w"})),
        "a scenario with a `Rotation` has no `save`")

def unloading(*entries):
    def change(s):
        s["duration"] = 9
        s["timeline"] += [copy.deepcopy(e) for e in entries]
    return change
UNLOAD = {"at": 5, "id": "out", "unload": "Marsh"}
loads("an `unload` names the scenario's scene, and a check may read the moment after it", SWAMP,
      lambda s: (unloading(UNLOAD)(s), s["expect"].append(
          {"check": "state", "controller": "walker", "after": "out", "current": {"Speed": 10}})))
loads("an `apply` may name an instance the unload destroyed, and an `evaluate` finds no region", SWAMP,
      unloading(UNLOAD, {"at": 6, "apply": "Slow", "target": "walker"}, {"at": 6, "evaluate": "regions"}))
loads("a world load after an `unload` brings the ids back: they move again, and the scene unloads again",
      SWAMP, unloading({"at": 5, "save": "w"}, {"at": 6, "unload": "Marsh"}, {"at": 7, "restore": "w"},
                       {"at": 8, "move": "walker", "to": [0, 0, 0]}, {"at": 8, "evaluate": "regions"},
                       {"at": 9, "unload": "Marsh"}))
UNLOADED = copy.deepcopy(next(s for s in engine if s["id"] == SWAMP))
unloading({"at": 2, "unload": "Marsh"})(UNLOADED)
UNLOADED["timeline"].sort(key=lambda e: e["at"])
instants, lost, _ = R.round_trip_plan(UNLOADED)
check("an `unload` is an engine part, and the round-trip pass inserts no save at or after it",
      "an `unload` entry" in R.engine_parts(UNLOADED) and instants == [0, 1]
      and lost == {R.SKIP_UNLOAD: 3}, f"got {instants!r}, {lost!r}")
refused("an `unload` names the scenario's scene", SWAMP, unloading({"at": 5, "unload": "Field"}),
        "unloads 'Field', which is not the scenario's scene 'Marsh'")
refused("an `unload` needs a scene", BOLT,
        lambda s: s["timeline"].append({"at": s["timeline"][-1]["at"], "unload": "Marsh"}),
        "an `unload` needs a scene")
refused("an `unload` is the unload and nothing else", SWAMP,
        unloading({"at": 5, "unload": "Marsh", "target": "walker"}), "timeline/7")
loads("a second `unload` of a scene that is not loaded is allowed: it does nothing", SWAMP,
      unloading(UNLOAD, {"at": 6, "unload": "Marsh"}))
TWICE = copy.deepcopy(by_id_engine[SWAMP])
unloading(UNLOAD, {"at": 6, "unload": "Marsh"})(TWICE)
check("and only the first is an unload of a loaded scene",
      R.unloads_of_a_loaded_scene(TWICE) == [7], f"got {R.unloads_of_a_loaded_scene(TWICE)!r}")
# A `trigger` needs abilities, which E23 has not: the rule is read on the timeline alone.
TRIGGERED = copy.deepcopy(by_id_engine[SWAMP])
unloading(UNLOAD, {"at": 6, "trigger": "Jump", "controller": "walker"})(TRIGGERED)
check("no `trigger` of a placement's id after an `unload`",
      any("a `trigger` names 'walker', the instance of a placement an `unload` before it destroyed" in p
          for p in R.unload_problems(TRIGGERED, TRIGGERED["world"]["scene"], ["inside", "walker"])))
refused("no `move` of a placement's id after an `unload`", SWAMP,
        unloading(UNLOAD, {"at": 6, "move": "walker", "to": [0, 0, 0]}),
        "a `move` names 'walker', the instance of a placement an `unload` before it destroyed")
refused("and no `save`: a capture is refused then", SWAMP, unloading(UNLOAD, {"at": 6, "save": "w"}),
        "a `save` after an `unload` and before the next `restore` or accepted `load`")

def world_doc(*entries, time=5):
    """A world save of Marsh that lists the given instances, each with an empty snapshot."""
    return {"version": 1, "scene": "Marsh", "time": time, "instances": [
        {"instanceId": i, **keys, "snapshot": {"version": 1, "ownerActorId": i, "attributeSets": [],
                                               "activeEffects": [], "grantedAbilities": []}}
        for i, keys in entries]}
BACK = {"at": 7, "id": "back", "load": world_doc(("inside", {}), ("walker", {}))}
MOVE_BACK = [{"at": 8, "move": "walker", "to": [0, 0, 0]}, {"at": 8, "evaluate": "regions"}]
loads("an accepted `load` after an `unload` ends the unloaded stretch: a placement's id moves again",
      SWAMP, unloading(UNLOAD, BACK, *MOVE_BACK))
refused("a `load` expected `refused` after an `unload` is not written", SWAMP,
        lambda s: (unloading(UNLOAD, BACK, *MOVE_BACK)(s), s["expect"].append(
            {"check": "load", "id": "back", "outcome": "refused", "reason": "malformed"})),
        "a `load` expected `refused` after an `unload` and before the next accepted world load: "
        "the format has no refused world load into an unloaded world")
REFUSED_LOAD = copy.deepcopy(by_id_engine[SWAMP])
unloading(UNLOAD, BACK, {"at": 8, "unload": "Marsh"})(REFUSED_LOAD)
REFUSED_LOAD["expect"].append({"check": "load", "id": "back", "outcome": "refused", "reason": "malformed"})
check("and a refused `load` does not end the stretch: a later `unload` there is no unload of a loaded scene",
      R.unloads_of_a_loaded_scene(REFUSED_LOAD) == [7], f"got {R.unloads_of_a_loaded_scene(REFUSED_LOAD)!r}")
SUMMON = {"at": 5, "id": "game", "load": world_doc(
    ("inside", {}), ("walker", {}), ("summon", {"controller": "Walker", "position": [30, 0, 0]}))}
loads("a `move` of a controller that is no placement's instance is allowed after an `unload`", SWAMP,
      unloading(SUMMON, {"at": 6, "unload": "Marsh"}, {"at": 7, "move": "summon", "to": [0, 0, 0]},
                {"at": 7, "evaluate": "regions"}))
DISPLACED = {"at": 5, "id": "game", "load": world_doc(
    ("inside", {}), ("walker", {"controller": "Walker", "position": [30, 0, 0]}))}
loads("an entry with `Controller` under a placement's id is the instance of no placement: it moves after an `unload`",
      SWAMP, unloading(DISPLACED, {"at": 6, "unload": "Marsh"}, {"at": 7, "move": "walker", "to": [0, 0, 0]},
                       {"at": 7, "evaluate": "regions"}))
refused("while the same entry without `Controller` is the placement's instance, which the unload destroyed",
        SWAMP, unloading({"at": 5, "id": "game", "load": world_doc(("inside", {}), ("walker", {}))},
                         {"at": 6, "unload": "Marsh"}, {"at": 7, "move": "walker", "to": [0, 0, 0]},
                         {"at": 7, "evaluate": "regions"}),
        "a `move` names 'walker', the instance of a placement an `unload` before it destroyed")
RUNNERS = copy.deepcopy(by_id_engine[SWAMP])
RUNNERS["world"]["configurations"].append({"name": "Runner", "attributes": [{"name": "Health", "baseValue": 1}]})
check("the runner reads an entry with `Controller` under a placement's id as created from that `Controller`",
      R.inline_sets(RUNNERS, {"instanceId": "walker", "controller": "Runner"}) == [("attributes", ["Health"])]
      and len(R.inline_sets(RUNNERS, {"instanceId": "walker"})[0][1]) == 4)
check("and a reported world save still writes no `Controller` on a placement's entry",
      "instance 'walker' is a placement and has controller" in "\n".join(R.world_document_problems(
          world_doc(("walker", {"controller": "Walker"})), RUNNERS)))

refused("an area entry is not `merged`", SWAMP,
        with_area(expect={"check": "application", "id": "blast", "outcome": "merged"}),
        "is `made` or `rejected`, not `merged`")
refused("nor `queued`", SWAMP,
        with_area(expect={"check": "application", "id": "blast", "outcome": "queued"}),
        "is `made` or `rejected`, not `queued`")
refused("a target of a `made` check is a known controller", SWAMP,
        with_area(expect={"check": "application", "id": "blast", "outcome": "made",
                          "targets": [{"controller": "nobody", "outcome": "applied"}]}),
        "targets names unknown controller 'nobody'")
refused("and is listed once", SWAMP,
        with_area(expect={"check": "application", "id": "blast", "outcome": "made",
                          "targets": [{"controller": "walker", "outcome": "applied"},
                                      {"controller": "walker", "outcome": "merged"}]}),
        "targets lists controller 'walker' twice")
def area_held(ability_change, expect_change):
    def change(s):
        s["world"]["effects"].append({"name": "Field", "durationPolicy": "Infinite",
                                      "grantedAbilities": [{"abilityClass": "Strike", "level": 1}],
                                      "area": {"shape": "Sphere", "radius": 5}})
        ability_change(s)
        expect_change(s)
    return change
refused("no `handle` names an area entry with `held_by`", GRANTED,
        area_held(lambda s: s["timeline"].insert(1, {"id": "f", "at": 1, "apply": "Field"}),
                  lambda s: s["timeline"][2].update({"handle": {"held_by": "f"}})),
        "handle held_by 'f' names an `apply` of 'Field', which declares `Area`")
def area_cooldown(expect):
    def change(s):
        s["world"]["effects"].append({"name": "Wait", "durationPolicy": "HasDuration", "duration": 2,
                                      "area": {"shape": "Sphere", "radius": 5}})
        s["world"]["abilities"][0]["cooldown"] = "Wait"
        s["expect"] = expect(s)
    return change
loads("a Cooldown with `Area` is a grant a runtime refuses, which an activation expected `rejected` states",
      GRANTED, area_cooldown(lambda s: [s["expect"][0], {**s["expect"][1], "outcome": "rejected"}]))
loads("or a `grants` check that does not list the ability", GRANTED,
      area_cooldown(lambda s: [{**s["expect"][0], "grants": []}]))
refused("an activation of it is never expected `activated`", GRANTED,
        area_cooldown(lambda s: [{**s["expect"][0], "grants": []}, s["expect"][1]]),
        "its cooldown 'Wait' declares `Area`, so a runtime refuses to grant it, and the scenario "
        "expects an activation of it `activated`")
refused("and the scenario states the refusal", GRANTED, area_cooldown(lambda s: [s["expect"][0]]),
        "the scenario states the refused grant")

DUEL_ID = "E17-placements-are-the-controllers"
refused("an `unload` names a pack scene by its `Name`", TRACK, unloading({"at": 5, "unload": "Oval"}),
        "unloads 'Oval', which is not the scenario's scene 'TestTrack'")
loads("and the pack scene's `Name` is accepted", TRACK, unloading({"at": 5, "unload": "TestTrack"}))
refused("a `Rotation` on an inline `pack.scene` needs a `Position`", DUEL_ID,
        lambda s: s["pack"]["scene"]["placements"][1].update({"rotation": [0, 0, 0, 1]}),
        "placement 'ghost' has a `Rotation` and no `Position`")
refused("and keeps its scenario from saving", DUEL_ID,
        lambda s: (s["pack"]["scene"]["placements"][0].update({"rotation": [0, 0, 0, 1]}),
                   s["timeline"].append({"at": 2, "save": "w"})),
        "a scenario with a `Rotation` has no `save`")

# A pack effect with `Area` is an area application, under the genres root the run was given.
def pack_area_problems(change):
    with tempfile.TemporaryDirectory(prefix="ugas-area-") as tmp:
        corpus = Path(tmp) / "conformance" / "engine"
        corpus.mkdir(parents=True)
        (corpus / "README.md").write_text("A corpus of one scenario.\n", encoding="utf-8")
        packs = Path(tmp) / "packs"
        shutil.copytree(GENRES / "rpg", packs / "rpgx")
        effect = packs / "rpgx" / "entities" / "effect_basic_attack_damage.yaml"
        effect.write_text(effect.read_text(encoding="utf-8")
                          + "area:\n  shape: Sphere\n  radius: 5\n", encoding="utf-8")
        duel = copy.deepcopy(by_id_engine[DUEL_ID])
        duel["pack"]["name"] = "rpgx"
        change(duel)
        (corpus / f"{DUEL_ID}.json").write_text(json.dumps(duel), encoding="utf-8")
        (corpus / "manifest.json").write_text(json.dumps({"scenarios": [DUEL_ID]}), encoding="utf-8")
        try:
            R.load_corpus(corpus, packs)
            return ""
        except R.CorpusError as exc:
            return str(exc)
PACK_HIT = {"at": 1.5, "id": "hit", "apply": "GE_BasicAttackDamage", "source": "hero", "target": "rival"}
pack_made = pack_area_problems(lambda s: (s["timeline"].append(PACK_HIT), s["expect"].append(
    {"check": "application", "id": "hit", "outcome": "made",
     "targets": [{"controller": "rival", "outcome": "applied"}]})))
check("a pack effect with `Area` is an area application: its entry is `made`",
      pack_made == "", f"got {pack_made!r}")
pack_applied = pack_area_problems(lambda s: (s["timeline"].append(PACK_HIT), s["expect"].append(
    {"check": "application", "id": "hit", "outcome": "applied"})))
check("and not `applied`", "is `made` or `rejected`, not `applied`" in pack_applied, f"got {pack_applied!r}")
pack_removed = pack_area_problems(lambda s: s["timeline"].append({**PACK_HIT, "remove_at": 1.8}))
check("and has no `remove_at`", "has no `remove_at`" in pack_removed, f"got {pack_removed!r}")

# The order of an unload in a trace is checked with no reference run.
UNLOAD_SCENARIO = copy.deepcopy(by_id_engine[SWAMP])
unloading(UNLOAD)(UNLOAD_SCENARIO)
def unload_trace(*kinds, timeline=7):
    events = [{"at": 5, "event": kind, "timeline": timeline, "states": {}} for kind in kinds]
    return {"events": [{"at": 4, "event": "moved", "timeline": 5, "states": {}}] + events}
GOOD_UNLOAD = ("removed", "destroyed", "destroyed", "left", "unloaded")
check("an unload's events in order pass", R.unload_trace_problems(UNLOAD_SCENARIO, unload_trace(*GOOD_UNLOAD)) == [])
def unload_refused(label, trace, needle):
    problems = R.unload_trace_problems(UNLOAD_SCENARIO, trace)
    check(label, any(needle in p for p in problems), f"got {problems!r}")
unload_refused("`unloaded` first fails", unload_trace("unloaded", "destroyed", "destroyed"),
               "is the last of its events")
unload_refused("an exit before a destruction fails", unload_trace("destroyed", "left", "destroyed", "unloaded"),
               "a `destroyed` follows a `left`")
unload_refused("no `unloaded` fails", unload_trace("destroyed", "destroyed"), "one `unloaded` event, and the trace has 0")
unload_refused("two `unloaded` fail", unload_trace("destroyed", "unloaded", "unloaded"),
               "one `unloaded` event, and the trace has 2")
def interleaved():
    trace = unload_trace(*GOOD_UNLOAD)
    trace["events"].insert(3, {"at": 5, "event": "applied", "effect": "Slow", "timeline": 2, "states": {}})
    return trace
unload_refused("an event of another entry between them fails", interleaved(), "are contiguous")
def elsewhere():
    trace = unload_trace("destroyed", "destroyed", "unloaded")
    trace["events"].append({"at": 5, "event": "unloaded", "timeline": 5, "states": {}})
    return trace
unload_refused("`unloaded` with another entry's `timeline` fails", elsewhere(),
               "an `unloaded` event has timeline 5")
TWICE_TRACE = unload_trace(*GOOD_UNLOAD)
TWICE_TRACE["events"].append({"at": 6, "event": "unloaded", "timeline": 8, "states": {}})
check("an `unload` of a scene that is not loaded has no event",
      any("not loaded has no event" in p for p in R.unload_trace_problems(TWICE, TWICE_TRACE))
      and R.unload_trace_problems(TWICE, unload_trace(*GOOD_UNLOAD)) == [])

# A runtime's observation of a `made` check names its targets in order.
MADE = {"check": "application", "id": "blast", "outcome": "made",
        "targets": [{"controller": "a", "outcome": "rejected"}, {"controller": "b", "outcome": "applied"}]}
check("a `made` observation with the targets in order passes",
      R.compare(MADE, {"outcome": "made", "targets": copy.deepcopy(MADE["targets"])}) == [])
check("targets in another order fail",
      any(p.startswith("targets: expected") for p in R.compare(
          MADE, {"outcome": "made", "targets": MADE["targets"][::-1]})))
check("an observation without its targets fails",
      any(p.startswith("targets: expected") for p in R.compare(MADE, {"outcome": "made"})))

# The trace: `unloaded` is an event of the world, with the entry's index and no controller.
TRACE_SCHEMA = json.loads((CORPUS / "trace.schema.json").read_text(encoding="utf-8"))
event_validator = Draft7Validator({"$ref": "#/definitions/event", "definitions": TRACE_SCHEMA["definitions"]})
UNLOADED_EVENT = {"at": 3, "event": "unloaded", "timeline": 2, "states": {}}
check("an `unloaded` event carries the entry's index", not list(event_validator.iter_errors(UNLOADED_EVENT)))
check("and names no controller: it is of the world",
      bool(list(event_validator.iter_errors({**UNLOADED_EVENT, "controller": "a"}))))
check("and no region", bool(list(event_validator.iter_errors({**UNLOADED_EVENT, "region": "Aura"}))))
check("an `unloaded` event with no `timeline` fails",
      bool(list(event_validator.iter_errors({k: v for k, v in UNLOADED_EVENT.items() if k != "timeline"}))))
check("a scene trace's `unloaded` event needs no controller",
      not list(Draft7Validator(TRACE_SCHEMA).iter_errors(
          {"scenario": "E0", "duration": 4, "initial_states": {"a": {"current": {}, "base": {}, "tags": {}}},
           "events": [UNLOADED_EVENT]})))

print("\n== Cue notifications (12.4) ==")
CUE_FORMAT = Draft7Validator(R.load_json(CORPUS / "format.schema.json"))
Q05 = read(CORPUS, "Q05-periodic-add-then-execute")


def scenario_valid(change):
    scenario = copy.deepcopy(Q05)
    change(scenario)
    return not list(CUE_FORMAT.iter_errors(scenario))


check("an inline effect may list gameplayCues, a tag twice included",
      scenario_valid(lambda s: s["world"]["effects"][0].update(
          {"gameplayCues": ["GameplayCue.Poison", "GameplayCue.Poison"]})))
check("a cue tag that is not a tag is refused",
      not scenario_valid(lambda s: s["world"]["effects"][0].update({"gameplayCues": ["poison"]})))
check("a `cues` check needs its sequence",
      not scenario_valid(lambda s: s["expect"][0].pop("sequence")))
check("a `cues` entry has one of the three types",
      not scenario_valid(lambda s: s["expect"][0]["sequence"][0].update({"type": "Start"})))
check("a `cues` entry may leave its effect out",
      scenario_valid(lambda s: s["expect"][0]["sequence"][0].pop("effect")))
check("a `cues` entry has its type",
      not scenario_valid(lambda s: s["expect"][0]["sequence"][0].pop("type")))
check("an `active_cues` check names one moment",
      not scenario_valid(lambda s: s["expect"].append(
          {"check": "active_cues", "cues": []})))
check("an `active_cues` entry may give its cue only",
      scenario_valid(lambda s: s["expect"].append(
          {"check": "active_cues", "at": 1, "cues": [{"cue": "GameplayCue.Poison"}]})))
check("an `active_cues` entry has its cue",
      not scenario_valid(lambda s: s["expect"].append(
          {"check": "active_cues", "at": 1,
           "cues": [{"effect": "Poison", "level": 1}]})))

CUES = {"check": "cues", "sequence": [
    {"at": 0, "cue": "GameplayCue.Fire", "type": "Add", "effect": "Burn"},
    {"at": 4, "cue": "GameplayCue.Fire", "type": "Remove", "effect": "Burn"}]}
check("a `cues` observation with the same notifications passes",
      R.compare(CUES, {"sequence": copy.deepcopy(CUES["sequence"])}) == [])
for label, change in (
        ("another type", lambda q: q[1].update({"type": "Execute"})),
        ("another effect", lambda q: q[0].update({"effect": "Ignite"})),
        ("another time", lambda q: q[1].update({"at": 4.5})),
        ("one more notification", lambda q: q.append(dict(q[0]))),
        ("another order", lambda q: q.reverse())):
    seq = copy.deepcopy(CUES["sequence"])
    change(seq)
    check(f"a `cues` observation with {label} fails",
          any(p.startswith("sequence: expected") for p in R.compare(CUES, {"sequence": seq})))
ACTIVE = {"check": "active_cues", "at": 3, "cues": [
    {"cue": "GameplayCue.Fire", "effect": "Burn", "level": 2},
    {"cue": "GameplayCue.Glow", "effect": "Lamp", "level": 3}]}
check("an `active_cues` observation with the same list passes",
      R.compare(ACTIVE, {"cues": copy.deepcopy(ACTIVE["cues"])}) == [])
check("an `active_cues` observation in another order fails",
      R.compare(ACTIVE, {"cues": ACTIVE["cues"][::-1]}) != [])
check("an `active_cues` observation with a wrong level fails",
      R.compare(ACTIVE, {"cues": [dict(ACTIVE["cues"][0], level=3), ACTIVE["cues"][1]]}) != [])
check("an `active_cues` observation with a float level fails",
      R.compare(ACTIVE, {"cues": [dict(ACTIVE["cues"][0], level=2.0), ACTIVE["cues"][1]]}) != [])


def cue_seq(scenario, n=0):
    return [e for e in scenario["expect"] if e["check"] == "cues"][n]["sequence"]


def second_add(scenario):
    cue_seq(scenario).insert(1, {"at": 1, "cue": "GameplayCue.Fire", "type": "Add", "effect": "Burn"})
expect_failure("a second Add from a second instance of one tag fails",
               edit("Q04-parallel-instances-of-one-effect-add-once", second_add), "sequence: expected")


def execute_first(scenario):
    seq = cue_seq(scenario)
    seq[0], seq[1] = seq[1], seq[0]
expect_failure("an Execute before the Add of the execution on application fails",
               edit("Q05-periodic-add-then-execute", execute_first), "sequence: expected")


def queued_add(scenario):
    cue_seq(scenario).insert(1, {"at": 1, "cue": "GameplayCue.Fire", "type": "Add", "effect": "Burn"})
expect_failure("a notification from a queued instance fails",
               edit("Q06-a-queued-instance-counts-from-its-start", queued_add), "sequence: expected")


def handoff_notifications(scenario):
    seq = cue_seq(scenario)
    seq[3:3] = [{"at": 4, "cue": "GameplayCue.Fire", "type": "Remove", "effect": "Burn"},
                {"at": 4, "cue": "GameplayCue.Fire", "type": "Add", "effect": "Burn"}]
expect_failure("a Remove and an Add at a handoff the count does not see fail",
               edit("Q06-a-queued-instance-counts-from-its-start", handoff_notifications),
               "sequence: expected")


def merge_add(scenario):
    cue_seq(scenario).insert(1, {"at": 2, "cue": "GameplayCue.Shield", "type": "Add", "effect": "Shield"})
expect_failure("a notification from a merge fails",
               edit("Q07-a-merge-sends-nothing", merge_add), "sequence: expected")


def doubled(scenario):
    cue_seq(scenario).insert(1, dict(cue_seq(scenario)[0]))
expect_failure("a tag listed twice counted twice fails",
               edit("Q08-a-tag-listed-twice-counts-once", doubled), "sequence: expected")


def rejected_execute(scenario):
    cue_seq(scenario).append({"at": 1, "cue": "GameplayCue.Hit", "type": "Execute", "effect": "Hit"})
expect_failure("an Execute from a failed application fails",
               edit("Q09-a-failed-application-sends-nothing", rejected_execute), "sequence: expected")


def latest_level(scenario):
    scenario["expect"][1]["cues"][1]["level"] = 2
expect_failure("an active cue from an instance that ended fails",
               edit("Q10-active-cues-name-the-first-active-instance", latest_level), "cues: expected")

Q11 = "Q11-a-cue-check-can-leave-the-effect-out"
check("a cues entry without effect passes whatever the observed effect",
      broken(edit(Q11, lambda s: None)) == [])


def wrong_effect(scenario):
    cue_seq(scenario)[0]["effect"] = "Scorch"
expect_failure("a cues entry with a wrong effect still fails", edit(Q11, wrong_effect),
               "sequence: expected", "'effect': 'Burn'")


def right_effect(scenario):
    cue_seq(scenario)[0]["effect"] = "Burn"
check("a cues entry with the right effect passes", broken(edit(Q11, right_effect)) == [])


def wrong_type(scenario):
    cue_seq(scenario)[1]["type"] = "Add"
expect_failure("a cues entry without effect and a wrong type fails", edit(Q11, wrong_type),
               "sequence: expected")


def wrong_at(scenario):
    cue_seq(scenario)[1]["at"] = 4
expect_failure("a cues entry without effect and a wrong at fails", edit(Q11, wrong_at),
               "sequence: expected")


def missing_entry(scenario):
    del cue_seq(scenario)[1]
expect_failure("a cues sequence missing an entry fails", edit(Q11, missing_entry),
               "sequence: expected")


def wrong_active_effect(scenario):
    scenario["expect"][1]["cues"][0]["effect"] = "Burn"
expect_failure("an active_cues entry with a wrong effect still fails",
               edit(Q11, wrong_active_effect), "cues: expected", "'level': 1")


def right_active_level(scenario):
    scenario["expect"][1]["cues"][0].update(effect="Scorch", level=1)
check("an active_cues entry with only cue passes, and with the right effect and level too",
      broken(edit(Q11, right_active_level)) == [])

Q06_TRACE = traces["Q06-a-queued-instance-counts-from-its-start"]
check("a trace places each cue event right after the event that caused it",
      [(e["at"], e["event"], e.get("type")) for e in Q06_TRACE["events"][:6]]
      == [(0, "applied", None), (0, "cue", "Add"), (1, "queued", None), (2, "expired", None),
          (2, "cue", "Remove"), (2, "applied", None)]
      and Q06_TRACE["events"][1]["timeline"] == 0 and "timeline" not in Q06_TRACE["events"][4],
      f"got {[(e['at'], e['event'], e.get('type')) for e in Q06_TRACE['events'][:6]]}")
CUE_EVENT = Q06_TRACE["events"][1]
check("a cue event carries the cue, its type and the effect",
      {k: CUE_EVENT[k] for k in ("event", "cue", "type", "effect")}
      == {"event": "cue", "cue": "GameplayCue.Fire", "type": "Add", "effect": "Burn"})
check("a cue event matches the trace schema", not list(event_validator.iter_errors(CUE_EVENT)))
for label, change in (("without its type", lambda e: e.pop("type")),
                      ("without its effect", lambda e: e.pop("effect")),
                      ("with another type", lambda e: e.update({"type": "Start"})),
                      ("with an ability", lambda e: e.update({"ability": "GA_X"}))):
    event = copy.deepcopy(CUE_EVENT)
    change(event)
    check(f"the trace schema rejects a cue event {label}", bool(list(event_validator.iter_errors(event))))
check("the trace schema rejects a cue tag on an effect event",
      bool(list(event_validator.iter_errors({**Q06_TRACE["events"][0], "cue": "GameplayCue.Fire"}))))
for label, change in (("type", lambda t: t["events"][1].update({"type": "Execute"})),
                      ("cue", lambda t: t["events"][1].update({"cue": "GameplayCue.Glow"}))):
    errors, problems = trace_problems(change, Q06_TRACE)
    check(f"a trace differs when a cue event has another {label}", not errors and problems != [],
          f"got {errors} {problems}")
G14_TRACE = traces["G14-shooter-aim-down-sights"]
check("a pack effect's gameplayCues is read: its notifications are in the trace",
      [(e["cue"], e["type"]) for e in G14_TRACE["events"] if e["event"] == "cue"]
      == [("GameplayCue.Weapon.Equip", "Add"), ("GameplayCue.Weapon.ADS", "Add"),
          ("GameplayCue.Weapon.ADS", "Remove")],
      f"got {[(e['cue'], e['type']) for e in G14_TRACE['events'] if e['event'] == 'cue']}")
check("an `events` check lists no cue notification",
      all(e["event"] != "cue" for e in
          R.Reference(read(CORPUS, "Q05-periodic-add-then-execute"), GENRES).observe(
              {"check": "events", "effect": "Poison", "sequence": []})["sequence"]))

print("== overflowPolicy at the cap (9.6) ==")


def drop_overflow_policy(scenario):
    for effect in scenario["world"]["effects"]:
        effect.pop("overflowPolicy", None)


expect_failure("a reference that rejects at the cap fails ReplaceOldest",
               edit("X24-replace-oldest-in-parallel", drop_overflow_policy), "X24")
expect_failure("a reference that rejects at the cap fails RefreshDuration",
               edit("X25-refresh-duration-in-parallel", drop_overflow_policy), "X25")


def remove_first(scenario):
    scenario["expect"][1]["sequence"][4:5] = []
    scenario["expect"][1]["sequence"].insert(3, {"event": "removed", "at": 3})


expect_failure("ReplaceOldest applies before it removes",
               edit("X24-replace-oldest-in-parallel", remove_first), "X24")
X25 = read(CORPUS, "X25-refresh-duration-in-parallel")
X25["world"]["effects"][0].pop("maxInstances")
check("the format schema refuses overflowPolicy without maxInstances",
      bool(list(format_validator.iter_errors(X25))))
for label, edef in (("without max_instances", {}), ("with another value", {"max_instances": 2})):
    try:
        R.S.parse_effects([{"name": "Bleed", "duration_policy": "Infinite",
                            "overflow_policy": "Refresh" if edef else "ReplaceOldest", **edef}])
        refused = False
    except R.S.ConfigError as exc:
        refused = "overflow_policy" in str(exc)
    check(f"the simulator refuses overflow_policy {label}", refused)

print("== has_tags: a tag held whatever its count ==")
HAS = {"check": "state", "at": 1, "has_tags": ["State.Burning"]}
check("has_tags passes with a count of 1", R.compare(HAS, {"all_tags": {"State.Burning": 1}}) == [])
check("has_tags passes with a count of 2", R.compare(HAS, {"all_tags": {"State.Burning": 2}}) == [])
T08 = read(CORPUS, "T08-a-tag-held-whatever-its-count")
PARENT = {"check": "state", "at": 4, "has_tags": ["State"]}
check("has_tags passes on a parent tag held through its descendant",
      R.compare(PARENT, R.Reference(T08, GENRES).observe(PARENT)) == [])
problems = R.compare(HAS, {"all_tags": {"State.Burning": 0}})
check("has_tags fails when the tag is not held, naming the tag",
      len(problems) == 1 and "State.Burning" in problems[0], f"got {problems!r}")
check("has_tags fails on the reference once both effects expired",
      R.compare({**HAS, "at": 8}, R.Reference(T08, GENRES).observe({**HAS, "at": 8})) != [])
empty = copy.deepcopy(T08)
empty["expect"][0]["has_tags"] = []
check("the format schema refuses an empty has_tags", bool(list(format_validator.iter_errors(empty))))
check("the format schema accepts T08", not list(format_validator.iter_errors(T08)))

print("== Removal on application (9.1), series W ==")
W = sorted(s["id"][:3] for s in by_series["W"])
check("series W has the eight scenarios W01 to W08", W == [f"W{n:02}" for n in range(1, 9)], f"got {W}")


def drop_removal(scenario):
    for effect in scenario["world"]["effects"]:
        effect.pop("removeEffectsWithTags", None)


expect_failure("a reference that ignores removeEffectsWithTags fails W01",
               edit("W01-a-hit-puts-out-the-fire", drop_removal), "W01")


def drop_effect_tags(scenario):
    for effect in scenario["world"]["effects"]:
        effect.pop("effectTags", None)


expect_failure("a reference that does not match effectTags fails W02",
               edit("W02-a-parent-tag-an-effect-tag-and-a-queue", drop_effect_tags), "W02")
expect_failure("a reference that does not match effectTags fails W06",
               edit("W06-the-write-comes-before-the-removal", drop_effect_tags), "W06")
W01 = read(CORPUS, "W01-a-hit-puts-out-the-fire")
W01["world"]["effects"][1]["removeEffectsWithTags"] = ["state.debuff"]
check("the format schema refuses a removeEffectsWithTags entry that is not a tag",
      bool(list(format_validator.iter_errors(W01))))

print("== Expiration effects (9.2), series F ==")
F = sorted(s["id"][:3] for s in by_series["F"])
check("series F has the seven scenarios F01 to F07", F == [f"F{n:02}" for n in range(1, 8)], f"got {F}")


def drop_expiration(scenario):
    for effect in scenario["world"]["effects"]:
        effect.pop("expirationEffects", None)


expect_failure("a reference that ignores expirationEffects fails F01",
               edit("F01-immune-after-the-stun", drop_expiration), "F01")
expect_failure("an expirationEffects name that is not an effect of the world is refused",
               edit("F02-expiry-only",
                    lambda s: s["world"]["effects"][0].update({"expirationEffects": ["Nothing"]})),
               "unknown effect 'Nothing'")
expect_engine_failure("an expirationEffects name that is not an effect of the world is refused "
                      "in the engine corpus too",
                      "E124-an-expiry-applies-with-the-instigator-it-carries-or-with-none",
                      lambda s: s["world"]["effects"][0].update({"expirationEffects": ["Nothing"]}),
                      "expirationEffects names unknown effect 'Nothing'")
S77 = "S77-an-advance-lists-the-expiration-effects-and-applies-none"
failures = with_results(lambda r: observed(r, S77, "missed")["expirations"].clear())
check("an advance that lists no expiration fails S77",
      len(failures) == 1 and S77 in failures[0] and "expirations" in failures[0], f"got {failures!r}")
failures = with_results(lambda r: observed(r, S77, "missed")["expirations"][0].update({"at": 4}))
check("an expiration listed at the scenario time, not the gap's, fails S77",
      len(failures) == 1 and "at is 4" in failures[0], f"got {failures!r}")
check("the advance pass skips a world with expirationEffects, by its own reason",
      R.advance_plan(read(CORPUS, "F04-execution-expiry-then-application"))
      == ([], {}, R.SKIP_EXPIRATION))
F01 = read(CORPUS, "F01-immune-after-the-stun")
F01["world"]["effects"][1]["durationPolicy"] = "Infinite"
F01["world"]["effects"][1].pop("duration")
F01["world"]["effects"][1]["expirationEffects"] = ["Stun"]
check("the format schema refuses expirationEffects on an effect that is not HasDuration",
      bool(list(format_validator.iter_errors(F01))))
missed = read(CORPUS, S77)
check_of(missed, "missed")["report"] = True
del check_of(missed, "missed")["list"]
check("the format schema refuses `expirations` with `report`",
      bool(list(format_validator.iter_errors(missed))))

print(f"\n{PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
