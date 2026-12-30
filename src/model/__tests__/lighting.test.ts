// @vitest-environment node
import { BoxGeometry, CylinderGeometry, LatheGeometry, SphereGeometry, Vector2, Vector3, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseManifest, type Light, type Part, type Vec3 } from '../assemblySchema';
import { FILAMENTS, type Optics } from '../filaments';
import { addsUp, exposureOf, lightColor, problemsOf, seenColor, shine, wallMeshes, type Choice } from '../lighting';
import type { Assembly } from '../loadAssembly';
import { plasticOf } from '../wallOptics';
import { readWalls } from '../wallReading';

const MATERIAL = { roughness: 0.6, metalness: 0, densityKgM3: 1240, youngsModulusMPa: 2400, yieldStrengthMPa: 40 };
const GUESS = { wavelengthNm: 555, status: 'assumed', source: 'This test' } as const;
/** `clear` turns half of the light in 1.4 mm and keeps a little of it, `lossless` keeps none, and nothing goes through the others. */
const CLEAR: Optics = { absorptionPerMm: 0.02, scatteringPerMm: 0.5, ...GUESS };
const MATERIALS = {
  clear: { name: 'Clear', color: '#F8DD9A', ...MATERIAL, optics: CLEAR },
  lossless: { name: 'Lossless', color: '#FFFFFF', ...MATERIAL, optics: { absorptionPerMm: 0, scatteringPerMm: 1, ...GUESS } },
  unknown: { name: 'Unknown', color: '#F8DD9A', ...MATERIAL, optics: 'not measured' },
  black: { name: 'Black', color: '#000000', ...MATERIAL },
  white: { name: 'White', color: '#FFFFFF', ...MATERIAL },
  // 80, 90 and 98 % of the light.
  pale: { name: 'Pale', color: '#E3E8EA', ...MATERIAL },
  paler: { name: 'Paler', color: '#F1F4F5', ...MATERIAL },
  palest: { name: 'Palest', color: '#F9FEFB', ...MATERIAL },
  // 60 % of the light, as the module of the night light.
  gray: { name: 'Gray', color: '#CBCBCB', ...MATERIAL },
};
const LED: Light = { id: 'led', name: 'LED', positionM: [0, 0, 0], kelvin: 2700, lumens: 40 };

type Pieces = Record<string, [mesh: BufferGeometry, material: keyof typeof MATERIALS]>;
function model(pieces: Pieces, lights: Light[] | undefined = [LED]): Pick<Assembly, 'manifest' | 'geometries'> {
  const parts = Object.entries(pieces).map(([id, [, materialId]]): Part => ({
    id, name: id, group: 'lamp', materialId, file: `${id}.glb`, dimensionsMm: { x: 1, y: 1, z: 1 }, volumeCm3: 1, massKg: 0.01,
    assembledCenterM: [0, 0, 0], explodeOffsetM: [0, 0, 0], insertOffsetM: [0, 0, 0],
  }));
  const manifest = parseManifest({
    schemaVersion: '1.0', id: 'lamp', name: 'Lamp', units: { mesh: 'meters-yup', dimensions: 'mm' }, boundsMm: { width: 1, depth: 1, height: 1 },
    materials: MATERIALS, parts, joints: [], loadZones: [], steps: [{ step: 1, title: 'All', description: 'All of it.', partIds: parts.map(({ id }) => id) }], bom: [], ...(lights && { lights }),
  });
  return { manifest, geometries: new Map(Object.entries(pieces).map(([id, [mesh]]) => [id, mesh])) };
}
/** What comes out of a model, and the meshes that shine. */
async function lit(pieces: Pieces, { lights, ...choice }: { lights?: Light[] } & Choice = {}) {
  const reading = (await readWalls(model(pieces, lights)))!;
  const now = shine(reading, choice);
  return { ...now, reading, meshes: wallMeshes(reading, now) };
}
type Lit = Awaited<ReturnType<typeof lit>>;

/** The inside of a wall: the same mesh, that looks the other way. */
function turnedIn(geometry: BufferGeometry): BufferGeometry {
  const index = geometry.getIndex()!;
  for (let i = 0; i < index.count; i += 3) {
    const first = index.getX(i);
    index.setX(i, index.getX(i + 1));
    index.setX(i + 1, first);
  }
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
  return geometry;
}
/** Millimeters. */
const ball = (outer: number, inner: number, fine = 64) => mergeGeometries([new SphereGeometry(outer / 1000, fine, fine * 0.75), turnedIn(new SphereGeometry(inner / 1000, fine, fine * 0.75))]);
const box = (size: Vec3, at: Vec3 = [0, 0, 0]) => new BoxGeometry(...(size.map((side) => side / 1000) as Vec3)).translate(...(at.map((side) => side / 1000) as Vec3));

/** What the walls of a part give on the outside, in the direction of `way`: the points there, and how bright they are for the first lamp. */
function towards({ meshes }: Lit, id: string, way: Vec3, within = 0.98) {
  const geometry = meshes.get(id)!;
  const [position, normal, bright] = ['position', 'normal', 'glow'].map((name) => geometry.getAttribute(name));
  const [at, out, to] = [new Vector3(), new Vector3(), new Vector3(...way).normalize()];
  const found: number[] = [];
  for (let i = 0; i < position!.count; i++) {
    if (at.fromBufferAttribute(position!, i).normalize().dot(to) > within && out.fromBufferAttribute(normal!, i).dot(at) > 0) found.push(bright!.getX(i));
  }
  expect(found.length).toBeGreaterThan(3);
  return found;
}
/** A closed box with walls of one thickness. */
const crate = (side: number, wall: number) => mergeGeometries([box([side, side, side]), turnedIn(box([side - 2 * wall, side - 2 * wall, side - 2 * wall]))]);
/** An opaque box of 100 × 100 mm inside, `deep` mm deep and open on top, with its middle in the middle. */
const opaqueBox = (deep: number) => {
  const [side, up] = [deep + 3, -1.5];
  return mergeGeometries([box([100, 3, 100], [0, -deep / 2 - 1.5, 0]), box([3, side, 100], [-51.5, up, 0]), box([3, side, 100], [51.5, up, 0]), box([106, side, 3], [0, up, -51.5]), box([106, side, 3], [0, up, 51.5])]);
};
/** A closed box of 100 mm inside with a square window in the middle of its lid, this wide in millimeters. */
const windowed = (width: number, material: keyof typeof MATERIALS, front: keyof typeof MATERIALS = 'unknown'): Pieces => {
  const [frame, middle] = [(100 - width) / 2, (100 + width) / 4];
  const lid = [box([frame, 2, 100], [middle, 51, 0]), box([frame, 2, 100], [-middle, 51, 0]), box([width, 2, frame], [0, 51, middle]), box([width, 2, frame], [0, 51, -middle])];
  return { body: [mergeGeometries([opaqueBox(100), ...lid]), material], front: [box([width, 2, width], [0, 51, 0]), front] };
};
/** A round bowl around the middle, open above `edge`, in millimeters. */
function bowl(inner: number, outer: number, edge: number, fine = 96) {
  const from = Math.acos(edge / inner);
  const side = (radius: number) => Array.from({ length: 40 }, (_, i) => Math.PI - ((Math.PI - from) * i) / 39).map((angle) => new Vector2((Math.sin(angle) * radius) / 1000, (Math.cos(angle) * radius) / 1000));
  return new LatheGeometry([...side(outer), ...side(inner).reverse()], fine);
}
/** What comes out of a closed ball around its lamp: what goes through at once, and what is thrown back again and again until it is out or lost. */
const outOfBall = (optics: Optics, mm: number) => {
  const { straight, around } = plasticOf(optics)(mm);
  return straight.through + (straight.back * around.through) / (1 - around.back);
};
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

// Many lamps are read here, a few in one test, while other tests run.
vi.setConfig({ testTimeout: 20_000 });
afterEach(() => void vi.restoreAllMocks());

describe('the color of a lamp', () => {
  const bright = ([r, g, b]: Vec3) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  it('is warm at 2700 K, white at 6500 K and blue at 12000 K, and as bright as white', () => {
    const [warm, white, cold] = [2700, 6500, 12000].map(lightColor) as [Vec3, Vec3, Vec3];
    // The black body at 2700 K is (255, 169, 87) in sRGB.
    expect(warm[0] / warm[1]).toBeCloseTo(2.4, 1);
    expect(warm[2] / warm[1]).toBeCloseTo(0.24, 1);
    for (const channel of white) expect(Math.abs(channel - 1)).toBeLessThan(0.05);
    expect(cold[2]).toBeGreaterThan(cold[0] * 1.5);
    for (const color of [warm, white, cold]) expect(bright(color)).toBeCloseTo(1, 6);
  });

  it('is less warm in the dark, where the eye gets used to it, and as bright', () => {
    const [lit, dark] = [seenColor(2700, false), seenColor(2700, true)];
    expect(lit).toEqual(lightColor(2700));
    expect(dark[0]).toBeGreaterThan(dark[2]);
    expect(dark[0] / dark[2]).toBeLessThan((lit[0] / lit[2]) * 0.5);
    expect(bright(dark)).toBeCloseTo(1, 6);
  });
});

describe('light through walls', () => {
  it('all comes out when the plastic keeps none of it, through any wall', async () => {
    for (const inner of [49, 47, 40]) {
      const { walls, open, out } = await lit({ ball: [ball(50, inner), 'lossless'] });
      expect(Math.abs(walls - 1)).toBeLessThan(0.02);
      expect(open).toBe(0);
      expect(out[0]).toBeCloseTo(walls, 9);
    }
  });

  it('comes out of a round shell evenly, as much as what goes through at once and what is thrown back until it does', async () => {
    const one = await lit({ ball: [ball(50, 48), 'clear'] });
    const share = outOfBall(CLEAR, 2);
    expect(Math.abs(one.walls / share - 1)).toBeLessThan(0.02);
    const luminance = share / (4 * Math.PI * 0.05 ** 2) / Math.PI;
    for (const way of [[1, 0, 0], [-1, 1, 0], [0, 0.3, 1]] as Vec3[]) for (const value of towards(one, 'ball', way)) expect(Math.abs(value / luminance - 1)).toBeLessThan(0.03);
    expect(Math.abs(one.brightest[0]! / luminance - 1)).toBeLessThan(0.03);
    expect(one.contrast).toBeCloseTo(1, 1);
    expect(one.straight).toBeCloseTo(plasticOf(CLEAR)(2).unturned / share, 2);
    one.through[0]!.centerM.forEach((value) => expect(Math.abs(value)).toBeLessThan(1e-3));
    one.wallsMm!.forEach((mm) => expect(mm).toBeCloseTo(2, 1));
  });

  it('is what grains of light give in the moon of a night light, from thin to thick, clear and white', async () => {
    // A ball of 55.7 mm in a black cup, over a module that throws 60 % back: 60,000 grains for each, followed one by one until they are out or lost, ±0.4 points.
    // A separate Monte Carlo simulation gives up to 3 points more: it assumes a smooth inner surface and counts light reaching the cup as escaped.
    const counted = { 'pla-natural': [77.0, 75.5, 73.2, 71.0, 68.1], 'pla-white': [39.6, 26.3, 14.5, 7.5, 3.9] };
    const [round, module, edge] = [55.71, -40.3, -16.7];
    const cup = bowl(round + 1, round + 3, edge);
    // As it is modeled, with a wall of 1.8 mm. The others are asked for.
    const wide = (Math.sqrt((round - 1.8) ** 2 - module ** 2) - 0.05) / 1000;
    const plate = new CylinderGeometry(wide, wide, 0.001, 96).translate(0, (module - 1.6) / 1000, 0);
    const reading = (await readWalls(model({ moon: [ball(round, round - 1.8, 96), 'unknown'], module: [plate, 'gray'], cup: [cup, 'black'] }, [{ ...LED, positionM: [0, module / 1000, 0], aim: [0, 1, 0] }])))!;
    for (const [id, shares] of Object.entries(counted)) {
      for (const [i, mm] of [0.8, 1.2, 1.8, 2.4, 3].entries()) {
        const { walls } = shine(reading, { optics: FILAMENTS.find((one) => one.id === id)!.optics!, wallMm: mm });
        expect(Math.abs(walls * 100 - shares[i]!), `${id}, ${mm} mm`).toBeLessThan(1);
        expect(Math.abs((walls * 100) / shares[i]! - 1), `${id}, ${mm} mm`).toBeLessThan(0.05);
      }
    }
  });

  it('shows where a wall is thin: brighter there, in another color, with both ends of the scale', async () => {
    // 1 mm on the right, 4 mm on the left, 2.5 mm elsewhere.
    const lantern = mergeGeometries([box([100, 100, 100]), turnedIn(box([95, 95, 95], [1.5, 0, 0]))]);
    const one = await lit({ lantern: [lantern, 'clear'] }, { optics: FILAMENTS[1]!.optics! });
    const [thin, thick] = [mean(towards(one, 'lantern', [1, 0, 0])), mean(towards(one, 'lantern', [-1, 0, 0]))];
    const white = plasticOf(FILAMENTS[1]!.optics!);
    expect(thin / thick).toBeGreaterThan((white(1).around.through / white(4).around.through) * 0.9);
    expect(one.contrast).toBeGreaterThan(5);
    expect(one.wallsMm![0]).toBeCloseTo(1, 2);
    expect(one.wallsMm![1]).toBeCloseTo(4, 2);
    const geometry = one.meshes.get('lantern')!;
    const colorAt = (way: number) => {
      const [position, normal, color] = ['position', 'normal', 'color'].map((name) => geometry.getAttribute(name));
      // Not at a corner, where the wall goes on behind.
      for (let i = 0; i < position!.count; i++) if (normal!.getX(i) === way && Math.abs(position!.getX(i) - way * 0.05) < 1e-6 && Math.hypot(position!.getY(i), position!.getZ(i)) < 0.03) return [color!.getX(i), color!.getY(i), color!.getZ(i)];
      return [];
    };
    expect(colorAt(1)[0]).toBeCloseTo(1, 2);
    expect(colorAt(-1)[0]).toBeLessThan(0.3);
  });

  it('is the same for walls that are modeled thicker, and for walls that are asked for thicker', async () => {
    const asked = await lit({ ball: [ball(50, 48), 'clear'] }, { wallMm: 3 });
    const modeled = await lit({ ball: [ball(50, 47), 'clear'] });
    // The inside of the ball stays where it is modeled, which makes little of it.
    expect(asked.walls / modeled.walls).toBeCloseTo(1, 1);
    asked.wallsMm!.forEach((mm) => expect(mm).toBeCloseTo(3, 1));
    // Never thinner than one line of the nozzle.
    expect((await lit({ ball: [ball(50, 48), 'clear'] }, { wallMm: 0.1 })).wallsMm![0]).toBeCloseTo(0.4, 6);
  });

  it('all comes out of a box as well, whose edges shine as what is next to them', async () => {
    for (const [side, wall] of [[100, 2], [40, 3]] as const) {
      const crate = mergeGeometries([box([side, side, side]), turnedIn(box([side - 2 * wall, side - 2 * wall, side - 2 * wall]))]);
      const one = await lit({ crate: [crate, 'lossless'] });
      expect(Math.abs(one.walls - 1)).toBeLessThan(0.02);
      one.wallsMm!.forEach((mm) => expect(mm).toBeCloseTo(wall, 1));
      // On the face that looks up: along its rim, and just inside of it.
      const [position, normal, glow] = ['position', 'normal', 'glow'].map((name) => one.meshes.get('crate')!.getAttribute(name));
      const [rim, next]: [number[], number[]] = [[], []];
      for (let i = 0; i < position!.count; i++) {
        if (normal!.getY(i) !== 1 || position!.getY(i) < (side / 2 - 0.01) / 1000) continue;
        const [along, across] = [Math.abs(position!.getX(i)) * 1000, Math.abs(position!.getZ(i)) * 1000];
        if (along > side / 4) continue;
        if (across > side / 2 - wall + 0.1) rim.push(glow!.getX(i));
        else if (across > side / 2 - 2 * wall) next.push(glow!.getX(i));
      }
      expect(rim.length).toBeGreaterThan(5);
      expect(mean(rim) / mean(next)).toBeGreaterThan(0.6);
      expect(mean(rim) / mean(next)).toBeLessThan(1.4);
    }
  });

  it('is not made up for a plastic that was not measured: its walls stay dark, until one is chosen', async () => {
    const pieces: Pieces = { ball: [ball(50, 48), 'unknown'] };
    expect(await lit(pieces)).toMatchObject({ walls: 0, out: [0], brightest: [0], straight: 0 });
    expect((await lit(pieces, { optics: CLEAR })).walls).toBeCloseTo(outOfBall(CLEAR, 2), 1);
  });

  it('counts once when it goes through two walls: what shines on the outer one is not out yet', async () => {
    const { walls, reading } = await lit({ inner: [ball(30, 29), 'lossless'], outer: [ball(50, 49), 'lossless'] });
    expect(Math.abs(walls - 1)).toBeLessThan(0.01);
    expect(reading.walls.map(({ free }) => free.some(Boolean))).toEqual([false, true]);
  });
});

describe('light that was turned', () => {
  it('goes from one plate to the next as grains of light do that are followed one by one', async () => {
    // A lamp at the bottom of a black box, 50 mm under a plate of 100 × 100 mm, and another plate 20 mm over that one.
    const optics = FILAMENTS[0]!.optics!;
    const pieces: Pieces = { body: [opaqueBox(100), 'black'], lower: [box([100, 2, 100], [0, 51, 0]), 'unknown'], upper: [box([100, 2, 100], [0, 73, 0]), 'unknown'] };
    const one = await lit(pieces, { optics });
    // By chance, with what a wall does with light, and nothing else of Workshop.
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const { straight, around } = plasticOf(optics)(2);
    const [grains, rings] = [400_000, [0, 0, 0]];
    for (let i = 0; i < grains; i++) {
      // From the lamp, any way: up through the lower plate, or lost.
      const up = 2 * random() - 1;
      const [turn, far] = [2 * Math.PI * random(), (50 * Math.sqrt(1 - up * up)) / up];
      let [x, z] = [far * Math.cos(turn), far * Math.sin(turn)];
      if (up <= 0 || Math.max(Math.abs(x), Math.abs(z)) > 50 || random() > straight.through) continue;
      for (let upper = true; ; upper = !upper) {
        const [aside, way] = [Math.sqrt(random()), 2 * Math.PI * random()];
        const reach = (20 * aside) / Math.sqrt(1 - aside * aside);
        x += reach * Math.cos(way);
        z += reach * Math.sin(way);
        if (Math.max(Math.abs(x), Math.abs(z)) > 50) break;
        const chance = random();
        if (chance < around.back) continue;
        if (upper && chance < around.back + around.through) rings[Math.floor(Math.max(Math.abs(x), Math.abs(z)) / (50 / 3))]!++;
        break;
      }
    }
    const [position, normal] = ['position', 'normal'].map((name) => one.meshes.get('upper')!.getAttribute(name));
    const w = one.reading.walls.findIndex(({ solid }) => solid.id === 'upper');
    const [flux, areaM2] = [[0, 0, 0], [0, 0, 0]];
    one.reading.walls[w]!.areaM2.forEach((area, i) => {
      const ring = Math.floor(Math.max(Math.abs(position!.getX(i)), Math.abs(position!.getZ(i))) / (0.05 / 3));
      if (normal!.getY(i) < 0.99 || ring > 2) return;
      flux[ring]! += one.shown[w]!.glow[i * 4]! * Math.PI * area;
      areaM2[ring]! += area;
    });
    // From the middle to the rim. Places are about 3 cm wide here, which takes some of the difference between the two away.
    rings.forEach((count, ring) => {
      const expected = count / grains / (((2 * ring + 1) * 0.1 ** 2) / 9);
      expect(Math.abs(flux[ring]! / areaM2[ring]! / expected - 1), `ring ${ring}`).toBeLessThan(0.1);
    });
  });

  it('is on the outer one of two shades as much as comes out of it', async () => {
    const one = await lit({ inner: [ball(30, 28), 'clear'], outer: [ball(50, 48), 'clear'] });
    const luminance = one.walls / (4 * Math.PI * 0.05 ** 2) / Math.PI;
    for (const way of [[1, 0, 0], [0, 1, 0], [-1, -1, 1]] as Vec3[]) expect(mean(towards(one, 'outer', way)) / luminance).toBeCloseTo(1, 1);
  });

  it('reaches what does not see the lamp in the same shade, less of it, with no step; and nothing that is shut off', async () => {
    // A white screen next to the lamp, that ends well before the walls.
    const screen = await lit({ ball: [ball(50, 48), 'clear'], screen: [box([2, 40, 40], [15, 0, 0]), 'white'] });
    const [hidden, open] = [towards(screen, 'ball', [1, 0, 0]), towards(screen, 'ball', [-1, 0, 0])];
    expect(Math.min(...hidden)).toBeGreaterThan(0);
    expect(mean(hidden)).toBeLessThan(mean(open) * 0.8);
    expect(Math.max(...hidden) / Math.min(...hidden)).toBeLessThan(1.25);
    // A wall from one side to the other.
    const shut = await lit({ crate: [crate(100, 2), 'clear'], wall: [box([2, 96, 96], [15, 0, 0]), 'black'] });
    expect(mean(towards(shut, 'crate', [-1, 0, 0]))).toBeGreaterThan(0);
    expect(Math.max(...towards(shut, 'crate', [1, 0, 0]))).toBe(0);
  });
});

describe('a lamp that looks one way', () => {
  it('lights what is ahead, and what is behind only gets what is thrown back', async () => {
    const pieces: Pieces = { ball: [ball(50, 48), 'clear'] };
    const [around, up] = [await lit(pieces), await lit(pieces, { lights: [{ ...LED, aim: [0, 2, 0] }] })];
    const at = (one: Lit, y: number) => mean(towards(one, 'ball', [0, y, 0]));
    // Four times as much straight ahead as when it shines all around.
    expect(at(up, 1)).toBeGreaterThan(at(around, 1) * 2.5);
    expect(at(up, -1)).toBeLessThan(at(around, 1) * 0.5);
    expect(at(up, -1)).toBeGreaterThan(0);
    // It gives as much in all.
    expect(up.walls / around.walls).toBeCloseTo(1, 1);
    expect(up.contrast).toBeGreaterThan(around.contrast * 3);
  });

  it('sends nothing out of an opening behind it', async () => {
    const cup = mergeGeometries([box([100, 2, 100], [0, 51, 0]), box([2, 100, 104], [-51, 0, 0]), box([2, 100, 104], [51, 0, 0]), box([100, 100, 2], [0, 0, -51]), box([100, 100, 2], [0, 0, 51])]);
    const open = async (aim: Vec3) => (await lit({ cup: [cup, 'black'] }, { lights: [{ ...LED, aim }] })).open;
    expect(await open([0, 1, 0])).toBe(0);
    // Of a square as far as half its side, straight ahead.
    expect(await open([0, -1, 0])).toBeCloseTo(0.55, 1);
  });
});

describe('all the light of a lamp', () => {
  const UP: Vec3 = [0, 1, 0];
  const at = (positionM: Vec3, aim?: Vec3): Light[] => [{ ...LED, positionM: positionM.map((mm) => mm / 1000) as Vec3, aim }];

  it.each<[string, at: Vec3, () => BufferGeometry]>([
    ['a ball', [0, 46, 0], () => ball(50, 48)],
    ['a ball', [0, 47.5, 0], () => ball(50, 48)],
    ['a ball', [30, 30, 20], () => ball(50, 48)],
    ['a ball of few faces', [0, 47, 0], () => ball(50, 48, 16)],
    ['a box', [0, 47.8, 0], () => crate(100, 2)],
    ['the corner of a box', [47.5, 47.5, 47.5], () => crate(100, 2)],
    ['a box of thick walls', [0, 34, 0], () => crate(100, 15)],
  ])('comes out of %s with the lamp at %s, no more and no less, when nothing takes any', async (_, place, mesh) => {
    for (const aim of [UP, undefined]) {
      const { walls, open } = await lit({ shade: [mesh(), 'lossless'] }, { lights: at(place, aim) });
      expect(Math.abs(walls + open - 1), `${aim ? 'aims up' : 'all around'}: ${(walls + open).toFixed(4)}`).toBeLessThan(0.01);
    }
  });

  it('is the same share of it in natural PLA next to the wall of a ball as in the middle', async () => {
    const natural = FILAMENTS[0]!.optics!;
    for (const y of [0, 46, 47.5]) {
      const { walls } = await lit({ ball: [ball(50, 48), 'unknown'] }, { lights: at([0, y, 0], UP), optics: natural });
      expect(walls / outOfBall(natural, 2), `${y} mm up`).toBeCloseTo(1, 1);
      expect(Math.abs(walls - outOfBall(natural, 2)), `${y} mm up`).toBeLessThan(0.01);
    }
  });

  it.each<[string, Pieces]>([
    ['one flat wall, which throws the rest back to the other side', { screen: [box([200, 2, 200], [0, 30, 0]), 'lossless'] }],
    ['two flat walls, one behind the other', { near: [box([200, 2, 200], [0, 30, 0]), 'lossless'], far: [box([200, 3, 200], [0, 45, 0]), 'lossless'] }],
    ['a tube that is open at both ends', { tube: [new LatheGeometry([[48, -80], [50, -80], [50, 80], [48, 80], [48, -80]].map(([x, y]) => new Vector2(x! / 1000, y! / 1000)), 96), 'lossless'] }],
    ['a shade in a shade', { inner: [ball(30, 28), 'lossless'], outer: [crate(100, 2), 'lossless'] }],
    ['two shades that touch', { inner: [ball(48, 46), 'lossless'], outer: [ball(50, 48), 'lossless'] }],
    ['a white box with a clear front', { body: [opaqueBox(40), 'white'], front: [box([100, 2, 100], [0, 21, 0]), 'lossless'] }],
  ])('is all there with %s', async (_, pieces) => {
    const { walls, open, contrast } = await lit(pieces);
    expect(walls).toBeGreaterThan(0.1);
    expect(Math.abs(walls + open - 1), `${walls} + ${open}`).toBeLessThan(0.01);
    expect(contrast).toBeGreaterThanOrEqual(1);
  });

  // Each number by 200000 grains of light, followed one by one until each is out or lost, by a program that is not in this repository.
  it.each<[string, Pieces, Light[], natural: number, white: number]>([
    ['a gray box with a clear front', { body: [opaqueBox(40), 'gray'], front: [box([100, 2, 100], [0, 21, 0]), 'unknown'] }, at([0, -19, 0], UP), 58.8, 7.7],
    ['a deep one', { body: [opaqueBox(100), 'gray'], front: [box([100, 2, 100], [0, 51, 0]), 'unknown'] }, at([0, -49, 0], UP), 28.9, 3.6],
    ['a screen over a gray table', { screen: [box([200, 2, 200], [0, 30, 0]), 'unknown'], table: [box([400, 10, 400], [0, -10, 0]), 'gray'] }, [LED], 47.4, 6.2],
    ['a shade in a gray cup', { shade: [ball(50, 48), 'unknown'], cup: [bowl(51, 53, -15), 'gray'] }, [LED], 71.9, 10],
    ['a shade in a shade', { inner: [ball(30, 28), 'unknown'], outer: [ball(50, 48), 'unknown'] }, [LED], 86.1, 1.9],
  ])('is as much as grains of light give with %s', async (_, pieces, lights, natural, white) => {
    const reading = (await readWalls(model(pieces, lights)))!;
    const percent = (filament: number) => shine(reading, { optics: FILAMENTS[filament]!.optics! }).walls * 100;
    expect(Math.abs(percent(0) - natural), `${percent(0)}`).toBeLessThan(1.5);
    expect(Math.abs(percent(1) - white), `${percent(1)}`).toBeLessThan(0.5);
  });

  it('is not told when it cannot be followed: the lamp is inside of a wall, or the mesh has a hole', async () => {
    const inside = await lit({ ball: [ball(50, 48), 'clear'] }, { lights: at([0, 49, 0], UP) });
    expect(problemsOf([LED], [inside])).toEqual([
      'The light of “LED” does not add up: 100 % of it ends inside a wall, so no number is given. The lamp may be in the wall, or the mesh may have a hole or be inside out.',
    ]);
    expect(addsUp(inside)).toBe(false);
    // The same mesh without its outer face, and one that is modeled inside out.
    for (const mesh of [turnedIn(new SphereGeometry(0.048, 64, 48)), turnedIn(ball(50, 48))]) expect(addsUp(await lit({ ball: [mesh, 'clear'] }))).toBe(false);
    const closed = await lit({ ball: [ball(50, 48), 'clear'] });
    expect([addsUp(closed), closed.lost, problemsOf([LED], [closed])]).toEqual([true, [0], []]);
  });

  it('gets out of a perfectly white box too, however small the window is and however long it takes', async () => {
    const boxed = await lit(windowed(30, 'white', 'lossless'));
    expect(Math.abs(boxed.walls - 1)).toBeLessThan(0.01);
    expect(addsUp(boxed)).toBe(true);
    // Without one, it goes round and round for ever.
    const closed = await lit({ body: [turnedIn(new SphereGeometry(0.05, 32, 24)), 'white'], shade: [box([20, 2, 20], [0, 80, 0]), 'clear'] });
    expect(closed.out).toEqual([0]);
    expect(problemsOf([LED], [closed], closed.out)).toEqual(['No light gets out of “LED”: something opaque is all around it.']);
  });

  // By 400000 grains of light or more, by another program than the one above, written by someone else.
  it.each<[keyof typeof MATERIALS, [width: number, natural: number, white: number][]]>([
    ['pale', [[29, 5.1, 0.62], [31, 5.82, 0.71]]],
    ['paler', [[33, 11.31, 1.4], [36, 13.21, 1.65]]],
    ['palest', [[36, 40.29, 5.44]]],
  ])('comes out of a %s box as counted, and more of it through the wider window', async (material, windows) => {
    const told = [];
    for (const [width, natural, white] of windows) {
      const reading = (await readWalls(model(windowed(width, material))))!;
      const [one, other] = [0, 1].map((filament) => shine(reading, { optics: FILAMENTS[filament]!.optics!, wallMm: 2 }));
      expect(Math.abs(one!.walls * 100 - natural), `${width} mm, natural: ${one!.walls}`).toBeLessThan(1);
      expect(Math.abs(other!.walls * 100 - white), `${width} mm, white: ${other!.walls}`).toBeLessThan(0.2);
      expect([addsUp(one!), addsUp(other!)]).toEqual([true, true]);
      told.push([one!.walls, other!.walls]);
    }
    if (told.length > 1) for (const filament of [0, 1]) expect(told[1]![filament]!).toBeGreaterThan(told[0]![filament]!);
  }, 20_000);

  it('is known with its doubt, which is the same each time', async () => {
    const again = async () => {
      const { walls, doubt } = await lit(windowed(36, 'paler'), { optics: FILAMENTS[0]!.optics! });
      return { walls, doubt };
    };
    const first = await again();
    expect(first.doubt[0]).toBeGreaterThan(0.0005);
    expect(Math.abs(first.walls - 0.1321)).toBeLessThan(first.doubt[0]! * 1.5);
    expect(await again()).toEqual(first);
    // With too much of it, the number is not told.
    const unsure = { lost: [0], doubt: [0.012] };
    expect([addsUp({ lost: [0], doubt: [0.01] }), addsUp(unsure)]).toEqual([true, false]);
    expect(problemsOf([LED], [unsure])).toEqual(['The light of “LED” keeps bouncing between pale walls. The estimate can be too high or too low to compare these designs, so no number is given.']);
  });

  it('is on screen as much as in the number', async () => {
    const boxed = await lit(windowed(36, 'paler'), { optics: FILAMENTS[0]!.optics! });
    const shown = boxed.reading.walls.reduce((sum, { areaM2, free, edge }, w) => sum + areaM2.reduce((all, area, i) => (free[i] && !edge[i] ? all + boxed.shown[w]!.glow[i * 4]! * Math.PI * area : all), 0), 0);
    expect(shown / boxed.walls).toBeCloseTo(1, 1);
  });

  it('is not more for a lamp that is carried by the shade itself: it still has to go through', async () => {
    const carried = await lit({ ball: [ball(50, 48), 'clear'] }, { lights: [{ ...LED, partId: 'ball' }] });
    expect(carried.open).toBe(0);
    expect(Math.abs(carried.walls - outOfBall(CLEAR, 2))).toBeLessThan(0.01);
  });
});

describe('something opaque', () => {
  it('throws its shadow on a wall in front of it', async () => {
    const one = await lit({ ball: [ball(50, 48), 'clear'], plate: [box([2, 40, 40], [20, 0, 0]), 'black'] });
    const [behind, clear] = [mean(towards(one, 'ball', [1, 0, 0])), mean(towards(one, 'ball', [-1, 0, 0]))];
    expect(behind).toBeLessThan(clear * 0.5);
  });

  it('takes the light that is thrown back on it, the more so when it is dark', async () => {
    const withPlate = async (material: 'black' | 'gray') => (await lit({ ball: [ball(50, 48), 'clear'], plate: [box([2, 40, 40], [20, 0, 0]), material] })).walls;
    const [bare, gray, black] = [(await lit({ ball: [ball(50, 48), 'clear'] })).walls, await withPlate('gray'), await withPlate('black')];
    expect(gray).toBeLessThan(bare * 0.98);
    expect(black).toBeLessThan(gray * 0.95);
  });

  it('leaves a wall dark where it lies against it, with a sharp edge', async () => {
    const plain = await lit({ ball: [ball(50, 48), 'clear'] });
    const one = await lit({ ball: [ball(50, 48), 'clear'], eye: [new SphereGeometry(0.008, 32, 24).translate(0.046, 0, 0), 'black'] });
    const geometry = one.meshes.get('ball')!;
    const [position, bright, index] = [geometry.getAttribute('position'), geometry.getAttribute('glow'), geometry.getIndex()!];
    expect(Math.max(...towards(one, 'ball', [1, 0, 0], 0.995))).toBe(0);
    const usual = plain.brightest[0]!;
    let edges = 0;
    const [a, b] = [new Vector3(), new Vector3()];
    for (let i = 0; i < index.count; i++) {
      const [from, to] = [index.getX(i), index.getX(i % 3 === 2 ? i - 2 : i + 1)];
      if (bright.getX(from) > 0 || bright.getX(to) < usual * 0.5) continue;
      edges++;
      expect(a.fromBufferAttribute(position, from).distanceTo(b.fromBufferAttribute(position, to))).toBeLessThan(0.00067);
    }
    expect(edges).toBeGreaterThan(20);
    // Only there: the rest of the ball keeps its triangles.
    expect(position.count).toBeLessThan(plain.meshes.get('ball')!.getAttribute('position').count * 1.6);
  });

  it('keeps for itself the light that leaves a wall towards it: what goes away is what is over the bowl', async () => {
    const bowl = mergeGeometries([box([140, 5, 140], [0, -67, 0]), box([5, 60, 140], [-67, -35, 0]), box([5, 60, 140], [67, -35, 0]), box([130, 60, 5], [0, -35, -67]), box([130, 60, 5], [0, -35, 67])]);
    const [bare, held] = [await lit({ ball: [ball(50, 48), 'clear'] }), await lit({ ball: [ball(50, 48), 'clear'], bowl: [bowl, 'black'] })];
    expect(held.walls).toBeLessThan(bare.walls * 0.75);
    expect(held.through[0]!.centerM[1]).toBeGreaterThan(0.01);
    // The bottom of the ball shines as before: it lights the bowl.
    expect(mean(towards(held, 'ball', [0, -1, 0])) / mean(towards(bare, 'ball', [0, -1, 0]))).toBeCloseTo(1, 2);
  });

  it('leaves dark what stands on it, even when it carries the lamp', async () => {
    // A box without a bottom, on the plate that the lamp is in.
    const sides = [box([2, 40, 44], [-21, 20, 0]), box([2, 40, 44], [21, 20, 0]), box([40, 40, 2], [0, 20, -21]), box([40, 40, 2], [0, 20, 21]), box([44, 2, 44], [0, 41, 0])];
    const led: Light = { ...LED, positionM: [0, 0.0005, 0], aim: [0, 1, 0], partId: 'plate' };
    const { reading, walls, wallsMm } = await lit({ shade: [mergeGeometries(sides), 'clear'], plate: [box([80, 8, 80], [0, -4, 0]), 'black'] }, { lights: [led] });
    const [{ normals, positions, landed, around }] = reading.walls as [Lit['reading']['walls'][number]];
    const under = landed[0]!.map((light, i) => ({ light, around: around[0]![i], at: positions[i * 3 + 1]!, up: normals[i * 3 + 1]! })).filter(({ at, up }) => up === -1 && Math.abs(at) < 1e-6);
    expect(under.length).toBeGreaterThan(20);
    expect(under.every(({ light, around }) => light === 0 && !around)).toBe(true);
    wallsMm!.forEach((mm) => expect(mm).toBeCloseTo(2, 1));
    // 150,000 grains followed one by one: 64.4 %. Another 9 % leaves the sides and ends on the plate.
    expect(Math.abs(walls - 0.644)).toBeLessThan(0.015);
  });

  it('may leave a part of the walls black, which is not endless contrast', async () => {
    // 1.5 mm on the right, 32 mm on the left.
    const lantern = mergeGeometries([box([100, 100, 100]), turnedIn(box([66, 95, 95], [15.5, 0, 0]))]);
    expect((await lit({ lantern: [lantern, 'clear'] }, { optics: FILAMENTS[1]!.optics! })).contrast).toBe(100);
  });

  it('only hides what is behind it when it is modeled inside out', async () => {
    const shares = await Promise.all([bowl(51, 53, -15), turnedIn(bowl(51, 53, -15))].map(async (cup) => (await lit({ ball: [ball(50, 48), 'clear'], cup: [cup, 'black'] })).walls));
    expect(shares[0]).toBeGreaterThan(0.3);
    expect(shares[1]! / shares[0]!).toBeCloseTo(1, 2);
  });

  it('hides as much of a wall whatever its triangles are', async () => {
    const out = async (fine: number) => (await lit({ ball: [ball(50, 48, fine), 'clear'], cup: [bowl(51, 53, -15), 'black'] })).walls;
    const [coarse, fine] = [await out(64), await out(100)];
    expect(coarse).toBeLessThan((await lit({ ball: [ball(50, 48), 'clear'] })).walls * 0.8);
    expect(coarse / fine).toBeGreaterThan(0.985);
    expect(coarse / fine).toBeLessThan(1.015);
  });

  it('may shut a lamp in, which is said; an opening lets out the share of the sky that it takes', async () => {
    const walls = [box([100, 2, 100], [0, -51, 0]), box([2, 100, 104], [-51, 0, 0]), box([2, 100, 104], [51, 0, 0]), box([100, 100, 2], [0, 0, -51]), box([100, 100, 2], [0, 0, 51])];
    const open = await lit({ crate: [mergeGeometries(walls), 'black'] });
    expect(open.out[0]).toBeCloseTo(1 / 6, 1);
    expect(open).toMatchObject({ walls: 0, contrast: 1, wallsMm: null });
    expect(problemsOf([LED], [open], open.out)).toEqual([]);
    const shut = await lit({ crate: [mergeGeometries([...walls, box([104, 2, 104], [0, 51, 0])]), 'black'] });
    expect(shut.out).toEqual([0]);
    expect(problemsOf([LED], [shut], shut.out)).toEqual(['No light gets out of “LED”: something opaque is all around it.']);
  });

  it('keeps a lamp in that is inside of it, whatever its color, also against a clear wall', async () => {
    for (const material of ['black', 'gray', 'white'] as const) {
      const { out, lost } = await lit({ block: [box([40, 40, 40]), material], shade: [box([40, 2, 40], [0, 21, 0]), 'clear'] });
      expect([out[0], lost[0]], material).toEqual([0, 0]);
    }
  });

  it('does not stand in the light of the lamp it carries', async () => {
    const pieces: Pieces = { ball: [ball(50, 48), 'clear'], module: [box([10, 10, 10]), 'black'] };
    expect((await lit(pieces)).out).toEqual([0]);
    expect((await lit(pieces, { lights: [{ ...LED, partId: 'module' }] })).out[0]).toBeGreaterThan(outOfBall(CLEAR, 2) * 0.9);
  });
});

describe('how bright it is on screen', () => {
  const lights = [LED];

  it('is that of a room of 400 lux when it is lit, whatever the lamp', async () => {
    const most = await lit({ ball: [ball(50, 48), 'clear'] });
    expect(exposureOf(lights, null, false, 0.2)).toEqual(exposureOf([{ ...LED, lumens: 800 }], null, false, 0.2));
    expect(exposureOf(lights, most, false, 0.2).around).toBe(0.01);
  });

  it('gets used to the lamp in the dark, and never burns the walls out', async () => {
    const most = await lit({ ball: [ball(50, 48), 'clear'] });
    const paper = (lumens: number, sizeM: number) => {
      const { around, walls } = exposureOf([{ ...LED, lumens }], most, true, sizeM);
      return [(around * lumens * most.out[0]!) / (4 * Math.PI * sizeM ** 2) / Math.PI, walls * lumens * most.brightest[0]!];
    };
    for (const [lumens, sizeM] of [[40, 0.2], [800, 0.2], [40, 1.5]] as const) {
      const [around, walls] = paper(lumens, sizeM);
      expect(around).toBeCloseTo(0.25, 6);
      expect(walls).toBeLessThanOrEqual(0.95 + 1e-9);
    }
  });

  it('is one for all the lamps: a weak one stays weak next to a strong one', () => {
    const both = [LED, { ...LED, id: 'bulb', lumens: 800 }];
    expect(exposureOf(both, null, true, 0.2)).toEqual(exposureOf([both[1]!], null, true, 0.2));
  });
});

describe('reading the walls', () => {
  it('takes as many points for a large lamp as for a small one', async () => {
    const points = async (scale: number) => (await lit({ box: [mergeGeometries([box([200 * scale, 200 * scale, 200 * scale]), turnedIn(box([196 * scale, 196 * scale, 196 * scale]))]), 'lossless'] })).reading.walls[0]!.areaM2.length;
    const [desk, floor] = [await points(1), await points(8)];
    expect(desk).toBeGreaterThan(5000);
    // Its walls are 64 times as large.
    expect(floor / desk).toBeLessThan(4);
  });

  it('is only done for a model with lamps, and once', async () => {
    const pieces: Pieces = { ball: [ball(50, 48), 'clear'] };
    expect(await readWalls({ ...model(pieces), manifest: { ...model(pieces).manifest, lights: undefined } })).toBeNull();
    const assembly = model(pieces);
    const reading = await readWalls(assembly);
    expect(await readWalls({ ...assembly })).toBe(reading);
  });

  it('lets the page breathe, and stops when nobody waits for it any more', async () => {
    let nowMs = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (nowMs += 5));
    const assembly = model({ ball: [ball(50, 48), 'clear'] });
    let looks = 0;
    expect(await readWalls(assembly, () => ++looks === 3)).toBeNull();
    expect(looks).toBe(3);
    expect(shine((await readWalls(assembly))!).walls).toBeCloseTo(outOfBall(CLEAR, 2), 1);
  });
});
