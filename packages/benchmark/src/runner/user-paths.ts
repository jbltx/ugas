// The one check every path from the user passes before it is used: a `..` that would remove a
// symbolic link makes the path ambiguous, and an ambiguous path is refused.
import { lstatSync, type Stats } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, sep } from 'node:path';

const code = (e: unknown): string => (e as NodeJS.ErrnoException)?.code ?? 'unknown error';

/**
 * Why `input` (relative to `cwd`) names one place to `path.resolve` and another to the kernel, or null
 * when both read it the same way.
 *
 * `path.resolve` cancels `..` as text; the kernel follows each component, so `base/link/..` is the
 * parent of the link's target, not `base`. Walks the raw components, made absolute against `cwd` by
 * plain concatenation (nothing cancelled before it is looked at), keeping the names so far. Empty and
 * `.` components are skipped (both readings do). For a `..`, the entry it would remove is looked at
 * with `lstat` (the final link is not followed):
 * - a symbolic link: ambiguous, refused;
 * - anything else, or proven absent (ENOENT, or ENOTDIR under a non-directory): the name is popped as
 *   text, which is what `path.resolve` does and, for an existing directory, what the kernel does too;
 * - any other error (EACCES, ELOOP, EIO, ...): the path cannot be inspected, refused with the code.
 * A `..` at the root stays at the root, in both readings.
 *
 * A symlink that no `..` removes is harmless: in `link/x` both readings go through the link to its
 * target's `x`, and in `a/../link` the `..` removes `a`, not the link. The entry looked at is the one
 * the kernel reaches: until a `..` removes a symlink (which refuses at once), every `..` so far removed
 * a real directory or a missing name, so the textual names so far and the kernel's walk agree, and a
 * symlink earlier in them is followed the same way by `lstat` on the prefix as by the kernel.
 *
 * `cwd` is taken as given (process.cwd() is already a kernel path), so a relative `../x` removes a real
 * directory of the cwd. Only the platform separator separates components: a backslash is a name
 * character on POSIX. On Windows the kernel cancels `..` as text before the file system sees it, so
 * there is nothing to check.
 */
export function ambiguousDotDot(input: string, cwd: string = process.cwd(), lstat: (p: string) => Stats = lstatSync): string | null {
  if (sep === '\\') return null;
  const typed = input.split(sep);
  const stack: string[] = isAbsolute(input) ? [] : cwd.split(sep).filter((c) => c !== '' && c !== '.');
  for (let i = 0; i < typed.length; i += 1) {
    const c = typed[i]!;
    if (c === '' || c === '.') continue;
    if (c !== '..') { stack.push(c); continue; }
    if (stack.length === 0) continue;
    const at = sep + stack.join(sep);
    const shown = typed.slice(0, i).join(sep) || at;
    let isLink: boolean;
    try { isLink = lstat(at).isSymbolicLink(); } catch (e) {
      const c2 = code(e);
      if (c2 !== 'ENOENT' && c2 !== 'ENOTDIR') return `${shown} cannot be inspected (${c2}), so the ".." after it cannot be checked`;
      isLink = false;
    }
    if (isLink) return `${shown} is a symbolic link and the ".." after it would leave its target, not ${shown}`;
    stack.pop();
  }
  return null;
}

/** The refusal for `label` (a flag or variable) holding an ambiguous `value`, or null. */
export function userPathProblem(label: string, value: string, cwd: string = process.cwd()): string | null {
  const why = ambiguousDotDot(value, cwd);
  return why === null ? null : `${label} ${JSON.stringify(value)}: ${why}; give the path without ".." after the link, for example its real path`;
}

/**
 * The environment variables a default path of the runner is built from: UGAS_BENCH_PYTHON_ENV, else
 * HOME (and XDG_CACHE_HOME off macOS, when absolute) for the default environment directory; TMPDIR for
 * the default runs directory and the runner's temporary directories. Same sources as `pythonEnvDir`,
 * `defaultEnvDir` and `defaultRunsRoot`.
 */
export function envPathProblems(from: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, withTmp = true): string[] {
  const checks: Array<[string, string]> = [];
  if (from.UGAS_BENCH_PYTHON_ENV) checks.push(['UGAS_BENCH_PYTHON_ENV', from.UGAS_BENCH_PYTHON_ENV]);
  else {
    checks.push(['HOME', homedir()]);
    const xdg = from.XDG_CACHE_HOME;
    if (platform !== 'darwin' && xdg && isAbsolute(xdg)) checks.push(['XDG_CACHE_HOME', xdg]);
  }
  if (withTmp) checks.push(['TMPDIR', tmpdir()]);
  return checks.map(([k, v]) => userPathProblem(k, v)).filter((p): p is string => p !== null);
}
