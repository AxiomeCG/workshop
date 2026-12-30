import { Color, DoubleSide, MeshStandardMaterial, SRGBColorSpace, Vector3, type BufferGeometry } from 'three';
import { MOST_LIGHTS, type Material } from '../model/assemblySchema';
import { tintOf } from '../model/lighting';

const VERTEX_DECLARATIONS = /* glsl */ `
  varying vec3 vObjectPosition;
  varying vec3 vObjectNormal;
`;

const FRAGMENT_DECLARATIONS = /* glsl */ `
  varying vec3 vObjectPosition;
  varying vec3 vObjectNormal;
  uniform vec3 uGrainAxis;
  uniform vec3 uThinAxis;
  uniform vec3 uOrigin;
  uniform float uWood;
  uniform float uPlywood;
  uniform float uLayered;
  uniform vec3 uCutColor;

  float grainHash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float grainNoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(grainHash(i), grainHash(i + vec3(1, 0, 0)), f.x),
          mix(grainHash(i + vec3(0, 1, 0)), grainHash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(grainHash(i + vec3(0, 0, 1)), grainHash(i + vec3(1, 0, 1)), f.x),
          mix(grainHash(i + vec3(0, 1, 1)), grainHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
`;

/** Wood grain along the longest side, and the veneer layers on the edges of plywood. */
const WOOD_COLOR = /* glsl */ `
  if (uWood > 0.5) {
    vec3 p = vObjectPosition - uOrigin;
    vec3 crossAxis = cross(uGrainAxis, uThinAxis);
    float along = dot(p, uGrainAxis);
    float across = dot(p, crossAxis);
    float through = dot(p, uThinAxis);
    float figure = grainNoise(vec3(along * 5.0, across * 26.0, through * 26.0) + 7.0);
    float streaks = grainNoise(vec3(along * 14.0, across * 420.0, through * 420.0) + 31.0);
    float bands = 0.5 + 0.5 * sin((across * 120.0) + figure * 9.0);
    diffuseColor.rgb *= 0.90 + 0.10 * figure + 0.05 * bands + 0.07 * (streaks - 0.5);

    float onEdge = uPlywood * step(abs(dot(normalize(vObjectNormal), uThinAxis)), 0.5);
    float layer = through / 0.0045;
    float sharpness = clamp(1.2 - fwidth(layer) * 1.2, 0.0, 1.0);
    float stripe = smoothstep(0.35, 0.65, abs(fract(layer) - 0.5) * 2.0);
    diffuseColor.rgb *= mix(1.0, mix(0.84, mix(0.58, 1.02, stripe), sharpness), onEdge);
  }
`;

/** The lines a 3D printer leaves, one for every few layers: the real ones are finer than a pixel. */
const LAYER_COLOR = /* glsl */ `
  if (uLayered > 0.5) {
    float line = vObjectPosition.y / 0.001;
    float seen = clamp(1.3 - fwidth(line) * 2.0, 0.0, 1.0) * step(abs(normalize(vObjectNormal).y), 0.9);
    diffuseColor.rgb *= 1.0 - 0.16 * seen * smoothstep(0.55, 1.0, abs(fract(line) - 0.5) * 2.0);
  }
`;

/** Inside of a cut part: a flat, hatched color, so that a hollow mesh reads as solid material. */
const CUT_FACE = /* glsl */ `
  if (!gl_FrontFacing) {
    float hatch = step(mod(gl_FragCoord.x + gl_FragCoord.y, 11.0), 1.6);
    gl_FragColor = vec4(uCutColor * mix(1.0, 0.62, hatch), 1.0);
  }
`;

/** How bright each lamp of the model is on screen, as a color. */
export type LampColors = { value: Color[] };

/** What comes out of a wall that lets light through: `glow` has one number for each lamp. */
const GLOW_COLOR = /* glsl */ `
  totalEmissiveRadiance += uTint * (uLamps[0] * vGlow.x + uLamps[1] * vGlow.y + uLamps[2] * vGlow.z + uLamps[3] * vGlow.w);
`;

const axisVector = (index: number) => new Vector3().setComponent(index, 1);

export const isWood = (material: Material) => /ply|wood|oak|birch|beech|pine|ash|walnut|maple/i.test(material.name);

/** How much light a clear plastic or a glass stops. */
export const opacityOf = (material: Material) => (/crystal|clear|glass/i.test(material.name) ? 0.46 : 1);
const isPrintable = (material: Material) => /\b(PLA|PETG|ABS|ASA)\b/.test(material.name);

/** Pushes the faces back a little, so that the edge lines on them do not flicker. What is inside of the wood goes back as far, or it would show through. */
export const PUSHED_BACK = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 } as const;

/** With `lamps`, the geometry must have a `glow`: see `wallMeshes` in `src/model/lighting.ts`. */
export function createPartMaterial(material: Material, geometry: BufferGeometry, lamps?: LampColors): MeshStandardMaterial {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const size = box.getSize(new Vector3()).toArray();
  const thin = size.indexOf(Math.min(...size));
  let grain = size.indexOf(Math.max(...size));
  if (grain === thin) grain = (thin + 1) % 3;

  const result = new MeshStandardMaterial({
    color: material.color,
    roughness: material.roughness,
    metalness: material.metalness,
    ...PUSHED_BACK,
  });
  // Drawn after tone mapping, so it is given as it should appear.
  const cut = new Color(material.color).offsetHSL(0, 0.08, -0.08).getRGB(new Color(), SRGBColorSpace);
  const uniforms = {
    uGrainAxis: { value: axisVector(grain) },
    uThinAxis: { value: axisVector(thin) },
    uOrigin: { value: box.getCenter(new Vector3()) },
    uWood: { value: isWood(material) ? 1 : 0 },
    uLayered: { value: isPrintable(material) ? 1 : 0 },
    uPlywood: { value: /ply/i.test(material.name) ? 1 : 0 },
    uCutColor: { value: new Vector3(cut.r, cut.g, cut.b) },
  };
  result.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    if (lamps) {
      Object.assign(shader.uniforms, { uLamps: lamps, uTint: { value: new Vector3(...tintOf(material)) } });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 glow;\nvarying vec4 vGlow;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec4 vGlow;\nuniform vec3 uTint;\nuniform vec3 uLamps[${MOST_LIGHTS}];`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${GLOW_COLOR}`);
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_DECLARATIONS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjectPosition = position;\nvObjectNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_DECLARATIONS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${WOOD_COLOR}${LAYER_COLOR}`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>\n${CUT_FACE}`);
  };
  result.customProgramCacheKey = () => (lamps ? 'workshop-part-glow' : 'workshop-part');
  return result;
}

/** Shows the inside of the part while a section is on. */
export function setSectioned(material: MeshStandardMaterial, planes: MeshStandardMaterial['clippingPlanes']): void {
  material.clippingPlanes = planes;
  material.clipShadows = true;
  if (planes && planes.length > 0) material.side = DoubleSide;
  material.needsUpdate = true;
}
