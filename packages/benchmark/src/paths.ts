import { isAbsolute, relative, sep } from 'node:path';

/**
 * True when `child` is `root` itself or inside it, compared lexically after `resolve`: no symlinks
 * are followed and case is kept, so callers that need the filesystem's view resolve both paths first
 * (see `isInside` in `runner/workdir.ts`). Only a `..` segment leaves the root: a name that merely
 * starts with two dots, such as `..reference`, is inside.
 *
 * Paths use the host's conventions (`node:path`). Windows drive letters and separators are handled
 * only as `node:path` handles them on Windows; the runner is not supported or tested there.
 */
export function contains(root: string, child: string): boolean {
  const rel = relative(root, child);
  if (rel === '') return true;
  if (isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${sep}`);
}

/** `contains`, but not the root itself. */
export function strictlyContains(root: string, child: string): boolean {
  return relative(root, child) !== '' && contains(root, child);
}
