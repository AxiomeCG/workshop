import { act, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber';
import { Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { builtInAssembly } from '../../model/loadAssembly';
import { BuildScene } from '../BuildScene';

extend({ Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial });

const canvas = document.createElement('canvas');
const renderer = {
  domElement: canvas,
  render() {},
  setPixelRatio() {},
  setSize() {},
  dispose() {},
  forceContextLoss() {},
  shadowMap: {},
  xr: { addEventListener() {}, removeEventListener() {} },
} as unknown as WebGLRenderer;

const assembly = builtInAssembly();
let root: ReconcilerRoot<HTMLCanvasElement>;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  document.body.replaceChildren(document.createElement('div'));
  document.body.firstElementChild!.append(canvas);
  root = createRoot(canvas);
  await root.configure({ gl: renderer, frameloop: 'never', size: { width: 10, height: 10, top: 0, left: 0 } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('shows the picked part through the others, with its name and size', async () => {
  const view = { assembly, stepIndex: 99, explode: 0, showGhost: false };
  const show = (highlight: Parameters<typeof BuildScene>[0]['highlight']) =>
    act(async () => root.render(<BuildScene {...view} highlight={highlight} />));
  const found = async (highlight: Parameters<typeof BuildScene>[0]['highlight']) => {
    const store = await show(highlight);
    const seen: Mesh[] = [];
    store.getState().scene.traverse((node) => node.name === 'seen-through' && seen.push(node as Mesh));
    return seen;
  };
  expect(await found(null)).toEqual([]);
  const [seen, ...others] = await found({ partId: 'drawer-back', label: 'Drawer back', size: '329 × 120 × 15 mm' });
  expect(others).toEqual([]);
  expect(seen!.geometry).toBe(assembly.geometries.get('drawer-back'));
  expect((seen!.material as MeshBasicMaterial).depthTest).toBe(false);
  expect(document.querySelector('.part-label')!.textContent).toBe('Drawer back329 × 120 × 15 mm');
  expect(await found(null)).toEqual([]);
  expect(document.querySelector('.part-label')).toBeNull();
});
