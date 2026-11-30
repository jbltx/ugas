import { genreIndex, manifest } from './generated/data.js';

/** One template entity of a genre pack. */
export interface GenreEntity {
  /** The entity's `Name` (or the file stem when it has none). */
  id: string;
  /** Short entity type from its `$schema`: `attribute`, `effect`, `ability`, `input_action`, ... */
  type: string | null;
  /** Path inside this package, e.g. `genres/rpg/entities/attribute_set.yaml`. */
  path: string;
}

/** One genre pack, as listed by `genres/index.json`. */
export interface GenrePack {
  id: string;
  title: string;
  scope: string | null;
  signatureMechanic: string | null;
  /** Path of the pack's spec inside this package, e.g. `genres/rpg/spec.adoc`. */
  specPath: string;
  entities: GenreEntity[];
}

const prefix = `v${manifest.version}/`;
const local = (path: string): string => (path.startsWith(prefix) ? path.slice(prefix.length) : path);

/**
 * Every genre pack with its template entities, from `genres/index.json`, with
 * package-relative paths. The file itself keeps the published site's paths
 * (`v<version>/genres/...`), which name no directory in this package; these resolve
 * with `fileUrl()` and through the `@ugas/spec/genres/*` subpath export.
 */
export function genres(): GenrePack[] {
  return genreIndex.packs.map((pack) => ({
    ...pack,
    specPath: local(pack.specPath),
    entities: pack.entities.map((entity) => ({ ...entity, path: local(entity.path) })),
  }));
}
