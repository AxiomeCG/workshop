// @vitest-environment node
/** Each shape has one fault whose size is worked out by hand, and a sound twin that must raise nothing. */
import { Quaternion, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import type { Notice } from '../notices';
import { checkPart, type PartSetting } from '../partChecks';
import { box, crossed, done, extrude, fine, holed, insideOut, pin, together, without } from './shapes';

const PLA: PartSetting = { layerMm: 0.2, supports: false, filament: 'PLA' };
const AS_DRAWN = new Quaternion();
const check = (mesh: BufferGeometry, setting: Partial<PartSetting> = {}, turn = AS_DRAWN) => done(checkPart({ id: 'piece', name: 'Piece' }, mesh, turn, { ...PLA, ...setting }));
const told = (mesh: BufferGeometry, setting?: Partial<PartSetting>, turn?: Quaternion) => check(mesh, setting, turn).notices.map(({ code, level }) => `${level} ${code}`).sort();
const one = (mesh: BufferGeometry, code: string, setting?: Partial<PartSetting>, turn?: Quaternion): Notice => {
  const found = check(mesh, setting, turn).notices.filter((notice) => notice.code === code);
  expect(found, `one ${code}`).toHaveLength(1);
  return found[0]!;
};
const valueOf = ({ evidence }: Notice, name: string) => evidence.find((line) => line.name === name)!.value;

/** A block of 20 × 20 × 20 mm, with a face that leans out of its right side from 10 mm up, `degrees` from the vertical. */
const leaning = (degrees: number, h = 10) => {
  const out = h * Math.tan((degrees * Math.PI) / 180);
  return extrude([[0, 0], [20, 0], [20, 10], [20 + out, 10 + h], [20 + out, 30], [0, 30]], 20);
};
/** Two pillars of 20 mm with a flat roof over the gap between them. */
const gate = (gap: number) => extrude([[0, 0], [20, 0], [20, 15], [20 + gap, 15], [20 + gap, 0], [40 + gap, 0], [40 + gap, 25], [0, 25]], 25);

describe('a mesh', () => {
  it('that is closed raises nothing', () => {
    for (const sound of [box(20, 20, 20), holed(20, 10, 20, 5), pin(10, 20)]) expect(told(sound)).toEqual([]);
  });

  it('with a triangle missing is open: it says how many edges, where, and that nothing else was checked', () => {
    const notice = one(without(box(20, 20, 20), 4), 'open-mesh');
    expect(notice).toMatchObject({ level: 'error', partIds: ['piece'] });
    expect(notice.evidence).toContainEqual({ name: 'Open edges', value: 3, from: 'mesh' });
    expect(notice.message).toMatch(/nothing else/i);
    // The triangle was half of the top.
    expect(notice.atMm![1]).toBeCloseTo(20, 1);
    expect(notice.marks[0]!.lines).toHaveLength(3 * 6);
    // As a shelf without a support would be told otherwise.
    expect(told(without(leaning(70), 3))).toEqual(['error open-mesh']);
  });

  it('whose faces are there twice is told, with all of them shown, and nothing else', () => {
    const cube = box(20, 20, 20);
    const notice = one(together(cube, cube), 'double-faces');
    expect(notice).toMatchObject({ level: 'error', partIds: ['piece'], evidence: [{ name: 'There again', value: 12, from: 'mesh' }] });
    expect(notice.message).toMatch(/^Faces of “Piece” are there twice: 12 of them\. .* Nothing else was checked on it\.$/);
    expect(notice.marks[0]!.faces).toHaveLength(12 * 9);
    expect(check(together(cube, cube))).toMatchObject({ notices: [{ code: 'double-faces' }], plastic: null });
    // All of the second body, also when its triangles are others.
    expect(check(together(cube, fine(20, 20, 20, [10, 10, 10], 2)))).toMatchObject({ notices: [{ code: 'double-faces', evidence: [{ name: 'There again', value: 48 }] }], plastic: null });
    // Bodies that only stand on each other, or are in one another, have no face twice.
    expect(told(together(box(20, 5, 20), box(20, 5, 10, [0, 5, 0])))).toEqual([]);
  });

  it('that goes across itself is told, with the faces that look the wrong way, and nothing else', () => {
    const notice = one(crossed(10), 'inside-out');
    expect(notice).toMatchObject({ level: 'error', evidence: [{ name: 'Inside out', unit: 'mm²', from: 'mesh' }] });
    expect(notice.message).toMatch(/^“Piece” goes across itself, and a piece of it is inside out: .* Nothing else was checked on it\.$/);
    // The lobe is above y = 20, and left of x = 0. What is shown is some of its sides.
    const shown = notice.marks[0]!.faces!;
    expect(shown.length).toBeGreaterThan(0);
    for (let i = 0; i < shown.length; i += 9) expect([0, 1, 2].some((k) => shown[i + k * 3]! < 0 || shown[i + k * 3 + 1]! > 20)).toBe(true);
    expect(check(crossed(10))).toMatchObject({ notices: [{ code: 'inside-out' }], plastic: null });
  });

  it('whose faces look inwards is told', () => {
    expect(told(insideOut(box(20, 20, 20)))).toEqual(['error inside-out']);
    expect(told(together(box(20, 20, 20), insideOut(box(10, 10, 10, [5, 5, 5]))))).toEqual([]);
    expect(told(together(box(20, 20, 20), insideOut(box(10, 10, 10, [25, 0, 0]))))).toEqual(['error inside-out']);
  });

  it('that is a thousand times too small has no volume', () => {
    expect(told(box(0.02, 0.02, 0.02))).toEqual(['error no-volume']);
  });
});

describe('a piece that touches nothing', () => {
  it('is told, with how far it is', () => {
    const notice = one(together(box(20, 10, 20), box(5, 5, 5, [7, 13, 7])), 'loose-piece');
    expect(notice.level).toBe('error');
    expect(valueOf(notice, 'Over the plate')).toBeCloseTo(13, 2);
    expect(valueOf(notice, 'From the rest')).toBeCloseTo(3, 2);
    expect(notice.atMm!.map(Math.round)).toEqual([10, 16, 10]);
    // That it also hangs over says nothing new.
    expect(told(together(box(20, 10, 20), box(5, 5, 5, [7, 13, 7])))).toEqual(['error loose-piece']);
  });

  it('is no more than a crumb under 1 mm³', () => {
    expect(one(together(box(20, 10, 20), box(0.5, 0.5, 0.5, [7, 13, 7])), 'loose-piece').level).toBe('warn');
  });

  it('is fine when it stands on the plate, or on the rest', () => {
    expect(told(together(box(20, 10, 20), box(20, 10, 20, [30, 0, 0])))).toEqual([]);
    expect(told(together(box(20, 10, 20), box(20, 5, 20, [0, 10, 0])))).toEqual([]);
    expect(told(together(box(20, 10, 20), box(20, 5, 20, [0, 10.04, 0])))).toEqual([]);
  });

  it('is loose with what it carries', () => {
    expect(one(together(box(20, 10, 20), box(20, 10, 20, [0, 13, 0]), box(20, 10, 20, [0, 23, 0])), 'loose-piece').level).toBe('error');
  });
});

describe('a face that hangs over', () => {
  it('at 70° is an error, with how far it goes out', () => {
    const notice = one(leaning(70), 'overhang');
    expect(notice.level).toBe('error');
    // 10 mm up, at 70° from the vertical: 10 tan 70°.
    expect(valueOf(notice, 'Goes out')).toBeCloseTo(27.47, 1);
    expect(valueOf(notice, 'From the vertical')).toBeCloseTo(70, 1);
    expect(notice.fix).toMatch(/support/);
  });

  it('at 55° may go wrong, and at 45° is fine, as 1 mm at 70° is', () => {
    expect(told(leaning(55))).toEqual(['warn overhang']);
    expect(told(leaning(45))).toEqual([]);
    expect(told(leaning(70, 0.35))).toEqual([]);
  });

  it('is only noted when the supports are on', () => {
    expect(told(leaning(70), { supports: true })).toEqual(['note overhang']);
  });

  it('is fine on its back', () => {
    const onItsBack = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), new Vector3(0, -1, 0));
    expect(told(leaning(70), {}, onItsBack)).toEqual([]);
  });

  it('on both sides is a bridge: by how wide it is', () => {
    expect(told(gate(8))).toEqual([]);
    const notice = one(gate(30), 'overhang');
    expect(notice.level).toBe('warn');
    expect(valueOf(notice, 'Bridge')).toBeCloseTo(30, 1);
    expect(one(gate(60), 'overhang').level).toBe('error');
  });

  it('carried on two sides that meet hangs at its free corner', () => {
    // A room of 30 × 30 mm under a flat roof, open in front and on the right.
    const room = together(box(40, 20, 10, [0, 0, -10]), box(10, 20, 30, [0, 0, 0]), box(40, 10, 40, [0, 20, -10]));
    expect(one(room, 'overhang').level).toBe('error');
  });

  it('is found also when the bodies were never joined', () => {
    // A shelf that only touches the wall it goes out of.
    const notice = one(together(box(10, 40, 20), box(25, 5, 20, [10, 20, 0])), 'overhang');
    expect(notice.level).toBe('error');
    expect(valueOf(notice, 'Goes out')).toBeCloseTo(25, 0);
    // One that is carried by a second wall.
    expect(told(together(box(10, 20, 20), box(10, 20, 20, [18, 0, 0]), box(28, 5, 20, [0, 20, 0])))).toEqual([]);
    // One that goes into the wall.
    expect(valueOf(one(together(box(10, 40, 20), box(30, 5, 20, [5, 20, 0])), 'overhang'), 'Goes out')).toBeCloseTo(25, 0);
  });

  it('leaves the top of a round hole of 10 mm alone, and not that of one of 30 mm', () => {
    const upright = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), new Vector3(0, -1, 0));
    expect(told(holed(30, 20, 30, 5), {}, upright)).toEqual([]);
    const notice = one(holed(50, 20, 50, 15), 'overhang', {}, upright);
    expect(notice.level).toBe('warn');
    // Where it is steeper than 45°: 2 r sin 45°.
    expect(Math.abs((valueOf(notice, 'Bridge') as number) - 30 * Math.SQRT1_2)).toBeLessThan(1.6);
  });

  it('does not count in the first millimeter', () => {
    expect(told(extrude([[0.8, 0], [19.2, 0], [20, 0.8], [20, 20], [0, 20], [0, 0.8]], 20))).toEqual([]);
    expect(told(extrude([[3, 0], [20, 0], [20, 20], [0, 20], [0, 0.9], [3, 0.9]], 20))).toEqual([]);
  });
});

describe('what starts in mid-air', () => {
  /** An arm at the top of a post, with something that hangs down from it. */
  const hanging = (tip: [number, number][]) => extrude([[0, 0], [20, 0], [20, 30], ...tip, [40, 40], [0, 40]], 20);

  it('is an error, flat or sharp', () => {
    const flat = one(hanging([[30, 30], [30, 20], [40, 20]]), 'overhang');
    expect(flat.level).toBe('error');
    expect(valueOf(flat, 'Over the plate')).toBeCloseTo(20, 1);
    // No side of it is at 45° or more from the vertical.
    const sharp = check(hanging([[24, 34], [32, 12], [40, 34]])).notices.filter(({ code }) => code === 'overhang');
    expect(sharp.map(({ level }) => level)).toEqual(['error']);
    expect(sharp[0]!.atMm![1]).toBeCloseTo(12, 1);
  });

  it('is a leg that is too short, and not one on the plate', () => {
    // Two long legs, and one between them.
    const table = (short: number) => extrude([[0, 0], [10, 0], [10, 20], [15, 20], [15, short], [25, short], [25, 20], [30, 20], [30, 0], [40, 0], [40, 30], [0, 30]], 20);
    expect(told(table(0))).toEqual([]);
    expect(told(table(0.15))).toEqual([]);
    expect(one(table(3), 'overhang').level).toBe('error');
  });

  it('is no pit: what looks up is carried', () => {
    expect(told(extrude([[0, 0], [40, 0], [40, 20], [30, 20], [25, 8], [20, 20], [0, 20]], 20))).toEqual([]);
  });
});

describe('a wall', () => {
  /** A base with a wall of this thickness all around, 4 mm high: too low to bend. */
  const tray = (thick: number, h = 4) =>
    together(box(30, 3, 30), box(30, h, thick, [0, 3, 0]), box(30, h, thick, [0, 3, 30 - thick]), box(thick, h, 30, [0, 3, 0]), box(thick, h, 30, [30 - thick, 3, 0]));

  it('thinner than the nozzle is an error, than two widths of it may go wrong, and two are fine', () => {
    const notice = one(tray(0.3), 'thin-wall');
    expect(notice.level).toBe('error');
    expect(valueOf(notice, 'Wall')).toBeCloseTo(0.3, 2);
    expect(one(tray(0.6), 'thin-wall').level).toBe('warn');
    expect(told(tray(0.8))).toEqual([]);
  });

  it('of less than 4 mm² is left alone', () => {
    expect(told(together(box(30, 3, 30), box(1.5, 2, 0.3, [10, 3, 10])))).toEqual([]);
  });

  it('that lies flat is counted in layers', () => {
    expect(told(box(30, 0.5, 30)).filter((notice) => notice.includes('thin'))).toEqual([]);
    expect(told(box(30, 0.3, 30))).toContain('warn thin-wall');
    expect(told(box(30, 0.1, 30))).toContain('error thin-wall');
  });

  it('that lies flat is counted in layers also when these are higher than the nozzle is wide', () => {
    const plate = (thickMm: number, layerMm: number) => told(box(32, thickMm, 24), { layerMm }).filter((notice) => notice.includes('thin'));
    expect([plate(0.9, 0.2), plate(0.9, 0.5), plate(0.9, 1), plate(2.1, 1), plate(1.9, 1)]).toEqual([[], ['warn thin-wall'], ['error thin-wall'], [], ['warn thin-wall']]);
    // What stands is still counted in widths of the nozzle.
    expect(told(tray(0.9), { layerMm: 1 })).toEqual([]);
  });

  it('says where its limit comes from: the file, when nobody said anything else', () => {
    const skin = box(30, 0.3, 30);
    expect(one(skin, 'thin-wall').evidence).toContainEqual({ name: 'Layer', value: 0.2, unit: 'mm', from: 'written' });
    expect(one(skin, 'thin-wall', { from: { layerMm: 'asked' } }).evidence).toContainEqual({ name: 'Layer', value: 0.2, unit: 'mm', from: 'asked' });
  });
});

describe('how it stands', () => {
  it('on next to nothing is an error, and on little depends on how tall it is', () => {
    expect(one(box(2, 10, 2), 'small-base').level).toBe('error');
    expect(one(box(8, 12, 8), 'small-base')).toMatchObject({ level: 'warn' });
    expect(valueOf(one(box(8, 12, 8), 'small-base'), 'On the plate')).toBeCloseTo(64, 1);
    expect(told(box(8, 6, 8))).toEqual(['note small-base']);
    expect(told(box(11, 6, 11))).toEqual([]);
  });

  it('is tall over four times the narrowest way across its base', () => {
    expect(valueOf(one(box(20, 85, 40), 'tall'), 'Height')).toBeCloseTo(85, 2);
    expect(told(box(20, 79, 40))).toEqual([]);
  });

  it('is off balance when the middle of its weight is outside of its base', () => {
    // 20 mm wide at the foot, and a block of 60 mm on top that goes out to the right at 45°.
    const flag = (out: number) => extrude([[0, 0], [20, 0], [20, 10], [20 + out, 10 + out], [20 + out, 60 + out], [0, 60 + out]], 30);
    expect(told(flag(10))).toEqual([]);
    const notice = one(flag(45), 'off-balance');
    expect(notice.level).toBe('warn');
  });

  it('may lift off when it lies far across: farther in PLA than in PETG, and in PETG than in ABS', () => {
    const plate = (w: number) => box(w, 5, 20);
    // Across its corners.
    expect(valueOf(one(plate(180), 'warp'), 'Across the plate')).toBeCloseTo(Math.hypot(180, 20), 1);
    expect(told(plate(140))).toEqual([]);
    expect(told(plate(140), { filament: 'PETG' })).toEqual(['warn warp']);
    expect(told(plate(100), { filament: 'PETG' })).toEqual([]);
    expect(told(plate(100), { filament: 'ABS' })).toEqual(['warn warp']);
    // A fine round outline has more corners than a list of arguments may have.
    expect(valueOf(one(pin(80, 4, [0, 0, 0], 720), 'warp'), 'Across the plate')).toBeCloseTo(160, 1);
  });

  it('has all of its base shown, however many sides that has', () => {
    const { lines } = one(pin(80, 4, [0, 0, 0], 2500), 'warp').marks[0]!;
    let aroundMm = 0;
    for (let i = 0; i < lines!.length; i += 6) aroundMm += Math.hypot(lines![i + 3]! - lines![i]!, lines![i + 4]! - lines![i + 1]!, lines![i + 5]! - lines![i + 2]!);
    expect(aroundMm / (Math.PI * 160)).toBeCloseTo(1, 2);
  });
});

describe('a tongue that stands up', () => {
  /** A clip: a base of 30 × 5 mm, and an upright tongue on it. */
  const clip = (thick: number, h: number) => extrude([[0, 0], [30, 0], [30, 5], [10 + thick, 5], [10 + thick, 5 + h], [10, 5 + h], [10, 5], [0, 5]], 10);

  it('bends across its layers when it is over four times as long as it is thick, and over 5 mm', () => {
    const notice = one(clip(2, 12), 'tongue');
    expect(notice.level).toBe('warn');
    expect(valueOf(notice, 'Thick')).toBeCloseTo(2, 1);
    expect(Math.abs((valueOf(notice, 'Stands up') as number) - 12)).toBeLessThanOrEqual(0.5);
    expect(notice.message + notice.fix).not.toMatch(/strong enough|will break/);
    expect(told(clip(2, 7.4))).toEqual([]);
    expect(told(clip(1, 4.4))).toEqual([]);
    expect(told(clip(3.4, 20))).toEqual([]);
  });

  it('is fine when it lies down, when both of its ends are held, and when it is the side of a box', () => {
    const onItsSide = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), new Vector3(0, -1, 0));
    expect(told(clip(2, 12), {}, onItsSide)).toEqual([]);
    expect(told(extrude([[0, 0], [20, 0], [20, 5], [12, 5], [12, 14], [20, 14], [20, 20], [0, 20], [0, 14], [10, 14], [10, 5], [0, 5]], 10)).filter((notice) => notice.includes('tongue'))).toEqual([]);
    expect(told(holed(30, 30, 30, 13))).toEqual([]);
  });

  it('may be a pin', () => {
    const mesh = together(box(20, 5, 20), pin(1.25, 14, [10, 4, 10]));
    expect(told(mesh)).toEqual(['warn tongue']);
    // From the top of the base.
    expect(valueOf(one(mesh, 'tongue'), 'Stands up')).toBeCloseTo(13, 1);
  });
});

describe('the plastic in it', () => {
  it('is a skin and some infill, between two usual settings', () => {
    const plastic = check(box(40, 40, 40)).plastic!;
    expect(plastic.solidMm3).toBeCloseTo(64000, 0);
    // A skin of 0.8 mm is counted on each face alone: 9600 × 0.8, and 10 % of the rest.
    expect(Math.abs(plastic.lowMm3 / (7680 + 0.1 * (64000 - 7680)) - 1)).toBeLessThan(0.01);
    expect(Math.abs(plastic.highMm3 / (12480 + 0.2 * (64000 - 12480)) - 1)).toBeLessThan(0.01);
  });

  it('is all there is when the part is thinner than two skins', () => {
    const plastic = check(box(60, 1.5, 60)).plastic!;
    expect(plastic.lowMm3 / plastic.solidMm3).toBeGreaterThan(0.99);
  });

  it('is not counted twice where bodies overlap', () => {
    const plastic = check(together(box(20, 20, 20), box(20, 20, 20, [10, 0, 0]))).plastic!;
    expect(Math.abs(plastic.solidMm3 / 12000 - 1)).toBeLessThan(0.02);
  });
});
