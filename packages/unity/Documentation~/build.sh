#!/usr/bin/env bash
# Builds the documentation site into Documentation~/_site. Needs the .NET 10 SDK and Node 20+.
#   ./Documentation~/build.sh           build
#   ./Documentation~/build.sh --serve   build, then serve on http://localhost:8080
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
dotnet tool restore >/dev/null
./tools/fetch-refs.sh
rm -rf api obj/api-md _site
dotnet docfx metadata docfx.json
dotnet docfx build docfx.json
node tools/make-agent-docs.mjs
if [ "${1:-}" = "--serve" ]; then
  dotnet docfx serve _site
fi
