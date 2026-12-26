#!/usr/bin/env bash
#
# Assemble the published website from the docs archives of the spec releases.
#
# Each spec release carries one asset, ugas-docs-v<version>.tar.gz, holding the
# folder v<version>/ and, at its root, that version's llms.txt and llms-full.txt.
# This script extracts every archive into <out-dir>, writes versions.json, copies
# the latest version's llms.txt and llms-full.txt to the root, then builds the
# website (docs-site/build.mjs) into the same folder.
#
# A version with a pre-release part (1.0.0-draft.4) is a pre-release, anything
# else is stable. `latest` is the newest stable release, or the newest
# pre-release while there is no stable one.
#
# Usage:
#   ./scripts/assemble-site.sh <archives-dir> <dates-file> <out-dir> [source-dir]
#
# - <archives-dir>: folder of ugas-docs-v<version>.tar.gz files, one per version
# - <dates-file>:   one "<version> <YYYY-MM-DD>" line per release (no leading v);
#                   a version missing from it shows "—"
# - <out-dir>:      output folder, created; must be empty or absent
# - <source-dir>:   repository checkout holding docs-site/ (default: this repo)
#
set -euo pipefail

USAGE="Usage: $0 <archives-dir> <dates-file> <out-dir> [source-dir]"
ARCHIVES_DIR="${1:?${USAGE}}"
DATES_FILE="${2:?${USAGE}}"
OUT_DIR="${3:?${USAGE}}"
SOURCE_DIR="${4:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"

TEMPLATE="${SOURCE_DIR}/docs-site/index.html"
CHANGELOG_URL="https://github.com/jbltx/ugas/blob/main/CHANGELOG.md"
VERSION_RE='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$'

if [ ! -f "$TEMPLATE" ]; then
  echo "Template not found: ${TEMPLATE}" >&2
  exit 1
fi
if [ ! -f "$DATES_FILE" ]; then
  echo "Dates file not found: ${DATES_FILE}" >&2
  exit 1
fi
mkdir -p "$OUT_DIR"
if [ -n "$(ls -A "$OUT_DIR")" ]; then
  echo "Output folder is not empty: ${OUT_DIR}" >&2
  exit 1
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# ---------------------------------------------------------------------------
# 1. Versions, newest first. `sort -V` alone ranks a pre-release above its own
#    release; `~` sorts before everything, so it stands in for the hyphen.
# ---------------------------------------------------------------------------
: > "${WORK}/versions"
for archive in "${ARCHIVES_DIR}"/ugas-docs-v*.tar.gz; do
  [ -f "$archive" ] || continue
  name=$(basename "$archive" .tar.gz)
  ver="${name#ugas-docs-v}"
  if ! [[ "$ver" =~ $VERSION_RE ]]; then
    echo "Not a version archive name: $(basename "$archive")" >&2
    exit 1
  fi
  echo "$ver" >> "${WORK}/versions"
done
if [ ! -s "${WORK}/versions" ]; then
  echo "No ugas-docs-v*.tar.gz archive in ${ARCHIVES_DIR}" >&2
  exit 1
fi
VERSIONS=$(sed 's/-/~/' "${WORK}/versions" | sort -Vr | sed 's/~/-/')

status_of() {
  case "${1%%+*}" in
    *-*) echo "pre-release" ;;
    *)   echo "stable" ;;
  esac
}

LATEST=""
for ver in $VERSIONS; do
  if [ "$(status_of "$ver")" = "stable" ]; then LATEST="v${ver}"; break; fi
done
[ -n "$LATEST" ] || LATEST="v$(echo "$VERSIONS" | head -n 1)"

# ---------------------------------------------------------------------------
# 2. Check and extract each archive. Only regular files and folders under
#    v<version>/, plus llms.txt and llms-full.txt at the root, are accepted.
# ---------------------------------------------------------------------------
for ver in $VERSIONS; do
  archive="${ARCHIVES_DIR}/ugas-docs-v${ver}.tar.gz"
  dir="v${ver}"
  # Types first: a link could write outside the version folder.
  bad_type=$(tar -tvzf "$archive" | awk 'substr($1, 1, 1) != "-" && substr($1, 1, 1) != "d"' | head -n 1)
  if [ -n "$bad_type" ]; then
    echo "Refusing $(basename "$archive"): entry is not a file or folder: ${bad_type}" >&2
    exit 1
  fi
  while IFS= read -r entry; do
    case "$entry" in
      llms.txt|llms-full.txt|"${dir}"|"${dir}/") continue ;;
    esac
    case "$entry" in
      "${dir}/"*) ;;
      *) echo "Refusing $(basename "$archive"): entry outside ${dir}/: ${entry}" >&2; exit 1 ;;
    esac
    case "/${entry}/" in
      */../*|*/./*) echo "Refusing $(basename "$archive"): entry with a . or .. part: ${entry}" >&2; exit 1 ;;
    esac
  done < <(tar -tzf "$archive")

  mkdir "${WORK}/${dir}"
  tar -xzf "$archive" -C "${WORK}/${dir}" --no-same-owner
  if [ ! -d "${WORK}/${dir}/${dir}" ]; then
    echo "$(basename "$archive") has no ${dir}/ folder" >&2
    exit 1
  fi
  mv "${WORK}/${dir}/${dir}" "${OUT_DIR}/${dir}"
  if [ "$dir" = "$LATEST" ]; then
    for f in llms.txt llms-full.txt; do
      if [ ! -f "${WORK}/${dir}/${f}" ]; then
        echo "The latest version's archive $(basename "$archive") has no ${f}" >&2
        exit 1
      fi
      mv "${WORK}/${dir}/${f}" "${OUT_DIR}/${f}"
    done
  fi
  rm -rf "${WORK:?}/${dir}"
done

# ---------------------------------------------------------------------------
# 3. versions.json (Appendix D shape), dates from the dates file.
# ---------------------------------------------------------------------------
ENTRIES="[]"
for ver in $VERSIONS; do
  released=$(awk -v v="$ver" '$1 == v { print $2; exit }' "$DATES_FILE")
  ENTRIES=$(echo "$ENTRIES" | jq \
    --arg v "v${ver}" --arg r "${released:-—}" --arg s "$(status_of "$ver")" --arg c "$CHANGELOG_URL" \
    '. + [{"version": $v, "status": $s, "released": $r, "changelog": $c}]')
done
VERSIONS_FILE="${OUT_DIR}/versions.json"
jq -n --arg latest "$LATEST" --argjson versions "$ENTRIES" \
  '{latest: $latest, versions: $versions}' > "$VERSIONS_FILE"

# ---------------------------------------------------------------------------
# 4. Render the template with the version rows, then build the website.
# ---------------------------------------------------------------------------
ROWS_FILE="${WORK}/rows.html"
: > "$ROWS_FILE"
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

sed "s/%%LATEST_VERSION%%/${LATEST}/g" "$TEMPLATE" \
  | awk -v rfile="$ROWS_FILE" '
      /<!-- VERSION_ROWS -->/ { while ((getline line < rfile) > 0) print line; next }
      { print }
    ' > "${OUT_DIR}/index.html"

if [ ! -d "${SOURCE_DIR}/docs-site/node_modules" ]; then
  npm ci --prefix "${SOURCE_DIR}/docs-site" --ignore-scripts --no-audit --no-fund
fi
node "${SOURCE_DIR}/docs-site/build.mjs" "$OUT_DIR"

echo "Assembled site: ${OUT_DIR} (latest: ${LATEST})"
