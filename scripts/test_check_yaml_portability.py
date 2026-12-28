#!/usr/bin/env python3
"""Regression tests for check_yaml_portability.py. Standalone: no pytest.

Run from the repo root: python scripts/test_check_yaml_portability.py
"""
from __future__ import annotations

import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_yaml_portability import check_text, main as checker_main  # noqa: E402

# Each plain scalar here was checked by hand to read differently under PyYAML
# (YAML 1.1) or the JS `yaml` package in 1.1 mode, and under YAML 1.2 core, or is
# refused by the rule itself (spec §1.3) even where those parsers agree.
NOT_PORTABLE = [
    "010",  # 8 in 1.1, 10 in 1.2
    "08",  # string in PyYAML, 8 in 1.2
    "1_0",  # 10 in 1.1, string in 1.2
    "1_000.5",
    "1:30",  # sexagesimal 90 in 1.1, string in 1.2
    "1:30.5",
    "0b1",  # 1 in 1.1, string in 1.2
    "0o17",  # string in 1.1, 15 in 1.2
    "-0x1F",  # -31 in 1.1, string in 1.2
    "1e3",  # string in PyYAML, 1000.0 in 1.2
    "1.5e3",
    "+.5",  # string in PyYAML, 0.5 in 1.2
    "yes", "Yes", "NO", "on", "Off", "ON",
    "y", "Y", "n", "N",
    "yEs", "nO", "oN", "oFF",  # boolean words in any case, whatever PyYAML reads
    "00", "007", "-007", "+010", "0010.5", "00.5", "01e+2",  # a leading zero
    ".inf", "-.Inf", "+.INF", ".nan", ".NaN",  # no UGAS number is .inf or .nan
    "2001-12-14",  # a date in 1.1, string in 1.2
    "2001-12-14t21:59:43.10-05:00",
    "=",  # PyYAML cannot read it
    # PyYAML resolves these as a number or a timestamp, then fails to convert them.
    "0b_", "-0b_", "0x_", "+0x_",  # prefix with only underscores
    "2001-13-45", "2001-02-30",  # impossible dates
    "2001-01-01 25:99:99", "2001-01-01T23:60:00Z",  # impossible times
    "1" + ":59" * 400 + ".5",  # sexagesimal float too large for a float
]
PORTABLE = [
    "0", "7", "-3", "+12", "100", "0.5", "-0.25", "1.0", "1.0e+3", "2.5E-2",
    "0x1F", "true", "False", "TRUE", "null", "Null", "~", "-0", "0.0",
    ".INf", "yess", "none", "online",
    "Damage", "Faction.Enemy", "Ability.Attack.Melee", "x", "In", "Out",
]


def expect(name: str, ok: bool, detail: object = "") -> bool:
    print(f"{'ok  ' if ok else 'FAIL'} {name}{'' if ok else f': {detail}'}")
    return ok


def main() -> int:
    results = []
    for s in NOT_PORTABLE:
        errs = check_text(f"value: {s}\n", "t.yaml")
        results.append(expect(f"value {s!r} is flagged", len(errs) == 1 and "t.yaml:1:8" in errs[0], errs))
    for s in PORTABLE:
        errs = check_text(f"value: {s}\n", "t.yaml")
        results.append(expect(f"value {s!r} passes", not errs, errs))

    errs = check_text("points:\n  - {x: 1, y: 2}\n", "t.yaml")
    results.append(expect("key y is flagged with its line", len(errs) == 1 and "t.yaml:2:12: 'y'" in errs[0], errs))
    errs = check_text("base: &b {a: 1}\nother:\n  <<: *b\n", "t.yaml")
    results.append(expect("merge key << is flagged", len(errs) == 1 and "merge key" in errs[0], errs))
    errs = check_text("tags: ['<<', <<]\n", "t.yaml")
    results.append(expect("<< as a plain value is flagged (PyYAML cannot read it)", len(errs) == 1 and ":1:14:" in errs[0], errs))

    quoted = "a: '010'\nb: \"yes\"\n'Y': 1\nc: !!str 1:30\nd: |\n  yes\n"
    results.append(expect("quoted, tagged and block scalars pass", not check_text(quoted, "t.yaml"), check_text(quoted, "t.yaml")))
    results.append(expect("unreadable YAML is reported", bool(check_text("a: [1\n", "t.yaml"))))
    twice = "name: Vitals\nattributes:\n  Health: {defaultBaseValue: 1}\n  Health: {defaultBaseValue: 2}\n"
    errs = check_text(twice, "t.yaml")
    results.append(expect("a key written twice is refused with its line", errs == ["t.yaml: key 'Health' is written twice (line 4)"], errs))

    with tempfile.TemporaryDirectory() as tmp:
        Path(tmp, "good.yaml").write_text("name: Health\ndefaultBaseValue: 100\n", encoding="utf-8")
        Path(tmp, "data.json").write_text('{"a": "yes"}', encoding="utf-8")
        results.append(expect("CLI exits 0 on portable data, JSON ignored", checker_main([tmp]) == 0))
        Path(tmp, "bad.yml").write_text("enabled: yes\n", encoding="utf-8")
        results.append(expect("CLI exits 1 on a non-portable scalar", checker_main([tmp]) == 1))
        results.append(expect("CLI exits 2 on a missing path", checker_main([str(Path(tmp, "nope"))]) == 2))

    failed = results.count(False)
    print(f"\n{len(results) - failed}/{len(results)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
