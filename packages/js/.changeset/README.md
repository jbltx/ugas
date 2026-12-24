# Changesets

Every change that affects a package adds a changeset here: run `pnpm changeset`, or write the file by hand.

A changeset names the packages it touches with a bump each, then says what changed for someone using the package. Start the text with `[Added]`, `[Changed]` or `[Fixed]`.

`pnpm run version` turns the pending changesets into version bumps and changelog entries. Both packages are private, so nothing is published.
