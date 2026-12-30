/** The hand of a scenario, as it is seen: each bone of the kit on the body that the physics has for it. It plays no clip. */

import { useThree } from '@react-three/fiber';
import { useContext, useEffect, useMemo, useState, type RefObject } from 'react';
import { CapsuleGeometry, Group, Mesh, MeshStandardMaterial, Quaternion, Vector3, type Object3D } from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { freeSkeletons } from '../kit/kitAssets';
import { KitContext } from '../kit/useKit';
import type { Side } from '../physics/handBody';
import { PALM, PALM_HULLS, PHALANGES } from '../physics/handShape';

const ASSET = 'workshop-hand';
const BONE = 'mixamorigRightHand';
const MM = 1e-3;
const BONES = [PALM, ...PHALANGES.map(({ name }) => name)];
const jointOf = (bone: string) => new Vector3(...(PHALANGES.find(({ name }) => name === bone)?.at ?? [0, 0, 0])).multiplyScalar(MM);

const nameOf = ({ name }: Object3D) => (name.startsWith(BONE) ? name.slice(BONE.length).replace(/_\d+$/, '') || PALM : '');

/** What is drawn on each bone, from its joint: a mesh of the file goes along with the bone it has its name from, or with the palm. */
export function meshesOf(scene: Object3D): Map<string, Mesh[]> {
  scene.updateMatrixWorld(true);
  const found = new Map<string, Mesh[]>(BONES.map((bone) => [bone, []]));
  scene.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    // One with several materials is cut in meshes of their own, inside of the bone or named after it.
    let bone: Object3D | null = node;
    while (bone && !found.has(nameOf(bone))) bone = bone.parent;
    const name = bone ? nameOf(bone) : PALM;
    const mesh = new Mesh(node.geometry, node.material);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.makeTranslation(jointOf(name).negate()).multiply(node.matrixWorld);
    found.get(name)!.push(mesh);
  });
  return found;
}

/** Without the file: the shapes of the physics themselves. */
function drawnMeshes(): { meshes: Map<string, Mesh[]>; dispose: () => void } {
  const material = new MeshStandardMaterial({ color: '#c9ccd4', roughness: 0.6 });
  const meshes = new Map<string, Mesh[]>([[PALM, PALM_HULLS.map((corners) => new Mesh(new ConvexGeometry(corners.map((corner) => new Vector3(...corner).multiplyScalar(MM))), material))]]);
  for (const { name, from, to, radius } of PHALANGES) {
    const [a, b] = [new Vector3(...from).multiplyScalar(MM), new Vector3(...to).multiplyScalar(MM)];
    const mesh = new Mesh(new CapsuleGeometry(radius * MM, a.distanceTo(b), 6, 16), material);
    mesh.position.copy(a).lerp(b, 0.5);
    mesh.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    meshes.set(name, [mesh]);
  }
  return {
    meshes,
    dispose: () => {
      for (const list of meshes.values()) for (const { geometry } of list) geometry.dispose();
      material.dispose();
    },
  };
}

type Props = {
  side: Side;
  scale: number;
  /** One for each bone: the physics moves them. */
  groups: RefObject<Map<string, Group>>;
};

export function HandRig({ side, scale, groups }: Props) {
  const invalidate = useThree((state) => state.invalidate);
  const library = useContext(KitContext);
  const [drawn, setDrawn] = useState<{ meshes: Map<string, Mesh[]>; dispose: () => void } | null>(null);
  useEffect(() => {
    let current = true;
    let made: ReturnType<typeof drawnMeshes> | null = null;
    void Promise.resolve(library?.open(ASSET) ?? null).then((file) => {
      // The library frees what comes from a file, except for the bones of this copy.
      made = file ? { meshes: meshesOf(file.scene), dispose: () => freeSkeletons(file.scene) } : drawnMeshes();
      if (!current) return made.dispose();
      setDrawn(made);
      invalidate();
    });
    return () => {
      current = false;
      made?.dispose();
    };
  }, [library, invalidate]);

  const bones = useMemo(
    () =>
      BONES.map((bone) => {
        const group = new Group();
        group.name = `hand:${bone}`;
        // A left hand is the right one in a mirror.
        group.scale.set(side === 'left' ? -scale : scale, scale, scale);
        for (const one of drawn?.meshes.get(bone) ?? []) {
          // A mesh has one parent, and React may do this twice.
          const mesh = one.clone();
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.raycast = () => {};
          group.add(mesh);
        }
        return { bone, group };
      }),
    [drawn, side, scale],
  );
  useEffect(() => {
    const own = groups.current;
    for (const { bone, group } of bones) own.set(bone, group);
    invalidate();
    return () => {
      for (const { bone, group } of bones) if (own.get(bone) === group) own.delete(bone);
    };
  }, [bones, groups, invalidate]);

  // Nothing is shown before the file is there: its groups have no meshes.
  return (
    <group name="hand">
      {bones.map(({ bone, group }) => (
        <primitive key={bone} object={group} dispose={null} />
      ))}
    </group>
  );
}
