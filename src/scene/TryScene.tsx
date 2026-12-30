import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import type { Box3D } from 'box3d-wasm/standard';
import { Hand, Play, X } from 'lucide-react';
import { use, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Box3, MeshStandardMaterial, Raycaster, Vector2, Vector3, type BufferGeometry, type Group } from 'three';
import { carrierOf, jointNoun, type ActorClip, type HardwareItem, type Joint, type LoadZone, type Part, type TryActor, type TryIt, type Vec3, type WallMaterialId } from '../model/assemblySchema';
import type { Assembly } from '../model/loadAssembly';
import type { LoadedPlace } from '../model/loadPlace';
import { OBJECT, type SceneCamera } from '../model/sceneFile';
import { isWallAnchor } from '../model/wallMount';
import { createWorkshopWorld, loadBox3D, STEP_S, type Options, type Pose, type WorkshopWorld } from '../physics/box3dWorld';
import {
  computeNudgeImpulse,
  shakePulses,
  TEST_LOAD_KG,
  weightLayout,
  type Pulse,
  type PushDirection,
} from '../physics/physicsSetup';
import type { ReadyHand } from '../physics/handPlay';
import { HANG_M } from '../physics/wallAnchorPhysics';
import { ActorRig, OnLid } from './ActorRig';
import { goHome, type CameraPose } from './cameraHome';
import { REDUCED_MOTION } from './BuildScene';
import { ContactShadow } from './ContactShadow';
import { DRAG_PX, startJointDrag, type JointDrag } from './DirectJointDrag';
import { Engraved } from './Engraved';
import { HandRig } from './HandRig';
import { HardwareItems } from './HardwareItems';
import { Lamp, LampShadows, useShining, WallColors, WallsLight, type LampView, type Shining } from './Lamps';
import { heatGeometry } from './heatGeometry';
import { usePalette } from './palette';
import { PartMesh } from './PartMesh';
import { Pin, PinLayout, usePinBoard } from './Pins';
import { dayIn, DUSK, PlaceAround } from './PlaceAround';
import { Room, WorkTop } from './Room';
import { modelBounds } from './section';
import { Tag } from './ToolAtWork';
import { TryWall } from './TryWall';
import { SIZES_OVER_M } from './wallGeometry';
import { WeightBlock } from './WeightBlock';

export type Push = { id: number; direction: PushDirection | 'shake'; multiplier?: number; /** How long after the last load it comes, in seconds of the physics world. */ afterLoadS?: number };

export type TrySceneProps = {
  assembly: Assembly;
  /** Changing it starts the world again. */
  resetKey: number;
  loadKg: number;
  zone: LoadZone | undefined;
  heatmap: boolean;
  /** Parts taken out to make room for the load. */
  removed: Set<string>;
  /** Where each joint is wanted: meters for a slider, radians for a revolute one. */
  openings: Record<string, number>;
  push: Push | null;
  /** The actions pinned on the model. */
  pins: boolean;
  /** The scenery that gives the scale. */
  room: boolean;
  /** Which scenery: a bedroom, unless the manifest asks for the top of a workbench. */
  environment?: TryIt['environment'];
  /** The described place it stands in, instead of a scenery. */
  place?: LoadedPlace | null;
  /** What happens there, from the next `resetKey` on. */
  script?: Options['script'];
  /** The hand of the scenario on stage. It comes with its `script`, and does what it has to do in the physics. */
  hand?: ReadyHand | null;
  /** Another camera of the place, as its events ask for it. */
  onShot?: (shot: { camera: SceneCamera; forS: number } | null) => void;
  /** Who uses the piece, and what it does now. */
  actor?: TryActor | null;
  clip?: ActorClip;
  onToggleJoint: (jointId: string) => void;
  /** A joint is taken by hand, and goes where the pointer goes: meters for a slider, radians for a revolute one. */
  onDragJoint?: (jointId: string, value: number) => void;
  /** It was let go nearly closed, and goes the rest of the way by itself. */
  onSnapJoint?: (jointId: string) => void;
  /** While something is held, the view must not turn. */
  onDragging?: (dragging: boolean) => void;
  /** Drops the test load, or takes away the one that is there. */
  onToggleLoad: () => void;
  onPushFromSide: () => void;
  onTilt: (degrees: number) => void;
  /** The hand of the scenario has the piece in its fingers, or not any more. */
  onHeld?: (held: boolean) => void;
  /** Hangs the piece on this wall; without it, the piece stands on the floor. */
  wall?: WallMaterialId;
  /** The first of its anchors has come out: it falls. */
  onPullOut?: () => void;
  /** For a model with lamps: how they are set, and the light of the room. */
  lamps?: LampView;
};

/** Longest time a frame catches up with, so that a stall does not freeze the page any longer. */
const MAX_FRAME_S = 0.25;
/** After the last act of a hand, for one who wants no movement. */
const REST_S = 1;

export default function TryScene(props: TrySceneProps) {
  const b3 = use(loadBox3D());
  const bounds = modelBounds(props.assembly.geometries);
  const { place, lamps } = props;
  const dark = lamps?.dark === true;
  // At nightfall, the view gets used to the dark as it does with the lights off.
  const dusk = place && !lamps?.walls && dayIn(place, dark) < DUSK;
  const shining = useShining(props.assembly, lamps && (dusk ? { ...lamps, dark: true } : lamps));
  // The wall of the room is the one the piece hangs on.
  if (props.wall) bounds.min.z = props.assembly.manifest.wallMount!.wallZ + ROOM_WALL_M;
  // Taking the drawer in or out changes the bodies, so it starts the world again too. Other anchors are new ones.
  const { anchorsM, anchorSize } = props.assembly.manifest.wallMount ?? {};
  return (
    <>
      <World key={`${props.resetKey}-${props.removed.size}-${props.wall}-${anchorsM?.length}-${anchorSize}-${place ? 'in' : 'out'}`} b3={b3} shining={shining} {...props} />
      {shining && <LampShadows shining={shining} />}
      {props.room && !place && (props.environment === 'workbench' ? <WorkTop bounds={bounds} /> : <Room bounds={bounds} />)}
    </>
  );
}

/** The room puts its own wall this far behind a piece on the floor; here just behind the other one. */
const ROOM_WALL_M = 0.047;
const ALL_HELD: readonly boolean[] = [];

/** Height of the dummy of the kit. */
const DUMMY_M = 1.75;
/** Of the pin of the push, as a share of the height of the piece: under the top, above the open drawer. */
const PUSH_PIN_HEIGHT = 0.94;
/** Height of the weights, so that the pin stands on them. */
const WEIGHTS_M = 0.11;

const isOpen = (joint: Joint, openings: Record<string, number>) =>
  (openings[joint.id] ?? joint.defaultM) > (joint.minM + joint.maxM) / 2;

/** The middle of the face that leads the way when a joint opens: for a lid or a door, the one farthest from its pin. */
function faceOf(joint: Joint, { geometries }: Assembly): [number, number, number] {
  const box = new Box3();
  for (const id of joint.partIds) box.union(geometries.get(id)!.boundingBox!);
  const half = box.getSize(new Vector3()).multiplyScalar(0.5);
  const center = box.getCenter(new Vector3());
  const axis = new Vector3(...joint.axis).normalize();
  if (joint.type === 'slider') return center.add(half.multiply(axis)).toArray();
  const away = center.clone().sub(new Vector3(...joint.pivotM!));
  away.addScaledVector(axis, -away.dot(axis));
  const far = [0, 1, 2].reduce((best, i) => (Math.abs(away.getComponent(i)) > Math.abs(away.getComponent(best)) ? i : best), 0);
  return center.setComponent(far, center.getComponent(far) + Math.sign(away.getComponent(far)) * half.getComponent(far)).toArray();
}

/** Drawers are pulled, lids and doors are opened. */
const openingVerb = ({ type }: Joint) => (type === 'revolute' ? 'Open' : 'Pull');
const NO_HARDWARE: HardwareItem[] = [];

const moveTo = (group: Group | null | undefined, { position, rotation }: Pose) => {
  group?.position.copy(position);
  group?.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
};

type Controls = Parameters<typeof goHome>[0] & { enabled: boolean };
type Held = { joint: Joint; pointerId: number; drag: JointDrag; /** The view when it was taken. */ view: CameraPose | null };

/**
 * Takes what a joint moves with the mouse or a finger. The first pixels may still be a click, or the first finger of a
 * pinch: the view is only stopped once the hand really goes somewhere, and is put back where it was.
 */
function useJointDrag({ frame, values, onDragJoint, onSnapJoint, onDragging }: {
  frame: RefObject<Group | null>;
  values: RefObject<Record<string, number>>;
} & Pick<TrySceneProps, 'onDragJoint' | 'onSnapJoint' | 'onDragging'>) {
  const { gl, camera } = useThree();
  const controls = useThree((state) => state.controls) as unknown as Controls | null;
  const held = useRef<Held | null>(null);
  /** A drag also ends in a click, which is not one. */
  const wasDrag = useRef(false);
  const over = useRef(false);
  const asked = useRef({ onDragJoint, onSnapJoint, onDragging, controls });
  asked.current = { onDragJoint, onSnapJoint, onDragging, controls };
  const letGo = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      letGo.current?.();
      document.body.style.cursor = '';
    },
    [],
  );

  const cursor = () => void (document.body.style.cursor = held.current?.drag.dragging() ? 'grabbing' : over.current ? 'grab' : '');
  const rayAt = (x: number, y: number) => {
    const { left, top, width, height } = gl.domElement.getBoundingClientRect();
    const raycaster = new Raycaster();
    raycaster.setFromCamera(new Vector2(((x - left) / width) * 2 - 1, 1 - ((y - top) / height) * 2), camera);
    // The piece may lean, or have slid.
    return raycaster.ray.applyMatrix4(frame.current!.matrixWorld.clone().invert());
  };

  const take = (joint: Joint) => (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    wasDrag.current = false;
    if (held.current || event.button !== 0 || !frame.current) return;
    const { clientX: x, clientY: y, pointerId } = event.nativeEvent;
    const { controls: view } = asked.current;
    held.current = {
      joint, pointerId,
      drag: startJointDrag(joint, { value: values.current[joint.id] ?? joint.defaultM, point: frame.current.worldToLocal(event.point.clone()), ray: rayAt(x, y), x, y }),
      view: view && { position: camera.position.clone(), target: view.target.clone() },
    };

    const move = (next: PointerEvent) => {
      const now = held.current;
      if (!now || next.pointerId !== now.pointerId) return;
      const before = now.drag.dragging();
      const value = now.drag.move(next.clientX, next.clientY, rayAt(next.clientX, next.clientY));
      if (value === null) return;
      if (!before) {
        const { controls: turning, onDragging: say } = asked.current;
        if (turning) {
          turning.enabled = false;
          if (now.view) goHome(turning, now.view);
        }
        say?.(true);
        cursor();
      }
      asked.current.onDragJoint?.(now.joint.id, value);
    };
    const end = (keep: boolean) => {
      const now = held.current;
      stop();
      if (!now) return;
      try {
        gl.domElement.releasePointerCapture(now.pointerId);
      } catch {
        // The pointer has already gone.
      }
      if (!now.drag.dragging()) {
        // The hand trembles on a click: the view does not follow.
        const { controls: turned } = asked.current;
        if (turned && now.view) goHome(turned, now.view);
        return;
      }
      const { controls: turning, onDragging: say, onDragJoint: go, onSnapJoint: snap } = asked.current;
      wasDrag.current = true;
      if (turning) turning.enabled = true;
      say?.(false);
      const result = now.drag.release();
      if (!keep || result.kind !== 'drag' || !result.closed) return;
      go?.(now.joint.id, result.value);
      snap?.(now.joint.id);
    };
    const up = (last: PointerEvent) => void (last.pointerId === held.current?.pointerId && end(last.type === 'pointerup'));
    /** Two fingers are for the view, as long as nothing has moved. */
    const second = (other: PointerEvent) => void (other.pointerId !== held.current?.pointerId && !held.current?.drag.dragging() && stop());
    // It bubbles up to here from the canvas, and from what is around it, where the controls of the view take the pointer.
    const listeners = { pointermove: move, pointerup: up, pointercancel: up, lostpointercapture: up, pointerdown: second };
    const stop = () => {
      held.current = null;
      letGo.current = null;
      for (const [name, listener] of Object.entries(listeners)) window.removeEventListener(name, listener as EventListener);
      cursor();
    };
    letGo.current = () => end(false);
    for (const [name, listener] of Object.entries(listeners)) window.addEventListener(name, listener as EventListener);
    try {
      // So that it goes on outside of the view, and over the panel.
      gl.domElement.setPointerCapture(pointerId);
    } catch {
      // The pointer has already gone.
    }
  };

  const hover = (on: boolean) => (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    over.current = on;
    cursor();
  };
  return { take, wasDrag, hoverIn: hover(true), hoverOut: hover(false) };
}

/** What stays in place hides what is behind it from the pointer too. */
const stopHere = (event: { stopPropagation: () => void }) => event.stopPropagation();

function World(props: TrySceneProps & { b3: Box3D; shining: Shining | null }) {
  const { b3, assembly, loadKg, zone, removed, openings, push, actor, onToggleJoint, onTilt, wall, onPullOut, shining, place, onShot } = props;
  const { manifest } = assembly;
  const invalidate = useThree((state) => state.invalidate);
  const joints = useMemo(() => manifest.joints.filter((joint) => !joint.partIds.some((id) => removed.has(id))), [manifest, removed]);
  const frameParts = useMemo(() => {
    const moving = new Set(joints.flatMap((joint) => joint.partIds));
    return manifest.parts.filter((part) => !moving.has(part.id) && !removed.has(part.id));
  }, [manifest, joints, removed]);
  /** By the joint that carries it; null for what stays on the frame. What is on a part that was taken out has gone with it. */
  const hardware = useMemo(() => {
    const items = (manifest.hardware ?? NO_HARDWARE).filter((item) => (!item.attachToPartId || !removed.has(item.attachToPartId)) && (wall || !isWallAnchor(item)));
    const carried = new Map<string | null, HardwareItem[]>();
    for (const item of items) {
      const carrier = carrierOf(manifest, item);
      carried.set(carrier, [...(carried.get(carrier) ?? []), item]);
    }
    return carried;
  }, [manifest, removed, wall]);
  /** Where the physics has each joint, for the rails, the leaves and the hand. */
  const jointValues = useRef<Record<string, number>>({});
  const weights = useMemo(() => (zone ? weightLayout(loadKg, zone) : []), [loadKg, zone]);

  const world = useRef<WorkshopWorld>(null);
  const frameGroup = useRef<Group | null>(null);
  /** Moving groups keyed by joint id (kept separate from `frameGroup`). */
  const bodyGroups = useRef(new Map<string, Group>());
  const weightGroups = useRef<(Group | null)[]>([]);

  // The world is made with the openings of that moment; the effect below follows the next ones.
  const startOpenings = useRef(openings);
  /** Of the moment it was made too: what ends the play does not start it again. */
  const startScript = useRef(props.script);
  const [hand] = useState(() => (props.script && !wall ? (props.hand ?? null) : null));
  const handGroups = useRef(new Map<string, Group>());
  const placeGroups = useRef(new Map<string, Group>());
  const shot = useRef<{ camera: SceneCamera; forS: number } | null>(null);
  useLayoutEffect(() => {
    const made = createWorkshopWorld(b3, assembly, { removed, openings: startOpenings.current, wall, place, script: startScript.current, hand });
    world.current = made;
    // The end of the movement, without it.
    if (hand && window.matchMedia(REDUCED_MOTION).matches) for (let step = 0; made.hand!.busy() && step * STEP_S < made.hand!.lastS + REST_S; step++) made.step();
    if (place && made.stage) for (const { id } of place.items) moveTo(placeGroups.current.get(id), made.stage.pose(id));
    onShot?.((shot.current = null));
    return () => {
      world.current = null;
      made.destroy();
    };
  }, [b3, assembly, removed, wall, place, hand, onShot]);

  /** Which anchors are out, for what they leave in the wall. */
  const [torn, setTorn] = useState(ALL_HELD);
  /** Off its wall, nothing on the piece is where its pins say, and its top carries nothing any more. */
  const fallen = torn.includes(true);
  const pins = props.pins && !fallen;
  const heatmap = props.heatmap && !fallen;
  /** How many were out at the last frame: several frames may pass before React draws again. */
  const outBefore = useRef(0);
  const wallAnchors = useMemo(() => {
    const { wallMount } = manifest;
    return wallMount && wall ? wallMount.anchorsM.map(([x, y, z]): Vec3 => [x, y + HANG_M - wallMount.bottomEdgeY, z]) : [];
  }, [manifest, wall]);

  /** Of the physics world, since the weights were dropped. Once all is at rest, it is long enough. */
  const sinceLoadS = useRef(Infinity);
  useLayoutEffect(() => {
    world.current?.setWeights(weights);
    sinceLoadS.current = 0;
    invalidate();
  }, [weights, removed, invalidate]);

  useEffect(() => {
    for (const joint of joints) world.current?.setJointValue(joint.id, openings[joint.id] ?? joint.defaultM);
    invalidate();
  }, [joints, openings, invalidate]);

  // Only a push made in this world counts, not the last one of the world before a reset.
  const lastPush = useRef(push?.id);
  /** Pulses still to come, in seconds of the physics world: a slow computer shakes slower, not less. */
  const pulses = useRef<Pulse[]>([]);
  useEffect(() => {
    if (!push || push.id === lastPush.current) return;
    lastPush.current = push.id;
    const excluded = { excludeParts: removed, multiplier: push.multiplier };
    pulses.current.push(
      ...(push.direction === 'shake'
        ? shakePulses(manifest, loadKg, excluded)
        : [{ atS: Math.max(0, (push.afterLoadS ?? 0) - sinceLoadS.current), impulse: computeNudgeImpulse(manifest, push.direction, excluded) }]),
    );
    invalidate();
  }, [push, manifest, loadKg, removed, invalidate]);

  const unspentS = useRef(0);
  const resting = useRef(true);
  const shownTilt = useRef(-1);
  const shownHeld = useRef<boolean | null>(null);
  useFrame((_, deltaS) => {
    const physics = world.current;
    if (!physics) return;
    // Frames are drawn on demand: after a rest, the time since the last one is the rest, not time to catch up with.
    unspentS.current = resting.current ? STEP_S : Math.min(unspentS.current + deltaS, MAX_FRAME_S);
    for (; unspentS.current >= STEP_S; unspentS.current -= STEP_S) {
      for (const { atS, impulse } of pulses.current) if (atS <= 0) physics.push(impulse);
      pulses.current = pulses.current.filter(({ atS }) => atS > 0).map((pulse) => ({ ...pulse, atS: pulse.atS - STEP_S }));
      physics.step();
      sinceLoadS.current += STEP_S;
    }
    if (!physics.isAwake()) sinceLoadS.current = Infinity;
    resting.current = !physics.isAwake() && pulses.current.length === 0;

    moveTo(frameGroup.current, physics.framePose());
    for (const { id } of joints) {
      moveTo(bodyGroups.current.get(id), physics.jointPose(id));
      jointValues.current[id] = physics.jointValue(id);
    }
    if (physics.hand) for (const [bone, group] of handGroups.current) moveTo(group, physics.hand.pose(bone));
    physics.weightPoses().forEach((pose, i) => moveTo(weightGroups.current[i], pose));

    if (place && physics.stage) {
      for (const { id } of place.items) if (id !== OBJECT) moveTo(placeGroups.current.get(id), physics.stage.pose(id));
      const next = physics.stage.shot();
      if (next !== shot.current) onShot?.((shot.current = next));
    }

    const out = physics.anchorsHeld().map((held) => !held);
    const outNow = out.filter(Boolean).length;
    if (outNow > outBefore.current) {
      if (outBefore.current === 0) onPullOut?.();
      outBefore.current = outNow;
      setTorn(out);
    }

    const tilt = Math.round(physics.tiltDeg() * 10) / 10;
    if (tilt !== shownTilt.current) onTilt((shownTilt.current = tilt));
    const isHeld = physics.hand?.holds() ?? false;
    if (isHeld !== shownHeld.current) props.onHeld?.((shownHeld.current = isHeld));
    if (!resting.current) invalidate();
    // Before the pins, which are placed on what has just moved.
  }, -1);

  const { take, wasDrag, hoverIn, hoverOut } = useJointDrag({ ...props, frame: frameGroup, values: jointValues });
  const board = usePinBoard();
  const bounds = useMemo(() => modelBounds(assembly.geometries), [assembly]);
  // What it holds may have been taken out for a load: then it is not there either.
  const holds = actor?.followJointId;
  // Nobody holds on to what falls.
  const rig = actor && !fallen && (!holds || joints.some(({ id }) => id === holds)) && <ActorRig actor={actor} clip={props.clip ?? actor.clip} />;
  const clip = props.clip ?? actor?.clip;
  const upright = (one?: ActorClip) => one === 'Idle' || one === 'Reach';
  const measured = actor?.assetId === 'workshop-dummy' && upright(actor.clip) && upright(clip) ? actor : null;
  /** The dummy on the seat is the load: the blocks are still there for the physics, and not shown inside of it. */
  const seated = actor?.assetId === 'workshop-dummy' && clip === 'Sit';
  const keepGroup = (id: string) => (group: Group | null) => {
    if (group) bodyGroups.current.set(id, group);
    else bodyGroups.current.delete(id);
  };
  const partMesh = (part: Part) => {
    const glowing = shining?.meshes?.get(part.id);
    if (glowing && props.lamps!.walls) return <WallColors key={part.id} partId={part.id} geometry={glowing} />;
    return (
      <PartMesh
        key={part.id}
        partId={part.id}
        geometry={assembly.geometries.get(part.id)!}
        material={manifest.materials[part.materialId]!}
        shines={glowing && { geometry: glowing, lamps: shining!.colors }}
      >
        <Engraved manifest={manifest} part={part} />
      </PartMesh>
    );
  };
  /** Each lamp goes along with the part it is in. */
  const lampsOn = (joint: Joint | null) =>
    shining?.lights.map(({ id, partId }, i) =>
      (joints.find(({ partIds }) => partId !== undefined && partIds.includes(partId)) ?? null) === joint ? <Lamp key={id} index={i} shining={shining} /> : null,
    );
  const hardwareOn = (carrier: string | null) => <HardwareItems items={hardware.get(carrier) ?? NO_HARDWARE} joints={joints} values={jointValues} />;

  return (
    <>
      {hand && <HandRig side={hand.script.side ?? 'right'} scale={hand.script.scale ?? 1} groups={handGroups} />}
      {place && <PlaceAround place={place} dark={props.lamps?.dark === true} lamps={shining !== null} groups={placeGroups} />}
      {wall && <TryWall wall={wall} wallZ={manifest.wallMount!.wallZ} anchors={wallAnchors} torn={torn} sizesY={bounds.max.y + HANG_M - manifest.wallMount!.bottomEdgeY + SIZES_OVER_M} />}
      <group ref={frameGroup} onPointerDown={stopHere} onPointerOver={stopHere} onClick={stopHere}>
        {frameParts.map((part) =>
          heatmap && zone?.partId === part.id ? (
            <HeatPanel key={part.id} geometry={assembly.geometries.get(part.id)!} zone={zone} />
          ) : (
            partMesh(part)
          ),
        )}
        {hardwareOn(null)}
        {lampsOn(null)}
        {shining && <WallsLight shining={shining} />}
        {zone && weights.length > 0 && !seated && (
          <WeightShadows panel={assembly.geometries.get(zone.partId)!} surfaceM={zone.surfaceCenterM[1]} />
        )}
        {/* On the front edge of the left side, near the top where the push acts: the leftmost line of the piece as it is
            seen at first. Farther back, the side is hidden and the dot looks as if it were on the top. */}
        {pins && (
          <Pin
            board={board}
            id="action:push"
            position={[bounds.min.x, bounds.min.y + (bounds.max.y - bounds.min.y) * PUSH_PIN_HEIGHT, bounds.max.z]}
            prefer="left"
            icon={<Play aria-hidden="true" />}
            label="Push from side"
            onPress={props.onPushFromSide}
          />
        )}
        {pins && zone && (
          <Pin
            board={board}
            id="action:load"
            position={[zone.surfaceCenterM[0], zone.surfaceCenterM[1] + (loadKg > 0 ? WEIGHTS_M : 0), zone.surfaceCenterM[2]]}
            prefer="up"
            icon={loadKg > 0 ? <X aria-hidden="true" /> : <Play aria-hidden="true" />}
            label={loadKg > 0 ? 'Clear load' : `Drop ${TEST_LOAD_KG} kg`}
            onPress={props.onToggleLoad}
          />
        )}
      </group>
      {joints.map((joint) => (
        <group
          key={joint.id}
          ref={keepGroup(joint.id)}
          onClick={(event) => {
            event.stopPropagation();
            // A drag that turns the view also ends in a click, and so does one of the drawer.
            if (event.delta < DRAG_PX && !wasDrag.current) onToggleJoint(joint.id);
          }}
          onPointerDown={take(joint)}
          onPointerOver={hoverIn}
          onPointerOut={hoverOut}
        >
          {manifest.parts.filter((part) => joint.partIds.includes(part.id)).map(partMesh)}
          {hardwareOn(joint.id)}
          {lampsOn(joint)}
          {pins && (
            <Pin
              board={board}
              id={`joint:${joint.id}`}
              position={faceOf(joint, assembly)}
              prefer="down"
              icon={<Hand aria-hidden="true" />}
              label={`${isOpen(joint, openings) ? 'Close' : openingVerb(joint)} ${jointNoun(manifest, joint)}`}
              onPress={() => onToggleJoint(joint.id)}
            />
          )}
          {actor && holds === joint.id && (joint.type === 'revolute' ? <OnLid actor={actor} clip={clip} joint={joint} values={jointValues}>{rig}</OnLid> : rig)}
        </group>
      ))}
      {/* Who stands on the floor does not reach a piece on the wall. */}
      {!holds && !wall && rig}
      {measured && !wall && (
        <>
          <group position={[measured.anchorM[0], measured.anchorM[1] + DUMMY_M * (measured.scale ?? 1) + 0.09, measured.anchorM[2]]}>
            <Tag title={`${(DUMMY_M * (measured.scale ?? 1)).toFixed(2)} m`} quiet />
          </group>
          <group position={[bounds.max.x, bounds.max.y, bounds.max.z]}>
            <Tag title={`${Math.round(manifest.boundsMm.height)} mm`} quiet />
          </group>
        </>
      )}
      {weights.map(({ massKg, size, position }, i) => (
        <group
          key={`${zone!.id}-${loadKg}-${i}`}
          ref={(group) => void (weightGroups.current[i] = group)}
          name="weight"
          position={position}
          visible={!seated}
        >
          <WeightBlock massKg={massKg} size={size} />
        </group>
      ))}
      {pins && <PinLayout board={board} avoid="actor" />}
    </>
  );
}

/** The shadow of the weights where they touch the panel. It covers the panel, moves with it, and sees only what is above. */
function WeightShadows({ panel, surfaceM }: { panel: BufferGeometry; surfaceM: number }) {
  const { contact } = usePalette();
  const [center, size] = useMemo(() => {
    panel.computeBoundingBox();
    const box = panel.boundingBox!;
    return [box.getCenter(new Vector3()), box.getSize(new Vector3())];
  }, [panel]);
  return (
    <ContactShadow
      position={[center.x, surfaceM + 0.0008, center.z]}
      width={size.x}
      depth={size.z}
      farM={0.05}
      blurM={0.05}
      opacity={contact}
    />
  );
}

function HeatPanel({ geometry, zone }: { geometry: BufferGeometry; zone: LoadZone }) {
  const heated = useMemo(() => heatGeometry(geometry, zone), [geometry, zone]);
  const material = useMemo(() => new MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }), []);
  useEffect(() => () => heated.dispose(), [heated]);
  useEffect(() => () => material.dispose(), [material]);
  return <mesh name="heat-panel" geometry={heated} material={material} castShadow receiveShadow />;
}
