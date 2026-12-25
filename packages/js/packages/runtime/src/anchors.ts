import type { Quat, Vec3 } from './snapshot.ts';

export interface AnchorPose {
  position: Vec3;
  rotation: Quat;
}

/** Seam 1 (§17.1): poses reported by the host. Store only; §17.2 queries come with the spatial pillar. */
export class AnchorStore {
  readonly poses = new Map<string, AnchorPose>();

  set(id: string, position: Vec3, rotation?: Quat): void {
    const prev = this.poses.get(id);
    this.poses.set(id, {
      position: [position[0], position[1], position[2]],
      rotation: rotation ? [rotation[0], rotation[1], rotation[2], rotation[3]] : (prev?.rotation ?? [0, 0, 0, 1]),
    });
  }

  get(id: string): AnchorPose | undefined {
    return this.poses.get(id);
  }
}
