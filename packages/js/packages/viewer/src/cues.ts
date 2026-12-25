import type { CueSnapshot, ViewerPort } from '@ugas/runtime';

/** Most cues the HUD lists, newest first. */
export const RECENT = 6;
/** Most cues kept for `window.ugas` between two reads; older ones are dropped. */
const AGENT_MAX = 1000;

/**
 * Reads the runtime's cues (§12) once per tick and keeps them for the presentation: the HUD's recent
 * list, the cue visuals of the scene, and `window.ugas`. Presentation only: it reads, never writes.
 */
export class CueFeed {
  /** Every cue seen, with a running number, newest last; the scene consumes them by number. */
  private log: { n: number; cue: CueSnapshot }[] = [];
  private next = 0;
  private agent: CueSnapshot[] = [];
  private recentList: readonly CueSnapshot[] = [];
  private readonly listeners = new Set<() => void>();
  /** Looping cues running now, by `instance|tag` (§12.4). */
  readonly looping = new Map<string, CueSnapshot>();

  private readonly port: ViewerPort;

  constructor(port: ViewerPort) {
    this.port = port;
    this.take();
    port.subscribe(() => this.take());
  }

  private take(): void {
    const cues = this.port.drainCues();
    if (!cues.length) return;
    for (const cue of cues) {
      this.log.push({ n: this.next++, cue });
      const key = `${cue.instance}|${cue.tag}`;
      if (cue.type === 'Add') this.looping.set(key, cue);
      else if (cue.type === 'Remove') this.looping.delete(key);
    }
    if (this.log.length > 64) this.log = this.log.slice(-64);
    this.agent.push(...cues);
    if (this.agent.length > AGENT_MAX) this.agent = this.agent.slice(-AGENT_MAX);
    this.recentList = [...cues].reverse().concat(this.recentList).slice(0, RECENT);
    for (const l of [...this.listeners]) l();
  }

  /**
   * After a load or a destroy: takes the cues still pending, then the looping cues running are the
   * port's active cues (§12.4), so a replaced world's loops stop showing.
   */
  resync(): void {
    this.take();
    this.looping.clear();
    for (const c of this.port.activeCues()) this.looping.set(`${c.instance}|${c.tag}`, c);
  }

  /** The cues numbered `from` and later. */
  since(from: number): { n: number; cue: CueSnapshot }[] {
    return this.log.filter((e) => e.n >= from);
  }

  /** The last few cues, newest first; the same array until a new cue comes. */
  recent(): readonly CueSnapshot[] {
    return this.recentList;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** For `window.ugas`: the cues since the last call, in processing order. */
  drainForAgent(): CueSnapshot[] {
    const out = this.agent;
    this.agent = [];
    return out;
  }
}

/** A stable colour for a cue tag (FNV-1a hash to a hue). */
export function cueColor(tag: string): string {
  let h = 2166136261;
  for (let i = 0; i < tag.length; i++) h = Math.imul(h ^ tag.charCodeAt(i), 16777619);
  return `hsl(${(h >>> 0) % 360}, 85%, 60%)`;
}
