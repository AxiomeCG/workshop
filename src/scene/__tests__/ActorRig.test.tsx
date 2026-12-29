import { act, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber';
import { StrictMode } from 'react';
import { AnimationClip, Bone, Box3, BoxGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Quaternion, QuaternionKeyframeTrack, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3, type BufferGeometry, type Material, type Object3D, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KitLibrary } from '../../kit/kitAssets';
import { createActor } from '../../kit/proceduralActors';
import { KitContext } from '../../kit/useKit';
import { ACTOR_CLIPS, type ActorClip, type ActorId, type TryActor } from '../../model/assemblySchema';
import { ActorRig } from '../ActorRig';

extend({ Group });

const IDS = Object.keys(ACTOR_CLIPS) as ActorId[];
const boxOf = (object: Object3D) => {
  object.updateWorldMatrix(true, true);
  return new Box3().setFromObject(object, true);
};
const resources = (object: Object3D) => {
  const found = new Set<BufferGeometry | Material>();
  object.traverse((node) => {
    if (node instanceof Mesh) found.add(node.geometry).add(node.material);
  });
  return found;
};

describe('the actors drawn here, until the files of the kit are there', () => {
  it('has a dummy 1.75 m tall on the floor, and a hand of 185 mm from its wrist', () => {
    const dummy = boxOf(createActor('workshop-dummy').scene);
    expect(dummy.min.y).toBeCloseTo(0, 2);
    expect(dummy.max.y).toBeCloseTo(1.75, 2);
    const hand = boxOf(createActor('workshop-hand').scene);
    expect(hand.max.z).toBeCloseTo(0.185, 2);
    // The palm is down: the thumb of a right hand is then on the +X side.
    expect(hand.max.x).toBeGreaterThan(-hand.min.x);
  });

  it.each(IDS)('%s has the bones of Mixamo and every clip of the contract, each on bones it has', (id) => {
    const { scene, clips } = createActor(id);
    expect(clips.map(({ name }) => name).sort()).toEqual([...ACTOR_CLIPS[id]].sort());
    for (const clip of clips) {
      expect(clip.tracks.length).toBeGreaterThan(0);
      for (const { name } of clip.tracks) expect(scene.getObjectByName(name.split('.')[0]!), name).toBeTruthy();
    }
    const bones = id === 'workshop-dummy'
      ? ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'RightFoot', 'LeftToeBase']
      : ['RightHand', 'RightHandThumb1', 'RightHandIndex1', 'RightHandMiddle2', 'RightHandRing3', 'RightHandPinky3'];
    for (const bone of bones) expect(scene.getObjectByName(`mixamorig${bone}`), bone).toBeTruthy();
  });

  it.each(IDS)('%s gives everything back', (id) => {
    const actor = createActor(id);
    const all = resources(actor.scene);
    const freed = new Set<unknown>();
    for (const one of all) (one as Material).addEventListener('dispose', () => freed.add(one));
    actor.dispose();
    expect(all.size).toBeGreaterThan(3);
    expect(freed.size).toBe(all.size);
  });
});

const canvas = document.createElement('canvas');
const renderer = {
  domElement: canvas, render() {}, setPixelRatio() {}, setSize() {}, dispose() {}, forceContextLoss() {}, shadowMap: {},
  xr: { addEventListener() {}, removeEventListener() {} },
} as unknown as WebGLRenderer;

let root: ReconcilerRoot<HTMLCanvasElement>;
let store: ReturnType<typeof root.render>;
let kit: KitLibrary | null;
let atMs: number;

const show = (actor: TryActor | null, clip?: ActorClip) =>
  act(async () => {
    store = root.render(
      <StrictMode>
        <KitContext.Provider value={kit}>{actor && <ActorRig actor={actor} clip={clip ?? actor.clip} />}</KitContext.Provider>
      </StrictMode>,
    );
  });
const run = (seconds: number) =>
  act(async () => {
    for (let i = 0; i < seconds * 30; i++) store.getState().advance((atMs += 1 / 30), true);
  });
const find = (name: string) => store.getState().scene.getObjectByName(name)!;
const at = (name: string) => {
  store.getState().scene.updateMatrixWorld(true);
  return find(name).getWorldPosition(new Vector3());
};

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  kit = null;
  atMs = 0;
  root = createRoot(canvas);
  await root.configure({ gl: renderer, frameloop: 'never', size: { width: 10, height: 10, top: 0, left: 0 } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const DUMMY: TryActor = { assetId: 'workshop-dummy', clip: 'Idle', anchorM: [1, 0, 2], rotationYDeg: 90, scale: 0.5 };
const HAND: TryActor = { assetId: 'workshop-hand', clip: 'Grasp', anchorM: [0, 0.5, 0.3], rotationYDeg: 180 };

describe('ActorRig', () => {
  it('puts the actor at its anchor, at its scale and turned', async () => {
    await show(DUMMY);
    const box = boxOf(find('actor'));
    expect(box.max.y).toBeCloseTo(0.875, 2);
    expect(box.getCenter(new Vector3()).x).toBeCloseTo(1, 1);
    // Its toes, ahead of its ankles, now point to +X.
    expect(at('mixamorigLeftToeBase').x).toBeGreaterThan(at('mixamorigLeftFoot').x + 0.03);
  });

  it.each(IDS.flatMap((id) => ACTOR_CLIPS[id].map((clip) => [id, clip] as const)))('%s plays %s and stays above the floor', async (id, clip) => {
    await show({ assetId: id, clip, anchorM: [0, id === 'workshop-hand' ? 0.5 : 0, 0] });
    await run(3);
    const { min, max } = boxOf(find('actor'));
    expect(min.toArray().concat(max.toArray()).every(Number.isFinite)).toBe(true);
    expect(min.y).toBeGreaterThan(-0.02);
  });

  it('sits with its hips on a chair, and its feet on the floor', async () => {
    await show({ ...DUMMY, scale: 1, clip: 'Sit' });
    await run(3);
    expect(at('mixamorigHips').y).toBeGreaterThan(0.45);
    expect(at('mixamorigHips').y).toBeLessThan(0.6);
    expect(boxOf(find('actor')).min.y).toBeCloseTo(0, 1);
  });

  it('goes from one clip to the next; an open hand steps back from what it held', async () => {
    await show(HAND);
    await run(1.5);
    const holding = at('mixamorigRightHand').z;
    const curled = at('mixamorigRightHandMiddle3').y;
    await show(HAND, 'Open');
    await run(1.5);
    // It points to −Z, so back is +Z.
    expect(at('mixamorigRightHand').z).toBeGreaterThan(holding + 0.05);
    expect(at('mixamorigRightHandMiddle3').y).toBeGreaterThan(curled + 0.01);
    await show(HAND, 'Grasp');
    await run(1.5);
    expect(at('mixamorigRightHand').z).toBeCloseTo(holding, 2);
  });

  it('comes to rest: then no more frames are asked for', async () => {
    await show(DUMMY);
    const asked = vi.fn();
    store.setState({ invalidate: asked });
    await show({ ...DUMMY }, 'Reach');
    await run(1);
    expect(asked).toHaveBeenCalled();
    await run(6);
    asked.mockClear();
    await run(2);
    expect(asked).not.toHaveBeenCalled();
  });

  it('is not in the way of a click', async () => {
    await show(HAND);
    find('actor').traverse((node) => {
      if (node instanceof Mesh) expect(node.raycast({} as never, [])).toBeUndefined();
    });
  });

  it('frees what it drew when it leaves', async () => {
    await show(HAND);
    const all = resources(find('actor'));
    const freed = new Set<unknown>();
    for (const one of all) (one as Material).addEventListener('dispose', () => freed.add(one));
    await show(null);
    expect(freed.size).toBe(all.size);
  });

  it('gives back the bones that its own copy of a file has on the GPU, and not those of the file', async () => {
    const bone = new Bone();
    bone.name = 'mixamorigRightHand';
    const geometry = new BoxGeometry(0.1, 0.1, 0.1);
    const { count } = geometry.attributes.position!;
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(count * 4), 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    const skinned = new SkinnedMesh(geometry, new MeshStandardMaterial());
    skinned.name = 'skin';
    skinned.add(bone);
    skinned.bind(new Skeleton([bone]));
    const manifest = { assets: [{ id: 'workshop-hand', file: 'actors/workshop-hand.glb' }] };
    kit = new KitLibrary({ fetcher: async () => new Response(JSON.stringify(manifest)), loadModel: async () => ({ scene: new Group().add(skinned), animations: [] }) });
    await show(HAND);
    await vi.waitFor(() => expect(find('skin')).toBeTruthy());
    const { skeleton } = find('skin') as SkinnedMesh;
    expect(skeleton).not.toBe(skinned.skeleton);
    // What the renderer does the first time it draws it.
    const freed = vi.fn();
    skeleton.computeBoneTexture().boneTexture!.addEventListener('dispose', freed);
    skinned.skeleton.computeBoneTexture();
    await show(null);
    expect(freed).toHaveBeenCalledTimes(1);
    expect(skeleton.boneTexture).toBeNull();
    expect(skinned.skeleton.boneTexture).not.toBeNull();
    kit.dispose();
    await vi.waitFor(() => expect(skinned.skeleton.boneTexture).toBeNull());
  });

  it.each([['Push', 0], ['Sit', 0], ['Idle', 1]] as const)('plays %s of a file that ends as it began: again after its end %d times', async (name, again) => {
    const file = () => {
      const bone = new Mesh(new BoxGeometry(0.1, 0.1, 0.1), new MeshStandardMaterial());
      bone.name = 'mixamorigSpine';
      const turned = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 1);
      const clip = new AnimationClip(name, -1, [new QuaternionKeyframeTrack('mixamorigSpine.quaternion', [0, 0.5, 1], [0, 0, 0, 1, ...turned.toArray(), 0, 0, 0, 1])]);
      return { scene: new Group().add(bone), animations: [clip] };
    };
    const manifest = { assets: [{ id: 'workshop-dummy', file: 'actors/workshop-dummy.glb' }] };
    kit = new KitLibrary({ fetcher: async () => new Response(JSON.stringify(manifest)), loadModel: async () => file() });
    await show({ ...DUMMY, clip: name });
    await vi.waitFor(() => expect(find('mixamorigHead')).toBeUndefined());
    await run(0.5);
    expect(find('mixamorigSpine').rotation.x).toBeGreaterThan(0.8);
    await run(1);
    expect(find('mixamorigSpine').rotation.x > 0.8).toBe(again > 0);
    kit.dispose();
  });

  it('gives the hand of the kit the side pinch, which its file does not have', async () => {
    const drawn = createActor('workshop-hand');
    const manifest = { assets: [{ id: 'workshop-hand', file: 'actors/workshop-hand.glb' }] };
    drawn.scene.userData.fromFile = true;
    kit = new KitLibrary({ fetcher: async () => new Response(JSON.stringify(manifest)), loadModel: async () => ({ scene: drawn.scene, animations: [] }) });
    await show(HAND, 'SidePinch');
    await vi.waitFor(() => expect(find('actor').getObjectByProperty('userData', drawn.scene.userData) ?? find('actor').children[0]!.children[0]!.userData.fromFile).toBeTruthy());
    const before = find('mixamorigRightHandIndex2').quaternion.clone();
    await run(1);
    expect(find('mixamorigRightHandIndex2').quaternion.angleTo(before)).toBeGreaterThan(0.5);
    kit.dispose();
  });

  it('takes the file of the kit once it is there, plays its clip, and leaves its memory to the library', async () => {
    const file = () => {
      const bone = new Mesh(new BoxGeometry(0.1, 0.1, 0.1), new MeshStandardMaterial());
      bone.name = 'mixamorigRightHand';
      const turned = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 1);
      const clip = new AnimationClip('Grasp', -1, [new QuaternionKeyframeTrack('mixamorigRightHand.quaternion', [0, 0.5], [0, 0, 0, 1, ...turned.toArray()])]);
      return { scene: new Group().add(bone), animations: [clip] };
    };
    const manifest = { assets: [{ id: 'workshop-hand', file: 'actors/workshop-hand.glb' }] };
    kit = new KitLibrary({ fetcher: async () => new Response(JSON.stringify(manifest)), loadModel: async () => file() });
    await show(HAND);
    await vi.waitFor(() => expect(find('mixamorigRightHandIndex1')).toBeUndefined());
    await run(1);
    expect(find('mixamorigRightHand').rotation.x).toBeCloseTo(1, 2);
    const freed = vi.fn();
    (find('mixamorigRightHand') as Mesh).geometry.addEventListener('dispose', freed);
    // A clip the file does not have changes nothing.
    await show(HAND, 'Pinch');
    await run(0.5);
    await show(null);
    expect(freed).not.toHaveBeenCalled();
    kit.dispose();
    await vi.waitFor(() => expect(freed).toHaveBeenCalledTimes(1));
  });
});
