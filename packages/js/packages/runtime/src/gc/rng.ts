// The UGAS deterministic RNG, profile `ugas-pcg32-v1` (§9.5.1): PCG XSH-RR 64/32.
// A stream has one holder (§9.5 rule 3); a holder starts a child stream by a derived seed; state arithmetic wraps modulo 2^64 (BigInt), output modulo 2^32.
// The seed is always given: no ambient randomness and no clock.

const MASK64 = (1n << 64n) - 1n;
const MULTIPLIER = 6364136223846793005n;
const INT_MIN = -(2 ** 31);
const INT_MAX = 2 ** 31;

/** Why an RNG call failed: bad input, invalid `nextInt` bounds, or the work budget ran out. */
export type RngErrorCode = 'invalid-argument' | 'invalid-range' | 'rng-budget';

/** An RNG failure with a machine-readable `code`. A failed call leaves the stream as it found it, except `rng-budget`, whose rejected words stay drawn. */
export class RngError extends Error {
  readonly code: RngErrorCode;
  constructor(code: RngErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** The reference profile name (§9.5.1). */
export const RNG_PROFILE = 'ugas-pcg32-v1';
/** Default work budget of one `nextInt` call, in raw words (the conformance reference budget). */
export const DEFAULT_INT_BUDGET = 128;

/** A stream's saved state (§9.5.1): profile, state, increment, raw-draw count. 64-bit values are unsigned decimal strings. */
export interface RngState {
  profile: typeof RNG_PROFILE;
  state: string;
  increment: string;
  draws: number;
}

/** True when `text` is a valid Seed: an unsigned 64-bit decimal, the rule the constructor applies. */
export function isValidSeed(text: string | null | undefined): text is string {
  return typeof text === 'string' && /^(0|[1-9][0-9]*)$/.test(text) && BigInt(text) <= MASK64;
}

function parseU64(text: string, what: string): bigint {
  if (!/^(0|[1-9][0-9]*)$/.test(text)) throw new RngError('invalid-argument', `${what} must be an unsigned decimal string`);
  const v = BigInt(text);
  if (v > MASK64) throw new RngError('invalid-argument', `${what} exceeds 2^64 - 1`);
  return v;
}

/**
 * A deterministic stream: `new DeterministicRng(seed, sub)`. `seed` is the 64-bit group Seed
 * (decimal string or bigint), `sub` the activation Sub (0..65534) selecting the stream.
 * `next()` draws a raw 32-bit word, `nextFloat()` a binary32-exact float in [0, 1),
 * `nextInt(min, max)` an unbiased integer in [min, max). `save()` / `restore()` / `fromState()` snapshot and
 * rebuild the position; `deriveSeed()` / `derive()` start a child stream (§9.5.1).
 */
export class DeterministicRng {
  #state = 0n;
  #increment: bigint;
  #draws = 0;
  /** Raw words one `nextInt` call may consume before it fails with `rng-budget`. */
  intBudget = DEFAULT_INT_BUDGET;

  constructor(seed: string | bigint = '42', sub = 54) {
    const s = typeof seed === 'bigint' ? seed : parseU64(seed, 'seed');
    if (s < 0n || s > MASK64) throw new RngError('invalid-argument', 'seed out of 64-bit range');
    if (!Number.isInteger(sub) || sub < 0 || sub > 65534) throw new RngError('invalid-argument', 'sub must be an integer in 0..65534');
    this.#increment = (BigInt(sub) << 1n) | 1n;
    this.#step();
    this.#state = (this.#state + s) & MASK64;
    this.#step();
  }

  #step(): number {
    const old = this.#state;
    this.#state = (old * MULTIPLIER + this.#increment) & MASK64;
    const x = Number((((old >> 18n) ^ old) >> 27n) & 0xffffffffn);
    const rot = Number(old >> 59n);
    return ((x >>> rot) | (x << ((32 - rot) & 31))) >>> 0;
  }

  /** Raw words consumed so far, rejected integer candidates included, initialization excluded. */
  get draws(): number { return this.#draws; }
  /** The 64-bit state as an unsigned decimal string. */
  get state(): string { return this.#state.toString(); }
  /** The stream increment `(sub << 1) | 1` as an unsigned decimal string. */
  get increment(): string { return this.#increment.toString(); }

  /** Next raw unsigned 32-bit word. */
  next(): number {
    this.#draws++;
    return this.#step();
  }

  /** `NextFloat()`: one word, `(word >> 8) / 2^24`. */
  nextFloat(): number {
    return (this.next() >>> 8) / 16777216;
  }

  /**
   * `NextInt(min, max)`, max exclusive, with -2^31 <= min < max <= 2^31. Invalid bounds throw
   * `invalid-range` before drawing; more than `intBudget` rejected words throw `rng-budget`.
   */
  nextInt(min: number, max: number): number {
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < INT_MIN || max > INT_MAX || min >= max)
      throw new RngError('invalid-range', 'invalid integer range');
    const span = max - min; // at most 2^32, exact in a double
    const threshold = 2 ** 32 % span;
    for (let i = 0; i < this.intBudget; i++) {
      const word = this.next();
      if (word >= threshold) return min + (word % span);
    }
    throw new RngError('rng-budget', 'RNG work budget exhausted');
  }

  /**
   * A derived seed (§9.5.1): draws two raw words, `high` then `low` (both count as draws), and
   * returns `high × 2^32 + low` as the unsigned decimal text the constructor accepts.
   */
  deriveSeed(): string {
    const high = BigInt(this.next());
    const low = BigInt(this.next());
    return ((high << 32n) | low).toString();
  }

  /** The child stream of a derived seed (§9.5.1): the stream of `deriveSeed()` and Sub 0, no word drawn. */
  derive(): DeterministicRng {
    return new DeterministicRng(this.deriveSeed(), 0);
  }

  /** Rebuilds a stream from a saved position (`save()`, or its JSON); refuses another profile or malformed values. */
  static fromState(saved: RngState): DeterministicRng {
    const rng = new DeterministicRng('0', 0);
    rng.restore(saved);
    return rng;
  }

  /** The stream position as plain JSON-safe data (§9.5.1 `{Profile, State, Increment, Draws}`). */
  save(): RngState {
    return { profile: RNG_PROFILE, state: this.state, increment: this.increment, draws: this.#draws };
  }

  /** Restores a saved state; the stream continues exactly where it was saved. */
  restore(saved: RngState): void {
    if (typeof saved !== 'object' || saved === null) throw new RngError('invalid-argument', 'saved RNG state must be an object');
    if (typeof saved.state !== 'string' || typeof saved.increment !== 'string')
      throw new RngError('invalid-argument', 'state and increment must be unsigned decimal strings');
    if (saved.profile !== RNG_PROFILE) throw new RngError('invalid-argument', `unsupported RNG profile ${String(saved.profile)}`);
    const inc = parseU64(saved.increment, 'increment');
    if ((inc & 1n) !== 1n) throw new RngError('invalid-argument', 'increment must be odd');
    if (!Number.isSafeInteger(saved.draws) || saved.draws < 0) throw new RngError('invalid-argument', 'draws must be a non-negative integer');
    this.#state = parseU64(saved.state, 'state');
    this.#increment = inc;
    this.#draws = saved.draws;
  }
}
