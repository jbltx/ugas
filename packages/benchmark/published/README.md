# Published results

Published batches are not committed here. Each one is an archive `<batch>.tar.gz`, made with `pnpm bench publish` and stored as an asset of the GitHub release `benchmark/results` (see the README, Publishing the results page):

```sh
pnpm bench publish results/<batch> --out /tmp/publish
gh release upload benchmark/results /tmp/publish/<batch>.tar.gz
gh workflow run deploy-site.yml --ref main
```

Uploading an archive does not redeploy by itself: run the deploy workflow as above. To replace a batch, upload with `--clobber`; never delete assets first, since a release with no archive fails the deploy and leaves the live site unchanged. To unpublish everything, delete the release: the deploy then writes the page that says no result is published yet.

This folder stays because the website build reads it: the deploy downloads every archive of the release into it, then the site builder reads each `<batch>.tar.gz` here, with its publishing gate. If any record is refused, the workflow fails and nothing is deployed. With no archive here (a docs pull request, a local preview, or no release yet) the same build writes a site that says no result is published yet.

To preview locally, drop archives here (they are git-ignored) and run the docs-site build.

This file is skipped by the builder (it names it as "not a batch directory").
