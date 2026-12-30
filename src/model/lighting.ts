/**
 * The lamps of a model, and what comes out through its walls, for the plastic and the thickness one asks for. The meshes are
 * read before, by `wallReading.ts`: this takes next to no time, so that several filaments can be compared.
 *
 * It is an estimate. A lamp is a point. Each place of a wall lets light through as a flat wall as thick would, and throws
 * some back to every side. It adds up: `bounces.ts` follows the light until all of it is out, or lost in the plastic or on
 * something opaque, and says how sure that is.
 */

import { BufferGeometry, Color, Float32BufferAttribute, Vector3 } from 'three';
import { heatColor } from '../physics/beamStress';
import { MOST_LIGHTS, type Light, type Material, type Vec3 } from './assemblySchema';
import { AWAY, brightnessOf, endsOf } from './bounces';
import { opticsOf } from './filaments';
import { plasticOf, type Numbers, type Passage } from './wallOptics';
import { LOOKS, under, type Reading } from './wallReading';

const asBrightAsWhite = (rgb: number[]): Vec3 => rgb.map((value) => value / brightnessOf(rgb)) as Vec3;

/** The color of a light by its temperature, as linear red, green and blue that are as bright as white light of the same lumens. */
export function lightColor(kelvin: number): Vec3 {
  // The black body curve of Kim et al. (2002), then from CIE xy to sRGB.
  const t = 1000 / kelvin;
  const x = kelvin < 4000 ? ((-0.2661239 * t - 0.2343589) * t + 0.8776956) * t + 0.17991 : ((-3.0258469 * t + 2.1070379) * t + 0.2226347) * t + 0.24039;
  const y =
    kelvin < 2222 ? ((-1.1063814 * x - 1.3481102) * x + 2.18555832) * x - 0.20219683
    : kelvin < 4000 ? ((-0.9549476 * x - 1.37418593) * x + 2.09137015) * x - 0.16748867
    : ((3.081758 * x - 5.8733867) * x + 3.75112997) * x - 0.37001483;
  const [X, Z] = [x / y, (1 - x - y) / y];
  return asBrightAsWhite([3.2406 * X - 1.5372 - 0.4986 * Z, -0.9689 * X + 1.8758 + 0.0415 * Z, 0.0557 * X - 0.204 + 1.057 * Z].map((value) => Math.max(0, value)));
}

/** The color of a lamp as it looks. In the dark, the eye gets used to it, about half way: a warm lamp is not orange there. */
export const seenColor = (kelvin: number, dark: boolean): Vec3 => (dark ? asBrightAsWhite(lightColor(kelvin).map(Math.sqrt)) : lightColor(kelvin));

/** The studio of the 3D view is as bright as a room of 400 lux: there, one lux is this much light on screen. */
const PER_LUX = 0.01;
/** In the dark, the view gets used to the lamps: white paper is this bright on screen, as far from one as the model is large. */
const DIM = 0.25;
/** The walls are not shown brighter than this. A screen has little more to show, and the thick places would look like the thin ones. */
const BRIGHT = 0.95;

/**
 * How much light one lux is on screen, for what the lamps shine on and for the walls they shine through. `shine` is the one
 * the view is set for: it stays the same from one filament to the next, or the dim ones would look as bright as the others.
 * `sizeM` is that of the model.
 */
export function exposureOf(lights: Light[], shine: Pick<Shine, 'out' | 'brightest'> | null, dark: boolean, sizeM: number): { around: number; walls: number } {
  const out = Math.max(...lights.map(({ lumens }, k) => lumens * (shine?.out[k] ?? 1)));
  const around = dark && out > 0 ? (DIM * Math.PI * 4 * Math.PI * sizeM ** 2) / out : PER_LUX;
  const brightest = Math.max(...lights.map(({ lumens }, k) => lumens * (shine?.brightest[k] ?? 0)));
  return { around, walls: Math.min(around, BRIGHT / brightest) };
}

/** Of the walls, from those that let little light through to those that let the most. */
const WALL_STOPS = [[0x24, 0x18, 0x4a], [0x8a, 0x2f, 0x86], [0xea, 0x6a, 0x3c], [0xff, 0xd4, 0x00]] as const;
export const WALL_STOPS_CSS = WALL_STOPS.map((stop) => `rgb(${stop.join(', ')})`);

/** What light becomes on its way through a material: it meets its color once, where what is thrown back meets it twice. */
export const tintOf = ({ color }: Material): Vec3 => new Color(color).toArray().map(Math.sqrt) as Vec3;

/** What the walls are made of. What is left out is as in the model. */
export type Choice = {
  /** Of all that lets light through. Left out, each part is in its own plastic, and dark when that was not measured. */
  optics?: Numbers;
  /** At the usual place of the walls around the lamps, in millimeters. They are thicker or thinner by as much everywhere, on the inside. */
  wallMm?: number;
};

/** What comes out of a model, with all its lamps on. */
export type LightOut = {
  /** Shares of what the lamps give: through the walls, and with nothing in the way. */
  walls: number;
  open: number;
  /** The bright places of the walls are this many times as bright as the dark ones: 1 when they shine evenly, and `MOST_CONTRAST` at most. */
  contrast: number;
  /** Of what comes through the walls, the share that comes straight from a lamp, and was not turned by the plastic. */
  straight: number;
};

export type Shine = LightOut & {
  /** Of each wall, at each of its points: how bright each lamp makes it, in cd/m² for one lumen, and the share of the light behind it that it lets through. */
  shown: { glow: Float32Array; lets: Float32Array }[];
  /**
   * By lamp: the share of its light that goes through the walls and away, its color then, and the middle of where it
   * leaves. What shines on something right in front of it, as the bottom of a bulb in its socket, does not count.
   */
  through: { share: number; tint: Vec3; centerM: Vec3 }[];
  /** By lamp: the share of its light that gets out, through the walls or with nothing in its way. */
  out: number[];
  /** By lamp: the share of its light that cannot be followed. It ends in a wall that has no other side. */
  lost: number[];
  /** By lamp: how far the share that comes out may be from the truth by chance, 95 times of 100. */
  doubt: number[];
  /** By lamp, in cd/m² for one lumen: as bright as the bright places are. */
  brightest: number[];
  /** The thin and the thick places of the walls around the lamps, in millimeters. */
  wallsMm: [thin: number, thick: number] | null;
  /** Of the light behind it, what the clearest place of all lets through. */
  clearest: number;
};

/** From there on, the dark places are as good as black. */
export const MOST_CONTRAST = 100;

/** What says how far to trust the numbers about the lamps. */
export type Trust = Pick<Shine, 'lost' | 'doubt'>;
/** With more of its light lost than this, no number about a lamp is right. With more doubt, two designs may be told in the wrong order. */
const [MOST_LOST, MOST_DOUBT] = [0.02, 0.01];
/** Whether the numbers can be told. */
export const addsUp = ({ lost, doubt }: Trust): boolean => lost.every((share) => share <= MOST_LOST) && doubt.every((share) => share <= MOST_DOUBT);

/**
 * What is wrong with each lamp. Some of the `numbers` are not sure: then this says why, by the one that is the farthest off.
 * Or, by the share that gets `out`, it is shut in.
 */
export const problemsOf = (lights: Light[], numbers: Trust[], out?: number[]): string[] =>
  lights.flatMap(({ name }, k) => {
    const most = (key: keyof Trust) => Math.max(0, ...numbers.map((one) => one[key][k]!));
    const so = `so ${numbers.some(addsUp) ? 'some numbers are not given' : 'no number is given'}.`;
    if (most('lost') > MOST_LOST) {
      const [percent, limit] = [Math.round(most('lost') * 100), MOST_LOST * 100];
      const much = percent > limit ? `${numbers.length > 1 ? 'up to ' : ''}${percent} %` : `more than ${limit} %`;
      return [`The light of “${name}” does not add up: ${much} of it ends inside a wall, ${so} The lamp may be in the wall, or the mesh may have a hole or be inside out.`];
    }
    if (most('doubt') > MOST_DOUBT) return [`The light of “${name}” keeps bouncing between pale walls. The estimate can be too high or too low to compare these designs, ${so}`];
    return out && out[k]! < 0.005 ? [`No light gets out of “${name}”: something opaque is all around it.`] : [];
  });

/** The thinnest wall there is: one line of the nozzle. */
const THINNEST_MM = 0.4;
/** Of a plastic that was not measured, and where the mesh has a hole. */
const DARK: Passage = { straight: { through: 0, back: 0 }, around: { through: 0, back: 0 }, unturned: 0 };

export function shine({ lights, walls, walks, wallsMm }: Reading, { optics, wallMm }: Choice = {}): Shine {
  const moreMm = wallsMm && wallMm !== undefined ? wallMm - wallsMm.usual : 0;
  const thicker = (mm: number) => Math.max(Math.min(mm, THINNEST_MM), mm + moreMm);
  const passes = (material: Material, mm: number): Passage => {
    const numbers = optics ?? opticsOf(material);
    return numbers && mm < Infinity ? plasticOf(numbers)(mm) : DARK;
  };
  const passages = walls.map(({ solid: { material }, wallMm, around }) => wallMm.map((mm, i) => passes(material, around.some((lamp) => lamp[i]) ? thicker(mm) : mm)));
  const shown = passages.map((all) => ({ glow: new Float32Array(all.length * MOST_LIGHTS), lets: Float32Array.from(all, ({ around }) => around.through) }));

  const [clearest] = under(shown.flatMap(({ lets }, w) => Array.from(lets, (value, i) => ({ value, weight: walls[w]!.areaM2[i]! }))), 0.95) as [number];
  const allLumens = lights.reduce((sum, { lumens }) => sum + lumens, 0);
  const result: Shine = { walls: 0, open: 0, contrast: 1, straight: 0, shown, through: [], out: [], lost: [], doubt: [], brightest: [], wallsMm: wallsMm && [thicker(wallsMm.thin), thicker(wallsMm.thick)], clearest };
  lights.forEach(({ lumens, positionM }, k) => {
    const { walls: share, open, lost, doubt, unturned, again, leaves } = endsOf(walks[k]!, (material, mm) => passes(material, thicker(mm)));
    // Behind each point, what was turned comes from the places it sees.
    const turned = walls.map(({ sees, spots: { starts, items, weights }, wallMm }) => {
      const at = new Float64Array(sees[k]!.length / LOOKS);
      sees[k]!.forEach((place, look) => (at[Math.floor(look / LOOKS)]! += place === AWAY ? 0 : leaves[place]! / LOOKS));
      return wallMm.map((_, i) => {
        let sum = 0;
        for (let one = starts[i]!; one < starts[i + 1]!; one++) sum += at[items[one]!]! * weights[one]!;
        return sum;
      });
    });
    // Places are not small: all in all, there is as much of it as the walks say.
    const inAll = walls.reduce((all, { behindM2, edge, wallMm }, w) => behindM2.reduce((sum, area, i) => (edge[i] || wallMm[i] === Infinity ? sum : sum + area * turned[w]![i]!), all), 0);
    const scale = inAll > 0 ? again / inAll : 0;

    let away = 0;
    const [tint, center, place] = [new Vector3(), new Vector3(), new Vector3()];
    const seen: { value: number; weight: number }[] = [];
    walls.forEach(({ solid, positions, areaM2, behindM2, free, edge, landed }, w) => {
      const color = new Vector3(...tintOf(solid.material));
      areaM2.forEach((weight, i) => {
        const passage = passages[w]![i]!;
        const comes = (landed[k]![i]! * passage.straight.through + scale * turned[w]![i]! * passage.around.through) * behindM2[i]!;
        if (!(comes > 0)) return;
        const value = comes / weight / Math.PI;
        shown[w]!.glow[i * MOST_LIGHTS + k] = value;
        seen.push({ value, weight });
        if (!free[i] || edge[i]) return;
        away += comes;
        tint.addScaledVector(color, comes);
        center.addScaledVector(place.fromArray(positions, i * 3), comes);
      });
    });
    result.brightest.push(...under(seen, 0.9));
    result.out.push(share + open);
    result.lost.push(lost);
    result.doubt.push(doubt);
    result.through.push(
      away > 0
        ? { share, tint: tint.divideScalar(away).toArray() as Vec3, centerM: center.divideScalar(away).toArray() as Vec3 }
        : { share, tint: [1, 1, 1], centerM: positionM },
    );
    result.walls += (share * lumens) / allLumens;
    result.open += (open * lumens) / allLumens;
    result.straight += (unturned * lumens) / allLumens;
  });
  if (result.walls === 0) return result;

  result.straight /= result.walls;
  const together = walls.flatMap(({ areaM2, free, edge, around }, w) =>
    free.flatMap((goesAway, i) =>
      goesAway && !edge[i] && around.some((one) => one[i]) ? [{ value: lights.reduce((sum, { lumens }, k) => sum + shown[w]!.glow[i * MOST_LIGHTS + k]! * lumens, 0), weight: areaM2[i]! }] : [],
    ),
  );
  const [dim, bright] = under(together, 0.05, 0.95) as [number, number];
  if (bright > 0) result.contrast = Math.min(MOST_CONTRAST, bright / dim);
  return result;
}

/** The mesh of each part that lets light through, cut finer, with its `glow`; `color` says how much of the light its wall lets through there. */
export function wallMeshes({ walls }: Reading, { shown, clearest }: Shine): Map<string, BufferGeometry> {
  const color = new Color();
  return new Map(
    walls.map(({ solid, positions, normals, index }, w) => {
      const { glow, lets } = shown[w]!;
      const colors = Array.from(lets).flatMap((share) => color.set(heatColor(share / (clearest || 1), WALL_STOPS)).toArray());
      const geometry = new BufferGeometry()
        .setIndex(index)
        .setAttribute('position', new Float32BufferAttribute(positions, 3))
        .setAttribute('normal', new Float32BufferAttribute(normals, 3))
        .setAttribute('glow', new Float32BufferAttribute(glow, MOST_LIGHTS))
        .setAttribute('color', new Float32BufferAttribute(colors, 3));
      return [solid.id, geometry];
    }),
  );
}
