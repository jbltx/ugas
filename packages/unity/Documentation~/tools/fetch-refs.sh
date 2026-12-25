#!/usr/bin/env bash
# Downloads the reference inputs DocFX needs to resolve Unity types, into Documentation~/.refs (gitignored).
# No Unity install or license is needed:
#   - UnityEngine.dll / UnityEditor.dll from the Unity3D.SDK NuGet package (reference only, never redistributed).
#   - The Unity Scripting API xref map (community-maintained, https://github.com/NormandErwan/UnityXrefMaps),
#     so Unity types link to docs.unity3d.com.
#   - A docs-only stub assembly (tools/stubs) for the DOTS types the Dots assembly uses (Entities, Burst,
#     Collections, Mathematics). The real package sources need Unity source generators to compile.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
refs="$here/.refs"
mkdir -p "$refs"

sdk_version="2021.1.14.1"
if [ ! -f "$refs/dll/UnityEngine.dll" ]; then
  mkdir -p "$refs/dll"
  curl -fsSL -o "$refs/sdk.nupkg" "https://www.nuget.org/api/v2/package/Unity3D.SDK/$sdk_version"
  unzip -qjo "$refs/sdk.nupkg" 'lib/*.dll' -d "$refs/dll"
  rm "$refs/sdk.nupkg"
fi

if [ ! -f "$refs/dll/Unity.DotsDocStubs.dll" ]; then
  dotnet build "$here/tools/stubs/DocStubs.csproj" -c Release -nologo -v q \
    -p:UnityRefsDir="$refs/dll/" -p:OutDir="$refs/stubs-bin/" -p:BaseIntermediateOutputPath="$refs/stubs-obj/"
  cp "$refs/stubs-bin/Unity.DotsDocStubs.dll" "$refs/dll/"
fi

unity_xref_version="6000.3"
if [ ! -f "$refs/unity-xrefmap.yml" ]; then
  curl -fsSL -o "$refs/unity-xrefmap.yml" "https://normanderwan.github.io/UnityXrefMaps/$unity_xref_version/xrefmap.yml"
fi
echo "refs ready in $refs"
