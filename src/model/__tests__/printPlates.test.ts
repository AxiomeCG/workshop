// @vitest-environment node
import { BoxGeometry, CylinderGeometry, Euler, LatheGeometry, Quaternion, Vector2, Vector3, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { describe, expect, it } from 'vitest';
import { crystalHolder } from '../../demos/crystalHolder';
import { laserBox } from '../../demos/laserBox';
import { workshopStool } from '../../demos/workshopStool';
import { parseManifest, printedParts, PRINTER_IDS, type Manifest, type Part, type PartPrint, type PrinterId, type Vec3 } from '../assemblySchema';
import { resolveTimeline, scheduleStage } from '../buildTimeline';
import { planCuts } from '../cutPlan';
import { builtInAssembly, proceduralAssembly, type Assembly } from '../loadAssembly';
import { EDGE_MM, PART_GAP_MM, planPlates, sidesToLieOn, type PrintPlan } from '../printPlates';
import { PRINTERS } from '../printing';
import { geometryToStl } from '../stlExport';
import { STORES } from '../storeCatalog';

const printSpec = { printer: 'bambu-p3c', filament: 'PLA', grams: 200, printMinutes: 480, layerHeightMm: 0.2, supports: false } as const;
const MATERIAL = { roughness: 0.8, metalness: 0, densityKgM3: 1240, youngsModulusMPa: 2600, yieldStrengthMPa: 45 };

type Piece = { mesh: BufferGeometry; material?: string; group?: string; print?: PartPrint };
/** Width, height and depth in millimeters. */
const block = (...size: Vec3) => new BoxGeometry(...(size.map((side) => side / 1000) as Vec3));

/** A printed model of these pieces, all in the middle of the floor: the plates do not care for it. */
function printed(pieces: Record<string, Piece>): Pick<Assembly, 'manifest' | 'geometries'> {
  const entries = Object.entries(pieces);
  const parts = entries.map(([id, { mesh, material = 'pink', group = 'printed', print }]): Part => {
    mesh.computeBoundingBox();
    const [x, y, z] = mesh.boundingBox!.getSize(new Vector3()).multiplyScalar(1000).toArray();
    return { id, name: id, group, materialId: material, file: `${id}.glb`, dimensionsMm: { x, y, z }, volumeCm3: 1, massKg: 0.01, assembledCenterM: [0, 0, 0], explodeOffsetM: [0, 0, 0], insertOffsetM: [0, 0, 0], ...(print && { print }) };
  });
  const materials = Object.fromEntries(['pink', 'brown', 'moon', 'steel'].map((name) => [name, { name: `${name} PLA`, color: '#DE8790', ...MATERIAL }]));
  const steps = [{ step: 1, title: 'Put it together', description: 'All of it.', partIds: parts.map(({ id }) => id) }];
  const manifest = parseManifest({
    schemaVersion: '1.0', id: 'printed', name: 'Printed', manufacturing: 'fdm-print', printSpec, units: { mesh: 'meters-yup', dimensions: 'mm' },
    boundsMm: { width: 1, depth: 1, height: 1 }, materials, parts, joints: [], loadZones: [], steps, bom: [],
  });
  return { manifest, geometries: new Map(entries.map(([id, { mesh }]) => [id, mesh])) };
}

/** Sizes are told to a hundredth of a millimeter, and packed with some room between them. */
const ROUND = 0.03;

/** Reads every mesh as it lies: on its plate, clear of the others, once, and never something that is bought. */
function check(assembly: Pick<Assembly, 'manifest' | 'geometries'>, printer: PrinterId): PrintPlan {
  const plan = planPlates(assembly, printer);
  const { widthMm, depthMm, heightMm } = PRINTERS[printer];
  plan.plates.forEach(({ number, of, parts, layers }, i) => {
    expect([number, of]).toEqual([i + 1, plan.plates.length]);
    const boxes = parts.map(({ part, turn, xMm, zMm, sizeMm }) => {
      const mesh = assembly.geometries.get(part.id)!.clone().applyQuaternion(turn).scale(1000, 1000, 1000);
      mesh.computeBoundingBox();
      const [w, h, d] = mesh.boundingBox!.getSize(new Vector3()).toArray();
      [w, h, d].forEach((side, axis) => expect(Math.abs(side - sizeMm[axis]!), `${part.id} is as large as it is said`).toBeLessThan(ROUND));
      return { id: part.id, left: xMm - w / 2, right: xMm + w / 2, back: zMm - d / 2, front: zMm + d / 2, h };
    });
    const edge = boxes.length > 1 ? EDGE_MM : 0;
    for (const { id, left, right, back, front, h } of boxes) {
      const over = Math.max(-left - (widthMm / 2 - edge), right - (widthMm / 2 - edge), -back - (depthMm / 2 - edge), front - (depthMm / 2 - edge), h - heightMm);
      if (over > 0.002) expect.fail(`${id} is ${over.toFixed(2)} mm too far out on plate ${number} of the ${printer}`);
    }
    boxes.forEach((one, k) =>
      boxes.slice(k + 1).forEach((other) => {
        const apart = Math.max(one.left - other.right, other.left - one.right, one.back - other.front, other.back - one.front);
        if (apart < PART_GAP_MM - ROUND) expect.fail(`${one.id} and ${other.id} are ${apart.toFixed(2)} mm apart on plate ${number} of the ${printer}`);
      }),
    );
    if (boxes.length > 0) expect(layers).toBe(Math.ceil(Math.max(...parts.map(({ sizeMm }) => sizeMm[1])) / 0.2 - 1e-6));
  });
  const placed = plan.plates.flatMap(({ parts }) => parts.map(({ part }) => part.id));
  expect(new Set(placed).size).toBe(placed.length);
  const wanted = printedParts(assembly.manifest).map(({ id }) => id);
  expect(placed.filter((id) => !wanted.includes(id))).toEqual([]);
  // Each one is on a plate, or it is said why not.
  expect(placed.length + plan.tooLarge.length).toBe(wanted.length);
  return plan;
}
const idsOf = ({ plates }: PrintPlan) => plates.map(({ parts }) => parts.map(({ part }) => part.id).sort());

/** The night light that ran 719 mm over a plate of 256: the size of each part as it is assembled, and what is bought. */
const lamp = (print: Record<string, PartPrint> = {}) =>
  printed({
    cup: { mesh: block(152.2, 43, 128.9) }, ring: { mesh: block(121.8, 2.4, 121.8), material: 'brown' },
    'paw-right': { mesh: block(22.3, 24, 22.3), material: 'moon' }, 'paw-left': { mesh: block(22.3, 24, 22.3), material: 'moon' },
    moon: { mesh: block(111.4, 95.5, 111.4), material: 'moon', print: print.moon },
    'eye-right': { mesh: block(15.3, 15.2, 10.9), material: 'brown', print: print['eye-right'] }, 'eye-left': { mesh: block(15.3, 15.2, 10.9), material: 'brown' },
    'cheek-right': { mesh: block(19.1, 13.4, 16.5) }, 'cheek-left': { mesh: block(19.1, 13.4, 16.5) },
    base: { mesh: block(112, 8, 112) },
    screw: { mesh: block(5.5, 19, 5.5), material: 'steel', group: 'hardware' }, battery: { mesh: block(400, 400, 400), material: 'steel', group: 'hardware' },
  });

/** A model that is not meant to be printed, on a printer: its boards are far too large. */
const asPrint = ({ manifest, geometries }: Assembly) => ({ geometries, manifest: { ...manifest, manufacturing: 'fdm-print', printSpec } as Manifest });

describe('the plates', () => {
  it('hold a lamp of ten parts, on as many plates as it takes', () => {
    for (const printer of PRINTER_IDS) {
      const plan = check(lamp(), printer);
      expect(plan.tooLarge).toEqual([]);
      expect(plan.moved).toEqual([]);
      expect(plan.plates.length).toBeGreaterThanOrEqual(3);
    }
    expect(idsOf(check(lamp(), 'bambu-p3c'))).toEqual([
      ['base', 'cheek-left', 'cheek-right', 'cup'], ['eye-left', 'eye-right', 'ring'], ['moon', 'paw-left', 'paw-right'],
    ]);
  });

  it('hold the one part of the case as they always did, in the middle and standing up', () => {
    const holder = proceduralAssembly(crystalHolder);
    for (const printer of PRINTER_IDS) {
      const { plates } = check(holder, printer);
      expect(plates).toHaveLength(1);
      expect(plates[0]).toMatchObject({ number: 1, of: 1, layers: 490, parts: [{ part: { id: 'case' }, xMm: 0, zMm: 0 }] });
      const { turn } = plates[0]!.parts[0]!;
      expect(turn.equals(new Quaternion())).toBe(true);
      expect(new Uint8Array(geometryToStl(holder.geometries.get('case')!, turn))).toEqual(new Uint8Array(geometryToStl(holder.geometries.get('case')!)));
    }
  });

  it('hold what fits of the other projects, and name the rest', () => {
    for (const project of [builtInAssembly(), proceduralAssembly(workshopStool), proceduralAssembly(laserBox)]) {
      for (const printer of PRINTER_IDS) check(asPrint(project), printer);
    }
    const { tooLarge } = check(asPrint(builtInAssembly()), 'bambu-a1');
    expect(tooLarge.length).toBeGreaterThan(0);
    expect(check(asPrint(proceduralAssembly(laserBox)), 'bambu-a1').tooLarge).toEqual([]);
  });

  it('never let a part over the edge or over another one, whatever the parts are', () => {
    let seed = 20261227;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const between = (from: number, to: number) => from + (to - from) * random();
    const pick = <T,>(from: readonly T[]) => from[Math.floor(random() * from.length)]!;
    let refused = 0;
    let most = 0;
    for (let run = 0; run < 150; run++) {
      const largest = pick([30, 90, 180, 300]);
      const pieces = Array.from({ length: Math.ceil(random() * 24) }, (_, i): [string, Piece] => {
        const side = () => between(2, largest);
        const mesh = random() < 0.6 ? block(side(), side(), side()) : new CylinderGeometry(side() / 2000, side() / 2000, side() / 1000, 24);
        if (random() < 0.4) mesh.applyQuaternion(new Quaternion().setFromEuler(new Euler(between(0, 6), between(0, 6), between(0, 6))));
        const print = { ...(random() < 0.2 && { down: [between(-1, 1), between(-1, 1), 1] as Vec3 }), ...(random() < 0.2 && { plate: Math.ceil(random() * 3) }) };
        return [`piece-${i}`, { mesh, material: pick(['pink', 'brown', 'moon']), print }];
      });
      const plan = check(printed(Object.fromEntries(pieces)), pick(PRINTER_IDS));
      refused += plan.tooLarge.length;
      most = Math.max(most, plan.plates.length);
    }
    // The draw is worth something: it has parts that do not fit, and prints on many plates.
    expect(refused).toBeGreaterThan(20);
    expect(most).toBeGreaterThan(5);
  });

  it('refuse a part that is too large or too tall, with its size and the limit', () => {
    const model = printed({
      slab: { mesh: block(300, 40, 280) }, tower: { mesh: block(100, 258, 100), print: { down: [0, -1, 0] } }, foot: { mesh: block(20, 20, 20) },
    });
    const plan = check(model, 'bambu-a1');
    expect(plan.tooLarge).toEqual([
      '“slab” is too large for a plate: 300 × 280 mm as it lies, and the Bambu A1 / P1 / P2S / X1 has 256 × 256 mm.',
      '“tower” is too tall to print: 258 mm as it lies, and the Bambu A1 / P1 / P2S / X1 stops at 256 mm.',
    ]);
    expect(idsOf(plan)).toEqual([['foot']]);
    // The same tower goes in a printer that is a little taller.
    expect(check(model, 'bambu-p3c').tooLarge).toHaveLength(1);
  });

  it('lay a tall part down when it can lie, and a long one across the plate', () => {
    const { plates, tooLarge } = check(printed({ mast: { mesh: block(30, 300, 20) }, rod: { mesh: block(330, 10, 10) } }), 'bambu-a1');
    expect(tooLarge).toEqual([]);
    for (const { sizeMm } of plates.flatMap(({ parts }) => parts)) expect(sizeMm[1]).toBeLessThan(31);
  });

  it('hold what fits when it is laid straight, however it is turned in the model', () => {
    const turnedBy = (mesh: BufferGeometry, degrees: number) => mesh.rotateY((degrees * Math.PI) / 180);
    const DOWN: Vec3 = [0, -1, 0];
    for (const degrees of [2.5, 7, 12.34, 33.3, 44.9, 61.7, 88]) {
      for (const [printer, w, d] of [['bambu-p3c', 250, 250], ['bambu-p3c', 256, 256], ['bambu-a1', 255, 120], ['prusa-mk4', 250, 210], ['prusa-mk4', 209, 249]] as const) {
        const { tooLarge } = check(printed({ slab: { mesh: turnedBy(block(w, 10, d), degrees), print: { down: DOWN } } }), printer);
        expect(tooLarge, `${w} × ${d} turned by ${degrees}° on the ${printer}`).toEqual([]);
      }
      // Across the plate, where no side of it is straight.
      expect(check(printed({ rod: { mesh: turnedBy(block(350, 10, 10), degrees), print: { down: DOWN } } }), 'bambu-p3c').tooLarge, `a rod turned by ${degrees}°`).toEqual([]);
      expect(check(printed({ rod: { mesh: turnedBy(block(315, 10, 10), degrees), print: { down: DOWN } } }), 'prusa-mk4').tooLarge, `a rod turned by ${degrees}° on the MK4`).toEqual([]);
      // And one that is too large says how large it is, not how large the box around it is as it is turned.
      expect(check(printed({ slab: { mesh: turnedBy(block(258, 10, 257), degrees), print: { down: DOWN } } }), 'bambu-p3c').tooLarge).toEqual([
        '“slab” is too large for a plate: 258 × 257 mm as it lies, and the Bambu P3C has 256 × 256 mm.',
      ]);
    }
  });

  it('hold a part of their exact size, and none that is over it by a hundredth of a millimeter', () => {
    const DOWN: Vec3 = [0, -1, 0];
    for (const printer of PRINTER_IDS) {
      const { widthMm, depthMm, heightMm, label } = PRINTERS[printer];
      // Numbers of a mesh are rounded, the more so far from the middle of the model.
      for (const farM of [0, 0.7, 3]) {
        const at = (w: number, h: number, d: number) => check(printed({ block: { mesh: block(w, h, d).translate(farM, farM, -farM), print: { down: DOWN } } }), printer).tooLarge;
        expect(at(widthMm, heightMm, depthMm), `the exact size, ${farM} m away`).toEqual([]);
        expect(at(widthMm + 0.01, 10, depthMm)).toEqual([`“block” is too large for a plate: ${widthMm + 0.01} × ${depthMm} mm as it lies, and the ${label} has ${widthMm} × ${depthMm} mm.`]);
        expect(at(widthMm, 10, depthMm + 0.01)).toHaveLength(1);
        expect(at(20, heightMm + 0.01, 20)).toEqual([`“block” is too tall to print: ${heightMm + 0.01} mm as it lies, and the ${label} stops at ${heightMm} mm.`]);
      }
    }
  });

  it('give a part that needs all of the plate one of its own', () => {
    const plan = check(printed({ tray: { mesh: block(252, 10, 252) }, knob: { mesh: block(20, 10, 20) } }), 'bambu-a1');
    expect(idsOf(plan)).toEqual([['knob'], ['tray']]);
    expect(plan.tooLarge).toEqual([]);
  });

  it('are empty, and say why, when nothing fits', () => {
    const plan = check(printed({ slab: { mesh: block(900, 900, 900) } }), 'prusa-mk4');
    expect(plan.plates).toMatchObject([{ number: 1, of: 1, parts: [], layers: 0 }]);
    expect(plan.tooLarge).toHaveLength(1);
  });

  it('follow the file: the side, and the plate, also with several materials on it', () => {
    const plan = check(lamp({ moon: { down: [0, 1, 0], plate: 1 }, 'eye-right': { plate: 1 } }), 'bambu-p3c');
    expect(idsOf(plan)[0]).toEqual(['eye-right', 'moon']);
    const { turn } = plan.plates[0]!.parts.find(({ part }) => part.id === 'moon')!;
    expect(new Vector3(0, 1, 0).applyQuaternion(turn).y).toBeCloseTo(-1, 9);
    expect(plan.moved).toEqual([]);
  });

  it('say which part had no room on the plate of the file, and where it is', () => {
    const large = { mesh: block(200, 10, 200), print: { plate: 2 } };
    const plan = check(printed({ one: large, two: { ...large }, small: { mesh: block(20, 10, 20) } }), 'bambu-a1');
    expect(plan.plates).toHaveLength(3);
    const at = (id: string) => plan.plates.find(({ parts }) => parts.some(({ part }) => part.id === id))!.number;
    expect(at('one')).toBe(2);
    expect(plan.moved).toEqual([`Plate 2 has no room left for “two”: it is on plate ${at('two')}.`]);
  });
});

describe('the side a part lies on', () => {
  const [down] = [new Vector3(0, -1, 0)];
  const best = (mesh: BufferGeometry) => sidesToLieOn(mesh)[0]!;
  const facing = (mesh: BufferGeometry, x: number, y: number, z: number) => expect(best(mesh).dot(new Vector3(x, y, z).normalize())).toBeGreaterThan(0.999);

  it('stays the one of the model when no other is clearly better', () => {
    for (const mesh of [block(20, 20, 20), block(100, 10, 100), new CylinderGeometry(0.02, 0.02, 0.01, 32)]) expect(best(mesh).equals(down)).toBe(true);
    expect(best(crystalHolder.createGeometry('case')).equals(down)).toBe(true);
  });

  it('is the largest flat face with the least that hangs over', () => {
    // A panel that stands lies down.
    const panel = best(block(100, 100, 4));
    expect(Math.abs(panel.z)).toBeCloseTo(1, 6);
    // A T goes on its head.
    facing(mergeGeometries([block(90, 10, 20).translate(0, 0.045, 0), block(10, 40, 20).translate(0, 0.02, 0)]), 0, 1, 0);
    // A round bowl goes on its rim.
    const arc = (radius: number) => Array.from({ length: 25 }, (_, i) => (i / 24) * (Math.PI / 2)).map((a) => new Vector2(radius * Math.sin(a), 0.04 - radius * Math.cos(a)));
    facing(new LatheGeometry([...arc(0.04), ...arc(0.036).reverse()], 48), 0, 1, 0);
  });

  it('is found on a part that is slanted in the model', () => {
    const slant = new Quaternion().setFromEuler(new Euler(0.4, 0.3, 1.1));
    const model = printed({ plaque: { mesh: block(80, 60, 5).applyQuaternion(slant) } });
    const { sizeMm } = check(model, 'bambu-a1').plates[0]!.parts[0]!;
    expect(sizeMm[1]).toBeCloseTo(5, 1);
    // And straight on the plate, not askew.
    expect(sizeMm[0] * sizeMm[2]).toBeLessThan(80 * 60 * 1.12);
  });

  it('is read once for a mesh', () => {
    const mesh = block(10, 20, 30);
    expect(sidesToLieOn(mesh)).toBe(sidesToLieOn(mesh));
  });
});

describe('the stages of the plates', () => {
  const [FR] = STORES;
  const stagesOf = (assembly: Pick<Assembly, 'manifest' | 'geometries'>, printer: PrinterId = 'bambu-p3c') =>
    resolveTimeline(assembly.manifest, planCuts(assembly.manifest, FR!), planPlates(assembly, printer));

  it('go plate by plate, then layer by layer, and count right', () => {
    const stages = stagesOf(lamp({ moon: { plate: 4 } }));
    expect(stages.map(({ phase, title, description }) => [phase, title, description])).toEqual([
      ['print-bed', 'Plate 1 of 4', '4 parts in pink PLA.'],
      ['print-bed', 'Plate 2 of 4', '3 parts in brown PLA.'],
      ['print-bed', 'Plate 3 of 4', '2 parts in moon PLA.'],
      ['print-bed', 'Plate 4 of 4', '1 part in moon PLA.'],
      ['print-layers', 'Print plate 1 of 4', undefined],
      ['print-layers', 'Print plate 2 of 4', undefined],
      ['print-layers', 'Print plate 3 of 4', undefined],
      ['print-layers', 'Print plate 4 of 4', undefined],
      ['assemble', 'Put it together', undefined],
    ]);
    const plan = planCuts(lamp().manifest, FR!);
    for (const stage of stages.slice(0, 8)) expect(scheduleStage(stage, plan).durationS).toBeGreaterThan(1);
  });

  it('do not count plates when there is one', () => {
    expect(stagesOf(printed({ cube: { mesh: block(20, 20, 20) } })).slice(0, 2).map(({ title, description }) => [title, description])).toEqual([
      ['Place it on the plate', '1 part in pink PLA.'], ['Print it layer by layer', undefined],
    ]);
    const two = { one: { mesh: block(20, 20, 20), print: { plate: 1 } }, two: { mesh: block(20, 20, 20), material: 'moon', print: { plate: 1 } } };
    expect(stagesOf(printed(two))[0]).toMatchObject({ title: 'Place the parts on the plate', description: '2 parts in pink PLA and moon PLA.' });
  });

  it('say that nothing fits, and print no layer of it', () => {
    const stages = stagesOf(printed({ slab: { mesh: block(900, 900, 900) } }));
    expect(stages.map(({ title }) => title)).toEqual(['Nothing fits on the plate', 'Put it together']);
  });
});

describe('`print` on a part', () => {
  const holder = (print: unknown, partId = 'case') => {
    const manifest = structuredClone(crystalHolder.manifest);
    Object.assign(manifest.parts.find(({ id }) => id === partId)!, { print });
    return () => parseManifest(manifest);
  };

  it('may be left out, or give the side, the plate or both', () => {
    for (const print of [undefined, {}, { down: [0, 1, 0] }, { plate: 3 }, { down: [0, 0, -2], plate: 1 }]) expect(holder(print)).not.toThrow();
  });

  it.each([
    ['a text', 'flat', /parts\[0\]\.print must be an object/],
    ['a side by its name', { down: 'top' }, /print\.down must be three numbers/],
    ['no direction', { down: [0, 0, 0] }, /print\.down must be a direction/],
    ['plate 0', { plate: 0 }, /print\.plate must be a whole number from 1 to 99/],
    ['half a plate', { plate: 1.5 }, /print\.plate must be a whole number/],
  ])('is refused with %s', (_, print, error) => {
    expect(holder(print)).toThrow(error);
  });

  it('is refused on what is bought, and a file has no plate of its own in its timeline', () => {
    const { id } = crystalHolder.manifest.parts.find(({ group }) => group === 'hardware')!;
    expect(holder({ plate: 1 }, id)).toThrow(/print must be left out: a part of the group "hardware" is bought/);
    const manifest = structuredClone(crystalHolder.manifest);
    const timeline = manifest.steps.map(({ step, title }) => ({ phase: 'assemble', step, title, operations: [], plate: {} }));
    expect(() => parseManifest({ ...manifest, timeline })).toThrow(/timeline\[0\]\.plate must be left out/);
  });
});
