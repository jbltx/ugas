import { parseAllDocuments } from 'yaml';
import { kindType } from './errors.ts';
import { checkReferences, referenceNotes, schemaType } from '@ugas/spec/references';
import { bareVersion, compareVersions, multiplyFactorSince } from '@ugas/spec/format';
import spec from '@ugas/spec/package.json' with { type: 'json' };
import { validateEntity } from './validate.ts';
import { formatSpelling, longForm } from './long-form.ts';
import { checkYamlPortability } from './yaml-portability.ts';

export interface SourceFile {
  path: string;
  text: string;
}

export interface Issue {
  path: string;
  message: string;
}

/** An entity as parsed from YAML. Fields follow the UGAS schemas. */
export type Entity = Record<string, any>;

/**
 * A controller's `attributeSets`, `abilities` or `startupEffects` entry in its long form
 * (§4.6): a string is the entry with only `key` (`name`, `abilityClass` or `effectClass`). Any
 * other value is returned as it is.
 */
export function longEntry(entry: unknown, key: 'name' | 'abilityClass' | 'effectClass' | 'tag'): unknown {
  return typeof entry === 'string' ? { [key]: entry } : entry;
}

/** §9.4.2: a number magnitude `n` is `{ type: ScalableFloat, value: n }`; anything else is as written. */
export function longMagnitude(value: unknown): unknown {
  return typeof value === 'number' ? { type: 'ScalableFloat', value: value } : value;
}

/** §9.3: a number period `n` is `{ period: n }`; anything else is as written. */
export function longPeriod(value: unknown): unknown {
  return typeof value === 'number' ? { period: value } : value;
}

/**
 * §9.2: an effect's `durationPolicy` in its long form: as written, else `HasDuration` when it has a
 * `duration` and `Instant` when it has none.
 */
export function longDurationPolicy(effect: { durationPolicy?: unknown; duration?: unknown }): unknown {
  return effect.durationPolicy ?? (effect.duration !== undefined ? 'HasDuration' : 'Instant');
}

export interface Game {
  /** Every entity, in file then document order. */
  entities: { path: string; entity: Entity }[];
  /** byType[schemaType][Name] -> entity. Entities without `name` are only in `entities`. */
  byType: Record<string, Record<string, Entity>>;
}

/** The one issue for a document in the format before draft.32, which this runtime does not read. */
export const OLD_FORMAT_ISSUE = 'document is in the format before @ugas/spec 1.0.0-draft.32 (PascalCase keys): convert it with "npx -p @ugas/spec ugas-migrate <folder>"';

/** A root key that starts with an upper-case ASCII letter (`Name`, ...): the format before draft.32. */
const isOldFormat = (doc: unknown): boolean =>
  typeof doc === 'object' && doc !== null && !Array.isArray(doc) && Object.keys(doc).some((k) => /^[A-Z]/.test(k));

/**
 * §1.3: a note for a document with both `kind` and `$schema` whose `$schema` is not the canonical
 * URL (`https://ugas.jbltx.com/<version>/schemas/<type>.json`, any version) of the kind's schema.
 * The document is read as its `kind`; a note never refuses it.
 */
function kindNote(doc: Entity): string | undefined {
  if (typeof doc.kind !== 'string' || !('$schema' in doc)) return undefined;
  const type = kindType(doc.kind);
  if (type === null) return undefined;
  const canonical = new RegExp(`^https://ugas\\.jbltx\\.com/[^/]+/schemas/${type}\\.json$`);
  if (typeof doc.$schema === 'string' && canonical.test(doc.$schema)) return undefined;
  return `$schema ${JSON.stringify(doc.$schema)} is not the schema of kind ${JSON.stringify(doc.kind)} (https://ugas.jbltx.com/<version>/schemas/${type}.json); the document is read as its kind`;
}

/**
 * Any object below `value` with `operation: Multiply`. The document is read in the format's
 * spelling (`formatSpelling` has already rewritten `op` and a lower-case operation).
 */
const holdsMultiply = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(holdsMultiply);
  if (typeof value !== 'object' || value === null) return false;
  if ((value as Entity).operation === 'Multiply') return true;
  return Object.values(value).some(holdsMultiply);
};

/**
 * A note for a document whose `$schema` names a version before `multiplyFactorSince` (the first
 * @ugas/spec release in which a `Multiply` magnitude is a factor, §5.2; null in an unreleased build) and that
 * holds a `Multiply`: its magnitudes are read as factors, and the migrator converts the old bonuses.
 */
function multiplyNote(doc: Entity): string | undefined {
  if (typeof doc.$schema !== 'string') return undefined;
  const version = schemaVersion(doc);
  const since = multiplyFactorSince;
  if (since === null || version === undefined || compareVersions(bareVersion(version), since) >= 0) return undefined;
  if (!holdsMultiply(doc)) return undefined;
  return `$schema names ${version}, before ${since} where a Multiply magnitude became a factor (1.5 is x1.5); the document is read as factors: convert it with "npx -p @ugas/spec ugas-migrate multiply --from ${version} <folder>"`;
}

/** The version a document's `$schema` URL names (`v1.0.0-draft.37`), or undefined when it names none. */
function schemaVersion(doc: Entity): string | undefined {
  if (typeof doc.$schema !== 'string') return undefined;
  return /^https?:\/\/[^/]+\/(v?\d+\.\d+\.\d+[^/]*)\//.exec(doc.$schema)?.[1];
}

/**
 * An issue for a document whose `$schema` names a version newer than the installed @ugas/spec: the
 * runtime would read short forms it does not know as something else, so it refuses the document.
 */
function newerSchemaIssue(doc: Entity): string | undefined {
  const version = schemaVersion(doc);
  if (version === undefined || compareVersions(bareVersion(version), bareVersion(spec.version)) <= 0) return undefined;
  return `$schema names ${version}, newer than @ugas/spec ${spec.version} this runtime reads; upgrade @ugas/runtime to a release that supports ${version}`;
}

/**
 * Loads a game's files. `issues` refuse the load (a document whose `$schema` names a version newer
 * than the installed @ugas/spec is one); `notes` never do: a tolerated spelling (a root `id`, `op`,
 * ..., rewritten by the spec's `formatSpelling` before validation), a `kind` whose `$schema` names
 * another schema (§1.3), a `Multiply` in a document at an older `$schema` version, and the spec's
 * reference notes (`referenceNotes`, for example a static `Multiply` factor below 0, of 0 or of 1).
 */
export function loadGame(files: SourceFile[]): { game: Game; issues: Issue[]; notes: Issue[] } {
  const issues: Issue[] = [];
  const notes: Issue[] = [];
  const entities: Game['entities'] = [];
  const byType: Game['byType'] = {};

  for (const file of files) {
    // §1.3: a UGAS YAML document reads the same under YAML 1.1 and 1.2.
    issues.push(...checkYamlPortability(file.text, file.path));
    const docs = parseAllDocuments(file.text, { version: '1.1' });
    const list = Array.isArray(docs) ? docs : [docs];
    for (const [index, doc] of list.entries()) {
      for (const err of doc.errors) issues.push({ path: file.path, message: err.message });
      const written = doc.toJS() as unknown;
      // §1.3: a document is a mapping. An empty or `null` document (a trailing `---` leaves one)
      // is refused, as is a list or a scalar. A document that failed to parse has its error.
      if (written == null) {
        if (doc.errors.length === 0) issues.push({ path: file.path, message: `document ${index + 1} is empty or null; a document is a mapping` });
        continue;
      }
      if (typeof written !== 'object' || Array.isArray(written)) {
        const what = Array.isArray(written) ? 'a list' : `a ${typeof written}`;
        if (doc.errors.length === 0) issues.push({ path: file.path, message: `document ${index + 1} is ${what}, not a mapping` });
        continue;
      }
      // The tolerated spellings (a root `id`, `op`, a lower-case operation, ...) are not the
      // format: they are rewritten as the format writes them, each with a note, before validation.
      const spelled = formatSpelling(written, file.path);
      const entity = spelled.document;
      notes.push(...spelled.notes);
      if (!validateEntity(entity)) {
        if (isOldFormat(entity)) issues.push({ path: file.path, message: OLD_FORMAT_ISSUE });
        for (const err of validateEntity.errors ?? []) {
          issues.push({ path: file.path, message: `${err.instancePath || '/'} ${err.message ?? 'is invalid'}` });
        }
        continue;
      }
      const e = entity as Entity;
      const newer = newerSchemaIssue(e);
      if (newer) {
        issues.push({ path: file.path, message: newer });
        continue;
      }
      const note = kindNote(e);
      if (note) notes.push({ path: file.path, message: note });
      const factorNote = multiplyNote(e);
      if (factorNote) notes.push({ path: file.path, message: factorNote });
      entities.push({ path: file.path, entity: e });
    }
  }

  issues.push(...checkReferences(entities));
  notes.push(...referenceNotes(entities));
  // The game holds every document in its long form (the spec's own `longForm`): a `duration`
  // group, a period's `seconds`, a `Set.Attribute` name and a root `description` read as written
  // out. Checks and notes above read the documents in the format's spelling (after formatSpelling).
  const long = entities.map(({ path, entity }) => ({ path, entity: longForm(entity) }));
  for (const { entity } of long) {
    const type = schemaType(entity);
    if (type && typeof entity.name === 'string') (byType[type] ??= {})[entity.name] = entity;
  }
  return { game: { entities: long, byType }, issues, notes };
}

/**
 * The game's `curve` entities, in file then document order (§9.4.2). Two of one `name` are both
 * listed, so the curve table refuses the name instead of keeping the last.
 */
export function gameCurves(game: Game): Entity[] {
  return game.entities.filter(({ entity }) => schemaType(entity) === 'curve').map(({ entity }) => entity);
}
