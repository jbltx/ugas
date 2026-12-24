# Releasing

All work lands on `main`; there is no `develop` branch. Each push to `main` runs
[`version.yml`](.github/workflows/version.yml), which opens or updates the changesets Release
PR (`chore: release`) against `main`. To cut a release, merge that PR, then publish a GitHub
release from `main` whose tag is the new version (e.g. `1.0.0-draft.8`). The release can wait;
publish it whenever you want the docs and the npm package out. Publishing the release runs two
workflows:

- [`publish-docs.yml`](.github/workflows/publish-docs.yml) builds the version tree for
  ugas.jbltx.com and opens the docs PR.
- [`publish-npm.yml`](.github/workflows/publish-npm.yml) builds [`packages/spec`](packages/spec)
  from the same sources and publishes it on npm at that version. A prerelease version
  (anything with a `-`, like every draft) goes out under the `next` dist-tag; a final version
  under `latest`. It authenticates with npm trusted publishing (OIDC), so there is no npm
  token secret, and npm attaches a provenance statement.

Both run only for a spec version tag, one with no `@` and no `/`: a release of another package in
this repository (such as `@ugas/runtime@0.17.0` or `unity/v0.3.0`) starts neither.

A version is live on npm as soon as the release is published; there is no approval step. A bad
version can be deprecated (`npm deprecate @ugas/spec@<version> "<reason>"`) but not reliably
removed, so publishing the release is the gate. The trusted publisher does not allow
`npm dist-tag`, so any later dist-tag change, such as pointing `latest` elsewhere, is done by
hand: `npm dist-tag add @ugas/spec@<version> <tag>`.

If a release's publish fails, fix the cause and re-run the workflow run. It skips a version
that is already on npm.

The npm version is not stored anywhere new: the build reads the root `package.json`
version, and the workflow fails if the release tag disagrees with it.

## Building the package locally

Needs Node 20.10+, Python 3 with PyYAML, `asciidoctor` and `pandoc`.

```sh
cd packages/spec
npm ci
npm run build       # assembles packages/spec/build/, the directory that gets published
npm test
npm run pack:dry    # lists the tarball
```

## One-time npm setup (owner)

Trusted publishing is configured per package on npmjs.com, and npm only lets you do that
once the package exists. So the first version has to be published by hand:

1. Sign in to npmjs.com (2FA on) and create the npm organization `ugas` (free, public
   packages only). The scope `@ugas` has to belong to you before `@ugas/spec` can be
   published.
2. Build locally as above, then publish from the build directory:
   `cd packages/spec/build && npm publish --access public --tag next --provenance=false`.
   (No provenance on this one; it can only be generated in CI.)
3. On npmjs.com, open the package, then **Settings → Trusted publishing → GitHub Actions**
   and enter:
   - Organization or user: `jbltx`
   - Repository: `ugas`
   - Workflow filename: `publish-npm.yml`
   - Environment: leave empty
   - Allowed actions: tick `npm publish`; leave `npm dist-tag` unticked.

   A new trusted publisher expires if no publish uses it within about two days, and the
   publish then fails with `E401 Unable to authenticate`. Publish a release soon after, or delete the
   expired one and create it again before re-running the workflow.

4. In the same settings, set **Publishing access** to **Require two-factor authentication
   and disallow tokens**. The workflow keeps working: npm documents that this setting only
   blocks traditional tokens, and trusted publishers authenticate with OIDC
   ([trusted publishers](https://docs.npmjs.com/trusted-publishers/)).
