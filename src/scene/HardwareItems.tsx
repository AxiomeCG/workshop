/** The hardware of a model at its place: slides that run out with the drawer, hinges that turn with the lid. It is scenery, nothing hits it. */

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, type RefObject } from 'react';
import { Euler, Quaternion, Vector3, type Group } from 'three';
import { createHardware, fitHardware, HARDWARE_NODES, type HardwareModel } from '../kit/hardwareKit';
import { useHardwareModel } from '../kit/useKit';
import { TENON_MM } from '../model/joineryTiers';
import { carrierOf, HARDWARE_JOINTS, type HardwareItem, type HardwareKind, type Joint } from '../model/assemblySchema';

const RADIANS = Math.PI / 180;
/** Before the mallet, these stand out of the wood by this much. */
export const PROUD_M = 0.014;
/** What a tool moves from 0 to 1, and leaves there. */
const WORKED: readonly HardwareKind[] = ['cam-lock-15', 'molly-anchor-m5', 'fischer-duopower-8'];
const DRIVEN: readonly HardwareKind[] = ['wood-wedge-key', 'drawbore-peg'];

export const turnOf = ({ rotationDeg = [0, 0, 0] }: HardwareItem): Quaternion =>
  new Quaternion().setFromEuler(new Euler(...(rotationDeg.map((degrees) => degrees * RADIANS) as [number, number, number])));

/** What a joint at `value` does to a piece of hardware, in the frame of that piece. On a door, its arm turns back to stay where it is. */
export function valueFor(item: HardwareItem, joint: Joint | undefined, value: number): number {
  // In a finished piece, every cam is locked and every anchor is open.
  if (WORKED.includes(item.kind)) return 1;
  const rest = -(item.restDeg ?? 0) * RADIANS;
  if (!joint || !HARDWARE_JOINTS[item.kind]) return rest;
  // The piece may look the other way than the joint: a rail that runs out to its own −Z, a hinge upside down.
  const own = HARDWARE_NODES[item.kind]!.find(({ turns }) => turns)?.turns ?? 'z';
  const along = new Vector3(own === 'x' ? 1 : 0, own === 'y' ? 1 : 0, own === 'z' ? 1 : 0).applyQuaternion(turnOf(item));
  // Seen in a mirror, a turn goes the other way.
  const mirrored = item.mirrorX && own === 'y' ? -1 : 1;
  const back = carrierOf({ joints: [joint] }, item) === joint.id ? -1 : 1;
  return rest + back * mirrored * Math.sign(along.dot(new Vector3(...joint.axis))) * value;
}

/**
 * The pin of the joint in the frame of a piece that rides on it. The arm of a cup hinge turns back about that one: a real
 * hinge has links that carry the cup from its own pin to the edge of the door, and its plate never leaves the cabinet.
 */
export function pinFor(item: HardwareItem, joint: Joint | undefined): Vector3 | undefined {
  if (item.kind !== 'cup-hinge-35' || !joint?.pivotM) return undefined;
  const pin = new Vector3(...joint.pivotM).sub(new Vector3(...item.positionM)).applyQuaternion(turnOf(item).invert());
  return item.mirrorX ? pin.setX(-pin.x) : pin;
}

/** Where a tool meets a piece of hardware: the slot of a cam, the head of a key or of a peg. */
const HEAD_M: Partial<Record<HardwareKind, number>> = { 'wood-wedge-key': 0.0225, 'drawbore-peg': 0.024 };
export function headOf(item: HardwareItem): { at: Vector3; normal: Vector3 } {
  const normal = new Vector3(0, 1, 0).applyQuaternion(turnOf(item));
  return { at: new Vector3(...item.positionM).addScaledVector(normal, HEAD_M[item.kind] ?? 0), normal };
}

type Props = {
  items: readonly HardwareItem[];
  joints: readonly Joint[];
  /** Where each joint is now, read on every frame. */
  values?: RefObject<Record<string, number>>;
  /** For a scene that moves each piece itself, by its id. */
  groups?: Map<string, Group>;
  /** What a tool is doing to a piece now, from 0 to 1. */
  worked?: (itemId: string) => number;
};

export function HardwareItems({ items, ...props }: Props) {
  const kinds = useMemo(() => [...new Set(items.map(({ kind }) => kind))], [items]);
  return kinds.map((kind) => <OfKind key={kind} kind={kind} items={items.filter((item) => item.kind === kind)} {...props} />);
}

/** All the pieces of a kind share the memory of one. */
function OfKind({ kind, items, ...props }: Props & { kind: HardwareKind }) {
  // The file of the kit takes the place of the piece drawn here as soon as it is there.
  const file = useHardwareModel(kind);
  const model = useMemo(() => (file && fitHardware(kind, file.scene, file.clips)) ?? createHardware(kind), [file, kind]);
  useEffect(() => () => model.dispose(), [model]);
  return items.map((item) => <Item key={item.id} item={item} model={model} {...props} />);
}

function Item({ item, model, joints, values, groups, worked }: Omit<Props, 'items'> & { item: HardwareItem; model: HardwareModel }) {
  const copy = useMemo(() => model.copy(), [model]);
  const turn = useMemo(() => turnOf(item), [item]);
  const joint = joints.find(({ id }) => id === item.jointId);
  const pin = useMemo(() => pinFor(item, joint), [item, joint]);
  const [wide, long] = item.stretch ?? [1, 1];
  useFrame(() => {
    const share = worked?.(item.id) ?? 1;
    if (item.kind === 'cam-lock-15') copy.setValue(share);
    else copy.setValue(valueFor(item, joint, joint ? (values?.current[joint.id] ?? 0) : 0), pin);
    if (DRIVEN.includes(item.kind)) copy.group.position.y = PROUD_M * (1 - share);
    // After the physics, before the pins.
  }, -0.5);
  return (
    <group
      ref={(group) => {
        if (group) groups?.set(item.id, group);
        else groups?.delete(item.id);
      }}
    >
      <group name={`hardware-${item.id}`} position={item.positionM} quaternion={turn} scale={[item.mirrorX ? -wide : wide, wide, long]}>
        <primitive object={copy.group} />
        {item.tenonAtMm !== undefined && <Tenon atMm={item.tenonAtMm} />}
      </group>
    </group>
  );
}

/** Across the key, up it, and along the side it comes out of. */
export const TENON_BOX_MM: [number, number, number] = [44, TENON_MM.thick, TENON_MM.wide];
export const TENON_COLOR = '#B98A57';

/** The end of an oak tenon that comes out of a side, across the key. In the frame of the key, whose plumb face is on the wood. */
function Tenon({ atMm }: { atMm: number }) {
  return (
    <mesh name="tenon" position={[0.003, atMm / 1000, 0]} castShadow receiveShadow raycast={() => null}>
      <boxGeometry args={TENON_BOX_MM.map((mm) => mm / 1000) as [number, number, number]} />
      <meshStandardMaterial color={TENON_COLOR} roughness={0.6} />
    </mesh>
  );
}
