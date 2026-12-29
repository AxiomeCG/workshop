/** The model at full size for AR Quick Look: an iPhone stands it on the floor of the room. Any other device downloads the file. */

import { BoxGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Scene, Vector3, type BufferGeometry, type Object3D } from 'three';
import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js';
import { createHardware, type HardwareModel } from '../kit/hardwareKit';
import { pinFor, TENON_BOX_MM, TENON_COLOR, turnOf, valueFor } from '../scene/HardwareItems';
import { opacityOf } from '../scene/partMaterial';
import { carrierOf, type HardwareKind, type Joint } from './assemblySchema';
import type { Assembly } from './loadAssembly';

/** Safari reads the file after the click. */
const KEPT_MS = 60_000;

/** Puts what a joint moves where it is at `value`. */
function moveBy(joint: Joint, value: number): Matrix4 {
  const axis = new Vector3(...joint.axis).normalize();
  if (joint.type === 'slider') return new Matrix4().makeTranslation(axis.multiplyScalar(value));
  const pin = new Vector3(...joint.pivotM!);
  const turn = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromAxisAngle(axis, value));
  return new Matrix4().makeTranslation(pin).multiply(turn).multiply(new Matrix4().makeTranslation(pin.negate()));
}

/** The other hand of a pair. USD has no negative scale: the points themselves are mirrored, and the triangles turned back. */
function mirrored(geometry: BufferGeometry, place: Matrix4): BufferGeometry {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  plain.applyMatrix4(new Matrix4().makeScale(-1, 1, 1).multiply(place));
  for (const attribute of Object.values(plain.attributes)) {
    const size = attribute.itemSize;
    const values = attribute.array;
    for (let i = 0; i < attribute.count; i += 3) {
      for (let k = 0; k < size; k++) {
        const [b, c] = [(i + 1) * size + k, (i + 2) * size + k];
        [values[b], values[c]] = [values[c]!, values[b]!];
      }
    }
  }
  return plain;
}

/** What is exported: plain colors, as the grain of the wood is drawn by a shader that no file can hold. */
export function sceneForRoom({ manifest, geometries }: Assembly, openings: Record<string, number> = {}): { scene: Scene; dispose: () => void } {
  const scene = new Scene();
  const made: { dispose: () => void }[] = [];
  const own = <T extends { dispose: () => void }>(one: T): T => (made.push(one), one);

  const valueOf = (joint: Joint) => openings[joint.id] ?? joint.defaultM;
  const movers = new Map(
    manifest.joints.map((joint) => {
      const group = new Group();
      group.name = `joint-${joint.id}`;
      moveBy(joint, valueOf(joint)).decompose(group.position, group.quaternion, group.scale);
      scene.add(group);
      return [joint.id, group];
    }),
  );

  const looks = new Map(
    Object.entries(manifest.materials).map(([id, material]) => {
      const opacity = opacityOf(material);
      return [id, own(new MeshStandardMaterial({ color: material.color, roughness: material.roughness, metalness: material.metalness, opacity, transparent: opacity < 1 }))];
    }),
  );
  for (const part of manifest.parts) {
    const geometry = geometries.get(part.id)!;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const mesh = new Mesh(geometry, looks.get(part.materialId));
    mesh.name = part.id;
    const joint = manifest.joints.find(({ partIds }) => partIds.includes(part.id));
    (joint ? movers.get(joint.id)! : scene).add(mesh);
  }

  const kinds = new Map<HardwareKind, HardwareModel>();
  let tenon: { box: BoxGeometry; look: MeshStandardMaterial } | null = null;
  for (const item of manifest.hardware ?? []) {
    let model = kinds.get(item.kind);
    if (!model) kinds.set(item.kind, (model = own(createHardware(item.kind))));
    const copy = model.copy();
    const joint = manifest.joints.find(({ id }) => id === item.jointId);
    copy.setValue(valueFor(item, joint, joint ? valueOf(joint) : 0), pinFor(item, joint));

    let shown: Object3D = copy.group;
    if (item.mirrorX) {
      shown = new Group();
      copy.group.updateMatrixWorld(true);
      copy.group.traverse((node) => {
        if (node instanceof Mesh) shown.add(new Mesh(own(mirrored(node.geometry as BufferGeometry, node.matrixWorld)), node.material));
      });
    }
    if (item.tenonAtMm !== undefined) {
      tenon ??= { box: own(new BoxGeometry(...(TENON_BOX_MM.map((mm) => mm / 1000) as [number, number, number]))), look: own(new MeshStandardMaterial({ color: TENON_COLOR, roughness: 0.6 })) };
      const end = new Mesh(tenon.box, tenon.look);
      end.position.set(0.003, item.tenonAtMm / 1000, 0);
      shown.add(end);
    }
    shown.name = item.id;
    shown.position.set(...item.positionM);
    shown.quaternion.copy(turnOf(item));
    const carrier = carrierOf(manifest, item);
    (carrier ? movers.get(carrier)! : scene).add(shown);
  }
  return { scene, dispose: () => made.forEach((one) => one.dispose()) };
}

/** A `.usdz` with the model as it stands now: meters for a slider, radians for a revolute joint. */
export async function toUsdz(assembly: Assembly, openings?: Record<string, number>): Promise<Uint8Array<ArrayBuffer>> {
  const { scene, dispose } = sceneForRoom(assembly, openings);
  try {
    // The exporter reads the matrix of each object as it is.
    scene.updateMatrixWorld(true);
    return new Uint8Array(await new USDZExporter().parseAsync(scene, { quickLookCompatible: true }));
  } finally {
    dispose();
  }
}

/** Opens AR Quick Look on an iPhone, and downloads the file anywhere else. */
export async function openInRoom(assembly: Assembly, slug: string, openings?: Record<string, number>): Promise<void> {
  const url = URL.createObjectURL(new Blob([await toUsdz(assembly, openings)], { type: 'model/vnd.usdz+zip' }));
  const link = document.createElement('a');
  link.rel = 'ar';
  link.href = url;
  link.download = `${slug}.usdz`;
  // Safari only opens the viewer for a link around a picture.
  link.append(document.createElement('img'));
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), KEPT_MS);
}
