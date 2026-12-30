/** The crowd: a scenario played by fifty people who do it each in their own way, in Box3D and in the beam model. */

import type { Box3D } from 'box3d-wasm/standard';
import { jointTarget, type LoadZone, type Manifest, type TryAction, type TryScenario, type Vec3, type WallMaterialId } from '../model/assemblySchema';
import { placeFor, type LoadedPlace } from '../model/loadPlace';
import { OBJECT, type SceneEvent } from '../model/sceneFile';
import { createWorkshopWorld, loadBox3D, STEP_S } from './box3dWorld';
import { beamFor, computeNudgeImpulse, movingPartsAbove, shakePulses, weightLayout, type Weight } from './physicsSetup';
import { FELL_M, type Tried } from './scenarioRunner';
import { tiltStatus } from './tilt';

export const CROWD_SIZE = 50;

export type CrowdRun = {
  /** From 1. */
  id: number;
  loadKg: number;
  /** The largest lean of a run that stands. One that falls is stopped there: how far it goes on is not measured. */
  tiltDeg: number | null;
  /** It stands, and the loaded panel holds. */
  passed: boolean;
  /** What went wrong. */
  how?: 'fell' | 'came off the wall' | 'broke';
};
export type CrowdResult = {
  total: number;
  passed: number;
  failed: number;
  survivalPct: number;
  /** Of the runs that stand. Null when none does. */
  worstTiltDeg: number | null;
  /** `Infinity` when the scenario has no load. */
  minSafetyFactor: number;
  runs: CrowdRun[];
  /** Why some failed, in words, and how many of them: these were played again with one thing as the scenario has it. */
  why?: string;
};

/** What one of them does. */
export type Variation = {
  loadKg: number;
  /** From the middle of the zone, along X and Z. */
  offsetM: [number, number];
  /** Of the strongest shove of the scenario. */
  impulse: Vec3;
  /** Each shove goes the way that the scenario gives it, or is as strong as there. */
  written?: { way?: true; strength?: true };
  /** Where each joint is at the start: anywhere, but for those the scenario moves, which start as in the scenario. */
  openings: Record<string, number>;
  /** How far the scenario then really sends those, in meters or radians, when it opens them all the way. */
  travel: Record<string, { open: number; closed: number }>;
  /** What happens in its place. */
  events: EventVariation;
  /** What of that is as in the scenario all the same: an event by its number in there, a mass by its item. */
  kept?: ReadonlySet<string>;
};
export type EventVariation = {
  /** All of it, sooner or later. */
  shiftS: number;
  /** Aside from where things come down, or are carried to, along X and Z: a share of `LANDS_M` or `CARRIED_M`. */
  aside: [number, number];
  /** Compared with the scenario: how high things jump, how much they weigh, how strong they are pushed. */
  high: number;
  mass: number;
  strong: number;
  /** How far from its way a push goes, about Y. */
  turnDeg: number;
};
/** In `kept`: one thing about one event, or one item. */
type Aspect = 'aim' | 'high' | 'push' | 'mass';
const keyOf = (aspect: Aspect, of: number | string) => `${aspect} ${of}`;

type Options = { seed?: number; total?: number };

/** Around the scenario: how much more or less, and how far from the middle. */
const LOAD_SHARE = 0.25;
const OFFSET_M = 0.04;
/** The strongest shove, compared with the one of the scenario. */
const PUSH_SHARE = 1.25;
/** Nobody pulls out, or pushes in, quite as far as the slide goes: what may be missing, as a share of the travel. */
const SHORT_OF_OPEN = 0.2;
const SHORT_OF_CLOSED = 0.1;
/** What happens in the place: how far from where it was to land or to be carried, how much more or less, how far aside and when. */
const LANDS_M = 0.04;
const CARRIED_M = 0.02;
const HIGH_SHARE = 0.2;
const MASS_SHARE = 0.25;
const STRONG_SHARE = 0.25;
const ASIDE_DEG = 20;
const SHIFT_S = 0.2;
/** Its draws are its own: a scenario where nothing happens keeps the crowd it had. */
const EVENTS_SEED = 0x5eed;
/** Of the runs that fail, how many are played again with each change, to know which one to try on all. */
const LOOKED_AT = 5;
/** Someone bumps into a load of a scenario without a shove, once it is at rest. */
const BUMP_AFTER_S = 0.5;
/** After the last action: the time to fall or to come back. */
const SETTLE_S = 3;
/** The page draws a frame after this many runs. */
const BREATH = 5;

/** Numbers from 0 to 1 that only depend on the seed (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const zoneOf = (manifest: Manifest, zoneId?: string): LoadZone => manifest.loadZones.find(({ id }) => zoneId === undefined || id === zoneId)!;

type Nominal = {
  /** The heaviest load. */
  loadKg: number;
  /** The strongest shove, in N s and as the scenario writes it. */
  pushNs: number;
  multiplier: number;
  /** The way of that shove. Null for a bump that the scenario does not have. */
  way: Vec3 | null;
  /** What everybody does, in order. */
  actions: TryAction[];
};

function nominalOf(manifest: Manifest, scenario: TryScenario): Nominal {
  const actions = [...scenario.actions].sort((a, b) => a.atS - b.atS);
  const [heaviest] = actions.flatMap((action) => (action.kind === 'set-load' && action.loadKg > 0 ? [action] : [])).sort((a, b) => b.loadKg - a.loadKg);
  const loadKg = heaviest?.loadKg ?? 0;
  const excludeParts = heaviest && movingPartsAbove(manifest, zoneOf(manifest, heaviest.zoneId));
  const [strongest] = actions.flatMap((action) => (action.kind === 'push' ? [{ multiplier: action.multiplier ?? 1, direction: action.direction ?? 'side' }] : [])).sort((a, b) => b.multiplier - a.multiplier);
  if (strongest) {
    const { multiplier, direction } = strongest;
    const impulse = computeNudgeImpulse(manifest, direction, { excludeParts, multiplier });
    const pushNs = computeNudgeImpulse(manifest, 'side', { excludeParts, multiplier })[0];
    return { loadKg, pushNs, way: impulse.map((value) => value / Math.hypot(...impulse)) as Vec3, multiplier, actions };
  }
  if (!heaviest) return { loadKg, pushNs: 0, way: null, multiplier: 1, actions };
  // Nobody pushes, but there is a load that can fall: bump while that load is still on the piece, never after it is cleared.
  const cleared = actions.find((action) => action.kind === 'set-load' && action.atS > heaviest.atS && action.loadKg <= 0);
  const bumpAtS = cleared ? heaviest.atS + Math.min(BUMP_AFTER_S, (cleared.atS - heaviest.atS) / 2) : heaviest.atS + BUMP_AFTER_S;
  const bump: TryAction = { atS: bumpAtS, kind: 'push' };
  return { loadKg, pushNs: shakePulses(manifest, loadKg, { excludeParts })[0]!.impulse[0], way: null, multiplier: 1, actions: [...actions, bump].sort((a, b) => a.atS - b.atS) };
}

export function crowdVariations(manifest: Manifest, scenario: TryScenario, { seed = 1, total = CROWD_SIZE }: Options = {}): Variation[] {
  const random = randomFrom(seed);
  const around = (reach: number) => (random() * 2 - 1) * reach;
  const randomEvent = randomFrom(seed ^ EVENTS_SEED);
  const aroundEvent = (reach: number) => (randomEvent() * 2 - 1) * reach;
  const { loadKg, pushNs, actions } = nominalOf(manifest, scenario);
  const { joints } = manifest;
  const moved = new Set(actions.flatMap((action) => (action.kind === 'open-joint' || action.kind === 'close-joint' ? [action.jointId] : [])));
  return Array.from({ length: total }, () => {
    const load = loadKg * (1 + around(LOAD_SHARE));
    const offsetM: [number, number] = [around(OFFSET_M), around(OFFSET_M)];
    const strength = random() * PUSH_SHARE * pushNs;
    const angle = random() * Math.PI * 2;
    return {
      loadKg: load,
      offsetM,
      impulse: [Math.cos(angle) * strength, 0, Math.sin(angle) * strength],
      openings: Object.fromEntries(joints.map(({ id, minM, maxM, defaultM }) => [id, moved.has(id) ? defaultM : minM + random() * (maxM - minM)])),
      travel: Object.fromEntries(
        joints.filter(({ id }) => moved.has(id)).map(({ id, minM, maxM }) => [id, { open: maxM - random() * SHORT_OF_OPEN * (maxM - minM), closed: minM + random() * SHORT_OF_CLOSED * (maxM - minM) }]),
      ),
      events: { shiftS: aroundEvent(SHIFT_S), aside: [aroundEvent(1), aroundEvent(1)], high: 1 + aroundEvent(HIGH_SHARE), mass: 1 + aroundEvent(MASS_SHARE), strong: 1 + aroundEvent(STRONG_SHARE), turnDeg: aroundEvent(ASIDE_DEG) },
    };
  });
}

/** What happens in a place, for one of them. The camera does what it did, and one thing still comes after the other. */
function eventsWith(events: readonly SceneEvent[], { events: { shiftS, aside, high, strong, turnDeg }, kept }: Variation): SceneEvent[] {
  // Nothing starts before the play does.
  const byS = Math.max(shiftS, -Math.min(...events.map(({ atS }) => atS)));
  const isKept = (aspect: Aspect, i: number) => kept?.has(keyOf(aspect, i)) === true;
  const beside = ([x, y, z]: Vec3, reachM: number, i: number): Vec3 => (isKept('aim', i) ? [x, y, z] : [x + aside[0] * reachM, y, z + aside[1] * reachM]);
  const [cos, sin] = [Math.cos((turnDeg * Math.PI) / 180), Math.sin((turnDeg * Math.PI) / 180)];
  return events.map((event, i) => {
    if ('camera' in event) return event;
    const atS = event.atS + byS;
    if ('launch' in event) return { ...event, atS, toM: beside(event.toM, LANDS_M, i), overM: isKept('high', i) ? event.overM : event.overM * high };
    if ('move' in event) return { ...event, atS, toM: beside(event.toM, CARRIED_M, i) };
    if (!('push' in event) || isKept('push', i)) return { ...event, atS };
    const [x, y, z] = event.impulseNs;
    return { ...event, atS, impulseNs: [strong * (x * cos + z * sin), strong * y, strong * (z * cos - x * sin)] };
  });
}

/** Of what happens in a place, what the physics feels, by what is done to it. */
function happensIn(scenario: TryScenario, place: LoadedPlace | null) {
  const events = (scenario.events ?? []).filter((event) => !('camera' in event));
  const bodyOf = (id: string) => place?.items.find((item) => item.id === id);
  const ids = (pick: (event: SceneEvent) => string | undefined) => [...new Set(events.flatMap((event) => pick(event) ?? []))].filter((id) => id === OBJECT || (bodyOf(id) && bodyOf(id)!.body !== 'ghost'));
  const launched = ids((event) => ('launch' in event ? event.launch : undefined));
  const carried = ids((event) => ('move' in event ? event.move : undefined));
  const pushed = ids((event) => ('push' in event ? event.push : undefined));
  const dropped = ids((event) => ('drop' in event ? event.drop : undefined));
  const all = [...new Set([...launched, ...carried, ...pushed, ...dropped])];
  const nameOf = (list: string[]) => list.map((id) => (id === OBJECT ? 'the model' : `“${bodyOf(id)!.name}”`)).join(', ');
  // The model weighs what it weighs.
  return { launched, carried, pushed, all, weighed: all.filter((id) => id !== OBJECT), nameOf };
}

const placeWith = (place: LoadedPlace, ids: readonly string[], { events: { mass: share }, kept }: Variation): LoadedPlace => ({
  ...place,
  items: place.items.map((item) =>
    ids.includes(item.id) && !kept?.has(keyOf('mass', item.id)) ? { ...item, ...(item.massKg !== undefined && { massKg: item.massKg * share }), pieces: item.pieces.map((piece) => ({ ...piece, ...(piece.massKg !== undefined && { massKg: piece.massKg * share }) })) } : item,
  ),
});

/** `1.1 to 1.2`, or `1.2`. */
const range = (values: number[], digits: number) => [...new Set([Math.min(...values), Math.max(...values)].map((value) => value.toFixed(digits)))].join(' to ');
const cm = (m: number) => `${Number((m * 100).toFixed(1))} cm`;
const percent = (share: number) => `${Math.round(share * 100)} %`;

type Change = {
  /** What is different from one to the other, and by how much. */
  bounds: string;
  /** The same run, with this as the scenario has it. */
  undo: (one: Variation) => Variation;
  /** How it was in some runs, then without the change. */
  was: (all: Variation[]) => string;
  without: string;
};

/** All that differs from run to run in a scenario, one thing at a time. */
function changesOf({ manifest, places }: Pick<Tried, 'manifest' | 'places'>, scenario: TryScenario): Change[] {
  const { loadKg, pushNs, way, actions } = nominalOf(manifest, scenario);
  const changes: Change[] = [];
  const strength = ({ impulse }: Variation) => Math.hypot(...impulse);
  if (loadKg > 0) {
    changes.push(
      { bounds: `the load, by up to ${percent(LOAD_SHARE)}`, undo: (one) => ({ ...one, loadKg }), was: (all) => `the load was ${range(all.map((one) => one.loadKg), 1)} kg, for ${loadKg} kg in the scenario`, without: 'With the load of the scenario' },
      { bounds: `its place, by up to ${cm(OFFSET_M)} each way`, undo: (one) => ({ ...one, offsetM: [0, 0] }), was: (all) => `the load was ${range(all.map(({ offsetM }) => Math.hypot(...offsetM) * 100), 1)} cm from its place`, without: 'With the load in its place' },
    );
  }
  if (pushNs > 0 && way) {
    const oneWay = new Set(actions.flatMap((action) => (action.kind === 'push' ? [action.direction ?? 'side'] : []))).size === 1;
    changes.push(
      {
        bounds: `the shove, from none to ${PUSH_SHARE} times that of the scenario`,
        undo: (one) => ({ ...one, written: { ...one.written, strength: true } }),
        was: (all) => `the shove was ${range(all.map((one) => strength(one) / pushNs), 2)} times as strong as in the scenario`, without: 'With a shove as strong as in the scenario',
      },
      {
        bounds: 'the side it comes from, all around',
        undo: (one) => ({ ...one, written: { ...one.written, way: true } }),
        was: (all) => oneWay ? `the shove went ${range(all.map((one) => (Math.acos(Math.min(1, Math.max(-1, one.impulse.reduce((sum, value, i) => sum + value * way[i]!, 0) / strength(one)))) * 180) / Math.PI), 0)}° away from that of the scenario` : 'the shoves all went one way, and not each its own',
        without: oneWay ? 'With a shove the way of the scenario' : 'With each shove the way of the scenario',
      },
    );
  } else if (pushNs > 0) {
    changes.push({ bounds: `a bump while it is loaded, of ${(PUSH_SHARE * pushNs).toFixed(1)} N·s at most, from any side`, undo: (one) => ({ ...one, impulse: [0, 0, 0] }), was: (all) => `someone bumped into it, with ${range(all.map(strength), 1)} N·s`, without: 'Without that bump' });
  }
  const moved = manifest.joints.filter(({ id }) => actions.some((action) => (action.kind === 'open-joint' || action.kind === 'close-joint') && action.jointId === id));
  const others = manifest.joints.filter((joint) => !moved.includes(joint));
  const names = (joints: typeof others) => joints.map(({ name }) => `“${name}”`).join(', ');
  if (others.length > 0) changes.push({ bounds: `how far ${names(others)} is open`, undo: (one) => ({ ...one, openings: Object.fromEntries(manifest.joints.map(({ id, defaultM }) => [id, defaultM])) }), was: () => `${names(others)} was open by another length`, without: 'Open as in the scenario' });
  if (moved.length > 0) {
    changes.push({
      bounds: `how far ${names(moved)} is moved, up to ${percent(SHORT_OF_OPEN)} short`, undo: (one) => ({ ...one, travel: Object.fromEntries(moved.map(({ id, minM, maxM }) => [id, { open: maxM, closed: minM }])) }),
      was: () => `${names(moved)} was not moved all the way`, without: 'Moved all the way',
    });
  }
  // Each by itself: what comes after a fall is not the reason for it.
  const { launched, carried, pushed, weighed, all: things, nameOf } = happensIn(scenario, placeFor({ manifest, places }, scenario));
  const keep = (key: string) => (one: Variation): Variation => ({ ...one, kept: new Set([...(one.kept ?? []), key]) });
  const far = (all: Variation[], reachM: number) => `${range(all.map(({ events: { aside } }) => Math.hypot(...aside) * reachM * 100), 1)} cm`;
  const each = (kind: 'launch' | 'move' | 'push', ids: string[], add: (i: number, name: string) => void) => {
    const own = (scenario.events ?? []).map((event) => (kind in event ? (event as Record<string, unknown>)[kind] as string : null));
    own.forEach((id, i) => {
      if (id === null || !ids.includes(id)) return;
      // The same thing may do it again, later.
      add(i, `${nameOf([id])}${own.filter((one) => one === id).length > 1 ? `, at ${scenario.events![i]!.atS} s,` : ''}`);
    });
  };
  each('launch', launched, (i, name) => {
    changes.push({ bounds: `where ${nameOf(launched)} is aimed, by up to ${cm(LANDS_M)} each way`, undo: keep(keyOf('aim', i)), was: (all) => `${name} was aimed ${far(all, LANDS_M)} from its place`, without: 'Aimed at its place' });
    changes.push({ bounds: `how high ${nameOf(launched)} jumps, by up to ${percent(HIGH_SHARE)}`, undo: keep(keyOf('high', i)), was: (all) => `${name} jumped ${range(all.map(({ events: { high } }) => high), 2)} times as high as in the scenario`, without: 'As high as in the scenario' });
  });
  each('move', carried, (i, name) => {
    changes.push({ bounds: `where ${nameOf(carried)} is carried to, by up to ${cm(CARRIED_M)} each way`, undo: keep(keyOf('aim', i)), was: (all) => `${name} was carried ${far(all, CARRIED_M)} from its place`, without: 'Carried to its place' });
  });
  each('push', pushed, (i, name) => {
    changes.push({
      bounds: `the push on ${nameOf(pushed)}, by up to ${percent(STRONG_SHARE)} and ${ASIDE_DEG}° aside`, undo: keep(keyOf('push', i)),
      was: (all) => `the push on ${name} was ${range(all.map(({ events: { strong } }) => strong), 2)} times as strong as in the scenario, up to ${Math.max(...all.map(({ events: { turnDeg } }) => Math.abs(turnDeg))).toFixed(0)}° aside`, without: 'With the push of the scenario',
    });
  });
  for (const id of weighed) {
    changes.push({ bounds: `the mass of ${nameOf(weighed)}, by up to ${percent(MASS_SHARE)}`, undo: keep(keyOf('mass', id)), was: (all) => `${nameOf([id])} weighed ${range(all.map(({ events: { mass } }) => mass), 2)} times as much as in the scenario`, without: 'As heavy as in the scenario' });
  }
  if (things.length > 0) {
    changes.push({
      bounds: `when it happens, by up to ${SHIFT_S} s`, undo: (one) => ({ ...one, events: { ...one.events, shiftS: 0 } }),
      was: (all) => `it happened up to ${Math.max(...all.map(({ events: { shiftS } }) => Math.abs(shiftS))).toFixed(1)} s sooner or later than in the scenario`, without: 'At the time of the scenario',
    });
  }
  return changes;
}

/** What each run of the crowd does in its own way, with its limits. Nothing: fifty runs would be the same one. */
export const whatVaries = (assembly: Pick<Tried, 'manifest' | 'places'>, scenario: TryScenario): string[] => (scenario.hand ? [] : [...new Set(changesOf(assembly, scenario).map(({ bounds }) => bounds))]);

/** One run of the actions of the scenario, in a world of its own that is given back whatever happens. */
function play(b3: Box3D, assembly: Tried, scenario: TryScenario, nominal: Nominal, variation: Variation): { tiltDeg: number; safetyFactor: number; pulledOut: boolean; /** Off what it stood on, even on its feet. */ fell: boolean } {
  const { manifest } = assembly;
  const { loadKg, offsetM, impulse, written, openings, travel } = variation;
  const actions = [...nominal.actions];
  const targets = { ...openings };
  let removed = new Set<string>();
  const place = placeFor(assembly, scenario);
  const inPlace = { place: place && placeWith(place, happensIn(scenario, place).weighed, variation), script: { events: scenario.events && eventsWith(scenario.events, variation) } };
  let world = createWorkshopWorld(b3, assembly, { openings: targets, ...inPlace });
  let tiltDeg = 0;
  let safetyFactor = Infinity;
  let wall: WallMaterialId | undefined;
  let load: Weight[] = [];
  let fell = false;
  const start = () => {
    world.destroy();
    world = createWorkshopWorld(b3, assembly, { removed, openings: targets, wall, ...(wall ? {} : inPlace) });
  };

  const perform = (action: TryAction) => {
    switch (action.kind) {
      case 'open-joint':
      case 'close-joint': {
        const { open, closed } = travel[action.jointId]!;
        const joint = manifest.joints.find(({ id }) => id === action.jointId)!;
        // As much short of the angle of the action as of the end of the travel.
        targets[joint.id] = action.kind === 'open-joint' ? Math.max(joint.minM, jointTarget(joint, action) - (joint.maxM - open)) : closed;
        world.setJointValue(joint.id, targets[joint.id]!);
        break;
      }
      case 'set-load': {
        const zone = zoneOf(manifest, action.zoneId);
        const inTheWay = movingPartsAbove(manifest, zone);
        // As in the design checks: a drawer above the shelf is there until that shelf is loaded.
        if ([...inTheWay].join() !== [...removed].join()) {
          removed = inTheWay;
          start();
        }
        const kg = action.loadKg > 0 ? (action.loadKg / nominal.loadKg) * loadKg : 0;
        const [x, y, z] = zone.surfaceCenterM;
        load = weightLayout(kg, { ...zone, surfaceCenterM: [x + offsetM[0], y, z + offsetM[1]] });
        world.setWeights(load);
        // In the middle of the span a load bends the panel the most: off center, this is on the safe side.
        safetyFactor = Math.min(safetyFactor, beamFor(manifest, zone, kg).safetyFactor);
        break;
      }
      case 'set-wall':
        wall = action.wall;
        start();
        world.setWeights(load);
        break;
      case 'push': {
        const share = (action.multiplier ?? 1) / nominal.multiplier;
        if (!written || !nominal.way) {
          world.push(impulse.map((value) => value * share) as Vec3);
          break;
        }
        const own = computeNudgeImpulse(manifest, action.direction ?? 'side', { excludeParts: removed, multiplier: action.multiplier });
        const [ownNs, asked] = [Math.hypot(...own), Math.hypot(...impulse)];
        const strengthNs = written.strength ? ownNs : asked * share;
        world.push((written.way ? own.map((value) => (value / ownNs) * strengthNs) : impulse.map((value) => (value / asked) * strengthNs)) as Vec3);
      }
    }
  };

  try {
    let nowS = 0;
    let endS = (world.stage?.lastS ?? 0) + SETTLE_S;
    // Off its wall, it falls: nobody waits for it to reach the floor.
    while (tiltStatus(tiltDeg) !== 'TIPPED' && !fell && !world.anchorsHeld().includes(false)) {
      // Nothing changes while all is at rest: no need to compute the wait for the next action.
      if (actions[0] && !world.isAwake()) nowS = Math.max(nowS, actions[0].atS);
      while (actions[0] && actions[0].atS <= nowS + STEP_S / 2) {
        perform(actions.shift()!);
        endS = Math.max(endS, nowS + SETTLE_S);
      }
      if (actions.length === 0 && (nowS >= endS || !world.isAwake())) break;
      world.step();
      nowS += STEP_S;
      tiltDeg = Math.max(tiltDeg, world.tiltDeg());
      fell = !wall && inPlace.place !== null && world.framePose().position.y < -FELL_M;
    }
    return { tiltDeg, safetyFactor, fell, pulledOut: world.anchorsHeld().includes(false) };
  } finally {
    world.destroy();
  }
}

/** The same scenario and seed always give the same crowd, and the same answer. */
export async function runCrowdTest(assembly: Tried, scenario: TryScenario, options: Options = {}): Promise<CrowdResult> {
  const { manifest } = assembly;
  const b3 = await loadBox3D();
  const nominal = nominalOf(manifest, scenario);
  const runs: CrowdRun[] = [];
  let minSafetyFactor = Infinity;
  let played = 0;
  const run = async (variation: Variation) => {
    const { tiltDeg, safetyFactor, pulledOut, fell } = play(b3, assembly, scenario, nominal, variation);
    if (++played % BREATH === 0) await new Promise((resolve) => setTimeout(resolve));
    const how: CrowdRun['how'] = pulledOut ? 'came off the wall' : fell || tiltStatus(tiltDeg) === 'TIPPED' ? 'fell' : safetyFactor < 1 ? 'broke' : undefined;
    return { tiltDeg: how === 'fell' || how === 'came off the wall' ? null : tiltDeg, safetyFactor, passed: how === undefined, ...(how && { how }) };
  };
  const variations = crowdVariations(manifest, scenario, options);
  for (const [i, variation] of variations.entries()) {
    const { safetyFactor, ...result } = await run(variation);
    minSafetyFactor = Math.min(minSafetyFactor, safetyFactor);
    runs.push({ id: i + 1, loadKg: variation.loadKg, ...result });
  }
  const passed = runs.filter((one) => one.passed).length;
  const failed = runs.filter((one) => !one.passed);

  /** Plays those that failed again, each time with one thing as the scenario has it: what lets it stand is the reason. */
  const reason = async (): Promise<string> => {
    const hows = [...new Set(failed.map(({ how }) => how))];
    const told = `${failed.length} of ${runs.length} ${hows.length === 1 ? hows[0] : 'failed'}`;
    const changes = changesOf(assembly, scenario);
    const asWritten = changes.reduce((one, { undo }) => undo(one), variations[0]!);
    if (!(await run(asWritten)).passed) return `${told}. So does the scenario as it is written: what each run changes is not the reason.`;
    const all = failed.map(({ id }) => variations[id - 1]!);
    const looked = all.slice(0, LOOKED_AT);
    const standWith = async ({ undo }: Change, among: Variation[]) => {
      const stand: Variation[] = [];
      for (const one of among) if ((await run(undo(one))).passed) stand.push(one);
      return stand;
    };
    let best: { change: Change; stand: Variation[] } | null = null;
    for (const change of changes) {
      const stand = await standWith(change, looked);
      if (stand.length > (best?.stand.length ?? 0)) best = { change, stand };
    }
    const those = looked.length < all.length ? `the first ${looked.length} of them` : all.length === 1 ? 'it' : 'them';
    if (!best) return `${told}. No single change is the reason for ${those}: it takes several.`;
    // The few that were looked at only say which change to try on all the others.
    const { change } = best;
    const stand = [...best.stand, ...(await standWith(change, all.slice(looked.length)))];
    if (all.length === 1) return `${told}: ${change.was(stand)}. ${change.without}, it stands.`;
    const left = all.length - stand.length;
    return `${told}. In ${left === 0 ? 'all of them' : `${stand.length} of these ${all.length}`}, ${change.was(stand)}. ${change.without}, ${stand.length === 1 ? 'that one stands' : 'they stand'}${left === 0 ? '' : left === 1 ? '; the other one still fails' : `; the other ${left} still fail`}.`;
  };
  return {
    total: runs.length,
    passed,
    failed: runs.length - passed,
    survivalPct: (passed / runs.length) * 100,
    worstTiltDeg: passed > 0 ? Math.max(...runs.flatMap((one) => (one.passed ? [one.tiltDeg!] : []))) : null,
    minSafetyFactor,
    runs,
    ...(failed.length > 0 && { why: await reason() }),
  };
}
