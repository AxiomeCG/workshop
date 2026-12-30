/** Where a model stands in its place. */

import { Matrix4, Vector3 } from 'three';
import type { LoadedPlace } from '../model/loadPlace';
import { turnOf } from '../model/loadScene';

/** From the model to its place. */
export const standOf = ({ object: { atM, turnDeg = [0, 0, 0] } }: Pick<LoadedPlace, 'object'>): Matrix4 => new Matrix4().compose(new Vector3(...atM), turnOf(turnDeg), new Vector3(1, 1, 1));
