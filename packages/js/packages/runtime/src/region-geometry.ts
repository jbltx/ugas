// Region shapes (§17.4, §17.2): is a point inside a Sphere, an oriented Box or a Capsule?
// Pure and deterministic. A point on the surface is inside (closed volumes).
import type { Quat, Vec3 } from './snapshot.ts';

export type RegionShape =
  | { readonly shape: 'Sphere'; readonly origin: Vec3; readonly radius: number }
  | { readonly shape: 'Box'; readonly origin: Vec3; readonly halfExtents: Vec3; readonly orientation?: Quat }
  /** `p0` and `p1` are offsets from `origin`: the segment runs from origin + p0 to origin + p1. */
  | { readonly shape: 'Capsule'; readonly origin: Vec3; readonly p0: Vec3; readonly p1: Vec3; readonly radius: number };

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Rotates `v` by the inverse of the unit quaternion `q` ([x, y, z, w]); `q` is normalised first. */
export function rotateInverse(q: Quat, v: Vec3): Vec3 {
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!(n > 0)) throw new Error('orientation must be a non-zero quaternion');
  // Conjugate of the normalised quaternion.
  const x = -q[0] / n, y = -q[1] / n, z = -q[2] / n, w = q[3] / n;
  // v' = v + 2w (u × v) + 2 u × (u × v), with u = (x, y, z).
  const cx = y * v[2] - z * v[1], cy = z * v[0] - x * v[2], cz = x * v[1] - y * v[0];
  return [
    v[0] + 2 * (w * cx + (y * cz - z * cy)),
    v[1] + 2 * (w * cy + (z * cx - x * cz)),
    v[2] + 2 * (w * cz + (x * cy - y * cx)),
  ];
}

export function containsPoint(region: RegionShape, p: Vec3): boolean {
  switch (region.shape) {
    case 'Sphere': {
      const d = sub(p, region.origin);
      return dot(d, d) <= region.radius * region.radius;
    }
    case 'Box': {
      const d = sub(p, region.origin);
      const local = region.orientation ? rotateInverse(region.orientation, d) : d;
      const h = region.halfExtents;
      return Math.abs(local[0]) <= h[0] && Math.abs(local[1]) <= h[1] && Math.abs(local[2]) <= h[2];
    }
    case 'Capsule': {
      const a = add(region.origin, region.p0);
      const b = add(region.origin, region.p1);
      const ab = sub(b, a);
      const len2 = dot(ab, ab);
      const t = len2 > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), ab) / len2)) : 0;
      const d = sub(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]);
      return dot(d, d) <= region.radius * region.radius;
    }
  }
}
