#!/usr/bin/env python3
"""Check that UGAS YAML documents read the same under YAML 1.1 and YAML 1.2.

A UGAS YAML document must stay within the portable subset (spec §1.3, "Data
formats"): every plain (unquoted) scalar, key or value, must resolve to the same
value under the YAML 1.2 core schema and under YAML 1.1 as the reference tooling
reads it (PyYAML, and the JS `yaml` package in 1.1 mode). This walks the YAML
event stream, so only plain scalars are judged; quoted and block scalars, and
scalars with an explicit tag, are strings or typed by their tag and always portable.

Usage:
    python scripts/check_yaml_portability.py            # the repo's entity data
    python scripts/check_yaml_portability.py PATH ...    # files or directories

Exit status 1 when a scalar is not portable; each is reported as
`file:line:column: 'scalar' reads as X under YAML 1.1 and Y under YAML 1.2`.
A key written twice in one mapping is refused too, as `file: key 'K' is written twice
(line N)`: one reader keeps the last value, another refuses the file.
"""
from __future__ import annotations

import datetime
import math
import re
import sys
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_example_references import DuplicateKeyError, load_yaml_all  # noqa: E402

REPO = Path(__file__).resolve().parent.parent

# The repo's YAML entity data: examples, genre packs, conformance fixtures and the
# authoring eval tasks (their reference solutions and recorded wrong answers).
DEFAULT_ROOTS = ("schemas/examples", "genres", "conformance", "evals/authoring/tasks")

# YAML 1.2.2, 10.3.2 "Tag Resolution" (core schema).
_CORE = [
    (re.compile(r"(?:null|Null|NULL|~)?"), lambda s: None),
    (re.compile(r"true|True|TRUE"), lambda s: True),
    (re.compile(r"false|False|FALSE"), lambda s: False),
    (re.compile(r"[-+]?[0-9]+"), lambda s: int(s, 10)),
    (re.compile(r"0o[0-7]+"), lambda s: int(s[2:], 8)),
    (re.compile(r"0x[0-9a-fA-F]+"), lambda s: int(s[2:], 16)),
    (re.compile(r"[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?"), float),
    (re.compile(r"[-+]?\.(?:inf|Inf|INF)"), lambda s: -math.inf if s[0] == "-" else math.inf),
    (re.compile(r"\.(?:nan|NaN|NAN)"), lambda s: math.nan),
]

# YAML 1.1 boolean words, in any case (spec §1.3). Some YAML 1.1 parsers read a mixed
# case such as `yEs`, or a one-letter `y`/`n`, as a boolean where PyYAML and YAML 1.2
# read a string, so the rule is on the word, not on what two parsers happen to agree on.
_BOOL_WORD = re.compile(r"(?i:yes|no|on|off|y|n)")

# A number with a leading zero, in any form: `00`, `007`, `-010`, `0010.5`, `00e+1`.
# YAML 1.1 parsers disagree on these (octal, decimal or a string), whatever PyYAML does.
_LEADING_ZERO = re.compile(r"[-+]?0[0-9_]+(?:\.[0-9_]*)?(?:[eE][-+]?[0-9]+)?")

# What the YAML 1.2 core schema reads as an infinity or a NaN. No UGAS number is one
# (spec §1.3): a document that writes one is refused.
_NOT_FINITE = re.compile(r"[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)")


def read_12(text: str):
    for pattern, convert in _CORE:
        if pattern.fullmatch(text):
            return convert(text)
    return text


def read_11(text: str):
    """The value PyYAML (YAML 1.1) gives a plain scalar, or a marker when it fails.

    PyYAML resolves some scalars as a number or a timestamp and then fails to
    convert them (`0b_`, `0x_`, `2001-13-45`, a sexagesimal float too large for a
    float): it raises ValueError or OverflowError, not a YAMLError. Those are not
    portable either, so they are reported, not raised.
    """
    try:
        return yaml.safe_load(f"- {text}\n")[0]
    except yaml.YAMLError as exc:
        return _Unreadable(str(exc).splitlines()[0])
    except (ValueError, OverflowError) as exc:
        return _Unreadable(f"{type(exc).__name__}: {exc}")


class _Unreadable:
    def __init__(self, why: str):
        self.why = why

    def __repr__(self) -> str:
        return f"an error ({self.why})"


def _same(a, b) -> bool:
    if type(a) is not type(b):
        return False
    if isinstance(a, float) and math.isnan(a):
        return math.isnan(b)
    return a == b


def _describe(value) -> str:
    if isinstance(value, _Unreadable):
        return repr(value)
    if isinstance(value, (datetime.date, datetime.datetime)):
        return f"a timestamp ({value.isoformat()})"
    if value is None:
        return "null"
    return f"{type(value).__name__} {value!r}"


def problem(text: str, is_key: bool) -> str | None:
    """Why a plain scalar is not portable, or None when it is."""
    if _BOOL_WORD.fullmatch(text):
        return "is a boolean word in YAML 1.1 and a string in YAML 1.2"
    if _LEADING_ZERO.fullmatch(text):
        return "is a number with a leading zero, which YAML 1.1 parsers read differently"
    if _NOT_FINITE.fullmatch(text):
        return "is not a finite number, and no UGAS number is .inf or .nan"
    if is_key and text == "<<":
        return "is a merge key in YAML 1.1 and a plain key in YAML 1.2"
    one, two = read_11(text), read_12(text)
    if _same(one, two):
        return None
    return f"reads as {_describe(one)} under YAML 1.1 and {_describe(two)} under YAML 1.2"


def check_text(text: str, name: str) -> list[str]:
    errors: list[str] = []
    # A stack of [is_mapping, next_scalar_is_key] per open collection.
    stack: list[list[bool]] = []
    try:
        for event in yaml.parse(text, Loader=yaml.SafeLoader):
            if isinstance(event, (yaml.MappingStartEvent, yaml.SequenceStartEvent, yaml.ScalarEvent, yaml.AliasEvent)):
                is_key = bool(stack) and stack[-1][0] and stack[-1][1]
                if stack and stack[-1][0]:
                    stack[-1][1] = not stack[-1][1]
                if isinstance(event, yaml.ScalarEvent) and event.style is None and event.tag is None:
                    why = problem(event.value, is_key)
                    if why:
                        m = event.start_mark
                        errors.append(f"{name}:{m.line + 1}:{m.column + 1}: {event.value!r} {why}; quote it")
                if isinstance(event, yaml.MappingStartEvent):
                    stack.append([True, True])
                elif isinstance(event, yaml.SequenceStartEvent):
                    stack.append([False, False])
            elif isinstance(event, (yaml.MappingEndEvent, yaml.SequenceEndEvent)):
                stack.pop()
    except yaml.YAMLError as exc:
        errors.append(f"{name}: not readable YAML: {exc}")
        return errors
    try:
        load_yaml_all(text)
    except DuplicateKeyError as exc:
        errors.append(f"{name}: {exc}")
    except (yaml.YAMLError, ValueError, OverflowError):
        pass  # a value PyYAML cannot build is reported above, or is not this check's concern
    return errors


def yaml_files(paths: list[Path]) -> list[Path]:
    files: list[Path] = []
    for p in paths:
        if p.is_dir():
            files.extend(sorted(f for f in p.rglob("*") if f.suffix in {".yaml", ".yml"} and f.is_file()))
        elif p.is_file():
            files.append(p)
    return files


def check(paths: list[Path]) -> list[str]:
    errors: list[str] = []
    for f in yaml_files(paths):
        try:
            name = str(f.resolve().relative_to(REPO))
        except ValueError:
            name = str(f)
        errors.extend(check_text(f.read_text(encoding="utf-8"), name))
    return errors


def main(argv: list[str]) -> int:
    paths = [Path(a) for a in argv] if argv else [REPO / r for r in DEFAULT_ROOTS]
    missing = [str(p) for p in paths if not p.exists()]
    if missing:
        print(f"no such path: {', '.join(missing)}", file=sys.stderr)
        return 2
    files = yaml_files(paths)
    errors = check(paths)
    for e in errors:
        print(e)
    if errors:
        print(f"{len(errors)} non-portable scalar(s) or repeated key(s); a UGAS YAML document must read the same under YAML 1.1 and 1.2")
        return 1
    print(f"YAML portability OK: {len(files)} file(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
