# Universal Gameplay Ability System (UGAS)

> An open, executable specification for gameplay mechanics that humans and AI agents can author, test, and run across game engines.

## What UGAS is

UGAS writes gameplay as data: attributes, tags, effects, abilities and controllers, in YAML or JSON.
JSON Schemas validate that data.
Conformance corpora say what a runtime must do with it, as executable scenarios with expected observations.
So the same files can be checked without an engine, then run in one.

A burn effect and the ability that applies it:

```yaml
$schema: https://ugas.jbltx.com/v<version>/schemas/gameplay_effect.json
name: GE_Burn             # 5 damage every 1 for 4: ticks at t = 1, 2, 3, 4
duration: 4
period: 1
grantedTags: [State.Debuff.Burning]
modifiers: [{ attribute: Health, operation: Add, magnitude: -5 }]
---
$schema: https://ugas.jbltx.com/v<version>/schemas/gameplay_ability.json
name: GA_Fireball
target: Hostile           # a named target on another side is refused
maxRange: 20              # a named target farther than 20 is refused
effects:
  - { effect: GE_Burn, target: Target }
```

An attribute set with `Health`, a tag registry and a controller complete the set; the
[`ugas-schema-author` skill](.claude/skills/ugas-schema-author/SKILL.md) has the full worked example.

## What is in this repository

| Path | What it is | Published as |
| --- | --- | --- |
| [SPEC.adoc](SPEC.adoc), [spec/](spec/), [schemas/](schemas/), [genres/](genres/README.md) | The specification, its JSON Schemas and the genre packs | The docs site [ugas.jbltx.com](https://ugas.jbltx.com) |
| [conformance/](conformance/) | Conformance corpora: [core](conformance/core/README.md), [engine](conformance/engine/README.md), [behavior](conformance/behavior/README.md), [normalization](conformance/normalization/README.md), and [valid](conformance/valid/) and [invalid](conformance/invalid/) schema fixtures | The docs site and `@ugas/spec` |
| [packages/spec](packages/spec/README.md) | The spec, schemas, corpora, genre packs and skills as one package, with TypeScript types and a reference checker | [`@ugas/spec`](https://www.npmjs.com/package/@ugas/spec) on npm |
| [packages/js](packages/js/README.md) | A headless TypeScript runtime and a three.js viewer | [`@ugas/runtime`](https://www.npmjs.com/package/@ugas/runtime) on npm; the viewer is not published |
| [packages/unity](packages/unity/README.md) | A Unity runtime driven by ScriptableObjects | UPM by git URL: `https://github.com/jbltx/ugas.git?path=packages/unity` |
| [packages/benchmark](packages/benchmark/) | A benchmark of coding agents that build gameplay with UGAS | Not published |
| [docs-site/](docs-site/README.md) | Interactive website, RPG Journey and agent guides | Built alongside the versioned spec at [ugas.jbltx.com](https://ugas.jbltx.com) |
| [.claude/skills/](.claude/skills/) | Authoring skills: `ugas-schema-author`, `gameplay-creator-assistant` and `ugas-harness` | Shipped in `@ugas/spec` |

Both runtimes run the same conformance corpora.

## Start here

### Write gameplay data

Use the [authoring skills](.claude/skills/) with an agent, or write the files by hand.
Check a folder of files with the skill's validator:

```sh
python3 .claude/skills/ugas-schema-author/scripts/validate_dir.py <directory>
```

### Run it in TypeScript

```sh
npm install @ugas/runtime
```

Needs Node 24 or newer. See [packages/js/README.md](packages/js/README.md) for grading, playtests and the viewer.

### Run it in Unity

In Unity 6000.3 or newer, **Package Manager > + > Add package from git URL**:
`https://github.com/jbltx/ugas.git?path=packages/unity`.
See [packages/unity/README.md](packages/unity/README.md).

### Implement a runtime for another engine

Read [SPEC.adoc](SPEC.adoc), then run the corpora: start with [core](conformance/core/README.md),
then [engine](conformance/engine/README.md) and [behavior](conformance/behavior/README.md).
[docs/CONSUMING.md](docs/CONSUMING.md) explains how to vendor the schemas, sections and corpora.

### Measure agents

See [packages/benchmark/README.md](packages/benchmark/README.md).

## Documentation

- [ugas.jbltx.com](https://ugas.jbltx.com): the published spec, schemas and genre packs, by version.
- [SPEC.adoc](SPEC.adoc): the specification. [Case studies](spec/part-5-reference-implementation/16-case-studies.adoc) cover a platformer, a racing game, an ARPG and a puzzle game.
- [genres/](genres/README.md): genre packs with extra specs and ready-to-use templates.
- [docs/CONSUMING.md](docs/CONSUMING.md): manifests, the pre-chunked spec, the offline schema bundle and vendoring.
- Spec diagrams are Mermaid blocks, rendered by [docinfo.html](docinfo.html).

## Versions and releases

- The spec is versioned `1.0.0-draft.N`, with tags like `1.0.0-draft.37`; `@ugas/spec` has the same version. See [RELEASING.md](RELEASING.md).
- The TypeScript runtime has its own versions, with tags `@ugas/runtime@x.y.z`. See [packages/js/RELEASING.md](packages/js/RELEASING.md).
- The Unity package is installed from the git URL.

## Citation

```bibtex
@techreport{bonfill_ugas_2026,
  author = {Mickael Bonfill},
  title = {Universal Gameplay Ability System Specification},
  version = {1.0.0-draft.39},
  year = {2026},
  month = {February},
  url = {https://github.com/jbltx/ugas}
}
```

## Trademarks

UGAS is an independent project. It is not affiliated with, sponsored by, or endorsed by any
company or product named in this repository. Unreal Engine, Unity, Godot, Genie, and the game
titles cited as genre examples are trademarks or registered trademarks of their respective
owners. They are named only to describe engine targets and to point at well-known gameplay
patterns.

## License

MIT

## Author

Mickael Bonfill ([@jbltx](https://github.com/jbltx))
