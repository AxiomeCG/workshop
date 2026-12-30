/**
 * The lamps of a model in Try it. Each one is a light with everything around it in its way. What comes out through the
 * walls is one more light, in the middle of what shines: only what is opaque and large stands in the way of that one.
 */

import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { Color, DoubleSide, FrontSide, Mesh, MeshStandardMaterial, PointLight, Quaternion, Vector3, type BufferGeometry, type Object3D } from 'three';
import { MOST_LIGHTS, type Light, type Vec3 } from '../model/assemblySchema';
import { exposureOf, seenColor, wallMeshes, type Shine } from '../model/lighting';
import type { Assembly } from '../model/loadAssembly';
import type { Reading } from '../model/wallReading';
import type { LampColors } from './partMaterial';
import { modelBounds } from './section';
import { SOFT, SOFT_MAP } from './softShadows';

export type LampView = {
  /** The lights of the room are off. */
  dark: boolean;
  /** The lamps that are off, by id. */
  off: ReadonlySet<string>;
  /** Of all that they give, from 0 to 100. */
  percent: number;
  /** The walls in the colors of how much light comes through, in place of the light itself. */
  walls: boolean;
  /** What comes out of the walls now, and what the view is set for: the same whatever they are in. Null while they are read. */
  light: { reading: Reading; now: Shine; most: Shine } | null;
};

export type Shining = {
  lights: Light[];
  now: Shine | null;
  /** Of the parts that shine. */
  meshes: Map<string, BufferGeometry> | null;
  /** What each lamp gives now, in lumens as they are on screen, and its color. */
  powers: number[];
  tints: Vec3[];
  /** Both at once, for the walls. */
  colors: LampColors;
};

/** The lamps as they are set, and the walls as they shine. Null for a model without a lamp. */
export function useShining(assembly: Assembly, view: LampView | undefined): Shining | null {
  const { lights } = assembly.manifest;
  const light = view?.light ?? null;
  const meshes = useMemo(() => light && wallMeshes(light.reading, light.now), [light]);
  useEffect(() => () => meshes?.forEach((geometry) => geometry.dispose()), [meshes]);

  const colors = useMemo((): LampColors => ({ value: Array.from({ length: MOST_LIGHTS }, () => new Color(0, 0, 0)) }), []);
  const sizeM = useMemo(() => modelBounds(assembly.geometries).getSize(new Vector3()).length(), [assembly]);
  if (!lights || !view) return null;
  const perLux = exposureOf(lights, light?.most ?? null, view.dark, sizeM);
  const given = lights.map(({ id, lumens }) => (view.off.has(id) ? 0 : (lumens * view.percent) / 100));
  const tints = lights.map(({ kelvin }) => seenColor(kelvin, view.dark));
  tints.forEach((tint, k) => colors.value[k]!.setRGB(...tint).multiplyScalar(given[k]! * perLux.walls));
  return { lights, now: light?.now ?? null, meshes, powers: given.map((lumens) => lumens * perLux.around), tints, colors };
}

/** Of the shadows: one layer for each lamp, then the one of the walls. Layer 0 is what the camera sees. */
const layerOf = (lamp: number) => 1 + lamp;
const WALLS_LAYER = 1 + MOST_LIGHTS;
/** Nearer than this to a lamp, nothing throws a shadow. */
const NEAR_M = 0.004;
const FAR_M = 6;
const PER_LUMEN = 1 / (4 * Math.PI);
const DOT_M = 0.0025;
const noHit = () => null;

const SHADOW = { 'shadow-camera-near': NEAR_M, 'shadow-camera-far': FAR_M, 'shadow-bias': -0.00005, 'shadow-normalBias': 0.0005, 'shadow-autoUpdate': false } as const;

/** Behind a lamp that looks one way. A shadow is six pictures: in their corners, things are seen √3 times as far as `NEAR_M` at the nearest. */
const SHADE_M = 2 * NEAR_M;
const UP = new Vector3(0, 1, 0);

/** One lamp, in the group of the part it is in. The point itself is seen when nothing is around it. */
export function Lamp({ index, shining: { lights, powers, tints } }: { index: number; shining: Shining }) {
  const { positionM, aim } = lights[index]!;
  const color = new Color(...tints[index]!);
  return (
    <group position={positionM}>
      <pointLight
        ref={(light) => void light?.shadow.camera.layers.set(layerOf(index))}
        name="lamp-light" color={color} intensity={powers[index]! * PER_LUMEN * (aim ? 2 : 1)} castShadow shadow-mapSize={[512, 512]} shadow-radius={2} {...SHADOW}
      />
      {aim && (
        // It gives all of its light ahead. The other half is in the shadow of this, which nothing else sees.
        <mesh
          ref={(mesh) => void mesh?.layers.set(layerOf(index))}
          name="lamp-shade" castShadow raycast={noHit} userData={{ shade: true }} quaternion={new Quaternion().setFromUnitVectors(UP, new Vector3(...aim).normalize())}
        >
          <sphereGeometry args={[SHADE_M, 32, 8, 0, 2 * Math.PI, Math.PI / 2, Math.PI / 2]} />
          <meshBasicMaterial side={DoubleSide} />
        </mesh>
      )}
      {powers[index]! > 0 && (
        <mesh name="lamp-dot" raycast={noHit}>
          <sphereGeometry args={[DOT_M, 16, 12]} />
          <meshBasicMaterial color={color.clone().multiplyScalar(2)} />
        </mesh>
      )}
    </group>
  );
}

/** What comes out through the walls: they shine as one lamp. */
export function WallsLight({ shining: { now, powers, tints } }: { shining: Shining }) {
  const { color, center, power } = useMemo(() => {
    const [sum, center] = [new Color(0, 0, 0), new Vector3()];
    let power = 0;
    now?.through.forEach(({ share, tint, centerM }, k) => {
      const out = powers[k]! * share;
      sum.add(new Color(...tints[k]!).multiply(new Color(...tint)).multiplyScalar(out));
      center.addScaledVector(new Vector3(...centerM), out);
      power += out;
    });
    return power > 0 ? { color: sum.multiplyScalar(1 / power), center: center.divideScalar(power), power } : { color: sum, center, power };
    // Both are made again on every render.
  }, [now, powers.join(), tints.join()]);
  return (
    <pointLight
      ref={(light) => void light?.shadow.camera.layers.set(WALLS_LAYER)}
      name="walls-light" position={center} color={color} intensity={power * PER_LUMEN} castShadow shadow-mapSize={[SOFT_MAP, SOFT_MAP]} shadow-radius={SOFT * SOFT_MAP} {...SHADOW}
    />
  );
}

/** Seen from what a large wall lights, a thing under this share of its size is no shadow at all. */
const TOO_SMALL = 0.4;

/**
 * Three.js draws shadows from the far side of things. A wide blur then looks past a foot that is one with its saucer, and
 * the saucer is lit through the cup: for the walls, the near side is drawn.
 */
const nearSideForWalls: Object3D['onBeforeShadow'] = (_renderer, _object, _camera, shadowCamera, _geometry, depthMaterial) => {
  if (shadowCamera.layers.isEnabled(WALLS_LAYER)) depthMaterial.side = FrontSide;
};

/** Draws the shadows of the lamps again when something has moved, and not when only the camera has: they are six pictures each. */
export function LampShadows({ shining: { lights, meshes, powers } }: { shining: Shining }) {
  const scene = useThree((state) => state.scene);
  const seen = useRef(NaN);
  const wallsM = useMemo(() => Math.max(0, ...[...(meshes?.values() ?? [])].map((geometry) => sizeOf(geometry))), [meshes]);
  useEffect(() => void (seen.current = NaN), [meshes, powers.join()]);
  useFrame(({ invalidate }) => {
    let now = 0;
    scene.traverse(({ matrixWorld: { elements: m } }) => {
      now += m[12]! * 3 + m[13]! * 5 + m[14]! * 7 + m[0]! + m[5]! * 11 + m[10]! * 13;
    });
    if (now === seen.current) return;
    seen.current = now;
    scene.traverse((node) => {
      if (node instanceof PointLight) node.shadow.needsUpdate = true;
      if (!(node instanceof Mesh) || node.userData.shade) return;
      node.onBeforeShadow = nearSideForWalls;
      const { partId, clear } = node.userData as { partId?: string; clear?: boolean };
      lights.forEach((light, k) => (light.partId !== undefined && light.partId === partId ? node.layers.disable(layerOf(k)) : node.layers.enable(layerOf(k))));
      if (clear || sizeOf(node.geometry as BufferGeometry) < wallsM * TOO_SMALL) node.layers.disable(WALLS_LAYER);
      else node.layers.enable(WALLS_LAYER);
    });
    // The places above are those of the last frame: one more, for where things are now.
    invalidate();
  });
  return null;
}

function sizeOf(geometry: BufferGeometry): number {
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  return geometry.boundingSphere!.radius;
}

/** A part in the colors of how much light its walls let through. */
export function WallColors({ partId, geometry }: { partId: string; geometry: BufferGeometry }) {
  const material = useMemo(() => new MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), []);
  useEffect(() => () => material.dispose(), [material]);
  return <mesh name="wall-colors" geometry={geometry} material={material} castShadow receiveShadow userData={{ partId, clear: true }} />;
}
