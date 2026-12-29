"""Small executable contract models for §8.8, §9.5.1 and §13.8.

These intentionally model observable transitions, not an engine or transport. Time and
server checkpoints are injected. No expected fixture values are computed here.
"""
from __future__ import annotations

from copy import deepcopy
import math
import re

MASK32 = (1 << 32) - 1
MASK64 = (1 << 64) - 1


def require(condition, message):
    if not condition:
        raise ValueError(message)


def valid_seed(seed):
    """§13.4: a Seed is an unsigned 64-bit integer; anything else is a missing seed."""
    return (isinstance(seed, str) and re.fullmatch(r"0|[1-9][0-9]*", seed) is not None
            and int(seed) <= MASK64)


class RNG:
    def __init__(self, seed="42", sub=54):
        require(isinstance(seed, str) and seed.isdecimal(), "seed must be unsigned decimal text")
        require(0 <= int(seed) <= MASK64 and 0 <= sub < 65535, "seed/sub out of range")
        self.state = 0
        self.increment = (sub << 1) | 1
        self.draws = 0
        self._step()
        self.state = (self.state + int(seed)) & MASK64
        self._step()
        self.saved = {}
        self.output = []
        self.derived = []

    def _step(self):
        old = self.state
        self.state = (old * 6364136223846793005 + self.increment) & MASK64
        word = (((old >> 18) ^ old) >> 27) & MASK32
        rotation = old >> 59
        return ((word >> rotation) | (word << ((-rotation) & 31))) & MASK32

    def raw(self):
        self.draws += 1
        return self._step()

    def next(self, kind="raw", minimum=0, maximum=1):
        require(kind in {"raw", "float", "int"}, "unknown RNG operation")
        if kind == "int":
            require(-(1 << 31) <= minimum < maximum <= (1 << 31), "invalid integer range")
            span = maximum - minimum
            threshold = (1 << 32) % span
            # Explicit work limit: fail instead of substituting a biased modulo sample.
            for _ in range(128):
                word = self.raw()
                if word >= threshold:
                    value = minimum + word % span
                    break
            else:
                raise ValueError("RNG work budget exhausted")
        else:
            word = self.raw()
            value = word if kind == "raw" else (word >> 8) / (1 << 24)
        self.output.append(value)

    def derive(self):
        """§9.5.1: a derived seed is two raw words of this stream, high then low."""
        high, low = self.raw(), self.raw()
        self.derived.append(str((high << 32) | low))

    def save(self, name):
        self.saved[name] = (self.state, self.increment, self.draws)

    def restore(self, name):
        require(name in self.saved, "unknown RNG checkpoint")
        self.state, self.increment, self.draws = self.saved[name]

    def observe(self):
        return {"output": self.output[:], "draws": self.draws, "derived": self.derived[:],
                "state": str(self.state), "increment": str(self.increment)}


def resume(state, increment, draws):
    """The stream a saved state describes (§9.5.1): it continues where it was saved."""
    require(all(isinstance(v, str) and v.isdecimal() for v in (state, increment)),
            "stream state must be unsigned decimal text")
    require(int(state) <= MASK64 and int(increment) <= MASK64 and int(increment) & 1, "invalid stream state")
    stream = RNG("0", 0)
    stream.state, stream.increment, stream.draws = int(state), int(increment), draws
    return stream


class AsyncActivation:
    def __init__(self, mana=100, default_timeout=5000, max_requests=64):
        require(default_timeout > 0 and math.isfinite(default_timeout), "invalid default timeout")
        self.mana = mana
        self.default_timeout = default_timeout
        self.max_requests = max_requests
        self.now = 0
        self.granted = True
        self.blocked = False
        self.commit_fails = False
        self.attempts = {}
        self.current = {}
        self.commits = []
        self.cooldowns = set()
        self.tags = set()
        self.trace = []

    def start(self, id, ability="Spell", cost=10, timeout=None):
        deadline = self.default_timeout if timeout is None else timeout
        require(deadline > 0 and math.isfinite(deadline), "invalid timeout")
        if id in self.attempts:  # logical request retransmit
            old = self.attempts[id]
            require((old["ability"], old["cost"], old["timeout"]) == (ability, cost, deadline),
                    "request identity reused with different payload")
            return
        require(len(self.attempts) < self.max_requests, "request budget exhausted")
        attempt = {"ability": ability, "cost": cost, "deadline": self.now + deadline,
                   "timeout": deadline, "phase": "pending", "outcome": None}
        self.attempts[id] = attempt
        conflict = ability in self.current or ability in self.cooldowns
        if conflict or not self.granted or self.blocked or self.mana < cost:
            attempt.update(phase="ended", outcome="Rejected")
            self.trace.append("rejected:" + id)
            return
        self.current[ability] = id
        self.trace.append("pending:" + id)

    def _terminal(self, id, outcome):
        a = self.attempts[id]
        a["outcome"] = outcome
        a["phase"] = "active" if outcome == "Accepted" else "ended"
        if outcome != "Accepted":
            self.current.pop(a["ability"], None)
        self.trace.append(outcome.lower() + ":" + id)

    def resolve(self, id, ok=True):
        a = self.attempts.get(id)
        if not a or a["phase"] != "pending":
            return
        valid = (ok and self.now < a["deadline"] and self.granted and not self.blocked
                 and self.mana >= a["cost"] and a["ability"] not in self.cooldowns
                 and not self.commit_fails)
        if not valid:
            self._terminal(id, "Rejected")
            return
        # One mutation turn, with no callbacks between check, spend and terminalization.
        self.mana -= a["cost"]
        self.commits.append(id)
        self.cooldowns.add(a["ability"])
        self.tags.add(id)
        self._terminal(id, "Accepted")

    def cancel(self, id):
        a = self.attempts.get(id)
        if not a or a["phase"] == "ended":
            return
        if a["phase"] == "pending":
            self._terminal(id, "Cancelled")
        else:
            a["phase"] = "ended"
            self.tags.discard(id)
            self.current.pop(a["ability"], None)
            self.trace.append("ended:" + id)  # committed cost/cooldown remain

    def advance(self, milliseconds, fire_timers=True):
        require(milliseconds >= 0, "time cannot move backwards")
        self.now += milliseconds
        if fire_timers:
            # Deadline order, then start order (the sort is stable), so the trace does not
            # depend on how the elapsed time was split into calls.
            due = [id for id, a in self.attempts.items()
                   if a["phase"] == "pending" and self.now >= a["deadline"]]
            for id in sorted(due, key=lambda id: self.attempts[id]["deadline"]):
                self.resolve(id, False)

    def change(self, mana=None, blocked=None, granted=None, commit_fails=None):
        if mana is not None:
            self.mana = mana
        if blocked is not None:
            self.blocked = blocked
        if commit_fails is not None:
            self.commit_fails = commit_fails
        if granted is not None:
            self.granted = granted
            if not granted:
                for id in list(self.attempts):
                    self.cancel(id)

    def observe(self):
        return {"mana": self.mana, "now": self.now, "commits": self.commits[:],
                "pending": sorted(k for k, a in self.attempts.items() if a["phase"] == "pending"),
                "active": sorted(k for k, a in self.attempts.items() if a["phase"] == "active"),
                "terminal": {k: a["outcome"] for k, a in self.attempts.items() if a["outcome"]},
                "cooldowns": sorted(self.cooldowns), "tags": sorted(self.tags), "trace": self.trace[:]}


def _shares(total, frames):
    """Split a call's total milliseconds over its frames; the shares sum to the total.

    Step i ends at floor(total * i / frames), and the last step ends exactly at total.
    """
    marks = [total * i // frames for i in range(frames)] + [total]
    return [later - earlier for earlier, later in zip(marks, marks[1:])]


class Prediction:
    def __init__(self, mana=100, max_millis=250, max_frames=16, max_actions=8,
                 max_requests=64, epoch=1, owner="player", period_ms=0, tick_mana=0,
                 tick_draws=0, tick_seed="42"):
        require(min(max_millis, max_frames, max_actions, max_requests) > 0, "invalid prediction limits")
        self.baseline = {"mana": mana, "cooldowns": [], "tags": [], "effects": []}
        self.period_ms, self.tick_mana = period_ms, tick_mana
        require(not tick_draws or period_ms, "tick draws require a periodic effect")
        self.tick_draws, self.tick_seed = tick_draws, tick_seed
        if period_ms:
            self.baseline["period"] = {"elapsed": 0, "count": 0}
        if tick_draws:
            # §9.5 rule 3: the instance holds its own effect stream, part of the GC's state.
            start = RNG(tick_seed, 0)
            self.baseline["period"]["stream"] = {"state": str(start.state), "increment": str(start.increment),
                                                 "draws": 0}
        self.state = deepcopy(self.baseline)
        self.max_millis, self.max_frames = max_millis, max_frames
        self.max_actions, self.max_requests = max_actions, max_requests
        self.epoch, self.owner = epoch, owner
        self.retired_epochs = set()
        self.now = self.frame = self.revision = self.watermark = 0
        self.requests = {}
        self.terminal = {}
        self.journal = []
        self.overlays = set()
        self.cancelled = set()  # Base:Sub labels of locally cancelled attempts (§8.8.5)
        self.trace = []
        self.ready = True
        self.next_base = 1
        self.frame_actions = 0
        self.rolls = {}  # Base:Sub -> raw words drawn by surviving speculative nodes

    def _apply(self, request, replay=False, subs=None):
        allowed = set(subs) if subs is not None else {n["sub"] for n in request["nodes"]}
        applied = []
        for node in request["nodes"]:
            if node["sub"] not in allowed:
                continue
            label = f'{request["base"]}:{node["sub"]}'
            held = self.state["tags"] + self.state["cooldowns"] + self.state["effects"]
            if ((node["parent"] is not None and node["parent"] not in applied)
                    or self.state["mana"] < node["cost"]
                    or any(blocker in held for blocker in node.get("blocked_by", ()))):
                self.trace.append("ineligible:" + label)
                continue
            self.state["mana"] -= node["cost"]
            self.state["cooldowns"].append(label)
            applied.append(node["sub"])
            if node.get("draws"):
                # §9.5: one stream per (Seed of the Base, Sub), started again on every execution,
                # so a replay draws the same words again instead of continuing the stream.
                stream = RNG(request["seed"], node["sub"])
                self.rolls[label] = [stream.raw() for _ in range(node["draws"])]
            if label in self.cancelled:
                continue  # ended locally: cost and cooldown stay, no owned tag, no presentation
            self.state["tags"].append(label)
            if node.get("target") and not node.get("authority_only"):
                self.overlays.add(label)
        if applied:  # an activation that applied nothing was neither predicted nor replayed
            self.trace.append(("replay:" if replay else "predict:") + str(request["base"]))
        return applied

    def _record(self, action, since):
        # One record per simulated frame. `since` is the local (monotonic ms, frame) boundary
        # the action started from: the window is measured from the oldest one still retained.
        if not self.journal or self.journal[-1]["frame"] != self.frame:
            self.journal.append({"time": self.now, "frame": self.frame, "actions": []})
        self.journal[-1]["actions"].append({**action, "since": since})

    def _expired(self, since=None):
        """§13.8.2: at equality with either limit, speculation stops.

        Both limits are measured from the oldest speculative record still in the journal,
        so the window slides as authoritative checkpoints retire the records before it.
        """
        start_time, start_frame = self.journal[0]["actions"][0]["since"] if self.journal else since
        return (self.now - start_time >= self.max_millis
                or self.frame - start_frame >= self.max_frames)

    def _tick(self, milliseconds):
        if self.period_ms:
            period = self.state["period"]
            total = period["elapsed"] + milliseconds
            count, period["elapsed"] = divmod(total, self.period_ms)
            period["count"] += count
            self.state["mana"] += count * self.tick_mana
            # Each execution draws from the instance's stream, at the position the shown state
            # holds: after an update, the authority's (§13.8.6). A State that withholds the
            # stream leaves nothing to draw from.
            if self.tick_draws and count and "stream" in period:
                stream = resume(**period["stream"])
                for _ in range(int(count) * self.tick_draws):
                    stream.raw()
                period["stream"] = {"state": str(stream.state), "increment": str(stream.increment),
                                    "draws": stream.draws}

    def submit(self, base, nodes, predictable=True, local_failure=False, late_nonpredictable=False,
               seed="42"):
        payload = {"base": base, "nodes": deepcopy(nodes), "predictable": predictable,
                   "local_failure": local_failure, "late_nonpredictable": late_nonpredictable, "seed": seed}
        # Identity is compared after defaults: an omitted optional node field equals its default.
        identity = {**payload, "nodes": [{"target": None, "authority_only": False, "blocked_by": [], "draws": 0,
                                          **node}
                                         for node in nodes]}
        if base <= self.watermark:
            return  # retired identity; cannot execute again
        if base in self.requests:
            require(self.requests[base]["identity"] == identity, "request identity reused with different payload")
            return
        require(base == self.next_base and base <= MASK32, "invalid or exhausted Base")
        require(len(self.requests) < self.max_requests, "request budget exhausted")
        seen = set()
        for i, node in enumerate(nodes):
            sub, parent = node["sub"], node["parent"]
            require(sub == i and sub < 65535, "invalid Sub allocation")
            require(parent is None if i == 0 else parent in seen, "invalid parent")
            seen.add(sub)
        self.next_base += 1
        # §13.4: an invalid seed is a missing seed, so the request is not predicted, whatever it
        # draws. It takes the same path as any other request the client declines to predict.
        request = {**payload, "predictable": predictable and valid_seed(seed),
                   "identity": identity, "time": self.now, "frame": self.frame}
        self.requests[base] = request
        # §13.4: predict when possible, then submit exactly once either way.
        self._predict(request)
        self.trace.append("send:" + str(base))

    def _predict(self, request):
        base, nodes = request["base"], request["nodes"]
        eligible = (self.ready and request["predictable"]
                    and self.frame_actions + len(nodes) <= self.max_actions)
        if not eligible:
            self.trace.append("authority:" + str(base))
            return
        self.frame_actions += len(nodes)
        before = deepcopy(self.state)
        overlays = self.overlays.copy()
        rolls = deepcopy(self.rolls)
        subs = self._apply(request)
        if request["local_failure"] or request["late_nonpredictable"]:
            self.state = before
            self.overlays = overlays
            self.rolls = rolls
            self.trace.append("unwind:" + str(base))
            return
        if not subs:
            return  # The original authoritative request remains outstanding.
        self._record({"kind": "request", "request": request, "subs": subs}, (self.now, self.frame))

    def _show_baseline(self):
        """The baseline as shown locally: an attempt cancelled here is not shown active."""
        self.state = deepcopy(self.baseline)
        self.state["tags"] = [tag for tag in self.state["tags"] if tag not in self.cancelled]
        self.overlays.clear()
        self.rolls = {}

    def _discard(self, reason):
        self._show_baseline()
        self.journal.clear()
        self.ready = False
        self.trace.append(reason)

    def advance(self, milliseconds, frames=1, simulation_ms=None):
        require(milliseconds >= 0 and frames >= 0, "time cannot move backwards")
        require(frames > 0 or simulation_ms in (None, 0), "simulation time requires frame progress")
        require(simulation_ms is None or simulation_ms >= 0, "time cannot move backwards")
        if not frames:
            # A clock-only check can expire prediction but never simulates, records a step
            # or reopens the per-frame action capacity.
            self.now += milliseconds
            if self.journal and self._expired():
                self._discard("expired")
            return
        simulation = milliseconds if simulation_ms is None else simulation_ms
        for wall, delta in zip(_shares(milliseconds, frames), _shares(simulation, frames)):
            since = (self.now, self.frame)
            self.now += wall
            self.frame += 1
            self.frame_actions = 0
            if not self.ready:
                continue  # awaiting authority: nothing is simulated ahead of the baseline
            if self._expired(since):  # checked before each step, including idle ones
                self._discard("expired")
                continue
            # Every simulated frame, idle or not, is one replayable record (§13.8.5).
            self._tick(delta)
            self._record({"kind": "tick", "milliseconds": delta}, since)

    def receipt(self, base):
        require(base in self.requests, "unknown request")
        # Deliberately does not free journal/identity or advance terminal watermark.

    def cancel(self, base):
        if base not in self.requests:
            return
        for n in self.requests[base]["nodes"]:
            label = f'{base}:{n["sub"]}'
            self.cancelled.add(label)
            self.overlays.discard(label)
        # §8.6 applied to the local activation: the owned tag goes, cost and cooldown stay.
        self.state["tags"] = [tag for tag in self.state["tags"] if tag not in self.cancelled]
        self.trace.append("cancel:" + str(base))
        # Client intent is distinct from the server's eventual terminal outcome.

    def update(self, revision, state, outcomes, resolved_through=0, included=None,
               complete_history=True, epoch=None, owner=None, checkpoint_frame=0):
        if ((epoch is not None and epoch != self.epoch) or
                (owner is not None and owner != self.owner) or revision <= self.revision):
            return
        try:
            require(resolved_through >= self.watermark, "decreasing resolution watermark")
            require(resolved_through < self.next_base, "resolution watermark exceeds allocated inputs")
            resolved = {}
            for group in outcomes:
                base = group["base"]
                if base <= self.watermark:
                    continue  # retired: ignored whatever its result, nothing to compare it with (§13.8.6)
                require(base not in resolved and base in self.requests, "unknown or duplicate outcome group")
                nodes = self.requests[base]["nodes"]
                accepted = group["accepted"]
                require(len(accepted) == len(nodes), "partial group outcome")
                for n, ok in zip(nodes, accepted):
                    require(not ok or n["parent"] is None or accepted[n["parent"]], "accepted descendant of rejected parent")
                require(base not in self.terminal or self.terminal[base] == accepted,
                        "terminal outcome changed")
                resolved[base] = accepted[:]
            require(all(base in resolved or base in self.terminal for base in self.requests if base <= resolved_through),
                    "watermark crossed pending input")
            # §13.8.6: an included Base the client never allocated names no request; one at or
            # below the watermark is retired and ignored, as a repeated outcome for it is.
            for base in included or []:
                require(1 <= base <= self.watermark or base in self.requests, "unknown request")
            # §13.8.6: State cannot represent a step the client has not taken.
            require(checkpoint_frame <= self.frame, "checkpoint frame beyond client frame")
        except ValueError:
            self._discard("resync")
            raise
        self.revision, self.watermark = revision, resolved_through
        self.baseline = deepcopy(state)
        # Outcomes identify executions already incorporated, even past the watermark.
        incorporated = set(included or []) | set(resolved)
        self.terminal.update(resolved)
        for base in list(self.requests):
            if base <= resolved_through:
                self.requests.pop(base)
                self.terminal.pop(base, None)
        # A cancel record is kept until its request is past the watermark and State no
        # longer holds the attempt active; until then the attempt is ended again locally.
        self.cancelled = {label for label in self.cancelled
                          if int(label.split(":")[0]) > resolved_through or label in state["tags"]}
        self._show_baseline()
        if not complete_history:
            self._discard("resync")
            return
        self.ready = True
        # Replay the suffix after the checkpoint: steps the State already represents and
        # attempts it already incorporates are dropped, everything else keeps its order.
        replayed = []
        for record in self.journal:
            actions = []
            for action in record["actions"]:
                if action["kind"] == "request":
                    if action["request"]["base"] in incorporated:
                        continue
                    subs = self._apply(action["request"], replay=True, subs=action["subs"])
                    if subs:
                        actions.append({**action, "subs": subs})
                elif record["frame"] > checkpoint_frame:
                    self._tick(action["milliseconds"])
                    self.trace.append("replay-step:" + str(record["frame"]))
                    actions.append(action)
            if actions:
                replayed.append({**record, "actions": actions})
        self.journal = replayed
        self.trace.append("update:" + str(revision))

    def reconnect(self, epoch, owner=None):
        require(epoch != self.epoch, "epoch must change")
        require(epoch not in self.retired_epochs, "epoch already retired")
        self.retired_epochs.add(self.epoch)
        self.epoch = epoch
        if owner is not None:  # the owning GC is stable across connection epochs
            self.owner = owner
        self.requests.clear()
        self.terminal.clear()
        self.cancelled.clear()
        self.revision = self.watermark = 0
        self.next_base = 1
        self._discard("reconnect")

    def observe(self):
        return {"state": deepcopy(self.state),
                "overlays": sorted(self.overlays, key=lambda label: tuple(map(int, label.split(":")))),
                "pending": sorted(set(self.requests) - set(self.terminal)), "journal": [a["request"]["base"] for r in self.journal for a in r["actions"] if a["kind"] == "request"],
                "history_frames": len(self.journal),
                "ready": self.ready, "revision": self.revision, "watermark": self.watermark,
                "epoch": self.epoch, "trace": self.trace[:],
                "rolls": deepcopy(self.rolls)}


MODELS = {"rng": RNG, "async": AsyncActivation, "prediction": Prediction}
