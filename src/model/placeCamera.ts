/** A camera of a place, as the model sees it: the model stays at the origin, and the place is around it. */

import { Vector3 } from 'three';
import { standOf } from '../physics/placeStand';
import type { LoadedPlace } from './loadPlace';
import type { SceneCamera } from './sceneFile';

export function cameraIn(place: Pick<LoadedPlace, 'object'>, { fromM, lookAtM }: SceneCamera): { position: Vector3; target: Vector3 } {
  const toModel = standOf(place).invert();
  return { position: new Vector3(...fromM).applyMatrix4(toModel), target: new Vector3(...lookAtM).applyMatrix4(toModel) };
}
