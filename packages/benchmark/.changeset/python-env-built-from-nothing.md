---
"ugas-benchmark": patch
---

`pnpm bench:python-env` trusts only an environment it built from nothing: an existing directory is verified and never repaired, `--rebuild` removes it only when its marker proves the command made it, and the digest is written once, at the end of the build, over file contents and the `.pth` list. The check also requires that locked packages, modules and `sys.path` entries resolve inside the environment and that system site packages are off.
