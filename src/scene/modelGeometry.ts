/** The GPU memory of a model: its meshes, and the edge lines drawn over them. */

import { useEffect } from 'react';
import { EdgesGeometry, type BufferGeometry } from 'three';

// Kept while the mesh is: the three tabs and the ghosts show the same edges.
const edgesCache = new WeakMap<BufferGeometry, EdgesGeometry>();

export function edgesOf(geometry: BufferGeometry): EdgesGeometry {
  let edges = edgesCache.get(geometry);
  if (!edges) edgesCache.set(geometry, (edges = new EdgesGeometry(geometry, 32)));
  return edges;
}

/** Frees a mesh, and the lines drawn over it. */
export function releaseGeometry(geometry: BufferGeometry): void {
  edgesCache.get(geometry)?.dispose();
  geometry.dispose();
}

/**
 * Frees the geometries of a model when another one replaces it, or when the view goes away. It belongs inside the
 * canvas, next to the parts: there its cleanup runs once they are gone, and none of them is drawn again after it.
 */
export function ReleaseGeometries({ geometries }: { geometries: Map<string, BufferGeometry> }) {
  useEffect(
    () => () => {
      for (const geometry of geometries.values()) releaseGeometry(geometry);
    },
    [geometries],
  );
  return null;
}
