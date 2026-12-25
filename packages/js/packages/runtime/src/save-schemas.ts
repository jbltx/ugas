import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import gcSnapshot from '@ugas/spec/schemas/gc_snapshot.json' with { type: 'json' };
import worldSave from '@ugas/spec/schemas/world_save.json' with { type: 'json' };

// The pinned package's save schemas (§14.2, §14.6), loaded as `validate.ts` loads the bundle.
// Compiled on first use, so a host that never saves or loads pays nothing.
let compiled: { gc: ValidateFunction; world: ValidateFunction } | undefined;
const validators = () => {
  if (!compiled) {
    const ajv = new Ajv({ strict: false, allErrors: true });
    compiled = { gc: ajv.compile(gcSnapshot), world: ajv.compile(worldSave) };
  }
  return compiled;
};

const describe = (errors: ErrorObject[] | null | undefined): string =>
  (errors ?? []).slice(0, 3).map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`).join('; ');

/** The schema errors of a `GCSnapshot`, as one line, or undefined when it validates. */
export function snapshotSchemaErrors(doc: unknown): string | undefined {
  const v = validators().gc;
  return v(doc) ? undefined : describe(v.errors);
}

/** The schema errors of a `WorldSave`, as one line, or undefined when it validates. */
export function worldSaveSchemaErrors(doc: unknown): string | undefined {
  const v = validators().world;
  return v(doc) ? undefined : describe(v.errors);
}
