/** Whether a model can stand where a place puts it, and what the hand of a scenario goes through: in words, with what to change. */

import type { Box3D } from 'box3d-wasm/standard';
import { AnimationMixer, Box3, Group, Matrix4, Mesh, Vector3, type BufferGeometry } from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';
import { createActor } from '../kit/proceduralActors';
import { environmentOf, type Manifest, type TryActor, type TryScenario } from '../model/assemblySchema';
import { placeFor, type LoadedPlace } from '../model/loadPlace';
import { turnOf } from '../model/loadScene';
import { isPlaceChosen } from '../model/placeChoice';
import { OBJECT } from '../model/sceneFile';
import { createWorkshopWorld, STEP_S } from './box3dWorld';
import { movingPartsAbove } from './physicsSetup';
import { standOf } from './placeStand';
import { solesOf } from './sole';
import { tiltStatus } from './tilt';
import type { Tried } from './scenarioRunner';

/** Two things that touch are a little in each other: less than this is nothing. */
const IN_M = 0.004;
/** What stands is this near to what it stands on. */
const ON_M = 0.006;
/** It stands still when it has gone less far than this, and leaned less, after a while. */
const STILL = { movedM: 0.02, tiltDeg: 5, forS: 2.5 };

const cm = (m: number) => `${Number((m * 100).toFixed(1))} cm`;
const rounded = (m: number) => Number(m.toFixed(3));

type Solid = { name: string; /** How deep a point is in it; 0 outside. */ depth: (point: Vector3) => number };

/** Above this many points, only those that stick out the most one way or another make the hull. */
const HULL_POINTS = 400;
const WAYS = Array.from({ length: HULL_POINTS }, (_, i) => {
  const y = 1 - (2 * i + 1) / HULL_POINTS;
  const turn = i * Math.PI * (3 - Math.sqrt(5));
  return new Vector3(Math.cos(turn) * Math.sqrt(1 - y * y), y, Math.sin(turn) * Math.sqrt(1 - y * y));
});

/** The hull of a mesh: a point is inside when it is behind all of its faces. */
function insideOf(geometry: BufferGeometry): (point: Vector3) => number {
  const positions = geometry.getAttribute('position');
  let points = Array.from({ length: positions.count }, (_, i) => new Vector3().fromBufferAttribute(positions, i));
  const bounds = new Box3().setFromPoints(points);
  if (points.length > HULL_POINTS) points = [...new Set(WAYS.map((way) => points.reduce((best, point) => (point.dot(way) > best.dot(way) ? point : best))))];
  const { faces } = new ConvexHull().setFromPoints(points);
  return (point) => (faces.length === 0 || !bounds.containsPoint(point) ? 0 : Math.min(...faces.map(({ normal, constant }) => constant - normal.dot(point))));
}

const FLOOR = 'the floor';

/** All that is solid in a place, but for what is tried. */
function solidsOf({ room, items }: LoadedPlace): Solid[] {
  const solids: Solid[] = [{ name: FLOOR, depth: ({ y }) => Math.max(0, -y) }];
  if (room) {
    const [width, , depth] = room.sizeM;
    const { back, front, left, right } = room.walls ?? {};
    if (back) solids.push({ name: 'the back wall', depth: ({ z }) => Math.max(0, -depth / 2 - z) });
    if (front) solids.push({ name: 'the front wall', depth: ({ z }) => Math.max(0, z - depth / 2) });
    if (left) solids.push({ name: 'the left wall', depth: ({ x }) => Math.max(0, -width / 2 - x) });
    if (right) solids.push({ name: 'the right wall', depth: ({ x }) => Math.max(0, x - width / 2) });
  }
  for (const { id, name, atM, turnDeg, pieces } of items) {
    if (id === OBJECT) continue;
    const inItem = new Matrix4().compose(new Vector3(...atM), turnOf(turnDeg), new Vector3(1, 1, 1)).invert();
    // As Box3D has them: each piece is its hull.
    const hulls = pieces.filter(({ touched }) => touched).map(({ geometry }) => insideOf(geometry));
    solids.push({
      name: `“${name}”`,
      depth: (point) => {
        const here = point.clone().applyMatrix4(inItem);
        return Math.max(0, ...hulls.map((inside) => inside(here)));
      },
    });
  }
  return solids;
}

/** The deepest that some points are in each solid, where that is more than a touch. */
function whatIsIn(points: Vector3[], solids: Solid[]): { name: string; depthM: number }[] {
  return solids.map(({ name, depth }) => ({ name, depthM: points.reduce((most, point) => Math.max(most, depth(point)), 0) })).filter(({ depthM }) => depthM > IN_M);
}

/** The points of a mesh are many, and those next to each other say the same. */
const MOST_POINTS = 4000;

/** It may well hold there: Workshop cannot tell. */
const ACROSS = 'Workshop only knows what is right under the middle of the model: across two things, or over a gap, is a limit of Workshop, not a fault of the model.';

/** What is wrong with where the model stands, and why that is not sure when nothing is. */
function standingIn(b3: Box3D, tried: Tried, place: LoadedPlace): { problem?: string; doubt?: string | null } {
  const wrong = (problem: string) => ({ problem });
  const { object, items } = place;
  const stand = standOf(place);
  const points: Vector3[] = [];
  for (const geometry of tried.geometries.values()) {
    const positions = geometry.getAttribute('position');
    const every = Math.ceil((positions.count * tried.geometries.size) / MOST_POINTS);
    for (let i = 0; i < positions.count; i += every) points.push(new Vector3().fromBufferAttribute(positions, i).applyMatrix4(stand));
  }
  /** When the physics stands it on another sole than its own, a fall says nothing sure of the model. */
  const unless = () => {
    const [sole] = solesOf(b3, tried).filter(({ gapM, allowedM }) => gapM > allowedM).sort((a, b) => b.gapM - a.gapM);
    return sole ? ` It may not be the model: the physics has the sole of “${sole.name}” up to ${rounded(sole.gapM * 1000)} mm off, as its mesh is no solid.` : '';
  };
  const support = object.on === 'floor' ? FLOOR : `“${items.find(({ id }) => id === object.on)!.name}”`;
  const [first] = whatIsIn(points, solidsOf(place)).sort((a, b) => b.depthM - a.depthM);
  const world = createWorkshopWorld(b3, tried, { place });
  try {
    const stage = world.stage!;
    const topM = stage.topOf(object.on, object.atM[0], object.atM[2]);
    if (first && first.name !== support) return wrong(`the model is ${cm(first.depthM)} inside ${first.name}. Move \`object.atM\`, or ${first.name.startsWith('“') ? 'move that item' : 'make the room larger'}.`);
    if (topM === null) return wrong(`there is nothing of ${support} under [${object.atM[0]}, ${object.atM[2]}] to stand on. Move \`object.atM\` over it. ${ACROSS}`);
    if (Math.abs(topM - object.atM[1]) > ON_M) return wrong(`the top of ${support} is ${rounded(topM)} m high there, and the model is put at ${object.atM[1]} m. Use ${rounded(topM)} as the second number of \`object.atM\`.`);
    let tiltDeg = 0;
    for (let step = 0; step * STEP_S < STILL.forS; step++) {
      world.step();
      tiltDeg = Math.max(tiltDeg, world.tiltDeg());
    }
    const [now] = stage.report().items.filter(({ id }) => id === OBJECT);
    const still = now!.maxMovedM <= STILL.movedM && tiltDeg <= STILL.tiltDeg;
    if (now!.endsOn !== object.on && still) return wrong(`the model stands still, but its middle is not right over ${support}. Move \`object.atM\`. ${ACROSS}`);
    if (now!.endsOn !== object.on || tiltStatus(tiltDeg) === 'TIPPED') return wrong(`the model does not stay on ${support}: it falls, with nobody near it. It is too near to the edge, or ${support} is too small, too weak or slopes.${unless()}`);
    if (!still) return wrong(`the model does not stand still on ${support}: it moves by ${cm(now!.maxMovedM)} and leans by ${tiltDeg.toFixed(1)}°, with nobody near it. Something touches it, or what it stands on moves.${unless()}`);
    return { doubt: stage.doubt(OBJECT) };
  } finally {
    world.destroy();
  }
}

/** Throws when a model cannot stand in one of its places. Gives what is not sure of the others. */
export function checkPlaces(b3: Box3D, tried: Tried): string[] {
  const { manifest, places = new Map<string, LoadedPlace>() } = tried;
  const paths = new Map<string, string>();
  for (const scenario of [undefined, ...(manifest.tryIt?.scenarios ?? [])]) {
    const found = environmentOf(manifest.tryIt, scenario);
    if (found && !paths.has(found.key)) paths.set(found.key, found.path);
    if (found && scenario?.events?.length && scenario.actions.some((action) => action.kind === 'set-load' && action.loadKg > 0 && movingPartsAbove(manifest, manifest.loadZones.find(({ id }) => action.zoneId === undefined || id === action.zoneId)!).size > 0)) {
      throw new Error(`tryIt.scenarios “${scenario.name}”: its load takes a moving part out, which starts the physics again, so it cannot have \`events\` too. Make two scenarios of it.`);
    }
  }
  const told = [...paths].map(([key, path]) => ({ at: `${path} (“${places.get(key)!.name}”): `, ...standingIn(b3, tried, places.get(key)!) }));
  const problems = told.flatMap(({ at, problem }) => (problem ? [at + problem] : []));
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return told.flatMap(({ at, doubt }) => (doubt ? [`${at}${doubt}.`] : []));
}

const OPEN_BACK_M = 0.075;

/** Every point of an actor at the end of one of its clips, in the model. */
function skinOf({ assetId, anchorM, scale = 1, rotationYDeg = 0 }: TryActor, clip: string): Vector3[] {
  const { scene, clips, dispose } = createActor(assetId);
  const place = new Group().add(scene);
  place.position.set(...anchorM);
  place.rotation.y = (rotationYDeg * Math.PI) / 180;
  scene.scale.setScalar(scale);
  // An open hand waits a little farther back.
  if (assetId === 'workshop-hand' && clip === 'Open') scene.position.z = -OPEN_BACK_M * scale;
  const found = clips.find(({ name }) => name === clip);
  if (found) {
    const mixer = new AnimationMixer(scene);
    mixer.clipAction(found).play();
    mixer.update(found.duration - 1e-4);
  }
  place.updateMatrixWorld(true);
  const points: Vector3[] = [];
  scene.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    for (let i = 0; i < node.geometry.attributes.position.count; i += 4) points.push(node.getVertexPosition(i, new Vector3()).applyMatrix4(node.matrixWorld));
  });
  dispose();
  return points;
}

/** Feet that are this far from the floor stand in the air, or in it. */
const FEET_M = 0.03;

/** What the hand or the dummy of a scenario goes through in its place. It is only drawn: it neither stops there nor pushes there. Null when it is clear. */
export function actorInTheWay(place: LoadedPlace, { actor, actions }: TryScenario): string | null {
  if (!actor) return null;
  const who = actor.assetId === 'workshop-hand' ? 'hand' : 'person';
  const feetM = place.object.atM[1] + actor.anchorM[1];
  if (who === 'person' && Math.abs(feetM) > FEET_M) return `The person stands ${cm(Math.abs(feetM))} ${feetM > 0 ? 'above' : 'under'} the floor: the second number of \`anchorM\` should be ${rounded(-place.object.atM[1])}.`;
  const clips = new Set([actor.clip, ...actions.flatMap((action) => (action.kind === 'actor-clip' ? [action.clip] : []))]);
  const stand = standOf(place);
  const solids = solidsOf(place);
  const crossed = new Set([...clips].flatMap((clip) => whatIsIn(skinOf(actor, clip).map((point) => point.applyMatrix4(stand)), solids).filter(({ name, depthM }) => !(who === 'person' && name === FLOOR && depthM < FEET_M)).map(({ name }) => name)));
  if (crossed.size === 0) return null;
  return `The ${who} goes through ${[...crossed].join(' and ')}: it is only drawn, and nothing stops it. Its push is as strong as without them.`;
}

/** What an agent should hear about where a model is tried: no reason to refuse it. */
export function placeNotes({ manifest, places }: Tried): string[] {
  const { tryIt } = manifest;
  const notes: string[] = [];
  if (!isPlaceChosen(manifest)) notes.push(noPlace(manifest));
  /** Where it is, and whether something happens to it in one of them. */
  const lived = new Map<string, boolean>();
  for (const scenario of tryIt?.scenarios ?? []) {
    const place = placeFor({ manifest, places }, scenario);
    if (place) lived.set(place.name, lived.get(place.name) || hasEvent(scenario));
    const text = place && actorInTheWay(place, scenario);
    if (text) notes.push(`“${scenario.name}”: ${text}`);
  }
  if (lived.size > 0 && ![...lived.values()].includes(true)) notes.push(`“${manifest.name}” is only left alone in “${[...lived.keys()].join('”, “')}”: that says little about it. Add one likely accident to \`tryIt.scenarios\`, with what should come of it: a \`push\` in \`actions\`, or something around it that moves, in \`events\` and \`expect\`. See docs/places.md.`);
  return notes;
}

/** Whether something is done to the model, or around it: not only a hand that is drawn. */
const hasEvent = ({ actions, events = [], hand }: TryScenario): boolean => hand !== undefined || events.length > 0 || actions.some((action) => !['actor-clip', 'set-wall'].includes(action.kind) && !(action.kind === 'set-load' && action.loadKg === 0));

const noPlace = ({ name, tryIt }: Manifest): string =>
  `“${name}” is tried in ${tryIt === undefined ? 'no place, without any test' : tryIt.environment === 'grid' ? 'an empty space' : `the scenery “${tryIt.environment as string}”, where nothing is solid`}. workshop_publish does not take it like this. Describe where it is used in \`tryIt.environment\`, with two or three things that happen there: see docs/places.md. Only if no place would change how it is judged, say why in \`tryIt.neutral\`, in one sentence.`;
