/**
 * `scene.json`: a room, what stands in it, what happens and what is expected, all described by its form. Nothing here
 * knows a cat or a bedroom: a thing is a list of simple shapes or meshes, or the name of an element of the library.
 * The file is not trusted: every number, length and count has a limit, and a field that is not known is refused.
 */

import { checkGrip, type Grip } from './handScript';
import type { Vec3 } from './assemblySchema';
import { inLibrary, LIBRARY, NOT_IN_LIBRARY } from './meshLoader';

export const SCENE_FILE = 'scene.json';

export const LIMITS = {
  /** Of the file, in bytes. */
  text: 256 * 1024,
  items: 150, shapes: 64, allShapes: 600, meshFiles: 64, events: 60, expect: 30, lights: 4, elements: 20, params: 12, openings: 12, problems: 12,
  lastEventS: 60, moveS: 20,
  farM: 20, sideM: 20, thinM: 0.0005,
  kg: [0.0001, 2000], impulseNs: 5000, overM: 5,
} as const;

/** One of these says what it is; every length is in meters. */
export type Shape = {
  /** Width, height, depth. */
  box?: Vec3;
  /** Radius. */
  ball?: number;
  /** Radius, height. It stands along Y. */
  cylinder?: [number, number];
  /** Radius below, radius above, height. It stands along Y. */
  cone?: [number, number, number];
  /** Radius, whole height. It stands along Y. */
  capsule?: [number, number];
  /** A mesh file next to the scene, in meters, Y up. */
  glb?: string;
  /** Its middle, from the origin of the item; for a mesh, its own origin. */
  atM?: Vec3;
  /** About X, then Y, then Z. */
  turnDeg?: Vec3;
  color?: string;
  roughness?: number;
  /** 0 to 1: it shines by itself, and lights nothing. */
  glow?: number;
  opacity?: number;
  /** Rounds the edges of a box. */
  roundM?: number;
  /** `seen`: nothing touches it. `touch`: it is a simple form that stands in for what is seen. */
  only?: 'seen' | 'touch';
};
export const SHAPE_KINDS = ['box', 'ball', 'cylinder', 'cone', 'capsule', 'glb'] as const;

/** `free` falls and is pushed; `held` is carried, until it is dropped; `fixed` never moves; `ghost` is seen, and touches nothing. */
export const BODIES = ['free', 'held', 'fixed', 'ghost'] as const;
export type BodyKind = (typeof BODIES)[number];

/** What a thing is, wherever it stands: also the `item` of an element of the library. */
export type Thing = {
  name?: string;
  body: BodyKind;
  /** For what is `free` or `held`. A model has the mass of its parts. */
  massKg?: number;
  friction?: number;
  /** 0: it does not bounce; 1: it comes back as high. */
  bounce?: number;
  /** It cannot tip over, as a body that keeps its balance. */
  upright?: boolean;
  scale?: number;
  shapes?: Shape[];
  /** An `assembly.json` next to the scene, with its meshes. */
  model?: string;
  /** What one should know about it: what is guessed, or only for show. */
  note?: string;
};
type Placed = { id: string; atM?: Vec3; turnDeg?: Vec3 };
export type ParamValue = number | string;
/** Described here, or taken from the library: `use` is `name@version`, or the name of a draft of `elements`. */
export type SceneItem = Placed & (Thing | { use: string; with?: Record<string, ParamValue>; name?: string });

export const WALLS = ['back', 'left', 'right', 'front'] as const;
export type WallSide = (typeof WALLS)[number];
export type Opening = {
  wall: WallSide;
  /** The middle of it along the wall (x, or z for the left and the right wall), and its lower edge above the floor. */
  atM: [number, number];
  /** Width, height. */
  sizeM: [number, number];
  /** What is seen through its glass, which stops what hits it. Without it, it is a hole. */
  pane?: string;
};
export type SceneRoom = {
  /** Width (x), height (y), depth (z). The middle of the floor is the origin; the back wall is at -z. */
  sizeM: Vec3;
  /** The walls there are, and their colors. */
  walls?: Partial<Record<WallSide, string>>;
  floor: string;
  friction?: number;
  /** The skirting boards and the window frames. */
  trim?: string;
  openings?: Opening[];
};

export type SceneCamera = { fromM: Vec3; lookAtM: Vec3 };
export type SceneLight = { id: string; /** The item it goes along with: `atM` is then from its origin. */ on?: string; atM: Vec3; kelvin: number; lumens: number };

/** Each says one thing to do. */
export type SceneEvent = { atS: number } & (
  | { /** Carries what is `held`, or a `ghost`. */ move: string; toM: Vec3; turnDeg?: Vec3; forS: number }
  | { /** Lets go of what is `held`. */ drop: string }
  | { push: string; impulseNs: Vec3; /** Where, from the origin of the item; without it, in its middle. */ atM?: Vec3 }
  | { /** Throws it so that its origin comes down there, `overM` above the higher of both ends on its way. */ launch: string; toM: Vec3; overM: number }
  | { camera: SceneCamera; forS?: number }
);
export const VERBS = ['move', 'drop', 'push', 'launch', 'camera'] as const;

export const CHECKS = ['stays-upright', 'tips-over', 'stays-on', 'ends-on'] as const;
export const MEASURES = { tiltDeg: 'degrees', movedM: 'meters' } as const;
export type SceneMeasure = keyof typeof MEASURES;
export type Expected = { item: string; label?: string } & (
  | { check: (typeof CHECKS)[number]; on?: string }
  | { /** The most it was during the whole play. */ measure: SceneMeasure; most?: number; least?: number }
);

export type Param = { default: number; min: number; max: number; unit?: string; description?: string } | { default: string; description?: string };
/** Something to use again. In `item`, `"$name"` stands for the value of a param. */
export type ElementDef = {
  name: string;
  description: string;
  /** Who made it, and who may use it. */
  rights?: string;
  params?: Record<string, Param>;
  item?: Record<string, unknown>;
  /** For a whole place, instead of an `item`. */
  place?: Record<string, unknown>;
  /** For a way of a hand to take hold, instead of an `item`. Only in the library. */
  grip?: Grip;
  /** A small scene that uses it by its name, and says what is expected: its test. */
  example?: Pick<SceneFile, 'room' | 'items' | 'events' | 'expect' | 'camera' | 'durationS'>;
};
/** As it is in the library. */
export type LibraryElement = ElementDef & { schemaVersion: '1.0'; id: string; version: number };

export type SceneFile = {
  schemaVersion: '1.0';
  id: string;
  name: string;
  description?: string;
  room?: SceneRoom;
  /** From 0, night, to 1. */
  daylight?: number;
  camera?: SceneCamera;
  /** The drafts of this scene, by name. */
  elements?: Record<string, ElementDef>;
  items: SceneItem[];
  lights?: SceneLight[];
  events?: SceneEvent[];
  expect?: Expected[];
  /** Without it, it ends once all is at rest. */
  durationS?: number;
};

/** In a place, the thing that is tried: it is an item as the others, for the events and for what is expected. */
export const OBJECT = 'object';
/** Where it stands: on which item, or on the `floor`. It is only turned about Y. */
export type Stand = { on: string; atM: Vec3; turnDeg?: Vec3 };
/** Where a model is tried: a scene without its events, and where the model stands in it. */
export type PlaceFile = Pick<SceneFile, 'name' | 'description' | 'room' | 'daylight' | 'camera' | 'elements' | 'items' | 'lights'> & {
  /** What was assumed, in one sentence that is shown. */
  why?: string;
  rights?: string;
  params?: Record<string, Param>;
  object: Stand;
};
/** A place of the library, with another sentence or another stand if need be. */
export type PlaceUse = { use: string; with?: Record<string, ParamValue>; why?: string; object?: Stand };
export type Place = PlaceFile | PlaceUse;

type Obj = Record<string, unknown>;

/** Every problem found, each with its place. */
export class SceneError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    const shown = problems.slice(0, LIMITS.problems);
    super([...shown, ...(problems.length > shown.length ? [`And ${problems.length - shown.length} more.`] : [])].join('\n'));
    this.name = 'SceneError';
    this.problems = shown;
  }
}

/** What a file may put in a message: short, and on one line. */
const quoted = (value: unknown): string => {
  const text = JSON.stringify(value) ?? 'nothing';
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
};

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
export const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const LIBRARY_REF = /^([a-z0-9][a-z0-9_-]{0,63})@([1-9]\d{0,3})$/;
const PARAM_NAME = /^[a-zA-Z][a-zA-Z0-9]{0,31}$/;
/** Plain folders and names only: no address, no root, no `..`. */
const FILE = /^(?!.*\.\.)[a-zA-Z0-9_][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*)*$/;

/** What a thing may end on beside the items: no item has these names. */
const GROUND = ['floor', 'wall'];

/** The element and the version a `use` names; null for a draft. */
export function libraryRef(use: string): { id: string; version: number } | null {
  const found = LIBRARY_REF.exec(use);
  return found && { id: found[1]!, version: Number(found[2]) };
}

/** Reads fields and writes down what is wrong with them, so that all of it is told at once. */
class Reader {
  readonly problems: string[] = [];
  /** Where all of it is, in a larger file. */
  private readonly within: string;
  constructor(within = '') {
    this.within = within;
  }

  say(path: string, wanted: string): void {
    this.problems.push(`${this.within}${path}: ${wanted}`);
  }

  /** Null when it is no object. A field that is not `known` is a mistake: it would be silently ignored. */
  object(value: unknown, path: string, known: readonly string[]): Obj | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      this.say(path, `must be an object, and is ${quoted(value)}.`);
      return null;
    }
    for (const key of Object.keys(value)) if (!known.includes(key)) this.say(`${path}.${key.slice(0, 40)}`, `is not known here. The fields are ${known.join(', ')}.`);
    return value as Obj;
  }

  list(value: unknown, path: string, most: number): unknown[] {
    if (value === undefined) return [];
    if (Array.isArray(value) && value.length <= most) return value;
    this.say(path, Array.isArray(value) ? `has ${value.length} entries, and ${most} is the most.` : 'must be a list.');
    return [];
  }

  number(value: unknown, path: string, min: number, max: number): boolean {
    if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) return true;
    this.say(path, `must be a number from ${min} to ${max}, and is ${quoted(value)}.`);
    return false;
  }

  maybe(value: unknown, path: string, min: number, max: number): void {
    if (value !== undefined) this.number(value, path, min, max);
  }

  numbers(value: unknown, path: string, names: string, min: number, max: number): boolean {
    const count = names.split(', ').length;
    if (Array.isArray(value) && value.length === count) return value.map((one, i) => this.number(one, `${path}[${i}]`, min, max)).every(Boolean);
    this.say(path, `must be [${names}], and is ${quoted(value)}.`);
    return false;
  }

  vector = (value: unknown, path: string, most: number = LIMITS.farM) => this.numbers(value, path, 'x, y, z', -most, most);
  maybeVector(value: unknown, path: string, most?: number): void {
    if (value !== undefined) this.vector(value, path, most);
  }

  text(value: unknown, path: string, most: number): void {
    if (typeof value !== 'string' || value.trim() === '' || value.length > most) this.say(path, `must be a text of 1 to ${most} characters, and is ${quoted(value)}.`);
  }
  maybeText(value: unknown, path: string, most: number): void {
    if (value !== undefined) this.text(value, path, most);
  }

  color(value: unknown, path: string): void {
    if (typeof value !== 'string' || !COLOR.test(value)) this.say(path, `must be a color as "#D8A24A", and is ${quoted(value)}.`);
  }

  oneOf(value: unknown, path: string, allowed: readonly string[]): boolean {
    if (typeof value === 'string' && allowed.includes(value)) return true;
    this.say(path, `must be one of ${allowed.join(', ')}, and is ${quoted(value)}.`);
    return false;
  }

  name(value: unknown, path: string): void {
    if (typeof value !== 'string' || !NAME.test(value)) this.say(path, `must be a short name of a-z, 0-9, - and _, and is ${quoted(value)}.`);
  }

  file(value: unknown, path: string, ending: string): void {
    if (typeof value !== 'string' || value.length > 200 || !FILE.test(value) || !value.toLowerCase().endsWith(ending)) this.say(path, `must be a ${ending} file in the folder of the scene, and is ${quoted(value)}.`);
    else if (inLibrary(value)) this.say(path, NOT_IN_LIBRARY);
  }

  /** The one field of `kinds` that is there. */
  only(value: Obj, path: string, kinds: readonly string[], what: string): string | null {
    const found = kinds.filter((kind) => value[kind] !== undefined);
    if (found.length === 1) return found[0]!;
    this.say(path, `must have one of ${kinds.join(', ')}, ${what}${found.length > 1 ? `; it has ${found.join(' and ')}` : ''}.`);
    return null;
  }

  finish(): void {
    if (this.problems.length > 0) throw new SceneError(this.problems);
  }
}

const SHAPE_FIELDS = [...SHAPE_KINDS, 'atM', 'turnDeg', 'color', 'roughness', 'glow', 'opacity', 'roundM', 'only'];
const THING_FIELDS = ['name', 'body', 'massKg', 'friction', 'bounce', 'upright', 'scale', 'shapes', 'model', 'note'];

function checkShape(read: Reader, value: unknown, path: string) {
  const shape = read.object(value, path, SHAPE_FIELDS);
  if (!shape) return;
  const { sideM, thinM } = LIMITS;
  switch (read.only(shape, path, SHAPE_KINDS, 'which says what it is')) {
    case 'box':
      read.numbers(shape.box, `${path}.box`, 'width, height, depth', thinM, sideM);
      break;
    case 'ball':
      read.number(shape.ball, `${path}.ball`, thinM, sideM);
      break;
    case 'cylinder':
      read.numbers(shape.cylinder, `${path}.cylinder`, 'radius, height', thinM, sideM);
      break;
    case 'cone':
      if (read.numbers(shape.cone, `${path}.cone`, 'radius below, radius above, height', 0, sideM)) {
        const [below, above, height] = shape.cone as Vec3;
        if (Math.max(below, above) < thinM || height < thinM) read.say(`${path}.cone`, 'must have a height, and a radius at one end.');
      }
      break;
    case 'capsule':
      if (read.numbers(shape.capsule, `${path}.capsule`, 'radius, height', thinM, sideM)) {
        const [radius, height] = shape.capsule as [number, number];
        if (height < 2 * radius) read.say(`${path}.capsule`, `must be at least as high as two radii: ${2 * radius} m.`);
      }
      break;
    case 'glb':
      read.file(shape.glb, `${path}.glb`, '.glb');
  }
  read.maybeVector(shape.atM, `${path}.atM`);
  read.maybeVector(shape.turnDeg, `${path}.turnDeg`, 360);
  if (shape.color !== undefined) read.color(shape.color, `${path}.color`);
  for (const name of ['roughness', 'glow', 'opacity']) read.maybe(shape[name], `${path}.${name}`, 0, 1);
  if (shape.roundM !== undefined) {
    if (!Array.isArray(shape.box)) read.say(`${path}.roundM`, 'goes with a box.');
    else read.number(shape.roundM, `${path}.roundM`, 0, Math.min(...(shape.box as number[])) / 2);
  }
  if (shape.only !== undefined) read.oneOf(shape.only, `${path}.only`, ['seen', 'touch']);
}

/** The same for what is described in the scene and for the `item` of an element, once its params have their values. */
function checkThing(read: Reader, thing: Obj, path: string) {
  read.maybeText(thing.name, `${path}.name`, 80);
  read.maybeText(thing.note, `${path}.note`, 300);
  const known = read.oneOf(thing.body, `${path}.body`, BODIES);
  const moves = thing.body === 'free' || thing.body === 'held';
  read.maybe(thing.friction, `${path}.friction`, 0, 3);
  read.maybe(thing.bounce, `${path}.bounce`, 0, 1);
  read.maybe(thing.scale, `${path}.scale`, 0.01, 100);
  if (thing.upright !== undefined && typeof thing.upright !== 'boolean') read.say(`${path}.upright`, 'must be true or false.');
  const kind = read.only(thing, path, ['shapes', 'model'], 'which says what it is made of');
  if (kind === 'model') {
    read.file(thing.model, `${path}.model`, '.json');
    if (thing.massKg !== undefined) read.say(`${path}.massKg`, 'must be left out: a model has the mass of its parts.');
    return;
  }
  if (moves) read.number(thing.massKg, `${path}.massKg`, ...LIMITS.kg);
  else if (known && thing.massKg !== undefined) read.say(`${path}.massKg`, `must be left out: what is "${thing.body as string}" has no weight here.`);
  if (kind !== 'shapes') return;
  const shapes = read.list(thing.shapes, `${path}.shapes`, LIMITS.shapes);
  if (shapes.length === 0) read.say(`${path}.shapes`, 'must have at least one shape.');
  shapes.forEach((shape, i) => checkShape(read, shape, `${path}.shapes[${i}]`));
  const solid = shapes.some((shape) => (shape as Shape | null)?.only !== 'seen');
  if (known && thing.body !== 'ghost' && !solid) read.say(`${path}.shapes`, 'are all `only: "seen"`: nothing could touch it. Add a shape with `only: "touch"`, or make it a "ghost".');
}

function checkRoom(read: Reader, value: unknown, path: string) {
  const room = read.object(value, path, ['sizeM', 'walls', 'floor', 'friction', 'trim', 'openings']);
  if (!room) return;
  const sized = read.numbers(room.sizeM, `${path}.sizeM`, 'width, height, depth', 0.5, LIMITS.sideM);
  read.color(room.floor, `${path}.floor`);
  if (room.trim !== undefined) read.color(room.trim, `${path}.trim`);
  read.maybe(room.friction, `${path}.friction`, 0, 3);
  const walls = room.walls === undefined ? {} : read.object(room.walls, `${path}.walls`, WALLS);
  for (const [side, color] of Object.entries(walls ?? {})) read.color(color, `${path}.walls.${side}`);
  read.list(room.openings, `${path}.openings`, LIMITS.openings).forEach((one, i) => {
    const at = `${path}.openings[${i}]`;
    const opening = read.object(one, at, ['wall', 'atM', 'sizeM', 'pane']);
    if (!opening) return;
    const wall = read.oneOf(opening.wall, `${at}.wall`, WALLS) ? (opening.wall as WallSide) : null;
    if (wall && walls && walls[wall] === undefined) read.say(`${at}.wall`, `is the ${wall} wall, which the room does not have.`);
    if (opening.pane !== undefined) read.color(opening.pane, `${at}.pane`);
    const placed = read.numbers(opening.atM, `${at}.atM`, 'along the wall, lower edge', -LIMITS.farM, LIMITS.farM) && read.numbers(opening.sizeM, `${at}.sizeM`, 'width, height', 0.02, LIMITS.sideM);
    if (!wall || !placed || !sized) return;
    const [width, height, depth] = room.sizeM as Vec3;
    const [along, bottom] = opening.atM as [number, number];
    const [wide, high] = opening.sizeM as [number, number];
    if (Math.abs(along) + wide / 2 > (wall === 'back' || wall === 'front' ? width : depth) / 2 || bottom < 0 || bottom + high > height) read.say(at, `goes over the edge of the ${wall} wall.`);
  });
}

function checkCamera(read: Reader, value: unknown, path: string) {
  const camera = read.object(value, path, ['fromM', 'lookAtM']);
  if (!camera) return;
  if (!read.vector(camera.fromM, `${path}.fromM`) || !read.vector(camera.lookAtM, `${path}.lookAtM`)) return;
  const [from, to] = [camera.fromM as Vec3, camera.lookAtM as Vec3];
  if (Math.hypot(...from.map((value, i) => value - to[i]!)) < 0.05) read.say(path, 'must look at something that is not where it stands.');
}

const EVENT_FIELDS = { move: ['toM', 'turnDeg', 'forS'], drop: [], push: ['impulseNs', 'atM'], launch: ['toM', 'overM'], camera: ['forS'] } as const;

/** Everything of a scene but its name and its drafts. A place has `ids` from the start: those of what is tried. */
function checkPlay(read: Reader, scene: Obj, path: string, ids = new Set<unknown>()) {
  const isPlace = ids.size > 0;
  const items = read.list(scene.items, `${path}items`, LIMITS.items);
  if (items.length === 0 && !isPlace) read.say(`${path}items`, 'must have at least one item.');
  items.forEach((one, i) => {
    const at = `${path}items[${i}]`;
    const used = typeof one === 'object' && one !== null && 'use' in one;
    const item = read.object(one, at, used ? ['id', 'use', 'with', 'name', 'atM', 'turnDeg'] : ['id', 'atM', 'turnDeg', ...THING_FIELDS, 'use']);
    if (!item) return;
    read.name(item.id, `${at}.id`);
    if (isPlace && item.id === OBJECT) read.say(`${at}.id`, `"${OBJECT}" is the name of what is tried here: take another one.`);
    else if (ids.has(item.id)) read.say(`${at}.id`, `${quoted(item.id)} is used twice.`);
    if (GROUND.includes(item.id as string)) read.say(`${at}.id`, `${quoted(item.id)} is the name of what the room has: take another one.`);
    ids.add(item.id);
    read.maybeVector(item.atM, `${at}.atM`);
    read.maybeVector(item.turnDeg, `${at}.turnDeg`, 360);
    if (!used) return checkThing(read, item, at);
    read.maybeText(item.name, `${at}.name`, 80);
    if (typeof item.use !== 'string' || !(LIBRARY_REF.test(item.use) || NAME.test(item.use))) read.say(`${at}.use`, `must be "name@version" for the library, or the name of a draft in \`elements\`, and is ${quoted(item.use)}.`);
  });
  const lights = new Set<unknown>();
  read.list(scene.lights, `${path}lights`, LIMITS.lights).forEach((one, i) => {
    const at = `${path}lights[${i}]`;
    const light = read.object(one, at, ['id', 'on', 'atM', 'kelvin', 'lumens']);
    if (!light) return;
    read.name(light.id, `${at}.id`);
    if (lights.has(light.id)) read.say(`${at}.id`, `${quoted(light.id)} is used twice.`);
    lights.add(light.id);
    if (light.on !== undefined) known(read, ids, light.on, `${at}.on`);
    read.vector(light.atM, `${at}.atM`);
    read.number(light.kelvin, `${at}.kelvin`, 1700, 20000);
    read.number(light.lumens, `${at}.lumens`, 0, 20000);
  });

  checkScript(read, scene, path, ids);
  if (scene.room !== undefined) checkRoom(read, scene.room, `${path}room`);
  if (scene.camera !== undefined) checkCamera(read, scene.camera, `${path}camera`);
  read.maybe(scene.daylight, `${path}daylight`, 0, 1);
  read.maybe(scene.durationS, `${path}durationS`, 0.5, LIMITS.lastEventS);
}

function known(read: Reader, ids: ReadonlySet<unknown>, value: unknown, at: string) {
  if (ids.has(value) && typeof value === 'string') return;
  read.say(at, `${quoted(value)} is not the id of an item. They are ${[...ids].map(String).slice(0, 20).join(', ').slice(0, 300)}.`);
}

/** What happens and what is expected, with these items. */
function checkScript(read: Reader, script: Obj, path: string, ids: ReadonlySet<unknown>) {
  read.list(script.events, `${path}events`, LIMITS.events).forEach((one, i) => {
    const at = `${path}events[${i}]`;
    const verb = VERBS.find((name) => typeof one === 'object' && one !== null && name in one);
    const event = read.object(one, at, ['atS', ...VERBS, ...(verb ? EVENT_FIELDS[verb] : [])]);
    if (!event) return;
    read.number(event.atS, `${at}.atS`, 0, LIMITS.lastEventS);
    const only = read.only(event, at, VERBS, 'which says what happens');
    if (!only) return;
    if (only === 'camera') {
      checkCamera(read, event.camera, `${at}.camera`);
      return read.maybe(event.forS, `${at}.forS`, 0, LIMITS.moveS);
    }
    known(read, ids, event[only], `${at}.${only}`);
    if (only === 'move') {
      read.vector(event.toM, `${at}.toM`);
      read.maybeVector(event.turnDeg, `${at}.turnDeg`, 360);
      read.number(event.forS, `${at}.forS`, 0.05, LIMITS.moveS);
    }
    if (only === 'push') {
      read.vector(event.impulseNs, `${at}.impulseNs`, LIMITS.impulseNs);
      read.maybeVector(event.atM, `${at}.atM`);
    }
    if (only === 'launch') {
      read.vector(event.toM, `${at}.toM`);
      read.number(event.overM, `${at}.overM`, 0.01, LIMITS.overM);
    }
  });

  read.list(script.expect, `${path}expect`, LIMITS.expect).forEach((one, i) => {
    const at = `${path}expect[${i}]`;
    const measured = typeof one === 'object' && one !== null && 'measure' in one;
    const wanted = read.object(one, at, measured ? ['item', 'label', 'measure', 'most', 'least'] : ['item', 'label', 'check', 'on']);
    if (!wanted) return;
    known(read, ids, wanted.item, `${at}.item`);
    read.maybeText(wanted.label, `${at}.label`, 120);
    if (measured) {
      read.oneOf(wanted.measure, `${at}.measure`, Object.keys(MEASURES));
      if (wanted.most === undefined && wanted.least === undefined) read.say(at, 'must have `most` or `least`.');
      read.maybe(wanted.most, `${at}.most`, 0, 1000);
      read.maybe(wanted.least, `${at}.least`, 0, 1000);
      return;
    }
    if (!read.oneOf(wanted.check, `${at}.check`, CHECKS)) return;
    const place = wanted.check === 'stays-on' || wanted.check === 'ends-on';
    if (place) {
      if (wanted.on !== 'floor') known(read, ids, wanted.on, `${at}.on`);
    } else if (wanted.on !== undefined) read.say(`${at}.on`, `goes with stays-on and ends-on, not with ${wanted.check as string}.`);
    if (place && wanted.on === wanted.item) read.say(`${at}.on`, 'must be another item.');
  });
}

/** Where what is tried stands, in a place or over that of the library. */
function checkStand(read: Reader, value: unknown, path: string, ids: ReadonlySet<unknown> | null) {
  const stand = read.object(value, path, ['on', 'atM', 'turnDeg']);
  if (!stand) return;
  if (typeof stand.on !== 'string') read.say(`${path}.on`, 'must be the id of what it stands on, or "floor".');
  else if (stand.on === OBJECT) read.say(`${path}.on`, 'must be another item.');
  else if (ids && stand.on !== 'floor') known(read, ids, stand.on, `${path}.on`);
  read.vector(stand.atM, `${path}.atM`);
  if (stand.turnDeg !== undefined && read.vector(stand.turnDeg, `${path}.turnDeg`, 360) && ((stand.turnDeg as Vec3)[0] !== 0 || (stand.turnDeg as Vec3)[2] !== 0)) {
    read.say(`${path}.turnDeg`, 'must be [0, degrees, 0]: a model stands as it was built.');
  }
}

function checkDrafts(read: Reader, value: unknown, path: string) {
  if (value === undefined) return;
  const drafts = read.object(value, path, Object.keys((value as Obj | null) ?? {})) ?? {};
  if (Object.keys(drafts).length > LIMITS.elements) read.say(path, `has more than ${LIMITS.elements} drafts.`);
  for (const [name, draft] of Object.entries(drafts)) {
    if (!NAME.test(name)) read.say(`${path}.${name.slice(0, 40)}`, 'must have a short name of a-z, 0-9, - and _.');
    checkElement(read, draft, `${path}.${name.slice(0, 40)}`);
  }
}

const PLACE_FIELDS = ['name', 'why', 'description', 'rights', 'params', 'room', 'daylight', 'camera', 'elements', 'items', 'lights', 'object'];

function checkPlaceFile(read: Reader, place: Obj, path: string) {
  read.text(place.name, `${path}.name`, 80);
  read.maybeText(place.why, `${path}.why`, 200);
  read.maybeText(place.description, `${path}.description`, 500);
  read.maybeText(place.rights, `${path}.rights`, 200);
  checkDrafts(read, place.elements, `${path}.elements`);
  checkPlay(read, place, `${path}.`, new Set([OBJECT]));
  const ids = new Set((Array.isArray(place.items) ? place.items : []).map((item) => (item as Obj | null)?.id));
  checkStand(read, place.object, `${path}.object`, ids);
}

/** Checks the form of a place, and throws a `SceneError` with all that is wrong. Its params, if it has some, are put in with the values they have by default. */
export function checkPlace(value: unknown, path: string): void {
  const read = new Reader();
  if (typeof value === 'object' && value !== null && 'use' in value) {
    const use = read.object(value, path, ['use', 'with', 'why', 'object'])!;
    if (typeof use.use !== 'string' || !LIBRARY_REF.test(use.use)) read.say(`${path}.use`, `must be "name@version", a place of the library, and is ${quoted(use.use)}.`);
    read.maybeText(use.why, `${path}.why`, 200);
    if (use.object !== undefined) checkStand(read, use.object, `${path}.object`, null);
  } else {
    const place = read.object(value, path, PLACE_FIELDS);
    if (place) {
      checkParams(read, place.params, `${path}.params`);
      if (read.problems.length === 0) checkPlaceFile(read, fillIn(place, (place.params as Record<string, Param>) ?? {}, {}, (name, at) => read.say(`${path}${at}`, `"$${name}" is not one of its params.`)), path);
    }
  }
  read.finish();
}

const ELEMENT_FIELDS = ['name', 'description', 'rights', 'params', 'item', 'place', 'example'];
const EXAMPLE_FIELDS = ['room', 'items', 'events', 'expect', 'camera', 'durationS'];

function checkParams(read: Reader, value: unknown, path: string) {
  if (value === undefined) return;
  const params = read.object(value, path, Object.keys((value as Obj | null) ?? {})) ?? {};
  if (Object.keys(params).length > LIMITS.params) read.say(path, `has more than ${LIMITS.params} entries.`);
  for (const [name, one] of Object.entries(params)) {
    const at = `${path}.${name.slice(0, 40)}`;
    if (!PARAM_NAME.test(name)) read.say(at, 'must have a name of letters and numbers.');
    const isNumber = typeof (one as Param | null)?.default === 'number';
    const param = read.object(one, at, isNumber ? ['default', 'min', 'max', 'unit', 'description'] : ['default', 'description']);
    if (!param) continue;
    read.maybeText(param.description, `${at}.description`, 200);
    if (!isNumber) {
      read.color(param.default, `${at}.default`);
      continue;
    }
    read.maybeText(param.unit, `${at}.unit`, 12);
    if (read.number(param.min, `${at}.min`, -1e6, 1e6) && read.number(param.max, `${at}.max`, param.min as number, 1e6)) read.number(param.default, `${at}.default`, param.min as number, param.max as number);
  }
}

function checkElement(read: Reader, value: unknown, path: string, more: string[] = []): ElementDef | null {
  const element = read.object(value, path, [...ELEMENT_FIELDS, ...more]);
  if (!element) return null;
  const before = read.problems.length;
  read.text(element.name, `${path}.name`, 80);
  read.text(element.description, `${path}.description`, 500);
  read.maybeText(element.rights, `${path}.rights`, 200);
  checkParams(read, element.params, `${path}.params`);
  if (more.includes('grip') && element.grip !== undefined) {
    read.only(element, path, ['item', 'place', 'grip'], 'a thing, a whole place or a grip');
    checkGrip(element.grip, `${path}.grip`, (at, problem) => read.say(at, `${problem}.`));
    return element as unknown as ElementDef;
  }
  const kind = read.only(element, path, ['item', 'place'], 'a thing or a whole place');
  if (!kind || !read.object(element[kind], `${path}.${kind}`, kind === 'item' ? THING_FIELDS : PLACE_FIELDS.filter((name) => !['name', 'description', 'rights', 'params'].includes(name)))) return null;
  if (element.example !== undefined) read.object(element.example, `${path}.example`, EXAMPLE_FIELDS);
  if (read.problems.length > before) return null;
  const def = element as unknown as ElementDef;
  const filled = withValues(def, {}, (name, at) => read.say(`${path}.${kind}${at}`, `"$${name}" is not one of its params.`));
  if (kind === 'item') checkThing(read, filled, `${path}.item`);
  else checkPlaceFile(read, { name: def.name, ...filled }, `${path}.place`);
  return def;
}

/** The `item` or the `place` of an element, each `"$name"` replaced by its value. */
const withValues = ({ params = {}, item, place }: ElementDef, values: Record<string, ParamValue>, unknown: (name: string, at: string) => void): Obj => fillIn((item ?? place)!, params, values, unknown);

function fillIn(whole: Obj, params: Record<string, Param>, values: Record<string, ParamValue>, unknown: (name: string, at: string) => void): Obj {
  const put = (value: unknown, at: string): unknown => {
    if (typeof value === 'string' && value.startsWith('$')) {
      const name = value.slice(1);
      if (Object.hasOwn(params, name)) return Object.hasOwn(values, name) ? values[name] : params[name]!.default;
      unknown(name.slice(0, 40), at);
      return value;
    }
    if (Array.isArray(value)) return value.map((one, i) => put(one, `${at}[${i}]`));
    if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, put(one, `${at}.${key}`)]));
    return value;
  };
  // What the params are is not to be filled in.
  const { params: _params, ...rest } = whole;
  return put(rest, '') as Obj;
}

function fromJson(text: string, file: string): unknown {
  if (new TextEncoder().encode(text).length > LIMITS.text) throw new SceneError([`${file}: is too large, at most ${LIMITS.text / 1024} KiB.`]);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new SceneError([`${file}: is not valid JSON. ${placeOf(error, text)}`.trim()]);
  }
}

/** Where the parser stopped. Its message quotes the file, so only the place is told. */
function placeOf(error: unknown, text: string): string {
  const at = /position (\d+)/.exec(String(error))?.[1];
  if (at === undefined) return '';
  const lines = text.slice(0, Number(at)).split('\n');
  return `See line ${lines.length}, column ${lines.at(-1)!.length + 1}.`;
}

/** Checks the form of a `scene.json`, and throws a `SceneError` with all that is wrong. */
export function parseScene(text: string): SceneFile {
  const read = new Reader();
  const scene = read.object(fromJson(text, SCENE_FILE), 'the scene', ['schemaVersion', 'id', 'name', 'description', 'room', 'daylight', 'camera', 'elements', 'items', 'lights', 'events', 'expect', 'durationS']);
  if (scene) {
    read.oneOf(scene.schemaVersion, 'schemaVersion', ['1.0']);
    read.name(scene.id, 'id');
    read.text(scene.name, 'name', 80);
    read.maybeText(scene.description, 'description', 500);
    checkDrafts(read, scene.elements, 'elements');
    checkPlay(read, scene, '');
  }
  read.finish();
  return scene as unknown as SceneFile;
}

/** Checks an `element.json` of the library. */
export function parseElement(text: string, ref: { id: string; version: number }): LibraryElement {
  const [read, file] = [new Reader(), `${ref.id}@${ref.version}`];
  const element = fromJson(text, file) as LibraryElement;
  checkElement(read, element, file, ['schemaVersion', 'id', 'version', 'grip']);
  if (read.problems.length === 0 && (element.id !== ref.id || element.version !== ref.version)) read.say(file, 'is not the element its folder says.');
  read.finish();
  return element;
}

/** An element on a stage of its own: its example. */
export const exampleScene = (id: string, { name, description, rights, params, item, place, example }: ElementDef): SceneFile => ({
  schemaVersion: '1.0', id, name, description, elements: { [id]: { name, description, rights, params, ...(item ? { item } : { place }) } }, items: [], ...example,
});

/** What the library has to give before a scene can be made. */
export const refsOf = ({ items }: Pick<SceneFile, 'items'>): string[] => [...new Set(items.flatMap((item) => ('use' in item && libraryRef(item.use) ? [item.use] : [])))];

/** Where an item came from. */
export type Origin = { use: string; name: string; /** Null for a draft. */ version: number | null; values: { name: string; value: ParamValue; unit?: string }[] };
export type ResolvedItem = Thing & { id: string; name: string; atM: Vec3; turnDeg: Vec3; /** Where its files are, from the scene. */ folder: string; from?: Origin };
export type ResolvedScene = Omit<SceneFile, 'items' | 'elements'> & { items: ResolvedItem[]; lights: SceneLight[]; events: SceneEvent[]; expect: Expected[] };

export const elementFolder = ({ id, version }: { id: string; version: number }): string => `${LIBRARY}${id}/${version}/`;

const nameFrom = (id: string) => id.charAt(0).toUpperCase() + id.slice(1).replaceAll(/[-_]/g, ' ');

/** The values given to the params of an element. */
function valuesOf(read: Reader, params: Record<string, Param>, given: unknown, path: string): Record<string, ParamValue> {
  const values = given === undefined ? {} : ((read.object(given, path, Object.keys(params)) as Record<string, ParamValue> | null) ?? {});
  for (const [name, value] of Object.entries(values)) {
    const param = Object.hasOwn(params, name) ? params[name]! : null;
    if (!param) continue;
    if ('min' in param) read.number(value, `${path}.${name}`, param.min, param.max);
    else read.color(value, `${path}.${name}`);
  }
  return values;
}

/** A place with the values of its params, and what a scene says over that of the library. */
export function resolvePlace(place: Place, library: ReadonlyMap<string, LibraryElement>, within: string): PlaceFile {
  const read = new Reader(within);
  if (!('use' in place)) return fillIn(place as unknown as Obj, place.params ?? {}, {}, () => {}) as unknown as PlaceFile;
  const def = library.get(place.use);
  if (!def?.place) throw new SceneError([`${within}use: ${place.use} is ${def ? `a ${def.grip ? 'grip' : 'thing'}, and not a place to stand in` : 'not in the library'}.`]);
  const filled = { name: def.name, description: def.description, ...withValues(def, valuesOf(read, def.params ?? {}, place.with, 'with'), () => {}) };
  read.finish();
  checkPlaceFile(read, filled, place.use);
  const result = { ...filled, ...(place.why !== undefined && { why: place.why }), ...(place.object && { object: place.object }) } as unknown as PlaceFile;
  if (place.object) checkStand(read, place.object, 'object', new Set(result.items.map(({ id }) => id)));
  read.finish();
  return result;
}

/** A place as a scene: the model is one of its items. */
export const sceneOfPlace = ({ name, room, daylight, camera, elements, items, lights, object: { atM, turnDeg } }: PlaceFile, modelName: string): SceneFile => ({
  schemaVersion: '1.0', id: 'place', name, room, daylight, camera, elements, lights,
  items: [...items, { id: OBJECT, name: modelName, body: 'free', model: 'assembly.json', atM, turnDeg }],
});

/** Checks what happens in a place, and what is expected there: its items are known by now. */
export function checkPlaceScript(script: Pick<SceneFile, 'events' | 'expect'>, items: ResolvedItem[], within: string): void {
  const read = new Reader(within);
  checkScript(read, script, '', new Set(items.map(({ id }) => id)));
  if (read.problems.length === 0) checkMeaning(read, script, items);
  read.finish();
}

/** What is let go can be thrown, and what is thrown can be pushed: at the same second, this is the order, and not that of the file. */
const FIRST = (event: SceneEvent): number => ('drop' in event ? 0 : 'launch' in event ? 1 : 2);
export const inOrder = (events: SceneEvent[]): SceneEvent[] => [...events].sort((a, b) => a.atS - b.atS || FIRST(a) - FIRST(b));

/** Puts every element in its place, then checks what only shows once all is known: who can be moved, dropped or pushed, and when. */
export function resolveScene(scene: SceneFile, library: ReadonlyMap<string, LibraryElement>, within = ''): ResolvedScene {
  const read = new Reader(within);
  const items = scene.items.map((item, i): ResolvedItem => {
    const at = `items[${i}]`;
    const placed = { id: item.id, atM: item.atM ?? ([0, 0, 0] as Vec3), turnDeg: item.turnDeg ?? ([0, 0, 0] as Vec3) };
    if (!('use' in item)) return { ...item, ...placed, name: item.name ?? nameFrom(item.id), folder: '' };
    const ref = libraryRef(item.use);
    const drafts = scene.elements ?? {};
    const def = ref ? library.get(item.use) : Object.hasOwn(drafts, item.use) ? drafts[item.use] : undefined;
    if (!def) {
      read.say(`${at}.use`, ref ? `${item.use} is not in the library.` : `"${item.use}" is not a draft in \`elements\`. For the library, add the version: "${item.use}@1".`);
      return { ...placed, name: item.id, body: 'ghost', folder: '' };
    }
    if (!def.item) {
      read.say(`${at}.use`, `${item.use} is a ${def.grip ? 'grip for a hand' : 'whole place'}, and not a thing to put in one.`);
      return { ...placed, name: item.id, body: 'ghost', folder: '' };
    }
    const params = def.params ?? {};
    const values = valuesOf(read, params, item.with, `${at}.with`);
    const before = read.problems.length;
    const thing = withValues(def, values, () => {});
    // Its form was checked with the values it has by default.
    if (Object.keys(values).length > 0) checkThing(read, thing, `${at} (${item.use})`);
    const from: Origin = {
      use: item.use, name: def.name, version: ref?.version ?? null,
      values: Object.entries(params).map(([name, param]) => ({ name, value: Object.hasOwn(values, name) ? values[name]! : param.default, ...('min' in param && param.unit !== undefined && { unit: param.unit }) })),
    };
    return { ...(read.problems.length === before ? (thing as Thing) : { body: 'ghost' }), ...placed, name: item.name ?? (thing.name as string | undefined) ?? def.name, folder: ref ? elementFolder(ref) : '', from };
  });
  if (read.problems.length === 0) checkMeaning(read, scene, items);
  read.finish();
  const { elements: _drafts, ...rest } = scene;
  return { ...rest, items, lights: scene.lights ?? [], events: inOrder(scene.events ?? []), expect: scene.expect ?? [] };
}

function checkMeaning(read: Reader, { events = [], expect = [] }: Pick<SceneFile, 'events' | 'expect'>, items: ResolvedItem[]) {
  const shapes = items.reduce((sum, item) => sum + (item.shapes?.length ?? 0), 0);
  if (shapes > LIMITS.allShapes) read.say('items', `have ${shapes} shapes together, and ${LIMITS.allShapes} is the most.`);
  const files = new Set(items.flatMap(({ folder, shapes = [], model }) => [...shapes.flatMap(({ glb }) => (glb ? [folder + glb] : [])), ...(model ? [folder + model] : [])]));
  if (files.size > LIMITS.meshFiles) read.say('items', `use ${files.size} files, and ${LIMITS.meshFiles} is the most.`);
  const bodyOf = (id: string): BodyKind => items.find((item) => item.id === id)!.body;
  const droppedAt = new Map<string, number>();
  for (const event of events) if ('drop' in event) droppedAt.set(event.drop, Math.min(event.atS, droppedAt.get(event.drop) ?? Infinity));
  events.forEach((event, i) => {
    const at = `events[${i}]`;
    if ('drop' in event && bodyOf(event.drop) !== 'held') read.say(`${at}.drop`, `"${event.drop}" is ${bodyOf(event.drop)}: only what is "held" can be dropped.`);
    if ('move' in event) {
      const body = bodyOf(event.move);
      if (body !== 'held' && body !== 'ghost') read.say(`${at}.move`, `"${event.move}" is ${body}: only what is "held" or a "ghost" can be moved. Use push or launch for what is "free".`);
      else if (event.atS + event.forS > (droppedAt.get(event.move) ?? Infinity) + 1e-9) read.say(`${at}.move`, `"${event.move}" is dropped at ${droppedAt.get(event.move)} s, before this move ends.`);
    }
    const verb = 'push' in event ? 'push' : 'launch' in event ? 'launch' : null;
    if (!verb) return;
    const id = 'push' in event ? event.push : 'launch' in event ? event.launch : '';
    const body = bodyOf(id);
    if (body === 'fixed' || body === 'ghost') read.say(`${at}.${verb}`, `"${id}" is ${body}: only what is "free" can be pushed.`);
    if (body === 'held' && event.atS < (droppedAt.get(id) ?? Infinity)) read.say(`${at}.${verb}`, `"${id}" is still held at ${event.atS} s: drop it first.`);
  });
  expect.forEach((one, i) => {
    const body = bodyOf(one.item);
    if (body === 'fixed' || body === 'ghost') read.say(`expect[${i}].item`, `"${one.item}" is ${body}: it does not fall or tip, so there is nothing to expect of it.`);
    if ('on' in one && one.on !== undefined && one.on !== 'floor' && bodyOf(one.on) === 'ghost') read.say(`expect[${i}].on`, `"${one.on}" is a ghost: nothing can stand on it.`);
  });
}
