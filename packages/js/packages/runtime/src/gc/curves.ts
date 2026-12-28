// Curves (§9.4.2): named tables of points a `ScalableFloat` magnitude reads at an application's Level.
import { wrongKind, type DataErrorCode } from '../errors.ts';

export interface CurvePoint { in: number; out: number }

/** A curve the runtime refused when it read the data set (§9.4.2); a magnitude naming it resolves nothing. */
export interface RefusedCurve { curve: string; code: DataErrorCode; reason: string }

/**
 * `Curve(x)` (§9.4.2): the first point's `out` at or below the first `in`, the last point's `out`
 * at or above the last `in`, linear between two neighbouring points. Points ascend strictly.
 */
export function curveValue(points: readonly CurvePoint[], x: number): number {
  const first = points[0]!;
  if (x <= first.in) return first.out;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (x === b.in) return b.out;
    if (x < b.in) return interpolate(a, b, x);
  }
  return points[points.length - 1]!.out;
}

/**
 * The line through two points at `x` strictly between them (§9.4.2), in the order that overflows at
 * no step: the weights first, each from its own distance, then the difference of the outs when they
 * have one sign, else a weighted sum. Written left to right, `(b.out - a.out) * (x - a.in)` overflows
 * for (1, 0) and (5, 1e308) at 3, and `b.out - a.out` for -1e308 and 1e308.
 */
function interpolate(a: CurvePoint, b: CurvePoint, x: number): number {
  const span = b.in - a.in;
  const w1 = (x - a.in) / span;
  if ((a.out >= 0) === (b.out >= 0) || a.out === 0 || b.out === 0) return a.out + (b.out - a.out) * w1;
  return a.out * ((b.in - x) / span) + b.out * w1;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The curves of one data set, by `name`. A curve whose points are not in strictly ascending `in`
 * (or are not a non-empty list of finite `in`/`out`), and every curve of a repeated name, is refused:
 * the rest still load, and the refusals are listed in data order (§9.4.2).
 */
export class CurveTable {
  private readonly byName = new Map<string, readonly CurvePoint[]>();
  private readonly refusals: RefusedCurve[] = [];

  constructor(curves: readonly unknown[] = []) {
    const counts = new Map<string, number>();
    for (const c of curves) if (isObj(c) && typeof c.name === 'string') counts.set(c.name, (counts.get(c.name) ?? 0) + 1);
    curves.forEach((c, i) => {
      const name = isObj(c) && typeof c.name === 'string' && c.name ? c.name : `<curve ${i}>`;
      const refuse = (reason: string) => this.refusals.push({ curve: name, code: 'data-refused', reason: `curve ${JSON.stringify(name)}: ${reason}` });
      if (!isObj(c) || typeof c.name !== 'string' || !c.name) return refuse('has no name');
      const wrong = wrongKind(c, 'curve', 'a curve');
      if (wrong) return refuse(`kind: ${wrong}`);
      if ((counts.get(name) ?? 0) > 1) return refuse('the name is used by another curve of the data set (§9.4.2)');
      const points = c.points;
      if (!Array.isArray(points) || !points.length) return refuse('Points must be a non-empty list');
      if (!points.every((p) => isObj(p) && Number.isFinite(p.in) && Number.isFinite(p.out)))
        return refuse('every point needs a finite In and Out');
      const pts = points.map((p) => ({ in: p.in as number, out: p.out as number }));
      for (let k = 1; k < pts.length; k++)
        if (!(pts[k]!.in > pts[k - 1]!.in)) return refuse(`points are not in strictly ascending In (point ${k}) (§9.4.2)`);
      this.byName.set(name, pts);
    });
  }

  /** The points of a curve the runtime resolves, or undefined for an unknown or refused one. */
  points(name: string): readonly CurvePoint[] | undefined {
    return this.byName.get(name);
  }

  /** Every refused curve, in data order. */
  refused(): RefusedCurve[] {
    return this.refusals.map((r) => ({ ...r }));
  }
}
