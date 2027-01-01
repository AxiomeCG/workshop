import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useMemo } from 'react';
import type { BufferGeometry } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Fit, PrinterId } from '../../model/assemblySchema';
import { planPlates } from '../../model/printPlates';
import { AS_DRAWN, modelOf, weighed, type Model } from '../../print/__tests__/model';
import { box, extrude, without } from '../../print/__tests__/shapes';
import { PrintChecks } from '../PrintChecks';
import { usePrintChecks } from '../usePrintChecks';

let last: NonNullable<ReturnType<typeof usePrintChecks>>;
const toPlate = vi.fn();
/** The panel, with what it gives to the 3D view in `last.scene`. `read` is what it finds in place of the meshes. */
function Page({ model, printer = 'bambu-a1', read = model.geometries }: { model: Model; printer?: PrinterId; read?: Model['geometries'] }) {
  const plan = useMemo(() => planPlates(model, printer), [model, printer]);
  last = usePrintChecks({ manifest: model.manifest, geometries: read }, plan, printer, true, toPlate)!;
  return <PrintChecks checks={last.panel} />;
}

const files: { name: string; file: Blob }[] = [];
beforeEach(() => {
  files.length = 0;
  let made: Blob;
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (file: Blob) => ((made = file), 'blob:stl'), revokeObjectURL() {} }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    files.push({ name: this.download, file: made });
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  toPlate.mockClear();
  window.localStorage.clear();
  Reflect.deleteProperty(navigator, 'clipboard');
});

const region = (name: string) => within(screen.getByRole('region', { name }));
const rows = () => [...document.querySelectorAll<HTMLElement>('.finding')];
const found = () => rows().map(({ textContent }) => textContent!);
const open = (name: RegExp) => fireEvent.click(region('Before you print').getByRole('button', { name }));
const status = () => region('Before you print').getByRole('status').textContent;
const read = (text: string | RegExp) => waitFor(() => expect(status()).toMatch(text), { timeout: 4000 });

/** Its upper half leans out at 70°: 27.5 mm with nothing under it. */
const arm = () => extrude([[0, 0], [20, 0], [20, 10], [47.475, 20], [47.475, 30], [0, 30]], 20);
const SLIDES: Fit = { id: 'bar-in-rail', partIds: ['bar', 'rail'], kind: 'slide' };
/** 0.2 mm on each side. */
const barInRail = (): Record<string, BufferGeometry> => ({ bar: box(9.6, 8, 30, [0.2, 2, 0]), rail: extrude([[-10, -10], [20, -10], [20, 10], [10, 10], [10, 0], [0, 0], [0, 10], [-10, 10]], 30) });

describe('Before you print', () => {
  it('lists what may go wrong, with how serious it is, and counts it', async () => {
    render(<Page model={weighed(modelOf({ arm: arm(), lid: box(40, 4, 40, [0, 30.5, 0]) }))} />);
    expect(status()).toBe('Checking the meshes…');
    await read('1 error, 1 not checked');
    expect(found()).toHaveLength(2);
    expect(found()[0]).toMatch(/^Error\s*Overhang\s*A face of “arm” goes out 27\.5 mm with nothing under it, 70° from the vertical/);
    expect(found()[1]).toMatch(/^Not checked\s*Fit not checked/);
  });

  it('says what it weighs and the room that is left, also when nothing is wrong', async () => {
    const numbers = () => region('Before you print').getAllByRole('definition').map(({ textContent }) => textContent);
    const space = { name: 'Cutlery drawer', sizeMm: { width: 300, depth: 450, height: 52.5 } };
    const { unmount } = render(<Page model={modelOf({ cube: box(40, 40, 40) }, { space, grams: 20 })} />);
    await read(/^Nothing found/);
    expect(region('Before you print').getAllByRole('term').map(({ textContent }) => textContent)).toEqual(['Weight', 'Cutlery drawer']);
    expect(numbers()).toEqual(['17 to 28 g from the mesh, usual settings; the file says 20 g', '12.5 mm left from the mesh']);
    unmount();
    render(<Page model={modelOf({ cube: without(box(40, 40, 40), 2) }, { space: { ...space, sizeMm: { ...space.sizeMm, height: 37 } }, grams: 20 })} />);
    await read(/^2 errors/);
    expect(numbers()).toEqual(['Not checked a mesh has no inside; the file says 20 g', '3 mm too little from the mesh']);
    cleanup();
    // 40 mm wide and 20 deep, in a room that is narrow and deep; the slicer adds the supports.
    render(<Page model={modelOf({ block: box(40, 20, 20) }, { space: { name: 'Box', sizeMm: { width: 25, depth: 60, height: 50 } }, grams: 6, supports: true })} />);
    await read(/^Nothing found/);
    expect(numbers()).toEqual([expect.stringMatching(/ g from the mesh, usual settings, without supports; the file says 6 g$/), '5 mm left, turned by a quarter from the mesh']);
  });

  it('makes no promise when it finds nothing, and says what it cannot see', async () => {
    const { container } = render(<Page model={weighed(modelOf({ cube: box(40, 40, 40) }))} />);
    await read(/^Nothing found in what Workshop can check/);
    expect(container.textContent).toMatch(/How strong a part is/);
    expect(container.textContent).not.toMatch(/guarantee|printable|ready to print|all good|\bOK\b/i);
  });

  it('says so when a check could not be made', async () => {
    const model = modelOf({ cube: box(40, 40, 40), other: box(10, 10, 10, [80, 0, 0]) });
    render(<Page model={model} read={new Map([...model.geometries, ['other', {} as BufferGeometry]])} />);
    await read(/^Not checked: /);
    expect(region('Before you print').queryByRole('button')).toBeNull();
  });

  it('opens one: what to do, and where each number comes from', async () => {
    render(<Page model={weighed(modelOf({ arm: arm() }))} />);
    await read('1 error');
    expect(last.scene.shown).toBeNull();
    open(/Overhang/);
    const [row] = rows() as [HTMLElement];
    expect(within(row).getByRole('button', { name: /Overhang/ }).getAttribute('aria-expanded')).toBe('true');
    const numbers = within(row).getAllByRole('definition').map(({ textContent }) => textContent);
    expect(numbers).toContainEqual(expect.stringMatching(/^27\.5 mm\s*from the mesh$/));
    expect(numbers).toContainEqual(expect.stringMatching(/usual value, not measured$/));
    expect(numbers.every((one) => /from the mesh|usual value, not measured|from the file|measured$/.test(one!))).toBe(true);
    // The 3D view shows the faces of it, and a second touch takes them away.
    expect(last.scene.shown).toMatchObject({ title: 'Overhang', marks: [{ partId: 'arm' }] });
    expect(last.scene.shown!.marks[0]!.faces!.length).toBeGreaterThan(8);
    expect(toPlate).toHaveBeenLastCalledWith(1);
    open(/Overhang/);
    expect(last.scene.shown).toBeNull();
  });

  it('has the names of the file in their own letters, and not between backticks', async () => {
    render(<Page model={weighed(modelOf({ a: box(20, 10, 20), b: box(20, 10, 20, [20.5, 0, 0]) }))} />);
    await read('1 not checked');
    open(/Fit not checked/);
    const [row] = rows() as [HTMLElement];
    expect([...row.querySelectorAll('code')].map(({ textContent }) => textContent)).toEqual(['fits']);
    expect(row.textContent).toMatch(/Say in fits of assembly\.json what you expect/);
    expect(row.textContent).not.toContain('`');
  });

  it('goes to the plate that the part is on', async () => {
    render(<Page model={weighed(modelOf({ slab: box(60, 10, 60, [100, 0, 0]), arm: { mesh: arm(), print: { ...AS_DRAWN, plate: 2 } } }))} />);
    await read(/1 error/);
    open(/Overhang/);
    expect(toPlate).toHaveBeenLastCalledWith(2);
  });

  it('says that a part is on no plate, and goes nowhere', async () => {
    render(<Page model={weighed(modelOf({ slab: box(300, 20, 280) }))} />);
    await read(/1 error/);
    open(/Too large/);
    expect(toPlate).not.toHaveBeenCalled();
    expect(region('Before you print').getByText(/is on no plate/)).toBeTruthy();
  });
});

describe('The request', () => {
  const clipboard = (writeText: (text: string) => Promise<void>) => Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

  it('is copied for one notice, or for all of them', async () => {
    const copied: string[] = [];
    clipboard(async (text) => void copied.push(text));
    render(<Page model={weighed(modelOf({ arm: arm(), lid: box(40, 4, 40, [0, 30.5, 0]) }))} />);
    await read(/1 error/);
    open(/Overhang/);
    fireEvent.click(screen.getByRole('button', { name: 'Copy this request' }));
    await screen.findByText('Copied');
    expect(copied[0]).toMatch(/1\. Overhang \(error\), part `arm`/);
    expect(copied[0]).not.toContain('2. ');
    fireEvent.click(screen.getByRole('button', { name: 'Copy all 2 as one request' }));
    await waitFor(() => expect(copied).toHaveLength(2));
    expect(copied[1]).toMatch(/2\. Fit not checked/);
  });

  it('can still be copied by hand where the browser refuses', async () => {
    clipboard(async () => { throw new DOMException('Blocked', 'NotAllowedError'); });
    render(<Page model={weighed(modelOf({ arm: arm() }))} />);
    await read(/1 error/);
    open(/Overhang/);
    fireEvent.click(screen.getByRole('button', { name: 'Copy this request' }));
    const text = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: /copy it from here/i });
    expect(text.value).toMatch(/1\. Overhang \(error\), part `arm`/);
    expect(screen.queryByText('Copied')).toBeNull();
  });
});

describe('Parts that go together', () => {
  it('are all listed, also those that are right, with both numbers', async () => {
    render(<Page model={weighed(modelOf(barInRail(), { fits: [SLIDES] }))} />);
    await read(/^Nothing found/);
    const row = within(screen.getByRole('table', { name: 'Fits' })).getByRole('row').textContent;
    expect(row).toMatch(/bar \+ rail/);
    expect(row).toMatch(/0\.2 mm on each side along x/);
    expect(row).toMatch(/0\.15 to 0\.275 mm wanted, usual values/);
    expect(row).toMatch(/Good$/);
  });

  it('follow the caliper at once, with a point or a comma', async () => {
    render(<Page model={weighed(modelOf(barInRail(), { fits: [SLIDES] }))} />);
    await read(/^Nothing found/);
    expect(region('Your printer').getByText(/usual values, not measured/i)).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: /Width/ }), { target: { value: '20,2' } });
    expect(status()).toBe('1 warning');
    expect(found()[0]).toMatch(/Too tight/);
    fireEvent.change(screen.getByRole('textbox', { name: /Width/ }), { target: { value: '20.00' } });
    fireEvent.change(screen.getByRole('textbox', { name: /Hole/ }), { target: { value: '9.8' } });
    expect(status()).toMatch(/^Nothing found/);
    expect(screen.getByRole('table', { name: 'Fits' }).textContent).toMatch(/wanted, usual values and what you measured/);
    expect(region('Your printer').getByText(/: measured\./)).toBeTruthy();
  });

  it('say that the coupon is not for a gap along the height, and do not claim that it was', async () => {
    const fits = () => screen.getByRole('table', { name: 'Fits' }).textContent;
    const { bar, rail } = barInRail() as { bar: BufferGeometry; rail: BufferGeometry };
    const onEnd = (mesh: BufferGeometry) => ({ mesh, print: { down: [-1, 0, 0] as [number, number, number] } });
    render(<Page model={weighed(modelOf({ bar: onEnd(bar), rail: onEnd(rail) }, { fits: [SLIDES] }))} />);
    await read(/./);
    await waitFor(() => expect(fits()).toMatch(/Good$/), { timeout: 4000 });
    fireEvent.change(screen.getByRole('textbox', { name: /Width/ }), { target: { value: '20.3' } });
    fireEvent.change(screen.getByRole('textbox', { name: /Hole/ }), { target: { value: '9.8' } });
    expect(fits()).toMatch(/0\.15 to 0\.275 mm wanted, usual values/);
    expect(fits()).not.toMatch(/what you measured/);
    expect(fits()).toMatch(/steps of one layer \(0\.2 mm\), and the coupon says nothing of it\..*Good$/);
  });

  it('have their reason when they were not checked', async () => {
    const { bar, rail } = barInRail() as { bar: BufferGeometry; rail: BufferGeometry };
    render(<Page model={modelOf({ bar: { mesh: without(bar, 2), bought: true }, rail }, { fits: [SLIDES], grams: 10 })} />);
    await read(/1 not checked/);
    expect(screen.getByRole('table', { name: 'Fits' }).textContent).toMatch(/slide · not measured: the mesh of “bar” is not closed *Not checked$/);
    cleanup();
    // Two faces, and one of them bought: 0.19 mm apart, for a printer that is off by more than usual.
    window.localStorage.setItem('workshop-printers', JSON.stringify({ 'bambu-a1 PLA': { outsideMm: 20.3, holeMm: 9.8 } }));
    render(<Page model={weighed(modelOf({ bar: box(16, 16, 16), rail: { mesh: box(16, 16, 16, [16.19, 0, 0]), bought: true } }, { fits: [SLIDES] }))} />);
    await read('1 not checked');
    expect(screen.getByRole('table', { name: 'Fits' }).textContent).toMatch(/slide · 0\.19 mm apart along x: their shapes do not say which of the two goes around the other *Not checked$/);
  });

  it('do not follow what cannot be, and say why', async () => {
    render(<Page model={weighed(modelOf(barInRail(), { fits: [SLIDES] }))} />);
    await read(/^Nothing found/);
    const width = screen.getByRole('textbox', { name: /Width/ });
    fireEvent.change(width, { target: { value: '9.8' } });
    fireEvent.blur(width);
    expect(region('Your printer').getByRole('alert').textContent).toMatch(/must be 19 to 21 mm/);
    expect(screen.getByRole('table', { name: 'Fits' }).textContent).toMatch(/wanted, usual values *Good/);
  });

  it('keep what was measured for that printer and that plastic only', async () => {
    const model = weighed(modelOf(barInRail(), { fits: [SLIDES] }));
    const width = () => screen.getByRole<HTMLInputElement>('textbox', { name: /Width/ }).value;
    const { rerender, unmount } = render(<Page model={model} />);
    await read(/^Nothing found/);
    fireEvent.change(screen.getByRole('textbox', { name: /Width/ }), { target: { value: '20.2' } });
    rerender(<Page model={model} printer="prusa-mk4" />);
    await read(/^Nothing found/);
    expect(width()).toBe('');
    rerender(<Page model={model} />);
    await read('1 warning');
    expect(width()).toBe('20.2');
    // The next time, and in another plastic.
    unmount();
    const again = render(<Page model={model} />);
    await read('1 warning');
    again.unmount();
    render(<Page model={weighed(modelOf(barInRail(), { fits: [SLIDES], filament: 'PETG' }))} />);
    await read(/^Nothing found/);
    expect(width()).toBe('');
  });

  it('take nothing out of a storage that someone else wrote in, or that is blocked', async () => {
    window.localStorage.setItem('workshop-printers', JSON.stringify({ 'bambu-a1 PLA': { outsideMm: 'wide', holeMm: 1e9 } }));
    const model = weighed(modelOf(barInRail(), { fits: [SLIDES] }));
    const { unmount } = render(<Page model={model} />);
    await read(/^Nothing found/);
    expect(screen.getByRole('table', { name: 'Fits' }).textContent).toMatch(/wanted, usual values *Good/);
    unmount();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError'); });
    render(<Page model={model} />);
    await read(/^Nothing found/);
    fireEvent.change(screen.getByRole('textbox', { name: /Width/ }), { target: { value: '20.2' } });
    expect(status()).toBe('1 warning');
  });

  it('come with a coupon to print and measure', async () => {
    render(<Page model={weighed(modelOf(barInRail(), { fits: [SLIDES] }))} />);
    fireEvent.click(screen.getByRole('button', { name: 'Download coupon' }));
    expect(files.map(({ name }) => name)).toEqual(['workshop-coupon.stl']);
    expect((files[0]!.file.size - 84) % 50).toBe(0);
  });
});

describe('A test piece', () => {
  const says = () => region('Test piece');

  it('is cut around the place that is touched, as large as one likes', async () => {
    render(<Page model={weighed(modelOf({ bracket: box(100, 60, 20) }))} />);
    expect(says().queryByRole('button', { name: /Download/ })).toBeNull();
    act(() => last.scene.onPick!('bracket', [95, 10, 10]));
    expect(last.scene.cube).toEqual({ partIds: ['bracket'], atMm: [95, 10, 10], sizeMm: 30 });
    // 15 mm to the left, up to the end at 100; 25 mm high from the foot; all of its 20 mm.
    await says().findByText(/^20 × 20 × 25 mm, [\d.]+ to [\d.]+ g by its mesh\.$/);
    fireEvent.click(says().getByRole('button', { name: 'Download test piece' }));
    expect(files.map(({ name }) => name)).toEqual(['model-bracket-test-piece.stl']);
    fireEvent.change(says().getByRole('slider', { name: /Size/ }), { target: { value: '20' } });
    expect(says().queryByRole('button', { name: /Download/ })).toBeNull();
    await says().findByText(/^15 × 20 × 20 mm/);
    fireEvent.click(says().getByRole('button', { name: 'Clear' }));
    expect(last.scene.cube).toBeNull();
  });

  it('is cut out of both parts of a fit', async () => {
    render(<Page model={weighed(modelOf(barInRail(), { fits: [SLIDES] }))} />);
    await read(/^Nothing found/);
    fireEvent.click(says().getByRole('button', { name: 'bar + rail' }));
    expect(last.scene.cube!.partIds).toEqual(['bar', 'rail']);
    fireEvent.click(await says().findByRole('button', { name: 'Download 2 test pieces' }));
    expect(files.map(({ name }) => name)).toEqual(['model-bar-test-piece.stl', 'model-rail-test-piece.stl']);
  });

  it('is not cut out of what is bought', async () => {
    const { bar, rail } = barInRail() as { bar: BufferGeometry; rail: BufferGeometry };
    render(<Page model={weighed(modelOf({ bar: { mesh: bar, bought: true }, rail }, { fits: [SLIDES] }))} />);
    await read(/^Nothing found/);
    fireEvent.click(says().getByRole('button', { name: 'bar + rail' }));
    expect(says().getByText(/^A cube out of “rail”, around x /)).toBeTruthy();
    fireEvent.click(await says().findByRole('button', { name: 'Download test piece' }));
    expect(files.map(({ name }) => name)).toEqual(['model-rail-test-piece.stl']);
  });

  it('is cut where a notice is', async () => {
    render(<Page model={weighed(modelOf({ arm: arm() }))} />);
    await read(/1 error/);
    open(/Overhang/);
    fireEvent.click(region('Before you print').getByRole('button', { name: 'Test piece here' }));
    expect(last.scene.cube!.partIds).toEqual(['arm']);
    expect(last.scene.shown).not.toBeNull();
  });

  it('is refused with its reason when the mesh is open', async () => {
    render(<Page model={modelOf({ block: without(box(40, 40, 40), 2) })} />);
    act(() => last.scene.onPick!('block', [0, 20, 20]));
    await says().findByText(/not closed, so no closed piece can be cut out of it/);
    expect(says().queryByRole('button', { name: /Download/ })).toBeNull();
  });
});
