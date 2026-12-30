/** The places a model is tried in, with all they name, ready to be put around it. */

import { environmentOf, type Manifest, type TryScenario } from './assemblySchema';
import type { Assembly } from './loadAssembly';
import { buildScene, readElement, type LoadedScene, type ReadFile } from './loadScene';
import type { ReadyHand } from '../physics/handPlay';
import { gripsOf, type Grip } from './handScript';
import { checkPlaceScript, elementFolder, libraryRef, OBJECT, resolvePlace, SceneError, sceneOfPlace, type LibraryElement, type Place, type Stand } from './sceneFile';

export type LoadedPlace = Omit<LoadedScene, 'events' | 'expect' | 'text'> & {
  /** What was assumed, in one sentence. */
  why?: string;
  /** Of the library, as `name@version`. */
  from?: string;
  /** Where the model stands. */
  object: Stand;
};

/** `model` is what is tried there. */
export async function loadPlace(place: Place, model: Manifest, read: ReadFile, within = ''): Promise<LoadedPlace> {
  const library = new Map<string, LibraryElement>();
  if ('use' in place) library.set(place.use, await readElement(place.use, read, `${within}use`));
  const file = resolvePlace(place, library, within);
  const folder = 'use' in place ? elementFolder(libraryRef(place.use)!) : '';
  const { events: _events, expect: _expect, text: _text, ...scene } = await buildScene(sceneOfPlace(file, model.name), read, '', { within, folder, given: { id: OBJECT, model } });
  return { ...scene, description: file.description, why: file.why, object: file.object, ...('use' in place && { from: place.use }) };
}

/** Every place that a model is tried in, by its key, and what happens there checked against what is there. */
export async function loadPlaces(model: Manifest, read: ReadFile): Promise<Map<string, LoadedPlace>> {
  const { tryIt } = model;
  const places = new Map<string, LoadedPlace>();
  for (const scenario of [undefined, ...(tryIt?.scenarios ?? [])]) {
    const found = environmentOf(tryIt, scenario);
    if (!found) continue;
    const loaded = places.get(found.key) ?? (await loadPlace(found.place, model, read, `assembly.json: ${found.path}.`));
    places.set(found.key, loaded);
    if (scenario) checkPlaceScript(scenario, loaded.items, `assembly.json: tryIt.scenarios[${tryIt!.scenarios.indexOf(scenario)}].`);
  }
  return places;
}

/** The grips that the hands of its scenarios use, by their name in the library. */
export async function loadGrips({ tryIt }: Manifest, read: ReadFile): Promise<Map<string, Grip>> {
  const grips = new Map<string, Grip>();
  for (const [i, { hand }] of (tryIt?.scenarios ?? []).entries()) {
    for (const use of hand ? gripsOf(hand) : []) {
      if (grips.has(use)) continue;
      const at = `assembly.json: tryIt.scenarios[${i}].hand`;
      const { grip } = await readElement(use, read, at);
      if (!grip) throw new SceneError([`${at}: ${use} is no grip. workshop_library \`{ "query": "grip" }\` lists them.`]);
      grips.set(use, grip);
    }
  }
  return grips;
}

/** The hand of a scenario, ready to be played. */
export const handFor = ({ grips }: Pick<Assembly, 'grips'>, scenario?: TryScenario): ReadyHand | null => (scenario?.hand ? { script: scenario.hand, grips: grips ?? new Map() } : null);

/** The place of a scenario, or of the model without one. Null for a scenery of the app. */
export function placeFor({ manifest, places }: Pick<Assembly, 'manifest' | 'places'>, scenario?: TryScenario): LoadedPlace | null {
  const found = environmentOf(manifest.tryIt, scenario);
  if (!found) return null;
  const place = places?.get(found.key);
  if (!place) throw new Error(`The place “${found.key}” of ${manifest.name} is not loaded.`);
  return place;
}

export const releasePlaces = (places: Map<string, LoadedPlace> | undefined): void => places?.forEach(({ items }) => items.forEach(({ pieces }) => pieces.forEach(({ geometry }) => geometry.dispose())));
