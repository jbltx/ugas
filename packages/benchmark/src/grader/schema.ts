import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import { bundle } from '@ugas/spec';
import type { LoadedDocument } from './types.ts';
import { compareStrings, show } from './util.ts';

export const SCHEMA_URL = /^https:\/\/ugas\.jbltx\.com\/(?<version>[^/]+)\/schemas\/(?<type>[a-z_]+)\.json$/;
const PLACEHOLDER = '%%UGAS_VERSION%%';
/** The `<type>` a malformed `$schema` still names in its last segment, e.g. `.../gameplay_effect.json`. */
const TYPE_SUFFIX = /\/(?<type>[a-z_]+)\.json$/;
const TYPES = new Set(Object.keys((bundle as { $defs: Record<string, unknown> }).$defs));

let validator: ValidateFunction | undefined;

/** Ajv over the `@ugas/spec` bundle, which dispatches on the `$schema` suffix. */
function bundleValidator(): ValidateFunction {
  // Formats are not asserted, as with Python's Draft7Validator default.
  validator ??= new Ajv({ strict: false, allErrors: true, validateFormats: false }).compile(bundle as object);
  return validator;
}

function describe(error: ErrorObject): string {
  const at = error.instancePath.replace(/^\//, '') || '<root>';
  let message = error.message ?? error.keyword;
  if (error.keyword === 'additionalProperties') {
    message += `: ${show((error.params as { additionalProperty?: unknown }).additionalProperty)}`;
  } else if (error.keyword === 'enum') {
    message += `: ${show((error.params as { allowedValues?: unknown }).allowedValues)}`;
  }
  return `${at}: ${message}`;
}

/**
 * Stage `schema`. `version` is the one every `$schema` must name, as published URLs spell
 * it (`v` + the package version).
 */
export function gradeSchema(documents: LoadedDocument[], version: string): string[] {
  const failures: string[] = [];
  const validate = bundleValidator();
  for (const { label, document } of documents) {
    const url = document['$schema'];
    const match = typeof url === 'string' ? SCHEMA_URL.exec(url) : null;
    if (!match?.groups) {
      failures.push(`${label}: $schema is not https://ugas.jbltx.com/<version>/schemas/<type>.json: ${show(url)}`);
      // Still validate the body when the URL names a known type, against that type at the expected version.
      const type = typeof url === 'string' ? TYPE_SUFFIX.exec(url)?.groups?.['type'] : undefined;
      if (type === undefined || !TYPES.has(type)) continue;
      const fixed = { ...document, $schema: `https://ugas.jbltx.com/${version}/schemas/${type}.json` };
      if (!validate(fixed)) failures.push(...bodyFailures(label, validate.errors));
      continue;
    }
    const named = match.groups['version'];
    if (named !== version) {
      const what = named === PLACEHOLDER ? 'carries the placeholder' : `names version ${show(named)}`;
      failures.push(`${label}: $schema ${what}, expected ${show(version)}`);
    }
    if (!validate(document)) failures.push(...bodyFailures(label, validate.errors));
  }
  return failures;
}

function bodyFailures(label: string, errors: ErrorObject[] | null | undefined): string[] {
  // `if` errors only say which `then` branch failed; the leaf errors say why.
  const lines = (errors ?? []).filter((error) => error.keyword !== 'if').map(describe);
  return [...new Set(lines)].sort(compareStrings).map((line) => `${label}: ${line}`);
}
