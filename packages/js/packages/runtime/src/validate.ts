import { Ajv } from 'ajv';
import bundle from '@ugas/spec/schemas/bundle.json' with { type: 'json' };

/** The one validator: the UGAS bundle, dispatching on each entity's `kind`, else its `$schema`. */
export const validateEntity = new Ajv({ strict: false, allErrors: true }).compile(bundle);
