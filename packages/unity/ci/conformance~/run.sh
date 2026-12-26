#!/usr/bin/env bash
# Runs the core, behaviour and engine (series E) conformance corpora on this runtime, then checks the observations with
# the spec's runners.
#
# Usage: ci/conformance~/run.sh [runner args...]      tolerance defaults to --rel-tol 1e-06 --abs-tol 1e-06
#
# Environment:
#   UNITY              Unity binary (default: Unity 6000.3.28f1 from the Hub)
#   UGAS_SPEC_REPO     spec checkout whose scripts/ runners check the observations (default: the root of the
#                      monorepo this package lives in, <package>/../..)
#   UGAS_PYTHON        Python with pyyaml and jsonschema (default: <UGAS_SPEC_REPO or ~/dev/ugas>/.venv, else python3)
#   UGAS_SPEC_DIR      corpus to replay instead of the monorepo root's (a spec checkout)
#   UGAS_OBSERVED_OUT  where observed.json goes (default: ci/conformance~/out/observed.json)
#   UGAS_BEHAVIOR_OUT  where behavior-observed.json goes (default: next to observed.json)
#   UGAS_EVALS=1       also replay the spec's authoring evals (EngineEvals category); the report goes to
#                      UGAS_EVAL_OUT (default: engine-evals.json next to observed.json)
#   UGAS_ENGINE_CORPUS engine corpus (series E) to replay instead of <corpus>/conformance/engine; checked with
#                      UGAS_SPEC_REPO's runner when set, else <corpus>/../../scripts when present, else the root's
#                      runner. Observations go to
#                      UGAS_ENGINE_OUT (default: engine-observed.json next to observed.json)
#   UGAS_ROUNDTRIP=1   also run the core corpus's round-trip pass (§14.1): the core runner writes the rewritten
#                      scenarios (--round-trip-corpus) to UGAS_ROUNDTRIP_CORPUS (default: roundtrip-corpus next to
#                      observed.json), Unity replays them (RoundTrip category) into UGAS_ROUNDTRIP_OUT (default:
#                      roundtrip-observed.json next to observed.json), and the runner checks them with --round-trip
#   UGAS_RUNNERS_ONLY=1 print the resolved runner paths and exit without running Unity
#   UGAS_EVAL_RUNS     with UGAS_EVALS=1, replay an agent run (<dir>/<task id>/ugas/...) instead of the references
set -uo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
# The spec corpus and runners live at the root of the monorepo, two levels above the package.
root="$(cd "$repo/../.." && pwd)"
unity="${UNITY:-/Applications/Unity/Hub/Editor/6000.3.28f1/Unity.app/Contents/MacOS/Unity}"
spec_repo="${UGAS_SPEC_REPO:-$root}"
export UGAS_OBSERVED_OUT="${UGAS_OBSERVED_OUT:-$repo/ci/conformance~/out/observed.json}"
out_dir="$(dirname "$UGAS_OBSERVED_OUT")"
export UGAS_BEHAVIOR_OUT="${UGAS_BEHAVIOR_OUT:-$out_dir/behavior-observed.json}"
# The engine corpus: UGAS_ENGINE_CORPUS, else the one of the replayed spec (the root or UGAS_SPEC_DIR).
spec_root="${UGAS_SPEC_DIR:-$root}"
if [ ! -d "$spec_root/conformance/core" ]; then
  echo "No spec corpus at $spec_root; run from the jbltx/ugas checkout or set UGAS_SPEC_DIR" >&2
  exit 1
fi
engine_corpus="${UGAS_ENGINE_CORPUS:-$spec_root/conformance/engine}"
if [ -n "${UGAS_ENGINE_CORPUS:-}" ]; then
  if ! engine_corpus="$(cd "$UGAS_ENGINE_CORPUS" 2>/dev/null && pwd)"; then
    echo "UGAS_ENGINE_CORPUS is not a readable directory: $UGAS_ENGINE_CORPUS" >&2
    exit 1
  fi
  export UGAS_ENGINE_CORPUS="$engine_corpus"
fi
# Runner resolution, in one place: UGAS_SPEC_REPO wins for every suite, else the root's runners. Only a custom
# engine corpus without UGAS_SPEC_REPO may bring its own runner (<corpus>/../../scripts), so it matches that corpus.
engine_spec="$spec_repo"
if [ -z "${UGAS_SPEC_REPO:-}" ] && [ -n "${UGAS_ENGINE_CORPUS:-}" ] \
  && [ -f "$engine_corpus/../../scripts/run_core_conformance.py" ]; then
  engine_spec="$(cd "$engine_corpus/../.." && pwd)"
fi
engine_genres="$engine_spec/genres"
[ -d "$engine_genres" ] || engine_genres="$spec_root/genres"
echo "runners: core/behaviour $spec_repo/scripts, engine $engine_spec/scripts"
[ "${UGAS_RUNNERS_ONLY:-0}" = 1 ] && exit 0
mkdir -p "$out_dir" "$(dirname "$UGAS_BEHAVIOR_OUT")"
rm -f "$UGAS_OBSERVED_OUT" "$UGAS_BEHAVIOR_OUT"
export UGAS_ENGINE_OUT="${UGAS_ENGINE_OUT:-$out_dir/engine-observed.json}"
rm -f "$UGAS_ENGINE_OUT"
categories="Conformance;EngineConformance"
if [ "${UGAS_EVALS:-0}" = 1 ]; then
  export UGAS_EVAL_OUT="${UGAS_EVAL_OUT:-$out_dir/engine-evals.json}"
  rm -f "$UGAS_EVAL_OUT"
  categories="$categories;EngineEvals"
fi

python="${UGAS_PYTHON:-}"
if [ -z "$python" ]; then
  for venv in "$spec_repo" "$HOME/dev/ugas"; do
    [ -x "$venv/.venv/bin/python" ] && { python="$venv/.venv/bin/python"; break; }
  done
  python="${python:-python3}"
fi
# Keep the runners from writing __pycache__ into the spec checkout.
export PYTHONDONTWRITEBYTECODE=1

if [ "${UGAS_ROUNDTRIP:-0}" = 1 ]; then
  export UGAS_ROUNDTRIP_CORPUS="${UGAS_ROUNDTRIP_CORPUS:-$out_dir/roundtrip-corpus}"
  export UGAS_ROUNDTRIP_OUT="${UGAS_ROUNDTRIP_OUT:-$out_dir/roundtrip-observed.json}"
  rm -rf "$UGAS_ROUNDTRIP_CORPUS" "$UGAS_ROUNDTRIP_OUT"
  if ! "$python" "$spec_repo/scripts/run_core_conformance.py" --corpus "$spec_root/conformance/core" \
    --genres "$spec_root/genres" --round-trip-corpus "$UGAS_ROUNDTRIP_CORPUS"; then
    echo "Could not write the round-trip corpus" >&2
    exit 2
  fi
  categories="$categories;RoundTrip"
fi

cd "$repo"
# The run's cleanup reverts and removes everything under ci/UnityProject~, so refuse to start over local changes.
if [ -n "$(git status --porcelain --untracked-files=all -- "ci/UnityProject~")" ]; then
  echo "ci/UnityProject~ has local changes; commit or stash them first:" >&2
  git status --short --untracked-files=all -- "ci/UnityProject~" >&2
  exit 3
fi
"$unity" -runTests -batchmode -projectPath "ci/UnityProject~" -testPlatform EditMode \
  -testCategory "$categories" -testResults "$out_dir/editmode.xml" -logFile "$out_dir/unity.log"
unity_status=$?
git checkout -- "ci/UnityProject~" && git clean -fdq "ci/UnityProject~"

grep -o '<test-run[^>]*>' "$out_dir/editmode.xml" 2>/dev/null | grep -o 'total="[0-9]*" passed="[0-9]*" failed="[0-9]*" inconclusive="[0-9]*" skipped="[0-9]*"'
if [ ! -f "$UGAS_OBSERVED_OUT" ]; then
  echo "No observed.json (Unity exit $unity_status); see $out_dir/unity.log" >&2
  exit 2
fi

# Float runtime: 1e-6 relative and absolute unless the caller passes its own tolerance.
tol=(--rel-tol 1e-06 --abs-tol 1e-06)
case " $* " in *" --rel-tol"*|*" --abs-tol"*) tol=() ;; esac

# Check against the corpus that was replayed: the root's, or UGAS_SPEC_DIR.
# A suite's runner may fail only on observation mismatches of the scenarios in its test class's KnownFailures
# (the single source of truth, shared with the Unity tests). The run must also have completed: exit 1 with the
# runner's summary line, whose failure count equals the accepted FAIL lines. A crash, startup error, corpus,
# schema or results error (any other FAIL line) fails the run.
only_known() { # <suite> <KnownFailures .cs> <runner log> <runner exit>
  "$python" - "$@" <<'PY'
import re, sys
suite, cs, log, status = sys.argv[1:5]
known = set()
for path in cs.split(":"):  # the round trip also accepts the plain core run's known failures
    src = open(path, encoding="utf-8").read()
    block = re.search(r"KnownFailures\s*=\s*new[^{]*\{(.*?)\n\s*\};", src, re.S)
    known |= set(re.findall(r'\["([^"]+)"\]\s*=', block.group(1))) if block else set()
if suite == "behaviour":
    summary_re = r"Behavior conformance failed: \d+ of \d+ scenarios passed, (\d+) failure\(s\)$"
    fail_re = r"FAIL (\S+)\.json: step \d+ "
elif suite == "roundtrip":
    summary_re = r"core conformance \(round-trip, results[^)]*\): FAILED .*, (\d+) failure\(s\)$"
    fail_re = r"FAIL (\S+): round trip: expect\[\d+\] "
else:
    summary_re = r"core conformance \(results[^)]*\): FAILED .*, (\d+) failure\(s\)$"
    fail_re = r"FAIL (\S+): expect\[\d+\] "
unexpected, accepted, summary = [], 0, None
for line in open(log, encoding="utf-8"):
    s = re.match(summary_re, line.rstrip())
    if s:
        summary = int(s.group(1))
        continue
    if not line.startswith("FAIL "):
        continue
    m = re.match(fail_re, line)
    if m and m.group(1) in known:
        accepted += 1
    else:
        unexpected.append(line.rstrip())
cls = {"core": "CoreConformanceTests", "roundtrip": "RoundTripConformanceTests", "behaviour": "BehaviorConformanceTests", "engine": "EngineConformanceTests"}[suite]
if unexpected:
    print("%s runner failures outside %s.KnownFailures:" % (suite, cls), file=sys.stderr)
    print("\n".join(unexpected), file=sys.stderr)
    sys.exit(1)
if status != "1" or summary is None or summary != accepted or accepted == 0:
    print("%s runner did not complete (exit %s, summary failures %s, known FAIL lines %d); see the log above"
          % (suite, status, summary, accepted), file=sys.stderr)
    sys.exit(1)
print("%s conformance: only known failures (%s)" % (suite, ", ".join(sorted(known))))
PY
}
tests="$repo/Tests/Editor/Conformance"

core_log="$out_dir/core-runner.log"
"$python" "$spec_repo/scripts/run_core_conformance.py" --corpus "$spec_root/conformance/core" \
  --genres "$spec_root/genres" --results "$UGAS_OBSERVED_OUT" ${tol[@]+"${tol[@]}"} "$@" 2>&1 | tee "$core_log"
runner_status=${PIPESTATUS[0]}
if [ "$runner_status" -ne 0 ]; then
  only_known core "$tests/CoreConformanceTests.cs" "$core_log" "$runner_status"
  runner_status=$?
fi

roundtrip_status=0
if [ "${UGAS_ROUNDTRIP:-0}" = 1 ]; then
  if [ -f "$UGAS_ROUNDTRIP_OUT" ]; then
    roundtrip_log="$out_dir/roundtrip-runner.log"
    "$python" "$spec_repo/scripts/run_core_conformance.py" --corpus "$spec_root/conformance/core" \
      --genres "$spec_root/genres" --results "$UGAS_ROUNDTRIP_OUT" --round-trip ${tol[@]+"${tol[@]}"} "$@" 2>&1 \
      | tee "$roundtrip_log"
    roundtrip_status=${PIPESTATUS[0]}
    if [ "$roundtrip_status" -ne 0 ]; then
      only_known roundtrip "$tests/CoreConformanceTests.cs:$tests/RoundTripConformanceTests.cs" "$roundtrip_log" "$roundtrip_status"
      roundtrip_status=$?
    fi
  else
    echo "No roundtrip-observed.json; see $out_dir/unity.log" >&2
    roundtrip_status=2
  fi
fi

# Behaviour corpus: exact comparison, so no tolerance flags. The runner lists every failing scenario.
if [ -f "$UGAS_BEHAVIOR_OUT" ]; then
  behavior_log="$out_dir/behavior-runner.log"
  "$python" "$spec_repo/scripts/run_behavior_conformance.py" --corpus "$spec_root/conformance/behavior" \
    --results "$UGAS_BEHAVIOR_OUT" 2>&1 | tee "$behavior_log"
  behavior_status=${PIPESTATUS[0]}
  if [ "$behavior_status" -ne 0 ]; then
    only_known behaviour "$tests/Behavior/BehaviorConformanceTests.cs" "$behavior_log" "$behavior_status"
    behavior_status=$?
  fi
else
  echo "No behavior-observed.json; see $out_dir/unity.log" >&2
  behavior_status=2
fi

engine_status=0
if [ -d "$engine_corpus" ]; then
  if [ -f "$UGAS_ENGINE_OUT" ]; then
    engine_log="$out_dir/engine-runner.log"
    "$python" "$engine_spec/scripts/run_core_conformance.py" --corpus "$engine_corpus" \
      --genres "$engine_genres" --results "$UGAS_ENGINE_OUT" ${tol[@]+"${tol[@]}"} "$@" 2>&1 | tee "$engine_log"
    engine_status=${PIPESTATUS[0]}
    if [ "$engine_status" -ne 0 ]; then
      only_known engine "$tests/EngineConformanceTests.cs" "$engine_log" "$engine_status"
      engine_status=$?
    fi
  else
    echo "No engine-observed.json; see $out_dir/unity.log" >&2
    engine_status=2
  fi
fi

eval_status=0
if [ "${UGAS_EVALS:-0}" = 1 ]; then
  if [ -f "$UGAS_EVAL_OUT" ]; then
    "$python" -c 'import json, sys; r = json.load(open(sys.argv[1])); print("engine evals (%s): %d/%d tasks passed" % (r["mode"], r["passed"], r["total"]))' "$UGAS_EVAL_OUT"
  else
    echo "No engine eval report; see $out_dir/unity.log" >&2
    eval_status=2
  fi
fi

# The runner only checks observations; Unity's own assertions (Fixed/Jump, known failures) live in its exit code.
if [ "$unity_status" -ne 0 ]; then
  echo "Unity tests failed (exit $unity_status); see $out_dir/editmode.xml" >&2
  exit 1
fi
[ "$runner_status" -ne 0 ] && exit "$runner_status"
[ "$roundtrip_status" -ne 0 ] && exit "$roundtrip_status"
# Each runner lists every failing scenario, known ones included; only_known lets through only observation
# mismatches of the suite's KnownFailures.
[ "$engine_status" -ne 0 ] && exit "$engine_status"
[ "$eval_status" -ne 0 ] && exit "$eval_status"
exit "$behavior_status"
