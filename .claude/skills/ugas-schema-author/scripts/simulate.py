#!/usr/bin/env python3
"""UGAS Attribute Simulation Engine.

Simulates how attributes evolve over time under gameplay effects,
following the UGAS modifier pipeline (spec §5.3):

  CurrentValue = (BaseValue + Σ Add) × Π_channels (1 + Σ (factor − 1)) + Σ AddPost
  then apply Override, then clamp.

`Multiply` magnitudes are factors (1.25 = +25%, 0.75 = -25%). Modifiers sharing a
Channel add their bonuses (factor − 1) into one factor; distinct channels
multiply. A modifier with no Channel is its own singleton.

Time is event-driven, not step-driven. Every application, periodic execution and
expiry is an event at an absolute time (execution `n` of an effect lands at
`start + n × period`, never at an accumulated sum), and events are processed in
one global chronological order. `--timestep` only chooses the instants at which
rows are sampled, so the same config gives the same numbers at any timestep and
regardless of the order effects are listed in. Events at one instant run in a
fixed order: applications (config order), then explicit removals (`remove_at`,
config order), then periodic executions, then expiries, the last two in the
order the effects were applied.

Usage:
  python simulate.py --config config.yaml [--duration 20] [--timestep 0.1] [--output results.csv]

Library use (no CLI): `simulate(config, duration, timestep)` returns the sampled
rows; `run_trace(config, duration)` returns a `Trace` of every event with the
attribute values, Base Values and tag counts after it. `Engine.capture` writes the
state as a §14 snapshot (`schemas/gc_snapshot.json`) and `Engine.restore` loads one;
`Engine.call_at` runs either at the end of an instant, once every event due then is
processed. An effect's `granted_abilities` are grants its running instances hold
(§9.8); `Engine.grants` lists every grant in grant order, and `run_trace` records
the list on each event. Execution Calculations are a seam: a caller gives the
engine a controller seed, each effect's calculations and a callback that runs one
from the instance's own stream (`Stream`, §9.5).
"""

from __future__ import annotations

import argparse
import csv
import dataclasses
import heapq
import math
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

import yaml

# Event times are computed directly (`start + n * period`), so they carry no
# accumulated drift, but they are still floats: 3 * 0.1 is 0.30000000000000004,
# which is not the 0.3 an expiry or another effect's application sits at. Events
# are therefore ORDERED by their time quantised to the same precision as the
# sampling clock (`t = round(step * timestep, TIME_DP)`), so that "the same
# instant" means the same thing to every event and to every row.
#
# Quantising is not a proof of exactness, only a normalisation: `round(x, TIME_DP)`
# stops changing anything once one ulp exceeds the grid step (from |t| = 2**19),
# and an `apply_at` carrying full float precision can leave a residue larger than
# the grid at magnitudes as low as a few hundred. So an execution due at its own
# effect's expiry is snapped onto the expiry time when it is scheduled (see
# `same_instant`), which is what makes the tick-at-expiry rule reliable.
TIME_DP = 10

# Half a grid step. Two schedule timestamps closer than this are the same instant
# as far as the clock can express.
TIME_EPS = 0.5 * 10 ** -TIME_DP


def qtime(value: float) -> float:
    """Quantise a schedule timestamp onto the simulation clock's grid."""
    return round(value, TIME_DP)


def at_or_before(a: float, b: float) -> bool:
    """Is schedule time `a` at or before `b`, treating near-equal as equal?

    Uses a relative tolerance so it holds at large `t`, where one ulp is itself
    wider than the quantisation grid, plus an absolute floor for times near zero.
    """
    return a <= b or same_instant(a, b)


def same_instant(a: float, b: float) -> bool:
    """Are two schedule times the same instant as far as the clock can express?"""
    return math.isclose(a, b, rel_tol=1e-12, abs_tol=TIME_EPS)


def time_resolution(time: float) -> float:
    """The time resolution at clock `time` (§9.3 rule 7), as `same_instant` uses it:
    infinite for a time that is not finite."""
    if not math.isfinite(time):
        return math.inf
    return max(1e-12 * abs(time), TIME_EPS)


class CaptureRefused(ValueError):
    """A capture refused, changing nothing (§14.2): a running periodic record outside
    the window of the capture clock (§14.3.3)."""


def finite_number(value: Any) -> Optional[float]:
    """`value` as a float if it is a real, finite number; otherwise None.

    Rejects bools (`bool` is an int subclass, so a YAML `yes` would become 1.0),
    NaN and the infinities (YAML spells them `.nan` / `.inf`; every comparison
    against NaN is False, so it slips through each bound check and poisons the
    whole run), and integers too large for a float.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        as_float = float(value)
    except OverflowError:
        return None
    return as_float if math.isfinite(as_float) else None


def is_number(value: Any) -> bool:
    """A number of any kind, finite or not — bools excluded."""
    return not isinstance(value, bool) and isinstance(value, (int, float))


@dataclass
class Modifier:
    attribute: str
    operation: str  # Add, Multiply, AddPost, Override
    value: float
    # Aggregation channel for Multiply modifiers. None = own implicit singleton channel.
    channel: Optional[str] = None


@dataclass
class ActiveEffect:
    """One entry of the config's `effects` list: a definition plus when to apply it.

    This is not runtime state. Each application that starts running becomes an
    `EffectInstance`, which is what owns modifiers, tags and timers.
    """
    # Index of the config entry; breaks ties between applications at one instant.
    instance_id: int
    name: str
    duration_policy: str  # Instant, HasDuration, Infinite
    duration: float  # tick-time units; only meaningful for HasDuration
    period: Optional[float]  # time between executions, None for non-periodic
    execute_on_application: bool
    modifiers: List[Modifier]
    apply_at: Optional[float]  # when to apply; None = a definition an expiry applies
    execution_policy: str = "RunInParallel"
    max_instances: Optional[int] = None  # None = unbounded
    # What an application at the cap does (§9.6 "At the cap"): Reject,
    # RefreshDuration or ReplaceOldest.
    overflow_policy: str = "Reject"
    granted_tags: List[str] = field(default_factory=list)
    # Override conflict resolution (§5.3): highest priority wins, last applied on a tie.
    priority: int = 0
    # Application-time tag tests (§9.1). Not re-evaluated while the effect is active.
    application_required_tags: List[str] = field(default_factory=list)
    application_blocked_tags: List[str] = field(default_factory=list)
    # Tags that describe the effect (§9.1 "Effect-level tags"). Never granted;
    # read only to match a removal on application.
    effect_tags: List[str] = field(default_factory=list)
    # Each successful application removes the instances of other effects whose
    # granted or effect tags match one of these (§9.1 "Removal on application").
    remove_effects_with_tags: List[str] = field(default_factory=list)
    # Names of the effects applied to the target when an instance of this one
    # expires, in listed order (§9.2 "Expiration effects"). HasDuration only.
    expiration_effects: List[str] = field(default_factory=list)
    # When the instance this application created (or merged into) is removed
    # explicitly, e.g. by an ability's cleanup task. None = never.
    remove_at: Optional[float] = None
    # The Level of the application (§9.9). The magnitudes above are already
    # evaluated at it; a snapshot records it so a restore can evaluate them again.
    level: int = 1
    # A runtime-generated effect (a controller's ownedTags, §9.7): it takes no
    # handle, is never captured, and a restore generates it again (§14.2).
    generated: bool = False
    # The abilities a running instance grants (§9.8): `(ability, level, input)` per
    # entry, in declaration order. The level is the entry's, never the instance's.
    granted_abilities: List[tuple] = field(default_factory=list)
    # The effect's Execution Calculations (§9.5), opaque to the engine: the
    # `execute` callback given to `Engine` runs each one. Not a key of the YAML
    # config; a caller passes them to `Engine` by config entry.
    executions: tuple = ()
    # The effect's gameplayCues (§12.4), in declared order with a tag listed twice
    # kept once. Not a key of the YAML config either: a caller passes them to
    # `Engine` by config entry.
    gameplay_cues: tuple = ()


class Stream:
    """One stream of the `ugas-pcg32-v1` profile (§9.5.1): the stream of `seed`
    and `sub`, with no word drawn. `draws` counts the raw words drawn."""

    MASK64 = (1 << 64) - 1
    MASK32 = (1 << 32) - 1

    def __init__(self, seed: int, sub: int = 0) -> None:
        if not 0 <= seed <= self.MASK64 or not 0 <= sub < 65535:
            raise ConfigError(f"stream seed {seed!r} or Sub {sub!r} out of range")
        self.increment = (sub << 1) | 1
        self.state = 0
        self._step()
        self.state = (self.state + seed) & self.MASK64
        self._step()
        self.draws = 0

    def _step(self) -> int:
        old = self.state
        self.state = (old * 6364136223846793005 + self.increment) & self.MASK64
        x = (((old >> 18) ^ old) >> 27) & self.MASK32
        rotation = old >> 59
        return ((x >> rotation) | (x << ((-rotation) & 31))) & self.MASK32

    def raw(self) -> int:
        self.draws += 1
        return self._step()

    def next_int(self, minimum: int, maximum: int) -> int:
        """`NextInt(minInclusive, maxExclusive)` by rejection sampling."""
        if not -(1 << 31) <= minimum < maximum <= (1 << 31):
            raise ConfigError(f"NextInt({minimum}, {maximum}): invalid bounds")
        span = maximum - minimum
        threshold = (1 << 32) % span
        while True:
            word = self.raw()
            if word >= threshold:
                return minimum + word % span

    PROFILE = "ugas-pcg32-v1"

    def saved(self) -> Dict[str, Any]:
        """The stream as a `StreamState` (§9.5.1, §14.3.6)."""
        return {"profile": self.PROFILE, "state": str(self.state),
                "increment": str(self.increment), "draws": self.draws}

    @classmethod
    def from_saved(cls, saved: Dict[str, Any]) -> "Stream":
        """A saved `StreamState` installed as is: no seed is drawn (§14.4)."""
        if saved["profile"] != cls.PROFILE:
            raise ConfigError(f"stream profile {saved['profile']!r} is not implemented")
        stream = cls.__new__(cls)
        stream.state = int(saved["state"])
        stream.increment = int(saved["increment"])
        stream.draws = saved["draws"]
        return stream

    def derive(self) -> int:
        """A derived seed (§9.5.1): two raw words, high then low."""
        high = self.raw()
        low = self.raw()
        return (high << 32) | low


@dataclass
class Grant:
    """One grant of an ability on the GC (§8.1). `holder` is the handle of the
    effect instance that holds it (§9.8), 0 for a grant no instance holds."""
    handle: int
    ability: str
    level: int
    input: Optional[str] = None
    holder: int = 0


@dataclass
class TitleGrant:
    """A grant made by title code (`GrantAbility`, §4.5) at `time`, removed at
    `remove_at` (`RemoveAbility`) when it is given. `key` is the caller's name for
    the handle the call returned."""
    key: int
    ability: str
    level: int = 1
    input: Optional[str] = None
    remove_at: Optional[float] = None


@dataclass
class EffectInstance:
    """A running (HasDuration / Infinite) effect instance.

    `uid` is unique per started instance and grows in application order. Modifier
    ownership is keyed on it rather than on the effect name, so two instances of
    one effect stay independent, and it is the "application order" that orders
    periodic executions and expiries falling on the same instant.
    """
    uid: int
    definition: ActiveEffect
    start: float
    expire_at: Optional[float]  # None for Infinite (never expires)
    active: bool = True
    # The handle the GC issued for the application (§9.9); 0 for a generated effect.
    handle: int = 0
    # Scheduled executions performed: `n` of §9.3 rule 1. The execution on
    # application is not one of them (§14.3.3).
    executions: int = 0
    # The instance's effect stream (§9.5 rule 3), when its effect has executions.
    stream: Optional[Stream] = None
    # The time of the expiry whose expirationEffects applied this instance, if
    # one did (§9.2 "Chains").
    expiry_applied_at: Optional[float] = None


@dataclass
class Queued:
    """An application waiting in a RunInSequence queue, with the handle it was
    given and the effect stream it took when it was applied (§9.5 rule 3)."""
    definition: ActiveEffect
    handle: int
    stream: Optional[Stream] = None
    # The time of the expiry whose expirationEffects applied it, if one did; the
    # instance it starts as keeps it (§9.2 "Chains"). A save does not carry it.
    expiry_applied_at: Optional[float] = None


@dataclass
class AttributeState:
    base_value: float
    # Active modifiers from duration/infinite effects. Every entry carries the
    # `uid` of the effect instance that owns it, so expiry removes exactly that
    # effect's contributions regardless of what else was applied or removed in
    # between — and two effects sharing a `name` remain independent.
    # (owner_id, magnitude)
    add_modifiers: List[tuple] = field(default_factory=list)
    # (owner_id, channel, factor); channel None = own singleton channel
    multiply_modifiers: List[tuple] = field(default_factory=list)
    # (owner_id, magnitude)
    add_post_modifiers: List[tuple] = field(default_factory=list)
    # (owner_id, value, priority), in application order. The entry with the highest
    # priority wins; among equals the most recently applied one does (§5.3).
    override_entries: List[tuple] = field(default_factory=list)

    @property
    def override_value(self) -> Optional[float]:
        winner = None
        for entry in self.override_entries:
            if winner is None or entry[2] >= winner[2]:
                winner = entry
        return winner[1] if winner else None


@dataclass
class ClampRule:
    min_val: Optional[float | str] = None  # number or attribute reference
    max_val: Optional[float | str] = None


def load_config(path: Path) -> Dict[str, Any]:
    with path.open("r", encoding="utf-8") as f:
        return yaml.safe_load(f)


VALID_OPERATIONS = ("Add", "AddPost", "Multiply", "Override")
VALID_DURATION_POLICIES = ("Instant", "HasDuration", "Infinite")
VALID_EXECUTION_POLICIES = ("RunInParallel", "RunInSequence", "RunInMerge")
VALID_OVERFLOW_POLICIES = ("Reject", "RefreshDuration", "ReplaceOldest")

# Closed key sets. Every mapping this script reads keys out of gets one, and this
# script validates nothing it does not read — an unknown key would otherwise mean
# "take the default", which is how a single typo turns into a plausible but wrong
# curve (`execute_on_aplication:` silently becomes False and the effect stops
# executing on application while the run still reports it applied).
TOP_LEVEL_KEYS = ("attributes", "clamping", "effects", "simulation")
SIMULATION_KEYS = ("duration", "timestep")
EFFECT_KEYS = ("name", "duration_policy", "duration", "period",
               "execute_on_application", "apply_at", "modifiers",
               "execution_policy", "max_instances", "overflow_policy",
               "granted_tags", "priority",
               "application_required_tags", "application_blocked_tags",
               "effect_tags", "remove_effects_with_tags", "expiration_effects",
               "remove_at", "granted_abilities")
MODIFIER_KEYS = ("attribute", "operation", "value", "channel")
# One entry of `granted_abilities` (§9.8): the ability's name, the grant's level
# (1 when absent) and the Input Action bound to it, if any.
GRANT_KEYS = ("ability", "level", "input")

# Fields of the full GameplayEffect schema that this simplified format does not
# model, in canonical form. A config adapted from a genre-pack entity file carries
# them wholesale, so the error should say they are unsupported rather than typos.
SPEC_ONLY_EFFECT_KEYS = frozenset({
    "executions", "effecttags", "gameplaycues",
    "area", "metadata", "$schema",
})


class ConfigError(ValueError):
    """Raised when a simulation config is malformed."""


def canon(key: Any) -> Optional[str]:
    """Case- and underscore-insensitive form of a key, for hint matching only.

    `schemas/gameplay_effect.json` and the genre packs write keys in camelCase
    (`durationPolicy`, `executeOnApplication`, `magnitude`), so a config copied from
    either arrives with those keys unknown; canonicalising both sides lets the error
    say why. Stripping underscores is what makes it work — `"durationPolicy".lower()`
    is not `"duration_policy"`. Non-string keys canonicalise to None, because
    `.lower()` on a raw YAML key crashes on `1:` or a bare `no:`.
    """
    return key.lower().replace("_", "") if isinstance(key, str) else None


def unknown_keys(mapping: Dict[Any, Any], allowed: Iterable[str]) -> tuple:
    """Unknown keys of `mapping`, as (list, display string).

    Sorts by `repr` and joins the reprs directly. Both matter: YAML keys are not
    necessarily strings — `1:` is an int and YAML 1.1 reads a bare `no:` as False —
    so `sorted` on the raw keys raises TypeError on mixed types; and formatting a
    list of repr-strings would repr each one a second time, printing an int key 1 as
    '1', which is the notation for the string "1", i.e. exactly backwards.
    """
    known = tuple(allowed)
    unknown = sorted((k for k in mapping if k not in known), key=repr)
    return unknown, ", ".join(repr(k) for k in unknown)


def casing_hint(unknown: List[Any], allowed: Iterable[str]) -> Optional[str]:
    """A hint for keys that are only a casing/underscore variant of a real one.

    Deliberately does not name the GameplayEffect schema: this fires for the
    top-level and `simulation` keys too, and those have no counterpart there.
    """
    allowed = tuple(allowed)
    wanted = {canon(a): a for a in allowed}
    hits = [k for k in unknown if canon(k) in wanted]
    if not hits:
        return None
    example = f" — e.g. {hits[0]!r} is {wanted[canon(hits[0])]!r}"
    return (f"keys here are lowercase snake_case, unlike the camelCase the spec's "
            f"schemas use{example}")


def join_hints(*hints: Optional[str]) -> str:
    """Render hints as a single trailing parenthetical, or nothing."""
    present = [h for h in hints if h]
    return f" ({'; '.join(present)})" if present else ""


def require_number(value: Any, label: str, effect_name: str) -> float:
    """Coerce a config field to float, rejecting non-numbers loudly.

    YAML readily yields strings and bools where a number was meant — notably
    `1.0e16`, which PyYAML's float pattern rejects (it requires a signed
    exponent) and hands back as a string. Comparing that against a number later
    raises a bare TypeError traceback, so it is caught here instead.
    """
    if not is_number(value):
        raise ConfigError(
            f"effect {effect_name!r}: {label} must be a number, got {value!r}"
        )
    finite = finite_number(value)
    if finite is None:
        raise ConfigError(
            f"effect {effect_name!r}: {label} must be finite, got {value!r}"
        )
    return finite


def parse_effects(effect_defs: List[Dict[str, Any]]) -> List[ActiveEffect]:
    """Parse effect definitions, rejecting anything that would silently no-op.

    Operations are matched case-sensitively against the four spec operations and
    are required — silently defaulting or ignoring an unrecognised operation
    would produce a plausible-looking but wrong curve, and §5.2 requires that an
    implementation MUST NOT silently drop any operation.
    """
    if not isinstance(effect_defs, list):
        raise ConfigError(
            f"effects must be a list of effect definitions, got {effect_defs!r}"
        )
    effects = []
    for index, edef in enumerate(effect_defs):
        if not isinstance(edef, dict):
            raise ConfigError(
                f"effect #{index}: each effect must be a mapping, got {edef!r}"
            )
        # Unknown keys first, before the missing-`name` check and before any `.get`:
        # a typo must be reported rather than replaced by a default, and an effect
        # copied from the spec schema has `Name:` rather than `name:` — reporting
        # "missing required 'name'" would send the reader looking for an absent field
        # instead of a mis-cased one, bypassing the hint that explains it. Falls back
        # to the index for the label, since `name` may be exactly what is missing.
        # Pre-rendered, so a name is quoted (`effect 'Poison':`) while the index
        # fallback is not (`effect #0:`), matching the other messages here.
        label = repr(edef["name"]) if "name" in edef else f"#{index}"
        unknown, shown = unknown_keys(edef, EFFECT_KEYS)
        if unknown:
            spec_only = (
                "these belong to the full GameplayEffect schema; the simulator "
                "config is a simplified format and does not model them"
                if any(canon(k) in SPEC_ONLY_EFFECT_KEYS for k in unknown)
                else None
            )
            raise ConfigError(
                f"effect {label}: unknown key(s) {shown}; expected keys are "
                f"{sorted(EFFECT_KEYS)}"
                f"{join_hints(casing_hint(unknown, EFFECT_KEYS), spec_only)}"
            )
        if "name" not in edef:
            raise ConfigError(f"effect #{index}: missing required 'name'")
        name = edef["name"]

        # Required, never defaulted: an effect that lost its `duration_policy` line
        # would otherwise run as an Instant, permanently writing to the Base Value
        # what was authored as a temporary modifier.
        if "duration_policy" not in edef:
            raise ConfigError(
                f"effect {name!r}: missing required 'duration_policy'; expected "
                f"one of {list(VALID_DURATION_POLICIES)}"
            )
        policy = edef["duration_policy"]
        if policy not in VALID_DURATION_POLICIES:
            raise ConfigError(
                f"effect {name!r}: duration_policy {policy!r} is not one of "
                f"{list(VALID_DURATION_POLICIES)}"
            )

        # A non-positive period would never advance the tick schedule, hanging the
        # run; a negative duration would expire the effect before it applied.
        period = edef.get("period")
        if period is not None:
            if policy == "Instant":
                raise ConfigError(
                    f"effect {name!r}: 'period' is meaningless on an Instant effect "
                    f"(use duration_policy HasDuration or Infinite)"
                )
            period = require_number(period, "period", name)
            if period <= 0:
                raise ConfigError(
                    f"effect {name!r}: period must be > 0, got {period!r}"
                )
        # A HasDuration effect with no `duration` used to default to 0 and expire
        # in the step it was applied — a buff that silently does nothing.
        if policy == "HasDuration" and "duration" not in edef:
            raise ConfigError(
                f"effect {name!r}: missing required 'duration' for HasDuration "
                f"(use duration_policy Infinite for no expiry)"
            )
        duration = require_number(edef.get("duration", 0.0), "duration", name)
        # `apply_at: null` is a definition only: nothing in the timeline applies
        # it, and an expiry that lists it does (§9.2).
        apply_at = (None if "apply_at" in edef and edef["apply_at"] is None
                    else require_number(edef.get("apply_at", 0.0), "apply_at", name))
        # `bool("false")` is True and `bool(0.0)` is False, so anything but a real
        # boolean here would be read as a flag the author did not write.
        execute_on_application = edef.get("execute_on_application", False)
        if not isinstance(execute_on_application, bool):
            raise ConfigError(
                f"effect {name!r}: execute_on_application must be true or false, "
                f"got {execute_on_application!r}"
            )
        execution_policy = edef.get("execution_policy", "RunInParallel")
        if execution_policy not in VALID_EXECUTION_POLICIES:
            raise ConfigError(
                f"effect {name!r}: execution_policy {execution_policy!r} is not one "
                f"of {list(VALID_EXECUTION_POLICIES)}"
            )
        max_instances = edef.get("max_instances")
        if max_instances is not None and (
            isinstance(max_instances, bool)
            or not isinstance(max_instances, int)
            or max_instances < 1
        ):
            raise ConfigError(
                f"effect {name!r}: max_instances must be an integer >= 1 or "
                f"omitted, got {max_instances!r}"
            )
        overflow_policy = edef.get("overflow_policy", "Reject")
        if overflow_policy not in VALID_OVERFLOW_POLICIES:
            raise ConfigError(
                f"effect {name!r}: overflow_policy {overflow_policy!r} is not one "
                f"of {list(VALID_OVERFLOW_POLICIES)}"
            )
        if "overflow_policy" in edef and max_instances is None:
            raise ConfigError(
                f"effect {name!r}: overflow_policy needs max_instances"
            )
        granted_tags = edef.get("granted_tags", [])
        if not isinstance(granted_tags, list) or not all(
            isinstance(tag, str) and tag for tag in granted_tags
        ):
            raise ConfigError(
                f"effect {name!r}: granted_tags must be a list of tag names, got "
                f"{granted_tags!r}"
            )
        if policy == "Instant" and granted_tags:
            raise ConfigError(
                f"effect {name!r}: granted_tags on an Instant effect would never "
                f"be held (an Instant effect has no lifetime); use HasDuration or "
                f"Infinite"
            )
        granted_abilities = parse_grants(
            edef.get("granted_abilities", []), f"effect {name!r}: granted_abilities")
        if policy == "Instant" and granted_abilities:
            raise ConfigError(
                f"effect {name!r}: granted_abilities on an Instant effect would never "
                f"be held (an Instant effect is never active, §9.8); use Infinite "
                f"for a permanent grant"
            )
        if policy == "HasDuration" and duration < 0:
            raise ConfigError(
                f"effect {name!r}: duration must be >= 0 for HasDuration, got "
                f"{duration!r} (use duration_policy Infinite for no expiry)"
            )
        priority = edef.get("priority", 0)
        if isinstance(priority, bool) or not isinstance(priority, int):
            raise ConfigError(
                f"effect {name!r}: priority must be an integer, got {priority!r}"
            )
        tag_tests = {}
        for key in ("application_required_tags", "application_blocked_tags",
                    "effect_tags", "remove_effects_with_tags"):
            tags = edef.get(key, [])
            if not isinstance(tags, list) or not all(
                isinstance(tag, str) and tag for tag in tags
            ):
                raise ConfigError(
                    f"effect {name!r}: {key} must be a list of tag names, got "
                    f"{tags!r}"
                )
            tag_tests[key] = list(tags)
        expiration_effects = edef.get("expiration_effects", [])
        if not isinstance(expiration_effects, list) or not all(
            isinstance(entry, str) and entry for entry in expiration_effects
        ):
            raise ConfigError(
                f"effect {name!r}: expiration_effects must be a list of effect "
                f"names, got {expiration_effects!r}"
            )
        if expiration_effects and policy != "HasDuration":
            raise ConfigError(
                f"effect {name!r}: expiration_effects is only on a HasDuration "
                f"effect (an Instant one is never active, an Infinite one never "
                f"expires, §9.2)"
            )
        remove_at = edef.get("remove_at")
        if remove_at is not None:
            if policy == "Instant":
                raise ConfigError(
                    f"effect {name!r}: 'remove_at' is meaningless on an Instant "
                    f"effect (it is never active, so there is nothing to remove)"
                )
            remove_at = require_number(remove_at, "remove_at", name)
            if apply_at is None:
                raise ConfigError(
                    f"effect {name!r}: remove_at needs an apply_at (an entry with "
                    f"apply_at null is never applied by the timeline)"
                )
            if remove_at < apply_at:
                raise ConfigError(
                    f"effect {name!r}: remove_at {remove_at!r} is before apply_at "
                    f"{apply_at!r}"
                )

        modifiers = []
        mod_defs = edef.get("modifiers", [])
        if not isinstance(mod_defs, list):
            raise ConfigError(
                f"effect {name!r}: modifiers must be a list of modifier mappings, "
                f"got {mod_defs!r}"
            )
        for mdef in mod_defs:
            if not isinstance(mdef, dict):
                raise ConfigError(
                    f"effect {name!r}: each modifier must be a mapping, got "
                    f"{mdef!r}"
                )
            # Before the required-key checks below: a modifier copied from the spec
            # schema has every key wrong, and "missing required 'value'" would send
            # the reader looking for a missing field instead of a renamed one. This
            # also keeps their `sorted(mdef)` away from mixed-type keys, which it
            # cannot sort.
            unknown, shown = unknown_keys(mdef, MODIFIER_KEYS)
            if unknown:
                renamed = (
                    "the magnitude key here is 'value', not the spec's 'magnitude'"
                    if any(canon(k) == "magnitude" for k in unknown)
                    else None
                )
                raise ConfigError(
                    f"effect {name!r}: unknown modifier key(s) {shown}; expected "
                    f"keys are {sorted(MODIFIER_KEYS)}"
                    f"{join_hints(casing_hint(unknown, MODIFIER_KEYS), renamed)}"
                )
            if "operation" not in mdef:
                raise ConfigError(
                    f"effect {name!r}: modifier on {mdef.get('attribute')!r} has no "
                    f"'operation'; expected one of {list(VALID_OPERATIONS)}"
                )
            operation = mdef["operation"]
            if operation not in VALID_OPERATIONS:
                raise ConfigError(
                    f"effect {name!r}: operation {operation!r} on "
                    f"{mdef.get('attribute')!r} is not one of "
                    f"{list(VALID_OPERATIONS)} (matching is case-sensitive; there "
                    f"is no Divide — use Multiply with a negative magnitude)"
                )
            for key in ("attribute", "value"):
                if key not in mdef:
                    raise ConfigError(
                        f"effect {name!r}: modifier is missing required {key!r} "
                        f"(got keys {sorted(mdef)})"
                    )
            # `channel` becomes a dict key when Multiply modifiers are grouped, so
            # an unhashable value would fail there instead of here.
            channel = mdef.get("channel")
            if channel is not None and not isinstance(channel, str):
                raise ConfigError(
                    f"effect {name!r}: channel on {mdef['attribute']!r} must be a "
                    f"string or omitted, got {channel!r}"
                )
            modifiers.append(
                Modifier(
                    attribute=mdef["attribute"],
                    operation=operation,
                    value=require_number(
                        mdef["value"], f"modifier value on {mdef['attribute']!r}", name
                    ),
                    channel=channel,
                )
            )

        effects.append(
            ActiveEffect(
                instance_id=index,
                name=edef["name"],
                duration_policy=policy,
                duration=duration,
                period=period,
                execute_on_application=execute_on_application,
                modifiers=modifiers,
                apply_at=apply_at,
                execution_policy=execution_policy,
                max_instances=max_instances,
                overflow_policy=overflow_policy,
                granted_tags=list(granted_tags),
                priority=priority,
                application_required_tags=tag_tests["application_required_tags"],
                application_blocked_tags=tag_tests["application_blocked_tags"],
                effect_tags=tag_tests["effect_tags"],
                remove_effects_with_tags=tag_tests["remove_effects_with_tags"],
                expiration_effects=list(expiration_effects),
                remove_at=remove_at,
                granted_abilities=granted_abilities,
            )
        )
    return effects


def parse_grants(grant_defs: Any, label: str) -> List[tuple]:
    """`[(ability, level, input)]` from a list of grant mappings (§8.1, §9.8)."""
    if not isinstance(grant_defs, list):
        raise ConfigError(f"{label} must be a list of grant mappings, got {grant_defs!r}")
    grants = []
    for gdef in grant_defs:
        if not isinstance(gdef, dict):
            raise ConfigError(f"{label}: each grant must be a mapping, got {gdef!r}")
        unknown, shown = unknown_keys(gdef, GRANT_KEYS)
        if unknown:
            raise ConfigError(f"{label}: unknown grant key(s) {shown}; expected keys are "
                              f"{sorted(GRANT_KEYS)}"
                              f"{join_hints(casing_hint(unknown, GRANT_KEYS))}")
        ability = gdef.get("ability")
        if not isinstance(ability, str) or not ability:
            raise ConfigError(f"{label}: a grant needs an 'ability' name, got {ability!r}")
        level = gdef.get("level", 1)
        if isinstance(level, bool) or not isinstance(level, int) or level < 1:
            raise ConfigError(f"{label}: level of {ability!r} must be an integer >= 1, "
                              f"got {level!r}")
        bound = gdef.get("input")
        if bound is not None and (not isinstance(bound, str) or not bound):
            raise ConfigError(f"{label}: input of {ability!r} must be a name, got {bound!r}")
        grants.append((ability, level, bound))
    return grants


def bound_references(rule: ClampRule) -> List[str]:
    """The attribute names a rule's bounds reference (non-numeric min/max)."""
    return [
        v
        for v in (rule.min_val, rule.max_val)
        if v is not None and not isinstance(v, (int, float))
    ]


def parse_clamping(
    clamp_defs: Dict[str, Any],
    attribute_names: Iterable[str],
) -> Dict[str, ClampRule]:
    """Parse clamp rules, rejecting unknown names and circular references.

    A rule keyed on an undeclared attribute, or a bound referencing one, would
    silently mean "no bound" — the same silent-typo class #103 closed for
    modifier attribute names. Circular bound references are illegal per §5.4 and
    have no defined resolution, so they are rejected here with the full cycle path.
    """
    if not isinstance(clamp_defs, dict):
        raise ConfigError(
            f"clamping must be a mapping of attribute name to bounds, got "
            f"{clamp_defs!r}"
        )
    known = set(attribute_names)
    rules: Dict[str, ClampRule] = {}
    for attr_name, rule in clamp_defs.items():
        if attr_name not in known:
            raise ConfigError(
                f"clamping: rule for unknown attribute {attr_name!r}; "
                f"declared attributes are {sorted(known)}"
            )
        if not isinstance(rule, dict):
            raise ConfigError(
                f"clamping for {attr_name!r}: bounds must be a mapping with 'min' "
                f"and/or 'max', got {rule!r}"
            )
        # Unknown keys would silently mean "no bound". The trap is real: the spec's
        # own §5.4 examples write `Min:`/`Max:` capitalised, while this config
        # format is lowercase, so copying one in would remove the bound with no
        # signal — the same silent-typo class the reference-name check closes.
        # `unknown_keys` carries the repr handling this needs: YAML keys are not
        # necessarily strings, so neither `sorted` on mixed types nor `.lower()` is
        # safe on the raw keys, and reprs must be joined rather than formatted as a
        # list. It lives in one place so all five key checks share one implementation.
        unknown, shown = unknown_keys(rule, ("min", "max"))
        if unknown:
            hint = (
                " (bounds are lowercase 'min'/'max' here, unlike the capitalised"
                " form in the spec's entity examples)"
                if any(canon(k) in ("min", "max") for k in unknown)
                else ""
            )
            raise ConfigError(
                f"clamping for {attr_name!r}: unknown bound key(s) {shown}; "
                f"expected 'min' and/or 'max'{hint}"
            )
        min_val = rule.get("min")
        max_val = rule.get("max")
        parsed = ClampRule(min_val=min_val, max_val=max_val)
        for label, ref in (("min", min_val), ("max", max_val)):
            if ref is None:
                continue
            # `bool` is an int subclass; a YAML `max: true` would otherwise become
            # a silent ceiling of 1.0, which `require_number` rejects everywhere else.
            if isinstance(ref, bool) or not isinstance(ref, (int, float, str)):
                raise ConfigError(
                    f"clamping for {attr_name!r}: {label} must be a number or an "
                    f"attribute name, got {ref!r}"
                )
            if not isinstance(ref, str) and finite_number(ref) is None:
                raise ConfigError(
                    f"clamping for {attr_name!r}: {label} must be finite, got "
                    f"{ref!r} (omit the bound to leave that side unbounded)"
                )
            if isinstance(ref, str) and ref not in known:
                raise ConfigError(
                    f"clamping for {attr_name!r}: {label} references unknown "
                    f"attribute {ref!r}; declared attributes are {sorted(known)}"
                )
        rules[attr_name] = parsed

    # Cycle detection (§5.4: circular dependencies MUST NOT be created). Iterative
    # white/grey/black DFS on an explicit ENTER/EXIT stack. Recursing here was half
    # of #107: a legal 1000-long reference chain overflowed the interpreter stack
    # while merely VALIDATING, and because the recursive version re-walked every
    # path from every rule it also enumerated paths rather than nodes, which made a
    # 20-level diamond lattice take ~13s to accept and a 30-level one never finish.
    #
    # `colour` is shared across roots — that sharing is what collapses the lattice.
    #   absent = white (unvisited)
    #   False  = grey  (on the chain currently being explored)
    #   True   = black (already proven acyclic)
    # A black node must be SKIPPED, not reported: two rules legitimately referencing
    # one attribute (a diamond) would otherwise be rejected as a cycle. `path`
    # mirrors the grey chain so a back edge can still name the full cycle.
    colour: Dict[str, bool] = {}
    for root in rules:
        if root in colour:
            continue
        stack: List[tuple] = [(root, False)]  # (name, leaving)
        path: List[str] = []
        while stack:
            name, leaving = stack.pop()
            if leaving:
                colour[name] = True
                path.pop()
                continue
            state = colour.get(name)
            if state is True:
                continue
            if state is False:
                cycle = path[path.index(name):] + [name]
                raise ConfigError(
                    "clamping: circular bound reference: "
                    + " -> ".join(cycle)
                    + " (bounds must not form a cycle; see spec 5.4)"
                )
            colour[name] = False
            path.append(name)
            stack.append((name, True))
            rule = rules.get(name)
            if rule is not None:
                # Reversed, so `min` is explored before `max` as the recursive walk
                # did — a reported cycle path must not depend on this rewrite.
                for ref in reversed(bound_references(rule)):
                    stack.append((ref, False))
    return rules


def apply_bounds(
    value: float, min_v: Optional[float], max_v: Optional[float]
) -> float:
    """§5.3's clamp: max(V_min, min(V_max, value)) — min wins if min > max."""
    if max_v is not None:
        value = min(value, max_v)
    if min_v is not None:
        value = max(value, min_v)
    return value


def bound_from_resolved(
    val: Optional[float | str], resolved: Dict[str, float]
) -> Optional[float]:
    """One bound whose references are already resolved: a number stands alone, a
    name reads the referenced attribute's clamped Current Value out of `resolved`."""
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    return resolved[val]


def resolve_clamp_value(
    val: Optional[float | str],
    attributes: Dict[str, AttributeState],
    clamp_rules: Dict[str, ClampRule],
    memo: Optional[Dict[str, float]] = None,
) -> Optional[float]:
    """Resolve one bound: a number stands alone; a name is the referenced
    attribute's clamped Current Value (§5.4 rule 1 + §5.3's definition)."""
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    # Attribute reference; unknown names were rejected in parse_clamping.
    if val not in attributes:
        raise ConfigError(
            f"clamping: bound references unknown attribute {val!r}"
        )
    return clamped_current(val, attributes, clamp_rules, memo)


def clamped_current(
    name: str,
    attributes: Dict[str, AttributeState],
    clamp_rules: Dict[str, ClampRule],
    memo: Optional[Dict[str, float]] = None,
) -> float:
    """The attribute's Current Value per §5.3 — pipeline result, clamped.

    This is the single definition of a clamped Current Value: the display path
    and attribute-reference bound resolution (§5.4) both come through here.

    The walk down the bound-reference graph is iterative, resolving referenced
    attributes before their dependents. Mutual recursion with `resolve_clamp_value`
    was #107: a legal 1000-long reference chain raised an uncaught RecursionError —
    a multi-thousand-frame traceback and exit 1 where every other malformed config
    gets a message and exit 2 — and re-walking a shared reference once per PATH
    rather than once per NODE made a 20-level diamond lattice take ~13s and a
    30-level one hang. The explicit stack fixes the depth; `memo`, which doubles as
    this walk's resolved-value table, fixes the work.

    `memo` caches clamped Current Values for the span of ONE consistent read — a
    span in which no Base Value and no modifier list changes. `clamped_current` is
    pure in `(attributes, clamp_rules)`, so within such a span the cached float is
    bit-identical to a fresh computation. The display loop shares one memo per row
    (nothing mutates between a row's reads, and sharing it is what stops each of N
    attributes re-walking the same chain); `clamp_base_values` passes a fresh one
    per written attribute, because its loop writes a Base Value between iterations.
    Never store a memo on anything longer-lived than one such span.

    The grey-set check guards cycles ONLY, and is unreachable: `parse_clamping`
    rejects them, so hitting one means a validation bug — fail loudly with the chain
    instead of looping. Depth needs no guard now that the walk is iterative.
    """
    if memo is None:
        memo = {}
    if name in memo:
        return memo[name]
    stack: List[tuple] = [(name, False)]  # (attribute, leaving)
    on_path: List[str] = []               # grey chain, for the error message
    grey: set = set()                     # same members, O(1) membership
    while stack:
        node, leaving = stack.pop()
        if leaving:
            # Every reference of `node` is in `memo` by now: LIFO drains all of its
            # ENTER frames — each either already memoised or fully resolved — before
            # this EXIT frame is reached.
            value = compute_unclamped(attributes[node])
            rule = clamp_rules.get(node)
            if rule is not None:
                min_v = bound_from_resolved(rule.min_val, memo)
                max_v = bound_from_resolved(rule.max_val, memo)
                value = apply_bounds(value, min_v, max_v)
            memo[node] = value
            # Keeps `grey` exactly equal to the contents of `on_path`. On its own
            # this line cannot change an outcome — a resolved node is in `memo`, and
            # the ENTER branch below tests `memo` before `grey`, so it never reaches
            # the grey check. It is here so the invariant holds if that order ever
            # changes, not as live cycle protection.
            grey.discard(node)
            on_path.pop()
            continue
        if node in memo:
            continue
        # `parse_clamping` rejects a bound naming an undeclared attribute, so this is
        # unreachable through a parsed config. It matters for a caller that builds
        # `ClampRule`s directly (the test suite does): without it, a reference two or
        # more hops from the entry point surfaces as a bare `KeyError` from the memo
        # lookup at EXIT rather than as a ConfigError.
        if node not in attributes:
            raise ConfigError(
                f"clamping: bound references unknown attribute {node!r}"
                + (f" (via {' -> '.join(on_path)})" if on_path else "")
            )
        if node in grey:
            raise ConfigError(
                "clamping: circular bound reference during resolution: "
                + " -> ".join(on_path + [node])
            )
        grey.add(node)
        on_path.append(node)
        stack.append((node, True))
        rule = clamp_rules.get(node)
        if rule is not None:
            # Reversed so `min` resolves before `max`, matching the recursion this
            # replaces; a duplicate or already-resolved reference is skipped at its
            # own ENTER frame.
            for ref in reversed(bound_references(rule)):
                if ref not in memo:
                    stack.append((ref, False))
    return memo[name]


def compute_unclamped(state: AttributeState) -> float:
    """Run the modifier pipeline, steps 1-6 — WITHOUT clamping.

    This is not a Current Value: §5.3 puts the clamp inside that definition
    (step 7). Use `clamped_current` for anything that needs a Current Value,
    including resolving an attribute-reference bound (§5.4).
    """
    # Step 1: Base
    result = state.base_value

    # Step 2: Add modifiers (pre-multiply)
    result += sum(magnitude for _owner, magnitude in state.add_modifiers)

    # Step 3: group Multiply modifiers by Channel. A magnitude is a factor (1.25 = +25%,
    # 0.75 = -25%). Modifiers sharing a Channel add their bonuses (factor - 1); a modifier
    # with no Channel is its own implicit singleton channel.
    bonus: Dict[Any, float] = {}
    count: Dict[Any, int] = {}
    alone: Dict[Any, float] = {}
    for i, (_owner, channel, factor) in enumerate(state.multiply_modifiers):
        key = channel if channel is not None else ("<singleton>", i)
        bonus[key] = bonus.get(key, 0.0) + (factor - 1.0)
        count[key] = count.get(key, 0) + 1
        alone[key] = factor

    # Step 4: multiply all channel factors together. A channel of one modifier is that
    # modifier's factor, exactly.
    for key, total in bonus.items():
        result *= alone[key] if count[key] == 1 else 1.0 + total

    # Step 5: AddPost
    result += sum(magnitude for _owner, magnitude in state.add_post_modifiers)

    # Step 6: Override
    if state.override_value is not None:
        result = state.override_value

    # Step 7 (clamping) is applied by the caller against the attribute's ClampRule.
    return result


def apply_instant_modifiers(
    modifiers: List[Modifier],
    attributes: Dict[str, AttributeState],
) -> List[str]:
    """Instant effects permanently change the base value.

    Returns the attributes whose Base Value was written, in authored write order
    and without duplicates, so the caller can clamp exactly those. The order is
    deliberate: clamping is order-sensitive when one attribute's bound references
    another, and a set would make results depend on the hash seed and so differ
    between runs of the same config.
    """
    written: List[str] = []
    for mod in modifiers:
        if mod.attribute not in attributes:
            continue
        state = attributes[mod.attribute]
        if mod.attribute not in written:
            written.append(mod.attribute)
        if mod.operation == "Add":
            state.base_value += mod.value
        elif mod.operation == "Multiply":
            # Spec §5.2: an Instant Multiply multiplies the Base Value by the magnitude,
            # a factor as in the Current-Value pipeline. Channel grouping does not apply
            # to a Base-Value write; each Instant Multiply scales independently in
            # authored order. A magnitude of 1 is therefore the identity.
            state.base_value *= mod.value
        elif mod.operation == "Override":
            state.base_value = mod.value
        elif mod.operation == "AddPost":
            state.base_value += mod.value
    return written


def apply_periodic_modifiers(
    modifiers: List[Modifier],
    attributes: Dict[str, AttributeState],
) -> List[str]:
    """Apply one periodic execution of a durational effect to the Base Value.

    Spec §5.2: a periodic execution applies only `Add` / `AddPost` / `Override` to
    the Base Value. `Multiply` is deliberately skipped here — a periodic
    Multiply-to-base would compound every tick and double-count against the effect's
    own Current-Value contribution. That Current-Value contribution is registered
    separately at application time (see the periodic branch in `run_simulation`), so
    skipping it here drops it from the base write only, not from the pipeline.
    """
    base_writes = [m for m in modifiers if m.operation != "Multiply"]
    return apply_instant_modifiers(base_writes, attributes)


def write_base_values(
    modifiers: List[Modifier],
    attributes: Dict[str, AttributeState],
    clamp_rules: Dict[str, "ClampRule"],
    periodic: bool = False,
) -> List[str]:
    """One complete Base Value write: clamp, apply, clamp (spec §5.4).

    Every base write — an Instant application, an execute-on-application first
    execution, a periodic execution — goes through here. The stored Base of each
    attribute about to be written is first clamped to its CURRENT bounds, then
    the operations apply, then the result is clamped.

    The leading clamp is what makes a write land on the value the player sees. A
    Base can legitimately sit above its bound: heal to 150 under a temporary
    +50 MaxHealth, and once the buff expires the Base is still 150 while the
    Current Value reads 100. Without the leading clamp a 30-point hit would take
    the hidden 150 to 120, which still reads 100 — an invisible hit. With it the
    write is 150 -> 100 -> 70.

    Only the attributes this write targets are touched, so a temporary reduction
    of a bound with no write against the dependent attribute still recovers.
    """
    apply = apply_periodic_modifiers if periodic else apply_instant_modifiers
    targets: List[str] = []
    for mod in modifiers:
        if periodic and mod.operation == "Multiply":
            continue  # not a base write on a periodic execution (§5.2)
        if mod.attribute in attributes and mod.attribute not in targets:
            targets.append(mod.attribute)
    clamp_base_values(targets, attributes, clamp_rules)
    written = apply(modifiers, attributes)
    clamp_base_values(written, attributes, clamp_rules)
    return written


def add_duration_modifiers(
    owner_id: int,
    modifiers: List[Modifier],
    attributes: Dict[str, AttributeState],
    priority: int = 0,
) -> None:
    """Duration/Infinite effects add temporary modifiers to CurrentValue.

    Each entry is tagged with the owning instance's `uid`; removal filters
    on that id, so stacked effects on one attribute can expire in any order even
    if they share a name.
    """
    for mod in modifiers:
        if mod.attribute not in attributes:
            continue
        state = attributes[mod.attribute]
        if mod.operation == "Add":
            state.add_modifiers.append((owner_id, mod.value))
        elif mod.operation == "Multiply":
            state.multiply_modifiers.append((owner_id, mod.channel, mod.value))
        elif mod.operation == "AddPost":
            state.add_post_modifiers.append((owner_id, mod.value))
        elif mod.operation == "Override":
            state.override_entries.append((owner_id, mod.value, priority))


def remove_duration_modifiers(
    owner_id: int,
    attributes: Dict[str, AttributeState],
) -> None:
    """Remove every modifier owned by an expiring effect instance."""
    for state in attributes.values():
        state.add_modifiers = [e for e in state.add_modifiers if e[0] != owner_id]
        state.multiply_modifiers = [
            e for e in state.multiply_modifiers if e[0] != owner_id
        ]
        state.add_post_modifiers = [
            e for e in state.add_post_modifiers if e[0] != owner_id
        ]
        state.override_entries = [
            e for e in state.override_entries if e[0] != owner_id
        ]


def replace_duration_modifiers(
    owner_id: int,
    old: List[Modifier],
    new: List[Modifier],
    attributes: Dict[str, AttributeState],
    priority: int = 0,
) -> None:
    """Give a running instance the modifiers of a later application (§9.6 RunInMerge).

    When the two lists differ only in their values, each value is replaced where it
    stands, so the instance keeps its place among the modifiers of its attributes
    (the order an `Override` tie is broken by, §5.3). Otherwise the old modifiers
    are removed and the new ones registered.
    """
    def shape(mods: List[Modifier]) -> list:
        return [(m.attribute, m.operation, m.channel) for m in mods if m.attribute in attributes]

    if shape(old) != shape(new):
        remove_duration_modifiers(owner_id, attributes)
        add_duration_modifiers(owner_id, new, attributes, priority)
        return
    fields = {"Add": "add_modifiers", "Multiply": "multiply_modifiers",
              "AddPost": "add_post_modifiers", "Override": "override_entries"}
    pending: Dict[tuple, List[float]] = {}
    for mod in new:
        if mod.attribute in attributes:
            pending.setdefault((mod.attribute, mod.operation), []).append(mod.value)
    for (attribute, operation), values in pending.items():
        entries = getattr(attributes[attribute], fields[operation])
        position = 1 if operation != "Multiply" else 2
        for index, entry in enumerate(entries):
            if entry[0] == owner_id:
                entries[index] = entry[:position] + (values.pop(0),) + entry[position + 1:]


def parse_simulation(sim_def: Any) -> Dict[str, float]:
    """Validate the `simulation` block and return it.

    Called from both `simulate()` and `main()`. `main()` needs it because the CLI
    flags fall back to this block, and `simulate()` needs it so a direct library
    caller — the test suite, or a consuming skill importing this module — gets the
    same rejection rather than a silently substituted default. A typo'd `timestap`
    would otherwise simulate at the default resolution and quietly change the whole
    x-axis of the result.
    """
    # A present-but-empty `simulation:` is read as absent rather than rejected, unlike
    # `attributes:`. The asymmetry is deliberate: every key here is optional and has
    # both a default and a CLI override, so an empty block loses nothing, whereas an
    # empty `attributes:` describes a world with nothing in it to simulate.
    if sim_def is None:
        sim_def = {}
    if not isinstance(sim_def, dict):
        raise ConfigError(
            f"simulation must be a mapping with 'duration' and/or 'timestep', got "
            f"{sim_def!r}"
        )
    unknown, shown = unknown_keys(sim_def, SIMULATION_KEYS)
    if unknown:
        raise ConfigError(
            f"simulation: unknown key(s) {shown}; expected keys are "
            f"{sorted(SIMULATION_KEYS)}"
            f"{join_hints(casing_hint(unknown, SIMULATION_KEYS))}"
        )
    for key in SIMULATION_KEYS:
        if key in sim_def:
            value = sim_def[key]
            # `bool` is an int subclass, so a YAML `duration: yes` would otherwise
            # simulate exactly one second.
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ConfigError(
                    f"simulation: {key} must be a number, got {value!r}"
                )
            if finite_number(value) is None:
                raise ConfigError(
                    f"simulation: {key} must be finite, got {value!r}"
                )
    # A zero or negative timestep divides by zero when the step count is computed —
    # the same never-advances class as `period: 0`, which is already rejected, and
    # the last remaining traceback-and-exit-1 path reachable from a plausible typo.
    if "timestep" in sim_def and sim_def["timestep"] <= 0:
        raise ConfigError(
            f"simulation: timestep must be > 0, got {sim_def['timestep']!r}"
        )
    if "duration" in sim_def and sim_def["duration"] < 0:
        raise ConfigError(
            f"simulation: duration must be >= 0, got {sim_def['duration']!r}"
        )
    return sim_def


def transitive_references(name: str, clamp_rules: Dict[str, ClampRule]) -> set:
    """All attributes reachable from `name` via clamp-bound references."""
    seen: set = set()
    stack = [name]
    while stack:
        rule = clamp_rules.get(stack.pop())
        if rule is None:
            continue
        for ref in bound_references(rule):
            if ref not in seen:
                seen.add(ref)
                stack.append(ref)
    return seen


def clamp_base_values(
    attr_names: Iterable[str],
    attributes: Dict[str, AttributeState],
    clamp_rules: Dict[str, ClampRule],
) -> None:
    """Clamp the Base Value of attributes that were just written.

    Only called immediately after a base write (an Instant application or a
    periodic execution), and only for the attributes that write touched. §5.2
    permits Base Values to change only through those paths, so clamping every
    attribute's base on every step would let a *temporary* Current-Value debuff
    on a referenced bound (e.g. `max: MaxHealth`) write through and permanently
    destroy the dependent attribute's base. Clamping of the Current Value is a
    read-time concern — §5.3's formula wraps the result in min/max, and §5.4
    resolves an attribute-reference bound against that attribute's Current Value.
    """
    # Clamp in dependency order — a referenced attribute before its dependents —
    # with the incoming (authored) order as the tiebreak among independents.
    # Clamping a referenced attribute's base changes its clamped Current Value,
    # so the order among interdependent attributes changes the result; the
    # reference graph is a DAG (parse_clamping rejects cycles), so dependency
    # order gives the unique fixed answer.
    # Kahn's algorithm, keyed on the authored index so ties break as they did when
    # this was a scan for the first ready attribute. That scan emitted the same
    # sequence — `remaining` preserved authored relative order, so "first ready
    # element" is "authored-earliest ready element", and on a DAG an attribute never
    # reaches itself, which made the old self-excluding slice a no-op — but it
    # rebuilt a candidate set per scan step. That is cubic in the batch size: timed
    # in isolation on a 1000-attribute reference chain it took 6.2s, so it would
    # have become #107's remaining bottleneck the moment resolution went linear.
    remaining = [n for n in attr_names if n in attributes]
    # Transitive, not direct: with `A max: C`, `C max: B` and a batch writing {A, B}
    # but not C, A still depends on B through C.
    reach = {n: transitive_references(n, clamp_rules) for n in remaining}
    member = set(remaining)
    blockers = {n: reach[n] & member for n in remaining}
    dependents: Dict[str, List[str]] = {n: [] for n in remaining}
    for n in remaining:
        for b in blockers[n]:
            dependents[b].append(n)
    index_of = {n: i for i, n in enumerate(remaining)}
    ready = [i for i, n in enumerate(remaining) if not blockers[n]]
    heapq.heapify(ready)
    ordered: List[str] = []
    while ready:
        name = remaining[heapq.heappop(ready)]
        ordered.append(name)
        for dep in dependents[name]:
            blockers[dep].discard(name)
            if not blockers[dep]:
                heapq.heappush(ready, index_of[dep])
    if len(ordered) != len(remaining):  # unreachable: cycles rejected at parse time
        stuck = [n for n in remaining if blockers[n]]
        raise ConfigError(
            f"clamping: could not order base clamp for {stuck!r}"
        )

    for attr_name in ordered:
        rule = clamp_rules.get(attr_name)
        if rule is None:
            continue
        state = attributes[attr_name]
        # A fresh memo per attribute, shared only between this rule's two bounds —
        # no write happens between them. It must NOT span the loop: the write below
        # changes this attribute's clamped Current Value, and the dependency ordering
        # above exists precisely so each later clamp sees the earlier ones' writes.
        # (That ordering does in fact mean a batch-wide memo would happen to be
        # correct today, since any reader of a batch member is ordered after it. But
        # that rides on an invariant of the code above; scoping the memo to one
        # iteration is correct by construction, costs nothing measurable, and will
        # not turn a future ordering bug into silently wrong numbers.)
        memo: Dict[str, float] = {}
        min_v = resolve_clamp_value(rule.min_val, attributes, clamp_rules, memo)
        max_v = resolve_clamp_value(rule.max_val, attributes, clamp_rules, memo)
        state.base_value = apply_bounds(state.base_value, min_v, max_v)


def build_world(config: Any) -> tuple:
    """Validate a config and return `(attributes, clamp_rules, effects)`.

    Shared by every entry point, so the CLI, `simulate()` and `run_trace()` reject
    exactly the same configs.
    """

    # An empty YAML file loads as None, which used to traceback in main() before the
    # ConfigError handler could turn it into a message.
    if not isinstance(config, dict):
        raise ConfigError(
            f"config must be a mapping with keys {sorted(TOP_LEVEL_KEYS)}, got "
            f"{config!r}"
        )
    unknown, shown = unknown_keys(config, TOP_LEVEL_KEYS)
    if unknown:
        raise ConfigError(
            f"config: unknown top-level key(s) {shown}; expected keys are "
            f"{sorted(TOP_LEVEL_KEYS)}"
            f"{join_hints(casing_hint(unknown, TOP_LEVEL_KEYS))}"
        )
    # Validated here as well as in main(), so importing callers get the same errors.
    parse_simulation(config.get("simulation", {}))

    # Initialize attributes
    # A present-but-empty `attributes:` is rejected, not read as {}. YAML gives None
    # there, and treating that as "no attributes" would be both a silent acceptance
    # of a config that can simulate nothing and inconsistent with `clamping:` and
    # `effects:`, which reject a null block. It also kept main()'s own
    # `config.get("attributes", {})` — which sees the raw None, not this default —
    # crashing with an AttributeError after simulate() had already succeeded.
    attr_defs = config.get("attributes", {})
    if not isinstance(attr_defs, dict):
        raise ConfigError(
            f"attributes must be a mapping of attribute name to initial value, got "
            f"{attr_defs!r}"
        )
    attributes: Dict[str, AttributeState] = {}
    for name, base_val in attr_defs.items():
        # A non-string name crashes the `sorted(attributes)` used for the CSV header
        # and the error messages; `float(True)` would silently make a YAML
        # `Health: yes` an attribute worth 1.0.
        if not isinstance(name, str):
            raise ConfigError(
                f"attributes: attribute name must be a string, got {name!r}"
            )
        if isinstance(base_val, bool) or not isinstance(base_val, (int, float)):
            raise ConfigError(
                f"attribute {name!r}: initial value must be a number, got "
                f"{base_val!r}"
            )
        if finite_number(base_val) is None:
            raise ConfigError(
                f"attribute {name!r}: initial value must be finite, got "
                f"{base_val!r}"
            )
        attributes[name] = AttributeState(base_value=float(base_val))

    # Parse clamping (validates rule keys, bound references, and acyclicity)
    clamp_rules = parse_clamping(config.get("clamping", {}), attributes)

    # Parse effects
    effects = parse_effects(config.get("effects", []))

    # A modifier naming an attribute that does not exist would silently no-op
    # while the run still reported the effect as applied.
    for effect in effects:
        for mod in effect.modifiers:
            if mod.attribute not in attributes:
                raise ConfigError(
                    f"effect {effect.name!r}: modifier targets unknown attribute "
                    f"{mod.attribute!r}; declared attributes are "
                    f"{sorted(attributes)}"
                )

    # An initial value outside its declared bounds is stored as given: building the
    # world is not a write (§5.2). Reads clamp it, and the first write re-clamps it.

    return attributes, clamp_rules, effects


# Order of events falling on one instant: every application first (in config
# order), then periodic executions, then expiries — the last two in the order
# their instances were applied. "Executions before expiries" is what lets an
# execution due exactly at expiry still run (a 10 s effect with a 1 s period and
# no execution on application executes 10 times, not 9).
PHASE_APPLY, PHASE_TICK, PHASE_EXPIRE = 0, 1, 2
# A call made at the end of an instant (`call_at`): a capture or a restore. It runs
# after every event due at its time, so a capture sees a closed instant (§14.2).
PHASE_CALL = 3

# The save format version this simulator writes and reads (§14.2).
SNAPSHOT_VERSION = 1
# An explicit removal (`remove_at`) is an external action like an application, so
# it runs with them: after every application at that instant, in config order, and
# before the executions and expiries due then — an execution of the removed
# instance due at the same instant does not happen (§9.3 rule 6).
PHASE_REMOVE = 0.5


def matches_tag(tag_counts: Dict[str, int], tag: str) -> bool:
    """§7.3 `MatchesTag`: `tag` itself or any descendant of it is held."""
    prefix = tag + "."
    return any(held == tag or held.startswith(prefix) for held in tag_counts)

# A run that would process more events than this is reported rather than left to
# grind: a period of 1e-9 over 20 s is 2e10 executions.
MAX_EVENTS = 5_000_000


@dataclass
class TraceEvent:
    """One thing that happened, and the world immediately after it.

    `kind` is one of `apply`, `tick`, `expire`, `remove`, `merge`, `queued`,
    `refreshed`, `rejected`. The three state mappings are filled only when the engine records
    snapshots (`run_trace` does; `simulate` samples rows instead).

    `application` is the index of the config `effects` entry whose application
    produced the event — its `apply` / `merge` / `queued` / `refreshed` /
    `rejected`, the execution on application that follows an `apply`, the
    removal of the oldest instance a `ReplaceOldest` application makes, and the
    removals its `remove_effects_with_tags` makes (§9.1). It is None for everything
    that happens later (executions, expiries, removals, a queued instance
    starting).
    """
    time: float
    kind: str
    effect: str
    application: Optional[int] = None
    attributes: Optional[Dict[str, float]] = None   # clamped Current Values
    base_values: Optional[Dict[str, float]] = None
    tags: Optional[Dict[str, int]] = None           # tag -> reference count (> 0)
    # For an event of a call (`call_at`): the call's `order`, and the name of the
    # snapshot it wrote or read. `kind` is then `save` or `restore`, `effect` empty.
    call: Optional[int] = None
    save: Optional[str] = None
    # The GC's grants after the event, in grant order (§8.1), as `Grant` copies.
    # A title grant and its removal are events of kind `grant` / `ungrant` with
    # `effect` empty and `title` the caller's key: a grant has no notification of
    # its own (§9.8), so a trace for readers leaves them out.
    grants: Optional[List[Grant]] = None
    title: Optional[int] = None
    # A cue notification (§12.4) is an event of kind `cue` right after the event
    # that caused it: `effect` is the effect's Name, `cue` the tag and `notify`
    # one of `Execute`, `Add`, `Remove`.
    cue: Optional[str] = None
    notify: Optional[str] = None
    # `GetActiveCues` after the event: `(tag, effect name, level)` per cue tag
    # whose count is at least 1, from the running instance that became active
    # first, in the order those instances became active.
    active_cues: Optional[List[tuple]] = None


class Engine:
    """Event-driven core: owns the world state and a time-ordered event queue.

    `advance_to(t)` processes every event at or before `t`, in order, and returns
    them. Calling it once with the horizon or many times with increasing sample
    times processes the identical sequence, which is what makes sampled results
    independent of the sampling step.
    """

    def __init__(self, config: Any, levels: Optional[List[int]] = None,
                 generated: Iterable[int] = (), grants: Iterable[tuple] = (),
                 seed: Optional[int] = None,
                 executions: Optional[Dict[int, tuple]] = None,
                 execute: Any = None,
                 cues: Optional[Dict[int, tuple]] = None,
                 definition: Any = None) -> None:
        """`levels[i]` is the Level of config entry `i` (default 1); the entries
        listed in `generated` are runtime-generated effects; `grants` are the
        controller configuration's grants, `(ability, level, input)`, made at
        creation (§4.3 step 4). None is a key of the YAML config: a caller that
        knows them passes them here.

        Execution Calculations (§9.5) are a seam: `executions[i]` lists the
        calculations of config entry `i`, opaque here, and `execute(calculation,
        stream)` runs one, drawing from `stream` (`context.RNG`), and returns the
        modifiers it writes to the Base Values. `seed` is the Seed of the
        controller stream: each application of an effect with calculations draws
        a derived seed from it before the tests of §9.1, whatever their result,
        and the instance holds the stream of that seed (§9.5 rule 3).

        `cues[i]` lists the gameplayCues of config entry `i` (§12.4). The engine
        counts them per tag over its running instances and emits a `cue` event
        for each notification.

        `definition(name, level)` returns the effect an expiry applies (§9.2
        "Expiration effects"), evaluated at the expired instance's level, with
        `instance_id` -1 (no config entry applied it). Without it, a name is the
        first config entry of that `name`, as it is, and a name no entry has is
        a config error."""
        self.attributes, self.clamp_rules, self.effects = build_world(config)
        generated = set(generated)
        executions = executions or {}
        cues = cues or {}
        self.effects = [
            dataclasses.replace(
                effect,
                level=levels[effect.instance_id] if levels else 1,
                generated=effect.instance_id in generated,
                executions=tuple(executions.get(effect.instance_id, ())),
                gameplay_cues=tuple(dict.fromkeys(cues.get(effect.instance_id, ()))),
            )
            for effect in self.effects
        ]
        if any(effect.executions for effect in self.effects) and (seed is None or execute is None):
            raise ConfigError("an effect with executions needs a controller seed and "
                              "an execute callback")
        # The controller stream (§9.5 rule 3): Seed `seed`, Sub 0. It gives
        # derived seeds and nothing else. Every GC holds one: when no Seed is
        # given this engine picks Seed 0 (§9.5 rule 5), and it is then state like
        # any other (§14.3.6).
        self.stream = Stream(seed if seed is not None else 0)
        self._execute_calculation = execute
        self.attribute_names: List[str] = sorted(self.attributes)
        self.instances: List[EffectInstance] = []  # active, in application order
        # Applications waiting behind a running RunInSequence instance, per effect.
        self.queues: Dict[str, List[Queued]] = {}
        self.tag_counts: Dict[str, int] = {}
        # Per cue tag, the running instances that carry it (§12.4 counting).
        self.cue_counts: Dict[str, int] = {}
        # The handle each application returned, by config entry. This is the
        # caller's memory, not the GC's: a restore leaves it as it is (§14.4).
        self._handles: Dict[int, int] = {}
        # The greatest handle the GC has issued (§9.9). Never issued twice.
        self._last_handle = 0
        # The GC's grants in grant order (§8.1), and the greatest grant handle it
        # has issued: one sequence for every grant, whatever made it.
        self.grants: List[Grant] = []
        self._last_grant_handle = 0
        # The caller's memory, like `_handles`: the handle each title grant
        # returned, and the config entry whose application was issued each effect
        # handle (the application that started the instance, or queued it).
        self._grant_handles: Dict[int, int] = {}
        self.creators: Dict[int, int] = {}
        for ability, level, bound in grants:
            self._make_grant(ability, level, bound, 0)
        self.record_snapshots = False
        self._heap: List[tuple] = []
        self._pushed = 0
        self._next_uid = 0
        self._processed = 0
        self._out: List[TraceEvent] = []
        if definition is None:
            first: Dict[str, ActiveEffect] = {}
            for effect in self.effects:
                first.setdefault(effect.name, effect)
            for effect in self.effects:
                for listed in effect.expiration_effects:
                    if listed not in first:
                        raise ConfigError(
                            f"effect {effect.name!r}: expiration_effects names "
                            f"{listed!r}, which no entry of effects has")

            def definition(name: str, level: int) -> ActiveEffect:
                return dataclasses.replace(first[name], instance_id=-1, apply_at=None,
                                           remove_at=None, level=level)
        self._expiration_definition = definition
        for effect in self.effects:
            if effect.apply_at is not None:
                self._push(effect.apply_at, PHASE_APPLY, effect.instance_id, 0, effect)
            if effect.remove_at is not None:
                self._push(
                    effect.remove_at, PHASE_REMOVE, effect.instance_id, 0, effect
                )

    # ------------------------------------------------------------------ reads
    def current_values(self) -> Dict[str, float]:
        """Clamped Current Value of every attribute (§5.3), unrounded."""
        memo: Dict[str, float] = {}
        return {
            name: clamped_current(name, self.attributes, self.clamp_rules, memo)
            for name in self.attribute_names
        }

    def base_values(self) -> Dict[str, float]:
        return {n: self.attributes[n].base_value for n in self.attribute_names}

    # ------------------------------------------------------------- scheduling
    def _push(self, time: float, phase: int, order: int, n: int, payload: Any) -> None:
        # `_pushed` is a unique tiebreak so the heap never compares payloads.
        self._pushed += 1
        heapq.heappush(
            self._heap, (qtime(time), phase, order, n, self._pushed, time, payload)
        )

    def _push_tick(self, inst: EffectInstance, n: int) -> None:
        """Schedule execution `n` at `start + n × period`.

        Multiplying rather than accumulating is the whole point: adding a period
        of 1/60 sixty times does not land on 1.0, and the error grows with `n`.
        """
        period = inst.definition.period
        time = inst.start + n * period
        # A positive period is not sufficient for progress: on the TIME_DP grid a
        # tiny period rounds away entirely, and at very large `t` the float
        # addition itself is a no-op. Either would spin forever at one instant.
        if qtime(time) <= qtime(inst.start + (n - 1) * period):
            raise ConfigError(
                f"effect {inst.definition.name!r}: period {period!r} does "
                f"not advance the tick schedule at t={time!r} (schedules are "
                f"quantised to {TIME_DP} decimal places); use a larger period"
            )
        # An execution due at the instance's own expiry is put on exactly the
        # expiry time, so "executions before expiries" decides the order rather
        # than a one-ulp difference between two sums. (A merge that moves the end
        # onto an execution already scheduled is not re-snapped; that only
        # matters beyond |t| = 2**19, where the grid stops absorbing an ulp.)
        if inst.expire_at is not None and same_instant(time, inst.expire_at):
            time = inst.expire_at
        self._push(time, PHASE_TICK, inst.uid, n, inst)

    def call_at(self, time: float, order: int, call: Any) -> None:
        """Run `call(engine, now)` at `time`, after every event due then, calls
        at one instant in ascending `order`. Its events carry `call = order`."""
        self._push(time, PHASE_CALL, order, 0, call)

    def grant_at(self, time: float, order: float, grant: TitleGrant) -> None:
        """A title grant (`GrantAbility`, §4.5) at `time`, processed with the
        applications of its instant in ascending `order` (an application's order
        is its config index), and its `RemoveAbility` at `grant.remove_at` with the
        explicit removals."""
        self._push(time, PHASE_APPLY, order, 0, grant)
        if grant.remove_at is not None:
            self._push(grant.remove_at, PHASE_REMOVE, order, 0, grant)

    def _issue_handle(self, effect: ActiveEffect) -> int:
        """The next handle (§9.9). A generated effect takes none (§14.4 step 4)."""
        if effect.generated:
            return 0
        self._last_handle += 1
        self.creators[self._last_handle] = effect.instance_id
        return self._last_handle

    def _emit(self, time: float, kind: str, effect: str, save: Optional[str] = None) -> None:
        event = TraceEvent(time=time, kind=kind, effect=effect, save=save)
        if self.record_snapshots:
            event.attributes = self.current_values()
            event.base_values = self.base_values()
            event.tags = dict(self.tag_counts)
            event.grants = [dataclasses.replace(g) for g in self.grants]
            event.active_cues = self.active_cues()
        self._out.append(event)

    # ------------------------------------------------------------- cues (§12.4)
    def active_cues(self) -> List[tuple]:
        """`GetActiveCues`: one `(tag, effect name, level)` per cue tag whose count
        is at least 1, from the running instance carrying it that became active
        first, in the order those instances became active. Two tags of one
        instance are in the order its effect lists them."""
        listed: Dict[str, tuple] = {}
        for inst in self.instances:
            for tag in inst.definition.gameplay_cues:
                if tag not in listed:
                    listed[tag] = (tag, inst.definition.name, inst.definition.level)
        return list(listed.values())

    def _cue(self, now: float, notify: str, tag: str, effect: str) -> None:
        self._emit(now, "cue", effect)
        self._out[-1].cue, self._out[-1].notify = tag, notify

    def _cues_executed(self, effect: ActiveEffect, now: float) -> None:
        """`Execute` for each cue tag: an Instant application, a periodic execution."""
        for tag in effect.gameplay_cues:
            self._cue(now, "Execute", tag, effect.name)

    def _cues_started(self, inst: EffectInstance, now: float) -> None:
        """An instance became active: `Add` for each tag whose count goes 0 -> 1."""
        for tag in inst.definition.gameplay_cues:
            self.cue_counts[tag] = self.cue_counts.get(tag, 0) + 1
            if self.cue_counts[tag] == 1:
                self._cue(now, "Add", tag, inst.definition.name)

    def _cues_ended(self, inst: EffectInstance, now: float) -> None:
        """An instance ended: `Remove` for each tag whose count goes 1 -> 0."""
        for tag in inst.definition.gameplay_cues:
            remaining = self.cue_counts[tag] - 1
            if remaining:
                self.cue_counts[tag] = remaining
            else:
                del self.cue_counts[tag]
                self._cue(now, "Remove", tag, inst.definition.name)

    def _recount_cues(self) -> None:
        """The counts of the running instances, sending nothing (a restore)."""
        self.cue_counts = {}
        for inst in self.instances:
            for tag in inst.definition.gameplay_cues:
                self.cue_counts[tag] = self.cue_counts.get(tag, 0) + 1

    # ------------------------------------------------------------ grants (§9.8)
    def _make_grant(self, ability: str, level: int, bound: Optional[str], holder: int) -> int:
        """A grant with a handle above every grant handle issued before (§8.1)."""
        self._last_grant_handle += 1
        self.grants.append(Grant(self._last_grant_handle, ability, level, bound, holder))
        self._order_grants()
        return self._last_grant_handle

    def _order_grants(self) -> None:
        """Grant order is ascending handle order (§8.1), whatever made the grant."""
        self.grants.sort(key=lambda g: g.handle)

    def _make_grants(self, inst: EffectInstance) -> None:
        """An instance that becomes active makes one grant per entry, in
        declaration order, each at the entry's level (§9.8 rules 1 and 3)."""
        for ability, level, bound in inst.definition.granted_abilities:
            self._make_grant(ability, level, bound, inst.handle)

    def _drop_grants(self, inst: EffectInstance) -> None:
        """An instance that ends takes its grants with it (§9.8 rule 4), and only
        its own: a generated effect holds none."""
        if inst.handle:
            self.grants = [g for g in self.grants if g.holder != inst.handle]

    def _title_grant(self, grant: TitleGrant, now: float) -> None:
        self._grant_handles[grant.key] = self._make_grant(
            grant.ability, grant.level, grant.input, 0)
        self._emit(now, "grant", "")
        self._out[-1].title = grant.key

    def _title_ungrant(self, grant: TitleGrant, now: float) -> None:
        """`RemoveAbility(handle)` (§4.5): removes the grant the handle names when
        no instance holds it; a handle the GC no longer holds removes nothing."""
        handle = self._grant_handles.get(grant.key)
        held = [g for g in self.grants if g.handle == handle]
        if not held or held[0].holder:
            return
        self.grants.remove(held[0])
        self._emit(now, "ungrant", "")
        self._out[-1].title = grant.key

    # ------------------------------------------------------------ transitions
    def _write_execution(self, effect: ActiveEffect, stream: Optional[Stream],
                         periodic: bool = False) -> None:
        """One execution of `effect`: one Base Value write (§5.2, §9.5).

        Every calculation is called first, in declaration order, from `stream`,
        before anything is written. Then one write: re-clamp, the effect's
        `Modifiers` in authored order, then the calculations' results in
        declaration and returned order, with no clamp between two operations,
        then clamp. On a periodic execution the effect's `Multiply` Modifiers are
        not a base write (§5.2)."""
        results: List[Modifier] = []
        for calculation in effect.executions:
            results.extend(self._execute_calculation(calculation, stream))
        modifiers = list(effect.modifiers)
        if periodic:
            modifiers = [m for m in modifiers if m.operation != "Multiply"]
        write_base_values(modifiers + results, self.attributes, self.clamp_rules)

    def _apply(self, effect: ActiveEffect, now: float) -> None:
        """One application, then the removals it makes when it succeeded (§9.1
        "Removal on application"). The two are one operation."""
        if self._apply_one(effect, now) and effect.remove_effects_with_tags:
            self._remove_with_tags(effect, now)

    def _remove_with_tags(self, effect: ActiveEffect, now: float) -> None:
        """The instances, held now, of other effects whose grantedTags or
        effectTags match a listed tag (§7.3, a descendant included). Never the
        applying effect's own instances and never a generated effect. They are
        removed together (§9.6 rule 5): the waiting ones in the order they were
        applied, then the running ones in the order they became active."""
        def matches(definition: ActiveEffect) -> bool:
            if definition.name == effect.name or definition.generated:
                return False
            held = set(definition.granted_tags) | set(definition.effect_tags)
            return any(matches_tag(dict.fromkeys(held, 1), tag)
                       for tag in effect.remove_effects_with_tags)
        waiting = sorted(
            (queued for queue in self.queues.values() for queued in queue
             if matches(queued.definition)),
            key=lambda queued: queued.handle)
        running = [inst for inst in self.instances if matches(inst.definition)]
        for queued in waiting:
            self.remove_handle(queued.handle, now)
        for inst in running:
            if inst.active:
                self._end(inst, now, now, "remove")

    def _apply_one(self, effect: ActiveEffect, now: float) -> bool:
        """The application itself. True when it succeeded."""
        # The effect stream's seed is drawn before the tests and whatever their
        # result (§9.5 rule 3): a failed, queued or merged application has drawn
        # it. An effect without calculations draws nothing.
        stream = Stream(self.stream.derive()) if effect.executions else None
        # Application-time tag tests (§9.1), in the spec's order and before
        # anything else: a failed application changes nothing. They apply to
        # every policy, Instant included, and are never re-evaluated later.
        if not all(
            matches_tag(self.tag_counts, tag)
            for tag in effect.application_required_tags
        ) or any(
            matches_tag(self.tag_counts, tag)
            for tag in effect.application_blocked_tags
        ):
            self._emit(now, "rejected", effect.name)
            return False

        if effect.duration_policy == "Instant":
            self._handles[effect.instance_id] = self._issue_handle(effect)
            # An Instant effect's stream lives for its one execution.
            self._write_execution(effect, stream)
            self._emit(now, "apply", effect.name)
            self._cues_executed(effect, now)
            return True

        # Test 6 (§9.1, §9.3 rule 7): a period the time resolution at this instant
        # does not exceed is not accepted. Every failing test has the same outcome.
        if effect.period is not None and not time_resolution(now) < effect.period:
            self._emit(now, "rejected", effect.name)
            return False

        # The instance key is (target, effect name); this world has one target.
        running = [i for i in self.instances if i.definition.name == effect.name]
        queue = self.queues.setdefault(effect.name, [])

        if effect.execution_policy == "RunInMerge" and running:
            # One logical instance: the end time becomes the later of the current
            # end and now + the new duration. Nothing else restarts — the period
            # timer keeps its phase and there is no second on-application
            # execution, modifier set or tag grant. The instance keeps the stream
            # of its first application: the seed drawn above is unused.
            inst = running[0]
            if inst.expire_at is not None:
                if effect.duration_policy == "Infinite":
                    inst.expire_at = None
                else:
                    new_end = now + effect.duration
                    if new_end > inst.expire_at:
                        inst.expire_at = new_end
                        self._push(new_end, PHASE_EXPIRE, inst.uid, 0, inst)
            # The latest application's magnitudes replace the instance's (§9.6):
            # a merge at another level re-evaluates them. The periodic schedule
            # is untouched; later executions write the new values.
            if effect.modifiers != inst.definition.modifiers:
                held = inst.definition.modifiers
                if inst.definition.period is not None:
                    replace_duration_modifiers(
                        inst.uid,
                        [m for m in held if m.operation == "Multiply"],
                        [m for m in effect.modifiers if m.operation == "Multiply"],
                        self.attributes, inst.definition.priority)
                else:
                    replace_duration_modifiers(
                        inst.uid, held, effect.modifiers, self.attributes,
                        inst.definition.priority)
                inst.definition = dataclasses.replace(
                    inst.definition, modifiers=effect.modifiers)
            # The record of a merged instance carries the latest Level (§14.3.4).
            inst.definition = dataclasses.replace(inst.definition, level=effect.level)
            # The application returns the handle of the existing instance (§9.6).
            self._handles[effect.instance_id] = inst.handle
            self._emit(now, "merge", effect.name)
            return True

        oldest = None
        if (
            effect.max_instances is not None
            and len(running) + len(queue) >= effect.max_instances
        ):
            # The oldest instance: the running ones in the order they became
            # active, then the waiting ones in the order they were applied.
            oldest = running[0].handle if running else queue[0].handle
            if effect.overflow_policy == "Reject":
                # At the cap a Reject application fails outright; it is not
                # queued and replaces nothing.
                self._emit(now, "rejected", effect.name)
                return False
            if effect.overflow_policy == "RefreshDuration":
                # No new instance: each running instance's end becomes the later
                # of its end and now + this application's duration. Nothing else
                # changes, nothing is sent, no handle is taken, and the seed
                # drawn above is unused. A waiting instance is not changed.
                if effect.duration_policy == "HasDuration":
                    for inst in running:
                        new_end = now + effect.duration
                        if inst.expire_at is not None and new_end > inst.expire_at:
                            inst.expire_at = new_end
                            self._push(new_end, PHASE_EXPIRE, inst.uid, 0, inst)
                self._handles[effect.instance_id] = oldest
                self._emit(now, "refreshed", effect.name)
                return True
            # ReplaceOldest: the application is made as below the cap, then the
            # instance that was the oldest before it is removed (one operation).

        handle = self._issue_handle(effect)
        self._handles[effect.instance_id] = handle
        if effect.execution_policy == "RunInSequence" and running:
            # A waiting instance keeps the stream it took (§9.5 rule 3).
            queue.append(Queued(effect, handle, stream))
            self._emit(now, "queued", effect.name)
        else:
            self._start(effect, now, handle, stream)
        if oldest is not None:
            self.remove_handle(oldest, now)
        return True

    def _start(self, effect: ActiveEffect, now: float, handle: int,
               stream: Optional[Stream] = None,
               expiry_applied_at: Optional[float] = None) -> None:
        inst = EffectInstance(
            uid=self._next_uid,
            definition=effect,
            start=now,
            expire_at=(
                now + effect.duration
                if effect.duration_policy == "HasDuration" else None
            ),
            handle=handle,
            stream=stream,
            expiry_applied_at=expiry_applied_at,
        )
        self._next_uid += 1
        self.instances.append(inst)
        for tag in effect.granted_tags:
            self.tag_counts[tag] = self.tag_counts.get(tag, 0) + 1

        if effect.period is None:
            # Non-periodic durational: every modifier is a Current-Value
            # modifier for the instance's lifetime, and returns at expiry.
            add_duration_modifiers(
                inst.uid, effect.modifiers, self.attributes, effect.priority
            )
            # Its grants come after its modifiers and tags, and before its
            # execution on application and its events (§9.8 rule 1).
            self._make_grants(inst)
            self._emit(now, "apply", effect.name)
            self._cues_started(inst, now)
        else:
            # Periodic durational (§5.2): the effect's `Multiply` modifiers
            # remain Current-Value modifiers for its whole lifetime, while
            # Add/AddPost/Override are written to the Base Value on each
            # execution. Registering the Multiply subset here is what keeps
            # it from being dropped entirely — expiry removes it by uid.
            add_duration_modifiers(
                inst.uid,
                [m for m in effect.modifiers if m.operation == "Multiply"],
                self.attributes,
                effect.priority,
            )
            self._make_grants(inst)
            self._emit(now, "apply", effect.name)
            # `Add` comes before the `Execute` of the execution on application.
            self._cues_started(inst, now)
            # The first execution lands at `start` when the effect executes on
            # application, otherwise one full period later.
            if effect.execute_on_application:
                self._execute(inst, now)
            self._push_tick(inst, 1)

        if inst.expire_at is not None:
            self._push(inst.expire_at, PHASE_EXPIRE, inst.uid, 0, inst)

    def _execute(self, inst: EffectInstance, now: float) -> None:
        """One periodic execution: a Base Value write (§5.2: Add / AddPost /
        Override only — Multiply is skipped so it cannot compound per tick)."""
        # Every execution continues the instance's own stream (§9.5 rule 3).
        self._write_execution(inst.definition, inst.stream, periodic=True)
        self._emit(now, "tick", inst.definition.name)
        self._cues_executed(inst.definition, now)

    def _tick(self, inst: EffectInstance, n: int, now: float) -> None:
        # The next execution is always scheduled, even past the current expiry,
        # because a merge may extend the instance. Expiry sorts first when the
        # execution is genuinely later, and deactivates the instance.
        if not inst.active:
            return
        self._execute(inst, now)
        inst.executions = n
        self._push_tick(inst, n + 1)

    def _expire(self, inst: EffectInstance, now: float) -> None:
        # A merge that moved the end time leaves the old expiry event in the
        # queue; it no longer matches the instance and is ignored.
        if (
            not inst.active
            or inst.expire_at is None
            or not same_instant(now, inst.expire_at)
        ):
            return
        self._end(inst, inst.expire_at, now, "expire")
        # Then its expirationEffects, in listed order, each an ordinary
        # application complete before the next, at the instance's level (§9.2).
        # A removal never gets here: only an expiry applies them. They belong to
        # no config entry, so their events carry no `application`.
        # An instance an expiry applied that expires at the instant of that
        # expiry applies none: a chain makes at most one link in an instant.
        if inst.expiry_applied_at is not None and same_instant(
                inst.expiry_applied_at, inst.expire_at):
            return
        for name in inst.definition.expiration_effects:
            applied = self._expiration_definition(name, inst.definition.level)
            before = {i.uid for i in self.instances}
            queue = self.queues.get(applied.name, [])
            waiting = {q.handle for q in queue}
            self._apply(applied, now)
            for started in self.instances:
                if started.uid not in before and started.definition is applied:
                    started.expiry_applied_at = now
            # One that waits in a RunInSequence queue keeps the mark until it
            # starts.
            for queued in self.queues.get(applied.name, []):
                if queued.handle not in waiting and queued.definition is applied:
                    queued.expiry_applied_at = now

    def _remove(self, effect: ActiveEffect, now: float) -> None:
        """Explicit removal of whatever this application refers to (`remove_at`).

        A running instance ends exactly as at expiry: its modifiers and tags
        leave, it executes no more, and under RunInSequence the next queued
        application starts. An application still waiting in a queue is taken out
        of it. One that was rejected, or whose instance has already ended, has
        nothing left to remove.
        """
        handle = self._handles.pop(effect.instance_id, None)
        if not handle:
            return
        self.remove_handle(handle, now)

    def remove_handle(self, handle: int, now: float) -> None:
        """`RemoveActiveGameplayEffect(handle)`: the running instance or the queue
        entry that has this handle, if any. A handle of an instance that has ended,
        or that no instance has, removes nothing."""
        for inst in self.instances:
            if inst.handle == handle:
                self._end(inst, now, now, "remove")
                return
        for name, queue in self.queues.items():
            for position, queued in enumerate(queue):
                if queued.handle == handle:
                    del queue[position]
                    self._emit(now, "remove", name)
                    return

    def _end(
        self, inst: EffectInstance, end_time: float, now: float, kind: str
    ) -> None:
        inst.active = False
        self.instances.remove(inst)
        # Its grants go first, then its modifiers and tags (§9.8 rule 4); the
        # next instance of a sequence starts after all of that.
        self._drop_grants(inst)
        remove_duration_modifiers(inst.uid, self.attributes)
        for tag in inst.definition.granted_tags:
            remaining = self.tag_counts[tag] - 1
            if remaining:
                self.tag_counts[tag] = remaining
            else:
                del self.tag_counts[tag]
        name = inst.definition.name
        self._emit(now, kind, name)
        self._cues_ended(inst, now)
        # RunInSequence: the next queued application starts the instant this one
        # ends, with a fresh duration and period timer.
        queue = self.queues.get(name)
        if queue:
            queued = queue.pop(0)
            self._start(queued.definition, end_time, queued.handle, queued.stream,
                        queued.expiry_applied_at)

    # ------------------------------------------------------- persistence (§14)
    def record_call(self, now: float, kind: str, save: str) -> None:
        """A call's own trace event (`save` or `restore`), with the state after it."""
        self._emit(now, kind, "", save)

    def capture(self, now: float, owner: str,
                sets: Optional[List[tuple]] = None) -> Dict[str, Any]:
        """The GC as a §14 snapshot (`schemas/gc_snapshot.json`) at `now`.

        Call it at the end of an instant (`call_at`): every event due at or before
        `now` has been processed, so the instant is closed (§14.2). `sets` is
        `[(set name, [attribute names])]`, in registration order; default one set
        named `attributes` holding every attribute. Every application is
        self-applied, so `owner` is also every record's `instigatorGC`.
        """
        # §14.2, §14.3.3: no record outside the window of the capture clock. A running
        # instance's activation time was in it when it was applied; only the clock moves.
        # A waiting one would start outside it. Refused before anything is written.
        resolution = time_resolution(now)
        for definition in ([inst.definition for inst in self._record_order()]
                           + [q.definition for queue in self.queues.values() for q in queue]):
            if definition.period is not None and not resolution < definition.period:
                raise CaptureRefused(
                    f"{definition.name}: at the clock {now!r} the time resolution is not "
                    f"below its Period {definition.period!r} (§14.2, §14.3.3)")
        if sets is None:
            sets = [("attributes", list(self.attributes))]
        current = self.current_values()
        attribute_sets = [
            {"name": set_name, "attributes": [
                {"name": name, "baseValue": self.attributes[name].base_value,
                 "currentValue": current[name]}
                for name in names]}
            for set_name, names in sets
        ]
        records = [self._running_record(inst, now, owner) for inst in self._record_order()]
        # Waiting records, grouped by queue: the queues in the order of their running
        # instances, each in ascending queueIndex (§14.3).
        seen: set = set()
        for inst in self._record_order():
            name = inst.definition.name
            if name in seen:
                continue
            seen.add(name)
            for index, queued in enumerate(self.queues.get(name, []), start=1):
                records.append(self._waiting_record(queued, index, owner))
        document: Dict[str, Any] = {
            "version": SNAPSHOT_VERSION,
            "ownerActorId": owner,
            "attributeSets": attribute_sets,
            "activeEffects": records,
            # The controller stream, whether or not anything has drawn (§14.3.6).
            "stream": self.stream.saved(),
        }
        if self._last_handle:
            document["lastEffectHandle"] = str(self._last_handle)
        if self._last_grant_handle:
            document["lastGrantHandle"] = str(self._last_grant_handle)
        # The grants no instance holds, in grant order (§14.2); an instance's
        # grants are on its record.
        document["grantedAbilities"] = [
            {"abilityClass": g.ability, "level": g.level,
             **({"inputId": g.input} if g.input is not None else {}),
             "handle": str(g.handle)}
            for g in self.grants if not g.holder]
        return document

    def _record_order(self) -> List[EffectInstance]:
        """The running instances a snapshot holds, in the order they became active
        (§14.3): `instances` is appended when an instance starts. A generated
        effect is not one of them (§14.2)."""
        return [inst for inst in self.instances if not inst.definition.generated]

    def _period_state(self, inst: EffectInstance, now: float) -> tuple:
        """`(executionCount, periodElapsed)` of a running periodic instance (§14.3.3)."""
        period = inst.definition.period
        elapsed = now - (inst.start + inst.executions * period)
        # An execution due at `now` has run (the instant is closed), so what is left
        # of the difference is float residue: 0 <= periodElapsed < Period.
        if elapsed < 0 or same_instant(elapsed, 0.0) or same_instant(elapsed, period):
            elapsed = 0.0
        return inst.executions, elapsed

    def _remaining(self, inst: EffectInstance, now: float, elapsed: Optional[float]) -> float:
        """`remainingDuration` (§14.3.1). When the expiry is the instant of one of the
        instance's own executions, the two fields are made to agree exactly:
        `(Period - periodElapsed) + k * Period` (§14.3.3). Only this field moves."""
        remaining = inst.expire_at - now
        period = inst.definition.period
        if period is not None:
            last = round((inst.expire_at - inst.start) / period)
            if last > inst.executions and same_instant(inst.start + last * period, inst.expire_at):
                remaining = (period - elapsed) + (last - inst.executions - 1) * period
        return remaining

    def _running_record(self, inst: EffectInstance, now: float, owner: str) -> Dict[str, Any]:
        definition = inst.definition
        record: Dict[str, Any] = {
            "handle": str(inst.handle),
            "effectClass": definition.name,
            "durationPolicy": definition.duration_policy,
            "level": definition.level,
            "instigatorGC": owner,
        }
        elapsed = None
        if definition.period is not None:
            count, elapsed = self._period_state(inst, now)
        if inst.expire_at is not None:
            record["remainingDuration"] = self._remaining(inst, now, elapsed)
        if definition.period is not None:
            record["periodicState"] = {"periodElapsed": elapsed, "executionCount": count}

        if definition.execution_policy == "RunInSequence":
            record["executionPolicyState"] = {"queueIndex": 0}
        # The grants it holds, in declaration order, which is grant order (§14.3).
        held = [str(g.handle) for g in self.grants if inst.handle and g.holder == inst.handle]
        if held:
            record["grantHandles"] = held
        # The instance's effect stream, exactly when its effect has executions
        # (§14.3.6); a merged instance's is that of its first application.
        if inst.stream is not None:
            record["stream"] = inst.stream.saved()
        return record

    def _waiting_record(self, queued: Queued, index: int, owner: str) -> Dict[str, Any]:
        """A queued instance: its whole duration left and no progress (§14.3.4)."""
        definition = queued.definition
        record: Dict[str, Any] = {
            "handle": str(queued.handle),
            "effectClass": definition.name,
            "durationPolicy": definition.duration_policy,
            "level": definition.level,
            "instigatorGC": owner,
        }
        if definition.duration_policy == "HasDuration":
            record["remainingDuration"] = definition.duration
        if definition.period is not None:
            record["periodicState"] = {"periodElapsed": 0.0, "executionCount": 0}
        record["executionPolicyState"] = {"queueIndex": index}
        # The stream it took when it was applied, with no draw (§14.3.6).
        if queued.stream is not None:
            record["stream"] = queued.stream.saved()
        return record

    def restore(self, document: Dict[str, Any], now: float, definition: Any) -> None:
        """Replace the GC's state with a snapshot's, at `now` (§14.4).

        `definition(effect name, level)` returns the effect evaluated at that level:
        the record names its effect and level, and the magnitudes are evaluated
        again from them. Nothing is read from the instances the GC held before.
        Base Values are stored verbatim (§14.4 step 1), the records are installed
        in queue order (step 2), and the generated effects are generated again
        (step 4). No event is emitted, nothing executes on application, and the
        handles are the records' (§9.9).
        """
        generated = [inst.definition for inst in self.instances if inst.definition.generated]
        # Throw the old state away. Their pending executions and expiries stay in
        # the heap and are ignored, as for any instance that has ended.
        for inst in self.instances:
            inst.active = False
        self.instances = []
        self.queues = {}
        self.tag_counts = {}
        for state in self.attributes.values():
            state.add_modifiers, state.multiply_modifiers = [], []
            state.add_post_modifiers, state.override_entries = [], []
        self.grants = []
        self._restore_base_values(document)
        # Step 1: the controller stream, when the snapshot has one; without it the
        # controller stream is left as it is (§14.3.6).
        if "stream" in document:
            self.stream = Stream.from_saved(document["stream"])
        for record in self._in_queue_order(document["activeEffects"]):
            self._restore_record(record, now, definition)
        handles = [int(record["handle"]) for record in document["activeEffects"]]
        self._last_handle = self._restored_last_handle(document, handles)
        # Step 3: the grants no instance holds, each with its handle, then every
        # grant in grant order by its handle, whichever step restored it (§14.4).
        for grant in document["grantedAbilities"]:
            self.grants.append(Grant(int(grant["handle"]), grant["abilityClass"],
                                     grant["level"], grant.get("inputId")))
        self._order_grants()
        self._last_grant_handle = self._restored_last_grant_handle(document)
        for effect in generated:
            self._regenerate(effect, now)
        # A restore sends no cue notification: the counts are those of the
        # restored running instances, as if they had been counted all along.
        self._recount_cues()

    def _restore_base_values(self, document: Dict[str, Any]) -> None:
        restored = set()
        for attribute_set in document["attributeSets"]:
            for attribute in attribute_set["attributes"]:
                if attribute["name"] not in self.attributes:
                    raise ConfigError(f"snapshot names unknown attribute {attribute['name']!r}")
                # Verbatim: a Base Value is never clamped on load (§14.4 step 1).
                self.attributes[attribute["name"]].base_value = float(attribute["baseValue"])
                restored.add(attribute["name"])
        missing = sorted(set(self.attributes) - restored)
        if missing:
            raise ConfigError(f"snapshot has no Base Value for {missing}")

    @staticmethod
    def _in_queue_order(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """`InQueueOrder` (§14.4): the running records in snapshot order, then the
        waiting records of each queue in ascending `queueIndex`."""
        def index(record):
            return record.get("executionPolicyState", {}).get("queueIndex", 0)
        running = [r for r in records if index(r) == 0]
        waiting = sorted((r for r in records if index(r) > 0), key=index)
        return running + waiting

    @staticmethod
    def _restored_last_handle(document: Dict[str, Any], handles: List[int]) -> int:
        """After a restore the GC issues handles above `lastEffectHandle` (§14.4 step 2)."""
        if "lastEffectHandle" in document:
            return int(document["lastEffectHandle"])
        return max(handles, default=0)

    @staticmethod
    def _restored_last_grant_handle(document: Dict[str, Any]) -> int:
        """After a restore the GC issues grant handles above `lastGrantHandle`, or
        above the greatest grant handle of the snapshot when it is absent (§14.4)."""
        if "lastGrantHandle" in document:
            return int(document["lastGrantHandle"])
        handles = [int(g["handle"]) for g in document["grantedAbilities"]]
        handles += [int(h) for r in document["activeEffects"] for h in r.get("grantHandles", [])]
        return max(handles, default=0)

    def _restore_record(self, record: Dict[str, Any], now: float, definition: Any) -> None:
        effect = definition(record["effectClass"], record["level"])
        handle = int(record["handle"])
        # The record's stream, installed as is: no seed is drawn (§14.4 step 2).
        stream = Stream.from_saved(record["stream"]) if "stream" in record else None
        if record.get("executionPolicyState", {}).get("queueIndex", 0) > 0:
            if "remainingDuration" in record:
                effect = dataclasses.replace(effect, duration=record["remainingDuration"])
            self.queues.setdefault(effect.name, []).append(Queued(effect, handle, stream))
            return
        inst = EffectInstance(uid=self._next_uid, definition=effect, start=now,
                              expire_at=None, handle=handle, stream=stream)
        self._next_uid += 1
        periodic = record.get("periodicState")
        if effect.period is not None and periodic is not None:
            # The activation time on the restoring clock (§14.3.3 item 3).
            inst.executions = periodic["executionCount"]
            inst.start = now - periodic["periodElapsed"] - inst.executions * effect.period
        if "remainingDuration" in record:
            inst.expire_at = now + record["remainingDuration"]
        self.instances.append(inst)
        for tag in effect.granted_tags:
            self.tag_counts[tag] = self.tag_counts.get(tag, 0) + 1
        # A running record's grants take the handles of its grantHandles, in
        # declaration order (§14.4 step 2). A waiting record made none above.
        for (ability, level, bound), granted in zip(effect.granted_abilities,
                                                    record.get("grantHandles", [])):
            self.grants.append(Grant(int(granted), ability, level, bound, handle))
        if effect.period is None:
            add_duration_modifiers(inst.uid, effect.modifiers, self.attributes, effect.priority)
        else:
            add_duration_modifiers(
                inst.uid, [m for m in effect.modifiers if m.operation == "Multiply"],
                self.attributes, effect.priority)
            self._push_tick(inst, inst.executions + 1)
        if inst.expire_at is not None:
            self._push(inst.expire_at, PHASE_EXPIRE, inst.uid, 0, inst)

    def _regenerate(self, effect: ActiveEffect, now: float) -> None:
        """A generated effect again, with no handle and no event (§14.4 step 4)."""
        inst = EffectInstance(uid=self._next_uid, definition=effect, start=now, expire_at=None)
        self._next_uid += 1
        self.instances.append(inst)
        for tag in effect.granted_tags:
            self.tag_counts[tag] = self.tag_counts.get(tag, 0) + 1
        add_duration_modifiers(inst.uid, effect.modifiers, self.attributes, effect.priority)

    # ---------------------------------------------------------------- driving
    def advance_to(self, t: float) -> List[TraceEvent]:
        """Process every event at or before `t`; return them in the order run."""
        self._out = []
        while self._heap and at_or_before(self._heap[0][0], t):
            _key, phase, _order, n, _seq, time, payload = heapq.heappop(self._heap)
            self._processed += 1
            if self._processed > MAX_EVENTS:
                raise ConfigError(
                    f"simulation exceeds {MAX_EVENTS} events before t={time!r}; "
                    f"use a larger period or a shorter duration"
                )
            if isinstance(payload, TitleGrant):
                if phase == PHASE_APPLY:
                    self._title_grant(payload, time)
                else:
                    self._title_ungrant(payload, time)
            elif phase == PHASE_APPLY:
                first = len(self._out)
                self._apply(payload, time)
                for event in self._out[first:]:
                    event.application = payload.instance_id
            elif phase == PHASE_REMOVE:
                self._remove(payload, time)
            elif phase == PHASE_TICK:
                self._tick(payload, n, time)
            elif phase == PHASE_CALL:
                first = len(self._out)
                payload(self, time)
                for event in self._out[first:]:
                    event.call = _order
            else:
                self._expire(payload, time)
        out, self._out = self._out, []
        return out


@dataclass
class Trace:
    """Every event of a run, each with the state after it. See `run_trace`."""
    duration: float
    attribute_names: List[str]
    initial_attributes: Dict[str, float]
    initial_base_values: Dict[str, float]
    events: List[TraceEvent]
    # The grants the GC was created with (§4.3 step 4), in grant order.
    initial_grants: List[Grant] = field(default_factory=list)
    # Effect handle -> the config entry whose application was issued it.
    creators: Dict[int, int] = field(default_factory=dict)

    def _last(self, t: float) -> Optional[TraceEvent]:
        last = None
        for event in self.events:
            if not at_or_before(event.time, t):
                break
            last = event
        return last

    def values_at(self, t: float) -> Dict[str, float]:
        """Clamped Current Values after every event at or before `t`."""
        last = self._last(t)
        return dict(last.attributes if last else self.initial_attributes)

    def value_at(self, attribute: str, t: float) -> float:
        return self.values_at(t)[attribute]

    def base_values_at(self, t: float) -> Dict[str, float]:
        last = self._last(t)
        return dict(last.base_values if last else self.initial_base_values)

    def tag_counts_at(self, t: float) -> Dict[str, int]:
        """Reference count of every held tag after the events at or before `t`."""
        last = self._last(t)
        return dict(last.tags) if last else {}

    def tag_count(self, tag: str, t: float) -> int:
        return self.tag_counts_at(t).get(tag, 0)

    def count(
        self, kind: str, effect: Optional[str] = None, until: Optional[float] = None
    ) -> int:
        """Number of events of `kind`, optionally for one effect and up to `until`."""
        return sum(
            1 for e in self.events
            if e.kind == kind
            and (effect is None or e.effect == effect)
            and (until is None or at_or_before(e.time, until))
        )

    def after_application(self, index: int) -> Optional[TraceEvent]:
        """The state right after config entry `index` was applied.

        The last event that application produced — so after its execution on
        application, and before any later application, execution or expiry at
        the same instant. None if the run ended before `apply_at`.
        """
        last = None
        for event in self.events:
            if event.application == index:
                last = event
        return last

    def tick_count(
        self, effect: Optional[str] = None, until: Optional[float] = None
    ) -> int:
        """Periodic executions, including an execution on application."""
        return self.count("tick", effect, until)


def check_run_parameter(label: str, value: Any, minimum_exclusive: bool) -> float:
    """Bounds for `duration` / `timestep` however they arrive (flag or argument)."""
    finite = finite_number(value)
    if finite is None:
        raise ConfigError(f"{label} must be a finite number, got {value!r}")
    if minimum_exclusive and finite <= 0:
        raise ConfigError(f"{label} must be > 0, got {value!r}")
    if finite < 0:
        raise ConfigError(f"{label} must be >= 0, got {value!r}")
    return finite


def run_trace(config: Dict[str, Any], duration: float,
              levels: Optional[List[int]] = None, generated: Iterable[int] = (),
              calls: Iterable[tuple] = (), grants: Iterable[tuple] = (),
              title_grants: Iterable[tuple] = (), seed: Optional[int] = None,
              executions: Optional[Dict[int, tuple]] = None, execute: Any = None,
              cues: Optional[Dict[int, tuple]] = None,
              definition: Any = None) -> Trace:
    """Run a config to `duration` and return every event with the state after it.

    `levels`, `generated` and `grants` are passed to `Engine`; `calls` is a list
    of `(time, order, call)` for `Engine.call_at`, `title_grants` a list of
    `(time, order, TitleGrant)` for `Engine.grant_at`. `seed`, `executions` and
    `execute` are passed to `Engine`, and `cues` and `definition` too. Independent of any sampling step.
    Does not mutate `config`.
    """
    duration = check_run_parameter("duration", duration, minimum_exclusive=False)
    engine = Engine(config, levels, generated, grants, seed, executions, execute, cues,
                    definition)
    for time, order, call in calls:
        engine.call_at(time, order, call)
    for time, order, grant in title_grants:
        engine.grant_at(time, order, grant)
    initial_attributes = engine.current_values()
    initial_base_values = engine.base_values()
    initial_grants = [dataclasses.replace(g) for g in engine.grants]
    engine.record_snapshots = True
    events = engine.advance_to(duration)
    return Trace(
        duration=duration,
        attribute_names=list(engine.attribute_names),
        initial_attributes=initial_attributes,
        initial_base_values=initial_base_values,
        events=events,
        initial_grants=initial_grants,
        creators=engine.creators,
    )


# More rows than this is a mistyped timestep, not a request.
MAX_ROWS = 5_000_000


def simulate(
    config: Dict[str, Any],
    duration: float,
    timestep: float,
) -> List[Dict[str, Any]]:
    """Run the simulation and return time-series data.

    One row per sample instant `step × timestep`. A row holds the state after
    every event at or before its time, and lists those events since the previous
    row in the order they ran.
    """
    duration = check_run_parameter("duration", duration, minimum_exclusive=False)
    timestep = check_run_parameter("timestep", timestep, minimum_exclusive=True)
    engine = Engine(config)
    attributes, clamp_rules = engine.attributes, engine.clamp_rules

    attr_names = engine.attribute_names
    results: List[Dict[str, Any]] = []

    total_steps = int(round(duration / timestep))
    if total_steps > MAX_ROWS:
        raise ConfigError(
            f"duration {duration!r} at timestep {timestep!r} is {total_steps} rows "
            f"(limit {MAX_ROWS}); use a larger timestep"
        )
    for step in range(total_steps + 1):
        t = round(step * timestep, 10)
        events = [f"{e.kind}:{e.effect}" for e in engine.advance_to(t)]

        # Record state
        row: Dict[str, Any] = {"time": round(t, 4)}
        # One memo per row. Nothing mutates between a row's reads — every event up
        # to this instant ran above, and later ones run after the row is recorded —
        # so sharing it across the row's attributes is exact. It is also the other
        # half of #107's cost: without it, each of N attributes re-walks the same
        # reference chain, which is what made a 400-attribute chain take 0.6s for a
        # zero-duration run.
        memo: Dict[str, float] = {}
        for name in attr_names:
            row[name] = round(clamped_current(name, attributes, clamp_rules, memo), 4)
        row["events"] = "; ".join(events) if events else ""
        results.append(row)

    return results


def format_table(results: List[Dict[str, Any]], attr_names: List[str]) -> str:
    """Format results as a readable ASCII table."""
    headers = ["time"] + attr_names + ["events"]
    col_widths = {h: len(h) for h in headers}

    for row in results:
        for h in headers:
            val = str(row.get(h, ""))
            col_widths[h] = max(col_widths[h], len(val))

    # Header
    lines = []
    header_line = " | ".join(h.rjust(col_widths[h]) for h in headers)
    lines.append(header_line)
    lines.append("-+-".join("-" * col_widths[h] for h in headers))

    # Only show rows where something happens or at regular intervals
    for i, row in enumerate(results):
        events = row.get("events", "")
        time_val = row["time"]
        # Show row if: has events, is first/last, or at 1-second intervals
        show = bool(events) or i == 0 or i == len(results) - 1
        if not show and time_val == int(time_val):
            show = True
        if show:
            values = []
            for h in headers:
                val = row.get(h, "")
                values.append(str(val).rjust(col_widths[h]))
            lines.append(" | ".join(values))

    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="UGAS Attribute Simulator")
    parser.add_argument("--config", required=True, help="Path to simulation config YAML")
    parser.add_argument("--duration", type=float, help="Override simulation duration")
    parser.add_argument("--timestep", type=float, help="Override timestep")
    parser.add_argument("--output", help="Output CSV file path (default: print table)")
    args = parser.parse_args()

    # A missing file or malformed YAML is the user's input being wrong, so it gets
    # the same one-line `error:` and exit 2 as a malformed config, not a traceback.
    try:
        config = load_config(Path(args.config))
    except OSError as exc:
        print(f"error: cannot read config {args.config!r}: {exc.strerror or exc}",
              file=sys.stderr)
        return 2
    except (yaml.YAMLError, UnicodeDecodeError, RecursionError) as exc:
        reason = " ".join(str(exc).split())
        print(f"error: config {args.config!r} is not valid YAML: {reason}",
              file=sys.stderr)
        return 2

    # Inside the try: reading the `simulation` block can itself fail (a non-mapping
    # block, or an empty file that loaded as None), and that has to surface as
    # `error: …` with exit 2 like every other malformed config, not as a traceback.
    try:
        sim_config = (
            parse_simulation(config.get("simulation", {}))
            if isinstance(config, dict) else {}
        )
        # `is None`, not `or`: 0 is falsy, so `--duration 0` used to fall through to
        # the config value and silently run the full simulation the user was trying
        # to shorten.
        duration = (
            args.duration if args.duration is not None
            else sim_config.get("duration", 20.0)
        )
        timestep = (
            args.timestep if args.timestep is not None
            else sim_config.get("timestep", 0.1)
        )
        # The flags bypass parse_simulation, so they need the same bounds. Without
        # this, `--timestep 0` is a ZeroDivisionError traceback.
        # `nan <= 0` is False, so NaN needs its own check.
        check_run_parameter("--timestep", timestep, minimum_exclusive=True)
        check_run_parameter("--duration", duration, minimum_exclusive=False)
        results = simulate(config, duration, timestep)
    except ConfigError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    # `or {}` rather than a `.get` default: a present-but-null `attributes:` yields
    # None, which has no `.keys()`. simulate() rejects that case now, so this is
    # belt-and-braces against main() ever reading the raw config where simulate()
    # reads a validated copy.
    attr_names = sorted((config.get("attributes") or {}).keys())

    if args.output:
        output_path = Path(args.output)
        headers = ["time"] + attr_names + ["events"]
        try:
            with output_path.open("w", newline="", encoding="utf-8") as f:
                writer = csv.DictWriter(f, fieldnames=headers, extrasaction="ignore")
                writer.writeheader()
                writer.writerows(results)
        except OSError as exc:
            print(f"error: cannot write {args.output!r}: {exc.strerror or exc}",
                  file=sys.stderr)
            return 2
        print(f"Results written to {output_path}")
    else:
        print(format_table(results, attr_names))

    return 0


if __name__ == "__main__":
    sys.exit(main())
