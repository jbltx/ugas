# Releasing

`@ugas/runtime` is published to npm. `@ugas/viewer` is private: it shares the version but is never published. The two packages are a `fixed` group in [`.changeset/config.json`](.changeset/config.json), so the repo has one version.

## The flow

The source lives in [jbltx/ugas](https://github.com/jbltx/ugas) under `packages/js`, next to the spec. Its workflow is [`js-release.yml`](../../.github/workflows/js-release.yml) at the repo root. It does not use `changesets/action`, because the spec's own Version workflow owns the `changeset-release/main` branch.

1. Every change that affects a package adds a changeset (`pnpm changeset`, see [docs/architecture.md](docs/architecture.md#changes)).
2. Each push to `main` that touches `packages/js` runs `js-release.yml`. While changesets are pending, it runs `pnpm changeset version`, force-pushes the result to `changeset-release/js` and opens or updates the `chore(js): release` PR.
3. Merge that PR. With no changesets left and the `@ugas/runtime` version not on npm yet, the workflow runs `pnpm run release`: `pnpm build:package` builds `@ugas/runtime` and the standalone replay page into `packages/runtime/dist/replay/ugas-replay.html`, then `changeset publish` sends the new version to npm with provenance. A `prepublishOnly` guard stops the publish if that file is missing. The workflow then pushes the `@ugas/runtime@<version>` tag and creates the GitHub release, with the CHANGELOG section as notes and `ugas-replay.html` attached (see [docs/replay.md](docs/replay.md#standalone-page)).
4. npm holds that version as a staged publish: it is not installable yet. Once npm's own checks pass, the package owner approves it with 2FA on the [staged packages page](https://www.npmjs.com/settings/jbltx/staged-packages), and the version goes live.

The git tag and the GitHub release exist as soon as step 3 ends, so they can be ahead of npm for a while.

npm auth is [trusted publishing](https://docs.npmjs.com/trusted-publishers/) (OIDC). No npm token is used.

The workflow pushes and opens the PR with a GitHub App token (`RELEASE_APP_ID`, `RELEASE_APP_PRIVATE_KEY`), the same as the spec's `version.yml`, so CI runs on the `chore(js): release` PR.

Releases up to 0.16.0 were made from [jbltx/ugas-js](https://github.com/jbltx/ugas-js), which is no longer where the source lives.

A prerelease needs `changeset pre enter <tag>` first; see the [Changesets docs](https://github.com/changesets/changesets/blob/main/docs/prereleases.md).

## Checking the package locally

```sh
pnpm install
pnpm --filter @ugas/runtime build     # compiles src/ to packages/runtime/dist/
pnpm --filter @ugas/runtime smoke     # runs the built output: grades G01, validates games/duel
pnpm --filter @ugas/runtime pack:dry  # lists the tarball
```

The workspace `package.json` points `exports` and `bin` at the TypeScript source, for the viewer and the tests. `publishConfig` replaces them with `dist/` when pnpm packs or publishes, and pnpm replaces `catalog:` with the real versions. Check with `pnpm pack` and read the `package.json` in the tarball.

## One-time setup (owner)

1. The `RELEASE_APP_ID` and `RELEASE_APP_PRIVATE_KEY` secrets of `jbltx/ugas` are already set for the spec's release.
2. On npmjs.com, add a trusted publisher for `@ugas/runtime` (GitHub Actions). npm accepts it before the package exists, so no manual first publish is needed. The `@ugas` scope must already be yours (it is, from `@ugas/spec`).
   - Organization or user: `jbltx`
   - Repository: `ugas`
   - Workflow filename: `js-release.yml`
   - Environment: leave empty
   - Allowed actions: `npm publish`. Leave `npm dist-tag` unchecked. "Staged publishing only" does not fit this flow: the workflow publishes directly.

   npm asks for a first publish within about two days to validate the configuration. Merge the `chore(js): release` PR inside that window, or create the trusted publisher again later.
3. Once the package exists, open its settings and set **Publishing access** to **Require two-factor authentication and disallow tokens**. Trusted publishing still works with it.
