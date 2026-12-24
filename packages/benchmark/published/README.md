# Published records

The records chosen for the public results page. Copy each chosen run from a local `results/` batch, keeping the layout `<batch>/<task>/<n>/`: its `record.json`, its `ugas/` folder and its `timeline.json` when it has one, and nothing else. Never a transcript: `timeline.json` is the bounded, path-free account of the run made from it (see the README, Run timeline).

On every push to `main`, CI rebuilds the page with `pnpm bench:site --results published --allow-empty` and deploys it to the `gh-pages` branch. The site builder's own publishing gate decides what can be shown: if any record is refused, the workflow fails and nothing is deployed.

While this folder holds no record, the same build writes a site that says no result is published yet. Enabling GitHub Pages, with the `gh-pages` branch as source, is a one-time repository setting.

This file is skipped by the builder (it names it as "not a batch directory").
