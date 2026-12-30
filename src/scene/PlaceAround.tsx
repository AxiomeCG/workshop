/** A described place around the model of Try it. The model stays where its file has it, at the origin: the place is put around it. */

import { useMemo, type RefObject } from 'react';
import type { Group, Matrix4 } from 'three';
import type { LoadedPlace } from '../model/loadPlace';
import { OBJECT } from '../model/sceneFile';
import { standOf } from '../physics/placeStand';
import { DayLight, hasShade, Looks, RoomShell, SceneLamp } from './SceneStage';
import { StudioFloor } from './Workbench';

/** Under this much daylight, the view is set for the dark, and the lamps of the model show. */
export const DUSK = 0.5;

/** How the place is lit: as its file says, or with everything in it switched off. */
export const dayIn = ({ daylight = 1 }: Pick<LoadedPlace, 'daylight'>, dark: boolean): number => (dark ? 0 : daylight);

/** How far the farthest corner of the room is from the model: the light has to reach it. */
function reachOf({ room, object: { atM: [x, , z] } }: LoadedPlace): number {
  return room ? Math.hypot(room.sizeM[0] / 2 + Math.abs(x), room.sizeM[1], room.sizeM[2] / 2 + Math.abs(z)) : 2;
}

type Props = {
  place: LoadedPlace;
  /** The lights of the place are off. */
  dark: boolean;
  /** The model has lamps: only those throw shadows, or a phone has too many to draw. */
  lamps: boolean;
  /** Its things, moved by the physics. */
  groups: RefObject<Map<string, Group>>;
};

export function PlaceAround({ place, dark, lamps, groups }: Props) {
  const toModel = useMemo((): Matrix4 => standOf(place).invert(), [place]);
  const day = dayIn(place, dark);
  const { room, object: { turnDeg = [0, 0, 0] } } = place;
  return (
    <>
      <group rotation={[0, (-turnDeg[1] * Math.PI) / 180, 0]}>
        <DayLight day={day} spreadM={reachOf(place)} />
      </group>
      <group name="place" matrix={toModel} matrixAutoUpdate={false}>
        {room ? <RoomShell room={room} day={day} /> : <StudioFloor spread={2} dark={dark} />}
        {place.items.map((item) => {
          if (item.id === OBJECT) return null;
          const own = place.lights.find(({ on, lumens }) => on === item.id && lumens > 0);
          return (
            <group
              key={item.id}
              name={item.id}
              ref={(group) => {
                if (group) groups.current.set(item.id, group);
                else groups.current.delete(item.id);
              }}
            >
              <Looks item={item} lit={dark ? undefined : own} off={dark && own !== undefined} />
              {!dark && place.lights.map((light, i) => light.on === item.id && <SceneLamp key={light.id} light={light} index={i} day={day} shade={hasShade(item)} shadow={lamps || i > 0 ? 'none' : 'all'} />)}
            </group>
          );
        })}
        {!dark && place.lights.map((light, i) => light.on === undefined && <SceneLamp key={light.id} light={light} index={i} day={day} shadow={lamps || i > 0 ? 'none' : 'all'} />)}
      </group>
    </>
  );
}
