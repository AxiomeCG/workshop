/** The crowd: a scenario played by fifty people who do it each in their own way, in Box3D and in the beam model. */

import type { Box3D } from 'box3d-wasm/standard';
import { jointTarget, type LoadZone, type Manifest, type TryAction, type TryScenario, type Vec3, type WallMaterialId } from '../model/assemblySchema';
import type { Assembly } from '../model/loadAssembly';
import { createWorkshopWorld, loadBox3D, STEP_S } from './box3dWorld';
import { beamFor, computeNudgeImpulse, movingPartsAbove, shakePulses, weightLayout, type Weight } from './physicsSetup';
import { tiltStatus } from './tilt';

export const CROWD_SIZE = 50;

export type CrowdRun = {
  /** From 1. */
  id: number;
  loadKg: number;
  /** The largest lean. A piece that falls is stopped as soon as it is past the point of no return. */
  tiltDeg: number;
  /** It stands, and the loaded panel holds. */
  passed: boolean;
  /** Its anchors came out of the wall. */
  pulledOut?: true;
};
export type CrowdResult = {
  total: number;
  passed: number;
  failed: number;
  survivalPct: number;
  worstTiltDeg: number;
  /** `Infinity` when the scenario has no load. */
  minSafetyFactor: number;
  runs: CrowdRun[];
};

/** What one of them does. */
export type Variation = {
  loadKg: number;
  /** From the middle of the zone, along X and Z. */
  offsetM: [number, number];
  /** Of the strongest shove of the scenario. */
  impulse: Vec3;
  /** Where each joint is at the start: anywhere, but for those the scenario moves, which start as in the scenario. */
  openings: Record<string, number>;
  /** How far the scenario then really sends those, in meters or radians, when it opens them all the way. */
  travel: Record<string, { open: number; closed: number }>;
};

type Options = { seed?: number; total?: number };

/** Around the scenario: how much more or less, and how far from the middle. */
const LOAD_SHARE = 0.25;
const OFFSET_M = 0.04;
/** The strongest shove, compared with the one of the scenario. */
const PUSH_SHARE = 1.25;
/** Nobody pulls out, or pushes in, quite as far as the slide goes: what may be missing, as a share of the travel. */
const SHORT_OF_OPEN = 0.2;
const SHORT_OF_CLOSED = 0.1;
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
  /** What everybody does, in order. */
  actions: TryAction[];
};

function nominalOf(manifest: Manifest, scenario: TryScenario): Nominal {
  const actions = [...scenario.actions].sort((a, b) => a.atS - b.atS);
  const [heaviest] = actions.flatMap((action) => (action.kind === 'set-load' && action.loadKg > 0 ? [action] : [])).sort((a, b) => b.loadKg - a.loadKg);
  const loadKg = heaviest?.loadKg ?? 0;
  const excludeParts = heaviest && movingPartsAbove(manifest, zoneOf(manifest, heaviest.zoneId));
  const pushes = actions.flatMap((action) => (action.kind === 'push' ? [action.multiplier ?? 1] : []));
  if (pushes.length > 0) {
    const multiplier = Math.max(...pushes);
    return { loadKg, pushNs: computeNudgeImpulse(manifest, 'side', { excludeParts, multiplier })[0], multiplier, actions };
  }
  if (!heaviest) return { loadKg, pushNs: 0, multiplier: 1, actions };
  // Nobody pushes, but there is a load that can fall: bump while that load is still on the piece, never after it is cleared.
  const cleared = actions.find((action) => action.kind === 'set-load' && action.atS > heaviest.atS && action.loadKg <= 0);
  const bumpAtS = cleared ? heaviest.atS + Math.min(BUMP_AFTER_S, (cleared.atS - heaviest.atS) / 2) : heaviest.atS + BUMP_AFTER_S;
  const bump: TryAction = { atS: bumpAtS, kind: 'push' };
  return { loadKg, pushNs: shakePulses(manifest, loadKg, { excludeParts })[0]!.impulse[0], multiplier: 1, actions: [...actions, bump].sort((a, b) => a.atS - b.atS) };
}

export function crowdVariations(manifest: Manifest, scenario: TryScenario, { seed = 1, total = CROWD_SIZE }: Options = {}): Variation[] {
  const random = randomFrom(seed);
  const around = (reach: number) => (random() * 2 - 1) * reach;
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
    };
  });
}

/** One run of the actions of the scenario, in a world of its own that is given back whatever happens. */
function play(b3: Box3D, assembly: Pick<Assembly, 'manifest' | 'geometries'>, nominal: Nominal, { loadKg, offsetM, impulse, openings, travel }: Variation): Pick<CrowdRun, 'tiltDeg'> & { safetyFactor: number; pulledOut: boolean } {
  const { manifest } = assembly;
  const actions = [...nominal.actions];
  const targets = { ...openings };
  let removed = new Set<string>();
  let world = createWorkshopWorld(b3, assembly, { openings: targets });
  let tiltDeg = 0;
  let safetyFactor = Infinity;
  let wall: WallMaterialId | undefined;
  let load: Weight[] = [];
  const start = () => {
    world.destroy();
    world = createWorkshopWorld(b3, assembly, { removed, openings: targets, wall });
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
        world.push(impulse.map((value) => value * share) as Vec3);
      }
    }
  };

  try {
    let nowS = 0;
    let endS = SETTLE_S;
    // Off its wall, it falls: nobody waits for it to reach the floor.
    while (tiltStatus(tiltDeg) !== 'TIPPED' && !world.anchorsHeld().includes(false)) {
      // Nothing changes while all is at rest: no need to compute the wait for the next action.
      if (actions[0] && !world.isAwake()) nowS = Math.max(nowS, actions[0].atS);
      while (actions[0] && actions[0].atS <= nowS + STEP_S / 2) {
        perform(actions.shift()!);
        endS = nowS + SETTLE_S;
      }
      if (actions.length === 0 && (nowS >= endS || !world.isAwake())) break;
      world.step();
      nowS += STEP_S;
      tiltDeg = Math.max(tiltDeg, world.tiltDeg());
    }
    return { tiltDeg, safetyFactor, pulledOut: world.anchorsHeld().includes(false) };
  } finally {
    world.destroy();
  }
}

/** The same scenario and seed always give the same crowd, and the same answer. */
export async function runCrowdTest(assembly: Pick<Assembly, 'manifest' | 'geometries'>, scenario: TryScenario, options: Options = {}): Promise<CrowdResult> {
  const { manifest } = assembly;
  const b3 = await loadBox3D();
  const nominal = nominalOf(manifest, scenario);
  const runs: CrowdRun[] = [];
  let minSafetyFactor = Infinity;
  for (const [i, variation] of crowdVariations(manifest, scenario, options).entries()) {
    const { tiltDeg, safetyFactor, pulledOut } = play(b3, assembly, nominal, variation);
    minSafetyFactor = Math.min(minSafetyFactor, safetyFactor);
    runs.push({ id: i + 1, loadKg: variation.loadKg, tiltDeg, passed: !pulledOut && tiltStatus(tiltDeg) !== 'TIPPED' && safetyFactor >= 1, ...(pulledOut && { pulledOut }) });
    if (i % BREATH === BREATH - 1) await new Promise((resolve) => setTimeout(resolve));
  }
  const passed = runs.filter((run) => run.passed).length;
  return {
    total: runs.length,
    passed,
    failed: runs.length - passed,
    survivalPct: (passed / runs.length) * 100,
    worstTiltDeg: Math.max(...runs.map(({ tiltDeg }) => tiltDeg)),
    minSafetyFactor,
    runs,
  };
}
