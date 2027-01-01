/** The 3D view of a described scene: its room, its things where the physics has them, its lamps and its cameras. */

import { Environment, Lightformer, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import type { Box3D } from 'box3d-wasm/standard';
import { Suspense, use, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { Box3, CircleGeometry, Color, FrontSide, Matrix4, MeshStandardMaterial, NeutralToneMapping, PerspectiveCamera, PlaneGeometry, PointLight, Quaternion, Vector3, type Group, type InstancedMesh, type Object3D } from 'three';
import type { Joint } from '../model/assemblySchema';
import { lightColor } from '../model/lighting';
import { releaseScene, turnOf, type LoadedItem, type LoadedScene, type Piece } from '../model/loadScene';
import { wallsOf, type WallPlan } from '../model/roomShell';
import { movedBy, type SceneCamera, type SceneJoint, type SceneLight, type SceneRoom, type SceneTrace } from '../model/sceneFile';
import { easeInOutCubic } from '../model/stepAnimation';
import { loadBox3D, STEP_S, type Pose } from '../physics/box3dWorld';
import { createScenePlay, type ScenePlay, type SceneReport } from '../physics/scenePlay';
import { MOST_POINTS } from '../physics/trace';
import type { Theme } from '../ui/theme';
import { goHome, type CameraPose } from './cameraHome';
import { PALETTES } from './palette';
import { SOFT, SOFT_MAP } from './softShadows';
import { createPartMaterial } from './partMaterial';
import { useJointDrag } from './useJointDrag';
import { SceneBoundary, StudioFloor } from './Workbench';

/** Whether the scene runs, and since which start: another `run` begins it again. */
export type Playing = { run: number; on: boolean; slow: boolean };

type Props = {
  scene: LoadedScene;
  playing: Playing;
  onEnd: (report: SceneReport) => void;
  /** The user has taken something in hand: it plays from now on, also when it was over. */
  onTake: () => void;
  viewResetKey: number;
  onCameraMoved: (moved: boolean) => void;
  theme: Theme;
};

const MAX_FRAME_S = 0.25;
const SLOW = 0.25;
const PLAIN = '#C9CCD2';
const noHit = () => null;

/** Of the light of the day, what is left at night: enough to see where things stand. */
const NIGHT = 0.05;
/** How bright one lumen is on screen: by day a lamp hardly shows, at night the view gets used to it. It is only for show. */
const PER_LUMEN = { day: 0.004, night: 0.02 };

export default function SceneStage({ scene, playing, onEnd, onTake, viewResetKey, onCameraMoved, theme }: Props) {
  const day = scene.daylight ?? 1;
  const palette = PALETTES[theme];
  const background = scene.room && day < 0.6 ? new Color(palette.background).lerp(new Color('#0A0B0F'), 1 - day) : palette.background;
  return (
    <SceneBoundary>
      <Canvas
        frameloop="demand"
        shadows="percentage"
        dpr={[1, 2]}
        camera={{ fov: 36, near: 0.03, far: 60, position: [2, 1.6, 2.4] }}
        gl={{ antialias: true, toneMapping: NeutralToneMapping, toneMappingExposure: 1.05 }}
        aria-label={`3D view of ${scene.name}`}
      >
        <color attach="background" args={[background]} />
        <DayLight day={day} spreadM={scene.room ? Math.hypot(...scene.room.sizeM) / 2 : 2} />
        {scene.room ? <RoomShell room={scene.room} day={day} /> : <StudioFloor spread={2} dark={false} />}
        <Suspense fallback={null}>
          <Things key={playing.run} scene={scene} playing={playing} onEnd={onEnd} onTake={onTake} viewResetKey={viewResetKey} onCameraMoved={onCameraMoved} />
        </Suspense>
        <Release scene={scene} />
      </Canvas>
    </SceneBoundary>
  );
}

/** Frees the meshes of a scene once another one is drawn. */
function Release({ scene }: { scene: LoadedScene }) {
  useEffect(() => () => releaseScene(scene), [scene]);
  return null;
}

export function DayLight({ day, spreadM }: { day: number; spreadM: number }) {
  const light = NIGHT + (1 - NIGHT) * day;
  const spread = spreadM * 1.1;
  return (
    <>
      <Environment key={day} resolution={128} frames={1} environmentIntensity={0.8 * light}>
        <Lightformer intensity={2.6} position={[0, 4, 1]} rotation={[Math.PI / 2, 0, 0]} scale={[5, 4, 1]} />
        <Lightformer intensity={1.8} color="#eef2f7" position={[-4, 1.5, 2]} rotation={[0, Math.PI / 2, 0]} scale={[4, 3, 1]} />
        <Lightformer intensity={1.4} position={[4, 1.5, 1]} rotation={[0, -Math.PI / 2, 0]} scale={[4, 3, 1]} />
        <Lightformer intensity={1.4} position={[0, 1, 5]} rotation={[0, Math.PI, 0]} scale={[6, 3, 1]} />
      </Environment>
      <directionalLight
        intensity={1.9 * light} position={[spread * 0.7, spread * 1.5, spread * 0.9]} castShadow
        shadow-mapSize={[2048, 2048]} shadow-bias={-0.0003} shadow-normalBias={0.008} shadow-radius={3}
      >
        <orthographicCamera key={spread} attach="shadow-camera" args={[-spread, spread, spread, -spread, 0.1, spread * 4]} />
      </directionalLight>
      <directionalLight color="#eef2f7" intensity={0.7 * light} position={[-2.4, 1.4, 1.8]} />
    </>
  );
}

const SKIRTING = { height: 0.07, depth: 0.014 };
const FRAME_M = 0.045;

/** The walls have one side: from behind, they hide nothing. */
export function RoomShell({ room, day }: { room: SceneRoom; day: number }) {
  const walls = useMemo(() => wallsOf(room), [room]);
  const [width, , depth] = room.sizeM;
  return (
    <group name="room">
      <mesh name="floor" rotation={[-Math.PI / 2, 0, 0]} receiveShadow raycast={noHit}>
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial color={room.floor} roughness={0.85} />
      </mesh>
      {walls.map((wall) => <Wall key={wall.side} wall={wall} trim={room.trim} day={day} />)}
    </group>
  );
}

function Wall({ wall: { side, color, atM, turnY, pieces, openings }, trim, day }: { wall: WallPlan; trim: string | undefined; day: number }) {
  return (
    <group name={`wall-${side}`} position={atM} rotation={[0, turnY, 0]}>
      {pieces.map(({ x, y, w, h }) => (
        <mesh key={`${x} ${y}`} position={[x, y, 0]} receiveShadow raycast={noHit}>
          <planeGeometry args={[w, h]} />
          <meshStandardMaterial color={color} roughness={1} side={FrontSide} />
        </mesh>
      ))}
      {trim &&
        pieces.filter(({ y, h }) => y - h / 2 < 1e-6).map(({ x, w }) => <Bar key={x} at={[x, SKIRTING.height / 2, SKIRTING.depth / 2]} size={[w, SKIRTING.height, SKIRTING.depth]} color={trim} />)}
      {openings.map(({ x, y, w, h, pane }) => (
        <group key={`${x} ${y}`} position={[x, y, 0]}>
          {pane && (
            <mesh position={[0, 0, -0.02]} raycast={noHit}>
              <planeGeometry args={[w, h]} />
              <meshBasicMaterial color={new Color(pane).multiplyScalar(0.5 + 0.5 * day)} toneMapped={false} />
            </mesh>
          )}
          {trim && (
            <>
              {[-1, 1].map((end) => <Bar key={`v${end}`} at={[(end * (w + FRAME_M)) / 2, 0, 0.012]} size={[FRAME_M, h + 2 * FRAME_M, 0.04]} color={trim} />)}
              {[-1, 1].map((end) => <Bar key={`h${end}`} at={[0, (end * (h + FRAME_M)) / 2, 0.012]} size={[w, FRAME_M, 0.04]} color={trim} />)}
              {pane && <Bar at={[0, 0, 0]} size={[FRAME_M * 0.6, h, 0.02]} color={trim} />}
              {pane && <Bar at={[0, h * 0.12, 0]} size={[w, FRAME_M * 0.6, 0.02]} color={trim} />}
            </>
          )}
        </group>
      ))}
    </group>
  );
}

const Bar = ({ at, size, color }: { at: [number, number, number]; size: [number, number, number]; color: string }) => (
  <mesh position={at} castShadow receiveShadow raycast={noHit}>
    <boxGeometry args={size} />
    <meshStandardMaterial color={color} roughness={0.8} />
  </mesh>
);

const moveTo = (group: Group | undefined, { position, rotation }: Pose) => {
  group?.position.copy(position);
  group?.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
};

/** The joint that one moves by taking an item: its own, or that of what it hangs on. */
function jointInHand(joints: readonly SceneJoint[], id: string): SceneJoint | undefined {
  const joint = joints.find((one) => movedBy(one) === id);
  return !joint || joint.byHand ? joint : joint.on === undefined ? undefined : jointInHand(joints, joint.on);
}

const turnBy = ({ x, y, z, w }: Pose['rotation']) => new Quaternion(x, y, z, w);

/** A joint as one drags it, seen from what holds it, which may go elsewhere since. */
function asDragged(joint: SceneJoint, item: Pose, on: Pose | undefined): Joint {
  const back = on ? turnBy(on.rotation).invert() : new Quaternion();
  const turn = back.clone().multiply(turnBy(item.rotation));
  const from = new Vector3().copy(item.position).sub(on ? new Vector3().copy(on.position) : new Vector3()).applyQuaternion(back);
  const pivots = 'pivot' in joint;
  return {
    id: joint.id, name: joint.id, type: pivots ? 'revolute' : 'slider', classcadConstraint: '', partIds: [], axis: new Vector3(...joint.axis).applyQuaternion(turn).toArray(),
    // Its stops and its weight hold it back, and not the hand.
    minM: -Infinity, maxM: Infinity, defaultM: 0, ...(pivots && { pivotM: new Vector3(...(joint.atM ?? [0, 0, 0])).applyQuaternion(turn).add(from).toArray() }),
  };
}

/** The physics world of one run, and the things it moves. */
export function Things({ scene, playing, onEnd, onTake, viewResetKey, onCameraMoved }: Omit<Props, 'theme'>) {
  const b3: Box3D = use(loadBox3D());
  const invalidate = useThree((state) => state.invalidate);
  const play = useRef<ScenePlay>(null);
  const groups = useRef(new Map<string, Group>());
  const room = useRef<Group>(null);
  const [shot, setShot] = useState<ReturnType<ScenePlay['shot']>>(null);
  const [failed, setFailed] = useState<unknown>(null);
  // Only what goes wrong while it renders gets to the boundary, that says so.
  if (failed) throw failed;

  useLayoutEffect(() => {
    const made = createScenePlay(b3, scene);
    play.current = made;
    for (const { id } of scene.items) moveTo(groups.current.get(id), made.pose(id));
    invalidate();
    return () => {
      play.current = null;
      made.destroy();
    };
  }, [b3, scene, invalidate]);

  const unspentS = useRef(0);
  const fresh = useRef(true);
  const ended = useRef(false);
  useEffect(() => {
    fresh.current = true;
    invalidate();
  }, [playing.on, invalidate]);
  useFrame((_, deltaS) => {
    const now = play.current;
    if (!now || !playing.on) return;
    // After a rest, the time since the last frame is the rest.
    unspentS.current = fresh.current ? STEP_S : Math.min(unspentS.current + deltaS * (playing.slow ? SLOW : 1), MAX_FRAME_S);
    fresh.current = false;
    try {
      for (; unspentS.current >= STEP_S && !now.done(); unspentS.current -= STEP_S) now.step();
    } catch (error) {
      play.current = null;
      return setFailed(error);
    }
    for (const { id } of scene.items) moveTo(groups.current.get(id), now.pose(id));
    if (now.shot() !== shot) setShot(now.shot());
    if (!now.done()) return invalidate();
    if (ended.current) return;
    ended.current = true;
    onEnd(now.report());
  }, -1);

  /** The joints that the user may take, by the item that one takes them by. */
  const inHand = useMemo(() => {
    const poseOf = (id: string): Pose => {
      const { atM: [x, y, z], turnDeg } = scene.items.find((item) => item.id === id)!;
      const turn = turnOf(turnDeg);
      return { position: { x, y, z }, rotation: { x: turn.x, y: turn.y, z: turn.z, w: turn.w } };
    };
    return new Map(scene.items.flatMap(({ id }) => {
      const joint = jointInHand(scene.joints, id);
      return joint ? [[id, asDragged(joint, poseOf(movedBy(joint)), joint.on === undefined ? undefined : poseOf(joint.on))] as const] : [];
    }));
  }, [scene]);
  /** How far from its axis the joint was taken. */
  const reachM = useRef(0);
  const { take, hoverIn, hoverOut } = useJointDrag({
    onTake({ id, axis, pivotM }, at) {
      const { on } = scene.joints.find((joint) => joint.id === id)!;
      const frame = on === undefined ? room.current : groups.current.get(on);
      if (!frame || !play.current) return null;
      const arm = frame.worldToLocal(at.clone()).sub(new Vector3(...(pivotM ?? [0, 0, 0])));
      reachM.current = arm.cross(new Vector3(...axis).normalize()).length();
      return { value: play.current.jointValue(id), frame };
    },
    onDrag({ id }, value) {
      if (!play.current) return;
      if (ended.current || !playing.on) fresh.current = true;
      ended.current = false;
      play.current.hold(id, value, reachM.current);
      onTake();
      invalidate();
    },
    onLetGo: ({ id }) => play.current?.letGo(id),
  });

  return (
    <group ref={room}>
      <CameraRig scene={scene} shot={shot} viewResetKey={viewResetKey} onMoved={onCameraMoved} />
      {scene.items.map((item) => {
        const joint = inHand.get(item.id);
        return (
          <group
            key={item.id}
            name={item.id}
            ref={(group) => {
              if (group) groups.current.set(item.id, group);
              else groups.current.delete(item.id);
            }}
            {...(joint ? { onPointerDown: take(joint), onPointerOver: hoverIn, onPointerOut: hoverOut } : inHand.size > 0 && { onPointerDown: stopHere, onPointerOver: stopHere })}
          >
            <Looks item={item} lit={scene.lights.find(({ on, lumens }) => on === item.id && lumens > 0)} solid={inHand.size > 0} />
            {scene.lights.map((light, i) => light.on === item.id && <SceneLamp key={light.id} light={light} index={i} day={scene.daylight ?? 1} shade={hasShade(item)} />)}
            {scene.traces.map((trace) => trace.on === item.id && <Ink key={trace.id} trace={trace} play={play} />)}
          </group>
        );
      })}
      {scene.traces.map((trace) => trace.on === 'floor' && <Ink key={trace.id} trace={trace} play={play} />)}
      {scene.lights.map((light, i) => light.on === undefined && <SceneLamp key={light.id} light={light} index={i} day={scene.daylight ?? 1} />)}
    </group>
  );
}

/** What is in front hides from the pointer what can be taken behind it. */
const stopHere = (event: ThreeEvent<PointerEvent>) => event.stopPropagation();

const INK = { color: '#23272F', widthM: 0.0015, /** Over what it is on, for the eye to have it in front. */ liftM: 1e-4 };
const ONE = { piece: new PlaneGeometry(1, 1), end: new CircleGeometry(0.5, 12) };

/** The line that a trace has left so far: a strip for each piece, and a disc where two of them meet. */
function Ink({ trace: { id, color = INK.color, widthM = INK.widthM }, play }: { trace: SceneTrace; play: RefObject<ScenePlay | null> }) {
  const pieces = useRef<InstancedMesh>(null);
  const ends = useRef<InstancedMesh>(null);
  const drawn = useRef(0);
  useFrame(() => {
    const points = play.current?.ink(id) ?? [];
    const [strips, discs] = [pieces.current!, ends.current!];
    // The last one of before may have gone on.
    const from = Math.max(0, Math.min(drawn.current, points.length) - 1);
    if (points.length === drawn.current && points.length === 0) return;
    for (let i = from; i < points.length; i++) {
      const { at, out, starts } = points[i]!;
      const last = starts ? at : points[i - 1]!.at;
      const along = at.clone().sub(last);
      const lengthM = along.length();
      if (lengthM > 0) along.divideScalar(lengthM);
      else along.crossVectors(out, Math.abs(out.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)).normalize();
      const turn = new Matrix4().makeBasis(along, out.clone().cross(along), out);
      const place = (x: number, y: number, middle: Vector3) => turn.clone().scale(new Vector3(x, y, 1)).setPosition(middle.addScaledVector(out, INK.liftM));
      strips.setMatrixAt(i, place(lengthM, widthM, at.clone().lerp(last, 0.5)));
      discs.setMatrixAt(i, place(widthM, widthM, at.clone()));
    }
    for (const mesh of [strips, discs]) {
      mesh.count = points.length;
      mesh.instanceMatrix.addUpdateRange(from * 16, (points.length - from) * 16);
      mesh.instanceMatrix.needsUpdate = true;
    }
    drawn.current = points.length;
  });
  const material = <meshStandardMaterial color={color} roughness={0.9} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} />;
  return (
    <>
      <instancedMesh ref={pieces} args={[ONE.piece, undefined, MOST_POINTS]} count={0} frustumCulled={false} raycast={noHit} receiveShadow>{material}</instancedMesh>
      <instancedMesh ref={ends} args={[ONE.end, undefined, MOST_POINTS]} count={0} frustumCulled={false} raycast={noHit} receiveShadow>{material}</instancedMesh>
    </>
  );
}

/** Of the shadows of each lamp. Layer 0 is what the camera sees. */
const layerOf = (lamp: number) => 1 + lamp;

/** Light goes through it: it shines with its lamp, and does not stand in its way. */
const letsThrough = ({ look }: Piece): boolean => ('material' in look ? look.material.optics !== undefined : (look.glow ?? 0) > 0 || (look.opacity ?? 1) < 1);
/** Around a lamp, it is the shade that shines, and not a point: without this, the foot of the lamp throws a black disc around itself. */
export const hasShade = ({ pieces }: LoadedItem): boolean => pieces.some(letsThrough);

/** The far side of things is drawn for a shadow, and a wide blur looks past it: for a shade, it is the near side. */
const nearSideForShades: Object3D['onBeforeShadow'] = (_renderer, _object, _camera, shadowCamera, _geometry, depthMaterial) => {
  if (shadowCamera.userData.shade) depthMaterial.side = FrontSide;
};

/** `shadow`: of what is on its own layer, of all that is seen, or none. */
export function SceneLamp({ light: { atM, kelvin, lumens }, index, day, shadow = 'layer', shade = false }: { light: SceneLight; index: number; day: number; shade?: boolean; shadow?: 'layer' | 'all' | 'none' }) {
  const color = useMemo(() => new Color(...lightColor(kelvin)), [kelvin]);
  const intensity = lumens * (PER_LUMEN.night + (PER_LUMEN.day - PER_LUMEN.night) * day);
  return (
    <pointLight
      ref={(light: PointLight | null) => {
        if (!light) return;
        light.shadow.camera.layers.set(shadow === 'layer' ? layerOf(index) : 0);
        light.shadow.camera.userData.shade = shade;
      }}
      name="lamp" position={atM} color={color} intensity={intensity} castShadow={lumens > 0 && shadow !== 'none'}
      shadow-mapSize={shade ? [SOFT_MAP, SOFT_MAP] : [512, 512]} shadow-radius={shade ? SOFT * SOFT_MAP : 4} shadow-bias={-0.0005} shadow-normalBias={0.004} shadow-camera-near={0.01} shadow-camera-far={12}
    />
  );
}

/** What is seen of an item. `off`: its lamp does not shine, and nothing of it glows. `solid`: the pointer stops at it. */
export function Looks({ item, lit, off = false, solid = false }: { item: LoadedItem; lit: SceneLight | undefined; off?: boolean; solid?: boolean }) {
  return item.pieces.map((piece, i) => piece.seen && <PieceMesh key={i} piece={piece} lit={lit} off={off} solid={solid} />);
}

function PieceMesh({ piece, lit, off, solid }: { piece: Piece; lit: SceneLight | undefined; off: boolean; solid: boolean }) {
  const { geometry, look } = piece;
  const lets = letsThrough(piece);
  const material = useMemo(() => {
    if ('material' in look) {
      const made = createPartMaterial(look.material, geometry);
      if (lets && lit) {
        made.emissive.set(look.material.color).multiply(new Color(...lightColor(lit.kelvin)));
        made.emissiveIntensity = 0.75;
      }
      return made;
    }
    const { color = PLAIN, roughness = 0.8, glow = 0, opacity = 1 } = look;
    return new MeshStandardMaterial({ color, roughness, emissive: color, emissiveIntensity: off ? 0 : glow, opacity, transparent: opacity < 1, depthWrite: opacity === 1 });
  }, [look, geometry, lets, lit, off]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh
      ref={(mesh) => {
        if (mesh && !lets) for (let k = 0; k < 4; k++) mesh.layers.enable(layerOf(k));
      }}
      onBeforeShadow={nearSideForShades}
      geometry={geometry} material={material} castShadow={!('opacity' in look && (look.opacity ?? 1) < 1)} receiveShadow {...(!solid && { raycast: noHit })}
    />
  );
}

/** Width over height for which a scene gives its cameras: a narrower view steps back. */
const POSE_ASPECT = 1.25;
const GLIDE_S = 0.7;

/** Where to look from when the scene does not say: at all that is not nailed to the room. */
function cameraFor(scene: LoadedScene): SceneCamera {
  if (scene.camera) return scene.camera;
  const box = new Box3();
  for (const { atM, body, pieces } of scene.items) {
    if (body === 'ghost') continue;
    for (const { geometry } of pieces) {
      geometry.computeBoundingBox();
      box.union(geometry.boundingBox!.clone().translate(new Vector3(...atM)));
    }
  }
  if (box.isEmpty()) box.setFromCenterAndSize(new Vector3(0, 0.5, 0), new Vector3(1, 1, 1));
  const [center, size] = [box.getCenter(new Vector3()), box.getSize(new Vector3())];
  return { fromM: center.clone().addScaledVector(new Vector3(0.6, 0.45, 1).normalize(), Math.max(0.6, size.length() * 1.5)).toArray(), lookAtM: center.toArray() };
}

/** Goes to the cameras of the scene, until the user takes the view. */
function CameraRig({ scene, shot, viewResetKey, onMoved }: { scene: LoadedScene; shot: ReturnType<ScenePlay['shot']>; viewResetKey: number; onMoved: (moved: boolean) => void }) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const { width, height } = useThree((state) => state.size);
  const taken = useRef(false);
  const glide = useRef<{ from: CameraPose; to: CameraPose; forS: number; sinceS: number } | null>(null);
  const placed = useRef(false);
  const first = useMemo(() => cameraFor(scene), [scene]);
  const { fromM, lookAtM } = shot?.camera ?? first;

  useEffect(() => {
    taken.current = false;
    onMoved(false);
  }, [viewResetKey, onMoved]);

  useEffect(() => {
    if (taken.current || !controls.current || !(camera instanceof PerspectiveCamera) || height === 0) return;
    const target = new Vector3(...lookAtM);
    const position = target.clone().addScaledVector(new Vector3(...fromM).sub(target), Math.max(1, POSE_ASPECT / (width / height)));
    const to = { position, target };
    if (placed.current) glide.current = { from: { position: camera.position.clone(), target: controls.current.target.clone() }, to, forS: shot?.forS ?? GLIDE_S, sinceS: 0 };
    else goHome(controls.current, to);
    placed.current = true;
    invalidate();
  }, [camera, fromM, lookAtM, shot, width, height, viewResetKey, invalidate]);

  useFrame((_, deltaS) => {
    const now = glide.current;
    if (!now || !controls.current) return;
    now.sinceS += Math.min(deltaS, MAX_FRAME_S);
    const share = now.forS > 0 ? easeInOutCubic(Math.min(1, now.sinceS / now.forS)) : 1;
    goHome(controls.current, { position: now.from.position.clone().lerp(now.to.position, share), target: now.from.target.clone().lerp(now.to.target, share) });
    if (share >= 1) glide.current = null;
    else invalidate();
  }, -2);

  return (
    <OrbitControls
      ref={controls} makeDefault enableDamping dampingFactor={0.09} minDistance={0.2} maxDistance={12} maxPolarAngle={Math.PI / 2 - 0.02}
      onStart={() => {
        glide.current = null;
        taken.current = true;
        onMoved(true);
      }}
    />
  );
}
