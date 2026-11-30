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
check("G scenarios load a pack; the other series are self-contained",
      all("pack" in s for s in by_series.get("G", []))
      and all("world" in s for s in scenarios if s["series"] != "G"))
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
               unknown(lambda s: s["world"]["effects"][0]["Modifiers"][0]),
               "world/effects/0/Modifiers/0")
expect_failure("an unknown timeline field", unknown(lambda s: s["timeline"][0]), "timeline/0")
expect_failure("an unknown expectation field", unknown(lambda s: s["expect"][0]), "expect/0")
expect_failure("an unknown clamping key",
               edit("B01-static-bounds-on-write",
                    lambda s: s["world"]["attributes"][0]["Clamping"].update({"min": 0})),
               "world/attributes/0/Clamping")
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
                    lambda s: s["world"]["effects"][0].update({"GrantedTags": ["State.Hit"]})),
               "world/effects/0")
expect_failure("a HasDuration effect without a Duration",
               edit("C10-instant-add-writes-base",
                    lambda s: s["world"]["effects"][1].pop("Duration")),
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
expect_failure("a modifier on an attribute the world does not declare",
               edit("C08-override-priority",
                    lambda s: s["world"]["effects"][0]["Modifiers"][0].update({"Attribute": "Speed"})),
               "reference implementation rejects", "unknown attribute 'Speed'")
expect_failure("two effects with one name",
               edit("C08-override-priority",
                    lambda s: s["world"]["effects"][1].update({"Name": "Freeze"})),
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
               "GE_MatchClear", "['Executions']", "cannot model")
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
      [a["Name"] for a in R.pack_world(read(CORPUS, "G03-survival-sprint-drains-stamina"),
                                       GENRES)["attributes"]]
      == ["MaxStamina", "Stamina", "MoveSpeed"],
      str([a["Name"] for a in R.pack_world(read(CORPUS, "G03-survival-sprint-drains-stamina"),
                                           GENRES)["attributes"]]))
rpg = R.pack_world(read(CORPUS, "G10-rpg-weapon-damage"), GENRES)
strength = next(e for e in rpg["effects"] if e["Name"] == "GE_MainStat_Strength")
check("a constant AttributeBased magnitude is evaluated from the pack's numbers",
      strength["Modifiers"] == [{"Attribute": "WeaponDamage", "Operation": "Multiply",
                                 "Magnitude": 0.5, "Channel": "MainStat"}],
      str(strength["Modifiers"]))
check("startup effects come from the controller file, in declared order",
      rpg["startup"] == ["GE_MainStat_Strength", "GE_Weapon_FireSword"]
      and rpg["owned_tags"] == ["State.Alive", "Class.Barbarian"], str(rpg["startup"]))
def edit_pack_file(corpus):
    """A pack edit must change the outcome: the scenario reads the real files."""
    genres = corpus.parent.parent / "genres"
    shutil.copytree(GENRES / "combat", genres / "combat")
    path = genres / "combat" / "entities" / "effect_blocking.yaml"
    text = path.read_text(encoding="utf-8")
    assert "Value: -0.5" in text
    path.write_text(text.replace("Value: -0.5", "Value: -0.25"), encoding="utf-8")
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
code, out, err = cli("--corpus", str(ROOT / "conformance" / "nowhere"))
check("a corpus directory that does not exist exits 1, not 0",
      code == 1 and "does not exist" in out[0] and "Traceback" not in err, f"got {out!r} {err!r}")

print(f"\n{PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
