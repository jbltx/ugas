---
'ugas': patch
---

[Fixed] A manual run of `publish-docs.yml` now builds the requested version from its release tag. It used to build whatever ref the run was dispatched on and label the result with the typed version, so republishing an older version shipped current sources under the old name. The run fails when no tag exists for the version or when the tag's `package.json` disagrees with it. The `version` input reaches the shell through an environment variable and must match a version pattern before anything uses it; it was interpolated into the script text. The landing page and `versions.json`, which every version shares, are built with the workflow's own scripts rather than the tag's.
