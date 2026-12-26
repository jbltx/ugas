---
"ugas-benchmark": minor
---

The results site is also a library, `src/site/index.ts`, so the website shows the report inside its own pages.

- `buildReport` builds the site as `pnpm bench:site` does and returns the report; `loadReport` returns it and writes nothing. Both apply the same publishing gate and refusals.
- The report holds each leaderboard value as text beside its raw number, the configuration split into model, agent and cap, and the words of the page. The question and its paragraph name repair only when a published run is a repair run.
- Pages are set in a `Layout` the caller gives. The default is the standalone site's own frame.
- `leaderboardFragment` gives the leaderboard as HTML, full or compact.
- The style sheet is in two parts: the content rules, all nested in `.bench`, and the standalone site's colours and frame. A host page gets the first part alone and sets the colours from its own themes.
