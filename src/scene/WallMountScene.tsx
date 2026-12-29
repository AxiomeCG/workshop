/** Fix to the wall: the wall cut open along an anchor, the hole, the anchor that opens behind the board, and the piece that comes to hang on it. */

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Box3, BufferGeometry, CircleGeometry, Color, IcosahedronGeometry, Matrix4, MeshStandardMaterial, Plane, Quaternion, Vector3, type Group, type InstancedMesh, type Mesh } from 'three';
import { createHardware, fitHardware, mollyAnchor, type HardwareModel } from '../kit/hardwareKit';
import { ToolMesh } from '../kit/ToolMesh';
import { useHardwareModel } from '../kit/useKit';
import type { AnchorSize, Manifest, Material, Vec3, WallAct, WallMaterialId } from '../model/assemblySchema';
import type { Assembly } from '../model/loadAssembly';
import { isWallAnchor, stretchOf, WALL_S, wallActSpan, wallPose, type WallPose } from '../model/wallMount';
import { anchorFor, WALLS } from '../physics/wallAnchorPhysics';
import type { CameraPose } from './cameraHome';
import { HardwareItems } from './HardwareItems';
import { edgesOf } from './modelGeometry';
import { usePalette } from './palette';
import { createPartMaterial, PUSHED_BACK } from './partMaterial';
import { PartMesh } from './PartMesh';
import { toolTurn } from './setUp';
import { Tag } from './ToolAtWork';
import { blockGeometry, CUT_MM, plugGeometry, slabGeometry, wallCut, type WallLook } from './wallGeometry';

const MM = 0.001;
const NEVER = () => null;
/** The piece hangs over the floor of the studio. */
export const WALL_LIFT_M = 0.12;
/** Out of the wall. */
const OUT = new Vector3(0, 0, 1);
const TOOL_TURN = toolTurn(OUT);
/** The door stands open, as when somebody screws in the back. */
const DOOR_OPEN = 0.9;
/** How often the panel hears of the progress. */
const TELL_EVERY_S = 0.1;

/** The anchor that is cut open: the one on the right, which is nearest to the eye. */
const cutAnchor = ({ wallMount }: Manifest): Vector3 => new Vector3(...wallMount!.anchorsM.reduce((best, one) => (one[0] > best[0] ? one : best)));

/** Where to look from in each act: first at the anchor from the side of the cut, then at the whole piece. */
export function wallShot(manifest: Manifest, group: number): { bounds: Box3; direction: Vector3; framing: number; pose?: CameraPose } {
  const at = cutAnchor(manifest).add(new Vector3(0, WALL_LIFT_M, 0));
  if (group < 3) {
    // The anchor opens on the far side of the board: from there, its wings are a star. The pliers also need more room than the bit.
    const opens = group === 2;
    const [front, under] = opens ? [0.1, 0.066] : [group === 0 ? 0.1 : 0.075, 0.045];
    const bounds = new Box3(at.clone().add(new Vector3(-0.02, -under, opens ? -0.05 : -0.075)), at.clone().add(new Vector3(0.012, 0.036, front)));
    return { bounds, direction: new Vector3(1, 0.3, opens ? -0.62 : 0.12).normalize(), framing: 1 };
  }
  const { boundsMm } = manifest;
  const bounds = new Box3(new Vector3(-boundsMm.width / 2000, WALL_LIFT_M - 0.03, at.z - 0.09), new Vector3(at.x, WALL_LIFT_M + boundsMm.height * MM + 0.04, at.z + boundsMm.depth * MM + 0.06));
  return { bounds, direction: new Vector3(1, 0.34, 0.62).normalize(), framing: 1.04 };
}

type Props = { assembly: Assembly; clock: RefObject<number>; onProgress?: (progress: number) => void };

export function WallMountScene({ assembly, clock, onProgress }: Props) {
  const { manifest } = assembly;
  const { anchorsM, defaultWall: wall, wallZ, anchorSize: size = 'medium' } = manifest.wallMount!;
  const at = useMemo(() => cutAnchor(manifest), [manifest]);
  const pose = useRef<WallPose>(wallPose(wall, 0, size));
  const told = useRef({ progress: -1, atMs: 0 });
  useFrame(() => {
    const progress = Math.min(1, clock.current / WALL_S);
    pose.current = wallPose(wall, progress, size);
    const now = performance.now();
    const { progress: before, atMs } = told.current;
    if (progress === before || (progress > 0 && progress < 1 && now - atMs < TELL_EVERY_S * 1000)) return;
    told.current = { progress, atMs: now };
    onProgress?.(progress);
    // Before what moves with it.
  }, -1.5);

  /** The other anchors, from the one that is cut. */
  const others = useMemo(() => anchorsM.filter(([x]) => x !== at.x).map(([x, y]): [number, number] => [(x - at.x) * 1000, (y - at.y) * 1000]), [anchorsM, at]);
  return (
    <group name="wall-mount" position={[0, WALL_LIFT_M, 0]}>
      {/* The studio lights the front: this one is for the back of the board, where the anchor opens. */}
      <directionalLight intensity={1.5} position={[2.2, 1.6, -2]} />
      <group position={[at.x, at.y, wallZ]}>
        <CutWall wall={wall} size={size} pose={pose} others={others} />
        <Dust wall={wall} clock={clock} />
        <Tags wall={wall} size={size} clock={clock} />
      </group>
      {anchorsM.map(([x, y], i) => (
        <group key={i} position={[x, y, wallZ]}>
          <Anchor wall={wall} size={size} pose={pose} tools={x === at.x} clock={clock} />
        </group>
      ))}
      <Piece assembly={assembly} cutX={at.x} pose={pose} />
    </group>
  );
}

const LOOKS: Record<Exclude<WallLook, 'timber'>, { color: string; roughness: number; metalness?: number }> = {
  paper: { color: '#E9DFCB', roughness: 0.95 },
  gypsum: { color: '#D9D8D4', roughness: 0.95 },
  steel: { color: '#AEB6C0', roughness: 0.38, metalness: 0.8 },
  brick: { color: '#C06A48', roughness: 0.9 },
  mortar: { color: '#CFCAC0', roughness: 0.95 },
  concrete: { color: '#B4B6B8', roughness: 0.92 },
};
const PINE: Material = { name: 'Pine', color: '#DDB77F', roughness: 0.7, metalness: 0, densityKgM3: 0, youngsModulusMPa: 0, yieldStrengthMPa: 0 };

/** The slabs across the hole, what is behind them, and what the bit has not yet taken out. */
function CutWall({ wall, size, pose, others }: { wall: WallMaterialId; size: AnchorSize; pose: RefObject<WallPose>; others: [number, number][] }) {
  const { edge } = usePalette();
  const made = useMemo(() => {
    const radius = anchorFor(wall, size).drillMm / 2;
    const { slabs, blocks } = wallCut(wall, size, others);
    const materials = new Map<string, MeshStandardMaterial>();
    const timbers: MeshStandardMaterial[] = [];
    const lookOf = (look: WallLook, geometry: BufferGeometry, far = false) => {
      if (look === 'timber') {
        const timber = createPartMaterial(PINE, geometry);
        timbers.push(timber);
        return timber;
      }
      const key = `${look}${far}`;
      if (!materials.has(key)) materials.set(key, new MeshStandardMaterial({ ...LOOKS[look], ...PUSHED_BACK, ...(far && { transparent: true, opacity: 0.32, depthWrite: false }) }));
      return materials.get(key)!;
    };
    const solids = [
      ...slabs.map((slab) => ({ geometry: slabGeometry(slab, radius, others), look: slab.look, far: false })),
      ...blocks.map((block) => ({ geometry: blockGeometry(block), look: block.look, far: block.far === true })),
    ].map((one) => ({ ...one, material: lookOf(one.look, one.geometry, one.far) }));
    // At the cut, half of what was in the hole; at the other anchors all of it.
    const plugs = slabs.filter(({ bored }) => bored).flatMap((slab) =>
      [[0, 0] as [number, number], ...others].map(([x, y], i) => {
        const geometry = plugGeometry(slab, radius * 1.001, i > 0);
        return { slab, x, y, geometry, material: lookOf(slab.look, geometry) };
      }),
    );
    return { solids, plugs, dispose: () => [...solids, ...plugs].forEach(({ geometry, material }) => (edgesOf(geometry).dispose(), geometry.dispose(), material.dispose())) };
  }, [wall, size, others]);
  useEffect(() => () => made.dispose(), [made]);

  const plugs = useRef<(Mesh | null)[]>([]);
  useFrame(() => {
    const { drilledMm } = pose.current;
    made.plugs.forEach(({ slab: { from, to } }, i) => {
      const left = (to - Math.max(from, drilledMm)) / (to - from);
      const plug = plugs.current[i];
      if (!plug) return;
      plug.visible = left > 1e-3;
      plug.scale.z = Math.max(1e-3, left);
    });
  });
  return (
    <group name="wall">
      {made.solids.map(({ geometry, material, far }, i) => (
        <group key={i}>
          <mesh geometry={geometry} material={material} castShadow={!far} receiveShadow={!far} raycast={NEVER} />
          <lineSegments geometry={edgesOf(geometry)} raycast={NEVER}>
            <lineBasicMaterial color={edge} transparent opacity={far ? 0.16 : 0.32} depthWrite={false} />
          </lineSegments>
        </group>
      ))}
      {made.plugs.map(({ slab, x, y, geometry, material }, i) => (
        <mesh key={i} ref={(mesh) => void (plugs.current[i] = mesh)} name="plug" position={[x * MM, y * MM, -slab.to * MM]} geometry={geometry} material={material} raycast={NEVER} />
      ))}
      {wall === 'concrete' && <Gravel key={size} holeMm={anchorFor(wall, size).holeMm} />}
    </group>
  );
}

const STONES = 420;
const noise = (i: number, salt: number) => {
  const value = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

/** The stones in the cut face of concrete. They keep clear of the hole. */
function Gravel({ holeMm }: { holeMm: number }) {
  const mesh = useRef<InstancedMesh>(null);
  const [stone, look] = useMemo(() => [new CircleGeometry(1, 7).rotateY(Math.PI / 2).scale(MM, MM, MM), new MeshStandardMaterial({ roughness: 0.95 })] as const, []);
  useEffect(() => () => (stone.dispose(), look.dispose()), [stone, look]);
  useEffect(() => {
    const [matrix, turn, size, color] = [new Matrix4(), new Quaternion(), new Vector3(), new Color()];
    for (let i = 0; i < STONES; i++) {
      const [y, z, radius] = [-CUT_MM.down + noise(i, 1) * (CUT_MM.down + CUT_MM.up), -4 - noise(i, 2) * 112, 1.2 + 5 * noise(i, 3) ** 2];
      const clear = Math.abs(y) > 6 + radius || z < -holeMm - 6 - radius;
      turn.setFromAxisAngle(new Vector3(1, 0, 0), noise(i, 4) * 6);
      size.set(1, radius * (0.7 + 0.5 * noise(i, 5)), radius).multiplyScalar(clear && z + radius < 0 && z - radius > -120 ? 1 : 0);
      mesh.current!.setMatrixAt(i, matrix.compose(new Vector3(0.15 * MM, y * MM, z * MM), turn, size));
      mesh.current!.setColorAt(i, color.set(['#8F9294', '#C9C6BE', '#9E978B', '#7F8488'][i % 4]!));
    }
    mesh.current!.instanceMatrix.needsUpdate = true;
  }, [holeMm]);
  return <instancedMesh ref={mesh} name="gravel" args={[stone, look, STONES]} receiveShadow frustumCulled={false} raycast={NEVER} />;
}

/** The anchor of a wall: a file of the kit when there is one, else drawn here. The long Molly of a double board is always drawn: the file has the short one. */
function useAnchorModel(wall: WallMaterialId): HardwareModel {
  const { kind } = anchorFor(wall);
  const file = useHardwareModel(kind);
  const model = useMemo(() => {
    if (wall === 'placo-double') return mollyAnchor(WALLS[wall].thicknessMm);
    return (file && fitHardware(kind, file.scene, file.clips)) ?? createHardware(kind);
  }, [wall, kind, file]);
  useEffect(() => () => model.dispose(), [model]);
  return model;
}

type AnchorProps = { wall: WallMaterialId; size: AnchorSize; pose: RefObject<WallPose>; /** The tools are only shown at the one that is cut. */ tools: boolean; clock: RefObject<number> };

/** An anchor with its screw and the tool that works on it, from its place on the face of the wall. */
function Anchor({ wall, size, pose, tools, clock }: AnchorProps) {
  const spec = anchorFor(wall, size);
  const { kind, drillMm, holeMm } = spec;
  const [wide, long] = stretchOf(spec);
  const shared = useAnchorModel(wall);
  const model = useMemo(() => shared.copy(), [shared]);
  const isMolly = kind === 'molly-anchor-m5';
  const isBolt = kind === 'lag-bolt-stud';
  /** Of a Molly and of a plug: where it is at first, and with its head home. A bolt is its own screw. */
  const screw = useMemo(() => {
    const node = model.group.getObjectByName('Screw');
    if (!node) return null;
    const [home, first] = [1, 0].map((value) => {
      model.setValue(value);
      return node.position.z;
    }) as [number, number];
    return { node, home, first };
  }, [model]);
  const anchor = useRef<Group>(null);
  const drill = useRef<Group>(null);
  const driver = useRef<Group>(null);
  const pliers = useRef<Group>(null);
  const turning = useRef(false);

  useFrame(() => {
    const now = pose.current;
    turning.current = now.turning;
    if (anchor.current) {
      anchor.current.visible = now.anchor;
      anchor.current.position.z = (isBolt ? now.screwOutMm ?? 0 : now.anchorOutMm) * MM;
    }
    model.setValue(now.expand);
    if (screw) {
      // The pliers draw the screw of a Molly from where it is; whoever drives one counts from its head.
      const drawn = isMolly && now.cabinetOutM === null;
      screw.node.visible = isMolly || now.screwOutMm !== null;
      screw.node.position.z = (drawn ? screw.first : screw.home) + ((now.screwOutMm ?? 0) * MM) / long;
    }
    if (drill.current) {
      drill.current.visible = now.bitMm !== null;
      drill.current.position.z = -(now.bitMm ?? 0) * MM;
    }
    if (driver.current) {
      driver.current.visible = now.bitMm === null && now.tool === 'drill-driver';
      driver.current.position.z = ((now.screwOutMm ?? 0) + HEAD_MM + now.toolOutMm) * MM;
    }
    if (pliers.current) {
      pliers.current.visible = now.tool === 'molly-setting-tool';
      pliers.current.position.z = now.toolOutMm * MM;
    }
  });
  return (
    <>
      <group ref={anchor} name="anchor">
        <group scale={[wide, wide, long]}>
          <primitive object={model.group} />
        </group>
      </group>
      {tools && (
        <>
          <group ref={drill} name="drill" quaternion={TOOL_TURN}>
            <ToolMesh id="drill-driver" diameterMm={drillMm} depthMm={holeMm} running={turning} clock={clock} />
          </group>
          <group ref={driver} name="driver" quaternion={TOOL_TURN} visible={false}>
            <ToolMesh id="drill-driver" diameterMm={isBolt ? 9 : 4} depthMm={20} running={turning} clock={clock} />
          </group>
          {isMolly && (
            <group ref={pliers} name="pliers" visible={false}>
              <Pliers pose={pose} />
            </group>
          )}
        </>
      )}
    </>
  );
}
/** From under the head of a screw to where the bit holds it. */
const HEAD_MM = 3;

function Pliers({ pose }: { pose: RefObject<WallPose> }) {
  const file = useHardwareModel('molly-setting-tool');
  const model = useMemo(() => (file && fitHardware('molly-setting-tool', file.scene, file.clips)) ?? createHardware('molly-setting-tool'), [file]);
  useEffect(() => () => model.dispose(), [model]);
  useFrame(() => model.setValue(pose.current.squeeze));
  return <primitive object={model.group} />;
}

const NO_JOINTS: never[] = [];

/** The piece, cut open where the wall is, so that the screws are seen in its back. Its door stands open. */
function Piece({ assembly: { manifest, geometries }, cutX, pose }: { assembly: Assembly; cutX: number; pose: RefObject<WallPose> }) {
  const root = useRef<Group>(null);
  const plane = useMemo(() => new Plane(new Vector3(-1, 0, 0), cutX), [cutX]);
  const door = manifest.joints.find(({ type }) => type === 'revolute');
  const open = useMemo(() => {
    if (!door) return null;
    const pin = new Vector3(...door.pivotM!);
    const turn = new Quaternion().setFromAxisAngle(new Vector3(...door.axis).normalize(), door.maxM * DOOR_OPEN);
    return { turn, at: pin.clone().sub(pin.clone().applyQuaternion(turn)) };
  }, [door]);
  const hardware = useMemo(() => (manifest.hardware ?? []).filter((item) => !isWallAnchor(item) && item.jointId === undefined && item.positionM[0] < cutX), [manifest, cutX]);
  useFrame(() => {
    const { cabinetOutM } = pose.current;
    if (!root.current) return;
    root.current.visible = cabinetOutM !== null;
    root.current.position.z = cabinetOutM ?? 0;
  });
  const meshOf = (id: string) => {
    const part = manifest.parts.find((one) => one.id === id)!;
    return <PartMesh key={id} partId={id} geometry={geometries.get(id)!} material={manifest.materials[part.materialId]!} plane={plane} />;
  };
  const onDoor = door?.partIds ?? [];
  return (
    <group ref={root} name="piece" visible={false}>
      {manifest.parts.filter(({ id }) => !onDoor.includes(id)).map(({ id }) => meshOf(id))}
      {open && (
        <group position={open.at} quaternion={open.turn}>
          {onDoor.map(meshOf)}
        </group>
      )}
      <HardwareItems items={hardware} joints={NO_JOINTS} />
    </group>
  );
}

export const PUFFS = 110;
const DUST: Record<WallMaterialId, string> = { 'placo-ba13': '#D9D4C8', 'placo-double': '#D9D4C8', 'hollow-brick': '#C98463', concrete: '#A9ABAD', 'wood-studs': '#D8BE93' };
const [DRILL_FROM, DRILL_TO] = wallActSpan('drill');
/** While the bit is in the wall, as shares of the act. All of it has settled when the act ends: the clock may stop there. */
const PUFF = { from: 0.4, to: 0.74, lasts: 0.24 };

/** Where a puff of dust is, `share` of the way through the drilling, in meters from the hole; null when it is not there. */
export function puffAt(i: number, share: number): { at: Vector3; size: number } | null {
  const born = PUFF.from + (PUFF.to - PUFF.from) * ((i + noise(i, 1)) / PUFFS);
  const age = (share - born) / PUFF.lasts;
  if (age <= 0 || age >= 1) return null;
  const angle = noise(i, 2) * Math.PI * 2;
  const slow = 1 - (1 - age) ** 2;
  // Out of the hole in a cone, slower and slower, then down along the wall.
  const spread = (0.004 + 0.034 * noise(i, 3)) * slow;
  const at = new Vector3(Math.cos(angle) * spread, Math.sin(angle) * spread - 0.05 * age * age, 0.003 + (0.012 + 0.05 * noise(i, 4)) * slow);
  return { at, size: (0.0016 + 0.0042 * noise(i, 5)) * Math.sin(Math.PI * Math.min(1, age * 1.15 + 0.08)) };
}

function Dust({ wall, clock }: { wall: WallMaterialId; clock: RefObject<number> }) {
  const mesh = useRef<InstancedMesh>(null);
  const [grain, look] = useMemo(() => [new IcosahedronGeometry(1, 1), new MeshStandardMaterial({ color: DUST[wall], roughness: 1, transparent: true, opacity: 0.42, depthWrite: false })] as const, [wall]);
  useEffect(() => () => (grain.dispose(), look.dispose()), [grain, look]);
  const work = useMemo(() => ({ matrix: new Matrix4(), size: new Vector3(), turn: new Quaternion(), away: new Vector3() }), []);
  useFrame(() => {
    if (!mesh.current) return;
    const share = (clock.current / WALL_S - DRILL_FROM) / (DRILL_TO - DRILL_FROM);
    mesh.current.visible = share > PUFF.from && share < 1;
    if (!mesh.current.visible) return;
    for (let i = 0; i < PUFFS; i++) {
      const puff = puffAt(i, share);
      mesh.current.setMatrixAt(i, work.matrix.compose(puff?.at ?? work.away, work.turn, work.size.setScalar(Math.max(0, puff?.size ?? 0))));
    }
    mesh.current.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} name="dust" args={[grain, look, PUFFS]} visible={false} frustumCulled={false} raycast={NEVER} />;
}

/** The name of the wall, and one of what is being done: only one at a time is shown. */
function Tags({ wall, size, clock }: { wall: WallMaterialId; size: AnchorSize; clock: RefObject<number> }) {
  const { name, thicknessMm } = WALLS[wall];
  const anchor = anchorFor(wall, size);
  const [shown, setShown] = useState(-1);
  const isMolly = anchor.kind === 'molly-anchor-m5';
  const said: { act: WallAct; at: Vec3; title: string; lines: string[] }[] = [
    { act: 'drill', at: [0, 0.02, -0.004], title: name, lines: [] },
    { act: 'insert', at: [0, 0.02, -0.004], title: name, lines: [] },
    { act: 'expand', at: isMolly ? [0, -0.013, -(thicknessMm + 1.5) * MM] : [0, -0.005, -0.03], title: isMolly ? 'Wings locked behind the board' : anchor.kind === 'lag-bolt-stud' ? 'Thread in the timber' : 'Jaws press on the hole', lines: [`${anchor.name} · ${name}`] },
  ];
  const expand = wallActSpan('expand');
  useFrame(() => {
    const share = clock.current / WALL_S;
    const now = said.findIndex(({ act }) => {
      const [from, to] = wallActSpan(act);
      // The last one waits until there is something to see.
      const starts = act === 'expand' ? expand[0] + 0.45 * (expand[1] - expand[0]) : from;
      return share >= starts && share <= to;
    });
    if (now !== shown) setShown(now);
  });
  // `Html` does not look at what is hidden above it: a label is there, or it is not.
  const one = said[shown];
  return (
    one && (
      <group key={one.act} position={one.at}>
        <Tag title={one.title} lines={one.lines} quiet={one.act !== 'expand'} side={one.act === 'expand' ? 'under' : 'right'} />
      </group>
    )
  );
}
