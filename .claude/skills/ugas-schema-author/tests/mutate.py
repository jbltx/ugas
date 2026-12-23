#!/usr/bin/env python3
"""Mutation harness for `test_simulate.py`.

The test suite is validated by mutation, not by counting checks: a passing suite
proves nothing on its own, because an assertion can pass for the wrong reason.
This applies one behaviour-changing edit to a COPY of `scripts/simulate.py` at a
time, runs a copy of the suite against it, and reports whether any case noticed.

The real `scripts/simulate.py` is never written. Each mutant lives in its own
temporary directory laid out like the skill (`scripts/simulate.py`,
`tests/test_simulate.py`), so an interrupted run — Ctrl-C, a CI timeout, a kill —
cannot leave a mutated simulator behind, and mutants can run concurrently.

Run it from anywhere:

    python .claude/skills/ugas-schema-author/tests/mutate.py
    python .claude/skills/ugas-schema-author/tests/mutate.py --list
    python .claude/skills/ugas-schema-author/tests/mutate.py --only R7 M1

Exits 0 when every mutation is either CAUGHT or a documented EQUIVALENT, 1 if any
mutation SURVIVED undocumented or any anchor went stale.

## Two guards, both of which caught real misreadings while this was written

1. **The diff gate.** If a mutation's anchor text is not found, the file is
   unchanged and the suite passes — which reads exactly like "the mutation was not
   detected". Every mutation is therefore verified to have changed the text, and to
   have been written to the copy the suite imports, and reports BROKEN rather than
   a result otherwise. A stale anchor is a failure of this harness, not evidence
   about the suite.

2. **Crash detection.** Python exits 1 on an uncaught exception — the same code the
   suite uses for "some cases failed". A mutation that crashes the suite mid-run
   prints no FAIL line, so exit status alone makes it look like a survivor. The
   summary line the suite prints only on a complete run is the real signal.

## EQUIVALENT mutations

Some mutations survive and are *supposed* to: they change the code without
changing its behaviour, and the reason is recorded next to each. They are listed
so that a future change making one of them observable shows up as a surprise
rather than as a new mystery.
"""
from __future__ import annotations

import argparse
import os
import shutil
import signal
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE.parent / "scripts" / "simulate.py"
TESTS = HERE / "test_simulate.py"
# Prefer the repo's venv when present; the suite needs PyYAML.
VENV = HERE.parents[3] / ".venv" / "bin" / "python"
PYTHON = str(VENV) if VENV.exists() else sys.executable

CAUGHT, SURVIVED, EQUIVALENT, BROKEN = "CAUGHT", "SURVIVED", "EQUIVALENT", "BROKEN"

# (id, description, [(anchor, replacement), ...], expected)
#
# `expected` is CAUGHT for a real defect the suite must notice, or EQUIVALENT for a
# behaviour-preserving edit with the reason in the description.
MUTATIONS: list[tuple] = [
    # ---------------------------------------------------------------- Instant Multiply
    ("M1", "old meaning: Instant Multiply scales by 1 + magnitude",
     [("state.base_value *= mod.value", "state.base_value *= 1.0 + mod.value")],
     CAUGHT),
    ("M2", "Instant Multiply mirrored around 1",
     [("state.base_value *= mod.value", "state.base_value *= 2.0 - mod.value")],
     CAUGHT),
    ("M3", "channel grouping applied to the Instant base write (durational semantics)",
     [("    written: List[str] = []\n    for mod in modifiers:",
       "    written: List[str] = []\n"
       "    _ch = {}\n"
       "    for _m in modifiers:\n"
       "        if _m.operation == 'Multiply':\n"
       "            _ch.setdefault((_m.attribute, _m.channel), []).append(_m)\n"
       "    _skip = set()\n"
       "    for _ms in _ch.values():\n"
       "        if len(_ms) > 1:\n"
       "            _ms[0].value = sum(_m.value for _m in _ms)\n"
       "            for _m in _ms[1:]:\n"
       "                _skip.add(id(_m))\n"
       "    modifiers = [_m for _m in modifiers if id(_m) not in _skip]\n"
       "    for mod in modifiers:")],
     CAUGHT),
    ("M4", "Instant Multiply skipped entirely",
     [('        elif mod.operation == "Multiply":',
       '        elif mod.operation == "Multiply" and False:')],
     CAUGHT),
    ("M5", "Instant Multiply treated as Add",
     [("state.base_value *= mod.value", "state.base_value += mod.value")],
     CAUGHT),
    ("M6a", "authored order broken: every Add applied first",
     [("    written: List[str] = []\n    for mod in modifiers:",
       "    written: List[str] = []\n"
       "    modifiers = sorted(modifiers, key=lambda m: m.operation != 'Add')\n"
       "    for mod in modifiers:")],
     CAUGHT),
    ("M6b", "authored order broken: every Multiply applied first",
     [("    written: List[str] = []\n    for mod in modifiers:",
       "    written: List[str] = []\n"
       "    modifiers = sorted(modifiers, key=lambda m: m.operation != 'Multiply')\n"
       "    for mod in modifiers:")],
     CAUGHT),
    ("M7", "Multiply-only targets omitted from `written`, so the base clamp is skipped",
     [("        if mod.attribute not in written:\n            written.append(mod.attribute)",
       '        if mod.attribute not in written and mod.operation != "Multiply":\n'
       "            written.append(mod.attribute)")],
     CAUGHT),
    ("M8", "channel grouping removed from the Current-Value pipeline (the inverse)",
     [('key = channel if channel is not None else ("<singleton>", i)',
       'key = ("<singleton>", i)')],
     CAUGHT),
    ("M9", "a channel adds the factors, not the bonuses",
     [("+ (factor - 1.0)", "+ factor")],
     CAUGHT),

    # ------------------------------------------------- the other operations (§5.2/§5.3)
    ("R1", "periodic Multiply routed through the base, so it compounds per tick",
     [('    base_writes = [m for m in modifiers if m.operation != "Multiply"]',
       "    base_writes = list(modifiers)")],
     CAUGHT),
    ("R2", "periodic Multiply never registered as a Current-Value modifier",
     [('                [m for m in effect.modifiers if m.operation == "Multiply"],',
       "                [],")],
     CAUGHT),
    ("R3", "Instant Override treated as Add",
     [('        elif mod.operation == "Override":\n            state.base_value = mod.value',
       '        elif mod.operation == "Override":\n            state.base_value += mod.value')],
     CAUGHT),
    ("R4", "Instant AddPost subtracts",
     [('        elif mod.operation == "AddPost":\n            state.base_value += mod.value',
       '        elif mod.operation == "AddPost":\n            state.base_value -= mod.value')],
     CAUGHT),
    ("R5", "AddPost dropped from the pipeline (step 5)",
     [("    result += sum(magnitude for _owner, magnitude in state.add_post_modifiers)",
       "    pass")],
     CAUGHT),
    ("R6", "Override tie-break reversed: earliest wins instead of latest (§5.3 LIFO)",
     [("            if winner is None or entry[2] >= winner[2]:",
       "            if winner is None or entry[2] > winner[2]:")],
     CAUGHT),
    ("O2", "Override priority ignored: the last applied always wins",
     [("            if winner is None or entry[2] >= winner[2]:",
       "            if True:")],
     CAUGHT),
    ("O3", "Override priority inverted: the lowest wins",
     [("            if winner is None or entry[2] >= winner[2]:",
       "            if winner is None or entry[2] <= winner[2]:")],
     CAUGHT),
    ("O4", "an effect's priority is not carried onto its Override entries",
     [("            state.override_entries.append((owner_id, mod.value, priority))",
       "            state.override_entries.append((owner_id, mod.value, 0))")],
     CAUGHT),

    # ------------------------------------------------------- clamping semantics (§5.3/§5.4)
    ("A1", "bound resolved against the UNCLAMPED Current Value (pre-#106 behaviour)",
     [("            memo[node] = value\n            # Keeps `grey`",
       "            memo[node] = compute_unclamped(attributes[node])\n            # Keeps `grey`")],
     CAUGHT),
    ("A2", "min/max precedence inverted, so max wins when min > max",
     [("    if max_v is not None:\n        value = min(value, max_v)\n"
       "    if min_v is not None:\n        value = max(value, min_v)",
       "    if min_v is not None:\n        value = max(value, min_v)\n"
       "    if max_v is not None:\n        value = min(value, max_v)")],
     CAUGHT),
    ("A3", "min bound dropped during resolution",
     [("                min_v = bound_from_resolved(rule.min_val, memo)", "                min_v = None")],
     CAUGHT),
    ("A4", "display memo hoisted to whole-simulation lifetime, so reads go stale",
     [("        memo: Dict[str, float] = {}\n        for name in attr_names:",
       "        memo = globals().setdefault('_PERSIST', {})\n        for name in attr_names:")],
     CAUGHT),
    ("A5", "the deep unvalidated-reference guard removed (bare KeyError escapes)",
     [("        if node not in attributes:\n            raise ConfigError(",
       "        if False:\n            raise ConfigError(")],
     CAUGHT),

    # ------------------------------------------------------------- graph walks (#107)
    ("P1", "parse-time DFS treats black as grey, rejecting a legal diamond",
     [("            if state is True:\n                continue",
       "            if state is True:\n                pass")],
     CAUGHT),
    ("P2", "parse-time DFS keeps no black set, so it enumerates paths not nodes",
     [("            if leaving:\n                colour[name] = True\n                path.pop()",
       "            if leaving:\n                colour.pop(name, None)\n                path.pop()")],
     CAUGHT),
    ("C1", "batch ordering uses direct references instead of transitive ones",
     [("reach = {n: transitive_references(n, clamp_rules) for n in remaining}",
       "reach = {n: set(bound_references(clamp_rules[n])) if n in clamp_rules "
       "else set() for n in remaining}")],
     CAUGHT),

    # ------------------------------------------------------------ config validation
    ("K1", "effect unknown-key check removed",
     [("        unknown, shown = unknown_keys(edef, EFFECT_KEYS)\n        if unknown:",
       "        unknown, shown = unknown_keys(edef, EFFECT_KEYS)\n        if False:")],
     CAUGHT),
    ("K2", "modifier unknown-key check removed",
     [("            unknown, shown = unknown_keys(mdef, MODIFIER_KEYS)\n            if unknown:",
       "            unknown, shown = unknown_keys(mdef, MODIFIER_KEYS)\n            if False:")],
     CAUGHT),
    ("K3", "top-level unknown-key check removed",
     [("    unknown, shown = unknown_keys(config, TOP_LEVEL_KEYS)\n    if unknown:",
       "    unknown, shown = unknown_keys(config, TOP_LEVEL_KEYS)\n    if False:")],
     CAUGHT),
    ("K4", "simulation-block unknown-key check removed",
     [("    unknown, shown = unknown_keys(sim_def, SIMULATION_KEYS)\n    if unknown:",
       "    unknown, shown = unknown_keys(sim_def, SIMULATION_KEYS)\n    if False:")],
     CAUGHT),
    ("K5", "the casing hint fires unconditionally",
     [("    hits = [k for k in unknown if canon(k) in wanted]\n    if not hits:\n        return None",
       "    hits = [k for k in unknown if canon(k) in wanted] or list(unknown)\n"
       "    if not hits:\n        return None")],
     CAUGHT),
    ("K6", "canon() lowercases without stripping underscores, so PascalCase never matches",
     [('    return key.lower().replace("_", "") if isinstance(key, str) else None',
       "    return key.lower() if isinstance(key, str) else None")],
     CAUGHT),
    ("K7", "canon() does not guard non-string YAML keys",
     [('    return key.lower().replace("_", "") if isinstance(key, str) else None',
       '    return key.lower().replace("_", "")')],
     CAUGHT),
    ("K8", "unknown_keys sorts raw keys, which cannot order mixed types",
     [("    unknown = sorted((k for k in mapping if k not in known), key=repr)",
       "    unknown = sorted(k for k in mapping if k not in known)")],
     CAUGHT),
    ("K9", "unknown_keys double-reprs, printing an int key 1 as '1'",
     [('    return unknown, ", ".join(repr(k) for k in unknown)',
       '    return unknown, f"{[repr(k) for k in unknown]}"')],
     CAUGHT),
    ("K10", "spec-only-field hint removed",
     [("                if any(canon(k) in SPEC_ONLY_EFFECT_KEYS for k in unknown)",
       "                if False")],
     CAUGHT),
    ("K11", "Magnitude-rename hint removed",
     [('                    if any(canon(k) == "magnitude" for k in unknown)',
       "                    if False")],
     CAUGHT),
    ("K12", "a YAML bool accepted as an attribute's initial value (float(True) is 1.0)",
     [("        if isinstance(base_val, bool) or not isinstance(base_val, (int, float)):",
       "        if not isinstance(base_val, (int, float)):")],
     CAUGHT),
    ("K13", "`effects` list-shape check removed",
     [("    if not isinstance(effect_defs, list):", "    if False:")], CAUGHT),
    ("K14", "effect mapping-shape check removed",
     [("        if not isinstance(edef, dict):", "        if False:")], CAUGHT),
    ("K15", "`modifiers` list-shape check removed",
     [("        if not isinstance(mod_defs, list):", "        if False:")], CAUGHT),
    ("K16", "config mapping-shape check removed",
     [("    if not isinstance(config, dict):", "    if False:")], CAUGHT),
    ("K17", "simulation number check removed",
     [("            if isinstance(value, bool) or not isinstance(value, (int, float)):",
       "            if False:")],
     CAUGHT),
    ("K18", "parse_simulation not called from simulate(), so importers skip validation",
     [('    parse_simulation(config.get("simulation", {}))', "    pass")], CAUGHT),
    ("R7", "a present-but-null `attributes:` accepted as {} again (crashed the CLI)",
     [('    attr_defs = config.get("attributes", {})\n    if not isinstance(attr_defs, dict):',
       '    attr_defs = config.get("attributes", {}) or {}\n'
       "    if not isinstance(attr_defs, dict):")],
     CAUGHT),
    ("R8", "timestep positivity check removed (ZeroDivisionError returns)",
     [('    if "timestep" in sim_def and sim_def["timestep"] <= 0:', "    if False:")],
     CAUGHT),
    ("R9", "missing-name check back before the unknown-key check, bypassing the hint",
     [('        label = repr(edef["name"]) if "name" in edef else f"#{index}"',
       '        label = repr(edef["name"]) if "name" in edef else f"#{index}"\n'
       '        if "name" not in edef:\n'
       "            raise ConfigError(f\"effect #{index}: missing required 'name'\")")],
     CAUGHT),

    # ------------------------------------------------------- event schedule and order
    ("T1", "tick n at an accumulated sum of periods instead of start + n x period",
     [("        time = inst.start + n * period\n",
       "        time = inst.start\n"
       "        for _ in range(n):\n"
       "            time += period\n")],
     CAUGHT),
    ("T2", "expiries before executions: the tick due at expiry is lost",
     [("PHASE_APPLY, PHASE_TICK, PHASE_EXPIRE = 0, 1, 2",
       "PHASE_APPLY, PHASE_TICK, PHASE_EXPIRE = 0, 2, 1")],
     CAUGHT),
    ("T3", "executions before applications at one instant",
     [("PHASE_APPLY, PHASE_TICK, PHASE_EXPIRE = 0, 1, 2",
       "PHASE_APPLY, PHASE_TICK, PHASE_EXPIRE = 1, 0, 2")],
     CAUGHT),
    ("T4", "executions ordered by config index instead of application order",
     [("        self._push(time, PHASE_TICK, inst.uid, n, inst)",
       "        self._push(time, PHASE_TICK, inst.definition.instance_id, n, inst)")],
     CAUGHT),
    ("T5", "expiries at one instant in reverse application order",
     [("            self._push(inst.expire_at, PHASE_EXPIRE, inst.uid, 0, inst)",
       "            self._push(inst.expire_at, PHASE_EXPIRE, -inst.uid, 0, inst)")],
     CAUGHT),
    ("T6", "events ordered by raw float time, so 3 x 0.3 sorts before 0.9",
     [("self._heap, (qtime(time), phase, order, n, self._pushed, time, payload)",
       "self._heap, (time, phase, order, n, self._pushed, time, payload)")],
     CAUGHT),
    ("T7", "an execution due at expiry is not snapped onto the expiry instant",
     [("        if inst.expire_at is not None and same_instant(time, inst.expire_at):",
       "        if False:")],
     CAUGHT),
    ("T8", "same-instant applications in reverse list order",
     [("self._push(effect.apply_at, PHASE_APPLY, effect.instance_id, 0, effect)",
       "self._push(effect.apply_at, PHASE_APPLY, -effect.instance_id, 0, effect)")],
     CAUGHT),
    ("T9", "a row excludes the events landing exactly on its instant",
     [("        while self._heap and at_or_before(self._heap[0][0], t):",
       "        while self._heap and self._heap[0][0] < t:")],
     CAUGHT),
    ("T10", "every periodic effect executes on application",
     [("            if effect.execute_on_application:\n                self._execute(inst, now)",
       "            if True:\n                self._execute(inst, now)")],
     CAUGHT),
    ("T11", "executions keep running after the instance expired",
     [("        if not inst.active:\n            return\n        self._execute(inst, now)",
       "        self._execute(inst, now)")],
     CAUGHT),
    ("T12", "the no-progress guard removed (a tiny period spins forever)",
     [("        if qtime(time) <= qtime(inst.start + (n - 1) * period):",
       "        if False:")],
     CAUGHT),
    ("T13", "event budget off by one",
     [("            if self._processed > MAX_EVENTS:", "            if self._processed >= MAX_EVENTS:")],
     CAUGHT),
    ("T14", "row budget off by one",
     [("    if total_steps > MAX_ROWS:", "    if total_steps >= MAX_ROWS:")],
     CAUGHT),
    ("T15", "a non-periodic durational effect never expires",
     [('                if effect.duration_policy == "HasDuration" else None',
       '                if effect.duration_policy == "HasDuration" and effect.period else None')],
     CAUGHT),

    ("T16", "every instance's modifiers share one owner, so one expiry removes all",
     [("                inst.uid, effect.modifiers, self.attributes, effect.priority",
       "                0, effect.modifiers, self.attributes, effect.priority")],
     CAUGHT),
    ("T17", "expiry removes another instance's modifiers",
     [("        remove_duration_modifiers(inst.uid, self.attributes)",
       "        remove_duration_modifiers(0, self.attributes)")],
     CAUGHT),
    ("T18", "an Infinite effect is given an end time",
     [('                if effect.duration_policy == "HasDuration" else None',
       '                if effect.duration_policy != "Instant" else None')],
     CAUGHT),

    # --------------------------------------------------------- base re-clamp (§5.4)
    ("B1", "no clamp before a base write: a hit on an over-cap Base is invisible",
     [("    clamp_base_values(targets, attributes, clamp_rules)\n    written = apply(",
       "    written = apply(")],
     CAUGHT),
    ("B2", "the leading clamp touches EVERY attribute, not only the written ones",
     [("    clamp_base_values(targets, attributes, clamp_rules)\n    written = apply(",
       "    clamp_base_values(list(attributes), attributes, clamp_rules)\n    written = apply(")],
     CAUGHT),
    ("B3", "no clamp after a base write",
     [("    clamp_base_values(written, attributes, clamp_rules)\n    return written",
       "    return written")],
     CAUGHT),
    ("B4", "a periodic execution re-clamps the Base its Multiply only modifies",
     [('        if periodic and mod.operation == "Multiply":\n            continue',
       '        if False:\n            continue')],
     CAUGHT),
    ("B5", "an Instant application skips the Multiply write (routed as periodic)",
     [("            write_base_values(effect.modifiers, self.attributes, self.clamp_rules)",
       "            write_base_values(effect.modifiers, self.attributes, self.clamp_rules, True)")],
     CAUGHT),

    # ------------------------------------------------------------ execution policies
    ("G1", "RunInMerge: a shorter re-application shortens the instance",
     [("                    if new_end > inst.expire_at:", "                    if True:")],
     CAUGHT),
    ("G2", "RunInMerge: durations are summed instead of taking the later end",
     [("                    new_end = now + effect.duration",
       "                    new_end = inst.expire_at + effect.duration")],
     CAUGHT),
    ("G3", "RunInMerge ignored: every application is a separate instance",
     [('        if effect.execution_policy == "RunInMerge" and running:',
       '        if effect.execution_policy == "RunInMerge" and running and False:')],
     CAUGHT),
    ("G4", "a superseded expiry still removes the merged instance",
     [("            or not same_instant(now, inst.expire_at)\n", "")],
     CAUGHT),
    ("G5", "RunInMerge re-executes on application",
     [('            self._emit(now, "merge", effect.name)',
       '            if effect.execute_on_application:\n'
       '                self._execute(inst, now)\n'
       '            self._emit(now, "merge", effect.name)')],
     CAUGHT),
    ("G6", "RunInMerge resets the period timer",
     [('            self._emit(now, "merge", effect.name)',
       '            if effect.period is not None:\n'
       '                inst.start = now\n'
       '                self._push_tick(inst, 1)\n'
       '            self._emit(now, "merge", effect.name)')],
     CAUGHT),
    ("G7", "merging an Infinite application into a timed instance keeps the old end",
     [('                if effect.duration_policy == "Infinite":\n                    inst.expire_at = None',
       '                if False:\n                    inst.expire_at = None')],
     CAUGHT),
    ("G8", "merging into an Infinite instance gives it an end",
     [("            if inst.expire_at is not None:\n                if effect.duration_policy",
       "            if True:\n                if effect.duration_policy")],
     CAUGHT),
    ("G9", "RunInMerge grants the tags again on every application",
     [('            self._emit(now, "merge", effect.name)',
       '            for tag in effect.granted_tags:\n'
       '                self.tag_counts[tag] = self.tag_counts.get(tag, 0) + 1\n'
       '            self._emit(now, "merge", effect.name)')],
     CAUGHT),
    ("G10", "the instance key ignores the effect name (everything merges)",
     [("        running = [i for i in self.instances if i.definition.name == effect.name]",
       "        running = list(self.instances)")],
     CAUGHT),
    ("C2", "max_instances admits one too many",
     [("            and len(running) + len(queue) >= effect.max_instances",
       "            and len(running) + len(queue) > effect.max_instances")],
     CAUGHT),
    ("C3", "max_instances ignores queued RunInSequence applications",
     [("            and len(running) + len(queue) >= effect.max_instances",
       "            and len(running) >= effect.max_instances")],
     CAUGHT),
    ("C4", "a rejected application is queued anyway",
     [('            self._emit(now, "rejected", effect.name)\n            return',
       '            self._emit(now, "rejected", effect.name)\n            queue.append(effect)\n            return')],
     CAUGHT),
    ("Q1", "RunInSequence ignored: instances run in parallel",
     [('        if effect.execution_policy == "RunInSequence" and running:',
       '        if effect.execution_policy == "RunInSequence" and running and False:')],
     CAUGHT),
    ("Q2", "RunInSequence queue is LIFO",
     [("            self._start(queue.pop(0), end_time)",
       "            self._start(queue.pop(), end_time)")],
     CAUGHT),
    ("Q3", "the queue is never drained",
     [("        queue = self.queues.get(name)\n        if queue:",
       "        queue = self.queues.get(name)\n        if False:")],
     CAUGHT),

    # --------------------------------------------------------------------------- tags
    ("X1", "tags are never released",
     [("            remaining = self.tag_counts[tag] - 1", "            remaining = self.tag_counts[tag]")],
     CAUGHT),
    ("X2", "a released tag stays present with count 0",
     [("            else:\n                del self.tag_counts[tag]",
       "            else:\n                self.tag_counts[tag] = 0")],
     CAUGHT),
    ("X3", "tags are a set, not a reference count",
     [("            self.tag_counts[tag] = self.tag_counts.get(tag, 0) + 1",
       "            self.tag_counts[tag] = 1")],
     CAUGHT),
    ("X4", "snapshots alias the live tag table",
     [("            event.tags = dict(self.tag_counts)", "            event.tags = self.tag_counts")],
     CAUGHT),

    # ------------------------------------------------- required fields, finite numbers
    ("V1", "duration_policy defaults to Instant again",
     [('        if "duration_policy" not in edef:\n            raise ConfigError(',
       '        edef = dict({"duration_policy": "Instant"}, **edef)\n'
       '        if False:\n            raise ConfigError(')],
     CAUGHT),
    ("V2", "HasDuration with no duration defaults to 0 again",
     [('        if policy == "HasDuration" and "duration" not in edef:', "        if False:")],
     CAUGHT),
    ("V3", "finite_number lets NaN and infinity through",
     [("    return as_float if math.isfinite(as_float) else None", "    return as_float")],
     CAUGHT),
    ("V4", "finite_number does not guard an integer too large for a float",
     [("    try:\n        as_float = float(value)\n    except OverflowError:\n        return None",
       "    as_float = float(value)")],
     CAUGHT),
    ("V5", "non-boolean execute_on_application accepted",
     [("        if not isinstance(execute_on_application, bool):", "        if False:")],
     CAUGHT),
    ("V6", "clamp bound finiteness check removed",
     [("            if not isinstance(ref, str) and finite_number(ref) is None:", "            if False:")],
     CAUGHT),
    ("V7", "attribute initial-value finiteness check removed",
     [("        if finite_number(base_val) is None:", "        if False:")],
     CAUGHT),
    ("V8", "simulation-block finiteness check removed",
     [("            if finite_number(value) is None:", "            if False:")],
     CAUGHT),
    ("V9", "effect-field finiteness check removed",
     [("    finite = finite_number(value)\n    if finite is None:\n        raise ConfigError(\n"
       "            f\"effect {effect_name!r}: {label} must be finite",
       "    finite = float(value)\n    if False:\n        raise ConfigError(\n"
       "            f\"effect {effect_name!r}: {label} must be finite")],
     CAUGHT),
    ("V10", "simulate() does not validate its timestep argument",
     [('    timestep = check_run_parameter("timestep", timestep, minimum_exclusive=True)\n', "")],
     CAUGHT),
    ("V11", "simulate() does not validate its duration argument",
     [('    duration = check_run_parameter("duration", duration, minimum_exclusive=False)\n'
       '    timestep = check_run_parameter(', '    timestep = check_run_parameter(')],
     CAUGHT),
    ("V12", "run_trace() does not validate its duration argument",
     [('    duration = check_run_parameter("duration", duration, minimum_exclusive=False)\n'
       '    engine = Engine(config)\n    initial_attributes', '    engine = Engine(config)\n    initial_attributes')],
     CAUGHT),
    ("V13", "a zero duration/timestep bound is exclusive for both",
     [("    if minimum_exclusive and finite <= 0:", "    if finite <= 0:")],
     CAUGHT),
    ("V14", "negative duration accepted",
     [('    if finite < 0:\n        raise ConfigError(f"{label} must be >= 0',
       '    if False:\n        raise ConfigError(f"{label} must be >= 0')],
     CAUGHT),
    ("V15", "granted_tags allowed on an Instant effect",
     [('        if policy == "Instant" and granted_tags:', "        if False:")],
     CAUGHT),
    ("V16", "granted_tags shape check removed",
     [("        if not isinstance(granted_tags, list) or not all(\n"
       "            isinstance(tag, str) and tag for tag in granted_tags\n        ):",
       "        if False:")],
     CAUGHT),
    ("V17", "granted_tags accepts an empty tag name",
     [("            isinstance(tag, str) and tag for tag in granted_tags",
       "            isinstance(tag, str) for tag in granted_tags")],
     CAUGHT),
    ("V18", "max_instances accepts 0 and negatives",
     [("            or max_instances < 1\n", "")],
     CAUGHT),
    ("V19", "max_instances accepts a bool",
     [("            isinstance(max_instances, bool)\n            or not isinstance(max_instances, int)",
       "            not isinstance(max_instances, int)")],
     CAUGHT),
    ("V20", "max_instances accepts a non-integer",
     [("            or not isinstance(max_instances, int)\n", "")],
     CAUGHT),
    ("V21", "execution_policy not validated",
     [("        if execution_policy not in VALID_EXECUTION_POLICIES:", "        if False:")],
     CAUGHT),

    # ---------------------------------------------------------------------------- CLI
    ("L1", "an unreadable config file is a traceback again",
     [("    except OSError as exc:\n        print(f\"error: cannot read config",
       "    except ZeroDivisionError as exc:\n        print(f\"error: cannot read config")],
     CAUGHT),
    ("L2", "malformed YAML is a traceback again",
     [("    except (yaml.YAMLError, UnicodeDecodeError, RecursionError) as exc:",
       "    except ZeroDivisionError as exc:")],
     CAUGHT),
    ("L3", "an unwritable --output is a traceback again",
     [("        except OSError as exc:\n            print(f\"error: cannot write",
       "        except ZeroDivisionError as exc:\n            print(f\"error: cannot write")],
     CAUGHT),
    ("L4", "--timestep is not checked for NaN",
     [('        check_run_parameter("--timestep", timestep, minimum_exclusive=True)\n', "")],
     CAUGHT),
    ("L5", "--duration is not checked for NaN",
     [('        check_run_parameter("--duration", duration, minimum_exclusive=False)\n', "")],
     CAUGHT),
    ("L6", "a YAML error message spans several lines",
     [('        reason = " ".join(str(exc).split())', "        reason = str(exc)")],
     CAUGHT),

    # ------------------------------------------------------------------- EQUIVALENT
    # ------------------------------------------------ application tag tests (§9.1)
    ("AT1", "ApplicationRequiredTags needs ANY tag instead of ALL",
     [("        if not all(\n            matches_tag(self.tag_counts, tag)\n"
       "            for tag in effect.application_required_tags",
       "        if effect.application_required_tags and not any(\n"
       "            matches_tag(self.tag_counts, tag)\n"
       "            for tag in effect.application_required_tags")],
     CAUGHT),
    ("AT2", "ApplicationBlockedTags is ignored",
     [("            for tag in effect.application_blocked_tags\n        ):",
       "            for tag in ()\n        ):")],
     CAUGHT),
    ("AT3", "ApplicationRequiredTags is ignored",
     [("            for tag in effect.application_required_tags\n        ) or any(",
       "            for tag in ()\n        ) or any(")],
     CAUGHT),
    ("AT4", "tag tests match the exact tag only (MatchesTagExact, not MatchesTag)",
     [("    return any(held == tag or held.startswith(prefix) for held in tag_counts)",
       "    return any(held == tag for held in tag_counts)")],
     CAUGHT),
    ("AT5", "tag tests match any string prefix, not whole segments",
     [('    prefix = tag + "."', '    prefix = tag')],
     CAUGHT),
    ("AT6", "tag tests match ancestors of the held tag's descendants the wrong way round",
     [("    return any(held == tag or held.startswith(prefix) for held in tag_counts)",
       '    return any(held == tag or tag.startswith(held + ".") for held in tag_counts)')],
     CAUGHT),
    ("AT7", "tag tests run after the Instant branch, so an Instant is never blocked",
     [('            self._emit(now, "rejected", effect.name)\n            return\n\n'
       '        if effect.duration_policy == "Instant":',
       '            if effect.duration_policy != "Instant":\n'
       '                self._emit(now, "rejected", effect.name)\n                return\n\n'
       '        if effect.duration_policy == "Instant":')],
     CAUGHT),

    # ------------------------------------------------------------ explicit removal
    ("RM1", "remove_at is never scheduled",
     [("            if effect.remove_at is not None:\n                self._push(",
       "            if False:\n                self._push(")],
     CAUGHT),
    ("RM2", "a removal runs after the executions due at that instant",
     [("PHASE_REMOVE = 0.5", "PHASE_REMOVE = 1.5")],
     CAUGHT),
    ("RM3", "a removal does not start the next RunInSequence instance",
     [('                self._end(handle, now, now, "remove")',
       '                handle.active = False\n'
       '                self.instances.remove(handle)\n'
       '                remove_duration_modifiers(handle.uid, self.attributes)\n'
       '                self._emit(now, "remove", effect.name)')],
     CAUGHT),
    ("RM4", "a removal is reported as an expiry",
     [('        self._emit(now, kind, name)', '        self._emit(now, "expire", name)')],
     CAUGHT),
    ("RM5", "removing a queued application leaves it in the queue",
     [("                    del queue[position]\n", "")],
     CAUGHT),
    ("RM6", "a merged application gets no handle, so its removal does nothing",
     [("            self._handles[effect.instance_id] = inst\n"
       '            self._emit(now, "merge", effect.name)',
       '            self._emit(now, "merge", effect.name)')],
     CAUGHT),
    ("RM7", "a queued application keeps the queue-entry handle after it starts",
     [("        self.instances.append(inst)\n"
       "        self._handles[effect.instance_id] = inst\n",
       "        self.instances.append(inst)\n"
       "        self._handles.setdefault(effect.instance_id, inst)\n")],
     CAUGHT),
    ("RM8", "remove_at before apply_at is accepted",
     [("            if remove_at < apply_at:", "            if False:")],
     CAUGHT),
    ("RM9", "remove_at on an Instant effect is accepted",
     [('        if remove_at is not None:\n            if policy == "Instant":',
       '        if remove_at is not None:\n            if False:')],
     CAUGHT),

    # ------------------------------------------------------- Trace.after_application
    ("W1", "events are not tagged with their application",
     [("                    event.application = payload.instance_id",
       "                    event.application = None")],
     CAUGHT),
    ("W2", "after_application returns the application's first event, not its last",
     [("            if event.application == index:\n                last = event",
       "            if event.application == index and last is None:\n"
       "                last = event")],
     CAUGHT),

    ("E1", "memo shared across the whole clamp_base_values batch. Equivalent because "
           "dependency ordering puts every reader of a batch member after its write, "
           "so no stale value is ever read. Scoped per iteration anyway, so that "
           "correctness does not depend on another function's invariant.",
     [("    for attr_name in ordered:\n        rule = clamp_rules.get(attr_name)",
       "    _batch = {}\n    for attr_name in ordered:\n        rule = clamp_rules.get(attr_name)"),
      ("        memo: Dict[str, float] = {}\n        min_v = resolve_clamp_value",
       "        memo = _batch\n        min_v = resolve_clamp_value")],
     EQUIVALENT),
    ("E2", "topological tiebreak changed from authored-earliest to LIFO. Equivalent "
           "because ready attributes are pairwise non-reaching, so clamping them in "
           "any order commutes. The heap preserves pick-identity with the scan it "
           "replaced, which is what makes that rewrite provably behaviour-preserving.",
     [("        name = remaining[heapq.heappop(ready)]", "        name = remaining[ready.pop()]"),
      ("                heapq.heappush(ready, index_of[dep])", "                ready.append(index_of[dep])")],
     EQUIVALENT),
    ("E3", "`grey.discard` removed. Equivalent because a resolved node is in `memo` "
           "and the ENTER branch tests `memo` before `grey`, so it never reaches the "
           "grey check. Kept to hold grey == on_path if that order ever changes.",
     [("            memo[node] = value\n            # Keeps `grey`", "            memo[node] = value\n            # keeps `grey`"),
      ("            grey.discard(node)\n            on_path.pop()", "            on_path.pop()")],
     EQUIVALENT),
]


def run_one(mid: str, description: str, edits: list, expected: str) -> tuple:
    """Run the suite against one mutant. Returns (result, report line)."""
    original = SRC.read_text()
    text = original
    for anchor, replacement in edits:
        if anchor not in text:
            return BROKEN, (
                f"  BROKEN    {mid}: anchor not found — {anchor.splitlines()[0][:70]!r}\n"
                "            (a stale anchor says nothing about the suite; fix it here)"
            )
        text = text.replace(anchor, replacement, 1)
    if text == original:
        return BROKEN, f"  BROKEN    {mid}: edits produced no net change"

    # The mutant and a copy of the suite go in a private directory with the
    # skill's layout; the suite finds `simulate` relative to its own location, so
    # the copy imports the mutant and the real file is never touched.
    with tempfile.TemporaryDirectory(prefix=f"ugas-mutant-{mid}-") as tmp:
        root = Path(tmp)
        (root / "scripts").mkdir()
        (root / "tests").mkdir()
        mutant = root / "scripts" / SRC.name
        mutant.write_text(text)
        suite = root / "tests" / TESTS.name
        shutil.copy(TESTS, suite)
        # Guard 1: prove the suite's copy really differs before trusting a result.
        if mutant.read_text() == original:
            return BROKEN, f"  BROKEN    {mid}: the mutant copy is unchanged"
        try:
            proc = subprocess.run(
                [PYTHON, str(suite)], capture_output=True, text=True, timeout=120,
                env=dict(os.environ, PYTHONDONTWRITEBYTECODE="1"),
            )
        except subprocess.TimeoutExpired:
            return CAUGHT, (
                f"  CAUGHT    {mid}: suite did not finish within 120s ({description})"
            )
    # Guard 2: the summary line is the only proof the suite ran to completion.
    finished = any("passed," in line for line in proc.stdout.splitlines()[-3:])
    if not finished:
        last = (proc.stderr.strip().splitlines() or ["<no stderr>"])[-1]
        return CAUGHT, f"  CAUGHT    {mid}: suite crashed :: {last[:90]}"
    failures = [l.strip() for l in proc.stdout.splitlines()
                if l.strip().startswith("FAIL")]
    if failures:
        return CAUGHT, (
            f"  CAUGHT    {mid}: {len(failures)} failing — {failures[0][5:85]}"
        )
    if expected is EQUIVALENT:
        return EQUIVALENT, f"  EQUIVALENT {mid}: survived as documented"
    return SURVIVED, f"  SURVIVED  {mid}: NOT DETECTED — {description}"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--list", action="store_true", help="list mutations and exit")
    parser.add_argument("--only", nargs="+", metavar="ID", help="run only these ids")
    parser.add_argument("--jobs", type=int, default=os.cpu_count() or 1,
                        help="mutants to run at once (default: CPU count)")
    args = parser.parse_args()

    ids = [m[0] for m in MUTATIONS]
    duplicates = sorted({i for i in ids if ids.count(i) > 1})
    if duplicates:
        print(f"duplicate mutation id(s): {duplicates}", file=sys.stderr)
        return 1

    selected = [m for m in MUTATIONS if not args.only or m[0] in args.only]
    if args.list:
        for mid, description, _edits, expected in selected:
            print(f"  {mid:<5} [{expected}] {description}")
        return 0
    if args.only:
        unknown = set(args.only) - set(ids)
        if unknown:
            print(f"unknown mutation id(s): {sorted(unknown)}", file=sys.stderr)
            return 1

    # Let a `timeout`/CI kill unwind normally, so temporary directories are removed.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))

    # A result means nothing unless the unmutated suite is green to begin with.
    baseline = subprocess.run([PYTHON, str(TESTS)], capture_output=True, text=True)
    if baseline.returncode != 0:
        print("refusing to run: the suite does not pass unmutated", file=sys.stderr)
        print(baseline.stdout[-2000:], file=sys.stderr)
        return 1
    print(f"baseline: {baseline.stdout.strip().splitlines()[-1]}\n")

    tally: dict = {}
    with ThreadPoolExecutor(max_workers=max(1, args.jobs)) as pool:
        # `map` yields in submission order, so the report reads top to bottom.
        for result, line in pool.map(lambda m: run_one(*m), selected):
            print(line, flush=True)
            tally[result] = tally.get(result, 0) + 1

    print(f"\n{tally.get(CAUGHT, 0)} caught, {tally.get(EQUIVALENT, 0)} equivalent, "
          f"{tally.get(SURVIVED, 0)} survived, {tally.get(BROKEN, 0)} broken anchors")
    return 1 if tally.get(SURVIVED) or tally.get(BROKEN) else 0


if __name__ == "__main__":
    sys.exit(main())
