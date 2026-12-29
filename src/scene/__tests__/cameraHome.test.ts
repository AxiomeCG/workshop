import { OrbitControls } from 'three-stdlib';
import { expect, it } from 'vitest';
import { Box3, PerspectiveCamera, Vector3 } from 'three';
import { laserBox } from '../../demos/laserBox';
import { distanceToFit, freeCamera, goHome, isAway, limitCamera, VIEW_DIRECTION, viewOfActor } from '../cameraHome';

const home = { position: new Vector3(1, 1, 2), target: new Vector3(0, 0.26, 0) };

it('says whether the camera left the default view, and forgives what the eye does not see', () => {
  const at = (position: Vector3, target = home.target) => isAway({ position, target }, home, 0.4);
  expect(at(home.position)).toBe(false);
  expect(at(new Vector3(1.001, 1, 2))).toBe(false);
  expect(at(new Vector3(1.1, 1, 2))).toBe(true);
  expect(at(home.position, new Vector3(0, 0.4, 0))).toBe(true);
});

it('looks at a side pinch from the side of the thumb, and at the rest as before', () => {
  const { actor } = laserBox.manifest.tryIt!.scenarios[0]!;
  const view = viewOfActor(actor, false)!;
  expect(view.x).toBeLessThan(0);
  expect(view.z).toBeGreaterThan(0);
  expect(viewOfActor({ ...actor!, clip: 'Pinch' }, true)).toBe(VIEW_DIRECTION);
  expect(viewOfActor({ ...actor!, clip: 'Pinch' }, false)).toBeUndefined();
  expect(viewOfActor(null, true)).toBeUndefined();
});

it('goes home and stays there, even when the view was still turning', () => {
  const element = document.createElement('div');
  Object.defineProperty(element, 'clientHeight', { value: 100 });
  Object.assign(element, { setPointerCapture() {}, releasePointerCapture() {} });
  document.body.append(element);
  const camera = new PerspectiveCamera(32, 1);
  const controls = new OrbitControls(camera, element);
  controls.enableDamping = true;
  goHome(controls, home);
  const drag = (type: string, clientX: number) =>
    element.ownerDocument.defaultView!.PointerEvent &&
    element.dispatchEvent(new PointerEvent(type, { clientX, clientY: 0, button: 0, pointerId: 1, pointerType: 'mouse', bubbles: true }));
  drag('pointerdown', 0);
  drag('pointermove', 60);
  controls.update();
  expect(isAway({ position: camera.position, target: controls.target }, home, 0.4)).toBe(true);

  goHome(controls, home);
  for (let frame = 0; frame < 60; frame++) controls.update();
  expect(camera.position.distanceTo(home.position)).toBeLessThan(1e-6);
  expect(controls.enableDamping).toBe(true);
  controls.dispose();
});

it('goes from a close-up under a board to the whole piece, and its limits never hold it on the way', () => {
  const element = document.createElement('div');
  Object.defineProperty(element, 'clientHeight', { value: 100 });
  const controls = new OrbitControls(new PerspectiveCamera(32, 1), element);
  const near = { position: new Vector3(0, 0.4, 0.25), target: new Vector3(0, 0.45, 0) };
  const whole = { nearestM: 0.36, farthestM: 7, lowest: Math.PI / 2 - 0.03 };
  const held = () => isAway({ position: controls.object.position, target: controls.target }, near, 0.1);
  // With the limits of the next shot, the camera is pushed away at once: this is what must not happen.
  Object.assign(controls, { minDistance: whole.nearestM, maxPolarAngle: whole.lowest });
  goHome(controls, near);
  expect(held()).toBe(true);
  freeCamera(controls);
  for (let share = 0; share <= 1; share += 0.1) {
    const at = { position: near.position.clone().lerp(home.position, share), target: near.target.clone().lerp(home.target, share) };
    goHome(controls, at);
    expect(isAway({ position: controls.object.position, target: controls.target }, at, 0.1)).toBe(false);
  }
  // Also when a shot stays closer and lower than the user may go by hand.
  goHome(controls, near);
  limitCamera(controls, whole);
  controls.update();
  expect(held()).toBe(false);
  goHome(controls, home);
  limitCamera(controls, whole);
  expect([controls.minDistance, controls.maxDistance, controls.maxPolarAngle]).toEqual([0.36, 7, whole.lowest]);
  controls.dispose();
});

it.each([[1.5], [1], [0.6]])('stands just far enough to see a whole bench in a view %d times as wide as high', (aspect) => {
  const bench = new Box3(new Vector3(-1.4, 0, -0.9), new Vector3(1.4, 0.1, 0.9));
  const direction = new Vector3(0.2, 0.9, 0.7).normalize();
  const camera = new PerspectiveCamera(32, aspect, 0.01, 50);
  const vertical = (32 * Math.PI) / 360;
  const center = bench.getCenter(new Vector3());
  camera.position.copy(center).addScaledVector(direction, distanceToFit(bench, direction, vertical, Math.atan(Math.tan(vertical) * aspect)));
  camera.lookAt(center);
  camera.updateMatrixWorld();
  const reach = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => {
    const seen = new Vector3(i & 1 ? 1.4 : -1.4, i & 2 ? 0.1 : 0, i & 4 ? 0.9 : -0.9).project(camera);
    return [Math.abs(seen.x), Math.abs(seen.y)];
  });
  expect(Math.max(...reach)).toBeCloseTo(1, 5);
});
