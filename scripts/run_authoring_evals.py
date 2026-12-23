#!/usr/bin/env python3
"""Grade authored UGAS entities against the authoring eval tasks (`evals/authoring/`).

A task is a prompt an agent is given (`prompt.md`), the checks its output must
pass (`task.json`, `checks/*.json`) and a hand-written solution (`reference/`).
The agent writes entity files under `ugas/<pack>/entities/` in its working
directory. Nothing here calls a model: this script only grades what is on disk.

    python scripts/run_authoring_evals.py                    # grade the reference solutions
    python scripts/run_authoring_evals.py --outputs runs/haiku-1
    python scripts/run_authoring_evals.py --outputs runs/haiku-1 --task poison-dot --json report.json

With `--outputs DIR`, `DIR/<task id>/` is the working directory an agent was given
for that task. Without it, each task's own `reference/` directory is graded, which
is how the task set is checked in CI: every reference must pass every check.

A task passes when all five stages pass:

  files       `ugas/<pack>/entities/` exists and holds at least one `.yaml` document
  schema      every document validates against the entity schemas of this checkout,
              names its type by `kind` or `$schema`, and every `$schema` of a document
              typed by it names the UGAS version being graded (`--ugas-version`, by
              default this checkout's, e.g. `v1.0.0-draft.15`): `latest`, `<VERSION>`, a
              guess, or the version without its `v` all fail
  references  every cross-entity reference resolves (`check_example_references.py`)
  entities    the entities `task.json` requires exist, with the fields it names
  behaviour   every scenario under `checks/` passes on the reference implementation

The scenarios are in the core conformance format (`conformance/core/README.md`)
and load the authored files as a pack, so an engine runtime that replays that
format can grade the same output against the same expectations.

Exit status: 0 when every graded task passes, 1 otherwise, 2 for a usage error or
a malformed task set. The last line printed is a one-line summary.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

import yaml
from jsonschema import Draft7Validator

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import build_schema_bundle  # noqa: E402
import check_example_references  # noqa: E402
import run_core_conformance as core  # noqa: E402

DEFAULT_TASKS = ROOT / "evals" / "authoring" / "tasks"
STAGES = ("files", "schema", "references", "entities", "behaviour")
SKILLS = ("ugas-schema-author", "gameplay-creator-assistant")
# kind value -> type name, from the root kind each entity schema declares.
KIND_TYPES = {
    kind: name
    for name, body in build_schema_bundle.build(ROOT / "schemas", "v0")["$defs"].items()
    for kind in build_schema_bundle.kinds_of(body)
}
PLACEHOLDER = "%%UGAS_VERSION%%"
SCHEMA_URL = re.compile(r"^https://ugas\.jbltx\.com/(?P<version>[^/]+)/schemas/(?P<type>[a-z_]+)\.json$")
TASK_ID = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
TASK_FIELDS = {"id", "title", "skill", "pack", "spec", "entities"}
ENTITY_FIELDS = {"kind", "name", "fields", "contains"}


class TaskError(Exception):
    """The task set itself is malformed."""


# ------------------------------------------------------------------------ tasks
def load_tasks(tasks_dir: Path) -> list:
    """Every task, sorted by id. Raises TaskError listing every problem found."""
    if not tasks_dir.is_dir():
        raise TaskError(f"task directory {tasks_dir} does not exist")
    scenario_schema = Draft7Validator(core.load_json(core.DEFAULT_CORPUS / "format.schema.json"))
    problems, tasks = [], []
    for directory in sorted(p for p in tasks_dir.iterdir() if not p.name.startswith(".")):
        where = directory.name
        if not directory.is_dir():
            problems.append(f"{where}: not a task directory")
            continue
        try:
            task = core.load_json(directory / "task.json")
        except (core.CorpusError, OSError) as exc:
            problems.append(f"{where}: task.json: {exc}")
            continue
        if not isinstance(task, dict) or set(task) != TASK_FIELDS:
            problems.append(f"{where}: task.json must hold exactly {sorted(TASK_FIELDS)}")
            continue
        if task["id"] != where or not TASK_ID.match(where):
            problems.append(f"{where}: task id {task['id']!r} must equal the directory "
                            f"name, in lower-case words joined by '-'")
        if task["skill"] not in SKILLS:
            problems.append(f"{where}: skill must be one of {list(SKILLS)}")
        if not isinstance(task["pack"], str) or not TASK_ID.match(task["pack"]):
            problems.append(f"{where}: pack must be a lower-case directory name")
        for field in ("title",):
            if not isinstance(task[field], str) or not task[field].strip():
                problems.append(f"{where}: {field} must be a non-empty string")
        if not isinstance(task["spec"], list) or not all(isinstance(s, str) for s in task["spec"]):
            problems.append(f"{where}: spec must be a list of section numbers")
        if not isinstance(task["entities"], list) or not task["entities"]:
            problems.append(f"{where}: entities must list at least one required entity")
        else:
            for number, entity in enumerate(task["entities"], start=1):
                if (not isinstance(entity, dict) or not {"kind", "name"} <= set(entity)
                        or set(entity) - ENTITY_FIELDS
                        or not isinstance(entity.get("fields", {}), dict)
                        or not isinstance(entity.get("contains", {}), dict)):
                    problems.append(f"{where}: entities[{number}] must hold kind, name and "
                                    f"optionally fields and contains")

        prompt = directory / "prompt.md"
        if not prompt.is_file() or not prompt.read_text(encoding="utf-8").strip():
            problems.append(f"{where}: prompt.md is missing or empty")
        elif isinstance(task["pack"], str) and f"ugas/{task['pack']}/entities/" not in \
                prompt.read_text(encoding="utf-8"):
            problems.append(f"{where}: prompt.md must name the output directory "
                            f"ugas/{task['pack']}/entities/")

        checks = []
        files = sorted((directory / "checks").glob("*")) if (directory / "checks").is_dir() else []
        if not files:
            problems.append(f"{where}: checks/ holds no scenario")
        for path in files:
            if path.suffix != ".json":
                problems.append(f"{where}: checks/{path.name}: not a .json scenario")
                continue
            try:
                scenario = core.load_json(path)
            except core.CorpusError as exc:
                problems.append(f"{where}: {exc}")
                continue
            errors = sorted(scenario_schema.iter_errors(scenario), key=lambda e: list(e.absolute_path))
            for error in errors:
                at = "/".join(map(str, error.absolute_path)) or "<root>"
                problems.append(f"{where}: checks/{path.name}: {at}: {error.message}")
            if errors:
                continue
            if scenario["id"] != path.stem:
                problems.append(f"{where}: checks/{path.name}: id does not match the file name")
            elif scenario.get("pack", {}).get("name") != task["pack"]:
                problems.append(f"{where}: checks/{path.name}: must load pack {task['pack']!r}")
            else:
                checks.append(scenario)

        expected = {"task.json", "prompt.md", "checks", "reference"}
        for name in sorted({p.name for p in directory.iterdir()} - expected):
            problems.append(f"{where}: unexpected entry {name}")
        if not (directory / "reference").is_dir():
            problems.append(f"{where}: reference/ is missing")
        tasks.append({**task, "directory": directory, "checks": checks})
    if not tasks and not problems:
        problems.append(f"{tasks_dir}: no task")
    if problems:
        raise TaskError("\n".join(problems))
    return tasks


# ---------------------------------------------------------------------- grading
def load_documents(entities: Path) -> tuple:
    """([(label, document), ...], [failure, ...]) for every .yaml file of a pack."""
    documents, failures = [], []
    # A pack is read as `entities/*.yaml`, by this grader and by an engine driver
    # alike. Anything else would be dropped silently, so it is a failure instead.
    for path in sorted(entities.iterdir()):
        if path.is_dir():
            failures.append(f"{path.name}/: entity files in a sub-directory are not read")
        elif path.suffix.lower() in {".yml", ".json"} or (path.suffix.lower() == ".yaml"
                                                           and path.suffix != ".yaml"):
            failures.append(f"{path.name}: entity files must be named *.yaml")
    for path in sorted(entities.glob("*.yaml")):
        try:
            loaded = list(yaml.safe_load_all(path.read_text(encoding="utf-8")))
        except (OSError, UnicodeDecodeError, yaml.YAMLError) as exc:
            failures.append(f"{path.name}: cannot parse: {str(exc).splitlines()[0]}")
            continue
        loaded = [doc for doc in loaded if doc is not None]
        for index, document in enumerate(loaded):
            label = path.name if len(loaded) == 1 else f"{path.name}#{index + 1}"
            if isinstance(document, dict):
                documents.append((label, document))
            else:
                failures.append(f"{label}: document is not a mapping")
    return documents, failures


def checkout_version() -> str:
    """The version as published URLs spell it: `v` + the package version, which is what
    `versions.json` lists and what `%%UGAS_VERSION%%` becomes at publish time."""
    return "v" + json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]


def grade_schema(documents: list, validator, version: str) -> list:
    """`version` is the one every `$schema` must name: a release, or the placeholder
    for the reference solutions, which live inside this repository."""
    failures = []
    for label, document in documents:
        url = document.get("$schema")
        match = SCHEMA_URL.match(url) if isinstance(url, str) else None
        if "kind" in document and url is None:
            pass  # typed by kind alone: no version to grade; the bundle checks the kind
        elif "kind" in document and not match:
            pass  # kind decides; a $schema that is not a UGAS URL is not graded (design D4)
        elif not match:
            failures.append(f"{label}: $schema is not https://ugas.jbltx.com/<version>/"
                            f"schemas/<type>.json: {url!r}")
            continue
        elif match.group("version") != version:
            what = ("carries the placeholder" if match.group("version") == PLACEHOLDER
                    else f"names version {match.group('version')!r}")
            failures.append(f"{label}: $schema {what}, expected {version!r}")
        # A tolerated spelling (a root `id`, `op`, ...) is refused by the schemas and read by
        # the tools: it is graded as the format's spelling, as validate_dir.py reads it.
        spelled = check_example_references.format_spelling(document, document_type(document) or None)
        for error in sorted(validator.iter_errors(spelled), key=lambda e: list(e.absolute_path)):
            leaf = error
            while leaf.context:  # report the failing keyword, not the if/then dispatch
                leaf = min(leaf.context, key=lambda e: -len(list(e.absolute_path)))
            at = "/".join(map(str, leaf.absolute_path)) or "<root>"
            failures.append(f"{label}: {at}: {leaf.message}")
    return failures


def document_type(document) -> str:
    """The type a document names: its `kind`, else the <type> of its `$schema`."""
    if isinstance(document, dict) and "kind" in document:
        return KIND_TYPES.get(document["kind"], "")
    return core.schema_kind(document)


def long_form(kind: str, document: dict) -> dict:
    """A document in the long form its short forms stand for, each attribute reference
    by the attribute's name alone (§6.5), as the behaviour stage reads it: an effect's
    duration group, inferred duration policy and period (§9.2, §9.3), a controller's
    string list entries (§4.6), an ability's `effects` list (§8), an attribute's bounds
    and its tolerated spellings of `defaultBaseValue` (§5.7), a root `id` (§1.3)."""
    if kind == "gameplay_effect":
        return core.bare_attributes(core.long_form_effect(document))
    if kind == "gameplay_controller":
        return core.long_form_controller(document)
    if kind == "gameplay_ability":
        return core.long_form_ability(document)
    if kind == "attribute_set":
        document = core.long_form_attribute_set(document)
        if isinstance(document.get("attributes"), list):
            return {**document, "attributes": [
                {**a, **core.bounds_of(a)} if isinstance(a, dict) else a
                for a in document["attributes"]]}
        return document
    return core.named(document)


def grade_entities(task: dict, documents: list) -> list:
    """The entities the task requires: present, and carrying the fields it names, read
    in long form so a short form grades as what it stands for."""
    failures = []
    for required in task["entities"]:
        kind, name = required["kind"], required["name"]
        # A root `id` is a tolerated spelling of `name` (§1.3).
        found = [doc for _, doc in documents
                 if document_type(doc) == kind and core.named(doc).get("name") == name]
        if not found:
            failures.append(f"no {kind} named {name!r}")
            continue
        document = long_form(kind, found[0])
        for field, value in required.get("fields", {}).items():
            if document.get(field) != value:
                failures.append(f"{name}: {field} is {document.get(field)!r}, expected {value!r}")
        for field, subset in required.get("contains", {}).items():
            items = document.get(field)
            wanted = subset if isinstance(subset, dict) else None
            if wanted is None:
                held = isinstance(items, list) and subset in items
            else:
                held = isinstance(items, list) and any(
                    isinstance(item, dict) and all(item.get(k) == v for k, v in wanted.items())
                    for item in items)
            if not held:
                failures.append(f"{name}: {field} has no entry matching {subset!r}")
    return failures


def grade_behaviour(task: dict, genres: Path) -> tuple:
    """(passed, total, failures) over every expectation of every check scenario."""
    passed = total = 0
    failures = []
    for scenario in task["checks"]:
        total += len(scenario["expect"])
        try:
            reference = core.Reference(scenario, genres)
            observations = [reference.observe(e) for e in scenario["expect"]]
        except core.CorpusError as exc:
            failures.append(str(exc))
            continue
        except Exception as exc:  # authored input the adapter never expected
            failures.append(f"{scenario['id']}: could not be evaluated "
                            f"({type(exc).__name__}: {exc})")
            continue
        for number, (expectation, observed) in enumerate(
                zip(scenario["expect"], observations), start=1):
            problems = core.compare(expectation, observed)
            if not problems:
                passed += 1
            for problem in problems:
                failures.append(f"{scenario['id']}: expect[{number}] "
                                f"({core.where_of(expectation)}): {problem}")
    return passed, total, failures


def grade(task: dict, workdir: Path, validator, version: str) -> dict:
    """Grade one task's output. Returns {"id", "passed", "stages": {stage: [failure, ...]}, ...}.

    A stage that could not run because an earlier one failed holds None, so a
    report never shows a stage as passed when it was not evaluated.
    """
    stages = dict.fromkeys(STAGES)
    result = {"id": task["id"], "passed": False, "stages": stages,
              "checks_passed": 0, "checks_total": sum(len(s["expect"]) for s in task["checks"])}
    genres = workdir / "ugas"
    entities = genres / task["pack"] / "entities"
    if not entities.is_dir():
        stages["files"] = [f"no directory ugas/{task['pack']}/entities/"]
        return result
    documents, unreadable = load_documents(entities)
    stages["files"] = unreadable + ([] if documents else
                                    [f"ugas/{task['pack']}/entities/ holds no .yaml document"])
    if not documents:
        return result
    stages["schema"] = grade_schema(documents, validator, version)
    try:
        stages["references"] = check_example_references.check(entities)
    except Exception as exc:  # the checker assumes schema-valid input
        stages["references"] = [f"reference check could not run ({type(exc).__name__}: {exc})"]
    stages["entities"] = grade_entities(task, documents)
    passed, total, failures = grade_behaviour(task, genres)
    stages["behaviour"] = failures
    result["checks_passed"], result["checks_total"] = passed, total
    result["passed"] = all(stages[stage] == [] for stage in STAGES)
    return result


def run(tasks_dir: Path = DEFAULT_TASKS, outputs: Path | None = None, only=None,
        version: str | None = None) -> dict:
    """Grade every task (or those named in `only`). Raises TaskError on a bad task set.

    `version` is the UGAS version the outputs must name; it defaults to this
    checkout's. The reference solutions always carry the placeholder instead.
    """
    tasks = load_tasks(tasks_dir)
    if only:
        unknown = sorted(set(only) - {t["id"] for t in tasks})
        if unknown:
            raise TaskError(f"unknown task(s): {unknown}")
        tasks = [t for t in tasks if t["id"] in only]
    validator = Draft7Validator(build_schema_bundle.build(ROOT / "schemas", "v0"))
    expected = PLACEHOLDER if outputs is None else (version or checkout_version())
    results = []
    for task in tasks:
        workdir = task["directory"] / "reference" if outputs is None else outputs / task["id"]
        results.append(grade(task, workdir, validator, expected))
    return {"mode": "reference" if outputs is None else "outputs", "version": expected,
            "tasks": results,
            "passed": sum(r["passed"] for r in results), "total": len(results)}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--tasks", type=Path, default=DEFAULT_TASKS,
                        help="task directory (default: evals/authoring/tasks)")
    parser.add_argument("--outputs", type=Path,
                        help="directory holding one working directory per task id; "
                             "without it the reference solutions are graded")
    parser.add_argument("--task", action="append", metavar="ID",
                        help="grade only this task (repeatable)")
    parser.add_argument("--ugas-version", metavar="VERSION",
                        help="the UGAS version the outputs must name in $schema "
                             "(default: this checkout's; needs --outputs)")
    parser.add_argument("--json", type=Path, metavar="FILE", help="also write the report as JSON")
    args = parser.parse_args(argv)
    if args.outputs is not None and not args.outputs.is_dir():
        parser.error(f"--outputs: {args.outputs} is not a directory")
    if args.ugas_version and args.outputs is None:
        parser.error("--ugas-version applies to --outputs only: the reference solutions "
                     "carry the placeholder")
    try:
        report = run(args.tasks, args.outputs, args.task, args.ugas_version)
    except TaskError as exc:
        for line in str(exc).splitlines():
            print(f"FAIL {line}")
        print("authoring evals: FAILED — the task set could not be loaded")
        return 2
    for result in report["tasks"]:
        stages = []
        for stage in STAGES:
            failures = result["stages"][stage]
            stages.append(f"{stage} {'not run' if failures is None else 'ok' if not failures else 'FAILED'}")
        print(f"{'PASS' if result['passed'] else 'FAIL'} {result['id']} — {', '.join(stages)} "
              f"({result['checks_passed']}/{result['checks_total']} checks)")
        for stage in STAGES:
            for failure in result["stages"][stage] or []:
                print(f"     {stage}: {failure}")
    if args.json:
        args.json.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    status = "ok" if report["passed"] == report["total"] else "FAILED"
    print(f"authoring evals ({report['mode']}): {status} — {report['passed']} of "
          f"{report['total']} tasks passed")
    return 0 if report["passed"] == report["total"] else 1


if __name__ == "__main__":
    sys.exit(main())
