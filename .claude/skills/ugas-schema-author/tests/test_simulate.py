#!/usr/bin/env python3
"""Regression tests for the simulator: clamping, the modifier pipeline, the event
schedule (tick times, same-instant order, timestep independence), the Base
re-clamp rule, execution policies, tag counts, and input validation.

Standalone by design — no pytest dependency, matching the plain-script style of
`scripts/`. Run it directly:

    python .claude/skills/ugas-schema-author/tests/test_simulate.py

Exits 0 when every case passes, 1 otherwise. Cases are drawn from the bugs found
in issues #99, #100, #101 and #104; each asserts a specific number so a
regression names itself rather than just failing.

TWO TRAPS when adding cases here, both of which produced tests that passed for the
wrong reason during review:

1. **Read-time clamping hides the Base Value.** A displayed value is clamped on
   read, so asserting it tells you nothing about what was written to the base. To
   test a base write, either assert `base_value` directly, or let the bound recover
   afterwards and assert a value that could only follow from a correct base.

2. **Ordering only matters when the referenced attribute's clamped value can
   change.** If a referenced attribute already sits below its own bound, its
   clamped Current Value is identical before and after its base is clamped, so
   every ordering agrees and the case proves nothing. Give it a live modifier, or
   start it above its bound.

3. **A needle that also appears elsewhere in the same message.** `expect_error`
   passes if every needle is a substring, so asserting `"'value'"` against an
   unknown-key error proves nothing — the message already lists `'value'` among the
   expected keys. A needle has to be text only the behaviour under test produces.

The suite is checked by mutation rather than by counting checks: a passing case
proves nothing on its own. `mutate.py` next to this file applies one
behaviour-changing edit to a temporary copy of `scripts/simulate.py` at a time and
reports whether any case noticed — run it after changing either file:

    python .claude/skills/ugas-schema-author/tests/mutate.py

It also records the mutations that survive *because they are behaviour-preserving*,
with the reason for each, so that a change making one observable shows up as a
surprise rather than a mystery. Several natural-looking assertions here were found by
that harness to survive a real defect.
"""
import contextlib
import signal
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import simulate as S

PASS = 0
FAIL = 0

def check(label, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  PASS {label}")
    else:
        FAIL += 1
        print(f"  FAIL {label} {detail}")

def run(cfg, duration=10, timestep=1.0):
    return S.simulate(cfg, duration, timestep)

def col(rows, t, name):
    for r in rows:
        if abs(r["time"] - t) < 1e-9:
            return r[name]
    raise KeyError(t)

@contextlib.contextmanager
def time_limit(seconds, label):
    """Turn a hang into a failure.

    The #107 shapes fail by taking exponential time, and elapsed-time assertions
    cannot catch that: they only run once the call has returned, so a genuine hang
    blocks the suite forever instead of reporting. SIGALRM interrupts it instead.
    Where the signal is unavailable (Windows), this degrades to plain timing — the
    case still checks its numbers, it just cannot bound how long they took.
    """
    if not hasattr(signal, "SIGALRM"):
        yield
        return

    def _fire(_signum, _frame):
        raise TimeoutError(f"{label}: exceeded {seconds}s")

    previous = signal.signal(signal.SIGALRM, _fire)
    signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous)


def expect_within(label, seconds, fn):
    """Run `fn` under a time limit; on timeout fail the case instead of hanging."""
    try:
        with time_limit(seconds, label):
            return fn()
    except TimeoutError as e:
        check(label, False, str(e))
        return None


def expect_error(label, cfg, *needles):
    try:
        run(cfg)
    except S.ConfigError as e:
        msg = str(e)
        check(label, all(n in msg for n in needles), f"got: {msg}")
    else:
        check(label, False, "no ConfigError raised")

print("== 1. Issue repro: display bound uses clamped current ==")
# MaxHealth base 100, static max 200; +500 buff -> unclamped 600, displayed 200.
# Instant +600 Health at t=2 -> Health must display 200, not 600.
cfg = {
    "attributes": {"Health": 100.0, "MaxHealth": 100.0},
    "clamping": {"Health": {"min": 0, "max": "MaxHealth"},
                 "MaxHealth": {"max": 200}},
    "effects": [
        {"name": "MaxBuff", "apply_at": 0.0, "duration_policy": "HasDuration",
         "duration": 5.0,
         "modifiers": [{"attribute": "MaxHealth", "operation": "Add", "value": 500.0}]},
        {"name": "BigHeal", "apply_at": 2.0, "duration_policy": "Instant",
         "modifiers": [{"attribute": "Health", "operation": "Add", "value": 600.0}]},
    ],
}
rows = run(cfg)
check("Health displayed 200 at t=2 (develop: 600)", col(rows, 2.0, "Health") == 200.0,
      f"got {col(rows, 2.0, 'Health')}")
check("MaxHealth displayed 200 while buffed", col(rows, 2.0, "MaxHealth") == 200.0)

print("== 2. Base corruption: the stored Base Value itself, not the display ==")
# The display CANNOT distinguish base 200 from base 600 here: MaxHealth is capped at
# 200, so min(base, <=200) is <=200 either way. Assert the Base Value directly.
#
# MaxHealth: base 100, static max 200, carrying a +500 modifier -> unclamped current
# 600, clamped current 200. An Instant +600 to Health must clamp the WRITE to the
# clamped bound (200), not the unclamped one (600).
attrs2 = {"Health": S.AttributeState(100.0), "MaxHealth": S.AttributeState(100.0)}
rules2 = S.parse_clamping(
    {"Health": {"min": 0, "max": "MaxHealth"}, "MaxHealth": {"max": 200}}, attrs2
)
S.add_duration_modifiers(0, [S.Modifier("MaxHealth", "Add", 500.0)], attrs2)
check("MaxHealth unclamped current is 600", S.compute_unclamped(attrs2["MaxHealth"]) == 600.0)
check("MaxHealth clamped current is 200",
      S.clamped_current("MaxHealth", attrs2, rules2) == 200.0)
written = S.apply_instant_modifiers([S.Modifier("Health", "Add", 600.0)], attrs2)
S.clamp_base_values(written, attrs2, rules2)
check("Health BASE written as 200, not 600",
      attrs2["Health"].base_value == 200.0, f"got {attrs2['Health'].base_value}")
# ...and it stays 200 once the bound modifier goes away — no hidden excess to reveal.
S.remove_duration_modifiers(0, attrs2)
check("Health base still 200 after the bound modifier expires",
      attrs2["Health"].base_value == 200.0, f"got {attrs2['Health'].base_value}")
check("Health displays 100 once MaxHealth returns to 100",
      S.clamped_current("Health", attrs2, rules2) == 100.0,
      f"got {S.clamped_current('Health', attrs2, rules2)}")

print("== 3. Legal 3-chain keeps working, order-independent ==")
# A max: B, B max: C, C static max 100; all start at 500 -> all read 100 at t=0.
cfg3 = {
    "attributes": {"A": 500.0, "B": 500.0, "C": 500.0},
    "clamping": {"A": {"max": "B"}, "B": {"max": "C"}, "C": {"max": 100}},
    "effects": [],
}
rows = run(cfg3, duration=1)
check("3-chain: A=B=C=100 at t=0",
      all(col(rows, 0.0, n) == 100.0 for n in "ABC"),
      f"got {[col(rows, 0.0, n) for n in 'ABC']}")

print("== 4. Cycles rejected at parse time with path ==")
expect_error("2-cycle A<->B",
             {"attributes": {"A": 1.0, "B": 1.0},
              "clamping": {"A": {"max": "B"}, "B": {"max": "A"}}, "effects": []},
             "circular", "A -> B -> A")
expect_error("self-reference Health max: Health",
             {"attributes": {"Health": 1.0},
              "clamping": {"Health": {"max": "Health"}}, "effects": []},
             "circular", "Health -> Health")
expect_error("3-cycle via min",
             {"attributes": {"A": 1.0, "B": 1.0, "C": 1.0},
              "clamping": {"A": {"max": "B"}, "B": {"min": "C"}, "C": {"max": "A"}},
              "effects": []},
             "circular")

print("== 5. Unknown names rejected ==")
expect_error("unknown reference max: MaxHelth",
             {"attributes": {"Health": 1.0, "MaxHealth": 1.0},
              "clamping": {"Health": {"max": "MaxHelth"}}, "effects": []},
             "MaxHelth", "unknown")
expect_error("rule keyed on unknown attribute",
             {"attributes": {"Health": 1.0},
              "clamping": {"Helth": {"min": 0}}, "effects": []},
             "Helth", "unknown")
# Assert these are caught while PARSING, not later while resolving. Both layers
# raise ConfigError, so a whole-simulation check above cannot tell them apart —
# and the point of the parse-time check is to reject before anything runs.
for label, clamping in (
    ("parse-time: unknown reference", {"Health": {"max": "MaxHelth"}}),
    ("parse-time: rule on unknown attribute", {"Helth": {"min": 0}}),
):
    try:
        S.parse_clamping(clamping, {"Health": None, "MaxHealth": None})
        check(label, False, "parse_clamping accepted it")
    except S.ConfigError:
        check(label, True)

print("== 5b. Malformed clamp shapes rejected, not tracebacked ==")
# Needles matter here: without them any ConfigError satisfies the case, so a
# wrong-reason rejection would pass and the case-mismatch hint would be untested.
for label, clamping, needles in (
    ("rule value not a mapping", {"Health": "nonsense"}, ("mapping",)),
    ("rule value is a list", {"Health": [1, 2]}, ("mapping",)),
    ("rule value is null", {"Health": None}, ("mapping",)),
    ("clamping itself not a mapping", [1, 2], ("clamping must be a mapping",)),
    ("bound is a bool", {"Health": {"max": True}}, ("max", "number")),
    ("bound is a list", {"Health": {"min": [1, 2]}}, ("min", "number")),
    # The spec's §5.4 entity examples write Min:/Max: capitalised; this config
    # format is lowercase, so a copied example must error rather than silently
    # dropping the bound — and must say so.
    ("capitalised Min/Max", {"Health": {"Min": 0, "Max": 100}},
     ("unknown bound key", "'Max'", "lowercase")),
    ("misspelled bound key", {"Health": {"mim": 0, "max": 100}},
     ("unknown bound key", "'mim'")),
    # YAML keys are not always strings: `1:` is an int and a bare `no:` is False.
    ("non-string rule key", {"Health": {1: 5}}, ("unknown bound key", "1")),
    ("YAML bare no as a key", {"Health": {False: 5, "max": 100}},
     ("unknown bound key", "False")),
    ("mixed-type unknown keys", {"Health": {"mim": 0, 1: 2}},
     ("unknown bound key",)),
):
    expect_error(label, {"attributes": {"Health": 5.0}, "clamping": clamping,
                        "effects": []}, *needles)
# The hint must appear ONLY for a case mismatch, not for an unrelated typo, and
# must fire for EITHER bound alone — testing it only via a rule containing both
# `Min` and `Max` would miss a condition that checks just one of them.
for label, rule, want_hint in (
    ("unrelated typo gets no hint", {"mim": 0}, False),
    ("lone capitalised Max gets the hint", {"Max": 100}, True),
    ("lone capitalised Min gets the hint", {"Min": 0}, True),
    ("odd casing mIn gets the hint", {"mIn": 0}, True),
):
    try:
        S.parse_clamping({"Health": rule}, {"Health": None})
        check(label, False, "accepted")
    except S.ConfigError as e:
        check(label, ("lowercase" in str(e)) == want_hint, f"got {e}")

print("== 6. min > max: formula's answer (min wins) ==")
# min 50, max 30, value 100 -> max(50, min(30, 100)) = 50 (old code gave 30)
cfg6 = {
    "attributes": {"X": 100.0},
    "clamping": {"X": {"min": 50, "max": 30}},
    "effects": [],
}
rows = run(cfg6, duration=1)
check("min>max display gives 50", col(rows, 0.0, "X") == 50.0,
      f"got {col(rows, 0.0, 'X')}")
# and via base write:
cfg6b = {
    "attributes": {"X": 10.0},
    "clamping": {"X": {"min": 50, "max": 30}},
    "effects": [{"name": "W", "apply_at": 0.0, "duration_policy": "Instant",
                 "modifiers": [{"attribute": "X", "operation": "Add", "value": 90.0}]}],
}
rows = run(cfg6b, duration=1)
check("min>max base write gives 50", col(rows, 1.0, "X") == 50.0,
      f"got {col(rows, 1.0, 'X')}")

print("== 7. Interdependent batch is clamped in dependency order ==")
# One Instant effect writes a dependent attribute and the attribute its bound
# references. Order matters because clamping the referenced attribute's BASE
# changes its clamped Current Value, which is what the dependent clamps against.
#
# Making the difference observable needs a live Current-Value modifier on the
# referenced attribute — without one, its clamped current is the same before and
# after its base is clamped, and both orders agree (which is why a display-only
# assertion here tests nothing).
#
#   MaxHealth: base 100, static max 200, live Multiply 0.5
#   one Instant: Health += 600  (authored FIRST, the dependent)
#                MaxHealth += 450 (authored second, the referenced)
#
#   dependency order: MaxHealth base 550 -> 200 first, so its clamped current is
#                     200 * 0.5 = 100, and Health's base clamps to 100.
#   authored order:   Health clamps first against min(550*0.5, 200) = 200.
#
# Assert the BASE, not the display: display clamps on read, so it cannot tell a
# base of 200 from a base of 100 here.
attrs7 = {"Health": S.AttributeState(100.0), "MaxHealth": S.AttributeState(100.0)}
rules7 = S.parse_clamping(
    {"Health": {"max": "MaxHealth"}, "MaxHealth": {"max": 200}}, attrs7
)
S.add_duration_modifiers(0, [S.Modifier("MaxHealth", "Multiply", 0.5)], attrs7)
written7 = S.apply_instant_modifiers(
    [S.Modifier("Health", "Add", 600.0), S.Modifier("MaxHealth", "Add", 450.0)], attrs7
)
check("written order is the authored order (dependent first)",
      written7 == ["Health", "MaxHealth"], f"got {written7}")
S.clamp_base_values(written7, attrs7, rules7)
check("referenced attribute's base clamped to 200",
      attrs7["MaxHealth"].base_value == 200.0, f"got {attrs7['MaxHealth'].base_value}")
check("dependent base is 100 (dependency order), not 200 (authored order)",
      attrs7["Health"].base_value == 100.0, f"got {attrs7['Health'].base_value}")

print("== 7a. Out-of-bounds initial state: kept as given, re-clamped by the first write ==")
# X starts at 500 against a static max of 100. Building the world is not a write
# (§5.2), so the base stays 500 and reads clamp it to 100. The first write re-clamps
# before it operates (§5.2 step 1): 500 -> 100 -> 90. Operating on the stored 500
# would give 490, displayed 100.
cfg7a = {
    "attributes": {"X": 500.0},
    "clamping": {"X": {"max": 100}},
    "effects": [{"name": "Chip", "apply_at": 1.0, "duration_policy": "Instant",
                 "modifiers": [{"attribute": "X", "operation": "Add", "value": -10.0}]}],
}
rows = run(cfg7a, duration=2)
check("the first write re-clamps the out-of-bounds base, so the chip shows 90 (not 100)",
      col(rows, 1.0, "X") == 90.0, f"got {col(rows, 1.0, 'X')}")

# The stored base is the authored one until something writes it: Health starts at 100
# under a MaxHealth of 80 and reads 80. Raising MaxHealth to 100 shows the 100 that was
# there all along; a base clamped at construction would still read 80.
cfg7a2 = {
    "attributes": {"Health": 100.0, "MaxHealth": 80.0},
    "clamping": {"Health": {"max": "MaxHealth"}},
    "effects": [{"name": "Armor", "apply_at": 1.0, "duration_policy": "Infinite",
                 "modifiers": [{"attribute": "MaxHealth", "operation": "Add", "value": 20.0}]}],
}
rows = run(cfg7a2, duration=2)
check("an out-of-bounds initial base reads clamped at t=0",
      col(rows, 0.0, "Health") == 80.0, f"got {col(rows, 0.0, 'Health')}")
check("and is still there when the bound rises without a write",
      col(rows, 1.0, "Health") == 100.0, f"got {col(rows, 1.0, 'Health')}")

print("== 7b. Base clamping is actually WIRED IN, end to end ==")
# Cases 2 and 7 compose apply_instant_modifiers + clamp_base_values by hand, which
# proves the functions but not that `simulate()` calls them. Removing either call
# from the loop leaves those cases green, so assert through simulate() instead —
# and read the base indirectly by letting the bound RECOVER afterwards, since a
# clamped display hides an over-large base while the bound is still low.
#
# Health starts 100, bounded min 0. A -250 Instant would drive the base to -150
# without clamping; clamped it stops at 0. Then a +50 heal reveals which happened:
# clamped -> 50, unclamped -> -100.
cfg7b = {
    "attributes": {"Health": 100.0},
    "clamping": {"Health": {"min": 0, "max": 1000}},
    "effects": [
        {"name": "Overkill", "apply_at": 1.0, "duration_policy": "Instant",
         "modifiers": [{"attribute": "Health", "operation": "Add", "value": -250.0}]},
        {"name": "Heal", "apply_at": 2.0, "duration_policy": "Instant",
         "modifiers": [{"attribute": "Health", "operation": "Add", "value": 50.0}]},
    ],
}
rows = run(cfg7b, duration=3)
check("Instant path: base floored at 0, so the heal shows 50 (not -100)",
      col(rows, 2.0, "Health") == 50.0, f"got {col(rows, 2.0, 'Health')}")

# Same for the periodic execution path: a DOT overshooting the floor must not
# bank a negative base that a later heal has to climb out of.
cfg7c = {
    "attributes": {"Health": 30.0},
    "clamping": {"Health": {"min": 0, "max": 1000}},
    "effects": [
        {"name": "DOT", "apply_at": 0.0, "duration_policy": "HasDuration",
         "duration": 3.0, "period": 1.0,
         "modifiers": [{"attribute": "Health", "operation": "Add", "value": -20.0}]},
        {"name": "Heal", "apply_at": 5.0, "duration_policy": "Instant",
         "modifiers": [{"attribute": "Health", "operation": "Add", "value": 50.0}]},
    ],
}
rows = run(cfg7c, duration=6)
check("periodic path: base floored at 0, so the heal shows 50 (not -10)",
      col(rows, 5.0, "Health") == 50.0, f"got {col(rows, 5.0, 'Health')}")

# There is a THIRD clamp call site: the first execution of a periodic effect with
# `execute_on_application: true`, which runs on the application branch rather than
# the tick loop. Cover it too — the two cases above leave it untested.
cfg7e = {
    "attributes": {"Health": 30.0},
    "clamping": {"Health": {"min": 0, "max": 1000}},
    "effects": [
        {"name": "Nuke", "apply_at": 0.0, "duration_policy": "HasDuration",
         "duration": 1.0, "period": 5.0, "execute_on_application": True,
         "modifiers": [{"attribute": "Health", "operation": "Add", "value": -250.0}]},
        {"name": "Heal", "apply_at": 1.0, "duration_policy": "Instant",
         "modifiers": [{"attribute": "Health", "operation": "Add", "value": 50.0}]},
    ],
}
rows = run(cfg7e, duration=2)
check("execute_on_application path: base floored at 0, heal shows 50 (not 0)",
      col(rows, 1.0, "Health") == 50.0, f"got {col(rows, 1.0, 'Health')}")

print("== 7g. Base clamping touches ONLY the attributes just written ==")
# The clamp must be scoped to the write. Widening it to every attribute would
# reintroduce the #101 write-through: an unrelated write, while a referenced bound
# is temporarily reduced, would permanently clamp the dependent attribute's base.
# Health is never written here — only Mana is — so Health's base must survive.
cfg7g = {
    "attributes": {"Health": 100.0, "MaxHealth": 100.0, "Mana": 50.0},
    "clamping": {"Health": {"max": "MaxHealth"}},
    "effects": [
        {"name": "Debuff", "apply_at": 0.0, "duration_policy": "HasDuration",
         "duration": 3.0,
         "modifiers": [{"attribute": "MaxHealth", "operation": "Multiply",
                        "value": 0.5}]},
        {"name": "Sip", "apply_at": 1.0, "duration_policy": "Instant",
         "modifiers": [{"attribute": "Mana", "operation": "Add", "value": -5.0}]},
    ],
}
rows = run(cfg7g, duration=5)
check("unrelated write during a debuff leaves Health read-clamped at 50",
      col(rows, 1.0, "Health") == 50.0, f"got {col(rows, 1.0, 'Health')}")
check("Health base survives it — back to 100 after the debuff expires",
      col(rows, 4.0, "Health") == 100.0, f"got {col(rows, 4.0, 'Health')}")

# The above uses an Instant effect, so it only exercises ONE of the three call
# sites that clamp a written base. Repeat it for the other two — a periodic tick
# and an execute-on-application first execution — since widening the clamp at
# either of those survived every check when only the Instant variant existed.
for label, sip in (
    ("periodic tick", {"name": "Drip", "apply_at": 1.0,
                       "duration_policy": "HasDuration", "duration": 1.0,
                       "period": 1.0,
                       "modifiers": [{"attribute": "Mana", "operation": "Add",
                                      "value": -5.0}]}),
    ("execute_on_application", {"name": "Gulp", "apply_at": 1.0,
                                "duration_policy": "HasDuration", "duration": 1.0,
                                "period": 5.0, "execute_on_application": True,
                                "modifiers": [{"attribute": "Mana",
                                               "operation": "Add",
                                               "value": -5.0}]}),
):
    cfg = dict(cfg7g, effects=[cfg7g["effects"][0], sip])
    rows = run(cfg, duration=5)
    check(f"{label}: unrelated write leaves Health base intact (100 after expiry)",
          col(rows, 4.0, "Health") == 100.0, f"got {col(rows, 4.0, 'Health')}")

print("== 7h. A base write stores the BASE, not the clamped current ==")
# clamp_base_values must clamp `state.base_value`, not the pipeline result. With a
# live -50% Multiply on Health, writing the clamped *current* into the base would
# bake the modifier in permanently: base 110 -> 55.
attrs7h = {"Health": S.AttributeState(100.0)}
rules7h = S.parse_clamping({"Health": {"min": 0, "max": 1000}}, attrs7h)
S.add_duration_modifiers(0, [S.Modifier("Health", "Multiply", 0.5)], attrs7h)
w7h = S.apply_instant_modifiers([S.Modifier("Health", "Add", 10.0)], attrs7h)
S.clamp_base_values(w7h, attrs7h, rules7h)
check("base is 110 (the base + 10), not 55 (the clamped current)",
      attrs7h["Health"].base_value == 110.0, f"got {attrs7h['Health'].base_value}")

print("== 7f. A legal diamond of bound references is ACCEPTED ==")
# Two reference bounds on one rule, converging on a shared attribute. The cycle
# DFS must not mistake a re-visited node for a cycle — dropping its path.pop()
# would reject this as `D -> C -> D`. No other case has a rule with two
# attribute-reference bounds.
cfg7f = {
    "attributes": {"A": 500.0, "B": 500.0, "C": 500.0, "D": 500.0},
    "clamping": {"A": {"min": "B", "max": "C"}, "B": {"max": "D"},
                 "C": {"max": "D"}, "D": {"max": 100}},
    "effects": [],
}
try:
    rows = run(cfg7f, duration=1)
    check("legal diamond accepted, all resolve to 100",
          all(col(rows, 0.0, n) == 100.0 for n in "ABCD"),
          f"got {[col(rows, 0.0, n) for n in 'ABCD']}")
except S.ConfigError as e:
    check("legal diamond accepted, all resolve to 100", False, f"rejected: {e}")

print("== 7d. Ordering uses TRANSITIVE references (skip-intermediate) ==")
# A max: C, C max: B, B max: 200. A batch writes A and B but NOT C, so A depends
# on B only *through* C — ordering on direct references alone would clamp A first.
#
# C must start ABOVE its own bound, or its clamped value is identical before and
# after B's base is clamped and both orderings agree (which is what made an
# earlier version of this case pass under the direct-only mutation).
#
#   B: base 100 +450 -> 550, live Multiply 0.5, static max 200
#      clamped current 200 before its base is clamped, 100 after (200 x 0.5)
#   C: base 500, bound = B's clamped current -> 200 before, 100 after
#   A: base 100 +600 -> 700, bound = C's clamped current
#
#   transitive: B's base clamped first (550 -> 200), so A's bound is 100
#   direct-only: A clamped first against C's 200, giving 200
attrs7d = {
    "A": S.AttributeState(100.0),
    "B": S.AttributeState(100.0),
    "C": S.AttributeState(500.0),
}
rules7d = S.parse_clamping(
    {"A": {"max": "C"}, "C": {"max": "B"}, "B": {"max": 200}}, attrs7d
)
check("A reaches B transitively through C",
      S.transitive_references("A", rules7d) == {"B", "C"},
      f"got {S.transitive_references('A', rules7d)}")
S.add_duration_modifiers(0, [S.Modifier("B", "Multiply", 0.5)], attrs7d)
written7d = S.apply_instant_modifiers(
    [S.Modifier("A", "Add", 600.0), S.Modifier("B", "Add", 450.0)], attrs7d
)
S.clamp_base_values(written7d, attrs7d, rules7d)
check("transitive ordering: A base is 100, not 200 (direct-only)",
      attrs7d["A"].base_value == 100.0, f"got {attrs7d['A'].base_value}")

print("== 8. #101 regression: temp debuff must not destroy dependent base ==")
cfg8 = {
    "attributes": {"Health": 100.0, "MaxHealth": 100.0},
    "clamping": {"Health": {"min": 0, "max": "MaxHealth"}},
    "effects": [{"name": "MaxDebuff", "apply_at": 1.0,
                 "duration_policy": "HasDuration", "duration": 3.0,
                 "modifiers": [{"attribute": "MaxHealth", "operation": "Multiply",
                                "value": 0.5}]}],
}
rows = run(cfg8)
check("Health reads 50 during debuff", col(rows, 2.0, "Health") == 50.0,
      f"got {col(rows, 2.0, 'Health')}")
check("Health back to 100 after expiry (base untouched)",
      col(rows, 5.0, "Health") == 100.0, f"got {col(rows, 5.0, 'Health')}")

print("== 9. Doc example config unchanged (no rule on referenced attr) ==")
cfg9 = {
    "attributes": {"Health": 100.0, "MaxHealth": 100.0, "Mana": 50.0, "Armor": 20.0},
    "clamping": {"Health": {"min": 0, "max": "MaxHealth"}, "Mana": {"min": 0}},
    "effects": [
        {"name": "PoisonDOT", "apply_at": 0.0, "duration_policy": "HasDuration",
         "duration": 10.0, "period": 1.0, "execute_on_application": False,
         "modifiers": [{"attribute": "Health", "operation": "Add", "value": -5.0}]},
        {"name": "HealOverTime", "apply_at": 3.0, "duration_policy": "HasDuration",
         "duration": 8.0, "period": 2.0, "execute_on_application": True,
         "modifiers": [{"attribute": "Health", "operation": "Add", "value": 10.0}]},
        {"name": "ArmorBuff", "apply_at": 0.0, "duration_policy": "HasDuration",
         "duration": 15.0,
         "modifiers": [{"attribute": "Armor", "operation": "Multiply", "value": 1.5,
                        "channel": "Buffs"}]},
        {"name": "BigHit", "apply_at": 5.0, "duration_policy": "Instant",
         "modifiers": [{"attribute": "Health", "operation": "Add", "value": -40.0}]},
    ],
    "simulation": {"duration": 20.0, "timestep": 0.1},
}
rows = run(cfg9, duration=20, timestep=0.1)
# Pinned checkpoints. `MaxHealth` carries no clamp rule here, so clamped and
# unclamped bound resolution coincide and this trace is unchanged by the #104
# fix — which is the point: the doc example must keep working exactly as
# documented. Armor 30 = 20 x 1.5 until the buff expires at t=15.
expected9 = {
    0.0: (100.0, 100.0, 50.0, 30.0),
    3.0: (95.0, 100.0, 50.0, 30.0),
    5.0: (55.0, 100.0, 50.0, 30.0),
    10.0: (50.0, 100.0, 50.0, 30.0),
    15.0: (60.0, 100.0, 50.0, 20.0),
    20.0: (60.0, 100.0, 50.0, 20.0),
}
for t, exp in expected9.items():
    got = tuple(col(rows, t, n) for n in ("Health", "MaxHealth", "Mana", "Armor"))
    check(f"doc example at t={t}", got == exp, f"got {got}, expected {exp}")

print("== 10. Display order-independence: chain resolves same regardless ==")
# already covered by natural recursion; spot-check chain under a live buff
cfg10 = {
    "attributes": {"A": 500.0, "B": 500.0, "C": 500.0},
    "clamping": {"A": {"max": "B"}, "B": {"max": "C"}, "C": {"max": 100}},
    "effects": [{"name": "BuffC", "apply_at": 0.0, "duration_policy": "HasDuration",
                 "duration": 2.0,
                 "modifiers": [{"attribute": "C", "operation": "Add", "value": 1000.0}]}],
}
rows = run(cfg10, duration=4)
check("chain under buff: C displays 100, so A,B display 100 too",
      all(col(rows, 1.0, n) == 100.0 for n in "ABC"),
      f"got {[col(rows, 1.0, n) for n in 'ABC']}")

print("== 11. #107: deep and wide reference graphs terminate, correctly ==")
# Both shapes below are LEGAL — acyclic — so the cycle rejection does not apply to
# them. Before the iterative rewrite the chain raised an uncaught RecursionError
# (traceback, exit 1) at ~500 links and the lattice enumerated paths rather than
# nodes, taking 13s at 20 levels and never finishing at 30.
#
# These run under `expect_within`, not a bare elapsed-time assertion. The
# distinction is the whole point: a reintroduced exponential blows up so fast that
# it does not return at all — a plain `elapsed < 10` check never gets to run and the
# suite hangs instead of failing. The limits are loose (each case finishes in well
# under a second) so a loaded machine cannot flake them.


def ref_chain(n, base=500.0, tail=100):
    """A0 max: A1, A1 max: A2, ... A(n-1) max: <tail>. Every attribute starts high,
    so the whole chain must collapse to the tail's value."""
    cfg = {
        "attributes": {f"A{i}": base for i in range(n)},
        "clamping": {f"A{i}": {"max": f"A{i+1}"} for i in range(n - 1)},
        "effects": [],
    }
    cfg["clamping"][f"A{n-1}"] = {"max": tail}
    return cfg


LABEL = "1000-link chain resolves inside 10s (was RecursionError at ~500 links)"
rows = expect_within(LABEL, 10.0, lambda: run(ref_chain(1000), duration=1))
if rows is not None:
    got = [col(rows, 0.0, n) for n in ("A0", "A500", "A999")]
    check(LABEL, got == [100.0, 100.0, 100.0], f"got {got}")

# Two attributes per level, each referencing BOTH of the next level's — so the
# number of distinct root-to-leaf paths is 2**levels while the number of nodes is
# only 2*levels. Walking paths is what made this exponential.
LEVELS = 40
cfg11b = {"attributes": {}, "clamping": {}, "effects": []}
for i in range(LEVELS):
    for tag in "AB":
        cfg11b["attributes"][f"{tag}{i}"] = 500.0
        cfg11b["clamping"][f"{tag}{i}"] = {"min": f"A{i+1}", "max": f"B{i+1}"}
for tag in "AB":
    cfg11b["attributes"][f"{tag}{LEVELS}"] = 500.0
    cfg11b["clamping"][f"{tag}{LEVELS}"] = {"max": 100}
LABEL = (f"{LEVELS}-level lattice resolves inside 10s "
         f"({2 ** LEVELS:.0e} paths but only {2 * LEVELS + 2} nodes)")
rows = expect_within(LABEL, 10.0, lambda: run(cfg11b, duration=1))
if rows is not None:
    got = [col(rows, 0.0, n) for n in ("A0", "B0", f"A{LEVELS}")]
    check(LABEL, got == [100.0, 100.0, 100.0], f"got {got}")

# The parse-time cycle DFS had BOTH problems independently of resolution: it blew the
# stack on a deep cycle before it could report anything, and — because it re-walked
# every path from every rule rather than sharing one visited set — it went
# exponential on the lattice above while merely ACCEPTING it. So this case must run
# under the watchdog too, not just assert on the message.
cfg11c = ref_chain(1000)
cfg11c["clamping"]["A999"] = {"max": "A0"}
LABEL = "deep cycle is a ConfigError naming the path, not a RecursionError"
expect_within(LABEL, 10.0,
              lambda: expect_error(LABEL, cfg11c, "circular", "A0", "A999"))

print("== 11b. Memo scope: a cached Current Value must not outlive one read ==")
# A memo is only valid while nothing mutates. Here MaxHealth loses 20 every tick and
# Health's ceiling references it, so a memo that survived into the next timestep
# would keep reporting the previous row's bound.
cfg11d = {
    "attributes": {"Health": 500.0, "MaxHealth": 100.0},
    "clamping": {"Health": {"max": "MaxHealth"}},
    "effects": [{"name": "Drain", "apply_at": 0.0, "duration_policy": "HasDuration",
                 "duration": 3.0, "period": 1.0, "execute_on_application": True,
                 "modifiers": [{"attribute": "MaxHealth", "operation": "Add",
                                "value": -20.0}]}],
}
rows = run(cfg11d, duration=3)
got = [col(rows, t, "Health") for t in (0.0, 1.0, 2.0, 3.0)]
check("Health tracks the shrinking bound: 80, 60, 40 (a stale memo reports 100)",
      got == [80.0, 60.0, 40.0, 20.0], f"got {got}")

# Sharing one memo across a row must not let a reference diverge from a fresh
# resolution: A and B read the same C within one row and must agree with it.
cfg11e = {
    "attributes": {"A": 500.0, "B": 500.0, "C": 500.0},
    "clamping": {"A": {"max": "C"}, "B": {"max": "C"}, "C": {"max": 100}},
    "effects": [],
}
rows = run(cfg11e, duration=1)
check("a shared reference resolves consistently within one row",
      all(col(rows, 0.0, n) == 100.0 for n in "ABC"),
      f"got {[col(rows, 0.0, n) for n in 'ABC']}")

# The batch-ordering rewrite (Kahn's) at scale: the write's first step must re-clamp
# A0 against a bound resolved down the whole 1000-link chain, so the chip starts from
# 100. Operating on the stored 500 would leave A0 displaying 100 instead of 90.
cfg11f = ref_chain(1000)
cfg11f["effects"] = [{"name": "Chip", "apply_at": 1.0, "duration_policy": "Instant",
                      "modifiers": [{"attribute": "A0", "operation": "Add",
                                     "value": -10.0}]}]
rows = run(cfg11f, duration=1)
check("the write re-clamped A0 through the 1000-link chain, so the chip leaves 90",
      col(rows, 1.0, "A0") == 90.0, f"got {col(rows, 1.0, 'A0')}")

# Found by review: every value in this section is 100.0, and every read is clamped to
# 100 whatever the stored base is — so the cases above
# pin TERMINATION at depth but not correctness at depth. A mutation resolving
# references against the unclamped Current Value passes all of them (it fails only
# sections 1 and 10, at depth <= 3). This is the file's own trap #2 at scale: the
# referenced attribute has to be able to CHANGE. A live modifier on the chain's tail
# gives it something to propagate, so the value at the head can only be right if all
# 200 hops resolved against clamped values.
DEPTH = 200
cfg11g = {
    "attributes": {f"A{i}": 500.0 for i in range(DEPTH)},
    "clamping": {f"A{i}": {"max": f"A{i+1}"} for i in range(DEPTH - 1)},
    "effects": [{"name": "Squeeze", "apply_at": 1.0, "duration_policy": "HasDuration",
                 "duration": 2.0,
                 "modifiers": [{"attribute": f"A{DEPTH-1}", "operation": "Multiply",
                                "value": 0.5}]}],
}
cfg11g["clamping"][f"A{DEPTH-1}"] = {"max": 100}
cfg11g["attributes"][f"A{DEPTH-1}"] = 100.0  # the tail starts inside its bound
LABEL = f"{DEPTH}-deep chain propagates a live debuff on its tail to its head"
rows = expect_within(LABEL, 10.0, lambda: run(cfg11g, duration=4))
if rows is not None:
    # Tail: base 100, then x0.5 = 50 while the debuff is live.
    # Every attribute above it is bounded by the one below, so all read 50 — and 100
    # again after expiry, with no base permanently damaged.
    during = [col(rows, 2.0, n) for n in ("A0", "A100", f"A{DEPTH-1}")]
    after = [col(rows, 4.0, n) for n in ("A0", "A100", f"A{DEPTH-1}")]
    check(LABEL, during == [50.0, 50.0, 50.0] and after == [100.0, 100.0, 100.0],
          f"during {during}, after {after}")

print("== 12. Instant Multiply multiplies the base by its magnitude ==")
# A Multiply magnitude is a factor: an Instant Multiply of 1.5 writes base x 1.5, one
# of 1 changes nothing, one of 0.5 halves. Nothing else covers this path: every
# other Multiply in this file is durational. No clamping in these configs, so
# the displayed value IS the base and trap #1 cannot bite.


def instant_mult(mods, base=100.0, duration=2):
    cfg = {
        "attributes": {"X": base},
        "effects": [{"name": "Zap", "apply_at": 1.0, "duration_policy": "Instant",
                     "modifiers": mods}],
    }
    return col(run(cfg, duration=duration), 1.0, "X")


def mult(value, channel=None):
    m = {"attribute": "X", "operation": "Multiply", "value": value}
    if channel is not None:
        m["channel"] = channel
    return m


# 100 x 1.5. Rules out `*= 1 + value` (250, the old meaning), `*= 2 - value` (50),
# skipping Multiply on the Instant path (100), and treating it as Add (101.5).
got = instant_mult([mult(1.5)])
check("Instant Multiply 1.5 gives 150 (old meaning 1 + m: 250)", got == 150.0, f"got {got}")
# Deliberately NOT discriminating for the mirror/skip mutations, which both give
# 100 here. Its job is to be the cheapest tripwire for reintroducing `*= 1 + value`,
# and to state "1 is the identity" as a claim in its own right — do not "simplify"
# it into a duplicate of the case above.
got = instant_mult([mult(1.0)])
check("Instant Multiply 1 is the identity (old meaning 1 + m: 200)", got == 100.0, f"got {got}")
# Rules out `*= 1 + value` (150), `*= 2 - value` (150), skip (100), Add (100.5).
got = instant_mult([mult(0.5)])
check("Instant Multiply 0.5 halves (old meaning 1 + m: 150)",
      got == 50.0, f"got {got}")

# An Instant effect never expires, so "wrote the base x1.5" and "registered a
# permanent Current-Value x1.5 modifier" are display-identical FOREVER — trap #1 in
# this file's header. Only a direct base_value assertion separates them.
attrs12 = {"X": S.AttributeState(base_value=100.0)}
written12 = S.apply_instant_modifiers([S.Modifier("X", "Multiply", 1.5)], attrs12)
check("Instant Multiply writes the BASE: base_value is 150",
      attrs12["X"].base_value == 150.0, f"got {attrs12['X'].base_value}")
check("the Multiply-only target is reported as written (so the clamp fires)",
      written12 == ["X"], f"got {written12}")

# The star case: channel grouping does NOT apply to a Base-Value write. Two 1.5
# modifiers SHARING a channel scale independently, 100 x 1.5 x 1.5 (exact in binary
# float). Grouping them would give 100 x (1 + 0.5 + 0.5) = 200.
got = instant_mult([mult(1.5, "Buffs"), mult(1.5, "Buffs")])
check("two Instant Multiply 1.5 on one channel give 225, not the grouped 200",
      got == 225.0, f"got {got}")
# The durational contrast on the identical modifiers, which is what makes the 225
# above meaningful rather than incidental: as Current-Value modifiers a shared
# channel adds their bonuses (1.5 - 1 each), 100 x (1 + 0.5 + 0.5) = 200. This is
# also the first case in the suite that puts two Multiplies on one channel, so it
# guards the inverse
# mutation (channel grouping dropped from compute_unclamped, which would give 225).
cfg12d = {
    "attributes": {"X": 100.0},
    "effects": [{"name": "Buff", "apply_at": 1.0, "duration_policy": "HasDuration",
                 "duration": 2.0,
                 "modifiers": [mult(1.5, "Buffs"), mult(1.5, "Buffs")]}],
}
rows = run(cfg12d, duration=5)
check("the same two as duration modifiers add their bonuses on their channel: 200, not 225",
      col(rows, 1.0, "X") == 200.0, f"got {col(rows, 1.0, 'X')}")
check("and the base is untouched — back to 100 after expiry",
      col(rows, 4.0, "X") == 100.0, f"got {col(rows, 4.0, 'X')}")

# Authored order, BOTH directions. The pair is required: "always Add first" passes
# the first case and fails the second; "always Multiply first" does the reverse.
# The first also rules out applying Multiply against a pre-effect snapshot (200).
got = instant_mult([{"attribute": "X", "operation": "Add", "value": 50.0}, mult(1.5)])
check("Add then Multiply: (100 + 50) x 1.5 = 225", got == 225.0, f"got {got}")
got = instant_mult([mult(1.5), {"attribute": "X", "operation": "Add", "value": 50.0}])
check("Multiply then Add: 100 x 1.5 + 50 = 200", got == 200.0, f"got {got}")

# The post-write clamp must fire for a Multiply-only target. Asserting t=1 would be
# vacuous — the display shows 120 whether the base is 120 or 150 (trap #1). Chipping
# 10 off afterwards is what reveals which was stored: 110 from a clamped 120, 140
# from an unclamped 150 (which would still DISPLAY as 120).
cfg12c = {
    "attributes": {"X": 100.0},
    "clamping": {"X": {"min": 0, "max": 120}},
    "effects": [
        {"name": "Buff", "apply_at": 1.0, "duration_policy": "Instant",
         "modifiers": [mult(1.5)]},
        {"name": "Chip", "apply_at": 2.0, "duration_policy": "Instant",
         "modifiers": [{"attribute": "X", "operation": "Add", "value": -10.0}]},
    ],
}
rows = run(cfg12c, duration=3)
check("base was clamped to 120 after the Instant Multiply, so the chip leaves 110",
      col(rows, 2.0, "X") == 110.0, f"got {col(rows, 2.0, 'X')}")

print("== 12b. The other operations, and periodic Multiply ==")
# Found by review: the argument for section 12 — "a revert would pass the suite
# clean" — applied verbatim to three more paths, none of which any case reached.
# `AddPost` and `Override` appeared nowhere in the file at all, and no periodic
# effect anywhere carried a `Multiply`.

# §5.2: a periodic execution applies only Add/AddPost/Override to the Base Value.
# `Multiply` is deliberately excluded there and registered as a Current-Value
# modifier for the effect's lifetime instead. Routing it through the base would
# compound every tick — 100 -> 110 -> 121 -> 133.1 — and survive expiry; dropping it
# altogether would make the effect do nothing at all. Both were live regressions
# during the #98 work, so this pins the middle course: a flat +10% while active,
# no accumulation, gone on expiry, base untouched throughout.
cfg12p = {
    "attributes": {"X": 100.0},
    "effects": [{"name": "Regen", "apply_at": 1.0, "duration_policy": "HasDuration",
                 "duration": 3.0, "period": 1.0, "execute_on_application": True,
                 "modifiers": [{"attribute": "X", "operation": "Multiply",
                                "value": 1.10}]}],
}
rows = run(cfg12p, duration=6)
got = [col(rows, t, "X") for t in (1.0, 2.0, 3.0, 4.0, 5.0)]
check("periodic Multiply is flat +10% while active, then gone "
      "(compounding: 110/121/133.1; dropped: all 100)",
      got == [110.0, 110.0, 110.0, 100.0, 100.0], f"got {got}")

# AddPost is step 5 — after the multiply steps, not folded into the Add sum. The
# discriminating config gives Add and AddPost different answers: (100+50)*1.5 = 225
# then +50 = 275, whereas treating AddPost as Add would give (100+100)*1.5 = 300.
attrs12b = {"X": S.AttributeState(base_value=100.0)}
S.add_duration_modifiers(0, [S.Modifier("X", "Add", 50.0),
                             S.Modifier("X", "Multiply", 1.5),
                             S.Modifier("X", "AddPost", 50.0)], attrs12b)
got = S.compute_unclamped(attrs12b["X"])
check("AddPost applies after the multiply steps: 275, not 300 (as Add) or 225 (dropped)",
      got == 275.0, f"got {got}")

# Override replaces the computed value entirely (step 6), and §5.3 breaks ties LIFO,
# so the most recently applied override wins and expiry falls back to the older one.
attrs12o = {"X": S.AttributeState(base_value=100.0)}
S.add_duration_modifiers(1, [S.Modifier("X", "Override", 7.0)], attrs12o)
check("Override replaces the pipeline result", S.compute_unclamped(attrs12o["X"]) == 7.0,
      f"got {S.compute_unclamped(attrs12o['X'])}")
S.add_duration_modifiers(2, [S.Modifier("X", "Override", 9.0)], attrs12o)
check("the later Override wins (§5.3 LIFO)", S.compute_unclamped(attrs12o["X"]) == 9.0,
      f"got {S.compute_unclamped(attrs12o['X'])}")
S.remove_duration_modifiers(2, attrs12o)
check("expiring it falls back to the still-active earlier Override, not to the base",
      S.compute_unclamped(attrs12o["X"]) == 7.0,
      f"got {S.compute_unclamped(attrs12o['X'])}")

# Instant AddPost and Override write the Base Value. Asserted directly: an Instant
# effect never expires, so nothing read-time can distinguish a base write from a
# permanent modifier (trap #1).
attrs12i = {"X": S.AttributeState(base_value=100.0)}
S.apply_instant_modifiers([S.Modifier("X", "AddPost", 25.0)], attrs12i)
check("Instant AddPost adds to the base: 125", attrs12i["X"].base_value == 125.0,
      f"got {attrs12i['X'].base_value}")
S.apply_instant_modifiers([S.Modifier("X", "Override", 42.0)], attrs12i)
check("Instant Override replaces the base: 42", attrs12i["X"].base_value == 42.0,
      f"got {attrs12i['X'].base_value}")

print("== 13. Unknown keys and malformed shapes are rejected, not defaulted ==")
# The trap: an unknown key means "take the default". `execute_on_aplication: true`
# left the effect not executing on application while the run still reported it
# applied. Same class as the clamp-key check in 5b, extended to every mapping this
# script reads keys out of.
#
# Needles are mandatory. Without them any ConfigError satisfies a case, so a
# rejection for the wrong reason — or a hint that never fires — would pass.

MOD = {"attribute": "Health", "operation": "Add", "value": -5.0}


def with_effect(**kw):
    effect = {"name": "Poison", "duration_policy": "Instant", "modifiers": [MOD]}
    effect.update(kw)
    return {"attributes": {"Health": 100.0}, "effects": [effect]}


def with_modifier(mdef):
    return {"attributes": {"Health": 100.0},
            "effects": [{"name": "Poison", "duration_policy": "Instant",
                         "modifiers": [mdef]}]}


for label, cfg, needles in (
    # The motivating case.
    ("the typo that started this", with_effect(execute_on_aplication=True),
     ("unknown key", "'execute_on_aplication'")),
    # A config adapted from the spec schema / a genre-pack entity file: camelCase
    # keys, and fields the simplified format does not model.
    ("camelCase effect key gets the casing hint",
     with_effect(durationPolicy="Instant"),
     ("'durationPolicy'", "snake_case", "is 'duration_policy'")),
    ("spec-only field says it is unsupported, not misspelled",
     with_effect(gameplayCues=[]), ("'gameplayCues'", "does not model")),
    ("both hints appear when both apply",
     with_effect(durationPolicy="Instant", gameplayCues=[]),
     ("snake_case", "does not model")),
    # `magnitude` is a rename, not a case variant, so it needs its own branch.
    # The needle must be text unique to the HINT: "'value'" alone also occurs in the
    # expected-keys list this message already prints, so it would pass with the hint
    # deleted — a vacuous needle, caught by mutating the hint away.
    ("modifier 'magnitude' points at 'value'",
     with_modifier({"attribute": "Health", "operation": "Add", "magnitude": -5.0}),
     ("unknown modifier key", "'magnitude'", "magnitude key here is 'value'")),
    ("PascalCase modifier keys get the casing hint",
     with_modifier({"Attribute": "Health", "Operation": "Add", "value": -5.0}),
     ("unknown modifier key", "'Attribute'", "snake_case")),
    # Top level and the simulation block: a typo here is the widest-blast-radius
    # version of the same bug — `efects:` yields an empty run that reads as "your
    # design does nothing", and `timestap:` silently changes the whole x-axis.
    ("top-level typo", {"attributes": {"Health": 1.0}, "efects": []},
     ("unknown top-level key", "'efects'")),
    ("simulation-block typo",
     {"attributes": {"Health": 1.0}, "effects": [], "simulation": {"timestap": 0.05}},
     ("simulation", "unknown key", "'timestap'")),
    ("simulation duration must be a number, and a YAML bool is not one",
     {"attributes": {"Health": 1.0}, "effects": [], "simulation": {"duration": True}},
     ("simulation", "duration", "number")),
    # Shapes. Each of these used to be a traceback and exit 1 rather than a message
    # and exit 2 — the same distinction #103 drew for a missing `operation`.
    ("effects is a mapping, not a list",
     {"attributes": {"Health": 1.0}, "effects": {"name": "E"}}, ("effects", "list")),
    ("an effect is a bare string",
     {"attributes": {"Health": 1.0}, "effects": ["Poison"]},
     ("effect #0", "mapping")),
    ("modifiers is a mapping, not a list",
     {"attributes": {"Health": 1.0},
      "effects": [{"name": "P", "duration_policy": "Instant",
                   "modifiers": {"attribute": "Health"}}]},
     ("modifiers", "list")),
    ("modifiers is null",
     {"attributes": {"Health": 1.0},
      "effects": [{"name": "P", "duration_policy": "Instant", "modifiers": None}]},
     ("modifiers", "list")),
    ("attributes is a list", {"attributes": [1, 2], "effects": []},
     ("attributes", "mapping")),
    # Found by review: this was accepted as {} while main() went on to read the RAW
    # config, where `attributes:` is None, and crashed on `None.keys()` — an
    # AttributeError and exit 1 *after* simulate() had already succeeded.
    ("attributes is present but null", {"attributes": None, "effects": []},
     ("attributes", "mapping")),
    # The last traceback path reachable from a plausible typo: 0 divides by zero when
    # the step count is computed. Same never-advances class as `period: 0`.
    ("timestep is zero",
     {"attributes": {"Health": 1.0}, "effects": [], "simulation": {"timestep": 0}},
     ("timestep", "> 0")),
    ("timestep is negative",
     {"attributes": {"Health": 1.0}, "effects": [], "simulation": {"timestep": -0.1}},
     ("timestep", "> 0")),
    ("duration is negative",
     {"attributes": {"Health": 1.0}, "effects": [], "simulation": {"duration": -5.0}},
     ("duration", ">= 0")),
    ("attribute value is not a number",
     {"attributes": {"Health": "abc"}, "effects": []}, ("Health", "number")),
    # `float(True)` is 1.0, so a YAML `Health: yes` would silently become an
    # attribute worth 1.0.
    ("attribute value is a YAML bool",
     {"attributes": {"Health": True}, "effects": []}, ("Health", "number", "True")),
    ("non-string attribute name", {"attributes": {1: 5.0}, "effects": []},
     ("attribute name", "string")),
    # An empty YAML file loads as None.
    ("config is None (an empty YAML file)", None, ("config must be a mapping",)),
    ("config is a list", [1, 2], ("config must be a mapping",)),
):
    expect_error(label, cfg, *needles)

# A genuine misspelling must get NO hint — a hint that fires unconditionally would
# be useless, and this mirrors the `want_hint=False` case in 5b.
try:
    run(with_effect(execute_on_aplication=True))
    check("a plain misspelling gets no casing/schema hint", False, "accepted")
except S.ConfigError as e:
    check("a plain misspelling gets no casing/schema hint",
          "snake_case" not in str(e) and "does not model" not in str(e), f"got {e}")

# YAML keys are not always strings. An int key must be reported as `1`, not `'1'` —
# the latter is the notation for the string "1", i.e. exactly backwards — and a
# mixed-type key set must not crash `sorted`.
try:
    run({"attributes": {"Health": 1.0},
         "effects": [{"name": "P", 1: 2, "duration_policy": "Instant",
                      "modifiers": []}]})
    check("int effect key reported without double-repr", False, "accepted")
except S.ConfigError as e:
    check("int effect key reported without double-repr",
          "1" in str(e) and "'1'" not in str(e), f"got {e}")
expect_error("mixed-type unknown keys do not crash sorted()",
             {"attributes": {"Health": 1.0},
              "effects": [{"name": "P", "durationPolicy": "Instant", 1: 2,
                           "modifiers": []}]},
             "unknown key")
expect_error("YAML bare `no:` as a key is reported, not lowercased",
             {"attributes": {"Health": 1.0},
              "effects": [{"name": "P", False: 2, "duration_policy": "Instant",
                           "modifiers": []}]},
             "unknown key", "False")

# The parse_simulation check must fire from simulate() too, not only from main() —
# a consuming skill importing this module gets the same rejection. (The cases above
# already go through run() -> simulate(), so this asserts the direct entry point.)
try:
    S.parse_simulation({"timestap": 0.05})
    check("parse_simulation rejects on its own", False, "accepted")
except S.ConfigError as e:
    check("parse_simulation rejects on its own", "'timestap'" in str(e), f"got {e}")
check("parse_simulation accepts a valid block",
      S.parse_simulation({"duration": 20.0, "timestep": 0.1}) is not None)
check("parse_simulation treats a missing block as empty",
      S.parse_simulation(None) == {})

# Found by review: an effect copied from the spec schema carries `Name:`, so the
# missing-`name` check fired first and reported "missing required 'name'" with no
# hint — sending the reader after an absent field rather than a mis-cased one. The
# unknown-key check now runs first and labels the effect by index when `name` is
# exactly what is missing.
try:
    run({"attributes": {"Health": 1.0},
         "effects": [{"Name": "Poison", "DurationPolicy": "Instant"}]})
    check("a PascalCase-copied effect gets the casing hint, not 'missing name'",
          False, "accepted")
except S.ConfigError as e:
    check("a PascalCase-copied effect gets the casing hint, not 'missing name'",
          "snake_case" in str(e) and "missing required" not in str(e), f"got {e}")
# A genuinely nameless effect must still say so.
expect_error("an effect with no name at all still reports it",
             {"attributes": {"Health": 1.0},
              "effects": [{"duration_policy": "Instant", "modifiers": []}]},
             "missing required 'name'")

# Found by review: a bound naming an undeclared attribute two or more hops from the
# entry point surfaced as a bare KeyError from the memo lookup rather than a
# ConfigError. Unreachable through a parsed config, but reachable — as here — by a
# caller building ClampRules directly, which this suite does throughout.
attrs13 = {"A": S.AttributeState(5.0), "B": S.AttributeState(5.0)}
rules13 = {"A": S.ClampRule(max_val="B"), "B": S.ClampRule(max_val="C")}
try:
    S.clamped_current("A", attrs13, rules13)
    check("a deep unvalidated reference is a ConfigError, not a KeyError", False,
          "no error")
except S.ConfigError as e:
    check("a deep unvalidated reference is a ConfigError, not a KeyError",
          "'C'" in str(e), f"got {e}")
except Exception as e:
    check("a deep unvalidated reference is a ConfigError, not a KeyError", False,
          f"got {type(e).__name__}: {e}")

# The clamp-rule path shares `unknown_keys`, so its repr handling is the same one
# section 13 pins. Asserted negatively here because a needle cannot express it: an
# int key must print as 1, not '1'.
try:
    S.parse_clamping({"Health": {1: 5}}, {"Health": None})
    check("clamp-rule int key reported without double-repr", False, "accepted")
except S.ConfigError as e:
    check("clamp-rule int key reported without double-repr",
          "1" in str(e) and "'1'" not in str(e), f"got {e}")

# Acceptance guard: the documented example config uses every legal key at every
# level, so an over-tight key set fails loudly here rather than in a user's config.
check("the documented example config still parses (all legal keys accepted)",
      len(run(cfg9, duration=1, timestep=1.0)) == 2)

# ======================================================================================
# Event engine: scheduling, ordering, base re-clamp, execution policies, tags
# ======================================================================================
import copy
import math
import os
import subprocess
import tempfile


def eff(name, policy, at=0.0, mods=(), **kw):
    """One effect entry. `mods` is a sequence of (attribute, operation, value)."""
    entry = {"name": name, "apply_at": at, "duration_policy": policy,
             "modifiers": [{"attribute": a, "operation": o, "value": v}
                           for a, o, v in mods]}
    entry.update(kw)
    return entry


def world(effects, attributes=None, clamping=None):
    cfg = {"attributes": dict(attributes or {"Health": 1000.0}), "effects": effects}
    if clamping:
        cfg["clamping"] = clamping
    return cfg


def kinds(trace, effect=None):
    return [(e.kind, e.time) for e in trace.events
            if effect is None or e.effect == effect]


def expect_cfg_error(label, fn, *needles):
    try:
        fn()
    except S.ConfigError as e:
        msg = str(e)
        check(label, all(n in msg for n in needles), f"got: {msg}")
    except Exception as e:  # a traceback-class failure, which is the bug
        check(label, False, f"raised {type(e).__name__}: {e}")
    else:
        check(label, False, "no ConfigError raised")


print("== 14. Execution n fires at start + n x period (no accumulated drift) ==")
# 1/60 is not representable; adding it 60 times gives 0.9999999999999998 or
# 1.0000000000000002 depending on rounding, and an accumulating schedule then
# gains or loses the execution at the 1 s boundary. Exactly 60 are due.
dot60 = world([eff("P", "HasDuration", duration=1.0, period=1 / 60,
                   mods=[("Health", "Add", -1.0)])])
tr = S.run_trace(dot60, 1.0)
check("period 1/60 over 1 s executes exactly 60 times", tr.tick_count("P") == 60,
      f"got {tr.tick_count('P')}")
check("...and removes exactly 60", tr.value_at("Health", 1.0) == 940.0,
      f"got {tr.value_at('Health', 1.0)}")
tick_times = [t for k, t in kinds(tr, "P") if k == "tick"]
check("execution n is at exactly n x period (n = 1..59)",
      tick_times[:59] == [n * (1 / 60) for n in range(1, 60)],
      f"first mismatch {[ (n, t) for n, t in enumerate(tick_times[:59], 1) if t != n * (1 / 60)][:1]}")
check("the 60th execution sits on the expiry instant", tick_times[59] == 1.0,
      f"got {tick_times[59]!r}")
rows = S.simulate(dot60, 1.0, 1.0)
check("the sampled run agrees: 60 tick events by t=1 at --timestep 1",
      rows[-1]["events"].count("tick:P") == 60 and rows[-1]["Health"] == 940.0,
      f"got {rows[-1]['events'].count('tick:P')} ticks, Health {rows[-1]['Health']}")
# The same count for periods and start times that are awkward in binary. Each
# effect lasts exactly 21 periods, so 21 executions are due wherever it starts.
bad = []
for period in (0.1, 0.3, 1 / 3, 0.7, 1 / 7, 1 / 60):
    for start in (0.0, 0.1, 3.3, 1234.567):
        length = 21 * period
        t21 = S.run_trace(world([eff("P", "HasDuration", at=start, duration=length,
                                     period=period,
                                     mods=[("Health", "Add", -1.0)])]),
                          start + length + 1)
        if t21.tick_count("P") != 21:
            bad.append((period, start, t21.tick_count("P")))
check("21 periods => 21 executions for awkward periods and start times",
      not bad, f"got {bad}")
# ...and at start times large enough that one ulp is wider than the ordering grid,
# where quantising changes nothing and the schedule stands on its own arithmetic.
bad = []
for start in (2.0 ** 21 + 0.1, 2.0 ** 30 + 0.7, 1e9 + 1 / 3):
    for period in (0.1, 0.3, 1 / 3, 0.7):
        length = 21 * period
        tbig = S.run_trace(world([eff("P", "HasDuration", at=start, duration=length,
                                      period=period,
                                      mods=[("Health", "Add", -1.0)])]),
                           start + length + 1)
        if tbig.tick_count("P") != 21 or tbig.events[-1].kind != "expire":
            bad.append((start, period, tbig.tick_count("P")))
check("21 periods => 21 executions at large start times too", not bad, f"got {bad}")
# The schedule is anchored on the authored apply_at, wherever the sample grid is.
tr = S.run_trace(world([eff("P", "Infinite", at=0.25, period=0.5,
                            mods=[("Health", "Add", -1.0)])]), 2.0)
check("ticks are anchored on apply_at: 0.75, 1.25, 1.75",
      [t for k, t in kinds(tr) if k == "tick"] == [0.75, 1.25, 1.75],
      f"got {kinds(tr)}")
check("an Infinite periodic effect never expires", tr.count("expire") == 0)
# An effect applied before t=0 is already running when the run starts: its
# schedule still counts from the authored apply_at, not from the first row.
tr = S.run_trace(world([eff("Old", "HasDuration", at=-1.5, duration=3.0, period=1.0,
                            mods=[("Health", "Add", -1.0)])]), 5.0)
check("a negative apply_at keeps its own schedule (ticks -0.5, 0.5, 1.5; ends 1.5)",
      kinds(tr) == [("apply", -1.5), ("tick", -0.5), ("tick", 0.5), ("tick", 1.5),
                    ("expire", 1.5)], f"got {kinds(tr)}")
rows = S.simulate(world([eff("Old", "HasDuration", at=-1.5, duration=3.0, period=1.0,
                             mods=[("Health", "Add", -1.0)])]), 2.0, 1.0)
check("...and the first row already reflects what happened before t=0",
      rows[0]["events"] == "apply:Old; tick:Old" and rows[0]["Health"] == 999.0,
      f"got {rows[0]}")

print("== 15. An execution due exactly at expiry runs before removal ==")
poison = world([eff("Poison", "HasDuration", duration=10.0, period=1.0,
                    mods=[("Health", "Add", -5.0)])])
tr = S.run_trace(poison, 20.0)
check("10 s / 1 s period, no execution on application: 10 executions",
      tr.tick_count("Poison") == 10, f"got {tr.tick_count('Poison')}")
check("...for 50 total", tr.value_at("Health", 20.0) == 950.0)
last_two = [(e.kind, e.time) for e in tr.events][-2:]
check("the 10th execution precedes the expiry at t=10",
      last_two == [("tick", 10.0), ("expire", 10.0)], f"got {last_two}")
poison_now = copy.deepcopy(poison)
poison_now["effects"][0]["execute_on_application"] = True
tr = S.run_trace(poison_now, 20.0)
check("with execution on application: 11 executions (t=0..10)",
      tr.tick_count("Poison") == 11 and tr.value_at("Health", 20.0) == 945.0,
      f"got {tr.tick_count('Poison')}")
check("the on-application execution is at the apply instant, after the apply",
      [(e.kind, e.time) for e in tr.events][:2] == [("apply", 0.0), ("tick", 0.0)])
check("tick_count(until=) counts executions up to an instant",
      tr.tick_count("Poison", until=3.0) == 4 and tr.tick_count(until=0.0) == 1)
# A zero-length periodic effect has no later execution to run.
tr = S.run_trace(world([eff("Blip", "HasDuration", duration=0.0, period=1.0,
                            mods=[("Health", "Add", -5.0)])]), 5.0)
check("duration 0: applied and expired at once, no execution",
      [e.kind for e in tr.events] == ["apply", "expire"], f"got {kinds(tr)}")

print("== 16. Results do not depend on --timestep or on config order ==")
# Nothing here is aligned to a 1 s grid: an Override lands between two ticks,
# a buff expires mid-step, and two periodic effects interleave.
mixed_effects = [
    eff("Set", "Instant", at=0.9, mods=[("Health", "Override", 500.0)]),
    eff("Dot", "HasDuration", at=0.0, duration=4.5, period=0.3,
        mods=[("Health", "Add", -10.0)]),
    eff("Regen", "Infinite", at=1.25, period=0.75, execute_on_application=True,
        mods=[("Health", "Add", 7.0)]),
    eff("Cap", "HasDuration", at=2.2, duration=1.35,
        mods=[("MaxHealth", "Add", -700.0)]),
    eff("Hit", "Instant", at=3.5, mods=[("Health", "Multiply", 0.5)]),
    eff("Late", "Instant", at=5.55, mods=[("Health", "AddPost", 3.0)]),
]
mixed = world(mixed_effects, {"Health": 1000.0, "MaxHealth": 1000.0},
              {"Health": {"min": 0, "max": "MaxHealth"}})
by_step = {ts: S.simulate(mixed, 6.0, ts) for ts in (0.05, 0.1, 0.25, 1.0)}
whole = [(r["time"], r["Health"], r["MaxHealth"]) for r in by_step[1.0]]
for ts in (0.05, 0.1, 0.25):
    sampled = [(r["time"], r["Health"], r["MaxHealth"]) for r in by_step[ts]
               if r["time"] == int(r["time"])]
    check(f"--timestep {ts} agrees with --timestep 1 at every whole second",
          sampled == whole, f"got {sampled} vs {whole}")
# Pin the actual numbers, so "all four agree" cannot mean "all four are wrong".
# t=0.3,0.6: 980. t=0.9: Set 500, then the tick -> 490. t=1.0: 490.
check("the Override at t=0.9 lands between the ticks around it (490 at t=1)",
      col(by_step[1.0], 1.0, "Health") == 490.0,
      f"got {col(by_step[1.0], 1.0, 'Health')}")
events_by_step = {ts: "; ".join(r["events"] for r in rows if r["events"])
                  for ts, rows in by_step.items()}
check("the event sequence is identical at every timestep",
      len(set(events_by_step.values())) == 1)
check("a coarse row lists its events chronologically",
      by_step[1.0][1]["events"] == "tick:Dot; tick:Dot; apply:Set; tick:Dot",
      f"got {by_step[1.0][1]['events']!r}")
tr_mixed = S.run_trace(mixed, 6.0)
check("every sampled row equals the trace's state at that instant",
      all(r[n] == round(tr_mixed.value_at(n, r["time"]), 4)
          for r in by_step[0.05] for n in ("Health", "MaxHealth")))
# Listing the effects in another order changes nothing, because every apply_at
# here is distinct: only applications at the SAME instant fall back to list order.
for label, order in (("reversed", mixed_effects[::-1]),
                     ("rotated", mixed_effects[3:] + mixed_effects[:3])):
    other = dict(mixed, effects=order)
    check(f"effects listed {label}: identical rows at --timestep 1",
          S.simulate(other, 6.0, 1.0) == by_step[1.0])
    check(f"effects listed {label}: identical rows at --timestep 0.05",
          S.simulate(other, 6.0, 0.05) == by_step[0.05])
before = copy.deepcopy(mixed)
S.run_trace(mixed, 6.0)
S.simulate(mixed, 6.0, 0.5)
check("a run does not mutate the config it was given", mixed == before)

print("== 17. Order of events at one instant ==")
# Applications first: a heal landing on the instant a MaxHealth buff expires is
# written while the buff still holds, so the Base reaches 150.
at_expiry = world(
    [eff("Buff", "HasDuration", duration=5.0, mods=[("MaxHealth", "Add", 50.0)]),
     eff("Heal", "Instant", at=5.0, mods=[("Health", "Add", 50.0)])],
    {"Health": 100.0, "MaxHealth": 100.0}, {"Health": {"min": 0, "max": "MaxHealth"}})
tr = S.run_trace(at_expiry, 6.0)
check("an application at an expiry instant runs before the expiry",
      [(e.kind, e.effect) for e in tr.events][1:] == [("apply", "Heal"), ("expire", "Buff")]
      and tr.base_values_at(5.0)["Health"] == 150.0,
      f"got {[(e.kind, e.effect) for e in tr.events]} base {tr.base_values_at(5.0)}")
# Applications before executions: an Instant on a tick instant is applied first.
tr = S.run_trace(world([
    eff("Dot", "Infinite", period=1.0, mods=[("Health", "Add", -10.0)]),
    eff("Set", "Instant", at=2.0, mods=[("Health", "Override", 500.0)])]), 2.0)
check("an application at a tick instant runs before the execution (490, not 500)",
      tr.value_at("Health", 2.0) == 490.0, f"got {tr.value_at('Health', 2.0)}")
# Executions run in APPLICATION order, not list order. A is applied first (t=0)
# but listed second; both execute at t=1.5. A sets 500, then B subtracts 10.
tr = S.run_trace(world([
    eff("B", "Infinite", at=0.5, period=1.0, mods=[("Health", "Add", -10.0)]),
    eff("A", "Infinite", at=0.0, period=1.5, mods=[("Health", "Override", 500.0)])]),
    1.5)
check("executions at one instant run in application order (490, not 500)",
      tr.value_at("Health", 1.5) == 490.0
      and [(e.kind, e.effect) for e in tr.events][-2:] == [("tick", "A"), ("tick", "B")],
      f"got {tr.value_at('Health', 1.5)} {[(e.kind, e.effect) for e in tr.events]}")
# Applications at the same instant fall back to list order.
tr = S.run_trace(world([
    eff("First", "Instant", at=1.0, mods=[("Health", "Override", 500.0)]),
    eff("Second", "Instant", at=1.0, mods=[("Health", "Add", -10.0)])]), 1.0)
check("same-instant applications run in list order (490)",
      tr.value_at("Health", 1.0) == 490.0, f"got {tr.value_at('Health', 1.0)}")
# Every execution at an instant precedes every expiry at it, across effects, even
# when the expiring effect was applied first. X holds Cap at 10 until t=2; Y's
# +50 execution at t=2 is therefore still clamped to 10. Expiry-first would
# write 50.
tr = S.run_trace(world([
    eff("X", "HasDuration", at=0.0, duration=2.0, mods=[("Cap", "Add", -90.0)]),
    eff("Y", "HasDuration", at=1.0, duration=1.0, period=1.0,
        mods=[("Health", "Add", 50.0)])],
    {"Health": 0.0, "Cap": 100.0}, {"Health": {"min": 0, "max": "Cap"}}), 3.0)
check("an execution precedes another effect's expiry at the same instant",
      [(e.kind, e.effect) for e in tr.events][-3:]
      == [("tick", "Y"), ("expire", "X"), ("expire", "Y")]
      and tr.base_values_at(3.0)["Health"] == 10.0,
      f"got {[(e.kind, e.effect) for e in tr.events]} {tr.base_values_at(3.0)}")

print("== 18. A base write re-clamps the stored Base first (spec 5.4) ==")
# The review's over-cap case. Heal to 150 under a +50 MaxHealth buff; the buff
# expires leaving Base 150 behind a displayed 100. A 30-point hit must be seen.
def overcap(hit):
    return world(
        [eff("Buff", "HasDuration", duration=5.0, mods=[("MaxHealth", "Add", 50.0)]),
         eff("Heal", "Instant", at=1.0, mods=[("Health", "Add", 50.0)]),
         hit],
        {"Health": 100.0, "MaxHealth": 100.0},
        {"Health": {"min": 0, "max": "MaxHealth"}})

tr = S.run_trace(overcap(eff("Hit", "Instant", at=7.0,
                             mods=[("Health", "Add", -30.0)])), 10.0)
check("healed to 150 while buffed", tr.value_at("Health", 1.0) == 150.0)
check("after expiry: displays 100, Base still 150 (nothing wrote it)",
      tr.value_at("Health", 6.0) == 100.0 and tr.base_values_at(6.0)["Health"] == 150.0,
      f"got {tr.value_at('Health', 6.0)} / {tr.base_values_at(6.0)['Health']}")
check("the -30 hit is visible: 150 -> 100 -> 70",
      tr.value_at("Health", 7.0) == 70.0 and tr.base_values_at(7.0)["Health"] == 70.0,
      f"got {tr.value_at('Health', 7.0)} / {tr.base_values_at(7.0)['Health']}")
for ts in (0.05, 0.1, 1.0):
    rows = S.simulate(overcap(eff("Hit", "Instant", at=7.0,
                                  mods=[("Health", "Add", -30.0)])), 10.0, ts)
    check(f"over-cap hit visible at --timestep {ts}",
          [col(rows, t, "Health") for t in (1.0, 6.0, 7.0, 10.0)]
          == [150.0, 100.0, 70.0, 70.0])
# The same rule at the other two base-write sites.
tr = S.run_trace(overcap(eff("Bleed", "HasDuration", at=6.0, duration=1.0, period=1.0,
                             mods=[("Health", "Add", -30.0)])), 10.0)
check("periodic execution: the hit is visible (70)",
      tr.value_at("Health", 7.0) == 70.0, f"got {tr.value_at('Health', 7.0)}")
tr = S.run_trace(overcap(eff("Bleed", "HasDuration", at=7.0, duration=1.0, period=5.0,
                             execute_on_application=True,
                             mods=[("Health", "Add", -30.0)])), 10.0)
check("execution on application: the hit is visible (70)",
      tr.value_at("Health", 7.0) == 70.0, f"got {tr.value_at('Health', 7.0)}")
# ...and for the other operations: -50% of what is displayed, not of the hidden 150.
tr = S.run_trace(overcap(eff("Halve", "Instant", at=7.0,
                             mods=[("Health", "Multiply", 0.5)])), 10.0)
check("Instant Multiply scales the re-clamped Base (50, not 75)",
      tr.value_at("Health", 7.0) == 50.0, f"got {tr.value_at('Health', 7.0)}")
# The leading clamp uses the bounds as they are AT THE WRITE: while the buff still
# holds, 150 is in bounds and the hit comes off 150.
tr = S.run_trace(overcap(eff("Hit", "Instant", at=3.0,
                             mods=[("Health", "Add", -30.0)])), 10.0)
check("a hit while the buff holds comes off 150 (120)",
      tr.value_at("Health", 3.0) == 120.0, f"got {tr.value_at('Health', 3.0)}")
# Only the written attribute is re-clamped: a write to Mana leaves Health's
# over-cap Base alone.
tr = S.run_trace(world(
    [eff("Buff", "HasDuration", duration=5.0, mods=[("MaxHealth", "Add", 50.0)]),
     eff("Heal", "Instant", at=1.0, mods=[("Health", "Add", 50.0)]),
     eff("Sip", "Instant", at=7.0, mods=[("Mana", "Add", -5.0)])],
    {"Health": 100.0, "MaxHealth": 100.0, "Mana": 50.0},
    {"Health": {"min": 0, "max": "MaxHealth"}}), 10.0)
check("a write to another attribute does not re-clamp this one (Base stays 150)",
      tr.base_values_at(7.0) == {"Health": 150.0, "MaxHealth": 100.0, "Mana": 45.0},
      f"got {tr.base_values_at(7.0)}")
# A temporary MaxHealth DEBUFF with no hit still recovers: no write, no clamp.
tr = S.run_trace(world(
    [eff("Curse", "HasDuration", at=1.0, duration=3.0,
         mods=[("MaxHealth", "Multiply", 0.5)])],
    {"Health": 100.0, "MaxHealth": 100.0},
    {"Health": {"min": 0, "max": "MaxHealth"}}), 6.0)
check("temporary MaxHealth debuff, no hit: 50 while cursed, 100 after",
      tr.value_at("Health", 2.0) == 50.0 and tr.value_at("Health", 4.0) == 100.0
      and tr.base_values_at(4.0)["Health"] == 100.0,
      f"got {tr.value_at('Health', 2.0)} / {tr.value_at('Health', 4.0)}")
# The leading clamp also runs against a raised minimum.
tr = S.run_trace(world(
    [eff("Ward", "HasDuration", duration=5.0, mods=[("Floor", "Add", 40.0)]),
     eff("Hit", "Instant", at=1.0, mods=[("Health", "Add", -15.0)])],
    {"Health": 10.0, "Floor": 0.0}, {"Health": {"min": "Floor"}}), 10.0)
check("a raised minimum: Base 10 -> 40 -> 25 -> clamped to 40 while warded",
      tr.base_values_at(1.0)["Health"] == 40.0 and tr.value_at("Health", 6.0) == 40.0,
      f"got {tr.base_values_at(1.0)} / {tr.value_at('Health', 6.0)}")

# On a PERIODIC effect a Multiply is a Current-Value modifier, not a base write
# (5.2), so an execution must not re-clamp the Base it merely modifies. Here the
# periodic effect writes Mana and only multiplies Health; Health's over-cap Base
# of 150 must survive it.
tr = S.run_trace(world(
    [eff("Buff", "HasDuration", duration=5.0, mods=[("MaxHealth", "Add", 50.0)]),
     eff("Heal", "Instant", at=1.0, mods=[("Health", "Add", 50.0)]),
     eff("Chill", "HasDuration", at=6.0, duration=2.0, period=1.0,
         mods=[("Health", "Multiply", 0.9), ("Mana", "Add", -5.0)])],
    {"Health": 100.0, "MaxHealth": 100.0, "Mana": 50.0},
    {"Health": {"min": 0, "max": "MaxHealth"}}), 10.0)
check("a periodic Multiply target is not re-clamped by the execution",
      tr.base_values_at(8.0) == {"Health": 150.0, "MaxHealth": 100.0, "Mana": 40.0},
      f"got {tr.base_values_at(8.0)}")

print("== 19. A non-periodic HasDuration modifier is temporary ==")
# `Add -10` with a duration and no period is a Current-Value modifier: it comes
# back at expiry and never touches the Base. A damage-over-time needs a `period`.
burn = world([eff("Burning", "HasDuration", at=1.0, duration=3.0,
                  mods=[("Health", "Add", -10.0)])], {"Health": 100.0})
tr = S.run_trace(burn, 6.0)
check("-10 while active", tr.value_at("Health", 1.0) == 90.0
      and tr.value_at("Health", 3.9) == 90.0)
check("returns at expiry", tr.value_at("Health", 4.0) == 100.0)
check("the Base never changed",
      all(e.base_values["Health"] == 100.0 for e in tr.events))
check("no execution happened", tr.tick_count() == 0)

print("== 20. RunInMerge: one logical instance, the end time extends ==")
def merged(times, duration=8.0, **kw):
    return world([eff("Shield", "HasDuration", at=t, duration=duration,
                      execution_policy="RunInMerge",
                      mods=[("Armor", "Multiply", 1.5), ("Health", "Add", -1.0)],
                      **kw) for t in times],
                 {"Health": 1000.0, "Armor": 10.0})

tr = S.run_trace(merged((0.0, 2.0, 4.0), period=3.0, execute_on_application=True,
                        granted_tags=["State.Shielded"]), 20.0)
check("applications at 0, 2, 4 of an 8 s effect: one instance ending at 12",
      [(e.kind, e.time) for e in tr.events if e.kind != "tick"]
      == [("apply", 0.0), ("merge", 2.0), ("merge", 4.0), ("expire", 12.0)],
      f"got {[(e.kind, e.time) for e in tr.events if e.kind != 'tick']}")
check("the modifier is held once, not once per application (15, not 22.5 or 33.75)",
      tr.value_at("Armor", 5.0) == 15.0 and tr.value_at("Armor", 11.9) == 15.0
      and tr.value_at("Armor", 12.0) == 10.0,
      f"got {tr.value_at('Armor', 5.0)}")
check("the period timer is not reset and nothing re-executes on application",
      [t for k, t in kinds(tr) if k == "tick"] == [0.0, 3.0, 6.0, 9.0, 12.0],
      f"got {[t for k, t in kinds(tr) if k == 'tick']}")
check("the tag is granted once and released at the merged end",
      tr.tag_count("State.Shielded", 5.0) == 1
      and tr.tag_count("State.Shielded", 11.9) == 1
      and tr.tag_counts_at(12.0) == {}, f"got {tr.tag_counts_at(5.0)}")
# End = max(current end, now + new duration): a shorter re-application never
# shortens the instance.
tr = S.run_trace(world([
    eff("Shield", "HasDuration", at=0.0, duration=10.0, execution_policy="RunInMerge",
        mods=[("Armor", "Add", 5.0)]),
    eff("Shield", "HasDuration", at=1.0, duration=2.0, execution_policy="RunInMerge",
        mods=[("Armor", "Add", 5.0)])], {"Armor": 10.0}), 20.0)
check("a shorter re-application does not shorten the instance (ends at 10)",
      [(e.kind, e.time) for e in tr.events]
      == [("apply", 0.0), ("merge", 1.0), ("expire", 10.0)], f"got {kinds(tr)}")
# The superseded expiry must not fire: at t=8 the instance is still running.
tr = S.run_trace(merged((0.0, 4.0)), 20.0)
check("the superseded expiry at t=8 does nothing; the instance ends at 12",
      tr.value_at("Armor", 8.0) == 15.0 and tr.count("expire") == 1
      and tr.count("expire", until=11.9) == 0, f"got {kinds(tr)}")
# A re-application landing exactly on the end instant still merges (applications
# run before expiries), and one after the end starts a fresh instance.
tr = S.run_trace(merged((0.0, 8.0)), 30.0)
check("re-application exactly at the end instant merges (ends at 16)",
      [(e.kind, e.time) for e in tr.events]
      == [("apply", 0.0), ("merge", 8.0), ("expire", 16.0)], f"got {kinds(tr)}")
tr = S.run_trace(merged((0.0, 9.0), period=3.0, execute_on_application=True), 30.0)
check("re-application after the end starts a new instance, executing on application",
      [(e.kind, e.time) for e in tr.events if e.kind != "tick"]
      == [("apply", 0.0), ("expire", 8.0), ("apply", 9.0), ("expire", 17.0)]
      and [t for k, t in kinds(tr) if k == "tick"]
      == [0.0, 3.0, 6.0, 9.0, 12.0, 15.0], f"got {kinds(tr)}")
# An extended instance keeps executing on its ORIGINAL cadence past the old end.
tr = S.run_trace(world([
    eff("Regen", "HasDuration", at=0.0, duration=2.0, period=1.5,
        execution_policy="RunInMerge", mods=[("Health", "Add", 1.0)]),
    eff("Regen", "HasDuration", at=1.0, duration=5.0, period=1.5,
        execution_policy="RunInMerge", mods=[("Health", "Add", 1.0)])]), 20.0)
check("executions continue on the original cadence after an extension",
      [t for k, t in kinds(tr) if k == "tick"] == [1.5, 3.0, 4.5, 6.0]
      and tr.count("expire", until=6.0) == 1, f"got {kinds(tr)}")
# §9.6: the latest application's magnitudes replace the instance's, as when it is
# made at another level. The latest, not the largest and not the sum.
def shield(at, value):
    return eff("Shield", "HasDuration", at=at, duration=8.0, execution_policy="RunInMerge",
               mods=[("Armor", "Add", value)])
tr = S.run_trace(world([shield(0.0, 5.0), shield(2.0, 20.0), shield(4.0, 10.0)],
                       {"Armor": 10.0}), 20.0)
check("a merge replaces the magnitude with the latest application's",
      [tr.value_at("Armor", t) for t in (1.0, 3.0, 5.0, 11.9, 12.0)]
      == [15.0, 30.0, 20.0, 20.0, 10.0],
      f"got {[tr.value_at('Armor', t) for t in (1.0, 3.0, 5.0, 11.9, 12.0)]}")
def regen(at, value):
    return eff("Regen", "HasDuration", at=at, duration=4.0, period=1.0,
               execution_policy="RunInMerge", mods=[("Health", "Add", value)])
tr = S.run_trace(world([regen(0.0, 1.0), regen(1.5, 10.0)]), 20.0)
check("executions after a merge write the latest magnitude, on the old schedule",
      [t for k, t in kinds(tr) if k == "tick"] == [1.0, 2.0, 3.0, 4.0, 5.0]
      and tr.base_values_at(1.0)["Health"] == 1001.0
      and tr.base_values_at(6.0)["Health"] == 1041.0, f"got {tr.base_values_at(6.0)}")
# The merged instance keeps its place among the modifiers: an Override tie with an
# effect applied after it is still won by that later effect (§5.3).
tr = S.run_trace(world([
    eff("Brand", "HasDuration", at=0.0, duration=8.0, execution_policy="RunInMerge",
        mods=[("Armor", "Override", 50.0)]),
    eff("Seal", "HasDuration", at=1.0, duration=20.0, mods=[("Armor", "Override", 70.0)]),
    eff("Brand", "HasDuration", at=2.0, duration=8.0, execution_policy="RunInMerge",
        mods=[("Armor", "Override", 60.0)])], {"Armor": 10.0}), 30.0)
check("a merge at a new magnitude does not make the instance the last applied",
      tr.value_at("Armor", 0.5) == 50.0 and tr.value_at("Armor", 3.0) == 70.0,
      f"got {tr.value_at('Armor', 3.0)}")
# Infinite on either side: the merged instance has no end.
for label, first, second in (
    ("a timed instance merged with an Infinite application",
     {"duration_policy": "HasDuration", "duration": 3.0}, {"duration_policy": "Infinite"}),
    ("an Infinite instance merged with a timed application",
     {"duration_policy": "Infinite"}, {"duration_policy": "HasDuration", "duration": 3.0}),
):
    entries = []
    for at, shape in ((0.0, first), (1.0, second)):
        entry = eff("Aura", "Infinite", at=at, mods=[("Armor", "Add", 5.0)],
                    execution_policy="RunInMerge")
        entry.update(shape)
        entries.append(entry)
    tr = S.run_trace(world(entries, {"Armor": 10.0}), 50.0)
    check(f"{label} never expires",
          [e.kind for e in tr.events] == ["apply", "merge"]
          and tr.value_at("Armor", 50.0) == 15.0, f"got {kinds(tr)}")
# Tick-at-expiry must survive float noise between two differently-derived times.
# Here the 8th execution is at 11490552.3 + 8 x 0.8 = 11490558.700000001 and the
# merged end is 11490557.1 + 1.6 = 11490558.7 — one ulp earlier, at a magnitude
# where the ordering grid can no longer absorb it. The execution is snapped onto
# the end instant when scheduled, so it still runs before the expiry.
tr = S.run_trace(world([
    eff("Regen", "HasDuration", at=11490552.3, duration=5.0, period=0.8,
        execution_policy="RunInMerge", mods=[("Health", "Add", 1.0)]),
    eff("Regen", "HasDuration", at=11490557.1, duration=1.6, period=0.8,
        execution_policy="RunInMerge", mods=[("Health", "Add", 1.0)])]), 11490570.0)
check("an execution one ulp past the merged end still runs before the expiry",
      tr.tick_count("Regen") == 8
      and [e.kind for e in tr.events][-2:] == ["tick", "expire"]
      and tr.events[-2].time == tr.events[-1].time == 11490557.1 + 1.6,
      f"got {tr.tick_count('Regen')} ticks, tail {kinds(tr)[-2:]}")
# Merging is per effect name: a different effect is a different instance.
tr = S.run_trace(world([
    eff("A", "HasDuration", duration=5.0, execution_policy="RunInMerge",
        mods=[("Armor", "Add", 5.0)]),
    eff("B", "HasDuration", at=1.0, duration=5.0, execution_policy="RunInMerge",
        mods=[("Armor", "Add", 5.0)])], {"Armor": 10.0}), 3.0)
check("the instance key is the effect name: A and B do not merge",
      tr.count("merge") == 0 and tr.value_at("Armor", 2.0) == 20.0)

print("== 21. RunInParallel, RunInSequence and max_instances ==")
def stacked(times, policy=None, cap=None, duration=8.0):
    extra = {}
    if policy:
        extra["execution_policy"] = policy
    if cap is not None:
        extra["max_instances"] = cap
    return world([eff("Fury", "HasDuration", at=t, duration=duration,
                      mods=[("Power", "Add", 10.0)], granted_tags=["State.Fury"],
                      **extra) for t in times], {"Power": 0.0})

tr = S.run_trace(stacked((0.0, 2.0, 4.0)), 20.0)
check("RunInParallel is the default: three instances, magnitude x3 at t=5",
      tr.value_at("Power", 5.0) == 30.0, f"got {tr.value_at('Power', 5.0)}")
check("each instance keeps its own timer (expiries at 8, 10, 12)",
      [t for k, t in kinds(tr) if k == "expire"] == [8.0, 10.0, 12.0])
check("each expiry removes only its own instance's modifier (20, 10, 0)",
      [tr.value_at("Power", t) for t in (8.0, 10.0, 12.0)] == [20.0, 10.0, 0.0],
      f"got {[tr.value_at('Power', t) for t in (8.0, 10.0, 12.0)]}")
check("the tag is ref-counted: 3 at t=5, 2 at t=8, 1 at t=10, gone at t=12",
      [tr.tag_count("State.Fury", t) for t in (5.0, 8.0, 10.0, 12.0)] == [3, 2, 1, 0],
      f"got {[tr.tag_count('State.Fury', t) for t in (5.0, 8.0, 10.0, 12.0)]}")
check("a tag at zero is absent, not present with count 0",
      tr.tag_counts_at(12.0) == {} and tr.tag_counts_at(-1.0) == {})
tr = S.run_trace(stacked((0.0, 2.0, 4.0, 9.0), cap=2), 20.0)
check("max_instances 2: the third application fails, a later one succeeds",
      [(e.kind, e.time) for e in tr.events]
      == [("apply", 0.0), ("apply", 2.0), ("rejected", 4.0), ("expire", 8.0),
          ("apply", 9.0), ("expire", 10.0), ("expire", 17.0)], f"got {kinds(tr)}")
check("the failed application contributes nothing",
      tr.value_at("Power", 5.0) == 20.0 and tr.tag_count("State.Fury", 5.0) == 2)
check("max_instances 1 admits exactly one",
      S.run_trace(stacked((0.0, 1.0), cap=1), 5.0).count("rejected") == 1)
rows = S.simulate(stacked((0.0, 2.0, 4.0), cap=2), 5.0, 1.0)
check("a rejected application is named in the events column",
      col(rows, 4.0, "events") == "rejected:Fury", f"got {col(rows, 4.0, 'events')!r}")

tr = S.run_trace(stacked((0.0, 2.0, 4.0), policy="RunInSequence"), 30.0)
check("RunInSequence: instances run one after another (0-8, 8-16, 16-24)",
      [(e.kind, e.time) for e in tr.events]
      == [("apply", 0.0), ("queued", 2.0), ("queued", 4.0), ("expire", 8.0),
          ("apply", 8.0), ("expire", 16.0), ("apply", 16.0), ("expire", 24.0)],
      f"got {kinds(tr)}")
check("only one instance contributes at a time",
      [tr.value_at("Power", t) for t in (5.0, 8.0, 12.0, 20.0, 24.0)]
      == [10.0, 10.0, 10.0, 10.0, 0.0])
check("the tag is held continuously across the hand-over, count 1",
      [tr.tag_count("State.Fury", t) for t in (5.0, 8.0, 16.0, 24.0)] == [1, 1, 1, 0])
tr = S.run_trace(stacked((0.0, 2.0, 4.0), policy="RunInSequence", cap=2), 30.0)
check("RunInSequence cap counts queued + active: the third fails",
      [(e.kind, e.time) for e in tr.events if e.kind in ("queued", "rejected")]
      == [("queued", 2.0), ("rejected", 4.0)]
      and [t for k, t in kinds(tr) if k == "expire"] == [8.0, 16.0], f"got {kinds(tr)}")
# The queue is first-in first-out: the 1 s application queued at t=1 runs before
# the 5 s one queued at t=2.
tr = S.run_trace(world([
    eff("Stun", "HasDuration", at=at, duration=d, execution_policy="RunInSequence",
        mods=[("Power", "Add", 1.0)]) for at, d in ((0.0, 2.0), (1.0, 1.0), (2.0, 5.0))],
    {"Power": 0.0}), 20.0)
check("queued applications start in the order they were applied (ends at 2, 3, 8)",
      [t for k, t in kinds(tr) if k == "expire"] == [2.0, 3.0, 8.0], f"got {kinds(tr)}")
check("an application at the instant the running one ends is queued, then started",
      [(e.kind, e.time) for e in tr.events][2:5]
      == [("queued", 2.0), ("expire", 2.0), ("apply", 2.0)], f"got {kinds(tr)}")
# A queued periodic instance starts its own timers when it starts.
tr = S.run_trace(world([
    eff("Chan", "HasDuration", at=t, duration=2.0, period=1.0,
        execute_on_application=True, execution_policy="RunInSequence",
        mods=[("Health", "Add", -1.0)]) for t in (0.0, 0.5)]), 10.0)
check("a queued instance's period and duration start when it starts",
      [t for k, t in kinds(tr) if k == "tick"] == [0.0, 1.0, 2.0, 2.0, 3.0, 4.0]
      and [t for k, t in kinds(tr) if k == "expire"] == [2.0, 4.0], f"got {kinds(tr)}")
check("RunInSequence with nothing running starts at once",
      kinds(S.run_trace(stacked((1.0,), policy="RunInSequence"), 2.0))
      == [("apply", 1.0)])
check("RunInMerge with nothing running starts at once",
      kinds(S.run_trace(stacked((1.0,), policy="RunInMerge"), 2.0))
      == [("apply", 1.0)])
tr = S.run_trace(world([
    eff("Aura", "Infinite", mods=[("Power", "Add", 1.0)], granted_tags=["A", "B"]),
    eff("Glow", "Infinite", at=1.0, mods=[("Power", "Add", 1.0)],
        granted_tags=["B"])], {"Power": 0.0}), 5.0)
check("tags from different effects share one count per tag",
      tr.tag_counts_at(0.5) == {"A": 1, "B": 1} and tr.tag_counts_at(1.0) == {"A": 1, "B": 2})
check("values_at before the first event is the initial state",
      S.run_trace(burn, 6.0).values_at(0.5) == {"Health": 100.0}
      and S.run_trace(burn, 6.0).base_values_at(0.5) == {"Health": 100.0})
check("the trace stops at the requested duration",
      S.run_trace(poison, 3.0).tick_count() == 3
      and S.run_trace(poison, 3.0).duration == 3.0)

print("== 22. Missing fields, non-finite numbers and non-boolean flags ==")
MODS = [("Health", "Add", -1.0)]
def bad_effect(label, entry, *needles):
    expect_cfg_error(label, lambda: S.run_trace(world([entry]), 5.0), *needles)

no_policy = eff("Poison", "Instant", mods=MODS, duration=5.0)
del no_policy["duration_policy"]
bad_effect("a missing duration_policy is an error, not an Instant",
           no_policy, "'Poison'", "missing required 'duration_policy'")
bad_effect("HasDuration with no duration is an error, not duration 0",
           eff("Buff", "HasDuration", mods=MODS),
           "'Buff'", "missing required 'duration'")
check("Infinite and Instant need no duration",
      S.run_trace(world([eff("A", "Infinite", mods=MODS),
                         eff("B", "Instant", mods=MODS)]), 1.0).count("apply") == 2)
NAN, INF = float("nan"), float("inf")
for field_name, value in (("duration", NAN), ("duration", INF), ("period", NAN),
                          ("period", INF), ("apply_at", NAN), ("apply_at", -INF)):
    entry = eff("E", "HasDuration", mods=MODS, duration=5.0, period=1.0)
    entry["apply_at" if field_name == "apply_at" else field_name] = value
    bad_effect(f"{field_name}: {value!r} rejected", entry, field_name, "finite")
for value in (NAN, INF, -INF):
    bad_effect(f"modifier value {value!r} rejected",
               eff("E", "Instant", mods=[("Health", "Add", value)]),
               "modifier value", "finite")
    expect_cfg_error(f"attribute initial value {value!r} rejected",
                     lambda: S.run_trace({"attributes": {"Health": value},
                                          "effects": []}, 1.0),
                     "'Health'", "finite")
    for side in ("min", "max"):
        expect_cfg_error(f"clamp {side} {value!r} rejected",
                         lambda: S.run_trace(world([], clamping={
                             "Health": {side: value}}), 1.0),
                         "'Health'", side, "finite")
    for key in ("duration", "timestep"):
        expect_cfg_error(f"simulation.{key} {value!r} rejected",
                         lambda: S.run_trace(dict(world([]), simulation={key: value}),
                                             1.0),
                         f"simulation: {key}", "finite")
    expect_cfg_error(f"simulate(duration={value!r}) rejected",
                     lambda: S.simulate(world([]), value, 1.0), "duration", "finite")
    expect_cfg_error(f"simulate(timestep={value!r}) rejected",
                     lambda: S.simulate(world([]), 1.0, value), "timestep", "finite")
    expect_cfg_error(f"run_trace(duration={value!r}) rejected",
                     lambda: S.run_trace(world([]), value), "duration", "finite")
expect_cfg_error("an integer too large for a float is rejected, not OverflowError",
                 lambda: S.run_trace({"attributes": {"Health": 10 ** 400},
                                      "effects": []}, 1.0), "finite")
bad_effect("an oversized integer modifier value is rejected",
           eff("E", "Instant", mods=[("Health", "Add", 10 ** 400)]), "finite")
expect_cfg_error("simulate(timestep=0) rejected",
                 lambda: S.simulate(world([]), 1.0, 0), "timestep must be > 0")
expect_cfg_error("simulate(duration=-1) rejected",
                 lambda: S.simulate(world([]), -1, 1.0), "duration must be >= 0")
expect_cfg_error("run_trace(duration=-1) rejected",
                 lambda: S.run_trace(world([]), -1), "duration must be >= 0")
expect_cfg_error("simulate(timestep=True) rejected",
                 lambda: S.simulate(world([]), 1.0, True), "timestep")
check("simulate(duration=0) is one row", len(S.simulate(world([]), 0, 1.0)) == 1)
check("run_trace(duration=0) still runs the events at t=0",
      S.run_trace(world([eff("B", "Instant", mods=MODS)]), 0).count("apply") == 1)
for flag in ("true", "false", 1, 0, None, "yes", [True]):
    bad_effect(f"execute_on_application: {flag!r} rejected (not a boolean)",
               eff("E", "HasDuration", mods=MODS, duration=5.0, period=1.0,
                   execute_on_application=flag),
               "execute_on_application must be true or false", repr(flag))
for flag in (True, False):
    check(f"execute_on_application: {flag!r} accepted",
          S.run_trace(world([eff("E", "HasDuration", mods=MODS, duration=5.0,
                                 period=1.0, execute_on_application=flag)]),
                      0.0).tick_count() == int(flag))
bad_effect("an unknown execution_policy is rejected",
           eff("E", "Infinite", mods=MODS, execution_policy="Stack"),
           "execution_policy 'Stack'", "RunInMerge")
bad_effect("execution_policy matching is case-sensitive",
           eff("E", "Infinite", mods=MODS, execution_policy="runinmerge"),
           "execution_policy 'runinmerge'")
for cap in (0, -1, True, 1.5, "2"):
    bad_effect(f"max_instances {cap!r} rejected",
               eff("E", "Infinite", mods=MODS, max_instances=cap),
               "max_instances must be an integer >= 1", repr(cap))
for tags in ("State.X", [1], [""], {"a": 1}, None):
    bad_effect(f"granted_tags {tags!r} rejected",
               eff("E", "Infinite", mods=MODS, granted_tags=tags),
               "granted_tags must be a list of tag names")
bad_effect("granted_tags on an Instant effect is rejected",
           eff("E", "Instant", mods=MODS, granted_tags=["State.X"]),
           "granted_tags on an Instant effect")
check("an empty granted_tags on an Instant effect is fine",
      S.run_trace(world([eff("E", "Instant", mods=MODS, granted_tags=[])]),
                  1.0).count("apply") == 1)
# A period the time resolution does not exceed is rejected at application (§9.1
# test 6), so it schedules nothing and cannot hang the run.
tr = S.run_trace(world([eff("E", "Infinite", mods=MODS, period=1e-11)]), 1.0)
check("a period too small to advance the schedule is rejected, not a hang",
      kinds(tr, "E") == [("rejected", 0.0)], f"got {kinds(tr, 'E')}")
tr = S.run_trace(world([eff("E", "Infinite", at=1e12, mods=MODS, period=1e-5)]), 2e12)
check("...including at a time so large that adding the period is a no-op",
      kinds(tr, "E") == [("rejected", 1e12)], f"got {kinds(tr, 'E')}")
real_max_events, real_max_rows = S.MAX_EVENTS, S.MAX_ROWS
S.MAX_EVENTS = 50
try:
    expect_cfg_error("an event flood is reported instead of ground through",
                     lambda: S.run_trace(world([eff("E", "Infinite", mods=MODS,
                                                    period=0.01)]), 5.0),
                     "exceeds 50 events")
    check("exactly MAX_EVENTS events is still allowed",
          len(S.run_trace(world([eff("E", "Infinite", mods=MODS, period=0.1)]),
                          4.9).events) == 50)
finally:
    S.MAX_EVENTS = real_max_events
S.MAX_ROWS = 10
try:
    expect_cfg_error("an absurd row count is reported",
                     lambda: S.simulate(world([]), 100.0, 1.0), "rows", "limit 10")
    check("exactly MAX_ROWS steps is still allowed",
          len(S.simulate(world([]), 10.0, 1.0)) == 11)
finally:
    S.MAX_ROWS = real_max_rows

print("== 23. The CLI reports bad input as `error:` + exit 2, never a traceback ==")
def cli(*args, config_text=None):
    """Run the simulator CLI; returns (exit code, stdout, stderr)."""
    with tempfile.TemporaryDirectory() as tmp:
        argv = [sys.executable, S.__file__]
        if config_text is not None:
            path = os.path.join(tmp, "config.yaml")
            with open(path, "w", encoding="utf-8") as f:
                f.write(config_text)
            argv += ["--config", path]
        argv += [a.replace("{tmp}", tmp) for a in args]
        proc = subprocess.run(argv, capture_output=True, text=True, timeout=60)
        return proc.returncode, proc.stdout, proc.stderr

GOOD = """
attributes: {Health: 100.0}
effects:
  - name: Poison
    apply_at: 0.0
    duration_policy: HasDuration
    duration: 3.0
    period: 1.0
    modifiers: [{attribute: Health, operation: Add, value: -5.0}]
simulation: {duration: 4.0, timestep: 1.0}
"""
for label, args, text, needle in (
    ("missing config file", ("--config", "{tmp}/absent.yaml"), None, "cannot read config"),
    ("config path is a directory", ("--config", "{tmp}"), None, "cannot read config"),
    ("malformed YAML", (), "attributes: {Health: [1, 2\n", "not valid YAML"),
    ("empty config file", (), "", "config must be a mapping"),
    ("--timestep nan", ("--timestep", "nan"), GOOD, "--timestep must be a finite number"),
    ("--timestep inf", ("--timestep", "inf"), GOOD, "--timestep must be a finite number"),
    ("--timestep 0", ("--timestep", "0"), GOOD, "--timestep must be > 0"),
    ("--duration nan", ("--duration", "nan"), GOOD, "--duration must be a finite number"),
    ("--duration -1", ("--duration", "-1"), GOOD, "--duration must be >= 0"),
    ("YAML .nan attribute", (), GOOD.replace("100.0", ".nan"), "must be finite"),
    ("YAML .inf duration", (), GOOD.replace("duration: 3.0", "duration: .inf"),
     "duration must be finite"),
    ("missing duration_policy", (), GOOD.replace("    duration_policy: HasDuration\n", ""),
     "missing required 'duration_policy'"),
    ("quoted boolean flag", (),
     GOOD.replace("period: 1.0", "period: 1.0\n    execute_on_application: 'true'"),
     "execute_on_application must be true or false"),
    ("unwritable --output", ("--output", "{tmp}/no/such/dir/out.csv"), GOOD,
     "cannot write"),
):
    code, out, err = cli(*args, config_text=text)
    check(f"CLI {label}: exit 2, one `error:` line, no traceback",
          code == 2 and err.startswith("error: ") and needle in err
          and "Traceback" not in err and len(err.strip().splitlines()) == 1
          and out == "",
          f"exit {code}, stderr {err!r}, stdout {out[:60]!r}")
code, out, err = cli(config_text=GOOD)
check("CLI good config: exit 0 and a table with the final value",
      code == 0 and err == "" and out.strip().splitlines()[-1].split("|")[1].strip() == "85.0",
      f"exit {code}, stderr {err!r}, out {out!r}")
tables = {}
for ts in ("0.05", "0.1", "1"):
    code, out, err = cli("--timestep", ts, "--output", "{tmp}/out.csv", config_text=GOOD)
    code2, out2, _ = cli("--timestep", ts, config_text=GOOD)
    tables[ts] = [line.split("|")[:2] for line in out2.splitlines()[2:]
                  if float(line.split("|")[0]) == int(float(line.split("|")[0]))]
    check(f"CLI --timestep {ts}: exit 0", code == 0 and code2 == 0, err)
check("CLI: identical whole-second values at --timestep 0.05 / 0.1 / 1",
      tables["0.05"] == tables["0.1"] == tables["1"] and len(tables["1"]) == 5,
      f"got {tables}")

print("== 24. Override priority: highest wins, last applied on a tie (spec 5.3) ==")
def override(name, value, at, priority=None, **kw):
    entry = eff(name, "Infinite", at=at, mods=[("Speed", "Override", value)], **kw)
    if priority is not None:
        entry["priority"] = priority
    return entry

SPEED = {"Speed": 300.0}
# The spec's own example: Freeze (0, priority 10) against Slow (50, priority 5).
tr = S.run_trace(world([override("Freeze", 0.0, 1.0, 10),
                        override("Slow", 50.0, 2.0, 5)], SPEED), 5.0)
check("a later, lower-priority Override does not displace a higher one",
      tr.value_at("Speed", 3.0) == 0.0, f"got {tr.value_at('Speed', 3.0)}")
tr = S.run_trace(world([override("Slow", 50.0, 1.0, 5),
                        override("Freeze", 0.0, 2.0, 10, remove_at=4.0)], SPEED), 5.0)
check("the higher priority wins whichever was applied first",
      (tr.value_at("Speed", 1.5), tr.value_at("Speed", 3.0)) == (50.0, 0.0),
      f"got {tr.value_at('Speed', 1.5)}, {tr.value_at('Speed', 3.0)}")
check("...and the lower one shows again once the winner is removed",
      tr.value_at("Speed", 4.0) == 50.0, f"got {tr.value_at('Speed', 4.0)}")
tr = S.run_trace(world([override("A", 10.0, 1.0, 3), override("B", 20.0, 2.0, 3),
                        override("C", 30.0, 3.0)], SPEED), 5.0)
check("equal priority: the most recently applied wins; default priority is 0",
      tr.value_at("Speed", 4.0) == 20.0, f"got {tr.value_at('Speed', 4.0)}")
tr = S.run_trace(world([override("Neg", 10.0, 1.0, -10), override("Zero", 20.0, 0.0)],
                       SPEED), 5.0)
check("a negative priority loses to the default even when applied later",
      tr.value_at("Speed", 2.0) == 20.0, f"got {tr.value_at('Speed', 2.0)}")
bad_effect("a non-integer priority is rejected", override("P", 1.0, 0.0, 1.5),
           "'P'", "priority must be an integer")
bad_effect("a boolean priority is rejected", override("P", 1.0, 0.0, True),
           "'P'", "priority must be an integer")

print("== 25. Application-time tag tests (spec 9.1) ==")
HIT = [("Health", "Add", -10.0)]
def tagged(tags, at=0.0, **kw):
    return eff("Grant", "HasDuration", at=at, duration=5.0, granted_tags=tags, **kw)

tr = S.run_trace(world([tagged(["Immunity.Contact"], at=1.0),
                        eff("Hit", "Instant", at=0.5, mods=HIT,
                            application_blocked_tags=["Immunity.Contact"]),
                        eff("Hit", "Instant", at=2.0, mods=HIT,
                            application_blocked_tags=["Immunity.Contact"]),
                        eff("Hit", "Instant", at=7.0, mods=HIT,
                            application_blocked_tags=["Immunity.Contact"])]), 8.0)
check("a blocked application is rejected and changes nothing; others land",
      (tr.count("rejected", "Hit"), tr.count("apply", "Hit"),
       tr.value_at("Health", 8.0)) == (1, 2, 980.0),
      f"got {tr.count('rejected', 'Hit')}, {tr.count('apply', 'Hit')}, "
      f"{tr.value_at('Health', 8.0)}")
tr = S.run_trace(world([tagged(["State.Debuff.Stunned.Magic"]),
                        eff("Hit", "Instant", at=1.0, mods=HIT,
                            application_blocked_tags=["State.Debuff"]),
                        eff("Hit2", "Instant", at=1.0, mods=HIT,
                            application_blocked_tags=["State.Deb"]),
                        eff("Hit3", "Instant", at=1.0, mods=HIT,
                            application_required_tags=["State.Debuff.Stunned"]),
                        eff("Hit4", "Instant", at=1.0, mods=HIT,
                            application_required_tags=["State.Debuff.Stunned.Magic.Deep"])
                        ]), 2.0)
check("tag tests are hierarchical (MatchesTag): a parent matches, a prefix of a "
      "segment and a descendant do not",
      [tr.count("rejected", n) for n in ("Hit", "Hit2", "Hit3", "Hit4")] == [1, 0, 0, 1]
      and tr.value_at("Health", 2.0) == 980.0,
      f"got {[tr.count('rejected', n) for n in ('Hit', 'Hit2', 'Hit3', 'Hit4')]}")
tr = S.run_trace(world([tagged(["Vehicle"], at=0.0),
                        eff("Buff", "HasDuration", at=0.0, duration=5.0,
                            mods=[("Health", "Add", 50.0)], granted_tags=["Buffed"],
                            application_required_tags=["Vehicle", "State.Alive"])]), 2.0)
check("ALL required tags are needed; a rejected durational effect grants no tag, "
      "adds no modifier and holds no instance",
      tr.count("rejected", "Buff") == 1 and tr.tag_count("Buffed", 1.0) == 0
      and tr.value_at("Health", 1.0) == 1000.0)
tr = S.run_trace(world([tagged(["Key"], at=0.0),
                        eff("Buff", "HasDuration", at=1.0, duration=20.0,
                            mods=[("Health", "Add", 50.0)],
                            application_required_tags=["Key"],
                            application_blocked_tags=["Lock"]),
                        eff("Lock", "Infinite", at=2.0, granted_tags=["Lock"])]), 10.0)
check("the tests are not re-evaluated: losing a required tag or gaining a blocked "
      "one does not remove the effect",
      tr.value_at("Health", 9.0) == 1050.0 and tr.tag_count("Key", 9.0) == 0
      and tr.tag_count("Lock", 9.0) == 1, f"got {tr.value_at('Health', 9.0)}")
tr = S.run_trace(world([eff("Dot", "HasDuration", at=0.0, duration=3.0, period=1.0,
                            mods=HIT, max_instances=1,
                            application_blocked_tags=["Shield"]),
                        eff("Shield", "Infinite", at=0.5, granted_tags=["Shield"]),
                        eff("Dot", "HasDuration", at=4.0, duration=3.0, period=1.0,
                            mods=HIT, execution_policy="RunInMerge",
                            application_blocked_tags=["Shield"])]), 8.0)
check("a blocked re-application is rejected under any policy and never executes",
      tr.count("rejected", "Dot") == 1 and tr.tick_count("Dot") == 3)
bad_effect("application_blocked_tags must be a list of tag names",
           eff("E", "Instant", mods=HIT, application_blocked_tags="Shield"),
           "'E'", "application_blocked_tags must be a list")
bad_effect("application_required_tags must be a list of tag names",
           eff("E", "Instant", mods=HIT, application_required_tags=[1]),
           "'E'", "application_required_tags must be a list")

print("== 26. remove_at: explicit removal of an instance ==")
tr = S.run_trace(world([eff("Charge", "Infinite", at=0.0, period=0.5, remove_at=1.6,
                            mods=[("Health", "Add", 10.0)], granted_tags=["Charging"])]),
                 5.0)
check("a removed periodic effect stops executing; its base writes stay",
      (tr.tick_count("Charge"), tr.value_at("Health", 5.0)) == (3, 1030.0),
      f"got {tr.tick_count('Charge')}, {tr.value_at('Health', 5.0)}")
check("...the removal is a `remove` event and releases the tag",
      kinds(tr, "Charge")[-1] == ("remove", 1.6) and tr.tag_count("Charging", 1.5) == 1
      and tr.tag_count("Charging", 1.6) == 0, f"got {kinds(tr, 'Charge')}")
tr = S.run_trace(world([eff("Guard", "Infinite", at=1.0, remove_at=3.0,
                            mods=[("Health", "Multiply", 0.5)])]), 5.0)
check("a removed non-periodic effect's modifier leaves with it",
      [tr.value_at("Health", t) for t in (0.5, 2.0, 3.0)] == [1000.0, 500.0, 1000.0])
tr = S.run_trace(world([eff("Dot", "Infinite", at=0.0, period=1.0, remove_at=2.0,
                            mods=HIT)]), 5.0)
check("a removal precedes an execution due at the same instant",
      tr.tick_count("Dot") == 1, f"got {tr.tick_count('Dot')}")
tr = S.run_trace(world([eff("Buff", "HasDuration", at=0.0, duration=2.0, remove_at=5.0,
                            mods=[("Health", "Add", 50.0)])]), 6.0)
check("removing an instance that already expired does nothing",
      tr.count("remove") == 0 and tr.count("expire") == 1)
tr = S.run_trace(world([eff("Stun", "HasDuration", at=0.0, duration=4.0, remove_at=1.0,
                            mods=[("Health", "Add", 1.0)], granted_tags=["Stunned"],
                            execution_policy="RunInSequence"),
                        eff("Stun", "HasDuration", at=0.5, duration=4.0,
                            mods=[("Health", "Add", 1.0)], granted_tags=["Stunned"],
                            execution_policy="RunInSequence")]), 10.0)
check("removing the running RunInSequence instance starts the queued one then",
      kinds(tr, "Stun") == [("apply", 0.0), ("queued", 0.5), ("remove", 1.0),
                            ("apply", 1.0), ("expire", 5.0)], f"got {kinds(tr, 'Stun')}")
tr = S.run_trace(world([eff("Stun", "HasDuration", at=0.0, duration=4.0,
                            granted_tags=["Stunned"], execution_policy="RunInSequence"),
                        eff("Stun", "HasDuration", at=0.5, duration=4.0, remove_at=1.0,
                            granted_tags=["Stunned"], execution_policy="RunInSequence")]),
                 10.0)
check("removing a queued application takes it out of the queue",
      kinds(tr, "Stun") == [("apply", 0.0), ("queued", 0.5), ("remove", 1.0),
                            ("expire", 4.0)] and tr.tag_count("Stunned", 4.0) == 0,
      f"got {kinds(tr, 'Stun')}")
tr = S.run_trace(world([eff("Stun", "HasDuration", at=0.0, duration=4.0,
                            granted_tags=["Stunned"], execution_policy="RunInSequence"),
                        eff("Stun", "HasDuration", at=0.5, duration=4.0, remove_at=6.0,
                            granted_tags=["Stunned"], execution_policy="RunInSequence")]),
                 10.0)
check("a queued application that has started is removed as a running instance",
      kinds(tr, "Stun") == [("apply", 0.0), ("queued", 0.5), ("expire", 4.0),
                            ("apply", 4.0), ("remove", 6.0)]
      and tr.tag_count("Stunned", 6.0) == 0, f"got {kinds(tr, 'Stun')}")
tr = S.run_trace(world([eff("Slow", "HasDuration", at=0.0, duration=8.0,
                            mods=[("Health", "Add", -100.0)],
                            execution_policy="RunInMerge"),
                        eff("Slow", "HasDuration", at=1.0, duration=8.0, remove_at=2.0,
                            mods=[("Health", "Add", -100.0)],
                            execution_policy="RunInMerge")]), 10.0)
check("a merged application's handle is the existing instance, so removing it "
      "removes that instance", tr.value_at("Health", 2.0) == 1000.0
      and tr.count("expire") == 0, f"got {kinds(tr, 'Slow')}")
bad_effect("remove_at on an Instant effect is rejected",
           eff("E", "Instant", mods=HIT, remove_at=1.0), "'E'", "'remove_at' is meaningless")
bad_effect("remove_at before apply_at is rejected",
           eff("E", "Infinite", at=2.0, mods=HIT, remove_at=1.0),
           "'E'", "is before apply_at")
bad_effect("a non-finite remove_at is rejected",
           eff("E", "Infinite", mods=HIT, remove_at=INF), "'E'", "remove_at must be finite")

print("== 27. Trace.after_application: the state between two events at one instant ==")
tr = S.run_trace(world([eff("Chain", "Infinite", at=1.0, mods=[("Health", "Add", 1.0)]),
                        eff("Combo", "Infinite", at=1.0, mods=[("Health", "Add", 10.0)]),
                        eff("Drip", "Infinite", at=1.0, period=1.0,
                            execute_on_application=True, mods=HIT)]), 0.5)
check("an application the run never reached has no state", tr.after_application(0) is None)
tr = S.run_trace(world([eff("Chain", "Infinite", at=1.0, mods=[("Health", "Add", 1.0)]),
                        eff("Combo", "Infinite", at=1.0, mods=[("Health", "Add", 10.0)]),
                        eff("Drip", "Infinite", at=1.0, period=1.0,
                            execute_on_application=True, mods=HIT)]), 3.0)
check("each application's state excludes the later ones at the same instant",
      [tr.after_application(i).attributes["Health"] for i in range(3)]
      == [1001.0, 1011.0, 1001.0],
      f"got {[tr.after_application(i).attributes['Health'] for i in range(3)]}")
check("...includes its own execution on application, and no later execution",
      tr.after_application(2).kind == "tick" and tr.after_application(2).time == 1.0)
check("only application events carry an index",
      [e.application for e in tr.events] == [0, 1, 2, 2, None, None],
      f"got {[e.application for e in tr.events]}")

print("== 28. overflow_policy at max_instances (spec 9.6) ==")
def capped(times, overflow, cap=2, policy=None, duration=8.0):
    extra = {"max_instances": cap, "overflow_policy": overflow}
    if policy:
        extra["execution_policy"] = policy
    return world([eff("Fury", "HasDuration", at=t, duration=duration,
                      mods=[("Power", "Add", 10.0)], granted_tags=["State.Fury"],
                      **extra) for t in times], {"Power": 0.0})

tr = S.run_trace(capped((0.0, 2.0, 4.0), "ReplaceOldest"), 20.0)
check("ReplaceOldest applies the new instance, then removes the oldest",
      kinds(tr) == [("apply", 0.0), ("apply", 2.0), ("apply", 4.0), ("remove", 4.0),
                    ("expire", 10.0), ("expire", 12.0)], f"got {kinds(tr)}")
check("...and the tag count never drops below the cap",
      tr.tag_count("State.Fury", 4.0) == 2 and tr.value_at("Power", 4.0) == 20.0)
tr = S.run_trace(capped((0.0, 2.0, 4.0), "RefreshDuration"), 20.0)
check("RefreshDuration makes no instance and moves every running end to now + duration",
      kinds(tr) == [("apply", 0.0), ("apply", 2.0), ("refreshed", 4.0),
                    ("expire", 12.0), ("expire", 12.0)], f"got {kinds(tr)}")
tr = S.run_trace(capped((0.0, 1.0, 2.0), "ReplaceOldest", policy="RunInSequence"), 30.0)
check("ReplaceOldest under RunInSequence queues, removes the running one, starts the next",
      kinds(tr)[:5] == [("apply", 0.0), ("queued", 1.0), ("queued", 2.0), ("remove", 2.0),
                        ("apply", 2.0)], f"got {kinds(tr)}")
check("Reject is the default: at the cap the application fails",
      S.run_trace(stacked((0.0, 1.0), cap=1), 5.0).count("rejected") == 1)
bad_effect("overflow_policy outside its three values rejected",
           eff("E", "Infinite", mods=MODS, max_instances=1, overflow_policy="Refresh"),
           "overflow_policy 'Refresh'")
bad_effect("overflow_policy without max_instances rejected",
           eff("E", "Infinite", mods=MODS, overflow_policy="ReplaceOldest"),
           "overflow_policy needs max_instances")

print("== 29. remove_effects_with_tags on application (spec 9.1) ==")
burn = eff("Burn", "HasDuration", at=0.0, duration=10.0, period=1.0,
           mods=[("Health", "Add", -5.0)], granted_tags=["State.Debuff.Burning"])
hit = eff("Frost", "Instant", at=2.5, mods=[("Health", "Add", -20.0)],
          remove_effects_with_tags=["State.Debuff"])
tr = S.run_trace(world([burn, hit], {"Health": 100.0}), 12.0)
check("an Instant application writes, then removes the matching instance",
      kinds(tr) == [("apply", 0.0), ("tick", 1.0), ("tick", 2.0), ("apply", 2.5),
                    ("remove", 2.5)], f"got {kinds(tr)}")
check("...and the removal belongs to the application",
      [e.application for e in tr.events][-2:] == [1, 1] and tr.value_at("Health", 10.0) == 70.0)
blocked = dict(hit, application_blocked_tags=["State.Debuff.Burning"])
check("a failed application removes nothing",
      S.run_trace(world([burn, blocked], {"Health": 100.0}), 12.0).count("remove") == 0)
tagged = eff("Slow", "HasDuration", at=0.0, duration=10.0, effect_tags=["Dispel.Magic"])
own = eff("Chill", "HasDuration", at=1.0, duration=4.0, granted_tags=["Dispel.Frost"],
          remove_effects_with_tags=["Dispel"])
again = dict(own, apply_at=2.0)
tr = S.run_trace(world([tagged, own, again]), 8.0)
check("effect_tags match, never granted; the applying effect's instances are left",
      kinds(tr) == [("apply", 0.0), ("apply", 1.0), ("remove", 1.0), ("apply", 2.0),
                    ("expire", 5.0), ("expire", 6.0)]
      and tr.tag_count("Dispel.Magic", 0.5) == 0, f"got {kinds(tr)}")
bad_effect("remove_effects_with_tags must be a list of tag names",
           eff("E", "Instant", mods=MODS, remove_effects_with_tags="State"),
           "remove_effects_with_tags must be a list")

print("== 30. expiration_effects applied at an expiry (spec 9.2) ==")
stun = eff("Stun", "HasDuration", at=0.0, duration=2.0,
           application_blocked_tags=["State.Immune.Stun"], expiration_effects=["Immunity"])
immunity = eff("Immunity", "HasDuration", at=None, duration=3.0,
               granted_tags=["State.Immune.Stun"])
tr = S.run_trace(world([stun, dict(stun, apply_at=3.0), immunity]), 8.0)
check("an expiry applies its expiration effect; apply_at null applies nothing by itself",
      kinds(tr) == [("apply", 0.0), ("expire", 2.0), ("apply", 2.0), ("rejected", 3.0),
                    ("expire", 5.0)], f"got {kinds(tr)}")
check("...and the application belongs to no config entry",
      [e.application for e in tr.events][2] is None and tr.tag_count("State.Immune.Stun", 2.0) == 1)
bomb = eff("Bomb", "HasDuration", at=0.0, duration=3.0, expiration_effects=["Boom"])
boom = eff("Boom", "Instant", at=None, mods=[("Health", "Add", -40.0)])
tr = S.run_trace(world([bomb, dict(bomb, apply_at=1.0, remove_at=4.0), boom],
                       {"Health": 100.0}), 6.0)
check("a removal, also at the instant of the expiry, applies nothing",
      kinds(tr, "Boom") == [("apply", 3.0)] and tr.value_at("Health", 5.0) == 60.0,
      f"got {kinds(tr)}")
poison = eff("Poison", "HasDuration", at=0.0, duration=2.0, period=1.0,
             mods=[("Health", "Add", -5.0)], expiration_effects=["Burst"])
burst = eff("Burst", "Instant", at=None, mods=[("Health", "Multiply", 0.5)])
check("the execution due at the expiry fires first, then the expiry, then the application",
      S.run_trace(world([poison, burst], {"Health": 100.0}), 3.0).value_at("Health", 2.0) == 45.0)
seq = eff("Seq", "HasDuration", at=0.0, duration=2.0, execution_policy="RunInSequence",
          granted_tags=["State.Seq"], expiration_effects=["Mark"])
mark = eff("Mark", "Instant", at=None, mods=[("Count", "Add", 1.0)],
           application_required_tags=["State.Seq"])
tr = S.run_trace(world([seq, dict(seq, apply_at=1.0), mark], {"Count": 0.0}), 5.0)
check("under RunInSequence the successor starts before the application",
      kinds(tr, "Mark") == [("apply", 2.0), ("rejected", 4.0)], f"got {kinds(tr, 'Mark')}")
ping = eff("Ping", "HasDuration", at=1000000.0, duration=1e-11, expiration_effects=["Pong"])
pong = eff("Pong", "HasDuration", at=None, duration=1e-11, expiration_effects=["Ping"])
tr = expect_within("a chain of durations below the time resolution terminates", 10,
                   lambda: S.run_trace(world([ping, pong]), 1000002.0))
check("...and makes one link in the instant: Ping, Pong, and Ping not again",
      tr is not None and [(e.kind, e.effect) for e in tr.events] == [
          ("apply", "Ping"), ("expire", "Ping"), ("apply", "Pong"), ("expire", "Pong")],
      f"got {tr and [(e.kind, e.effect) for e in tr.events]}")
loop = eff("Loop", "HasDuration", at=0.0, duration=1e-12, execution_policy="RunInSequence",
           expiration_effects=["Loop"])
tr = expect_within("a chain that waits in a RunInSequence queue terminates", 10,
                   lambda: S.run_trace(world([loop, dict(loop)]), 1.0))
check("...and an instance an expiry queued applies nothing when it expires in that instant",
      tr is not None and [(e.kind, e.effect) for e in tr.events] == [
          ("apply", "Loop"), ("queued", "Loop"), ("expire", "Loop"), ("apply", "Loop"),
          ("queued", "Loop"), ("expire", "Loop"), ("apply", "Loop"), ("queued", "Loop"),
          ("expire", "Loop"), ("apply", "Loop"), ("expire", "Loop")],
      f"got {tr and [(e.kind, e.effect) for e in tr.events]}")
lead = eff("Lead", "HasDuration", at=0.0, duration=1.0, expiration_effects=["Tail"])
tail = eff("Tail", "HasDuration", at=0.0, duration=2.0, execution_policy="RunInSequence",
           expiration_effects=["Bell"])
bell = eff("Bell", "Instant", at=None, mods=[("Count", "Add", 1.0)])
tr = S.run_trace(world([lead, tail, bell], {"Count": 0.0}), 5.0)
check("a queued instance an expiry applied, started at a later instant, applies its own",
      kinds(tr, "Bell") == [("apply", 2.0), ("apply", 4.0)], f"got {kinds(tr)}")
tr = S.run_trace(world([dict(ping, apply_at=0.0, duration=1.0), dict(pong, duration=1.0)]), 4.5)
check("two effects of Duration 1 that list each other alternate",
      [(e.kind, e.effect, e.time) for e in tr.events if e.kind == "apply"] == [
          ("apply", "Ping", 0.0), ("apply", "Pong", 1.0), ("apply", "Ping", 2.0),
          ("apply", "Pong", 3.0), ("apply", "Ping", 4.0)],
      f"got {kinds(tr)}")
bad_effect("expiration_effects only on a HasDuration effect",
           eff("E", "Infinite", expiration_effects=["E"]), "only on a HasDuration")
bad_effect("expiration_effects must be a list of names",
           eff("E", "HasDuration", duration=1.0, expiration_effects="F"),
           "expiration_effects must be a list")
bad_effect("an expiration_effects name no entry has is an error",
           eff("E", "HasDuration", duration=1.0, expiration_effects=["Missing"]),
           "'Missing'", "no entry of effects has")
bad_effect("remove_at on an entry with apply_at null is an error",
           eff("E", "HasDuration", at=None, duration=1.0, remove_at=1.0),
           "remove_at needs an apply_at")

# §9.1 test 6, §9.3 rule 7: a period the time resolution at the instant does not exceed
# is not accepted, so no capture can write a record its own load refuses (§14.3.3).
flicker = eff("Flicker", "HasDuration", at=1.0, duration=1.0, period=1e-17,
              mods=[("Health", "Add", -1.0)])
pulse = eff("Pulse", "HasDuration", at=1.0, duration=1e-8, period=1e-9,
            mods=[("Health", "Add", -1.0)])
tr = S.run_trace(world([flicker, pulse], {"Health": 100.0}), 2.0)
check("a period the time resolution does not exceed is rejected at application",
      kinds(tr, "Flicker") == [("rejected", 1.0)], f"got {kinds(tr, 'Flicker')}")
check("...and a period above it is applied and executes",
      tr.value_at("Health", 2.0) == 90.0, f"got {tr.value_at('Health', 2.0)}")
check("the time resolution is 1e-12 relative, 5e-11 absolute near zero",
      S.time_resolution(0.0) == S.TIME_EPS and S.time_resolution(1e12) == 1.0
      and S.time_resolution(float("inf")) == float("inf"))

print(f"\n{PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
