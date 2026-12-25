import { checkReferences, formatIssue } from '@ugas/spec';
import { schemaKind } from './entities.ts';
import type { LoadedDocument } from './types.ts';

/** Stage `references`: every cross-entity reference resolves inside the pack. */
export function gradeReferences(documents: LoadedDocument[]): string[] {
  try {
    const issues = checkReferences(
      documents.map(({ label, document }) => ({ path: label, entity: document })),
      { scope: 'entities' },
    );
    return issues.map(formatIssue);
  } catch {
    // Fixed wording: an exception message may depend on the machine or the Node version.
    return ['reference check could not run'];
  }
}

/** Every `calculatorClass` string inside a value (`executions` items and CustomCalculation magnitudes). */
function calculatorClasses(value: unknown, found: string[]): string[] {
  if (Array.isArray(value)) for (const item of value) calculatorClasses(item, found);
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === 'calculatorClass' && typeof item === 'string') found.push(item);
      else calculatorClasses(item, found);
    }
  }
  return found;
}

/**
 * A gameplay effect that names a calculation class the task does not provide cannot work in any
 * engine, so it is a dangling reference, not a runtime gap.
 */
export function gradeCalculations(documents: LoadedDocument[], provided: readonly string[]): string[] {
  const known = new Set(provided);
  const failures: string[] = [];
  for (const { label, document } of documents) {
    if (schemaKind(document) !== 'gameplay_effect') continue;
    for (const name of new Set(calculatorClasses(document, []))) {
      if (!known.has(name)) failures.push(`${label}: calculation class "${name}" is not provided by the task`);
    }
  }
  return failures;
}
