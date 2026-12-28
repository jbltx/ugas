import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  CapsuleCollider, CuboidCollider, RigidBody, useAfterPhysicsStep, useBeforePhysicsStep, useRapier,
  type RapierRigidBody,
} from '@react-three/rapier';
import { Color, Quaternion, Vector3, type Mesh, type MeshBasicMaterial } from 'three';
import type { InstanceSnapshot, RegionSnapshot, SpawnPointSnapshot, ViewerPort } from '@ugas/runtime';
import { makeHook } from './agent.ts';
import { bodiesSettled, placed, planBodies } from './bodies.ts';
import { cueColor, type CueFeed } from './cues.ts';
import { makeTickCounter } from './ticks.ts';

export const DT = 1 / 60;
const RADIUS = 0.4;
const HALF = 0.5;
const CENTER = HALF + RADIUS; // capsule centre above the feet

function colorOf(name: string): string {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return `hsl(${(h >>> 0) % 360}, 60%, 55%)`;
}

type Bodies = Map<string, RapierRigidBody>;

function Placement({ inst, bodies }: { inst: InstanceSnapshot; bodies: Bodies }) {
  // Initial pose only; afterwards the body owns its pose.
  const [start] = useState(() => ({
    position: [inst.position![0], inst.position![1] + CENTER, inst.position![2]] as [number, number, number],
    quaternion: [...inst.rotation] as [number, number, number, number],
  }));
  // The rapier ref is not reset on unmount: the body leaves the map here (a destroy or a load).
  useEffect(() => () => {
    bodies.delete(inst.id);
  }, [bodies, inst.id]);
  return (
    <RigidBody
      type="dynamic"
      colliders={false}
      lockRotations
      position={start.position}
      quaternion={start.quaternion}
      ref={(b) => {
        if (b) bodies.set(inst.id, b);
        else bodies.delete(inst.id);
      }}
    >
      <CapsuleCollider args={[HALF, RADIUS]} />
      <mesh castShadow>
        <capsuleGeometry args={[RADIUS, HALF * 2, 4, 12]} />
        <meshStandardMaterial color={colorOf(inst.controller)} />
      </mesh>
      <mesh position={[0, HALF * 0.6, RADIUS]}>
        <boxGeometry args={[0.2, 0.1, 0.1]} />
        <meshStandardMaterial color="#222" />
      </mesh>
    </RigidBody>
  );
}

function Region({ r }: { r: RegionSnapshot }) {
  const mat = <meshStandardMaterial color="#ff7043" transparent opacity={0.25} depthWrite={false} />;
  if (r.shape === 'Sphere') {
    return <mesh position={[...r.origin]}><sphereGeometry args={[r.radius ?? 1, 24, 16]} />{mat}</mesh>;
  }
  if (r.shape === 'Box') {
    const h = r.halfExtents ?? [1, 1, 1];
    return (
      <mesh position={[...r.origin]} quaternion={[...(r.orientation ?? [0, 0, 0, 1])] as [number, number, number, number]}>
        <boxGeometry args={[h[0] * 2, h[1] * 2, h[2] * 2]} />{mat}
      </mesh>
    );
  }
  // Capsule from origin + p0 -> p1 (segment endpoints relative to origin).
  const p0 = new Vector3(...(r.p0 ?? [0, 0, 0])).add(new Vector3(...r.origin));
  const p1 = new Vector3(...(r.p1 ?? [0, 1, 0])).add(new Vector3(...r.origin));
  const len = p0.distanceTo(p1);
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), p1.clone().sub(p0).normalize());
  const mid = p0.clone().add(p1).multiplyScalar(0.5);
  return (
    <mesh position={mid} quaternion={q}>
      <capsuleGeometry args={[r.radius ?? 0.5, len, 4, 16]} />{mat}
    </mesh>
  );
}

function SpawnMarker({ s }: { s: SpawnPointSnapshot }) {
  return (
    <mesh position={[s.position[0], s.position[1] + 0.01, s.position[2]]} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[0.25, 0.4, 24]} />
      <meshBasicMaterial color="#4fc3f7" />
    </mesh>
  );
}

const BURSTS = 12;
const LOOPS = 12;
/** How long a burst cue shows, in seconds of frame time (one frame counts at most 1/30 s). */
const BURST_LIFE = 1.2;

/**
 * The cue convention (§12, docs/conventions.md): a burst (`Execute`) is an expanding ring with a
 * fading flash on the instance; a looping cue (`Add` to `Remove`) a pulsing ring around it while it
 * runs. Coloured by a hash of the cue tag. Animated with the frame clock; never touches the runtime.
 */
function CueVisuals({ feed, bodies }: { feed: CueFeed; bodies: Bodies }) {
  const rings = useRef<(Mesh | null)[]>([]);
  const flashes = useRef<(Mesh | null)[]>([]);
  const loops = useRef<(Mesh | null)[]>([]);
  const bursts = useRef<{ instance: string; color: Color; age: number }[]>([]);
  const seen = useRef(0);
  const clock = useRef(0);
  useFrame((_, delta) => {
    const dt = Math.min(delta, 1 / 30);
    clock.current += dt;
    for (const { n, cue } of feed.since(seen.current)) {
      seen.current = n + 1;
      if (cue.type === 'Execute') bursts.current.push({ instance: cue.instance, color: new Color(cueColor(cue.tag)), age: 0 });
    }
    for (const b of bursts.current) b.age += dt;
    bursts.current = bursts.current.filter((b) => b.age < BURST_LIFE).slice(-BURSTS);
    const at = (id: string) => {
      const t = bodies.get(id)?.translation();
      return t && new Vector3(t.x, t.y - CENTER, t.z);
    };
    for (let k = 0; k < BURSTS; k++) {
      const ring = rings.current[k], flash = flashes.current[k], b = bursts.current[k];
      if (!ring || !flash) continue;
      const p = b && at(b.instance);
      ring.visible = flash.visible = !!p;
      if (!b || !p) continue;
      const u = b.age / BURST_LIFE;
      ring.position.set(p.x, p.y + 0.05, p.z);
      ring.scale.setScalar(0.5 + 2 * u);
      flash.position.set(p.x, p.y + CENTER, p.z);
      flash.scale.setScalar(1 + 0.5 * u);
      for (const m of [ring, flash]) {
        const mat = m.material as MeshBasicMaterial;
        mat.color.copy(b.color);
        mat.opacity = (m === flash ? 0.45 : 0.9) * (1 - u);
      }
    }
    const running = [...feed.looping.values()];
    for (let k = 0; k < LOOPS; k++) {
      const m = loops.current[k], c = running[k];
      if (!m) continue;
      const p = c && at(c.instance);
      m.visible = !!p;
      if (!c || !p) continue;
      m.position.set(p.x, p.y + 0.03, p.z);
      m.scale.setScalar(1 + 0.15 * Math.sin(clock.current * 6 + k));
      (m.material as MeshBasicMaterial).color.set(cueColor(c.tag));
    }
  });
  const flat: [number, number, number] = [-Math.PI / 2, 0, 0];
  return (
    <>
      {Array.from({ length: BURSTS }, (_, k) => (
        <group key={k}>
          <mesh ref={(m) => { rings.current[k] = m; }} rotation={flat} visible={false}>
            <ringGeometry args={[0.45, 0.6, 32]} />
            <meshBasicMaterial transparent depthWrite={false} side={2} />
          </mesh>
          <mesh ref={(m) => { flashes.current[k] = m; }} visible={false}>
            <sphereGeometry args={[RADIUS * 1.6, 16, 12]} />
            <meshBasicMaterial transparent depthWrite={false} />
          </mesh>
        </group>
      ))}
      {Array.from({ length: LOOPS }, (_, k) => (
        <mesh key={k} ref={(m) => { loops.current[k] = m; }} rotation={flat} visible={false}>
          <ringGeometry args={[0.6, 0.7, 32]} />
          <meshBasicMaterial transparent opacity={0.8} depthWrite={false} side={2} />
        </mesh>
      ))}
    </>
  );
}

/** Resolves once the rendered bodies are exactly the placed instances (a frame or two after a load or a destroy). */
function settled(port: ViewerPort, bodies: Bodies): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const check = () => {
      if (bodiesSettled(port.getSnapshot().instances, bodies.keys())) resolve();
      else if (performance.now() - start > 5000) reject(new Error('advance: the bodies did not follow the world within 5 s'));
      else requestAnimationFrame(check);
    };
    check();
  });
}

/** Ticks the runtime once per physics step, applies intents, reports anchors, drives the camera and the agent hook. */
function Driver({ port, feed, bodies, paused, onPlaced, onStatics }: {
  port: ViewerPort; feed: CueFeed; bodies: Bodies; paused: boolean; onPlaced: (instances: InstanceSnapshot[]) => void;
  onStatics: (s: { regions: readonly RegionSnapshot[]; spawnPoints: readonly SpawnPointSnapshot[] }) => void;
}) {
  const { step } = useRapier();
  const waiters = useRef<{ left: number; resolve: () => void }[]>([]);
  // The fraction of a tick an advance leaves is carried to the next, so a split advance runs the
  // ticks of its total time, as the headless host does. The counter lives as long as the Driver:
  // the hook the effect below rebuilds (on a pause toggle, say) keeps the carry; a load resets it.
  const [ticks] = useState(() => makeTickCounter(60));

  useBeforePhysicsStep(() => {
    port.advance(DT);
    for (const i of port.getSnapshot().instances) {
      const b = i.intent && bodies.get(i.id);
      if (!b || !i.intent) continue;
      const v = b.linvel();
      b.setLinvel({ x: i.intent.velocity[0], y: v.y, z: i.intent.velocity[2] }, true);
    }
  });

  useAfterPhysicsStep(() => {
    // An instance destroyed since (§4.3) has left the snapshot: its body reports nothing.
    const live = new Set(port.getSnapshot().instances.map((i) => i.id));
    for (const [id, b] of bodies) {
      if (!live.has(id)) continue;
      const t = b.translation();
      const r = b.rotation();
      port.setAnchorPose(id, [t.x, t.y - CENTER, t.z], [r.x, r.y, r.z, r.w]);
    }
    for (const w of waiters.current) w.left--;
    const done = waiters.current.filter((w) => w.left <= 0);
    waiters.current = waiters.current.filter((w) => w.left > 0);
    for (const w of done) w.resolve();
  });

  useEffect(() => {
    // After a load or a destroy the bodies follow the world: a body still placed moves to its pose at
    // rest; React creates and removes the others, and `advance` waits for that. Physics state is not saved.
    const follow = () => {
      const { instances } = port.getSnapshot();
      for (const i of planBodies(instances, bodies.keys()).move) {
        const b = bodies.get(i.id)!;
        const [x, y, z] = i.position!;
        const [qx, qy, qz, qw] = i.rotation;
        b.setTranslation({ x, y: y + CENTER, z }, true);
        b.setRotation({ x: qx, y: qy, z: qz, w: qw }, true);
        b.setLinvel({ x: 0, y: 0, z: 0 }, true);
        b.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
      onPlaced(placed(instances));
      // An unload (§18.3) takes the regions and spawn points too.
      onStatics(port.getSnapshot());
      feed.resync();
    };
    window.ugas = makeHook({
      snapshot: () => port.getSnapshot(),
      set: (input, value) => port.setRawInput(input, value),
      drainCues: () => feed.drainForAgent(),
      save: () => port.save(),
      // A completed load tells `subscribeLoad`, which follows (below).
      load: (data, options) => port.load(data, options),
      destroy: (id) => {
        port.destroy(id);
        follow();
      },
      unload: () => {
        port.unload();
        follow();
      },
      advance: async (seconds) => {
        const n = ticks(seconds);
        if (n <= 0) return;
        await settled(port, bodies);
        if (paused) {
          for (let k = 0; k < n; k++) step(DT);
          return;
        }
        return new Promise<void>((resolve) => waiters.current.push({ left: n, resolve }));
      },
    });
    // Every completed world load, whoever made it: the instances are new controllers (§14.6). The
    // tick carry goes too, so the same time from the same save runs the same ticks as a fresh start.
    const unsubscribe = port.subscribeLoad(() => {
      ticks.reset();
      follow();
    });
    return () => {
      unsubscribe();
      delete window.ugas;
      window.ugasReady = false;
    };
  }, [port, feed, bodies, step, paused, ticks, onPlaced, onStatics]);

  const target = useMemo(() => new Vector3(), []);
  const first = useRef(true);
  useFrame(({ camera }, delta) => {
    const id = port.getSnapshot().instances.find((i) => i.controlled)?.id;
    const b = id ? bodies.get(id) : undefined;
    if (b) {
      const t = b.translation();
      target.set(t.x, t.y, t.z);
    }
    const desired = new Vector3(target.x, target.y + 10, target.z + 10);
    camera.position.lerp(desired, first.current ? 1 : Math.min(1, delta * 4));
    camera.lookAt(camera.position.x, target.y, camera.position.z - 10);
    if (first.current) {
      first.current = false;
      window.ugasReady = true;
    }
  });
  return null;
}

export function Scene({ port, feed, paused }: { port: ViewerPort; feed: CueFeed; paused: boolean }) {
  const bodies = useMemo<Bodies>(() => new Map(), []);
  // Layout is fixed at load; bodies own positions afterwards, until a load, a destroy or an unload (`follow`).
  const [initial] = useState(() => port.getSnapshot());
  const [instances, setInstances] = useState(() => placed(initial.instances));
  const [statics, setStatics] = useState<{ regions: readonly RegionSnapshot[]; spawnPoints: readonly SpawnPointSnapshot[] }>(initial);
  const onStatics = useCallback(
    (s: { regions: readonly RegionSnapshot[]; spawnPoints: readonly SpawnPointSnapshot[] }) =>
      setStatics((prev) => (prev.regions === s.regions && prev.spawnPoints === s.spawnPoints ? prev : { regions: s.regions, spawnPoints: s.spawnPoints })),
    [],
  );
  return (
    <>
      <ambientLight intensity={0.5} />
      <directionalLight position={[10, 20, 10]} intensity={1.5} />
      <RigidBody type="fixed" colliders={false}>
        <CuboidCollider args={[100, 0.5, 100]} position={[0, -0.5, 0]} />
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[200, 200]} />
          <meshStandardMaterial color="#3a4048" />
        </mesh>
      </RigidBody>
      <gridHelper args={[200, 200, '#555', '#444']} position={[0, 0.002, 0]} />
      {instances.map((i) => <Placement key={i.id} inst={i} bodies={bodies} />)}
      {statics.regions.map((r) => <Region key={r.name} r={r} />)}
      {statics.spawnPoints.map((s) => <SpawnMarker key={s.name} s={s} />)}
      <CueVisuals feed={feed} bodies={bodies} />
      <Driver port={port} feed={feed} bodies={bodies} paused={paused} onPlaced={setInstances} onStatics={onStatics} />
    </>
  );
}
