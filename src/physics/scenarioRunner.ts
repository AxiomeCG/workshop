/** The tests of a piece of furniture: each scenario of its manifest, run for real in Box3D and in the beam model. */

import type { Box3D } from 'box3d-wasm/standard';
import { jointTarget, type Metric, type TryAssertion, type TryScenario, type WallMaterialId } from '../model/assemblySchema';
import type { Assembly } from '../model/loadAssembly';
import { handFor, placeFor } from '../model/loadPlace';
import { OBJECT } from '../model/sceneFile';
import { createWorkshopWorld, loadBox3D, STEP_S, type WorkshopWorld, warmHand } from './box3dWorld';
import { throughOf, type HandReport } from './handPlay';
import { beamFor, computeNudgeImpulse, movingPartsAbove, weightLayout, type Weight } from './physicsSetup';
import type { ExpectResult, Verdict } from './scenePlay';
import { tiltStatus } from './tilt';

/** The parts of a model that a scenario needs. */
export type Tried = Pick<Assembly, 'manifest' | 'geometries' | 'places' | 'grips'>;
/** Lower than this, the piece has left what it stood on: also when it lands on its feet, it did not stay standing. */
export const FELL_M = 0.03;

export type Status = 'PASS' | 'FAIL';
export type Measures = {
  maxTiltDeg: number;
  remainsStanding: boolean;
  /** The lowest of the scenario; `Infinity` without a load. */
  safetyFactor: number;
  maxDeflectionMm: number;
  /** The lowest of the anchors; `Infinity` on the floor. */
  wallAnchorSafety: number;
};
/** `measured` is the value at the first failure, or the worst of the scenario when it passed. */
export type AssertionResult = TryAssertion & { measured: number | boolean; status: Status; failedAtS?: number };
export type ScenarioResult = {
  id: string;
  name: string;
  /** `UNSURE`: nothing failed, but it stood on a hole that the physics closes. */
  status: Verdict;
  measures: Measures;
  assertions: AssertionResult[];
  /** Of its `expect`, in its place. */
  expected: ExpectResult[];
  /** Of a scenario with a hand. */
  hand?: HandReport;
  /** How long the scenario lasts in the physics world. */
  durationS: number;
  /** When the first test failed, and why. */
  failedAtS?: number;
  cause?: string;
};

/** After the last action: the time a push takes to show, and the longest wait for the piece to come to rest. */
const SETTLE_S = { least: 1, most: 6 };

export const UNIT: Record<Metric, string> = { maxTiltDeg: '°', safetyFactor: '×', maxDeflectionMm: ' mm', remainsStanding: '', wallAnchorSafety: '×' };
const NOT = { '<=': '>', '>=': '<', '==': '≠' } as const;

export function formatMeasure(metric: Metric, value: number | boolean): string {
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (value === Infinity) return metric === 'wallAnchorSafety' ? 'no wall' : 'no load';
  return `${value.toFixed(metric === 'maxDeflectionMm' ? 2 : 1)}${UNIT[metric]}`;
}

const SIGN = { '<=': '≤', '>=': '≥', '==': '=' } as const;
/** `≤ 12°`, or `must be yes`. */
export const formatLimit = ({ metric, op, value }: TryAssertion): string =>
  typeof value === 'boolean' ? `must be ${value ? 'yes' : 'no'}` : `${SIGN[op]} ${value}${UNIT[metric]}`;

function holds({ op, value }: TryAssertion, measured: number | boolean): boolean {
  if (typeof measured === 'boolean' || typeof value === 'boolean') return measured === value;
  if (op === '==') return Math.abs(measured - value) < 1e-6;
  return op === '<=' ? measured <= value : measured >= value;
}

/** The measures only go one way: once such a test fails, nothing can save it. The others are judged at the end. */
const isFinal = ({ metric, op, value }: TryAssertion): boolean =>
  metric === 'remainsStanding' ? value === true : op === (metric === 'safetyFactor' || metric === 'wallAnchorSafety' ? '>=' : '<=');

function causeOf({ metric, op, value, measured, failedAtS }: AssertionResult): string {
  const at = `FAIL at t = ${failedAtS!.toFixed(2)} s: `;
  if (typeof measured === 'boolean') return `${at}${metric} is ${measured}, ${measured ? 'it did not tip over' : 'it tipped over'}`;
  return `${at}${metric} ${formatMeasure(metric, measured)} ${NOT[op]} ${value}${UNIT[metric]}`;
}

export function runScenario(
  b3: Box3D,
  assembly: Tried,
  scenario: TryScenario,
  /** Called after every step. */
  onStep?: (world: WorkshopWorld, atS: number) => void,
): ScenarioResult {
  const { manifest } = assembly;
  const actions = [...scenario.actions].sort((a, b) => a.atS - b.atS);
  const zoneOf = (id?: string) => manifest.loadZones.find((zone) => id === undefined || zone.id === id)!;
  /** As in the 3D view: a drawer above the shelf is taken out when that shelf is loaded, and is there until then. */
  let removed = new Set<string>();
  /** Where each joint was last sent. A new world starts with it. */
  const openings: Record<string, number> = {};

  const perfect = (): Measures => ({ maxTiltDeg: 0, remainsStanding: true, safetyFactor: Infinity, maxDeflectionMm: 0, wallAnchorSafety: Infinity });
  const measures = perfect();
  /** The same for each wall it hung on, for the tests that name one. */
  const onWall = new Map<WallMaterialId, Measures>();
  const measuresFor = ({ wall }: TryAssertion): Measures => (wall && onWall.get(wall)) || (wall ? perfect() : measures);
  let wall: WallMaterialId | undefined;
  let load: Weight[] = [];
  let activeBeam: { safetyFactor: number; deflectionMm: number } | null = null;
  /** What was measured, for the whole scenario and for the wall of the moment. */
  const note = (write: (to: Measures) => void) => [measures, ...(wall ? [onWall.get(wall)!] : [])].forEach(write);
  /** The first time each test failed, with what was measured then: the measures go on getting worse after it. */
  const failures = new Map<TryAssertion, Pick<AssertionResult, 'measured' | 'failedAtS'>>();
  const judge = (nowS: number, atEnd: boolean) => {
    for (const assertion of scenario.assertions) {
      if (failures.has(assertion) || isFinal(assertion) === atEnd) continue;
      const measured = measuresFor(assertion)[assertion.metric];
      if (!holds(assertion, measured)) failures.set(assertion, { measured, failedAtS: nowS });
    }
  };

  const place = placeFor(assembly, scenario);
  const inPlace = { place, script: scenario, hand: handFor(assembly, scenario), measured: true };
  let world = createWorkshopWorld(b3, assembly, { removed, ...inPlace });
  const lastActionS = actions.at(-1)?.atS ?? 0;
  /** A hand may be longer than what is written: an act waits for the one before it. */
  const lastS = () => Math.max(lastActionS, world.stage?.lastS ?? 0, world.hand?.lastS ?? 0);
  let expected: ExpectResult[] = [];
  let hand: HandReport | undefined;
  let doubt: string | null = null;
  let nowS = 0;
  /** A drawer that is taken out, or another wall, makes another world. */
  const start = () => {
    world.destroy();
    world = createWorkshopWorld(b3, assembly, { removed, openings, wall, ...(wall ? {} : inPlace) });
  };
  try {
    for (let step = 1; ; step++) {
      while (actions[0] && actions[0].atS <= nowS + STEP_S / 2) {
        const action = actions.shift()!;
        switch (action.kind) {
          case 'open-joint':
          case 'close-joint': {
            const joint = manifest.joints.find(({ id }) => id === action.jointId)!;
            openings[joint.id] = jointTarget(joint, action);
            world.setJointValue(joint.id, openings[joint.id]!);
            break;
          }
          case 'set-load': {
            const zone = zoneOf(action.zoneId);
            const inTheWay = movingPartsAbove(manifest, zone);
            if ([...inTheWay].join() !== [...removed].join()) {
              removed = inTheWay;
              start();
            }
            load = weightLayout(action.loadKg, zone);
            world.setWeights(load);
            const { safetyFactor, deflectionMm } = beamFor(manifest, zone, action.loadKg);
            activeBeam = action.loadKg > 0 ? { safetyFactor, deflectionMm } : null;
            note((to) => {
              to.safetyFactor = Math.min(to.safetyFactor, safetyFactor);
              to.maxDeflectionMm = Math.max(to.maxDeflectionMm, deflectionMm);
            });
            // The beam bends at once: it is judged now, before the next step or the next load.
            judge(action.atS, false);
            break;
          }
          case 'set-wall':
            wall = action.wall;
            onWall.set(wall, onWall.get(wall) ?? perfect());
            start();
            world.setWeights(load);
            if (activeBeam) {
              const { safetyFactor, deflectionMm } = activeBeam;
              note((to) => {
                to.safetyFactor = Math.min(to.safetyFactor, safetyFactor);
                to.maxDeflectionMm = Math.max(to.maxDeflectionMm, deflectionMm);
              });
              judge(action.atS, false);
            }
            break;
          case 'push':
            world.push(computeNudgeImpulse(manifest, action.direction ?? 'side', { excludeParts: removed, multiplier: action.multiplier }));
        }
      }
      world.step();
      nowS = step * STEP_S;
      const tilt = world.tiltDeg();
      const anchors = world.wallCheck()?.safetyFactor ?? Infinity;
      note((to) => {
        to.maxTiltDeg = Math.max(to.maxTiltDeg, tilt);
        to.wallAnchorSafety = Math.min(to.wallAnchorSafety, anchors);
        if (tiltStatus(tilt) === 'TIPPED' || world.anchorsHeld().includes(false) || (place && world.framePose().position.y < -FELL_M)) to.remainsStanding = false;
      });
      judge(nowS, false);
      onStep?.(world, nowS);
      if (nowS >= lastS() + SETTLE_S.least && (!world.isAwake() || nowS >= lastS() + SETTLE_S.most)) break;
    }
    expected = world.stage?.report().expected ?? [];
    hand = world.hand?.report();
    doubt = world.stage?.doubt(OBJECT) ?? null;
  } finally {
    world.destroy();
  }
  judge(nowS, true);

  const assertions = scenario.assertions.map((assertion): AssertionResult => {
    const failure = failures.get(assertion);
    return failure ? { ...assertion, ...failure, status: 'FAIL' } : { ...assertion, measured: measuresFor(assertion)[assertion.metric], status: 'PASS' };
  });
  const [first] = assertions.filter(({ status }) => status === 'FAIL').sort((a, b) => a.failedAtS! - b.failedAtS!);
  const missed = expected.find(({ status }) => status === 'FAIL');
  const badly = hand ? [...hand.problems.map(({ atS, text }) => ({ atS, text: `FAIL at t = ${atS.toFixed(2)} s: ${text}` })), ...throughOf(hand).map((text, i) => ({ atS: hand.depths[i]!.atS, text }))] : [];
  const failed = first !== undefined || missed !== undefined || badly.length > 0;
  const unsure = doubt ?? expected.find(({ status }) => status === 'UNSURE')?.measured;
  const wrong = [...(first ? [causeOf(first)] : []), ...badly.map(({ text }) => text), ...(missed ? [`${missed.label}: ${missed.measured}, wanted ${missed.wanted}`] : [])].join('. ');
  const cause = failed ? wrong : unsure ? `UNSURE: ${unsure}` : '';
  return {
    id: scenario.id,
    name: scenario.name,
    status: failed ? 'FAIL' : unsure ? 'UNSURE' : 'PASS',
    measures,
    assertions,
    expected,
    ...(hand && { hand }),
    durationS: nowS,
    ...(failed && { failedAtS: first?.failedAtS ?? missed?.failedAtS ?? badly[0]?.atS ?? nowS }),
    ...(cause !== '' && { cause }),
  };
}

/** Runs every scenario of a model, one after the other, and lets the page breathe in between. */
export async function runDesignChecks(assembly: Tried): Promise<ScenarioResult[]> {
  const scenarios = assembly.manifest.tryIt?.scenarios ?? [];
  if (scenarios.length === 0) return [];
  const b3 = await loadBox3D();
  const results: ScenarioResult[] = [];
  for (const scenario of scenarios) {
    // It is cut a little at a time: the page stays alive.
    const hand = handFor(assembly, scenario);
    if (hand) await warmHand(assembly, hand, placeFor(assembly, scenario), new AbortController().signal);
    results.push(runScenario(b3, assembly, scenario));
    await new Promise((resolve) => setTimeout(resolve));
  }
  return results;
}
