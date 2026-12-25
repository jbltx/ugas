// The runner's results layout, shared with the results site so both read one definition.
//
//   <out>/<batch>/summary.json              the batch summary (runner)
//   <out>/<batch>/<task>/<n>/record.json    one run's record (runner)
//   <out>/<batch>/<task>/<n>/ugas/          the archived agent output (agent-written content)
//   <out>/<batch>/<task>/.snapshot-*/       a snapshot kept when archiving failed (agent-written content)
//   .<name>.<pid>.<hex>.tmp, .ugas-tmp.*    temporary files of an interrupted write (runner scratch)
//
// The depth is fixed: the site reads a path by position (batch, task, run number), never by name, so a
// batch or task named like the archive or a record is still a batch or task. The names the runner gives
// (batch id, task id) also pass `layoutNameProblem`, so no name is ever ambiguous to a reader by name.
// Everything the runner leaves beside them on failure or interrupt starts with a dot.

/** A run's record, written by the runner in the run directory. */
export const RECORD_FILE = 'record.json';
/** The batch summary, written by the runner in the batch directory. */
export const SUMMARY_FILE = 'summary.json';
/** The archive of the agent's output inside a run directory. Its contents are agent-written. */
export const ARCHIVE_DIR = 'ugas';
/** Prefix of the snapshot directory made beside a run directory; kept when archiving fails. Its contents are agent-written. */
export const SNAPSHOT_PREFIX = '.snapshot-';
/** Longest batch or task name in bytes: one path component on common file systems. */
export const MAX_LAYOUT_NAME_BYTES = 255;

/** Names the runner writes itself inside the layout; never a batch or task name. */
const RESERVED = new Set([RECORD_FILE, SUMMARY_FILE, ARCHIVE_DIR]);

/**
 * Why `name` cannot be a batch or task directory, or null when it can: letters, digits, dot, dash and
 * underscore, no leading dot (dot names are runner scratch and snapshots), not a name the runner writes
 * itself (record, summary, archive), at most MAX_LAYOUT_NAME_BYTES bytes.
 */
export function layoutNameProblem(name: string): string | null {
  if (!/^[\w-][\w.-]*$/.test(name)) return 'may hold letters, digits, dot, dash and underscore only, and must not start with a dot';
  if (RESERVED.has(name)) return `is a name the results layout reserves (${[...RESERVED].join(', ')})`;
  if (Buffer.byteLength(name) > MAX_LAYOUT_NAME_BYTES) return `is longer than ${MAX_LAYOUT_NAME_BYTES} bytes`;
  return null;
}

/** Whether `name` is a run number directory as the runner names it: 1, 2, ... */
export const isRunNumber = (name: string): boolean => /^[1-9][0-9]{0,8}$/.test(name);
