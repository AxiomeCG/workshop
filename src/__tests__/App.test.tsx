/// <reference types="node" />
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { DEMOS } from '../demos';
import { fallbackNightstand } from '../demos/fallbackNightstand';
import { parseManifest } from '../model/assemblySchema';
import { scheduleStage } from '../model/buildTimeline';
import * as assemblies from '../model/loadAssembly';
import * as room from '../model/usdzExport';
import { LASER_S } from '../model/laserCutting';
import { LAYERS_S } from '../model/printing';
import { FakeSocket, openDrawings, useFakeEngine } from '../cad/__tests__/fakeEngine';
import type { SceneView, WorkbenchProps } from '../scene/Workbench';

const scene = vi.hoisted(() => ({ props: null as unknown as WorkbenchProps }));
/** What the 3D view was last asked to show. */
const shownView = <K extends SceneView['kind']>(kind: K) => {
  const { view } = scene.props;
  expect(view.kind).toBe(kind);
  return view as Extract<SceneView, { kind: K }>;
};

// jsdom has no WebGL: the 3D view is checked in a real browser.
vi.mock('../scene/Workbench', () => ({
  Workbench: (props: WorkbenchProps) => {
    scene.props = props;
    return <div data-testid="scene" data-theme={props.theme} />;
  },
}));

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const openTab = (name: string) => fireEvent.click(within(screen.getByRole('navigation')).getByText(name));

async function renderApp() {
  render(<App />);
  await screen.findByText('Fit the legs');
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('Not found', { status: 404 })));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe('Theme', () => {
  const toggle = () => screen.getByRole('button', { name: 'Dark theme' });
  const shown = () => [
    toggle().getAttribute('aria-pressed'),
    document.documentElement.dataset.theme,
    screen.getByTestId('scene').dataset.theme,
  ];

  it('starts light, and turns the page and the 3D view dark and back', async () => {
    await renderApp();
    expect(shown()).toEqual(['false', 'light', 'light']);
    fireEvent.click(toggle());
    expect(shown()).toEqual(['true', 'dark', 'dark']);
    expect(window.localStorage.getItem('workshop-theme')).toBe('dark');
    fireEvent.click(toggle());
    expect(shown()).toEqual(['false', 'light', 'light']);
    expect(window.localStorage.getItem('workshop-theme')).toBe('light');
  });

  it('starts with the theme index.html found in the storage', async () => {
    document.documentElement.dataset.theme = 'dark';
    await renderApp();
    expect(shown()).toEqual(['true', 'dark', 'dark']);
  });

  it('still changes where the storage is blocked, as in some frames', async () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    await renderApp();
    fireEvent.click(toggle());
    expect(shown()).toEqual(['true', 'dark', 'dark']);
    blocked.mockRestore();
  });
});

/** Another project from the header. */
const openProject = async (id: string, heading: string) => {
  fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), { target: { value: id } });
  await screen.findByRole('heading', { name: heading });
};

describe('The projects', () => {
  const picker = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Project' });

  it('are five, in the header, and the nightstand is the first', async () => {
    await renderApp();
    expect([...picker().options].map(({ text }) => text)).toEqual(['Scandinavian Nightstand', 'Wall Cabinet', 'Workshop Stool', 'Crystal Holder (FDM)', 'Laser Hinged Box']);
    expect(picker().value).toBe('nightstand');
    expect(document.querySelector('.demo-name')!.textContent).toBe('Scandinavian Nightstand');
  });

  it('open the stool: its steps, its boards and its two tests', async () => {
    await renderApp();
    await openProject('stool', 'Join the left frame');
    expect(picker().value).toBe('stool');
    expect(document.querySelector('.demo-name')!.textContent).toBe('Workshop Stool');
    expect(scene.props.assembly.manifest.id).toBe('workshop-stool');
    click('Prep & Cuts');
    expect(screen.getByTestId('buy').textContent).toBe('Buy at Leroy Merlin: 1 × 24 mm birch panel, 2 × 2 m oak batten + hardware.');
    openTab('Try it');
    expect(['Sit test (75 kg)', 'Side lean bump'].map((name) => screen.getByRole('button', { name }).getAttribute('aria-pressed'))).toEqual(['true', 'false']);
  });

  it('come back to the nightstand from a clean state', async () => {
    await renderApp();
    await openProject('crystal-holder', 'Place it on the plate');
    openTab('Inspect');
    fireEvent.change(picker(), { target: { value: 'nightstand' } });
    await screen.findByText('Fit the legs');
    expect(shownView('build').stage!.index).toBe(4);
  });

  it('keep the last one that was picked, when an earlier one takes longer to load', async () => {
    await renderApp();
    let arrive = (_: assemblies.Assembly) => {};
    const slow = vi.spyOn(DEMOS[0]!, 'load').mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    fireEvent.change(picker(), { target: { value: 'nightstand' } });
    await openProject('stool', 'Join the left frame');
    await act(async () => arrive(assemblies.builtInAssembly()));
    slow.mockRestore();
    expect(scene.props.assembly.manifest.id).toBe('workshop-stool');
  });
});

describe('What is printed', () => {
  const bar = () => within(screen.getByRole('region', { name: 'Build timeline' }));
  const stage = () => shownView('build').stage!;
  const open = async () => {
    await renderApp();
    await openProject('crystal-holder', 'Place it on the plate');
  };

  it('has a plate and layers in place of boards and saws', async () => {
    await open();
    expect(bar().getAllByRole('button', { name: /^0\d/ }).map(({ textContent }) => textContent)).toEqual(['01 Print bed', '02 Print layers', '03 Assemble']);
    expect(screen.queryByRole('button', { name: 'Prep & Cuts' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Store' })).toBeNull();
    expect(stage()).toMatchObject({ index: 0, print: { printer: 'bambu-a1' } });
  });

  it('changes the plate with the printer', async () => {
    await open();
    expect(screen.getByTestId('active-tool').textContent).toBe('Bambu A1 / P1 / X1 · 256 × 256 mm');
    click('Prusa MK4');
    expect(stage().print!.printer).toBe('prusa-mk4');
    expect(screen.getByTestId('active-tool').textContent).toBe('Prusa MK4 · 250 × 210 mm');
  });

  it('reads the layers from the 3D view, and goes to the one that is picked', async () => {
    await open();
    fireEvent.click(bar().getByRole('button', { name: /Print layers/ }));
    act(() => stage().print!.onLayer(142));
    expect(screen.getByTestId('active-tool').textContent).toBe('Layer 142 / 490 · 18 g PLA · 52 min · 0 supports');
    const slider = screen.getByRole<HTMLInputElement>('slider', { name: 'Layer' });
    expect([slider.value, slider.max]).toEqual(['142', '490']);
    fireEvent.change(slider, { target: { value: '245' } });
    expect(stage().heldS).toBeCloseTo(LAYERS_S / 2);
    expect(screen.getByTestId('active-tool').textContent).toContain('Layer 245 / 490');
  });

  it('gives the STL of the case, and not of the tube', async () => {
    const files: Blob[] = [];
    const names: string[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (file: Blob) => (files.push(file), 'blob:stl'), revokeObjectURL() {} }));
    const press = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    await open();
    for (const phase of [/Print bed/, /Print layers/, /Assemble/]) {
      fireEvent.click(bar().getByRole('button', { name: phase }));
      click('Download STL');
    }
    press.mockRestore();
    expect(names).toEqual(Array(3).fill('crystal-holder-case.stl'));
    const triangles = scene.props.assembly.geometries.get('case')!.getAttribute('position').count / 3;
    expect(files[0]!.size).toBeGreaterThan(84 + 50 * 1000);
    expect(files[0]!.size).toBeLessThanOrEqual(84 + 50 * triangles);
    expect((files[0]!.size - 84) % 50).toBe(0);
  });

  it('is tried with the hand on the tube', async () => {
    await open();
    openTab('Try it');
    expect(shownView('try')).toMatchObject({ actor: { assetId: 'workshop-hand', clip: 'Pinch', followJointId: 'tube-slide' }, environment: 'grid' });
    expect(screen.getByRole<HTMLInputElement>('slider', { name: 'Tube' }).max).toBe('55');
    expect(screen.getByRole('button', { name: 'Open tube' })).toBeTruthy();
  });
});

describe('What a laser cuts', () => {
  const bar = () => within(screen.getByRole('region', { name: 'Build timeline' }));
  const stage = () => shownView('build').stage!;
  const open = async () => {
    await renderApp();
    await openProject('laser-box', 'Lay the sheet on the bed');
  };

  it('has a bed and a beam in place of boards and saws', async () => {
    await open();
    expect(bar().getAllByRole('button', { name: /^0\d/ }).map(({ textContent }) => textContent)).toEqual(['01 Laser bed', '02 Engrave & cut', '03 Assemble']);
    expect(screen.queryByRole('button', { name: 'Prep & Cuts' })).toBeNull();
    expect(screen.getByTestId('active-tool').textContent).toBe('xTool S1 · 498 × 319 mm');
    click('Glowforge');
    expect(stage().laser!.machine).toBe('glowforge');
    expect(screen.getByTestId('active-tool').textContent).toBe('Glowforge · 498 × 319 mm');
  });

  it('reads the progress from the 3D view, and goes where the slider is put', async () => {
    await open();
    fireEvent.click(bar().getByRole('button', { name: /Engrave & cut/ }));
    act(() => stage().laser!.onProgress(0.3));
    expect(screen.getByRole<HTMLInputElement>('slider', { name: 'Engraving' }).value).toBe('30');
    fireEvent.change(screen.getByRole('slider', { name: 'Engraving' }), { target: { value: '70' } });
    expect(stage().heldS).toBeCloseTo(LASER_S * 0.7);
    expect(screen.getByRole<HTMLInputElement>('slider', { name: 'Cutting' }).value).toBe('70');
    expect(screen.getByTestId('active-tool').textContent).toMatch(/^Cutting 70 % · 100 % at 10 mm\/s · 9 min$/);
  });

  it('gives the SVG for the laser in all three phases', async () => {
    const names: string[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:svg', revokeObjectURL() {} }));
    const press = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    await open();
    for (const phase of [/Laser bed/, /Engrave & cut/, /Assemble/]) {
      fireEvent.click(bar().getByRole('button', { name: phase }));
      click('Download laser SVG');
    }
    press.mockRestore();
    expect(names).toEqual(Array(3).fill('laser-hinged-box-laser.svg'));
  });

  it('plays from the bed to the finished box', async () => {
    await open();
    vi.useFakeTimers();
    click('Play full build');
    const seen: string[] = [];
    for (let i = 0; i < 400 && screen.queryByRole('button', { name: 'Stop' }); i++) {
      const { timeline, index } = stage();
      if (seen.at(-1) !== timeline[index]!.phase) seen.push(timeline[index]!.phase);
      act(() => void vi.advanceTimersByTime(500));
    }
    expect(seen).toEqual(['laser-bed', 'laser-cut', 'assemble']);
    expect(screen.getByText('05 / 05')).toBeTruthy();
  });

  it('has a lid that opens in degrees, and a scenario that opens it to 95°', async () => {
    await open();
    openTab('Try it');
    const slider = screen.getByRole<HTMLInputElement>('slider', { name: 'Lid' });
    expect([slider.min, slider.max, slider.value]).toEqual(['0', '105', '0']);
    click('Open lid');
    expect(shownView('try').openings['lid-hinge']).toBeCloseTo((105 * Math.PI) / 180);
    fireEvent.change(slider, { target: { value: '45' } });
    expect(shownView('try').openings['lid-hinge']).toBeCloseTo(Math.PI / 4);
    expect(screen.getByText('45°')).toBeTruthy();
    vi.useFakeTimers();
    click('Open the lid');
    act(() => void vi.advanceTimersByTime(2000));
    expect(shownView('try').openings['lid-hinge']).toBeCloseTo((95 * Math.PI) / 180);
  });
});

describe('The crowd', () => {
  it('runs fifty times under the checks, and shows each run', async () => {
    await renderApp();
    openTab('Try it');
    click('Side bump');
    click('Stop');
    click('Crowd test (50×)');
    const dots = await screen.findByRole('img', { name: /of 50 runs stand/ }, { timeout: 10000 });
    expect(dots.children).toHaveLength(50);
    const fallen = dots.querySelectorAll('.fell').length;
    expect(screen.getByTestId('crowd').textContent).toMatch(new RegExp(`^${50 - fallen} / 50 standing · ${(50 - fallen) * 2} % · worst tilt \\d+\\.\\d°$`));
    // It was the crowd of that scenario only.
    click('Daily use');
    expect(screen.queryByTestId('crowd')).toBeNull();
  });
});

describe('Use your offcuts', () => {
  const card = () => screen.queryByRole('region', { name: 'Use your offcuts' });

  it('names what fits, in which offcut of which board', async () => {
    await renderApp();
    click('Prep & Cuts');
    expect(within(card()!).getAllByRole('listitem')).toHaveLength(3);
    expect(card()!.textContent).toMatch(/Oak Cable Organiser180 mm.*2 m oak batten, 1508 mm left/);
    expect(card()!.textContent).toMatch(/Set of 4 Coasters4 × 90 × 90 mm.*6 mm board, sheet 1 of 1, offcut \d+(\.\d)? × \d+(\.\d)? mm/);
    click('US');
    expect(card()!.textContent).toMatch(/offcut [\d /]+" × [\d /]+"/);
    expect(card()!.textContent).not.toMatch(/\d mm/);
  });
});

describe('Build it', () => {
  it('walks through the steps and stops at both ends', async () => {
    await renderApp();
    expect(screen.getByText('01 / 07')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Previous step' }).disabled).toBe(true);
    click('Next step');
    expect(screen.getByText('02 / 07')).toBeTruthy();
    expect(screen.getByText('Raise the sides')).toBeTruthy();
    fireEvent.change(screen.getByRole('slider', { name: 'Step' }), { target: { value: '7' } });
    expect(screen.getByText('Mount the drawer front')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Next step' }).disabled).toBe(true);
  });

  it('plays one step every 2.2 seconds and stops at the last', async () => {
    await renderApp();
    vi.useFakeTimers();
    click('Play');
    act(() => void vi.advanceTimersByTime(2100));
    expect(screen.getByText('01 / 07')).toBeTruthy();
    act(() => void vi.advanceTimersByTime(200));
    expect(screen.getByText('02 / 07')).toBeTruthy();
    for (let i = 0; i < 8; i++) act(() => void vi.advanceTimersByTime(2200));
    expect(screen.getByText('07 / 07')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  });

  it('shows the cut list with its totals', async () => {
    await renderApp();
    click('BOM');
    expect(screen.getByText('364 × 360 × 18')).toBeTruthy();
    expect(screen.getByText('€96.30')).toBeTruthy();
    expect(screen.getByText('11.6 kg')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export Cut List CSV' })).toBeTruthy();
  });
});

describe('The build timeline', () => {
  const bar = () => within(screen.getByRole('region', { name: 'Build timeline' }));
  const chapter = (name: RegExp) => fireEvent.click(bar().getByRole('button', { name }));
  const stage = () => shownView('build').stage!;

  it('plays from the boards to the finished piece, one phase after the other, and stops there', async () => {
    await renderApp();
    chapter(/Stock/);
    vi.useFakeTimers();
    click('Play full build');
    const seen: string[] = [];
    for (let i = 0; i < 400 && screen.queryByRole('button', { name: 'Stop' }); i++) {
      const { timeline, index } = stage();
      if (seen.at(-1) !== `${timeline[index]!.phase} ${index}`) seen.push(`${timeline[index]!.phase} ${index}`);
      act(() => void vi.advanceTimersByTime(500));
    }
    expect(seen).toEqual(['stock 0', 'cut 1', 'cut 2', 'prep 3', ...[4, 5, 6, 7, 8, 9, 10].map((i) => `assemble ${i}`)]);
    expect(screen.getByRole('button', { name: 'Play full build' })).toBeTruthy();
    expect(screen.getByText('07 / 07')).toBeTruthy();
    // Once more from the start.
    click('Play full build');
    expect(stage().index).toBe(0);
  });

  it('stays level with the steps of the guide', async () => {
    await renderApp();
    expect(stage().index).toBe(4);
    click('Next step');
    expect(stage().index).toBe(5);
    click('Next stage');
    expect(screen.getByText('03 / 07')).toBeTruthy();
    chapter(/Prep/);
    expect(screen.getByRole('heading', { name: 'Drill, open the handle, sand' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Next step' })).toBeNull();
  });

  it('changes the boards of the bench with the store, from the guide and from Prep & Cuts', async () => {
    await renderApp();
    chapter(/Stock/);
    expect(stage().plan.panels[0]!.stock.lengthMm).toBe(1220);
    click('US');
    expect(stage().plan.panels[0]!.stock.lengthMm).toBeCloseTo(1219.2);
    expect(stage().system).toBe('imperial');
    click('Prep & Cuts');
    click('UK');
    expect(stage().plan.panels[0]!.stock.widthMm).toBe(607);
    // The finished piece is back with the assembly.
    chapter(/Assemble/);
    expect(shownView('build').stage).toBeUndefined();
  });

  it('stays on the set-up that was picked in the list, until the stage changes', async () => {
    await renderApp();
    chapter(/Prep/);
    click('Play full build');
    fireEvent.click(screen.getAllByRole('button', { name: /Drill-driver · Ø 8 × 29 mm/ })[0]!);
    expect(stage().seek!.group).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Play full build' })).toBeTruthy();
    click('Next stage');
    expect(stage().seek).toBeNull();
  });

  it('Stop holds the 3D clock where it is, and the next click goes on from there', async () => {
    await renderApp();
    chapter(/Prep/);
    vi.useFakeTimers();
    click('Play full build');
    expect(stage().heldS).toBeNull();
    const { durationS } = scheduleStage(stage().timeline[3]!, stage().plan);
    act(() => void vi.advanceTimersByTime(4000));
    // The 3D view writes the clock; here it is not drawn.
    stage().clock.current = 4;
    click('Stop');
    expect(stage().heldS).toBe(4);
    act(() => void vi.advanceTimersByTime(durationS * 2000));
    expect(stage()).toMatchObject({ index: 3, heldS: 4 });

    click('Play full build');
    expect(stage()).toMatchObject({ index: 3, heldS: null, seek: { group: null, fromS: 4 } });
    // Only what was left of the stage.
    act(() => void vi.advanceTimersByTime((durationS - 4) * 1000 - 50));
    expect(stage().index).toBe(3);
    act(() => void vi.advanceTimersByTime(100));
    expect(stage().index).toBe(4);
  });

  it('runs again after Stop as soon as another stage, a set-up or the guide is chosen', async () => {
    await renderApp();
    const stop = () => {
      click('Play full build');
      stage().clock.current = 1;
      click('Stop');
      expect(stage().heldS).toBe(1);
    };
    stop();
    click('Next stage');
    expect(stage().heldS).toBeNull();
    stop();
    fireEvent.click(screen.getAllByRole('button', { name: /^Wood glue/ })[0]!);
    expect(stage()).toMatchObject({ heldS: null, seek: { group: 0 } });
    stop();
    click('Play');
    expect(stage().heldS).toBeNull();
  });

  it('does not start over when it was stopped in the last stage', async () => {
    await renderApp();
    fireEvent.change(screen.getByRole('slider', { name: 'Step' }), { target: { value: '7' } });
    expect(stage().index).toBe(10);
    vi.useFakeTimers();
    // From the last stage it plays the whole build: go there while it plays.
    click('Play full build');
    for (let i = 0; i < 400 && stage().index < 10; i++) act(() => void vi.advanceTimersByTime(500));
    stage().clock.current = 2;
    click('Stop');
    click('Play full build');
    expect(stage()).toMatchObject({ index: 10, seek: { group: null, fromS: 2 } });
  });

  it('writes the depth of the ½" board for the drawer sides of a store of the United States', async () => {
    await renderApp();
    chapter(/Stock/);
    click('US');
    chapter(/Prep/);
    const tools = screen.getAllByRole('button', { name: /Drawer (left|right) side: Screws/ }).map(({ textContent }) => textContent);
    expect(tools).toHaveLength(2);
    for (const tool of tools) expect(tool).toMatch(/^Drill-driver · Ø 3\/16" · Through · 11\.5 mm \/ ½" · 2 holes/);
  });

  it('is only there for the build', async () => {
    await renderApp();
    click('BOM');
    expect(screen.queryByRole('region', { name: 'Build timeline' })).toBeNull();
    openTab('Try it');
    expect(screen.queryByRole('region', { name: 'Build timeline' })).toBeNull();
  });
});

describe('Prep & Cuts', () => {
  const openCuts = async () => {
    await renderApp();
    click('Prep & Cuts');
  };
  const cutList = () => within(screen.getByRole('region', { name: 'Cut list' }));
  const board = (name: RegExp) => screen.getByRole('img', { name });

  it('comes first of the three views, and plans the boards of a French store', async () => {
    await renderApp();
    const names = ['Prep & Cuts', 'Guide', 'BOM'];
    const tabs = screen.getAllByRole('button').filter((button) => names.includes(button.textContent!));
    expect(tabs.map((button) => button.textContent)).toEqual(names);
    click('Prep & Cuts');
    expect(screen.getByRole('button', { name: 'FR' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('buy').textContent).toBe(
      'Buy at Leroy Merlin: 2 × 18 mm birch panel, 1 × 15 mm, 1 × 6 mm, 1 × 2 m oak batten + hardware.',
    );
    expect(board(/^18 mm, sheet 1 of 2/).textContent).toContain('420 × 360');
    // Two sheets of the same board are not used alike; the shopping list has both together.
    const captions = screen.getAllByText(/^\d+ % used$/).map((caption) => caption.textContent);
    expect(captions).toEqual(['58 % used', '44 % used', '16 % used', '32 % used']);
    expect(screen.getByRole('region', { name: 'Shopping list' }).textContent).toContain('51 % used by the pieces');
    expect(board(/^Oak batten 40 × 40 × 2000 mm/).textContent).toContain('Offcut 1508 mm');
    // One dashed line per cut of the saw.
    expect(board(/^Oak batten/).querySelectorAll('.cut')).toHaveLength(4);
  });

  it('writes everything in inches for a store of the United States', async () => {
    await openCuts();
    click('US');
    expect(screen.getByTestId('buy').textContent).toMatch(/^Buy at Home Depot: 2 × ¾" birch panel, 1 × ½", 1 × ¼", 1 × 48" oak square dowel/);
    expect(cutList().getByRole('button', { name: 'Top panel, 16 9/16" × 14 3/16"' })).toBeTruthy();
    // 4 × 4 3/4" + 4 × 1/8" kerf = 19 1/2" used out of 48" => 28 1/2" offcut.
    expect(board(/^Oak Square Dowel/).textContent).toContain('Offcut 28 1/2"');
    expect(screen.getByRole('region', { name: 'Shopping list' }).textContent).toMatch(/12", side mounted/);
    expect(screen.getByText(/½" boards are 1\/8" thinner than the 15 mm of the model/)).toBeTruthy();
    expect(screen.getByRole('complementary').textContent).not.toMatch(/€/);
  });

  it('shows in 3D the piece picked on a diagram, and on the diagram the part picked in 3D', async () => {
    await openCuts();
    expect(shownView('build').highlight).toBeNull();
    fireEvent.click(board(/sheet 1 of 2/).querySelector('[data-part="top-panel"]')!);
    expect(shownView('build').highlight).toEqual({ partId: 'top-panel', label: 'Top panel', size: '420 × 360 × 18 mm' });
    const row = cutList().getByRole('button', { name: /^Top panel/ });
    expect(row.getAttribute('aria-pressed')).toBe('true');

    act(() => shownView('build').onPick!('leg-br'));
    expect(row.getAttribute('aria-pressed')).toBe('false');
    expect(board(/^Oak batten/).querySelector('[data-part="leg-br"]')!.classList).toContain('picked');
    click('US');
    expect(shownView('build').highlight).toMatchObject({ partId: 'leg-br', label: 'Back right leg', size: '4 3/4"' });
    // The thickness is the one of the board to buy, not the 15 mm of the model.
    act(() => shownView('build').onPick!('drawer-back'));
    expect(shownView('build').highlight!.size).toBe('12 15/16" × 4 3/4" × ½"');

    act(() => shownView('build').onPick!(null));
    expect(shownView('build').highlight).toBeNull();
  });

  it('previews the piece under the mouse, then comes back to the picked one', async () => {
    await openCuts();
    fireEvent.click(cutList().getByRole('button', { name: /^Middle shelf/ }));
    const leg = board(/^Oak batten/).querySelector('[data-part="leg-fl"]')!;
    fireEvent.pointerEnter(leg, { pointerType: 'mouse' });
    expect(shownView('build').highlight!.partId).toBe('leg-fl');
    fireEvent.pointerLeave(leg, { pointerType: 'mouse' });
    expect(shownView('build').highlight!.partId).toBe('mid-shelf');
    click('Guide');
    expect(shownView('build').highlight).toBeNull();
  });

  it('prints the sheet, and keeps the checklist while another view is open', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    await openCuts();
    click('Print Cut Sheet');
    expect(print).toHaveBeenCalledTimes(1);
    const sanding = () => screen.getByRole<HTMLInputElement>('checkbox', { name: /^Sand/ });
    fireEvent.click(sanding());
    click('Guide');
    click('Prep & Cuts');
    expect(sanding().checked).toBe(true);
    for (const task of [/Ø 32 mm hole saw/, /1\.5 mm/, /Ø 8/, /120.*240/]) {
      expect(screen.getByRole('checkbox', { name: task })).toBeTruthy();
    }
  });
});

describe('One board less', () => {
  const card = () => screen.queryByRole('region', { name: 'Save on boards' });
  const preview = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Preview optimized' });
  const open = async () => {
    await renderApp();
    click('Prep & Cuts');
  };

  it('says what the store lets you save, in its own money', async () => {
    await open();
    expect(card()!.textContent).toContain('Save 1 sheet−€50');
    expect(card()!.textContent).toContain('Cut the drawer left side, drawer right side and drawer back from the 18 mm boards you already buy.');
    expect(card()!.textContent).toContain('3 mm thicker');
    for (const [store, saved] of [['US', '−$40'], ['UK', '−£32'], ['DE / CH', '−€34']] as const) {
      click(store);
      expect(card()!.textContent).toContain(saved);
    }
  });

  it('plans again with it: the drawings, the shopping list, the price and the boards in 3D', async () => {
    await open();
    expect(screen.getByRole('region', { name: 'Shopping list' }).textContent).toContain('about €221');
    fireEvent.click(preview());
    expect(screen.getByTestId('buy').textContent).toBe('Buy at Leroy Merlin: 2 × 18 mm birch panel, 1 × 6 mm, 1 × 2 m oak batten + hardware.');
    expect(screen.getByRole('region', { name: 'Shopping list' }).textContent).toContain('about €171');
    expect(screen.queryByRole('img', { name: /^15 mm/ })).toBeNull();
    const boards = screen.getAllByRole('img', { name: /^18 mm, sheet/ });
    expect(boards.some((board) => board.querySelector('[data-part="drawer-back"]'))).toBe(true);
    act(() => shownView('build').onPick!('drawer-back'));
    expect(shownView('build').highlight!.size).toBe('323 × 120 × 18 mm');
    fireEvent.click(within(screen.getByRole('region', { name: 'Build timeline' })).getByRole('button', { name: /Stock/ }));
    expect(shownView('build').stage!.plan.panels.map(({ sheetsNeeded }) => sheetsNeeded)).toEqual([2, 1]);

    fireEvent.click(preview());
    expect(screen.getByRole('region', { name: 'Shopping list' }).textContent).toContain('about €221');
    expect(screen.getAllByRole('img', { name: /^15 mm/ })).toHaveLength(1);
  });

  it('writes the shorter pieces on the drawing, in the cut list and next to the choice', async () => {
    await open();
    const list = () => screen.getByRole('region', { name: 'Cut list' });
    const drawn = (id: string) => [...document.querySelectorAll(`svg [data-part="${id}"]`)].map((piece) => piece.textContent).join();
    expect(within(list()).getByRole('button', { name: 'Drawer back, 329 × 120 mm' })).toBeTruthy();
    expect(card()!.textContent).toContain('Drawer back: 329 → 323 mm');
    expect(card()!.textContent).toContain('Drawer bottom: 329 → 323 mm');
    fireEvent.click(preview());
    expect(within(list()).getByRole('button', { name: 'Drawer back, 323 × 120 mm' }).textContent).toContain('was 329 × 120 mm');
    expect(within(list()).getByRole('button', { name: 'Drawer bottom, 323 × 295 mm' }).textContent).toContain('was 329 × 295 mm');
    // A side only gets thicker: its cut is the same.
    expect(within(list()).getByRole('button', { name: 'Drawer left side, 310 × 130 mm' }).textContent).not.toContain('was');
    expect(drawn('drawer-back')).toContain('323 × 120');
    expect(drawn('drawer-bottom')).toContain('323 × 295');
    expect(document.querySelector('.plans')!.textContent).not.toContain('329');
    fireEvent.click(preview());
    expect(list().textContent).not.toContain('323');
  });

  it('drills right through the thicker sides of the drawer', async () => {
    await open();
    fireEvent.click(preview());
    fireEvent.click(within(screen.getByRole('region', { name: 'Build timeline' })).getByRole('button', { name: /Prep/ }));
    click('Guide');
    const tools = screen.getAllByRole('button', { name: /Drawer (left|right) side: Screws/ }).map(({ textContent }) => textContent);
    expect(tools).toHaveLength(2);
    for (const tool of tools) expect(tool).toMatch(/^Drill-driver · Ø 4 mm · Through · 18 mm · 2 holes/);
  });
});

describe('Reset view', () => {
  it('is only there while the camera is away from the default view', async () => {
    await renderApp();
    const button = () => screen.queryByRole('button', { name: 'Reset view' });
    expect(button()).toBeNull();
    act(() => scene.props.onCameraMoved(true));
    const before = scene.props.viewResetKey;
    fireEvent.click(button()!);
    expect(scene.props.viewResetKey).toBe(before + 1);
    expect(button()).toBeNull();
  });
});

describe('The Try it dock', () => {
  const openTry = async () => {
    await renderApp();
    openTab('Try it');
  };
  const drawer = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Drawer slide' }).value;
  const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');

  it('Use it opens the drawer, drops the load, closes the drawer and gives the hand back', async () => {
    await openTry();
    vi.useFakeTimers();
    click('Use it');
    act(() => void vi.advanceTimersByTime(50));
    expect([drawer(), shownView('try').loadKg]).toEqual(['240', 0]);
    expect(screen.queryByRole('button', { name: 'Use it' })).toBeNull();
    act(() => void vi.advanceTimersByTime(1500));
    expect([drawer(), shownView('try').loadKg]).toEqual(['240', 30]);
    act(() => void vi.advanceTimersByTime(1200));
    expect([drawer(), shownView('try').loadKg]).toEqual(['0', 30]);
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.getByRole('button', { name: 'Use it' })).toBeTruthy();
  });

  it('Stop, or a hand on a control, ends the demo where it is', async () => {
    await openTry();
    vi.useFakeTimers();
    click('Use it');
    act(() => void vi.advanceTimersByTime(100));
    click('Stop');
    act(() => void vi.advanceTimersByTime(5000));
    expect([drawer(), shownView('try').loadKg]).toEqual(['240', 0]);
    click('Use it');
    act(() => void vi.advanceTimersByTime(100));
    act(() => shownView('try').onToggleJoint('drawer-slide'));
    act(() => void vi.advanceTimersByTime(5000));
    expect([drawer(), shownView('try').loadKg]).toEqual(['0', 0]);
  });

  it('Use it works with the top, even when the shelf was chosen and the drawer taken out', async () => {
    await openTry();
    click('Middle shelf');
    vi.useFakeTimers();
    click('Use it');
    act(() => void vi.advanceTimersByTime(50));
    expect(shownView('try').zone!.id).toBe('top-load');
    expect(drawer()).toBe('240');
  });

  it('Shake sends a double pulse, and Restart puts everything back', async () => {
    await openTry();
    click('Shake');
    expect(shownView('try').push).toMatchObject({ direction: 'shake' });
    click('Open drawer');
    click('30 kg');
    const before = shownView('try').resetKey;
    click('Restart');
    expect(shownView('try')).toMatchObject({ loadKg: 0, heatmap: false, openings: {}, resetKey: before + 1 });
  });

  it('switches the room, the sound and the pins', async () => {
    // jsdom has no Web Audio: Sound stays false without it, and toggles true when AudioContext exists.
    await openTry();
    expect(['Room', 'Sound', 'Pins'].map(pressed)).toEqual(['false', 'false', 'true']);
    expect(shownView('try')).toMatchObject({ room: false, pins: true });
    click('Room');
    click('Pins');
    click('Sound');
    expect(['Room', 'Sound', 'Pins'].map(pressed)).toEqual(['true', 'false', 'false']);
    expect(shownView('try')).toMatchObject({ room: true, pins: false });
  });

  it('answers the pins of the 3D view', async () => {
    await openTry();
    act(() => shownView('try').onToggleLoad());
    expect(shownView('try')).toMatchObject({ loadKg: 30, heatmap: true });
    act(() => shownView('try').onToggleLoad());
    expect(shownView('try')).toMatchObject({ loadKg: 0, heatmap: false });
    act(() => shownView('try').onPushFromSide());
    expect(shownView('try').push).toMatchObject({ direction: 'side' });
  });
});

describe('The scenarios of the manifest', () => {
  const openTry = async () => {
    await renderApp();
    openTab('Try it');
  };
  const view = () => shownView('try');
  const after = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it('puts the first one on stage, with its actor, and does not play it yet', async () => {
    await openTry();
    expect(['Daily use', 'Side bump', 'Human scale'].map((name) => screen.getByRole('button', { name }).getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    expect(view()).toMatchObject({ actor: { assetId: 'workshop-hand', followJointId: 'drawer-slide' }, loadKg: 0, openings: {}, pins: true, environment: 'grid' });
    expect(screen.getByRole('button', { name: 'Use it' })).toBeTruthy();
  });

  it('plays the actions at their time: the hand opens, loads and closes', async () => {
    await openTry();
    vi.useFakeTimers();
    const before = view().resetKey;
    click('Daily use');
    after(10);
    expect(view()).toMatchObject({ clip: 'Open', resetKey: before + 1, pins: false });
    after(800);
    expect(view().clip).toBe('Grasp');
    after(500);
    expect(view().openings).toEqual({ 'drawer-slide': 0.24 });
    after(1200);
    expect(view()).toMatchObject({ loadKg: 15, zone: { id: 'top-load' } });
    after(1800);
    expect(view().openings).toEqual({ 'drawer-slide': 0 });
    after(3000);
    expect(view().pins).toBe(true);
    expect(screen.getByRole('button', { name: 'Use it' })).toBeTruthy();
    // Once more, from the start.
    click('Daily use');
    expect(view()).toMatchObject({ loadKg: 0, openings: {}, resetKey: before + 2 });
  });

  it('leaves the drawer in until the shelf under it is loaded, as the checks do', async () => {
    const built = assemblies.builtInAssembly();
    const { tryIt } = built.manifest;
    const shelf = { ...tryIt!.scenarios[1]!, id: 'shelf', name: 'Shelf', actions: [
      { atS: 0.2, kind: 'open-joint' as const, jointId: 'drawer-slide' }, { atS: 2, kind: 'set-load' as const, loadKg: 30, zoneId: 'shelf-load' },
    ] };
    const parts = vi.spyOn(assemblies, 'loadDefaultAssembly').mockResolvedValue({ ...built, manifest: { ...built.manifest, tryIt: { ...tryIt!, scenarios: [...tryIt!.scenarios, shelf] } } });
    await openTry();
    vi.useFakeTimers();
    click('Shelf');
    after(1000);
    expect(view()).toMatchObject({ openings: { 'drawer-slide': 0.24 }, loadKg: 0 });
    expect(view().removed.size).toBe(0);
    after(1200);
    expect(view()).toMatchObject({ loadKg: 30, zone: { id: 'shelf-load' } });
    expect(view().removed.has('drawer-front')).toBe(true);
    parts.mockRestore();
  });

  it('pushes as hard as the manifest says, and Stop ends it before that', async () => {
    await openTry();
    vi.useFakeTimers();
    click('Side bump');
    after(1000);
    expect(view()).toMatchObject({ loadKg: 30, actor: { assetId: 'workshop-dummy' }, push: null });
    click('Stop');
    after(5000);
    expect(view().push).toBeNull();
    click('Side bump');
    after(2200);
    expect(view().push).toMatchObject({ direction: 'side', multiplier: 4 });
  });

  it('hides the actor and brings it back', async () => {
    await openTry();
    click('Actor');
    expect(view().actor).toBeNull();
    click('Human scale');
    expect(view().actor).toBeNull();
    click('Actor');
    expect(view().actor).toMatchObject({ assetId: 'workshop-dummy', clip: 'Idle' });
  });

  it('runs the checks in Box3D and shows what was measured', async () => {
    await openTry();
    expect(screen.queryByRole('table', { name: 'Results' })).toBeNull();
    click('Run checks');
    const table = await screen.findByRole('table', { name: 'Results' }, { timeout: 10000 });
    expect(within(table).getAllByText('PASS')).toHaveLength(3);
    expect(within(table).getByRole('row', { name: /Strength of the top 52\.3× ≥ 5×/ })).toBeTruthy();
    expect(within(table).getByRole('row', { name: /Tilt after the shove [2-9]\.\d° ≤ 12°/ })).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Design checks' }).textContent).toBe('Design checks 3/3PASS');
  });

  it('is not there for a model without scenarios', async () => {
    const { tryIt: _, ...manifest } = fallbackNightstand.manifest;
    const parts = vi.spyOn(assemblies, 'loadDefaultAssembly').mockResolvedValue({ ...assemblies.builtInAssembly(), manifest });
    await openTry();
    for (const name of ['Run checks', 'Actor', 'Daily use']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(view().actor).toBeNull();
    parts.mockRestore();
  });
});

describe('Try it', () => {
  it('turns the heatmap on with a load and shows the beam numbers', async () => {
    await renderApp();
    openTab('Try it');
    const heatmap = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Stress Heatmap' });
    expect(heatmap.checked).toBe(false);
    click('30 kg');
    expect(heatmap.checked).toBe(true);
    const hud = screen.getByRole('status', { name: 'Load result' });
    expect(hud.textContent).toMatch(/Deflection 0\.21 mm · 1\.5 MPa · 26\.\d× SAFE/);
    expect(screen.getByText(/^STANDING · Tilt 0\.0°$/)).toBeTruthy();
    expect(within(hud).getByText('Red = peak, not failure')).toBeTruthy();
    expect(hud.textContent).toMatch(/Point load at midspan, simple supports/);
    expect(hud.textContent).not.toMatch(/worst case/i);
    fireEvent.click(heatmap);
    expect(within(hud).queryByText('Red = peak, not failure')).toBeNull();
  });

  it('opens the drawer in millimeters, and takes it out to load the shelf', async () => {
    await renderApp();
    openTab('Try it');
    const drawer = screen.getByRole<HTMLInputElement>('slider', { name: 'Drawer slide' });
    expect(drawer.max).toBe('240');
    click('Open drawer');
    expect(drawer.value).toBe('240');
    click('Middle shelf');
    expect(drawer.disabled).toBe(true);
    expect(screen.getByText(/taken out/i)).toBeTruthy();
  });
});

describe('Inspect', () => {
  it('shows the sheet of the part picked in the list', async () => {
    await renderApp();
    openTab('Inspect');
    click('Middle shelf');
    const sheet = screen.getByRole('region', { name: 'Part details' });
    for (const text of ['384 × 342 × 18 mm', '2363.9 cm³', '1.61 kg', 'Birch plywood 18 mm', '9500 MPa', '38 MPa']) {
      expect(within(sheet).getByText(text)).toBeTruthy();
    }
  });

  it('closes the sheet in browsers where scrollIntoView returns a promise', async () => {
    const scrollIntoView = vi.fn(() => Promise.resolve());
    Object.assign(HTMLElement.prototype, { scrollIntoView });
    try {
      await renderApp();
      openTab('Inspect');
      click('Middle shelf');
      expect(scrollIntoView).toHaveBeenCalled();
      click('Close part details');
      expect(screen.queryByRole('region', { name: 'Part details' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Connect ClassCAD' })).toBeTruthy();
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    }
  });

  it('only offers the section slider when an axis is on', async () => {
    await renderApp();
    openTab('Inspect');
    expect(screen.queryByRole('slider', { name: 'Section position' })).toBeNull();
    click('X');
    expect(screen.getByRole('slider', { name: 'Section position' })).toBeTruthy();
  });
});

describe('Connect ClassCAD', () => {
  it('says what is wrong with a bad link, without trying to connect', async () => {
    await renderApp();
    click('Connect ClassCAD');
    fireEvent.change(screen.getByLabelText('Invite link or WebSocket URL'), { target: { value: 'hello' } });
    click('Connect');
    expect((await screen.findByRole('alert')).textContent).toMatch(/not an invite link/i);
  });

  it('opens with the invite of the page address, and waits for the user', async () => {
    window.history.replaceState(null, '', '/?invite=tok');
    await renderApp();
    const field = screen.getByLabelText<HTMLInputElement>('Invite link or WebSocket URL');
    expect(field.value).toContain('?invite=tok');
    expect(screen.getByText('Not connected')).toBeTruthy();
  });

  const connectTo = (url: string) => {
    click('Connect ClassCAD');
    fireEvent.change(screen.getByLabelText('Invite link or WebSocket URL'), { target: { value: url } });
    click('Connect');
  };

  it('gives up a slow connection when the dialog is closed, and keeps the next one', async () => {
    useFakeEngine();
    await renderApp();
    connectTo('ws://silent');
    await vi.waitFor(() => expect(FakeSocket.to('silent').isOpen).toBe(true));
    click('Close dialog');
    await vi.waitFor(() => expect(FakeSocket.to('silent').isOpen).toBe(false));
    expect(openDrawings()).toEqual([]);

    connectTo('ws://engine');
    expect(await screen.findByText('Connected')).toBeTruthy();
    expect(openDrawings()).toHaveLength(1);
  });

  it('says when the session is lost, and lets the user connect again', async () => {
    useFakeEngine();
    await renderApp();
    connectTo('ws://engine');
    await screen.findByText('Connected');
    act(() => FakeSocket.to('engine').drop());
    expect((await screen.findByRole('alert')).textContent).toBe('The ClassCAD session was closed.');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Connect' }).disabled).toBe(false);
    await vi.waitFor(() => expect(openDrawings()).toEqual([]));
  });

  it('closes the session when the app goes away', async () => {
    useFakeEngine();
    await renderApp();
    connectTo('ws://engine');
    await screen.findByText('Connected');
    cleanup();
    await vi.waitFor(() => expect(openDrawings()).toEqual([]));
    expect(FakeSocket.to('engine').isOpen).toBe(false);
  });
});

describe('The joinery tiers', () => {
  const tiers = () => within(screen.getByRole('group', { name: 'Joinery tier' }));
  const pick = (name: RegExp) => fireEvent.click(tiers().getByRole('button', { name }));
  const kinds = () => new Set(scene.props.assembly.manifest.hardware!.map(({ kind }) => kind));

  it('are four on top of Build it, and start with the one the model is drawn with', async () => {
    await renderApp();
    expect(tiers().getAllByRole('button').map((one) => [one.getAttribute('aria-label'), one.getAttribute('aria-pressed')])).toEqual([
      ['01 Easy · Screws & Brackets', 'false'],
      ['02 Flat-pack · Minifix 180°', 'false'],
      ['03 Joiner · Dowels & Glue', 'true'],
      ['04 Japanese · Wood-only', 'false'],
    ]);
  });

  it('change the 3D view, the tools, the facts and the shopping list at once', async () => {
    await renderApp();
    pick(/Minifix/);
    expect(kinds().has('cam-lock-15')).toBe(true);
    const { stage } = shownView('build');
    expect(stage!.timeline.flatMap(({ operations }) => operations).some(({ toolId }) => toolId === 'screwdriver')).toBe(true);
    const sheet = screen.getByRole('region', { name: 'Joinery tier' });
    expect(sheet.textContent).toContain('100 % demountable');
    pick(/Japanese/);
    expect([...kinds()].sort()).toEqual(['drawbore-peg', 'wood-wedge-key']);
    expect(sheet.textContent).toContain('No metal');
    click('BOM');
    expect(screen.getByText('Wedge keys')).toBeTruthy();
    expect(screen.queryByText(/glue/i)).toBeNull();
    pick(/Joiner/);
    expect(screen.getAllByText(/glue/i).length).toBeGreaterThan(1);
  });

  it('keep the stage on screen, from its start', async () => {
    await renderApp();
    click('Next step');
    const { index } = shownView('build').stage!;
    pick(/Easy/);
    expect(shownView('build').stage).toMatchObject({ index, heldS: null, seek: null });
  });

  it('are not there for what a laser cuts', async () => {
    await renderApp();
    fireEvent.change(screen.getByRole('combobox', { name: 'Project' }), { target: { value: 'laser-box' } });
    await screen.findByRole('option', { name: 'Laser Hinged Box', selected: true });
    expect(screen.queryByRole('group', { name: 'Joinery tier' })).toBeNull();
  });
});

describe('By hand', () => {
  it('a joint goes where it is dragged, and the panel follows', async () => {
    await renderApp();
    openTab('Try it');
    act(() => shownView('try').onDragJoint!('drawer-slide', 0.12));
    expect(shownView('try').openings).toEqual({ 'drawer-slide': 0.12 });
    expect(screen.getByRole('button', { name: /close drawer|open drawer/i })).toBeTruthy();
  });
});

describe('In the room', () => {
  it('sends the model as it stands: this tier, this opening', async () => {
    const opened = vi.spyOn(room, 'openInRoom').mockResolvedValue();
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Japanese/ }));
    openTab('Try it');
    act(() => shownView('try').onDragJoint!('drawer-slide', 0.12));
    await act(async () => click('View in room (AR)'));
    const [assembly, slug, openings] = opened.mock.lastCall!;
    expect(assembly.manifest.hardware!.some(({ kind }) => kind === 'wood-wedge-key')).toBe(true);
    expect(slug).toBe(assembly.manifest.id);
    expect(openings).toEqual({ 'drawer-slide': 0.12 });
    openTab('Inspect');
    expect(screen.getByRole('button', { name: 'View in room (AR)' })).toBeTruthy();
    opened.mockRestore();
  });

  it('is asked from the top of Try it, over the checks and all that scrolls', async () => {
    await renderApp();
    openTab('Try it');
    const button = screen.getByRole('button', { name: 'View in room (AR)' });
    expect(button.textContent!.trim()).toBe('AR');
    const sections = [...document.querySelectorAll('#panel-content .panel-section')];
    expect(sections.length).toBeGreaterThan(2);
    expect(sections[0]!.contains(button)).toBe(true);
  });

  it('says when the file could not be made', async () => {
    const opened = vi.spyOn(room, 'openInRoom').mockRejectedValue(new Error('no memory'));
    await renderApp();
    await act(async () => click('View in room (AR)'));
    expect((await screen.findByRole('alert')).textContent).toBe('The AR file could not be made.');
    opened.mockRestore();
  });
});

describe('A piece on a wall', () => {
  const manifest = () => parseManifest(JSON.parse(readFileSync('public/demos/cabinet/assembly.json', 'utf8')));
  /** The 3D view is not there, so its meshes are not needed. */
  const openCabinet = async () => {
    const load = vi.spyOn(assemblies, 'loadAssembly').mockImplementation(async (url) => (url.includes('cabinet') ? { manifest: manifest(), geometries: new Map(), source: 'bundle' } : { ...assemblies.builtInAssembly() }));
    await renderApp();
    await openProject('cabinet', 'Join the bottom to the left side');
    load.mockRestore();
  };
  const wall = (name: string) => within(screen.getByRole('group', { name: 'Wall type' })).getByRole('button', { name });
  const slider = (name: string) => screen.getByRole<HTMLInputElement>('slider', { name });
  const card = () => screen.getByRole('status', { name: 'Wall anchor check' }).textContent!;
  const kinds = () => scene.props.assembly.manifest.hardware!.map(({ kind }) => kind);

  it('ends its build on the wall, and the wall decides what to buy', async () => {
    await openCabinet();
    fireEvent.change(slider('Step'), { target: { value: slider('Step').max } });
    expect(screen.getByRole('heading', { name: 'Fix to the wall' })).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Wall type' })).getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['BA13', 'Double', 'Brick', 'Concrete', 'Studs']);
    expect(kinds().filter((kind) => kind === 'molly-anchor-m5')).toHaveLength(2);
    fireEvent.click(wall('Studs'));
    // The step stays on screen, on the other wall.
    expect(screen.getByRole('heading', { name: 'Fix to the wall' })).toBeTruthy();
    expect(kinds().filter((kind) => kind === 'lag-bolt-stud')).toHaveLength(2);
    expect(kinds()).not.toContain('molly-anchor-m5');
    click('BOM');
    expect(screen.getByText(/Lag bolts/)).toBeTruthy();
    expect(screen.queryByText(/Molly/)).toBeNull();
  });

  it('its film stops where the slider is put, and goes on from there', async () => {
    await openCabinet();
    fireEvent.change(slider('Step'), { target: { value: slider('Step').max } });
    fireEvent.change(slider('Drill'), { target: { value: '70' } });
    expect(shownView('build').stage!.heldS).toBeCloseTo(7, 9);
    expect(slider('Expand').value).toBe('70');
    click('Play the wall film');
    expect(shownView('build').stage).toMatchObject({ heldS: null, seek: { group: null, fromS: 7 } });
    expect(screen.getByRole('button', { name: 'Pause the wall film' })).toBeTruthy();
  });

  it('hangs in Try it, says what each anchor carries, and falls off the wrong wall', async () => {
    await openCabinet();
    openTab('Try it');
    expect(shownView('try').wall).toBe('placo-ba13');
    expect(card()).toContain('SAFE');
    fireEvent.change(slider('Load'), { target: { value: '15' } });
    expect(card()).toContain('MARGINAL');
    fireEvent.change(slider('Load'), { target: { value: '35' } });
    expect(card()).toContain('COMBINED FAIL');
    expect(screen.getByRole('status', { name: 'Load result' })).toBeTruthy();
    act(() => shownView('try').onPullOut!());
    expect(shownView('try').fallen).toBe(true);
    expect(card()).toContain('COMBINED FAIL');
    expect(screen.getByText(/OFF THE WALL/)).toBeTruthy();
    // The stress of a shelf says nothing of a cabinet on the floor.
    expect(screen.queryByRole('status', { name: 'Load result' })).toBeNull();
    // The same load on concrete: it is hung again, in another world.
    const { resetKey } = shownView('try');
    fireEvent.click(wall('Concrete'));
    expect(shownView('try')).toMatchObject({ wall: 'concrete', fallen: false, loadKg: 35 });
    expect(shownView('try').resetKey).not.toBe(resetKey);
    expect(card()).toMatch(/SAFE \(\d\.\d×\)/);
  });

  const pick = (group: string, name: string) => fireEvent.click(within(screen.getByRole('group', { name: group })).getByRole('button', { name }));
  const names = (group: string) => within(screen.getByRole('group', { name: group })).getAllByRole('button').map(({ textContent }) => textContent);

  it('takes other anchors, and more of them: in 3D, in the check and in what to buy', async () => {
    await openCabinet();
    openTab('Try it');
    expect([names('Anchor size'), names('Anchors')]).toEqual([['M4', 'M5', 'M6'], ['2', '3', '4']]);
    expect(screen.getByText('280 mm')).toBeTruthy();
    expect(card()).toContain('2 × Molly M5 · Ø 10 mm · 280 mm spacing');
    fireEvent.change(slider('Load'), { target: { value: '35' } });
    pick('Anchor size', 'M4');
    expect(card()).toContain('SHEAR FAIL');
    act(() => shownView('try').onPullOut!());
    const { resetKey } = shownView('try');
    // It is hung again on the others, with the same load.
    pick('Anchor size', 'M6');
    expect(shownView('try')).toMatchObject({ fallen: false, loadKg: 35 });
    expect(shownView('try').resetKey).not.toBe(resetKey);
    expect(card()).toContain('MARGINAL');
    expect(card()).not.toContain('Group');
    pick('Anchors', '4');
    expect(card()).toContain('4 × Molly M6 · Ø 12 mm · 93 mm spacing');
    expect(card()).toContain('93 mm < 150 mm · Group ×0.81');
    expect(screen.getByTitle('Spacing 93 mm < 150 mm on BA13 — group reduction ×0.81').textContent).toBe('93 mm < 150 mm · Group ×0.81');
    expect(scene.props.assembly.manifest.wallMount!.anchorsM).toHaveLength(4);
    fireEvent.click(wall('Concrete'));
    expect(names('Anchor size')).toEqual(['Ø 6', 'Ø 8', 'Ø 10']);
    expect(card()).toContain('4 × DuoPower Ø 10 · Ø 10 mm · 93 mm spacing');
    expect(card()).not.toContain('Group');
    // The build has the same ones, and changes them too.
    openTab('Build it');
    fireEvent.change(slider('Step'), { target: { value: slider('Step').max } });
    pick('Anchors', '3');
    expect(kinds().filter((kind) => kind === 'fischer-duopower-8')).toHaveLength(3);
    click('BOM');
    expect(screen.getByText('DuoPower Ø 10 anchors').closest('tr')!.textContent).toContain('3');
  });

  it('plays its tests with the anchors of the file', async () => {
    await openCabinet();
    openTab('Try it');
    pick('Anchor size', 'M6');
    pick('Anchors', '4');
    fireEvent.click(within(screen.getByRole('group', { name: /scenario/i })).getByRole('button', { name: /pull-out/i }));
    expect(scene.props.assembly.manifest.wallMount).toMatchObject({ anchorSize: 'medium' });
    expect(scene.props.assembly.manifest.wallMount!.anchorsM).toHaveLength(2);
  });

  it('is hung again by another load, and can stand on the floor', async () => {
    await openCabinet();
    openTab('Try it');
    fireEvent.change(slider('Load'), { target: { value: '45' } });
    act(() => shownView('try').onPullOut!());
    fireEvent.change(slider('Load'), { target: { value: '5' } });
    expect(shownView('try')).toMatchObject({ fallen: false, loadKg: 5 });
    click('Floor');
    expect(shownView('try').wall).toBeUndefined();
    expect(screen.queryByRole('status', { name: 'Wall anchor check' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Wall type' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Weight' })).toBeTruthy();
  });

  it('leaves the other projects as they are', async () => {
    await renderApp();
    openTab('Try it');
    expect(shownView('try').wall).toBeUndefined();
    expect(screen.queryByText('Mounting')).toBeNull();
  });
});

describe('A build in the address', () => {
  const asked = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url));

  it('is what the page opens', async () => {
    const load = vi.spyOn(assemblies, 'loadAssembly').mockImplementation(async () => ({ ...assemblies.builtInAssembly(), source: 'bundle' }));
    window.history.replaceState(null, '', '/?build=demo-01');
    await renderApp();
    expect(load.mock.calls.map(([url]) => url)).toEqual(['/builds/demo-01/assembly.json']);
    expect(screen.queryByText(/could not be opened/)).toBeNull();
    load.mockRestore();
  });

  it('says so when it is not there', async () => {
    window.history.replaceState(null, '', '/?build=demo-01');
    await renderApp();
    expect(asked()).toContain('/builds/demo-01/assembly.json');
    expect(screen.getByText(/The build “demo-01” could not be opened/)).toBeTruthy();
  });

  it.each(['../secret', '%2e%2e', 'Upper', '', 'a/b', '//evil.example'])('never asks for %j', async (name) => {
    window.history.replaceState(null, '', `/?build=${name}`);
    await renderApp();
    expect(asked().filter((url) => url.includes('builds'))).toEqual([]);
    expect(screen.getByText(/a name that is not valid/)).toBeTruthy();
  });
});
