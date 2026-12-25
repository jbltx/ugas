import { ENTITY_TYPES, formatSpelling as specFormatSpelling, longForm as specLongForm, type EntityType } from '@ugas/spec';
import { schemaType } from '@ugas/spec/references';
import type { Entity } from './game.ts';

const TYPES = new Set<string>(ENTITY_TYPES);

/**
 * The long form of a UGAS document: every short form of the pinned spec written out (§4.6, §7.6,
 * §9.4.2, §18.2), by the spec's own `longForm`. `type` overrides the document's `kind` and
 * `$schema`. A document of no known type is returned as it is. Returns a new document; the input
 * is not changed. Never validates.
 */
export function longForm(document: Entity, type?: string): Entity {
  const t = type ?? schemaType(document);
  if (t === null || !TYPES.has(t)) return document;
  return specLongForm(document, t as EntityType);
}

/**
 * The format's own spelling of a UGAS document (the spec's `formatSpelling`): the tolerated
 * spellings (a root `id`, `op`, a lower-case operation, ...) rewritten as the format writes them,
 * with one note each at `path`. A document of no known type is returned as it is, with no note.
 */
export function formatSpelling(document: unknown, path?: string, type?: string): { document: unknown; notes: { path: string; message: string }[] } {
  return specFormatSpelling(document, type as EntityType | undefined, path);
}
