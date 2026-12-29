import * as THREE from 'three';

/** A studio of white panels and dark gaps, on the floor too: seen from above, the sides of a part mirror the floor. */
export function studio() {
  const room = new THREE.Scene();
  const paint = (color, light = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(light), side: THREE.DoubleSide });
  room.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), paint('#cfd3d8')));
  for (const [width, height, light, ...place] of [[9, 6, 1.9, -4, 7, 4], [5, 7, 1.3, 8, 2, 3], [12, 2, 1.5, 0, 3, -8]]) {
    const lamp = new THREE.Mesh(new THREE.PlaneGeometry(width, height), paint('#ffffff', light));
    lamp.position.set(...place);
    lamp.lookAt(0, 0, 0);
    room.add(lamp);
  }
  const ground = new THREE.Mesh(new THREE.CircleGeometry(9.5, 48).rotateX(-Math.PI / 2), paint('#8d9196'));
  ground.position.y = -3;
  for (let k = 0; k < 5; k++) {
    const strip = new THREE.Mesh(new THREE.CircleGeometry(9, 12, (k * 2 * Math.PI) / 5 + 0.35, 0.62).rotateX(-Math.PI / 2), paint('#ffffff', k % 2 ? 1.4 : 1));
    strip.position.y = -2.9;
    room.add(strip);
  }
  return room.add(ground);
}
