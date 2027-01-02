import { Environment, Grid, Lightformer, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Color, NeutralToneMapping, PerspectiveCamera, ShaderChunk, ShadowMaterial, Sphere, Vector3, type Box3 } from 'three';
import { KitProvider } from '../kit/useKit';
import type { Assembly } from '../model/loadAssembly';
import { cameraIn } from '../model/placeCamera';
import type { SceneCamera } from '../model/sceneFile';
import { easeInOutCubic } from '../model/stepAnimation';
import { HANG_M } from '../physics/wallAnchorPhysics';
import type { Theme } from '../ui/theme';
import { handOnLid } from '../kit/sidePinch';
import { handBounds } from '../physics/handPlay';
import { actorBounds } from './ActorRig';
import { BuildScene, REDUCED_MOTION, type Highlight } from './BuildScene';
import { type CameraPose, distanceToFit, freeCamera, goHome, isAway, limitCamera, VIEW_DIRECTION, viewOfActor } from './cameraHome';
import { ContactShadow } from './ContactShadow';
import { InspectScene } from './InspectScene';
import { ReleaseGeometries } from './modelGeometry';
import { atNight, PaletteProvider, PALETTES, usePalette } from './palette';
import { explodedBounds, modelBounds, sweptBounds, type SectionAxis } from './section';
import { shotOf, shotOfMarks, type Shot } from './stageCamera';
import { TimelineBuildScene, type StageView } from './TimelineBuildScene';
import { SIZES_OVER_M } from './wallGeometry';
import type { TrySceneProps } from './TryScene';

// Box3D and the ClassCAD view are only loaded when they are shown.
const TryScene = lazy(() => import('./TryScene'));
const LiveScene = lazy(() => import('./LiveScene'));

export type SceneView =
  | {
      kind: 'build';
      stepIndex: number;
      explode: number;
      showGhost: boolean;
      highlight?: Highlight | null;
      /** Given when a part can be picked. */
      onPick?: (partId: string | null) => void;
      /** The stage of the timeline to play; without it, the assembly step alone. */
      stage?: StageView;
    }
  | ({ kind: 'try'; /** It came off its wall. */ fallen?: boolean } & Omit<TrySceneProps, 'assembly'>)
  | {
      kind: 'inspect';
      axis: SectionAxis;
      percent: number;
      selectedId: string | null;
      onSelect: (partId: string | null) => void;
    }
  | { kind: 'live'; drawingId: string | number };

export type WorkbenchProps = {
  assembly: Assembly;
  view: SceneView;
  /** Changing it brings the camera back. */
  viewResetKey: number;
  /** Says when the camera leaves the default view, and when it is back. */
  onCameraMoved: (moved: boolean) => void;
  theme: Theme;
};

export function Workbench({ assembly, view, viewResetKey, onCameraMoved, theme }: WorkbenchProps) {
  const bounds = useMemo(() => modelBounds(assembly.geometries), [assembly]);
  const { manifest } = assembly;
  const explode = view.kind === 'build' ? view.explode : 0;
  const place = view.kind === 'try' ? (view.place ?? null) : null;
  const framing = view.kind === 'try' && view.wall ? WALL_FRAMING : view.kind === 'try' && (view.actor || view.hand) ? ACTOR_FRAMING : view.kind === 'try' && view.room ? ROOM_FRAMING : FRAMING + ((EXPLODED_FRAMING - FRAMING) * explode) / 100;
  const stage = view.kind === 'build' ? view.stage : undefined;
  const [group, setGroup] = useState(0);
  const [working, setWorking] = useState(false);
  /** The camera that an event of the place asks for. */
  const [placeShot, setPlaceShot] = useState<{ camera: SceneCamera; forS: number } | null>(null);
  const placePose = useMemo(() => {
    const camera = placeShot?.camera ?? place?.camera;
    return place && camera ? cameraIn(place, camera) : undefined;
  }, [place, placeShot]);
  /** A drawer or a door is held: the view stays where it is. */
  const [dragging, setDragging] = useState(false);
  const played = stage?.timeline[stage.index];
  const marks = played?.phase === 'print-bed' ? stage?.print?.shown?.marks : undefined;
  const shot = useMemo(
    (): Shot => (marks && played?.plate && shotOfMarks(assembly, played.plate, marks)) || (stage && played ? shotOf(manifest, stage.plan, played, group, working) : { bounds: null }),
    // The rest of `stage` does not move the camera.
    [assembly, manifest, played, stage?.plan, group, working, marks],
  );
  const trying = view.kind === 'try';
  const hangs = view.kind === 'try' && view.wall !== undefined;
  const fallen = view.kind === 'try' && view.fallen === true;
  // One that stands on the floor is not there when the piece hangs on the wall.
  const actor = view.kind === 'try' && (!hangs || view.actor?.followJointId) ? view.actor : null;
  const hand = view.kind === 'try' && !hangs ? (view.hand ?? null) : null;
  const framed = useMemo(() => {
    const around = shot.bounds ?? explodedBounds(assembly, explode);
    if (trying) {
      // An open lid stands over the piece.
      for (const joint of manifest.joints) {
        if (joint.type !== 'revolute') continue;
        for (const id of joint.partIds) around.union(sweptBounds(assembly.geometries.get(id)!.boundingBox!, joint));
      }
    }
    if (hangs) around.translate(new Vector3(0, HANG_M - manifest.wallMount!.bottomEdgeY, 0));
    if (hangs && !fallen) around.max.y += SIZES_OVER_M + 0.03;
    // All the way down to where it lies, and as far as its load rolls; the dock covers the bottom of the view.
    if (fallen) around.expandByPoint(new Vector3(0, -FALLEN_M.under, manifest.wallMount!.wallZ + FALLEN_M.rolls));
    // All the way of a hand that acts.
    if (hand) around.union(handBounds(hand, manifest.joints));
    if (!actor || hangs) return around;
    // With its actor, wherever the joint takes it.
    const room = actorBounds(actor);
    const joint = manifest.joints.find(({ id }) => id === actor.followJointId);
    around.union(joint ? sweptBounds(room, joint, (angle) => handOnLid(actor, joint, angle)) : room);
    // The dock covers the bottom of the view: the feet of a tall actor stay above it.
    around.min.y -= (around.max.y - around.min.y) * UNDER_DOCK;
    return around;
  }, [shot, assembly, explode, actor, hand, manifest, trying, hangs, fallen]);
  /** A hand is looked at from near: with all of what fits in a hand, and with what is around it on a larger piece. */
  const closeUp = useMemo(() => {
    if (!hand) return null;
    const reach = handBounds(hand, manifest.joints);
    if (bounds.getBoundingSphere(new Sphere()).radius < SMALL_M) {
      // Also where it may be pushed to.
      const pushed = bounds.clone();
      reach.union(pushed);
      for (const act of hand.script.acts) if ('moveM' in act) reach.union(pushed.translate(new Vector3(...act.moveM)));
    } else reach.expandByScalar(AROUND_HAND_M);
    reach.min.y -= (reach.max.y - reach.min.y) * UNDER_DOCK;
    return reach;
  }, [hand, manifest, bounds]);
  // The light looks at the origin: an actor beside the piece is farther from it than the edge of the piece.
  const aside = actor || hand || hangs ? Math.hypot(...[framed.min, framed.max].map(({ x, z }) => Math.max(Math.abs(x), Math.abs(z))), framed.max.y) : 0;
  // What fits in a hand gets a finer shadow.
  const radius = framed.getBoundingSphere(new Sphere()).radius;
  const spread = Math.max(radius < SMALL_M ? 0.3 : 1.1, radius * 1.05, aside);
  const dark = view.kind === 'try' && view.lamps?.dark === true;
  const palette = useMemo(() => {
    const [day, night] = [PALETTES[theme], atNight(PALETTES[theme])];
    if (dark) return night;
    const left = place?.room ? (place.daylight ?? 1) : 1;
    // What is seen where a wall is left out.
    return left < 0.6 ? { ...day, background: `#${new Color(day.background).lerp(new Color(night.background), 1 - left).getHexString()}` } : day;
  }, [dark, theme, place]);
  const placeDirection = useMemo(() => place && VIEW_DIRECTION.clone().applyAxisAngle(UP, (-(place.object.turnDeg?.[1] ?? 0) * Math.PI) / 180), [place]);
  return (
    <SceneBoundary>
      <Canvas
        // Draws only when something moves: a still model costs no battery.
        frameloop="demand"
        shadows="percentage"
        dpr={[1, 2]}
        camera={{ fov: 32, near: 0.02, far: 40, position: [1.1, 0.8, 1.5] }}
        gl={{ antialias: true, toneMapping: NeutralToneMapping, toneMappingExposure: 1.05 }}
        onCreated={({ gl }) => {
          gl.localClippingEnabled = true;
        }}
        onPointerMissed={() => {
          if (view.kind === 'inspect') view.onSelect(null);
          if (view.kind === 'build') view.onPick?.(null);
        }}
        aria-label={`3D view of ${manifest.name}`}
      >
        <PaletteProvider value={palette}>
          <color attach="background" args={[palette.background]} />
          {/* A place has its own floor, and its own light. */}
          {!place && <StudioLights spread={spread} />}
          {!place && <StudioFloor spread={spread} dark={dark} />}
          <DrawOnChange />
          <CameraRig
            bounds={closeUp ?? framed}
            framing={closeUp ? HAND_FRAMING : shot.framing ?? (place ? placeFraming(radius) : framing)}
            direction={shot.direction ?? placeDirection ?? (hangs ? WALL_DIRECTION : closeUp ? VIEW_DIRECTION : viewOfActor(actor, radius < SMALL_M))}
            // Unless an event asks for its own camera.
            pose={closeUp && !placeShot ? undefined : place ? placePose : shot.pose}
            glideMs={placeShot ? placeShot.forS * 1000 : GLIDE_MS}
            glide={stage !== undefined || view.kind === 'try'}
            model={assembly}
            resetKey={viewResetKey}
            onMoved={onCameraMoved}
            still={dragging}
          />
          <ReleaseGeometries geometries={assembly.geometries} />
          <KitProvider>
            <Suspense fallback={null}>
              {view.kind === 'build' &&
                (stage && played ? (
                  <TimelineBuildScene
                    assembly={assembly}
                    {...view}
                    view={{
                      ...stage,
                      onWorking: setWorking,
                      onGroup: (next) => {
                        setGroup(next);
                        stage.onGroup(next);
                      },
                    }}
                  />
                ) : (
                  <BuildScene assembly={assembly} {...view} />
                ))}
              {view.kind === 'try' && <TryScene assembly={assembly} {...view} onDragging={setDragging} onShot={setPlaceShot} />}
              {view.kind === 'inspect' && <InspectScene assembly={assembly} bounds={bounds} {...view} />}
              {view.kind === 'live' && <LiveScene drawingId={view.drawingId} />}
            </Suspense>
          </KitProvider>
        </PaletteProvider>
      </Canvas>
    </SceneBoundary>
  );
}

/** Asks for a frame whenever the workbench gets new props; what then moves asks for the next ones itself. */
function DrawOnChange() {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => invalidate());
  return null;
}

/** A bright, neutral studio: the wood keeps its own color, and nothing else has one. */
function StudioLights({ spread }: { spread: number }) {
  const { light } = usePalette();
  return (
    <>
      {/* Softboxes, drawn once into a small environment map: no file to download. */}
      <Environment resolution={128} frames={1} environmentIntensity={1.05 * light}>
        <Lightformer intensity={3} position={[0, 4, 1]} rotation={[Math.PI / 2, 0, 0]} scale={[5, 4, 1]} />
        <Lightformer intensity={1.8} color="#eef2f7" position={[-4, 1.5, 2]} rotation={[0, Math.PI / 2, 0]} scale={[4, 3, 1]} />
        <Lightformer intensity={1.4} position={[4, 1.5, -1]} rotation={[0, -Math.PI / 2, 0]} scale={[4, 3, 1]} />
        <Lightformer intensity={1} position={[0, 1, 5]} rotation={[0, Math.PI, 0]} scale={[6, 2, 1]} />
      </Environment>
      <directionalLight
        intensity={1.9 * light}
        position={[1.6, 2.6, 1.8]}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0002}
        shadow-normalBias={0.004}
      >
        <orthographicCamera key={spread} attach="shadow-camera" args={[-spread, spread, spread, -spread, 0.5, 7]} />
      </directionalLight>
      <directionalLight color="#eef2f7" intensity={1.1 * light} position={[-2.4, 1.2, 1.4]} />
      <directionalLight intensity={0.7 * light} position={[-1, 1.6, -2.4]} />
      {/* What the floor gives back: only what looks down gets it, as the underside of a top. */}
      <directionalLight color="#fff6ea" intensity={0.9 * light} position={[0, -2, 0]} />
    </>
  );
}

/** What the lamps of a model shine on in the dark. */
const NIGHT_FLOOR = '#8D9096';

/** Takes the shadows of the studio, and not those of the lamps of a model: it cannot tell how weak their light is. */
function floorShadows(): ShadowMaterial {
  const material = new ShadowMaterial({ transparent: true });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmask_pars_fragment>', ShaderChunk.shadowmask_pars_fragment.replace('#if NUM_POINT_LIGHT_SHADOWS > 0', '#if 0'));
  };
  return material;
}

/** Graph paper: 20 mm squares, a stronger line every 100 mm, and the shadows of what stands on it. */
export function StudioFloor({ spread, dark }: { spread: number; dark: boolean }) {
  const { background, grid, gridSection, shadow, contact } = usePalette();
  const shadows = useMemo(floorShadows, []);
  useEffect(() => () => shadows.dispose(), [shadows]);
  return (
    <>
      {/* Takes only the shadows, so that the floor and the background are one color. In the dark, it takes the light. */}
      <mesh key={String(dark)} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.003, 0]} receiveShadow raycast={() => null}>
        <planeGeometry args={[8, 8]} />
        {dark ? <meshStandardMaterial color={NIGHT_FLOOR} roughness={1} /> : <primitive object={shadows} attach="material" opacity={shadow} />}
      </mesh>
      <Grid
        key={background}
        position={[0, -0.002, 0]}
        args={[12, 12]}
        cellSize={0.02}
        cellThickness={0.5}
        cellColor={grid}
        sectionSize={0.1}
        sectionThickness={0.8}
        sectionColor={gridSection}
        fadeDistance={4}
        fadeStrength={1.5}
        infiniteGrid
        raycast={() => null}
      />
      {/* What nearly touches the floor: the feet, or a side once the piece is down. */}
      <ContactShadow position={[0, 0.0005, 0]} width={spread * 1.64} depth={spread * 1.64} farM={0.1} blurM={0.03} opacity={contact} resolution={1024} />
    </>
  );
}

/** Half of what fits in a hand, with the hand. */
const SMALL_M = 0.25;
/** Room around the model, for the exploded view and the weights. */
const FRAMING = 1.32;
/** Less of it once exploded: the sphere around the spread parts is mostly empty. */
const EXPLODED_FRAMING = 1.05;
/** Less of it with an actor: its bounds are mostly air. */
const ACTOR_FRAMING = 1.04;
const UNDER_DOCK = 0.16;
/** A load that slides off the top of what falls on its face ends 1.8 m from the wall. */
const FALLEN_M = { rolls: 1.95, under: 0.25 };
/** On a wall, the cabinet is seen from the side of its open door, and a little from above. */
const WALL_FRAMING = 1.2;
const WALL_DIRECTION = new Vector3(0.85, 0.2, 1).normalize();
/** More of it for the lamp and the books. */
const ROOM_FRAMING = 1.62;
/** Width over height for which a manifest gives its camera. */
const POSE_ASPECT = 1.2;
const HAND_FRAMING = 1.05;
const AROUND_HAND_M = 0.02;
/** In a place without a camera: the model, and some 25 cm of what is around it. */
const placeFraming = (radiusM: number) => Math.min(4, 1.1 + 0.25 / radiusM);
const UP = new Vector3(0, 1, 0);
const GLIDE_MS = 700;

type CameraRigProps = {
  bounds: Box3;
  framing: number;
  /** Where to look from, close to the corners of the bounds; without it, a sphere around them is framed from the front. */
  direction?: Vector3;
  /** Asked for by the manifest, instead of a view made from the bounds. */
  pose?: CameraPose;
  /** Moves to a new place rather than cut to it. */
  glide: boolean;
  glideMs: number;
  model: Assembly;
  resetKey: number;
  onMoved: (moved: boolean) => void;
  /** The pointer is busy with something else. */
  still: boolean;
};

/** Frames the model, and frames it again when the view changes size, until the user takes the camera. */
function CameraRig({ bounds, framing, direction, pose, glide, glideMs, model, resetKey, onMoved, still }: CameraRigProps) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const home = useRef<CameraPose>(null);
  const userMoved = useRef(false);
  const move = useRef<{ from: CameraPose; to: CameraPose; startMs: number; forMs: number } | null>(null);
  const stillness = useRef(window.matchMedia(REDUCED_MOTION).matches);
  const invalidate = useThree((state) => state.invalidate);
  const report = (moved: boolean) => {
    if (moved !== userMoved.current) onMoved((userMoved.current = moved));
  };
  const camera = useThree((state) => state.camera);
  const { width, height } = useThree((state) => state.size);
  const { center, radius } = useMemo(() => bounds.getBoundingSphere(new Sphere()), [bounds]);
  const limits = useMemo(() => ({ nearestM: Math.min(0.4, radius * 0.8), farthestM: Math.max(7, radius * 12), lowest: Math.PI / 2 - 0.03 }), [radius]);

  useEffect(() => {
    userMoved.current = false;
  }, [model, resetKey]);

  useEffect(() => {
    if (userMoved.current || !(camera instanceof PerspectiveCamera) || height === 0) return;
    const vertical = (camera.fov * Math.PI) / 360;
    const horizontal = Math.atan(Math.tan(vertical) * (width / height));
    const distance = direction
      ? distanceToFit(bounds, direction, vertical, horizontal) * framing
      : (radius * framing) / Math.sin(Math.min(vertical, horizontal));
    const target = pose?.target ?? center;
    const position = pose
      ? // A narrow view steps back to keep the whole width.
        pose.target.clone().addScaledVector(pose.position.clone().sub(pose.target), Math.max(1, POSE_ASPECT / (width / height)))
      : center.clone().addScaledVector(direction ?? VIEW_DIRECTION, distance);
    const next = { position, target };
    if (glide && controls.current && home.current && !stillness.current) {
      move.current = { from: { position: camera.position.clone(), target: controls.current.target.clone() }, to: next, startMs: performance.now(), forMs: glideMs };
      freeCamera(controls.current);
      invalidate();
    } else {
      move.current = null;
      home.current = next;
      if (controls.current) {
        freeCamera(controls.current);
        goHome(controls.current, next);
        limitCamera(controls.current, limits);
      }
    }
    userMoved.current = false;
    onMoved(false);
    // `glideMs` comes with its pose.
  }, [camera, bounds, center, radius, framing, direction, pose, glide, width, height, resetKey, onMoved, invalidate, limits]);

  useFrame(() => {
    if (!move.current || !controls.current) return;
    const { from, to, startMs, forMs } = move.current;
    const share = forMs > 0 ? easeInOutCubic(Math.min(1, (performance.now() - startMs) / forMs)) : 1;
    home.current = { position: from.position.clone().lerp(to.position, share), target: from.target.clone().lerp(to.target, share) };
    goHome(controls.current, home.current);
    if (share >= 1) {
      move.current = null;
      limitCamera(controls.current, limits);
    } else invalidate();
  }, -3);

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enabled={!still}
      enableDamping
      dampingFactor={0.09}
      // The hand of the user stops the camera where it is.
      onStart={() => {
        if (move.current && controls.current) limitCamera(controls.current, limits);
        move.current = null;
      }}
      onChange={() => {
        // Also called when the rig itself moves the camera, which is then at home.
        if (home.current && controls.current) {
          report(isAway({ position: camera.position, target: controls.current.target }, home.current, radius));
        }
      }}
    />
  );
}

export class SceneBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="scene-error" role="alert">
        <p>The 3D view could not start.</p>
        <p className="muted">{this.state.error.message}</p>
        <button type="button" className="button" onClick={() => this.setState({ error: null })}>
          Try again
        </button>
      </div>
    );
  }
}
