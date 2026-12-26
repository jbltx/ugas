#!/usr/bin/env bash
#
# Build the docs landing page from the template.
#
# Renders docs-site/index.html with the latest version and a dynamically
# generated version table.  Versions are tracked in docs/versions.json
# (created automatically on first run by scanning existing v*/ directories).
# Each version's status comes from the version itself (a pre-release part means
# "pre-release", otherwise "stable"); `latest` is the newest stable release, or
# the newest pre-release while there is no stable one.
#
# Usage:
#   ./scripts/build-landing-page.sh <version> <date> <docs-dir> <source-dir>
#
# - <version>: version WITHOUT leading v  (e.g. 1.0.0-draft.4)
# - <date>:    publish date YYYY-MM-DD
# - <docs-dir>:   checked-out docs branch
# - <source-dir>: checked-out source (contains docs-site/index.html)
#
# The website is built in a staging copy of the docs checkout and synced back
# only when the whole build succeeds. If it fails, the docs checkout keeps its
# current landing page (versions.json is still updated) and the script exits
# with status 2, so the caller can publish the spec pages and fail afterwards.
#
set -euo pipefail

VERSION="${1:?Usage: $0 <version> <date> <docs-dir> <source-dir>}"
DATE="${2:?Usage: $0 <version> <date> <docs-dir> <source-dir>}"
DOCS_DIR="${3:?Usage: $0 <version> <date> <docs-dir> <source-dir>}"
SOURCE_DIR="${4:?Usage: $0 <version> <date> <docs-dir> <source-dir>}"

TEMPLATE="${SOURCE_DIR}/docs-site/index.html"
VERSIONS_FILE="${DOCS_DIR}/versions.json"
OUTPUT="${DOCS_DIR}/index.html"

if [ ! -f "$TEMPLATE" ]; then
  echo "Template not found: ${TEMPLATE}" >&2
  exit 1
fi

# The version ends up in file names, HTML and a sed expression.
VERSION_RE='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$'
if ! [[ "$VERSION" =~ $VERSION_RE ]]; then
  echo "Not a version (expected e.g. 1.0.0 or 1.0.0-draft.4, no leading v): ${VERSION}" >&2
  exit 1
fi

CHANGELOG_URL="https://github.com/jbltx/ugas/blob/main/CHANGELOG.md"

# ---------------------------------------------------------------------------
# 1. Regenerate versions.json (Appendix D shape) from the published v*/ dirs.
#    Deterministic: the version directories are the source of truth. Known
#    publish dates are preserved from any prior versions.json (array or object).
# ---------------------------------------------------------------------------
# Build a version -> date lookup from the existing file, tolerating either the
# legacy array shape or the new {versions:[...]} object shape.
DATE_LOOKUP="{}"
if [ -f "$VERSIONS_FILE" ]; then
  DATE_LOOKUP=$(jq '
    (if type=="array" then . else .versions end)
    | map({ (.version): (.released // .date // "—") }) | add // {}
  ' "$VERSIONS_FILE" 2>/dev/null || echo "{}")
fi

# Semantic-version order, newest first. `sort -V` alone ranks a pre-release above
# its own release (v1.0.0-draft.11 > v1.0.0); `~` sorts before everything in
# version sort, so swapping the pre-release hyphen for it restores the order.
VERSIONS=$(
  {
    for dir in "${DOCS_DIR}"/v[0-9]*/; do
      [ -d "$dir" ] && basename "$dir"
    done
    # The version being published, even if its directory is not there yet.
    echo "v${VERSION}"
  } | sort -u | sed 's/-/~/' | sort -Vr | sed 's/~/-/'
)

# A version with a pre-release part (1.0.0-draft.4, 1.0.0-rc.1) is a pre-release;
# anything else is a stable release.
status_of() {
  case "${1%%+*}" in
    *-*) echo "pre-release" ;;
    *)   echo "stable" ;;
  esac
}

ENTRIES="[]"
for ver in $VERSIONS; do
  if [ "$ver" = "v${VERSION}" ]; then
    released="$DATE"
  else
    released=$(echo "$DATE_LOOKUP" | jq -r --arg v "$ver" '.[$v] // "—"')
  fi
  ENTRIES=$(echo "$ENTRIES" | jq \
    --arg v "$ver" --arg r "$released" --arg s "$(status_of "$ver")" --arg c "$CHANGELOG_URL" \
    '. + [{"version": $v, "status": $s, "released": $r, "changelog": $c}]')
done

# `latest` is the newest stable release; while only pre-releases exist, the
# newest of those. It is not "whatever was published last": republishing an
# older version must not move it.
LATEST=$(echo "$ENTRIES" | jq -r '(map(select(.status == "stable")) + .)[0].version')
jq -n --arg latest "$LATEST" --argjson versions "$ENTRIES" \
  '{latest: $latest, versions: $versions}' > "$VERSIONS_FILE"

# ---------------------------------------------------------------------------
# 2. Generate version-table rows HTML from the regenerated manifest
# ---------------------------------------------------------------------------
ROWS_FILE=$(mktemp)
STAGE=$(mktemp -d)
trap 'rm -rf "$ROWS_FILE" "$STAGE"' EXIT
while IFS= read -r entry; do
  ver=$(echo "$entry" | jq -r '.version')
  date_val=$(echo "$entry" | jq -r '.released')
  status=$(echo "$entry" | jq -r '.status')
  badge="badge"
  if [ "$status" = "pre-release" ]; then
    badge="badge pre"
  fi

  if [ "$ver" = "$LATEST" ]; then
    ver_cell="<span class=\"latest\">${ver}</span> ← latest"
  else
    ver_cell="${ver}"
  fi
  cat >> "$ROWS_FILE" <<ROWEOF
      <div class="vrow">
        <span class="ver">${ver_cell}</span>
        <span class="hide-sm" style="color:var(--ink-faint)">${date_val}</span>
        <span class="${badge}">${status}</span>
        <a class="open" href="${ver}/index.html">spec · schemas →</a>
      </div>
ROWEOF
done < <(jq -c '.versions[]' "$VERSIONS_FILE")

# ---------------------------------------------------------------------------
# 3. Render template and build the website in a staging copy of the site-owned
#    files (everything but .git and the versioned spec trees).
# ---------------------------------------------------------------------------
SYNC_EXCLUDES=(--exclude=/.git --exclude='/v[0-9]*/')
rsync -a "${SYNC_EXCLUDES[@]}" "${DOCS_DIR}/" "${STAGE}/"

# Every "latest" link on the page follows versions.json, not this run's version.
sed "s/%%LATEST_VERSION%%/${LATEST}/g" "$TEMPLATE" \
  | awk -v rfile="$ROWS_FILE" '
      /<!-- VERSION_ROWS -->/ { while ((getline line < rfile) > 0) print line; next }
      { print }
    ' > "${STAGE}/index.html"

build_site() {
  if [ ! -d "${SOURCE_DIR}/docs-site/node_modules" ]; then
    npm ci --prefix "${SOURCE_DIR}/docs-site" --ignore-scripts --no-audit --no-fund || return 1
  fi
  node "${SOURCE_DIR}/docs-site/build.mjs" "$STAGE"
}

if ! build_site; then
  echo "::error::Website build failed; the docs checkout keeps its current landing page (versions.json was updated)." >&2
  exit 2
fi

# --delete removes the routes build.mjs retired; excluded paths are never deleted.
rsync -a --delete "${SYNC_EXCLUDES[@]}" "${STAGE}/" "${DOCS_DIR}/"

echo "Built landing page: ${OUTPUT} (latest: ${LATEST})"
