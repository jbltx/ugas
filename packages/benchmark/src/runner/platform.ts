// The platforms an agent may be started on. Starting one relies on POSIX process groups (a negative pid
// signals the whole group, see `interrupt.ts`), the virtual environment's `bin/` layout and permission
// bits, hard links and FIFOs being what they are on macOS and Linux. Nothing here plans agent runs
// elsewhere, so the commands that start an agent or build its environment refuse anywhere else, before
// they start or write anything. The grader, `pnpm grade`, the fake driver and `pnpm bench:skills` are
// pure file and data work and stay usable on any platform Node runs on.

export const AGENT_PLATFORMS: readonly NodeJS.Platform[] = ['darwin', 'linux'];

/** Why `what` cannot run on `platform`, or null when it can. */
export function platformRefusal(what: string, platform: NodeJS.Platform = process.platform): string | null {
  if (AGENT_PLATFORMS.includes(platform)) return null;
  return `refusing to start: ${what} runs only on ${AGENT_PLATFORMS.join(' or ')}, not ${platform}`;
}
