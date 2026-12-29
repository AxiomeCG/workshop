// @vitest-environment node
/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { AnimationMixer, DoubleSide, Group, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { createActor } from '../../kit/proceduralActors';
import { builtInAssembly, loadAssembly, type Assembly } from '../../model/loadAssembly';
import { parseGlb } from '../../model/meshLoader';

const read = async (path: string) => {
  const file = await readFile(path);
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
};
let cad: Assembly;
beforeAll(async () => {
  cad = await loadAssembly('public/demos/nightstand/assembly.json', {
    fetcher: async (path) => new Response(await readFile(path, 'utf8')),
    loadMesh: async (path) => parseGlb(await read(path)),
  });
  expect(cad.source).toBe('bundle');
});

/** The hand of the first scenario as it holds the drawer: every point of its skin, by bone. */
function holding({ manifest }: Assembly) {
  const { anchorM, rotationYDeg = 0, scale = 1 } = manifest.tryIt!.scenarios[0]!.actor!;
  const { scene, clips } = createActor('workshop-hand');
  const place = new Group().add(scene);
  place.position.set(...anchorM);
  place.rotation.y = (rotationYDeg * Math.PI) / 180;
  scene.scale.setScalar(scale);
  const grasp = clips.find(({ name }) => name === 'Grasp')!;
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(grasp).play();
  mixer.update(grasp.duration - 1e-4);
  place.updateMatrixWorld(true);
  const skin: { bone: string; at: Vector3 }[] = [];
  scene.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    for (let i = 0; i < node.geometry.attributes.position.count; i++) {
      skin.push({ bone: node.parent!.name.replace('mixamorigRightHand', ''), at: node.getVertexPosition(i, new Vector3()).applyMatrix4(node.matrixWorld) });
    }
  });
  const fingers = new Vector3(0, 0, 1).transformDirection(place.matrixWorld);
  return { skin, fingers };
}

/** The points that are in the wood of a part: a ray out of them goes through its skin an odd number of times. */
function inWood({ geometries }: Assembly, partId: string, points: Vector3[]) {
  const geometry = geometries.get(partId)!;
  geometry.computeBoundingBox();
  const wood = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
  const out = new Vector3(0.31, 0.83, 0.47).normalize();
  const ray = new Raycaster();
  return points.filter((at) => {
    if (!geometry.boundingBox!.containsPoint(at)) return false;
    ray.set(at, out);
    // An edge between two triangles is hit twice at the same place.
    const hits = ray.intersectObject(wood).map(({ distance }) => distance);
    return hits.filter((distance, i) => i === 0 || distance - hits[i - 1]! > 1e-7).length % 2 === 1;
  });
}

describe.each([['ClassCAD bundle', () => cad], ['built-in model', () => builtInAssembly()]] as const)('the hand on the drawer, %s', (_, assembly) => {
  it('is in line with the way the drawer opens', () => {
    const { fingers } = holding(assembly());
    const axis = new Vector3(...assembly().manifest.joints[0]!.axis);
    expect(fingers.dot(axis)).toBeCloseTo(-1, 6);
  });

  it('holds the finger pull: four fingers go over it and down behind the front', () => {
    const { skin } = holding(assembly());
    const front = assembly().manifest.parts.find(({ id }) => id === 'drawer-front')!;
    const behindM = front.assembledCenterM[2] - front.dimensionsMm.z / 2000;
    const topM = front.assembledCenterM[1] + front.dimensionsMm.y / 2000;
    for (const finger of ['Index3', 'Middle3', 'Ring3', 'Pinky3']) {
      const tip = skin.filter(({ bone }) => bone === finger).map(({ at }) => at);
      expect(Math.max(...tip.map(({ z }) => z)), finger).toBeLessThan(behindM);
      // Lower than the pull, which is 28 mm deep, and close to the wood.
      expect(Math.min(...tip.map(({ y }) => y)), finger).toBeLessThan(topM - 0.032);
      expect(Math.max(...tip.map(({ z }) => z)), finger).toBeGreaterThan(behindM - 0.025);
    }
    const thumb = skin.filter(({ bone }) => bone === 'Thumb3').map(({ at }) => at);
    expect(Math.min(...thumb.map(({ z }) => z))).toBeGreaterThan(front.assembledCenterM[2] + front.dimensionsMm.z / 2000);
  });

  it('is not in the wood anywhere, also with the drawer closed under the top', () => {
    const points = holding(assembly()).skin.map(({ at }) => at);
    expect(points.length).toBeGreaterThan(5000);
    const inside = assembly().manifest.parts.map(({ id }) => [id, inWood(assembly(), id, points).length] as const).filter(([, count]) => count > 0);
    expect(inside).toEqual([]);
  });
});
