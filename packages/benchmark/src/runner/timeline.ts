// Writing a run's timeline beside its record. The timeline is derived from the driver's transcript
// (see `../timeline.ts`); it is run-side information and never changes a grade or a verdict.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { stableStringify } from '../result.ts';
import { deriveTimelineFile, secretValues, TIMELINE_FILE, type DeriveOptions } from '../timeline.ts';
import { writeAtomic } from './files.ts';
import { RECORD_FILE, SUMMARY_FILE } from './layout.ts';
import { REPO_ROOT } from './workdir.ts';

/** A transcript name the runner reads: one plain file name in the run directory, never a path, never a file the runner writes itself. */
export function plainTranscriptName(name: unknown): name is string {
  return typeof name === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}$/.test(name) && ![RECORD_FILE, SUMMARY_FILE, TIMELINE_FILE].includes(name);
}

/**
 * Derive the timeline of the transcript `<runDir>/<transcript>` and write it as `<runDir>/timeline.json`,
 * whole or not at all (a temporary file, then a rename). Returns null when it was written, otherwise why
 * not. Never throws: a run without a timeline is still a complete run.
 */
export function writeRunTimeline(runDir: string, transcript: unknown, options: DeriveOptions): string | null {
  try {
    if (!plainTranscriptName(transcript)) return 'the transcript is not a plain file name in the run directory';
    const derived = deriveTimelineFile(join(runDir, transcript), options);
    if (derived.timeline === null) return derived.problem;
    writeAtomic(join(runDir, TIMELINE_FILE), stableStringify(derived.timeline));
    return null;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    return `could not be written (${typeof code === 'string' ? code : 'error'})`;
  }
}

/** The machine paths a timeline derived outside a run must not hold: this checkout, the home directory and the run directory itself. */
export function localForbidden(runDir: string): string[] {
  return [REPO_ROOT, homedir(), runDir];
}

export { secretValues };
