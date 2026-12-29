// @vitest-environment node
import { PerspectiveCamera, Quaternion, Raycaster, Vector2, Vector3, type Ray } from 'three';
import { describe, expect, it } from 'vitest';
import type { Joint, Vec3 } from '../../model/assemblySchema';
import { DRAG_PX, signedAngle, SNAP_SHARE, snapClosed, startJointDrag } from '../DirectJointDrag';

const RAD = Math.PI / 180;
const SIZE = { width: 1000, height: 800 };
const drawer: Joint = { id: 'drawer', name: 'Drawer', type: 'slider', classcadConstraint: '', partIds: ['front'], axis: [0, 0, 1], minM: 0, maxM: 0.24, defaultM: 0 };
const door: Joint = { id: 'door', name: 'Door', type: 'revolute', classcadConstraint: '', partIds: ['door'], axis: [0, -1, 0], pivotM: [-0.194, 0.26, 0.151], minM: 0, maxM: 105 * RAD, defaultM: 0 };

/** The camera of the app: from the front right, a little from above. */
const camera = new PerspectiveCamera(32, SIZE.width / SIZE.height, 0.02, 40);
camera.position.set(1.1, 0.9, 1.6);
camera.lookAt(0, 0.26, 0);
camera.updateMatrixWorld();
const onScreen = (point: Vector3) => {
  const { x, y } = point.clone().project(camera);
  return { x: ((x + 1) / 2) * SIZE.width, y: ((1 - y) / 2) * SIZE.height };
};
const rayAt = ({ x, y }: { x: number; y: number }): Ray => {
  const raycaster = new Raycaster();
  raycaster.setFromCamera(new Vector2((x / SIZE.width) * 2 - 1, 1 - (y / SIZE.height) * 2), camera);
  return raycaster.ray;
};
const grab = (joint: Joint, at: Vec3, value = joint.minM) => {
  const point = new Vector3(...at);
  const from = onScreen(point);
  return { from, drag: startJointDrag(joint, { value, point, ray: rayAt(from), ...from }) };
};
/** Moves the pointer onto a point of the model. */
const pull = (drag: ReturnType<typeof startJointDrag>, to: Vector3) => {
  const at = onScreen(to);
  return drag.move(at.x, at.y, rayAt(at));
};
const turned = (at: Vec3, angle: number) => {
  const pivot = new Vector3(...door.pivotM!);
  return new Vector3(...at).sub(pivot).applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(...door.axis), angle)).add(pivot);
};

describe('a slider', () => {
  it('follows the pointer: what was taken stays under it', () => {
    const { drag } = grab(drawer, [0.05, 0.42, 0.18]);
    for (const out of [0.05, 0.12, 0.2, 0.09]) expect(pull(drag, new Vector3(0.05, 0.42, 0.18 + out))).toBeCloseTo(out, 6);
  });

  it('goes on from where it was, not from 0', () => {
    const { drag } = grab(drawer, [0.05, 0.42, 0.28], 0.1);
    expect(pull(drag, new Vector3(0.05, 0.42, 0.33))).toBeCloseTo(0.15, 6);
  });

  it('stops at both ends of its travel', () => {
    const { drag } = grab(drawer, [0, 0.42, 0.18]);
    expect(pull(drag, new Vector3(0, 0.42, 0.9))).toBe(0.24);
    expect(pull(drag, new Vector3(0, 0.42, -0.9))).toBe(0);
  });

  it('works for a lid pulled up as well, along any axis', () => {
    const { drag } = grab({ ...drawer, axis: [0, 2, 0] }, [0, 0.42, 0.18]);
    expect(pull(drag, new Vector3(0, 0.52, 0.18))).toBeCloseTo(0.1, 6);
  });
});

describe('a revolute joint', () => {
  it('turns by the signed angle about its axis, by the right hand', () => {
    const [x, z] = [new Vector3(1, 0, 0), new Vector3(0, 0, 1)];
    // About −Y, from +X to +Z.
    expect(signedAngle(x, z, new Vector3(0, -1, 0))).toBeCloseTo(90 * RAD, 9);
    expect(signedAngle(x, z, new Vector3(0, 1, 0))).toBeCloseTo(-90 * RAD, 9);
  });

  it.each([[0.15, 0.11, 0.16], [0.1, 0.45, 0.16]] as Vec3[])('opens the door as far as the pointer goes, from (%d, %d, %d)', (...at) => {
    const { drag } = grab(door, at);
    for (const degrees of [12, 40, 75, 95, 30]) expect(pull(drag, turned(at, degrees * RAD))! / RAD).toBeCloseTo(degrees, 4);
  });

  it('stops at both ends, and comes back from there without a jump', () => {
    const at: Vec3 = [0.15, 0.11, 0.16];
    const { drag } = grab(door, at, 0);
    for (const degrees of [30, 60, 90, 120, 150]) pull(drag, turned(at, degrees * RAD));
    expect(pull(drag, turned(at, 150 * RAD))).toBe(door.maxM);
    expect(pull(drag, turned(at, 100 * RAD))! / RAD).toBeCloseTo(100, 4);
    for (const degrees of [60, 20, -20]) pull(drag, turned(at, degrees * RAD));
    expect(pull(drag, turned(at, -20 * RAD))).toBe(0);
  });

  it('keeps its angle while the pointer is over the horizon of its plane', () => {
    const at: Vec3 = [0.15, 0.11, 0.16];
    const { drag } = grab(door, at);
    const last = pull(drag, turned(at, 50 * RAD))!;
    expect(drag.move(500, -4000, rayAt({ x: 500, y: -4000 }))).toBe(last);
  });
});

describe('a click', () => {
  it('stays one below 5 pixels, and is a drag from there on, also when it comes back', () => {
    expect(DRAG_PX).toBe(5);
    const { from, drag } = grab(drawer, [0, 0.42, 0.18]);
    expect(drag.move(from.x + 3, from.y + 3.9, rayAt({ x: from.x + 3, y: from.y + 3.9 }))).toBeNull();
    expect(drag.dragging()).toBe(false);
    expect(drag.release()).toEqual({ kind: 'tap' });
    expect(drag.move(from.x + 3, from.y + 4, rayAt({ x: from.x + 3, y: from.y + 4 }))).not.toBeNull();
    expect(drag.dragging()).toBe(true);
    drag.move(from.x, from.y, rayAt(from));
    expect(drag.release()).toMatchObject({ kind: 'drag' });
  });
});

describe('let go', () => {
  it('closes by itself in the first 8 % of the travel, and stays where it is after that', () => {
    expect(SNAP_SHARE).toBe(0.08);
    expect(snapClosed(drawer, 0.019)).toBe(0);
    expect(snapClosed(drawer, 0.02)).toBe(0.02);
    expect(snapClosed(door, 8 * RAD)).toBe(0);
    expect(snapClosed(door, 9 * RAD)).toBe(9 * RAD);
    expect(snapClosed({ ...drawer, minM: 0.1, maxM: 0.2 }, 0.105)).toBe(0.1);
  });

  it('says where it ends, and whether it closed', () => {
    const { drag } = grab(drawer, [0, 0.42, 0.18], 0);
    pull(drag, new Vector3(0, 0.42, 0.33));
    expect(drag.release()).toEqual({ kind: 'drag', value: expect.closeTo(0.15, 6), closed: false });
    pull(drag, new Vector3(0, 0.42, 0.192));
    expect(drag.release()).toEqual({ kind: 'drag', value: 0, closed: true });
  });
});
