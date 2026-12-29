import { act, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber';
import { StrictMode } from 'react';
import { LineBasicMaterial, LineSegments, Mesh, type BufferGeometry, type Scene, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fallbackNightstand } from '../../demos/fallbackNightstand';
import { builtInAssembly, type Assembly } from '../../model/loadAssembly';
import { ReleaseGeometries } from '../modelGeometry';
import { PartMesh } from '../PartMesh';

extend({ LineBasicMaterial, LineSegments, Mesh });

/** Enough of a renderer for React Three Fiber: jsdom has no WebGL, and nothing is drawn here. */
const renderer = {
  render() {},
  setPixelRatio() {},
  setSize() {},
  dispose() {},
  forceContextLoss() {},
  shadowMap: {},
  xr: { addEventListener() {}, removeEventListener() {} },
} as unknown as WebGLRenderer;

const COUNT = fallbackNightstand.manifest.parts.length;

let root: ReconcilerRoot<HTMLCanvasElement>;
let scene: Scene;

async function show(assembly: Assembly | null) {
  await act(async () => {
    const store = root.render(
      <StrictMode>
        {assembly && (
          <>
            <ReleaseGeometries geometries={assembly.geometries} />
            {assembly.manifest.parts.map((part) => (
              <PartMesh
                key={part.id}
                partId={part.id}
                geometry={assembly.geometries.get(part.id)!}
                material={assembly.manifest.materials[part.materialId]!}
              />
            ))}
          </>
        )}
      </StrictMode>,
    );
    scene = store.getState().scene;
  });
}

const edgesShown = () =>
  scene.children.flatMap((child) => (child instanceof LineSegments ? [child.geometry] : []));

/** Counts what is freed from now on. */
function watch(geometries: Iterable<BufferGeometry>) {
  const freed = new Set<BufferGeometry>();
  for (const geometry of geometries) geometry.addEventListener('dispose', () => freed.add(geometry));
  return freed;
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.createElement('canvas'));
  await root.configure({ gl: renderer, frameloop: 'never', size: { width: 10, height: 10, top: 0, left: 0 } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe('ReleaseGeometries', () => {
  it('frees the meshes and the edges of a model replaced by another with the same id', async () => {
    const [first, second] = [builtInAssembly(), builtInAssembly()];
    await show(first);
    const edges = edgesShown();
    expect(edges).toHaveLength(COUNT);
    const freedMeshes = watch(first.geometries.values());
    const freedEdges = watch(edges);
    const kept = watch(second.geometries.values());

    await show(second);
    expect(freedMeshes.size).toBe(COUNT);
    expect(freedEdges.size).toBe(COUNT);
    expect(edgesShown()).toHaveLength(COUNT);
    expect(edgesShown()).not.toContain(edges[0]);

    // React runs the effects of a new component twice in development, before anything is drawn.
    kept.clear();
    await show(second);
    expect(kept.size).toBe(0);
  });

  it('frees them when the view goes away', async () => {
    const assembly = builtInAssembly();
    await show(assembly);
    const freedMeshes = watch(assembly.geometries.values());
    const freedEdges = watch(edgesShown());
    await show(null);
    expect(freedMeshes.size).toBe(COUNT);
    expect(freedEdges.size).toBe(COUNT);
  });
});
