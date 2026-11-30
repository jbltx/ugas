---
'ugas': patch
---

[Fixed] `scripts/build-landing-page.sh` derives each version's status from the version (`stable`, or `pre-release` when it has a pre-release part) instead of labelling every version `pre-release`, and orders versions semantically, so `v1.0.0` ranks above `v1.0.0-draft.11`. `latest` in `versions.json`, the row marked latest and every "latest" link on the page are the newest stable release (the newest pre-release while there is none), not the version of the run that built the page: republishing an older version no longer moves them. The script rejects a version argument that is not a version.
