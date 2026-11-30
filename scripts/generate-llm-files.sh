#!/usr/bin/env bash
#
# Generate SPEC.md and llms-full.txt from SPEC.adoc.
#
# Prerequisites: asciidoctor, pandoc
#
# Usage:
#   ./scripts/generate-llm-files.sh <source-dir> <output-dir> <version>
#
set -euo pipefail

SOURCE_DIR="${1:?Usage: $0 <source-dir> <output-dir> <version>}"
OUTPUT_DIR="${2:?Usage: $0 <source-dir> <output-dir> <version>}"
VERSION="${3:?Usage: $0 <source-dir> <output-dir> <version>}"

mkdir -p "${OUTPUT_DIR}"

# AsciiDoc → DocBook XML (resolves all include:: directives)
asciidoctor \
  -b docbook \
  -a revnumber="${VERSION#v}" \
  -a ugas-version="${VERSION}" \
  -a stem=latexmath \
  "${SOURCE_DIR}/SPEC.adoc" \
  -o "${OUTPUT_DIR}/SPEC.xml"

# DocBook XML → GitHub Flavored Markdown
# --wrap=none prevents breaking inline math expressions
pandoc \
  -f docbook \
  -t gfm \
  --wrap=none \
  "${OUTPUT_DIR}/SPEC.xml" \
  -o "${OUTPUT_DIR}/SPEC.md"

rm -f "${OUTPUT_DIR}/SPEC.xml"

# Build llms-full.txt: spec + schemas + examples
cp "${OUTPUT_DIR}/SPEC.md" "${OUTPUT_DIR}/llms-full.txt"

cat >> "${OUTPUT_DIR}/llms-full.txt" <<'HEADER'

---

# Schema Definitions

The following YAML schemas define the data format for each UGAS entity type.

HEADER

for schema_file in "${SOURCE_DIR}"/schemas/*.yaml; do
  filename="$(basename "${schema_file}")"
  pretty_name="$(echo "${filename%.yaml}" | tr '_' ' ' | awk '{for(i=1;i<=NF;i++) $i=toupper(substr($i,1,1)) substr($i,2)}1')"
  printf '\n## %s Schema\n\n```yaml\n' "${pretty_name}" >> "${OUTPUT_DIR}/llms-full.txt"
  cat "${schema_file}" >> "${OUTPUT_DIR}/llms-full.txt"
  printf '```\n' >> "${OUTPUT_DIR}/llms-full.txt"
done

cat >> "${OUTPUT_DIR}/llms-full.txt" <<'HEADER'

---

# Schema Examples

The following YAML files are concrete examples of UGAS entity definitions.

HEADER

for example_file in "${SOURCE_DIR}"/schemas/examples/*.yaml; do
  filename="$(basename "${example_file}")"
  pretty_name="$(echo "${filename%.yaml}" | tr '_' ' ' | awk '{for(i=1;i<=NF;i++) $i=toupper(substr($i,1,1)) substr($i,2)}1')"
  printf '\n## Example: %s\n\n```yaml\n' "${pretty_name}" >> "${OUTPUT_DIR}/llms-full.txt"
  cat "${example_file}" >> "${OUTPUT_DIR}/llms-full.txt"
  printf '```\n' >> "${OUTPUT_DIR}/llms-full.txt"
done

# Genre entities may be authored as .yaml, .yml or .json; all three are schema-bearing
# entities and all three are listed by the genre manifest.
genre_entities() {
  find "$1" -maxdepth 1 -type f \( -name '*.yaml' -o -name '*.yml' -o -name '*.json' \) | LC_ALL=C sort
}

if [ -n "$(for d in "${SOURCE_DIR}"/genres/[!_]*/entities; do [ -d "$d" ] && genre_entities "$d"; done)" ]; then
  cat >> "${OUTPUT_DIR}/llms-full.txt" <<'HEADER'

---

# Genre Pack Templates

The following files are schema-conformant template entities from the genre packs. Copy a pack's entities as a starting point for a new game in that genre.

HEADER

  for genre_dir in "${SOURCE_DIR}"/genres/*/; do
    genre="$(basename "${genre_dir}")"
    case "${genre}" in _*) continue ;; esac
    [ -d "${genre_dir}entities" ] || continue
    [ -n "$(genre_entities "${genre_dir}entities")" ] || continue
    printf '\n## Genre Pack: %s\n' "${genre}" >> "${OUTPUT_DIR}/llms-full.txt"
    genre_entities "${genre_dir}entities" | while IFS= read -r entity_file; do
      filename="$(basename "${entity_file}")"
      case "${filename}" in *.json) fence=json ;; *) fence=yaml ;; esac
      pretty_name="$(echo "${filename%.*}" | tr '_' ' ' | awk '{for(i=1;i<=NF;i++) $i=toupper(substr($i,1,1)) substr($i,2)}1')"
      printf '\n### %s\n\n```%s\n' "${pretty_name}" "${fence}" >> "${OUTPUT_DIR}/llms-full.txt"
      cat "${entity_file}" >> "${OUTPUT_DIR}/llms-full.txt"
      printf '```\n' >> "${OUTPUT_DIR}/llms-full.txt"
    done
  done
fi

echo "Generated: ${OUTPUT_DIR}/SPEC.md"
echo "Generated: ${OUTPUT_DIR}/llms-full.txt"
